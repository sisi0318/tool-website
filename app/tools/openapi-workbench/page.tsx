"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  Braces,
  Check,
  CheckCircle2,
  Clipboard,
  Code2,
  Copy,
  Download,
  FileCode2,
  GitCompareArrows,
  Globe,
  Link2,
  Loader2,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
} from "lucide-react"

import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useOpenInTool } from "@/hooks/use-open-in-tool"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  convertOpenApiFormat,
  dereferenceOpenApiContract,
  detectDocumentFormat,
  extractOpenApiEndpoints,
  formatByteSize,
  generateEndpointCurl,
  OPENAPI_WORKBENCH_LIMITS,
  OPENAPI_WORKBENCH_SAMPLES,
  OpenApiWorkbenchError,
  resolveOpenApiFeature,
  serializeOpenApiDocument,
  upgradeOpenApiContract,
  utf8ByteLength,
  validateIncomingOpenApiBlob,
  validateOpenApiContract,
  validateOpenApiFile,
  validateOpenApiInputText,
  type OpenApiDereferenceResult,
  type OpenApiDocFormat,
  type OpenApiEndpointsCatalog,
  type OpenApiFeatureMode,
  type OpenApiHttpMethod,
  type OpenApiSampleId,
  type OpenApiUpgradeResult,
  type OpenApiValidationResult,
  type OpenApiWorkbenchErrorCode,
} from "@/lib/openapi-workbench-tools"
import { readTextFile, TextFileError } from "@/lib/text-file"
import { offsetOf } from "@/lib/text-location"
import { transferText } from "@/lib/tool-transfer"
import { zhOpenapiWorkbench } from "@/lib/translations/zh-namespaces/openapiWorkbench"
import { cn } from "@/lib/utils"

const SOURCE_EDITOR_ID = "openapi-workbench-source-editor"
const ENDPOINTS_SEARCH_ID = "openapi-workbench-endpoints-search"
const ACCEPTED_FILE_TYPES =
  ".yaml,.yml,.json,.txt,application/json,application/yaml,application/x-yaml,text/yaml,text/plain"

const SAMPLE_ITEMS: ReadonlyArray<{ id: OpenApiSampleId; labelKey: string }> = [
  { id: "swagger2-petstore", labelKey: "sampleSwagger2" },
  { id: "openapi31-orders", labelKey: "sampleOpenApi31" },
]

interface ErrorBannerState {
  code: OpenApiWorkbenchErrorCode
  detail?: string
  line?: number
  column?: number
}

type TransformOutputState =
  | { kind: "upgrade"; data: OpenApiUpgradeResult }
  | { kind: "dereference"; data: OpenApiDereferenceResult }
  | null

function interpolate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) =>
    key in vars ? String(vars[key]) : `{${key}}`,
  )
}

function getMethodBadgeClass(method: OpenApiHttpMethod): string {
  switch (method) {
    case "GET":
      return "bg-md-primary-container text-md-on-primary-container border-md-primary/25"
    case "POST":
      return "bg-md-success-container text-md-on-success-container border-md-success/25"
    case "PUT":
    case "PATCH":
      return "bg-md-warning-container text-md-on-warning-container border-md-warning/25"
    case "DELETE":
      return "bg-md-error-container text-md-on-error-container border-md-error/25"
    default:
      return "bg-md-secondary-container text-md-on-secondary-container border-md-outline-variant/60"
  }
}

function getStatusBadgeClass(status: string): string {
  if (status.startsWith("2")) {
    return "bg-md-success-container text-md-on-success-container border-md-success/30"
  }
  if (status.startsWith("3")) {
    return "bg-md-primary-container text-md-on-primary-container border-md-primary/30"
  }
  if (status.startsWith("4") || status.startsWith("5")) {
    return "bg-md-error-container text-md-on-error-container border-md-error/30"
  }
  return "bg-md-secondary-container text-md-on-secondary-container border-md-outline-variant/60"
}

export default function OpenApiWorkbenchPage() {
  const t = useTranslations("openapiWorkbench", zhOpenapiWorkbench)
  const runtimeParams = useToolRuntimeParams()
  const { toast } = useToast()
  const openInTool = useOpenInTool()

  const [mode, setMode] = useState<OpenApiFeatureMode>("validate")
  const [sourceText, setSourceText] = useState<string>(
    OPENAPI_WORKBENCH_SAMPLES["swagger2-petstore"].content,
  )
  const [validating, setValidating] = useState(false)
  const [validationResult, setValidationResult] = useState<OpenApiValidationResult | null>(null)
  const [transformOutput, setTransformOutput] = useState<TransformOutputState>(null)
  const [outputFormat, setOutputFormat] = useState<OpenApiDocFormat>("yaml")
  const [errorState, setErrorState] = useState<ErrorBannerState | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  // Endpoints explorer state
  const [endpointQuery, setEndpointQuery] = useState("")
  const [selectedTag, setSelectedTag] = useState<string>("__ALL__")
  const [selectedEndpointId, setSelectedEndpointId] = useState<string>("")
  const [selectedServer, setSelectedServer] = useState<string>("")
  const [selectedResponseStatus, setSelectedResponseStatus] = useState<string>("")
  const [showSourceInEndpoints, setShowSourceInEndpoints] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const sourceTextareaRef = useRef<HTMLTextAreaElement>(null)
  const validationSeqRef = useRef(0)
  const ioSeqRef = useRef(0)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const downloadTimersRef = useRef<Map<ReturnType<typeof setTimeout>, string>>(new Map())

  // Unmount cleanup: invalidate async ops, cancel timers & synchronously revoke pending Object URLs
  useEffect(() => {
    const timers = downloadTimersRef.current
    return () => {
      validationSeqRef.current += 1
      ioSeqRef.current += 1
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      for (const [timer, url] of timers.entries()) {
        clearTimeout(timer)
        URL.revokeObjectURL(url)
      }
      timers.clear()
    }
  }, [])

  // Deep link ?feature=validate | upgrade | endpoints via useToolRuntimeParams()
  const featureParam = runtimeParams?.feature
  useEffect(() => {
    const resolved = resolveOpenApiFeature(featureParam)
    if (!resolved) return
    setMode((prev) => (prev === resolved ? prev : resolved))
  }, [featureParam])

  const runValidation = useCallback(async (textToValidate: string) => {
    const seq = ++validationSeqRef.current
    setValidating(true)
    setErrorState(null)

    try {
      const nextResult = await validateOpenApiContract(textToValidate)
      if (seq !== validationSeqRef.current) return
      setValidationResult(nextResult)
    } catch (cause) {
      if (seq !== validationSeqRef.current) return
      setValidationResult(null)
      if (cause instanceof OpenApiWorkbenchError) {
        setErrorState({
          code: cause.code,
          detail: cause.detail || undefined,
          line: cause.line,
          column: cause.column,
        })
      } else {
        setErrorState({
          code: "validationFailed",
          detail: cause instanceof Error ? cause.message : String(cause),
        })
      }
    } finally {
      if (seq === validationSeqRef.current) {
        setValidating(false)
      }
    }
  }, [])

  // Initial automatic validation of the default sample
  useEffect(() => {
    void runValidation(OPENAPI_WORKBENCH_SAMPLES["swagger2-petstore"].content)
  }, [runValidation])

  // Parse endpoints catalog dynamically from sourceText when in endpoints mode (or cached memo)
  const endpointsExtraction = useMemo<{
    catalog: OpenApiEndpointsCatalog | null
    error: ErrorBannerState | null
  }>(() => {
    if (!sourceText.trim()) {
      return { catalog: null, error: null }
    }
    try {
      const catalog = extractOpenApiEndpoints(sourceText)
      return { catalog, error: null }
    } catch (cause) {
      if (cause instanceof OpenApiWorkbenchError) {
        return {
          catalog: null,
          error: {
            code: cause.code,
            detail: cause.detail || undefined,
            line: cause.line,
            column: cause.column,
          },
        }
      }
      return {
        catalog: null,
        error: {
          code: "parseError",
          detail: cause instanceof Error ? cause.message : String(cause),
        },
      }
    }
  }, [sourceText])

  const endpointsCatalog = endpointsExtraction.catalog

  const filteredEndpoints = useMemo(() => {
    if (!endpointsCatalog) return []
    const q = endpointQuery.trim().toLowerCase()
    return endpointsCatalog.endpoints.filter((ep) => {
      if (selectedTag === "__UNTAGGED__") {
        if (ep.tags.length > 0) return false
      } else if (selectedTag !== "__ALL__") {
        if (!ep.tags.includes(selectedTag)) return false
      }
      if (!q) return true
      return (
        ep.path.toLowerCase().includes(q) ||
        ep.method.toLowerCase().includes(q) ||
        ep.summary.toLowerCase().includes(q) ||
        ep.operationId.toLowerCase().includes(q) ||
        ep.tags.some((tag) => tag.toLowerCase().includes(q))
      )
    })
  }, [endpointsCatalog, endpointQuery, selectedTag])

  const activeServer = useMemo(() => {
    const servers = endpointsCatalog?.servers ?? []
    if (selectedServer && servers.includes(selectedServer)) {
      return selectedServer
    }
    return servers[0] ?? "https://api.example.com"
  }, [endpointsCatalog, selectedServer])

  const activeEndpoint = useMemo(() => {
    if (filteredEndpoints.length === 0) return null
    const found = filteredEndpoints.find((ep) => ep.id === selectedEndpointId)
    return found ?? filteredEndpoints[0] ?? null
  }, [filteredEndpoints, selectedEndpointId])

  const activeEndpointCurl = useMemo(() => {
    if (!activeEndpoint) return ""
    return generateEndpointCurl(activeEndpoint, activeServer)
  }, [activeEndpoint, activeServer])

  const activeResponse = useMemo(() => {
    if (!activeEndpoint || activeEndpoint.responses.length === 0) return null
    const found = activeEndpoint.responses.find((r) => r.status === selectedResponseStatus)
    return found ?? activeEndpoint.responses[0] ?? null
  }, [activeEndpoint, selectedResponseStatus])

  const sourceStatsLabel = useMemo(() => {
    if (!sourceText.trim()) return t("sourceStatsEmpty")
    const fmt = detectDocumentFormat(sourceText).toUpperCase()
    const size = formatByteSize(utf8ByteLength(sourceText))
    return interpolate(t("sourceStatsText"), { format: fmt, size })
  }, [sourceText, t])

  const handleSourceChange = useCallback((nextText: string) => {
    ioSeqRef.current += 1
    validationSeqRef.current += 1
    setValidating(false)
    setSourceText(nextText)
    setValidationResult(null)
    setTransformOutput(null)
    setErrorState(null)
  }, [])

  const handleLoadSample = useCallback(
    (sampleId: OpenApiSampleId) => {
      const sample = OPENAPI_WORKBENCH_SAMPLES[sampleId]
      ioSeqRef.current += 1
      setSourceText(sample.content)
      setTransformOutput(null)
      setErrorState(null)
      setSelectedTag("__ALL__")
      setSelectedEndpointId("")
      setSelectedServer("")
      setSelectedResponseStatus("")
      void runValidation(sample.content)
      const labelKey =
        sampleId === "swagger2-petstore" ? "sampleSwagger2" : "sampleOpenApi31"
      toast({
        title: interpolate(t("toastLoadedSample"), { name: t(labelKey) }),
      })
    },
    [runValidation, t, toast],
  )

  const handleConvertFormat = useCallback(
    (targetFormat: OpenApiDocFormat) => {
      try {
        const converted = convertOpenApiFormat(sourceText, targetFormat)
        setSourceText(converted.text)
        setTransformOutput(null)
        setErrorState(null)
        void runValidation(converted.text)
        toast({
          title: interpolate(t("toastConverted"), {
            format: targetFormat.toUpperCase(),
          }),
        })
      } catch (cause) {
        if (cause instanceof OpenApiWorkbenchError) {
          setErrorState({
            code: cause.code,
            detail: cause.detail || undefined,
            line: cause.line,
            column: cause.column,
          })
        } else {
          setErrorState({
            code: "parseError",
            detail: cause instanceof Error ? cause.message : String(cause),
          })
        }
      }
    },
    [runValidation, sourceText, t, toast],
  )

  const handleRunUpgrade = useCallback(() => {
    try {
      const upgraded = upgradeOpenApiContract(sourceText, outputFormat)
      setTransformOutput({ kind: "upgrade", data: upgraded })
      setErrorState(null)
      toast({
        title: interpolate(t("toastUpgraded"), { version: upgraded.afterVersion }),
      })
    } catch (cause) {
      if (cause instanceof OpenApiWorkbenchError) {
        setErrorState({
          code: cause.code,
          detail: cause.detail || undefined,
          line: cause.line,
          column: cause.column,
        })
      } else {
        setErrorState({
          code: "upgradeFailed",
          detail: cause instanceof Error ? cause.message : String(cause),
        })
      }
    }
  }, [outputFormat, sourceText, t, toast])

  const handleRunDereference = useCallback(() => {
    try {
      const dereferenced = dereferenceOpenApiContract(sourceText, outputFormat)
      setTransformOutput({ kind: "dereference", data: dereferenced })
      setErrorState(null)
      toast({ title: t("toastDereferenced") })
    } catch (cause) {
      if (cause instanceof OpenApiWorkbenchError) {
        setErrorState({
          code: cause.code,
          detail: cause.detail || undefined,
          line: cause.line,
          column: cause.column,
        })
      } else {
        setErrorState({
          code: "dereferenceFailed",
          detail: cause instanceof Error ? cause.message : String(cause),
        })
      }
    }
  }, [outputFormat, sourceText, t, toast])

  const handleOutputFormatChange = useCallback(
    (nextFmt: string) => {
      if (nextFmt !== "yaml" && nextFmt !== "json") return
      setOutputFormat(nextFmt)
      setTransformOutput((prev) => {
        if (!prev) return null
        try {
          const serialized = serializeOpenApiDocument(prev.data.sanitizedDocument, nextFmt)
          if (prev.kind === "upgrade") {
            return {
              kind: "upgrade",
              data: {
                ...prev.data,
                outputFormat: nextFmt,
                outputText: serialized.text,
                outputBytes: serialized.bytes,
              },
            }
          }
          return {
            kind: "dereference",
            data: {
              ...prev.data,
              outputFormat: nextFmt,
              outputText: serialized.text,
              outputBytes: serialized.bytes,
            },
          }
        } catch (cause) {
          if (cause instanceof OpenApiWorkbenchError) {
            setErrorState({ code: cause.code, detail: cause.detail || undefined })
          }
          return prev
        }
      })
    },
    [],
  )

  const handleCopyText = useCallback(
    async (textToCopy: string, id: string) => {
      if (!textToCopy) return
      const ok = await copyTextToClipboard(textToCopy)
      if (!ok) return
      setCopiedId(id)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => {
        setCopiedId(null)
        copyTimerRef.current = null
      }, 1600)
      toast({ title: t("toastCopied") })
    },
    [t, toast],
  )

  const triggerDownload = useCallback(
    (content: string, filename: string, mimeType: string) => {
      const blob = new Blob([content], { type: mimeType })
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = filename
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)

      const timer = setTimeout(() => {
        URL.revokeObjectURL(url)
        downloadTimersRef.current.delete(timer)
      }, 1000)
      downloadTimersRef.current.set(timer, url)

      toast({ title: interpolate(t("toastDownloaded"), { filename }) })
    },
    [t, toast],
  )

  const handleApplyTransformToSource = useCallback(() => {
    if (!transformOutput) return
    const nextText = transformOutput.data.outputText
    setSourceText(nextText)
    setTransformOutput(null)
    setErrorState(null)
    void runValidation(nextText)
    toast({ title: t("toastAppliedToSource") })
  }, [runValidation, t, toast, transformOutput])

  const importLocalFile = useCallback(
    async (file: File) => {
      try {
        validateOpenApiFile(file)
      } catch (cause) {
        if (cause instanceof OpenApiWorkbenchError) {
          setErrorState({ code: cause.code, detail: cause.detail || undefined })
        } else {
          setErrorState({ code: "invalidFileType" })
        }
        return
      }

      const ioSeq = ++ioSeqRef.current
      try {
        const text = await readTextFile(file, OPENAPI_WORKBENCH_LIMITS.maxInputBytes)
        if (ioSeq !== ioSeqRef.current) return
        validateOpenApiInputText(text)
        setSourceText(text)
        setTransformOutput(null)
        setErrorState(null)
        setSelectedTag("__ALL__")
        setSelectedEndpointId("")
        void runValidation(text)
      } catch (cause) {
        if (ioSeq !== ioSeqRef.current) return
        if (cause instanceof TextFileError) {
          setErrorState({
            code: cause.code === "tooLarge" ? "inputTooLarge" : "notTextFile",
          })
          return
        }
        if (cause instanceof OpenApiWorkbenchError) {
          setErrorState({ code: cause.code, detail: cause.detail || undefined })
          return
        }
        setErrorState({
          code: "notTextFile",
          detail: cause instanceof Error ? cause.message : String(cause),
        })
      }
    },
    [runValidation],
  )

  const handleFileInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0]
      event.target.value = ""
      if (file) {
        void importLocalFile(file)
      }
    },
    [importLocalFile],
  )

  const handlePasteSource = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText()
      validateOpenApiInputText(text)
      ioSeqRef.current += 1
      setSourceText(text)
      setTransformOutput(null)
      setErrorState(null)
      void runValidation(text)
    } catch (cause) {
      if (cause instanceof OpenApiWorkbenchError) {
        setErrorState({ code: cause.code, detail: cause.detail || undefined })
      }
    }
  }, [runValidation])

  const handleClearSource = useCallback(() => {
    ioSeqRef.current += 1
    validationSeqRef.current += 1
    setValidating(false)
    setSourceText("")
    setValidationResult(null)
    setTransformOutput(null)
    setErrorState(null)
    toast({ title: t("toastCleared") })
  }, [t, toast])

  // Receive cross-tool transfer data safely: validate BEFORE replacing old sourceText / results
  useIncomingInput((transfer) => {
    const incomingValue = transfer.value
    if (typeof Blob !== "undefined" && incomingValue instanceof Blob) {
      try {
        validateIncomingOpenApiBlob(incomingValue)
      } catch (cause) {
        if (cause instanceof OpenApiWorkbenchError) {
          setErrorState({ code: cause.code, detail: cause.detail || undefined })
        } else {
          setErrorState({ code: "invalidFileType" })
        }
        return
      }

      const ioSeq = ++ioSeqRef.current
      void readTextFile(incomingValue, OPENAPI_WORKBENCH_LIMITS.maxInputBytes)
        .then((text) => {
          if (ioSeq !== ioSeqRef.current) return
          validateOpenApiInputText(text)
          setSourceText(text)
          setTransformOutput(null)
          setErrorState(null)
          void runValidation(text)
          toast({ title: t("toastIncomingLoaded") })
        })
        .catch((cause) => {
          if (ioSeq !== ioSeqRef.current) return
          if (cause instanceof TextFileError) {
            setErrorState({
              code: cause.code === "tooLarge" ? "inputTooLarge" : "notTextFile",
            })
          } else if (cause instanceof OpenApiWorkbenchError) {
            setErrorState({ code: cause.code, detail: cause.detail || undefined })
          } else {
            setErrorState({ code: "notTextFile" })
          }
        })
      return
    }

    const text = transferText(incomingValue)
    if (text === null) {
      setErrorState({ code: "invalidFileType" })
      return
    }
    try {
      validateOpenApiInputText(text)
    } catch (cause) {
      if (cause instanceof OpenApiWorkbenchError) {
        setErrorState({ code: cause.code, detail: cause.detail || undefined })
      }
      return
    }
    ioSeqRef.current += 1
    setSourceText(text)
    setTransformOutput(null)
    setErrorState(null)
    void runValidation(text)
    toast({ title: t("toastIncomingLoaded") })
  })

  const handleLocateLine = useCallback(
    (line?: number, column?: number) => {
      if (!line || !sourceTextareaRef.current) return
      const textarea = sourceTextareaRef.current
      const startOffset = offsetOf(sourceText, { line, column: column ?? 1 })
      const nextNewline = sourceText.indexOf("\n", startOffset)
      const endOffset = nextNewline === -1 ? sourceText.length : nextNewline
      textarea.focus()
      textarea.setSelectionRange(startOffset, endOffset)
    },
    [sourceText],
  )

  const handleDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault()
    setIsDragging(true)
  }, [])

  const handleDragLeave = useCallback((event: React.DragEvent) => {
    event.preventDefault()
    setIsDragging(false)
  }, [])

  const handleDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault()
      setIsDragging(false)
      const file = event.dataTransfer.files?.[0]
      if (file) {
        void importLocalFile(file)
      }
    },
    [importLocalFile],
  )

  const activeErrorBanner = errorState ?? (mode === "endpoints" ? endpointsExtraction.error : null)

  const renderSourceEditorCard = (isPrimary: boolean) => (
    <Card
      className={cn(
        "border-md-outline-variant/60 bg-md-surface-container-low transition-colors",
        isDragging && "border-md-primary bg-md-primary-container/20",
      )}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <FileCode2 className="h-4 w-4 text-md-primary" />
          <CardTitle className="text-base text-md-on-surface">
            <Label htmlFor={SOURCE_EDITOR_ID} className="cursor-pointer text-base font-semibold">
              {t("sourceTitle")}
            </Label>
          </CardTitle>
          <Badge
            variant="secondary"
            className="bg-md-surface-container text-md-on-surface-variant font-mono text-xs"
          >
            {sourceStatsLabel}
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => handleConvertFormat("yaml")}
            disabled={!sourceText.trim()}
          >
            {t("convertToYamlBtn")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => handleConvertFormat("json")}
            disabled={!sourceText.trim()}
          >
            {t("convertToJsonBtn")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="mr-1.5 h-3.5 w-3.5" />
            {t("uploadBtn")}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void handlePasteSource()}>
            <Clipboard className="mr-1.5 h-3.5 w-3.5" />
            {t("pasteBtn")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleClearSource}
            disabled={!sourceText}
          >
            <Trash2 className="mr-1.5 h-3.5 w-3.5" />
            {t("clearBtn")}
          </Button>
          <SendToMenu
            value={sourceText}
            source={t("sendSourceContract")}
            filename={
              detectDocumentFormat(sourceText) === "json" ? "openapi.json" : "openapi.yaml"
            }
            disabled={!sourceText.trim()}
            compact
          />
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        <div className="relative">
          <Textarea
            ref={sourceTextareaRef}
            id={SOURCE_EDITOR_ID}
            aria-label={t("sourceAriaLabel")}
            data-primary-input={isPrimary ? "" : undefined}
            value={sourceText}
            onChange={(event) => handleSourceChange(event.target.value)}
            placeholder={t("sourcePlaceholder")}
            spellCheck={false}
            className="min-h-[420px] resize-y bg-md-surface font-mono text-xs leading-relaxed text-md-on-surface border-md-outline-variant/60"
          />
          {isDragging && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-md border-2 border-dashed border-md-primary bg-md-surface/80 backdrop-blur-sm">
              <p className="text-sm font-medium text-md-primary">{t("dropHint")}</p>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 px-4 py-6 sm:px-6">
      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPTED_FILE_TYPES}
        className="hidden"
        onChange={handleFileInputChange}
      />

      {/* Header & Mode Switcher */}
      <div className="flex flex-col gap-4 rounded-2xl border border-md-outline-variant/60 bg-md-surface-container-low p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight text-md-on-surface">
                {t("title")}
              </h1>
              <Badge
                variant="secondary"
                className="gap-1 bg-md-secondary-container text-md-on-secondary-container"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {t("localPrivacyBadge")}
              </Badge>
            </div>
            <p className="max-w-4xl text-sm text-md-on-surface-variant">{t("description")}</p>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-md-outline-variant/40 pt-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-md-on-surface-variant">{t("modeLabel")}</span>
            <SegmentedControl
              value={mode}
              onValueChange={(value) => {
                if (value === "validate" || value === "upgrade" || value === "endpoints") {
                  setMode(value)
                }
              }}
              aria-label={t("modeLabel")}
            >
              <SegmentedControlItem value="validate" data-testid="mode-tab-validate">
                <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                {t("modeValidate")}
              </SegmentedControlItem>
              <SegmentedControlItem value="upgrade" data-testid="mode-tab-upgrade">
                <GitCompareArrows className="mr-1.5 h-3.5 w-3.5" />
                {t("modeUpgrade")}
              </SegmentedControlItem>
              <SegmentedControlItem value="endpoints" data-testid="mode-tab-endpoints">
                <Globe className="mr-1.5 h-3.5 w-3.5" />
                {t("modeEndpoints")}
              </SegmentedControlItem>
            </SegmentedControl>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-md-on-surface-variant">
              {t("samplesLabel")}
            </span>
            {SAMPLE_ITEMS.map((item) => (
              <Button
                key={item.id}
                type="button"
                variant="outline"
                size="sm"
                data-testid={`sample-btn-${item.id}`}
                onClick={() => handleLoadSample(item.id)}
              >
                <Sparkles className="mr-1.5 h-3.5 w-3.5 text-md-primary" />
                {t(item.labelKey)}
              </Button>
            ))}
          </div>
        </div>
      </div>

      {/* Error Alert */}
      {activeErrorBanner && (
        <Alert
          variant="destructive"
          className="border-md-error/40 bg-md-error-container/70 text-md-on-error-container"
        >
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>{t(`errorTitle_${activeErrorBanner.code}`)}</AlertTitle>
          <AlertDescription className="mt-1 space-y-1 text-xs">
            {activeErrorBanner.detail && <p className="font-mono">{activeErrorBanner.detail}</p>}
            {activeErrorBanner.line !== undefined && (
              <p>
                {interpolate(t("errorLocationText"), {
                  line: activeErrorBanner.line,
                  column: activeErrorBanner.column ?? 1,
                })}
              </p>
            )}
          </AlertDescription>
        </Alert>
      )}

      {/* MODE 1: VALIDATE & CONVERT */}
      {mode === "validate" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-6">{renderSourceEditorCard(true)}</div>

          <div className="lg:col-span-6">
            <Card className="border-md-outline-variant/60 bg-md-surface-container-low">
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-md-primary" />
                  <CardTitle className="text-base text-md-on-surface">
                    {t("validationPanelTitle")}
                  </CardTitle>
                </div>
                <Button
                  type="button"
                  size="sm"
                  data-testid="run-validate-btn"
                  disabled={validating || !sourceText.trim()}
                  onClick={() => void runValidation(sourceText)}
                >
                  {validating ? (
                    <>
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      {t("validatingBtn")}
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />
                      {t("validateBtn")}
                    </>
                  )}
                </Button>
              </CardHeader>

              <CardContent className="space-y-4">
                {validationResult ? (
                  <>
                    {/* Pass / Fail Banner */}
                    <div
                      data-testid="validation-status-banner"
                      className={cn(
                        "rounded-xl border p-4",
                        validationResult.valid
                          ? "border-md-success/40 bg-md-success-container/70 text-md-on-success-container"
                          : "border-md-error/40 bg-md-error-container/70 text-md-on-error-container",
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 font-semibold">
                          {validationResult.valid ? (
                            <CheckCircle2 className="h-4 w-4 shrink-0" />
                          ) : (
                            <AlertCircle className="h-4 w-4 shrink-0" />
                          )}
                          <span>
                            {validationResult.valid
                              ? t("validationPassedTitle")
                              : interpolate(t("validationFailedTitle"), {
                                  count: validationResult.errors.length,
                                })}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant="outline"
                            data-testid="spec-version-badge"
                            className="border-current/30 bg-md-surface/70 font-mono text-xs text-md-on-surface"
                          >
                            {validationResult.specVersion}
                          </Badge>
                          {validationResult.summary.apiVersion && (
                            <Badge
                              variant="outline"
                              className="border-current/30 bg-md-surface/70 font-mono text-xs text-md-on-surface"
                            >
                              {interpolate(t("apiVersionBadge"), {
                                version: validationResult.summary.apiVersion,
                              })}
                            </Badge>
                          )}
                        </div>
                      </div>
                      <p className="mt-1.5 text-xs opacity-90">
                        {validationResult.valid
                          ? t("validationPassedDesc")
                          : t("validationFailedDesc")}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium">{validationResult.summary.title}</span>
                        {(validationResult.specFamily === "swagger-2.0" ||
                          validationResult.specFamily === "openapi-3.0") && (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => setMode("upgrade")}
                          >
                            {t("upgradeCtaBtn")}
                            <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>

                    {/* 6 Contract Stats Cards */}
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                      {[
                        {
                          key: "servers",
                          label: t("statServers"),
                          value: validationResult.summary.serversCount,
                        },
                        {
                          key: "tags",
                          label: t("statTags"),
                          value: validationResult.summary.tagsCount,
                        },
                        {
                          key: "paths",
                          label: t("statPaths"),
                          value: validationResult.summary.pathsCount,
                        },
                        {
                          key: "operations",
                          label: t("statOperations"),
                          value: validationResult.summary.operationsCount,
                        },
                        {
                          key: "schemas",
                          label: t("statSchemas"),
                          value: validationResult.summary.schemasCount,
                        },
                        {
                          key: "security",
                          label: t("statSecurity"),
                          value: validationResult.summary.securitySchemesCount,
                        },
                      ].map((stat) => (
                        <div
                          key={stat.key}
                          data-testid={`stat-card-${stat.key}`}
                          className="rounded-xl border border-md-outline-variant/50 bg-md-surface p-3"
                        >
                          <div className="text-xs text-md-on-surface-variant">{stat.label}</div>
                          <div className="mt-1 font-mono text-xl font-bold text-md-on-surface">
                            {stat.value}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* HTTP Method Breakdown */}
                    {Object.keys(validationResult.summary.methodCounts).length > 0 && (
                      <div className="space-y-2 rounded-xl border border-md-outline-variant/50 bg-md-surface p-3">
                        <div className="text-xs font-medium text-md-on-surface-variant">
                          {t("methodsBreakdownLabel")}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {(
                            Object.entries(validationResult.summary.methodCounts) as Array<
                              [OpenApiHttpMethod, number]
                            >
                          ).map(([method, count]) => (
                            <Badge
                              key={method}
                              variant="outline"
                              className={cn("font-mono text-xs", getMethodBadgeClass(method))}
                            >
                              {method} {count}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Validation Errors List */}
                    {validationResult.errors.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-xs font-semibold text-md-on-surface">
                          {interpolate(t("issuesListTitle"), {
                            count: validationResult.errors.length,
                          })}
                        </div>
                        <div className="max-h-[260px] space-y-2 overflow-y-auto pr-1">
                          {validationResult.errors.map((issue, idx) => (
                            <div
                              key={`${issue.path}-${idx}`}
                              className="rounded-xl border border-md-error/30 bg-md-surface p-3 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="rounded bg-md-error-container/70 px-1.5 py-0.5 font-mono text-md-on-error-container">
                                  {issue.path}
                                </span>
                                {issue.line !== undefined && (
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono text-md-on-surface-variant">
                                      {interpolate(t("issueLocationBadge"), {
                                        line: issue.line,
                                        column: issue.column ?? 1,
                                      })}
                                    </span>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      className="h-6 px-2 text-xs"
                                      onClick={() => handleLocateLine(issue.line, issue.column)}
                                    >
                                      {t("issueLocateBtn")}
                                    </Button>
                                  </div>
                                )}
                              </div>
                              <p className="mt-1.5 text-md-on-surface">{issue.message}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex min-h-[300px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-md-outline-variant/60 bg-md-surface p-6 text-center">
                    <ShieldCheck className="h-8 w-8 text-md-on-surface-variant/60" />
                    <p className="text-sm font-medium text-md-on-surface">{t("validateBtn")}</p>
                    <p className="max-w-sm text-xs text-md-on-surface-variant">
                      {t("validationPassedDesc")}
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* MODE 2: UPGRADE 3.1 & $REF DEREFERENCE */}
      {mode === "upgrade" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-6">{renderSourceEditorCard(true)}</div>

          <div className="lg:col-span-6">
            <Card className="border-md-outline-variant/60 bg-md-surface-container-low">
              <CardHeader className="space-y-3 pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <GitCompareArrows className="h-4 w-4 text-md-primary" />
                    <CardTitle className="text-base text-md-on-surface">
                      {t("upgradePanelTitle")}
                    </CardTitle>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-xs text-md-on-surface-variant">
                      {t("outputFormatLabel")}
                    </span>
                    <SegmentedControl
                      value={outputFormat}
                      onValueChange={handleOutputFormatChange}
                      aria-label={t("outputFormatLabel")}
                    >
                      <SegmentedControlItem value="yaml" data-testid="output-format-yaml">
                        {t("formatYaml")}
                      </SegmentedControlItem>
                      <SegmentedControlItem value="json" data-testid="output-format-json">
                        {t("formatJson")}
                      </SegmentedControlItem>
                    </SegmentedControl>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    data-testid="run-upgrade-btn"
                    disabled={!sourceText.trim()}
                    onClick={handleRunUpgrade}
                  >
                    <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                    {t("upgradeBtn")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    data-testid="run-deref-btn"
                    disabled={!sourceText.trim()}
                    onClick={handleRunDereference}
                  >
                    <Link2 className="mr-1.5 h-3.5 w-3.5" />
                    {t("dereferenceBtn")}
                  </Button>
                </div>
              </CardHeader>

              <CardContent className="space-y-4">
                {transformOutput ? (
                  <>
                    {/* Upgrade or Deref Summary Banner */}
                    {transformOutput.kind === "upgrade" ? (
                      <div
                        data-testid="upgrade-summary-card"
                        className="space-y-2.5 rounded-xl border border-md-primary/30 bg-md-primary-container/40 p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-md-on-surface">
                            {t("upgradeSummaryTitle")}
                          </span>
                          <Badge
                            variant="outline"
                            className="border-md-primary/40 bg-md-surface/70 font-mono text-xs text-md-on-surface"
                          >
                            {interpolate(t("versionTransition"), {
                              from: transformOutput.data.beforeVersion,
                              to: transformOutput.data.afterVersion,
                            })}
                          </Badge>
                        </div>
                        <ul className="space-y-1 text-xs text-md-on-surface-variant">
                          {transformOutput.data.changes.map((item) => (
                            <li key={item.key} className="flex items-start gap-1.5">
                              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-md-primary" />
                              <span>
                                {interpolate(t(`change_${item.key}`), {
                                  count: item.count ?? 0,
                                })}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <div
                        data-testid="deref-summary-card"
                        className="space-y-2 rounded-xl border border-md-outline-variant/60 bg-md-surface p-3.5"
                      >
                        <div className="text-xs font-semibold text-md-on-surface">
                          {t("derefSummaryTitle")}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Badge
                            variant="secondary"
                            className="bg-md-surface-container font-mono text-xs text-md-on-surface"
                          >
                            {interpolate(t("derefRefsFound"), {
                              count: transformOutput.data.refsFound,
                            })}
                          </Badge>
                          <Badge
                            variant="secondary"
                            className="bg-md-primary-container font-mono text-xs text-md-on-primary-container"
                          >
                            {interpolate(t("derefRefsResolved"), {
                              count: transformOutput.data.refsResolved,
                            })}
                          </Badge>
                          {transformOutput.data.circularRefsHandled > 0 && (
                            <Badge
                              variant="outline"
                              data-testid="circular-ref-badge"
                              className="border-md-warning/40 bg-md-warning-container font-mono text-xs text-md-on-warning-container"
                            >
                              {interpolate(t("derefCircularGuarded"), {
                                count: transformOutput.data.circularRefsHandled,
                              })}
                            </Badge>
                          )}
                        </div>
                        {transformOutput.data.errors.length > 0 && (
                          <div className="space-y-1 pt-1 text-xs text-md-error">
                            <p>
                              {interpolate(t("derefErrorsWarning"), {
                                count: transformOutput.data.errors.length,
                              })}
                            </p>
                            {transformOutput.data.errors.slice(0, 5).map((err, idx) => (
                              <p key={`${err.path}-${idx}`} className="font-mono">
                                {err.path} {err.message}
                              </p>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Output Action Toolbar */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-md-on-surface-variant">
                        {t("outputPreviewTitle")} ({formatByteSize(transformOutput.data.outputBytes)})
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            void handleCopyText(transformOutput.data.outputText, "transform-output")
                          }
                        >
                          {copiedId === "transform-output" ? (
                            <>
                              <Check className="mr-1.5 h-3.5 w-3.5" />
                              {t("copiedBtn")}
                            </>
                          ) : (
                            <>
                              <Copy className="mr-1.5 h-3.5 w-3.5" />
                              {t("copyBtn")}
                            </>
                          )}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          data-testid="download-transform-btn"
                          onClick={() => {
                            const ext = transformOutput.data.outputFormat === "json" ? "json" : "yaml"
                            const prefix =
                              transformOutput.kind === "upgrade"
                                ? "openapi-3.1"
                                : "openapi-dereferenced"
                            const mime =
                              ext === "json"
                                ? "application/json;charset=utf-8"
                                : "application/yaml;charset=utf-8"
                            triggerDownload(
                              transformOutput.data.outputText,
                              `${prefix}.${ext}`,
                              mime,
                            )
                          }}
                        >
                          <Download className="mr-1.5 h-3.5 w-3.5" />
                          {t("downloadBtn")}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleApplyTransformToSource}
                        >
                          {t("applyToSourceBtn")}
                        </Button>
                        <SendToMenu
                          value={transformOutput.data.outputText}
                          source={
                            transformOutput.kind === "upgrade"
                              ? t("sendSourceUpgraded")
                              : t("sendSourceDereferenced")
                          }
                          filename={
                            transformOutput.data.outputFormat === "json"
                              ? "openapi-transformed.json"
                              : "openapi-transformed.yaml"
                          }
                          compact
                        />
                      </div>
                    </div>

                    <Textarea
                      readOnly
                      aria-label={t("outputPreviewTitle")}
                      data-testid="transform-output-textarea"
                      value={transformOutput.data.outputText}
                      spellCheck={false}
                      className="min-h-[300px] resize-y bg-md-surface font-mono text-xs leading-relaxed text-md-on-surface border-md-outline-variant/60"
                    />
                  </>
                ) : (
                  <div className="flex min-h-[340px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-md-outline-variant/60 bg-md-surface p-6 text-center">
                    <GitCompareArrows className="h-8 w-8 text-md-on-surface-variant/60" />
                    <p className="text-sm font-medium text-md-on-surface">
                      {t("upgradeEmptyTitle")}
                    </p>
                    <p className="max-w-md text-xs text-md-on-surface-variant">
                      {t("upgradeEmptyDesc")}
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* MODE 3: ENDPOINTS EXPLORER & CURL HANDOFF */}
      {mode === "endpoints" && (
        <div className="space-y-4">
          {/* Filter & Server Bar */}
          <Card className="border-md-outline-variant/60 bg-md-surface-container-low">
            <CardContent className="space-y-3 pt-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-center">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-md-on-surface-variant" />
                  <Input
                    id={ENDPOINTS_SEARCH_ID}
                    data-primary-input=""
                    aria-label={t("endpointsSearchAriaLabel")}
                    value={endpointQuery}
                    onChange={(event) => setEndpointQuery(event.target.value)}
                    placeholder={t("endpointsSearchPlaceholder")}
                    className="bg-md-surface pl-9 text-sm text-md-on-surface border-md-outline-variant/60"
                  />
                </div>

                {endpointsCatalog && endpointsCatalog.servers.length > 0 && (
                  <div className="flex items-center gap-2">
                    <Label className="shrink-0 text-xs text-md-on-surface-variant">
                      {t("endpointsServerLabel")}
                    </Label>
                    <Select value={activeServer} onValueChange={setSelectedServer}>
                      <SelectTrigger className="w-[260px] bg-md-surface font-mono text-xs border-md-outline-variant/60">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {endpointsCatalog.servers.map((srv) => (
                          <SelectItem key={srv} value={srv} className="font-mono text-xs">
                            {srv}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowSourceInEndpoints((prev) => !prev)}
                >
                  <FileCode2 className="mr-1.5 h-3.5 w-3.5" />
                  {showSourceInEndpoints
                    ? t("endpointsToggleSourceHide")
                    : t("endpointsToggleSourceShow")}
                </Button>
              </div>

              {/* Tag Filter Pills */}
              {endpointsCatalog && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={selectedTag === "__ALL__" ? "default" : "outline"}
                      className="h-7 px-2.5 text-xs"
                      onClick={() => setSelectedTag("__ALL__")}
                    >
                      {t("endpointsAllTags")}
                    </Button>
                    {endpointsCatalog.tags.map((tag) => (
                      <Button
                        key={tag}
                        type="button"
                        size="sm"
                        variant={selectedTag === tag ? "default" : "outline"}
                        className="h-7 px-2.5 text-xs"
                        onClick={() => setSelectedTag(tag)}
                      >
                        {tag}
                      </Button>
                    ))}
                    {endpointsCatalog.endpoints.some((ep) => ep.tags.length === 0) && (
                      <Button
                        type="button"
                        size="sm"
                        variant={selectedTag === "__UNTAGGED__" ? "default" : "outline"}
                        className="h-7 px-2.5 text-xs"
                        onClick={() => setSelectedTag("__UNTAGGED__")}
                      >
                        {t("endpointsUntagged")}
                      </Button>
                    )}
                  </div>

                  <Badge
                    variant="secondary"
                    className="bg-md-surface-container font-mono text-xs text-md-on-surface-variant"
                  >
                    {interpolate(t("endpointsCountBadge"), {
                      shown: filteredEndpoints.length,
                      total: endpointsCatalog.totalCount,
                    })}
                  </Badge>
                </div>
              )}

              {endpointsCatalog?.truncated && (
                <p className="text-xs text-md-on-surface-variant">
                  {interpolate(t("endpointsTruncatedNotice"), {
                    shown: endpointsCatalog.endpoints.length,
                  })}
                </p>
              )}
            </CardContent>
          </Card>

          {showSourceInEndpoints && renderSourceEditorCard(false)}

          {/* Split Endpoint List + Inspector */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Left Endpoint Directory */}
            <div className="lg:col-span-5">
              <Card className="border-md-outline-variant/60 bg-md-surface-container-low">
                <CardContent className="p-3">
                  {filteredEndpoints.length > 0 ? (
                    <div className="max-h-[640px] space-y-1.5 overflow-y-auto pr-1">
                      {filteredEndpoints.map((ep) => {
                        const isSelected = activeEndpoint?.id === ep.id
                        return (
                          <button
                            key={ep.id}
                            type="button"
                            data-testid={`endpoint-row-${ep.method}-${ep.path}`}
                            onClick={() => {
                              setSelectedEndpointId(ep.id)
                              setSelectedResponseStatus(ep.responses[0]?.status ?? "")
                            }}
                            className={cn(
                              "flex w-full flex-col gap-1 rounded-xl border p-3 text-left transition-colors",
                              isSelected
                                ? "border-md-primary bg-md-primary-container/40"
                                : "border-md-outline-variant/40 bg-md-surface hover:bg-md-hover",
                            )}
                          >
                            <div className="flex items-center gap-2">
                              <Badge
                                variant="outline"
                                className={cn(
                                  "w-16 justify-center font-mono text-[11px] font-semibold",
                                  getMethodBadgeClass(ep.method),
                                )}
                              >
                                {ep.method}
                              </Badge>
                              <span className="truncate font-mono text-xs font-medium text-md-on-surface">
                                {ep.path}
                              </span>
                              {ep.deprecated && (
                                <Badge
                                  variant="outline"
                                  className="ml-auto border-md-warning/40 bg-md-warning-container text-[10px] text-md-on-warning-container"
                                >
                                  {t("endpointDeprecatedBadge")}
                                </Badge>
                              )}
                            </div>
                            {ep.summary && (
                              <p className="truncate text-xs text-md-on-surface-variant">
                                {ep.summary}
                              </p>
                            )}
                          </button>
                        )
                      })}
                    </div>
                  ) : (
                    <div className="flex min-h-[260px] flex-col items-center justify-center gap-2 p-6 text-center">
                      <Globe className="h-7 w-7 text-md-on-surface-variant/60" />
                      <p className="text-sm font-medium text-md-on-surface">
                        {t("endpointsListEmptyTitle")}
                      </p>
                      <p className="text-xs text-md-on-surface-variant">
                        {t("endpointsListEmptyDesc")}
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Right Endpoint Detail & cURL Workbench */}
            <div className="lg:col-span-7">
              {activeEndpoint ? (
                <div className="space-y-4">
                  {/* Endpoint Header Card */}
                  <Card className="border-md-outline-variant/60 bg-md-surface-container-low">
                    <CardContent className="space-y-3 pt-5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant="outline"
                          className={cn(
                            "font-mono text-xs font-bold",
                            getMethodBadgeClass(activeEndpoint.method),
                          )}
                        >
                          {activeEndpoint.method}
                        </Badge>
                        <code className="break-all font-mono text-sm font-semibold text-md-on-surface">
                          {activeEndpoint.path}
                        </code>
                        {activeEndpoint.deprecated && (
                          <Badge
                            variant="outline"
                            className="border-md-warning/40 bg-md-warning-container text-xs text-md-on-warning-container"
                          >
                            {t("endpointDeprecatedBadge")}
                          </Badge>
                        )}
                      </div>

                      {activeEndpoint.summary && (
                        <p className="text-sm font-medium text-md-on-surface">
                          {activeEndpoint.summary}
                        </p>
                      )}
                      {activeEndpoint.description && (
                        <p className="text-xs text-md-on-surface-variant">
                          {activeEndpoint.description}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                        {activeEndpoint.operationId && (
                          <Badge
                            variant="secondary"
                            className="bg-md-surface-container font-mono text-md-on-surface-variant"
                          >
                            {t("endpointOperationIdLabel")} {activeEndpoint.operationId}
                          </Badge>
                        )}
                        {activeEndpoint.securitySchemes.length > 0 && (
                          <Badge
                            variant="secondary"
                            className="bg-md-tertiary-container text-md-on-tertiary-container"
                          >
                            {t("endpointSecurityLabel")} {activeEndpoint.securitySchemes.join(", ")}
                          </Badge>
                        )}
                        {activeEndpoint.tags.map((tag) => (
                          <Badge
                            key={tag}
                            variant="outline"
                            className="border-md-outline-variant/60 text-md-on-surface-variant"
                          >
                            {tag}
                          </Badge>
                        ))}
                      </div>
                    </CardContent>
                  </Card>

                  {/* cURL Command & Integration Handoffs */}
                  <Card className="border-md-outline-variant/60 bg-md-surface-container-low">
                    <CardHeader className="flex flex-col gap-2 pb-2 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-center gap-2">
                        <Terminal className="h-4 w-4 text-md-primary" />
                        <CardTitle className="text-sm font-semibold text-md-on-surface">
                          {t("endpointCurlTitle")}
                        </CardTitle>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void handleCopyText(activeEndpointCurl, "endpoint-curl")}
                        >
                          {copiedId === "endpoint-curl" ? (
                            <>
                              <Check className="mr-1.5 h-3.5 w-3.5" />
                              {t("copiedBtn")}
                            </>
                          ) : (
                            <>
                              <Copy className="mr-1.5 h-3.5 w-3.5" />
                              {t("copyBtn")}
                            </>
                          )}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          data-testid="open-curl-converter-btn"
                          onClick={() =>
                            openInTool("curl-converter", activeEndpointCurl, t("sendSourceCurl"))
                          }
                        >
                          <Code2 className="mr-1.5 h-3.5 w-3.5" />
                          {t("openInCurlConverterBtn")}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          data-testid="open-http-tester-btn"
                          onClick={() =>
                            openInTool("http-tester", activeEndpointCurl, t("sendSourceCurl"))
                          }
                        >
                          <Send className="mr-1.5 h-3.5 w-3.5" />
                          {t("openInHttpTesterBtn")}
                        </Button>
                        <SendToMenu
                          value={activeEndpointCurl}
                          source={t("sendSourceCurl")}
                          filename="request.sh"
                          compact
                        />
                      </div>
                    </CardHeader>
                    <CardContent>
                      <pre
                        data-testid="endpoint-curl-preview"
                        className="overflow-x-auto rounded-xl border border-md-outline-variant/50 bg-md-surface p-3 font-mono text-xs leading-relaxed text-md-on-surface"
                      >
                        {activeEndpointCurl}
                      </pre>
                    </CardContent>
                  </Card>

                  {/* Parameters Table */}
                  <Card className="border-md-outline-variant/60 bg-md-surface-container-low">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-semibold text-md-on-surface">
                        {interpolate(t("endpointParamsTitle"), {
                          count: activeEndpoint.parameters.length,
                        })}
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      {activeEndpoint.parameters.length > 0 ? (
                        <div className="overflow-x-auto rounded-xl border border-md-outline-variant/50 bg-md-surface">
                          <table className="w-full text-left text-xs">
                            <thead className="border-b border-md-outline-variant/50 bg-md-surface-container text-md-on-surface-variant">
                              <tr>
                                <th className="px-3 py-2 font-medium">{t("paramColName")}</th>
                                <th className="px-3 py-2 font-medium">{t("paramColIn")}</th>
                                <th className="px-3 py-2 font-medium">{t("paramColType")}</th>
                                <th className="px-3 py-2 font-medium">{t("paramColRequired")}</th>
                                <th className="px-3 py-2 font-medium">{t("paramColExample")}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-md-outline-variant/40">
                              {activeEndpoint.parameters.map((param) => (
                                <tr key={`${param.in}-${param.name}`}>
                                  <td className="px-3 py-2 font-mono font-medium text-md-on-surface">
                                    {param.name}
                                  </td>
                                  <td className="px-3 py-2 font-mono text-md-on-surface-variant">
                                    {param.in}
                                  </td>
                                  <td className="px-3 py-2 font-mono text-md-on-surface-variant">
                                    {param.type}
                                  </td>
                                  <td className="px-3 py-2">
                                    <Badge
                                      variant="outline"
                                      className={cn(
                                        "text-[10px]",
                                        param.required
                                          ? "border-md-error/40 bg-md-error-container/70 text-md-on-error-container"
                                          : "border-md-outline-variant/60 text-md-on-surface-variant",
                                      )}
                                    >
                                      {param.required
                                        ? t("paramRequiredYes")
                                        : t("paramRequiredNo")}
                                    </Badge>
                                  </td>
                                  <td className="px-3 py-2 text-md-on-surface-variant">
                                    {param.example && (
                                      <code className="mr-1.5 rounded bg-md-surface-container px-1 py-0.5 font-mono text-[11px] text-md-on-surface">
                                        {param.example}
                                      </code>
                                    )}
                                    <span>{param.description}</span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <p className="text-xs text-md-on-surface-variant">
                          {t("endpointNoParams")}
                        </p>
                      )}
                    </CardContent>
                  </Card>

                  {/* Request Body Example JSON */}
                  {activeEndpoint.requestBody && (
                    <Card className="border-md-outline-variant/60 bg-md-surface-container-low">
                      <CardHeader className="flex flex-col gap-2 pb-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex flex-wrap items-center gap-2">
                          <Braces className="h-4 w-4 text-md-primary" />
                          <CardTitle className="text-sm font-semibold text-md-on-surface">
                            {t("endpointRequestBodyTitle")}
                          </CardTitle>
                          <Badge
                            variant="secondary"
                            className="bg-md-surface-container font-mono text-xs text-md-on-surface-variant"
                          >
                            {activeEndpoint.requestBody.contentType}
                          </Badge>
                        </div>
                        {activeEndpoint.requestBody.exampleJson && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                void handleCopyText(
                                  activeEndpoint.requestBody?.exampleJson ?? "",
                                  "request-body",
                                )
                              }
                            >
                              {copiedId === "request-body" ? (
                                <>
                                  <Check className="mr-1.5 h-3.5 w-3.5" />
                                  {t("copiedBtn")}
                                </>
                              ) : (
                                <>
                                  <Copy className="mr-1.5 h-3.5 w-3.5" />
                                  {t("copyBtn")}
                                </>
                              )}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              data-testid="open-json-to-types-req-btn"
                              onClick={() =>
                                openInTool(
                                  "json-to-types",
                                  activeEndpoint.requestBody?.exampleJson ?? "",
                                  t("sendSourceRequestBody"),
                                )
                              }
                            >
                              <ArrowUpRight className="mr-1.5 h-3.5 w-3.5" />
                              {t("openInJsonToTypesBtn")}
                            </Button>
                            <SendToMenu
                              value={activeEndpoint.requestBody.exampleJson}
                              source={t("sendSourceRequestBody")}
                              filename="request-body.json"
                              compact
                            />
                          </div>
                        )}
                      </CardHeader>
                      <CardContent className="space-y-2">
                        {activeEndpoint.requestBody.description && (
                          <p className="text-xs text-md-on-surface-variant">
                            {activeEndpoint.requestBody.description}
                          </p>
                        )}
                        {activeEndpoint.requestBody.exampleJson && (
                          <pre className="overflow-x-auto rounded-xl border border-md-outline-variant/50 bg-md-surface p-3 font-mono text-xs leading-relaxed text-md-on-surface">
                            {activeEndpoint.requestBody.exampleJson}
                          </pre>
                        )}
                      </CardContent>
                    </Card>
                  )}

                  {/* Responses */}
                  <Card className="border-md-outline-variant/60 bg-md-surface-container-low">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-semibold text-md-on-surface">
                        {interpolate(t("endpointResponsesTitle"), {
                          count: activeEndpoint.responses.length,
                        })}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {activeEndpoint.responses.length > 0 ? (
                        <>
                          <div className="flex flex-wrap gap-1.5">
                            {activeEndpoint.responses.map((resp) => (
                              <Button
                                key={resp.status}
                                type="button"
                                size="sm"
                                variant={
                                  activeResponse?.status === resp.status ? "default" : "outline"
                                }
                                className="h-7 px-2.5 font-mono text-xs"
                                onClick={() => setSelectedResponseStatus(resp.status)}
                              >
                                {resp.status}
                              </Button>
                            ))}
                          </div>

                          {activeResponse && (
                            <div className="space-y-2.5 rounded-xl border border-md-outline-variant/50 bg-md-surface p-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      "font-mono text-xs",
                                      getStatusBadgeClass(activeResponse.status),
                                    )}
                                  >
                                    {activeResponse.status}
                                  </Badge>
                                  <span className="text-xs text-md-on-surface">
                                    {activeResponse.description}
                                  </span>
                                  {activeResponse.contentType && (
                                    <Badge
                                      variant="secondary"
                                      className="bg-md-surface-container font-mono text-[11px] text-md-on-surface-variant"
                                    >
                                      {activeResponse.contentType}
                                    </Badge>
                                  )}
                                </div>

                                {activeResponse.exampleJson && (
                                  <div className="flex items-center gap-1.5">
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="secondary"
                                      onClick={() =>
                                        openInTool(
                                          "json-to-types",
                                          activeResponse.exampleJson,
                                          t("sendSourceResponseBody"),
                                        )
                                      }
                                    >
                                      <ArrowUpRight className="mr-1.5 h-3.5 w-3.5" />
                                      {t("openInJsonToTypesBtn")}
                                    </Button>
                                    <SendToMenu
                                      value={activeResponse.exampleJson}
                                      source={t("sendSourceResponseBody")}
                                      filename={`response-${activeResponse.status}.json`}
                                      compact
                                    />
                                  </div>
                                )}
                              </div>

                              {activeResponse.exampleJson && (
                                <pre className="overflow-x-auto rounded-lg border border-md-outline-variant/40 bg-md-surface-container-low p-3 font-mono text-xs leading-relaxed text-md-on-surface">
                                  {activeResponse.exampleJson}
                                </pre>
                              )}
                            </div>
                          )}
                        </>
                      ) : (
                        <p className="text-xs text-md-on-surface-variant">
                          {t("endpointNoResponses")}
                        </p>
                      )}
                    </CardContent>
                  </Card>
                </div>
              ) : (
                <Card className="border-md-outline-variant/60 bg-md-surface-container-low">
                  <CardContent className="flex min-h-[260px] flex-col items-center justify-center gap-2 p-6 text-center">
                    <Globe className="h-8 w-8 text-md-on-surface-variant/60" />
                    <p className="text-sm font-medium text-md-on-surface">
                      {t("endpointDetailEmptyTitle")}
                    </p>
                    <p className="max-w-sm text-xs text-md-on-surface-variant">
                      {t("endpointDetailEmptyDesc")}
                    </p>
                  </CardContent>
                </Card>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
