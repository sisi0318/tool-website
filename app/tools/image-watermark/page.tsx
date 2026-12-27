"use client"

import type React from "react"
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileArchive,
  ImagePlus,
  Images,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Stamp,
  Trash2,
  X,
} from "lucide-react"

import { CopyImageButton } from "@/components/tools/copy-image-button"
import { FileDropZone, matchesAccept } from "@/components/tools/file-drop-zone"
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
import { usePasteFiles } from "@/hooks/use-paste-files"
import { useTranslations } from "@/hooks/use-translations"
import { createClientId } from "@/lib/client-id"
import {
  createSampleExifPhotoFile,
  createSampleIdCardFile,
  createSampleLogoPngFile,
  createWatermarkArchiveZip,
  inspectImagePrivacyFile,
  normalizeImageWatermarkError,
  normalizeLogoImageFile,
  renderBatchLogoItems,
  renderIdWatermarkFile,
  stripImagesLosslessly,
  type ImagePrivacyInspection,
  type ImageWatermarkRenderResult,
  type LosslessStripFileReport,
  type NormalizedLogoImage,
} from "@/lib/image-watermark-client"
import {
  dataUrlToImageFile,
  DEFAULT_BATCH_LOGO_OPTIONS,
  DEFAULT_ID_WATERMARK_OPTIONS,
  DEFAULT_LOSSLESS_STRIP_OPTIONS,
  drawBatchWatermarkOnContext,
  drawIdWatermarkOnContext,
  ID_WATERMARK_PRESET_TEXTS,
  IMAGE_WATERMARK_LIMITS,
  ImageWatermarkError,
  WATERMARK_ANCHOR_POSITIONS,
  type BatchLogoOptions,
  type BatchOutputFormat,
  type IdWatermarkOptions,
  type ImageWatermarkErrorCode,
  type LosslessStripOptions,
  type OutputImageFormat,
  type WatermarkAnchorPosition,
  type WatermarkLayoutMode,
} from "@/lib/image-watermark-tools"
import { zhImageWatermark } from "@/lib/translations/zh-namespaces/imageWatermark"

type ToolTabMode = "id-watermark" | "batch-logo" | "lossless-strip"
type ActiveTaskKind =
  | "id-render"
  | "batch-run"
  | "batch-zip"
  | "logo-load"
  | "strip-inspect"
  | "strip-run"
  | "strip-zip"
  | "sample"

interface BatchQueueItem {
  id: string
  file: File
  status: "ready" | "running" | "done" | "error"
  result?: ImageWatermarkRenderResult
  errorCode?: ImageWatermarkErrorCode
}

interface StripQueueItem {
  id: string
  file: File
  status: "ready" | "running" | "done" | "error"
  inspection?: ImagePrivacyInspection
  report?: LosslessStripFileReport
  errorCode?: ImageWatermarkErrorCode
}

const IMAGE_ACCEPT =
  "image/jpeg,image/png,image/webp,image/gif,image/bmp,.jpg,.jpeg,.png,.webp,.gif,.bmp"
const LOSSLESS_ACCEPT = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
const LOGO_ACCEPT = "image/png,image/svg+xml,image/webp,image/jpeg,.png,.svg,.webp,.jpg,.jpeg"

const COLOR_PRESETS = ["#475569", "#dc2626", "#1d4ed8", "#0f766e", "#ffffff", "#0f172a"] as const

const ANCHOR_LABEL_KEYS: Record<WatermarkAnchorPosition, string> = {
  "top-left": "anchorTopLeft",
  "top-center": "anchorTopCenter",
  "top-right": "anchorTopRight",
  "middle-left": "anchorMiddleLeft",
  center: "anchorCenter",
  "middle-right": "anchorMiddleRight",
  "bottom-left": "anchorBottomLeft",
  "bottom-center": "anchorBottomCenter",
  "bottom-right": "anchorBottomRight",
}

const CHECKERBOARD_STYLE: React.CSSProperties = {
  backgroundColor: "var(--md-sys-color-surface-container-low)",
  backgroundImage:
    "conic-gradient(var(--md-sys-color-surface-container-high) 25%, transparent 0 50%, var(--md-sys-color-surface-container-high) 0 75%, transparent 0)",
  backgroundSize: "16px 16px",
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function resolveErrorCopy(
  t: (key: string) => string,
  code: ImageWatermarkErrorCode,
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
  variant = "default",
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
        <Download className="h-4 w-4" />
        {label}
      </Button>
    )
  }
  return (
    <Button asChild size={size} variant={variant}>
      <a href={url} download={file.name} aria-label={ariaLabel}>
        <Download className="h-4 w-4" />
        {label}
      </a>
    </Button>
  )
}

function IdWatermarkLiveCanvas({
  file,
  options,
}: {
  file: File
  options: IdWatermarkOptions
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [sourceInfo, setSourceInfo] = useState<{
    bitmap: ImageBitmap | HTMLImageElement
    width: number
    height: number
  } | null>(null)

  useEffect(() => {
    let cancelled = false
    let activeBitmap: ImageBitmap | null = null
    let objectUrl: string | null = null

    void (async () => {
      try {
        if (typeof createImageBitmap === "function") {
          const bmp = await createImageBitmap(file, { imageOrientation: "from-image" })
          if (cancelled) {
            bmp.close()
            return
          }
          activeBitmap = bmp
          setSourceInfo({ bitmap: bmp, width: bmp.width, height: bmp.height })
          return
        }
      } catch {
        // Fallback to HTMLImageElement
      }
      if (typeof Image === "undefined") return
      objectUrl = URL.createObjectURL(file)
      const img = new Image()
      img.onload = () => {
        if (cancelled) return
        setSourceInfo({
          bitmap: img,
          width: img.naturalWidth || img.width || 800,
          height: img.naturalHeight || img.height || 500,
        })
      }
      img.src = objectUrl
    })()

    return () => {
      cancelled = true
      activeBitmap?.close()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [file])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !sourceInfo) return
    let ctx: CanvasRenderingContext2D | null = null
    try {
      ctx = canvas.getContext("2d")
    } catch {
      ctx = null
    }
    if (!ctx) return

    const maxEdge = 960
    const scale = Math.min(1, maxEdge / Math.max(1, sourceInfo.width, sourceInfo.height))
    const previewW = Math.max(1, Math.round(sourceInfo.width * scale))
    const previewH = Math.max(1, Math.round(sourceInfo.height * scale))
    canvas.width = previewW
    canvas.height = previewH

    ctx.clearRect(0, 0, previewW, previewH)
    ctx.save()
    ctx.scale(scale, scale)
    if (options.outputFormat === "jpeg") {
      ctx.fillStyle = "#ffffff"
      ctx.fillRect(0, 0, sourceInfo.width, sourceInfo.height)
    }
    ctx.drawImage(sourceInfo.bitmap, 0, 0, sourceInfo.width, sourceInfo.height)
    if (options.text.trim()) {
      try {
        drawIdWatermarkOnContext(ctx, sourceInfo.width, sourceInfo.height, options)
      } catch {
        // Ignore transient invalid slider states while typing
      }
    }
    ctx.restore()
  }, [options, sourceInfo])

  return (
    <canvas
      ref={canvasRef}
      aria-label={file.name}
      className="mx-auto block max-h-[540px] w-auto max-w-full rounded-lg shadow-sm"
    />
  )
}

function BatchItemLiveCanvas({
  file,
  options,
  logoFile,
}: {
  file: File
  options: BatchLogoOptions
  logoFile: File | null
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [sourceInfo, setSourceInfo] = useState<{
    source: CanvasImageSource
    width: number
    height: number
  } | null>(null)
  const [logoInfo, setLogoInfo] = useState<{
    source: CanvasImageSource
    width: number
    height: number
  } | null>(null)

  useEffect(() => {
    let cancelled = false
    let activeBitmap: ImageBitmap | null = null
    let objectUrl: string | null = null

    void (async () => {
      try {
        if (typeof createImageBitmap === "function") {
          const bmp = await createImageBitmap(file, { imageOrientation: "from-image" })
          if (cancelled) {
            bmp.close()
            return
          }
          activeBitmap = bmp
          setSourceInfo({ source: bmp, width: bmp.width, height: bmp.height })
          return
        }
      } catch {
        // Fallback
      }
      if (typeof Image === "undefined") return
      objectUrl = URL.createObjectURL(file)
      const img = new Image()
      img.onload = () => {
        if (cancelled) return
        setSourceInfo({
          source: img,
          width: img.naturalWidth || img.width || 800,
          height: img.naturalHeight || img.height || 600,
        })
      }
      img.src = objectUrl
    })()

    return () => {
      cancelled = true
      activeBitmap?.close()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [file])

  useEffect(() => {
    if (!logoFile) {
      setLogoInfo(null)
      return
    }
    let cancelled = false
    let activeBitmap: ImageBitmap | null = null
    let objectUrl: string | null = null

    void (async () => {
      try {
        if (typeof createImageBitmap === "function") {
          const bmp = await createImageBitmap(logoFile)
          if (cancelled) {
            bmp.close()
            return
          }
          activeBitmap = bmp
          setLogoInfo({ source: bmp, width: bmp.width, height: bmp.height })
          return
        }
      } catch {
        // Fallback
      }
      if (typeof Image === "undefined") return
      objectUrl = URL.createObjectURL(logoFile)
      const img = new Image()
      img.onload = () => {
        if (cancelled) return
        setLogoInfo({
          source: img,
          width: img.naturalWidth || img.width || 128,
          height: img.naturalHeight || img.height || 128,
        })
      }
      img.src = objectUrl
    })()

    return () => {
      cancelled = true
      activeBitmap?.close()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [logoFile])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !sourceInfo) return
    let ctx: CanvasRenderingContext2D | null = null
    try {
      ctx = canvas.getContext("2d")
    } catch {
      ctx = null
    }
    if (!ctx) return

    const maxEdge = 900
    const scale = Math.min(1, maxEdge / Math.max(1, sourceInfo.width, sourceInfo.height))
    const previewW = Math.max(1, Math.round(sourceInfo.width * scale))
    const previewH = Math.max(1, Math.round(sourceInfo.height * scale))
    canvas.width = previewW
    canvas.height = previewH

    const isTargetJpeg =
      options.outputFormat === "jpeg" ||
      (options.outputFormat === "match" &&
        (file.type === "image/jpeg" || /\.jpe?g$/i.test(file.name)))

    ctx.clearRect(0, 0, previewW, previewH)
    ctx.save()
    ctx.scale(scale, scale)
    if (isTargetJpeg) {
      ctx.fillStyle = "#ffffff"
      ctx.fillRect(0, 0, sourceInfo.width, sourceInfo.height)
    }
    ctx.drawImage(sourceInfo.source, 0, 0, sourceInfo.width, sourceInfo.height)
    try {
      drawBatchWatermarkOnContext(
        ctx,
        sourceInfo.width,
        sourceInfo.height,
        options,
        logoInfo
          ? { image: logoInfo.source, width: logoInfo.width, height: logoInfo.height }
          : null,
      )
    } catch {
      // Transient incomplete options (e.g. missing logo) are fine in live preview
    }
    ctx.restore()
  }, [file.name, file.type, logoInfo, options, sourceInfo])

  return (
    <canvas
      ref={canvasRef}
      aria-label={file.name}
      className="mx-auto block max-h-[460px] w-auto max-w-full rounded-lg shadow-sm"
    />
  )
}

function unwrapIncomingImagePayload(value: unknown): File {
  if (value instanceof File) return value
  if (value instanceof Blob) {
    return new File([value], "incoming-image.png", { type: value.type || "image/png" })
  }
  if (typeof value === "string") {
    return dataUrlToImageFile(value, "incoming-image")
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>
    if (record.file instanceof File) return record.file
    if (typeof record.image === "string") {
      return dataUrlToImageFile(record.image, "incoming-image")
    }
    if (typeof record.dataUrl === "string") {
      return dataUrlToImageFile(record.dataUrl, "incoming-image")
    }
  }
  throw new ImageWatermarkError("unsupportedFormat")
}

export default function ImageWatermarkPage() {
  const t = useTranslations("imageWatermark", zhImageWatermark)
  const runtimeParams = useToolRuntimeParams()
  const baseId = useId()

  const [activeTab, setActiveTab] = useState<ToolTabMode>("id-watermark")
  const activeTabRef = useRef<ToolTabMode>("id-watermark")
  useEffect(() => {
    activeTabRef.current = activeTab
  }, [activeTab])

  // Task guard state (monotonic seq + AbortController)
  const [runningTask, setRunningTask] = useState<ActiveTaskKind | null>(null)
  const taskSeqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const [progress, setProgress] = useState<{ current: number; total: number; name?: string } | null>(
    null,
  )
  const [errorState, setErrorState] = useState<{
    code: ImageWatermarkErrorCode
    detail?: string
  } | null>(null)
  const [cancelledMessage, setCancelledMessage] = useState(false)
  const isRunning = runningTask !== null

  // Tab 1: ID Watermark State
  const [idSourceFile, setIdSourceFile] = useState<File | null>(null)
  const [idSourceMeta, setIdSourceMeta] = useState<{ width: number; height: number } | null>(null)
  const [idOptions, setIdOptions] = useState<IdWatermarkOptions>(DEFAULT_ID_WATERMARK_OPTIONS)
  const [idResult, setIdResult] = useState<ImageWatermarkRenderResult | null>(null)
  const [idPreviewMode, setIdPreviewMode] = useState<"live" | "output">("live")
  const idResultPreviewUrl = useObjectUrl(idResult?.file ?? null)

  // Tab 2: Batch Logo & Corner Signature State
  const [batchItems, setBatchItems] = useState<BatchQueueItem[]>([])
  const batchItemsRef = useRef<BatchQueueItem[]>([])
  const [selectedBatchId, setSelectedBatchId] = useState<string>("")
  const [logoImage, setLogoImage] = useState<NormalizedLogoImage | null>(null)
  const logoPreviewUrl = useObjectUrl(logoImage?.file ?? null)
  const [batchOptions, setBatchOptions] = useState<BatchLogoOptions>(DEFAULT_BATCH_LOGO_OPTIONS)
  const [batchZipFile, setBatchZipFile] = useState<File | null>(null)

  const updateBatchItems = useCallback((fn: (prev: BatchQueueItem[]) => BatchQueueItem[]) => {
    const next = fn(batchItemsRef.current)
    batchItemsRef.current = next
    setBatchItems(next)
  }, [])

  const selectedBatchItem = useMemo(
    () => batchItems.find((item) => item.id === selectedBatchId) ?? batchItems[0] ?? null,
    [batchItems, selectedBatchId],
  )
  const selectedBatchOutputUrl = useObjectUrl(selectedBatchItem?.result?.file ?? null)

  // Tab 3: Lossless Binary EXIF/GPS/XMP Stripper State
  const [stripItems, setStripItems] = useState<StripQueueItem[]>([])
  const stripItemsRef = useRef<StripQueueItem[]>([])
  const [selectedStripId, setSelectedStripId] = useState<string>("")
  const [stripOptions, setStripOptions] = useState<LosslessStripOptions>(
    DEFAULT_LOSSLESS_STRIP_OPTIONS,
  )
  const [stripFilter, setStripFilter] = useState("")
  const [stripZipFile, setStripZipFile] = useState<File | null>(null)

  const updateStripItems = useCallback((fn: (prev: StripQueueItem[]) => StripQueueItem[]) => {
    const next = fn(stripItemsRef.current)
    stripItemsRef.current = next
    setStripItems(next)
  }, [])

  const selectedStripItem = useMemo(
    () => stripItems.find((item) => item.id === selectedStripId) ?? stripItems[0] ?? null,
    [selectedStripId, stripItems],
  )
  const selectedStripPreviewUrl = useObjectUrl(
    selectedStripItem?.report?.file ?? selectedStripItem?.file ?? null,
  )

  const supersedeActiveTask = useCallback(() => {
    const nextSeq = ++taskSeqRef.current
    abortRef.current?.abort()
    abortRef.current = null
    setRunningTask(null)
    setProgress(null)
    return nextSeq
  }, [])

  const handleUserCancel = useCallback(() => {
    supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(true)
    updateBatchItems((prev) =>
      prev.map((item) => (item.status === "running" ? { ...item, status: "ready" } : item)),
    )
    updateStripItems((prev) =>
      prev.map((item) => (item.status === "running" ? { ...item, status: "ready" } : item)),
    )
  }, [supersedeActiveTask, updateBatchItems, updateStripItems])

  useEffect(() => {
    const seqRef = taskSeqRef
    const activeAbortRef = abortRef
    return () => {
      seqRef.current += 1
      activeAbortRef.current?.abort()
      activeAbortRef.current = null
    }
  }, [])

  // Sync runtime ?feature= param
  useEffect(() => {
    const feature = runtimeParams?.feature?.trim().toLowerCase()
    if (!feature) return
    if (
      feature === "strip" ||
      feature === "exif" ||
      feature === "lossless" ||
      feature === "metadata" ||
      feature.includes("抹除") ||
      feature.includes("exif")
    ) {
      setActiveTab("lossless-strip")
    } else if (feature === "batch" || feature === "logo" || feature.includes("批量")) {
      setActiveTab("batch-logo")
    } else if (feature === "id" || feature === "watermark" || feature.includes("证件")) {
      setActiveTab("id-watermark")
    }
  }, [runtimeParams?.feature])

  // Clear stale Tab 1 output whenever parameters change
  const updateIdOptions = useCallback(
    (patch: Partial<IdWatermarkOptions>) => {
      supersedeActiveTask()
      setIdOptions((prev) => ({ ...prev, ...patch }))
      setIdResult(null)
      setIdPreviewMode("live")
      setErrorState(null)
      setCancelledMessage(false)
    },
    [supersedeActiveTask],
  )

  // Clear stale Tab 2 results & cached ZIP whenever parameters change
  const updateBatchOptions = useCallback(
    (patch: Partial<BatchLogoOptions>) => {
      supersedeActiveTask()
      setBatchOptions((prev) => ({ ...prev, ...patch }))
      setBatchZipFile(null)
      setErrorState(null)
      setCancelledMessage(false)
      updateBatchItems((prev) =>
        prev.map((item) => ({
          id: item.id,
          file: item.file,
          status: "ready",
        })),
      )
    },
    [supersedeActiveTask, updateBatchItems],
  )

  // Clear stale Tab 3 strip reports & cached ZIP whenever options change
  const updateStripOptions = useCallback(
    (patch: Partial<LosslessStripOptions>) => {
      supersedeActiveTask()
      setStripOptions((prev) => ({ ...prev, ...patch }))
      setStripZipFile(null)
      setErrorState(null)
      setCancelledMessage(false)
      updateStripItems((prev) =>
        prev.map((item) => ({
          id: item.id,
          file: item.file,
          status: "ready",
          inspection: item.inspection,
        })),
      )
    },
    [supersedeActiveTask, updateStripItems],
  )

  // Tab 1: Load single source image
  const loadIdSourceFile = useCallback(
    async (incoming: File) => {
      const seq = supersedeActiveTask()
      setIdResult(null)
      setIdPreviewMode("live")
      setErrorState(null)
      setCancelledMessage(false)

      if (incoming.size === 0) {
        setIdSourceFile(null)
        setIdSourceMeta(null)
        setErrorState({ code: "emptyFile" })
        return
      }
      if (incoming.size > IMAGE_WATERMARK_LIMITS.inputBytes) {
        setIdSourceFile(null)
        setIdSourceMeta(null)
        setErrorState({ code: "inputTooLarge" })
        return
      }

      setIdSourceFile(incoming)
      setIdSourceMeta(null)

      try {
        const inspection = await inspectImagePrivacyFile(incoming)
        if (taskSeqRef.current !== seq) return
        setIdSourceMeta({ width: inspection.container.width, height: inspection.container.height })
      } catch {
        // Non-JPEG/PNG/WebP formats (GIF/BMP) still decode on Canvas without container header inspection
      }
    },
    [supersedeActiveTask],
  )

  // Tab 2: Add batch images
  const addBatchFiles = useCallback(
    (incoming: File[]) => {
      supersedeActiveTask()
      setBatchZipFile(null)
      setErrorState(null)
      setCancelledMessage(false)

      const accepted: BatchQueueItem[] = []
      let totalBytes = batchItemsRef.current.reduce((sum, item) => sum + item.file.size, 0)
      for (const file of incoming) {
        if (!matchesAccept(file, IMAGE_ACCEPT)) {
          setErrorState({ code: "unsupportedFormat", detail: file.name })
          continue
        }
        if (file.size === 0) {
          setErrorState({ code: "emptyFile", detail: file.name })
          continue
        }
        if (file.size > IMAGE_WATERMARK_LIMITS.inputBytes) {
          setErrorState({ code: "inputTooLarge", detail: file.name })
          continue
        }
        if (batchItemsRef.current.length + accepted.length >= IMAGE_WATERMARK_LIMITS.batchFiles) {
          setErrorState({ code: "batchFileLimit" })
          break
        }
        if (totalBytes + file.size > IMAGE_WATERMARK_LIMITS.batchInputBytes) {
          setErrorState({ code: "batchInputBudget" })
          break
        }
        totalBytes += file.size
        accepted.push({
          id: createClientId("bwm"),
          file,
          status: "ready",
        })
      }
      if (accepted.length > 0) {
        updateBatchItems((prev) => [...prev, ...accepted])
        setSelectedBatchId((prev) => prev || accepted[0].id)
      }
    },
    [supersedeActiveTask, updateBatchItems],
  )

  // Tab 3: Add lossless strip images & inspect their binary metadata immediately
  const addStripFiles = useCallback(
    async (incoming: File[]) => {
      const seq = supersedeActiveTask()
      setStripZipFile(null)
      setErrorState(null)
      setCancelledMessage(false)

      const accepted: StripQueueItem[] = []
      let totalBytes = stripItemsRef.current.reduce((sum, item) => sum + item.file.size, 0)
      for (const file of incoming) {
        if (!matchesAccept(file, LOSSLESS_ACCEPT)) {
          setErrorState({ code: "unsupportedFormat", detail: file.name })
          continue
        }
        if (file.size === 0) {
          setErrorState({ code: "emptyFile", detail: file.name })
          continue
        }
        if (file.size > IMAGE_WATERMARK_LIMITS.inputBytes) {
          setErrorState({ code: "inputTooLarge", detail: file.name })
          continue
        }
        if (stripItemsRef.current.length + accepted.length >= IMAGE_WATERMARK_LIMITS.batchFiles) {
          setErrorState({ code: "batchFileLimit" })
          break
        }
        if (totalBytes + file.size > IMAGE_WATERMARK_LIMITS.batchInputBytes) {
          setErrorState({ code: "batchInputBudget" })
          break
        }
        totalBytes += file.size
        accepted.push({
          id: createClientId("strip"),
          file,
          status: "ready",
        })
      }

      if (accepted.length === 0) return

      updateStripItems((prev) => [...prev, ...accepted])
      setSelectedStripId((prev) => prev || accepted[0].id)

      const controller = new AbortController()
      abortRef.current = controller
      setRunningTask("strip-inspect")
      setProgress({ current: 0, total: accepted.length })

      try {
        for (let i = 0; i < accepted.length; i++) {
          if (taskSeqRef.current !== seq || controller.signal.aborted) return
          const item = accepted[i]
          setProgress({ current: i, total: accepted.length, name: item.file.name })
          try {
            const inspection = await inspectImagePrivacyFile(item.file, {
              signal: controller.signal,
            })
            if (taskSeqRef.current !== seq || controller.signal.aborted) return
            updateStripItems((prev) =>
              prev.map((entry) => (entry.id === item.id ? { ...entry, inspection } : entry)),
            )
          } catch (cause) {
            if (taskSeqRef.current !== seq || controller.signal.aborted) return
            const err = normalizeImageWatermarkError(cause, "corruptImage")
            updateStripItems((prev) =>
              prev.map((entry) =>
                entry.id === item.id ? { ...entry, status: "error", errorCode: err.code } : entry,
              ),
            )
          }
          setProgress({ current: i + 1, total: accepted.length, name: item.file.name })
        }
      } finally {
        if (taskSeqRef.current === seq) {
          abortRef.current = null
          setRunningTask(null)
          setProgress(null)
        }
      }
    },
    [supersedeActiveTask, updateStripItems],
  )

  // Unwrap cross-tool transfers cleanly (supports File, Blob, and image Data URL strings)
  useIncomingInput((transfer) => {
    try {
      const file = unwrapIncomingImagePayload(transfer.value)
      const searchFeature =
        typeof window !== "undefined"
          ? (new URLSearchParams(window.location.search).get("feature")?.trim().toLowerCase() ?? "")
          : ""
      const featureParam = runtimeParams?.feature?.trim().toLowerCase() || searchFeature
      const fromExifStrip =
        featureParam === "strip" ||
        featureParam === "exif" ||
        featureParam === "lossless" ||
        transfer.source === "exif-viewer-strip" ||
        /exif/i.test(transfer.source)

      if (fromExifStrip) {
        setActiveTab("lossless-strip")
        void addStripFiles([file])
        return
      }
      if (activeTabRef.current === "batch-logo") {
        addBatchFiles([file])
        return
      }
      if (activeTabRef.current === "lossless-strip") {
        void addStripFiles([file])
        return
      }
      void loadIdSourceFile(file)
    } catch (cause) {
      supersedeActiveTask()
      const err = normalizeImageWatermarkError(cause, "invalidDataUrl")
      setCancelledMessage(false)
      setErrorState({ code: err.code, detail: err.detail })
    }
  })

  // Support global Ctrl+V paste routed to active tab
  usePasteFiles((files) => {
    if (!files.length) return
    if (activeTabRef.current === "batch-logo") {
      addBatchFiles(files)
    } else if (activeTabRef.current === "lossless-strip") {
      void addStripFiles(files)
    } else if (files[0]) {
      void loadIdSourceFile(files[0])
    }
  })

  // Tab 1 Actions
  const handleLoadSampleIdCard = async () => {
    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)
    const controller = new AbortController()
    abortRef.current = controller
    setRunningTask("sample")
    try {
      const sample = await createSampleIdCardFile(controller.signal)
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setIdSourceFile(sample)
      setIdSourceMeta({ width: 1120, height: 700 })
      setIdResult(null)
      setIdPreviewMode("live")
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizeImageWatermarkError(cause)
      if (err.code !== "cancelled") setErrorState({ code: err.code, detail: err.detail })
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setRunningTask(null)
      }
    }
  }

  const handleRunIdWatermark = async () => {
    if (!idSourceFile) return
    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)
    setIdResult(null)

    const controller = new AbortController()
    abortRef.current = controller
    setRunningTask("id-render")
    setProgress({ current: 0, total: 1, name: idSourceFile.name })

    try {
      const result = await renderIdWatermarkFile(idSourceFile, idOptions, {
        signal: controller.signal,
        onProgress: (p) => {
          if (taskSeqRef.current === seq && !controller.signal.aborted) {
            setProgress(p)
          }
        },
      })
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setIdResult(result)
      setIdPreviewMode("output")
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizeImageWatermarkError(cause)
      if (err.code !== "cancelled") setErrorState({ code: err.code, detail: err.detail })
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setRunningTask(null)
        setProgress(null)
      }
    }
  }

  // Tab 2 Actions
  const handleLoadLogoFile = async (incoming: File) => {
    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)
    const controller = new AbortController()
    abortRef.current = controller
    setRunningTask("logo-load")
    try {
      const normalized = await normalizeLogoImageFile(incoming, controller.signal)
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setLogoImage(normalized)
      setBatchOptions((prev) => ({ ...prev, logoEnabled: true }))
      setBatchZipFile(null)
      updateBatchItems((prev) => prev.map((item) => ({ id: item.id, file: item.file, status: "ready" })))
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizeImageWatermarkError(cause, "invalidLogo")
      if (err.code !== "cancelled") setErrorState({ code: err.code, detail: err.detail })
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setRunningTask(null)
      }
    }
  }

  const handleLoadSampleSeal = async () => {
    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)
    const controller = new AbortController()
    abortRef.current = controller
    setRunningTask("logo-load")
    try {
      const seal = await createSampleLogoPngFile(controller.signal)
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setLogoImage(seal)
      setBatchOptions((prev) => ({ ...prev, logoEnabled: true }))
      setBatchZipFile(null)
      updateBatchItems((prev) => prev.map((item) => ({ id: item.id, file: item.file, status: "ready" })))
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizeImageWatermarkError(cause, "invalidLogo")
      if (err.code !== "cancelled") setErrorState({ code: err.code, detail: err.detail })
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setRunningTask(null)
      }
    }
  }

  const handleLoadSampleBatch = async () => {
    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)
    const controller = new AbortController()
    abortRef.current = controller
    setRunningTask("sample")
    try {
      const [idSample, exifSample, seal] = await Promise.all([
        createSampleIdCardFile(controller.signal),
        createSampleExifPhotoFile(controller.signal),
        createSampleLogoPngFile(controller.signal),
      ])
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      if (!logoImage) {
        setLogoImage(seal)
        setBatchOptions((prev) => ({ ...prev, logoEnabled: true }))
      }
      setBatchZipFile(null)
      const items: BatchQueueItem[] = [
        { id: createClientId("bwm"), file: idSample, status: "ready" },
        { id: createClientId("bwm"), file: exifSample, status: "ready" },
      ]
      updateBatchItems(() => items)
      setSelectedBatchId(items[0].id)
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizeImageWatermarkError(cause)
      if (err.code !== "cancelled") setErrorState({ code: err.code, detail: err.detail })
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setRunningTask(null)
      }
    }
  }

  const handleRunBatchWatermark = async () => {
    if (!batchItemsRef.current.length) return
    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)
    setBatchZipFile(null)

    const itemsToProcess = batchItemsRef.current.map((item) => ({ id: item.id, file: item.file }))
    updateBatchItems((prev) =>
      prev.map((item) => ({ id: item.id, file: item.file, status: "ready" })),
    )

    const controller = new AbortController()
    abortRef.current = controller
    setRunningTask("batch-run")
    setProgress({ current: 0, total: itemsToProcess.length })

    try {
      await renderBatchLogoItems(
        itemsToProcess,
        batchOptions,
        batchOptions.logoEnabled ? logoImage?.pngBytes : undefined,
        {
          signal: controller.signal,
          onProgress: (p) => {
            if (taskSeqRef.current === seq && !controller.signal.aborted) setProgress(p)
          },
          onItemUpdate: (id, update) => {
            if (taskSeqRef.current !== seq || controller.signal.aborted) return
            updateBatchItems((prev) =>
              prev.map((item) => (item.id === id ? { ...item, ...update } : item)),
            )
          },
        },
      )
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizeImageWatermarkError(cause)
      if (err.code !== "cancelled") setErrorState({ code: err.code, detail: err.detail })
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setRunningTask(null)
        setProgress(null)
      }
    }
  }

  const handlePackBatchZip = async () => {
    const doneFiles = batchItemsRef.current
      .filter((item) => item.status === "done" && item.result?.file)
      .map((item) => item.result!.file)
    if (!doneFiles.length) return

    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)
    const controller = new AbortController()
    abortRef.current = controller
    setRunningTask("batch-zip")
    setProgress({ current: 0, total: doneFiles.length })

    try {
      const zip = await createWatermarkArchiveZip(
        doneFiles,
        "watermarked-images.zip",
        {
          tool: "image-watermark",
          mode: "batch-logo",
          options: batchOptions,
          files: doneFiles.map((f) => ({ name: f.name, bytes: f.size, type: f.type })),
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            if (taskSeqRef.current === seq && !controller.signal.aborted) setProgress(p)
          },
        },
      )
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setBatchZipFile(zip)
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizeImageWatermarkError(cause)
      if (err.code !== "cancelled") setErrorState({ code: err.code, detail: err.detail })
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setRunningTask(null)
        setProgress(null)
      }
    }
  }

  // Tab 3 Actions
  const handleLoadSampleExifPhoto = async () => {
    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)
    const controller = new AbortController()
    abortRef.current = controller
    setRunningTask("sample")
    try {
      const sample = await createSampleExifPhotoFile(controller.signal)
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const inspection = await inspectImagePrivacyFile(sample, { signal: controller.signal })
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const newItem: StripQueueItem = {
        id: createClientId("strip"),
        file: sample,
        status: "ready",
        inspection,
      }
      setStripZipFile(null)
      updateStripItems((prev) => [newItem, ...prev])
      setSelectedStripId(newItem.id)
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizeImageWatermarkError(cause)
      if (err.code !== "cancelled") setErrorState({ code: err.code, detail: err.detail })
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setRunningTask(null)
      }
    }
  }

  const handleRunLosslessStrip = async () => {
    if (!stripItemsRef.current.length) return
    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)
    setStripZipFile(null)

    const targets = stripItemsRef.current.map((item) => ({ id: item.id, file: item.file }))
    updateStripItems((prev) =>
      prev.map((item) => ({
        id: item.id,
        file: item.file,
        status: "ready",
        inspection: item.inspection,
      })),
    )

    const controller = new AbortController()
    abortRef.current = controller
    setRunningTask("strip-run")
    setProgress({ current: 0, total: targets.length })

    try {
      await stripImagesLosslessly(targets, stripOptions, {
        signal: controller.signal,
        onProgress: (p) => {
          if (taskSeqRef.current === seq && !controller.signal.aborted) setProgress(p)
        },
        onItemUpdate: (id, update) => {
          if (taskSeqRef.current !== seq || controller.signal.aborted) return
          updateStripItems((prev) =>
            prev.map((item) => (item.id === id ? { ...item, ...update } : item)),
          )
        },
      })
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizeImageWatermarkError(cause)
      if (err.code !== "cancelled") setErrorState({ code: err.code, detail: err.detail })
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setRunningTask(null)
        setProgress(null)
      }
    }
  }

  const handlePackStripZip = async () => {
    const doneFiles = stripItemsRef.current
      .filter((item) => item.status === "done" && item.report?.file)
      .map((item) => item.report!.file)
    if (!doneFiles.length) return

    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)
    const controller = new AbortController()
    abortRef.current = controller
    setRunningTask("strip-zip")
    setProgress({ current: 0, total: doneFiles.length })

    try {
      const zip = await createWatermarkArchiveZip(
        doneFiles,
        "privacy-cleaned-images.zip",
        {
          tool: "image-watermark",
          mode: "lossless-strip",
          options: stripOptions,
          files: doneFiles.map((f) => ({ name: f.name, bytes: f.size, type: f.type })),
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            if (taskSeqRef.current === seq && !controller.signal.aborted) setProgress(p)
          },
        },
      )
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setStripZipFile(zip)
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizeImageWatermarkError(cause)
      if (err.code !== "cancelled") setErrorState({ code: err.code, detail: err.detail })
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setRunningTask(null)
        setProgress(null)
      }
    }
  }

  const activeErrorCopy = errorState ? resolveErrorCopy(t, errorState.code) : null
  const batchDoneCount = batchItems.filter((item) => item.status === "done").length
  const batchErrorCount = batchItems.filter((item) => item.status === "error").length
  const stripDoneCount = stripItems.filter((item) => item.status === "done").length
  const stripErrorCount = stripItems.filter((item) => item.status === "error").length

  const filteredStripFields = useMemo(() => {
    const audit =
      selectedStripItem?.report?.beforeAudit ?? selectedStripItem?.inspection?.audit ?? null
    if (!audit) return []
    const q = stripFilter.trim().toLowerCase()
    if (!q) return audit.fields
    return audit.fields.filter(
      (f) => f.key.toLowerCase().includes(q) || f.value.toLowerCase().includes(q),
    )
  }, [selectedStripItem, stripFilter])

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-1 pb-10 sm:px-3">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-7 w-7 shrink-0 text-md-primary" aria-hidden="true" />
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

      {/* Progress / Cancellation / Error Banners */}
      {isRunning && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-4"
        >
          <div className="flex items-center gap-2.5 text-sm text-md-on-surface">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-md-primary" aria-hidden="true" />
            <span>
              {runningTask === "batch-zip" || runningTask === "strip-zip"
                ? t("progressZip")
                    .replace("{current}", String(progress?.current ?? 0))
                    .replace("{total}", String(progress?.total ?? 1))
                : t("progressGeneric")
                    .replace("{current}", String(progress?.current ?? 0))
                    .replace("{total}", String(progress?.total ?? 1))}
              {progress?.name ? ` · ${progress.name}` : ""}
            </span>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={handleUserCancel}>
            <Square className="h-3.5 w-3.5" />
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

      {/* Main 3-Mode Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          setActiveTab(value as ToolTabMode)
          setErrorState(null)
          setCancelledMessage(false)
        }}
      >
        <TabsList className="grid w-full grid-cols-1 sm:grid-cols-3">
          <TabsTrigger value="id-watermark" className="gap-2">
            <Stamp className="h-4 w-4" aria-hidden="true" />
            <span>{t("tabIdWatermark")}</span>
          </TabsTrigger>
          <TabsTrigger value="batch-logo" className="gap-2">
            <Images className="h-4 w-4" aria-hidden="true" />
            <span>{t("tabBatchLogo")}</span>
          </TabsTrigger>
          <TabsTrigger value="lossless-strip" className="gap-2">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <span>{t("tabLosslessStrip")}</span>
          </TabsTrigger>
        </TabsList>

        {/* ================================================================ */}
        {/* TAB 1: Anti-Theft ID Card Watermark                              */}
        {/* ================================================================ */}
        <TabsContent value="id-watermark" className="mt-5">
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
            {/* Controls Column */}
            <div className="space-y-4">
              <Card>
                <CardContent className="space-y-3 p-4 sm:p-5">
                  <FileDropZone
                    accept={IMAGE_ACCEPT}
                    maxBytes={IMAGE_WATERMARK_LIMITS.inputBytes}
                    title={t("idDropTitle")}
                    hint={t("idDropHint")}
                    onFiles={(files) => {
                      if (files[0]) void loadIdSourceFile(files[0])
                    }}
                  >
                    {idSourceFile
                      ? (browse) => (
                          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3.5">
                            <div className="min-w-0 space-y-1">
                              <p className="truncate font-mono text-sm font-semibold text-md-on-surface">
                                {idSourceFile.name}
                              </p>
                              <p className="text-xs text-md-on-surface-variant">
                                {idSourceMeta
                                  ? t("idSourceSummary")
                                      .replace("{name}", idSourceFile.type || "image")
                                      .replace("{width}", String(idSourceMeta.width))
                                      .replace("{height}", String(idSourceMeta.height))
                                      .replace("{size}", formatBytes(idSourceFile.size))
                                  : formatBytes(idSourceFile.size)}
                              </p>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <Button type="button" variant="outline" size="sm" onClick={browse}>
                                <RefreshCw className="h-4 w-4" />
                                {t("replaceImage")}
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  supersedeActiveTask()
                                  setIdSourceFile(null)
                                  setIdSourceMeta(null)
                                  setIdResult(null)
                                  setErrorState(null)
                                  setCancelledMessage(false)
                                }}
                              >
                                <Trash2 className="h-4 w-4" />
                                {t("clearImage")}
                              </Button>
                            </div>
                          </div>
                        )
                      : undefined}
                  </FileDropZone>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-md-on-surface-variant">
                      {t("idPrivacyBadgeStripNote")}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isRunning}
                      onClick={() => void handleLoadSampleIdCard()}
                    >
                      <Sparkles className="h-4 w-4" />
                      {t("loadSampleIdCard")}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">{t("idTextTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="space-y-2">
                    <Label htmlFor={`${baseId}-id-text`}>{t("idTextLabel")}</Label>
                    <Textarea
                      id={`${baseId}-id-text`}
                      data-primary-input=""
                      rows={2}
                      maxLength={IMAGE_WATERMARK_LIMITS.maxTextLength}
                      value={idOptions.text}
                      placeholder={t("idTextPlaceholder")}
                      onChange={(e) => updateIdOptions({ text: e.target.value })}
                    />
                    <p className="text-xs text-md-on-surface-variant">{t("idTextHint")}</p>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-md-on-surface-variant">
                      {t("idPresetsLabel")}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {ID_WATERMARK_PRESET_TEXTS.map((preset, idx) => (
                        <Button
                          key={preset}
                          type="button"
                          variant={idOptions.text === preset ? "default" : "outline"}
                          size="sm"
                          className="h-auto px-2.5 py-1 text-xs"
                          onClick={() => updateIdOptions({ text: preset })}
                        >
                          {t(`idPreset${idx + 1}`)}
                        </Button>
                      ))}
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">{t("idLayoutTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label>
                        {t("fontSizeLabel").replace("{size}", String(idOptions.fontSize))}
                      </Label>
                      <Slider
                        min={12}
                        max={84}
                        step={1}
                        value={[idOptions.fontSize]}
                        onValueChange={([v]) => updateIdOptions({ fontSize: v })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>
                        {t("opacityLabel").replace("{pct}", String(idOptions.opacityPct))}
                      </Label>
                      <Slider
                        min={8}
                        max={95}
                        step={1}
                        value={[idOptions.opacityPct]}
                        onValueChange={([v]) => updateIdOptions({ opacityPct: v })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>
                        {t("angleLabel").replace("{deg}", String(idOptions.angleDeg))}
                      </Label>
                      <Slider
                        min={-75}
                        max={75}
                        step={1}
                        value={[idOptions.angleDeg]}
                        onValueChange={([v]) => updateIdOptions({ angleDeg: v })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>{t("gapXLabel").replace("{gap}", String(idOptions.gapX))}</Label>
                      <Slider
                        min={24}
                        max={360}
                        step={4}
                        value={[idOptions.gapX]}
                        onValueChange={([v]) => updateIdOptions({ gapX: v })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>{t("gapYLabel").replace("{gap}", String(idOptions.gapY))}</Label>
                      <Slider
                        min={24}
                        max={360}
                        step={4}
                        value={[idOptions.gapY]}
                        onValueChange={([v]) => updateIdOptions({ gapY: v })}
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor={`${baseId}-primary-color`}>{t("primaryColorLabel")}</Label>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          id={`${baseId}-primary-color`}
                          type="color"
                          value={idOptions.color}
                          onChange={(e) => updateIdOptions({ color: e.target.value })}
                          className="h-9 w-11 cursor-pointer rounded-lg border border-md-outline-variant bg-md-surface p-0.5"
                        />
                        {COLOR_PRESETS.map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            aria-label={hex}
                            onClick={() => updateIdOptions({ color: hex })}
                            className={`h-6 w-6 rounded-full border ${
                              idOptions.color.toLowerCase() === hex.toLowerCase()
                                ? "ring-2 ring-md-primary ring-offset-2 ring-offset-md-surface border-md-primary"
                                : "border-md-outline-variant"
                            }`}
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>
                    </div>

                    {idOptions.dualColorEnabled && (
                      <div className="space-y-2">
                        <Label htmlFor={`${baseId}-secondary-color`}>
                          {t("secondaryColorLabel")}
                        </Label>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            id={`${baseId}-secondary-color`}
                            type="color"
                            value={idOptions.secondaryColor}
                            onChange={(e) => updateIdOptions({ secondaryColor: e.target.value })}
                            className="h-9 w-11 cursor-pointer rounded-lg border border-md-outline-variant bg-md-surface p-0.5"
                          />
                          {COLOR_PRESETS.map((hex) => (
                            <button
                              key={`sec-${hex}`}
                              type="button"
                              aria-label={hex}
                              onClick={() => updateIdOptions({ secondaryColor: hex })}
                              className={`h-6 w-6 rounded-full border ${
                                idOptions.secondaryColor.toLowerCase() === hex.toLowerCase()
                                  ? "ring-2 ring-md-primary ring-offset-2 ring-offset-md-surface border-md-primary"
                                  : "border-md-outline-variant"
                              }`}
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="space-y-3 border-t border-md-outline-variant pt-3">
                    <div className="flex items-center justify-between gap-3">
                      <Label htmlFor={`${baseId}-scale-res`}>{t("scaleWithImageLabel")}</Label>
                      <Switch
                        id={`${baseId}-scale-res`}
                        checked={idOptions.scaleWithImage}
                        onCheckedChange={(v) => updateIdOptions({ scaleWithImage: v })}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <Label htmlFor={`${baseId}-stagger`}>{t("staggerLabel")}</Label>
                      <Switch
                        id={`${baseId}-stagger`}
                        checked={idOptions.stagger}
                        onCheckedChange={(v) => updateIdOptions({ stagger: v })}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <Label htmlFor={`${baseId}-stroke`}>{t("strokeEnabledLabel")}</Label>
                      <Switch
                        id={`${baseId}-stroke`}
                        checked={idOptions.strokeEnabled}
                        onCheckedChange={(v) => updateIdOptions({ strokeEnabled: v })}
                      />
                    </div>

                    {idOptions.strokeEnabled && (
                      <div className="flex items-center gap-3 pl-2">
                        <Label htmlFor={`${baseId}-stroke-color`} className="text-xs">
                          {t("strokeColorLabel")}
                        </Label>
                        <input
                          id={`${baseId}-stroke-color`}
                          type="color"
                          value={idOptions.strokeColor}
                          onChange={(e) => updateIdOptions({ strokeColor: e.target.value })}
                          className="h-8 w-10 cursor-pointer rounded-md border border-md-outline-variant bg-md-surface p-0.5"
                        />
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-3">
                      <Label htmlFor={`${baseId}-dual`}>{t("dualColorEnabledLabel")}</Label>
                      <Switch
                        id={`${baseId}-dual`}
                        checked={idOptions.dualColorEnabled}
                        onCheckedChange={(v) => updateIdOptions({ dualColorEnabled: v })}
                      />
                    </div>

                    <div className="space-y-1 rounded-xl bg-md-surface-container-low p-3">
                      <div className="flex items-center justify-between gap-3">
                        <Label htmlFor={`${baseId}-anti-ai`} className="font-medium">
                          {t("antiAiNoiseLabel")}
                        </Label>
                        <Switch
                          id={`${baseId}-anti-ai`}
                          checked={idOptions.antiAiNoise}
                          onCheckedChange={(v) => updateIdOptions({ antiAiNoise: v })}
                        />
                      </div>
                      <p className="text-xs leading-relaxed text-md-on-surface-variant">
                        {t("antiAiNoiseHint")}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">{t("outputSettingsTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor={`${baseId}-id-format`}>{t("outputFormatLabel")}</Label>
                      <Select
                        value={idOptions.outputFormat}
                        onValueChange={(v) =>
                          updateIdOptions({ outputFormat: v as OutputImageFormat })
                        }
                      >
                        <SelectTrigger id={`${baseId}-id-format`} aria-label={t("outputFormatLabel")}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="jpeg">JPEG</SelectItem>
                          <SelectItem value="png">PNG</SelectItem>
                          <SelectItem value="webp">WebP</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>
                        {t("qualityLabel").replace("{quality}", String(idOptions.qualityPct))}
                      </Label>
                      <Slider
                        min={10}
                        max={100}
                        step={1}
                        disabled={idOptions.outputFormat === "png"}
                        value={[idOptions.qualityPct]}
                        onValueChange={([v]) => updateIdOptions({ qualityPct: v })}
                      />
                    </div>
                  </div>

                  <Button
                    type="button"
                    className="w-full"
                    disabled={isRunning || !idSourceFile || !idOptions.text.trim()}
                    onClick={() => void handleRunIdWatermark()}
                  >
                    {runningTask === "id-render" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Stamp className="h-4 w-4" />
                    )}
                    {t("runIdWatermark")}
                  </Button>
                </CardContent>
              </Card>
            </div>

            {/* Live Preview & Result Column */}
            <div className="space-y-4">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-base">{t("idPreviewTitle")}</CardTitle>
                    {idResult && (
                      <SegmentedControl
                        value={idPreviewMode}
                        onValueChange={(v) => setIdPreviewMode(v as "live" | "output")}
                      >
                        <SegmentedControlItem value="live">
                          {t("idPreviewModeLive")}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="output">
                          {t("idPreviewModeOutput")}
                        </SegmentedControlItem>
                      </SegmentedControl>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div
                    className="flex min-h-[340px] items-center justify-center overflow-hidden rounded-xl border border-md-outline-variant p-3"
                    style={CHECKERBOARD_STYLE}
                  >
                    {!idSourceFile ? (
                      <p className="max-w-sm text-center text-sm text-md-on-surface-variant">
                        {t("idPreviewEmpty")}
                      </p>
                    ) : idPreviewMode === "output" && idResultPreviewUrl ? (
                      <img
                        src={idResultPreviewUrl}
                        alt={idResult?.file.name ?? idSourceFile.name}
                        className="mx-auto block max-h-[540px] w-auto max-w-full rounded-lg shadow-sm"
                      />
                    ) : (
                      <IdWatermarkLiveCanvas file={idSourceFile} options={idOptions} />
                    )}
                  </div>

                  {idResult && (
                    <div className="space-y-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-4">
                      <div className="flex items-start gap-2">
                        <CheckCircle2
                          className="mt-0.5 h-5 w-5 shrink-0 text-md-primary"
                          aria-hidden="true"
                        />
                        <div className="min-w-0 space-y-1">
                          <p className="text-sm font-semibold text-md-on-surface">
                            {t("idResultTitle")
                              .replace("{width}", String(idResult.width))
                              .replace("{height}", String(idResult.height))
                              .replace("{size}", formatBytes(idResult.file.size))
                              .replace("{ms}", String(idResult.elapsedMs))}
                          </p>
                          <p className="text-xs text-md-on-surface-variant">
                            {t("idResultMetaNote")}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <FileDownloadButton file={idResult.file} label={t("downloadFile")} />
                        <CopyImageButton image={() => idResult.file} />
                        <SendToMenu
                          value={idResult.file}
                          source={t("sendIdOutputSource")}
                          filename={idResult.file.name}
                        />
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        {/* ================================================================ */}
        {/* TAB 2: Batch Logo & Corner Text Watermark                        */}
        {/* ================================================================ */}
        <TabsContent value="batch-logo" className="mt-5">
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
            <div className="space-y-4">
              <Card>
                <CardContent className="space-y-3 p-4 sm:p-5">
                  <FileDropZone
                    accept={IMAGE_ACCEPT}
                    multiple
                    maxBytes={IMAGE_WATERMARK_LIMITS.inputBytes}
                    title={t("batchDropTitle")}
                    hint={t("batchDropHint")}
                    onFiles={addBatchFiles}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isRunning}
                      onClick={() => void handleLoadSampleBatch()}
                    >
                      <Sparkles className="h-4 w-4" />
                      {t("loadSampleBatch")}
                    </Button>
                    {batchItems.length > 0 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isRunning}
                        onClick={() => {
                          supersedeActiveTask()
                          updateBatchItems(() => [])
                          setSelectedBatchId("")
                          setBatchZipFile(null)
                          setErrorState(null)
                          setCancelledMessage(false)
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                        {t("clearBatch")}
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">{t("batchOverlayTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Logo Section */}
                  <div className="space-y-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <Label htmlFor={`${baseId}-logo-enable`} className="font-semibold">
                        {t("logoEnableLabel")}
                      </Label>
                      <Switch
                        id={`${baseId}-logo-enable`}
                        checked={batchOptions.logoEnabled}
                        onCheckedChange={(v) => updateBatchOptions({ logoEnabled: v })}
                      />
                    </div>

                    {batchOptions.logoEnabled && (
                      <div className="space-y-2">
                        <FileDropZone
                          accept={LOGO_ACCEPT}
                          maxBytes={IMAGE_WATERMARK_LIMITS.stampBytes}
                          title={t("logoDropTitle")}
                          hint={t("logoDropHint")}
                          onFiles={(files) => {
                            if (files[0]) void handleLoadLogoFile(files[0])
                          }}
                        >
                          {logoImage
                            ? (browse) => (
                                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-md-outline-variant bg-md-surface p-2.5">
                                  <div className="flex min-w-0 items-center gap-3">
                                    {logoPreviewUrl && (
                                      <img
                                        src={logoPreviewUrl}
                                        alt={logoImage.file.name}
                                        className="h-11 w-11 shrink-0 rounded-lg border border-md-outline-variant object-contain p-0.5"
                                        style={CHECKERBOARD_STYLE}
                                      />
                                    )}
                                    <div className="min-w-0">
                                      <p className="truncate font-mono text-xs font-semibold text-md-on-surface">
                                        {logoImage.file.name}
                                      </p>
                                      <p className="text-xs text-md-on-surface-variant">
                                        {t("logoSummary")
                                          .replace("{name}", "PNG")
                                          .replace("{width}", String(logoImage.width))
                                          .replace("{height}", String(logoImage.height))}
                                      </p>
                                    </div>
                                  </div>
                                  <div className="flex gap-1.5">
                                    <Button type="button" variant="outline" size="sm" onClick={browse}>
                                      {t("replaceLogo")}
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => {
                                        setLogoImage(null)
                                        updateBatchOptions({})
                                      }}
                                    >
                                      {t("clearLogo")}
                                    </Button>
                                  </div>
                                </div>
                              )
                            : undefined}
                        </FileDropZone>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isRunning}
                          onClick={() => void handleLoadSampleSeal()}
                        >
                          <ImagePlus className="h-4 w-4" />
                          {t("loadSampleSeal")}
                        </Button>
                      </div>
                    )}
                  </div>

                  {/* Corner Text Section */}
                  <div className="space-y-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <Label htmlFor={`${baseId}-batch-text-enable`} className="font-semibold">
                        {t("textEnableLabel")}
                      </Label>
                      <Switch
                        id={`${baseId}-batch-text-enable`}
                        checked={batchOptions.textEnabled}
                        onCheckedChange={(v) => updateBatchOptions({ textEnabled: v })}
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor={`${baseId}-batch-text`}>{t("batchTextLabel")}</Label>
                      <Input
                        id={`${baseId}-batch-text`}
                        data-primary-input=""
                        maxLength={IMAGE_WATERMARK_LIMITS.maxTextLength}
                        className={!batchOptions.textEnabled ? "opacity-65" : undefined}
                        value={batchOptions.text}
                        placeholder={t("batchTextPlaceholder")}
                        onChange={(e) =>
                          updateBatchOptions({ textEnabled: true, text: e.target.value })
                        }
                      />
                    </div>

                    {batchOptions.textEnabled && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <Label htmlFor={`${baseId}-batch-text-color`}>
                            {t("primaryColorLabel")}
                          </Label>
                          <div className="flex items-center gap-2">
                            <input
                              id={`${baseId}-batch-text-color`}
                              type="color"
                              value={batchOptions.textColor}
                              onChange={(e) => updateBatchOptions({ textColor: e.target.value })}
                              className="h-8 w-10 cursor-pointer rounded-md border border-md-outline-variant bg-md-surface p-0.5"
                            />
                            <Switch
                              id={`${baseId}-batch-stroke`}
                              checked={batchOptions.textStrokeEnabled}
                              onCheckedChange={(v) =>
                                updateBatchOptions({ textStrokeEnabled: v })
                              }
                            />
                            <Label htmlFor={`${baseId}-batch-stroke`} className="text-xs">
                              {t("strokeEnabledLabel")}
                            </Label>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <Label>
                            {t("batchFontSizeLabel").replace(
                              "{pct}",
                              String(batchOptions.fontSizePct),
                            )}
                          </Label>
                          <Slider
                            min={1.5}
                            max={10}
                            step={0.2}
                            value={[batchOptions.fontSizePct]}
                            onValueChange={([v]) => updateBatchOptions({ fontSizePct: v })}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Layout & Position Controls */}
                  <div className="space-y-3">
                    <div className="space-y-2">
                      <Label>{t("batchLayoutLabel")}</Label>
                      <div>
                        <SegmentedControl
                          value={batchOptions.layout}
                          onValueChange={(v) =>
                            updateBatchOptions({ layout: v as WatermarkLayoutMode })
                          }
                        >
                          <SegmentedControlItem value="anchor">
                            {t("batchLayoutAnchor")}
                          </SegmentedControlItem>
                          <SegmentedControlItem value="tiled">
                            {t("batchLayoutTiled")}
                          </SegmentedControlItem>
                        </SegmentedControl>
                      </div>
                    </div>

                    {batchOptions.layout === "anchor" ? (
                      <div className="space-y-2">
                        <Label>{t("anchorLabel")}</Label>
                        <div className="grid grid-cols-3 gap-1.5">
                          {WATERMARK_ANCHOR_POSITIONS.map((pos) => (
                            <Button
                              key={pos}
                              type="button"
                              size="sm"
                              variant={batchOptions.anchor === pos ? "default" : "outline"}
                              onClick={() => updateBatchOptions({ anchor: pos })}
                            >
                              {t(ANCHOR_LABEL_KEYS[pos])}
                            </Button>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-2">
                          <Label>
                            {t("batchGapXPctLabel").replace(
                              "{pct}",
                              String(batchOptions.gapXPct),
                            )}
                          </Label>
                          <Slider
                            min={6}
                            max={50}
                            step={1}
                            value={[batchOptions.gapXPct]}
                            onValueChange={([v]) => updateBatchOptions({ gapXPct: v })}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>
                            {t("batchGapYPctLabel").replace(
                              "{pct}",
                              String(batchOptions.gapYPct),
                            )}
                          </Label>
                          <Slider
                            min={6}
                            max={50}
                            step={1}
                            value={[batchOptions.gapYPct]}
                            onValueChange={([v]) => updateBatchOptions({ gapYPct: v })}
                          />
                        </div>
                      </div>
                    )}

                    <div className="grid gap-4 sm:grid-cols-2">
                      {batchOptions.logoEnabled && (
                        <div className="space-y-2">
                          <Label>
                            {t("logoScaleLabel").replace(
                              "{pct}",
                              String(batchOptions.logoScalePct),
                            )}
                          </Label>
                          <Slider
                            min={5}
                            max={55}
                            step={1}
                            value={[batchOptions.logoScalePct]}
                            onValueChange={([v]) => updateBatchOptions({ logoScalePct: v })}
                          />
                        </div>
                      )}
                      <div className="space-y-2">
                        <Label>
                          {t("marginPctLabel").replace("{pct}", String(batchOptions.marginPct))}
                        </Label>
                        <Slider
                          min={0}
                          max={20}
                          step={0.5}
                          value={[batchOptions.marginPct]}
                          onValueChange={([v]) => updateBatchOptions({ marginPct: v })}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>
                          {t("opacityLabel").replace("{pct}", String(batchOptions.opacityPct))}
                        </Label>
                        <Slider
                          min={5}
                          max={100}
                          step={1}
                          value={[batchOptions.opacityPct]}
                          onValueChange={([v]) => updateBatchOptions({ opacityPct: v })}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>
                          {t("batchRotationLabel").replace(
                            "{deg}",
                            String(batchOptions.rotationDeg),
                          )}
                        </Label>
                        <Slider
                          min={-90}
                          max={90}
                          step={1}
                          value={[batchOptions.rotationDeg]}
                          onValueChange={([v]) => updateBatchOptions({ rotationDeg: v })}
                        />
                      </div>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label htmlFor={`${baseId}-batch-format`}>
                          {t("batchOutputFormatLabel")}
                        </Label>
                        <Select
                          value={batchOptions.outputFormat}
                          onValueChange={(v) =>
                            updateBatchOptions({ outputFormat: v as BatchOutputFormat })
                          }
                        >
                          <SelectTrigger
                            id={`${baseId}-batch-format`}
                            aria-label={t("batchOutputFormatLabel")}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="match">{t("formatMatchOriginal")}</SelectItem>
                            <SelectItem value="png">PNG</SelectItem>
                            <SelectItem value="jpeg">JPEG</SelectItem>
                            <SelectItem value="webp">WebP</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>
                          {t("qualityLabel").replace("{quality}", String(batchOptions.qualityPct))}
                        </Label>
                        <Slider
                          min={10}
                          max={100}
                          step={1}
                          disabled={batchOptions.outputFormat === "png"}
                          value={[batchOptions.qualityPct]}
                          onValueChange={([v]) => updateBatchOptions({ qualityPct: v })}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-2">
                    <Button
                      type="button"
                      className="flex-1"
                      disabled={isRunning || batchItems.length === 0}
                      onClick={() => void handleRunBatchWatermark()}
                    >
                      {runningTask === "batch-run" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Images className="h-4 w-4" />
                      )}
                      {(batchDoneCount > 0 ? t("rerunBatchWatermark") : t("runBatchWatermark")).replace(
                        "{count}",
                        String(batchItems.length),
                      )}
                    </Button>
                    {batchDoneCount > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={isRunning}
                        onClick={() => void handlePackBatchZip()}
                      >
                        <FileArchive className="h-4 w-4" />
                        {t("packBatchZip").replace("{count}", String(batchDoneCount))}
                      </Button>
                    )}
                    {batchZipFile && (
                      <FileDownloadButton file={batchZipFile} label={t("downloadZip")} />
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Right Column: Queue & Preview */}
            <div className="space-y-4">
              {batchItems.length > 0 && (
                <Card>
                  <CardHeader className="pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle className="text-base">
                        {t("batchQueueTitle").replace("{count}", String(batchItems.length))}
                      </CardTitle>
                      <span className="text-xs text-md-on-surface-variant">
                        {t("batchQueueStats")
                          .replace("{done}", String(batchDoneCount))
                          .replace("{error}", String(batchErrorCount))}
                      </span>
                    </div>
                  </CardHeader>
                  <CardContent className="max-h-72 space-y-2 overflow-y-auto">
                    {batchItems.map((item, idx) => (
                      <div
                        key={item.id}
                        className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 transition-colors ${
                          selectedBatchItem?.id === item.id
                            ? "border-md-primary bg-md-primary-container/25"
                            : "border-md-outline-variant bg-md-surface-container-low"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedBatchId(item.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="truncate font-mono text-xs font-medium text-md-on-surface">
                            {idx + 1}. {item.file.name}
                          </p>
                          <p className="text-[11px] text-md-on-surface-variant">
                            {item.result
                              ? t("batchResultStats")
                                  .replace("{width}", String(item.result.width))
                                  .replace("{height}", String(item.result.height))
                                  .replace("{orig}", formatBytes(item.file.size))
                                  .replace("{out}", formatBytes(item.result.file.size))
                                  .replace("{ms}", String(item.result.elapsedMs))
                              : formatBytes(item.file.size)}
                          </p>
                        </button>
                        <Badge
                          variant={
                            item.status === "error"
                              ? "destructive"
                              : item.status === "done"
                                ? "default"
                                : "secondary"
                          }
                        >
                          {t(`status_${item.status}`)}
                        </Badge>
                        {item.result?.file && (
                          <FileDownloadButton
                            file={item.result.file}
                            label=""
                            ariaLabel={`${t("downloadFile")} ${item.result.file.name}`}
                            variant="outline"
                          />
                        )}
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 shrink-0"
                          aria-label={`${t("removeItem")} ${item.file.name}`}
                          disabled={isRunning}
                          onClick={() => {
                            setBatchZipFile(null)
                            updateBatchItems((prev) => prev.filter((e) => e.id !== item.id))
                          }}
                        >
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">
                    {t("batchPreviewTitle")}
                    {selectedBatchItem ? ` · ${selectedBatchItem.file.name}` : ""}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div
                    className="flex min-h-[300px] items-center justify-center overflow-hidden rounded-xl border border-md-outline-variant p-3"
                    style={CHECKERBOARD_STYLE}
                  >
                    {!selectedBatchItem ? (
                      <p className="max-w-sm text-center text-sm text-md-on-surface-variant">
                        {t("batchPreviewEmpty")}
                      </p>
                    ) : selectedBatchItem.result && selectedBatchOutputUrl ? (
                      <img
                        src={selectedBatchOutputUrl}
                        alt={selectedBatchItem.result.file.name}
                        className="mx-auto block max-h-[460px] w-auto max-w-full rounded-lg shadow-sm"
                      />
                    ) : (
                      <BatchItemLiveCanvas
                        file={selectedBatchItem.file}
                        options={batchOptions}
                        logoFile={batchOptions.logoEnabled ? (logoImage?.file ?? null) : null}
                      />
                    )}
                  </div>

                  {selectedBatchItem?.result?.file && (
                    <div className="flex flex-wrap gap-2">
                      <FileDownloadButton
                        file={selectedBatchItem.result.file}
                        label={t("downloadFile")}
                      />
                      <CopyImageButton image={() => selectedBatchItem.result!.file} />
                      <SendToMenu
                        value={selectedBatchItem.result.file}
                        source={`${t("sendBatchItemSource")} · ${selectedBatchItem.file.name}`}
                        filename={selectedBatchItem.result.file.name}
                      />
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        {/* ================================================================ */}
        {/* TAB 3: Lossless Binary EXIF / GPS / XMP Stripper                 */}
        {/* ================================================================ */}
        <TabsContent value="lossless-strip" className="mt-5">
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
            <div className="space-y-4">
              <Card>
                <CardContent className="space-y-3 p-4 sm:p-5">
                  <FileDropZone
                    accept={LOSSLESS_ACCEPT}
                    multiple
                    maxBytes={IMAGE_WATERMARK_LIMITS.inputBytes}
                    title={t("stripDropTitle")}
                    hint={t("stripDropHint")}
                    onFiles={(files) => void addStripFiles(files)}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-md-on-surface-variant">
                      {t("stripLimitsHint")}
                    </span>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isRunning}
                        onClick={() => void handleLoadSampleExifPhoto()}
                      >
                        <Sparkles className="h-4 w-4" />
                        {t("loadSampleExifPhoto")}
                      </Button>
                      {stripItems.length > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isRunning}
                          onClick={() => {
                            supersedeActiveTask()
                            updateStripItems(() => [])
                            setSelectedStripId("")
                            setStripZipFile(null)
                            setErrorState(null)
                            setCancelledMessage(false)
                          }}
                        >
                          <Trash2 className="h-4 w-4" />
                          {t("clearBatch")}
                        </Button>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">{t("stripOptionsTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1 rounded-xl bg-md-surface-container-low p-3">
                    <div className="flex items-center justify-between gap-3">
                      <Label htmlFor={`${baseId}-preserve-icc`} className="font-medium">
                        {t("preserveIccLabel")}
                      </Label>
                      <Switch
                        id={`${baseId}-preserve-icc`}
                        checked={stripOptions.preserveIccProfile}
                        onCheckedChange={(v) => updateStripOptions({ preserveIccProfile: v })}
                      />
                    </div>
                    <p className="text-xs leading-relaxed text-md-on-surface-variant">
                      {t("preserveIccHint")}
                    </p>
                  </div>

                  <div className="space-y-1 rounded-xl bg-md-surface-container-low p-3">
                    <div className="flex items-center justify-between gap-3">
                      <Label htmlFor={`${baseId}-preserve-phys`} className="font-medium">
                        {t("preservePhysicalLabel")}
                      </Label>
                      <Switch
                        id={`${baseId}-preserve-phys`}
                        checked={stripOptions.preservePhysicalResolution}
                        onCheckedChange={(v) =>
                          updateStripOptions({ preservePhysicalResolution: v })
                        }
                      />
                    </div>
                    <p className="text-xs leading-relaxed text-md-on-surface-variant">
                      {t("preservePhysicalHint")}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor={`${baseId}-strip-filter`}>{t("stripFilterLabel")}</Label>
                    <Input
                      id={`${baseId}-strip-filter`}
                      data-primary-input=""
                      value={stripFilter}
                      placeholder={t("stripFilterPlaceholder")}
                      onChange={(e) => setStripFilter(e.target.value)}
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      className="flex-1"
                      disabled={isRunning || stripItems.length === 0}
                      onClick={() => void handleRunLosslessStrip()}
                    >
                      {runningTask === "strip-run" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-4 w-4" />
                      )}
                      {t("runLosslessStrip").replace("{count}", String(stripItems.length))}
                    </Button>
                    {stripDoneCount > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={isRunning}
                        onClick={() => void handlePackStripZip()}
                      >
                        <FileArchive className="h-4 w-4" />
                        {t("packStripZip").replace("{count}", String(stripDoneCount))}
                      </Button>
                    )}
                    {stripZipFile && (
                      <FileDownloadButton file={stripZipFile} label={t("downloadZip")} />
                    )}
                  </div>
                </CardContent>
              </Card>

              {stripItems.length > 0 && (
                <Card>
                  <CardHeader className="pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle className="text-base">
                        {t("batchQueueTitle").replace("{count}", String(stripItems.length))}
                      </CardTitle>
                      <span className="text-xs text-md-on-surface-variant">
                        {t("batchQueueStats")
                          .replace("{done}", String(stripDoneCount))
                          .replace("{error}", String(stripErrorCount))}
                      </span>
                    </div>
                  </CardHeader>
                  <CardContent className="max-h-72 space-y-2 overflow-y-auto">
                    {stripItems.map((item, idx) => {
                      const beforeAudit = item.report?.beforeAudit ?? item.inspection?.audit
                      return (
                        <div
                          key={item.id}
                          className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 transition-colors ${
                            selectedStripItem?.id === item.id
                              ? "border-md-primary bg-md-primary-container/25"
                              : "border-md-outline-variant bg-md-surface-container-low"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedStripId(item.id)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <p className="truncate font-mono text-xs font-medium text-md-on-surface">
                              {idx + 1}. {item.file.name}
                            </p>
                            <p className="text-[11px] text-md-on-surface-variant">
                              {item.report
                                ? `${formatBytes(item.report.result.originalBytes)} → ${formatBytes(item.report.result.outputBytes)}`
                                : beforeAudit
                                  ? beforeAudit.hasPrivacyMetadata
                                    ? t("stripDetectedPrivacyBadge").replace(
                                        "{count}",
                                        String(beforeAudit.privacyFieldCount),
                                      )
                                    : t("stripCleanSourceBadge")
                                  : formatBytes(item.file.size)}
                            </p>
                          </button>
                          <Badge
                            variant={
                              item.status === "error"
                                ? "destructive"
                                : item.status === "done"
                                  ? "default"
                                  : "secondary"
                            }
                          >
                            {t(`status_${item.status}`)}
                          </Badge>
                          {item.report?.file && (
                            <FileDownloadButton
                              file={item.report.file}
                              label=""
                              ariaLabel={`${t("downloadFile")} ${item.report.file.name}`}
                              variant="outline"
                            />
                          )}
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 shrink-0"
                            aria-label={`${t("removeItem")} ${item.file.name}`}
                            disabled={isRunning}
                            onClick={() => {
                              setStripZipFile(null)
                              updateStripItems((prev) => prev.filter((e) => e.id !== item.id))
                            }}
                          >
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )
                    })}
                  </CardContent>
                </Card>
              )}
            </div>

            {/* Right Column: Before/After Audit & Verification */}
            <div className="space-y-4">
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">
                    {t("stripAuditTitle")}
                    {selectedStripItem ? ` · ${selectedStripItem.file.name}` : ""}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  {!selectedStripItem ? (
                    <div
                      className="flex min-h-[300px] items-center justify-center rounded-xl border border-md-outline-variant p-6 text-center"
                      style={CHECKERBOARD_STYLE}
                    >
                      <p className="max-w-sm text-sm text-md-on-surface-variant">
                        {t("stripAuditEmpty")}
                      </p>
                    </div>
                  ) : (
                    <>
                      {selectedStripPreviewUrl && (
                        <div
                          className="flex max-h-56 items-center justify-center overflow-hidden rounded-xl border border-md-outline-variant p-2"
                          style={CHECKERBOARD_STYLE}
                        >
                          <img
                            src={selectedStripPreviewUrl}
                            alt={selectedStripItem.file.name}
                            className="max-h-52 w-auto max-w-full rounded object-contain"
                          />
                        </div>
                      )}

                      {selectedStripItem.report && (
                        <div className="space-y-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-4">
                          <div className="flex flex-wrap items-center gap-2">
                            {!selectedStripItem.report.afterAudit.hasPrivacyMetadata && (
                              <Badge variant="default" className="gap-1">
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                {t("stripVerifiedCleanBadge")}
                              </Badge>
                            )}
                            {selectedStripItem.report.result.imageStreamIntact && (
                              <Badge variant="secondary">
                                {t("stripZeroPixelLossBadge")}
                              </Badge>
                            )}
                            <Badge variant="outline">
                              {selectedStripItem.report.result.preservedIcc
                                ? t("stripIccPreservedBadge")
                                : selectedStripItem.report.beforeAudit.hasIccProfile
                                  ? t("stripIccStrippedBadge")
                                  : t("stripIccNoneBadge")}
                            </Badge>
                          </div>

                          <div className="grid gap-3 sm:grid-cols-2">
                            <div className="rounded-xl border border-md-outline-variant bg-md-surface p-3">
                              <p className="text-xs text-md-on-surface-variant">
                                {t("stripBeforeCol")}
                              </p>
                              <p className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                                {formatBytes(selectedStripItem.report.result.originalBytes)}
                              </p>
                              <p className="mt-0.5 text-xs text-md-on-surface-variant">
                                {t("stripDetectedPrivacyBadge").replace(
                                  "{count}",
                                  String(selectedStripItem.report.beforeAudit.privacyFieldCount),
                                )}
                              </p>
                            </div>
                            <div className="rounded-xl border border-md-outline-variant bg-md-surface p-3">
                              <p className="text-xs text-md-on-surface-variant">
                                {t("stripAfterCol")}
                              </p>
                              <p className="mt-1 font-mono text-sm font-semibold text-md-primary">
                                {formatBytes(selectedStripItem.report.result.outputBytes)}
                              </p>
                              <p className="mt-0.5 text-xs text-md-on-surface-variant">
                                {selectedStripItem.report.result.bytesRemoved > 0
                                  ? t("stripByteDiffLabel")
                                      .replace(
                                        "{removed}",
                                        formatBytes(selectedStripItem.report.result.bytesRemoved),
                                      )
                                      .replace(
                                        "{orig}",
                                        formatBytes(selectedStripItem.report.result.originalBytes),
                                      )
                                      .replace(
                                        "{out}",
                                        formatBytes(selectedStripItem.report.result.outputBytes),
                                      )
                                  : t("stripNoChangeLabel").replace(
                                      "{orig}",
                                      formatBytes(selectedStripItem.report.result.originalBytes),
                                    )}
                              </p>
                            </div>
                          </div>

                          {selectedStripItem.report.result.removedSegments.length > 0 && (
                            <div className="space-y-1">
                              <p className="text-xs font-medium text-md-on-surface-variant">
                                {t("stripRemovedSegmentsLabel")}
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {selectedStripItem.report.result.removedSegments.map((seg, i) => (
                                  <Badge key={`rm-${seg}-${i}`} variant="destructive">
                                    {seg}
                                  </Badge>
                                ))}
                              </div>
                            </div>
                          )}

                          <div className="space-y-1">
                            <p className="text-xs font-medium text-md-on-surface-variant">
                              {t("stripKeptSegmentsLabel")}
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {selectedStripItem.report.result.keptSegments.map((seg, i) => (
                                <Badge key={`kp-${seg}-${i}`} variant="outline">
                                  {seg}
                                </Badge>
                              ))}
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-2 pt-1">
                            <FileDownloadButton
                              file={selectedStripItem.report.file}
                              label={t("downloadFile")}
                            />
                            <SendToMenu
                              value={selectedStripItem.report.file}
                              source={`${t("sendStripOutputSource")} · ${selectedStripItem.file.name}`}
                              filename={selectedStripItem.report.file.name}
                            />
                          </div>
                        </div>
                      )}

                      {/* Detected Sensitive Metadata Fields Table */}
                      {(() => {
                        const audit =
                          selectedStripItem.report?.beforeAudit ??
                          selectedStripItem.inspection?.audit
                        if (!audit) return null
                        return (
                          <div className="space-y-2">
                            <div className="flex flex-wrap items-center gap-2">
                              {audit.hasGps &&
                                audit.latitude !== undefined &&
                                audit.longitude !== undefined && (
                                  <Badge variant="destructive" className="gap-1">
                                    <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                                    {t("stripGpsAlertBadge")
                                      .replace("{lat}", audit.latitude.toFixed(4))
                                      .replace("{lon}", audit.longitude.toFixed(4))}
                                  </Badge>
                                )}
                              {!audit.hasPrivacyMetadata && (
                                <Badge variant="secondary">{t("stripCleanSourceBadge")}</Badge>
                              )}
                            </div>

                            {filteredStripFields.length > 0 && (
                              <div className="max-h-72 overflow-y-auto rounded-xl border border-md-outline-variant">
                                <table className="w-full text-left text-xs">
                                  <thead className="bg-md-surface-container">
                                    <tr>
                                      <th className="p-2.5 font-medium text-md-on-surface-variant">
                                        Tag
                                      </th>
                                      <th className="p-2.5 font-medium text-md-on-surface-variant">
                                        Category
                                      </th>
                                      <th className="p-2.5 font-medium text-md-on-surface-variant">
                                        Value
                                      </th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {filteredStripFields.map((field) => (
                                      <tr
                                        key={field.key}
                                        className="border-t border-md-outline-variant"
                                      >
                                        <td className="p-2.5 font-mono font-medium text-md-on-surface">
                                          {field.key}
                                        </td>
                                        <td className="p-2.5 text-md-on-surface-variant">
                                          {t(`cat_${field.category}`)}
                                        </td>
                                        <td className="break-all p-2.5 font-mono text-md-on-surface">
                                          {field.value}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        )
                      })()}
                    </>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
