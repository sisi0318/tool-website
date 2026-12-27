import React from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import OpenApiWorkbenchPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { ToolRuntimeParamsProvider } from "@/components/tool-runtime-params"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

const pushMock = vi.fn()

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/openapi-workbench",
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
  pushMock.mockReset()
  toastMock.mockClear()
  window.history.replaceState(null, "", "/tools/openapi-workbench")

  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:openapi-workbench-test"),
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:openapi-workbench-test")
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
        readText: vi.fn().mockResolvedValue("openapi: 3.1.0\ninfo:\n  title: Clip\n  version: 1.0.0\npaths: {}\n"),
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

describe("OpenApiWorkbenchPage", () => {
  it("enforces unique data-primary-input in every active tab and distinct SendToMenu sources", async () => {
    render(
      <main>
        <OpenApiWorkbenchPage />
      </main>,
    )

    // Mode 1: Validate
    await waitFor(() => {
      expect(screen.getByTestId("validation-status-banner")).toBeInTheDocument()
    })
    const sourceEditor = screen.getByLabelText("OpenAPI 或 Swagger 契约源码输入框")
    expect(findPrimaryField(document)).toBe(sourceEditor)
    expect(document.querySelectorAll("[data-primary-input]").length).toBe(1)

    const getSendLabels = () =>
      screen
        .getAllByRole("button")
        .map((btn) => btn.getAttribute("aria-label") ?? "")
        .filter((label) => label.includes("继续处理"))

    expect(getSendLabels().some((l) => l.includes("OpenAPI 工作台 · 源契约文档"))).toBe(true)

    // Mode 2: Upgrade & Dereference
    fireEvent.click(screen.getByTestId("mode-tab-upgrade"))
    await waitFor(() => {
      expect(screen.getByTestId("run-upgrade-btn")).toBeInTheDocument()
    })
    expect(document.querySelectorAll("[data-primary-input]").length).toBe(1)

    fireEvent.click(screen.getByTestId("run-upgrade-btn"))
    await waitFor(() => {
      expect(screen.getByTestId("upgrade-summary-card")).toBeInTheDocument()
    })
    const upgradeLabels = getSendLabels()
    expect(new Set(upgradeLabels).size).toBe(upgradeLabels.length)
    expect(
      upgradeLabels.some((l) => l.includes("OpenAPI 工作台 · 升级后 OpenAPI 3.1 契约")),
    ).toBe(true)

    fireEvent.click(screen.getByTestId("run-deref-btn"))
    await waitFor(() => {
      expect(screen.getByTestId("deref-summary-card")).toBeInTheDocument()
    })
    const derefLabels = getSendLabels()
    expect(new Set(derefLabels).size).toBe(derefLabels.length)
    expect(
      derefLabels.some((l) => l.includes("OpenAPI 工作台 · $ref 展开后契约")),
    ).toBe(true)

    // Mode 3: Endpoints
    fireEvent.click(screen.getByTestId("mode-tab-endpoints"))
    await waitFor(() => {
      expect(screen.getByLabelText("检索 OpenAPI 接口端点")).toBeInTheDocument()
    })
    const searchInput = screen.getByLabelText("检索 OpenAPI 接口端点")
    expect(findPrimaryField(document)).toBe(searchInput)
    expect(document.querySelectorAll("[data-primary-input]").length).toBe(1)

    // Even when collapsible source editor is toggled open in endpoints mode, data-primary-input remains unique
    fireEvent.click(screen.getByRole("button", { name: "编辑源契约" }))
    await waitFor(() => {
      expect(screen.getByLabelText("OpenAPI 或 Swagger 契约源码输入框")).toBeInTheDocument()
    })
    expect(document.querySelectorAll("[data-primary-input]").length).toBe(1)
    expect(findPrimaryField(document)).toBe(searchInput)

    // Select POST /pets so both requestBody and responseBody SendToMenus render
    fireEvent.click(screen.getByTestId("endpoint-row-POST-/pets"))
    await waitFor(() => {
      expect(screen.getByTestId("open-json-to-types-req-btn")).toBeInTheDocument()
    })
    const endpointSendLabels = getSendLabels()
    expect(new Set(endpointSendLabels).size).toBe(endpointSendLabels.length)
    expect(endpointSendLabels.some((l) => l.includes("OpenAPI 工作台 · 端点 cURL 命令"))).toBe(true)
    expect(endpointSendLabels.some((l) => l.includes("OpenAPI 工作台 · 请求体示例 JSON"))).toBe(true)
    expect(endpointSendLabels.some((l) => l.includes("OpenAPI 工作台 · 响应体示例 JSON"))).toBe(true)
  })

  it("responds to ?feature= deep link via useToolRuntimeParams()", async () => {
    render(
      <ToolRuntimeParamsProvider params={{ feature: "endpoints" }}>
        <main>
          <OpenApiWorkbenchPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId("mode-tab-endpoints")).toHaveAttribute("data-state", "checked")
    })
    expect(screen.getByTestId("endpoint-curl-preview")).toBeInTheDocument()
  })

  it("upgrades Swagger 2.0 to OpenAPI 3.1, downloads file, and revokes Object URL synchronously on unmount", async () => {
    const { unmount } = render(
      <ToolRuntimeParamsProvider params={{ feature: "upgrade" }}>
        <main>
          <OpenApiWorkbenchPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId("run-upgrade-btn")).toBeInTheDocument()
    })

    fireEvent.click(screen.getByTestId("run-upgrade-btn"))
    await waitFor(() => {
      expect(screen.getByTestId("transform-output-textarea")).toBeInTheDocument()
    })
    const output = screen.getByTestId("transform-output-textarea") as HTMLTextAreaElement
    expect(output.value).toContain("3.1")

    fireEvent.click(screen.getByTestId("output-format-json"))
    await waitFor(() => {
      expect(output.value.trim().startsWith("{")).toBe(true)
    })

    fireEvent.click(screen.getByTestId("download-transform-btn"))
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)

    unmount()
    expect(revokeUrlSpy).toHaveBeenCalledWith("blob:openapi-workbench-test")
  })

  it("supports endpoint handoffs to curl-converter, http-tester, and json-to-types", async () => {
    render(
      <ToolRuntimeParamsProvider params={{ feature: "endpoints" }}>
        <main>
          <OpenApiWorkbenchPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId("endpoint-row-POST-/pets")).toBeInTheDocument()
    })
    fireEvent.click(screen.getByTestId("endpoint-row-POST-/pets"))

    fireEvent.click(screen.getByTestId("open-curl-converter-btn"))
    expect(pushMock).toHaveBeenCalledWith(expect.stringMatching(/^\/tools\/curl-converter#handoff=/))

    fireEvent.click(screen.getByTestId("open-http-tester-btn"))
    expect(pushMock).toHaveBeenCalledWith(expect.stringMatching(/^\/tools\/http-tester#handoff=/))

    fireEvent.click(screen.getByTestId("open-json-to-types-req-btn"))
    expect(pushMock).toHaveBeenCalledWith(expect.stringMatching(/^\/tools\/json-to-types#handoff=/))
  })

  it("rejects spoofed MIME incoming Blob via useIncomingInput without replacing existing valid contract", async () => {
    const fakePdfBlob = new Blob(["%PDF-1.7 fake content"], { type: "application/pdf" })
    const handoffId = toolTransfers.put(fakePdfBlob, "Spoofed Source")

    render(
      <ToolRuntimeParamsProvider params={{ handoff: handoffId }}>
        <main>
          <OpenApiWorkbenchPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    await waitFor(() => {
      expect(
        screen.getByText("不支持的文件类型（仅接受 .yaml / .yml / .json / 纯文本）"),
      ).toBeInTheDocument()
    })

    // Existing Swagger 2.0 sample remains intact!
    const editor = screen.getByLabelText("OpenAPI 或 Swagger 契约源码输入框") as HTMLTextAreaElement
    expect(editor.value).toContain("Petstore Legacy API")
  })

  it("loads valid incoming text via useIncomingInput and validates it", async () => {
    const incomingSpec = JSON.stringify(
      {
        openapi: "3.1.0",
        info: { title: "Transferred Spec API", version: "1.2.3" },
        paths: {
          "/health": {
            get: {
              summary: "Health check",
              responses: { "200": { description: "OK" } },
            },
          },
        },
      },
      null,
      2,
    )
    const handoffId = toolTransfers.put(incomingSpec, "JSON Tool")

    render(
      <ToolRuntimeParamsProvider params={{ handoff: handoffId }}>
        <main>
          <OpenApiWorkbenchPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    await waitFor(() => {
      const editor = screen.getByLabelText("OpenAPI 或 Swagger 契约源码输入框") as HTMLTextAreaElement
      expect(editor.value).toContain("Transferred Spec API")
    })
    await waitFor(() => {
      expect(screen.getByTestId("spec-version-badge")).toHaveTextContent("OpenAPI 3.1.0")
    })
  })

  it("rejects file upload with spoofed application/pdf MIME on .yaml extension", async () => {
    const { container } = render(
      <main>
        <OpenApiWorkbenchPage />
      </main>,
    )

    await waitFor(() => {
      expect(screen.getByTestId("validation-status-banner")).toBeInTheDocument()
    })

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    const spoofedFile = new File(["%PDF-1.7"], "malicious.yaml", { type: "application/pdf" })

    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [spoofedFile] } })
    })

    await waitFor(() => {
      expect(
        screen.getByText("不支持的文件类型（仅接受 .yaml / .yml / .json / 纯文本）"),
      ).toBeInTheDocument()
    })

    const editor = screen.getByLabelText("OpenAPI 或 Swagger 契约源码输入框") as HTMLTextAreaElement
    expect(editor.value).toContain("Petstore Legacy API")
  })
})
