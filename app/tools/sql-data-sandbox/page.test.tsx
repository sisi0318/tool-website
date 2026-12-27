import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import "sql-formatter"
import * as XLSX from "xlsx"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import SqlDataSandboxPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { SqlSandboxClient } from "@/lib/sql-data-sandbox-client"
import { SqlSandboxError } from "@/lib/sql-data-sandbox-tools"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

const pushMock = vi.fn()
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/sql-data-sandbox",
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

function createMultiSheetWorkbookFile(name = "company.xlsx"): File {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["dept_id", "dept_name"],
      ["001", "Engineering"],
      ["002", "Data"],
    ]),
    "Departments",
  )
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([]), "EmptySheet")
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["emp_id", "dept_id", "salary"],
      [10, "001", 20000],
      [11, "002", 18000],
    ]),
    "Employees",
  )
  const bytes = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer
  return new File([bytes], name, {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
}

beforeEach(() => {
  pushMock.mockClear()
  window.history.replaceState(null, "", "/tools/sql-data-sandbox")
  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:sql-sandbox-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:sql-sandbox-test")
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
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    })
  }
})

afterEach(() => {
  toolTransfers.clear()
  vi.restoreAllMocks()
})

describe("SqlDataSandboxPage", () => {
  it("loads the 3-table demo dataset, executes JOINs, preserves leading zeros & bigints, formats SQL, and exports 5 ways with distinct SendToMenu sources", async () => {
    render(
      <main>
        <SqlDataSandboxPage />
      </main>,
    )

    // Primary field is always the SQL editor
    const editor = screen.getByLabelText(
      "SQL 编辑器（支持多条语句、CTE、窗口函数、CREATE/INSERT/UPDATE）",
    ) as HTMLTextAreaElement
    expect(findPrimaryField(document)).toBe(editor)

    // Load built-in multi-table demo dataset
    fireEvent.click(
      screen.getByRole("button", { name: "加载多表演示数据集 (customers / orders / products)" }),
    )

    expect(
      await screen.findByText("已装载 3 张演示表（customers、products、orders）并执行三表 JOIN 分析。"),
    ).toBeInTheDocument()
    expect((await screen.findAllByText("00101")).length).toBeGreaterThan(0)
    expect(screen.getAllByText("张敏 (Alice)").length).toBeGreaterThan(0)

    // Format SQL via sql-formatter
    fireEvent.change(editor, {
      target: { value: "select order_id, discount_rate from orders order by order_id;" },
    })
    fireEvent.click(screen.getByRole("button", { name: "美化 SQL" }))
    await waitFor(() => {
      expect(editor.value).toContain("SELECT")
      expect(editor.value).toContain("FROM")
    })

    // Run via Ctrl+Enter and verify NULL badge & large integer string preservation
    fireEvent.keyDown(editor, { key: "Enter", ctrlKey: true })
    expect(await screen.findByText("900719925474099301")).toBeInTheDocument()
    expect(screen.getAllByText("NULL").length).toBeGreaterThan(0)

    // Distinct SendToMenu sources across SQL script, result export, xlsx, and sqlite DB
    expect(
      screen.getByRole("button", { name: "继续处理 · SQL 沙盒脚本" }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "继续处理 · SQL 查询结果 · CSV" }),
    ).toBeInTheDocument()

    // Switch to JSON & Markdown exports and verify distinct SendToMenu source labels
    fireEvent.click(screen.getByRole("radio", { name: "JSON" }))
    expect(
      screen.getByRole("button", { name: "继续处理 · SQL 查询结果 · JSON" }),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("radio", { name: "Markdown" }))
    expect(
      screen.getByRole("button", { name: "继续处理 · SQL 查询结果 · Markdown" }),
    ).toBeInTheDocument()

    // Generate Excel (.xlsx) export
    fireEvent.click(screen.getByRole("radio", { name: "Excel (.xlsx)" }))
    fireEvent.click(screen.getByRole("button", { name: "生成 Excel (.xlsx)" }))
    expect(await screen.findByText(/Excel \(\.xlsx\) 已生成/)).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "继续处理 · SQL 查询结果 · Excel (.xlsx)" }),
    ).toBeInTheDocument()

    // Generate full .sqlite binary database & test one-click handoff to /tools/sqlite
    fireEvent.click(screen.getByRole("button", { name: "生成 .sqlite 二进制库" }))
    expect(await screen.findByText(/标准 SQLite 3 二进制文件已生成/)).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "继续处理 · SQLite 沙盒完整数据库 (.sqlite)" }),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "在 SQLite 文件查看器打开" }))
    expect(pushMock).toHaveBeenCalledTimes(1)
    const handoffUrl = String(pushMock.mock.calls[0][0])
    expect(handoffUrl).toMatch(/^\/tools\/sqlite#handoff=/)
    const handoffId = decodeURIComponent(handoffUrl.split("#handoff=")[1])
    const transfer = toolTransfers.take(handoffId)
    expect(transfer?.value).toBeInstanceOf(File)
    expect((transfer?.value as File).name).toBe("sandbox-database.sqlite")
  }, 15000)

  it("unwraps incoming SQL scripts, CSV files, and JSON envelopes via useIncomingInput", async () => {
    const sqlTransferId = toolTransfers.put(
      "SELECT 42 AS answer, '=SUM(A1)' AS formula;",
      "sql",
    )
    window.history.replaceState(null, "", `/tools/sql-data-sandbox#handoff=${sqlTransferId}`)

    const { unmount } = render(
      <main>
        <SqlDataSandboxPage />
      </main>,
    )

    expect(await screen.findByText("已接收传入的 SQL 脚本并加载到编辑器。")).toBeInTheDocument()
    const editor = screen.getByLabelText(
      "SQL 编辑器（支持多条语句、CTE、窗口函数、CREATE/INSERT/UPDATE）",
    ) as HTMLTextAreaElement
    expect(editor.value).toBe("SELECT 42 AS answer, '=SUM(A1)' AS formula;")

    fireEvent.click(screen.getByRole("button", { name: "运行 SQL" }))
    expect(await screen.findByText("42")).toBeInTheDocument()

    // CSV formula protection on by default, toggleable off
    const previewPre = document.querySelector("pre")
    expect(previewPre?.textContent).toContain("'=SUM(A1)")
    fireEvent.click(
      screen.getByRole("switch", { name: "防 Excel 公式注入（对 = + - @ 开头单元格加 ' 转义）" }),
    )
    expect(previewPre?.textContent).not.toContain("'=SUM(A1)")
    expect(previewPre?.textContent).toContain("=SUM(A1)")
    unmount()

    // Incoming { columns, rows } envelope from /tools/sqlite SendToMenu
    const sqliteEnvelopeId = toolTransfers.put(
      {
        columns: ["service", "code", "hits"],
        rows: [
          ["auth", "001", 120],
          ["billing", "002", 85],
        ],
      },
      "sqlite",
    )
    window.history.replaceState(null, "", `/tools/sql-data-sandbox#handoff=${sqliteEnvelopeId}`)

    render(
      <main>
        <SqlDataSandboxPage />
      </main>,
    )

    expect(
      await screen.findByText(/已接收传入数据并自动建表「imported_data」（2 行）/),
    ).toBeInTheDocument()
  })

  it("unwraps incoming CSV File and raw CSV text transfers and rejects invalid binary encodings", async () => {
    const csvFile = new File(["id,city\n1,Shanghai\n2,Beijing"], "cities.csv", {
      type: "text/csv",
    })
    const fileTransferId = toolTransfers.put(csvFile, "csv")
    window.history.replaceState(null, "", `/tools/sql-data-sandbox#handoff=${fileTransferId}`)

    const { unmount } = render(
      <main>
        <SqlDataSandboxPage />
      </main>,
    )

    expect(
      await screen.findByText(/已接收传入数据并自动建表「cities」（2 行）/),
    ).toBeInTheDocument()
    unmount()

    const csvTextId = toolTransfers.put("sku,qty\n0091,10\n0092,20", "table-converter")
    window.history.replaceState(null, "", `/tools/sql-data-sandbox#handoff=${csvTextId}`)

    render(
      <main>
        <SqlDataSandboxPage />
      </main>,
    )

    expect(
      await screen.findByText(/已接收传入数据并自动建表「imported_data」（2 行）/),
    ).toBeInTheDocument()

    // Drop invalid binary CSV -> shows structured error alert
    const badBinary = new File([new Uint8Array([0xff, 0x00, 0xfe, 0x80])], "corrupt.csv", {
      type: "text/csv",
    })
    fireEvent.drop(
      screen.getByRole("button", { name: /拖入、点击选择或批量添加 CSV \/ TSV \/ Excel/ }),
      { dataTransfer: { files: [badBinary] } },
    )

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("不支持的文件编码")
  })

  it("supports multi-sheet Excel selection, paste-to-table creation, table rename/drop, and pagination", async () => {
    render(
      <main>
        <SqlDataSandboxPage />
      </main>,
    )

    // Upload multi-sheet Excel workbook
    const wbFile = createMultiSheetWorkbookFile("org.xlsx")
    const dropButton = screen.getByRole("button", {
      name: /拖入、点击选择或批量添加 CSV \/ TSV \/ Excel/,
    })
    fireEvent.drop(dropButton, { dataTransfer: { files: [wbFile] } })

    expect(await screen.findByText("选择要导入的 Excel 工作表")).toBeInTheDocument()
    expect(screen.getByText("空表（跳过）")).toBeInTheDocument()

    // Rename candidate table for Employees -> staff
    const empNameInput = screen.getByLabelText("Employees 目标表名") as HTMLInputElement
    fireEvent.change(empNameInput, { target: { value: "staff" } })
    fireEvent.click(screen.getByRole("button", { name: "导入选中工作表 (2)" }))

    expect(await screen.findByText(/Departments, staff/)).toBeInTheDocument()

    // Rename Departments -> depts in Schema Explorer
    fireEvent.click(screen.getByRole("button", { name: "重命名表 Departments" }))
    const renameInput = screen.getByLabelText("重命名表 Departments")
    fireEvent.change(renameInput, { target: { value: "depts" } })
    fireEvent.click(screen.getByRole("button", { name: "确认" }))
    await waitFor(() => expect(screen.getByText("depts")).toBeInTheDocument())

    // Run multi-table JOIN across imported Excel sheets
    const editor = screen.getByLabelText(
      "SQL 编辑器（支持多条语句、CTE、窗口函数、CREATE/INSERT/UPDATE）",
    ) as HTMLTextAreaElement
    fireEvent.change(editor, {
      target: {
        value:
          "SELECT s.emp_id, d.dept_name, s.salary FROM staff s JOIN depts d ON s.dept_id = d.dept_id ORDER BY s.emp_id;",
      },
    })
    fireEvent.click(screen.getByRole("button", { name: "运行 SQL" }))
    expect(await screen.findByText("Engineering")).toBeInTheDocument()
    expect(screen.getByText("Data")).toBeInTheDocument()

    // Paste text to create table with > 50 rows and verify pagination
    fireEvent.click(screen.getByRole("button", { name: "粘贴文本快速建表" }))
    const rowsCsv = ["id,label", ...Array.from({ length: 65 }, (_, i) => `${i + 1},item-${i + 1}`)].join(
      "\n",
    )
    fireEvent.change(screen.getByLabelText("目标表名（留空自动命名）"), {
      target: { value: "many_items" },
    })
    fireEvent.change(screen.getByLabelText("粘贴表格或 JSON 文本"), {
      target: { value: rowsCsv },
    })
    fireEvent.click(screen.getByRole("button", { name: "解析并建表入库" }))

    expect(await screen.findByText(/many_items.*65 行/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "预览前 100 行 many_items" }))

    expect(await screen.findByText("item-1")).toBeInTheDocument()
    expect(screen.queryByText("item-65")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "下一页" }))
    expect(await screen.findByText("item-65")).toBeInTheDocument()

    // Drop depts table
    fireEvent.click(screen.getByRole("button", { name: "删除表 depts" }))
    await waitFor(() => expect(screen.queryByText("depts")).not.toBeInTheDocument())
  }, 15000)

  it("handles superseded async tasks without false cancel notices and rebuilds after Worker termination", async () => {
    let abortSignalInFlight: AbortSignal | undefined
    let rejectInFlight: ((reason?: unknown) => void) | undefined
    const execSpy = vi.spyOn(SqlSandboxClient.prototype, "executeSql")
    execSpy.mockImplementationOnce((_sql, _limit, signal) => {
      abortSignalInFlight = signal
      return new Promise((_resolve, reject) => {
        rejectInFlight = reject
      })
    })

    render(
      <main>
        <SqlDataSandboxPage />
      </main>,
    )

    fireEvent.click(screen.getByRole("button", { name: "运行 SQL" }))
    await screen.findByRole("button", { name: "取消执行" })
    expect(abortSignalInFlight?.aborted).toBe(false)

    // Supersede in-flight query by clicking Load Sample directly -> must abort old & NOT show cancelled notice
    execSpy.mockRestore()
    fireEvent.click(
      screen.getByRole("button", { name: "加载多表演示数据集 (customers / orders / products)" }),
    )
    expect(abortSignalInFlight?.aborted).toBe(true)
    rejectInFlight?.(new SqlSandboxError("cancelled"))

    expect(
      await screen.findByText("已装载 3 张演示表（customers、products、orders）并执行三表 JOIN 分析。"),
    ).toBeInTheDocument()
    expect(screen.queryByText("已取消当前操作。")).not.toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()

    // Now test explicit Cancel with terminated Worker state & Rebuild button recovery
    vi.spyOn(SqlSandboxClient.prototype, "executeSql").mockImplementationOnce(
      (_sql, _limit, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener(
            "abort",
            () => reject(new SqlSandboxError("cancelled")),
            { once: true },
          )
        }),
    )
    const stateSpy = vi
      .spyOn(SqlSandboxClient.prototype, "workerState", "get")
      .mockReturnValue("terminated")
    const reasonSpy = vi
      .spyOn(SqlSandboxClient.prototype, "terminatedReason", "get")
      .mockReturnValue("cancelled")

    fireEvent.click(screen.getByRole("button", { name: "运行 SQL" }))
    const cancelBtn = await screen.findByRole("button", { name: "取消执行" })
    fireEvent.click(cancelBtn)

    expect(await screen.findByText("后台 SQLite Worker 已安全终止")).toBeInTheDocument()

    stateSpy.mockRestore()
    reasonSpy.mockRestore()
    fireEvent.click(screen.getByRole("button", { name: "立即重建 Worker 并重载数据源" }))

    await waitFor(() =>
      expect(screen.queryByText("后台 SQLite Worker 已安全终止")).not.toBeInTheDocument(),
    )
    expect(screen.getByText("customers")).toBeInTheDocument()
  })

  it("syncs schema, expands imported tables, and invalidates stale results/exports on partial multi-file drop [good.csv, bad.csv]", async () => {
    render(
      <main>
        <SqlDataSandboxPage />
      </main>,
    )

    // Establish an existing query result and .sqlite export so we can verify invalidation
    const editor = screen.getByLabelText(
      "SQL 编辑器（支持多条语句、CTE、窗口函数、CREATE/INSERT/UPDATE）",
    ) as HTMLTextAreaElement
    fireEvent.change(editor, { target: { value: "SELECT 'stale_marker_value' AS tag;" } })
    fireEvent.click(screen.getByRole("button", { name: "运行 SQL" }))
    expect(await screen.findByText("stale_marker_value")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "生成 .sqlite 二进制库" }))
    expect(await screen.findByText(/标准 SQLite 3 二进制文件已生成/)).toBeInTheDocument()

    // Drop [good.csv, bad.csv] together
    const goodCsv = new File(["good_col,amount\nalpha,10\nbeta,20"], "good.csv", {
      type: "text/csv",
    })
    const badCsv = new File([new Uint8Array([0xff, 0x00, 0xfe, 0x80])], "bad.csv", {
      type: "text/csv",
    })
    fireEvent.drop(
      screen.getByRole("button", { name: /拖入、点击选择或批量添加 CSV \/ TSV \/ Excel/ }),
      { dataTransfer: { files: [goodCsv, badCsv] } },
    )

    // Error alert shown for bad.csv
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("不支持的文件编码")

    // good.csv must be synced into Schema Explorer AND expanded (showing its columns)
    expect(screen.getByText("good")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "good_col" })).toBeInTheDocument()

    // Old query result & .sqlite export must be invalidated
    expect(screen.queryByText("stale_marker_value")).not.toBeInTheDocument()
    expect(screen.queryByText(/标准 SQLite 3 二进制文件已生成/)).not.toBeInTheDocument()
    expect(
      screen.getByText("数据库结构或内容已变化，请重新生成最新的 .sqlite 文件。"),
    ).toBeInTheDocument()
  })

  it("accepts unnamed Excel Blobs via useIncomingInput and quotes SQLite reserved keywords on identifier insert", async () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["sku", "qty"],
        ["001", 5],
      ]),
      "Sheet1",
    )
    const wbBytes = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer
    const unnamedExcelBlob = new Blob([wbBytes], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    })

    const blobTransferId = toolTransfers.put(unnamedExcelBlob, "table-converter")
    window.history.replaceState(null, "", `/tools/sql-data-sandbox#handoff=${blobTransferId}`)

    render(
      <main>
        <SqlDataSandboxPage />
      </main>,
    )

    expect(
      await screen.findByText(/已接收传入数据并自动建表「tool_output」（1 行）/),
    ).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()

    // Create a table & column using SQLite reserved keywords ("order" and "select")
    const editor = screen.getByLabelText(
      "SQL 编辑器（支持多条语句、CTE、窗口函数、CREATE/INSERT/UPDATE）",
    ) as HTMLTextAreaElement
    fireEvent.change(editor, {
      target: { value: 'CREATE TABLE "order" ("select" INTEGER, label TEXT);' },
    })
    fireEvent.click(screen.getByRole("button", { name: "运行 SQL" }))

    const insertOrderTableBtn = await screen.findByRole("button", { name: "插入表名 order" })

    // Expand table "order" and test inserting reserved table & column identifiers
    fireEvent.click(screen.getByRole("button", { name: /^order$/ }))
    const insertSelectColBtn = await screen.findByRole("button", { name: "select" })

    fireEvent.change(editor, { target: { value: "SELECT" } })
    editor.setSelectionRange(6, 6)
    fireEvent.click(insertSelectColBtn)
    await waitFor(() => expect(editor.value).toBe('SELECT "select"'))

    fireEvent.change(editor, { target: { value: 'SELECT "select" FROM' } })
    editor.setSelectionRange(20, 20)
    fireEvent.click(insertOrderTableBtn)
    await waitFor(() => expect(editor.value).toBe('SELECT "select" FROM "order"'))
  })
})
