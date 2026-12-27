import {
  buildXlsxBytes,
  decodeTableTextBytes,
  exportTableText,
  looksLikeHtmlTableInput,
  parseTableInput,
  readWorkbookTables,
  TABLE_CONVERTER_LIMITS,
  TABLE_CONVERTER_WORKER_ERROR_PREFIX,
  TableConverterError,
  type ParsedTableResult,
  type ParsedWorkbookSheet,
  type TableConverterErrorCode,
  type TableExportFormat,
  type TableExportOptions,
  type TableGridData,
  type TableInputFormat,
} from "./table-converter-tools"
import { runWorkerTask } from "./worker-task"

export type TableConverterWorkerRequest =
  | { type: "parse-text"; text: string; format: TableInputFormat }
  | { type: "parse-file"; bytes: Uint8Array; name: string; format: TableInputFormat }
  | {
      type: "export-text"
      grid: TableGridData
      format: Exclude<TableExportFormat, "xlsx">
      options: TableExportOptions
    }
  | {
      type: "export-xlsx"
      grid: TableGridData
      sheetName?: string
      inferTypes?: boolean
    }

export type TableConverterWorkerResponse =
  | {
      type: "parse-text"
      parsed: ParsedTableResult
      text?: string
      elapsedMs: number
    }
  | {
      type: "parse-workbook"
      sheets: ParsedWorkbookSheet[]
      elapsedMs: number
    }
  | {
      type: "export-text"
      output: string
      elapsedMs: number
    }
  | {
      type: "export-xlsx"
      bytes: Uint8Array<ArrayBuffer>
      elapsedMs: number
    }

export interface TableConverterTaskContext {
  signal?: AbortSignal
  onProgress?: (progress: number) => void
}

export type TableConverterWorkerFactory = () => Worker

const defaultWorkerFactory: TableConverterWorkerFactory = () =>
  new Worker(new URL("../workers/table-converter.worker.ts", import.meta.url), {
    type: "module",
  })

function isAbortLikeError(cause: unknown): boolean {
  if (!cause) return false
  if (cause instanceof TableConverterError && cause.code === "cancelled") return true
  if (cause instanceof DOMException && cause.name === "AbortError") return true
  if (cause instanceof Error && cause.name === "AbortError") return true
  return false
}

export function normalizeTableConverterError(
  cause: unknown,
  fallbackCode: TableConverterErrorCode = "invalidFormat",
): TableConverterError {
  if (cause instanceof TableConverterError) return cause
  if (isAbortLikeError(cause)) return new TableConverterError("cancelled")
  if (cause instanceof Error && cause.message.startsWith(TABLE_CONVERTER_WORKER_ERROR_PREFIX)) {
    try {
      const parsed = JSON.parse(
        cause.message.slice(TABLE_CONVERTER_WORKER_ERROR_PREFIX.length),
      ) as { code?: TableConverterErrorCode; detail?: string }
      if (parsed.code) {
        return new TableConverterError(parsed.code, parsed.detail ?? "")
      }
    } catch {
      // Fall through
    }
  }
  return new TableConverterError(fallbackCode, cause instanceof Error ? cause.message : "")
}

export function isSpreadsheetFileName(name: string): boolean {
  const ext = name.split(".").pop()?.toLowerCase() ?? ""
  return ["xlsx", "xls", "xlsm", "xlsb", "ods"].includes(ext)
}

export function inferFormatFromFileName(
  name: string,
  requested: TableInputFormat,
): TableInputFormat {
  if (requested !== "auto") return requested
  const ext = name.split(".").pop()?.toLowerCase() ?? ""
  if (ext === "tsv" || ext === "tab") return "tsv"
  if (ext === "csv") return "csv"
  if (ext === "md" || ext === "markdown") return "markdown"
  if (ext === "json") return "json"
  if (ext === "jsonl" || ext === "ndjson") return "jsonl"
  if (ext === "html" || ext === "htm") return "html"
  return "auto"
}

function hasOle2SpreadsheetHeader(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  )
}

export async function executeTableConverterRequestDirect(
  request: TableConverterWorkerRequest,
  onProgress?: (pct: number) => void,
): Promise<TableConverterWorkerResponse> {
  const startedAt = Date.now()

  if (request.type === "parse-text") {
    onProgress?.(40)
    const parsed = parseTableInput(request.text, request.format)
    onProgress?.(100)
    return {
      type: "parse-text",
      parsed,
      elapsedMs: Date.now() - startedAt,
    }
  }

  if (request.type === "parse-file") {
    onProgress?.(20)
    if (isSpreadsheetFileName(request.name) || hasOle2SpreadsheetHeader(request.bytes)) {
      const XLSX = await import("xlsx")
      onProgress?.(55)
      const buffer = request.bytes.buffer.slice(
        request.bytes.byteOffset,
        request.bytes.byteOffset + request.bytes.byteLength,
      ) as ArrayBuffer
      const sheets = readWorkbookTables(XLSX, buffer)
      onProgress?.(100)
      return {
        type: "parse-workbook",
        sheets,
        elapsedMs: Date.now() - startedAt,
      }
    }

    const text = decodeTableTextBytes(request.bytes)
    onProgress?.(60)
    const format = inferFormatFromFileName(request.name, request.format)
    const parsed = parseTableInput(text, format)
    onProgress?.(100)
    return {
      type: "parse-text",
      parsed,
      text,
      elapsedMs: Date.now() - startedAt,
    }
  }

  if (request.type === "export-text") {
    onProgress?.(50)
    const output = exportTableText(request.grid, request.format, request.options)
    onProgress?.(100)
    return {
      type: "export-text",
      output,
      elapsedMs: Date.now() - startedAt,
    }
  }

  onProgress?.(40)
  const XLSX = await import("xlsx")
  const bytes = buildXlsxBytes(XLSX, request.grid, {
    sheetName: request.sheetName,
    inferTypes: request.inferTypes,
  })
  onProgress?.(100)
  return {
    type: "export-xlsx",
    bytes,
    elapsedMs: Date.now() - startedAt,
  }
}

async function runTableConverterTask(
  request: TableConverterWorkerRequest,
  context: TableConverterTaskContext = {},
  transfer: Transferable[] = [],
  factory: TableConverterWorkerFactory = defaultWorkerFactory,
): Promise<TableConverterWorkerResponse> {
  if (context.signal?.aborted) {
    throw new TableConverterError("cancelled")
  }

  if (typeof Worker !== "function") {
    const result = await executeTableConverterRequestDirect(request, context.onProgress)
    if (context.signal?.aborted) throw new TableConverterError("cancelled")
    return result
  }

  let worker: Worker
  try {
    worker = factory()
  } catch {
    const result = await executeTableConverterRequestDirect(request, context.onProgress)
    if (context.signal?.aborted) throw new TableConverterError("cancelled")
    return result
  }

  const timeoutController = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    timeoutController.abort()
  }, TABLE_CONVERTER_LIMITS.workerTimeoutMs)

  const onCallerAbort = () => timeoutController.abort()
  context.signal?.addEventListener("abort", onCallerAbort, { once: true })

  try {
    return await runWorkerTask<TableConverterWorkerResponse>(worker, request, {
      signal: timeoutController.signal,
      onProgress: context.onProgress,
      transfer,
    })
  } catch (cause) {
    if (context.signal?.aborted) {
      throw new TableConverterError("cancelled")
    }
    if (timedOut) {
      throw new TableConverterError("timeout")
    }
    throw normalizeTableConverterError(cause, "workerFailed")
  } finally {
    clearTimeout(timer)
    context.signal?.removeEventListener("abort", onCallerAbort)
  }
}

async function readBlobArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") {
    return blob.arrayBuffer()
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result)
      } else {
        reject(new TableConverterError("invalidFormat"))
      }
    }
    reader.onerror = () => reject(reader.error ?? new TableConverterError("invalidFormat"))
    reader.readAsArrayBuffer(blob)
  })
}

function decodeHeadPreview(bytes: Uint8Array): string {
  const slice = bytes.subarray(0, Math.min(bytes.length, 8192))
  if (slice.length >= 2 && slice[0] === 0xff && slice[1] === 0xfe) {
    return new TextDecoder("utf-16le", { fatal: false }).decode(slice.subarray(2))
  }
  if (slice.length >= 2 && slice[0] === 0xfe && slice[1] === 0xff) {
    const evenLen = slice.length - 2 - ((slice.length - 2) % 2)
    const swapped = new Uint8Array(evenLen)
    for (let i = 0; i < evenLen; i += 2) {
      swapped[i] = slice[i + 3]
      swapped[i + 1] = slice[i + 2]
    }
    return new TextDecoder("utf-16le", { fatal: false }).decode(swapped)
  }
  const start =
    slice.length >= 3 && slice[0] === 0xef && slice[1] === 0xbb && slice[2] === 0xbf ? 3 : 0
  return new TextDecoder("utf-8", { fatal: false }).decode(slice.subarray(start))
}

function peekLooksLikeHtmlBytes(bytes: Uint8Array): boolean {
  const head = decodeHeadPreview(bytes)
    .replace(
      /^(?:(?:Version|StartHTML|EndHTML|StartFragment|EndFragment|StartSelection|EndSelection|SourceURL):[^\r\n]*\r?\n)+/i,
      "",
    )
    .replace(/^(?:\s*<!--[\s\S]*?-->\s*)+/, "")
    .trim()
  if (!head) return false
  if (looksLikeHtmlTableInput(head)) return true
  return /^<(?:!doctype\s+html|html|head|body|meta|style|table|thead|tbody|tr|google-sheets-html-origin|figure|b\b[^>]*docs-internal-guid)\b/i.test(
    head,
  )
}

export async function parseTableTextInWorker(
  text: string,
  format: TableInputFormat = "auto",
  context: TableConverterTaskContext = {},
  factory: TableConverterWorkerFactory = defaultWorkerFactory,
): Promise<{ parsed: ParsedTableResult; elapsedMs: number }> {
  // Web Workers have no DOMParser; parse HTML on main thread when DOMParser is available
  if (
    typeof DOMParser !== "undefined" &&
    (format === "html" || (format === "auto" && looksLikeHtmlTableInput(text)))
  ) {
    if (context.signal?.aborted) throw new TableConverterError("cancelled")
    const response = await executeTableConverterRequestDirect(
      { type: "parse-text", text, format },
      context.onProgress,
    )
    if (context.signal?.aborted) throw new TableConverterError("cancelled")
    if (response.type !== "parse-text") {
      throw new TableConverterError("workerFailed")
    }
    return { parsed: response.parsed, elapsedMs: response.elapsedMs }
  }

  const response = await runTableConverterTask(
    { type: "parse-text", text, format },
    context,
    [],
    factory,
  )
  if (response.type !== "parse-text") {
    throw new TableConverterError("workerFailed")
  }
  return { parsed: response.parsed, elapsedMs: response.elapsedMs }
}

export type ParseTableFileOutcome =
  | {
      kind: "table"
      parsed: ParsedTableResult
      text: string
      elapsedMs: number
    }
  | {
      kind: "workbook"
      sheets: ParsedWorkbookSheet[]
      elapsedMs: number
    }

export async function parseTableFileInWorker(
  file: File,
  format: TableInputFormat = "auto",
  context: TableConverterTaskContext = {},
  factory: TableConverterWorkerFactory = defaultWorkerFactory,
): Promise<ParseTableFileOutcome> {
  if (context.signal?.aborted) throw new TableConverterError("cancelled")
  if (!file || file.size === 0) {
    throw new TableConverterError("emptyFile", file?.name ?? "")
  }
  if (file.size > TABLE_CONVERTER_LIMITS.maxInputBytes) {
    throw new TableConverterError("inputTooLarge", file.name)
  }

  const buffer = await readBlobArrayBuffer(file)
  if (context.signal?.aborted) throw new TableConverterError("cancelled")
  const bytes = new Uint8Array(buffer)

  const inferredFormat = inferFormatFromFileName(file.name, format)
  const shouldUseDomParser =
    typeof DOMParser !== "undefined" &&
    !isSpreadsheetFileName(file.name) &&
    !hasOle2SpreadsheetHeader(bytes) &&
    (inferredFormat === "html" || (inferredFormat === "auto" && peekLooksLikeHtmlBytes(bytes)))

  const response = shouldUseDomParser
    ? await executeTableConverterRequestDirect(
        { type: "parse-file", bytes, name: file.name, format },
        context.onProgress,
      )
    : await runTableConverterTask(
        { type: "parse-file", bytes, name: file.name, format },
        context,
        [bytes.buffer],
        factory,
      )

  if (context.signal?.aborted) throw new TableConverterError("cancelled")

  if (response.type === "parse-workbook") {
    return {
      kind: "workbook",
      sheets: response.sheets,
      elapsedMs: response.elapsedMs,
    }
  }
  if (response.type === "parse-text") {
    return {
      kind: "table",
      parsed: response.parsed,
      text: response.text ?? "",
      elapsedMs: response.elapsedMs,
    }
  }
  throw new TableConverterError("workerFailed")
}

export async function exportTableTextInWorker(
  grid: TableGridData,
  format: Exclude<TableExportFormat, "xlsx">,
  options: TableExportOptions = {},
  context: TableConverterTaskContext = {},
  factory: TableConverterWorkerFactory = defaultWorkerFactory,
): Promise<{ output: string; elapsedMs: number }> {
  const response = await runTableConverterTask(
    { type: "export-text", grid, format, options },
    context,
    [],
    factory,
  )
  if (response.type !== "export-text") {
    throw new TableConverterError("workerFailed")
  }
  return { output: response.output, elapsedMs: response.elapsedMs }
}

export interface ExportXlsxResult {
  file: File
  byteLength: number
  elapsedMs: number
}

export async function exportTableXlsxInWorker(
  grid: TableGridData,
  options: { fileName?: string; sheetName?: string; inferTypes?: boolean } = {},
  context: TableConverterTaskContext = {},
  factory: TableConverterWorkerFactory = defaultWorkerFactory,
): Promise<ExportXlsxResult> {
  const response = await runTableConverterTask(
    {
      type: "export-xlsx",
      grid,
      sheetName: options.sheetName,
      inferTypes: options.inferTypes,
    },
    context,
    [],
    factory,
  )
  if (response.type !== "export-xlsx") {
    throw new TableConverterError("workerFailed")
  }
  const stem = (options.fileName ?? "table")
    .replace(/\.[^.]*$/, "")
    .replace(/[\\/\u0000-\u001f]/g, "_")
    .trim()
    .slice(0, 80) || "table"
  const file = new File([response.bytes], `${stem}.xlsx`, {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  return {
    file,
    byteLength: response.bytes.byteLength,
    elapsedMs: response.elapsedMs,
  }
}
