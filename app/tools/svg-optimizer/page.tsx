"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Check,
  ClipboardPaste,
  Code2,
  Copy,
  Download,
  FileCode2,
  ImageDown,
  Link2,
  Loader2,
  Lock,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useObjectUrl } from "@/hooks/use-object-url"
import { usePasteFiles } from "@/hooks/use-paste-files"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import { transferText } from "@/lib/tool-transfer"
import { zhSvgOptimizer } from "@/lib/translations/zh-namespaces/svgOptimizer"
import {
  DEFAULT_SVG_COMPONENT_OPTIONS,
  DEFAULT_SVG_OPTIMIZE_OPTIONS,
  SVG_OPTIMIZE_PRESETS,
  SVG_OPTIMIZER_LIMITS,
  SVG_PLUGIN_TOGGLE_KEYS,
  SVG_SAMPLES,
  decodeSvgDataUri,
  encodeSvgDataUri,
  formatSvgBytes,
  getUtf8ByteLength,
  inspectSvgDimensions,
  isValidComponentName,
  makeOptimizedSvgFilename,
  suggestComponentName,
  SvgOptimizerError,
  transpileSvgToComponent,
  validateRasterDimensions,
  validateSvgInput,
  type ComponentFramework,
  type SvgComponentOptions,
  type SvgOptimizeOptions,
  type SvgOptimizePreset,
  type SvgOptimizeResult,
  type SvgOptimizerErrorCode,
  type SvgPluginToggleKey,
  type SvgSampleId,
} from "@/lib/svg-optimizer-tools"
import {
  optimizeSvg,
  rasterizeSvgToFile,
  sanitizeSvgForPreview,
  type RasterExportFormat,
  type RasterExportResult,
} from "@/lib/svg-optimizer-client"

const SURFACE_CARD =
  "rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)]"

const CHECKER_STYLE: React.CSSProperties = {
  backgroundColor: "var(--md-sys-color-surface-container-lowest)",
  backgroundImage:
    "conic-gradient(color-mix(in srgb, var(--md-sys-color-outline) 18%, transparent) 25%, transparent 0 50%, color-mix(in srgb, var(--md-sys-color-outline) 18%, transparent) 0 75%, transparent 0)",
  backgroundSize: "20px 20px",
}

type PreviewViewMode = "optimized" | "side" | "slider"
type PreviewBgMode = "checker" | "light" | "dark"
type RasterScalePreset = "1" | "2" | "3" | "custom"

function readBlobText(blob: Blob): Promise<string> {
  if (typeof blob.text === "function") {
    return blob.text()
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ""))
    reader.onerror = () => reject(new Error("Failed to read file"))
    reader.readAsText(blob)
  })
}

function triggerDownloadFile(file: File): void {
  const url = URL.createObjectURL(file)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = file.name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function triggerDownloadText(content: string, filename: string, mime: string): void {
  const file = new File([content], filename, { type: mime })
  triggerDownloadFile(file)
}

function previewCanvasStyle(bg: PreviewBgMode): React.CSSProperties {
  if (bg === "light") return { backgroundColor: "#ffffff" }
  if (bg === "dark") return { backgroundColor: "#141815" }
  return CHECKER_STYLE
}

export default function SvgOptimizerPage() {
  const tRaw = useTranslations("svgOptimizer", zhSvgOptimizer)
  const t = useCallback(
    (key: string, params?: Record<string, string | number>) => {
      let text = tRaw(key)
      if (params) {
        for (const [k, v] of Object.entries(params)) {
          text = text.replaceAll(`{${k}}`, String(v))
        }
      }
      return text
    },
    [tRaw],
  )
  const { toast } = useToast()

  // Input source state
  const [rawSvg, setRawSvg] = useState<string>(SVG_SAMPLES.icon.svg)
  const [sourceFilename, setSourceFilename] = useState<string>(SVG_SAMPLES.icon.filename)
  const [isDragging, setIsDragging] = useState(false)

  // SVGO optimization state
  const [activePreset, setActivePreset] = useState<SvgOptimizePreset | "custom">("balanced")
  const [options, setOptions] = useState<SvgOptimizeOptions>(DEFAULT_SVG_OPTIMIZE_OPTIONS)
  const [optResult, setOptResult] = useState<SvgOptimizeResult | null>(null)
  const [optimizing, setOptimizing] = useState(false)
  const [optProgress, setOptProgress] = useState(0)
  const [errorCode, setErrorCode] = useState<SvgOptimizerErrorCode | null>(null)
  const [cancelledNotice, setCancelledNotice] = useState(false)

  // Safe DOMPurify preview state (stored as Blob files for isolated <img> rendering)
  const [origPreviewFile, setOrigPreviewFile] = useState<File | null>(null)
  const [optPreviewFile, setOptPreviewFile] = useState<File | null>(null)
  const [sanitizedCount, setSanitizedCount] = useState(0)

  // Preview UI controls
  const [viewMode, setViewMode] = useState<PreviewViewMode>("side")
  const [bgMode, setBgMode] = useState<PreviewBgMode>("checker")
  const [zoomPct, setZoomPct] = useState<number>(100)
  const [sliderPos, setSliderPos] = useState<number>(50)

  // Component transpiler controls
  const [componentOptions, setComponentOptions] = useState<SvgComponentOptions>({
    ...DEFAULT_SVG_COMPONENT_OPTIONS,
    componentName: SVG_SAMPLES.icon.componentName,
  })

  // Multi-scale raster export controls
  const [rasterFormat, setRasterFormat] = useState<RasterExportFormat>("png")
  const [rasterScale, setRasterScale] = useState<RasterScalePreset>("2")
  const [customWidth, setCustomWidth] = useState<string>("256")
  const [customHeight, setCustomHeight] = useState<string>("256")
  const [lockAspect, setLockAspect] = useState<boolean>(true)
  const [webpQuality, setWebpQuality] = useState<number>(92)
  const [rasterExporting, setRasterExporting] = useState(false)
  const [rasterError, setRasterError] = useState<SvgOptimizerErrorCode | null>(null)
  const [rasterResult, setRasterResult] = useState<RasterExportResult | null>(null)

  // Copy feedback
  const [copiedId, setCopiedId] = useState<string | null>(null)

  // Concurrency & race-condition refs
  const fileInputRef = useRef<HTMLInputElement>(null)
  const optSeqRef = useRef(0)
  const optAbortRef = useRef<AbortController | null>(null)
  const previewSeqRef = useRef(0)
  const rasterSeqRef = useRef(0)
  const rasterAbortRef = useRef<AbortController | null>(null)
  const inputReadSeqRef = useRef(0)

  const origPreviewUrl = useObjectUrl(origPreviewFile)
  const optPreviewUrl = useObjectUrl(optPreviewFile)
  const rasterPreviewUrl = useObjectUrl(rasterResult?.file ?? null)

  // Cleanup all active async operations on unmount
  useEffect(() => {
    const optSeq = optSeqRef
    const previewSeq = previewSeqRef
    const rasterSeq = rasterSeqRef
    const inputReadSeq = inputReadSeqRef
    const optAbort = optAbortRef
    const rasterAbort = rasterAbortRef
    return () => {
      optSeq.current += 1
      previewSeq.current += 1
      rasterSeq.current += 1
      inputReadSeq.current += 1
      optAbort.current?.abort()
      rasterAbort.current?.abort()
    }
  }, [])

  const clearStaleRaster = useCallback(() => {
    rasterSeqRef.current++
    rasterAbortRef.current?.abort()
    rasterAbortRef.current = null
    setRasterExporting(false)
    setRasterResult(null)
    setRasterError(null)
  }, [])

  const invalidateOptimization = useCallback(() => {
    optSeqRef.current++
    previewSeqRef.current++
    optAbortRef.current?.abort()
    optAbortRef.current = null
    clearStaleRaster()
    setOptResult(null)
    setOrigPreviewFile(null)
    setOptPreviewFile(null)
    setSanitizedCount(0)
    setOptimizing(false)
    setOptProgress(0)
  }, [clearStaleRaster])

  const executeOptimize = useCallback(
    async (svgSource: string, nextOptions: SvgOptimizeOptions) => {
      const seq = ++optSeqRef.current
      optAbortRef.current?.abort()
      const controller = new AbortController()
      optAbortRef.current = controller

      clearStaleRaster()
      setCancelledNotice(false)
      setErrorCode(null)

      if (!svgSource.trim()) {
        setOptResult(null)
        setOrigPreviewFile(null)
        setOptPreviewFile(null)
        setSanitizedCount(0)
        setOptimizing(false)
        setOptProgress(0)
        return
      }

      try {
        validateSvgInput(svgSource)
      } catch (cause) {
        if (optSeqRef.current !== seq) return
        setOptResult(null)
        setOrigPreviewFile(null)
        setOptPreviewFile(null)
        setSanitizedCount(0)
        setOptimizing(false)
        setOptProgress(0)
        setErrorCode(cause instanceof SvgOptimizerError ? cause.code : "invalidSvg")
        return
      }

      setOptimizing(true)
      setOptProgress(10)
      setOptResult(null)
      setOrigPreviewFile(null)
      setOptPreviewFile(null)
      setSanitizedCount(0)

      try {
        const result = await optimizeSvg(svgSource, nextOptions, {
          signal: controller.signal,
          onProgress: (pct) => {
            if (optSeqRef.current === seq) {
              setOptProgress(pct)
            }
          },
        })
        if (optSeqRef.current !== seq) return
        setOptResult(result)
        setErrorCode(null)
      } catch (cause) {
        if (optSeqRef.current !== seq) return
        const code: SvgOptimizerErrorCode =
          cause instanceof SvgOptimizerError ? cause.code : "workerFailed"
        if (code === "cancelled") {
          return
        }
        setOptResult(null)
        setErrorCode(code)
      } finally {
        if (optSeqRef.current === seq) {
          setOptimizing(false)
          setOptProgress(0)
          optAbortRef.current = null
        }
      }
    },
    [clearStaleRaster],
  )

  // Debounced auto-optimization when rawSvg or options change
  useEffect(() => {
    const timer = setTimeout(() => {
      void executeOptimize(rawSvg, options)
    }, 150)
    return () => clearTimeout(timer)
  }, [rawSvg, options, executeOptimize])

  // Sanitize both original & optimized SVG via DOMPurify for safe isolated <img> preview
  useEffect(() => {
    const seq = ++previewSeqRef.current
    if (!optResult || !rawSvg.trim()) {
      setOrigPreviewFile(null)
      setOptPreviewFile(null)
      setSanitizedCount(0)
      return
    }

    void Promise.all([
      sanitizeSvgForPreview(rawSvg),
      sanitizeSvgForPreview(optResult.optimizedSvg),
    ])
      .then(([origSafe, optSafe]) => {
        if (previewSeqRef.current !== seq) return
        setOrigPreviewFile(
          new File([origSafe.previewSvg], "original-preview.svg", {
            type: "image/svg+xml",
          }),
        )
        setOptPreviewFile(
          new File([optSafe.previewSvg], "optimized-preview.svg", {
            type: "image/svg+xml",
          }),
        )
        setSanitizedCount(origSafe.removedCount + optSafe.removedCount)
      })
      .catch(() => {
        if (previewSeqRef.current !== seq) return
        setOrigPreviewFile(null)
        setOptPreviewFile(null)
        setSanitizedCount(0)
      })
  }, [rawSvg, optResult])

  const applySvgSource = useCallback(
    (nextSvg: string, filename?: string, nextComponentName?: string) => {
      invalidateOptimization()
      setCancelledNotice(false)
      setErrorCode(null)
      setRawSvg(nextSvg)
      if (nextSvg.trim()) {
        const dims = inspectSvgDimensions(nextSvg)
        setCustomWidth(String(dims.width * 2))
        setCustomHeight(String(dims.height * 2))
      }
      if (filename !== undefined) {
        setSourceFilename(filename)
      }
      if (nextComponentName) {
        setComponentOptions((prev) => ({ ...prev, componentName: nextComponentName }))
      } else if (filename) {
        setComponentOptions((prev) => ({
          ...prev,
          componentName: suggestComponentName(filename),
        }))
      }
    },
    [invalidateOptimization],
  )

  const handleLoadFile = useCallback(
    async (file: File | null): Promise<boolean> => {
      if (!file) return false
      const readSeq = ++inputReadSeqRef.current
      clearStaleRaster()
      setCancelledNotice(false)

      const isSvgName = file.name.toLowerCase().endsWith(".svg")
      const isSvgMime =
        file.type === "image/svg+xml" ||
        file.type === "text/xml" ||
        file.type === "application/xml" ||
        file.type === "text/plain" ||
        file.type === ""

      if (!isSvgName && !isSvgMime) {
        setErrorCode("unsupportedFile")
        return false
      }
      if (file.size === 0) {
        setErrorCode("emptyInput")
        return false
      }
      if (file.size > SVG_OPTIMIZER_LIMITS.maxInputBytes) {
        setErrorCode("inputTooLarge")
        return false
      }

      try {
        const text = await readBlobText(file)
        if (inputReadSeqRef.current !== readSeq) return false
        const decoded = decodeSvgDataUri(text) ?? text
        if (getUtf8ByteLength(decoded) > SVG_OPTIMIZER_LIMITS.maxInputBytes) {
          invalidateOptimization()
          setErrorCode("inputTooLarge")
          return false
        }
        applySvgSource(decoded, file.name)
        return true
      } catch (cause) {
        if (inputReadSeqRef.current !== readSeq) return false
        invalidateOptimization()
        setErrorCode(cause instanceof SvgOptimizerError ? cause.code : "invalidSvg")
        return false
      }
    },
    [applySvgSource, clearStaleRaster, invalidateOptimization],
  )

  // Paste .svg files directly via Ctrl+V
  usePasteFiles((files) => {
    const svgFile =
      files.find((f) => f.type === "image/svg+xml" || f.name.toLowerCase().endsWith(".svg")) ??
      files[0]
    if (svgFile) {
      void handleLoadFile(svgFile)
    }
  })

  // Incoming transfer from other tools (e.g. /tools/image-to-svg sending result.file or text/Data URI)
  useIncomingInput((transfer) => {
    const incoming = transfer.value
    if (incoming instanceof File || incoming instanceof Blob) {
      const file =
        incoming instanceof File
          ? incoming
          : new File([incoming], "incoming.svg", { type: incoming.type || "image/svg+xml" })
      void handleLoadFile(file).then((ok) => {
        if (ok) toast({ description: t("transferReceived") })
      })
      return
    }
    const text = transferText(incoming)
    if (text && text.trim()) {
      try {
        const decoded = decodeSvgDataUri(text) ?? text
        if (getUtf8ByteLength(decoded) > SVG_OPTIMIZER_LIMITS.maxInputBytes) {
          invalidateOptimization()
          setErrorCode("inputTooLarge")
          return
        }
        applySvgSource(decoded, "incoming.svg", "IncomingSvg")
        toast({ description: t("transferReceived") })
      } catch (cause) {
        invalidateOptimization()
        setErrorCode(cause instanceof SvgOptimizerError ? cause.code : "invalidDataUrl")
      }
    }
  })

  const handlePasteClipboard = async () => {
    const readSeq = ++inputReadSeqRef.current
    let text: string
    try {
      text = await navigator.clipboard.readText()
    } catch {
      if (inputReadSeqRef.current !== readSeq) return
      toast({ description: t("pasteFailed"), variant: "destructive" })
      return
    }
    if (inputReadSeqRef.current !== readSeq) return
    if (!text.trim()) {
      invalidateOptimization()
      setErrorCode("emptyInput")
      return
    }
    try {
      const decoded = decodeSvgDataUri(text) ?? text
      if (getUtf8ByteLength(decoded) > SVG_OPTIMIZER_LIMITS.maxInputBytes) {
        invalidateOptimization()
        setErrorCode("inputTooLarge")
        return
      }
      applySvgSource(decoded, "pasted.svg", "PastedSvgIcon")
    } catch (cause) {
      if (inputReadSeqRef.current !== readSeq) return
      invalidateOptimization()
      setErrorCode(cause instanceof SvgOptimizerError ? cause.code : "invalidDataUrl")
    }
  }

  const handleClear = () => {
    inputReadSeqRef.current++
    invalidateOptimization()
    setRawSvg("")
    setSourceFilename("")
    setErrorCode(null)
    setCancelledNotice(false)
  }

  const handleCancelOptimize = () => {
    invalidateOptimization()
    setCancelledNotice(true)
  }

  const handleSelectSample = (id: SvgSampleId) => {
    const sample = SVG_SAMPLES[id]
    inputReadSeqRef.current++
    applySvgSource(sample.svg, sample.filename, sample.componentName)
  }

  const handleSelectPreset = (preset: SvgOptimizePreset) => {
    invalidateOptimization()
    setCancelledNotice(false)
    setActivePreset(preset)
    setOptions({ ...SVG_OPTIMIZE_PRESETS[preset] })
  }

  const updateOption = <K extends keyof SvgOptimizeOptions>(
    key: K,
    value: SvgOptimizeOptions[K],
  ) => {
    invalidateOptimization()
    setCancelledNotice(false)
    setActivePreset("custom")
    setOptions((prev) => ({ ...prev, [key]: value }))
  }

  const handleResetOptions = () => {
    invalidateOptimization()
    setCancelledNotice(false)
    setActivePreset("balanced")
    setOptions({ ...DEFAULT_SVG_OPTIMIZE_OPTIONS })
  }

  const handleCopy = async (text: string, id: string) => {
    const ok = await copyTextToClipboard(text, { reportFailure: false })
    if (ok) {
      setCopiedId(id)
      toast({ description: t("copied") })
      setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev))
      }, 1600)
    } else {
      toast({ description: t("copyFailed"), variant: "destructive" })
    }
  }

  // Derived outputs
  const optimizedFilename = useMemo(
    () => makeOptimizedSvgFilename(sourceFilename),
    [sourceFilename],
  )

  const optimizedSvgFile = useMemo(() => {
    if (!optResult) return null
    return new File([optResult.optimizedSvg], optimizedFilename, {
      type: "image/svg+xml",
    })
  }, [optResult, optimizedFilename])

  const componentOutput = useMemo(() => {
    if (!optResult) return { code: "", filename: "", error: null as SvgOptimizerErrorCode | null }
    if (!isValidComponentName(componentOptions.componentName)) {
      return { code: "", filename: "", error: "invalidComponentName" as SvgOptimizerErrorCode }
    }
    try {
      const res = transpileSvgToComponent(optResult.optimizedSvg, componentOptions)
      return { code: res.code, filename: res.filename, error: null as SvgOptimizerErrorCode | null }
    } catch (cause) {
      return {
        code: "",
        filename: "",
        error: (cause instanceof SvgOptimizerError ? cause.code : "invalidSvg") as SvgOptimizerErrorCode,
      }
    }
  }, [optResult, componentOptions])

  const dataUriOutput = useMemo(() => {
    if (!optResult) return null
    try {
      return encodeSvgDataUri(optResult.optimizedSvg)
    } catch {
      return null
    }
  }, [optResult])

  const baseDimensions = useMemo(() => {
    if (optResult) return optResult.dimensions
    if (rawSvg.trim()) return inspectSvgDimensions(rawSvg)
    return { width: 128, height: 128, viewBox: "0 0 128 128", hasExplicitDimensions: true, source: "fallback" as const }
  }, [optResult, rawSvg])

  const targetRasterSize = useMemo(() => {
    if (rasterScale === "custom") {
      return {
        width: Number.parseInt(customWidth, 10) || 0,
        height: Number.parseInt(customHeight, 10) || 0,
      }
    }
    const factor = Number(rasterScale)
    return {
      width: Math.max(1, Math.round(baseDimensions.width * factor)),
      height: Math.max(1, Math.round(baseDimensions.height * factor)),
    }
  }, [rasterScale, customWidth, customHeight, baseDimensions])

  const handleCustomWidthChange = (nextVal: string) => {
    clearStaleRaster()
    setCustomWidth(nextVal)
    if (lockAspect && baseDimensions.width > 0) {
      const parsed = Number.parseInt(nextVal, 10)
      if (Number.isFinite(parsed) && parsed > 0) {
        const ratio = baseDimensions.height / baseDimensions.width
        setCustomHeight(String(Math.max(1, Math.round(parsed * ratio))))
      }
    }
  }

  const handleCustomHeightChange = (nextVal: string) => {
    clearStaleRaster()
    setCustomHeight(nextVal)
    if (lockAspect && baseDimensions.height > 0) {
      const parsed = Number.parseInt(nextVal, 10)
      if (Number.isFinite(parsed) && parsed > 0) {
        const ratio = baseDimensions.width / baseDimensions.height
        setCustomWidth(String(Math.max(1, Math.round(parsed * ratio))))
      }
    }
  }

  const handleRasterExport = async () => {
    if (!optResult) return
    const seq = ++rasterSeqRef.current
    rasterAbortRef.current?.abort()
    const controller = new AbortController()
    rasterAbortRef.current = controller
    setRasterError(null)
    setRasterResult(null)

    try {
      validateRasterDimensions(targetRasterSize.width, targetRasterSize.height)
    } catch (cause) {
      setRasterError(cause instanceof SvgOptimizerError ? cause.code : "invalidDimensions")
      return
    }

    setRasterExporting(true)
    try {
      const exported = await rasterizeSvgToFile(optResult.optimizedSvg, {
        width: targetRasterSize.width,
        height: targetRasterSize.height,
        format: rasterFormat,
        quality: webpQuality / 100,
        filenameBase: sourceFilename || "svg-export",
        signal: controller.signal,
      })
      if (rasterSeqRef.current !== seq) return
      setRasterResult(exported)
      setRasterError(null)
    } catch (cause) {
      if (rasterSeqRef.current !== seq) return
      const code: SvgOptimizerErrorCode =
        cause instanceof SvgOptimizerError ? cause.code : "rasterFailed"
      if (code === "cancelled") return
      setRasterError(code)
    } finally {
      if (rasterSeqRef.current === seq) {
        setRasterExporting(false)
        rasterAbortRef.current = null
      }
    }
  }

  const zoomFactor = zoomPct / 100
  const canvasStyle = previewCanvasStyle(bgMode)

  const formatDeltaText = (pct: number) => {
    if (pct > 0) return t("metricSaved", { pct: pct.toFixed(1) })
    if (pct < 0) return t("metricIncreased", { pct: Math.abs(pct).toFixed(1) })
    return t("metricUnchanged")
  }

  const dataUriSavingPct = useMemo(() => {
    if (!dataUriOutput || dataUriOutput.base64Bytes <= 0) return "0.0"
    const pct =
      ((dataUriOutput.base64Bytes - dataUriOutput.compactBytes) /
        dataUriOutput.base64Bytes) *
      100
    return pct.toFixed(1)
  }, [dataUriOutput])

  return (
    <div className="container mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      {/* Header */}
      <header className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-3 text-2xl font-bold text-[var(--md-sys-color-on-surface)] sm:text-3xl">
            <Sparkles className="h-7 w-7 text-[var(--md-sys-color-primary)]" />
            {t("title")}
          </h1>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--md-sys-color-secondary-container)] px-3 py-1 text-xs font-medium text-[var(--md-sys-color-on-secondary-container)]">
            <ShieldCheck className="h-3.5 w-3.5" />
            {t("localBadge")}
          </span>
        </div>
        <p className="max-w-4xl text-sm leading-6 text-[var(--md-sys-color-on-surface-variant)]">
          {t("description")}
        </p>
      </header>

      {/* Top Row: Source Input + SVGO Options */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Source Input Panel */}
        <section
          className={`${SURFACE_CARD} flex flex-col space-y-4 p-5 lg:col-span-7 ${
            isDragging ? "ring-2 ring-[var(--md-sys-color-primary)]" : ""
          }`}
          onDragOver={(e) => {
            e.preventDefault()
            setIsDragging(true)
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setIsDragging(false)
            const dropped = e.dataTransfer.files?.[0] ?? null
            if (dropped) void handleLoadFile(dropped)
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            accept=".svg,image/svg+xml"
            onChange={(e) => {
              const selected = e.target.files?.[0] ?? null
              void handleLoadFile(selected)
              e.target.value = ""
            }}
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[var(--md-sys-color-on-surface)]">
              {t("sourceTitle")}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="h-4 w-4" />
                {t("uploadSvg")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handlePasteClipboard()}
              >
                <ClipboardPaste className="h-4 w-4" />
                {t("pasteSvg")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleClear}
                disabled={!rawSvg}
              >
                <Trash2 className="h-4 w-4" />
                {t("clearInput")}
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--md-sys-color-on-surface-variant)]">
            <span>{t("sampleLabel")}</span>
            {(["icon", "illustration", "badge"] as const).map((sampleId) => (
              <Button
                key={sampleId}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleSelectSample(sampleId)}
              >
                {t(`sample_${sampleId}`)}
              </Button>
            ))}
            {sourceFilename && (
              <span className="ml-auto rounded-md bg-[var(--md-sys-color-surface-container)] px-2 py-0.5 font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                {t("fileLoadedBadge", { name: sourceFilename })}
              </span>
            )}
          </div>

          <Textarea
            data-primary-input
            aria-label={t("sourceTitle")}
            value={rawSvg}
            onChange={(e) => applySvgSource(e.target.value)}
            placeholder={t("sourcePlaceholder")}
            className="min-h-[260px] flex-1 resize-y font-mono text-xs leading-5"
            spellCheck={false}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--md-sys-color-on-surface-variant)]">
            <span>{t("sourceDropHint")}</span>
            <span className="font-mono">
              {formatSvgBytes(getUtf8ByteLength(rawSvg))}
            </span>
          </div>

          {errorCode && (
            <div
              role="alert"
              className="rounded-xl bg-[var(--md-sys-color-error-container)] px-4 py-3 text-sm text-[var(--md-sys-color-on-error-container)]"
            >
              <p className="font-semibold">{t(`errorTitle_${errorCode}`)}</p>
              <p className="mt-0.5 text-xs opacity-90">{t(`errorDesc_${errorCode}`)}</p>
            </div>
          )}

          {cancelledNotice && (
            <div
              role="status"
              className="flex items-center justify-between rounded-xl bg-[var(--md-sys-color-surface-container)] px-4 py-2.5 text-xs text-[var(--md-sys-color-on-surface-variant)]"
            >
              <span>{t("cancelledNotice")}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                aria-label={t("clearInput")}
                onClick={() => setCancelledNotice(false)}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
        </section>

        {/* SVGO Strategy & Plugin Controls */}
        <section className={`${SURFACE_CARD} space-y-4 p-5 lg:col-span-5`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--md-sys-color-on-surface)]">
              <SlidersHorizontal className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
              {t("optionsTitle")}
            </h2>
            <Button type="button" variant="ghost" size="sm" onClick={handleResetOptions}>
              <RotateCcw className="h-3.5 w-3.5" />
              {t("resetOptions")}
            </Button>
          </div>

          {/* Presets */}
          <div className="space-y-2">
            <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
              {t("presetLabel")}
            </Label>
            <div className="grid grid-cols-3 gap-2">
              {(["balanced", "aggressive", "icon"] as const).map((preset) => (
                <Button
                  key={preset}
                  type="button"
                  size="sm"
                  variant={activePreset === preset ? "default" : "outline"}
                  onClick={() => handleSelectPreset(preset)}
                >
                  {t(`preset_${preset}`)}
                </Button>
              ))}
            </div>
          </div>

          {/* Core numeric/global controls */}
          <div className="space-y-3 rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3.5">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <Label htmlFor="svg-float-precision">{t("floatPrecisionLabel")}</Label>
                <span className="font-mono font-semibold text-[var(--md-sys-color-primary)]">
                  {options.floatPrecision}
                </span>
              </div>
              <Slider
                id="svg-float-precision"
                aria-label={t("floatPrecisionLabel")}
                min={SVG_OPTIMIZER_LIMITS.minFloatPrecision}
                max={SVG_OPTIMIZER_LIMITS.maxFloatPrecision}
                step={1}
                value={[options.floatPrecision]}
                onValueChange={([val]) => updateOption("floatPrecision", val ?? 3)}
              />
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                <span>{t("multipassLabel")}</span>
                <Switch
                  checked={options.multipass}
                  onCheckedChange={(checked) => updateOption("multipass", checked)}
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                <span>{t("prettyLabel")}</span>
                <Switch
                  checked={options.pretty}
                  onCheckedChange={(checked) => updateOption("pretty", checked)}
                />
              </label>
            </div>
          </div>

          {/* Fine-grained SVGO plugin switches */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
              {t("pluginGroupTitle")}
            </p>
            <div className="grid max-h-[260px] gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
              {SVG_PLUGIN_TOGGLE_KEYS.map((pluginKey: SvgPluginToggleKey) => (
                <label
                  key={pluginKey}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] px-2.5 py-2 text-xs"
                  title={pluginKey === "removeViewBox" ? t("removeViewBoxCaution") : undefined}
                >
                  <span className="min-w-0 truncate text-[var(--md-sys-color-on-surface)]">
                    {t(`plugin_${pluginKey}`)}
                  </span>
                  <Switch
                    checked={options[pluginKey]}
                    onCheckedChange={(checked) => updateOption(pluginKey, checked)}
                    aria-label={t(`plugin_${pluginKey}`)}
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Action bar */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              type="button"
              onClick={() => void executeOptimize(rawSvg, options)}
              disabled={!rawSvg.trim() || optimizing}
            >
              {optimizing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {optimizing
                ? t("optimizingProgress", { pct: optProgress })
                : t("runOptimize")}
            </Button>
            {optimizing && (
              <Button type="button" variant="outline" onClick={handleCancelOptimize}>
                {t("cancelOptimize")}
              </Button>
            )}
          </div>
        </section>
      </div>

      {/* Metrics Summary Bar */}
      {optResult && (
        <section className={`${SURFACE_CARD} p-4`}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3.5">
              <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                {t("metricOriginal")}
              </p>
              <p className="mt-1 font-mono text-lg font-semibold text-[var(--md-sys-color-on-surface)]">
                {formatSvgBytes(optResult.metrics.originalBytes)}
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                {t("metricElapsed", { ms: optResult.elapsedMs })}
              </p>
            </div>

            <div className="rounded-xl bg-[var(--md-sys-color-primary-container)] p-3.5 text-[var(--md-sys-color-on-primary-container)]">
              <p className="text-xs opacity-85">{t("metricOptimized")}</p>
              <p className="mt-1 font-mono text-lg font-bold">
                {formatSvgBytes(optResult.metrics.optimizedBytes)}
              </p>
              <p className="mt-0.5 text-xs font-medium">
                {formatDeltaText(optResult.metrics.savedPercent)}
              </p>
            </div>

            <div className="rounded-xl bg-[var(--md-sys-color-secondary-container)] p-3.5 text-[var(--md-sys-color-on-secondary-container)]">
              <p className="text-xs opacity-85">{t("metricGzip")}</p>
              <p className="mt-1 font-mono text-lg font-semibold">
                {formatSvgBytes(optResult.metrics.originalGzipBytes)} →{" "}
                {formatSvgBytes(optResult.metrics.optimizedGzipBytes)}
              </p>
              <p className="mt-0.5 text-xs font-medium">
                {formatDeltaText(optResult.metrics.gzipSavedPercent)}
              </p>
            </div>

            <div className="rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3.5">
              <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                {t("metricDimensions")}
              </p>
              <p className="mt-1 font-mono text-lg font-semibold text-[var(--md-sys-color-on-surface)]">
                {optResult.dimensions.width} × {optResult.dimensions.height}
              </p>
              <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                {optResult.dimensions.viewBox
                  ? `viewBox="${optResult.dimensions.viewBox}"`
                  : "no viewBox"}
              </p>
            </div>
          </div>

          {sanitizedCount > 0 && (
            <p className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[var(--md-sys-color-tertiary-container)] px-3 py-1.5 text-xs font-medium text-[var(--md-sys-color-on-tertiary-container)]">
              <ShieldCheck className="h-4 w-4" />
              {t("sanitizedBadge", { count: sanitizedCount })}
            </p>
          )}
        </section>
      )}

      {/* Safe Preview & Comparison Panel */}
      <section className={`${SURFACE_CARD} space-y-4 p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-[var(--md-sys-color-on-surface)]">
            {t("previewTitle")}
          </h2>

          <div className="flex flex-wrap items-center gap-3">
            {/* View Mode */}
            <div className="flex items-center gap-1 rounded-xl bg-[var(--md-sys-color-surface-container)] p-1">
              {(["optimized", "side", "slider"] as const).map((mode) => (
                <Button
                  key={mode}
                  type="button"
                  size="sm"
                  variant={viewMode === mode ? "default" : "ghost"}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setViewMode(mode)}
                >
                  {t(`view_${mode}`)}
                </Button>
              ))}
            </div>

            {/* Canvas Background */}
            <div className="flex items-center gap-1 rounded-xl bg-[var(--md-sys-color-surface-container)] p-1">
              {(["checker", "light", "dark"] as const).map((bg) => (
                <Button
                  key={bg}
                  type="button"
                  size="sm"
                  variant={bgMode === bg ? "default" : "ghost"}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setBgMode(bg)}
                >
                  {t(`bg_${bg}`)}
                </Button>
              ))}
            </div>

            {/* Zoom */}
            <div className="flex items-center gap-1 rounded-xl bg-[var(--md-sys-color-surface-container)] p-1">
              {[50, 100, 150, 200, 400].map((pct) => (
                <Button
                  key={pct}
                  type="button"
                  size="sm"
                  variant={zoomPct === pct ? "default" : "ghost"}
                  className="h-7 px-2 text-xs font-mono"
                  onClick={() => setZoomPct(pct)}
                >
                  {pct}%
                </Button>
              ))}
            </div>
          </div>
        </div>

        {!optPreviewUrl ? (
          <div
            className="flex h-64 items-center justify-center rounded-xl border border-[var(--md-sys-color-outline-variant)] px-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]"
            style={canvasStyle}
          >
            {t("previewEmpty")}
          </div>
        ) : viewMode === "optimized" ? (
          <div
            className="h-80 overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)] p-4"
            style={canvasStyle}
          >
            <div
              className="relative mx-auto"
              style={{ width: `${zoomPct}%`, height: Math.round(288 * zoomFactor) }}
            >
              <img
                src={optPreviewUrl}
                alt={t("previewOptimized")}
                draggable={false}
                className="h-full w-full object-contain"
              />
            </div>
          </div>
        ) : viewMode === "side" ? (
          <div className="grid gap-4 lg:grid-cols-2">
            {[
              { url: origPreviewUrl, label: t("previewOriginal") },
              { url: optPreviewUrl, label: t("previewOptimized") },
            ].map((panel) => (
              <div
                key={panel.label}
                className="overflow-hidden rounded-xl border border-[var(--md-sys-color-outline-variant)]"
              >
                <div className="border-b border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-3.5 py-2 text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                  {panel.label}
                </div>
                <div className="h-72 overflow-auto p-4" style={canvasStyle}>
                  {panel.url && (
                    <div
                      className="relative mx-auto"
                      style={{ width: `${zoomPct}%`, height: Math.round(256 * zoomFactor) }}
                    >
                      <img
                        src={panel.url}
                        alt={panel.label}
                        draggable={false}
                        className="h-full w-full object-contain"
                      />
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
              <span>{t("previewOriginal")}</span>
              <span>{t("previewOptimized")}</span>
            </div>
            <div
              className="h-80 overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)] p-4"
              style={canvasStyle}
            >
              <div
                className="relative mx-auto"
                style={{ width: `${zoomPct}%`, height: Math.round(288 * zoomFactor) }}
              >
                {origPreviewUrl && (
                  <img
                    src={origPreviewUrl}
                    alt={t("previewOriginal")}
                    draggable={false}
                    className="absolute inset-0 h-full w-full object-contain"
                  />
                )}
                <div
                  className="absolute inset-0"
                  style={{
                    ...canvasStyle,
                    clipPath: `inset(0 0 0 ${sliderPos}%)`,
                  }}
                >
                  <img
                    src={optPreviewUrl}
                    alt={t("previewOptimized")}
                    draggable={false}
                    className="h-full w-full object-contain"
                  />
                </div>
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 w-0.5 bg-[var(--md-sys-color-primary)]"
                  style={{ left: `${sliderPos}%` }}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="svg-compare-slider" className="text-xs">
                {t("sliderPositionLabel", { pct: sliderPos })}
              </Label>
              <input
                id="svg-compare-slider"
                type="range"
                min={0}
                max={100}
                value={sliderPos}
                onChange={(e) => setSliderPos(Number(e.target.value))}
                className="w-full accent-[var(--md-sys-color-primary)]"
              />
            </div>
          </div>
        )}
      </section>

      {/* Output & Transcode Tabs */}
      <section className={`${SURFACE_CARD} space-y-4 p-5`}>
        <h2 className="text-base font-semibold text-[var(--md-sys-color-on-surface)]">
          {t("outputTitle")}
        </h2>

        <Tabs defaultValue="svg" className="space-y-4">
          <TabsList className="flex h-auto flex-wrap justify-start gap-1">
            <TabsTrigger value="svg" className="gap-1.5">
              <FileCode2 className="h-4 w-4" />
              {t("tab_svg")}
            </TabsTrigger>
            <TabsTrigger value="component" className="gap-1.5">
              <Code2 className="h-4 w-4" />
              {t("tab_component")}
            </TabsTrigger>
            <TabsTrigger value="datauri" className="gap-1.5">
              <Link2 className="h-4 w-4" />
              {t("tab_datauri")}
            </TabsTrigger>
            <TabsTrigger value="raster" className="gap-1.5">
              <ImageDown className="h-4 w-4" />
              {t("tab_raster")}
            </TabsTrigger>
          </TabsList>

          {/* Tab 1: Optimized SVG */}
          <TabsContent value="svg" className="space-y-4">
            {optResult ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    onClick={() => {
                      if (!optimizedSvgFile) return
                      triggerDownloadFile(optimizedSvgFile)
                      toast({
                        description: t("downloaded", { filename: optimizedSvgFile.name }),
                      })
                    }}
                  >
                    <Download className="h-4 w-4" />
                    {t("downloadSvg")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleCopy(optResult.optimizedSvg, "svg")}
                  >
                    {copiedId === "svg" ? (
                      <Check className="h-4 w-4" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                    {t("copySvg")}
                  </Button>
                  {optimizedSvgFile && (
                    <SendToMenu
                      value={optimizedSvgFile}
                      source={t("sendOptimizedFileSource")}
                      filename={optimizedSvgFile.name}
                    />
                  )}
                  <SendToMenu
                    value={optResult.optimizedSvg}
                    source={t("sendOptimizedCodeSource")}
                    compact
                  />
                </div>
                <pre className="max-h-96 overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] p-4 font-mono text-xs leading-5 text-[var(--md-sys-color-on-surface)]">
                  {optResult.optimizedSvg}
                </pre>
              </>
            ) : (
              <p className="text-sm text-[var(--md-sys-color-on-surface-variant)]">
                {t("outputEmpty")}
              </p>
            )}
          </TabsContent>

          {/* Tab 2: React JSX/TSX & Vue 3 SFC */}
          <TabsContent value="component" className="space-y-4">
            <div className="grid gap-4 rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label className="text-xs">{t("frameworkLabel")}</Label>
                <div className="grid grid-cols-2 gap-2">
                  {(["react", "vue"] as ComponentFramework[]).map((fw) => (
                    <Button
                      key={fw}
                      type="button"
                      size="sm"
                      variant={componentOptions.framework === fw ? "default" : "outline"}
                      onClick={() =>
                        setComponentOptions((prev) => ({ ...prev, framework: fw }))
                      }
                    >
                      {t(`framework_${fw}`)}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="svg-component-name" className="text-xs">
                  {t("componentNameLabel")}
                </Label>
                <Input
                  id="svg-component-name"
                  value={componentOptions.componentName}
                  onChange={(e) =>
                    setComponentOptions((prev) => ({
                      ...prev,
                      componentName: e.target.value,
                    }))
                  }
                  placeholder={t("componentNamePlaceholder")}
                  className="font-mono text-sm"
                />
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                <span>{t("optTypescript")}</span>
                <Switch
                  checked={componentOptions.typescript}
                  onCheckedChange={(checked) =>
                    setComponentOptions((prev) => ({ ...prev, typescript: checked }))
                  }
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                <span>{t("optCurrentColor")}</span>
                <Switch
                  checked={componentOptions.replaceColorsWithCurrentColor}
                  onCheckedChange={(checked) =>
                    setComponentOptions((prev) => ({
                      ...prev,
                      replaceColorsWithCurrentColor: checked,
                    }))
                  }
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                <span>{t("optRemoveDimensions")}</span>
                <Switch
                  checked={componentOptions.removeDimensions}
                  onCheckedChange={(checked) =>
                    setComponentOptions((prev) => ({ ...prev, removeDimensions: checked }))
                  }
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                <span>{t("optSpreadProps")}</span>
                <Switch
                  checked={componentOptions.spreadProps}
                  onCheckedChange={(checked) =>
                    setComponentOptions((prev) => ({ ...prev, spreadProps: checked }))
                  }
                />
              </label>
            </div>

            {componentOutput.error ? (
              <div
                role="alert"
                className="rounded-xl bg-[var(--md-sys-color-error-container)] px-4 py-3 text-sm text-[var(--md-sys-color-on-error-container)]"
              >
                <p className="font-semibold">
                  {t(`errorTitle_${componentOutput.error}`)}
                </p>
                <p className="mt-0.5 text-xs opacity-90">
                  {t(`errorDesc_${componentOutput.error}`)}
                </p>
              </div>
            ) : componentOutput.code ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    onClick={() => void handleCopy(componentOutput.code, "component")}
                  >
                    {copiedId === "component" ? (
                      <Check className="h-4 w-4" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                    {t("copyComponent")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      triggerDownloadText(
                        componentOutput.code,
                        componentOutput.filename,
                        "text/plain;charset=utf-8",
                      )
                      toast({
                        description: t("downloaded", { filename: componentOutput.filename }),
                      })
                    }}
                  >
                    <Download className="h-4 w-4" />
                    {t("downloadComponent", { filename: componentOutput.filename })}
                  </Button>
                  <SendToMenu
                    value={componentOutput.code}
                    source={t("sendComponentSource")}
                    filename={componentOutput.filename}
                  />
                </div>
                <pre className="max-h-96 overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] p-4 font-mono text-xs leading-5 text-[var(--md-sys-color-on-surface)]">
                  {componentOutput.code}
                </pre>
              </>
            ) : (
              <p className="text-sm text-[var(--md-sys-color-on-surface-variant)]">
                {t("outputEmpty")}
              </p>
            )}
          </TabsContent>

          {/* Tab 3: Compact Data URI & CSS */}
          <TabsContent value="datauri" className="space-y-4">
            {dataUriOutput ? (
              <div className="space-y-4">
                <p className="text-xs font-medium text-[var(--md-sys-color-primary)]">
                  {t("dataUriSizeHint", {
                    compact: formatSvgBytes(dataUriOutput.compactBytes),
                    base64: formatSvgBytes(dataUriOutput.base64Bytes),
                    pct: dataUriSavingPct,
                  })}
                </p>

                {/* Compact Data URI */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label className="text-xs font-semibold">
                      {t("compactDataUriTitle")}
                    </Label>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void handleCopy(dataUriOutput.compactDataUri, "compact-uri")
                        }
                      >
                        {copiedId === "compact-uri" ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {t("copyCompactUri")}
                      </Button>
                      <SendToMenu
                        value={dataUriOutput.compactDataUri}
                        source={t("sendDataUriSource")}
                        compact
                      />
                    </div>
                  </div>
                  <pre className="max-h-32 overflow-auto break-all whitespace-pre-wrap rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] p-3 font-mono text-xs">
                    {dataUriOutput.compactDataUri}
                  </pre>
                </div>

                {/* CSS background-image */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label className="text-xs font-semibold">{t("cssBgTitle")}</Label>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void handleCopy(dataUriOutput.cssBackgroundImage, "css-bg")
                      }
                    >
                      {copiedId === "css-bg" ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {t("copyCssRule")}
                    </Button>
                  </div>
                  <pre className="max-h-32 overflow-auto break-all whitespace-pre-wrap rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] p-3 font-mono text-xs">
                    {dataUriOutput.cssBackgroundImage}
                  </pre>
                </div>

                {/* Base64 Data URI */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label className="text-xs font-semibold">
                      {t("base64DataUriTitle")}
                    </Label>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void handleCopy(dataUriOutput.base64DataUri, "base64-uri")
                      }
                    >
                      {copiedId === "base64-uri" ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {t("copyBase64Uri")}
                    </Button>
                  </div>
                  <pre className="max-h-32 overflow-auto break-all whitespace-pre-wrap rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] p-3 font-mono text-xs">
                    {dataUriOutput.base64DataUri}
                  </pre>
                </div>
              </div>
            ) : (
              <p className="text-sm text-[var(--md-sys-color-on-surface-variant)]">
                {t("outputEmpty")}
              </p>
            )}
          </TabsContent>

          {/* Tab 4: Multi-Scale Raster Export */}
          <TabsContent value="raster" className="space-y-4">
            <div className="grid gap-4 rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-4 md:grid-cols-3">
              {/* Format */}
              <div className="space-y-2">
                <Label className="text-xs">{t("rasterFormatLabel")}</Label>
                <div className="grid grid-cols-2 gap-2">
                  {(["png", "webp"] as RasterExportFormat[]).map((fmt) => (
                    <Button
                      key={fmt}
                      type="button"
                      size="sm"
                      variant={rasterFormat === fmt ? "default" : "outline"}
                      onClick={() => {
                        clearStaleRaster()
                        setRasterFormat(fmt)
                      }}
                    >
                      {fmt.toUpperCase()}
                    </Button>
                  ))}
                </div>
              </div>

              {/* Scale preset */}
              <div className="space-y-2 md:col-span-2">
                <Label className="text-xs">{t("rasterScaleLabel")}</Label>
                <div className="grid grid-cols-4 gap-2">
                  {(["1", "2", "3", "custom"] as RasterScalePreset[]).map((scale) => (
                    <Button
                      key={scale}
                      type="button"
                      size="sm"
                      variant={rasterScale === scale ? "default" : "outline"}
                      onClick={() => {
                        clearStaleRaster()
                        setRasterScale(scale)
                        if (scale === "custom") {
                          setCustomWidth(String(baseDimensions.width * 2))
                          setCustomHeight(String(baseDimensions.height * 2))
                        }
                      }}
                    >
                      {scale === "custom" ? t("rasterScaleCustom") : `${scale}x`}
                    </Button>
                  ))}
                </div>
              </div>

              {/* Custom dimensions */}
              {rasterScale === "custom" && (
                <div className="grid gap-3 sm:grid-cols-3 md:col-span-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="svg-raster-width" className="text-xs">
                      {t("rasterWidthLabel")}
                    </Label>
                    <Input
                      id="svg-raster-width"
                      type="number"
                      min={1}
                      max={SVG_OPTIMIZER_LIMITS.maxRasterEdge}
                      value={customWidth}
                      onChange={(e) => handleCustomWidthChange(e.target.value)}
                      className="font-mono"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="svg-raster-height" className="text-xs">
                      {t("rasterHeightLabel")}
                    </Label>
                    <Input
                      id="svg-raster-height"
                      type="number"
                      min={1}
                      max={SVG_OPTIMIZER_LIMITS.maxRasterEdge}
                      value={customHeight}
                      onChange={(e) => handleCustomHeightChange(e.target.value)}
                      className="font-mono"
                    />
                  </div>
                  <div className="flex items-end">
                    <Button
                      type="button"
                      variant={lockAspect ? "secondary" : "outline"}
                      className="w-full"
                      onClick={() => setLockAspect((prev) => !prev)}
                    >
                      {lockAspect ? (
                        <Lock className="h-4 w-4" />
                      ) : (
                        <Unlock className="h-4 w-4" />
                      )}
                      {t("rasterLockAspect")}
                    </Button>
                  </div>
                </div>
              )}

              {/* WebP quality */}
              {rasterFormat === "webp" && (
                <div className="space-y-2 md:col-span-3">
                  <div className="flex items-center justify-between text-xs">
                    <Label htmlFor="svg-webp-quality">
                      {t("rasterQualityLabel", { pct: webpQuality })}
                    </Label>
                  </div>
                  <Slider
                    id="svg-webp-quality"
                    min={10}
                    max={100}
                    step={1}
                    value={[webpQuality]}
                    onValueChange={([val]) => {
                      clearStaleRaster()
                      setWebpQuality(val ?? 92)
                    }}
                  />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                <p className="font-mono text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                  {targetRasterSize.width} × {targetRasterSize.height} px ·{" "}
                  {rasterFormat.toUpperCase()}
                </p>
                <p>{t("rasterBudgetHint")}</p>
              </div>
              <Button
                type="button"
                onClick={() => void handleRasterExport()}
                disabled={!optResult || rasterExporting}
              >
                {rasterExporting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ImageDown className="h-4 w-4" />
                )}
                {rasterExporting ? t("rasterExporting") : t("rasterExportBtn")}
              </Button>
            </div>

            {rasterError && (
              <div
                role="alert"
                className="rounded-xl bg-[var(--md-sys-color-error-container)] px-4 py-3 text-sm text-[var(--md-sys-color-on-error-container)]"
              >
                <p className="font-semibold">{t(`errorTitle_${rasterError}`)}</p>
                <p className="mt-0.5 text-xs opacity-90">
                  {t(`errorDesc_${rasterError}`)}
                </p>
              </div>
            )}

            {rasterResult && rasterPreviewUrl && (
              <div className="space-y-3 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="font-mono text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("rasterResultMeta", {
                      width: rasterResult.width,
                      height: rasterResult.height,
                      format: rasterResult.format.toUpperCase(),
                      size: formatSvgBytes(rasterResult.bytes),
                    })}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        triggerDownloadFile(rasterResult.file)
                        toast({
                          description: t("downloaded", {
                            filename: rasterResult.file.name,
                          }),
                        })
                      }}
                    >
                      <Download className="h-4 w-4" />
                      {t("rasterDownloadBtn", {
                        ext: rasterResult.format.toUpperCase(),
                      })}
                    </Button>
                    <SendToMenu
                      value={rasterResult.file}
                      source={t("sendRasterSource")}
                      filename={rasterResult.file.name}
                    />
                  </div>
                </div>
                <div
                  className="flex max-h-64 items-center justify-center overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)] p-3"
                  style={canvasStyle}
                >
                  <img
                    src={rasterPreviewUrl}
                    alt={t("rasterPreviewAlt")}
                    className="max-h-56 max-w-full object-contain"
                  />
                </div>
              </div>
            )}
          </TabsContent>
        </Tabs>
      </section>
    </div>
  )
}
