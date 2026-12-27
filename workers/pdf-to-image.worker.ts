import {
  PDF_TO_IMAGE_WORKER_ERROR_PREFIX,
  type PdfToImageWorkerRequest,
  type PdfToImageWorkerResponse,
} from "../lib/pdf-to-image-client"
import {
  createPdfToImageSample,
  extractEmbeddedPdfImages,
  inspectPdfDocument,
  pdfImageMimeType,
  PdfToImageError,
  type PdfToImageErrorCode,
} from "../lib/pdf-to-image-tools"
import { serveWorkerTask } from "../lib/worker-task"

function serializePdfToImageWorkerError(cause: unknown): Error {
  const err =
    cause instanceof PdfToImageError
      ? cause
      : new PdfToImageError(
          "invalidPdf" satisfies PdfToImageErrorCode,
          cause instanceof Error ? cause.message.slice(0, 512) : "",
        )
  return new Error(
    `${PDF_TO_IMAGE_WORKER_ERROR_PREFIX}${JSON.stringify({
      code: err.code,
      detail: err.detail.slice(0, 512),
    })}`,
  )
}

serveWorkerTask<PdfToImageWorkerRequest, PdfToImageWorkerResponse>(
  async (request, reportProgress) => {
    try {
      if (request.type === "inspect") {
        const inspection = await inspectPdfDocument(request.bytes, request.name)
        return { type: "inspect", inspection }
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
            reportProgress(total > 0 ? Math.round((completed / total) * 100) : 100)
          },
        })
        return { type: "extract", result }
      }

      const { bitmap, format, quality, backgroundColor } = request
      try {
        if (typeof OffscreenCanvas === "undefined") {
          throw new PdfToImageError("canvasUnavailable")
        }
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const ctx = canvas.getContext("2d")
        if (!ctx) {
          throw new PdfToImageError("canvasUnavailable")
        }
        if (backgroundColor || format === "jpeg") {
          ctx.fillStyle = backgroundColor ?? "#ffffff"
          ctx.fillRect(0, 0, bitmap.width, bitmap.height)
        }
        ctx.drawImage(bitmap, 0, 0)
        bitmap.close()

        const mimeType = pdfImageMimeType(format)
        const blob = await canvas.convertToBlob({
          type: mimeType,
          quality: format === "png" ? undefined : quality,
        })
        canvas.width = 1
        canvas.height = 1

        if (!blob || blob.size === 0) {
          throw new PdfToImageError("canvasUnavailable")
        }
        if (blob.type && blob.type !== mimeType) {
          throw new PdfToImageError("unsupportedFormat", format)
        }
        return { type: "encode-bitmap", blob }
      } finally {
        try {
          bitmap.close()
        } catch {
          // Already closed
        }
      }
    } catch (cause) {
      throw serializePdfToImageWorkerError(cause)
    }
  },
  {
    transfer: (response) => {
      if (response.type === "sample") {
        return [response.bytes.buffer]
      }
      if (response.type === "extract") {
        const buffers: Transferable[] = response.result.images.map((item) => item.bytes.buffer)
        if (response.result.fallbackPdfBytes) {
          buffers.push(response.result.fallbackPdfBytes.buffer)
        }
        return buffers
      }
      return []
    },
  },
)
