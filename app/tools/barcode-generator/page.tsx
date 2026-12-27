"use client"

import type React from "react"
import Link from "next/link"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  ArrowLeftRight,
  Barcode as BarcodeIcon,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  FileSpreadsheet,
  Grid2X2,
  ImageDown,
  Loader2,
  Package,
  Printer,
  QrCode,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
  XCircle,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import { downloadBlob } from "@/lib/object-url"
import { transferText } from "@/lib/tool-transfer"
import { zhBarcodeGenerator } from "@/lib/translations/zh-namespaces/barcodeGenerator"
import {
  BARCODE_FORMATS,
  BARCODE_LIMITS,
  BATCH_SAMPLE_CODE128_TEXT,
  BATCH_SAMPLE_TEXT,
  BarcodeToolError,
  DEFAULT_BARCODE_STYLE,
  analyzeBarcodeCompliance,
  buildA4PageSvg,
  buildA4PrintableHtml,
  evaluateBatchRows,
  extractBatchRowsFromCsv,
  formatBytesCompact,
  generateBarcode,
  getA4GridConfig,
  getBarcodeFormatSpec,
  normalizeAndValidateBarcodeValue,
  paginateBatchItemsForA4,
  parseBatchCsvTable,
  parseBatchTextLines,
  sanitizeBarcodeFilename,
  type A4LabelColumns,
  type BarcodeErrorCode,
  type BarcodeFormatGroup,
  type BarcodeFormatId,
  type BarcodeRenderResult,
  type BarcodeScaleFactor,
  type BarcodeStyleOptions,
  type BarcodeSvgModel,
  type BarcodeTextAlign,
  type BarcodeTextPosition,
  type BatchEvaluatedItem,
  type ParsedCsvTable,
} from "@/lib/barcode-generator-tools"
import {
  buildBatchPngZipFile,
  buildBatchSvgZipFile,
  rasterizeBarcodeSvgToPng,
  type BarcodePngExportResult,
  type BarcodeZipExportResult,
} from "@/lib/barcode-generator-client"

const SURFACE_CARD =
  "rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)]"

const FORMAT_GROUPS: readonly BarcodeFormatGroup[] = ["general", "retail", "logistics", "specialty"]
const QUICK_PRESET_FORMATS: readonly BarcodeFormatId[] = ["CODE128", "EAN13", "ISBN13", "UPC", "ITF14", "CODE39"]
const SCALE_FACTORS: readonly BarcodeScaleFactor[] = [1, 2, 3, 4]
const A4_COLUMN_OPTIONS: readonly A4LabelColumns[] = [2, 3, 4]

type MainTab = "single" | "batch"
type BatchSourceMode = "lines" | "csv"
type BatchFilterMode = "all" | "valid" | "invalid"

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

/**
 * Pure React JSX SVG renderer for BarcodeSvgModel — zero dangerouslySetInnerHTML.
 */
function BarcodeSvgPreview({
  model,
  className,
  ariaLabel,
}: {
  model: BarcodeSvgModel
  className?: string
  ariaLabel?: string
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${model.width} ${model.height}`}
      role="img"
      aria-label={ariaLabel}
      className={className}
    >
      <rect x={0} y={0} width={model.width} height={model.height} fill={model.background} />
      {model.groups.map((group, gIdx) => (
        <g key={gIdx} transform={`translate(${group.x}, ${group.y})`} fill={group.fill}>
          {group.rects.map((rect, rIdx) => (
            <rect key={rIdx} x={rect.x} y={rect.y} width={rect.width} height={rect.height} />
          ))}
          {group.text && group.text.value ? (
            <text
              x={group.text.x}
              y={group.text.y}
              fontFamily={group.text.fontFamily}
              fontSize={group.text.fontSize}
              textAnchor={group.text.textAnchor}
            >
              {group.text.value}
            </text>
          ) : null}
        </g>
      ))}
    </svg>
  )
}

export default function BarcodeGeneratorPage() {
  const tRaw = useTranslations("barcodeGenerator", zhBarcodeGenerator)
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

  // Main state
  const [activeTab, setActiveTab] = useState<MainTab>("single")
  const [format, setFormat] = useState<BarcodeFormatId>("CODE128")
  const [singleValue, setSingleValue] = useState<string>(getBarcodeFormatSpec("CODE128").sample)
  const [style, setStyle] = useState<BarcodeStyleOptions>(DEFAULT_BARCODE_STYLE)

  // Single export state
  const [pngScale, setPngScale] = useState<BarcodeScaleFactor>(2)
  const [pngExporting, setPngExporting] = useState(false)
  const [singlePngResult, setSinglePngResult] = useState<BarcodePngExportResult | null>(null)
  const [singleExportError, setSingleExportError] = useState<{ code: BarcodeErrorCode; details?: Record<string, string | number> } | null>(null)
  const [copiedSvg, setCopiedSvg] = useState(false)

  // Batch state
  const [batchMode, setBatchMode] = useState<BatchSourceMode>("lines")
  const [batchText, setBatchText] = useState<string>(BATCH_SAMPLE_CODE128_TEXT)
  const [csvFilename, setCsvFilename] = useState<string | null>(null)
  const [csvTable, setCsvTable] = useState<ParsedCsvTable | null>(null)
  const [csvHasHeader, setCsvHasHeader] = useState<boolean>(true)
  const [csvValueCol, setCsvValueCol] = useState<number>(0)
  const [csvLabelCol, setCsvLabelCol] = useState<number>(-1)
  const [isDraggingCsv, setIsDraggingCsv] = useState(false)
  const [batchFilter, setBatchFilter] = useState<BatchFilterMode>("all")

  // Batch ZIP export state
  const [batchPngScale, setBatchPngScale] = useState<BarcodeScaleFactor>(2)
  const [zipBuilding, setZipBuilding] = useState(false)
  const [zipProgress, setZipProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 })
  const [batchZipResult, setBatchZipResult] = useState<BarcodeZipExportResult | null>(null)
  const [batchExportError, setBatchExportError] = useState<{ code: BarcodeErrorCode; details?: Record<string, string | number> } | null>(null)

  // A4 print state
  const [a4Columns, setA4Columns] = useState<A4LabelColumns>(3)
  const [a4ShowCutGuides, setA4ShowCutGuides] = useState<boolean>(true)
  const [a4PageIndex, setA4PageIndex] = useState<number>(0)

  // Concurrency & race-condition guards
  const csvInputRef = useRef<HTMLInputElement>(null)
  const copyTimerRef = useRef<number | null>(null)
  const pngSeqRef = useRef(0)
  const pngAbortRef = useRef<AbortController | null>(null)
  const zipSeqRef = useRef(0)
  const zipAbortRef = useRef<AbortController | null>(null)
  const incomingSeqRef = useRef(0)
  const printCleanupRef = useRef<(() => void) | null>(null)

  const formatSpec = useMemo(() => getBarcodeFormatSpec(format), [format])
  const compliance = useMemo(() => analyzeBarcodeCompliance(style), [style])

  // Invalidate stale single PNG & batch ZIP exports whenever inputs/options change
  const invalidateSinglePng = useCallback(() => {
    pngSeqRef.current += 1
    pngAbortRef.current?.abort()
    pngAbortRef.current = null
    setPngExporting(false)
    setSinglePngResult(null)
    setSingleExportError(null)
  }, [])

  const invalidateBatchZip = useCallback(() => {
    zipSeqRef.current += 1
    zipAbortRef.current?.abort()
    zipAbortRef.current = null
    setZipBuilding(false)
    setZipProgress({ done: 0, total: 0 })
    setBatchZipResult(null)
    setBatchExportError(null)
  }, [])

  const invalidateAllExports = useCallback(() => {
    invalidateSinglePng()
    invalidateBatchZip()
  }, [invalidateSinglePng, invalidateBatchZip])

  // Cleanup on unmount
  useEffect(() => {
    const pngSeq = pngSeqRef
    const zipSeq = zipSeqRef
    const incomingSeq = incomingSeqRef
    const pngAbort = pngAbortRef
    const zipAbort = zipAbortRef
    const copyTimer = copyTimerRef
    const printCleanup = printCleanupRef

    return () => {
      pngSeq.current += 1
      zipSeq.current += 1
      incomingSeq.current += 1
      pngAbort.current?.abort()
      zipAbort.current?.abort()
      if (copyTimer.current) window.clearTimeout(copyTimer.current)
      printCleanup.current?.()
      document.body.classList.remove("barcode-print-mode")
    }
  }, [])

  // Update helpers that always invalidate stale exports
  const updateFormat = useCallback(
    (nextFormat: BarcodeFormatId, loadSampleIfEmpty = false) => {
      invalidateAllExports()
      setFormat(nextFormat)
      if (loadSampleIfEmpty && !singleValue.trim()) {
        setSingleValue(getBarcodeFormatSpec(nextFormat).sample)
      }
    },
    [invalidateAllExports, singleValue],
  )

  const updateSingleValue = useCallback(
    (nextValue: string) => {
      invalidateSinglePng()
      setSingleValue(nextValue)
    },
    [invalidateSinglePng],
  )

  const updateStyle = useCallback(
    (patch: Partial<BarcodeStyleOptions>) => {
      invalidateAllExports()
      setStyle((prev) => ({ ...prev, ...patch }))
    },
    [invalidateAllExports],
  )

  const updateBatchText = useCallback(
    (nextText: string) => {
      invalidateBatchZip()
      setBatchText(nextText)
    },
    [invalidateBatchZip],
  )

  // CSV file loader with size guard and race-safe async read
  const loadCsvFile = useCallback(
    (file: File, fromIncoming = false) => {
      if (file.size > BARCODE_LIMITS.maxCsvBytes) {
        toast({ title: t("err_csvTooLarge"), variant: "destructive" })
        return
      }

      const seq = ++incomingSeqRef.current
      readBlobText(file)
        .then((text) => {
          if (incomingSeqRef.current !== seq) return
          const isCsvLike =
            /\.csv$/i.test(file.name) ||
            file.type.includes("csv") ||
            file.type.includes("spreadsheet")
          const nonEmptyLines = text.split(/\r?\n/).filter((l) => l.trim().length > 0)

          if (fromIncoming && !isCsvLike && nonEmptyLines.length <= 1) {
            invalidateSinglePng()
            setSingleValue(nonEmptyLines[0]?.trim() ?? "")
            setActiveTab("single")
            toast({ title: t("incomingSingleLoaded") })
            return
          }

          invalidateBatchZip()
          setActiveTab("batch")

          if (isCsvLike) {
            const parsed = parseBatchCsvTable(text)
            setCsvFilename(file.name)
            setCsvTable(parsed)
            setCsvHasHeader(parsed.suggestedHasHeader)
            setCsvValueCol(parsed.suggestedValueCol)
            setCsvLabelCol(parsed.suggestedLabelCol)
            setBatchMode("csv")
            setA4PageIndex(0)
            if (fromIncoming) {
              toast({ title: t("incomingCsvLoaded", { name: file.name }) })
            }
          } else {
            setBatchText(text)
            setBatchMode("lines")
            setA4PageIndex(0)
            if (fromIncoming) {
              toast({ title: t("incomingBatchLoaded") })
            }
          }
        })
        .catch(() => {
          if (incomingSeqRef.current !== seq) return
          toast({ title: t("incomingReadFailed"), variant: "destructive" })
        })
    },
    [invalidateBatchZip, invalidateSinglePng, t, toast],
  )

  // Incoming transfer from other tools (MUST unwrap transfer.value)
  useIncomingInput((transfer) => {
    const payload = transfer.value
    if (payload instanceof File) {
      loadCsvFile(payload, true)
      return
    }
    if (payload instanceof Blob) {
      const wrapped = new File([payload], "incoming.csv", {
        type: payload.type || "text/plain",
      })
      loadCsvFile(wrapped, true)
      return
    }
    const text = transferText(payload)
    if (text === null) return
    const nonEmptyLines = text.split(/\r?\n/).filter((line) => line.trim().length > 0)
    if (nonEmptyLines.length === 0) return

    if (nonEmptyLines.length > 1) {
      invalidateBatchZip()
      setBatchMode("lines")
      setBatchText(text)
      setActiveTab("batch")
      setA4PageIndex(0)
      toast({ title: t("incomingBatchLoaded") })
    } else {
      invalidateSinglePng()
      setSingleValue(nonEmptyLines[0].trim())
      setActiveTab("single")
      toast({ title: t("incomingSingleLoaded") })
    }
  })

  // Single barcode live validation & render
  const singleValidation = useMemo(
    () => normalizeAndValidateBarcodeValue(format, singleValue),
    [format, singleValue],
  )

  const singleRender: { result: BarcodeRenderResult | null; errorCode: BarcodeErrorCode | null } = useMemo(() => {
    if (!singleValidation.valid) {
      return { result: null, errorCode: singleValidation.errorCode }
    }
    try {
      return { result: generateBarcode(format, singleValue, style), errorCode: null }
    } catch (err) {
      return {
        result: null,
        errorCode: err instanceof BarcodeToolError ? err.code : "encodeFailed",
      }
    }
  }, [format, singleValidation, singleValue, style])

  const singleSvgFile = useMemo(() => {
    if (!singleRender.result) return null
    const base = sanitizeBarcodeFilename(singleRender.result.validation.encodedValue, "barcode")
    return new File([singleRender.result.svg], `${base}.svg`, { type: "image/svg+xml" })
  }, [singleRender.result])

  // Batch evaluation
  const batchEvaluation = useMemo(() => {
    try {
      if (batchMode === "csv") {
        if (!csvTable || csvTable.rows.length === 0) {
          return { evaluation: null, error: null as BarcodeToolError | null }
        }
        const rows = extractBatchRowsFromCsv(csvTable, {
          hasHeader: csvHasHeader,
          valueCol: csvValueCol,
          labelCol: csvLabelCol,
        })
        if (rows.length === 0) {
          return { evaluation: null, error: null }
        }
        return { evaluation: evaluateBatchRows(rows, format, style), error: null }
      }

      const rows = parseBatchTextLines(batchText)
      if (rows.length === 0) {
        return { evaluation: null, error: null }
      }
      return { evaluation: evaluateBatchRows(rows, format, style), error: null }
    } catch (err) {
      return {
        evaluation: null,
        error: err instanceof BarcodeToolError ? err : new BarcodeToolError("encodeFailed"),
      }
    }
  }, [batchMode, batchText, csvHasHeader, csvLabelCol, csvTable, csvValueCol, format, style])

  const filteredBatchItems = useMemo(() => {
    const items = batchEvaluation.evaluation?.items ?? []
    if (batchFilter === "valid") return items.filter((item) => item.validation.valid && item.rendered)
    if (batchFilter === "invalid") return items.filter((item) => !item.validation.valid || !item.rendered)
    return items
  }, [batchEvaluation.evaluation, batchFilter])

  // A4 pages
  const a4Pages = useMemo(
    () => paginateBatchItemsForA4(batchEvaluation.evaluation?.validItems ?? [], a4Columns),
    [a4Columns, batchEvaluation.evaluation],
  )
  const clampedA4PageIndex = a4Pages.length === 0 ? 0 : Math.min(a4PageIndex, a4Pages.length - 1)
  const currentA4PageItems = a4Pages[clampedA4PageIndex] ?? []
  const a4GridConfig = useMemo(() => getA4GridConfig(a4Columns), [a4Columns])

  // Handlers: Single actions
  const handleDownloadSvg = () => {
    if (!singleRender.result || !singleSvgFile) return
    downloadBlob(singleSvgFile, singleSvgFile.name)
  }

  const handleCopySvg = () => {
    if (!singleRender.result) return
    void copyTextToClipboard(singleRender.result.svg).then((ok) => {
      if (!ok) return
      setCopiedSvg(true)
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopiedSvg(false), 2000)
      toast({ title: t("svgCopied") })
    })
  }

  const handleExportSinglePng = async () => {
    if (!singleRender.result) return
    const seq = ++pngSeqRef.current
    pngAbortRef.current?.abort()
    const controller = new AbortController()
    pngAbortRef.current = controller

    setPngExporting(true)
    setSingleExportError(null)
    setSinglePngResult(null)

    try {
      const base = sanitizeBarcodeFilename(singleRender.result.validation.encodedValue, "barcode")
      const result = await rasterizeBarcodeSvgToPng(
        singleRender.result.svg,
        singleRender.result.width,
        singleRender.result.height,
        pngScale,
        base,
        controller.signal,
      )
      if (pngSeqRef.current !== seq) return
      setSinglePngResult(result)
      downloadBlob(result.blob, result.file.name)
    } catch (err) {
      if (pngSeqRef.current !== seq) return
      if (err instanceof BarcodeToolError) {
        if (err.code !== "cancelled") {
          setSingleExportError({ code: err.code, details: err.details })
        }
      } else {
        setSingleExportError({ code: "encodeFailed" })
      }
    } finally {
      if (pngSeqRef.current === seq) {
        setPngExporting(false)
        if (pngAbortRef.current === controller) {
          pngAbortRef.current = null
        }
      }
    }
  }

  const handleCancelSinglePng = () => {
    pngSeqRef.current += 1
    pngAbortRef.current?.abort()
    pngAbortRef.current = null
    setPngExporting(false)
    toast({ title: t("taskCancelled") })
  }

  // Handlers: Batch ZIP export
  const handleBuildBatchZip = async (kind: "svg" | "png") => {
    const items = batchEvaluation.evaluation?.items ?? []
    if (!items.some((item) => item.validation.valid && item.rendered)) {
      setBatchExportError({ code: "batchEmpty" })
      return
    }

    const seq = ++zipSeqRef.current
    zipAbortRef.current?.abort()
    const controller = new AbortController()
    zipAbortRef.current = controller

    setZipBuilding(true)
    setBatchExportError(null)
    setBatchZipResult(null)
    setZipProgress({ done: 0, total: items.length })

    try {
      const onProgress = (done: number, total: number) => {
        if (zipSeqRef.current !== seq) return
        setZipProgress({ done, total })
      }

      const result =
        kind === "svg"
          ? await buildBatchSvgZipFile(items, format, { signal: controller.signal, onProgress })
          : await buildBatchPngZipFile(items, format, batchPngScale, {
              signal: controller.signal,
              onProgress,
            })

      if (zipSeqRef.current !== seq) return
      setBatchZipResult(result)
      downloadBlob(result.file, result.file.name)
    } catch (err) {
      if (zipSeqRef.current !== seq) return
      if (err instanceof BarcodeToolError) {
        if (err.code !== "cancelled") {
          setBatchExportError({ code: err.code, details: err.details })
        }
      } else {
        setBatchExportError({ code: "encodeFailed" })
      }
    } finally {
      if (zipSeqRef.current === seq) {
        setZipBuilding(false)
        if (zipAbortRef.current === controller) {
          zipAbortRef.current = null
        }
      }
    }
  }

  const handleCancelBatchZip = () => {
    zipSeqRef.current += 1
    zipAbortRef.current?.abort()
    zipAbortRef.current = null
    setZipBuilding(false)
    toast({ title: t("taskCancelled") })
  }

  // Handlers: A4 Print & Export
  const handlePrintA4 = () => {
    if (a4Pages.length === 0) return
    printCleanupRef.current?.()
    document.body.classList.add("barcode-print-mode")

    const mql = typeof window.matchMedia === "function" ? window.matchMedia("print") : null
    const onMediaChange = (event: MediaQueryListEvent) => {
      if (!event.matches) cleanup()
    }
    const onWindowFocus = () => {
      cleanup()
    }

    const cleanup = () => {
      document.body.classList.remove("barcode-print-mode")
      window.removeEventListener("afterprint", cleanup)
      window.removeEventListener("focus", onWindowFocus)
      mql?.removeEventListener?.("change", onMediaChange)
      if (printCleanupRef.current === cleanup) {
        printCleanupRef.current = null
      }
    }

    printCleanupRef.current = cleanup
    window.addEventListener("afterprint", cleanup, { once: true })
    mql?.addEventListener?.("change", onMediaChange)
    window.print()
    // If print preview is non-blocking and steals focus, returning focus to the window also restores screen mode.
    window.addEventListener("focus", onWindowFocus, { once: true })
  }

  const handleDownloadA4Html = () => {
    const validItems = batchEvaluation.evaluation?.validItems ?? []
    if (validItems.length === 0) return
    const html = buildA4PrintableHtml(validItems, a4Columns, {
      title: `A4 Barcode Labels (${format})`,
      showCutGuides: a4ShowCutGuides,
    })
    const blob = new Blob([html], { type: "text/html;charset=utf-8" })
    downloadBlob(blob, `barcodes-a4-${format.toLowerCase()}-${a4Columns}col.html`)
  }

  const handleDownloadCurrentA4Svg = () => {
    if (currentA4PageItems.length === 0) return
    const svg = buildA4PageSvg(currentA4PageItems, a4Columns, a4ShowCutGuides)
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" })
    downloadBlob(blob, `barcodes-a4-${format.toLowerCase()}-p${clampedA4PageIndex + 1}.svg`)
  }

  const handleCsvFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    loadCsvFile(file, false)
  }

  const handleCsvDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setIsDraggingCsv(false)
    const file = e.dataTransfer.files?.[0]
    if (!file) return
    loadCsvFile(file, false)
  }

  const formatValidationError = (item: Pick<BatchEvaluatedItem, "validation">) => {
    if (item.validation.valid) return ""
    return t(`err_${item.validation.errorCode}`, {
      expected: item.validation.expectedCheckDigit ?? "",
      actual: item.validation.actualCheckDigit ?? "",
    })
  }

  return (
    <div className="container mx-auto max-w-6xl px-3 py-4 sm:px-4">
      <div className="barcode-screen-only">
        {/* Header */}
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="flex items-center gap-2.5 text-2xl font-bold text-[var(--md-sys-color-on-surface)] sm:text-3xl">
              <BarcodeIcon className="h-7 w-7 shrink-0 text-[var(--md-sys-color-primary)]" />
              <span>{t("title")}</span>
            </h1>
            <p className="mt-1.5 max-w-3xl text-sm text-[var(--md-sys-color-on-surface-variant)]">
              {t("subtitle")}
            </p>
          </div>
          <Link
            href="/tools/qrcode"
            className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-full border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-3.5 py-1.5 text-xs font-medium text-[var(--md-sys-color-on-surface)] transition-colors hover:bg-[var(--md-sys-color-surface-container-high)]"
          >
            <QrCode className="h-3.5 w-3.5 text-[var(--md-sys-color-primary)]" />
            <span>{t("qrCrossLink")}</span>
          </Link>
        </div>

        {/* Main Tabs */}
        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as MainTab)}>
          <TabsList className="mb-5 grid w-full max-w-md grid-cols-2">
            <TabsTrigger value="single" className="gap-2">
              <BarcodeIcon className="h-4 w-4" />
              <span>{t("tabSingle")}</span>
            </TabsTrigger>
            <TabsTrigger value="batch" className="gap-2">
              <Grid2X2 className="h-4 w-4" />
              <span>{t("tabBatch")}</span>
            </TabsTrigger>
          </TabsList>

          {/* ==================== TAB 1: SINGLE DESIGNER ==================== */}
          <TabsContent value="single" className="mt-0 space-y-6">
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Left Column: Symbology, Value, Visual Style */}
              <div className="space-y-5 lg:col-span-5">
                {/* Symbology & Input Card */}
                <section className={`${SURFACE_CARD} p-4 sm:p-5`}>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      {t("symbologySection")}
                    </h2>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 gap-1.5 text-xs"
                      onClick={() => updateSingleValue(formatSpec.sample)}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {t("loadSample")}
                    </Button>
                  </div>

                  {/* Quick Format Preset Chips */}
                  <div className="mb-3 flex flex-wrap gap-1.5">
                    {QUICK_PRESET_FORMATS.map((presetId) => {
                      const preset = getBarcodeFormatSpec(presetId)
                      const selected = format === presetId
                      return (
                        <button
                          key={presetId}
                          type="button"
                          onClick={() => {
                            invalidateAllExports()
                            setFormat(presetId)
                            setSingleValue(preset.sample)
                          }}
                          className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                            selected
                              ? "border-[var(--md-sys-color-primary)] bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]"
                              : "border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-surface-container-high)]"
                          }`}
                        >
                          {preset.label}
                        </button>
                      )
                    })}
                  </div>

                  {/* Full Format Select */}
                  <div className="space-y-3">
                    <div>
                      <Label htmlFor="barcode-format-select" className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("formatLabel")}
                      </Label>
                      <Select
                        value={format}
                        onValueChange={(value) => {
                          const next = value as BarcodeFormatId
                          invalidateAllExports()
                          setFormat(next)
                          setSingleValue(getBarcodeFormatSpec(next).sample)
                        }}
                      >
                        <SelectTrigger id="barcode-format-select" className="mt-1">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {FORMAT_GROUPS.map((group) => (
                            <SelectGroup key={group}>
                              <SelectLabel>{t(`group_${group}`)}</SelectLabel>
                              {BARCODE_FORMATS.filter((item) => item.group === group).map((item) => (
                                <SelectItem key={item.id} value={item.id}>
                                  {item.label}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="mt-1.5 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t(`formatHint_${format}`)}
                      </p>
                    </div>

                    {/* Barcode Value Input (Primary Input for Single Tab) */}
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor="barcode-value-input" className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {t("valueLabel")}
                        </Label>
                        <span className="text-[11px] tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                          {singleValue.trim().length} / {BARCODE_LIMITS.maxInputLength}
                        </span>
                      </div>
                      <Input
                        id="barcode-value-input"
                        data-primary-input="true"
                        value={singleValue}
                        onChange={(e) => updateSingleValue(e.target.value)}
                        placeholder={t("valuePlaceholder")}
                        className="mt-1 font-mono"
                        autoComplete="off"
                        spellCheck={false}
                      />

                      {/* Validation Error + One-Click Check Digit Correction */}
                      {!singleValidation.valid && (
                        <div
                          role="alert"
                          className="mt-2.5 flex flex-col gap-2 rounded-xl border border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] p-3 text-xs text-[var(--md-sys-color-on-error-container)]"
                        >
                          <div className="flex items-start gap-2">
                            <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                            <span>
                              {t(`err_${singleValidation.errorCode}`, {
                                expected: singleValidation.expectedCheckDigit ?? "",
                                actual: singleValidation.actualCheckDigit ?? "",
                              })}
                            </span>
                          </div>
                          {singleValidation.suggestedValue && (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              className="h-7 self-start gap-1.5 text-xs"
                              onClick={() => updateSingleValue(singleValidation.suggestedValue!)}
                            >
                              <Wand2 className="h-3.5 w-3.5" />
                              {t("fixCheckDigit", { suggested: singleValidation.suggestedValue })}
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </section>

                {/* Style & Compliance Controls */}
                <section className={`${SURFACE_CARD} p-4 sm:p-5`}>
                  <div className="mb-4 flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      {t("styleSection")}
                    </h2>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1 text-xs"
                      onClick={() => {
                        invalidateAllExports()
                        setStyle(DEFAULT_BARCODE_STYLE)
                      }}
                    >
                      <RotateCcw className="h-3 w-3" />
                      {t("resetStyle")}
                    </Button>
                  </div>

                  <div className="space-y-4">
                    {/* Bar width */}
                    <div>
                      <div className="mb-1.5 flex items-center justify-between text-xs">
                        <Label className="text-[var(--md-sys-color-on-surface-variant)]">{t("barWidth")}</Label>
                        <span className="font-mono font-medium text-[var(--md-sys-color-on-surface)]">
                          {style.barWidth} px
                        </span>
                      </div>
                      <Slider
                        value={[style.barWidth]}
                        min={1}
                        max={4}
                        step={0.5}
                        onValueChange={([val]) => updateStyle({ barWidth: val })}
                      />
                    </div>

                    {/* Bar height */}
                    <div>
                      <div className="mb-1.5 flex items-center justify-between text-xs">
                        <Label className="text-[var(--md-sys-color-on-surface-variant)]">{t("barHeight")}</Label>
                        <span className="font-mono font-medium text-[var(--md-sys-color-on-surface)]">
                          {style.barHeight} px
                        </span>
                      </div>
                      <Slider
                        value={[style.barHeight]}
                        min={30}
                        max={200}
                        step={5}
                        onValueChange={([val]) => updateStyle({ barHeight: val })}
                      />
                    </div>

                    {/* Quiet Zone */}
                    <div>
                      <div className="mb-1.5 flex items-center justify-between text-xs">
                        <Label className="text-[var(--md-sys-color-on-surface-variant)]">{t("quietZone")}</Label>
                        <span className="font-mono font-medium text-[var(--md-sys-color-on-surface)]">
                          {style.quietZone} px
                        </span>
                      </div>
                      <Slider
                        value={[style.quietZone]}
                        min={0}
                        max={40}
                        step={2}
                        onValueChange={([val]) => updateStyle({ quietZone: val })}
                      />
                      <p className="mt-1 text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                        {t("quietZoneHint")}
                      </p>
                    </div>

                    {/* Display Value & Flat Guards */}
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="flex items-center justify-between rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-3 py-2">
                        <Label htmlFor="barcode-display-value" className="cursor-pointer text-xs">
                          {t("displayValue")}
                        </Label>
                        <Switch
                          id="barcode-display-value"
                          checked={style.displayValue}
                          onCheckedChange={(checked) => updateStyle({ displayValue: checked })}
                        />
                      </div>
                      {formatSpec.supportsFlat && (
                        <div className="flex items-center justify-between rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-3 py-2">
                          <Label htmlFor="barcode-flat-guards" className="cursor-pointer text-xs">
                            {t("flatGuards")}
                          </Label>
                          <Switch
                            id="barcode-flat-guards"
                            checked={style.flat}
                            onCheckedChange={(checked) => updateStyle({ flat: checked })}
                          />
                        </div>
                      )}
                    </div>

                    {/* Text options (when displayValue enabled) */}
                    {style.displayValue && (
                      <div className="grid grid-cols-2 gap-3 rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3">
                        <div>
                          <div className="mb-1 flex items-center justify-between text-xs">
                            <Label className="text-[var(--md-sys-color-on-surface-variant)]">{t("fontSize")}</Label>
                            <span className="font-mono">{style.fontSize}</span>
                          </div>
                          <Slider
                            value={[style.fontSize]}
                            min={10}
                            max={32}
                            step={1}
                            onValueChange={([val]) => updateStyle({ fontSize: val })}
                          />
                        </div>
                        <div>
                          <div className="mb-1 flex items-center justify-between text-xs">
                            <Label className="text-[var(--md-sys-color-on-surface-variant)]">{t("textMargin")}</Label>
                            <span className="font-mono">{style.textMargin}</span>
                          </div>
                          <Slider
                            value={[style.textMargin]}
                            min={0}
                            max={12}
                            step={1}
                            onValueChange={([val]) => updateStyle({ textMargin: val })}
                          />
                        </div>
                        <div>
                          <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {t("textPosition")}
                          </Label>
                          <Select
                            value={style.textPosition}
                            onValueChange={(v) => updateStyle({ textPosition: v as BarcodeTextPosition })}
                          >
                            <SelectTrigger className="mt-1 h-8 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="bottom">{t("posBottom")}</SelectItem>
                              <SelectItem value="top">{t("posTop")}</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {t("textAlign")}
                          </Label>
                          <Select
                            value={style.textAlign}
                            onValueChange={(v) => updateStyle({ textAlign: v as BarcodeTextAlign })}
                          >
                            <SelectTrigger className="mt-1 h-8 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="left">{t("alignLeft")}</SelectItem>
                              <SelectItem value="center">{t("alignCenter")}</SelectItem>
                              <SelectItem value="right">{t("alignRight")}</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    )}

                    {/* Ink & Paper Colors (for barcode graphic output itself) */}
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <Label htmlFor="barcode-ink-color" className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {t("inkColor")}
                          </Label>
                          <div className="mt-1 flex items-center gap-2">
                            <input
                              id="barcode-ink-color"
                              type="color"
                              value={compliance.barColor}
                              onChange={(e) => updateStyle({ lineColor: e.target.value })}
                              className="h-9 w-10 shrink-0 cursor-pointer rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-transparent p-0.5"
                            />
                            <Input
                              aria-label={t("inkColor")}
                              value={style.lineColor}
                              onChange={(e) => updateStyle({ lineColor: e.target.value })}
                              className="h-9 font-mono text-xs"
                              maxLength={7}
                            />
                          </div>
                        </div>
                        <div>
                          <Label htmlFor="barcode-paper-color" className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {t("paperColor")}
                          </Label>
                          <div className="mt-1 flex items-center gap-2">
                            <input
                              id="barcode-paper-color"
                              type="color"
                              value={compliance.backgroundColor}
                              onChange={(e) => updateStyle({ background: e.target.value })}
                              className="h-9 w-10 shrink-0 cursor-pointer rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-transparent p-0.5"
                            />
                            <Input
                              aria-label={t("paperColor")}
                              value={style.background}
                              onChange={(e) => updateStyle({ background: e.target.value })}
                              className="h-9 font-mono text-xs"
                              maxLength={7}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2.5 text-xs"
                          onClick={() => updateStyle({ lineColor: "#000000", background: "#FFFFFF" })}
                        >
                          {t("colorPresetClassic")}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2.5 text-xs"
                          onClick={() => updateStyle({ lineColor: "#0F2942", background: "#FFFFFF" })}
                        >
                          {t("colorPresetNavy")}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2.5 text-xs"
                          onClick={() => updateStyle({ lineColor: "#14381E", background: "#FFFFFF" })}
                        >
                          {t("colorPresetForest")}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          onClick={() =>
                            updateStyle({
                              lineColor: compliance.backgroundColor,
                              background: compliance.barColor,
                            })
                          }
                        >
                          <ArrowLeftRight className="h-3 w-3" />
                          {t("swapColors")}
                        </Button>
                      </div>
                    </div>
                  </div>
                </section>
              </div>

              {/* Right Column: Live SVG Preview, Check Digit Metadata, Compliance, Export */}
              <div className="space-y-5 lg:col-span-7">
                <section className={`${SURFACE_CARD} p-4 sm:p-5`}>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      {t("previewTitle")}
                    </h2>
                    {singleRender.result && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="secondary" className="font-mono text-xs">
                          {formatSpec.label}
                        </Badge>
                        <Badge variant="outline" className="font-mono text-xs">
                          {singleRender.result.width} × {singleRender.result.height} px
                        </Badge>
                      </div>
                    )}
                  </div>

                  {/* Preview Stage */}
                  <div className="flex min-h-[210px] items-center justify-center overflow-x-auto rounded-xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-6">
                    {singleRender.result ? (
                      <div className="max-w-full rounded-lg shadow-sm ring-1 ring-[var(--md-sys-color-outline-variant)]">
                        <BarcodeSvgPreview
                          model={singleRender.result.model}
                          ariaLabel={`${formatSpec.label} ${singleRender.result.validation.encodedValue}`}
                          className="block h-auto max-w-full"
                        />
                      </div>
                    ) : (
                      <p className="text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                        {t("previewEmpty")}
                      </p>
                    )}
                  </div>

                  {/* Encoded Value & Check Digit Strip */}
                  {singleRender.result && (
                    <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                      <div className="rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3 sm:col-span-2">
                        <div className="text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                          {t("encodedValueLabel")}
                        </div>
                        <div className="mt-0.5 break-all font-mono text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                          {singleRender.result.validation.encodedValue}
                        </div>
                        {singleRender.result.validation.expandedUpcA && (
                          <div className="mt-1 text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                            {t("expandedUpcALabel")}:{" "}
                            <span className="font-mono">{singleRender.result.validation.expandedUpcA}</span>
                          </div>
                        )}
                      </div>

                      <div className="rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3">
                        <div className="text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                          {t("checkDigitLabel")}
                        </div>
                        {singleRender.result.validation.checkDigit !== null ? (
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <Badge
                              data-testid="check-digit-badge"
                              className="bg-[var(--md-sys-color-primary-container)] font-mono text-sm text-[var(--md-sys-color-on-primary-container)] hover:bg-[var(--md-sys-color-primary-container)]"
                            >
                              {singleRender.result.validation.checkDigit}
                            </Badge>
                            <span className="text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                              {singleRender.result.validation.checkDigitAutoAppended
                                ? t("checkDigitAuto")
                                : t("checkDigitVerified")}
                            </span>
                          </div>
                        ) : (
                          <div className="mt-1 text-xs text-[var(--md-sys-color-on-surface-variant)]">—</div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Scanner Readability & Contrast Compliance Panel */}
                  <div
                    data-testid="compliance-panel"
                    className={`mt-4 rounded-xl border p-3.5 text-xs ${
                      compliance.level === "danger"
                        ? "border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)]"
                        : compliance.level === "warning"
                          ? "border-[var(--md-sys-color-warning)] bg-[var(--md-sys-color-warning-container)] text-[var(--md-sys-color-on-warning-container)]"
                          : "border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-success-container)] text-[var(--md-sys-color-on-success-container)]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold">
                        {compliance.level === "danger" ? (
                          <ShieldAlert className="h-4 w-4 shrink-0" />
                        ) : compliance.level === "warning" ? (
                          <AlertTriangle className="h-4 w-4 shrink-0" />
                        ) : (
                          <CheckCircle2 className="h-4 w-4 shrink-0" />
                        )}
                        <span>{t("complianceTitle")}</span>
                      </div>
                      <Badge variant="outline" className="border-current font-mono text-[11px] text-current">
                        {t("contrastRatioLabel")}: {compliance.contrastRatio.toFixed(2)}:1
                      </Badge>
                    </div>
                    <ul className="mt-2 space-y-1">
                      {compliance.level === "pass" ? (
                        <li>{t("compliancePass")}</li>
                      ) : (
                        <>
                          {compliance.inverted && <li>• {t("complianceInverted")}</li>}
                          {compliance.criticalContrast ? (
                            <li>• {t("complianceCriticalContrast", { ratio: compliance.contrastRatio.toFixed(2) })}</li>
                          ) : compliance.lowContrast ? (
                            <li>• {t("complianceLowContrast", { ratio: compliance.contrastRatio.toFixed(2) })}</li>
                          ) : null}
                          {compliance.narrowQuietZone && (
                            <li>• {t("complianceNarrowQuietZone", { px: style.quietZone })}</li>
                          )}
                          {compliance.narrowBars && (
                            <li>• {t("complianceNarrowBars", { width: style.barWidth })}</li>
                          )}
                        </>
                      )}
                    </ul>
                  </div>

                  {/* Export & Transfer Bar */}
                  <div className="mt-5 space-y-3 border-t border-[var(--md-sys-color-outline-variant)] pt-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        onClick={handleDownloadSvg}
                        disabled={!singleRender.result}
                        className="gap-1.5"
                      >
                        <Download className="h-4 w-4" />
                        {t("downloadSvg")}
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleCopySvg}
                        disabled={!singleRender.result}
                        className="gap-1.5"
                      >
                        {copiedSvg ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                        {t("copySvg")}
                      </Button>

                      <SendToMenu
                        value={singleSvgFile}
                        source="barcode-single-svg"
                        filename={singleSvgFile?.name}
                        disabled={!singleSvgFile}
                      />

                      <SendToMenu
                        value={singleRender.result?.validation.encodedValue ?? ""}
                        source="barcode-single-value"
                        disabled={!singleRender.result}
                        compact
                      />
                    </div>

                    {/* PNG Scale & High-DPI Export */}
                    <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3">
                      <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                        {t("pngScaleLabel")}
                      </span>
                      <div className="flex items-center gap-1">
                        {SCALE_FACTORS.map((scale) => (
                          <Button
                            key={scale}
                            type="button"
                            size="sm"
                            variant={pngScale === scale ? "default" : "outline"}
                            className="h-7 px-2.5 font-mono text-xs"
                            onClick={() => {
                              invalidateSinglePng()
                              setPngScale(scale)
                            }}
                          >
                            {scale}x
                          </Button>
                        ))}
                      </div>

                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={!singleRender.result || pngExporting}
                        onClick={() => void handleExportSinglePng()}
                        className="gap-1.5"
                      >
                        {pngExporting ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ImageDown className="h-3.5 w-3.5" />
                        )}
                        {pngExporting ? t("exportingPng") : t("downloadPng")}
                      </Button>

                      {pngExporting && (
                        <Button type="button" size="sm" variant="ghost" onClick={handleCancelSinglePng} className="h-7 gap-1 text-xs">
                          <X className="h-3.5 w-3.5" />
                          {t("cancelTask")}
                        </Button>
                      )}

                      {singlePngResult && (
                        <div className="ml-auto flex items-center gap-2">
                          <span className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {t("pngReady", {
                              scale: singlePngResult.scale,
                              width: singlePngResult.width,
                              height: singlePngResult.height,
                              size: formatBytesCompact(singlePngResult.bytes),
                            })}
                          </span>
                          <SendToMenu
                            value={singlePngResult.file}
                            source="barcode-single-png"
                            filename={singlePngResult.file.name}
                            compact
                          />
                        </div>
                      )}
                    </div>

                    {singleExportError && (
                      <p
                        role="alert"
                        className="rounded-xl bg-[var(--md-sys-color-error-container)] px-3 py-2 text-xs text-[var(--md-sys-color-on-error-container)]"
                      >
                        {t(`err_${singleExportError.code}`, singleExportError.details)}
                      </p>
                    )}
                  </div>
                </section>
              </div>
            </div>
          </TabsContent>

          {/* ==================== TAB 2: BATCH & A4 PRINT ==================== */}
          <TabsContent value="batch" className="mt-0 space-y-6">
            {/* Batch Data Source Card */}
            <section className={`${SURFACE_CARD} p-4 sm:p-5`}>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                  {t("batchInputTitle")}
                </h2>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Inline Format Selector for Batch */}
                  <div className="flex items-center gap-2">
                    <Label htmlFor="batch-format-select" className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("batchFormatQuickLabel")}
                    </Label>
                    <Select
                      value={format}
                      onValueChange={(value) => updateFormat(value as BarcodeFormatId)}
                    >
                      <SelectTrigger id="batch-format-select" className="h-8 w-40 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {FORMAT_GROUPS.map((group) => (
                          <SelectGroup key={group}>
                            <SelectLabel>{t(`group_${group}`)}</SelectLabel>
                            {BARCODE_FORMATS.filter((item) => item.group === group).map((item) => (
                              <SelectItem key={item.id} value={item.id}>
                                {item.label}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Mode switch */}
                  <div className="inline-flex rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        invalidateBatchZip()
                        setBatchMode("lines")
                        setA4PageIndex(0)
                      }}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        batchMode === "lines"
                          ? "bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]"
                          : "text-[var(--md-sys-color-on-surface-variant)]"
                      }`}
                    >
                      {t("batchModeLines")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        invalidateBatchZip()
                        setBatchMode("csv")
                        setA4PageIndex(0)
                      }}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        batchMode === "csv"
                          ? "bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]"
                          : "text-[var(--md-sys-color-on-surface-variant)]"
                      }`}
                    >
                      {t("batchModeCsv")}
                    </button>
                  </div>
                </div>
              </div>

              {batchMode === "lines" ? (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor="batch-lines-textarea" className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("batchLinesLabel")}
                    </Label>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 text-xs"
                        onClick={() => {
                          invalidateBatchZip()
                          const sample = format === "EAN13" ? BATCH_SAMPLE_TEXT : BATCH_SAMPLE_CODE128_TEXT
                          if (format !== "EAN13" && format !== "CODE128" && format !== "CODE128B") {
                            setFormat("EAN13")
                            setBatchText(BATCH_SAMPLE_TEXT)
                          } else {
                            setBatchText(sample)
                          }
                          setA4PageIndex(0)
                        }}
                      >
                        <Sparkles className="h-3 w-3" />
                        {t("batchLoadSample")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 text-xs"
                        onClick={() => updateBatchText("")}
                      >
                        <Trash2 className="h-3 w-3" />
                        {t("batchClear")}
                      </Button>
                    </div>
                  </div>
                  <Textarea
                    id="batch-lines-textarea"
                    data-primary-input="true"
                    rows={6}
                    value={batchText}
                    onChange={(e) => {
                      updateBatchText(e.target.value)
                      setA4PageIndex(0)
                    }}
                    placeholder={t("batchLinesPlaceholder")}
                    className="font-mono text-xs"
                    spellCheck={false}
                  />
                </div>
              ) : (
                <div className="space-y-4">
                  <input
                    ref={csvInputRef}
                    type="file"
                    accept=".csv,text/csv,text/plain"
                    className="sr-only"
                    onChange={handleCsvFileChange}
                  />
                  <div
                    onDragOver={(e) => {
                      e.preventDefault()
                      setIsDraggingCsv(true)
                    }}
                    onDragLeave={() => setIsDraggingCsv(false)}
                    onDrop={handleCsvDrop}
                    className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
                      isDraggingCsv
                        ? "border-[var(--md-sys-color-primary)] bg-md-primary-container/30"
                        : "border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]"
                    }`}
                  >
                    <FileSpreadsheet className="mb-2 h-7 w-7 text-[var(--md-sys-color-primary)]" />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-primary-input="true"
                      className="gap-1.5"
                      onClick={() => csvInputRef.current?.click()}
                    >
                      <Upload className="h-4 w-4" />
                      {t("csvUploadBtn")}
                    </Button>
                    <p className="mt-2 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("csvUploadHint")}
                    </p>
                  </div>

                  {csvTable && csvTable.rows.length > 0 && (
                    <div className="space-y-3 rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--md-sys-color-on-surface)]">
                          {t("csvLoadedFile", {
                            name: csvFilename ?? "data.csv",
                            rows: csvTable.rows.length,
                            cols: csvTable.columnCount,
                          })}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 gap-1 text-xs"
                          onClick={() => {
                            invalidateBatchZip()
                            setCsvFilename(null)
                            setCsvTable(null)
                          }}
                        >
                          <Trash2 className="h-3 w-3" />
                          {t("csvClearFile")}
                        </Button>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div className="flex items-center justify-between rounded-lg bg-[var(--md-sys-color-surface-container-lowest)] px-3 py-2">
                          <Label htmlFor="csv-has-header" className="cursor-pointer text-xs">
                            {t("csvHasHeader")}
                          </Label>
                          <Switch
                            id="csv-has-header"
                            checked={csvHasHeader}
                            onCheckedChange={(checked) => {
                              invalidateBatchZip()
                              setCsvHasHeader(checked)
                              setA4PageIndex(0)
                            }}
                          />
                        </div>

                        <div>
                          <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {t("csvValueColumn")}
                          </Label>
                          <Select
                            value={String(csvValueCol)}
                            onValueChange={(v) => {
                              invalidateBatchZip()
                              setCsvValueCol(Number(v))
                              setA4PageIndex(0)
                            }}
                          >
                            <SelectTrigger className="mt-1 h-8 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {Array.from({ length: csvTable.columnCount }, (_, idx) => {
                                const headerName = csvHasHeader && csvTable.rows[0]?.[idx]
                                return (
                                  <SelectItem key={idx} value={String(idx)}>
                                    {headerName || t("csvColumnFallback", { index: idx + 1 })}
                                  </SelectItem>
                                )
                              })}
                            </SelectContent>
                          </Select>
                        </div>

                        <div>
                          <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {t("csvLabelColumn")}
                          </Label>
                          <Select
                            value={String(csvLabelCol)}
                            onValueChange={(v) => {
                              invalidateBatchZip()
                              setCsvLabelCol(Number(v))
                              setA4PageIndex(0)
                            }}
                          >
                            <SelectTrigger className="mt-1 h-8 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="-1">{t("csvNoLabelColumn")}</SelectItem>
                              {Array.from({ length: csvTable.columnCount }, (_, idx) => {
                                const headerName = csvHasHeader && csvTable.rows[0]?.[idx]
                                return (
                                  <SelectItem key={idx} value={String(idx)}>
                                    {headerName || t("csvColumnFallback", { index: idx + 1 })}
                                  </SelectItem>
                                )
                              })}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {batchEvaluation.error && (
                <div
                  role="alert"
                  className="mt-3 flex items-center gap-2 rounded-xl border border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] px-3.5 py-2.5 text-xs text-[var(--md-sys-color-on-error-container)]"
                >
                  <XCircle className="h-4 w-4 shrink-0" />
                  <span>{t(`err_${batchEvaluation.error.code}`, batchEvaluation.error.details)}</span>
                </div>
              )}
            </section>

            {/* Batch Validation Results & ZIP Export */}
            <section className={`${SURFACE_CARD} p-4 sm:p-5`}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("batchSummaryTitle")}
                  </h2>
                  {batchEvaluation.evaluation && (
                    <>
                      <Badge variant="secondary" className="text-xs">
                        {t("batchTotalCount", { count: batchEvaluation.evaluation.items.length })}
                      </Badge>
                      <Badge
                        data-testid="batch-valid-badge"
                        className="bg-[var(--md-sys-color-success-container)] text-xs text-[var(--md-sys-color-on-success-container)] hover:bg-[var(--md-sys-color-success-container)]"
                      >
                        {t("batchValidCount", { count: batchEvaluation.evaluation.validCount })}
                      </Badge>
                      {batchEvaluation.evaluation.invalidCount > 0 && (
                        <Badge
                          data-testid="batch-invalid-badge"
                          className="bg-[var(--md-sys-color-error-container)] text-xs text-[var(--md-sys-color-on-error-container)] hover:bg-[var(--md-sys-color-error-container)]"
                        >
                          {t("batchInvalidCount", { count: batchEvaluation.evaluation.invalidCount })}
                        </Badge>
                      )}
                    </>
                  )}
                </div>

                {/* Filter pills */}
                <div className="flex items-center gap-1">
                  {(["all", "valid", "invalid"] as const).map((mode) => (
                    <Button
                      key={mode}
                      type="button"
                      size="sm"
                      variant={batchFilter === mode ? "secondary" : "ghost"}
                      className="h-7 px-2.5 text-xs"
                      onClick={() => setBatchFilter(mode)}
                    >
                      {t(`batchFilter${mode[0].toUpperCase()}${mode.slice(1)}`)}
                    </Button>
                  ))}
                </div>
              </div>

              {!batchEvaluation.evaluation ? (
                <p className="rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                  {t("batchEmptyPrompt")}
                </p>
              ) : filteredBatchItems.length === 0 ? (
                <p className="rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                  {t("batchNoMatchingRows")}
                </p>
              ) : (
                <div className="max-h-80 overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)]">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-[var(--md-sys-color-surface-container)] text-[var(--md-sys-color-on-surface-variant)]">
                      <tr>
                        <th className="px-3 py-2 font-medium">{t("batchColRow")}</th>
                        <th className="px-3 py-2 font-medium">{t("batchColInput")}</th>
                        <th className="px-3 py-2 font-medium">{t("batchColEncoded")}</th>
                        <th className="px-3 py-2 font-medium">{t("batchColLabel")}</th>
                        <th className="px-3 py-2 font-medium">{t("batchColStatus")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--md-sys-color-outline-variant)]">
                      {filteredBatchItems.map((item) => (
                        <tr key={item.id} className="bg-[var(--md-sys-color-surface-container-lowest)]">
                          <td className="px-3 py-2 font-mono text-[var(--md-sys-color-on-surface-variant)]">
                            #{item.rowNumber}
                          </td>
                          <td className="max-w-[160px] truncate px-3 py-2 font-mono text-[var(--md-sys-color-on-surface)]">
                            {item.rawValue || "—"}
                          </td>
                          <td className="px-3 py-2 font-mono">
                            {item.validation.valid ? (
                              <div className="flex items-center gap-1.5">
                                <span>{item.validation.encodedValue}</span>
                                {item.validation.checkDigit !== null && (
                                  <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                                    CD:{item.validation.checkDigit}
                                  </Badge>
                                )}
                              </div>
                            ) : (
                              <span className="text-[var(--md-sys-color-error)]">—</span>
                            )}
                          </td>
                          <td className="max-w-[180px] truncate px-3 py-2 text-[var(--md-sys-color-on-surface-variant)]">
                            {item.label || "—"}
                          </td>
                          <td className="px-3 py-2">
                            {item.validation.valid && item.rendered ? (
                              <div className="flex items-center gap-2">
                                <div className="h-8 w-24 shrink-0 overflow-hidden rounded border border-[var(--md-sys-color-outline-variant)]">
                                  <BarcodeSvgPreview
                                    model={item.rendered.model}
                                    ariaLabel={item.validation.encodedValue}
                                    className="h-full w-full object-contain"
                                  />
                                </div>
                                <span className="text-[11px] font-medium text-[var(--md-sys-color-success)]">
                                  {t("batchStatusValid")}
                                </span>
                              </div>
                            ) : (
                              <div className="flex items-start gap-1 text-[var(--md-sys-color-error)]">
                                <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                <span>{formatValidationError(item)}</span>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Batch ZIP Export Controls */}
              <div className="mt-4 space-y-3 border-t border-[var(--md-sys-color-outline-variant)] pt-4">
                <div className="text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                  {t("batchExportTitle")}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={!batchEvaluation.evaluation?.validCount || zipBuilding}
                    onClick={() => void handleBuildBatchZip("svg")}
                    className="gap-1.5"
                  >
                    {zipBuilding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Package className="h-4 w-4" />}
                    {t("exportSvgZip")}
                  </Button>

                  <div className="flex items-center gap-1 rounded-lg bg-[var(--md-sys-color-surface-container-low)] p-1">
                    {SCALE_FACTORS.map((scale) => (
                      <Button
                        key={scale}
                        type="button"
                        size="sm"
                        variant={batchPngScale === scale ? "default" : "ghost"}
                        className="h-7 px-2 font-mono text-xs"
                        onClick={() => {
                          invalidateBatchZip()
                          setBatchPngScale(scale)
                        }}
                      >
                        {scale}x
                      </Button>
                    ))}
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={!batchEvaluation.evaluation?.validCount || zipBuilding}
                      onClick={() => void handleBuildBatchZip("png")}
                      className="h-7 gap-1.5 text-xs"
                    >
                      <ImageDown className="h-3.5 w-3.5" />
                      {t("exportPngZip")}
                    </Button>
                  </div>

                  {zipBuilding && (
                    <>
                      <span className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("buildingZip", { done: zipProgress.done, total: zipProgress.total })}
                      </span>
                      <Button type="button" size="sm" variant="ghost" onClick={handleCancelBatchZip} className="h-7 gap-1 text-xs">
                        <X className="h-3.5 w-3.5" />
                        {t("cancelTask")}
                      </Button>
                    </>
                  )}

                  {batchZipResult && (
                    <div className="ml-auto flex flex-wrap items-center gap-2">
                      <span data-testid="batch-zip-ready" className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("zipReady", {
                          count: batchZipResult.count,
                          size: formatBytesCompact(batchZipResult.bytes),
                        })}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 text-xs"
                        onClick={() => downloadBlob(batchZipResult.file, batchZipResult.file.name)}
                      >
                        <Download className="h-3.5 w-3.5" />
                        {t("downloadCachedZip")}
                      </Button>
                      <SendToMenu
                        value={batchZipResult.file}
                        source="barcode-batch-zip"
                        filename={batchZipResult.file.name}
                        compact
                      />
                    </div>
                  )}
                </div>

                {batchExportError && (
                  <p
                    role="alert"
                    className="rounded-xl bg-[var(--md-sys-color-error-container)] px-3 py-2 text-xs text-[var(--md-sys-color-on-error-container)]"
                  >
                    {t(`err_${batchExportError.code}`, batchExportError.details)}
                  </p>
                )}
              </div>
            </section>

            {/* A4 Label Sheet Preview & Print */}
            <section className={`${SURFACE_CARD} p-4 sm:p-5`}>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                  {t("a4SectionTitle")}
                </h2>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("a4ColumnsLabel")}
                    </span>
                    {A4_COLUMN_OPTIONS.map((cols) => {
                      const cfg = getA4GridConfig(cols)
                      return (
                        <Button
                          key={cols}
                          type="button"
                          size="sm"
                          variant={a4Columns === cols ? "default" : "outline"}
                          className="h-7 px-2.5 text-xs"
                          onClick={() => {
                            setA4Columns(cols)
                            setA4PageIndex(0)
                          }}
                        >
                          {t("a4ColsOption", { cols, perPage: cfg.perPage })}
                        </Button>
                      )
                    })}
                  </div>

                  <div className="flex items-center gap-2 rounded-lg bg-[var(--md-sys-color-surface-container-low)] px-2.5 py-1">
                    <Label htmlFor="a4-cut-guides" className="cursor-pointer text-xs">
                      {t("a4CutGuides")}
                    </Label>
                    <Switch
                      id="a4-cut-guides"
                      checked={a4ShowCutGuides}
                      onCheckedChange={setA4ShowCutGuides}
                    />
                  </div>
                </div>
              </div>

              {a4Pages.length === 0 ? (
                <p className="rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                  {t("a4EmptyHint")}
                </p>
              ) : (
                <div className="space-y-4">
                  {/* Action bar & Pagination */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button type="button" size="sm" onClick={handlePrintA4} className="gap-1.5">
                        <Printer className="h-4 w-4" />
                        {t("a4PrintBtn")}
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={handleDownloadA4Html} className="gap-1.5">
                        <FileCode2 className="h-4 w-4" />
                        {t("a4DownloadHtmlBtn")}
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={handleDownloadCurrentA4Svg} className="gap-1.5">
                        <Download className="h-4 w-4" />
                        {t("a4DownloadPageSvgBtn")}
                      </Button>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("a4PageIndicator", {
                          page: clampedA4PageIndex + 1,
                          total: a4Pages.length,
                          count: batchEvaluation.evaluation?.validCount ?? 0,
                        })}
                      </span>
                      <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        className="h-7 w-7"
                        disabled={clampedA4PageIndex <= 0}
                        aria-label={t("a4PrevPage")}
                        onClick={() => setA4PageIndex((p) => Math.max(0, p - 1))}
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        className="h-7 w-7"
                        disabled={clampedA4PageIndex >= a4Pages.length - 1}
                        aria-label={t("a4NextPage")}
                        onClick={() => setA4PageIndex((p) => Math.min(a4Pages.length - 1, p + 1))}
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>

                  {/* Visual A4 Preview Sheet */}
                  <div className="overflow-x-auto rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-4">
                    <div
                      data-testid="a4-preview-sheet"
                      data-columns={a4Columns}
                      className="mx-auto aspect-[210/297] w-full max-w-[680px] rounded-lg border border-[var(--md-sys-color-outline-variant)] p-4 shadow-sm"
                      style={{ backgroundColor: style.background }}
                    >
                      <div
                        className="grid h-full gap-2"
                        style={{
                          gridTemplateColumns: `repeat(${a4Columns}, minmax(0, 1fr))`,
                          gridTemplateRows: `repeat(${a4GridConfig.rowsPerPage}, minmax(0, 1fr))`,
                        }}
                      >
                        {currentA4PageItems.map((item) => (
                          <div
                            key={item.id}
                            className={`flex min-h-0 flex-col items-center justify-center overflow-hidden rounded p-1.5 ${
                              a4ShowCutGuides ? "border border-dashed border-[var(--md-sys-color-outline-variant)]" : ""
                            }`}
                          >
                            {item.label && (
                              <div
                                className="mb-0.5 w-full truncate text-center text-[10px] font-semibold"
                                style={{ color: compliance.barColor }}
                              >
                                {item.label}
                              </div>
                            )}
                            {item.rendered && (
                              <BarcodeSvgPreview
                                model={item.rendered.model}
                                ariaLabel={item.validation.valid ? item.validation.encodedValue : item.rawValue}
                                className="max-h-full w-full max-w-full object-contain"
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </section>
          </TabsContent>
        </Tabs>
      </div>

      {/* Dedicated A4 Print-Only Container (visible only during window.print() when barcode-print-mode is active) */}
      {a4Pages.length > 0 && (
        <div className="barcode-print-sheets" aria-hidden="true">
          {a4Pages.map((pageItems, pIdx) => (
            <section key={pIdx} className="barcode-print-page">
              <div
                className="barcode-print-grid"
                style={{
                  gridTemplateColumns: `repeat(${a4Columns}, minmax(0, 1fr))`,
                  gridTemplateRows: `repeat(${a4GridConfig.rowsPerPage}, minmax(0, 1fr))`,
                }}
              >
                {pageItems.map((item) => (
                  <div
                    key={item.id}
                    className={`barcode-print-cell ${a4ShowCutGuides ? "barcode-print-cell-guided" : ""}`}
                  >
                    {item.label && <div className="barcode-print-label">{item.label}</div>}
                    {item.rendered && (
                      <BarcodeSvgPreview
                        model={item.rendered.model}
                        className="barcode-print-svg"
                      />
                    )}
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
