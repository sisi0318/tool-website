import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import GifStudioPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import * as gifStudioClient from "@/lib/gif-studio-client"
import { encodeAnimatedGif } from "@/lib/gif-encoder"
import { encodeRgbaToPng, GifStudioError } from "@/lib/gif-studio-tools"
import * as toolTransferModule from "@/lib/tool-transfer"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/gif-studio",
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

function makePngFile(name: string, width = 8, height = 8, color: [number, number, number] = [200, 50, 50]): File {
  const rgba = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = color[0]
    rgba[i + 1] = color[1]
    rgba[i + 2] = color[2]
    rgba[i + 3] = 255
  }
  const png = encodeRgbaToPng(rgba, width, height)
  return new File([png], name, { type: "image/png" })
}

function makeAnimatedGifFile(name = "animated-sample.gif"): File {
  const w = 6
  const h = 6
  const f1 = new Uint8ClampedArray(w * h * 4)
  const f2 = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h * 4; i += 4) {
    f1[i] = 255
    f1[i + 3] = 255
    f2[i + 2] = 255
    f2[i + 3] = 255
  }
  const gifBytes = encodeAnimatedGif(
    [
      { width: w, height: h, data: f1, delayMs: 80 },
      { width: w, height: h, data: f2, delayMs: 140 },
    ],
    { loopCount: 3 },
  )
  return new File([new Uint8Array(gifBytes)], name, { type: "image/gif" })
}

const originalCreateImageBitmap = globalThis.createImageBitmap

beforeEach(() => {
  window.history.replaceState(null, "", "/tools/gif-studio")

  if (typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => {}
  }
  if (typeof Element.prototype.hasPointerCapture !== "function") {
    Element.prototype.hasPointerCapture = () => false
  }
  if (typeof Element.prototype.releasePointerCapture !== "function") {
    Element.prototype.releasePointerCapture = () => {}
  }

  Object.defineProperty(globalThis, "createImageBitmap", {
    configurable: true,
    writable: true,
    value: vi.fn(async () => ({
      width: 16,
      height: 16,
      close: () => {},
    })),
  })

  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
    contextId: string,
  ) {
    if (contextId !== "2d") return null
    const self = this
    return {
      fillStyle: "",
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      clearRect: () => {},
      fillRect: () => {},
      drawImage: () => {},
      putImageData: () => {},
      getImageData: (_x: number, _y: number, w: number, h: number) => {
        const width = Math.max(1, w || self.width || 16)
        const height = Math.max(1, h || self.height || 16)
        const data = new Uint8ClampedArray(width * height * 4)
        for (let i = 0; i < data.length; i += 4) {
          data[i] = 64
          data[i + 1] = 140
          data[i + 2] = 90
          data[i + 3] = 255
        }
        return { data, width, height } as ImageData
      },
    } as unknown as CanvasRenderingContext2D
  })

  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    cb: BlobCallback,
    type = "image/png",
  ) {
    const w = Math.max(1, this.width || 8)
    const h = Math.max(1, this.height || 8)
    const rgba = new Uint8ClampedArray(w * h * 4).fill(180)
    const png = encodeRgbaToPng(rgba, w, h)
    cb(new Blob([png], { type }))
  })

  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:gif-studio-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:gif-studio-test")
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
  if (originalCreateImageBitmap) {
    Object.defineProperty(globalThis, "createImageBitmap", {
      configurable: true,
      writable: true,
      value: originalCreateImageBitmap,
    })
  } else {
    delete (globalThis as unknown as { createImageBitmap?: unknown }).createImageBitmap
  }
})

describe("GifStudioPage", () => {
  it("routes incoming Data URL, File[], Blob, and animated GIF transfers to the right tab and shows error on invalid Data URL", async () => {
    // 1. Incoming static Data URL -> Maker tab
    const png = makePngFile("dot.png", 4, 4)
    const b64 = Buffer.from(await gifStudioClient.readBlobBytes(png)).toString("base64")
    const dataUrlId = toolTransfers.put(`data:image/png;base64,${b64}`, "image-to-base64")
    window.history.replaceState(null, "", `/tools/gif-studio#handoff=${dataUrlId}`)

    render(
      <main>
        <GifStudioPage />
      </main>,
    )

    expect(await screen.findByText("帧序列 (1 帧)")).toBeInTheDocument()
    expect(screen.getByText("已接收 1 张传入图片并添加到合成帧列表。")).toBeInTheDocument()

    // 2. Incoming static Blob -> appends to Maker tab
    const blobPng = new Blob([await gifStudioClient.readBlobBytes(makePngFile("blob.png", 5, 5))], {
      type: "image/png",
    })
    const blobId = toolTransfers.put(blobPng, "image-editor")
    window.history.replaceState(null, "", `/tools/gif-studio#handoff=${blobId}`)
    fireEvent(window, new HashChangeEvent("hashchange"))

    expect(await screen.findByText("帧序列 (2 帧)")).toBeInTheDocument()

    // 3. Incoming File[] array -> stays in Maker tab & appends all files
    const receiveSpy = vi.spyOn(toolTransferModule, "receiveTransfer").mockResolvedValueOnce({
      value: [makePngFile("batch-1.png", 6, 6), makePngFile("batch-2.png", 6, 6)],
      valueType: "bytes",
      source: "image-batch",
    })
    window.history.replaceState(null, "", "/tools/gif-studio#handoff=multi-files-1")
    fireEvent(window, new HashChangeEvent("hashchange"))

    expect(await screen.findByText("帧序列 (4 帧)")).toBeInTheDocument()
    expect(screen.getByText("batch-1.png")).toBeInTheDocument()
    expect(screen.getByText("batch-2.png")).toBeInTheDocument()
    receiveSpy.mockRestore()

    // 4. Incoming animated GIF File -> smart-routes to Splitter tab and auto-decodes frames
    const animGif = makeAnimatedGifFile("handoff-bounce.gif")
    const animId = toolTransfers.put(animGif, "image-convert")
    window.history.replaceState(null, "", `/tools/gif-studio#handoff=${animId}`)
    fireEvent(window, new HashChangeEvent("hashchange"))

    expect(await screen.findByText("检测到传入动图，已自动切换到逐帧拆解器。")).toBeInTheDocument()
    expect(await screen.findByText("全部完整合成帧 (2 帧)")).toBeInTheDocument()
    expect(screen.getByText("80 ms")).toBeInTheDocument()
    expect(screen.getByText("140 ms")).toBeInTheDocument()

    // 5. Invalid Data URL -> shows structured error alert
    const badId = toolTransfers.put("data:image/png;base64,!!!invalid!!!", "text")
    window.history.replaceState(null, "", `/tools/gif-studio#handoff=${badId}`)
    fireEvent(window, new HashChangeEvent("hashchange"))

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("传入的 Data URL 无效")
  })

  it("keeps unique data-primary-input across Make and Split tabs", () => {
    render(
      <main>
        <GifStudioPage />
      </main>,
    )

    // Maker tab active -> globalDelayMs input is the single primary input
    expect(document.querySelectorAll("main [data-primary-input]").length).toBe(1)
    expect(findPrimaryField(document)).toBe(screen.getByLabelText("默认帧延迟 (ms)"))

    // Switch to Splitter tab -> framePrefix input is the single primary input
    activateTab(screen.getByRole("tab", { name: "动图逐帧拆解" }))
    expect(document.querySelectorAll("main [data-primary-input]").length).toBe(1)
    expect(findPrimaryField(document)).toBe(screen.getByLabelText("导出帧文件名前缀"))
  })

  it("synthesizes GIF in Maker with reorder/ping-pong and invalidates stale result on edits", async () => {
    render(
      <main>
        <GifStudioPage />
      </main>,
    )

    // Load 6 sample frames
    fireEvent.click(screen.getByRole("button", { name: "加载趣味示例帧 (6 帧)" }))
    expect(await screen.findByText("帧序列 (6 帧)")).toBeInTheDocument()

    // Reorder, duplicate, and remove
    fireEvent.click(screen.getByRole("button", { name: "复制第 1 帧" }))
    expect(screen.getByText("帧序列 (7 帧)")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "删除第 2 帧" }))
    expect(screen.getByText("帧序列 (6 帧)")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "下移第 1 帧" }))

    // Select ping-pong playback order (6 frames -> 10 frames!) and synthesize
    fireEvent.click(screen.getByRole("radio", { name: "往返 (Ping-Pong)" }))
    fireEvent.click(screen.getByRole("button", { name: "合成 GIF 动图" }))

    expect(await screen.findByText(/64 × 64 px · 10 帧/, {}, { timeout: 10000 })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "下载 GIF 动图" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "继续处理 · GIF 动图合成成品" })).toBeInTheDocument()

    // Changing any Maker parameter immediately invalidates stale synthesized GIF
    fireEvent.click(screen.getByRole("radio", { name: "倒放" }))
    expect(screen.queryByRole("link", { name: "下载 GIF 动图" })).not.toBeInTheDocument()
  }, 15000)

  it("splits animated GIF frames, controls timeline player, packs ZIP with unique SendToMenu labels, and loops frames back to Maker", async () => {
    render(
      <main>
        <GifStudioPage />
      </main>,
    )

    // Switch to Splitter and load sample animated GIF
    activateTab(screen.getByRole("tab", { name: "动图逐帧拆解" }))
    fireEvent.click(screen.getByRole("button", { name: "加载示例动图 (GIF)" }))

    expect(await screen.findByText("全部完整合成帧 (6 帧)", {}, { timeout: 10000 })).toBeInTheDocument()

    // Test interactive player controls (Pause -> Next -> First)
    fireEvent.click(screen.getByRole("button", { name: "暂停" }))
    fireEvent.click(screen.getByRole("button", { name: "下一帧" }))
    expect(screen.getByText(/第 2 \/ 6 帧/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "回到首帧" }))
    expect(screen.getByText(/第 1 \/ 6 帧/)).toBeInTheDocument()

    // Pack ZIP via fflate
    fireEvent.click(screen.getByRole("button", { name: "打包下载全部帧 (PNG ZIP)" }))
    const zipLink = await screen.findByRole("link", { name: "下载 PNG ZIP" }, { timeout: 10000 })
    expect(zipLink).toHaveAttribute("download", "frame-frames.zip")

    // Verify all SendToMenu triggers on the Splitter tab have distinct accessible labels
    const sendButtons = screen.getAllByRole("button", { name: /^继续处理 · / })
    const ariaLabels = sendButtons.map((btn) => btn.getAttribute("aria-label"))
    expect(ariaLabels).toContain("继续处理 · GIF 拆解帧序列 ZIP")
    expect(ariaLabels).toContain("继续处理 · GIF 拆解第 1 帧")
    expect(ariaLabels).toContain("继续处理 · GIF 拆解第 6 帧")
    expect(new Set(ariaLabels).size).toBe(ariaLabels.length)

    // Changing framePrefix immediately invalidates stale cached ZIP
    fireEvent.change(screen.getByLabelText("导出帧文件名前缀"), { target: { value: "sprite" } })
    expect(screen.queryByRole("link", { name: "下载 PNG ZIP" })).not.toBeInTheDocument()

    // Loopback: send all extracted frames back to GIF Maker
    fireEvent.click(screen.getByRole("button", { name: "一键送入 GIF 合成器重编" }))
    expect(await screen.findByText(/已将拆解出的 6 个完整帧导入合成器/)).toBeInTheDocument()
    expect(screen.getByText("帧序列 (6 帧)")).toBeInTheDocument()
  }, 15000)

  it("aborts superseded in-flight synthesis without leaking cancel/error banners, while honoring explicit user cancel", async () => {
    let capturedSignal: AbortSignal | undefined
    let capturedProgress:
      | ((p: { percent: number; stage: "prepare" | "encode" | "decode" | "zip" }) => void)
      | undefined
    let rejectInFlight: ((reason?: unknown) => void) | undefined

    vi.spyOn(gifStudioClient, "synthesizeGif").mockImplementation((_frames, _opts, ctx) => {
      capturedSignal = ctx?.signal
      capturedProgress = ctx?.onProgress
      return new Promise((_resolve, reject) => {
        rejectInFlight = reject
      })
    })

    render(
      <main>
        <GifStudioPage />
      </main>,
    )

    fireEvent.click(screen.getByRole("button", { name: "加载趣味示例帧 (6 帧)" }))
    await screen.findByText("帧序列 (6 帧)")

    // Start slow synthesis
    fireEvent.click(screen.getByRole("button", { name: "合成 GIF 动图" }))
    expect(await screen.findByRole("button", { name: "取消任务" })).toBeInTheDocument()
    expect(capturedSignal?.aborted).toBe(false)

    // Supersede active synthesis by modifying playback order -> aborts previous task cleanly
    fireEvent.click(screen.getByRole("radio", { name: "倒放" }))
    expect(capturedSignal?.aborted).toBe(true)

    // Late progress & late rejection from superseded task must NOT leak banners
    capturedProgress?.({ percent: 88, stage: "encode" })
    rejectInFlight?.(new GifStudioError("cancelled"))

    await waitFor(() => {
      expect(screen.queryByText("已取消当前 GIF 处理任务。")).not.toBeInTheDocument()
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    })

    // Start second synthesis and click explicit user Cancel button -> shows cancelledNotice
    fireEvent.click(screen.getByRole("button", { name: "合成 GIF 动图" }))
    const cancelBtn = await screen.findByRole("button", { name: "取消任务" })
    fireEvent.click(cancelBtn)
    rejectInFlight?.(new GifStudioError("cancelled"))

    expect(await screen.findByText("已取消当前 GIF 处理任务。")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("keeps quick FPS Select non-blank for 12.5/14.3/25/33.3 FPS & custom delays, inherits uniform delay on per-frame edit, and normalizes/validates viewBox-only SVGs", async () => {
    // 1. Validate viewBox-only SVG explicit dimension injection & oversized SVG rejection
    const viewBoxOnlySvg = new File(
      ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 48"><rect width="64" height="48"/></svg>'],
      "icon.svg",
      { type: "image/svg+xml" },
    )
    const probed = await gifStudioClient.probeMakerImageFile(viewBoxOnlySvg, 100)
    expect(probed.width).toBe(64)
    expect(probed.height).toBe(48)
    const probedMarkup = new TextDecoder().decode(await gifStudioClient.readBlobBytes(probed.file))
    expect(probedMarkup).toContain('width="64"')
    expect(probedMarkup).toContain('height="48"')

    const oversizedSvg = new File(
      ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 5000 5000"><rect width="5000" height="5000"/></svg>'],
      "huge.svg",
      { type: "image/svg+xml" },
    )
    await expect(gifStudioClient.probeMakerImageFile(oversizedSvg, 100)).rejects.toMatchObject({
      code: "imageTooLarge",
    })

    // 2. Transfer wrapper { files } with viewBox-only SVG + PNG into UI
    const receiveSpy = vi.spyOn(toolTransferModule, "receiveTransfer").mockResolvedValueOnce({
      value: { files: [viewBoxOnlySvg, makePngFile("second.png", 16, 16)] },
      valueType: "bytes",
      source: "image-to-svg",
    })
    window.history.replaceState(null, "", "/tools/gif-studio#handoff=svg-wrapper-1")

    render(
      <main>
        <GifStudioPage />
      </main>,
    )

    expect(await screen.findByText("帧序列 (2 帧)")).toBeInTheDocument()
    expect(screen.getAllByText(/64 × 48 px/).length).toBeGreaterThanOrEqual(1)
    receiveSpy.mockRestore()

    // 3. In uniform mode, update global delay via quick FPS Select, and verify non-blank triggers
    const fpsTrigger = screen.getByRole("combobox", { name: "快捷帧率 (FPS)" })
    expect(fpsTrigger).toHaveTextContent("8.3 FPS (120 ms)")

    for (const label of ["12.5 FPS (80 ms)", "14.3 FPS (70 ms)", "33.3 FPS (30 ms)", "4 FPS (250 ms)"]) {
      fireEvent.click(fpsTrigger)
      fireEvent.click(await screen.findByRole("option", { name: label }))
      expect(fpsTrigger).toHaveTextContent(label)
    }
    expect(screen.getByLabelText("默认帧延迟 (ms)")).toHaveValue(250)

    // Edit Frame 2 delay individually from 250 -> 500 ms:
    // Frame 1 MUST inherit 250 ms (instead of reverting to initial 120/100 ms)!
    const frame1DelayInput = screen.getByLabelText("第 1 帧延迟 (ms)")
    const frame2DelayInput = screen.getByLabelText("第 2 帧延迟 (ms)")
    expect(frame1DelayInput).toHaveValue(250)
    expect(frame2DelayInput).toHaveValue(250)

    fireEvent.change(frame2DelayInput, { target: { value: "500" } })
    expect(frame2DelayInput).toHaveValue(500)
    expect(frame1DelayInput).toHaveValue(250)

    // Load sample frames (globalDelayMs = 110 ms) -> quick FPS Select shows ~9.1 FPS (110 ms) instead of blank!
    fireEvent.click(screen.getByRole("button", { name: "加载趣味示例帧 (6 帧)" }))
    expect(await screen.findByText("帧序列 (6 帧)")).toBeInTheDocument()
    expect(fpsTrigger).toHaveTextContent("~9.1 FPS (110 ms)")
  })
})
