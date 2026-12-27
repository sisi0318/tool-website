import initSqlite, { type Sqlite3Static } from "@sqlite.org/sqlite-wasm"
import { createClientId } from "./client-id"
import {
  buildTypedTablePayload,
  classifyIncomingText,
  createSampleTablesPayload,
  decodeUtfTextBytes,
  deriveTableBaseName,
  exportQueryResultXlsx,
  hasOle2SpreadsheetHeader,
  isSpreadsheetFileName,
  isSqliteMagicBytes,
  parseTextTablePayload,
  parseWorkbookToSheets,
  sanitizeSqlIdentifier,
  SQL_SANDBOX_LIMITS,
  SqlSandboxEngine,
  SqlSandboxError,
  type ParsedTablePayload,
  type SandboxQueryResult,
  type SandboxSchemaSnapshot,
  type SandboxTextFormat,
  type WorkbookSheetData,
  type WorkbookSheetPreview,
} from "./sql-data-sandbox-tools"

export interface SheetImportSelection {
  sheetName: string
  tableName: string
}

export interface ImportedTableRecord {
  tableName: string
  sourceName: string
  sheetName?: string
  rowCount: number
  columnCount: number
}

export type SandboxWorkerPayload =
  | { type: "init" }
  | { type: "reset" }
  | { type: "load-sample" }
  | { type: "ingest-tables"; tables: ParsedTablePayload[] }
  | {
      type: "parse-and-ingest-file"
      bytes: Uint8Array
      fileName: string
      tableNameOverride?: string
      sheetSelections?: SheetImportSelection[]
    }
  | {
      type: "confirm-workbook-sheets"
      workbookToken: string
      selections: SheetImportSelection[]
    }
  | {
      type: "parse-and-ingest-text"
      text: string
      tableNameHint: string
      sourceName: string
      format: SandboxTextFormat
      hasHeader: boolean
    }
  | { type: "rename-table"; oldName: string; newName: string }
  | { type: "drop-table"; tableName: string }
  | { type: "execute-sql"; sql: string; rowLimit: number; timeoutMs: number }
  | { type: "inspect-schema" }
  | { type: "export-result-xlsx"; result: SandboxQueryResult; sheetName?: string }
  | { type: "export-sqlite" }

export type SandboxWorkerRequest = { id: number } & SandboxWorkerPayload

export type SandboxWorkerResponseValue =
  | { kind: "schema"; schema: SandboxSchemaSnapshot }
  | {
      kind: "ingested"
      schema: SandboxSchemaSnapshot
      imported: ImportedTableRecord[]
    }
  | {
      kind: "needs-sheet-selection"
      workbookToken: string
      fileName: string
      sheets: WorkbookSheetPreview[]
    }
  | { kind: "renamed"; newName: string; schema: SandboxSchemaSnapshot }
  | { kind: "query"; result: SandboxQueryResult; schema: SandboxSchemaSnapshot }
  | { kind: "binary"; bytes: Uint8Array<ArrayBuffer> }

export type SandboxWorkerResponse =
  | { id: number; ok: true; value: SandboxWorkerResponseValue }
  | { id: number; ok: false; error: { code: SqlSandboxError["code"]; detail: string } }

function inferTextFormatFromFilename(fileName: string): SandboxTextFormat {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? ""
  if (ext === "tsv" || ext === "tab") return "tsv"
  if (ext === "json") return "json"
  if (ext === "jsonl" || ext === "ndjson") return "jsonl"
  if (ext === "csv") return "csv"
  return "auto"
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

export class SqlSandboxWorkerHost {
  private runtimePromise: Promise<Sqlite3Static> | null = null
  private engine: SqlSandboxEngine | null = null
  private stagedWorkbooks = new Map<string, { fileName: string; sheets: WorkbookSheetData[] }>()

  private async getRuntime(): Promise<Sqlite3Static> {
    if (!this.runtimePromise) {
      this.runtimePromise = initSqlite().catch((cause) => {
        this.runtimePromise = null
        throw cause
      })
    }
    return this.runtimePromise
  }

  private async ensureEngine(): Promise<SqlSandboxEngine> {
    if (this.engine) return this.engine
    const sqlite = await this.getRuntime()
    this.engine = new SqlSandboxEngine(sqlite)
    return this.engine
  }

  private async resetEngine(): Promise<SqlSandboxEngine> {
    this.engine?.close()
    this.engine = null
    this.stagedWorkbooks.clear()
    return this.ensureEngine()
  }

  private existingLowerNames(engine: SqlSandboxEngine): Set<string> {
    return new Set(engine.getTotals().tableNames.map((n) => n.toLowerCase()))
  }

  private ingestPayloads(
    engine: SqlSandboxEngine,
    payloads: ParsedTablePayload[],
  ): ImportedTableRecord[] {
    const imported: ImportedTableRecord[] = []
    try {
      for (const payload of payloads) {
        engine.ingestTable(payload)
        imported.push({
          tableName: payload.tableName,
          sourceName: payload.sourceName,
          ...(payload.sheetName ? { sheetName: payload.sheetName } : {}),
          rowCount: payload.rows.length,
          columnCount: payload.columns.length,
        })
      }
      return imported
    } catch (cause) {
      for (let i = imported.length - 1; i >= 0; i -= 1) {
        try {
          engine.dropTableIfExists(imported[i].tableName)
        } catch {
          // Ignore rollback cleanup errors so the original ingestion error propagates
        }
      }
      throw cause
    }
  }

  private buildPayloadsFromWorkbook(
    fileName: string,
    sheets: WorkbookSheetData[],
    selections: SheetImportSelection[],
    existingLower: Set<string>,
  ): ParsedTablePayload[] {
    const byName = new Map(sheets.map((s) => [s.sheetName, s]))
    const payloads: ParsedTablePayload[] = []
    for (const sel of selections) {
      const sheet = byName.get(sel.sheetName)
      if (!sheet || sheet.empty) continue
      const safeName = sanitizeSqlIdentifier(sel.tableName || sheet.candidateTableName, {
        kind: "table",
        fallback: "sheet",
        existingLowerNames: existingLower,
      })
      payloads.push(
        buildTypedTablePayload({
          tableName: safeName,
          sourceName: fileName,
          sheetName: sheet.sheetName,
          headers: sheet.headers,
          rawRows: sheet.rows,
        }),
      )
    }
    if (payloads.length === 0) {
      throw new SqlSandboxError("emptyTable", fileName)
    }
    return payloads
  }

  async handle(
    payload: SandboxWorkerPayload,
  ): Promise<{ value: SandboxWorkerResponseValue; transfer?: Transferable[] }> {
    switch (payload.type) {
      case "init": {
        const engine = await this.ensureEngine()
        return { value: { kind: "schema", schema: engine.inspectSchema() } }
      }

      case "reset": {
        const engine = await this.resetEngine()
        return { value: { kind: "schema", schema: engine.inspectSchema() } }
      }

      case "load-sample": {
        const engine = await this.resetEngine()
        const sampleTables = createSampleTablesPayload()
        const imported = this.ingestPayloads(engine, sampleTables)
        return {
          value: { kind: "ingested", schema: engine.inspectSchema(), imported },
        }
      }

      case "ingest-tables": {
        const engine = await this.ensureEngine()
        const existing = this.existingLowerNames(engine)
        const normalized = payload.tables.map((tbl) => ({
          ...tbl,
          tableName: sanitizeSqlIdentifier(tbl.tableName, {
            kind: "table",
            fallback: "table",
            existingLowerNames: existing,
          }),
        }))
        const imported = this.ingestPayloads(engine, normalized)
        return {
          value: { kind: "ingested", schema: engine.inspectSchema(), imported },
        }
      }

      case "parse-and-ingest-file": {
        const engine = await this.ensureEngine()
        if (payload.bytes.byteLength === 0) {
          throw new SqlSandboxError("emptyFile", payload.fileName)
        }
        if (payload.bytes.byteLength > SQL_SANDBOX_LIMITS.maxFileBytes) {
          throw new SqlSandboxError("fileTooLarge", payload.fileName)
        }
        if (isSqliteMagicBytes(payload.bytes)) {
          throw new SqlSandboxError("unsupportedFormat", payload.fileName)
        }

        const existingLower = this.existingLowerNames(engine)
        if (
          isSpreadsheetFileName(payload.fileName) ||
          hasOle2SpreadsheetHeader(payload.bytes)
        ) {
          const XLSX = await import("xlsx")
          const sheets = parseWorkbookToSheets(
            XLSX,
            toArrayBuffer(payload.bytes),
            payload.fileName,
            existingLower,
          )
          const nonEmpty = sheets.filter((s) => !s.empty)
          if (nonEmpty.length === 0) {
            throw new SqlSandboxError("emptyWorkbook", payload.fileName)
          }

          if (!payload.sheetSelections && sheets.length > 1) {
            // Keep at most 4 staged workbooks so stale staging never accumulates
            if (this.stagedWorkbooks.size >= 4) {
              const oldest = this.stagedWorkbooks.keys().next().value
              if (oldest) this.stagedWorkbooks.delete(oldest)
            }
            const workbookToken = createClientId("wb")
            this.stagedWorkbooks.set(workbookToken, {
              fileName: payload.fileName,
              sheets,
            })
            const previews: WorkbookSheetPreview[] = sheets.map((s) => ({
              sheetName: s.sheetName,
              candidateTableName: s.candidateTableName,
              rowCount: s.rowCount,
              columnCount: s.columnCount,
              previewHeaders: s.headers.slice(0, 8),
              empty: s.empty,
            }))
            return {
              value: {
                kind: "needs-sheet-selection",
                workbookToken,
                fileName: payload.fileName,
                sheets: previews,
              },
            }
          }

          const selections = payload.sheetSelections ?? [
            {
              sheetName: nonEmpty[0].sheetName,
              tableName: payload.tableNameOverride || nonEmpty[0].candidateTableName,
            },
          ]
          const payloads = this.buildPayloadsFromWorkbook(
            payload.fileName,
            sheets,
            selections,
            existingLower,
          )
          const imported = this.ingestPayloads(engine, payloads)
          return {
            value: { kind: "ingested", schema: engine.inspectSchema(), imported },
          }
        }

        const text = decodeUtfTextBytes(payload.bytes)
        let format = inferTextFormatFromFilename(payload.fileName)
        if (format === "auto") {
          const classified = classifyIncomingText(text)
          if (classified === "sql") {
            throw new SqlSandboxError("unsupportedFormat", payload.fileName)
          }
          format = classified
        }

        const tableHint = payload.tableNameOverride || deriveTableBaseName(payload.fileName)
        const tablePayload = parseTextTablePayload({
          text,
          tableNameHint: tableHint,
          sourceName: payload.fileName,
          format,
          hasHeader: true,
          existingLowerNames: existingLower,
        })
        const imported = this.ingestPayloads(engine, [tablePayload])
        return {
          value: { kind: "ingested", schema: engine.inspectSchema(), imported },
        }
      }

      case "confirm-workbook-sheets": {
        const engine = await this.ensureEngine()
        const staged = this.stagedWorkbooks.get(payload.workbookToken)
        if (!staged) {
          throw new SqlSandboxError("loadFailed", "Workbook staging session expired.")
        }
        const existingLower = this.existingLowerNames(engine)
        const payloads = this.buildPayloadsFromWorkbook(
          staged.fileName,
          staged.sheets,
          payload.selections,
          existingLower,
        )
        const imported = this.ingestPayloads(engine, payloads)
        this.stagedWorkbooks.delete(payload.workbookToken)
        return {
          value: { kind: "ingested", schema: engine.inspectSchema(), imported },
        }
      }

      case "parse-and-ingest-text": {
        const engine = await this.ensureEngine()
        const existingLower = this.existingLowerNames(engine)
        const tablePayload = parseTextTablePayload({
          text: payload.text,
          tableNameHint: payload.tableNameHint,
          sourceName: payload.sourceName,
          format: payload.format,
          hasHeader: payload.hasHeader,
          existingLowerNames: existingLower,
        })
        const imported = this.ingestPayloads(engine, [tablePayload])
        return {
          value: { kind: "ingested", schema: engine.inspectSchema(), imported },
        }
      }

      case "rename-table": {
        const engine = await this.ensureEngine()
        const newName = engine.renameTable(payload.oldName, payload.newName)
        return {
          value: { kind: "renamed", newName, schema: engine.inspectSchema() },
        }
      }

      case "drop-table": {
        const engine = await this.ensureEngine()
        engine.dropTable(payload.tableName)
        return {
          value: { kind: "schema", schema: engine.inspectSchema() },
        }
      }

      case "execute-sql": {
        const engine = await this.ensureEngine()
        const result = engine.executeSql(payload.sql, payload.rowLimit, payload.timeoutMs)
        return {
          value: { kind: "query", result, schema: engine.inspectSchema() },
        }
      }

      case "inspect-schema": {
        const engine = await this.ensureEngine()
        return {
          value: { kind: "schema", schema: engine.inspectSchema() },
        }
      }

      case "export-result-xlsx": {
        const XLSX = await import("xlsx")
        const bytes = exportQueryResultXlsx(XLSX, payload.result, {
          sheetName: payload.sheetName,
        })
        return {
          value: { kind: "binary", bytes },
          transfer: [bytes.buffer],
        }
      }

      case "export-sqlite": {
        const engine = await this.ensureEngine()
        const bytes = engine.exportSqliteBytes()
        return {
          value: { kind: "binary", bytes },
          transfer: [bytes.buffer],
        }
      }
    }
  }

  close(): void {
    this.engine?.close()
    this.engine = null
    this.stagedWorkbooks.clear()
  }
}
