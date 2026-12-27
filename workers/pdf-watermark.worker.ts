import type {
  PdfWatermarkWorkerRequest,
  PdfWatermarkWorkerResponse,
} from "../lib/pdf-watermark-client"
import {
  applyPdfStraddleSeal,
  applyPdfWatermark,
  assembleFlattenedBitmapPdf,
  cleanPdfMetadata,
  createPdfWatermarkSampleContract,
  createSampleSealPngBytes,
  inspectPdfWatermarkDocument,
  PDF_WATERMARK_WORKER_ERROR_PREFIX,
  PdfWatermarkError,
  rasterizeTextPatternWithOffscreenCanvas,
  type PdfWatermarkErrorCode,
} from "../lib/pdf-watermark-tools"
import { serveWorkerTask } from "../lib/worker-task"

function serializePdfWatermarkWorkerError(cause: unknown): Error {
  const err =
    cause instanceof PdfWatermarkError
      ? cause
      : new PdfWatermarkError(
          "invalidPdf" satisfies PdfWatermarkErrorCode,
          cause instanceof Error ? cause.message.slice(0, 512) : "",
        )
  return new Error(
    `${PDF_WATERMARK_WORKER_ERROR_PREFIX}${JSON.stringify({
      code: err.code,
      detail: err.detail.slice(0, 512),
    })}`,
  )
}

serveWorkerTask<PdfWatermarkWorkerRequest, PdfWatermarkWorkerResponse>(
  async (request, reportProgress) => {
    try {
      if (request.type === "inspect") {
        const inspection = await inspectPdfWatermarkDocument(request.bytes, request.name)
        return { type: "inspect", inspection }
      }

      if (request.type === "sample-contract") {
        const name = "sample-contract-4pages.pdf"
        const bytes = await createPdfWatermarkSampleContract()
        const inspection = await inspectPdfWatermarkDocument(bytes, name)
        return { type: "sample-contract", name, bytes, inspection }
      }

      if (request.type === "sample-seal") {
        const bytes = createSampleSealPngBytes(request.sizePx ?? 240)
        return { type: "sample-seal", name: "sample-seal.png", bytes }
      }

      if (request.type === "rasterize-text") {
        const pattern = await rasterizeTextPatternWithOffscreenCanvas(request.options)
        return { type: "rasterize-text", pattern }
      }

      if (request.type === "apply-watermark") {
        const result = await applyPdfWatermark(
          request.bytes,
          {
            ...request.options,
            onProgress: (completed, total) => {
              reportProgress(total > 0 ? Math.round((completed / total) * 100) : 100)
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
              reportProgress(total > 0 ? Math.round((completed / total) * 100) : 100)
            },
          },
          request.name,
        )
        return { type: "apply-straddle-seal", result }
      }

      if (request.type === "clean-metadata") {
        const result = await cleanPdfMetadata(request.bytes, request.policy, request.name)
        return { type: "clean-metadata", result }
      }

      if (request.type === "assemble-flattened") {
        const result = await assembleFlattenedBitmapPdf(
          request.renderedPages,
          request.metadataPolicy,
          (completed, total) => {
            reportProgress(total > 0 ? Math.round((completed / total) * 100) : 100)
          },
          request.sourcePdfBytes,
        )
        return { type: "assemble-flattened", result }
      }

      const { bitmap, format, quality } = request
      try {
        if (typeof OffscreenCanvas === "undefined") {
          throw new PdfWatermarkError("canvasUnavailable")
        }
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const ctx = canvas.getContext("2d")
        if (!ctx) {
          throw new PdfWatermarkError("canvasUnavailable")
        }
        if (format === "jpeg") {
          ctx.fillStyle = "#ffffff"
          ctx.fillRect(0, 0, bitmap.width, bitmap.height)
        }
        ctx.drawImage(bitmap, 0, 0)
        bitmap.close()

        const mimeType = format === "png" ? "image/png" : "image/jpeg"
        const blob = await canvas.convertToBlob({
          type: mimeType,
          quality: format === "png" ? undefined : quality,
        })
        canvas.width = 1
        canvas.height = 1

        if (!blob || blob.size === 0) {
          throw new PdfWatermarkError("canvasUnavailable")
        }
        const buffer = await blob.arrayBuffer()
        return { type: "encode-bitmap", bytes: new Uint8Array(buffer) }
      } finally {
        try {
          bitmap.close()
        } catch {
          // Already closed
        }
      }
    } catch (cause) {
      throw serializePdfWatermarkWorkerError(cause)
    }
  },
  {
    transfer: (response) => {
      if (response.type === "sample-contract") {
        return [response.bytes.buffer]
      }
      if (response.type === "sample-seal") {
        return [response.bytes.buffer]
      }
      if (response.type === "rasterize-text") {
        return [response.pattern.pngBytes.buffer]
      }
      if (
        response.type === "apply-watermark" ||
        response.type === "apply-straddle-seal" ||
        response.type === "clean-metadata" ||
        response.type === "assemble-flattened"
      ) {
        return [response.result.bytes.buffer]
      }
      if (response.type === "encode-bitmap") {
        return [response.bytes.buffer]
      }
      return []
    },
  },
)
