import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import ArchiveExtractorPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { ToolRuntimeParamsProvider } from "@/components/tool-runtime-params"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/archive-extractor",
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

function renderInMain(node: React.ReactNode) {
  return render(<main>{node}</main>)
}

const origTextEncoderEncode = TextEncoder.prototype.encode

beforeEach(() => {
  vi.spyOn(TextEncoder.prototype, "encode").mockImplementation(function (
    this: TextEncoder,
    input?: string,
  ) {
    return new Uint8Array(origTextEncoderEncode.call(this, input))
  })
  window.history.replaceState(null, "", "/tools/archive-extractor")
  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:archive-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:archive-test")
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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("ArchiveExtractorPage", () => {
  it("supports ?feature= deep linking across all 3 modes with exactly one data-primary-input per active tab", () => {
    const cases: Array<{ feature: string; expectedTabText: string }> = [
      { feature: "browse", expectedTabText: "树状浏览与安全预览" },
      { feature: "extract", expectedTabText: "按需提取" },
      { feature: "to-zip", expectedTabText: "一键转 UTF-8 ZIP" },
    ]

    for (const item of cases) {
      const { unmount } = renderInMain(
        <ToolRuntimeParamsProvider params={{ feature: item.feature }}>
          <ArchiveExtractorPage />
        </ToolRuntimeParamsProvider>,
      )

      const tab = screen.getByRole("tab", { name: item.expectedTabText })
      expect(tab).toHaveAttribute("data-state", "active")

      const primaryFields = document.querySelectorAll("[data-primary-input]")
      expect(primaryFields).toHaveLength(1)
      expect(findPrimaryField()).toBe(primaryFields[0])
      unmount()
    }
  })

  it("loads sample .tar.gz with Pure-JS engine (never spawning libarchive Worker), previews safely, converts to ZIP, and keeps distinct SendToMenu sources", async () => {
    const workerSpy = vi.fn()
    vi.stubGlobal("Worker", workerSpy)

    renderInMain(<ArchiveExtractorPage />)

    fireEvent.click(screen.getByRole("button", { name: /加载示例归档/ }))

    await waitFor(() => {
      expect(screen.getByText("demo-archive-bundle.tar.gz")).toBeInTheDocument()
    })

    // Pure JS engine used; libarchive WASM Worker MUST NOT be spawned for .tar.gz
    expect(workerSpy).not.toHaveBeenCalled()
    expect(screen.getByText("纯 JS 引擎（零 WASM）")).toBeInTheDocument()
    expect(screen.getByText("docs/项目说明.txt")).toBeInTheDocument()
    expect(screen.getByText(/跳过符号链接 1 条/)).toBeInTheDocument()

    // Preview README.md -> produces preview SendToMenu
    const previewButtons = screen.getAllByRole("button", { name: /预览/ })
    fireEvent.click(previewButtons[0])
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /archive-extractor-preview/ }),
      ).toBeInTheDocument()
    })

    // Switch to Extract tab, select all extractable, bundle as ZIP -> distinct SendToMenu source
    activateTab(screen.getByRole("tab", { name: "按需提取" }))
    fireEvent.click(screen.getByRole("button", { name: /全选全部可提取文件/ }))
    fireEvent.click(screen.getByRole("button", { name: /打包已选为 UTF-8 ZIP/ }))
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /archive-extractor-extract-output/ }),
      ).toBeInTheDocument()
    })

    // Switch to To-ZIP tab, convert -> distinct SendToMenu source
    activateTab(screen.getByRole("tab", { name: "一键转 UTF-8 ZIP" }))
    fireEvent.click(screen.getByRole("button", { name: /立即离线转换为 UTF-8 ZIP/ }))
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /archive-extractor-to-zip-output/ }),
      ).toBeInTheDocument()
    })

    expect(workerSpy).not.toHaveBeenCalled()
  })

  it("rejects raw invalid Blobs via useIncomingInput without forging extensions", async () => {
    const badBlob = new Blob(["%PDF-1.7"], { type: "application/pdf" })
    const handoffId = toolTransfers.put(badBlob, "test-source", "archive-extractor")
    window.history.replaceState(null, "", `/tools/archive-extractor#handoff=${handoffId}`)

    renderInMain(<ArchiveExtractorPage />)

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument()
    })
    expect(screen.getByText("文件 MIME 类型不受支持")).toBeInTheDocument()
  })

  it("preserves the currently loaded valid archive when an invalid file is subsequently uploaded", async () => {
    const workerSpy = vi.fn()
    vi.stubGlobal("Worker", workerSpy)

    renderInMain(<ArchiveExtractorPage />)

    fireEvent.click(screen.getByRole("button", { name: /加载示例归档/ }))
    await waitFor(() => {
      expect(screen.getByText("demo-archive-bundle.tar.gz")).toBeInTheDocument()
    })

    // Attempt to upload an HTML file disguised with .zip extension
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    expect(fileInput).toBeTruthy()
    const fakeZip = new File(["<html>evil</html>"], "evil.zip", { type: "text/html" })
    fireEvent.change(fileInput, { target: { files: [fakeZip] } })

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument()
      expect(screen.getByText("文件 MIME 类型不受支持")).toBeInTheDocument()
    })

    // Existing valid archive and entries MUST remain intact
    expect(screen.getByText("demo-archive-bundle.tar.gz")).toBeInTheDocument()
    expect(screen.getByText("docs/项目说明.txt")).toBeInTheDocument()
    expect(workerSpy).not.toHaveBeenCalled()
  })

  it("revokes pending download Object URLs immediately when unmounted before the 1s timer fires", async () => {
    const createSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:download-cleanup-url")
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {})

    const { unmount } = renderInMain(<ArchiveExtractorPage />)

    fireEvent.click(screen.getByRole("button", { name: /加载示例归档/ }))
    await waitFor(() => {
      expect(screen.getByText("demo-archive-bundle.tar.gz")).toBeInTheDocument()
    })

    const downloadBtn = screen.getByRole("button", { name: /下载 docs\/README\.md/ })
    fireEvent.click(downloadBtn)

    await waitFor(() => {
      expect(anchorClickSpy).toHaveBeenCalled()
      expect(createSpy).toHaveBeenCalled()
    })
    expect(revokeSpy).not.toHaveBeenCalledWith("blob:download-cleanup-url")

    unmount()
    expect(revokeSpy).toHaveBeenCalledWith("blob:download-cleanup-url")
  })
})
