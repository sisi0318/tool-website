import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import VideoStudioPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import * as toolTransferModule from "@/lib/tool-transfer"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"
import * as videoStudioClient from "@/lib/video-studio-client"
import { VideoStudioError, type VideoMetadata } from "@/lib/video-studio-tools"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/video-studio",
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

function activateTab(tabElement: HTMLElement) {
  fireEvent.mouseDown(tabElement, { button: 0, ctrlKey: false })
  fireEvent.click(tabElement)
}

function makeMockMetadata(overrides: Partial<VideoMetadata> = {}): VideoMetadata {
  return {
    fileName: "demo.mp4",
    fileSize: 4_000_000,
    containerName: "MP4",
    mimeType: "video/mp4",
    durationSec: 12.5,
    width: 1920,
    height: 1080,
    codedWidth: 1920,
    codedHeight: 1080,
    rotation: 0,
    frameRate: 30,
    videoCodec: "avc",
    videoCodecFull: "avc1.640028",
    videoBitrateBps: 2_560_000,
    hasAudio: true,
    audioCodec: "aac",
    audioSampleRate: 48000,
    audioChannels: 2,
    audioBitrateBps: 128_000,
    canDecodeVideo: true,
    canDecodeAudio: true,
    ...overrides,
  }
}

function makeMockVideoFile(name = "demo.mp4", sizeBytes = 4096): File {
  return new File([new Uint8Array(sizeBytes)], name, { type: "video/mp4" })
}

const originalWebCodecs = {
  VideoDecoder: (globalThis as Record<string, unknown>).VideoDecoder,
  VideoEncoder: (globalThis as Record<string, unknown>).VideoEncoder,
  VideoFrame: (globalThis as Record<string, unknown>).VideoFrame,
  AudioDecoder: (globalThis as Record<string, unknown>).AudioDecoder,
  AudioEncoder: (globalThis as Record<string, unknown>).AudioEncoder,
  AudioData: (globalThis as Record<string, unknown>).AudioData,
}

function setWebCodecsGlobals(enabled: boolean) {
  const keys = [
    "VideoDecoder",
    "VideoEncoder",
    "VideoFrame",
    "AudioDecoder",
    "AudioEncoder",
    "AudioData",
  ] as const
  for (const key of keys) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: enabled ? function MockWebCodecsApi() {} : undefined,
    })
  }
}

beforeEach(() => {
  window.history.replaceState(null, "", "/tools/video-studio")
  setWebCodecsGlobals(true)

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
      value: () => "blob:video-studio-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:video-studio-test")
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
})

afterEach(() => {
  toolTransfers.clear()
  vi.restoreAllMocks()
  for (const [key, val] of Object.entries(originalWebCodecs)) {
    if (val === undefined) {
      delete (globalThis as Record<string, unknown>)[key]
    } else {
      Object.defineProperty(globalThis, key, {
        configurable: true,
        writable: true,
        value: val,
      })
    }
  }
})

describe("VideoStudioPage", () => {
  it("supports ?feature= deep linking across all 4 modes and enforces unique data-primary-input", async () => {
    window.history.replaceState(null, "", "/tools/video-studio?feature=to-gif")
    const { unmount } = render(
      <main>
        <VideoStudioPage />
      </main>,
    )

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "视频转 GIF" })).toHaveAttribute(
        "aria-selected",
        "true",
      )
    })
    expect(document.querySelectorAll("main [data-primary-input]").length).toBe(1)
    expect(findPrimaryField(document)).toBe(screen.getByLabelText("开始时间 (MM:SS.dd)"))

    // Switch through all 4 tabs and assert unique primary input on each
    activateTab(screen.getByRole("tab", { name: "视频裁剪" }))
    expect(document.querySelectorAll("main [data-primary-input]").length).toBe(1)
    expect(findPrimaryField(document)).toBe(screen.getByLabelText("开始时间 (MM:SS.dd)"))

    activateTab(screen.getByRole("tab", { name: "硬件压缩缩放" }))
    expect(document.querySelectorAll("main [data-primary-input]").length).toBe(1)
    expect(findPrimaryField(document)).toBe(screen.getByLabelText("自定义宽度 (px)"))

    activateTab(screen.getByRole("tab", { name: "静音与提音轨" }))
    expect(document.querySelectorAll("main [data-primary-input]").length).toBe(1)
    expect(findPrimaryField(document)).toBe(screen.getByLabelText("导出文件名前缀"))

    unmount()

    // Direct ?feature=compress deep link
    window.history.replaceState(null, "", "/tools/video-studio?feature=compress")
    render(
      <main>
        <VideoStudioPage />
      </main>,
    )
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "硬件压缩缩放" })).toHaveAttribute(
        "aria-selected",
        "true",
      )
    })
  })

  it("shows graceful WebCodecs degradation banner when WebCodecs APIs are missing", async () => {
    setWebCodecsGlobals(false)

    render(
      <main>
        <VideoStudioPage />
      </main>,
    )

    expect(await screen.findByText("当前浏览器不支持完整 WebCodecs API")).toBeInTheDocument()
    expect(screen.getByText(/VideoDecoder/)).toBeInTheDocument()
    expect(screen.getByText("WebCodecs 受限模式")).toBeInTheDocument()
  })

  it("unwraps useIncomingInput transfer.value, validates video MIME/size, and rejects invalid transfers", async () => {
    const probeSpy = vi
      .spyOn(videoStudioClient, "probeVideoFile")
      .mockResolvedValue(makeMockMetadata({ fileName: "handoff.mp4" }))

    const validFile = makeMockVideoFile("handoff.mp4")
    const validId = toolTransfers.put(validFile, "compression")
    window.history.replaceState(null, "", `/tools/video-studio#handoff=${validId}`)

    render(
      <main>
        <VideoStudioPage />
      </main>,
    )

    expect(await screen.findByText(/已接收传入视频「handoff.mp4」/)).toBeInTheDocument()
    expect(await screen.findByText("1920 × 1080")).toBeInTheDocument()
    expect(probeSpy).toHaveBeenCalledTimes(1)

    // Invalid non-video text transfer -> rejected with alert
    const badId = toolTransfers.put("not-a-video-string", "json")
    window.history.replaceState(null, "", `/tools/video-studio#handoff=${badId}`)
    fireEvent(window, new HashChangeEvent("hashchange"))

    expect(await screen.findByRole("alert")).toHaveTextContent("不支持的视频封装格式")

    // Raw Blob with non-video MIME (application/pdf) or empty MIME must be rejected (no .mp4 spoofing)
    const receiveSpy = vi.spyOn(toolTransferModule, "receiveTransfer")
    receiveSpy.mockResolvedValueOnce({
      value: new Blob([new Uint8Array(64)], { type: "application/pdf" }),
      valueType: "bytes",
      source: "pdf",
    })
    window.history.replaceState(null, "", "/tools/video-studio#handoff=raw-pdf-blob")
    fireEvent(window, new HashChangeEvent("hashchange"))
    expect(await screen.findByRole("alert")).toHaveTextContent("不支持的视频封装格式")
    expect(probeSpy).toHaveBeenCalledTimes(1)

    receiveSpy.mockResolvedValueOnce({
      value: new Blob([new Uint8Array(64)], { type: "" }),
      valueType: "bytes",
      source: "compression",
    })
    window.history.replaceState(null, "", "/tools/video-studio#handoff=raw-empty-mime-blob")
    fireEvent(window, new HashChangeEvent("hashchange"))
    expect(await screen.findByRole("alert")).toHaveTextContent("不支持的视频封装格式")
    expect(probeSpy).toHaveBeenCalledTimes(1)

    // Raw Blob with valid video/webm MIME is accepted with inferred .webm extension
    probeSpy.mockResolvedValueOnce(
      makeMockMetadata({ fileName: "incoming-video.webm", containerName: "WebM" }),
    )
    receiveSpy.mockResolvedValueOnce({
      value: new Blob([new Uint8Array(256)], { type: "video/webm" }),
      valueType: "bytes",
      source: "compression",
    })
    window.history.replaceState(null, "", "/tools/video-studio#handoff=raw-webm-blob")
    fireEvent(window, new HashChangeEvent("hashchange"))
    expect(await screen.findByText(/已接收传入视频「incoming-video.webm」/)).toBeInTheDocument()
    expect(probeSpy).toHaveBeenCalledTimes(2)
    receiveSpy.mockRestore()
  })

  it("preserves existing loaded video & result when a rejected file is selected, and cleans up sourceFile when probe is cancelled", async () => {
    // 1. Probe cancel cleanup: cancelling during probe resets sourceFile back to clean empty dropzone
    let rejectProbe: ((reason?: unknown) => void) | undefined
    const probeSpy = vi.spyOn(videoStudioClient, "probeVideoFile").mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectProbe = reject
        }),
    )

    const { container } = render(
      <main>
        <VideoStudioPage />
      </main>,
    )

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(fileInput, { target: { files: [makeMockVideoFile("slow-probe.mp4")] } })
    const cancelBtn = await screen.findByRole("button", { name: "取消处理" })
    fireEvent.click(cancelBtn)
    rejectProbe?.(new VideoStudioError("cancelled"))

    expect(await screen.findByText("已取消当前视频处理任务。")).toBeInTheDocument()
    expect(screen.getByText("拖入或点击选择本地视频文件")).toBeInTheDocument()

    // 2. Load valid video and produce a trimmed result, then reject an incoming spoofed .mp4 with application/pdf MIME
    probeSpy.mockResolvedValueOnce(makeMockMetadata({ fileName: "good.mp4" }))
    vi.spyOn(videoStudioClient, "trimVideo").mockResolvedValueOnce({
      file: new File([new Uint8Array(500)], "good-trimmed.mp4", { type: "video/mp4" }),
      mimeType: "video/mp4",
      originalBytes: 4_000_000,
      outputBytes: 1_000_000,
      elapsedMs: 60,
      width: 1920,
      height: 1080,
      durationSec: 4,
      codecLabel: "AVC",
    })

    const input2 = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input2, { target: { files: [makeMockVideoFile("good.mp4")] } })
    expect(await screen.findByText("1920 × 1080")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "开始裁剪导出" }))
    expect(await screen.findByRole("link", { name: "下载裁剪视频" })).toBeInTheDocument()

    // Attempt to load a spoofed fake.mp4 (application/pdf) via file input -> rejected without wiping existing trim result!
    const input3 = container.querySelector('input[type="file"]') as HTMLInputElement
    const spoofedFile = new File([new Uint8Array(128)], "fake.mp4", { type: "application/pdf" })
    fireEvent.change(input3, { target: { files: [spoofedFile] } })

    expect(await screen.findByRole("alert")).toHaveTextContent("不支持的视频封装格式")
    expect(screen.getByRole("link", { name: "下载裁剪视频" })).toBeInTheDocument()
    expect(screen.getByText("1920 × 1080")).toBeInTheDocument()
  })

  it("runs all 4 modes with distinct SendToMenu sources, handles silent-video audio warning, and invalidates stale results", async () => {
    vi.spyOn(videoStudioClient, "probeVideoFile").mockResolvedValue(makeMockMetadata())
    vi.spyOn(videoStudioClient, "trimVideo").mockResolvedValue({
      file: new File([new Uint8Array(1000)], "demo-trimmed.mp4", { type: "video/mp4" }),
      mimeType: "video/mp4",
      originalBytes: 4_000_000,
      outputBytes: 1_500_000,
      elapsedMs: 120,
      width: 1920,
      height: 1080,
      durationSec: 5,
      codecLabel: "AVC",
    })
    vi.spyOn(videoStudioClient, "compressVideo").mockResolvedValue({
      file: new File([new Uint8Array(800)], "demo-compressed.mp4", { type: "video/mp4" }),
      mimeType: "video/mp4",
      originalBytes: 4_000_000,
      outputBytes: 900_000,
      elapsedMs: 310,
      width: 1280,
      height: 720,
      durationSec: 12.5,
      codecLabel: "AVC",
    })
    vi.spyOn(videoStudioClient, "processVideoAudio").mockResolvedValue({
      file: new File([new Uint8Array(600)], "demo-audio.m4a", { type: "audio/mp4" }),
      mimeType: "audio/mp4",
      originalBytes: 4_000_000,
      outputBytes: 320_000,
      elapsedMs: 95,
      codecLabel: "AAC",
    })
    vi.spyOn(videoStudioClient, "convertVideoToGif").mockResolvedValue({
      file: new File([new Uint8Array(900)], "demo-clip.gif", { type: "image/gif" }),
      mimeType: "image/gif",
      originalBytes: 4_000_000,
      outputBytes: 650_000,
      elapsedMs: 420,
      width: 480,
      height: 270,
      durationSec: 6,
      frameCount: 60,
      codecLabel: "GIF89a",
    })

    const { container } = render(
      <main>
        <VideoStudioPage />
      </main>,
    )

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(fileInput, { target: { files: [makeMockVideoFile("demo.mp4")] } })
    expect(await screen.findByText("1920 × 1080")).toBeInTheDocument()

    const seenSources: string[] = []

    // 1. Trim
    fireEvent.click(screen.getByRole("button", { name: "开始裁剪导出" }))
    expect(await screen.findByRole("link", { name: "下载裁剪视频" })).toBeInTheDocument()
    seenSources.push(
      screen.getByRole("button", { name: "继续处理 · 视频工坊 · 裁剪导出视频" }).getAttribute("aria-label")!,
    )

    // Changing trim start invalidates stale trimmed result
    fireEvent.change(screen.getByLabelText("开始时间 (MM:SS.dd)"), {
      target: { value: "00:02.00" },
    })
    expect(screen.queryByRole("link", { name: "下载裁剪视频" })).not.toBeInTheDocument()

    // 2. Compress
    activateTab(screen.getByRole("tab", { name: "硬件压缩缩放" }))
    fireEvent.click(screen.getByRole("button", { name: "开始硬件压缩" }))
    expect(await screen.findByRole("link", { name: "下载压缩视频" })).toBeInTheDocument()
    seenSources.push(
      screen.getByRole("button", { name: "继续处理 · 视频工坊 · 硬件压缩视频" }).getAttribute("aria-label")!,
    )

    // 3. Audio extract
    activateTab(screen.getByRole("tab", { name: "静音与提音轨" }))
    fireEvent.click(screen.getByRole("radio", { name: "提取独立音频轨道" }))
    fireEvent.click(screen.getByRole("button", { name: "提取音频并导出" }))
    expect(await screen.findByRole("link", { name: "下载提取音频" })).toBeInTheDocument()
    seenSources.push(
      screen.getByRole("button", { name: "继续处理 · 视频工坊 · 提取音轨产物" }).getAttribute("aria-label")!,
    )

    // 4. Video to GIF
    activateTab(screen.getByRole("tab", { name: "视频转 GIF" }))
    fireEvent.click(screen.getByRole("button", { name: "生成动态 GIF" }))
    expect(await screen.findByRole("link", { name: "下载 GIF 动图" })).toBeInTheDocument()
    seenSources.push(
      screen.getByRole("button", { name: "继续处理 · 视频工坊 · 视频转 GIF 成品" }).getAttribute("aria-label")!,
    )

    // All 4 SendToMenu sources are distinct
    expect(new Set(seenSources).size).toBe(4)

    // Load silent video -> audio tab shows explicit no-audio warning and disables extract button
    vi.spyOn(videoStudioClient, "probeVideoFile").mockResolvedValueOnce(
      makeMockMetadata({ fileName: "silent.mp4", hasAudio: false, audioCodec: null }),
    )
    const replaceInput = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(replaceInput, { target: { files: [makeMockVideoFile("silent.mp4")] } })
    expect(await screen.findByText("无音轨（静音视频）")).toBeInTheDocument()

    activateTab(screen.getByRole("tab", { name: "静音与提音轨" }))
    expect(screen.getByText("当前视频不包含音频轨道")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "提取音频并导出" })).toBeDisabled()
  })

  it("aborts superseded in-flight export without leaking notices, while honoring explicit Cancel button", async () => {
    vi.spyOn(videoStudioClient, "probeVideoFile").mockResolvedValue(makeMockMetadata())

    let capturedSignal: AbortSignal | undefined
    let capturedProgress:
      | ((p: { percent: number; stage: videoStudioClient.VideoStudioProgressStage }) => void)
      | undefined
    let rejectInFlight: ((reason?: unknown) => void) | undefined

    vi.spyOn(videoStudioClient, "compressVideo").mockImplementation((_file, _meta, _opts, ctx) => {
      capturedSignal = ctx?.signal
      capturedProgress = ctx?.onProgress
      return new Promise((_resolve, reject) => {
        rejectInFlight = reject
      })
    })

    const { container } = render(
      <main>
        <VideoStudioPage />
      </main>,
    )

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(fileInput, { target: { files: [makeMockVideoFile("demo.mp4")] } })
    await screen.findByText("1920 × 1080")

    activateTab(screen.getByRole("tab", { name: "硬件压缩缩放" }))
    fireEvent.click(screen.getByRole("button", { name: "开始硬件压缩" }))
    expect(await screen.findByRole("button", { name: "取消处理" })).toBeInTheDocument()
    expect(capturedSignal?.aborted).toBe(false)

    // Supersede by editing custom width -> aborts old task silently without leaking cancel/error banners
    fireEvent.change(screen.getByLabelText("自定义宽度 (px)"), { target: { value: "960" } })
    expect(capturedSignal?.aborted).toBe(true)

    capturedProgress?.({ percent: 77, stage: "convert" })
    rejectInFlight?.(new VideoStudioError("cancelled"))

    await waitFor(() => {
      expect(screen.queryByText("已取消当前视频处理任务。")).not.toBeInTheDocument()
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    })

    // Start second job and click explicit Cancel button -> shows cancelledNotice cleanly
    fireEvent.click(screen.getByRole("button", { name: "开始硬件压缩" }))
    const cancelBtn = await screen.findByRole("button", { name: "取消处理" })
    fireEvent.click(cancelBtn)
    rejectInFlight?.(new VideoStudioError("cancelled"))

    expect(await screen.findByText("已取消当前视频处理任务。")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("supports audio mute sub-mode with distinct SendToMenu source, cue-point capture, and GIF budget guard", async () => {
    vi.spyOn(videoStudioClient, "probeVideoFile").mockResolvedValue(
      makeMockMetadata({ durationSec: 45, width: 1280, height: 720 }),
    )
    vi.spyOn(videoStudioClient, "processVideoAudio").mockResolvedValue({
      file: new File([new Uint8Array(700)], "demo-muted.mp4", { type: "video/mp4" }),
      mimeType: "video/mp4",
      originalBytes: 4_000_000,
      outputBytes: 3_500_000,
      elapsedMs: 85,
      width: 1280,
      height: 720,
      codecLabel: "MP4",
    })

    const { container } = render(
      <main>
        <VideoStudioPage />
      </main>,
    )

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(fileInput, { target: { files: [makeMockVideoFile("long-demo.mp4")] } })
    expect(await screen.findByText("1280 × 720")).toBeInTheDocument()

    // Capture cue point on Trim tab
    const videoEl = container.querySelector("video") as HTMLVideoElement
    Object.defineProperty(videoEl, "currentTime", { configurable: true, writable: true, value: 3.25 })
    fireEvent.timeUpdate(videoEl)
    fireEvent.click(screen.getByRole("button", { name: "设为起点" }))
    expect(screen.getByLabelText("开始时间 (MM:SS.dd)")).toHaveValue("00:03.25")

    // Audio mute sub-mode with custom filename prefix
    activateTab(screen.getByRole("tab", { name: "静音与提音轨" }))
    fireEvent.change(screen.getByLabelText("导出文件名前缀"), { target: { value: "clean-clip" } })
    fireEvent.click(screen.getByRole("button", { name: "移除音轨并导出" }))
    const mutedLink = await screen.findByRole("link", { name: "下载静音视频" })
    expect(mutedLink).toHaveAttribute("download", "clean-clip-muted.mp4")
    expect(
      screen.getByRole("button", { name: "继续处理 · 视频工坊 · 静音视频产物" }),
    ).toBeInTheDocument()

    // GIF tab budget guard: setting end to 00:40.00 exceeds 30s limit -> disables Generate button
    activateTab(screen.getByRole("tab", { name: "视频转 GIF" }))
    fireEvent.change(screen.getByLabelText("结束时间 (MM:SS.dd)"), {
      target: { value: "00:40.00" },
    })
    expect(screen.getByText(/超出安全预算限制/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "生成动态 GIF" })).toBeDisabled()
  })
})
