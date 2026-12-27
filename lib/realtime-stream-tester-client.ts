import { createParser, ParseError } from "eventsource-parser"
import { EventSourceParserStream } from "eventsource-parser/stream"

import {
  REALTIME_STREAM_LIMITS,
  RealtimeStreamError,
  buildMockSseChunks,
  bytesToHexDump,
  createSseStreamAggregator,
  formatByteSize,
  sanitizeHeadersForRequest,
  utf8ByteLength,
  validateSseUrl,
  validateWebSocketUrl,
  validateWsSubprotocols,
  type HeaderEntry,
  type MockSseScenarioId,
  type SseHttpMethod,
  type SseStreamSnapshot,
  type WsFrameRecord,
} from "./realtime-stream-tester-tools"

export interface LiveSseRequestOptions {
  url: string
  method: SseHttpMethod
  headers: HeaderEntry[]
  body?: string
  signal?: AbortSignal
  onStatus?: (info: { status: number; statusText: string; contentType: string }) => void
  onUpdate?: (snapshot: SseStreamSnapshot) => void
}

export interface MockSseRunOptions {
  scenario: MockSseScenarioId
  speedMultiplier?: number
  signal?: AbortSignal
  onUpdate?: (snapshot: SseStreamSnapshot) => void
}

export function normalizeRealtimeStreamError(error: unknown): RealtimeStreamError {
  if (error instanceof RealtimeStreamError) return error
  if (error instanceof ParseError && error.type === "max-buffer-size-exceeded") {
    return new RealtimeStreamError("parserBufferExceeded", error.message)
  }
  if (error instanceof DOMException && error.name === "AbortError") {
    return new RealtimeStreamError("aborted")
  }
  if (error instanceof Error && error.name === "AbortError") {
    return new RealtimeStreamError("aborted")
  }
  if (error instanceof TypeError) {
    return new RealtimeStreamError("networkError", error.message)
  }
  if (error instanceof Error) {
    return new RealtimeStreamError("networkError", error.message)
  }
  return new RealtimeStreamError("networkError", String(error))
}

async function readBoundedTextSnippet(
  response: Response,
  maxBytes: number,
): Promise<string> {
  if (!response.body) {
    try {
      const full = await response.text()
      return full.slice(0, maxBytes)
    } catch {
      return ""
    }
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let collected = ""
  let total = 0
  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read()
      if (done) break
      if (!value) continue
      const remaining = maxBytes - total
      const chunk = value.byteLength > remaining ? value.subarray(0, remaining) : value
      total += chunk.byteLength
      collected += decoder.decode(chunk, { stream: true })
      if (total >= maxBytes) {
        await reader.cancel().catch(() => undefined)
        break
      }
    }
    collected += decoder.decode()
  } catch {
    // Ignore body read error for error snippet
  } finally {
    reader.releaseLock()
  }
  return collected.trim()
}

export async function runLiveSseStream(
  options: LiveSseRequestOptions,
): Promise<SseStreamSnapshot> {
  const parsedUrl = validateSseUrl(options.url)
  if (options.method !== "GET" && options.method !== "POST") {
    throw new RealtimeStreamError("invalidHttpMethod", options.method)
  }

  const sanitizedHeaders = sanitizeHeadersForRequest(options.headers)
  let requestBody: string | undefined
  if (options.method === "POST" && options.body && options.body.trim().length > 0) {
    const contentTypeKey = Object.keys(sanitizedHeaders).find(
      (k) => k.toLowerCase() === "content-type",
    )
    const contentType = contentTypeKey ? sanitizedHeaders[contentTypeKey].toLowerCase() : ""
    if (!contentType || contentType.includes("json")) {
      try {
        JSON.parse(options.body)
      } catch (err) {
        throw new RealtimeStreamError(
          "invalidJsonBody",
          err instanceof Error ? err.message : undefined,
        )
      }
    }
    requestBody = options.body
  }

  if (options.signal?.aborted) {
    throw new RealtimeStreamError("aborted")
  }

  const startMs = performance.now()
  let response: Response
  try {
    response = await fetch(parsedUrl.toString(), {
      method: options.method,
      headers: sanitizedHeaders,
      body: options.method === "POST" ? requestBody : undefined,
      signal: options.signal,
      cache: "no-store",
    })
  } catch (error) {
    throw normalizeRealtimeStreamError(error)
  }

  const contentType = response.headers.get("content-type") ?? ""
  options.onStatus?.({
    status: response.status,
    statusText: response.statusText,
    contentType,
  })

  if (!response.ok) {
    const snippet = await readBoundedTextSnippet(
      response,
      REALTIME_STREAM_LIMITS.maxErrorBodyBytes,
    )
    const detail = snippet
      ? `HTTP ${response.status} ${response.statusText}: ${snippet.slice(0, 300)}`
      : `HTTP ${response.status} ${response.statusText}`
    throw new RealtimeStreamError("httpError", detail.trim())
  }

  if (!response.body) {
    const fallbackText = await response.text()
    if (options.signal?.aborted) {
      throw new RealtimeStreamError("aborted")
    }
    const fallbackBytes = utf8ByteLength(fallbackText)
    if (fallbackBytes > REALTIME_STREAM_LIMITS.maxStreamBytes) {
      throw new RealtimeStreamError(
        "streamByteLimitExceeded",
        formatByteSize(REALTIME_STREAM_LIMITS.maxStreamBytes),
      )
    }
    const aggregator = createSseStreamAggregator()
    aggregator.addBytes(fallbackBytes)
    const parser = createParser({
      maxBufferSize: REALTIME_STREAM_LIMITS.maxParserBufferChars,
      onEvent(event) {
        aggregator.pushEvent(event, performance.now() - startMs)
      },
      onComment(comment) {
        aggregator.pushComment(comment, performance.now() - startMs)
      },
      onRetry(retry) {
        aggregator.setRetry(retry)
      },
      onId(id) {
        aggregator.setLastId(id)
      },
      onError(err) {
        aggregator.pushParseError(err, performance.now() - startMs)
      },
    })
    parser.feed(fallbackText)
    parser.reset({ consume: true })
    const finalSnapshot = aggregator.finalize(performance.now() - startMs)
    options.onUpdate?.(finalSnapshot)
    return finalSnapshot
  }

  const aggregator = createSseStreamAggregator()
  const isNdjson =
    contentType.toLowerCase().includes("ndjson") ||
    contentType.toLowerCase().includes("jsonl") ||
    (contentType.toLowerCase().includes("application/json") &&
      !contentType.toLowerCase().includes("text/event-stream"))

  const emitUpdate = () => {
    options.onUpdate?.(aggregator.getSnapshot(performance.now() - startMs))
  }

  if (isNdjson) {
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let totalBytes = 0
    let pendingLine = ""
    aggregator.addDiagnostic({ level: "info", code: "ndjsonDetected" })
    const onAbort = () => {
      void reader.cancel().catch(() => undefined)
    }
    options.signal?.addEventListener("abort", onAbort, { once: true })

    try {
      while (true) {
        if (options.signal?.aborted) {
          await reader.cancel().catch(() => undefined)
          throw new RealtimeStreamError("aborted")
        }
        const { value, done } = await reader.read()
        if (options.signal?.aborted) {
          throw new RealtimeStreamError("aborted")
        }
        if (done) break
        if (!value) continue

        totalBytes += value.byteLength
        if (totalBytes > REALTIME_STREAM_LIMITS.maxStreamBytes) {
          await reader.cancel().catch(() => undefined)
          throw new RealtimeStreamError(
            "streamByteLimitExceeded",
            formatByteSize(REALTIME_STREAM_LIMITS.maxStreamBytes),
          )
        }
        aggregator.addBytes(value.byteLength)
        pendingLine += decoder.decode(value, { stream: true })
        if (pendingLine.length > REALTIME_STREAM_LIMITS.maxParserBufferChars) {
          await reader.cancel().catch(() => undefined)
          throw new RealtimeStreamError("parserBufferExceeded")
        }

        const lines = pendingLine.split(/\r?\n/)
        pendingLine = lines.pop() ?? ""
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed) continue
          aggregator.pushEvent({ data: trimmed, event: "ndjson" }, performance.now() - startMs)
        }
        emitUpdate()
      }

      if (options.signal?.aborted) {
        throw new RealtimeStreamError("aborted")
      }
      pendingLine += decoder.decode()
      if (pendingLine.trim()) {
        aggregator.pushEvent(
          { data: pendingLine.trim(), event: "ndjson" },
          performance.now() - startMs,
        )
      }
      const finalSnapshot = aggregator.finalize(performance.now() - startMs)
      options.onUpdate?.(finalSnapshot)
      return finalSnapshot
    } catch (error) {
      throw normalizeRealtimeStreamError(error)
    } finally {
      options.signal?.removeEventListener("abort", onAbort)
      reader.releaseLock()
    }
  }

  // Standard SSE via ReadableStream + TextDecoderStream + EventSourceParserStream (with fallback)
  let totalBytes = 0
  const canUseTransformStreams =
    typeof TransformStream !== "undefined" && typeof TextDecoderStream !== "undefined"

  if (canUseTransformStreams) {
    const byteGuardStream = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        if (options.signal?.aborted) {
          controller.error(new RealtimeStreamError("aborted"))
          return
        }
        totalBytes += chunk.byteLength
        if (totalBytes > REALTIME_STREAM_LIMITS.maxStreamBytes) {
          controller.error(
            new RealtimeStreamError(
              "streamByteLimitExceeded",
              formatByteSize(REALTIME_STREAM_LIMITS.maxStreamBytes),
            ),
          )
          return
        }
        aggregator.addBytes(chunk.byteLength)
        controller.enqueue(chunk)
      },
    })

    const eventStream = response.body
      .pipeThrough(byteGuardStream)
      .pipeThrough(new TextDecoderStream() as unknown as TransformStream<Uint8Array, string>)
      .pipeThrough(
        new EventSourceParserStream({
          maxBufferSize: REALTIME_STREAM_LIMITS.maxParserBufferChars,
          onComment(comment) {
            aggregator.pushComment(comment, performance.now() - startMs)
          },
          onRetry(retry) {
            aggregator.setRetry(retry)
          },
          onId(id) {
            aggregator.setLastId(id)
          },
          onError(err) {
            aggregator.pushParseError(err, performance.now() - startMs)
          },
        }),
      )

    const reader = eventStream.getReader()
    const onAbort = () => {
      void reader.cancel().catch(() => undefined)
    }
    options.signal?.addEventListener("abort", onAbort, { once: true })

    try {
      while (true) {
        if (options.signal?.aborted) {
          await reader.cancel().catch(() => undefined)
          throw new RealtimeStreamError("aborted")
        }
        const { value, done } = await reader.read()
        if (options.signal?.aborted) {
          throw new RealtimeStreamError("aborted")
        }
        if (done) break
        if (!value) continue
        aggregator.pushEvent(value, performance.now() - startMs)
        emitUpdate()
      }

      if (options.signal?.aborted) {
        throw new RealtimeStreamError("aborted")
      }
      const finalSnapshot = aggregator.finalize(performance.now() - startMs)
      options.onUpdate?.(finalSnapshot)
      return finalSnapshot
    } catch (error) {
      throw normalizeRealtimeStreamError(error)
    } finally {
      options.signal?.removeEventListener("abort", onAbort)
      reader.releaseLock()
    }
  }

  // Fallback for environments without TextDecoderStream
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const onAbort = () => {
    void reader.cancel().catch(() => undefined)
  }
  options.signal?.addEventListener("abort", onAbort, { once: true })
  const parser = createParser({
    maxBufferSize: REALTIME_STREAM_LIMITS.maxParserBufferChars,
    onEvent(event) {
      aggregator.pushEvent(event, performance.now() - startMs)
    },
    onComment(comment) {
      aggregator.pushComment(comment, performance.now() - startMs)
    },
    onRetry(retry) {
      aggregator.setRetry(retry)
    },
    onId(id) {
      aggregator.setLastId(id)
    },
    onError(err) {
      aggregator.pushParseError(err, performance.now() - startMs)
    },
  })

  try {
    while (true) {
      if (options.signal?.aborted) {
        await reader.cancel().catch(() => undefined)
        throw new RealtimeStreamError("aborted")
      }
      const { value, done } = await reader.read()
      if (options.signal?.aborted) {
        throw new RealtimeStreamError("aborted")
      }
      if (done) break
      if (!value) continue

      totalBytes += value.byteLength
      if (totalBytes > REALTIME_STREAM_LIMITS.maxStreamBytes) {
        await reader.cancel().catch(() => undefined)
        throw new RealtimeStreamError(
          "streamByteLimitExceeded",
          formatByteSize(REALTIME_STREAM_LIMITS.maxStreamBytes),
        )
      }
      aggregator.addBytes(value.byteLength)
      parser.feed(decoder.decode(value, { stream: true }))
      emitUpdate()
    }
    if (options.signal?.aborted) {
      throw new RealtimeStreamError("aborted")
    }
    const tail = decoder.decode()
    if (tail) parser.feed(tail)
    parser.reset({ consume: true })
    const finalSnapshot = aggregator.finalize(performance.now() - startMs)
    options.onUpdate?.(finalSnapshot)
    return finalSnapshot
  } catch (error) {
    throw normalizeRealtimeStreamError(error)
  } finally {
    options.signal?.removeEventListener("abort", onAbort)
    reader.releaseLock()
  }
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    if (signal?.aborted) return Promise.reject(new RealtimeStreamError("aborted"))
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new RealtimeStreamError("aborted"))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new RealtimeStreamError("aborted"))
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

export async function runMockSseStream(
  options: MockSseRunOptions,
): Promise<SseStreamSnapshot> {
  const chunks = buildMockSseChunks(options.scenario)
  const speed = options.speedMultiplier && options.speedMultiplier > 0 ? options.speedMultiplier : 1
  const aggregator = createSseStreamAggregator()
  const startMs = performance.now()

  const parser = createParser({
    maxBufferSize: REALTIME_STREAM_LIMITS.maxParserBufferChars,
    onEvent(event) {
      aggregator.pushEvent(event, performance.now() - startMs)
    },
    onComment(comment) {
      aggregator.pushComment(comment, performance.now() - startMs)
    },
    onRetry(retry) {
      aggregator.setRetry(retry)
    },
    onId(id) {
      aggregator.setLastId(id)
    },
    onError(err) {
      aggregator.pushParseError(err, performance.now() - startMs)
    },
  })

  for (const chunk of chunks) {
    await sleepAbortable(Math.round(chunk.delayMs / speed), options.signal)
    if (options.signal?.aborted) {
      throw new RealtimeStreamError("aborted")
    }
    aggregator.addBytes(utf8ByteLength(chunk.raw))
    parser.feed(chunk.raw)
    options.onUpdate?.(aggregator.getSnapshot(performance.now() - startMs))
  }

  parser.reset({ consume: true })
  const finalSnapshot = aggregator.finalize(performance.now() - startMs)
  options.onUpdate?.(finalSnapshot)
  return finalSnapshot
}

export type WsConnectionStatus = "disconnected" | "connecting" | "connected" | "error"

export interface WsDebugCallbacks {
  onStatusChange: (status: WsConnectionStatus, detail?: string) => void
  onFrame: (frame: WsFrameRecord) => void
  onHeartbeatSent?: (count: number) => void
}

export class WebSocketDebugClient {
  private socket: WebSocket | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private heartbeatCount = 0
  private seq = 0
  private connectedAt = 0
  private readonly callbacks: WsDebugCallbacks
  private disposed = false

  constructor(callbacks: WsDebugCallbacks) {
    this.callbacks = callbacks
  }

  private nowTimestamp(): string {
    return new Date().toISOString().slice(11, 23)
  }

  private elapsed(): number {
    if (!this.connectedAt) return 0
    return Math.max(0, Math.round(performance.now() - this.connectedAt))
  }

  private nextFrame(partial: Omit<WsFrameRecord, "id" | "seq" | "timestamp" | "elapsedMs">): WsFrameRecord {
    this.seq += 1
    return {
      id: `ws-${this.seq}-${Date.now()}`,
      seq: this.seq,
      timestamp: this.nowTimestamp(),
      elapsedMs: this.elapsed(),
      ...partial,
    }
  }

  connect(rawUrl: string, rawSubprotocols = ""): void {
    if (this.disposed) return
    const parsedUrl = validateWebSocketUrl(rawUrl)
    const subprotocols = validateWsSubprotocols(rawSubprotocols)

    this.disconnect(1000, "Reconnecting")
    this.connectedAt = performance.now()
    this.callbacks.onStatusChange("connecting", parsedUrl.toString())

    let ws: WebSocket
    try {
      ws = subprotocols.length > 0
        ? new WebSocket(parsedUrl.toString(), subprotocols)
        : new WebSocket(parsedUrl.toString())
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      this.callbacks.onStatusChange("error", msg)
      throw new RealtimeStreamError("wsConnectFailed", msg)
    }

    ws.binaryType = "arraybuffer"
    this.socket = ws

    ws.onopen = () => {
      if (this.socket !== ws || this.disposed) return
      const negotiated = ws.protocol ? ` (${ws.protocol})` : ""
      this.callbacks.onStatusChange("connected", `${parsedUrl.toString()}${negotiated}`)
      this.callbacks.onFrame(
        this.nextFrame({
          direction: "system",
          kind: "status",
          payloadText: `OPEN ${parsedUrl.toString()}${negotiated}`,
          byteLength: 0,
          truncated: false,
        }),
      )
    }

    ws.onmessage = (event: MessageEvent) => {
      if (this.socket !== ws || this.disposed) return
      if (typeof event.data === "string") {
        const byteLength = utf8ByteLength(event.data)
        const truncated = event.data.length > REALTIME_STREAM_LIMITS.maxWsPayloadPreviewChars
        const preview = truncated
          ? event.data.slice(0, REALTIME_STREAM_LIMITS.maxWsPayloadPreviewChars)
          : event.data
        let kind: "text" | "json" = "text"
        const trimmed = event.data.trim()
        if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
          try {
            JSON.parse(trimmed)
            kind = "json"
          } catch {
            kind = "text"
          }
        }
        this.callbacks.onFrame(
          this.nextFrame({
            direction: "in",
            kind,
            payloadText: preview,
            byteLength,
            truncated,
          }),
        )
        return
      }

      if (event.data instanceof ArrayBuffer) {
        const bytes = new Uint8Array(event.data)
        const dump = bytesToHexDump(bytes)
        this.callbacks.onFrame(
          this.nextFrame({
            direction: "in",
            kind: "binary",
            payloadText: `Binary (${formatByteSize(bytes.byteLength)})`,
            hexPreview: dump.hex,
            byteLength: bytes.byteLength,
            truncated: dump.truncated,
          }),
        )
        return
      }

      if (typeof Blob !== "undefined" && event.data instanceof Blob) {
        const blob = event.data
        const slice = blob.slice(0, REALTIME_STREAM_LIMITS.maxWsFramePayloadBytes)
        void slice.arrayBuffer().then((buffer) => {
          if (this.socket !== ws || this.disposed) return
          const bytes = new Uint8Array(buffer)
          const dump = bytesToHexDump(bytes)
          this.callbacks.onFrame(
            this.nextFrame({
              direction: "in",
              kind: "binary",
              payloadText: `Binary (${formatByteSize(blob.size)})`,
              hexPreview: dump.hex,
              byteLength: blob.size,
              truncated: dump.truncated || blob.size > REALTIME_STREAM_LIMITS.maxWsFramePayloadBytes,
            }),
          )
        })
      }
    }

    ws.onerror = () => {
      if (this.socket !== ws || this.disposed) return
      this.stopHeartbeat()
      this.callbacks.onStatusChange("error", "WebSocket transport error")
      this.callbacks.onFrame(
        this.nextFrame({
          direction: "system",
          kind: "error",
          payloadText: "ERROR WebSocket connection failed or interrupted",
          byteLength: 0,
          truncated: false,
        }),
      )
    }

    ws.onclose = (event: CloseEvent) => {
      if (this.socket !== ws || this.disposed) return
      this.stopHeartbeat()
      this.socket = null
      const reason = event.reason ? ` (${event.reason})` : ""
      this.callbacks.onStatusChange("disconnected", `code ${event.code}${reason}`)
      this.callbacks.onFrame(
        this.nextFrame({
          direction: "system",
          kind: "status",
          payloadText: `CLOSE code=${event.code} clean=${event.wasClean}${reason}`,
          byteLength: 0,
          truncated: false,
        }),
      )
    }
  }

  isConnected(): boolean {
    return this.socket !== null && this.socket.readyState === WebSocket.OPEN
  }

  sendText(payload: string, kind: "text" | "json" | "ping" = "text"): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new RealtimeStreamError("wsNotConnected")
    }
    const byteLength = utf8ByteLength(payload)
    if (byteLength > REALTIME_STREAM_LIMITS.maxWsFramePayloadBytes) {
      throw new RealtimeStreamError(
        "payloadTooLarge",
        formatByteSize(REALTIME_STREAM_LIMITS.maxWsFramePayloadBytes),
      )
    }
    this.socket.send(payload)
    const truncated = payload.length > REALTIME_STREAM_LIMITS.maxWsPayloadPreviewChars
    this.callbacks.onFrame(
      this.nextFrame({
        direction: "out",
        kind,
        payloadText: truncated
          ? payload.slice(0, REALTIME_STREAM_LIMITS.maxWsPayloadPreviewChars)
          : payload,
        byteLength,
        truncated,
      }),
    )
  }

  sendBinary(bytes: Uint8Array): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new RealtimeStreamError("wsNotConnected")
    }
    if (bytes.byteLength > REALTIME_STREAM_LIMITS.maxWsFramePayloadBytes) {
      throw new RealtimeStreamError(
        "payloadTooLarge",
        formatByteSize(REALTIME_STREAM_LIMITS.maxWsFramePayloadBytes),
      )
    }
    this.socket.send(bytes)
    const dump = bytesToHexDump(bytes)
    this.callbacks.onFrame(
      this.nextFrame({
        direction: "out",
        kind: "binary",
        payloadText: `Binary (${formatByteSize(bytes.byteLength)})`,
        hexPreview: dump.hex,
        byteLength: bytes.byteLength,
        truncated: dump.truncated,
      }),
    )
  }

  startHeartbeat(intervalMs: number, payload: string): void {
    this.stopHeartbeat()
    if (
      !Number.isFinite(intervalMs) ||
      intervalMs < REALTIME_STREAM_LIMITS.minHeartbeatSeconds * 1000 ||
      intervalMs > REALTIME_STREAM_LIMITS.maxHeartbeatSeconds * 1000
    ) {
      throw new RealtimeStreamError("invalidHeartbeatInterval")
    }
    this.heartbeatCount = 0
    this.heartbeatTimer = setInterval(() => {
      if (!this.isConnected() || this.disposed) {
        this.stopHeartbeat()
        return
      }
      try {
        this.sendText(payload, "ping")
        this.heartbeatCount += 1
        this.callbacks.onHeartbeatSent?.(this.heartbeatCount)
      } catch {
        this.stopHeartbeat()
      }
    }, intervalMs)
  }

  stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  disconnect(code = 1000, reason = "Client closed"): void {
    this.stopHeartbeat()
    const current = this.socket
    if (!current) return
    this.socket = null
    current.onopen = null
    current.onmessage = null
    current.onerror = null
    current.onclose = null
    try {
      if (current.readyState === WebSocket.OPEN || current.readyState === WebSocket.CONNECTING) {
        current.close(code, reason)
      }
    } catch {
      // Ignore close error on already-closed socket
    }
    if (!this.disposed) {
      this.callbacks.onStatusChange("disconnected", reason)
      this.callbacks.onFrame(
        this.nextFrame({
          direction: "system",
          kind: "status",
          payloadText: `DISCONNECT code=${code} (${reason})`,
          byteLength: 0,
          truncated: false,
        }),
      )
    }
  }

  dispose(): void {
    this.disposed = true
    this.stopHeartbeat()
    const current = this.socket
    this.socket = null
    if (current) {
      current.onopen = null
      current.onmessage = null
      current.onerror = null
      current.onclose = null
      try {
        if (current.readyState === WebSocket.OPEN || current.readyState === WebSocket.CONNECTING) {
          current.close(1000, "Component unmounted")
        }
      } catch {
        // Ignore cleanup close error
      }
    }
  }
}
