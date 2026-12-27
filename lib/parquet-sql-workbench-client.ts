import {
  parquetMetadataAsync,
  parquetReadObjects,
  type AsyncBuffer,
  type FileMetaData,
} from "hyparquet"
import { compressors } from "hyparquet-compressors"
import type { AsyncDuckDB, AsyncDuckDBConnection } from "@duckdb/duckdb-wasm"
import {
  buildExportOutputFileName,
  buildSampleParquetBytes,
  buildXlsxBytesFromRows,
  extractKeyValueMetadata,
  extractParquetOverview,
  extractRowGroupStats,
  extractSchemaFields,
  getTopLevelColumnNames,
  PARQUET_WORKBENCH_LIMITS,
  ParquetWorkbenchError,
  serializeRowsToCsv,
  serializeRowsToJson,
  serializeRowsToJsonl,
  validateDatasetFileMagic,
  validateParquetFile,
  validateSqlInput,
  type DatasetFileKind,
  type DatasetMagicKind,
  type ParquetExportFormat,
  type ParquetFileOverview,
  type ParquetKvEntry,
  type ParquetRowGroupStat,
  type ParquetSchemaField,
} from "./parquet-sql-workbench-tools"

export interface LoadedDatasetSession {
  file: File
  datasetKind: DatasetFileKind
  magicKind: DatasetMagicKind
  overview: ParquetFileOverview
  metadata: FileMetaData | null
  topColumns: string[]
  schemaFields: ParquetSchemaField[]
  kvMetadata: ParquetKvEntry[]
  rowGroups: ParquetRowGroupStat[]
}

export interface ParquetExportArtifact {
  format: ParquetExportFormat
  file: File
  textContent: string | null
  rowCount: number
  columnCount: number
  byteSize: number
}

export interface DuckDbBundleInfo {
  variant: "eh" | "mvp"
  version: string
}

export interface DuckDbQueryResult {
  columns: Array<{ name: string; type: string }>
  rows: Record<string, unknown>[]
  rowCount: number
  truncated: boolean
  truncatedReason: "rows" | "bytes" | null
  elapsedMs: number
}

export interface DuckDbInitProgress {
  bytesLoaded: number
  bytesTotal: number
}

function readBlobAsArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") {
    return blob.arrayBuffer()
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result)
      } else {
        reject(new ParquetWorkbenchError("corruptedParquet"))
      }
    }
    reader.onerror = () => reject(reader.error ?? new ParquetWorkbenchError("corruptedParquet"))
    reader.readAsArrayBuffer(blob)
  })
}

function createBlobAsyncBuffer(blob: Blob): AsyncBuffer {
  return {
    byteLength: blob.size,
    slice(start: number, end?: number) {
      return readBlobAsArrayBuffer(blob.slice(start, end))
    },
  }
}

export async function inspectDatasetFile(file: File): Promise<LoadedDatasetSession> {
  const datasetKind = validateParquetFile(file, { allowArrow: true })
  const magicKind = await validateDatasetFileMagic(file, datasetKind)

  if (datasetKind === "arrow") {
    const overview: ParquetFileOverview = {
      fileName: file.name,
      fileSize: file.size,
      datasetKind: "arrow",
      rowCount: 0,
      rowCountText: "-",
      columnCount: 0,
      rowGroupCount: 0,
      version: 0,
      createdBy: magicKind === "arrow-file" ? "Apache Arrow IPC File" : "Apache Arrow IPC Stream",
      codecs: [],
      totalCompressedBytes: file.size,
      totalUncompressedBytes: file.size,
      compressionRatio: 1,
    }
    return {
      file,
      datasetKind: "arrow",
      magicKind,
      overview,
      metadata: null,
      topColumns: [],
      schemaFields: [],
      kvMetadata: [],
      rowGroups: [],
    }
  }

  try {
    const asyncBuffer = createBlobAsyncBuffer(file)
    const metadata = await parquetMetadataAsync(asyncBuffer)
    const overview = extractParquetOverview(metadata, file.size, file.name)
    const topColumns = getTopLevelColumnNames(metadata)
    const schemaFields = extractSchemaFields(metadata)
    const kvMetadata = extractKeyValueMetadata(metadata)
    const rowGroups = extractRowGroupStats(metadata)
    return {
      file,
      datasetKind: "parquet",
      magicKind,
      overview,
      metadata,
      topColumns,
      schemaFields,
      kvMetadata,
      rowGroups,
    }
  } catch (cause) {
    if (cause instanceof ParquetWorkbenchError) throw cause
    throw new ParquetWorkbenchError(
      "corruptedParquet",
      cause instanceof Error ? cause.message : String(cause),
    )
  }
}

export async function readParquetRowWindow(
  file: File,
  metadata: FileMetaData,
  options: {
    columns?: string[]
    rowStart: number
    rowEnd: number
  },
): Promise<Record<string, unknown>[]> {
  try {
    const asyncBuffer = createBlobAsyncBuffer(file)
    const rows = await parquetReadObjects({
      file: asyncBuffer,
      metadata,
      compressors,
      columns: options.columns && options.columns.length > 0 ? options.columns : undefined,
      rowStart: options.rowStart,
      rowEnd: options.rowEnd,
    })
    return rows as Record<string, unknown>[]
  } catch (cause) {
    if (cause instanceof ParquetWorkbenchError) throw cause
    throw new ParquetWorkbenchError(
      "corruptedParquet",
      cause instanceof Error ? cause.message : String(cause),
    )
  }
}

export function createSampleParquetFile(): File {
  const bytes = buildSampleParquetBytes()
  return new File([bytes], "sample-telemetry.parquet", {
    type: "application/vnd.apache.parquet",
  })
}

export async function exportParquetWindowToFormat(params: {
  file: File
  metadata: FileMetaData
  columns: string[]
  rowStart: number
  rowEnd: number
  format: ParquetExportFormat
  csvEscapeFormulas?: boolean
  csvIncludeBom?: boolean
}): Promise<ParquetExportArtifact> {
  const { file, metadata, columns, rowStart, rowEnd, format } = params
  if (columns.length === 0) {
    throw new ParquetWorkbenchError("emptyDataset")
  }
  const rows = await readParquetRowWindow(file, metadata, {
    columns,
    rowStart,
    rowEnd,
  })

  if (format === "xlsx") {
    const xlsxBytes = await buildXlsxBytesFromRows(columns, rows, "ParquetExport")
    const outName = buildExportOutputFileName(file.name, "export", ".xlsx")
    const outFile = new File([xlsxBytes], outName, {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    })
    return {
      format,
      file: outFile,
      textContent: null,
      rowCount: rows.length,
      columnCount: columns.length,
      byteSize: outFile.size,
    }
  }

  let textContent: string
  let mime: string
  let ext: string
  if (format === "csv") {
    textContent = serializeRowsToCsv(columns, rows, {
      escapeFormulas: params.csvEscapeFormulas ?? true,
      includeBom: params.csvIncludeBom ?? false,
    })
    mime = "text/csv;charset=utf-8"
    ext = ".csv"
  } else if (format === "jsonl") {
    textContent = serializeRowsToJsonl(columns, rows)
    mime = "application/x-ndjson;charset=utf-8"
    ext = ".jsonl"
  } else {
    textContent = serializeRowsToJson(columns, rows, true)
    mime = "application/json;charset=utf-8"
    ext = ".json"
  }

  const outName = buildExportOutputFileName(file.name, "export", ext)
  const outFile = new File([textContent], outName, { type: mime })
  return {
    format,
    file: outFile,
    textContent,
    rowCount: rows.length,
    columnCount: columns.length,
    byteSize: outFile.size,
  }
}

export function getDuckDbSingleThreadBundles(origin: string) {
  const base = `${origin.replace(/\/$/, "")}/duckdb/${PARQUET_WORKBENCH_LIMITS.duckDbVersion}`
  // Strictly single-threaded EH + MVP bundles only (no COI / SharedArrayBuffer).
  return {
    mvp: {
      mainModule: `${base}/duckdb-mvp.wasm`,
      mainWorker: `${base}/duckdb-browser-mvp.worker.js`,
    },
    eh: {
      mainModule: `${base}/duckdb-eh.wasm`,
      mainWorker: `${base}/duckdb-browser-eh.worker.js`,
    },
  }
}

function estimateRowValueBytes(val: unknown): number {
  if (val === null || val === undefined) return 4
  if (typeof val === "boolean") return 5
  if (typeof val === "number") return 12
  if (typeof val === "bigint") return val.toString().length + 2
  if (typeof val === "string") return val.length * 2
  if (val instanceof Date) return 28
  if (val instanceof Uint8Array) return val.byteLength
  if (typeof val === "object") return 64
  return 16
}

/**
 * Strictly lazy on-demand single-threaded DuckDB-WASM session.
 * Never imports `@duckdb/duckdb-wasm` or downloads WASM until `initialize()` is explicitly invoked.
 */
export class DuckDbWorkbenchSession {
  private db: AsyncDuckDB | null = null
  private conn: AsyncDuckDBConnection | null = null
  private worker: Worker | null = null
  private bundleInfo: DuckDbBundleInfo | null = null
  private mountedKey: string | null = null
  private mountedKind: DatasetFileKind | null = null
  private disposed = false
  private initPromise: Promise<DuckDbBundleInfo> | null = null

  get isReady(): boolean {
    return this.db !== null && this.conn !== null && !this.disposed
  }

  get info(): DuckDbBundleInfo | null {
    return this.bundleInfo
  }

  async initialize(onProgress?: (progress: DuckDbInitProgress) => void): Promise<DuckDbBundleInfo> {
    if (this.disposed) {
      this.disposed = false
    }
    if (this.db && this.conn && this.bundleInfo) {
      return this.bundleInfo
    }
    if (this.initPromise) {
      return this.initPromise
    }

    this.initPromise = (async () => {
      let worker: Worker | null = null
      let db: AsyncDuckDB | null = null
      try {
        const duckdb = await import("@duckdb/duckdb-wasm/dist/duckdb-browser")
        const origin = typeof window !== "undefined" ? window.location.origin : ""
        const bundles = getDuckDbSingleThreadBundles(origin)
        const selected = await duckdb.selectBundle(bundles)
        if (!selected.mainWorker || !selected.mainModule) {
          throw new ParquetWorkbenchError("sqlInitFailed", "No compatible single-thread DuckDB bundle")
        }

        const variant: "eh" | "mvp" = selected.mainModule.includes("duckdb-eh.wasm") ? "eh" : "mvp"
        worker = new Worker(selected.mainWorker)
        const logger = new duckdb.VoidLogger()
        db = new duckdb.AsyncDuckDB(logger, worker)
        await db.instantiate(selected.mainModule, null, (progress) => {
          onProgress?.({
            bytesLoaded: progress.bytesLoaded,
            bytesTotal: progress.bytesTotal,
          })
        })
        const conn = await db.connect()

        if (this.disposed) {
          await conn.close().catch(() => {})
          await db.terminate().catch(() => {})
          worker.terminate()
          throw new ParquetWorkbenchError("cancelled")
        }

        this.worker = worker
        this.db = db
        this.conn = conn
        this.bundleInfo = {
          variant,
          version: PARQUET_WORKBENCH_LIMITS.duckDbVersion,
        }
        return this.bundleInfo
      } catch (cause) {
        if (db) {
          await db.terminate().catch(() => {})
        }
        if (worker) {
          worker.terminate()
        }
        if (cause instanceof ParquetWorkbenchError) throw cause
        throw new ParquetWorkbenchError(
          "sqlInitFailed",
          cause instanceof Error ? cause.message : String(cause),
        )
      } finally {
        this.initPromise = null
      }
    })()

    return this.initPromise
  }

  async mountDataset(file: File, kind: DatasetFileKind): Promise<{ columns: Array<{ name: string; type: string }> }> {
    if (!this.db || !this.conn) {
      await this.initialize()
    }
    const db = this.db
    const conn = this.conn
    if (!db || !conn) {
      throw new ParquetWorkbenchError("sqlInitFailed")
    }

    const key = `${kind}:${file.name}:${file.size}:${file.lastModified}`
    if (this.mountedKey === key && this.mountedKind === kind) {
      return this.describeMountedDataset()
    }

    const virtualName = PARQUET_WORKBENCH_LIMITS.sqlVirtualParquetName
    const tableName = PARQUET_WORKBENCH_LIMITS.sqlVirtualTableName

    await conn.query(`DROP VIEW IF EXISTS ${tableName};`).catch(() => {})
    await conn.query(`DROP TABLE IF EXISTS ${tableName};`).catch(() => {})
    await db.dropFile(virtualName).catch(() => {})

    if (kind === "parquet") {
      const duckdb = await import("@duckdb/duckdb-wasm/dist/duckdb-browser")
      try {
        await db.registerFileHandle(
          virtualName,
          file,
          duckdb.DuckDBDataProtocol.BROWSER_FILEREADER,
          true,
        )
      } catch {
        const bytes = new Uint8Array(await readBlobAsArrayBuffer(file))
        await db.registerFileBuffer(virtualName, bytes)
      }
      await conn.query(
        `CREATE OR REPLACE VIEW ${tableName} AS SELECT * FROM read_parquet('${virtualName}');`,
      )
    } else {
      const arrow = await import("apache-arrow")
      const bytes = new Uint8Array(await readBlobAsArrayBuffer(file))
      const arrowTable = arrow.tableFromIPC(bytes)
      await conn.insertArrowTable(arrowTable, { name: tableName, create: true })
    }

    this.mountedKey = key
    this.mountedKind = kind
    return this.describeMountedDataset()
  }

  async describeMountedDataset(): Promise<{ columns: Array<{ name: string; type: string }> }> {
    if (!this.conn) return { columns: [] }
    const tableName = PARQUET_WORKBENCH_LIMITS.sqlVirtualTableName
    try {
      const result = await this.conn.query(`DESCRIBE SELECT * FROM ${tableName};`)
      const columns: Array<{ name: string; type: string }> = []
      for (let i = 0; i < result.numRows; i += 1) {
        const row = result.get(i) as Record<string, unknown> | null
        if (!row) continue
        columns.push({
          name: String(row.column_name ?? ""),
          type: String(row.column_type ?? ""),
        })
      }
      return { columns }
    } catch {
      return { columns: [] }
    }
  }

  async executeQuery(
    sql: string,
    options: {
      maxRows?: number
      timeoutMs?: number
    } = {},
  ): Promise<DuckDbQueryResult> {
    const validatedSql = validateSqlInput(sql)
    if (!this.conn) {
      throw new ParquetWorkbenchError("sqlInitFailed")
    }

    const maxRows = Math.min(
      Math.max(1, options.maxRows ?? PARQUET_WORKBENCH_LIMITS.defaultSqlResultRows),
      PARQUET_WORKBENCH_LIMITS.maxSqlResultRows,
    )
    const timeoutMs = options.timeoutMs ?? PARQUET_WORKBENCH_LIMITS.sqlQueryTimeoutMs
    const startedAt = performance.now()

    let timer: ReturnType<typeof setTimeout> | null = null
    let timedOut = false
    const conn = this.conn

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true
        void conn.cancelSent().catch(() => {})
        reject(new ParquetWorkbenchError("timeout"))
      }, timeoutMs)
    })
    // Prevent unhandled rejection if timeout settles while no race is actively awaiting it
    timeoutPromise.catch(() => {})

    try {
      const streamPromise = conn.send(validatedSql, true)
      streamPromise.catch(() => {})

      const reader = await Promise.race([streamPromise, timeoutPromise])
      const columns: Array<{ name: string; type: string }> = reader.schema.fields.map((field) => ({
        name: field.name,
        type: String(field.type),
      }))
      const rows: Record<string, unknown>[] = []
      let truncated = false
      let truncatedReason: "rows" | "bytes" | null = null
      let estimatedBytes = 0

      const iterator = reader[Symbol.asyncIterator]()
      while (true) {
        if (timedOut) {
          throw new ParquetWorkbenchError("timeout")
        }
        const nextPromise = iterator.next()
        nextPromise.catch(() => {})
        const step = await Promise.race([nextPromise, timeoutPromise])
        if (step.done) break

        const batch = step.value
        const batchLen = batch.numRows
        for (let r = 0; r < batchLen; r += 1) {
          if (rows.length >= maxRows) {
            truncated = true
            truncatedReason = "rows"
            break
          }
          const rowObj: Record<string, unknown> = {}
          for (let c = 0; c < columns.length; c += 1) {
            const colName = columns[c]!.name
            const child = batch.getChildAt(c)
            const val = child ? child.get(r) : null
            rowObj[colName] = val
            estimatedBytes += estimateRowValueBytes(val)
          }
          if (estimatedBytes > PARQUET_WORKBENCH_LIMITS.maxSqlResultBytes) {
            truncated = true
            truncatedReason = "bytes"
            break
          }
          rows.push(rowObj)
        }
        if (truncated) {
          await conn.cancelSent().catch(() => {})
          break
        }
      }

      const elapsedMs = Math.max(0, Math.round(performance.now() - startedAt))
      return {
        columns,
        rows,
        rowCount: rows.length,
        truncated,
        truncatedReason,
        elapsedMs,
      }
    } catch (cause) {
      if (cause instanceof ParquetWorkbenchError) throw cause
      if (timedOut) throw new ParquetWorkbenchError("timeout")
      throw new ParquetWorkbenchError(
        "sqlQueryFailed",
        cause instanceof Error ? cause.message : String(cause),
      )
    } finally {
      if (timer !== null) {
        clearTimeout(timer)
      }
    }
  }

  async cancelQuery(): Promise<void> {
    if (!this.conn) return
    await this.conn.cancelSent().catch(() => {})
  }

  async unmountDataset(): Promise<void> {
    this.mountedKey = null
    this.mountedKind = null
    if (!this.db || !this.conn) return
    const virtualName = PARQUET_WORKBENCH_LIMITS.sqlVirtualParquetName
    const tableName = PARQUET_WORKBENCH_LIMITS.sqlVirtualTableName
    await this.conn.query(`DROP VIEW IF EXISTS ${tableName};`).catch(() => {})
    await this.conn.query(`DROP TABLE IF EXISTS ${tableName};`).catch(() => {})
    await this.db.dropFile(virtualName).catch(() => {})
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.mountedKey = null
    this.mountedKind = null
    this.bundleInfo = null
    const conn = this.conn
    const db = this.db
    const worker = this.worker
    this.conn = null
    this.db = null
    this.worker = null
    if (conn) {
      await conn.close().catch(() => {})
    }
    if (db) {
      await db.dropFiles().catch(() => {})
      await db.terminate().catch(() => {})
    }
    if (worker) {
      worker.terminate()
    }
  }
}
