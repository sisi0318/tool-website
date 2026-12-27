"use client"

import type React from "react"
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertCircle,
  ArrowLeftRight,
  BarChart3,
  Check,
  Clipboard,
  Copy,
  Download,
  FileCode2,
  FileText,
  GitCompareArrows,
  RotateCcw,
  ShieldCheck,
  Sparkles,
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
import { Textarea } from "@/components/ui/textarea"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useOpenInTool } from "@/hooks/use-open-in-tool"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  buildPairedDiffRows,
  CJK_POLISHER_LIMITS,
  CJK_POLISHER_PRESETS,
  CJK_POLISHER_SAMPLES,
  CjkPolisherError,
  DEFAULT_CJK_POLISHER_OPTIONS,
  getUtf8ByteLength,
  polishCjkText,
  type CjkPolisherOptions,
  type CjkPolisherPresetId,
  type CjkPolisherSampleId,
  type InlineDiffSpan,
  type PolishResult,
  type QuoteStyle,
} from "@/lib/cjk-text-polisher-tools"
import { downloadBlob } from "@/lib/object-url"
import { unifiedDiff } from "@/lib/text-diff"
import { readTextFile, TextFileError } from "@/lib/text-file"
import { transferText } from "@/lib/tool-transfer"
import { zhCjkTextPolisher } from "@/lib/translations/zh-namespaces/cjkTextPolisher"
import { cn } from "@/lib/utils"

type ResultViewMode = "output" | "diff"

const SOURCE_TEXTAREA_ID = "cjk-polisher-source-input"
const ACCEPTED_FILES = ".txt,.md,.markdown,.mdx,text/plain,text/markdown"

function detectActivePreset(options: CjkPolisherOptions): CjkPolisherPresetId | null {
  for (const presetId of ["markdown", "pdf-ocr", "copywriting"] as const) {
    const preset = CJK_POLISHER_PRESETS[presetId]
    const keys = Object.keys(preset) as Array<keyof CjkPolisherOptions>
    if (keys.every((k) => options[k] === preset[k])) {
      return presetId
    }
  }
  return null
}

function renderInlineSpans(spans: InlineDiffSpan[], variant: "old" | "new") {
  return spans.map((span, idx) => {
    if (span.type === "unchanged") {
      return <span key={idx}>{span.text}</span>
    }
    const isWhitespaceOnly = /^[ \t]+$/.test(span.text)
    const highlightClass =
      variant === "new"
        ? "rounded-sm bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] px-0.5 font-medium"
        : "rounded-sm bg-[var(--md-sys-color-error)] text-[var(--md-sys-color-on-error)] px-0.5 line-through"
    return (
      <span key={idx} className={highlightClass}>
        {isWhitespaceOnly ? span.text.replace(/ /g, "·") : span.text}
      </span>
    )
  })
}

export default function CjkTextPolisherPage() {
  const t = useTranslations("cjkTextPolisher", zhCjkTextPolisher)
  const tc = useTranslations("common")
  const { toast } = useToast()
  const runtimeParams = useToolRuntimeParams()
  const openInTool = useOpenInTool()

  const [inputText, setInputText] = useState<string>(CJK_POLISHER_SAMPLES.markdown.content)
  const [sourceFilename, setSourceFilename] = useState<string>(CJK_POLISHER_SAMPLES.markdown.filename)
  const [options, setOptions] = useState<CjkPolisherOptions>({ ...DEFAULT_CJK_POLISHER_OPTIONS })
  const [viewMode, setViewMode] = useState<ResultViewMode>("output")
  const [showLineNumbers, setShowLineNumbers] = useState<boolean>(true)
  const [onlyChangedLines, setOnlyChangedLines] = useState<boolean>(false)
  const [ioError, setIoError] = useState<string | null>(null)
  const [isDragging, setIsDragging] = useState<boolean>(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const ioTaskSeqRef = useRef(0)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Deep link handling via useToolRuntimeParams (?feature=polish | pdf-unwrap | diff)
  useEffect(() => {
    const feature = runtimeParams?.feature?.toLowerCase()
    if (feature === "pdf-unwrap") {
      setOptions({ ...CJK_POLISHER_PRESETS["pdf-ocr"] })
      setViewMode("output")
    } else if (feature === "diff") {
      setViewMode("diff")
    } else if (feature === "polish") {
      setOptions({ ...CJK_POLISHER_PRESETS.markdown })
      setViewMode("output")
    }
  }, [runtimeParams?.feature])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      ioTaskSeqRef.current += 1
    }
  }, [])

  const loadBlob = useCallback(
    async (blob: Blob) => {
      const seq = ++ioTaskSeqRef.current
      setIoError(null)
      const filename = blob instanceof File && blob.name ? blob.name : "polished.md"
      if (blob.size > CJK_POLISHER_LIMITS.maxInputBytes) {
        setIoError(t("errorInputTooLarge"))
        return
      }
      try {
        const text = await readTextFile(blob, CJK_POLISHER_LIMITS.maxInputBytes)
        if (ioTaskSeqRef.current !== seq) return
        setInputText(text)
        setSourceFilename(filename)
      } catch (error) {
        if (ioTaskSeqRef.current !== seq) return
        if (error instanceof TextFileError) {
          setIoError(error.code === "tooLarge" ? t("errorInputTooLarge") : t("errorFileNotText"))
        } else {
          setIoError(t("errorFileReadFailed"))
        }
      }
    },
    [t],
  )

  useIncomingInput((transfer) => {
    const raw = transfer.value
    if (typeof Blob !== "undefined" && raw instanceof Blob) {
      void loadBlob(raw).catch(() => {
        setIoError(t("errorFileReadFailed"))
      })
      return
    }
    const text = transferText(raw)
    if (text !== null) {
      ioTaskSeqRef.current += 1
      if (getUtf8ByteLength(text) > CJK_POLISHER_LIMITS.maxInputBytes) {
        setIoError(t("errorInputTooLarge"))
        return
      }
      setIoError(null)
      setInputText(text)
      toast({ title: t("incomingLoadedNotice") })
    }
  })

  const deferredInput = useDeferredValue(inputText)

  const polishState = useMemo<{ result: PolishResult | null; error: string | null }>(() => {
    try {
      const result = polishCjkText(deferredInput, options)
      return { result, error: null }
    } catch (error) {
      if (error instanceof CjkPolisherError && error.code === "inputTooLarge") {
        return { result: null, error: t("errorInputTooLarge") }
      }
      return { result: null, error: t("errorFileReadFailed") }
    }
  }, [deferredInput, options, t])

  const diffData = useMemo(() => {
    if (viewMode !== "diff" || !polishState.result) return null
    return buildPairedDiffRows(polishState.result.normalizedInput, polishState.result.output)
  }, [viewMode, polishState.result])

  const unifiedDiffText = useMemo(() => {
    if (!diffData) return ""
    return unifiedDiff(diffData.diffLines, { oldName: "original", newName: "polished" })
  }, [diffData])

  const displayedDiffRows = useMemo(() => {
    if (!diffData) return []
    return onlyChangedLines ? diffData.rows.filter((r) => r.kind !== "unchanged") : diffData.rows
  }, [diffData, onlyChangedLines])

  const activePreset = useMemo(() => detectActivePreset(options), [options])

  const activeError = ioError ?? polishState.error
  const outputText = polishState.result?.output ?? ""
  const stats = polishState.result?.stats

  const updateOption = <K extends keyof CjkPolisherOptions>(key: K, value: CjkPolisherOptions[K]) => {
    setOptions((prev) => ({ ...prev, [key]: value }))
  }

  const applyPreset = (presetId: CjkPolisherPresetId) => {
    setOptions({ ...CJK_POLISHER_PRESETS[presetId] })
  }

  const loadSample = (sampleId: CjkPolisherSampleId) => {
    ioTaskSeqRef.current += 1
    const sample = CJK_POLISHER_SAMPLES[sampleId]
    setIoError(null)
    setInputText(sample.content)
    setSourceFilename(sample.filename)
    setOptions({ ...CJK_POLISHER_PRESETS[sample.preset] })
  }

  const handlePaste = async () => {
    const seq = ++ioTaskSeqRef.current
    try {
      const text = await navigator.clipboard.readText()
      if (ioTaskSeqRef.current !== seq) return
      if (text) {
        if (getUtf8ByteLength(text) > CJK_POLISHER_LIMITS.maxInputBytes) {
          setIoError(t("errorInputTooLarge"))
          return
        }
        setIoError(null)
        setInputText(text)
      }
    } catch {
      if (ioTaskSeqRef.current !== seq) return
      toast({ title: tc("pasteFailed"), variant: "destructive" })
    }
  }

  const handleCopy = async (id: string, text: string) => {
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
    toast({ title: t("copySuccess") })
  }

  const handleDownload = (ext: "txt" | "md") => {
    if (!outputText) return
    const stem = sourceFilename.replace(/\.[^.]+$/, "") || "polished"
    const filename = `${stem}-polished.${ext}`
    const mime = ext === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8"
    downloadBlob(new Blob([outputText], { type: mime }), filename)
    toast({ title: t("downloadSuccess").replace("{filename}", filename) })
  }

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (file) {
      void loadBlob(file).catch(() => {
        setIoError(t("errorFileReadFailed"))
      })
    }
  }

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setIsDragging(false)
    const file = event.dataTransfer.files?.[0]
    if (file) {
      void loadBlob(file).catch(() => {
        setIoError(t("errorFileReadFailed"))
      })
    }
  }

  const handleApplyOutputToInput = () => {
    if (!outputText) return
    ioTaskSeqRef.current += 1
    setIoError(null)
    setInputText(outputText)
    toast({ title: t("appliedToInputToast") })
  }

  const outputDownloadName = useMemo(() => {
    const stem = sourceFilename.replace(/\.[^.]+$/, "") || "polished"
    return sourceFilename.endsWith(".txt") ? `${stem}-polished.txt` : `${stem}-polished.md`
  }, [sourceFilename])

  const protectedDetailText = stats
    ? t("statProtectedDetail")
        .replace("{frontmatter}", String(stats.protectedBreakdown.frontmatter))
        .replace("{fencedCode}", String(stats.protectedBreakdown.fencedCode))
        .replace("{inlineCode}", String(stats.protectedBreakdown.inlineCode))
        .replace("{latex}", String(stats.protectedBreakdown.latex))
        .replace("{markdownLinks}", String(stats.protectedBreakdown.markdownLinks))
        .replace("{urlsAndEmails}", String(stats.protectedBreakdown.urlsAndEmails))
        .replace("{htmlTags}", String(stats.protectedBreakdown.htmlTags))
    : ""

  return (
    <div className="container mx-auto max-w-7xl space-y-5 px-4 py-4">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-[var(--md-sys-color-on-surface)]">
            {t("title")}
          </h1>
          <p className="text-sm text-[var(--md-sys-color-on-surface-variant)]">
            {t("description")}
          </p>
        </div>
        <Badge
          variant="secondary"
          className="inline-flex shrink-0 items-center gap-1.5 bg-[var(--md-sys-color-secondary-container)] px-3 py-1 text-xs font-medium text-[var(--md-sys-color-on-secondary-container)]"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          {t("localPrivacyBadge")}
        </Badge>
      </div>

      {/* Presets & Samples Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-[var(--md-sys-color-on-surface-variant)]">
            {t("presetsLabel")}
          </span>
          {(
            [
              ["markdown", t("presetMarkdown")],
              ["pdf-ocr", t("presetPdfOcr")],
              ["copywriting", t("presetCopywriting")],
            ] as const
          ).map(([presetId, label]) => (
            <Button
              key={presetId}
              type="button"
              size="sm"
              variant={activePreset === presetId ? "default" : "outline"}
              onClick={() => applyPreset(presetId)}
            >
              <Sparkles className="mr-1.5 h-3.5 w-3.5" />
              {label}
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-[var(--md-sys-color-on-surface-variant)]">
            {t("samplesLabel")}
          </span>
          <Button type="button" size="sm" variant="ghost" onClick={() => loadSample("markdown")}>
            {t("sampleMarkdown")}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => loadSample("pdf-ocr")}>
            {t("samplePdfOcr")}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => loadSample("copywriting")}>
            {t("sampleCopywriting")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setOptions({ ...DEFAULT_CJK_POLISHER_OPTIONS })}
          >
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
            {t("resetRulesBtn")}
          </Button>
        </div>
      </div>

      {/* Rules Configuration Card */}
      <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)]">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold text-[var(--md-sys-color-on-surface)]">
            {t("rulesCardTitle")}
          </CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-5 md:grid-cols-3">
          {/* Group 1: AST Shield & PDF Reflow */}
          <div className="space-y-3 rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3.5">
            <div className="text-xs font-semibold uppercase tracking-wide text-[var(--md-sys-color-primary)]">
              {t("ruleGroupProtection")}
            </div>
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <Label htmlFor="rule-protect-md" className="text-sm font-medium leading-snug">
                    {t("ruleProtectMarkdownLabel")}
                  </Label>
                  <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("ruleProtectMarkdownHint")}
                  </p>
                </div>
                <Switch
                  id="rule-protect-md"
                  checked={options.protectMarkdownAndCode}
                  onCheckedChange={(checked) => updateOption("protectMarkdownAndCode", checked)}
                />
              </div>

              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <Label htmlFor="rule-unwrap-pdf" className="text-sm font-medium leading-snug">
                    {t("ruleUnwrapPdfLabel")}
                  </Label>
                  <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("ruleUnwrapPdfHint")}
                  </p>
                </div>
                <Switch
                  id="rule-unwrap-pdf"
                  checked={options.unwrapPdfLineBreaks}
                  onCheckedChange={(checked) => updateOption("unwrapPdfLineBreaks", checked)}
                />
              </div>

              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <Label
                    htmlFor="rule-join-hyphen"
                    className={cn(
                      "text-sm font-medium leading-snug",
                      !options.unwrapPdfLineBreaks && "opacity-60",
                    )}
                  >
                    {t("ruleJoinHyphenLabel")}
                  </Label>
                  <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("ruleJoinHyphenHint")}
                  </p>
                </div>
                <Switch
                  id="rule-join-hyphen"
                  disabled={!options.unwrapPdfLineBreaks}
                  checked={options.joinHyphenatedWords}
                  onCheckedChange={(checked) => updateOption("joinHyphenatedWords", checked)}
                />
              </div>
            </div>
          </div>

          {/* Group 2: Pangu Spacing */}
          <div className="space-y-3 rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3.5">
            <div className="text-xs font-semibold uppercase tracking-wide text-[var(--md-sys-color-primary)]">
              {t("ruleGroupSpacing")}
            </div>
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <Label htmlFor="rule-pangu-space" className="text-sm font-medium leading-snug">
                    {t("rulePanguSpaceLabel")}
                  </Label>
                  <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("rulePanguSpaceHint")}
                  </p>
                </div>
                <Switch
                  id="rule-pangu-space"
                  checked={options.addCjkLatinSpace}
                  onCheckedChange={(checked) => updateOption("addCjkLatinSpace", checked)}
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="rule-remove-cjk-space" className="text-sm font-medium leading-snug">
                  {t("ruleRemoveCjkSpaceLabel")}
                </Label>
                <Switch
                  id="rule-remove-cjk-space"
                  checked={options.removeSpacesBetweenCjk}
                  onCheckedChange={(checked) => updateOption("removeSpacesBetweenCjk", checked)}
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="rule-remove-fw-space" className="text-sm font-medium leading-snug">
                  {t("ruleRemoveFwPunctSpaceLabel")}
                </Label>
                <Switch
                  id="rule-remove-fw-space"
                  checked={options.removeSpacesAroundFullwidthPunct}
                  onCheckedChange={(checked) =>
                    updateOption("removeSpacesAroundFullwidthPunct", checked)
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="rule-trim-trailing" className="text-sm font-medium leading-snug">
                  {t("ruleTrimTrailingLabel")}
                </Label>
                <Switch
                  id="rule-trim-trailing"
                  checked={options.trimTrailingWhitespace}
                  onCheckedChange={(checked) => updateOption("trimTrailingWhitespace", checked)}
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="rule-collapse-blanks" className="text-sm font-medium leading-snug">
                  {t("ruleCollapseBlankLinesLabel")}
                </Label>
                <Switch
                  id="rule-collapse-blanks"
                  checked={options.collapseBlankLines}
                  onCheckedChange={(checked) => updateOption("collapseBlankLines", checked)}
                />
              </div>
            </div>
          </div>

          {/* Group 3: Punctuation, Quotes & Fullwidth */}
          <div className="space-y-3 rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3.5">
            <div className="text-xs font-semibold uppercase tracking-wide text-[var(--md-sys-color-primary)]">
              {t("ruleGroupPunctuation")}
            </div>
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <Label htmlFor="rule-normalize-punct" className="text-sm font-medium leading-snug">
                    {t("ruleNormalizePunctLabel")}
                  </Label>
                  <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("ruleNormalizePunctHint")}
                  </p>
                </div>
                <Switch
                  id="rule-normalize-punct"
                  checked={options.normalizePunctuation}
                  onCheckedChange={(checked) => updateOption("normalizePunctuation", checked)}
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="rule-fullwidth-alnum" className="text-sm font-medium leading-snug">
                  {t("ruleFullwidthAlnumLabel")}
                </Label>
                <Switch
                  id="rule-fullwidth-alnum"
                  checked={options.convertFullwidthAlnum}
                  onCheckedChange={(checked) => updateOption("convertFullwidthAlnum", checked)}
                />
              </div>

              <div className="space-y-1.5 pt-1">
                <Label className="text-sm font-medium">{t("ruleQuoteStyleLabel")}</Label>
                <SegmentedControl
                  aria-label={t("ruleQuoteStyleLabel")}
                  value={options.quoteStyle}
                  onValueChange={(value) => updateOption("quoteStyle", value as QuoteStyle)}
                  className="w-full"
                >
                  <SegmentedControlItem value="none">{t("quoteStyleNone")}</SegmentedControlItem>
                  <SegmentedControlItem value="curly">{t("quoteStyleCurly")}</SegmentedControlItem>
                  <SegmentedControlItem value="corner">{t("quoteStyleCorner")}</SegmentedControlItem>
                </SegmentedControl>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Error Alert */}
      {activeError && (
        <Alert variant="destructive" role="alert">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>{t("errorTitle")}</AlertTitle>
          <AlertDescription>{activeError}</AlertDescription>
        </Alert>
      )}

      {/* Live Rule Hit Statistics Ribbon */}
      {stats && (
        <div
          data-testid="polisher-stats-bar"
          className="flex flex-col gap-2 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-4 py-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-[var(--md-sys-color-on-surface-variant)]">
              {t("statsTitle")}
            </span>
            <Badge className="bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] hover:bg-[var(--md-sys-color-primary-container)]">
              {t("statSpacesAdded").replace("{count}", String(stats.spacesAdded))}
            </Badge>
            <Badge className="bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] hover:bg-[var(--md-sys-color-secondary-container)]">
              {t("statSpacesRemoved").replace("{count}", String(stats.spacesRemoved))}
            </Badge>
            <Badge className="bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)] hover:bg-[var(--md-sys-color-tertiary-container)]">
              {t("statPunctuationFixed").replace("{count}", String(stats.punctuationFixed))}
            </Badge>
            <Badge className="bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-high)]">
              {t("statLineBreaksUnwrapped").replace("{count}", String(stats.lineBreaksUnwrapped))}
            </Badge>
            {stats.hyphensJoined > 0 && (
              <Badge className="bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] hover:bg-[var(--md-sys-color-primary-container)]">
                {t("statHyphensJoined").replace("{count}", String(stats.hyphensJoined))}
              </Badge>
            )}
            <Badge className="bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-high)]">
              {t("statFullwidthNormalized").replace("{count}", String(stats.fullwidthNormalized))}
            </Badge>
            <Badge className="bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] hover:bg-[var(--md-sys-color-secondary-container)]">
              {t("statProtectedBlocks").replace("{count}", String(stats.protectedBlocks))}
            </Badge>
          </div>
          {stats.protectedBlocks > 0 && (
            <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
              {protectedDetailText}
            </p>
          )}
        </div>
      )}

      {/* Main Dual-Column Workbench */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Left Column: Source Input */}
        <Card
          className={cn(
            "relative flex flex-col border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] transition-colors",
            isDragging && "border-2 border-dashed border-[var(--md-sys-color-primary)] bg-md-primary-container/20",
          )}
          onDragOver={(e) => {
            e.preventDefault()
            if (!isDragging) setIsDragging(true)
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setIsDragging(false)
            }
          }}
          onDrop={handleDrop}
        >
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
            <div className="space-y-0.5">
              <CardTitle className="text-base font-semibold text-[var(--md-sys-color-on-surface)]">
                {t("inputPanelTitle")}
              </CardTitle>
              <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                {t("charLineSummary")
                  .replace("{chars}", String(inputText.length))
                  .replace("{lines}", String(inputText === "" ? 0 : inputText.split(/\r\n?|\n/).length))}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPTED_FILES}
                onChange={handleFileChange}
                className="hidden"
                aria-label={t("uploadBtn")}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="mr-1.5 h-3.5 w-3.5" />
                {t("uploadBtn")}
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => void handlePaste()}>
                <Clipboard className="mr-1.5 h-3.5 w-3.5" />
                {t("pasteBtn")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!outputText || outputText === inputText}
                onClick={handleApplyOutputToInput}
              >
                <ArrowLeftRight className="mr-1.5 h-3.5 w-3.5" />
                {t("applyOutputToInputBtn")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={!inputText}
                onClick={() => {
                  ioTaskSeqRef.current += 1
                  setIoError(null)
                  setInputText("")
                }}
              >
                <Trash2 className="mr-1 h-3.5 w-3.5" />
                {t("clearBtn")}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-2">
            <Textarea
              id={SOURCE_TEXTAREA_ID}
              data-primary-input
              aria-label={t("inputTextareaLabel")}
              value={inputText}
              onChange={(e) => {
                ioTaskSeqRef.current += 1
                setIoError(null)
                setInputText(e.target.value)
              }}
              placeholder={t("inputPlaceholder")}
              className="min-h-[420px] flex-1 resize-y font-mono text-sm leading-relaxed"
            />
            {isDragging && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-md-surface/90 text-sm font-medium text-[var(--md-sys-color-primary)]">
                {t("dropHint")}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Right Column: Polished Output / Inline Diff */}
        <Card className="flex flex-col border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)]">
          <CardHeader className="space-y-3 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <CardTitle className="text-base font-semibold text-[var(--md-sys-color-on-surface)]">
                  {t("outputPanelTitle")}
                </CardTitle>
                {stats && (
                  <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("charLineSummary")
                      .replace("{chars}", String(stats.polishedChars))
                      .replace("{lines}", String(stats.polishedLines))}
                  </p>
                )}
              </div>

              <SegmentedControl
                aria-label={t("viewModeLabel")}
                value={viewMode}
                onValueChange={(value) => setViewMode(value as ResultViewMode)}
              >
                <SegmentedControlItem value="output">
                  <FileText className="mr-1.5 inline h-3.5 w-3.5" />
                  {t("viewModeOutput")}
                </SegmentedControlItem>
                <SegmentedControlItem value="diff">
                  <GitCompareArrows className="mr-1.5 inline h-3.5 w-3.5" />
                  {t("viewModeDiff")}
                </SegmentedControlItem>
              </SegmentedControl>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="default"
                disabled={!outputText}
                onClick={() => void handleCopy("output", outputText)}
              >
                {copiedId === "output" ? (
                  <Check className="mr-1.5 h-3.5 w-3.5" />
                ) : (
                  <Copy className="mr-1.5 h-3.5 w-3.5" />
                )}
                {copiedId === "output" ? t("copiedBtn") : t("copyOutputBtn")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!outputText}
                onClick={() => handleDownload("txt")}
              >
                <Download className="mr-1.5 h-3.5 w-3.5" />
                {t("downloadTxtBtn")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!outputText}
                onClick={() => handleDownload("md")}
              >
                <Download className="mr-1.5 h-3.5 w-3.5" />
                {t("downloadMdBtn")}
              </Button>
              <SendToMenu
                value={outputText}
                source={t("sendSourceOutput")}
                filename={outputDownloadName}
                disabled={!outputText}
              />
              {viewMode === "diff" && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!unifiedDiffText}
                    onClick={() => void handleCopy("diff", unifiedDiffText)}
                  >
                    {copiedId === "diff" ? (
                      <Check className="mr-1.5 h-3.5 w-3.5" />
                    ) : (
                      <Copy className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    {copiedId === "diff" ? t("copiedBtn") : t("copyDiffBtn")}
                  </Button>
                  <SendToMenu
                    value={unifiedDiffText}
                    source={t("sendSourceDiff")}
                    filename="cjk-polish.diff"
                    disabled={!unifiedDiffText}
                    compact
                  />
                </>
              )}
            </div>
          </CardHeader>

          <CardContent className="flex flex-1 flex-col gap-3">
            {!inputText ? (
              <div className="flex min-h-[420px] flex-1 items-center justify-center rounded-xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                {t("emptyOutputHint")}
              </div>
            ) : viewMode === "output" ? (
              <pre
                data-testid="polisher-output-preview"
                className="min-h-[420px] flex-1 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3.5 font-mono text-sm leading-relaxed text-[var(--md-sys-color-on-surface)]"
              >
                {outputText}
              </pre>
            ) : (
              <div className="flex min-h-[420px] flex-1 flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  <div className="flex flex-wrap items-center gap-3">
                    {diffData && (
                      <Badge
                        variant="outline"
                        className="border-[var(--md-sys-color-outline-variant)] text-[var(--md-sys-color-on-surface)]"
                      >
                        {t("diffSummaryBadge")
                          .replace("{added}", String(diffData.added))
                          .replace("{removed}", String(diffData.removed))}
                      </Badge>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[var(--md-sys-color-error-container)] ring-1 ring-[var(--md-sys-color-error)]" />
                      {t("diffLegendRemoved")}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[var(--md-sys-color-primary-container)] ring-1 ring-[var(--md-sys-color-primary)]" />
                      {t("diffLegendAdded")}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <Switch
                        id="diff-line-numbers"
                        checked={showLineNumbers}
                        onCheckedChange={setShowLineNumbers}
                      />
                      <span>{t("diffLineNumbersToggle")}</span>
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <Switch
                        id="diff-only-changes"
                        checked={onlyChangedLines}
                        onCheckedChange={setOnlyChangedLines}
                      />
                      <span>{t("diffOnlyChangesToggle")}</span>
                    </label>
                  </div>
                </div>

                {!polishState.result?.hasChanges ? (
                  <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                    {t("diffNoChangesHint")}
                  </div>
                ) : (
                  <div
                    data-testid="polisher-diff-view"
                    className="max-h-[480px] flex-1 overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-xs leading-relaxed"
                  >
                    {diffData &&
                      diffData.rows.length >= CJK_POLISHER_LIMITS.maxRenderedDiffLines && (
                        <div className="border-b border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-tertiary-container)] px-3 py-1.5 text-xs text-[var(--md-sys-color-on-tertiary-container)]">
                          {t("diffTruncatedNotice").replace(
                            "{limit}",
                            String(CJK_POLISHER_LIMITS.maxRenderedDiffLines),
                          )}
                        </div>
                      )}
                    {displayedDiffRows.map((row, idx) => {
                      if (row.kind === "unchanged") {
                        return (
                          <div
                            key={idx}
                            className="flex border-b border-md-outline-variant/40 px-2 py-0.5 text-[var(--md-sys-color-on-surface-variant)]"
                          >
                            {showLineNumbers && (
                              <span className="w-10 shrink-0 select-none pr-2 text-right opacity-70">
                                {row.newLineNumber}
                              </span>
                            )}
                            <span className="w-4 shrink-0 select-none"> </span>
                            <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                              {row.newContent || " "}
                            </span>
                          </div>
                        )
                      }
                      if (row.kind === "modified") {
                        return (
                          <div
                            key={idx}
                            className="border-b border-md-outline-variant/40"
                          >
                            <div className="flex border-l-4 border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] px-2 py-0.5 text-[var(--md-sys-color-on-error-container)]">
                              {showLineNumbers && (
                                <span className="w-10 shrink-0 select-none pr-2 text-right opacity-80">
                                  {row.oldLineNumber}
                                </span>
                              )}
                              <span className="w-4 shrink-0 select-none font-bold">-</span>
                              <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                                {row.oldSpans ? renderInlineSpans(row.oldSpans, "old") : row.oldContent}
                              </span>
                            </div>
                            <div className="flex border-l-4 border-[var(--md-sys-color-primary)] bg-[var(--md-sys-color-primary-container)] px-2 py-0.5 text-[var(--md-sys-color-on-primary-container)]">
                              {showLineNumbers && (
                                <span className="w-10 shrink-0 select-none pr-2 text-right opacity-80">
                                  {row.newLineNumber}
                                </span>
                              )}
                              <span className="w-4 shrink-0 select-none font-bold">+</span>
                              <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                                {row.newSpans ? renderInlineSpans(row.newSpans, "new") : row.newContent}
                              </span>
                            </div>
                          </div>
                        )
                      }
                      if (row.kind === "removed") {
                        return (
                          <div
                            key={idx}
                            className="flex border-b border-md-outline-variant/40 border-l-4 border-l-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] px-2 py-0.5 text-[var(--md-sys-color-on-error-container)]"
                          >
                            {showLineNumbers && (
                              <span className="w-10 shrink-0 select-none pr-2 text-right opacity-80">
                                {row.oldLineNumber}
                              </span>
                            )}
                            <span className="w-4 shrink-0 select-none font-bold">-</span>
                            <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                              {row.oldContent || " "}
                            </span>
                          </div>
                        )
                      }
                      return (
                        <div
                          key={idx}
                          className="flex border-b border-md-outline-variant/40 border-l-4 border-l-[var(--md-sys-color-primary)] bg-[var(--md-sys-color-primary-container)] px-2 py-0.5 text-[var(--md-sys-color-on-primary-container)]"
                        >
                          {showLineNumbers && (
                            <span className="w-10 shrink-0 select-none pr-2 text-right opacity-80">
                              {row.newLineNumber}
                            </span>
                          )}
                          <span className="w-4 shrink-0 select-none font-bold">+</span>
                          <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                            {row.newContent || " "}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Quick Handoff Bar to Related Site Tools */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--md-sys-color-outline-variant)] pt-3">
              <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                {t("quickHandoffLabel")}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!outputText}
                  onClick={() =>
                    openInTool("markdown", outputText, t("sendSourceOutput"), outputDownloadName)
                  }
                >
                  <FileCode2 className="mr-1.5 h-3.5 w-3.5" />
                  {t("openInMarkdownBtn")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!outputText}
                  onClick={() =>
                    openInTool(
                      "doc-markdown-converter",
                      outputText,
                      t("sendSourceOutput"),
                      outputDownloadName,
                    )
                  }
                >
                  <FileText className="mr-1.5 h-3.5 w-3.5" />
                  {t("openInDocConverterBtn")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!outputText}
                  onClick={() =>
                    openInTool("text-stats", outputText, t("sendSourceOutput"), outputDownloadName)
                  }
                >
                  <BarChart3 className="mr-1.5 h-3.5 w-3.5" />
                  {t("openInTextStatsBtn")}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
