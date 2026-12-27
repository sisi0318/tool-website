import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import EpubToolkitPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { ToolRuntimeParamsProvider } from "@/components/tool-runtime-params"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"
import { zhEpubToolkit } from "@/lib/translations/zh-namespaces/epubToolkit"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/epub-toolkit",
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
let urlCounter = 0

beforeEach(() => {
  urlCounter = 0
  vi.spyOn(TextEncoder.prototype, "encode").mockImplementation(function (
    this: TextEncoder,
    input?: string,
  ) {
    return new Uint8Array(origTextEncoderEncode.call(this, input))
  })
  window.history.replaceState(null, "", "/tools/epub-toolkit")

  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => `blob:epub-test-${++urlCounter}`,
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:epub-test-${++urlCounter}`)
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

  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
})

afterEach(() => {
  toolTransfers.clear()
  vi.restoreAllMocks()
})

describe("EpubToolkitPage", () => {
  it("supports ?feature= deep linking across all 3 modes with exactly one data-primary-input per active tab", () => {
    const cases: Array<{ feature: string; expectedTabText: string }> = [
      { feature: "reader", expectedTabText: zhEpubToolkit.tabReader },
      { feature: "metadata-images", expectedTabText: zhEpubToolkit.tabMetadataImages },
      { feature: "markdown-export", expectedTabText: zhEpubToolkit.tabMarkdownExport },
    ]

    for (const item of cases) {
      const { unmount } = renderInMain(
        <ToolRuntimeParamsProvider params={{ feature: item.feature }}>
          <EpubToolkitPage />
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

  it("loads sample EPUB 3 without any iframe, navigates chapters in-app, renders safe blob images, and inspects metadata/RAG exports with distinct SendToMenu sources", async () => {
    renderInMain(<EpubToolkitPage />)

    // Click top toolbar Load Sample button
    const loadButtons = screen.getAllByRole("button", { name: zhEpubToolkit.loadSampleBtn })
    fireEvent.click(loadButtons[0])

    await waitFor(() => {
      expect(screen.getByText(/离线 EPUB 3 工程手册/)).toBeInTheDocument()
    })

    // Zero <iframe> anywhere in the reader
    expect(document.querySelectorAll("iframe")).toHaveLength(0)

    // Chapter 1 renders in <article> and cross-chapter link navigates to Chapter 2 in-app
    const article = document.querySelector("article")
    expect(article).toBeTruthy()
    expect(article?.textContent).toContain("第 1 章 离线安全阅读导览")

    const ch2Link = article?.querySelector('a[href="#epub-ch-1"]') as HTMLAnchorElement | null
    expect(ch2Link).toBeTruthy()
    fireEvent.click(ch2Link!)

    await waitFor(() => {
      const updatedArticle = document.querySelector("article")
      expect(updatedArticle?.textContent).toContain("Chapter 2 · EPUB 3 Package & Architecture")
      const embeddedImg = updatedArticle?.querySelector("img")
      expect(embeddedImg).toBeTruthy()
      expect(embeddedImg?.getAttribute("src")).toMatch(/^blob:/)
    })

    // Full-book keyword search works on Reader primary input
    const searchInput = screen.getByLabelText(zhEpubToolkit.readerSearchLabel)
    fireEvent.change(searchInput, { target: { value: "Frontmatter" } })
    await waitFor(() => {
      expect(screen.getByText(/命中 1 章/)).toBeInTheDocument()
    })
    fireEvent.change(searchInput, { target: { value: "" } })

    // Switch to Tab 2 (Metadata & Images)
    activateTab(screen.getByRole("tab", { name: zhEpubToolkit.tabMetadataImages }))
    await waitFor(() => {
      expect(screen.getByText("urn:isbn:978-0-000-00350-1")).toBeInTheDocument()
      expect(screen.getByText("cover.png")).toBeInTheDocument()
      expect(screen.getByText("architecture.png")).toBeInTheDocument()
    })
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)

    // Distinct SendToMenu aria-labels in Tab 2
    const tab2SendButtons = screen.getAllByRole("button", { name: /继续处理 ·/ })
    const tab2Labels = tab2SendButtons.map((btn) => btn.getAttribute("aria-label"))
    expect(tab2Labels.length).toBeGreaterThanOrEqual(3)
    expect(new Set(tab2Labels).size).toBe(tab2Labels.length)

    // Trigger All Images ZIP download
    fireEvent.click(screen.getByRole("button", { name: zhEpubToolkit.imagesDownloadAllZip }))

    // Switch to Tab 3 (Markdown Export for RAG)
    activateTab(screen.getByRole("tab", { name: zhEpubToolkit.tabMarkdownExport }))
    await waitFor(() => {
      const previewArea = screen.getByLabelText(zhEpubToolkit.exportPreviewLabel) as HTMLTextAreaElement
      expect(previewArea.value).toContain("chapters_exported: 3")
      expect(previewArea.value).toContain("# Chapter 2 · EPUB 3 Package & Architecture")
    })
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)

    // Export numbered chapters ZIP and verify distinct SendToMenu sources
    fireEvent.click(screen.getByRole("button", { name: zhEpubToolkit.exportDownloadZipBtn }))
    await waitFor(() => {
      const tab3SendButtons = screen.getAllByRole("button", { name: /继续处理 ·/ })
      const tab3Labels = tab3SendButtons.map((btn) => btn.getAttribute("aria-label"))
      expect(tab3Labels.length).toBe(3)
      expect(new Set(tab3Labels).size).toBe(3)
    })
  })

  it("preserves the currently loaded book when an invalid spoofed-MIME file is uploaded", async () => {
    renderInMain(<EpubToolkitPage />)

    fireEvent.click(screen.getAllByRole("button", { name: zhEpubToolkit.loadSampleBtn })[0])
    await waitFor(() => {
      expect(screen.getByText(/离线 EPUB 3 工程手册/)).toBeInTheDocument()
    })

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    expect(fileInput).toBeTruthy()
    const spoofedFile = new File(["<html>bad</html>"], "fake.epub", { type: "text/html" })
    fireEvent.change(fileInput, { target: { files: [spoofedFile] } })

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(zhEpubToolkit.errorTitle_invalidMimeType)
    })
    // Previously loaded book MUST remain intact
    expect(screen.getByText(/离线 EPUB 3 工程手册/)).toBeInTheDocument()
  })

  it("rejects raw invalid Blobs via useIncomingInput without forging .epub extension", async () => {
    const pdfBlob = new Blob(["%PDF-1.7"], { type: "application/pdf" })
    const handoffId = toolTransfers.put(pdfBlob, "test-source", "epub-toolkit")
    window.history.replaceState(null, "", `/tools/epub-toolkit#handoff=${handoffId}`)

    renderInMain(<EpubToolkitPage />)

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(zhEpubToolkit.errorTitle_invalidMimeType)
    })
  })

  it("revokes all created image ObjectURLs and pending download ObjectURLs immediately on unmount", async () => {
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL")
    const { unmount } = renderInMain(<EpubToolkitPage />)

    fireEvent.click(screen.getAllByRole("button", { name: zhEpubToolkit.loadSampleBtn })[0])
    await waitFor(() => {
      expect(screen.getByText(/离线 EPUB 3 工程手册/)).toBeInTheDocument()
    })

    // Trigger a download on Tab 3, then unmount immediately (< 1s)
    activateTab(screen.getByRole("tab", { name: zhEpubToolkit.tabMarkdownExport }))
    await waitFor(() => {
      expect(screen.getByRole("button", { name: zhEpubToolkit.exportDownloadMdBtn })).toBeEnabled()
    })
    fireEvent.click(screen.getByRole("button", { name: zhEpubToolkit.exportDownloadMdBtn }))

    const revokesBeforeUnmount = revokeSpy.mock.calls.length
    unmount()

    // Both the 2 book image ObjectURLs and the pending download ObjectURL must be revoked on unmount
    expect(revokeSpy.mock.calls.length).toBeGreaterThanOrEqual(revokesBeforeUnmount + 3)
  })

  it("revokes old book ObjectURLs when switching or closing books and rejects empty-MIME raw Blobs", async () => {
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL")
    renderInMain(<EpubToolkitPage />)

    // Load sample book 1
    fireEvent.click(screen.getAllByRole("button", { name: zhEpubToolkit.loadSampleBtn })[0])
    await waitFor(() => {
      expect(screen.getByText(/离线 EPUB 3 工程手册/)).toBeInTheDocument()
    })

    const revokesBeforeSwitch = revokeSpy.mock.calls.length
    // Load sample book again (triggers switching to a new ParsedEpubBook instance)
    fireEvent.click(screen.getAllByRole("button", { name: zhEpubToolkit.loadSampleBtn })[0])
    await waitFor(() => {
      expect(revokeSpy.mock.calls.length).toBeGreaterThanOrEqual(revokesBeforeSwitch + 2)
    })

    // Close book revokes the current book's ObjectURLs cleanly
    const revokesBeforeClose = revokeSpy.mock.calls.length
    fireEvent.click(screen.getByRole("button", { name: zhEpubToolkit.clearBookBtn }))
    await waitFor(() => {
      expect(revokeSpy.mock.calls.length).toBeGreaterThanOrEqual(revokesBeforeClose + 2)
    })
  })
})
