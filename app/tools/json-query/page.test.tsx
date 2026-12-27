import React from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import JsonQueryPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { ToolRuntimeParamsProvider } from "@/components/tool-runtime-params"
import { JsonQueryError, type JsonQueryResult } from "@/lib/json-query-tools"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

const executeJsonQueryMock = vi.fn()

vi.mock("@/lib/json-query-client", () => ({
  executeJsonQuery: (...args: unknown[]) => executeJsonQueryMock(...args),
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/json-query",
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

let revokeUrlSpy: ReturnType<typeof vi.fn<(url: string) => void>>

beforeEach(() => {
  executeJsonQueryMock.mockReset()
  toastMock.mockClear()
  window.history.replaceState(null, "", "/tools/json-query")

  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:json-query-test"),
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:json-query-test")
  }

  revokeUrlSpy = vi.fn<(url: string) => void>()
  if (typeof URL.revokeObjectURL !== "function") {
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: revokeUrlSpy,
    })
  } else {
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url: string) => revokeUrlSpy(url))
  }

  if (!navigator.clipboard) {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
        readText: vi.fn().mockResolvedValue('{"fromClipboard":true}'),
      },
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

function selectRadio(el: HTMLElement) {
  fireEvent.click(el)
}

describe("JsonQueryPage", () => {
  it("enforces unique data-primary-input and 3 engine-distinct SendToMenu sources", async () => {
    render(
      <main>
        <JsonQueryPage />
      </main>,
    )

    const editor = screen.getByLabelText("JSON 或 NDJSON 源数据输入框") as HTMLTextAreaElement
    expect(findPrimaryField(document)).toBe(editor)
    expect(document.querySelectorAll("[data-primary-input]").length).toBe(1)

    const getSendLabels = () =>
      screen
        .getAllByRole("button")
        .map((btn) => btn.getAttribute("aria-label") ?? "")
        .filter((label) => label.includes("继续处理"))

    const jqLabels = getSendLabels()
    expect(jqLabels.some((l) => l.includes("JSON 查询沙盒 · 原始输入数据"))).toBe(true)
    expect(jqLabels.some((l) => l.includes("JSON 查询沙盒 · jq 查询结果"))).toBe(true)

    selectRadio(screen.getByTestId("engine-tab-jsonata"))
    await waitFor(() => {
      const labels = getSendLabels()
      expect(labels.some((l) => l.includes("JSON 查询沙盒 · JSONata 重塑结果"))).toBe(true)
    })

    selectRadio(screen.getByTestId("engine-tab-jsonpath"))
    await waitFor(() => {
      const labels = getSendLabels()
      expect(labels.some((l) => l.includes("JSON 查询沙盒 · JSONPath 提取结果"))).toBe(true)
    })
  })

  it("responds to ?feature= deep link via useToolRuntimeParams()", async () => {
    render(
      <ToolRuntimeParamsProvider params={{ feature: "jsonpath" }}>
        <main>
          <JsonQueryPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId("engine-tab-jsonpath")).toHaveAttribute("data-state", "checked")
    })
    expect(screen.getByText("已禁用任意 JS eval 执行")).toBeInTheDocument()
  })

  it("executes query, renders metrics/output/pointers, invalidates stale result on input edit, and revokes download URLs on unmount", async () => {
    const mockJpResult: JsonQueryResult = {
      engine: "jsonpath",
      formattedText: '[\n  "payment-worker-5f4c8d9c7-p9v2z"\n]',
      rawText: '["payment-worker-5f4c8d9c7-p9v2z"]',
      isRawOutput: false,
      itemCount: 1,
      outputBytes: 38,
      elapsedMs: 4,
      engineVersion: "jsonpath-plus 11.3 (safe)",
      pointers: [
        {
          pointer: "/items/1/metadata/name",
          path: "$['items'][1]['metadata']['name']",
          value: "payment-worker-5f4c8d9c7-p9v2z",
        },
      ],
    }
    executeJsonQueryMock.mockResolvedValue(mockJpResult)

    const { unmount } = render(
      <ToolRuntimeParamsProvider params={{ feature: "jsonpath" }}>
        <main>
          <JsonQueryPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId("engine-tab-jsonpath")).toHaveAttribute("data-state", "checked")
    })

    fireEvent.click(screen.getByTestId("run-query-btn"))

    await waitFor(() => {
      expect(screen.getByTestId("query-result-output")).toHaveTextContent(
        "payment-worker-5f4c8d9c7-p9v2z",
      )
    })
    expect(screen.getByTestId("result-elapsed")).toHaveTextContent("4 ms")
    expect(screen.getByTestId("result-items")).toHaveTextContent("1 项")

    // Switch to Pointer list view
    fireEvent.click(screen.getByRole("radio", { name: "Pointer 列表" }))
    expect(screen.getByTestId("jsonpath-pointers-table")).toHaveTextContent(
      "/items/1/metadata/name",
    )

    // Trigger download and verify unmount synchronously revokes pending Object URL
    fireEvent.click(screen.getByRole("button", { name: "下载 .json" }))
    expect(revokeUrlSpy).not.toHaveBeenCalled()

    // Editing input invalidates stale result immediately
    const editor = screen.getByLabelText("JSON 或 NDJSON 源数据输入框")
    fireEvent.change(editor, { target: { value: '{"updated":true}' } })
    expect(screen.queryByTestId("query-result-output")).not.toBeInTheDocument()

    unmount()
    expect(revokeUrlSpy).toHaveBeenCalledWith("blob:json-query-test")
  })

  it("cancels an in-flight worker query cleanly via AbortSignal and displays cancelled banner", async () => {
    let capturedSignal: AbortSignal | undefined
    executeJsonQueryMock.mockImplementation(
      (_req: unknown, ctx?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          capturedSignal = ctx?.signal
          ctx?.signal?.addEventListener("abort", () => {
            reject(new JsonQueryError("cancelled"))
          })
        }),
    )

    render(
      <main>
        <JsonQueryPage />
      </main>,
    )

    fireEvent.click(screen.getByTestId("run-query-btn"))

    await waitFor(() => {
      expect(screen.getByTestId("cancel-query-btn")).toBeInTheDocument()
    })

    fireEvent.click(screen.getByTestId("cancel-query-btn"))
    expect(capturedSignal?.aborted).toBe(true)
    await waitFor(() => {
      expect(screen.getByText("已终止后台查询")).toBeInTheDocument()
    })
  })

  it("rejects spoofed MIME file uploads without overwriting valid existing input", async () => {
    render(
      <main>
        <JsonQueryPage />
      </main>,
    )

    const editor = screen.getByLabelText("JSON 或 NDJSON 源数据输入框") as HTMLTextAreaElement
    const originalValue = editor.value
    expect(originalValue).toContain("PodList")

    const spoofedFile = new File(["%PDF-1.7 fake"], "spoofed.json", {
      type: "application/pdf",
    })
    const fileInput = screen.getByTestId("json-file-input") as HTMLInputElement
    fireEvent.change(fileInput, { target: { files: [spoofedFile] } })

    await waitFor(() => {
      expect(screen.getByTestId("query-error-alert")).toHaveTextContent(
        "不支持的文件类型（仅接受 JSON / NDJSON / 纯文本）",
      )
    })
    // Existing valid input must remain intact
    expect(editor.value).toBe(originalValue)
  })

  it("handles useIncomingInput transfer.value safely and rejects invalid incoming Blobs", async () => {
    const validId = toolTransfers.put({ incoming: 42 }, "upstream-json")

    const { rerender } = render(
      <ToolRuntimeParamsProvider params={{ handoff: validId }}>
        <main>
          <JsonQueryPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    const editor = screen.getByLabelText("JSON 或 NDJSON 源数据输入框") as HTMLTextAreaElement
    await waitFor(() => {
      expect(editor.value).toContain('"incoming": 42')
    })

    // Incoming invalid PDF Blob must be rejected without clobbering existing input
    const badBlob = new Blob(["%PDF-1.7"], { type: "application/pdf" })
    const badId = toolTransfers.put(badBlob, "upstream-pdf", undefined, "report.pdf")
    await act(async () => {
      rerender(
        <ToolRuntimeParamsProvider params={{ handoff: badId }}>
          <main>
            <JsonQueryPage />
          </main>
        </ToolRuntimeParamsProvider>,
      )
    })

    await waitFor(() => {
      expect(screen.getByTestId("query-error-alert")).toHaveTextContent(
        "不支持的文件类型（仅接受 JSON / NDJSON / 纯文本）",
      )
    })
    expect(editor.value).toContain('"incoming": 42')
  })

  it("renders jq stderr syntax errors clearly and discards stale errors when switching engine", async () => {
    executeJsonQueryMock.mockRejectedValueOnce(
      new JsonQueryError("syntaxError", "jq: error: syntax error, unexpected '(' at line 1"),
    )

    render(
      <main>
        <JsonQueryPage />
      </main>,
    )

    fireEvent.click(screen.getByTestId("run-query-btn"))

    await waitFor(() => {
      const alert = screen.getByTestId("query-error-alert")
      expect(alert).toHaveTextContent("查询表达式语法错误")
      expect(alert).toHaveTextContent("jq: error: syntax error, unexpected '(' at line 1")
    })

    // Switching engine clears stale error banner cleanly
    selectRadio(screen.getByTestId("engine-tab-jsonata"))
    await waitFor(() => {
      expect(screen.queryByTestId("query-error-alert")).not.toBeInTheDocument()
    })
  })

  it("applies recipe flags (e.g. -r raw output) when clicking a curated recipe chip", async () => {
    executeJsonQueryMock.mockResolvedValue({
      engine: "jq",
      formattedText: "registry.internal/api-gateway:2.14.3\nenvoyproxy/envoy:v1.31.2",
      rawText: "registry.internal/api-gateway:2.14.3\nenvoyproxy/envoy:v1.31.2",
      isRawOutput: true,
      itemCount: 2,
      outputBytes: 61,
      elapsedMs: 5,
      engineVersion: "jq-1.8.2",
    } satisfies JsonQueryResult)

    render(
      <main>
        <JsonQueryPage />
      </main>,
    )

    fireEvent.click(screen.getByRole("button", { name: "提取全部镜像名 (-r)" }))

    await waitFor(() => {
      expect(executeJsonQueryMock).toHaveBeenCalledWith(
        expect.objectContaining({
          engine: "jq",
          expression: ".items[].spec.containers[].image",
          jqFlags: expect.objectContaining({ rawOutput: true }),
        }),
        expect.any(Object),
      )
    })
    expect(screen.getByTestId("query-result-output")).toHaveTextContent(
      "registry.internal/api-gateway:2.14.3",
    )
  })
})
