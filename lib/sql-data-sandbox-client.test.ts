// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"
import { SqlSandboxClient, type SandboxWorkerRequest } from "./sql-data-sandbox-client"
import { SQL_SANDBOX_LIMITS } from "./sql-data-sandbox-tools"

const emptySchema = {
  version: "3.53.0",
  objects: [],
  totalTables: 0,
  totalRows: 0,
  truncated: false,
}

class FakeSandboxWorker {
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  messages: SandboxWorkerRequest[] = []
  terminated = false

  postMessage(message: SandboxWorkerRequest) {
    this.messages.push(message)
    if (message.type === "init") {
      queueMicrotask(() => this.reply(message.id, { kind: "schema", schema: emptySchema }))
    } else if (message.type === "load-sample") {
      queueMicrotask(() =>
        this.reply(message.id, {
          kind: "ingested",
          schema: { ...emptySchema, totalTables: 3, totalRows: 18 },
          imported: [
            { tableName: "customers", sourceName: "sample", rowCount: 5, columnCount: 5 },
            { tableName: "products", sourceName: "sample", rowCount: 5, columnCount: 4 },
            { tableName: "orders", sourceName: "sample", rowCount: 8, columnCount: 7 },
          ],
        }),
      )
    } else if (message.type === "parse-and-ingest-file") {
      if (message.fileName.endsWith(".xlsx") && !message.sheetSelections) {
        queueMicrotask(() =>
          this.reply(message.id, {
            kind: "needs-sheet-selection",
            workbookToken: `wb-${message.id}`,
            fileName: message.fileName,
            sheets: [
              {
                sheetName: "Sheet1",
                candidateTableName: "Sheet1",
                rowCount: 1,
                columnCount: 1,
                previewHeaders: ["a"],
                empty: false,
              },
              {
                sheetName: "Sheet2",
                candidateTableName: "Sheet2",
                rowCount: 1,
                columnCount: 1,
                previewHeaders: ["b"],
                empty: false,
              },
            ],
          }),
        )
        return
      }
      queueMicrotask(() =>
        this.reply(message.id, {
          kind: "ingested",
          schema: { ...emptySchema, totalTables: 1, totalRows: 2 },
          imported: [
            {
              tableName: message.tableNameOverride || "orders",
              sourceName: message.fileName,
              rowCount: 2,
              columnCount: 2,
            },
          ],
        }),
      )
    } else if (message.type === "confirm-workbook-sheets") {
      queueMicrotask(() =>
        this.reply(message.id, {
          kind: "ingested",
          schema: { ...emptySchema, totalTables: message.selections.length, totalRows: 2 },
          imported: message.selections.map((s) => ({
            tableName: s.tableName,
            sourceName: "workbook.xlsx",
            sheetName: s.sheetName,
            rowCount: 1,
            columnCount: 1,
          })),
        }),
      )
    } else if (message.type === "parse-and-ingest-text") {
      queueMicrotask(() =>
        this.reply(message.id, {
          kind: "ingested",
          schema: { ...emptySchema, totalTables: 1, totalRows: 1 },
          imported: [
            {
              tableName: message.tableNameHint || "pasted_table",
              sourceName: message.sourceName,
              rowCount: 1,
              columnCount: 2,
            },
          ],
        }),
      )
    } else if (message.type === "rename-table") {
      queueMicrotask(() =>
        this.reply(message.id, {
          kind: "renamed",
          newName: message.newName,
          schema: { ...emptySchema, totalTables: 1, totalRows: 2 },
        }),
      )
    } else if (message.type === "drop-table") {
      queueMicrotask(() =>
        this.reply(message.id, {
          kind: "schema",
          schema: { ...emptySchema, totalTables: 1, totalRows: 2 },
        }),
      )
    }
  }

  terminate() {
    this.terminated = true
  }

  reply(id: number, value: unknown) {
    this.onmessage?.({ data: { id, ok: true, value } } as MessageEvent)
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe("SqlSandboxClient Worker lifecycle & recovery", () => {
  it("terminates cancelled Worker, ignores stale replies/errors, and rebuilds with renamed sources", async () => {
    const workers: FakeSandboxWorker[] = []
    const client = new SqlSandboxClient({
      workerFactory: () => {
        const w = new FakeSandboxWorker()
        workers.push(w)
        return w as unknown as Worker
      },
    })

    const csvFile = new File(["id,val\n1,a\n2,b"], "orders.csv", { type: "text/csv" })
    const importOutcome = await client.importFile(csvFile)
    expect(importOutcome.kind).toBe("ingested")
    expect(client.workerState).toBe("ready")

    await client.renameTable("orders", "orders_renamed")

    // Start slow SQL query and abort it
    const abort = new AbortController()
    const slowQuery = client.executeSql("SELECT * FROM orders_renamed", 100, abort.signal)
    const rejected = expect(slowQuery).rejects.toMatchObject({ code: "cancelled" })
    await vi.waitFor(() =>
      expect(workers[0].messages.some((m) => m.type === "execute-sql")).toBe(true),
    )
    const cancelledId = workers[0].messages.at(-1)!.id

    abort.abort()
    await rejected
    expect(workers[0].terminated).toBe(true)
    expect(client.workerState).toBe("terminated")
    expect(client.terminatedReason).toBe("cancelled")

    // Stale messages and errors from terminated Worker must be ignored
    workers[0].reply(cancelledId, {
      kind: "query",
      result: {
        columns: ["old"],
        rows: [[1]],
        truncated: false,
        rowLimit: 100,
        durationMs: 1,
        changes: 0,
        statementsExecuted: 1,
        hasResultSet: true,
      },
      schema: emptySchema,
    })
    workers[0].onerror?.({ message: "stale error", preventDefault: () => {} } as ErrorEvent)

    // Subsequent query automatically spawns Worker #2 and replays orders.csv with renamed table name!
    const nextQuery = client.executeSql("SELECT * FROM orders_renamed", 100)
    await vi.waitFor(() =>
      expect(workers[1]?.messages.some((m) => m.type === "execute-sql")).toBe(true),
    )
    const replayedIngest = workers[1].messages.find((m) => m.type === "parse-and-ingest-file")
    expect(replayedIngest).toMatchObject({
      type: "parse-and-ingest-file",
      fileName: "orders.csv",
      tableNameOverride: "orders_renamed",
    })

    const queryId = workers[1].messages.at(-1)!.id
    workers[1].reply(queryId, {
      kind: "query",
      result: {
        columns: ["id"],
        rows: [[1]],
        truncated: false,
        rowLimit: 100,
        durationMs: 2,
        changes: 0,
        statementsExecuted: 1,
        hasResultSet: true,
      },
      schema: { ...emptySchema, totalTables: 1, totalRows: 2 },
    })

    const resolved = await nextQuery
    expect(resolved.result.rows).toEqual([[1]])
    expect(client.workerState).toBe("ready")
    expect(client.terminatedReason).toBeNull()

    client.close()
    expect(workers[1].terminated).toBe(true)
  })

  it("terminates timed-out Worker and allows clean manual rebuild", async () => {
    vi.useFakeTimers()
    const workers: FakeSandboxWorker[] = []
    const client = new SqlSandboxClient({
      queryTimeoutMs: 500,
      workerFactory: () => {
        const w = new FakeSandboxWorker()
        workers.push(w)
        return w as unknown as Worker
      },
    })

    await client.importText({ text: "k,v\na,1", tableNameHint: "kv" })
    const pending = client.executeSql("SELECT 1")
    const rejected = expect(pending).rejects.toMatchObject({ code: "timeout" })
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(2500)
    await rejected

    expect(workers[0].terminated).toBe(true)
    expect(client.workerState).toBe("terminated")
    expect(client.terminatedReason).toBe("timeout")

    vi.useRealTimers()
    const rebuiltSchema = await client.rebuild()
    expect(rebuiltSchema).toBeDefined()
    expect(workers).toHaveLength(2)
    expect(client.workerState).toBe("ready")
    expect(client.terminatedReason).toBeNull()
    client.close()
  })

  it("enforces cumulative 64 MB input budget across files", async () => {
    const client = new SqlSandboxClient({
      workerFactory: () => new FakeSandboxWorker() as unknown as Worker,
    })
    const bigFile = new File(["x"], "huge.csv", { type: "text/csv" })
    Object.defineProperty(bigFile, "size", { value: SQL_SANDBOX_LIMITS.maxFileBytes + 1 })
    await expect(client.importFile(bigFile)).rejects.toMatchObject({ code: "fileTooLarge" })
    client.close()
  })

  it("enforces cumulative 64 MB budget in confirmWorkbookSheets across staged multi-sheet workbooks", async () => {
    const client = new SqlSandboxClient({
      workerFactory: () => new FakeSandboxWorker() as unknown as Worker,
    })

    const makeSizedWorkbook = (name: string, bytes: number) => {
      const f = new File(["xlsx-placeholder"], name, {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      })
      Object.defineProperty(f, "size", { value: bytes })
      return f
    }

    const wb1 = makeSizedWorkbook("part1.xlsx", 30 * 1024 * 1024)
    const wb2 = makeSizedWorkbook("part2.xlsx", 30 * 1024 * 1024)
    const wb3 = makeSizedWorkbook("part3.xlsx", 10 * 1024 * 1024)

    const out1 = await client.importFile(wb1)
    const out2 = await client.importFile(wb2)
    const out3 = await client.importFile(wb3)
    expect(out1.kind).toBe("needs-sheet-selection")
    expect(out2.kind).toBe("needs-sheet-selection")
    expect(out3.kind).toBe("needs-sheet-selection")
    if (
      out1.kind !== "needs-sheet-selection" ||
      out2.kind !== "needs-sheet-selection" ||
      out3.kind !== "needs-sheet-selection"
    ) {
      return
    }

    await client.confirmWorkbookSheets(out1.workbookToken, [
      { sheetName: "Sheet1", tableName: "s1" },
    ])
    await client.confirmWorkbookSheets(out2.workbookToken, [
      { sheetName: "Sheet1", tableName: "s2" },
    ])
    expect(client.totalInputBytes).toBe(60 * 1024 * 1024)

    await expect(
      client.confirmWorkbookSheets(out3.workbookToken, [{ sheetName: "Sheet1", tableName: "s3" }]),
    ).rejects.toMatchObject({ code: "totalInputTooLarge", detail: "part3.xlsx" })

    expect(client.totalInputBytes).toBe(60 * 1024 * 1024)
    client.close()
  })

  it("skips redundant rebuild of previous sources when loadSample runs from terminated state", async () => {
    const workers: FakeSandboxWorker[] = []
    const client = new SqlSandboxClient({
      workerFactory: () => {
        const w = new FakeSandboxWorker()
        workers.push(w)
        return w as unknown as Worker
      },
    })

    const flakyFile = new File(["id,name\n1,a"], "old.csv", { type: "text/csv" })
    await client.importFile(flakyFile)
    // Make reading old file fail if rebuild were ever called
    Object.defineProperty(flakyFile, "arrayBuffer", {
      value: () => Promise.reject(new Error("should not replay stale file during loadSample")),
    })

    client.cancel()
    expect(client.workerState).toBe("terminated")
    expect(workers[0].terminated).toBe(true)

    const loaded = await client.loadSample()
    expect(loaded.imported).toHaveLength(3)
    expect(client.workerState).toBe("ready")
    expect(client.terminatedReason).toBeNull()
    expect(workers).toHaveLength(2)
    expect(workers[1].messages.map((m) => m.type)).toEqual(["load-sample"])
    client.close()
  })

  it("replays sample step drops before renames during rebuild without duplicateTableName collision", async () => {
    // 1. Verify Worker message ordering (drop-table before rename-table, skipping dropped renamed tables)
    const workers: FakeSandboxWorker[] = []
    const workerClient = new SqlSandboxClient({
      workerFactory: () => {
        const w = new FakeSandboxWorker()
        workers.push(w)
        return w as unknown as Worker
      },
    })

    await workerClient.loadSample()
    await workerClient.dropTable("customers")
    await workerClient.renameTable("orders", "customers")
    await workerClient.renameTable("products", "catalog_items")
    await workerClient.dropTable("catalog_items")

    workerClient.cancel()
    expect(workerClient.workerState).toBe("terminated")

    await workerClient.rebuild()
    expect(workers).toHaveLength(2)
    expect(
      workers[1].messages.map((m) =>
        m.type === "drop-table"
          ? `${m.type}:${m.tableName}`
          : m.type === "rename-table"
            ? `${m.type}:${m.oldName}->${m.newName}`
            : m.type,
      ),
    ).toEqual([
      "init",
      "load-sample",
      "drop-table:customers",
      "drop-table:products",
      "rename-table:orders->customers",
    ])
    workerClient.close()

    // 2. Verify end-to-end against real SQLite engine (direct host mode in Node)
    const realClient = new SqlSandboxClient()
    await realClient.loadSample()
    await realClient.dropTable("customers")
    await realClient.renameTable("orders", "customers")

    realClient.cancel()
    expect(realClient.workerState).toBe("terminated")

    const rebuiltSchema = await realClient.rebuild()
    expect(rebuiltSchema.objects.map((o) => o.name).sort()).toEqual(["customers", "products"])
    const check = await realClient.executeSql("SELECT COUNT(*) FROM customers")
    // orders has 9 rows (customers originally had 5)
    expect(check.result.rows).toEqual([[9]])
    realClient.close()
  })
})
