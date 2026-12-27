/**
 * Browser-side image decoding, dominant color sampling, demo screenshot
 * synthesis, and offscreen Canvas 2D export helpers for Screenshot Beautifier.
 *
 * Every temporary/offscreen <canvas> resets width = 1; height = 1 inside
 * finally blocks to release GPU/RAM buffers immediately.
 */

import { canCopyImages, copyImageToClipboard } from "./clipboard"
import {
  clamp,
  computeBeautifyLayout,
  computeOgCardLayout,
  extractDominantColorsFromRgba,
  normalizeHexColor,
  renderBeautifyOnContext,
  renderDemoScreenshotOnContext,
  renderOgCardOnContext,
  SCREENSHOT_BEAUTIFIER_LIMITS,
  ScreenshotBeautifierError,
  validateImageFile,
  validateOutputBudget,
  validateSourceDimensions,
  type BeautifyOptions,
  type DemoVariant,
  type DominantColorResult,
  type ExportFormat,
  type ExportOptions,
  type OgCardOptions,
  type OgCardRenderAssets,
  type RenderableImageAsset,
  type ScreenshotBeautifierErrorCode,
} from "./screenshot-beautifier-tools"

export interface DecodedImageHandle extends RenderableImageAsset {
  file: File
  dispose: () => void
}

export interface ExportedImageResult {
  file: File
  blob: Blob
  width: number
  height: number
  bytes: number
  mime: string
  format: ExportFormat
}

export function normalizeScreenshotBeautifierError(
  cause: unknown,
  fallbackCode: ScreenshotBeautifierErrorCode = "exportFailed",
): ScreenshotBeautifierError {
  if (cause instanceof ScreenshotBeautifierError) return cause
  if (
    (cause instanceof DOMException && cause.name === "AbortError") ||
    (cause instanceof Error && cause.name === "AbortError")
  ) {
    return new ScreenshotBeautifierError("cancelled")
  }
  return new ScreenshotBeautifierError(
    fallbackCode,
    cause instanceof Error ? cause.message : String(cause ?? ""),
  )
}

function formatToMime(format: ExportFormat): string {
  if (format === "webp") return "image/webp"
  if (format === "jpeg") return "image/jpeg"
  return "image/png"
}

function formatToExtension(format: ExportFormat): string {
  if (format === "webp") return "webp"
  if (format === "jpeg") return "jpg"
  return "png"
}

function sanitizeFilenameStem(name: string, fallback: string): string {
  const withoutExt = name.replace(/\.[^.]+$/, "")
  const cleaned = withoutExt
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48)
  return cleaned || fallback
}

function releaseCanvasMemory(canvas: HTMLCanvasElement): void {
  try {
    canvas.width = 1
    canvas.height = 1
  } catch {
    // Ignore in constrained mock environments
  }
}

async function canvasToBlob(
  canvas: HTMLCanvasElement,
  mime: string,
  quality?: number,
): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (blob && blob.size > 0) {
            resolve(blob)
          } else {
            reject(new ScreenshotBeautifierError("exportFailed", `toBlob returned empty for ${mime}`))
          }
        },
        mime,
        quality,
      )
    } catch (error) {
      reject(
        new ScreenshotBeautifierError(
          "exportFailed",
          error instanceof Error ? error.message : String(error),
        ),
      )
    }
  })
}

export async function decodeImageFile(
  file: File,
  maxBytes: number = SCREENSHOT_BEAUTIFIER_LIMITS.maxFileBytes,
): Promise<DecodedImageHandle> {
  validateImageFile(file, maxBytes)

  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
      try {
        validateSourceDimensions(bitmap.width, bitmap.height)
      } catch (err) {
        bitmap.close()
        throw err
      }
      return {
        file,
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        dispose: () => {
          try {
            bitmap.close()
          } catch {
            // Already closed
          }
        },
      }
    } catch (cause) {
      if (cause instanceof ScreenshotBeautifierError) throw cause
      // Fall back to HTMLImageElement decoding
    }
  }

  if (typeof Image === "undefined" || typeof URL === "undefined") {
    throw new ScreenshotBeautifierError("imageDecodeFailed", "Image decoder unavailable")
  }

  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new ScreenshotBeautifierError("imageDecodeFailed", file.name))
      el.src = objectUrl
    })
    const width = img.naturalWidth || img.width
    const height = img.naturalHeight || img.height
    validateSourceDimensions(width, height)
    return {
      file,
      source: img,
      width,
      height,
      dispose: () => {
        // Object URL already revoked in finally once decoded into HTMLImageElement
      },
    }
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export function sampleDominantColorsFromImage(
  asset: RenderableImageAsset,
): DominantColorResult {
  if (typeof document === "undefined") {
    return extractDominantColorsFromRgba(new Uint8ClampedArray(0), 0, 0)
  }
  const maxSampleEdge = 96
  const scale = Math.min(1, maxSampleEdge / Math.max(1, asset.width, asset.height))
  const sampleW = Math.max(1, Math.round(asset.width * scale))
  const sampleH = Math.max(1, Math.round(asset.height * scale))

  const canvas = document.createElement("canvas")
  canvas.width = sampleW
  canvas.height = sampleH
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true })
    if (!ctx || typeof ctx.getImageData !== "function") {
      return extractDominantColorsFromRgba(new Uint8ClampedArray(0), 0, 0)
    }
    ctx.imageSmoothingEnabled = true
    ctx.drawImage(asset.source, 0, 0, sampleW, sampleH)
    const imageData = ctx.getImageData(0, 0, sampleW, sampleH)
    return extractDominantColorsFromRgba(imageData.data, sampleW, sampleH)
  } catch {
    return extractDominantColorsFromRgba(new Uint8ClampedArray(0), 0, 0)
  } finally {
    releaseCanvasMemory(canvas)
  }
}

export async function createDemoScreenshotFile(
  variant: DemoVariant = "code",
): Promise<File> {
  if (typeof document === "undefined") {
    throw new ScreenshotBeautifierError("canvasUnavailable")
  }
  const width = 1280
  const height = 800
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  try {
    const ctx = canvas.getContext("2d")
    if (!ctx) {
      throw new ScreenshotBeautifierError("canvasUnavailable")
    }
    renderDemoScreenshotOnContext(ctx, width, height, variant)
    const blob = await canvasToBlob(canvas, "image/png")
    const filename =
      variant === "dashboard" ? "demo-dashboard-screenshot.png" : "demo-code-screenshot.png"
    return new File([blob], filename, { type: "image/png" })
  } finally {
    releaseCanvasMemory(canvas)
  }
}

export async function exportBeautifiedImage(
  asset: RenderableImageAsset,
  sourceFilename: string,
  options: BeautifyOptions,
  exportOptions: ExportOptions,
): Promise<ExportedImageResult> {
  if (typeof document === "undefined") {
    throw new ScreenshotBeautifierError("canvasUnavailable")
  }
  const plan = computeBeautifyLayout(asset.width, asset.height, options, exportOptions.scale)
  validateOutputBudget(plan.outputWidth, plan.outputHeight)

  const canvas = document.createElement("canvas")
  canvas.width = plan.outputWidth
  canvas.height = plan.outputHeight
  try {
    const ctx = canvas.getContext("2d")
    if (!ctx) {
      throw new ScreenshotBeautifierError("canvasUnavailable")
    }
    const opaqueFallback =
      exportOptions.format === "jpeg"
        ? normalizeHexColor(exportOptions.jpegFallbackColor, "#ffffff")
        : undefined
    renderBeautifyOnContext(
      ctx,
      asset.source,
      asset.width,
      asset.height,
      options,
      exportOptions.scale,
      opaqueFallback,
    )
    const mime = formatToMime(exportOptions.format)
    const quality =
      exportOptions.format === "png" ? undefined : clamp(exportOptions.quality, 0.5, 1)
    const blob = await canvasToBlob(canvas, mime, quality)
    const ext = formatToExtension(exportOptions.format)
    const stem = sanitizeFilenameStem(sourceFilename, "screenshot")
    const filename = `${stem}-beautified-${plan.outputWidth}x${plan.outputHeight}.${ext}`
    const file = new File([blob], filename, { type: blob.type || mime })

    return {
      file,
      blob,
      width: plan.outputWidth,
      height: plan.outputHeight,
      bytes: file.size,
      mime: file.type || mime,
      format: exportOptions.format,
    }
  } finally {
    releaseCanvasMemory(canvas)
  }
}

export async function exportOgCardImage(
  options: OgCardOptions,
  assets: OgCardRenderAssets,
  exportOptions: ExportOptions,
): Promise<ExportedImageResult> {
  if (typeof document === "undefined") {
    throw new ScreenshotBeautifierError("canvasUnavailable")
  }
  const plan = computeOgCardLayout(options, exportOptions.scale)
  validateOutputBudget(plan.outputWidth, plan.outputHeight)

  const canvas = document.createElement("canvas")
  canvas.width = plan.outputWidth
  canvas.height = plan.outputHeight
  try {
    const ctx = canvas.getContext("2d")
    if (!ctx) {
      throw new ScreenshotBeautifierError("canvasUnavailable")
    }
    const opaqueFallback =
      exportOptions.format === "jpeg"
        ? normalizeHexColor(exportOptions.jpegFallbackColor, "#ffffff")
        : undefined
    renderOgCardOnContext(ctx, options, assets, exportOptions.scale, opaqueFallback)
    const mime = formatToMime(exportOptions.format)
    const quality =
      exportOptions.format === "png" ? undefined : clamp(exportOptions.quality, 0.5, 1)
    const blob = await canvasToBlob(canvas, mime, quality)
    const ext = formatToExtension(exportOptions.format)
    const filename = `social-card-${options.presetId}-${plan.outputWidth}x${plan.outputHeight}.${ext}`
    const file = new File([blob], filename, { type: blob.type || mime })

    return {
      file,
      blob,
      width: plan.outputWidth,
      height: plan.outputHeight,
      bytes: file.size,
      mime: file.type || mime,
      format: exportOptions.format,
    }
  } finally {
    releaseCanvasMemory(canvas)
  }
}

export async function copyExportedBlobToClipboard(
  blobPromise: Blob | Promise<Blob>,
): Promise<"copied" | "unsupported" | "failed"> {
  if (!canCopyImages()) {
    return "unsupported"
  }
  const ok = await copyImageToClipboard(blobPromise, { reportFailure: false })
  return ok ? "copied" : "failed"
}
