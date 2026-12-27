export const AUDIO_STUDIO_LIMITS = {
  maxInputBytes: 256 * 1024 * 1024, // 256 MB
  maxOutputBytes: 256 * 1024 * 1024, // 256 MB
  maxDecodedDurationSec: 30 * 60, // 30 minutes
  maxDecodedSamplesTotal: 120_000_000, // ~22 min stereo @ 44.1 kHz (~480 MB float32 upper bound)
  minTrimGapSec: 0.05,
  minFadeSec: 0,
  maxFadeSec: 10,
  minGainDb: -12,
  maxGainDb: 12,
  minTargetPeakDbfs: -12,
  maxTargetPeakDbfs: -0.1,
  defaultFftSize: 2048 as const,
  maxSpectrogramFrames: 1024,
  minDynamicRangeDb: 60,
  maxDynamicRangeDb: 120,
  defaultDynamicRangeDb: 96,
} as const

export const SUPPORTED_AUDIO_EXTENSIONS = [
  ".mp3",
  ".wav",
  ".flac",
  ".ogg",
  ".opus",
  ".m4a",
  ".aac",
  ".webm",
  ".oga",
  ".aiff",
  ".aif",
] as const

export const AUDIO_FILE_ACCEPT =
  "audio/*,.mp3,.wav,.flac,.ogg,.opus,.m4a,.aac,.webm,.oga,.aiff,.aif"

export type AudioStudioErrorCode =
  | "emptyFile"
  | "fileTooLarge"
  | "unsupportedFormat"
  | "decodeFailed"
  | "audioTooLong"
  | "outputTooLarge"
  | "invalidRange"
  | "invalidOptions"
  | "encoderUnavailable"
  | "canvasUnavailable"
  | "cancelled"
  | "processingFailed"

export class AudioStudioError extends Error {
  constructor(
    public readonly code: AudioStudioErrorCode,
    public readonly detail = "",
  ) {
    super([code, detail].filter(Boolean).join(": "))
    this.name = "AudioStudioError"
  }
}

export type AudioStudioMode = "trim-edit" | "convert" | "spectrogram"
export type AudioExportFormat = "wav-16" | "wav-24" | "m4a" | "webm" | "flac"
export type SampleRateOption = "original" | 48000 | 44100 | 22050
export type ChannelModeOption = "original" | "stereo" | "mono"
export type FftSizeOption = 1024 | 2048 | 4096
export type SpectrogramColormap = "magma" | "viridis" | "grayscale"

export type LosslessVerdict =
  | "likely-lossless"
  | "suspect-320k"
  | "suspect-192-256k"
  | "suspect-128k"
  | "low-sample-rate"
  | "inconclusive"

export interface AudioEncoderCapabilities {
  wav16: boolean
  wav24: boolean
  m4a: boolean
  webm: boolean
  flac: boolean
  hasWebCodecsAudioEncoder: boolean
}

export interface AudioTrimRange {
  startSec: number
  endSec: number
  clipDurationSec: number
}

export interface AudioAcousticMetrics {
  durationSec: number
  sampleRate: number
  nyquistHz: number
  numberOfChannels: number
  totalFrames: number
  estimatedBitrateBps: number | null
  peakLinear: number
  peakDbfs: number
  rmsLinear: number
  rmsDbfs: number
  crestFactorDb: number
  dcOffset: number
  clippedSamples: number
  clippedPercent: number
}

export interface AudioDspOptions {
  startSec?: number
  endSec?: number
  fadeInSec?: number
  fadeOutSec?: number
  normalizePeak?: boolean
  targetPeakDbfs?: number
  gainDb?: number
  mixToMono?: boolean
}

export interface ProcessedAudioChannels {
  channels: Float32Array[]
  sampleRate: number
  durationSec: number
  appliedGainDb: number
  metrics: AudioAcousticMetrics
}

export interface SpectrogramData {
  sampleRate: number
  nyquistHz: number
  durationSec: number
  fftSize: FftSizeOption
  hopSize: number
  frameCount: number
  numBins: number
  /** Row-major [frameIndex * numBins + binIndex] magnitude in dBFS */
  magnitudesDb: Float32Array
  /** Per-bin mean dBFS across frames */
  meanDbByBin: Float32Array
  /** Per-bin 95th percentile dBFS across frames (robust against silence) */
  p95DbByBin: Float32Array
}

export interface LosslessAuthenticityReport {
  verdict: LosslessVerdict
  confidence: "high" | "medium" | "low"
  estimatedCutoffHz: number | null
  nyquistHz: number
  midBandDb: number
  highBand16to20Db: number
  ultraBand20PlusDb: number
  cliffDropDb: number
}

export interface SizeComparisonMetrics {
  originalBytes: number
  outputBytes: number
  deltaBytes: number
  ratioPercent: number
  savedPercent: number
  isSmaller: boolean
}

export function resolveAudioStudioFeature(feature?: string | null): AudioStudioMode {
  const normalized = (feature ?? "").trim().toLowerCase()
  if (
    normalized === "convert" ||
    normalized === "transcode" ||
    normalized === "inspect" ||
    normalized === "health"
  ) {
    return "convert"
  }
  if (
    normalized === "spectrogram" ||
    normalized === "fft" ||
    normalized === "spectrum" ||
    normalized === "lossless" ||
    normalized === "authentic"
  ) {
    return "spectrogram"
  }
  return "trim-edit"
}

export function extractFileExtension(fileName: string): string {
  const trimmed = fileName.trim().toLowerCase()
  const dot = trimmed.lastIndexOf(".")
  if (dot < 0 || dot === trimmed.length - 1) return ""
  return trimmed.slice(dot)
}

export function isSafeAudioMime(mime: string): boolean {
  const normalized = mime.trim().toLowerCase()
  return (
    normalized.startsWith("audio/") &&
    !normalized.includes("svg") &&
    !normalized.includes("html") &&
    !normalized.includes("text") &&
    !normalized.includes("javascript") &&
    !normalized.includes("xml")
  )
}

export function inferExtensionFromAudioMime(mime: string): string {
  const baseMime = mime.trim().toLowerCase().split(";")[0]?.trim() ?? ""
  switch (baseMime) {
    case "audio/wav":
    case "audio/wave":
    case "audio/x-wav":
    case "audio/vnd.wave":
      return "wav"
    case "audio/mpeg":
    case "audio/mp3":
      return "mp3"
    case "audio/flac":
    case "audio/x-flac":
      return "flac"
    case "audio/ogg":
    case "audio/opus":
    case "audio/vorbis":
      return "ogg"
    case "audio/webm":
      return "webm"
    case "audio/mp4":
    case "audio/x-m4a":
    case "audio/m4a":
      return "m4a"
    case "audio/aac":
    case "audio/x-aac":
    case "audio/aacp":
      return "aac"
    case "audio/aiff":
    case "audio/x-aiff":
      return "aiff"
    default: {
      if (isSafeAudioMime(baseMime)) {
        const sub = baseMime.slice("audio/".length).replace(/^x-/, "").replace(/[^a-z0-9]/g, "")
        if (sub.length >= 2 && sub.length <= 8) return sub
      }
      return "bin"
    }
  }
}

export function validateAudioFile(
  file: Pick<File, "name" | "size" | "type">,
): { extension: string; mime: string } {
  if (!file || !Number.isFinite(file.size) || file.size <= 0) {
    throw new AudioStudioError("emptyFile")
  }
  if (file.size > AUDIO_STUDIO_LIMITS.maxInputBytes) {
    throw new AudioStudioError(
      "fileTooLarge",
      `${formatFileSize(file.size)} > ${formatFileSize(AUDIO_STUDIO_LIMITS.maxInputBytes)}`,
    )
  }

  const ext = extractFileExtension(file.name)
  const mime = (file.type || "").trim().toLowerCase()
  const allowedExt = (SUPPORTED_AUDIO_EXTENSIONS as readonly string[]).includes(ext)
  const allowedMime = isSafeAudioMime(mime)

  if (mime && mime !== "application/octet-stream") {
    if (!allowedMime) {
      throw new AudioStudioError("unsupportedFormat", mime)
    }
  } else if (!allowedExt) {
    throw new AudioStudioError("unsupportedFormat", mime || ext || file.name)
  }

  return { extension: ext, mime }
}

export function validateDecodedAudioBudget(
  sampleRate: number,
  numberOfChannels: number,
  lengthFrames: number,
): void {
  if (
    !Number.isFinite(sampleRate) ||
    sampleRate <= 0 ||
    !Number.isInteger(numberOfChannels) ||
    numberOfChannels < 1 ||
    !Number.isFinite(lengthFrames) ||
    lengthFrames < 1
  ) {
    throw new AudioStudioError("decodeFailed", "Invalid decoded audio dimensions")
  }
  const durationSec = lengthFrames / sampleRate
  if (durationSec > AUDIO_STUDIO_LIMITS.maxDecodedDurationSec) {
    throw new AudioStudioError(
      "audioTooLong",
      `${Math.round(durationSec)}s > ${AUDIO_STUDIO_LIMITS.maxDecodedDurationSec}s`,
    )
  }
  const totalSamples = lengthFrames * numberOfChannels
  if (!Number.isSafeInteger(totalSamples) || totalSamples > AUDIO_STUDIO_LIMITS.maxDecodedSamplesTotal) {
    throw new AudioStudioError(
      "audioTooLong",
      `${totalSamples} samples > ${AUDIO_STUDIO_LIMITS.maxDecodedSamplesTotal}`,
    )
  }
}

export function estimateWavOutputBytes(
  lengthFrames: number,
  numberOfChannels: number,
  bitDepth: 16 | 24,
): number {
  const bytesPerSample = bitDepth / 8
  return 44 + Math.max(0, Math.floor(lengthFrames)) * Math.max(1, numberOfChannels) * bytesPerSample
}

export function assertOutputWithinBudget(byteLength: number): void {
  if (!Number.isFinite(byteLength) || byteLength <= 0) {
    throw new AudioStudioError("processingFailed", "Empty encoded audio output")
  }
  if (byteLength > AUDIO_STUDIO_LIMITS.maxOutputBytes) {
    throw new AudioStudioError(
      "outputTooLarge",
      `${formatFileSize(byteLength)} > ${formatFileSize(AUDIO_STUDIO_LIMITS.maxOutputBytes)}`,
    )
  }
}

export function parseAudioTimestamp(raw: string): number | null {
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

export function formatAudioTimestamp(seconds: number, decimals = 2): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  const clampedDecimals = Math.max(0, Math.min(3, Math.round(decimals)))
  const scale = 10 ** clampedDecimals
  const totalTicks = Math.round(safe * scale)
  const totalSeconds = Math.floor(totalTicks / scale)
  const fracTicks = totalTicks % scale
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const secs = totalSeconds % 60

  const mm = String(minutes).padStart(2, "0")
  const ss = String(secs).padStart(2, "0")
  const frac = clampedDecimals > 0 ? `.${String(fracTicks).padStart(clampedDecimals, "0")}` : ""

  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${mm}:${ss}${frac}`
  }
  return `${mm}:${ss}${frac}`
}

export function normalizeAudioTrimRange(
  startSec: number,
  endSec: number,
  durationSec: number,
): AudioTrimRange {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new AudioStudioError("invalidRange", "Audio duration must be positive")
  }
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec)) {
    throw new AudioStudioError("invalidRange", "Trim timestamps must be finite")
  }

  const clampedStart = Math.max(0, Math.min(durationSec, Math.round(startSec * 1000) / 1000))
  const clampedEnd = Math.max(0, Math.min(durationSec, Math.round(endSec * 1000) / 1000))
  const clipDurationSec = Math.round((clampedEnd - clampedStart) * 1000) / 1000

  if (clampedEnd <= clampedStart || clipDurationSec < AUDIO_STUDIO_LIMITS.minTrimGapSec) {
    throw new AudioStudioError(
      "invalidRange",
      `Clip duration (${clipDurationSec}s) must be at least ${AUDIO_STUDIO_LIMITS.minTrimGapSec}s`,
    )
  }

  return {
    startSec: clampedStart,
    endSec: clampedEnd,
    clipDurationSec,
  }
}

export function linearToDbfs(amplitude: number, floorDb = -120): number {
  if (!Number.isFinite(amplitude) || amplitude <= 0) return floorDb
  const db = 20 * Math.log10(amplitude)
  return Math.max(floorDb, Math.round(db * 100) / 100)
}

export function dbToLinear(db: number): number {
  if (!Number.isFinite(db)) return 1
  return 10 ** (db / 20)
}

export function mixChannelsToMono(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 0) {
    throw new AudioStudioError("decodeFailed", "No audio channels available")
  }
  const length = channels[0].length
  if (channels.length === 1) {
    return new Float32Array(channels[0])
  }
  const mono = new Float32Array(length)
  const invCh = 1 / channels.length
  for (let i = 0; i < length; i += 1) {
    let sum = 0
    for (let ch = 0; ch < channels.length; ch += 1) {
      sum += channels[ch][i] ?? 0
    }
    mono[i] = sum * invCh
  }
  return mono
}

export function analyzeAudioMetrics(
  channels: readonly Float32Array[],
  sampleRate: number,
  fileSizeBytes?: number,
): AudioAcousticMetrics {
  if (channels.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new AudioStudioError("decodeFailed", "Invalid audio data for metrics")
  }

  const numberOfChannels = channels.length
  const totalFrames = channels[0].length
  const durationSec = totalFrames / sampleRate
  let peakLinear = 0
  let sumSquares = 0
  let clippedSamples = 0
  let maxAbsDc = 0

  for (let ch = 0; ch < numberOfChannels; ch += 1) {
    const data = channels[ch]
    let channelSum = 0
    for (let i = 0; i < totalFrames; i += 1) {
      const sample = data[i] ?? 0
      const abs = Math.abs(sample)
      if (abs > peakLinear) peakLinear = abs
      if (abs >= 0.9999) clippedSamples += 1
      sumSquares += sample * sample
      channelSum += sample
    }
    const chMean = totalFrames > 0 ? channelSum / totalFrames : 0
    if (Math.abs(chMean) > Math.abs(maxAbsDc)) {
      maxAbsDc = chMean
    }
  }

  const totalSamples = totalFrames * numberOfChannels
  const rmsLinear = totalSamples > 0 ? Math.sqrt(sumSquares / totalSamples) : 0
  const peakDbfs = linearToDbfs(peakLinear)
  const rmsDbfs = linearToDbfs(rmsLinear)
  const crestFactorDb =
    peakLinear > 0 && rmsLinear > 0
      ? Math.round((peakDbfs - rmsDbfs) * 100) / 100
      : 0
  const clippedPercent =
    totalSamples > 0 ? Math.round((clippedSamples / totalSamples) * 10000) / 100 : 0
  const estimatedBitrateBps =
    fileSizeBytes !== undefined && Number.isFinite(fileSizeBytes) && fileSizeBytes > 0 && durationSec > 0
      ? Math.round((fileSizeBytes * 8) / durationSec)
      : null

  return {
    durationSec: Math.round(durationSec * 1000) / 1000,
    sampleRate: Math.round(sampleRate),
    nyquistHz: Math.round(sampleRate / 2),
    numberOfChannels,
    totalFrames,
    estimatedBitrateBps,
    peakLinear: Math.round(peakLinear * 100000) / 100000,
    peakDbfs,
    rmsLinear: Math.round(rmsLinear * 100000) / 100000,
    rmsDbfs,
    crestFactorDb,
    dcOffset: Math.round(maxAbsDc * 100000) / 100000,
    clippedSamples,
    clippedPercent,
  }
}

export function processAudioChannels(
  sourceChannels: readonly Float32Array[],
  sampleRate: number,
  options: AudioDspOptions = {},
): ProcessedAudioChannels {
  if (sourceChannels.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new AudioStudioError("decodeFailed", "Invalid source audio channels")
  }

  const totalFrames = sourceChannels[0].length
  const totalDurationSec = totalFrames / sampleRate

  let startFrame = 0
  let endFrame = totalFrames

  if (options.startSec !== undefined || options.endSec !== undefined) {
    const range = normalizeAudioTrimRange(
      options.startSec ?? 0,
      options.endSec ?? totalDurationSec,
      totalDurationSec,
    )
    startFrame = Math.max(0, Math.min(totalFrames - 1, Math.floor(range.startSec * sampleRate)))
    endFrame = Math.max(startFrame + 1, Math.min(totalFrames, Math.round(range.endSec * sampleRate)))
  }

  const fadeInSec = options.fadeInSec ?? 0
  const fadeOutSec = options.fadeOutSec ?? 0
  const gainDb = options.gainDb ?? 0
  const targetPeakDbfs = options.targetPeakDbfs ?? -1

  if (
    !Number.isFinite(fadeInSec) ||
    fadeInSec < AUDIO_STUDIO_LIMITS.minFadeSec ||
    fadeInSec > AUDIO_STUDIO_LIMITS.maxFadeSec
  ) {
    throw new AudioStudioError("invalidOptions", `Fade in must be 0..${AUDIO_STUDIO_LIMITS.maxFadeSec}s`)
  }
  if (
    !Number.isFinite(fadeOutSec) ||
    fadeOutSec < AUDIO_STUDIO_LIMITS.minFadeSec ||
    fadeOutSec > AUDIO_STUDIO_LIMITS.maxFadeSec
  ) {
    throw new AudioStudioError("invalidOptions", `Fade out must be 0..${AUDIO_STUDIO_LIMITS.maxFadeSec}s`)
  }
  if (
    !Number.isFinite(gainDb) ||
    gainDb < AUDIO_STUDIO_LIMITS.minGainDb ||
    gainDb > AUDIO_STUDIO_LIMITS.maxGainDb
  ) {
    throw new AudioStudioError(
      "invalidOptions",
      `Gain must be ${AUDIO_STUDIO_LIMITS.minGainDb}..${AUDIO_STUDIO_LIMITS.maxGainDb} dB`,
    )
  }
  if (
    !Number.isFinite(targetPeakDbfs) ||
    targetPeakDbfs < AUDIO_STUDIO_LIMITS.minTargetPeakDbfs ||
    targetPeakDbfs > AUDIO_STUDIO_LIMITS.maxTargetPeakDbfs
  ) {
    throw new AudioStudioError(
      "invalidOptions",
      `Target peak must be ${AUDIO_STUDIO_LIMITS.minTargetPeakDbfs}..${AUDIO_STUDIO_LIMITS.maxTargetPeakDbfs} dBFS`,
    )
  }

  const outFrames = endFrame - startFrame
  let working: Float32Array[]

  if (options.mixToMono && sourceChannels.length > 1) {
    const mono = new Float32Array(outFrames)
    const invCh = 1 / sourceChannels.length
    for (let i = 0; i < outFrames; i += 1) {
      let sum = 0
      const srcIdx = startFrame + i
      for (let ch = 0; ch < sourceChannels.length; ch += 1) {
        sum += sourceChannels[ch][srcIdx] ?? 0
      }
      mono[i] = sum * invCh
    }
    working = [mono]
  } else {
    working = sourceChannels.map((ch) => new Float32Array(ch.subarray(startFrame, endFrame)))
  }

  // Peak detection for optional peak normalization
  let normGainLinear = 1
  if (options.normalizePeak) {
    let peak = 0
    for (let ch = 0; ch < working.length; ch += 1) {
      const data = working[ch]
      for (let i = 0; i < outFrames; i += 1) {
        const abs = Math.abs(data[i])
        if (abs > peak) peak = abs
      }
    }
    if (peak > 1e-9) {
      normGainLinear = dbToLinear(targetPeakDbfs) / peak
    }
  }

  const manualGainLinear = dbToLinear(gainDb)
  const totalGainLinear = normGainLinear * manualGainLinear
  const appliedGainDb = Math.round(20 * Math.log10(Math.max(totalGainLinear, 1e-9)) * 100) / 100

  let fadeInFrames = Math.min(outFrames, Math.round(fadeInSec * sampleRate))
  let fadeOutFrames = Math.min(outFrames, Math.round(fadeOutSec * sampleRate))
  if (fadeInFrames + fadeOutFrames > outFrames && fadeInFrames + fadeOutFrames > 0) {
    const ratio = outFrames / (fadeInFrames + fadeOutFrames)
    fadeInFrames = Math.floor(fadeInFrames * ratio)
    fadeOutFrames = Math.floor(fadeOutFrames * ratio)
  }

  const fadeOutStart = outFrames - fadeOutFrames

  for (let ch = 0; ch < working.length; ch += 1) {
    const data = working[ch]
    for (let i = 0; i < outFrames; i += 1) {
      let sample = data[i] * totalGainLinear
      if (fadeInFrames > 0 && i < fadeInFrames) {
        sample *= i / fadeInFrames
      }
      if (fadeOutFrames > 0 && i >= fadeOutStart) {
        const remaining = outFrames - 1 - i
        sample *= fadeOutFrames > 1 ? remaining / (fadeOutFrames - 1) : 0
      }
      if (sample > 1) sample = 1
      else if (sample < -1) sample = -1
      data[i] = sample
    }
  }

  const metrics = analyzeAudioMetrics(working, sampleRate)
  return {
    channels: working,
    sampleRate,
    durationSec: metrics.durationSec,
    appliedGainDb,
    metrics,
  }
}

export function applyChannelMode(
  channels: readonly Float32Array[],
  mode: ChannelModeOption,
): Float32Array[] {
  if (channels.length === 0) {
    throw new AudioStudioError("decodeFailed", "No channels available")
  }
  if (mode === "original") {
    return channels.map((ch) => new Float32Array(ch))
  }
  if (mode === "mono") {
    return [mixChannelsToMono(channels)]
  }
  // stereo
  if (channels.length === 1) {
    return [new Float32Array(channels[0]), new Float32Array(channels[0])]
  }
  if (channels.length === 2) {
    return [new Float32Array(channels[0]), new Float32Array(channels[1])]
  }
  // Downmix >2 channels into stereo (even -> L, odd -> R)
  const length = channels[0].length
  const left = new Float32Array(length)
  const right = new Float32Array(length)
  let lCount = 0
  let rCount = 0
  for (let ch = 0; ch < channels.length; ch += 1) {
    const target = ch % 2 === 0 ? left : right
    if (ch % 2 === 0) lCount += 1
    else rCount += 1
    const src = channels[ch]
    for (let i = 0; i < length; i += 1) {
      target[i] += src[i]
    }
  }
  if (lCount > 1) {
    const invL = 1 / lCount
    for (let i = 0; i < length; i += 1) left[i] *= invL
  }
  if (rCount > 1) {
    const invR = 1 / rCount
    for (let i = 0; i < length; i += 1) right[i] *= invR
  }
  return [left, right]
}

/**
 * Pure TypeScript lossless PCM WAV encoder (16-bit & 24-bit signed little-endian).
 * Zero external dependencies; enforces AUDIO_STUDIO_LIMITS.maxOutputBytes before allocation.
 */
export function encodeWavPcm(
  channels: readonly Float32Array[],
  sampleRate: number,
  bitDepth: 16 | 24 = 16,
): Uint8Array<ArrayBuffer> {
  if (channels.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new AudioStudioError("invalidOptions", "Invalid audio channels or sample rate for WAV")
  }
  if (bitDepth !== 16 && bitDepth !== 24) {
    throw new AudioStudioError("invalidOptions", `Unsupported WAV bit depth: ${bitDepth}`)
  }

  const numChannels = channels.length
  const numFrames = channels[0].length
  const bytesPerSample = bitDepth / 8
  const blockAlign = numChannels * bytesPerSample
  const dataBytes = numFrames * blockAlign
  const totalBytes = 44 + dataBytes

  assertOutputWithinBudget(totalBytes)

  const buffer = new ArrayBuffer(totalBytes)
  const view = new DataView(buffer)
  const out = new Uint8Array(buffer)

  // RIFF chunk descriptor
  writeAscii(out, 0, "RIFF")
  view.setUint32(4, 36 + dataBytes, true)
  writeAscii(out, 8, "WAVE")

  // fmt sub-chunk
  writeAscii(out, 12, "fmt ")
  view.setUint32(16, 16, true) // PCM fmt chunk size
  view.setUint16(20, 1, true) // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true)
  view.setUint32(24, Math.round(sampleRate), true)
  view.setUint32(28, Math.round(sampleRate) * blockAlign, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, bitDepth, true)

  // data sub-chunk
  writeAscii(out, 36, "data")
  view.setUint32(40, dataBytes, true)

  let offset = 44
  if (bitDepth === 16) {
    for (let i = 0; i < numFrames; i += 1) {
      for (let ch = 0; ch < numChannels; ch += 1) {
        const clamped = clampSample(channels[ch][i] ?? 0)
        const pcm =
          clamped < 0
            ? Math.max(-32768, Math.round(clamped * 32768))
            : Math.min(32767, Math.round(clamped * 32767))
        view.setInt16(offset, pcm, true)
        offset += 2
      }
    }
  } else {
    for (let i = 0; i < numFrames; i += 1) {
      for (let ch = 0; ch < numChannels; ch += 1) {
        const clamped = clampSample(channels[ch][i] ?? 0)
        const pcm =
          clamped < 0
            ? Math.max(-8388608, Math.round(clamped * 8388608))
            : Math.min(8388607, Math.round(clamped * 8388607))
        out[offset] = pcm & 0xff
        out[offset + 1] = (pcm >> 8) & 0xff
        out[offset + 2] = (pcm >> 16) & 0xff
        offset += 3
      }
    }
  }

  return out
}

function writeAscii(target: Uint8Array, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    target[offset + i] = text.charCodeAt(i) & 0xff
  }
}

function clampSample(value: number): number {
  if (!Number.isFinite(value)) return 0
  if (value > 1) return 1
  if (value < -1) return -1
  return value
}

/**
 * In-place iterative Radix-2 Cooley-Tukey FFT (Double precision).
 * Requires `real.length === imag.length` to be a power of 2 (>= 2).
 */
export function fftRadix2(real: Float64Array, imag: Float64Array): void {
  const n = real.length
  if (n < 2 || n !== imag.length || (n & (n - 1)) !== 0) {
    throw new AudioStudioError("invalidOptions", `FFT size must be a power of 2, got ${n}`)
  }

  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) {
      j ^= bit
    }
    j ^= bit
    if (i < j) {
      const tmpR = real[i]
      real[i] = real[j]
      real[j] = tmpR
      const tmpI = imag[i]
      imag[i] = imag[j]
      imag[j] = tmpI
    }
  }

  // Butterfly stages
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1
    const angle = (-2 * Math.PI) / len
    const wLenRe = Math.cos(angle)
    const wLenIm = Math.sin(angle)

    for (let i = 0; i < n; i += len) {
      let wRe = 1
      let wIm = 0
      for (let j = 0; j < half; j += 1) {
        const evenIdx = i + j
        const oddIdx = evenIdx + half
        const uRe = real[evenIdx]
        const uIm = imag[evenIdx]
        const vRe = real[oddIdx] * wRe - imag[oddIdx] * wIm
        const vIm = real[oddIdx] * wIm + imag[oddIdx] * wRe

        real[evenIdx] = uRe + vRe
        imag[evenIdx] = uIm + vIm
        real[oddIdx] = uRe - vRe
        imag[oddIdx] = uIm - vIm

        const nextWRe = wRe * wLenRe - wIm * wLenIm
        wIm = wRe * wLenIm + wIm * wLenRe
        wRe = nextWRe
      }
    }
  }
}

export function createHannWindow(size: number): Float32Array {
  const win = new Float32Array(size)
  if (size <= 1) {
    if (size === 1) win[0] = 1
    return win
  }
  const denom = size - 1
  for (let i = 0; i < size; i += 1) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom))
  }
  return win
}

export function computeStftSpectrogram(
  monoSamples: Float32Array,
  sampleRate: number,
  options: {
    fftSize?: FftSizeOption
    maxFrames?: number
    onProgress?: (percent: number) => void
  } = {},
): SpectrogramData {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || monoSamples.length === 0) {
    throw new AudioStudioError("invalidOptions", "Invalid samples or sample rate for STFT")
  }

  const fftSize: FftSizeOption = options.fftSize ?? AUDIO_STUDIO_LIMITS.defaultFftSize
  const maxFrames = Math.max(
    16,
    Math.min(AUDIO_STUDIO_LIMITS.maxSpectrogramFrames, options.maxFrames ?? 768),
  )
  const numBins = fftSize / 2 + 1
  const totalSamples = monoSamples.length

  let frameCount: number
  let hopSize: number
  if (totalSamples <= fftSize) {
    frameCount = 1
    hopSize = fftSize
  } else {
    const defaultHop = fftSize >> 2
    const naturalFrames = Math.floor((totalSamples - fftSize) / defaultHop) + 1
    if (naturalFrames <= maxFrames) {
      hopSize = defaultHop
      frameCount = naturalFrames
    } else {
      frameCount = maxFrames
      hopSize = Math.max(1, Math.floor((totalSamples - fftSize) / Math.max(1, maxFrames - 1)))
    }
  }

  const window = createHannWindow(fftSize)
  let windowSum = 0
  for (let i = 0; i < fftSize; i += 1) windowSum += window[i]
  const invDc = 1 / Math.max(windowSum, 1e-9)
  const invInterior = 2 / Math.max(windowSum, 1e-9)

  const magnitudesDb = new Float32Array(frameCount * numBins)
  const meanDbByBin = new Float32Array(numBins)
  const real = new Float64Array(fftSize)
  const imag = new Float64Array(fftSize)

  const progressStep = Math.max(1, Math.floor(frameCount / 25))

  for (let frame = 0; frame < frameCount; frame += 1) {
    const start = frame * hopSize
    for (let i = 0; i < fftSize; i += 1) {
      const sample = start + i < totalSamples ? monoSamples[start + i] : 0
      real[i] = sample * window[i]
      imag[i] = 0
    }

    fftRadix2(real, imag)

    const rowOffset = frame * numBins
    for (let bin = 0; bin < numBins; bin += 1) {
      const mag = Math.hypot(real[bin], imag[bin])
      const scale = bin === 0 || bin === numBins - 1 ? invDc : invInterior
      const normMag = mag * scale
      const db = normMag > 1e-6 ? 20 * Math.log10(normMag) : -120
      const clampedDb = Math.max(-120, Math.min(6, db))
      magnitudesDb[rowOffset + bin] = clampedDb
      meanDbByBin[bin] += clampedDb
    }

    if (options.onProgress && (frame % progressStep === 0 || frame === frameCount - 1)) {
      options.onProgress(Math.min(95, Math.round(((frame + 1) / frameCount) * 90)))
    }
  }

  for (let bin = 0; bin < numBins; bin += 1) {
    meanDbByBin[bin] /= frameCount
  }

  // Compute 95th percentile per frequency bin across frames
  const p95DbByBin = new Float32Array(numBins)
  const colScratch = new Float32Array(frameCount)
  const p95Idx = Math.min(frameCount - 1, Math.floor((frameCount - 1) * 0.95))

  for (let bin = 0; bin < numBins; bin += 1) {
    for (let frame = 0; frame < frameCount; frame += 1) {
      colScratch[frame] = magnitudesDb[frame * numBins + bin]
    }
    colScratch.sort()
    p95DbByBin[bin] = colScratch[p95Idx]
  }

  options.onProgress?.(100)

  return {
    sampleRate: Math.round(sampleRate),
    nyquistHz: Math.round(sampleRate / 2),
    durationSec: Math.round((totalSamples / sampleRate) * 1000) / 1000,
    fftSize,
    hopSize,
    frameCount,
    numBins,
    magnitudesDb,
    meanDbByBin,
    p95DbByBin,
  }
}

/**
 * Heuristic brick-wall cutoff detector for identifying suspected lossy transcodes
 * (e.g., MP3 128k ~16 kHz, 192-256k ~18.5-19.5 kHz, 320k ~20 kHz vs >21 kHz full-band lossless).
 */
export function analyzeLosslessAuthenticity(
  spectrogram: SpectrogramData,
): LosslessAuthenticityReport {
  const { sampleRate, nyquistHz, fftSize, numBins, p95DbByBin } = spectrogram
  const freqPerBin = sampleRate / fftSize

  const avgRangeDb = (lowHz: number, highHz: number): number => {
    const startBin = Math.max(1, Math.floor(lowHz / freqPerBin))
    const endBin = Math.min(numBins - 1, Math.ceil(highHz / freqPerBin))
    if (endBin < startBin) return -120
    let sum = 0
    let count = 0
    for (let b = startBin; b <= endBin; b += 1) {
      sum += p95DbByBin[b]
      count += 1
    }
    return count > 0 ? Math.round((sum / count) * 10) / 10 : -120
  }

  const midBandDb = avgRangeDb(6000, Math.min(12000, nyquistHz))
  const highBand16to20Db = nyquistHz > 16200 ? avgRangeDb(16000, Math.min(20000, nyquistHz)) : -120
  const ultraBand20PlusDb = nyquistHz > 20200 ? avgRangeDb(20000, nyquistHz) : -120

  if (nyquistHz < 17000) {
    return {
      verdict: "low-sample-rate",
      confidence: "high",
      estimatedCutoffHz: nyquistHz,
      nyquistHz,
      midBandDb,
      highBand16to20Db,
      ultraBand20PlusDb,
      cliffDropDb: 0,
    }
  }

  if (midBandDb < -75) {
    return {
      verdict: "inconclusive",
      confidence: "low",
      estimatedCutoffHz: null,
      nyquistHz,
      midBandDb,
      highBand16to20Db,
      ultraBand20PlusDb,
      cliffDropDb: 0,
    }
  }

  // Smooth p95 profile over ~350 Hz sliding window
  const halfSmoothBins = Math.max(1, Math.round(175 / freqPerBin))
  const smoothed = new Float32Array(numBins)
  for (let b = 0; b < numBins; b += 1) {
    const lo = Math.max(0, b - halfSmoothBins)
    const hi = Math.min(numBins - 1, b + halfSmoothBins)
    let sum = 0
    for (let k = lo; k <= hi; k += 1) sum += p95DbByBin[k]
    smoothed[b] = sum / (hi - lo + 1)
  }

  const avgSmoothed = (lowHz: number, highHz: number): number => {
    const lo = Math.max(1, Math.floor(lowHz / freqPerBin))
    const hi = Math.min(numBins - 1, Math.ceil(highHz / freqPerBin))
    if (hi < lo) return -120
    let sum = 0
    for (let b = lo; b <= hi; b += 1) sum += smoothed[b]
    return sum / (hi - lo + 1)
  }

  // Find highest frequency sustaining meaningful energy relative to midrange
  const activeThresholdDb = Math.max(midBandDb - 34, -84)
  const topScanBin = Math.max(1, Math.floor((nyquistHz - 250) / freqPerBin))
  const minScanBin = Math.max(1, Math.floor(10000 / freqPerBin))

  let highestActiveBin = minScanBin
  for (let b = topScanBin; b >= minScanBin + 1; b -= 1) {
    if (smoothed[b] >= activeThresholdDb && smoothed[b - 1] >= activeThresholdDb) {
      highestActiveBin = b
      break
    }
  }
  const highestActiveHz = Math.round(highestActiveBin * freqPerBin)

  // Scan for sharpest brick-wall drop above 13.5 kHz
  let maxCliffDropDb = 0
  let maxCliffHz = highestActiveHz
  const cliffMaxHz = nyquistHz - 700
  for (let f = 13500; f <= cliffMaxHz; f += 250) {
    const before = avgSmoothed(f - 1200, f - 200)
    const after = avgSmoothed(f + 300, Math.min(nyquistHz, f + 1800))
    const drop = before - after
    if (before >= activeThresholdDb && drop > maxCliffDropDb) {
      maxCliffDropDb = drop
      maxCliffHz = f
    }
  }

  const roundedCliffDrop = Math.round(maxCliffDropDb * 10) / 10

  // Full-band lossless check (> 20.8 kHz sustained energy)
  if (
    highestActiveHz >= Math.min(20800, nyquistHz - 600) &&
    ultraBand20PlusDb >= activeThresholdDb
  ) {
    return {
      verdict: "likely-lossless",
      confidence: ultraBand20PlusDb >= midBandDb - 24 ? "high" : "medium",
      estimatedCutoffHz: highestActiveHz,
      nyquistHz,
      midBandDb,
      highBand16to20Db,
      ultraBand20PlusDb,
      cliffDropDb: roundedCliffDrop,
    }
  }

  // Use cliff center when it closely aligns with the active edge
  const estimatedCutoffHz =
    roundedCliffDrop >= 15 && Math.abs(maxCliffHz - highestActiveHz) <= 1500
      ? Math.round(maxCliffHz)
      : highestActiveHz

  // Natural dull recording with no steep brick-wall cliff and very low roll-off
  if (roundedCliffDrop < 10 && estimatedCutoffHz < 14000) {
    return {
      verdict: "inconclusive",
      confidence: "low",
      estimatedCutoffHz,
      nyquistHz,
      midBandDb,
      highBand16to20Db,
      ultraBand20PlusDb,
      cliffDropDb: roundedCliffDrop,
    }
  }

  if (estimatedCutoffHz < 16800) {
    return {
      verdict: "suspect-128k",
      confidence: roundedCliffDrop >= 18 ? "high" : "medium",
      estimatedCutoffHz,
      nyquistHz,
      midBandDb,
      highBand16to20Db,
      ultraBand20PlusDb,
      cliffDropDb: roundedCliffDrop,
    }
  }

  if (estimatedCutoffHz < 19600) {
    return {
      verdict: "suspect-192-256k",
      confidence: roundedCliffDrop >= 18 ? "high" : "medium",
      estimatedCutoffHz,
      nyquistHz,
      midBandDb,
      highBand16to20Db,
      ultraBand20PlusDb,
      cliffDropDb: roundedCliffDrop,
    }
  }

  if (estimatedCutoffHz < 20800) {
    return {
      verdict: "suspect-320k",
      confidence: roundedCliffDrop >= 16 ? "high" : "medium",
      estimatedCutoffHz,
      nyquistHz,
      midBandDb,
      highBand16to20Db,
      ultraBand20PlusDb,
      cliffDropDb: roundedCliffDrop,
    }
  }

  return {
    verdict: "likely-lossless",
    confidence: "medium",
    estimatedCutoffHz,
    nyquistHz,
    midBandDb,
    highBand16to20Db,
    ultraBand20PlusDb,
    cliffDropDb: roundedCliffDrop,
  }
}

const COLORMAP_STOPS: Record<SpectrogramColormap, ReadonlyArray<readonly [number, number, number]>> = {
  magma: [
    [0, 0, 4],
    [28, 16, 68],
    [79, 18, 123],
    [129, 37, 129],
    [181, 54, 122],
    [229, 80, 100],
    [251, 135, 97],
    [254, 194, 135],
    [252, 253, 191],
  ],
  viridis: [
    [68, 1, 84],
    [72, 40, 120],
    [62, 74, 137],
    [49, 104, 142],
    [38, 130, 142],
    [31, 158, 137],
    [53, 183, 121],
    [109, 205, 89],
    [253, 231, 37],
  ],
  grayscale: [
    [6, 6, 8],
    [64, 64, 68],
    [136, 136, 140],
    [204, 204, 208],
    [252, 252, 255],
  ],
}

export function buildColormapLut(colormap: SpectrogramColormap): Uint8Array {
  const stops = COLORMAP_STOPS[colormap] ?? COLORMAP_STOPS.magma
  const lut = new Uint8Array(256 * 3)
  const segments = stops.length - 1
  for (let i = 0; i < 256; i += 1) {
    const t = i / 255
    const pos = t * segments
    const idx = Math.min(segments - 1, Math.floor(pos))
    const frac = pos - idx
    const a = stops[idx]
    const b = stops[idx + 1]
    lut[i * 3] = Math.round(a[0] + (b[0] - a[0]) * frac)
    lut[i * 3 + 1] = Math.round(a[1] + (b[1] - a[1]) * frac)
    lut[i * 3 + 2] = Math.round(a[2] + (b[2] - a[2]) * frac)
  }
  return lut
}

/**
 * Generates a lightweight deterministic 44.1 kHz stereo WAV demo file in-memory
 * so users can immediately test trimming, conversion, and FFT brick-wall inspection.
 */
export function generateDemoAudioWav(
  preset: "fullband" | "cutoff-16k" = "fullband",
  durationSec = 3.2,
): File {
  const sampleRate = 44100
  const frames = Math.round(sampleRate * durationSec)
  const left = new Float32Array(frames)
  const right = new Float32Array(frames)

  // Deterministic PRNG for broadband shimmer
  let seed = preset === "fullband" ? 0x2a5f19c3 : 0x71b48e11
  const nextNoise = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return (seed / 0xffffffff) * 2 - 1
  }

  // Generate raw broadband texture + warm musical chord
  const rawNoise = new Float32Array(frames)
  for (let i = 0; i < frames; i += 1) {
    rawNoise[i] = nextNoise() * 0.08
  }

  // If cutoff-16k preset, apply windowed-sinc brick-wall low-pass filter at 15.8 kHz
  const noiseTrack =
    preset === "cutoff-16k" ? applyBrickwallLowpass(rawNoise, sampleRate, 15800, 63) : rawNoise

  const chordHz = [261.63, 329.63, 392.0, 523.25, 659.25]
  for (let i = 0; i < frames; i += 1) {
    const t = i / sampleRate
    const env =
      Math.min(1, t / 0.12) * Math.min(1, Math.max(0, (durationSec - t) / 0.25))
    let chord = 0
    for (let h = 0; h < chordHz.length; h += 1) {
      const f = chordHz[h]
      chord += Math.sin(2 * Math.PI * f * t) * (0.14 / (h * 0.35 + 1))
    }
    const sweepHz = 1200 + (t / durationSec) * (preset === "fullband" ? 19500 : 13800)
    const sweep = Math.sin(2 * Math.PI * sweepHz * t * 0.5) * 0.06
    const shimmer = noiseTrack[i] * (0.65 + 0.35 * Math.sin(2 * Math.PI * 1.5 * t))

    left[i] = clampSample((chord + sweep + shimmer) * env)
    right[i] = clampSample((chord * 0.96 - sweep * 0.8 + shimmer * 0.95) * env)
  }

  const wavBytes = encodeWavPcm([left, right], sampleRate, 16)
  const fileName =
    preset === "fullband" ? "demo-lossless-44k1.wav" : "demo-16khz-cutoff.wav"
  return new File([wavBytes], fileName, { type: "audio/wav" })
}

function applyBrickwallLowpass(
  input: Float32Array,
  sampleRate: number,
  cutoffHz: number,
  taps: number,
): Float32Array {
  const half = (taps - 1) >> 1
  const fc = cutoffHz / sampleRate
  const kernel = new Float32Array(taps)
  let sum = 0
  for (let i = 0; i < taps; i += 1) {
    const n = i - half
    const sinc = n === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * n) / (Math.PI * n)
    const blackman =
      0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (taps - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (taps - 1))
    kernel[i] = sinc * blackman
    sum += kernel[i]
  }
  for (let i = 0; i < taps; i += 1) kernel[i] /= sum

  const out = new Float32Array(input.length)
  for (let i = 0; i < input.length; i += 1) {
    let acc = 0
    for (let k = 0; k < taps; k += 1) {
      const idx = i + k - half
      if (idx >= 0 && idx < input.length) {
        acc += input[idx] * kernel[k]
      }
    }
    out[i] = acc
  }
  return out
}

export function computeSizeComparison(
  originalBytes: number,
  outputBytes: number,
): SizeComparisonMetrics {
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

export function formatSampleRate(hz: number): string {
  if (!Number.isFinite(hz) || hz <= 0) return "—"
  const khz = hz / 1000
  return Number.isInteger(khz) ? `${khz} kHz` : `${khz.toFixed(2).replace(/0$/, "")} kHz`
}

export function sanitizeAudioStem(fileName: string, fallback = "audio"): string {
  const withoutExt = fileName.replace(/\.[^./\\]+$/, "").trim()
  const cleaned = withoutExt
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
  return (cleaned || fallback).slice(0, 64)
}

export function buildAudioOutputFileName(
  sourceName: string,
  suffix: string,
  ext: string,
): string {
  const stem = sanitizeAudioStem(sourceName, "audio")
  const cleanSuffix = suffix.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "")
  const cleanExt = ext.replace(/^\.+/, "").toLowerCase() || "wav"
  return cleanSuffix ? `${stem}-${cleanSuffix}.${cleanExt}` : `${stem}.${cleanExt}`
}

export function getExportFormatMeta(format: AudioExportFormat): {
  ext: string
  mimeType: string
  isLossy: boolean
} {
  switch (format) {
    case "wav-16":
    case "wav-24":
      return { ext: "wav", mimeType: "audio/wav", isLossy: false }
    case "m4a":
      return { ext: "m4a", mimeType: "audio/mp4", isLossy: true }
    case "webm":
      return { ext: "webm", mimeType: "audio/webm", isLossy: true }
    case "flac":
      return { ext: "flac", mimeType: "audio/flac", isLossy: false }
  }
}
