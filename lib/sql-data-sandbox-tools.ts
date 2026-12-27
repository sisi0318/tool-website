import type { PreparedStatement, Sqlite3Static } from "@sqlite.org/sqlite-wasm"
import Papa from "papaparse"
import type * as XLSX from "xlsx"
import { bytesToBase64 } from "./binary"
import { FILE_SIZE_LIMITS } from "./file-limits"
import { quoteSqliteIdentifier, sqliteCell, sqliteCellText, type SqliteCell } from "./sqlite-tools"
import { displayWidth, sanitizeCsvFormulaCell } from "./table-converter-tools"

export { quoteSqliteIdentifier, sqliteCellText, type SqliteCell }

export const SQL_SANDBOX_LIMITS = {
  maxFileBytes: 32 * 1024 * 1024,
  maxTotalInputBytes: 64 * 1024 * 1024,
  maxTextInputChars: FILE_SIZE_LIMITS.textInput,
  maxTables: 32,
  maxSheetsPerWorkbook: 32,
  maxColumns: 256,
  maxTotalRows: 200_000,
  maxTotalCells: 2_000_000,
  maxCellChars: 262_144,
  maxTotalTextChars: 32 * 1024 * 1024,
  maxQueryChars: 100_000,
  maxReturnRows: 10_000,
  maxResultChars: 16 * 1024 * 1024,
  maxCellBytes: 1024 * 1024,
  maxExportBytes: 64 * 1024 * 1024,
  queryTimeoutMs: 10_000,
  importTimeoutMs: 30_000,
  objects: 2_000,
  hardHeapLimitBytes: 268_435_456,
} as const

export type SqlSandboxErrorCode =
  | "emptyFile"
  | "emptyInput"
  | "fileTooLarge"
  | "totalInputTooLarge"
  | "invalidEncoding"
  | "unsupportedFormat"
  | "invalidCsv"
  | "invalidJson"
  | "invalidSpreadsheet"
  | "emptyWorkbook"
  | "emptyTable"
  | "tableLimit"
  | "columnLimit"
  | "rowLimit"
  | "cellLimit"
  | "cellCharLimit"
  | "totalTextLimit"
  | "sqlLimit"
  | "invalidIdentifier"
  | "duplicateTableName"
  | "tableNotFound"
  | "queryFailed"
  | "resultLimit"
  | "exportTooLarge"
  | "timeout"
  | "cancelled"
  | "loadFailed"
  | "closed"

export class SqlSandboxError extends Error {
  constructor(
    public readonly code: SqlSandboxErrorCode,
    public readonly detail = "",
  ) {
    super([code, detail].filter(Boolean).join(": "))
    this.name = "SqlSandboxError"
  }
}

export type SqlColumnAffinity = "INTEGER" | "REAL" | "TEXT"
export type SqlColumnSemanticHint = "boolean" | "date" | "json" | "id" | null
export type SqlSandboxBindValue = null | string | number
export type SandboxTextFormat = "auto" | "csv" | "tsv" | "json" | "jsonl"

export interface SandboxColumnSpec {
  name: string
  originalName: string
  type: SqlColumnAffinity
  semanticHint?: SqlColumnSemanticHint
}

export interface ParsedTablePayload {
  tableName: string
  sourceName: string
  sheetName?: string
  columns: SandboxColumnSpec[]
  rows: SqlSandboxBindValue[][]
}

export interface WorkbookSheetData {
  sheetName: string
  candidateTableName: string
  headers: string[]
  rows: unknown[][]
  rowCount: number
  columnCount: number
  empty: boolean
}

export interface WorkbookSheetPreview {
  sheetName: string
  candidateTableName: string
  rowCount: number
  columnCount: number
  previewHeaders: string[]
  empty: boolean
}

export interface SchemaColumnInfo {
  name: string
  type: string
  notNull: boolean
  pk: number
  defaultValue: string | null
}

export interface SchemaIndexInfo {
  name: string
  unique: boolean
  origin: string
  columns: string[]
}

export interface SchemaObjectInfo {
  type: "table" | "view" | "index" | "trigger"
  name: string
  tableName: string
  sql: string
  rowCount: number | null
  columns: SchemaColumnInfo[]
  indexes: SchemaIndexInfo[]
}

export interface SandboxSchemaSnapshot {
  version: string
  objects: SchemaObjectInfo[]
  totalTables: number
  totalRows: number
  truncated: boolean
}

export interface SandboxQueryResult {
  columns: string[]
  rows: SqliteCell[][]
  truncated: boolean
  rowLimit: number
  durationMs: number
  changes: number
  statementsExecuted: number
  hasResultSet: boolean
}

export interface SqlQueryTemplate {
  id: string
  category: "join" | "aggregate" | "window" | "cte" | "ddl"
  titleKey: string
  descriptionKey: string
  sql: string
}

export const SQLITE_RESERVED_KEYWORDS = new Set([
  "ABORT", "ACTION", "ADD", "AFTER", "ALL", "ALTER", "ALWAYS", "ANALYZE", "AND", "AS", "ASC",
  "ATTACH", "AUTOINCREMENT", "BEFORE", "BEGIN", "BETWEEN", "BY", "CASCADE", "CASE", "CAST",
  "CHECK", "COLLATE", "COLUMN", "COMMIT", "CONFLICT", "CONSTRAINT", "CREATE", "CROSS",
  "CURRENT", "CURRENT_DATE", "CURRENT_TIME", "CURRENT_TIMESTAMP", "DATABASE", "DEFAULT",
  "DEFERRABLE", "DEFERRED", "DELETE", "DESC", "DETACH", "DISTINCT", "DO", "DROP", "EACH",
  "ELSE", "END", "ESCAPE", "EXCEPT", "EXCLUDE", "EXCLUSIVE", "EXISTS", "EXPLAIN", "FAIL",
  "FILTER", "FIRST", "FOLLOWING", "FOR", "FOREIGN", "FROM", "FULL", "GENERATED", "GLOB",
  "GROUP", "GROUPS", "HAVING", "IF", "IGNORE", "IMMEDIATE", "IN", "INDEX", "INDEXED",
  "INITIALLY", "INNER", "INSERT", "INSTEAD", "INTERSECT", "INTO", "IS", "ISNULL", "JOIN",
  "KEY", "LAST", "LEFT", "LIKE", "LIMIT", "MATCH", "MATERIALIZED", "NATURAL", "NO", "NOT",
  "NOTHING", "NOTNULL", "NULL", "NULLS", "OF", "OFFSET", "ON", "OR", "ORDER", "OTHERS",
  "OUTER", "OVER", "PARTITION", "PLAN", "PRAGMA", "PRECEDING", "PRIMARY", "QUERY", "RAISE",
  "RANGE", "RECURSIVE", "REFERENCES", "REGEXP", "REINDEX", "RELEASE", "RENAME", "REPLACE",
  "RESTRICT", "RETURNING", "RIGHT", "ROLLBACK", "ROW", "ROWS", "SAVEPOINT", "SELECT", "SET",
  "TABLE", "TEMP", "TEMPORARY", "THEN", "TIES", "TO", "TRANSACTION", "TRIGGER", "UNBOUNDED",
  "UNION", "UNIQUE", "UPDATE", "USING", "VACUUM", "VALUES", "VIEW", "VIRTUAL", "WHEN",
  "WHERE", "WINDOW", "WITH", "WITHOUT",
])

export function isSqliteReservedKeyword(name: string): boolean {
  return SQLITE_RESERVED_KEYWORDS.has(name.toUpperCase())
}

export function formatSqlIdentifierForInsert(name: string): string {
  const isSimple =
    /^[A-Za-z_\p{L}][A-Za-z0-9_\p{L}\p{N}]*$/u.test(name) &&
    !/^\d/.test(name) &&
    !isSqliteReservedKeyword(name)
  return isSimple ? name : quoteSqliteIdentifier(name)
}

export function inferIncomingBlobExtension(mimeType: string): string {
  const mime = mimeType.toLowerCase()
  if (mime.includes("spreadsheetml")) return "xlsx"
  if (mime.includes("opendocument.spreadsheet")) return "ods"
  if (mime.includes("ms-excel")) return "xls"
  if (mime.includes("json")) return "json"
  if (mime.includes("tab")) return "tsv"
  return "csv"
}

/**
 * Normalizes a file name, sheet name, or column header into a safe, unquoted-friendly
 * SQLite identifier (preserving Unicode letters/digits, escaping leading digits and
 * SQLite reserved keywords, and disambiguating case-insensitive collisions).
 */
export function sanitizeSqlIdentifier(
  raw: string,
  options: {
    kind: "table" | "column"
    fallback: string
    existingLowerNames: Set<string>
    maxLength?: number
  },
): string {
  const maxLen = Math.max(8, options.maxLength ?? 60)
  const cleanedRaw = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim()
  let candidate = cleanedRaw
    .replace(/[^\p{L}\p{N}_]+/gu, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")

  if (!candidate) {
    candidate = options.fallback
  }
  if (/^[0-9]/.test(candidate)) {
    candidate = `${options.kind === "table" ? "t_" : "c_"}${candidate}`
  }
  if (options.kind === "table" && /^sqlite_/i.test(candidate)) {
    candidate = `t_${candidate}`
  }
  if (SQLITE_RESERVED_KEYWORDS.has(candidate.toUpperCase())) {
    candidate = `${candidate}${options.kind === "table" ? "_tbl" : "_col"}`
  }

  candidate = candidate.slice(0, maxLen).replace(/_+$/g, "") || options.fallback

  let unique = candidate
  let suffix = 2
  while (options.existingLowerNames.has(unique.toLowerCase())) {
    const tag = `_${suffix}`
    unique = `${candidate.slice(0, Math.max(1, maxLen - tag.length))}${tag}`
    suffix += 1
  }
  options.existingLowerNames.add(unique.toLowerCase())
  return unique
}

export function deriveTableBaseName(fileName: string, sheetName?: string, totalSheets = 1): string {
  const baseFile = fileName.split(/[\\/]/).pop() ?? fileName
  const fileStem = baseFile.replace(/\.[^.]+$/, "").trim() || "table"
  if (!sheetName) return fileStem
  const trimmedSheet = sheetName.trim()
  if (!trimmedSheet) return fileStem
  const isGenericSheet = /^(?:sheet\s*\d*|工作表\s*\d*)$/i.test(trimmedSheet)
  if (isGenericSheet) {
    return totalSheets <= 1 ? fileStem : `${fileStem}_${trimmedSheet}`
  }
  return trimmedSheet
}

export function validateManualTableName(
  rawName: string,
  currentName: string,
  existingTableNames: string[],
): string {
  if (rawName.includes("\0")) throw new SqlSandboxError("invalidIdentifier")
  const trimmed = rawName.trim()
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new SqlSandboxError("invalidIdentifier")
  }
  if (/^sqlite_/i.test(trimmed)) {
    throw new SqlSandboxError("invalidIdentifier", trimmed)
  }
  const lowerTarget = trimmed.toLowerCase()
  const currentLower = currentName.toLowerCase()
  for (const name of existingTableNames) {
    const existingLower = name.toLowerCase()
    if (existingLower !== currentLower && existingLower === lowerTarget) {
      throw new SqlSandboxError("duplicateTableName", trimmed)
    }
  }
  return trimmed
}

/**
 * Decodes UTF-8 or UTF-16LE/BE (BOM) text bytes strictly while rejecting binary NUL payloads.
 */
export function decodeUtfTextBytes(bytes: Uint8Array): string {
  if (bytes.length === 0) throw new SqlSandboxError("emptyFile")

  const hasUtf16LeBom = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe
  const hasUtf16BeBom = bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff

  if (hasUtf16LeBom || hasUtf16BeBom) {
    if ((bytes.length - 2) % 2 !== 0) {
      throw new SqlSandboxError("invalidEncoding")
    }
    const payload = bytes.subarray(2)
    try {
      let decoded: string
      if (hasUtf16LeBom) {
        decoded = new TextDecoder("utf-16le", { fatal: true }).decode(payload)
      } else {
        const swapped = new Uint8Array(payload.length)
        for (let i = 0; i < payload.length; i += 2) {
          swapped[i] = payload[i + 1]
          swapped[i + 1] = payload[i]
        }
        decoded = new TextDecoder("utf-16le", { fatal: true }).decode(swapped)
      }
      if (decoded.includes("\0")) throw new SqlSandboxError("invalidEncoding")
      return decoded.replace(/^\ufeff/, "")
    } catch (cause) {
      if (cause instanceof SqlSandboxError) throw cause
      throw new SqlSandboxError("invalidEncoding")
    }
  }

  for (let i = 0; i < Math.min(bytes.length, 65_536); i += 1) {
    if (bytes[i] === 0) throw new SqlSandboxError("invalidEncoding")
  }

  const start =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(start))
    if (decoded.includes("\0")) throw new SqlSandboxError("invalidEncoding")
    return decoded.replace(/^\ufeff/, "")
  } catch (cause) {
    if (cause instanceof SqlSandboxError) throw cause
    throw new SqlSandboxError("invalidEncoding")
  }
}

function countDelimitersOutsideQuotes(input: string, delimiter: string): number[] {
  const counts: number[] = []
  let count = 0
  let inQuotes = false
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]
    if (ch === '"') {
      if (inQuotes && input[i + 1] === '"') i += 1
      else inQuotes = !inQuotes
    } else if (!inQuotes && ch === delimiter) {
      count += 1
    } else if (!inQuotes && (ch === "\n" || ch === "\r")) {
      if (ch === "\r" && input[i + 1] === "\n") i += 1
      counts.push(count)
      count = 0
      if (counts.length >= 25) break
    }
  }
  if (counts.length < 25 && (count > 0 || input.trim())) {
    counts.push(count)
  }
  return counts
}

export function detectDelimiter(input: string): "," | "\t" | ";" | "|" {
  const candidates: Array<"," | "\t" | ";" | "|"> = ["\t", ",", ";", "|"]
  let best: "," | "\t" | ";" | "|" = ","
  let bestScore = -1
  for (const delimiter of candidates) {
    const counts = countDelimitersOutsideQuotes(input, delimiter).filter((n) => n > 0)
    if (counts.length === 0) continue
    const freq = new Map<number, number>()
    for (const c of counts) freq.set(c, (freq.get(c) ?? 0) + 1)
    const [mode, consistent] = [...freq.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]
    const tieBonus = delimiter === "\t" ? 3 : delimiter === "," ? 2 : delimiter === ";" ? 1 : 0
    const score = consistent * 100 + mode * 2 + tieBonus
    if (score > bestScore) {
      bestScore = score
      best = delimiter
    }
  }
  return best
}

export function isSpreadsheetFileName(name: string): boolean {
  const ext = name.split(".").pop()?.toLowerCase() ?? ""
  return ["xlsx", "xls", "xlsm", "xlsb", "ods"].includes(ext)
}

export function hasOle2SpreadsheetHeader(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  )
}

export function isSqliteMagicBytes(bytes: Uint8Array): boolean {
  const magic = "SQLite format 3\0"
  return (
    bytes.length >= 100 &&
    [...magic].every((ch, idx) => bytes[idx] === ch.charCodeAt(0))
  )
}

function formatExcelDate(date: Date): string {
  if (!Number.isFinite(date.getTime())) return ""
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, "0")
  const d = String(date.getUTCDate()).padStart(2, "0")
  const hh = date.getUTCHours()
  const mm = date.getUTCMinutes()
  const ss = date.getUTCSeconds()
  const ms = date.getUTCMilliseconds()
  if (hh === 0 && mm === 0 && ss === 0 && ms === 0) {
    return `${y}-${m}-${d}`
  }
  return `${y}-${m}-${d} ${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`
}

type CellClassification =
  | { kind: "null"; value: null; rawText: "" }
  | { kind: "boolean"; value: 0 | 1; rawText: string }
  | { kind: "integer"; value: number; rawText: string }
  | { kind: "real"; value: number; rawText: string }
  | { kind: "text"; value: string; rawText: string; hint?: SqlColumnSemanticHint }

type InferredKind = "null" | "boolean" | "integer" | "real" | "text"

const ISO_DATE_HINT_RE =
  /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/

function classifyRawCell(raw: unknown): CellClassification {
  if (raw === null || raw === undefined) {
    return { kind: "null", value: null, rawText: "" }
  }
  if (typeof raw === "boolean") {
    return { kind: "boolean", value: raw ? 1 : 0, rawText: raw ? "true" : "false" }
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      const s = String(raw)
      return { kind: "text", value: s, rawText: s }
    }
    if (Object.is(raw, -0)) {
      return { kind: "integer", value: 0, rawText: "0" }
    }
    if (Number.isSafeInteger(raw)) {
      return { kind: "integer", value: raw, rawText: String(raw) }
    }
    return { kind: "real", value: raw, rawText: String(raw) }
  }
  if (typeof raw === "bigint") {
    if (raw >= BigInt(Number.MIN_SAFE_INTEGER) && raw <= BigInt(Number.MAX_SAFE_INTEGER)) {
      return { kind: "integer", value: Number(raw), rawText: raw.toString() }
    }
    const text = raw.toString()
    return { kind: "text", value: text, rawText: text, hint: "id" }
  }
  if (raw instanceof Date) {
    const formatted = formatExcelDate(raw)
    if (!formatted) return { kind: "null", value: null, rawText: "" }
    return { kind: "text", value: formatted, rawText: formatted, hint: "date" }
  }
  if (typeof raw === "object") {
    const serialized = JSON.stringify(raw)
    return { kind: "text", value: serialized, rawText: serialized, hint: "json" }
  }

  const text = String(raw)
  const trimmed = text.trim()
  if (trimmed === "") {
    return { kind: "null", value: null, rawText: "" }
  }

  const lower = trimmed.toLowerCase()
  if (lower === "true" || lower === "false") {
    return { kind: "boolean", value: lower === "true" ? 1 : 0, rawText: text }
  }

  // Canonical integer without leading zeros (except lone "0").
  if (/^(?:0|-?[1-9]\d*)$/.test(trimmed)) {
    const parsed = Number(trimmed)
    if (Number.isSafeInteger(parsed)) {
      return { kind: "integer", value: parsed, rawText: text }
    }
    // Large integers exceeding JS safe precision remain exact TEXT.
    return { kind: "text", value: text, rawText: text, hint: "id" }
  }

  // Canonical finite decimal without leading zeros before the integer part.
  if (/^-?(?:0|[1-9]\d*)\.\d+$/.test(trimmed)) {
    const sigDigits = trimmed.replace(/[-.]/g, "")
    const parsed = Number(trimmed)
    if (sigDigits.length <= 15 && Number.isFinite(parsed)) {
      return { kind: "real", value: parsed, rawText: text }
    }
    return { kind: "text", value: text, rawText: text }
  }

  // Preserve leading-zero identifiers ("00123"), ISO dates, and arbitrary strings as TEXT.
  const hint: SqlColumnSemanticHint = ISO_DATE_HINT_RE.test(trimmed)
    ? "date"
    : /^-?0\d+$/.test(trimmed)
      ? "id"
      : null
  return { kind: "text", value: text, rawText: text, hint }
}

function widenInferredKind(current: InferredKind, next: InferredKind): InferredKind {
  if (next === "null") return current
  if (current === "null" || current === next) return next
  if ((current === "integer" && next === "boolean") || (current === "boolean" && next === "integer")) {
    return "integer"
  }
  if ((current === "integer" && next === "real") || (current === "real" && next === "integer")) {
    return "real"
  }
  return "text"
}

export function buildTypedTablePayload(options: {
  tableName: string
  sourceName: string
  sheetName?: string
  headers: string[]
  rawRows: unknown[][]
}): ParsedTablePayload {
  const { tableName, sourceName, sheetName, headers, rawRows } = options
  if (headers.length === 0) throw new SqlSandboxError("emptyTable", sourceName)
  if (headers.length > SQL_SANDBOX_LIMITS.maxColumns) {
    throw new SqlSandboxError("columnLimit", `${headers.length} > ${SQL_SANDBOX_LIMITS.maxColumns}`)
  }
  if (rawRows.length > SQL_SANDBOX_LIMITS.maxTotalRows) {
    throw new SqlSandboxError("rowLimit", `${rawRows.length} > ${SQL_SANDBOX_LIMITS.maxTotalRows}`)
  }

  const colCount = headers.length
  if (rawRows.length * colCount > SQL_SANDBOX_LIMITS.maxTotalCells) {
    throw new SqlSandboxError(
      "cellLimit",
      `${rawRows.length * colCount} > ${SQL_SANDBOX_LIMITS.maxTotalCells}`,
    )
  }

  const usedCols = new Set<string>()
  const colNames = headers.map((header, idx) =>
    sanitizeSqlIdentifier(String(header ?? ""), {
      kind: "column",
      fallback: `col_${idx + 1}`,
      existingLowerNames: usedCols,
    }),
  )

  const colKinds: InferredKind[] = new Array(colCount).fill("null")
  const colHints: Array<SqlColumnSemanticHint> = new Array(colCount).fill(null)
  const classifiedRows: CellClassification[][] = new Array(rawRows.length)
  let totalTextChars = 0

  for (let r = 0; r < rawRows.length; r += 1) {
    const srcRow = rawRows[r]
    const classifiedRow = new Array<CellClassification>(colCount)
    for (let c = 0; c < colCount; c += 1) {
      const classified = classifyRawCell(srcRow[c])
      if (classified.rawText.length > SQL_SANDBOX_LIMITS.maxCellChars) {
        throw new SqlSandboxError("cellCharLimit")
      }
      totalTextChars += classified.rawText.length
      if (totalTextChars > SQL_SANDBOX_LIMITS.maxTotalTextChars) {
        throw new SqlSandboxError("totalTextLimit")
      }
      colKinds[c] = widenInferredKind(colKinds[c], classified.kind)
      if (classified.kind === "text" && classified.hint) {
        colHints[c] = colHints[c] ?? classified.hint
      }
      classifiedRow[c] = classified
    }
    classifiedRows[r] = classifiedRow
  }

  const columns: SandboxColumnSpec[] = colNames.map((name, c) => {
    const kind = colKinds[c]
    const affinity: SqlColumnAffinity =
      kind === "integer" || kind === "boolean"
        ? "INTEGER"
        : kind === "real"
          ? "REAL"
          : "TEXT"
    const semanticHint: SqlColumnSemanticHint =
      kind === "boolean"
        ? "boolean"
        : affinity === "TEXT"
          ? colHints[c]
          : null
    return {
      name,
      originalName: String(headers[c] ?? ""),
      type: affinity,
      ...(semanticHint ? { semanticHint } : {}),
    }
  })

  const rows: SqlSandboxBindValue[][] = classifiedRows.map((row) =>
    row.map((cell, c) => {
      if (cell.kind === "null") return null
      const affinity = columns[c].type
      if (affinity === "TEXT") {
        return cell.rawText
      }
      return cell.value
    }),
  )

  return {
    tableName,
    sourceName,
    ...(sheetName ? { sheetName } : {}),
    columns,
    rows,
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function parseDelimitedInputToRawTable(
  text: string,
  options: { delimiter?: "," | "\t" | ";" | "|"; hasHeader?: boolean } = {},
): { headers: string[]; rawRows: unknown[][] } {
  const cleaned = text.replace(/^\ufeff/, "")
  if (!cleaned.trim()) throw new SqlSandboxError("emptyInput")
  if (cleaned.length > SQL_SANDBOX_LIMITS.maxTextInputChars) {
    throw new SqlSandboxError("fileTooLarge")
  }

  const delimiter = options.delimiter ?? detectDelimiter(cleaned)
  const parsed = Papa.parse<string[]>(cleaned, {
    delimiter,
    header: false,
    skipEmptyLines: "greedy",
    dynamicTyping: false,
  })

  const rows = parsed.data.filter((row) => Array.isArray(row) && row.length > 0)
  if (rows.length === 0) throw new SqlSandboxError("emptyTable")

  let maxCols = 0
  for (const row of rows) {
    if (row.length > maxCols) maxCols = row.length
  }
  if (maxCols === 0) throw new SqlSandboxError("emptyTable")
  if (maxCols > SQL_SANDBOX_LIMITS.maxColumns) {
    throw new SqlSandboxError("columnLimit", `${maxCols} > ${SQL_SANDBOX_LIMITS.maxColumns}`)
  }

  const hasHeader = options.hasHeader ?? true
  if (hasHeader) {
    const headerRow = rows[0]
    const headers = Array.from({ length: maxCols }, (_, idx) => String(headerRow[idx] ?? ""))
    const dataRows = rows.slice(1).map((row) =>
      Array.from({ length: maxCols }, (_, idx) => row[idx] ?? ""),
    )
    return { headers, rawRows: dataRows }
  }

  const headers = Array.from({ length: maxCols }, (_, idx) => `col_${idx + 1}`)
  const dataRows = rows.map((row) =>
    Array.from({ length: maxCols }, (_, idx) => row[idx] ?? ""),
  )
  return { headers, rawRows: dataRows }
}

function convertJsonRecordsToRawTable(
  records: Record<string, unknown>[],
): { headers: string[]; rawRows: unknown[][] } {
  if (records.length === 0) throw new SqlSandboxError("emptyTable")
  if (records.length > SQL_SANDBOX_LIMITS.maxTotalRows) {
    throw new SqlSandboxError("rowLimit", `${records.length} > ${SQL_SANDBOX_LIMITS.maxTotalRows}`)
  }

  const keys: string[] = []
  const keySet = new Set<string>()
  for (const record of records) {
    for (const key of Object.keys(record)) {
      if (!keySet.has(key)) {
        keySet.add(key)
        keys.push(key)
        if (keys.length > SQL_SANDBOX_LIMITS.maxColumns) {
          throw new SqlSandboxError("columnLimit", `${keys.length} > ${SQL_SANDBOX_LIMITS.maxColumns}`)
        }
      }
    }
  }
  if (keys.length === 0) throw new SqlSandboxError("emptyTable")

  const rawRows = records.map((record) => keys.map((key) => record[key]))
  return { headers: keys, rawRows }
}

function convertJsonMatrixToRawTable(
  matrix: unknown[][],
  hasHeaderOption?: boolean,
): { headers: string[]; rawRows: unknown[][] } {
  const nonEmpty = matrix.filter((row) => Array.isArray(row) && row.length > 0)
  if (nonEmpty.length === 0) throw new SqlSandboxError("emptyTable")
  let maxCols = 0
  for (const row of nonEmpty) {
    if (row.length > maxCols) maxCols = row.length
  }
  if (maxCols === 0) throw new SqlSandboxError("emptyTable")
  if (maxCols > SQL_SANDBOX_LIMITS.maxColumns) {
    throw new SqlSandboxError("columnLimit", `${maxCols} > ${SQL_SANDBOX_LIMITS.maxColumns}`)
  }

  const autoHasHeader =
    nonEmpty.length > 1 &&
    nonEmpty[0].length > 0 &&
    nonEmpty[0].every((cell) => typeof cell === "string" && cell.trim().length > 0)
  const hasHeader = hasHeaderOption ?? autoHasHeader

  if (hasHeader) {
    const headers = Array.from({ length: maxCols }, (_, idx) => String(nonEmpty[0][idx] ?? ""))
    const rawRows = nonEmpty.slice(1).map((row) =>
      Array.from({ length: maxCols }, (_, idx) => row[idx]),
    )
    return { headers, rawRows }
  }

  const headers = Array.from({ length: maxCols }, (_, idx) => `col_${idx + 1}`)
  const rawRows = nonEmpty.map((row) =>
    Array.from({ length: maxCols }, (_, idx) => row[idx]),
  )
  return { headers, rawRows }
}

export function parseJsonValueToRawTable(
  parsed: unknown,
  hasHeaderOption?: boolean,
): { headers: string[]; rawRows: unknown[][] } {
  // Support { columns: string[], rows: unknown[][] } envelope (e.g. from /tools/sqlite SendToMenu)
  if (isPlainRecord(parsed) && Array.isArray(parsed.columns) && Array.isArray(parsed.rows)) {
    const headers = parsed.columns.map((col) => String(col ?? ""))
    if (headers.length === 0) throw new SqlSandboxError("emptyTable")
    if (headers.length > SQL_SANDBOX_LIMITS.maxColumns) {
      throw new SqlSandboxError("columnLimit", `${headers.length} > ${SQL_SANDBOX_LIMITS.maxColumns}`)
    }
    const rawRows = parsed.rows.map((row) => {
      if (Array.isArray(row)) {
        return Array.from({ length: headers.length }, (_, idx) => row[idx])
      }
      return [row]
    })
    return { headers, rawRows }
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) throw new SqlSandboxError("emptyTable")
    if (parsed.every(isPlainRecord)) {
      return convertJsonRecordsToRawTable(parsed)
    }
    if (parsed.every(Array.isArray)) {
      return convertJsonMatrixToRawTable(parsed, hasHeaderOption)
    }
    throw new SqlSandboxError("invalidJson")
  }

  if (isPlainRecord(parsed)) {
    return convertJsonRecordsToRawTable([parsed])
  }

  throw new SqlSandboxError("invalidJson")
}

export function parseJsonInputToRawTable(
  text: string,
  hasHeaderOption?: boolean,
): { headers: string[]; rawRows: unknown[][] } {
  const trimmed = text.trim().replace(/^\ufeff/, "")
  if (!trimmed) throw new SqlSandboxError("emptyInput")
  if (trimmed.length > SQL_SANDBOX_LIMITS.maxTextInputChars) {
    throw new SqlSandboxError("fileTooLarge")
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    throw new SqlSandboxError("invalidJson")
  }

  return parseJsonValueToRawTable(parsed, hasHeaderOption)
}

export function parseJsonlInputToRawTable(
  text: string,
  hasHeaderOption?: boolean,
): { headers: string[]; rawRows: unknown[][] } {
  const trimmed = text.trim().replace(/^\ufeff/, "")
  if (!trimmed) throw new SqlSandboxError("emptyInput")
  if (trimmed.length > SQL_SANDBOX_LIMITS.maxTextInputChars) {
    throw new SqlSandboxError("fileTooLarge")
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (lines.length === 0) throw new SqlSandboxError("emptyInput")
  if (lines.length > SQL_SANDBOX_LIMITS.maxTotalRows) {
    throw new SqlSandboxError("rowLimit", `${lines.length} > ${SQL_SANDBOX_LIMITS.maxTotalRows}`)
  }

  const items: unknown[] = []
  for (const line of lines) {
    try {
      items.push(JSON.parse(line))
    } catch {
      throw new SqlSandboxError("invalidJson")
    }
  }

  if (items.every(isPlainRecord)) {
    return convertJsonRecordsToRawTable(items)
  }
  if (items.every(Array.isArray)) {
    return convertJsonMatrixToRawTable(items, hasHeaderOption)
  }
  throw new SqlSandboxError("invalidJson")
}

export function parseTextTablePayload(options: {
  text: string
  tableNameHint: string
  sourceName: string
  format?: SandboxTextFormat
  hasHeader?: boolean
  existingLowerNames: Set<string>
}): ParsedTablePayload {
  const trimmed = options.text.trim().replace(/^\ufeff/, "")
  if (!trimmed) throw new SqlSandboxError("emptyInput")

  const format = options.format ?? "auto"
  let raw: { headers: string[]; rawRows: unknown[][] }

  if (format === "json") {
    raw = parseJsonInputToRawTable(trimmed, options.hasHeader)
  } else if (format === "jsonl") {
    raw = parseJsonlInputToRawTable(trimmed, options.hasHeader)
  } else if (format === "tsv") {
    raw = parseDelimitedInputToRawTable(options.text, {
      delimiter: "\t",
      hasHeader: options.hasHeader,
    })
  } else if (format === "csv") {
    raw = parseDelimitedInputToRawTable(options.text, {
      hasHeader: options.hasHeader,
    })
  } else {
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      try {
        raw = parseJsonInputToRawTable(trimmed, options.hasHeader)
      } catch (jsonErr) {
        const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0)
        if (lines.length >= 2) {
          raw = parseJsonlInputToRawTable(trimmed, options.hasHeader)
        } else {
          throw jsonErr
        }
      }
    } else {
      raw = parseDelimitedInputToRawTable(options.text, {
        hasHeader: options.hasHeader,
      })
    }
  }

  const tableName = sanitizeSqlIdentifier(options.tableNameHint, {
    kind: "table",
    fallback: "table",
    existingLowerNames: options.existingLowerNames,
  })

  return buildTypedTablePayload({
    tableName,
    sourceName: options.sourceName,
    headers: raw.headers,
    rawRows: raw.rawRows,
  })
}

function readExcelCellValue(xlsx: typeof XLSX, cell: XLSX.CellObject | undefined): unknown {
  if (!cell || cell.v === undefined || cell.v === null || cell.v === "") return null
  if (cell.t === "d" && cell.v instanceof Date) {
    return cell.v
  }
  if (cell.t === "b") {
    return Boolean(cell.v)
  }
  if (cell.t === "e") {
    return String(cell.w ?? cell.v ?? "")
  }
  if (cell.t === "n") {
    const fmt = String(cell.z ?? "")
    const formatted = typeof cell.w === "string" ? cell.w.trim() : ""
    if (formatted && xlsx.SSF?.is_date?.(fmt)) {
      return formatted
    }
    if (formatted && /^-?0\d+$/.test(formatted)) {
      return formatted
    }
    return cell.v
  }
  return String(cell.v)
}

/**
 * Safely parses an Excel workbook (.xlsx / .xls / .ods) using bounded cell coordinates
 * before materializing dense arrays (guards against sparse `!ref` OOM bombs).
 */
export function parseWorkbookToSheets(
  xlsx: typeof XLSX,
  data: ArrayBuffer,
  fileName: string,
  existingLowerNames: Set<string>,
): WorkbookSheetData[] {
  if (!data || data.byteLength === 0) throw new SqlSandboxError("emptyFile")
  if (data.byteLength > SQL_SANDBOX_LIMITS.maxFileBytes) {
    throw new SqlSandboxError("fileTooLarge", fileName)
  }

  let workbook: XLSX.WorkBook
  try {
    workbook = xlsx.read(data, {
      type: "array",
      cellDates: true,
      sheetRows: SQL_SANDBOX_LIMITS.maxTotalRows + 1,
    })
  } catch {
    throw new SqlSandboxError("invalidSpreadsheet", fileName)
  }

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new SqlSandboxError("emptyWorkbook", fileName)
  }

  const candidatePool = new Set(existingLowerNames)
  const targetSheets = workbook.SheetNames.slice(0, SQL_SANDBOX_LIMITS.maxSheetsPerWorkbook)
  const sheets: WorkbookSheetData[] = []

  for (const sheetName of targetSheets) {
    const sheet = workbook.Sheets[sheetName]
    const baseName = deriveTableBaseName(fileName, sheetName, targetSheets.length)
    const candidateTableName = sanitizeSqlIdentifier(baseName, {
      kind: "table",
      fallback: "sheet",
      existingLowerNames: candidatePool,
    })

    if (!sheet) {
      sheets.push({
        sheetName,
        candidateTableName,
        headers: [],
        rows: [],
        rowCount: 0,
        columnCount: 0,
        empty: true,
      })
      continue
    }

    let minR = Number.POSITIVE_INFINITY
    let minC = Number.POSITIVE_INFINITY
    let maxR = -1
    let maxC = -1

    for (const key of Object.keys(sheet)) {
      if (key.startsWith("!")) continue
      const cell = sheet[key] as XLSX.CellObject | undefined
      if (!cell || cell.v === undefined || cell.v === null || cell.v === "") continue
      const addr = xlsx.utils.decode_cell(key)
      if (addr.r < minR) minR = addr.r
      if (addr.c < minC) minC = addr.c
      if (addr.r > maxR) maxR = addr.r
      if (addr.c > maxC) maxC = addr.c
    }

    if (maxR < 0 || maxC < 0) {
      sheets.push({
        sheetName,
        candidateTableName,
        headers: [],
        rows: [],
        rowCount: 0,
        columnCount: 0,
        empty: true,
      })
      continue
    }

    const rowSpan = maxR - minR + 1
    const colSpan = maxC - minC + 1
    if (rowSpan > SQL_SANDBOX_LIMITS.maxTotalRows) {
      throw new SqlSandboxError("rowLimit", `${rowSpan} > ${SQL_SANDBOX_LIMITS.maxTotalRows}`)
    }
    if (colSpan > SQL_SANDBOX_LIMITS.maxColumns) {
      throw new SqlSandboxError("columnLimit", `${colSpan} > ${SQL_SANDBOX_LIMITS.maxColumns}`)
    }
    if (rowSpan * colSpan > SQL_SANDBOX_LIMITS.maxTotalCells) {
      throw new SqlSandboxError(
        "cellLimit",
        `${rowSpan * colSpan} > ${SQL_SANDBOX_LIMITS.maxTotalCells}`,
      )
    }

    const headers: string[] = []
    for (let c = minC; c <= maxC; c += 1) {
      const addr = xlsx.utils.encode_cell({ r: minR, c })
      const cell = sheet[addr] as XLSX.CellObject | undefined
      const val = readExcelCellValue(xlsx, cell)
      headers.push(val === null || val === undefined ? "" : val instanceof Date ? formatExcelDate(val) : String(val))
    }

    const rows: unknown[][] = []
    for (let r = minR + 1; r <= maxR; r += 1) {
      const rowValues: unknown[] = new Array(colSpan)
      let rowHasAny = false
      for (let c = minC; c <= maxC; c += 1) {
        const addr = xlsx.utils.encode_cell({ r, c })
        const val = readExcelCellValue(xlsx, sheet[addr] as XLSX.CellObject | undefined)
        if (val !== null && val !== undefined && val !== "") rowHasAny = true
        rowValues[c - minC] = val
      }
      if (rowHasAny) rows.push(rowValues)
    }

    sheets.push({
      sheetName,
      candidateTableName,
      headers,
      rows,
      rowCount: rows.length,
      columnCount: colSpan,
      empty: false,
    })
  }

  return sheets
}

/**
 * Splits a multi-statement SQLite script into individual executable statements while
 * respecting strings, quoted identifiers, comments, and `CREATE TRIGGER ... BEGIN ... END`.
 */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = []
  let start = 0
  let quote = ""
  let lineComment = false
  let blockComment = false
  let triggerSeen = false
  let triggerDepth = 0
  let caseDepth = 0
  let token = ""

  const flushToken = () => {
    if (!token) return
    const upper = token.toUpperCase()
    if (upper === "TRIGGER") {
      triggerSeen = true
    } else if (triggerSeen && upper === "BEGIN") {
      triggerDepth += 1
    } else if (triggerDepth > 0 && upper === "CASE") {
      caseDepth += 1
    } else if (triggerDepth > 0 && upper === "END") {
      if (caseDepth > 0) {
        caseDepth -= 1
      } else {
        triggerDepth -= 1
        if (triggerDepth === 0) triggerSeen = false
      }
    }
    token = ""
  }

  const pushStatement = (endIndex: number) => {
    const slice = sql.slice(start, endIndex).trim()
    if (slice) {
      // Strip pure-comment-only chunks without failing valid trailing comments
      const stripped = slice
        .replace(/--[^\r\n]*/g, "")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .trim()
      if (stripped) statements.push(slice)
    }
    start = endIndex + 1
    triggerSeen = false
    triggerDepth = 0
    caseDepth = 0
    token = ""
  }

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i]
    const next = sql[i + 1]

    if (lineComment) {
      if (ch === "\n" || ch === "\r") lineComment = false
      continue
    }
    if (blockComment) {
      if (ch === "*" && next === "/") {
        blockComment = false
        i += 1
      }
      continue
    }
    if (quote) {
      if (ch === quote) {
        if (next === quote && quote !== "]") {
          i += 1
        } else {
          quote = ""
        }
      }
      continue
    }

    if (ch === "-" && next === "-") {
      flushToken()
      lineComment = true
      i += 1
      continue
    }
    if (ch === "/" && next === "*") {
      flushToken()
      blockComment = true
      i += 1
      continue
    }
    if (ch === "'" || ch === '"' || ch === "`" || ch === "[") {
      flushToken()
      quote = ch === "[" ? "]" : ch
      continue
    }

    if (/[A-Za-z0-9_]/.test(ch)) {
      token += ch
      continue
    }

    flushToken()

    if (ch === ";" && triggerDepth === 0) {
      pushStatement(i)
    }
  }

  flushToken()
  if (start < sql.length) {
    pushStatement(sql.length)
  }

  return statements
}

export function classifyIncomingText(text: string): "sql" | "json" | "jsonl" | "tsv" | "csv" {
  const trimmed = text.trim().replace(/^\ufeff/, "")
  if (!trimmed) return "csv"

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      JSON.parse(trimmed)
      return "json"
    } catch {
      const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
      if (lines.length >= 2) {
        try {
          lines.forEach((l) => JSON.parse(l))
          return "jsonl"
        } catch {
          // Fall through
        }
      }
    }
  }

  const withoutComments = trimmed
    .replace(/^(?:\s*(?:--[^\r\n]*|\/\*[\s\S]*?\*\/)\s*)+/g, "")
    .trim()

  const looksLikeSql =
    /^(?:SELECT\s+(?:DISTINCT\s+)?(?:[\s\S]*?\bFROM\b|[*0-9'"]|\()|WITH\s+(?:RECURSIVE\s+)?["`\[]?[A-Za-z_]\w*["`\]]?\s+AS\s*\(|CREATE\s+(?:TEMP|TEMPORARY\s+)?(?:UNIQUE\s+)?(?:TABLE|VIEW|INDEX|TRIGGER)\b|INSERT\s+(?:OR\s+\w+\s+)?INTO\b|REPLACE\s+INTO\b|UPDATE\s+["`\[]?[A-Za-z_]\w*["`\]]?\s+SET\b|DELETE\s+FROM\b|DROP\s+(?:TABLE|VIEW|INDEX|TRIGGER)\b|ALTER\s+TABLE\b|PRAGMA\s+\w+|EXPLAIN\s+(?:QUERY\s+PLAN\s+)?(?:SELECT|WITH|UPDATE|DELETE|INSERT)\b)/i.test(
      withoutComments,
    )

  if (looksLikeSql) return "sql"

  return detectDelimiter(trimmed) === "\t" ? "tsv" : "csv"
}

export class SqlSandboxEngine {
  private db: InstanceType<Sqlite3Static["oo1"]["DB"]> | null = null

  constructor(private readonly sqlite: Sqlite3Static) {
    const { capi } = sqlite
    try {
      const db = new sqlite.oo1.DB(":memory:", "c")
      this.db = db
      db.exec(
        `PRAGMA hard_heap_limit=${SQL_SANDBOX_LIMITS.hardHeapLimitBytes}; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-8192;`,
      )
      db.checkRc(capi.sqlite3_db_config(db, capi.SQLITE_DBCONFIG_DEFENSIVE, 1))
      db.checkRc(capi.sqlite3_db_config(db, capi.SQLITE_DBCONFIG_TRUSTED_SCHEMA, 0))
      capi.sqlite3_limit(db, capi.SQLITE_LIMIT_LENGTH, 16 * 1024 * 1024)
      capi.sqlite3_limit(db, capi.SQLITE_LIMIT_SQL_LENGTH, SQL_SANDBOX_LIMITS.maxQueryChars)
      capi.sqlite3_limit(db, capi.SQLITE_LIMIT_EXPR_DEPTH, 200)
      capi.sqlite3_limit(db, capi.SQLITE_LIMIT_COMPOUND_SELECT, 50)
      capi.sqlite3_limit(db, capi.SQLITE_LIMIT_ATTACHED, 0)
    } catch (cause) {
      this.close()
      throw new SqlSandboxError("loadFailed", cause instanceof Error ? cause.message : "")
    }
  }

  private requireDb() {
    if (!this.db) throw new SqlSandboxError("closed")
    return this.db
  }

  getTotals(): { totalTables: number; totalRows: number; totalCells: number; tableNames: string[] } {
    const db = this.requireDb()
    const names = db.selectValues(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid",
    ) as string[]
    let totalRows = 0
    let totalCells = 0
    for (const name of names) {
      const quoted = quoteSqliteIdentifier(name)
      const count = Number(db.selectValue(`SELECT COUNT(*) FROM ${quoted}`) ?? 0)
      const colInfo = db.selectArrays(`PRAGMA table_xinfo(${quoted})`)
      totalRows += count
      totalCells += count * Math.max(1, colInfo.length)
    }
    return {
      totalTables: names.length,
      totalRows,
      totalCells,
      tableNames: names,
    }
  }

  ingestTable(payload: ParsedTablePayload): void {
    const db = this.requireDb()
    if (!payload.columns.length) throw new SqlSandboxError("emptyTable", payload.tableName)
    if (payload.columns.length > SQL_SANDBOX_LIMITS.maxColumns) {
      throw new SqlSandboxError("columnLimit")
    }

    const totals = this.getTotals()
    if (totals.totalTables + 1 > SQL_SANDBOX_LIMITS.maxTables) {
      throw new SqlSandboxError("tableLimit", `${totals.totalTables + 1} > ${SQL_SANDBOX_LIMITS.maxTables}`)
    }
    if (totals.totalRows + payload.rows.length > SQL_SANDBOX_LIMITS.maxTotalRows) {
      throw new SqlSandboxError(
        "rowLimit",
        `${totals.totalRows + payload.rows.length} > ${SQL_SANDBOX_LIMITS.maxTotalRows}`,
      )
    }
    const addedCells = payload.rows.length * payload.columns.length
    if (totals.totalCells + addedCells > SQL_SANDBOX_LIMITS.maxTotalCells) {
      throw new SqlSandboxError(
        "cellLimit",
        `${totals.totalCells + addedCells} > ${SQL_SANDBOX_LIMITS.maxTotalCells}`,
      )
    }
    if (totals.tableNames.some((n) => n.toLowerCase() === payload.tableName.toLowerCase())) {
      throw new SqlSandboxError("duplicateTableName", payload.tableName)
    }

    const quotedTable = quoteSqliteIdentifier(payload.tableName)
    const columnDefs = payload.columns
      .map((col) => `${quoteSqliteIdentifier(col.name)} ${col.type}`)
      .join(", ")

    db.exec(`CREATE TABLE ${quotedTable} (${columnDefs})`)

    if (payload.rows.length === 0) return

    const placeholders = payload.columns.map(() => "?").join(", ")
    const insertSql = `INSERT INTO ${quotedTable} VALUES (${placeholders})`
    let stmt: PreparedStatement | null = null
    let inTx = false
    try {
      db.exec("BEGIN IMMEDIATE")
      inTx = true
      stmt = db.prepare(insertSql)
      for (const row of payload.rows) {
        stmt.bind(row).stepReset()
      }
      stmt.finalize()
      stmt = null
      db.exec("COMMIT")
      inTx = false
    } catch (cause) {
      if (stmt) {
        try { stmt.finalize() } catch { /* ignore */ }
      }
      if (inTx) {
        try { db.exec("ROLLBACK") } catch { /* ignore */ }
      }
      try { db.exec(`DROP TABLE IF EXISTS ${quotedTable}`) } catch { /* ignore */ }
      throw cause instanceof SqlSandboxError
        ? cause
        : new SqlSandboxError("queryFailed", cause instanceof Error ? cause.message : "")
    }
  }

  renameTable(oldName: string, newName: string): string {
    const db = this.requireDb()
    const totals = this.getTotals()
    const actualOld = totals.tableNames.find((n) => n.toLowerCase() === oldName.toLowerCase())
    if (!actualOld) throw new SqlSandboxError("tableNotFound", oldName)
    const validated = validateManualTableName(newName, actualOld, totals.tableNames)
    if (validated === actualOld) return actualOld
    db.exec(`ALTER TABLE ${quoteSqliteIdentifier(actualOld)} RENAME TO ${quoteSqliteIdentifier(validated)}`)
    return validated
  }

  dropTable(name: string): void {
    const db = this.requireDb()
    const totals = this.getTotals()
    const actual = totals.tableNames.find((n) => n.toLowerCase() === name.toLowerCase())
    if (!actual) throw new SqlSandboxError("tableNotFound", name)
    db.exec(`DROP TABLE IF EXISTS ${quoteSqliteIdentifier(actual)}`)
  }

  dropTableIfExists(name: string): void {
    const db = this.requireDb()
    db.exec(`DROP TABLE IF EXISTS ${quoteSqliteIdentifier(name)}`)
  }

  executeSql(
    sql: string,
    rowLimit = 1000,
    timeoutMs: number = SQL_SANDBOX_LIMITS.queryTimeoutMs,
  ): SandboxQueryResult {
    const db = this.requireDb()
    if (sql.length > SQL_SANDBOX_LIMITS.maxQueryChars) {
      throw new SqlSandboxError("sqlLimit")
    }
    if (!sql.trim() || sql.includes("\0")) {
      throw new SqlSandboxError("queryFailed", "Empty or invalid SQL statement.")
    }
    if (!Number.isInteger(rowLimit) || rowLimit < 1 || rowLimit > SQL_SANDBOX_LIMITS.maxReturnRows) {
      throw new SqlSandboxError("resultLimit")
    }

    const statements = splitSqlStatements(sql)
    if (statements.length === 0) {
      throw new SqlSandboxError("queryFailed", "No executable SQL statement found.")
    }

    const { capi } = this.sqlite
    const started = Date.now()
    const deadline = started + timeoutMs
    let interrupted = false
    let activeStmt: PreparedStatement | null = null

    capi.sqlite3_progress_handler(
      db,
      1000,
      () => {
        if (Date.now() > deadline) {
          interrupted = true
          return 1
        }
        return 0
      },
      0,
    )

    const totalBefore = db.changes(true, true)
    let columns: string[] = []
    let rows: SqliteCell[][] = []
    let truncated = false
    let hasResultSet = false
    let statementsExecuted = 0

    try {
      for (const stmtSql of statements) {
        activeStmt = db.prepare(stmtSql)
        statementsExecuted += 1

        if (activeStmt.columnCount > 0) {
          if (activeStmt.columnCount > SQL_SANDBOX_LIMITS.maxColumns) {
            throw new SqlSandboxError("columnLimit")
          }
          const nextColumns = activeStmt.getColumnNames()
          const nextRows: SqliteCell[][] = []
          let chars = JSON.stringify(nextColumns).length
          let nextTruncated = false

          while (activeStmt.step()) {
            if (nextRows.length >= rowLimit) {
              nextTruncated = true
              break
            }
            const row: SqliteCell[] = []
            for (let index = 0; index < nextColumns.length; index += 1) {
              const type = capi.sqlite3_column_type(activeStmt, index)
              if (
                (type === capi.SQLITE_TEXT || type === capi.SQLITE_BLOB) &&
                capi.sqlite3_column_bytes(activeStmt, index) > SQL_SANDBOX_LIMITS.maxCellBytes
              ) {
                throw new SqlSandboxError("resultLimit")
              }
              let cell: SqliteCell
              if (type === capi.SQLITE_TEXT) {
                const bytes = activeStmt.getBlob(index)!
                try {
                  cell = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)
                } catch {
                  cell = { $textBytes: bytesToBase64(bytes) }
                }
              } else {
                cell = sqliteCell(activeStmt.get(index))
              }
              chars += JSON.stringify(cell).length + 1
              if (chars > SQL_SANDBOX_LIMITS.maxResultChars) {
                throw new SqlSandboxError("resultLimit")
              }
              row.push(cell)
            }
            nextRows.push(row)
          }

          columns = nextColumns
          rows = nextRows
          truncated = nextTruncated
          hasResultSet = true
        } else {
          while (activeStmt.step()) {
            // Drain non-SELECT statements
          }
        }

        activeStmt.finalize()
        activeStmt = null
      }

      const totalAfter = db.changes(true, true)
      const delta = totalAfter - totalBefore
      return {
        columns,
        rows,
        truncated,
        rowLimit,
        durationMs: Math.max(0, Date.now() - started),
        changes: delta > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(delta),
        statementsExecuted,
        hasResultSet,
      }
    } catch (cause) {
      if (cause instanceof SqlSandboxError) throw cause
      const code = Number((cause as { resultCode?: number })?.resultCode) & 255
      if (interrupted || code === capi.SQLITE_INTERRUPT) {
        throw new SqlSandboxError("timeout")
      }
      if (code === capi.SQLITE_NOMEM || code === capi.SQLITE_TOOBIG) {
        throw new SqlSandboxError("resultLimit", cause instanceof Error ? cause.message : "")
      }
      throw new SqlSandboxError("queryFailed", cause instanceof Error ? cause.message : "")
    } finally {
      if (activeStmt) {
        try { activeStmt.finalize() } catch { /* ignore */ }
      }
      capi.sqlite3_progress_handler(db, 0, 0, 0)
    }
  }

  inspectSchema(): SandboxSchemaSnapshot {
    const db = this.requireDb()
    const rawObjects = db.selectArrays(
      `SELECT type, name, tbl_name, coalesce(sql, '') AS sql
       FROM sqlite_schema
       WHERE name NOT LIKE 'sqlite_%'
       ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'view' THEN 1 WHEN 'index' THEN 2 ELSE 3 END, name`,
    )

    const objects: SchemaObjectInfo[] = []
    let totalTables = 0
    let totalRows = 0
    const truncated = rawObjects.length > SQL_SANDBOX_LIMITS.objects

    for (const row of rawObjects.slice(0, SQL_SANDBOX_LIMITS.objects)) {
      const type = String(row[0]) as SchemaObjectInfo["type"]
      const name = String(row[1])
      const tableName = String(row[2])
      const sql = String(row[3])
      const quoted = quoteSqliteIdentifier(name)

      let columns: SchemaColumnInfo[] = []
      let indexes: SchemaIndexInfo[] = []
      let rowCount: number | null = null

      if (type === "table" || type === "view") {
        const colRows = db.selectArrays(`PRAGMA table_xinfo(${quoted})`)
        columns = colRows.map((c) => ({
          name: String(c[1]),
          type: String(c[2] || "TEXT"),
          notNull: Boolean(Number(c[3])),
          pk: Number(c[5] ?? 0),
          defaultValue: c[4] === null || c[4] === undefined ? null : String(c[4]),
        }))
      }

      if (type === "table") {
        totalTables += 1
        rowCount = Number(db.selectValue(`SELECT COUNT(*) FROM ${quoted}`) ?? 0)
        totalRows += rowCount

        const idxRows = db.selectArrays(`PRAGMA index_list(${quoted})`)
        indexes = idxRows.map((idx) => {
          const idxName = String(idx[1])
          const idxCols = db
            .selectArrays(`PRAGMA index_info(${quoteSqliteIdentifier(idxName)})`)
            .map((ic) => String(ic[2] ?? ""))
            .filter(Boolean)
          return {
            name: idxName,
            unique: Boolean(Number(idx[2])),
            origin: String(idx[3] ?? ""),
            columns: idxCols,
          }
        })
      }

      objects.push({
        type,
        name,
        tableName,
        sql,
        rowCount,
        columns,
        indexes,
      })
    }

    return {
      version: this.sqlite.version.libVersion,
      objects,
      totalTables,
      totalRows,
      truncated,
    }
  }

  exportSqliteBytes(): Uint8Array<ArrayBuffer> {
    const db = this.requireDb()
    const bytes = this.sqlite.capi.sqlite3_js_db_export(db)
    if (bytes.byteLength > SQL_SANDBOX_LIMITS.maxExportBytes) {
      throw new SqlSandboxError("exportTooLarge")
    }
    return bytes
  }

  close(): void {
    try {
      this.db?.close()
    } finally {
      this.db = null
    }
  }
}

// ============================================================================
// Sample Multi-Table Dataset & Dynamic SQL Templates
// ============================================================================

export const SAMPLE_JOIN_SQL = `SELECT
  c.customer_code,
  c.name AS customer_name,
  c.tier,
  p.category,
  COUNT(o.order_id) AS order_count,
  SUM(o.quantity) AS total_qty,
  ROUND(SUM(o.quantity * p.unit_price * (1 - COALESCE(o.discount_rate, 0))), 2) AS net_revenue
FROM orders o
INNER JOIN customers c ON c.customer_id = o.customer_id
INNER JOIN products p ON p.product_id = o.product_id
WHERE o.status = 'paid'
GROUP BY c.customer_id, c.customer_code, c.name, c.tier, p.category
ORDER BY net_revenue DESC;`

export function createSampleTablesPayload(): ParsedTablePayload[] {
  const customersRaw = {
    headers: [
      "customer_id",
      "customer_code",
      "name",
      "tier",
      "city",
      "is_active",
      "joined_at",
      "profile_json",
    ],
    rows: [
      [101, "00101", "张敏 (Alice)", "Enterprise", "Shanghai", true, "2025-01-15", { channel: "direct", tags: ["annual", "sql"] }],
      [102, "00102", "李强 (Bob)", "VIP", "Beijing", true, "2025-03-08", { channel: "partner", tags: ["cloud"] }],
      [103, "00103", "王芳 (Carol)", "Standard", "Shenzhen", true, "2025-05-22", { channel: "web", tags: ["trial"] }],
      [104, "00104", "陈磊 (Dave)", "VIP", "Hangzhou", false, "2025-07-01", { channel: "web", tags: ["churned"] }],
      [105, "00105", "赵雪 (Eve)", "Enterprise", "Chengdu", true, "2025-09-19", { channel: "direct", tags: ["multi-region"] }],
    ],
  }

  const productsRaw = {
    headers: ["product_id", "sku", "product_name", "category", "unit_price"],
    rows: [
      [201, "0091", "Cloud SQL Pro", "Database", 199.5],
      [202, "0092", "Edge Worker Kit", "Compute", 49.99],
      [203, "0093", "Vector Cache 8G", "Storage", 120.0],
      [204, "0094", "Audit Log Vault", "Security", 85.0],
    ],
  }

  const ordersRaw = {
    headers: ["order_id", "customer_id", "product_id", "quantity", "discount_rate", "order_date", "status"],
    rows: [
      ["900719925474099301", 101, 201, 2, 0.1, "2026-01-12", "paid"],
      ["900719925474099302", 101, 203, 1, null, "2026-01-20", "paid"],
      ["900719925474099303", 102, 202, 5, 0.05, "2026-02-02", "paid"],
      ["900719925474099304", 102, 201, 1, 0.15, "2026-02-14", "paid"],
      ["900719925474099305", 103, 202, 3, "", "2026-03-01", "paid"],
      ["900719925474099306", 104, 204, 2, 0.0, "2026-03-11", "refunded"],
      ["900719925474099307", 105, 201, 4, 0.2, "2026-03-22", "paid"],
      ["900719925474099308", 105, 204, 3, null, "2026-04-05", "paid"],
      ["900719925474099309", 103, 203, 2, 0.1, "2026-04-18", "pending"],
    ],
  }

  return [
    buildTypedTablePayload({
      tableName: "customers",
      sourceName: "sample-customers.json",
      headers: customersRaw.headers,
      rawRows: customersRaw.rows,
    }),
    buildTypedTablePayload({
      tableName: "products",
      sourceName: "sample-products.json",
      headers: productsRaw.headers,
      rawRows: productsRaw.rows,
    }),
    buildTypedTablePayload({
      tableName: "orders",
      sourceName: "sample-orders.csv",
      headers: ordersRaw.headers,
      rawRows: ordersRaw.rows,
    }),
  ]
}

export function getAdaptiveSqlTemplates(schema: SandboxSchemaSnapshot | null): SqlQueryTemplate[] {
  const tables = schema?.objects.filter((o) => o.type === "table") ?? []
  const hasDemo =
    tables.some((t) => t.name === "customers") &&
    tables.some((t) => t.name === "orders") &&
    tables.some((t) => t.name === "products")

  if (hasDemo || tables.length === 0) {
    return [
      {
        id: "join",
        category: "join",
        titleKey: "tplJoinTitle",
        descriptionKey: "tplJoinDesc",
        sql: SAMPLE_JOIN_SQL,
      },
      {
        id: "aggregate",
        category: "aggregate",
        titleKey: "tplAggregateTitle",
        descriptionKey: "tplAggregateDesc",
        sql: `SELECT
  p.category,
  o.status,
  COUNT(*) AS orders_cnt,
  SUM(o.quantity) AS units_sold,
  ROUND(AVG(o.quantity * p.unit_price), 2) AS avg_order_gross
FROM orders o
JOIN products p ON p.product_id = o.product_id
GROUP BY p.category, o.status
HAVING COUNT(*) >= 1
ORDER BY orders_cnt DESC, avg_order_gross DESC;`,
      },
      {
        id: "window",
        category: "window",
        titleKey: "tplWindowTitle",
        descriptionKey: "tplWindowDesc",
        sql: `SELECT
  o.order_id,
  c.name AS customer_name,
  o.order_date,
  ROUND(o.quantity * p.unit_price * (1 - COALESCE(o.discount_rate, 0)), 2) AS amount,
  ROW_NUMBER() OVER (PARTITION BY o.customer_id ORDER BY o.order_date) AS customer_seq,
  ROUND(SUM(o.quantity * p.unit_price * (1 - COALESCE(o.discount_rate, 0))) OVER (
    PARTITION BY o.customer_id
    ORDER BY o.order_date
  ), 2) AS running_total
FROM orders o
JOIN customers c ON c.customer_id = o.customer_id
JOIN products p ON p.product_id = o.product_id
WHERE o.status = 'paid'
ORDER BY c.customer_id, customer_seq;`,
      },
      {
        id: "cte",
        category: "cte",
        titleKey: "tplCteTitle",
        descriptionKey: "tplCteDesc",
        sql: `WITH active_vip AS (
  SELECT
    customer_id,
    customer_code,
    name,
    json_extract(profile_json, '$.channel') AS acquisition_channel
  FROM customers
  WHERE is_active = 1 AND tier IN ('VIP', 'Enterprise')
),
paid_totals AS (
  SELECT
    o.customer_id,
    COUNT(*) AS paid_orders,
    ROUND(SUM(o.quantity * p.unit_price), 2) AS gross_spend
  FROM orders o
  JOIN products p ON p.product_id = o.product_id
  WHERE o.status = 'paid'
  GROUP BY o.customer_id
)
SELECT
  v.customer_code,
  v.name,
  v.acquisition_channel,
  COALESCE(pt.paid_orders, 0) AS paid_orders,
  COALESCE(pt.gross_spend, 0) AS gross_spend
FROM active_vip v
LEFT JOIN paid_totals pt ON pt.customer_id = v.customer_id
ORDER BY gross_spend DESC;`,
      },
      {
        id: "ddl",
        category: "ddl",
        titleKey: "tplDdlTitle",
        descriptionKey: "tplDdlDesc",
        sql: `CREATE TABLE IF NOT EXISTS customer_summary AS
SELECT
  c.customer_id,
  c.customer_code,
  c.name,
  COUNT(o.order_id) AS total_orders
FROM customers c
LEFT JOIN orders o ON o.customer_id = c.customer_id
GROUP BY c.customer_id, c.customer_code, c.name;

SELECT * FROM customer_summary ORDER BY total_orders DESC;`,
      },
    ]
  }

  const t1 = tables[0]
  const t2 = tables[1] ?? tables[0]
  const qt1 = quoteSqliteIdentifier(t1.name)
  const qt2 = quoteSqliteIdentifier(t2.name)
  const t1Cols = t1.columns.map((c) => c.name)
  const firstCol = quoteSqliteIdentifier(t1Cols[0] ?? "rowid")
  const groupCol = quoteSqliteIdentifier(
    t1.columns.find((c) => c.type === "TEXT")?.name ?? t1Cols[0] ?? "rowid",
  )
  const numCol = quoteSqliteIdentifier(
    t1.columns.find((c) => c.type === "INTEGER" || c.type === "REAL")?.name ?? t1Cols[0] ?? "rowid",
  )

  return [
    {
      id: "join",
      category: "join",
      titleKey: "tplJoinTitle",
      descriptionKey: "tplJoinDesc",
      sql:
        tables.length >= 2
          ? `SELECT a.*, b.*\nFROM ${qt1} a\nLEFT JOIN ${qt2} b ON a.${firstCol} = b.${quoteSqliteIdentifier(t2.columns[0]?.name ?? t1Cols[0] ?? "rowid")}\nLIMIT 100;`
          : `SELECT *\nFROM ${qt1}\nLIMIT 100;`,
    },
    {
      id: "aggregate",
      category: "aggregate",
      titleKey: "tplAggregateTitle",
      descriptionKey: "tplAggregateDesc",
      sql: `SELECT\n  ${groupCol},\n  COUNT(*) AS row_count\nFROM ${qt1}\nGROUP BY ${groupCol}\nORDER BY row_count DESC\nLIMIT 100;`,
    },
    {
      id: "window",
      category: "window",
      titleKey: "tplWindowTitle",
      descriptionKey: "tplWindowDesc",
      sql: `SELECT\n  *,\n  ROW_NUMBER() OVER (PARTITION BY ${groupCol} ORDER BY ${numCol} DESC) AS rank_in_group\nFROM ${qt1}\nLIMIT 100;`,
    },
    {
      id: "cte",
      category: "cte",
      titleKey: "tplCteTitle",
      descriptionKey: "tplCteDesc",
      sql: `WITH cleaned AS (\n  SELECT *\n  FROM ${qt1}\n  WHERE ${firstCol} IS NOT NULL\n)\nSELECT * FROM cleaned LIMIT 100;`,
    },
    {
      id: "ddl",
      category: "ddl",
      titleKey: "tplDdlTitle",
      descriptionKey: "tplDdlDesc",
      sql: `CREATE TABLE IF NOT EXISTS ${quoteSqliteIdentifier(`${t1.name}_snapshot`)} AS\nSELECT * FROM ${qt1} LIMIT 50;\n\nSELECT * FROM ${quoteSqliteIdentifier(`${t1.name}_snapshot`)};`,
    },
  ]
}

// ============================================================================
// 5-Way Result & Database Exporters
// ============================================================================

export function cellToDisplayString(cell: SqliteCell): string {
  return sqliteCellText(cell)
}

export function exportQueryResultCsv(
  result: SandboxQueryResult,
  options: { escapeFormulas?: boolean; includeBom?: boolean } = {},
): string {
  const escapeFormulas = options.escapeFormulas ?? true
  const includeBom = options.includeBom ?? false

  const formatCell = (raw: string): string => {
    const safe = escapeFormulas ? sanitizeCsvFormulaCell(raw) : raw
    if (/[",\r\n]/.test(safe)) {
      return `"${safe.replace(/"/g, '""')}"`
    }
    return safe
  }

  const lines = [
    result.columns.map(formatCell).join(","),
    ...result.rows.map((row) => row.map((cell) => formatCell(sqliteCellText(cell))).join(",")),
  ]
  return `${includeBom ? "\ufeff" : ""}${lines.join("\r\n")}`
}

function buildUniqueJsonKeys(columns: string[]): string[] {
  const used = new Set<string>()
  return columns.map((raw, idx) => {
    const base = raw.trim() || `col_${idx + 1}`
    let candidate = base
    let suffix = 2
    while (used.has(candidate)) {
      candidate = `${base}_${suffix}`
      suffix += 1
    }
    used.add(candidate)
    return candidate
  })
}

function cellToJsonValue(cell: SqliteCell): unknown {
  if (cell === null) return null
  if (typeof cell !== "object") return cell
  if ("$bigint" in cell) return cell.$bigint
  if ("$number" in cell) return cell.$number
  if ("$binary" in cell) return `base64:${cell.$binary}`
  if ("$textBytes" in cell) return `text-base64:${cell.$textBytes}`
  return cell
}

export function exportQueryResultJson(
  result: SandboxQueryResult,
  options: { pretty?: boolean } = {},
): string {
  const keys = buildUniqueJsonKeys(result.columns)
  const records = result.rows.map((row) => {
    const obj: Record<string, unknown> = {}
    for (let c = 0; c < keys.length; c += 1) {
      obj[keys[c]] = cellToJsonValue(row[c] ?? null)
    }
    return obj
  })
  return (options.pretty ?? true) ? JSON.stringify(records, null, 2) : JSON.stringify(records)
}

function escapeMarkdownCell(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/\n/g, "<br>")
    .replace(/(\\*)\|/g, "$1$1\\|")
}

export function exportQueryResultMarkdown(
  result: SandboxQueryResult,
  options: { prettyAlign?: boolean } = {},
): string {
  if (result.columns.length === 0) return ""
  const prettyAlign = options.prettyAlign ?? true
  const escapedHeaders = result.columns.map((c) => escapeMarkdownCell(c))
  const escapedRows = result.rows.map((row) =>
    row.map((cell) => escapeMarkdownCell(cell === null ? "NULL" : sqliteCellText(cell))),
  )

  const widths = escapedHeaders.map((h, c) => {
    if (!prettyAlign) return 3
    let w = Math.max(3, displayWidth(h))
    for (const row of escapedRows) {
      w = Math.max(w, displayWidth(row[c] ?? ""))
    }
    return w
  })

  const pad = (text: string, width: number) => {
    const diff = Math.max(0, width - displayWidth(text))
    return diff === 0 ? text : `${text}${" ".repeat(diff)}`
  }

  const renderRow = (cells: string[]) =>
    `| ${cells.map((cell, c) => (prettyAlign ? pad(cell, widths[c]) : cell)).join(" | ")} |`

  const divider = `| ${widths.map((w) => "-".repeat(Math.max(3, w))).join(" | ")} |`
  return [renderRow(escapedHeaders), divider, ...escapedRows.map(renderRow)].join("\n")
}

export function exportQueryResultXlsx(
  xlsx: typeof XLSX,
  result: SandboxQueryResult,
  options: { sheetName?: string } = {},
): Uint8Array<ArrayBuffer> {
  if (result.columns.length === 0) {
    throw new SqlSandboxError("emptyTable")
  }

  const headerCells = result.columns.map((col) => ({
    t: "s" as const,
    v: col,
    z: "@",
  }))

  const bodyCells = result.rows.map((row) =>
    row.map((cell) => {
      if (cell === null) {
        return { t: "s" as const, v: "", z: "@" }
      }
      if (typeof cell === "number" && Number.isFinite(cell)) {
        return { t: "n" as const, v: cell, z: "0.###############" }
      }
      const text = sqliteCellText(cell)
      // Explicit string cell type prevents '=...' formulas and preserves leading zeros
      return { t: "s" as const, v: text, z: "@" }
    }),
  )

  const aoa = [headerCells, ...bodyCells]
  const sheet = xlsx.utils.aoa_to_sheet(aoa)

  const widths = result.columns.map((col, c) => {
    let widest = Math.max(10, displayWidth(col) + 2)
    const sampleCount = Math.min(result.rows.length, 500)
    for (let r = 0; r < sampleCount; r += 1) {
      const text = sqliteCellText(result.rows[r][c] ?? null)
      for (const line of text.split("\n")) {
        widest = Math.max(widest, displayWidth(line) + 2)
      }
    }
    return Math.min(60, widest)
  })
  sheet["!cols"] = widths.map((wch) => ({ wch }))

  const cleanSheetName =
    (options.sheetName ?? "QueryResult").replace(/[:\\/?*[\]]/g, "_").trim().slice(0, 31) ||
    "QueryResult"

  const workbook = xlsx.utils.book_new()
  xlsx.utils.book_append_sheet(workbook, sheet, cleanSheetName)
  const out = xlsx.write(workbook, { type: "array", bookType: "xlsx", compression: true }) as
    | ArrayBuffer
    | Uint8Array
  const bytes = out instanceof Uint8Array ? new Uint8Array(out) : new Uint8Array(out)
  if (bytes.byteLength > SQL_SANDBOX_LIMITS.maxExportBytes) {
    throw new SqlSandboxError("exportTooLarge")
  }
  return bytes
}
