import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import AudioStudioPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import * as audioStudioClient from "@/lib/audio-studio-client"
import {
  AudioStudioError,
  analyzeAudioMetrics,
  analyzeLosslessAuthenticity,
  computeStftSpectrogram,
} from "@/lib/audio-studio-tools"
import * as toolTransferModule from "@/lib/tool-transfer"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/audio-studio",
}))

vi.mock("@/hooks/use-translations", () => ({
  useTranslations: (namespace: string, inlineDict?: Record<string, string>) => {
    const sharedBucket = (zh as Record<string, unknown>)[namespace] as
      | Record<string, string>
      | undefined
    return (key: string) => inlineDict?.[key] ?? sharedBucket?.[key] ?? key
  },
}))

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }))

vi.mock("wavesurfer.js", () => ({
  default: {
    create: vi.fn(() => ({
      on: vi.fn(),
      destroy: vi.fn(),
      playPause: vi.fn(),
      play: vi.fn(),
      setTime: vi.fn(),
      zoom: vi.fn(),
    })),
  },
}))

vi.mock("wavesurfer.js/dist/plugins/regions.esm.js", () => ({
  default: {
    create: vi.fn(() => ({
      on: vi.fn(),
      clearRegions: vi.fn(),
      addRegion: vi.fn(() => ({
        start: 0,
        end: 4,
        setOptions: vi.fn(),
        play: vi.fn(),
      })),
    })),
  },
}))

function activateTab(tabElement: HTMLElement) {
  fireEvent.mouseDown(tabElement, { button: 0, ctrlKey: false })
  fireEvent.click(tabElement)
}

function makeMockAudioFile(name = "sample.wav", sizeBytes = 4096, type = "audio/wav"): File {
  return new File([new Uint8Array(sizeBytes)], name, { type })
}

function makeMockDecodedAsset(
  overrides: Partial<audioStudioClient.DecodedAudioAsset> = {},
): audioStudioClient.DecodedAudioAsset {
  const sr = 44100
  const frames = sr * 4
  const ch = new Float32Array(frames)
  for (let i = 0; i < frames; i += 1) {
    ch[i] = 0.4 * Math.sin((2 * Math.PI * 1000 * i) / sr)
  }
  const channels = [ch, new Float32Array(ch)]
  const metrics = analyzeAudioMetrics(channels, sr, 705_644)
  return {
    fileName: "sample.wav",
    fileSize: 705_644,
    mimeType: "audio/wav",
    containerLabel: "WAVE",
    codecLabel: "PCM-S16",
    sampleRate: sr,
    numberOfChannels: 2,
    lengthFrames: frames,
    durationSec: 4,
    channels,
    metrics,
    ...overrides,
  }
}

beforeEach(() => {
  window.history.replaceState(null, "", "/tools/audio-studio")

  if (typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => {}
  }
  if (typeof Element.prototype.hasPointerCapture !== "function") {
    Element.prototype.hasPointerCapture = () => false
  }
  if (typeof Element.prototype.releasePointerCapture !== "function") {
    Element.prototype.releasePointerCapture = () => {}
  }

  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:audio-studio-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:audio-studio-test")
  }
  if (typeof URL.revokeObjectURL !== "function") {
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: () => {},
    })
  } else {
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
  }

  vi.spyOn(audioStudioClient, "probeAudioEncoderCapabilities").mockResolvedValue({
    wav16: true,
    wav24: true,
    m4a: false,
    webm: false,
    flac: false,
    hasWebCodecsAudioEncoder: false,
  })
  vi.spyOn(audioStudioClient, "renderSpectrogramToCanvas").mockImplementation(() => {})
})

afterEach(() => {
  toolTransfers.clear()
  vi.restoreAllMocks()
})

describe("AudioStudioPage", () => {
  it("supports ?feature= deep links across all 3 modes with unique data-primary-input", async () => {
    window.history.replaceState(null, "", "/tools/audio-studio?feature=spectrogram")
    const { unmount } = render(
      <main>
        <AudioStudioPage />
      </main>,
    )

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "FFT 频谱与鉴真" })).toHaveAttribute(
        "aria-selected",
        "true",
      )
    })
    expect(document.querySelectorAll("main [data-primary-input]").length).toBe(1)
    expect(findPrimaryField(document)).toBe(screen.getByLabelText("动态范围 (dB, 60–120)"))

    activateTab(screen.getByRole("tab", { name: "波形裁剪与响度" }))
    expect(document.querySelectorAll("main [data-primary-input]").length).toBe(1)
    expect(findPrimaryField(document)).toBe(screen.getByLabelText("开始时间 (MM:SS.dd)"))

    activateTab(screen.getByRole("tab", { name: "体检与格式转换" }))
    expect(document.querySelectorAll("main [data-primary-input]").length).toBe(1)
    expect(findPrimaryField(document)).toBe(screen.getByLabelText("导出文件名前缀"))

    // WAV fallback badge when WebCodecs audio encoders are unavailable
    expect(await screen.findByText("WAV 保底模式（WebCodecs 受限）")).toBeInTheDocument()

    unmount()

    window.history.replaceState(null, "", "/tools/audio-studio?feature=convert")
    render(
      <main>
        <AudioStudioPage />
      </main>,
    )
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "体检与格式转换" })).toHaveAttribute(
        "aria-selected",
        "true",
      )
    })
  })

  it("unwraps useIncomingInput safely and rejects non-audio or empty-MIME raw Blobs", async () => {
    const decodeSpy = vi
      .spyOn(audioStudioClient, "decodeAudioFile")
      .mockResolvedValue(makeMockDecodedAsset({ fileName: "handoff.flac" }))

    const validId = toolTransfers.put(
      makeMockAudioFile("handoff.flac", 2048, "audio/flac"),
      "video-studio",
    )
    window.history.replaceState(null, "", `/tools/audio-studio#handoff=${validId}`)

    render(
      <main>
        <AudioStudioPage />
      </main>,
    )

    expect(await screen.findByText(/已接收传入音频「handoff.flac」/)).toBeInTheDocument()
    expect(decodeSpy).toHaveBeenCalledTimes(1)

    // Raw non-audio Blob (application/pdf) must be rejected without spoofing .wav/.mp3
    const receiveSpy = vi.spyOn(toolTransferModule, "receiveTransfer")
    receiveSpy.mockResolvedValueOnce({
      value: new Blob([new Uint8Array(128)], { type: "application/pdf" }),
      valueType: "bytes",
      source: "pdf",
    })
    window.history.replaceState(null, "", "/tools/audio-studio#handoff=raw-pdf-blob")
    fireEvent(window, new HashChangeEvent("hashchange"))
    expect(await screen.findByRole("alert")).toHaveTextContent("不支持的音频格式或 MIME 类型")
    expect(decodeSpy).toHaveBeenCalledTimes(1)

    // Raw empty-MIME Blob must also be rejected
    receiveSpy.mockResolvedValueOnce({
      value: new Blob([new Uint8Array(128)], { type: "" }),
      valueType: "bytes",
      source: "compression",
    })
    window.history.replaceState(null, "", "/tools/audio-studio#handoff=raw-empty-blob")
    fireEvent(window, new HashChangeEvent("hashchange"))
    expect(await screen.findByRole("alert")).toHaveTextContent("不支持的音频格式或 MIME 类型")
    expect(decodeSpy).toHaveBeenCalledTimes(1)

    // Raw valid audio/webm Blob is accepted with inferred .webm extension
    decodeSpy.mockResolvedValueOnce(makeMockDecodedAsset({ fileName: "incoming-audio.webm" }))
    receiveSpy.mockResolvedValueOnce({
      value: new Blob([new Uint8Array(256)], { type: "audio/webm" }),
      valueType: "bytes",
      source: "video-studio",
    })
    window.history.replaceState(null, "", "/tools/audio-studio#handoff=raw-webm-blob")
    fireEvent(window, new HashChangeEvent("hashchange"))
    expect(await screen.findByText(/已接收传入音频「incoming-audio.webm」/)).toBeInTheDocument()
    expect(decodeSpy).toHaveBeenCalledTimes(2)
  })

  it("preserves loaded audio & export result on invalid file selection and cleans up on decode cancel", async () => {
    let rejectDecode: ((reason?: unknown) => void) | undefined
    const decodeSpy = vi.spyOn(audioStudioClient, "decodeAudioFile").mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectDecode = reject
        }),
    )

    const { container } = render(
      <main>
        <AudioStudioPage />
      </main>,
    )

    // 1. Cancel during decode -> cleans up sourceFile back to dropzone
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(fileInput, { target: { files: [makeMockAudioFile("slow.wav")] } })
    const cancelBtn = await screen.findByRole("button", { name: "取消处理" })
    fireEvent.click(cancelBtn)
    rejectDecode?.(new AudioStudioError("cancelled"))

    expect(await screen.findByText("已取消当前音频处理任务。")).toBeInTheDocument()
    expect(screen.getByText("拖入或点击选择本地音频文件")).toBeInTheDocument()

    // 2. Load valid audio + produce trimmed export, then try loading a spoofed fake.mp3 (application/pdf)
    const asset = makeMockDecodedAsset({ fileName: "good.wav" })
    decodeSpy.mockResolvedValueOnce(asset)
    vi.spyOn(audioStudioClient, "renderAndEncodeAudio").mockResolvedValueOnce({
      file: makeMockAudioFile("good-trimmed.wav", 2048, "audio/wav"),
      mimeType: "audio/wav",
      format: "wav-16",
      originalBytes: asset.fileSize,
      outputBytes: 352_844,
      durationSec: 2,
      sampleRate: 44100,
      numberOfChannels: 2,
      elapsedMs: 42,
      metrics: asset.metrics,
    })

    const input2 = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input2, { target: { files: [makeMockAudioFile("good.wav")] } })
    expect(await screen.findByText("good.wav")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "处理并导出音频" }))
    expect(await screen.findByRole("link", { name: "下载处理音频" })).toBeInTheDocument()

    // Select spoofed fake.mp3 via replace input -> alert shown, existing audio & download preserved!
    const replaceInput = container.querySelector('input[type="file"]') as HTMLInputElement
    const spoofed = new File([new Uint8Array(64)], "fake.mp3", { type: "application/pdf" })
    fireEvent.change(replaceInput, { target: { files: [spoofed] } })

    expect(await screen.findByRole("alert")).toHaveTextContent("不支持的音频格式或 MIME 类型")
    expect(screen.getByText("good.wav")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "下载处理音频" })).toBeInTheDocument()
  })

  it("runs all 3 modes with distinct SendToMenu sources and invalidates stale results on edit", async () => {
    const asset = makeMockDecodedAsset({ fileName: "master.flac" })
    vi.spyOn(audioStudioClient, "decodeAudioFile").mockResolvedValue(asset)
    vi.spyOn(audioStudioClient, "renderAndEncodeAudio").mockImplementation(async (_a, opts) => ({
      file: makeMockAudioFile(
        `${opts.filePrefix || "master"}-${opts.outputSuffix}.wav`,
        3000,
        "audio/wav",
      ),
      mimeType: "audio/wav",
      format: opts.format,
      originalBytes: asset.fileSize,
      outputBytes: 300_000,
      durationSec: 2.5,
      sampleRate: 44100,
      numberOfChannels: 2,
      elapsedMs: 35,
      metrics: asset.metrics,
    }))

    const miniSpec = computeStftSpectrogram(asset.channels[0].subarray(0, 8192), 44100, {
      fftSize: 1024,
      maxFrames: 16,
    })
    const miniReport = analyzeLosslessAuthenticity(miniSpec)
    vi.spyOn(audioStudioClient, "analyzeAudioSpectrogram").mockResolvedValue({
      spectrogram: miniSpec,
      report: miniReport,
      elapsedMs: 18,
    })
    vi.spyOn(audioStudioClient, "exportSpectrogramPng").mockResolvedValue(
      new File([new Uint8Array(512)], "master-spectrogram-44.1kHz.png", { type: "image/png" }),
    )

    const { container } = render(
      <main>
        <AudioStudioPage />
      </main>,
    )

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(fileInput, {
      target: { files: [makeMockAudioFile("master.flac", 4096, "audio/flac")] },
    })
    expect(await screen.findByText("master.flac")).toBeInTheDocument()

    const seenSources: string[] = []

    // Mode 1: Trim & DSP
    fireEvent.click(screen.getByRole("button", { name: "处理并导出音频" }))
    expect(await screen.findByRole("link", { name: "下载处理音频" })).toBeInTheDocument()
    seenSources.push(
      screen
        .getByRole("button", { name: "继续处理 · 音频工坊 · 波形裁剪产物" })
        .getAttribute("aria-label")!,
    )

    // Changing trim start invalidates stale trimmed result
    fireEvent.change(screen.getByLabelText("开始时间 (MM:SS.dd)"), {
      target: { value: "00:01.00" },
    })
    expect(screen.queryByRole("link", { name: "下载处理音频" })).not.toBeInTheDocument()

    // Mode 2: Convert
    activateTab(screen.getByRole("tab", { name: "体检与格式转换" }))
    expect(screen.getByText("音频声学体检报告")).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText("导出文件名前缀"), { target: { value: "podcast" } })
    fireEvent.click(screen.getByRole("button", { name: "开始格式转换" }))
    const convertDownload = await screen.findByRole("link", { name: "下载转换音频" })
    expect(convertDownload).toHaveAttribute("download", "podcast-converted.wav")
    seenSources.push(
      screen
        .getByRole("button", { name: "继续处理 · 音频工坊 · 格式转换产物" })
        .getAttribute("aria-label")!,
    )

    // Mode 3: Spectrogram + HD PNG Export + distinct image SendToMenu
    activateTab(screen.getByRole("tab", { name: "FFT 频谱与鉴真" }))
    fireEvent.click(screen.getByRole("button", { name: "生成 / 刷新频谱图" }))
    expect(await screen.findByText("假无损高频截断分析结果")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "导出高清频谱图 PNG" }))
    expect(await screen.findByRole("link", { name: "下载频谱图 PNG" })).toBeInTheDocument()
    seenSources.push(
      screen
        .getByRole("button", { name: "继续处理 · 音频工坊 · FFT 频谱图 PNG" })
        .getAttribute("aria-label")!,
    )

    // All 3 SendToMenu sources are distinct
    expect(new Set(seenSources).size).toBe(3)
  })
})
