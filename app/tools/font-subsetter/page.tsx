"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  FileType2,
  Info,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  Scissors,
  Search,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Type,
  X,
} from "lucide-react"

import { FileDropZone } from "@/components/tools/file-drop-zone"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { usePasteFiles } from "@/hooks/use-paste-files"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  convertFontInWorker,
  loadAndInspectFontFile,
  normalizeFontError,
  registerPreviewFontFace,
  subsetFontInWorker,
  type ConvertFontResult,
  type LoadedFontSession,
  type SubsetFontResult,
} from "@/lib/font-subsetter-client"
import {
  computeCharacterCoverage,
  createDemoFontFile,
  extractCodepointsFromText,
  extractGlyphVector,
  filterGlyphRecords,
  FONT_SUBSETTER_LIMITS,
  formatByteSize,
  formatCodepointHex,
  formatFontVariationSettings,
  formatGlyphCssEscape,
  formatGlyphHtmlEntity,
  formatSizeDeltaPercent,
  generateFontFaceCss,
  getSyncPresetCodepoints,
  mergeCodepointLists,
  parseUnicodeRangesInput,
  unwrapIncomingFontFile,
  validateFontFile,
  type CharacterPresetId,
  type FontDisplayValue,
  type FontSubsetterErrorCode,
  type FontStyleValue,
  type LayoutFeaturePolicy,
  type SubsetTargetFormat,
} from "@/lib/font-subsetter-tools"
import { zhFontSubsetter } from "@/lib/translations/zh-namespaces/fontSubsetter"

type FontTab = "subset" | "convert" | "inspect"
type TaskStage = "reading" | "decoding" | "subsetting" | "converting" | null

const FONT_FILE_ACCEPT =
  ".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2,font/sfnt,application/font-woff,application/font-woff2,application/x-font-ttf,application/x-font-opentype,application/octet-stream"

const DEMO_SUBSET_COPY = "中文字体子集工具站 ToolStation 0123456789 Hello World!"

function resolveFeatureTab(rawFeature: string | undefined): FontTab | null {
  if (!rawFeature) return null
  const normalized = rawFeature.trim().toLowerCase()
  if (
    normalized === "subset" ||
    normalized === "compress" ||
    normalized === "minify" ||
    normalized === "cjk"
  ) {
    return "subset"
  }
  if (
    normalized === "convert" ||
    normalized === "woff2" ||
    normalized === "ttf" ||
    normalized === "otf" ||
    normalized === "format"
  ) {
    return "convert"
  }
  if (
    normalized === "inspect" ||
    normalized === "glyphs" ||
    normalized === "variable" ||
    normalized === "fvar" ||
    normalized === "preview"
  ) {
    return "inspect"
  }
  return null
}

function interpolate(template: string, vars: Record<string, string | number>): string {
  return Object.entries(vars).reduce(
    (acc, [key, value]) => acc.replaceAll(`{${key}}`, String(value)),
    template,
  )
}

export default function FontSubsetterPage() {
  const t = useTranslations("fontSubsetter", zhFontSubsetter)
  const { toast } = useToast()
  const runtimeParams = useToolRuntimeParams()

  const initialTab = resolveFeatureTab(runtimeParams?.feature) ?? "subset"
  const [activeTab, setActiveTab] = useState<FontTab>(initialTab)

  // Loaded font session & task progress
  const [session, setSession] = useState<LoadedFontSession | null>(null)
  const [taskStage, setTaskStage] = useState<TaskStage>(null)
  const [progress, setProgress] = useState(0)
  const [errorCode, setErrorCode] = useState<FontSubsetterErrorCode | null>(null)
  const [errorDetail, setErrorDetail] = useState("")
  const [cancelledBanner, setCancelledBanner] = useState(false)

  // Subset tab states
  const [customText, setCustomText] = useState("")
  const [selectedPresets, setSelectedPresets] = useState<Record<CharacterPresetId, boolean>>({
    ascii: true,
    latin1: false,
    numbersCurrency: false,
    cjkPunctuation: false,
    cjk3500: false,
  })
  const [cjk3500Codepoints, setCjk3500Codepoints] = useState<number[] | null>(null)
  const [cjk3500Loading, setCjk3500Loading] = useState(false)
  const [customRangesRaw, setCustomRangesRaw] = useState("")
  const [subsetTargetFormat, setSubsetTargetFormat] = useState<SubsetTargetFormat>("woff2")
  const [layoutFeatures, setLayoutFeatures] = useState<LayoutFeaturePolicy>("default")
  const [stripHinting, setStripHinting] = useState(true)
  const [retainGlyphNames, setRetainGlyphNames] = useState(false)
  const [subsetWoff2Quality, setSubsetWoff2Quality] = useState(11)
  const [subsetResult, setSubsetResult] = useState<SubsetFontResult | null>(null)
  const [subsetCssFamily, setSubsetCssFamily] = useState("CustomFont")
  const [subsetCssUrl, setSubsetCssUrl] = useState("./fonts/font-subset.woff2")
  const [subsetCssDisplay, setSubsetCssDisplay] = useState<FontDisplayValue>("swap")

  // Convert tab states
  const [convertTarget, setConvertTarget] = useState<"woff2" | "sfnt">("woff2")
  const [convertWoff2Quality, setConvertWoff2Quality] = useState(11)
  const [convertAllowTransforms, setConvertAllowTransforms] = useState(true)
  const [convertResult, setConvertResult] = useState<ConvertFontResult | null>(null)
  const [convertCssFamily, setConvertCssFamily] = useState("CustomFont")
  const [convertCssUrl, setConvertCssUrl] = useState("./fonts/font-converted.woff2")
  const [convertCssWeight, setConvertCssWeight] = useState("400")
  const [convertCssStyle, setConvertCssStyle] = useState<FontStyleValue>("normal")
  const [convertCssDisplay, setConvertCssDisplay] = useState<FontDisplayValue>("swap")

  // Inspect tab states
  const [specimenText, setSpecimenText] = useState("")
  const [specimenSize, setSpecimenSize] = useState(36)
  const [specimenLineHeight, setSpecimenLineHeight] = useState(1.4)
  const [axisValues, setAxisValues] = useState<Record<string, number>>({})
  const [previewFamilyName, setPreviewFamilyName] = useState<string | null>(null)
  const [glyphQuery, setGlyphQuery] = useState("")
  const [glyphPage, setGlyphPage] = useState(1)
  const [selectedGlyphId, setSelectedGlyphId] = useState<number | null>(null)

  // Copy feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  // Refs for cancellation, race guards, ObjectURL download cleanup, FontFace cleanup & copy timers
  const activeAbortRef = useRef<AbortController | null>(null)
  const taskSeqRef = useRef(0)
  const downloadTimersRef = useRef<Map<ReturnType<typeof setTimeout>, string>>(new Map())
  const fontFaceCleanupRef = useRef<(() => void) | null>(null)
  const previewSeqRef = useRef(0)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Sync deep-link ?feature=
  useEffect(() => {
    const resolved = resolveFeatureTab(runtimeParams?.feature)
    if (resolved) setActiveTab(resolved)
  }, [runtimeParams?.feature])

  // Global unmount cleanup: abort active worker, clear timers & revoke ObjectURLs, delete FontFace
  useEffect(() => {
    const timersMap = downloadTimersRef.current
    return () => {
      activeAbortRef.current?.abort()
      activeAbortRef.current = null

      for (const [timer, url] of timersMap.entries()) {
        clearTimeout(timer)
        URL.revokeObjectURL(url)
      }
      timersMap.clear()

      fontFaceCleanupRef.current?.()
      fontFaceCleanupRef.current = null

      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current)
        copyTimerRef.current = null
      }
    }
  }, [])

  // Register/unregister live preview FontFace when session changes
  useEffect(() => {
    fontFaceCleanupRef.current?.()
    fontFaceCleanupRef.current = null

    if (!session) {
      setPreviewFamilyName(null)
      return
    }

    let alive = true
    previewSeqRef.current += 1
    const dynamicFamily = `ts-font-preview-${previewSeqRef.current}`

    void registerPreviewFontFace(session.sfntBytes, dynamicFamily).then(({ face, cleanup }) => {
      if (!alive) {
        cleanup()
        return
      }
      if (face) {
        fontFaceCleanupRef.current = cleanup
        setPreviewFamilyName(dynamicFamily)
      } else {
        setPreviewFamilyName(null)
      }
    })

    return () => {
      alive = false
      fontFaceCleanupRef.current?.()
      fontFaceCleanupRef.current = null
    }
  }, [session])

  const triggerDownload = useCallback((file: File) => {
    const url = URL.createObjectURL(file)
    const link = document.createElement("a")
    link.href = url
    link.download = file.name
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    const timer = setTimeout(() => {
      URL.revokeObjectURL(url)
      downloadTimersRef.current.delete(timer)
    }, 1000)
    downloadTimersRef.current.set(timer, url)
  }, [])

  const copyWithFeedback = useCallback(
    async (text: string, feedbackKey: string, toastMessage: string) => {
      const ok = await copyTextToClipboard(text)
      if (!ok) {
        toast({ title: t("copyFailedToast"), variant: "destructive" })
        return
      }
      setCopiedKey(feedbackKey)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => {
        setCopiedKey(null)
        copyTimerRef.current = null
      }, 1800)
      toast({ title: toastMessage })
    },
    [t, toast],
  )

  const beginTask = useCallback((stage: Exclude<TaskStage, null>) => {
    activeAbortRef.current?.abort()
    const controller = new AbortController()
    activeAbortRef.current = controller
    taskSeqRef.current += 1
    const seq = taskSeqRef.current
    setTaskStage(stage)
    setProgress(5)
    setErrorCode(null)
    setErrorDetail("")
    setCancelledBanner(false)
    return { seq, controller }
  }, [])

  const handleCancelTask = useCallback(() => {
    if (!activeAbortRef.current) return
    taskSeqRef.current += 1
    activeAbortRef.current.abort()
    activeAbortRef.current = null
    setTaskStage(null)
    setProgress(0)
    setCancelledBanner(true)
  }, [])

  const applyLoadedSession = useCallback((loaded: LoadedFontSession) => {
    setSession(loaded)
    setSubsetResult(null)
    setConvertResult(null)
    setSelectedGlyphId(null)
    setGlyphPage(1)
    setGlyphQuery("")

    const family = loaded.inspection.familyName || "CustomFont"
    setSubsetCssFamily(family)
    setConvertCssFamily(family)

    const nativeFormat: SubsetTargetFormat =
      loaded.inspection.outlineFormat === "cff" ? "otf" : "ttf"
    setSubsetTargetFormat("woff2")
    setSubsetCssUrl(`./fonts/${loaded.file.name.replace(/\.[^.]+$/, "")}-subset.woff2`)
    const defaultConvertTarget = loaded.inspection.originalFormat === "woff2" ? "sfnt" : "woff2"
    setConvertTarget(defaultConvertTarget)
    const convertExt = defaultConvertTarget === "woff2" ? "woff2" : nativeFormat
    setConvertCssUrl(`./fonts/${loaded.file.name.replace(/\.[^.]+$/, "")}-converted.${convertExt}`)

    const nextAxes: Record<string, number> = {}
    for (const axis of loaded.inspection.variableAxes) {
      nextAxes[axis.tag] = axis.defaultValue
    }
    setAxisValues(nextAxes)
  }, [])

  /**
   * Validation-before-clear: strictly validates file size, MIME, and magic header
   * BEFORE replacing or clearing the currently loaded font and generated outputs.
   */
  const loadFontFile = useCallback(
    async (file: File, toastOnSuccess?: string) => {
      try {
        validateFontFile(file)
      } catch (err) {
        const normalized = normalizeFontError(err)
        setErrorCode(normalized.code)
        setErrorDetail(normalized.detail)
        toast({
          title: t("invalidFileKeptToast"),
          variant: "destructive",
        })
        return
      }

      const { seq, controller } = beginTask("reading")
      try {
        const loaded = await loadAndInspectFontFile(file, {
          signal: controller.signal,
          onProgress: (val) => {
            if (taskSeqRef.current === seq) {
              setProgress(val)
              if (val >= 20 && val < 90) setTaskStage("decoding")
            }
          },
        })
        if (taskSeqRef.current !== seq) return
        applyLoadedSession(loaded)
        if (toastOnSuccess) {
          toast({ title: toastOnSuccess })
        }
      } catch (err) {
        if (taskSeqRef.current !== seq) return
        const normalized = normalizeFontError(err)
        if (normalized.code === "cancelled") {
          setCancelledBanner(true)
        } else {
          setErrorCode(normalized.code)
          setErrorDetail(normalized.detail)
          toast({
            title: t("invalidFileKeptToast"),
            variant: "destructive",
          })
        }
      } finally {
        if (taskSeqRef.current === seq) {
          activeAbortRef.current = null
          setTaskStage(null)
          setProgress(0)
        }
      }
    },
    [applyLoadedSession, beginTask, t, toast],
  )

  const handleLoadSample = useCallback(() => {
    const demoFile = createDemoFontFile()
    void loadFontFile(demoFile, t("sampleLoadedToast"))
  }, [loadFontFile, t])

  const handleClearFont = useCallback(() => {
    activeAbortRef.current?.abort()
    activeAbortRef.current = null
    taskSeqRef.current += 1
    setSession(null)
    setSubsetResult(null)
    setConvertResult(null)
    setErrorCode(null)
    setErrorDetail("")
    setCancelledBanner(false)
    setTaskStage(null)
    setProgress(0)
    setSelectedGlyphId(null)
    setGlyphPage(1)
    setGlyphQuery("")
    setAxisValues({})
  }, [])

  // Paste files support
  usePasteFiles((files) => {
    if (files.length > 0) {
      void loadFontFile(files[0])
    }
  })

  // Incoming transfer from SendToMenu / Journey
  useIncomingInput((transfer) => {
    if (typeof transfer.value === "string") {
      setCustomText(transfer.value)
      setSubsetResult(null)
      setActiveTab("subset")
      toast({ title: t("incomingTextLoadedToast") })
      return
    }
    const incomingFile = unwrapIncomingFontFile(transfer.value)
    if (!incomingFile) {
      toast({ title: t("incomingRejectedToast"), variant: "destructive" })
      return
    }
    void loadFontFile(incomingFile, t("incomingFileLoadedToast"))
  })

  // Toggle presets (with lazy on-demand dynamic import for CJK 3500+)
  const handleTogglePreset = useCallback(
    async (preset: CharacterPresetId, checked: boolean) => {
      setSubsetResult(null)
      setSelectedPresets((prev) => ({ ...prev, [preset]: checked }))

      if (preset === "cjk3500" && checked && !cjk3500Codepoints) {
        setCjk3500Loading(true)
        try {
          const mod = await import("@/lib/font-subsetter-cjk3500")
          setCjk3500Codepoints(mod.getCjkCommon3500Codepoints())
        } finally {
          setCjk3500Loading(false)
        }
      }
    },
    [cjk3500Codepoints],
  )

  // Compute merged target codepoints and coverage
  const parsedRanges = useMemo(
    () => parseUnicodeRangesInput(customRangesRaw),
    [customRangesRaw],
  )

  const requestedCodepoints = useMemo(() => {
    const lists: Array<readonly number[]> = []
    if (customText.length > 0) {
      lists.push(extractCodepointsFromText(customText))
    }
    if (selectedPresets.ascii) lists.push(getSyncPresetCodepoints("ascii"))
    if (selectedPresets.latin1) lists.push(getSyncPresetCodepoints("latin1"))
    if (selectedPresets.numbersCurrency) {
      lists.push(getSyncPresetCodepoints("numbersCurrency"))
    }
    if (selectedPresets.cjkPunctuation) {
      lists.push(getSyncPresetCodepoints("cjkPunctuation"))
    }
    if (selectedPresets.cjk3500 && cjk3500Codepoints) {
      lists.push(cjk3500Codepoints)
    }
    if (parsedRanges.codepoints.length > 0) {
      lists.push(parsedRanges.codepoints)
    }
    return mergeCodepointLists(...lists)
  }, [customText, selectedPresets, cjk3500Codepoints, parsedRanges.codepoints])

  const coverage = useMemo(() => {
    if (!session) return null
    return computeCharacterCoverage(
      requestedCodepoints,
      session.inspection.supportedCodepoints,
    )
  }, [requestedCodepoints, session])

  const nativeSfntFormat: SubsetTargetFormat =
    session?.inspection.outlineFormat === "cff" ? "otf" : "ttf"

  // Run HarfBuzz subsetting in Web Worker
  const handleRunSubset = useCallback(async () => {
    if (!session) return
    if (requestedCodepoints.length === 0) {
      setErrorCode("emptySelection")
      setErrorDetail("")
      return
    }
    if (coverage && coverage.matchedCodepoints.length === 0) {
      setErrorCode("noMatchedGlyphs")
      setErrorDetail("")
      return
    }

    const { seq, controller } = beginTask("subsetting")
    try {
      const result = await subsetFontInWorker(session, {
        codepoints: requestedCodepoints,
        targetFormat: subsetTargetFormat,
        layoutFeatures,
        stripHinting,
        retainGlyphNames,
        woff2Quality: subsetWoff2Quality,
        signal: controller.signal,
        onProgress: (val) => {
          if (taskSeqRef.current === seq) setProgress(val)
        },
      })
      if (taskSeqRef.current !== seq) return
      setSubsetResult(result)
      setSubsetCssUrl(`./fonts/${result.file.name}`)
    } catch (err) {
      if (taskSeqRef.current !== seq) return
      const normalized = normalizeFontError(err)
      if (normalized.code === "cancelled") {
        setCancelledBanner(true)
      } else {
        setErrorCode(normalized.code)
        setErrorDetail(normalized.detail)
      }
    } finally {
      if (taskSeqRef.current === seq) {
        activeAbortRef.current = null
        setTaskStage(null)
        setProgress(0)
      }
    }
  }, [
    beginTask,
    coverage,
    layoutFeatures,
    requestedCodepoints,
    retainGlyphNames,
    session,
    stripHinting,
    subsetTargetFormat,
    subsetWoff2Quality,
  ])

  // Run lossless WOFF2/SFNT conversion in Web Worker
  const handleRunConvert = useCallback(async () => {
    if (!session) return
    const { seq, controller } = beginTask("converting")
    try {
      const result = await convertFontInWorker(session, {
        targetFormat: convertTarget,
        woff2Quality: convertWoff2Quality,
        allowTransforms: convertAllowTransforms,
        signal: controller.signal,
        onProgress: (val) => {
          if (taskSeqRef.current === seq) setProgress(val)
        },
      })
      if (taskSeqRef.current !== seq) return
      setConvertResult(result)
      setConvertCssUrl(`./fonts/${result.file.name}`)
    } catch (err) {
      if (taskSeqRef.current !== seq) return
      const normalized = normalizeFontError(err)
      if (normalized.code === "cancelled") {
        setCancelledBanner(true)
      } else {
        setErrorCode(normalized.code)
        setErrorDetail(normalized.detail)
      }
    } finally {
      if (taskSeqRef.current === seq) {
        activeAbortRef.current = null
        setTaskStage(null)
        setProgress(0)
      }
    }
  }, [beginTask, convertAllowTransforms, convertTarget, convertWoff2Quality, session])

  // Generated @font-face CSS snippets
  const subsetCssSnippet = useMemo(() => {
    if (!subsetResult) return ""
    return generateFontFaceCss({
      fontFamily: subsetCssFamily,
      srcUrl: subsetCssUrl,
      format: subsetResult.outputFormat,
      fontWeight: "400",
      fontStyle: "normal",
      fontDisplay: subsetCssDisplay,
      unicodeRange: subsetResult.unicodeRange,
    })
  }, [subsetCssDisplay, subsetCssFamily, subsetCssUrl, subsetResult])

  const convertCssSnippet = useMemo(() => {
    const outFormat: SubsetTargetFormat =
      convertResult?.outputFormat ??
      (convertTarget === "woff2" ? "woff2" : nativeSfntFormat)
    return generateFontFaceCss({
      fontFamily: convertCssFamily,
      srcUrl: convertCssUrl,
      format: outFormat,
      fontWeight: convertCssWeight,
      fontStyle: convertCssStyle,
      fontDisplay: convertCssDisplay,
    })
  }, [
    convertCssDisplay,
    convertCssFamily,
    convertCssStyle,
    convertCssUrl,
    convertCssWeight,
    convertResult,
    convertTarget,
    nativeSfntFormat,
  ])

  // Paginated searchable glyph grid
  const filteredGlyphs = useMemo(() => {
    if (!session) return []
    return filterGlyphRecords(session.inspection.glyphs, glyphQuery)
  }, [glyphQuery, session])

  const totalGlyphPages = Math.max(
    1,
    Math.ceil(filteredGlyphs.length / FONT_SUBSETTER_LIMITS.glyphPageSize),
  )
  const clampedGlyphPage = Math.min(glyphPage, totalGlyphPages)

  const pageGlyphVectors = useMemo(() => {
    if (!session) return []
    const start = (clampedGlyphPage - 1) * FONT_SUBSETTER_LIMITS.glyphPageSize
    const slice = filteredGlyphs.slice(start, start + FONT_SUBSETTER_LIMITS.glyphPageSize)
    return slice.map((rec) => extractGlyphVector(session.inspection.parsedFont, rec))
  }, [clampedGlyphPage, filteredGlyphs, session])

  const selectedGlyphVector = useMemo(() => {
    if (!session || selectedGlyphId === null) return null
    const rec = session.inspection.glyphs[selectedGlyphId]
    if (!rec) return null
    return extractGlyphVector(session.inspection.parsedFont, rec)
  }, [selectedGlyphId, session])

  const variationSettingsCss = useMemo(
    () => formatFontVariationSettings(axisValues),
    [axisValues],
  )

  const isBusy = taskStage !== null
  const stageLabel =
    taskStage === "reading"
      ? t("stageReading")
      : taskStage === "decoding"
        ? t("stageDecoding")
        : taskStage === "subsetting"
          ? t("stageSubsetting")
          : taskStage === "converting"
            ? t("stageConverting")
            : ""

  const effectiveSpecimen = specimenText || t("inspectSpecimenDefault")

  return (
    <div className="container mx-auto max-w-6xl space-y-6 px-4 py-6">
      {/* Hero Header */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            {t("localOnlyBadge")}
          </Badge>
          <Badge variant="outline" className="gap-1.5">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            {t("engineBadge")}
          </Badge>
          <Badge variant="outline">{t("privacyBadge")}</Badge>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-[var(--md-sys-color-on-surface)] sm:text-3xl">
          {t("title")}
        </h1>
        <p className="max-w-3xl text-sm text-[var(--md-sys-color-on-surface-variant)]">
          {t("subtitle")}
        </p>
      </div>

      {/* Persistent Font File Dropzone & Summary Bar */}
      <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
        <CardContent className="space-y-4 p-5">
          <FileDropZone
            onFiles={(files) => {
              if (files[0]) void loadFontFile(files[0])
            }}
            title={t("dropTitle")}
            hint={t("dropHint")}
            accept={FONT_FILE_ACCEPT}
            maxBytes={FONT_SUBSETTER_LIMITS.maxInputBytes}
            disabled={isBusy}
            icon={
              <FileType2
                className="mx-auto mb-3 h-10 w-10 text-[var(--md-sys-color-primary)]"
                aria-hidden="true"
              />
            }
          >
            {session
              ? (browse) => (
                  <div className="flex flex-col gap-4 rounded-[var(--md-sys-shape-corner-large)] border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Type
                          className="h-5 w-5 shrink-0 text-[var(--md-sys-color-primary)]"
                          aria-hidden="true"
                        />
                        <span className="truncate font-semibold text-[var(--md-sys-color-on-surface)]">
                          {session.file.name}
                        </span>
                        <Badge variant="secondary">
                          {session.inspection.originalFormat.toUpperCase()}
                        </Badge>
                        <Badge variant="outline">
                          {session.inspection.outlineFormat === "cff"
                            ? t("outlineCff")
                            : t("outlineTruetype")}
                        </Badge>
                        <Badge variant="outline">
                          {session.inspection.variableAxes.length > 0
                            ? interpolate(t("variableFontTag"), {
                                count: session.inspection.variableAxes.length,
                              })
                            : t("staticFontTag")}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        <span>
                          {t("statSize")}: {formatByteSize(session.inspection.originalSize)}
                        </span>
                        <span>
                          {t("statGlyphs")}: {session.inspection.numGlyphs.toLocaleString()}
                        </span>
                        <span>
                          {t("statMappedCodepoints")}:{" "}
                          {session.inspection.mappedCodepointCount.toLocaleString()}
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isBusy}
                        onClick={browse}
                      >
                        <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        {t("replaceFile")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isBusy}
                        onClick={handleLoadSample}
                      >
                        <Sparkles className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        {t("loadSample")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isBusy}
                        onClick={handleClearFont}
                      >
                        <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        {t("clearFont")}
                      </Button>
                    </div>
                  </div>
                )
              : undefined}
          </FileDropZone>

          {!session && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isBusy}
                onClick={handleLoadSample}
              >
                <Sparkles className="mr-1.5 h-4 w-4" aria-hidden="true" />
                {t("loadSample")}
              </Button>
            </div>
          )}

          {/* Active task progress & cancel bar */}
          {isBusy && (
            <div className="space-y-2 rounded-[var(--md-sys-shape-corner-medium)] border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-3">
              <div className="flex items-center justify-between gap-2 text-sm">
                <div className="flex items-center gap-2 text-[var(--md-sys-color-on-surface)]">
                  <Loader2 className="h-4 w-4 animate-spin text-[var(--md-sys-color-primary)]" />
                  <span>{stageLabel}</span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleCancelTask}
                >
                  <X className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  {t("cancelTask")}
                </Button>
              </div>
              <Progress value={progress} />
            </div>
          )}

          {/* Cancelled notice */}
          {cancelledBanner && !isBusy && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-[var(--md-sys-shape-corner-medium)] border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] px-3 py-2 text-sm text-[var(--md-sys-color-on-surface-variant)]"
            >
              <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t("cancelledNotice")}</span>
            </div>
          )}

          {/* Error banner */}
          {errorCode && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-[var(--md-sys-shape-corner-medium)] border border-[var(--md-sys-color-error)] bg-md-error-container/60 p-3 text-sm text-[var(--md-sys-color-on-error-container)]"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="space-y-0.5">
                <p className="font-medium">
                  {t(`errorTitle_${errorCode}` as keyof typeof zhFontSubsetter)}
                </p>
                <p className="text-xs opacity-90">
                  {t(`errorDesc_${errorCode}` as keyof typeof zhFontSubsetter)}
                  {errorDetail ? ` (${errorDetail})` : ""}
                </p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3 Core Modes */}
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as FontTab)}>
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="subset" className="gap-1.5">
            <Scissors className="h-4 w-4" aria-hidden="true" />
            <span>{t("tabSubset")}</span>
          </TabsTrigger>
          <TabsTrigger value="convert" className="gap-1.5">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>{t("tabConvert")}</span>
          </TabsTrigger>
          <TabsTrigger value="inspect" className="gap-1.5">
            <Layers className="h-4 w-4" aria-hidden="true" />
            <span>{t("tabInspect")}</span>
          </TabsTrigger>
        </TabsList>

        {/* ================================================================ */}
        {/* TAB 1: CJK & WEB FONT SUBSETTER                                  */}
        {/* ================================================================ */}
        <TabsContent value="subset" className="mt-4 space-y-4">
          <div className="grid gap-4 lg:grid-cols-12">
            {/* Left column: character selection */}
            <Card className="lg:col-span-7">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("subsetTextLabel")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Textarea
                    data-primary-input={activeTab === "subset" ? "" : undefined}
                    rows={5}
                    value={customText}
                    onChange={(e) => {
                      setCustomText(e.target.value)
                      setSubsetResult(null)
                    }}
                    placeholder={t("subsetTextPlaceholder")}
                    className="font-mono text-sm"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setCustomText(DEMO_SUBSET_COPY)
                        setSubsetResult(null)
                      }}
                    >
                      {t("subsetFillDemoText")}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={!customText}
                      onClick={() => {
                        setCustomText("")
                        setSubsetResult(null)
                      }}
                    >
                      {t("subsetTextClear")}
                    </Button>
                  </div>
                </div>

                {/* Built-in Character Presets */}
                <div className="space-y-2.5 rounded-[var(--md-sys-shape-corner-medium)] border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3.5">
                  <p className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                    {t("subsetPresetsTitle")}
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(
                      [
                        ["ascii", "presetAscii"],
                        ["latin1", "presetLatin1"],
                        ["numbersCurrency", "presetNumbersCurrency"],
                        ["cjkPunctuation", "presetCjkPunctuation"],
                      ] as const
                    ).map(([id, labelKey]) => (
                      <label
                        key={id}
                        className="flex cursor-pointer items-center gap-2 text-xs text-[var(--md-sys-color-on-surface)]"
                      >
                        <Checkbox
                          checked={selectedPresets[id]}
                          onCheckedChange={(checked) => {
                            void handleTogglePreset(id, checked === true)
                          }}
                        />
                        <span>{t(labelKey)}</span>
                      </label>
                    ))}
                  </div>
                  <div className="border-t border-[var(--md-sys-color-outline-variant)] pt-2">
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--md-sys-color-on-surface)]">
                      <Checkbox
                        checked={selectedPresets.cjk3500}
                        disabled={cjk3500Loading}
                        onCheckedChange={(checked) => {
                          void handleTogglePreset("cjk3500", checked === true)
                        }}
                      />
                      <span>{t("presetCjk3500")}</span>
                    </label>
                    {cjk3500Loading && (
                      <p className="mt-1 text-xs text-[var(--md-sys-color-primary)]">
                        {t("presetCjk3500Loading")}
                      </p>
                    )}
                    {selectedPresets.cjk3500 && cjk3500Codepoints && !cjk3500Loading && (
                      <p className="mt-1 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {interpolate(t("presetCjk3500Loaded"), {
                          count: cjk3500Codepoints.length,
                        })}
                      </p>
                    )}
                  </div>
                </div>

                {/* Custom Unicode Ranges */}
                <div className="space-y-1.5">
                  <Label htmlFor="subset-unicode-ranges">{t("subsetRangesLabel")}</Label>
                  <Input
                    id="subset-unicode-ranges"
                    value={customRangesRaw}
                    onChange={(e) => {
                      setCustomRangesRaw(e.target.value)
                      setSubsetResult(null)
                    }}
                    placeholder={t("subsetRangesPlaceholder")}
                    className="font-mono text-sm"
                  />
                  {parsedRanges.invalidTokens.length > 0 && (
                    <p className="text-xs text-[var(--md-sys-color-error)]">
                      {interpolate(t("subsetRangesInvalidWarning"), {
                        tokens: parsedRanges.invalidTokens.slice(0, 6).join(", "),
                      })}
                    </p>
                  )}
                  {parsedRanges.truncated && (
                    <p className="text-xs text-[var(--md-sys-color-tertiary)]">
                      {t("subsetRangesTruncatedWarning")}
                    </p>
                  )}
                </div>

                {/* Real-time Coverage Summary */}
                <div className="space-y-2 rounded-[var(--md-sys-shape-corner-medium)] border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-3">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-[var(--md-sys-shape-corner-small)] bg-[var(--md-sys-color-surface-container)] p-2">
                      <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("coverageRequested")}
                      </div>
                      <div className="text-lg font-semibold text-[var(--md-sys-color-on-surface)]">
                        {requestedCodepoints.length.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-[var(--md-sys-shape-corner-small)] bg-md-primary-container/50 p-2">
                      <div className="text-xs text-[var(--md-sys-color-on-primary-container)]">
                        {t("coverageMatched")}
                      </div>
                      <div className="text-lg font-semibold text-[var(--md-sys-color-on-primary-container)]">
                        {coverage ? coverage.matchedCodepoints.length.toLocaleString() : "-"}
                      </div>
                    </div>
                    <div className="rounded-[var(--md-sys-shape-corner-small)] bg-md-tertiary-container/50 p-2">
                      <div className="text-xs text-[var(--md-sys-color-on-tertiary-container)]">
                        {t("coverageMissing")}
                      </div>
                      <div className="text-lg font-semibold text-[var(--md-sys-color-on-tertiary-container)]">
                        {coverage ? coverage.missingCodepoints.length.toLocaleString() : "-"}
                      </div>
                    </div>
                  </div>
                  {requestedCodepoints.length === 0 ? (
                    <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("coverageNoneSelected")}
                    </p>
                  ) : coverage && coverage.missingCodepoints.length === 0 ? (
                    <p className="text-xs text-[var(--md-sys-color-primary)]">
                      {t("coverageAllHit")}
                    </p>
                  ) : coverage && coverage.missingCodepoints.length > 0 ? (
                    <div className="space-y-1 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      <span>{t("coverageMissingPreviewLabel")}</span>
                      <div className="break-all rounded bg-[var(--md-sys-color-surface-container-low)] p-2 font-mono">
                        {coverage.missingCodepoints
                          .slice(0, 60)
                          .map((cp) => String.fromCodePoint(cp))
                          .join(" ")}
                        {coverage.missingCodepoints.length > 60
                          ? ` ${interpolate(t("coverageMissingMore"), {
                              count: coverage.missingCodepoints.length - 60,
                            })}`
                          : ""}
                      </div>
                    </div>
                  ) : null}
                </div>
              </CardContent>
            </Card>

            {/* Right column: subsetting options & run */}
            <Card className="lg:col-span-5">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("subsetOptionsTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label>{t("targetFormatLabel")}</Label>
                  <Select
                    value={subsetTargetFormat}
                    onValueChange={(v) => {
                      setSubsetTargetFormat(v as SubsetTargetFormat)
                      setSubsetResult(null)
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="woff2">{t("formatWoff2")}</SelectItem>
                      <SelectItem
                        value="ttf"
                        disabled={session !== null && session.inspection.outlineFormat === "cff"}
                      >
                        {t("formatTtf")}
                      </SelectItem>
                      <SelectItem
                        value="otf"
                        disabled={
                          session !== null && session.inspection.outlineFormat === "truetype"
                        }
                      >
                        {t("formatOtf")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  {session && (
                    <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {interpolate(t("incompatibleOutlineHint"), {
                        outline:
                          session.inspection.outlineFormat === "cff" ? "CFF" : "TrueType",
                        native: nativeSfntFormat.toUpperCase(),
                      })}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label>{t("layoutFeaturesLabel")}</Label>
                  <Select
                    value={layoutFeatures}
                    onValueChange={(v) => {
                      setLayoutFeatures(v as LayoutFeaturePolicy)
                      setSubsetResult(null)
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="default">{t("layoutFeaturesDefault")}</SelectItem>
                      <SelectItem value="all">{t("layoutFeaturesAll")}</SelectItem>
                      <SelectItem value="none">{t("layoutFeaturesNone")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="strip-hinting" className="cursor-pointer text-xs leading-snug">
                    {t("stripHintingLabel")}
                  </Label>
                  <Switch
                    id="strip-hinting"
                    checked={stripHinting}
                    onCheckedChange={(v) => {
                      setStripHinting(v)
                      setSubsetResult(null)
                    }}
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <Label
                    htmlFor="retain-glyph-names"
                    className="cursor-pointer text-xs leading-snug"
                  >
                    {t("retainGlyphNamesLabel")}
                  </Label>
                  <Switch
                    id="retain-glyph-names"
                    checked={retainGlyphNames}
                    onCheckedChange={(v) => {
                      setRetainGlyphNames(v)
                      setSubsetResult(null)
                    }}
                  />
                </div>

                {subsetTargetFormat === "woff2" && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <Label>{t("woff2QualityLabel")}</Label>
                      <span className="text-[var(--md-sys-color-on-surface-variant)]">
                        {interpolate(t("woff2QualityHint"), { level: subsetWoff2Quality })}
                      </span>
                    </div>
                    <Slider
                      min={0}
                      max={11}
                      step={1}
                      value={[subsetWoff2Quality]}
                      onValueChange={([v]) => {
                        setSubsetWoff2Quality(v ?? 11)
                        setSubsetResult(null)
                      }}
                    />
                  </div>
                )}

                <Button
                  type="button"
                  className="w-full"
                  disabled={!session || isBusy || requestedCodepoints.length === 0}
                  onClick={() => void handleRunSubset()}
                >
                  {isBusy && taskStage === "subsetting" ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Scissors className="mr-2 h-4 w-4" aria-hidden="true" />
                  )}
                  {isBusy && taskStage === "subsetting"
                    ? t("runningSubsetBtn")
                    : t("runSubsetBtn")}
                </Button>
              </CardContent>
            </Card>
          </div>

          {/* Subset Output & @font-face CSS */}
          {subsetResult && (
            <Card className="border-[var(--md-sys-color-primary)]">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
                <CardTitle className="text-base">{t("subsetResultTitle")}</CardTitle>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">
                    {subsetResult.outputFormat.toUpperCase()}
                  </Badge>
                  <Badge variant="outline">
                    {interpolate(t("metricElapsed"), { ms: subsetResult.elapsedMs })}
                  </Badge>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => triggerDownload(subsetResult.file)}
                  >
                    <Download className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    {t("downloadSubsetBtn")}
                  </Button>
                  <SendToMenu
                    source="font-subsetter-subset-file"
                    value={subsetResult.file}
                    filename={subsetResult.file.name}
                  />
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-4">
                  <div className="rounded-[var(--md-sys-shape-corner-medium)] bg-[var(--md-sys-color-surface-container)] p-3">
                    <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("metricBeforeSize")}
                    </div>
                    <div className="text-lg font-semibold">
                      {formatByteSize(subsetResult.beforeBytes)}
                    </div>
                  </div>
                  <div className="rounded-[var(--md-sys-shape-corner-medium)] bg-[var(--md-sys-color-surface-container)] p-3">
                    <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("metricAfterSize")}
                    </div>
                    <div className="text-lg font-semibold text-[var(--md-sys-color-primary)]">
                      {formatByteSize(subsetResult.afterBytes)}
                    </div>
                  </div>
                  <div className="rounded-[var(--md-sys-shape-corner-medium)] bg-md-primary-container/60 p-3">
                    <div className="text-xs text-[var(--md-sys-color-on-primary-container)]">
                      {t("metricReduction")}
                    </div>
                    <div className="text-lg font-bold text-[var(--md-sys-color-on-primary-container)]">
                      {formatSizeDeltaPercent(
                        subsetResult.beforeBytes,
                        subsetResult.afterBytes,
                      )}
                    </div>
                  </div>
                  <div className="rounded-[var(--md-sys-shape-corner-medium)] bg-[var(--md-sys-color-surface-container)] p-3">
                    <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("metricKeptGlyphs")}
                    </div>
                    <div className="text-sm font-semibold">
                      {interpolate(t("metricKeptSummary"), {
                        glyphs: subsetResult.keptGlyphCount,
                        codepoints: subsetResult.keptCodepointCount,
                      })}
                    </div>
                  </div>
                </div>

                {/* @font-face CSS with exact unicode-range */}
                <div className="space-y-3 rounded-[var(--md-sys-shape-corner-medium)] border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      <FileCode2 className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                      <span>{t("subsetCssTitle")}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          void copyWithFeedback(
                            subsetCssSnippet,
                            "subset-css",
                            t("copyCssToast"),
                          )
                        }
                      >
                        {copiedKey === "subset-css" ? (
                          <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {copiedKey === "subset-css" ? t("copiedBtn") : t("copyCssBtn")}
                      </Button>
                      <SendToMenu
                        source="font-subsetter-subset-css"
                        value={subsetCssSnippet}
                        filename="font-face-subset.css"
                      />
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label htmlFor="subset-css-family" className="text-xs">
                        {t("cssFamilyLabel")}
                      </Label>
                      <Input
                        id="subset-css-family"
                        value={subsetCssFamily}
                        onChange={(e) => setSubsetCssFamily(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="subset-css-url" className="text-xs">
                        {t("cssUrlLabel")}
                      </Label>
                      <Input
                        id="subset-css-url"
                        value={subsetCssUrl}
                        onChange={(e) => setSubsetCssUrl(e.target.value)}
                        className="h-8 font-mono text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">{t("cssDisplayLabel")}</Label>
                      <Select
                        value={subsetCssDisplay}
                        onValueChange={(v) => setSubsetCssDisplay(v as FontDisplayValue)}
                      >
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="swap">swap</SelectItem>
                          <SelectItem value="block">block</SelectItem>
                          <SelectItem value="fallback">fallback</SelectItem>
                          <SelectItem value="optional">optional</SelectItem>
                          <SelectItem value="auto">auto</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <pre className="overflow-x-auto rounded-[var(--md-sys-shape-corner-small)] border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-3 font-mono text-xs text-[var(--md-sys-color-on-surface)]">
                    <code>{subsetCssSnippet}</code>
                  </pre>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* ================================================================ */}
        {/* TAB 2: TTF / OTF <-> WOFF2 FORMAT CONVERTER                      */}
        {/* ================================================================ */}
        <TabsContent value="convert" className="mt-4 space-y-4">
          <div className="grid gap-4 lg:grid-cols-12">
            <Card className="lg:col-span-6">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("convertTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  {t("convertDesc")}
                </p>

                <div className="space-y-2">
                  <Label>{t("convertTargetLabel")}</Label>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => {
                        setConvertTarget("woff2")
                        setConvertResult(null)
                      }}
                      className={`rounded-[var(--md-sys-shape-corner-medium)] border p-3 text-left transition-colors ${
                        convertTarget === "woff2"
                          ? "border-[var(--md-sys-color-primary)] bg-md-primary-container/40"
                          : "border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]"
                      }`}
                    >
                      <div className="text-sm font-semibold">{t("convertToWoff2Title")}</div>
                      <p className="mt-1 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("convertToWoff2Desc")}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConvertTarget("sfnt")
                        setConvertResult(null)
                      }}
                      className={`rounded-[var(--md-sys-shape-corner-medium)] border p-3 text-left transition-colors ${
                        convertTarget === "sfnt"
                          ? "border-[var(--md-sys-color-primary)] bg-md-primary-container/40"
                          : "border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]"
                      }`}
                    >
                      <div className="text-sm font-semibold">
                        {interpolate(t("convertToSfntTitle"), {
                          native: nativeSfntFormat.toUpperCase(),
                        })}
                      </div>
                      <p className="mt-1 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {interpolate(t("convertToSfntDesc"), {
                          native: nativeSfntFormat.toUpperCase(),
                        })}
                      </p>
                    </button>
                  </div>
                </div>

                {convertTarget === "woff2" && (
                  <div className="space-y-3 rounded-[var(--md-sys-shape-corner-medium)] border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <Label>{t("woff2QualityLabel")}</Label>
                        <span className="text-[var(--md-sys-color-on-surface-variant)]">
                          {interpolate(t("woff2QualityHint"), {
                            level: convertWoff2Quality,
                          })}
                        </span>
                      </div>
                      <Slider
                        min={0}
                        max={11}
                        step={1}
                        value={[convertWoff2Quality]}
                        onValueChange={([v]) => {
                          setConvertWoff2Quality(v ?? 11)
                          setConvertResult(null)
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <Label
                        htmlFor="convert-allow-transforms"
                        className="cursor-pointer text-xs"
                      >
                        {t("convertAllowTransformsLabel")}
                      </Label>
                      <Switch
                        id="convert-allow-transforms"
                        checked={convertAllowTransforms}
                        onCheckedChange={(v) => {
                          setConvertAllowTransforms(v)
                          setConvertResult(null)
                        }}
                      />
                    </div>
                  </div>
                )}

                <Button
                  type="button"
                  className="w-full"
                  disabled={!session || isBusy}
                  onClick={() => void handleRunConvert()}
                >
                  {isBusy && taskStage === "converting" ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
                  )}
                  {isBusy && taskStage === "converting"
                    ? t("runningConvertBtn")
                    : t("runConvertBtn")}
                </Button>
              </CardContent>
            </Card>

            {/* Right column: @font-face CSS configuration */}
            <Card className="lg:col-span-6">
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
                <CardTitle className="text-base">{t("convertCssConfigTitle")}</CardTitle>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      void copyWithFeedback(
                        convertCssSnippet,
                        "convert-css",
                        t("copyCssToast"),
                      )
                    }
                  >
                    {copiedKey === "convert-css" ? (
                      <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {copiedKey === "convert-css" ? t("copiedBtn") : t("copyCssBtn")}
                  </Button>
                  <SendToMenu
                    source="font-subsetter-convert-css"
                    value={convertCssSnippet}
                    filename="font-face.css"
                  />
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="convert-css-family" className="text-xs">
                      {t("cssFamilyLabel")}
                    </Label>
                    <Input
                      id="convert-css-family"
                      data-primary-input={activeTab === "convert" ? "" : undefined}
                      value={convertCssFamily}
                      onChange={(e) => setConvertCssFamily(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="convert-css-url" className="text-xs">
                      {t("cssUrlLabel")}
                    </Label>
                    <Input
                      id="convert-css-url"
                      value={convertCssUrl}
                      onChange={(e) => setConvertCssUrl(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label htmlFor="convert-css-weight" className="text-xs">
                      {t("cssWeightLabel")}
                    </Label>
                    <Input
                      id="convert-css-weight"
                      value={convertCssWeight}
                      onChange={(e) => setConvertCssWeight(e.target.value)}
                      placeholder="400"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">{t("cssStyleLabel")}</Label>
                    <Select
                      value={convertCssStyle}
                      onValueChange={(v) => setConvertCssStyle(v as FontStyleValue)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="normal">normal</SelectItem>
                        <SelectItem value="italic">italic</SelectItem>
                        <SelectItem value="oblique">oblique</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">{t("cssDisplayLabel")}</Label>
                    <Select
                      value={convertCssDisplay}
                      onValueChange={(v) => setConvertCssDisplay(v as FontDisplayValue)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="swap">swap</SelectItem>
                        <SelectItem value="block">block</SelectItem>
                        <SelectItem value="fallback">fallback</SelectItem>
                        <SelectItem value="optional">optional</SelectItem>
                        <SelectItem value="auto">auto</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <pre className="overflow-x-auto rounded-[var(--md-sys-shape-corner-small)] border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3 font-mono text-xs text-[var(--md-sys-color-on-surface)]">
                  <code>{convertCssSnippet}</code>
                </pre>
              </CardContent>
            </Card>
          </div>

          {convertResult && (
            <Card className="border-[var(--md-sys-color-primary)]">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
                <CardTitle className="text-base">{t("convertResultTitle")}</CardTitle>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">
                    {convertResult.outputFormat.toUpperCase()}
                  </Badge>
                  <Badge variant="outline">
                    {interpolate(t("metricElapsed"), { ms: convertResult.elapsedMs })}
                  </Badge>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => triggerDownload(convertResult.file)}
                  >
                    <Download className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    {t("downloadConvertedBtn")}
                  </Button>
                  <SendToMenu
                    source="font-subsetter-convert-file"
                    value={convertResult.file}
                    filename={convertResult.file.name}
                  />
                </div>
              </CardHeader>
              <CardContent>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-[var(--md-sys-shape-corner-medium)] bg-[var(--md-sys-color-surface-container)] p-3">
                    <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("metricBeforeSize")}
                    </div>
                    <div className="text-lg font-semibold">
                      {formatByteSize(convertResult.beforeBytes)}
                    </div>
                  </div>
                  <div className="rounded-[var(--md-sys-shape-corner-medium)] bg-[var(--md-sys-color-surface-container)] p-3">
                    <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("metricAfterSize")}
                    </div>
                    <div className="text-lg font-semibold text-[var(--md-sys-color-primary)]">
                      {formatByteSize(convertResult.afterBytes)}
                    </div>
                  </div>
                  <div className="rounded-[var(--md-sys-shape-corner-medium)] bg-md-primary-container/60 p-3">
                    <div className="text-xs text-[var(--md-sys-color-on-primary-container)]">
                      {t("metricReduction")}
                    </div>
                    <div className="text-lg font-bold text-[var(--md-sys-color-on-primary-container)]">
                      {formatSizeDeltaPercent(
                        convertResult.beforeBytes,
                        convertResult.afterBytes,
                      )}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* ================================================================ */}
        {/* TAB 3: INSPECTOR, VARIABLE AXES & PAGINATED GLYPH GRID           */}
        {/* ================================================================ */}
        <TabsContent value="inspect" className="mt-4 space-y-4">
          {/* Glyph Search Bar (always mounted on activeTab === "inspect" so data-primary-input is guaranteed unique) */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Search className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                  <span>{t("glyphGridTitle")}</span>
                </CardTitle>
                {session && (
                  <span className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {interpolate(t("glyphTotalCount"), {
                      matched: filteredGlyphs.length,
                      total: session.inspection.numGlyphs,
                    })}
                  </span>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="glyph-search-input" className="text-xs">
                  {t("glyphSearchLabel")}
                </Label>
                <Input
                  id="glyph-search-input"
                  data-primary-input={activeTab === "inspect" ? "" : undefined}
                  value={glyphQuery}
                  onChange={(e) => {
                    setGlyphQuery(e.target.value)
                    setGlyphPage(1)
                  }}
                  placeholder={t("glyphSearchPlaceholder")}
                />
              </div>

              {!session ? (
                <div className="rounded-[var(--md-sys-shape-corner-medium)] border border-dashed border-[var(--md-sys-color-outline-variant)] p-6 text-center">
                  <p className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                    {t("emptyFontPromptTitle")}
                  </p>
                  <p className="mt-1 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("emptyFontPromptDesc")}
                  </p>
                </div>
              ) : (
                <div className="grid gap-4 lg:grid-cols-12">
                  {/* Paginated SVG Glyph Tiles */}
                  <div className="space-y-3 lg:col-span-8">
                    {pageGlyphVectors.length === 0 ? (
                      <div className="rounded-[var(--md-sys-shape-corner-medium)] border border-[var(--md-sys-color-outline-variant)] p-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                        {t("glyphNoMatches")}
                      </div>
                    ) : (
                      <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8">
                        {pageGlyphVectors.map((glyph) => {
                          const isSelected = selectedGlyphId === glyph.id
                          return (
                            <button
                              key={glyph.id}
                              type="button"
                              onClick={() => setSelectedGlyphId(glyph.id)}
                              className={`flex flex-col items-center justify-between rounded-[var(--md-sys-shape-corner-small)] border p-2 text-center transition-colors ${
                                isSelected
                                  ? "border-[var(--md-sys-color-primary)] bg-md-primary-container/50"
                                  : "border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] hover:border-[var(--md-sys-color-primary)]"
                              }`}
                            >
                              <svg
                                viewBox={glyph.viewBox}
                                className="h-10 w-10 text-[var(--md-sys-color-on-surface)]"
                                aria-hidden="true"
                              >
                                <path d={glyph.pathData} fill="currentColor" />
                              </svg>
                              <span className="mt-1 w-full truncate font-mono text-[10px] text-[var(--md-sys-color-on-surface-variant)]">
                                {glyph.unicode !== null
                                  ? `U+${formatCodepointHex(glyph.unicode)}`
                                  : glyph.name}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    )}

                    {/* Pagination controls */}
                    <div className="flex items-center justify-between border-t border-[var(--md-sys-color-outline-variant)] pt-3">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={clampedGlyphPage <= 1}
                        onClick={() => setGlyphPage((p) => Math.max(1, p - 1))}
                      >
                        <ChevronLeft className="mr-1 h-4 w-4" aria-hidden="true" />
                        {t("glyphPrevPage")}
                      </Button>
                      <span className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {interpolate(t("glyphPageInfo"), {
                          page: clampedGlyphPage,
                          total: totalGlyphPages,
                        })}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={clampedGlyphPage >= totalGlyphPages}
                        onClick={() =>
                          setGlyphPage((p) => Math.min(totalGlyphPages, p + 1))
                        }
                      >
                        {t("glyphNextPage")}
                        <ChevronRight className="ml-1 h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>

                  {/* Selected Glyph Inspector */}
                  <div className="rounded-[var(--md-sys-shape-corner-medium)] border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-4 lg:col-span-4">
                    <h3 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      {t("glyphDetailTitle")}
                    </h3>
                    {!selectedGlyphVector ? (
                      <p className="mt-3 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("glyphDetailEmpty")}
                      </p>
                    ) : (
                      <div className="mt-3 space-y-3">
                        <div className="flex items-center justify-center rounded-[var(--md-sys-shape-corner-small)] border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-4">
                          <svg
                            viewBox={selectedGlyphVector.viewBox}
                            className="h-32 w-32 text-[var(--md-sys-color-on-surface)]"
                            role="img"
                            aria-label={selectedGlyphVector.name}
                          >
                            <path d={selectedGlyphVector.pathData} fill="currentColor" />
                          </svg>
                        </div>
                        <dl className="grid grid-cols-2 gap-2 text-xs">
                          <div>
                            <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                              {t("glyphDetailId")}
                            </dt>
                            <dd className="font-mono font-medium">#{selectedGlyphVector.id}</dd>
                          </div>
                          <div>
                            <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                              {t("glyphDetailName")}
                            </dt>
                            <dd className="truncate font-mono font-medium">
                              {selectedGlyphVector.name}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                              {t("glyphDetailCodepoint")}
                            </dt>
                            <dd className="font-mono font-medium">
                              {selectedGlyphVector.unicode !== null
                                ? `U+${formatCodepointHex(selectedGlyphVector.unicode)}`
                                : t("glyphDetailUnmapped")}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                              {t("glyphDetailAdvance")}
                            </dt>
                            <dd className="font-mono font-medium">
                              {selectedGlyphVector.advanceWidth}
                            </dd>
                          </div>
                          <div className="col-span-2">
                            <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                              {t("glyphDetailBbox")}
                            </dt>
                            <dd className="font-mono font-medium">
                              x[{selectedGlyphVector.bbox.x1}, {selectedGlyphVector.bbox.x2}] · y[
                              {selectedGlyphVector.bbox.y1}, {selectedGlyphVector.bbox.y2}]
                            </dd>
                          </div>
                        </dl>

                        {selectedGlyphVector.unicode !== null && (
                          <div className="flex flex-col gap-1.5 pt-1">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                const ch = String.fromCodePoint(selectedGlyphVector.unicode!)
                                void copyWithFeedback(
                                  ch,
                                  "glyph-char",
                                  interpolate(t("glyphCopiedToast"), { value: ch }),
                                )
                              }}
                            >
                              <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                              {t("copyCharBtn")} ({String.fromCodePoint(selectedGlyphVector.unicode)})
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                const cssEsc = formatGlyphCssEscape(
                                  selectedGlyphVector.unicode!,
                                )
                                void copyWithFeedback(
                                  cssEsc,
                                  "glyph-css",
                                  interpolate(t("glyphCopiedToast"), { value: cssEsc }),
                                )
                              }}
                            >
                              <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                              {t("copyCssEscapeBtn")} (
                              {formatGlyphCssEscape(selectedGlyphVector.unicode)})
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                const entity = formatGlyphHtmlEntity(
                                  selectedGlyphVector.unicode!,
                                )
                                void copyWithFeedback(
                                  entity,
                                  "glyph-html",
                                  interpolate(t("glyphCopiedToast"), { value: entity }),
                                )
                              }}
                            >
                              <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                              {t("copyHtmlEntityBtn")} (
                              {formatGlyphHtmlEntity(selectedGlyphVector.unicode)})
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Live Specimen & Variable Axes (fvar) Preview */}
          {session && (
            <Card>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Sliders className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                  <span>{t("inspectSpecimenTitle")}</span>
                </CardTitle>
                {session.inspection.variableAxes.length > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const defaults: Record<string, number> = {}
                      for (const axis of session.inspection.variableAxes) {
                        defaults[axis.tag] = axis.defaultValue
                      }
                      setAxisValues(defaults)
                    }}
                  >
                    <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    {t("inspectResetAxesBtn")}
                  </Button>
                )}
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-6">
                    <Input
                      value={specimenText}
                      onChange={(e) => setSpecimenText(e.target.value)}
                      placeholder={t("inspectSpecimenPlaceholder")}
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-3">
                    <div className="flex justify-between text-xs">
                      <span>{t("inspectFontSizeLabel")}</span>
                      <span className="font-mono">{specimenSize}px</span>
                    </div>
                    <Slider
                      min={14}
                      max={96}
                      step={2}
                      value={[specimenSize]}
                      onValueChange={([v]) => setSpecimenSize(v ?? 36)}
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-3">
                    <div className="flex justify-between text-xs">
                      <span>{t("inspectLineHeightLabel")}</span>
                      <span className="font-mono">{specimenLineHeight.toFixed(1)}</span>
                    </div>
                    <Slider
                      min={1}
                      max={2.4}
                      step={0.1}
                      value={[specimenLineHeight]}
                      onValueChange={([v]) => setSpecimenLineHeight(v ?? 1.4)}
                    />
                  </div>
                </div>

                {/* Variable Axes Sliders (fvar) */}
                {session.inspection.variableAxes.length > 0 ? (
                  <div className="space-y-3 rounded-[var(--md-sys-shape-corner-medium)] border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3.5">
                    {session.inspection.variableInstances.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {t("inspectVariableInstancesLabel")}
                        </span>
                        {session.inspection.variableInstances.map((inst, idx) => (
                          <Button
                            key={`${inst.name}-${idx}`}
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-xs"
                            onClick={() =>
                              setAxisValues((prev) => ({ ...prev, ...inst.coordinates }))
                            }
                          >
                            {inst.name}
                          </Button>
                        ))}
                      </div>
                    )}
                    <div className="grid gap-3 sm:grid-cols-2">
                      {session.inspection.variableAxes.map((axis) => {
                        const currentVal = axisValues[axis.tag] ?? axis.defaultValue
                        const step = axis.maxValue - axis.minValue <= 10 ? 0.1 : 1
                        return (
                          <div key={axis.tag} className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium">
                                {axis.name}{" "}
                                <code className="text-[var(--md-sys-color-primary)]">
                                  {axis.tag}
                                </code>
                              </span>
                              <span className="font-mono text-[var(--md-sys-color-on-surface-variant)]">
                                {currentVal} ({axis.minValue}..{axis.maxValue})
                              </span>
                            </div>
                            <Slider
                              min={axis.minValue}
                              max={axis.maxValue}
                              step={step}
                              value={[currentVal]}
                              onValueChange={([v]) =>
                                setAxisValues((prev) => ({
                                  ...prev,
                                  [axis.tag]: v ?? axis.defaultValue,
                                }))
                              }
                            />
                          </div>
                        )
                      })}
                    </div>
                    <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("inspectVariationCssLabel")}:{" "}
                      <code className="font-mono text-[var(--md-sys-color-on-surface)]">
                        font-variation-settings: {variationSettingsCss};
                      </code>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("inspectStaticFontNotice")}
                  </p>
                )}

                {/* Rendered Specimen Stage */}
                <div
                  className="min-h-28 break-words rounded-[var(--md-sys-shape-corner-medium)] border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-5 text-[var(--md-sys-color-on-surface)]"
                  style={{
                    fontFamily: previewFamilyName ? `"${previewFamilyName}", sans-serif` : undefined,
                    fontSize: `${specimenSize}px`,
                    lineHeight: specimenLineHeight,
                    fontVariationSettings:
                      session.inspection.variableAxes.length > 0
                        ? variationSettingsCss
                        : undefined,
                  }}
                >
                  {effectiveSpecimen}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Metadata & OpenType Tables */}
          {session && (
            <div className="grid gap-4 lg:grid-cols-12">
              <Card className="lg:col-span-6">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">{t("inspectMetadataTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <dl className="grid grid-cols-2 gap-3">
                    <div>
                      <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                        {t("metaFamily")}
                      </dt>
                      <dd className="mt-0.5 font-medium">{session.inspection.familyName}</dd>
                    </div>
                    <div>
                      <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                        {t("metaSubfamily")}
                      </dt>
                      <dd className="mt-0.5 font-medium">{session.inspection.subfamilyName}</dd>
                    </div>
                    <div>
                      <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                        {t("metaFullName")}
                      </dt>
                      <dd className="mt-0.5 font-medium">
                        {session.inspection.fullName || t("metaEmptyValue")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                        {t("metaPostScript")}
                      </dt>
                      <dd className="mt-0.5 font-mono">
                        {session.inspection.postScriptName || t("metaEmptyValue")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                        {t("metaVersion")}
                      </dt>
                      <dd className="mt-0.5 font-mono">
                        {session.inspection.version || t("metaEmptyValue")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                        {t("metaMetrics")}
                      </dt>
                      <dd className="mt-0.5 font-mono">
                        {session.inspection.unitsPerEm} / {session.inspection.ascender} /{" "}
                        {session.inspection.descender}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                        {t("metaCoverage")}
                      </dt>
                      <dd className="mt-0.5 font-mono">
                        {interpolate(t("metaCoverageDetail"), {
                          ascii: session.inspection.asciiCount,
                          latin1: session.inspection.latin1Count,
                          cjk: session.inspection.cjkCount,
                        })}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                        {t("metaDesigner")}
                      </dt>
                      <dd className="mt-0.5">
                        {[session.inspection.designer, session.inspection.manufacturer]
                          .filter(Boolean)
                          .join(" · ") || t("metaEmptyValue")}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                        {t("metaCopyright")}
                      </dt>
                      <dd className="mt-0.5 max-h-20 overflow-y-auto rounded bg-[var(--md-sys-color-surface-container-low)] p-2 text-[var(--md-sys-color-on-surface-variant)]">
                        {session.inspection.copyright || t("metaEmptyValue")}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                        {t("metaLicense")}
                      </dt>
                      <dd className="mt-0.5 max-h-24 overflow-y-auto rounded bg-[var(--md-sys-color-surface-container-low)] p-2 text-[var(--md-sys-color-on-surface-variant)]">
                        {session.inspection.license ||
                          session.inspection.licenseUrl ||
                          t("metaEmptyValue")}
                      </dd>
                    </div>
                  </dl>

                  {/* OpenType Feature Tags */}
                  <div className="space-y-1.5 border-t border-[var(--md-sys-color-outline-variant)] pt-3">
                    <div className="font-medium text-[var(--md-sys-color-on-surface)]">
                      {t("metaFeaturesTitle")}
                    </div>
                    {session.inspection.featureTags.length === 0 &&
                    session.inspection.scriptTags.length === 0 ? (
                      <p className="text-[var(--md-sys-color-on-surface-variant)]">
                        {t("metaNoFeatures")}
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {session.inspection.scriptTags.map((sc) => (
                          <Badge key={`sc-${sc}`} variant="secondary" className="font-mono">
                            {sc}
                          </Badge>
                        ))}
                        {session.inspection.featureTags.map((feat) => (
                          <Badge key={`ft-${feat}`} variant="outline" className="font-mono">
                            {feat}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>

              {/* SFNT Table Breakdown */}
              <Card className="lg:col-span-6">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">
                    {interpolate(t("inspectTablesTitle"), {
                      count: session.inspection.tables.length,
                    })}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="max-h-96 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[var(--md-sys-color-outline-variant)] text-[var(--md-sys-color-on-surface-variant)]">
                        <tr>
                          <th className="py-1.5 pr-2 font-medium">{t("tableColTag")}</th>
                          <th className="py-1.5 px-2 text-right font-medium">
                            {t("tableColSize")}
                          </th>
                          <th className="py-1.5 pl-2 font-medium">{t("tableColShare")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--md-sys-color-outline-variant)]">
                        {session.inspection.tables.map((tbl) => (
                          <tr key={tbl.tag}>
                            <td className="py-1.5 pr-2 font-mono font-semibold">{tbl.tag}</td>
                            <td className="py-1.5 px-2 text-right font-mono">
                              {formatByteSize(tbl.length)}
                            </td>
                            <td className="py-1.5 pl-2">
                              <div className="flex items-center gap-2">
                                <div className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--md-sys-color-surface-container-high)]">
                                  <div
                                    className="h-full rounded-full bg-md-primary/70"
                                    style={{ width: `${Math.min(100, Math.max(2, tbl.percent))}%` }}
                                  />
                                </div>
                                <span className="w-12 text-right font-mono text-[var(--md-sys-color-on-surface-variant)]">
                                  {tbl.percent.toFixed(1)}%
                                </span>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
