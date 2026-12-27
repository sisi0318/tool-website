import {
  BARCODE_LIMITS,
  BarcodeToolError,
  buildBatchManifestCsv,
  buildBatchSvgZip,
  scaleBarcodeSvgForRaster,
  type BarcodeFormatId,
  type BarcodeScaleFactor,
  type BatchEvaluatedItem,
} from "./barcode-generator-tools"
import { createZip, type ZipSource } from "./zip-tools"

export interface BarcodePngExportResult {
  file: File
  blob: Blob
  width: number
  height: number
  bytes: number
  scale: BarcodeScaleFactor
}

export interface BarcodeZipExportResult {
  file: File
  bytes: number
  count: number
  format: "svg" | "png"
  scale?: BarcodeScaleFactor
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new BarcodeToolError("cancelled")
  }
}

export function validatePngExportDimensions(
  width: number,
  height: number,
  scale: BarcodeScaleFactor,
): { targetWidth: number; targetHeight: number } {
  const targetWidth = Math.max(1, Math.round(width * scale))
  const targetHeight = Math.max(1, Math.round(height * scale))
  if (
    targetWidth > BARCODE_LIMITS.maxPngWidth ||
    targetHeight > BARCODE_LIMITS.maxPngHeight ||
    targetWidth * targetHeight > BARCODE_LIMITS.maxPngPixels
  ) {
    throw new BarcodeToolError("pngDimensionLimit", {
      width: targetWidth,
      height: targetHeight,
      maxSide: BARCODE_LIMITS.maxPngWidth,
    })
  }
  return { targetWidth, targetHeight }
}

export async function rasterizeBarcodeSvgToPng(
  svg: string,
  width: number,
  height: number,
  scale: BarcodeScaleFactor,
  filenameBase: string,
  signal?: AbortSignal,
): Promise<BarcodePngExportResult> {
  assertNotAborted(signal)
  const { targetWidth, targetHeight } = validatePngExportDimensions(width, height, scale)

  const scaledSvg = scaleBarcodeSvgForRaster(svg, targetWidth, targetHeight)
  const svgBlob = new Blob([scaledSvg], { type: "image/svg+xml;charset=utf-8" })
  const svgUrl = URL.createObjectURL(svgBlob)
  const canvas = document.createElement("canvas")

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image()
      const onAbort = () => {
        image.onload = null
        image.onerror = null
        reject(new BarcodeToolError("cancelled"))
      }

      if (signal) {
        if (signal.aborted) {
          onAbort()
          return
        }
        signal.addEventListener("abort", onAbort, { once: true })
      }

      image.onload = () => {
        signal?.removeEventListener("abort", onAbort)
        resolve(image)
      }
      image.onerror = () => {
        signal?.removeEventListener("abort", onAbort)
        reject(new BarcodeToolError("encodeFailed"))
      }
      image.src = svgUrl
    })

    assertNotAborted(signal)

    canvas.width = targetWidth
    canvas.height = targetHeight
    const ctx = canvas.getContext("2d")
    if (!ctx) {
      throw new BarcodeToolError("encodeFailed")
    }
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight)

    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob)
        else reject(new BarcodeToolError("encodeFailed"))
      }, "image/png")
    })

    assertNotAborted(signal)

    const filename = `${filenameBase}-${scale}x.png`
    const file = new File([pngBlob], filename, { type: "image/png" })
    return {
      file,
      blob: pngBlob,
      width: targetWidth,
      height: targetHeight,
      bytes: pngBlob.size,
      scale,
    }
  } finally {
    URL.revokeObjectURL(svgUrl)
    // Explicitly release GPU/canvas backing store memory
    canvas.width = 0
    canvas.height = 0
  }
}

export async function buildBatchSvgZipFile(
  items: readonly BatchEvaluatedItem[],
  format: BarcodeFormatId,
  options: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<BarcodeZipExportResult> {
  const { bytes, count } = await buildBatchSvgZip(items, format, options)
  const filename = `barcodes-${format.toLowerCase()}-svg.zip`
  const file = new File([bytes], filename, { type: "application/zip" })
  return {
    file,
    bytes: file.size,
    count,
    format: "svg",
  }
}

export async function buildBatchPngZipFile(
  items: readonly BatchEvaluatedItem[],
  format: BarcodeFormatId,
  scale: BarcodeScaleFactor,
  options: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<BarcodeZipExportResult> {
  assertNotAborted(options.signal)
  const validItems = items.filter((item) => item.validation.valid && item.rendered)
  if (validItems.length === 0) {
    throw new BarcodeToolError("batchEmpty")
  }

  const sources: ZipSource[] = []
  let totalBytes = 0
  const totalSteps = validItems.length + 1

  for (let i = 0; i < validItems.length; i++) {
    assertNotAborted(options.signal)
    const item = validItems[i]
    const rendered = item.rendered!
    const pngResult = await rasterizeBarcodeSvgToPng(
      rendered.svg,
      rendered.width,
      rendered.height,
      scale,
      item.filenameBase,
      options.signal,
    )
    const arrBuf = await pngResult.blob.arrayBuffer()
    const bytes = new Uint8Array(arrBuf)
    totalBytes += bytes.byteLength
    if (totalBytes > BARCODE_LIMITS.maxBatchZipBytes) {
      throw new BarcodeToolError("zipSizeLimit")
    }
    sources.push({
      name: `${item.filenameBase}.png`,
      data: bytes,
    })
    options.onProgress?.(i + 1, totalSteps)
  }

  assertNotAborted(options.signal)
  const manifestBytes = new TextEncoder().encode(buildBatchManifestCsv(items, format, "png"))
  const manifestBuf = new Uint8Array(new ArrayBuffer(manifestBytes.byteLength))
  manifestBuf.set(manifestBytes)
  sources.push({
    name: "manifest.csv",
    data: manifestBuf,
  })

  const zipBytes = await createZip(sources, {
    level: 6,
    signal: options.signal,
  })
  options.onProgress?.(totalSteps, totalSteps)

  const filename = `barcodes-${format.toLowerCase()}-png-${scale}x.zip`
  const file = new File([zipBytes], filename, { type: "application/zip" })
  return {
    file,
    bytes: file.size,
    count: validItems.length,
    format: "png",
    scale,
  }
}
