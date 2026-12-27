import React from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import RealtimeStreamTesterPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { ToolRuntimeParamsProvider } from "@/components/tool-runtime-params"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/realtime-stream-tester",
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

function activateTab(tabElement: HTMLElement) {
  fireEvent.mouseDown(tabElement, { button: 0, ctrlKey: false })
  fireEvent.click(tabElement)
}

function renderInMain(node: React.ReactNode) {
  return render(<main>{node}</main>)
}

beforeEach(() => {
  window.history.replaceState(null, "", "/tools/realtime-stream-tester")
  window.localStorage.clear()
  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:stream-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:stream-test")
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
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  toolTransfers.clear()
})

describe("RealtimeStreamTesterPage", () => {
  it("supports ?feature= deep linking across all 3 tabs with exactly one data-primary-input per active tab", () => {
    const cases: Array<{ feature: string; expectedTabText: string }> = [
      { feature: "sse", expectedTabText: "AI 流式 SSE 调试" },
      { feature: "websocket", expectedTabText: "WebSocket 双向帧" },
      { feature: "playback", expectedTabText: "离线 SSE 日志回放" },
    ]

    for (const item of cases) {
      const { unmount } = renderInMain(
        <ToolRuntimeParamsProvider params={{ feature: item.feature }}>
          <RealtimeStreamTesterPage />
        </ToolRuntimeParamsProvider>,
      )

      const tab = screen.getByRole("tab", { name: item.expectedTabText })
      expect(tab).toHaveAttribute("data-state", "active")

      const primaryFields = document.querySelectorAll("[data-primary-input]")
      expect(primaryFields).toHaveLength(1)
      expect(findPrimaryField()).toBe(primaryFields[0])
      unmount()
    }
  })

  it("runs built-in offline Mock AI stream, aggregates reasoning + content, shows metrics, and keeps distinct SendToMenu sources", async () => {
    renderInMain(<RealtimeStreamTesterPage />)

    fireEvent.click(screen.getByRole("button", { name: /模拟离线 AI 流/ }))

    await waitFor(
      () => {
        expect(screen.getByText("流已结束")).toBeInTheDocument()
      },
      { timeout: 4000 },
    )

    expect(screen.getAllByText(/AI SSE Debugging Checklist/).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/SSE framing rules/).length).toBeGreaterThanOrEqual(1)

    expect(
      screen.getByRole("button", { name: /realtime-stream-tester-sse-content/ }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /realtime-stream-tester-sse-events/ }),
    ).toBeInTheDocument()
  })

  it("masks Authorization header by default, never writes it to localStorage, and wipes it on clear or tab switch", () => {
    renderInMain(<RealtimeStreamTesterPage />)

    const secretInput = document.querySelector('input[type="password"]') as HTMLInputElement
    expect(secretInput).not.toBeNull()

    fireEvent.change(secretInput, { target: { value: "Bearer sk-ephemeral-secret" } })
    expect(secretInput.value).toBe("Bearer sk-ephemeral-secret")
    expect(window.localStorage.length).toBe(0)

    // Toggle reveal
    fireEvent.click(screen.getByRole("button", { name: "显示密钥值" }))
    expect(secretInput.type).toBe("text")

    // Clear wipes secret header value
    fireEvent.click(screen.getByRole("button", { name: /清空并擦除密钥/ }))
    expect(secretInput.value).toBe("")
    expect(secretInput.type).toBe("password")

    // Also wipes secret header when switching away from SSE tab
    fireEvent.change(secretInput, { target: { value: "Bearer sk-temp-2" } })
    activateTab(screen.getByRole("tab", { name: "离线 SSE 日志回放" }))
    activateTab(screen.getByRole("tab", { name: "AI 流式 SSE 调试" }))
    const afterSwitchSecret = document.querySelector('input[type="password"]') as HTMLInputElement
    expect(afterSwitchSecret.value).toBe("")
  })

  it("rejects unsafe protocols in SSE and WebSocket tabs", async () => {
    renderInMain(<RealtimeStreamTesterPage />)

    const sseUrlInput = screen.getByLabelText("SSE 接口地址")
    fireEvent.change(sseUrlInput, { target: { value: "javascript:alert(1)" } })
    fireEvent.click(screen.getByRole("button", { name: /发起流式请求/ }))
    await waitFor(() => {
      expect(screen.getByText(/不支持的协议/)).toBeInTheDocument()
    })

    activateTab(screen.getByRole("tab", { name: "WebSocket 双向帧" }))
    const wsUrlInput = screen.getByLabelText("WebSocket 地址")
    fireEvent.change(wsUrlInput, { target: { value: "http://example.com/not-ws" } })
    fireEvent.click(screen.getByRole("button", { name: "连接" }))
    await waitFor(() => {
      expect(screen.getByText(/不支持的协议/)).toBeInTheDocument()
    })
  })

  it("connects WebSocket, exchanges JSON/Hex frames, revokes pending download Object URLs and closes socket on unmount", async () => {
    class FakeWebSocket {
      static OPEN = 1
      static CONNECTING = 0
      static CLOSED = 3
      readyState = FakeWebSocket.CONNECTING
      binaryType = "blob"
      protocol = ""
      closed = false
      sent: Array<string | Uint8Array> = []
      onopen: (() => void) | null = null
      onmessage: ((ev: MessageEvent) => void) | null = null
      onerror: (() => void) | null = null
      onclose: ((ev: CloseEvent) => void) | null = null
      constructor(public url: string) {}
      send(data: string | Uint8Array) {
        this.sent.push(data)
      }
      close() {
        this.closed = true
        this.readyState = FakeWebSocket.CLOSED
      }
    }

    let createdSocket: FakeWebSocket | null = null
    const FakeWsCtor = vi.fn(function (this: unknown, url: string) {
      createdSocket = new FakeWebSocket(url)
      return createdSocket
    }) as unknown as typeof WebSocket
    Object.assign(FakeWsCtor, { OPEN: 1, CONNECTING: 0, CLOSED: 3 })
    vi.stubGlobal("WebSocket", FakeWsCtor)

    const revokeSpy = vi.spyOn(URL, "revokeObjectURL")

    const { unmount } = renderInMain(
      <ToolRuntimeParamsProvider params={{ feature: "websocket" }}>
        <RealtimeStreamTesterPage />
      </ToolRuntimeParamsProvider>,
    )

    fireEvent.click(screen.getByRole("button", { name: "连接" }))
    expect(createdSocket).not.toBeNull()
    act(() => {
      createdSocket!.readyState = FakeWebSocket.OPEN
      createdSocket!.onopen?.()
    })

    await waitFor(() => {
      expect(screen.getByText("已连接")).toBeInTheDocument()
    })

    // Send JSON frame
    fireEvent.click(screen.getByRole("button", { name: /发送帧/ }))
    expect(createdSocket!.sent).toHaveLength(1)

    // Switch to Hex mode and send binary frame
    fireEvent.click(screen.getByRole("button", { name: "Hex 二进制" }))
    const composer = screen.getByPlaceholderText(/输入十六进制字节/)
    fireEvent.change(composer, { target: { value: "48 65 6C 6C 6F" } })
    fireEvent.click(screen.getByRole("button", { name: /发送帧/ }))
    expect(createdSocket!.sent).toHaveLength(2)

    await waitFor(() => {
      expect(screen.getByText(/Binary \(5 B\)/)).toBeInTheDocument()
    })

    expect(
      screen.getByRole("button", { name: /realtime-stream-tester-ws-log/ }),
    ).toBeInTheDocument()

    // Trigger JSON export then immediately unmount -> Object URL MUST be revoked synchronously
    fireEvent.click(screen.getByRole("button", { name: /导出 JSON/ }))
    unmount()
    expect(createdSocket!.closed).toBe(true)
    expect(revokeSpy).toHaveBeenCalledWith("blob:stream-test")
  })

  it("replays offline SSE sample with diagnostics, distinct SendToMenu sources, and handles incoming transfers safely", async () => {
    const id = toolTransfers.put(
      'data: {"model":"gpt-4o","choices":[{"delta":{"content":"Transferred chunk"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      "http-tester",
    )

    const { rerender } = renderInMain(
      <ToolRuntimeParamsProvider params={{ handoff: id }}>
        <RealtimeStreamTesterPage />
      </ToolRuntimeParamsProvider>,
    )

    await waitFor(() => {
      expect(screen.getAllByText(/Transferred chunk/).length).toBeGreaterThanOrEqual(1)
    })

    // Load error diagnostic sample
    fireEvent.click(screen.getByRole("button", { name: "示例：异常断流诊断" }))
    await waitFor(() => {
      expect(screen.getAllByText(/rate_limit_error/).length).toBeGreaterThanOrEqual(1)
    })

    expect(
      screen.getByRole("button", { name: /realtime-stream-tester-playback-content/ }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /realtime-stream-tester-playback-json/ }),
    ).toBeInTheDocument()

    // Illegal raw PDF Blob incoming transfer must be rejected and existing playback state preserved
    const badId = toolTransfers.put(
      new Blob(["%PDF-1.7"], { type: "application/pdf" }),
      "pdf-tool",
    )
    rerender(
      <main>
        <ToolRuntimeParamsProvider params={{ handoff: badId }}>
          <RealtimeStreamTesterPage />
        </ToolRuntimeParamsProvider>
      </main>,
    )

    await waitFor(() => {
      expect(screen.getAllByText(/rate_limit_error/).length).toBeGreaterThanOrEqual(1)
    })
  })

  it("shows Mixed Content warning for non-loopback ws:// on https: page and routes incoming wss:// URL to WebSocket tab", async () => {
    const originalLocation = window.location
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, protocol: "https:" },
    })

    try {
      const wsId = toolTransfers.put("wss://stream.example.com/live", "url-tool")
      renderInMain(
        <ToolRuntimeParamsProvider params={{ handoff: wsId }}>
          <RealtimeStreamTesterPage />
        </ToolRuntimeParamsProvider>,
      )

      await waitFor(() => {
        expect(screen.getByRole("tab", { name: "WebSocket 双向帧" })).toHaveAttribute(
          "data-state",
          "active",
        )
      })

      const wsInput = screen.getByLabelText("WebSocket 地址") as HTMLInputElement
      expect(wsInput.value).toBe("wss://stream.example.com/live")
      expect(screen.queryByText("浏览器 Mixed Content 安全拦截提示")).not.toBeInTheDocument()

      // Switch to non-loopback plain ws:// -> Mixed Content alert appears
      fireEvent.change(wsInput, { target: { value: "ws://stream.example.com/live" } })
      expect(screen.getByText("浏览器 Mixed Content 安全拦截提示")).toBeInTheDocument()

      // Switch to localhost ws:// -> Mixed Content alert disappears
      fireEvent.change(wsInput, { target: { value: "ws://127.0.0.1:8080/live" } })
      expect(screen.queryByText("浏览器 Mixed Content 安全拦截提示")).not.toBeInTheDocument()
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      })
    }
  })

  it("wipes sensitive Authorization headers and resets mask when leaving SSE tab via ?feature= deep link or useIncomingInput", async () => {
    const { rerender } = renderInMain(
      <ToolRuntimeParamsProvider params={{ feature: "sse" }}>
        <RealtimeStreamTesterPage />
      </ToolRuntimeParamsProvider>,
    )

    // 1) Fill & reveal secret header, then deep-link switch via ?feature=websocket -> back to ?feature=sse
    const secretInput1 = document.querySelector('input[type="password"]') as HTMLInputElement
    fireEvent.change(secretInput1, { target: { value: "Bearer sk-deeplink-secret" } })
    fireEvent.click(screen.getByRole("button", { name: "显示密钥值" }))
    expect(secretInput1.type).toBe("text")

    rerender(
      <main>
        <ToolRuntimeParamsProvider params={{ feature: "websocket" }}>
          <RealtimeStreamTesterPage />
        </ToolRuntimeParamsProvider>
      </main>,
    )
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "WebSocket 双向帧" })).toHaveAttribute(
        "data-state",
        "active",
      )
    })

    rerender(
      <main>
        <ToolRuntimeParamsProvider params={{ feature: "sse" }}>
          <RealtimeStreamTesterPage />
        </ToolRuntimeParamsProvider>
      </main>,
    )
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "AI 流式 SSE 调试" })).toHaveAttribute(
        "data-state",
        "active",
      )
    })
    const secretInputAfterDeepLink = document.querySelector(
      'input[type="password"]',
    ) as HTMLInputElement
    expect(secretInputAfterDeepLink).not.toBeNull()
    expect(secretInputAfterDeepLink.value).toBe("")

    // 2) Fill & reveal secret header again, then leave SSE tab via useIncomingInput (wss:// transfer)
    fireEvent.change(secretInputAfterDeepLink, { target: { value: "Bearer sk-handoff-secret" } })
    fireEvent.click(screen.getByRole("button", { name: "显示密钥值" }))
    expect(secretInputAfterDeepLink.type).toBe("text")

    const wsHandoffId = toolTransfers.put("wss://handoff.example.com/ws", "url-tool")
    rerender(
      <main>
        <ToolRuntimeParamsProvider params={{ feature: "sse", handoff: wsHandoffId }}>
          <RealtimeStreamTesterPage />
        </ToolRuntimeParamsProvider>
      </main>,
    )
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "WebSocket 双向帧" })).toHaveAttribute(
        "data-state",
        "active",
      )
    })

    activateTab(screen.getByRole("tab", { name: "AI 流式 SSE 调试" }))
    const secretInputAfterHandoff = document.querySelector(
      'input[type="password"]',
    ) as HTMLInputElement
    expect(secretInputAfterHandoff).not.toBeNull()
    expect(secretInputAfterHandoff.value).toBe("")
  })
})
