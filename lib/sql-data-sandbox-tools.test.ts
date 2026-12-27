// @vitest-environment node
import initSqlite, { type Sqlite3Static } from "@sqlite.org/sqlite-wasm"
import * as XLSX from "xlsx"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { SqliteDatabase } from "./sqlite-tools"
import { SqlSandboxWorkerHost } from "./sql-data-sandbox-host"
import {
  buildTypedTablePayload,
  classifyIncomingText,
  createSampleTablesPayload,
  decodeUtfTextBytes,
  deriveTableBaseName,
  exportQueryResultCsv,
  exportQueryResultJson,
  exportQueryResultMarkdown,
  exportQueryResultXlsx,
  formatSqlIdentifierForInsert,
  inferIncomingBlobExtension,
  parseDelimitedInputToRawTable,
  parseJsonInputToRawTable,
  parseJsonlInputToRawTable,
  parseTextTablePayload,
  parseWorkbookToSheets,
  SAMPLE_JOIN_SQL,
  sanitizeSqlIdentifier,
  splitSqlStatements,
  SQL_SANDBOX_LIMITS,
  SqlSandboxEngine,
  SqlSandboxError,
  validateManualTableName,
} from "./sql-data-sandbox-tools"

let sqlite: Sqlite3Static
const engines: SqlSandboxEngine[] = []

beforeAll(async () => {
  sqlite = await initSqlite()
})

afterEach(() => {
  while (engines.length > 0) {
    engines.pop()?.close()
  }
})

function createEngine(): SqlSandboxEngine {
  const engine = new SqlSandboxEngine(sqlite)
  engines.push(engine)
  return engine
}

describe("SQL Data Sandbox identifier sanitization & collision disambiguation", () => {
  it("normalizes CJK, spaces, punctuation, leading digits, SQLite keywords, and sqlite_ prefixes", () => {
    const used = new Set<string>()
    expect(
      sanitizeSqlIdentifier("2026-Q1 订单明细 (最终)", {
        kind: "table",
        fallback: "table",
        existingLowerNames: used,
      }),
    ).toBe("t_2026_Q1_订单明细_最终")

    expect(
      sanitizeSqlIdentifier("order", {
        kind: "table",
        fallback: "table",
        existingLowerNames: used,
      }),
    ).toBe("order_tbl")

    expect(
      sanitizeSqlIdentifier("sqlite_master", {
        kind: "table",
        fallback: "table",
        existingLowerNames: used,
      }),
    ).toBe("t_sqlite_master")

    expect(
      sanitizeSqlIdentifier("Users", {
        kind: "table",
        fallback: "table",
        existingLowerNames: used,
      }),
    ).toBe("Users")

    // Case-insensitive collision disambiguation
    expect(
      sanitizeSqlIdentifier("users", {
        kind: "table",
        fallback: "table",
        existingLowerNames: used,
      }),
    ).toBe("users_2")

    // Column keyword & leading-digit handling
    const colUsed = new Set<string>()
    expect(
      sanitizeSqlIdentifier("select", { kind: "column", fallback: "col_1", existingLowerNames: colUsed }),
    ).toBe("select_col")
    expect(
      sanitizeSqlIdentifier("1st_score", { kind: "column", fallback: "col_2", existingLowerNames: colUsed }),
    ).toBe("c_1st_score")
    expect(
      sanitizeSqlIdentifier("  ", { kind: "column", fallback: "col_3", existingLowerNames: colUsed }),
    ).toBe("col_3")
  })

  it("derives clean table base names from filenames and worksheet names", () => {
    expect(deriveTableBaseName("report.xlsx", "Sheet1", 1)).toBe("report")
    expect(deriveTableBaseName("report.xlsx", "Sheet1", 2)).toBe("report_Sheet1")
    expect(deriveTableBaseName("company.xlsx", "Orders", 3)).toBe("Orders")
    expect(deriveTableBaseName("C:\\temp\\users.csv")).toBe("users")
  })

  it("validates manual table renames strictly", () => {
    expect(validateManualTableName("sales_v2", "sales", ["sales", "orders"])).toBe("sales_v2")
    expect(() => validateManualTableName("", "sales", ["sales"])).toThrow("invalidIdentifier")
    expect(() => validateManualTableName("sqlite_secret", "sales", ["sales"])).toThrow(
      "invalidIdentifier",
    )
    expect(() => validateManualTableName("ORDERS", "sales", ["sales", "orders"])).toThrow(
      "duplicateTableName",
    )
  })

  it("quotes SQLite reserved keywords and special names in formatSqlIdentifierForInsert and maps incoming Blob MIME types", () => {
    expect(formatSqlIdentifierForInsert("customers")).toBe("customers")
    expect(formatSqlIdentifierForInsert("订单表")).toBe("订单表")
    expect(formatSqlIdentifierForInsert("order")).toBe('"order"')
    expect(formatSqlIdentifierForInsert("ORDER")).toBe('"ORDER"')
    expect(formatSqlIdentifierForInsert("select")).toBe('"select"')
    expect(formatSqlIdentifierForInsert("group")).toBe('"group"')
    expect(formatSqlIdentifierForInsert("table")).toBe('"table"')
    expect(formatSqlIdentifierForInsert("my table")).toBe('"my table"')
    expect(formatSqlIdentifierForInsert('a"b')).toBe('"a""b"')
    expect(formatSqlIdentifierForInsert("123abc")).toBe('"123abc"')

    expect(
      inferIncomingBlobExtension(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ),
    ).toBe("xlsx")
    expect(inferIncomingBlobExtension("application/vnd.ms-excel")).toBe("xls")
    expect(inferIncomingBlobExtension("application/vnd.oasis.opendocument.spreadsheet")).toBe("ods")
    expect(inferIncomingBlobExtension("application/json")).toBe("json")
    expect(inferIncomingBlobExtension("text/tab-separated-values")).toBe("tsv")
    expect(inferIncomingBlobExtension("text/csv")).toBe("csv")
    expect(inferIncomingBlobExtension("")).toBe("csv")
  })
})

describe("Type inference & precision preservation", () => {
  it("distinguishes INTEGER, REAL, TEXT while preserving leading zeros, unsafe big integers, booleans, dates, NULLs, and nested JSON", () => {
    const payload = buildTypedTablePayload({
      tableName: "mixed_types",
      sourceName: "test.json",
      headers: [
        "zip_code",
        "snowflake_id",
        "qty",
        "price",
        "active",
        "created_at",
        "meta",
        "mixed_bool_str",
        "all_empty",
      ],
      rawRows: [
        ["00123", "9007199254740993123", "10", "19.5", "true", "2026-11-14", { a: 1 }, "true", ""],
        ["00456", "9007199254740993124", "", "-4.25", "false", "2026-11-15", [1, 2], "N/A", null],
        ["00789", "42", "-5", "10", "true", "2026-11-16", null, "false", undefined],
      ],
    })

    expect(payload.columns.map((c) => [c.name, c.type])).toEqual([
      ["zip_code", "TEXT"],
      ["snowflake_id", "TEXT"],
      ["qty", "INTEGER"],
      ["price", "REAL"],
      ["active", "INTEGER"],
      ["created_at", "TEXT"],
      ["meta", "TEXT"],
      ["mixed_bool_str", "TEXT"],
      ["all_empty", "TEXT"],
    ])

    expect(payload.rows[0]).toEqual([
      "00123",
      "9007199254740993123",
      10,
      19.5,
      1,
      "2026-11-14",
      '{"a":1}',
      "true",
      null,
    ])
    expect(payload.rows[1]).toEqual([
      "00456",
      "9007199254740993124",
      null,
      -4.25,
      0,
      "2026-11-15",
      "[1,2]",
      "N/A",
      null,
    ])
    expect(payload.rows[2]).toEqual([
      "00789",
      "42",
      -5,
      10,
      1,
      "2026-11-16",
      null,
      "false",
      null,
    ])
  })

  it("parses CSV, TSV, JSON arrays/2D arrays/envelopes, JSONL, and multi-sheet XLSX safely", () => {
    const csv = parseDelimitedInputToRawTable("id,code\n1,001\n2,002")
    expect(csv).toEqual({
      headers: ["id", "code"],
      rawRows: [
        ["1", "001"],
        ["2", "002"],
      ],
    })

    const tsv = parseDelimitedInputToRawTable("name\tscore\nAda\t99.5")
    expect(tsv).toEqual({
      headers: ["name", "score"],
      rawRows: [["Ada", "99.5"]],
    })

    const jsonObj = parseJsonInputToRawTable(
      JSON.stringify([
        { id: 1, nested: { ok: true } },
        { id: 2, extra: "hi" },
      ]),
    )
    expect(jsonObj.headers).toEqual(["id", "nested", "extra"])
    expect(jsonObj.rawRows[0]).toEqual([1, { ok: true }, undefined])

    const json2d = parseJsonInputToRawTable(
      JSON.stringify([
        ["k", "v"],
        ["a", 1],
      ]),
    )
    expect(json2d).toEqual({ headers: ["k", "v"], rawRows: [["a", 1]] })

    const sqliteEnvelope = parseJsonInputToRawTable(
      JSON.stringify({ columns: ["id", "service"], rows: [[1, "api"]] }),
    )
    expect(sqliteEnvelope).toEqual({ headers: ["id", "service"], rawRows: [[1, "api"]] })

    const jsonl = parseJsonlInputToRawTable('{"id":1,"tag":"a"}\n{"id":2,"tag":"b"}')
    expect(jsonl.headers).toEqual(["id", "tag"])
    expect(jsonl.rawRows).toEqual([
      [1, "a"],
      [2, "b"],
    ])

    // Multi-sheet XLSX including leading-zero strings & dates
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["zip", "amount", "paid"],
        ["00123", 42.5, true],
      ]),
      "Invoices",
    )
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([]), "Blank")
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["user_id", "role"],
        [101, "admin"],
      ]),
      "Users",
    )
    const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer
    const parsedSheets = parseWorkbookToSheets(XLSX, buf, "multi.xlsx", new Set())
    expect(parsedSheets).toHaveLength(3)
    expect(parsedSheets[0]).toMatchObject({
      sheetName: "Invoices",
      candidateTableName: "Invoices",
      rowCount: 1,
      columnCount: 3,
      empty: false,
    })
    expect(parsedSheets[1].empty).toBe(true)
    expect(parsedSheets[2]).toMatchObject({
      sheetName: "Users",
      candidateTableName: "Users",
      empty: false,
    })
  })
})

describe("Real SQLite WASM engine execution, multi-table JOIN, DML/DDL, and 5-way exports", () => {
  it("ingests sample dataset, executes 3-table JOIN, CTE, window functions, and CREATE/INSERT/UPDATE", () => {
    const engine = createEngine()
    for (const tbl of createSampleTablesPayload()) {
      engine.ingestTable(tbl)
    }

    const schema = engine.inspectSchema()
    expect(schema.totalTables).toBe(3)
    expect(schema.totalRows).toBe(18)

    const joinRes = engine.executeSql(SAMPLE_JOIN_SQL, 100)
    expect(joinRes.hasResultSet).toBe(true)
    expect(joinRes.columns).toEqual([
      "customer_code",
      "customer_name",
      "tier",
      "category",
      "order_count",
      "total_qty",
      "net_revenue",
    ])
    expect(joinRes.rows.length).toBeGreaterThan(0)
    expect(joinRes.rows.some((r) => r[0] === "00101")).toBe(true)

    // Verify BigInt & BLOB & NULL preservation
    const writeRes = engine.executeSql(`
      CREATE TABLE audit_log (id INTEGER PRIMARY KEY, label TEXT, raw_blob BLOB);
      INSERT INTO audit_log VALUES (9007199254740993, '=SUM(A1)', X'DEADBEEF');
      INSERT INTO audit_log VALUES (9007199254740994, NULL, NULL);
      CREATE INDEX idx_audit_label ON audit_log(label);
      SELECT id, label, raw_blob FROM audit_log ORDER BY id;
    `)
    expect(writeRes.statementsExecuted).toBe(5)
    expect(writeRes.changes).toBe(2)
    expect(writeRes.rows).toEqual([
      [{ $bigint: "9007199254740993" }, "=SUM(A1)", { $binary: "3q2+7w==" }],
      [{ $bigint: "9007199254740994" }, null, null],
    ])

    const updatedSchema = engine.inspectSchema()
    const audit = updatedSchema.objects.find((o) => o.type === "table" && o.name === "audit_log")
    expect(audit?.rowCount).toBe(2)
    expect(audit?.indexes.some((i) => i.name === "idx_audit_label")).toBe(true)

    // Rename & drop table
    expect(engine.renameTable("audit_log", "audit_events")).toBe("audit_events")
    expect(engine.executeSql("SELECT COUNT(*) FROM audit_events").rows).toEqual([[2]])
    engine.dropTable("audit_events")
    expect(() => engine.executeSql("SELECT * FROM audit_events")).toThrow("queryFailed")
  })

  it("exports results to formula-safe CSV, JSON, Markdown, XLSX, and valid .sqlite binary compatible with SqliteDatabase", () => {
    const engine = createEngine()
    const used = new Set<string>()
    engine.ingestTable(
      parseTextTablePayload({
        text: "code,formula,city,amount\n00123,=SUM(A1),上海,120.5\n00124,-cmd|calc,北京,80",
        tableNameHint: "orders_raw",
        sourceName: "orders.csv",
        existingLowerNames: used,
      }),
    )

    const res = engine.executeSql(
      "SELECT code, formula, city, amount, 9007199254740993 AS big_id FROM orders_raw ORDER BY code;",
    )

    const safeCsv = exportQueryResultCsv(res, { escapeFormulas: true })
    expect(safeCsv).toContain("00123,'=SUM(A1),上海,120.5,9007199254740993")
    expect(safeCsv).toContain("00124,'-cmd|calc,北京,80,9007199254740993")

    const rawCsv = exportQueryResultCsv(res, { escapeFormulas: false })
    expect(rawCsv).toContain("00123,=SUM(A1),上海,120.5")

    const json = JSON.parse(exportQueryResultJson(res)) as Array<Record<string, unknown>>
    expect(json[0]).toEqual({
      code: "00123",
      formula: "=SUM(A1)",
      city: "上海",
      amount: 120.5,
      big_id: "9007199254740993",
    })

    const md = exportQueryResultMarkdown(res)
    expect(md).toContain("| code  | formula")
    expect(md).toContain("| 00123 | =SUM(A1)")

    const xlsxBytes = exportQueryResultXlsx(XLSX, res)
    const wbBack = XLSX.read(xlsxBytes, { type: "array" })
    const sheetBack = wbBack.Sheets[wbBack.SheetNames[0]]
    expect(sheetBack["A2"]?.t).toBe("s")
    expect(sheetBack["A2"]?.v).toBe("00123")
    expect(sheetBack["B2"]?.t).toBe("s")
    expect(sheetBack["B2"]?.v).toBe("=SUM(A1)")

    // Export full in-memory SQLite binary and verify header + cross-tool compatibility with /tools/sqlite
    const sqliteBytes = engine.exportSqliteBytes()
    const header = new TextDecoder("ascii").decode(sqliteBytes.subarray(0, 16))
    expect(header).toBe("SQLite format 3\0")

    const reader = new SqliteDatabase(sqlite, sqliteBytes)
    try {
      expect(reader.query("SELECT code, city FROM orders_raw ORDER BY code").rows).toEqual([
        ["00123", "上海"],
        ["00124", "北京"],
      ])
    } finally {
      reader.close()
    }
  })

  it("enforces resource limits, rejects malformed inputs/SQL, and interrupts runaway queries cleanly", () => {
    expect(() => decodeUtfTextBytes(new Uint8Array([0xff, 0x00, 0xfe]))).toThrow("invalidEncoding")

    const tooManyCols = Array.from({ length: SQL_SANDBOX_LIMITS.maxColumns + 1 }, (_, i) => `c${i}`).join(",")
    expect(() => parseDelimitedInputToRawTable(`${tooManyCols}\n1`)).toThrow("columnLimit")

    const engine = createEngine()
    expect(() => engine.executeSql("SELECT * FROM missing_table")).toThrow("queryFailed")
    expect(() =>
      engine.executeSql(
        "WITH RECURSIVE inf(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM inf) SELECT sum(x) FROM inf",
        100,
        25,
      ),
    ).toThrow("timeout")
    // Engine remains usable after interrupt
    expect(engine.executeSql("SELECT 1 + 1").rows).toEqual([[2]])
  })

  it("splits multi-statement SQL with triggers & quotes and classifies incoming text accurately", () => {
    const stmts = splitSqlStatements(`
      CREATE TRIGGER tr_log AFTER INSERT ON t BEGIN INSERT INTO log VALUES (NEW.id); END;
      SELECT 'a;b' AS txt; -- trailing; comment
    `)
    expect(stmts).toHaveLength(2)
    expect(stmts[0]).toContain("CREATE TRIGGER tr_log")
    expect(stmts[1]).toContain("SELECT 'a;b'")

    expect(classifyIncomingText("SELECT * FROM users;")).toBe("sql")
    expect(classifyIncomingText("-- comment\nWITH cte AS (SELECT 1) SELECT * FROM cte")).toBe("sql")
    expect(classifyIncomingText("select,status,name\n1,2,3")).toBe("csv")
    expect(classifyIncomingText("a\tb\n1\t2")).toBe("tsv")
    expect(classifyIncomingText('[{"a":1}]')).toBe("json")
    expect(classifyIncomingText('{"a":1}\n{"a":2}')).toBe("jsonl")
  })

  it("atomically rolls back previously created tables when ingestPayloads fails mid-batch", async () => {
    const host = new SqlSandboxWorkerHost()
    try {
      // 1. Mid-batch failure in ingest-tables (2nd payload exceeds maxColumns)
      const validPayload = buildTypedTablePayload({
        tableName: "batch_first",
        sourceName: "batch.json",
        headers: ["id", "name"],
        rawRows: [[1, "alice"]],
      })
      const invalidPayload = {
        tableName: "batch_second",
        sourceName: "batch.json",
        columns: Array.from({ length: SQL_SANDBOX_LIMITS.maxColumns + 1 }, (_, i) => ({
          name: `c_${i}`,
          originalName: `c_${i}`,
          type: "TEXT" as const,
        })),
        rows: [],
      }

      await expect(
        host.handle({ type: "ingest-tables", tables: [validPayload, invalidPayload] }),
      ).rejects.toMatchObject({ code: "columnLimit" })

      const afterBatchFail = await host.handle({ type: "inspect-schema" })
      expect(afterBatchFail.value.kind).toBe("schema")
      if (afterBatchFail.value.kind === "schema") {
        expect(afterBatchFail.value.schema.totalTables).toBe(0)
        expect(afterBatchFail.value.schema.objects).toHaveLength(0)
      }

      // 2. Multi-sheet workbook hitting tableLimit on Sheet2 rolls back Sheet1 cleanly so retry keeps original name
      const prefill = Array.from({ length: SQL_SANDBOX_LIMITS.maxTables - 1 }, (_, idx) =>
        buildTypedTablePayload({
          tableName: `pre_${idx + 1}`,
          sourceName: "prefill.json",
          headers: ["id"],
          rawRows: [[idx + 1]],
        }),
      )
      await host.handle({ type: "ingest-tables", tables: prefill })

      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.aoa_to_sheet([
          ["id", "val"],
          [1, "one"],
        ]),
        "Alpha",
      )
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.aoa_to_sheet([
          ["id", "val"],
          [2, "two"],
        ]),
        "Beta",
      )
      const wbBytes = new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer)

      const stagedRes = await host.handle({
        type: "parse-and-ingest-file",
        bytes: wbBytes,
        fileName: "two-sheets.xlsx",
      })
      expect(stagedRes.value.kind).toBe("needs-sheet-selection")
      if (stagedRes.value.kind !== "needs-sheet-selection") return

      const token = stagedRes.value.workbookToken
      await expect(
        host.handle({
          type: "confirm-workbook-sheets",
          workbookToken: token,
          selections: [
            { sheetName: "Alpha", tableName: "Alpha" },
            { sheetName: "Beta", tableName: "Beta" },
          ],
        }),
      ).rejects.toMatchObject({ code: "tableLimit" })

      // Verify Alpha did NOT linger as a ghost table
      const schemaAfterFail = await host.handle({ type: "inspect-schema" })
      expect(schemaAfterFail.value.kind).toBe("schema")
      if (schemaAfterFail.value.kind === "schema") {
        expect(schemaAfterFail.value.schema.totalTables).toBe(SQL_SANDBOX_LIMITS.maxTables - 1)
        expect(schemaAfterFail.value.schema.objects.some((o) => o.name === "Alpha")).toBe(false)
      }

      // Retrying with only Alpha succeeds with exact table name "Alpha" (not "Alpha_2")
      const retryRes = await host.handle({
        type: "confirm-workbook-sheets",
        workbookToken: token,
        selections: [{ sheetName: "Alpha", tableName: "Alpha" }],
      })
      expect(retryRes.value.kind).toBe("ingested")
      if (retryRes.value.kind === "ingested") {
        expect(retryRes.value.imported.map((r) => r.tableName)).toEqual(["Alpha"])
        expect(retryRes.value.schema.totalTables).toBe(SQL_SANDBOX_LIMITS.maxTables)
      }
    } finally {
      host.close()
    }
  })
})
