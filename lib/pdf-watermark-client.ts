import type { PDFDocumentLoadingTask, PDFWorker, RenderTask } from "pdfjs-dist"
import { loadPdfJs, pdfJsOptions } from "./pdfjs-runtime"
import {
  applyPdfStraddleSeal,
  applyPdfWatermark,
  assembleFlattenedBitmapPdf,
  cleanPdfMetadata,
  createPdfWatermarkSampleContract,
  createSampleSealPngBytes,
  decodePngToRgba,
  encodeRgbaToPng,
  inspectPdfWatermarkDocument,
  PDF_WATERMARK_LIMITS,
  PDF_WATERMARK_WORKER_ERROR_PREFIX,
  PdfWatermarkError,
  planFlattenPdfBudget,
  rasterizeTextPatternOnCanvas,
  rasterizeTextPatternWithOffscreenCanvas,
  sanitizeWatermarkOutputStem,
  type ApplyPdfWatermarkOptions,
  type ApplyPdfWatermarkResult,
  type ApplyStraddleSealResult,
  type CleanPdfMetadataResult,
  type FlattenBudgetOptions,
  type FlattenBudgetPlan,
  type FlattenedPageImageInput,
  type FlattenImageFormat,
  type PdfMetadataInspection,
  type PdfMetadataPolicy,
  type PdfWatermarkDocumentInspection,
  type PdfWatermarkErrorCode,
  type RasterizedWatermarkPattern,
  type RasterizeTextPatternOptions,
  type StraddleSealOptions,
  type StraddleSealPagePlacement,
} from "./pdf-watermark-tools"
import { runWorkerTask } from "./worker-task"

export type PdfWatermarkWorkerRequest =
  | { type: "inspect"; bytes: Uint8Array; name: string }
  | { type: "sample-contract" }
  | { type: "sample-seal"; sizePx?: number }
  | { type: "rasterize-text"; options: RasterizeTextPatternOptions }
  | {
      type: "apply-watermark"
      bytes: Uint8Array
      name: string
      options: Omit<ApplyPdfWatermarkOptions, "onProgress">
    }
  | {
      type: "apply-straddle-seal"
      bytes: Uint8Array
      name: string
      options: Omit<StraddleSealOptions, "onProgress">
    }
  | {
      type: "clean-metadata"
      bytes: Uint8Array
      name: string
      policy: PdfMetadataPolicy
    }
  | {
      type: "assemble-flattened"
      renderedPages: FlattenedPageImageInput[]
      metadataPolicy?: PdfMetadataPolicy
      sourcePdfBytes?: Uint8Array
    }
  | {
      type: "encode-bitmap"
      bitmap: ImageBitmap
      format: FlattenImageFormat
      quality?: number
    }

export type PdfWatermarkWorkerResponse =
  | { type: "inspect"; inspection: PdfWatermarkDocumentInspection }
  | {
      type: "sample-contract"
      name: string
      bytes: Uint8Array<ArrayBuffer>
      inspection: PdfWatermarkDocumentInspection
    }
  | {
      type: "sample-seal"
      name: string
      bytes: Uint8Array<ArrayBuffer>
    }
  | { type: "rasterize-text"; pattern: RasterizedWatermarkPattern }
  | { type: "apply-watermark"; result: ApplyPdfWatermarkResult }
  | { type: "apply-straddle-seal"; result: ApplyStraddleSealResult }
  | { type: "clean-metadata"; result: CleanPdfMetadataResult }
  | {
      type: "assemble-flattened"
      result: { bytes: Uint8Array<ArrayBuffer>; pageCount: number; metadata: PdfMetadataInspection }
    }
  | { type: "encode-bitmap"; bytes: Uint8Array<ArrayBuffer> }

export type PdfWatermarkStage =
  | "inspecting"
  | "rasterizing"
  | "watermarking"
  | "sealing"
  | "rendering"
  | "assembling"
  | "cleaning"

export interface PdfWatermarkProgress {
  stage: PdfWatermarkStage
  current: number
  total: number
  pageNumber?: number
}

export interface PdfWatermarkTaskContext {
  signal?: AbortSignal
  onProgress?: (progress: PdfWatermarkProgress) => void
}

export interface FlattenExecutionOptions extends FlattenBudgetOptions {
  enabled: boolean
  inspection?: PdfWatermarkDocumentInspection
}

export interface ApplyWatermarkFileResult {
  file: File
  pageCount: number
  targetPages: number[]
  embeddedWatermarkXObjects: number
  totalPlacementsDrawn: number
  flattened: boolean
  effectiveFlattenDpi?: number
  flattenDownscaled?: boolean
  metadata: PdfMetadataInspection
  elapsedMs: number
}

export interface ApplyStraddleSealFileResult {
  file: File
  pageCount: number
  placements: StraddleSealPagePlacement[]
  flattened: boolean
  effectiveFlattenDpi?: number
  flattenDownscaled?: boolean
  metadata: PdfMetadataInspection
  elapsedMs: number
}

export interface CleanMetadataFileResult {
  file: File
  pageCount: number
  metadata: PdfMetadataInspection
  elapsedMs: number
}

const WORKER_TIMEOUT_MS = 60_000
const PAGE_RENDER_TIMEOUT_MS = 45_000

function isAbortLikeError(cause: unknown): boolean {
  if (!cause) return false
  if (cause instanceof PdfWatermarkError && cause.code === "cancelled") return true
  if (cause instanceof DOMException && cause.name === "AbortError") return true
  if (
    cause instanceof Error &&
    (cause.name === "AbortError" || cause.name === "RenderingCancelledException")
  ) {
    return true
  }
  return false
}

export function normalizePdfWatermarkError(
  cause: unknown,
  fallbackCode: PdfWatermarkErrorCode = "invalidPdf",
): PdfWatermarkError {
  if (cause instanceof PdfWatermarkError) return cause
  if (isAbortLikeError(cause)) return new PdfWatermarkError("cancelled")
  if (cause instanceof Error) {
    if (cause.message.startsWith(PDF_WATERMARK_WORKER_ERROR_PREFIX)) {
      try {
        const parsed = JSON.parse(
          cause.message.slice(PDF_WATERMARK_WORKER_ERROR_PREFIX.length),
        ) as { code?: PdfWatermarkErrorCode; detail?: string }
        if (parsed.code) {
          return new PdfWatermarkError(parsed.code, parsed.detail ?? "")
        }
      } catch {
        // Fall through
      }
    }
    if (/PasswordException|password/i.test(`${cause.name} ${cause.message}`)) {
      return new PdfWatermarkError("encrypted")
    }
  }
  return new PdfWatermarkError(fallbackCode, cause instanceof Error ? cause.message : "")
}

async function runPdfWatermarkWorker(
  request: PdfWatermarkWorkerRequest,
  options: {
    signal?: AbortSignal
    onProgress?: (pct: number) => void
    transfer?: Transferable[]
  } = {},
): Promise<PdfWatermarkWorkerResponse> {
  if (options.signal?.aborted) {
    throw new PdfWatermarkError("cancelled")
  }

  // In-process fallback when Web Workers are unavailable (SSR or jsdom tests)
  if (typeof Worker !== "function") {
    if (request.type === "inspect") {
      return {
        type: "inspect",
        inspection: await inspectPdfWatermarkDocument(request.bytes, request.name),
      }
    }
    if (request.type === "sample-contract") {
      const name = "sample-contract-4pages.pdf"
      const bytes = await createPdfWatermarkSampleContract()
      const inspection = await inspectPdfWatermarkDocument(bytes, name)
      return { type: "sample-contract", name, bytes, inspection }
    }
    if (request.type === "sample-seal") {
      return {
        type: "sample-seal",
        name: "sample-seal.png",
        bytes: createSampleSealPngBytes(request.sizePx ?? 240),
      }
    }
    if (request.type === "rasterize-text") {
      return {
        type: "rasterize-text",
        pattern: await rasterizeTextPatternWithOffscreenCanvas(request.options),
      }
    }
    if (request.type === "apply-watermark") {
      const result = await applyPdfWatermark(
        request.bytes,
        {
          ...request.options,
          onProgress: (completed, total) => {
            options.onProgress?.(total > 0 ? Math.round((completed / total) * 100) : 100)
          },
        },
        request.name,
      )
      return { type: "apply-watermark", result }
    }
    if (request.type === "apply-straddle-seal") {
      const result = await applyPdfStraddleSeal(
        request.bytes,
        {
          ...request.options,
          onProgress: (completed, total) => {
            options.onProgress?.(total > 0 ? Math.round((completed / total) * 100) : 100)
          },
        },
        request.name,
      )
      return { type: "apply-straddle-seal", result }
    }
    if (request.type === "clean-metadata") {
      return {
        type: "clean-metadata",
        result: await cleanPdfMetadata(request.bytes, request.policy, request.name),
      }
    }
    if (request.type === "assemble-flattened") {
      const result = await assembleFlattenedBitmapPdf(
        request.renderedPages,
        request.metadataPolicy,
        (completed, total) => {
          options.onProgress?.(total > 0 ? Math.round((completed / total) * 100) : 100)
        },
        request.sourcePdfBytes,
      )
      return { type: "assemble-flattened", result }
    }
    throw new PdfWatermarkError("canvasUnavailable")
  }

  let worker: Worker
  try {
    worker = new Worker(new URL("../workers/pdf-watermark.worker.ts", import.meta.url), {
      type: "module",
    })
  } catch (cause) {
    throw normalizePdfWatermarkError(cause, "workerFailed")
  }

  const timeoutController = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    timeoutController.abort()
  }, WORKER_TIMEOUT_MS)

  const onCallerAbort = () => timeoutController.abort()
  options.signal?.addEventListener("abort", onCallerAbort, { once: true })

  try {
    return await runWorkerTask<PdfWatermarkWorkerResponse>(worker, request, {
      signal: timeoutController.signal,
      onProgress: options.onProgress,
      transfer: options.transfer,
    })
  } catch (cause) {
    if (options.signal?.aborted) {
      throw new PdfWatermarkError("cancelled")
    }
    if (timedOut) {
      throw new PdfWatermarkError("timeout")
    }
    throw normalizePdfWatermarkError(cause, "workerFailed")
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener("abort", onCallerAbort)
  }
}

async function readBlobArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") {
    return blob.arrayBuffer()
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result)
      } else {
        reject(new PdfWatermarkError("invalidPdf"))
      }
    }
    reader.onerror = () => reject(reader.error ?? new PdfWatermarkError("invalidPdf"))
    reader.readAsArrayBuffer(blob)
  })
}

async function readCheckedPdfBytes(
  file: File,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  if (signal?.aborted) throw new PdfWatermarkError("cancelled")
  if (!file || file.size === 0) {
    throw new PdfWatermarkError("emptyFile", file?.name ?? "")
  }
  if (file.size > PDF_WATERMARK_LIMITS.inputBytes) {
    throw new PdfWatermarkError("inputTooLarge", file.name)
  }
  const buffer = await readBlobArrayBuffer(file)
  if (signal?.aborted) throw new PdfWatermarkError("cancelled")
  return new Uint8Array(buffer)
}

function hasPngSignature(bytes: Uint8Array): boolean {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10]
  if (bytes.byteLength < sig.length) return false
  for (let i = 0; i < sig.length; i++) {
    if (bytes[i] !== sig[i]) return false
  }
  return true
}

/**
 * Validate and normalize an uploaded PNG (or JPEG/WebP) stamp/seal image into safe PNG bytes
 * within the 20 MB / 20 MP / 16384 px guardrail limits.
 */
export async function normalizeStampImageFile(
  file: File,
  signal?: AbortSignal,
): Promise<{ pngBytes: Uint8Array<ArrayBuffer>; width: number; height: number }> {
  if (signal?.aborted) throw new PdfWatermarkError("cancelled")
  if (!file || file.size === 0) {
    throw new PdfWatermarkError("missingStampImage", file?.name ?? "")
  }
  if (file.size > PDF_WATERMARK_LIMITS.stampBytes) {
    throw new PdfWatermarkError("invalidStampImage", "Image exceeds 20 MB limit")
  }
  const rawBytes = new Uint8Array(await readBlobArrayBuffer(file))
  if (signal?.aborted) throw new PdfWatermarkError("cancelled")

  if (hasPngSignature(rawBytes)) {
    const decoded = decodePngToRgba(rawBytes)
    return { pngBytes: rawBytes, width: decoded.width, height: decoded.height }
  }

  // Convert non-PNG browser images (e.g. WebP / JPEG) to transparent PNG via ImageBitmap / Canvas
  if (typeof document === "undefined" && typeof OffscreenCanvas === "undefined") {
    throw new PdfWatermarkError("invalidStampImage", "PNG image required")
  }

  try {
    let bitmap: ImageBitmap | undefined
    let imgEl: HTMLImageElement | undefined
    let width = 0
    let height = 0

    if (typeof createImageBitmap === "function") {
      bitmap = await createImageBitmap(file)
      width = bitmap.width
      height = bitmap.height
    } else if (typeof document !== "undefined") {
      const url = URL.createObjectURL(file)
      try {
        imgEl = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image()
          img.onload = () => resolve(img)
          img.onerror = () => reject(new PdfWatermarkError("invalidStampImage"))
          img.src = url
        })
        width = imgEl.naturalWidth || imgEl.width
        height = imgEl.naturalHeight || imgEl.height
      } finally {
        URL.revokeObjectURL(url)
      }
    }

    if (
      width < 1 ||
      height < 1 ||
      width > PDF_WATERMARK_LIMITS.maxCanvasEdge ||
      height > PDF_WATERMARK_LIMITS.maxCanvasEdge ||
      width * height > PDF_WATERMARK_LIMITS.maxStampPixels
    ) {
      bitmap?.close()
      throw new PdfWatermarkError("invalidStampImage", `${width}x${height}`)
    }

    if (typeof OffscreenCanvas !== "undefined" && bitmap) {
      const canvas = new OffscreenCanvas(width, height)
      const ctx = canvas.getContext("2d")
      if (!ctx) {
        bitmap.close()
        throw new PdfWatermarkError("canvasUnavailable")
      }
      ctx.drawImage(bitmap, 0, 0)
      bitmap.close()
      const blob = await canvas.convertToBlob({ type: "image/png" })
      canvas.width = 1
      canvas.height = 1
      if (!blob || blob.size === 0) throw new PdfWatermarkError("invalidStampImage")
      const pngBytes = new Uint8Array(await blob.arrayBuffer())
      return { pngBytes, width, height }
    }

    if (typeof document !== "undefined" && (bitmap || imgEl)) {
      const canvas = document.createElement("canvas")
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext("2d")
      if (!ctx) {
        bitmap?.close()
        throw new PdfWatermarkError("canvasUnavailable")
      }
      if (bitmap) {
        ctx.drawImage(bitmap, 0, 0)
        bitmap.close()
      } else if (imgEl) {
        ctx.drawImage(imgEl, 0, 0)
      }
      const pngBytes = await encodeHtmlCanvasToBytes(canvas, "png")
      canvas.width = 1
      canvas.height = 1
      return { pngBytes, width, height }
    }
    throw new PdfWatermarkError("invalidStampImage")
  } catch (cause) {
    if (cause instanceof PdfWatermarkError) throw cause
    throw new PdfWatermarkError(
      "invalidStampImage",
      cause instanceof Error ? cause.message : "",
    )
  }
}

async function encodeHtmlCanvasToBytes(
  canvas: HTMLCanvasElement,
  format: FlattenImageFormat,
  quality?: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const mimeType = format === "png" ? "image/png" : "image/jpeg"
  if (typeof canvas.toBlob === "function") {
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(
        (result) => resolve(result),
        mimeType,
        format === "png" ? undefined : quality,
      )
    })
    if (blob && blob.size > 0) {
      return new Uint8Array(await readBlobArrayBuffer(blob))
    }
  }
  if (format === "png") {
    const ctx = canvas.getContext("2d")
    if (ctx) {
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
      return encodeRgbaToPng(imageData.data, canvas.width, canvas.height, 4)
    }
  }
  throw new PdfWatermarkError("canvasUnavailable")
}

async function encodeRenderCanvasToBytes(
  canvas: HTMLCanvasElement,
  format: FlattenImageFormat,
  quality?: number,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  if (signal?.aborted) throw new PdfWatermarkError("cancelled")
  if (
    typeof Worker === "function" &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof createImageBitmap === "function"
  ) {
    try {
      const bitmap = await createImageBitmap(canvas)
      const response = await runPdfWatermarkWorker(
        { type: "encode-bitmap", bitmap, format, quality },
        { signal, transfer: [bitmap] },
      )
      if (response.type === "encode-bitmap") {
        return response.bytes
      }
    } catch (cause) {
      if (
        cause instanceof PdfWatermarkError &&
        (cause.code === "cancelled" || cause.code === "timeout")
      ) {
        throw cause
      }
    }
  }
  return encodeHtmlCanvasToBytes(canvas, format, quality)
}

/**
 * Inspect PDF page geometry, digital signature presence, and Document Info / XMP metadata.
 */
export async function inspectPdfWatermarkFile(
  file: File,
  context: PdfWatermarkTaskContext = {},
): Promise<PdfWatermarkDocumentInspection> {
  context.onProgress?.({ stage: "inspecting", current: 0, total: 1 })
  const bytes = await readCheckedPdfBytes(file, context.signal)
  const response = await runPdfWatermarkWorker(
    { type: "inspect", bytes, name: file.name || "document.pdf" },
    { signal: context.signal, transfer: [bytes.buffer] },
  )
  if (response.type !== "inspect") {
    throw new PdfWatermarkError("workerFailed")
  }
  context.onProgress?.({ stage: "inspecting", current: 1, total: 1 })
  return response.inspection
}

export async function createSampleContractPdfFile(
  context: PdfWatermarkTaskContext = {},
): Promise<{ file: File; inspection: PdfWatermarkDocumentInspection }> {
  const response = await runPdfWatermarkWorker(
    { type: "sample-contract" },
    { signal: context.signal },
  )
  if (response.type !== "sample-contract") {
    throw new PdfWatermarkError("workerFailed")
  }
  const file = new File([response.bytes], response.name, { type: "application/pdf" })
  return { file, inspection: response.inspection }
}

export async function createSampleSealPngFile(
  context: PdfWatermarkTaskContext = {},
): Promise<{ file: File; pngBytes: Uint8Array<ArrayBuffer>; width: number; height: number }> {
  const response = await runPdfWatermarkWorker(
    { type: "sample-seal", sizePx: 240 },
    { signal: context.signal },
  )
  if (response.type !== "sample-seal") {
    throw new PdfWatermarkError("workerFailed")
  }
  const file = new File([response.bytes], response.name, { type: "image/png" })
  return { file, pngBytes: response.bytes, width: 240, height: 240 }
}

/**
 * Rasterize Chinese / multilingual text watermark into a high-DPI transparent PNG pattern.
 * Runs off-main-thread via Worker `OffscreenCanvas` first, automatically falling back to
 * main-thread `OffscreenCanvas` or `HTMLCanvasElement` when `OffscreenCanvas` is unavailable.
 */
export async function rasterizeTextWatermarkPattern(
  options: RasterizeTextPatternOptions,
  context: PdfWatermarkTaskContext = {},
): Promise<RasterizedWatermarkPattern> {
  if (context.signal?.aborted) throw new PdfWatermarkError("cancelled")

  // 1. Primary: Web Worker + OffscreenCanvas
  if (typeof Worker === "function" && typeof OffscreenCanvas !== "undefined") {
    try {
      const response = await runPdfWatermarkWorker(
        { type: "rasterize-text", options },
        { signal: context.signal },
      )
      if (response.type === "rasterize-text") {
        return response.pattern
      }
    } catch (cause) {
      if (
        cause instanceof PdfWatermarkError &&
        cause.code !== "canvasUnavailable"
      ) {
        throw cause
      }
      // Fall through to main-thread fallback if OffscreenCanvas in Worker is unavailable
    }
  }

  // 2. Fallback A: Main-thread OffscreenCanvas
  if (typeof OffscreenCanvas !== "undefined") {
    try {
      return await rasterizeTextPatternWithOffscreenCanvas(options)
    } catch (cause) {
      if (cause instanceof PdfWatermarkError && cause.code !== "canvasUnavailable") {
        throw cause
      }
    }
  }

  // 3. Fallback B: Main-thread HTMLCanvasElement
  if (typeof document !== "undefined") {
    return rasterizeTextPatternOnCanvas(
      options,
      (width, height) => {
        const canvas = document.createElement("canvas")
        canvas.width = width
        canvas.height = height
        return canvas
      },
      (canvas) => encodeHtmlCanvasToBytes(canvas, "png"),
    )
  }

  throw new PdfWatermarkError("canvasUnavailable")
}

async function renderFlattenedPagesViaPdfJs(
  pdfBytes: Uint8Array,
  plan: FlattenBudgetPlan,
  format: FlattenImageFormat,
  quality: number,
  context: PdfWatermarkTaskContext = {},
): Promise<FlattenedPageImageInput[]> {
  if (context.signal?.aborted) throw new PdfWatermarkError("cancelled")
  if (typeof document === "undefined") {
    throw new PdfWatermarkError("canvasUnavailable")
  }

  const pdfjs = await loadPdfJs()
  if (context.signal?.aborted) throw new PdfWatermarkError("cancelled")

  let worker: PDFWorker | undefined
  let loadingTask: PDFDocumentLoadingTask | undefined
  let activeRender: RenderTask | undefined
  let encrypted = false
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const pageCanvas = document.createElement("canvas")
  const cleanupPdfJs = () => {
    activeRender?.cancel()
    void loadingTask?.destroy().catch(() => {})
    worker?.destroy()
  }
  const resetDeadline = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      timedOut = true
      cleanupPdfJs()
    }, PAGE_RENDER_TIMEOUT_MS)
  }
  const checkAlive = () => {
    if (context.signal?.aborted) throw new PdfWatermarkError("cancelled")
    if (timedOut) throw new PdfWatermarkError("timeout")
  }

  context.signal?.addEventListener("abort", cleanupPdfJs, { once: true })

  try {
    resetDeadline()
    worker = pdfjs.PDFWorker.create({ name: "local-pdf-watermark-flatten" })
    loadingTask = pdfjs.getDocument({
      data: pdfBytes,
      worker,
      ...pdfJsOptions(pdfjs),
      maxImageSize: PDF_WATERMARK_LIMITS.maxStampPixels,
      canvasMaxAreaInBytes: 256 * 1024 * 1024,
      stopAtErrors: true,
    })
    loadingTask.onPassword = () => {
      encrypted = true
      void loadingTask?.destroy().catch(() => {})
    }

    const pdf = await loadingTask.promise
    checkAlive()
    clearTimeout(timer)

    const rendered: FlattenedPageImageInput[] = []
    let cumulativeBytes = 0

    for (let i = 0; i < plan.pages.length; i++) {
      checkAlive()
      resetDeadline()
      const p = plan.pages[i]
      context.onProgress?.({
        stage: "rendering",
        current: i + 1,
        total: plan.pages.length,
        pageNumber: p.pageNumber,
      })

      const page = await pdf.getPage(p.pageNumber)
      checkAlive()

      const viewport = page.getViewport({ scale: p.scale })
      pageCanvas.width = Math.max(1, Math.round(viewport.width))
      pageCanvas.height = Math.max(1, Math.round(viewport.height))

      activeRender = page.render({
        canvas: pageCanvas,
        viewport,
        background: "#ffffff",
      })
      await activeRender.promise
      activeRender = undefined
      checkAlive()
      clearTimeout(timer)

      const imageBytes = await encodeRenderCanvasToBytes(
        pageCanvas,
        format,
        quality,
        context.signal,
      )
      checkAlive()

      cumulativeBytes += imageBytes.byteLength
      if (cumulativeBytes > PDF_WATERMARK_LIMITS.outputBytes) {
        throw new PdfWatermarkError("outputTooLarge")
      }

      rendered.push({
        pageNumber: p.pageNumber,
        widthPt: p.widthPt,
        heightPt: p.heightPt,
        format,
        imageBytes,
      })

      pageCanvas.width = 1
      pageCanvas.height = 1
      page.cleanup()
    }

    return rendered
  } catch (cause) {
    if (context.signal?.aborted) throw new PdfWatermarkError("cancelled")
    if (timedOut) throw new PdfWatermarkError("timeout")
    if (encrypted) throw new PdfWatermarkError("encrypted")
    throw normalizePdfWatermarkError(cause, "invalidPdf")
  } finally {
    clearTimeout(timer)
    context.signal?.removeEventListener("abort", cleanupPdfJs)
    cleanupPdfJs()
    pageCanvas.width = 1
    pageCanvas.height = 1
  }
}

export async function applyWatermarkToPdfFile(
  file: File,
  options: Omit<ApplyPdfWatermarkOptions, "onProgress"> & {
    rasterDpi?: number
    flatten?: FlattenExecutionOptions
  },
  context: PdfWatermarkTaskContext = {},
): Promise<ApplyWatermarkFileResult> {
  const startedAt = performance.now()
  if (context.signal?.aborted) throw new PdfWatermarkError("cancelled")

  const flattenOpts = options.flatten
  let flattenPlan: FlattenBudgetPlan | undefined
  let flattenInspection = flattenOpts?.inspection
  if (flattenOpts?.enabled) {
    if (!flattenInspection) {
      flattenInspection = await inspectPdfWatermarkFile(file, {
        signal: context.signal,
        onProgress: context.onProgress,
      })
    }
    flattenPlan = planFlattenPdfBudget(flattenInspection.pages, flattenOpts, true)
  }

  let textWatermark = options.textWatermark
  if (textWatermark?.enabled && !textWatermark.pattern) {
    context.onProgress?.({ stage: "rasterizing", current: 0, total: 1 })
    const pattern = await rasterizeTextWatermarkPattern(
      {
        text: textWatermark.text,
        fontSizePt: textWatermark.fontSizePt,
        color: textWatermark.color,
        bold: textWatermark.bold,
        dpi: options.rasterDpi ?? 150,
      },
      context,
    )
    textWatermark = { ...textWatermark, pattern }
    context.onProgress?.({ stage: "rasterizing", current: 1, total: 1 })
  }

  const bytes = await readCheckedPdfBytes(file, context.signal)
  const coreOptions: Omit<ApplyPdfWatermarkOptions, "onProgress"> = {
    selectedPages: options.selectedPages,
    selection: options.selection,
    textWatermark,
    imageStamp: options.imageStamp,
    metadataPolicy: flattenOpts?.enabled ? { mode: "keep" } : options.metadataPolicy,
  }

  const totalUnits = Math.max(1, options.selectedPages?.length ?? 1)
  context.onProgress?.({ stage: "watermarking", current: 0, total: totalUnits })

  const watermarkResponse = await runPdfWatermarkWorker(
    {
      type: "apply-watermark",
      bytes,
      name: file.name || "document.pdf",
      options: coreOptions,
    },
    {
      signal: context.signal,
      transfer: [bytes.buffer],
      onProgress: (pct) => {
        context.onProgress?.({
          stage: "watermarking",
          current: Math.round((pct / 100) * totalUnits),
          total: totalUnits,
        })
      },
    },
  )

  if (watermarkResponse.type !== "apply-watermark") {
    throw new PdfWatermarkError("workerFailed")
  }

  const stem = sanitizeWatermarkOutputStem(file.name, "document")

  if (flattenOpts?.enabled) {
    if (!flattenPlan) {
      throw new PdfWatermarkError("invalidOptions")
    }
    const format: FlattenImageFormat = flattenOpts.format ?? "jpeg"
    const quality = flattenOpts.quality ?? 0.9
    const preservedSourceBytes =
      options.metadataPolicy?.mode === "keep"
        ? new Uint8Array(watermarkResponse.result.bytes)
        : undefined
    const renderedPages = await renderFlattenedPagesViaPdfJs(
      watermarkResponse.result.bytes,
      flattenPlan,
      format,
      quality,
      context,
    )

    context.onProgress?.({
      stage: "assembling",
      current: 0,
      total: renderedPages.length,
    })
    const assembleTransfer: Transferable[] = renderedPages.map((p) => p.imageBytes.buffer)
    if (preservedSourceBytes) {
      assembleTransfer.push(preservedSourceBytes.buffer)
    }
    const assembleResponse = await runPdfWatermarkWorker(
      {
        type: "assemble-flattened",
        renderedPages,
        metadataPolicy: options.metadataPolicy,
        sourcePdfBytes: preservedSourceBytes,
      },
      {
        signal: context.signal,
        transfer: assembleTransfer,
        onProgress: (pct) => {
          context.onProgress?.({
            stage: "assembling",
            current: Math.round((pct / 100) * renderedPages.length),
            total: renderedPages.length,
          })
        },
      },
    )

    if (assembleResponse.type !== "assemble-flattened") {
      throw new PdfWatermarkError("workerFailed")
    }

    const outFile = new File([assembleResponse.result.bytes], `${stem}_watermarked_flat.pdf`, {
      type: "application/pdf",
    })
    return {
      file: outFile,
      pageCount: assembleResponse.result.pageCount,
      targetPages: watermarkResponse.result.targetPages,
      embeddedWatermarkXObjects: watermarkResponse.result.embeddedWatermarkXObjects,
      totalPlacementsDrawn: watermarkResponse.result.totalPlacementsDrawn,
      flattened: true,
      effectiveFlattenDpi: flattenPlan.effectiveDpi,
      flattenDownscaled: flattenPlan.downscaled,
      metadata: assembleResponse.result.metadata,
      elapsedMs: Math.round(performance.now() - startedAt),
    }
  }

  const outFile = new File([watermarkResponse.result.bytes], `${stem}_watermarked.pdf`, {
    type: "application/pdf",
  })
  return {
    file: outFile,
    pageCount: watermarkResponse.result.pageCount,
    targetPages: watermarkResponse.result.targetPages,
    embeddedWatermarkXObjects: watermarkResponse.result.embeddedWatermarkXObjects,
    totalPlacementsDrawn: watermarkResponse.result.totalPlacementsDrawn,
    flattened: false,
    metadata: watermarkResponse.result.metadata,
    elapsedMs: Math.round(performance.now() - startedAt),
  }
}

export async function applyStraddleSealToPdfFile(
  file: File,
  options: Omit<StraddleSealOptions, "onProgress"> & {
    flatten?: FlattenExecutionOptions
  },
  context: PdfWatermarkTaskContext = {},
): Promise<ApplyStraddleSealFileResult> {
  const startedAt = performance.now()
  if (context.signal?.aborted) throw new PdfWatermarkError("cancelled")

  const flattenOpts = options.flatten
  let flattenPlan: FlattenBudgetPlan | undefined
  let flattenInspection = flattenOpts?.inspection
  if (flattenOpts?.enabled) {
    if (!flattenInspection) {
      flattenInspection = await inspectPdfWatermarkFile(file, {
        signal: context.signal,
        onProgress: context.onProgress,
      })
    }
    flattenPlan = planFlattenPdfBudget(flattenInspection.pages, flattenOpts, true)
  }

  const bytes = await readCheckedPdfBytes(file, context.signal)
  const totalSlices = Math.max(1, options.targetPages?.length ?? 1)
  context.onProgress?.({ stage: "sealing", current: 0, total: totalSlices })

  const sealResponse = await runPdfWatermarkWorker(
    {
      type: "apply-straddle-seal",
      bytes,
      name: file.name || "document.pdf",
      options: {
        sealPngBytes: options.sealPngBytes,
        targetPages: options.targetPages,
        selection: options.selection,
        edge: options.edge,
        verticalPositionRatio: options.verticalPositionRatio,
        sealSizePt: options.sealSizePt,
        opacity: options.opacity,
        edgeInsetPt: options.edgeInsetPt,
        singlePageMode: options.singlePageMode,
        metadataPolicy: flattenOpts?.enabled ? { mode: "keep" } : options.metadataPolicy,
      },
    },
    {
      signal: context.signal,
      transfer: [bytes.buffer],
      onProgress: (pct) => {
        context.onProgress?.({
          stage: "sealing",
          current: Math.round((pct / 100) * totalSlices),
          total: totalSlices,
        })
      },
    },
  )

  if (sealResponse.type !== "apply-straddle-seal") {
    throw new PdfWatermarkError("workerFailed")
  }

  const stem = sanitizeWatermarkOutputStem(file.name, "document")

  if (flattenOpts?.enabled) {
    if (!flattenPlan) {
      throw new PdfWatermarkError("invalidOptions")
    }
    const format: FlattenImageFormat = flattenOpts.format ?? "jpeg"
    const quality = flattenOpts.quality ?? 0.9
    const preservedSourceBytes =
      options.metadataPolicy?.mode === "keep"
        ? new Uint8Array(sealResponse.result.bytes)
        : undefined
    const renderedPages = await renderFlattenedPagesViaPdfJs(
      sealResponse.result.bytes,
      flattenPlan,
      format,
      quality,
      context,
    )

    context.onProgress?.({
      stage: "assembling",
      current: 0,
      total: renderedPages.length,
    })
    const assembleTransfer: Transferable[] = renderedPages.map((p) => p.imageBytes.buffer)
    if (preservedSourceBytes) {
      assembleTransfer.push(preservedSourceBytes.buffer)
    }
    const assembleResponse = await runPdfWatermarkWorker(
      {
        type: "assemble-flattened",
        renderedPages,
        metadataPolicy: options.metadataPolicy,
        sourcePdfBytes: preservedSourceBytes,
      },
      {
        signal: context.signal,
        transfer: assembleTransfer,
        onProgress: (pct) => {
          context.onProgress?.({
            stage: "assembling",
            current: Math.round((pct / 100) * renderedPages.length),
            total: renderedPages.length,
          })
        },
      },
    )

    if (assembleResponse.type !== "assemble-flattened") {
      throw new PdfWatermarkError("workerFailed")
    }

    const outFile = new File([assembleResponse.result.bytes], `${stem}_straddle_flat.pdf`, {
      type: "application/pdf",
    })
    return {
      file: outFile,
      pageCount: assembleResponse.result.pageCount,
      placements: sealResponse.result.placements,
      flattened: true,
      effectiveFlattenDpi: flattenPlan.effectiveDpi,
      flattenDownscaled: flattenPlan.downscaled,
      metadata: assembleResponse.result.metadata,
      elapsedMs: Math.round(performance.now() - startedAt),
    }
  }

  const outFile = new File([sealResponse.result.bytes], `${stem}_straddle_seal.pdf`, {
    type: "application/pdf",
  })
  return {
    file: outFile,
    pageCount: sealResponse.result.pageCount,
    placements: sealResponse.result.placements,
    flattened: false,
    metadata: sealResponse.result.metadata,
    elapsedMs: Math.round(performance.now() - startedAt),
  }
}

export async function cleanPdfMetadataFile(
  file: File,
  policy: PdfMetadataPolicy,
  context: PdfWatermarkTaskContext = {},
): Promise<CleanMetadataFileResult> {
  const startedAt = performance.now()
  if (context.signal?.aborted) throw new PdfWatermarkError("cancelled")

  context.onProgress?.({ stage: "cleaning", current: 0, total: 1 })
  const bytes = await readCheckedPdfBytes(file, context.signal)

  const response = await runPdfWatermarkWorker(
    {
      type: "clean-metadata",
      bytes,
      name: file.name || "document.pdf",
      policy,
    },
    { signal: context.signal, transfer: [bytes.buffer] },
  )

  if (response.type !== "clean-metadata") {
    throw new PdfWatermarkError("workerFailed")
  }

  context.onProgress?.({ stage: "cleaning", current: 1, total: 1 })
  const stem = sanitizeWatermarkOutputStem(file.name, "document")
  const suffix = policy.mode === "stripAll" ? "cleaned" : "metadata"
  const outFile = new File([response.result.bytes], `${stem}_${suffix}.pdf`, {
    type: "application/pdf",
  })

  return {
    file: outFile,
    pageCount: response.result.pageCount,
    metadata: response.result.metadata,
    elapsedMs: Math.round(performance.now() - startedAt),
  }
}
