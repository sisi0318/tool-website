import React from "react"
import { render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import SqlitePage from "./page"
import { SqliteWorkerClient } from "@/lib/sqlite-worker-client"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/sqlite",
}))

vi.mock("@/hooks/use-translations", () => ({
  useTranslations: (namespace: string, inlineDict?: Record<string, string>) => {
    const sharedBucket = (zh as Record<string, unknown>)[namespace] as
      | Record<string, string>
      | undefined
    return (key: string) => inlineDict?.[key] ?? sharedBucket?.[key] ?? key
  },
}))

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock("@/components/tools/send-to-menu", () => ({ SendToMenu: () => null }))

afterEach(() => {
  toolTransfers.clear()
  vi.restoreAllMocks()
  window.history.replaceState(null, "", "/tools/sqlite")
})

describe("SqlitePage incoming handoff", () => {
  it("opens an incoming .sqlite File received via useIncomingInput", async () => {
    const openSpy = vi.spyOn(SqliteWorkerClient.prototype, "open").mockResolvedValue({
      version: "3.53.0",
      objects: [
        {
          type: "table",
          name: "orders",
          tableName: "orders",
          sql: "CREATE TABLE orders (id INTEGER)",
        },
      ],
      truncated: false,
      wal: false,
      pageSize: 4096,
      pageCount: 2,
      userVersion: 0,
    })
    vi.spyOn(SqliteWorkerClient.prototype, "columns").mockResolvedValue({
      columns: ["cid", "name", "type", "notnull", "dflt_value", "pk"],
      rows: [[0, "id", "INTEGER", 0, null, 0]],
      truncated: false,
      rowLimit: 2000,
      durationMs: 1,
    })
    vi.spyOn(SqliteWorkerClient.prototype, "query").mockResolvedValue({
      columns: ["id"],
      rows: [[101]],
      truncated: false,
      rowLimit: 1000,
      durationMs: 1,
    })

    const dbFile = new File([new Uint8Array(100)], "sandbox-database.sqlite", {
      type: "application/vnd.sqlite3",
    })
    const handoffId = toolTransfers.put(dbFile, "sql-data-sandbox")
    window.history.replaceState(null, "", `/tools/sqlite#handoff=${handoffId}`)

    render(
      <main>
        <SqlitePage />
      </main>,
    )

    await waitFor(() => expect(openSpy).toHaveBeenCalledTimes(1))
    expect(await screen.findByText("orders")).toBeInTheDocument()
    expect(await screen.findByText("101")).toBeInTheDocument()
  })
})
