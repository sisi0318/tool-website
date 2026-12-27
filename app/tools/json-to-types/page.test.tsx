import React from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import JsonToTypesPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/json-to-types",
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
  toastMock.mockClear()
  window.history.replaceState(null, "", "/tools/json-to-types")

  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:json-to-types-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:json-to-types-test")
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

describe("JsonToTypesPage", () => {
  it("enforces unique data-primary-input and distinct SendToMenu sources", () => {
    render(
      <main>
        <JsonToTypesPage />
      </main>,
    )

    const editor = screen.getByLabelText("JSON 或 JSON Schema 源码输入框") as HTMLTextAreaElement
    expect(findPrimaryField(document)).toBe(editor)
    expect(document.querySelectorAll("[data-primary-input]").length).toBe(1)

    const sendButtons = screen
      .getAllByRole("button")
      .filter((btn) => (btn.getAttribute("aria-label") ?? "").includes("继续处理"))
    expect(sendButtons.length).toBe(2)
    const labels = sendButtons.map((btn) => btn.getAttribute("aria-label"))
    expect(new Set(labels).size).toBe(2)
    expect(labels.some((l) => l?.includes("类型生成器 · 原始输入 JSON"))).toBe(true)
    expect(labels.some((l) => l?.includes("类型生成器 · 生成的类型代码"))).toBe(true)
  })

  it("switches all 6 target languages and presets, updates root name, copies and downloads", async () => {
    render(
      <main>
        <JsonToTypesPage />
      </main>,
    )

    const output = () => screen.getByTestId("generated-code-output").textContent ?? ""

    // Default ecommerce preset in TypeScript
    expect(output()).toContain("export interface OrderResponse {")
    expect(output()).toContain('"vip-tier": string;')

    // Custom root name with normalization preview
    const rootInput = screen.getByLabelText("根类型名称")
    fireEvent.change(rootInput, { target: { value: "my-custom-order" } })
    expect(screen.getByText("规范化：MyCustomOrder")).toBeInTheDocument()
    expect(output()).toContain("export interface MyCustomOrder {")

    // Switch to Zod (note Radix Tabs activates on pointer/mouseDown or click in jsdom; fire mouseDown + click)
    const selectTab = (name: string) => {
      const tab = screen.getByRole("tab", { name })
      fireEvent.mouseDown(tab)
      fireEvent.click(tab)
    }

    selectTab("Zod")
    await waitFor(() => {
      expect(output()).toContain("z.infer<typeof MyCustomOrderSchema>")
      expect(output()).toContain("z.string().uuid()")
    })

    selectTab("Go")
    await waitFor(() => {
      expect(output()).toContain("type MyCustomOrder struct {")
      expect(output()).toContain('json:"vip-tier"')
    })

    selectTab("Rust")
    await waitFor(() => {
      expect(output()).toContain("#[derive(Debug, Clone, Serialize, Deserialize)]")
      expect(output()).toContain("pub struct MyCustomOrder {")
    })

    selectTab("Python")
    await waitFor(() => {
      expect(output()).toContain("class MyCustomOrder(BaseModel):")
    })
    fireEvent.click(screen.getByRole("radio", { name: "TypedDict" }))
    await waitFor(() => {
      expect(output()).toContain("TypedDict")
    })

    selectTab("Java / Kotlin")
    await waitFor(() => {
      expect(output()).toContain("public record MyCustomOrder(")
    })
    fireEvent.click(screen.getByRole("radio", { name: "Kotlin data class" }))
    await waitFor(() => {
      expect(output()).toContain("data class MyCustomOrder(")
      expect(screen.getByRole("button", { name: "下载 .kt" })).toBeInTheDocument()
    })

    // Download & Copy
    fireEvent.click(screen.getByRole("button", { name: "下载 .kt" }))
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "已下载 MyCustomOrder.kt" }),
    )

    fireEvent.click(screen.getByRole("button", { name: "复制代码" }))
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(output())
    })

    // Switch to Multi-Sample preset
    fireEvent.click(screen.getByRole("button", { name: "多样本可空对比" }))
    expect(screen.getByText("已识别：多样本合并（3 份样本）")).toBeInTheDocument()

    // Switch to JSON Schema ($defs) preset
    fireEvent.click(screen.getByRole("button", { name: "JSON Schema ($defs)" }))
    expect(screen.getByText("已识别：JSON Schema（$defs: 5）")).toBeInTheDocument()
  })

  it("displays syntax error location and blocks circular $ref safely", () => {
    render(
      <main>
        <JsonToTypesPage />
      </main>,
    )

    const editor = screen.getByLabelText("JSON 或 JSON Schema 源码输入框")
    fireEvent.change(editor, { target: { value: '{\n  "broken": [1, 2\n}' } })
    expect(screen.getByText("JSON 语法错误")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "定位" })).toBeInTheDocument()

    fireEvent.change(editor, {
      target: {
        value: JSON.stringify({
          $schema: "https://json-schema.org/draft/2020-12/schema",
          $defs: { Loop: { $ref: "#/$defs/Loop" } },
          $ref: "#/$defs/Loop",
        }),
      },
    })
    expect(screen.getByText("检测到循环 $ref 引用，已安全阻断")).toBeInTheDocument()
  })

  it("unpacks incoming text and .json File transfers via useIncomingInput", async () => {
    const schemaText = JSON.stringify({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      required: ["token"],
      properties: { token: { type: "string" } },
    })
    const textId = toolTransfers.put(schemaText, "json-schema")
    window.history.replaceState(null, "", `/tools/json-to-types#handoff=${textId}`)

    render(
      <main>
        <JsonToTypesPage />
      </main>,
    )

    await waitFor(() => {
      expect(screen.getByText("已识别：JSON Schema（$defs: 0）")).toBeInTheDocument()
      expect(screen.getByTestId("generated-code-output")).toHaveTextContent("token: string;")
    })

    // Also test incoming File transfer via hashchange
    const jsonlBytes = new TextEncoder().encode(
      '{"account_id": 1}\n{"account_id": 2, "vip": true}',
    )
    const jsonFile = new File([jsonlBytes], "user_events.jsonl", {
      type: "application/json",
    })
    Object.defineProperty(jsonFile, "arrayBuffer", {
      value: async () => jsonlBytes.buffer,
    })
    const fileId = toolTransfers.put(jsonFile, "upstream-file")
    act(() => {
      window.history.replaceState(null, "", `/tools/json-to-types#handoff=${fileId}`)
      window.dispatchEvent(new HashChangeEvent("hashchange"))
    })

    await waitFor(() => {
      expect(screen.getByText("已识别：多样本合并（2 份样本）")).toBeInTheDocument()
      expect(screen.getByTestId("generated-code-output")).toHaveTextContent(
        "export interface UserEvents {",
      )
      expect(screen.getByTestId("generated-code-output")).toHaveTextContent("vip?: boolean;")
    })
  })

  it("discards stale async file loads when the user edits input before read finishes", async () => {
    let resolveSlowFile!: (buf: ArrayBuffer) => void
    const slowFile = new File(["stale"], "slow.json", { type: "application/json" })
    Object.defineProperty(slowFile, "arrayBuffer", {
      value: () =>
        new Promise<ArrayBuffer>((resolve) => {
          resolveSlowFile = resolve
        }),
    })

    const { container } = render(
      <main>
        <JsonToTypesPage />
      </main>,
    )

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(fileInput, { target: { files: [slowFile] } })

    const editor = screen.getByLabelText("JSON 或 JSON Schema 源码输入框") as HTMLTextAreaElement
    fireEvent.change(editor, { target: { value: '{"fresh_key": 42}' } })
    expect(screen.getByTestId("generated-code-output")).toHaveTextContent("fresh_key: number;")

    await act(async () => {
      resolveSlowFile(new TextEncoder().encode('{"stale_key": true}').buffer)
      await Promise.resolve()
    })

    expect(screen.getByTestId("generated-code-output")).toHaveTextContent("fresh_key: number;")
    expect(screen.getByTestId("generated-code-output")).not.toHaveTextContent("stale_key")
  })

  it("discards stale async clipboard paste if the user edits input before paste resolves", async () => {
    let resolvePaste!: (text: string) => void
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
        readText: vi.fn(
          () =>
            new Promise<string>((resolve) => {
              resolvePaste = resolve
            }),
        ),
      },
    })

    render(
      <main>
        <JsonToTypesPage />
      </main>,
    )

    fireEvent.click(screen.getByRole("button", { name: "粘贴" }))

    const editor = screen.getByLabelText("JSON 或 JSON Schema 源码输入框") as HTMLTextAreaElement
    fireEvent.change(editor, { target: { value: '{"typed_after_paste": true}' } })
    expect(screen.getByTestId("generated-code-output")).toHaveTextContent(
      "typed_after_paste: boolean;",
    )

    await act(async () => {
      resolvePaste('{"stale_clipboard": 999}')
      await Promise.resolve()
    })

    expect(screen.getByTestId("generated-code-output")).toHaveTextContent(
      "typed_after_paste: boolean;",
    )
    expect(screen.getByTestId("generated-code-output")).not.toHaveTextContent("stale_clipboard")
  })
})
