import { encodeAnimatedGif, type GifPaletteMode } from "../lib/gif-encoder"
import { VIDEO_STUDIO_LIMITS } from "../lib/video-studio-tools"
import { serveWorkerTask } from "../lib/worker-task"

export interface VideoGifEncodeWorkerRequest {
  width: number
  height: number
  delayMs: number
  frames: Uint8ClampedArray[]
  paletteMode: GifPaletteMode
  maxColors: number
  loopCount: number | null
}

export interface VideoGifEncodeWorkerResponse {
  bytes: Uint8Array<ArrayBuffer>
  frameCount: number
  elapsedMs: number
}

serveWorkerTask<VideoGifEncodeWorkerRequest, VideoGifEncodeWorkerResponse>(
  async (request, progress) => {
    const started = performance.now()
    const animatedFrames = request.frames.map((data) => ({
      data,
      width: request.width,
      height: request.height,
      delayMs: request.delayMs,
    }))

    const encoded = encodeAnimatedGif(animatedFrames, {
      width: request.width,
      height: request.height,
      paletteMode: request.paletteMode,
      maxColors: request.maxColors,
      loopCount: request.loopCount,
      maxFrames: VIDEO_STUDIO_LIMITS.maxGifFrames,
      maxTotalPixels: VIDEO_STUDIO_LIMITS.maxGifTotalPixels,
      maxOutputBytes: VIDEO_STUDIO_LIMITS.maxGifOutputBytes,
      onProgress: (pct) => progress(pct),
    })

    const outBytes = new Uint8Array(encoded) as Uint8Array<ArrayBuffer>
    progress(100)
    return {
      bytes: outBytes,
      frameCount: request.frames.length,
      elapsedMs: Math.max(1, Math.round(performance.now() - started)),
    }
  },
  {
    transfer: (response) => [response.bytes.buffer],
  },
)
