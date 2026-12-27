"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  Check,
  Clipboard,
  Container,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  GitCompareArrows,
  KeyRound,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { ErrorLocation } from "@/components/tools/error-location"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  CONFIG_CONVERTER_LIMITS,
  CONFIG_SAMPLES,
  convertConfig,
  detectIncomingTargetTab,
  diffEnvDocuments,
  ENV_DIFF_SAMPLE_BASE,
  ENV_DIFF_SAMPLE_TARGET,
  ENV_SAMPLE_SOURCE,
  generateK8sManifest,
  getConfigFormatExtension,
  isValidDns1123Label,
  isValidDns1123Subdomain,
  K8S_SAMPLE_INPUT,
  redactEnvDocument,
  sanitizeDns1123Label,
  sanitizeDns1123Subdomain,
  type ConfigErrorCode,
  type ConfigFormat,
  type ConfigSampleId,
  type ConfigWarning,
  type EnvAuditFinding,
  type EnvDiffStatus,
  type EnvRedactMode,
  type K8sInputFormat,
  type K8sKeyStyle,
  type K8sOutputMode,
  type K8sSecretEncoding,
  type SourceConfigFormat,
} from "@/lib/config-dotenv-converter-tools"
import { downloadBlob } from "@/lib/object-url"
import { readTextFile, TextFileError } from "@/lib/text-file"
import { transferText } from "@/lib/tool-transfer"
import { zhConfigDotenvConverter } from "@/lib/translations/zh-namespaces/configDotenvConverter"
import { cn } from "@/lib/utils"

type TopTab = "converter" | "env" | "k8s"
type EnvSubMode = "redact" | "diff"
type EnvDiffFilter = "all" | EnvDiffStatus

const CONVERTER_INPUT_ID = "config-converter-source"
const ENV_INPUT_ID = "env-redact-source"
const ENV_DIFF_BASE_ID = "env-diff-base-source"
const ENV_DIFF_TARGET_ID = "env-diff-target-source"
const K8S_INPUT_ID = "k8s-manifest-source"

const CONFIG_ACCEPT =
  ".toml,.yaml,.yml,.json,.ini,.cfg,.conf,.properties,.env,.example,.txt,text/plain,application/json"

const FORMAT_LIST: ConfigFormat[] = ["toml", "yaml", "json", "ini", "properties"]

function formatLabel(format: ConfigFormat | "env", t: (key: string) => string): string {
  switch (format) {
    case "toml":
      return t("formatToml")
    case "yaml":
      return t("formatYaml")
    case "json":
      return t("formatJson")
    case "ini":
      return t("formatIni")
    case "properties":
      return t("formatProperties")
    case "env":
      return t("k8sFormatEnv")
  }
}

function formatWarningText(warning: ConfigWarning, t: (key: string) => string): string {
  return t(`warn_${warning.code}`)
    .replace("{path}", warning.path ?? "")
    .replace("{detail}", warning.detail ?? "")
}

function formatAuditText(finding: EnvAuditFinding, t: (key: string) => string): string {
  return t(`audit_${finding.code}`)
    .replace("{line}", String(finding.line))
    .replace("{key}", finding.key ?? "")
    .replace("{detail}", finding.detail ?? "")
}

function formatErrorText(
  code: ConfigErrorCode,
  message: string,
  t: (key: string) => string,
): string {
  return t(`err_${code}`).replace("{message}", message)
}

function diffStatusBadgeClass(status: EnvDiffStatus): string {
  switch (status) {
    case "missing":
      return "bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)]"
    case "empty":
      return "bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)]"
    case "changed":
      return "bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]"
    case "extra":
      return "bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]"
    case "unchanged":
      return "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)]"
  }
}

function diffStatusLabel(status: EnvDiffStatus, t: (key: string) => string): string {
  switch (status) {
    case "missing":
      return t("envDiffStatusMissing")
    case "extra":
      return t("envDiffStatusExtra")
    case "empty":
      return t("envDiffStatusEmpty")
    case "changed":
      return t("envDiffStatusChanged")
    case "unchanged":
      return t("envDiffStatusUnchanged")
  }
}

export default function ConfigDotenvConverterPage() {
  const t = useTranslations("configDotenvConverter", zhConfigDotenvConverter)
  const tc = useTranslations("common")
  const { toast } = useToast()
  const runtimeParams = useToolRuntimeParams()

  const [activeTab, setActiveTab] = useState<TopTab>("converter")

  // Tab 1: 5-Way Config Converter
  const [sourceText, setSourceText] = useState<string>(CONFIG_SAMPLES["cargo-toml"].content)
  const [sourceFilename, setSourceFilename] = useState<string | undefined>(
    CONFIG_SAMPLES["cargo-toml"].filename,
  )
  const [sourceFormat, setSourceFormat] = useState<SourceConfigFormat>("auto")
  const [targetFormat, setTargetFormat] = useState<ConfigFormat>("yaml")
  const [indentSize, setIndentSize] = useState<2 | 4>(2)
  const [sortKeys, setSortKeys] = useState(false)
  const [inferTypes, setInferTypes] = useState(true)
  const [expandDots, setExpandDots] = useState(true)
  const [asciiSafe, setAsciiSafe] = useState(false)
  const [propertiesSeparator, setPropertiesSeparator] = useState<"=" | ":">("=")

  // Tab 2: .env Redaction & Dual-Env Diff
  const [envSubMode, setEnvSubMode] = useState<EnvSubMode>("redact")
  const [envSourceText, setEnvSourceText] = useState<string>(ENV_SAMPLE_SOURCE)
  const [envRedactMode, setEnvRedactMode] = useState<EnvRedactMode>("smart")
  const [envPlaceholder, setEnvPlaceholder] = useState<string>("<REDACTED>")
  const [envPreserveComments, setEnvPreserveComments] = useState<boolean>(true)

  const [envBaseText, setEnvBaseText] = useState<string>(ENV_DIFF_SAMPLE_BASE)
  const [envTargetText, setEnvTargetText] = useState<string>(ENV_DIFF_SAMPLE_TARGET)
  const [envDiffShowValues, setEnvDiffShowValues] = useState<boolean>(false)
  const [envDiffFilter, setEnvDiffFilter] = useState<EnvDiffFilter>("all")

  // Tab 3: Kubernetes ConfigMap / Secret Generator
  const [k8sInputText, setK8sInputText] = useState<string>(K8S_SAMPLE_INPUT)
  const [k8sInputFormat, setK8sInputFormat] = useState<K8sInputFormat>("auto")
  const [k8sMode, setK8sMode] = useState<K8sOutputMode>("auto-split")
  const [k8sSecretEncoding, setK8sSecretEncoding] = useState<K8sSecretEncoding>("base64")
  const [k8sKeyStyle, setK8sKeyStyle] = useState<K8sKeyStyle>("preserve")
  const [k8sName, setK8sName] = useState<string>("order-service")
  const [k8sNamespace, setK8sNamespace] = useState<string>("production")
  const [k8sLabelsText, setK8sLabelsText] = useState<string>("app=order-service, env=production")

  // Shared UI & IO state
  const [fileError, setFileError] = useState<string | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const ioTaskSeqRef = useRef(0)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const converterFileInputRef = useRef<HTMLInputElement>(null)
  const envFileInputRef = useRef<HTMLInputElement>(null)
  const envBaseFileInputRef = useRef<HTMLInputElement>(null)
  const envTargetFileInputRef = useRef<HTMLInputElement>(null)
  const k8sFileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const feature = runtimeParams?.feature?.toLowerCase()
    if (feature === "env" || feature === "env-diff") {
      setActiveTab("env")
      setEnvSubMode(feature === "env-diff" ? "diff" : "redact")
    } else if (feature === "k8s") {
      setActiveTab("k8s")
    } else if (feature === "converter") {
      setActiveTab("converter")
    }
  }, [runtimeParams?.feature])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      ioTaskSeqRef.current += 1
    }
  }, [])

  const applyRoutedIncomingText = useCallback(
    (text: string, filename?: string) => {
      setFileError(null)
      const targetTab = detectIncomingTargetTab(text, filename)
      if (targetTab === "env") {
        setActiveTab("env")
        setEnvSubMode("redact")
        setEnvSourceText(text)
        toast({ title: t("incomingRoutedToEnv") })
      } else {
        setActiveTab("converter")
        setSourceFormat("auto")
        setSourceFilename(filename)
        setSourceText(text)
        toast({ title: t("incomingRoutedToConverter") })
      }
    },
    [t, toast],
  )

  const loadBlobIntoTarget = useCallback(
    async (
      blob: Blob,
      target: "auto-route" | "converter" | "env-redact" | "env-base" | "env-target" | "k8s",
    ) => {
      const seq = ++ioTaskSeqRef.current
      setFileError(null)
      const filename = blob instanceof File ? blob.name : undefined
      if (blob.size > CONFIG_CONVERTER_LIMITS.maxInputBytes) {
        setFileError(t("errorFileTooLarge"))
        return
      }
      try {
        const text = await readTextFile(blob, CONFIG_CONVERTER_LIMITS.maxInputBytes)
        if (ioTaskSeqRef.current !== seq) return
        if (target === "auto-route") {
          applyRoutedIncomingText(text, filename)
        } else if (target === "converter") {
          setSourceFilename(filename)
          setSourceFormat("auto")
          setSourceText(text)
        } else if (target === "env-redact") {
          setEnvSourceText(text)
        } else if (target === "env-base") {
          setEnvBaseText(text)
        } else if (target === "env-target") {
          setEnvTargetText(text)
        } else {
          setK8sInputFormat("auto")
          setK8sInputText(text)
        }
      } catch (error) {
        if (ioTaskSeqRef.current !== seq) return
        if (error instanceof TextFileError) {
          setFileError(error.code === "tooLarge" ? t("errorFileTooLarge") : t("errorFileNotText"))
        } else {
          setFileError(t("errorFileReadFailed"))
        }
      }
    },
    [applyRoutedIncomingText, t],
  )

  useIncomingInput((transfer) => {
    const raw = transfer.value
    if (typeof Blob !== "undefined" && raw instanceof Blob) {
      void loadBlobIntoTarget(raw, "auto-route").catch(() => {
        setFileError(t("errorFileReadFailed"))
      })
      return
    }
    const text = transferText(raw)
    if (text !== null) {
      ioTaskSeqRef.current += 1
      applyRoutedIncomingText(text)
    }
  })

  const handlePasteInto = async (
    setter: (value: string) => void,
    onApplied?: () => void,
  ) => {
    const seq = ++ioTaskSeqRef.current
    try {
      const text = await navigator.clipboard.readText()
      if (ioTaskSeqRef.current !== seq) return
      if (text) {
        setFileError(null)
        setter(text)
        onApplied?.()
      }
    } catch {
      if (ioTaskSeqRef.current !== seq) return
      toast({ title: tc("pasteFailed"), variant: "destructive" })
    }
  }

  const handleCopy = async (id: string, text: string, successMessage?: string) => {
    if (!text) return
    const ok = await copyTextToClipboard(text)
    if (!ok) {
      toast({
        title: tc("copyFailed"),
        description: tc("copyFailedHint"),
        variant: "destructive",
      })
      return
    }
    setCopiedId(id)
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopiedId(null), 1800)
    toast({ title: successMessage ?? t("copySuccess") })
  }

  const handleDownloadText = (content: string, filename: string) => {
    if (!content) return
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" })
    downloadBlob(blob, filename)
    toast({ title: t("downloadSuccess").replace("{filename}", filename) })
  }

  // Computed outputs
  const convertResult = useMemo(
    () =>
      convertConfig(sourceText, {
        sourceFormat,
        targetFormat,
        filename: sourceFilename,
        indentSize,
        sortKeys,
        inferTypes,
        propertiesExpandDots: expandDots,
        propertiesAsciiSafe: asciiSafe,
        propertiesSeparator,
      }),
    [
      sourceText,
      sourceFormat,
      targetFormat,
      sourceFilename,
      indentSize,
      sortKeys,
      inferTypes,
      expandDots,
      asciiSafe,
      propertiesSeparator,
    ],
  )

  const envRedactResult = useMemo(
    () =>
      redactEnvDocument(envSourceText, {
        mode: envRedactMode,
        placeholder: envPlaceholder,
        preserveComments: envPreserveComments,
      }),
    [envSourceText, envRedactMode, envPlaceholder, envPreserveComments],
  )

  const envDiffResult = useMemo(
    () => diffEnvDocuments(envBaseText, envTargetText),
    [envBaseText, envTargetText],
  )

  const filteredDiffItems = useMemo(() => {
    if (!envDiffResult.ok) return []
    if (envDiffFilter === "all") return envDiffResult.items
    if (envDiffFilter === "empty") {
      return envDiffResult.items.filter((item) => item.status === "empty" || item.targetIsEmpty)
    }
    return envDiffResult.items.filter((item) => item.status === envDiffFilter)
  }, [envDiffResult, envDiffFilter])

  const k8sResult = useMemo(
    () =>
      generateK8sManifest(k8sInputText, {
        inputFormat: k8sInputFormat,
        mode: k8sMode,
        secretEncoding: k8sSecretEncoding,
        keyStyle: k8sKeyStyle,
        name: k8sName,
        namespace: k8sNamespace,
        labelsText: k8sLabelsText,
      }),
    [
      k8sInputText,
      k8sInputFormat,
      k8sMode,
      k8sSecretEncoding,
      k8sKeyStyle,
      k8sName,
      k8sNamespace,
      k8sLabelsText,
    ],
  )

  const k8sNameTrimmed = k8sName.trim()
  const k8sNameValid = isValidDns1123Subdomain(k8sNameTrimmed)
  const k8sSuggestedName = sanitizeDns1123Subdomain(k8sNameTrimmed || "app-config")
  const k8sNamespaceTrimmed = k8sNamespace.trim()
  const k8sNamespaceValid =
    k8sNamespaceTrimmed.length === 0 || isValidDns1123Label(k8sNamespaceTrimmed)
  const k8sSuggestedNamespace = sanitizeDns1123Label(k8sNamespaceTrimmed)

  const handleSelectSample = (sampleId: ConfigSampleId) => {
    ioTaskSeqRef.current += 1
    setFileError(null)
    const sample = CONFIG_SAMPLES[sampleId]
    setSourceText(sample.content)
    setSourceFilename(sample.filename)
    setSourceFormat("auto")
    if (targetFormat === sample.format) {
      setTargetFormat(sample.format === "yaml" ? "json" : "yaml")
    }
  }

  const handleSwapConverter = () => {
    if (!convertResult.ok) return
    ioTaskSeqRef.current += 1
    setFileError(null)
    const previousSource = convertResult.detectedSourceFormat
    setSourceText(convertResult.output)
    setSourceFormat(targetFormat)
    setSourceFilename(undefined)
    setTargetFormat(previousSource)
  }

  const handleSendToK8s = (text: string, format: K8sInputFormat) => {
    ioTaskSeqRef.current += 1
    setFileError(null)
    setK8sInputText(text)
    setK8sInputFormat(format)
    setActiveTab("k8s")
    toast({ title: t("sentToK8sToast") })
  }

  const handleDragOver = (event: React.DragEvent) => {
    event.preventDefault()
    if (!isDragging) setIsDragging(true)
  }

  const handleDragLeave = (event: React.DragEvent) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDragging(false)
    }
  }

  const handleDropInto = (
    event: React.DragEvent,
    target: "converter" | "env-redact" | "k8s",
  ) => {
    event.preventDefault()
    setIsDragging(false)
    const file = event.dataTransfer.files?.[0]
    if (file) {
      void loadBlobIntoTarget(file, target)
    }
  }

  const converterFilename = `config.${getConfigFormatExtension(targetFormat)}`
  const k8sFilename = `${k8sResult.ok ? k8sResult.effectiveName : k8sSuggestedName}-manifest.yaml`

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-6">
      {/* Header */}
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
            <FileCode2 className="h-6 w-6" aria-hidden="true" />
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
          </div>
        </div>
      </div>

      {fileError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>{tc("openFileFailed")}</AlertTitle>
          <AlertDescription>{fileError}</AlertDescription>
        </Alert>
      )}

      {/* Main 3-Tab Workspace */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          setFileError(null)
          setActiveTab(value as TopTab)
        }}
        className="flex flex-col gap-5"
      >
        <TabsList className="grid w-full grid-cols-1 gap-1 rounded-2xl bg-[var(--md-sys-color-surface-container)] p-1 sm:w-fit sm:grid-cols-3">
          <TabsTrigger value="converter" className="gap-2 rounded-xl px-4 py-2">
            <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
            {t("tabConverter")}
          </TabsTrigger>
          <TabsTrigger value="env" className="gap-2 rounded-xl px-4 py-2">
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            {t("tabEnvStudio")}
          </TabsTrigger>
          <TabsTrigger value="k8s" className="gap-2 rounded-xl px-4 py-2">
            <Container className="h-4 w-4" aria-hidden="true" />
            {t("tabK8sManifest")}
          </TabsTrigger>
        </TabsList>

        {/* ================================================================ */}
        {/* TAB 1: 5-Way Engineering Config Converter                        */}
        {/* ================================================================ */}
        <TabsContent value="converter" className="mt-0 flex flex-col gap-4">
          {/* Sample & Format Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                {t("samplesLabel")}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleSelectSample("cargo-toml")}
              >
                {t("sampleCargoToml")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleSelectSample("spring-properties")}
              >
                {t("sampleSpringProperties")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleSelectSample("service-yaml")}
              >
                {t("sampleServiceYaml")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleSelectSample("app-ini")}
              >
                {t("sampleAppIni")}
              </Button>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleSwapConverter}
              disabled={!convertResult.ok}
            >
              <ArrowLeftRight className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {t("swapBtn")}
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Left: Source Config */}
            <Card
              className={cn(
                "flex flex-col border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] transition-colors",
                isDragging && "border-[var(--md-sys-color-primary)] bg-md-primary-container/20",
              )}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={(e) => handleDropInto(e, "converter")}
            >
              <CardHeader className="flex flex-col gap-3 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-base font-semibold text-[var(--md-sys-color-on-surface)]">
                      {t("sourcePanelTitle")}
                    </CardTitle>
                    {convertResult.ok && (
                      <Badge
                        variant="secondary"
                        data-testid="detected-format-badge"
                        className="bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)]"
                      >
                        {t("detectedFormatBadge").replace(
                          "{format}",
                          formatLabel(convertResult.detectedSourceFormat, t),
                        )}
                      </Badge>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      ref={converterFileInputRef}
                      type="file"
                      accept={CONFIG_ACCEPT}
                      onChange={(e) => {
                        const file = e.target.files?.[0]
                        e.target.value = ""
                        if (file) void loadBlobIntoTarget(file, "converter")
                      }}
                      className="hidden"
                      aria-hidden="true"
                      tabIndex={-1}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => converterFileInputRef.current?.click()}
                    >
                      <Upload className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {t("uploadBtn")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        void handlePasteInto(setSourceText, () => {
                          setSourceFilename(undefined)
                          setSourceFormat("auto")
                        })
                      }
                    >
                      <Clipboard className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {t("pasteBtn")}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        ioTaskSeqRef.current += 1
                        setFileError(null)
                        setSourceFilename(undefined)
                        setSourceText("")
                      }}
                      disabled={sourceText.length === 0}
                      aria-label={t("clearBtn")}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                    <SendToMenu
                      value={sourceText}
                      source={t("sendSourceConverterInput")}
                      filename={sourceFilename ?? "source.toml"}
                      disabled={sourceText.trim().length === 0}
                      compact
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                    {t("sourceFormatLabel")}
                  </span>
                  <SegmentedControl
                    value={sourceFormat}
                    onValueChange={(v) => setSourceFormat(v as SourceConfigFormat)}
                    aria-label={t("sourceFormatLabel")}
                  >
                    <SegmentedControlItem value="auto">{t("formatAuto")}</SegmentedControlItem>
                    {FORMAT_LIST.map((fmt) => (
                      <SegmentedControlItem key={fmt} value={fmt}>
                        {formatLabel(fmt, t)}
                      </SegmentedControlItem>
                    ))}
                  </SegmentedControl>
                </div>
              </CardHeader>

              <CardContent className="flex flex-1 flex-col gap-3 p-4">
                <div className="relative flex-1">
                  <Label htmlFor={CONVERTER_INPUT_ID} className="sr-only">
                    {t("sourceAriaLabel")}
                  </Label>
                  <Textarea
                    id={CONVERTER_INPUT_ID}
                    data-primary-input
                    aria-label={t("sourceAriaLabel")}
                    value={sourceText}
                    onChange={(e) => {
                      ioTaskSeqRef.current += 1
                      setFileError(null)
                      setSourceFilename(undefined)
                      setSourceText(e.target.value)
                    }}
                    placeholder={t("sourcePlaceholder")}
                    spellCheck={false}
                    className="min-h-[340px] w-full resize-y rounded-2xl border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-[13px] leading-6 text-[var(--md-sys-color-on-surface)]"
                  />
                  {isDragging && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-2xl border-2 border-dashed border-[var(--md-sys-color-primary)] bg-md-surface/85 text-sm font-medium text-[var(--md-sys-color-primary)]">
                      {t("dropHint")}
                    </div>
                  )}
                </div>

                {/* Options */}
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-3.5 py-3 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-[var(--md-sys-color-on-surface-variant)]">
                      {t("indentLabel")}
                    </span>
                    <SegmentedControl
                      value={String(indentSize)}
                      onValueChange={(v) => setIndentSize(v === "4" ? 4 : 2)}
                      aria-label={t("indentLabel")}
                    >
                      <SegmentedControlItem value="2">{t("indent2")}</SegmentedControlItem>
                      <SegmentedControlItem value="4">{t("indent4")}</SegmentedControlItem>
                    </SegmentedControl>
                  </div>

                  <div className="flex items-center gap-2">
                    <Switch id="opt-sort-keys" checked={sortKeys} onCheckedChange={setSortKeys} />
                    <Label htmlFor="opt-sort-keys" className="cursor-pointer text-xs">
                      {t("sortKeysLabel")}
                    </Label>
                  </div>

                  <div className="flex items-center gap-2">
                    <Switch
                      id="opt-infer-types"
                      checked={inferTypes}
                      onCheckedChange={setInferTypes}
                    />
                    <Label htmlFor="opt-infer-types" className="cursor-pointer text-xs">
                      {t("inferTypesLabel")}
                    </Label>
                  </div>

                  <div className="flex items-center gap-2">
                    <Switch
                      id="opt-expand-dots"
                      checked={expandDots}
                      onCheckedChange={setExpandDots}
                    />
                    <Label htmlFor="opt-expand-dots" className="cursor-pointer text-xs">
                      {t("expandDotsLabel")}
                    </Label>
                  </div>

                  {targetFormat === "properties" && (
                    <>
                      <div className="flex items-center gap-2">
                        <Switch
                          id="opt-ascii-safe"
                          checked={asciiSafe}
                          onCheckedChange={setAsciiSafe}
                        />
                        <Label htmlFor="opt-ascii-safe" className="cursor-pointer text-xs">
                          {t("asciiSafeLabel")}
                        </Label>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-[var(--md-sys-color-on-surface-variant)]">
                          {t("separatorLabel")}
                        </span>
                        <SegmentedControl
                          value={propertiesSeparator}
                          onValueChange={(v) => setPropertiesSeparator(v === ":" ? ":" : "=")}
                          aria-label={t("separatorLabel")}
                        >
                          <SegmentedControlItem value="=">=</SegmentedControlItem>
                          <SegmentedControlItem value=":">:</SegmentedControlItem>
                        </SegmentedControl>
                      </div>
                    </>
                  )}
                </div>

                {!convertResult.ok && convertResult.code !== "emptyInput" && (
                  <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" aria-hidden="true" />
                    <AlertTitle>{t("errorTitle")}</AlertTitle>
                    <AlertDescription className="space-y-2">
                      <p>{formatErrorText(convertResult.code, convertResult.message, t)}</p>
                      {convertResult.location && (
                        <ErrorLocation
                          location={convertResult.location}
                          targetId={CONVERTER_INPUT_ID}
                        />
                      )}
                    </AlertDescription>
                  </Alert>
                )}
              </CardContent>
            </Card>

            {/* Right: Converted Output */}
            <Card className="flex flex-col border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]">
              <CardHeader className="flex flex-col gap-3 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-base font-semibold text-[var(--md-sys-color-on-surface)]">
                      {t("targetPanelTitle")}
                    </CardTitle>
                    {convertResult.ok && (
                      <Badge
                        variant="secondary"
                        className="bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)]"
                      >
                        {t("statsSummary")
                          .replace("{keys}", String(convertResult.stats.keyCount))
                          .replace("{lines}", String(convertResult.stats.lineCount))
                          .replace("{bytes}", String(convertResult.stats.outputBytes))}
                      </Badge>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!convertResult.ok}
                      onClick={() =>
                        convertResult.ok && void handleCopy("converter", convertResult.output)
                      }
                    >
                      {copiedId === "converter" ? (
                        <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {copiedId === "converter" ? t("copiedBtn") : t("copyBtn")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!convertResult.ok}
                      onClick={() =>
                        convertResult.ok &&
                        handleDownloadText(convertResult.output, converterFilename)
                      }
                    >
                      <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {t("downloadBtn")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!convertResult.ok}
                      onClick={() => {
                        if (!convertResult.ok) return
                        const k8sFmt: K8sInputFormat =
                          targetFormat === "yaml" ||
                          targetFormat === "json" ||
                          targetFormat === "properties"
                            ? targetFormat
                            : "auto"
                        const payload =
                          k8sFmt === "auto"
                            ? convertConfig(sourceText, {
                                sourceFormat,
                                targetFormat: "yaml",
                                filename: sourceFilename,
                                inferTypes,
                                propertiesExpandDots: expandDots,
                              })
                            : null
                        handleSendToK8s(
                          payload && payload.ok ? payload.output : convertResult.output,
                          k8sFmt === "auto" ? "yaml" : k8sFmt,
                        )
                      }}
                    >
                      <Container className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {t("sendToK8sBtn")}
                    </Button>
                    <SendToMenu
                      value={convertResult.ok ? convertResult.output : ""}
                      source={t("sendSourceConverterOutput")}
                      filename={converterFilename}
                      disabled={!convertResult.ok}
                      compact
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                    {t("targetFormatLabel")}
                  </span>
                  <SegmentedControl
                    value={targetFormat}
                    onValueChange={(v) => setTargetFormat(v as ConfigFormat)}
                    aria-label={t("targetFormatLabel")}
                  >
                    {FORMAT_LIST.map((fmt) => (
                      <SegmentedControlItem key={fmt} value={fmt}>
                        {formatLabel(fmt, t)}
                      </SegmentedControlItem>
                    ))}
                  </SegmentedControl>
                </div>
              </CardHeader>

              <CardContent className="flex flex-1 flex-col gap-3 p-4">
                <pre
                  data-testid="converter-output"
                  className="min-h-[340px] flex-1 overflow-auto rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] p-3.5 font-mono text-[13px] leading-6 text-[var(--md-sys-color-on-surface)]"
                >
                  {convertResult.ok ? convertResult.output : ""}
                </pre>

                {convertResult.ok && convertResult.warnings.length > 0 && (
                  <div
                    data-testid="converter-warnings"
                    className="rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-md-tertiary-container/40 p-3.5"
                  >
                    <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--md-sys-color-on-tertiary-container)]">
                      <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                      {t("warningsTitle").replace("{count}", String(convertResult.warnings.length))}
                    </div>
                    <ul className="space-y-1 text-xs text-[var(--md-sys-color-on-surface)]">
                      {convertResult.warnings.map((w, idx) => (
                        <li key={`${w.code}-${w.path ?? idx}`} className="flex items-start gap-1.5">
                          <span aria-hidden="true">•</span>
                          <span>{formatWarningText(w, t)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* ================================================================ */}
        {/* TAB 2: .env Comment-Preserving Safe Redaction & Dual-Env Diff    */}
        {/* ================================================================ */}
        <TabsContent value="env" className="mt-0 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-4 py-3">
            <SegmentedControl
              value={envSubMode}
              onValueChange={(v) => setEnvSubMode(v as EnvSubMode)}
              aria-label={t("tabEnvStudio")}
            >
              <SegmentedControlItem value="redact">{t("envSubRedact")}</SegmentedControlItem>
              <SegmentedControlItem value="diff">{t("envSubDiff")}</SegmentedControlItem>
            </SegmentedControl>

            {envSubMode === "redact" ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  ioTaskSeqRef.current += 1
                  setFileError(null)
                  setEnvSourceText(ENV_SAMPLE_SOURCE)
                }}
              >
                <Sparkles className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                {t("envLoadSample")}
              </Button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    ioTaskSeqRef.current += 1
                    setFileError(null)
                    setEnvBaseText(ENV_DIFF_SAMPLE_BASE)
                    setEnvTargetText(ENV_DIFF_SAMPLE_TARGET)
                  }}
                >
                  <Sparkles className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  {t("envDiffLoadSample")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    ioTaskSeqRef.current += 1
                    setFileError(null)
                    const prevBase = envBaseText
                    setEnvBaseText(envTargetText)
                    setEnvTargetText(prevBase)
                  }}
                >
                  <ArrowLeftRight className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  {t("envDiffSwapBtn")}
                </Button>
              </div>
            )}
          </div>

          {envSubMode === "redact" ? (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {/* Left: Source .env */}
              <Card
                className={cn(
                  "flex flex-col border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]",
                  isDragging && "border-[var(--md-sys-color-primary)] bg-md-primary-container/20",
                )}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={(e) => handleDropInto(e, "env-redact")}
              >
                <CardHeader className="flex flex-col gap-3 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-base font-semibold text-[var(--md-sys-color-on-surface)]">
                      {t("envSourceTitle")}
                    </CardTitle>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        ref={envFileInputRef}
                        type="file"
                        accept=".env,.example,.local,.txt,text/plain"
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          e.target.value = ""
                          if (file) void loadBlobIntoTarget(file, "env-redact")
                        }}
                        className="hidden"
                        aria-hidden="true"
                        tabIndex={-1}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => envFileInputRef.current?.click()}
                      >
                        <Upload className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        {t("uploadBtn")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handlePasteInto(setEnvSourceText)}
                      >
                        <Clipboard className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        {t("pasteBtn")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          ioTaskSeqRef.current += 1
                          setFileError(null)
                          setEnvSourceText("")
                        }}
                        disabled={envSourceText.length === 0}
                        aria-label={t("clearBtn")}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>

                  {/* Redaction Mode Controls */}
                  <div className="flex flex-col gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                        {t("envRedactModeLabel")}
                      </span>
                      <SegmentedControl
                        value={envRedactMode}
                        onValueChange={(v) => setEnvRedactMode(v as EnvRedactMode)}
                        aria-label={t("envRedactModeLabel")}
                      >
                        <SegmentedControlItem value="smart">
                          {t("envModeSmart")}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="clear">
                          {t("envModeClear")}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="typed">
                          {t("envModeTyped")}
                        </SegmentedControlItem>
                      </SegmentedControl>
                    </div>

                    <div className="flex flex-wrap items-center gap-4">
                      {envRedactMode === "smart" && (
                        <div className="flex items-center gap-2">
                          <Label
                            htmlFor="env-placeholder-input"
                            className="text-xs text-[var(--md-sys-color-on-surface-variant)]"
                          >
                            {t("envPlaceholderLabel")}
                          </Label>
                          <Input
                            id="env-placeholder-input"
                            aria-label={t("envPlaceholderAriaLabel")}
                            value={envPlaceholder}
                            onChange={(e) => setEnvPlaceholder(e.target.value)}
                            className="h-8 w-40 font-mono text-xs"
                          />
                        </div>
                      )}
                      <div className="flex items-center gap-2">
                        <Switch
                          id="opt-preserve-comments"
                          checked={envPreserveComments}
                          onCheckedChange={setEnvPreserveComments}
                        />
                        <Label htmlFor="opt-preserve-comments" className="cursor-pointer text-xs">
                          {t("envPreserveCommentsLabel")}
                        </Label>
                      </div>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="flex flex-1 flex-col gap-3 p-4">
                  <Label htmlFor={ENV_INPUT_ID} className="sr-only">
                    {t("envSourceAriaLabel")}
                  </Label>
                  <Textarea
                    id={ENV_INPUT_ID}
                    data-primary-input
                    aria-label={t("envSourceAriaLabel")}
                    value={envSourceText}
                    onChange={(e) => {
                      ioTaskSeqRef.current += 1
                      setFileError(null)
                      setEnvSourceText(e.target.value)
                    }}
                    placeholder={t("envSourcePlaceholder")}
                    spellCheck={false}
                    className="min-h-[340px] w-full resize-y rounded-2xl border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-[13px] leading-6 text-[var(--md-sys-color-on-surface)]"
                  />

                  {!envRedactResult.ok && (
                    <Alert variant="destructive">
                      <AlertCircle className="h-4 w-4" aria-hidden="true" />
                      <AlertTitle>{t("errorTitle")}</AlertTitle>
                      <AlertDescription>{t("err_inputTooLarge")}</AlertDescription>
                    </Alert>
                  )}
                </CardContent>
              </Card>

              {/* Right: Redacted Output & Security Audit */}
              <div className="flex flex-col gap-4">
                <Card className="flex flex-1 flex-col border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]">
                  <CardHeader className="flex flex-col gap-2 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle className="text-base font-semibold text-[var(--md-sys-color-on-surface)]">
                        {t("envOutputTitle")}
                      </CardTitle>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={!envRedactResult.ok || !envRedactResult.output}
                          onClick={() =>
                            envRedactResult.ok &&
                            void handleCopy("env-output", envRedactResult.output)
                          }
                        >
                          {copiedId === "env-output" ? (
                            <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          {copiedId === "env-output" ? t("copiedBtn") : t("copyBtn")}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={!envRedactResult.ok || !envRedactResult.output}
                          onClick={() =>
                            envRedactResult.ok &&
                            handleDownloadText(envRedactResult.output, ".env.example")
                          }
                        >
                          <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                          {t("downloadBtn")}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={envSourceText.trim().length === 0}
                          onClick={() => handleSendToK8s(envSourceText, "env")}
                        >
                          <Container className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                          {t("envSendToK8sBtn")}
                        </Button>
                        <SendToMenu
                          value={envRedactResult.ok ? envRedactResult.output : ""}
                          source={t("sendSourceEnvOutput")}
                          filename=".env.example"
                          disabled={!envRedactResult.ok || !envRedactResult.output}
                          compact
                        />
                      </div>
                    </div>

                    {envRedactResult.ok && (
                      <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("envStatsSummary")
                          .replace("{total}", String(envRedactResult.totalEntries))
                          .replace("{redacted}", String(envRedactResult.redactedKeys.length))
                          .replace("{preserved}", String(envRedactResult.preservedKeys.length))}
                      </p>
                    )}
                  </CardHeader>

                  <CardContent className="flex flex-1 flex-col gap-3 p-4">
                    <pre
                      data-testid="env-redacted-output"
                      className="min-h-[260px] flex-1 overflow-auto rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] p-3.5 font-mono text-[13px] leading-6 text-[var(--md-sys-color-on-surface)]"
                    >
                      {envRedactResult.ok ? envRedactResult.output : ""}
                    </pre>
                  </CardContent>
                </Card>

                {/* Security & Syntax Audit */}
                {envRedactResult.ok && (
                  <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]">
                    <CardHeader className="border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3">
                      <CardTitle className="flex items-center gap-2 text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                        <ShieldAlert className="h-4 w-4 text-[var(--md-sys-color-primary)]" aria-hidden="true" />
                        {t("envAuditTitle").replace(
                          "{count}",
                          String(envRedactResult.findings.length),
                        )}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="p-4">
                      {envRedactResult.findings.length === 0 ? (
                        <div className="flex items-center gap-2 rounded-xl bg-md-secondary-container/50 px-3 py-2.5 text-xs text-[var(--md-sys-color-on-secondary-container)]">
                          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{t("envAuditClean")}</span>
                        </div>
                      ) : (
                        <ul
                          data-testid="env-audit-list"
                          className="max-h-[220px] space-y-2 overflow-auto"
                        >
                          {envRedactResult.findings.map((finding, idx) => (
                            <li
                              key={`${finding.code}-${finding.line}-${idx}`}
                              className={cn(
                                "flex items-start gap-2 rounded-xl px-3 py-2 text-xs",
                                finding.severity === "error"
                                  ? "bg-md-error-container/70 text-[var(--md-sys-color-on-error-container)]"
                                  : "bg-md-tertiary-container/60 text-[var(--md-sys-color-on-tertiary-container)]",
                              )}
                            >
                              {finding.severity === "error" ? (
                                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              ) : (
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              )}
                              <span>{formatAuditText(finding, t)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </CardContent>
                  </Card>
                )}
              </div>
            </div>
          ) : (
            /* Dual-Environment .env Diff Sub-mode */
            <div className="flex flex-col gap-5">
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                {/* Base Env (Left) */}
                <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]">
                  <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3">
                    <CardTitle className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      {t("envDiffBaseTitle")}
                    </CardTitle>
                    <div className="flex items-center gap-1.5">
                      <input
                        ref={envBaseFileInputRef}
                        type="file"
                        accept=".env,.example,.local,.txt,text/plain"
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          e.target.value = ""
                          if (file) void loadBlobIntoTarget(file, "env-base")
                        }}
                        className="hidden"
                        aria-hidden="true"
                        tabIndex={-1}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => envBaseFileInputRef.current?.click()}
                      >
                        <Upload className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        {t("uploadBtn")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          ioTaskSeqRef.current += 1
                          setFileError(null)
                          setEnvBaseText("")
                        }}
                        disabled={envBaseText.length === 0}
                        aria-label={t("clearBtn")}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="p-4">
                    <Label htmlFor={ENV_DIFF_BASE_ID} className="sr-only">
                      {t("envDiffBaseAriaLabel")}
                    </Label>
                    <Textarea
                      id={ENV_DIFF_BASE_ID}
                      data-primary-input
                      aria-label={t("envDiffBaseAriaLabel")}
                      value={envBaseText}
                      onChange={(e) => {
                        ioTaskSeqRef.current += 1
                        setFileError(null)
                        setEnvBaseText(e.target.value)
                      }}
                      placeholder={t("envDiffBasePlaceholder")}
                      spellCheck={false}
                      className="min-h-[200px] w-full resize-y rounded-2xl border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-[13px] leading-6 text-[var(--md-sys-color-on-surface)]"
                    />
                  </CardContent>
                </Card>

                {/* Target Env (Right) */}
                <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]">
                  <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3">
                    <CardTitle className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      {t("envDiffTargetTitle")}
                    </CardTitle>
                    <div className="flex items-center gap-1.5">
                      <input
                        ref={envTargetFileInputRef}
                        type="file"
                        accept=".env,.example,.local,.txt,text/plain"
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          e.target.value = ""
                          if (file) void loadBlobIntoTarget(file, "env-target")
                        }}
                        className="hidden"
                        aria-hidden="true"
                        tabIndex={-1}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => envTargetFileInputRef.current?.click()}
                      >
                        <Upload className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        {t("uploadBtn")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          ioTaskSeqRef.current += 1
                          setFileError(null)
                          setEnvTargetText("")
                        }}
                        disabled={envTargetText.length === 0}
                        aria-label={t("clearBtn")}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="p-4">
                    <Label htmlFor={ENV_DIFF_TARGET_ID} className="sr-only">
                      {t("envDiffTargetAriaLabel")}
                    </Label>
                    <Textarea
                      id={ENV_DIFF_TARGET_ID}
                      aria-label={t("envDiffTargetAriaLabel")}
                      value={envTargetText}
                      onChange={(e) => {
                        ioTaskSeqRef.current += 1
                        setFileError(null)
                        setEnvTargetText(e.target.value)
                      }}
                      placeholder={t("envDiffTargetPlaceholder")}
                      spellCheck={false}
                      className="min-h-[200px] w-full resize-y rounded-2xl border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-[13px] leading-6 text-[var(--md-sys-color-on-surface)]"
                    />
                  </CardContent>
                </Card>
              </div>

              {/* Diff Results Card */}
              {envDiffResult.ok ? (
                <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]">
                  <CardHeader className="flex flex-col gap-3 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <GitCompareArrows
                          className="h-4 w-4 text-[var(--md-sys-color-primary)]"
                          aria-hidden="true"
                        />
                        <SegmentedControl
                          value={envDiffFilter}
                          onValueChange={(v) => setEnvDiffFilter(v as EnvDiffFilter)}
                          aria-label={t("envSubDiff")}
                        >
                          <SegmentedControlItem value="all">
                            {t("envDiffFilterAll")}
                          </SegmentedControlItem>
                          <SegmentedControlItem value="missing">
                            {t("envDiffFilterMissing").replace(
                              "{count}",
                              String(envDiffResult.counts.missing),
                            )}
                          </SegmentedControlItem>
                          <SegmentedControlItem value="extra">
                            {t("envDiffFilterExtra").replace(
                              "{count}",
                              String(envDiffResult.counts.extra),
                            )}
                          </SegmentedControlItem>
                          <SegmentedControlItem value="empty">
                            {t("envDiffFilterEmpty").replace(
                              "{count}",
                              String(envDiffResult.counts.empty),
                            )}
                          </SegmentedControlItem>
                          <SegmentedControlItem value="changed">
                            {t("envDiffFilterChanged").replace(
                              "{count}",
                              String(envDiffResult.counts.changed),
                            )}
                          </SegmentedControlItem>
                          <SegmentedControlItem value="unchanged">
                            {t("envDiffFilterUnchanged").replace(
                              "{count}",
                              String(envDiffResult.counts.unchanged),
                            )}
                          </SegmentedControlItem>
                        </SegmentedControl>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] px-2.5 py-1">
                          {envDiffShowValues ? (
                            <Eye className="h-3.5 w-3.5 text-[var(--md-sys-color-primary)]" aria-hidden="true" />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5 text-[var(--md-sys-color-on-surface-variant)]" aria-hidden="true" />
                          )}
                          <Switch
                            id="opt-diff-reveal-values"
                            checked={envDiffShowValues}
                            onCheckedChange={setEnvDiffShowValues}
                          />
                          <Label
                            htmlFor="opt-diff-reveal-values"
                            className="cursor-pointer text-xs"
                          >
                            {t("envDiffShowValuesLabel")}
                          </Label>
                        </div>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={!envDiffResult.missingPatch}
                          onClick={() =>
                            void handleCopy(
                              "env-patch",
                              envDiffResult.missingPatch,
                              t("envDiffCopyPatchSuccess"),
                            )
                          }
                        >
                          {copiedId === "env-patch" ? (
                            <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          {t("envDiffCopyPatchBtn")}
                        </Button>
                        <SendToMenu
                          value={envDiffResult.missingPatch}
                          source={t("sendSourceEnvPatch")}
                          filename="missing.env"
                          disabled={!envDiffResult.missingPatch}
                          compact
                        />
                      </div>
                    </div>
                    <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("envDiffMaskedHint")}
                    </p>
                  </CardHeader>

                  <CardContent className="flex flex-col gap-4 p-4">
                    {filteredDiffItems.length === 0 ? (
                      <p className="py-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                        {t("envDiffEmptyRows")}
                      </p>
                    ) : (
                      <div className="overflow-x-auto rounded-2xl border border-[var(--md-sys-color-outline-variant)]">
                        <table
                          data-testid="env-diff-table"
                          className="w-full border-collapse text-left text-xs"
                        >
                          <thead>
                            <tr className="border-b border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] text-[var(--md-sys-color-on-surface-variant)]">
                              <th className="px-3.5 py-2.5 font-semibold">{t("envDiffColKey")}</th>
                              <th className="px-3.5 py-2.5 font-semibold">
                                {t("envDiffColStatus")}
                              </th>
                              <th className="px-3.5 py-2.5 font-semibold">{t("envDiffColBase")}</th>
                              <th className="px-3.5 py-2.5 font-semibold">
                                {t("envDiffColTarget")}
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--md-sys-color-outline-variant)]">
                            {filteredDiffItems.map((item) => (
                              <tr
                                key={item.key}
                                className="hover:bg-[var(--md-sys-color-surface-container-lowest)]"
                              >
                                <td className="px-3.5 py-2.5 font-mono font-medium text-[var(--md-sys-color-on-surface)]">
                                  {item.key}
                                </td>
                                <td className="px-3.5 py-2.5">
                                  <Badge
                                    variant="secondary"
                                    className={diffStatusBadgeClass(item.status)}
                                  >
                                    {diffStatusLabel(item.status, t)}
                                  </Badge>
                                </td>
                                <td className="max-w-[280px] truncate px-3.5 py-2.5 font-mono text-[var(--md-sys-color-on-surface-variant)]">
                                  {envDiffShowValues
                                    ? (item.baseValue ?? "—")
                                    : item.baseMasked}
                                </td>
                                <td className="max-w-[280px] truncate px-3.5 py-2.5 font-mono text-[var(--md-sys-color-on-surface-variant)]">
                                  {envDiffShowValues
                                    ? (item.targetValue ?? "—")
                                    : item.targetMasked}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {envDiffResult.missingPatch && (
                      <div className="space-y-1.5">
                        <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                          {t("envDiffPatchTitle")}
                        </span>
                        <pre
                          data-testid="env-diff-patch"
                          className="overflow-auto rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] p-3 font-mono text-xs leading-5 text-[var(--md-sys-color-on-surface)]"
                        >
                          {envDiffResult.missingPatch}
                        </pre>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ) : (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" aria-hidden="true" />
                  <AlertTitle>{t("errorTitle")}</AlertTitle>
                  <AlertDescription>{t("err_inputTooLarge")}</AlertDescription>
                </Alert>
              )}
            </div>
          )}
        </TabsContent>

        {/* ================================================================ */}
        {/* TAB 3: Kubernetes ConfigMap & Secret Manifest Generator          */}
        {/* ================================================================ */}
        <TabsContent value="k8s" className="mt-0 flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Left: Source Config + K8s Metadata Controls */}
            <div className="flex flex-col gap-4">
              <Card
                className={cn(
                  "flex flex-col border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]",
                  isDragging && "border-[var(--md-sys-color-primary)] bg-md-primary-container/20",
                )}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={(e) => handleDropInto(e, "k8s")}
              >
                <CardHeader className="flex flex-col gap-3 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <CardTitle className="text-base font-semibold text-[var(--md-sys-color-on-surface)]">
                        {t("k8sInputTitle")}
                      </CardTitle>
                      {k8sResult.ok && (
                        <Badge
                          variant="secondary"
                          className="bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)]"
                        >
                          {t("k8sDetectedFormat").replace(
                            "{format}",
                            formatLabel(k8sResult.detectedFormat, t),
                          )}
                        </Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          ioTaskSeqRef.current += 1
                          setFileError(null)
                          setK8sInputText(K8S_SAMPLE_INPUT)
                          setK8sInputFormat("auto")
                        }}
                      >
                        <Sparkles className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        {t("k8sLoadSample")}
                      </Button>
                      <input
                        ref={k8sFileInputRef}
                        type="file"
                        accept={CONFIG_ACCEPT}
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          e.target.value = ""
                          if (file) void loadBlobIntoTarget(file, "k8s")
                        }}
                        className="hidden"
                        aria-hidden="true"
                        tabIndex={-1}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => k8sFileInputRef.current?.click()}
                      >
                        <Upload className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        {t("uploadBtn")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          void handlePasteInto(setK8sInputText, () => setK8sInputFormat("auto"))
                        }
                      >
                        <Clipboard className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        {t("pasteBtn")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          ioTaskSeqRef.current += 1
                          setFileError(null)
                          setK8sInputText("")
                        }}
                        disabled={k8sInputText.length === 0}
                        aria-label={t("clearBtn")}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                      {t("k8sInputFormatLabel")}
                    </span>
                    <SegmentedControl
                      value={k8sInputFormat}
                      onValueChange={(v) => setK8sInputFormat(v as K8sInputFormat)}
                      aria-label={t("k8sInputFormatLabel")}
                    >
                      <SegmentedControlItem value="auto">{t("formatAuto")}</SegmentedControlItem>
                      <SegmentedControlItem value="env">{t("k8sFormatEnv")}</SegmentedControlItem>
                      <SegmentedControlItem value="properties">
                        {t("formatProperties")}
                      </SegmentedControlItem>
                      <SegmentedControlItem value="yaml">{t("formatYaml")}</SegmentedControlItem>
                      <SegmentedControlItem value="json">{t("formatJson")}</SegmentedControlItem>
                    </SegmentedControl>
                  </div>
                </CardHeader>

                <CardContent className="flex flex-col gap-3 p-4">
                  <Label htmlFor={K8S_INPUT_ID} className="sr-only">
                    {t("k8sInputAriaLabel")}
                  </Label>
                  <Textarea
                    id={K8S_INPUT_ID}
                    data-primary-input
                    aria-label={t("k8sInputAriaLabel")}
                    value={k8sInputText}
                    onChange={(e) => {
                      ioTaskSeqRef.current += 1
                      setFileError(null)
                      setK8sInputText(e.target.value)
                    }}
                    placeholder={t("k8sInputPlaceholder")}
                    spellCheck={false}
                    className="min-h-[220px] w-full resize-y rounded-2xl border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-[13px] leading-6 text-[var(--md-sys-color-on-surface)]"
                  />

                  {!k8sResult.ok && k8sResult.code !== "emptyInput" && (
                    <Alert variant="destructive">
                      <AlertCircle className="h-4 w-4" aria-hidden="true" />
                      <AlertTitle>{t("errorTitle")}</AlertTitle>
                      <AlertDescription className="space-y-2">
                        <p>{formatErrorText(k8sResult.code, k8sResult.message, t)}</p>
                        {k8sResult.location && (
                          <ErrorLocation
                            location={k8sResult.location}
                            targetId={K8S_INPUT_ID}
                          />
                        )}
                      </AlertDescription>
                    </Alert>
                  )}
                </CardContent>
              </Card>

              {/* K8s Options & Metadata */}
              <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]">
                <CardHeader className="border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3">
                  <CardTitle className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("k8sMetaTitle")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-4 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                      {t("k8sModeLabel")}
                    </span>
                    <SegmentedControl
                      value={k8sMode}
                      onValueChange={(v) => setK8sMode(v as K8sOutputMode)}
                      aria-label={t("k8sModeLabel")}
                    >
                      <SegmentedControlItem value="auto-split">
                        {t("k8sModeAutoSplit")}
                      </SegmentedControlItem>
                      <SegmentedControlItem value="configmap">
                        {t("k8sModeConfigMap")}
                      </SegmentedControlItem>
                      <SegmentedControlItem value="secret">
                        {t("k8sModeSecret")}
                      </SegmentedControlItem>
                    </SegmentedControl>
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    {k8sMode !== "configmap" && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                          {t("k8sSecretEncodingLabel")}
                        </span>
                        <SegmentedControl
                          value={k8sSecretEncoding}
                          onValueChange={(v) => setK8sSecretEncoding(v as K8sSecretEncoding)}
                          aria-label={t("k8sSecretEncodingLabel")}
                        >
                          <SegmentedControlItem value="base64">
                            {t("k8sSecretBase64")}
                          </SegmentedControlItem>
                          <SegmentedControlItem value="stringData">
                            {t("k8sSecretPlain")}
                          </SegmentedControlItem>
                        </SegmentedControl>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                        {t("k8sKeyStyleLabel")}
                      </span>
                      <SegmentedControl
                        value={k8sKeyStyle}
                        onValueChange={(v) => setK8sKeyStyle(v as K8sKeyStyle)}
                        aria-label={t("k8sKeyStyleLabel")}
                      >
                        <SegmentedControlItem value="preserve">
                          {t("k8sKeyPreserve")}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="upper-snake">
                          {t("k8sKeyUpperSnake")}
                        </SegmentedControlItem>
                      </SegmentedControl>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="k8s-meta-name" className="text-xs">
                        {t("k8sNameLabel")}
                      </Label>
                      <Input
                        id="k8s-meta-name"
                        value={k8sName}
                        onChange={(e) => setK8sName(e.target.value)}
                        placeholder={t("k8sNamePlaceholder")}
                        className="font-mono text-xs"
                      />
                      {k8sNameTrimmed.length > 0 &&
                        (k8sNameValid ? (
                          <p className="text-[11px] text-[var(--md-sys-color-primary)]">
                            {t("k8sNameValid")}
                          </p>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--md-sys-color-error)]">
                            <span>
                              {t("k8sNameInvalid").replace("{suggested}", k8sSuggestedName)}
                            </span>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-6 px-2 text-[11px]"
                              onClick={() => setK8sName(k8sSuggestedName)}
                            >
                              {t("k8sNameFixBtn")}
                            </Button>
                          </div>
                        ))}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="k8s-meta-namespace" className="text-xs">
                        {t("k8sNamespaceLabel")}
                      </Label>
                      <Input
                        id="k8s-meta-namespace"
                        value={k8sNamespace}
                        onChange={(e) => setK8sNamespace(e.target.value)}
                        placeholder={t("k8sNamespacePlaceholder")}
                        className="font-mono text-xs"
                      />
                      {!k8sNamespaceValid && (
                        <p className="text-[11px] text-[var(--md-sys-color-error)]">
                          {t("k8sNamespaceInvalid").replace("{suggested}", k8sSuggestedNamespace)}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="k8s-meta-labels" className="text-xs">
                      {t("k8sLabelsLabel")}
                    </Label>
                    <Input
                      id="k8s-meta-labels"
                      value={k8sLabelsText}
                      onChange={(e) => setK8sLabelsText(e.target.value)}
                      placeholder={t("k8sLabelsPlaceholder")}
                      className="font-mono text-xs"
                    />
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Right: Generated Kubernetes YAML Output */}
            <Card className="flex flex-col border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]">
              <CardHeader className="flex flex-col gap-2 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-base font-semibold text-[var(--md-sys-color-on-surface)]">
                      {t("k8sOutputTitle")}
                    </CardTitle>
                    {k8sResult.ok && (
                      <Badge
                        variant="secondary"
                        data-testid="k8s-summary-badge"
                        className="bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]"
                      >
                        {t("k8sSummarySplit")
                          .replace("{cm}", String(k8sResult.configMapKeys.length))
                          .replace("{sec}", String(k8sResult.secretKeys.length))}
                      </Badge>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!k8sResult.ok}
                      onClick={() => k8sResult.ok && void handleCopy("k8s-yaml", k8sResult.yaml)}
                    >
                      {copiedId === "k8s-yaml" ? (
                        <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {copiedId === "k8s-yaml" ? t("copiedBtn") : t("copyBtn")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!k8sResult.ok}
                      onClick={() =>
                        k8sResult.ok && handleDownloadText(k8sResult.yaml, k8sFilename)
                      }
                    >
                      <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {t("downloadBtn")}
                    </Button>
                    <SendToMenu
                      value={k8sResult.ok ? k8sResult.yaml : ""}
                      source={t("sendSourceK8sOutput")}
                      filename={k8sFilename}
                      disabled={!k8sResult.ok}
                      compact
                    />
                  </div>
                </div>
              </CardHeader>

              <CardContent className="flex flex-1 flex-col gap-3 p-4">
                <pre
                  data-testid="k8s-yaml-output"
                  className="min-h-[380px] flex-1 overflow-auto rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] p-3.5 font-mono text-[13px] leading-6 text-[var(--md-sys-color-on-surface)]"
                >
                  {k8sResult.ok ? k8sResult.yaml : ""}
                </pre>

                {k8sResult.ok && k8sResult.warnings.length > 0 && (
                  <div
                    data-testid="k8s-warnings"
                    className="rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-md-tertiary-container/40 p-3.5"
                  >
                    <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--md-sys-color-on-tertiary-container)]">
                      <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                      {t("warningsTitle").replace("{count}", String(k8sResult.warnings.length))}
                    </div>
                    <ul className="space-y-1 text-xs text-[var(--md-sys-color-on-surface)]">
                      {k8sResult.warnings.map((w, idx) => (
                        <li key={`${w.code}-${w.path ?? idx}`} className="flex items-start gap-1.5">
                          <span aria-hidden="true">•</span>
                          <span>{formatWarningText(w, t)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
