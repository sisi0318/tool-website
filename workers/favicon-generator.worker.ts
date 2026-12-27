import {
  computeSteppedDownsampleSteps,
  encodePngLayersToIco,
  FAVICON_WORKER_ERR_PREFIX,
  FaviconGeneratorError,
  validateIcoLayerSizes,
  type IcoLayerSize,
} from "../lib/favicon-generator-tools"
import { serveWorkerTask } from "../lib/worker-task"

export interface FaviconWorkerRequest {
  standardRgba: Uint8ClampedArray
  standardSize: number
  appleRgba: Uint8ClampedArray
  appleSize: number
  maskableRgba: Uint8ClampedArray
  maskableSize: number
  icoSizes: readonly IcoLayerSize[]
}

export interface FaviconWorkerResponse {
  icoBytes: Uint8Array<ArrayBuffer>
  png16: Uint8Array<ArrayBuffer>
  png32: Uint8Array<ArrayBuffer>
  png180: Uint8Array<ArrayBuffer>
  png192: Uint8Array<ArrayBuffer>
  png512: Uint8Array<ArrayBuffer>
  pngMaskable512: Uint8Array<ArrayBuffer>
}

function encodeWorkerError(cause: unknown): Error {
  if (cause instanceof FaviconGeneratorError) {
    return new Error(
      FAVICON_WORKER_ERR_PREFIX + JSON.stringify({ code: cause.code, detail: cause.detail }),
    )
  }
  if (cause instanceof Error) {
    if (cause.message.startsWith(FAVICON_WORKER_ERR_PREFIX)) return cause
    return new Error(
      FAVICON_WORKER_ERR_PREFIX + JSON.stringify({ code: "workerFailed", detail: cause.message }),
    )
  }
  return new Error(
    FAVICON_WORKER_ERR_PREFIX + JSON.stringify({ code: "workerFailed", detail: String(cause) }),
  )
}

function createMasterOffscreen(rgba: Uint8ClampedArray, size: number): OffscreenCanvas {
  const canvas = new OffscreenCanvas(size, size)
  const ctx = canvas.getContext("2d")
  if (!ctx) {
    throw new FaviconGeneratorError("canvasUnavailable", "WORKER_CANVAS_UNAVAILABLE")
  }
  const imageData = new ImageData(new Uint8ClampedArray(rgba), size, size)
  ctx.putImageData(imageData, 0, 0)
  return canvas
}

async function offscreenToPngBytes(canvas: OffscreenCanvas): Promise<Uint8Array<ArrayBuffer>> {
  const blob = await canvas.convertToBlob({ type: "image/png" })
  if (!blob || blob.size === 0) {
    throw new FaviconGeneratorError("canvasUnavailable", "WORKER_CANVAS_UNAVAILABLE")
  }
  return new Uint8Array(await blob.arrayBuffer()) as Uint8Array<ArrayBuffer>
}

function resizeOffscreenStep(
  source: OffscreenCanvas,
  targetSize: number,
): OffscreenCanvas {
  const out = new OffscreenCanvas(targetSize, targetSize)
  const ctx = out.getContext("2d")
  if (!ctx) {
    throw new FaviconGeneratorError("canvasUnavailable", "WORKER_CANVAS_UNAVAILABLE")
  }
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.clearRect(0, 0, targetSize, targetSize)
  ctx.drawImage(source, 0, 0, targetSize, targetSize)
  return out
}

async function steppedDownsampleOffscreen(
  source: OffscreenCanvas,
  targetSize: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const steps = computeSteppedDownsampleSteps(
    source.width,
    source.height,
    targetSize,
    targetSize,
  )
  let current = source
  const intermediates: OffscreenCanvas[] = []
  try {
    for (const step of steps) {
      const next = resizeOffscreenStep(current, step.width)
      intermediates.push(next)
      current = next
    }
    return await offscreenToPngBytes(current)
  } finally {
    for (const canvas of intermediates) {
      canvas.width = 1
      canvas.height = 1
    }
  }
}

serveWorkerTask<FaviconWorkerRequest, FaviconWorkerResponse>(
  async (request, progress) => {
    try {
      if (typeof OffscreenCanvas === "undefined") {
        throw new FaviconGeneratorError("canvasUnavailable", "WORKER_CANVAS_UNAVAILABLE")
      }
      const icoSizes = validateIcoLayerSizes(request.icoSizes)
      progress(10)

      const standardMaster = createMasterOffscreen(request.standardRgba, request.standardSize)
      const appleMaster = createMasterOffscreen(request.appleRgba, request.appleSize)
      const maskableMaster = createMasterOffscreen(request.maskableRgba, request.maskableSize)

      const mipCanvases: OffscreenCanvas[] = []
      try {
        // Build progressive power-of-two mip chain so no single pass shrinks > 2x
        const mip512 = resizeOffscreenStep(standardMaster, 512)
        const mip256 = resizeOffscreenStep(mip512, 256)
        const mip128 = resizeOffscreenStep(mip256, 128)
        const mip64 = resizeOffscreenStep(mip128, 64)
        const mip32 = resizeOffscreenStep(mip64, 32)
        const mip16 = resizeOffscreenStep(mip32, 16)
        mipCanvases.push(mip512, mip256, mip128, mip64, mip32, mip16)
        progress(35)

        const pngBySize = new Map<number, Uint8Array<ArrayBuffer>>()
        pngBySize.set(512, await offscreenToPngBytes(mip512))
        pngBySize.set(32, await offscreenToPngBytes(mip32))
        pngBySize.set(16, await offscreenToPngBytes(mip16))
        progress(55)

        const png192 = await steppedDownsampleOffscreen(mip256, 192)
        if (icoSizes.includes(256)) pngBySize.set(256, await offscreenToPngBytes(mip256))
        if (icoSizes.includes(128)) pngBySize.set(128, await offscreenToPngBytes(mip128))
        if (icoSizes.includes(64)) pngBySize.set(64, await offscreenToPngBytes(mip64))
        if (icoSizes.includes(48)) pngBySize.set(48, await steppedDownsampleOffscreen(mip64, 48))
        progress(75)

        const png180 = await steppedDownsampleOffscreen(appleMaster, 180)
        const pngMaskable512 = await steppedDownsampleOffscreen(maskableMaster, 512)
        progress(90)

        const icoBytes = encodePngLayersToIco(
          icoSizes.map((size) => {
            const bytes = pngBySize.get(size)
            if (!bytes) throw new FaviconGeneratorError("invalidIcoLayers")
            return { size, pngBytes: bytes }
          }),
        )

        progress(100)
        return {
          icoBytes,
          png16: pngBySize.get(16)!,
          png32: pngBySize.get(32)!,
          png180,
          png192,
          png512: pngBySize.get(512)!,
          pngMaskable512,
        }
      } finally {
        for (const c of [standardMaster, appleMaster, maskableMaster, ...mipCanvases]) {
          c.width = 1
          c.height = 1
        }
      }
    } catch (cause) {
      throw encodeWorkerError(cause)
    }
  },
  {
    transfer: (res) => [
      res.icoBytes.buffer,
      res.png16.buffer,
      res.png32.buffer,
      res.png180.buffer,
      res.png192.buffer,
      res.png512.buffer,
      res.pngMaskable512.buffer,
    ],
  },
)
