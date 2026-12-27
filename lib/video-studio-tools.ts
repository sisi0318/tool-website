import { GIF_ENCODER_LIMITS, type GifPaletteMode } from "./gif-encoder"

export const VIDEO_STUDIO_LIMITS = {
  maxInputBytes: 500 * 1024 * 1024, // 500 MB
  maxOutputBytes: 512 * 1024 * 1024, // 512 MB
  minTrimGapSec: 0.1,
  minCustomWidth: 128,
  maxCustomWidth: 3840,
  minCustomBitrateMbps: 0.2,
  maxCustomBitrateMbps: 50,
  minGifFps: 5,
  maxGifFps: 20,
  minGifWidth: 240,
  maxGifWidth: 960,
  maxGifDurationSec: 30,
  maxGifFrames: GIF_ENCODER_LIMITS.defaultMaxFrames, // 200
  maxGifTotalPixels: GIF_ENCODER_LIMITS.defaultMaxTotalPixels, // 120_000_000
  maxGifOutputBytes: GIF_ENCODER_LIMITS.defaultMaxOutputBytes, // 64 MB
} as const

export const SUPPORTED_VIDEO_EXTENSIONS = [
  ".mp4",
  ".m4v",
  ".webm",
  ".mov",
  ".mkv",
  ".ts",
  ".mts",
] as const

export const VIDEO_FILE_ACCEPT =
  "video/mp4,video/webm,video/quicktime,video/x-matroska,video/mp2t,.mp4,.m4v,.webm,.mov,.mkv,.ts,.mts"

export type VideoStudioErrorCode =
  | "emptyFile"
  | "fileTooLarge"
  | "unsupportedFormat"
  | "noVideoTrack"
  | "noAudioTrack"
  | "invalidRange"
  | "invalidOptions"
  | "webCodecsUnsupported"
  | "codecUnsupported"
  | "gifDurationExceeded"
  | "gifFrameLimit"
  | "gifPixelBudgetExceeded"
  | "gifOutputTooLarge"
  | "canvasUnavailable"
  | "cancelled"
  | "processingFailed"

export class VideoStudioError extends Error {
  constructor(
    public readonly code: VideoStudioErrorCode,
    public readonly detail = "",
  ) {
    super([code, detail].filter(Boolean).join(": "))
    this.name = "VideoStudioError"
  }
}

export type VideoStudioMode = "trim" | "compress" | "audio" | "to-gif"
export type VideoExportFormat = "mp4" | "webm"
export type ResolutionPreset = "original" | "1080p" | "720p" | "480p" | "custom"
export type QualityPreset = "high" | "balanced" | "compact" | "custom"
export type FpsCapPreset = "original" | "30" | "24" | "15"
export type AudioOperationMode = "mute" | "extract"
export type AudioExtractFormat = "m4a" | "webm" | "wav"
export type GifLoopOption = "infinite" | "once" | "custom"

export interface WebCodecsCapabilities {
  supported: boolean
  hasVideoDecoder: boolean
  hasVideoEncoder: boolean
  hasAudioDecoder: boolean
  hasAudioEncoder: boolean
  hasVideoFrame: boolean
  hasAudioData: boolean
  missingApis: string[]
}

export interface VideoMetadata {
  fileName: string
  fileSize: number
  containerName: string
  mimeType: string
  durationSec: number
  width: number
  height: number
  codedWidth: number
  codedHeight: number
  rotation: number
  frameRate: number | null
  videoCodec: string | null
  videoCodecFull: string | null
  videoBitrateBps: number | null
  hasAudio: boolean
  audioCodec: string | null
  audioSampleRate: number | null
  audioChannels: number | null
  audioBitrateBps: number | null
  canDecodeVideo: boolean
  canDecodeAudio: boolean
}

export interface TrimRange {
  startSec: number
  endSec: number
  clipDurationSec: number
}

export interface TargetVideoDimensions {
  width: number
  height: number
  scaled: boolean
}

export interface GifExportPlanInput {
  startSec: number
  endSec: number
  durationSec: number
  srcWidth: number
  srcHeight: number
  fps: number
  width: number
  maxColors: number
  paletteMode: GifPaletteMode
  loopOption: GifLoopOption
  loopCount: number
}

export interface GifExportPlan {
  startSec: number
  endSec: number
  clipDurationSec: number
  fps: number
  width: number
  height: number
  frameCount: number
  delayMs: number
  timestamps: number[]
  totalPixels: number
  estimatedRgbaBytes: number
  maxColors: number
  paletteMode: GifPaletteMode
  loopCount: number | null
}

export interface CompressionMetrics {
  originalBytes: number
  outputBytes: number
  deltaBytes: number
  ratioPercent: number
  savedPercent: number
  isSmaller: boolean
}

export function resolveVideoStudioFeature(feature?: string | null): VideoStudioMode {
  const normalized = (feature ?? "").trim().toLowerCase()
  if (normalized === "compress" || normalized === "resize" || normalized === "transcode") {
    return "compress"
  }
  if (normalized === "audio" || normalized === "mute" || normalized === "extract") {
    return "audio"
  }
  if (normalized === "to-gif" || normalized === "gif" || normalized === "togif") {
    return "to-gif"
  }
  return "trim"
}

export function detectWebCodecsCapabilities(
  env: Partial<Record<string, unknown>> = globalThis as unknown as Partial<Record<string, unknown>>,
): WebCodecsCapabilities {
  const hasVideoDecoder = typeof env.VideoDecoder === "function"
  const hasVideoEncoder = typeof env.VideoEncoder === "function"
  const hasAudioDecoder = typeof env.AudioDecoder === "function"
  const hasAudioEncoder = typeof env.AudioEncoder === "function"
  const hasVideoFrame = typeof env.VideoFrame === "function"
  const hasAudioData = typeof env.AudioData === "function"

  const missingApis: string[] = []
  if (!hasVideoDecoder) missingApis.push("VideoDecoder")
  if (!hasVideoEncoder) missingApis.push("VideoEncoder")
  if (!hasVideoFrame) missingApis.push("VideoFrame")
  if (!hasAudioDecoder) missingApis.push("AudioDecoder")
  if (!hasAudioEncoder) missingApis.push("AudioEncoder")
  if (!hasAudioData) missingApis.push("AudioData")

  return {
    supported: hasVideoDecoder && hasVideoEncoder && hasVideoFrame,
    hasVideoDecoder,
    hasVideoEncoder,
    hasAudioDecoder,
    hasAudioEncoder,
    hasVideoFrame,
    hasAudioData,
    missingApis,
  }
}

export function extractFileExtension(fileName: string): string {
  const trimmed = fileName.trim().toLowerCase()
  const dot = trimmed.lastIndexOf(".")
  if (dot < 0 || dot === trimmed.length - 1) return ""
  return trimmed.slice(dot)
}

export function isSafeVideoMime(mime: string): boolean {
  const normalized = mime.trim().toLowerCase()
  return (
    normalized.startsWith("video/") &&
    !normalized.includes("svg") &&
    !normalized.includes("html") &&
    !normalized.includes("text") &&
    !normalized.includes("javascript") &&
    !normalized.includes("xml")
  )
}

export function inferExtensionFromVideoMime(mime: string): string {
  const baseMime = mime.trim().toLowerCase().split(";")[0]?.trim() ?? ""
  switch (baseMime) {
    case "video/webm":
      return "webm"
    case "video/quicktime":
      return "mov"
    case "video/x-matroska":
      return "mkv"
    case "video/mp2t":
      return "ts"
    case "video/mp4":
    default:
      return "mp4"
  }
}

export function validateVideoFile(
  file: Pick<File, "name" | "size" | "type">,
): { extension: string; mime: string } {
  if (!file || !Number.isFinite(file.size) || file.size <= 0) {
    throw new VideoStudioError("emptyFile")
  }
  if (file.size > VIDEO_STUDIO_LIMITS.maxInputBytes) {
    throw new VideoStudioError(
      "fileTooLarge",
      `${formatFileSize(file.size)} > ${formatFileSize(VIDEO_STUDIO_LIMITS.maxInputBytes)}`,
    )
  }

  const ext = extractFileExtension(file.name)
  const mime = (file.type || "").trim().toLowerCase()

  const allowedExt = (SUPPORTED_VIDEO_EXTENSIONS as readonly string[]).includes(ext)
  const allowedMime = isSafeVideoMime(mime)

  if (mime && mime !== "application/octet-stream") {
    if (!allowedMime) {
      throw new VideoStudioError("unsupportedFormat", mime)
    }
  } else if (!allowedExt) {
    throw new VideoStudioError("unsupportedFormat", mime || ext || file.name)
  }

  return { extension: ext, mime }
}

/**
 * Parses timestamps in `SS`, `SS.mmm`, `MM:SS`, `MM:SS.mmm`, `HH:MM:SS`, `HH:MM:SS.mmm`.
 * Returns null for malformed, negative, or out-of-range sexagesimal inputs.
 */
export function parseTimestampInput(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const parts = trimmed.split(":")
  if (parts.length > 3) return null

  if (parts.length === 1) {
    if (!/^\d+(?:\.\d+)?$/.test(parts[0])) return null
    const seconds = Number(parts[0])
    return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) / 1000 : null
  }

  if (parts.length === 2) {
    const [minStr, secStr] = parts
    if (!/^\d+$/.test(minStr) || !/^\d{1,2}(?:\.\d+)?$/.test(secStr)) return null
    const minutes = Number(minStr)
    const seconds = Number(secStr)
    if (!Number.isFinite(minutes) || !Number.isFinite(seconds) || seconds >= 60) return null
    return Math.round((minutes * 60 + seconds) * 1000) / 1000
  }

  const [hourStr, minStr, secStr] = parts
  if (!/^\d+$/.test(hourStr) || !/^\d{1,2}$/.test(minStr) || !/^\d{1,2}(?:\.\d+)?$/.test(secStr)) {
    return null
  }
  const hours = Number(hourStr)
  const minutes = Number(minStr)
  const seconds = Number(secStr)
  if (
    !Number.isFinite(hours) ||
    !Number.isFinite(minutes) ||
    !Number.isFinite(seconds) ||
    minutes >= 60 ||
    seconds >= 60
  ) {
    return null
  }
  return Math.round((hours * 3600 + minutes * 60 + seconds) * 1000) / 1000
}

export function formatTimestamp(seconds: number, includeDecimals = true): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  const totalCentis = Math.round(safe * 100)
  const totalSeconds = Math.floor(totalCentis / 100)
  const centis = totalCentis % 100
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const secs = totalSeconds % 60

  const mm = String(minutes).padStart(2, "0")
  const ss = String(secs).padStart(2, "0")
  const frac = includeDecimals ? `.${String(centis).padStart(2, "0")}` : ""

  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${mm}:${ss}${frac}`
  }
  return `${mm}:${ss}${frac}`
}

export function normalizeTrimRange(
  startSec: number,
  endSec: number,
  durationSec: number,
): TrimRange {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new VideoStudioError("invalidRange", "Video duration must be positive")
  }
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec)) {
    throw new VideoStudioError("invalidRange", "Trim timestamps must be finite")
  }

  const clampedStart = Math.max(0, Math.min(durationSec, Math.round(startSec * 1000) / 1000))
  const clampedEnd = Math.max(0, Math.min(durationSec, Math.round(endSec * 1000) / 1000))
  const clipDurationSec = Math.round((clampedEnd - clampedStart) * 1000) / 1000

  if (clampedEnd <= clampedStart || clipDurationSec < VIDEO_STUDIO_LIMITS.minTrimGapSec) {
    throw new VideoStudioError(
      "invalidRange",
      `Clip duration (${clipDurationSec}s) must be at least ${VIDEO_STUDIO_LIMITS.minTrimGapSec}s`,
    )
  }

  return {
    startSec: clampedStart,
    endSec: clampedEnd,
    clipDurationSec,
  }
}

/**
 * Aligns a pixel dimension to a positive even integer (multiple of 2) to prevent
 * H.264 / HEVC / VP9 4:2:0 subsampling encoder failures on odd pixel widths or heights.
 */
export function alignToEvenDimension(
  value: number,
  min: number = 2,
  max: number = VIDEO_STUDIO_LIMITS.maxCustomWidth,
): number {
  const safeMin = Math.max(2, Math.ceil(min / 2) * 2)
  const safeMax = Math.max(safeMin, Math.floor(max / 2) * 2)
  if (!Number.isFinite(value) || value <= safeMin) return safeMin
  const clamped = Math.min(safeMax, Math.max(safeMin, value))
  const even = Math.round(clamped / 2) * 2
  return Math.min(safeMax, Math.max(safeMin, even))
}

const PRESET_MAX_HEIGHT: Record<Exclude<ResolutionPreset, "original" | "custom">, number> = {
  "1080p": 1080,
  "720p": 720,
  "480p": 480,
}

export function computeTargetVideoDimensions(
  srcWidth: number,
  srcHeight: number,
  preset: ResolutionPreset,
  customWidth?: number,
): TargetVideoDimensions {
  if (!Number.isFinite(srcWidth) || !Number.isFinite(srcHeight) || srcWidth < 2 || srcHeight < 2) {
    throw new VideoStudioError("invalidOptions", "Source dimensions must be >= 2px")
  }

  const alignedSrcW = alignToEvenDimension(srcWidth, 2, 7680)
  const alignedSrcH = alignToEvenDimension(srcHeight, 2, 7680)

  if (preset === "original") {
    return {
      width: alignedSrcW,
      height: alignedSrcH,
      scaled: alignedSrcW !== Math.round(srcWidth) || alignedSrcH !== Math.round(srcHeight),
    }
  }

  if (preset === "custom") {
    if (
      customWidth === undefined ||
      !Number.isFinite(customWidth) ||
      customWidth < VIDEO_STUDIO_LIMITS.minCustomWidth ||
      customWidth > VIDEO_STUDIO_LIMITS.maxCustomWidth
    ) {
      throw new VideoStudioError(
        "invalidOptions",
        `Custom width must be between ${VIDEO_STUDIO_LIMITS.minCustomWidth} and ${VIDEO_STUDIO_LIMITS.maxCustomWidth}`,
      )
    }
    const targetW = alignToEvenDimension(
      customWidth,
      VIDEO_STUDIO_LIMITS.minCustomWidth,
      VIDEO_STUDIO_LIMITS.maxCustomWidth,
    )
    const rawH = (srcHeight * targetW) / srcWidth
    const targetH = alignToEvenDimension(rawH, 2, 7680)
    return {
      width: targetW,
      height: targetH,
      scaled: targetW !== Math.round(srcWidth) || targetH !== Math.round(srcHeight),
    }
  }

  const maxShortEdge = PRESET_MAX_HEIGHT[preset]
  const shortEdge = Math.min(srcWidth, srcHeight)
  if (shortEdge <= maxShortEdge) {
    return {
      width: alignedSrcW,
      height: alignedSrcH,
      scaled: alignedSrcW !== Math.round(srcWidth) || alignedSrcH !== Math.round(srcHeight),
    }
  }

  const scale = maxShortEdge / shortEdge
  const targetW = alignToEvenDimension(srcWidth * scale, 2, 7680)
  const targetH = alignToEvenDimension(srcHeight * scale, 2, 7680)
  return {
    width: targetW,
    height: targetH,
    scaled: true,
  }
}

export function resolveVideoBitrateBps(
  preset: QualityPreset,
  width: number,
  height: number,
  fps: number,
  customMbps?: number,
): number {
  if (preset === "custom") {
    if (
      customMbps === undefined ||
      !Number.isFinite(customMbps) ||
      customMbps < VIDEO_STUDIO_LIMITS.minCustomBitrateMbps ||
      customMbps > VIDEO_STUDIO_LIMITS.maxCustomBitrateMbps
    ) {
      throw new VideoStudioError(
        "invalidOptions",
        `Custom bitrate must be between ${VIDEO_STUDIO_LIMITS.minCustomBitrateMbps} and ${VIDEO_STUDIO_LIMITS.maxCustomBitrateMbps} Mbps`,
      )
    }
    return Math.round(customMbps * 1_000_000)
  }

  const safeW = Math.max(2, width)
  const safeH = Math.max(2, height)
  const safeFps = Number.isFinite(fps) && fps > 0 ? Math.min(60, Math.max(10, fps)) : 30
  const pixelsPerSec = safeW * safeH * safeFps

  // Bits per pixel factors calibrated for modern H.264 / VP9 screen & camera content
  const bppFactor =
    preset === "high" ? 0.14 : preset === "balanced" ? 0.08 : 0.042

  const rawBps = pixelsPerSec * bppFactor
  const minBps = preset === "compact" ? 300_000 : preset === "balanced" ? 600_000 : 1_200_000
  const maxBps = preset === "compact" ? 4_000_000 : preset === "balanced" ? 10_000_000 : 24_000_000
  return Math.round(Math.min(maxBps, Math.max(minBps, rawBps)))
}

export function resolveTargetFps(
  sourceFps: number | null,
  preset: FpsCapPreset,
): number | undefined {
  if (preset === "original") return undefined
  const cap = Number(preset)
  if (!Number.isFinite(cap) || cap <= 0) return undefined
  if (sourceFps !== null && Number.isFinite(sourceFps) && sourceFps > 0 && sourceFps <= cap + 0.5) {
    return undefined
  }
  return cap
}

export function resolveGifLoopCount(option: GifLoopOption, customCount: number): number | null {
  if (option === "infinite") return 0
  if (option === "once") return null
  if (!Number.isInteger(customCount) || customCount < 1 || customCount > 65535) {
    throw new VideoStudioError("invalidOptions", "GIF loop count must be an integer between 1 and 65535")
  }
  return customCount
}

export function planGifExport(input: GifExportPlanInput): GifExportPlan {
  const { startSec, endSec, clipDurationSec } = normalizeTrimRange(
    input.startSec,
    input.endSec,
    input.durationSec,
  )

  if (clipDurationSec > VIDEO_STUDIO_LIMITS.maxGifDurationSec + 0.001) {
    throw new VideoStudioError(
      "gifDurationExceeded",
      `${clipDurationSec.toFixed(1)}s > ${VIDEO_STUDIO_LIMITS.maxGifDurationSec}s`,
    )
  }

  if (
    !Number.isFinite(input.fps) ||
    input.fps < VIDEO_STUDIO_LIMITS.minGifFps ||
    input.fps > VIDEO_STUDIO_LIMITS.maxGifFps
  ) {
    throw new VideoStudioError(
      "invalidOptions",
      `GIF FPS must be between ${VIDEO_STUDIO_LIMITS.minGifFps} and ${VIDEO_STUDIO_LIMITS.maxGifFps}`,
    )
  }

  if (
    !Number.isFinite(input.width) ||
    input.width < VIDEO_STUDIO_LIMITS.minGifWidth ||
    input.width > VIDEO_STUDIO_LIMITS.maxGifWidth
  ) {
    throw new VideoStudioError(
      "invalidOptions",
      `GIF width must be between ${VIDEO_STUDIO_LIMITS.minGifWidth} and ${VIDEO_STUDIO_LIMITS.maxGifWidth}`,
    )
  }

  if (
    !Number.isInteger(input.maxColors) ||
    input.maxColors < 2 ||
    input.maxColors > 256
  ) {
    throw new VideoStudioError("invalidOptions", "GIF color count must be between 2 and 256")
  }

  if (
    !Number.isFinite(input.srcWidth) ||
    !Number.isFinite(input.srcHeight) ||
    input.srcWidth < 2 ||
    input.srcHeight < 2
  ) {
    throw new VideoStudioError("invalidOptions", "Invalid source video dimensions")
  }

  const loopCount = resolveGifLoopCount(input.loopOption, input.loopCount)
  const fps = Math.round(input.fps)
  const width = alignToEvenDimension(
    input.width,
    VIDEO_STUDIO_LIMITS.minGifWidth,
    VIDEO_STUDIO_LIMITS.maxGifWidth,
  )
  const height = alignToEvenDimension((input.srcHeight * width) / input.srcWidth, 2, 1920)

  const frameCount = Math.max(1, Math.round(clipDurationSec * fps))
  if (frameCount > VIDEO_STUDIO_LIMITS.maxGifFrames) {
    throw new VideoStudioError(
      "gifFrameLimit",
      `${frameCount} > ${VIDEO_STUDIO_LIMITS.maxGifFrames}`,
    )
  }

  const totalPixels = frameCount * width * height
  if (!Number.isSafeInteger(totalPixels) || totalPixels > VIDEO_STUDIO_LIMITS.maxGifTotalPixels) {
    throw new VideoStudioError(
      "gifPixelBudgetExceeded",
      `${totalPixels} > ${VIDEO_STUDIO_LIMITS.maxGifTotalPixels}`,
    )
  }

  const stepSec = 1 / fps
  const timestamps: number[] = []
  for (let i = 0; i < frameCount; i += 1) {
    const t = Math.min(endSec, Math.round((startSec + i * stepSec) * 1000) / 1000)
    timestamps.push(t)
  }

  const delayMs = Math.max(20, Math.round(1000 / fps / 10) * 10)

  return {
    startSec,
    endSec,
    clipDurationSec,
    fps,
    width,
    height,
    frameCount,
    delayMs,
    timestamps,
    totalPixels,
    estimatedRgbaBytes: totalPixels * 4,
    maxColors: input.maxColors,
    paletteMode: input.paletteMode,
    loopCount,
  }
}

export function computeCompressionMetrics(
  originalBytes: number,
  outputBytes: number,
): CompressionMetrics {
  const safeOrig = Math.max(0, Number.isFinite(originalBytes) ? originalBytes : 0)
  const safeOut = Math.max(0, Number.isFinite(outputBytes) ? outputBytes : 0)
  const deltaBytes = safeOut - safeOrig
  if (safeOrig <= 0) {
    return {
      originalBytes: safeOrig,
      outputBytes: safeOut,
      deltaBytes,
      ratioPercent: 100,
      savedPercent: 0,
      isSmaller: false,
    }
  }
  const ratioPercent = Math.round((safeOut / safeOrig) * 1000) / 10
  const savedPercent = Math.round(((safeOrig - safeOut) / safeOrig) * 1000) / 10
  return {
    originalBytes: safeOrig,
    outputBytes: safeOut,
    deltaBytes,
    ratioPercent,
    savedPercent,
    isSmaller: safeOut < safeOrig,
  }
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B"
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function formatBitrate(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps) || bps <= 0) return "—"
  if (bps < 1_000) return `${Math.round(bps)} bps`
  if (bps < 1_000_000) return `${Math.round(bps / 1_000)} kbps`
  return `${(bps / 1_000_000).toFixed(2)} Mbps`
}

export function sanitizeVideoStem(fileName: string, fallback = "video"): string {
  const withoutExt = fileName.replace(/\.[^./\\]+$/, "").trim()
  const cleaned = withoutExt
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
  return (cleaned || fallback).slice(0, 64)
}

export function buildOutputFileName(
  sourceName: string,
  suffix: string,
  ext: string,
): string {
  const stem = sanitizeVideoStem(sourceName, "video")
  const cleanSuffix = suffix.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "")
  const cleanExt = ext.replace(/^\.+/, "").toLowerCase() || "mp4"
  return cleanSuffix ? `${stem}-${cleanSuffix}.${cleanExt}` : `${stem}.${cleanExt}`
}
