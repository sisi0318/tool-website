import {
  analyzeLosslessAuthenticity,
  computeStftSpectrogram,
  type FftSizeOption,
  type LosslessAuthenticityReport,
  type SpectrogramData,
} from "../lib/audio-studio-tools"
import { serveWorkerTask } from "../lib/worker-task"

export interface AudioSpectrogramWorkerRequest {
  monoSamples: Float32Array
  sampleRate: number
  fftSize: FftSizeOption
  maxFrames: number
}

export interface AudioSpectrogramWorkerResponse {
  spectrogram: SpectrogramData
  report: LosslessAuthenticityReport
  elapsedMs: number
}

serveWorkerTask<AudioSpectrogramWorkerRequest, AudioSpectrogramWorkerResponse>(
  async (request, progress) => {
    const started = performance.now()
    const spectrogram = computeStftSpectrogram(request.monoSamples, request.sampleRate, {
      fftSize: request.fftSize,
      maxFrames: request.maxFrames,
      onProgress: (pct) => progress(Math.min(95, pct)),
    })
    const report = analyzeLosslessAuthenticity(spectrogram)
    progress(100)
    return {
      spectrogram,
      report,
      elapsedMs: Math.max(1, Math.round(performance.now() - started)),
    }
  },
  {
    transfer: (response) => [
      response.spectrogram.magnitudesDb.buffer,
      response.spectrogram.meanDbByBin.buffer,
      response.spectrogram.p95DbByBin.buffer,
    ],
  },
)
