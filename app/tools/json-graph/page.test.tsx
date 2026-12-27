import React from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import JsonGraphPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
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
    }) => {
      // Simulate React Flow's viewport virtualization (`onlyRenderVisibleElements`) when graphs
      // exceed 200 nodes so JSDOM stays fast while keeping boundary, collapsed, selected, and
      // search-matched cards mounted via the real GraphCardNode component.
      const renderedNodes =
        nodes.length <= 200
          ? nodes
          : nodes.filter(
              (node, index) =>
                index < 45 ||
                index >= nodes.length - 45 ||
                Boolean(node.data?.isCollapsed) ||
                Boolean(node.data?.isSelected) ||
                Boolean(node.data?.isSearchMatch) ||
                Boolean(node.data?.isActiveSearchMatch),
            )
      const renderedEdges = edges.length <= 200 ? edges : edges.slice(0, 45)
      return (
        <div
          data-testid="react-flow-mock"
          data-node-count={nodes.length}
          data-edge-count={edges.length}
        >
          {renderedNodes.map((node) => {
            const Comp = node.type ? nodeTypes[node.type] : undefined
            return (
              <div key={node.id} data-rf-node-id={node.id}>
                {Comp ? <Comp id={node.id} data={node.data} /> : null}
              </div>
            )
          })}
          {renderedEdges.map((edge) => (
            <span key={edge.id} data-testid={`graph-edge-${edge.id}`}>
              {edge.label}
            </span>
          ))}
          {children}
        </div>
      )
    },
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
  usePathname: () => "/tools/json-graph",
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

beforeEach(() => {
  fitViewMock.mockClear()
  setCenterMock.mockClear()
  getZoomMock.mockClear()
  toastMock.mockClear()
  window.history.replaceState(null, "", "/tools/json-graph")

  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:json-graph-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:json-graph-test")
  }
  if (typeof URL.revokeObjectURL !== "function") {
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: () => {},
    })
  } else {
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
  }
  if (!navigator.clipboard) {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    })
  } else {
    vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
  }
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
})

afterEach(() => {
  toolTransfers.clear()
  vi.restoreAllMocks()
})

describe("JsonGraphPage", () => {
  it("enforces unique data-primary-input and distinct SendToMenu sources", () => {
    render(
      <main>
        <JsonGraphPage />
      </main>,
    )

    const editor = screen.getByLabelText("JSON / YAML / XML 源码输入框") as HTMLTextAreaElement
    expect(findPrimaryField(document)).toBe(editor)
    expect(document.querySelectorAll("[data-primary-input]").length).toBe(1)

    const sendButtons = screen
      .getAllByRole("button")
      .filter((btn) => (btn.getAttribute("aria-label") ?? "").includes("继续处理"))
    expect(sendButtons.length).toBe(2)
    const labels = sendButtons.map((btn) => btn.getAttribute("aria-label"))
    expect(new Set(labels).size).toBe(2)
    expect(labels.some((l) => l?.includes("拓扑图 · 格式化 JSON 文档"))).toBe(true)
    expect(labels.some((l) => l?.includes("拓扑图 · 当前选中子树"))).toBe(true)
  })

  it("switches presets (JSON / YAML / XML), inspects special-character paths, copies them, and folds subtrees", async () => {
    render(
      <main>
        <JsonGraphPage />
      </main>,
    )

    // Default preset is API JSON; click special-key scalar row "rate/limit~window" inside meta node
    const specialRow = screen.getByRole("button", { name: /rate\/limit~window/ })
    fireEvent.click(specialRow)

    expect(screen.getByTestId("inspector-jsonpath")).toHaveTextContent(
      "$.meta['rate/limit~window']",
    )
    expect(screen.getByTestId("inspector-jsonpointer")).toHaveTextContent(
      "/meta/rate~1limit~0window",
    )

    fireEvent.click(screen.getByRole("button", { name: "复制 JSONPath" }))
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith("$.meta['rate/limit~window']")
    })

    fireEvent.click(screen.getByRole("button", { name: "复制 JSON Pointer" }))
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith("/meta/rate~1limit~0window")
    })

    // Fold /orders subtree and confirm hidden descendants disappear until re-expanded
    expect(screen.getByTestId("graph-node-/orders/0")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "折叠 orders 子树" }))
    expect(screen.queryByTestId("graph-node-/orders/0")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: /展开 orders 子树/ })).toBeInTheDocument()

    // Switch to Docker Compose YAML preset
    fireEvent.click(screen.getByRole("button", { name: "Docker Compose YAML" }))
    expect(screen.getByText("已识别：YAML")).toBeInTheDocument()
    expect(screen.getByTestId("graph-node-/services/postgres")).toBeInTheDocument()

    // Switch to Config XML preset
    fireEvent.click(screen.getByRole("button", { name: "服务配置 XML" }))
    expect(screen.getByText("已识别：XML")).toBeInTheDocument()
    expect(screen.getByTestId("graph-node-/application/server")).toBeInTheDocument()

    // Export SVG
    fireEvent.click(screen.getByRole("button", { name: "导出 SVG" }))
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "已下载高清矢量 SVG 图谱" }),
    )
  })

  it("highlights search matches, steps through hits, and auto-expands collapsed ancestors", async () => {
    render(
      <main>
        <JsonGraphPage />
      </main>,
    )

    // Collapse /orders first
    fireEvent.click(screen.getByRole("button", { name: "折叠 orders 子树" }))
    expect(screen.queryByTestId("graph-node-/orders/0/items/0")).not.toBeInTheDocument()

    const searchInput = screen.getByLabelText("搜索图谱节点")
    fireEvent.change(searchInput, { target: { value: "Mechanical Keyboard" } })

    expect(screen.getByText("1 / 1")).toBeInTheDocument()

    // Clicking "Next match" reveals collapsed ancestor path and smoothly centers on node
    fireEvent.click(screen.getByRole("button", { name: "下一个匹配" }))

    await waitFor(() => {
      expect(screen.getByTestId("graph-node-/orders/0/items/0")).toBeInTheDocument()
    })
    expect(screen.getByTestId("graph-node-/orders/0/items/0")).toHaveAttribute(
      "data-search-active",
      "true",
    )
    expect(setCenterMock).toHaveBeenCalled()
  })

  it("shows syntax error location when invalid input is entered", () => {
    render(
      <main>
        <JsonGraphPage />
      </main>,
    )

    const editor = screen.getByLabelText("JSON / YAML / XML 源码输入框")
    fireEvent.change(editor, { target: { value: '{\n  "broken": [1, 2\n}' } })

    expect(screen.getByText("JSON 语法错误")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "定位" })).toBeInTheDocument()
  })

  it("unpacks incoming text and file transfers via useIncomingInput", async () => {
    const id = toolTransfers.put({ incoming: { token: "xyz" } }, "upstream-json")
    window.history.replaceState(null, "", `/tools/json-graph#handoff=${id}`)

    render(
      <main>
        <JsonGraphPage />
      </main>,
    )

    await waitFor(() => {
      expect(screen.getByTestId("graph-node-/incoming")).toBeInTheDocument()
    })

    // Now test incoming File (.yaml) via hashchange
    const yamlContent = "service:\n  port: 9090\n"
    const yamlBytes = new TextEncoder().encode(yamlContent)
    const yamlFile = new File([yamlBytes], "app.yaml", {
      type: "text/yaml",
    })
    Object.defineProperty(yamlFile, "arrayBuffer", {
      value: async () => yamlBytes.buffer,
    })
    const fileTransferId = toolTransfers.put(yamlFile, "upstream-file")
    act(() => {
      window.history.replaceState(null, "", `/tools/json-graph#handoff=${fileTransferId}`)
      window.dispatchEvent(new HashChangeEvent("hashchange"))
    })

    await waitFor(() => {
      expect(screen.getByText("已识别：YAML")).toBeInTheDocument()
      expect(screen.getByTestId("graph-node-/service")).toBeInTheDocument()
    })
  })

  it("discards stale async file loads if the user edits input before completion", async () => {
    let resolveSlowFile!: (buf: ArrayBuffer) => void
    const slowFile = new File(["stale"], "slow.json", { type: "application/json" })
    Object.defineProperty(slowFile, "arrayBuffer", {
      value: () =>
        new Promise<ArrayBuffer>((resolve) => {
          resolveSlowFile = resolve
        }),
    })

    render(
      <main>
        <JsonGraphPage />
      </main>,
    )

    const fileInput = screen.getByLabelText("导入文件") as HTMLInputElement
    fireEvent.change(fileInput, { target: { files: [slowFile] } })

    // User immediately types newer JSON before the slow file finishes reading
    const editor = screen.getByLabelText("JSON / YAML / XML 源码输入框") as HTMLTextAreaElement
    fireEvent.change(editor, { target: { value: '{"fresh": {"ok": true}}' } })
    expect(screen.getByTestId("graph-node-/fresh")).toBeInTheDocument()

    // Now the stale file resolves; it must NOT overwrite the newer user input
    await act(async () => {
      resolveSlowFile(new TextEncoder().encode('{"stale": {"bad": true}}').buffer)
      await Promise.resolve()
    })

    expect(screen.getByTestId("graph-node-/fresh")).toBeInTheDocument()
    expect(screen.queryByTestId("graph-node-/stale")).not.toBeInTheDocument()
  })

  it("expands budget-folded branches on demand and reveals search hits in a 1,441-node graph", async () => {
    const bigData: Record<string, Array<{ id: number; label: string }>> = {}
    for (let g = 0; g < 40; g += 1) {
      bigData[`group_${g}`] = Array.from({ length: 35 }, (_, i) => ({
        id: i,
        label: `item-${g}-${i}`,
      }))
    }

    render(
      <main>
        <JsonGraphPage />
      </main>,
    )

    const editor = screen.getByLabelText("JSON / YAML / XML 源码输入框")
    fireEvent.change(editor, { target: { value: JSON.stringify(bigData) } })

    // Defensive budget banner active and /group_39 is initially folded
    expect(await screen.findByText(/已触发防御性节点预算/)).toBeInTheDocument()
    expect(screen.queryByTestId("graph-node-/group_39/10")).not.toBeInTheDocument()

    const findExpand39Btn = () =>
      document.querySelector('button[aria-label*="展开 group_39 子树"]') as HTMLButtonElement | null
    const expandAllBtn = screen.getByText("全部展开").closest("button") as HTMLButtonElement

    // 1. Clicking +35 on auto-collapsed /group_39 expands it within budget
    expect(findExpand39Btn()).not.toBeNull()
    fireEvent.click(findExpand39Btn()!)
    expect(await screen.findByTestId("graph-node-/group_39/10")).toBeInTheDocument()
    expect(
      Number(screen.getByTestId("react-flow-mock").getAttribute("data-node-count")),
    ).toBeLessThanOrEqual(1200)

    // 2. Clicking "全部展开" triggers budgetCollapsed on /group_39 again; clicking its +35 must expand (not re-collapse)
    fireEvent.click(expandAllBtn)
    expect(screen.queryByTestId("graph-node-/group_39/10")).not.toBeInTheDocument()
    expect(findExpand39Btn()).not.toBeNull()
    fireEvent.click(findExpand39Btn()!)
    expect(await screen.findByTestId("graph-node-/group_39/10")).toBeInTheDocument()

    // 3. Re-collapse /group_39 via "全部展开" and verify searching "item-39-10" + Next Match expands & centers it
    fireEvent.click(expandAllBtn)
    expect(screen.queryByTestId("graph-node-/group_39/10")).not.toBeInTheDocument()
    setCenterMock.mockClear()

    const searchInput = screen.getByLabelText("搜索图谱节点")
    fireEvent.change(searchInput, { target: { value: "item-39-10" } })
    expect(screen.getByText("1 / 1")).toBeInTheDocument()

    const nextMatchBtn = document.querySelector('button[aria-label="下一个匹配"]') as HTMLButtonElement
    fireEvent.click(nextMatchBtn)
    const revealedNode = await screen.findByTestId("graph-node-/group_39/10")
    expect(revealedNode).toHaveAttribute("data-search-active", "true")
    expect(setCenterMock).toHaveBeenCalled()
  }, 15_000)

  it("keeps file and syntax error alerts visible when the source editor is collapsed", async () => {
    render(
      <main>
        <JsonGraphPage />
      </main>,
    )

    // Collapse the source editor panel
    fireEvent.click(screen.getByRole("button", { name: "收起源码栏" }))
    expect(screen.queryByLabelText("JSON / YAML / XML 源码输入框")).not.toBeInTheDocument()

    // 1. Upload an invalid binary file -> file error alert must still be visible
    const binaryBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff])
    const binaryFile = new File([binaryBytes], "corrupt.json", { type: "application/json" })
    Object.defineProperty(binaryFile, "arrayBuffer", {
      value: async () => binaryBytes.buffer,
    })

    const fileInput = screen.getByLabelText("导入文件") as HTMLInputElement
    fireEvent.change(fileInput, { target: { files: [binaryFile] } })
    expect(
      await screen.findByText("该文件不是有效的 UTF-8 或 UTF-16 文本文件。"),
    ).toBeInTheDocument()

    // 2. Upload a syntactically broken JSON file -> parse error alert + show-editor button visible
    const brokenBytes = new TextEncoder().encode('{\n  "broken": [1, 2\n}')
    const brokenFile = new File([brokenBytes], "broken.json", { type: "application/json" })
    Object.defineProperty(brokenFile, "arrayBuffer", {
      value: async () => brokenBytes.buffer,
    })

    fireEvent.change(fileInput, { target: { files: [brokenFile] } })
    expect(await screen.findByText("JSON 语法错误")).toBeInTheDocument()
  })
})
