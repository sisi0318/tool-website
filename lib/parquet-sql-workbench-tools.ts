import Papa from "papaparse"
import { parquetSchema, type CompressionCodec, type FileMetaData, type KeyValue, type LogicalType, type SchemaElement, type SchemaTree } from "hyparquet"
import { parquetWriteBuffer, type BasicType, type ColumnSource } from "hyparquet-writer"
import type { ToolTransfer } from "./tool-transfer"

export const PARQUET_WORKBENCH_LIMITS = {
  maxInputBytes: 250 * 1024 * 1024, // 250 MB
  maxTextImportChars: 8 * 1024 * 1024, // 8M chars
  maxPreviewPageSize: 200,
  defaultPreviewPageSize: 50,
  maxPreviewSearchScanRows: 5_000,
  maxExportRows: 50_000,
  maxExportBytes: 32 * 1024 * 1024, // 32 MB
  maxConvertToParquetRows: 100_000,
  maxConvertToParquetCols: 256,
  maxSqlChars: 64 * 1024,
  maxSqlResultRows: 5_000,
  defaultSqlResultRows: 1_000,
  maxSqlResultBytes: 16 * 1024 * 1024, // 16 MB
  maxCellPreviewChars: 140,
  sqlQueryTimeoutMs: 60_000,
  sqlVirtualParquetName: "dataset.parquet",
  sqlVirtualTableName: "dataset",
  duckDbVersion: "1.32.0",
} as const

export type ParquetWorkbenchErrorCode =
  | "emptyFile"
  | "fileTooLarge"
  | "invalidFileType"
  | "invalidParquetMagic"
  | "invalidArrowMagic"
  | "corruptedParquet"
  | "emptyTextInput"
  | "textTooLarge"
  | "invalidTextFormat"
  | "emptyDataset"
  | "exportRowLimit"
  | "exportByteLimit"
  | "convertRowLimit"
  | "convertColumnLimit"
  | "invalidRowRange"
  | "sqlEmpty"
  | "sqlTooLong"
  | "sqlInitFailed"
  | "sqlQueryFailed"
  | "sqlResultLimit"
  | "cancelled"
  | "timeout"

export class ParquetWorkbenchError extends Error {
  constructor(
    public readonly code: ParquetWorkbenchErrorCode,
    public readonly detail = "",
  ) {
    super([code, detail].filter(Boolean).join(": "))
    this.name = "ParquetWorkbenchError"
  }
}

export type DatasetFileKind = "parquet" | "arrow"
export type ArrowMagicKind = "arrow-file" | "arrow-stream"
export type DatasetMagicKind = "parquet" | ArrowMagicKind
export type TabularImportFormat = "auto" | "csv" | "jsonl" | "json"
export type ParquetExportFormat = "csv" | "jsonl" | "json" | "xlsx"
export type ParquetConvertTargetType = "STRING" | "INT32" | "INT64" | "DOUBLE" | "BOOLEAN"
export type CellValueKind = "null" | "boolean" | "number" | "bigint" | "date" | "binary" | "json" | "string"

export interface ParquetFileOverview {
  fileName: string
  fileSize: number
  datasetKind: DatasetFileKind
  rowCount: number
  rowCountText: string
  columnCount: number
  rowGroupCount: number
  version: number
  createdBy: string
  codecs: CompressionCodec[]
  totalCompressedBytes: number
  totalUncompressedBytes: number
  compressionRatio: number
}

export interface ParquetSchemaField {
  path: string
  name: string
  depth: number
  physicalType: string
  logicalType: string
  repetition: string
  nullable: boolean
  isGroup: boolean
  typeLength?: number
  fieldId?: number
}

export interface ParquetKvEntry {
  key: string
  rawValue: string
  formattedValue: string
  isJson: boolean
  byteLength: number
}

export interface ParquetColumnChunkStat {
  columnPath: string
  physicalType: string
  codec: string
  encodings: string[]
  numValues: number
  nullCount: number | null
  distinctCount: number | null
  compressedBytes: number
  uncompressedBytes: number
  compressionRatio: number
  minDisplay: string | null
  maxDisplay: string | null
}

export interface ParquetRowGroupStat {
  index: number
  numRows: number
  totalCompressedBytes: number
  totalUncompressedBytes: number
  compressionRatio: number
  columns: ParquetColumnChunkStat[]
}

export interface FormattedCell {
  display: string
  full: string
  kind: CellValueKind
  truncated: boolean
}

export interface PreviewSortState {
  column: string
  direction: "asc" | "desc"
}

export interface ParquetConvertColumnSpec {
  name: string
  type: ParquetConvertTargetType
  nullable: boolean
  nullCount: number
  sampleValue: string
}

export interface ParsedTabularInput {
  detectedFormat: Exclude<TabularImportFormat, "auto">
  headers: string[]
  rows: Record<string, unknown>[]
  columns: ParquetConvertColumnSpec[]
}

export interface SqlTemplateItem {
  id: "preview100" | "summarize" | "groupTopN" | "nullAudit"
  sql: string
}

export type IncomingDatasetAction =
  | { kind: "dataset-file"; file: File; datasetKind: DatasetFileKind }
  | { kind: "tabular-file"; file: File; suggestedFormat: TabularImportFormat }
  | { kind: "text"; text: string; suggestedFormat: TabularImportFormat }
  | { kind: "invalid"; code: ParquetWorkbenchErrorCode; detail?: string }

const PARQUET_EXTENSIONS = new Set([".parquet", ".parq", ".pqt"])
const ARROW_EXTENSIONS = new Set([".arrow", ".ipc", ".feather"])
const TABULAR_TEXT_EXTENSIONS: Record<string, TabularImportFormat> = {
  ".csv": "csv",
  ".tsv": "csv",
  ".json": "json",
  ".jsonl": "jsonl",
  ".ndjson": "jsonl",
}

const ALLOWED_PARQUET_MIMES = new Set([
  "application/vnd.apache.parquet",
  "application/parquet",
  "application/x-parquet",
])

const ALLOWED_ARROW_MIMES = new Set([
  "application/vnd.apache.arrow.file",
  "application/vnd.apache.arrow.stream",
  "application/x-arrow",
  "application/arrow",
])

const ALLOWED_TABULAR_MIMES: Record<string, TabularImportFormat> = {
  "text/csv": "csv",
  "text/tab-separated-values": "csv",
  "application/csv": "csv",
  "application/json": "json",
  "application/x-ndjson": "jsonl",
  "application/jsonl": "jsonl",
  "application/jsonlines": "jsonl",
}

const GENERIC_BINARY_MIMES = new Set(["", "application/octet-stream", "binary/octet-stream"])

const PARQUET_MAGIC = [0x50, 0x41, 0x52, 0x31] // "PAR1"
const ARROW_FILE_MAGIC = [0x41, 0x52, 0x52, 0x4f, 0x57, 0x31] // "ARROW1"
const ARROW_STREAM_CONTINUATION = [0xff, 0xff, 0xff, 0xff]

function normalizeMime(type: string | undefined): string {
  return (type ?? "").trim().toLowerCase().split(";")[0]?.trim() ?? ""
}

function getLowerExtension(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ""
  const dot = base.lastIndexOf(".")
  return dot >= 0 ? base.slice(dot).toLowerCase() : ""
}

function bytesMatchAt(bytes: Uint8Array, pattern: readonly number[], offset: number): boolean {
  if (offset < 0 || offset + pattern.length > bytes.length) return false
  for (let i = 0; i < pattern.length; i += 1) {
    if (bytes[offset + i] !== pattern[i]) return false
  }
  return true
}

export function formatByteSize(bytes: number): string {
  const abs = Math.abs(bytes)
  const sign = bytes < 0 ? "-" : ""
  if (abs < 1024) return `${sign}${Math.round(abs)} B`
  if (abs < 1024 * 1024) return `${sign}${(abs / 1024).toFixed(1)} KB`
  if (abs < 1024 * 1024 * 1024) return `${sign}${(abs / (1024 * 1024)).toFixed(2)} MB`
  return `${sign}${(abs / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

const ALLOWED_TABULAR_UPLOAD_MIMES = new Set([
  "text/plain",
  "text/csv",
  "text/tab-separated-values",
  "application/csv",
  "application/json",
  "application/x-ndjson",
  "application/jsonl",
  "application/jsonlines",
])

const ALLOWED_TABULAR_UPLOAD_EXTENSIONS = new Set([
  ".csv",
  ".tsv",
  ".json",
  ".jsonl",
  ".ndjson",
  ".txt",
])

export function validateTabularTextFile(file: Pick<File, "name" | "size" | "type">): void {
  if (!Number.isFinite(file.size) || file.size <= 0) {
    throw new ParquetWorkbenchError("emptyFile")
  }
  if (file.size > PARQUET_WORKBENCH_LIMITS.maxTextImportChars) {
    throw new ParquetWorkbenchError("textTooLarge", formatByteSize(file.size))
  }
  const ext = getLowerExtension(file.name)
  const mime = normalizeMime(file.type)
  if (!GENERIC_BINARY_MIMES.has(mime)) {
    if (!ALLOWED_TABULAR_UPLOAD_MIMES.has(mime)) {
      throw new ParquetWorkbenchError("invalidFileType", mime)
    }
    return
  }
  if (!ALLOWED_TABULAR_UPLOAD_EXTENSIONS.has(ext)) {
    throw new ParquetWorkbenchError("invalidFileType", ext || "unknown")
  }
}

export function validateParquetFile(
  file: Pick<File, "name" | "size" | "type">,
  options: { allowArrow?: boolean } = {},
): DatasetFileKind {
  const allowArrow = options.allowArrow ?? true
  if (!Number.isFinite(file.size) || file.size <= 0) {
    throw new ParquetWorkbenchError("emptyFile")
  }
  if (file.size > PARQUET_WORKBENCH_LIMITS.maxInputBytes) {
    throw new ParquetWorkbenchError("fileTooLarge", formatByteSize(file.size))
  }

  const ext = getLowerExtension(file.name)
  const mime = normalizeMime(file.type)
  const isParquetExt = PARQUET_EXTENSIONS.has(ext)
  const isArrowExt = ARROW_EXTENSIONS.has(ext)

  if (!GENERIC_BINARY_MIMES.has(mime)) {
    const isParquetMime = ALLOWED_PARQUET_MIMES.has(mime)
    const isArrowMime = ALLOWED_ARROW_MIMES.has(mime)
    if (!isParquetMime && !(allowArrow && isArrowMime)) {
      // Explicit non-generic MIME (e.g. text/plain, image/png, application/pdf, text/html)
      // must never be bypassed by a spoofed .parquet or .arrow extension.
      throw new ParquetWorkbenchError("invalidFileType", mime)
    }
    if (isParquetMime) {
      if (isArrowExt) {
        throw new ParquetWorkbenchError("invalidFileType", `${mime} / ${ext}`)
      }
      return "parquet"
    }
    if (isParquetExt) {
      throw new ParquetWorkbenchError("invalidFileType", `${mime} / ${ext}`)
    }
    return "arrow"
  }

  if (isParquetExt) return "parquet"
  if (allowArrow && isArrowExt) return "arrow"
  throw new ParquetWorkbenchError("invalidFileType", ext || mime || "unknown")
}

export function validateParquetMagicBytes(head: Uint8Array, tail: Uint8Array, totalBytes?: number): void {
  if (totalBytes !== undefined && totalBytes < 12) {
    throw new ParquetWorkbenchError("invalidParquetMagic")
  }
  const hasHead = bytesMatchAt(head, PARQUET_MAGIC, 0)
  const hasTail = tail.length >= 4 && bytesMatchAt(tail, PARQUET_MAGIC, tail.length - 4)
  if (!hasHead || !hasTail) {
    throw new ParquetWorkbenchError("invalidParquetMagic")
  }
}

export function validateArrowMagicBytes(
  head: Uint8Array,
  tail: Uint8Array,
  totalBytes?: number,
): ArrowMagicKind {
  if (totalBytes !== undefined && totalBytes < 12) {
    throw new ParquetWorkbenchError("invalidArrowMagic")
  }
  const hasFileHead = bytesMatchAt(head, ARROW_FILE_MAGIC, 0)
  const hasFileTail = tail.length >= 6 && bytesMatchAt(tail, ARROW_FILE_MAGIC, tail.length - 6)
  if (hasFileHead && hasFileTail && (totalBytes === undefined || totalBytes >= 14)) {
    return "arrow-file"
  }
  if (head.length >= 8 && bytesMatchAt(head, ARROW_STREAM_CONTINUATION, 0)) {
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
    const metadataLen = view.getInt32(4, true)
    if (metadataLen > 0 && metadataLen < 64 * 1024 * 1024) {
      return "arrow-stream"
    }
  }
  throw new ParquetWorkbenchError("invalidArrowMagic")
}

async function readBlobSliceBytes(blob: Blob, start: number, end: number): Promise<Uint8Array> {
  const sliced = blob.slice(Math.max(0, start), Math.min(blob.size, end))
  if (typeof sliced.arrayBuffer === "function") {
    return new Uint8Array(await sliced.arrayBuffer())
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result))
      } else {
        reject(new ParquetWorkbenchError("corruptedParquet"))
      }
    }
    reader.onerror = () => reject(reader.error ?? new ParquetWorkbenchError("corruptedParquet"))
    reader.readAsArrayBuffer(sliced)
  })
}

export async function validateDatasetFileMagic(
  blob: Blob,
  kind: DatasetFileKind,
): Promise<DatasetMagicKind> {
  if (blob.size < 12) {
    throw new ParquetWorkbenchError(kind === "parquet" ? "invalidParquetMagic" : "invalidArrowMagic")
  }
  const head = await readBlobSliceBytes(blob, 0, Math.min(16, blob.size))
  const tail = await readBlobSliceBytes(blob, Math.max(0, blob.size - 16), blob.size)
  if (kind === "parquet") {
    validateParquetMagicBytes(head, tail, blob.size)
    return "parquet"
  }
  return validateArrowMagicBytes(head, tail, blob.size)
}

export function unwrapIncomingDatasetInput(transfer: ToolTransfer): IncomingDatasetAction {
  const value = transfer.value

  if (typeof File !== "undefined" && value instanceof File) {
    const ext = getLowerExtension(value.name)
    const mime = normalizeMime(value.type)

    // Check tabular text files first if extension/MIME clearly indicates CSV/JSON/JSONL
    const tabularExtFormat = TABULAR_TEXT_EXTENSIONS[ext]
    if (tabularExtFormat) {
      if (mime === "" || mime === "text/plain" || mime in ALLOWED_TABULAR_MIMES) {
        if (value.size <= 0) return { kind: "invalid", code: "emptyFile" }
        if (value.size > PARQUET_WORKBENCH_LIMITS.maxTextImportChars) {
          return { kind: "invalid", code: "textTooLarge", detail: formatByteSize(value.size) }
        }
        return { kind: "tabular-file", file: value, suggestedFormat: tabularExtFormat }
      }
      return { kind: "invalid", code: "invalidFileType", detail: mime }
    }

    try {
      const datasetKind = validateParquetFile(value, { allowArrow: true })
      return { kind: "dataset-file", file: value, datasetKind }
    } catch (cause) {
      if (cause instanceof ParquetWorkbenchError) {
        return { kind: "invalid", code: cause.code, detail: cause.detail }
      }
      return { kind: "invalid", code: "invalidFileType" }
    }
  }

  // Raw Blob (not File): strictly require explicit valid MIME; never fabricate extension for empty/invalid MIME.
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    if (!Number.isFinite(value.size) || value.size <= 0) {
      return { kind: "invalid", code: "emptyFile" }
    }
    if (value.size > PARQUET_WORKBENCH_LIMITS.maxInputBytes) {
      return { kind: "invalid", code: "fileTooLarge", detail: formatByteSize(value.size) }
    }
    const mime = normalizeMime(value.type)
    if (!mime) {
      return { kind: "invalid", code: "invalidFileType", detail: "empty-mime-blob" }
    }
    if (ALLOWED_PARQUET_MIMES.has(mime)) {
      const file = new File([value], "incoming-dataset.parquet", { type: mime })
      return { kind: "dataset-file", file, datasetKind: "parquet" }
    }
    if (ALLOWED_ARROW_MIMES.has(mime)) {
      const ext = mime.includes("stream") ? ".ipc" : ".arrow"
      const file = new File([value], `incoming-dataset${ext}`, { type: mime })
      return { kind: "dataset-file", file, datasetKind: "arrow" }
    }
    const tabularMimeFormat = ALLOWED_TABULAR_MIMES[mime]
    if (tabularMimeFormat) {
      if (value.size > PARQUET_WORKBENCH_LIMITS.maxTextImportChars) {
        return { kind: "invalid", code: "textTooLarge", detail: formatByteSize(value.size) }
      }
      const ext = tabularMimeFormat === "csv" ? ".csv" : tabularMimeFormat === "jsonl" ? ".jsonl" : ".json"
      const file = new File([value], `incoming-table${ext}`, { type: mime })
      return { kind: "tabular-file", file, suggestedFormat: tabularMimeFormat }
    }
    return { kind: "invalid", code: "invalidFileType", detail: mime }
  }

  if (typeof value === "string") {
    const trimmed = value.trim()
    if (!trimmed) {
      return { kind: "invalid", code: "emptyTextInput" }
    }
    if (value.length > PARQUET_WORKBENCH_LIMITS.maxTextImportChars) {
      return { kind: "invalid", code: "textTooLarge", detail: String(value.length) }
    }
    return { kind: "text", text: value, suggestedFormat: detectTabularTextFormat(value) }
  }

  if (value !== null && typeof value === "object" && !(value instanceof ArrayBuffer) && !ArrayBuffer.isView(value)) {
    const serialized = safeJsonStringify(value, 2)
    if (serialized.length > PARQUET_WORKBENCH_LIMITS.maxTextImportChars) {
      return { kind: "invalid", code: "textTooLarge", detail: String(serialized.length) }
    }
    return { kind: "text", text: serialized, suggestedFormat: "json" }
  }

  return { kind: "invalid", code: "invalidFileType" }
}

export function safeJsonStringify(value: unknown, space?: number): string {
  const seen = new WeakSet<object>()
  return JSON.stringify(
    value,
    (_key, item: unknown) => {
      if (typeof item === "bigint") {
        return item.toString()
      }
      if (item instanceof Date) {
        return Number.isNaN(item.getTime()) ? "Invalid Date" : item.toISOString()
      }
      if (item instanceof Uint8Array) {
        return formatBinaryPreview(item, 32)
      }
      if (item instanceof ArrayBuffer) {
        return formatBinaryPreview(new Uint8Array(item), 32)
      }
      if (typeof item === "number" && !Number.isFinite(item)) {
        return String(item)
      }
      if (item !== null && typeof item === "object") {
        if (seen.has(item)) return "[Circular]"
        seen.add(item)
      }
      return item
    },
    space,
  )
}

export function formatBinaryPreview(bytes: Uint8Array, maxPreviewBytes = 16): string {
  const sliceLen = Math.min(bytes.length, maxPreviewBytes)
  let hex = "0x"
  for (let i = 0; i < sliceLen; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, "0")
  }
  const suffix = bytes.length > maxPreviewBytes ? "..." : ""
  return `${hex}${suffix} (${bytes.length} B)`
}

export function formatCellValue(
  value: unknown,
  maxChars: number = PARQUET_WORKBENCH_LIMITS.maxCellPreviewChars,
): FormattedCell {
  if (value === null || value === undefined) {
    return { display: "NULL", full: "NULL", kind: "null", truncated: false }
  }
  if (typeof value === "boolean") {
    const str = value ? "true" : "false"
    return { display: str, full: str, kind: "boolean", truncated: false }
  }
  if (typeof value === "bigint") {
    const str = value.toString()
    return { display: str, full: str, kind: "bigint", truncated: false }
  }
  if (typeof value === "number") {
    const str = Number.isNaN(value) ? "NaN" : String(value)
    return { display: str, full: str, kind: "number", truncated: false }
  }
  if (value instanceof Date) {
    const str = Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString()
    return { display: str, full: str, kind: "date", truncated: false }
  }
  if (value instanceof Uint8Array) {
    const display = formatBinaryPreview(value, 16)
    const full = formatBinaryPreview(value, Math.min(value.length, 4096))
    return { display, full, kind: "binary", truncated: value.length > 16 }
  }
  if (value instanceof ArrayBuffer) {
    const bytes = new Uint8Array(value)
    const display = formatBinaryPreview(bytes, 16)
    const full = formatBinaryPreview(bytes, Math.min(bytes.length, 4096))
    return { display, full, kind: "binary", truncated: bytes.length > 16 }
  }
  if (typeof value === "object") {
    const compact = safeJsonStringify(value)
    const full = safeJsonStringify(value, 2)
    const truncated = compact.length > maxChars || full.includes("\n")
    const display = compact.length > maxChars ? `${compact.slice(0, maxChars)}...` : compact
    return { display, full, kind: "json", truncated }
  }
  const str = String(value)
  const truncated = str.length > maxChars
  const display = truncated ? `${str.slice(0, maxChars)}...` : str
  return { display, full: str, kind: "string", truncated }
}

function formatLogicalType(element: SchemaElement): string {
  const lt: LogicalType | undefined = element.logical_type
  if (lt) {
    switch (lt.type) {
      case "DECIMAL":
        return `DECIMAL(${lt.precision}, ${lt.scale})`
      case "INTEGER":
        return `${lt.isSigned ? "INT" : "UINT"}${lt.bitWidth}`
      case "TIMESTAMP":
        return `TIMESTAMP(${lt.unit}${lt.isAdjustedToUTC ? ", UTC" : ""})`
      case "TIME":
        return `TIME(${lt.unit}${lt.isAdjustedToUTC ? ", UTC" : ""})`
      default:
        return lt.type
    }
  }
  if (element.converted_type) {
    if (element.converted_type === "DECIMAL" && element.precision !== undefined) {
      return `DECIMAL(${element.precision}, ${element.scale ?? 0})`
    }
    return element.converted_type
  }
  return "-"
}

function toSafeNumber(value: bigint | number | undefined): number {
  if (value === undefined) return 0
  if (typeof value === "number") return Number.isFinite(value) ? value : 0
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) return Number.MAX_SAFE_INTEGER
  if (value < BigInt(Number.MIN_SAFE_INTEGER)) return Number.MIN_SAFE_INTEGER
  return Number(value)
}

export function extractSchemaFields(metadata: FileMetaData): ParquetSchemaField[] {
  const tree = parquetSchema(metadata)
  const fields: ParquetSchemaField[] = []

  const walk = (node: SchemaTree, depth: number) => {
    for (const child of node.children) {
      const el = child.element
      const isGroup = child.children.length > 0 && !el.type
      const repetition = el.repetition_type ?? "OPTIONAL"
      fields.push({
        path: child.path.join("."),
        name: el.name,
        depth,
        physicalType: el.type ?? (isGroup ? "GROUP" : "UNKNOWN"),
        logicalType: formatLogicalType(el),
        repetition,
        nullable: repetition !== "REQUIRED",
        isGroup,
        typeLength: el.type_length,
        fieldId: el.field_id,
      })
      if (child.children.length > 0) {
        walk(child, depth + 1)
      }
    }
  }

  walk(tree, 0)
  return fields
}

export function getTopLevelColumnNames(metadata: FileMetaData): string[] {
  const tree = parquetSchema(metadata)
  return tree.children.map((child) => child.element.name)
}

export function extractKeyValueMetadata(metadata: FileMetaData): ParquetKvEntry[] {
  const list = metadata.key_value_metadata ?? []
  return list.map((kv) => {
    const rawValue = kv.value ?? ""
    const byteLength = new TextEncoder().encode(rawValue).byteLength
    let isJson = false
    let formattedValue = rawValue
    const trimmed = rawValue.trim()
    if (
      (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
      (trimmed.startsWith("[") && trimmed.endsWith("]"))
    ) {
      try {
        const parsed = JSON.parse(trimmed)
        formattedValue = JSON.stringify(parsed, null, 2)
        isJson = true
      } catch {
        isJson = false
      }
    }
    return {
      key: kv.key,
      rawValue,
      formattedValue,
      isJson,
      byteLength,
    }
  })
}

export function extractRowGroupStats(metadata: FileMetaData): ParquetRowGroupStat[] {
  return metadata.row_groups.map((rg, index) => {
    let totalCompressedBytes = 0
    let totalUncompressedBytes = 0

    const columns: ParquetColumnChunkStat[] = rg.columns.map((chunk) => {
      const md = chunk.meta_data
      if (!md) {
        return {
          columnPath: chunk.file_path ?? "unknown",
          physicalType: "UNKNOWN",
          codec: "UNKNOWN",
          encodings: [],
          numValues: 0,
          nullCount: null,
          distinctCount: null,
          compressedBytes: 0,
          uncompressedBytes: 0,
          compressionRatio: 1,
          minDisplay: null,
          maxDisplay: null,
        }
      }
      const compressedBytes = toSafeNumber(md.total_compressed_size)
      const uncompressedBytes = toSafeNumber(md.total_uncompressed_size)
      totalCompressedBytes += compressedBytes
      totalUncompressedBytes += uncompressedBytes

      const stats = md.statistics
      const minRaw = stats?.min_value !== undefined ? stats.min_value : stats?.min
      const maxRaw = stats?.max_value !== undefined ? stats.max_value : stats?.max

      return {
        columnPath: md.path_in_schema.join("."),
        physicalType: md.type,
        codec: md.codec,
        encodings: md.encodings ?? [],
        numValues: toSafeNumber(md.num_values),
        nullCount: stats?.null_count !== undefined ? toSafeNumber(stats.null_count) : null,
        distinctCount: stats?.distinct_count !== undefined ? toSafeNumber(stats.distinct_count) : null,
        compressedBytes,
        uncompressedBytes,
        compressionRatio: uncompressedBytes > 0 ? compressedBytes / uncompressedBytes : 1,
        minDisplay: minRaw !== undefined ? formatCellValue(minRaw, 64).display : null,
        maxDisplay: maxRaw !== undefined ? formatCellValue(maxRaw, 64).display : null,
      }
    })

    const rgUncompressed = totalUncompressedBytes || toSafeNumber(rg.total_byte_size)
    const rgCompressed = totalCompressedBytes || toSafeNumber(rg.total_compressed_size)

    return {
      index,
      numRows: toSafeNumber(rg.num_rows),
      totalCompressedBytes: rgCompressed,
      totalUncompressedBytes: rgUncompressed,
      compressionRatio: rgUncompressed > 0 ? rgCompressed / rgUncompressed : 1,
      columns,
    }
  })
}

export function extractParquetOverview(
  metadata: FileMetaData,
  fileSize: number,
  fileName: string,
): ParquetFileOverview {
  const codecSet = new Set<CompressionCodec>()
  let totalCompressedBytes = 0
  let totalUncompressedBytes = 0

  for (const rg of metadata.row_groups) {
    for (const chunk of rg.columns) {
      const md = chunk.meta_data
      if (!md) continue
      codecSet.add(md.codec)
      totalCompressedBytes += toSafeNumber(md.total_compressed_size)
      totalUncompressedBytes += toSafeNumber(md.total_uncompressed_size)
    }
  }

  const topColumns = getTopLevelColumnNames(metadata)

  return {
    fileName,
    fileSize,
    datasetKind: "parquet",
    rowCount: toSafeNumber(metadata.num_rows),
    rowCountText: metadata.num_rows.toString(),
    columnCount: topColumns.length,
    rowGroupCount: metadata.row_groups.length,
    version: metadata.version,
    createdBy: metadata.created_by ?? "",
    codecs: [...codecSet],
    totalCompressedBytes,
    totalUncompressedBytes,
    compressionRatio: totalUncompressedBytes > 0 ? totalCompressedBytes / totalUncompressedBytes : 1,
  }
}

function compareUnknownValues(a: unknown, b: unknown): number {
  const aNull = a === null || a === undefined
  const bNull = b === null || b === undefined
  if (aNull && bNull) return 0
  if (aNull) return 1
  if (bNull) return -1

  if (typeof a === "bigint" && typeof b === "bigint") {
    return a < b ? -1 : a > b ? 1 : 0
  }
  if (typeof a === "number" && typeof b === "number") {
    if (Number.isNaN(a) && Number.isNaN(b)) return 0
    if (Number.isNaN(a)) return 1
    if (Number.isNaN(b)) return -1
    return a - b
  }
  if ((typeof a === "bigint" || typeof a === "number") && (typeof b === "bigint" || typeof b === "number")) {
    const aNum = Number(a)
    const bNum = Number(b)
    return aNum - bNum
  }
  if (typeof a === "boolean" && typeof b === "boolean") {
    return Number(a) - Number(b)
  }
  if (a instanceof Date && b instanceof Date) {
    return a.getTime() - b.getTime()
  }
  const aStr = formatCellValue(a, 512).full.toLowerCase()
  const bStr = formatCellValue(b, 512).full.toLowerCase()
  return aStr.localeCompare(bStr)
}

export function filterAndSortRows(
  rows: Record<string, unknown>[],
  visibleColumns: string[],
  searchQuery: string,
  sortState: PreviewSortState | null,
): Record<string, unknown>[] {
  const needle = searchQuery.trim().toLowerCase()
  let result = rows
  if (needle) {
    result = rows.filter((row) =>
      visibleColumns.some((col) => {
        const formatted = formatCellValue(row[col], 512)
        return formatted.full.toLowerCase().includes(needle)
      }),
    )
  }
  if (!sortState) return result
  const factor = sortState.direction === "asc" ? 1 : -1
  return [...result].sort((left, right) => {
    const a = left[sortState.column]
    const b = right[sortState.column]
    const aNull = a === null || a === undefined
    const bNull = b === null || b === undefined
    if (aNull && bNull) return 0
    if (aNull) return 1
    if (bNull) return -1
    return compareUnknownValues(a, b) * factor
  })
}

export function buildSampleParquetBytes(): Uint8Array<ArrayBuffer> {
  const services = ["api-gateway", "auth-service", "billing-worker", "search-indexer", "vector-db", "edge-proxy"]
  const regions = ["us-east-1", "eu-central-1", "ap-northeast-1", "ap-southeast-1"]

  const eventIds: number[] = []
  const traceIds: Array<bigint | null> = []
  const serviceCol: string[] = []
  const regionCol: string[] = []
  const latencyCol: Array<number | null> = []
  const errorCol: boolean[] = []
  const timestampCol: Array<Date | null> = []
  const metadataJsonCol: Array<Record<string, unknown> | null> = []

  const baseTime = Date.parse("2026-03-01T08:00:00.000Z")

  for (let i = 0; i < 24; i += 1) {
    eventIds.push(1001 + i)
    // Include 64-bit integers beyond Number.MAX_SAFE_INTEGER to demonstrate BigInt precision
    traceIds.push(i % 7 === 0 ? null : BigInt("9007199254740993") + BigInt(i * 137))
    const svc = services[i % services.length]!
    const reg = regions[i % regions.length]!
    serviceCol.push(svc)
    regionCol.push(reg)
    latencyCol.push(i % 5 === 0 ? null : Number((12.4 + ((i * 37) % 185) + (i % 3) * 0.35).toFixed(2)))
    errorCol.push(i % 6 === 0)
    timestampCol.push(i % 8 === 0 ? null : new Date(baseTime + i * 3_600_000))
    metadataJsonCol.push(
      i % 9 === 0
        ? null
        : {
            shard: `s-${(i % 4) + 1}`,
            retry: i % 3,
            tags: [svc, reg],
            note: i % 2 === 0 ? "cache-hit" : "origin-fetch",
          },
    )
  }

  const columnData: ColumnSource[] = [
    { name: "event_id", data: eventIds, type: "INT32", nullable: false },
    { name: "trace_id", data: traceIds, type: "INT64", nullable: true },
    { name: "service", data: serviceCol, type: "STRING", nullable: false },
    { name: "region", data: regionCol, type: "STRING", nullable: false },
    { name: "latency_ms", data: latencyCol, type: "DOUBLE", nullable: true },
    { name: "is_error", data: errorCol, type: "BOOLEAN", nullable: false },
    { name: "created_at", data: timestampCol, type: "TIMESTAMP", nullable: true },
    { name: "context_json", data: metadataJsonCol, type: "JSON", nullable: true },
  ]

  const kvMetadata: KeyValue[] = [
    {
      key: "tool_station",
      value: JSON.stringify({
        generator: "parquet-sql-workbench",
        dataset: "sample-telemetry",
        rowGroups: 2,
      }),
    },
    {
      key: "pandas",
      value: JSON.stringify({
        index_columns: [],
        columns: columnData.map((col) => ({
          name: col.name,
          field_name: col.name,
          pandas_type: col.type?.toLowerCase() ?? "object",
        })),
      }),
    },
  ]

  const buffer = parquetWriteBuffer({
    columnData,
    rowGroupSize: 12,
    statistics: true,
    kvMetadata,
    createdBy: "ToolStation Parquet Workbench (hyparquet-writer)",
  })

  return new Uint8Array(buffer)
}

function escapeCsvCell(raw: string, escapeFormulas: boolean): string {
  let value = raw
  if (escapeFormulas && value.length > 0) {
    const first = value[0]!
    const isFormulaPrefix = first === "=" || first === "+" || first === "@" || first === "\t" || first === "\r"
    const isUnsafeMinus = first === "-" && !/^-\d+(\.\d+)?$/.test(value)
    if (isFormulaPrefix || isUnsafeMinus) {
      value = `'${value}`
    }
  }
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}

function cellToPlainExportString(value: unknown): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "bigint") return value.toString()
  if (typeof value === "boolean" || typeof value === "number") return String(value)
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString()
  if (value instanceof Uint8Array) return formatBinaryPreview(value, Math.min(value.length, 4096))
  if (value instanceof ArrayBuffer) return formatBinaryPreview(new Uint8Array(value), 4096)
  if (typeof value === "object") return safeJsonStringify(value)
  return String(value)
}

function assertExportByteBudget(text: string): void {
  const bytes = new TextEncoder().encode(text).byteLength
  if (bytes > PARQUET_WORKBENCH_LIMITS.maxExportBytes) {
    throw new ParquetWorkbenchError("exportByteLimit", formatByteSize(bytes))
  }
}

export function parseExportRowRange(
  startInput: string,
  endInput: string,
  totalRows: number,
): { rowStart: number; rowEnd: number; count: number } {
  if (totalRows <= 0) {
    throw new ParquetWorkbenchError("emptyDataset")
  }
  const parsedStart = startInput.trim() === "" ? 1 : Number(startInput)
  const parsedEnd = endInput.trim() === "" ? Math.min(totalRows, PARQUET_WORKBENCH_LIMITS.maxExportRows) : Number(endInput)
  if (
    !Number.isInteger(parsedStart) ||
    !Number.isInteger(parsedEnd) ||
    parsedStart < 1 ||
    parsedEnd < parsedStart ||
    parsedStart > totalRows
  ) {
    throw new ParquetWorkbenchError("invalidRowRange")
  }
  const clampedEnd = Math.min(parsedEnd, totalRows)
  const count = clampedEnd - parsedStart + 1
  if (count > PARQUET_WORKBENCH_LIMITS.maxExportRows) {
    throw new ParquetWorkbenchError("exportRowLimit", String(count))
  }
  return { rowStart: parsedStart - 1, rowEnd: clampedEnd, count }
}

export function serializeRowsToCsv(
  columns: string[],
  rows: Record<string, unknown>[],
  options: { escapeFormulas?: boolean; includeBom?: boolean } = {},
): string {
  if (rows.length > PARQUET_WORKBENCH_LIMITS.maxExportRows) {
    throw new ParquetWorkbenchError("exportRowLimit", String(rows.length))
  }
  const escapeFormulas = options.escapeFormulas ?? true
  const lines: string[] = [columns.map((col) => escapeCsvCell(col, escapeFormulas)).join(",")]
  let estimatedChars = lines[0]!.length

  for (const row of rows) {
    const line = columns
      .map((col) => escapeCsvCell(cellToPlainExportString(row[col]), escapeFormulas))
      .join(",")
    estimatedChars += line.length + 1
    if (estimatedChars > PARQUET_WORKBENCH_LIMITS.maxExportBytes) {
      throw new ParquetWorkbenchError("exportByteLimit", formatByteSize(estimatedChars))
    }
    lines.push(line)
  }

  const output = (options.includeBom ? "\uFEFF" : "") + lines.join("\r\n")
  assertExportByteBudget(output)
  return output
}

export function serializeRowsToJsonl(
  columns: string[],
  rows: Record<string, unknown>[],
): string {
  if (rows.length > PARQUET_WORKBENCH_LIMITS.maxExportRows) {
    throw new ParquetWorkbenchError("exportRowLimit", String(rows.length))
  }
  const lines: string[] = []
  let estimatedChars = 0
  for (const row of rows) {
    const projected: Record<string, unknown> = {}
    for (const col of columns) {
      projected[col] = row[col] ?? null
    }
    const line = safeJsonStringify(projected)
    estimatedChars += line.length + 1
    if (estimatedChars > PARQUET_WORKBENCH_LIMITS.maxExportBytes) {
      throw new ParquetWorkbenchError("exportByteLimit", formatByteSize(estimatedChars))
    }
    lines.push(line)
  }
  const output = lines.join("\n")
  assertExportByteBudget(output)
  return output
}

export function serializeRowsToJson(
  columns: string[],
  rows: Record<string, unknown>[],
  pretty = true,
): string {
  if (rows.length > PARQUET_WORKBENCH_LIMITS.maxExportRows) {
    throw new ParquetWorkbenchError("exportRowLimit", String(rows.length))
  }
  const projected = rows.map((row) => {
    const obj: Record<string, unknown> = {}
    for (const col of columns) {
      obj[col] = row[col] ?? null
    }
    return obj
  })
  const output = safeJsonStringify(projected, pretty ? 2 : undefined)
  assertExportByteBudget(output)
  return output
}

function toXlsxCellValue(value: unknown): string | number | boolean | Date | null {
  if (value === null || value === undefined) return null
  if (typeof value === "boolean" || typeof value === "number") {
    return typeof value === "number" && !Number.isFinite(value) ? String(value) : value
  }
  if (typeof value === "bigint") {
    if (value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)) {
      return Number(value)
    }
    return value.toString()
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }
  return cellToPlainExportString(value).slice(0, 32_767)
}

export async function buildXlsxBytesFromRows(
  columns: string[],
  rows: Record<string, unknown>[],
  sheetName = "ParquetData",
): Promise<Uint8Array<ArrayBuffer>> {
  if (rows.length > PARQUET_WORKBENCH_LIMITS.maxExportRows) {
    throw new ParquetWorkbenchError("exportRowLimit", String(rows.length))
  }
  const XLSX = await import("xlsx")
  const aoa: Array<Array<string | number | boolean | Date | null>> = [
    columns,
    ...rows.map((row) => columns.map((col) => toXlsxCellValue(row[col]))),
  ]
  const worksheet = XLSX.utils.aoa_to_sheet(aoa)
  const workbook = XLSX.utils.book_new()
  const safeSheet = sheetName.replace(/[\\/?*[\]:]/g, "_").slice(0, 31) || "Data"
  XLSX.utils.book_append_sheet(workbook, worksheet, safeSheet)
  const raw = XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer | Uint8Array
  const bytes = raw instanceof Uint8Array ? new Uint8Array(raw) : new Uint8Array(raw)
  if (bytes.byteLength > PARQUET_WORKBENCH_LIMITS.maxExportBytes) {
    throw new ParquetWorkbenchError("exportByteLimit", formatByteSize(bytes.byteLength))
  }
  return bytes
}

export function detectTabularTextFormat(text: string): Exclude<TabularImportFormat, "auto"> {
  const trimmed = text.trim()
  if (!trimmed) return "csv"
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed)) return "json"
    } catch {
      // fall through
    }
  }
  if (trimmed.startsWith("{")) {
    const lines = trimmed.split(/\r?\n/).filter((line) => line.trim().length > 0)
    if (lines.length === 1) {
      try {
        JSON.parse(lines[0]!)
        return "json"
      } catch {
        // fall through
      }
    }
    if (lines.length > 1) {
      let jsonlHits = 0
      const sampleCount = Math.min(lines.length, 5)
      for (let i = 0; i < sampleCount; i += 1) {
        try {
          const parsed = JSON.parse(lines[i]!)
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            jsonlHits += 1
          }
        } catch {
          break
        }
      }
      if (jsonlHits === sampleCount) return "jsonl"
    }
    try {
      JSON.parse(trimmed)
      return "json"
    } catch {
      // fall through
    }
  }
  return "csv"
}

const INT32_MIN = -2_147_483_648
const INT32_MAX = 2_147_483_647
const INT64_MIN = BigInt("-9223372036854775808")
const INT64_MAX = BigInt("9223372036854775807")

function isBlankValue(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === "string" && v.trim() === "")
}

export function inferColumnSpecs(
  headers: string[],
  rows: Record<string, unknown>[],
): ParquetConvertColumnSpec[] {
  return headers.map((name) => {
    let nullCount = 0
    let sampleValue = ""
    let allBool = true
    let allInt32 = true
    let allInt64 = true
    let allDouble = true
    let nonNullCount = 0

    for (const row of rows) {
      const val = row[name]
      if (isBlankValue(val)) {
        nullCount += 1
        continue
      }
      nonNullCount += 1
      if (!sampleValue) {
        sampleValue = formatCellValue(val, 40).display
      }

      if (typeof val === "boolean") {
        allInt32 = false
        allInt64 = false
        allDouble = false
        continue
      }
      if (typeof val === "bigint") {
        allBool = false
        if (val < BigInt(INT32_MIN) || val > BigInt(INT32_MAX)) allInt32 = false
        if (val < INT64_MIN || val > INT64_MAX) allInt64 = false
        continue
      }
      if (typeof val === "number") {
        allBool = false
        if (!Number.isFinite(val)) {
          allInt32 = false
          allInt64 = false
        } else if (!Number.isInteger(val)) {
          allInt32 = false
          allInt64 = false
        } else if (val < INT32_MIN || val > INT32_MAX) {
          allInt32 = false
        }
        continue
      }

      const str = typeof val === "string" ? val.trim() : safeJsonStringify(val)
      const lower = str.toLowerCase()
      if (lower !== "true" && lower !== "false") {
        allBool = false
      }
      if (/^[+-]?\d+$/.test(str)) {
        try {
          const parsedBig = BigInt(str)
          if (parsedBig < BigInt(INT32_MIN) || parsedBig > BigInt(INT32_MAX)) {
            allInt32 = false
          }
          if (parsedBig < INT64_MIN || parsedBig > INT64_MAX) {
            allInt64 = false
          }
        } catch {
          allInt32 = false
          allInt64 = false
        }
      } else {
        allInt32 = false
        allInt64 = false
      }
      if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(str) || !Number.isFinite(Number(str))) {
        allDouble = false
      }
    }

    let type: ParquetConvertTargetType = "STRING"
    if (nonNullCount > 0) {
      if (allBool) type = "BOOLEAN"
      else if (allInt32) type = "INT32"
      else if (allInt64) type = "INT64"
      else if (allDouble) type = "DOUBLE"
      else type = "STRING"
    }

    return {
      name,
      type,
      nullable: nullCount > 0 || nonNullCount === 0,
      nullCount,
      sampleValue,
    }
  })
}

export function parseTabularTextInput(
  text: string,
  format: TabularImportFormat = "auto",
): ParsedTabularInput {
  const trimmed = text.trim()
  if (!trimmed) {
    throw new ParquetWorkbenchError("emptyTextInput")
  }
  if (text.length > PARQUET_WORKBENCH_LIMITS.maxTextImportChars) {
    throw new ParquetWorkbenchError("textTooLarge", String(text.length))
  }

  const detected = format === "auto" ? detectTabularTextFormat(trimmed) : format
  let rawRows: Record<string, unknown>[] = []
  const headerSet = new Set<string>()

  if (detected === "json") {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch (cause) {
      throw new ParquetWorkbenchError(
        "invalidTextFormat",
        cause instanceof Error ? cause.message : "Invalid JSON",
      )
    }
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object"
        ? [parsed]
        : null
    if (!items || items.length === 0) {
      throw new ParquetWorkbenchError("emptyDataset")
    }
    if (items.length > PARQUET_WORKBENCH_LIMITS.maxConvertToParquetRows) {
      throw new ParquetWorkbenchError("convertRowLimit", String(items.length))
    }
    rawRows = items.map((item, idx) => {
      if (item === null || typeof item !== "object" || Array.isArray(item)) {
        throw new ParquetWorkbenchError("invalidTextFormat", `Row ${idx + 1} must be a JSON object`)
      }
      const record = item as Record<string, unknown>
      for (const key of Object.keys(record)) {
        headerSet.add(key)
      }
      return record
    })
  } else if (detected === "jsonl") {
    const lines = trimmed.split(/\r?\n/).filter((line) => line.trim().length > 0)
    if (lines.length === 0) {
      throw new ParquetWorkbenchError("emptyDataset")
    }
    if (lines.length > PARQUET_WORKBENCH_LIMITS.maxConvertToParquetRows) {
      throw new ParquetWorkbenchError("convertRowLimit", String(lines.length))
    }
    rawRows = lines.map((line, idx) => {
      let parsed: unknown
      try {
        parsed = JSON.parse(line)
      } catch (cause) {
        throw new ParquetWorkbenchError(
          "invalidTextFormat",
          `Line ${idx + 1}: ${cause instanceof Error ? cause.message : "Invalid JSON"}`,
        )
      }
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new ParquetWorkbenchError("invalidTextFormat", `Line ${idx + 1} must be a JSON object`)
      }
      const record = parsed as Record<string, unknown>
      for (const key of Object.keys(record)) {
        headerSet.add(key)
      }
      return record
    })
  } else {
    const parsed = Papa.parse<Record<string, string>>(trimmed, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (header) => header.trim(),
    })
    if (parsed.errors.length > 0 && parsed.data.length === 0) {
      throw new ParquetWorkbenchError("invalidTextFormat", parsed.errors[0]?.message ?? "CSV parse error")
    }
    const fields = (parsed.meta.fields ?? []).filter((f) => f.length > 0)
    if (fields.length === 0 || parsed.data.length === 0) {
      throw new ParquetWorkbenchError("emptyDataset")
    }
    if (parsed.data.length > PARQUET_WORKBENCH_LIMITS.maxConvertToParquetRows) {
      throw new ParquetWorkbenchError("convertRowLimit", String(parsed.data.length))
    }
    for (const f of fields) headerSet.add(f)
    rawRows = parsed.data
  }

  const headers = [...headerSet]
  if (headers.length === 0) {
    throw new ParquetWorkbenchError("emptyDataset")
  }
  if (headers.length > PARQUET_WORKBENCH_LIMITS.maxConvertToParquetCols) {
    throw new ParquetWorkbenchError("convertColumnLimit", String(headers.length))
  }

  const columns = inferColumnSpecs(headers, rawRows)
  return {
    detectedFormat: detected,
    headers,
    rows: rawRows,
    columns,
  }
}

export interface WriteParquetResult {
  bytes: Uint8Array<ArrayBuffer>
  rowCount: number
  columnCount: number
  coercedNullCount: number
}

export function coerceAndWriteParquetBytes(
  rows: Record<string, unknown>[],
  columns: ParquetConvertColumnSpec[],
  kvMetadata?: KeyValue[],
): WriteParquetResult {
  if (rows.length === 0 || columns.length === 0) {
    throw new ParquetWorkbenchError("emptyDataset")
  }
  if (rows.length > PARQUET_WORKBENCH_LIMITS.maxConvertToParquetRows) {
    throw new ParquetWorkbenchError("convertRowLimit", String(rows.length))
  }
  if (columns.length > PARQUET_WORKBENCH_LIMITS.maxConvertToParquetCols) {
    throw new ParquetWorkbenchError("convertColumnLimit", String(columns.length))
  }

  let coercedNullCount = 0

  const columnData: ColumnSource[] = columns.map((spec) => {
    let hasActualNull = false
    const values: Array<string | number | bigint | boolean | null> = rows.map((row) => {
      const raw = row[spec.name]
      if (isBlankValue(raw)) {
        hasActualNull = true
        return null
      }

      switch (spec.type) {
        case "STRING": {
          if (typeof raw === "string") return raw
          if (typeof raw === "bigint" || typeof raw === "number" || typeof raw === "boolean") {
            return String(raw)
          }
          return safeJsonStringify(raw)
        }
        case "BOOLEAN": {
          if (typeof raw === "boolean") return raw
          const lower = String(raw).trim().toLowerCase()
          if (lower === "true" || lower === "1" || lower === "yes") return true
          if (lower === "false" || lower === "0" || lower === "no") return false
          coercedNullCount += 1
          hasActualNull = true
          return null
        }
        case "INT32": {
          const num = typeof raw === "bigint" ? Number(raw) : Number(String(raw).trim())
          if (Number.isInteger(num) && num >= INT32_MIN && num <= INT32_MAX) {
            return num
          }
          coercedNullCount += 1
          hasActualNull = true
          return null
        }
        case "INT64": {
          try {
            const str = typeof raw === "bigint" ? raw.toString() : String(raw).trim()
            if (/^[+-]?\d+$/.test(str)) {
              const big = BigInt(str)
              if (big >= INT64_MIN && big <= INT64_MAX) return big
            }
          } catch {
            // fall through
          }
          coercedNullCount += 1
          hasActualNull = true
          return null
        }
        case "DOUBLE": {
          const num = typeof raw === "bigint" ? Number(raw) : Number(String(raw).trim())
          if (Number.isFinite(num)) return num
          coercedNullCount += 1
          hasActualNull = true
          return null
        }
      }
    })

    const effectiveNullable = spec.nullable || hasActualNull
    const finalValues = effectiveNullable
      ? values
      : values.map((v) => {
          if (v !== null) return v
          if (spec.type === "BOOLEAN") return false
          if (spec.type === "INT32" || spec.type === "DOUBLE") return 0
          if (spec.type === "INT64") return BigInt(0)
          return ""
        })

    return {
      name: spec.name,
      data: finalValues as ColumnSource["data"],
      type: spec.type as BasicType,
      nullable: effectiveNullable,
    }
  })

  const buffer = parquetWriteBuffer({
    columnData,
    statistics: true,
    kvMetadata,
    createdBy: "ToolStation Parquet Workbench (hyparquet-writer)",
  })

  return {
    bytes: new Uint8Array(buffer),
    rowCount: rows.length,
    columnCount: columns.length,
    coercedNullCount,
  }
}

export function quoteDuckDbIdentifier(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

export function validateSqlInput(sql: string): string {
  const trimmed = sql.trim()
  if (!trimmed) {
    throw new ParquetWorkbenchError("sqlEmpty")
  }
  if (trimmed.length > PARQUET_WORKBENCH_LIMITS.maxSqlChars) {
    throw new ParquetWorkbenchError("sqlTooLong", String(trimmed.length))
  }
  return trimmed
}

export function getDuckDbSqlTemplates(
  datasetKind: DatasetFileKind,
  columns: Array<{ name: string; physicalType?: string; logicalType?: string }>,
): SqlTemplateItem[] {
  const tableRef = PARQUET_WORKBENCH_LIMITS.sqlVirtualTableName
  const parquetSource = `read_parquet('${PARQUET_WORKBENCH_LIMITS.sqlVirtualParquetName}')`
  const fromClause = datasetKind === "parquet" ? parquetSource : tableRef

  const groupCol =
    columns.find(
      (c) =>
        c.logicalType === "STRING" ||
        c.logicalType === "UTF8" ||
        c.physicalType === "BYTE_ARRAY" ||
        c.physicalType === "BOOLEAN",
    )?.name ?? columns[0]?.name

  const numericCol = columns.find(
    (c) =>
      c.physicalType === "DOUBLE" ||
      c.physicalType === "FLOAT" ||
      c.physicalType === "INT64" ||
      c.physicalType === "INT32",
  )?.name

  const groupSql = groupCol
    ? numericCol && numericCol !== groupCol
      ? `SELECT\n  ${quoteDuckDbIdentifier(groupCol)},\n  COUNT(*) AS row_count,\n  ROUND(AVG(${quoteDuckDbIdentifier(numericCol)}), 2) AS ${quoteDuckDbIdentifier(`avg_${numericCol}`)}\nFROM ${tableRef}\nGROUP BY ${quoteDuckDbIdentifier(groupCol)}\nORDER BY row_count DESC\nLIMIT 20;`
      : `SELECT\n  ${quoteDuckDbIdentifier(groupCol)},\n  COUNT(*) AS row_count\nFROM ${tableRef}\nGROUP BY ${quoteDuckDbIdentifier(groupCol)}\nORDER BY row_count DESC\nLIMIT 20;`
    : `SELECT COUNT(*) AS total_rows FROM ${tableRef};`

  const auditCols = columns.slice(0, 12)
  const nullAuditSql =
    auditCols.length > 0
      ? auditCols
          .map((col) => {
            const quoted = quoteDuckDbIdentifier(col.name)
            const escapedLiteral = col.name.replace(/'/g, "''")
            return `SELECT '${escapedLiteral}' AS column_name, COUNT(*) AS total_rows, COUNT(*) - COUNT(${quoted}) AS null_count, ROUND(100.0 * (COUNT(*) - COUNT(${quoted})) / NULLIF(COUNT(*), 0), 2) AS null_pct FROM ${tableRef}`
          })
          .join("\nUNION ALL\n") + "\nORDER BY null_pct DESC;"
      : `SUMMARIZE SELECT * FROM ${tableRef};`

  return [
    {
      id: "preview100",
      sql: `SELECT *\nFROM ${fromClause}\nLIMIT 100;`,
    },
    {
      id: "summarize",
      sql: `SUMMARIZE SELECT * FROM ${tableRef};`,
    },
    {
      id: "groupTopN",
      sql: groupSql,
    },
    {
      id: "nullAudit",
      sql: nullAuditSql,
    },
  ]
}

export function buildExportOutputFileName(
  sourceFileName: string,
  suffix: string,
  extension: string,
): string {
  const base = (sourceFileName.split(/[\\/]/).pop() ?? "dataset")
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
  const stem = base || "dataset"
  const cleanExt = extension.startsWith(".") ? extension : `.${extension}`
  return suffix ? `${stem}-${suffix}${cleanExt}` : `${stem}${cleanExt}`
}

export const SAMPLE_CSV_FOR_PARQUET = [
  "product_id,sku,category,unit_price,stock_qty,in_stock",
  "101,WIDGET-A,Hardware,29.99,140,true",
  "102,WIDGET-B,Hardware,49.50,82,true",
  "103,CABLE-USB4,Accessories,18.00,0,false",
  "104,HUB-PRO,Accessories,79.95,35,true",
  "105,DOCK-ULTRA,Peripherals,189.00,12,true",
  "106,STAND-ALU,Peripherals,,44,true",
].join("\n")
