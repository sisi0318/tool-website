import {
  ALL_FORMATS,
  AudioBufferSource,
  BlobSource,
  BufferTarget,
  FlacOutputFormat,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
  WebMOutputFormat,
  canEncodeAudio,
  type AudioCodec,
  type OutputFormat,
} from "mediabunny"

import {
  AUDIO_STUDIO_LIMITS,
  AudioStudioError,
  analyzeAudioMetrics,
  analyzeLosslessAuthenticity,
  applyChannelMode,
  assertOutputWithinBudget,
  buildAudioOutputFileName,
  buildColormapLut,
  computeStftSpectrogram,
  encodeWavPcm,
  formatAudioTimestamp,
  formatSampleRate,
  getExportFormatMeta,
  mixChannelsToMono,
  processAudioChannels,
  validateAudioFile,
  validateDecodedAudioBudget,
  type AudioAcousticMetrics,
  type AudioDspOptions,
  type AudioEncoderCapabilities,
  type AudioExportFormat,
  type ChannelModeOption,
  type FftSizeOption,
  type LosslessAuthenticityReport,
  type SampleRateOption,
  type SpectrogramColormap,
  type SpectrogramData,
} from "./audio-studio-tools"
import { runWorkerTask } from "./worker-task"
import type {
  AudioSpectrogramWorkerRequest,
  AudioSpectrogramWorkerResponse,
} from "../workers/audio-spectrogram.worker"

export type AudioStudioProgressStage = "decode" | "process" | "encode" | "spectrogram"

export interface AudioStudioTaskContext {
  signal?: AbortSignal
  onProgress?: (progress: { percent: number; stage: AudioStudioProgressStage }) => void
}

export interface DecodedAudioAsset {
  fileName: string
  fileSize: number
  mimeType: string
  containerLabel: string
  codecLabel: string | null
  sampleRate: number
  numberOfChannels: number
  lengthFrames: number
  durationSec: number
  channels: Float32Array[]
  metrics: AudioAcousticMetrics
}

export interface RenderAudioOptions {
  dsp?: AudioDspOptions
  targetSampleRate: SampleRateOption
  channelMode: ChannelModeOption
  format: AudioExportFormat
  bitrateKbps?: number
  outputSuffix: string
  filePrefix?: string
}

export interface AudioOperationResult {
  file: File
  mimeType: string
  format: AudioExportFormat
  originalBytes: number
  outputBytes: number
  durationSec: number
  sampleRate: number
  numberOfChannels: number
  elapsedMs: number
  metrics: AudioAcousticMetrics
}

export interface SpectrogramAnalysisResult {
  spectrogram: SpectrogramData
  report: LosslessAuthenticityReport
  elapsedMs: number
}

export interface SpectrogramRenderOptions {
  colormap: SpectrogramColormap
  dynamicRangeDb: number
  titleText: string
  subtitleText: string
  cutoffLabel?: string
  cutoffHz?: number | null
  freqAxisLabel: string
  timeAxisLabel: string
  dbAxisLabel: string
}

function isAbortLike(cause: unknown): boolean {
  if (!cause) return false
  if (cause instanceof AudioStudioError && cause.code === "cancelled") return true
  if (cause instanceof DOMException && cause.name === "AbortError") return true
  if (cause instanceof Error && cause.name === "AbortError") return true
  return false
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new AudioStudioError("cancelled")
  }
}

export function normalizeAudioStudioError(cause: unknown): AudioStudioError {
  if (cause instanceof AudioStudioError) return cause
  if (isAbortLike(cause)) return new AudioStudioError("cancelled")
  if (cause instanceof Error) {
    return new AudioStudioError("processingFailed", cause.message)
  }
  return new AudioStudioError("processingFailed", String(cause))
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof globalThis === "undefined") return null
  const w = globalThis as unknown as {
    AudioContext?: typeof AudioContext
    webkitAudioContext?: typeof AudioContext
  }
  return w.AudioContext ?? w.webkitAudioContext ?? null
}

function getOfflineAudioContextConstructor(): typeof OfflineAudioContext | null {
  if (typeof globalThis === "undefined") return null
  const w = globalThis as unknown as {
    OfflineAudioContext?: typeof OfflineAudioContext
    webkitOfflineAudioContext?: typeof OfflineAudioContext
  }
  return w.OfflineAudioContext ?? w.webkitOfflineAudioContext ?? null
}

/**
 * Probes browser WebCodecs AudioEncoder support for M4A (AAC), WebM (Opus), and FLAC.
 * Pure TS WAV 16-bit & 24-bit are unconditionally supported in all browsers.
 */
export async function probeAudioEncoderCapabilities(): Promise<AudioEncoderCapabilities> {
  const hasWebCodecsAudioEncoder =
    typeof globalThis !== "undefined" &&
    typeof (globalThis as unknown as Record<string, unknown>).AudioEncoder === "function"

  if (!hasWebCodecsAudioEncoder) {
    return {
      wav16: true,
      wav24: true,
      m4a: false,
      webm: false,
      flac: false,
      hasWebCodecsAudioEncoder: false,
    }
  }

  const safeCheck = async (codec: AudioCodec): Promise<boolean> => {
    try {
      return await canEncodeAudio(codec, {
        numberOfChannels: 2,
        sampleRate: 48000,
      })
    } catch {
      return false
    }
  }

  const [m4a, webm, flac] = await Promise.all([
    safeCheck("aac"),
    safeCheck("opus"),
    safeCheck("flac"),
  ])

  return {
    wav16: true,
    wav24: true,
    m4a,
    webm,
    flac,
    hasWebCodecsAudioEncoder: true,
  }
}

async function probeContainerMetadataBestEffort(
  file: File,
): Promise<{ containerLabel: string; codecLabel: string | null }> {
  const fallbackExt = file.name.includes(".")
    ? file.name.slice(file.name.lastIndexOf(".") + 1).toUpperCase()
    : "AUDIO"
  let input: Input | null = null
  try {
    input = new Input({
      formats: ALL_FORMATS,
      source: new BlobSource(file),
    })
    const readable = await input.canRead()
    if (!readable) {
      return { containerLabel: fallbackExt, codecLabel: null }
    }
    const [format, audioTrack] = await Promise.all([
      input.getFormat().catch(() => null),
      input.getPrimaryAudioTrack().catch(() => null),
    ])
    const codec = audioTrack ? await audioTrack.getCodec().catch(() => null) : null
    return {
      containerLabel: format?.name ?? fallbackExt,
      codecLabel: codec ? codec.toUpperCase() : null,
    }
  } catch {
    return { containerLabel: fallbackExt, codecLabel: null }
  } finally {
    input?.dispose()
  }
}

/**
 * Decodes a local audio file via native Web Audio API without requesting microphone access.
 * Releases AudioContext & mediabunny Input strictly in `finally`.
 */
export async function decodeAudioFile(
  file: File,
  context: AudioStudioTaskContext = {},
): Promise<DecodedAudioAsset> {
  validateAudioFile(file)
  throwIfAborted(context.signal)
  context.onProgress?.({ percent: 15, stage: "decode" })

  const AudioCtx = getAudioContextConstructor()
  if (!AudioCtx) {
    throw new AudioStudioError("decodeFailed", "Web Audio API AudioContext is unavailable")
  }

  let audioCtx: AudioContext | null = null
  try {
    const [arrayBuffer, containerMeta] = await Promise.all([
      file.arrayBuffer(),
      probeContainerMetadataBestEffort(file),
    ])
    throwIfAborted(context.signal)
    context.onProgress?.({ percent: 45, stage: "decode" })

    audioCtx = new AudioCtx()
    let audioBuffer: AudioBuffer
    try {
      audioBuffer = await audioCtx.decodeAudioData(arrayBuffer)
    } catch (decodeErr) {
      throw new AudioStudioError(
        "decodeFailed",
        decodeErr instanceof Error ? decodeErr.message : String(decodeErr),
      )
    }
    throwIfAborted(context.signal)

    validateDecodedAudioBudget(
      audioBuffer.sampleRate,
      audioBuffer.numberOfChannels,
      audioBuffer.length,
    )

    context.onProgress?.({ percent: 75, stage: "decode" })

    const channels: Float32Array[] = []
    for (let ch = 0; ch < audioBuffer.numberOfChannels; ch += 1) {
      channels.push(new Float32Array(audioBuffer.getChannelData(ch)))
    }

    const metrics = analyzeAudioMetrics(channels, audioBuffer.sampleRate, file.size)
    context.onProgress?.({ percent: 100, stage: "decode" })

    return {
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type || "audio/wav",
      containerLabel: containerMeta.containerLabel,
      codecLabel: containerMeta.codecLabel,
      sampleRate: audioBuffer.sampleRate,
      numberOfChannels: audioBuffer.numberOfChannels,
      lengthFrames: audioBuffer.length,
      durationSec: metrics.durationSec,
      channels,
      metrics,
    }
  } catch (cause) {
    throw normalizeAudioStudioError(cause)
  } finally {
    if (audioCtx) {
      await audioCtx.close().catch(() => {})
    }
  }
}

async function resampleAudioChannels(
  channels: Float32Array[],
  sourceSampleRate: number,
  targetSampleRate: number,
  signal?: AbortSignal,
): Promise<Float32Array[]> {
  if (targetSampleRate === sourceSampleRate) return channels
  throwIfAborted(signal)

  const numChannels = channels.length
  const sourceFrames = channels[0].length
  const targetFrames = Math.max(1, Math.round((sourceFrames / sourceSampleRate) * targetSampleRate))
  validateDecodedAudioBudget(targetSampleRate, numChannels, targetFrames)

  const OfflineCtx = getOfflineAudioContextConstructor()
  if (!OfflineCtx) {
    // Pure linear interpolation fallback when OfflineAudioContext is unavailable
    const ratio = sourceSampleRate / targetSampleRate
    return channels.map((src) => {
      const dst = new Float32Array(targetFrames)
      for (let i = 0; i < targetFrames; i += 1) {
        const pos = i * ratio
        const idx = Math.floor(pos)
        const frac = pos - idx
        const a = src[Math.min(idx, sourceFrames - 1)]
        const b = src[Math.min(idx + 1, sourceFrames - 1)]
        dst[i] = a + (b - a) * frac
      }
      return dst
    })
  }

  const offlineCtx = new OfflineCtx(numChannels, targetFrames, targetSampleRate)
  const srcBuffer = offlineCtx.createBuffer(numChannels, sourceFrames, sourceSampleRate)
  for (let ch = 0; ch < numChannels; ch += 1) {
    srcBuffer.copyToChannel(new Float32Array(channels[ch]), ch)
  }

  const sourceNode = offlineCtx.createBufferSource()
  sourceNode.buffer = srcBuffer
  sourceNode.connect(offlineCtx.destination)
  sourceNode.start(0)

  const rendered = await offlineCtx.startRendering()
  throwIfAborted(signal)

  const out: Float32Array[] = []
  for (let ch = 0; ch < rendered.numberOfChannels; ch += 1) {
    out.push(new Float32Array(rendered.getChannelData(ch)))
  }
  return out
}

function createMediabunnyOutputFormat(format: Exclude<AudioExportFormat, "wav-16" | "wav-24">): {
  outputFormat: OutputFormat
  codec: AudioCodec
} {
  if (format === "webm") {
    return { outputFormat: new WebMOutputFormat(), codec: "opus" }
  }
  if (format === "flac") {
    return { outputFormat: new FlacOutputFormat(), codec: "flac" }
  }
  return { outputFormat: new Mp4OutputFormat({ fastStart: "in-memory" }), codec: "aac" }
}

function createChunkAudioBuffer(
  channels: Float32Array[],
  sampleRate: number,
  startFrame: number,
  chunkFrames: number,
): AudioBuffer {
  const numChannels = channels.length
  if (typeof AudioBuffer === "function") {
    const buf = new AudioBuffer({
      numberOfChannels: numChannels,
      length: chunkFrames,
      sampleRate,
    })
    for (let ch = 0; ch < numChannels; ch += 1) {
      buf.copyToChannel(new Float32Array(channels[ch].subarray(startFrame, startFrame + chunkFrames)), ch)
    }
    return buf
  }
  const OfflineCtx = getOfflineAudioContextConstructor()
  if (!OfflineCtx) {
    throw new AudioStudioError("encoderUnavailable", "AudioBuffer constructor unavailable")
  }
  const ctx = new OfflineCtx(numChannels, chunkFrames, sampleRate)
  const buf = ctx.createBuffer(numChannels, chunkFrames, sampleRate)
  for (let ch = 0; ch < numChannels; ch += 1) {
    buf.copyToChannel(new Float32Array(channels[ch].subarray(startFrame, startFrame + chunkFrames)), ch)
  }
  return buf
}

async function encodeViaMediabunny(
  channels: Float32Array[],
  sampleRate: number,
  format: Exclude<AudioExportFormat, "wav-16" | "wav-24">,
  bitrateKbps: number,
  context: AudioStudioTaskContext,
): Promise<Uint8Array<ArrayBuffer>> {
  throwIfAborted(context.signal)
  const { outputFormat, codec } = createMediabunnyOutputFormat(format)

  const supported = await canEncodeAudio(codec, {
    numberOfChannels: channels.length,
    sampleRate,
  }).catch(() => false)
  if (!supported) {
    throw new AudioStudioError("encoderUnavailable", `${codec.toUpperCase()} (${sampleRate} Hz)`)
  }

  const target = new BufferTarget()
  const output = new Output({ format: outputFormat, target })
  const source = new AudioBufferSource({
    codec,
    quality:
      codec === "flac"
        ? undefined
        : new Quality({ bitrate: Math.max(64_000, Math.min(320_000, bitrateKbps * 1000)) }),
  })

  output.addAudioTrack(source)

  let finalized = false
  try {
    await output.start()
    throwIfAborted(context.signal)

    const totalFrames = channels[0].length
    const chunkFrames = Math.max(4096, sampleRate * 2) // 2-second chunks for responsive progress & cancellation
    for (let offset = 0; offset < totalFrames; offset += chunkFrames) {
      throwIfAborted(context.signal)
      const count = Math.min(chunkFrames, totalFrames - offset)
      const chunkBuffer = createChunkAudioBuffer(channels, sampleRate, offset, count)
      await source.add(chunkBuffer)
      const pct = Math.min(92, 45 + Math.round(((offset + count) / totalFrames) * 47))
      context.onProgress?.({ percent: pct, stage: "encode" })
    }

    source.close()
    await output.finalize()
    finalized = true

    throwIfAborted(context.signal)

    if (!target.buffer || target.buffer.byteLength === 0) {
      throw new AudioStudioError("processingFailed", "Empty encoded audio buffer")
    }
    assertOutputWithinBudget(target.buffer.byteLength)
    return new Uint8Array(target.buffer) as Uint8Array<ArrayBuffer>
  } catch (cause) {
    if (!finalized) {
      await output.cancel().catch(() => {})
    }
    throw normalizeAudioStudioError(cause)
  }
}

/**
 * Processes (trim / DSP / resample / channel-mix) and encodes decoded audio to WAV 16/24-bit,
 * M4A (AAC), WebM (Opus), or FLAC. Enforces memory/output budgets and AbortSignal throughout.
 */
export async function renderAndEncodeAudio(
  asset: DecodedAudioAsset,
  options: RenderAudioOptions,
  context: AudioStudioTaskContext = {},
): Promise<AudioOperationResult> {
  const started = performance.now()
  throwIfAborted(context.signal)
  context.onProgress?.({ percent: 10, stage: "process" })

  try {
    // 1. Apply trim / fade / gain / normalize DSP
    const processed = processAudioChannels(asset.channels, asset.sampleRate, options.dsp)
    throwIfAborted(context.signal)
    context.onProgress?.({ percent: 28, stage: "process" })

    // 2. Apply channel mode (original / stereo / mono)
    let outChannels = applyChannelMode(processed.channels, options.channelMode)
    const outSampleRate =
      options.targetSampleRate === "original" ? asset.sampleRate : options.targetSampleRate

    // 3. Optional high-quality OfflineAudioContext resampling
    if (outSampleRate !== asset.sampleRate) {
      outChannels = await resampleAudioChannels(
        outChannels,
        asset.sampleRate,
        outSampleRate,
        context.signal,
      )
    }
    throwIfAborted(context.signal)
    context.onProgress?.({ percent: 45, stage: "encode" })

    // 4. Encode to requested format
    const formatMeta = getExportFormatMeta(options.format)
    let encodedBytes: Uint8Array<ArrayBuffer>
    if (options.format === "wav-16" || options.format === "wav-24") {
      const bitDepth = options.format === "wav-24" ? 24 : 16
      encodedBytes = encodeWavPcm(outChannels, outSampleRate, bitDepth)
      context.onProgress?.({ percent: 95, stage: "encode" })
    } else {
      encodedBytes = await encodeViaMediabunny(
        outChannels,
        outSampleRate,
        options.format,
        options.bitrateKbps ?? 192,
        context,
      )
    }

    assertOutputWithinBudget(encodedBytes.byteLength)

    const baseName = options.filePrefix?.trim() || asset.fileName
    const outName = buildAudioOutputFileName(baseName, options.outputSuffix, formatMeta.ext)
    const outFile = new File([encodedBytes], outName, { type: formatMeta.mimeType })
    const outMetrics = analyzeAudioMetrics(outChannels, outSampleRate, outFile.size)

    context.onProgress?.({ percent: 100, stage: "encode" })

    return {
      file: outFile,
      mimeType: formatMeta.mimeType,
      format: options.format,
      originalBytes: asset.fileSize,
      outputBytes: outFile.size,
      durationSec: outMetrics.durationSec,
      sampleRate: outSampleRate,
      numberOfChannels: outChannels.length,
      elapsedMs: Math.max(1, Math.round(performance.now() - started)),
      metrics: outMetrics,
    }
  } catch (cause) {
    throw normalizeAudioStudioError(cause)
  }
}

/**
 * Runs STFT spectrogram & brick-wall cutoff analysis in a dedicated Web Worker
 * (falling back to main thread only if Worker construction fails before transfer).
 */
export async function analyzeAudioSpectrogram(
  asset: DecodedAudioAsset,
  options: { fftSize: FftSizeOption; maxFrames?: number },
  context: AudioStudioTaskContext = {},
): Promise<SpectrogramAnalysisResult> {
  throwIfAborted(context.signal)
  context.onProgress?.({ percent: 5, stage: "spectrogram" })

  const monoSamples = mixChannelsToMono(asset.channels)
  const maxFrames = options.maxFrames ?? 768

  if (typeof Worker !== "undefined") {
    try {
      const worker = new Worker(
        new URL("../workers/audio-spectrogram.worker.ts", import.meta.url),
        { type: "module" },
      )
      const request: AudioSpectrogramWorkerRequest = {
        monoSamples,
        sampleRate: asset.sampleRate,
        fftSize: options.fftSize,
        maxFrames,
      }
      const response = await runWorkerTask<AudioSpectrogramWorkerResponse>(worker, request, {
        signal: context.signal,
        transfer: [monoSamples.buffer],
        onProgress: (pct) => {
          context.onProgress?.({
            percent: Math.min(99, Math.max(10, Math.round(pct))),
            stage: "spectrogram",
          })
        },
      })
      context.onProgress?.({ percent: 100, stage: "spectrogram" })
      return response
    } catch (workerErr) {
      if (isAbortLike(workerErr)) throw new AudioStudioError("cancelled")
      if (monoSamples.byteLength === 0) {
        throw normalizeAudioStudioError(workerErr)
      }
    }
  }

  // Main-thread fallback (e.g. jsdom test environment)
  const started = performance.now()
  throwIfAborted(context.signal)
  const spectrogram = computeStftSpectrogram(monoSamples, asset.sampleRate, {
    fftSize: options.fftSize,
    maxFrames,
    onProgress: (pct) => {
      context.onProgress?.({ percent: Math.min(98, pct), stage: "spectrogram" })
    },
  })
  throwIfAborted(context.signal)
  const report = analyzeLosslessAuthenticity(spectrogram)
  context.onProgress?.({ percent: 100, stage: "spectrogram" })
  return {
    spectrogram,
    report,
    elapsedMs: Math.max(1, Math.round(performance.now() - started)),
  }
}

/**
 * Renders a high-contrast Spek-style time-frequency spectrogram heatmap with
 * frequency axis (0 -> Nyquist kHz), time axis, cutoff marker, and dB colorbar legend.
 */
export function renderSpectrogramToCanvas(
  canvas: HTMLCanvasElement,
  spectrogram: SpectrogramData,
  options: SpectrogramRenderOptions,
): void {
  const ctx = canvas.getContext("2d")
  if (!ctx) {
    throw new AudioStudioError("canvasUnavailable", "2D canvas context unavailable")
  }

  const width = canvas.width
  const height = canvas.height
  const padTop = 50
  const padLeft = 64
  const padRight = 72
  const padBottom = 46

  const plotW = Math.max(32, width - padLeft - padRight)
  const plotH = Math.max(32, height - padTop - padBottom)

  // Deep neutral slate canvas backing (self-contained publication spectrogram figure)
  ctx.fillStyle = "#0b0d14"
  ctx.fillRect(0, 0, width, height)

  // Header metadata bar
  ctx.fillStyle = "#f1f5f9"
  ctx.font = "600 13px ui-monospace, SFMono-Regular, Menlo, monospace"
  ctx.textAlign = "left"
  ctx.textBaseline = "top"
  ctx.fillText(options.titleText, padLeft, 12)

  ctx.fillStyle = "#94a3b8"
  ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace"
  ctx.fillText(options.subtitleText, padLeft, 30)

  // Build spectrogram heatmap ImageData at native plot pixel resolution
  const lut = buildColormapLut(options.colormap)
  const imgData = ctx.createImageData(plotW, plotH)
  const pixels = imgData.data
  const { frameCount, numBins, magnitudesDb } = spectrogram
  const minDb = -Math.max(
    AUDIO_STUDIO_LIMITS.minDynamicRangeDb,
    Math.min(AUDIO_STUDIO_LIMITS.maxDynamicRangeDb, options.dynamicRangeDb),
  )
  const dbSpan = Math.max(1, -minDb)

  for (let y = 0; y < plotH; y += 1) {
    // Top of plot = Nyquist (numBins - 1), Bottom = 0 Hz (bin 0)
    const freqRatio = 1 - y / Math.max(1, plotH - 1)
    const bin = Math.min(numBins - 1, Math.max(0, Math.round(freqRatio * (numBins - 1))))

    for (let x = 0; x < plotW; x += 1) {
      const frame =
        frameCount <= 1
          ? 0
          : Math.min(frameCount - 1, Math.floor((x / Math.max(1, plotW - 1)) * (frameCount - 1)))
      const db = magnitudesDb[frame * numBins + bin]
      const norm = Math.max(0, Math.min(1, (db - minDb) / dbSpan))
      const lutIdx = Math.round(norm * 255) * 3
      const pIdx = (y * plotW + x) * 4
      pixels[pIdx] = lut[lutIdx]
      pixels[pIdx + 1] = lut[lutIdx + 1]
      pixels[pIdx + 2] = lut[lutIdx + 2]
      pixels[pIdx + 3] = 255
    }
  }
  ctx.putImageData(imgData, padLeft, padTop)

  // Plot border
  ctx.strokeStyle = "rgba(226, 232, 240, 0.28)"
  ctx.lineWidth = 1
  ctx.strokeRect(padLeft + 0.5, padTop + 0.5, plotW - 1, plotH - 1)

  // Frequency Y-axis ticks (0 -> Nyquist kHz)
  const nyquistKHz = spectrogram.nyquistHz / 1000
  const tickStepKHz = nyquistKHz <= 12 ? 2 : nyquistKHz <= 24 ? 4 : 8
  ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace"
  ctx.textAlign = "right"
  ctx.textBaseline = "middle"

  for (let khz = 0; khz <= nyquistKHz + 0.001; khz += tickStepKHz) {
    const y = padTop + plotH - (khz / nyquistKHz) * plotH
    ctx.strokeStyle = "rgba(226, 232, 240, 0.14)"
    ctx.beginPath()
    ctx.moveTo(padLeft, y)
    ctx.lineTo(padLeft + plotW, y)
    ctx.stroke()

    ctx.fillStyle = "#cbd5e1"
    ctx.fillText(`${Math.round(khz)} kHz`, padLeft - 8, y)
  }

  // Subtle 16 kHz / 20 kHz diagnostic guide lines when below Nyquist
  for (const guideKHz of [16, 20]) {
    if (guideKHz < nyquistKHz - 0.5) {
      const gy = padTop + plotH - (guideKHz / nyquistKHz) * plotH
      ctx.save()
      ctx.setLineDash([4, 4])
      ctx.strokeStyle = "rgba(255, 255, 255, 0.22)"
      ctx.beginPath()
      ctx.moveTo(padLeft, gy)
      ctx.lineTo(padLeft + plotW, gy)
      ctx.stroke()
      ctx.restore()
    }
  }

  // Detected brick-wall cutoff indicator line
  if (
    options.cutoffHz !== undefined &&
    options.cutoffHz !== null &&
    options.cutoffHz > 1000 &&
    options.cutoffHz < spectrogram.nyquistHz - 200
  ) {
    const cy = padTop + plotH - (options.cutoffHz / spectrogram.nyquistHz) * plotH
    ctx.save()
    ctx.setLineDash([6, 4])
    ctx.strokeStyle = "#38bdf8"
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(padLeft, cy)
    ctx.lineTo(padLeft + plotW, cy)
    ctx.stroke()
    ctx.restore()

    if (options.cutoffLabel) {
      ctx.font = "600 11px ui-monospace, SFMono-Regular, Menlo, monospace"
      const badgeW = ctx.measureText(options.cutoffLabel).width + 14
      const bx = padLeft + 8
      const by = Math.max(padTop + 4, cy - 22)
      ctx.fillStyle = "rgba(11, 13, 20, 0.85)"
      ctx.fillRect(bx, by, badgeW, 18)
      ctx.strokeStyle = "#38bdf8"
      ctx.lineWidth = 1
      ctx.strokeRect(bx, by, badgeW, 18)
      ctx.fillStyle = "#e0f2fe"
      ctx.textAlign = "left"
      ctx.textBaseline = "middle"
      ctx.fillText(options.cutoffLabel, bx + 7, by + 9)
    }
  }

  // Time X-axis ticks
  const numTimeTicks = 6
  ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace"
  ctx.fillStyle = "#cbd5e1"
  ctx.textAlign = "center"
  ctx.textBaseline = "top"
  for (let i = 0; i <= numTimeTicks; i += 1) {
    const frac = i / numTimeTicks
    const x = padLeft + frac * plotW
    const sec = frac * spectrogram.durationSec
    ctx.strokeStyle = "rgba(226, 232, 240, 0.24)"
    ctx.beginPath()
    ctx.moveTo(x, padTop + plotH)
    ctx.lineTo(x, padTop + plotH + 5)
    ctx.stroke()
    ctx.fillText(formatAudioTimestamp(sec, 1), x, padTop + plotH + 8)
  }

  // Axis captions
  ctx.fillStyle = "#94a3b8"
  ctx.font = "11px ui-sans-serif, system-ui, sans-serif"
  ctx.textAlign = "center"
  ctx.fillText(options.timeAxisLabel, padLeft + plotW / 2, height - 16)

  ctx.save()
  ctx.translate(16, padTop + plotH / 2)
  ctx.rotate(-Math.PI / 2)
  ctx.fillText(options.freqAxisLabel, 0, 0)
  ctx.restore()

  // Right-side dB colorbar legend
  const barX = padLeft + plotW + 14
  const barW = 14
  for (let y = 0; y < plotH; y += 1) {
    const norm = 1 - y / Math.max(1, plotH - 1)
    const lutIdx = Math.round(norm * 255) * 3
    ctx.fillStyle = `rgb(${lut[lutIdx]}, ${lut[lutIdx + 1]}, ${lut[lutIdx + 2]})`
    ctx.fillRect(barX, padTop + y, barW, 1)
  }
  ctx.strokeStyle = "rgba(226, 232, 240, 0.3)"
  ctx.strokeRect(barX + 0.5, padTop + 0.5, barW - 1, plotH - 1)

  ctx.fillStyle = "#cbd5e1"
  ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace"
  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  const dbTicks = 4
  for (let i = 0; i <= dbTicks; i += 1) {
    const frac = i / dbTicks
    const y = padTop + frac * plotH
    const dbVal = Math.round(0 - frac * dbSpan)
    ctx.fillText(`${dbVal}`, barX + barW + 5, y)
  }
  ctx.fillStyle = "#94a3b8"
  ctx.fillText(options.dbAxisLabel, barX, padTop - 12)
}

/**
 * Exports a high-resolution PNG File of the spectrogram and immediately frees the
 * offscreen HTMLCanvasElement backing buffer in `finally`.
 */
export async function exportSpectrogramPng(
  spectrogram: SpectrogramData,
  sourceFileName: string,
  options: SpectrogramRenderOptions,
): Promise<File> {
  if (typeof document === "undefined") {
    throw new AudioStudioError("canvasUnavailable", "Document unavailable for PNG export")
  }
  const canvas = document.createElement("canvas")
  canvas.width = 1400
  canvas.height = 680

  try {
    renderSpectrogramToCanvas(canvas, spectrogram, options)
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((result) => resolve(result), "image/png"),
    )
    if (!blob || blob.size === 0) {
      throw new AudioStudioError("processingFailed", "Failed to encode spectrogram PNG")
    }
    const outName = buildAudioOutputFileName(
      sourceFileName,
      `spectrogram-${formatSampleRate(spectrogram.sampleRate).replace(/\s+/g, "")}`,
      "png",
    )
    return new File([blob], outName, { type: "image/png" })
  } finally {
    canvas.width = 1
    canvas.height = 1
  }
}
