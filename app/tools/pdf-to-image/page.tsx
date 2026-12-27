"use client"

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileImage,
  FileText,
  Images,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react"

import { BusyTabIndicator } from "@/components/tools/busy-tab-indicator"
import { FileDropZone } from "@/components/tools/file-drop-zone"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NumberInput } from "@/components/ui/number-input"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useObjectUrl } from "@/hooks/use-object-url"
import { usePasteFiles } from "@/hooks/use-paste-files"
import { useTranslations } from "@/hooks/use-translations"
import { downloadBlob } from "@/lib/object-url"
import {
  createImagesZipFile,
  createSamplePdfFile,
  extractImagesFromPdfFile,
  inspectPdfFile,
  normalizePdfToImageError,
  renderPdfLongImage,
  renderPdfPagesToImages,
  type ExtractedPdfImageFileItem,
  type ExtractPdfImagesFileResult,
  type PdfToImageProgress,
  type RenderedLongImageResult,
  type RenderedPdfPageItem,
  type RenderPdfPagesResult,
} from "@/lib/pdf-to-image-client"
import {
  formatPageSelection,
  parsePageSelection,
  PDF_DPI_PRESETS,
  PDF_TO_IMAGE_LIMITS,
  PdfToImageError,
  planLongImageLayout,
  planPageRenderDimensions,
  sanitizeOutputStem,
  type PdfDocumentInspection,
  type PdfDpiPreset,
  type PdfImageFormat,
  type PdfToImageErrorCode,
} from "@/lib/pdf-to-image-tools"
import { zhPdfToImage } from "@/lib/translations/zh-namespaces/pdfToImage"

type ToolTabMode = "pages" | "long" | "extract"
type ActiveTaskKind = ToolTabMode | "inspect" | "zip-pages" | "zip-extract"
type SelectionMode = "all" | "custom" | "pick"

const CHECKBOX_PAGE_SIZE = 40

const BG_PRESETS = [
  { hex: "#ffffff", labelKey: "bgWhite" },
  { hex: "#faf8f5", labelKey: "bgWarm" },
  { hex: "#f1f5f9", labelKey: "bgLightGray" },
  { hex: "#1e293b", labelKey: "bgDark" },
] as const

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function triggerBrowserDownload(file: File): void {
  downloadBlob(file, file.name)
}

function resolveErrorCopy(
  t: (key: string) => string,
  code: PdfToImageErrorCode,
): { title: string; description: string } {
  switch (code) {
    case "emptyFile":
      return { title: t("errorTitle_emptyFile"), description: t("errorDesc_emptyFile") }
    case "inputTooLarge":
      return { title: t("errorTitle_inputTooLarge"), description: t("errorDesc_inputTooLarge") }
    case "notPdfFile":
      return { title: t("errorTitle_notPdfFile"), description: t("errorDesc_notPdfFile") }
    case "encrypted":
      return { title: t("errorTitle_encrypted"), description: t("errorDesc_encrypted") }
    case "invalidPdf":
      return { title: t("errorTitle_invalidPdf"), description: t("errorDesc_invalidPdf") }
    case "pageLimit":
      return { title: t("errorTitle_pageLimit"), description: t("errorDesc_pageLimit") }
    case "invalidPageRange":
      return { title: t("errorTitle_invalidPageRange"), description: t("errorDesc_invalidPageRange") }
    case "pageOutOfRange":
      return { title: t("errorTitle_pageOutOfRange"), description: t("errorDesc_pageOutOfRange") }
    case "invalidOptions":
      return { title: t("errorTitle_invalidOptions"), description: t("errorDesc_invalidOptions") }
    case "pageDimensionLimit":
      return { title: t("errorTitle_pageDimensionLimit"), description: t("errorDesc_pageDimensionLimit") }
    case "longImageDimensionLimit":
      return {
        title: t("errorTitle_longImageDimensionLimit"),
        description: t("errorDesc_longImageDimensionLimit"),
      }
    case "longImagePixelLimit":
      return {
        title: t("errorTitle_longImagePixelLimit"),
        description: t("errorDesc_longImagePixelLimit"),
      }
    case "outputTooLarge":
      return { title: t("errorTitle_outputTooLarge"), description: t("errorDesc_outputTooLarge") }
    case "embeddedImageLimit":
      return {
        title: t("errorTitle_embeddedImageLimit"),
        description: t("errorDesc_embeddedImageLimit"),
      }
    case "noEmbeddedImages":
      return { title: t("errorTitle_noEmbeddedImages"), description: t("errorDesc_noEmbeddedImages") }
    case "unsupportedFormat":
      return { title: t("errorTitle_unsupportedFormat"), description: t("errorDesc_unsupportedFormat") }
    case "canvasUnavailable":
      return { title: t("errorTitle_canvasUnavailable"), description: t("errorDesc_canvasUnavailable") }
    case "cancelled":
      return { title: t("errorTitle_cancelled"), description: t("errorDesc_cancelled") }
    case "timeout":
      return { title: t("errorTitle_timeout"), description: t("errorDesc_timeout") }
    case "workerFailed":
      return { title: t("errorTitle_workerFailed"), description: t("errorDesc_workerFailed") }
  }
}

function FileDownloadButton({
  file,
  label,
  variant = "outline",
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

function RenderedPageCard({
  item,
  downloadLabel,
  previewLabel,
  downscaledText,
  sendSource,
  onPreview,
}: {
  item: RenderedPdfPageItem
  downloadLabel: string
  previewLabel: string
  downscaledText?: string
  sendSource: string
  onPreview: (file: File, meta: string) => void
}) {
  const url = useObjectUrl(item.file)
  const metaText = `${item.width} × ${item.height} px · ${item.format.toUpperCase()} · ${formatByteSize(item.file.size)}`

  return (
    <div className="flex flex-col justify-between gap-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3">
      <button
        type="button"
        onClick={() => onPreview(item.file, metaText)}
        aria-label={`${previewLabel} · ${item.file.name}`}
        className="group relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-xl border border-md-outline-variant bg-[var(--md-sys-color-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-sys-color-primary)]"
      >
        {url ? (
          <img
            src={url}
            alt={item.file.name}
            className="max-h-full max-w-full object-contain transition-transform group-hover:scale-[1.02]"
          />
        ) : (
          <FileImage className="h-8 w-8 text-md-on-surface-variant" />
        )}
        <span className="absolute left-2 top-2 rounded-md bg-[var(--md-sys-color-secondary-container)] px-2 py-0.5 font-mono text-xs font-medium text-[var(--md-sys-color-on-secondary-container)]">
          #{item.pageNumber}
        </span>
      </button>

      <div className="space-y-1.5">
        <p className="truncate font-mono text-xs font-medium text-md-on-surface" title={item.file.name}>
          {item.file.name}
        </p>
        <p className="text-xs text-md-on-surface-variant">{metaText}</p>
        {downscaledText && (
          <Badge variant="secondary" className="text-[11px]">
            {downscaledText}
          </Badge>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => onPreview(item.file, metaText)}
        >
          <Eye className="h-4 w-4" />
          {previewLabel}
        </Button>
        <FileDownloadButton file={item.file} label={downloadLabel} />
        <SendToMenu value={item.file} source={sendSource} filename={item.file.name} compact />
      </div>
    </div>
  )
}

function ExtractedImageCard({
  item,
  pageLabel,
  modeBadge,
  alphaBadge,
  downloadLabel,
  previewLabel,
  sendSource,
  onPreview,
}: {
  item: ExtractedPdfImageFileItem
  pageLabel: string
  modeBadge: string
  alphaBadge?: string
  downloadLabel: string
  previewLabel: string
  sendSource: string
  onPreview: (file: File, meta: string) => void
}) {
  const url = useObjectUrl(item.file)
  const metaText = `${item.width} × ${item.height} px · ${item.format.toUpperCase()} · ${formatByteSize(item.byteLength)}`

  return (
    <div className="flex flex-col justify-between gap-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3">
      <button
        type="button"
        onClick={() => onPreview(item.file, metaText)}
        aria-label={`${previewLabel} · ${item.file.name}`}
        className="group relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-xl border border-md-outline-variant bg-[var(--md-sys-color-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-sys-color-primary)]"
      >
        {url ? (
          <img
            src={url}
            alt={item.file.name}
            className="max-h-full max-w-full object-contain transition-transform group-hover:scale-[1.02]"
          />
        ) : (
          <Images className="h-8 w-8 text-md-on-surface-variant" />
        )}
        <span className="absolute left-2 top-2 rounded-md bg-[var(--md-sys-color-secondary-container)] px-2 py-0.5 text-xs font-medium text-[var(--md-sys-color-on-secondary-container)]">
          {pageLabel}
        </span>
      </button>

      <div className="space-y-1.5">
        <p className="truncate font-mono text-xs font-medium text-md-on-surface" title={item.file.name}>
          {item.file.name}
        </p>
        <p className="text-xs text-md-on-surface-variant">{metaText}</p>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="outline" className="text-[11px]">
            {modeBadge}
          </Badge>
          {alphaBadge && (
            <Badge variant="secondary" className="text-[11px]">
              {alphaBadge}
            </Badge>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => onPreview(item.file, metaText)}
        >
          <Eye className="h-4 w-4" />
          {previewLabel}
        </Button>
        <FileDownloadButton file={item.file} label={downloadLabel} />
        <SendToMenu value={item.file} source={sendSource} filename={item.file.name} compact />
      </div>
    </div>
  )
}

export default function PdfToImagePage() {
  const t = useTranslations("pdfToImage", zhPdfToImage)
  const runtimeParams = useToolRuntimeParams()
  const baseId = useId()

  const [activeTab, setActiveTab] = useState<ToolTabMode>("pages")

  // Source PDF & inspection state
  const [pdfFile, setPdfFile] = useState<File | null>(null)
  const [inspection, setInspection] = useState<PdfDocumentInspection | null>(null)

  // Shared page selection state
  const [selectionMode, setSelectionMode] = useState<SelectionMode>("all")
  const [rangeInput, setRangeInput] = useState("")
  const [pickedPages, setPickedPages] = useState<number[]>([])
  const [checkboxGroup, setCheckboxGroup] = useState(0)

  // Rendering & stitching options
  const [dpi, setDpi] = useState<PdfDpiPreset>(150)
  const [format, setFormat] = useState<PdfImageFormat>("png")
  const [qualityPct, setQualityPct] = useState<number>(90)
  const [pagesAllowDownscale, setPagesAllowDownscale] = useState<boolean>(false)

  const [pageGap, setPageGap] = useState<number>(16)
  const [padding, setPadding] = useState<number>(24)
  const [backgroundColor, setBackgroundColor] = useState<string>("#ffffff")
  const [allowDownscale, setAllowDownscale] = useState<boolean>(false)

  // Extract options
  const [deduplicateShared, setDeduplicateShared] = useState<boolean>(true)

  // Async task state with monotonic version guard (`taskSeqRef`) to eliminate stale async races
  const [runningTask, setRunningTask] = useState<ActiveTaskKind | null>(null)
  const runningTaskRef = useRef<ActiveTaskKind | null>(null)
  const taskSeqRef = useRef(0)
  const [progress, setProgress] = useState<PdfToImageProgress | null>(null)
  const [errorState, setErrorState] = useState<{ code: PdfToImageErrorCode; detail?: string } | null>(
    null,
  )
  const [cancelledMessage, setCancelledMessage] = useState(false)
  const abortRef = useRef<AbortController | null>(null)

  // Results per tab
  const [pagesResult, setPagesResult] = useState<RenderPdfPagesResult | null>(null)
  const [pagesZipFile, setPagesZipFile] = useState<File | null>(null)
  const [longResult, setLongResult] = useState<RenderedLongImageResult | null>(null)
  const [extractResult, setExtractResult] = useState<ExtractPdfImagesFileResult | null>(null)
  const [extractZipFile, setExtractZipFile] = useState<File | null>(null)

  // Lightbox preview modal
  const [previewTarget, setPreviewTarget] = useState<{ file: File; meta: string } | null>(null)
  const previewUrl = useObjectUrl(previewTarget?.file)
  const longResultUrl = useObjectUrl(longResult?.file)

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
    if (feature === "pages" || feature.includes("转图片")) {
      setActiveTab("pages")
    } else if (feature === "long" || feature.includes("长图")) {
      setActiveTab("long")
    } else if (feature === "extract" || feature.includes("提取")) {
      setActiveTab("extract")
    }
  }, [runtimeParams?.feature])

  const resetOutputs = useCallback(() => {
    setPagesResult(null)
    setPagesZipFile(null)
    setLongResult(null)
    setExtractResult(null)
    setExtractZipFile(null)
    setPreviewTarget(null)
  }, [])

  const invalidateAllOutputs = useCallback(() => {
    supersedeTasksIn(["pages", "zip-pages", "long", "extract", "zip-extract"])
    resetOutputs()
    setErrorState(null)
    setCancelledMessage(false)
  }, [resetOutputs, supersedeTasksIn])

  const invalidateRenderOutputs = useCallback(() => {
    supersedeTasksIn(["pages", "zip-pages", "long"])
    setPagesResult(null)
    setPagesZipFile(null)
    setLongResult(null)
    setPreviewTarget(null)
    setErrorState(null)
    setCancelledMessage(false)
  }, [supersedeTasksIn])

  const invalidatePagesOutputs = useCallback(() => {
    supersedeTasksIn(["pages", "zip-pages"])
    setPagesResult(null)
    setPagesZipFile(null)
    setPreviewTarget(null)
    setErrorState(null)
    setCancelledMessage(false)
  }, [supersedeTasksIn])

  const invalidateLongOutputs = useCallback(() => {
    supersedeTasksIn(["long"])
    setLongResult(null)
    setPreviewTarget(null)
    setErrorState(null)
    setCancelledMessage(false)
  }, [supersedeTasksIn])

  const invalidateExtractOutputs = useCallback(() => {
    supersedeTasksIn(["extract", "zip-extract"])
    setExtractResult(null)
    setExtractZipFile(null)
    setPreviewTarget(null)
    setErrorState(null)
    setCancelledMessage(false)
  }, [supersedeTasksIn])

  const handleChangeDpi = useCallback(
    (nextDpi: PdfDpiPreset) => {
      if (nextDpi === dpi) return
      setDpi(nextDpi)
      invalidateRenderOutputs()
    },
    [dpi, invalidateRenderOutputs],
  )

  const handleChangeFormat = useCallback(
    (nextFormat: PdfImageFormat) => {
      if (nextFormat === format) return
      setFormat(nextFormat)
      invalidateRenderOutputs()
    },
    [format, invalidateRenderOutputs],
  )

  const handleChangeQuality = useCallback(
    (nextQuality: number) => {
      if (nextQuality === qualityPct) return
      setQualityPct(nextQuality)
      invalidateRenderOutputs()
    },
    [invalidateRenderOutputs, qualityPct],
  )

  const handleChangePagesAllowDownscale = useCallback(
    (next: boolean) => {
      if (next === pagesAllowDownscale) return
      setPagesAllowDownscale(next)
      invalidatePagesOutputs()
    },
    [invalidatePagesOutputs, pagesAllowDownscale],
  )

  const handleChangePageGap = useCallback(
    (next: number) => {
      if (next === pageGap) return
      setPageGap(next)
      invalidateLongOutputs()
    },
    [invalidateLongOutputs, pageGap],
  )

  const handleChangePadding = useCallback(
    (next: number) => {
      if (next === padding) return
      setPadding(next)
      invalidateLongOutputs()
    },
    [invalidateLongOutputs, padding],
  )

  const handleChangeBackgroundColor = useCallback(
    (next: string) => {
      if (next.toLowerCase() === backgroundColor.toLowerCase()) return
      setBackgroundColor(next)
      invalidateLongOutputs()
    },
    [backgroundColor, invalidateLongOutputs],
  )

  const handleChangeAllowDownscale = useCallback(
    (next: boolean) => {
      if (next === allowDownscale) return
      setAllowDownscale(next)
      invalidateLongOutputs()
    },
    [allowDownscale, invalidateLongOutputs],
  )

  const handleChangeDeduplicateShared = useCallback(
    (next: boolean) => {
      if (next === deduplicateShared) return
      setDeduplicateShared(next)
      invalidateExtractOutputs()
    },
    [deduplicateShared, invalidateExtractOutputs],
  )

  const loadPdfSource = useCallback(
    async (incoming: File) => {
      const seq = supersedeActiveTask()
      resetOutputs()
      setErrorState(null)
      setCancelledMessage(false)

      const controller = new AbortController()
      abortRef.current = controller
      setTaskState("inspect")
      setProgress({ stage: "inspecting", current: 0, total: 1 })

      try {
        const info = await inspectPdfFile(incoming, {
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

        const allPages = Array.from({ length: info.pageCount }, (_, idx) => idx + 1)
        if (rangeInput.trim()) {
          try {
            const parsed = parsePageSelection(rangeInput, info.pageCount)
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
        const err = normalizePdfToImageError(cause)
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
    [rangeInput, resetOutputs, setTaskState, supersedeActiveTask],
  )

  const handleLoadSample = useCallback(async () => {
    const seq = supersedeActiveTask()
    resetOutputs()
    setErrorState(null)
    setCancelledMessage(false)

    const controller = new AbortController()
    abortRef.current = controller
    setTaskState("inspect")
    setProgress({ stage: "inspecting", current: 0, total: 1 })

    try {
      const sample = await createSamplePdfFile({ signal: controller.signal })
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setPdfFile(sample.file)
      setInspection(sample.inspection)
      setRangeInput("")
      setSelectionMode("all")
      setPickedPages(
        Array.from({ length: sample.inspection.pageCount }, (_, idx) => idx + 1),
      )
      setCheckboxGroup(0)
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizePdfToImageError(cause)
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
  }, [resetOutputs, setTaskState, supersedeActiveTask])

  // Receive cross-tool incoming transfer (must unwrap transfer.value!)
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
    resetOutputs()
    setCancelledMessage(false)
    setErrorState({ code: "notPdfFile" })
  })

  // Support global Ctrl+V file pasting (superseding any active task cleanly)
  usePasteFiles((files) => {
    if (files[0]) void loadPdfSource(files[0])
  })

  // Compute resolved selected pages + live range validation error
  const selectionResolution = useMemo(() => {
    if (!inspection) {
      return { pages: [] as number[], rangeError: null as PdfToImageErrorCode | null }
    }
    if (selectionMode === "all") {
      return {
        pages: Array.from({ length: inspection.pageCount }, (_, i) => i + 1),
        rangeError: null,
      }
    }
    if (selectionMode === "pick") {
      return {
        pages: [...pickedPages].sort((a, b) => a - b),
        rangeError: null,
      }
    }
    try {
      const pages = parsePageSelection(rangeInput, inspection.pageCount, { allowEmpty: true })
      return { pages, rangeError: null }
    } catch (cause) {
      const err = cause instanceof PdfToImageError ? cause.code : "invalidPageRange"
      return { pages: [] as number[], rangeError: err }
    }
  }, [inspection, pickedPages, rangeInput, selectionMode])

  const selectedPages = selectionResolution.pages
  const selectedPageSet = useMemo(() => new Set(selectedPages), [selectedPages])

  const applyQuickPages = useCallback(
    (nextPages: number[], nextMode: SelectionMode = "pick") => {
      if (!inspection) return
      const sorted = [...new Set(nextPages)]
        .filter((p) => p >= 1 && p <= inspection.pageCount)
        .sort((a, b) => a - b)
      setPickedPages(sorted)
      setRangeInput(formatPageSelection(sorted, inspection.pageCount))
      setSelectionMode(
        sorted.length === inspection.pageCount ? "all" : nextMode,
      )
      invalidateAllOutputs()
    },
    [inspection, invalidateAllOutputs],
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

  // Live single-page Canvas dimension preflight for Tab 1 (Page-by-Page HD)
  const livePagesPreflight = useMemo(() => {
    if (!inspection || selectedPages.length === 0) return null
    const byPage = new Map(inspection.pages.map((p) => [p.pageNumber, p]))
    let oversizedCount = 0
    let minRecommendedDpi: number = dpi
    try {
      for (const pageNumber of selectedPages) {
        const geo = byPage.get(pageNumber)
        if (!geo) continue
        const dim = planPageRenderDimensions(geo, {
          dpi,
          format,
          allowDownscale: true,
        })
        if (dim.downscaled) {
          oversizedCount += 1
          minRecommendedDpi = Math.min(minRecommendedDpi, dim.effectiveDpi)
        }
      }
      return {
        oversizedCount,
        minRecommendedDpi: Math.max(18, minRecommendedDpi),
      }
    } catch {
      return null
    }
  }, [dpi, format, inspection, selectedPages])

  // Live Canvas dimension preflight for Vertical Seamless Long Image
  const liveLongPlan = useMemo(() => {
    if (!inspection || selectedPages.length === 0) return null
    try {
      return planLongImageLayout(
        inspection.pages,
        selectedPages,
        {
          dpi,
          format,
          quality: qualityPct / 100,
          pageGap,
          padding,
          backgroundColor,
          allowDownscale,
        },
        false,
      )
    } catch {
      return null
    }
  }, [
    allowDownscale,
    backgroundColor,
    dpi,
    format,
    inspection,
    pageGap,
    padding,
    qualityPct,
    selectedPages,
  ])

  const handleRunPages = async () => {
    if (!pdfFile || !inspection || !selectedPages.length) return
    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)
    setPagesZipFile(null)

    const controller = new AbortController()
    abortRef.current = controller
    setTaskState("pages")
    setProgress({ stage: "rendering", current: 0, total: selectedPages.length, pageNumber: selectedPages[0] })

    try {
      const result = await renderPdfPagesToImages(
        pdfFile,
        {
          selectedPages,
          dpi,
          format,
          quality: qualityPct / 100,
          allowDownscale: pagesAllowDownscale,
          inspection,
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
      setPagesResult(result)
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizePdfToImageError(cause)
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

  const handleDownloadPagesZip = async () => {
    if (!pagesResult || !pagesResult.items.length || !pdfFile) return
    if (pagesZipFile) {
      triggerBrowserDownload(pagesZipFile)
      return
    }

    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)
    const controller = new AbortController()
    abortRef.current = controller
    setTaskState("zip-pages")

    try {
      const stem = `${sanitizeOutputStem(pdfFile.name, "document")}_${dpi}dpi_${pagesResult.items.length}pages`
      const zip = await createImagesZipFile(
        pagesResult.items.map((item) => item.file),
        stem,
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
      setPagesZipFile(zip)
      triggerBrowserDownload(zip)
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizePdfToImageError(cause)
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

  const handleRunLong = async () => {
    if (!pdfFile || !inspection || !selectedPages.length) return
    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)

    const controller = new AbortController()
    abortRef.current = controller
    setTaskState("long")
    setProgress({ stage: "rendering", current: 0, total: selectedPages.length, pageNumber: selectedPages[0] })

    try {
      const result = await renderPdfLongImage(
        pdfFile,
        {
          selectedPages,
          dpi,
          format,
          quality: qualityPct / 100,
          pageGap,
          padding,
          backgroundColor,
          allowDownscale,
          inspection,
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
      setLongResult(result)
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizePdfToImageError(cause)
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

  const handleRunExtract = async () => {
    if (!pdfFile || !inspection || !selectedPages.length) return
    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)
    setExtractZipFile(null)

    const controller = new AbortController()
    abortRef.current = controller
    setTaskState("extract")
    setProgress({ stage: "extracting", current: 0, total: 100 })

    try {
      const result = await extractImagesFromPdfFile(
        pdfFile,
        {
          selectedPages,
          deduplicateShared,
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
      setExtractResult(result)
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizePdfToImageError(cause)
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

  const handleDownloadExtractedZip = async () => {
    if (!extractResult || !extractResult.items.length || !pdfFile) return
    if (extractZipFile) {
      triggerBrowserDownload(extractZipFile)
      return
    }

    const seq = supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(false)
    const controller = new AbortController()
    abortRef.current = controller
    setTaskState("zip-extract")

    try {
      const stem = `${sanitizeOutputStem(pdfFile.name, "document")}_embedded_${extractResult.items.length}imgs`
      const zip = await createImagesZipFile(
        extractResult.items.map((item) => item.file),
        stem,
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
      setExtractZipFile(zip)
      triggerBrowserDownload(zip)
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizePdfToImageError(cause)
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
    resetOutputs()
    setPdfFile(null)
    setInspection(null)
    setPickedPages([])
    setRangeInput("")
    setSelectionMode("all")
    setErrorState(null)
    setCancelledMessage(false)
  }

  const renderProgressText = () => {
    if (!progress) return t("inspectingPdf")
    if (progress.stage === "inspecting") return t("inspectingPdf")
    if (progress.stage === "rendering") {
      return t("progressRendering")
        .replace("{page}", String(progress.pageNumber ?? progress.current))
        .replace("{current}", String(progress.current))
        .replace("{total}", String(progress.total))
    }
    if (progress.stage === "encoding") return t("progressEncoding")
    if (progress.stage === "extracting") {
      return t("progressExtracting").replace("{pct}", String(progress.current))
    }
    return t("progressZipping")
      .replace("{current}", String(progress.current))
      .replace("{total}", String(progress.total))
  }

  const activeErrorCopy = errorState ? resolveErrorCopy(t, errorState.code) : null
  const rangeValidationCopy = selectionResolution.rangeError
    ? resolveErrorCopy(t, selectionResolution.rangeError)
    : null

  const totalCheckboxGroups = inspection
    ? Math.max(1, Math.ceil(inspection.pageCount / CHECKBOX_PAGE_SIZE))
    : 1

  const canExecute = Boolean(pdfFile && inspection && selectedPages.length > 0 && !isRunning)

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-1 pb-10 sm:px-3">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <FileImage className="mt-0.5 h-7 w-7 shrink-0 text-md-primary" aria-hidden="true" />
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

      {/* PDF Dropzone & Document Summary */}
      <Card>
        <CardContent className="space-y-3 p-4 sm:p-5">
          <FileDropZone
            accept=".pdf,application/pdf"
            maxBytes={PDF_TO_IMAGE_LIMITS.inputBytes}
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
                      <div className="min-w-0">
                        <p className="truncate font-mono text-sm font-semibold text-md-on-surface">
                          {pdfFile.name}
                        </p>
                        <p className="mt-0.5 text-xs text-md-on-surface-variant">
                          {t("docSummary")
                            .replace("{pages}", String(inspection.pageCount))
                            .replace("{size}", formatByteSize(inspection.byteLength))
                            .replace("{images}", String(inspection.totalEmbeddedImageRefs))}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={browse}
                      >
                        <RefreshCw className="h-4 w-4" />
                        {t("replacePdf")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={handleClearPdf}
                      >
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
              onClick={() => void handleLoadSample()}
            >
              <Sparkles className="h-4 w-4" />
              {t("loadSample")}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Live Progress / Cancel Banner */}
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

      {/* Shared Page Selection Card (range input always enabled so `/` shortcut works at all times) */}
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
                      const all = Array.from({ length: inspection.pageCount }, (_, i) => i + 1)
                      setPickedPages(all)
                      setRangeInput("")
                    } else if (mode === "pick" && inspection && selectedPages.length > 0) {
                      setPickedPages(selectedPages)
                    }
                    invalidateAllOutputs()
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
                data-primary-input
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
                        const parsed = parsePageSelection(nextText, inspection.pageCount)
                        setPickedPages(parsed)
                      } catch {
                        // Validation banner handles invalid expression
                      }
                    }
                  }
                  invalidateAllOutputs()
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

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-8">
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
                            .replace("{dims}", dims)
                            .replace("{images}", String(geo.embeddedImageCount))}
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

      {/* Main Feature Tabs */}
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as ToolTabMode)}>
        <TabsList className="mb-4 flex flex-wrap h-auto">
          <TabsTrigger value="pages" className="gap-1.5">
            <FileImage className="h-4 w-4" />
            {t("tabPages")}
            <BusyTabIndicator busy={runningTask === "pages" || runningTask === "zip-pages"} />
          </TabsTrigger>
          <TabsTrigger value="long" className="gap-1.5">
            <Layers className="h-4 w-4" />
            {t("tabLong")}
            <BusyTabIndicator busy={runningTask === "long"} />
          </TabsTrigger>
          <TabsTrigger value="extract" className="gap-1.5">
            <Images className="h-4 w-4" />
            {t("tabExtract")}
            <BusyTabIndicator busy={runningTask === "extract" || runningTask === "zip-extract"} />
          </TabsTrigger>
        </TabsList>

        {/* ================================================================
            TAB 1: Page-by-Page High-Resolution Images
           ================================================================ */}
        <TabsContent value="pages" className="space-y-5">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{t("pagesSettingsTitle")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid gap-5 md:grid-cols-2">
                <div className="space-y-2">
                  <Label>{t("dpiLabel")}</Label>
                  <div>
                    <SegmentedControl
                      aria-label={t("dpiLabel")}
                      value={String(dpi)}
                      onValueChange={(val) => handleChangeDpi(Number(val) as PdfDpiPreset)}
                    >
                      {PDF_DPI_PRESETS.map((preset) => (
                        <SegmentedControlItem key={preset} value={String(preset)}>
                          {preset === 72 ? t("dpi72") : preset === 150 ? t("dpi150") : t("dpi300")}
                        </SegmentedControlItem>
                      ))}
                    </SegmentedControl>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>{t("formatLabel")}</Label>
                  <div>
                    <SegmentedControl
                      aria-label={t("formatLabel")}
                      value={format}
                      onValueChange={(val) => handleChangeFormat(val as PdfImageFormat)}
                    >
                      <SegmentedControlItem value="png">{t("formatPng")}</SegmentedControlItem>
                      <SegmentedControlItem value="jpeg">{t("formatJpeg")}</SegmentedControlItem>
                      <SegmentedControlItem value="webp">{t("formatWebp")}</SegmentedControlItem>
                    </SegmentedControl>
                  </div>
                </div>
              </div>

              {format === "png" ? (
                <p className="text-xs text-md-on-surface-variant">{t("qualityPngHint")}</p>
              ) : (
                <div className="max-w-md space-y-2">
                  <Label>
                    {t("qualityLabel").replace("{quality}", String(qualityPct))}
                  </Label>
                  <Slider
                    aria-label={t("qualityLabel").replace("{quality}", String(qualityPct))}
                    min={10}
                    max={100}
                    step={2}
                    value={[qualityPct]}
                    onValueChange={([next]) => handleChangeQuality(next ?? 90)}
                  />
                </div>
              )}

              {/* Controlled single-page downscale guard for large-format / poster / CAD pages */}
              <div className="space-y-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-4">
                {livePagesPreflight &&
                  livePagesPreflight.oversizedCount > 0 &&
                  !pagesAllowDownscale && (
                    <div
                      role="alert"
                      className="space-y-2.5 rounded-xl bg-md-error-container p-3.5 text-xs text-md-on-error-container"
                    >
                      <p className="font-semibold">{t("errorTitle_pageDimensionLimit")}</p>
                      <p className="leading-relaxed">{t("errorDesc_pageDimensionLimit")}</p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleChangePagesAllowDownscale(true)}
                      >
                        {t("enableDownscaleAction").replace(
                          "{dpi}",
                          String(livePagesPreflight.minRecommendedDpi),
                        )}
                      </Button>
                    </div>
                  )}

                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-0.5">
                    <Label htmlFor={`${baseId}-pages-downscale`} className="cursor-pointer text-sm">
                      {t("allowDownscaleLabel")}
                    </Label>
                    <p className="text-xs text-md-on-surface-variant">
                      {t("allowDownscaleHint")}
                    </p>
                  </div>
                  <Switch
                    id={`${baseId}-pages-downscale`}
                    checked={pagesAllowDownscale}
                    onCheckedChange={handleChangePagesAllowDownscale}
                  />
                </div>
              </div>

              <div>
                <Button
                  type="button"
                  disabled={!canExecute}
                  onClick={() => void handleRunPages()}
                >
                  <Play className="h-4 w-4" />
                  {t("runPages").replace("{count}", String(selectedPages.length))}
                </Button>
              </div>
            </CardContent>
          </Card>

          {pagesResult ? (
            <Card>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <CardTitle className="text-base">
                    {t("pagesResultTitle")
                      .replace("{count}", String(pagesResult.items.length))
                      .replace("{size}", formatByteSize(pagesResult.totalBytes))
                      .replace("{ms}", String(pagesResult.elapsedMs))}
                  </CardTitle>
                  {pagesResult.items.length > 1 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={isRunning}
                        onClick={() => void handleDownloadPagesZip()}
                      >
                        <Archive className="h-4 w-4" />
                        {runningTask === "zip-pages" ? t("packingZip") : t("downloadAllZip")}
                      </Button>
                      {pagesZipFile && (
                        <SendToMenu
                          value={pagesZipFile}
                          source={t("sendZipSource")}
                          filename={pagesZipFile.name}
                        />
                      )}
                    </div>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {pagesResult.items.map((item) => (
                    <RenderedPageCard
                      key={item.pageNumber}
                      item={item}
                      downloadLabel={t("downloadSingle")}
                      previewLabel={t("previewImage")}
                      downscaledText={
                        item.downscaled
                          ? t("downscaledBadge").replace("{dpi}", String(item.effectiveDpi))
                          : undefined
                      }
                      sendSource={t("sendPageSource").replace(
                        "{page}",
                        String(item.pageNumber),
                      )}
                      onPreview={(file, meta) => setPreviewTarget({ file, meta })}
                    />
                  ))}
                </div>
              </CardContent>
            </Card>
          ) : (
            <p className="rounded-2xl border border-dashed border-md-outline-variant p-8 text-center text-sm text-md-on-surface-variant">
              {t("pagesEmptyHint")}
            </p>
          )}
        </TabsContent>

        {/* ================================================================
            TAB 2: Multi-Page Seamless Vertical Long Image
           ================================================================ */}
        <TabsContent value="long" className="space-y-5">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{t("longSettingsTitle")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid gap-5 md:grid-cols-2">
                <div className="space-y-2">
                  <Label>{t("dpiLabel")}</Label>
                  <div>
                    <SegmentedControl
                      aria-label={t("dpiLabel")}
                      value={String(dpi)}
                      onValueChange={(val) => handleChangeDpi(Number(val) as PdfDpiPreset)}
                    >
                      {PDF_DPI_PRESETS.map((preset) => (
                        <SegmentedControlItem key={preset} value={String(preset)}>
                          {preset === 72 ? t("dpi72") : preset === 150 ? t("dpi150") : t("dpi300")}
                        </SegmentedControlItem>
                      ))}
                    </SegmentedControl>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>{t("formatLabel")}</Label>
                  <div>
                    <SegmentedControl
                      aria-label={t("formatLabel")}
                      value={format}
                      onValueChange={(val) => handleChangeFormat(val as PdfImageFormat)}
                    >
                      <SegmentedControlItem value="png">{t("formatPng")}</SegmentedControlItem>
                      <SegmentedControlItem value="jpeg">{t("formatJpeg")}</SegmentedControlItem>
                      <SegmentedControlItem value="webp">{t("formatWebp")}</SegmentedControlItem>
                    </SegmentedControl>
                  </div>
                </div>
              </div>

              {format !== "png" && (
                <div className="max-w-md space-y-2">
                  <Label>
                    {t("qualityLabel").replace("{quality}", String(qualityPct))}
                  </Label>
                  <Slider
                    aria-label={t("qualityLabel").replace("{quality}", String(qualityPct))}
                    min={10}
                    max={100}
                    step={2}
                    value={[qualityPct]}
                    onValueChange={([next]) => handleChangeQuality(next ?? 90)}
                  />
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-2">
                  <Label htmlFor={`${baseId}-gap`}>{t("pageGapLabel")}</Label>
                  <NumberInput
                    id={`${baseId}-gap`}
                    min={0}
                    max={200}
                    value={pageGap}
                    onValueChange={handleChangePageGap}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor={`${baseId}-padding`}>{t("paddingLabel")}</Label>
                  <NumberInput
                    id={`${baseId}-padding`}
                    min={0}
                    max={200}
                    value={padding}
                    onValueChange={handleChangePadding}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor={`${baseId}-bg`}>{t("backgroundColorLabel")}</Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      id={`${baseId}-bg`}
                      type="color"
                      value={backgroundColor}
                      onChange={(e) => handleChangeBackgroundColor(e.target.value)}
                      className="h-10 w-12 cursor-pointer rounded-md border border-md-outline-variant bg-[var(--md-sys-color-surface)] p-1"
                    />
                    <span className="font-mono text-xs uppercase text-md-on-surface-variant">
                      {backgroundColor}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {BG_PRESETS.map((preset) => (
                  <Button
                    key={preset.hex}
                    type="button"
                    size="sm"
                    variant={
                      backgroundColor.toLowerCase() === preset.hex ? "default" : "outline"
                    }
                    onClick={() => handleChangeBackgroundColor(preset.hex)}
                  >
                    {t(preset.labelKey)}
                  </Button>
                ))}
              </div>

              {/* Critical Canvas Defense Boundary Preflight Card */}
              {liveLongPlan && (
                <div className="space-y-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-md-on-surface">
                      {t("budgetCardTitle")}
                    </span>
                    {!liveLongPlan.exceedsBudget || allowDownscale ? (
                      <Badge variant="secondary" className="gap-1">
                        <CheckCircle2 className="h-3.5 w-3.5 text-md-primary" />
                        {t("budgetOkBadge")}
                      </Badge>
                    ) : (
                      <Badge variant="destructive" className="gap-1">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        {t("budgetExceededTitle")}
                      </Badge>
                    )}
                  </div>

                  <div className="space-y-1 text-xs text-md-on-surface-variant">
                    <p className="font-mono text-md-on-surface">
                      {t("projectedDimensions")
                        .replace("{width}", String(liveLongPlan.width))
                        .replace("{height}", String(liveLongPlan.height))
                        .replace(
                          "{mp}",
                          (liveLongPlan.totalPixels / 1_000_000).toFixed(2),
                        )}
                    </p>
                    {liveLongPlan.downscaled && (
                      <p className="font-mono">
                        {t("naturalDimensions")
                          .replace("{width}", String(liveLongPlan.naturalWidth))
                          .replace("{height}", String(liveLongPlan.naturalHeight))
                          .replace(
                            "{mp}",
                            (liveLongPlan.naturalTotalPixels / 1_000_000).toFixed(2),
                          )}
                      </p>
                    )}
                    <p>
                      {t("canvasLimitsNote")
                        .replace("{maxEdge}", String(liveLongPlan.maxEdgeLimit))
                        .replace(
                          "{maxMp}",
                          String(Math.round(liveLongPlan.maxPixelsLimit / 1_000_000)),
                        )}
                    </p>
                  </div>

                  {liveLongPlan.exceedsBudget && !allowDownscale && (
                    <div
                      role="alert"
                      className="space-y-2.5 rounded-xl bg-md-error-container p-3.5 text-xs text-md-on-error-container"
                    >
                      <p className="font-semibold">{t("budgetExceededTitle")}</p>
                      <p className="leading-relaxed">
                        {liveLongPlan.exceedsMaxEdge
                          ? t("budgetExceededEdgeDesc")
                              .replace("{width}", String(liveLongPlan.naturalWidth))
                              .replace("{height}", String(liveLongPlan.naturalHeight))
                              .replace("{maxEdge}", String(liveLongPlan.maxEdgeLimit))
                              .replace("{recDpi}", String(liveLongPlan.recommendedDpi))
                          : t("budgetExceededMpDesc")
                              .replace(
                                "{mp}",
                                (liveLongPlan.naturalTotalPixels / 1_000_000).toFixed(1),
                              )
                              .replace(
                                "{maxMp}",
                                String(Math.round(liveLongPlan.maxPixelsLimit / 1_000_000)),
                              )
                              .replace("{recDpi}", String(liveLongPlan.recommendedDpi))}
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleChangeAllowDownscale(true)}
                      >
                        {t("enableDownscaleAction").replace(
                          "{dpi}",
                          String(liveLongPlan.recommendedDpi),
                        )}
                      </Button>
                    </div>
                  )}

                  <div className="flex items-start justify-between gap-3 pt-1">
                    <div className="space-y-0.5">
                      <Label htmlFor={`${baseId}-downscale`} className="cursor-pointer text-sm">
                        {t("allowDownscaleLabel")}
                      </Label>
                      <p className="text-xs text-md-on-surface-variant">
                        {t("allowDownscaleHint")}
                      </p>
                    </div>
                    <Switch
                      id={`${baseId}-downscale`}
                      checked={allowDownscale}
                      onCheckedChange={handleChangeAllowDownscale}
                    />
                  </div>
                </div>
              )}

              <div>
                <Button
                  type="button"
                  disabled={!canExecute}
                  onClick={() => void handleRunLong()}
                >
                  <Play className="h-4 w-4" />
                  {t("runLong").replace("{count}", String(selectedPages.length))}
                </Button>
              </div>
            </CardContent>
          </Card>

          {longResult ? (
            <Card>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <CardTitle className="text-base">
                    {t("longResultTitle")
                      .replace("{width}", String(longResult.plan.width))
                      .replace("{height}", String(longResult.plan.height))
                      .replace("{size}", formatByteSize(longResult.file.size))
                      .replace("{ms}", String(longResult.elapsedMs))}
                  </CardTitle>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setPreviewTarget({
                          file: longResult.file,
                          meta: `${longResult.plan.width} × ${longResult.plan.height} px · ${formatByteSize(longResult.file.size)}`,
                        })
                      }
                    >
                      <Eye className="h-4 w-4" />
                      {t("previewImage")}
                    </Button>
                    <FileDownloadButton
                      file={longResult.file}
                      label={t("downloadLong")}
                      variant="default"
                    />
                    <SendToMenu
                      value={longResult.file}
                      source={t("sendLongSource")}
                      filename={longResult.file.name}
                    />
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                {longResult.plan.downscaled && (
                  <p className="rounded-xl bg-md-tertiary-container px-3.5 py-2.5 text-xs text-md-on-tertiary-container">
                    {t("longDownscaledNotice")
                      .replace("{dpi}", String(longResult.plan.effectiveDpi))
                      .replace("{natW}", String(longResult.plan.naturalWidth))
                      .replace("{natH}", String(longResult.plan.naturalHeight))}
                  </p>
                )}

                <div className="max-h-[36rem] overflow-auto rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-4">
                  {longResultUrl && (
                    <img
                      src={longResultUrl}
                      alt={longResult.file.name}
                      className="mx-auto max-w-full rounded-lg shadow-sm"
                    />
                  )}
                </div>
              </CardContent>
            </Card>
          ) : (
            <p className="rounded-2xl border border-dashed border-md-outline-variant p-8 text-center text-sm text-md-on-surface-variant">
              {t("longEmptyHint")}
            </p>
          )}
        </TabsContent>

        {/* ================================================================
            TAB 3: PDF Embedded Original Image Extractor
           ================================================================ */}
        <TabsContent value="extract" className="space-y-5">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{t("extractSettingsTitle")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="flex items-start justify-between gap-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-4">
                <div className="space-y-0.5">
                  <Label htmlFor={`${baseId}-dedup`} className="cursor-pointer text-sm">
                    {t("deduplicateLabel")}
                  </Label>
                  <p className="text-xs text-md-on-surface-variant">{t("deduplicateHint")}</p>
                </div>
                <Switch
                  id={`${baseId}-dedup`}
                  checked={deduplicateShared}
                  onCheckedChange={handleChangeDeduplicateShared}
                />
              </div>

              <div>
                <Button
                  type="button"
                  disabled={!canExecute}
                  onClick={() => void handleRunExtract()}
                >
                  <Play className="h-4 w-4" />
                  {t("runExtract").replace("{count}", String(selectedPages.length))}
                </Button>
              </div>
            </CardContent>
          </Card>

          {extractResult ? (
            extractResult.items.length === 0 ? (
              <Card>
                <CardContent className="flex flex-col items-center justify-center gap-3 p-8 text-center">
                  <Images className="h-10 w-10 text-md-on-surface-variant" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-md-on-surface">
                    {t("zeroImagesTitle")}
                  </h2>
                  <p className="max-w-xl text-xs leading-relaxed text-md-on-surface-variant">
                    {t("zeroImagesDesc")}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setActiveTab("pages")}
                  >
                    <FileImage className="h-4 w-4" />
                    {t("switchToPagesAction")}
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <CardTitle className="text-base">
                      {t("extractResultTitle")
                        .replace("{count}", String(extractResult.items.length))
                        .replace("{size}", formatByteSize(extractResult.totalBytes))
                        .replace("{ms}", String(extractResult.elapsedMs))}
                    </CardTitle>
                    {extractResult.items.length > 1 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          disabled={isRunning}
                          onClick={() => void handleDownloadExtractedZip()}
                        >
                          <Archive className="h-4 w-4" />
                          {runningTask === "zip-extract" ? t("packingZip") : t("downloadAllZip")}
                        </Button>
                        {extractZipFile && (
                          <SendToMenu
                            value={extractZipFile}
                            source={t("sendExtractedZipSource")}
                            filename={extractZipFile.name}
                          />
                        )}
                      </div>
                    )}
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {extractResult.items.map((item) => {
                      const pageText =
                        item.pages.length > 1
                          ? t("belongsToPages").replace(
                              "{pages}",
                              formatPageSelection(item.pages) || item.pages.join(", "),
                            )
                          : t("belongsToPage").replace("{page}", String(item.pageNumber))

                      return (
                        <ExtractedImageCard
                          key={`${item.index}-${item.fileName}`}
                          item={item}
                          pageLabel={pageText}
                          modeBadge={
                            item.losslessDirect
                              ? t("losslessDirectBadge")
                              : t("losslessPngBadge")
                          }
                          alphaBadge={item.hasAlpha ? t("alphaBadge") : undefined}
                          downloadLabel={t("downloadSingle")}
                          previewLabel={t("previewImage")}
                          sendSource={t("sendExtractedItemSource").replace(
                            "{index}",
                            String(item.index),
                          )}
                          onPreview={(file, meta) => setPreviewTarget({ file, meta })}
                        />
                      )
                    })}
                  </div>
                </CardContent>
              </Card>
            )
          ) : (
            <p className="rounded-2xl border border-dashed border-md-outline-variant p-8 text-center text-sm text-md-on-surface-variant">
              {t("extractEmptyHint")}
            </p>
          )}
        </TabsContent>
      </Tabs>

      {/* HD Preview Modal */}
      <Dialog
        open={Boolean(previewTarget)}
        onOpenChange={(open) => {
          if (!open) setPreviewTarget(null)
        }}
      >
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle className="break-all font-mono text-sm">
              {t("previewModalTitle").replace("{name}", previewTarget?.file.name ?? "")}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {previewTarget?.meta ?? ""}
            </DialogDescription>
          </DialogHeader>
          {previewTarget && (
            <div className="space-y-4">
              <div className="flex max-h-[65dvh] items-center justify-center overflow-auto rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
                {previewUrl && (
                  <img
                    src={previewUrl}
                    alt={previewTarget.file.name}
                    className="max-h-full max-w-full object-contain"
                  />
                )}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <FileDownloadButton
                  file={previewTarget.file}
                  label={t("downloadSingle")}
                  variant="default"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setPreviewTarget(null)}
                >
                  {t("closePreview")}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
