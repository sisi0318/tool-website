import { describe, expect, it } from "vitest"

import {
  AUDIO_STUDIO_LIMITS,
  AudioStudioError,
  analyzeAudioMetrics,
  analyzeLosslessAuthenticity,
  applyChannelMode,
  buildAudioOutputFileName,
  buildColormapLut,
  computeSizeComparison,
  computeStftSpectrogram,
  encodeWavPcm,
  fftRadix2,
  formatAudioTimestamp,
  generateDemoAudioWav,
  inferExtensionFromAudioMime,
  isSafeAudioMime,
  normalizeAudioTrimRange,
  parseAudioTimestamp,
  processAudioChannels,
  resolveAudioStudioFeature,
  validateAudioFile,
  validateDecodedAudioBudget,
} from "./audio-studio-tools"
import { en } from "./translations/en"
import { zhAudioStudio } from "./translations/zh-namespaces/audioStudio"

function makeDeterministicBroadband(sampleRate: number, durationSec: number, cutoffHz?: number): Float32Array {
  const frames = Math.round(sampleRate * durationSec)
  const raw = new Float32Array(frames)
  let seed = 0x13579bdf
  for (let i = 0; i < frames; i += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    raw[i] = ((seed / 0xffffffff) * 2 - 1) * 0.4
  }
  if (!cutoffHz) return raw

  // High-order windowed-sinc brick-wall lowpass filter (127 taps)
  const taps = 127
  const half = (taps - 1) >> 1
  const fc = cutoffHz / sampleRate
  const kernel = new Float32Array(taps)
  let sum = 0
  for (let i = 0; i < taps; i += 1) {
    const n = i - half
    const sinc = n === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * n) / (Math.PI * n)
    const blackman =
      0.42 -
      0.5 * Math.cos((2 * Math.PI * i) / (taps - 1)) +
      0.08 * Math.cos((4 * Math.PI * i) / (taps - 1))
    kernel[i] = sinc * blackman
    sum += kernel[i]
  }
  for (let i = 0; i < taps; i += 1) kernel[i] /= sum

  const filtered = new Float32Array(frames)
  for (let i = 0; i < frames; i += 1) {
    let acc = 0
    for (let k = 0; k < taps; k += 1) {
      const idx = i + k - half
      if (idx >= 0 && idx < frames) acc += raw[idx] * kernel[k]
    }
    filtered[i] = acc
  }
  return filtered
}

describe("audio-studio-tools: MIME validation, routing & memory budgets", () => {
  it("resolves ?feature= aliases to the 3 core modes", () => {
    expect(resolveAudioStudioFeature("trim-edit")).toBe("trim-edit")
    expect(resolveAudioStudioFeature("waveform")).toBe("trim-edit")
    expect(resolveAudioStudioFeature("convert")).toBe("convert")
    expect(resolveAudioStudioFeature("health")).toBe("convert")
    expect(resolveAudioStudioFeature("spectrogram")).toBe("spectrogram")
    expect(resolveAudioStudioFeature("fft")).toBe("spectrogram")
    expect(resolveAudioStudioFeature("unknown")).toBe("trim-edit")
  })

  it("rejects spoofed extensions carrying non-audio or dangerous MIME types", () => {
    expect(() =>
      validateAudioFile({ name: "fake.mp3", size: 1024, type: "application/pdf" }),
    ).toThrowError(AudioStudioError)
    expect(() =>
      validateAudioFile({ name: "fake.wav", size: 1024, type: "text/plain" }),
    ).toThrowError(AudioStudioError)
    expect(() =>
      validateAudioFile({ name: "fake.flac", size: 1024, type: "image/svg+xml" }),
    ).toThrowError(AudioStudioError)
    expect(() =>
      validateAudioFile({ name: "xss.mp3", size: 1024, type: "audio/svg+xml" }),
    ).toThrowError(AudioStudioError)

    expect(isSafeAudioMime("audio/mpeg")).toBe(true)
    expect(isSafeAudioMime("audio/wav")).toBe(true)
    expect(isSafeAudioMime("audio/svg+xml")).toBe(false)
    expect(isSafeAudioMime("text/html")).toBe(false)
    expect(isSafeAudioMime("")).toBe(false)

    expect(inferExtensionFromAudioMime("audio/mpeg")).toBe("mp3")
    expect(inferExtensionFromAudioMime("audio/x-wav")).toBe("wav")
    expect(inferExtensionFromAudioMime("audio/flac")).toBe("flac")
    expect(inferExtensionFromAudioMime("audio/webm; codecs=opus")).toBe("webm")
    expect(inferExtensionFromAudioMime("audio/mp4")).toBe("m4a")
    expect(inferExtensionFromAudioMime("application/pdf")).toBe("bin")
  })

  it("allows empty or application/octet-stream MIME only when extension is supported", () => {
    expect(validateAudioFile({ name: "song.flac", size: 2048, type: "" }).extension).toBe(".flac")
    expect(
      validateAudioFile({ name: "clip.opus", size: 2048, type: "application/octet-stream" }).extension,
    ).toBe(".opus")
    expect(() =>
      validateAudioFile({ name: "doc.pdf", size: 2048, type: "" }),
    ).toThrowError(AudioStudioError)
    expect(() =>
      validateAudioFile({ name: "empty.wav", size: 0, type: "audio/wav" }),
    ).toThrowError(AudioStudioError)
    expect(() =>
      validateAudioFile({
        name: "huge.wav",
        size: AUDIO_STUDIO_LIMITS.maxInputBytes + 1,
        type: "audio/wav",
      }),
    ).toThrowError(AudioStudioError)
  })

  it("enforces decoded duration and total sample OOM budgets", () => {
    expect(() => validateDecodedAudioBudget(44100, 2, 44100 * 10)).not.toThrow()
    // > 30 minutes
    expect(() =>
      validateDecodedAudioBudget(44100, 1, 44100 * (AUDIO_STUDIO_LIMITS.maxDecodedDurationSec + 10)),
    ).toThrowError(AudioStudioError)
    // > 120M total samples (e.g. 8 channels * 16M frames)
    expect(() => validateDecodedAudioBudget(96000, 8, 16_000_000)).toThrowError(AudioStudioError)
  })

  it("parses and formats audio timestamps and normalizes trim ranges", () => {
    expect(parseAudioTimestamp("12.5")).toBe(12.5)
    expect(parseAudioTimestamp("01:23.45")).toBe(83.45)
    expect(parseAudioTimestamp("1:02:03.5")).toBe(3723.5)
    expect(parseAudioTimestamp("00:65")).toBeNull()
    expect(parseAudioTimestamp("-5")).toBeNull()
    expect(parseAudioTimestamp("abc")).toBeNull()

    expect(formatAudioTimestamp(83.45)).toBe("01:23.45")
    expect(formatAudioTimestamp(3723.5)).toBe("01:02:03.50")

    expect(normalizeAudioTrimRange(1.5, 4.5, 10)).toEqual({
      startSec: 1.5,
      endSec: 4.5,
      clipDurationSec: 3,
    })
    expect(() => normalizeAudioTrimRange(5, 5.01, 10)).toThrowError(AudioStudioError)
    expect(buildAudioOutputFileName("my track (v1).flac", "trimmed", "wav")).toBe(
      "my-track-(v1)-trimmed.wav",
    )
    expect(computeSizeComparison(1000, 400).savedPercent).toBe(60)
  })
})

describe("audio-studio-tools: DSP, acoustic metrics & WAV 16/24-bit encoding", () => {
  it("computes accurate peak, RMS, crest factor, DC offset, and clipping count", () => {
    const sr = 44100
    const n = sr // 1 second
    const sine = new Float32Array(n)
    for (let i = 0; i < n; i += 1) {
      sine[i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / sr)
    }
    const metrics = analyzeAudioMetrics([sine], sr, 176400)
    expect(metrics.durationSec).toBe(1)
    expect(metrics.sampleRate).toBe(44100)
    expect(metrics.nyquistHz).toBe(22050)
    expect(metrics.peakDbfs).toBeCloseTo(-6.02, 1)
    // RMS of 0.5 sine = 0.5 / sqrt(2) -> ~ -9.03 dBFS
    expect(metrics.rmsDbfs).toBeCloseTo(-9.03, 1)
    expect(metrics.crestFactorDb).toBeCloseTo(3.01, 1)
    expect(metrics.clippedSamples).toBe(0)

    // Clipping test
    const clipped = new Float32Array([1.0, -1.0, 0.5, 0.2])
    const clipMetrics = analyzeAudioMetrics([clipped], sr)
    expect(clipMetrics.clippedSamples).toBe(2)
    expect(clipMetrics.clippedPercent).toBe(50)
  })

  it("applies trim, mono mixdown, peak normalization, manual gain, and linear fades", () => {
    const sr = 1000
    const left = new Float32Array(2000).fill(0.25)
    const right = new Float32Array(2000).fill(0.25)

    // Trim 0.5s..1.5s (1000 frames), normalize to -1 dBFS, fade in 0.2s, fade out 0.2s, mix to mono
    const processed = processAudioChannels([left, right], sr, {
      startSec: 0.5,
      endSec: 1.5,
      normalizePeak: true,
      targetPeakDbfs: -1,
      gainDb: 0,
      fadeInSec: 0.2,
      fadeOutSec: 0.2,
      mixToMono: true,
    })

    expect(processed.channels).toHaveLength(1)
    expect(processed.channels[0].length).toBe(1000)
    // First and last samples faded to 0
    expect(processed.channels[0][0]).toBe(0)
    expect(processed.channels[0][999]).toBeCloseTo(0, 5)
    // Midpoint normalized to -1 dBFS (~0.89125)
    expect(processed.channels[0][500]).toBeCloseTo(10 ** (-1 / 20), 3)
    // Fade-in midpoint (index 100 out of 200 fade frames) = half of normalized peak
    expect(processed.channels[0][100]).toBeCloseTo(0.5 * 10 ** (-1 / 20), 3)

    // Channel upmix mono -> stereo
    const stereo = applyChannelMode(processed.channels, "stereo")
    expect(stereo).toHaveLength(2)
    expect(stereo[0][500]).toBe(stereo[1][500])
  })

  it("encodes valid 16-bit and 24-bit PCM WAV headers and exact sample values", () => {
    const chL = new Float32Array([0, 1.0, -1.0, 0.5])
    const chR = new Float32Array([0, -0.5, 0.25, 1.5]) // 1.5 clamps to 1.0

    // 16-bit WAV
    const wav16 = encodeWavPcm([chL, chR], 48000, 16)
    const view16 = new DataView(wav16.buffer)
    expect(String.fromCharCode(...wav16.slice(0, 4))).toBe("RIFF")
    expect(String.fromCharCode(...wav16.slice(8, 12))).toBe("WAVE")
    expect(String.fromCharCode(...wav16.slice(12, 16))).toBe("fmt ")
    expect(view16.getUint16(20, true)).toBe(1) // PCM
    expect(view16.getUint16(22, true)).toBe(2) // stereo
    expect(view16.getUint32(24, true)).toBe(48000)
    expect(view16.getUint16(34, true)).toBe(16)
    expect(view16.getUint32(40, true)).toBe(4 * 2 * 2)
    expect(wav16.byteLength).toBe(44 + 16)

    // Sample 1: L=1.0 -> 32767, R=-0.5 -> -16384
    expect(view16.getInt16(44 + 4, true)).toBe(32767)
    expect(view16.getInt16(44 + 6, true)).toBe(-16384)
    // Sample 2: L=-1.0 -> -32768
    expect(view16.getInt16(44 + 8, true)).toBe(-32768)
    // Sample 3: R=1.5 clamped -> 32767
    expect(view16.getInt16(44 + 14, true)).toBe(32767)

    // 24-bit WAV
    const wav24 = encodeWavPcm([chL], 44100, 24)
    const view24 = new DataView(wav24.buffer)
    expect(view24.getUint16(22, true)).toBe(1) // mono
    expect(view24.getUint32(24, true)).toBe(44100)
    expect(view24.getUint16(32, true)).toBe(3) // blockAlign = 3 bytes
    expect(view24.getUint16(34, true)).toBe(24)
    expect(view24.getUint32(40, true)).toBe(4 * 3)
    expect(wav24.byteLength).toBe(44 + 12)

    const readInt24LE = (bytes: Uint8Array, offset: number): number => {
      const raw = bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16)
      return raw & 0x800000 ? raw | ~0xffffff : raw
    }
    expect(readInt24LE(wav24, 44)).toBe(0)
    expect(readInt24LE(wav24, 47)).toBe(8388607) // +1.0
    expect(readInt24LE(wav24, 50)).toBe(-8388608) // -1.0
    expect(readInt24LE(wav24, 53)).toBe(4194304) // +0.5
  })

  it("rejects WAV encoding that exceeds maxOutputBytes before allocation", () => {
    const fakeHugeChannel = { length: 100_000_000 } as unknown as Float32Array
    expect(() => encodeWavPcm([fakeHugeChannel, fakeHugeChannel], 48000, 24)).toThrowError(
      AudioStudioError,
    )
  })
})

describe("audio-studio-tools: Radix-2 FFT accuracy & fake-lossless cutoff detection", () => {
  it("resolves exact sine wave frequency peaks and 0 dBFS amplitude in Radix-2 FFT + STFT", () => {
    const sr = 44100
    const fftSize = 2048
    const targetHz = 4410 // bin 204.8 -> peak around bin 205
    const n = sr
    const sine = new Float32Array(n)
    for (let i = 0; i < n; i += 1) {
      sine[i] = Math.sin((2 * Math.PI * targetHz * i) / sr)
    }

    const spec = computeStftSpectrogram(sine, sr, { fftSize, maxFrames: 64 })
    let maxBin = 0
    let maxDb = -Infinity
    for (let b = 0; b < spec.numBins; b += 1) {
      if (spec.p95DbByBin[b] > maxDb) {
        maxDb = spec.p95DbByBin[b]
        maxBin = b
      }
    }
    const peakHz = (maxBin * sr) / fftSize
    expect(Math.abs(peakHz - targetHz)).toBeLessThan(sr / fftSize)
    expect(maxDb).toBeGreaterThan(-2)
    expect(maxDb).toBeLessThanOrEqual(0.5)

    // Verify fftRadix2 rejects non-power-of-2
    expect(() => fftRadix2(new Float64Array(100), new Float64Array(100))).toThrowError(
      AudioStudioError,
    )
  })

  it("distinguishes full-band lossless from 16 kHz, 19 kHz, and 20 kHz brick-wall cutoffs", () => {
    const sr = 44100

    // 1. True full-band lossless (energy up to Nyquist 22.05 kHz)
    const fullband = makeDeterministicBroadband(sr, 1.2)
    const fullSpec = computeStftSpectrogram(fullband, sr, { fftSize: 2048, maxFrames: 64 })
    const fullReport = analyzeLosslessAuthenticity(fullSpec)
    expect(fullReport.verdict).toBe("likely-lossless")
    expect(fullReport.estimatedCutoffHz).toBeGreaterThanOrEqual(20800)

    // 2. 16 kHz brick-wall (128 kbps MP3 signature)
    const cut16k = makeDeterministicBroadband(sr, 1.2, 15800)
    const spec16k = computeStftSpectrogram(cut16k, sr, { fftSize: 2048, maxFrames: 64 })
    const rep16k = analyzeLosslessAuthenticity(spec16k)
    expect(rep16k.verdict).toBe("suspect-128k")
    expect(rep16k.estimatedCutoffHz).toBeGreaterThan(14800)
    expect(rep16k.estimatedCutoffHz).toBeLessThan(16800)

    // 3. 19 kHz brick-wall (192-256 kbps signature)
    const cut19k = makeDeterministicBroadband(sr, 1.2, 18800)
    const spec19k = computeStftSpectrogram(cut19k, sr, { fftSize: 2048, maxFrames: 64 })
    const rep19k = analyzeLosslessAuthenticity(spec19k)
    expect(rep19k.verdict).toBe("suspect-192-256k")
    expect(rep19k.estimatedCutoffHz).toBeGreaterThanOrEqual(16800)
    expect(rep19k.estimatedCutoffHz).toBeLessThan(19600)

    // 4. 20 kHz brick-wall (320 kbps signature)
    const cut20k = makeDeterministicBroadband(sr, 1.2, 20000)
    const spec20k = computeStftSpectrogram(cut20k, sr, { fftSize: 2048, maxFrames: 64 })
    const rep20k = analyzeLosslessAuthenticity(spec20k)
    expect(rep20k.verdict).toBe("suspect-320k")
    expect(rep20k.estimatedCutoffHz).toBeGreaterThanOrEqual(19600)
    expect(rep20k.estimatedCutoffHz).toBeLessThan(20800)

    // 5. Low sample rate (22.05 kHz -> Nyquist 11.025 kHz)
    const lowSr = makeDeterministicBroadband(22050, 1.0)
    const specLowSr = computeStftSpectrogram(lowSr, 22050, { fftSize: 1024, maxFrames: 48 })
    expect(analyzeLosslessAuthenticity(specLowSr).verdict).toBe("low-sample-rate")

    // 6. Pure 440 Hz tone (insufficient high-frequency broadband content -> inconclusive)
    const pure440 = new Float32Array(sr)
    for (let i = 0; i < sr; i += 1) pure440[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr)
    const spec440 = computeStftSpectrogram(pure440, sr, { fftSize: 2048, maxFrames: 48 })
    expect(analyzeLosslessAuthenticity(spec440).verdict).toBe("inconclusive")
  })

  it("generates playable demo WAV files and valid colormap LUTs", () => {
    const fullFile = generateDemoAudioWav("fullband", 0.5)
    const cutFile = generateDemoAudioWav("cutoff-16k", 0.5)
    expect(fullFile.type).toBe("audio/wav")
    expect(fullFile.size).toBeGreaterThan(44)
    expect(cutFile.name).toContain("16khz")

    for (const map of ["magma", "viridis", "grayscale"] as const) {
      const lut = buildColormapLut(map)
      expect(lut.length).toBe(256 * 3)
    }
  })

  it("maintains 100% ZH/EN translation key and placeholder parity for audioStudio", () => {
    const zhKeys = Object.keys(zhAudioStudio).sort()
    const enDict = en.audioStudio as Record<string, string>
    const enKeys = Object.keys(enDict).sort()
    expect(enKeys).toEqual(zhKeys)

    const extractPlaceholders = (s: string) => (s.match(/\{[a-zA-Z0-9_]+\}/g) ?? []).sort()
    for (const key of zhKeys) {
      const zhVal = (zhAudioStudio as Record<string, string>)[key]
      const enVal = enDict[key]
      expect(extractPlaceholders(enVal), `placeholder mismatch for key "${key}"`).toEqual(
        extractPlaceholders(zhVal),
      )
    }
  })
})
