import type { PDFDocumentLoadingTask, PDFPageProxy, PDFWorker, RenderTask } from "pdfjs-dist"
import { loadPdfJs, pdfJsOptions } from "./pdfjs-runtime"
import {
  createPdfToImageSample,
  encodePixelsToPng,
  extractEmbeddedPdfImages,
  inspectPdfDocument,
  pdfImageExtension,
  pdfImageMimeType,
  PdfToImageError,
  PDF_TO_IMAGE_LIMITS,
  planLongImageLayout,
  planPageRenderDimensions,
  sanitizeOutputStem,
  validateRenderBasicOptions,
  type ExtractedPdfImageItem,
  type ExtractEmbeddedImagesOptions,
  type ExtractEmbeddedImagesResult,
  type FallbackPdfImageTarget,
  type LongImageLayoutPlan,
  type LongImageOptions,
  type PdfDocumentInspection,
  type PdfImageFormat,
  type PdfToImageErrorCode,
} from "./pdf-to-image-tools"
import { runWorkerTask } from "./worker-task"
import { createZip, type ZipSource } from "./zip-tools"

export const PDF_TO_IMAGE_WORKER_ERROR_PREFIX = "PDF2IMG_ERR:"

export type PdfToImageWorkerRequest =
  | { type: "inspect"; bytes: Uint8Array; name: string }
  | { type: "sample" }
  | {
      type: "extract"
      bytes: Uint8Array
      options: Omit<ExtractEmbeddedImagesOptions, "onProgress">
    }
  | {
      type: "encode-bitmap"
      bitmap: ImageBitmap
      format: PdfImageFormat
      quality?: number
      backgroundColor?: string
    }

export type PdfToImageWorkerResponse =
  | { type: "inspect"; inspection: PdfDocumentInspection }
  | {
      type: "sample"
      name: string
      bytes: Uint8Array<ArrayBuffer>
      inspection: PdfDocumentInspection
    }
  | { type: "extract"; result: ExtractEmbeddedImagesResult }
  | { type: "encode-bitmap"; blob: Blob }

export type PdfToImageStage = "inspecting" | "rendering" | "encoding" | "extracting" | "zipping"

export interface PdfToImageProgress {
  stage: PdfToImageStage
  current: number
  total: number
  pageNumber?: number
}

export interface PdfToImageTaskContext {
  signal?: AbortSignal
  onProgress?: (progress: PdfToImageProgress) => void
}

export interface RenderedPdfPageItem {
  pageNumber: number
  width: number
  height: number
  effectiveDpi: number
  downscaled: boolean
  format: PdfImageFormat
  file: File
}

export interface RenderPdfPagesResult {
  items: RenderedPdfPageItem[]
  totalBytes: number
  elapsedMs: number
}

export interface RenderedLongImageResult {
  file: File
  plan: LongImageLayoutPlan
  pageCount: number
  elapsedMs: number
}

export interface ExtractedPdfImageFileItem extends Omit<ExtractedPdfImageItem, "bytes"> {
  byteLength: number
  file: File
}

export interface ExtractPdfImagesFileResult {
  items: ExtractedPdfImageFileItem[]
  pageCount: number
  scannedPages: number[]
  totalBytes: number
  elapsedMs: number
}

const WORKER_TIMEOUT_MS = 60_000
const PAGE_RENDER_TIMEOUT_MS = 45_000

function isAbortLikeError(cause: unknown): boolean {
  if (!cause) return false
  if (cause instanceof PdfToImageError && cause.code === "cancelled") return true
  if (cause instanceof DOMException && cause.name === "AbortError") return true
  if (cause instanceof Error && (cause.name === "AbortError" || cause.name === "RenderingCancelledException")) {
    return true
  }
  return false
}

export function normalizePdfToImageError(cause: unknown, fallbackCode: PdfToImageErrorCode = "invalidPdf"): PdfToImageError {
  if (cause instanceof PdfToImageError) return cause
  if (isAbortLikeError(cause)) return new PdfToImageError("cancelled")
  if (cause instanceof Error) {
    if (cause.message.startsWith(PDF_TO_IMAGE_WORKER_ERROR_PREFIX)) {
      try {
        const parsed = JSON.parse(
          cause.message.slice(PDF_TO_IMAGE_WORKER_ERROR_PREFIX.length),
        ) as { code?: PdfToImageErrorCode; detail?: string }
        if (parsed.code) {
          return new PdfToImageError(parsed.code, parsed.detail ?? "")
        }
      } catch {
        // Fall through
      }
    }
    if (/PasswordException|password/i.test(cause.name + " " + cause.message)) {
      return new PdfToImageError("encrypted")
    }
    if (/Image exceeded maximum allowed size/i.test(cause.message)) {
      return new PdfToImageError("pageDimensionLimit", cause.message)
    }
  }
  return new PdfToImageError(fallbackCode, cause instanceof Error ? cause.message : "")
}

async function runPdfToImageWorker(
  request: PdfToImageWorkerRequest,
  options: {
    signal?: AbortSignal
    onProgress?: (pct: number) => void
    transfer?: Transferable[]
  } = {},
): Promise<PdfToImageWorkerResponse> {
  if (options.signal?.aborted) {
    throw new PdfToImageError("cancelled")
  }

  // Seamless in-process fallback when Web Workers are unavailable (e.g. SSR or jsdom tests)
  if (typeof Worker !== "function") {
    if (request.type === "inspect") {
      return {
        type: "inspect",
        inspection: await inspectPdfDocument(request.bytes, request.name),
      }
    }
    if (request.type === "sample") {
      const name = "pdf-to-image-sample.pdf"
      const bytes = await createPdfToImageSample()
      const inspection = await inspectPdfDocument(bytes, name)
      return { type: "sample", name, bytes, inspection }
    }
    if (request.type === "extract") {
      const result = await extractEmbeddedPdfImages(request.bytes, {
        ...request.options,
        onProgress: (completed, total) => {
          options.onProgress?.(total > 0 ? Math.round((completed / total) * 100) : 100)
        },
      })
      return { type: "extract", result }
    }
    throw new PdfToImageError("canvasUnavailable")
  }

  let worker: Worker
  try {
    worker = new Worker(new URL("../workers/pdf-to-image.worker.ts", import.meta.url), {
      type: "module",
    })
  } catch (cause) {
    throw normalizePdfToImageError(cause, "workerFailed")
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
    return await runWorkerTask<PdfToImageWorkerResponse>(worker, request, {
      signal: timeoutController.signal,
      onProgress: options.onProgress,
      transfer: options.transfer,
    })
  } catch (cause) {
    if (options.signal?.aborted) {
      throw new PdfToImageError("cancelled")
    }
    if (timedOut) {
      throw new PdfToImageError("timeout")
    }
    throw normalizePdfToImageError(cause, "workerFailed")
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
        reject(new PdfToImageError("invalidPdf"))
      }
    }
    reader.onerror = () => reject(reader.error ?? new PdfToImageError("invalidPdf"))
    reader.readAsArrayBuffer(blob)
  })
}

async function readCheckedPdfBytes(file: File, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  if (signal?.aborted) throw new PdfToImageError("cancelled")
  if (!file || file.size === 0) {
    throw new PdfToImageError("emptyFile", file?.name ?? "")
  }
  if (file.size > PDF_TO_IMAGE_LIMITS.inputBytes) {
    throw new PdfToImageError("inputTooLarge", file.name)
  }
  const buffer = await readBlobArrayBuffer(file)
  if (signal?.aborted) throw new PdfToImageError("cancelled")
  return new Uint8Array(buffer)
}

export async function inspectPdfFile(
  file: File,
  context: PdfToImageTaskContext = {},
): Promise<PdfDocumentInspection> {
  context.onProgress?.({ stage: "inspecting", current: 0, total: 1 })
  const bytes = await readCheckedPdfBytes(file, context.signal)
  const response = await runPdfToImageWorker(
    { type: "inspect", bytes, name: file.name || "document.pdf" },
    { signal: context.signal, transfer: [bytes.buffer] },
  )
  if (response.type !== "inspect") {
    throw new PdfToImageError("workerFailed")
  }
  context.onProgress?.({ stage: "inspecting", current: 1, total: 1 })
  return response.inspection
}

export async function createSamplePdfFile(
  context: PdfToImageTaskContext = {},
): Promise<{ file: File; inspection: PdfDocumentInspection }> {
  const response = await runPdfToImageWorker({ type: "sample" }, { signal: context.signal })
  if (response.type !== "sample") {
    throw new PdfToImageError("workerFailed")
  }
  const file = new File([response.bytes], response.name, { type: "application/pdf" })
  return { file, inspection: response.inspection }
}

async function htmlCanvasToBlobChecked(
  canvas: HTMLCanvasElement,
  mimeType: string,
  format: PdfImageFormat,
  quality?: number,
): Promise<Blob> {
  if (typeof canvas.toBlob !== "function") {
    throw new PdfToImageError("canvasUnavailable")
  }
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(
      (result) => resolve(result),
      mimeType,
      format === "png" ? undefined : quality,
    )
  })
  if (!blob || blob.size === 0) {
    throw new PdfToImageError("canvasUnavailable")
  }
  if (blob.type && blob.type !== mimeType) {
    throw new PdfToImageError("unsupportedFormat", format)
  }
  return blob
}

async function encodeCanvasToBlob(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  format: PdfImageFormat,
  quality: number | undefined,
  backgroundColor: string | undefined,
  signal?: AbortSignal,
): Promise<Blob> {
  if (signal?.aborted) throw new PdfToImageError("cancelled")
  const mimeType = pdfImageMimeType(format)

  // Prefer Worker + OffscreenCanvas encoding so PNG/JPEG/WebP compression stays off the main thread
  if (typeof OffscreenCanvas !== "undefined" && canvas instanceof OffscreenCanvas) {
    if (typeof Worker === "function" && typeof canvas.transferToImageBitmap === "function") {
      try {
        const bitmap = canvas.transferToImageBitmap()
        const res = await runPdfToImageWorker(
          { type: "encode-bitmap", bitmap, format, quality, backgroundColor },
          { signal, transfer: [bitmap] },
        )
        if (res.type === "encode-bitmap") return res.blob
      } catch (cause) {
        if (cause instanceof PdfToImageError && (cause.code === "cancelled" || cause.code === "unsupportedFormat" || cause.code === "timeout")) {
          throw cause
        }
      }
    }
    const blob = await canvas.convertToBlob({
      type: mimeType,
      quality: format === "png" ? undefined : quality,
    })
    if (!blob || blob.size === 0) throw new PdfToImageError("canvasUnavailable")
    if (blob.type && blob.type !== mimeType) throw new PdfToImageError("unsupportedFormat", format)
    return blob
  }

  const domCanvas = canvas as HTMLCanvasElement
  if (
    typeof Worker === "function" &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof createImageBitmap === "function"
  ) {
    try {
      const bitmap = await createImageBitmap(domCanvas)
      const res = await runPdfToImageWorker(
        { type: "encode-bitmap", bitmap, format, quality, backgroundColor },
        { signal, transfer: [bitmap] },
      )
      if (res.type === "encode-bitmap") return res.blob
    } catch (cause) {
      if (
        cause instanceof PdfToImageError &&
        (cause.code === "cancelled" || cause.code === "unsupportedFormat" || cause.code === "timeout")
      ) {
        throw cause
      }
    }
  }

  return htmlCanvasToBlobChecked(domCanvas, mimeType, format, quality)
}

/**
 * Render selected PDF pages individually into high-resolution PNG / JPEG / WebP files.
 */
export async function renderPdfPagesToImages(
  file: File,
  options: {
    selectedPages: number[]
    dpi: number
    format: PdfImageFormat
    quality?: number
    backgroundColor?: string
    allowDownscale?: boolean
    inspection?: PdfDocumentInspection
  },
  context: PdfToImageTaskContext = {},
): Promise<RenderPdfPagesResult> {
  const startedAt = performance.now()
  if (context.signal?.aborted) throw new PdfToImageError("cancelled")
  validateRenderBasicOptions(options)

  if (!options.selectedPages.length || options.selectedPages.length > PDF_TO_IMAGE_LIMITS.maxPages) {
    throw new PdfToImageError("pageLimit")
  }

  const inspection =
    options.inspection ?? (await inspectPdfFile(file, { signal: context.signal }))
  const byPage = new Map(inspection.pages.map((p) => [p.pageNumber, p]))
  const pagePlans = options.selectedPages.map((pageNumber) => {
    const geo = byPage.get(pageNumber)
    if (!geo) throw new PdfToImageError("pageOutOfRange", String(pageNumber))
    return planPageRenderDimensions(geo, {
      dpi: options.dpi,
      format: options.format,
      allowDownscale: Boolean(options.allowDownscale),
    })
  })

  const bytes = await readCheckedPdfBytes(file, context.signal)
  const pdfjs = await loadPdfJs()
  if (context.signal?.aborted) throw new PdfToImageError("cancelled")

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
    if (context.signal?.aborted) throw new PdfToImageError("cancelled")
    if (timedOut) throw new PdfToImageError("timeout")
  }

  context.signal?.addEventListener("abort", cleanupPdfJs, { once: true })

  try {
    resetDeadline()
    worker = pdfjs.PDFWorker.create({ name: "local-pdf-to-image-pages" })
    loadingTask = pdfjs.getDocument({
      data: bytes,
      worker,
      ...pdfJsOptions(pdfjs),
      maxImageSize: PDF_TO_IMAGE_LIMITS.maxEmbeddedImagePixels,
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

    const stem = sanitizeOutputStem(file.name, "document")
    const ext = pdfImageExtension(options.format)
    const mimeType = pdfImageMimeType(options.format)
    const padWidth = Math.max(2, String(inspection.pageCount).length)
    const bgCss = options.backgroundColor ?? "#ffffff"

    const items: RenderedPdfPageItem[] = []
    let totalBytes = 0

    for (let i = 0; i < pagePlans.length; i++) {
      checkAlive()
      resetDeadline()
      const dim = pagePlans[i]
      context.onProgress?.({
        stage: "rendering",
        current: i + 1,
        total: pagePlans.length,
        pageNumber: dim.pageNumber,
      })

      const page = await pdf.getPage(dim.pageNumber)
      checkAlive()

      const viewport = page.getViewport({ scale: dim.scale })
      pageCanvas.width = Math.max(1, Math.round(viewport.width))
      pageCanvas.height = Math.max(1, Math.round(viewport.height))

      activeRender = page.render({
        canvas: pageCanvas,
        viewport,
        background: bgCss,
      })
      await activeRender.promise
      activeRender = undefined
      checkAlive()
      clearTimeout(timer)

      const blob = await encodeCanvasToBlob(
        pageCanvas,
        options.format,
        options.quality,
        bgCss,
        context.signal,
      )
      checkAlive()

      totalBytes += blob.size
      if (totalBytes > PDF_TO_IMAGE_LIMITS.outputBytes) {
        throw new PdfToImageError("outputTooLarge")
      }

      const fileName = `${stem}_page-${String(dim.pageNumber).padStart(padWidth, "0")}.${ext}`
      items.push({
        pageNumber: dim.pageNumber,
        width: pageCanvas.width,
        height: pageCanvas.height,
        effectiveDpi: dim.effectiveDpi,
        downscaled: dim.downscaled,
        format: options.format,
        file: new File([blob], fileName, { type: mimeType }),
      })

      pageCanvas.width = 1
      pageCanvas.height = 1
      page.cleanup()
    }

    return {
      items,
      totalBytes,
      elapsedMs: Math.round(performance.now() - startedAt),
    }
  } catch (cause) {
    if (context.signal?.aborted) throw new PdfToImageError("cancelled")
    if (timedOut) throw new PdfToImageError("timeout")
    if (encrypted) throw new PdfToImageError("encrypted")
    throw normalizePdfToImageError(cause, "invalidPdf")
  } finally {
    clearTimeout(timer)
    context.signal?.removeEventListener("abort", cleanupPdfJs)
    cleanupPdfJs()
    pageCanvas.width = 1
    pageCanvas.height = 1
  }
}

/**
 * Render selected PDF pages and stitch them vertically into a single seamless long image,
 * strictly enforcing browser Canvas single-edge & total megapixel limits.
 */
export async function renderPdfLongImage(
  file: File,
  options: LongImageOptions & {
    selectedPages: number[]
    inspection?: PdfDocumentInspection
  },
  context: PdfToImageTaskContext = {},
): Promise<RenderedLongImageResult> {
  const startedAt = performance.now()
  if (context.signal?.aborted) throw new PdfToImageError("cancelled")

  const inspection =
    options.inspection ?? (await inspectPdfFile(file, { signal: context.signal }))

  // Strictly validate layout & Canvas budget BEFORE allocating any canvas or decoding pages
  const plan = planLongImageLayout(inspection.pages, options.selectedPages, options, true)

  const bytes = await readCheckedPdfBytes(file, context.signal)
  const pdfjs = await loadPdfJs()
  if (context.signal?.aborted) throw new PdfToImageError("cancelled")

  let worker: PDFWorker | undefined
  let loadingTask: PDFDocumentLoadingTask | undefined
  let activeRender: RenderTask | undefined
  let encrypted = false
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const pageCanvas = document.createElement("canvas")
  const stitchedCanvas: OffscreenCanvas | HTMLCanvasElement =
    typeof OffscreenCanvas !== "undefined"
      ? new OffscreenCanvas(plan.width, plan.height)
      : Object.assign(document.createElement("canvas"), {
          width: plan.width,
          height: plan.height,
        })

  const stitchedCtx = stitchedCanvas.getContext("2d") as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null
  if (!stitchedCtx) {
    throw new PdfToImageError("canvasUnavailable")
  }
  stitchedCtx.fillStyle = plan.backgroundColor
  stitchedCtx.fillRect(0, 0, plan.width, plan.height)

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
    if (context.signal?.aborted) throw new PdfToImageError("cancelled")
    if (timedOut) throw new PdfToImageError("timeout")
  }

  context.signal?.addEventListener("abort", cleanupPdfJs, { once: true })

  try {
    resetDeadline()
    worker = pdfjs.PDFWorker.create({ name: "local-pdf-to-image-long" })
    loadingTask = pdfjs.getDocument({
      data: bytes,
      worker,
      ...pdfJsOptions(pdfjs),
      maxImageSize: PDF_TO_IMAGE_LIMITS.maxEmbeddedImagePixels,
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

    for (let i = 0; i < plan.placements.length; i++) {
      checkAlive()
      resetDeadline()
      const placement = plan.placements[i]
      context.onProgress?.({
        stage: "rendering",
        current: i + 1,
        total: plan.placements.length,
        pageNumber: placement.pageNumber,
      })

      const page = await pdf.getPage(placement.pageNumber)
      checkAlive()

      const viewport = page.getViewport({ scale: placement.scale })
      pageCanvas.width = Math.max(1, Math.round(viewport.width))
      pageCanvas.height = Math.max(1, Math.round(viewport.height))

      activeRender = page.render({
        canvas: pageCanvas,
        viewport,
        background: plan.backgroundColor,
      })
      await activeRender.promise
      activeRender = undefined
      checkAlive()
      clearTimeout(timer)

      stitchedCtx.drawImage(
        pageCanvas,
        0,
        0,
        pageCanvas.width,
        pageCanvas.height,
        placement.x,
        placement.y,
        placement.width,
        placement.height,
      )

      pageCanvas.width = 1
      pageCanvas.height = 1
      page.cleanup()
    }

    context.onProgress?.({
      stage: "encoding",
      current: plan.placements.length,
      total: plan.placements.length,
    })

    const blob = await encodeCanvasToBlob(
      stitchedCanvas,
      options.format,
      options.quality,
      undefined,
      context.signal,
    )
    checkAlive()

    if (blob.size > PDF_TO_IMAGE_LIMITS.outputBytes) {
      throw new PdfToImageError("outputTooLarge")
    }

    const stem = sanitizeOutputStem(file.name, "document")
    const ext = pdfImageExtension(options.format)
    const mimeType = pdfImageMimeType(options.format)
    const fileName = `${stem}_long_${plan.placements.length}p_${plan.width}x${plan.height}.${ext}`

    return {
      file: new File([blob], fileName, { type: mimeType }),
      plan,
      pageCount: plan.placements.length,
      elapsedMs: Math.round(performance.now() - startedAt),
    }
  } catch (cause) {
    if (context.signal?.aborted) throw new PdfToImageError("cancelled")
    if (timedOut) throw new PdfToImageError("timeout")
    if (encrypted) throw new PdfToImageError("encrypted")
    throw normalizePdfToImageError(cause, "invalidPdf")
  } finally {
    clearTimeout(timer)
    context.signal?.removeEventListener("abort", cleanupPdfJs)
    cleanupPdfJs()
    pageCanvas.width = 1
    pageCanvas.height = 1
    stitchedCanvas.width = 1
    stitchedCanvas.height = 1
  }
}

interface PdfJsResolvedImageObject {
  width?: number
  height?: number
  kind?: number
  data?: Uint8Array | Uint8ClampedArray
  bitmap?: ImageBitmap | HTMLCanvasElement
}

async function resolvePdfPageObject(page: PDFPageProxy, objId: string): Promise<PdfJsResolvedImageObject | null> {
  const store = objId.startsWith("g_") ? page.commonObjs : page.objs
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        resolve(null)
      }
    }, 5_000)
    try {
      store.get(objId, (data: unknown) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve((data as PdfJsResolvedImageObject) ?? null)
        }
      })
    } catch {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        resolve(null)
      }
    }
  })
}

function encodeRgbaOrRgbPng(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): { pngBytes: Uint8Array<ArrayBuffer>; hasAlpha: boolean } {
  let hasAlpha = false
  for (let a = 3; a < rgba.length; a += 4) {
    if (rgba[a] < 255) {
      hasAlpha = true
      break
    }
  }
  if (hasAlpha) {
    return { pngBytes: encodePixelsToPng(rgba, width, height, 4), hasAlpha: true }
  }
  const pixelCount = width * height
  const rgb = new Uint8Array(pixelCount * 3)
  for (let p = 0; p < pixelCount; p++) {
    const src = p * 4
    const dst = p * 3
    rgb[dst] = rgba[src]
    rgb[dst + 1] = rgba[src + 1]
    rgb[dst + 2] = rgba[src + 2]
  }
  return { pngBytes: encodePixelsToPng(rgb, width, height, 3), hasAlpha: false }
}

async function extractExoticFallbackImagesViaPdfJs(
  bytes: Uint8Array,
  fallbackTargets: FallbackPdfImageTarget[],
  stem: string,
  budgetState: { count: number; bytes: number },
  signal?: AbortSignal,
): Promise<ExtractedPdfImageItem[]> {
  if (!fallbackTargets.length || typeof document === "undefined") return []
  const pdfjs = await loadPdfJs()
  if (signal?.aborted) throw new PdfToImageError("cancelled")

  let worker: PDFWorker | undefined
  let loadingTask: PDFDocumentLoadingTask | undefined
  const scratchCanvas = document.createElement("canvas")

  try {
    worker = pdfjs.PDFWorker.create({ name: "local-pdf-to-image-extract" })
    loadingTask = pdfjs.getDocument({
      data: bytes,
      worker,
      ...pdfJsOptions(pdfjs),
      maxImageSize: PDF_TO_IMAGE_LIMITS.maxEmbeddedImagePixels,
      stopAtErrors: false,
    })
    loadingTask.onPassword = () => {
      void loadingTask?.destroy().catch(() => {})
    }

    const pdf = await loadingTask.promise
    const extracted: ExtractedPdfImageItem[] = []

    for (const target of fallbackTargets) {
      if (signal?.aborted) throw new PdfToImageError("cancelled")
      if (budgetState.count + 1 > PDF_TO_IMAGE_LIMITS.maxExtractedImages) {
        throw new PdfToImageError("embeddedImageLimit", String(budgetState.count + 1))
      }

      const w = target.width
      const h = target.height
      if (w < 1 || h < 1 || w * h > PDF_TO_IMAGE_LIMITS.maxEmbeddedImagePixels) {
        throw new PdfToImageError("pageDimensionLimit", `${w}x${h}`)
      }

      const page = await pdf.getPage(target.fallbackPageNumber)
      let pngBytes: Uint8Array<ArrayBuffer> | null = null
      let hasAlpha = target.hasAlpha

      try {
        // Primary path: render the isolated single-XObject synthetic page at exact 1:1 pixel resolution
        // onto a transparent canvas so PDF.js applies SMask/Matte/Indexed/Separation/JPX/JBIG2/CCITT natively.
        if (
          w <= PDF_TO_IMAGE_LIMITS.maxCanvasEdge &&
          h <= PDF_TO_IMAGE_LIMITS.maxCanvasEdge
        ) {
          scratchCanvas.width = w
          scratchCanvas.height = h
          const ctx = scratchCanvas.getContext("2d")
          if (ctx) {
            ctx.clearRect(0, 0, w, h)
            const unitScale = Math.max(1, Math.ceil(Math.max(w, h) / 4096))
            const viewport = page.getViewport({ scale: unitScale })
            const renderTask = page.render({
              canvas: scratchCanvas,
              viewport,
              background: "rgba(0,0,0,0)",
            })
            await renderTask.promise
            if (signal?.aborted) throw new PdfToImageError("cancelled")
            const imageData = ctx.getImageData(0, 0, w, h)
            const encoded = encodeRgbaOrRgbPng(imageData.data, w, h)
            pngBytes = encoded.pngBytes
            hasAlpha = encoded.hasAlpha
          }
          scratchCanvas.width = 1
          scratchCanvas.height = 1
        }

        // Secondary path (e.g. headless environments without 2D canvas or >16384px edge within 64MP):
        // inspect operator list on the isolated single-image page.
        if (!pngBytes) {
          const opList = await page.getOperatorList()
          for (let i = 0; i < opList.fnArray.length; i++) {
            if (signal?.aborted) throw new PdfToImageError("cancelled")
            const fn = opList.fnArray[i]
            const args = opList.argsArray[i] as unknown[] | undefined
            if (!args) continue

            let imgObj: PdfJsResolvedImageObject | null = null
            if (fn === pdfjs.OPS.paintImageXObject && typeof args[0] === "string") {
              imgObj = await resolvePdfPageObject(page, args[0])
            } else if (
              fn === pdfjs.OPS.paintInlineImageXObject &&
              args[0] &&
              typeof args[0] === "object"
            ) {
              imgObj = args[0] as PdfJsResolvedImageObject
            }
            if (!imgObj || !imgObj.width || !imgObj.height) continue
            const iw = imgObj.width
            const ih = imgObj.height
            if (iw < 1 || ih < 1 || iw * ih > PDF_TO_IMAGE_LIMITS.maxEmbeddedImagePixels) continue

            if (imgObj.bitmap) {
              scratchCanvas.width = iw
              scratchCanvas.height = ih
              const ctx = scratchCanvas.getContext("2d")
              if (ctx) {
                ctx.clearRect(0, 0, iw, ih)
                ctx.drawImage(imgObj.bitmap, 0, 0, iw, ih)
                const imageData = ctx.getImageData(0, 0, iw, ih)
                const encoded = encodeRgbaOrRgbPng(imageData.data, iw, ih)
                pngBytes = encoded.pngBytes
                hasAlpha = encoded.hasAlpha
              }
              scratchCanvas.width = 1
              scratchCanvas.height = 1
            } else if (imgObj.data) {
              if (imgObj.data.length === iw * ih * 4) {
                const encoded = encodeRgbaOrRgbPng(imgObj.data, iw, ih)
                pngBytes = encoded.pngBytes
                hasAlpha = encoded.hasAlpha
              } else if (imgObj.data.length === iw * ih * 3) {
                pngBytes = encodePixelsToPng(imgObj.data, iw, ih, 3)
                hasAlpha = false
              } else if (imgObj.data.length === iw * ih) {
                pngBytes = encodePixelsToPng(imgObj.data, iw, ih, 1)
                hasAlpha = false
              }
            }
            if (pngBytes) break
          }
        }
      } finally {
        scratchCanvas.width = 1
        scratchCanvas.height = 1
        page.cleanup()
      }

      if (!pngBytes) continue

      budgetState.count += 1
      if (budgetState.count > PDF_TO_IMAGE_LIMITS.maxExtractedImages) {
        throw new PdfToImageError("embeddedImageLimit", String(budgetState.count))
      }
      budgetState.bytes += pngBytes.byteLength
      if (budgetState.bytes > PDF_TO_IMAGE_LIMITS.outputBytes) {
        throw new PdfToImageError("outputTooLarge")
      }

      extracted.push({
        index: budgetState.count,
        slotIndex: target.slotIndex,
        objectKey: target.objectKey,
        resourceName: target.resourceName,
        pageNumber: target.pageNumber,
        pages: target.pages,
        width: w,
        height: h,
        format: "png",
        mimeType: "image/png",
        extension: "png",
        sourceFilter: target.sourceFilter,
        colorSpace: target.colorSpace,
        bitsPerComponent: target.bitsPerComponent,
        hasAlpha,
        losslessDirect: false,
        fileName: `${stem}_p${String(target.pageNumber).padStart(3, "0")}_img${String(budgetState.count).padStart(3, "0")}.png`,
        bytes: pngBytes,
      })
    }

    return extracted
  } catch (cause) {
    if (cause instanceof PdfToImageError) throw cause
    if (signal?.aborted || isAbortLikeError(cause)) throw new PdfToImageError("cancelled")
    return []
  } finally {
    scratchCanvas.width = 1
    scratchCanvas.height = 1
    void loadingTask?.destroy().catch(() => {})
    worker?.destroy()
  }
}

/**
 * Extract embedded original images (`DCTDecode` raw JPEGs + lossless PNG raster streams)
 * from a PDF file via Web Worker, with automatic isolated `pdfjs-dist` fallback for exotic streams.
 */
export async function extractImagesFromPdfFile(
  file: File,
  options: Omit<ExtractEmbeddedImagesOptions, "onProgress" | "baseName"> = {},
  context: PdfToImageTaskContext = {},
): Promise<ExtractPdfImagesFileResult> {
  const startedAt = performance.now()
  if (context.signal?.aborted) throw new PdfToImageError("cancelled")

  context.onProgress?.({ stage: "extracting", current: 0, total: 100 })
  const bytes = await readCheckedPdfBytes(file, context.signal)
  const stem = sanitizeOutputStem(file.name, "pdf")

  const response = await runPdfToImageWorker(
    {
      type: "extract",
      bytes,
      options: {
        ...options,
        baseName: file.name,
      },
    },
    {
      signal: context.signal,
      transfer: [bytes.buffer],
      onProgress: (pct) => {
        context.onProgress?.({ stage: "extracting", current: pct, total: 100 })
      },
    },
  )

  if (response.type !== "extract") {
    throw new PdfToImageError("workerFailed")
  }

  const budgetState = {
    count: response.result.images.length,
    bytes: response.result.images.reduce((sum, img) => sum + img.bytes.byteLength, 0),
  }
  if (budgetState.count > PDF_TO_IMAGE_LIMITS.maxExtractedImages) {
    throw new PdfToImageError("embeddedImageLimit", String(budgetState.count))
  }
  if (budgetState.bytes > PDF_TO_IMAGE_LIMITS.outputBytes) {
    throw new PdfToImageError("outputTooLarge")
  }

  const combinedItems = [...response.result.images]
  if (response.result.fallbackTargets.length > 0) {
    const fallbackSourceBytes =
      response.result.fallbackPdfBytes ?? (await readCheckedPdfBytes(file, context.signal))
    const extra = await extractExoticFallbackImagesViaPdfJs(
      fallbackSourceBytes,
      response.result.fallbackTargets,
      stem,
      budgetState,
      context.signal,
    )
    if (extra.length > 0) {
      combinedItems.push(...extra)
    }
  }

  combinedItems.sort(
    (a, b) => (a.slotIndex ?? a.index - 1) - (b.slotIndex ?? b.index - 1),
  )

  if (combinedItems.length > PDF_TO_IMAGE_LIMITS.maxExtractedImages) {
    throw new PdfToImageError("embeddedImageLimit", String(combinedItems.length))
  }

  let totalBytes = 0
  const items: ExtractedPdfImageFileItem[] = combinedItems.map((raw, idx) => {
    totalBytes += raw.bytes.byteLength
    if (totalBytes > PDF_TO_IMAGE_LIMITS.outputBytes) {
      throw new PdfToImageError("outputTooLarge")
    }
    const itemIndex = idx + 1
    const fileName = `${stem}_p${String(raw.pageNumber).padStart(3, "0")}_img${String(itemIndex).padStart(3, "0")}.${raw.extension}`
    const { bytes: imgBytes, ...meta } = raw
    return {
      ...meta,
      index: itemIndex,
      fileName,
      byteLength: imgBytes.byteLength,
      file: new File([imgBytes], fileName, { type: raw.mimeType }),
    }
  })

  context.onProgress?.({ stage: "extracting", current: 100, total: 100 })
  return {
    items,
    pageCount: response.result.pageCount,
    scannedPages: response.result.scannedPages,
    totalBytes,
    elapsedMs: Math.round(performance.now() - startedAt),
  }
}

/**
 * Package multiple exported image `File`s into a single ZIP archive via `fflate` (`lib/zip-tools.ts`).
 */
export async function createImagesZipFile(
  files: readonly File[],
  zipBaseName: string,
  context: PdfToImageTaskContext = {},
): Promise<File> {
  if (context.signal?.aborted) throw new PdfToImageError("cancelled")
  if (!files.length) throw new PdfToImageError("invalidOptions", "No files to archive")

  const usedNames = new Set<string>()
  const sources: ZipSource[] = []

  for (let i = 0; i < files.length; i++) {
    if (context.signal?.aborted) throw new PdfToImageError("cancelled")
    const file = files[i]
    let candidateName = file.name.replace(/[\\/:*?"<>|]+/g, "_") || `image-${i + 1}.png`
    if (usedNames.has(candidateName)) {
      const dotIdx = candidateName.lastIndexOf(".")
      const base = dotIdx > 0 ? candidateName.slice(0, dotIdx) : candidateName
      const ext = dotIdx > 0 ? candidateName.slice(dotIdx) : ""
      let suffix = 2
      while (usedNames.has(`${base}_${suffix}${ext}`)) suffix++
      candidateName = `${base}_${suffix}${ext}`
    }
    usedNames.add(candidateName)

    const buf = await readBlobArrayBuffer(file)
    if (context.signal?.aborted) throw new PdfToImageError("cancelled")
    sources.push({ name: candidateName, data: new Uint8Array(buf) })
  }

  context.onProgress?.({ stage: "zipping", current: 0, total: sources.length })
  try {
    const zipBytes = await createZip(sources, {
      level: 0,
      signal: context.signal,
      onProgress: (completed) => {
        context.onProgress?.({ stage: "zipping", current: completed, total: sources.length })
      },
    })
    if (zipBytes.byteLength > PDF_TO_IMAGE_LIMITS.outputBytes) {
      throw new PdfToImageError("outputTooLarge")
    }
    const cleanBase = sanitizeOutputStem(zipBaseName, "pdf-images")
    return new File([zipBytes], `${cleanBase}.zip`, { type: "application/zip" })
  } catch (cause) {
    if (context.signal?.aborted || isAbortLikeError(cause)) {
      throw new PdfToImageError("cancelled")
    }
    if (cause instanceof PdfToImageError) throw cause
    throw new PdfToImageError("outputTooLarge", cause instanceof Error ? cause.message : "")
  }
}
