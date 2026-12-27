import React from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import CurlConverterPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/curl-converter",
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
  window.history.replaceState(null, "", "/tools/curl-converter")

  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:curl-converter-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:curl-converter-test")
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

describe("CurlConverterPage", () => {
  it("enforces unique data-primary-input and distinct semantic SendToMenu sources", () => {
    render(
      <main>
        <CurlConverterPage />
      </main>,
    )

    const editor = screen.getByLabelText("cURL 命令源码输入框") as HTMLTextAreaElement
    expect(findPrimaryField(document)).toBe(editor)
    expect(document.querySelectorAll("[data-primary-input]").length).toBe(1)

    const sendButtons = screen
      .getAllByRole("button")
      .filter((btn) => (btn.getAttribute("aria-label") ?? "").includes("继续处理"))
    expect(sendButtons.length).toBe(4)
    const labels = sendButtons.map((btn) => btn.getAttribute("aria-label"))
    expect(new Set(labels).size).toBe(4)
    expect(labels.some((l) => l?.includes("cURL 转换器 · 原始 cURL 命令"))).toBe(true)
    expect(labels.some((l) => l?.includes("cURL 转换器 · 生成的请求代码"))).toBe(true)
    expect(labels.some((l) => l?.includes("cURL 转换器 · 解析出的请求 URL"))).toBe(true)
    expect(labels.some((l) => l?.includes("cURL 转换器 · 解析出的请求体"))).toBe(true)
  })

  it("switches all 12 language tabs, presets, options, copies and downloads", async () => {
    render(
      <main>
        <CurlConverterPage />
      </main>,
    )

    const output = () => screen.getByTestId("generated-code-output").textContent ?? ""
    const selectTab = (name: string) => {
      const tab = screen.getByRole("tab", { name })
      fireEvent.mouseDown(tab)
      fireEvent.click(tab)
    }

    // Default Bearer + JSON POST preset in JS (fetch)
    expect(screen.getByTestId("parsed-method-badge")).toHaveTextContent("POST")
    expect(output()).toContain("await fetch(")
    expect(output()).toContain("JSON.stringify(payload)")

    // Toggle Mask Secrets on
    const maskSwitch = screen.getByLabelText(/敏感凭据脱敏/)
    fireEvent.click(maskSwitch)
    await waitFor(() => {
      expect(output()).toContain("process.env.API_TOKEN")
      expect(output()).not.toContain("sk_live_9f8a7b6c5d4e3f2a1b")
      expect(screen.getByText(/已脱敏环境变量：API_TOKEN/)).toBeInTheDocument()
    })

    // Spot check remaining 11 language tabs
    const tabExpectations: Array<[string, string]> = [
      ["TS (fetch)", "const response: Response = await fetch("],
      ["Axios", "axios.request("],
      ["Python requests", "requests.post("],
      ["Python httpx", "httpx.post("],
      ["Go net/http", "http.NewRequest("],
      ["Rust reqwest", "reqwest::Client"],
      ["Java HttpClient", "HttpClient.newBuilder()"],
      ["C# HttpClient", "HttpRequestMessage"],
      ["PHP cURL", "curl_setopt_array"],
      ["Ruby Net::HTTP", "Net::HTTP::Post"],
      ["HTTP / HTTPie", "POST /v2/orders"],
    ]

    for (const [tabName, expectedSnippet] of tabExpectations) {
      selectTab(tabName)
      await waitFor(() => {
        expect(output()).toContain(expectedSnippet)
      })
    }

    // Toggle HTTPie CLI sub-mode on HTTP / HTTPie tab
    fireEvent.click(screen.getByRole("radio", { name: "HTTPie CLI" }))
    await waitFor(() => {
      expect(output()).toContain("http --follow POST")
      expect(screen.getByRole("button", { name: "下载 .sh" })).toBeInTheDocument()
    })

    // Download & Copy
    fireEvent.click(screen.getByRole("button", { name: "下载 .sh" }))
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "已下载 request.sh" }),
    )

    fireEvent.click(screen.getByRole("button", { name: "复制代码" }))
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(output())
    })

    // Switch through remaining presets and verify summary breakdown
    fireEvent.click(screen.getByRole("button", { name: "Multipart 文件上传" }))
    expect(screen.getByText("Multipart 表单字段（3）")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "-G 查询 + Cookie" }))
    expect(screen.getByTestId("parsed-method-badge")).toHaveTextContent("GET")
    expect(screen.getByText("Cookies（2）")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Windows CMD (^)" }))
    expect(screen.getByText("已识别：Windows CMD")).toBeInTheDocument()
  })

  it("displays unclosed quote location error and structured warnings for unknown flags", () => {
    render(
      <main>
        <CurlConverterPage />
      </main>,
    )

    const editor = screen.getByLabelText("cURL 命令源码输入框")
    fireEvent.change(editor, { target: { value: "curl 'https://api.example.com" } })
    expect(screen.getByText("引号未闭合")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "定位" })).toBeInTheDocument()

    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    fireEvent.change(editor, {
      target: { value: "curl -m bad1 -m bad2 --mystery-opt --mystery-opt https://api.example.com/v1" },
    })
    expect(screen.getByTestId("parse-warnings")).toHaveTextContent("--mystery-opt")
    expect(screen.getByTestId("parse-warnings").querySelectorAll("li").length).toBe(4)
    expect(
      consoleErrorSpy.mock.calls.some((args) =>
        args.some((arg) => typeof arg === "string" && arg.includes("same key")),
      ),
    ).toBe(false)
    consoleErrorSpy.mockRestore()
  })

  it("unpacks incoming text and .sh File transfers via useIncomingInput", async () => {
    const incomingCurl = "curl -X DELETE https://api.example.com/v1/sessions/42"
    const textId = toolTransfers.put(incomingCurl, "http-tester")
    window.history.replaceState(null, "", `/tools/curl-converter#handoff=${textId}`)

    render(
      <main>
        <CurlConverterPage />
      </main>,
    )

    await waitFor(() => {
      expect(screen.getByTestId("parsed-method-badge")).toHaveTextContent("DELETE")
      expect(screen.getByTestId("parsed-url")).toHaveTextContent(
        "https://api.example.com/v1/sessions/42",
      )
    })

    // Incoming .sh File via hashchange
    const shBytes = new TextEncoder().encode("curl -X PUT https://api.example.com/v1/profile -d 'ok=1'")
    const shFile = new File([shBytes], "req.sh", { type: "text/plain" })
    Object.defineProperty(shFile, "arrayBuffer", {
      value: async () => shBytes.buffer,
    })
    const fileId = toolTransfers.put(shFile, "upstream-sh")
    act(() => {
      window.history.replaceState(null, "", `/tools/curl-converter#handoff=${fileId}`)
      window.dispatchEvent(new HashChangeEvent("hashchange"))
    })

    await waitFor(() => {
      expect(screen.getByTestId("parsed-method-badge")).toHaveTextContent("PUT")
      expect(screen.getByTestId("parsed-url")).toHaveTextContent(
        "https://api.example.com/v1/profile",
      )
    })
  })

  it("discards stale async file loads when the user edits input before read finishes", async () => {
    let resolveSlowFile!: (buf: ArrayBuffer) => void
    const slowFile = new File(["stale"], "slow.sh", { type: "text/plain" })
    Object.defineProperty(slowFile, "arrayBuffer", {
      value: () =>
        new Promise<ArrayBuffer>((resolve) => {
          resolveSlowFile = resolve
        }),
    })

    const { container } = render(
      <main>
        <CurlConverterPage />
      </main>,
    )

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(fileInput, { target: { files: [slowFile] } })

    const editor = screen.getByLabelText("cURL 命令源码输入框") as HTMLTextAreaElement
    fireEvent.change(editor, { target: { value: "curl https://fresh.example.com/api" } })
    expect(screen.getByTestId("parsed-url")).toHaveTextContent("https://fresh.example.com/api")

    await act(async () => {
      resolveSlowFile(new TextEncoder().encode("curl https://stale.example.com/old").buffer)
      await Promise.resolve()
    })

    expect(screen.getByTestId("parsed-url")).toHaveTextContent("https://fresh.example.com/api")
    expect(screen.getByTestId("parsed-url")).not.toHaveTextContent("stale.example.com")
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
        <CurlConverterPage />
      </main>,
    )

    fireEvent.click(screen.getByRole("button", { name: "粘贴" }))

    const editor = screen.getByLabelText("cURL 命令源码输入框") as HTMLTextAreaElement
    fireEvent.change(editor, { target: { value: "curl https://typed.example.com/now" } })
    expect(screen.getByTestId("parsed-url")).toHaveTextContent("https://typed.example.com/now")

    await act(async () => {
      resolvePaste("curl https://stale-clipboard.example.com/late")
      await Promise.resolve()
    })

    expect(screen.getByTestId("parsed-url")).toHaveTextContent("https://typed.example.com/now")
    expect(screen.getByTestId("parsed-url")).not.toHaveTextContent("stale-clipboard.example.com")
  })
})
