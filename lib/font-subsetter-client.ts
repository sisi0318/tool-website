import {
  buildOutputFontFileName,
  decompressWoff1ToSfnt,
  FONT_SUBSETTER_LIMITS,
  FontSubsetterError,
  formatUnicodeRangeCss,
  inspectSfntFont,
  parseFontWorkerError,
  validateFontBytes,
  validateFontFile,
  type FontInspectionResult,
  type LayoutFeaturePolicy,
  type SubsetTargetFormat,
} from "./font-subsetter-tools"
import { runWorkerTask } from "./worker-task"
import type { FontWorkerRequest, FontWorkerResponse } from "@/workers/font-subsetter.worker"

export interface FontTaskOptions {
  signal?: AbortSignal
  onProgress?: (progress: number) => void
  timeoutMs?: number
}

export interface LoadedFontSession {
  file: File
  sourceBytes: Uint8Array<ArrayBuffer>
  sfntBytes: Uint8Array<ArrayBuffer>
  inspection: FontInspectionResult
}

export interface SubsetFontRequestOptions extends FontTaskOptions {
  codepoints: number[]
  targetFormat: SubsetTargetFormat
  layoutFeatures: LayoutFeaturePolicy
  stripHinting: boolean
  retainGlyphNames: boolean
  woff2Quality: number
}

export interface SubsetFontResult {
  file: File
  bytes: Uint8Array<ArrayBuffer>
  outputFormat: SubsetTargetFormat
  beforeBytes: number
  afterBytes: number
  keptGlyphCount: number
  keptCodepointCount: number
  unicodeRange: string
  elapsedMs: number
}

export interface ConvertFontRequestOptions extends FontTaskOptions {
  targetFormat: "woff2" | "sfnt"
  woff2Quality: number
  allowTransforms: boolean
}

export interface ConvertFontResult {
  file: File
  bytes: Uint8Array<ArrayBuffer>
  outputFormat: SubsetTargetFormat
  beforeBytes: number
  afterBytes: number
  elapsedMs: number
}

function getOutputMimeType(format: SubsetTargetFormat): string {
  if (format === "woff2") return "font/woff2"
  if (format === "otf") return "font/otf"
  return "font/ttf"
}

export function normalizeFontError(error: unknown): FontSubsetterError {
  if (error instanceof FontSubsetterError) return error
  if (error instanceof DOMException && error.name === "AbortError") {
    return new FontSubsetterError("cancelled")
  }
  if (error instanceof Error) {
    if (error.name === "AbortError") {
      return new FontSubsetterError("cancelled")
    }
    const parsed = parseFontWorkerError(error.message)
    if (parsed) return parsed
    return new FontSubsetterError("subsetFailed", error.message)
  }
  return new FontSubsetterError("subsetFailed", String(error))
}

async function runFontWorker<T extends FontWorkerResponse["type"]>(
  request: FontWorkerRequest,
  expectedType: T,
  options: FontTaskOptions = {},
): Promise<Extract<FontWorkerResponse, { type: T }>> {
  const timeoutMs = options.timeoutMs ?? FONT_SUBSETTER_LIMITS.workerTimeoutMs
  const controller = new AbortController()
  let timedOut = false

  const onExternalAbort = () => controller.abort()
  if (options.signal) {
    if (options.signal.aborted) {
      throw new FontSubsetterError("cancelled")
    }
    options.signal.addEventListener("abort", onExternalAbort, { once: true })
  }

  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  try {
    const worker = new Worker(
      new URL("../workers/font-subsetter.worker.ts", import.meta.url),
      { type: "module" },
    )
    const response = await runWorkerTask<FontWorkerResponse>(worker, request, {
      signal: controller.signal,
      onProgress: options.onProgress,
      transfer: [request.bytes.buffer],
    })
    if (response.type !== expectedType) {
      throw new FontSubsetterError("subsetFailed", "Unexpected worker response type")
    }
    return response as Extract<FontWorkerResponse, { type: T }>
  } catch (err) {
    if (timedOut) {
      throw new FontSubsetterError("timeout")
    }
    throw normalizeFontError(err)
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener("abort", onExternalAbort)
  }
}

export async function readFileBytesChecked(
  file: File,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  validateFontFile(file)
  if (signal?.aborted) {
    throw new FontSubsetterError("cancelled")
  }
  let buffer: ArrayBuffer
  if (typeof file.arrayBuffer === "function") {
    buffer = await file.arrayBuffer()
  } else {
    buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(reader.result)
        } else {
          reject(new FontSubsetterError("corruptFont", "Unable to read file bytes"))
        }
      }
      reader.onerror = () =>
        reject(new FontSubsetterError("corruptFont", "FileReader failed"))
      reader.readAsArrayBuffer(file)
    })
  }
  if (signal?.aborted) {
    throw new FontSubsetterError("cancelled")
  }
  const copy = new Uint8Array(new ArrayBuffer(buffer.byteLength))
  copy.set(new Uint8Array(buffer))
  return copy
}

export async function loadAndInspectFontFile(
  file: File,
  options: FontTaskOptions = {},
): Promise<LoadedFontSession> {
  const sourceBytes = await readFileBytesChecked(file, options.signal)
  const format = validateFontBytes(sourceBytes)

  let sfntBytes: Uint8Array<ArrayBuffer>
  if (format === "woff2") {
    const workerCopy = new Uint8Array(new ArrayBuffer(sourceBytes.byteLength))
    workerCopy.set(sourceBytes)
    const decoded = await runFontWorker(
      { type: "decode-to-sfnt", bytes: workerCopy },
      "decode-to-sfnt",
      options,
    )
    sfntBytes = decoded.sfntBytes
  } else if (format === "woff") {
    options.onProgress?.(40)
    sfntBytes = decompressWoff1ToSfnt(sourceBytes, FONT_SUBSETTER_LIMITS.maxDecompressedBytes)
    options.onProgress?.(85)
  } else {
    sfntBytes = sourceBytes
  }

  if (options.signal?.aborted) {
    throw new FontSubsetterError("cancelled")
  }

  const inspection = inspectSfntFont(sfntBytes, format, sourceBytes.byteLength)
  options.onProgress?.(100)

  return {
    file,
    sourceBytes,
    sfntBytes,
    inspection,
  }
}

export async function subsetFontInWorker(
  session: LoadedFontSession,
  options: SubsetFontRequestOptions,
): Promise<SubsetFontResult> {
  const startedAt = performance.now()
  if (options.codepoints.length === 0) {
    throw new FontSubsetterError("emptySelection")
  }

  const matched = options.codepoints.filter((cp) =>
    session.inspection.supportedCodepoints.has(cp),
  )
  if (matched.length === 0) {
    throw new FontSubsetterError("noMatchedGlyphs")
  }

  const workerCopy = new Uint8Array(new ArrayBuffer(session.sfntBytes.byteLength))
  workerCopy.set(session.sfntBytes)

  const response = await runFontWorker(
    {
      type: "subset",
      bytes: workerCopy,
      codepoints: matched,
      targetFormat: options.targetFormat,
      layoutFeatures: options.layoutFeatures,
      stripHinting: options.stripHinting,
      retainGlyphNames: options.retainGlyphNames,
      woff2Quality: options.woff2Quality,
    },
    "subset",
    options,
  )

  const subsetInspection = inspectSfntFont(
    response.sfntSubsetBytes,
    response.outlineFormat === "cff" ? "otf" : "ttf",
    response.sfntSubsetBytes.byteLength,
  )

  const outFileName = buildOutputFontFileName(
    session.file.name,
    "subset",
    response.outputFormat,
  )
  const outFile = new File([response.outputBytes], outFileName, {
    type: getOutputMimeType(response.outputFormat),
  })

  const keptCodepoints = Array.from(subsetInspection.supportedCodepoints).sort((a, b) => a - b)

  return {
    file: outFile,
    bytes: response.outputBytes,
    outputFormat: response.outputFormat,
    beforeBytes: session.sourceBytes.byteLength,
    afterBytes: response.outputBytes.byteLength,
    keptGlyphCount: subsetInspection.numGlyphs,
    keptCodepointCount: keptCodepoints.length,
    unicodeRange: formatUnicodeRangeCss(keptCodepoints),
    elapsedMs: Math.max(1, Math.round(performance.now() - startedAt)),
  }
}

export async function convertFontInWorker(
  session: LoadedFontSession,
  options: ConvertFontRequestOptions,
): Promise<ConvertFontResult> {
  const startedAt = performance.now()
  const workerCopy = new Uint8Array(new ArrayBuffer(session.sfntBytes.byteLength))
  workerCopy.set(session.sfntBytes)

  const response = await runFontWorker(
    {
      type: "convert",
      bytes: workerCopy,
      targetFormat: options.targetFormat,
      woff2Quality: options.woff2Quality,
      allowTransforms: options.allowTransforms,
    },
    "convert",
    options,
  )

  const outFileName = buildOutputFontFileName(
    session.file.name,
    "converted",
    response.outputFormat,
  )
  const outFile = new File([response.outputBytes], outFileName, {
    type: getOutputMimeType(response.outputFormat),
  })

  return {
    file: outFile,
    bytes: response.outputBytes,
    outputFormat: response.outputFormat,
    beforeBytes: session.sourceBytes.byteLength,
    afterBytes: response.outputBytes.byteLength,
    elapsedMs: Math.max(1, Math.round(performance.now() - startedAt)),
  }
}

/**
 * Registers a local preview FontFace in document.fonts and returns a cleanup handle.
 * Always call cleanup on font replacement or component unmount to avoid leaking font memory.
 */
export async function registerPreviewFontFace(
  fontBytes: Uint8Array,
  familyName: string,
): Promise<{ face: FontFace | null; cleanup: () => void }> {
  if (
    typeof window === "undefined" ||
    typeof FontFace === "undefined" ||
    typeof document === "undefined" ||
    !document.fonts
  ) {
    return { face: null, cleanup: () => {} }
  }

  try {
    const bufferCopy = fontBytes.slice().buffer
    const face = new FontFace(familyName, bufferCopy)
    const loaded = await face.load()
    document.fonts.add(loaded)
    return {
      face: loaded,
      cleanup: () => {
        try {
          document.fonts.delete(loaded)
        } catch {
          // ignore cleanup errors
        }
      },
    }
  } catch {
    return { face: null, cleanup: () => {} }
  }
}
