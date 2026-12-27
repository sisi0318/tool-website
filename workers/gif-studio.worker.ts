import { encodeAnimatedGif, type GifPaletteMode } from "../lib/gif-encoder"
import {
  computeFitDrawRect,
  decodeAnimatedGif,
  encodeRgbaToPng,
  GIF_STUDIO_LIMITS,
  GIF_STUDIO_WORKER_ERR_PREFIX,
  GifStudioError,
  type CanvasBackgroundMode,
  type CanvasFitMode,
  type DecodedGifFrame,
} from "../lib/gif-studio-tools"
import { serveWorkerTask } from "../lib/worker-task"

export type GifStudioWorkerRequest =
  | {
      type: "encode-gif"
      sources: Array<{ file: File }>
      sequence: Array<{ sourceIndex: number; delayMs: number }>
      logicalWidth: number
      logicalHeight: number
      fitMode: CanvasFitMode
      backgroundMode: CanvasBackgroundMode
      backgroundColor: string
      loopCount: number | null
      paletteMode: GifPaletteMode
      maxColors: number
    }
  | {
      type: "decode-gif"
      bytes: Uint8Array
    }

export interface DecodedGifWorkerFrame {
  index: number
  width: number
  height: number
  delayMs: number
  rawDelayMs: number
  delayCs: number
  delayNormalized: boolean
  disposalMethod: DecodedGifFrame["disposalMethod"]
  hasTransparency: boolean
  interlaced: boolean
  frameLeft: number
  frameTop: number
  frameWidth: number
  frameHeight: number
  pngBytes: Uint8Array<ArrayBuffer>
}

export type GifStudioWorkerResponse =
  | {
      type: "encode-gif"
      bytes: Uint8Array<ArrayBuffer>
      width: number
      height: number
      frameCount: number
      totalDurationMs: number
      elapsedMs: number
    }
  | {
      type: "decode-gif"
      version: "GIF87a" | "GIF89a"
      width: number
      height: number
      loopCount: number | null
      hasLoopExtension: boolean
      totalDurationMs: number
      frames: DecodedGifWorkerFrame[]
      elapsedMs: number
    }

function encodeWorkerError(cause: unknown): Error {
  if (cause instanceof GifStudioError) {
    return new Error(
      GIF_STUDIO_WORKER_ERR_PREFIX +
        JSON.stringify({ code: cause.code, detail: cause.detail }),
    )
  }
  if (cause instanceof Error) {
    if (cause.message.startsWith(GIF_STUDIO_WORKER_ERR_PREFIX)) return cause
    if (cause.message === "GIF_OUTPUT_BUDGET_EXCEEDED") {
      return new Error(
        GIF_STUDIO_WORKER_ERR_PREFIX +
          JSON.stringify({ code: "outputTooLarge", detail: cause.message }),
      )
    }
    if (cause.message === "GIF_PIXEL_BUDGET_EXCEEDED") {
      return new Error(
        GIF_STUDIO_WORKER_ERR_PREFIX +
          JSON.stringify({ code: "pixelBudgetExceeded", detail: cause.message }),
      )
    }
    if (cause.message === "GIF_FRAME_LIMIT_EXCEEDED") {
      return new Error(
        GIF_STUDIO_WORKER_ERR_PREFIX +
          JSON.stringify({ code: "frameLimit", detail: cause.message }),
      )
    }
    return new Error(
      GIF_STUDIO_WORKER_ERR_PREFIX +
        JSON.stringify({ code: "workerFailed", detail: cause.message }),
    )
  }
  return new Error(
    GIF_STUDIO_WORKER_ERR_PREFIX +
      JSON.stringify({ code: "workerFailed", detail: String(cause) }),
  )
}

async function rgbaToPngBytesInWorker(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  canvas: OffscreenCanvas | null,
  ctx: OffscreenCanvasRenderingContext2D | null,
): Promise<Uint8Array<ArrayBuffer>> {
  if (canvas && ctx) {
    try {
      const clampedCopy = new Uint8ClampedArray(rgba)
      const imageData = new ImageData(clampedCopy, width, height)
      ctx.clearRect(0, 0, width, height)
      ctx.putImageData(imageData, 0, 0)
      const blob = await canvas.convertToBlob({ type: "image/png" })
      if (blob && blob.size > 0) {
        return new Uint8Array(await blob.arrayBuffer()) as Uint8Array<ArrayBuffer>
      }
    } catch {
      // Fallback to pure-TS PNG encoder below
    }
  }
  return encodeRgbaToPng(rgba, width, height)
}

serveWorkerTask<GifStudioWorkerRequest, GifStudioWorkerResponse>(
  async (request, progress) => {
    try {
      if (request.type === "encode-gif") {
        if (
          typeof OffscreenCanvas === "undefined" ||
          typeof createImageBitmap !== "function"
        ) {
          throw new GifStudioError("canvasUnavailable", "WORKER_CANVAS_UNAVAILABLE")
        }

        const started = performance.now()
        const canvas = new OffscreenCanvas(request.logicalWidth, request.logicalHeight)
        const ctx = canvas.getContext("2d", { willReadFrequently: true })
        if (!ctx) {
          throw new GifStudioError("canvasUnavailable", "WORKER_CANVAS_UNAVAILABLE")
        }

        const decodedSources: Uint8ClampedArray[] = []
        try {
          for (let i = 0; i < request.sources.length; i += 1) {
            const file = request.sources[i].file
            if (!file || file.size === 0) throw new GifStudioError("emptyFile")
            if (file.size > GIF_STUDIO_LIMITS.maxInputFileBytes) {
              throw new GifStudioError("inputTooLarge")
            }

            let bitmap: ImageBitmap
            try {
              bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
            } catch {
              throw new GifStudioError("corruptImage", file.name)
            }

            try {
              if (
                bitmap.width < 1 ||
                bitmap.height < 1 ||
                bitmap.width > GIF_STUDIO_LIMITS.maxFrameEdge ||
                bitmap.height > GIF_STUDIO_LIMITS.maxFrameEdge
              ) {
                throw new GifStudioError("imageTooLarge", file.name)
              }
              ctx.clearRect(0, 0, request.logicalWidth, request.logicalHeight)
              if (request.backgroundMode === "solid") {
                ctx.fillStyle = request.backgroundColor
                ctx.fillRect(0, 0, request.logicalWidth, request.logicalHeight)
              }
              const rect = computeFitDrawRect(
                bitmap.width,
                bitmap.height,
                request.logicalWidth,
                request.logicalHeight,
                request.fitMode,
              )
              ctx.imageSmoothingEnabled = true
              ctx.imageSmoothingQuality = "high"
              ctx.drawImage(
                bitmap,
                rect.sx,
                rect.sy,
                rect.sw,
                rect.sh,
                rect.dx,
                rect.dy,
                rect.dw,
                rect.dh,
              )
              const imgData = ctx.getImageData(0, 0, request.logicalWidth, request.logicalHeight)
              decodedSources.push(new Uint8ClampedArray(imgData.data))
            } finally {
              bitmap.close()
            }

            progress(Math.max(1, Math.round(((i + 1) / request.sources.length) * 35)))
          }

          let totalDurationMs = 0
          const animatedInputs = request.sequence.map((item) => {
            totalDurationMs += item.delayMs
            return {
              data: decodedSources[item.sourceIndex],
              width: request.logicalWidth,
              height: request.logicalHeight,
              delayMs: item.delayMs,
            }
          })

          const encodedBytes = encodeAnimatedGif(animatedInputs, {
            width: request.logicalWidth,
            height: request.logicalHeight,
            loopCount: request.loopCount,
            paletteMode: request.paletteMode,
            maxColors: request.maxColors,
            maxFrames: GIF_STUDIO_LIMITS.maxFrames,
            maxTotalPixels: GIF_STUDIO_LIMITS.maxTotalPixels,
            maxOutputBytes: GIF_STUDIO_LIMITS.maxOutputBytes,
            onProgress: (pct) => progress(35 + Math.round(pct * 0.65)),
          })

          const outBytes = new Uint8Array(encodedBytes) as Uint8Array<ArrayBuffer>
          progress(100)
          return {
            type: "encode-gif",
            bytes: outBytes,
            width: request.logicalWidth,
            height: request.logicalHeight,
            frameCount: request.sequence.length,
            totalDurationMs,
            elapsedMs: Math.max(1, Math.round(performance.now() - started)),
          }
        } finally {
          canvas.width = 1
          canvas.height = 1
        }
      }

      if (request.type === "decode-gif") {
        const started = performance.now()
        const decoded = decodeAnimatedGif(request.bytes, {
          maxFrames: GIF_STUDIO_LIMITS.maxFrames,
          maxFrameEdge: GIF_STUDIO_LIMITS.maxFrameEdge,
          maxFramePixels: GIF_STUDIO_LIMITS.maxFramePixels,
          maxTotalPixels: GIF_STUDIO_LIMITS.maxTotalPixels,
          onProgress: (pct) => progress(Math.round(pct * 0.4)),
        })

        let canvas: OffscreenCanvas | null = null
        let ctx: OffscreenCanvasRenderingContext2D | null = null
        if (typeof OffscreenCanvas !== "undefined") {
          canvas = new OffscreenCanvas(decoded.width, decoded.height)
          ctx = canvas.getContext("2d")
        }

        const frames: DecodedGifWorkerFrame[] = []
        try {
          let totalPngBytes = 0
          for (let i = 0; i < decoded.frames.length; i += 1) {
            const frame = decoded.frames[i]
            const pngBytes = await rgbaToPngBytesInWorker(
              frame.rgba,
              frame.width,
              frame.height,
              canvas,
              ctx,
            )
            totalPngBytes += pngBytes.byteLength
            if (totalPngBytes > GIF_STUDIO_LIMITS.maxOutputBytes) {
              throw new GifStudioError("outputTooLarge")
            }
            frames.push({
              index: frame.index,
              width: frame.width,
              height: frame.height,
              delayMs: frame.delayMs,
              rawDelayMs: frame.rawDelayMs,
              delayCs: frame.delayCs,
              delayNormalized: frame.delayNormalized,
              disposalMethod: frame.disposalMethod,
              hasTransparency: frame.hasTransparency,
              interlaced: frame.interlaced,
              frameLeft: frame.frameLeft,
              frameTop: frame.frameTop,
              frameWidth: frame.frameWidth,
              frameHeight: frame.frameHeight,
              pngBytes,
            })
            progress(40 + Math.round(((i + 1) / decoded.frames.length) * 60))
          }
        } finally {
          if (canvas) {
            canvas.width = 1
            canvas.height = 1
          }
        }

        progress(100)
        return {
          type: "decode-gif",
          version: decoded.version,
          width: decoded.width,
          height: decoded.height,
          loopCount: decoded.loopCount,
          hasLoopExtension: decoded.hasLoopExtension,
          totalDurationMs: decoded.totalDurationMs,
          frames,
          elapsedMs: Math.max(1, Math.round(performance.now() - started)),
        }
      }

      throw new GifStudioError("invalidOptions")
    } catch (cause) {
      throw encodeWorkerError(cause)
    }
  },
  {
    transfer: (response) => {
      if (response.type === "encode-gif") {
        return [response.bytes.buffer]
      }
      if (response.type === "decode-gif") {
        const buffers = new Set<ArrayBuffer>()
        for (const frame of response.frames) {
          buffers.add(frame.pngBytes.buffer)
        }
        return [...buffers]
      }
      return []
    },
  },
)
