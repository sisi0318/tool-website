import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  REALTIME_STREAM_LIMITS,
  RealtimeStreamError,
  SAMPLE_PLAYBACK_TRANSCRIPTS,
  SSE_PRESETS,
  buildMockSseChunks,
  bytesToHexDump,
  clearSensitiveHeaderValues,
  createPresetHeaderEntries,
  createSseStreamAggregator,
  detectMixedContentWarning,
  exportSseSnapshotAsJson,
  exportSseSnapshotAsMarkdown,
  exportWsFramesAsJson,
  exportWsFramesAsNdjson,
  extractAiStreamDelta,
  filterSseEvents,
  filterWsFrames,
  formatByteSize,
  formatDurationMs,
  formatJsonPayload,
  isLoopbackHost,
  isSensitiveHeaderName,
  parseHexPayload,
  parseSseTranscript,
  redactHeadersForExport,
  sanitizeHeadersForRequest,
  stripUrlCredentials,
  unwrapIncomingStreamInput,
  validatePlaybackTextFile,
  validateSseUrl,
  validateWebSocketUrl,
  validateWsSubprotocols,
  type WsFrameRecord,
} from "./realtime-stream-tester-tools"
import {
  WebSocketDebugClient,
  runLiveSseStream,
  runMockSseStream,
} from "./realtime-stream-tester-client"
import * as zhNamespaceModule from "./translations/zh-namespaces/realtimeStreamTester"
import { zhRealtimeStreamTester } from "./translations/zh-namespaces/realtimeStreamTester"
import {
  enRealtimeStreamTester,
  enRealtimeStreamTesterToolMeta,
} from "./translations/en-namespaces/realtimeStreamTester"

function extractPlaceholders(value: string): string[] {
  return Array.from(value.matchAll(/\{[a-zA-Z0-9_]+\}/g), (match) => match[0]).sort()
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("i18n alignment for realtimeStreamTester", () => {
  it("exports only zhRealtimeStreamTester from zh-namespaces and aligns 100% keys and placeholders with enRealtimeStreamTester", () => {
    expect(Object.keys(zhNamespaceModule)).toEqual(["zhRealtimeStreamTester"])
    expect(enRealtimeStreamTesterToolMeta.name.trim()).not.toBe("")
    expect(enRealtimeStreamTesterToolMeta.description.trim()).not.toBe("")

    const zhKeys = Object.keys(zhRealtimeStreamTester).sort()
    const enKeys = Object.keys(enRealtimeStreamTester).sort()
    expect(zhKeys).toEqual(enKeys)

    for (const key of zhKeys) {
      const zhVal = zhRealtimeStreamTester[key as keyof typeof zhRealtimeStreamTester]
      const enVal = enRealtimeStreamTester[key as keyof typeof enRealtimeStreamTester]
      expect(zhVal.trim(), `zh.${key} is empty`).not.toBe("")
      expect(enVal.trim(), `en.${key} is empty`).not.toBe("")
      expect(
        extractPlaceholders(zhVal),
        `placeholder mismatch for key "${key}"`,
      ).toEqual(extractPlaceholders(enVal))
    }
  })

  it("covers every literal t() key used in app/tools/realtime-stream-tester/page.tsx", () => {
    const pageSource = readFileSync(
      join(process.cwd(), "app/tools/realtime-stream-tester/page.tsx"),
      "utf8",
    )
    const missing: string[] = []
    for (const match of pageSource.matchAll(/(?<![\w.$])t\(\s*["']([\w.]+)["']\s*\)/g)) {
      const key = match[1]
      if (!(key in zhRealtimeStreamTester) || !(key in enRealtimeStreamTester)) {
        missing.push(key)
      }
    }
    expect(missing).toEqual([])
  })
})

describe("URL, protocol, Mixed Content and header security guards", () => {
  it("strictly validates SSE http/https URLs and rejects unsafe schemes", () => {
    expect(validateSseUrl("https://api.openai.com/v1/chat/completions").protocol).toBe("https:")
    expect(validateSseUrl("http://localhost:11434/api/chat").protocol).toBe("http:")

    for (const bad of [
      "",
      "   ",
      "javascript:alert(1)",
      "data:text/event-stream,data:hi",
      "file:///etc/passwd",
      "ws://localhost:8080/ws",
      "wss://echo.websocket.events",
      "https://example.com/\nheader",
    ]) {
      expect(() => validateSseUrl(bad), `should reject ${bad}`).toThrow(RealtimeStreamError)
    }
  })

  it("strictly validates WebSocket ws/wss URLs and rejects unsafe schemes", () => {
    expect(validateWebSocketUrl("wss://echo.websocket.events").protocol).toBe("wss:")
    expect(validateWebSocketUrl("ws://127.0.0.1:8787/stream").protocol).toBe("ws:")

    for (const bad of [
      "",
      "https://example.com",
      "http://localhost:8080",
      "javascript:alert(1)",
      "data:text/plain,abc",
      "file:///tmp/socket",
    ]) {
      expect(() => validateWebSocketUrl(bad), `should reject ${bad}`).toThrow(RealtimeStreamError)
    }
  })

  it("detects browser Mixed Content ws:// on https: pages except loopback hosts", () => {
    expect(isLoopbackHost("localhost")).toBe(true)
    expect(isLoopbackHost("127.0.0.1")).toBe(true)
    expect(isLoopbackHost("127.0.0.42")).toBe(true)
    expect(isLoopbackHost("::1")).toBe(true)
    expect(isLoopbackHost("[::1]")).toBe(true)
    expect(isLoopbackHost("app.localhost")).toBe(true)
    expect(isLoopbackHost("api.example.com")).toBe(false)

    expect(detectMixedContentWarning("ws://api.example.com/ws", "https:").isMixedContent).toBe(true)
    expect(detectMixedContentWarning("ws://localhost:8080/ws", "https:").isMixedContent).toBe(false)
    expect(detectMixedContentWarning("ws://127.0.0.1:8080/ws", "https:").isMixedContent).toBe(false)
    expect(detectMixedContentWarning("ws://[::1]:8080/ws", "https:").isMixedContent).toBe(false)
    expect(detectMixedContentWarning("wss://api.example.com/ws", "https:").isMixedContent).toBe(false)
    expect(detectMixedContentWarning("ws://api.example.com/ws", "http:").isMixedContent).toBe(false)
  })

  it("validates WebSocket subprotocols and rejects invalid or duplicate entries", () => {
    expect(validateWsSubprotocols("")).toEqual([])
    expect(validateWsSubprotocols("graphql-ws, chat.v1")).toEqual(["graphql-ws", "chat.v1"])
    expect(() => validateWsSubprotocols("graphql-ws, graphql-ws")).toThrow(RealtimeStreamError)
    expect(() => validateWsSubprotocols("bad protocol")).toThrow(RealtimeStreamError)
  })

  it("sanitizes, redacts, and wipes sensitive Authorization and API key headers", () => {
    expect(isSensitiveHeaderName("Authorization")).toBe(true)
    expect(isSensitiveHeaderName("x-api-key")).toBe(true)
    expect(isSensitiveHeaderName("x-goog-api-key")).toBe(true)
    expect(isSensitiveHeaderName("Content-Type")).toBe(false)

    const headers = createPresetHeaderEntries("openai")
    headers[2].value = "Bearer sk-secret-123"

    const sanitized = sanitizeHeadersForRequest(headers)
    expect(sanitized.Authorization).toBe("Bearer sk-secret-123")

    const redacted = redactHeadersForExport(headers)
    expect(redacted.find((h) => h.key === "Authorization")?.value).toBe("[REDACTED]")
    expect(redacted.find((h) => h.key === "Content-Type")?.value).toBe("application/json")

    const wiped = clearSensitiveHeaderValues(headers)
    expect(wiped.find((h) => h.key === "Authorization")?.value).toBe("")
    expect(wiped.find((h) => h.key === "Content-Type")?.value).toBe("application/json")

    expect(() =>
      sanitizeHeadersForRequest([
        { id: "1", key: "Bad Header", value: "ok", enabled: true },
      ]),
    ).toThrow(RealtimeStreamError)

    expect(() =>
      sanitizeHeadersForRequest([
        { id: "1", key: "X-Test", value: "line1\r\nInjected: 1", enabled: true },
      ]),
    ).toThrow(RealtimeStreamError)

    expect(stripUrlCredentials("https://user:pass@api.example.com/v1/stream")).toBe(
      "https://api.example.com/v1/stream",
    )
  })
})

describe("AI SSE delta extraction, aggregation and offline playback", () => {
  it("extracts OpenAI Chat Completions, reasoning_content, usage and [DONE]", () => {
    const r = extractAiStreamDelta(
      JSON.stringify({
        model: "deepseek-r1",
        choices: [{ index: 0, delta: { reasoning_content: "Thinking..." }, finish_reason: null }],
      }),
    )
    expect(r.format).toBe("openai")
    expect(r.reasoningDelta).toBe("Thinking...")
    expect(r.contentDelta).toBe("")

    const c = extractAiStreamDelta(
      JSON.stringify({
        model: "deepseek-r1",
        choices: [{ index: 0, delta: { content: "Answer" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
      }),
    )
    expect(c.contentDelta).toBe("Answer")
    expect(c.isDone).toBe(true)
    expect(c.usage).toEqual({ inputTokens: 10, outputTokens: 20, totalTokens: 30 })

    expect(extractAiStreamDelta("[DONE]").isDone).toBe(true)
  })

  it("extracts Anthropic thinking_delta, text_delta, message_delta and message_stop", () => {
    const think = extractAiStreamDelta(
      JSON.stringify({
        type: "content_block_delta",
        index: 0,
        delta: { type: "thinking_delta", thinking: "Step A" },
      }),
      "content_block_delta",
    )
    expect(think.format).toBe("anthropic")
    expect(think.reasoningDelta).toBe("Step A")

    const text = extractAiStreamDelta(
      JSON.stringify({
        type: "content_block_delta",
        index: 1,
        delta: { type: "text_delta", text: "Hello" },
      }),
      "content_block_delta",
    )
    expect(text.contentDelta).toBe("Hello")

    const stop = extractAiStreamDelta(JSON.stringify({ type: "message_stop" }), "message_stop")
    expect(stop.isDone).toBe(true)
  })

  it("extracts Gemini thought/text parts and Ollama chat/thinking chunks", () => {
    const gemini = extractAiStreamDelta(
      JSON.stringify({
        modelVersion: "gemini-2.5-flash",
        candidates: [
          {
            content: {
              parts: [
                { thought: true, text: "Plan " },
                { text: "Result" },
              ],
            },
            finishReason: "STOP",
          },
        ],
        usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 7, totalTokenCount: 12 },
      }),
    )
    expect(gemini.format).toBe("gemini")
    expect(gemini.reasoningDelta).toBe("Plan ")
    expect(gemini.contentDelta).toBe("Result")
    expect(gemini.isDone).toBe(true)
    expect(gemini.usage?.totalTokens).toBe(12)

    const ollama = extractAiStreamDelta(
      JSON.stringify({
        model: "llama3.2",
        message: { role: "assistant", thinking: "ponder", content: "hi" },
        done: true,
        prompt_eval_count: 11,
        eval_count: 13,
      }),
    )
    expect(ollama.format).toBe("ollama")
    expect(ollama.reasoningDelta).toBe("ponder")
    expect(ollama.contentDelta).toBe("hi")
    expect(ollama.isDone).toBe(true)
    expect(ollama.usage?.totalTokens).toBe(24)
  })

  it("computes TTFT, throughput, bounded event retention and exports with redacted secrets", () => {
    const agg = createSseStreamAggregator()
    agg.addBytes(120)
    agg.pushEvent(
      { data: JSON.stringify({ model: "gpt-4o", choices: [{ delta: { role: "assistant" } }] }) },
      40,
    )
    agg.pushEvent(
      { data: JSON.stringify({ model: "gpt-4o", choices: [{ delta: { content: "Hello " } }] }) },
      125,
    )
    agg.pushEvent(
      { data: JSON.stringify({ model: "gpt-4o", choices: [{ delta: { content: "World" }, finish_reason: "stop" }] }) },
      250,
    )
    agg.pushEvent({ data: "[DONE]" }, 260)

    const snap = agg.finalize(500)
    expect(snap.metrics.ttftMs).toBe(125)
    expect(snap.metrics.totalMs).toBe(500)
    expect(snap.content).toBe("Hello World")
    expect(snap.metrics.charsPerSecond).toBe(22)
    expect(snap.completed).toBe(true)

    const headers = createPresetHeaderEntries("openai")
    headers[2].value = "Bearer top-secret"
    const exportedJson = exportSseSnapshotAsJson(snap, {
      endpoint: "https://user:pw@api.openai.com/v1/chat/completions",
      method: "POST",
      headers,
    })
    expect(exportedJson).not.toContain("top-secret")
    expect(exportedJson).not.toContain("user:pw")
    expect(exportedJson).toContain("[REDACTED]")

    const md = exportSseSnapshotAsMarkdown(snap, {
      endpoint: SSE_PRESETS.openai.url,
      method: "POST",
    })
    expect(md).toContain("Hello World")
    expect(md).toContain("125 ms")
  })

  it("parses offline SSE transcripts, Ollama NDJSON, HAR JSON and reports diagnostics", () => {
    const openaiSnap = parseSseTranscript(SAMPLE_PLAYBACK_TRANSCRIPTS["openai-reasoning"])
    expect(openaiSnap.detectedFormat).toBe("openai")
    expect(openaiSnap.reasoning).toContain("SSE framing rules")
    expect(openaiSnap.content).toContain("AI SSE Debugging Checklist")
    expect(openaiSnap.completed).toBe(true)
    expect(openaiSnap.retryMs).toBe(3000)
    expect(openaiSnap.comments).toHaveLength(1)

    const errSnap = parseSseTranscript(SAMPLE_PLAYBACK_TRANSCRIPTS["error-diagnostic"])
    expect(errSnap.streamError).toContain("rate_limit_error")
    expect(errSnap.diagnostics.some((d) => d.code === "malformedJson")).toBe(true)
    expect(errSnap.diagnostics.some((d) => d.code === "streamError")).toBe(true)
    expect(errSnap.diagnostics.some((d) => d.code === "missingTerminator")).toBe(true)

    // Ollama NDJSON
    const ndjson = [
      JSON.stringify({ model: "qwen2.5", message: { content: "Hi " }, done: false }),
      JSON.stringify({ model: "qwen2.5", message: { content: "Ollama" }, done: true }),
    ].join("\n")
    const ndjsonSnap = parseSseTranscript(ndjson)
    expect(ndjsonSnap.detectedFormat).toBe("ollama")
    expect(ndjsonSnap.content).toBe("Hi Ollama")
    expect(ndjsonSnap.diagnostics.some((d) => d.code === "ndjsonDetected")).toBe(true)

    // HAR JSON auto extraction
    const harJson = JSON.stringify({
      log: {
        entries: [
          {
            response: {
              content: {
                mimeType: "text/event-stream",
                text: SAMPLE_PLAYBACK_TRANSCRIPTS["anthropic-thinking"],
              },
            },
          },
        ],
      },
    })
    const harSnap = parseSseTranscript(harJson)
    expect(harSnap.detectedFormat).toBe("anthropic")
    expect(harSnap.reasoning).toContain("Step 1")
    expect(harSnap.content).toContain("SSE vs WebSocket")
    expect(harSnap.diagnostics.some((d) => d.code === "harExtracted")).toBe(true)

    expect(() => parseSseTranscript("   ")).toThrow(RealtimeStreamError)
  })
})

describe("WebSocket hex codec, filters, exports and incoming transfer validation", () => {
  it("encodes/decodes Hex payloads and formats JSON cleanly", () => {
    const bytes = parseHexPayload("0x48 65:6C-6C,6F")
    expect(Array.from(bytes)).toEqual([0x48, 0x65, 0x6c, 0x6c, 0x6f])
    expect(bytesToHexDump(bytes).hex).toBe("48 65 6C 6C 6F")

    expect(() => parseHexPayload("ABC")).toThrow(RealtimeStreamError)
    expect(() => parseHexPayload("ZZ")).toThrow(RealtimeStreamError)
    expect(formatJsonPayload("{\"a\":1}").valid).toBe(true)
    expect(formatJsonPayload("{bad").valid).toBe(false)
    expect(formatByteSize(1536)).toBe("1.5 KB")
    expect(formatDurationMs(1250)).toBe("1.25 s")
  })

  it("filters events/frames and exports JSON/NDJSON", () => {
    const snap = parseSseTranscript(SAMPLE_PLAYBACK_TRANSCRIPTS["error-diagnostic"])
    const errOnly = filterSseEvents(snap.events, { eventType: "all", query: "", onlyErrors: true })
    expect(errOnly.length).toBeGreaterThanOrEqual(2)

    const frames: WsFrameRecord[] = [
      { id: "1", seq: 1, timestamp: "10:00:00.000", elapsedMs: 10, direction: "out", kind: "json", payloadText: "{\"ping\":1}", byteLength: 10, truncated: false },
      { id: "2", seq: 2, timestamp: "10:00:00.050", elapsedMs: 60, direction: "in", kind: "binary", payloadText: "Binary (2 B)", hexPreview: "DE AD", byteLength: 2, truncated: false },
    ]
    expect(filterWsFrames(frames, { direction: "in", kind: "binary", query: "DE AD" })).toHaveLength(1)
    expect(exportWsFramesAsNdjson(frames).split("\n")).toHaveLength(2)
    expect(exportWsFramesAsJson(frames, { url: "wss://user:secret@example.com/ws" })).not.toContain("secret")
  })

  it("strictly validates uploaded files and incoming transfer values", () => {
    // Disguised PDF with .txt extension must be rejected by MIME check
    const fakeTxt = new File(["%PDF-1.7"], "fake.txt", { type: "application/pdf" })
    expect(() => validatePlaybackTextFile(fakeTxt)).toThrow(RealtimeStreamError)
    expect(unwrapIncomingStreamInput(fakeTxt)).toBeNull()

    // Empty-MIME raw Blob and non-text raw Blob must be rejected
    expect(unwrapIncomingStreamInput(new Blob(["data: hi"]))).toBeNull()
    expect(unwrapIncomingStreamInput(new Blob(["%PDF"], { type: "application/pdf" }))).toBeNull()

    // Valid text Blob, URLs, and transcripts are routed properly
    expect(unwrapIncomingStreamInput(new Blob(["data: hi\n\n"], { type: "text/event-stream" }))).toMatchObject({ tab: "playback" })
    expect(unwrapIncomingStreamInput("wss://echo.websocket.events")).toEqual({
      tab: "websocket",
      url: "wss://echo.websocket.events/",
    })
    expect(unwrapIncomingStreamInput("https://api.openai.com/v1/chat/completions")).toEqual({
      tab: "sse",
      url: "https://api.openai.com/v1/chat/completions",
    })
    expect(unwrapIncomingStreamInput("data: hello\n\n")).toEqual({
      tab: "playback",
      text: "data: hello\n\n",
    })
  })
})

describe("Client runtime: live SSE, mock SSE and WebSocketDebugClient", () => {
  it("streams live SSE chunks via fetch ReadableStream and supports AbortController", async () => {
    const chunks = buildMockSseChunks("openai-reasoning").map((c) => c.raw)
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(encoder.encode(chunk))
        }
        controller.close()
      },
    })

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(stream, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        }),
      ),
    )

    const updates: number[] = []
    const snap = await runLiveSseStream({
      url: "https://api.openai.com/v1/chat/completions",
      method: "POST",
      headers: createPresetHeaderEntries("openai"),
      body: SSE_PRESETS.openai.body,
      onUpdate(s) {
        updates.push(s.metrics.eventCount)
      },
    })

    expect(updates.length).toBeGreaterThan(0)
    expect(snap.completed).toBe(true)
    expect(snap.content).toContain("AI SSE Debugging Checklist")
    expect(snap.reasoning).toContain("SSE framing rules")
  })

  it("aborts live SSE stream immediately when exceeding maxStreamBytes cap", async () => {
    const hugeChunk = new Uint8Array(REALTIME_STREAM_LIMITS.maxStreamBytes + 1024)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(hugeChunk)
        controller.close()
      },
    })

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(stream, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        }),
      ),
    )

    await expect(
      runLiveSseStream({
        url: "https://example.com/events",
        method: "GET",
        headers: [],
      }),
    ).rejects.toMatchObject({ code: "streamByteLimitExceeded" })
  })

  it("rejects with aborted when AbortSignal fires while awaiting reader.read() on an open SSE or NDJSON stream", async () => {
    const encoder = new TextEncoder()
    const hangingSseStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"model":"gpt-4o","choices":[{"delta":{"content":"First token"}}]}\n\n',
          ),
        )
        // Intentionally never close to simulate an open streaming connection awaiting reader.read()
      },
    })

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(hangingSseStream, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        }),
      ),
    )

    const abortController = new AbortController()
    const streamPromise = runLiveSseStream({
      url: "https://api.openai.com/v1/chat/completions",
      method: "POST",
      headers: createPresetHeaderEntries("openai"),
      body: SSE_PRESETS.openai.body,
      signal: abortController.signal,
      onUpdate(snap) {
        if (snap.metrics.eventCount === 1) {
          queueMicrotask(() => abortController.abort())
        }
      },
    })

    await expect(streamPromise).rejects.toMatchObject({ code: "aborted" })

    // Also verify NDJSON branch rejects with aborted during pending reader.read()
    const hangingNdjson = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode('{"model":"llama3.2","message":{"content":"Hi"},"done":false}\n'),
        )
      },
    })
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(hangingNdjson, {
          status: 200,
          headers: { "content-type": "application/x-ndjson" },
        }),
      ),
    )
    const ndjsonAbort = new AbortController()
    const ndjsonPromise = runLiveSseStream({
      url: "http://localhost:11434/api/chat",
      method: "POST",
      headers: createPresetHeaderEntries("ollama"),
      body: SSE_PRESETS.ollama.body,
      signal: ndjsonAbort.signal,
      onUpdate(snap) {
        if (snap.metrics.eventCount === 1) {
          queueMicrotask(() => ndjsonAbort.abort())
        }
      },
    })
    await expect(ndjsonPromise).rejects.toMatchObject({ code: "aborted" })
  })

  it("enforces maxStreamBytes on the !response.body fallback path", async () => {
    const hugeBody = "a".repeat(REALTIME_STREAM_LIMITS.maxStreamBytes + 64)
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: "OK",
        headers: new Headers({ "content-type": "text/event-stream" }),
        body: null,
        text: async () => hugeBody,
      }),
    )

    await expect(
      runLiveSseStream({
        url: "https://example.com/events",
        method: "GET",
        headers: [],
      }),
    ).rejects.toMatchObject({ code: "streamByteLimitExceeded" })
  })

  it("runs and aborts offline mock SSE stream cleanly", async () => {
    const completed = await runMockSseStream({
      scenario: "gemini-thought",
      speedMultiplier: 1000,
    })
    expect(completed.detectedFormat).toBe("gemini")
    expect(completed.reasoning).toContain("TTFT")
    expect(completed.content).toContain("AbortController")

    const controller = new AbortController()
    controller.abort()
    await expect(
      runMockSseStream({ scenario: "openai-reasoning", signal: controller.signal }),
    ).rejects.toMatchObject({ code: "aborted" })
  })

  it("manages WebSocket lifecycle, binary frames, heartbeat pings and dispose cleanup", () => {
    vi.useFakeTimers()

    class MockSocket {
      static OPEN = 1
      static CONNECTING = 0
      static CLOSED = 3
      readyState = MockSocket.CONNECTING
      binaryType = "blob"
      protocol = "chat.v1"
      sent: Array<string | Uint8Array> = []
      closed = false
      onopen: (() => void) | null = null
      onmessage: ((ev: MessageEvent) => void) | null = null
      onerror: (() => void) | null = null
      onclose: ((ev: CloseEvent) => void) | null = null

      constructor(public url: string, public subprotocols?: string[]) {}
      send(data: string | Uint8Array) {
        this.sent.push(data)
      }
      close() {
        this.closed = true
        this.readyState = MockSocket.CLOSED
      }
      triggerOpen() {
        this.readyState = MockSocket.OPEN
        this.onopen?.()
      }
      triggerMessage(data: unknown) {
        this.onmessage?.({ data } as MessageEvent)
      }
    }

    let instance: MockSocket | null = null
    const MockWsCtor = vi.fn(function (this: unknown, url: string, sub?: string[]) {
      instance = new MockSocket(url, sub)
      return instance
    }) as unknown as typeof WebSocket
    Object.assign(MockWsCtor, { OPEN: 1, CONNECTING: 0, CLOSED: 3 })
    vi.stubGlobal("WebSocket", MockWsCtor)

    const statuses: string[] = []
    const frames: WsFrameRecord[] = []
    let pings = 0

    const client = new WebSocketDebugClient({
      onStatusChange(status) {
        statuses.push(status)
      },
      onFrame(frame) {
        frames.push(frame)
      },
      onHeartbeatSent(count) {
        pings = count
      },
    })

    client.connect("wss://echo.example.com/ws", "chat.v1")
    expect(instance).not.toBeNull()
    instance!.triggerOpen()
    expect(statuses).toContain("connected")

    client.sendText("{\"hello\":1}", "json")
    client.sendBinary(new Uint8Array([0xde, 0xad]))
    instance!.triggerMessage("{\"ack\":true}")
    instance!.triggerMessage(new Uint8Array([0xca, 0xfe]).buffer)

    client.startHeartbeat(15_000, "{\"type\":\"ping\"}")
    vi.advanceTimersByTime(31_000)
    expect(pings).toBe(2)

    expect(frames.some((f) => f.direction === "out" && f.kind === "binary" && f.hexPreview === "DE AD")).toBe(true)
    expect(frames.some((f) => f.direction === "in" && f.kind === "binary" && f.hexPreview === "CA FE")).toBe(true)

    client.dispose()
    expect(instance!.closed).toBe(true)
    // Ensure heartbeat does not fire after dispose
    vi.advanceTimersByTime(30_000)
    expect(pings).toBe(2)
  })
})
