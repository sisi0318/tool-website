import type { PDFDocumentLoadingTask, PDFWorker, RenderTask } from "pdfjs-dist"
import { loadPdfJs, pdfJsOptions } from "./pdfjs-runtime"
import {
  assembleRasterizedPdfBytes,
  buildPdfSecurityOutputFileName,
  buildQpdfEncryptArgs,
  computeCompressionStats,
  createSampleSecurityPdfBytes,
  parsePdfSecurityWorkerError,
  PDF_SECURITY_LIMITS,
  PdfSecurityError,
  planRasterCompressionBudget,
  validatePasswordInput,
  validatePdfFile,
  validatePdfFileMagic,
  type PdfCompressionStats,
  type PdfEncryptOptions,
  type PdfLosslessCompressOptions,
  type PdfPageGeometry,
  type PdfRasterCompressOptions,
  type PdfSecurityErrorCode,
  type PdfSecurityInspection,
  type RasterAssembledPageInput,
} from "./pdf-security-compress-tools"
import type {
  PdfSecurityWorkerRequest,
  PdfSecurityWorkerResponse,
} from "../workers/pdf-security.worker"
import { runWorkerTask } from "./worker-task"

export type PdfSecurityStage =
  | "inspecting"
  | "decrypting"
  | "encrypting"
  | "compressing"
  | "rendering"
  | "assembling"

export interface PdfSecurityProgress {
  stage: PdfSecurityStage
  current: number
  total: number
  pageNumber?: number
}

export interface PdfSecurityTaskContext {
  signal?: AbortSignal
  onProgress?: (progress: PdfSecurityProgress) => void
}

export interface DecryptPdfFileResult {
  file: File
  beforeInspection: PdfSecurityInspection | null
  afterInspection: PdfSecurityInspection
  warnings: string[]
  elapsedMs: number
}

export interface EncryptPdfFileResult {
  file: File
  afterInspection: PdfSecurityInspection
  hasUserPassword: boolean
  hasOwnerPassword: boolean
  originalBytes: number
  outputBytes: number
  warnings: string[]
  elapsedMs: number
}

export interface CompressPdfLosslessResult {
  mode: "lossless"
  file: File
  stats: PdfCompressionStats
  warnings: string[]
  elapsedMs: number
}

export interface CompressPdfRasterResult {
  mode: "raster"
  file: File
  pageCount: number
  stats: PdfCompressionStats
  dpi: number
  jpegQuality: number
  grayscale: boolean
  downscaledPages: number
  elapsedMs: number
}

const WORKER_TIMEOUT_MS = 90_000
const PAGE_RENDER_TIMEOUT_MS = 45_000

function isAbortLikeError(cause: unknown): boolean {
  if (!cause) return false
  if (cause instanceof PdfSecurityError && cause.code === "cancelled") return true
  if (cause instanceof DOMException && cause.name === "AbortError") return true
  if (
    cause instanceof Error &&
    (cause.name === "AbortError" || cause.name === "RenderingCancelledException")
  ) {
    return true
  }
  return false
}

export function normalizePdfSecurityError(
  cause: unknown,
  fallbackCode: PdfSecurityErrorCode = "qpdfFailed",
): PdfSecurityError {
  if (cause instanceof PdfSecurityError) return cause
  if (isAbortLikeError(cause)) return new PdfSecurityError("cancelled")
  if (cause instanceof Error) {
    const fromWorker = parsePdfSecurityWorkerError(cause.message)
    if (fromWorker) return fromWorker
    if (/PasswordException|incorrect password/i.test(`${cause.name} ${cause.message}`)) {
      return new PdfSecurityError("wrongPassword")
    }
    if (/No password given/i.test(cause.message)) {
      return new PdfSecurityError("passwordRequired")
    }
  }
  return new PdfSecurityError(fallbackCode, cause instanceof Error ? cause.message : "")
}

async function readBlobArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") {
    return blob.arrayBuffer()
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) resolve(reader.result)
      else reject(new PdfSecurityError("corruptedPdf"))
    }
    reader.onerror = () => reject(reader.error ?? new PdfSecurityError("corruptedPdf"))
    reader.readAsArrayBuffer(blob)
  })
}

async function readValidatedPdfBytes(
  file: File,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  if (signal?.aborted) throw new PdfSecurityError("cancelled")
  validatePdfFile(file)
  await validatePdfFileMagic(file)
  if (signal?.aborted) throw new PdfSecurityError("cancelled")
  const buffer = await readBlobArrayBuffer(file)
  if (signal?.aborted) throw new PdfSecurityError("cancelled")
  return new Uint8Array(buffer)
}

async function runPdfSecurityWorker(
  request: PdfSecurityWorkerRequest,
  options: {
    signal?: AbortSignal
    onProgress?: (pct: number) => void
    transfer?: Transferable[]
  } = {},
): Promise<PdfSecurityWorkerResponse> {
  if (options.signal?.aborted) {
    throw new PdfSecurityError("cancelled")
  }

  // Fallback for non-Worker test environments (e.g., jsdom) where only pure pdf-lib tasks can run in-process
  if (typeof Worker !== "function") {
    if (request.type === "assemble-raster") {
      const bytes = await assembleRasterizedPdfBytes(request.pages, (done, total) => {
        options.onProgress?.(total > 0 ? Math.round((done / total) * 100) : 100)
      })
      return { type: "assemble-raster", bytes }
    }
    if (request.type === "sample") {
      const bytes = await createSampleSecurityPdfBytes()
      return {
        type: "sample",
        fileName: "sample-security-report.pdf",
        bytes,
        inspection: {
          fileName: "sample-security-report.pdf",
          fileSize: bytes.byteLength,
          pdfVersion: "1.7",
          pageCount: 3,
          status: "unencrypted",
          encrypted: false,
          requiresOpenPassword: false,
          algorithm: "None",
          keyBits: 0,
          revision: 0,
          versionNumber: 0,
          permissions: {
            print: "full",
            extract: true,
            modify: "all",
            annotate: true,
            form: true,
            assemble: true,
            accessibility: true,
          },
        },
      }
    }
    throw new PdfSecurityError("workerFailed")
  }

  let worker: Worker
  try {
    worker = new Worker(new URL("../workers/pdf-security.worker.ts", import.meta.url), {
      type: "module",
    })
  } catch (cause) {
    throw normalizePdfSecurityError(cause, "workerFailed")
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
    return await runWorkerTask<PdfSecurityWorkerResponse>(worker, request, {
      signal: timeoutController.signal,
      onProgress: options.onProgress,
      transfer: options.transfer,
    })
  } catch (cause) {
    if (options.signal?.aborted) {
      throw new PdfSecurityError("cancelled")
    }
    if (timedOut) {
      throw new PdfSecurityError("timeout")
    }
    throw normalizePdfSecurityError(cause, "workerFailed")
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener("abort", onCallerAbort)
  }
}

export async function inspectPdfSecurityFile(
  file: File,
  options: { password?: string } = {},
  context: PdfSecurityTaskContext = {},
): Promise<PdfSecurityInspection> {
  if (options.password) validatePasswordInput(options.password)
  context.onProgress?.({ stage: "inspecting", current: 0, total: 100 })
  const bytes = await readValidatedPdfBytes(file, context.signal)
  const response = await runPdfSecurityWorker(
    {
      type: "inspect",
      bytes,
      fileName: file.name || "document.pdf",
      password: options.password,
    },
    {
      signal: context.signal,
      onProgress: (pct) => context.onProgress?.({ stage: "inspecting", current: pct, total: 100 }),
      transfer: [bytes.buffer],
    },
  )
  if (response.type !== "inspect") {
    throw new PdfSecurityError("workerFailed")
  }
  return response.inspection
}

export async function decryptPdfFile(
  file: File,
  options: { password?: string; beforeInspection?: PdfSecurityInspection | null } = {},
  context: PdfSecurityTaskContext = {},
): Promise<DecryptPdfFileResult> {
  const startedAt = performance.now()
  if (options.password) validatePasswordInput(options.password)
  context.onProgress?.({ stage: "decrypting", current: 0, total: 100 })
  const bytes = await readValidatedPdfBytes(file, context.signal)
  const response = await runPdfSecurityWorker(
    {
      type: "decrypt",
      bytes,
      fileName: file.name || "document.pdf",
      password: options.password,
    },
    {
      signal: context.signal,
      onProgress: (pct) => context.onProgress?.({ stage: "decrypting", current: pct, total: 100 }),
      transfer: [bytes.buffer],
    },
  )
  if (response.type !== "decrypt") {
    throw new PdfSecurityError("workerFailed")
  }
  const outName = buildPdfSecurityOutputFileName(file.name, "unlocked")
  const outFile = new File([response.bytes], outName, { type: "application/pdf" })
  return {
    file: outFile,
    beforeInspection: options.beforeInspection ?? null,
    afterInspection: response.afterInspection,
    warnings: response.warnings,
    elapsedMs: Math.round(performance.now() - startedAt),
  }
}

export async function encryptPdfFile(
  file: File,
  options: PdfEncryptOptions,
  context: PdfSecurityTaskContext = {},
): Promise<EncryptPdfFileResult> {
  const startedAt = performance.now()
  // Validate passwords & options before reading potentially large PDF into memory
  buildQpdfEncryptArgs(options)
  context.onProgress?.({ stage: "encrypting", current: 0, total: 100 })
  const bytes = await readValidatedPdfBytes(file, context.signal)
  const response = await runPdfSecurityWorker(
    {
      type: "encrypt",
      bytes,
      fileName: file.name || "document.pdf",
      options,
    },
    {
      signal: context.signal,
      onProgress: (pct) => context.onProgress?.({ stage: "encrypting", current: pct, total: 100 }),
      transfer: [bytes.buffer],
    },
  )
  if (response.type !== "encrypt") {
    throw new PdfSecurityError("workerFailed")
  }
  const outName = buildPdfSecurityOutputFileName(file.name, "protected")
  const outFile = new File([response.bytes], outName, { type: "application/pdf" })
  return {
    file: outFile,
    afterInspection: response.afterInspection,
    hasUserPassword: Boolean(options.userPassword),
    hasOwnerPassword: Boolean(options.ownerPassword),
    originalBytes: file.size,
    outputBytes: outFile.size,
    warnings: response.warnings,
    elapsedMs: Math.round(performance.now() - startedAt),
  }
}

export async function compressPdfLosslessFile(
  file: File,
  options: PdfLosslessCompressOptions,
  context: PdfSecurityTaskContext = {},
): Promise<CompressPdfLosslessResult> {
  const startedAt = performance.now()
  if (options.inputPassword) validatePasswordInput(options.inputPassword)
  context.onProgress?.({ stage: "compressing", current: 0, total: 100 })
  const bytes = await readValidatedPdfBytes(file, context.signal)
  const response = await runPdfSecurityWorker(
    {
      type: "compress-lossless",
      bytes,
      fileName: file.name || "document.pdf",
      options,
    },
    {
      signal: context.signal,
      onProgress: (pct) =>
        context.onProgress?.({ stage: "compressing", current: pct, total: 100 }),
      transfer: [bytes.buffer],
    },
  )
  if (response.type !== "compress-lossless") {
    throw new PdfSecurityError("workerFailed")
  }
  const outName = buildPdfSecurityOutputFileName(file.name, "compressed")
  const outFile = new File([response.bytes], outName, { type: "application/pdf" })
  return {
    mode: "lossless",
    file: outFile,
    stats: computeCompressionStats(file.size, outFile.size),
    warnings: response.warnings,
    elapsedMs: Math.round(performance.now() - startedAt),
  }
}

function applyLuminanceGrayscale(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): void {
  const imageData = ctx.getImageData(0, 0, width, height)
  const data = imageData.data
  for (let i = 0; i < data.length; i += 4) {
    const lum = Math.round(data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114)
    data[i] = lum
    data[i + 1] = lum
    data[i + 2] = lum
  }
  ctx.putImageData(imageData, 0, 0)
}

async function encodeCanvasToJpegBytes(
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof canvas.toBlob !== "function") {
    throw new PdfSecurityError("canvasUnavailable")
  }
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((result) => resolve(result), "image/jpeg", quality)
  })
  if (!blob || blob.size === 0) {
    throw new PdfSecurityError("canvasUnavailable")
  }
  const buffer = await readBlobArrayBuffer(blob)
  return new Uint8Array(buffer)
}

/**
 * Compress scanned PDFs by rasterizing each page via `pdfjs-dist` at target DPI,
 * re-encoding to JPEG (optionally grayscale), and re-assembling with `pdf-lib`.
 * Enforces strict page count, per-page pixel, total pixel, and output size OOM guardrails.
 */
export async function compressPdfRasterFile(
  file: File,
  options: PdfRasterCompressOptions,
  context: PdfSecurityTaskContext = {},
): Promise<CompressPdfRasterResult> {
  const startedAt = performance.now()
  if (context.signal?.aborted) throw new PdfSecurityError("cancelled")
  if (typeof document === "undefined") {
    throw new PdfSecurityError("canvasUnavailable")
  }
  if (options.inputPassword) validatePasswordInput(options.inputPassword)

  const bytes = await readValidatedPdfBytes(file, context.signal)
  const pdfjs = await loadPdfJs()
  if (context.signal?.aborted) throw new PdfSecurityError("cancelled")

  let worker: PDFWorker | undefined
  let loadingTask: PDFDocumentLoadingTask | undefined
  let activeRender: RenderTask | undefined
  const passwordState: { value: "none" | "required" | "wrong" } = { value: "none" }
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
    if (context.signal?.aborted) throw new PdfSecurityError("cancelled")
    if (timedOut) throw new PdfSecurityError("timeout")
  }

  context.signal?.addEventListener("abort", cleanupPdfJs, { once: true })

  try {
    resetDeadline()
    worker = pdfjs.PDFWorker.create({ name: "local-pdf-security-raster" })
    loadingTask = pdfjs.getDocument({
      data: bytes,
      password: options.inputPassword || undefined,
      worker,
      ...pdfJsOptions(pdfjs),
      maxImageSize: PDF_SECURITY_LIMITS.maxPagePixels,
      canvasMaxAreaInBytes: 256 * 1024 * 1024,
      stopAtErrors: true,
    })
    loadingTask.onPassword = (_updatePassword: (pw: string) => void, reason: number) => {
      passwordState.value = reason === 2 ? "wrong" : "required"
      void loadingTask?.destroy().catch(() => {})
    }

    const pdf = await loadingTask.promise
    checkAlive()
    clearTimeout(timer)

    if (pdf.numPages > PDF_SECURITY_LIMITS.maxRasterPages) {
      throw new PdfSecurityError(
        "rasterPageLimit",
        `${pdf.numPages} > ${PDF_SECURITY_LIMITS.maxRasterPages}`,
      )
    }

    const geometries: PdfPageGeometry[] = []
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      checkAlive()
      const page = await pdf.getPage(pageNumber)
      try {
        const vp = page.getViewport({ scale: 1 })
        geometries.push({
          pageNumber,
          widthPt: vp.width,
          heightPt: vp.height,
        })
      } finally {
        page.cleanup()
      }
    }

    const plan = planRasterCompressionBudget(geometries, options)
    const renderedPages: RasterAssembledPageInput[] = []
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
      try {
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

        if (plan.grayscale) {
          const ctx = pageCanvas.getContext("2d", { willReadFrequently: true })
          if (!ctx) throw new PdfSecurityError("canvasUnavailable")
          applyLuminanceGrayscale(ctx, pageCanvas.width, pageCanvas.height)
        }

        const jpegBytes = await encodeCanvasToJpegBytes(pageCanvas, plan.jpegQuality / 100)
        checkAlive()

        cumulativeBytes += jpegBytes.byteLength
        if (cumulativeBytes > PDF_SECURITY_LIMITS.maxOutputBytes) {
          throw new PdfSecurityError("outputTooLarge")
        }

        renderedPages.push({
          widthPt: p.widthPt,
          heightPt: p.heightPt,
          jpegBytes,
        })
      } finally {
        pageCanvas.width = 1
        pageCanvas.height = 1
        page.cleanup()
      }
    }

    context.onProgress?.({
      stage: "assembling",
      current: 0,
      total: 100,
    })

    const transferBuffers = renderedPages.map((p) => p.jpegBytes.buffer as ArrayBuffer)
    const assembled = await runPdfSecurityWorker(
      { type: "assemble-raster", pages: renderedPages },
      {
        signal: context.signal,
        onProgress: (pct) =>
          context.onProgress?.({ stage: "assembling", current: pct, total: 100 }),
        transfer: transferBuffers,
      },
    )
    if (assembled.type !== "assemble-raster") {
      throw new PdfSecurityError("workerFailed")
    }

    const outName = buildPdfSecurityOutputFileName(file.name, `raster_${plan.dpi}dpi`)
    const outFile = new File([assembled.bytes], outName, { type: "application/pdf" })
    return {
      mode: "raster",
      file: outFile,
      pageCount: plan.pages.length,
      stats: computeCompressionStats(file.size, outFile.size),
      dpi: plan.dpi,
      jpegQuality: plan.jpegQuality,
      grayscale: plan.grayscale,
      downscaledPages: plan.downscaledCount,
      elapsedMs: Math.round(performance.now() - startedAt),
    }
  } catch (cause) {
    if (context.signal?.aborted) throw new PdfSecurityError("cancelled")
    if (timedOut) throw new PdfSecurityError("timeout")
    if (passwordState.value === "wrong") throw new PdfSecurityError("wrongPassword")
    if (passwordState.value === "required") throw new PdfSecurityError("passwordRequired")
    throw normalizePdfSecurityError(cause, "corruptedPdf")
  } finally {
    clearTimeout(timer)
    context.signal?.removeEventListener("abort", cleanupPdfJs)
    cleanupPdfJs()
    pageCanvas.width = 1
    pageCanvas.height = 1
  }
}

export async function createSampleSecurityPdfFile(
  context: PdfSecurityTaskContext = {},
): Promise<{ file: File; inspection: PdfSecurityInspection }> {
  const response = await runPdfSecurityWorker({ type: "sample" }, { signal: context.signal })
  if (response.type !== "sample") {
    throw new PdfSecurityError("workerFailed")
  }
  const file = new File([response.bytes], response.fileName, { type: "application/pdf" })
  return { file, inspection: response.inspection }
}

export async function createLockedSamplePdfFile(
  password = "demo123",
  context: PdfSecurityTaskContext = {},
): Promise<{ file: File; inspection: PdfSecurityInspection; password: string }> {
  const response = await runPdfSecurityWorker(
    { type: "sample-locked", password },
    { signal: context.signal },
  )
  if (response.type !== "sample-locked") {
    throw new PdfSecurityError("workerFailed")
  }
  const file = new File([response.bytes], response.fileName, { type: "application/pdf" })
  return { file, inspection: response.inspection, password }
}
