import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import FaviconGeneratorPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import * as faviconClient from "@/lib/favicon-generator-client"
import {
  encodeRgbaToPng,
  FaviconGeneratorError,
  inspectIcoBinary,
} from "@/lib/favicon-generator-tools"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/favicon-generator",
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

function makePngBytes(size = 8): Uint8Array<ArrayBuffer> {
  const rgba = new Uint8Array(size * size * 4).fill(160)
  return encodeRgbaToPng(rgba, size, size)
}

beforeEach(() => {
  window.history.replaceState(null, "", "/tools/favicon-generator")
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
    contextId: string,
  ) {
    if (contextId !== "2d") return null
    return {
      font: "",
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      textAlign: "center",
      textBaseline: "middle",
      measureText: (text: string) =>
        ({
          width: Math.max(12, text.length * 16),
        }) as TextMetrics,
      clearRect: () => {},
      fillRect: () => {},
      fillText: () => {},
      drawImage: () => {},
      beginPath: () => {},
      rect: () => {},
      moveTo: () => {},
      lineTo: () => {},
      arcTo: () => {},
      closePath: () => {},
      clip: () => {},
      save: () => {},
      restore: () => {},
      translate: () => {},
      createLinearGradient: () => ({ addColorStop: () => {} }),
    } as unknown as CanvasRenderingContext2D
  })

  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    cb: BlobCallback,
    type = "image/png",
  ) {
    const w = Math.max(1, this.width || 16)
    const h = Math.max(1, this.height || 16)
    const png = encodeRgbaToPng(new Uint8Array(w * h * 4).fill(180), w, h)
    cb(new Blob([png], { type }))
  })

  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:favicon-generator-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:favicon-generator-test")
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
})

describe("FaviconGeneratorPage", () => {
  it("unwraps incoming File, Data URL, malicious SVG, and Emoji/text transfers properly", async () => {
    // 1. Incoming Emoji string -> stays/switches to Badge mode with Emoji
    const emojiId = toolTransfers.put("🚀", "text")
    window.history.replaceState(null, "", `/tools/favicon-generator#handoff=${emojiId}`)

    render(
      <main>
        <FaviconGeneratorPage />
      </main>,
    )

    const badgeInput = await screen.findByLabelText("徽标字符或 Emoji（1–4 字）")
    expect(badgeInput).toHaveValue("🚀")

    // 2. Incoming malicious SVG markup -> switches to Logo mode & sanitizes via DOMPurify
    const dirtySvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" onload="alert(1)"><script>alert(1)</script><rect width="64" height="64" fill="#4a8135"/></svg>'
    const svgId = toolTransfers.put(dirtySvg, "image-to-svg")
    window.history.replaceState(null, "", `/tools/favicon-generator#handoff=${svgId}`)
    fireEvent(window, new HashChangeEvent("hashchange"))

    expect(await screen.findByText("incoming-logo.svg")).toBeInTheDocument()
    expect(screen.getByText("SVG 已通过 DOMPurify 安全清洗")).toBeInTheDocument()
    expect(screen.getByText(/SVG · 64 × 64 px/)).toBeInTheDocument()

    // 3. Incoming PNG Blob -> loads cleanly in Logo mode
    const pngBlob = new Blob([makePngBytes(16)], { type: "image/png" })
    const fileId = toolTransfers.put(pngBlob, "image-editor")
    window.history.replaceState(null, "", `/tools/favicon-generator#handoff=${fileId}`)
    fireEvent(window, new HashChangeEvent("hashchange"))

    expect(await screen.findByText("tool-output.bin")).toBeInTheDocument()
    expect(screen.getByText(/PNG · 16 × 16 px/)).toBeInTheDocument()

    // 4. Incoming long text -> switches to Badge mode, trims to 4 graphemes, and displays notice
    const longTextId = toolTransfers.put("Antigravity", "text-lines")
    window.history.replaceState(null, "", `/tools/favicon-generator#handoff=${longTextId}`)
    fireEvent(window, new HashChangeEvent("hashchange"))

    expect(await screen.findByLabelText("徽标字符或 Emoji（1–4 字）")).toHaveValue("Anti")
    expect(screen.getByText("传入文本已自动截取前 4 个字素作为徽标文字。")).toBeInTheDocument()

    // 5. Incoming Data URL -> decodes and loads in Logo mode
    const b64 = Buffer.from(makePngBytes(8)).toString("base64")
    const dataUrlId = toolTransfers.put(`data:image/png;base64,${b64}`, "image-to-base64")
    window.history.replaceState(null, "", `/tools/favicon-generator#handoff=${dataUrlId}`)
    fireEvent(window, new HashChangeEvent("hashchange"))

    expect(await screen.findByText("incoming-image.png")).toBeInTheDocument()
    expect(screen.getByText(/PNG · 8 × 8 px/)).toBeInTheDocument()

    // 6. Invalid Data URL -> surfaces structured error alert
    const badId = toolTransfers.put("data:image/png;base64,!!!invalid!!!", "text")
    window.history.replaceState(null, "", `/tools/favicon-generator#handoff=${badId}`)
    fireEvent(window, new HashChangeEvent("hashchange"))

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("传入的图像 Data URL 无效")
  })

  it("maintains unique data-primary-input across modes and toggles Maskable 80% safe zone & previews", async () => {
    render(
      <main>
        <FaviconGeneratorPage />
      </main>,
    )

    // Badge mode primary input
    const badgeInput = screen.getByLabelText("徽标字符或 Emoji（1–4 字）")
    expect(document.querySelectorAll("main [data-primary-input]").length).toBe(1)
    expect(findPrimaryField(document)).toBe(badgeInput)

    // Light & Dark browser tab previews exist
    expect(screen.getByText("浅色浏览器标签页")).toBeInTheDocument()
    expect(screen.getByText("深色浏览器标签页")).toBeInTheDocument()

    // Maskable 80% safe zone overlay toggle works
    expect(screen.getByTestId("maskable-safe-zone-overlay")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("switch", { name: "显示 80% 圆形安全区辅助线" }))
    expect(screen.queryByTestId("maskable-safe-zone-overlay")).not.toBeInTheDocument()

    // Switch to Logo mode -> primary input switches cleanly to App Name input & sample SVG loads
    fireEvent.click(screen.getByRole("radio", { name: /上传 Logo 图片 \/ SVG/ }))
    const appNameInput = screen.getByLabelText("应用名称 (name)")
    expect(document.querySelectorAll("main [data-primary-input]").length).toBe(1)
    expect(findPrimaryField(document)).toBe(appNameInput)

    fireEvent.click(screen.getByRole("button", { name: "加载示例矢量 Logo" }))
    expect(await screen.findByText("sample-logo.svg")).toBeInTheDocument()
    expect(screen.getByText(/SVG · 512 × 512 px/)).toBeInTheDocument()
  })

  it("generates full multi-layer ICO/PNG/SVG/ZIP pack, keeps SendToMenu sources distinct, and invalidates stale results on any edit", async () => {
    render(
      <main>
        <FaviconGeneratorPage />
      </main>,
    )

    // Generate full pack from default badge
    fireEvent.click(screen.getByRole("button", { name: "生成全套图标资产" }))
    expect(await screen.findByText(/已生成 9 个资产/, {}, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.getByText("ICO 二进制校验通过 · 3 层 PNG 帧")).toBeInTheDocument()
    expect(screen.getByText("favicon.ico")).toBeInTheDocument()
    expect(screen.getByText("apple-touch-icon.png")).toBeInTheDocument()
    expect(screen.getByText("icon-maskable-512.png")).toBeInTheDocument()
    expect(screen.getByText("favicon.svg")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "下载 site.webmanifest" })).toBeInTheDocument()

    // Verify all SendToMenu buttons on the page have strictly unique aria-labels (distinct sources)
    const sendButtons = screen.getAllByRole("button", { name: /^继续处理 · / })
    expect(sendButtons.length).toBeGreaterThanOrEqual(8)
    const ariaLabels = sendButtons.map((btn) => btn.getAttribute("aria-label"))
    expect(new Set(ariaLabels).size).toBe(ariaLabels.length)

    // Pack ZIP archive
    fireEvent.click(screen.getByRole("button", { name: "打包下载全部资产 (ZIP)" }))
    const zipLink = await screen.findByRole(
      "link",
      { name: "打包下载全部资产 (ZIP)" },
      { timeout: 5000 },
    )
    expect(zipLink).toHaveAttribute("download", "favicon-pack.zip")

    // Changing badge text immediately clears stale results & cached ZIP
    const badgeInput = screen.getByLabelText("徽标字符或 Emoji（1–4 字）")
    fireEvent.change(badgeInput, { target: { value: "AG" } })
    expect(screen.queryByText(/已生成 9 个资产/)).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "打包下载全部资产 (ZIP)" })).not.toBeInTheDocument()

    // Re-generate with 256x256 ICO layer enabled and verify binary layer count updates to 4
    const layer256 = screen.getByRole("checkbox", { name: "256×256" })
    fireEvent.click(layer256)
    fireEvent.click(screen.getByRole("button", { name: "生成全套图标资产" }))
    expect(
      await screen.findByText("ICO 二进制校验通过 · 4 层 PNG 帧", {}, { timeout: 5000 }),
    ).toBeInTheDocument()

    // Changing manifest pathPrefix to /icons/ updates HTML & clears stale pack
    const prefixInput = screen.getByLabelText("图标路径前缀")
    fireEvent.change(prefixInput, { target: { value: "/icons/" } })
    expect(screen.queryByText("ICO 二进制校验通过 · 4 层 PNG 帧")).not.toBeInTheDocument()
    expect(screen.getByText(/href="\/icons\/favicon\.ico"/)).toBeInTheDocument()
  })

  it("handles user cancellation and prevents superseded tasks from leaking state", async () => {
    render(
      <main>
        <FaviconGeneratorPage />
      </main>,
    )

    // 1. User clicks Cancel during generation -> shows cancellation notice
    vi.spyOn(faviconClient, "generateFaviconPack").mockImplementationOnce(
      async (_input, ctx) =>
        new Promise((_resolve, reject) => {
          ctx?.signal?.addEventListener(
            "abort",
            () => reject(new FaviconGeneratorError("cancelled")),
            { once: true },
          )
        }),
    )

    fireEvent.click(screen.getByRole("button", { name: "生成全套图标资产" }))
    const cancelBtn = await screen.findByRole("button", { name: "取消生成" })
    fireEvent.click(cancelBtn)
    expect(await screen.findByText("已取消当前图标生成任务。")).toBeInTheDocument()

    // 2. Superseded task race check: edit badge text while task is in flight -> no cancelled/error notice leaks
    let rejectSuperseded!: (reason?: unknown) => void
    vi.spyOn(faviconClient, "generateFaviconPack").mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectSuperseded = reject
        }),
    )

    fireEvent.click(screen.getByRole("button", { name: "生成全套图标资产" }))
    await screen.findByRole("button", { name: "取消生成" })

    fireEvent.change(screen.getByLabelText("徽标字符或 Emoji（1–4 字）"), {
      target: { value: "AI" },
    })
    rejectSuperseded(new FaviconGeneratorError("workerFailed", "stale"))

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "取消生成" })).not.toBeInTheDocument()
    })
    expect(screen.queryByText("已取消当前图标生成任务。")).not.toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("produces real valid ICO binary output when generating via client pipeline", async () => {
    const spy = vi.spyOn(faviconClient, "generateFaviconPack")
    render(
      <main>
        <FaviconGeneratorPage />
      </main>,
    )

    fireEvent.click(screen.getByRole("button", { name: "生成全套图标资产" }))
    await screen.findByText("favicon.ico")

    const returned = (await spy.mock.results[0].value) as faviconClient.GeneratedFaviconPack
    const icoAsset = returned.assets.find((a) => a.name === "favicon.ico")
    expect(icoAsset).toBeDefined()
    const buf = await faviconClient.readBlobBytes(icoAsset!.file)
    const parsed = inspectIcoBinary(buf)
    expect(parsed.entries.map((e) => e.width)).toEqual([16, 32, 48])
  })
})
