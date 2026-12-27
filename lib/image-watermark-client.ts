import {
  checkBatchImageQueueBudget,
  checkSingleImageDimensions,
  detectImageFormat,
  drawBatchWatermarkOnContext,
  drawIdWatermarkOnContext,
  encodeRgbaToPng,
  extractSensitiveSummary,
  formatToExtension,
  formatToMime,
  IMAGE_WATERMARK_LIMITS,
  IMAGE_WATERMARK_WORKER_ERR_PREFIX,
  ImageWatermarkError,
  injectSampleMetadataIntoJpeg,
  inspectBinaryContainerMetadata,
  inspectRasterHeader,
  sanitizeOutputStem,
  stripImageMetadataLossless,
  uniqueOutputFilename,
  validateBatchLogoOptions,
  validateIdWatermarkOptions,
  type BatchLogoOptions,
  type BinaryContainerInspection,
  type IdWatermarkOptions,
  type ImageWatermarkErrorCode,
  type LosslessImageFormat,
  type LosslessStripOptions,
  type LosslessStripResult,
  type OutputImageFormat,
  type SensitiveMetadataAudit,
} from "./image-watermark-tools"
import { runWorkerTask, workerTaskCancelledError } from "./worker-task"
import { createZip } from "./zip-tools"
import type {
  ImageWatermarkWorkerRequest,
  ImageWatermarkWorkerResponse,
} from "../workers/image-watermark.worker"

const WORKER_TIMEOUT_MS = 60_000

function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const MINIMAL_BASELINE_JPEG = decodeBase64Bytes(
  "/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAIAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABf/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AIwAEJf/2Q==",
)

export interface ImageWatermarkTaskContext {
  signal?: AbortSignal
  onProgress?: (progress: { current: number; total: number; name?: string }) => void
}

export interface ImageWatermarkRenderResult {
  file: File
  width: number
  height: number
  elapsedMs: number
  format: OutputImageFormat
}

export interface ImagePrivacyInspection {
  container: BinaryContainerInspection
  audit: SensitiveMetadataAudit
}

export interface LosslessStripFileReport {
  file: File
  result: LosslessStripResult
  beforeContainer: BinaryContainerInspection
  beforeAudit: SensitiveMetadataAudit
  afterContainer: BinaryContainerInspection
  afterAudit: SensitiveMetadataAudit
  elapsedMs: number
}

export interface NormalizedLogoImage {
  file: File
  pngBytes: Uint8Array<ArrayBuffer>
  width: number
  height: number
}

export interface BatchQueueItemInput {
  id: string
  file: File
}

export interface BatchQueueItemUpdate {
  status: "ready" | "running" | "done" | "error"
  result?: ImageWatermarkRenderResult
  errorCode?: ImageWatermarkErrorCode
}

export interface StripQueueItemUpdate {
  status: "ready" | "running" | "done" | "error"
  report?: LosslessStripFileReport
  errorCode?: ImageWatermarkErrorCode
}

function isAbortError(cause: unknown): boolean {
  if (!cause) return false
  if (cause instanceof ImageWatermarkError && cause.code === "cancelled") return true
  if (cause instanceof DOMException && cause.name === "AbortError") return true
  if (cause instanceof Error && cause.name === "AbortError") return true
  return false
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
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

export function normalizeImageWatermarkError(
  cause: unknown,
  fallbackCode: ImageWatermarkErrorCode = "workerFailed",
): ImageWatermarkError {
  if (cause instanceof ImageWatermarkError) return cause
  if (isAbortError(cause)) return new ImageWatermarkError("cancelled")
  if (cause instanceof Error) {
    if (cause.message.startsWith(IMAGE_WATERMARK_WORKER_ERR_PREFIX)) {
      try {
        const parsed = JSON.parse(
          cause.message.slice(IMAGE_WATERMARK_WORKER_ERR_PREFIX.length),
        ) as { code?: ImageWatermarkErrorCode; detail?: string }
        if (parsed.code) return new ImageWatermarkError(parsed.code, parsed.detail ?? "")
      } catch {
        // Fall through
      }
    }
    if (cause.message === "WORKER_CANVAS_UNAVAILABLE") {
      return new ImageWatermarkError("canvasUnavailable", "WORKER_CANVAS_UNAVAILABLE")
    }
  }
  return new ImageWatermarkError(fallbackCode, cause instanceof Error ? cause.message : "")
}

async function runExifrPrivacyScanDirect(
  bytes: Uint8Array,
  container: BinaryContainerInspection,
): Promise<Record<string, unknown> | null> {
  const exifr = (await import("exifr")).default
  if (container.format === "webp") {
    if (!container.webpExifPayload || container.webpExifPayload.byteLength < 8) {
      return null
    }
    try {
      const parsed = (await exifr.parse(container.webpExifPayload, {
        tiff: true,
        xmp: true,
        iptc: true,
        icc: false,
      })) as Record<string, unknown> | undefined
      return parsed ?? null
    } catch {
      return null
    }
  }
  try {
    const parsed = (await exifr.parse(bytes, {
      tiff: true,
      xmp: true,
      iptc: true,
      jfif: false,
      ihdr: false,
      icc: false,
    })) as Record<string, unknown> | undefined
    return parsed ?? null
  } catch {
    return null
  }
}

async function executeWorkerRequest(
  request: ImageWatermarkWorkerRequest,
  options: {
    signal?: AbortSignal
    onProgress?: (pct: number) => void
    transfer?: Transferable[]
  } = {},
): Promise<ImageWatermarkWorkerResponse> {
  if (options.signal?.aborted) throw workerTaskCancelledError()
  if (typeof Worker === "undefined") {
    throw new ImageWatermarkError("workerFailed", "WORKER_UNAVAILABLE")
  }

  let worker: Worker
  try {
    worker = new Worker(new URL("../workers/image-watermark.worker.ts", import.meta.url), {
      type: "module",
    })
  } catch {
    throw new ImageWatermarkError("workerFailed", "WORKER_UNAVAILABLE")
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
    return await runWorkerTask<ImageWatermarkWorkerResponse>(worker, request, {
      signal: timeoutController.signal,
      onProgress: options.onProgress,
      transfer: options.transfer,
    })
  } catch (cause) {
    if (timedOut) throw new ImageWatermarkError("timeout")
    throw normalizeImageWatermarkError(cause)
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener("abort", onParentAbort)
  }
}

async function decodeImageInBrowserMainThread(
  file: File,
  signal?: AbortSignal,
): Promise<{
  source: CanvasImageSource
  width: number
  height: number
  cleanup: () => void
  detectedFormat: LosslessImageFormat | null
}> {
  if (signal?.aborted) throw new ImageWatermarkError("cancelled")
  if (!file || file.size === 0) throw new ImageWatermarkError("emptyFile")
  if (file.size > IMAGE_WATERMARK_LIMITS.inputBytes) {
    throw new ImageWatermarkError("inputTooLarge")
  }
  const bytes = await readBlobBytes(file)
  if (signal?.aborted) throw new ImageWatermarkError("cancelled")
  const detectedFormat = detectImageFormat(bytes)
  if (detectedFormat) inspectRasterHeader(bytes)

  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
      checkSingleImageDimensions(bitmap.width, bitmap.height)
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
        detectedFormat,
      }
    } catch (err) {
      if (err instanceof ImageWatermarkError) throw err
    }
  }

  if (typeof document === "undefined" || typeof Image === "undefined") {
    throw new ImageWatermarkError("canvasUnavailable")
  }

  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image()
      const onAbort = () => {
        element.src = ""
        reject(new ImageWatermarkError("cancelled"))
      }
      signal?.addEventListener("abort", onAbort, { once: true })
      element.onload = () => {
        signal?.removeEventListener("abort", onAbort)
        resolve(element)
      }
      element.onerror = () => {
        signal?.removeEventListener("abort", onAbort)
        reject(new ImageWatermarkError("corruptImage"))
      }
      element.src = url
    })
    const width = img.naturalWidth || img.width
    const height = img.naturalHeight || img.height
    checkSingleImageDimensions(width, height)
    return { source: img, width, height, cleanup: () => {}, detectedFormat }
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function encodeHtmlCanvasBlob(
  canvas: HTMLCanvasElement,
  format: OutputImageFormat,
  qualityPct: number,
): Promise<Blob> {
  const mime = formatToMime(format)
  const quality = Math.min(1, Math.max(0.1, qualityPct / 100))
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, mime, format === "png" ? undefined : quality),
  )
  if (!blob || blob.size === 0) throw new ImageWatermarkError("canvasUnavailable")
  if (blob.type && blob.type !== mime) throw new ImageWatermarkError("unsupportedFormat", blob.type)
  if (blob.size > IMAGE_WATERMARK_LIMITS.batchOutputBytes) {
    throw new ImageWatermarkError("outputTooLarge")
  }
  return blob
}

async function renderIdWatermarkMainThread(
  file: File,
  options: IdWatermarkOptions,
  signal?: AbortSignal,
): Promise<ImageWatermarkRenderResult> {
  if (typeof document === "undefined") throw new ImageWatermarkError("canvasUnavailable")
  const started = performance.now()
  const validated = validateIdWatermarkOptions(options)
  const decoded = await decodeImageInBrowserMainThread(file, signal)
  const canvas = document.createElement("canvas")
  try {
    canvas.width = decoded.width
    canvas.height = decoded.height
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new ImageWatermarkError("canvasUnavailable")
    if (validated.outputFormat === "jpeg") {
      ctx.fillStyle = "#ffffff"
      ctx.fillRect(0, 0, decoded.width, decoded.height)
    }
    ctx.drawImage(decoded.source, 0, 0)
    drawIdWatermarkOnContext(ctx, decoded.width, decoded.height, validated)
    const blob = await encodeHtmlCanvasBlob(canvas, validated.outputFormat, validated.qualityPct)
    const ext = formatToExtension(validated.outputFormat)
    return {
      file: new File([blob], `${sanitizeOutputStem(file.name)}-watermarked.${ext}`, {
        type: formatToMime(validated.outputFormat),
      }),
      width: decoded.width,
      height: decoded.height,
      elapsedMs: Math.max(1, Math.round(performance.now() - started)),
      format: validated.outputFormat,
    }
  } finally {
    decoded.cleanup()
    canvas.width = 1
    canvas.height = 1
  }
}

async function renderBatchItemMainThread(
  file: File,
  outputName: string,
  options: BatchLogoOptions,
  logoPngBytes: Uint8Array | undefined,
  signal?: AbortSignal,
): Promise<ImageWatermarkRenderResult> {
  if (typeof document === "undefined") throw new ImageWatermarkError("canvasUnavailable")
  const started = performance.now()
  const validated = validateBatchLogoOptions(
    options,
    Boolean(logoPngBytes && logoPngBytes.byteLength > 0),
  )
  const decoded = await decodeImageInBrowserMainThread(file, signal)
  let logoDecoded: Awaited<ReturnType<typeof decodeImageInBrowserMainThread>> | null = null
  const canvas = document.createElement("canvas")
  try {
    if (validated.logoEnabled && logoPngBytes && logoPngBytes.byteLength > 0) {
      const logoFile = new File([new Uint8Array(logoPngBytes)], "logo.png", { type: "image/png" })
      logoDecoded = await decodeImageInBrowserMainThread(logoFile, signal)
    }
    const targetFormat: OutputImageFormat =
      validated.outputFormat === "match"
        ? (decoded.detectedFormat ?? "png")
        : validated.outputFormat
    canvas.width = decoded.width
    canvas.height = decoded.height
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new ImageWatermarkError("canvasUnavailable")
    if (targetFormat === "jpeg") {
      ctx.fillStyle = "#ffffff"
      ctx.fillRect(0, 0, decoded.width, decoded.height)
    }
    ctx.drawImage(decoded.source, 0, 0)
    drawBatchWatermarkOnContext(
      ctx,
      decoded.width,
      decoded.height,
      validated,
      logoDecoded
        ? { image: logoDecoded.source, width: logoDecoded.width, height: logoDecoded.height }
        : null,
    )
    const blob = await encodeHtmlCanvasBlob(canvas, targetFormat, validated.qualityPct)
    const ext = formatToExtension(targetFormat)
    const normalizedName = outputName.replace(/\.[^./\\]+$/, "") + `.${ext}`
    return {
      file: new File([blob], normalizedName, { type: formatToMime(targetFormat) }),
      width: decoded.width,
      height: decoded.height,
      elapsedMs: Math.max(1, Math.round(performance.now() - started)),
      format: targetFormat,
    }
  } finally {
    decoded.cleanup()
    logoDecoded?.cleanup()
    canvas.width = 1
    canvas.height = 1
  }
}

export async function renderIdWatermarkFile(
  file: File,
  options: IdWatermarkOptions,
  context: ImageWatermarkTaskContext = {},
): Promise<ImageWatermarkRenderResult> {
  if (context.signal?.aborted) throw new ImageWatermarkError("cancelled")
  validateIdWatermarkOptions(options)
  context.onProgress?.({ current: 0, total: 1, name: file.name })
  try {
    const response = await executeWorkerRequest(
      { type: "render-id", file, options },
      { signal: context.signal },
    )
    if (response.type !== "render-id") throw new ImageWatermarkError("workerFailed")
    context.onProgress?.({ current: 1, total: 1, name: file.name })
    return {
      file: response.file,
      width: response.width,
      height: response.height,
      elapsedMs: response.elapsedMs,
      format: response.format,
    }
  } catch (cause) {
    const normalized = normalizeImageWatermarkError(cause)
    if (
      normalized.code === "workerFailed" ||
      (normalized.code === "canvasUnavailable" &&
        normalized.detail.includes("WORKER_CANVAS_UNAVAILABLE"))
    ) {
      const result = await renderIdWatermarkMainThread(file, options, context.signal)
      context.onProgress?.({ current: 1, total: 1, name: file.name })
      return result
    }
    throw normalized
  }
}

export async function renderBatchLogoItems(
  items: readonly BatchQueueItemInput[],
  optionsInput: BatchLogoOptions,
  logoPngBytes: Uint8Array | undefined,
  context: {
    signal?: AbortSignal
    onItemUpdate: (id: string, update: BatchQueueItemUpdate) => void
    onProgress?: (progress: { current: number; total: number; name?: string }) => void
  },
): Promise<{ completedCount: number; totalOutputBytes: number }> {
  if (context.signal?.aborted) throw new ImageWatermarkError("cancelled")
  const options = validateBatchLogoOptions(
    optionsInput,
    Boolean(logoPngBytes && logoPngBytes.byteLength > 0),
  )
  checkBatchImageQueueBudget(items.map((item) => ({ size: item.file.size })))

  const usedNames = new Set<string>()
  let totalPixels = 0
  let totalOutputBytes = 0
  let completedCount = 0

  for (let i = 0; i < items.length; i++) {
    if (context.signal?.aborted) throw new ImageWatermarkError("cancelled")
    const item = items[i]
    context.onItemUpdate(item.id, { status: "running" })
    context.onProgress?.({ current: i, total: items.length, name: item.file.name })

    try {
      const headerBytes = await readBlobBytes(item.file.slice(0, 65536))
      const detectedFormat = detectImageFormat(headerBytes)
      if (detectedFormat) {
        // Full header check on entire file ensures bad dimensions or corrupt chunks stop early
        const fullBytes = await readBlobBytes(item.file)
        const header = inspectRasterHeader(fullBytes)
        totalPixels += header.width * header.height
        if (totalPixels > IMAGE_WATERMARK_LIMITS.maxBatchTotalPixels) {
          throw new ImageWatermarkError("batchPixelBudget")
        }
      }

      const targetExt = formatToExtension(
        options.outputFormat === "match" ? (detectedFormat ?? "png") : options.outputFormat,
      )
      const outputName = uniqueOutputFilename(item.file.name, "watermark", targetExt, usedNames)

      let result: ImageWatermarkRenderResult
      try {
        const response = await executeWorkerRequest(
          {
            type: "render-batch-item",
            file: item.file,
            outputName,
            options,
            logoPngBytes,
          },
          { signal: context.signal },
        )
        if (response.type !== "render-batch-item") throw new ImageWatermarkError("workerFailed")
        result = {
          file: response.file,
          width: response.width,
          height: response.height,
          elapsedMs: response.elapsedMs,
          format: response.format,
        }
      } catch (workerCause) {
        const normalized = normalizeImageWatermarkError(workerCause)
        if (
          normalized.code === "workerFailed" ||
          (normalized.code === "canvasUnavailable" &&
            normalized.detail.includes("WORKER_CANVAS_UNAVAILABLE"))
        ) {
          result = await renderBatchItemMainThread(
            item.file,
            outputName,
            options,
            logoPngBytes,
            context.signal,
          )
        } else {
          throw normalized
        }
      }

      if (!detectedFormat) {
        totalPixels += result.width * result.height
        if (totalPixels > IMAGE_WATERMARK_LIMITS.maxBatchTotalPixels) {
          throw new ImageWatermarkError("batchPixelBudget")
        }
      }
      totalOutputBytes += result.file.size
      if (totalOutputBytes > IMAGE_WATERMARK_LIMITS.batchOutputBytes) {
        throw new ImageWatermarkError("outputTooLarge")
      }

      completedCount++
      context.onItemUpdate(item.id, { status: "done", result })
      context.onProgress?.({ current: i + 1, total: items.length, name: item.file.name })
    } catch (cause) {
      const err = normalizeImageWatermarkError(cause, "corruptImage")
      if (err.code === "cancelled") throw err
      context.onItemUpdate(item.id, { status: "error", errorCode: err.code })
      if (err.code === "batchPixelBudget" || err.code === "outputTooLarge") {
        throw err
      }
    }
  }

  return { completedCount, totalOutputBytes }
}

export async function inspectImagePrivacyFile(
  file: File,
  context: ImageWatermarkTaskContext = {},
): Promise<ImagePrivacyInspection> {
  if (context.signal?.aborted) throw new ImageWatermarkError("cancelled")
  if (!file || file.size === 0) throw new ImageWatermarkError("emptyFile")
  if (file.size > IMAGE_WATERMARK_LIMITS.inputBytes) {
    throw new ImageWatermarkError("inputTooLarge")
  }
  const bytes = await readBlobBytes(file)
  if (context.signal?.aborted) throw new ImageWatermarkError("cancelled")

  try {
    const workerCopy = new Uint8Array(bytes)
    const response = await executeWorkerRequest(
      { type: "inspect-privacy", bytes: workerCopy },
      { signal: context.signal, transfer: [workerCopy.buffer] },
    )
    if (response.type !== "inspect-privacy") throw new ImageWatermarkError("workerFailed")
    return { container: response.container, audit: response.audit }
  } catch (cause) {
    const normalized = normalizeImageWatermarkError(cause)
    if (normalized.code !== "workerFailed") throw normalized
    const container = inspectBinaryContainerMetadata(bytes)
    const exifrData = await runExifrPrivacyScanDirect(bytes, container)
    const audit = extractSensitiveSummary(exifrData, container)
    return { container, audit }
  }
}

export async function stripSingleImageLosslessly(
  file: File,
  options: LosslessStripOptions,
  outputFilename?: string,
  signal?: AbortSignal,
): Promise<LosslessStripFileReport> {
  if (signal?.aborted) throw new ImageWatermarkError("cancelled")
  if (!file || file.size === 0) throw new ImageWatermarkError("emptyFile")
  if (file.size > IMAGE_WATERMARK_LIMITS.inputBytes) {
    throw new ImageWatermarkError("inputTooLarge")
  }
  const bytes = await readBlobBytes(file)
  if (signal?.aborted) throw new ImageWatermarkError("cancelled")

  const buildReport = (
    result: LosslessStripResult,
    beforeContainer: BinaryContainerInspection,
    beforeAudit: SensitiveMetadataAudit,
    afterContainer: BinaryContainerInspection,
    afterAudit: SensitiveMetadataAudit,
    elapsedMs: number,
  ): LosslessStripFileReport => {
    const ext = formatToExtension(result.format)
    const finalName =
      outputFilename ?? `${sanitizeOutputStem(file.name)}-clean.${ext}`
    return {
      file: new File([result.bytes], finalName, { type: result.mime }),
      result,
      beforeContainer,
      beforeAudit,
      afterContainer,
      afterAudit,
      elapsedMs,
    }
  }

  try {
    const workerCopy = new Uint8Array(bytes)
    const response = await executeWorkerRequest(
      { type: "strip-lossless", bytes: workerCopy, options },
      { signal, transfer: [workerCopy.buffer] },
    )
    if (response.type !== "strip-lossless") throw new ImageWatermarkError("workerFailed")
    return buildReport(
      response.result,
      response.beforeContainer,
      response.beforeAudit,
      response.afterContainer,
      response.afterAudit,
      response.elapsedMs,
    )
  } catch (cause) {
    const normalized = normalizeImageWatermarkError(cause)
    if (normalized.code !== "workerFailed") throw normalized
    const started = performance.now()
    const beforeContainer = inspectBinaryContainerMetadata(bytes)
    const beforeExif = await runExifrPrivacyScanDirect(bytes, beforeContainer)
    const beforeAudit = extractSensitiveSummary(beforeExif, beforeContainer)

    const result = stripImageMetadataLossless(bytes, options)
    const afterContainer = inspectBinaryContainerMetadata(result.bytes)
    const afterExif = await runExifrPrivacyScanDirect(result.bytes, afterContainer)
    const afterAudit = extractSensitiveSummary(afterExif, afterContainer)

    return buildReport(
      result,
      beforeContainer,
      beforeAudit,
      afterContainer,
      afterAudit,
      Math.max(1, Math.round(performance.now() - started)),
    )
  }
}

export async function stripImagesLosslessly(
  items: readonly BatchQueueItemInput[],
  options: LosslessStripOptions,
  context: {
    signal?: AbortSignal
    onItemUpdate: (id: string, update: StripQueueItemUpdate) => void
    onProgress?: (progress: { current: number; total: number; name?: string }) => void
  },
): Promise<{ completedCount: number; totalOutputBytes: number }> {
  if (context.signal?.aborted) throw new ImageWatermarkError("cancelled")
  checkBatchImageQueueBudget(items.map((item) => ({ size: item.file.size })))

  const usedNames = new Set<string>()
  let totalOutputBytes = 0
  let completedCount = 0

  for (let i = 0; i < items.length; i++) {
    if (context.signal?.aborted) throw new ImageWatermarkError("cancelled")
    const item = items[i]
    context.onItemUpdate(item.id, { status: "running" })
    context.onProgress?.({ current: i, total: items.length, name: item.file.name })

    try {
      const headerBuf = await readBlobBytes(item.file.slice(0, 64))
      const fmt = detectImageFormat(headerBuf)
      if (!fmt) throw new ImageWatermarkError("unsupportedFormat")
      const outName = uniqueOutputFilename(
        item.file.name,
        "clean",
        formatToExtension(fmt),
        usedNames,
      )
      const report = await stripSingleImageLosslessly(
        item.file,
        options,
        outName,
        context.signal,
      )
      totalOutputBytes += report.file.size
      if (totalOutputBytes > IMAGE_WATERMARK_LIMITS.batchOutputBytes) {
        throw new ImageWatermarkError("outputTooLarge")
      }
      completedCount++
      context.onItemUpdate(item.id, { status: "done", report })
      context.onProgress?.({ current: i + 1, total: items.length, name: item.file.name })
    } catch (cause) {
      const err = normalizeImageWatermarkError(cause, "corruptImage")
      if (err.code === "cancelled") throw err
      context.onItemUpdate(item.id, { status: "error", errorCode: err.code })
      if (err.code === "outputTooLarge") throw err
    }
  }

  return { completedCount, totalOutputBytes }
}

export async function createWatermarkArchiveZip(
  files: readonly File[],
  archiveName: string,
  manifestData: Record<string, unknown>,
  context: ImageWatermarkTaskContext = {},
): Promise<File> {
  if (context.signal?.aborted) throw new ImageWatermarkError("cancelled")
  if (files.length === 0) throw new ImageWatermarkError("invalidOptions")

  const sources: Array<{ name: string; data: Uint8Array<ArrayBuffer> }> = []
  let totalBytes = 0
  for (let i = 0; i < files.length; i++) {
    if (context.signal?.aborted) throw new ImageWatermarkError("cancelled")
    const file = files[i]
    totalBytes += file.size
    if (totalBytes > IMAGE_WATERMARK_LIMITS.batchOutputBytes) {
      throw new ImageWatermarkError("outputTooLarge")
    }
    sources.push({
      name: `images/${file.name}`,
      data: await readBlobBytes(file),
    })
    context.onProgress?.({ current: i + 1, total: files.length, name: file.name })
  }

  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifestData, null, 2))
  sources.push({
    name: "manifest.json",
    data: manifestBytes as Uint8Array<ArrayBuffer>,
  })

  try {
    const zipBytes = await createZip(sources, { level: 0, signal: context.signal })
    if (zipBytes.byteLength > IMAGE_WATERMARK_LIMITS.batchOutputBytes) {
      throw new ImageWatermarkError("outputTooLarge")
    }
    return new File([zipBytes], archiveName, { type: "application/zip" })
  } catch (cause) {
    if (cause instanceof Error && cause.message.includes("cancelled")) {
      throw new ImageWatermarkError("cancelled")
    }
    if (cause instanceof Error && cause.message.includes("outputLimit")) {
      throw new ImageWatermarkError("outputTooLarge")
    }
    throw normalizeImageWatermarkError(cause, "workerFailed")
  }
}

export async function normalizeLogoImageFile(
  file: File,
  signal?: AbortSignal,
): Promise<NormalizedLogoImage> {
  if (signal?.aborted) throw new ImageWatermarkError("cancelled")
  if (!file || file.size === 0) throw new ImageWatermarkError("invalidLogo")
  if (file.size > IMAGE_WATERMARK_LIMITS.stampBytes) {
    throw new ImageWatermarkError("invalidLogo", "Logo exceeds 10 MB limit")
  }

  const bytes = await readBlobBytes(file)
  const isSvg =
    file.type === "image/svg+xml" ||
    file.name.toLowerCase().endsWith(".svg") ||
    /^\s*(?:<\?xml[\s\S]*?\?>\s*)?<svg[\s>]/i.test(
      new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 512)),
    )

  if (typeof document === "undefined") {
    throw new ImageWatermarkError("invalidLogo")
  }

  let objectUrl: string
  if (isSvg) {
    const rawSvg = new TextDecoder("utf-8", { fatal: false }).decode(bytes)
    const DOMPurify = (await import("dompurify")).default
    const sanitized = DOMPurify.sanitize(rawSvg, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ["script", "foreignObject"],
    })
    if (!sanitized || !/<svg\b/i.test(sanitized)) {
      throw new ImageWatermarkError("invalidLogo", "Invalid SVG logo")
    }
    objectUrl = URL.createObjectURL(new Blob([sanitized], { type: "image/svg+xml" }))
  } else {
    const fmt = detectImageFormat(bytes)
    if (fmt) inspectRasterHeader(bytes)
    objectUrl = URL.createObjectURL(file)
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image()
      const onAbort = () => {
        element.src = ""
        reject(new ImageWatermarkError("cancelled"))
      }
      signal?.addEventListener("abort", onAbort, { once: true })
      element.onload = () => {
        signal?.removeEventListener("abort", onAbort)
        resolve(element)
      }
      element.onerror = () => {
        signal?.removeEventListener("abort", onAbort)
        reject(new ImageWatermarkError("invalidLogo"))
      }
      element.src = objectUrl
    })

    const rawW = img.naturalWidth || img.width || 320
    const rawH = img.naturalHeight || img.height || 320
    checkSingleImageDimensions(rawW, rawH)
    const scale = Math.min(1, 1024 / Math.max(rawW, rawH))
    const targetW = Math.max(1, Math.round(rawW * scale))
    const targetH = Math.max(1, Math.round(rawH * scale))

    const canvas = document.createElement("canvas")
    canvas.width = targetW
    canvas.height = targetH
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new ImageWatermarkError("canvasUnavailable")
    ctx.drawImage(img, 0, 0, targetW, targetH)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
    canvas.width = 1
    canvas.height = 1
    if (!blob) throw new ImageWatermarkError("invalidLogo")
    const pngBytes = await readBlobBytes(blob)
    const outFile = new File([pngBytes], `${sanitizeOutputStem(file.name, "logo")}.png`, {
      type: "image/png",
    })
    return { file: outFile, pngBytes, width: targetW, height: targetH }
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export async function createSampleIdCardFile(signal?: AbortSignal): Promise<File> {
  if (signal?.aborted) throw new ImageWatermarkError("cancelled")
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas")
    canvas.width = 1120
    canvas.height = 700
    const ctx = canvas.getContext("2d")
    if (ctx) {
      ctx.fillStyle = "#f4f7f5"
      ctx.fillRect(0, 0, 1120, 700)
      ctx.strokeStyle = "#cbd5e1"
      ctx.lineWidth = 4
      ctx.strokeRect(24, 24, 1072, 652)

      // Header band
      ctx.fillStyle = "#1e3a5f"
      ctx.fillRect(48, 48, 1024, 88)
      ctx.fillStyle = "#ffffff"
      ctx.font = 'bold 34px "Microsoft YaHei", sans-serif'
      ctx.fillText("演示测试证件卡片 · SAMPLE VERIFICATION CARD", 76, 104)

      // Synthetic avatar box
      ctx.fillStyle = "#e2e8f0"
      ctx.fillRect(740, 180, 270, 340)
      ctx.fillStyle = "#64748b"
      ctx.beginPath()
      ctx.arc(875, 295, 58, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(875, 485, 100, Math.PI, Math.PI * 2)
      ctx.fill()

      // Synthetic mock fields
      ctx.fillStyle = "#0f172a"
      ctx.font = '600 28px "Microsoft YaHei", sans-serif'
      const lines = [
        "姓 名 / Name：示例用户 (Sample User)",
        "性 别 / Gender：—    民 族：示例",
        "有效期限 / Valid：2024.01.01 - 2034.01.01",
        "证件编号 / ID：00000019900101000X",
        "用途说明：本图仅为前端本地水印测试样例",
      ]
      lines.forEach((line, idx) => {
        ctx.fillText(line, 84, 224 + idx * 72)
      })

      ctx.fillStyle = "#475569"
      ctx.font = '22px "Microsoft YaHei", sans-serif'
      ctx.fillText("NOT A REAL GOVERNMENT DOCUMENT · LOCAL DEMO ONLY", 84, 616)

      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
      canvas.width = 1
      canvas.height = 1
      if (blob && blob.size > 0) {
        return new File([blob], "sample-id-card.png", { type: "image/png" })
      }
    }
  }
  const fallbackPixels = new Uint8Array(64 * 40 * 4).fill(235)
  const png = encodeRgbaToPng(fallbackPixels, 64, 40, 4)
  return new File([png], "sample-id-card.png", { type: "image/png" })
}

export async function createSampleLogoPngFile(signal?: AbortSignal): Promise<NormalizedLogoImage> {
  if (signal?.aborted) throw new ImageWatermarkError("cancelled")
  const size = 280
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas")
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext("2d")
    if (ctx) {
      const c = size / 2
      ctx.strokeStyle = "#dc2626"
      ctx.lineWidth = 8
      ctx.beginPath()
      ctx.arc(c, c, c - 14, 0, Math.PI * 2)
      ctx.stroke()

      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.arc(c, c, c - 26, 0, Math.PI * 2)
      ctx.stroke()

      ctx.fillStyle = "#dc2626"
      ctx.font = 'bold 28px "Microsoft YaHei", sans-serif'
      ctx.textAlign = "center"
      ctx.textBaseline = "middle"
      ctx.fillText("DEMO SEAL", c, c - 18)
      ctx.font = '600 22px "Microsoft YaHei", sans-serif'
      ctx.fillText("本地印章样例", c, c + 24)

      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
      canvas.width = 1
      canvas.height = 1
      if (blob && blob.size > 0) {
        const pngBytes = await readBlobBytes(blob)
        return {
          file: new File([pngBytes], "sample-seal.png", { type: "image/png" }),
          pngBytes,
          width: size,
          height: size,
        }
      }
    }
  }
  const rgba = new Uint8Array(32 * 32 * 4)
  for (let i = 0; i < 32 * 32; i++) {
    rgba[i * 4] = 220
    rgba[i * 4 + 1] = 38
    rgba[i * 4 + 2] = 38
    rgba[i * 4 + 3] = 220
  }
  const pngBytes = encodeRgbaToPng(rgba, 32, 32, 4)
  return {
    file: new File([pngBytes], "sample-seal.png", { type: "image/png" }),
    pngBytes,
    width: 32,
    height: 32,
  }
}

export async function createSampleExifPhotoFile(signal?: AbortSignal): Promise<File> {
  if (signal?.aborted) throw new ImageWatermarkError("cancelled")
  let baseJpegBytes: Uint8Array | null = null
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas")
    canvas.width = 800
    canvas.height = 520
    const ctx = canvas.getContext("2d")
    if (ctx) {
      const grad = ctx.createLinearGradient(0, 0, 800, 520)
      grad.addColorStop(0, "#1e3a5f")
      grad.addColorStop(0.55, "#40702e")
      grad.addColorStop(1, "#cbd5e1")
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, 800, 520)
      ctx.fillStyle = "#ffffff"
      ctx.font = 'bold 32px "Microsoft YaHei", sans-serif'
      ctx.fillText("Sample Photo with Embedded GPS & EXIF", 56, 220)
      ctx.font = '22px "Microsoft YaHei", sans-serif'
      ctx.fillText("Camera: DemoCam Studio Pro X1 · 39.9042°N, 116.4074°E", 56, 276)
      ctx.fillText("Includes APP1 EXIF + APP1 XMP + APP2 ICC + COM", 56, 320)

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.9),
      )
      canvas.width = 1
      canvas.height = 1
      if (blob && blob.size > 0) {
        const candidate = await readBlobBytes(blob)
        if (detectImageFormat(candidate) === "jpeg") {
          baseJpegBytes = candidate
        }
      }
    }
  }
  const injected = injectSampleMetadataIntoJpeg(baseJpegBytes ?? MINIMAL_BASELINE_JPEG)
  return new File([injected], "sample-gps-photo.jpg", { type: "image/jpeg" })
}
