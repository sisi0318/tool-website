import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import DocMarkdownConverterPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { buildSampleDocxBytes } from "@/lib/doc-markdown-converter-tools"
import { toolTransfers } from "@/lib/tool-transfer"
import { en } from "@/lib/translations/en"
import { zh } from "@/lib/translations/zh"
import { zhDocMarkdownConverter } from "@/lib/translations/zh-namespaces/docMarkdownConverter"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/doc-markdown-converter",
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

beforeEach(() => {
  window.history.replaceState(null, "", "/tools/doc-markdown-converter")
  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:doc-md-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:doc-md-test")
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

describe("DocMarkdownConverterPage", () => {
  it("has 100% key parity between zh and en docMarkdownConverter translation dictionaries", () => {
    const zhKeys = Object.keys(zhDocMarkdownConverter).sort()
    const enKeys = Object.keys(en.docMarkdownConverter).sort()
    expect(enKeys).toEqual(zhKeys)
  })

  it("generates and converts sample .docx with embedded image extraction and distinct SendToMenu sources", async () => {
    render(
      <main>
        <DocMarkdownConverterPage />
      </main>,
    )

    fireEvent.click(screen.getByRole("button", { name: zhDocMarkdownConverter.docxLoadSample }))

    await waitFor(() => {
      const output = screen.getByLabelText(zhDocMarkdownConverter.docxOutputTabMd) as HTMLTextAreaElement
      expect(output.value).toContain("Q3 产品架构评审纪要")
      expect(output.value).toContain("images/image-001.png")
    })

    // Extracted image card is displayed
    expect(screen.getByText("images/image-001.png")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: zhDocMarkdownConverter.docxDownloadZip }),
    ).toBeInTheDocument()

    // Distinct SendToMenu aria-labels (no duplicate source labels)
    const sendButtons = screen.getAllByRole("button", { name: /继续处理 ·/ })
    const labels = sendButtons.map((btn) => btn.getAttribute("aria-label"))
    expect(labels.length).toBeGreaterThanOrEqual(2)
    expect(new Set(labels).size).toBe(labels.length)

    // Switch Tab 1 output to Safe Preview and verify embedded image retains a valid blob: src
    fireEvent.click(screen.getByRole("radio", { name: zhDocMarkdownConverter.docxOutputTabPreview }))
    await waitFor(() => {
      const article = document.querySelector("article")
      expect(article).toBeTruthy()
      const previewImg = article?.querySelector("img")
      expect(previewImg).toBeTruthy()
      expect(previewImg?.getAttribute("src")).toMatch(/^blob:/)
    })
  })

  it("rejects legacy binary .doc files with a friendly alert", async () => {
    const { container } = render(
      <main>
        <DocMarkdownConverterPage />
      </main>,
    )

    const legacyBytes = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x01, 0x02])
    const legacyFile = new File([legacyBytes], "legacy-report.doc", {
      type: "application/msword",
    })
    // Polyfill File.prototype.arrayBuffer if jsdom lacks it or ensure exact bytes
    Object.defineProperty(legacyFile, "arrayBuffer", {
      value: () => Promise.resolve(legacyBytes.buffer),
    })

    const fileInput = container.querySelector("input[type='file']") as HTMLInputElement
    expect(fileInput).toBeTruthy()
    fireEvent.change(fileInput, { target: { files: [legacyFile] } })

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        zhDocMarkdownConverter.errorTitle_legacyDocUnsupported,
      )
    })
  })

  it("handles clipboard rich text paste on Tab 2, sanitizes XSS, and exposes unique primary input", async () => {
    render(
      <main>
        <DocMarkdownConverterPage />
      </main>,
    )

    activateTab(screen.getByRole("tab", { name: zhDocMarkdownConverter.tabHtmlToMd }))

    const pasteArea = await screen.findByLabelText(zhDocMarkdownConverter.richPasteLabel)
    expect(findPrimaryField()).toBe(pasteArea)

    const clipboardHtml =
      '<div style="color:red"><script>alert(1)</script><h2>飞书标题</h2><p>包含 <span style="font-weight:700">加粗重点</span> 与 <a href="https://example.com" onclick="alert(2)">链接</a></p></div>'
    fireEvent.paste(pasteArea, {
      clipboardData: {
        getData: (type: string) =>
          type === "text/html" ? clipboardHtml : "飞书标题 包含加粗重点与链接",
      },
    })

    await waitFor(() => {
      const mdOutput = screen.getByLabelText(zhDocMarkdownConverter.richOutputTabMd) as HTMLTextAreaElement
      expect(mdOutput.value).toContain("## 飞书标题")
      expect(mdOutput.value).toContain("**加粗重点**")
      expect(mdOutput.value).toContain("[链接](https://example.com)")
      expect(mdOutput.value).not.toContain("alert(")
    })
  })

  it("builds real .docx on Tab 3 and immediately invalidates stale build when Markdown or options change", async () => {
    render(
      <main>
        <DocMarkdownConverterPage />
      </main>,
    )

    activateTab(screen.getByRole("tab", { name: zhDocMarkdownConverter.tabMdToDocx }))

    const mdInput = await screen.findByPlaceholderText(zhDocMarkdownConverter.mdInputPlaceholder)
    expect(findPrimaryField()).toBe(mdInput)

    fireEvent.click(screen.getByRole("button", { name: zhDocMarkdownConverter.mdLoadSample }))

    // Live preview preserves GFM task list markers as ☑/☐ with zero <input> elements
    await waitFor(() => {
      const article = document.querySelector("article")
      expect(article?.textContent).toContain("☑")
      expect(article?.textContent).toContain("☐")
      expect(article?.querySelector("input")).toBeNull()
    })

    fireEvent.click(screen.getByRole("button", { name: zhDocMarkdownConverter.mdGenerateDocx }))

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /下载 .*\.docx/ })).toBeInTheDocument()
    })

    // Modifying author metadata must immediately clear the stale .docx download button
    const authorInput = screen.getByLabelText(zhDocMarkdownConverter.mdDocAuthorLabel)
    fireEvent.change(authorInput, { target: { value: "Updated Author" } })

    expect(screen.queryByRole("button", { name: /下载 .*\.docx/ })).not.toBeInTheDocument()
    expect(screen.getByText(zhDocMarkdownConverter.mdStaleNotice)).toBeInTheDocument()
  })

  it("unwraps transfer.value in useIncomingInput and auto-routes .docx, HTML, and Markdown payloads", async () => {
    // 1. Incoming HTML text -> Tab 2
    const htmlTransferId = toolTransfers.put(
      "<h1>Transferred Heading</h1><p>Hello <strong>HTML</strong></p>",
      "markdown",
    )
    window.history.replaceState(
      null,
      "",
      `/tools/doc-markdown-converter#handoff=${encodeURIComponent(htmlTransferId)}`,
    )

    const { unmount } = render(
      <main>
        <DocMarkdownConverterPage />
      </main>,
    )

    await waitFor(() => {
      const mdOutput = screen.getByLabelText(zhDocMarkdownConverter.richOutputTabMd) as HTMLTextAreaElement
      expect(mdOutput.value).toContain("# Transferred Heading")
      expect(mdOutput.value).toContain("**HTML**")
      expect(mdOutput.value).not.toContain('"valueType"')
    })
    unmount()

    // 2. Incoming Markdown text -> Tab 3
    const mdTransferId = toolTransfers.put("# Incoming RFC\n\n- Bullet one", "diff")
    window.history.replaceState(
      null,
      "",
      `/tools/doc-markdown-converter#handoff=${encodeURIComponent(mdTransferId)}`,
    )

    const second = render(
      <main>
        <DocMarkdownConverterPage />
      </main>,
    )

    await waitFor(() => {
      const textarea = screen.getByPlaceholderText(
        zhDocMarkdownConverter.mdInputPlaceholder,
      ) as HTMLTextAreaElement
      expect(textarea.value).toBe("# Incoming RFC\n\n- Bullet one")
    })
    second.unmount()

    // 3. Incoming .docx File -> Tab 1
    const sampleBytes = await buildSampleDocxBytes()
    const docxFile = new File([sampleBytes], "incoming-spec.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    })
    Object.defineProperty(docxFile, "arrayBuffer", {
      value: () => Promise.resolve(sampleBytes.buffer),
    })
    const fileTransferId = toolTransfers.put(docxFile, "office-viewer")
    window.history.replaceState(
      null,
      "",
      `/tools/doc-markdown-converter#handoff=${encodeURIComponent(fileTransferId)}`,
    )

    render(
      <main>
        <DocMarkdownConverterPage />
      </main>,
    )

    await waitFor(() => {
      const output = screen.getByLabelText(zhDocMarkdownConverter.docxOutputTabMd) as HTMLTextAreaElement
      expect(output.value).toContain("Q3 产品架构评审纪要")
    })
  })
})
