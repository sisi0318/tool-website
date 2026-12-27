import {
  parquetMetadataAsync,
  parquetReadObjects,
  type AsyncBuffer,
  type FileMetaData,
} from "hyparquet"
import { compressors } from "hyparquet-compressors"
import {
  buildExportOutputFileName,
  buildSampleParquetBytes,
  buildXlsxBytesFromRows,
  extractKeyValueMetadata,
  extractParquetOverview,
  extractRowGroupStats,
  extractSchemaFields,
  getTopLevelColumnNames,
  ParquetWorkbenchError,
  serializeRowsToCsv,
  serializeRowsToJson,
  serializeRowsToJsonl,
  validateDatasetFileMagic,
  validateParquetFile,
  type ParquetExportFormat,
  type ParquetFileOverview,
  type ParquetKvEntry,
  type ParquetRowGroupStat,
  type ParquetSchemaField,
} from "./parquet-sql-workbench-tools"

export interface LoadedDatasetSession {
  file: File
  overview: ParquetFileOverview
  metadata: FileMetaData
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
  validateParquetFile(file)
  await validateDatasetFileMagic(file)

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
