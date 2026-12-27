// @vitest-environment node
import { describe, expect, it, vi } from "vitest"
import { parquetMetadata, parquetReadObjects } from "hyparquet"
import { compressors } from "hyparquet-compressors"
import * as XLSX from "xlsx"
import {
  buildExportOutputFileName,
  buildSampleParquetBytes,
  buildXlsxBytesFromRows,
  coerceAndWriteParquetBytes,
  detectTabularTextFormat,
  extractKeyValueMetadata,
  extractParquetOverview,
  extractRowGroupStats,
  extractSchemaFields,
  filterAndSortRows,
  formatCellValue,
  getDuckDbSqlTemplates,
  PARQUET_WORKBENCH_LIMITS,
  ParquetWorkbenchError,
  parseExportRowRange,
  parseTabularTextInput,
  quoteDuckDbIdentifier,
  safeJsonStringify,
  SAMPLE_CSV_FOR_PARQUET,
  serializeRowsToCsv,
  serializeRowsToJson,
  serializeRowsToJsonl,
  unwrapIncomingDatasetInput,
  validateArrowMagicBytes,
  validateDatasetFileMagic,
  validateParquetFile,
  validateParquetMagicBytes,
  validateSqlInput,
  validateTabularTextFile,
} from "./parquet-sql-workbench-tools"
import { DuckDbWorkbenchSession, getDuckDbSingleThreadBundles } from "./parquet-sql-workbench-client"
import type { ToolTransfer } from "./tool-transfer"
import { en } from "./translations/en"
import { zhParquetSqlWorkbench } from "./translations/zh-namespaces/parquetSqlWorkbench"

function makeTransfer(value: unknown, valueType: ToolTransfer["valueType"] = "bytes"): ToolTransfer {
  return {
    value,
    valueType,
    source: "test-source",
  }
}

describe("parquet-sql-workbench-tools", () => {
  describe("file validation, MIME spoofing & magic bytes", () => {
    it("accepts valid parquet and arrow extensions with generic or official MIME types", () => {
      expect(validateParquetFile({ name: "sales.parquet", size: 1024, type: "" })).toBe("parquet")
      expect(
        validateParquetFile({
          name: "sales.parq",
          size: 1024,
          type: "application/octet-stream",
        }),
      ).toBe("parquet")
      expect(
        validateParquetFile({
          name: "sales.bin",
          size: 1024,
          type: "application/vnd.apache.parquet",
        }),
      ).toBe("parquet")
      expect(validateParquetFile({ name: "data.arrow", size: 2048, type: "" })).toBe("arrow")
      expect(
        validateParquetFile({
          name: "stream.ipc",
          size: 2048,
          type: "application/vnd.apache.arrow.stream",
        }),
      ).toBe("arrow")
    })

    it("rejects empty, oversized, spoofed MIME, and mismatched files", () => {
      expect(() => validateParquetFile({ name: "empty.parquet", size: 0, type: "" })).toThrowError(
        ParquetWorkbenchError,
      )
      try {
        validateParquetFile({ name: "empty.parquet", size: 0, type: "" })
      } catch (err) {
        expect((err as ParquetWorkbenchError).code).toBe("emptyFile")
      }

      expect(() =>
        validateParquetFile({
          name: "huge.parquet",
          size: PARQUET_WORKBENCH_LIMITS.maxInputBytes + 1,
          type: "",
        }),
      ).toThrowError(/fileTooLarge/)

      for (const spoofedMime of [
        "application/pdf",
        "text/plain",
        "text/html",
        "image/png",
        "image/svg+xml",
        "application/json",
        "application/zip",
      ]) {
        expect(() =>
          validateParquetFile({
            name: "spoofed.parquet",
            size: 1024,
            type: spoofedMime,
          }),
        ).toThrowError(/invalidFileType/)
      }

      // Cross-format MIME vs extension mismatch
      expect(() =>
        validateParquetFile({
          name: "mismatch.arrow",
          size: 1024,
          type: "application/vnd.apache.parquet",
        }),
      ).toThrowError(/invalidFileType/)
    })

    it("validates Parquet PAR1 head and tail magic bytes strictly", async () => {
      const sample = buildSampleParquetBytes()
      validateParquetMagicBytes(sample.slice(0, 16), sample.slice(-16), sample.byteLength)

      const validFile = new File([sample], "valid.parquet", { type: "application/octet-stream" })
      expect(await validateDatasetFileMagic(validFile, "parquet")).toBe("parquet")

      // Truncated tail (head PAR1 only) must be rejected
      const badTail = new Uint8Array(sample)
      badTail[badTail.length - 1] = 0x30 // "PAR0"
      const badTailFile = new File([badTail], "bad-tail.parquet", { type: "" })
      await expect(validateDatasetFileMagic(badTailFile, "parquet")).rejects.toThrowError(
        /invalidParquetMagic/,
      )

      // Plain text disguised as .parquet must be rejected
      const fakeText = new File(["hello world this is not parquet"], "fake.parquet", { type: "" })
      await expect(validateDatasetFileMagic(fakeText, "parquet")).rejects.toThrowError(
        /invalidParquetMagic/,
      )
    })

    it("validates Arrow IPC file (ARROW1) and stream (0xFFFFFFFF + positive len) signatures", () => {
      const arrowFile = new Uint8Array(24)
      arrowFile.set([0x41, 0x52, 0x52, 0x4f, 0x57, 0x31], 0)
      arrowFile.set([0x41, 0x52, 0x52, 0x4f, 0x57, 0x31], 18)
      expect(validateArrowMagicBytes(arrowFile.slice(0, 16), arrowFile.slice(-16), 24)).toBe("arrow-file")

      const arrowStream = new Uint8Array(20)
      arrowStream.set([0xff, 0xff, 0xff, 0xff], 0)
      new DataView(arrowStream.buffer).setInt32(4, 128, true)
      expect(validateArrowMagicBytes(arrowStream.slice(0, 16), arrowStream.slice(-16), 20)).toBe(
        "arrow-stream",
      )

      // EOS (metadata length 0) or random bytes must fail
      const badStream = new Uint8Array(16)
      badStream.set([0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0], 0)
      expect(() => validateArrowMagicBytes(badStream, badStream, 16)).toThrowError(/invalidArrowMagic/)
    })

    it("strictly validates raw Blobs in unwrapIncomingDatasetInput without fabricating extensions", () => {
      // Empty MIME raw Blob must be rejected
      const emptyMimeBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "" })
      expect(unwrapIncomingDatasetInput(makeTransfer(emptyMimeBlob))).toMatchObject({
        kind: "invalid",
        code: "invalidFileType",
      })

      // PDF raw Blob must be rejected
      const pdfBlob = new Blob(["%PDF-1.7"], { type: "application/pdf" })
      expect(unwrapIncomingDatasetInput(makeTransfer(pdfBlob))).toMatchObject({
        kind: "invalid",
        code: "invalidFileType",
      })

      // Generic octet-stream raw Blob without filename must be rejected
      const octetBlob = new Blob([new Uint8Array(20)], { type: "application/octet-stream" })
      expect(unwrapIncomingDatasetInput(makeTransfer(octetBlob))).toMatchObject({
        kind: "invalid",
        code: "invalidFileType",
      })

      // Explicit Parquet MIME raw Blob is accepted
      const parquetBlob = new Blob([buildSampleParquetBytes()], {
        type: "application/vnd.apache.parquet",
      })
      const unwrapped = unwrapIncomingDatasetInput(makeTransfer(parquetBlob))
      expect(unwrapped.kind).toBe("dataset-file")
      if (unwrapped.kind === "dataset-file") {
        expect(unwrapped.datasetKind).toBe("parquet")
        expect(unwrapped.file.name).toBe("incoming-dataset.parquet")
      }

      // Structured JSON value is routed to text converter
      const jsonTransfer = unwrapIncomingDatasetInput(
        makeTransfer([{ id: 1, name: "alpha" }], "json"),
      )
      expect(jsonTransfer.kind).toBe("text")
    })
  })

  describe("real hyparquet-writer & hyparquet roundtrip + metadata diagnostics", () => {
    it("synthesizes sample Parquet with 2 RowGroups, KV metadata, BigInt & reads it back accurately", async () => {
      const bytes = buildSampleParquetBytes()
      const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
      const meta = parquetMetadata(arrayBuffer)
      const overview = extractParquetOverview(meta, bytes.byteLength, "sample-telemetry.parquet")

      expect(overview.rowCount).toBe(24)
      expect(overview.columnCount).toBe(8)
      expect(overview.rowGroupCount).toBe(2)
      expect(overview.version).toBeGreaterThanOrEqual(1)
      expect(overview.codecs.length).toBeGreaterThan(0)

      const schemaFields = extractSchemaFields(meta)
      expect(schemaFields.map((f) => f.name)).toContain("trace_id")
      expect(schemaFields.find((f) => f.name === "event_id")?.nullable).toBe(false)
      expect(schemaFields.find((f) => f.name === "latency_ms")?.nullable).toBe(true)

      const kv = extractKeyValueMetadata(meta)
      expect(kv.some((entry) => entry.key === "tool_station" && entry.isJson)).toBe(true)
      expect(kv.some((entry) => entry.key === "pandas" && entry.isJson)).toBe(true)

      const rowGroups = extractRowGroupStats(meta)
      expect(rowGroups).toHaveLength(2)
      expect(rowGroups[0]!.numRows).toBe(12)
      expect(rowGroups[1]!.numRows).toBe(12)
      expect(rowGroups[0]!.columns.length).toBe(8)
      expect(rowGroups[0]!.columns[0]!.minDisplay).toBe("1001")

      const rows = (await parquetReadObjects({
        file: arrayBuffer,
        metadata: meta,
        compressors,
      })) as Record<string, unknown>[]
      expect(rows).toHaveLength(24)
      expect(rows[0]!.event_id).toBe(1001)
      // Row 1 has BigInt beyond Number.MAX_SAFE_INTEGER
      expect(rows[1]!.trace_id).toBe(BigInt("9007199254740993") + BigInt(137))
      expect(rows[0]!.latency_ms).toBeNull()
    })
  })

  describe("cell formatting, BigInt JSON safety, filtering & sorting", () => {
    it("formats BigInt, Date, Uint8Array, null, and nested JSON safely", () => {
      expect(formatCellValue(null)).toMatchObject({ display: "NULL", kind: "null", truncated: false })
      expect(formatCellValue(BigInt("9007199254740995"))).toMatchObject({
        display: "9007199254740995",
        kind: "bigint",
      })
      expect(formatCellValue(new Date("2026-01-02T03:04:05.000Z"))).toMatchObject({
        display: "2026-01-02T03:04:05.000Z",
        kind: "date",
      })
      const bin = new Uint8Array(20).fill(0xab)
      const binCell = formatCellValue(bin)
      expect(binCell.kind).toBe("binary")
      expect(binCell.truncated).toBe(true)
      expect(binCell.display).toContain("0xabab")
      expect(binCell.display).toContain("(20 B)")

      const nested = { big: BigInt("12345678901234567890"), list: ["a", "b"], note: "x".repeat(200) }
      const nestedCell = formatCellValue(nested, 50)
      expect(nestedCell.kind).toBe("json")
      expect(nestedCell.truncated).toBe(true)
      expect(nestedCell.full).toContain("12345678901234567890")

      const circular: Record<string, unknown> = { ok: true }
      circular.self = circular
      expect(safeJsonStringify(circular)).toContain("[Circular]")
    })

    it("filters by keyword and sorts while keeping NULL values last", () => {
      const rows = [
        { id: 3, score: null, tag: "Beta" },
        { id: 1, score: 10, tag: "alpha" },
        { id: 2, score: 25, tag: "Gamma" },
      ]
      const sortedAsc = filterAndSortRows(rows, ["id", "score", "tag"], "", {
        column: "score",
        direction: "asc",
      })
      expect(sortedAsc.map((r) => r.id)).toEqual([1, 2, 3])

      const sortedDesc = filterAndSortRows(rows, ["id", "score", "tag"], "", {
        column: "score",
        direction: "desc",
      })
      expect(sortedDesc.map((r) => r.id)).toEqual([2, 1, 3])

      const searched = filterAndSortRows(rows, ["id", "score", "tag"], "alp", null)
      expect(searched).toHaveLength(1)
      expect(searched[0]!.id).toBe(1)
    })
  })

  describe("bidirectional conversion (Parquet <-> CSV / JSONL / JSON / XLSX)", () => {
    it("exports rows to CSV (with formula escaping), JSONL, JSON, and real XLSX", async () => {
      const columns = ["id", "big", "note", "amount"]
      const rows = [
        { id: 1, big: BigInt("9007199254740995"), note: "=SUM(A1:A2)", amount: -42.5 },
        { id: 2, big: null, note: "hello, world", amount: 12.25 },
      ]

      const csv = serializeRowsToCsv(columns, rows, { escapeFormulas: true, includeBom: true })
      expect(csv.startsWith("\uFEFF")).toBe(true)
      expect(csv).toContain("'=SUM(A1:A2)")
      // Negative numbers should not be escaped as formulas
      expect(csv).toContain(",-42.5")
      expect(csv).toContain('"hello, world"')

      const jsonl = serializeRowsToJsonl(columns, rows)
      const jsonlLines = jsonl.split("\n")
      expect(jsonlLines).toHaveLength(2)
      expect(JSON.parse(jsonlLines[0]!).big).toBe("9007199254740995")

      const json = serializeRowsToJson(columns, rows, true)
      const parsedJson = JSON.parse(json)
      expect(parsedJson).toHaveLength(2)
      expect(parsedJson[1].big).toBeNull()

      const xlsxBytes = await buildXlsxBytesFromRows(columns, rows, "TestSheet")
      const wb = XLSX.read(xlsxBytes, { type: "array" })
      expect(wb.SheetNames).toContain("TestSheet")
      const sheetRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets.TestSheet!)
      expect(sheetRows).toHaveLength(2)
      expect(sheetRows[0]!.big).toBe("9007199254740995")
    })

    it("enforces export row range validation and limits", () => {
      expect(parseExportRowRange("1", "100", 24)).toEqual({ rowStart: 0, rowEnd: 24, count: 24 })
      expect(() => parseExportRowRange("0", "10", 24)).toThrowError(/invalidRowRange/)
      expect(() => parseExportRowRange("10", "5", 24)).toThrowError(/invalidRowRange/)
      expect(() => parseExportRowRange("1", "60000", 100_000)).toThrowError(/exportRowLimit/)
    })

    it("roundtrips CSV, JSONL, and JSON into valid Parquet files with custom column types", async () => {
      expect(detectTabularTextFormat(SAMPLE_CSV_FOR_PARQUET)).toBe("csv")
      const parsedCsv = parseTabularTextInput(SAMPLE_CSV_FOR_PARQUET, "auto")
      expect(parsedCsv.detectedFormat).toBe("csv")
      expect(parsedCsv.rows).toHaveLength(6)
      expect(parsedCsv.columns.find((c) => c.name === "product_id")?.type).toBe("INT32")
      expect(parsedCsv.columns.find((c) => c.name === "unit_price")?.type).toBe("DOUBLE")
      expect(parsedCsv.columns.find((c) => c.name === "in_stock")?.type).toBe("BOOLEAN")

      // Override product_id to INT64 and write Parquet
      const overridden = parsedCsv.columns.map((c) =>
        c.name === "product_id" ? { ...c, type: "INT64" as const } : c,
      )
      const written = coerceAndWriteParquetBytes(parsedCsv.rows, overridden)
      expect(written.rowCount).toBe(6)
      expect(written.coercedNullCount).toBe(0)

      const ab = written.bytes.buffer.slice(written.bytes.byteOffset, written.bytes.byteOffset + written.bytes.byteLength)
      const meta = parquetMetadata(ab)
      const roundtripRows = (await parquetReadObjects({
        file: ab,
        metadata: meta,
        compressors,
      })) as Record<string, unknown>[]
      expect(roundtripRows).toHaveLength(6)
      expect(roundtripRows[0]!.product_id).toBe(BigInt(101))
      expect(roundtripRows[5]!.unit_price).toBeNull()

      // JSONL roundtrip
      const jsonlInput = [
        JSON.stringify({ id: "9007199254740999", ok: true, name: "a" }),
        JSON.stringify({ id: "9007199254741000", ok: false, name: "b" }),
      ].join("\n")
      const parsedJsonl = parseTabularTextInput(jsonlInput, "auto")
      expect(parsedJsonl.detectedFormat).toBe("jsonl")
      expect(parsedJsonl.columns.find((c) => c.name === "id")?.type).toBe("INT64")
      const jsonlBuilt = coerceAndWriteParquetBytes(parsedJsonl.rows, parsedJsonl.columns)
      expect(jsonlBuilt.rowCount).toBe(2)

      // JSON array roundtrip
      const jsonInput = JSON.stringify([
        { k: "x", v: 1.5 },
        { k: "y", v: 2.5 },
      ])
      const parsedJson = parseTabularTextInput(jsonInput, "auto")
      expect(parsedJson.detectedFormat).toBe("json")
      expect(parsedJson.columns.find((c) => c.name === "v")?.type).toBe("DOUBLE")
    })
  })

  describe("DuckDB SQL templates, safety & single-threaded bundle config", () => {
    it("generates safe SQL templates using only fixed virtual names and quoted identifiers", () => {
      const templates = getDuckDbSqlTemplates("parquet", [
        { name: 'region"1', physicalType: "BYTE_ARRAY", logicalType: "STRING" },
        { name: "latency ms", physicalType: "DOUBLE", logicalType: "-" },
      ])
      expect(templates).toHaveLength(4)
      expect(templates[0]!.sql).toContain("read_parquet('dataset.parquet')")
      expect(templates[1]!.sql).toContain("SUMMARIZE SELECT * FROM dataset;")
      expect(templates[2]!.sql).toContain('"region""1"')
      expect(templates[2]!.sql).toContain('"latency ms"')
      expect(templates[2]!.sql).toContain('AS "avg_latency ms"')
      expect(templates[2]!.sql).not.toContain('avg_"')
      expect(quoteDuckDbIdentifier('a"b')).toBe('"a""b"')

      expect(() => validateSqlInput("   ")).toThrowError(/sqlEmpty/)
      expect(() => validateSqlInput("A".repeat(PARQUET_WORKBENCH_LIMITS.maxSqlChars + 1))).toThrowError(
        /sqlTooLong/,
      )
    })

    it("rejects spoofed MIME tabular uploads in validateTabularTextFile", () => {
      expect(() => validateTabularTextFile({ name: "ok.csv", size: 64, type: "text/csv" })).not.toThrow()
      expect(() => validateTabularTextFile({ name: "ok.jsonl", size: 64, type: "" })).not.toThrow()
      expect(() =>
        validateTabularTextFile({ name: "fake.csv", size: 64, type: "application/pdf" }),
      ).toThrowError(/invalidFileType/)
      expect(() =>
        validateTabularTextFile({ name: "fake.json", size: 64, type: "image/png" }),
      ).toThrowError(/invalidFileType/)
      expect(() =>
        validateTabularTextFile({ name: "binary.exe", size: 64, type: "application/octet-stream" }),
      ).toThrowError(/invalidFileType/)
    })

    it("times out cleanly during DuckDB streaming batch iteration without unhandled rejection", async () => {
      const cancelSent = vi.fn().mockResolvedValue(true)
      const releaseHolder: { fn?: () => void } = {}
      const fakeConn = {
        send: vi.fn().mockResolvedValue({
          schema: { fields: [{ name: "x", type: "INT" }] },
          [Symbol.asyncIterator]() {
            return {
              next: () =>
                new Promise<{ done: boolean; value: unknown }>((resolve) => {
                  releaseHolder.fn = () => resolve({ done: true, value: undefined })
                }),
            }
          },
        }),
        cancelSent,
      }

      const session = new DuckDbWorkbenchSession()
      // Inject mocked connection directly to verify streaming timeout path deterministically
      ;(session as unknown as { conn: unknown }).conn = fakeConn

      const unhandled: unknown[] = []
      const onUnhandled = (reason: unknown) => unhandled.push(reason)
      process.on("unhandledRejection", onUnhandled)
      try {
        await expect(
          session.executeQuery("SELECT * FROM dataset;", { timeoutMs: 25 }),
        ).rejects.toThrowError(/timeout/)
        expect(cancelSent).toHaveBeenCalled()
        // Allow any microtasks to settle and confirm zero unhandled rejections
        await new Promise((r) => setTimeout(r, 20))
        expect(unhandled).toEqual([])
      } finally {
        releaseHolder.fn?.()
        process.off("unhandledRejection", onUnhandled)
      }
    })

    it("configures strictly single-threaded EH and MVP DuckDB bundles without COI", () => {
      const bundles = getDuckDbSingleThreadBundles("https://tools.example.com")
      expect(bundles.eh.mainModule).toBe(
        `https://tools.example.com/duckdb/${PARQUET_WORKBENCH_LIMITS.duckDbVersion}/duckdb-eh.wasm`,
      )
      expect(bundles.eh.mainWorker).toBe(
        `https://tools.example.com/duckdb/${PARQUET_WORKBENCH_LIMITS.duckDbVersion}/duckdb-browser-eh.worker.js`,
      )
      expect(bundles.mvp.mainModule).toContain("/duckdb-mvp.wasm")
      expect("coi" in bundles).toBe(false)
    })

    it("builds safe export filenames", () => {
      expect(buildExportOutputFileName("../weird path/my data.parquet", "export", ".csv")).toBe(
        "my-data-export.csv",
      )
    })
  })

  describe("ZH / EN i18n parity", () => {
    it("matches 100% of translation keys and interpolation placeholders between zh and en", () => {
      const zhDict = zhParquetSqlWorkbench as Record<string, string>
      const enDict = en.parquetSqlWorkbench as Record<string, string>
      const zhKeys = Object.keys(zhDict).sort()
      const enKeys = Object.keys(enDict).sort()
      expect(enKeys).toEqual(zhKeys)

      const extractPlaceholders = (text: string) =>
        [...text.matchAll(/\{[a-zA-Z0-9_]+\}/g)].map((m) => m[0]).sort()

      for (const key of zhKeys) {
        expect(enDict[key], `Missing EN value for ${key}`).toBeTruthy()
        expect(extractPlaceholders(enDict[key]!), `Placeholder mismatch for key "${key}"`).toEqual(
          extractPlaceholders(zhDict[key]!),
        )
      }
    })
  })
})
