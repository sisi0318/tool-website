"use client"

import type React from "react"
import Link from "next/link"
import { useEffect, useId, useMemo, useRef, useState } from "react"
import {
  Check,
  Contrast,
  Copy,
  Download,
  ExternalLink,
  Layers,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Sun,
  Trash2,
  Waves,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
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
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useObjectUrl } from "@/hooks/use-object-url"
import { useOpenInTool } from "@/hooks/use-open-in-tool"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import { downloadBlob } from "@/lib/object-url"
import { transferText } from "@/lib/tool-transfer"
import { zhCssVisualGenerator } from "@/lib/translations/zh-namespaces/cssVisualGenerator"
import {
  DEFAULT_GLASS_CONFIG,
  DEFAULT_GRADIENT_CONFIG,
  DEFAULT_SHADOW_CONFIG,
  DEFAULT_SVG_BG_CONFIG,
  EASING_CURVE_IDS,
  GLASS_LIMITS,
  GLASS_PRESETS,
  GRADIENT_LIMITS,
  GRADIENT_PRESETS,
  SHADOW_LIMITS,
  SHADOW_PRESETS,
  SVG_BG_LIMITS,
  SVG_BG_PRESETS,
  formatByteSize,
  generateGlassmorphism,
  generateLayeredShadow,
  generateModernGradient,
  generateSvgBackground,
  nextDeterministicSeed,
  normalizeSeed,
  offsetFromLightAngleAndDistance,
  sanitizeSvgIdPrefix,
  tryNormalizeHexColor,
  type EasingCurveId,
  type GlassBackdropPattern,
  type GlassConfig,
  type GradientColorSpace,
  type GradientConfig,
  type GradientStop,
  type GradientType,
  type OklchHueMethod,
  type ShadowConfig,
  type SvgBgConfig,
  type SvgBgVariant,
  type SvgGridStyle,
} from "@/lib/css-visual-generator-tools"

const SURFACE_CARD =
  "rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)]"

type MainTab = "shadow" | "glass" | "gradient" | "svg-bg"

function resolveFeatureTab(feature: string | undefined): MainTab | null {
  if (!feature) return null
  const normalized = feature.trim().toLowerCase()
  if (normalized === "shadow" || normalized === "layered-shadow") return "shadow"
  if (normalized === "glass" || normalized === "glassmorphism") return "glass"
  if (normalized === "gradient" || normalized === "oklch") return "gradient"
  if (
    normalized === "svg-bg" ||
    normalized === "svg" ||
    normalized === "mesh" ||
    normalized === "noise"
  ) {
    return "svg-bg"
  }
  return null
}

function buildGlassBackdropStyle(
  pattern: GlassBackdropPattern,
  theme: "light" | "dark",
): React.CSSProperties {
  if (pattern === "mesh-grid") {
    const base = theme === "dark" ? "#0f172a" : "#eff6ff"
    const line = theme === "dark" ? "rgba(56, 189, 248, 0.25)" : "rgba(37, 99, 235, 0.18)"
    const glowA = theme === "dark" ? "rgba(99, 102, 241, 0.45)" : "rgba(59, 130, 246, 0.35)"
    const glowB = theme === "dark" ? "rgba(16, 185, 129, 0.38)" : "rgba(236, 72, 153, 0.28)"
    return {
      backgroundColor: base,
      backgroundImage: [
        `radial-gradient(circle at 20% 25%, ${glowA}, transparent 52%)`,
        `radial-gradient(circle at 82% 78%, ${glowB}, transparent 54%)`,
        `linear-gradient(to right, ${line} 1px, transparent 1px)`,
        `linear-gradient(to bottom, ${line} 1px, transparent 1px)`,
      ].join(", "),
      backgroundSize: "100% 100%, 100% 100%, 28px 28px, 28px 28px",
    }
  }
  if (pattern === "polka-dots") {
    const base = theme === "dark" ? "#1e1b4b" : "#fdf2f8"
    const dotA = theme === "dark" ? "rgba(244, 114, 182, 0.42)" : "rgba(236, 72, 153, 0.35)"
    const dotB = theme === "dark" ? "rgba(56, 189, 248, 0.38)" : "rgba(14, 165, 233, 0.3)"
    return {
      backgroundColor: base,
      backgroundImage: [
        `radial-gradient(${dotA} 5px, transparent 5.5px)`,
        `radial-gradient(${dotB} 5px, transparent 5.5px)`,
        theme === "dark"
          ? "linear-gradient(135deg, #1e1b4b 0%, #0f172a 55%, #064e3b 100%)"
          : "linear-gradient(135deg, #fdf2f8 0%, #eff6ff 55%, #ecfdf5 100%)",
      ].join(", "),
      backgroundSize: "34px 34px, 34px 34px, 100% 100%",
      backgroundPosition: "0 0, 17px 17px, 0 0",
    }
  }
  // Aurora multi-color gradient
  return {
    backgroundImage:
      theme === "dark"
        ? "radial-gradient(circle at 18% 22%, #4f46e5 0%, transparent 50%), radial-gradient(circle at 82% 26%, #ec4899 0%, transparent 48%), radial-gradient(circle at 60% 82%, #06b6d4 0%, transparent 52%), linear-gradient(135deg, #090d1f 0%, #1e1b4b 100%)"
        : "radial-gradient(circle at 18% 22%, #60a5fa 0%, transparent 52%), radial-gradient(circle at 84% 24%, #f472b6 0%, transparent 48%), radial-gradient(circle at 52% 84%, #34d399 0%, transparent 54%), linear-gradient(135deg, #e0f2fe 0%, #fce7f3 50%, #ecfdf5 100%)",
  }
}

interface ColorFieldProps {
  id: string
  label: string
  rawValue: string
  validHex: string
  onRawChange: (next: string) => void
  onValidHex: (hex: string) => void
  pickColorAria: string
  invalidHint: string
  primaryInput?: boolean
}

function ColorField({
  id,
  label,
  rawValue,
  validHex,
  onRawChange,
  onValidHex,
  pickColorAria,
  invalidHint,
  primaryInput = false,
}: ColorFieldProps) {
  const isInvalid = tryNormalizeHexColor(rawValue) === null

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
        {label}
      </Label>
      <div className="flex items-center gap-2">
        <label
          className="relative flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-[var(--md-sys-color-outline-variant)]"
          style={{ backgroundColor: validHex }}
          aria-label={pickColorAria}
        >
          <input
            type="color"
            value={validHex}
            onChange={(e) => {
              onRawChange(e.target.value)
              onValidHex(e.target.value)
            }}
            aria-label={pickColorAria}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </label>
        <Input
          id={id}
          value={rawValue}
          onChange={(e) => {
            const val = e.target.value
            onRawChange(val)
            const parsed = tryNormalizeHexColor(val)
            if (parsed) onValidHex(parsed)
          }}
          spellCheck={false}
          className="h-9 font-mono text-xs"
          {...(primaryInput ? { "data-primary-input": "" } : {})}
        />
      </div>
      {isInvalid && (
        <p role="alert" className="text-[11px] text-[var(--md-sys-color-error)]">
          {invalidHint}
        </p>
      )}
    </div>
  )
}

interface SliderRowProps {
  label: string
  valueDisplay: string
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
}

function SliderRow({
  label,
  valueDisplay,
  value,
  min,
  max,
  step = 1,
  onChange,
}: SliderRowProps) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-[var(--md-sys-color-on-surface-variant)]">{label}</span>
        <span className="font-mono text-[var(--md-sys-color-on-surface)]">{valueDisplay}</span>
      </div>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={(vals) => {
          if (typeof vals[0] === "number") onChange(vals[0])
        }}
      />
    </div>
  )
}

export default function CssVisualGeneratorPage() {
  const t = useTranslations("cssVisualGenerator", zhCssVisualGenerator)
  const { toast } = useToast()
  const runtimeParams = useToolRuntimeParams()
  const openInTool = useOpenInTool()
  const instanceRawId = useId()
  const safeInstancePrefix = useMemo(
    () => sanitizeSvgIdPrefix(instanceRawId, "cvg"),
    [instanceRawId],
  )

  const [activeTab, setActiveTab] = useState<MainTab>("shadow")

  // Mode 1: Shadow state
  const [shadowConfig, setShadowConfig] = useState<ShadowConfig>(DEFAULT_SHADOW_CONFIG)
  const [shadowColorText, setShadowColorText] = useState(DEFAULT_SHADOW_CONFIG.color)
  const [shadowCodeTab, setShadowCodeTab] = useState<"css" | "tailwind">("css")

  // Mode 2: Glassmorphism state
  const [glassConfig, setGlassConfig] = useState<GlassConfig>(DEFAULT_GLASS_CONFIG)
  const [glassColorText, setGlassColorText] = useState(DEFAULT_GLASS_CONFIG.tintColor)
  const [glassCodeTab, setGlassCodeTab] = useState<"css" | "tailwind">("css")

  // Mode 3: OKLCH Gradient state
  const [gradientConfig, setGradientConfig] = useState<GradientConfig>(DEFAULT_GRADIENT_CONFIG)
  const [gradientStopDrafts, setGradientStopDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(DEFAULT_GRADIENT_CONFIG.stops.map((s) => [s.id, s.color])),
  )
  const [gradientCodeTab, setGradientCodeTab] = useState<"css" | "tailwind">("css")
  const nextStopIdRef = useRef(10)

  // Mode 4: SVG Background state
  const [svgConfig, setSvgConfig] = useState<SvgBgConfig>(DEFAULT_SVG_BG_CONFIG)
  const [svgSeedText, setSvgSeedText] = useState(String(DEFAULT_SVG_BG_CONFIG.seed))
  const [svgColorDrafts, setSvgColorDrafts] = useState({
    bgColor: DEFAULT_SVG_BG_CONFIG.bgColor,
    color1: DEFAULT_SVG_BG_CONFIG.color1,
    color2: DEFAULT_SVG_BG_CONFIG.color2,
    color3: DEFAULT_SVG_BG_CONFIG.color3,
  })
  const [svgCodeTab, setSvgCodeTab] = useState<"svg" | "css" | "tailwind">("svg")

  // Unified copy feedback timer (cleared on repeat click & unmount)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  // Deep-link ?feature= switching via useToolRuntimeParams()
  const runtimeFeature = runtimeParams?.feature
  useEffect(() => {
    const resolved = resolveFeatureTab(runtimeFeature)
    if (resolved) setActiveTab(resolved)
  }, [runtimeFeature])

  // Receive incoming CSS color from other tools via SendToMenu (unwrap transfer.value safely)
  useIncomingInput((transfer) => {
    const raw = transferText(transfer.value)
    if (!raw) return
    const trimmed = raw.trim()
    if (!trimmed) return
    const normalized = tryNormalizeHexColor(trimmed)
    if (!normalized) {
      toast({ title: t("incomingColorInvalid"), variant: "destructive" })
      return
    }

    if (activeTab === "shadow") {
      setShadowConfig((prev) => ({ ...prev, color: normalized }))
      setShadowColorText(normalized)
    } else if (activeTab === "glass") {
      setGlassConfig((prev) => ({ ...prev, tintColor: normalized }))
      setGlassColorText(normalized)
    } else if (activeTab === "gradient") {
      setGradientConfig((prev) => {
        if (prev.stops.length === 0) return prev
        const first = prev.stops[0]
        const nextStops = [{ ...first, color: normalized }, ...prev.stops.slice(1)]
        setGradientStopDrafts((drafts) => ({ ...drafts, [first.id]: normalized }))
        return { ...prev, stops: nextStops }
      })
    } else {
      setSvgConfig((prev) => ({ ...prev, color1: normalized }))
      setSvgColorDrafts((drafts) => ({ ...drafts, color1: normalized }))
    }

    toast({ title: t("incomingColorApplied").replace("{color}", normalized.toUpperCase()) })
  })

  const handleCopy = (id: string, value: string) => {
    if (!value) return
    void copyTextToClipboard(value).then((ok) => {
      if (!ok) return
      setCopiedId(id)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => {
        setCopiedId((curr) => (curr === id ? null : curr))
      }, 1800)
    })
  }

  // Derived engine results
  const shadowResult = useMemo(() => generateLayeredShadow(shadowConfig), [shadowConfig])
  const glassResult = useMemo(
    () => generateGlassmorphism(glassConfig, `${safeInstancePrefix}-glass`),
    [glassConfig, safeInstancePrefix],
  )
  const gradientResult = useMemo(() => generateModernGradient(gradientConfig), [gradientConfig])
  const svgResult = useMemo(
    () =>
      generateSvgBackground(
        svgConfig,
        `${safeInstancePrefix}-${svgConfig.variant}-${svgConfig.seed}`,
      ),
    [svgConfig, safeInstancePrefix],
  )

  // React 19 StrictMode-safe Object URL for SVG preview (created & revoked in useEffect)
  const svgBlob = useMemo(
    () => new Blob([svgResult.svgCode], { type: "image/svg+xml;charset=utf-8" }),
    [svgResult.svgCode],
  )
  const svgPreviewObjectUrl = useObjectUrl(svgBlob)
  const svgFile = useMemo(
    () => new File([svgResult.svgCode], svgResult.filename, { type: "image/svg+xml" }),
    [svgResult.svgCode, svgResult.filename],
  )

  // Shadow handlers
  const applyShadowPreset = (preset: ShadowConfig) => {
    setShadowConfig({ ...preset })
    setShadowColorText(preset.color)
  }

  const handleShadowAngleOrDistance = (nextAngle: number, nextDistance: number) => {
    const { offsetX, offsetY } = offsetFromLightAngleAndDistance(nextAngle, nextDistance)
    setShadowConfig((prev) => ({ ...prev, offsetX, offsetY }))
  }

  // Glass handlers
  const applyGlassPreset = (preset: GlassConfig) => {
    setGlassConfig({ ...preset })
    setGlassColorText(preset.tintColor)
  }

  // Gradient handlers
  const applyGradientPreset = (preset: GradientConfig) => {
    const clonedStops = preset.stops.map((s) => ({ ...s }))
    setGradientConfig({ ...preset, stops: clonedStops })
    setGradientStopDrafts(Object.fromEntries(clonedStops.map((s) => [s.id, s.color])))
  }

  const handleUpdateStopColor = (stopId: string, rawText: string) => {
    setGradientStopDrafts((prev) => ({ ...prev, [stopId]: rawText }))
    const normalized = tryNormalizeHexColor(rawText)
    if (!normalized) return
    setGradientConfig((prev) => ({
      ...prev,
      stops: prev.stops.map((s) => (s.id === stopId ? { ...s, color: normalized } : s)),
    }))
  }

  const handleUpdateStopPosition = (stopId: string, position: number) => {
    setGradientConfig((prev) => ({
      ...prev,
      stops: prev.stops.map((s) => (s.id === stopId ? { ...s, position } : s)),
    }))
  }

  const handleAddGradientStop = () => {
    if (gradientConfig.stops.length >= GRADIENT_LIMITS.maxStops) return
    const id = `stop-${nextStopIdRef.current++}`
    const paletteCycle = ["#10b981", "#ec4899", "#8b5cf6", "#f97316", "#06b6d4"]
    const color = paletteCycle[gradientConfig.stops.length % paletteCycle.length]
    const newStop: GradientStop = { id, color, position: 50 }
    setGradientConfig((prev) => ({ ...prev, stops: [...prev.stops, newStop] }))
    setGradientStopDrafts((prev) => ({ ...prev, [id]: color }))
  }

  const handleRemoveGradientStop = (stopId: string) => {
    if (gradientConfig.stops.length <= GRADIENT_LIMITS.minStops) return
    setGradientConfig((prev) => ({
      ...prev,
      stops: prev.stops.filter((s) => s.id !== stopId),
    }))
    setGradientStopDrafts((prev) => {
      const next = { ...prev }
      delete next[stopId]
      return next
    })
  }

  // SVG handlers
  const applySvgPreset = (patch: Partial<SvgBgConfig>) => {
    const merged: SvgBgConfig = { ...DEFAULT_SVG_BG_CONFIG, ...patch }
    setSvgConfig(merged)
    setSvgSeedText(String(merged.seed))
    setSvgColorDrafts({
      bgColor: merged.bgColor,
      color1: merged.color1,
      color2: merged.color2,
      color3: merged.color3,
    })
  }

  const handleSvgSeedInput = (raw: string) => {
    setSvgSeedText(raw)
    if (raw.trim() !== "") {
      setSvgConfig((prev) => ({ ...prev, seed: normalizeSeed(raw) }))
    }
  }

  const handleNextDeterministicSeed = () => {
    const next = nextDeterministicSeed(svgConfig.seed)
    setSvgConfig((prev) => ({ ...prev, seed: next }))
    setSvgSeedText(String(next))
  }

  const handleDownloadSvg = () => {
    downloadBlob(svgBlob, svgResult.filename)
    toast({ title: t("svgDownloadSuccess").replace("{filename}", svgResult.filename) })
  }

  const shadowCodeDisplay =
    shadowCodeTab === "css" ? shadowResult.cssCode : shadowResult.tailwindClass
  const glassCodeDisplay =
    glassCodeTab === "css" ? glassResult.cssCode : glassResult.tailwindClasses
  const gradientCodeDisplay =
    gradientCodeTab === "css"
      ? gradientResult.cssCode
      : `${gradientResult.tailwindModernClass}\n/* Fallback */\n${gradientResult.tailwindFallbackClass}`
  const svgCodeDisplay =
    svgCodeTab === "svg"
      ? svgResult.svgCode
      : svgCodeTab === "css"
        ? svgResult.cssCode
        : svgResult.tailwindClass

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 pb-8">
      <header className="space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--md-sys-color-on-surface)]">
          {t("title")}
        </h1>
        <p className="max-w-3xl text-sm text-[var(--md-sys-color-on-surface-variant)]">
          {t("subtitle")}
        </p>
      </header>

      <Tabs
        value={activeTab}
        onValueChange={(val) => setActiveTab(val as MainTab)}
        className="w-full space-y-5"
      >
        <TabsList className="grid h-auto w-full grid-cols-2 gap-1.5 rounded-2xl bg-[var(--md-sys-color-surface-container)] p-1.5 sm:grid-cols-4">
          <TabsTrigger value="shadow" className="gap-1.5 rounded-xl py-2 text-xs sm:text-sm">
            <Layers className="h-4 w-4 shrink-0" />
            <span className="truncate">{t("tabShadow")}</span>
          </TabsTrigger>
          <TabsTrigger value="glass" className="gap-1.5 rounded-xl py-2 text-xs sm:text-sm">
            <Sparkles className="h-4 w-4 shrink-0" />
            <span className="truncate">{t("tabGlass")}</span>
          </TabsTrigger>
          <TabsTrigger value="gradient" className="gap-1.5 rounded-xl py-2 text-xs sm:text-sm">
            <Palette className="h-4 w-4 shrink-0" />
            <span className="truncate">{t("tabGradient")}</span>
          </TabsTrigger>
          <TabsTrigger value="svg-bg" className="gap-1.5 rounded-xl py-2 text-xs sm:text-sm">
            <Waves className="h-4 w-4 shrink-0" />
            <span className="truncate">{t("tabSvgBg")}</span>
          </TabsTrigger>
        </TabsList>

        {/* =================================================================
            TAB 1: SMOOTH LAYERED SHADOW
        ================================================================= */}
        <TabsContent value="shadow" className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                {t("presetsLabel")}
              </span>
              {SHADOW_PRESETS.map((preset) => (
                <Button
                  key={preset.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 rounded-full text-xs"
                  onClick={() => applyShadowPreset(preset.config)}
                >
                  {t(`shadowPreset_${preset.id}`)}
                </Button>
              ))}
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 gap-1.5 text-xs"
              onClick={() => applyShadowPreset(DEFAULT_SHADOW_CONFIG)}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t("resetDefaults")}
            </Button>
          </div>

          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
            {/* Preview + Code Column */}
            <div className="flex flex-col gap-5">
              <section className={`${SURFACE_CARD} overflow-hidden`}>
                <div className="flex items-center justify-between border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3">
                  <span className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                    {t("livePreviewTitle")}
                  </span>
                  <div className="flex items-center gap-1 rounded-full border border-[var(--md-sys-color-outline-variant)] p-0.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={shadowConfig.previewTheme === "light" ? "secondary" : "ghost"}
                      className="h-7 gap-1 rounded-full px-2.5 text-xs"
                      onClick={() =>
                        setShadowConfig((prev) => ({ ...prev, previewTheme: "light" }))
                      }
                    >
                      <Sun className="h-3.5 w-3.5" />
                      {t("previewThemeLight")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={shadowConfig.previewTheme === "dark" ? "secondary" : "ghost"}
                      className="h-7 gap-1 rounded-full px-2.5 text-xs"
                      onClick={() =>
                        setShadowConfig((prev) => ({ ...prev, previewTheme: "dark" }))
                      }
                    >
                      <Moon className="h-3.5 w-3.5" />
                      {t("previewThemeDark")}
                    </Button>
                  </div>
                </div>

                {/* Isolated dynamic preview stage (inline styles only) */}
                <div
                  data-testid="shadow-preview-stage"
                  className="flex min-h-[300px] items-center justify-center p-10 transition-colors"
                  style={{
                    backgroundColor:
                      shadowConfig.previewTheme === "dark" ? "#0b1120" : "#f1f5f9",
                  }}
                >
                  <div
                    data-testid="shadow-preview-card"
                    className="flex w-full max-w-[260px] flex-col gap-2 rounded-2xl p-6 transition-shadow"
                    style={{
                      backgroundColor:
                        shadowConfig.previewTheme === "dark" ? "#1e293b" : "#ffffff",
                      color: shadowConfig.previewTheme === "dark" ? "#f8fafc" : "#0f172a",
                      border:
                        shadowConfig.previewTheme === "dark"
                          ? "1px solid rgba(148, 163, 184, 0.18)"
                          : "1px solid rgba(15, 23, 42, 0.06)",
                      boxShadow: shadowResult.boxShadowValue,
                    }}
                  >
                    <span className="text-sm font-semibold">{t("shadowPreviewCardTitle")}</span>
                    <span className="text-xs opacity-75">
                      {t("shadowPreviewCardMeta")
                        .replace("{count}", String(shadowResult.layers.length))
                        .replace("{angle}", String(shadowResult.lightAngle))}
                    </span>
                  </div>
                </div>
              </section>

              {/* Layer Breakdown */}
              <section className={`${SURFACE_CARD} p-4 space-y-3`}>
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                    {t("shadowLayerBreakdownTitle")}
                  </h2>
                  <Badge variant="secondary" className="font-mono text-xs">
                    {shadowResult.layers.length}
                  </Badge>
                </div>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {shadowResult.layers.map((layer) => (
                    <div
                      key={layer.index}
                      className="flex items-center justify-between gap-2 rounded-lg bg-[var(--md-sys-color-surface-container-low)] px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="font-medium text-[var(--md-sys-color-on-surface-variant)]">
                        {t("shadowLayerItemLabel").replace("{index}", String(layer.index))}
                      </span>
                      <span className="truncate font-mono text-[var(--md-sys-color-on-surface)]">
                        {layer.offsetX}px {layer.offsetY}px {layer.blur}px / {layer.alpha}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              {/* Code Output */}
              <section className={`${SURFACE_CARD} p-4 space-y-3`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={shadowCodeTab === "css" ? "secondary" : "ghost"}
                      className="h-8 text-xs"
                      onClick={() => setShadowCodeTab("css")}
                    >
                      {t("shadowCssTab")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={shadowCodeTab === "tailwind" ? "secondary" : "ghost"}
                      className="h-8 text-xs"
                      onClick={() => setShadowCodeTab("tailwind")}
                    >
                      {t("shadowTailwindTab")}
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 text-xs"
                      onClick={() => handleCopy("shadow-css", shadowResult.cssCode)}
                    >
                      {copiedId === "shadow-css" ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === "shadow-css" ? t("copied") : t("copyCss")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 text-xs"
                      onClick={() => handleCopy("shadow-tw", shadowResult.tailwindClass)}
                    >
                      {copiedId === "shadow-tw" ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === "shadow-tw" ? t("copied") : t("copyTailwind")}
                    </Button>
                    <SendToMenu
                      value={shadowResult.cssCode}
                      source={t("sendSourceShadowCss")}
                      compact
                    />
                  </div>
                </div>
                <pre
                  data-testid="shadow-code-output"
                  className="max-h-56 overflow-auto rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3 font-mono text-xs text-[var(--md-sys-color-on-surface)]"
                >
                  {shadowCodeDisplay}
                </pre>
              </section>
            </div>

            {/* Controls Column */}
            <section className={`${SURFACE_CARD} space-y-5 p-4`}>
              <h2 className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                {t("controlsTitle")}
              </h2>

              <ColorField
                id="shadow-color-input"
                label={t("shadowColorLabel")}
                rawValue={shadowColorText}
                validHex={shadowConfig.color}
                onRawChange={setShadowColorText}
                onValidHex={(hex) => setShadowConfig((prev) => ({ ...prev, color: hex }))}
                pickColorAria={t("pickColorAria")}
                invalidHint={t("invalidColorHint")}
                primaryInput
              />

              <div className="space-y-4">
                <SliderRow
                  label={t("shadowLayersLabel")}
                  valueDisplay={String(shadowConfig.layers)}
                  value={shadowConfig.layers}
                  min={SHADOW_LIMITS.minLayers}
                  max={SHADOW_LIMITS.maxLayers}
                  onChange={(layers) => setShadowConfig((prev) => ({ ...prev, layers }))}
                />
                <SliderRow
                  label={t("shadowLightAngleLabel")}
                  valueDisplay={`${shadowResult.lightAngle}°`}
                  value={shadowResult.lightAngle}
                  min={0}
                  max={360}
                  onChange={(angle) =>
                    handleShadowAngleOrDistance(angle, Math.max(8, shadowResult.lightDistance))
                  }
                />
                <SliderRow
                  label={t("shadowLightDistanceLabel")}
                  valueDisplay={`${shadowResult.lightDistance}px`}
                  value={shadowResult.lightDistance}
                  min={0}
                  max={SHADOW_LIMITS.maxDistance}
                  onChange={(distance) =>
                    handleShadowAngleOrDistance(shadowResult.lightAngle, distance)
                  }
                />
                <div className="grid grid-cols-2 gap-3">
                  <SliderRow
                    label={t("shadowOffsetXLabel")}
                    valueDisplay={`${shadowConfig.offsetX}px`}
                    value={shadowConfig.offsetX}
                    min={SHADOW_LIMITS.minOffset}
                    max={SHADOW_LIMITS.maxOffset}
                    onChange={(offsetX) => setShadowConfig((prev) => ({ ...prev, offsetX }))}
                  />
                  <SliderRow
                    label={t("shadowOffsetYLabel")}
                    valueDisplay={`${shadowConfig.offsetY}px`}
                    value={shadowConfig.offsetY}
                    min={SHADOW_LIMITS.minOffset}
                    max={SHADOW_LIMITS.maxOffset}
                    onChange={(offsetY) => setShadowConfig((prev) => ({ ...prev, offsetY }))}
                  />
                </div>
                <SliderRow
                  label={t("shadowMaxBlurLabel")}
                  valueDisplay={`${shadowConfig.maxBlur}px`}
                  value={shadowConfig.maxBlur}
                  min={SHADOW_LIMITS.minBlur}
                  max={SHADOW_LIMITS.maxBlur}
                  onChange={(maxBlur) => setShadowConfig((prev) => ({ ...prev, maxBlur }))}
                />
                <SliderRow
                  label={t("shadowMaxSpreadLabel")}
                  valueDisplay={`${shadowConfig.maxSpread}px`}
                  value={shadowConfig.maxSpread}
                  min={SHADOW_LIMITS.minSpread}
                  max={SHADOW_LIMITS.maxSpread}
                  onChange={(maxSpread) => setShadowConfig((prev) => ({ ...prev, maxSpread }))}
                />
                <SliderRow
                  label={t("shadowOpacityLabel")}
                  valueDisplay={`${Math.round(shadowConfig.finalOpacity * 100)}%`}
                  value={shadowConfig.finalOpacity}
                  min={SHADOW_LIMITS.minOpacity}
                  max={SHADOW_LIMITS.maxOpacity}
                  step={0.01}
                  onChange={(finalOpacity) =>
                    setShadowConfig((prev) => ({ ...prev, finalOpacity }))
                  }
                />

                <div className="flex items-center justify-between rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-3 py-2.5">
                  <Label
                    htmlFor="shadow-inset-switch"
                    className="cursor-pointer text-xs font-medium text-[var(--md-sys-color-on-surface)]"
                  >
                    {t("shadowInsetLabel")}
                  </Label>
                  <Switch
                    id="shadow-inset-switch"
                    checked={shadowConfig.inset}
                    onCheckedChange={(inset) => setShadowConfig((prev) => ({ ...prev, inset }))}
                  />
                </div>
              </div>

              <div className="space-y-3 border-t border-[var(--md-sys-color-outline-variant)] pt-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--md-sys-color-on-surface-variant)]">
                  {t("shadowCurvesTitle")}
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  {(
                    [
                      ["offsetCurve", "shadowOffsetCurveLabel"],
                      ["blurCurve", "shadowBlurCurveLabel"],
                      ["spreadCurve", "shadowSpreadCurveLabel"],
                      ["opacityCurve", "shadowOpacityCurveLabel"],
                    ] as const
                  ).map(([field, labelKey]) => (
                    <div key={field} className="space-y-1.5">
                      <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t(labelKey)}
                      </Label>
                      <Select
                        value={shadowConfig[field]}
                        onValueChange={(val) =>
                          setShadowConfig((prev) => ({ ...prev, [field]: val as EasingCurveId }))
                        }
                      >
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {EASING_CURVE_IDS.map((curveId) => (
                            <SelectItem key={curveId} value={curveId} className="text-xs">
                              {t(`curve_${curveId}`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </div>
        </TabsContent>

        {/* =================================================================
            TAB 2: GLASSMORPHISM
        ================================================================= */}
        <TabsContent value="glass" className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                {t("presetsLabel")}
              </span>
              {GLASS_PRESETS.map((preset) => (
                <Button
                  key={preset.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 rounded-full text-xs"
                  onClick={() => applyGlassPreset(preset.config)}
                >
                  {t(`glassPreset_${preset.id}`)}
                </Button>
              ))}
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 gap-1.5 text-xs"
              onClick={() => applyGlassPreset(DEFAULT_GLASS_CONFIG)}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t("resetDefaults")}
            </Button>
          </div>

          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
            {/* Preview + Code Column */}
            <div className="flex flex-col gap-5">
              <section className={`${SURFACE_CARD} overflow-hidden`}>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                      {t("glassBackdropPatternLabel")}
                    </span>
                    {(
                      [
                        ["aurora", "glassPattern_aurora"],
                        ["mesh-grid", "glassPattern_meshGrid"],
                        ["polka-dots", "glassPattern_polkaDots"],
                      ] as const
                    ).map(([pattern, labelKey]) => (
                      <Button
                        key={pattern}
                        type="button"
                        size="sm"
                        variant={glassConfig.backdropPattern === pattern ? "secondary" : "ghost"}
                        className="h-7 rounded-full px-2.5 text-xs"
                        onClick={() =>
                          setGlassConfig((prev) => ({ ...prev, backdropPattern: pattern }))
                        }
                      >
                        {t(labelKey)}
                      </Button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1 rounded-full border border-[var(--md-sys-color-outline-variant)] p-0.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={glassConfig.previewTheme === "light" ? "secondary" : "ghost"}
                      className="h-7 gap-1 rounded-full px-2.5 text-xs"
                      onClick={() =>
                        setGlassConfig((prev) => ({ ...prev, previewTheme: "light" }))
                      }
                    >
                      <Sun className="h-3.5 w-3.5" />
                      {t("previewThemeLight")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={glassConfig.previewTheme === "dark" ? "secondary" : "ghost"}
                      className="h-7 gap-1 rounded-full px-2.5 text-xs"
                      onClick={() =>
                        setGlassConfig((prev) => ({ ...prev, previewTheme: "dark" }))
                      }
                    >
                      <Moon className="h-3.5 w-3.5" />
                      {t("previewThemeDark")}
                    </Button>
                  </div>
                </div>

                {/* Isolated Glassmorphism Stage */}
                <div
                  data-testid="glass-preview-stage"
                  className="relative flex min-h-[320px] items-center justify-center overflow-hidden p-8"
                  style={buildGlassBackdropStyle(
                    glassConfig.backdropPattern,
                    glassConfig.previewTheme,
                  )}
                >
                  {/* Decorative floating vibrant orbs behind the frosted card */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -left-8 top-6 h-36 w-36 rounded-full"
                    style={{
                      background: "linear-gradient(135deg, #38bdf8, #818cf8)",
                      opacity: 0.72,
                    }}
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-6 bottom-6 h-40 w-40 rounded-full"
                    style={{
                      background: "linear-gradient(135deg, #f472b6, #f59e0b)",
                      opacity: 0.68,
                    }}
                  />

                  <div
                    data-testid="glass-preview-card"
                    className="relative z-10 w-full max-w-sm p-6"
                    style={{
                      backgroundColor: glassResult.backgroundColor,
                      WebkitBackdropFilter: glassResult.backdropFilterValue,
                      backdropFilter: glassResult.backdropFilterValue,
                      border: glassResult.borderValue,
                      borderRadius: `${glassResult.config.borderRadius}px`,
                      boxShadow: glassResult.boxShadowValue,
                      backgroundImage: glassResult.noiseDataUri
                        ? `url("${glassResult.noiseDataUri}")`
                        : undefined,
                      backgroundRepeat: glassResult.noiseDataUri ? "repeat" : undefined,
                      color: glassConfig.previewTheme === "dark" ? "#f8fafc" : "#0f172a",
                    }}
                  >
                    <div className="mb-2 inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                      style={{
                        backgroundColor:
                          glassConfig.previewTheme === "dark"
                            ? "rgba(255, 255, 255, 0.14)"
                            : "rgba(15, 23, 42, 0.08)",
                      }}
                    >
                      {t("glassPreviewBadge")}
                    </div>
                    <h3 className="text-base font-semibold">{t("glassPreviewCardTitle")}</h3>
                    <p className="mt-1.5 text-xs leading-relaxed opacity-85">
                      {t("glassPreviewCardBody")}
                    </p>
                  </div>
                </div>
              </section>

              {/* Glass Code Output */}
              <section className={`${SURFACE_CARD} space-y-3 p-4`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={glassCodeTab === "css" ? "secondary" : "ghost"}
                      className="h-8 text-xs"
                      onClick={() => setGlassCodeTab("css")}
                    >
                      {t("shadowCssTab")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={glassCodeTab === "tailwind" ? "secondary" : "ghost"}
                      className="h-8 text-xs"
                      onClick={() => setGlassCodeTab("tailwind")}
                    >
                      {t("shadowTailwindTab")}
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 text-xs"
                      onClick={() => handleCopy("glass-css", glassResult.cssCode)}
                    >
                      {copiedId === "glass-css" ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === "glass-css" ? t("copied") : t("copyCss")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 text-xs"
                      onClick={() => handleCopy("glass-tw", glassResult.tailwindClasses)}
                    >
                      {copiedId === "glass-tw" ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === "glass-tw" ? t("copied") : t("copyTailwind")}
                    </Button>
                    <SendToMenu
                      value={glassResult.cssCode}
                      source={t("sendSourceGlassCss")}
                      compact
                    />
                  </div>
                </div>
                <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  {t("glassCompatNote")}
                </p>
                <pre
                  data-testid="glass-code-output"
                  className="max-h-60 overflow-auto rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3 font-mono text-xs text-[var(--md-sys-color-on-surface)]"
                >
                  {glassCodeDisplay}
                </pre>
              </section>
            </div>

            {/* Glass Controls Column */}
            <section className={`${SURFACE_CARD} space-y-5 p-4`}>
              <h2 className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                {t("controlsTitle")}
              </h2>

              <ColorField
                id="glass-tint-input"
                label={t("glassTintColorLabel")}
                rawValue={glassColorText}
                validHex={glassConfig.tintColor}
                onRawChange={setGlassColorText}
                onValidHex={(hex) => setGlassConfig((prev) => ({ ...prev, tintColor: hex }))}
                pickColorAria={t("pickColorAria")}
                invalidHint={t("invalidColorHint")}
                primaryInput
              />

              <div className="space-y-4">
                <SliderRow
                  label={t("glassBlurLabel")}
                  valueDisplay={`${glassConfig.blur}px`}
                  value={glassConfig.blur}
                  min={GLASS_LIMITS.minBlur}
                  max={GLASS_LIMITS.maxBlur}
                  onChange={(blur) => setGlassConfig((prev) => ({ ...prev, blur }))}
                />
                <SliderRow
                  label={t("glassSaturateLabel")}
                  valueDisplay={`${glassConfig.saturate}%`}
                  value={glassConfig.saturate}
                  min={GLASS_LIMITS.minSaturate}
                  max={GLASS_LIMITS.maxSaturate}
                  step={5}
                  onChange={(saturate) => setGlassConfig((prev) => ({ ...prev, saturate }))}
                />
                <SliderRow
                  label={t("glassTintOpacityLabel")}
                  valueDisplay={`${Math.round(glassConfig.tintOpacity * 100)}%`}
                  value={glassConfig.tintOpacity}
                  min={GLASS_LIMITS.minTintOpacity}
                  max={GLASS_LIMITS.maxTintOpacity}
                  step={0.02}
                  onChange={(tintOpacity) => setGlassConfig((prev) => ({ ...prev, tintOpacity }))}
                />
                <SliderRow
                  label={t("glassBorderOpacityLabel")}
                  valueDisplay={`${Math.round(glassConfig.borderOpacity * 100)}%`}
                  value={glassConfig.borderOpacity}
                  min={GLASS_LIMITS.minBorderOpacity}
                  max={GLASS_LIMITS.maxBorderOpacity}
                  step={0.02}
                  onChange={(borderOpacity) =>
                    setGlassConfig((prev) => ({ ...prev, borderOpacity }))
                  }
                />
                <SliderRow
                  label={t("glassBorderWidthLabel")}
                  valueDisplay={`${glassConfig.borderWidth}px`}
                  value={glassConfig.borderWidth}
                  min={GLASS_LIMITS.minBorderWidth}
                  max={GLASS_LIMITS.maxBorderWidth}
                  step={0.5}
                  onChange={(borderWidth) => setGlassConfig((prev) => ({ ...prev, borderWidth }))}
                />
                <SliderRow
                  label={t("glassRadiusLabel")}
                  valueDisplay={`${glassConfig.borderRadius}px`}
                  value={glassConfig.borderRadius}
                  min={GLASS_LIMITS.minRadius}
                  max={GLASS_LIMITS.maxRadius}
                  onChange={(borderRadius) =>
                    setGlassConfig((prev) => ({ ...prev, borderRadius }))
                  }
                />
                <SliderRow
                  label={t("glassInnerHighlightLabel")}
                  valueDisplay={`${Math.round(glassConfig.innerHighlight * 100)}%`}
                  value={glassConfig.innerHighlight}
                  min={GLASS_LIMITS.minInnerHighlight}
                  max={GLASS_LIMITS.maxInnerHighlight}
                  step={0.05}
                  onChange={(innerHighlight) =>
                    setGlassConfig((prev) => ({ ...prev, innerHighlight }))
                  }
                />

                <div className="space-y-3 rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3">
                  <div className="flex items-center justify-between">
                    <Label
                      htmlFor="glass-noise-switch"
                      className="cursor-pointer text-xs font-medium text-[var(--md-sys-color-on-surface)]"
                    >
                      {t("glassNoiseOverlayLabel")}
                    </Label>
                    <Switch
                      id="glass-noise-switch"
                      checked={glassConfig.noiseOverlay}
                      onCheckedChange={(noiseOverlay) =>
                        setGlassConfig((prev) => ({ ...prev, noiseOverlay }))
                      }
                    />
                  </div>
                  {glassConfig.noiseOverlay && (
                    <SliderRow
                      label={t("glassNoiseOpacityLabel")}
                      valueDisplay={`${Math.round(glassConfig.noiseOpacity * 100)}%`}
                      value={glassConfig.noiseOpacity}
                      min={GLASS_LIMITS.minNoiseOpacity}
                      max={GLASS_LIMITS.maxNoiseOpacity}
                      step={0.01}
                      onChange={(noiseOpacity) =>
                        setGlassConfig((prev) => ({ ...prev, noiseOpacity }))
                      }
                    />
                  )}
                </div>
              </div>
            </section>
          </div>
        </TabsContent>

        {/* =================================================================
            TAB 3: MODERN `in oklch` MULTI-STOP GRADIENT
        ================================================================= */}
        <TabsContent value="gradient" className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                {t("presetsLabel")}
              </span>
              {GRADIENT_PRESETS.map((preset) => (
                <Button
                  key={preset.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 rounded-full text-xs"
                  onClick={() => applyGradientPreset(preset.config)}
                >
                  {t(`gradientPreset_${preset.id}`)}
                </Button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs"
                onClick={() =>
                  openInTool(
                    "color-palette-wcag",
                    gradientResult.sortedStops[0]?.color ?? "#2563eb",
                    "css-visual-generator-gradient-wcag",
                  )
                }
              >
                <Contrast className="h-3.5 w-3.5" />
                {t("gradientWcagDirectBtn")}
              </Button>
              <Link
                href="/tools/color-palette-wcag"
                className="inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-xs font-medium text-[var(--md-sys-color-primary)] hover:underline"
              >
                {t("gradientWcagLink")}
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
            {/* Preview + Color Space Comparison + Code */}
            <div className="flex flex-col gap-5">
              <section className={`${SURFACE_CARD} overflow-hidden`}>
                <div className="flex items-center justify-between border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3">
                  <span className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                    {t("livePreviewTitle")}
                  </span>
                  <Badge variant="secondary" className="font-mono text-xs uppercase">
                    in {gradientConfig.colorSpace}
                  </Badge>
                </div>
                <div
                  data-testid="gradient-preview-stage"
                  className="min-h-[220px] w-full"
                  style={{ backgroundImage: gradientResult.fallbackCssValue }}
                />
              </section>

              {/* Real-time OKLCH vs OKLab vs sRGB comparison */}
              <section className={`${SURFACE_CARD} space-y-3 p-4`}>
                <h2 className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                  {t("gradientComparisonTitle")}
                </h2>
                <div className="space-y-3">
                  {(["oklch", "oklab", "srgb"] as const).map((space) => {
                    const comp = gradientResult.comparisons[space]
                    const isActive = gradientConfig.colorSpace === space
                    return (
                      <button
                        key={space}
                        type="button"
                        data-testid={`gradient-compare-${space}`}
                        onClick={() =>
                          setGradientConfig((prev) => ({ ...prev, colorSpace: space }))
                        }
                        className={`block w-full rounded-xl border p-2.5 text-left transition-colors ${
                          isActive
                            ? "border-[var(--md-sys-color-primary)] bg-[var(--md-sys-color-surface-container-low)]"
                            : "border-[var(--md-sys-color-outline-variant)] hover:bg-[var(--md-sys-color-surface-container-low)]"
                        }`}
                      >
                        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold uppercase text-[var(--md-sys-color-on-surface)]">
                              in {space}
                            </span>
                            {isActive && (
                              <Badge variant="secondary" className="h-5 px-2 text-[10px]">
                                {t("gradientComparisonBadgeActive")}
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                            <span
                              className="inline-block h-3.5 w-3.5 rounded-full border border-[var(--md-sys-color-outline-variant)]"
                              style={{ backgroundColor: comp.midpointHex }}
                            />
                            <span>
                              {t("gradientComparisonMidpoint")
                                .replace("{hex}", comp.midpointHex.toUpperCase())
                                .replace("{chroma}", comp.midpointChroma.toFixed(3))}
                            </span>
                          </div>
                        </div>
                        <div
                          className="h-9 w-full rounded-lg border border-[var(--md-sys-color-outline-variant)]"
                          style={{ backgroundImage: comp.previewCssValue }}
                        />
                      </button>
                    )
                  })}
                </div>
              </section>

              {/* Gradient Code Export */}
              <section className={`${SURFACE_CARD} space-y-3 p-4`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={gradientCodeTab === "css" ? "secondary" : "ghost"}
                      className="h-8 text-xs"
                      onClick={() => setGradientCodeTab("css")}
                    >
                      {t("gradientCodeCombinedTab")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={gradientCodeTab === "tailwind" ? "secondary" : "ghost"}
                      className="h-8 text-xs"
                      onClick={() => setGradientCodeTab("tailwind")}
                    >
                      {t("gradientCodeTailwindTab")}
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 text-xs"
                      onClick={() => handleCopy("grad-css", gradientResult.cssCode)}
                    >
                      {copiedId === "grad-css" ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === "grad-css" ? t("copied") : t("copyCss")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 text-xs"
                      onClick={() =>
                        handleCopy("grad-modern", `background-image: ${gradientResult.modernCssValue};`)
                      }
                    >
                      {copiedId === "grad-modern" ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === "grad-modern" ? t("copied") : t("copyModernCss")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 text-xs"
                      onClick={() =>
                        handleCopy("grad-fallback", `background-image: ${gradientResult.fallbackCssValue};`)
                      }
                    >
                      {copiedId === "grad-fallback" ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === "grad-fallback" ? t("copied") : t("copyFallbackCss")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 text-xs"
                      onClick={() => handleCopy("grad-tw", gradientResult.tailwindModernClass)}
                    >
                      {copiedId === "grad-tw" ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === "grad-tw" ? t("copied") : t("copyTailwind")}
                    </Button>
                    <SendToMenu
                      value={gradientResult.cssCode}
                      source={t("sendSourceGradientCss")}
                      compact
                    />
                  </div>
                </div>
                <pre
                  data-testid="gradient-code-output"
                  className="max-h-56 overflow-auto rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3 font-mono text-xs text-[var(--md-sys-color-on-surface)]"
                >
                  {gradientCodeDisplay}
                </pre>
              </section>
            </div>

            {/* Gradient Controls Column */}
            <section className={`${SURFACE_CARD} space-y-5 p-4`}>
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                  {t("controlsTitle")}
                </h2>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 text-xs"
                  onClick={() => applyGradientPreset(DEFAULT_GRADIENT_CONFIG)}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {t("resetDefaults")}
                </Button>
              </div>

              {/* Type selector */}
              <div className="space-y-2">
                <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  {t("gradientTypeLabel")}
                </Label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(["linear", "radial", "conic"] as const).map((gt) => (
                    <Button
                      key={gt}
                      type="button"
                      size="sm"
                      variant={gradientConfig.type === gt ? "secondary" : "outline"}
                      className="h-8 text-xs"
                      onClick={() =>
                        setGradientConfig((prev) => ({ ...prev, type: gt as GradientType }))
                      }
                    >
                      {t(`gradientType_${gt}`)}
                    </Button>
                  ))}
                </div>
              </div>

              {/* Color Space & Hue Method */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("gradientSpaceLabel")}
                  </Label>
                  <Select
                    value={gradientConfig.colorSpace}
                    onValueChange={(val) =>
                      setGradientConfig((prev) => ({
                        ...prev,
                        colorSpace: val as GradientColorSpace,
                      }))
                    }
                  >
                    <SelectTrigger className="h-8 text-xs font-mono">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="oklch" className="text-xs font-mono">
                        in oklch
                      </SelectItem>
                      <SelectItem value="oklab" className="text-xs font-mono">
                        in oklab
                      </SelectItem>
                      <SelectItem value="srgb" className="text-xs font-mono">
                        in srgb
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {gradientConfig.colorSpace === "oklch" && (
                  <div className="space-y-1.5">
                    <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("gradientHueMethodLabel")}
                    </Label>
                    <Select
                      value={gradientConfig.hueMethod}
                      onValueChange={(val) =>
                        setGradientConfig((prev) => ({
                          ...prev,
                          hueMethod: val as OklchHueMethod,
                        }))
                      }
                    >
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(["shorter", "longer", "increasing", "decreasing"] as const).map((hm) => (
                          <SelectItem key={hm} value={hm} className="text-xs">
                            {t(`gradientHue_${hm}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              {/* Geometry Sliders */}
              <div className="space-y-4">
                {(gradientConfig.type === "linear" || gradientConfig.type === "conic") && (
                  <SliderRow
                    label={t("gradientAngleLabel")}
                    valueDisplay={`${gradientConfig.angle}°`}
                    value={gradientConfig.angle}
                    min={0}
                    max={360}
                    onChange={(angle) => setGradientConfig((prev) => ({ ...prev, angle }))}
                  />
                )}
                {gradientConfig.type === "radial" && (
                  <div className="space-y-1.5">
                    <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("gradientRadialShapeLabel")}
                    </Label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(["ellipse", "circle"] as const).map((shape) => (
                        <Button
                          key={shape}
                          type="button"
                          size="sm"
                          variant={gradientConfig.radialShape === shape ? "secondary" : "outline"}
                          className="h-8 text-xs"
                          onClick={() =>
                            setGradientConfig((prev) => ({ ...prev, radialShape: shape }))
                          }
                        >
                          {t(`gradientShape_${shape}`)}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
                {(gradientConfig.type === "radial" || gradientConfig.type === "conic") && (
                  <div className="grid grid-cols-2 gap-3">
                    <SliderRow
                      label={t("gradientCenterXLabel")}
                      valueDisplay={`${gradientConfig.centerX}%`}
                      value={gradientConfig.centerX}
                      min={0}
                      max={100}
                      onChange={(centerX) => setGradientConfig((prev) => ({ ...prev, centerX }))}
                    />
                    <SliderRow
                      label={t("gradientCenterYLabel")}
                      valueDisplay={`${gradientConfig.centerY}%`}
                      value={gradientConfig.centerY}
                      min={0}
                      max={100}
                      onChange={(centerY) => setGradientConfig((prev) => ({ ...prev, centerY }))}
                    />
                  </div>
                )}
                {gradientConfig.colorSpace !== "srgb" && (
                  <SliderRow
                    label={t("gradientFallbackStepsLabel")}
                    valueDisplay={`${gradientConfig.fallbackSubdivisions}x`}
                    value={gradientConfig.fallbackSubdivisions}
                    min={GRADIENT_LIMITS.minSubdivisions}
                    max={GRADIENT_LIMITS.maxSubdivisions}
                    onChange={(fallbackSubdivisions) =>
                      setGradientConfig((prev) => ({ ...prev, fallbackSubdivisions }))
                    }
                  />
                )}
              </div>

              {/* Multi-Stop Editor (2..6 stops) */}
              <div className="space-y-3 border-t border-[var(--md-sys-color-outline-variant)] pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("gradientStopsTitle").replace(
                      "{count}",
                      String(gradientConfig.stops.length),
                    )}
                  </h3>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 text-xs"
                    disabled={gradientConfig.stops.length >= GRADIENT_LIMITS.maxStops}
                    onClick={handleAddGradientStop}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {t("gradientAddStop")}
                  </Button>
                </div>

                <div className="space-y-2.5">
                  {gradientConfig.stops.map((stop, idx) => {
                    const draft = gradientStopDrafts[stop.id] ?? stop.color
                    const invalid = tryNormalizeHexColor(draft) === null
                    return (
                      <div
                        key={stop.id}
                        className="space-y-2 rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-2.5"
                      >
                        <div className="flex items-center gap-2">
                          <label
                            className="relative flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-[var(--md-sys-color-outline-variant)]"
                            style={{ backgroundColor: stop.color }}
                            aria-label={t("pickColorAria")}
                          >
                            <input
                              type="color"
                              value={stop.color}
                              onChange={(e) => handleUpdateStopColor(stop.id, e.target.value)}
                              aria-label={t("pickColorAria")}
                              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                            />
                          </label>
                          <Input
                            value={draft}
                            onChange={(e) => handleUpdateStopColor(stop.id, e.target.value)}
                            aria-label={t("gradientStopColorAria").replace(
                              "{index}",
                              String(idx + 1),
                            )}
                            spellCheck={false}
                            className="h-8 font-mono text-xs"
                            {...(idx === 0 ? { "data-primary-input": "" } : {})}
                          />
                          <span className="w-10 shrink-0 text-right font-mono text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {stop.position}%
                          </span>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 shrink-0"
                            disabled={gradientConfig.stops.length <= GRADIENT_LIMITS.minStops}
                            aria-label={t("gradientRemoveStopAria").replace(
                              "{index}",
                              String(idx + 1),
                            )}
                            onClick={() => handleRemoveGradientStop(stop.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                        <Slider
                          value={[stop.position]}
                          min={0}
                          max={100}
                          step={1}
                          aria-label={t("gradientStopPositionAria").replace(
                            "{index}",
                            String(idx + 1),
                          )}
                          onValueChange={(vals) => {
                            if (typeof vals[0] === "number") {
                              handleUpdateStopPosition(stop.id, vals[0])
                            }
                          }}
                        />
                        {invalid && (
                          <p role="alert" className="text-[11px] text-[var(--md-sys-color-error)]">
                            {t("invalidColorHint")}
                          </p>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            </section>
          </div>
        </TabsContent>

        {/* =================================================================
            TAB 4: PARAMETRIC DETERMINISTIC SVG BACKGROUND
        ================================================================= */}
        <TabsContent value="svg-bg" className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                {t("presetsLabel")}
              </span>
              {SVG_BG_PRESETS.map((preset) => (
                <Button
                  key={preset.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 rounded-full text-xs"
                  onClick={() => applySvgPreset(preset.config)}
                >
                  {t(`svgPreset_${preset.id}`)}
                </Button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs"
                onClick={() =>
                  openInTool(
                    "svg-optimizer",
                    svgFile,
                    t("sendSourceSvgFile"),
                    svgResult.filename,
                  )
                }
              >
                <Sparkles className="h-3.5 w-3.5" />
                {t("svgOptimizeBtn")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 gap-1.5 text-xs"
                onClick={() => applySvgPreset(DEFAULT_SVG_BG_CONFIG)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {t("resetDefaults")}
              </Button>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
            {/* Safe SVG Preview + Code Export */}
            <div className="flex flex-col gap-5">
              <section className={`${SURFACE_CARD} overflow-hidden`}>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3">
                  <span className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                    {t("livePreviewTitle")}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                    {t("svgStatsReadout")
                      .replace("{svgSize}", formatByteSize(svgResult.svgBytes))
                      .replace("{uriSize}", formatByteSize(svgResult.dataUriBytes))
                      .replace("{seed}", String(svgConfig.seed))}
                  </span>
                </div>

                {/* Safe isolated SVG preview via Object URL / Data URI <img> (zero dangerouslySetInnerHTML) */}
                <div
                  className="flex min-h-[300px] items-center justify-center p-4"
                  style={{
                    backgroundImage:
                      "linear-gradient(45deg, rgba(148,163,184,0.14) 25%, transparent 25%, transparent 75%, rgba(148,163,184,0.14) 75%), linear-gradient(45deg, rgba(148,163,184,0.14) 25%, transparent 25%, transparent 75%, rgba(148,163,184,0.14) 75%)",
                    backgroundSize: "16px 16px",
                    backgroundPosition: "0 0, 8px 8px",
                  }}
                >
                  <img
                    data-testid="svg-preview-image"
                    src={svgPreviewObjectUrl ?? svgResult.dataUri}
                    alt={t("svgPreviewAlt")}
                    className="max-h-[360px] w-full rounded-xl border border-[var(--md-sys-color-outline-variant)] object-contain"
                  />
                </div>
              </section>

              {/* SVG Export Code & Actions */}
              <section className={`${SURFACE_CARD} space-y-3 p-4`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={svgCodeTab === "svg" ? "secondary" : "ghost"}
                      className="h-8 text-xs"
                      onClick={() => setSvgCodeTab("svg")}
                    >
                      {t("svgExportCodeTab")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={svgCodeTab === "css" ? "secondary" : "ghost"}
                      className="h-8 text-xs"
                      onClick={() => setSvgCodeTab("css")}
                    >
                      {t("svgExportCssTab")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={svgCodeTab === "tailwind" ? "secondary" : "ghost"}
                      className="h-8 text-xs"
                      onClick={() => setSvgCodeTab("tailwind")}
                    >
                      {t("svgExportTailwindTab")}
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 text-xs"
                      onClick={() => handleCopy("svg-inline", svgResult.svgCode)}
                    >
                      {copiedId === "svg-inline" ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === "svg-inline" ? t("copied") : t("copyInlineSvg")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 text-xs"
                      onClick={() => handleCopy("svg-uri", svgResult.cssCode)}
                    >
                      {copiedId === "svg-uri" ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === "svg-uri" ? t("copied") : t("copyDataUri")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="default"
                      className="h-8 gap-1.5 text-xs"
                      onClick={handleDownloadSvg}
                    >
                      <Download className="h-3.5 w-3.5" />
                      {t("downloadSvg")}
                    </Button>
                    <SendToMenu
                      value={svgFile}
                      filename={svgResult.filename}
                      source={t("sendSourceSvgFile")}
                      compact
                    />
                    <SendToMenu
                      value={svgResult.cssCode}
                      source={t("sendSourceSvgCss")}
                      compact
                    />
                  </div>
                </div>

                <pre
                  data-testid="svg-code-output"
                  className="max-h-60 overflow-auto rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3 font-mono text-xs text-[var(--md-sys-color-on-surface)]"
                >
                  {svgCodeDisplay}
                </pre>
              </section>
            </div>

            {/* SVG Controls Column */}
            <section className={`${SURFACE_CARD} space-y-5 p-4`}>
              <h2 className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                {t("controlsTitle")}
              </h2>

              {/* Variant Selector */}
              <div className="space-y-2">
                <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  {t("svgVariantLabel")}
                </Label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(["mesh", "waves", "grid", "noise"] as const).map((v) => (
                    <Button
                      key={v}
                      type="button"
                      size="sm"
                      variant={svgConfig.variant === v ? "secondary" : "outline"}
                      className="h-8 text-xs"
                      onClick={() =>
                        setSvgConfig((prev) => ({ ...prev, variant: v as SvgBgVariant }))
                      }
                    >
                      {t(`svgVariant_${v}`)}
                    </Button>
                  ))}
                </div>
              </div>

              {/* Deterministic Seed (Primary Input for Tab 4) */}
              <div className="space-y-1.5">
                <Label
                  htmlFor="svg-seed-input"
                  className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]"
                >
                  {t("svgSeedLabel")}
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="svg-seed-input"
                    data-primary-input=""
                    value={svgSeedText}
                    onChange={(e) => handleSvgSeedInput(e.target.value)}
                    spellCheck={false}
                    className="h-9 font-mono text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-9 shrink-0 gap-1.5 text-xs"
                    onClick={handleNextDeterministicSeed}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    {t("svgNextSeedBtn")}
                  </Button>
                </div>
              </div>

              {/* Canvas Dimensions Presets */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--md-sys-color-on-surface-variant)]">
                    {t("svgDimensionsLabel")}
                  </span>
                  <span className="font-mono text-[var(--md-sys-color-on-surface)]">
                    {svgConfig.width} × {svgConfig.height}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      [800, 500, "svgSizePresetBanner"],
                      [1200, 630, "svgSizePresetOg"],
                      [1440, 900, "svgSizePresetHero"],
                      [256, 256, "svgSizePresetTile"],
                    ] as const
                  ).map(([w, h, labelKey]) => (
                    <Button
                      key={labelKey}
                      type="button"
                      size="sm"
                      variant={
                        svgConfig.width === w && svgConfig.height === h ? "secondary" : "outline"
                      }
                      className="h-7 text-xs"
                      onClick={() => setSvgConfig((prev) => ({ ...prev, width: w, height: h }))}
                    >
                      {t(labelKey)}
                    </Button>
                  ))}
                </div>
              </div>

              {/* Palette & Transparent BG */}
              <div className="space-y-3 border-t border-[var(--md-sys-color-outline-variant)] pt-4">
                <div className="flex items-center justify-between rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-3 py-2">
                  <Label
                    htmlFor="svg-transparent-bg"
                    className="cursor-pointer text-xs font-medium text-[var(--md-sys-color-on-surface)]"
                  >
                    {t("svgTransparentBgLabel")}
                  </Label>
                  <Switch
                    id="svg-transparent-bg"
                    checked={svgConfig.transparentBg}
                    onCheckedChange={(transparentBg) =>
                      setSvgConfig((prev) => ({ ...prev, transparentBg }))
                    }
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {!svgConfig.transparentBg && (
                    <ColorField
                      id="svg-bg-color"
                      label={t("svgBgColorLabel")}
                      rawValue={svgColorDrafts.bgColor}
                      validHex={svgConfig.bgColor}
                      onRawChange={(v) => setSvgColorDrafts((d) => ({ ...d, bgColor: v }))}
                      onValidHex={(hex) => setSvgConfig((p) => ({ ...p, bgColor: hex }))}
                      pickColorAria={t("pickColorAria")}
                      invalidHint={t("invalidColorHint")}
                    />
                  )}
                  <ColorField
                    id="svg-color-1"
                    label={t("svgColor1Label")}
                    rawValue={svgColorDrafts.color1}
                    validHex={svgConfig.color1}
                    onRawChange={(v) => setSvgColorDrafts((d) => ({ ...d, color1: v }))}
                    onValidHex={(hex) => setSvgConfig((p) => ({ ...p, color1: hex }))}
                    pickColorAria={t("pickColorAria")}
                    invalidHint={t("invalidColorHint")}
                  />
                  {svgConfig.variant !== "noise" && (
                    <ColorField
                      id="svg-color-2"
                      label={t("svgColor2Label")}
                      rawValue={svgColorDrafts.color2}
                      validHex={svgConfig.color2}
                      onRawChange={(v) => setSvgColorDrafts((d) => ({ ...d, color2: v }))}
                      onValidHex={(hex) => setSvgConfig((p) => ({ ...p, color2: hex }))}
                      pickColorAria={t("pickColorAria")}
                      invalidHint={t("invalidColorHint")}
                    />
                  )}
                  {(svgConfig.variant === "mesh" || svgConfig.variant === "waves") && (
                    <ColorField
                      id="svg-color-3"
                      label={t("svgColor3Label")}
                      rawValue={svgColorDrafts.color3}
                      validHex={svgConfig.color3}
                      onRawChange={(v) => setSvgColorDrafts((d) => ({ ...d, color3: v }))}
                      onValidHex={(hex) => setSvgConfig((p) => ({ ...p, color3: hex }))}
                      pickColorAria={t("pickColorAria")}
                      invalidHint={t("invalidColorHint")}
                    />
                  )}
                </div>
              </div>

              {/* Variant-Specific Parametric Sliders */}
              <div className="space-y-4 border-t border-[var(--md-sys-color-outline-variant)] pt-4">
                {svgConfig.variant === "mesh" && (
                  <>
                    <SliderRow
                      label={t("svgBlobCountLabel")}
                      valueDisplay={String(svgConfig.blobCount)}
                      value={svgConfig.blobCount}
                      min={SVG_BG_LIMITS.minBlobs}
                      max={SVG_BG_LIMITS.maxBlobs}
                      onChange={(blobCount) => setSvgConfig((p) => ({ ...p, blobCount }))}
                    />
                    <SliderRow
                      label={t("svgBlobBlurLabel")}
                      valueDisplay={`${svgConfig.blobBlur}px`}
                      value={svgConfig.blobBlur}
                      min={SVG_BG_LIMITS.minBlobBlur}
                      max={SVG_BG_LIMITS.maxBlobBlur}
                      onChange={(blobBlur) => setSvgConfig((p) => ({ ...p, blobBlur }))}
                    />
                    <SliderRow
                      label={t("svgBlobScaleLabel")}
                      valueDisplay={`${svgConfig.blobScale.toFixed(2)}x`}
                      value={svgConfig.blobScale}
                      min={SVG_BG_LIMITS.minBlobScale}
                      max={SVG_BG_LIMITS.maxBlobScale}
                      step={0.05}
                      onChange={(blobScale) => setSvgConfig((p) => ({ ...p, blobScale }))}
                    />
                    <div className="flex items-center justify-between rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-3 py-2">
                      <Label
                        htmlFor="svg-mesh-grain"
                        className="cursor-pointer text-xs font-medium text-[var(--md-sys-color-on-surface)]"
                      >
                        {t("svgMeshGrainLabel")}
                      </Label>
                      <Switch
                        id="svg-mesh-grain"
                        checked={svgConfig.meshGrain}
                        onCheckedChange={(meshGrain) => setSvgConfig((p) => ({ ...p, meshGrain }))}
                      />
                    </div>
                  </>
                )}

                {svgConfig.variant === "waves" && (
                  <>
                    <SliderRow
                      label={t("svgWaveLayersLabel")}
                      valueDisplay={String(svgConfig.waveLayers)}
                      value={svgConfig.waveLayers}
                      min={SVG_BG_LIMITS.minWaveLayers}
                      max={SVG_BG_LIMITS.maxWaveLayers}
                      onChange={(waveLayers) => setSvgConfig((p) => ({ ...p, waveLayers }))}
                    />
                    <SliderRow
                      label={t("svgWaveAmplitudeLabel")}
                      valueDisplay={`${svgConfig.waveAmplitude}px`}
                      value={svgConfig.waveAmplitude}
                      min={SVG_BG_LIMITS.minWaveAmp}
                      max={SVG_BG_LIMITS.maxWaveAmp}
                      onChange={(waveAmplitude) => setSvgConfig((p) => ({ ...p, waveAmplitude }))}
                    />
                    <SliderRow
                      label={t("svgWaveFrequencyLabel")}
                      valueDisplay={String(svgConfig.waveFrequency)}
                      value={svgConfig.waveFrequency}
                      min={SVG_BG_LIMITS.minWaveFreq}
                      max={SVG_BG_LIMITS.maxWaveFreq}
                      onChange={(waveFrequency) => setSvgConfig((p) => ({ ...p, waveFrequency }))}
                    />
                    <SliderRow
                      label={t("svgWaveOpacityLabel")}
                      valueDisplay={`${Math.round(svgConfig.waveOpacity * 100)}%`}
                      value={svgConfig.waveOpacity}
                      min={0.2}
                      max={1}
                      step={0.05}
                      onChange={(waveOpacity) => setSvgConfig((p) => ({ ...p, waveOpacity }))}
                    />
                  </>
                )}

                {svgConfig.variant === "grid" && (
                  <>
                    <div className="space-y-1.5">
                      <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("svgGridStyleLabel")}
                      </Label>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(["lines", "dots", "isometric", "cross"] as const).map((gs) => (
                          <Button
                            key={gs}
                            type="button"
                            size="sm"
                            variant={svgConfig.gridStyle === gs ? "secondary" : "outline"}
                            className="h-8 text-xs"
                            onClick={() =>
                              setSvgConfig((p) => ({ ...p, gridStyle: gs as SvgGridStyle }))
                            }
                          >
                            {t(`svgGridStyle_${gs}`)}
                          </Button>
                        ))}
                      </div>
                    </div>
                    <SliderRow
                      label={t("svgGridSizeLabel")}
                      valueDisplay={`${svgConfig.gridSize}px`}
                      value={svgConfig.gridSize}
                      min={SVG_BG_LIMITS.minGridSize}
                      max={SVG_BG_LIMITS.maxGridSize}
                      onChange={(gridSize) => setSvgConfig((p) => ({ ...p, gridSize }))}
                    />
                    <SliderRow
                      label={t("svgGridStrokeLabel")}
                      valueDisplay={`${svgConfig.gridStrokeWidth}px`}
                      value={svgConfig.gridStrokeWidth}
                      min={SVG_BG_LIMITS.minStrokeWidth}
                      max={SVG_BG_LIMITS.maxStrokeWidth}
                      step={0.5}
                      onChange={(gridStrokeWidth) =>
                        setSvgConfig((p) => ({ ...p, gridStrokeWidth }))
                      }
                    />
                    <SliderRow
                      label={t("svgGridOpacityLabel")}
                      valueDisplay={`${Math.round(svgConfig.gridOpacity * 100)}%`}
                      value={svgConfig.gridOpacity}
                      min={0.08}
                      max={1}
                      step={0.02}
                      onChange={(gridOpacity) => setSvgConfig((p) => ({ ...p, gridOpacity }))}
                    />
                    <div className="flex items-center justify-between rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-3 py-2">
                      <Label
                        htmlFor="svg-grid-fade"
                        className="cursor-pointer text-xs font-medium text-[var(--md-sys-color-on-surface)]"
                      >
                        {t("svgGridFadeEdgesLabel")}
                      </Label>
                      <Switch
                        id="svg-grid-fade"
                        checked={svgConfig.gridFadeEdges}
                        onCheckedChange={(gridFadeEdges) =>
                          setSvgConfig((p) => ({ ...p, gridFadeEdges }))
                        }
                      />
                    </div>
                  </>
                )}

                {svgConfig.variant === "noise" && (
                  <>
                    <SliderRow
                      label={t("svgNoiseFreqLabel")}
                      valueDisplay={svgConfig.noiseFrequency.toFixed(2)}
                      value={svgConfig.noiseFrequency}
                      min={SVG_BG_LIMITS.minNoiseFreq}
                      max={SVG_BG_LIMITS.maxNoiseFreq}
                      step={0.02}
                      onChange={(noiseFrequency) =>
                        setSvgConfig((p) => ({ ...p, noiseFrequency }))
                      }
                    />
                    <SliderRow
                      label={t("svgNoiseOctavesLabel")}
                      valueDisplay={String(svgConfig.noiseOctaves)}
                      value={svgConfig.noiseOctaves}
                      min={SVG_BG_LIMITS.minNoiseOctaves}
                      max={SVG_BG_LIMITS.maxNoiseOctaves}
                      onChange={(noiseOctaves) => setSvgConfig((p) => ({ ...p, noiseOctaves }))}
                    />
                    <SliderRow
                      label={t("svgNoiseOpacityLabel")}
                      valueDisplay={`${Math.round(svgConfig.noiseOpacity * 100)}%`}
                      value={svgConfig.noiseOpacity}
                      min={0.05}
                      max={0.95}
                      step={0.02}
                      onChange={(noiseOpacity) => setSvgConfig((p) => ({ ...p, noiseOpacity }))}
                    />
                    <div className="flex items-center justify-between rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-3 py-2">
                      <Label
                        htmlFor="svg-noise-mono"
                        className="cursor-pointer text-xs font-medium text-[var(--md-sys-color-on-surface)]"
                      >
                        {t("svgNoiseMonoLabel")}
                      </Label>
                      <Switch
                        id="svg-noise-mono"
                        checked={svgConfig.noiseMonochrome}
                        onCheckedChange={(noiseMonochrome) =>
                          setSvgConfig((p) => ({ ...p, noiseMonochrome }))
                        }
                      />
                    </div>
                  </>
                )}
              </div>
            </section>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
