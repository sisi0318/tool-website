import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import ParquetSqlWorkbenchPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { ToolRuntimeParamsProvider } from "@/components/tool-runtime-params"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

const pushMock = vi.fn()

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/parquet-sql-workbench",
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
  pushMock.mockReset()
  // jsdom uses Node's TextEncoder whose output fails `instanceof jsdom.Uint8Array` inside hyparquet-writer.
  // Wrap encode() in tests so returned bytes belong to the active jsdom realm.
  vi.spyOn(TextEncoder.prototype, "encode").mockImplementation(function (
    this: TextEncoder,
    input?: string,
  ) {
    return new Uint8Array(origTextEncoderEncode.call(this, input))
  })
  window.history.replaceState(null, "", "/tools/parquet-sql-workbench")
  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:parquet-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:parquet-test")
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
})

describe("ParquetSqlWorkbenchPage", () => {
  it("supports ?feature= deep linking across all 3 pure-JS modes with a single data-primary-input each", () => {
    const cases: Array<{ feature: string; expectedTabText: string }> = [
      { feature: "preview", expectedTabText: "秒开预览" },
      { feature: "schema", expectedTabText: "Schema 与体检" },
      { feature: "convert", expectedTabText: "双向互转" },
    ]

    for (const item of cases) {
      const { unmount } = renderInMain(
        <ToolRuntimeParamsProvider params={{ feature: item.feature }}>
          <ParquetSqlWorkbenchPage />
        </ToolRuntimeParamsProvider>,
      )
      const tab = screen.getByRole("tab", { name: item.expectedTabText })
      expect(tab).toHaveAttribute("data-state", "active")

      // Exactly one data-primary-input per active tab
      const primaryInputs = document.querySelectorAll("main [data-primary-input]")
      expect(primaryInputs).toHaveLength(1)
      expect(findPrimaryField(document)).toBe(primaryInputs[0])

      unmount()
    }
  })

  it("loads built-in sample Parquet, renders preview & schema/RowGroups, and keeps existing dataset when an invalid file is dropped", async () => {
    renderInMain(<ParquetSqlWorkbenchPage />)

    // Click top-bar sample loader
    const sampleButtons = screen.getAllByRole("button", { name: "加载内置示例数据集" })
    fireEvent.click(sampleButtons[0]!)

    // Wait for real hyparquet-writer + hyparquet preview to render
    await waitFor(() => {
      expect(screen.getByText("sample-telemetry.parquet")).toBeInTheDocument()
      expect(screen.getAllByText("api-gateway").length).toBeGreaterThan(0)
    })

    // Dropping an invalid spoofed MIME file must show alert and NOT clear sample-telemetry.parquet
    const dropInputs = document.querySelectorAll('input[type="file"]')
    const mainFileInput = dropInputs[0] as HTMLInputElement
    const spoofedFile = new File(["%PDF-1.7 fake"], "evil.parquet", { type: "application/pdf" })
    fireEvent.change(mainFileInput, { target: { files: [spoofedFile] } })

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument()
    })
    // Existing loaded dataset must remain intact!
    expect(screen.getByText("sample-telemetry.parquet")).toBeInTheDocument()
    expect(screen.getAllByText("api-gateway").length).toBeGreaterThan(0)

    // Switch to Schema tab and verify RowGroups & KV metadata rendered
    activateTab(screen.getByRole("tab", { name: "Schema 与体检" }))
    await waitFor(() => {
      expect(screen.getByText("RowGroup #1")).toBeInTheDocument()
      expect(screen.getByText("RowGroup #2")).toBeInTheDocument()
      expect(screen.getByText("tool_station")).toBeInTheDocument()
    })
  })

  it("rejects incoming raw Blob with empty or non-parquet MIME without clearing loaded dataset", async () => {
    const emptyMimeBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "" })
    const handoffId = toolTransfers.put(emptyMimeBlob, "external-tool")

    const { rerender } = renderInMain(
      <ToolRuntimeParamsProvider params={{}}>
        <ParquetSqlWorkbenchPage />
      </ToolRuntimeParamsProvider>,
    )

    // First load valid sample dataset
    fireEvent.click(screen.getAllByRole("button", { name: "加载内置示例数据集" })[0]!)
    await waitFor(() => {
      expect(screen.getByText("sample-telemetry.parquet")).toBeInTheDocument()
    })

    // Deliver invalid raw Blob handoff while keeping the same mounted component
    rerender(
      <main>
        <ToolRuntimeParamsProvider params={{ handoff: handoffId }}>
          <ParquetSqlWorkbenchPage />
        </ToolRuntimeParamsProvider>
      </main>,
    )

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument()
    })
    // Existing valid dataset stays loaded
    expect(screen.getByText("sample-telemetry.parquet")).toBeInTheDocument()
  })

  it("exports loaded Parquet directly to /tools/sql-data-sandbox via one-click handoff button", async () => {
    renderInMain(<ParquetSqlWorkbenchPage />)

    fireEvent.click(screen.getAllByRole("button", { name: "加载内置示例数据集" })[0]!)
    await waitFor(() => {
      expect(screen.getByText("sample-telemetry.parquet")).toBeInTheDocument()
    })

    const previewSendTo = screen.getByRole("button", { name: /parquet-preview-csv/i })
    expect(previewSendTo).toBeInTheDocument()

    // Click one-click "Open in SQL Sandbox" button
    fireEvent.click(screen.getByRole("button", { name: "在 SQL 沙盒中查询" }))
    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledTimes(1)
    })

    const handoffUrl = String(pushMock.mock.calls[0]?.[0] ?? "")
    expect(handoffUrl).toMatch(/^\/tools\/sql-data-sandbox#handoff=/)
    const handoffId = decodeURIComponent(handoffUrl.split("#handoff=")[1] ?? "")
    const transfer = toolTransfers.take(handoffId)
    expect(transfer?.value).toBeInstanceOf(File)
    expect((transfer?.value as File).name).toBe("sample-telemetry-export.csv")
  })

  it("converts CSV to Parquet in Convert tab and loads the generated Parquet back into preview", async () => {
    renderInMain(
      <ToolRuntimeParamsProvider params={{ feature: "convert" }}>
        <ParquetSqlWorkbenchPage />
      </ToolRuntimeParamsProvider>,
    )

    // Switch Convert sub-mode to CSV / JSONL / JSON -> Parquet
    fireEvent.click(screen.getByRole("radio", { name: /CSV \/ JSONL \/ JSON → Parquet/i }))

    // Ensure exactly one data-primary-input in create sub-mode too
    expect(document.querySelectorAll("main [data-primary-input]")).toHaveLength(1)

    fireEvent.click(screen.getByRole("button", { name: "填入示例 CSV" }))
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "生成标准 .parquet 文件" })).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole("button", { name: "生成标准 .parquet 文件" }))
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "一键载入检视" })).toBeInTheDocument()
    })
    expect(screen.getByRole("button", { name: /parquet-built-file/i })).toBeInTheDocument()

    // Click "Inspect Generated Parquet" -> switches to preview and renders WIDGET-A
    fireEvent.click(screen.getByRole("button", { name: "一键载入检视" }))
    await waitFor(() => {
      expect(screen.getByText("converted-table.parquet")).toBeInTheDocument()
      expect(screen.getByText("WIDGET-A")).toBeInTheDocument()
    })
  })

  it("exports loaded Parquet to CSV in Convert tab with distinct SendToMenu source, SQL Sandbox handoff, and BigInt cell detail dialog", async () => {
    renderInMain(<ParquetSqlWorkbenchPage />)

    fireEvent.click(screen.getAllByRole("button", { name: "加载内置示例数据集" })[0]!)
    await waitFor(() => {
      expect(screen.getByText("sample-telemetry.parquet")).toBeInTheDocument()
      expect(screen.getByText("9007199254741130")).toBeInTheDocument()
    })

    // Click expandable BigInt cell to inspect full value dialog
    fireEvent.click(screen.getByRole("button", { name: "9007199254741130" }))
    await waitFor(() => {
      expect(screen.getByText("单元格完整内容")).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole("button", { name: "关闭" }))

    // Switch to Convert tab (Parquet -> CSV export)
    activateTab(screen.getByRole("tab", { name: "双向互转" }))
    fireEvent.click(screen.getByRole("button", { name: "生成导出文件" }))
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /parquet-convert-text/i })).toBeInTheDocument()
      expect(screen.getByRole("link", { name: "下载文件" })).toBeInTheDocument()
    })

    // Export panel also provides a direct SQL Sandbox handoff button
    const sqlButtons = screen.getAllByRole("button", { name: "在 SQL 沙盒中查询" })
    expect(sqlButtons.length).toBeGreaterThanOrEqual(2)
    fireEvent.click(sqlButtons[sqlButtons.length - 1]!)
    expect(pushMock).toHaveBeenCalledTimes(1)
    expect(String(pushMock.mock.calls[0]?.[0] ?? "")).toMatch(/^\/tools\/sql-data-sandbox#handoff=/)
  })

  it("rejects spoofed MIME or invalid tabular file upload in Convert tab without corrupting existing draft", async () => {
    renderInMain(
      <ToolRuntimeParamsProvider params={{ feature: "convert" }}>
        <ParquetSqlWorkbenchPage />
      </ToolRuntimeParamsProvider>,
    )

    fireEvent.click(screen.getByRole("radio", { name: /CSV \/ JSONL \/ JSON → Parquet/i }))
    fireEvent.click(screen.getByRole("button", { name: "填入示例 CSV" }))

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "生成标准 .parquet 文件" })).toBeInTheDocument()
    })
    const textarea = screen.getByLabelText("粘贴或上传 CSV / JSONL / JSON 数据") as HTMLTextAreaElement
    const originalCsv = textarea.value
    expect(originalCsv).toContain("WIDGET-A")

    // Hidden tabular text upload input is the second file input on the page
    const fileInputs = document.querySelectorAll('input[type="file"]')
    const tabularUploadInput = fileInputs[fileInputs.length - 1] as HTMLInputElement

    // 1. Spoofed PDF MIME disguised as .csv must be rejected and preserve existing CSV & parsed schema
    const spoofedCsv = new File(["%PDF-1.7 fake"], "evil.csv", { type: "application/pdf" })
    fireEvent.change(tabularUploadInput, { target: { files: [spoofedCsv] } })

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument()
    })
    expect(textarea.value).toBe(originalCsv)
    expect(screen.getByRole("button", { name: "生成标准 .parquet 文件" })).toBeInTheDocument()

    // 2. Malformed JSON text file must also be rejected BEFORE overwriting textarea or clearing parsed schema
    const brokenJson = new File(["{not valid json"], "broken.json", { type: "application/json" })
    fireEvent.change(tabularUploadInput, { target: { files: [brokenJson] } })

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument()
    })
    expect(textarea.value).toBe(originalCsv)
    expect(screen.getByRole("button", { name: "生成标准 .parquet 文件" })).toBeInTheDocument()
  })
})
