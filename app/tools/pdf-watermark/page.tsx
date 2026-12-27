"use client"

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import type { PDFDocumentLoadingTask, PDFWorker, RenderTask } from "pdfjs-dist"
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  FileCheck2,
  FileText,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  Scissors,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Stamp,
  Trash2,
} from "lucide-react"

import { BusyTabIndicator } from "@/components/tools/busy-tab-indicator"
import { FileDropZone } from "@/components/tools/file-drop-zone"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NumberInput } from "@/components/ui/number-input"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useObjectUrl } from "@/hooks/use-object-url"
import { usePasteFiles } from "@/hooks/use-paste-files"
import { useTranslations } from "@/hooks/use-translations"
import {
  applyStraddleSealToPdfFile,
  applyWatermarkToPdfFile,
  cleanPdfMetadataFile,
  createSampleContractPdfFile,
  createSampleSealPngFile,
  inspectPdfWatermarkFile,
  normalizePdfWatermarkError,
  normalizeStampImageFile,
  type ApplyStraddleSealFileResult,
  type ApplyWatermarkFileResult,
  type CleanMetadataFileResult,
  type PdfWatermarkProgress,
} from "@/lib/pdf-watermark-client"
import {
  computeWatermarkPlacementsForPage,
  formatWatermarkPageSelection,
  parseWatermarkPageSelection,
  PDF_WATERMARK_DPI_PRESETS,
  PDF_WATERMARK_LIMITS,
  PdfWatermarkError,
  planFlattenPdfBudget,
  planStraddleSealPlacements,
  WATERMARK_ANCHOR_POSITIONS,
  type FlattenImageFormat,
  type PdfMetadataFields,
  type PdfMetadataInspection,
  type PdfMetadataPolicy,
  type PdfWatermarkDocumentInspection,
  type PdfWatermarkDpiPreset,
  type PdfWatermarkErrorCode,
  type SinglePageSealMode,
  type StraddleSealEdge,
  type WatermarkAnchorPosition,
  type WatermarkLayoutMode,
} from "@/lib/pdf-watermark-tools"
import { loadPdfJs, pdfJsOptions } from "@/lib/pdfjs-runtime"
import { zhPdfWatermark } from "@/lib/translations/zh-namespaces/pdfWatermark"

type ToolTabMode = "watermark" | "straddle" | "metadata"
type ActiveTaskKind = "inspect" | "watermark" | "straddle" | "metadata" | "stamp"
type SelectionMode = "all" | "custom" | "pick"
type OutputMetadataMode = "keep" | "stripAll" | "custom"
type PreviewSourceMode = "live" | "output"

const CHECKBOX_PAGE_SIZE = 40

const TEXT_COLOR_PRESETS = ["#64748b", "#dc2626", "#1d4ed8", "#0f766e", "#1e293b"] as const

const EMPTY_METADATA_FIELDS: PdfMetadataFields = {
  title: "",
  author: "",
  subject: "",
  keywords: "",
  creator: "",
  producer: "",
  creationDate: "",
  modDate: "",
}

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

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function estimateTextWatermarkBoxPt(
  text: string,
  fontSizePt: number,
): { widthPt: number; heightPt: number } {
  const lines = (text || " ").replace(/\r\n/g, "\n").split("\n")
  let maxUnits = 1
  for (const line of lines) {
    let units = 0
    for (const ch of line) {
      units += ch.charCodeAt(0) > 0x7f ? 1.02 : 0.58
    }
    maxUnits = Math.max(maxUnits, units)
  }
  const padPt = Math.max(4, fontSizePt * 0.32)
  return {
    widthPt: Math.max(24, maxUnits * fontSizePt + padPt * 2),
    heightPt: Math.max(16, lines.length * fontSizePt * 1.28 + padPt * 2),
  }
}

function resolveErrorCopy(
  t: (key: string) => string,
  code: PdfWatermarkErrorCode,
): { title: string; description: string } {
  return {
    title: t(`errorTitle_${code}`),
    description: t(`errorDesc_${code}`),
  }
}

function FileDownloadButton({
  file,
  label,
  variant = "default",
}: {
  file: File
  label: string
  variant?: "default" | "outline"
}) {
  const url = useObjectUrl(file)
  if (!url) {
    return (
      <Button type="button" size="sm" variant={variant} disabled>
        <Download className="h-4 w-4" />
        {label}
      </Button>
    )
  }
  return (
    <Button asChild size="sm" variant={variant}>
      <a href={url} download={file.name}>
        <Download className="h-4 w-4" />
        {label}
      </a>
    </Button>
  )
}

function PdfPageCanvasBackdrop({
  file,
  pageNumber,
  renderingLabel,
}: {
  file: File | null
  pageNumber: number
  renderingLabel: string
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [rendering, setRendering] = useState(false)
  const [renderedOk, setRenderedOk] = useState(false)

  useEffect(() => {
    const target = canvasRef.current
    if (!file || !target) {
      setRendering(false)
      setRenderedOk(false)
      return
    }
    if (typeof document === "undefined") return
    let ctx: CanvasRenderingContext2D | null = null
    try {
      ctx = target.getContext("2d")
    } catch {
      ctx = null
    }
    if (!ctx) {
      setRendering(false)
      setRenderedOk(false)
      return
    }

    let cancelled = false
    let worker: PDFWorker | undefined
    let loadingTask: PDFDocumentLoadingTask | undefined
    let renderTask: RenderTask | undefined

    setRendering(true)
    setRenderedOk(false)

    void (async () => {
      const pdfjs = await loadPdfJs()
      if (cancelled) return
      const buffer = await file.arrayBuffer()
      if (cancelled) return

      worker = pdfjs.PDFWorker.create({ name: "local-pdf-watermark-preview" })
      loadingTask = pdfjs.getDocument({
        data: new Uint8Array(buffer),
        worker,
        ...pdfJsOptions(pdfjs),
      })
      const pdfDoc = await loadingTask.promise
      if (cancelled) return

      const clampedPage = Math.max(1, Math.min(pdfDoc.numPages, pageNumber))
      const page = await pdfDoc.getPage(clampedPage)
      if (cancelled) return

      const baseVp = page.getViewport({ scale: 1 })
      const previewScale = Math.min(1.5, 840 / Math.max(1, baseVp.width, baseVp.height))
      const viewport = page.getViewport({ scale: previewScale })

      target.width = Math.max(1, Math.ceil(viewport.width))
      target.height = Math.max(1, Math.ceil(viewport.height))

      renderTask = page.render({
        canvas: target,
        viewport,
        background: "#ffffff",
      })
      await renderTask.promise
      page.cleanup()
      if (!cancelled) {
        setRenderedOk(true)
      }
    })()
      .catch(() => {
        if (!cancelled) setRenderedOk(false)
      })
      .finally(() => {
        if (!cancelled) setRendering(false)
        void loadingTask?.destroy().catch(() => {})
        worker?.destroy()
      })

    return () => {
      cancelled = true
      renderTask?.cancel()
      void loadingTask?.destroy().catch(() => {})
      worker?.destroy()
    }
  }, [file, pageNumber])

  return (
    <>
      <canvas
        ref={canvasRef}
        className={renderedOk ? "block h-full w-full" : "hidden"}
      />
      {rendering && (
        <span className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1.5 rounded-full bg-md-surface/90 px-2.5 py-1 text-[11px] text-md-on-surface shadow-sm backdrop-blur">
          <Loader2 className="h-3 w-3 animate-spin text-md-primary" />
          {renderingLabel}
        </span>
      )}
    </>
  )
}

export default function PdfWatermarkPage() {
  const t = useTranslations("pdfWatermark", zhPdfWatermark)
  const runtimeParams = useToolRuntimeParams()
  const baseId = useId()
  const previewClipId = useId()

  const [activeTab, setActiveTab] = useState<ToolTabMode>("watermark")

  // Source PDF & inspection state
  const [pdfFile, setPdfFile] = useState<File | null>(null)
  const [inspection, setInspection] = useState<PdfWatermarkDocumentInspection | null>(null)

  // Shared page selection state
  const [selectionMode, setSelectionMode] = useState<SelectionMode>("all")
  const [rangeInput, setRangeInput] = useState("")
  const [pickedPages, setPickedPages] = useState<number[]>([])
  const [checkboxGroup, setCheckboxGroup] = useState(0)

  // Tab 1: Text watermark options
  const [textEnabled, setTextEnabled] = useState(true)
  const [textContent, setTextContent] = useState("内部机密 · 禁止外传")
  const [textFontSizePt, setTextFontSizePt] = useState(28)
  const [textColor, setTextColor] = useState("#64748b")
  const [textOpacityPct, setTextOpacityPct] = useState(25)
  const [textRotationDeg, setTextRotationDeg] = useState(32)
  const [textBold, setTextBold] = useState(true)
  const [textRasterDpi, setTextRasterDpi] = useState<PdfWatermarkDpiPreset>(150)
  const [textLayout, setTextLayout] = useState<WatermarkLayoutMode>("tiled")
  const [textGapXPt, setTextGapXPt] = useState(96)
  const [textGapYPt, setTextGapYPt] = useState(88)
  const [textStagger, setTextStagger] = useState(true)
  const [textAnchor, setTextAnchor] = useState<WatermarkAnchorPosition>("center")
  const [textMarginPt, setTextMarginPt] = useState(28)

  // Shared transparent PNG stamp / seal image
  const [stampImage, setStampImage] = useState<{
    file: File
    pngBytes: Uint8Array<ArrayBuffer>
    width: number
    height: number
  } | null>(null)
  const stampPreviewUrl = useObjectUrl(stampImage?.file)

  // Tab 1: Image stamp options
  const [stampEnabled, setStampEnabled] = useState(false)
  const [stampWidthPt, setStampWidthPt] = useState(110)
  const [stampOpacityPct, setStampOpacityPct] = useState(80)
  const [stampRotationDeg, setStampRotationDeg] = useState(0)
  const [stampLayout, setStampLayout] = useState<WatermarkLayoutMode>("anchor")
  const [stampGapXPt, setStampGapXPt] = useState(110)
  const [stampGapYPt, setStampGapYPt] = useState(110)
  const [stampStagger, setStampStagger] = useState(true)
  const [stampAnchor, setStampAnchor] = useState<WatermarkAnchorPosition>("bottom-right")
  const [stampMarginPt, setStampMarginPt] = useState(36)

  // Tab 2: Multi-page Straddle Seal options
  const [straddleEdge, setStraddleEdge] = useState<StraddleSealEdge>("right")
  const [straddleVerticalPct, setStraddleVerticalPct] = useState(50)
  const [straddleSizePt, setStraddleSizePt] = useState(120)
  const [straddleInsetPt, setStraddleInsetPt] = useState(0)
  const [straddleOpacityPct, setStraddleOpacityPct] = useState(85)
  const [singlePageMode, setSinglePageMode] = useState<SinglePageSealMode>("full")

  // Shared Anti-Removal Flatten Mode options
  const [flattenEnabled, setFlattenEnabled] = useState(false)
  const [flattenDpi, setFlattenDpi] = useState<PdfWatermarkDpiPreset>(150)
  const [flattenFormat, setFlattenFormat] = useState<FlattenImageFormat>("jpeg")
  const [flattenQualityPct, setFlattenQualityPct] = useState(90)
  const [flattenAllowDownscale, setFlattenAllowDownscale] = useState(false)

  // Tab 3 & shared Metadata Sanitization options
  const [outputMetadataMode, setOutputMetadataMode] = useState<OutputMetadataMode>("stripAll")
  const [metadataTabPolicyMode, setMetadataTabPolicyMode] = useState<"stripAll" | "custom">(
    "stripAll",
  )
  const [customRemoveXmp, setCustomRemoveXmp] = useState(true)
  const [customMetaFields, setCustomMetaFields] =
    useState<PdfMetadataFields>(EMPTY_METADATA_FIELDS)

  // Monotonic task version & AbortController guard
  const [runningTask, setRunningTask] = useState<ActiveTaskKind | null>(null)
  const runningTaskRef = useRef<ActiveTaskKind | null>(null)
  const taskSeqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const [progress, setProgress] = useState<PdfWatermarkProgress | null>(null)
  const [errorState, setErrorState] = useState<{
    code: PdfWatermarkErrorCode
    detail?: string
  } | null>(null)
  const [cancelledMessage, setCancelledMessage] = useState(false)

  // Output results per tab
  const [watermarkResult, setWatermarkResult] = useState<ApplyWatermarkFileResult | null>(null)
  const [straddleResult, setStraddleResult] = useState<ApplyStraddleSealFileResult | null>(null)
  const [metadataResult, setMetadataResult] = useState<CleanMetadataFileResult | null>(null)

  // Live preview state
  const [previewPage, setPreviewPage] = useState(1)
  const [previewMode, setPreviewMode] = useState<PreviewSourceMode>("live")

  const isRunning = runningTask !== null

  const setTaskState = useCallback((next: ActiveTaskKind | null) => {
    runningTaskRef.current = next
    setRunningTask(next)
  }, [])

  const supersedeActiveTask = useCallback(() => {
    const nextSeq = ++taskSeqRef.current
    abortRef.current?.abort()
    abortRef.current = null
    setTaskState(null)
    setProgress(null)
    return nextSeq
  }, [setTaskState])

  const supersedeTasksIn = useCallback(
    (affected: readonly ActiveTaskKind[]) => {
      if (runningTaskRef.current !== null && affected.includes(runningTaskRef.current)) {
        supersedeActiveTask()
      }
    },
    [supersedeActiveTask],
  )

  const handleUserCancel = useCallback(() => {
    supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(true)
  }, [supersedeActiveTask])

  useEffect(() => {
    const seqRef = taskSeqRef
    const activeAbortRef = abortRef
    return () => {
      seqRef.current += 1
      activeAbortRef.current?.abort()
      activeAbortRef.current = null
    }
  }, [])

  // Sync runtime ?feature= param from workspace search or URL
  useEffect(() => {
    const feature = runtimeParams?.feature?.trim().toLowerCase()
    if (!feature) return
    if (feature === "straddle" || feature.includes("骑缝")) {
      setActiveTab("straddle")
    } else if (feature === "metadata" || feature.includes("元数据") || feature.includes("清洗")) {
      setActiveTab("metadata")
    } else if (feature === "watermark" || feature.includes("水印")) {
      setActiveTab("watermark")
    }
  }, [runtimeParams?.feature])

  const resetAllOutputs = useCallback(() => {
    setWatermarkResult(null)
    setStraddleResult(null)
    setMetadataResult(null)
    setPreviewMode("live")
  }, [])

  const invalidateAllOutputs = useCallback(() => {
    supersedeTasksIn(["watermark", "straddle", "metadata"])
    resetAllOutputs()
    setErrorState(null)
    setCancelledMessage(false)
  }, [resetAllOutputs, supersedeTasksIn])

  const invalidateWatermarkOutputs = useCallback(() => {
    supersedeTasksIn(["watermark"])
    setWatermarkResult(null)
    setPreviewMode("live")
    setErrorState(null)
    setCancelledMessage(false)
  }, [supersedeTasksIn])

  const invalidateStraddleOutputs = useCallback(() => {
    supersedeTasksIn(["straddle"])
    setStraddleResult(null)
    setPreviewMode("live")
    setErrorState(null)
    setCancelledMessage(false)
  }, [supersedeTasksIn])

  const invalidateWatermarkAndStraddleOutputs = useCallback(() => {
    supersedeTasksIn(["watermark", "straddle"])
    setWatermarkResult(null)
    setStraddleResult(null)
    setPreviewMode("live")
    setErrorState(null)
    setCancelledMessage(false)
  }, [supersedeTasksIn])

  const invalidateMetadataOutputs = useCallback(() => {
    supersedeTasksIn(["metadata"])
    setMetadataResult(null)
    setErrorState(null)
    setCancelledMessage(false)
  }, [supersedeTasksIn])

  const loadPdfSource = useCallback(
    async (incoming: File) => {
      const seq = supersedeActiveTask()
      resetAllOutputs()
      setErrorState(null)
      setCancelledMessage(false)

      const controller = new AbortController()
      abortRef.current = controller
      setTaskState("inspect")
      setProgress({ stage: "inspecting", current: 0, total: 1 })

      try {
        const info = await inspectPdfWatermarkFile(incoming, {
          signal: controller.signal,
          onProgress: (p) => {
            if (taskSeqRef.current === seq && !controller.signal.aborted) {
              setProgress(p)
            }
          },
        })
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        setPdfFile(incoming)
        setInspection(info)
        setCheckboxGroup(0)
        setPreviewPage(1)

        const allPages = Array.from({ length: info.pageCount }, (_, idx) => idx + 1)
        if (rangeInput.trim()) {
          try {
            const parsed = parseWatermarkPageSelection(rangeInput, info.pageCount)
            setPickedPages(parsed)
            setSelectionMode("custom")
          } catch {
            setPickedPages(allPages)
            setSelectionMode("custom")
          }
        } else {
          setPickedPages(allPages)
          setSelectionMode("all")
        }
      } catch (cause) {
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        const err = normalizePdfWatermarkError(cause)
        if (err.code !== "cancelled") {
          setPdfFile(null)
          setInspection(null)
          setErrorState({ code: err.code, detail: err.detail })
        }
      } finally {
        if (taskSeqRef.current === seq) {
          abortRef.current = null
          setTaskState(null)
          setProgress(null)
        }
      }
    },
    [rangeInput, resetAllOutputs, setTaskState, supersedeActiveTask],
  )

  const handleLoadSampleContract = useCallback(async () => {
    const seq = supersedeActiveTask()
    resetAllOutputs()
    setErrorState(null)
    setCancelledMessage(false)

    const controller = new AbortController()
    abortRef.current = controller
    setTaskState("inspect")
    setProgress({ stage: "inspecting", current: 0, total: 1 })

    try {
      const sample = await createSampleContractPdfFile({ signal: controller.signal })
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setPdfFile(sample.file)
      setInspection(sample.inspection)
      setRangeInput("")
      setSelectionMode("all")
      setPickedPages(
        Array.from({ length: sample.inspection.pageCount }, (_, idx) => idx + 1),
      )
      setCheckboxGroup(0)
      setPreviewPage(1)
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizePdfWatermarkError(cause)
      if (err.code !== "cancelled") {
        setErrorState({ code: err.code, detail: err.detail })
      }
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setTaskState(null)
        setProgress(null)
      }
    }
  }, [resetAllOutputs, setTaskState, supersedeActiveTask])

  const loadStampSource = useCallback(
    async (incoming: File, autoEnableOnWatermark = true) => {
      const seq = supersedeActiveTask()
      setErrorState(null)
      setCancelledMessage(false)

      const controller = new AbortController()
      abortRef.current = controller
      setTaskState("stamp")

      try {
        const normalized = await normalizeStampImageFile(incoming, controller.signal)
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        const normalizedFile = new File(
          [normalized.pngBytes],
          incoming.name.replace(/\.[^./\\]+$/, "") + ".png",
          { type: "image/png" },
        )
        setStampImage({
          file: normalizedFile,
          pngBytes: normalized.pngBytes,
          width: normalized.width,
          height: normalized.height,
        })
        if (autoEnableOnWatermark) {
          setStampEnabled(true)
        }
        setWatermarkResult(null)
        setStraddleResult(null)
        setPreviewMode("live")
      } catch (cause) {
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        const err = normalizePdfWatermarkError(cause, "invalidStampImage")
        if (err.code !== "cancelled") {
          setErrorState({ code: err.code, detail: err.detail })
        }
      } finally {
        if (taskSeqRef.current === seq) {
          abortRef.current = null
          setTaskState(null)
        }
      }
    },
    [setTaskState, supersedeActiveTask],
  )

  const handleLoadSampleSeal = useCallback(
    async (autoEnableOnWatermark = true) => {
      const seq = supersedeActiveTask()
      setErrorState(null)
      setCancelledMessage(false)

      const controller = new AbortController()
      abortRef.current = controller
      setTaskState("stamp")

      try {
        const seal = await createSampleSealPngFile({ signal: controller.signal })
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        setStampImage(seal)
        if (autoEnableOnWatermark) {
          setStampEnabled(true)
        }
        setWatermarkResult(null)
        setStraddleResult(null)
        setPreviewMode("live")
      } catch (cause) {
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        const err = normalizePdfWatermarkError(cause, "invalidStampImage")
        if (err.code !== "cancelled") {
          setErrorState({ code: err.code, detail: err.detail })
        }
      } finally {
        if (taskSeqRef.current === seq) {
          abortRef.current = null
          setTaskState(null)
        }
      }
    },
    [setTaskState, supersedeActiveTask],
  )

  // Unwrap transfer.value from cross-tool handoffs (never serialize entire ToolTransfer envelope)
  useIncomingInput((transfer) => {
    const payload = transfer.value
    if (payload instanceof File) {
      void loadPdfSource(payload)
      return
    }
    if (payload instanceof Blob) {
      const wrapped = new File([payload], "incoming.pdf", {
        type: payload.type || "application/pdf",
      })
      void loadPdfSource(wrapped)
      return
    }
    supersedeActiveTask()
    resetAllOutputs()
    setCancelledMessage(false)
    setErrorState({ code: "notPdfFile" })
  })

  // Support global Ctrl+V paste (images load as stamp if image/*, PDFs load as document)
  usePasteFiles((files) => {
    const file = files[0]
    if (!file) return
    const lowerName = file.name.toLowerCase()
    if (
      file.type.startsWith("image/") &&
      !lowerName.endsWith(".pdf") &&
      file.type !== "application/pdf"
    ) {
      void loadStampSource(file, activeTab === "watermark")
      return
    }
    void loadPdfSource(file)
  })

  // Compute deduplicated pages (Watermark) and ordered sequence (Straddle Seal)
  const selectionResolution = useMemo(() => {
    if (!inspection) {
      return {
        dedupPages: [] as number[],
        orderedPages: [] as number[],
        rangeError: null as PdfWatermarkErrorCode | null,
      }
    }
    if (selectionMode === "all") {
      const all = Array.from({ length: inspection.pageCount }, (_, i) => i + 1)
      return { dedupPages: all, orderedPages: all, rangeError: null }
    }
    if (selectionMode === "pick") {
      const sorted = [...pickedPages].sort((a, b) => a - b)
      return { dedupPages: sorted, orderedPages: sorted, rangeError: null }
    }
    try {
      const ordered = parseWatermarkPageSelection(rangeInput, inspection.pageCount, {
        deduplicate: false,
        allowEmpty: true,
      })
      const dedup = parseWatermarkPageSelection(rangeInput, inspection.pageCount, {
        deduplicate: true,
        allowEmpty: true,
      })
      return { dedupPages: dedup, orderedPages: ordered, rangeError: null }
    } catch (cause) {
      const code = cause instanceof PdfWatermarkError ? cause.code : "invalidPageRange"
      return { dedupPages: [], orderedPages: [], rangeError: code }
    }
  }, [inspection, pickedPages, rangeInput, selectionMode])

  const selectedPages = selectionResolution.dedupPages
  const straddleTargetPages = selectionResolution.orderedPages
  const selectedPageSet = useMemo(() => new Set(selectedPages), [selectedPages])

  const applyQuickPages = useCallback(
    (nextPages: number[], nextMode: SelectionMode = "pick") => {
      if (!inspection) return
      const sorted = [...new Set(nextPages)]
        .filter((p) => p >= 1 && p <= inspection.pageCount)
        .sort((a, b) => a - b)
      setPickedPages(sorted)
      setRangeInput(formatWatermarkPageSelection(sorted, inspection.pageCount))
      setSelectionMode(sorted.length === inspection.pageCount ? "all" : nextMode)
      invalidateWatermarkAndStraddleOutputs()
    },
    [inspection, invalidateWatermarkAndStraddleOutputs],
  )

  const toggleSinglePage = useCallback(
    (pageNumber: number) => {
      if (!inspection) return
      const current = new Set(selectedPages)
      if (current.has(pageNumber)) current.delete(pageNumber)
      else current.add(pageNumber)
      applyQuickPages([...current], "pick")
    },
    [applyQuickPages, inspection, selectedPages],
  )

  // Live flatten safety budget preflight
  const liveFlattenPlan = useMemo(() => {
    if (!inspection || !flattenEnabled) return null
    try {
      return planFlattenPdfBudget(
        inspection.pages,
        {
          dpi: flattenDpi,
          format: flattenFormat,
          quality: flattenQualityPct / 100,
          allowDownscale: flattenAllowDownscale,
        },
        false,
      )
    } catch {
      return null
    }
  }, [flattenAllowDownscale, flattenDpi, flattenEnabled, flattenFormat, flattenQualityPct, inspection])

  const buildOutputMetadataPolicy = useCallback(
    (modeOverride?: OutputMetadataMode): PdfMetadataPolicy => {
      const mode = modeOverride ?? outputMetadataMode
      if (mode === "keep") return { mode: "keep" }
      if (mode === "stripAll") return { mode: "stripAll" }
      return {
        mode: "custom",
        fields: customMetaFields,
        removeXmp: customRemoveXmp,
      }
    },
    [customMetaFields, customRemoveXmp, outputMetadataMode],
  )

  const handleRunWatermark = async () => {
    if (!pdfFile || !inspection || !selectedPages.length) return
    if (!textEnabled && !stampEnabled) {
      setErrorState({ code: "invalidOptions" })
      return
    }
    if (textEnabled && !textContent.trim()) {
      setErrorState({ code: "emptyWatermarkText" })
      return
    }
    if (stampEnabled && !stampImage) {
      setErrorState({ code: "missingStampImage" })
      return
    }

    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)
    const controller = new AbortController()
    abortRef.current = controller
    setTaskState("watermark")
    setProgress({
      stage: textEnabled ? "rasterizing" : "watermarking",
      current: 0,
      total: selectedPages.length,
    })

    try {
      const result = await applyWatermarkToPdfFile(
        pdfFile,
        {
          selectedPages,
          rasterDpi: textRasterDpi,
          textWatermark: textEnabled
            ? {
                enabled: true,
                text: textContent,
                fontSizePt: textFontSizePt,
                color: textColor,
                opacity: textOpacityPct / 100,
                rotationDeg: textRotationDeg,
                bold: textBold,
                layout: textLayout,
                gapXPt: textGapXPt,
                gapYPt: textGapYPt,
                stagger: textStagger,
                anchor: textAnchor,
                marginPt: textMarginPt,
              }
            : undefined,
          imageStamp:
            stampEnabled && stampImage
              ? {
                  enabled: true,
                  pngBytes: stampImage.pngBytes,
                  widthPt: stampWidthPt,
                  opacity: stampOpacityPct / 100,
                  rotationDeg: stampRotationDeg,
                  layout: stampLayout,
                  gapXPt: stampGapXPt,
                  gapYPt: stampGapYPt,
                  stagger: stampStagger,
                  anchor: stampAnchor,
                  marginPt: stampMarginPt,
                }
              : undefined,
          metadataPolicy: buildOutputMetadataPolicy(),
          flatten: {
            enabled: flattenEnabled,
            dpi: flattenDpi,
            format: flattenFormat,
            quality: flattenQualityPct / 100,
            allowDownscale: flattenAllowDownscale,
            inspection,
          },
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            if (taskSeqRef.current === seq && !controller.signal.aborted) {
              setProgress(p)
            }
          },
        },
      )
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setWatermarkResult(result)
      setPreviewMode("output")
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizePdfWatermarkError(cause)
      if (err.code !== "cancelled") {
        setErrorState({ code: err.code, detail: err.detail })
      }
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setTaskState(null)
        setProgress(null)
      }
    }
  }

  const handleRunStraddle = async () => {
    if (!pdfFile || !inspection || !straddleTargetPages.length) return
    if (!stampImage) {
      setErrorState({ code: "missingStampImage" })
      return
    }

    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)
    const controller = new AbortController()
    abortRef.current = controller
    setTaskState("straddle")
    setProgress({
      stage: "sealing",
      current: 0,
      total: straddleTargetPages.length,
    })

    try {
      const result = await applyStraddleSealToPdfFile(
        pdfFile,
        {
          sealPngBytes: stampImage.pngBytes,
          targetPages: straddleTargetPages,
          edge: straddleEdge,
          verticalPositionRatio: straddleVerticalPct / 100,
          sealSizePt: straddleSizePt,
          opacity: straddleOpacityPct / 100,
          edgeInsetPt: straddleInsetPt,
          singlePageMode,
          metadataPolicy: buildOutputMetadataPolicy(),
          flatten: {
            enabled: flattenEnabled,
            dpi: flattenDpi,
            format: flattenFormat,
            quality: flattenQualityPct / 100,
            allowDownscale: flattenAllowDownscale,
            inspection,
          },
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            if (taskSeqRef.current === seq && !controller.signal.aborted) {
              setProgress(p)
            }
          },
        },
      )
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setStraddleResult(result)
      setPreviewMode("output")
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizePdfWatermarkError(cause)
      if (err.code !== "cancelled") {
        setErrorState({ code: err.code, detail: err.detail })
      }
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setTaskState(null)
        setProgress(null)
      }
    }
  }

  const handleRunCleanMetadata = async () => {
    if (!pdfFile || !inspection) return
    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)
    const controller = new AbortController()
    abortRef.current = controller
    setTaskState("metadata")
    setProgress({ stage: "cleaning", current: 0, total: 1 })

    try {
      const policy: PdfMetadataPolicy =
        metadataTabPolicyMode === "stripAll"
          ? { mode: "stripAll" }
          : { mode: "custom", fields: customMetaFields, removeXmp: customRemoveXmp }

      const result = await cleanPdfMetadataFile(pdfFile, policy, {
        signal: controller.signal,
        onProgress: (p) => {
          if (taskSeqRef.current === seq && !controller.signal.aborted) {
            setProgress(p)
          }
        },
      })
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setMetadataResult(result)
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizePdfWatermarkError(cause)
      if (err.code !== "cancelled") {
        setErrorState({ code: err.code, detail: err.detail })
      }
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setTaskState(null)
        setProgress(null)
      }
    }
  }

  const handleClearPdf = () => {
    supersedeActiveTask()
    resetAllOutputs()
    setPdfFile(null)
    setInspection(null)
    setPickedPages([])
    setRangeInput("")
    setSelectionMode("all")
    setPreviewPage(1)
    setErrorState(null)
    setCancelledMessage(false)
  }

  const renderProgressText = () => {
    if (!progress) return t("inspectingPdf")
    if (progress.stage === "inspecting") return t("inspectingPdf")
    if (progress.stage === "rasterizing") return t("progressRasterizing")
    if (progress.stage === "watermarking") {
      return t("progressWatermarking")
        .replace("{current}", String(progress.current))
        .replace("{total}", String(progress.total))
    }
    if (progress.stage === "sealing") {
      return t("progressSealing")
        .replace("{current}", String(progress.current))
        .replace("{total}", String(progress.total))
    }
    if (progress.stage === "rendering") {
      return t("progressRendering")
        .replace("{page}", String(progress.pageNumber ?? progress.current))
        .replace("{current}", String(progress.current))
        .replace("{total}", String(progress.total))
    }
    if (progress.stage === "assembling") {
      return t("progressAssembling")
        .replace("{current}", String(progress.current))
        .replace("{total}", String(progress.total))
    }
    return t("progressCleaning")
  }

  const currentTabOutputFile =
    activeTab === "watermark"
      ? watermarkResult?.file ?? null
      : activeTab === "straddle"
        ? straddleResult?.file ?? null
        : metadataResult?.file ?? null

  const effectivePreviewMode: PreviewSourceMode =
    previewMode === "output" && currentTabOutputFile ? "output" : "live"
  const activePreviewFile =
    effectivePreviewMode === "output" && currentTabOutputFile ? currentTabOutputFile : pdfFile

  const previewPageGeo = useMemo(() => {
    if (!inspection || !inspection.pages.length) return null
    const clamped = Math.max(1, Math.min(inspection.pageCount, previewPage))
    return inspection.pages[clamped - 1] ?? inspection.pages[0]
  }, [inspection, previewPage])

  const liveTextPlacements = useMemo(() => {
    if (
      !previewPageGeo ||
      activeTab !== "watermark" ||
      !textEnabled ||
      !textContent.trim() ||
      !selectedPageSet.has(previewPageGeo.pageNumber)
    ) {
      return []
    }
    try {
      const box = estimateTextWatermarkBoxPt(textContent, textFontSizePt)
      return computeWatermarkPlacementsForPage(
        previewPageGeo.widthPt,
        previewPageGeo.heightPt,
        box.widthPt,
        box.heightPt,
        {
          layout: textLayout,
          rotationDeg: textRotationDeg,
          gapXPt: textGapXPt,
          gapYPt: textGapYPt,
          stagger: textStagger,
          anchor: textAnchor,
          marginPt: textMarginPt,
        },
      )
    } catch {
      return []
    }
  }, [
    activeTab,
    previewPageGeo,
    selectedPageSet,
    textAnchor,
    textContent,
    textEnabled,
    textFontSizePt,
    textGapXPt,
    textGapYPt,
    textLayout,
    textMarginPt,
    textRotationDeg,
    textStagger,
  ])

  const liveStampPlacements = useMemo(() => {
    if (
      !previewPageGeo ||
      activeTab !== "watermark" ||
      !stampEnabled ||
      !stampImage ||
      !selectedPageSet.has(previewPageGeo.pageNumber)
    ) {
      return []
    }
    try {
      const heightPt = (stampWidthPt * stampImage.height) / stampImage.width
      return computeWatermarkPlacementsForPage(
        previewPageGeo.widthPt,
        previewPageGeo.heightPt,
        stampWidthPt,
        heightPt,
        {
          layout: stampLayout,
          rotationDeg: stampRotationDeg,
          gapXPt: stampGapXPt,
          gapYPt: stampGapYPt,
          stagger: stampStagger,
          anchor: stampAnchor,
          marginPt: stampMarginPt,
        },
      )
    } catch {
      return []
    }
  }, [
    activeTab,
    previewPageGeo,
    selectedPageSet,
    stampAnchor,
    stampEnabled,
    stampGapXPt,
    stampGapYPt,
    stampImage,
    stampLayout,
    stampMarginPt,
    stampRotationDeg,
    stampStagger,
    stampWidthPt,
  ])

  const liveStraddlePlacementsForPage = useMemo(() => {
    if (
      !inspection ||
      !previewPageGeo ||
      activeTab !== "straddle" ||
      !stampImage ||
      straddleTargetPages.length === 0
    ) {
      return []
    }
    try {
      const all = planStraddleSealPlacements(
        inspection.pages,
        straddleTargetPages,
        stampImage.width,
        stampImage.height,
        {
          edge: straddleEdge,
          verticalPositionRatio: straddleVerticalPct / 100,
          sealSizePt: straddleSizePt,
          edgeInsetPt: straddleInsetPt,
          singlePageMode,
        },
      )
      return all.filter((p) => p.pageNumber === previewPageGeo.pageNumber)
    } catch {
      return []
    }
  }, [
    activeTab,
    inspection,
    previewPageGeo,
    singlePageMode,
    stampImage,
    straddleEdge,
    straddleInsetPt,
    straddleSizePt,
    straddleTargetPages,
    straddleVerticalPct,
  ])

  const activeErrorCopy = errorState ? resolveErrorCopy(t, errorState.code) : null
  const rangeValidationCopy = selectionResolution.rangeError
    ? resolveErrorCopy(t, selectionResolution.rangeError)
    : null
  const totalCheckboxGroups = inspection
    ? Math.max(1, Math.ceil(inspection.pageCount / CHECKBOX_PAGE_SIZE))
    : 1

  const canRunWatermark = Boolean(
    pdfFile &&
      inspection &&
      selectedPages.length > 0 &&
      (textEnabled || stampEnabled) &&
      (!textEnabled || textContent.trim().length > 0) &&
      (!stampEnabled || stampImage !== null) &&
      !isRunning,
  )
  const canRunStraddle = Boolean(
    pdfFile && inspection && straddleTargetPages.length > 0 && stampImage !== null && !isRunning,
  )
  const canRunMetadata = Boolean(pdfFile && inspection && !isRunning)

  const renderFlattenGuardCard = () => (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldAlert className="h-4 w-4 text-md-primary" aria-hidden="true" />
          {t("flattenTitle")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-start justify-between gap-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3.5">
          <div className="space-y-1">
            <Label htmlFor={`${baseId}-flatten-switch`} className="cursor-pointer text-sm">
              {t("flattenEnableLabel")}
            </Label>
            <p className="text-xs leading-relaxed text-md-on-surface-variant">
              {t("flattenEnableHint")}
            </p>
          </div>
          <Switch
            id={`${baseId}-flatten-switch`}
            checked={flattenEnabled}
            onCheckedChange={(checked) => {
              setFlattenEnabled(checked)
              invalidateWatermarkAndStraddleOutputs()
            }}
          />
        </div>

        {flattenEnabled && (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>{t("flattenDpiLabel")}</Label>
                <div>
                  <SegmentedControl
                    aria-label={t("flattenDpiLabel")}
                    value={String(flattenDpi)}
                    onValueChange={(val) => {
                      setFlattenDpi(Number(val) as PdfWatermarkDpiPreset)
                      invalidateWatermarkAndStraddleOutputs()
                    }}
                  >
                    {PDF_WATERMARK_DPI_PRESETS.map((preset) => (
                      <SegmentedControlItem key={preset} value={String(preset)}>
                        {preset === 72 ? t("dpi72") : preset === 150 ? t("dpi150") : t("dpi300")}
                      </SegmentedControlItem>
                    ))}
                  </SegmentedControl>
                </div>
              </div>

              <div className="space-y-2">
                <Label>{t("flattenFormatLabel")}</Label>
                <div>
                  <SegmentedControl
                    aria-label={t("flattenFormatLabel")}
                    value={flattenFormat}
                    onValueChange={(val) => {
                      setFlattenFormat(val as FlattenImageFormat)
                      invalidateWatermarkAndStraddleOutputs()
                    }}
                  >
                    <SegmentedControlItem value="jpeg">{t("flattenFormatJpeg")}</SegmentedControlItem>
                    <SegmentedControlItem value="png">{t("flattenFormatPng")}</SegmentedControlItem>
                  </SegmentedControl>
                </div>
              </div>
            </div>

            {flattenFormat === "jpeg" && (
              <div className="max-w-md space-y-2">
                <Label>
                  {t("flattenQualityLabel").replace("{quality}", String(flattenQualityPct))}
                </Label>
                <Slider
                  aria-label={t("flattenQualityLabel").replace("{quality}", String(flattenQualityPct))}
                  min={40}
                  max={100}
                  step={2}
                  value={[flattenQualityPct]}
                  onValueChange={([val]) => {
                    setFlattenQualityPct(val ?? 90)
                    invalidateWatermarkAndStraddleOutputs()
                  }}
                />
              </div>
            )}

            {liveFlattenPlan && (
              <div className="space-y-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-md-on-surface">
                    {t("flattenBudgetTitle")}
                  </span>
                  {!liveFlattenPlan.exceedsBudget ||
                  (!liveFlattenPlan.exceedsPageCount && flattenAllowDownscale) ? (
                    <Badge variant="secondary" className="gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5 text-md-primary" />
                      {t("flattenBudgetOk")}
                    </Badge>
                  ) : (
                    <Badge variant="destructive" className="gap-1">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      {t("flattenBudgetExceeded")}
                    </Badge>
                  )}
                </div>

                <p className="font-mono text-xs text-md-on-surface-variant">
                  {t("flattenBudgetMetrics")
                    .replace("{mp}", (liveFlattenPlan.totalPixels / 1_000_000).toFixed(2))
                    .replace(
                      "{maxMp}",
                      String(Math.round(liveFlattenPlan.maxTotalPixels / 1_000_000)),
                    )
                    .replace("{dpi}", String(liveFlattenPlan.effectiveDpi))
                    .replace("{pages}", String(liveFlattenPlan.pages.length))
                    .replace("{maxPages}", String(liveFlattenPlan.maxFlattenPages))}
                </p>

                {liveFlattenPlan.exceedsPageCount && (
                  <div
                    role="alert"
                    className="rounded-xl bg-md-error-container p-3 text-xs text-md-on-error-container"
                  >
                    {t("flattenBudgetPageLimitDesc")
                      .replace("{pages}", String(liveFlattenPlan.pages.length))
                      .replace("{maxPages}", String(liveFlattenPlan.maxFlattenPages))}
                  </div>
                )}

                {!liveFlattenPlan.exceedsPageCount &&
                  (liveFlattenPlan.exceedsSinglePage || liveFlattenPlan.exceedsTotalPixels) &&
                  !flattenAllowDownscale && (
                    <div
                      role="alert"
                      className="space-y-2 rounded-xl bg-md-error-container p-3 text-xs text-md-on-error-container"
                    >
                      <p>
                        {liveFlattenPlan.exceedsSinglePage
                          ? t("flattenBudgetSingleDesc")
                          : t("flattenBudgetTotalDesc")
                              .replace(
                                "{mp}",
                                (liveFlattenPlan.naturalTotalPixels / 1_000_000).toFixed(1),
                              )
                              .replace("{recDpi}", String(liveFlattenPlan.recommendedDpi))}
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setFlattenAllowDownscale(true)
                          invalidateWatermarkAndStraddleOutputs()
                        }}
                      >
                        {t("flattenDownscaleCta").replace(
                          "{dpi}",
                          String(liveFlattenPlan.recommendedDpi),
                        )}
                      </Button>
                    </div>
                  )}

                <div className="flex items-start justify-between gap-3 pt-1">
                  <div className="space-y-0.5">
                    <Label
                      htmlFor={`${baseId}-flatten-downscale`}
                      className="cursor-pointer text-xs"
                    >
                      {t("flattenAllowDownscaleLabel")}
                    </Label>
                    <p className="text-[11px] text-md-on-surface-variant">
                      {t("flattenAllowDownscaleHint")}
                    </p>
                  </div>
                  <Switch
                    id={`${baseId}-flatten-downscale`}
                    checked={flattenAllowDownscale}
                    onCheckedChange={(checked) => {
                      setFlattenAllowDownscale(checked)
                      invalidateWatermarkAndStraddleOutputs()
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )

  const renderCustomMetadataEditor = (scope: "wm" | "straddle" | "meta", enablePrimaryInput: boolean) => (
    <div className="space-y-4">
      <p className="text-xs text-md-on-surface-variant">{t("policyCustomDesc")}</p>

      <div className="flex flex-wrap gap-2">
        {inspection && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setCustomMetaFields({ ...inspection.metadata.fields })
              invalidateAllOutputs()
            }}
          >
            {t("fillFromCurrent")}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            setCustomMetaFields(EMPTY_METADATA_FIELDS)
            invalidateAllOutputs()
          }}
        >
          {t("clearCustomFields")}
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {(
          [
            "title",
            "author",
            "subject",
            "keywords",
            "creator",
            "producer",
            "creationDate",
            "modDate",
          ] as const
        ).map((field) => {
          const isDate = field === "creationDate" || field === "modDate"
          return (
            <div key={field} className="space-y-1.5">
              <Label htmlFor={`${baseId}-${scope}-meta-${field}`}>
                {t(`metaField_${field}`)}
              </Label>
              <Input
                id={`${baseId}-${scope}-meta-${field}`}
                data-primary-input={enablePrimaryInput && field === "title" ? "" : undefined}
                value={customMetaFields[field]}
                placeholder={isDate ? t("metaDatePlaceholder") : ""}
                className="font-mono text-xs"
                onChange={(e) => {
                  const val = e.target.value
                  setCustomMetaFields((prev) => ({ ...prev, [field]: val }))
                  invalidateAllOutputs()
                }}
              />
            </div>
          )
        })}
      </div>

      <div className="flex items-center justify-between gap-3 rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
        <Label
          htmlFor={`${baseId}-${scope}-removexmp`}
          className="cursor-pointer text-xs"
        >
          {t("removeXmpOnCustomLabel")}
        </Label>
        <Switch
          id={`${baseId}-${scope}-removexmp`}
          checked={customRemoveXmp}
          onCheckedChange={(checked) => {
            setCustomRemoveXmp(checked)
            invalidateAllOutputs()
          }}
        />
      </div>
    </div>
  )

  const renderMetadataPolicySelector = (scope: "wm" | "straddle") => (
    <div className="space-y-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3.5">
      <Label>{t("outputMetadataLabel")}</Label>
      <div>
        <SegmentedControl
          aria-label={t("outputMetadataLabel")}
          value={outputMetadataMode}
          onValueChange={(val) => {
            setOutputMetadataMode(val as OutputMetadataMode)
            invalidateWatermarkAndStraddleOutputs()
          }}
        >
          <SegmentedControlItem value="stripAll">{t("metaPolicyStripAll")}</SegmentedControlItem>
          <SegmentedControlItem value="keep">{t("metaPolicyKeep")}</SegmentedControlItem>
          <SegmentedControlItem value="custom">{t("metaPolicyCustom")}</SegmentedControlItem>
        </SegmentedControl>
      </div>
      {outputMetadataMode === "custom" && (
        <div className="border-t border-md-outline-variant pt-3">
          {renderCustomMetadataEditor(scope, false)}
        </div>
      )}
    </div>
  )

  const renderMetadataSnapshotBlock = (meta: PdfMetadataInspection) => {
    const fieldRows = [
      { key: "title", label: t("metaField_title"), val: meta.fields.title },
      { key: "author", label: t("metaField_author"), val: meta.fields.author },
      { key: "subject", label: t("metaField_subject"), val: meta.fields.subject },
      { key: "keywords", label: t("metaField_keywords"), val: meta.fields.keywords },
      { key: "creator", label: t("metaField_creator"), val: meta.fields.creator },
      { key: "producer", label: t("metaField_producer"), val: meta.fields.producer },
      { key: "creationDate", label: t("metaField_creationDate"), val: meta.fields.creationDate },
      { key: "modDate", label: t("metaField_modDate"), val: meta.fields.modDate },
    ]
    return (
      <div className="space-y-2.5 text-xs">
        <div className="flex flex-wrap gap-1.5">
          <Badge variant={meta.hasAnyMetadata ? "secondary" : "outline"}>
            {meta.hasAnyMetadata
              ? t("metadataCountBadge").replace(
                  "{count}",
                  String(
                    meta.populatedInfoCount +
                      (meta.hasCatalogXmp ? 1 : 0) +
                      meta.pageLevelXmpCount,
                  ),
                )
              : t("metadataCleanBadge")}
          </Badge>
          <Badge variant="outline">
            {meta.hasCatalogXmp
              ? t("xmpPresent").replace("{bytes}", String(meta.catalogXmpDecodedBytes))
              : t("xmpAbsent")}
          </Badge>
        </div>

        <div className="divide-y divide-md-outline-variant/60 rounded-xl border border-md-outline-variant bg-md-surface-container-low">
          {fieldRows.map((row) => (
            <div key={row.key} className="grid grid-cols-[120px_minmax(0,1fr)] gap-2 px-3 py-1.5">
              <span className="font-medium text-md-on-surface-variant">{row.label}</span>
              <span className="truncate font-mono text-md-on-surface" title={row.val || "—"}>
                {row.val || "—"}
              </span>
            </div>
          ))}
        </div>

        {meta.customInfoKeys.length > 0 && (
          <div className="space-y-1">
            <span className="font-medium text-md-on-surface-variant">{t("customKeysLabel")}：</span>
            <div className="flex flex-wrap gap-1">
              {meta.customInfoKeys.map((k) => (
                <Badge key={k} variant="outline" className="font-mono text-[11px]">
                  /{k}
                </Badge>
              ))}
            </div>
          </div>
        )}

        {meta.hasCatalogXmp && meta.catalogXmpPreview && (
          <div className="space-y-1">
            <span className="font-medium text-md-on-surface-variant">{t("xmpPreviewLabel")}</span>
            <pre className="max-h-32 overflow-auto rounded-xl border border-md-outline-variant bg-md-surface-container-high p-2.5 font-mono text-[11px] leading-relaxed text-md-on-surface">
              {meta.catalogXmpPreview}
            </pre>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-1 pb-10 sm:px-3">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <Stamp className="mt-0.5 h-7 w-7 shrink-0 text-md-primary" aria-hidden="true" />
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

      {/* PDF Dropzone & Inspection Summary */}
      <Card>
        <CardContent className="space-y-3 p-4 sm:p-5">
          <FileDropZone
            accept=".pdf,application/pdf"
            maxBytes={PDF_WATERMARK_LIMITS.inputBytes}
            title={t("dropTitle")}
            hint={t("dropHint")}
            onFiles={(files) => {
              if (files[0]) void loadPdfSource(files[0])
            }}
          >
            {pdfFile && inspection
              ? (browse) => (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-4">
                    <div className="flex min-w-0 items-center gap-3">
                      <FileText className="h-8 w-8 shrink-0 text-md-primary" aria-hidden="true" />
                      <div className="min-w-0 space-y-1">
                        <p className="truncate font-mono text-sm font-semibold text-md-on-surface">
                          {pdfFile.name}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-md-on-surface-variant">
                          <span>
                            {t("docSummary")
                              .replace("{pages}", String(inspection.pageCount))
                              .replace("{size}", formatByteSize(inspection.byteLength))}
                          </span>
                          <Badge variant={inspection.metadata.hasAnyMetadata ? "secondary" : "outline"}>
                            {inspection.metadata.hasAnyMetadata
                              ? t("metadataCountBadge").replace(
                                  "{count}",
                                  String(
                                    inspection.metadata.populatedInfoCount +
                                      (inspection.metadata.hasCatalogXmp ? 1 : 0) +
                                      inspection.metadata.pageLevelXmpCount,
                                  ),
                                )
                              : t("metadataCleanBadge")}
                          </Badge>
                          {inspection.signed && (
                            <Badge variant="destructive">{t("signedBadge")}</Badge>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={browse}>
                        <RefreshCw className="h-4 w-4" />
                        {t("replacePdf")}
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={handleClearPdf}>
                        <Trash2 className="h-4 w-4" />
                        {t("clearPdf")}
                      </Button>
                    </div>
                  </div>
                )
              : undefined}
          </FileDropZone>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs leading-relaxed text-md-on-surface-variant">
              {t("limitsHint")}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleLoadSampleContract()}
            >
              <Sparkles className="h-4 w-4" />
              {t("loadSampleContract")}
            </Button>
          </div>

          {inspection?.signed && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-2xl bg-md-tertiary-container p-3.5 text-xs text-md-on-tertiary-container"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="space-y-0.5">
                <p className="font-semibold">{t("signedWarningTitle")}</p>
                <p className="leading-relaxed">{t("signedWarningDesc")}</p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Progress & Cancellation */}
      {isRunning && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-4"
        >
          <div className="flex items-center gap-2.5 text-sm text-md-on-surface">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-md-primary" aria-hidden="true" />
            <span>{renderProgressText()}</span>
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

      {/* Structured Error Alert */}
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

      {/* Shared Page Range Selection Card */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">{t("pageSelectionTitle")}</CardTitle>
            {inspection && (
              <Badge variant="outline">
                {t("selectedPagesBadge")
                  .replace("{selected}", String(selectedPages.length))
                  .replace("{total}", String(inspection.pageCount))}
              </Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-[auto_minmax(0,1fr)] lg:items-end">
            <div className="space-y-2">
              <Label>{t("selectionModeLabel")}</Label>
              <div>
                <SegmentedControl
                  aria-label={t("selectionModeLabel")}
                  value={selectionMode}
                  onValueChange={(val) => {
                    const mode = val as SelectionMode
                    if (mode === selectionMode) return
                    setSelectionMode(mode)
                    if (mode === "all" && inspection) {
                      setPickedPages(
                        Array.from({ length: inspection.pageCount }, (_, i) => i + 1),
                      )
                      setRangeInput("")
                    } else if (mode === "pick" && inspection && selectedPages.length > 0) {
                      setPickedPages(selectedPages)
                    }
                    invalidateWatermarkAndStraddleOutputs()
                  }}
                >
                  <SegmentedControlItem value="all">{t("modeAll")}</SegmentedControlItem>
                  <SegmentedControlItem value="custom">{t("modeCustom")}</SegmentedControlItem>
                  <SegmentedControlItem value="pick">{t("modePick")}</SegmentedControlItem>
                </SegmentedControl>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor={`${baseId}-range`}>{t("rangeInputLabel")}</Label>
              <Input
                id={`${baseId}-range`}
                data-primary-input={
                  !(activeTab === "watermark" && textEnabled) &&
                  !(activeTab === "metadata" && metadataTabPolicyMode === "custom")
                    ? ""
                    : undefined
                }
                value={rangeInput}
                placeholder={t("rangeInputPlaceholder")}
                className="font-mono text-sm"
                onChange={(event) => {
                  const nextText = event.target.value
                  setRangeInput(nextText)
                  if (!nextText.trim()) {
                    setSelectionMode("all")
                    if (inspection) {
                      setPickedPages(
                        Array.from({ length: inspection.pageCount }, (_, i) => i + 1),
                      )
                    }
                  } else {
                    setSelectionMode("custom")
                    if (inspection) {
                      try {
                        setPickedPages(
                          parseWatermarkPageSelection(nextText, inspection.pageCount),
                        )
                      } catch {
                        // Validation alert surfaces invalid syntax cleanly
                      }
                    }
                  }
                  invalidateWatermarkAndStraddleOutputs()
                }}
              />
            </div>
          </div>

          <p className="text-xs text-md-on-surface-variant">{t("rangeInputHint")}</p>

          {rangeValidationCopy && (
            <div
              role="alert"
              className="rounded-xl bg-md-error-container px-3.5 py-2.5 text-xs text-md-on-error-container"
            >
              <span className="font-semibold">{rangeValidationCopy.title}：</span>
              {rangeValidationCopy.description}
            </div>
          )}

          {inspection && (
            <div className="space-y-3 border-t border-md-outline-variant pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-md-on-surface-variant">
                  {t("pageCheckboxesTitle")}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      applyQuickPages(
                        Array.from({ length: inspection.pageCount }, (_, i) => i + 1),
                        "all",
                      )
                    }
                  >
                    {t("selectAll")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      applyQuickPages(
                        inspection.pages
                          .map((p) => p.pageNumber)
                          .filter((p) => !selectedPageSet.has(p)),
                        "pick",
                      )
                    }
                  >
                    {t("selectInvert")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      applyQuickPages(
                        inspection.pages
                          .map((p) => p.pageNumber)
                          .filter((p) => p % 2 === 1),
                        "pick",
                      )
                    }
                  >
                    {t("selectOdd")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      applyQuickPages(
                        inspection.pages
                          .map((p) => p.pageNumber)
                          .filter((p) => p % 2 === 0),
                        "pick",
                      )
                    }
                  >
                    {t("selectEven")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => applyQuickPages([], "pick")}
                  >
                    {t("clearSelection")}
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8">
                {inspection.pages
                  .slice(
                    checkboxGroup * CHECKBOX_PAGE_SIZE,
                    (checkboxGroup + 1) * CHECKBOX_PAGE_SIZE,
                  )
                  .map((geo) => {
                    const checked = selectedPageSet.has(geo.pageNumber)
                    const dims = `${Math.round(geo.widthPt)}×${Math.round(geo.heightPt)}`
                    return (
                      <label
                        key={geo.pageNumber}
                        className={
                          "flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-2 text-xs transition-colors " +
                          (checked
                            ? "border-[var(--md-sys-color-primary)] bg-md-primary-container/35 text-md-on-surface"
                            : "border-md-outline-variant bg-md-surface-container-low text-md-on-surface-variant")
                        }
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          aria-label={t("pageCheckboxAria").replace(
                            "{page}",
                            String(geo.pageNumber),
                          )}
                          onChange={() => toggleSinglePage(geo.pageNumber)}
                          className="h-4 w-4 shrink-0 accent-[var(--md-sys-color-primary)]"
                        />
                        <span className="truncate font-mono text-[11px]">
                          {t("pageCardMeta")
                            .replace("{page}", String(geo.pageNumber))
                            .replace("{dims}", dims)}
                        </span>
                      </label>
                    )
                  })}
              </div>

              {totalCheckboxGroups > 1 && (
                <div className="flex items-center justify-end gap-2 text-xs text-md-on-surface-variant">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t("prevPageGroup")}
                    disabled={checkboxGroup === 0}
                    onClick={() => setCheckboxGroup((g) => Math.max(0, g - 1))}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span>
                    {checkboxGroup + 1} / {totalCheckboxGroups}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t("nextPageGroup")}
                    disabled={checkboxGroup + 1 >= totalCheckboxGroups}
                    onClick={() =>
                      setCheckboxGroup((g) => Math.min(totalCheckboxGroups - 1, g + 1))
                    }
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              )}

              {selectedPages.length === 0 && !rangeValidationCopy && (
                <p className="text-xs text-md-on-surface-variant">{t("noPageSelectedHint")}</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Main Two-Column Workbench: Controls (Left) + Live Preview (Right) */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.22fr)_minmax(340px,0.78fr)] lg:items-start">
        <Tabs
          value={activeTab}
          onValueChange={(v) => {
            setActiveTab(v as ToolTabMode)
            setPreviewMode("live")
          }}
        >
          <TabsList className="mb-4 flex h-auto flex-wrap">
            <TabsTrigger value="watermark" className="gap-1.5">
              <Layers className="h-4 w-4" />
              {t("tabWatermark")}
              <BusyTabIndicator busy={runningTask === "watermark"} />
            </TabsTrigger>
            <TabsTrigger value="straddle" className="gap-1.5">
              <Scissors className="h-4 w-4" />
              {t("tabStraddle")}
              <BusyTabIndicator busy={runningTask === "straddle"} />
            </TabsTrigger>
            <TabsTrigger value="metadata" className="gap-1.5">
              <Eraser className="h-4 w-4" />
              {t("tabMetadata")}
              <BusyTabIndicator busy={runningTask === "metadata"} />
            </TabsTrigger>
          </TabsList>

          {/* ==============================================================
              TAB 1: Text Watermark & Transparent PNG Stamp
             ============================================================== */}
          <TabsContent value="watermark" className="space-y-4">
            {/* Text Watermark Card */}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-3">
                  <CardTitle className="text-base">{t("textWatermarkTitle")}</CardTitle>
                  <div className="flex items-center gap-2">
                    <Label htmlFor={`${baseId}-text-enable`} className="cursor-pointer text-xs">
                      {t("enableTextLayer")}
                    </Label>
                    <Switch
                      id={`${baseId}-text-enable`}
                      checked={textEnabled}
                      onCheckedChange={(checked) => {
                        setTextEnabled(checked)
                        invalidateWatermarkOutputs()
                      }}
                    />
                  </div>
                </div>
              </CardHeader>
              {textEnabled && (
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor={`${baseId}-wm-text`}>{t("textContentLabel")}</Label>
                    <Textarea
                      id={`${baseId}-wm-text`}
                      data-primary-input=""
                      rows={2}
                      maxLength={PDF_WATERMARK_LIMITS.maxWatermarkTextLength}
                      value={textContent}
                      placeholder={t("textContentPlaceholder")}
                      onChange={(e) => {
                        setTextContent(e.target.value)
                        invalidateWatermarkOutputs()
                      }}
                    />
                    <p className="text-xs text-md-on-surface-variant">{t("textContentHint")}</p>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-md-on-surface-variant">
                      {t("textPresetsLabel")}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          "presetConfidential",
                          "presetReview",
                          "presetIdVerify",
                          "presetDraft",
                        ] as const
                      ).map((presetKey) => {
                        const presetVal = t(presetKey)
                        return (
                          <Button
                            key={presetKey}
                            type="button"
                            size="sm"
                            variant={textContent === presetVal ? "default" : "outline"}
                            onClick={() => {
                              setTextContent(presetVal)
                              invalidateWatermarkOutputs()
                            }}
                          >
                            {presetVal.replace(/\n/g, " / ")}
                          </Button>
                        )
                      })}
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label>
                        {t("fontSizeLabel").replace("{size}", String(textFontSizePt))}
                      </Label>
                      <Slider
                        aria-label={t("fontSizeLabel").replace("{size}", String(textFontSizePt))}
                        min={8}
                        max={120}
                        step={1}
                        value={[textFontSizePt]}
                        onValueChange={([v]) => {
                          setTextFontSizePt(v ?? 28)
                          invalidateWatermarkOutputs()
                        }}
                      />
                    </div>

                    <div className="space-y-2">
                      <Label>
                        {t("opacityLabel").replace("{pct}", String(textOpacityPct))}
                      </Label>
                      <Slider
                        aria-label={t("opacityLabel").replace("{pct}", String(textOpacityPct))}
                        min={5}
                        max={100}
                        step={1}
                        value={[textOpacityPct]}
                        onValueChange={([v]) => {
                          setTextOpacityPct(v ?? 25)
                          invalidateWatermarkOutputs()
                        }}
                      />
                    </div>

                    <div className="space-y-2">
                      <Label>
                        {t("rotationLabel").replace("{deg}", String(textRotationDeg))}
                      </Label>
                      <Slider
                        aria-label={t("rotationLabel").replace("{deg}", String(textRotationDeg))}
                        min={-90}
                        max={90}
                        step={1}
                        value={[textRotationDeg]}
                        onValueChange={([v]) => {
                          setTextRotationDeg(v ?? 32)
                          invalidateWatermarkOutputs()
                        }}
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor={`${baseId}-text-color`}>{t("textColorLabel")}</Label>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          id={`${baseId}-text-color`}
                          type="color"
                          value={textColor}
                          onChange={(e) => {
                            setTextColor(e.target.value)
                            invalidateWatermarkOutputs()
                          }}
                          className="h-9 w-11 cursor-pointer rounded-md border border-md-outline-variant bg-[var(--md-sys-color-surface)] p-1"
                        />
                        {TEXT_COLOR_PRESETS.map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            aria-label={hex}
                            onClick={() => {
                              setTextColor(hex)
                              invalidateWatermarkOutputs()
                            }}
                            style={{ backgroundColor: hex }}
                            className={
                              "h-6 w-6 rounded-full border transition-transform " +
                              (textColor.toLowerCase() === hex
                                ? "scale-110 border-[var(--md-sys-color-primary)] ring-2 ring-[var(--md-sys-color-primary)]"
                                : "border-md-outline-variant")
                            }
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label>{t("rasterDpiLabel")}</Label>
                      <div>
                        <SegmentedControl
                          aria-label={t("rasterDpiLabel")}
                          value={String(textRasterDpi)}
                          onValueChange={(v) => {
                            setTextRasterDpi(Number(v) as PdfWatermarkDpiPreset)
                            invalidateWatermarkOutputs()
                          }}
                        >
                          {PDF_WATERMARK_DPI_PRESETS.map((preset) => (
                            <SegmentedControlItem key={preset} value={String(preset)}>
                              {preset === 72
                                ? t("dpi72")
                                : preset === 150
                                  ? t("dpi150")
                                  : t("dpi300")}
                            </SegmentedControlItem>
                          ))}
                        </SegmentedControl>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 rounded-xl border border-md-outline-variant bg-md-surface-container-low px-3.5 py-2.5">
                      <Label htmlFor={`${baseId}-text-bold`} className="cursor-pointer text-sm">
                        {t("boldLabel")}
                      </Label>
                      <Switch
                        id={`${baseId}-text-bold`}
                        checked={textBold}
                        onCheckedChange={(checked) => {
                          setTextBold(checked)
                          invalidateWatermarkOutputs()
                        }}
                      />
                    </div>
                  </div>

                  <div className="space-y-3 border-t border-md-outline-variant pt-3">
                    <div className="space-y-2">
                      <Label>{t("layoutLabel")}</Label>
                      <div>
                        <SegmentedControl
                          aria-label={t("layoutLabel")}
                          value={textLayout}
                          onValueChange={(v) => {
                            setTextLayout(v as WatermarkLayoutMode)
                            invalidateWatermarkOutputs()
                          }}
                        >
                          <SegmentedControlItem value="tiled">
                            {t("layoutTiled")}
                          </SegmentedControlItem>
                          <SegmentedControlItem value="anchor">
                            {t("layoutAnchor")}
                          </SegmentedControlItem>
                        </SegmentedControl>
                      </div>
                    </div>

                    {textLayout === "tiled" ? (
                      <div className="grid gap-3 sm:grid-cols-3 sm:items-end">
                        <div className="space-y-1.5">
                          <Label htmlFor={`${baseId}-gapx`}>{t("gapXLabel")}</Label>
                          <NumberInput
                            id={`${baseId}-gapx`}
                            min={12}
                            max={600}
                            value={textGapXPt}
                            onValueChange={(v) => {
                              setTextGapXPt(v)
                              invalidateWatermarkOutputs()
                            }}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor={`${baseId}-gapy`}>{t("gapYLabel")}</Label>
                          <NumberInput
                            id={`${baseId}-gapy`}
                            min={12}
                            max={600}
                            value={textGapYPt}
                            onValueChange={(v) => {
                              setTextGapYPt(v)
                              invalidateWatermarkOutputs()
                            }}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-md-outline-variant bg-md-surface-container-low px-3 py-2">
                          <Label htmlFor={`${baseId}-stagger`} className="cursor-pointer text-xs">
                            {t("staggerLabel")}
                          </Label>
                          <Switch
                            id={`${baseId}-stagger`}
                            checked={textStagger}
                            onCheckedChange={(checked) => {
                              setTextStagger(checked)
                              invalidateWatermarkOutputs()
                            }}
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_140px]">
                        <div className="space-y-2">
                          <Label>{t("anchorLabel")}</Label>
                          <div className="grid grid-cols-3 gap-1.5">
                            {WATERMARK_ANCHOR_POSITIONS.map((pos) => (
                              <Button
                                key={pos}
                                type="button"
                                size="sm"
                                variant={textAnchor === pos ? "default" : "outline"}
                                onClick={() => {
                                  setTextAnchor(pos)
                                  invalidateWatermarkOutputs()
                                }}
                              >
                                {t(ANCHOR_LABEL_KEYS[pos])}
                              </Button>
                            ))}
                          </div>
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor={`${baseId}-text-margin`}>{t("anchorMarginLabel")}</Label>
                          <NumberInput
                            id={`${baseId}-text-margin`}
                            min={0}
                            max={200}
                            value={textMarginPt}
                            onValueChange={(v) => {
                              setTextMarginPt(v)
                              invalidateWatermarkOutputs()
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </CardContent>
              )}
            </Card>

            {/* Transparent PNG Stamp Card */}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-3">
                  <CardTitle className="text-base">{t("imageStampTitle")}</CardTitle>
                  <div className="flex items-center gap-2">
                    <Label htmlFor={`${baseId}-stamp-enable`} className="cursor-pointer text-xs">
                      {t("enableStampLayer")}
                    </Label>
                    <Switch
                      id={`${baseId}-stamp-enable`}
                      checked={stampEnabled}
                      onCheckedChange={(checked) => {
                        setStampEnabled(checked)
                        invalidateWatermarkOutputs()
                      }}
                    />
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <FileDropZone
                  accept=".png,.webp,.jpg,.jpeg,image/png,image/webp,image/jpeg"
                  maxBytes={PDF_WATERMARK_LIMITS.stampBytes}
                  title={t("stampDropTitle")}
                  hint={t("stampDropHint")}
                  onFiles={(files) => {
                    if (files[0]) void loadStampSource(files[0], true)
                  }}
                >
                  {stampImage
                    ? (browse) => (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3">
                          <div className="flex min-w-0 items-center gap-3">
                            {stampPreviewUrl && (
                              <img
                                src={stampPreviewUrl}
                                alt={stampImage.file.name}
                                className="h-12 w-12 shrink-0 rounded-xl border border-md-outline-variant bg-md-surface object-contain p-1"
                              />
                            )}
                            <div className="min-w-0">
                              <p className="truncate font-mono text-xs font-semibold text-md-on-surface">
                                {stampImage.file.name}
                              </p>
                              <p className="text-xs text-md-on-surface-variant">
                                {t("stampSummary")
                                  .replace("{name}", formatByteSize(stampImage.pngBytes.byteLength))
                                  .replace("{width}", String(stampImage.width))
                                  .replace("{height}", String(stampImage.height))}
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            <Button type="button" size="sm" variant="outline" onClick={browse}>
                              {t("replaceStamp")}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setStampImage(null)
                                invalidateWatermarkAndStraddleOutputs()
                              }}
                            >
                              {t("clearStamp")}
                            </Button>
                          </div>
                        </div>
                      )
                    : undefined}
                </FileDropZone>

                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleLoadSampleSeal(true)}
                  >
                    <Sparkles className="h-4 w-4" />
                    {t("loadSampleSeal")}
                  </Button>
                </div>

                {stampEnabled && (
                  <div className="space-y-4 border-t border-md-outline-variant pt-3">
                    <div className="grid gap-4 sm:grid-cols-3">
                      <div className="space-y-2">
                        <Label>
                          {t("stampWidthLabel").replace("{width}", String(stampWidthPt))}
                        </Label>
                        <Slider
                          aria-label={t("stampWidthLabel").replace(
                            "{width}",
                            String(stampWidthPt),
                          )}
                          min={24}
                          max={400}
                          step={2}
                          value={[stampWidthPt]}
                          onValueChange={([v]) => {
                            setStampWidthPt(v ?? 110)
                            invalidateWatermarkOutputs()
                          }}
                        />
                      </div>

                      <div className="space-y-2">
                        <Label>
                          {t("opacityLabel").replace("{pct}", String(stampOpacityPct))}
                        </Label>
                        <Slider
                          aria-label={t("opacityLabel").replace("{pct}", String(stampOpacityPct))}
                          min={5}
                          max={100}
                          step={1}
                          value={[stampOpacityPct]}
                          onValueChange={([v]) => {
                            setStampOpacityPct(v ?? 80)
                            invalidateWatermarkOutputs()
                          }}
                        />
                      </div>

                      <div className="space-y-2">
                        <Label>
                          {t("stampRotationLabel").replace("{deg}", String(stampRotationDeg))}
                        </Label>
                        <Slider
                          aria-label={t("stampRotationLabel").replace(
                            "{deg}",
                            String(stampRotationDeg),
                          )}
                          min={-180}
                          max={180}
                          step={1}
                          value={[stampRotationDeg]}
                          onValueChange={([v]) => {
                            setStampRotationDeg(v ?? 0)
                            invalidateWatermarkOutputs()
                          }}
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label>{t("layoutLabel")}</Label>
                      <div>
                        <SegmentedControl
                          aria-label={t("layoutLabel")}
                          value={stampLayout}
                          onValueChange={(v) => {
                            setStampLayout(v as WatermarkLayoutMode)
                            invalidateWatermarkOutputs()
                          }}
                        >
                          <SegmentedControlItem value="anchor">
                            {t("layoutAnchor")}
                          </SegmentedControlItem>
                          <SegmentedControlItem value="tiled">
                            {t("layoutTiled")}
                          </SegmentedControlItem>
                        </SegmentedControl>
                      </div>
                    </div>

                    {stampLayout === "anchor" ? (
                      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_140px]">
                        <div className="space-y-2">
                          <Label>{t("anchorLabel")}</Label>
                          <div className="grid grid-cols-3 gap-1.5">
                            {WATERMARK_ANCHOR_POSITIONS.map((pos) => (
                              <Button
                                key={pos}
                                type="button"
                                size="sm"
                                variant={stampAnchor === pos ? "default" : "outline"}
                                onClick={() => {
                                  setStampAnchor(pos)
                                  invalidateWatermarkOutputs()
                                }}
                              >
                                {t(ANCHOR_LABEL_KEYS[pos])}
                              </Button>
                            ))}
                          </div>
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor={`${baseId}-stamp-margin`}>{t("anchorMarginLabel")}</Label>
                          <NumberInput
                            id={`${baseId}-stamp-margin`}
                            min={0}
                            max={200}
                            value={stampMarginPt}
                            onValueChange={(v) => {
                              setStampMarginPt(v)
                              invalidateWatermarkOutputs()
                            }}
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-3 sm:items-end">
                        <div className="space-y-1.5">
                          <Label htmlFor={`${baseId}-stamp-gapx`}>{t("gapXLabel")}</Label>
                          <NumberInput
                            id={`${baseId}-stamp-gapx`}
                            min={12}
                            max={600}
                            value={stampGapXPt}
                            onValueChange={(v) => {
                              setStampGapXPt(v)
                              invalidateWatermarkOutputs()
                            }}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor={`${baseId}-stamp-gapy`}>{t("gapYLabel")}</Label>
                          <NumberInput
                            id={`${baseId}-stamp-gapy`}
                            min={12}
                            max={600}
                            value={stampGapYPt}
                            onValueChange={(v) => {
                              setStampGapYPt(v)
                              invalidateWatermarkOutputs()
                            }}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-md-outline-variant bg-md-surface-container-low px-3 py-2">
                          <Label
                            htmlFor={`${baseId}-stamp-stagger`}
                            className="cursor-pointer text-xs"
                          >
                            {t("staggerLabel")}
                          </Label>
                          <Switch
                            id={`${baseId}-stamp-stagger`}
                            checked={stampStagger}
                            onCheckedChange={(checked) => {
                              setStampStagger(checked)
                              invalidateWatermarkOutputs()
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>

            {renderFlattenGuardCard()}

            <Card>
              <CardContent className="space-y-4 p-4 sm:p-5">
                {renderMetadataPolicySelector("wm")}
                <Button
                  type="button"
                  disabled={!canRunWatermark}
                  onClick={() => void handleRunWatermark()}
                >
                  <Play className="h-4 w-4" />
                  {t("runWatermark").replace("{count}", String(selectedPages.length))}
                </Button>
              </CardContent>
            </Card>

            {watermarkResult ? (
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-base">
                      {t("watermarkResultTitle")
                        .replace("{size}", formatByteSize(watermarkResult.file.size))
                        .replace("{ms}", String(watermarkResult.elapsedMs))}
                    </CardTitle>
                    <div className="flex flex-wrap gap-1.5">
                      {watermarkResult.flattened && watermarkResult.effectiveFlattenDpi && (
                        <Badge variant="secondary">
                          {t("flattenAppliedBadge").replace(
                            "{dpi}",
                            String(watermarkResult.effectiveFlattenDpi),
                          )}
                        </Badge>
                      )}
                      {watermarkResult.flattenDownscaled && watermarkResult.effectiveFlattenDpi && (
                        <Badge variant="outline">
                          {t("flattenDownscaledBadge").replace(
                            "{dpi}",
                            String(watermarkResult.effectiveFlattenDpi),
                          )}
                        </Badge>
                      )}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="text-xs text-md-on-surface-variant">
                    {t("watermarkResultStats")
                      .replace("{placements}", String(watermarkResult.totalPlacementsDrawn))
                      .replace(
                        "{xobjects}",
                        String(watermarkResult.embeddedWatermarkXObjects),
                      )}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <FileDownloadButton
                      file={watermarkResult.file}
                      label={t("downloadOutput")}
                    />
                    <SendToMenu
                      value={watermarkResult.file}
                      source={t("sendWatermarkOutputSource")}
                      filename={watermarkResult.file.name}
                    />
                  </div>
                </CardContent>
              </Card>
            ) : (
              <p className="rounded-2xl border border-dashed border-md-outline-variant p-6 text-center text-xs text-md-on-surface-variant">
                {t("watermarkEmptyHint")}
              </p>
            )}
          </TabsContent>

          {/* ==============================================================
              TAB 2: Multi-Page Straddle Seal (骑缝章)
             ============================================================== */}
          <TabsContent value="straddle" className="space-y-4">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("straddleSealCardTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <FileDropZone
                  accept=".png,.webp,.jpg,.jpeg,image/png,image/webp,image/jpeg"
                  maxBytes={PDF_WATERMARK_LIMITS.stampBytes}
                  title={t("stampDropTitle")}
                  hint={t("stampDropHint")}
                  onFiles={(files) => {
                    if (files[0]) void loadStampSource(files[0], false)
                  }}
                >
                  {stampImage
                    ? (browse) => (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3">
                          <div className="flex min-w-0 items-center gap-3">
                            {stampPreviewUrl && (
                              <img
                                src={stampPreviewUrl}
                                alt={stampImage.file.name}
                                className="h-12 w-12 shrink-0 rounded-xl border border-md-outline-variant bg-md-surface object-contain p-1"
                              />
                            )}
                            <div className="min-w-0">
                              <p className="truncate font-mono text-xs font-semibold text-md-on-surface">
                                {stampImage.file.name}
                              </p>
                              <p className="text-xs text-md-on-surface-variant">
                                {t("stampSummary")
                                  .replace("{name}", formatByteSize(stampImage.pngBytes.byteLength))
                                  .replace("{width}", String(stampImage.width))
                                  .replace("{height}", String(stampImage.height))}
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            <Button type="button" size="sm" variant="outline" onClick={browse}>
                              {t("replaceStamp")}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setStampImage(null)
                                invalidateWatermarkAndStraddleOutputs()
                              }}
                            >
                              {t("clearStamp")}
                            </Button>
                          </div>
                        </div>
                      )
                    : undefined}
                </FileDropZone>

                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleLoadSampleSeal(false)}
                  >
                    <Sparkles className="h-4 w-4" />
                    {t("loadSampleSeal")}
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("straddleSettingsTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3 text-xs">
                  <p className="font-semibold text-md-on-surface">{t("straddlePagesLabel")}</p>
                  {inspection && straddleTargetPages.length > 0 ? (
                    <p className="mt-1 text-md-primary">
                      {t("straddlePagesSummary")
                        .replace("{count}", String(straddleTargetPages.length))
                        .replace("{pages}", straddleTargetPages.join(", "))}
                    </p>
                  ) : (
                    <p className="mt-1 text-md-on-surface-variant">{t("straddlePagesHint")}</p>
                  )}
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>{t("straddleEdgeLabel")}</Label>
                    <div>
                      <SegmentedControl
                        aria-label={t("straddleEdgeLabel")}
                        value={straddleEdge}
                        onValueChange={(v) => {
                          setStraddleEdge(v as StraddleSealEdge)
                          invalidateStraddleOutputs()
                        }}
                      >
                        <SegmentedControlItem value="right">{t("edgeRight")}</SegmentedControlItem>
                        <SegmentedControlItem value="left">{t("edgeLeft")}</SegmentedControlItem>
                      </SegmentedControl>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label>
                      {t("straddleVerticalLabel").replace("{pct}", String(straddleVerticalPct))}
                    </Label>
                    <Slider
                      aria-label={t("straddleVerticalLabel").replace(
                        "{pct}",
                        String(straddleVerticalPct),
                      )}
                      min={10}
                      max={90}
                      step={1}
                      value={[straddleVerticalPct]}
                      onValueChange={([v]) => {
                        setStraddleVerticalPct(v ?? 50)
                        invalidateStraddleOutputs()
                      }}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label>
                      {t("straddleSizeLabel").replace("{size}", String(straddleSizePt))}
                    </Label>
                    <Slider
                      aria-label={t("straddleSizeLabel").replace("{size}", String(straddleSizePt))}
                      min={40}
                      max={280}
                      step={2}
                      value={[straddleSizePt]}
                      onValueChange={([v]) => {
                        setStraddleSizePt(v ?? 120)
                        invalidateStraddleOutputs()
                      }}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label>
                      {t("straddleOpacityLabel").replace("{pct}", String(straddleOpacityPct))}
                    </Label>
                    <Slider
                      aria-label={t("straddleOpacityLabel").replace(
                        "{pct}",
                        String(straddleOpacityPct),
                      )}
                      min={10}
                      max={100}
                      step={1}
                      value={[straddleOpacityPct]}
                      onValueChange={([v]) => {
                        setStraddleOpacityPct(v ?? 85)
                        invalidateStraddleOutputs()
                      }}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label>
                      {t("straddleInsetLabel").replace("{inset}", String(straddleInsetPt))}
                    </Label>
                    <Slider
                      aria-label={t("straddleInsetLabel").replace(
                        "{inset}",
                        String(straddleInsetPt),
                      )}
                      min={0}
                      max={36}
                      step={1}
                      value={[straddleInsetPt]}
                      onValueChange={([v]) => {
                        setStraddleInsetPt(v ?? 0)
                        invalidateStraddleOutputs()
                      }}
                    />
                  </div>
                </div>

                {straddleTargetPages.length === 1 && (
                  <div className="space-y-2 rounded-2xl border border-md-outline-variant bg-md-tertiary-container/40 p-3.5">
                    <Label>{t("singlePageModeLabel")}</Label>
                    <div>
                      <SegmentedControl
                        aria-label={t("singlePageModeLabel")}
                        value={singlePageMode}
                        onValueChange={(v) => {
                          setSinglePageMode(v as SinglePageSealMode)
                          invalidateStraddleOutputs()
                        }}
                      >
                        <SegmentedControlItem value="full">
                          {t("singlePageFull")}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="half">
                          {t("singlePageHalf")}
                        </SegmentedControlItem>
                      </SegmentedControl>
                    </div>
                    <p className="text-xs text-md-on-surface-variant">{t("singlePageHint")}</p>
                  </div>
                )}
              </CardContent>
            </Card>

            {renderFlattenGuardCard()}

            <Card>
              <CardContent className="space-y-4 p-4 sm:p-5">
                {renderMetadataPolicySelector("straddle")}
                <Button
                  type="button"
                  disabled={!canRunStraddle}
                  onClick={() => void handleRunStraddle()}
                >
                  <Play className="h-4 w-4" />
                  {t("runStraddle").replace("{count}", String(straddleTargetPages.length))}
                </Button>
              </CardContent>
            </Card>

            {straddleResult ? (
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-base">
                      {t("straddleResultTitle")
                        .replace("{slices}", String(straddleResult.placements.length))
                        .replace("{size}", formatByteSize(straddleResult.file.size))
                        .replace("{ms}", String(straddleResult.elapsedMs))}
                    </CardTitle>
                    {straddleResult.flattened && straddleResult.effectiveFlattenDpi && (
                      <Badge variant="secondary">
                        {t("flattenAppliedBadge").replace(
                          "{dpi}",
                          String(straddleResult.effectiveFlattenDpi),
                        )}
                      </Badge>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-md-on-surface-variant">
                      {t("straddleSlicesTitle")}
                    </p>
                    <ul className="space-y-1 rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3 font-mono text-xs text-md-on-surface">
                      {straddleResult.placements.map((p) => (
                        <li key={`${p.pageNumber}-${p.sliceIndex}`}>
                          {t("straddleSliceRow")
                            .replace("{page}", String(p.pageNumber))
                            .replace("{index}", String(p.sliceIndex + 1))
                            .replace("{total}", String(p.sliceCount))
                            .replace("{start}", String(Math.round(p.normXStart * 100)))
                            .replace("{end}", String(Math.round(p.normXEnd * 100)))
                            .replace("{width}", p.sliceWidthPt.toFixed(1))}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <FileDownloadButton
                      file={straddleResult.file}
                      label={t("downloadOutput")}
                    />
                    <SendToMenu
                      value={straddleResult.file}
                      source={t("sendStraddleOutputSource")}
                      filename={straddleResult.file.name}
                    />
                  </div>
                </CardContent>
              </Card>
            ) : (
              <p className="rounded-2xl border border-dashed border-md-outline-variant p-6 text-center text-xs text-md-on-surface-variant">
                {t("straddleEmptyHint")}
              </p>
            )}
          </TabsContent>

          {/* ==============================================================
              TAB 3: Metadata Privacy Audit & Sanitization
             ============================================================== */}
          <TabsContent value="metadata" className="space-y-4">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("metadataInspectTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {inspection ? (
                  <>
                    <p className="text-xs text-md-on-surface-variant">
                      {inspection.metadata.hasAnyMetadata
                        ? t("metadataSummaryPopulated")
                            .replace("{infoCount}", String(inspection.metadata.populatedInfoCount))
                            .replace(
                              "{xmpStatus}",
                              inspection.metadata.hasCatalogXmp
                                ? t("xmpPresent").replace(
                                    "{bytes}",
                                    String(inspection.metadata.catalogXmpDecodedBytes),
                                  )
                                : t("xmpAbsent"),
                            )
                            .replace(
                              "{pageXmp}",
                              String(inspection.metadata.pageLevelXmpCount),
                            )
                        : t("metadataCleanStatus")}
                    </p>
                    {renderMetadataSnapshotBlock(inspection.metadata)}
                  </>
                ) : (
                  <p className="text-xs text-md-on-surface-variant">{t("metadataEmptyHint")}</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("metadataPolicyTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <SegmentedControl
                  aria-label={t("metadataPolicyTitle")}
                  value={metadataTabPolicyMode}
                  onValueChange={(v) => {
                    setMetadataTabPolicyMode(v as "stripAll" | "custom")
                    invalidateMetadataOutputs()
                  }}
                >
                  <SegmentedControlItem value="stripAll">
                    {t("policyStripAllTitle")}
                  </SegmentedControlItem>
                  <SegmentedControlItem value="custom">
                    {t("policyCustomTitle")}
                  </SegmentedControlItem>
                </SegmentedControl>

                {metadataTabPolicyMode === "stripAll" ? (
                  <p className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3 text-xs leading-relaxed text-md-on-surface-variant">
                    {t("policyStripAllDesc")}
                  </p>
                ) : (
                  renderCustomMetadataEditor("meta", true)
                )}

                <Button
                  type="button"
                  disabled={!canRunMetadata}
                  onClick={() => void handleRunCleanMetadata()}
                >
                  <FileCheck2 className="h-4 w-4" />
                  {t("runCleanMetadata")}
                </Button>
              </CardContent>
            </Card>

            {metadataResult && inspection && (
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-base">
                      {t("metadataResultTitle")
                        .replace("{size}", formatByteSize(metadataResult.file.size))
                        .replace("{ms}", String(metadataResult.elapsedMs))}
                    </CardTitle>
                    <Badge
                      variant={metadataResult.metadata.hasAnyMetadata ? "secondary" : "default"}
                    >
                      {metadataResult.metadata.hasAnyMetadata
                        ? t("metadataUpdatedCustom")
                        : t("metadataVerifiedZero")}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <p className="text-xs font-medium text-md-on-surface-variant">
                    {t("metadataBeforeAfterTitle")}
                  </p>
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="space-y-2 rounded-xl border border-md-outline-variant p-3">
                      <p className="text-xs font-semibold text-md-on-surface">
                        {t("metadataBeforeCol")}
                      </p>
                      {renderMetadataSnapshotBlock(inspection.metadata)}
                    </div>
                    <div className="space-y-2 rounded-xl border border-md-outline-variant p-3">
                      <p className="text-xs font-semibold text-md-on-surface">
                        {t("metadataAfterCol")}
                      </p>
                      {renderMetadataSnapshotBlock(metadataResult.metadata)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <FileDownloadButton
                      file={metadataResult.file}
                      label={t("downloadOutput")}
                    />
                    <SendToMenu
                      value={metadataResult.file}
                      source={t("sendMetadataOutputSource")}
                      filename={metadataResult.file.name}
                    />
                  </div>
                </CardContent>
              </Card>
            )}
          </TabsContent>
        </Tabs>

        {/* ================================================================
            Sticky Real-Time Page Preview Panel (Right Column)
           ================================================================ */}
        <Card className="lg:sticky lg:top-20">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">{t("previewPanelTitle")}</CardTitle>
              {currentTabOutputFile && activeTab !== "metadata" && (
                <SegmentedControl
                  aria-label={t("previewPanelTitle")}
                  value={effectivePreviewMode}
                  onValueChange={(v) => setPreviewMode(v as PreviewSourceMode)}
                >
                  <SegmentedControlItem value="live" className="text-xs">
                    {t("previewModeLive")}
                  </SegmentedControlItem>
                  <SegmentedControlItem value="output" className="text-xs">
                    {t("previewModeOutput")}
                  </SegmentedControlItem>
                </SegmentedControl>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {inspection && previewPageGeo ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      aria-label={t("prevPreviewPage")}
                      disabled={previewPage <= 1}
                      onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <span className="px-2 font-mono text-xs text-md-on-surface">
                      {t("previewPageLabel")
                        .replace("{page}", String(previewPageGeo.pageNumber))
                        .replace("{total}", String(inspection.pageCount))}
                    </span>
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      aria-label={t("nextPreviewPage")}
                      disabled={previewPage >= inspection.pageCount}
                      onClick={() =>
                        setPreviewPage((p) => Math.min(inspection.pageCount, p + 1))
                      }
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                  <Badge variant="outline" className="font-mono text-[11px]">
                    {t("previewDimsBadge")
                      .replace("{width}", String(Math.round(previewPageGeo.widthPt)))
                      .replace("{height}", String(Math.round(previewPageGeo.heightPt)))
                      .replace("{rotation}", String(previewPageGeo.rotation))}
                  </Badge>
                </div>

                <div className="flex items-center justify-center rounded-2xl border border-md-outline-variant bg-md-surface-container-high p-3">
                  <div
                    className="relative w-full max-w-[440px] overflow-hidden rounded-sm border border-md-outline-variant bg-md-surface-container-lowest shadow-md"
                    style={{
                      aspectRatio: `${previewPageGeo.widthPt} / ${previewPageGeo.heightPt}`,
                    }}
                  >
                    <PdfPageCanvasBackdrop
                      file={activePreviewFile}
                      pageNumber={previewPageGeo.pageNumber}
                      renderingLabel={t("previewRendering")}
                    />

                    {/* Real-time SVG overlay synchronized 1:1 in PDF point coordinates */}
                    {effectivePreviewMode === "live" && (
                      <svg
                        aria-hidden="true"
                        viewBox={`0 0 ${previewPageGeo.widthPt} ${previewPageGeo.heightPt}`}
                        className="pointer-events-none absolute inset-0 h-full w-full"
                      >
                        {liveTextPlacements.map((p, idx) => {
                          const svgCx = p.centerXPt
                          const svgCy = previewPageGeo.heightPt - p.centerYPt
                          const lines = textContent.replace(/\r\n/g, "\n").split("\n")
                          const lineHeight = textFontSizePt * 1.28
                          return (
                            <g
                              key={`txt-${idx}`}
                              transform={`translate(${svgCx} ${svgCy}) rotate(${-p.rotationDeg})`}
                              opacity={textOpacityPct / 100}
                            >
                              {lines.map((line, lineIdx) => (
                                <text
                                  key={lineIdx}
                                  x={0}
                                  y={(lineIdx - (lines.length - 1) / 2) * lineHeight}
                                  fill={textColor}
                                  fontSize={textFontSizePt}
                                  fontWeight={textBold ? 700 : 500}
                                  textAnchor="middle"
                                  dominantBaseline="central"
                                >
                                  {line}
                                </text>
                              ))}
                            </g>
                          )
                        })}

                        {stampPreviewUrl &&
                          liveStampPlacements.map((p, idx) => {
                            const svgCx = p.centerXPt
                            const svgCy = previewPageGeo.heightPt - p.centerYPt
                            return (
                              <g
                                key={`stp-${idx}`}
                                transform={`translate(${svgCx} ${svgCy}) rotate(${-p.rotationDeg})`}
                                opacity={stampOpacityPct / 100}
                              >
                                <image
                                  href={stampPreviewUrl}
                                  x={-p.widthPt / 2}
                                  y={-p.heightPt / 2}
                                  width={p.widthPt}
                                  height={p.heightPt}
                                  preserveAspectRatio="none"
                                />
                              </g>
                            )
                          })}

                        {stampPreviewUrl &&
                          liveStraddlePlacementsForPage.map((p, idx) => {
                            const sliceX = p.visualXPt
                            const sliceY = previewPageGeo.heightPt - p.visualYPt - p.sliceHeightPt
                            const clipId = `${previewClipId}-s-${idx}`
                            return (
                              <g key={`seal-${idx}`} opacity={straddleOpacityPct / 100}>
                                <defs>
                                  <clipPath id={clipId}>
                                    <rect
                                      x={sliceX}
                                      y={sliceY}
                                      width={p.sliceWidthPt}
                                      height={p.sliceHeightPt}
                                    />
                                  </clipPath>
                                </defs>
                                <image
                                  href={stampPreviewUrl}
                                  x={sliceX - p.normXStart * p.fullSealWidthPt}
                                  y={sliceY}
                                  width={p.fullSealWidthPt}
                                  height={p.fullSealHeightPt}
                                  preserveAspectRatio="none"
                                  clipPath={`url(#${clipId})`}
                                />
                              </g>
                            )
                          })}
                      </svg>
                    )}
                  </div>
                </div>

                {((activeTab === "watermark" && !selectedPageSet.has(previewPageGeo.pageNumber)) ||
                  (activeTab === "straddle" &&
                    !straddleTargetPages.includes(previewPageGeo.pageNumber))) && (
                  <p className="rounded-xl bg-md-surface-container-low px-3 py-2 text-xs text-md-on-surface-variant">
                    {t("previewUnselectedNotice").replace(
                      "{page}",
                      String(previewPageGeo.pageNumber),
                    )}
                  </p>
                )}
              </>
            ) : (
              <p className="rounded-2xl border border-dashed border-md-outline-variant p-8 text-center text-xs leading-relaxed text-md-on-surface-variant">
                {t("previewEmptyHint")}
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
