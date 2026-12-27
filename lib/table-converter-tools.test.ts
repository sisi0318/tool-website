import { strFromU8, strToU8, unzipSync, zipSync } from "fflate"
import * as XLSX from "xlsx"
import { describe, expect, it, vi } from "vitest"

import {
  exportTableTextInWorker,
  exportTableXlsxInWorker,
  parseTableFileInWorker,
  parseTableTextInWorker,
} from "./table-converter-client"
import {
  addGridColumn,
  addGridRow,
  deduplicateGridRows,
  decodeTableTextBytes,
  deleteGridColumn,
  deleteGridRow,
  displayWidth,
  escapeLatexText,
  escapeSqlIdentifier,
  escapeSqlStringLiteral,
  exportDelimitedTable,
  exportHtmlTable,
  exportJsonlTable,
  exportJsonTable,
  exportLatexTable,
  exportMarkdownTable,
  exportSqlTable,
  inferColumnSqlTypes,
  normalizeGrid,
  parseHtmlTable,
  parseTableInput,
  readWorkbookTables,
  removeEmptyGridRows,
  sanitizeCsvFormulaCell,
  setColumnAlignment,
  TABLE_CONVERTER_LIMITS,
  TableConverterError,
  transposeGrid,
  trimGridCells,
  updateGridCell,
  buildXlsxBytes,
} from "./table-converter-tools"

function createSampleWorkbookBytes(): ArrayBuffer {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["ID", "产品", "Qty", "Active"],
      ["001", "抹茶", 12, true],
      ["002", "键盘", 5, false],
    ]),
    "Orders",
  )
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["Date", "Note"],
      [new Date(2025, 4, 15), "Q2 launch"],
    ]),
    "Dates",
  )
  return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer
}

describe("table-converter parsers", () => {
  it("parses Feishu/Excel/Notion HTML tables with DOMParser, spans, multiline breaks, and alignments", () => {
    const html = `
      <html><body><!--StartFragment-->
      <style>td { color: red; }</style>
      <table>
        <thead>
          <tr>
            <th align="left">Item</th>
            <th style="text-align: center">Tags</th>
            <th align="right">Amount</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td rowspan="2">Alpha<br>Core</td>
            <td><p>Fast</p><p>Local &amp; Safe</p></td>
            <td>120.50</td>
          </tr>
          <tr>
            <td colspan="2">Merged summary&nbsp;note</td>
          </tr>
        </tbody>
      </table>
      <!--EndFragment--></body></html>
    `
    const parsed = parseTableInput(html, "auto")
    expect(parsed.detectedFormat).toBe("html")
    expect(parsed.suggestedHasHeader).toBe(true)
    expect(parsed.alignments).toEqual(["left", "center", "right"])
    expect(parsed.rows).toEqual([
      ["Item", "Tags", "Amount"],
      ["Alpha\nCore", "Fast\nLocal & Safe", "120.50"],
      ["", "Merged summary note", ""],
    ])
  })

  it("parses HTML tables cleanly via structural fallback when DOMParser is unavailable (Worker/Node)", () => {
    const originalDomParser = globalThis.DOMParser
    vi.stubGlobal("DOMParser", undefined)
    try {
      const parsed = parseHtmlTable(
        `<table><tr><th>Name</th><th style="text-align:right">Score</th></tr><tr><td>Ada &amp; Bob</td><td>99</td></tr></table>`,
      )
      expect(parsed.alignments).toEqual(["left", "right"])
      expect(parsed.rows).toEqual([
        ["Name", "Score"],
        ["Ada & Bob", "99"],
      ])
    } finally {
      vi.stubGlobal("DOMParser", originalDomParser)
    }
  })

  it("parses TSV and auto-detects CSV delimiters including semicolon and quoted multiline cells", () => {
    const tsv = "name\trole\nAda\tLead\nLinus\tMaintainer"
    const parsedTsv = parseTableInput(tsv, "auto")
    expect(parsedTsv.detectedFormat).toBe("tsv")
    expect(parsedTsv.rows).toEqual([
      ["name", "role"],
      ["Ada", "Lead"],
      ["Linus", "Maintainer"],
    ])

    const semiCsv = '\ufeffid;note\n"001";"line 1\nline 2"\n"002";"ok"'
    const parsedCsv = parseTableInput(semiCsv, "auto")
    expect(parsedCsv.detectedFormat).toBe("csv")
    expect(parsedCsv.rows).toEqual([
      ["id", "note"],
      ["001", "line 1\nline 2"],
      ["002", "ok"],
    ])
  })

  it("parses Markdown pipe tables with alignments, escaped pipes, trailing escaped backslash, and fenced code blocks", () => {
    const md = [
      "```markdown",
      "| 名称 | 说明 | 数值 |",
      "| :--- | :---: | ---: |",
      "| A \\| B | line1<br>line2 | 42 |",
      "| path\\\\\\| | ok | 7 |",
      "```",
    ].join("\n")

    const parsed = parseTableInput(md, "auto")
    expect(parsed.detectedFormat).toBe("markdown")
    expect(parsed.alignments).toEqual(["left", "center", "right"])
    expect(parsed.rows).toEqual([
      ["名称", "说明", "数值"],
      ["A | B", "line1\nline2", "42"],
      ["path\\|", "ok", "7"],
    ])

    // Trailing escaped backslash right before unescaped closing pipe delimiter
    const compactMd = "| col1 | col2 |\n| --- | --- |\n| path\\\\|ok|"
    expect(parseTableInput(compactMd, "markdown").rows).toEqual([
      ["col1", "col2"],
      ["path\\", "ok"],
    ])
  })

  it("parses JSON object arrays, 2D arrays, SQLite {columns,rows}, and JSONL", () => {
    const jsonObjs = JSON.stringify([
      { id: "001", name: "Ada" },
      { id: "002", role: "Admin" },
    ])
    expect(parseTableInput(jsonObjs, "auto").rows).toEqual([
      ["id", "name", "role"],
      ["001", "Ada", ""],
      ["002", "", "Admin"],
    ])

    const matrix = JSON.stringify([
      [1, 2],
      [3, 4],
    ])
    const parsedMatrix = parseTableInput(matrix, "auto")
    expect(parsedMatrix.suggestedHasHeader).toBe(false)
    expect(parsedMatrix.rows).toEqual([
      ["1", "2"],
      ["3", "4"],
    ])

    const sqliteEnvelope = JSON.stringify({
      columns: ["id", "status"],
      rows: [
        [1, 200],
        [2, 500],
      ],
    })
    expect(parseTableInput(sqliteEnvelope, "auto").rows).toEqual([
      ["id", "status"],
      ["1", "200"],
      ["2", "500"],
    ])

    const jsonl = '{"k":"a","v":1}\n{"k":"b","v":2}'
    const parsedJsonl = parseTableInput(jsonl, "auto")
    expect(parsedJsonl.detectedFormat).toBe("jsonl")
    expect(parsedJsonl.rows).toEqual([
      ["k", "v"],
      ["a", "1"],
      ["b", "2"],
    ])
  })

  it("reads multi-sheet .xlsx workbooks and formats dates without serial numbers", () => {
    const sheets = readWorkbookTables(XLSX, createSampleWorkbookBytes())
    expect(sheets).toHaveLength(2)
    expect(sheets[0]).toEqual({
      name: "Orders",
      columnCount: 4,
      rows: [
        ["ID", "产品", "Qty", "Active"],
        ["001", "抹茶", "12", "TRUE"],
        ["002", "键盘", "5", "FALSE"],
      ],
    })
    expect(sheets[1].name).toBe("Dates")
    expect(sheets[1].rows[1][0]).toMatch(/^\d{1,2}\/\d{1,2}\/\d{2,4}$/)
  })
})

describe("table-converter exporters & security escaping", () => {
  const sampleGrid = normalizeGrid(
    [
      ["编号", "Name | Note", "Score", "Active"],
      ["001", "抹茶 & 咖啡", "98.5", "true"],
      ["002", "100% _test_ $a #1 {x} ~ ^ \\", "87", "false"],
    ],
    ["left", "center", "right", "center"],
    true,
  )

  it("exports CJK-aligned GFM Markdown with column alignments and safe pipe escaping", () => {
    expect(displayWidth("编号")).toBe(4)
    expect(displayWidth("ab")).toBe(2)

    const md = exportMarkdownTable(sampleGrid, { prettyAlign: true })
    const lines = md.split("\n")
    expect(lines).toHaveLength(4)
    // Display widths of every rendered line should align identically
    const lineWidths = lines.map((line) => displayWidth(line))
    expect(new Set(lineWidths).size).toBe(1)
    expect(lines[1]).toMatch(/^\| :---+ \| :-+: \| ---+: \| :-+: \|$/)
    expect(lines[2]).toContain("抹茶 & 咖啡")
    expect(lines[0]).toContain("Name \\| Note")
  })

  it("exports LaTeX booktabs and tabular with column alignments and full special-char escaping", () => {
    const booktabs = exportLatexTable(sampleGrid, { style: "booktabs", wrapTableEnv: true })
    expect(booktabs).toContain("\\begin{tabular}{lcrc}")
    expect(booktabs).toContain("\\toprule")
    expect(booktabs).toContain("\\midrule")
    expect(booktabs).toContain("\\bottomrule")

    const escaped = escapeLatexText("& % $ # _ { } ~ ^ \\")
    expect(escaped).toBe(
      "\\& \\% \\$ \\# \\_ \\{ \\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{}",
    )

    const tabular = exportLatexTable(sampleGrid, {
      style: "tabular",
      wrapTableEnv: false,
      borders: true,
    })
    expect(tabular).toContain("\\begin{tabular}{|l|c|r|c|}")
    expect(tabular).toContain("\\hline")
    expect(tabular).not.toContain("\\begin{table}")
  })

  it("exports SQL DDL + batch INSERT with type inference and injection-safe escaping across dialects", () => {
    const sqlGrid = normalizeGrid(
      [
        ["id_code", "count", "ratio", "enabled", "comment"],
        ["001", "10", "3.5", "true", "O'Reilly \\ \"test\""],
        ["002", "20", "4", "false", "'; DROP TABLE users; --"],
      ],
      undefined,
      true,
    )

    expect(inferColumnSqlTypes(sqlGrid.rows, true)).toEqual([
      "TEXT",
      "INT",
      "REAL",
      "BOOLEAN",
      "TEXT",
    ])

    const mysql = exportSqlTable(sqlGrid, {
      dialect: "mysql",
      tableName: "my`table",
    })
    expect(mysql).toContain("CREATE TABLE `my``table`")
    expect(mysql).toContain("`id_code` TEXT")
    expect(mysql).toContain("`count` INT")
    expect(mysql).toContain("`ratio` REAL")
    expect(mysql).toContain("`enabled` BOOLEAN")
    expect(mysql).toContain("'O''Reilly \\\\ \"test\"'")
    expect(mysql).toContain("'''; DROP TABLE users; --'")

    const pg = exportSqlTable(sqlGrid, {
      dialect: "postgresql",
      tableName: 'bad"name',
    })
    expect(pg).toContain('CREATE TABLE "bad""name"')
    expect(pg).toContain("'O''Reilly \\ \"test\"'")
    expect(escapeSqlIdentifier('a"b', "sqlite")).toBe('"a""b"')
    expect(escapeSqlStringLiteral("a'b", "sqlite")).toBe("'a''b'")
  })

  it("exports clean semantic HTML without inline styles and optional alignment", () => {
    const htmlWithAlign = exportHtmlTable(sampleGrid, { includeAlignment: true })
    expect(htmlWithAlign).toContain("<thead>")
    expect(htmlWithAlign).toContain("<tbody>")
    expect(htmlWithAlign).toContain('<th align="center">Name | Note</th>')
    expect(htmlWithAlign).toContain('<td align="right">98.5</td>')
    expect(htmlWithAlign).not.toContain("style=")

    const headerless = normalizeGrid([["a", "b"]], ["left", "right"], false)
    const htmlNoHead = exportHtmlTable(headerless, { includeAlignment: false })
    expect(htmlNoHead).not.toContain("<thead>")
    expect(htmlNoHead).toContain("<td>a</td>")
  })

  it("exports CSV/TSV with optional formula injection neutralization", () => {
    expect(sanitizeCsvFormulaCell("=SUM(A1)")).toBe("'=SUM(A1)")
    expect(sanitizeCsvFormulaCell(" +1")).toBe("' +1")
    expect(sanitizeCsvFormulaCell("-cmd")).toBe("'-cmd")
    expect(sanitizeCsvFormulaCell("@HYPERLINK")).toBe("'@HYPERLINK")

    const dangerGrid = normalizeGrid(
      [
        ["col", "val"],
        ["=1+1", "@evil"],
        [" +2", "-3"],
      ],
      undefined,
      true,
    )
    const protectedCsv = exportDelimitedTable(dangerGrid, ",", { escapeFormulas: true })
    expect(protectedCsv).toBe("col,val\n'=1+1,'@evil\n' +2,'-3")

    const rawCsv = exportDelimitedTable(dangerGrid, ",", { escapeFormulas: false })
    expect(rawCsv).toBe("col,val\n=1+1,@evil\n +2,-3")

    const tsv = exportDelimitedTable(dangerGrid, "\t", { escapeFormulas: true })
    expect(tsv).toBe("col\tval\n'=1+1\t'@evil\n' +2\t'-3")
  })

  it("exports JSON / JSONL with header-aware shapes and leading-zero-safe type inference", () => {
    const gridWithHeader = normalizeGrid(
      [
        ["id", "qty", "ok"],
        ["007", "42", "true"],
        ["008", "0", "false"],
      ],
      undefined,
      true,
    )
    const objJson = JSON.parse(
      exportJsonTable(gridWithHeader, { shape: "auto", inferTypes: true }),
    )
    expect(objJson).toEqual([
      { id: "007", qty: 42, ok: true },
      { id: "008", qty: 0, ok: false },
    ])

    const gridNoHeader = { ...gridWithHeader, hasHeader: false }
    const arrJson = JSON.parse(
      exportJsonTable(gridNoHeader, { shape: "auto", inferTypes: true }),
    )
    expect(arrJson).toEqual([
      ["id", "qty", "ok"],
      ["007", 42, true],
      ["008", 0, false],
    ])

    const jsonl = exportJsonlTable(gridWithHeader, { inferTypes: true })
    expect(jsonl.split("\n")).toEqual([
      '{"id":"007","qty":42,"ok":true}',
      '{"id":"008","qty":0,"ok":false}',
    ])
  })

  it("builds valid .xlsx bytes while preserving formulas and leading zeros as text", () => {
    const dangerGrid = normalizeGrid(
      [
        ["code", "formula_text", "count"],
        ["00123", "=1+1", "15"],
      ],
      undefined,
      true,
    )
    const xlsxBytes = buildXlsxBytes(XLSX, dangerGrid, {
      sheetName: "Data/Export",
      inferTypes: true,
    })
    const wb = XLSX.read(xlsxBytes, { type: "array" })
    expect(wb.SheetNames).toEqual(["Data_Export"])
    const sheet = wb.Sheets["Data_Export"]
    expect(sheet["A2"].t).toBe("s")
    expect(sheet["A2"].v).toBe("00123")
    expect(sheet["B2"].t).toBe("s")
    expect(sheet["B2"].v).toBe("=1+1")
    expect(sheet["B2"].f).toBeUndefined()
    expect(sheet["C2"].t).toBe("n")
    expect(sheet["C2"].v).toBe(15)
  })
})

describe("table-converter grid transforms & safety limits", () => {
  it("supports cell edit, row/col add/delete, alignment, transpose, trim, blank removal, and dedupe", () => {
    let g = normalizeGrid(
      [
        [" A ", " B "],
        [" 1 ", " 2 "],
        ["   ", "   "],
        ["1", "2"],
      ],
      ["left", "left"],
      true,
    )

    g = trimGridCells(g)
    expect(g.rows[1]).toEqual(["1", "2"])

    g = removeEmptyGridRows(g)
    expect(g.rows).toHaveLength(3)

    g = deduplicateGridRows(g)
    expect(g.rows).toEqual([
      ["A", "B"],
      ["1", "2"],
    ])

    g = setColumnAlignment(g, 1, "right")
    expect(g.alignments).toEqual(["left", "right"])

    g = updateGridCell(g, 1, 0, "9")
    expect(g.rows[1][0]).toBe("9")

    g = addGridRow(g)
    expect(g.rows).toHaveLength(3)
    g = deleteGridRow(g, 2)
    expect(g.rows).toHaveLength(2)

    g = addGridColumn(g)
    expect(g.rows[0]).toHaveLength(3)
    g = deleteGridColumn(g, 2)
    expect(g.rows[0]).toHaveLength(2)

    const transposed = transposeGrid(g)
    expect(transposed.rows).toEqual([
      ["A", "9"],
      ["B", "2"],
    ])
  })

  it("enforces row, column, cell, encoding, and sparse xlsx ref limits cleanly", () => {
    // Invalid UTF-8 bytes rejected
    expect(() => decodeTableTextBytes(new Uint8Array([0xff, 0xfe, 0x00]))).toThrowError(
      TableConverterError,
    )
    expect(() => decodeTableTextBytes(new Uint8Array([0x80, 0x81]))).toThrowError(
      TableConverterError,
    )
    expect(() => decodeTableTextBytes(new Uint8Array([0x61, 0x00, 0x62]))).toThrowError(
      TableConverterError,
    )

    // Row limit on input
    const tooManyRows = Array.from(
      { length: TABLE_CONVERTER_LIMITS.maxRows + 1 },
      () => ["a"],
    )
    expect(() => normalizeGrid(tooManyRows)).toThrowError(TableConverterError)

    // Transposing > maxColumns rows rejects with columnLimit
    const tallGrid = normalizeGrid(
      Array.from({ length: TABLE_CONVERTER_LIMITS.maxColumns + 1 }, (_, i) => [String(i)]),
    )
    expect(() => transposeGrid(tallGrid)).toThrowError(/columnLimit/)

    // Huge colspan HTML bomb rejected safely
    expect(() =>
      parseHtmlTable(`<table><tr><td colspan="999">x</td></tr></table>`),
    ).toThrowError(/columnLimit/)

    // Sparse !ref workbook bomb with only 2 actual cells does NOT OOM
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([["Header"], ["Value"]]),
      "Sparse",
    )
    const rawBuf = new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer)
    const unzipped = unzipSync(rawBuf)
    const xml = strFromU8(unzipped["xl/worksheets/sheet1.xml"]).replace(
      /<dimension ref="[^"]*"\s*\/>/,
      '<dimension ref="A1:XFD1048576"/>',
    )
    unzipped["xl/worksheets/sheet1.xml"] = strToU8(xml)
    const bombedBuf = zipSync(unzipped)
    const parsed = readWorkbookTables(XLSX, bombedBuf.buffer.slice(bombedBuf.byteOffset, bombedBuf.byteOffset + bombedBuf.byteLength) as ArrayBuffer)
    expect(parsed[0].rows).toEqual([["Header"], ["Value"]])
  })

  it("falls back seamlessly to main-thread execution when Web Workers are unavailable", async () => {
    const csvFile = new File(["name,val\nAda,42"], "sample.csv", { type: "text/csv" })
    const noWorker = () => {
      throw new ReferenceError("Worker unsupported")
    }
    const parsed = await parseTableFileInWorker(csvFile, "auto", {}, noWorker)
    expect(parsed.kind).toBe("table")
    if (parsed.kind === "table") {
      expect(parsed.parsed.rows).toEqual([
        ["name", "val"],
        ["Ada", "42"],
      ])
    }

    const xlsxFile = new File([createSampleWorkbookBytes()], "multi.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    })
    const wbOutcome = await parseTableFileInWorker(xlsxFile, "auto", {}, noWorker)
    expect(wbOutcome.kind).toBe("workbook")
    if (wbOutcome.kind === "workbook") {
      expect(wbOutcome.sheets).toHaveLength(2)
    }

    const grid = normalizeGrid([["a", "b"], ["1", "2"]], undefined, true)
    const mdRes = await exportTableTextInWorker(grid, "markdown", {}, {}, noWorker)
    expect(mdRes.output).toContain("| a    | b    |")

    const xlsxRes = await exportTableXlsxInWorker(
      grid,
      { fileName: "demo.csv", sheetName: "Out" },
      {},
      noWorker,
    )
    expect(xlsxRes.file.name).toBe("demo.xlsx")
    expect(xlsxRes.byteLength).toBeGreaterThan(100)

    const aborted = new AbortController()
    aborted.abort()
    await expect(
      parseTableFileInWorker(csvFile, "auto", { signal: aborted.signal }, noWorker),
    ).rejects.toThrowError(/cancelled/)
  })

  it("auto-detects Google Sheets / Docs / CF_HTML / figure wrappers and routes HTML through main-thread DOMParser even when Worker exists", async () => {
    const wrappedVariants = [
      `<google-sheets-html-origin><table><tr><th>K</th><th>V</th></tr><tr><td>1</td><td>2</td></tr></table></google-sheets-html-origin>`,
      `<b id="docs-internal-guid-abc123"><table><tr><td>A</td><td>B</td></tr></table></b>`,
      `<figure><table><tr><td>X</td><td>Y</td></tr></table></figure>`,
      `<article><main><table><tr><td>M</td><td>N</td></tr></table></main></article>`,
      `Version:0.9\r\nStartHTML:00000097\r\nEndHTML:00000200\r\nStartFragment:00000130\r\nEndFragment:00000180\r\n<!--StartFragment--><table><tr><td>Win</td><td>Clip</td></tr></table><!--EndFragment-->`,
    ]

    for (const html of wrappedVariants) {
      const parsed = parseTableInput(html, "auto")
      expect(parsed.detectedFormat).toBe("html")
      expect(parsed.rows.length).toBeGreaterThanOrEqual(1)
    }

    // Even if Worker global is present, HTML text and .html files use main-thread DOMParser instead of calling the Worker
    const workerFactorySpy = vi.fn(() => {
      throw new Error("Should not spawn Worker for HTML")
    })
    const originalWorker = globalThis.Worker
    vi.stubGlobal("Worker", function MockWorker() {} as unknown as typeof Worker)
    try {
      const textRes = await parseTableTextInWorker(
        `<google-sheets-html-origin><table><tr><th>Item</th><th>Cost</th></tr><tr><td>Tea</td><td>&yen;25 &mdash; &copy;</td></tr></table></google-sheets-html-origin>`,
        "auto",
        {},
        workerFactorySpy,
      )
      expect(textRes.parsed.rows).toEqual([
        ["Item", "Cost"],
        ["Tea", "¥25 — ©"],
      ])

      const htmlFile = new File(
        [`<!DOCTYPE html><html><body><table><thead><tr><th>C1</th><th>C2</th></tr></thead><tfoot><tr><td>Sum</td><td>99</td></tr></tfoot><tbody><tr><td>R1</td><td>&euro;50</td></tr></tbody></table></body></html>`],
        "sheet.html",
        { type: "text/html" },
      )
      const fileRes = await parseTableFileInWorker(htmlFile, "auto", {}, workerFactorySpy)
      expect(fileRes.kind).toBe("table")
      if (fileRes.kind === "table") {
        expect(fileRes.parsed.rows).toEqual([
          ["C1", "C2"],
          ["R1", "€50"],
          ["Sum", "99"],
        ])
      }
      expect(workerFactorySpy).not.toHaveBeenCalled()
    } finally {
      vi.stubGlobal("Worker", originalWorker)
    }
  })

  it("handles unclosed tags, nested tables, tfoot ordering, and extended named entities in parseHtmlTableFallback", () => {
    const originalDomParser = globalThis.DOMParser
    vi.stubGlobal("DOMParser", undefined)
    try {
      const messyHtml = `
        <table>
          <thead><tr><th>Item<th>Price
          <tfoot><tr><td>Total<td>&yen;100
          <tbody>
            <tr><td>Widget &mdash; Pro <table><tr><td>inner</td></tr></table><td>&euro;80 &ndash; &copy;
        </table>
      `
      const parsed = parseHtmlTable(messyHtml)
      expect(parsed.rows).toEqual([
        ["Item", "Price"],
        ["Widget — Pro inner", "€80 – ©"],
        ["Total", "¥100"],
      ])
    } finally {
      vi.stubGlobal("DOMParser", originalDomParser)
    }
  })
})
