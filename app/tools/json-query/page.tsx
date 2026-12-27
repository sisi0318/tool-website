"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertCircle,
  ArrowLeftRight,
  Braces,
  Check,
  Clipboard,
  Copy,
  Download,
  FileCode2,
  Loader2,
  Minimize2,
  Play,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Upload,
  Wand2,
} from "lucide-react"

import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import { executeJsonQuery } from "@/lib/json-query-client"
import {
  DEFAULT_JQ_FLAGS,
  DEFAULT_JSONPATH_OPTIONS,
  formatByteSize,
  formatJsonInputText,
  getDefaultExpressionFor,
  getRecipesFor,
  JSON_QUERY_LIMITS,
  JSON_QUERY_SAMPLES,
  JsonQueryError,
  parseJsonOrNdjsonInput,
  resolveJsonQueryFeature,
  utf8ByteLength,
  validateIncomingBlob,
  validateJsonQueryFile,
  validateJsonQueryInputText,
  type JqExecutionFlags,
  type JsonPathExecutionOptions,
  type JsonQueryEngine,
  type JsonQueryErrorCode,
  type JsonQueryOutputView,
  type JsonQueryRecipe,
  type JsonQueryResult,
  type JsonQuerySampleId,
} from "@/lib/json-query-tools"
import { readTextFile, TextFileError } from "@/lib/text-file"
import { transferText } from "@/lib/tool-transfer"
import { zhJsonQuery } from "@/lib/translations/zh-namespaces/jsonQuery"
import { cn } from "@/lib/utils"

const INPUT_EDITOR_ID = "json-query-input-editor"
const EXPRESSION_EDITOR_ID = "json-query-expression-editor"
const ACCEPTED_FILE_TYPES =
  ".json,.ndjson,.jsonl,.txt,application/json,application/x-ndjson,text/plain"

const SAMPLE_BUTTONS: ReadonlyArray<{ id: JsonQuerySampleId; labelKey: string }> = [
  { id: "k8s-pods", labelKey: "sampleK8sPods" },
  { id: "cloud-billing", labelKey: "sampleCloudBilling" },
  { id: "github-events", labelKey: "sampleGithubEvents" },
]

interface ErrorBannerState {
  code: JsonQueryErrorCode
  detail?: string
  line?: number
  column?: number
}

function interpolate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) =>
    key in vars ? String(vars[key]) : `{${key}}`,
  )
}

function formatPointerPreviewValue(value: unknown): string {
  if (typeof value === "string") return value.length > 120 ? `${value.slice(0, 120)}…` : value
  const serialized = JSON.stringify(value) ?? String(value)
  return serialized.length > 140 ? `${serialized.slice(0, 140)}…` : serialized
}

export default function JsonQueryPage() {
  const t = useTranslations("jsonQuery", zhJsonQuery)
  const runtimeParams = useToolRuntimeParams()
  const { toast } = useToast()

  const [engine, setEngine] = useState<JsonQueryEngine>("jq")
  const [activeSampleId, setActiveSampleId] = useState<JsonQuerySampleId>("k8s-pods")
  const [inputText, setInputText] = useState<string>(JSON_QUERY_SAMPLES["k8s-pods"].content)
  const [expressionsByEngine, setExpressionsByEngine] = useState<
    Record<JsonQueryEngine, string>
  >({
    jq: getDefaultExpressionFor("jq", "k8s-pods"),
    jsonata: getDefaultExpressionFor("jsonata", "k8s-pods"),
    jsonpath: getDefaultExpressionFor("jsonpath", "k8s-pods"),
  })

  const [jqFlags, setJqFlags] = useState<JqExecutionFlags>(DEFAULT_JQ_FLAGS)
  const [jsonPathOptions, setJsonPathOptions] =
    useState<JsonPathExecutionOptions>(DEFAULT_JSONPATH_OPTIONS)

  const [outputView, setOutputView] = useState<JsonQueryOutputView>("formatted")
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<JsonQueryResult | null>(null)
  const [errorState, setErrorState] = useState<ErrorBannerState | null>(null)
  const [cancelledNotice, setCancelledNotice] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [copied, setCopied] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const taskSeqRef = useRef(0)
  const ioSeqRef = useRef(0)
  const abortControllerRef = useRef<AbortController | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const downloadTimersRef = useRef<Map<ReturnType<typeof setTimeout>, string>>(new Map())

  const expression = expressionsByEngine[engine]

  // Unmount cleanup: terminate active worker, cancel timers & synchronously revoke pending Object URLs
  useEffect(() => {
    const timers = downloadTimersRef.current
    return () => {
      taskSeqRef.current += 1
      ioSeqRef.current += 1
      abortControllerRef.current?.abort()
      abortControllerRef.current = null
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      for (const [timer, url] of timers.entries()) {
        clearTimeout(timer)
        URL.revokeObjectURL(url)
      }
      timers.clear()
    }
  }, [])

  const supersedeActiveTask = useCallback(() => {
    taskSeqRef.current += 1
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
    setRunning(false)
    return taskSeqRef.current
  }, [])

  const invalidateResults = useCallback(() => {
    supersedeActiveTask()
    setResult(null)
    setErrorState(null)
    setCancelledNotice(false)
  }, [supersedeActiveTask])

  // Deep link ?feature=jq | jsonata | jsonpath via useToolRuntimeParams()
  const featureParam = runtimeParams?.feature
  useEffect(() => {
    const resolved = resolveJsonQueryFeature(featureParam)
    if (!resolved) return
    setEngine((prev) => {
      if (prev === resolved) return prev
      supersedeActiveTask()
      setResult(null)
      setErrorState(null)
      setCancelledNotice(false)
      setOutputView("formatted")
      return resolved
    })
  }, [featureParam, supersedeActiveTask])

  const inputStats = useMemo(() => {
    if (!inputText.trim()) {
      return { label: t("inputStatsEmpty"), valid: true }
    }
    const size = formatByteSize(utf8ByteLength(inputText))
    try {
      const parsed = parseJsonOrNdjsonInput(inputText)
      if (parsed.isNdjson) {
        return {
          label: interpolate(t("inputStatsNdjson"), { count: parsed.itemCount, size }),
          valid: true,
        }
      }
      return {
        label: interpolate(t("inputStatsJson"), { size }),
        valid: true,
      }
    } catch {
      return {
        label: interpolate(t("inputStatsJson"), { size }),
        valid: false,
      }
    }
  }, [inputText, t])

  const recipes = useMemo(
    () => getRecipesFor(engine, activeSampleId),
    [engine, activeSampleId],
  )

  const runQuery = useCallback(
    async (overrides?: {
      engine?: JsonQueryEngine
      input?: string
      expression?: string
      jqFlags?: JqExecutionFlags
      jsonPathOptions?: JsonPathExecutionOptions
    }) => {
      const targetEngine = overrides?.engine ?? engine
      const targetInput = overrides?.input ?? inputText
      const targetExpression = overrides?.expression ?? expressionsByEngine[targetEngine]
      const targetJqFlags = overrides?.jqFlags ?? jqFlags
      const targetJpOptions = overrides?.jsonPathOptions ?? jsonPathOptions

      const seq = ++taskSeqRef.current
      abortControllerRef.current?.abort()
      const controller = new AbortController()
      abortControllerRef.current = controller

      setRunning(true)
      setErrorState(null)
      setCancelledNotice(false)

      try {
        const nextResult = await executeJsonQuery(
          {
            engine: targetEngine,
            input: targetInput,
            expression: targetExpression,
            jqFlags: targetJqFlags,
            jsonPathOptions: targetJpOptions,
          },
          {
            signal: controller.signal,
            timeoutMs: JSON_QUERY_LIMITS.timeoutMs,
          },
        )

        if (seq !== taskSeqRef.current) return

        setResult(nextResult)
        if (nextResult.engine === "jq" && nextResult.isRawOutput) {
          setOutputView("raw")
        } else if (
          nextResult.engine === "jsonpath" &&
          targetJpOptions.includePointers &&
          (nextResult.pointers?.length ?? 0) > 0
        ) {
          setOutputView("pointers")
        } else if (outputView === "pointers" && nextResult.engine !== "jsonpath") {
          setOutputView("formatted")
        }
      } catch (cause) {
        if (seq !== taskSeqRef.current) return
        if (cause instanceof JsonQueryError) {
          if (cause.code === "cancelled") {
            return
          }
          setResult(null)
          setErrorState({
            code: cause.code,
            detail: cause.detail || undefined,
            line: cause.line,
            column: cause.column,
          })
          return
        }
        setResult(null)
        setErrorState({
          code: "executionError",
          detail: cause instanceof Error ? cause.message : String(cause),
        })
      } finally {
        if (seq === taskSeqRef.current) {
          abortControllerRef.current = null
          setRunning(false)
        }
      }
    },
    [engine, expressionsByEngine, inputText, jqFlags, jsonPathOptions, outputView],
  )

  const handleCancelQuery = useCallback(() => {
    taskSeqRef.current += 1
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
    setRunning(false)
    setCancelledNotice(true)
  }, [])

  const handleEngineChange = useCallback(
    (next: string) => {
      if (next !== "jq" && next !== "jsonata" && next !== "jsonpath") return
      if (next === engine) return
      invalidateResults()
      setEngine(next)
      if (next !== "jsonpath") {
        setOutputView("formatted")
      }
    },
    [engine, invalidateResults],
  )

  const handleExpressionChange = useCallback(
    (nextValue: string) => {
      setExpressionsByEngine((prev) => ({
        ...prev,
        [engine]: nextValue,
      }))
      setErrorState(null)
      setCancelledNotice(false)
    },
    [engine],
  )

  const handleInputChange = useCallback(
    (nextText: string) => {
      ioSeqRef.current += 1
      invalidateResults()
      setInputText(nextText)
    },
    [invalidateResults],
  )

  const handleSelectSample = useCallback(
    (sampleId: JsonQuerySampleId) => {
      const sample = JSON_QUERY_SAMPLES[sampleId]
      ioSeqRef.current += 1
      invalidateResults()
      setActiveSampleId(sampleId)
      setInputText(sample.content)
      setExpressionsByEngine({
        jq: getDefaultExpressionFor("jq", sampleId),
        jsonata: getDefaultExpressionFor("jsonata", sampleId),
        jsonpath: getDefaultExpressionFor("jsonpath", sampleId),
      })
      setJqFlags(DEFAULT_JQ_FLAGS)
      setJsonPathOptions(DEFAULT_JSONPATH_OPTIONS)
      const labelKey =
        sampleId === "k8s-pods"
          ? "sampleK8sPods"
          : sampleId === "cloud-billing"
            ? "sampleCloudBilling"
            : "sampleGithubEvents"
      toast({
        title: interpolate(t("toastLoadedSample"), { name: t(labelKey) }),
      })
    },
    [invalidateResults, t, toast],
  )

  const handleSelectRecipe = useCallback(
    (recipe: JsonQueryRecipe) => {
      const nextJqFlags: JqExecutionFlags = {
        ...DEFAULT_JQ_FLAGS,
        ...(recipe.jqFlags ?? {}),
      }
      const nextJpOptions: JsonPathExecutionOptions = {
        ...DEFAULT_JSONPATH_OPTIONS,
        ...(recipe.jsonPathOptions ?? {}),
      }
      setExpressionsByEngine((prev) => ({
        ...prev,
        [recipe.engine]: recipe.expression,
      }))
      if (recipe.engine === "jq") {
        setJqFlags(nextJqFlags)
      } else if (recipe.engine === "jsonpath") {
        setJsonPathOptions(nextJpOptions)
      }
      void runQuery({
        engine: recipe.engine,
        expression: recipe.expression,
        jqFlags: nextJqFlags,
        jsonPathOptions: nextJpOptions,
      })
    },
    [runQuery],
  )

  const handleFormatOrMinify = useCallback(
    (mode: "pretty" | "compact") => {
      try {
        const formatted = formatJsonInputText(inputText, mode)
        invalidateResults()
        setInputText(formatted)
        toast({
          title: mode === "pretty" ? t("toastFormatSuccess") : t("toastMinifySuccess"),
        })
      } catch (cause) {
        if (cause instanceof JsonQueryError) {
          setErrorState({
            code: cause.code,
            detail: cause.detail || undefined,
            line: cause.line,
            column: cause.column,
          })
          return
        }
        setErrorState({
          code: "invalidJson",
          detail: cause instanceof Error ? cause.message : String(cause),
        })
      }
    },
    [inputText, invalidateResults, t, toast],
  )

  const importLocalFile = useCallback(
    async (file: File) => {
      try {
        validateJsonQueryFile(file)
      } catch (cause) {
        if (cause instanceof JsonQueryError) {
          setErrorState({ code: cause.code, detail: cause.detail || undefined })
        } else {
          setErrorState({ code: "invalidFileType" })
        }
        return
      }

      const ioSeq = ++ioSeqRef.current
      try {
        const text = await readTextFile(file, JSON_QUERY_LIMITS.maxInputBytes)
        if (ioSeq !== ioSeqRef.current) return
        validateJsonQueryInputText(text)
        invalidateResults()
        setInputText(text)
      } catch (cause) {
        if (ioSeq !== ioSeqRef.current) return
        if (cause instanceof TextFileError) {
          setErrorState({
            code: cause.code === "tooLarge" ? "inputTooLarge" : "notTextFile",
          })
          return
        }
        if (cause instanceof JsonQueryError) {
          setErrorState({ code: cause.code, detail: cause.detail || undefined })
          return
        }
        setErrorState({
          code: "notTextFile",
          detail: cause instanceof Error ? cause.message : String(cause),
        })
      }
    },
    [invalidateResults],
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

  const handlePasteInput = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText()
      validateJsonQueryInputText(text)
      ioSeqRef.current += 1
      invalidateResults()
      setInputText(text)
    } catch (cause) {
      if (cause instanceof JsonQueryError) {
        setErrorState({ code: cause.code, detail: cause.detail || undefined })
      }
    }
  }, [invalidateResults])

  // Receive cross-tool transfer data safely: validate BEFORE replacing old input/result
  useIncomingInput((transfer) => {
    const incomingValue = transfer.value
    if (typeof Blob !== "undefined" && incomingValue instanceof Blob) {
      try {
        validateIncomingBlob(incomingValue)
      } catch (cause) {
        if (cause instanceof JsonQueryError) {
          setErrorState({ code: cause.code, detail: cause.detail || undefined })
        } else {
          setErrorState({ code: "invalidFileType" })
        }
        return
      }

      const ioSeq = ++ioSeqRef.current
      void readTextFile(incomingValue, JSON_QUERY_LIMITS.maxInputBytes)
        .then((text) => {
          if (ioSeq !== ioSeqRef.current) return
          validateJsonQueryInputText(text)
          invalidateResults()
          setInputText(text)
          toast({ title: t("toastIncomingLoaded") })
        })
        .catch((cause) => {
          if (ioSeq !== ioSeqRef.current) return
          if (cause instanceof TextFileError) {
            setErrorState({
              code: cause.code === "tooLarge" ? "inputTooLarge" : "notTextFile",
            })
          } else if (cause instanceof JsonQueryError) {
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
      validateJsonQueryInputText(text)
    } catch (cause) {
      if (cause instanceof JsonQueryError) {
        setErrorState({ code: cause.code, detail: cause.detail || undefined })
      }
      return
    }

    ioSeqRef.current += 1
    invalidateResults()
    setInputText(text)
    toast({ title: t("toastIncomingLoaded") })
  })

  const triggerDownloadText = useCallback(
    (content: string, filename: string, mime: string) => {
      const blob = new Blob([content], { type: mime })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement("a")
      anchor.href = url
      anchor.download = filename
      anchor.style.display = "none"
      document.body.appendChild(anchor)
      try {
        anchor.click()
      } finally {
        anchor.remove()
      }
      const timer = setTimeout(() => {
        URL.revokeObjectURL(url)
        downloadTimersRef.current.delete(timer)
      }, 1000)
      downloadTimersRef.current.set(timer, url)
      toast({
        title: interpolate(t("toastDownloaded"), { filename }),
      })
    },
    [t, toast],
  )

  const activeResultText = useMemo(() => {
    if (!result) return ""
    if (outputView === "raw") return result.rawText
    return result.formattedText
  }, [outputView, result])

  const handleCopyResult = useCallback(async () => {
    if (!activeResultText) return
    const ok = await copyTextToClipboard(activeResultText)
    if (!ok) return
    setCopied(true)
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopied(false), 1800)
    toast({ title: t("toastCopied") })
  }, [activeResultText, t, toast])

  const handleUseResultAsInput = useCallback(() => {
    if (!result || !result.formattedText.trim()) return
    ioSeqRef.current += 1
    invalidateResults()
    setInputText(result.formattedText)
    toast({ title: t("toastAppliedResult") })
  }, [invalidateResults, result, t, toast])

  const resultSendSource =
    engine === "jq"
      ? t("sendSourceResultJq")
      : engine === "jsonata"
        ? t("sendSourceResultJsonata")
        : t("sendSourceResultJsonpath")

  const expressionPlaceholder =
    engine === "jq"
      ? t("expressionPlaceholderJq")
      : engine === "jsonata"
        ? t("expressionPlaceholderJsonata")
        : t("expressionPlaceholderJsonpath")

  const hasPointers = Boolean(result && result.engine === "jsonpath" && result.pointers)
  const visiblePointers = useMemo(() => {
    if (!result?.pointers) return []
    return result.pointers.slice(0, JSON_QUERY_LIMITS.maxPointerListRender)
  }, [result])

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 pb-8">
      {/* Header */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
              <Terminal className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-[var(--md-sys-color-on-surface)]">
                {t("title")}
              </h1>
              <p className="text-sm text-[var(--md-sys-color-on-surface-variant)]">
                {t("description")}
              </p>
            </div>
          </div>
          <Badge
            variant="secondary"
            className="gap-1.5 border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)]"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--md-sys-color-primary)]" />
            {t("localPrivacyBadge")}
          </Badge>
        </div>
      </div>

      {/* Engine Switcher & Expression Bar */}
      <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
        <CardContent className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedControl
              value={engine}
              onValueChange={handleEngineChange}
              aria-label={t("engineLabel")}
            >
              <SegmentedControlItem value="jq" data-testid="engine-tab-jq">
                {t("engineJq")}
              </SegmentedControlItem>
              <SegmentedControlItem value="jsonata" data-testid="engine-tab-jsonata">
                {t("engineJsonata")}
              </SegmentedControlItem>
              <SegmentedControlItem value="jsonpath" data-testid="engine-tab-jsonpath">
                {t("engineJsonpath")}
              </SegmentedControlItem>
            </SegmentedControl>

            {/* Engine-specific options */}
            <div className="flex flex-wrap items-center gap-3">
              {engine === "jq" && (
                <>
                  <div className="flex items-center gap-1.5">
                    <Switch
                      id="jq-flag-raw"
                      checked={jqFlags.rawOutput}
                      onCheckedChange={(checked) => {
                        invalidateResults()
                        setJqFlags((prev) => ({ ...prev, rawOutput: checked }))
                      }}
                    />
                    <Label
                      htmlFor="jq-flag-raw"
                      className="cursor-pointer font-mono text-xs text-[var(--md-sys-color-on-surface)]"
                    >
                      {t("jqFlagRaw")}
                    </Label>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Switch
                      id="jq-flag-compact"
                      checked={jqFlags.compactOutput}
                      onCheckedChange={(checked) => {
                        invalidateResults()
                        setJqFlags((prev) => ({ ...prev, compactOutput: checked }))
                      }}
                    />
                    <Label
                      htmlFor="jq-flag-compact"
                      className="cursor-pointer font-mono text-xs text-[var(--md-sys-color-on-surface)]"
                    >
                      {t("jqFlagCompact")}
                    </Label>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Switch
                      id="jq-flag-sort"
                      checked={jqFlags.sortKeys}
                      onCheckedChange={(checked) => {
                        invalidateResults()
                        setJqFlags((prev) => ({ ...prev, sortKeys: checked }))
                      }}
                    />
                    <Label
                      htmlFor="jq-flag-sort"
                      className="cursor-pointer font-mono text-xs text-[var(--md-sys-color-on-surface)]"
                    >
                      {t("jqFlagSortKeys")}
                    </Label>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Switch
                      id="jq-flag-slurp"
                      checked={jqFlags.slurp}
                      onCheckedChange={(checked) => {
                        invalidateResults()
                        setJqFlags((prev) => ({ ...prev, slurp: checked }))
                      }}
                    />
                    <Label
                      htmlFor="jq-flag-slurp"
                      className="cursor-pointer font-mono text-xs text-[var(--md-sys-color-on-surface)]"
                    >
                      {t("jqFlagSlurp")}
                    </Label>
                  </div>
                </>
              )}

              {engine === "jsonata" && (
                <Badge
                  variant="outline"
                  className="gap-1 border-[var(--md-sys-color-outline-variant)] text-[var(--md-sys-color-on-surface-variant)]"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-[var(--md-sys-color-primary)]" />
                  {t("workerGuardBadge")}
                </Badge>
              )}

              {engine === "jsonpath" && (
                <>
                  <div className="flex items-center gap-1.5">
                    <Switch
                      id="jp-opt-pointers"
                      checked={jsonPathOptions.includePointers}
                      onCheckedChange={(checked) => {
                        invalidateResults()
                        setJsonPathOptions((prev) => ({ ...prev, includePointers: checked }))
                      }}
                    />
                    <Label
                      htmlFor="jp-opt-pointers"
                      className="cursor-pointer text-xs text-[var(--md-sys-color-on-surface)]"
                    >
                      {t("jsonpathPointersToggle")}
                    </Label>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Switch
                      id="jp-opt-strict"
                      checked={jsonPathOptions.strictNoEval}
                      onCheckedChange={(checked) => {
                        invalidateResults()
                        setJsonPathOptions((prev) => ({ ...prev, strictNoEval: checked }))
                      }}
                    />
                    <Label
                      htmlFor="jp-opt-strict"
                      className="cursor-pointer font-mono text-xs text-[var(--md-sys-color-on-surface)]"
                    >
                      {t("jsonpathStrictToggle")}
                    </Label>
                  </div>
                  <Badge
                    variant="outline"
                    className="gap-1 border-[var(--md-sys-color-outline-variant)] text-[var(--md-sys-color-on-surface-variant)]"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-[var(--md-sys-color-primary)]" />
                    {t("jsonpathSafeBadge")}
                  </Badge>
                </>
              )}
            </div>
          </div>

          {/* Expression textarea + Run/Cancel */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
            <div className="flex-1">
              <Label htmlFor={EXPRESSION_EDITOR_ID} className="sr-only">
                {t("expressionLabel")}
              </Label>
              <Textarea
                id={EXPRESSION_EDITOR_ID}
                aria-label={t("expressionLabel")}
                value={expression}
                onChange={(e) => handleExpressionChange(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault()
                    void runQuery()
                  }
                }}
                rows={2}
                spellCheck={false}
                placeholder={expressionPlaceholder}
                className="min-h-[56px] resize-y font-mono text-sm bg-[var(--md-sys-color-surface)] border-[var(--md-sys-color-outline-variant)]"
              />
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                onClick={() => void runQuery()}
                disabled={running}
                className="gap-1.5"
                data-testid="run-query-btn"
              >
                {running ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                {running ? t("runningBtn") : t("runBtn")}
              </Button>
              {running && (
                <Button
                  type="button"
                  variant="destructive"
                  onClick={handleCancelQuery}
                  className="gap-1.5"
                  data-testid="cancel-query-btn"
                >
                  <Square className="h-3.5 w-3.5" />
                  {t("cancelBtn")}
                </Button>
              )}
            </div>
          </div>

          {/* Quick Recipes */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 inline-flex items-center gap-1 text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
              <Sparkles className="h-3.5 w-3.5 text-[var(--md-sys-color-primary)]" />
              {t("recipesLabel")}
            </span>
            {recipes.map((recipe) => {
              const isSelected = expression.trim() === recipe.expression.trim()
              return (
                <Button
                  key={recipe.id}
                  type="button"
                  size="sm"
                  variant={isSelected ? "secondary" : "outline"}
                  onClick={() => handleSelectRecipe(recipe)}
                  className={cn(
                    "h-7 rounded-full px-3 text-xs",
                    isSelected
                      ? "border-[var(--md-sys-color-primary)] bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]"
                      : "border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] text-[var(--md-sys-color-on-surface)]",
                  )}
                >
                  {t(recipe.titleKey)}
                </Button>
              )
            })}
          </div>
        </CardContent>
      </Card>

      {/* Main Two-Column Workbench */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Left Pane: JSON / NDJSON Input */}
        <Card
          className={cn(
            "relative flex flex-col border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] transition-colors",
            isDragging && "border-[var(--md-sys-color-primary)]",
          )}
          onDragOver={(e) => {
            e.preventDefault()
            setIsDragging(true)
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setIsDragging(false)
            const file = e.dataTransfer.files?.[0]
            if (file) void importLocalFile(file)
          }}
        >
          <CardHeader className="flex flex-col gap-2.5 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Braces className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                <CardTitle className="text-base text-[var(--md-sys-color-on-surface)]">
                  {t("inputTitle")}
                </CardTitle>
                <Badge
                  variant="secondary"
                  className={cn(
                    "text-xs",
                    inputStats.valid
                      ? "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)]"
                      : "bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)]",
                  )}
                >
                  {inputStats.label}
                </Badge>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleFormatOrMinify("pretty")}
                  disabled={!inputText.trim()}
                  className="h-8 gap-1 px-2.5 text-xs"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  {t("formatBtn")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleFormatOrMinify("compact")}
                  disabled={!inputText.trim()}
                  className="h-8 gap-1 px-2.5 text-xs"
                >
                  <Minimize2 className="h-3.5 w-3.5" />
                  {t("minifyBtn")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-8 gap-1 px-2.5 text-xs"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {t("uploadBtn")}
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ACCEPTED_FILE_TYPES}
                  onChange={handleFileInputChange}
                  className="hidden"
                  data-testid="json-file-input"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handlePasteInput()}
                  className="h-8 gap-1 px-2.5 text-xs"
                >
                  <Clipboard className="h-3.5 w-3.5" />
                  {t("pasteBtn")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => handleInputChange("")}
                  disabled={!inputText}
                  className="h-8 gap-1 px-2 text-xs"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t("clearBtn")}
                </Button>
                <SendToMenu
                  value={inputText}
                  source={t("sendSourceInput")}
                  filename={JSON_QUERY_SAMPLES[activeSampleId].filename}
                  disabled={!inputText.trim()}
                  compact
                />
              </div>
            </div>

            {/* Built-in Sample Datasets */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                {t("samplesLabel")}
              </span>
              {SAMPLE_BUTTONS.map((sample) => (
                <Button
                  key={sample.id}
                  type="button"
                  size="sm"
                  variant={activeSampleId === sample.id ? "secondary" : "outline"}
                  onClick={() => handleSelectSample(sample.id)}
                  className={cn(
                    "h-7 px-2.5 text-xs",
                    activeSampleId === sample.id
                      ? "border-[var(--md-sys-color-primary)] bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]"
                      : "border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] text-[var(--md-sys-color-on-surface)]",
                  )}
                >
                  {t(sample.labelKey)}
                </Button>
              ))}
            </div>
          </CardHeader>

          <CardContent className="flex flex-1 flex-col pt-0">
            <Label htmlFor={INPUT_EDITOR_ID} className="sr-only">
              {t("inputAriaLabel")}
            </Label>
            <Textarea
              id={INPUT_EDITOR_ID}
              data-primary-input
              aria-label={t("inputAriaLabel")}
              value={inputText}
              onChange={(e) => handleInputChange(e.target.value)}
              spellCheck={false}
              placeholder={t("inputPlaceholder")}
              className="min-h-[440px] flex-1 resize-y font-mono text-xs leading-relaxed bg-[var(--md-sys-color-surface)] border-[var(--md-sys-color-outline-variant)]"
            />
            {isDragging && (
              <div className="pointer-events-none absolute inset-2 flex items-center justify-center rounded-xl border-2 border-dashed border-[var(--md-sys-color-primary)] bg-[var(--md-sys-color-surface-container-highest)] text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                {t("dropHint")}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Right Pane: Query Result */}
        <Card className="flex flex-col border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
          <CardHeader className="flex flex-col gap-2.5 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <FileCode2 className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                <CardTitle className="text-base text-[var(--md-sys-color-on-surface)]">
                  {t("outputTitle")}
                </CardTitle>
                {result && (
                  <>
                    <Badge
                      variant="secondary"
                      className="font-mono text-xs bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                      data-testid="result-elapsed"
                    >
                      {interpolate(t("statsElapsed"), { ms: result.elapsedMs })}
                    </Badge>
                    <Badge
                      variant="secondary"
                      className="font-mono text-xs bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                      data-testid="result-items"
                    >
                      {interpolate(t("statsItems"), { count: result.itemCount })}
                    </Badge>
                    <Badge
                      variant="secondary"
                      className="font-mono text-xs bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                      data-testid="result-bytes"
                    >
                      {interpolate(t("statsBytes"), { size: formatByteSize(result.outputBytes) })}
                    </Badge>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleCopyResult()}
                  disabled={!activeResultText}
                  className="h-8 gap-1 px-2.5 text-xs"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? t("copiedBtn") : t("copyBtn")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    triggerDownloadText(
                      activeResultText,
                      `query-result-${engine}.json`,
                      "application/json;charset=utf-8",
                    )
                  }
                  disabled={!activeResultText}
                  className="h-8 gap-1 px-2.5 text-xs"
                >
                  <Download className="h-3.5 w-3.5" />
                  {t("downloadJsonBtn")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    triggerDownloadText(
                      activeResultText,
                      `query-result-${engine}.txt`,
                      "text/plain;charset=utf-8",
                    )
                  }
                  disabled={!activeResultText}
                  className="h-8 gap-1 px-2.5 text-xs"
                >
                  <Download className="h-3.5 w-3.5" />
                  {t("downloadTxtBtn")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleUseResultAsInput}
                  disabled={!result || !result.formattedText.trim()}
                  className="h-8 gap-1 px-2.5 text-xs"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  {t("useAsInputBtn")}
                </Button>
                <SendToMenu
                  value={activeResultText}
                  source={resultSendSource}
                  filename={`query-result-${engine}.${result?.isRawOutput ? "txt" : "json"}`}
                  disabled={!activeResultText}
                />
              </div>
            </div>

            {/* Output View Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SegmentedControl
                value={outputView}
                onValueChange={(next) => {
                  if (next === "formatted" || next === "raw" || next === "pointers") {
                    setOutputView(next)
                  }
                }}
              >
                <SegmentedControlItem value="formatted">
                  {t("viewFormatted")}
                </SegmentedControlItem>
                <SegmentedControlItem value="raw">{t("viewRaw")}</SegmentedControlItem>
                {hasPointers && (
                  <SegmentedControlItem value="pointers">
                    {t("viewPointers")}
                  </SegmentedControlItem>
                )}
              </SegmentedControl>

              {result?.engineVersion && (
                <span className="font-mono text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  {result.engineVersion}
                </span>
              )}
            </div>
          </CardHeader>

          <CardContent className="flex flex-1 flex-col gap-3 pt-0">
            {cancelledNotice && (
              <Alert className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]">
                <AlertCircle className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                <AlertTitle>{t("cancelledTitle")}</AlertTitle>
                <AlertDescription>{t("cancelledDesc")}</AlertDescription>
              </Alert>
            )}

            {errorState && (
              <Alert
                variant="destructive"
                className="border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)]"
                data-testid="query-error-alert"
              >
                <AlertCircle className="h-4 w-4" />
                <AlertTitle>{t(`errorTitle_${errorState.code}`)}</AlertTitle>
                <AlertDescription className="mt-1 flex flex-col gap-1.5">
                  {typeof errorState.line === "number" && (
                    <span className="text-xs font-medium">
                      {interpolate(t("errorLocationText"), {
                        line: errorState.line,
                        column: errorState.column ?? 1,
                      })}
                    </span>
                  )}
                  {errorState.detail && (
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md bg-[var(--md-sys-color-surface)] p-2 font-mono text-xs text-[var(--md-sys-color-on-surface)]">
                      {errorState.detail}
                    </pre>
                  )}
                </AlertDescription>
              </Alert>
            )}

            {!errorState && !result && !cancelledNotice && (
              <div className="flex min-h-[440px] flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-8 text-center">
                <Terminal className="mb-3 h-8 w-8 text-[var(--md-sys-color-on-surface-variant)]" />
                <p className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                  {t("emptyOutputTitle")}
                </p>
                <p className="mt-1 max-w-md text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  {t("emptyOutputDesc")}
                </p>
              </div>
            )}

            {result && result.itemCount === 0 && !activeResultText && (
              <div className="flex min-h-[440px] flex-1 flex-col items-center justify-center rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-8 text-center">
                <p className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                  {t("emptyMatchTitle")}
                </p>
                <p className="mt-1 max-w-md text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  {t("emptyMatchDesc")}
                </p>
              </div>
            )}

            {result && outputView === "pointers" && hasPointers && (
              <div
                className="flex min-h-[440px] max-h-[560px] flex-1 flex-col overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]"
                data-testid="jsonpath-pointers-table"
              >
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]">
                    <tr>
                      <th className="border-b border-[var(--md-sys-color-outline-variant)] px-3 py-2 font-medium">
                        {t("pointerColPointer")}
                      </th>
                      <th className="border-b border-[var(--md-sys-color-outline-variant)] px-3 py-2 font-medium">
                        {t("pointerColPath")}
                      </th>
                      <th className="border-b border-[var(--md-sys-color-outline-variant)] px-3 py-2 font-medium">
                        {t("pointerColValue")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visiblePointers.map((entry, idx) => (
                      <tr
                        key={`${entry.pointer}-${idx}`}
                        className="border-b border-[var(--md-sys-color-outline-variant)] last:border-b-0"
                      >
                        <td className="px-3 py-2 font-mono text-[var(--md-sys-color-primary)]">
                          {entry.pointer || "/"}
                        </td>
                        <td className="px-3 py-2 font-mono text-[var(--md-sys-color-on-surface-variant)]">
                          {entry.path}
                        </td>
                        <td className="px-3 py-2 font-mono text-[var(--md-sys-color-on-surface)]">
                          {formatPointerPreviewValue(entry.value)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {(result.pointers?.length ?? 0) > JSON_QUERY_LIMITS.maxPointerListRender && (
                  <p className="border-t border-[var(--md-sys-color-outline-variant)] px-3 py-2 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {interpolate(t("pointerTruncatedHint"), {
                      shown: JSON_QUERY_LIMITS.maxPointerListRender,
                      total: result.pointers?.length ?? 0,
                    })}
                  </p>
                )}
              </div>
            )}

            {result &&
              (outputView !== "pointers" || !hasPointers) &&
              (activeResultText.length > 0 || result.itemCount > 0) && (
                <pre
                  className="min-h-[440px] max-h-[560px] flex-1 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-3 font-mono text-xs leading-relaxed text-[var(--md-sys-color-on-surface)]"
                  data-testid="query-result-output"
                >
                  {activeResultText}
                </pre>
              )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
