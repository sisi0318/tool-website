import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import ScreenshotBeautifierPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { ToolRuntimeParamsProvider } from "@/components/tool-runtime-params"
import { SCREENSHOT_BEAUTIFIER_LIMITS } from "@/lib/screenshot-beautifier-tools"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

const mockToast = vi.fn()

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/screenshot-beautifier",
}))

vi.mock("@/hooks/use-translations", () => ({
  useTranslations: (namespace: string, inlineDict?: Record<string, string>) => {
    const sharedBucket = (zh as Record<string, unknown>)[namespace] as
      | Record<string, string>
      | undefined
    return (key: string) => inlineDict?.[key] ?? sharedBucket?.[key] ?? key
  },
}))

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mockToast }) }))

function createSamplePngFile(name = "sample.png"): File {
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13])
  return new File([bytes], name, { type: "image/png" })
}

beforeEach(() => {
  mockToast.mockReset()
  window.history.replaceState(null, "", "/tools/screenshot-beautifier")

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
      globalAlpha: 1,
      shadowColor: "",
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      textAlign: "left",
      textBaseline: "middle",
      measureText: (text: string) => ({ width: text.length * 10 }) as TextMetrics,
      clearRect: () => {},
      fillRect: () => {},
      fillText: () => {},
      drawImage: () => {},
      beginPath: () => {},
      rect: () => {},
      moveTo: () => {},
      lineTo: () => {},
      arcTo: () => {},
      arc: () => {},
      closePath: () => {},
      fill: () => {},
      stroke: () => {},
      clip: () => {},
      save: () => {},
      restore: () => {},
      scale: () => {},
      translate: () => {},
      createLinearGradient: () => ({ addColorStop: () => {} }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
      createPattern: () => ({}),
      createImageData: (w: number, h: number) => ({
        width: w,
        height: h,
        data: new Uint8ClampedArray(w * h * 4),
      }),
      putImageData: () => {},
      getImageData: (x: number, y: number, w: number, h: number) => {
        const data = new Uint8ClampedArray(w * h * 4)
        for (let i = 0; i < w * h; i++) {
          data[i * 4] = i % 2 === 0 ? 46 : 37
          data[i * 4 + 1] = i % 2 === 0 ? 125 : 99
          data[i * 4 + 2] = i % 2 === 0 ? 50 : 235
          data[i * 4 + 3] = 255
        }
        return { width: w, height: h, data } as ImageData
      },
    } as unknown as CanvasRenderingContext2D
  })

  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    cb: BlobCallback,
    type = "image/png",
  ) {
    cb(new Blob([new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4])], { type }))
  })

  Object.defineProperty(globalThis, "createImageBitmap", {
    configurable: true,
    writable: true,
    value: vi.fn(async () => ({
      width: 1280,
      height: 800,
      close: vi.fn(),
    })),
  })

  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:screenshot-beautifier-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:screenshot-beautifier-test")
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

describe("ScreenshotBeautifierPage", () => {
  it("switches to OG card mode via runtimeParams ?feature=og-card and exposes a single data-primary-input", async () => {
    const { container } = render(
      <ToolRuntimeParamsProvider params={{ feature: "og-card" }}>
        <main>
          <ScreenshotBeautifierPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    const headlineInput = await screen.findByLabelText("主标题")
    expect(headlineInput).toBeInTheDocument()
    expect(container.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(findPrimaryField(container)).toBe(headlineInput)

    // Verify OG card SendToMenu uses its distinct semantic source
    const sendButton = screen.getByRole("button", { name: /社交分享卡片 · OG 成品图/ })
    expect(sendButton).toBeInTheDocument()
  })

  it("unwraps incoming File, Data URL, and rejects invalid transfers safely", async () => {
    const incomingPng = createSamplePngFile("handoff-capture.png")
    const handoffId = toolTransfers.put(incomingPng, "image-redact")
    window.history.replaceState(null, "", `/tools/screenshot-beautifier#handoff=${handoffId}`)

    const { container } = render(
      <main>
        <ScreenshotBeautifierPage />
      </main>,
    )

    expect(await screen.findByText(/handoff-capture\.png/)).toBeInTheDocument()
    expect(container.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(findPrimaryField(container)).toBe(screen.getByLabelText("底部角标签名水印（可选）"))

    // Incoming Data URL transfer
    const b64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64")
    const dataUrlId = toolTransfers.put(`data:image/png;base64,${b64}`, "image-to-base64")
    window.history.replaceState(null, "", `/tools/screenshot-beautifier#handoff=${dataUrlId}`)
    fireEvent(window, new HashChangeEvent("hashchange"))

    expect(await screen.findByText(/incoming-screenshot\.png/)).toBeInTheDocument()

    // Invalid transfer triggers destructive error banner without crashing
    const badId = toolTransfers.put("plain-non-image-text", "text-lines")
    window.history.replaceState(null, "", `/tools/screenshot-beautifier#handoff=${badId}`)
    fireEvent(window, new HashChangeEvent("hashchange"))

    expect(await screen.findByRole("alert")).toHaveTextContent("图片 Data URL 无效")
  })

  it("loads demo screenshot, matches dominant-color gradient, exports HD PNG, and invalidates stale exports on edits", async () => {
    render(
      <main>
        <ScreenshotBeautifierPage />
      </main>,
    )

    const demoButtons = screen.getAllByRole("button", { name: /代码演示截图/ })
    fireEvent.click(demoButtons[0])

    expect(await screen.findByText(/demo-code-screenshot\.png/)).toBeInTheDocument()
    expect(await screen.findByRole("button", { name: /匹配截图主色渐变/ })).toBeInTheDocument()

    // Apply dominant-color gradient
    fireEvent.click(screen.getByRole("button", { name: /匹配截图主色渐变/ }))
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ description: "已根据截图主色生成和谐渐变背景" }),
    )

    // Render HD export file & verify SendToMenu becomes enabled with beautify source
    fireEvent.click(screen.getByRole("button", { name: /生成导出成品/ }))
    expect(await screen.findByText(/已生成 .* px · .* · PNG/)).toBeInTheDocument()

    const sendBtn = screen.getByRole("button", { name: /截图美化 · 成品图/ })
    expect(sendBtn).not.toBeDisabled()

    // Editing watermark invalidates the stale export artifact
    const watermarkInput = screen.getByLabelText("底部角标签名水印（可选）")
    fireEvent.change(watermarkInput, { target: { value: "@studio" } })
    await waitFor(() => {
      expect(sendBtn).toBeDisabled()
    })
  })

  it("handles global Ctrl+V paste and shows friendly notice when ClipboardItem is unsupported", async () => {
    // Ensure ClipboardItem is undefined to test graceful unsupported feedback
    const originalClipboardItem = (globalThis as Record<string, unknown>).ClipboardItem
    delete (globalThis as Record<string, unknown>).ClipboardItem

    try {
      render(
        <main>
          <ScreenshotBeautifierPage />
        </main>,
      )

      const pastedFile = createSamplePngFile("clipboard-shot.png")
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          types: ["Files"],
          files: [pastedFile],
          items: [],
        },
      })
      fireEvent(document, pasteEvent)

      expect(await screen.findByText(/clipboard-shot\.png/)).toBeInTheDocument()

      // Clicking copy when ClipboardItem is unavailable displays a friendly toast
      fireEvent.click(screen.getByRole("button", { name: /复制成品图/ }))
      await waitFor(() => {
        expect(mockToast).toHaveBeenCalledWith(
          expect.objectContaining({
            description: expect.stringContaining("ClipboardItem"),
            variant: "destructive",
          }),
        )
      })
    } finally {
      if (originalClipboardItem !== undefined) {
        ;(globalThis as Record<string, unknown>).ClipboardItem = originalClipboardItem
      }
    }
  })

  it("shows error alert when a pasted file exceeds the 32 MB limit", async () => {
    render(
      <main>
        <ScreenshotBeautifierPage />
      </main>,
    )

    const hugeFile = createSamplePngFile("giant.png")
    Object.defineProperty(hugeFile, "size", {
      value: SCREENSHOT_BEAUTIFIER_LIMITS.maxFileBytes + 1024,
    })
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: {
        types: ["Files"],
        files: [hugeFile],
        items: [],
      },
    })
    fireEvent(document, pasteEvent)

    expect(await screen.findByRole("alert")).toHaveTextContent("图片文件超过体积上限")
  })

  it("invalidates generated OG split-card export when clearing the screenshot", async () => {
    render(
      <main>
        <ScreenshotBeautifierPage />
      </main>,
    )

    // 1. Load a screenshot in Beautifier mode
    const demoButtons = screen.getAllByRole("button", { name: /代码演示截图/ })
    fireEvent.click(demoButtons[0])
    expect(await screen.findByText(/demo-code-screenshot\.png/)).toBeInTheDocument()

    const activateTab = (tab: HTMLElement) => {
      fireEvent.mouseDown(tab, { button: 0 })
      fireEvent.click(tab)
    }

    // 2. Switch to OG Card mode, select split layout, and generate OG export
    activateTab(screen.getByRole("tab", { name: /社交分享卡片/ }))
    fireEvent.click(await screen.findByRole("radio", { name: "左文右图" }))
    fireEvent.click(screen.getByRole("button", { name: /生成导出成品/ }))

    const ogSendBtn = await screen.findByRole("button", { name: /社交分享卡片 · OG 成品图/ })
    await waitFor(() => {
      expect(ogSendBtn).not.toBeDisabled()
    })

    // 3. Switch back to Beautifier mode and click "移除截图"
    activateTab(screen.getByRole("tab", { name: /截图美化工作台/ }))
    fireEvent.click(await screen.findByRole("button", { name: /移除截图/ }))

    // 4. Switch back to OG Card mode and confirm stale OG export was invalidated
    activateTab(screen.getByRole("tab", { name: /社交分享卡片/ }))
    const ogSendBtnAfterClear = await screen.findByRole("button", {
      name: /社交分享卡片 · OG 成品图/,
    })
    expect(ogSendBtnAfterClear).toBeDisabled()
  })
})
