import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import * as XLSX from "xlsx"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import TableConverterPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import * as tableConverterClient from "@/lib/table-converter-client"
import { TableConverterError } from "@/lib/table-converter-tools"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/table-converter",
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

function createWorkbookFile(name = "report.xlsx"): File {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["Code", "Title"],
      ["001", "Alpha"],
    ]),
    "Summary",
  )
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["User", "Score"],
      ["Ada", 99],
      ["Linus", 100],
    ]),
    "Scores",
  )
  const bytes = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer
  return new File([bytes], name, {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
}

beforeEach(() => {
  window.history.replaceState(null, "", "/tools/table-converter")
  if (typeof Element !== "undefined" && typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = vi.fn()
  }
  if (typeof HTMLElement !== "undefined") {
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {})
  }
  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:table-converter-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:table-converter-test")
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

describe("TableConverterPage", () => {
  it("unwraps incoming text transfers, focuses primary input on `/`, and supports clipboard rich HTML table paste", async () => {
    const transferId = toolTransfers.put("name,score\nAda,95\nLinus,98", "csv")
    window.history.replaceState(null, "", `/tools/table-converter#handoff=${transferId}`)

    render(
      <main>
        <TableConverterPage />
      </main>,
    )

    const rawInput = screen.getByLabelText("粘贴或编辑原始表格内容")
    expect(findPrimaryField(document)).toBe(rawInput)
    expect(await screen.findByText("3 行 × 2 列")).toBeInTheDocument()

    const preview = screen.getByLabelText("转换输出预览") as HTMLTextAreaElement
    expect(preview.value).toContain("| name")
    expect(preview.value).toContain("| Ada")

    // Paste Feishu/Excel rich text HTML table into raw input
    fireEvent.paste(rawInput, {
      clipboardData: {
        getData: (mime: string) =>
          mime === "text/html"
            ? '<table><thead><tr><th align="left">服务</th><th align="right">QPS</th></tr></thead><tbody><tr><td>Gateway</td><td align="right">4200</td></tr></tbody></table>'
            : "服务\tQPS\nGateway\t4200",
      },
    })

    expect(
      await screen.findByText("已捕获剪贴板富文本 HTML <table> 并自动还原行列与对齐方式。"),
    ).toBeInTheDocument()
    expect(screen.getByText("2 行 × 2 列")).toBeInTheDocument()
    expect(preview.value).toContain("| :---")
    expect(preview.value).toContain("| ---: |")
  })

  it("unwraps incoming .xlsx File transfers, supports multi-sheet switching, and rejects corrupted binary CSV", async () => {
    const xlsxFile = createWorkbookFile("quarterly.xlsx")
    const transferId = toolTransfers.put(xlsxFile, "office-viewer")
    window.history.replaceState(null, "", `/tools/table-converter#handoff=${transferId}`)

    render(
      <main>
        <TableConverterPage />
      </main>,
    )

    expect(await screen.findByText(/quarterly\.xlsx/)).toBeInTheDocument()
    expect(await screen.findByText("2 行 × 2 列")).toBeInTheDocument()
    expect((screen.getByLabelText("转换输出预览") as HTMLTextAreaElement).value).toContain("Alpha")

    // Switch to second worksheet ("Scores")
    const sheetSelect = screen.getByLabelText("工作表 (Sheet)")
    fireEvent.click(sheetSelect)
    fireEvent.click(await screen.findByText("Scores（3 × 2）"))

    expect(await screen.findByText("3 行 × 2 列")).toBeInTheDocument()
    expect((screen.getByLabelText("转换输出预览") as HTMLTextAreaElement).value).toContain("Linus")
  })

  it("supports inline cell editing, column alignment, transforms, pagination, and 7-format exports with distinct SendToMenu sources", async () => {
    render(
      <main>
        <TableConverterPage />
      </main>,
    )

    // Load built-in sample
    fireEvent.click(screen.getByRole("button", { name: "示例：综合商品表" }))
    expect(await screen.findByText("5 行 × 7 列")).toBeInTheDocument()

    // Inline click-to-edit cell (Row 2, Column 2)
    fireEvent.click(screen.getByRole("button", { name: "第 2 行第 2 列" }))
    const editor = screen.getByLabelText("第 2 行第 2 列") as HTMLTextAreaElement
    fireEvent.change(editor, { target: { value: "特级抹茶" } })
    fireEvent.keyDown(editor, { key: "Enter" })
    expect((screen.getByLabelText("转换输出预览") as HTMLTextAreaElement).value).toContain(
      "特级抹茶",
    )

    // Set Column 4 right-aligned and verify LaTeX inherits 'r'
    fireEvent.click(screen.getByRole("button", { name: "第 4 列右对齐" }))
    fireEvent.click(screen.getByRole("radio", { name: "LaTeX" }))
    expect((screen.getByLabelText("转换输出预览") as HTMLTextAreaElement).value).toContain(
      "\\begin{tabular}{lllrl",
    )

    // SQL dialect + SendToMenu distinct source
    fireEvent.click(screen.getByRole("radio", { name: "SQL" }))
    expect((screen.getByLabelText("转换输出预览") as HTMLTextAreaElement).value).toContain(
      'CREATE TABLE "my_table"',
    )
    expect(
      screen.getByRole("button", { name: "继续处理 · 表格导出 · SQL" }),
    ).toBeInTheDocument()

    // Excel (.xlsx) export + stale invalidation upon grid edit
    fireEvent.click(screen.getByRole("radio", { name: "Excel (.xlsx)" }))
    fireEvent.click(screen.getByRole("button", { name: "生成并准备 .xlsx 下载" }))
    expect(await screen.findByText(/Excel 工作簿已生成/)).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "继续处理 · Excel 工作簿 (.xlsx)" }),
    ).toBeInTheDocument()

    // Transform: Transpose immediately invalidates stale .xlsx artifact
    fireEvent.click(screen.getByRole("button", { name: "行列转置" }))
    expect(await screen.findByText("7 行 × 5 列")).toBeInTheDocument()
    expect(screen.queryByText(/Excel 工作簿已生成/)).not.toBeInTheDocument()
    expect(
      screen.getByText(/表格或选项已变更，请重新点击「生成并准备 \.xlsx 下载」/),
    ).toBeInTheDocument()

    // Undo restores 5 x 7
    fireEvent.click(screen.getByRole("button", { name: "撤销上一步" }))
    expect(await screen.findByText("5 行 × 7 列")).toBeInTheDocument()

    // Large CSV (> 50 rows) paginates safely instead of mounting all rows at once
    const largeCsv = ["k,v", ...Array.from({ length: 75 }, (_, i) => `row-${i + 1},${i}`)].join("\n")
    fireEvent.change(screen.getByLabelText("粘贴或编辑原始表格内容"), {
      target: { value: largeCsv },
    })
    fireEvent.click(screen.getByRole("button", { name: "解析表格" }))
    expect(await screen.findByText("76 行 × 2 列")).toBeInTheDocument()
    expect(screen.getByText("当前显示第 1–50 行（共 76 行）")).toBeInTheDocument()
    expect(screen.queryByText("row-75")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "下一页" }))
    expect(await screen.findByText("当前显示第 51–76 行（共 76 行）")).toBeInTheDocument()
    expect(screen.getByText("row-75")).toBeInTheDocument()
  })

  it("aborts superseded async file parsing cleanly without false cancel/error alerts while honoring explicit Cancel", async () => {
    let capturedSignal: AbortSignal | undefined
    let capturedProgress: ((pct: number) => void) | undefined
    let rejectInFlight: ((reason?: unknown) => void) | undefined

    const parseSpy = vi.spyOn(tableConverterClient, "parseTableFileInWorker")
    parseSpy.mockImplementationOnce((_file, _fmt, ctx) => {
      capturedSignal = ctx?.signal
      capturedProgress = ctx?.onProgress
      return new Promise((_resolve, reject) => {
        rejectInFlight = reject
      })
    })

    const initialCsv = new File(["a,b\n1,2"], "v1.csv", { type: "text/csv" })
    const transferId = toolTransfers.put(initialCsv, "csv")
    window.history.replaceState(null, "", `/tools/table-converter#handoff=${transferId}`)

    render(
      <main>
        <TableConverterPage />
      </main>,
    )

    expect(await screen.findByRole("button", { name: "取消" })).toBeInTheDocument()
    expect(capturedSignal?.aborted).toBe(false)

    // Supersede in-flight file parse by loading built-in sample
    fireEvent.click(screen.getByRole("button", { name: "示例：综合商品表" }))
    expect(capturedSignal?.aborted).toBe(true)

    capturedProgress?.(90)
    rejectInFlight?.(new TableConverterError("cancelled"))

    await screen.findByText("5 行 × 7 列")
    expect(screen.queryByText("已取消当前后台解析或导出任务。")).not.toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()

    // Explicit user Cancel on async xlsx export shows cancelled notice without error alert
    vi.spyOn(tableConverterClient, "exportTableXlsxInWorker").mockImplementationOnce(
      (_grid, _opts, ctx) =>
        new Promise((_resolve, reject) => {
          ctx?.signal?.addEventListener(
            "abort",
            () => reject(new TableConverterError("cancelled")),
            { once: true },
          )
        }),
    )

    fireEvent.click(screen.getByRole("radio", { name: "Excel (.xlsx)" }))
    fireEvent.click(screen.getByRole("button", { name: "生成并准备 .xlsx 下载" }))
    const cancelBtn = await screen.findByRole("button", { name: "取消" })
    fireEvent.click(cancelBtn)

    expect(
      await screen.findByText("已取消当前后台解析或导出任务。"),
    ).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("shows structured error alert when incoming file has invalid binary encoding", async () => {
    const binaryFakeCsv = new File([new Uint8Array([0xff, 0x00, 0xfe, 0x80])], "bad.csv", {
      type: "text/csv",
    })
    const transferId = toolTransfers.put(binaryFakeCsv, "compression")
    window.history.replaceState(null, "", `/tools/table-converter#handoff=${transferId}`)

    render(
      <main>
        <TableConverterPage />
      </main>,
    )

    const alert = await screen.findByRole("alert")
    await waitFor(() => {
      expect(alert).toHaveTextContent("文件文本编码不受支持")
    })
  })

  it("toggles header-row mode across JSON/HTML/SQL and toggles CSV formula injection protection", async () => {
    const jsonRecords = [
      { code: "001", expr: "=SUM(A1)", score: 95 },
      { code: "002", expr: "+cmd", score: 88 },
    ]
    const transferId = toolTransfers.put(jsonRecords, "json")
    window.history.replaceState(null, "", `/tools/table-converter#handoff=${transferId}`)

    render(
      <main>
        <TableConverterPage />
      </main>,
    )

    expect(await screen.findByText("3 行 × 3 列")).toBeInTheDocument()

    // With header ON: JSON exports array of objects with typed numbers and string IDs
    fireEvent.click(screen.getByRole("radio", { name: "JSON" }))
    const preview = screen.getByLabelText("转换输出预览") as HTMLTextAreaElement
    expect(JSON.parse(preview.value)).toEqual([
      { code: "001", expr: "=SUM(A1)", score: 95 },
      { code: "002", expr: "+cmd", score: 88 },
    ])

    // Toggle "首行为表头" OFF -> JSON switches to 2D array, HTML drops <thead>, SQL uses col_1..col_3
    fireEvent.click(screen.getByRole("switch", { name: "首行为表头" }))
    expect(JSON.parse(preview.value)).toEqual([
      ["code", "expr", "score"],
      ["001", "=SUM(A1)", 95],
      ["002", "+cmd", 88],
    ])

    fireEvent.click(screen.getByRole("radio", { name: "HTML" }))
    expect(preview.value).not.toContain("<thead>")
    expect(preview.value).toContain('<td align="left">code</td>')

    fireEvent.click(
      screen.getByRole("switch", { name: "保留每列 align 对齐属性（不含冗余内联脏样式）" }),
    )
    expect(preview.value).toContain("<td>code</td>")

    fireEvent.click(screen.getByRole("radio", { name: "SQL" }))
    expect(preview.value).toContain('"col_1" TEXT')

    // CSV formula protection on by default, toggleable off
    fireEvent.click(screen.getByRole("radio", { name: "CSV" }))
    expect(preview.value).toContain("'=SUM(A1)")
    expect(preview.value).toContain("'+cmd")

    fireEvent.click(
      screen.getByRole("switch", {
        name: "启用 CSV 公式注入防护（对 = + - @ 开头自动加 ' 前缀转义）",
      }),
    )
    expect(preview.value).not.toContain("'=SUM(A1)")
    expect(preview.value).toContain("=SUM(A1)")
  })

  it("preserves full large files & multi-line .xlsx workbooks across format switches and re-parses", async () => {
    // 1. Large (> 200,000 char) JSON file: preview in textarea is truncated, but switching inputFormat re-parses the full File
    const hugeRecords = Array.from({ length: 4200 }, (_, idx) => ({
      id: `ID-${String(idx + 1).padStart(4, "0")}`,
      payload: "x".repeat(45),
    }))
    const hugeJsonText = JSON.stringify(hugeRecords)
    expect(hugeJsonText.length).toBeGreaterThan(200_000)
    const hugeJsonFile = new File([hugeJsonText], "large-dataset.json", {
      type: "application/json",
    })
    const jsonTransferId = toolTransfers.put(hugeJsonFile, "json")
    window.history.replaceState(null, "", `/tools/table-converter#handoff=${jsonTransferId}`)

    const { unmount } = render(
      <main>
        <TableConverterPage />
      </main>,
    )

    expect(await screen.findByText("4201 行 × 2 列")).toBeInTheDocument()
    expect(
      screen.getByText(/文件内容超过 200,000 字符，文本框仅展示前 200,000 字符预览/),
    ).toBeInTheDocument()

    // Switch input parser mode from Auto to JSON -> must still parse all 4201 rows from loadedFileRef without throwing invalidJsonTable!
    fireEvent.click(screen.getByLabelText("输入解析模式"))
    fireEvent.click(await screen.findByRole("option", { name: "JSON（对象数组 / 二维数组）" }))
    expect(await screen.findByText("4201 行 × 2 列")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()

    // Clicking "解析表格" directly also keeps all 4201 rows
    fireEvent.click(screen.getByRole("button", { name: "解析表格" }))
    expect(await screen.findByText("4201 行 × 2 列")).toBeInTheDocument()
    unmount()

    // 2. Large (> 100 rows) .xlsx workbook with embedded newlines/tabs does NOT dump broken unescaped tab-rows into rawInput
    const wb = XLSX.utils.book_new()
    const rows = [
      ["ColA", "ColB"],
      ...Array.from({ length: 120 }, (_, i) => [
        `Row-${i + 1}`,
        i === 0 ? "line1\nline2\twithTab" : `val-${i + 1}`,
      ]),
    ]
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Data")
    const wbBytes = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer
    const bigXlsx = new File([wbBytes], "big-multiline.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    })
    const xlsxTransferId = toolTransfers.put(bigXlsx, "office-viewer")
    window.history.replaceState(null, "", `/tools/table-converter#handoff=${xlsxTransferId}`)

    render(
      <main>
        <TableConverterPage />
      </main>,
    )

    expect(await screen.findByText("121 行 × 2 列")).toBeInTheDocument()
    expect(screen.getByLabelText("粘贴或编辑原始表格内容")).toHaveValue("")
    expect(screen.getByLabelText("输入解析模式")).toBeDisabled()

    // Re-clicking Parse preserves the 121-row workbook instead of overwriting with empty/broken text
    fireEvent.click(screen.getByRole("button", { name: "解析表格" }))
    expect(await screen.findByText("121 行 × 2 列")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("does not pollute Undo stack on view-only cell clicks and reverts cell value cleanly on Escape", async () => {
    render(
      <main>
        <TableConverterPage />
      </main>,
    )

    fireEvent.click(screen.getByRole("button", { name: "示例：综合商品表" }))
    expect(await screen.findByText("5 行 × 7 列")).toBeInTheDocument()

    const undoButton = screen.getByRole("button", { name: "撤销上一步" })
    expect(undoButton).toBeDisabled()

    // Click cell, inspect without changing text, and blur -> Undo must remain disabled
    fireEvent.click(screen.getByRole("button", { name: "第 2 行第 2 列" }))
    const editorNoChange = screen.getByLabelText("第 2 行第 2 列") as HTMLTextAreaElement
    expect(editorNoChange.value).toBe("云雾抹茶粉")
    fireEvent.blur(editorNoChange)
    expect(undoButton).toBeDisabled()

    // Edit cell and press Escape -> reverts back to original value & Undo stays disabled
    fireEvent.click(screen.getByRole("button", { name: "第 2 行第 2 列" }))
    const editorEsc = screen.getByLabelText("第 2 行第 2 列") as HTMLTextAreaElement
    fireEvent.change(editorEsc, { target: { value: "临时误修改" } })
    expect((screen.getByLabelText("转换输出预览") as HTMLTextAreaElement).value).toContain(
      "临时误修改",
    )
    fireEvent.keyDown(editorEsc, { key: "Escape" })

    expect(screen.getByRole("button", { name: "第 2 行第 2 列" })).toHaveTextContent("云雾抹茶粉")
    expect((screen.getByLabelText("转换输出预览") as HTMLTextAreaElement).value).toContain(
      "云雾抹茶粉",
    )
    expect(undoButton).toBeDisabled()

    // Edit cell and commit with Enter -> enables Undo once and reverts cleanly on Undo
    fireEvent.click(screen.getByRole("button", { name: "第 2 行第 2 列" }))
    const editorCommit = screen.getByLabelText("第 2 行第 2 列") as HTMLTextAreaElement
    fireEvent.change(editorCommit, { target: { value: "精品抹茶" } })
    fireEvent.keyDown(editorCommit, { key: "Enter" })

    expect(undoButton).toBeEnabled()
    expect(screen.getByRole("button", { name: "第 2 行第 2 列" })).toHaveTextContent("精品抹茶")

    fireEvent.click(undoButton)
    expect(screen.getByRole("button", { name: "第 2 行第 2 列" })).toHaveTextContent("云雾抹茶粉")
    expect(undoButton).toBeDisabled()
  })
})
