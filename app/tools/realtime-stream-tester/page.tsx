"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FileJson,
  FileText,
  HeartPulse,
  Info,
  Loader2,
  Play,
  Plug,
  Plus,
  Radio,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Unplug,
  Wand2,
} from "lucide-react"

import { FileDropZone } from "@/components/tools/file-drop-zone"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  WebSocketDebugClient,
  normalizeRealtimeStreamError,
  runLiveSseStream,
  runMockSseStream,
  type WsConnectionStatus,
} from "@/lib/realtime-stream-tester-client"
import {
  REALTIME_STREAM_LIMITS,
  SAMPLE_PLAYBACK_TRANSCRIPTS,
  SSE_PRESETS,
  clearSensitiveHeaderValues,
  createPresetHeaderEntries,
  detectMixedContentWarning,
  exportSseSnapshotAsJson,
  exportSseSnapshotAsMarkdown,
  exportWsFramesAsJson,
  exportWsFramesAsNdjson,
  filterSseEvents,
  filterWsFrames,
  formatByteSize,
  formatDurationMs,
  formatJsonPayload,
  isSensitiveHeaderName,
  parseHexPayload,
  parseSseTranscript,
  unwrapIncomingStreamInput,
  utf8ByteLength,
  validatePlaybackTextFile,
  type HeaderEntry,
  type MockSseScenarioId,
  type PlaybackSampleId,
  type RealtimeStreamError,
  type RealtimeStreamErrorCode,
  type SseDiagnosticItem,
  type SseHttpMethod,
  type SsePresetId,
  type SseStreamSnapshot,
  type WsFrameDirection,
  type WsFrameRecord,
} from "@/lib/realtime-stream-tester-tools"
import { zhRealtimeStreamTester } from "@/lib/translations/zh-namespaces/realtimeStreamTester"

type StreamTab = "sse" | "websocket" | "playback"
type SseStatus = "idle" | "streaming" | "completed" | "stopped" | "error"
type SseViewMode = "split" | "aggregated" | "timeline"
type HeartbeatMode = "off" | "15" | "30" | "custom"
type WsPayloadMode = "text" | "json" | "hex"

const PLAYBACK_FILE_ACCEPT =
  ".sse,.txt,.log,.json,.ndjson,.jsonl,.har,.md,.stream,text/plain,text/event-stream,application/json,application/x-ndjson,application/jsonl"

function resolveFeatureTab(rawFeature: string | undefined): StreamTab | null {
  if (!rawFeature) return null
  const normalized = rawFeature.trim().toLowerCase()
  if (
    normalized === "sse" ||
    normalized === "ai" ||
    normalized === "stream" ||
    normalized === "openai" ||
    normalized === "anthropic" ||
    normalized === "gemini" ||
    normalized === "ollama"
  ) {
    return "sse"
  }
  if (
    normalized === "websocket" ||
    normalized === "ws" ||
    normalized === "wss" ||
    normalized === "socket"
  ) {
    return "websocket"
  }
  if (
    normalized === "playback" ||
    normalized === "replay" ||
    normalized === "log" ||
    normalized === "offline" ||
    normalized === "har"
  ) {
    return "playback"
  }
  return null
}

const ERROR_KEY_MAP: Record<RealtimeStreamErrorCode, string> = {
  invalidUrl: "errInvalidUrl",
  unsupportedProtocol: "errUnsupportedProtocol",
  invalidHttpMethod: "errInvalidHttpMethod",
  invalidHeaderName: "errInvalidHeaderName",
  invalidHeaderValue: "errInvalidHeaderValue",
  tooManyHeaders: "errTooManyHeaders",
  invalidJsonBody: "errInvalidJsonBody",
  invalidSubprotocol: "errInvalidSubprotocol",
  invalidHexPayload: "errInvalidHexPayload",
  payloadTooLarge: "errPayloadTooLarge",
  streamByteLimitExceeded: "errStreamByteLimitExceeded",
  parserBufferExceeded: "errParserBufferExceeded",
  httpError: "errHttpError",
  networkError: "errNetworkError",
  aborted: "errAborted",
  wsNotConnected: "errWsNotConnected",
  wsConnectFailed: "errWsConnectFailed",
  playbackEmpty: "errPlaybackEmpty",
  playbackTooLarge: "errPlaybackTooLarge",
  invalidFileMime: "errInvalidFileMime",
  invalidHeartbeatInterval: "errInvalidHeartbeatInterval",
}

function formatErrorMessage(
  t: (key: string) => string,
  error: { code: RealtimeStreamErrorCode; detail?: string },
): string {
  const key = ERROR_KEY_MAP[error.code]
  const template = t(key)
  return template.replace("{detail}", error.detail ?? "")
}

function formatDiagnosticMessage(
  t: (key: string) => string,
  item: SseDiagnosticItem,
): string {
  const map: Record<SseDiagnosticItem["code"], string> = {
    parseError: "diagParseError",
    streamError: "diagStreamError",
    missingTerminator: "diagMissingTerminator",
    malformedJson: "diagMalformedJson",
    eventsTruncated: "diagEventsTruncated",
    contentTruncated: "diagContentTruncated",
    harExtracted: "diagHarExtracted",
    ndjsonDetected: "diagNdjsonDetected",
  }
  return t(map[item.code]).replace("{detail}", item.detail ?? "")
}

export default function RealtimeStreamTesterPage() {
  const t = useTranslations("realtimeStreamTester", zhRealtimeStreamTester)
  const runtimeParams = useToolRuntimeParams()
  const { toast } = useToast()

  const [activeTab, setActiveTab] = useState<StreamTab>(
    () => resolveFeatureTab(runtimeParams?.feature) ?? "sse",
  )

  // --- Tab 1: AI SSE state ---
  const [ssePreset, setSsePreset] = useState<SsePresetId>("openai")
  const [sseMethod, setSseMethod] = useState<SseHttpMethod>(SSE_PRESETS.openai.method)
  const [sseUrl, setSseUrl] = useState<string>(SSE_PRESETS.openai.url)
  const [sseHeaders, setSseHeaders] = useState<HeaderEntry[]>(() =>
    createPresetHeaderEntries("openai"),
  )
  const [revealedHeaderIds, setRevealedHeaderIds] = useState<Set<string>>(() => new Set())
  const [sseBody, setSseBody] = useState<string>(SSE_PRESETS.openai.body)
  const [mockScenario, setMockScenario] = useState<MockSseScenarioId>("openai-reasoning")
  const [sseStatus, setSseStatus] = useState<SseStatus>("idle")
  const [sseHttpStatus, setSseHttpStatus] = useState<{ status: number; statusText: string } | null>(
    null,
  )
  const [sseSnapshot, setSseSnapshot] = useState<SseStreamSnapshot | null>(null)
  const [sseError, setSseError] = useState<{ code: RealtimeStreamErrorCode; detail?: string } | null>(
    null,
  )
  const [sseViewMode, setSseViewMode] = useState<SseViewMode>("split")
  const [showSseReasoning, setShowSseReasoning] = useState(true)
  const [sseEventTypeFilter, setSseEventTypeFilter] = useState("all")
  const [sseEventQuery, setSseEventQuery] = useState("")
  const [sseOnlyErrors, setSseOnlyErrors] = useState(false)

  // --- Tab 2: WebSocket state ---
  const [wsUrl, setWsUrl] = useState("wss://echo.websocket.events")
  const [wsSubprotocols, setWsSubprotocols] = useState("")
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>("disconnected")
  const [wsStatusDetail, setWsStatusDetail] = useState("")
  const [wsError, setWsError] = useState<{ code: RealtimeStreamErrorCode; detail?: string } | null>(
    null,
  )
  const [pageProtocol, setPageProtocol] = useState("")
  const [heartbeatMode, setHeartbeatMode] = useState<HeartbeatMode>("off")
  const [heartbeatCustomSeconds, setHeartbeatCustomSeconds] = useState("20")
  const [heartbeatPayload, setHeartbeatPayload] = useState("{\"type\":\"ping\"}")
  const [heartbeatSentCount, setHeartbeatSentCount] = useState(0)
  const [wsPayloadMode, setWsPayloadMode] = useState<WsPayloadMode>("json")
  const [wsPayloadText, setWsPayloadText] = useState(
    "{\n  \"type\": \"hello\",\n  \"client\": \"realtime-stream-tester\"\n}",
  )
  const [wsFrames, setWsFrames] = useState<WsFrameRecord[]>([])
  const [wsFramesTruncated, setWsFramesTruncated] = useState(false)
  const [wsDirectionFilter, setWsDirectionFilter] = useState<"all" | WsFrameDirection>("all")
  const [wsKindFilter, setWsKindFilter] = useState<"all" | "text" | "json" | "binary" | "ping">(
    "all",
  )
  const [wsQueryFilter, setWsQueryFilter] = useState("")

  // --- Tab 3: Offline SSE Playback state ---
  const [playbackInput, setPlaybackInput] = useState("")
  const [playbackSnapshot, setPlaybackSnapshot] = useState<SseStreamSnapshot | null>(null)
  const [playbackError, setPlaybackError] = useState<{
    code: RealtimeStreamErrorCode
    detail?: string
  } | null>(null)
  const [showPlaybackReasoning, setShowPlaybackReasoning] = useState(true)
  const [playbackEventQuery, setPlaybackEventQuery] = useState("")
  const [playbackOnlyErrors, setPlaybackOnlyErrors] = useState(false)

  // Shared UI states & refs
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const sseSeqRef = useRef(0)
  const sseAbortRef = useRef<AbortController | null>(null)
  const headerCounterRef = useRef(100)
  const wsClientRef = useRef<WebSocketDebugClient | null>(null)
  const downloadTimersRef = useRef<Map<ReturnType<typeof setTimeout>, string>>(new Map())
  const copyTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set())
  const headersRef = useRef<HeaderEntry[]>(sseHeaders)
  const activeTabRef = useRef<StreamTab>(activeTab)

  useEffect(() => {
    headersRef.current = sseHeaders
  }, [sseHeaders])

  useEffect(() => {
    activeTabRef.current = activeTab
  }, [activeTab])

  // Detect current page protocol on client mount for Mixed Content checks
  useEffect(() => {
    if (typeof window !== "undefined") {
      setPageProtocol(window.location.protocol)
    }
  }, [])

  // Full cleanup on unmount: abort SSE, dispose WS & heartbeat, clear copy/download timers + revoke Object URLs, wipe sensitive headers
  useEffect(() => {
    const downloadTimers = downloadTimersRef.current
    const copyTimers = copyTimersRef.current
    return () => {
      sseSeqRef.current += 1
      sseAbortRef.current?.abort()
      sseAbortRef.current = null
      wsClientRef.current?.dispose()
      wsClientRef.current = null
      headersRef.current = clearSensitiveHeaderValues(headersRef.current)

      for (const [timer, url] of downloadTimers.entries()) {
        clearTimeout(timer)
        URL.revokeObjectURL(url)
      }
      downloadTimers.clear()

      for (const timer of copyTimers.values()) {
        clearTimeout(timer)
      }
      copyTimers.clear()
    }
  }, [])

  const triggerTextDownload = useCallback(
    (content: string, filename: string, mimeType: string) => {
      const blob = new Blob([content], { type: mimeType })
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = filename
      document.body.appendChild(link)
      link.click()
      link.remove()
      const timer = setTimeout(() => {
        URL.revokeObjectURL(url)
        downloadTimersRef.current.delete(timer)
      }, 1000)
      downloadTimersRef.current.set(timer, url)
      toast({ title: t("exportedToast") })
    },
    [t, toast],
  )

  const handleCopy = useCallback(
    async (text: string, id: string) => {
      const ok = await copyTextToClipboard(text)
      if (!ok) return
      setCopiedId(id)
      toast({ title: t("copiedToast") })
      const timer = setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev))
        copyTimersRef.current.delete(timer)
      }, 1600)
      copyTimersRef.current.add(timer)
    },
    [t, toast],
  )

  const abortActiveSse = useCallback(() => {
    sseSeqRef.current += 1
    sseAbortRef.current?.abort()
    sseAbortRef.current = null
  }, [])

  const disconnectActiveWs = useCallback(() => {
    wsClientRef.current?.disconnect(1000, "Switched view")
  }, [])

  const transitionToTab = useCallback(
    (nextTab: StreamTab) => {
      const currentTab = activeTabRef.current
      if (nextTab === currentTab) return
      if (currentTab === "sse") {
        abortActiveSse()
        setSseStatus((prev) => (prev === "streaming" ? "stopped" : prev))
        setSseHeaders((prev) => clearSensitiveHeaderValues(prev))
        setRevealedHeaderIds(new Set())
      }
      if (currentTab === "websocket") {
        disconnectActiveWs()
      }
      activeTabRef.current = nextTab
      setActiveTab(nextTab)
    },
    [abortActiveSse, disconnectActiveWs],
  )

  // Sync deep-linked ?feature= param with full tab-leave cleanup
  useEffect(() => {
    const resolved = resolveFeatureTab(runtimeParams?.feature)
    if (resolved) transitionToTab(resolved)
  }, [runtimeParams?.feature, transitionToTab])

  const handleTabChange = useCallback(
    (nextValue: string) => {
      transitionToTab(nextValue as StreamTab)
    },
    [transitionToTab],
  )

  // Incoming transfer from other tools
  useIncomingInput((transfer) => {
    const parsed = unwrapIncomingStreamInput(transfer.value)
    if (!parsed) {
      toast({ title: t("incomingRejectedToast"), variant: "destructive" })
      return
    }
    if (parsed.tab === "sse") {
      transitionToTab("sse")
      abortActiveSse()
      setSseUrl(parsed.url)
      setSseError(null)
      toast({ title: t("incomingSseUrlToast") })
      return
    }
    if (parsed.tab === "websocket") {
      transitionToTab("websocket")
      disconnectActiveWs()
      setWsUrl(parsed.url)
      setWsError(null)
      toast({ title: t("incomingWsUrlToast") })
      return
    }
    if ("file" in parsed) {
      void parsed.file
        .text()
        .then((text) => {
          const snapshot = parseSseTranscript(text)
          transitionToTab("playback")
          setPlaybackInput(text)
          setPlaybackSnapshot(snapshot)
          setPlaybackError(null)
          toast({ title: t("incomingPlaybackToast") })
        })
        .catch((err) => {
          const normalized = normalizeRealtimeStreamError(err)
          toast({
            title: formatErrorMessage(t, normalized),
            variant: "destructive",
          })
        })
      return
    }
    try {
      const snapshot = parseSseTranscript(parsed.text)
      transitionToTab("playback")
      setPlaybackInput(parsed.text)
      setPlaybackSnapshot(snapshot)
      setPlaybackError(null)
      toast({ title: t("incomingPlaybackToast") })
    } catch (err) {
      const normalized = normalizeRealtimeStreamError(err)
      toast({
        title: formatErrorMessage(t, normalized),
        variant: "destructive",
      })
    }
  })

  // --- SSE handlers ---
  const handleSelectPreset = useCallback(
    (presetId: SsePresetId) => {
      abortActiveSse()
      const preset = SSE_PRESETS[presetId]
      setSsePreset(presetId)
      setSseMethod(preset.method)
      setSseUrl(preset.url)
      setSseHeaders(createPresetHeaderEntries(presetId))
      setRevealedHeaderIds(new Set())
      setSseBody(preset.body)
      setSseError(null)
      setSseStatus("idle")
    },
    [abortActiveSse],
  )

  const handleAddHeader = useCallback(() => {
    if (sseHeaders.length >= REALTIME_STREAM_LIMITS.maxHeaders) {
      setSseError({ code: "tooManyHeaders" })
      return
    }
    headerCounterRef.current += 1
    setSseHeaders((prev) => [
      ...prev,
      {
        id: `custom-h-${headerCounterRef.current}`,
        key: "",
        value: "",
        enabled: true,
        secret: false,
      },
    ])
  }, [sseHeaders.length])

  const handleUpdateHeader = useCallback(
    (id: string, patch: Partial<HeaderEntry>) => {
      setSseHeaders((prev) =>
        prev.map((item) => {
          if (item.id !== id) return item
          const next = { ...item, ...patch }
          if (patch.key !== undefined) {
            next.secret = isSensitiveHeaderName(patch.key)
          }
          return next
        }),
      )
    },
    [],
  )

  const handleRemoveHeader = useCallback((id: string) => {
    setSseHeaders((prev) => prev.filter((item) => item.id !== id))
    setRevealedHeaderIds((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }, [])

  const handleToggleRevealHeader = useCallback((id: string) => {
    setRevealedHeaderIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const handleFormatSseBody = useCallback(() => {
    const res = formatJsonPayload(sseBody)
    if (!res.valid) {
      toast({ title: t("jsonInvalidToast"), variant: "destructive" })
      return
    }
    setSseBody(res.formatted)
    toast({ title: t("jsonFormattedToast") })
  }, [sseBody, t, toast])

  const handleStartLiveSse = useCallback(async () => {
    abortActiveSse()
    const seq = sseSeqRef.current
    const controller = new AbortController()
    sseAbortRef.current = controller

    setSseError(null)
    setSseHttpStatus(null)
    setSseSnapshot(null)
    setSseStatus("streaming")

    try {
      const finalSnapshot = await runLiveSseStream({
        url: sseUrl,
        method: sseMethod,
        headers: sseHeaders,
        body: sseMethod === "POST" ? sseBody : undefined,
        signal: controller.signal,
        onStatus(info) {
          if (sseSeqRef.current !== seq) return
          setSseHttpStatus({ status: info.status, statusText: info.statusText })
        },
        onUpdate(snapshot) {
          if (sseSeqRef.current !== seq) return
          setSseSnapshot(snapshot)
        },
      })
      if (sseSeqRef.current !== seq) return
      setSseSnapshot(finalSnapshot)
      setSseStatus("completed")
    } catch (error) {
      if (sseSeqRef.current !== seq) return
      const normalized: RealtimeStreamError = normalizeRealtimeStreamError(error)
      if (normalized.code === "aborted") {
        setSseStatus("stopped")
      } else {
        setSseError({ code: normalized.code, detail: normalized.detail })
        setSseStatus("error")
      }
    } finally {
      if (sseSeqRef.current === seq) {
        sseAbortRef.current = null
      }
    }
  }, [abortActiveSse, sseBody, sseHeaders, sseMethod, sseUrl])

  const handleRunMockSse = useCallback(async () => {
    abortActiveSse()
    const seq = sseSeqRef.current
    const controller = new AbortController()
    sseAbortRef.current = controller

    setSseError(null)
    setSseHttpStatus({ status: 200, statusText: "OK (Mock)" })
    setSseSnapshot(null)
    setSseStatus("streaming")

    try {
      const finalSnapshot = await runMockSseStream({
        scenario: mockScenario,
        signal: controller.signal,
        onUpdate(snapshot) {
          if (sseSeqRef.current !== seq) return
          setSseSnapshot(snapshot)
        },
      })
      if (sseSeqRef.current !== seq) return
      setSseSnapshot(finalSnapshot)
      setSseStatus("completed")
    } catch (error) {
      if (sseSeqRef.current !== seq) return
      const normalized = normalizeRealtimeStreamError(error)
      if (normalized.code === "aborted") {
        setSseStatus("stopped")
      } else {
        setSseError({ code: normalized.code, detail: normalized.detail })
        setSseStatus("error")
      }
    } finally {
      if (sseSeqRef.current === seq) {
        sseAbortRef.current = null
      }
    }
  }, [abortActiveSse, mockScenario])

  const handleStopSse = useCallback(() => {
    abortActiveSse()
    setSseStatus("stopped")
  }, [abortActiveSse])

  const handleClearSse = useCallback(() => {
    abortActiveSse()
    setSseSnapshot(null)
    setSseHttpStatus(null)
    setSseError(null)
    setSseStatus("idle")
    setSseHeaders((prev) => clearSensitiveHeaderValues(prev))
    setRevealedHeaderIds(new Set())
    toast({ title: t("clearedSecretToast") })
  }, [abortActiveSse, t, toast])

  // --- WebSocket handlers ---
  const mixedContent = useMemo(
    () => detectMixedContentWarning(wsUrl, pageProtocol),
    [wsUrl, pageProtocol],
  )

  const ensureWsClient = useCallback(() => {
    if (wsClientRef.current) return wsClientRef.current
    const client = new WebSocketDebugClient({
      onStatusChange(status, detail) {
        setWsStatus(status)
        setWsStatusDetail(detail ?? "")
      },
      onFrame(frame) {
        setWsFrames((prev) => {
          if (prev.length >= REALTIME_STREAM_LIMITS.maxWsFrames) {
            setWsFramesTruncated(true)
            return [...prev.slice(prev.length - REALTIME_STREAM_LIMITS.maxWsFrames + 1), frame]
          }
          return [...prev, frame]
        })
      },
      onHeartbeatSent(count) {
        setHeartbeatSentCount(count)
      },
    })
    wsClientRef.current = client
    return client
  }, [])

  const applyHeartbeatConfig = useCallback(
    (client: WebSocketDebugClient, mode: HeartbeatMode, customSec: string, payload: string) => {
      if (mode === "off") {
        client.stopHeartbeat()
        return
      }
      const seconds =
        mode === "15" ? 15 : mode === "30" ? 30 : Number.parseInt(customSec.trim(), 10)
      if (!Number.isFinite(seconds)) {
        setWsError({ code: "invalidHeartbeatInterval" })
        client.stopHeartbeat()
        return
      }
      try {
        client.startHeartbeat(seconds * 1000, payload)
        setWsError(null)
      } catch (error) {
        const normalized = normalizeRealtimeStreamError(error)
        setWsError({ code: normalized.code, detail: normalized.detail })
      }
    },
    [],
  )

  // Keep heartbeat synchronized while connected
  useEffect(() => {
    const client = wsClientRef.current
    if (!client) return
    if (wsStatus === "connected") {
      applyHeartbeatConfig(client, heartbeatMode, heartbeatCustomSeconds, heartbeatPayload)
    } else {
      client.stopHeartbeat()
    }
  }, [applyHeartbeatConfig, heartbeatCustomSeconds, heartbeatMode, heartbeatPayload, wsStatus])

  const handleWsConnect = useCallback(() => {
    setWsError(null)
    setHeartbeatSentCount(0)
    const client = ensureWsClient()
    try {
      client.connect(wsUrl, wsSubprotocols)
    } catch (error) {
      const normalized = normalizeRealtimeStreamError(error)
      setWsError({ code: normalized.code, detail: normalized.detail })
    }
  }, [ensureWsClient, wsSubprotocols, wsUrl])

  const handleWsDisconnect = useCallback(() => {
    wsClientRef.current?.disconnect(1000, "User disconnected")
  }, [])

  const handleFormatWsJson = useCallback(() => {
    const res = formatJsonPayload(wsPayloadText)
    if (!res.valid) {
      toast({ title: t("jsonInvalidToast"), variant: "destructive" })
      return
    }
    setWsPayloadText(res.formatted)
    toast({ title: t("jsonFormattedToast") })
  }, [t, toast, wsPayloadText])

  const handleWsSendFrame = useCallback(() => {
    setWsError(null)
    const client = wsClientRef.current
    if (!client || !client.isConnected()) {
      setWsError({ code: "wsNotConnected" })
      return
    }
    try {
      if (wsPayloadMode === "hex") {
        const bytes = parseHexPayload(wsPayloadText)
        client.sendBinary(bytes)
        return
      }
      if (wsPayloadMode === "json") {
        const check = formatJsonPayload(wsPayloadText)
        if (!check.valid) {
          setWsError({ code: "invalidJsonBody", detail: check.error })
          return
        }
        client.sendText(wsPayloadText, "json")
        return
      }
      client.sendText(wsPayloadText, "text")
    } catch (error) {
      const normalized = normalizeRealtimeStreamError(error)
      setWsError({ code: normalized.code, detail: normalized.detail })
    }
  }, [wsPayloadMode, wsPayloadText])

  const handleClearWsLog = useCallback(() => {
    setWsFrames([])
    setWsFramesTruncated(false)
    setHeartbeatSentCount(0)
  }, [])

  // --- Playback handlers ---
  const handleParsePlayback = useCallback((rawText: string) => {
    try {
      const snapshot = parseSseTranscript(rawText)
      setPlaybackSnapshot(snapshot)
      setPlaybackError(null)
    } catch (error) {
      const normalized = normalizeRealtimeStreamError(error)
      setPlaybackError({ code: normalized.code, detail: normalized.detail })
    }
  }, [])

  const handleLoadPlaybackSample = useCallback((sampleId: PlaybackSampleId) => {
    const text = SAMPLE_PLAYBACK_TRANSCRIPTS[sampleId]
    setPlaybackInput(text)
    const snapshot = parseSseTranscript(text)
    setPlaybackSnapshot(snapshot)
    setPlaybackError(null)
  }, [])

  const handlePlaybackFile = useCallback(
    async (files: File[]) => {
      const file = files[0]
      if (!file) return
      try {
        validatePlaybackTextFile(file)
        const text = await file.text()
        const snapshot = parseSseTranscript(text)
        setPlaybackInput(text)
        setPlaybackSnapshot(snapshot)
        setPlaybackError(null)
      } catch (error) {
        const normalized = normalizeRealtimeStreamError(error)
        setPlaybackError({ code: normalized.code, detail: normalized.detail })
        toast({ title: t("invalidFileKeptToast"), variant: "destructive" })
      }
    },
    [t, toast],
  )

  const handleClearPlayback = useCallback(() => {
    setPlaybackInput("")
    setPlaybackSnapshot(null)
    setPlaybackError(null)
    setPlaybackEventQuery("")
    setPlaybackOnlyErrors(false)
  }, [])

  // Filtered views
  const sseEventTypes = useMemo(() => {
    if (!sseSnapshot) return []
    const unique = new Set<string>()
    for (const item of sseSnapshot.events) {
      unique.add(item.event)
    }
    return Array.from(unique)
  }, [sseSnapshot])

  const filteredSseEvents = useMemo(() => {
    if (!sseSnapshot) return []
    return filterSseEvents(sseSnapshot.events, {
      eventType: sseEventTypeFilter,
      query: sseEventQuery,
      onlyErrors: sseOnlyErrors,
    })
  }, [sseEventQuery, sseEventTypeFilter, sseOnlyErrors, sseSnapshot])

  const filteredWsFrames = useMemo(
    () =>
      filterWsFrames(wsFrames, {
        direction: wsDirectionFilter,
        kind: wsKindFilter,
        query: wsQueryFilter,
      }),
    [wsDirectionFilter, wsFrames, wsKindFilter, wsQueryFilter],
  )

  const filteredPlaybackEvents = useMemo(() => {
    if (!playbackSnapshot) return []
    return filterSseEvents(playbackSnapshot.events, {
      eventType: "all",
      query: playbackEventQuery,
      onlyErrors: playbackOnlyErrors,
    })
  }, [playbackEventQuery, playbackOnlyErrors, playbackSnapshot])

  const sseStatusBadge = useMemo(() => {
    switch (sseStatus) {
      case "streaming":
        return { label: t("statusStreaming"), className: "bg-md-primary-container text-[var(--md-sys-color-on-primary-container)]" }
      case "completed":
        return { label: t("statusCompleted"), className: "bg-md-success-container text-[var(--md-sys-color-on-success-container)]" }
      case "stopped":
        return { label: t("statusStopped"), className: "bg-md-warning-container text-[var(--md-sys-color-on-warning-container)]" }
      case "error":
        return { label: t("statusError"), className: "bg-md-error-container text-[var(--md-sys-color-on-error-container)]" }
      default:
        return { label: t("statusIdle"), className: "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)]" }
    }
  }, [sseStatus, t])

  const wsStatusBadge = useMemo(() => {
    switch (wsStatus) {
      case "connected":
        return { label: t("wsStatusConnected"), className: "bg-md-success-container text-[var(--md-sys-color-on-success-container)]" }
      case "connecting":
        return { label: t("wsStatusConnecting"), className: "bg-md-primary-container text-[var(--md-sys-color-on-primary-container)]" }
      case "error":
        return { label: t("wsStatusError"), className: "bg-md-error-container text-[var(--md-sys-color-on-error-container)]" }
      default:
        return { label: t("wsStatusDisconnected"), className: "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)]" }
    }
  }, [t, wsStatus])

  const wsPayloadByteCount = useMemo(() => {
    if (wsPayloadMode === "hex") {
      try {
        return parseHexPayload(wsPayloadText).byteLength
      } catch {
        return 0
      }
    }
    return utf8ByteLength(wsPayloadText)
  }, [wsPayloadMode, wsPayloadText])

  const sseExportMarkdown = useMemo(
    () =>
      sseSnapshot
        ? exportSseSnapshotAsMarkdown(sseSnapshot, { endpoint: sseUrl, method: sseMethod })
        : "",
    [sseMethod, sseSnapshot, sseUrl],
  )

  const sseExportJson = useMemo(
    () =>
      sseSnapshot
        ? exportSseSnapshotAsJson(sseSnapshot, {
            endpoint: sseUrl,
            method: sseMethod,
            headers: sseHeaders,
          })
        : "",
    [sseHeaders, sseMethod, sseSnapshot, sseUrl],
  )

  const wsExportJson = useMemo(
    () => exportWsFramesAsJson(wsFrames, { url: wsUrl }),
    [wsFrames, wsUrl],
  )

  const playbackExportMarkdown = useMemo(
    () => (playbackSnapshot ? exportSseSnapshotAsMarkdown(playbackSnapshot) : ""),
    [playbackSnapshot],
  )

  const playbackExportJson = useMemo(
    () => (playbackSnapshot ? exportSseSnapshotAsJson(playbackSnapshot) : ""),
    [playbackSnapshot],
  )

  return (
    <div className="container mx-auto max-w-6xl space-y-6 px-4 py-6">
      {/* Page Header */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
            <Radio className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-bold tracking-tight text-[var(--md-sys-color-on-surface)]">
              {t("title")}
            </h1>
            <p className="mt-1 text-sm text-[var(--md-sys-color-on-surface-variant)]">
              {t("subtitle")}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant="secondary" className="bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]">
            {t("localDirectBadge")}
          </Badge>
          <Badge variant="secondary" className="bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)]">
            {t("secretMemoryBadge")}
          </Badge>
          <Badge variant="outline" className="border-[var(--md-sys-color-outline-variant)]">
            {t("offlineMockBadge")}
          </Badge>
        </div>
      </div>

      {/* Main Mode Tabs */}
      <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-4">
        <TabsList className="grid w-full grid-cols-1 gap-1 sm:grid-cols-3">
          <TabsTrigger value="sse" className="gap-2">
            <Activity className="h-4 w-4" aria-hidden="true" />
            {t("tabSse")}
          </TabsTrigger>
          <TabsTrigger value="websocket" className="gap-2">
            <Plug className="h-4 w-4" aria-hidden="true" />
            {t("tabWebsocket")}
          </TabsTrigger>
          <TabsTrigger value="playback" className="gap-2">
            <FileText className="h-4 w-4" aria-hidden="true" />
            {t("tabPlayback")}
          </TabsTrigger>
        </TabsList>

        {/* ================= TAB 1: AI STREAMING SSE ================= */}
        <TabsContent value="sse" className="space-y-4">
          <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
            <CardContent className="space-y-4 pt-6">
              {/* Preset & Mock Toolbar */}
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="sse-preset-select">{t("presetLabel")}</Label>
                    <Select
                      value={ssePreset}
                      onValueChange={(value) => handleSelectPreset(value as SsePresetId)}
                    >
                      <SelectTrigger id="sse-preset-select" className="w-[220px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="openai">{t("presetOpenai")}</SelectItem>
                        <SelectItem value="anthropic">{t("presetAnthropic")}</SelectItem>
                        <SelectItem value="gemini">{t("presetGemini")}</SelectItem>
                        <SelectItem value="ollama">{t("presetOllama")}</SelectItem>
                        <SelectItem value="custom">{t("presetCustom")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="mock-scenario-select">{t("mockScenarioLabel")}</Label>
                    <div className="flex flex-wrap items-center gap-2">
                      <Select
                        value={mockScenario}
                        onValueChange={(value) => setMockScenario(value as MockSseScenarioId)}
                      >
                        <SelectTrigger id="mock-scenario-select" className="w-[210px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="openai-reasoning">{t("mockOpenaiReasoning")}</SelectItem>
                          <SelectItem value="anthropic-thinking">{t("mockAnthropicThinking")}</SelectItem>
                          <SelectItem value="gemini-thought">{t("mockGeminiThought")}</SelectItem>
                        </SelectContent>
                      </Select>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => void handleRunMockSse()}
                        disabled={sseStatus === "streaming"}
                      >
                        <Sparkles className="mr-2 h-4 w-4" aria-hidden="true" />
                        {t("runMockBtn")}
                      </Button>
                    </div>
                  </div>
                </div>

                <Button type="button" variant="outline" size="sm" onClick={handleClearSse}>
                  <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t("clearStreamBtn")}
                </Button>
              </div>

              {/* Method + URL + Send/Stop */}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="w-full space-y-1.5 sm:w-28">
                  <Label htmlFor="sse-method-select">{t("methodLabel")}</Label>
                  <Select
                    value={sseMethod}
                    onValueChange={(value) => setSseMethod(value as SseHttpMethod)}
                  >
                    <SelectTrigger id="sse-method-select">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="POST">POST</SelectItem>
                      <SelectItem value="GET">GET</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex-1 space-y-1.5">
                  <Label htmlFor="sse-url-input">{t("sseUrlLabel")}</Label>
                  <Input
                    id="sse-url-input"
                    data-primary-input
                    type="url"
                    value={sseUrl}
                    onChange={(event) => setSseUrl(event.target.value)}
                    placeholder={t("sseUrlPlaceholder")}
                    spellCheck={false}
                    className="font-mono text-sm"
                  />
                </div>

                <div className="flex gap-2">
                  {sseStatus === "streaming" ? (
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={handleStopSse}
                      className="min-w-[120px]"
                    >
                      <Square className="mr-2 h-4 w-4" aria-hidden="true" />
                      {t("stopStreamBtn")}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      onClick={() => void handleStartLiveSse()}
                      className="min-w-[136px]"
                    >
                      <Play className="mr-2 h-4 w-4" aria-hidden="true" />
                      {t("startStreamBtn")}
                    </Button>
                  )}
                </div>
              </div>

              {/* Headers Editor */}
              <div className="space-y-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      {t("headersTitle")}
                    </h2>
                    <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("headersSecretHint")}
                    </p>
                  </div>
                  <Button type="button" variant="outline" size="sm" onClick={handleAddHeader}>
                    <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    {t("addHeaderBtn")}
                  </Button>
                </div>

                <div className="space-y-2">
                  {sseHeaders.map((header) => {
                    const sensitive = Boolean(header.secret) || isSensitiveHeaderName(header.key)
                    const revealed = revealedHeaderIds.has(header.id)
                    return (
                      <div key={header.id} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                        <Checkbox
                          checked={header.enabled}
                          onCheckedChange={(checked) =>
                            handleUpdateHeader(header.id, { enabled: checked === true })
                          }
                          aria-label={t("enableHeaderLabel")}
                        />
                        <Input
                          value={header.key}
                          onChange={(event) =>
                            handleUpdateHeader(header.id, { key: event.target.value })
                          }
                          placeholder={t("headerKeyPlaceholder")}
                          spellCheck={false}
                          className="w-full font-mono text-xs sm:w-52"
                        />
                        <div className="relative flex flex-1 items-center">
                          <Input
                            type={sensitive && !revealed ? "password" : "text"}
                            value={header.value}
                            onChange={(event) =>
                              handleUpdateHeader(header.id, { value: event.target.value })
                            }
                            placeholder={t("headerValuePlaceholder")}
                            autoComplete="off"
                            spellCheck={false}
                            className="pr-9 font-mono text-xs"
                          />
                          {sensitive && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => handleToggleRevealHeader(header.id)}
                              aria-label={revealed ? t("hideSecretLabel") : t("showSecretLabel")}
                              className="absolute right-1 h-7 w-7"
                            >
                              {revealed ? (
                                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                            </Button>
                          )}
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => handleRemoveHeader(header.id)}
                          aria-label={t("removeHeaderLabel")}
                          className="h-8 w-8 shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* Request Body (for POST) */}
              {sseMethod === "POST" && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="sse-body-input">{t("bodyTitle")}</Label>
                    <Button type="button" variant="outline" size="sm" onClick={handleFormatSseBody}>
                      <Wand2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {t("formatJsonBtn")}
                    </Button>
                  </div>
                  <Textarea
                    id="sse-body-input"
                    value={sseBody}
                    onChange={(event) => setSseBody(event.target.value)}
                    placeholder={t("bodyPlaceholder")}
                    rows={6}
                    spellCheck={false}
                    className="font-mono text-xs"
                  />
                </div>
              )}

              <p className="flex items-start gap-2 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t("corsHint")}</span>
              </p>

              {sseError && (
                <Alert variant="destructive" className="border-[var(--md-sys-color-error)] bg-md-error-container/50 text-[var(--md-sys-color-on-error-container)]">
                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription>{formatErrorMessage(t, sseError)}</AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>

          {/* Metrics & Status Strip */}
          <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
            <CardContent className="space-y-4 pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className={sseStatusBadge.className}>
                    {sseStatus === "streaming" && (
                      <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden="true" />
                    )}
                    {sseStatusBadge.label}
                  </Badge>
                  {sseHttpStatus && (
                    <Badge variant="outline">
                      {t("httpStatusBadge").replace("{status}", String(sseHttpStatus.status))}
                    </Badge>
                  )}
                  {sseSnapshot?.detectedFormat && (
                    <Badge variant="secondary">
                      {t("formatBadge").replace("{format}", sseSnapshot.detectedFormat)}
                    </Badge>
                  )}
                  {sseSnapshot?.model && (
                    <Badge variant="outline">
                      {t("modelBadge").replace("{model}", sseSnapshot.model)}
                    </Badge>
                  )}
                  {sseSnapshot?.finishReason && (
                    <Badge variant="outline">
                      {t("finishReasonBadge").replace("{reason}", sseSnapshot.finishReason)}
                    </Badge>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <Label htmlFor="sse-view-mode" className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("viewModeLabel")}
                  </Label>
                  <Select
                    value={sseViewMode}
                    onValueChange={(value) => setSseViewMode(value as SseViewMode)}
                  >
                    <SelectTrigger id="sse-view-mode" className="h-8 w-[140px] text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="split">{t("viewSplit")}</SelectItem>
                      <SelectItem value="aggregated">{t("viewAggregated")}</SelectItem>
                      <SelectItem value="timeline">{t("viewTimeline")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* 5 KPI Cards */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-3">
                  <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("metricTtft")}
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold text-[var(--md-sys-color-primary)]">
                    {formatDurationMs(sseSnapshot?.metrics.ttftMs ?? null)}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-3">
                  <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("metricTotalDuration")}
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold text-[var(--md-sys-color-on-surface)]">
                    {sseSnapshot ? formatDurationMs(sseSnapshot.metrics.totalMs) : "-"}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-3">
                  <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("metricEvents")}
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold text-[var(--md-sys-color-on-surface)]">
                    {sseSnapshot ? sseSnapshot.metrics.eventCount : 0}
                  </div>
                  {sseSnapshot && (
                    <div className="text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                      {t("metricChunksSub")
                        .replace("{content}", String(sseSnapshot.metrics.contentChunkCount))
                        .replace("{reasoning}", String(sseSnapshot.metrics.reasoningChunkCount))}
                    </div>
                  )}
                </div>
                <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-3">
                  <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("metricThroughput")}
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold text-[var(--md-sys-color-on-surface)]">
                    {sseSnapshot
                      ? t("metricCharsPerSec").replace(
                          "{rate}",
                          String(sseSnapshot.metrics.charsPerSecond),
                        )
                      : "-"}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-3">
                  <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("metricBytes")}
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold text-[var(--md-sys-color-on-surface)]">
                    {formatByteSize(sseSnapshot?.metrics.receivedBytes ?? 0)}
                  </div>
                </div>
              </div>

              {sseSnapshot?.usage && (
                <p className="font-mono text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  {t("usageSummary")
                    .replace("{input}", String(sseSnapshot.usage.inputTokens ?? "-"))
                    .replace("{output}", String(sseSnapshot.usage.outputTokens ?? "-"))
                    .replace("{total}", String(sseSnapshot.usage.totalTokens ?? "-"))}
                </p>
              )}

              {sseSnapshot && sseSnapshot.droppedEventsCount > 0 && (
                <Alert className="border-[var(--md-sys-color-warning)] bg-md-warning-container/40 text-[var(--md-sys-color-on-warning-container)]">
                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription>
                    {t("eventsTruncatedNotice")
                      .replace("{max}", String(REALTIME_STREAM_LIMITS.maxEvents))
                      .replace("{dropped}", String(sseSnapshot.droppedEventsCount))}
                  </AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>

          {/* Dual View: Aggregated Output + Raw Event Timeline */}
          <div
            className={
              sseViewMode === "split"
                ? "grid grid-cols-1 gap-4 lg:grid-cols-2"
                : "grid grid-cols-1 gap-4"
            }
          >
            {sseViewMode !== "timeline" && (
              <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
                  <CardTitle className="text-base">{t("aggregatedCardTitle")}</CardTitle>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!sseSnapshot?.content}
                      onClick={() => void handleCopy(sseSnapshot?.content ?? "", "sse-content")}
                    >
                      {copiedId === "sse-content" ? (
                        <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {t("copyContentBtn")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!sseSnapshot}
                      onClick={() =>
                        triggerTextDownload(
                          sseExportMarkdown,
                          "ai-sse-stream-report.md",
                          "text/markdown;charset=utf-8",
                        )
                      }
                    >
                      <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {t("exportMarkdownBtn")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!sseSnapshot}
                      onClick={() =>
                        triggerTextDownload(
                          sseExportJson,
                          "ai-sse-stream-report.json",
                          "application/json;charset=utf-8",
                        )
                      }
                    >
                      <FileJson className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {t("exportJsonBtn")}
                    </Button>
                    <SendToMenu
                      value={sseSnapshot?.content || sseExportMarkdown}
                      source="realtime-stream-tester-sse-content"
                      filename="ai-stream-output.md"
                      disabled={!sseSnapshot || (!sseSnapshot.content && !sseSnapshot.reasoning)}
                      compact
                    />
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  {sseSnapshot?.reasoning && (
                    <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-md-tertiary-container/35 p-3">
                      <button
                        type="button"
                        onClick={() => setShowSseReasoning((prev) => !prev)}
                        aria-label={t("toggleReasoning")}
                        className="flex w-full items-center justify-between text-left text-xs font-semibold text-[var(--md-sys-color-on-tertiary-container)]"
                      >
                        <span className="flex items-center gap-1.5">
                          <Brain className="h-4 w-4" aria-hidden="true" />
                          {t("reasoningTitle")}
                          <Badge variant="outline" className="ml-1 text-[10px]">
                            {t("reasoningChars").replace(
                              "{count}",
                              String(sseSnapshot.reasoning.length),
                            )}
                          </Badge>
                        </span>
                        {showSseReasoning ? (
                          <ChevronDown className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                      {showSseReasoning && (
                        <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {sseSnapshot.reasoning}
                        </pre>
                      )}
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                      {t("contentTitle")}
                    </div>
                    <div className="min-h-[220px] max-h-[420px] overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-3.5">
                      {sseSnapshot?.content ? (
                        <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-[var(--md-sys-color-on-surface)]">
                          {sseSnapshot.content}
                        </pre>
                      ) : (
                        <p className="text-sm text-[var(--md-sys-color-on-surface-variant)]">
                          {t("contentEmptyHint")}
                        </p>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            {sseViewMode !== "aggregated" && (
              <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
                  <CardTitle className="text-base">{t("timelineCardTitle")}</CardTitle>
                  <SendToMenu
                    value={sseExportJson}
                    source="realtime-stream-tester-sse-events"
                    filename="ai-sse-events.json"
                    disabled={!sseSnapshot || sseSnapshot.events.length === 0}
                    compact
                  />
                </CardHeader>
                <CardContent className="space-y-3">
                  {/* Timeline filters */}
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative min-w-[160px] flex-1">
                      <Search
                        className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--md-sys-color-on-surface-variant)]"
                        aria-hidden="true"
                      />
                      <Input
                        value={sseEventQuery}
                        onChange={(event) => setSseEventQuery(event.target.value)}
                        placeholder={t("eventSearchPlaceholder")}
                        className="h-8 pl-8 text-xs"
                      />
                    </div>
                    <Select value={sseEventTypeFilter} onValueChange={setSseEventTypeFilter}>
                      <SelectTrigger className="h-8 w-[150px] text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">{t("eventTypeFilterAll")}</SelectItem>
                        {sseEventTypes.map((typeName) => (
                          <SelectItem key={typeName} value={typeName}>
                            {typeName}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <div className="flex items-center gap-1.5">
                      <Switch
                        id="sse-only-errors"
                        checked={sseOnlyErrors}
                        onCheckedChange={setSseOnlyErrors}
                      />
                      <Label htmlFor="sse-only-errors" className="text-xs">
                        {t("onlyErrorsToggle")}
                      </Label>
                    </div>
                  </div>

                  {/* Event list */}
                  <div className="max-h-[420px] space-y-2 overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-2.5">
                    {filteredSseEvents.length === 0 ? (
                      <p className="p-3 text-center text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("timelineEmptyHint")}
                      </p>
                    ) : (
                      filteredSseEvents.map((ev) => (
                        <div
                          key={ev.seq}
                          className="rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] p-2.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-semibold text-[var(--md-sys-color-primary)]">
                                #{ev.seq}
                              </span>
                              <Badge variant="outline" className="font-mono text-[10px]">
                                {ev.event}
                              </Badge>
                              {ev.id && (
                                <Badge variant="secondary" className="font-mono text-[10px]">
                                  id={ev.id}
                                </Badge>
                              )}
                              {ev.isDone && (
                                <Badge className="bg-md-success-container text-[10px] text-[var(--md-sys-color-on-success-container)]">
                                  DONE
                                </Badge>
                              )}
                              {ev.errorMessage && (
                                <Badge className="bg-md-error-container text-[10px] text-[var(--md-sys-color-on-error-container)]">
                                  ERROR
                                </Badge>
                              )}
                            </div>
                            <span className="font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                              +{ev.elapsedMs} ms | {formatByteSize(ev.byteLength)}
                            </span>
                          </div>
                          <pre className="mt-1.5 max-h-24 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                            {ev.data}
                          </pre>
                        </div>
                      ))
                    )}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        </TabsContent>

        {/* ================= TAB 2: WEBSOCKET BIDIRECTIONAL FRAMES ================= */}
        <TabsContent value="websocket" className="space-y-4">
          <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
            <CardContent className="space-y-4 pt-6">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
                <div className="space-y-1.5 md:col-span-6">
                  <Label htmlFor="ws-url-input">{t("wsUrlLabel")}</Label>
                  <Input
                    id="ws-url-input"
                    data-primary-input
                    type="url"
                    value={wsUrl}
                    onChange={(event) => setWsUrl(event.target.value)}
                    placeholder={t("wsUrlPlaceholder")}
                    spellCheck={false}
                    className="font-mono text-sm"
                  />
                </div>
                <div className="space-y-1.5 md:col-span-3">
                  <Label htmlFor="ws-subprotocols-input">{t("wsSubprotocolsLabel")}</Label>
                  <Input
                    id="ws-subprotocols-input"
                    value={wsSubprotocols}
                    onChange={(event) => setWsSubprotocols(event.target.value)}
                    placeholder={t("wsSubprotocolsPlaceholder")}
                    spellCheck={false}
                    className="font-mono text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2 md:col-span-3 md:justify-end">
                  <Badge className={wsStatusBadge.className}>{wsStatusBadge.label}</Badge>
                  {wsStatus === "connected" || wsStatus === "connecting" ? (
                    <Button type="button" variant="destructive" onClick={handleWsDisconnect}>
                      <Unplug className="mr-2 h-4 w-4" aria-hidden="true" />
                      {t("wsDisconnectBtn")}
                    </Button>
                  ) : (
                    <Button type="button" onClick={handleWsConnect}>
                      <Plug className="mr-2 h-4 w-4" aria-hidden="true" />
                      {t("wsConnectBtn")}
                    </Button>
                  )}
                </div>
              </div>

              {wsStatusDetail && (
                <p className="font-mono text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  {wsStatusDetail}
                </p>
              )}

              {/* Mixed Content Warning */}
              {mixedContent.isMixedContent && (
                <Alert className="border-[var(--md-sys-color-warning)] bg-md-warning-container/45 text-[var(--md-sys-color-on-warning-container)]">
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                  <AlertTitle>{t("mixedContentTitle")}</AlertTitle>
                  <AlertDescription>
                    {t("mixedContentDesc").replace("{host}", mixedContent.hostname)}
                  </AlertDescription>
                </Alert>
              )}

              {wsError && (
                <Alert variant="destructive" className="border-[var(--md-sys-color-error)] bg-md-error-container/50 text-[var(--md-sys-color-on-error-container)]">
                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription>{formatErrorMessage(t, wsError)}</AlertDescription>
                </Alert>
              )}

              {/* Heartbeat Ping Controls */}
              <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <HeartPulse className="h-4 w-4 text-[var(--md-sys-color-primary)]" aria-hidden="true" />
                    {t("heartbeatTitle")}
                  </div>
                  {heartbeatSentCount > 0 && (
                    <Badge variant="secondary">
                      {t("heartbeatSentBadge").replace("{count}", String(heartbeatSentCount))}
                    </Badge>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div className="space-y-1 sm:col-span-3">
                    <Label htmlFor="ws-heartbeat-mode" className="text-xs">
                      {t("heartbeatModeLabel")}
                    </Label>
                    <Select
                      value={heartbeatMode}
                      onValueChange={(value) => setHeartbeatMode(value as HeartbeatMode)}
                    >
                      <SelectTrigger id="ws-heartbeat-mode" className="h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="off">{t("heartbeatOff")}</SelectItem>
                        <SelectItem value="15">{t("heartbeat15s")}</SelectItem>
                        <SelectItem value="30">{t("heartbeat30s")}</SelectItem>
                        <SelectItem value="custom">{t("heartbeatCustom")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {heartbeatMode === "custom" && (
                    <div className="space-y-1 sm:col-span-3">
                      <Label htmlFor="ws-heartbeat-seconds" className="text-xs">
                        {t("heartbeatCustomSecondsLabel")}
                      </Label>
                      <Input
                        id="ws-heartbeat-seconds"
                        type="number"
                        min={REALTIME_STREAM_LIMITS.minHeartbeatSeconds}
                        max={REALTIME_STREAM_LIMITS.maxHeartbeatSeconds}
                        value={heartbeatCustomSeconds}
                        onChange={(event) => setHeartbeatCustomSeconds(event.target.value)}
                        className="h-8 font-mono text-xs"
                      />
                    </div>
                  )}

                  <div
                    className={
                      heartbeatMode === "custom" ? "space-y-1 sm:col-span-6" : "space-y-1 sm:col-span-9"
                    }
                  >
                    <Label htmlFor="ws-heartbeat-payload" className="text-xs">
                      {t("heartbeatPayloadLabel")}
                    </Label>
                    <Input
                      id="ws-heartbeat-payload"
                      value={heartbeatPayload}
                      onChange={(event) => setHeartbeatPayload(event.target.value)}
                      spellCheck={false}
                      className="h-8 font-mono text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* Frame Composer */}
              <div className="space-y-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{t("composerTitle")}</span>
                    <div className="flex gap-1">
                      {(["text", "json", "hex"] as const).map((mode) => (
                        <Button
                          key={mode}
                          type="button"
                          size="sm"
                          variant={wsPayloadMode === mode ? "default" : "outline"}
                          onClick={() => setWsPayloadMode(mode)}
                          className="h-7 px-2.5 text-xs"
                        >
                          {mode === "text"
                            ? t("payloadModeText")
                            : mode === "json"
                              ? t("payloadModeJson")
                              : t("payloadModeHex")}
                        </Button>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("composerBytesLabel").replace("{bytes}", String(wsPayloadByteCount))}
                    </span>
                    {wsPayloadMode === "json" && (
                      <Button type="button" variant="outline" size="sm" onClick={handleFormatWsJson}>
                        <Wand2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        {t("formatJsonBtn")}
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      disabled={wsStatus !== "connected"}
                      onClick={handleWsSendFrame}
                    >
                      <Send className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {t("sendFrameBtn")}
                    </Button>
                  </div>
                </div>

                <Textarea
                  value={wsPayloadText}
                  onChange={(event) => setWsPayloadText(event.target.value)}
                  placeholder={
                    wsPayloadMode === "json"
                      ? t("composerPlaceholderJson")
                      : wsPayloadMode === "hex"
                        ? t("composerPlaceholderHex")
                        : t("composerPlaceholderText")
                  }
                  rows={4}
                  spellCheck={false}
                  className="font-mono text-xs"
                />
              </div>
            </CardContent>
          </Card>

          {/* Bidirectional Frame Log */}
          <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
              <CardTitle className="text-base">{t("wsLogTitle")}</CardTitle>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={wsFrames.length === 0}
                  onClick={() =>
                    triggerTextDownload(
                      wsExportJson,
                      "websocket-frames.json",
                      "application/json;charset=utf-8",
                    )
                  }
                >
                  <FileJson className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  {t("wsExportJsonBtn")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={wsFrames.length === 0}
                  onClick={() =>
                    triggerTextDownload(
                      exportWsFramesAsNdjson(wsFrames),
                      "websocket-frames.ndjson",
                      "application/x-ndjson;charset=utf-8",
                    )
                  }
                >
                  <FileCode2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  {t("wsExportNdjsonBtn")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={wsFrames.length === 0}
                  onClick={handleClearWsLog}
                >
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  {t("wsClearLogBtn")}
                </Button>
                <SendToMenu
                  value={wsExportJson}
                  source="realtime-stream-tester-ws-log"
                  filename="websocket-frames.json"
                  disabled={wsFrames.length === 0}
                  compact
                />
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {wsFramesTruncated && (
                <Alert className="border-[var(--md-sys-color-warning)] bg-md-warning-container/40 text-[var(--md-sys-color-on-warning-container)]">
                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription>
                    {t("wsFramesTruncatedNotice").replace(
                      "{max}",
                      String(REALTIME_STREAM_LIMITS.maxWsFrames),
                    )}
                  </AlertDescription>
                </Alert>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={wsDirectionFilter}
                  onValueChange={(value) =>
                    setWsDirectionFilter(value as "all" | WsFrameDirection)
                  }
                >
                  <SelectTrigger className="h-8 w-[135px] text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t("wsFilterDirectionAll")}</SelectItem>
                    <SelectItem value="in">{t("wsFilterDirectionIn")}</SelectItem>
                    <SelectItem value="out">{t("wsFilterDirectionOut")}</SelectItem>
                    <SelectItem value="system">{t("wsFilterDirectionSystem")}</SelectItem>
                  </SelectContent>
                </Select>

                <Select
                  value={wsKindFilter}
                  onValueChange={(value) =>
                    setWsKindFilter(value as "all" | "text" | "json" | "binary" | "ping")
                  }
                >
                  <SelectTrigger className="h-8 w-[125px] text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t("wsFilterKindAll")}</SelectItem>
                    <SelectItem value="text">{t("wsFilterKindText")}</SelectItem>
                    <SelectItem value="json">{t("wsFilterKindJson")}</SelectItem>
                    <SelectItem value="binary">{t("wsFilterKindBinary")}</SelectItem>
                    <SelectItem value="ping">{t("wsFilterKindPing")}</SelectItem>
                  </SelectContent>
                </Select>

                <div className="relative min-w-[180px] flex-1">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--md-sys-color-on-surface-variant)]"
                    aria-hidden="true"
                  />
                  <Input
                    value={wsQueryFilter}
                    onChange={(event) => setWsQueryFilter(event.target.value)}
                    placeholder={t("wsFilterSearchPlaceholder")}
                    className="h-8 pl-8 text-xs"
                  />
                </div>
              </div>

              <div className="max-h-[380px] space-y-2 overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-2.5">
                {filteredWsFrames.length === 0 ? (
                  <p className="p-4 text-center text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("wsLogEmptyHint")}
                  </p>
                ) : (
                  filteredWsFrames.map((frame) => (
                    <div
                      key={frame.id}
                      className="rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] p-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {frame.direction === "in" ? (
                            <Badge className="gap-1 bg-md-tertiary-container text-[10px] text-[var(--md-sys-color-on-tertiary-container)]">
                              <ArrowDownLeft className="h-3 w-3" aria-hidden="true" />
                              {t("wsDirectionIn")}
                            </Badge>
                          ) : frame.direction === "out" ? (
                            <Badge className="gap-1 bg-md-primary-container text-[10px] text-[var(--md-sys-color-on-primary-container)]">
                              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                              {t("wsDirectionOut")}
                            </Badge>
                          ) : (
                            <Badge variant="secondary" className="text-[10px]">
                              {t("wsDirectionSystem")}
                            </Badge>
                          )}
                          <Badge variant="outline" className="font-mono text-[10px] uppercase">
                            {frame.kind}
                          </Badge>
                          <span className="font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                            {frame.timestamp} | +{frame.elapsedMs} ms | {formatByteSize(frame.byteLength)}
                          </span>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() =>
                            void handleCopy(frame.hexPreview ?? frame.payloadText, frame.id)
                          }
                          aria-label={t("wsCopyFrameBtn")}
                          className="h-6 w-6"
                        >
                          {copiedId === frame.id ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </Button>
                      </div>
                      <pre className="mt-1.5 max-h-28 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-[var(--md-sys-color-on-surface)]">
                        {frame.hexPreview ? `${frame.payloadText}\n${frame.hexPreview}` : frame.payloadText}
                      </pre>
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ================= TAB 3: OFFLINE SSE PLAYBACK ================= */}
        <TabsContent value="playback" className="space-y-4">
          <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{t("playbackTitle")}</CardTitle>
              <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                {t("playbackDesc")}
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              <FileDropZone
                onFiles={(files) => void handlePlaybackFile(files)}
                title={t("playbackDropTitle")}
                hint={t("playbackDropHint")}
                accept={PLAYBACK_FILE_ACCEPT}
                maxBytes={REALTIME_STREAM_LIMITS.maxPlaybackInputBytes}
              />

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleLoadPlaybackSample("openai-reasoning")}
                >
                  {t("playbackSampleOpenai")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleLoadPlaybackSample("anthropic-thinking")}
                >
                  {t("playbackSampleAnthropic")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleLoadPlaybackSample("error-diagnostic")}
                >
                  {t("playbackSampleError")}
                </Button>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="playback-raw-input">{t("playbackInputLabel")}</Label>
                <Textarea
                  id="playback-raw-input"
                  data-primary-input
                  value={playbackInput}
                  onChange={(event) => setPlaybackInput(event.target.value)}
                  placeholder={t("playbackInputPlaceholder")}
                  rows={8}
                  spellCheck={false}
                  className="font-mono text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  onClick={() => handleParsePlayback(playbackInput)}
                >
                  <Play className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t("playbackParseBtn")}
                </Button>
                <Button type="button" variant="outline" onClick={handleClearPlayback}>
                  <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t("playbackClearBtn")}
                </Button>
              </div>

              {playbackError && (
                <Alert variant="destructive" className="border-[var(--md-sys-color-error)] bg-md-error-container/50 text-[var(--md-sys-color-on-error-container)]">
                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription>{formatErrorMessage(t, playbackError)}</AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>

          {playbackSnapshot && (
            <>
              {/* Playback Diagnostics & Metadata */}
              <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">{t("playbackDiagnosticsTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    {playbackSnapshot.detectedFormat && (
                      <Badge variant="secondary">
                        {t("formatBadge").replace("{format}", playbackSnapshot.detectedFormat)}
                      </Badge>
                    )}
                    {playbackSnapshot.model && (
                      <Badge variant="outline">
                        {t("modelBadge").replace("{model}", playbackSnapshot.model)}
                      </Badge>
                    )}
                    {playbackSnapshot.finishReason && (
                      <Badge variant="outline">
                        {t("finishReasonBadge").replace("{reason}", playbackSnapshot.finishReason)}
                      </Badge>
                    )}
                    <Badge variant="outline">
                      {t("metricEvents")} {playbackSnapshot.metrics.eventCount}
                    </Badge>
                    <Badge variant="outline">
                      {formatByteSize(playbackSnapshot.metrics.receivedBytes)}
                    </Badge>
                  </div>

                  {playbackSnapshot.diagnostics.length === 0 ? (
                    <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("playbackNoDiagnostics")}
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {playbackSnapshot.diagnostics.map((diag, idx) => (
                        <li
                          key={`${diag.code}-${idx}`}
                          className={
                            diag.level === "error"
                              ? "rounded-lg bg-md-error-container/45 px-3 py-1.5 text-xs text-[var(--md-sys-color-on-error-container)]"
                              : diag.level === "warning"
                                ? "rounded-lg bg-md-warning-container/45 px-3 py-1.5 text-xs text-[var(--md-sys-color-on-warning-container)]"
                                : "rounded-lg bg-md-secondary-container/45 px-3 py-1.5 text-xs text-[var(--md-sys-color-on-secondary-container)]"
                          }
                        >
                          {formatDiagnosticMessage(t, diag)}
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>

              {/* Playback Dual Results */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                  <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
                    <CardTitle className="text-base">{t("aggregatedCardTitle")}</CardTitle>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!playbackSnapshot.content}
                        onClick={() => void handleCopy(playbackSnapshot.content, "playback-content")}
                      >
                        {copiedId === "playback-content" ? (
                          <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {t("copyContentBtn")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          triggerTextDownload(
                            playbackExportMarkdown,
                            "sse-playback-report.md",
                            "text/markdown;charset=utf-8",
                          )
                        }
                      >
                        <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        {t("exportMarkdownBtn")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          triggerTextDownload(
                            playbackExportJson,
                            "sse-playback-report.json",
                            "application/json;charset=utf-8",
                          )
                        }
                      >
                        <FileJson className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        {t("exportJsonBtn")}
                      </Button>
                      <SendToMenu
                        value={playbackSnapshot.content || playbackExportMarkdown}
                        source="realtime-stream-tester-playback-content"
                        filename="sse-playback-output.md"
                        disabled={!playbackSnapshot.content && !playbackSnapshot.reasoning}
                        compact
                      />
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {playbackSnapshot.reasoning && (
                      <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-md-tertiary-container/35 p-3">
                        <button
                          type="button"
                          onClick={() => setShowPlaybackReasoning((prev) => !prev)}
                          aria-label={t("toggleReasoning")}
                          className="flex w-full items-center justify-between text-left text-xs font-semibold text-[var(--md-sys-color-on-tertiary-container)]"
                        >
                          <span className="flex items-center gap-1.5">
                            <Brain className="h-4 w-4" aria-hidden="true" />
                            {t("reasoningTitle")}
                            <Badge variant="outline" className="ml-1 text-[10px]">
                              {t("reasoningChars").replace(
                                "{count}",
                                String(playbackSnapshot.reasoning.length),
                              )}
                            </Badge>
                          </span>
                          {showPlaybackReasoning ? (
                            <ChevronDown className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                        {showPlaybackReasoning && (
                          <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {playbackSnapshot.reasoning}
                          </pre>
                        )}
                      </div>
                    )}

                    <div className="min-h-[180px] max-h-[380px] overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-3.5">
                      <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-[var(--md-sys-color-on-surface)]">
                        {playbackSnapshot.content || "-"}
                      </pre>
                    </div>
                  </CardContent>
                </Card>

                <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                  <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
                    <CardTitle className="text-base">{t("timelineCardTitle")}</CardTitle>
                    <SendToMenu
                      value={playbackExportJson}
                      source="realtime-stream-tester-playback-json"
                      filename="sse-playback-events.json"
                      disabled={playbackSnapshot.events.length === 0}
                      compact
                    />
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative min-w-[160px] flex-1">
                        <Search
                          className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--md-sys-color-on-surface-variant)]"
                          aria-hidden="true"
                        />
                        <Input
                          value={playbackEventQuery}
                          onChange={(event) => setPlaybackEventQuery(event.target.value)}
                          placeholder={t("eventSearchPlaceholder")}
                          className="h-8 pl-8 text-xs"
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Switch
                          id="playback-only-errors"
                          checked={playbackOnlyErrors}
                          onCheckedChange={setPlaybackOnlyErrors}
                        />
                        <Label htmlFor="playback-only-errors" className="text-xs">
                          {t("onlyErrorsToggle")}
                        </Label>
                      </div>
                    </div>

                    <div className="max-h-[380px] space-y-2 overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-2.5">
                      {filteredPlaybackEvents.map((ev) => (
                        <div
                          key={ev.seq}
                          className="rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] p-2.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-semibold text-[var(--md-sys-color-primary)]">
                                #{ev.seq}
                              </span>
                              <Badge variant="outline" className="font-mono text-[10px]">
                                {ev.event}
                              </Badge>
                              {ev.isDone && (
                                <Badge className="bg-md-success-container text-[10px] text-[var(--md-sys-color-on-success-container)]">
                                  DONE
                                </Badge>
                              )}
                              {ev.errorMessage && (
                                <Badge className="bg-md-error-container text-[10px] text-[var(--md-sys-color-on-error-container)]">
                                  ERROR
                                </Badge>
                              )}
                            </div>
                            <span className="font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                              {formatByteSize(ev.byteLength)}
                            </span>
                          </div>
                          <pre className="mt-1.5 max-h-24 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                            {ev.data}
                          </pre>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              </div>
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
