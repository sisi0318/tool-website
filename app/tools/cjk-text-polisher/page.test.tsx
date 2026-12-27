import React from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import CjkTextPolisherPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { ToolRuntimeParamsProvider } from "@/components/tool-runtime-params"
import { CJK_POLISHER_LIMITS } from "@/lib/cjk-text-polisher-tools"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

const routerPushMock = vi.fn()
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPushMock, replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/cjk-text-polisher",
}))

vi.mock("@/hooks/use-translations", () => ({
  useTranslations: (namespace: string, inlineDict?: Record<string, string>) => {
    const sharedBucket = (zh as Record<string, unknown>)[namespace] as
      | Record<string, string>
      | undefined
    return (key: string) => inlineDict?.[key] ?? sharedBucket?.[key] ?? key
  },
}))

const toastMock = vi.fn()
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastMock }) }))

beforeEach(() => {
  toastMock.mockClear()
  routerPushMock.mockClear()
  window.history.replaceState(null, "", "/tools/cjk-text-polisher")

  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:cjk-polisher-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:cjk-polisher-test")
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
  if (!navigator.clipboard) {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
        readText: vi.fn().mockResolvedValue(""),
      },
    })
  } else {
    vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
  }
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
})

afterEach(() => {
  toolTransfers.clear()
  vi.restoreAllMocks()
})

describe("CjkTextPolisherPage", () => {
  it("keeps a unique data-primary-input and distinct semantic SendToMenu sources in Diff mode", async () => {
    render(
      <main>
        <CjkTextPolisherPage />
      </main>,
    )

    const textarea = screen.getByLabelText("待润色原文输入框") as HTMLTextAreaElement
    expect(findPrimaryField(document)).toBe(textarea)
    expect(document.querySelectorAll("[data-primary-input]").length).toBe(1)

    // Switch to Diff mode so both SendToMenu controls are rendered
    fireEvent.click(screen.getByRole("radio", { name: "逐处变更 Diff 高亮" }))
    await waitFor(() => {
      expect(screen.getByTestId("polisher-diff-view")).toBeInTheDocument()
    })

    const sendLabels = screen
      .getAllByRole("button")
      .map((btn) => btn.getAttribute("aria-label") ?? "")
      .filter((label) => label.includes("继续处理"))
    expect(sendLabels).toHaveLength(2)
    expect(new Set(sendLabels).size).toBe(2)
  })

  it("polishes Markdown sample live while protecting Frontmatter, code blocks, LaTeX, and link URLs", async () => {
    render(
      <main>
        <CjkTextPolisherPage />
      </main>,
    )

    const preview = screen.getByTestId("polisher-output-preview")
    expect(preview.textContent).toContain("欢迎使用 Next.js16 与 React19 进行开发！")
    expect(preview.textContent).toContain("[Next.js 官方文档](https://nextjs.org/docs/v1.2.3)")
    expect(preview.textContent).toContain("title: Next.js16与React19技术指南")
    expect(preview.textContent).toContain('const notice = "欢迎使用Next.js16,版本v1.2.3!";')
    expect(preview.textContent).toContain("Hello, world! This is a pure English sentence")

    // Verify stats ribbon renders
    const statsBar = screen.getByTestId("polisher-stats-bar")
    expect(statsBar.textContent).toContain("受保护片段")
    expect(statsBar.textContent).toContain("补齐空格")
  })

  it("supports presets, samples, quote style switching, copy, download, and cross-tool handoffs", async () => {
    render(
      <main>
        <CjkTextPolisherPage />
      </main>,
    )

    // Load PDF / OCR sample
    fireEvent.click(screen.getByRole("button", { name: "PDF / OCR 论文断行" }))
    await waitFor(() => {
      const out = screen.getByTestId("polisher-output-preview").textContent ?? ""
      expect(out).toContain("Transformer 架构在中文长文本处理任务上的表现")
      expect(out).toContain("algorithm 后")
      expect(out).toContain("multimodal 与 autoregressive 模型")
    })

    // Load copywriting sample and switch to corner quotes
    fireEvent.click(screen.getByRole("button", { name: "产品公告文案" }))
    fireEvent.click(screen.getByRole("radio", { name: "直角引号（「...」）" }))
    await waitFor(() => {
      const out = screen.getByTestId("polisher-output-preview").textContent ?? ""
      expect(out).toContain("「盘古之白」")
      expect(out).toContain("V2.5 版本正式发布！")
    })

    // Copy & download
    fireEvent.click(screen.getByRole("button", { name: "复制结果" }))
    await waitFor(() => {
      expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: "已复制到剪贴板" }))
    })
    fireEvent.click(screen.getByRole("button", { name: "下载 .md" }))
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining(".md") }),
    )

    // Quick handoff to /tools/markdown
    fireEvent.click(screen.getByRole("button", { name: "送往 Markdown 预览" }))
    expect(routerPushMock).toHaveBeenCalledWith(expect.stringContaining("/tools/markdown#handoff="))
  })

  it("responds to useToolRuntimeParams ?feature=pdf-unwrap and ?feature=diff", async () => {
    const { rerender } = render(
      <ToolRuntimeParamsProvider params={{ feature: "pdf-unwrap" }}>
        <CjkTextPolisherPage />
      </ToolRuntimeParamsProvider>,
    )

    const unwrapSwitch = screen.getByLabelText("智能缝合 PDF / OCR 伪硬回车")
    expect(unwrapSwitch).toHaveAttribute("aria-checked", "true")

    rerender(
      <ToolRuntimeParamsProvider params={{ feature: "diff" }}>
        <CjkTextPolisherPage />
      </ToolRuntimeParamsProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId("polisher-diff-view")).toBeInTheDocument()
    })
  })

  it("unwraps useIncomingInput transfer.value for text and enforces 2 MB size limit on incoming files", async () => {
    const textId = toolTransfers.put(
      "传入测试Next.js16,性能提升50%!",
      "ocr",
      "cjk-text-polisher",
    )
    window.history.replaceState(
      null,
      "",
      `/tools/cjk-text-polisher#handoff=${encodeURIComponent(textId)}`,
    )

    const { unmount } = render(
      <main>
        <CjkTextPolisherPage />
      </main>,
    )

    await waitFor(() => {
      const out = screen.getByTestId("polisher-output-preview").textContent ?? ""
      expect(out).toBe("传入测试 Next.js16，性能提升 50%！")
    })
    unmount()

    // Oversized file handoff (> 2 MB)
    const oversizedBlob = new File(["a"], "huge.md", { type: "text/markdown" })
    Object.defineProperty(oversizedBlob, "size", {
      value: CJK_POLISHER_LIMITS.maxInputBytes + 1024,
    })
    const fileId = toolTransfers.put(oversizedBlob, "external-tool", "cjk-text-polisher")
    window.history.replaceState(
      null,
      "",
      `/tools/cjk-text-polisher#handoff=${encodeURIComponent(fileId)}`,
    )

    render(
      <main>
        <CjkTextPolisherPage />
      </main>,
    )

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("超过 2 MB")
    })
  })

  it("imports valid .md files via file input, rejects binary non-text files, and guards async reads with ioTaskSeqRef", async () => {
    render(
      <main>
        <CjkTextPolisherPage />
      </main>,
    )

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const mdText = "使用React19,构建提速50%!"
    const mdFile = new File([mdText], "notes.md", { type: "text/markdown" })
    mdFile.arrayBuffer = async () => new TextEncoder().encode(mdText).buffer
    fireEvent.change(fileInput, { target: { files: [mdFile] } })

    await waitFor(() => {
      expect(screen.getByTestId("polisher-output-preview").textContent).toBe(
        "使用 React19，构建提速 50%！",
      )
    })

    // Binary file rejection
    const binaryBytes = new Uint8Array([0x00, 0xff, 0xfe, 0x00])
    const binaryFile = new File([binaryBytes], "bad.txt", { type: "text/plain" })
    binaryFile.arrayBuffer = async () => binaryBytes.buffer
    fireEvent.change(fileInput, { target: { files: [binaryFile] } })

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("不是有效的 UTF-8 或 UTF-16")
    })

    // Race guard with ioTaskSeqRef: slow file superseded by sample click must be ignored
    let resolveSlow!: (buf: ArrayBuffer) => void
    const slowFile = new File(["迟到的内容"], "slow.md", { type: "text/markdown" })
    slowFile.arrayBuffer = () =>
      new Promise<ArrayBuffer>((resolve) => {
        resolveSlow = resolve
      })
    fireEvent.change(fileInput, { target: { files: [slowFile] } })

    fireEvent.click(screen.getByRole("button", { name: "产品公告文案" }))
    await waitFor(() => {
      expect(screen.getByTestId("polisher-output-preview").textContent).toContain("V2.5 版本正式发布！")
    })

    await act(async () => {
      resolveSlow(new TextEncoder().encode("迟到的内容").buffer)
      await Promise.resolve()
    })

    expect(screen.getByTestId("polisher-output-preview").textContent).toContain("V2.5 版本正式发布！")
    expect(screen.getByTestId("polisher-output-preview").textContent).not.toContain("迟到的内容")
  })
})
