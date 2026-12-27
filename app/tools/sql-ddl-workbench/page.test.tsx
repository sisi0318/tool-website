import React from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import SqlDdlWorkbenchPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { ToolRuntimeParamsProvider } from "@/components/tool-runtime-params"
import { exportErDiagramToPngBlob } from "@/lib/sql-ddl-workbench-client"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

const fitViewMock = vi.fn()
const setCenterMock = vi.fn()
const getZoomMock = vi.fn(() => 1)

vi.mock("@xyflow/react", () => {
  const Position = { Left: "left", Right: "right", Top: "top", Bottom: "bottom" }
  const BackgroundVariant = { Dots: "dots", Lines: "lines", Cross: "cross" }
  return {
    Position,
    BackgroundVariant,
    useNodesState: <T,>(initial: T[] | (() => T[])) => {
      const [nodes, setNodes] = React.useState<T[]>(initial)
      const onNodesChange = vi.fn()
      return [nodes, setNodes, onNodesChange] as const
    },
    ReactFlowProvider: ({ children }: { children: React.ReactNode }) => (
      <div data-testid="rf-provider">{children}</div>
    ),
    ReactFlow: ({
      nodes = [],
      edges = [],
      nodeTypes = {},
      children,
    }: {
      nodes?: Array<{ id: string; type?: string; data: Record<string, unknown> }>
      edges?: Array<{ id: string; source: string; target: string; label?: string }>
      nodeTypes?: Record<string, React.ComponentType<{ id: string; data: Record<string, unknown> }>>
      children?: React.ReactNode
    }) => (
      <div
        data-testid="react-flow-mock"
        data-node-count={nodes.length}
        data-edge-count={edges.length}
      >
        {nodes.map((node) => {
          const Comp = node.type ? nodeTypes[node.type] : undefined
          return (
            <div key={node.id} data-rf-node-id={node.id}>
              {Comp ? <Comp id={node.id} data={node.data} /> : null}
            </div>
          )
        })}
        {edges.map((edge) => (
          <span key={edge.id} data-testid={`er-edge-${edge.id}`}>
            {edge.label}
          </span>
        ))}
        {children}
      </div>
    ),
    Handle: () => null,
    Background: () => null,
    Controls: () => null,
    MiniMap: () => null,
    useReactFlow: () => ({
      fitView: fitViewMock,
      setCenter: setCenterMock,
      getZoom: getZoomMock,
    }),
  }
})

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/sql-ddl-workbench",
}))

vi.mock("@/hooks/use-translations", () => ({
  useTranslations: (namespace: string, inlineDict?: Record<string, string>) => {
    const sharedBucket = (zh as Record<string, unknown>)[namespace] as
      | Record<string, string>
      | undefined
    return (key: string) => inlineDict?.[key] ?? sharedBucket?.[key] ?? key
  },
}))

const toastMock = vi.fn()
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastMock }) }))

let createObjectUrlSpy: ReturnType<typeof vi.spyOn> | null = null
let revokeObjectUrlSpy: ReturnType<typeof vi.spyOn> | null = null

beforeEach(() => {
  fitViewMock.mockClear()
  setCenterMock.mockClear()
  getZoomMock.mockClear()
  toastMock.mockClear()
  toolTransfers.clear()
  window.history.replaceState(null, "", "/tools/sql-ddl-workbench")

  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:sql-ddl-test",
    })
  }
  if (typeof URL.revokeObjectURL !== "function") {
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: () => undefined,
    })
  }
  createObjectUrlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:sql-ddl-test")
  revokeObjectUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined)
})

afterEach(() => {
  createObjectUrlSpy?.mockRestore()
  revokeObjectUrlSpy?.mockRestore()
  vi.restoreAllMocks()
})

describe("SqlDdlWorkbenchPage", () => {
  it("renders default MySQL e-commerce ER diagram, has unique data-primary-input, and supports sample switching & table search", async () => {
    const { container } = render(
      <main>
        <SqlDdlWorkbenchPage />
      </main>,
    )

    // Unique primary input inside <main>
    expect(container.querySelectorAll("[data-primary-input]").length).toBe(1)
    expect(findPrimaryField(container)?.id).toBe("sql-ddl-workbench-input")

    await waitFor(() => {
      expect(screen.getByTestId("er-table-node-users")).toBeInTheDocument()
      expect(screen.getByTestId("er-table-node-orders")).toBeInTheDocument()
      expect(screen.getByTestId("er-table-node-payments")).toBeInTheDocument()
    })

    // Search highlights matching table node
    const searchInput = screen.getByLabelText("搜索 ER 图表名或列名")
    fireEvent.change(searchInput, { target: { value: "payments" } })
    await waitFor(() => {
      expect(screen.getByTestId("er-table-node-payments")).toHaveAttribute(
        "data-table-matched",
        "true",
      )
      expect(screen.getByTestId("er-table-node-users")).toHaveAttribute(
        "data-table-matched",
        "false",
      )
    })

    // Switch to PostgreSQL SaaS RBAC preset
    fireEvent.click(screen.getByRole("button", { name: "SaaS 权限 (PostgreSQL)" }))
    await waitFor(() => {
      expect(screen.getByTestId("er-table-node-organizations")).toBeInTheDocument()
      expect(screen.getByTestId("er-table-node-memberships")).toBeInTheDocument()
    })

    // Switch to SQLite Blog preset
    fireEvent.click(screen.getByRole("button", { name: "博客内容 (SQLite)" }))
    await waitFor(() => {
      expect(screen.getByTestId("er-table-node-authors")).toBeInTheDocument()
      expect(screen.getByTestId("er-table-node-comments")).toBeInTheDocument()
    })
  })

  it("accepts valid incoming SQL text via useIncomingInput and updates ER diagram", async () => {
    const id = toolTransfers.put(
      "CREATE TABLE projects (id INT PRIMARY KEY, title VARCHAR(100) NOT NULL);",
      "sql-formatter",
      "sql-ddl-workbench",
    )
    window.history.replaceState(null, "", `/tools/sql-ddl-workbench#handoff=${id}`)

    render(<SqlDdlWorkbenchPage />)

    await waitFor(() => {
      expect(screen.getByTestId("er-table-node-projects")).toBeInTheDocument()
    })
  })

  it("supports ?feature=orm-export deep link via useToolRuntimeParams and generates 4 ORM targets", async () => {
    render(
      <ToolRuntimeParamsProvider params={{ feature: "orm-export" }}>
        <SqlDdlWorkbenchPage />
      </ToolRuntimeParamsProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId("orm-code-output").textContent).toContain("model User {")
    })

    // Distinct SendToMenu aria-labels on active DOM
    const sendButtons = screen.getAllByRole("button", { name: /继续处理/ })
    const ariaLabels = sendButtons.map((btn) => btn.getAttribute("aria-label"))
    expect(new Set(ariaLabels).size).toBe(ariaLabels.length)

    // Switch ORM targets
    fireEvent.click(screen.getByRole("radio", { name: "Drizzle ORM" }))
    await waitFor(() => {
      expect(screen.getByTestId("orm-code-output").textContent).toContain("mysqlTable(")
    })

    fireEvent.click(screen.getByRole("radio", { name: "Go GORM" }))
    await waitFor(() => {
      expect(screen.getByTestId("orm-code-output").textContent).toContain("package models")
    })

    fireEvent.click(screen.getByRole("radio", { name: "TypeScript + Zod" }))
    await waitFor(() => {
      expect(screen.getByTestId("orm-code-output").textContent).toContain('import { z } from "zod"')
    })
  })

  it("supports ?feature=schema-audit deep link and reports circular FK & missing PK findings", async () => {
    render(
      <ToolRuntimeParamsProvider params={{ feature: "schema-audit" }}>
        <SqlDdlWorkbenchPage />
      </ToolRuntimeParamsProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId("audit-health-score")).toBeInTheDocument()
    })

    const editor = screen.getByLabelText("SQL DDL 输入框")
    fireEvent.change(editor, {
      target: {
        value: `
          CREATE TABLE a (id INT PRIMARY KEY, b_id INT NOT NULL);
          CREATE TABLE b (id INT PRIMARY KEY, a_id INT NOT NULL REFERENCES a(id));
          ALTER TABLE a ADD CONSTRAINT fk_ab FOREIGN KEY (b_id) REFERENCES b(id);
          CREATE TABLE orphan (title VARCHAR(50));
        `,
      },
    })

    await waitFor(() => {
      const list = screen.getByTestId("audit-findings-list").textContent ?? ""
      expect(list).toContain("检测到多表循环外键依赖")
      expect(list).toContain("数据表缺少主键")
    })
  })

  it("blocks spoofed PDF file upload and invalid incoming Blob without replacing valid existing SQL", async () => {
    const id = toolTransfers.put(
      new Blob(["%PDF-1.7"], { type: "application/pdf" }),
      "test-source",
      "sql-ddl-workbench",
      "fake.sql",
    )
    window.history.replaceState(null, "", `/tools/sql-ddl-workbench#handoff=${id}`)

    render(<SqlDdlWorkbenchPage />)

    // Invalid incoming PDF should be rejected and default sample tables preserved
    await waitFor(() => {
      expect(screen.getByText("不支持的文件格式")).toBeInTheDocument()
      expect(screen.getByTestId("er-table-node-users")).toBeInTheDocument()
    })

    // File input upload with image/png disguised as .sql should also be blocked without wiping editor
    const fileInput = screen.getByLabelText("导入 .sql / .ddl") as HTMLInputElement
    const spoofedFile = new File(["not-sql"], "spoofed.sql", { type: "image/png" })
    fireEvent.change(fileInput, { target: { files: [spoofedFile] } })

    await waitFor(() => {
      expect(screen.getByText("不支持的文件格式")).toBeInTheDocument()
      expect(screen.getByTestId("er-table-node-users")).toBeInTheDocument()
    })
  })

  it("revokes pending download Object URLs synchronously on unmount and resets PNG export canvas to 1x1 in finally", async () => {
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined)
    const { unmount } = render(<SqlDdlWorkbenchPage />)

    await waitFor(() => {
      expect(screen.getByTestId("er-table-node-users")).toBeInTheDocument()
    })

    // Trigger SVG download -> creates Object URL + schedules timer
    fireEvent.click(screen.getByRole("button", { name: "导出 SVG" }))
    expect(createObjectUrlSpy).toHaveBeenCalled()
    expect(anchorClickSpy).toHaveBeenCalled()

    // Unmount before 1000ms timer fires -> must synchronously revoke URL
    act(() => {
      unmount()
    })
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith("blob:sql-ddl-test")

    // Verify exportErDiagramToPngBlob resets canvas to 1x1 and revokes Object URL on both success & failure
    const createdCanvases: HTMLCanvasElement[] = []
    const drawImageMock = vi.fn()
    const origCreateElement = document.createElement.bind(document)
    vi.spyOn(document, "createElement").mockImplementation(((tagName: string) => {
      const el = origCreateElement(tagName)
      if (tagName.toLowerCase() === "canvas") {
        const canvas = el as HTMLCanvasElement
        Object.defineProperty(canvas, "getContext", {
          configurable: true,
          value: () => ({ drawImage: drawImageMock }),
        })
        Object.defineProperty(canvas, "toBlob", {
          configurable: true,
          value: (cb: BlobCallback) => cb(new Blob(["png-bytes"], { type: "image/png" })),
        })
        createdCanvases.push(canvas)
      }
      return el
    }) as typeof document.createElement)

    const origImage = globalThis.Image
    class SucceedingImage {
      decoding = "async"
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_value: string) {
        queueMicrotask(() => this.onload?.())
      }
    }
    vi.stubGlobal("Image", SucceedingImage)
    try {
      const blob = await exportErDiagramToPngBlob(
        "<svg xmlns='http://www.w3.org/2000/svg'></svg>",
        800,
        600,
      )
      expect(blob.type).toBe("image/png")
      expect(drawImageMock).toHaveBeenCalledWith(expect.anything(), 0, 0, 800, 600)
      expect(createdCanvases[0]?.width).toBe(1)
      expect(createdCanvases[0]?.height).toBe(1)
    } finally {
      vi.stubGlobal("Image", origImage)
    }

    class FailingImage {
      decoding = "async"
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_value: string) {
        queueMicrotask(() => this.onerror?.())
      }
    }
    vi.stubGlobal("Image", FailingImage)
    try {
      await expect(
        exportErDiagramToPngBlob("<svg xmlns='http://www.w3.org/2000/svg'></svg>", 800, 600),
      ).rejects.toMatchObject({ code: "pngExportFailed" })
      expect(createdCanvases[1]?.width).toBe(1)
      expect(createdCanvases[1]?.height).toBe(1)
      expect(revokeObjectUrlSpy).toHaveBeenCalled()
    } finally {
      vi.stubGlobal("Image", origImage)
    }
  })
})
