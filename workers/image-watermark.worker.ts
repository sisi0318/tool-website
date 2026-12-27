import {
  checkSingleImageDimensions,
  detectImageFormat,
  drawBatchWatermarkOnContext,
  drawIdWatermarkOnContext,
  extractSensitiveSummary,
  formatToExtension,
  formatToMime,
  IMAGE_WATERMARK_LIMITS,
  IMAGE_WATERMARK_WORKER_ERR_PREFIX,
  ImageWatermarkError,
  inspectBinaryContainerMetadata,
  inspectRasterHeader,
  sanitizeOutputStem,
  stripImageMetadataLossless,
  validateBatchLogoOptions,
  validateIdWatermarkOptions,
  type BatchLogoOptions,
  type BinaryContainerInspection,
  type IdWatermarkOptions,
  type LosslessImageFormat,
  type LosslessStripOptions,
  type LosslessStripResult,
  type OutputImageFormat,
  type SensitiveMetadataAudit,
} from "../lib/image-watermark-tools"
import { serveWorkerTask } from "../lib/worker-task"

export type ImageWatermarkWorkerRequest =
  | {
      type: "render-id"
      file: File
      options: IdWatermarkOptions
    }
  | {
      type: "render-batch-item"
      file: File
      outputName: string
      options: BatchLogoOptions
      logoPngBytes?: Uint8Array
    }
  | {
      type: "inspect-privacy"
      bytes: Uint8Array
    }
  | {
      type: "strip-lossless"
      bytes: Uint8Array
      options: LosslessStripOptions
    }

export type ImageWatermarkWorkerResponse =
  | {
      type: "render-id"
      file: File
      width: number
      height: number
      elapsedMs: number
      format: OutputImageFormat
    }
  | {
      type: "render-batch-item"
      file: File
      width: number
      height: number
      elapsedMs: number
      format: OutputImageFormat
    }
  | {
      type: "inspect-privacy"
      container: BinaryContainerInspection
      audit: SensitiveMetadataAudit
    }
  | {
      type: "strip-lossless"
      result: LosslessStripResult
      beforeContainer: BinaryContainerInspection
      beforeAudit: SensitiveMetadataAudit
      afterContainer: BinaryContainerInspection
      afterAudit: SensitiveMetadataAudit
      elapsedMs: number
    }

function encodeWorkerError(cause: unknown): Error {
  if (cause instanceof ImageWatermarkError) {
    return new Error(
      IMAGE_WATERMARK_WORKER_ERR_PREFIX +
        JSON.stringify({ code: cause.code, detail: cause.detail }),
    )
  }
  if (cause instanceof Error) {
    if (cause.message.startsWith(IMAGE_WATERMARK_WORKER_ERR_PREFIX)) return cause
    return new Error(
      IMAGE_WATERMARK_WORKER_ERR_PREFIX +
        JSON.stringify({ code: "workerFailed", detail: cause.message }),
    )
  }
  return new Error(
    IMAGE_WATERMARK_WORKER_ERR_PREFIX +
      JSON.stringify({ code: "workerFailed", detail: String(cause) }),
  )
}

async function runExifrPrivacyScan(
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

async function decodeImageBitmapChecked(file: File): Promise<{
  bitmap: ImageBitmap
  detectedFormat: LosslessImageFormat | null
}> {
  if (!file || file.size === 0) throw new ImageWatermarkError("emptyFile")
  if (file.size > IMAGE_WATERMARK_LIMITS.inputBytes) {
    throw new ImageWatermarkError("inputTooLarge")
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  const detectedFormat = detectImageFormat(bytes)
  if (detectedFormat) {
    inspectRasterHeader(bytes)
  }
  if (typeof createImageBitmap !== "function") {
    throw new ImageWatermarkError("canvasUnavailable", "WORKER_CANVAS_UNAVAILABLE")
  }
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
  } catch {
    throw new ImageWatermarkError("corruptImage")
  }
  try {
    checkSingleImageDimensions(bitmap.width, bitmap.height)
  } catch (err) {
    bitmap.close()
    throw err
  }
  return { bitmap, detectedFormat }
}

async function encodeOffscreenCanvas(
  canvas: OffscreenCanvas,
  format: OutputImageFormat,
  qualityPct: number,
): Promise<Blob> {
  const mime = formatToMime(format)
  const quality = Math.min(1, Math.max(0.1, qualityPct / 100))
  const blob = await canvas.convertToBlob({
    type: mime,
    quality: format === "png" ? undefined : quality,
  })
  if (!blob || blob.size === 0) {
    throw new ImageWatermarkError("canvasUnavailable")
  }
  if (blob.type && blob.type !== mime) {
    throw new ImageWatermarkError("unsupportedFormat", blob.type)
  }
  if (blob.size > IMAGE_WATERMARK_LIMITS.batchOutputBytes) {
    throw new ImageWatermarkError("outputTooLarge")
  }
  return blob
}

serveWorkerTask<ImageWatermarkWorkerRequest, ImageWatermarkWorkerResponse>(
  async (request, progress) => {
    try {
      if (request.type === "render-id") {
        if (typeof OffscreenCanvas === "undefined") {
          throw new ImageWatermarkError("canvasUnavailable", "WORKER_CANVAS_UNAVAILABLE")
        }
        const started = performance.now()
        const options = validateIdWatermarkOptions(request.options)
        progress(10)
        const { bitmap } = await decodeImageBitmapChecked(request.file)
        let canvas: OffscreenCanvas | undefined
        try {
          progress(40)
          canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
          const ctx = canvas.getContext("2d")
          if (!ctx) throw new ImageWatermarkError("canvasUnavailable", "WORKER_CANVAS_UNAVAILABLE")

          if (options.outputFormat === "jpeg") {
            ctx.fillStyle = "#ffffff"
            ctx.fillRect(0, 0, bitmap.width, bitmap.height)
          }
          ctx.drawImage(bitmap, 0, 0)
          drawIdWatermarkOnContext(ctx, bitmap.width, bitmap.height, options)
          progress(75)

          const blob = await encodeOffscreenCanvas(canvas, options.outputFormat, options.qualityPct)
          const ext = formatToExtension(options.outputFormat)
          const outName = `${sanitizeOutputStem(request.file.name)}-watermarked.${ext}`
          progress(100)
          return {
            type: "render-id",
            file: new File([blob], outName, { type: formatToMime(options.outputFormat) }),
            width: bitmap.width,
            height: bitmap.height,
            elapsedMs: Math.max(1, Math.round(performance.now() - started)),
            format: options.outputFormat,
          }
        } finally {
          bitmap.close()
          if (canvas) {
            canvas.width = 1
            canvas.height = 1
          }
        }
      }

      if (request.type === "render-batch-item") {
        if (typeof OffscreenCanvas === "undefined") {
          throw new ImageWatermarkError("canvasUnavailable", "WORKER_CANVAS_UNAVAILABLE")
        }
        const started = performance.now()
        const hasLogo = Boolean(request.logoPngBytes && request.logoPngBytes.byteLength > 0)
        const options = validateBatchLogoOptions(request.options, hasLogo)
        progress(15)
        const { bitmap, detectedFormat } = await decodeImageBitmapChecked(request.file)
        let logoBitmap: ImageBitmap | null = null
        let canvas: OffscreenCanvas | undefined
        try {
          if (options.logoEnabled && request.logoPngBytes && request.logoPngBytes.byteLength > 0) {
            const logoCopy = new Uint8Array(request.logoPngBytes)
            logoBitmap = await createImageBitmap(new Blob([logoCopy], { type: "image/png" }))
          }
          progress(45)
          const targetFormat: OutputImageFormat =
            options.outputFormat === "match" ? (detectedFormat ?? "png") : options.outputFormat
          canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
          const ctx = canvas.getContext("2d")
          if (!ctx) throw new ImageWatermarkError("canvasUnavailable", "WORKER_CANVAS_UNAVAILABLE")

          if (targetFormat === "jpeg") {
            ctx.fillStyle = "#ffffff"
            ctx.fillRect(0, 0, bitmap.width, bitmap.height)
          }
          ctx.drawImage(bitmap, 0, 0)
          drawBatchWatermarkOnContext(
            ctx,
            bitmap.width,
            bitmap.height,
            options,
            logoBitmap
              ? { image: logoBitmap, width: logoBitmap.width, height: logoBitmap.height }
              : null,
          )
          progress(80)

          const blob = await encodeOffscreenCanvas(canvas, targetFormat, options.qualityPct)
          progress(100)
          return {
            type: "render-batch-item",
            file: new File([blob], request.outputName, { type: formatToMime(targetFormat) }),
            width: bitmap.width,
            height: bitmap.height,
            elapsedMs: Math.max(1, Math.round(performance.now() - started)),
            format: targetFormat,
          }
        } finally {
          bitmap.close()
          logoBitmap?.close()
          if (canvas) {
            canvas.width = 1
            canvas.height = 1
          }
        }
      }

      if (request.type === "inspect-privacy") {
        progress(25)
        const container = inspectBinaryContainerMetadata(request.bytes)
        const exifrData = await runExifrPrivacyScan(request.bytes, container)
        const audit = extractSensitiveSummary(exifrData, container)
        progress(100)
        return {
          type: "inspect-privacy",
          container,
          audit,
        }
      }

      if (request.type === "strip-lossless") {
        const started = performance.now()
        progress(20)
        const beforeContainer = inspectBinaryContainerMetadata(request.bytes)
        const beforeExif = await runExifrPrivacyScan(request.bytes, beforeContainer)
        const beforeAudit = extractSensitiveSummary(beforeExif, beforeContainer)
        progress(55)

        const result = stripImageMetadataLossless(request.bytes, request.options)
        progress(80)
        const afterContainer = inspectBinaryContainerMetadata(result.bytes)
        const afterExif = await runExifrPrivacyScan(result.bytes, afterContainer)
        const afterAudit = extractSensitiveSummary(afterExif, afterContainer)
        progress(100)
        return {
          type: "strip-lossless",
          result,
          beforeContainer,
          beforeAudit,
          afterContainer,
          afterAudit,
          elapsedMs: Math.max(1, Math.round(performance.now() - started)),
        }
      }

      throw new ImageWatermarkError("invalidOptions")
    } catch (cause) {
      throw encodeWorkerError(cause)
    }
  },
)
