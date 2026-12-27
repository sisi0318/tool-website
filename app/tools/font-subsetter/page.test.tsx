import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import FontSubsetterPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { ToolRuntimeParamsProvider } from "@/components/tool-runtime-params"
import * as fontClient from "@/lib/font-subsetter-client"
import { createDemoFontBytes } from "@/lib/font-subsetter-tools"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/font-subsetter",
}))

vi.mock("@/hooks/use-translations", () => ({
  useTranslations: (namespace: string, inlineDict?: Record<string, string>) => {
    const sharedBucket = (zh as Record<string, unknown>)[namespace] as
      | Record<string, string>
      | undefined
    return (key: string) => inlineDict?.[key] ?? sharedBucket?.[key] ?? key
  },
}))

const toastSpy = vi.fn()
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastSpy }) }))

function activateTab(tabElement: HTMLElement) {
  fireEvent.mouseDown(tabElement, { button: 0, ctrlKey: false })
  fireEvent.click(tabElement)
}

function renderInMain(node: React.ReactNode) {
  return render(<main>{node}</main>)
}

let createObjectUrlSpy: ReturnType<typeof vi.spyOn> | ReturnType<typeof vi.fn>
let revokeObjectUrlSpy: ReturnType<typeof vi.spyOn> | ReturnType<typeof vi.fn>
const fontDeleteSpy = vi.fn()
const fontAddSpy = vi.fn()

beforeEach(() => {
  toastSpy.mockReset()
  fontDeleteSpy.mockReset()
  fontAddSpy.mockReset()
  window.history.replaceState(null, "", "/tools/font-subsetter")

  let blobSeq = 0
  if (typeof URL.createObjectURL !== "function") {
    createObjectUrlSpy = vi.fn(() => `blob:font-test-${++blobSeq}`)
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: createObjectUrlSpy,
    })
  } else {
    createObjectUrlSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockImplementation(() => `blob:font-test-${++blobSeq}`)
  }

  if (typeof URL.revokeObjectURL !== "function") {
    revokeObjectUrlSpy = vi.fn()
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: revokeObjectUrlSpy,
    })
  } else {
    revokeObjectUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
  }

  // Mock FontFace & document.fonts so lifecycle cleanup is directly verified
  class MockFontFace {
    family: string
    constructor(family: string) {
      this.family = family
    }
    load() {
      return Promise.resolve(this)
    }
  }
  vi.stubGlobal("FontFace", MockFontFace)
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: {
      add: fontAddSpy,
      delete: fontDeleteSpy,
    },
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  toolTransfers.clear()
})

describe("FontSubsetterPage", () => {
  it("supports ?feature= deep linking across all 3 modes with exactly one data-primary-input per active tab", () => {
    const cases: Array<{ feature: string; expectedTabText: string }> = [
      { feature: "subset", expectedTabText: "字体子集化精简" },
      { feature: "convert", expectedTabText: "WOFF2 格式互转" },
      { feature: "inspect", expectedTabText: "字体体检与字形网格" },
    ]

    for (const item of cases) {
      const { unmount } = renderInMain(
        <ToolRuntimeParamsProvider params={{ feature: item.feature }}>
          <FontSubsetterPage />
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

  it("loads demo font, preserves state on disguised invalid file, renders distinct SendToMenu sources, and cleans up ObjectURL & FontFace on unmount", async () => {
    const demoBytes = createDemoFontBytes()
    const fakeWoff2Bytes = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00, 0x01, 0x00, 0x00])

    vi.spyOn(fontClient, "subsetFontInWorker").mockResolvedValue({
      file: new File([fakeWoff2Bytes], "ToolStationDemo-Regular-subset.woff2", {
        type: "font/woff2",
      }),
      bytes: fakeWoff2Bytes,
      outputFormat: "woff2",
      beforeBytes: demoBytes.byteLength,
      afterBytes: fakeWoff2Bytes.byteLength,
      keptGlyphCount: 10,
      keptCodepointCount: 9,
      unicodeRange: "U+0041-0048, U+4E2D",
      elapsedMs: 12,
    })

    vi.spyOn(fontClient, "convertFontInWorker").mockResolvedValue({
      file: new File([fakeWoff2Bytes], "ToolStationDemo-Regular-converted.woff2", {
        type: "font/woff2",
      }),
      bytes: fakeWoff2Bytes,
      outputFormat: "woff2",
      beforeBytes: demoBytes.byteLength,
      afterBytes: fakeWoff2Bytes.byteLength,
      elapsedMs: 8,
    })

    const { unmount } = renderInMain(<FontSubsetterPage />)

    // 1. Load built-in demo font
    fireEvent.click(screen.getByRole("button", { name: /加载内置示例字体/ }))
    await waitFor(() => {
      expect(screen.getByText("ToolStationDemo-Regular.otf")).toBeInTheDocument()
    })
    await waitFor(() => {
      expect(fontAddSpy).toHaveBeenCalledTimes(1)
    })

    // 2. Run subset -> verify 2 distinct SendToMenu sources (file + css)
    fireEvent.click(screen.getByRole("button", { name: /生成精简子集字体/ }))
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /font-subsetter-subset-file/ }),
      ).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: /font-subsetter-subset-css/ }),
      ).toBeInTheDocument()
    })

    // 3. Trigger download (creates ObjectURL + timer) — do NOT wait 1s so unmount must revoke it synchronously
    fireEvent.click(screen.getByRole("button", { name: /下载子集字体/ }))
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1)
    expect(revokeObjectUrlSpy).not.toHaveBeenCalled()

    // 4. Attempt to load disguised invalid file (fake.ttf with text/html MIME) -> must keep loaded demo font & subset result!
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const disguised = new File(["<html>bad</html>"], "fake.ttf", { type: "text/html" })
    fireEvent.change(fileInput, { target: { files: [disguised] } })

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument()
    })
    // Existing loaded font and subset output MUST still be intact
    expect(screen.getByText("ToolStationDemo-Regular.otf")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /font-subsetter-subset-file/ }),
    ).toBeInTheDocument()

    // 5. Switch to Convert tab -> verify distinct SendToMenu sources
    activateTab(screen.getByRole("tab", { name: "WOFF2 格式互转" }))
    expect(
      screen.getByRole("button", { name: /font-subsetter-convert-css/ }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /开始格式转换/ }))
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /font-subsetter-convert-file/ }),
      ).toBeInTheDocument()
    })

    // 6. Switch to Inspect tab -> verify searchable declarative SVG glyph grid
    activateTab(screen.getByRole("tab", { name: "字体体检与字形网格" }))
    const searchInput = screen.getByLabelText(/按字符、字形名或十六进制码点检索/)
    fireEvent.change(searchInput, { target: { value: "U+4E2D" } })
    await waitFor(() => {
      expect(screen.getByText("U+4E2D")).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole("button", { name: /U\+4E2D/ }))
    expect(screen.getByRole("button", { name: /复制 CSS 转义/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /复制 HTML 实体/ })).toBeInTheDocument()

    // 7. Unmount MUST synchronously revoke pending download ObjectURL AND delete preview FontFace
    unmount()
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith("blob:font-test-1")
    expect(fontDeleteSpy).toHaveBeenCalledTimes(1)
  })

  it("rejects raw invalid Blobs via useIncomingInput without forging extensions", async () => {
    const badBlob = new Blob(["%PDF-1.7"], { type: "application/pdf" })
    const handoffId = toolTransfers.put(badBlob, "test-source", "font-subsetter")
    window.history.replaceState(null, "", `/tools/font-subsetter#handoff=${handoffId}`)

    renderInMain(<FontSubsetterPage />)

    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          title: expect.stringContaining("MIME"),
          variant: "destructive",
        }),
      )
    })
    expect(screen.queryByText(/incoming-font/)).not.toBeInTheDocument()
  })
})
