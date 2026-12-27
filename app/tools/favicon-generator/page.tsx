"use client"

import type React from "react"
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  AppWindow,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  Eye,
  FileArchive,
  ImagePlus,
  Loader2,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Sun,
  Trash2,
  Type,
  Upload,
} from "lucide-react"

import { CopyImageButton } from "@/components/tools/copy-image-button"
import { FileDropZone } from "@/components/tools/file-drop-zone"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useObjectUrl } from "@/hooks/use-object-url"
import { usePasteFiles } from "@/hooks/use-paste-files"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  createFaviconZipArchive,
  createSampleSvgLogoFile,
  generateFaviconPack,
  loadLogoSourceFile,
  normalizeFaviconGeneratorError,
  unwrapIncomingFaviconTransfer,
  type GeneratedFaviconAsset,
  type GeneratedFaviconPack,
  type LoadedLogoSource,
} from "@/lib/favicon-generator-client"
import {
  BADGE_PRESETS,
  countGraphemes,
  DEFAULT_BADGE_OPTIONS,
  DEFAULT_LOGO_FRAME_OPTIONS,
  DEFAULT_MANIFEST_OPTIONS,
  DEFAULT_PLATFORM_OPTIONS,
  drawBadgeOnContext,
  drawFittedImageOnContext,
  FAVICON_LIMITS,
  formatWebManifestJson,
  generateFaviconHtmlTags,
  ICO_AVAILABLE_SIZES,
  normalizeHexColor,
  resolveCornerRadiusPct,
  validateBadgeOptions,
  validateWebManifestOptions,
  withSvgRasterDimensions,
  type BadgeDesignOptions,
  type BadgeFontFamilyId,
  type BadgeFontWeight,
  type FaviconBgStyle,
  type FaviconGeneratorErrorCode,
  type FaviconInputMode,
  type FaviconShapePreset,
  type IcoLayerSize,
  type LogoFrameOptions,
  type ManifestFilename,
  type PlatformIconOptions,
  type WebManifestOptions,
} from "@/lib/favicon-generator-tools"
import { zhFaviconGenerator } from "@/lib/translations/zh-namespaces/faviconGenerator"

type ActiveTaskKind = "logo-load" | "generate" | "zip"
type PreviewVariant = "standard" | "dark-tab" | "apple" | "maskable"

const LOGO_ACCEPT = "image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg"

const CHECKERBOARD_STYLE: React.CSSProperties = {
  backgroundColor: "var(--md-sys-color-surface-container-low)",
  backgroundImage:
    "conic-gradient(var(--md-sys-color-surface-container-high) 25%, transparent 0 50%, var(--md-sys-color-surface-container-high) 0 75%, transparent 0)",
  backgroundSize: "12px 12px",
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function resolveErrorCopy(
  t: (key: string) => string,
  code: FaviconGeneratorErrorCode,
): { title: string; description: string } {
  return {
    title: t(`errorTitle_${code}`),
    description: t(`errorDesc_${code}`),
  }
}

function FileDownloadButton({
  file,
  label,
  ariaLabel,
  variant = "outline",
  size = "sm",
}: {
  file: File
  label: string
  ariaLabel?: string
  variant?: "default" | "outline"
  size?: "sm" | "default"
}) {
  const url = useObjectUrl(file)
  if (!url) {
    return (
      <Button type="button" size={size} variant={variant} aria-label={ariaLabel} disabled>
        <Download className="h-4 w-4" aria-hidden="true" />
        {label}
      </Button>
    )
  }
  return (
    <Button asChild size={size} variant={variant}>
      <a href={url} download={file.name} aria-label={ariaLabel}>
        <Download className="h-4 w-4" aria-hidden="true" />
        {label}
      </a>
    </Button>
  )
}

function AssetThumbnail({ asset }: { asset: GeneratedFaviconAsset }) {
  const url = useObjectUrl(asset.kind === "manifest" ? null : asset.file)
  if (asset.kind === "manifest") {
    return (
      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-md-surface-container text-md-primary">
        <Code2 className="h-6 w-6" aria-hidden="true" />
      </div>
    )
  }
  return (
    <div
      style={CHECKERBOARD_STYLE}
      className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-md-outline-variant p-1"
    >
      {url ? (
        <img src={url} alt={asset.name} className="max-h-full max-w-full object-contain" />
      ) : (
        <AppWindow className="h-5 w-5 text-md-on-surface-variant" aria-hidden="true" />
      )}
    </div>
  )
}

function FaviconLivePreviewCanvas({
  mode,
  variant,
  size,
  badgeOptions,
  logoSource,
  logoFrameOptions,
  platformOptions,
  className,
  ariaLabel,
}: {
  mode: FaviconInputMode
  variant: PreviewVariant
  size: number
  badgeOptions: BadgeDesignOptions
  logoSource: LoadedLogoSource | null
  logoFrameOptions: LogoFrameOptions
  platformOptions: PlatformIconOptions
  className?: string
  ariaLabel: string
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [decodedLogo, setDecodedLogo] = useState<{
    source: CanvasImageSource
    width: number
    height: number
  } | null>(null)

  useEffect(() => {
    if (mode !== "logo" || !logoSource) {
      setDecodedLogo(null)
      return
    }
    let cancelled = false
    let activeBitmap: ImageBitmap | null = null
    let objectUrl: string | null = null

    void (async () => {
      if (logoSource.format === "svg" && logoSource.sanitizedSvg && typeof Image !== "undefined") {
        const rasterSvg = withSvgRasterDimensions(logoSource.sanitizedSvg, 512)
        objectUrl = URL.createObjectURL(new Blob([rasterSvg], { type: "image/svg+xml" }))
        const img = new Image()
        img.onload = () => {
          if (cancelled) return
          setDecodedLogo({
            source: img,
            width: img.naturalWidth || img.width || logoSource.width,
            height: img.naturalHeight || img.height || logoSource.height,
          })
        }
        img.src = objectUrl
        return
      }

      if (typeof createImageBitmap === "function") {
        try {
          const bmp = await createImageBitmap(logoSource.file, { imageOrientation: "from-image" })
          if (cancelled) {
            bmp.close()
            return
          }
          activeBitmap = bmp
          setDecodedLogo({ source: bmp, width: bmp.width, height: bmp.height })
          return
        } catch {
          // Fall back to HTMLImageElement
        }
      }

      if (typeof Image === "undefined") return
      objectUrl = URL.createObjectURL(logoSource.file)
      const img = new Image()
      img.onload = () => {
        if (cancelled) return
        setDecodedLogo({
          source: img,
          width: img.naturalWidth || img.width || logoSource.width,
          height: img.naturalHeight || img.height || logoSource.height,
        })
      }
      img.src = objectUrl
    })()

    return () => {
      cancelled = true
      activeBitmap?.close()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [logoSource, mode])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let ctx: CanvasRenderingContext2D | null = null
    try {
      ctx = canvas.getContext("2d")
    } catch {
      ctx = null
    }
    if (!ctx) return

    canvas.width = size
    canvas.height = size
    ctx.clearRect(0, 0, size, size)

    if (mode === "badge") {
      try {
        validateBadgeOptions(badgeOptions)
      } catch {
        return
      }
      if (variant === "apple") {
        drawBadgeOnContext(ctx, size, badgeOptions, {
          backdropColor: platformOptions.appleBackgroundColor,
          insetPct: platformOptions.applePaddingPct,
        })
      } else if (variant === "maskable") {
        drawBadgeOnContext(ctx, size, badgeOptions, {
          backdropColor: platformOptions.maskableBackgroundColor,
          insetPct: platformOptions.maskablePaddingPct,
        })
      } else {
        drawBadgeOnContext(ctx, size, badgeOptions, {
          darkMode: variant === "dark-tab" && badgeOptions.includeSvg && badgeOptions.adaptiveSvgDarkMode,
        })
      }
      return
    }

    if (!decodedLogo) return
    if (variant === "apple") {
      drawFittedImageOnContext(ctx, size, decodedLogo.source, decodedLogo.width, decodedLogo.height, {
        bgStyle: "solid",
        bgColor: platformOptions.appleBackgroundColor,
        bgColorEnd: platformOptions.appleBackgroundColor,
        gradientAngleDeg: 0,
        paddingPct: platformOptions.applePaddingPct,
        cornerRadiusPct: 0,
      })
    } else if (variant === "maskable") {
      drawFittedImageOnContext(ctx, size, decodedLogo.source, decodedLogo.width, decodedLogo.height, {
        bgStyle: "solid",
        bgColor: platformOptions.maskableBackgroundColor,
        bgColorEnd: platformOptions.maskableBackgroundColor,
        gradientAngleDeg: 0,
        paddingPct: platformOptions.maskablePaddingPct,
        cornerRadiusPct: 0,
      })
    } else {
      drawFittedImageOnContext(ctx, size, decodedLogo.source, decodedLogo.width, decodedLogo.height, {
        bgStyle: logoFrameOptions.bgStyle,
        bgColor: logoFrameOptions.bgColor,
        bgColorEnd: logoFrameOptions.bgColorEnd,
        gradientAngleDeg: logoFrameOptions.gradientAngleDeg,
        paddingPct: logoFrameOptions.paddingPct,
        cornerRadiusPct: resolveCornerRadiusPct(
          logoFrameOptions.shape,
          logoFrameOptions.cornerRadiusPct,
        ),
      })
    }
  }, [badgeOptions, decodedLogo, logoFrameOptions, mode, platformOptions, size, variant])

  return <canvas ref={canvasRef} aria-label={ariaLabel} className={className} />
}

function ColorInputRow({
  id,
  label,
  value,
  onChange,
}: {
  id: string
  label: string
  value: string
  onChange: (hex: string) => void
}) {
  const safePickerValue = normalizeHexColor(value, "#4a8135")
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="color"
          value={safePickerValue}
          onChange={(e) => onChange(e.target.value)}
          className="h-9 w-10 shrink-0 cursor-pointer rounded-lg border border-md-outline-variant bg-md-surface p-0.5"
        />
        <Input
          value={value}
          aria-label={`${label} HEX`}
          maxLength={7}
          onChange={(e) => {
            const v = e.target.value
            if (/^#[0-9a-fA-F]{0,6}$/.test(v)) onChange(v)
          }}
          onBlur={() => {
            const normalized = normalizeHexColor(value, "#4a8135")
            if (normalized !== value) onChange(normalized)
          }}
          className="h-9 font-mono text-xs"
        />
      </div>
    </div>
  )
}

export default function FaviconGeneratorPage() {
  const t = useTranslations("faviconGenerator", zhFaviconGenerator)
  const runtimeParams = useToolRuntimeParams()
  const baseId = useId()

  // Input mode & design states
  const [mode, setMode] = useState<FaviconInputMode>("badge")
  const [badgeOptions, setBadgeOptions] = useState<BadgeDesignOptions>(DEFAULT_BADGE_OPTIONS)
  const [logoSource, setLogoSource] = useState<LoadedLogoSource | null>(null)
  const [logoFrameOptions, setLogoFrameOptions] = useState<LogoFrameOptions>(
    DEFAULT_LOGO_FRAME_OPTIONS,
  )
  const [platformOptions, setPlatformOptions] =
    useState<PlatformIconOptions>(DEFAULT_PLATFORM_OPTIONS)
  const [manifestOptions, setManifestOptions] =
    useState<WebManifestOptions>(DEFAULT_MANIFEST_OPTIONS)
  const [showMaskableGuide, setShowMaskableGuide] = useState(true)
  const [codeTab, setCodeTab] = useState<"html" | "manifest">("html")
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [transferNotice, setTransferNotice] = useState<string | null>(null)

  // Task guard state (monotonic seq + AbortController)
  const [runningTask, setRunningTask] = useState<ActiveTaskKind | null>(null)
  const [progress, setProgress] = useState<{ percent: number; stage: string } | null>(null)
  const [errorState, setErrorState] = useState<{
    code: FaviconGeneratorErrorCode
    detail?: string
  } | null>(null)
  const [cancelledMessage, setCancelledMessage] = useState(false)
  const taskSeqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const isRunning = runningTask !== null

  // Generated outputs (invalidated immediately whenever source or ANY parameter changes)
  const [pack, setPack] = useState<GeneratedFaviconPack | null>(null)
  const [zipFile, setZipFile] = useState<File | null>(null)

  const supersedeActiveTask = useCallback(() => {
    const nextSeq = ++taskSeqRef.current
    abortRef.current?.abort()
    abortRef.current = null
    setRunningTask(null)
    setProgress(null)
    return nextSeq
  }, [])

  const invalidateGeneratedOutputs = useCallback(() => {
    setPack(null)
    setZipFile(null)
  }, [])

  useEffect(() => {
    const seqRef = taskSeqRef
    const activeAbortRef = abortRef
    return () => {
      seqRef.current += 1
      activeAbortRef.current?.abort()
      activeAbortRef.current = null
    }
  }, [])

  useEffect(() => {
    const feature = runtimeParams?.feature?.trim().toLowerCase()
    if (!feature) return
    if (feature === "logo" || feature.includes("上传")) {
      setMode("logo")
    } else if (feature === "badge" || feature.includes("徽标") || feature.includes("emoji")) {
      setMode("badge")
    }
  }, [runtimeParams?.feature])

  const handleUserCancel = useCallback(() => {
    supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(true)
  }, [supersedeActiveTask])

  // Parameter updaters (each cleanly supersedes active tasks & clears stale pack/ZIP)
  const updateMode = useCallback(
    (nextMode: FaviconInputMode) => {
      supersedeActiveTask()
      invalidateGeneratedOutputs()
      setMode(nextMode)
      setErrorState(null)
      setCancelledMessage(false)
      setTransferNotice(null)
    },
    [invalidateGeneratedOutputs, supersedeActiveTask],
  )

  const updateBadgeOptions = useCallback(
    (patch: Partial<BadgeDesignOptions>) => {
      supersedeActiveTask()
      invalidateGeneratedOutputs()
      setBadgeOptions((prev) => ({ ...prev, ...patch }))
      setErrorState(null)
      setCancelledMessage(false)
      setTransferNotice(null)
    },
    [invalidateGeneratedOutputs, supersedeActiveTask],
  )

  const updateLogoFrameOptions = useCallback(
    (patch: Partial<LogoFrameOptions>) => {
      supersedeActiveTask()
      invalidateGeneratedOutputs()
      setLogoFrameOptions((prev) => ({ ...prev, ...patch }))
      setErrorState(null)
      setCancelledMessage(false)
    },
    [invalidateGeneratedOutputs, supersedeActiveTask],
  )

  const updatePlatformOptions = useCallback(
    (patch: Partial<PlatformIconOptions>) => {
      supersedeActiveTask()
      invalidateGeneratedOutputs()
      setPlatformOptions((prev) => ({ ...prev, ...patch }))
      setErrorState(null)
      setCancelledMessage(false)
    },
    [invalidateGeneratedOutputs, supersedeActiveTask],
  )

  const updateManifestOptions = useCallback(
    (patch: Partial<WebManifestOptions>) => {
      supersedeActiveTask()
      invalidateGeneratedOutputs()
      setManifestOptions((prev) => ({ ...prev, ...patch }))
      setErrorState(null)
      setCancelledMessage(false)
    },
    [invalidateGeneratedOutputs, supersedeActiveTask],
  )

  const applyBadgePreset = useCallback(
    (presetId: string) => {
      const preset = BADGE_PRESETS.find((item) => item.id === presetId)
      if (!preset) return
      supersedeActiveTask()
      invalidateGeneratedOutputs()
      setMode("badge")
      setBadgeOptions((prev) => ({ ...prev, ...preset.badge }))
      setPlatformOptions((prev) => ({
        ...prev,
        appleBackgroundColor: preset.appleBackgroundColor,
        maskableBackgroundColor: preset.maskableBackgroundColor,
      }))
      setManifestOptions((prev) => ({ ...prev, themeColor: preset.themeColor }))
      setErrorState(null)
      setCancelledMessage(false)
      setTransferNotice(null)
    },
    [invalidateGeneratedOutputs, supersedeActiveTask],
  )

  const toggleIcoSize = useCallback(
    (size: IcoLayerSize) => {
      supersedeActiveTask()
      invalidateGeneratedOutputs()
      setCancelledMessage(false)
      setPlatformOptions((prev) => {
        const exists = prev.icoSizes.includes(size)
        if (exists && prev.icoSizes.length <= 1) {
          setErrorState({ code: "invalidIcoLayers" })
          return prev
        }
        setErrorState(null)
        const nextSizes = exists
          ? prev.icoSizes.filter((s) => s !== size)
          : [...prev.icoSizes, size].sort((a, b) => a - b)
        return { ...prev, icoSizes: nextSizes }
      })
    },
    [invalidateGeneratedOutputs, supersedeActiveTask],
  )

  const handleLoadLogoFile = useCallback(
    async (file: File) => {
      const seq = supersedeActiveTask()
      invalidateGeneratedOutputs()
      setErrorState(null)
      setCancelledMessage(false)
      setTransferNotice(null)
      setMode("logo")

      const controller = new AbortController()
      abortRef.current = controller
      setRunningTask("logo-load")
      setProgress({ percent: 25, stage: "prepare" })

      try {
        const loaded = await loadLogoSourceFile(file, controller.signal)
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        setLogoSource(loaded)
      } catch (cause) {
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        const err = normalizeFaviconGeneratorError(cause, "corruptImage")
        setLogoSource(null)
        if (err.code !== "cancelled") {
          setErrorState({ code: err.code, detail: err.detail })
        }
      } finally {
        if (taskSeqRef.current === seq) {
          abortRef.current = null
          setRunningTask(null)
          setProgress(null)
        }
      }
    },
    [invalidateGeneratedOutputs, supersedeActiveTask],
  )

  const handleLoadSampleSvg = useCallback(() => {
    const sampleFile = createSampleSvgLogoFile()
    void handleLoadLogoFile(sampleFile)
  }, [handleLoadLogoFile])

  // Unwrap incoming cross-tool transfers (File, Blob, data:image/*, SVG markup, Emoji, or text)
  useIncomingInput((transfer) => {
    try {
      const unwrapped = unwrapIncomingFaviconTransfer(transfer.value)
      if (unwrapped.kind === "file") {
        void handleLoadLogoFile(unwrapped.file)
        return
      }
      supersedeActiveTask()
      invalidateGeneratedOutputs()
      setMode("badge")
      setBadgeOptions((prev) => ({ ...prev, text: unwrapped.text }))
      setErrorState(null)
      setCancelledMessage(false)
      setTransferNotice(unwrapped.truncated ? t("transferTruncatedNote") : null)
    } catch (cause) {
      supersedeActiveTask()
      const err = normalizeFaviconGeneratorError(cause, "unsupportedFormat")
      setCancelledMessage(false)
      setErrorState({ code: err.code, detail: err.detail })
    }
  })

  // Global Ctrl+V image paste (automatically ignores plain text pastes inside inputs)
  usePasteFiles((files) => {
    const imageFile = files.find(
      (f) => f.type.startsWith("image/") || f.name.toLowerCase().endsWith(".svg"),
    )
    const candidate = imageFile ?? files[0]
    if (candidate) {
      void handleLoadLogoFile(candidate)
    }
  })

  const handleGeneratePack = async () => {
    const seq = supersedeActiveTask()
    invalidateGeneratedOutputs()
    setErrorState(null)
    setCancelledMessage(false)

    const controller = new AbortController()
    abortRef.current = controller
    setRunningTask("generate")
    setProgress({ percent: 5, stage: "prepare" })

    try {
      const result = await generateFaviconPack(
        {
          mode,
          badgeOptions,
          logoSource,
          logoFrameOptions,
          platformOptions,
          manifestOptions,
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            if (taskSeqRef.current === seq && !controller.signal.aborted) {
              setProgress({ percent: p.percent, stage: p.stage })
            }
          },
        },
      )
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setPack(result)
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizeFaviconGeneratorError(cause)
      if (err.code !== "cancelled") {
        setErrorState({ code: err.code, detail: err.detail })
      }
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setRunningTask(null)
        setProgress(null)
      }
    }
  }

  const handlePackZip = async () => {
    if (!pack) return
    const seq = supersedeActiveTask()
    setZipFile(null)
    setErrorState(null)
    setCancelledMessage(false)

    const controller = new AbortController()
    abortRef.current = controller
    setRunningTask("zip")
    setProgress({ percent: 0, stage: "zip" })

    try {
      const archive = await createFaviconZipArchive(pack, {
        signal: controller.signal,
        onProgress: (p) => {
          if (taskSeqRef.current === seq && !controller.signal.aborted) {
            setProgress({ percent: p.percent, stage: p.stage })
          }
        },
      })
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setZipFile(archive)
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizeFaviconGeneratorError(cause)
      if (err.code !== "cancelled") {
        setErrorState({ code: err.code, detail: err.detail })
      }
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setRunningTask(null)
        setProgress(null)
      }
    }
  }

  const activeErrorCopy = errorState ? resolveErrorCopy(t, errorState.code) : null
  const graphemeCount = useMemo(() => countGraphemes(badgeOptions.text), [badgeOptions.text])
  const svgWillBeIncluded =
    mode === "badge"
      ? badgeOptions.includeSvg
      : Boolean(logoFrameOptions.includeSvg && logoSource?.format === "svg")

  const codePreview = useMemo(() => {
    try {
      const validManifest = validateWebManifestOptions(manifestOptions)
      return {
        valid: true as const,
        html: generateFaviconHtmlTags(validManifest, { includeSvg: svgWillBeIncluded }),
        manifestJson: formatWebManifestJson(validManifest),
        manifestFilename: validManifest.manifestFilename,
      }
    } catch (cause) {
      const err = normalizeFaviconGeneratorError(cause, "invalidOptions")
      return {
        valid: false as const,
        errorCode: err.code,
        errorDetail: err.detail,
        html: "",
        manifestJson: "",
        manifestFilename: manifestOptions.manifestFilename,
      }
    }
  }, [manifestOptions, svgWillBeIncluded])

  const manifestDownloadFile = useMemo(
    () =>
      codePreview.valid
        ? new File([codePreview.manifestJson], codePreview.manifestFilename, {
            type: "application/manifest+json",
          })
        : null,
    [codePreview],
  )

  const handleCopySnippet = async (key: string, text: string) => {
    if (!text) return
    const ok = await copyTextToClipboard(text)
    if (ok) {
      setCopiedKey(key)
      window.setTimeout(() => {
        setCopiedKey((cur) => (cur === key ? null : cur))
      }, 1800)
    }
  }

  const canGenerate =
    !isRunning &&
    codePreview.valid &&
    (mode === "badge"
      ? graphemeCount >= 1 && graphemeCount <= FAVICON_LIMITS.maxBadgeGraphemes
      : Boolean(logoSource))

  const progressText = useMemo(() => {
    if (!progress) return t("progressPrepare")
    if (progress.stage === "zip") {
      return t("progressZip").replace("{pct}", String(progress.percent))
    }
    if (progress.stage === "ico") {
      return t("progressIco").replace("{pct}", String(progress.percent))
    }
    if (progress.stage === "downsample") {
      return t("progressDownsample").replace("{pct}", String(progress.percent))
    }
    return t("progressPrepare")
  }, [progress, t])

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-1 pb-10 sm:px-3">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <AppWindow className="mt-0.5 h-7 w-7 shrink-0 text-md-primary" aria-hidden="true" />
          <div>
            <h1 className="text-2xl font-semibold text-md-on-surface">{t("title")}</h1>
            <p className="mt-1 text-sm text-md-on-surface-variant">{t("description")}</p>
          </div>
        </div>
        <Badge variant="secondary" className="gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 text-md-primary" aria-hidden="true" />
          {t("localBadge")}
        </Badge>
      </div>

      {/* Progress / Cancellation / Transfer / Error Banners */}
      {isRunning && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-4"
        >
          <div className="flex items-center gap-2.5 text-sm text-md-on-surface">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-md-primary" aria-hidden="true" />
            <span>{progressText}</span>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={handleUserCancel}>
            <Square className="h-3.5 w-3.5" aria-hidden="true" />
            {t("cancelTask")}
          </Button>
        </div>
      )}

      {cancelledMessage && !isRunning && (
        <p
          role="status"
          className="rounded-xl border border-md-outline-variant bg-md-surface-container-low px-4 py-3 text-sm text-md-on-surface-variant"
        >
          {t("cancelledNotice")}
        </p>
      )}

      {transferNotice && !isRunning && (
        <p
          role="status"
          className="rounded-xl border border-md-outline-variant bg-md-secondary-container px-4 py-2.5 text-sm text-md-on-secondary-container"
        >
          {transferNotice}
        </p>
      )}

      {activeErrorCopy && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl bg-md-error-container p-4 text-md-on-error-container"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-semibold">{activeErrorCopy.title}</p>
            <p className="text-xs leading-relaxed">{activeErrorCopy.description}</p>
            {errorState?.detail && (
              <p className="break-all font-mono text-[11px] opacity-85">{errorState.detail}</p>
            )}
          </div>
        </div>
      )}

      {!codePreview.valid && !activeErrorCopy && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl bg-md-error-container p-4 text-md-on-error-container"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-semibold">{t(`errorTitle_${codePreview.errorCode}`)}</p>
            <p className="text-xs leading-relaxed">{t(`errorDesc_${codePreview.errorCode}`)}</p>
          </div>
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        {/* Left Column: Dual Input Mode + Platform Settings */}
        <div className="space-y-4">
          <Card>
            <CardContent className="space-y-3 p-4 sm:p-5">
              <Label className="text-xs font-medium text-md-on-surface-variant">
                {t("modeLabel")}
              </Label>
              <SegmentedControl
                value={mode}
                onValueChange={(value) => updateMode(value as FaviconInputMode)}
                className="grid h-auto w-full grid-cols-2"
                aria-label={t("modeLabel")}
              >
                <SegmentedControlItem value="badge" className="gap-2 py-2">
                  <Type className="h-4 w-4" aria-hidden="true" />
                  <span>{t("modeBadge")}</span>
                </SegmentedControlItem>
                <SegmentedControlItem value="logo" className="gap-2 py-2">
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  <span>{t("modeLogo")}</span>
                </SegmentedControlItem>
              </SegmentedControl>
            </CardContent>
          </Card>

          {mode === "badge" ? (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("badgeDesignerTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Badge Text / Emoji Input (Primary Input in Badge Mode) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor={`${baseId}-badge-text`}>{t("badgeTextLabel")}</Label>
                    <Badge
                      variant={
                        graphemeCount === 0 || graphemeCount > FAVICON_LIMITS.maxBadgeGraphemes
                          ? "destructive"
                          : "secondary"
                      }
                    >
                      {t("badgeGraphemeCount").replace("{count}", String(graphemeCount))}
                    </Badge>
                  </div>
                  <Input
                    id={`${baseId}-badge-text`}
                    data-primary-input=""
                    maxLength={FAVICON_LIMITS.maxBadgeRawLength}
                    value={badgeOptions.text}
                    placeholder={t("badgeTextPlaceholder")}
                    onChange={(e) => updateBadgeOptions({ text: e.target.value })}
                    className="text-base font-semibold"
                  />
                </div>

                {/* One-click Presets */}
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-md-on-surface-variant">
                    {t("badgePresetsLabel")}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {BADGE_PRESETS.map((preset) => (
                      <Button
                        key={preset.id}
                        type="button"
                        size="sm"
                        variant={
                          badgeOptions.text === preset.badge.text &&
                          badgeOptions.bgColor === preset.badge.bgColor
                            ? "default"
                            : "outline"
                        }
                        className="h-auto px-2.5 py-1 text-xs"
                        onClick={() => applyBadgePreset(preset.id)}
                      >
                        {t(`preset_${preset.id}`)}
                      </Button>
                    ))}
                  </div>
                </div>

                {/* Font & Size Controls */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor={`${baseId}-font-family`}>{t("fontFamilyLabel")}</Label>
                    <Select
                      value={badgeOptions.fontFamily}
                      onValueChange={(v) =>
                        updateBadgeOptions({ fontFamily: v as BadgeFontFamilyId })
                      }
                    >
                      <SelectTrigger id={`${baseId}-font-family`} aria-label={t("fontFamilyLabel")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="sans">{t("font_sans")}</SelectItem>
                        <SelectItem value="serif">{t("font_serif")}</SelectItem>
                        <SelectItem value="mono">{t("font_mono")}</SelectItem>
                        <SelectItem value="rounded">{t("font_rounded")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={`${baseId}-font-weight`}>{t("fontWeightLabel")}</Label>
                    <Select
                      value={String(badgeOptions.fontWeight)}
                      onValueChange={(v) =>
                        updateBadgeOptions({ fontWeight: Number(v) as BadgeFontWeight })
                      }
                    >
                      <SelectTrigger id={`${baseId}-font-weight`} aria-label={t("fontWeightLabel")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="400">400 (Regular)</SelectItem>
                        <SelectItem value="600">600 (SemiBold)</SelectItem>
                        <SelectItem value="700">700 (Bold)</SelectItem>
                        <SelectItem value="800">800 (ExtraBold)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>
                      {t("fontSizeRatioLabel").replace("{pct}", String(badgeOptions.fontSizePct))}
                    </Label>
                    <Slider
                      min={30}
                      max={85}
                      step={1}
                      value={[badgeOptions.fontSizePct]}
                      aria-label={t("fontSizeRatioLabel").replace(
                        "{pct}",
                        String(badgeOptions.fontSizePct),
                      )}
                      onValueChange={([v]) => updateBadgeOptions({ fontSizePct: v })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>
                      {t("paddingLabel").replace("{pct}", String(badgeOptions.paddingPct))}
                    </Label>
                    <Slider
                      min={0}
                      max={35}
                      step={1}
                      value={[badgeOptions.paddingPct]}
                      aria-label={t("paddingLabel").replace(
                        "{pct}",
                        String(badgeOptions.paddingPct),
                      )}
                      onValueChange={([v]) => updateBadgeOptions({ paddingPct: v })}
                    />
                  </div>
                </div>

                {/* Background & Colors */}
                <div className="space-y-3">
                  <Label className="text-xs font-medium text-md-on-surface-variant">
                    {t("bgStyleLabel")}
                  </Label>
                  <SegmentedControl
                    value={badgeOptions.bgStyle}
                    onValueChange={(v) => updateBadgeOptions({ bgStyle: v as FaviconBgStyle })}
                    className="grid h-auto w-full grid-cols-3"
                    aria-label={t("bgStyleLabel")}
                  >
                    <SegmentedControlItem value="solid" className="py-1.5 text-xs">
                      {t("bgStyle_solid")}
                    </SegmentedControlItem>
                    <SegmentedControlItem value="gradient" className="py-1.5 text-xs">
                      {t("bgStyle_gradient")}
                    </SegmentedControlItem>
                    <SegmentedControlItem value="transparent" className="py-1.5 text-xs">
                      {t("bgStyle_transparent")}
                    </SegmentedControlItem>
                  </SegmentedControl>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <ColorInputRow
                      id={`${baseId}-badge-fg`}
                      label={t("textColorLabel")}
                      value={badgeOptions.textColor}
                      onChange={(hex) => updateBadgeOptions({ textColor: hex })}
                    />
                    {badgeOptions.bgStyle !== "transparent" && (
                      <ColorInputRow
                        id={`${baseId}-badge-bg1`}
                        label={t("bgColorLabel")}
                        value={badgeOptions.bgColor}
                        onChange={(hex) => updateBadgeOptions({ bgColor: hex })}
                      />
                    )}
                    {badgeOptions.bgStyle === "gradient" && (
                      <ColorInputRow
                        id={`${baseId}-badge-bg2`}
                        label={t("bgColorEndLabel")}
                        value={badgeOptions.bgColorEnd}
                        onChange={(hex) => updateBadgeOptions({ bgColorEnd: hex })}
                      />
                    )}
                  </div>

                  {badgeOptions.bgStyle === "gradient" && (
                    <div className="space-y-2">
                      <Label>
                        {t("gradientAngleLabel").replace(
                          "{deg}",
                          String(badgeOptions.gradientAngleDeg),
                        )}
                      </Label>
                      <Slider
                        min={0}
                        max={315}
                        step={45}
                        value={[badgeOptions.gradientAngleDeg]}
                        aria-label={t("gradientAngleLabel").replace(
                          "{deg}",
                          String(badgeOptions.gradientAngleDeg),
                        )}
                        onValueChange={([v]) => updateBadgeOptions({ gradientAngleDeg: v })}
                      />
                    </div>
                  )}
                </div>

                {/* Shape & Corner Radius */}
                <div className="space-y-3">
                  <Label className="text-xs font-medium text-md-on-surface-variant">
                    {t("shapeLabel")}
                  </Label>
                  <SegmentedControl
                    value={badgeOptions.shape}
                    onValueChange={(v) => {
                      const shape = v as FaviconShapePreset
                      updateBadgeOptions({
                        shape,
                        cornerRadiusPct: resolveCornerRadiusPct(
                          shape,
                          badgeOptions.cornerRadiusPct,
                        ),
                      })
                    }}
                    className="grid h-auto w-full grid-cols-4"
                    aria-label={t("shapeLabel")}
                  >
                    <SegmentedControlItem value="square" className="py-1.5 text-xs">
                      {t("shape_square")}
                    </SegmentedControlItem>
                    <SegmentedControlItem value="rounded" className="py-1.5 text-xs">
                      {t("shape_rounded")}
                    </SegmentedControlItem>
                    <SegmentedControlItem value="circle" className="py-1.5 text-xs">
                      {t("shape_circle")}
                    </SegmentedControlItem>
                    <SegmentedControlItem value="custom" className="py-1.5 text-xs">
                      {t("shape_custom")}
                    </SegmentedControlItem>
                  </SegmentedControl>

                  <div className="space-y-2">
                    <Label>
                      {t("cornerRadiusLabel").replace(
                        "{pct}",
                        String(
                          resolveCornerRadiusPct(
                            badgeOptions.shape,
                            badgeOptions.cornerRadiusPct,
                          ),
                        ),
                      )}
                    </Label>
                    <Slider
                      min={0}
                      max={50}
                      step={1}
                      value={[
                        resolveCornerRadiusPct(
                          badgeOptions.shape,
                          badgeOptions.cornerRadiusPct,
                        ),
                      ]}
                      aria-label={t("cornerRadiusLabel").replace(
                        "{pct}",
                        String(
                          resolveCornerRadiusPct(
                            badgeOptions.shape,
                            badgeOptions.cornerRadiusPct,
                          ),
                        ),
                      )}
                      onValueChange={([v]) =>
                        updateBadgeOptions({ shape: "custom", cornerRadiusPct: v })
                      }
                    />
                  </div>
                </div>

                {/* Adaptive Light/Dark SVG Settings */}
                <div className="space-y-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor={`${baseId}-badge-svg-switch`} className="text-xs font-medium">
                      {t("includeSvgBadgeLabel")}
                    </Label>
                    <Switch
                      id={`${baseId}-badge-svg-switch`}
                      checked={badgeOptions.includeSvg}
                      onCheckedChange={(checked) => updateBadgeOptions({ includeSvg: checked })}
                    />
                  </div>

                  {badgeOptions.includeSvg && (
                    <>
                      <div className="flex items-center justify-between gap-3">
                        <Label
                          htmlFor={`${baseId}-badge-dark-svg-switch`}
                          className="text-xs text-md-on-surface-variant"
                        >
                          {t("adaptiveSvgDarkLabel")}
                        </Label>
                        <Switch
                          id={`${baseId}-badge-dark-svg-switch`}
                          checked={badgeOptions.adaptiveSvgDarkMode}
                          onCheckedChange={(checked) =>
                            updateBadgeOptions({ adaptiveSvgDarkMode: checked })
                          }
                        />
                      </div>

                      {badgeOptions.adaptiveSvgDarkMode && (
                        <div className="grid gap-3 pt-1 sm:grid-cols-3">
                          <ColorInputRow
                            id={`${baseId}-dark-fg`}
                            label={t("darkTextColorLabel")}
                            value={badgeOptions.darkTextColor}
                            onChange={(hex) => updateBadgeOptions({ darkTextColor: hex })}
                          />
                          {badgeOptions.bgStyle !== "transparent" && (
                            <ColorInputRow
                              id={`${baseId}-dark-bg1`}
                              label={t("darkBgColorLabel")}
                              value={badgeOptions.darkBgColor}
                              onChange={(hex) => updateBadgeOptions({ darkBgColor: hex })}
                            />
                          )}
                          {badgeOptions.bgStyle === "gradient" && (
                            <ColorInputRow
                              id={`${baseId}-dark-bg2`}
                              label={t("darkBgColorEndLabel")}
                              value={badgeOptions.darkBgColorEnd}
                              onChange={(hex) => updateBadgeOptions({ darkBgColorEnd: hex })}
                            />
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">{t("logoUploadTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <FileDropZone
                    accept={LOGO_ACCEPT}
                    maxBytes={FAVICON_LIMITS.maxInputBytes}
                    title={t("logoDropTitle")}
                    hint={t("logoDropHint")}
                    icon={
                      <ImagePlus
                        className="mx-auto mb-3 h-10 w-10 text-md-on-surface-variant"
                        aria-hidden="true"
                      />
                    }
                    onFiles={(files) => {
                      if (files[0]) void handleLoadLogoFile(files[0])
                    }}
                  >
                    {logoSource
                      ? (browse) => (
                          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3.5">
                            <div className="min-w-0 space-y-1">
                              <p className="truncate font-mono text-sm font-semibold text-md-on-surface">
                                {logoSource.file.name}
                              </p>
                              <p className="text-xs text-md-on-surface-variant">
                                {t("logoSourceMeta")
                                  .replace("{format}", logoSource.format.toUpperCase())
                                  .replace("{width}", String(logoSource.width))
                                  .replace("{height}", String(logoSource.height))
                                  .replace("{size}", formatBytes(logoSource.file.size))}
                              </p>
                              {logoSource.format === "svg" && (
                                <Badge variant="secondary" className="gap-1 text-[11px]">
                                  <ShieldCheck
                                    className="h-3 w-3 text-md-primary"
                                    aria-hidden="true"
                                  />
                                  {t("svgSanitizedBadge")}
                                </Badge>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <Button type="button" variant="outline" size="sm" onClick={browse}>
                                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                                {t("replaceLogo")}
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  supersedeActiveTask()
                                  invalidateGeneratedOutputs()
                                  setLogoSource(null)
                                  setErrorState(null)
                                  setCancelledMessage(false)
                                }}
                              >
                                <Trash2 className="h-4 w-4" aria-hidden="true" />
                                {t("clearLogo")}
                              </Button>
                            </div>
                          </div>
                        )
                      : undefined}
                  </FileDropZone>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-md-on-surface-variant">{t("svgCleanNote")}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isRunning}
                      onClick={handleLoadSampleSvg}
                    >
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                      {t("loadSampleSvg")}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">{t("logoFrameTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <SegmentedControl
                    value={logoFrameOptions.bgStyle}
                    onValueChange={(v) =>
                      updateLogoFrameOptions({ bgStyle: v as FaviconBgStyle })
                    }
                    className="grid h-auto w-full grid-cols-3"
                    aria-label={t("bgStyleLabel")}
                  >
                    <SegmentedControlItem value="transparent" className="py-1.5 text-xs">
                      {t("bgStyle_transparent")}
                    </SegmentedControlItem>
                    <SegmentedControlItem value="solid" className="py-1.5 text-xs">
                      {t("bgStyle_solid")}
                    </SegmentedControlItem>
                    <SegmentedControlItem value="gradient" className="py-1.5 text-xs">
                      {t("bgStyle_gradient")}
                    </SegmentedControlItem>
                  </SegmentedControl>

                  {logoFrameOptions.bgStyle !== "transparent" && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <ColorInputRow
                        id={`${baseId}-logo-bg1`}
                        label={t("bgColorLabel")}
                        value={logoFrameOptions.bgColor}
                        onChange={(hex) => updateLogoFrameOptions({ bgColor: hex })}
                      />
                      {logoFrameOptions.bgStyle === "gradient" && (
                        <ColorInputRow
                          id={`${baseId}-logo-bg2`}
                          label={t("bgColorEndLabel")}
                          value={logoFrameOptions.bgColorEnd}
                          onChange={(hex) => updateLogoFrameOptions({ bgColorEnd: hex })}
                        />
                      )}
                    </div>
                  )}

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label>
                        {t("paddingLabel").replace("{pct}", String(logoFrameOptions.paddingPct))}
                      </Label>
                      <Slider
                        min={0}
                        max={35}
                        step={1}
                        value={[logoFrameOptions.paddingPct]}
                        aria-label={t("paddingLabel").replace(
                          "{pct}",
                          String(logoFrameOptions.paddingPct),
                        )}
                        onValueChange={([v]) => updateLogoFrameOptions({ paddingPct: v })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>
                        {t("cornerRadiusLabel").replace(
                          "{pct}",
                          String(
                            resolveCornerRadiusPct(
                              logoFrameOptions.shape,
                              logoFrameOptions.cornerRadiusPct,
                            ),
                          ),
                        )}
                      </Label>
                      <Slider
                        min={0}
                        max={50}
                        step={1}
                        value={[
                          resolveCornerRadiusPct(
                            logoFrameOptions.shape,
                            logoFrameOptions.cornerRadiusPct,
                          ),
                        ]}
                        aria-label={t("cornerRadiusLabel").replace(
                          "{pct}",
                          String(
                            resolveCornerRadiusPct(
                              logoFrameOptions.shape,
                              logoFrameOptions.cornerRadiusPct,
                            ),
                          ),
                        )}
                        onValueChange={([v]) =>
                          updateLogoFrameOptions({ shape: "custom", cornerRadiusPct: v })
                        }
                      />
                    </div>
                  </div>

                  {logoSource?.format === "svg" && (
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-md-outline-variant bg-md-surface-container-low px-3.5 py-2.5">
                      <Label htmlFor={`${baseId}-logo-svg-switch`} className="text-xs font-medium">
                        {t("includeSvgLogoLabel")}
                      </Label>
                      <Switch
                        id={`${baseId}-logo-svg-switch`}
                        checked={logoFrameOptions.includeSvg}
                        onCheckedChange={(checked) =>
                          updateLogoFrameOptions({ includeSvg: checked })
                        }
                      />
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {/* ICO Layers, Apple Touch & Maskable Settings */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{t("platformSettingsTitle")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* ICO Layer Checkboxes */}
              <div className="space-y-2">
                <Label>{t("icoLayersLabel")}</Label>
                <div className="grid grid-cols-3 gap-2">
                  {ICO_AVAILABLE_SIZES.map((size) => {
                    const checked = platformOptions.icoSizes.includes(size)
                    const checkId = `${baseId}-ico-${size}`
                    return (
                      <label
                        key={size}
                        htmlFor={checkId}
                        className="flex cursor-pointer items-center gap-2 rounded-xl border border-md-outline-variant bg-md-surface-container-low px-3 py-2 text-xs font-medium text-md-on-surface hover:bg-md-surface-container"
                      >
                        <Checkbox
                          id={checkId}
                          checked={checked}
                          onCheckedChange={() => toggleIcoSize(size)}
                        />
                        <span className="font-mono">
                          {size}×{size}
                        </span>
                      </label>
                    )
                  })}
                </div>
                <p className="text-xs text-md-on-surface-variant">{t("icoLayersHint")}</p>
              </div>

              {/* Apple Touch Icon Settings */}
              <div className="space-y-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-md-on-surface">
                    {t("appleSettingsTitle")}
                  </span>
                  {mode === "badge" && badgeOptions.bgStyle !== "transparent" && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[11px]"
                      onClick={() =>
                        updatePlatformOptions({
                          appleBackgroundColor: badgeOptions.bgColor,
                          maskableBackgroundColor: badgeOptions.bgColor,
                        })
                      }
                    >
                      {t("syncColorsFromBadge")}
                    </Button>
                  )}
                </div>
                <p className="text-xs text-md-on-surface-variant">{t("appleSettingsHint")}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <ColorInputRow
                    id={`${baseId}-apple-bg`}
                    label={t("appleBgLabel")}
                    value={platformOptions.appleBackgroundColor}
                    onChange={(hex) => updatePlatformOptions({ appleBackgroundColor: hex })}
                  />
                  <div className="space-y-2">
                    <Label>
                      {t("applePaddingLabel").replace(
                        "{pct}",
                        String(platformOptions.applePaddingPct),
                      )}
                    </Label>
                    <Slider
                      min={0}
                      max={30}
                      step={1}
                      value={[platformOptions.applePaddingPct]}
                      aria-label={t("applePaddingLabel").replace(
                        "{pct}",
                        String(platformOptions.applePaddingPct),
                      )}
                      onValueChange={([v]) => updatePlatformOptions({ applePaddingPct: v })}
                    />
                  </div>
                </div>
              </div>

              {/* Maskable PWA Icon Settings */}
              <div className="space-y-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3.5">
                <span className="block text-xs font-semibold text-md-on-surface">
                  {t("maskableSettingsTitle")}
                </span>
                <div className="grid gap-3 sm:grid-cols-2">
                  <ColorInputRow
                    id={`${baseId}-maskable-bg`}
                    label={t("maskableBgLabel")}
                    value={platformOptions.maskableBackgroundColor}
                    onChange={(hex) => updatePlatformOptions({ maskableBackgroundColor: hex })}
                  />
                  <div className="space-y-2">
                    <Label>
                      {t("maskablePaddingLabel").replace(
                        "{pct}",
                        String(platformOptions.maskablePaddingPct),
                      )}
                    </Label>
                    <Slider
                      min={10}
                      max={30}
                      step={1}
                      value={[platformOptions.maskablePaddingPct]}
                      aria-label={t("maskablePaddingLabel").replace(
                        "{pct}",
                        String(platformOptions.maskablePaddingPct),
                      )}
                      onValueChange={([v]) => updatePlatformOptions({ maskablePaddingPct: v })}
                    />
                  </div>
                </div>
              </div>

              {/* Generate Primary CTA */}
              <Button
                type="button"
                size="lg"
                disabled={!canGenerate}
                onClick={() => void handleGeneratePack()}
                className="w-full gap-2"
              >
                {runningTask === "generate" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                )}
                {pack ? t("regeneratePack") : t("generatePack")}
              </Button>
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Live Browser Tab & Platform Preview + Generated Assets + Code */}
        <div className="space-y-4">
          {/* Live Browser Tab & Platform Grid Preview */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Eye className="h-4 w-4 text-md-primary" aria-hidden="true" />
                  {t("previewPanelTitle")}
                </CardTitle>
                <div className="flex items-center gap-2">
                  <Label
                    htmlFor={`${baseId}-maskable-guide-switch`}
                    className="text-xs text-md-on-surface-variant"
                  >
                    {t("toggleMaskableGuide")}
                  </Label>
                  <Switch
                    id={`${baseId}-maskable-guide-switch`}
                    checked={showMaskableGuide}
                    onCheckedChange={setShowMaskableGuide}
                  />
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              {/* Realistic Light & Dark Browser Tab Previews (explicit browser chrome simulation inside M3 frame) */}
              <div className="grid gap-3 sm:grid-cols-2">
                {/* Light Browser Tab Simulation */}
                <div className="overflow-hidden rounded-2xl border border-md-outline-variant bg-[#dee1e6] p-2 pb-0">
                  <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] font-medium text-[#3c4043]">
                    <span className="inline-flex items-center gap-1">
                      <Sun className="h-3 w-3" aria-hidden="true" />
                      {t("browserLightLabel")}
                    </span>
                    <span className="flex gap-1">
                      <span className="h-2 w-2 rounded-full bg-[#ff5f57]" />
                      <span className="h-2 w-2 rounded-full bg-[#febc2e]" />
                      <span className="h-2 w-2 rounded-full bg-[#28c840]" />
                    </span>
                  </div>
                  <div className="flex items-end gap-1 pt-1">
                    <div className="flex max-w-[85%] items-center gap-2 rounded-t-xl bg-[#ffffff] px-3 py-2 text-[#202124] shadow-sm">
                      <FaviconLivePreviewCanvas
                        mode={mode}
                        variant="standard"
                        size={32}
                        badgeOptions={badgeOptions}
                        logoSource={logoSource}
                        logoFrameOptions={logoFrameOptions}
                        platformOptions={platformOptions}
                        ariaLabel={t("browserLightLabel")}
                        className="h-4 w-4 shrink-0 rounded-sm"
                      />
                      <span className="truncate text-xs font-medium">
                        {manifestOptions.appName.trim() || "My Web App"}
                      </span>
                      <span className="ml-1 text-xs opacity-50">×</span>
                    </div>
                  </div>
                  <div className="border-t border-[#e5e7eb] bg-[#ffffff] px-3 py-1.5 font-mono text-[11px] text-[#5f6368]">
                    https://example.com
                  </div>
                </div>

                {/* Dark Browser Tab Simulation */}
                <div className="overflow-hidden rounded-2xl border border-md-outline-variant bg-[#202124] p-2 pb-0">
                  <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] font-medium text-[#bdc1c6]">
                    <span className="inline-flex items-center gap-1">
                      <Moon className="h-3 w-3" aria-hidden="true" />
                      {t("browserDarkLabel")}
                    </span>
                    <span className="flex gap-1">
                      <span className="h-2 w-2 rounded-full bg-[#ff5f57]" />
                      <span className="h-2 w-2 rounded-full bg-[#febc2e]" />
                      <span className="h-2 w-2 rounded-full bg-[#28c840]" />
                    </span>
                  </div>
                  <div className="flex items-end gap-1 pt-1">
                    <div className="flex max-w-[85%] items-center gap-2 rounded-t-xl bg-[#35363a] px-3 py-2 text-[#f1f3f4] shadow-sm">
                      <FaviconLivePreviewCanvas
                        mode={mode}
                        variant="dark-tab"
                        size={32}
                        badgeOptions={badgeOptions}
                        logoSource={logoSource}
                        logoFrameOptions={logoFrameOptions}
                        platformOptions={platformOptions}
                        ariaLabel={t("browserDarkLabel")}
                        className="h-4 w-4 shrink-0 rounded-sm"
                      />
                      <span className="truncate text-xs font-medium">
                        {manifestOptions.appName.trim() || "My Web App"}
                      </span>
                      <span className="ml-1 text-xs opacity-50">×</span>
                    </div>
                  </div>
                  <div className="border-t border-[#3c4043] bg-[#35363a] px-3 py-1.5 font-mono text-[11px] text-[#9aa0a6]">
                    https://example.com
                  </div>
                </div>
              </div>

              {/* Platform Icon Grid + Maskable 80% Safe Zone Preview */}
              <div className="space-y-2.5">
                <span className="text-xs font-medium text-md-on-surface-variant">
                  {t("platformGridTitle")}
                </span>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {/* 32x32 Standard */}
                  <div className="flex flex-col items-center gap-2 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3">
                    <div
                      style={CHECKERBOARD_STYLE}
                      className="flex h-16 w-16 items-center justify-center rounded-xl border border-md-outline-variant p-2"
                    >
                      <FaviconLivePreviewCanvas
                        mode={mode}
                        variant="standard"
                        size={64}
                        badgeOptions={badgeOptions}
                        logoSource={logoSource}
                        logoFrameOptions={logoFrameOptions}
                        platformOptions={platformOptions}
                        ariaLabel={t("previewStandard32")}
                        className="h-8 w-8"
                      />
                    </div>
                    <span className="text-center text-[11px] font-medium text-md-on-surface-variant">
                      {t("previewStandard32")}
                    </span>
                  </div>

                  {/* 180x180 Apple Touch */}
                  <div className="flex flex-col items-center gap-2 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3">
                    <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-[18px] border border-md-outline-variant shadow-sm">
                      <FaviconLivePreviewCanvas
                        mode={mode}
                        variant="apple"
                        size={180}
                        badgeOptions={badgeOptions}
                        logoSource={logoSource}
                        logoFrameOptions={logoFrameOptions}
                        platformOptions={platformOptions}
                        ariaLabel={t("previewApple180")}
                        className="h-full w-full"
                      />
                    </div>
                    <span className="text-center text-[11px] font-medium text-md-on-surface-variant">
                      {t("previewApple180")}
                    </span>
                  </div>

                  {/* 192x192 PWA */}
                  <div className="flex flex-col items-center gap-2 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3">
                    <div
                      style={CHECKERBOARD_STYLE}
                      className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl border border-md-outline-variant"
                    >
                      <FaviconLivePreviewCanvas
                        mode={mode}
                        variant="standard"
                        size={192}
                        badgeOptions={badgeOptions}
                        logoSource={logoSource}
                        logoFrameOptions={logoFrameOptions}
                        platformOptions={platformOptions}
                        ariaLabel={t("previewPwa192")}
                        className="h-full w-full"
                      />
                    </div>
                    <span className="text-center text-[11px] font-medium text-md-on-surface-variant">
                      {t("previewPwa192")}
                    </span>
                  </div>

                  {/* 512x512 Maskable with 80% Circular Safe Zone Guide */}
                  <div className="flex flex-col items-center gap-2 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3">
                    <div className="relative h-16 w-16 overflow-hidden rounded-xl border border-md-outline-variant">
                      <FaviconLivePreviewCanvas
                        mode={mode}
                        variant="maskable"
                        size={192}
                        badgeOptions={badgeOptions}
                        logoSource={logoSource}
                        logoFrameOptions={logoFrameOptions}
                        platformOptions={platformOptions}
                        ariaLabel={t("previewMaskable512")}
                        className="h-full w-full"
                      />
                      {showMaskableGuide && (
                        <div
                          data-testid="maskable-safe-zone-overlay"
                          aria-label={t("maskableLegend")}
                          className="pointer-events-none absolute inset-0 flex items-center justify-center"
                          style={{
                            background:
                              "radial-gradient(circle, transparent 56%, rgba(15, 23, 42, 0.45) 57%)",
                          }}
                        >
                          <div className="h-[80%] w-[80%] rounded-full border-2 border-dashed border-white/95 shadow-sm" />
                        </div>
                      )}
                    </div>
                    <span className="text-center text-[11px] font-medium text-md-on-surface-variant">
                      {t("previewMaskable512")}
                      {showMaskableGuide ? ` · ${t("maskableLegend")}` : ""}
                    </span>
                  </div>
                </div>
                {showMaskableGuide && (
                  <p className="text-xs text-md-on-surface-variant">{t("maskableSafeZoneHint")}</p>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Generated Assets & Binary Audit Card */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base">{t("resultsPanelTitle")}</CardTitle>
                {pack && (
                  <div className="flex flex-wrap items-center gap-2">
                    {zipFile ? (
                      <FileDownloadButton
                        file={zipFile}
                        label={t("downloadAllZip")}
                        ariaLabel={t("downloadAllZip")}
                        variant="default"
                      />
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        disabled={isRunning}
                        onClick={() => void handlePackZip()}
                      >
                        <FileArchive className="h-4 w-4" aria-hidden="true" />
                        {t("downloadAllZip")}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {!pack ? (
                <p className="rounded-2xl border border-dashed border-md-outline-variant bg-md-surface-container-low p-5 text-center text-sm text-md-on-surface-variant">
                  {t("resultsEmptyHint")}
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary" className="gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 text-md-primary" aria-hidden="true" />
                      {t("resultSummaryBadge")
                        .replace("{count}", String(pack.assets.length))
                        .replace("{ms}", String(pack.elapsedMs))}
                    </Badge>
                    <Badge variant="outline">
                      {t("icoVerifiedBadge").replace("{layers}", String(pack.icoArchive.count))}
                    </Badge>
                    <Badge variant="outline">
                      {t("steppedDownsampleBadge").replace(
                        "{steps}",
                        String(pack.downsampleStepsSummary.to16),
                      )}
                    </Badge>
                  </div>

                  <div className="space-y-2.5">
                    {pack.assets.map((asset) => (
                      <div
                        key={asset.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <AssetThumbnail asset={asset} />
                          <div className="min-w-0">
                            <p className="truncate font-mono text-sm font-semibold text-md-on-surface">
                              {asset.name}
                            </p>
                            <p className="text-xs text-md-on-surface-variant">
                              {asset.sizeLabel} · {formatBytes(asset.file.size)}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {asset.kind === "png" && (
                            <CopyImageButton image={() => asset.file} size="sm" />
                          )}
                          <FileDownloadButton
                            file={asset.file}
                            label={t("downloadItem")}
                            ariaLabel={`${t("downloadItem")} ${asset.name}`}
                          />
                          {asset.kind !== "manifest" && (
                            <SendToMenu
                              value={asset.file}
                              filename={asset.name}
                              source={`${t("sendAssetPrefix")} · ${asset.name}`}
                              compact
                            />
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {/* HTML <link> / <meta> & site.webmanifest Configuration */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{t("codeSectionTitle")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-app-name`}>{t("appNameLabel")}</Label>
                  <Input
                    id={`${baseId}-app-name`}
                    data-primary-input={mode === "logo" ? "" : undefined}
                    maxLength={FAVICON_LIMITS.maxAppNameLength}
                    value={manifestOptions.appName}
                    placeholder={t("appNamePlaceholder")}
                    onChange={(e) => updateManifestOptions({ appName: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-short-name`}>{t("shortNameLabel")}</Label>
                  <Input
                    id={`${baseId}-short-name`}
                    maxLength={FAVICON_LIMITS.maxShortNameLength}
                    value={manifestOptions.shortName}
                    placeholder={t("shortNamePlaceholder")}
                    onChange={(e) => updateManifestOptions({ shortName: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <ColorInputRow
                  id={`${baseId}-theme-color`}
                  label={t("themeColorLabel")}
                  value={manifestOptions.themeColor}
                  onChange={(hex) => updateManifestOptions({ themeColor: hex })}
                />
                <ColorInputRow
                  id={`${baseId}-manifest-bg-color`}
                  label={t("manifestBgColorLabel")}
                  value={manifestOptions.backgroundColor}
                  onChange={(hex) => updateManifestOptions({ backgroundColor: hex })}
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor={`${baseId}-path-prefix`}>{t("pathPrefixLabel")}</Label>
                    <div className="flex gap-1">
                      <Button
                        type="button"
                        variant={manifestOptions.pathPrefix === "/" ? "secondary" : "ghost"}
                        size="sm"
                        className="h-6 px-2 font-mono text-[11px]"
                        onClick={() => updateManifestOptions({ pathPrefix: "/" })}
                      >
                        /
                      </Button>
                      <Button
                        type="button"
                        variant={manifestOptions.pathPrefix === "/icons/" ? "secondary" : "ghost"}
                        size="sm"
                        className="h-6 px-2 font-mono text-[11px]"
                        onClick={() => updateManifestOptions({ pathPrefix: "/icons/" })}
                      >
                        /icons/
                      </Button>
                    </div>
                  </div>
                  <Input
                    id={`${baseId}-path-prefix`}
                    maxLength={FAVICON_LIMITS.maxPathPrefixLength}
                    value={manifestOptions.pathPrefix}
                    placeholder={t("pathPrefixPlaceholder")}
                    onChange={(e) => updateManifestOptions({ pathPrefix: e.target.value })}
                    className="font-mono text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-manifest-name`}>{t("manifestFilenameLabel")}</Label>
                  <Select
                    value={manifestOptions.manifestFilename}
                    onValueChange={(v) =>
                      updateManifestOptions({ manifestFilename: v as ManifestFilename })
                    }
                  >
                    <SelectTrigger
                      id={`${baseId}-manifest-name`}
                      aria-label={t("manifestFilenameLabel")}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="site.webmanifest">site.webmanifest</SelectItem>
                      <SelectItem value="manifest.webmanifest">manifest.webmanifest</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <Tabs
                value={codeTab}
                onValueChange={(v) => setCodeTab(v as "html" | "manifest")}
                className="w-full"
              >
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="html">{t("codeTabHtml")}</TabsTrigger>
                  <TabsTrigger value="manifest">{t("codeTabManifest")}</TabsTrigger>
                </TabsList>

                <TabsContent value="html" className="mt-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!codePreview.valid}
                      onClick={() => void handleCopySnippet("html", codePreview.html)}
                    >
                      {copiedKey === "html" ? (
                        <Check className="h-4 w-4 text-md-primary" aria-hidden="true" />
                      ) : (
                        <Copy className="h-4 w-4" aria-hidden="true" />
                      )}
                      {copiedKey === "html" ? t("copiedCode") : t("copyCode")}
                    </Button>
                    <SendToMenu
                      value={codePreview.html}
                      source={t("sendHtmlSource")}
                      disabled={!codePreview.valid}
                    />
                  </div>
                  <pre className="overflow-x-auto rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3.5 font-mono text-xs leading-relaxed text-md-on-surface">
                    <code>{codePreview.html}</code>
                  </pre>
                </TabsContent>

                <TabsContent value="manifest" className="mt-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!codePreview.valid}
                      onClick={() => void handleCopySnippet("manifest", codePreview.manifestJson)}
                    >
                      {copiedKey === "manifest" ? (
                        <Check className="h-4 w-4 text-md-primary" aria-hidden="true" />
                      ) : (
                        <Copy className="h-4 w-4" aria-hidden="true" />
                      )}
                      {copiedKey === "manifest" ? t("copiedCode") : t("copyCode")}
                    </Button>
                    {manifestDownloadFile && (
                      <FileDownloadButton
                        file={manifestDownloadFile}
                        label={t("downloadItem")}
                        ariaLabel={`${t("downloadItem")} ${manifestDownloadFile.name}`}
                      />
                    )}
                    <SendToMenu
                      value={codePreview.manifestJson}
                      source={t("sendManifestSource")}
                      disabled={!codePreview.valid}
                    />
                  </div>
                  <pre className="overflow-x-auto rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3.5 font-mono text-xs leading-relaxed text-md-on-surface">
                    <code>{codePreview.manifestJson}</code>
                  </pre>
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
