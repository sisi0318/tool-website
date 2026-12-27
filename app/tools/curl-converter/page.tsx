"use client"

import type React from "react"
import Link from "next/link"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Clipboard,
  Code2,
  Copy,
  Download,
  Globe,
  KeyRound,
  Lock,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
} from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { ErrorLocation } from "@/components/tools/error-location"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  convertCurlCommand,
  CURL_CONVERTER_LIMITS,
  CURL_PRESETS,
  DEFAULT_GENERATOR_OPTIONS,
  type CurlWarning,
  type HttpRawStyle,
  type PresetId,
  type ShellMode,
  type TargetLanguage,
} from "@/lib/curl-converter-tools"
import { downloadBlob } from "@/lib/object-url"
import { readTextFile, TextFileError } from "@/lib/text-file"
import { transferText } from "@/lib/tool-transfer"
import { zhCurlConverter } from "@/lib/translations/zh-namespaces/curlConverter"
import { cn } from "@/lib/utils"

const INPUT_EDITOR_ID = "curl-converter-source"
const ACCEPTED_FILE_TYPES = ".sh,.txt,.curl,.cmd,.bat,text/plain,application/x-sh"

const LANGUAGE_TABS: Array<{ value: TargetLanguage; labelKey: string }> = [
  { value: "javascript-fetch", labelKey: "langJsFetch" },
  { value: "typescript-fetch", labelKey: "langTsFetch" },
  { value: "javascript-axios", labelKey: "langAxios" },
  { value: "python-requests", labelKey: "langPyRequests" },
  { value: "python-httpx", labelKey: "langPyHttpx" },
  { value: "go-http", labelKey: "langGoHttp" },
  { value: "rust-reqwest", labelKey: "langRustReqwest" },
  { value: "java-httpclient", labelKey: "langJavaHttp" },
  { value: "csharp-httpclient", labelKey: "langCsharpHttp" },
  { value: "php-curl", labelKey: "langPhpCurl" },
  { value: "ruby-net-http", labelKey: "langRubyHttp" },
  { value: "http-raw", labelKey: "langHttpRaw" },
]

function getMethodBadgeClass(method: string): string {
  switch (method.toUpperCase()) {
    case "GET":
      return "bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]"
    case "POST":
    case "PUT":
    case "PATCH":
      return "bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)]"
    case "DELETE":
      return "bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)]"
    default:
      return "bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]"
  }
}

function formatWarning(
  warning: CurlWarning,
  t: (key: string) => string,
): string {
  return t(`warn_${warning.code}`)
    .replace("{option}", warning.option ?? "")
    .replace("{detail}", warning.detail ?? "")
}

export default function CurlConverterPage() {
  const t = useTranslations("curlConverter", zhCurlConverter)
  const tc = useTranslations("common")
  const { toast } = useToast()

  const [sourceText, setSourceText] = useState<string>(CURL_PRESETS["bearer-json"].command)
  const [shellMode, setShellMode] = useState<ShellMode>(DEFAULT_GENERATOR_OPTIONS.shellMode)
  const [language, setLanguage] = useState<TargetLanguage>(DEFAULT_GENERATOR_OPTIONS.language)
  const [useNativeJson, setUseNativeJson] = useState<boolean>(
    DEFAULT_GENERATOR_OPTIONS.useNativeJson,
  )
  const [maskSecrets, setMaskSecrets] = useState<boolean>(DEFAULT_GENERATOR_OPTIONS.maskSecrets)
  const [includeImportsAndComments, setIncludeImportsAndComments] = useState<boolean>(
    DEFAULT_GENERATOR_OPTIONS.includeImportsAndComments,
  )
  const [httpRawStyle, setHttpRawStyle] = useState<HttpRawStyle>(
    DEFAULT_GENERATOR_OPTIONS.httpRawStyle,
  )

  const [isDraggingFile, setIsDraggingFile] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const ioTaskSeqRef = useRef(0)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      ioTaskSeqRef.current += 1
    }
  }, [])

  const applyIncomingText = useCallback((nextText: string) => {
    ioTaskSeqRef.current += 1
    setFileError(null)
    setSourceText(nextText)
    setShellMode("auto")
  }, [])

  const handleLoadFile = useCallback(
    async (file: Blob) => {
      const seq = ++ioTaskSeqRef.current
      setFileError(null)
      try {
        const text = await readTextFile(file, CURL_CONVERTER_LIMITS.maxInputBytes)
        if (ioTaskSeqRef.current !== seq) return
        setSourceText(text)
        setShellMode("auto")
      } catch (error) {
        if (ioTaskSeqRef.current !== seq) return
        if (error instanceof TextFileError) {
          setFileError(error.code === "tooLarge" ? t("errorFileTooLarge") : t("errorFileNotText"))
        } else {
          setFileError(t("errorFileReadFailed"))
        }
      }
    },
    [t],
  )

  useIncomingInput((transfer) => {
    const raw = transfer.value
    if (typeof Blob !== "undefined" && raw instanceof Blob) {
      void handleLoadFile(raw)
      return
    }
    const text = transferText(raw)
    if (text !== null) {
      applyIncomingText(text)
    }
  })

  const result = useMemo(
    () =>
      convertCurlCommand(sourceText, {
        language,
        shellMode,
        useNativeJson,
        maskSecrets,
        includeImportsAndComments,
        httpRawStyle,
      }),
    [
      sourceText,
      language,
      shellMode,
      useNativeJson,
      maskSecrets,
      includeImportsAndComments,
      httpRawStyle,
    ],
  )

  const handleSelectPreset = (presetId: PresetId) => {
    ioTaskSeqRef.current += 1
    setFileError(null)
    setSourceText(CURL_PRESETS[presetId].command)
    setShellMode("auto")
  }

  const handlePaste = async () => {
    const seq = ++ioTaskSeqRef.current
    try {
      const text = await navigator.clipboard.readText()
      if (ioTaskSeqRef.current !== seq) return
      if (text) {
        setFileError(null)
        setSourceText(text)
      }
    } catch {
      if (ioTaskSeqRef.current !== seq) return
      toast({ title: tc("pasteFailed"), variant: "destructive" })
    }
  }

  const handleClear = () => {
    ioTaskSeqRef.current += 1
    setFileError(null)
    setSourceText("")
  }

  const handleCopyCode = async () => {
    if (!result.ok) return
    const ok = await copyTextToClipboard(result.code)
    if (!ok) {
      toast({
        title: tc("copyFailed"),
        description: tc("copyFailedHint"),
        variant: "destructive",
      })
      return
    }
    setCopied(true)
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopied(false), 1800)
    toast({ title: t("copySuccess") })
  }

  const handleDownloadCode = () => {
    if (!result.ok) return
    const blob = new Blob([result.code], { type: "text/plain;charset=utf-8" })
    downloadBlob(blob, result.summary.filename)
    toast({ title: t("downloadSuccess").replace("{filename}", result.summary.filename) })
  }

  const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (file) void handleLoadFile(file)
  }

  const handleDragOver = (event: React.DragEvent) => {
    event.preventDefault()
    if (!isDraggingFile) setIsDraggingFile(true)
  }

  const handleDragLeave = (event: React.DragEvent) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDraggingFile(false)
    }
  }

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault()
    setIsDraggingFile(false)
    const file = event.dataTransfer.files?.[0]
    if (file) void handleLoadFile(file)
  }

  const formattedBodyForSend = useMemo(() => {
    if (!result.ok) return ""
    if (result.request.hasParsedJson) {
      return JSON.stringify(result.request.parsedJson, null, 2)
    }
    return result.request.rawBody
  }, [result])

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-6">
      {/* Header */}
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
            <Terminal className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight text-[var(--md-sys-color-on-surface)]">
                {t("title")}
              </h1>
              <Badge
                variant="secondary"
                className="gap-1 bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                {t("localPrivacyBadge")}
              </Badge>
            </div>
            <p className="max-w-3xl text-sm text-[var(--md-sys-color-on-surface-variant)]">
              {t("description")}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs text-[var(--md-sys-color-on-surface-variant)]">
              <span>{t("httpTesterLinkHint")}</span>
              <Link
                href="/tools/http-tester"
                className="inline-flex items-center gap-1 font-medium text-[var(--md-sys-color-primary)] underline-offset-4 hover:underline"
              >
                <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                {t("httpTesterLinkAction")}
              </Link>
            </div>
          </div>
        </div>

        {/* Curated Presets */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            {t("presetsLabel")}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => handleSelectPreset("bearer-json")}
          >
            {t("presetBearerJson")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => handleSelectPreset("multipart-upload")}
          >
            {t("presetMultipart")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => handleSelectPreset("get-query-cookie")}
          >
            {t("presetGetCookie")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => handleSelectPreset("windows-cmd")}
          >
            {t("presetWindowsCmd")}
          </Button>
        </div>
      </div>

      {/* Main Two-Column Workbench */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Left Column: cURL Input + Structured Request Breakdown */}
        <div className="flex flex-col gap-4">
          <Card
            className={cn(
              "flex flex-col border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] transition-colors",
              isDraggingFile && "border-[var(--md-sys-color-primary)] bg-md-primary-container/20",
            )}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <CardHeader className="flex flex-col gap-3 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle className="text-base font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("sourceTitle")}
                  </CardTitle>
                  {result.ok && (
                    <Badge
                      variant="secondary"
                      className="bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)]"
                    >
                      {result.request.shell === "cmd"
                        ? t("detectedShellCmd")
                        : t("detectedShellBash")}
                    </Badge>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={ACCEPTED_FILE_TYPES}
                    onChange={handleFileInputChange}
                    className="hidden"
                    aria-hidden="true"
                    tabIndex={-1}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    {t("uploadBtn")}
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={handlePaste}>
                    <Clipboard className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    {t("pasteBtn")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleClear}
                    disabled={sourceText.length === 0}
                    aria-label={t("clearBtn")}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                  <SendToMenu
                    value={sourceText}
                    source={t("sendSourceInput")}
                    filename="request.sh"
                    disabled={sourceText.trim().length === 0}
                    compact
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                  {t("shellModeLabel")}
                </span>
                <SegmentedControl
                  value={shellMode}
                  onValueChange={(val) => setShellMode(val as ShellMode)}
                  aria-label={t("shellModeLabel")}
                >
                  <SegmentedControlItem value="auto">{t("shellAuto")}</SegmentedControlItem>
                  <SegmentedControlItem value="bash">{t("shellBash")}</SegmentedControlItem>
                  <SegmentedControlItem value="cmd">{t("shellCmd")}</SegmentedControlItem>
                </SegmentedControl>
              </div>
            </CardHeader>

            <CardContent className="flex flex-col gap-3 p-4">
              <div className="relative">
                <Label htmlFor={INPUT_EDITOR_ID} className="sr-only">
                  {t("sourceAriaLabel")}
                </Label>
                <Textarea
                  id={INPUT_EDITOR_ID}
                  data-primary-input
                  aria-label={t("sourceAriaLabel")}
                  value={sourceText}
                  onChange={(event) => {
                    ioTaskSeqRef.current += 1
                    setFileError(null)
                    setSourceText(event.target.value)
                  }}
                  placeholder={t("sourcePlaceholder")}
                  spellCheck={false}
                  className="min-h-[220px] w-full resize-y rounded-2xl border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-[13px] leading-6 text-[var(--md-sys-color-on-surface)]"
                />
                {isDraggingFile && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-2xl border-2 border-dashed border-[var(--md-sys-color-primary)] bg-md-surface/85 text-sm font-medium text-[var(--md-sys-color-primary)]">
                    {t("dropHint")}
                  </div>
                )}
              </div>

              {fileError && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" aria-hidden="true" />
                  <AlertTitle>{tc("openFileFailed")}</AlertTitle>
                  <AlertDescription>{fileError}</AlertDescription>
                </Alert>
              )}

              {!result.ok && result.error.code !== "emptyInput" && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" aria-hidden="true" />
                  <AlertTitle>{t(`errorTitle_${result.error.code}`)}</AlertTitle>
                  <AlertDescription className="mt-1 flex flex-col gap-1.5">
                    <span className="break-all font-mono text-xs">{result.error.message}</span>
                    {result.error.location && (
                      <ErrorLocation location={result.error.location} targetId={INPUT_EDITOR_ID} />
                    )}
                  </AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>

          {/* Structured Request Summary Card */}
          {result.ok && (
            <Card
              data-testid="request-summary-card"
              className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]"
            >
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("summaryTitle")}
                  </CardTitle>
                  <Badge
                    data-testid="parsed-method-badge"
                    variant="secondary"
                    className={cn("font-mono text-xs font-semibold", getMethodBadgeClass(result.request.method))}
                  >
                    {result.request.method}
                  </Badge>
                  <Badge
                    variant="outline"
                    className="border-[var(--md-sys-color-outline-variant)] text-xs text-[var(--md-sys-color-on-surface-variant)]"
                  >
                    {t(`bodyKind_${result.request.bodyKind}`)}
                  </Badge>
                </div>

                <div className="flex items-center gap-1.5">
                  <SendToMenu
                    value={result.request.url}
                    source={t("sendSourceUrl")}
                    disabled={!result.request.url}
                    compact
                  />
                  {result.request.bodyKind !== "none" && formattedBodyForSend.length > 0 && (
                    <SendToMenu
                      value={formattedBodyForSend}
                      source={t("sendSourceBody")}
                      filename={result.request.hasParsedJson ? "body.json" : "body.txt"}
                      compact
                    />
                  )}
                </div>
              </CardHeader>

              <CardContent className="flex flex-col gap-3 p-4 text-xs">
                {/* URL Row */}
                <div className="flex flex-col gap-1">
                  <span className="font-medium text-[var(--md-sys-color-on-surface-variant)]">
                    {t("summaryUrlLabel")}
                  </span>
                  <div
                    data-testid="parsed-url"
                    className="break-all rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-3 py-2 font-mono text-[12px] text-[var(--md-sys-color-on-surface)]"
                  >
                    {result.request.url}
                  </div>
                </div>

                {/* Auth & Transport Flags Strip */}
                {(result.request.auth ||
                  result.request.followRedirects ||
                  result.request.insecure ||
                  result.request.compressed ||
                  result.request.maxTimeSeconds !== null ||
                  result.request.connectTimeoutSeconds !== null ||
                  result.request.proxy) && (
                  <div className="flex flex-wrap gap-1.5">
                    {result.request.auth && (
                      <Badge
                        variant="secondary"
                        className="gap-1 bg-[var(--md-sys-color-secondary-container)] font-mono text-[11px] text-[var(--md-sys-color-on-secondary-container)]"
                      >
                        <KeyRound className="h-3 w-3" aria-hidden="true" />
                        {t("summaryAuthBadge").replace("{user}", result.request.auth.username || "(token)")}
                      </Badge>
                    )}
                    {result.request.followRedirects && (
                      <Badge
                        variant="outline"
                        className="border-[var(--md-sys-color-outline-variant)] text-[11px] text-[var(--md-sys-color-on-surface-variant)]"
                      >
                        {t("summaryRedirectBadge")}
                      </Badge>
                    )}
                    {result.request.insecure && (
                      <Badge
                        variant="secondary"
                        className="bg-[var(--md-sys-color-error-container)] text-[11px] text-[var(--md-sys-color-on-error-container)]"
                      >
                        {t("summaryInsecureBadge")}
                      </Badge>
                    )}
                    {result.request.compressed && (
                      <Badge
                        variant="outline"
                        className="border-[var(--md-sys-color-outline-variant)] text-[11px] text-[var(--md-sys-color-on-surface-variant)]"
                      >
                        {t("summaryCompressedBadge")}
                      </Badge>
                    )}
                    {result.request.maxTimeSeconds !== null && (
                      <Badge
                        variant="outline"
                        className="border-[var(--md-sys-color-outline-variant)] text-[11px] text-[var(--md-sys-color-on-surface-variant)]"
                      >
                        {t("summaryTimeoutBadge").replace(
                          "{sec}",
                          String(result.request.maxTimeSeconds),
                        )}
                      </Badge>
                    )}
                    {result.request.connectTimeoutSeconds !== null && (
                      <Badge
                        variant="outline"
                        className="border-[var(--md-sys-color-outline-variant)] text-[11px] text-[var(--md-sys-color-on-surface-variant)]"
                      >
                        {t("summaryConnectTimeoutBadge").replace(
                          "{sec}",
                          String(result.request.connectTimeoutSeconds),
                        )}
                      </Badge>
                    )}
                    {result.request.proxy && (
                      <Badge
                        variant="outline"
                        className="border-[var(--md-sys-color-outline-variant)] font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]"
                      >
                        {t("summaryProxyBadge").replace("{proxy}", result.request.proxy)}
                      </Badge>
                    )}
                  </div>
                )}

                {/* Query Params */}
                {result.request.queryParams.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <span className="font-medium text-[var(--md-sys-color-on-surface-variant)]">
                      {t("summaryQueryLabel").replace(
                        "{count}",
                        String(result.request.queryParams.length),
                      )}
                    </span>
                    <div className="divide-y divide-[var(--md-sys-color-outline-variant)] rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                      {result.request.queryParams.map((q, idx) => (
                        <div
                          key={`${q.key}-${idx}`}
                          className="grid grid-cols-[minmax(90px,auto)_1fr] gap-2 px-3 py-1.5 font-mono text-[12px]"
                        >
                          <span className="font-medium text-[var(--md-sys-color-primary)] break-all">
                            {q.key}
                          </span>
                          <span className="break-all text-[var(--md-sys-color-on-surface)]">
                            {q.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Headers */}
                {(result.request.headers.length > 0 || result.request.removedHeaders.length > 0) && (
                  <div className="flex flex-col gap-1.5">
                    <span className="font-medium text-[var(--md-sys-color-on-surface-variant)]">
                      {t("summaryHeadersLabel").replace(
                        "{count}",
                        String(result.request.headers.length),
                      )}
                    </span>
                    {result.request.headers.length > 0 && (
                      <div className="divide-y divide-[var(--md-sys-color-outline-variant)] rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                        {result.request.headers.map((h, idx) => (
                          <div
                            key={`${h.name}-${idx}`}
                            className="grid grid-cols-[minmax(110px,auto)_1fr] gap-2 px-3 py-1.5 font-mono text-[12px]"
                          >
                            <span className="font-medium text-[var(--md-sys-color-on-surface)] break-all">
                              {h.name}
                            </span>
                            <span className="break-all text-[var(--md-sys-color-on-surface-variant)]">
                              {h.emptyValue ? (
                                <Badge
                                  variant="outline"
                                  className="border-[var(--md-sys-color-outline-variant)] text-[10px]"
                                >
                                  {t("summaryEmptyHeaderBadge")}
                                </Badge>
                              ) : (
                                h.value
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {result.request.removedHeaders.length > 0 && (
                      <p className="text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                        {t("summaryRemovedHeadersLabel").replace(
                          "{names}",
                          result.request.removedHeaders.join(", "),
                        )}
                      </p>
                    )}
                  </div>
                )}

                {/* Cookies */}
                {result.request.cookies.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <span className="font-medium text-[var(--md-sys-color-on-surface-variant)]">
                      {t("summaryCookiesLabel").replace(
                        "{count}",
                        String(result.request.cookies.length),
                      )}
                    </span>
                    <div className="divide-y divide-[var(--md-sys-color-outline-variant)] rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                      {result.request.cookies.map((c, idx) => (
                        <div
                          key={`${c.name}-${idx}`}
                          className="grid grid-cols-[minmax(100px,auto)_1fr] gap-2 px-3 py-1.5 font-mono text-[12px]"
                        >
                          <span className="font-medium text-[var(--md-sys-color-tertiary)] break-all">
                            {c.name}
                          </span>
                          <span className="break-all text-[var(--md-sys-color-on-surface-variant)]">
                            {c.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Multipart Fields */}
                {result.request.multipartFields.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <span className="font-medium text-[var(--md-sys-color-on-surface-variant)]">
                      {t("summaryMultipartLabel").replace(
                        "{count}",
                        String(result.request.multipartFields.length),
                      )}
                    </span>
                    <div className="divide-y divide-[var(--md-sys-color-outline-variant)] rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                      {result.request.multipartFields.map((f, idx) => (
                        <div
                          key={`${f.name}-${idx}`}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 font-mono text-[12px]"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-[var(--md-sys-color-on-surface)]">
                              {f.name}
                            </span>
                            <Badge
                              variant="secondary"
                              className="bg-[var(--md-sys-color-secondary-container)] text-[10px] text-[var(--md-sys-color-on-secondary-container)]"
                            >
                              {f.isFile ? t("summaryFileBadge") : t("summaryTextBadge")}
                            </Badge>
                          </div>
                          <span className="break-all text-[var(--md-sys-color-on-surface-variant)]">
                            {f.isFile ? f.filePath : f.value}
                            {f.contentType ? ` (${f.contentType})` : ""}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Warnings */}
                {result.request.warnings.length > 0 && (
                  <div
                    data-testid="parse-warnings"
                    role="status"
                    className="flex flex-col gap-1.5 rounded-xl border border-[var(--md-sys-color-outline)] bg-[var(--md-sys-color-tertiary-container)] px-3 py-2.5 text-[var(--md-sys-color-on-tertiary-container)]"
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {t("warningsTitle").replace(
                          "{count}",
                          String(result.request.warnings.length),
                        )}
                      </span>
                    </div>
                    <ul className="list-disc space-y-1 pl-4 text-[12px]">
                      {result.request.warnings.map((w, idx) => (
                        <li key={`${w.code}-${w.option ?? ""}-${idx}`} className="break-all">
                          {formatWarning(w, t)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>

        {/* Right Column: 12-Language Tabs, Options, Generated Code */}
        <Card className="flex flex-col border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]">
          <CardHeader className="flex flex-col gap-3 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Code2
                  className="h-4 w-4 text-[var(--md-sys-color-primary)]"
                  aria-hidden="true"
                />
                <CardTitle className="text-base font-semibold text-[var(--md-sys-color-on-surface)]">
                  {t("outputTitle")}
                </CardTitle>
                {result.ok && (
                  <Badge
                    variant="outline"
                    className="border-[var(--md-sys-color-outline-variant)] font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]"
                  >
                    {result.summary.filename}
                  </Badge>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  onClick={handleCopyCode}
                  disabled={!result.ok}
                >
                  {copied ? (
                    <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {copied ? t("copiedBtn") : t("copyBtn")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleDownloadCode}
                  disabled={!result.ok}
                >
                  <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  {t("downloadBtn").replace("{ext}", result.ok ? result.summary.extension : ".js")}
                </Button>
                <SendToMenu
                  value={result.ok ? result.code : ""}
                  source={t("sendSourceOutput")}
                  filename={result.ok ? result.summary.filename : undefined}
                  disabled={!result.ok}
                  compact
                />
              </div>
            </div>

            {/* 12-Language Tabs */}
            <Tabs value={language} onValueChange={(v) => setLanguage(v as TargetLanguage)}>
              <TabsList
                aria-label={t("langLabel")}
                className="grid h-auto w-full grid-cols-2 gap-1 bg-[var(--md-sys-color-surface-container)] p-1 sm:grid-cols-3 xl:grid-cols-4"
              >
                {LANGUAGE_TABS.map((tab) => (
                  <TabsTrigger
                    key={tab.value}
                    value={tab.value}
                    className="px-2 py-1.5 text-xs font-medium"
                  >
                    {t(tab.labelKey)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>

            {/* Generator Options Strip */}
            <div
              role="region"
              aria-label={t("optionsTitle")}
              className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-3 py-2.5 text-xs"
            >
              <label className="flex cursor-pointer items-center gap-2">
                <Switch checked={useNativeJson} onCheckedChange={setUseNativeJson} />
                <span>{t("optNativeJson")}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <Switch checked={maskSecrets} onCheckedChange={setMaskSecrets} />
                <span className="inline-flex items-center gap-1">
                  <Lock className="h-3 w-3 text-[var(--md-sys-color-primary)]" aria-hidden="true" />
                  {t("optMaskSecrets")}
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <Switch
                  checked={includeImportsAndComments}
                  onCheckedChange={setIncludeImportsAndComments}
                />
                <span>{t("optIncludeBoilerplate")}</span>
              </label>

              {language === "http-raw" && (
                <div className="flex items-center gap-2">
                  <span className="text-[var(--md-sys-color-on-surface-variant)]">
                    {t("optHttpStyleLabel")}
                  </span>
                  <SegmentedControl
                    value={httpRawStyle}
                    onValueChange={(v) => setHttpRawStyle(v as HttpRawStyle)}
                    aria-label={t("optHttpStyleLabel")}
                  >
                    <SegmentedControlItem value="raw">{t("optHttpStyleRaw")}</SegmentedControlItem>
                    <SegmentedControlItem value="httpie">
                      {t("optHttpStyleHttpie")}
                    </SegmentedControlItem>
                  </SegmentedControl>
                </div>
              )}
            </div>
          </CardHeader>

          <CardContent className="flex flex-1 flex-col gap-3 p-4">
            {result.ok ? (
              <>
                <div className="flex-1 overflow-auto rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-4">
                  <pre
                    data-testid="generated-code-output"
                    className="min-h-[380px] whitespace-pre font-mono text-[13px] leading-6 text-[var(--md-sys-color-on-surface)]"
                  >
                    <code>{result.code}</code>
                  </pre>
                </div>

                {/* Output Metadata Strip */}
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-3 py-2 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  <Badge
                    variant="secondary"
                    className="bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]"
                  >
                    {t("statsLines").replace("{count}", String(result.summary.lineCount))}
                  </Badge>
                  {maskSecrets && (
                    <Badge
                      variant="secondary"
                      className="bg-[var(--md-sys-color-primary-container)] font-mono text-[11px] text-[var(--md-sys-color-on-primary-container)]"
                    >
                      {result.summary.maskedEnvVars.length > 0
                        ? t("statsMaskedEnv").replace(
                            "{vars}",
                            result.summary.maskedEnvVars.join(", "),
                          )
                        : t("statsNoSecretsFound")}
                    </Badge>
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-8 text-center">
                <Terminal
                  className="h-8 w-8 text-[var(--md-sys-color-on-surface-variant)]"
                  aria-hidden="true"
                />
                <p className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                  {t("emptyOutputTitle")}
                </p>
                <p className="max-w-md text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  {t("emptyOutputDesc")}
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
