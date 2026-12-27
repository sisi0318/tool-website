import type {
  ImportedTableRecord,
  SandboxWorkerPayload,
  SandboxWorkerRequest,
  SandboxWorkerResponse,
  SandboxWorkerResponseValue,
  SheetImportSelection,
  SqlSandboxWorkerHost,
} from "./sql-data-sandbox-host"
import {
  SQL_SANDBOX_LIMITS,
  SqlSandboxError,
  type ParsedTablePayload,
  type SandboxQueryResult,
  type SandboxSchemaSnapshot,
  type SandboxTextFormat,
  type WorkbookSheetPreview,
} from "./sql-data-sandbox-tools"

export type {
  ImportedTableRecord,
  SheetImportSelection,
  SandboxWorkerRequest,
  SandboxWorkerResponse,
}

export type SandboxWorkerState = "idle" | "ready" | "terminated"
export type SandboxTerminatedReason = "cancelled" | "timeout" | "error" | null

export type SandboxWorkerFactory = () => Worker

export interface SqlSandboxClientOptions {
  workerFactory?: SandboxWorkerFactory
  queryTimeoutMs?: number
  importTimeoutMs?: number
}

interface PendingJob {
  resolve: (value: SandboxWorkerResponseValue) => void
  reject: (error: Error) => void
  cleanup: () => void
}

type ReplayableSourceStep =
  | {
      id: string
      kind: "sample"
      byteSize: number
      dropped: Set<string>
      renamed: Record<string, string>
    }
  | {
      id: string
      kind: "file"
      file: File
      byteSize: number
      isSpreadsheet: boolean
      selections: SheetImportSelection[]
    }
  | {
      id: string
      kind: "text"
      text: string
      byteSize: number
      tableName: string
      sourceName: string
      format: SandboxTextFormat
      hasHeader: boolean
    }
  | {
      id: string
      kind: "payload"
      byteSize: number
      tables: ParsedTablePayload[]
    }

export type FileImportOutcome =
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

async function readBlobArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") {
    return blob.arrayBuffer()
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) resolve(reader.result)
      else reject(new SqlSandboxError("loadFailed"))
    }
    reader.onerror = () => reject(reader.error ?? new SqlSandboxError("loadFailed"))
    reader.readAsArrayBuffer(blob)
  })
}

const defaultWorkerFactory: SandboxWorkerFactory = () =>
  new Worker(new URL("../workers/sql-data-sandbox.worker.ts", import.meta.url), {
    type: "module",
  })

export class SqlSandboxClient {
  private worker: Worker | null = null
  private directHost: SqlSandboxWorkerHost | null = null
  private pending = new Map<number, PendingJob>()
  private nextId = 0
  private generation = 0
  private disposed = false
  private rebuilding: Promise<SandboxSchemaSnapshot> | null = null

  private state: SandboxWorkerState = "idle"
  private reason: SandboxTerminatedReason = null
  private sourceSteps: ReplayableSourceStep[] = []
  private pendingWorkbooks = new Map<string, File>()

  private readonly workerFactory: SandboxWorkerFactory | null
  private readonly queryTimeoutMs: number
  private readonly importTimeoutMs: number

  constructor(options: SqlSandboxClientOptions = {}) {
    if (options.workerFactory) {
      this.workerFactory = options.workerFactory
    } else if (typeof Worker === "function") {
      this.workerFactory = defaultWorkerFactory
    } else {
      this.workerFactory = null
    }
    this.queryTimeoutMs = options.queryTimeoutMs ?? SQL_SANDBOX_LIMITS.queryTimeoutMs
    this.importTimeoutMs = options.importTimeoutMs ?? SQL_SANDBOX_LIMITS.importTimeoutMs
  }

  get workerState(): SandboxWorkerState {
    return this.state
  }

  get terminatedReason(): SandboxTerminatedReason {
    return this.reason
  }

  get totalInputBytes(): number {
    return this.sourceSteps.reduce((sum, step) => sum + step.byteSize, 0)
  }

  get trackedSourceCount(): number {
    return this.sourceSteps.length
  }

  private terminateActiveHost(
    reason: Exclude<SandboxTerminatedReason, null>,
    error: SqlSandboxError,
    nextState: SandboxWorkerState = "terminated",
  ): void {
    this.generation += 1
    this.rebuilding = null
    this.state = nextState
    this.reason = nextState === "terminated" ? reason : null

    const w = this.worker
    this.worker = null
    if (w) {
      w.onmessage = null
      w.onerror = null
      w.terminate()
    }

    const host = this.directHost
    this.directHost = null
    host?.close()

    for (const job of this.pending.values()) {
      job.cleanup()
      job.reject(error)
    }
    this.pending.clear()
  }

  cancel(): void {
    if (this.disposed) return
    const hadActive = this.pending.size > 0 || this.rebuilding !== null
    if (!hadActive && this.state !== "ready") return
    this.terminateActiveHost("cancelled", new SqlSandboxError("cancelled"), "terminated")
  }

  close(): void {
    this.disposed = true
    this.sourceSteps = []
    this.pendingWorkbooks.clear()
    this.terminateActiveHost("error", new SqlSandboxError("closed"), "idle")
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker
    if (!this.workerFactory) {
      throw new SqlSandboxError("loadFailed", "Web Worker unavailable")
    }
    const worker = this.workerFactory()
    worker.onmessage = (event: MessageEvent<SandboxWorkerResponse>) => {
      if (this.worker !== worker) return
      const response = event.data
      const job = this.pending.get(response.id)
      if (!job) return
      this.pending.delete(response.id)
      job.cleanup()
      if (response.ok) {
        job.resolve(response.value)
      } else {
        const err = new SqlSandboxError(response.error.code, response.error.detail)
        if (err.code === "timeout") {
          this.terminateActiveHost("timeout", err, "terminated")
        }
        job.reject(err)
      }
    }
    worker.onerror = (event) => {
      if (this.worker !== worker) return
      event.preventDefault?.()
      this.terminateActiveHost(
        "error",
        new SqlSandboxError("loadFailed", event.message || "Worker error"),
        "terminated",
      )
    }
    this.worker = worker
    return worker
  }

  private async ensureDirectHost(): Promise<SqlSandboxWorkerHost> {
    if (this.directHost) return this.directHost
    const { SqlSandboxWorkerHost } = await import("./sql-data-sandbox-host")
    if (this.disposed) throw new SqlSandboxError("closed")
    if (!this.directHost) {
      this.directHost = new SqlSandboxWorkerHost()
    }
    return this.directHost
  }

  private sendRaw(
    payload: SandboxWorkerPayload,
    options: {
      signal?: AbortSignal
      transfer?: Transferable[]
      timeoutMs?: number
      allowWhileTerminated?: boolean
    } = {},
  ): Promise<SandboxWorkerResponseValue> {
    if (this.disposed) return Promise.reject(new SqlSandboxError("closed"))
    if (options.signal?.aborted) return Promise.reject(new SqlSandboxError("cancelled"))

    const timeoutMs =
      options.timeoutMs ??
      (payload.type === "execute-sql" ? this.queryTimeoutMs : this.importTimeoutMs)

    if (!this.workerFactory) {
      return this.sendDirect(payload, options.signal, timeoutMs)
    }

    let worker: Worker
    try {
      worker = this.ensureWorker()
    } catch (cause) {
      return Promise.reject(
        cause instanceof SqlSandboxError
          ? cause
          : new SqlSandboxError("loadFailed", cause instanceof Error ? cause.message : ""),
      )
    }

    const id = ++this.nextId
    return new Promise<SandboxWorkerResponseValue>((resolve, reject) => {
      const onAbort = () => {
        this.terminateActiveHost("cancelled", new SqlSandboxError("cancelled"), "terminated")
      }
      const timer = setTimeout(() => {
        this.terminateActiveHost("timeout", new SqlSandboxError("timeout"), "terminated")
      }, timeoutMs)
      const cleanup = () => {
        clearTimeout(timer)
        options.signal?.removeEventListener("abort", onAbort)
      }
      this.pending.set(id, { resolve, reject, cleanup })
      options.signal?.addEventListener("abort", onAbort, { once: true })
      try {
        worker.postMessage({ id, ...payload } satisfies SandboxWorkerRequest, options.transfer ?? [])
      } catch (cause) {
        this.pending.delete(id)
        cleanup()
        this.terminateActiveHost(
          "error",
          new SqlSandboxError("loadFailed", cause instanceof Error ? cause.message : ""),
          "terminated",
        )
        reject(new SqlSandboxError("loadFailed", cause instanceof Error ? cause.message : ""))
      }
    })
  }

  private async sendDirect(
    payload: SandboxWorkerPayload,
    signal?: AbortSignal,
    timeoutMs = this.importTimeoutMs,
  ): Promise<SandboxWorkerResponseValue> {
    const gen = this.generation
    const host = await this.ensureDirectHost()
    if (gen !== this.generation || signal?.aborted) {
      throw new SqlSandboxError("cancelled")
    }

    return new Promise<SandboxWorkerResponseValue>((resolve, reject) => {
      let settled = false
      const onAbort = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.terminateActiveHost("cancelled", new SqlSandboxError("cancelled"), "terminated")
        reject(new SqlSandboxError("cancelled"))
      }
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        signal?.removeEventListener("abort", onAbort)
        this.terminateActiveHost("timeout", new SqlSandboxError("timeout"), "terminated")
        reject(new SqlSandboxError("timeout"))
      }, timeoutMs)

      signal?.addEventListener("abort", onAbort, { once: true })

      void host
        .handle(payload)
        .then(({ value }) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          signal?.removeEventListener("abort", onAbort)
          if (gen !== this.generation || signal?.aborted) {
            reject(new SqlSandboxError("cancelled"))
            return
          }
          resolve(value)
        })
        .catch((cause) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          signal?.removeEventListener("abort", onAbort)
          if (gen !== this.generation || signal?.aborted) {
            reject(new SqlSandboxError("cancelled"))
            return
          }
          const err =
            cause instanceof SqlSandboxError
              ? cause
              : new SqlSandboxError("loadFailed", cause instanceof Error ? cause.message : "")
          if (err.code === "timeout") {
            this.terminateActiveHost("timeout", err, "terminated")
          }
          reject(err)
        })
    })
  }

  private async ensureReady(signal?: AbortSignal): Promise<void> {
    if (this.disposed) throw new SqlSandboxError("closed")
    if (signal?.aborted) throw new SqlSandboxError("cancelled")
    if (this.state === "ready" && (this.worker || this.directHost)) return
    await this.rebuild(signal)
  }

  /**
   * Spawns a fresh SQLite Worker and replays all currently active imported source tables
   * (preserving table renames and drops) so timeout/cancel recovery never stalls the UI.
   */
  async rebuild(signal?: AbortSignal): Promise<SandboxSchemaSnapshot> {
    if (this.disposed) throw new SqlSandboxError("closed")
    if (signal?.aborted) throw new SqlSandboxError("cancelled")
    if (this.rebuilding) return this.rebuilding

    const gen = this.generation
    const task = (async () => {
      // Ensure any old instance is cleanly closed
      if (this.worker || this.directHost) {
        this.terminateActiveHost("cancelled", new SqlSandboxError("cancelled"), "idle")
      }
      const activeGen = this.generation

      const initRes = await this.sendRaw({ type: "init" }, { signal })
      if (activeGen !== this.generation || signal?.aborted) {
        throw new SqlSandboxError("cancelled")
      }
      let latestSchema =
        initRes.kind === "schema"
          ? initRes.schema
          : ({ version: "", objects: [], totalTables: 0, totalRows: 0, truncated: false } satisfies SandboxSchemaSnapshot)

      for (const step of this.sourceSteps) {
        if (activeGen !== this.generation || signal?.aborted) {
          throw new SqlSandboxError("cancelled")
        }

        if (step.kind === "sample") {
          const res = await this.sendRaw({ type: "load-sample" }, { signal })
          if (res.kind === "ingested") latestSchema = res.schema
          for (const droppedName of step.dropped) {
            const dropped = await this.sendRaw(
              { type: "drop-table", tableName: droppedName },
              { signal },
            )
            if (dropped.kind === "schema") latestSchema = dropped.schema
          }
          for (const [oldName, newName] of Object.entries(step.renamed)) {
            if (step.dropped.has(oldName) || oldName === newName) continue
            const renamed = await this.sendRaw(
              { type: "rename-table", oldName, newName },
              { signal },
            )
            if (renamed.kind === "renamed") latestSchema = renamed.schema
          }
        } else if (step.kind === "file") {
          const buffer = await readBlobArrayBuffer(step.file)
          if (activeGen !== this.generation || signal?.aborted) {
            throw new SqlSandboxError("cancelled")
          }
          const bytes = new Uint8Array(buffer)
          const res = await this.sendRaw(
            {
              type: "parse-and-ingest-file",
              bytes,
              fileName: step.file.name,
              ...(step.isSpreadsheet
                ? { sheetSelections: step.selections }
                : { tableNameOverride: step.selections[0]?.tableName }),
            },
            { signal, transfer: [bytes.buffer] },
          )
          if (res.kind === "ingested") latestSchema = res.schema
        } else if (step.kind === "text") {
          const res = await this.sendRaw(
            {
              type: "parse-and-ingest-text",
              text: step.text,
              tableNameHint: step.tableName,
              sourceName: step.sourceName,
              format: step.format,
              hasHeader: step.hasHeader,
            },
            { signal },
          )
          if (res.kind === "ingested") latestSchema = res.schema
        } else if (step.kind === "payload") {
          const res = await this.sendRaw({ type: "ingest-tables", tables: step.tables }, { signal })
          if (res.kind === "ingested") latestSchema = res.schema
        }
      }

      if (gen === this.generation || activeGen === this.generation) {
        this.state = "ready"
        this.reason = null
      }
      return latestSchema
    })().finally(() => {
      if (this.rebuilding === task) this.rebuilding = null
    })

    this.rebuilding = task
    return task
  }

  async loadSample(signal?: AbortSignal): Promise<{ schema: SandboxSchemaSnapshot; imported: ImportedTableRecord[] }> {
    if (this.disposed) throw new SqlSandboxError("closed")
    if (signal?.aborted) throw new SqlSandboxError("cancelled")

    const res = await this.sendRaw({ type: "load-sample" }, { signal })
    if (res.kind !== "ingested") throw new SqlSandboxError("loadFailed")
    this.state = "ready"
    this.reason = null
    this.pendingWorkbooks.clear()
    this.sourceSteps = [
      {
        id: `sample-${Date.now()}`,
        kind: "sample",
        byteSize: 0,
        dropped: new Set(),
        renamed: {},
      },
    ]
    return { schema: res.schema, imported: res.imported }
  }

  async importFile(file: File, signal?: AbortSignal): Promise<FileImportOutcome> {
    if (!file || file.size === 0) throw new SqlSandboxError("emptyFile", file?.name ?? "")
    if (file.size > SQL_SANDBOX_LIMITS.maxFileBytes) {
      throw new SqlSandboxError("fileTooLarge", file.name)
    }
    if (this.totalInputBytes + file.size > SQL_SANDBOX_LIMITS.maxTotalInputBytes) {
      throw new SqlSandboxError("totalInputTooLarge", file.name)
    }

    await this.ensureReady(signal)
    const buffer = await readBlobArrayBuffer(file)
    if (signal?.aborted) throw new SqlSandboxError("cancelled")
    const bytes = new Uint8Array(buffer)
    const res = await this.sendRaw(
      { type: "parse-and-ingest-file", bytes, fileName: file.name },
      { signal, transfer: [bytes.buffer] },
    )

    if (res.kind === "needs-sheet-selection") {
      if (this.pendingWorkbooks.size >= 4) {
        const oldest = this.pendingWorkbooks.keys().next().value
        if (oldest) this.pendingWorkbooks.delete(oldest)
      }
      this.pendingWorkbooks.set(res.workbookToken, file)
      return res
    }

    if (res.kind !== "ingested") throw new SqlSandboxError("loadFailed")

    this.sourceSteps.push({
      id: `file-${Date.now()}-${Math.random()}`,
      kind: "file",
      file,
      byteSize: file.size,
      isSpreadsheet: res.imported.some((item) => Boolean(item.sheetName)),
      selections: res.imported.map((item) => ({
        sheetName: item.sheetName ?? "__default__",
        tableName: item.tableName,
      })),
    })

    return res
  }

  async confirmWorkbookSheets(
    workbookToken: string,
    selections: SheetImportSelection[],
    signal?: AbortSignal,
  ): Promise<{ schema: SandboxSchemaSnapshot; imported: ImportedTableRecord[] }> {
    const file = this.pendingWorkbooks.get(workbookToken)
    if (!file) throw new SqlSandboxError("loadFailed", "Workbook file no longer staged.")
    if (selections.length === 0) throw new SqlSandboxError("emptyTable")
    if (this.totalInputBytes + file.size > SQL_SANDBOX_LIMITS.maxTotalInputBytes) {
      throw new SqlSandboxError("totalInputTooLarge", file.name)
    }

    const wasTerminated = this.state === "terminated" || (!this.worker && !this.directHost)
    await this.ensureReady(signal)

    let res: SandboxWorkerResponseValue
    if (!wasTerminated) {
      try {
        res = await this.sendRaw(
          { type: "confirm-workbook-sheets", workbookToken, selections },
          { signal },
        )
      } catch (cause) {
        if (cause instanceof SqlSandboxError && cause.code === "loadFailed") {
          const buffer = await readBlobArrayBuffer(file)
          const bytes = new Uint8Array(buffer)
          res = await this.sendRaw(
            {
              type: "parse-and-ingest-file",
              bytes,
              fileName: file.name,
              sheetSelections: selections,
            },
            { signal, transfer: [bytes.buffer] },
          )
        } else {
          throw cause
        }
      }
    } else {
      const buffer = await readBlobArrayBuffer(file)
      const bytes = new Uint8Array(buffer)
      res = await this.sendRaw(
        {
          type: "parse-and-ingest-file",
          bytes,
          fileName: file.name,
          sheetSelections: selections,
        },
        { signal, transfer: [bytes.buffer] },
      )
    }

    this.pendingWorkbooks.delete(workbookToken)
    if (res.kind !== "ingested") throw new SqlSandboxError("loadFailed")

    this.sourceSteps.push({
      id: `file-${Date.now()}-${Math.random()}`,
      kind: "file",
      file,
      byteSize: file.size,
      isSpreadsheet: true,
      selections: res.imported.map((item) => ({
        sheetName: item.sheetName ?? "__default__",
        tableName: item.tableName,
      })),
    })

    return { schema: res.schema, imported: res.imported }
  }

  discardPendingWorkbook(workbookToken: string): void {
    this.pendingWorkbooks.delete(workbookToken)
  }

  async importText(
    options: {
      text: string
      tableNameHint: string
      sourceName?: string
      format?: SandboxTextFormat
      hasHeader?: boolean
    },
    signal?: AbortSignal,
  ): Promise<{ schema: SandboxSchemaSnapshot; imported: ImportedTableRecord[] }> {
    const byteSize = options.text.length * 2
    if (this.totalInputBytes + byteSize > SQL_SANDBOX_LIMITS.maxTotalInputBytes) {
      throw new SqlSandboxError("totalInputTooLarge")
    }
    await this.ensureReady(signal)
    const sourceName = options.sourceName ?? "pasted-data"
    const format = options.format ?? "auto"
    const hasHeader = options.hasHeader ?? true

    const res = await this.sendRaw(
      {
        type: "parse-and-ingest-text",
        text: options.text,
        tableNameHint: options.tableNameHint,
        sourceName,
        format,
        hasHeader,
      },
      { signal },
    )
    if (res.kind !== "ingested") throw new SqlSandboxError("loadFailed")

    this.sourceSteps.push({
      id: `text-${Date.now()}-${Math.random()}`,
      kind: "text",
      text: options.text,
      byteSize,
      tableName: res.imported[0]?.tableName ?? options.tableNameHint,
      sourceName,
      format,
      hasHeader,
    })

    return { schema: res.schema, imported: res.imported }
  }

  async ingestTables(
    tables: ParsedTablePayload[],
    signal?: AbortSignal,
  ): Promise<{ schema: SandboxSchemaSnapshot; imported: ImportedTableRecord[] }> {
    await this.ensureReady(signal)
    const res = await this.sendRaw({ type: "ingest-tables", tables }, { signal })
    if (res.kind !== "ingested") throw new SqlSandboxError("loadFailed")

    const mapped = tables.map((tbl, idx) => ({
      ...tbl,
      tableName: res.imported[idx]?.tableName ?? tbl.tableName,
    }))
    this.sourceSteps.push({
      id: `payload-${Date.now()}-${Math.random()}`,
      kind: "payload",
      byteSize: 0,
      tables: mapped,
    })

    return { schema: res.schema, imported: res.imported }
  }

  async renameTable(
    oldName: string,
    newName: string,
    signal?: AbortSignal,
  ): Promise<{ newName: string; schema: SandboxSchemaSnapshot }> {
    await this.ensureReady(signal)
    const res = await this.sendRaw({ type: "rename-table", oldName, newName }, { signal })
    if (res.kind !== "renamed") throw new SqlSandboxError("loadFailed")

    for (const step of this.sourceSteps) {
      if (step.kind === "sample") {
        let updated = false
        for (const [orig, current] of Object.entries(step.renamed)) {
          if (step.dropped.has(orig)) continue
          if (current.toLowerCase() === oldName.toLowerCase()) {
            step.renamed[orig] = res.newName
            updated = true
          }
        }
        if (
          !updated &&
          !step.dropped.has(oldName.toLowerCase()) &&
          ["customers", "products", "orders"].includes(oldName.toLowerCase())
        ) {
          step.renamed[oldName.toLowerCase()] = res.newName
        }
      } else if (step.kind === "file") {
        for (const sel of step.selections) {
          if (sel.tableName.toLowerCase() === oldName.toLowerCase()) {
            sel.tableName = res.newName
          }
        }
      } else if (step.kind === "text") {
        if (step.tableName.toLowerCase() === oldName.toLowerCase()) {
          step.tableName = res.newName
        }
      } else if (step.kind === "payload") {
        for (const tbl of step.tables) {
          if (tbl.tableName.toLowerCase() === oldName.toLowerCase()) {
            tbl.tableName = res.newName
          }
        }
      }
    }

    return { newName: res.newName, schema: res.schema }
  }

  async dropTable(tableName: string, signal?: AbortSignal): Promise<SandboxSchemaSnapshot> {
    await this.ensureReady(signal)
    const res = await this.sendRaw({ type: "drop-table", tableName }, { signal })
    if (res.kind !== "schema") throw new SqlSandboxError("loadFailed")

    const lower = tableName.toLowerCase()
    this.sourceSteps = this.sourceSteps.filter((step) => {
      if (step.kind === "sample") {
        let matchedKey = ""
        for (const [orig, current] of Object.entries(step.renamed)) {
          if (step.dropped.has(orig)) continue
          if (current.toLowerCase() === lower) {
            matchedKey = orig
            break
          }
        }
        if (matchedKey) {
          step.dropped.add(matchedKey)
          delete step.renamed[matchedKey]
        } else if (["customers", "products", "orders"].includes(lower) && !step.dropped.has(lower)) {
          step.dropped.add(lower)
          delete step.renamed[lower]
        }
        return step.dropped.size < 3
      }
      if (step.kind === "file") {
        step.selections = step.selections.filter((s) => s.tableName.toLowerCase() !== lower)
        return step.selections.length > 0
      }
      if (step.kind === "text") {
        return step.tableName.toLowerCase() !== lower
      }
      if (step.kind === "payload") {
        step.tables = step.tables.filter((t) => t.tableName.toLowerCase() !== lower)
        return step.tables.length > 0
      }
      return true
    })

    return res.schema
  }

  async executeSql(
    sql: string,
    rowLimit = 1000,
    signal?: AbortSignal,
  ): Promise<{ result: SandboxQueryResult; schema: SandboxSchemaSnapshot }> {
    await this.ensureReady(signal)
    const res = await this.sendRaw(
      { type: "execute-sql", sql, rowLimit, timeoutMs: this.queryTimeoutMs },
      { signal, timeoutMs: this.queryTimeoutMs + 1500 },
    )
    if (res.kind !== "query") throw new SqlSandboxError("loadFailed")
    return { result: res.result, schema: res.schema }
  }

  async inspectSchema(signal?: AbortSignal): Promise<SandboxSchemaSnapshot> {
    await this.ensureReady(signal)
    const res = await this.sendRaw({ type: "inspect-schema" }, { signal })
    if (res.kind !== "schema") throw new SqlSandboxError("loadFailed")
    return res.schema
  }

  async exportResultXlsx(
    result: SandboxQueryResult,
    sheetName?: string,
    signal?: AbortSignal,
  ): Promise<File> {
    await this.ensureReady(signal)
    const res = await this.sendRaw(
      { type: "export-result-xlsx", result, sheetName },
      { signal },
    )
    if (res.kind !== "binary") throw new SqlSandboxError("loadFailed")
    return new File([res.bytes], "sql-query-result.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    })
  }

  async exportSqliteFile(
    filename = "sandbox-database.sqlite",
    signal?: AbortSignal,
  ): Promise<File> {
    await this.ensureReady(signal)
    const res = await this.sendRaw({ type: "export-sqlite" }, { signal })
    if (res.kind !== "binary") throw new SqlSandboxError("loadFailed")
    return new File([res.bytes], filename, { type: "application/vnd.sqlite3" })
  }

  async clearAll(signal?: AbortSignal): Promise<SandboxSchemaSnapshot> {
    this.sourceSteps = []
    this.pendingWorkbooks.clear()
    if (this.disposed) throw new SqlSandboxError("closed")
    if (this.state === "terminated" || (!this.worker && !this.directHost)) {
      return this.rebuild(signal)
    }
    const res = await this.sendRaw({ type: "reset" }, { signal })
    if (res.kind !== "schema") throw new SqlSandboxError("loadFailed")
    this.state = "ready"
    this.reason = null
    return res.schema
  }
}
