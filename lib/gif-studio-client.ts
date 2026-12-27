import type { UponSanitizeAttributeHook, UponSanitizeElementHook } from "dompurify"
import { createClientId } from "./client-id"
import { encodeAnimatedGif, type GifDisposalMethod, type GifPaletteMode } from "./gif-encoder"
import {
  buildPlaybackSequence,
  computeFitDrawRect,
  dataUrlToImageFile,
  decodeAnimatedGif,
  detectImageContainer,
  encodeRgbaToPng,
  formatFrameFilename,
  GIF_STUDIO_LIMITS,
  GIF_STUDIO_WORKER_ERR_PREFIX,
  GifStudioError,
  hasPngAnimationChunk,
  hasWebpAnimationChunks,
  inspectGifSummary,
  resolveLoopCountValue,
  resolveMakerCanvasSize,
  sanitizeOutputStem,
  validateMakerOptions,
  type DetectedImageContainer,
  type GifMakerOptions,
  type GifStudioErrorCode,
  type GifStudioTab,
} from "./gif-studio-tools"
import { runWorkerTask, workerTaskCancelledError } from "./worker-task"
import { createZip, type ZipSource } from "./zip-tools"
import type {
  GifStudioWorkerRequest,
  GifStudioWorkerResponse,
} from "../workers/gif-studio.worker"

const WORKER_TIMEOUT_MS = 90_000

export interface GifStudioTaskContext {
  signal?: AbortSignal
  onProgress?: (progress: { percent: number; stage: "prepare" | "encode" | "decode" | "zip" }) => void
}

export interface MakerFrameEntry {
  id: string
  file: File
  name: string
  width: number
  height: number
  delayMs: number
  container: DetectedImageContainer
}

export interface GifSynthesisResult {
  file: File
  width: number
  height: number
  frameCount: number
  totalDurationMs: number
  loopCount: number | null
  paletteMode: GifPaletteMode
  elapsedMs: number
}

export interface SplitFrameItem {
  id: string
  index: number
  file: File
  width: number
  height: number
  delayMs: number
  rawDelayMs: number
  delayCs: number
  delayNormalized: boolean
  disposalMethod: GifDisposalMethod
  hasTransparency: boolean
  interlaced: boolean
}

export interface GifSplitResult {
  sourceName: string
  containerLabel: string
  width: number
  height: number
  loopCount: number | null
  hasLoopExtension: boolean
  totalDurationMs: number
  isAnimated: boolean
  elapsedMs: number
  frames: SplitFrameItem[]
}

interface ImageDecoderFrameResult {
  image: {
    displayWidth?: number
    displayHeight?: number
    codedWidth?: number
    codedHeight?: number
    duration?: number | null
    close: () => void
  }
}

interface ImageDecoderInstance {
  tracks: {
    ready: Promise<void>
    selectedTrack: { frameCount: number; repetitionCount?: number } | null
  }
  decode: (options: { frameIndex: number }) => Promise<ImageDecoderFrameResult>
  close: () => void
}

interface ImageDecoderConstructor {
  new (init: { data: BufferSource; type: string }): ImageDecoderInstance
  isTypeSupported?: (type: string) => Promise<boolean>
}

function isAbortError(cause: unknown): boolean {
  if (!cause) return false
  if (cause instanceof GifStudioError && cause.code === "cancelled") return true
  if (cause instanceof DOMException && cause.name === "AbortError") return true
  if (cause instanceof Error && cause.name === "AbortError") return true
  return false
}

export function normalizeGifStudioError(
  cause: unknown,
  fallbackCode: GifStudioErrorCode = "workerFailed",
): GifStudioError {
  if (cause instanceof GifStudioError) return cause
  if (isAbortError(cause)) return new GifStudioError("cancelled")
  if (cause instanceof Error) {
    if (cause.message.startsWith(GIF_STUDIO_WORKER_ERR_PREFIX)) {
      try {
        const parsed = JSON.parse(
          cause.message.slice(GIF_STUDIO_WORKER_ERR_PREFIX.length),
        ) as { code?: GifStudioErrorCode; detail?: string }
        if (parsed.code) return new GifStudioError(parsed.code, parsed.detail ?? "")
      } catch {
        // Fall through
      }
    }
    if (cause.message === "WORKER_CANVAS_UNAVAILABLE") {
      return new GifStudioError("canvasUnavailable", "WORKER_CANVAS_UNAVAILABLE")
    }
    if (cause.message === "GIF_OUTPUT_BUDGET_EXCEEDED") {
      return new GifStudioError("outputTooLarge")
    }
    if (cause.message === "GIF_PIXEL_BUDGET_EXCEEDED") {
      return new GifStudioError("pixelBudgetExceeded")
    }
    if (cause.message === "GIF_FRAME_LIMIT_EXCEEDED") {
      return new GifStudioError("frameLimit")
    }
  }
  return new GifStudioError(fallbackCode, cause instanceof Error ? cause.message : "")
}

export async function readBlobBytes(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof blob.arrayBuffer === "function") {
    return new Uint8Array(await blob.arrayBuffer()) as Uint8Array<ArrayBuffer>
  }
  if (typeof FileReader !== "undefined") {
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.onerror = () => reject(reader.error ?? new Error("Failed to read Blob"))
      reader.readAsArrayBuffer(blob)
    })
    return new Uint8Array(buffer) as Uint8Array<ArrayBuffer>
  }
  return new Uint8Array(await new Response(blob).arrayBuffer()) as Uint8Array<ArrayBuffer>
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1]
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8)
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  )
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  )
}

function parseRasterHeaderDimensions(
  bytes: Uint8Array,
  container: DetectedImageContainer,
): { width: number; height: number } | null {
  if (container === "gif" && bytes.length >= 10) {
    return { width: readUint16LE(bytes, 6), height: readUint16LE(bytes, 8) }
  }
  if (container === "png" && bytes.length >= 24) {
    return { width: readUint32BE(bytes, 16), height: readUint32BE(bytes, 20) }
  }
  if (container === "bmp" && bytes.length >= 26) {
    const dibSize = readUint32LE(bytes, 14)
    if (dibSize >= 12 && bytes.length >= 26) {
      const width = readUint32LE(bytes, 18)
      const height = Math.abs(readUint32LE(bytes, 22) | 0)
      if (width > 0 && height > 0) return { width, height }
    }
  }
  if (container === "jpeg") {
    let offset = 2
    while (offset + 4 < bytes.length) {
      if (bytes[offset] !== 0xff) break
      const marker = bytes[offset + 1]
      offset += 2
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue
      if (offset + 2 > bytes.length) break
      const segLen = readUint16BE(bytes, offset)
      if (segLen < 2 || offset + segLen > bytes.length) break
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (offset + 7 <= bytes.length) {
          return {
            height: readUint16BE(bytes, offset + 3),
            width: readUint16BE(bytes, offset + 5),
          }
        }
        break
      }
      offset += segLen
    }
  }
  if (container === "webp" && bytes.length >= 30) {
    const fourcc = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15])
    if (fourcc === "VP8 " && bytes.length >= 30) {
      return {
        width: readUint16LE(bytes, 26) & 0x3fff,
        height: readUint16LE(bytes, 28) & 0x3fff,
      }
    }
    if (fourcc === "VP8L" && bytes.length >= 25) {
      const bits = readUint32LE(bytes, 21)
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >>> 14) & 0x3fff) + 1,
      }
    }
    if (fourcc === "VP8X" && bytes.length >= 30) {
      return {
        width: 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)),
        height: 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)),
      }
    }
  }
  return null
}

function parseSvgDimensionAttr(attrs: string, attrName: "width" | "height"): number | null {
  const match = new RegExp(`\\b${attrName}\\s*=\\s*["']\\s*([^"']+)\\s*["']`, "i").exec(attrs)
  if (!match) return null
  const val = match[1].trim()
  if (val.endsWith("%")) return null
  const numMatch = /^([0-9]+(?:\.[0-9]+)?)\s*(?:px)?$/i.exec(val)
  if (!numMatch) return null
  const parsed = Math.round(Number(numMatch[1]))
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new GifStudioError("invalidSvg", `Invalid SVG ${attrName}: ${val}`)
  }
  return parsed
}

function inspectSvgDimensions(svgMarkup: string): { width: number; height: number } {
  const openTagMatch = /<svg\b([^>]*)>/i.exec(svgMarkup)
  if (!openTagMatch) {
    throw new GifStudioError("invalidSvg", "Missing <svg> root")
  }
  const attrs = openTagMatch[1]
  let width = parseSvgDimensionAttr(attrs, "width")
  let height = parseSvgDimensionAttr(attrs, "height")

  const viewBoxMatch = /\bviewBox\s*=\s*["']\s*([^"']+)\s*["']/i.exec(attrs)
  if (viewBoxMatch) {
    const parts = viewBoxMatch[1].trim().split(/[\s,]+/).map(Number)
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
      const vbW = Math.round(parts[2])
      const vbH = Math.round(parts[3])
      if (vbW <= 0 || vbH <= 0) {
        throw new GifStudioError("invalidSvg", "Invalid SVG viewBox dimensions")
      }
      if (width === null) width = vbW
      if (height === null) height = vbH
    }
  }

  if (width === null && height === null) {
    return { width: 512, height: 512 }
  }
  return {
    width: width ?? height ?? 512,
    height: height ?? width ?? 512,
  }
}

export function withSvgExplicitDimensions(
  sanitizedSvg: string,
  width: number,
  height: number,
): string {
  const targetW = Math.max(1, Math.round(width))
  const targetH = Math.max(1, Math.round(height))
  return sanitizedSvg.replace(/<svg\b([^>]*)>/i, (_full, rawAttrs: string) => {
    let attrs = rawAttrs
      .replace(/\s+\bwidth\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
      .replace(/\s+\bheight\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
    if (!/\bviewBox\s*=/i.test(attrs)) {
      attrs += ` viewBox="0 0 ${targetW} ${targetH}"`
    }
    return `<svg${attrs} width="${targetW}" height="${targetH}">`
  })
}

function validateFrameDimensionBudget(width: number, height: number, name = ""): void {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > GIF_STUDIO_LIMITS.maxFrameEdge ||
    height > GIF_STUDIO_LIMITS.maxFrameEdge
  ) {
    throw new GifStudioError("imageTooLarge", name)
  }
  if (width * height > GIF_STUDIO_LIMITS.maxFramePixels) {
    throw new GifStudioError("pixelBudgetExceeded", name)
  }
}

async function sanitizeSvgMarkup(rawSvg: string): Promise<{
  sanitized: string
  width: number
  height: number
}> {
  if (new TextEncoder().encode(rawSvg).byteLength > GIF_STUDIO_LIMITS.maxSvgBytes) {
    throw new GifStudioError("inputTooLarge", "SVG exceeds 2 MB limit")
  }
  if (typeof window === "undefined") {
    throw new GifStudioError("invalidSvg")
  }
  const DOMPurify = (await import("dompurify")).default
  if (!DOMPurify || typeof DOMPurify.sanitize !== "function") {
    throw new GifStudioError("invalidSvg")
  }

  const attrHook: UponSanitizeAttributeHook = (_node, data) => {
    const name = data.attrName.toLowerCase()
    const val = data.attrValue.trim()
    if (name.startsWith("on")) {
      data.keepAttr = false
      return
    }
    if (
      (name === "href" || name === "xlink:href" || name === "src") &&
      val &&
      !val.startsWith("#") &&
      !/^data:image\/(?:png|jpeg|webp);/i.test(val)
    ) {
      data.keepAttr = false
      return
    }
    if (/url\(\s*['"]?\s*(?:https?:|javascript:|vbscript:|data:text)/i.test(val)) {
      data.keepAttr = false
    }
  }

  const elemHook: UponSanitizeElementHook = (node, data) => {
    if (data.tagName.toLowerCase() === "style" && node.textContent) {
      node.textContent = node.textContent
        .replace(/@import\b[^;]*;?/gi, "")
        .replace(/expression\s*\(/gi, "/*blocked*/(")
        .replace(/url\(\s*['"]?\s*(?:https?:|javascript:|vbscript:|data:text)[^)]*\)/gi, "none")
    }
  }

  DOMPurify.addHook("uponSanitizeAttribute", attrHook)
  DOMPurify.addHook("uponSanitizeElement", elemHook)
  let sanitized = ""
  try {
    sanitized = DOMPurify.sanitize(rawSvg, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ["script", "foreignObject", "iframe", "object", "embed", "audio", "video"],
      ALLOW_DATA_ATTR: false,
      ALLOW_UNKNOWN_PROTOCOLS: false,
    })
  } finally {
    DOMPurify.removeHook("uponSanitizeAttribute", attrHook)
    DOMPurify.removeHook("uponSanitizeElement", elemHook)
  }

  if (!sanitized || !/<svg\b/i.test(sanitized)) {
    throw new GifStudioError("invalidSvg")
  }
  const dims = inspectSvgDimensions(sanitized)
  return { sanitized, width: dims.width, height: dims.height }
}

async function decodeImageSourceInBrowser(
  file: File,
  signal?: AbortSignal,
): Promise<{
  source: CanvasImageSource
  width: number
  height: number
  cleanup: () => void
}> {
  if (signal?.aborted) throw new GifStudioError("cancelled")
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" })
      return {
        source: bmp,
        width: bmp.width,
        height: bmp.height,
        cleanup: () => bmp.close(),
      }
    } catch {
      // Fall back to HTMLImageElement
    }
  }

  if (typeof document === "undefined" || typeof Image === "undefined") {
    throw new GifStudioError("canvasUnavailable")
  }

  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      const onAbort = () => {
        el.src = ""
        reject(new GifStudioError("cancelled"))
      }
      signal?.addEventListener("abort", onAbort, { once: true })
      el.onload = () => {
        signal?.removeEventListener("abort", onAbort)
        resolve(el)
      }
      el.onerror = () => {
        signal?.removeEventListener("abort", onAbort)
        reject(new GifStudioError("corruptImage", file.name))
      }
      el.src = url
    })
    return {
      source: img,
      width: img.naturalWidth || img.width || 1,
      height: img.naturalHeight || img.height || 1,
      cleanup: () => {},
    }
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function rasterizeSvgFileToPng(file: File, signal?: AbortSignal): Promise<File> {
  const bytes = await readBlobBytes(file)
  const raw = new TextDecoder("utf-8", { fatal: false }).decode(bytes)
  const { sanitized, width, height } = await sanitizeSvgMarkup(raw)
  validateFrameDimensionBudget(width, height, file.name)
  const normalizedSvg = withSvgExplicitDimensions(sanitized, width, height)
  const svgFile = new File([normalizedSvg], file.name, { type: "image/svg+xml" })
  const decoded = await decodeImageSourceInBrowser(svgFile, signal)
  const canvas = document.createElement("canvas")
  try {
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new GifStudioError("canvasUnavailable")
    ctx.clearRect(0, 0, width, height)
    ctx.drawImage(decoded.source, 0, 0, width, height)
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    )
    if (!blob || blob.size === 0) throw new GifStudioError("canvasUnavailable")
    return new File([blob], `${sanitizeOutputStem(file.name, "svg-frame")}.png`, {
      type: "image/png",
    })
  } finally {
    decoded.cleanup()
    canvas.width = 1
    canvas.height = 1
  }
}

export async function probeMakerImageFile(
  file: File,
  defaultDelayMs: number = GIF_STUDIO_LIMITS.defaultDelayMs,
  signal?: AbortSignal,
): Promise<MakerFrameEntry> {
  if (signal?.aborted) throw new GifStudioError("cancelled")
  if (!file || file.size === 0) throw new GifStudioError("emptyFile")
  if (file.size > GIF_STUDIO_LIMITS.maxInputFileBytes) {
    throw new GifStudioError("inputTooLarge", file.name)
  }
  const bytes = await readBlobBytes(file)
  if (signal?.aborted) throw new GifStudioError("cancelled")

  const container = detectImageContainer(bytes, file.type, file.name)
  if (!container) {
    throw new GifStudioError("unsupportedFormat", file.name)
  }

  let width = 0
  let height = 0
  let cleanFile = file

  if (container === "svg") {
    const raw = new TextDecoder("utf-8", { fatal: false }).decode(bytes)
    const sanitized = await sanitizeSvgMarkup(raw)
    width = sanitized.width
    height = sanitized.height
    validateFrameDimensionBudget(width, height, file.name)
    const explicitSvg = withSvgExplicitDimensions(sanitized.sanitized, width, height)
    cleanFile = new File([explicitSvg], file.name || "frame.svg", {
      type: "image/svg+xml",
    })
  } else {
    const headerDims = parseRasterHeaderDimensions(bytes, container)
    if (headerDims) {
      width = headerDims.width
      height = headerDims.height
    } else {
      const decoded = await decodeImageSourceInBrowser(file, signal)
      width = decoded.width
      height = decoded.height
      decoded.cleanup()
    }
    validateFrameDimensionBudget(width, height, file.name)
  }

  return {
    id: createClientId("gif-frame"),
    file: cleanFile,
    name: cleanFile.name || "frame.png",
    width,
    height,
    delayMs: defaultDelayMs,
    container,
  }
}

export async function expandMakerFiles(
  files: readonly File[],
  existingCount: number,
  defaultDelayMs: number = GIF_STUDIO_LIMITS.defaultDelayMs,
  signal?: AbortSignal,
): Promise<MakerFrameEntry[]> {
  const entries: MakerFrameEntry[] = []
  let totalCount = existingCount

  for (const file of files) {
    if (signal?.aborted) throw new GifStudioError("cancelled")
    if (totalCount >= GIF_STUDIO_LIMITS.maxMakerInputFiles) {
      throw new GifStudioError("frameLimit")
    }
    if (!file || file.size === 0) throw new GifStudioError("emptyFile")
    if (file.size > GIF_STUDIO_LIMITS.maxInputFileBytes) {
      throw new GifStudioError("inputTooLarge", file.name)
    }

    const bytes = await readBlobBytes(file)
    if (signal?.aborted) throw new GifStudioError("cancelled")
    const container = detectImageContainer(bytes, file.type, file.name)
    if (!container) throw new GifStudioError("unsupportedFormat", file.name)

    const isAnimatedGif =
      container === "gif" && inspectGifSummary(bytes).isAnimated
    const isAnimatedWebp =
      container === "webp" && hasWebpAnimationChunks(bytes)
    const isAnimatedPng =
      container === "png" && hasPngAnimationChunk(bytes)

    if (isAnimatedGif || isAnimatedWebp || isAnimatedPng) {
      const split = await splitAnimatedImage(file, sanitizeOutputStem(file.name, "frame"), {
        signal,
      })
      for (const frame of split.frames) {
        if (totalCount >= GIF_STUDIO_LIMITS.maxMakerInputFiles) {
          throw new GifStudioError("frameLimit")
        }
        entries.push({
          id: createClientId("gif-frame"),
          file: frame.file,
          name: frame.file.name,
          width: frame.width,
          height: frame.height,
          delayMs: frame.delayMs,
          container: "png",
        })
        totalCount += 1
      }
      continue
    }

    const entry = await probeMakerImageFile(file, defaultDelayMs, signal)
    entries.push(entry)
    totalCount += 1
  }

  return entries
}

async function executeWorkerRequest(
  request: GifStudioWorkerRequest,
  options: {
    signal?: AbortSignal
    onProgress?: (pct: number) => void
    transfer?: Transferable[]
  } = {},
): Promise<GifStudioWorkerResponse> {
  if (options.signal?.aborted) throw workerTaskCancelledError()
  if (typeof Worker === "undefined") {
    throw new GifStudioError("workerFailed", "WORKER_UNAVAILABLE")
  }

  let worker: Worker
  try {
    worker = new Worker(new URL("../workers/gif-studio.worker.ts", import.meta.url), {
      type: "module",
    })
  } catch {
    throw new GifStudioError("workerFailed", "WORKER_UNAVAILABLE")
  }

  const timeoutController = new AbortController()
  let timedOut = false
  const onParentAbort = () => timeoutController.abort()
  options.signal?.addEventListener("abort", onParentAbort, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    timeoutController.abort()
  }, WORKER_TIMEOUT_MS)

  try {
    return await runWorkerTask<GifStudioWorkerResponse>(worker, request, {
      signal: timeoutController.signal,
      onProgress: options.onProgress,
      transfer: options.transfer,
    })
  } catch (cause) {
    if (timedOut) throw new GifStudioError("timeout")
    throw normalizeGifStudioError(cause)
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener("abort", onParentAbort)
  }
}

async function synthesizeGifMainThread(
  sources: Array<{ file: File }>,
  sequence: Array<{ sourceIndex: number; delayMs: number }>,
  logicalWidth: number,
  logicalHeight: number,
  options: GifMakerOptions,
  loopCount: number | null,
  context: GifStudioTaskContext,
): Promise<GifSynthesisResult> {
  if (typeof document === "undefined") {
    throw new GifStudioError("canvasUnavailable")
  }
  const started = performance.now()
  const canvas = document.createElement("canvas")
  canvas.width = logicalWidth
  canvas.height = logicalHeight
  const ctx = canvas.getContext("2d", { willReadFrequently: true })
  if (!ctx) {
    throw new GifStudioError("canvasUnavailable")
  }

  const decodedSources: Uint8ClampedArray[] = []
  try {
    for (let i = 0; i < sources.length; i += 1) {
      if (context.signal?.aborted) throw new GifStudioError("cancelled")
      const file = sources[i].file
      const decoded = await decodeImageSourceInBrowser(file, context.signal)
      try {
        ctx.clearRect(0, 0, logicalWidth, logicalHeight)
        if (options.backgroundMode === "solid") {
          ctx.fillStyle = options.backgroundColor
          ctx.fillRect(0, 0, logicalWidth, logicalHeight)
        }
        const rect = computeFitDrawRect(
          decoded.width,
          decoded.height,
          logicalWidth,
          logicalHeight,
          options.fitMode,
        )
        ctx.imageSmoothingEnabled = true
        ctx.imageSmoothingQuality = "high"
        ctx.drawImage(
          decoded.source,
          rect.sx,
          rect.sy,
          rect.sw,
          rect.sh,
          rect.dx,
          rect.dy,
          rect.dw,
          rect.dh,
        )
        const imgData = ctx.getImageData(0, 0, logicalWidth, logicalHeight)
        decodedSources.push(new Uint8ClampedArray(imgData.data))
      } finally {
        decoded.cleanup()
      }
      context.onProgress?.({
        percent: Math.max(5, Math.round(((i + 1) / sources.length) * 35)),
        stage: "prepare",
      })
    }

    let totalDurationMs = 0
    const animatedInputs = sequence.map((item) => {
      totalDurationMs += item.delayMs
      return {
        data: decodedSources[item.sourceIndex],
        width: logicalWidth,
        height: logicalHeight,
        delayMs: item.delayMs,
      }
    })

    const encodedBytes = encodeAnimatedGif(animatedInputs, {
      width: logicalWidth,
      height: logicalHeight,
      loopCount,
      paletteMode: options.paletteMode,
      maxColors: options.maxColors,
      maxFrames: GIF_STUDIO_LIMITS.maxFrames,
      maxTotalPixels: GIF_STUDIO_LIMITS.maxTotalPixels,
      maxOutputBytes: GIF_STUDIO_LIMITS.maxOutputBytes,
      signal: context.signal,
      onProgress: (pct) => {
        context.onProgress?.({
          percent: 35 + Math.round(pct * 0.65),
          stage: "encode",
        })
      },
    })

    const copyBytes = new Uint8Array(encodedBytes) as Uint8Array<ArrayBuffer>
    const stem = sanitizeOutputStem(sources[0]?.file.name ?? "animation", "animation")
    return {
      file: new File([copyBytes], `${stem}-animated.gif`, { type: "image/gif" }),
      width: logicalWidth,
      height: logicalHeight,
      frameCount: sequence.length,
      totalDurationMs,
      loopCount,
      paletteMode: options.paletteMode,
      elapsedMs: Math.max(1, Math.round(performance.now() - started)),
    }
  } finally {
    canvas.width = 1
    canvas.height = 1
  }
}

export async function synthesizeGif(
  frames: readonly MakerFrameEntry[],
  rawOptions: GifMakerOptions,
  context: GifStudioTaskContext = {},
): Promise<GifSynthesisResult> {
  if (context.signal?.aborted) throw new GifStudioError("cancelled")
  if (frames.length === 0) throw new GifStudioError("noFrames")

  const options = validateMakerOptions(rawOptions)
  const loopCount = resolveLoopCountValue(options)
  const orderedFrames = buildPlaybackSequence(frames, options.playbackOrder)

  if (orderedFrames.length > GIF_STUDIO_LIMITS.maxFrames) {
    throw new GifStudioError("frameLimit")
  }

  const { width: logicalWidth, height: logicalHeight } = resolveMakerCanvasSize(frames, options)
  const totalPixels = logicalWidth * logicalHeight * orderedFrames.length
  if (!Number.isSafeInteger(totalPixels) || totalPixels > GIF_STUDIO_LIMITS.maxTotalPixels) {
    throw new GifStudioError("pixelBudgetExceeded")
  }

  context.onProgress?.({ percent: 2, stage: "prepare" })

  // Deduplicate source files by File identity and pre-rasterize SVG sources on main thread
  const fileIndexMap = new Map<File, number>()
  const sources: Array<{ file: File }> = []

  for (const frame of orderedFrames) {
    if (!fileIndexMap.has(frame.file)) {
      const preparedFile =
        frame.container === "svg"
          ? await rasterizeSvgFileToPng(frame.file, context.signal)
          : frame.file
      fileIndexMap.set(frame.file, sources.length)
      sources.push({ file: preparedFile })
    }
  }

  const sequence = orderedFrames.map((frame) => ({
    sourceIndex: fileIndexMap.get(frame.file) ?? 0,
    delayMs:
      options.timingMode === "uniform"
        ? options.globalDelayMs
        : Math.max(
            GIF_STUDIO_LIMITS.minDelayMs,
            Math.min(GIF_STUDIO_LIMITS.maxDelayMs, Math.round(frame.delayMs)),
          ),
  }))

  try {
    const response = await executeWorkerRequest(
      {
        type: "encode-gif",
        sources,
        sequence,
        logicalWidth,
        logicalHeight,
        fitMode: options.fitMode,
        backgroundMode: options.backgroundMode,
        backgroundColor: options.backgroundColor,
        loopCount,
        paletteMode: options.paletteMode,
        maxColors: options.maxColors,
      },
      {
        signal: context.signal,
        onProgress: (percent) => {
          context.onProgress?.({
            percent,
            stage: percent < 35 ? "prepare" : "encode",
          })
        },
      },
    )
    if (response.type !== "encode-gif") throw new GifStudioError("workerFailed")
    const stem = sanitizeOutputStem(frames[0]?.name ?? "animation", "animation")
    return {
      file: new File([response.bytes], `${stem}-animated.gif`, { type: "image/gif" }),
      width: response.width,
      height: response.height,
      frameCount: response.frameCount,
      totalDurationMs: response.totalDurationMs,
      loopCount,
      paletteMode: options.paletteMode,
      elapsedMs: response.elapsedMs,
    }
  } catch (cause) {
    const normalized = normalizeGifStudioError(cause)
    if (
      normalized.code === "workerFailed" ||
      (normalized.code === "canvasUnavailable" &&
        normalized.detail.includes("WORKER_CANVAS_UNAVAILABLE"))
    ) {
      return synthesizeGifMainThread(
        sources,
        sequence,
        logicalWidth,
        logicalHeight,
        options,
        loopCount,
        context,
      )
    }
    throw normalized
  }
}

async function rgbaToPngFile(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  filename: string,
): Promise<File> {
  if (typeof document !== "undefined") {
    try {
      const canvas = document.createElement("canvas")
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext("2d")
      if (ctx && typeof ctx.putImageData === "function" && typeof ImageData !== "undefined") {
        ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0)
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/png"),
        )
        canvas.width = 1
        canvas.height = 1
        if (blob && blob.size > 0) {
          return new File([blob], filename, { type: "image/png" })
        }
      }
    } catch {
      // Fallback to pure-TS PNG encoder
    }
  }
  const pngBytes = encodeRgbaToPng(rgba, width, height)
  return new File([pngBytes], filename, { type: "image/png" })
}

async function splitViaImageDecoder(
  bytes: Uint8Array,
  mimeType: string,
  containerLabel: string,
  sourceName: string,
  framePrefix: string,
  context: GifStudioTaskContext,
): Promise<GifSplitResult> {
  const DecoderCtor = (globalThis as unknown as { ImageDecoder?: ImageDecoderConstructor })
    .ImageDecoder
  if (typeof DecoderCtor !== "function") {
    throw new GifStudioError("animatedContainerUnsupported", containerLabel)
  }
  if (typeof DecoderCtor.isTypeSupported === "function") {
    const supported = await DecoderCtor.isTypeSupported(mimeType)
    if (!supported) {
      throw new GifStudioError("animatedContainerUnsupported", containerLabel)
    }
  }

  const started = performance.now()
  const decoder = new DecoderCtor({
    data: new Uint8Array(bytes),
    type: mimeType,
  })
  const canvas = typeof document !== "undefined" ? document.createElement("canvas") : null
  const ctx = canvas?.getContext("2d") ?? null

  try {
    await decoder.tracks.ready
    const track = decoder.tracks.selectedTrack
    const frameCount = Math.max(1, track?.frameCount ?? 1)
    if (frameCount > GIF_STUDIO_LIMITS.maxFrames) {
      throw new GifStudioError("frameLimit")
    }

    const frames: SplitFrameItem[] = []
    let width = 0
    let height = 0
    let totalPixels = 0
    let totalBytes = 0
    let totalDurationMs = 0

    for (let i = 0; i < frameCount; i += 1) {
      if (context.signal?.aborted) throw new GifStudioError("cancelled")
      const decoded = await decoder.decode({ frameIndex: i })
      const vf = decoded.image
      try {
        const fw = vf.displayWidth ?? vf.codedWidth ?? 1
        const fh = vf.displayHeight ?? vf.codedHeight ?? 1
        if (i === 0) {
          width = fw
          height = fh
        }
        if (fw > GIF_STUDIO_LIMITS.maxFrameEdge || fh > GIF_STUDIO_LIMITS.maxFrameEdge) {
          throw new GifStudioError("imageTooLarge")
        }
        if (fw * fh > GIF_STUDIO_LIMITS.maxFramePixels) {
          throw new GifStudioError("pixelBudgetExceeded")
        }
        totalPixels += fw * fh
        if (totalPixels > GIF_STUDIO_LIMITS.maxTotalPixels) {
          throw new GifStudioError("pixelBudgetExceeded")
        }

        if (!canvas || !ctx) {
          throw new GifStudioError("canvasUnavailable")
        }
        canvas.width = fw
        canvas.height = fh
        ctx.clearRect(0, 0, fw, fh)
        ctx.drawImage(vf as unknown as CanvasImageSource, 0, 0, fw, fh)
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/png"),
        )
        if (!blob || blob.size === 0) throw new GifStudioError("canvasUnavailable")
        totalBytes += blob.size
        if (totalBytes > GIF_STUDIO_LIMITS.maxOutputBytes) {
          throw new GifStudioError("outputTooLarge")
        }

        const rawDelayMs = Math.max(0, Math.round((vf.duration ?? 100_000) / 1000))
        const delayNormalized = rawDelayMs <= 10
        const delayMs = delayNormalized ? GIF_STUDIO_LIMITS.defaultDelayMs : rawDelayMs
        totalDurationMs += delayMs

        frames.push({
          id: createClientId("split-frame"),
          index: i,
          file: new File([blob], formatFrameFilename(framePrefix, i, frameCount), {
            type: "image/png",
          }),
          width: fw,
          height: fh,
          delayMs,
          rawDelayMs,
          delayCs: Math.round(rawDelayMs / 10),
          delayNormalized,
          disposalMethod: 1,
          hasTransparency: true,
          interlaced: false,
        })
      } finally {
        vf.close()
      }

      context.onProgress?.({
        percent: Math.round(((i + 1) / frameCount) * 100),
        stage: "decode",
      })
    }

    const rep = track?.repetitionCount
    const loopCount =
      rep === undefined || !Number.isFinite(rep) || rep === Infinity ? 0 : Math.max(0, Math.round(rep))

    return {
      sourceName,
      containerLabel,
      width,
      height,
      loopCount,
      hasLoopExtension: loopCount !== null,
      totalDurationMs,
      isAnimated: frames.length > 1,
      elapsedMs: Math.max(1, Math.round(performance.now() - started)),
      frames,
    }
  } finally {
    decoder.close()
    if (canvas) {
      canvas.width = 1
      canvas.height = 1
    }
  }
}

export async function splitAnimatedImage(
  file: File,
  framePrefix = "frame",
  context: GifStudioTaskContext = {},
): Promise<GifSplitResult> {
  if (context.signal?.aborted) throw new GifStudioError("cancelled")
  if (!file || file.size === 0) throw new GifStudioError("emptyFile")
  if (file.size > GIF_STUDIO_LIMITS.maxInputFileBytes) {
    throw new GifStudioError("inputTooLarge")
  }

  context.onProgress?.({ percent: 5, stage: "decode" })
  const bytes = await readBlobBytes(file)
  if (context.signal?.aborted) throw new GifStudioError("cancelled")

  const container = detectImageContainer(bytes, file.type, file.name)
  if (!container) {
    throw new GifStudioError("unsupportedFormat", file.name)
  }

  if (container === "gif") {
    try {
      const workerCopy = new Uint8Array(bytes)
      const response = await executeWorkerRequest(
        { type: "decode-gif", bytes: workerCopy },
        {
          signal: context.signal,
          transfer: [workerCopy.buffer],
          onProgress: (percent) => context.onProgress?.({ percent, stage: "decode" }),
        },
      )
      if (response.type !== "decode-gif") throw new GifStudioError("workerFailed")
      const total = response.frames.length
      return {
        sourceName: file.name || "animation.gif",
        containerLabel: response.version,
        width: response.width,
        height: response.height,
        loopCount: response.loopCount,
        hasLoopExtension: response.hasLoopExtension,
        totalDurationMs: response.totalDurationMs,
        isAnimated: total > 1,
        elapsedMs: response.elapsedMs,
        frames: response.frames.map((frame) => ({
          id: createClientId("split-frame"),
          index: frame.index,
          file: new File(
            [frame.pngBytes],
            formatFrameFilename(framePrefix, frame.index, total),
            { type: "image/png" },
          ),
          width: frame.width,
          height: frame.height,
          delayMs: frame.delayMs,
          rawDelayMs: frame.rawDelayMs,
          delayCs: frame.delayCs,
          delayNormalized: frame.delayNormalized,
          disposalMethod: frame.disposalMethod,
          hasTransparency: frame.hasTransparency,
          interlaced: frame.interlaced,
        })),
      }
    } catch (cause) {
      const normalized = normalizeGifStudioError(cause)
      if (normalized.code !== "workerFailed") throw normalized

      const started = performance.now()
      const decoded = decodeAnimatedGif(bytes, {
        maxFrames: GIF_STUDIO_LIMITS.maxFrames,
        maxFrameEdge: GIF_STUDIO_LIMITS.maxFrameEdge,
        maxFramePixels: GIF_STUDIO_LIMITS.maxFramePixels,
        maxTotalPixels: GIF_STUDIO_LIMITS.maxTotalPixels,
        signal: context.signal,
        onProgress: (percent) =>
          context.onProgress?.({ percent: Math.round(percent * 0.5), stage: "decode" }),
      })

      const total = decoded.frames.length
      const frames: SplitFrameItem[] = []
      let totalPngBytes = 0
      for (let i = 0; i < total; i += 1) {
        if (context.signal?.aborted) throw new GifStudioError("cancelled")
        const f = decoded.frames[i]
        const pngFile = await rgbaToPngFile(
          f.rgba,
          f.width,
          f.height,
          formatFrameFilename(framePrefix, i, total),
        )
        totalPngBytes += pngFile.size
        if (totalPngBytes > GIF_STUDIO_LIMITS.maxOutputBytes) {
          throw new GifStudioError("outputTooLarge")
        }
        frames.push({
          id: createClientId("split-frame"),
          index: i,
          file: pngFile,
          width: f.width,
          height: f.height,
          delayMs: f.delayMs,
          rawDelayMs: f.rawDelayMs,
          delayCs: f.delayCs,
          delayNormalized: f.delayNormalized,
          disposalMethod: f.disposalMethod,
          hasTransparency: f.hasTransparency,
          interlaced: f.interlaced,
        })
        context.onProgress?.({
          percent: 50 + Math.round(((i + 1) / total) * 50),
          stage: "decode",
        })
      }

      return {
        sourceName: file.name || "animation.gif",
        containerLabel: decoded.version,
        width: decoded.width,
        height: decoded.height,
        loopCount: decoded.loopCount,
        hasLoopExtension: decoded.hasLoopExtension,
        totalDurationMs: decoded.totalDurationMs,
        isAnimated: total > 1,
        elapsedMs: Math.max(1, Math.round(performance.now() - started)),
        frames,
      }
    }
  }

  if (container === "webp" && hasWebpAnimationChunks(bytes)) {
    return splitViaImageDecoder(
      bytes,
      "image/webp",
      "Animated WebP",
      file.name || "animation.webp",
      framePrefix,
      context,
    )
  }

  if (container === "png" && hasPngAnimationChunk(bytes)) {
    return splitViaImageDecoder(
      bytes,
      "image/png",
      "APNG",
      file.name || "animation.png",
      framePrefix,
      context,
    )
  }

  // Static image fallback (single frame)
  const started = performance.now()
  const sourceFile = container === "svg" ? await rasterizeSvgFileToPng(file, context.signal) : file
  const decoded = await decodeImageSourceInBrowser(sourceFile, context.signal)
  try {
    if (
      decoded.width > GIF_STUDIO_LIMITS.maxFrameEdge ||
      decoded.height > GIF_STUDIO_LIMITS.maxFrameEdge
    ) {
      throw new GifStudioError("imageTooLarge")
    }
    if (decoded.width * decoded.height > GIF_STUDIO_LIMITS.maxFramePixels) {
      throw new GifStudioError("pixelBudgetExceeded")
    }
    const canvas = document.createElement("canvas")
    canvas.width = decoded.width
    canvas.height = decoded.height
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new GifStudioError("canvasUnavailable")
    ctx.clearRect(0, 0, decoded.width, decoded.height)
    ctx.drawImage(decoded.source, 0, 0, decoded.width, decoded.height)
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    )
    canvas.width = 1
    canvas.height = 1
    if (!blob || blob.size === 0) throw new GifStudioError("canvasUnavailable")

    return {
      sourceName: file.name || "image.png",
      containerLabel: container.toUpperCase(),
      width: decoded.width,
      height: decoded.height,
      loopCount: null,
      hasLoopExtension: false,
      totalDurationMs: 100,
      isAnimated: false,
      elapsedMs: Math.max(1, Math.round(performance.now() - started)),
      frames: [
        {
          id: createClientId("split-frame"),
          index: 0,
          file: new File([blob], formatFrameFilename(framePrefix, 0, 1), {
            type: "image/png",
          }),
          width: decoded.width,
          height: decoded.height,
          delayMs: 100,
          rawDelayMs: 100,
          delayCs: 10,
          delayNormalized: false,
          disposalMethod: 1,
          hasTransparency: true,
          interlaced: false,
        },
      ],
    }
  } finally {
    decoded.cleanup()
  }
}

export async function createGifFramesZipArchive(
  splitResult: GifSplitResult,
  framePrefix: string,
  context: GifStudioTaskContext = {},
): Promise<File> {
  if (context.signal?.aborted) throw new GifStudioError("cancelled")
  if (!splitResult.frames.length) throw new GifStudioError("noFrames")

  const stem = sanitizeOutputStem(framePrefix, "frame")
  const sources: ZipSource[] = []
  let totalBytes = 0
  const total = splitResult.frames.length

  for (let i = 0; i < total; i += 1) {
    if (context.signal?.aborted) throw new GifStudioError("cancelled")
    const frame = splitResult.frames[i]
    const bytes = await readBlobBytes(frame.file)
    totalBytes += bytes.byteLength
    if (totalBytes > GIF_STUDIO_LIMITS.maxOutputBytes) {
      throw new GifStudioError("outputTooLarge")
    }
    sources.push({
      name: `${stem}/${formatFrameFilename(stem, i, total)}`,
      data: bytes,
    })
    context.onProgress?.({
      percent: Math.round(((i + 1) / total) * 60),
      stage: "zip",
    })
  }

  const manifest = {
    sourceName: splitResult.sourceName,
    format: splitResult.containerLabel,
    width: splitResult.width,
    height: splitResult.height,
    frameCount: splitResult.frames.length,
    loopCount: splitResult.loopCount,
    totalDurationMs: splitResult.totalDurationMs,
    frames: splitResult.frames.map((frame, i) => ({
      index: i + 1,
      filename: formatFrameFilename(stem, i, total),
      delayMs: frame.delayMs,
      rawDelayMs: frame.rawDelayMs,
      delayNormalized: frame.delayNormalized,
      disposalMethod: frame.disposalMethod,
    })),
  }

  sources.push({
    name: `${stem}/manifest.json`,
    data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)) as Uint8Array<ArrayBuffer>,
  })

  try {
    const zipBytes = await createZip(sources, {
      level: 0,
      signal: context.signal,
      onProgress: (count) => {
        context.onProgress?.({
          percent: 60 + Math.round((count / sources.length) * 40),
          stage: "zip",
        })
      },
    })
    if (zipBytes.byteLength > GIF_STUDIO_LIMITS.maxOutputBytes) {
      throw new GifStudioError("outputTooLarge")
    }
    return new File([zipBytes], `${stem}-frames.zip`, { type: "application/zip" })
  } catch (cause) {
    if (cause instanceof Error && cause.message.includes("cancelled")) {
      throw new GifStudioError("cancelled")
    }
    if (cause instanceof Error && cause.message.includes("outputLimit")) {
      throw new GifStudioError("outputTooLarge")
    }
    throw normalizeGifStudioError(cause, "workerFailed")
  }
}

function buildSampleFrameRgba(frameIdx: number, totalFrames: number, size: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(size * size * 4)
  const palette: readonly [number, number, number][] = [
    [64, 112, 46],
    [13, 148, 136],
    [37, 99, 235],
    [124, 58, 237],
    [217, 119, 6],
    [220, 38, 38],
  ]
  const [cr, cg, cb] = palette[frameIdx % palette.length]
  const cx = size * (0.25 + 0.5 * (frameIdx / Math.max(1, totalFrames - 1)))
  const cy = size * (0.5 - 0.18 * Math.sin((frameIdx / totalFrames) * Math.PI * 2))
  const radius = size * 0.19
  const border = Math.max(4, Math.floor(size * 0.08))

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const off = (y * size + x) * 4
      const inFrame = x >= border && x < size - border && y >= border && y < size - border
      if (!inFrame) {
        rgba[off] = 0
        rgba[off + 1] = 0
        rgba[off + 2] = 0
        rgba[off + 3] = 0
        continue
      }
      const dx = x - cx
      const dy = y - cy
      const dist2 = dx * dx + dy * dy
      if (dist2 <= radius * radius) {
        rgba[off] = cr
        rgba[off + 1] = cg
        rgba[off + 2] = cb
        rgba[off + 3] = 255
      } else if (y > size - border - 10 && x <= border + ((size - border * 2) * (frameIdx + 1)) / totalFrames) {
        rgba[off] = cr
        rgba[off + 1] = cg
        rgba[off + 2] = cb
        rgba[off + 3] = 255
      } else {
        rgba[off] = 248
        rgba[off + 1] = 250
        rgba[off + 2] = 244
        rgba[off + 3] = 255
      }
    }
  }
  return rgba
}

export function createSampleMakerFrames(): MakerFrameEntry[] {
  const size = 64
  const total = 6
  const delays = [140, 110, 90, 90, 110, 140]
  return Array.from({ length: total }, (_, idx) => {
    const rgba = buildSampleFrameRgba(idx, total, size)
    const png = encodeRgbaToPng(rgba, size, size)
    const name = `sample-frame-${idx + 1}.png`
    return {
      id: createClientId("gif-sample"),
      file: new File([png], name, { type: "image/png" }),
      name,
      width: size,
      height: size,
      delayMs: delays[idx],
      container: "png" as const,
    }
  })
}

export function createSampleAnimatedGifFile(): File {
  const size = 64
  const total = 6
  const delays = [140, 110, 90, 90, 110, 140]
  const inputs = Array.from({ length: total }, (_, idx) => ({
    data: buildSampleFrameRgba(idx, total, size),
    width: size,
    height: size,
    delayMs: delays[idx],
    disposalMethod: 2 as const,
  }))
  const bytes = encodeAnimatedGif(inputs, {
    width: size,
    height: size,
    loopCount: 0,
    paletteMode: "per-frame",
  })
  return new File([new Uint8Array(bytes)], "sample-bounce.gif", { type: "image/gif" })
}

function unwrapToFiles(item: unknown, index = 0, depth = 0): File[] {
  if (depth > 3) throw new GifStudioError("unsupportedFormat")

  if (typeof File !== "undefined" && item instanceof File) {
    return [item]
  }
  if (typeof Blob !== "undefined" && item instanceof Blob) {
    const ext = item.type.includes("gif")
      ? "gif"
      : item.type.includes("webp")
        ? "webp"
        : item.type.includes("svg")
          ? "svg"
          : item.type.includes("jpeg")
            ? "jpg"
            : "png"
    return [
      new File([item], `incoming-frame-${index + 1}.${ext}`, {
        type: item.type || "image/png",
      }),
    ]
  }
  if (item instanceof ArrayBuffer || ArrayBuffer.isView(item)) {
    const view =
      item instanceof ArrayBuffer
        ? new Uint8Array(item)
        : new Uint8Array(item.buffer, item.byteOffset, item.byteLength)
    const copy = new Uint8Array(view) as Uint8Array<ArrayBuffer>
    const container = detectImageContainer(copy)
    const mimeMap: Record<DetectedImageContainer, { mime: string; ext: string }> = {
      gif: { mime: "image/gif", ext: "gif" },
      png: { mime: "image/png", ext: "png" },
      jpeg: { mime: "image/jpeg", ext: "jpg" },
      webp: { mime: "image/webp", ext: "webp" },
      svg: { mime: "image/svg+xml", ext: "svg" },
      bmp: { mime: "image/bmp", ext: "bmp" },
    }
    const meta = container ? mimeMap[container] : null
    if (!meta) throw new GifStudioError("unsupportedFormat")
    return [new File([copy], `incoming-frame-${index + 1}.${meta.ext}`, { type: meta.mime })]
  }
  if (typeof item === "string") {
    const trimmed = item.trim()
    if (/^data:image\//i.test(trimmed)) {
      return [dataUrlToImageFile(trimmed, `incoming-image-${index + 1}`)]
    }
    if (/^\s*(?:<\?xml[\s\S]*?\?>\s*)?<svg[\s>]/i.test(trimmed)) {
      const svgBytes = new TextEncoder().encode(trimmed)
      if (svgBytes.byteLength > GIF_STUDIO_LIMITS.maxSvgBytes) {
        throw new GifStudioError("inputTooLarge", "SVG exceeds 2 MB limit")
      }
      return [
        new File([svgBytes], `incoming-vector-${index + 1}.svg`, {
          type: "image/svg+xml",
        }),
      ]
    }
    throw new GifStudioError("unsupportedFormat")
  }
  if (Array.isArray(item)) {
    if (item.length === 0) throw new GifStudioError("unsupportedFormat")
    return item.flatMap((entry, idx) => unwrapToFiles(entry, idx, depth + 1))
  }
  if (item && typeof item === "object") {
    const record = item as Record<string, unknown>
    if ("files" in record && record.files !== undefined) {
      if (!Array.isArray(record.files) || record.files.length === 0) {
        throw new GifStudioError("unsupportedFormat")
      }
      return record.files.flatMap((entry, idx) => unwrapToFiles(entry, idx, depth + 1))
    }
    for (const key of ["file", "image", "dataUrl", "svg"] as const) {
      if (key in record && record[key] !== undefined && record[key] !== null) {
        return unwrapToFiles(record[key], index, depth + 1)
      }
    }
  }
  throw new GifStudioError("unsupportedFormat")
}

export function unwrapIncomingGifTransfer(value: unknown): File[] {
  return unwrapToFiles(value, 0, 0)
}

export async function detectTransferRoute(
  files: readonly File[],
): Promise<{ tab: GifStudioTab; files: File[] }> {
  if (files.length > 1) {
    return { tab: "make", files: [...files] }
  }
  const single = files[0]
  if (!single) {
    throw new GifStudioError("unsupportedFormat")
  }
  if (single.size === 0) throw new GifStudioError("emptyFile")
  if (single.size > GIF_STUDIO_LIMITS.maxInputFileBytes) {
    throw new GifStudioError("inputTooLarge")
  }

  const bytes = await readBlobBytes(single)
  const container = detectImageContainer(bytes, single.type, single.name)
  if (!container) {
    throw new GifStudioError("unsupportedFormat", single.name)
  }

  if (container === "gif") {
    const summary = inspectGifSummary(bytes)
    return { tab: summary.isAnimated ? "split" : "make", files: [single] }
  }
  if (container === "webp" && hasWebpAnimationChunks(bytes)) {
    return { tab: "split", files: [single] }
  }
  if (container === "png" && hasPngAnimationChunk(bytes)) {
    return { tab: "split", files: [single] }
  }
  return { tab: "make", files: [single] }
}
