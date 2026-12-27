"use client"

import type React from "react"
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  ImagePlus,
  LayoutGrid,
  Loader2,
  Monitor,
  Palette,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  WandSparkles,
} from "lucide-react"

import { FileDropZone } from "@/components/tools/file-drop-zone"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useObjectUrl } from "@/hooks/use-object-url"
import { preferImage, usePasteFiles } from "@/hooks/use-paste-files"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { canCopyImages } from "@/lib/clipboard"
import {
  copyExportedBlobToClipboard,
  createDemoScreenshotFile,
  decodeImageFile,
  exportBeautifiedImage,
  exportOgCardImage,
  normalizeScreenshotBeautifierError,
  sampleDominantColorsFromImage,
  type DecodedImageHandle,
  type ExportedImageResult,
} from "@/lib/screenshot-beautifier-client"
import {
  BACKGROUND_PRESETS,
  computeBeautifyLayout,
  computeOgCardLayout,
  DEFAULT_BEAUTIFY_OPTIONS,
  DEFAULT_EXPORT_OPTIONS,
  DEFAULT_OG_CARD_OPTIONS,
  formatBackgroundCssPreview,
  normalizeHexColor,
  OG_CARD_PRESETS,
  renderBeautifyOnContext,
  renderOgCardOnContext,
  SCREENSHOT_BEAUTIFIER_LIMITS,
  ScreenshotBeautifierError,
  unwrapIncomingScreenshotTransfer,
  validateImageFile,
  type BackgroundKind,
  type BackgroundSettings,
  type BeautifyAspectPreset,
  type BeautifyOptions,
  type DemoVariant,
  type DominantColorResult,
  type ExportFormat,
  type ExportOptions,
  type ExportScale,
  type OgCardLayout,
  type OgCardOptions,
  type OgCardPresetId,
  type OgTextTheme,
  type ScreenshotBeautifierErrorCode,
  type ShadowPreset,
  type ToolMode,
  type WatermarkPosition,
  type WindowFrameStyle,
} from "@/lib/screenshot-beautifier-tools"
import { zhScreenshotBeautifier } from "@/lib/translations/zh-namespaces/screenshotBeautifier"

const IMAGE_ACCEPT =
  "image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif"

const CHECKERBOARD_STYLE: React.CSSProperties = {
  backgroundColor: "var(--md-sys-color-surface-container-low)",
  backgroundImage:
    "conic-gradient(var(--md-sys-color-surface-container-high) 25%, transparent 0 50%, var(--md-sys-color-surface-container-high) 0 75%, transparent 0)",
  backgroundSize: "14px 14px",
}

const PRESET_LABEL_KEYS: Record<string, string> = {
  matcha: "preset_matcha",
  sunset: "preset_sunset",
  aurora: "preset_aurora",
  ocean: "preset_ocean",
  obsidian: "preset_obsidian",
  paper: "preset_paper",
  lavender: "preset_lavender",
  ember: "preset_ember",
  "mint-glass": "preset_mintGlass",
  "midnight-indigo": "preset_midnightIndigo",
  "studio-slate": "preset_studioSlate",
  transparent: "preset_transparent",
}

const FRAME_OPTIONS: readonly { value: WindowFrameStyle; key: string }[] = [
  { value: "macos-dark", key: "frame_macosDark" },
  { value: "macos-light", key: "frame_macosLight" },
  { value: "browser-dark", key: "frame_browserDark" },
  { value: "browser-light", key: "frame_browserLight" },
  { value: "glass", key: "frame_glass" },
  { value: "solid-frame", key: "frame_solidFrame" },
  { value: "none", key: "frame_none" },
]

const SHADOW_OPTIONS: readonly { value: ShadowPreset; key: string }[] = [
  { value: "none", key: "shadow_none" },
  { value: "soft", key: "shadow_soft" },
  { value: "standard", key: "shadow_standard" },
  { value: "dramatic", key: "shadow_dramatic" },
]

const ASPECT_OPTIONS: readonly { value: BeautifyAspectPreset; key: string }[] = [
  { value: "auto", key: "aspect_auto" },
  { value: "16:9", key: "aspect_16_9" },
  { value: "4:3", key: "aspect_4_3" },
  { value: "1:1", key: "aspect_1_1" },
  { value: "3:4", key: "aspect_3_4" },
  { value: "9:16", key: "aspect_9_16" },
  { value: "og", key: "aspect_og" },
]

const OG_PRESET_KEYS: Record<OgCardPresetId, string> = {
  "og-1200x630": "ogPreset_og1200x630",
  "x-1200x675": "ogPreset_x1200x675",
  "xhs-1080x1440": "ogPreset_xhs1080x1440",
  "square-1080x1080": "ogPreset_square1080x1080",
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function resolveFeatureMode(feature: string | undefined): ToolMode | null {
  const value = feature?.trim().toLowerCase()
  if (!value) return null
  if (value === "og-card" || value === "og" || value === "card" || value === "open-graph" || value === "social") {
    return "og-card"
  }
  if (value === "beautify" || value === "frame" || value === "screenshot") {
    return "beautify"
  }
  return null
}

function formatTemplate(template: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce(
    (acc, [key, val]) => acc.replaceAll(`{${key}}`, String(val)),
    template,
  )
}

function BackgroundControlsSection({
  background,
  onChange,
  t,
  idPrefix,
  dominantColors,
  onApplyDominant,
}: {
  background: BackgroundSettings
  onChange: (next: BackgroundSettings) => void
  t: (key: string) => string
  idPrefix: string
  dominantColors?: DominantColorResult | null
  onApplyDominant?: () => void
}) {
  return (
    <div className="space-y-4">
      {dominantColors && onApplyDominant && (
        <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-md-on-surface">
              <Palette className="h-3.5 w-3.5 text-md-primary" aria-hidden="true" />
              {t("dominantTitle")}
            </span>
            <Button type="button" size="sm" variant="secondary" onClick={onApplyDominant}>
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {t("dominantApplyBtn")}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {dominantColors.palette.map((hex) => (
              <button
                key={hex}
                type="button"
                title={hex}
                aria-label={`${t("solidColorLabel")} ${hex}`}
                onClick={() =>
                  onChange({
                    ...background,
                    kind: "solid",
                    solidColor: hex,
                  })
                }
                className="h-7 w-7 rounded-full border border-md-outline-variant shadow-sm transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-md-primary"
                style={{ backgroundColor: hex }}
              />
            ))}
            <span className="text-xs text-md-on-surface-variant">{t("dominantPaletteHint")}</span>
          </div>
        </div>
      )}

      <SegmentedControl
        value={background.kind}
        onValueChange={(val) => {
          const kind = val as BackgroundKind
          if (kind === "transparent") {
            onChange({ ...background, kind: "transparent", presetId: "transparent" })
          } else if (kind === "preset" && background.presetId === "transparent") {
            onChange({ ...background, kind: "preset", presetId: "matcha" })
          } else {
            onChange({ ...background, kind })
          }
        }}
        className="w-full"
      >
        <SegmentedControlItem value="preset" className="flex-1 text-xs">
          {t("bgKindPreset")}
        </SegmentedControlItem>
        <SegmentedControlItem value="custom-gradient" className="flex-1 text-xs">
          {t("bgKindCustom")}
        </SegmentedControlItem>
        <SegmentedControlItem value="solid" className="flex-1 text-xs">
          {t("bgKindSolid")}
        </SegmentedControlItem>
        <SegmentedControlItem value="transparent" className="flex-1 text-xs">
          {t("bgKindTransparent")}
        </SegmentedControlItem>
      </SegmentedControl>

      {background.kind === "preset" && (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {BACKGROUND_PRESETS.map((preset) => {
            const active = background.presetId === preset.id
            const label = t(PRESET_LABEL_KEYS[preset.id] ?? preset.id)
            const swatchStyle: React.CSSProperties =
              preset.kind === "transparent"
                ? CHECKERBOARD_STYLE
                : {
                    background:
                      preset.colors.length > 1
                        ? `linear-gradient(${preset.angle}deg, ${preset.colors.join(", ")})`
                        : preset.colors[0],
                  }
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  onChange({
                    ...background,
                    kind: preset.kind === "transparent" ? "transparent" : "preset",
                    presetId: preset.id,
                    ...(preset.colors.length >= 2
                      ? {
                          color1: preset.colors[0],
                          color2: preset.colors[1],
                          color3: preset.colors[2] ?? preset.colors[1],
                          useThreeStops: preset.colors.length >= 3,
                          angle: preset.angle,
                        }
                      : {}),
                  })
                }
                className={`group flex flex-col items-center gap-1 rounded-xl border p-1.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-md-primary ${
                  active
                    ? "border-md-primary bg-md-primary-container/40"
                    : "border-md-outline-variant bg-md-surface hover:border-md-outline"
                }`}
              >
                <span
                  className="block h-8 w-full rounded-lg border border-md-outline-variant/60"
                  style={swatchStyle}
                />
                <span className="truncate w-full text-[11px] font-medium text-md-on-surface">
                  {label}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {background.kind === "custom-gradient" && (
        <div className="space-y-3 rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor={`${idPrefix}-c1`} className="text-xs">
                {t("gradientColor1")}
              </Label>
              <div className="flex items-center gap-2">
                <input
                  id={`${idPrefix}-c1`}
                  type="color"
                  value={normalizeHexColor(background.color1, "#d4f0c2")}
                  onChange={(e) => onChange({ ...background, color1: e.target.value })}
                  className="h-8 w-9 cursor-pointer rounded-md border border-md-outline-variant bg-transparent p-0.5"
                />
                <span className="font-mono text-xs text-md-on-surface-variant">
                  {background.color1}
                </span>
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${idPrefix}-c2`} className="text-xs">
                {t("gradientColor2")}
              </Label>
              <div className="flex items-center gap-2">
                <input
                  id={`${idPrefix}-c2`}
                  type="color"
                  value={normalizeHexColor(background.color2, "#67b26f")}
                  onChange={(e) => onChange({ ...background, color2: e.target.value })}
                  className="h-8 w-9 cursor-pointer rounded-md border border-md-outline-variant bg-transparent p-0.5"
                />
                <span className="font-mono text-xs text-md-on-surface-variant">
                  {background.color2}
                </span>
              </div>
            </div>
            {background.useThreeStops && (
              <div className="space-y-1">
                <Label htmlFor={`${idPrefix}-c3`} className="text-xs">
                  {t("gradientColor3")}
                </Label>
                <div className="flex items-center gap-2">
                  <input
                    id={`${idPrefix}-c3`}
                    type="color"
                    value={normalizeHexColor(background.color3, "#2f6b4f")}
                    onChange={(e) => onChange({ ...background, color3: e.target.value })}
                    className="h-8 w-9 cursor-pointer rounded-md border border-md-outline-variant bg-transparent p-0.5"
                  />
                  <span className="font-mono text-xs text-md-on-surface-variant">
                    {background.color3}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <Label htmlFor={`${idPrefix}-three-stops`} className="text-xs">
              {t("useThreeStops")}
            </Label>
            <Switch
              id={`${idPrefix}-three-stops`}
              checked={background.useThreeStops}
              onCheckedChange={(checked) => onChange({ ...background, useThreeStops: checked })}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <Label htmlFor={`${idPrefix}-angle`}>{t("gradientAngle")}</Label>
              <span className="font-mono text-md-on-surface-variant">{background.angle} deg</span>
            </div>
            <Slider
              id={`${idPrefix}-angle`}
              min={0}
              max={360}
              step={5}
              value={[background.angle]}
              onValueChange={([angle]) => onChange({ ...background, angle })}
            />
          </div>
        </div>
      )}

      {background.kind === "solid" && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
          <Label htmlFor={`${idPrefix}-solid`} className="text-xs font-medium">
            {t("solidColorLabel")}
          </Label>
          <div className="flex items-center gap-2">
            <input
              id={`${idPrefix}-solid`}
              type="color"
              value={normalizeHexColor(background.solidColor, "#f3f6f1")}
              onChange={(e) => onChange({ ...background, solidColor: e.target.value })}
              className="h-8 w-10 cursor-pointer rounded-md border border-md-outline-variant bg-transparent p-0.5"
            />
            <span className="font-mono text-xs text-md-on-surface-variant">
              {background.solidColor}
            </span>
          </div>
        </div>
      )}

      {background.kind !== "transparent" && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <Label htmlFor={`${idPrefix}-noise`}>{t("noiseIntensity")}</Label>
            <span className="font-mono text-md-on-surface-variant">
              {background.noiseIntensity}%
            </span>
          </div>
          <Slider
            id={`${idPrefix}-noise`}
            min={0}
            max={100}
            step={2}
            value={[background.noiseIntensity]}
            onValueChange={([noiseIntensity]) => onChange({ ...background, noiseIntensity })}
          />
        </div>
      )}
    </div>
  )
}

export default function ScreenshotBeautifierPage() {
  const t = useTranslations("screenshotBeautifier", zhScreenshotBeautifier)
  const runtimeParams = useToolRuntimeParams()
  const { toast } = useToast()
  const idPrefix = useId()

  const [activeMode, setActiveMode] = useState<ToolMode>("beautify")
  const [beautifyOptions, setBeautifyOptions] = useState<BeautifyOptions>(DEFAULT_BEAUTIFY_OPTIONS)
  const [ogOptions, setOgOptions] = useState<OgCardOptions>(DEFAULT_OG_CARD_OPTIONS)
  const [exportOptions, setExportOptions] = useState<ExportOptions>(DEFAULT_EXPORT_OPTIONS)

  // Screenshot source & decoded handle
  const [screenshotFile, setScreenshotFile] = useState<File | null>(null)
  const [decodedScreenshot, setDecodedScreenshot] = useState<DecodedImageHandle | null>(null)
  const [dominantColors, setDominantColors] = useState<DominantColorResult | null>(null)

  // Optional OG logo / avatar source & decoded handle
  const [logoFile, setLogoFile] = useState<File | null>(null)
  const [decodedLogo, setDecodedLogo] = useState<DecodedImageHandle | null>(null)
  const logoPreviewUrl = useObjectUrl(logoFile)
  const logoInputRef = useRef<HTMLInputElement | null>(null)

  // Exported artifacts (cleared on any setting/source change to avoid stale downloads)
  const [beautifyExport, setBeautifyExport] = useState<ExportedImageResult | null>(null)
  const [ogExport, setOgExport] = useState<ExportedImageResult | null>(null)

  const [isBusy, setIsBusy] = useState(false)
  const [copiedRecently, setCopiedRecently] = useState(false)
  const [errorState, setErrorState] = useState<{
    code: ScreenshotBeautifierErrorCode
    detail: string
  } | null>(null)

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const downloadAnchorRef = useRef<HTMLAnchorElement | null>(null)
  const pendingDownloadRef = useRef(false)
  const copyTimerRef = useRef<number | null>(null)

  // Monotonic sequence counters to guard async image loads, demos, and exports
  const sourceLoadSeqRef = useRef(0)
  const exportSeqRef = useRef(0)
  const activeModeRef = useRef<ToolMode>(activeMode)
  useEffect(() => {
    activeModeRef.current = activeMode
  }, [activeMode])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = null
      }
    }
  }, [])

  // Sync deep-linked ?feature= query param (both standalone page & multi-tab workbench)
  useEffect(() => {
    const mapped = resolveFeatureMode(runtimeParams?.feature)
    if (mapped) {
      setActiveMode(mapped)
    }
  }, [runtimeParams?.feature])

  // Decode screenshot file & sample dominant colors inside StrictMode-safe effect
  useEffect(() => {
    if (!screenshotFile) {
      setDecodedScreenshot(null)
      setDominantColors(null)
      return
    }

    let cancelled = false
    let activeHandle: DecodedImageHandle | null = null
    const seq = ++sourceLoadSeqRef.current
    setErrorState(null)

    void decodeImageFile(screenshotFile, SCREENSHOT_BEAUTIFIER_LIMITS.maxFileBytes)
      .then((handle) => {
        if (cancelled || sourceLoadSeqRef.current !== seq) {
          handle.dispose()
          return
        }
        activeHandle = handle
        setDecodedScreenshot(handle)
        const colors = sampleDominantColorsFromImage(handle)
        setDominantColors(colors)
      })
      .catch((cause) => {
        if (cancelled || sourceLoadSeqRef.current !== seq) return
        const err = normalizeScreenshotBeautifierError(cause, "imageDecodeFailed")
        setDecodedScreenshot(null)
        setDominantColors(null)
        setScreenshotFile(null)
        setErrorState({ code: err.code, detail: err.detail })
      })

    return () => {
      cancelled = true
      activeHandle?.dispose()
    }
  }, [screenshotFile])

  // Decode OG logo file inside StrictMode-safe effect
  useEffect(() => {
    if (!logoFile) {
      setDecodedLogo(null)
      return
    }

    let cancelled = false
    let activeHandle: DecodedImageHandle | null = null

    void decodeImageFile(logoFile, SCREENSHOT_BEAUTIFIER_LIMITS.maxLogoBytes)
      .then((handle) => {
        if (cancelled) {
          handle.dispose()
          return
        }
        activeHandle = handle
        setDecodedLogo(handle)
      })
      .catch((cause) => {
        if (cancelled) return
        const err = normalizeScreenshotBeautifierError(cause, "imageDecodeFailed")
        setDecodedLogo(null)
        setLogoFile(null)
        setErrorState({ code: err.code, detail: err.detail })
      })

    return () => {
      cancelled = true
      activeHandle?.dispose()
    }
  }, [logoFile])

  const invalidateExports = useCallback((clearBeautify: boolean, clearOg: boolean) => {
    exportSeqRef.current += 1
    pendingDownloadRef.current = false
    setIsBusy(false)
    if (clearBeautify) setBeautifyExport(null)
    if (clearOg) setOgExport(null)
  }, [])

  const updateBeautifyOptions = useCallback(
    (updater: BeautifyOptions | ((prev: BeautifyOptions) => BeautifyOptions)) => {
      invalidateExports(true, false)
      setBeautifyOptions(updater)
    },
    [invalidateExports],
  )

  const updateOgOptions = useCallback(
    (updater: OgCardOptions | ((prev: OgCardOptions) => OgCardOptions)) => {
      invalidateExports(false, true)
      setOgOptions(updater)
    },
    [invalidateExports],
  )

  const updateExportOptions = useCallback(
    (updater: ExportOptions | ((prev: ExportOptions) => ExportOptions)) => {
      invalidateExports(true, true)
      setExportOptions(updater)
    },
    [invalidateExports],
  )

  const acceptScreenshotFile = useCallback(
    (file: File, sourceKind: "upload" | "paste" | "incoming") => {
      try {
        validateImageFile(file, SCREENSHOT_BEAUTIFIER_LIMITS.maxFileBytes)
        invalidateExports(true, true)
        setErrorState(null)
        setScreenshotFile(file)
        if (sourceKind === "paste") {
          toast({ description: t("pastedToast") })
        } else if (sourceKind === "incoming") {
          toast({ description: t("incomingLoadedToast") })
        }
      } catch (cause) {
        const err = normalizeScreenshotBeautifierError(cause, "unsupportedFormat")
        setErrorState({ code: err.code, detail: err.detail })
      }
    },
    [invalidateExports, t, toast],
  )

  // Receive cross-tool transfers (File, Blob, or data:image/* Data URL) with strict unwrapping
  useIncomingInput((transfer) => {
    void Promise.resolve()
      .then(() => unwrapIncomingScreenshotTransfer(transfer.value, SCREENSHOT_BEAUTIFIER_LIMITS.maxFileBytes))
      .then((file) => {
        setActiveMode("beautify")
        acceptScreenshotFile(file, "incoming")
      })
      .catch((cause) => {
        const err = normalizeScreenshotBeautifierError(cause, "invalidDataUrl")
        setErrorState({ code: err.code, detail: err.detail })
      })
  })

  // Global Ctrl+V clipboard image paste
  usePasteFiles((files) => {
    if (!files.length) return
    const image = preferImage(files)
    if (!image) return
    if (activeModeRef.current === "og-card" && ogOptions.layout !== "split") {
      setActiveMode("beautify")
    }
    acceptScreenshotFile(image, "paste")
  })

  const handleClearScreenshot = useCallback(() => {
    sourceLoadSeqRef.current += 1
    invalidateExports(true, true)
    setErrorState(null)
    setScreenshotFile(null)
  }, [invalidateExports])

  const handleLoadDemoScreenshot = useCallback(
    async (variant: DemoVariant) => {
      const seq = ++sourceLoadSeqRef.current
      invalidateExports(true, true)
      setErrorState(null)
      setIsBusy(true)
      try {
        const demoFile = await createDemoScreenshotFile(variant)
        if (sourceLoadSeqRef.current !== seq) return
        setScreenshotFile(demoFile)
        updateBeautifyOptions((prev) => ({
          ...prev,
          windowTitle: variant === "dashboard" ? "metrics-studio.app" : "screenshot-beautifier.ts",
          browserUrl:
            variant === "dashboard"
              ? "https://metrics.local/overview"
              : "https://tools.local/screenshot-beautifier",
        }))
      } catch (cause) {
        if (sourceLoadSeqRef.current !== seq) return
        const err = normalizeScreenshotBeautifierError(cause, "canvasUnavailable")
        setErrorState({ code: err.code, detail: err.detail })
      } finally {
        if (sourceLoadSeqRef.current === seq) {
          setIsBusy(false)
        }
      }
    },
    [invalidateExports, updateBeautifyOptions],
  )

  const handleApplyDominantGradient = useCallback(() => {
    if (!dominantColors) return
    updateBeautifyOptions((prev) => ({
      ...prev,
      background: {
        ...prev.background,
        kind: "custom-gradient",
        color1: dominantColors.derivedGradient.color1,
        color2: dominantColors.derivedGradient.color2,
        color3: dominantColors.derivedGradient.color3,
        useThreeStops: dominantColors.derivedGradient.useThreeStops,
        angle: dominantColors.derivedGradient.angle,
      },
    }))
    toast({ description: t("dominantAppliedToast") })
  }, [dominantColors, t, toast, updateBeautifyOptions])

  const handleLogoFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    try {
      validateImageFile(file, SCREENSHOT_BEAUTIFIER_LIMITS.maxLogoBytes)
      invalidateExports(false, true)
      setErrorState(null)
      setLogoFile(file)
    } catch (cause) {
      const err = normalizeScreenshotBeautifierError(cause, "unsupportedFormat")
      setErrorState({ code: err.code, detail: err.detail })
    }
  }

  // Compute live output dimensions & budget check
  const outputEstimate = useMemo(() => {
    try {
      if (activeMode === "beautify") {
        if (!decodedScreenshot) {
          return { width: 0, height: 0, overBudget: false }
        }
        const plan = computeBeautifyLayout(
          decodedScreenshot.width,
          decodedScreenshot.height,
          beautifyOptions,
          exportOptions.scale,
        )
        return { width: plan.outputWidth, height: plan.outputHeight, overBudget: false }
      }
      const plan = computeOgCardLayout(ogOptions, exportOptions.scale)
      return { width: plan.outputWidth, height: plan.outputHeight, overBudget: false }
    } catch (cause) {
      if (cause instanceof ScreenshotBeautifierError && cause.code === "outputDimensionsExceeded") {
        return { width: 0, height: 0, overBudget: true }
      }
      return { width: 0, height: 0, overBudget: false }
    }
  }, [activeMode, beautifyOptions, decodedScreenshot, exportOptions.scale, ogOptions])

  // Render live Canvas 2D preview whenever state updates
  useEffect(() => {
    const canvas = previewCanvasRef.current
    if (!canvas) return
    let ctx: CanvasRenderingContext2D | null = null
    try {
      ctx = canvas.getContext("2d")
    } catch {
      ctx = null
    }
    if (!ctx) return

    if (activeMode === "beautify") {
      if (!decodedScreenshot) {
        canvas.width = 1
        canvas.height = 1
        return
      }
      try {
        const plan = computeBeautifyLayout(
          decodedScreenshot.width,
          decodedScreenshot.height,
          beautifyOptions,
          1,
        )
        const maxPreviewEdge = 1400
        const previewScale = Math.min(1, maxPreviewEdge / Math.max(plan.canvasWidth, plan.canvasHeight))
        const targetW = Math.max(1, Math.round(plan.canvasWidth * previewScale))
        const targetH = Math.max(1, Math.round(plan.canvasHeight * previewScale))
        canvas.width = targetW
        canvas.height = targetH
        ctx.save()
        ctx.scale(previewScale, previewScale)
        renderBeautifyOnContext(
          ctx,
          decodedScreenshot.source,
          decodedScreenshot.width,
          decodedScreenshot.height,
          beautifyOptions,
          1,
          exportOptions.format === "jpeg" ? exportOptions.jpegFallbackColor : undefined,
        )
        ctx.restore()
      } catch {
        // Handled by budget warning banner
      }
      return
    }

    // Mode 2: Social Share Card preview
    const plan = computeOgCardLayout(ogOptions, 1)
    const maxPreviewEdge = 1400
    const previewScale = Math.min(1, maxPreviewEdge / Math.max(plan.canvasWidth, plan.canvasHeight))
    const targetW = Math.max(1, Math.round(plan.canvasWidth * previewScale))
    const targetH = Math.max(1, Math.round(plan.canvasHeight * previewScale))
    canvas.width = targetW
    canvas.height = targetH
    ctx.save()
    ctx.scale(previewScale, previewScale)
    renderOgCardOnContext(
      ctx,
      ogOptions,
      {
        logo: decodedLogo,
        previewImage: decodedScreenshot,
      },
      1,
      exportOptions.format === "jpeg" ? exportOptions.jpegFallbackColor : undefined,
    )
    ctx.restore()
  }, [
    activeMode,
    beautifyOptions,
    decodedLogo,
    decodedScreenshot,
    exportOptions.format,
    exportOptions.jpegFallbackColor,
    ogOptions,
  ])

  const activeExport = activeMode === "beautify" ? beautifyExport : ogExport
  const activeExportUrl = useObjectUrl(activeExport?.file ?? null)

  // Trigger deferred download strictly using the useEffect-managed Object URL
  useEffect(() => {
    if (!pendingDownloadRef.current || !activeExportUrl || !activeExport) return
    pendingDownloadRef.current = false
    downloadAnchorRef.current?.click()
    toast({
      description: formatTemplate(t("downloadSuccessToast"), {
        filename: activeExport.file.name,
      }),
    })
  }, [activeExport, activeExportUrl, t, toast])

  const runExport = useCallback(async (): Promise<ExportedImageResult | null> => {
    const mode = activeModeRef.current
    if (mode === "beautify" && !decodedScreenshot) {
      setErrorState({ code: "emptyScreenshot", detail: "" })
      return null
    }
    const seq = ++exportSeqRef.current
    setErrorState(null)
    setIsBusy(true)
    try {
      const result =
        mode === "beautify"
          ? await exportBeautifiedImage(
              decodedScreenshot!,
              screenshotFile?.name ?? "screenshot.png",
              beautifyOptions,
              exportOptions,
            )
          : await exportOgCardImage(
              ogOptions,
              { logo: decodedLogo, previewImage: decodedScreenshot },
              exportOptions,
            )
      if (exportSeqRef.current !== seq) return null
      if (mode === "beautify") {
        setBeautifyExport(result)
      } else {
        setOgExport(result)
      }
      return result
    } catch (cause) {
      if (exportSeqRef.current !== seq) return null
      const err = normalizeScreenshotBeautifierError(cause, "exportFailed")
      setErrorState({ code: err.code, detail: err.detail })
      return null
    } finally {
      if (exportSeqRef.current === seq) {
        setIsBusy(false)
      }
    }
  }, [
    beautifyOptions,
    decodedLogo,
    decodedScreenshot,
    exportOptions,
    ogOptions,
    screenshotFile?.name,
  ])

  const handleDownloadClick = async () => {
    if (activeExport && activeExportUrl) {
      downloadAnchorRef.current?.click()
      toast({
        description: formatTemplate(t("downloadSuccessToast"), {
          filename: activeExport.file.name,
        }),
      })
      return
    }
    pendingDownloadRef.current = true
    const result = await runExport()
    if (!result) {
      pendingDownloadRef.current = false
    }
  }

  const handleCopyClick = async () => {
    if (activeMode === "beautify" && !decodedScreenshot) {
      setErrorState({ code: "emptyScreenshot", detail: "" })
      return
    }
    if (!canCopyImages()) {
      toast({ description: t("copyUnsupportedToast"), variant: "destructive" })
      return
    }

    const blobPromise = activeExport
      ? Promise.resolve(activeExport.blob)
      : runExport().then((res) => {
          if (!res) throw new ScreenshotBeautifierError("exportFailed")
          return res.blob
        })

    const status = await copyExportedBlobToClipboard(blobPromise)
    if (status === "copied") {
      setCopiedRecently(true)
      toast({ description: t("copySuccessToast") })
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null
        setCopiedRecently(false)
      }, 1800)
    } else if (status === "unsupported") {
      toast({ description: t("copyUnsupportedToast"), variant: "destructive" })
    } else {
      toast({ description: t("copyFailedToast"), variant: "destructive" })
    }
  }

  const handleResetDefaults = () => {
    setErrorState(null)
    if (activeMode === "beautify") {
      updateBeautifyOptions({
        ...DEFAULT_BEAUTIFY_OPTIONS,
        background: { ...DEFAULT_BEAUTIFY_OPTIONS.background },
      })
    } else {
      updateOgOptions({
        ...DEFAULT_OG_CARD_OPTIONS,
        background: { ...DEFAULT_OG_CARD_OPTIONS.background },
      })
    }
    updateExportOptions({ ...DEFAULT_EXPORT_OPTIONS })
  }

  const canExport =
    !isBusy &&
    !outputEstimate.overBudget &&
    (activeMode === "og-card" || Boolean(decodedScreenshot))

  const showWindowTitleField =
    beautifyOptions.frameStyle === "macos-light" || beautifyOptions.frameStyle === "macos-dark"
  const showBrowserUrlField =
    beautifyOptions.frameStyle === "browser-light" || beautifyOptions.frameStyle === "browser-dark"

  return (
    <div className="container mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      {/* Header */}
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight text-md-on-surface sm:text-3xl">
            {t("title")}
          </h1>
          <Badge variant="secondary" className="gap-1">
            <WandSparkles className="h-3.5 w-3.5" aria-hidden="true" />
            {t("badgeLocal")}
          </Badge>
          <Badge variant="outline">{t("badgePasteReady")}</Badge>
        </div>
        <p className="max-w-3xl text-sm text-md-on-surface-variant">{t("subtitle")}</p>
      </header>

      {/* Error Alert */}
      {errorState && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-md-error/40 bg-md-error-container/70 px-4 py-3 text-md-on-error-container"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-0.5 text-sm">
            <p className="font-semibold">{t(`errorTitle_${errorState.code}`)}</p>
            <p className="opacity-90">{t(`errorDesc_${errorState.code}`)}</p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setErrorState(null)}
            className="shrink-0"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      )}

      {/* Mode Switcher */}
      <Tabs
        value={activeMode}
        onValueChange={(value) => {
          setActiveMode(value as ToolMode)
          setErrorState(null)
        }}
        className="space-y-6"
      >
        <TabsList className="grid w-full max-w-md grid-cols-2">
          <TabsTrigger value="beautify" className="gap-2">
            <Monitor className="h-4 w-4" aria-hidden="true" />
            {t("modeBeautify")}
          </TabsTrigger>
          <TabsTrigger value="og-card" className="gap-2">
            <LayoutGrid className="h-4 w-4" aria-hidden="true" />
            {t("modeOgCard")}
          </TabsTrigger>
        </TabsList>

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left Column: Live Preview & Export Bar */}
          <div className="space-y-4 lg:col-span-7 xl:col-span-8">
            <Card className="overflow-hidden border-md-outline-variant bg-md-surface">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-md-outline-variant/60 py-3.5">
                <CardTitle className="text-base font-semibold text-md-on-surface">
                  {t("previewHeading")}
                </CardTitle>
                <div className="flex flex-wrap items-center gap-2">
                  {outputEstimate.width > 0 && outputEstimate.height > 0 && (
                    <Badge variant="secondary" className="font-mono text-xs">
                      {formatTemplate(t("outputMetaTemplate"), {
                        width: outputEstimate.width,
                        height: outputEstimate.height,
                        format: exportOptions.format.toUpperCase(),
                      })}
                    </Badge>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleResetDefaults}
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("resetDefaultsBtn")}
                  </Button>
                </div>
              </CardHeader>

              <CardContent className="p-4 sm:p-6">
                {outputEstimate.overBudget && (
                  <div
                    role="status"
                    className="mb-4 flex items-center gap-2 rounded-xl border border-md-error/40 bg-md-error-container/60 px-3 py-2 text-xs font-medium text-md-on-error-container"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{t("outputBudgetWarning")}</span>
                  </div>
                )}

                <div
                  style={CHECKERBOARD_STYLE}
                  className="relative flex min-h-[340px] w-full items-center justify-center overflow-hidden rounded-2xl border border-md-outline-variant p-4 sm:min-h-[440px]"
                >
                  {activeMode === "beautify" && !decodedScreenshot ? (
                    <div className="max-w-md space-y-4 text-center">
                      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-md-surface-container-high text-md-primary">
                        <ImagePlus className="h-7 w-7" aria-hidden="true" />
                      </div>
                      <div className="space-y-1">
                        <p className="text-base font-semibold text-md-on-surface">
                          {t("emptyPreviewTitle")}
                        </p>
                        <p className="text-sm text-md-on-surface-variant">
                          {t("emptyPreviewHint")}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                        <Button
                          type="button"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleLoadDemoScreenshot("code")}
                        >
                          <Sparkles className="h-4 w-4" aria-hidden="true" />
                          {t("demoCodeBtn")}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => void handleLoadDemoScreenshot("dashboard")}
                        >
                          <Monitor className="h-4 w-4" aria-hidden="true" />
                          {t("demoDashboardBtn")}
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  <canvas
                    ref={previewCanvasRef}
                    aria-label={t("previewHeading")}
                    className={`max-h-[540px] max-w-full rounded-lg object-contain shadow-sm ${
                      activeMode === "beautify" && !decodedScreenshot ? "hidden" : "block"
                    }`}
                  />
                </div>
              </CardContent>
            </Card>

            {/* HD Export & Tool Handoff Card */}
            <Card className="border-md-outline-variant bg-md-surface">
              <CardHeader className="py-3.5">
                <CardTitle className="text-base font-semibold text-md-on-surface">
                  {t("exportSectionTitle")}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-3">
                  {/* Scale */}
                  <div className="space-y-1.5">
                    <Label className="text-xs">{t("exportScaleLabel")}</Label>
                    <SegmentedControl
                      value={String(exportOptions.scale)}
                      onValueChange={(val) =>
                        updateExportOptions((prev) => ({
                          ...prev,
                          scale: (Number(val) === 2 ? 2 : 1) as ExportScale,
                        }))
                      }
                      className="w-full"
                    >
                      <SegmentedControlItem value="1" className="flex-1 text-xs">
                        1x
                      </SegmentedControlItem>
                      <SegmentedControlItem value="2" className="flex-1 text-xs">
                        2x HD
                      </SegmentedControlItem>
                    </SegmentedControl>
                  </div>

                  {/* Format */}
                  <div className="space-y-1.5">
                    <Label className="text-xs">{t("exportFormatLabel")}</Label>
                    <SegmentedControl
                      value={exportOptions.format}
                      onValueChange={(val) =>
                        updateExportOptions((prev) => ({
                          ...prev,
                          format: val as ExportFormat,
                        }))
                      }
                      className="w-full"
                    >
                      <SegmentedControlItem value="png" className="flex-1 text-xs">
                        PNG
                      </SegmentedControlItem>
                      <SegmentedControlItem value="webp" className="flex-1 text-xs">
                        WebP
                      </SegmentedControlItem>
                      <SegmentedControlItem value="jpeg" className="flex-1 text-xs">
                        JPEG
                      </SegmentedControlItem>
                    </SegmentedControl>
                  </div>

                  {/* Quality (WebP / JPEG) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <Label htmlFor={`${idPrefix}-quality`}>{t("exportQualityLabel")}</Label>
                      <span className="font-mono text-md-on-surface-variant">
                        {exportOptions.format === "png"
                          ? "100%"
                          : `${Math.round(exportOptions.quality * 100)}%`}
                      </span>
                    </div>
                    <Slider
                      id={`${idPrefix}-quality`}
                      min={50}
                      max={100}
                      step={2}
                      disabled={exportOptions.format === "png"}
                      value={[Math.round(exportOptions.quality * 100)]}
                      onValueChange={([pct]) =>
                        updateExportOptions((prev) => ({ ...prev, quality: pct / 100 }))
                      }
                    />
                  </div>
                </div>

                {exportOptions.format === "jpeg" && (
                  <p className="text-xs text-md-on-surface-variant">{t("jpegBgHint")}</p>
                )}

                {/* Action buttons */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    type="button"
                    disabled={!canExport}
                    onClick={() => void handleDownloadClick()}
                  >
                    {isBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="h-4 w-4" aria-hidden="true" />
                    )}
                    {isBusy ? t("exportingLabel") : t("downloadBtn")}
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    disabled={!canExport}
                    onClick={() => void handleCopyClick()}
                  >
                    {copiedRecently ? (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ClipboardCopy className="h-4 w-4" aria-hidden="true" />
                    )}
                    {copiedRecently ? t("copiedBtn") : t("copyBtn")}
                  </Button>

                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!canExport}
                    onClick={() => void runExport()}
                  >
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                    {t("exportBtn")}
                  </Button>

                  {activeMode === "beautify" ? (
                    <SendToMenu
                      value={beautifyExport?.file ?? null}
                      source={t("sendSourceBeautify")}
                      filename={beautifyExport?.file.name}
                      disabled={!beautifyExport}
                    />
                  ) : (
                    <SendToMenu
                      value={ogExport?.file ?? null}
                      source={t("sendSourceOgCard")}
                      filename={ogExport?.file.name}
                      disabled={!ogExport}
                    />
                  )}
                </div>

                {/* Hidden download anchor bound to useObjectUrl for StrictMode-safe download */}
                {activeExport && activeExportUrl && (
                  <a
                    ref={downloadAnchorRef}
                    href={activeExportUrl}
                    download={activeExport.file.name}
                    className="hidden"
                    tabIndex={-1}
                    aria-hidden="true"
                  >
                    {activeExport.file.name}
                  </a>
                )}

                {activeExport && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-md-outline-variant bg-md-surface-container-low px-3 py-2 text-xs text-md-on-surface">
                    <CheckCircle2 className="h-4 w-4 text-md-primary shrink-0" aria-hidden="true" />
                    <span>
                      {formatTemplate(t("exportedReadyTemplate"), {
                        width: activeExport.width,
                        height: activeExport.height,
                        size: formatBytes(activeExport.bytes),
                        format: activeExport.format.toUpperCase(),
                      })}
                    </span>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Right Column: Mode-Specific Controls */}
          <div className="space-y-4 lg:col-span-5 xl:col-span-4">
            <TabsContent value="beautify" className="mt-0 space-y-4">
              {/* Screenshot Upload & Demo Card */}
              <Card className="border-md-outline-variant bg-md-surface">
                <CardHeader className="py-3.5">
                  <CardTitle className="text-base font-semibold text-md-on-surface">
                    {t("uploadSectionTitle")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <FileDropZone
                    accept={IMAGE_ACCEPT}
                    maxBytes={SCREENSHOT_BEAUTIFIER_LIMITS.maxFileBytes}
                    title={t("dropTitle")}
                    hint={t("dropHint")}
                    onFiles={(files) => {
                      const img = preferImage(files)
                      if (img) acceptScreenshotFile(img, "upload")
                    }}
                  >
                    {screenshotFile
                      ? (browse) => (
                          <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3 space-y-2.5">
                            <p className="truncate text-xs font-medium text-md-on-surface">
                              {formatTemplate(t("sourceInfoTemplate"), {
                                name: screenshotFile.name,
                                width: decodedScreenshot?.width ?? 0,
                                height: decodedScreenshot?.height ?? 0,
                                size: formatBytes(screenshotFile.size),
                              })}
                            </p>
                            <div className="flex flex-wrap gap-2">
                              <Button type="button" size="sm" variant="outline" onClick={browse}>
                                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                                {t("replaceScreenshotBtn")}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={handleClearScreenshot}
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                {t("clearScreenshotBtn")}
                              </Button>
                            </div>
                          </div>
                        )
                      : undefined}
                  </FileDropZone>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={isBusy}
                      onClick={() => void handleLoadDemoScreenshot("code")}
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      {t("demoCodeBtn")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => void handleLoadDemoScreenshot("dashboard")}
                    >
                      <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
                      {t("demoDashboardBtn")}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* Aspect Ratio Presets */}
              <Card className="border-md-outline-variant bg-md-surface">
                <CardHeader className="py-3.5">
                  <CardTitle className="text-base font-semibold text-md-on-surface">
                    {t("aspectSectionTitle")}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {ASPECT_OPTIONS.map((item) => {
                      const active = beautifyOptions.aspectPreset === item.value
                      return (
                        <Button
                          key={item.value}
                          type="button"
                          size="sm"
                          variant={active ? "default" : "outline"}
                          onClick={() =>
                            updateBeautifyOptions((prev) => ({
                              ...prev,
                              aspectPreset: item.value,
                            }))
                          }
                          className="justify-center text-xs"
                        >
                          {t(item.key)}
                        </Button>
                      )
                    })}
                  </div>
                </CardContent>
              </Card>

              {/* Background & Texture */}
              <Card className="border-md-outline-variant bg-md-surface">
                <CardHeader className="py-3.5">
                  <CardTitle className="text-base font-semibold text-md-on-surface">
                    {t("bgSectionTitle")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <BackgroundControlsSection
                    background={beautifyOptions.background}
                    onChange={(background) =>
                      updateBeautifyOptions((prev) => ({ ...prev, background }))
                    }
                    t={t}
                    idPrefix={`${idPrefix}-beautify-bg`}
                    dominantColors={dominantColors}
                    onApplyDominant={handleApplyDominantGradient}
                  />

                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-xs">
                      <Label htmlFor={`${idPrefix}-padding`}>{t("paddingLabel")}</Label>
                      <span className="font-mono text-md-on-surface-variant">
                        {beautifyOptions.padding} px
                      </span>
                    </div>
                    <Slider
                      id={`${idPrefix}-padding`}
                      min={SCREENSHOT_BEAUTIFIER_LIMITS.minPadding}
                      max={SCREENSHOT_BEAUTIFIER_LIMITS.maxPadding}
                      step={4}
                      value={[beautifyOptions.padding]}
                      onValueChange={([padding]) =>
                        updateBeautifyOptions((prev) => ({ ...prev, padding }))
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <Label htmlFor={`${idPrefix}-canvas-radius`}>{t("canvasRadiusLabel")}</Label>
                      <span className="font-mono text-md-on-surface-variant">
                        {beautifyOptions.canvasRadius} px
                      </span>
                    </div>
                    <Slider
                      id={`${idPrefix}-canvas-radius`}
                      min={0}
                      max={SCREENSHOT_BEAUTIFIER_LIMITS.maxCanvasRadius}
                      step={2}
                      value={[beautifyOptions.canvasRadius]}
                      onValueChange={([canvasRadius]) =>
                        updateBeautifyOptions((prev) => ({ ...prev, canvasRadius }))
                      }
                    />
                  </div>
                </CardContent>
              </Card>

              {/* Window Chrome, Shadow & Watermark */}
              <Card className="border-md-outline-variant bg-md-surface">
                <CardHeader className="py-3.5">
                  <CardTitle className="text-base font-semibold text-md-on-surface">
                    {t("frameSectionTitle")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-frame-style`} className="text-xs">
                      {t("frameStyleLabel")}
                    </Label>
                    <Select
                      value={beautifyOptions.frameStyle}
                      onValueChange={(value) =>
                        updateBeautifyOptions((prev) => ({
                          ...prev,
                          frameStyle: value as WindowFrameStyle,
                        }))
                      }
                    >
                      <SelectTrigger id={`${idPrefix}-frame-style`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {FRAME_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {t(opt.key)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {showWindowTitleField && (
                    <div className="space-y-1.5">
                      <Label htmlFor={`${idPrefix}-win-title`} className="text-xs">
                        {t("windowTitleLabel")}
                      </Label>
                      <Input
                        id={`${idPrefix}-win-title`}
                        value={beautifyOptions.windowTitle}
                        maxLength={SCREENSHOT_BEAUTIFIER_LIMITS.maxWindowTitleChars}
                        placeholder={t("windowTitlePlaceholder")}
                        onChange={(e) =>
                          updateBeautifyOptions((prev) => ({
                            ...prev,
                            windowTitle: e.target.value,
                          }))
                        }
                      />
                    </div>
                  )}

                  {showBrowserUrlField && (
                    <div className="space-y-1.5">
                      <Label htmlFor={`${idPrefix}-browser-url`} className="text-xs">
                        {t("browserUrlLabel")}
                      </Label>
                      <Input
                        id={`${idPrefix}-browser-url`}
                        value={beautifyOptions.browserUrl}
                        maxLength={SCREENSHOT_BEAUTIFIER_LIMITS.maxBrowserUrlChars}
                        placeholder={t("browserUrlPlaceholder")}
                        onChange={(e) =>
                          updateBeautifyOptions((prev) => ({
                            ...prev,
                            browserUrl: e.target.value,
                          }))
                        }
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <Label htmlFor={`${idPrefix}-win-radius`}>{t("windowRadiusLabel")}</Label>
                      <span className="font-mono text-md-on-surface-variant">
                        {beautifyOptions.windowRadius} px
                      </span>
                    </div>
                    <Slider
                      id={`${idPrefix}-win-radius`}
                      min={0}
                      max={SCREENSHOT_BEAUTIFIER_LIMITS.maxWindowRadius}
                      step={2}
                      value={[beautifyOptions.windowRadius]}
                      onValueChange={([windowRadius]) =>
                        updateBeautifyOptions((prev) => ({ ...prev, windowRadius }))
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">{t("shadowPresetLabel")}</Label>
                    <SegmentedControl
                      value={beautifyOptions.shadowPreset}
                      onValueChange={(value) =>
                        updateBeautifyOptions((prev) => ({
                          ...prev,
                          shadowPreset: value as ShadowPreset,
                        }))
                      }
                      className="w-full"
                    >
                      {SHADOW_OPTIONS.map((opt) => (
                        <SegmentedControlItem
                          key={opt.value}
                          value={opt.value}
                          className="flex-1 text-xs"
                        >
                          {t(opt.key)}
                        </SegmentedControlItem>
                      ))}
                    </SegmentedControl>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-watermark`} className="text-xs">
                      {t("watermarkLabel")}
                    </Label>
                    <Input
                      id={`${idPrefix}-watermark`}
                      data-primary-input=""
                      value={beautifyOptions.watermarkText}
                      maxLength={SCREENSHOT_BEAUTIFIER_LIMITS.maxWatermarkChars}
                      placeholder={t("watermarkPlaceholder")}
                      onChange={(e) =>
                        updateBeautifyOptions((prev) => ({
                          ...prev,
                          watermarkText: e.target.value,
                        }))
                      }
                    />
                  </div>

                  {beautifyOptions.watermarkText.trim().length > 0 && (
                    <div className="space-y-1.5">
                      <Label className="text-xs">{t("watermarkPosLabel")}</Label>
                      <SegmentedControl
                        value={beautifyOptions.watermarkPosition}
                        onValueChange={(val) =>
                          updateBeautifyOptions((prev) => ({
                            ...prev,
                            watermarkPosition: val as WatermarkPosition,
                          }))
                        }
                        className="w-full"
                      >
                        <SegmentedControlItem value="bottom-left" className="flex-1 text-xs">
                          {t("watermarkPos_bottomLeft")}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="bottom-center" className="flex-1 text-xs">
                          {t("watermarkPos_bottomCenter")}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="bottom-right" className="flex-1 text-xs">
                          {t("watermarkPos_bottomRight")}
                        </SegmentedControlItem>
                      </SegmentedControl>
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="og-card" className="mt-0 space-y-4">
              {/* OG Card Size Presets */}
              <Card className="border-md-outline-variant bg-md-surface">
                <CardHeader className="py-3.5">
                  <CardTitle className="text-base font-semibold text-md-on-surface">
                    {t("ogPresetSectionTitle")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid grid-cols-2 gap-2">
                  {OG_CARD_PRESETS.map((preset) => {
                    const active = ogOptions.presetId === preset.id
                    return (
                      <Button
                        key={preset.id}
                        type="button"
                        size="sm"
                        variant={active ? "default" : "outline"}
                        onClick={() =>
                          updateOgOptions((prev) => ({ ...prev, presetId: preset.id }))
                        }
                        className="h-auto py-2 text-xs"
                      >
                        {t(OG_PRESET_KEYS[preset.id])}
                      </Button>
                    )
                  })}
                </CardContent>
              </Card>

              {/* OG Content & Layout */}
              <Card className="border-md-outline-variant bg-md-surface">
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 py-3.5">
                  <CardTitle className="text-base font-semibold text-md-on-surface">
                    {t("ogContentSectionTitle")}
                  </CardTitle>
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={() =>
                        updateOgOptions((prev) => ({
                          ...prev,
                          badge: t("ogSampleCnBadge"),
                          title: t("ogSampleCnTitle"),
                          subtitle: t("ogSampleCnSubtitle"),
                          footer: t("ogSampleCnFooter"),
                        }))
                      }
                    >
                      {t("ogSampleCnBtn")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={() =>
                        updateOgOptions((prev) => ({
                          ...prev,
                          badge: t("ogSampleEnBadge"),
                          title: t("ogSampleEnTitle"),
                          subtitle: t("ogSampleEnSubtitle"),
                          footer: t("ogSampleEnFooter"),
                        }))
                      }
                    >
                      {t("ogSampleEnBtn")}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs">{t("ogLayoutLabel")}</Label>
                    <SegmentedControl
                      value={ogOptions.layout}
                      onValueChange={(val) =>
                        updateOgOptions((prev) => ({ ...prev, layout: val as OgCardLayout }))
                      }
                      className="w-full"
                    >
                      <SegmentedControlItem value="left" className="flex-1 text-xs">
                        {t("ogLayout_left")}
                      </SegmentedControlItem>
                      <SegmentedControlItem value="center" className="flex-1 text-xs">
                        {t("ogLayout_center")}
                      </SegmentedControlItem>
                      <SegmentedControlItem value="split" className="flex-1 text-xs">
                        {t("ogLayout_split")}
                      </SegmentedControlItem>
                    </SegmentedControl>
                  </div>

                  {ogOptions.layout === "split" && (
                    <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3 space-y-2 text-xs text-md-on-surface-variant">
                      <p>{t("ogSplitImageHint")}</p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void handleLoadDemoScreenshot("code")}
                      >
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        {t("ogUseDemoSplitBtn")}
                      </Button>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-og-badge`} className="text-xs">
                      {t("ogBadgeLabel")}
                    </Label>
                    <Input
                      id={`${idPrefix}-og-badge`}
                      value={ogOptions.badge}
                      maxLength={SCREENSHOT_BEAUTIFIER_LIMITS.maxBadgeChars}
                      placeholder={t("ogBadgePlaceholder")}
                      onChange={(e) =>
                        updateOgOptions((prev) => ({ ...prev, badge: e.target.value }))
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-og-title`} className="text-xs">
                      {t("ogTitleLabel")}
                    </Label>
                    <Input
                      id={`${idPrefix}-og-title`}
                      data-primary-input=""
                      value={ogOptions.title}
                      maxLength={SCREENSHOT_BEAUTIFIER_LIMITS.maxTitleChars}
                      placeholder={t("ogTitlePlaceholder")}
                      onChange={(e) =>
                        updateOgOptions((prev) => ({ ...prev, title: e.target.value }))
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-og-subtitle`} className="text-xs">
                      {t("ogSubtitleLabel")}
                    </Label>
                    <Textarea
                      id={`${idPrefix}-og-subtitle`}
                      rows={3}
                      value={ogOptions.subtitle}
                      maxLength={SCREENSHOT_BEAUTIFIER_LIMITS.maxSubtitleChars}
                      placeholder={t("ogSubtitlePlaceholder")}
                      onChange={(e) =>
                        updateOgOptions((prev) => ({ ...prev, subtitle: e.target.value }))
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-og-footer`} className="text-xs">
                      {t("ogFooterLabel")}
                    </Label>
                    <Input
                      id={`${idPrefix}-og-footer`}
                      value={ogOptions.footer}
                      maxLength={SCREENSHOT_BEAUTIFIER_LIMITS.maxFooterChars}
                      placeholder={t("ogFooterPlaceholder")}
                      onChange={(e) =>
                        updateOgOptions((prev) => ({ ...prev, footer: e.target.value }))
                      }
                    />
                  </div>

                  {/* Logo / Avatar upload */}
                  <div className="space-y-2">
                    <Label className="text-xs">{t("ogLogoLabel")}</Label>
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept={IMAGE_ACCEPT}
                      className="hidden"
                      tabIndex={-1}
                      onChange={handleLogoFileChange}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      {logoPreviewUrl && (
                        <img
                          src={logoPreviewUrl}
                          alt={logoFile?.name ?? "Logo"}
                          className="h-9 w-9 rounded-lg border border-md-outline-variant object-cover"
                        />
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => logoInputRef.current?.click()}
                      >
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                        {t("ogUploadLogoBtn")}
                      </Button>
                      {logoFile && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            invalidateExports(false, true)
                            setLogoFile(null)
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          {t("ogRemoveLogoBtn")}
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">{t("ogTextThemeLabel")}</Label>
                    <SegmentedControl
                      value={ogOptions.textTheme}
                      onValueChange={(val) =>
                        updateOgOptions((prev) => ({ ...prev, textTheme: val as OgTextTheme }))
                      }
                      className="w-full"
                    >
                      <SegmentedControlItem value="auto" className="flex-1 text-xs">
                        {t("ogTheme_auto")}
                      </SegmentedControlItem>
                      <SegmentedControlItem value="light" className="flex-1 text-xs">
                        {t("ogTheme_light")}
                      </SegmentedControlItem>
                      <SegmentedControlItem value="dark" className="flex-1 text-xs">
                        {t("ogTheme_dark")}
                      </SegmentedControlItem>
                    </SegmentedControl>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor={`${idPrefix}-og-grid`} className="text-xs">
                      {t("ogGridToggle")}
                    </Label>
                    <Switch
                      id={`${idPrefix}-og-grid`}
                      checked={ogOptions.showDecorativeGrid}
                      onCheckedChange={(showDecorativeGrid) =>
                        updateOgOptions((prev) => ({ ...prev, showDecorativeGrid }))
                      }
                    />
                  </div>
                </CardContent>
              </Card>

              {/* OG Card Background & Radius */}
              <Card className="border-md-outline-variant bg-md-surface">
                <CardHeader className="py-3.5">
                  <CardTitle className="flex items-center justify-between text-base font-semibold text-md-on-surface">
                    <span>{t("bgSectionTitle")}</span>
                    <span
                      className="h-5 w-10 rounded-md border border-md-outline-variant"
                      style={{ background: formatBackgroundCssPreview(ogOptions.background) }}
                      aria-hidden="true"
                    />
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <BackgroundControlsSection
                    background={ogOptions.background}
                    onChange={(background) => updateOgOptions((prev) => ({ ...prev, background }))}
                    t={t}
                    idPrefix={`${idPrefix}-og-bg`}
                  />

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <Label htmlFor={`${idPrefix}-og-radius`}>{t("canvasRadiusLabel")}</Label>
                      <span className="font-mono text-md-on-surface-variant">
                        {ogOptions.canvasRadius} px
                      </span>
                    </div>
                    <Slider
                      id={`${idPrefix}-og-radius`}
                      min={0}
                      max={SCREENSHOT_BEAUTIFIER_LIMITS.maxCanvasRadius}
                      step={2}
                      value={[ogOptions.canvasRadius]}
                      onValueChange={([canvasRadius]) =>
                        updateOgOptions((prev) => ({ ...prev, canvasRadius }))
                      }
                    />
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
          </div>
        </div>
      </Tabs>
    </div>
  )
}
