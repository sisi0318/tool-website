"use client"

import type React from "react"
import Link from "next/link"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertCircle,
  Braces,
  Check,
  Clipboard,
  Code2,
  Copy,
  Download,
  FileCode2,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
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
  DEFAULT_GENERATOR_OPTIONS,
  generateTypesFromInput,
  JSON_TO_TYPES_LIMITS,
  JSON_TO_TYPES_PRESETS,
  sanitizeRootName,
  type InputMode,
  type JvmStyle,
  type PresetId,
  type PythonStyle,
  type TargetLanguage,
  type TypeScriptKind,
} from "@/lib/json-to-types-tools"
import { downloadBlob } from "@/lib/object-url"
import { readTextFile, TextFileError } from "@/lib/text-file"
import { transferText } from "@/lib/tool-transfer"
import { zhJsonToTypes } from "@/lib/translations/zh-namespaces/jsonToTypes"
import { cn } from "@/lib/utils"

const INPUT_EDITOR_ID = "json-to-types-source"
const ROOT_NAME_INPUT_ID = "json-to-types-root-name"
const ACCEPTED_FILE_TYPES = ".json,.jsonl,.ndjson,.schema,.txt,application/json,text/plain"

const LANGUAGE_TABS: Array<{ value: TargetLanguage; labelKey: string }> = [
  { value: "typescript", labelKey: "langTypeScript" },
  { value: "zod", labelKey: "langZod" },
  { value: "go", labelKey: "langGo" },
  { value: "rust", labelKey: "langRust" },
  { value: "python", labelKey: "langPython" },
  { value: "java-kotlin", labelKey: "langJavaKotlin" },
]

export default function JsonToTypesPage() {
  const t = useTranslations("jsonToTypes", zhJsonToTypes)
  const tc = useTranslations("common")
  const { toast } = useToast()

  const defaultPreset = JSON_TO_TYPES_PRESETS["ecommerce-order"]
  const [sourceText, setSourceText] = useState<string>(defaultPreset.content)
  const [rootNameInput, setRootNameInput] = useState<string>(defaultPreset.rootName)
  const [inputMode, setInputMode] = useState<InputMode>(defaultPreset.inputMode)
  const [language, setLanguage] = useState<TargetLanguage>(DEFAULT_GENERATOR_OPTIONS.language)

  const [inferStringFormats, setInferStringFormats] = useState<boolean>(
    DEFAULT_GENERATOR_OPTIONS.inferStringFormats,
  )
  const [extractNestedTypes, setExtractNestedTypes] = useState<boolean>(
    DEFAULT_GENERATOR_OPTIONS.extractNestedTypes,
  )
  const [tsKind, setTsKind] = useState<TypeScriptKind>(DEFAULT_GENERATOR_OPTIONS.tsKind)
  const [tsExport, setTsExport] = useState<boolean>(DEFAULT_GENERATOR_OPTIONS.tsExport)
  const [tsReadonly, setTsReadonly] = useState<boolean>(DEFAULT_GENERATOR_OPTIONS.tsReadonly)
  const [goOmitEmpty, setGoOmitEmpty] = useState<boolean>(DEFAULT_GENERATOR_OPTIONS.goOmitEmpty)
  const [rustSerdeDefault, setRustSerdeDefault] = useState<boolean>(
    DEFAULT_GENERATOR_OPTIONS.rustSerdeDefault,
  )
  const [pythonStyle, setPythonStyle] = useState<PythonStyle>(DEFAULT_GENERATOR_OPTIONS.pythonStyle)
  const [jvmStyle, setJvmStyle] = useState<JvmStyle>(DEFAULT_GENERATOR_OPTIONS.jvmStyle)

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

  const normalizedRootName = useMemo(() => sanitizeRootName(rootNameInput), [rootNameInput])

  const applyIncomingText = useCallback((nextText: string, nextRoot?: string) => {
    ioTaskSeqRef.current += 1
    setFileError(null)
    setSourceText(nextText)
    setInputMode("auto")
    if (nextRoot) {
      setRootNameInput(nextRoot)
    }
  }, [])

  const handleLoadFile = useCallback(
    async (file: Blob, fileName?: string) => {
      const seq = ++ioTaskSeqRef.current
      setFileError(null)
      try {
        const text = await readTextFile(file, JSON_TO_TYPES_LIMITS.maxInputBytes)
        if (ioTaskSeqRef.current !== seq) return
        setSourceText(text)
        setInputMode("auto")
        const rawName = fileName ?? (file instanceof File ? file.name : "")
        if (rawName) {
          const stem = rawName.replace(/\.(?:schema\.)?(?:json|jsonl|ndjson|txt)$/i, "")
          if (stem.trim().length > 0) {
            setRootNameInput(sanitizeRootName(stem))
          }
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
    [t],
  )

  useIncomingInput((transfer) => {
    const raw = transfer.value
    if (typeof Blob !== "undefined" && raw instanceof Blob) {
      void handleLoadFile(raw, raw instanceof File ? raw.name : undefined)
      return
    }
    const text = transferText(raw)
    if (text !== null) {
      applyIncomingText(text)
    }
  })

  const result = useMemo(
    () =>
      generateTypesFromInput(sourceText, {
        rootName: rootNameInput,
        inputMode,
        language,
        inferStringFormats,
        extractNestedTypes,
        tsKind,
        tsExport,
        tsReadonly,
        goOmitEmpty,
        rustSerdeDefault,
        pythonStyle,
        jvmStyle,
      }),
    [
      sourceText,
      rootNameInput,
      inputMode,
      language,
      inferStringFormats,
      extractNestedTypes,
      tsKind,
      tsExport,
      tsReadonly,
      goOmitEmpty,
      rustSerdeDefault,
      pythonStyle,
      jvmStyle,
    ],
  )

  const handleSelectPreset = (presetId: PresetId) => {
    ioTaskSeqRef.current += 1
    setFileError(null)
    const preset = JSON_TO_TYPES_PRESETS[presetId]
    setSourceText(preset.content)
    setRootNameInput(preset.rootName)
    setInputMode(preset.inputMode)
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

  const handleFormatJson = () => {
    try {
      const parsed = JSON.parse(sourceText)
      setSourceText(JSON.stringify(parsed, null, 2))
      setFileError(null)
      toast({ title: t("formatSuccess") })
    } catch {
      toast({ title: t("formatFailed"), variant: "destructive" })
    }
  }

  const handleAppendSample = () => {
    setFileError(null)
    setInputMode("multi-json")
    const trimmed = sourceText.trimEnd()
    const separator = trimmed.length > 0 ? "\n---\n" : ""
    const stub = '{\n  "id": 2\n}'
    setSourceText(`${trimmed}${separator}${stub}`)
    toast({ title: t("sampleAppended") })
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
    if (file) void handleLoadFile(file, file.name)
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
    if (file) void handleLoadFile(file, file.name)
  }

  const detectedLabel = useMemo(() => {
    if (!result.ok) return null
    if (result.summary.detectedKind === "schema") {
      return t("detectedSchema").replace("{defs}", String(result.summary.defsCount))
    }
    if (result.summary.detectedKind === "multi-json") {
      return t("detectedMultiJson").replace("{count}", String(result.summary.sampleCount))
    }
    return t("detectedJson")
  }, [result, t])

  const showMultiSampleHint =
    inputMode === "multi-json" || (result.ok && result.summary.detectedKind === "multi-json")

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
            <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs text-[var(--md-sys-color-on-surface-variant)]">
              <span>{t("jsonSchemaLinkHint")}</span>
              <Link
                href="/tools/json-schema"
                className="inline-flex items-center gap-1 font-medium text-[var(--md-sys-color-primary)] underline-offset-4 hover:underline"
              >
                <Braces className="h-3.5 w-3.5" aria-hidden="true" />
                {t("jsonSchemaLinkAction")}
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
            onClick={() => handleSelectPreset("ecommerce-order")}
          >
            {t("presetEcommerce")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => handleSelectPreset("multi-sample-api")}
          >
            {t("presetMultiSample")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => handleSelectPreset("json-schema-defs")}
          >
            {t("presetJsonSchema")}
          </Button>
        </div>
      </div>

      {/* Global Controls Strip: Root Type Name + Input Mode */}
      <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
        <CardContent className="flex flex-col gap-4 p-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex flex-col gap-1.5 sm:min-w-[260px] lg:max-w-xs">
            <div className="flex items-center justify-between gap-2">
              <Label
                htmlFor={ROOT_NAME_INPUT_ID}
                className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]"
              >
                {t("rootNameLabel")}
              </Label>
              {rootNameInput.trim() !== normalizedRootName && (
                <span className="rounded-full bg-[var(--md-sys-color-tertiary-container)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--md-sys-color-on-tertiary-container)]">
                  {t("rootNameNormalized").replace("{name}", normalizedRootName)}
                </span>
              )}
            </div>
            <Input
              id={ROOT_NAME_INPUT_ID}
              value={rootNameInput}
              onChange={(event) => setRootNameInput(event.target.value)}
              placeholder={t("rootNamePlaceholder")}
              spellCheck={false}
              className="font-mono text-sm"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
              {t("inputModeLabel")}
            </span>
            <SegmentedControl
              value={inputMode}
              onValueChange={(val) => setInputMode(val as InputMode)}
              aria-label={t("inputModeLabel")}
            >
              <SegmentedControlItem value="auto">{t("modeAuto")}</SegmentedControlItem>
              <SegmentedControlItem value="json">{t("modeJson")}</SegmentedControlItem>
              <SegmentedControlItem value="multi-json">{t("modeMultiJson")}</SegmentedControlItem>
              <SegmentedControlItem value="schema">{t("modeSchema")}</SegmentedControlItem>
            </SegmentedControl>
          </div>
        </CardContent>
      </Card>

      {/* Main Two-Column Workbench */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Left Panel: Source JSON / Multi-Sample / JSON Schema */}
        <Card
          className={cn(
            "flex flex-col border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] transition-colors",
            isDraggingFile && "border-[var(--md-sys-color-primary)] bg-md-primary-container/20",
          )}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <CardHeader className="flex flex-col gap-3 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-base font-semibold text-[var(--md-sys-color-on-surface)]">
                {t("sourceTitle")}
              </CardTitle>
              {detectedLabel && (
                <Badge
                  variant="secondary"
                  className="bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)]"
                >
                  {detectedLabel}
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
                variant="outline"
                size="sm"
                onClick={handleFormatJson}
                disabled={sourceText.trim().length === 0}
              >
                <Wand2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                {t("formatBtn")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleAppendSample}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                {t("addSampleBtn")}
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
                filename="input.json"
                disabled={sourceText.trim().length === 0}
                compact
              />
            </div>
          </CardHeader>

          <CardContent className="flex flex-1 flex-col gap-3 p-4">
            {showMultiSampleHint && (
              <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-3 py-2 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                {t("multiSampleHint")}
              </div>
            )}

            <div className="relative flex-1">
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
                className="min-h-[420px] h-full w-full resize-y rounded-2xl border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-[13px] leading-6 text-[var(--md-sys-color-on-surface)]"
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
                <AlertTitle className="flex flex-wrap items-center gap-2">
                  <span>{t(`errorTitle_${result.error.code}`)}</span>
                  {result.error.sampleIndex !== undefined && (
                    <Badge
                      variant="secondary"
                      className="bg-[var(--md-sys-color-surface)] text-[var(--md-sys-color-on-surface)]"
                    >
                      {t("errorSampleBadge").replace("{index}", String(result.error.sampleIndex))}
                    </Badge>
                  )}
                </AlertTitle>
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

        {/* Right Panel: Target Language Tabs, Options, Generated Code */}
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
                  {t("downloadBtn").replace("{ext}", result.ok ? result.summary.extension : ".ts")}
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

            {/* 6-Language Tabs */}
            <Tabs value={language} onValueChange={(v) => setLanguage(v as TargetLanguage)}>
              <TabsList
                aria-label={t("langLabel")}
                className="grid h-auto w-full grid-cols-3 gap-1 bg-[var(--md-sys-color-surface-container)] p-1 sm:grid-cols-6"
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

            {/* Language-specific Options Strip */}
            <div
              role="region"
              aria-label={t("optionsTitle")}
              className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-3 py-2.5 text-xs"
            >
              {language === "typescript" && (
                <>
                  <div className="flex items-center gap-2">
                    <span className="text-[var(--md-sys-color-on-surface-variant)]">
                      {t("optTsKindLabel")}
                    </span>
                    <SegmentedControl
                      value={tsKind}
                      onValueChange={(v) => setTsKind(v as TypeScriptKind)}
                      aria-label={t("optTsKindLabel")}
                    >
                      <SegmentedControlItem value="interface">
                        {t("optTsInterface")}
                      </SegmentedControlItem>
                      <SegmentedControlItem value="type">{t("optTsType")}</SegmentedControlItem>
                    </SegmentedControl>
                  </div>
                  <label className="flex cursor-pointer items-center gap-2">
                    <Switch checked={tsExport} onCheckedChange={setTsExport} />
                    <span>{t("optTsExport")}</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <Switch checked={tsReadonly} onCheckedChange={setTsReadonly} />
                    <span>{t("optTsReadonly")}</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <Switch
                      checked={extractNestedTypes}
                      onCheckedChange={setExtractNestedTypes}
                    />
                    <span>{t("optExtractNested")}</span>
                  </label>
                </>
              )}

              {language === "zod" && (
                <>
                  <label className="flex cursor-pointer items-center gap-2">
                    <Switch checked={tsExport} onCheckedChange={setTsExport} />
                    <span>{t("optTsExport")}</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <Switch
                      checked={extractNestedTypes}
                      onCheckedChange={setExtractNestedTypes}
                    />
                    <span>{t("optExtractNested")}</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <Switch
                      checked={inferStringFormats}
                      onCheckedChange={setInferStringFormats}
                    />
                    <span>{t("optInferFormats")}</span>
                  </label>
                </>
              )}

              {language === "go" && (
                <label className="flex cursor-pointer items-center gap-2">
                  <Switch checked={goOmitEmpty} onCheckedChange={setGoOmitEmpty} />
                  <span>{t("optGoOmitEmpty")}</span>
                </label>
              )}

              {language === "rust" && (
                <label className="flex cursor-pointer items-center gap-2">
                  <Switch checked={rustSerdeDefault} onCheckedChange={setRustSerdeDefault} />
                  <span>{t("optRustSerdeDefault")}</span>
                </label>
              )}

              {language === "python" && (
                <div className="flex items-center gap-2">
                  <span className="text-[var(--md-sys-color-on-surface-variant)]">
                    {t("optPythonStyleLabel")}
                  </span>
                  <SegmentedControl
                    value={pythonStyle}
                    onValueChange={(v) => setPythonStyle(v as PythonStyle)}
                    aria-label={t("optPythonStyleLabel")}
                  >
                    <SegmentedControlItem value="pydantic">
                      {t("optPythonPydantic")}
                    </SegmentedControlItem>
                    <SegmentedControlItem value="typeddict">
                      {t("optPythonTypedDict")}
                    </SegmentedControlItem>
                  </SegmentedControl>
                </div>
              )}

              {language === "java-kotlin" && (
                <div className="flex items-center gap-2">
                  <span className="text-[var(--md-sys-color-on-surface-variant)]">
                    {t("optJvmStyleLabel")}
                  </span>
                  <SegmentedControl
                    value={jvmStyle}
                    onValueChange={(v) => setJvmStyle(v as JvmStyle)}
                    aria-label={t("optJvmStyleLabel")}
                  >
                    <SegmentedControlItem value="java">{t("optJvmJava")}</SegmentedControlItem>
                    <SegmentedControlItem value="kotlin">{t("optJvmKotlin")}</SegmentedControlItem>
                  </SegmentedControl>
                </div>
              )}

              {language !== "zod" && (
                <label className="flex cursor-pointer items-center gap-2">
                  <Switch
                    checked={inferStringFormats}
                    onCheckedChange={setInferStringFormats}
                  />
                  <span>{t("optInferFormats")}</span>
                </label>
              )}
            </div>
          </CardHeader>

          <CardContent className="flex flex-1 flex-col gap-3 p-4">
            {result.ok ? (
              <>
                {/* Code Output Block */}
                <div className="flex-1 overflow-auto rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-4">
                  <pre
                    data-testid="generated-code-output"
                    className="min-h-[380px] whitespace-pre font-mono text-[13px] leading-6 text-[var(--md-sys-color-on-surface)]"
                  >
                    <code>{result.code}</code>
                  </pre>
                </div>

                {/* Summary Metadata Strip */}
                <div className="flex flex-col gap-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-3 py-2.5 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant="secondary"
                      className="bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]"
                    >
                      {t("statsTypes").replace("{count}", String(result.summary.namedTypes.length))}
                    </Badge>
                    <Badge
                      variant="outline"
                      className="border-[var(--md-sys-color-outline-variant)]"
                    >
                      {t("statsLines").replace("{count}", String(result.summary.lineCount))}
                    </Badge>
                    <Badge
                      variant="outline"
                      className="border-[var(--md-sys-color-outline-variant)]"
                    >
                      {t("statsOptional").replace(
                        "{count}",
                        String(result.summary.optionalFieldCount),
                      )}
                    </Badge>
                    <Badge
                      variant="outline"
                      className="border-[var(--md-sys-color-outline-variant)]"
                    >
                      {t("statsNullable").replace(
                        "{count}",
                        String(result.summary.nullableFieldCount),
                      )}
                    </Badge>
                    {result.summary.detectedFormats.length > 0 && (
                      <Badge
                        variant="outline"
                        className="border-[var(--md-sys-color-outline-variant)]"
                      >
                        {t("statsFormats").replace(
                          "{formats}",
                          result.summary.detectedFormats.join(", "),
                        )}
                      </Badge>
                    )}
                  </div>

                  {result.summary.namedTypes.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-[var(--md-sys-color-on-surface-variant)]">
                        {t("extractedTypesLabel")}:
                      </span>
                      {result.summary.namedTypes.map((name) => (
                        <code
                          key={name}
                          className="rounded-md bg-[var(--md-sys-color-surface)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--md-sys-color-on-surface)]"
                        >
                          {name}
                        </code>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex min-h-[400px] flex-1 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-6 text-center">
                <FileCode2
                  className="h-10 w-10 text-md-on-surface-variant/60"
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
