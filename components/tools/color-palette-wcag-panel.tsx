"use client"

import type React from "react"
import Link from "next/link"
import { useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  CheckCircle2,
  Contrast,
  Copy,
  Download,
  Eye,
  Grid3X3,
  Palette,
  SlidersHorizontal,
  Sparkles,
  Wand2,
  XCircle,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import { downloadBlob } from "@/lib/object-url"
import { transferText } from "@/lib/tool-transfer"
import { zhColorPaletteWcag } from "@/lib/translations/zh-namespaces/colorPaletteWcag"
import {
  BRAND_COLOR_PRESETS,
  CONTRAST_PRESETS,
  ColorPaletteWcagError,
  buildAccessiblePairingsMatrix,
  evaluateCvdSimulations,
  evaluateWcagContrast,
  exportCssVariables,
  exportDesignTokensJson,
  exportPaletteSvg,
  exportTailwindV3,
  exportTailwindV4,
  formatContrastRatio,
  formatOklchCss,
  generateOklchScale,
  sanitizeTokenName,
  suggestAccessibleFixes,
  tryParseColorValue,
  type AccessibleFixCandidate,
  type ColorPaletteWcagErrorCode,
  type CvdType,
  type GamutStatus,
  type OklchScaleSwatch,
  type WcagGrade,
} from "@/lib/color-palette-wcag-tools"

const SURFACE_CARD =
  "rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)]"

type MainTab = "contrast" | "palette"
type ExportFormat = "tw4" | "tw3" | "css" | "json" | "svg"
type MatrixFilter = "all" | "aa" | "aaa"

function gradeBadgeClass(grade: WcagGrade): string {
  switch (grade) {
    case "AAA":
    case "AA":
      return "border-transparent bg-[var(--md-sys-color-success-container)] text-[var(--md-sys-color-on-success-container)]"
    case "AA-Large":
      return "border-transparent bg-[var(--md-sys-color-warning-container)] text-[var(--md-sys-color-on-warning-container)]"
    case "Fail":
      return "border-transparent bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)]"
  }
}

function gradeTranslationKey(grade: WcagGrade): string {
  switch (grade) {
    case "AAA":
      return "grade_AAA"
    case "AA":
      return "grade_AA"
    case "AA-Large":
      return "grade_AALarge"
    case "Fail":
      return "grade_Fail"
  }
}

function gamutBadgeClass(gamut: GamutStatus): string {
  if (gamut === "srgb") {
    return "border-transparent bg-[var(--md-sys-color-success-container)] text-[var(--md-sys-color-on-success-container)]"
  }
  if (gamut === "p3") {
    return "border-transparent bg-[var(--md-sys-color-warning-container)] text-[var(--md-sys-color-on-warning-container)]"
  }
  return "border-transparent bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)]"
}

function gamutTranslationKey(gamut: GamutStatus): string {
  if (gamut === "srgb") return "gamutSrgb"
  if (gamut === "p3") return "gamutP3"
  return "gamutOut"
}

function errorTranslationKey(code: ColorPaletteWcagErrorCode): string {
  switch (code) {
    case "emptyInput":
      return "error_emptyInput"
    case "invalidCanvasColor":
      return "error_invalidCanvasColor"
    case "invalidColor":
      return "error_invalidColor"
  }
}

function cvdTitleKey(type: CvdType): string {
  return `cvd_${type}`
}

function cvdDescKey(type: CvdType): string {
  return `cvd_${type}Desc`
}

export function ColorPaletteWcagPanel({
  embedded = false,
  initialColor,
}: {
  embedded?: boolean
  initialColor?: string
}) {
  const t = useTranslations("colorPaletteWcag", zhColorPaletteWcag)
  const { toast } = useToast()
  const runtimeParams = useToolRuntimeParams()

  const validInitialColor = initialColor && tryParseColorValue(initialColor) ? initialColor : null
  const [activeTab, setActiveTab] = useState<MainTab>("contrast")

  // Tab 1: WCAG Contrast & CVD state
  const [fgInput, setFgInput] = useState(() => validInitialColor ?? "#5eb07c")
  const [bgInput, setBgInput] = useState("#ffffff")
  const [canvasInput, setCanvasInput] = useState("#ffffff")

  // Tab 2: OKLCH 50-950 Scale state
  const [brandInput, setBrandInput] = useState(() => validInitialColor ?? "#1b6b3a")
  const [tokenName, setTokenName] = useState("matcha")
  const [anchorInput, setAnchorInput] = useState(true)
  const [chromaRetention, setChromaRetention] = useState(1.0)
  const [matrixFilter, setMatrixFilter] = useState<MatrixFilter>("all")
  const [exportFormat, setExportFormat] = useState<ExportFormat>("tw4")
  const [cssValueFormat, setCssValueFormat] = useState<"oklch" | "hex">("oklch")

  // Copy feedback
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  // Support deep-link feature switching from Command Palette
  const runtimeFeature = runtimeParams?.feature
  useEffect(() => {
    if (!runtimeFeature) return
    if (runtimeFeature === "palette" || runtimeFeature === "scale" || runtimeFeature === "tokens") {
      setActiveTab("palette")
    } else if (runtimeFeature === "contrast" || runtimeFeature === "cvd" || runtimeFeature === "wcag") {
      setActiveTab("contrast")
    }
  }, [runtimeFeature])

  // Receive incoming color from other tools (e.g. /tools/color via SendToMenu)
  useIncomingInput((transfer) => {
    const raw = transferText(transfer.value)
    if (!raw) return
    const trimmed = raw.trim()
    if (!trimmed) return
    const parsed = tryParseColorValue(trimmed)
    if (!parsed) {
      toast({ title: t("incomingColorInvalid"), variant: "destructive" })
      return
    }
    setFgInput(trimmed)
    setBrandInput(trimmed)
    toast({ title: t("incomingColorApplied").replace("{color}", parsed.hex.toUpperCase()) })
  })

  const handleCopy = (id: string, value: string, customToast?: string) => {
    if (!value) return
    void copyTextToClipboard(value).then((ok) => {
      if (!ok) return
      setCopiedId(id)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current))
      }, 1800)
      if (customToast) {
        toast({ title: customToast })
      }
    })
  }

  // Tab 1 derived calculations
  const parsedFg = useMemo(() => tryParseColorValue(fgInput), [fgInput])
  const parsedBg = useMemo(() => tryParseColorValue(bgInput), [bgInput])
  const parsedCanvas = useMemo(() => tryParseColorValue(canvasInput), [canvasInput])

  const contrastState = useMemo(() => {
    try {
      const evaluation = evaluateWcagContrast(fgInput, bgInput, canvasInput)
      const aaFixes = suggestAccessibleFixes(evaluation, 4.5)
      const aaaFixes = suggestAccessibleFixes(evaluation, 7.0)
      const cvdSimulations = evaluateCvdSimulations(evaluation)
      return { evaluation, aaFixes, aaaFixes, cvdSimulations, errorCode: null as ColorPaletteWcagErrorCode | null }
    } catch (error) {
      const errorCode: ColorPaletteWcagErrorCode =
        error instanceof ColorPaletteWcagError ? error.code : "invalidColor"
      return {
        evaluation: null,
        aaFixes: null,
        aaaFixes: null,
        cvdSimulations: [],
        errorCode,
      }
    }
  }, [fgInput, bgInput, canvasInput])

  const handleSwapColors = () => {
    setFgInput(bgInput)
    setBgInput(fgInput)
  }

  const handleApplyContrastPreset = (presetFg: string, presetBg: string, presetCanvas?: string) => {
    setFgInput(presetFg)
    setBgInput(presetBg)
    if (presetCanvas) setCanvasInput(presetCanvas)
  }

  const handleFgOpacityChange = (percent: number) => {
    if (!parsedFg) return
    const alpha = Math.max(0, Math.min(1, percent / 100))
    if (alpha >= 0.999) {
      setFgInput(parsedFg.hex)
    } else {
      const { r, g, b } = parsedFg.rgb255
      setFgInput(`rgba(${r}, ${g}, ${b}, ${Number(alpha.toFixed(2))})`)
    }
  }

  const handleApplyFix = (candidate: AccessibleFixCandidate) => {
    if (candidate.target === "foreground") {
      setFgInput(candidate.outputValue)
    } else {
      setBgInput(candidate.outputValue)
    }
    const targetName =
      candidate.target === "foreground" ? t("autoFixTargetNameFg") : t("autoFixTargetNameBg")
    toast({
      title: t("autoFixAppliedToast")
        .replace("{target}", targetName)
        .replace("{color}", candidate.outputValue),
    })
  }

  // Tab 2 derived calculations
  const parsedBrand = useMemo(() => tryParseColorValue(brandInput), [brandInput])

  const scaleState = useMemo(() => {
    try {
      const scale = generateOklchScale(brandInput, { anchorInput, chromaRetention })
      const matrix = buildAccessiblePairingsMatrix(scale.swatches)
      return { scale, matrix, errorCode: null as ColorPaletteWcagErrorCode | null }
    } catch (error) {
      const errorCode: ColorPaletteWcagErrorCode =
        error instanceof ColorPaletteWcagError ? error.code : "invalidColor"
      return { scale: null, matrix: null, errorCode }
    }
  }, [brandInput, anchorInput, chromaRetention])

  const sanitizedSlug = useMemo(() => sanitizeTokenName(tokenName), [tokenName])

  const svgExportCode = useMemo(() => {
    if (!scaleState.scale) return ""
    return exportPaletteSvg(scaleState.scale.swatches, tokenName)
  }, [scaleState.scale, tokenName])

  const activeExportBundle = useMemo(() => {
    if (!scaleState.scale) {
      return { code: "", filename: `${sanitizedSlug}.txt`, mime: "text/plain;charset=utf-8" }
    }
    const swatches = scaleState.scale.swatches
    switch (exportFormat) {
      case "tw4":
        return {
          code: exportTailwindV4(swatches, tokenName),
          filename: `${sanitizedSlug}-tailwind-v4.css`,
          mime: "text/css;charset=utf-8",
        }
      case "tw3":
        return {
          code: exportTailwindV3(swatches, tokenName),
          filename: `${sanitizedSlug}-tailwind.config.js`,
          mime: "text/javascript;charset=utf-8",
        }
      case "css":
        return {
          code: exportCssVariables(swatches, tokenName, cssValueFormat),
          filename: `${sanitizedSlug}-tokens.css`,
          mime: "text/css;charset=utf-8",
        }
      case "json":
        return {
          code: exportDesignTokensJson(swatches, tokenName),
          filename: `${sanitizedSlug}.tokens.json`,
          mime: "application/json;charset=utf-8",
        }
      case "svg":
        return {
          code: svgExportCode,
          filename: `${sanitizedSlug}-oklch-palette.svg`,
          mime: "image/svg+xml;charset=utf-8",
        }
    }
  }, [scaleState.scale, exportFormat, tokenName, cssValueFormat, sanitizedSlug, svgExportCode])

  const handleOklchSliderChange = (channel: "l" | "c" | "h", nextValue: number) => {
    const base = parsedBrand?.oklch ?? { l: 0.52, c: 0.12, h: 150 }
    const next = {
      l: channel === "l" ? nextValue : base.l,
      c: channel === "c" ? nextValue : base.c,
      h: channel === "h" ? nextValue : base.h,
    }
    setBrandInput(formatOklchCss(next, 1))
  }

  const handleSendSwatchToContrast = (swatch: OklchScaleSwatch) => {
    setFgInput(swatch.hex)
    setBgInput(swatch.bestTextHex)
    setActiveTab("contrast")
    toast({
      title: t("sentToContrastToast")
        .replace("{stop}", String(swatch.stop))
        .replace("{hex}", swatch.hex.toUpperCase()),
    })
  }

  const handleLoadMatrixPair = (fgHex: string, bgHex: string, fgStop: number, bgStop: number) => {
    setFgInput(fgHex)
    setBgInput(bgHex)
    setActiveTab("contrast")
    toast({
      title: t("matrixLoadedToast")
        .replace("{fg}", String(fgStop))
        .replace("{bg}", String(bgStop)),
    })
  }

  const handleDownloadExport = () => {
    if (!activeExportBundle.code) return
    const blob = new Blob([activeExportBundle.code], { type: activeExportBundle.mime })
    downloadBlob(blob, activeExportBundle.filename)
    toast({
      title: t("fileDownloadedToast").replace("{filename}", activeExportBundle.filename),
    })
  }

  const renderFixRow = (
    label: string,
    darker: AccessibleFixCandidate | null,
    lighter: AccessibleFixCandidate | null,
    recommended: AccessibleFixCandidate | null,
  ) => {
    const candidates = [darker, lighter].filter((item): item is AccessibleFixCandidate => item !== null)
    if (candidates.length === 0) {
      return (
        <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3 text-xs text-[var(--md-sys-color-on-surface-variant)]">
          <span className="font-medium text-[var(--md-sys-color-on-surface)]">{label}: </span>
          {t("autoFixUnreachable")}
        </div>
      )
    }

    return (
      <div className="space-y-2">
        <div className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">{label}</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {candidates.map((cand) => {
            const isRecommended = recommended?.direction === cand.direction
            return (
              <div
                key={`${cand.target}-${cand.direction}`}
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-2.5"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className="h-9 w-9 shrink-0 rounded-lg border border-[var(--md-sys-color-outline-variant)]"
                    style={{ backgroundColor: cand.hex }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                        {cand.hex.toUpperCase()}
                      </span>
                      <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                        {cand.direction === "darker" ? t("autoFixDarker") : t("autoFixLighter")}
                      </Badge>
                      {isRecommended && (
                        <Badge className="border-transparent bg-[var(--md-sys-color-primary-container)] px-1.5 py-0 text-[10px] text-[var(--md-sys-color-on-primary-container)]">
                          {t("autoFixRecommended")}
                        </Badge>
                      )}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                      {cand.displayRatio}:1 · {t("autoFixDeltaL").replace("{delta}", cand.deltaL.toFixed(2))}
                    </div>
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={isRecommended ? "default" : "outline"}
                  className="shrink-0 text-xs"
                  onClick={() => handleApplyFix(cand)}
                >
                  <Wand2 className="mr-1 h-3.5 w-3.5" />
                  {t("autoFixApply")}
                </Button>
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <div className={embedded ? "space-y-5" : "mx-auto max-w-6xl space-y-6 px-4 py-6"}>
      {/* Page header */}
      {embedded ? (
        <p className="max-w-3xl text-sm text-[var(--md-sys-color-on-surface-variant)]">
          {t("subtitle")}
        </p>
      ) : (
        <header className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1.5">
              <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight text-[var(--md-sys-color-on-surface)] sm:text-3xl">
                <Contrast className="h-7 w-7 shrink-0 text-[var(--md-sys-color-primary)]" />
                {t("title")}
              </h1>
              <p className="max-w-3xl text-sm text-[var(--md-sys-color-on-surface-variant)]">
                {t("subtitle")}
              </p>
            </div>
            <Link
              href="/tools/color"
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-3.5 py-1.5 text-xs font-medium text-[var(--md-sys-color-primary)] transition-colors hover:bg-[var(--md-sys-color-surface-container)]"
            >
              <Palette className="h-3.5 w-3.5" />
              {t("colorPickerCrossLink")}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </header>
      )}

      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as MainTab)}
        className="space-y-5"
      >
        <TabsList className="grid w-full max-w-xl grid-cols-2">
          <TabsTrigger value="contrast" className="gap-2">
            <Contrast className="h-4 w-4" />
            {t("tabContrast")}
          </TabsTrigger>
          <TabsTrigger value="palette" className="gap-2">
            <Sparkles className="h-4 w-4" />
            {t("tabPalette")}
          </TabsTrigger>
        </TabsList>

        {/* ===================== TAB 1: WCAG 2.1 CONTRAST & CVD ===================== */}
        <TabsContent value="contrast" className="space-y-6">
          {/* Curated presets bar */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
              {t("presetsLabel")}:
            </span>
            {CONTRAST_PRESETS.map((preset) => (
              <Button
                key={preset.id}
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 rounded-full px-3 text-xs"
                onClick={() => handleApplyContrastPreset(preset.foreground, preset.background, preset.canvas)}
              >
                <span
                  className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-[var(--md-sys-color-outline-variant)] text-[8px] font-bold"
                  style={{ backgroundColor: preset.background, color: preset.foreground }}
                  aria-hidden="true"
                >
                  A
                </span>
                {t(`preset_${preset.id}`)}
              </Button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left column: Color inputs */}
            <div className="space-y-4 lg:col-span-5">
              <section className={`${SURFACE_CARD} space-y-4 p-5`}>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("colorInputsTitle")}
                  </h2>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleSwapColors}
                    className="h-8 gap-1.5 text-xs"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    {t("swapColors")}
                  </Button>
                </div>

                {/* Foreground input */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="wcag-fg-input" className="text-xs font-medium">
                      {t("foregroundLabel")}
                    </Label>
                    {parsedFg && (
                      <Badge className={`text-[10px] ${gamutBadgeClass(parsedFg.gamut)}`}>
                        {t(gamutTranslationKey(parsedFg.gamut))}
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      aria-label={`${t("foregroundLabel")} · ${t("pickColorAria")}`}
                      value={parsedFg?.hex ?? "#000000"}
                      onChange={(e) => setFgInput(e.target.value)}
                      className="h-10 w-11 shrink-0 cursor-pointer rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-transparent p-0.5"
                    />
                    <Input
                      id="wcag-fg-input"
                      data-primary-input
                      value={fgInput}
                      onChange={(e) => setFgInput(e.target.value)}
                      placeholder={t("colorPlaceholder")}
                      aria-invalid={!parsedFg || undefined}
                      className="font-mono text-sm"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-10 w-10 shrink-0"
                      disabled={!parsedFg}
                      aria-label={`${t("foregroundLabel")} · ${t("copyColor")}`}
                      onClick={() => parsedFg && handleCopy("fg", parsedFg.hex)}
                    >
                      {copiedId === "fg" ? (
                        <Check className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </Button>
                    <SendToMenu
                      value={parsedFg?.hex ?? fgInput}
                      source="color-palette-wcag-foreground"
                      disabled={!parsedFg}
                      compact
                    />
                  </div>
                  {/* Foreground opacity slider */}
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      <span>{t("opacityLabel")}</span>
                      <span className="font-mono">
                        {Math.round((parsedFg?.alpha ?? 1) * 100)}%
                      </span>
                    </div>
                    <Slider
                      aria-label={`${t("foregroundLabel")} · ${t("opacityLabel")}`}
                      min={10}
                      max={100}
                      step={5}
                      value={[Math.round((parsedFg?.alpha ?? 1) * 100)]}
                      onValueChange={([v]) => handleFgOpacityChange(v)}
                      disabled={!parsedFg}
                    />
                  </div>
                  {parsedFg && (
                    <div className="font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                      {parsedFg.cssOklch} · {parsedFg.cssRgb}
                    </div>
                  )}
                </div>

                {/* Background input */}
                <div className="space-y-2 border-t border-[var(--md-sys-color-outline-variant)] pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="wcag-bg-input" className="text-xs font-medium">
                      {t("backgroundLabel")}
                    </Label>
                    {parsedBg && (
                      <Badge className={`text-[10px] ${gamutBadgeClass(parsedBg.gamut)}`}>
                        {t(gamutTranslationKey(parsedBg.gamut))}
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      aria-label={`${t("backgroundLabel")} · ${t("pickColorAria")}`}
                      value={parsedBg?.hex ?? "#ffffff"}
                      onChange={(e) => setBgInput(e.target.value)}
                      className="h-10 w-11 shrink-0 cursor-pointer rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-transparent p-0.5"
                    />
                    <Input
                      id="wcag-bg-input"
                      value={bgInput}
                      onChange={(e) => setBgInput(e.target.value)}
                      placeholder={t("colorPlaceholder")}
                      aria-invalid={!parsedBg || undefined}
                      className="font-mono text-sm"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-10 w-10 shrink-0"
                      disabled={!parsedBg}
                      aria-label={`${t("backgroundLabel")} · ${t("copyColor")}`}
                      onClick={() => parsedBg && handleCopy("bg", parsedBg.hex)}
                    >
                      {copiedId === "bg" ? (
                        <Check className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </Button>
                    <SendToMenu
                      value={parsedBg?.hex ?? bgInput}
                      source="color-palette-wcag-background"
                      disabled={!parsedBg}
                      compact
                    />
                  </div>
                  {parsedBg && (
                    <div className="font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                      {parsedBg.cssOklch} · {parsedBg.cssRgb}
                    </div>
                  )}
                </div>

                {/* Underlying Canvas selector for Alpha compositing */}
                <div className="space-y-2 border-t border-[var(--md-sys-color-outline-variant)] pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor="wcag-canvas-input" className="text-xs font-medium">
                      {t("canvasLabel")}
                    </Label>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant={canvasInput.toLowerCase() === "#ffffff" ? "default" : "outline"}
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => setCanvasInput("#ffffff")}
                      >
                        {t("canvasWhite")}
                      </Button>
                      <Button
                        type="button"
                        variant={canvasInput.toLowerCase() === "#0f172a" ? "default" : "outline"}
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => setCanvasInput("#0f172a")}
                      >
                        {t("canvasDark")}
                      </Button>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      aria-label={`${t("canvasLabel")} · ${t("pickColorAria")}`}
                      value={parsedCanvas?.hex ?? "#ffffff"}
                      onChange={(e) => setCanvasInput(e.target.value)}
                      className="h-9 w-10 shrink-0 cursor-pointer rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-transparent p-0.5"
                    />
                    <Input
                      id="wcag-canvas-input"
                      value={canvasInput}
                      onChange={(e) => setCanvasInput(e.target.value)}
                      aria-invalid={!parsedCanvas || undefined}
                      className="h-9 font-mono text-xs"
                    />
                  </div>
                </div>

                {/* Alpha composited callout */}
                {contrastState.evaluation?.alphaComposited && (
                  <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-secondary-container)] p-3 text-xs text-[var(--md-sys-color-on-secondary-container)]">
                    <div className="font-medium">
                      {t("alphaCompositedHint")
                        .replace("{fg}", contrastState.evaluation.effectiveForegroundHex.toUpperCase())
                        .replace("{bg}", contrastState.evaluation.effectiveBackgroundHex.toUpperCase())}
                    </div>
                  </div>
                )}

                {/* Validation error */}
                {contrastState.errorCode && (
                  <div
                    role="alert"
                    className="rounded-xl border border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] p-3 text-xs text-[var(--md-sys-color-on-error-container)]"
                  >
                    {t(errorTranslationKey(contrastState.errorCode))}
                  </div>
                )}
              </section>

              {/* Live UI Preview Card */}
              {contrastState.evaluation && (
                <section className={`${SURFACE_CARD} space-y-3 p-5`}>
                  <h2 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("livePreviewTitle")}
                  </h2>
                  <div
                    className="space-y-4 rounded-xl border border-[var(--md-sys-color-outline-variant)] p-5 transition-colors"
                    style={{
                      backgroundColor: contrastState.evaluation.effectiveBackgroundHex,
                      color: contrastState.evaluation.effectiveForegroundHex,
                    }}
                  >
                    <div className="space-y-1.5">
                      <h3 className="text-xl font-bold leading-snug">{t("previewHeading")}</h3>
                      <p className="text-sm leading-relaxed">{t("previewBody")}</p>
                      <p className="text-xs opacity-95">{t("previewCaption")}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <span
                        className="inline-flex items-center rounded-lg px-3.5 py-2 text-xs font-semibold"
                        style={{
                          backgroundColor: contrastState.evaluation.effectiveForegroundHex,
                          color: contrastState.evaluation.effectiveBackgroundHex,
                        }}
                      >
                        {t("previewPrimaryBtn")}
                      </span>
                      <span
                        className="inline-flex items-center rounded-lg border-2 px-3.5 py-1.5 text-xs font-semibold"
                        style={{
                          borderColor: contrastState.evaluation.effectiveForegroundHex,
                          color: contrastState.evaluation.effectiveForegroundHex,
                        }}
                      >
                        {t("previewOutlineBtn")}
                      </span>
                    </div>
                    <div
                      className="rounded-lg border px-3 py-2 text-xs"
                      style={{
                        borderColor: contrastState.evaluation.effectiveForegroundHex,
                        color: contrastState.evaluation.effectiveForegroundHex,
                      }}
                    >
                      {t("previewInputPlaceholder")}
                    </div>
                  </div>
                </section>
              )}
            </div>

            {/* Right column: WCAG Scoreboard + Auto-Fix + CVD */}
            <div className="space-y-5 lg:col-span-7">
              {contrastState.evaluation && (
                <>
                  {/* WCAG 2.1 Scoreboard */}
                  <section className={`${SURFACE_CARD} space-y-4 p-5`}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                          {t("scoreboardTitle")}
                        </div>
                        <div className="flex items-baseline gap-3">
                          <span
                            data-testid="wcag-contrast-ratio"
                            className="font-mono text-4xl font-bold tracking-tight text-[var(--md-sys-color-on-surface)]"
                          >
                            {contrastState.evaluation.displayRatio}:1
                          </span>
                          <Badge className={`text-xs font-semibold ${gradeBadgeClass(contrastState.evaluation.grade)}`}>
                            {t(gradeTranslationKey(contrastState.evaluation.grade))}
                          </Badge>
                        </div>
                      </div>
                      <div className="text-right font-mono text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        <div>
                          {t("luminanceReadout")
                            .replace("{fg}", contrastState.evaluation.foregroundLuminance.toFixed(4))
                            .replace("{bg}", contrastState.evaluation.backgroundLuminance.toFixed(4))}
                        </div>
                        <div className="mt-1">
                          {t("effectiveColorLabel")}: {contrastState.evaluation.effectiveForegroundHex.toUpperCase()} /{" "}
                          {contrastState.evaluation.effectiveBackgroundHex.toUpperCase()}
                        </div>
                      </div>
                    </div>

                    {/* 4 WCAG 2.1 criteria cards */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {(
                        [
                          {
                            key: "aaNormal",
                            title: t("levelAaNormal"),
                            desc: t("levelAaNormalDesc"),
                            pass: contrastState.evaluation.levels.aaNormal,
                          },
                          {
                            key: "aaLarge",
                            title: t("levelAaLarge"),
                            desc: t("levelAaLargeDesc"),
                            pass: contrastState.evaluation.levels.aaLarge,
                          },
                          {
                            key: "aaaNormal",
                            title: t("levelAaaNormal"),
                            desc: t("levelAaaNormalDesc"),
                            pass: contrastState.evaluation.levels.aaaNormal,
                          },
                          {
                            key: "aaaLarge",
                            title: t("levelAaaLarge"),
                            desc: t("levelAaaLargeDesc"),
                            pass: contrastState.evaluation.levels.aaaLarge,
                          },
                        ] as const
                      ).map((item) => (
                        <div
                          key={item.key}
                          className="flex items-start justify-between gap-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3"
                        >
                          <div className="space-y-0.5">
                            <div className="text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                              {item.title}
                            </div>
                            <div className="text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                              {item.desc}
                            </div>
                          </div>
                          <Badge
                            className={`shrink-0 gap-1 text-[11px] ${
                              item.pass
                                ? "border-transparent bg-[var(--md-sys-color-success-container)] text-[var(--md-sys-color-on-success-container)]"
                                : "border-transparent bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)]"
                            }`}
                          >
                            {item.pass ? (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            ) : (
                              <XCircle className="h-3.5 w-3.5" />
                            )}
                            {item.pass ? t("statusPass") : t("statusFail")}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* OKLCH Auto-fix card */}
                  <section className={`${SURFACE_CARD} space-y-4 p-5`}>
                    <div className="space-y-1">
                      <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                        <Wand2 className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                        {t("autoFixTitle")}
                      </h2>
                      <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("autoFixSubtitle")}
                      </p>
                    </div>

                    {contrastState.evaluation.levels.aaaNormal ? (
                      <div className="flex items-center gap-2 rounded-xl bg-[var(--md-sys-color-success-container)] p-3.5 text-xs font-medium text-[var(--md-sys-color-on-success-container)]">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        {t("autoFixAllPass")}
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {contrastState.aaFixes && !contrastState.aaFixes.alreadyPasses && (
                          <div className="space-y-3 rounded-xl border border-[var(--md-sys-color-outline-variant)] p-3.5">
                            <div className="text-xs font-semibold text-[var(--md-sys-color-primary)]">
                              {t("autoFixTargetAa")}
                            </div>
                            {renderFixRow(
                              t("autoFixAdjustFg"),
                              contrastState.aaFixes.foreground.darker,
                              contrastState.aaFixes.foreground.lighter,
                              contrastState.aaFixes.foreground.recommended,
                            )}
                            {renderFixRow(
                              t("autoFixAdjustBg"),
                              contrastState.aaFixes.background.darker,
                              contrastState.aaFixes.background.lighter,
                              contrastState.aaFixes.background.recommended,
                            )}
                          </div>
                        )}

                        {contrastState.aaaFixes && !contrastState.aaaFixes.alreadyPasses && (
                          <div className="space-y-3 rounded-xl border border-[var(--md-sys-color-outline-variant)] p-3.5">
                            <div className="text-xs font-semibold text-[var(--md-sys-color-tertiary)]">
                              {t("autoFixTargetAaa")}
                            </div>
                            {renderFixRow(
                              t("autoFixAdjustFg"),
                              contrastState.aaaFixes.foreground.darker,
                              contrastState.aaaFixes.foreground.lighter,
                              contrastState.aaaFixes.foreground.recommended,
                            )}
                            {renderFixRow(
                              t("autoFixAdjustBg"),
                              contrastState.aaaFixes.background.darker,
                              contrastState.aaaFixes.background.lighter,
                              contrastState.aaaFixes.background.recommended,
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </section>

                  {/* CVD Simulation Grid */}
                  <section className={`${SURFACE_CARD} space-y-4 p-5`}>
                    <div className="space-y-1">
                      <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                        <Eye className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                        {t("cvdTitle")}
                      </h2>
                      <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("cvdSubtitle")}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {contrastState.cvdSimulations.map((sim) => (
                        <div
                          key={sim.type}
                          className="space-y-2.5 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                                {t(cvdTitleKey(sim.type))}
                              </div>
                              <div className="text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                                {t(cvdDescKey(sim.type))}
                              </div>
                            </div>
                            <Badge className={`shrink-0 font-mono text-[11px] ${gradeBadgeClass(sim.grade)}`}>
                              {sim.displayRatio}:1
                            </Badge>
                          </div>
                          <div
                            className="flex items-center justify-between rounded-lg border border-[var(--md-sys-color-outline-variant)] px-3.5 py-3"
                            style={{ backgroundColor: sim.backgroundHex, color: sim.foregroundHex }}
                          >
                            <span className="text-sm font-bold">{t("cvdSampleText")}</span>
                            <span className="font-mono text-[11px]">
                              {sim.foregroundHex.toUpperCase()} / {sim.backgroundHex.toUpperCase()}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                </>
              )}
            </div>
          </div>
        </TabsContent>

        {/* ===================== TAB 2: OKLCH 50-950 SCALE GENERATOR ===================== */}
        <TabsContent value="palette" className="space-y-6">
          {/* Brand color presets */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
              {t("brandPresetsLabel")}:
            </span>
            {BRAND_COLOR_PRESETS.map((preset) => (
              <Button
                key={preset.id}
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 rounded-full px-3 text-xs"
                onClick={() => {
                  setBrandInput(preset.color)
                  setTokenName(preset.name)
                }}
              >
                <span
                  className="h-3.5 w-3.5 rounded-full border border-[var(--md-sys-color-outline-variant)]"
                  style={{ backgroundColor: preset.color }}
                  aria-hidden="true"
                />
                {t(`brandPreset_${preset.id}`)}
              </Button>
            ))}
          </div>

          {/* Controls Card */}
          <section className={`${SURFACE_CARD} space-y-5 p-5`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                <SlidersHorizontal className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                {t("brandConfigTitle")}
              </h2>
              {parsedBrand && (
                <Badge className={`text-xs ${gamutBadgeClass(parsedBrand.gamut)}`}>
                  {t(gamutTranslationKey(parsedBrand.gamut))}
                </Badge>
              )}
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Brand input & Token Name */}
              <div className="space-y-4 lg:col-span-5">
                <div className="space-y-1.5">
                  <Label htmlFor="brand-color-input" className="text-xs font-medium">
                    {t("brandColorLabel")}
                  </Label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      aria-label={`${t("brandColorLabel")} · ${t("pickColorAria")}`}
                      value={parsedBrand?.hex ?? "#1b6b3a"}
                      onChange={(e) => setBrandInput(e.target.value)}
                      className="h-10 w-11 shrink-0 cursor-pointer rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-transparent p-0.5"
                    />
                    <Input
                      id="brand-color-input"
                      data-primary-input
                      value={brandInput}
                      onChange={(e) => setBrandInput(e.target.value)}
                      placeholder={t("colorPlaceholder")}
                      aria-invalid={!parsedBrand || undefined}
                      className="font-mono text-sm"
                    />
                    <SendToMenu
                      value={parsedBrand?.hex ?? brandInput}
                      source="color-palette-wcag-brand-color"
                      disabled={!parsedBrand}
                      compact
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="palette-token-name" className="text-xs font-medium">
                      {t("tokenNameLabel")}
                    </Label>
                    <span className="font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                      {t("sanitizedNamePreview").replace("{name}", sanitizedSlug)}
                    </span>
                  </div>
                  <Input
                    id="palette-token-name"
                    value={tokenName}
                    onChange={(e) => setTokenName(e.target.value)}
                    placeholder={t("tokenNamePlaceholder")}
                    className="font-mono text-sm"
                  />
                </div>

                <div className="flex items-start justify-between gap-3 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3">
                  <div className="space-y-0.5">
                    <Label htmlFor="anchor-input-switch" className="cursor-pointer text-xs font-medium">
                      {t("anchorInputLabel")}
                    </Label>
                    <p className="text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                      {anchorInput && scaleState.scale?.anchoredStop
                        ? t("anchorInputDesc").replace("{stop}", String(scaleState.scale.anchoredStop))
                        : t("anchorInputOffDesc")}
                    </p>
                  </div>
                  <Switch
                    id="anchor-input-switch"
                    checked={anchorInput}
                    onCheckedChange={setAnchorInput}
                  />
                </div>

                {scaleState.errorCode && (
                  <div
                    role="alert"
                    className="rounded-xl border border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] p-3 text-xs text-[var(--md-sys-color-on-error-container)]"
                  >
                    {t(errorTranslationKey(scaleState.errorCode))}
                  </div>
                )}
              </div>

              {/* OKLCH 3 Sliders + Chroma Curve */}
              <div className="space-y-4 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-4 lg:col-span-7">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("oklchSlidersTitle")}
                  </span>
                  {parsedBrand && (
                    <span className="font-mono text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {parsedBrand.cssOklch}
                    </span>
                  )}
                </div>

                {/* Lightness L */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <Label>{t("sliderLightness")}</Label>
                    <span className="font-mono text-[var(--md-sys-color-on-surface-variant)]">
                      {(parsedBrand?.oklch.l ?? 0.5).toFixed(3)}
                    </span>
                  </div>
                  <Slider
                    aria-label={t("sliderLightness")}
                    min={0}
                    max={1}
                    step={0.005}
                    value={[parsedBrand?.oklch.l ?? 0.5]}
                    onValueChange={([val]) => handleOklchSliderChange("l", val)}
                  />
                </div>

                {/* Chroma C */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <Label>{t("sliderChroma")}</Label>
                    <span className="font-mono text-[var(--md-sys-color-on-surface-variant)]">
                      {(parsedBrand?.oklch.c ?? 0.12).toFixed(3)}
                    </span>
                  </div>
                  <Slider
                    aria-label={t("sliderChroma")}
                    min={0}
                    max={0.37}
                    step={0.002}
                    value={[Math.min(0.37, parsedBrand?.oklch.c ?? 0.12)]}
                    onValueChange={([val]) => handleOklchSliderChange("c", val)}
                  />
                </div>

                {/* Hue H */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <Label>{t("sliderHue")}</Label>
                    <span className="font-mono text-[var(--md-sys-color-on-surface-variant)]">
                      {(parsedBrand?.oklch.h ?? 150).toFixed(1)}°
                    </span>
                  </div>
                  <Slider
                    aria-label={t("sliderHue")}
                    min={0}
                    max={360}
                    step={0.5}
                    value={[parsedBrand?.oklch.h ?? 150]}
                    onValueChange={([val]) => handleOklchSliderChange("h", val)}
                  />
                </div>

                {/* Chroma retention curve */}
                <div className="space-y-1.5 border-t border-[var(--md-sys-color-outline-variant)] pt-3">
                  <div className="flex items-center justify-between text-xs">
                    <Label>{t("chromaRetentionLabel")}</Label>
                    <span className="font-mono text-[var(--md-sys-color-on-surface-variant)]">
                      {Math.round(chromaRetention * 100)}%
                    </span>
                  </div>
                  <Slider
                    aria-label={t("chromaRetentionLabel")}
                    min={0.25}
                    max={1.5}
                    step={0.05}
                    value={[chromaRetention]}
                    onValueChange={([val]) => setChromaRetention(val)}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* 11-Stop Swatch Grid */}
          {scaleState.scale && (
            <>
              <section className={`${SURFACE_CARD} space-y-4 p-5`}>
                <div className="space-y-1">
                  <h2 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("scaleTitle")}
                  </h2>
                  <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("scaleHint")}
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                  {scaleState.scale.swatches.map((swatch) => {
                    const whiteGrade = swatch.wcagOnWhite.aaaNormal
                      ? "AAA"
                      : swatch.wcagOnWhite.aaNormal
                        ? "AA"
                        : swatch.wcagOnWhite.aaLarge
                          ? "LG"
                          : "—"
                    const blackGrade = swatch.wcagOnBlack.aaaNormal
                      ? "AAA"
                      : swatch.wcagOnBlack.aaNormal
                        ? "AA"
                        : swatch.wcagOnBlack.aaLarge
                          ? "LG"
                          : "—"

                    return (
                      <div
                        key={swatch.stop}
                        data-testid={`swatch-${swatch.stop}`}
                        className="flex flex-col overflow-hidden rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]"
                      >
                        <button
                          type="button"
                          onClick={() => handleCopy(`hex-${swatch.stop}`, swatch.hex)}
                          className="group flex flex-col justify-between p-3 text-left transition-opacity hover:opacity-95"
                          style={{
                            backgroundColor: swatch.hex,
                            color: swatch.bestTextHex,
                            minHeight: "96px",
                          }}
                          aria-label={`${swatch.stop} ${swatch.hex} · ${t("copyHex")}`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-sm font-bold">{swatch.stop}</span>
                            {swatch.isAnchored && (
                              <span
                                className="rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                                style={{
                                  backgroundColor: swatch.bestTextHex,
                                  color: swatch.hex,
                                }}
                              >
                                {t("anchoredBadge")}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-1 pt-4 font-mono text-xs font-semibold">
                            <span>{swatch.hex.toUpperCase()}</span>
                            {copiedId === `hex-${swatch.stop}` ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5 opacity-75 group-hover:opacity-100" />
                            )}
                          </div>
                        </button>

                        <div className="flex flex-1 flex-col justify-between space-y-2 p-2.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => handleCopy(`oklch-${swatch.stop}`, swatch.cssOklch)}
                            className="truncate rounded-md bg-[var(--md-sys-color-surface-container)] px-1.5 py-1 text-left font-mono text-[10px] text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]"
                            title={swatch.cssOklch}
                          >
                            {copiedId === `oklch-${swatch.stop}` ? t("copied") : swatch.cssOklch}
                          </button>

                          <div className="grid grid-cols-2 gap-1 font-mono text-[10px] text-[var(--md-sys-color-on-surface-variant)]">
                            <div className="flex items-center justify-between rounded bg-[var(--md-sys-color-surface-container-lowest)] px-1.5 py-0.5">
                              <span>{t("vsWhite")}</span>
                              <span className="font-semibold text-[var(--md-sys-color-on-surface)]">
                                {formatContrastRatio(swatch.contrastOnWhite)} {whiteGrade}
                              </span>
                            </div>
                            <div className="flex items-center justify-between rounded bg-[var(--md-sys-color-surface-container-lowest)] px-1.5 py-0.5">
                              <span>{t("vsBlack")}</span>
                              <span className="font-semibold text-[var(--md-sys-color-on-surface)]">
                                {formatContrastRatio(swatch.contrastOnBlack)} {blackGrade}
                              </span>
                            </div>
                          </div>

                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 w-full justify-center gap-1 px-2 text-[11px]"
                            onClick={() => handleSendSwatchToContrast(swatch)}
                          >
                            <Contrast className="h-3 w-3" />
                            {t("sendToContrast")}
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>

              {/* Accessible Pairings Matrix */}
              {scaleState.matrix && (
                <section className={`${SURFACE_CARD} space-y-4 p-5`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                        <Grid3X3 className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                        {t("matrixTitle")}
                      </h2>
                      <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("matrixSubtitle")}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className="border-transparent bg-[var(--md-sys-color-success-container)] text-xs text-[var(--md-sys-color-on-success-container)]">
                        {t("matrixStatAaa").replace("{count}", String(scaleState.matrix.aaaCount))}
                      </Badge>
                      <Badge className="border-transparent bg-[var(--md-sys-color-primary-container)] text-xs text-[var(--md-sys-color-on-primary-container)]">
                        {t("matrixStatAa").replace("{count}", String(scaleState.matrix.aaCount))}
                      </Badge>
                      <Badge variant="secondary" className="text-xs">
                        {t("matrixStatLarge").replace("{count}", String(scaleState.matrix.aaLargeCount))}
                      </Badge>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {(
                      [
                        { id: "all", label: t("matrixFilterAll") },
                        { id: "aa", label: t("matrixFilterAa") },
                        { id: "aaa", label: t("matrixFilterAaa") },
                      ] as const
                    ).map((opt) => (
                      <Button
                        key={opt.id}
                        type="button"
                        size="sm"
                        variant={matrixFilter === opt.id ? "default" : "outline"}
                        className="h-7 px-3 text-xs"
                        onClick={() => setMatrixFilter(opt.id)}
                      >
                        {opt.label}
                      </Button>
                    ))}
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full border-separate border-spacing-1 text-center text-[11px]">
                      <thead>
                        <tr>
                          <th className="px-1.5 py-1 text-left font-mono text-[10px] text-[var(--md-sys-color-on-surface-variant)]">
                            {t("matrixCornerLabel")}
                          </th>
                          {scaleState.scale.swatches.map((col) => (
                            <th
                              key={`col-${col.stop}`}
                              className="px-1 py-1 font-mono text-[10px] font-semibold text-[var(--md-sys-color-on-surface-variant)]"
                            >
                              {col.stop}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {scaleState.matrix.rows.map((row, rowIdx) => {
                          const bgSwatch = scaleState.scale!.swatches[rowIdx]
                          return (
                            <tr key={`row-${bgSwatch.stop}`}>
                              <th className="px-1.5 py-1 text-left font-mono text-[10px] font-semibold text-[var(--md-sys-color-on-surface-variant)]">
                                {bgSwatch.stop}
                              </th>
                              {row.map((cell, colIdx) => {
                                const fgSwatch = scaleState.scale!.swatches[colIdx]
                                const visible =
                                  cell.fgStop !== cell.bgStop &&
                                  (matrixFilter === "all"
                                    ? cell.grade !== "Fail"
                                    : matrixFilter === "aa"
                                      ? cell.passesAa
                                      : cell.passesAaa)

                                if (!visible) {
                                  return (
                                    <td
                                      key={`${bgSwatch.stop}-${fgSwatch.stop}`}
                                      className="h-8 min-w-[44px] rounded-md bg-[var(--md-sys-color-surface-container)] font-mono text-[10px] text-[var(--md-sys-color-on-surface-variant)] opacity-40"
                                    >
                                      ·
                                    </td>
                                  )
                                }

                                return (
                                  <td key={`${bgSwatch.stop}-${fgSwatch.stop}`} className="p-0">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleLoadMatrixPair(
                                          fgSwatch.hex,
                                          bgSwatch.hex,
                                          fgSwatch.stop,
                                          bgSwatch.stop,
                                        )
                                      }
                                      title={`${fgSwatch.stop} on ${bgSwatch.stop} · ${cell.displayRatio}:1 (${cell.grade})`}
                                      className="flex h-8 w-full min-w-[44px] flex-col items-center justify-center rounded-md border border-[var(--md-sys-color-outline-variant)] leading-none transition-transform hover:scale-105"
                                      style={{
                                        backgroundColor: bgSwatch.hex,
                                        color: fgSwatch.hex,
                                      }}
                                    >
                                      <span className="text-[10px] font-bold">
                                        {cell.passesAaa ? "AAA" : cell.passesAa ? "AA" : "LG"}
                                      </span>
                                      <span className="font-mono text-[9px] opacity-90">
                                        {cell.displayRatio}
                                      </span>
                                    </button>
                                  </td>
                                )
                              })}
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* 5-Format Token & SVG Export Card */}
              <section className={`${SURFACE_CARD} space-y-4 p-5`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("exportTitle")}
                  </h2>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 gap-1.5 text-xs"
                      onClick={() => handleCopy("export-code", activeExportBundle.code, t("codeCopiedToast"))}
                    >
                      {copiedId === "export-code" ? (
                        <Check className="h-3.5 w-3.5 text-[var(--md-sys-color-primary)]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {t("copyCode")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="h-8 gap-1.5 text-xs"
                      onClick={handleDownloadExport}
                    >
                      <Download className="h-3.5 w-3.5" />
                      {t("downloadFile")}
                    </Button>
                    <SendToMenu
                      value={activeExportBundle.code}
                      source="color-palette-wcag-tokens"
                      filename={activeExportBundle.filename}
                    />
                    <SendToMenu
                      value={svgExportCode}
                      source="color-palette-wcag-svg"
                      filename={`${sanitizedSlug}-oklch-palette.svg`}
                      compact
                    />
                  </div>
                </div>

                {/* Format buttons */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: "tw4", label: t("exportFormatTw4") },
                        { id: "tw3", label: t("exportFormatTw3") },
                        { id: "css", label: t("exportFormatCss") },
                        { id: "json", label: t("exportFormatJson") },
                        { id: "svg", label: t("exportFormatSvg") },
                      ] as const
                    ).map((fmt) => (
                      <Button
                        key={fmt.id}
                        type="button"
                        size="sm"
                        variant={exportFormat === fmt.id ? "default" : "outline"}
                        className="h-8 text-xs"
                        onClick={() => setExportFormat(fmt.id)}
                      >
                        {fmt.label}
                      </Button>
                    ))}
                  </div>

                  {exportFormat === "css" && (
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("cssValueFormatLabel")}:
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant={cssValueFormat === "oklch" ? "default" : "outline"}
                        className="h-7 px-2.5 font-mono text-xs"
                        onClick={() => setCssValueFormat("oklch")}
                      >
                        oklch()
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={cssValueFormat === "hex" ? "default" : "outline"}
                        className="h-7 px-2.5 font-mono text-xs"
                        onClick={() => setCssValueFormat("hex")}
                      >
                        HEX
                      </Button>
                    </div>
                  )}
                </div>

                {/* Visual ribbon preview when SVG format is selected */}
                {exportFormat === "svg" && (
                  <div className="overflow-x-auto rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-4">
                    <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                      <span>{sanitizedSlug} · OKLCH 50–950</span>
                      <span className="font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                        SVG · 11 stops
                      </span>
                    </div>
                    <div className="grid min-w-[660px] grid-cols-11 gap-1.5">
                      {scaleState.scale.swatches.map((swatch) => (
                        <div
                          key={`svg-preview-${swatch.stop}`}
                          className="flex h-24 flex-col justify-between rounded-lg p-2"
                          style={{ backgroundColor: swatch.hex, color: swatch.bestTextHex }}
                        >
                          <span className="text-xs font-bold">{swatch.stop}</span>
                          <span className="font-mono text-[9px] font-semibold">
                            {swatch.hex.toUpperCase()}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <pre
                  data-testid="palette-export-code"
                  className="max-h-80 overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-4 font-mono text-xs leading-relaxed text-[var(--md-sys-color-on-surface)]"
                >
                  {activeExportBundle.code}
                </pre>
              </section>
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
