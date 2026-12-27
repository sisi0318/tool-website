import {
  BlobSource,
  BufferTarget,
  Conversion,
  ConversionCanceledError,
  Input,
  MATROSKA,
  MP4,
  MPEG_TS,
  Mp4OutputFormat,
  Output,
  QTFF,
  Quality,
  UnsupportedInputFormatError,
  VideoSampleSink,
  WEBM,
  WavOutputFormat,
  WebMOutputFormat,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  type AudioCodec,
  type InputFormat,
  type OutputFormat,
  type VideoCodec,
  type VideoSample,
} from "mediabunny"

import { encodeAnimatedGif, type GifPaletteMode } from "./gif-encoder"
import {
  VIDEO_STUDIO_LIMITS,
  VideoStudioError,
  alignToEvenDimension,
  buildOutputFileName,
  computeTargetVideoDimensions,
  detectWebCodecsCapabilities,
  normalizeTrimRange,
  planGifExport,
  resolveTargetFps,
  resolveVideoBitrateBps,
  validateVideoFile,
  type AudioExtractFormat,
  type AudioOperationMode,
  type FpsCapPreset,
  type GifLoopOption,
  type QualityPreset,
  type ResolutionPreset,
  type VideoExportFormat,
  type VideoMetadata,
} from "./video-studio-tools"
import { runWorkerTask } from "./worker-task"
import type {
  VideoGifEncodeWorkerRequest,
  VideoGifEncodeWorkerResponse,
} from "../workers/video-gif-encode.worker"

const VIDEO_INPUT_FORMATS: InputFormat[] = [MP4, QTFF, WEBM, MATROSKA, MPEG_TS]

export type VideoStudioProgressStage = "probe" | "convert" | "extract-frames" | "encode-gif"

export interface VideoStudioTaskContext {
  signal?: AbortSignal
  onProgress?: (progress: { percent: number; stage: VideoStudioProgressStage }) => void
}

export interface TrimVideoOptions {
  startSec: number
  endSec: number
  format: VideoExportFormat
  reencode: boolean
}

export interface CompressVideoOptions {
  format: VideoExportFormat
  resolutionPreset: ResolutionPreset
  customWidth?: number
  qualityPreset: QualityPreset
  customBitrateMbps?: number
  fpsCap: FpsCapPreset
  mute: boolean
}

export interface AudioProcessOptions {
  mode: AudioOperationMode
  videoFormat: VideoExportFormat
  audioFormat: AudioExtractFormat
}

export interface VideoToGifOptions {
  startSec: number
  endSec: number
  fps: number
  width: number
  paletteMode: GifPaletteMode
  maxColors: number
  loopOption: GifLoopOption
  loopCount: number
}

export interface VideoOperationResult {
  file: File
  mimeType: string
  originalBytes: number
  outputBytes: number
  elapsedMs: number
  width?: number
  height?: number
  durationSec?: number
  frameCount?: number
  videoBitrateBps?: number
  codecLabel?: string
}

function isAbortLike(cause: unknown): boolean {
  if (!cause) return false
  if (cause instanceof VideoStudioError && cause.code === "cancelled") return true
  if (cause instanceof ConversionCanceledError) return true
  if (cause instanceof DOMException && cause.name === "AbortError") return true
  if (cause instanceof Error && cause.name === "AbortError") return true
  return false
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new VideoStudioError("cancelled")
  }
}

export function normalizeVideoStudioError(cause: unknown): VideoStudioError {
  if (cause instanceof VideoStudioError) return cause
  if (isAbortLike(cause)) return new VideoStudioError("cancelled")
  if (cause instanceof UnsupportedInputFormatError) {
    return new VideoStudioError("unsupportedFormat", cause.message)
  }
  if (cause instanceof Error) {
    if (cause.message === "GIF_FRAME_LIMIT_EXCEEDED") {
      return new VideoStudioError("gifFrameLimit")
    }
    if (cause.message === "GIF_PIXEL_BUDGET_EXCEEDED") {
      return new VideoStudioError("gifPixelBudgetExceeded")
    }
    if (cause.message === "GIF_OUTPUT_BUDGET_EXCEEDED") {
      return new VideoStudioError("gifOutputTooLarge")
    }
    return new VideoStudioError("processingFailed", cause.message)
  }
  return new VideoStudioError("processingFailed", String(cause))
}

function createVideoOutputFormat(format: VideoExportFormat): {
  outputFormat: OutputFormat
  ext: string
  mimeType: string
} {
  if (format === "webm") {
    return {
      outputFormat: new WebMOutputFormat(),
      ext: "webm",
      mimeType: "video/webm",
    }
  }
  return {
    outputFormat: new Mp4OutputFormat({ fastStart: "in-memory" }),
    ext: "mp4",
    mimeType: "video/mp4",
  }
}

function createAudioOutputFormat(format: AudioExtractFormat): {
  outputFormat: OutputFormat
  ext: string
  mimeType: string
} {
  if (format === "wav") {
    return {
      outputFormat: new WavOutputFormat(),
      ext: "wav",
      mimeType: "audio/wav",
    }
  }
  if (format === "webm") {
    return {
      outputFormat: new WebMOutputFormat(),
      ext: "webm",
      mimeType: "audio/webm",
    }
  }
  return {
    outputFormat: new Mp4OutputFormat({ fastStart: "in-memory" }),
    ext: "m4a",
    mimeType: "audio/mp4",
  }
}

async function pickEncodableVideoCodec(
  format: VideoExportFormat,
  width: number,
  height: number,
  bitrate?: number,
): Promise<VideoCodec | null> {
  const candidates: VideoCodec[] =
    format === "webm" ? ["vp9", "vp8", "av1"] : ["avc", "vp9", "av1", "hevc"]
  return getFirstEncodableVideoCodec(candidates, {
    width,
    height,
    quality: bitrate ? new Quality({ bitrate }) : undefined,
  })
}

async function pickEncodableAudioCodec(
  format: VideoExportFormat | AudioExtractFormat,
): Promise<AudioCodec | null> {
  if (format === "wav") return "pcm-s16"
  if (format === "webm") return getFirstEncodableAudioCodec(["opus", "vorbis"])
  return getFirstEncodableAudioCodec(["aac", "opus"])
}

async function executeConversionWithAbort(
  conversion: Conversion,
  signal?: AbortSignal,
  onProgress?: (progress: { percent: number; stage: VideoStudioProgressStage }) => void,
): Promise<void> {
  throwIfAborted(signal)

  conversion.onProgress = (progress) => {
    if (signal?.aborted) return
    const percent = Math.max(0, Math.min(99, Math.round(progress * 100)))
    onProgress?.({ percent, stage: "convert" })
  }

  const onAbort = () => {
    void conversion.cancel()
  }
  signal?.addEventListener("abort", onAbort, { once: true })

  try {
    await conversion.execute()
    throwIfAborted(signal)
    onProgress?.({ percent: 100, stage: "convert" })
  } finally {
    signal?.removeEventListener("abort", onAbort)
  }
}

export async function probeVideoFile(
  file: File,
  context: VideoStudioTaskContext = {},
): Promise<VideoMetadata> {
  validateVideoFile(file)
  throwIfAborted(context.signal)
  context.onProgress?.({ percent: 15, stage: "probe" })

  const input = new Input({
    formats: VIDEO_INPUT_FORMATS,
    source: new BlobSource(file),
  })

  try {
    const canRead = await input.canRead()
    throwIfAborted(context.signal)
    if (!canRead) {
      throw new VideoStudioError("unsupportedFormat", file.name)
    }

    const [format, mimeType, primaryVideo, primaryAudio] = await Promise.all([
      input.getFormat(),
      input.getMimeType().catch(() => file.type || "video/mp4"),
      input.getPrimaryVideoTrack(),
      input.getPrimaryAudioTrack(),
    ])
    throwIfAborted(context.signal)

    if (!primaryVideo) {
      throw new VideoStudioError("noVideoTrack", file.name)
    }

    context.onProgress?.({ percent: 55, stage: "probe" })

    const [
      computedDuration,
      metaDuration,
      displayWidth,
      displayHeight,
      codedWidth,
      codedHeight,
      rotation,
      videoCodec,
      videoCodecFull,
      canDecodeVideo,
      videoMetaBitrate,
      frameRateMetrics,
      packetStats,
    ] = await Promise.all([
      input.computeDuration().catch(() => 0),
      input.getDurationFromMetadata().catch(() => null),
      primaryVideo.getDisplayWidth(),
      primaryVideo.getDisplayHeight(),
      primaryVideo.getCodedWidth(),
      primaryVideo.getCodedHeight(),
      primaryVideo.getRotation(),
      primaryVideo.getCodec(),
      primaryVideo.getCodecParameterString().catch(() => null),
      primaryVideo.canDecode().catch(() => false),
      primaryVideo.getAverageBitrate().catch(() => null),
      primaryVideo.computeFrameRateMetrics({ targetPacketCount: 120 }).catch(() => null),
      primaryVideo.computePacketStats(120).catch(() => null),
    ])
    throwIfAborted(context.signal)

    const durationSec =
      Number.isFinite(computedDuration) && computedDuration > 0
        ? computedDuration
        : Number.isFinite(metaDuration ?? 0) && (metaDuration ?? 0) > 0
          ? (metaDuration as number)
          : 0

    const rawFps =
      frameRateMetrics?.bestGuessFrameRate ??
      packetStats?.averagePacketRate ??
      null
    const frameRate =
      rawFps !== null && Number.isFinite(rawFps) && rawFps > 0 && rawFps <= 240
        ? Math.round(rawFps * 100) / 100
        : null

    const rawVideoBitrate =
      videoMetaBitrate ??
      (packetStats && Number.isFinite(packetStats.averageBitrate)
        ? packetStats.averageBitrate
        : null) ??
      (durationSec > 0 ? Math.round((file.size * 8) / durationSec) : null)

    let audioCodec: string | null = null
    let audioSampleRate: number | null = null
    let audioChannels: number | null = null
    let audioBitrateBps: number | null = null
    let canDecodeAudio = false

    if (primaryAudio) {
      const [aCodec, aRate, aCh, aBitrate, aDec] = await Promise.all([
        primaryAudio.getCodec().catch(() => null),
        primaryAudio.getSampleRate().catch(() => null),
        primaryAudio.getNumberOfChannels().catch(() => null),
        primaryAudio.getAverageBitrate().catch(() => null),
        primaryAudio.canDecode().catch(() => false),
      ])
      audioCodec = aCodec
      audioSampleRate = aRate
      audioChannels = aCh
      audioBitrateBps = aBitrate
      canDecodeAudio = aDec
    }

    context.onProgress?.({ percent: 100, stage: "probe" })

    return {
      fileName: file.name,
      fileSize: file.size,
      containerName: format.name,
      mimeType: mimeType || format.mimeType,
      durationSec: Math.round(durationSec * 1000) / 1000,
      width: Math.max(2, Math.round(displayWidth)),
      height: Math.max(2, Math.round(displayHeight)),
      codedWidth: Math.max(2, Math.round(codedWidth)),
      codedHeight: Math.max(2, Math.round(codedHeight)),
      rotation,
      frameRate,
      videoCodec,
      videoCodecFull,
      videoBitrateBps:
        rawVideoBitrate !== null && Number.isFinite(rawVideoBitrate) && rawVideoBitrate > 0
          ? Math.round(rawVideoBitrate)
          : null,
      hasAudio: Boolean(primaryAudio),
      audioCodec,
      audioSampleRate,
      audioChannels,
      audioBitrateBps:
        audioBitrateBps !== null && Number.isFinite(audioBitrateBps) && audioBitrateBps > 0
          ? Math.round(audioBitrateBps)
          : null,
      canDecodeVideo,
      canDecodeAudio,
    }
  } catch (cause) {
    throw normalizeVideoStudioError(cause)
  } finally {
    input.dispose()
  }
}

export async function trimVideo(
  file: File,
  metadata: VideoMetadata,
  options: TrimVideoOptions,
  context: VideoStudioTaskContext = {},
): Promise<VideoOperationResult> {
  validateVideoFile(file)
  const range = normalizeTrimRange(options.startSec, options.endSec, metadata.durationSec)
  throwIfAborted(context.signal)

  const caps = detectWebCodecsCapabilities()
  const started = performance.now()
  const input = new Input({
    formats: VIDEO_INPUT_FORMATS,
    source: new BlobSource(file),
  })

  try {
    const target = new BufferTarget()
    const { outputFormat, ext, mimeType } = createVideoOutputFormat(options.format)
    const output = new Output({ format: outputFormat, target })

    const evenW = alignToEvenDimension(metadata.width, 2, 7680)
    const evenH = alignToEvenDimension(metadata.height, 2, 7680)
    const videoCodec = caps.supported
      ? await pickEncodableVideoCodec(options.format, evenW, evenH)
      : null
    const audioCodec = caps.hasAudioEncoder
      ? await pickEncodableAudioCodec(options.format)
      : null

    const conversion = await Conversion.init({
      input,
      output,
      tracks: "primary",
      trim: { start: range.startSec, end: range.endSec },
      copy: options.reencode ? false : { mode: "preferred" },
      video: options.reencode
        ? {
            width: evenW,
            height: evenH,
            fit: "contain",
            codec: videoCodec ?? undefined,
            forceTranscode: true,
          }
        : undefined,
      audio: metadata.hasAudio
        ? options.reencode && audioCodec
          ? { codec: audioCodec, forceTranscode: true }
          : undefined
        : { discard: true },
      showWarnings: false,
    })

    throwIfAborted(context.signal)
    if (!conversion.isValid) {
      if (!caps.supported) {
        throw new VideoStudioError("webCodecsUnsupported")
      }
      const reasons = conversion.discardedTracks.map((d) => d.reason).join(", ")
      throw new VideoStudioError("codecUnsupported", reasons)
    }

    await executeConversionWithAbort(conversion, context.signal, context.onProgress)

    if (!target.buffer || target.buffer.byteLength === 0) {
      throw new VideoStudioError("processingFailed", "Empty trimmed output buffer")
    }
    if (target.buffer.byteLength > VIDEO_STUDIO_LIMITS.maxOutputBytes) {
      throw new VideoStudioError("fileTooLarge", formatOutputLimitDetail(target.buffer.byteLength))
    }

    const outName = buildOutputFileName(file.name, "trimmed", ext)
    const outFile = new File([target.buffer], outName, { type: mimeType })

    return {
      file: outFile,
      mimeType,
      originalBytes: file.size,
      outputBytes: outFile.size,
      elapsedMs: Math.max(1, Math.round(performance.now() - started)),
      width: evenW,
      height: evenH,
      durationSec: range.clipDurationSec,
      codecLabel: videoCodec?.toUpperCase() ?? metadata.videoCodec?.toUpperCase() ?? ext.toUpperCase(),
    }
  } catch (cause) {
    throw normalizeVideoStudioError(cause)
  } finally {
    input.dispose()
  }
}

export async function compressVideo(
  file: File,
  metadata: VideoMetadata,
  options: CompressVideoOptions,
  context: VideoStudioTaskContext = {},
): Promise<VideoOperationResult> {
  validateVideoFile(file)
  throwIfAborted(context.signal)

  const caps = detectWebCodecsCapabilities()
  if (!caps.supported) {
    throw new VideoStudioError("webCodecsUnsupported")
  }

  const dims = computeTargetVideoDimensions(
    metadata.width,
    metadata.height,
    options.resolutionPreset,
    options.customWidth,
  )
  const targetFps = resolveTargetFps(metadata.frameRate, options.fpsCap)
  const effectiveFps = targetFps ?? metadata.frameRate ?? 30
  const targetBitrateBps = resolveVideoBitrateBps(
    options.qualityPreset,
    dims.width,
    dims.height,
    effectiveFps,
    options.customBitrateMbps,
  )

  const started = performance.now()

  try {
    const videoCodec = await pickEncodableVideoCodec(
      options.format,
      dims.width,
      dims.height,
      targetBitrateBps,
    )
    if (!videoCodec) {
      throw new VideoStudioError("codecUnsupported", `${options.format} video encoder unavailable`)
    }
    const audioCodec =
      !options.mute && metadata.hasAudio ? await pickEncodableAudioCodec(options.format) : null

    const runWithAccel = async (
      hardwareAcceleration: "prefer-hardware" | "no-preference",
    ): Promise<{ target: BufferTarget; ext: string; mimeType: string }> => {
      const attemptInput = new Input({
        formats: VIDEO_INPUT_FORMATS,
        source: new BlobSource(file),
      })

      try {
        const target = new BufferTarget()
        const { outputFormat, ext, mimeType } = createVideoOutputFormat(options.format)
        const output = new Output({ format: outputFormat, target })

        const conversion = await Conversion.init({
          input: attemptInput,
          output,
          tracks: "primary",
          copy: false,
          video: {
            width: dims.width,
            height: dims.height,
            fit: "contain",
            frameRate: targetFps,
            codec: videoCodec,
            quality: new Quality({ bitrate: targetBitrateBps }),
            hardwareAcceleration,
            forceTranscode: true,
          },
          audio:
            options.mute || !metadata.hasAudio
              ? { discard: true }
              : audioCodec
                ? {
                    codec: audioCodec,
                    quality: new Quality({ bitrate: 128_000 }),
                  }
                : undefined,
          showWarnings: false,
        })

        throwIfAborted(context.signal)
        if (!conversion.isValid) {
          const reasons = conversion.discardedTracks.map((d) => d.reason).join(", ")
          throw new VideoStudioError("codecUnsupported", reasons)
        }

        await executeConversionWithAbort(conversion, context.signal, context.onProgress)
        return { target, ext, mimeType }
      } finally {
        attemptInput.dispose()
      }
    }

    let result: { target: BufferTarget; ext: string; mimeType: string }
    try {
      result = await runWithAccel("prefer-hardware")
    } catch (firstError) {
      if (isAbortLike(firstError)) throw firstError
      result = await runWithAccel("no-preference")
    }

    if (!result.target.buffer || result.target.buffer.byteLength === 0) {
      throw new VideoStudioError("processingFailed", "Empty compressed output buffer")
    }
    if (result.target.buffer.byteLength > VIDEO_STUDIO_LIMITS.maxOutputBytes) {
      throw new VideoStudioError(
        "fileTooLarge",
        formatOutputLimitDetail(result.target.buffer.byteLength),
      )
    }

    const outName = buildOutputFileName(file.name, "compressed", result.ext)
    const outFile = new File([result.target.buffer], outName, { type: result.mimeType })

    return {
      file: outFile,
      mimeType: result.mimeType,
      originalBytes: file.size,
      outputBytes: outFile.size,
      elapsedMs: Math.max(1, Math.round(performance.now() - started)),
      width: dims.width,
      height: dims.height,
      durationSec: metadata.durationSec,
      videoBitrateBps: targetBitrateBps,
      codecLabel: videoCodec.toUpperCase(),
    }
  } catch (cause) {
    throw normalizeVideoStudioError(cause)
  }
}

export async function processVideoAudio(
  file: File,
  metadata: VideoMetadata,
  options: AudioProcessOptions,
  context: VideoStudioTaskContext = {},
): Promise<VideoOperationResult> {
  validateVideoFile(file)
  throwIfAborted(context.signal)

  if (options.mode === "extract" && !metadata.hasAudio) {
    throw new VideoStudioError("noAudioTrack")
  }

  const caps = detectWebCodecsCapabilities()
  const started = performance.now()
  const input = new Input({
    formats: VIDEO_INPUT_FORMATS,
    source: new BlobSource(file),
  })

  try {
    const target = new BufferTarget()

    if (options.mode === "mute") {
      const { outputFormat, ext, mimeType } = createVideoOutputFormat(options.videoFormat)
      const output = new Output({ format: outputFormat, target })

      const conversion = await Conversion.init({
        input,
        output,
        tracks: "primary",
        copy: { mode: "preferred" },
        audio: { discard: true },
        showWarnings: false,
      })

      throwIfAborted(context.signal)
      if (!conversion.isValid) {
        if (!caps.supported) throw new VideoStudioError("webCodecsUnsupported")
        const reasons = conversion.discardedTracks.map((d) => d.reason).join(", ")
        throw new VideoStudioError("codecUnsupported", reasons)
      }

      await executeConversionWithAbort(conversion, context.signal, context.onProgress)

      if (!target.buffer || target.buffer.byteLength === 0) {
        throw new VideoStudioError("processingFailed", "Empty muted output buffer")
      }
      if (target.buffer.byteLength > VIDEO_STUDIO_LIMITS.maxOutputBytes) {
        throw new VideoStudioError(
          "fileTooLarge",
          formatOutputLimitDetail(target.buffer.byteLength),
        )
      }

      const outName = buildOutputFileName(file.name, "muted", ext)
      const outFile = new File([target.buffer], outName, { type: mimeType })

      return {
        file: outFile,
        mimeType,
        originalBytes: file.size,
        outputBytes: outFile.size,
        elapsedMs: Math.max(1, Math.round(performance.now() - started)),
        width: metadata.width,
        height: metadata.height,
        durationSec: metadata.durationSec,
        codecLabel: ext.toUpperCase(),
      }
    }

    // Extract audio track
    const { outputFormat, ext, mimeType } = createAudioOutputFormat(options.audioFormat)
    const output = new Output({ format: outputFormat, target })
    const audioCodec =
      options.audioFormat === "wav"
        ? ("pcm-s16" as AudioCodec)
        : caps.hasAudioEncoder
          ? await pickEncodableAudioCodec(options.audioFormat)
          : null

    const conversion = await Conversion.init({
      input,
      output,
      tracks: "primary",
      copy: options.audioFormat === "wav" ? false : { mode: "preferred" },
      video: { discard: true },
      audio:
        options.audioFormat === "wav"
          ? { codec: "pcm-s16", forceTranscode: true }
          : audioCodec
            ? { codec: audioCodec, quality: new Quality({ bitrate: 192_000 }) }
            : undefined,
      showWarnings: false,
    })

    throwIfAborted(context.signal)
    if (!conversion.isValid) {
      if (!caps.hasAudioDecoder && options.audioFormat === "wav") {
        throw new VideoStudioError("webCodecsUnsupported")
      }
      const reasons = conversion.discardedTracks.map((d) => d.reason).join(", ")
      throw new VideoStudioError("codecUnsupported", reasons)
    }

    await executeConversionWithAbort(conversion, context.signal, context.onProgress)

    if (!target.buffer || target.buffer.byteLength === 0) {
      throw new VideoStudioError("processingFailed", "Empty extracted audio buffer")
    }
    if (target.buffer.byteLength > VIDEO_STUDIO_LIMITS.maxOutputBytes) {
      throw new VideoStudioError(
        "fileTooLarge",
        formatOutputLimitDetail(target.buffer.byteLength),
      )
    }

    const outName = buildOutputFileName(file.name, "audio", ext)
    const outFile = new File([target.buffer], outName, { type: mimeType })

    return {
      file: outFile,
      mimeType,
      originalBytes: file.size,
      outputBytes: outFile.size,
      elapsedMs: Math.max(1, Math.round(performance.now() - started)),
      durationSec: metadata.durationSec,
      codecLabel: (audioCodec ?? options.audioFormat).toUpperCase(),
    }
  } catch (cause) {
    throw normalizeVideoStudioError(cause)
  } finally {
    input.dispose()
  }
}

async function encodeGifFrames(
  frames: Uint8ClampedArray[],
  width: number,
  height: number,
  delayMs: number,
  paletteMode: GifPaletteMode,
  maxColors: number,
  loopCount: number | null,
  context: VideoStudioTaskContext,
): Promise<Uint8Array<ArrayBuffer>> {
  throwIfAborted(context.signal)

  if (typeof Worker !== "undefined") {
    try {
      const worker = new Worker(
        new URL("../workers/video-gif-encode.worker.ts", import.meta.url),
        { type: "module" },
      )
      const transfer = frames.map((frame) => frame.buffer)
      const request: VideoGifEncodeWorkerRequest = {
        width,
        height,
        delayMs,
        frames,
        paletteMode,
        maxColors,
        loopCount,
      }
      const response = await runWorkerTask<VideoGifEncodeWorkerResponse>(worker, request, {
        signal: context.signal,
        transfer,
        onProgress: (pct) => {
          context.onProgress?.({
            percent: Math.min(99, 55 + Math.round(pct * 0.44)),
            stage: "encode-gif",
          })
        },
      })
      return response.bytes
    } catch (workerErr) {
      if (isAbortLike(workerErr)) throw new VideoStudioError("cancelled")
      // Fall through only when worker construction failed before transfer detached buffers
      const anyDetached = frames.some((f) => f.byteLength === 0)
      if (anyDetached) throw normalizeVideoStudioError(workerErr)
    }
  }

  const encoded = encodeAnimatedGif(
    frames.map((data) => ({ data, width, height, delayMs })),
    {
      width,
      height,
      paletteMode,
      maxColors,
      loopCount,
      maxFrames: VIDEO_STUDIO_LIMITS.maxGifFrames,
      maxTotalPixels: VIDEO_STUDIO_LIMITS.maxGifTotalPixels,
      maxOutputBytes: VIDEO_STUDIO_LIMITS.maxGifOutputBytes,
      signal: context.signal,
      onProgress: (pct) => {
        context.onProgress?.({
          percent: Math.min(99, 55 + Math.round(pct * 0.44)),
          stage: "encode-gif",
        })
      },
    },
  )
  return new Uint8Array(encoded) as Uint8Array<ArrayBuffer>
}

export async function convertVideoToGif(
  file: File,
  metadata: VideoMetadata,
  options: VideoToGifOptions,
  context: VideoStudioTaskContext = {},
): Promise<VideoOperationResult> {
  validateVideoFile(file)
  throwIfAborted(context.signal)

  const caps = detectWebCodecsCapabilities()
  if (!caps.hasVideoDecoder || !caps.hasVideoFrame) {
    throw new VideoStudioError("webCodecsUnsupported")
  }

  const plan = planGifExport({
    startSec: options.startSec,
    endSec: options.endSec,
    durationSec: metadata.durationSec,
    srcWidth: metadata.width,
    srcHeight: metadata.height,
    fps: options.fps,
    width: options.width,
    maxColors: options.maxColors,
    paletteMode: options.paletteMode,
    loopOption: options.loopOption,
    loopCount: options.loopCount,
  })

  const started = performance.now()
  const input = new Input({
    formats: VIDEO_INPUT_FORMATS,
    source: new BlobSource(file),
  })

  let canvas: HTMLCanvasElement | OffscreenCanvas | null = null

  try {
    const primaryVideo = await input.getPrimaryVideoTrack()
    throwIfAborted(context.signal)
    if (!primaryVideo) {
      throw new VideoStudioError("noVideoTrack")
    }
    const decodable = await primaryVideo.canDecode()
    if (!decodable) {
      throw new VideoStudioError("codecUnsupported", metadata.videoCodec ?? "video")
    }

    if (typeof document !== "undefined") {
      const el = document.createElement("canvas")
      el.width = plan.width
      el.height = plan.height
      canvas = el
    } else if (typeof OffscreenCanvas !== "undefined") {
      canvas = new OffscreenCanvas(plan.width, plan.height)
    }

    if (!canvas) {
      throw new VideoStudioError("canvasUnavailable")
    }

    const ctx = canvas.getContext("2d", { willReadFrequently: true }) as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null
    if (!ctx) {
      throw new VideoStudioError("canvasUnavailable")
    }

    ctx.imageSmoothingEnabled = true
    if ("imageSmoothingQuality" in ctx) {
      ctx.imageSmoothingQuality = "high"
    }

    const sink = new VideoSampleSink(primaryVideo)
    const rgbaFrames: Uint8ClampedArray[] = []
    let extractedCount = 0

    const generator = sink.samplesAtTimestamps(plan.timestamps)
    try {
      for await (const sample of generator) {
        if (context.signal?.aborted) {
          if (sample) sample.close()
          throw new VideoStudioError("cancelled")
        }
        if (!sample) continue

        const videoSample: VideoSample = sample
        try {
          ctx.clearRect(0, 0, plan.width, plan.height)
          videoSample.draw(ctx, 0, 0, plan.width, plan.height)
          const imageData = ctx.getImageData(0, 0, plan.width, plan.height)
          rgbaFrames.push(new Uint8ClampedArray(imageData.data))
        } finally {
          // Immediately close VideoSample / VideoFrame to prevent GPU VRAM exhaustion
          videoSample.close()
        }

        extractedCount += 1
        context.onProgress?.({
          percent: Math.max(1, Math.min(55, Math.round((extractedCount / plan.frameCount) * 55))),
          stage: "extract-frames",
        })
      }
    } finally {
      await generator.return?.()
    }

    throwIfAborted(context.signal)
    if (rgbaFrames.length === 0) {
      throw new VideoStudioError("processingFailed", "No video frames decoded in selected range")
    }

    // Release canvas VRAM immediately before starting GIF LZW encoding
    canvas.width = 1
    canvas.height = 1
    canvas = null

    const gifBytes = await encodeGifFrames(
      rgbaFrames,
      plan.width,
      plan.height,
      plan.delayMs,
      plan.paletteMode,
      plan.maxColors,
      plan.loopCount,
      context,
    )

    throwIfAborted(context.signal)
    context.onProgress?.({ percent: 100, stage: "encode-gif" })

    const outName = buildOutputFileName(file.name, "clip", "gif")
    const outFile = new File([gifBytes], outName, { type: "image/gif" })

    return {
      file: outFile,
      mimeType: "image/gif",
      originalBytes: file.size,
      outputBytes: outFile.size,
      elapsedMs: Math.max(1, Math.round(performance.now() - started)),
      width: plan.width,
      height: plan.height,
      durationSec: Math.round(((rgbaFrames.length * plan.delayMs) / 1000) * 100) / 100,
      frameCount: rgbaFrames.length,
      codecLabel: "GIF89a",
    }
  } catch (cause) {
    throw normalizeVideoStudioError(cause)
  } finally {
    if (canvas) {
      canvas.width = 1
      canvas.height = 1
    }
    input.dispose()
  }
}

function formatOutputLimitDetail(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB > ${Math.round(VIDEO_STUDIO_LIMITS.maxOutputBytes / (1024 * 1024))} MB`
}
