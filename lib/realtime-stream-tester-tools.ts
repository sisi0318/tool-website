import { createParser, ParseError, type EventSourceMessage } from "eventsource-parser"

export const REALTIME_STREAM_LIMITS = {
  maxEvents: 5000,
  maxWsFrames: 5000,
  maxStreamBytes: 16 * 1024 * 1024,
  maxParserBufferChars: 2 * 1024 * 1024,
  maxPlaybackInputBytes: 16 * 1024 * 1024,
  maxWsFramePayloadBytes: 2 * 1024 * 1024,
  maxWsPayloadPreviewChars: 16 * 1024,
  maxHexBytes: 256 * 1024,
  maxAggregatedChars: 4 * 1024 * 1024,
  maxErrorBodyBytes: 8 * 1024,
  maxHeaders: 40,
  minHeartbeatSeconds: 5,
  maxHeartbeatSeconds: 300,
} as const

export type RealtimeStreamErrorCode =
  | "invalidUrl"
  | "unsupportedProtocol"
  | "invalidHttpMethod"
  | "invalidHeaderName"
  | "invalidHeaderValue"
  | "tooManyHeaders"
  | "invalidJsonBody"
  | "invalidSubprotocol"
  | "invalidHexPayload"
  | "payloadTooLarge"
  | "streamByteLimitExceeded"
  | "parserBufferExceeded"
  | "httpError"
  | "networkError"
  | "aborted"
  | "wsNotConnected"
  | "wsConnectFailed"
  | "playbackEmpty"
  | "playbackTooLarge"
  | "invalidFileMime"
  | "invalidHeartbeatInterval"

export class RealtimeStreamError extends Error {
  readonly code: RealtimeStreamErrorCode
  readonly detail?: string

  constructor(code: RealtimeStreamErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = "RealtimeStreamError"
    this.code = code
    this.detail = detail
  }
}

export type SseHttpMethod = "GET" | "POST"
export type SsePresetId = "openai" | "anthropic" | "gemini" | "ollama" | "custom"
export type MockSseScenarioId = "openai-reasoning" | "anthropic-thinking" | "gemini-thought"
export type PlaybackSampleId = "openai-reasoning" | "anthropic-thinking" | "error-diagnostic"
export type DetectedAiFormat =
  | "openai"
  | "openai-responses"
  | "anthropic"
  | "gemini"
  | "ollama"
  | "generic"

export interface HeaderEntry {
  id: string
  key: string
  value: string
  enabled: boolean
  secret?: boolean
}

export interface SsePresetConfig {
  id: SsePresetId
  method: SseHttpMethod
  url: string
  headers: Array<{ key: string; value: string; enabled: boolean; secret?: boolean }>
  body: string
}

export interface StreamTokenUsage {
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
}

export interface ExtractedAiDelta {
  format: DetectedAiFormat
  contentDelta: string
  reasoningDelta: string
  isDone: boolean
  finishReason?: string
  model?: string
  usage?: StreamTokenUsage
  errorMessage?: string
  jsonValid: boolean
}

export interface SseTimelineEvent {
  seq: number
  elapsedMs: number
  event: string
  id?: string
  data: string
  byteLength: number
  format: DetectedAiFormat
  contentDelta: string
  reasoningDelta: string
  isDone: boolean
  finishReason?: string
  errorMessage?: string
  jsonValid: boolean
}

export interface SseCommentRecord {
  seq: number
  elapsedMs: number
  comment: string
}

export interface SseParseErrorRecord {
  seq: number
  elapsedMs: number
  message: string
  type?: string
}

export interface SseDiagnosticItem {
  level: "info" | "warning" | "error"
  code:
    | "parseError"
    | "streamError"
    | "missingTerminator"
    | "malformedJson"
    | "eventsTruncated"
    | "contentTruncated"
    | "harExtracted"
    | "ndjsonDetected"
  detail?: string
}

export interface SseStreamMetrics {
  ttftMs: number | null
  firstEventMs: number | null
  totalMs: number
  eventCount: number
  contentChunkCount: number
  reasoningChunkCount: number
  receivedBytes: number
  totalChars: number
  charsPerSecond: number
  eventsPerSecond: number
}

export interface SseStreamSnapshot {
  events: SseTimelineEvent[]
  droppedEventsCount: number
  comments: SseCommentRecord[]
  parseErrors: SseParseErrorRecord[]
  retryMs: number | null
  lastEventId: string | null
  content: string
  reasoning: string
  contentTruncated: boolean
  reasoningTruncated: boolean
  detectedFormat: DetectedAiFormat | null
  model: string | null
  finishReason: string | null
  usage: StreamTokenUsage | null
  streamError: string | null
  completed: boolean
  metrics: SseStreamMetrics
  diagnostics: SseDiagnosticItem[]
}

export interface MixedContentInfo {
  isMixedContent: boolean
  isLoopback: boolean
  hostname: string
  protocol: string | null
}

export type WsFrameDirection = "in" | "out" | "system"
export type WsFrameKind = "text" | "json" | "binary" | "ping" | "status" | "error"

export interface WsFrameRecord {
  id: string
  seq: number
  timestamp: string
  elapsedMs: number
  direction: WsFrameDirection
  kind: WsFrameKind
  payloadText: string
  hexPreview?: string
  byteLength: number
  truncated: boolean
}

export interface WsFrameFilter {
  direction: "all" | WsFrameDirection
  kind: "all" | "text" | "json" | "binary" | "ping"
  query: string
}

export interface SseEventFilter {
  eventType: string
  query: string
  onlyErrors: boolean
}

export interface MockSseChunk {
  raw: string
  delayMs: number
}

export type IncomingStreamTarget =
  | { tab: "sse"; url: string }
  | { tab: "websocket"; url: string }
  | { tab: "playback"; text: string; filename?: string }
  | { tab: "playback"; file: File }

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/
const HEADER_NAME_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const HEADER_VALUE_FORBIDDEN_RE = /[\r\n\u0000]/
const WS_SUBPROTOCOL_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

const SENSITIVE_HEADER_NAMES = new Set([
  "authorization",
  "proxy-authorization",
  "x-api-key",
  "api-key",
  "x-goog-api-key",
  "cookie",
  "set-cookie",
  "x-auth-token",
  "x-access-token",
])

const ALLOWED_PLAYBACK_MIMES = new Set([
  "text/plain",
  "text/event-stream",
  "text/markdown",
  "text/log",
  "application/json",
  "application/x-ndjson",
  "application/jsonl",
  "application/jsonlines",
  "application/har+json",
])

const ALLOWED_PLAYBACK_EXTENSIONS = new Set([
  ".txt",
  ".sse",
  ".log",
  ".json",
  ".ndjson",
  ".jsonl",
  ".har",
  ".md",
  ".stream",
])

const utf8Encoder = new TextEncoder()

export function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength
}

export function isSensitiveHeaderName(name: string): boolean {
  const normalized = name.trim().toLowerCase()
  if (!normalized) return false
  if (SENSITIVE_HEADER_NAMES.has(normalized)) return true
  return (
    normalized.includes("api-key") ||
    normalized.includes("secret") ||
    normalized.includes("token") ||
    normalized.includes("auth")
  )
}

export function validateSseUrl(raw: string): URL {
  const trimmed = raw.trim()
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) {
    throw new RealtimeStreamError("invalidUrl")
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new RealtimeStreamError("invalidUrl")
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new RealtimeStreamError("unsupportedProtocol", parsed.protocol)
  }
  if (!parsed.hostname) {
    throw new RealtimeStreamError("invalidUrl")
  }
  return parsed
}

export function validateWebSocketUrl(raw: string): URL {
  const trimmed = raw.trim()
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) {
    throw new RealtimeStreamError("invalidUrl")
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new RealtimeStreamError("invalidUrl")
  }
  if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    throw new RealtimeStreamError("unsupportedProtocol", parsed.protocol)
  }
  if (!parsed.hostname) {
    throw new RealtimeStreamError("invalidUrl")
  }
  return parsed
}

export function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "")
  if (!normalized) return false
  if (normalized === "localhost" || normalized.endsWith(".localhost") || normalized === "::1") {
    return true
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(normalized)
  if (!ipv4Match) return false
  const octets = ipv4Match.slice(1).map((part) => Number(part))
  if (octets.some((octet) => octet < 0 || octet > 255)) return false
  return octets[0] === 127
}

export function detectMixedContentWarning(
  wsUrl: string,
  pageProtocol?: string,
): MixedContentInfo {
  const trimmed = wsUrl.trim()
  if (!trimmed) {
    return { isMixedContent: false, isLoopback: false, hostname: "", protocol: null }
  }
  try {
    const parsed = new URL(trimmed)
    const loopback = isLoopbackHost(parsed.hostname)
    const effectivePageProtocol = (pageProtocol ?? "").toLowerCase()
    const isMixedContent =
      effectivePageProtocol === "https:" && parsed.protocol === "ws:" && !loopback
    return {
      isMixedContent,
      isLoopback: loopback,
      hostname: parsed.hostname,
      protocol: parsed.protocol,
    }
  } catch {
    return { isMixedContent: false, isLoopback: false, hostname: "", protocol: null }
  }
}

export function validateWsSubprotocols(raw: string): string[] {
  const trimmed = raw.trim()
  if (!trimmed) return []
  const parts = trimmed
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
  const seen = new Set<string>()
  const result: string[] = []
  for (const token of parts) {
    if (!WS_SUBPROTOCOL_TOKEN_RE.test(token)) {
      throw new RealtimeStreamError("invalidSubprotocol", token)
    }
    if (seen.has(token)) {
      throw new RealtimeStreamError("invalidSubprotocol", token)
    }
    seen.add(token)
    result.push(token)
  }
  return result
}

export function stripUrlCredentials(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    parsed.username = ""
    parsed.password = ""
    return parsed.toString()
  } catch {
    return rawUrl
  }
}

export function sanitizeHeadersForRequest(entries: HeaderEntry[]): Record<string, string> {
  const active = entries.filter((item) => item.enabled && item.key.trim().length > 0)
  if (active.length > REALTIME_STREAM_LIMITS.maxHeaders) {
    throw new RealtimeStreamError("tooManyHeaders", String(active.length))
  }
  const result: Record<string, string> = {}
  for (const item of active) {
    const key = item.key.trim()
    if (!HEADER_NAME_TOKEN_RE.test(key)) {
      throw new RealtimeStreamError("invalidHeaderName", key)
    }
    if (HEADER_VALUE_FORBIDDEN_RE.test(item.value)) {
      throw new RealtimeStreamError("invalidHeaderValue", key)
    }
    result[key] = item.value
  }
  return result
}

export function redactHeadersForExport(
  entries: HeaderEntry[],
): Array<{ key: string; value: string }> {
  return entries
    .filter((item) => item.enabled && item.key.trim().length > 0)
    .map((item) => {
      const key = item.key.trim()
      const isSecret = Boolean(item.secret) || isSensitiveHeaderName(key)
      return {
        key,
        value: isSecret ? "[REDACTED]" : item.value,
      }
    })
}

export function clearSensitiveHeaderValues(entries: HeaderEntry[]): HeaderEntry[] {
  return entries.map((item) => {
    if (item.secret || isSensitiveHeaderName(item.key)) {
      return { ...item, value: "" }
    }
    return item
  })
}

export const SSE_PRESETS: Record<SsePresetId, SsePresetConfig> = {
  openai: {
    id: "openai",
    method: "POST",
    url: "https://api.openai.com/v1/chat/completions",
    headers: [
      { key: "Content-Type", value: "application/json", enabled: true },
      { key: "Accept", value: "text/event-stream", enabled: true },
      { key: "Authorization", value: "", enabled: true, secret: true },
    ],
    body: JSON.stringify(
      {
        model: "gpt-4o-mini",
        stream: true,
        stream_options: { include_usage: true },
        messages: [
          { role: "system", content: "You are a concise technical assistant." },
          { role: "user", content: "Explain HTTP/2 multiplexing in three bullet points." },
        ],
      },
      null,
      2,
    ),
  },
  anthropic: {
    id: "anthropic",
    method: "POST",
    url: "https://api.anthropic.com/v1/messages",
    headers: [
      { key: "Content-Type", value: "application/json", enabled: true },
      { key: "Accept", value: "text/event-stream", enabled: true },
      { key: "x-api-key", value: "", enabled: true, secret: true },
      { key: "anthropic-version", value: "2023-06-01", enabled: true },
    ],
    body: JSON.stringify(
      {
        model: "claude-sonnet-4-20250514",
        max_tokens: 1024,
        stream: true,
        thinking: { type: "enabled", budget_tokens: 512 },
        messages: [
          { role: "user", content: "Compare SSE and WebSocket for LLM token streaming." },
        ],
      },
      null,
      2,
    ),
  },
  gemini: {
    id: "gemini",
    method: "POST",
    url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
    headers: [
      { key: "Content-Type", value: "application/json", enabled: true },
      { key: "Accept", value: "text/event-stream", enabled: true },
      { key: "x-goog-api-key", value: "", enabled: true, secret: true },
    ],
    body: JSON.stringify(
      {
        contents: [
          {
            role: "user",
            parts: [{ text: "Summarize why TTFT matters for interactive AI apps." }],
          },
        ],
      },
      null,
      2,
    ),
  },
  ollama: {
    id: "ollama",
    method: "POST",
    url: "http://localhost:11434/api/chat",
    headers: [{ key: "Content-Type", value: "application/json", enabled: true }],
    body: JSON.stringify(
      {
        model: "llama3.2",
        stream: true,
        messages: [{ role: "user", content: "Write a 3-line haiku about streaming packets." }],
      },
      null,
      2,
    ),
  },
  custom: {
    id: "custom",
    method: "GET",
    url: "http://localhost:8080/events",
    headers: [{ key: "Accept", value: "text/event-stream", enabled: true }],
    body: "",
  },
}

export function createPresetHeaderEntries(presetId: SsePresetId): HeaderEntry[] {
  const preset = SSE_PRESETS[presetId]
  return preset.headers.map((header, index) => ({
    id: `${presetId}-h-${index + 1}`,
    key: header.key,
    value: header.value,
    enabled: header.enabled,
    secret: header.secret ?? isSensitiveHeaderName(header.key),
  }))
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readOptionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function extractErrorFromRecord(obj: Record<string, unknown>): string | undefined {
  const errField = obj.error
  if (typeof errField === "string" && errField.trim()) {
    return errField.trim()
  }
  const errObj = asRecord(errField)
  if (errObj) {
    const message = typeof errObj.message === "string" ? errObj.message.trim() : ""
    const type = typeof errObj.type === "string" ? errObj.type.trim() : ""
    if (message && type) return `${type}: ${message}`
    if (message) return message
    if (type) return type
  }
  return undefined
}

export function extractAiStreamDelta(rawData: string, eventName?: string): ExtractedAiDelta {
  const trimmed = rawData.trim()
  if (trimmed === "[DONE]") {
    return {
      format: "openai",
      contentDelta: "",
      reasoningDelta: "",
      isDone: true,
      finishReason: "stop",
      jsonValid: true,
    }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return {
      format: "generic",
      contentDelta: "",
      reasoningDelta: "",
      isDone: false,
      jsonValid: false,
    }
  }

  const obj = asRecord(parsed)
  if (!obj) {
    return {
      format: "generic",
      contentDelta: "",
      reasoningDelta: "",
      isDone: false,
      jsonValid: true,
    }
  }

  const errMsg = extractErrorFromRecord(obj)
  if (errMsg) {
    const format: DetectedAiFormat =
      obj.type === "error" || eventName === "error" ? "anthropic" : "generic"
    return {
      format,
      contentDelta: "",
      reasoningDelta: "",
      isDone: false,
      errorMessage: errMsg,
      jsonValid: true,
    }
  }

  // 1. Anthropic Messages SSE
  if (
    typeof obj.type === "string" &&
    (obj.type === "message_start" ||
      obj.type === "content_block_start" ||
      obj.type === "content_block_delta" ||
      obj.type === "content_block_stop" ||
      obj.type === "message_delta" ||
      obj.type === "message_stop" ||
      obj.type === "ping")
  ) {
    let contentDelta = ""
    let reasoningDelta = ""
    let finishReason: string | undefined
    let model: string | undefined
    let usage: StreamTokenUsage | undefined
    const isDone = obj.type === "message_stop"

    if (obj.type === "message_start") {
      const messageObj = asRecord(obj.message)
      if (messageObj && typeof messageObj.model === "string") {
        model = messageObj.model
      }
      const usageObj = messageObj ? asRecord(messageObj.usage) : null
      if (usageObj) {
        const inputTokens = readOptionalNumber(usageObj.input_tokens)
        const outputTokens = readOptionalNumber(usageObj.output_tokens)
        if (inputTokens !== undefined || outputTokens !== undefined) {
          usage = { inputTokens, outputTokens }
        }
      }
    } else if (obj.type === "content_block_delta") {
      const deltaObj = asRecord(obj.delta)
      if (deltaObj) {
        if (deltaObj.type === "text_delta" && typeof deltaObj.text === "string") {
          contentDelta = deltaObj.text
        } else if (deltaObj.type === "thinking_delta" && typeof deltaObj.thinking === "string") {
          reasoningDelta = deltaObj.thinking
        } else if (deltaObj.type === "input_json_delta" && typeof deltaObj.partial_json === "string") {
          contentDelta = deltaObj.partial_json
        }
      }
    } else if (obj.type === "message_delta") {
      const deltaObj = asRecord(obj.delta)
      if (deltaObj && typeof deltaObj.stop_reason === "string") {
        finishReason = deltaObj.stop_reason
      }
      const usageObj = asRecord(obj.usage)
      if (usageObj) {
        const outputTokens = readOptionalNumber(usageObj.output_tokens)
        if (outputTokens !== undefined) {
          usage = { outputTokens }
        }
      }
    }

    return {
      format: "anthropic",
      contentDelta,
      reasoningDelta,
      isDone,
      finishReason,
      model,
      usage,
      jsonValid: true,
    }
  }

  // 2. OpenAI Responses API SSE
  if (
    typeof obj.type === "string" &&
    obj.type.startsWith("response.")
  ) {
    let contentDelta = ""
    let reasoningDelta = ""
    let isDone = false
    let model: string | undefined
    let usage: StreamTokenUsage | undefined
    let finishReason: string | undefined

    if (
      (obj.type === "response.output_text.delta" || obj.type === "response.text.delta") &&
      typeof obj.delta === "string"
    ) {
      contentDelta = obj.delta
    } else if (
      (obj.type === "response.reasoning_summary_text.delta" ||
        obj.type === "response.reasoning_text.delta") &&
      typeof obj.delta === "string"
    ) {
      reasoningDelta = obj.delta
    } else if (obj.type === "response.completed" || obj.type === "response.done") {
      isDone = true
      finishReason = "completed"
      const respObj = asRecord(obj.response)
      if (respObj) {
        if (typeof respObj.model === "string") model = respObj.model
        const usageObj = asRecord(respObj.usage)
        if (usageObj) {
          usage = {
            inputTokens: readOptionalNumber(usageObj.input_tokens),
            outputTokens: readOptionalNumber(usageObj.output_tokens),
            totalTokens: readOptionalNumber(usageObj.total_tokens),
          }
        }
      }
    }

    return {
      format: "openai-responses",
      contentDelta,
      reasoningDelta,
      isDone,
      finishReason,
      model,
      usage,
      jsonValid: true,
    }
  }

  // 3. OpenAI Chat Completions (incl. DeepSeek / OpenRouter / vLLM reasoning_content)
  if (Array.isArray(obj.choices)) {
    const firstChoice = asRecord(obj.choices[0])
    const deltaObj = firstChoice ? asRecord(firstChoice.delta) : null
    const messageObj = firstChoice ? asRecord(firstChoice.message) : null

    let contentDelta = ""
    let reasoningDelta = ""
    if (deltaObj) {
      if (typeof deltaObj.content === "string") {
        contentDelta = deltaObj.content
      } else if (Array.isArray(deltaObj.content)) {
        contentDelta = deltaObj.content
          .map((part) => {
            const p = asRecord(part)
            return p && typeof p.text === "string" ? p.text : ""
          })
          .join("")
      }
      if (typeof deltaObj.reasoning_content === "string") {
        reasoningDelta = deltaObj.reasoning_content
      } else if (typeof deltaObj.reasoning === "string") {
        reasoningDelta = deltaObj.reasoning
      }
    } else if (messageObj) {
      if (typeof messageObj.content === "string") contentDelta = messageObj.content
      if (typeof messageObj.reasoning_content === "string") {
        reasoningDelta = messageObj.reasoning_content
      }
    }

    const finishReason =
      firstChoice && typeof firstChoice.finish_reason === "string"
        ? firstChoice.finish_reason
        : undefined
    const model = typeof obj.model === "string" ? obj.model : undefined
    const usageObj = asRecord(obj.usage)
    let usage: StreamTokenUsage | undefined
    if (usageObj) {
      usage = {
        inputTokens: readOptionalNumber(usageObj.prompt_tokens),
        outputTokens: readOptionalNumber(usageObj.completion_tokens),
        totalTokens: readOptionalNumber(usageObj.total_tokens),
      }
    }

    return {
      format: "openai",
      contentDelta,
      reasoningDelta,
      isDone: Boolean(finishReason),
      finishReason,
      model,
      usage,
      jsonValid: true,
    }
  }

  // 4. Gemini streamGenerateContent?alt=sse
  if (Array.isArray(obj.candidates)) {
    const firstCandidate = asRecord(obj.candidates[0])
    const contentObj = firstCandidate ? asRecord(firstCandidate.content) : null
    const parts = contentObj && Array.isArray(contentObj.parts) ? contentObj.parts : []

    let contentDelta = ""
    let reasoningDelta = ""
    for (const part of parts) {
      const partObj = asRecord(part)
      if (!partObj || typeof partObj.text !== "string") continue
      if (partObj.thought === true) {
        reasoningDelta += partObj.text
      } else {
        contentDelta += partObj.text
      }
    }

    const finishReason =
      firstCandidate && typeof firstCandidate.finishReason === "string"
        ? firstCandidate.finishReason
        : undefined
    const model = typeof obj.modelVersion === "string" ? obj.modelVersion : undefined
    const usageObj = asRecord(obj.usageMetadata)
    let usage: StreamTokenUsage | undefined
    if (usageObj) {
      usage = {
        inputTokens: readOptionalNumber(usageObj.promptTokenCount),
        outputTokens: readOptionalNumber(usageObj.candidatesTokenCount),
        totalTokens: readOptionalNumber(usageObj.totalTokenCount),
      }
    }

    return {
      format: "gemini",
      contentDelta,
      reasoningDelta,
      isDone: Boolean(finishReason),
      finishReason,
      model,
      usage,
      jsonValid: true,
    }
  }

  // 5. Ollama /api/chat and /api/generate
  if (
    typeof obj.done === "boolean" &&
    (asRecord(obj.message) !== null || typeof obj.response === "string" || typeof obj.model === "string")
  ) {
    const msgObj = asRecord(obj.message)
    let contentDelta = ""
    let reasoningDelta = ""
    if (msgObj) {
      if (typeof msgObj.content === "string") contentDelta = msgObj.content
      if (typeof msgObj.thinking === "string") reasoningDelta = msgObj.thinking
    } else {
      if (typeof obj.response === "string") contentDelta = obj.response
      if (typeof obj.thinking === "string") reasoningDelta = obj.thinking
    }
    const model = typeof obj.model === "string" ? obj.model : undefined
    const finishReason =
      typeof obj.done_reason === "string"
        ? obj.done_reason
        : obj.done
          ? "stop"
          : undefined
    const inputTokens = readOptionalNumber(obj.prompt_eval_count)
    const outputTokens = readOptionalNumber(obj.eval_count)
    const usage: StreamTokenUsage | undefined =
      inputTokens !== undefined || outputTokens !== undefined
        ? {
            inputTokens,
            outputTokens,
            totalTokens:
              inputTokens !== undefined && outputTokens !== undefined
                ? inputTokens + outputTokens
                : undefined,
          }
        : undefined

    return {
      format: "ollama",
      contentDelta,
      reasoningDelta,
      isDone: obj.done,
      finishReason,
      model,
      usage,
      jsonValid: true,
    }
  }

  return {
    format: "generic",
    contentDelta: "",
    reasoningDelta: "",
    isDone: false,
    jsonValid: true,
  }
}

export interface SseStreamAggregator {
  addBytes(byteCount: number): void
  pushEvent(message: EventSourceMessage, elapsedMs: number): SseTimelineEvent
  pushComment(comment: string, elapsedMs: number): void
  pushParseError(error: Error, elapsedMs: number): void
  setRetry(retryMs: number): void
  setLastId(id: string): void
  addDiagnostic(item: SseDiagnosticItem): void
  finalize(totalMs: number): SseStreamSnapshot
  getSnapshot(currentElapsedMs?: number): SseStreamSnapshot
}

export function createSseStreamAggregator(): SseStreamAggregator {
  const events: SseTimelineEvent[] = []
  const comments: SseCommentRecord[] = []
  const parseErrors: SseParseErrorRecord[] = []
  const extraDiagnostics: SseDiagnosticItem[] = []

  let eventSeq = 0
  let commentSeq = 0
  let parseErrorSeq = 0
  let droppedEventsCount = 0
  let content = ""
  let reasoning = ""
  let contentTruncated = false
  let reasoningTruncated = false
  let detectedFormat: DetectedAiFormat | null = null
  let model: string | null = null
  let finishReason: string | null = null
  let usage: StreamTokenUsage | null = null
  let streamError: string | null = null
  let completed = false
  let retryMs: number | null = null
  let lastEventId: string | null = null

  let receivedBytes = 0
  let ttftMs: number | null = null
  let firstEventMs: number | null = null
  let totalMs = 0
  let contentChunkCount = 0
  let reasoningChunkCount = 0
  let malformedJsonCount = 0

  const appendBounded = (
    current: string,
    delta: string,
    alreadyTruncated: boolean,
  ): { next: string; truncated: boolean } => {
    if (!delta) return { next: current, truncated: alreadyTruncated }
    if (alreadyTruncated) return { next: current, truncated: true }
    const remaining = REALTIME_STREAM_LIMITS.maxAggregatedChars - current.length
    if (remaining <= 0) return { next: current, truncated: true }
    if (delta.length > remaining) {
      return { next: current + delta.slice(0, remaining), truncated: true }
    }
    return { next: current + delta, truncated: false }
  }

  const mergeUsage = (incoming?: StreamTokenUsage) => {
    if (!incoming) return
    const next: StreamTokenUsage = {
      inputTokens: incoming.inputTokens ?? usage?.inputTokens,
      outputTokens: incoming.outputTokens ?? usage?.outputTokens,
      totalTokens: incoming.totalTokens ?? usage?.totalTokens,
    }
    if (
      next.totalTokens === undefined &&
      next.inputTokens !== undefined &&
      next.outputTokens !== undefined
    ) {
      next.totalTokens = next.inputTokens + next.outputTokens
    }
    usage = next
  }

  const buildSnapshot = (elapsedOverride?: number): SseStreamSnapshot => {
    const effectiveTotalMs = Math.max(0, elapsedOverride ?? totalMs)
    const totalChars = content.length + reasoning.length
    const elapsedSec = effectiveTotalMs > 0 ? effectiveTotalMs / 1000 : 0
    const charsPerSecond =
      elapsedSec > 0 ? Math.round((totalChars / elapsedSec) * 10) / 10 : 0
    const eventsPerSecond =
      elapsedSec > 0 ? Math.round((eventSeq / elapsedSec) * 10) / 10 : 0

    const diagnostics: SseDiagnosticItem[] = [...extraDiagnostics]
    if (parseErrors.length > 0) {
      diagnostics.push({
        level: "error",
        code: "parseError",
        detail: `${parseErrors.length}: ${parseErrors[0].message}`,
      })
    }
    if (streamError) {
      diagnostics.push({
        level: "error",
        code: "streamError",
        detail: streamError,
      })
    }
    if (malformedJsonCount > 0 && detectedFormat && detectedFormat !== "generic") {
      diagnostics.push({
        level: "warning",
        code: "malformedJson",
        detail: String(malformedJsonCount),
      })
    }
    if (
      eventSeq > 0 &&
      !completed &&
      detectedFormat &&
      detectedFormat !== "generic"
    ) {
      diagnostics.push({
        level: "warning",
        code: "missingTerminator",
        detail: detectedFormat,
      })
    }
    if (droppedEventsCount > 0) {
      diagnostics.push({
        level: "warning",
        code: "eventsTruncated",
        detail: String(droppedEventsCount),
      })
    }
    if (contentTruncated || reasoningTruncated) {
      diagnostics.push({
        level: "warning",
        code: "contentTruncated",
      })
    }

    return {
      events: [...events],
      droppedEventsCount,
      comments: [...comments],
      parseErrors: [...parseErrors],
      retryMs,
      lastEventId,
      content,
      reasoning,
      contentTruncated,
      reasoningTruncated,
      detectedFormat,
      model,
      finishReason,
      usage: usage ? { ...usage } : null,
      streamError,
      completed,
      metrics: {
        ttftMs,
        firstEventMs,
        totalMs: effectiveTotalMs,
        eventCount: eventSeq,
        contentChunkCount,
        reasoningChunkCount,
        receivedBytes,
        totalChars,
        charsPerSecond,
        eventsPerSecond,
      },
      diagnostics,
    }
  }

  return {
    addBytes(byteCount: number) {
      if (byteCount > 0) receivedBytes += byteCount
    },

    pushEvent(message: EventSourceMessage, elapsedMs: number): SseTimelineEvent {
      eventSeq += 1
      const safeElapsed = Math.max(0, Math.round(elapsedMs))
      totalMs = Math.max(totalMs, safeElapsed)
      if (firstEventMs === null) {
        firstEventMs = safeElapsed
      }
      if (message.id !== undefined) {
        lastEventId = message.id
      }

      const delta = extractAiStreamDelta(message.data, message.event)
      if (delta.format !== "generic" && (!detectedFormat || detectedFormat === "generic")) {
        detectedFormat = delta.format
      } else if (!detectedFormat) {
        detectedFormat = delta.format
      }

      if (delta.model && !model) {
        model = delta.model
      }
      if (delta.finishReason) {
        finishReason = delta.finishReason
      }
      mergeUsage(delta.usage)

      if (delta.errorMessage) {
        streamError = delta.errorMessage
      }
      if (delta.isDone) {
        completed = true
      }
      if (!delta.jsonValid && message.data.trim().startsWith("{")) {
        malformedJsonCount += 1
      }

      if (delta.contentDelta) {
        contentChunkCount += 1
        if (ttftMs === null) ttftMs = safeElapsed
        const updated = appendBounded(content, delta.contentDelta, contentTruncated)
        content = updated.next
        contentTruncated = updated.truncated
      }

      if (delta.reasoningDelta) {
        reasoningChunkCount += 1
        if (ttftMs === null) ttftMs = safeElapsed
        const updated = appendBounded(reasoning, delta.reasoningDelta, reasoningTruncated)
        reasoning = updated.next
        reasoningTruncated = updated.truncated
      }

      const item: SseTimelineEvent = {
        seq: eventSeq,
        elapsedMs: safeElapsed,
        event: message.event ?? "message",
        id: message.id,
        data: message.data,
        byteLength: utf8ByteLength(message.data),
        format: delta.format,
        contentDelta: delta.contentDelta,
        reasoningDelta: delta.reasoningDelta,
        isDone: delta.isDone,
        finishReason: delta.finishReason,
        errorMessage: delta.errorMessage,
        jsonValid: delta.jsonValid,
      }

      if (events.length < REALTIME_STREAM_LIMITS.maxEvents) {
        events.push(item)
      } else {
        droppedEventsCount += 1
      }

      return item
    },

    pushComment(comment: string, elapsedMs: number) {
      commentSeq += 1
      if (comments.length < 500) {
        comments.push({
          seq: commentSeq,
          elapsedMs: Math.max(0, Math.round(elapsedMs)),
          comment,
        })
      }
    },

    pushParseError(error: Error, elapsedMs: number) {
      parseErrorSeq += 1
      if (parseErrors.length < 200) {
        parseErrors.push({
          seq: parseErrorSeq,
          elapsedMs: Math.max(0, Math.round(elapsedMs)),
          message: error.message || "SSE parse error",
          type: error instanceof ParseError ? error.type : undefined,
        })
      }
    },

    setRetry(ms: number) {
      if (Number.isFinite(ms) && ms >= 0) retryMs = ms
    },

    setLastId(id: string) {
      lastEventId = id
    },

    addDiagnostic(item: SseDiagnosticItem) {
      extraDiagnostics.push(item)
    },

    finalize(finalMs: number): SseStreamSnapshot {
      totalMs = Math.max(totalMs, Math.max(0, Math.round(finalMs)))
      if (ttftMs === null && firstEventMs !== null && detectedFormat === "generic") {
        ttftMs = firstEventMs
      }
      return buildSnapshot(totalMs)
    },

    getSnapshot(currentElapsedMs?: number): SseStreamSnapshot {
      return buildSnapshot(currentElapsedMs)
    },
  }
}

function tryExtractSseFromHarJson(rawText: string): string | null {
  const trimmed = rawText.trim()
  if (!trimmed.startsWith("{") || !trimmed.includes("\"entries\"")) return null
  try {
    const parsed = JSON.parse(trimmed) as {
      log?: {
        entries?: Array<{
          response?: {
            content?: { mimeType?: string; text?: string }
          }
        }>
      }
    }
    const entries = parsed?.log?.entries
    if (!Array.isArray(entries)) return null
    for (const entry of entries) {
      const content = entry?.response?.content
      if (!content || typeof content.text !== "string" || !content.text.trim()) continue
      const mime = (content.mimeType ?? "").toLowerCase()
      if (
        mime.includes("text/event-stream") ||
        mime.includes("ndjson") ||
        /^(?:event:|data:|id:|:)/m.test(content.text)
      ) {
        return content.text
      }
    }
  } catch {
    return null
  }
  return null
}

function looksLikeNdjsonStream(text: string): boolean {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length === 0) return false
  if (lines.some((line) => /^(?:data:|event:|id:|retry:|:)/.test(line))) {
    return false
  }
  let validJsonLines = 0
  for (const line of lines.slice(0, 10)) {
    if (!line.startsWith("{")) return false
    try {
      const parsed = JSON.parse(line)
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        validJsonLines += 1
      }
    } catch {
      return false
    }
  }
  return validJsonLines > 0
}

export function parseSseTranscript(rawText: string): SseStreamSnapshot {
  const byteLen = utf8ByteLength(rawText)
  if (byteLen > REALTIME_STREAM_LIMITS.maxPlaybackInputBytes) {
    throw new RealtimeStreamError(
      "playbackTooLarge",
      formatByteSize(REALTIME_STREAM_LIMITS.maxPlaybackInputBytes),
    )
  }
  if (!rawText.trim()) {
    throw new RealtimeStreamError("playbackEmpty")
  }

  const aggregator = createSseStreamAggregator()
  let sourceText = rawText

  const extractedFromHar = tryExtractSseFromHarJson(rawText)
  if (extractedFromHar !== null) {
    sourceText = extractedFromHar
    aggregator.addDiagnostic({ level: "info", code: "harExtracted" })
  }

  aggregator.addBytes(utf8ByteLength(sourceText))

  if (looksLikeNdjsonStream(sourceText)) {
    aggregator.addDiagnostic({ level: "info", code: "ndjsonDetected" })
    const lines = sourceText.split(/\r?\n/)
    let lineIndex = 0
    for (const rawLine of lines) {
      const trimmed = rawLine.trim()
      if (!trimmed) continue
      lineIndex += 1
      aggregator.pushEvent({ data: trimmed, event: "ndjson" }, lineIndex * 10)
    }
    return aggregator.finalize(lineIndex * 10)
  }

  let simulatedElapsedMs = 0
  const parser = createParser({
    maxBufferSize: REALTIME_STREAM_LIMITS.maxParserBufferChars,
    onEvent(event) {
      simulatedElapsedMs += 25
      aggregator.pushEvent(event, simulatedElapsedMs)
    },
    onComment(comment) {
      aggregator.pushComment(comment, simulatedElapsedMs)
    },
    onRetry(retry) {
      aggregator.setRetry(retry)
    },
    onId(id) {
      aggregator.setLastId(id)
    },
    onError(error) {
      aggregator.pushParseError(error, simulatedElapsedMs)
    },
  })

  try {
    // Ensure trailing blank line if standard SSE transcript ended right after a data line
    const normalized = sourceText.endsWith("\n\n") || sourceText.endsWith("\r\n\r\n")
      ? sourceText
      : `${sourceText}\n\n`
    parser.feed(normalized)
    parser.reset({ consume: true })
  } catch (error) {
    if (error instanceof ParseError && error.type === "max-buffer-size-exceeded") {
      throw new RealtimeStreamError("parserBufferExceeded", error.message)
    }
    aggregator.pushParseError(
      error instanceof Error ? error : new Error(String(error)),
      simulatedElapsedMs,
    )
  }

  return aggregator.finalize(simulatedElapsedMs)
}

export function buildMockSseChunks(scenario: MockSseScenarioId): MockSseChunk[] {
  if (scenario === "anthropic-thinking") {
    const events: Array<{ event: string; payload: unknown; delayMs: number }> = [
      {
        event: "message_start",
        payload: {
          type: "message_start",
          message: {
            id: "msg_mock_01",
            type: "message",
            role: "assistant",
            model: "claude-sonnet-4-mock",
            usage: { input_tokens: 42, output_tokens: 0 },
          },
        },
        delayMs: 120,
      },
      {
        event: "content_block_start",
        payload: { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } },
        delayMs: 40,
      },
      {
        event: "content_block_delta",
        payload: {
          type: "content_block_delta",
          index: 0,
          delta: { type: "thinking_delta", thinking: "Step 1: Compare unidirectional SSE against full-duplex WebSocket frames.\n" },
        },
        delayMs: 85,
      },
      {
        event: "content_block_delta",
        payload: {
          type: "content_block_delta",
          index: 0,
          delta: { type: "thinking_delta", thinking: "Step 2: Highlight HTTP/2 compatibility, backpressure, and TTFT latency." },
        },
        delayMs: 95,
      },
      {
        event: "content_block_stop",
        payload: { type: "content_block_stop", index: 0 },
        delayMs: 35,
      },
      {
        event: "content_block_start",
        payload: { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
        delayMs: 45,
      },
      {
        event: "content_block_delta",
        payload: {
          type: "content_block_delta",
          index: 1,
          delta: { type: "text_delta", text: "### SSE vs WebSocket for AI Streaming\n\n" },
        },
        delayMs: 70,
      },
      {
        event: "content_block_delta",
        payload: {
          type: "content_block_delta",
          index: 1,
          delta: { type: "text_delta", text: "- **SSE (`text/event-stream`)**: Ideal for server-to-client token generation over standard HTTP/HTTPS with easy POST JSON payloads.\n" },
        },
        delayMs: 80,
      },
      {
        event: "content_block_delta",
        payload: {
          type: "content_block_delta",
          index: 1,
          delta: { type: "text_delta", text: "- **WebSocket (`wss://`)**: Best for bidirectional real-time voice, agent interrupts, and binary frames." },
        },
        delayMs: 85,
      },
      {
        event: "content_block_stop",
        payload: { type: "content_block_stop", index: 1 },
        delayMs: 30,
      },
      {
        event: "message_delta",
        payload: {
          type: "message_delta",
          delta: { stop_reason: "end_turn" },
          usage: { output_tokens: 68 },
        },
        delayMs: 45,
      },
      {
        event: "message_stop",
        payload: { type: "message_stop" },
        delayMs: 30,
      },
    ]

    return events.map((item) => ({
      raw: `event: ${item.event}\ndata: ${JSON.stringify(item.payload)}\n\n`,
      delayMs: item.delayMs,
    }))
  }

  if (scenario === "gemini-thought") {
    const chunks: Array<{ payload: unknown; delayMs: number }> = [
      {
        payload: {
          modelVersion: "gemini-2.5-flash-mock",
          candidates: [
            {
              content: {
                role: "model",
                parts: [{ thought: true, text: "Analyzing why TTFT shapes perceived responsiveness in chat UIs..." }],
              },
            },
          ],
        },
        delayMs: 135,
      },
      {
        payload: {
          modelVersion: "gemini-2.5-flash-mock",
          candidates: [
            {
              content: {
                role: "model",
                parts: [{ text: "1. **Low TTFT** gives users immediate visual feedback under 300 ms.\n" }],
              },
            },
          ],
        },
        delayMs: 80,
      },
      {
        payload: {
          modelVersion: "gemini-2.5-flash-mock",
          candidates: [
            {
              content: {
                role: "model",
                parts: [{ text: "2. **Steady token throughput** prevents jittery reading experiences.\n" }],
              },
            },
          ],
        },
        delayMs: 80,
      },
      {
        payload: {
          modelVersion: "gemini-2.5-flash-mock",
          candidates: [
            {
              content: {
                role: "model",
                parts: [{ text: "3. **Graceful AbortController cancellation** stops wasted billing immediately." }],
              },
              finishReason: "STOP",
            },
          ],
          usageMetadata: {
            promptTokenCount: 28,
            candidatesTokenCount: 44,
            totalTokenCount: 72,
          },
        },
        delayMs: 80,
      },
    ]

    return chunks.map((item) => ({
      raw: `data: ${JSON.stringify(item.payload)}\n\n`,
      delayMs: item.delayMs,
    }))
  }

  // Default: openai-reasoning (compatible with OpenAI / DeepSeek R1 / vLLM)
  const openaiChunks: Array<{ raw: string; delayMs: number }> = [
    { raw: ": stream-keepalive\nretry: 3000\n\n", delayMs: 60 },
    {
      raw: `id: evt_1\ndata: ${JSON.stringify({
        id: "chatcmpl-mock-01",
        model: "gpt-4o-reasoning-mock",
        choices: [{ index: 0, delta: { role: "assistant", reasoning_content: "Checking SSE framing rules: each event ends with a blank line (\\n\\n). " }, finish_reason: null }],
      })}\n\n`,
      delayMs: 110,
    },
    {
      raw: `id: evt_2\ndata: ${JSON.stringify({
        id: "chatcmpl-mock-01",
        model: "gpt-4o-reasoning-mock",
        choices: [{ index: 0, delta: { reasoning_content: "Formatting a concise 3-point checklist for debugging LLM streams." }, finish_reason: null }],
      })}\n\n`,
      delayMs: 85,
    },
    {
      raw: `id: evt_3\ndata: ${JSON.stringify({
        id: "chatcmpl-mock-01",
        model: "gpt-4o-reasoning-mock",
        choices: [{ index: 0, delta: { content: "### AI SSE Debugging Checklist\n\n1. **Inspect TTFT**: " }, finish_reason: null }],
      })}\n\n`,
      delayMs: 75,
    },
    {
      raw: `id: evt_4\ndata: ${JSON.stringify({
        id: "chatcmpl-mock-01",
        model: "gpt-4o-reasoning-mock",
        choices: [{ index: 0, delta: { content: "Measure latency from request dispatch to the first content or reasoning delta.\n" }, finish_reason: null }],
      })}\n\n`,
      delayMs: 75,
    },
    {
      raw: `id: evt_5\ndata: ${JSON.stringify({
        id: "chatcmpl-mock-01",
        model: "gpt-4o-reasoning-mock",
        choices: [{ index: 0, delta: { content: "2. **Disable proxy buffering**: Set `X-Accel-Buffering: no` on Nginx gateways.\n" }, finish_reason: null }],
      })}\n\n`,
      delayMs: 75,
    },
    {
      raw: `id: evt_6\ndata: ${JSON.stringify({
        id: "chatcmpl-mock-01",
        model: "gpt-4o-reasoning-mock",
        choices: [{ index: 0, delta: { content: "3. **Verify clean termination**: Confirm `finish_reason: \"stop\"` and `[DONE]` arrive." }, finish_reason: "stop" }],
      })}\n\n`,
      delayMs: 75,
    },
    {
      raw: `id: evt_7\ndata: ${JSON.stringify({
        id: "chatcmpl-mock-01",
        model: "gpt-4o-reasoning-mock",
        choices: [],
        usage: { prompt_tokens: 36, completion_tokens: 61, total_tokens: 97 },
      })}\n\n`,
      delayMs: 45,
    },
    { raw: "data: [DONE]\n\n", delayMs: 30 },
  ]
  return openaiChunks
}

export const SAMPLE_PLAYBACK_TRANSCRIPTS: Record<PlaybackSampleId, string> = {
  "openai-reasoning": buildMockSseChunks("openai-reasoning")
    .map((chunk) => chunk.raw)
    .join(""),
  "anthropic-thinking": buildMockSseChunks("anthropic-thinking")
    .map((chunk) => chunk.raw)
    .join(""),
  "error-diagnostic": [
    ": captured from gateway trace",
    "retry: 5000",
    "id: chunk-1",
    'data: {"id":"chatcmpl-err","model":"gpt-4o-mini","choices":[{"index":0,"delta":{"content":"Partial response before rate limit..."}}]}',
    "",
    "id: chunk-2",
    "data: {malformed-json-truncated-mid-packet",
    "",
    "event: error",
    'data: {"error":{"type":"rate_limit_error","message":"Upstream token rate limit exceeded (429)"}}',
    "",
  ].join("\n"),
}

export function parseHexPayload(raw: string): Uint8Array {
  const cleaned = raw
    .replace(/0x/gi, "")
    .replace(/[\s,:\-_]+/g, "")
  if (!cleaned) {
    throw new RealtimeStreamError("invalidHexPayload")
  }
  if (cleaned.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(cleaned)) {
    throw new RealtimeStreamError("invalidHexPayload")
  }
  const byteLength = cleaned.length / 2
  if (byteLength > REALTIME_STREAM_LIMITS.maxHexBytes) {
    throw new RealtimeStreamError(
      "payloadTooLarge",
      formatByteSize(REALTIME_STREAM_LIMITS.maxHexBytes),
    )
  }
  const bytes = new Uint8Array(byteLength)
  for (let i = 0; i < byteLength; i += 1) {
    bytes[i] = Number.parseInt(cleaned.slice(i * 2, i * 2 + 2), 16)
  }
  return bytes
}

export function bytesToHexDump(
  bytes: Uint8Array,
  maxBytes = 4096,
): { hex: string; truncated: boolean } {
  const truncated = bytes.byteLength > maxBytes
  const slice = truncated ? bytes.subarray(0, maxBytes) : bytes
  const parts: string[] = new Array(slice.length)
  for (let i = 0; i < slice.length; i += 1) {
    parts[i] = slice[i].toString(16).padStart(2, "0").toUpperCase()
  }
  return { hex: parts.join(" "), truncated }
}

export function formatJsonPayload(raw: string): {
  formatted: string
  valid: boolean
  error?: string
} {
  try {
    const parsed = JSON.parse(raw)
    return { formatted: JSON.stringify(parsed, null, 2), valid: true }
  } catch (error) {
    return {
      formatted: raw,
      valid: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function formatDurationMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "-"
  if (ms < 1000) return `${Math.round(ms)} ms`
  return `${(ms / 1000).toFixed(2)} s`
}

export function filterSseEvents(
  events: SseTimelineEvent[],
  filter: SseEventFilter,
): SseTimelineEvent[] {
  const normalizedQuery = filter.query.trim().toLowerCase()
  const normalizedType = filter.eventType.trim().toLowerCase()
  return events.filter((item) => {
    if (filter.onlyErrors && !item.errorMessage && (item.jsonValid || !item.data.trim().startsWith("{"))) {
      return false
    }
    if (normalizedType && normalizedType !== "all" && item.event.toLowerCase() !== normalizedType) {
      return false
    }
    if (normalizedQuery) {
      const haystack = `${item.event} ${item.id ?? ""} ${item.data} ${item.contentDelta} ${item.reasoningDelta} ${item.errorMessage ?? ""}`.toLowerCase()
      if (!haystack.includes(normalizedQuery)) return false
    }
    return true
  })
}

export function filterWsFrames(
  frames: WsFrameRecord[],
  filter: WsFrameFilter,
): WsFrameRecord[] {
  const normalizedQuery = filter.query.trim().toLowerCase()
  return frames.filter((frame) => {
    if (filter.direction !== "all" && frame.direction !== filter.direction) {
      return false
    }
    if (filter.kind !== "all" && frame.kind !== filter.kind) {
      return false
    }
    if (normalizedQuery) {
      const haystack = `${frame.kind} ${frame.payloadText} ${frame.hexPreview ?? ""}`.toLowerCase()
      if (!haystack.includes(normalizedQuery)) return false
    }
    return true
  })
}

export function exportSseSnapshotAsMarkdown(
  snapshot: SseStreamSnapshot,
  meta?: { endpoint?: string; method?: string; mode?: string },
): string {
  const lines: string[] = ["# AI SSE Stream Report", ""]
  if (meta?.endpoint) {
    lines.push(`- **Endpoint**: \`${meta.method ? `${meta.method} ` : ""}${stripUrlCredentials(meta.endpoint)}\``)
  }
  if (snapshot.detectedFormat) {
    lines.push(`- **Detected Format**: \`${snapshot.detectedFormat}\``)
  }
  if (snapshot.model) {
    lines.push(`- **Model**: \`${snapshot.model}\``)
  }
  if (snapshot.finishReason) {
    lines.push(`- **Finish Reason**: \`${snapshot.finishReason}\``)
  }
  lines.push(
    `- **TTFT**: ${formatDurationMs(snapshot.metrics.ttftMs)}`,
    `- **Total Duration**: ${formatDurationMs(snapshot.metrics.totalMs)}`,
    `- **Events**: ${snapshot.metrics.eventCount} (${formatByteSize(snapshot.metrics.receivedBytes)})`,
    `- **Throughput**: ${snapshot.metrics.charsPerSecond} chars/s`,
  )
  if (snapshot.usage) {
    lines.push(
      `- **Usage**: input=${snapshot.usage.inputTokens ?? "-"}, output=${snapshot.usage.outputTokens ?? "-"}, total=${snapshot.usage.totalTokens ?? "-"}`,
    )
  }
  lines.push("")

  if (snapshot.reasoning) {
    lines.push("## Reasoning / Thinking", "", "```text", snapshot.reasoning, "```", "")
  }

  lines.push("## Aggregated Response", "", snapshot.content || "_(empty)_", "")

  if (snapshot.diagnostics.length > 0) {
    lines.push("## Diagnostics", "")
    for (const diag of snapshot.diagnostics) {
      lines.push(`- [${diag.level.toUpperCase()}] ${diag.code}${diag.detail ? `: ${diag.detail}` : ""}`)
    }
    lines.push("")
  }

  return lines.join("\n")
}

export function exportSseSnapshotAsJson(
  snapshot: SseStreamSnapshot,
  meta?: { endpoint?: string; method?: string; headers?: HeaderEntry[] },
): string {
  return JSON.stringify(
    {
      meta: meta
        ? {
            endpoint: meta.endpoint ? stripUrlCredentials(meta.endpoint) : undefined,
            method: meta.method,
            headers: meta.headers ? redactHeadersForExport(meta.headers) : undefined,
          }
        : undefined,
      detectedFormat: snapshot.detectedFormat,
      model: snapshot.model,
      finishReason: snapshot.finishReason,
      completed: snapshot.completed,
      streamError: snapshot.streamError,
      usage: snapshot.usage,
      metrics: snapshot.metrics,
      reasoning: snapshot.reasoning,
      content: snapshot.content,
      diagnostics: snapshot.diagnostics,
      events: snapshot.events,
    },
    null,
    2,
  )
}

export function exportWsFramesAsJson(
  frames: WsFrameRecord[],
  meta?: { url?: string; subprotocols?: string[] },
): string {
  return JSON.stringify(
    {
      meta: {
        url: meta?.url ? stripUrlCredentials(meta.url) : undefined,
        subprotocols: meta?.subprotocols ?? [],
        frameCount: frames.length,
        exportedAt: new Date().toISOString(),
      },
      frames,
    },
    null,
    2,
  )
}

export function exportWsFramesAsNdjson(frames: WsFrameRecord[]): string {
  return frames.map((frame) => JSON.stringify(frame)).join("\n")
}

export function validatePlaybackTextFile(
  file: Pick<File, "name" | "type" | "size">,
): void {
  if (file.size <= 0) {
    throw new RealtimeStreamError("playbackEmpty")
  }
  if (file.size > REALTIME_STREAM_LIMITS.maxPlaybackInputBytes) {
    throw new RealtimeStreamError(
      "playbackTooLarge",
      formatByteSize(REALTIME_STREAM_LIMITS.maxPlaybackInputBytes),
    )
  }

  const mime = (file.type || "").split(";")[0].trim().toLowerCase()
  const lowerName = file.name.trim().toLowerCase()
  const extMatch = /\.[^.]+$/.exec(lowerName)
  const ext = extMatch ? extMatch[0] : ""

  if (mime && mime !== "application/octet-stream") {
    if (!ALLOWED_PLAYBACK_MIMES.has(mime)) {
      throw new RealtimeStreamError("invalidFileMime", mime)
    }
    return
  }

  if (!ext || !ALLOWED_PLAYBACK_EXTENSIONS.has(ext)) {
    throw new RealtimeStreamError("invalidFileMime", mime || ext || "unknown")
  }
}

export function unwrapIncomingStreamInput(value: unknown): IncomingStreamTarget | null {
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (!trimmed) return null
    if (utf8ByteLength(value) > REALTIME_STREAM_LIMITS.maxPlaybackInputBytes) {
      return null
    }
    if (!/[\r\n]/.test(trimmed)) {
      try {
        const ws = validateWebSocketUrl(trimmed)
        return { tab: "websocket", url: ws.toString() }
      } catch {
        // Not a WS URL
      }
      try {
        const http = validateSseUrl(trimmed)
        return { tab: "sse", url: http.toString() }
      } catch {
        // Not an HTTP URL
      }
    }
    return { tab: "playback", text: value }
  }

  if (typeof File !== "undefined" && value instanceof File) {
    try {
      validatePlaybackTextFile(value)
      return { tab: "playback", file: value }
    } catch {
      return null
    }
  }

  // Raw non-File Blob: require explicit allowed text/SSE/JSON MIME & bounded size (reject empty or binary MIME)
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    const mime = (value.type || "").split(";")[0].trim().toLowerCase()
    if (
      value.size <= 0 ||
      value.size > REALTIME_STREAM_LIMITS.maxPlaybackInputBytes ||
      !mime ||
      !ALLOWED_PLAYBACK_MIMES.has(mime)
    ) {
      return null
    }
    const ext = mime.includes("json") ? ".json" : mime === "text/event-stream" ? ".sse" : ".txt"
    const wrapped = new File([value], `incoming-stream${ext}`, { type: mime })
    return { tab: "playback", file: wrapped }
  }

  if (value !== null && typeof value === "object" && !ArrayBuffer.isView(value) && !(value instanceof ArrayBuffer)) {
    try {
      const serialized = JSON.stringify(value, null, 2)
      if (!serialized || utf8ByteLength(serialized) > REALTIME_STREAM_LIMITS.maxPlaybackInputBytes) {
        return null
      }
      return { tab: "playback", text: serialized }
    } catch {
      return null
    }
  }

  return null
}
