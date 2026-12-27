"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Copy,
  Database,
  DatabaseZap,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  HardDrive,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Table2,
  Trash2,
  Upload,
} from "lucide-react"

import { FileDropZone } from "@/components/tools/file-drop-zone"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useObjectUrl } from "@/hooks/use-object-url"
import { usePasteFiles } from "@/hooks/use-paste-files"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  createSampleParquetFile,
  DuckDbWorkbenchSession,
  exportParquetWindowToFormat,
  inspectDatasetFile,
  readParquetRowWindow,
  type DuckDbBundleInfo,
  type DuckDbInitProgress,
  type DuckDbQueryResult,
  type LoadedDatasetSession,
  type ParquetExportArtifact,
} from "@/lib/parquet-sql-workbench-client"
import {
  buildExportOutputFileName,
  coerceAndWriteParquetBytes,
  filterAndSortRows,
  formatByteSize,
  formatCellValue,
  getDuckDbSqlTemplates,
  PARQUET_WORKBENCH_LIMITS,
  ParquetWorkbenchError,
  parseExportRowRange,
  parseTabularTextInput,
  SAMPLE_CSV_FOR_PARQUET,
  serializeRowsToCsv,
  serializeRowsToJson,
  serializeRowsToJsonl,
  unwrapIncomingDatasetInput,
  validateParquetFile,
  validateTabularTextFile,
  type ParquetConvertColumnSpec,
  type ParquetConvertTargetType,
  type ParquetExportFormat,
  type ParquetWorkbenchErrorCode,
  type PreviewSortState,
  type TabularImportFormat,
} from "@/lib/parquet-sql-workbench-tools"
import { zhParquetSqlWorkbench } from "@/lib/translations/zh-namespaces/parquetSqlWorkbench"

type WorkbenchTab = "preview" | "schema" | "convert" | "sql"
type ConvertSubMode = "export" | "create"
type DuckDbEngineState = "idle" | "loading" | "ready"

const DATASET_FILE_ACCEPT =
  ".parquet,.parq,.pqt,.arrow,.ipc,.feather,application/vnd.apache.parquet,application/parquet,application/vnd.apache.arrow.file,application/vnd.apache.arrow.stream,application/octet-stream"

const TABULAR_TEXT_ACCEPT =
  ".csv,.tsv,.json,.jsonl,.ndjson,text/csv,text/tab-separated-values,application/json,application/x-ndjson,text/plain"

const PAGE_SIZE_OPTIONS = [25, 50, 100, 200] as const
const SQL_ROW_LIMIT_OPTIONS = [200, 1000, 5000] as const
const CONVERT_TARGET_TYPES: ParquetConvertTargetType[] = [
  "STRING",
  "INT32",
  "INT64",
  "DOUBLE",
  "BOOLEAN",
]

function resolveFeatureTab(rawFeature: string | undefined): WorkbenchTab | null {
  if (!rawFeature) return null
  const normalized = rawFeature.trim().toLowerCase()
  if (normalized === "preview" || normalized === "data") return "preview"
  if (normalized === "schema" || normalized === "inspect" || normalized === "rowgroup") return "schema"
  if (normalized === "convert" || normalized === "export" || normalized === "create") return "convert"
  if (normalized === "sql" || normalized === "query" || normalized === "duckdb") return "sql"
  return null
}

function resolveErrorCopy(
  t: (key: string) => string,
  code: ParquetWorkbenchErrorCode,
): { title: string; description: string } {
  return {
    title: t(`errorTitle_${code}`),
    description: t(`errorDesc_${code}`),
  }
}

function readFileAsUtf8Text(file: File): Promise<string> {
  if (typeof file.text === "function") {
    return file.text()
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result)
      else reject(new ParquetWorkbenchError("invalidTextFormat"))
    }
    reader.onerror = () => reject(reader.error ?? new ParquetWorkbenchError("invalidTextFormat"))
    reader.readAsText(file)
  })
}

function FileDownloadButton({
  file,
  label,
  variant = "default",
  size = "sm",
  disabled = false,
}: {
  file: File | null
  label: string
  variant?: "default" | "outline" | "secondary"
  size?: "sm" | "default"
  disabled?: boolean
}) {
  const url = useObjectUrl(file)
  if (!file || !url || disabled) {
    return (
      <Button type="button" variant={variant} size={size} disabled>
        <Download className="h-4 w-4" aria-hidden="true" />
        {label}
      </Button>
    )
  }
  return (
    <Button asChild variant={variant} size={size}>
      <a href={url} download={file.name}>
        <Download className="h-4 w-4" aria-hidden="true" />
        {label}
      </a>
    </Button>
  )
}

interface InspectedCellModalState {
  rowNumber: number
  column: string
  kind: string
  full: string
}

interface CreatedParquetArtifact {
  file: File
  rowCount: number
  columnCount: number
  coercedNullCount: number
}

export default function ParquetSqlWorkbenchPage() {
  const t = useTranslations("parquetSqlWorkbench", zhParquetSqlWorkbench)
  const runtimeParams = useToolRuntimeParams()
  const { toast } = useToast()

  const loadSeqRef = useRef(0)
  const previewSeqRef = useRef(0)
  const exportSeqRef = useRef(0)
  const sqlSeqRef = useRef(0)
  const duckDbRef = useRef<DuckDbWorkbenchSession | null>(null)
  const createFileInputRef = useRef<HTMLInputElement | null>(null)

  const [activeTab, setActiveTab] = useState<WorkbenchTab>("preview")
  const [convertSubMode, setConvertSubMode] = useState<ConvertSubMode>("export")

  // Active dataset state (Parquet or Arrow)
  const [dataset, setDataset] = useState<LoadedDatasetSession | null>(null)
  const [loadingDataset, setLoadingDataset] = useState(false)
  const [errorState, setErrorState] = useState<{ title: string; description: string; detail?: string } | null>(null)

  // Preview state
  const [previewRows, setPreviewRows] = useState<Record<string, unknown>[]>([])
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [previewPage, setPreviewPage] = useState(0)
  const [previewPageSize, setPreviewPageSize] = useState<number>(
    PARQUET_WORKBENCH_LIMITS.defaultPreviewPageSize,
  )
  const [previewSearch, setPreviewSearch] = useState("")
  const [visibleColumns, setVisibleColumns] = useState<string[]>([])
  const [showColumnPicker, setShowColumnPicker] = useState(false)
  const [sortState, setSortState] = useState<PreviewSortState | null>(null)
  const [inspectedCell, setInspectedCell] = useState<InspectedCellModalState | null>(null)

  // Schema & RowGroup search state
  const [schemaSearch, setSchemaSearch] = useState("")

  // Convert: Parquet -> CSV/JSONL/JSON/XLSX
  const [exportFormat, setExportFormat] = useState<ParquetExportFormat>("csv")
  const [exportSelectedCols, setExportSelectedCols] = useState<string[]>([])
  const [exportStartRow, setExportStartRow] = useState("1")
  const [exportEndRow, setExportEndRow] = useState("1000")
  const [exportEscapeFormula, setExportEscapeFormula] = useState(true)
  const [exportIncludeBom, setExportIncludeBom] = useState(false)
  const [exportBusy, setExportBusy] = useState(false)
  const [exportArtifact, setExportArtifact] = useState<ParquetExportArtifact | null>(null)

  // Convert: CSV/JSONL/JSON -> Parquet
  const [createFormat, setCreateFormat] = useState<TabularImportFormat>("auto")
  const [createText, setCreateText] = useState("")
  const [createParsed, setCreateParsed] = useState<{
    detectedFormat: Exclude<TabularImportFormat, "auto">
    rows: Record<string, unknown>[]
    columns: ParquetConvertColumnSpec[]
  } | null>(null)
  const [createBusy, setCreateBusy] = useState(false)
  const [createdParquet, setCreatedParquet] = useState<CreatedParquetArtifact | null>(null)

  // SQL state (DuckDB-WASM strictly lazy on-demand)
  const [duckDbState, setDuckDbState] = useState<DuckDbEngineState>("idle")
  const [duckDbInfo, setDuckDbInfo] = useState<DuckDbBundleInfo | null>(null)
  const [duckDbProgress, setDuckDbProgress] = useState<DuckDbInitProgress | null>(null)
  const [sqlText, setSqlText] = useState("SELECT * FROM dataset LIMIT 100;")
  const [sqlRowLimit, setSqlRowLimit] = useState<number>(PARQUET_WORKBENCH_LIMITS.defaultSqlResultRows)
  const [sqlBusy, setSqlBusy] = useState(false)
  const [sqlResult, setSqlResult] = useState<DuckDbQueryResult | null>(null)
  const [sqlExportFormat, setSqlExportFormat] = useState<"csv" | "jsonl" | "json">("csv")
  const [mountedSqlColumns, setMountedSqlColumns] = useState<Array<{ name: string; type: string }>>([])

  // Deep link ?feature= handling via useToolRuntimeParams()
  const featureParam = runtimeParams?.feature
  useEffect(() => {
    const resolved = resolveFeatureTab(featureParam)
    if (resolved) {
      setActiveTab(resolved)
    }
  }, [featureParam])

  // Clean up DuckDB Worker and cancel in-flight tasks on unmount
  useEffect(() => {
    return () => {
      loadSeqRef.current += 1
      previewSeqRef.current += 1
      exportSeqRef.current += 1
      sqlSeqRef.current += 1
      const session = duckDbRef.current
      duckDbRef.current = null
      if (session) {
        void session.dispose()
      }
    }
  }, [])

  const applyError = useCallback(
    (cause: unknown, fallbackCode: ParquetWorkbenchErrorCode = "corruptedParquet") => {
      if (cause instanceof ParquetWorkbenchError) {
        if (cause.code === "cancelled") return
        const copy = resolveErrorCopy(t, cause.code)
        setErrorState({ ...copy, detail: cause.detail || undefined })
        return
      }
      const copy = resolveErrorCopy(t, fallbackCode)
      setErrorState({
        ...copy,
        detail: cause instanceof Error ? cause.message : undefined,
      })
    },
    [t],
  )

  const applyErrorRef = useRef(applyError)
  useEffect(() => {
    applyErrorRef.current = applyError
  }, [applyError])

  // Validate new file BEFORE clearing existing dataset state
  const loadDatasetFile = useCallback(
    async (file: File, options?: { silentToast?: boolean; switchToPreview?: boolean }) => {
      try {
        validateParquetFile(file, { allowArrow: true })
      } catch (cause) {
        applyError(cause, "invalidFileType")
        return false
      }

      const seq = ++loadSeqRef.current
      setLoadingDataset(true)
      setErrorState(null)

      try {
        const nextSession = await inspectDatasetFile(file)
        if (seq !== loadSeqRef.current) return false

        // Atomic swap only after validation + metadata parse succeed
        previewSeqRef.current += 1
        exportSeqRef.current += 1
        sqlSeqRef.current += 1

        setDataset(nextSession)
        setPreviewRows([])
        setPreviewPage(0)
        setPreviewSearch("")
        setSortState(null)
        setInspectedCell(null)
        setVisibleColumns(nextSession.topColumns)
        setShowColumnPicker(false)

        setExportSelectedCols(nextSession.topColumns)
        setExportStartRow("1")
        setExportEndRow(
          String(
            Math.max(
              1,
              Math.min(nextSession.overview.rowCount || 1, PARQUET_WORKBENCH_LIMITS.maxExportRows),
            ),
          ),
        )
        setExportArtifact(null)

        // Reset stale SQL results when switching datasets
        setSqlResult(null)
        setMountedSqlColumns([])
        if (nextSession.datasetKind === "parquet") {
          setSqlText("SELECT * FROM read_parquet('dataset.parquet') LIMIT 100;")
        } else {
          setSqlText("SELECT * FROM dataset LIMIT 100;")
        }

        // Unmount previous virtual file from DuckDB only if already initialized (never trigger lazy init!)
        if (duckDbRef.current?.isReady) {
          void duckDbRef.current.unmountDataset()
        }

        if (options?.switchToPreview && nextSession.datasetKind === "parquet") {
          setActiveTab("preview")
        }
        return true
      } catch (cause) {
        if (seq !== loadSeqRef.current) return false
        applyError(cause, "corruptedParquet")
        return false
      } finally {
        if (seq === loadSeqRef.current) {
          setLoadingDataset(false)
        }
      }
    },
    [applyError],
  )

  // Fetch current preview page window via zero-WASM hyparquet
  useEffect(() => {
    if (!dataset || dataset.datasetKind !== "parquet" || !dataset.metadata) {
      setPreviewRows((prev) => (prev.length === 0 ? prev : []))
      setLoadingPreview(false)
      return
    }
    const totalRows = dataset.overview.rowCount
    if (totalRows <= 0) {
      setPreviewRows((prev) => (prev.length === 0 ? prev : []))
      setLoadingPreview(false)
      return
    }
    const rowStart = previewPage * previewPageSize
    const rowEnd = Math.min(totalRows, rowStart + previewPageSize)
    if (rowStart >= totalRows) {
      setPreviewPage(0)
      return
    }

    const seq = ++previewSeqRef.current
    setLoadingPreview(true)
    void readParquetRowWindow(dataset.file, dataset.metadata, {
      rowStart,
      rowEnd,
    })
      .then((rows) => {
        if (seq !== previewSeqRef.current) return
        setPreviewRows(rows)
      })
      .catch((cause) => {
        if (seq !== previewSeqRef.current) return
        applyErrorRef.current(cause, "corruptedParquet")
      })
      .finally(() => {
        if (seq === previewSeqRef.current) {
          setLoadingPreview(false)
        }
      })
  }, [dataset, previewPage, previewPageSize])

  const handleLoadSample = useCallback(async () => {
    const sampleFile = createSampleParquetFile()
    const ok = await loadDatasetFile(sampleFile)
    if (ok) {
      toast({ title: t("sampleLoaded") })
    }
  }, [loadDatasetFile, t, toast])

  const handleClearDataset = useCallback(() => {
    loadSeqRef.current += 1
    previewSeqRef.current += 1
    exportSeqRef.current += 1
    sqlSeqRef.current += 1
    setDataset(null)
    setPreviewRows([])
    setPreviewPage(0)
    setPreviewSearch("")
    setSortState(null)
    setVisibleColumns([])
    setInspectedCell(null)
    setExportSelectedCols([])
    setExportArtifact(null)
    setSqlResult(null)
    setMountedSqlColumns([])
    setErrorState(null)
    if (duckDbRef.current?.isReady) {
      void duckDbRef.current.unmountDataset()
    }
  }, [])

  const parseTabularDraft = useCallback(
    (rawText: string, format: TabularImportFormat) => {
      try {
        const parsed = parseTabularTextInput(rawText, format)
        setCreateParsed({
          detectedFormat: parsed.detectedFormat,
          rows: parsed.rows,
          columns: parsed.columns,
        })
        setCreatedParquet(null)
        setErrorState(null)
        return true
      } catch (cause) {
        applyError(cause, "invalidTextFormat")
        return false
      }
    },
    [applyError],
  )

  // Handle cross-tool incoming transfers safely (never corrupt existing dataset on invalid transfer)
  useIncomingInput((transfer) => {
    const action = unwrapIncomingDatasetInput(transfer)
    if (action.kind === "invalid") {
      applyError(new ParquetWorkbenchError(action.code, action.detail ?? ""))
      return
    }
    if (action.kind === "dataset-file") {
      void loadDatasetFile(action.file).then((ok) => {
        if (ok) toast({ title: t("incomingLoaded") })
      })
      return
    }
    if (action.kind === "tabular-file") {
      void action.file
        .text()
        .then((text) => {
          setActiveTab("convert")
          setConvertSubMode("create")
          setCreateFormat(action.suggestedFormat)
          setCreateText(text)
          parseTabularDraft(text, action.suggestedFormat)
          toast({ title: t("incomingLoaded") })
        })
        .catch((cause) => applyError(cause, "invalidTextFormat"))
      return
    }
    if (action.kind === "text") {
      setActiveTab("convert")
      setConvertSubMode("create")
      setCreateFormat(action.suggestedFormat)
      setCreateText(action.text)
      parseTabularDraft(action.text, action.suggestedFormat)
      toast({ title: t("incomingLoaded") })
    }
  })

  usePasteFiles((files) => {
    const first = files[0]
    if (first) {
      void loadDatasetFile(first)
    }
  })

  // Filtered & sorted preview rows in current window
  const activeVisibleColumns = useMemo(() => {
    if (!dataset) return []
    const allowed = new Set(visibleColumns)
    const filtered = dataset.topColumns.filter((col) => allowed.has(col))
    return filtered.length > 0 ? filtered : dataset.topColumns
  }, [dataset, visibleColumns])

  const filteredPreviewRows = useMemo(
    () => filterAndSortRows(previewRows, activeVisibleColumns, previewSearch, sortState),
    [previewRows, activeVisibleColumns, previewSearch, sortState],
  )

  const previewCsvForSendTo = useMemo(() => {
    if (activeVisibleColumns.length === 0 || filteredPreviewRows.length === 0) return ""
    try {
      return serializeRowsToCsv(activeVisibleColumns, filteredPreviewRows, {
        escapeFormulas: true,
        includeBom: false,
      })
    } catch {
      return ""
    }
  }, [activeVisibleColumns, filteredPreviewRows])

  const totalPreviewPages = useMemo(() => {
    if (!dataset || dataset.overview.rowCount <= 0) return 1
    return Math.max(1, Math.ceil(dataset.overview.rowCount / previewPageSize))
  }, [dataset, previewPageSize])

  const toggleSortColumn = useCallback((col: string) => {
    setSortState((prev) => {
      if (!prev || prev.column !== col) return { column: col, direction: "asc" }
      if (prev.direction === "asc") return { column: col, direction: "desc" }
      return null
    })
  }, [])

  const toggleVisibleColumn = useCallback((col: string) => {
    setVisibleColumns((prev) => {
      if (prev.includes(col)) {
        if (prev.length <= 1) return prev
        return prev.filter((item) => item !== col)
      }
      return [...prev, col]
    })
  }, [])

  // Schema & KV search filtering
  const filteredSchemaFields = useMemo(() => {
    if (!dataset) return []
    const needle = schemaSearch.trim().toLowerCase()
    if (!needle) return dataset.schemaFields
    return dataset.schemaFields.filter(
      (field) =>
        field.path.toLowerCase().includes(needle) ||
        field.physicalType.toLowerCase().includes(needle) ||
        field.logicalType.toLowerCase().includes(needle) ||
        field.repetition.toLowerCase().includes(needle),
    )
  }, [dataset, schemaSearch])

  const filteredKvMetadata = useMemo(() => {
    if (!dataset) return []
    const needle = schemaSearch.trim().toLowerCase()
    if (!needle) return dataset.kvMetadata
    return dataset.kvMetadata.filter(
      (kv) =>
        kv.key.toLowerCase().includes(needle) ||
        kv.rawValue.toLowerCase().includes(needle),
    )
  }, [dataset, schemaSearch])

  // Convert: Parquet -> Export
  const handleRunExport = useCallback(async () => {
    if (!dataset || dataset.datasetKind !== "parquet" || !dataset.metadata) {
      applyError(new ParquetWorkbenchError("emptyDataset"))
      return
    }
    if (exportSelectedCols.length === 0) {
      applyError(new ParquetWorkbenchError("emptyDataset"))
      return
    }

    let range: { rowStart: number; rowEnd: number; count: number }
    try {
      range = parseExportRowRange(exportStartRow, exportEndRow, dataset.overview.rowCount)
    } catch (cause) {
      applyError(cause, "invalidRowRange")
      return
    }

    const seq = ++exportSeqRef.current
    setExportBusy(true)
    setErrorState(null)

    try {
      const artifact = await exportParquetWindowToFormat({
        file: dataset.file,
        metadata: dataset.metadata,
        columns: exportSelectedCols,
        rowStart: range.rowStart,
        rowEnd: range.rowEnd,
        format: exportFormat,
        csvEscapeFormulas: exportEscapeFormula,
        csvIncludeBom: exportIncludeBom,
      })
      if (seq !== exportSeqRef.current) return
      setExportArtifact(artifact)
    } catch (cause) {
      if (seq !== exportSeqRef.current) return
      applyError(cause, "corruptedParquet")
    } finally {
      if (seq === exportSeqRef.current) {
        setExportBusy(false)
      }
    }
  }, [
    dataset,
    exportSelectedCols,
    exportStartRow,
    exportEndRow,
    exportFormat,
    exportEscapeFormula,
    exportIncludeBom,
    applyError,
  ])

  const handleUploadTabularTextFile = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0]
      event.target.value = ""
      if (!file) return
      try {
        validateTabularTextFile(file)
        const text = await readFileAsUtf8Text(file)
        // Parse & validate BEFORE replacing existing draft/schema state
        const parsed = parseTabularTextInput(text, createFormat)
        setCreateText(text)
        setCreateParsed({
          detectedFormat: parsed.detectedFormat,
          rows: parsed.rows,
          columns: parsed.columns,
        })
        setCreatedParquet(null)
        setErrorState(null)
      } catch (cause) {
        applyError(cause, "invalidTextFormat")
      }
    },
    [createFormat, applyError],
  )

  const handleUpdateCreateColumnType = useCallback((colName: string, nextType: ParquetConvertTargetType) => {
    setCreateParsed((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        columns: prev.columns.map((col) => (col.name === colName ? { ...col, type: nextType } : col)),
      }
    })
    setCreatedParquet(null)
  }, [])

  const handleUpdateCreateColumnNullable = useCallback((colName: string, nullable: boolean) => {
    setCreateParsed((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        columns: prev.columns.map((col) => (col.name === colName ? { ...col, nullable } : col)),
      }
    })
    setCreatedParquet(null)
  }, [])

  const handleBuildParquet = useCallback(() => {
    if (!createParsed) {
      if (!parseTabularDraft(createText, createFormat)) return
      return
    }
    setCreateBusy(true)
    setErrorState(null)
    try {
      const built = coerceAndWriteParquetBytes(createParsed.rows, createParsed.columns, [
        {
          key: "tool_station_source",
          value: JSON.stringify({ format: createParsed.detectedFormat, rows: createParsed.rows.length }),
        },
      ])
      const fileName = buildExportOutputFileName("converted-table", "", ".parquet")
      const outFile = new File([built.bytes], fileName, {
        type: "application/vnd.apache.parquet",
      })
      setCreatedParquet({
        file: outFile,
        rowCount: built.rowCount,
        columnCount: built.columnCount,
        coercedNullCount: built.coercedNullCount,
      })
    } catch (cause) {
      applyError(cause, "corruptedParquet")
    } finally {
      setCreateBusy(false)
    }
  }, [createParsed, createText, createFormat, parseTabularDraft, applyError])

  // DuckDB-WASM strict lazy on-demand initialization
  const ensureDuckDbReady = useCallback(async (): Promise<DuckDbWorkbenchSession> => {
    if (!duckDbRef.current) {
      duckDbRef.current = new DuckDbWorkbenchSession()
    }
    const session = duckDbRef.current
    if (!session.isReady) {
      setDuckDbState("loading")
      setDuckDbProgress(null)
      try {
        const info = await session.initialize((progress) => {
          setDuckDbProgress(progress)
        })
        setDuckDbInfo(info)
        setDuckDbState("ready")
      } catch (cause) {
        setDuckDbState("idle")
        setDuckDbProgress(null)
        throw cause
      }
    }
    if (dataset) {
      const described = await session.mountDataset(dataset.file, dataset.datasetKind)
      setMountedSqlColumns(described.columns)
    }
    return session
  }, [dataset])

  const handleInitDuckDb = useCallback(async () => {
    setErrorState(null)
    try {
      await ensureDuckDbReady()
    } catch (cause) {
      applyError(cause, "sqlInitFailed")
    }
  }, [ensureDuckDbReady, applyError])

  const handleReleaseDuckDb = useCallback(async () => {
    sqlSeqRef.current += 1
    const session = duckDbRef.current
    duckDbRef.current = null
    setDuckDbState("idle")
    setDuckDbInfo(null)
    setDuckDbProgress(null)
    setMountedSqlColumns([])
    setSqlBusy(false)
    if (session) {
      await session.dispose()
    }
  }, [])

  const handleRunSql = useCallback(async () => {
    const seq = ++sqlSeqRef.current
    setSqlBusy(true)
    setErrorState(null)

    try {
      const session = await ensureDuckDbReady()
      if (seq !== sqlSeqRef.current) return
      const result = await session.executeQuery(sqlText, {
        maxRows: sqlRowLimit,
      })
      if (seq !== sqlSeqRef.current) return
      setSqlResult(result)
    } catch (cause) {
      if (seq !== sqlSeqRef.current) return
      applyError(cause, "sqlQueryFailed")
    } finally {
      if (seq === sqlSeqRef.current) {
        setSqlBusy(false)
      }
    }
  }, [ensureDuckDbReady, sqlText, sqlRowLimit, applyError])

  const handleCancelSql = useCallback(async () => {
    sqlSeqRef.current += 1
    setSqlBusy(false)
    if (duckDbRef.current) {
      await duckDbRef.current.cancelQuery()
    }
  }, [])

  const sqlTemplates = useMemo(() => {
    const cols =
      dataset && dataset.schemaFields.length > 0
        ? dataset.schemaFields
            .filter((f) => f.depth === 0)
            .map((f) => ({
              name: f.name,
              physicalType: f.physicalType,
              logicalType: f.logicalType,
            }))
        : mountedSqlColumns.map((c) => ({
            name: c.name,
            physicalType: c.type,
            logicalType: c.type,
          }))
    return getDuckDbSqlTemplates(dataset?.datasetKind ?? "parquet", cols)
  }, [dataset, mountedSqlColumns])

  const sqlExportText = useMemo(() => {
    if (!sqlResult || sqlResult.columns.length === 0) return ""
    const colNames = sqlResult.columns.map((c) => c.name)
    try {
      if (sqlExportFormat === "csv") {
        return serializeRowsToCsv(colNames, sqlResult.rows, { escapeFormulas: true })
      }
      if (sqlExportFormat === "jsonl") {
        return serializeRowsToJsonl(colNames, sqlResult.rows)
      }
      return serializeRowsToJson(colNames, sqlResult.rows, true)
    } catch {
      return ""
    }
  }, [sqlResult, sqlExportFormat])

  const sqlExportFile = useMemo(() => {
    if (!sqlExportText) return null
    const ext = sqlExportFormat === "csv" ? ".csv" : sqlExportFormat === "jsonl" ? ".jsonl" : ".json"
    const mime =
      sqlExportFormat === "csv"
        ? "text/csv;charset=utf-8"
        : sqlExportFormat === "jsonl"
          ? "application/x-ndjson;charset=utf-8"
          : "application/json;charset=utf-8"
    return new File([sqlExportText], buildExportOutputFileName(dataset?.overview.fileName ?? "query", "sql", ext), {
      type: mime,
    })
  }, [sqlExportText, sqlExportFormat, dataset])

  const handleCopyText = useCallback(
    async (text: string) => {
      if (!text) return
      const ok = await copyTextToClipboard(text)
      if (ok) {
        toast({ title: t("previewCopied") })
      }
    },
    [t, toast],
  )

  const progressPct = useMemo(() => {
    if (!duckDbProgress || duckDbProgress.bytesTotal <= 0) return 0
    return Math.min(100, Math.round((duckDbProgress.bytesLoaded / duckDbProgress.bytesTotal) * 100))
  }, [duckDbProgress])

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-[var(--md-sys-color-on-surface)]">
              {t("title")}
            </h1>
            <Badge variant="secondary" className="gap-1">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {t("localOnlyBadge")}
            </Badge>
            <Badge variant="outline" className="gap-1">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {t("zeroWasmBadge")}
            </Badge>
          </div>
          <p className="max-w-3xl text-sm text-[var(--md-sys-color-on-surface-variant)]">
            {t("subtitle")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={loadingDataset}
            onClick={() => void handleLoadSample()}
          >
            {loadingDataset ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            )}
            {t("loadSample")}
          </Button>
          {dataset && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loadingDataset}
              onClick={handleClearDataset}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              {t("clearDataset")}
            </Button>
          )}
        </div>
      </div>

      {/* File Drop Zone */}
      <FileDropZone
        accept={DATASET_FILE_ACCEPT}
        maxBytes={PARQUET_WORKBENCH_LIMITS.maxInputBytes}
        disabled={loadingDataset}
        title={t("dropTitle")}
        hint={t("dropHint")}
        onFiles={(files) => {
          const first = files[0]
          if (first) void loadDatasetFile(first)
        }}
      >
        {dataset
          ? (browse) => (
              <div className="rounded-[inherit] border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
                      <Database className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-semibold text-[var(--md-sys-color-on-surface)]">
                          {dataset.overview.fileName}
                        </span>
                        <Badge variant="outline">
                          {dataset.datasetKind === "parquet"
                            ? t("parquetVersionValue").replace("{version}", String(dataset.overview.version))
                            : dataset.magicKind === "arrow-file"
                              ? t("arrowFileFormat")
                              : t("arrowStreamFormat")}
                        </Badge>
                        {dataset.datasetKind === "arrow" && (
                          <Badge variant="secondary">{t("arrowModeBadge")}</Badge>
                        )}
                      </div>
                      {dataset.overview.createdBy && (
                        <p className="truncate text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {t("createdByLabel")} {dataset.overview.createdBy}
                        </p>
                      )}
                    </div>
                  </div>
                  <Button type="button" variant="outline" size="sm" onClick={browse} disabled={loadingDataset}>
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    {t("replaceFile")}
                  </Button>
                </div>

                {/* KPI Overview Bar */}
                <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                  <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] px-3 py-2">
                    <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">{t("kpiRows")}</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      {dataset.datasetKind === "parquet"
                        ? dataset.overview.rowCount.toLocaleString()
                        : dataset.overview.rowCountText}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] px-3 py-2">
                    <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">{t("kpiColumns")}</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      {dataset.datasetKind === "parquet" ? dataset.overview.columnCount : "-"}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] px-3 py-2">
                    <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">{t("kpiRowGroups")}</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      {dataset.datasetKind === "parquet" ? dataset.overview.rowGroupCount : "-"}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] px-3 py-2">
                    <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">{t("kpiCodecs")}</div>
                    <div className="mt-0.5 truncate font-mono text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      {dataset.overview.codecs.length > 0
                        ? dataset.overview.codecs.join(", ")
                        : t("codecNone")}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] px-3 py-2">
                    <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">{t("kpiFileSize")}</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      {formatByteSize(dataset.overview.fileSize)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] px-3 py-2">
                    <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("kpiCompressionRatio")}
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      {t("compressionSaved").replace(
                        "{pct}",
                        String(Math.round(dataset.overview.compressionRatio * 100)),
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )
          : undefined}
      </FileDropZone>

      {/* Error Alert Banner */}
      {errorState && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] px-4 py-3 text-[var(--md-sys-color-on-error-container)]"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-1 text-sm">
            <p className="font-semibold">{errorState.title}</p>
            <p className="opacity-90">{errorState.description}</p>
            {errorState.detail && (
              <p className="break-all font-mono text-xs opacity-80">{errorState.detail}</p>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setErrorState(null)}
            aria-label={t("cellDetailClose")}
          >
            ×
          </Button>
        </div>
      )}

      {/* 4 Main Mode Tabs */}
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as WorkbenchTab)} className="space-y-4">
        <TabsList className="grid w-full grid-cols-2 gap-1 sm:grid-cols-4">
          <TabsTrigger value="preview" className="gap-1.5">
            <Table2 className="h-4 w-4" aria-hidden="true" />
            {t("tabPreview")}
          </TabsTrigger>
          <TabsTrigger value="schema" className="gap-1.5">
            <Layers className="h-4 w-4" aria-hidden="true" />
            {t("tabSchema")}
          </TabsTrigger>
          <TabsTrigger value="convert" className="gap-1.5">
            <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
            {t("tabConvert")}
          </TabsTrigger>
          <TabsTrigger value="sql" className="gap-1.5">
            <DatabaseZap className="h-4 w-4" aria-hidden="true" />
            {t("tabSql")}
          </TabsTrigger>
        </TabsList>

        {/* ================= TAB 1: INSTANT PREVIEW ================= */}
        <TabsContent value="preview" className="space-y-4">
          <Card>
            <CardContent className="space-y-4 pt-5">
              {/* Preview Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative min-w-[220px] flex-1">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--md-sys-color-on-surface-variant)]"
                    aria-hidden="true"
                  />
                  <Input
                    data-primary-input
                    value={previewSearch}
                    onChange={(e) => setPreviewSearch(e.target.value)}
                    placeholder={t("previewSearchPlaceholder")}
                    className="pl-9"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {dataset?.datasetKind === "parquet" && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setShowColumnPicker((v) => !v)}
                      >
                        <Columns3 className="h-4 w-4" aria-hidden="true" />
                        {t("previewColumnsToggle")} ({activeVisibleColumns.length}/{dataset.topColumns.length})
                      </Button>

                      <Select
                        value={String(previewPageSize)}
                        onValueChange={(val) => {
                          setPreviewPageSize(Number(val))
                          setPreviewPage(0)
                        }}
                      >
                        <SelectTrigger className="h-9 w-[140px]" aria-label={t("previewPageSize")}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {PAGE_SIZE_OPTIONS.map((size) => (
                            <SelectItem key={size} value={String(size)}>
                              {t("previewRowsPerPage").replace("{count}", String(size))}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>

                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!previewCsvForSendTo}
                        onClick={() => void handleCopyText(previewCsvForSendTo)}
                      >
                        <Copy className="h-4 w-4" aria-hidden="true" />
                        {t("previewExportCurrentCsv")}
                      </Button>

                      <SendToMenu
                        value={previewCsvForSendTo}
                        source="parquet-preview-csv"
                        filename={buildExportOutputFileName(dataset.overview.fileName, "page", ".csv")}
                        disabled={!previewCsvForSendTo}
                      />
                    </>
                  )}
                </div>
              </div>

              {/* Column Visibility Picker */}
              {showColumnPicker && dataset?.datasetKind === "parquet" && (
                <div className="space-y-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                      {t("previewColumnsToggle")}
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setVisibleColumns(dataset.topColumns)}
                      >
                        {t("previewShowAllCols")}
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {dataset.topColumns.map((col) => {
                      const checked = activeVisibleColumns.includes(col)
                      return (
                        <label
                          key={col}
                          className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--md-sys-color-on-surface)]"
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={() => toggleVisibleColumn(col)}
                          />
                          <span className="font-mono">{col}</span>
                        </label>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Content area */}
              {!dataset ? (
                <div className="rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-10 text-center">
                  <Table2 className="mx-auto mb-3 h-10 w-10 text-[var(--md-sys-color-on-surface-variant)]" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("previewEmptyTitle")}
                  </h2>
                  <p className="mx-auto mt-1.5 max-w-md text-sm text-[var(--md-sys-color-on-surface-variant)]">
                    {t("previewEmptyDesc")}
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="mt-4"
                    onClick={() => void handleLoadSample()}
                  >
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                    {t("loadSample")}
                  </Button>
                </div>
              ) : dataset.datasetKind === "arrow" ? (
                <div className="rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-8 text-center">
                  <DatabaseZap className="mx-auto mb-3 h-10 w-10 text-[var(--md-sys-color-primary)]" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("previewArrowNoticeTitle")}
                  </h2>
                  <p className="mx-auto mt-1.5 max-w-lg text-sm text-[var(--md-sys-color-on-surface-variant)]">
                    {t("previewArrowNoticeDesc")}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    className="mt-4"
                    onClick={() => setActiveTab("sql")}
                  >
                    <DatabaseZap className="h-4 w-4" aria-hidden="true" />
                    {t("previewJumpToSql")}
                  </Button>
                </div>
              ) : (
                <>
                  {/* Pagination & Hints */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    <div className="flex flex-wrap items-center gap-3">
                      <span>
                        {t("previewRangeSummary")
                          .replace("{start}", String(dataset.overview.rowCount > 0 ? previewPage * previewPageSize + 1 : 0))
                          .replace("{end}", String(Math.min(dataset.overview.rowCount, (previewPage + 1) * previewPageSize)))
                          .replace("{total}", dataset.overview.rowCount.toLocaleString())}
                      </span>
                      {previewSearch.trim() && (
                        <Badge variant="secondary">
                          {t("previewFilteredSummary")
                            .replace("{shown}", String(filteredPreviewRows.length))
                            .replace("{window}", String(previewRows.length))}
                        </Badge>
                      )}
                      <span className="hidden md:inline">{t("previewClickCellHint")}</span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={previewPage <= 0 || loadingPreview}
                        onClick={() => setPreviewPage((p) => Math.max(0, p - 1))}
                      >
                        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                        {t("previewPrevPage")}
                      </Button>
                      <span className="px-2 font-mono">
                        {t("previewPageIndicator")
                          .replace("{page}", String(previewPage + 1))
                          .replace("{totalPages}", String(totalPreviewPages))}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={previewPage + 1 >= totalPreviewPages || loadingPreview}
                        onClick={() => setPreviewPage((p) => Math.min(totalPreviewPages - 1, p + 1))}
                      >
                        {t("previewNextPage")}
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>

                  {/* Data Table */}
                  <div className="overflow-x-auto rounded-xl border border-[var(--md-sys-color-outline-variant)]">
                    {loadingPreview ? (
                      <div className="flex items-center justify-center gap-2 py-12 text-sm text-[var(--md-sys-color-on-surface-variant)]">
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        {t("previewLoadingRows")}
                      </div>
                    ) : filteredPreviewRows.length === 0 ? (
                      <div className="py-10 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                        {t("previewNoMatches")}
                      </div>
                    ) : (
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                            <th className="sticky left-0 z-10 w-12 bg-[var(--md-sys-color-surface-container-low)] px-3 py-2.5 font-mono font-medium text-[var(--md-sys-color-on-surface-variant)]">
                              {t("previewRowNumber")}
                            </th>
                            {activeVisibleColumns.map((col) => {
                              const isSorted = sortState?.column === col
                              return (
                                <th
                                  key={col}
                                  className="whitespace-nowrap px-3 py-2.5 font-medium text-[var(--md-sys-color-on-surface)]"
                                >
                                  <button
                                    type="button"
                                    onClick={() => toggleSortColumn(col)}
                                    title={t("previewSortHint")}
                                    className="inline-flex items-center gap-1 font-mono hover:text-[var(--md-sys-color-primary)]"
                                  >
                                    <span>{col}</span>
                                    {isSorted ? (
                                      sortState.direction === "asc" ? (
                                        <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                                      ) : (
                                        <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                                      )
                                    ) : (
                                      <ArrowUpDown className="h-3 w-3 opacity-40" aria-hidden="true" />
                                    )}
                                  </button>
                                </th>
                              )
                            })}
                          </tr>
                        </thead>
                        <tbody>
                          {filteredPreviewRows.map((row, idx) => {
                            const absoluteRowNum = previewPage * previewPageSize + idx + 1
                            return (
                              <tr
                                key={absoluteRowNum}
                                className="border-b border-md-outline-variant/50 last:border-b-0 hover:bg-md-surface-container-low/70"
                              >
                                <td className="sticky left-0 bg-[var(--md-sys-color-surface-container-lowest)] px-3 py-2 font-mono text-[var(--md-sys-color-on-surface-variant)]">
                                  {absoluteRowNum}
                                </td>
                                {activeVisibleColumns.map((col) => {
                                  const cell = formatCellValue(row[col])
                                  const interactive =
                                    cell.truncated || cell.kind === "json" || cell.kind === "binary" || cell.kind === "bigint"
                                  return (
                                    <td
                                      key={col}
                                      className="max-w-[280px] whitespace-nowrap px-3 py-2 font-mono text-[var(--md-sys-color-on-surface)]"
                                    >
                                      {cell.kind === "null" ? (
                                        <span className="rounded bg-[var(--md-sys-color-surface-container-high)] px-1.5 py-0.5 text-[11px] italic text-[var(--md-sys-color-on-surface-variant)]">
                                          NULL
                                        </span>
                                      ) : interactive ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setInspectedCell({
                                              rowNumber: absoluteRowNum,
                                              column: col,
                                              kind: cell.kind,
                                              full: cell.full,
                                            })
                                          }
                                          className="inline-flex max-w-full items-center gap-1 truncate rounded px-1 py-0.5 text-left underline decoration-dotted underline-offset-2 hover:bg-[var(--md-sys-color-primary-container)] hover:text-[var(--md-sys-color-on-primary-container)]"
                                        >
                                          <Eye className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
                                          <span className="truncate">{cell.display}</span>
                                        </button>
                                      ) : (
                                        <span className="block truncate">{cell.display}</span>
                                      )}
                                    </td>
                                  )
                                })}
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ================= TAB 2: SCHEMA & ROWGROUP AUDIT ================= */}
        <TabsContent value="schema" className="space-y-4">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--md-sys-color-on-surface-variant)]"
              aria-hidden="true"
            />
            <Input
              data-primary-input
              value={schemaSearch}
              onChange={(e) => setSchemaSearch(e.target.value)}
              placeholder={t("schemaSearchPlaceholder")}
              className="pl-9"
            />
          </div>

          {!dataset || dataset.datasetKind !== "parquet" ? (
            <Card>
              <CardContent className="py-10 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                {t("schemaEmpty")}
              </CardContent>
            </Card>
          ) : (
            <>
              {/* Physical / Logical Schema */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <FileCode2 className="h-4 w-4" aria-hidden="true" />
                    {t("schemaSectionTitle")} ({filteredSchemaFields.length})
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {filteredSchemaFields.length === 0 ? (
                    <p className="text-sm text-[var(--md-sys-color-on-surface-variant)]">{t("schemaNoMatch")}</p>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-[var(--md-sys-color-outline-variant)]">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                            <th className="px-3 py-2 font-medium">{t("schemaColName")}</th>
                            <th className="px-3 py-2 font-medium">{t("schemaColPhysical")}</th>
                            <th className="px-3 py-2 font-medium">{t("schemaColLogical")}</th>
                            <th className="px-3 py-2 font-medium">{t("schemaColRepetition")}</th>
                            <th className="px-3 py-2 font-medium">{t("schemaColLength")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredSchemaFields.map((field) => (
                            <tr
                              key={field.path}
                              className="border-b border-md-outline-variant/50 last:border-b-0"
                            >
                              <td className="px-3 py-2 font-mono font-medium text-[var(--md-sys-color-on-surface)]">
                                <span style={{ paddingLeft: `${field.depth * 14}px` }}>{field.path}</span>
                              </td>
                              <td className="px-3 py-2 font-mono">
                                <Badge variant="secondary">{field.physicalType}</Badge>
                              </td>
                              <td className="px-3 py-2 font-mono text-[var(--md-sys-color-on-surface-variant)]">
                                {field.logicalType}
                              </td>
                              <td className="px-3 py-2">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono text-[11px]">{field.repetition}</span>
                                  <Badge variant={field.nullable ? "outline" : "default"}>
                                    {field.nullable ? t("schemaNullableYes") : t("schemaNullableNo")}
                                  </Badge>
                                </div>
                              </td>
                              <td className="px-3 py-2 font-mono text-[var(--md-sys-color-on-surface-variant)]">
                                {field.typeLength ?? "-"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Key-Value Metadata */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">
                    {t("kvSectionTitle")} ({filteredKvMetadata.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {dataset.kvMetadata.length === 0 ? (
                    <p className="text-sm text-[var(--md-sys-color-on-surface-variant)]">{t("kvEmpty")}</p>
                  ) : filteredKvMetadata.length === 0 ? (
                    <p className="text-sm text-[var(--md-sys-color-on-surface-variant)]">{t("schemaNoMatch")}</p>
                  ) : (
                    filteredKvMetadata.map((kv) => (
                      <div
                        key={kv.key}
                        className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                              {kv.key}
                            </span>
                            {kv.isJson && <Badge variant="secondary">{t("kvJsonBadge")}</Badge>}
                            <span className="font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                              {formatByteSize(kv.byteLength)}
                            </span>
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void handleCopyText(kv.formattedValue)}
                          >
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            {t("kvCopy")}
                          </Button>
                        </div>
                        <pre className="mt-2 max-h-56 overflow-auto rounded-lg bg-[var(--md-sys-color-surface-container-lowest)] p-2.5 font-mono text-xs text-[var(--md-sys-color-on-surface)]">
                          {kv.formattedValue.slice(0, 12_000)}
                        </pre>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>

              {/* RowGroup & Column Chunk Compression Audit */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <HardDrive className="h-4 w-4" aria-hidden="true" />
                    {t("rgSectionTitle")} ({dataset.rowGroups.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  {dataset.rowGroups.map((rg) => (
                    <div
                      key={rg.index}
                      className="space-y-2.5 rounded-xl border border-[var(--md-sys-color-outline-variant)] p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                            {t("rgSummaryTitle").replace("{index}", String(rg.index + 1))}
                          </span>
                          <Badge variant="secondary">
                            {t("rgRowsBadge").replace("{count}", rg.numRows.toLocaleString())}
                          </Badge>
                        </div>
                        <span className="font-mono text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {t("rgSizeSummary")
                            .replace("{compressed}", formatByteSize(rg.totalCompressedBytes))
                            .replace("{uncompressed}", formatByteSize(rg.totalUncompressedBytes))
                            .replace("{pct}", String(Math.round(rg.compressionRatio * 100)))}
                        </span>
                      </div>

                      <div className="overflow-x-auto rounded-lg border border-md-outline-variant/80">
                        <table className="w-full border-collapse text-left text-xs">
                          <thead>
                            <tr className="border-b border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                              <th className="px-2.5 py-2 font-medium">{t("rgColPath")}</th>
                              <th className="px-2.5 py-2 font-medium">{t("rgColCodec")}</th>
                              <th className="px-2.5 py-2 font-medium">{t("rgColEncodings")}</th>
                              <th className="px-2.5 py-2 font-medium">{t("rgColValues")}</th>
                              <th className="px-2.5 py-2 font-medium">{t("rgColNulls")}</th>
                              <th className="px-2.5 py-2 font-medium">{t("rgColSizes")}</th>
                              <th className="px-2.5 py-2 font-medium">{t("rgColRatio")}</th>
                              <th className="px-2.5 py-2 font-medium">{t("rgColMinMax")}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rg.columns.map((chunk) => (
                              <tr
                                key={chunk.columnPath}
                                className="border-b border-md-outline-variant/40 last:border-b-0"
                              >
                                <td className="px-2.5 py-2 font-mono font-medium">{chunk.columnPath}</td>
                                <td className="px-2.5 py-2 font-mono">
                                  <Badge variant="outline">{chunk.codec}</Badge>
                                </td>
                                <td className="max-w-[160px] truncate px-2.5 py-2 font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                                  {chunk.encodings.join(", ") || "-"}
                                </td>
                                <td className="px-2.5 py-2 font-mono">{chunk.numValues.toLocaleString()}</td>
                                <td className="px-2.5 py-2 font-mono">
                                  {chunk.nullCount !== null ? chunk.nullCount.toLocaleString() : "-"}
                                </td>
                                <td className="whitespace-nowrap px-2.5 py-2 font-mono">
                                  {formatByteSize(chunk.compressedBytes)} / {formatByteSize(chunk.uncompressedBytes)}
                                </td>
                                <td className="px-2.5 py-2 font-mono">
                                  {Math.round(chunk.compressionRatio * 100)}%
                                </td>
                                <td className="max-w-[220px] truncate px-2.5 py-2 font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                                  {chunk.minDisplay !== null || chunk.maxDisplay !== null
                                    ? `${t("rgMinPrefix")} ${chunk.minDisplay ?? "-"} | ${t("rgMaxPrefix")} ${chunk.maxDisplay ?? "-"}`
                                    : t("rgNoStats")}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </>
          )}
        </TabsContent>

        {/* ================= TAB 3: BIDIRECTIONAL CONVERSION ================= */}
        <TabsContent value="convert" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedControl
              value={convertSubMode}
              onValueChange={(v) => setConvertSubMode(v as ConvertSubMode)}
              className="w-full sm:w-auto"
            >
              <SegmentedControlItem value="export">{t("convertSubExport")}</SegmentedControlItem>
              <SegmentedControlItem value="create">{t("convertSubCreate")}</SegmentedControlItem>
            </SegmentedControl>
          </div>

          {convertSubMode === "export" ? (
            <Card>
              <CardContent className="space-y-5 pt-5">
                {!dataset || dataset.datasetKind !== "parquet" ? (
                  <div className="space-y-4">
                    <div className="max-w-xs space-y-1.5">
                      <Label htmlFor="export-start-row-empty">{t("exportRowStart")}</Label>
                      <Input
                        id="export-start-row-empty"
                        data-primary-input
                        type="number"
                        min={1}
                        value={exportStartRow}
                        onChange={(e) => setExportStartRow(e.target.value)}
                      />
                    </div>
                    <p className="text-sm text-[var(--md-sys-color-on-surface-variant)]">
                      {t("exportNeedParquet")}
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="grid gap-4 md:grid-cols-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="export-start-row">{t("exportRowStart")}</Label>
                        <Input
                          id="export-start-row"
                          data-primary-input
                          type="number"
                          min={1}
                          max={Math.max(1, dataset.overview.rowCount)}
                          value={exportStartRow}
                          onChange={(e) => {
                            setExportStartRow(e.target.value)
                            setExportArtifact(null)
                          }}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="export-end-row">{t("exportRowEnd")}</Label>
                        <Input
                          id="export-end-row"
                          type="number"
                          min={1}
                          max={Math.max(1, dataset.overview.rowCount)}
                          value={exportEndRow}
                          onChange={(e) => {
                            setExportEndRow(e.target.value)
                            setExportArtifact(null)
                          }}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="export-format-select">{t("exportFormatLabel")}</Label>
                        <Select
                          value={exportFormat}
                          onValueChange={(v) => {
                            setExportFormat(v as ParquetExportFormat)
                            setExportArtifact(null)
                          }}
                        >
                          <SelectTrigger id="export-format-select">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="csv">{t("exportFormatCsv")}</SelectItem>
                            <SelectItem value="jsonl">{t("exportFormatJsonl")}</SelectItem>
                            <SelectItem value="json">{t("exportFormatJson")}</SelectItem>
                            <SelectItem value="xlsx">{t("exportFormatXlsx")}</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    {/* Column selector */}
                    <div className="space-y-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                          {t("exportColumnsLabel")
                            .replace("{selected}", String(exportSelectedCols.length))
                            .replace("{total}", String(dataset.topColumns.length))}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setExportSelectedCols(dataset.topColumns)
                            setExportArtifact(null)
                          }}
                        >
                          {t("exportSelectAllCols")}
                        </Button>
                      </div>
                      <div className="flex flex-wrap gap-3">
                        {dataset.topColumns.map((col) => {
                          const checked = exportSelectedCols.includes(col)
                          return (
                            <label
                              key={col}
                              className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--md-sys-color-on-surface)]"
                            >
                              <Checkbox
                                checked={checked}
                                onCheckedChange={() => {
                                  setExportArtifact(null)
                                  setExportSelectedCols((prev) =>
                                    prev.includes(col)
                                      ? prev.filter((item) => item !== col)
                                      : [...prev, col],
                                  )
                                }}
                              />
                              <span className="font-mono">{col}</span>
                            </label>
                          )
                        })}
                      </div>
                    </div>

                    {/* CSV Options */}
                    {exportFormat === "csv" && (
                      <div className="flex flex-wrap gap-5">
                        <label className="inline-flex items-center gap-2 text-xs text-[var(--md-sys-color-on-surface)]">
                          <Switch
                            checked={exportEscapeFormula}
                            onCheckedChange={(v) => {
                              setExportEscapeFormula(v)
                              setExportArtifact(null)
                            }}
                          />
                          <span>{t("exportCsvEscapeFormula")}</span>
                        </label>
                        <label className="inline-flex items-center gap-2 text-xs text-[var(--md-sys-color-on-surface)]">
                          <Switch
                            checked={exportIncludeBom}
                            onCheckedChange={(v) => {
                              setExportIncludeBom(v)
                              setExportArtifact(null)
                            }}
                          />
                          <span>{t("exportCsvBom")}</span>
                        </label>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("exportOomHint")}
                      </p>
                      <Button
                        type="button"
                        disabled={exportBusy || exportSelectedCols.length === 0}
                        onClick={() => void handleRunExport()}
                      >
                        {exportBusy ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                        )}
                        {exportBusy ? t("exportRunning") : t("exportRunBtn")}
                      </Button>
                    </div>

                    {/* Export Result */}
                    {exportArtifact && (
                      <div className="space-y-3 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2 text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                            <Check className="h-4 w-4 text-[var(--md-sys-color-primary)]" aria-hidden="true" />
                            <span>
                              {t("exportReadySummary")
                                .replace("{rows}", exportArtifact.rowCount.toLocaleString())
                                .replace("{cols}", String(exportArtifact.columnCount))
                                .replace("{size}", formatByteSize(exportArtifact.byteSize))}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <FileDownloadButton file={exportArtifact.file} label={t("exportDownloadBtn")} />
                            {exportArtifact.textContent !== null && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => void handleCopyText(exportArtifact.textContent ?? "")}
                              >
                                <Copy className="h-4 w-4" aria-hidden="true" />
                                {t("exportCopyTextBtn")}
                              </Button>
                            )}
                            {exportArtifact.textContent !== null ? (
                              <SendToMenu
                                value={exportArtifact.textContent}
                                source="parquet-convert-text"
                                filename={exportArtifact.file.name}
                              />
                            ) : (
                              <SendToMenu
                                value={exportArtifact.file}
                                source="parquet-convert-xlsx"
                                filename={exportArtifact.file.name}
                              />
                            )}
                          </div>
                        </div>

                        {exportArtifact.textContent !== null && (
                          <pre className="max-h-56 overflow-auto rounded-lg bg-[var(--md-sys-color-surface-container-lowest)] p-3 font-mono text-xs text-[var(--md-sys-color-on-surface)]">
                            {exportArtifact.textContent.slice(0, 8000)}
                          </pre>
                        )}
                      </div>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="space-y-5 pt-5">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="create-format-select">{t("createFormatLabel")}</Label>
                    <Select
                      value={createFormat}
                      onValueChange={(v) => {
                        setCreateFormat(v as TabularImportFormat)
                        setCreateParsed(null)
                        setCreatedParquet(null)
                      }}
                    >
                      <SelectTrigger id="create-format-select" className="w-[160px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="auto">{t("createFormatAuto")}</SelectItem>
                        <SelectItem value="csv">{t("createFormatCsv")}</SelectItem>
                        <SelectItem value="jsonl">{t("createFormatJsonl")}</SelectItem>
                        <SelectItem value="json">{t("createFormatJson")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={createFileInputRef}
                      type="file"
                      accept={TABULAR_TEXT_ACCEPT}
                      className="hidden"
                      tabIndex={-1}
                      onChange={(e) => void handleUploadTabularTextFile(e)}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => createFileInputRef.current?.click()}
                    >
                      <Upload className="h-4 w-4" aria-hidden="true" />
                      {t("createUploadTextFile")}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setCreateFormat("csv")
                        setCreateText(SAMPLE_CSV_FOR_PARQUET)
                        parseTabularDraft(SAMPLE_CSV_FOR_PARQUET, "csv")
                      }}
                    >
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                      {t("createLoadSampleCsv")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => parseTabularDraft(createText, createFormat)}
                    >
                      <RefreshCw className="h-4 w-4" aria-hidden="true" />
                      {t("createParseBtn")}
                    </Button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="create-tabular-textarea">{t("createInputLabel")}</Label>
                  <Textarea
                    id="create-tabular-textarea"
                    data-primary-input
                    rows={7}
                    value={createText}
                    onChange={(e) => {
                      setCreateText(e.target.value)
                      setCreateParsed(null)
                      setCreatedParquet(null)
                    }}
                    placeholder={t("createInputPlaceholder")}
                    className="font-mono text-xs"
                  />
                </div>

                {createParsed && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                        {t("createSchemaTitle")
                          .replace("{format}", createParsed.detectedFormat.toUpperCase())
                          .replace("{rows}", createParsed.rows.length.toLocaleString())
                          .replace("{cols}", String(createParsed.columns.length))}
                      </h3>
                      <Button type="button" disabled={createBusy} onClick={handleBuildParquet}>
                        {createBusy ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <Database className="h-4 w-4" aria-hidden="true" />
                        )}
                        {createBusy ? t("createBuilding") : t("createBuildBtn")}
                      </Button>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-[var(--md-sys-color-outline-variant)]">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                            <th className="px-3 py-2 font-medium">{t("createColName")}</th>
                            <th className="px-3 py-2 font-medium">{t("createColType")}</th>
                            <th className="px-3 py-2 font-medium">{t("createColNullable")}</th>
                            <th className="px-3 py-2 font-medium">{t("createColNulls")}</th>
                            <th className="px-3 py-2 font-medium">{t("createColSample")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {createParsed.columns.map((col) => (
                            <tr
                              key={col.name}
                              className="border-b border-md-outline-variant/50 last:border-b-0"
                            >
                              <td className="px-3 py-2 font-mono font-medium">{col.name}</td>
                              <td className="px-3 py-2">
                                <Select
                                  value={col.type}
                                  onValueChange={(val) =>
                                    handleUpdateCreateColumnType(col.name, val as ParquetConvertTargetType)
                                  }
                                >
                                  <SelectTrigger className="h-8 w-[130px] font-mono text-xs">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {CONVERT_TARGET_TYPES.map((typeOption) => (
                                      <SelectItem key={typeOption} value={typeOption}>
                                        {typeOption}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </td>
                              <td className="px-3 py-2">
                                <Checkbox
                                  checked={col.nullable}
                                  onCheckedChange={(checked) =>
                                    handleUpdateCreateColumnNullable(col.name, Boolean(checked))
                                  }
                                />
                              </td>
                              <td className="px-3 py-2 font-mono">{col.nullCount}</td>
                              <td className="max-w-[200px] truncate px-3 py-2 font-mono text-[var(--md-sys-color-on-surface-variant)]">
                                {col.sampleValue || "-"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {createdParquet && (
                  <div className="space-y-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                          {t("createResultSummary")
                            .replace("{rows}", createdParquet.rowCount.toLocaleString())
                            .replace("{cols}", String(createdParquet.columnCount))
                            .replace("{size}", formatByteSize(createdParquet.file.size))}
                        </p>
                        {createdParquet.coercedNullCount > 0 && (
                          <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {t("createCoercedNotice").replace("{count}", String(createdParquet.coercedNullCount))}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <FileDownloadButton file={createdParquet.file} label={t("createDownloadBtn")} />
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            void loadDatasetFile(createdParquet.file, { switchToPreview: true })
                          }
                        >
                          <Eye className="h-4 w-4" aria-hidden="true" />
                          {t("createInspectBtn")}
                        </Button>
                        <SendToMenu
                          value={createdParquet.file}
                          source="parquet-built-file"
                          filename={createdParquet.file.name}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* ================= TAB 4: LOCAL DUCKDB-WASM SQL ================= */}
        <TabsContent value="sql" className="space-y-4">
          {/* Lightweight Engine Status Card (Never auto-loads WASM) */}
          <Card>
            <CardContent className="space-y-3 pt-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      {t("sqlEngineCardTitle")}
                    </h2>
                    {duckDbState === "idle" && (
                      <Badge variant="outline">{t("sqlEngineIdleBadge")}</Badge>
                    )}
                    {duckDbState === "loading" && (
                      <Badge variant="secondary" className="gap-1">
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        {t("sqlEngineLoadingBadge")}
                      </Badge>
                    )}
                    {duckDbState === "ready" && duckDbInfo && (
                      <Badge variant="default">
                        {t("sqlEngineReadyBadge").replace("{variant}", duckDbInfo.variant.toUpperCase())}
                      </Badge>
                    )}
                  </div>
                  <p className="max-w-3xl text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {duckDbState === "ready" ? t("sqlEngineReadyDesc") : t("sqlEngineIdleDesc")}
                  </p>
                  {!dataset && (
                    <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("sqlNeedDatasetHint")}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {duckDbState !== "ready" ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={duckDbState === "loading"}
                      onClick={() => void handleInitDuckDb()}
                    >
                      {duckDbState === "loading" ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <DatabaseZap className="h-4 w-4" aria-hidden="true" />
                      )}
                      {t("sqlEngineInitBtn")}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={sqlBusy}
                      onClick={() => void handleReleaseDuckDb()}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      {t("sqlEngineReleaseBtn")}
                    </Button>
                  )}
                </div>
              </div>

              {duckDbState === "loading" && duckDbProgress && duckDbProgress.bytesTotal > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    <span>{t("sqlEngineProgress").replace("{pct}", String(progressPct))}</span>
                    <span className="font-mono">
                      {formatByteSize(duckDbProgress.bytesLoaded)} / {formatByteSize(duckDbProgress.bytesTotal)}
                    </span>
                  </div>
                  <Progress value={progressPct} />
                </div>
              )}
            </CardContent>
          </Card>

          {/* SQL Editor & Templates */}
          <Card>
            <CardContent className="space-y-4 pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                    {t("sqlTemplatesLabel")}
                  </span>
                  {sqlTemplates.map((tpl) => {
                    const labelKey =
                      tpl.id === "preview100"
                        ? "sqlTemplatePreview100"
                        : tpl.id === "summarize"
                          ? "sqlTemplateSummarize"
                          : tpl.id === "groupTopN"
                            ? "sqlTemplateGroupTopN"
                            : "sqlTemplateNullAudit"
                    return (
                      <Button
                        key={tpl.id}
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setSqlText(tpl.sql)}
                      >
                        {t(labelKey)}
                      </Button>
                    )
                  })}
                </div>
                <Badge variant="outline" className="font-mono text-[11px]">
                  {t("sqlVirtualSourceLabel")}
                </Badge>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="duckdb-sql-editor">{t("sqlEditorLabel")}</Label>
                <Textarea
                  id="duckdb-sql-editor"
                  data-primary-input
                  rows={6}
                  value={sqlText}
                  onChange={(e) => setSqlText(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                      e.preventDefault()
                      if (!sqlBusy) void handleRunSql()
                    }
                  }}
                  placeholder={t("sqlEditorPlaceholder")}
                  className="font-mono text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Label htmlFor="sql-row-limit-select" className="text-xs">
                    {t("sqlRowLimitLabel")}
                  </Label>
                  <Select
                    value={String(sqlRowLimit)}
                    onValueChange={(val) => setSqlRowLimit(Number(val))}
                  >
                    <SelectTrigger id="sql-row-limit-select" className="h-9 w-[150px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SQL_ROW_LIMIT_OPTIONS.map((cap) => (
                        <SelectItem key={cap} value={String(cap)}>
                          {t("sqlRowLimitOption").replace("{count}", cap.toLocaleString())}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-center gap-2">
                  {sqlBusy && (
                    <Button type="button" variant="outline" size="sm" onClick={() => void handleCancelSql()}>
                      <Square className="h-3.5 w-3.5" aria-hidden="true" />
                      {t("sqlCancelBtn")}
                    </Button>
                  )}
                  <Button
                    type="button"
                    disabled={sqlBusy || duckDbState === "loading"}
                    onClick={() => void handleRunSql()}
                  >
                    {sqlBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Play className="h-4 w-4" aria-hidden="true" />
                    )}
                    {sqlBusy ? t("sqlRunning") : t("sqlRunBtn")}
                  </Button>
                </div>
              </div>

              {/* SQL Result Table & Export */}
              {!sqlResult ? (
                <div className="rounded-xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] py-8 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                  {t("sqlNoResultYet")}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      <span className="font-mono font-medium text-[var(--md-sys-color-on-surface)]">
                        {t("sqlResultMeta")
                          .replace("{rows}", sqlResult.rowCount.toLocaleString())
                          .replace("{cols}", String(sqlResult.columns.length))
                          .replace("{ms}", String(sqlResult.elapsedMs))}
                      </span>
                      {sqlResult.truncated && (
                        <Badge variant="secondary">
                          {sqlResult.truncatedReason === "bytes"
                            ? t("sqlTruncatedBytes")
                            : t("sqlTruncatedRows").replace("{rows}", sqlResult.rowCount.toLocaleString())}
                        </Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <SegmentedControl
                        value={sqlExportFormat}
                        onValueChange={(v) => setSqlExportFormat(v as "csv" | "jsonl" | "json")}
                        className="h-8"
                      >
                        <SegmentedControlItem value="csv" className="px-2.5 py-1 text-xs">
                          CSV
                        </SegmentedControlItem>
                        <SegmentedControlItem value="jsonl" className="px-2.5 py-1 text-xs">
                          JSONL
                        </SegmentedControlItem>
                        <SegmentedControlItem value="json" className="px-2.5 py-1 text-xs">
                          JSON
                        </SegmentedControlItem>
                      </SegmentedControl>

                      <FileDownloadButton
                        file={sqlExportFile}
                        label={
                          sqlExportFormat === "csv"
                            ? t("sqlExportCsv")
                            : sqlExportFormat === "jsonl"
                              ? t("sqlExportJsonl")
                              : t("sqlExportJson")
                        }
                        variant="outline"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!sqlExportText}
                        onClick={() => void handleCopyText(sqlExportText)}
                      >
                        <Copy className="h-4 w-4" aria-hidden="true" />
                        {t("exportCopyTextBtn")}
                      </Button>
                      <SendToMenu
                        value={sqlExportText}
                        source="parquet-sql-result"
                        filename={sqlExportFile?.name}
                        disabled={!sqlExportText}
                      />
                    </div>
                  </div>

                  {sqlResult.rows.length === 0 ? (
                    <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] py-8 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                      {t("sqlEmptyResult")}
                    </div>
                  ) : (
                    <div className="max-h-[480px] overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)]">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead className="sticky top-0 z-10 bg-[var(--md-sys-color-surface-container-low)]">
                          <tr className="border-b border-[var(--md-sys-color-outline-variant)]">
                            <th className="w-12 px-3 py-2 font-mono text-[var(--md-sys-color-on-surface-variant)]">
                              {t("previewRowNumber")}
                            </th>
                            {sqlResult.columns.map((col) => (
                              <th key={col.name} className="whitespace-nowrap px-3 py-2 font-mono font-medium">
                                <div>{col.name}</div>
                                <div className="text-[10px] font-normal text-[var(--md-sys-color-on-surface-variant)]">
                                  {col.type}
                                </div>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {sqlResult.rows.map((row, rIdx) => (
                            <tr
                              key={rIdx}
                              className="border-b border-md-outline-variant/40 last:border-b-0 hover:bg-md-surface-container-low/70"
                            >
                              <td className="px-3 py-2 font-mono text-[var(--md-sys-color-on-surface-variant)]">
                                {rIdx + 1}
                              </td>
                              {sqlResult.columns.map((col) => {
                                const cell = formatCellValue(row[col.name])
                                const interactive =
                                  cell.truncated ||
                                  cell.kind === "json" ||
                                  cell.kind === "binary" ||
                                  cell.kind === "bigint"
                                return (
                                  <td key={col.name} className="max-w-[280px] whitespace-nowrap px-3 py-2 font-mono">
                                    {cell.kind === "null" ? (
                                      <span className="rounded bg-[var(--md-sys-color-surface-container-high)] px-1.5 py-0.5 text-[11px] italic text-[var(--md-sys-color-on-surface-variant)]">
                                        NULL
                                      </span>
                                    ) : interactive ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setInspectedCell({
                                            rowNumber: rIdx + 1,
                                            column: col.name,
                                            kind: cell.kind,
                                            full: cell.full,
                                          })
                                        }
                                        className="inline-flex max-w-full items-center gap-1 truncate rounded px-1 py-0.5 text-left underline decoration-dotted underline-offset-2 hover:bg-[var(--md-sys-color-primary-container)] hover:text-[var(--md-sys-color-on-primary-container)]"
                                      >
                                        <Eye className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
                                        <span className="truncate">{cell.display}</span>
                                      </button>
                                    ) : (
                                      <span className="block truncate">{cell.display}</span>
                                    )}
                                  </td>
                                )
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Cell Full Detail Dialog */}
      <Dialog open={inspectedCell !== null} onOpenChange={(open) => !open && setInspectedCell(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("cellDetailTitle")}</DialogTitle>
            <DialogDescription>
              {inspectedCell
                ? `${t("cellDetailColumn")} ${inspectedCell.column} · ${t("cellDetailRow")} #${inspectedCell.rowNumber} · ${t("cellDetailType")} ${inspectedCell.kind}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {inspectedCell && (
            <div className="space-y-3">
              <pre className="max-h-[380px] overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3 font-mono text-xs text-[var(--md-sys-color-on-surface)]">
                {inspectedCell.full}
              </pre>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleCopyText(inspectedCell.full)}
                >
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  {t("cellDetailCopy")}
                </Button>
                <Button type="button" size="sm" onClick={() => setInspectedCell(null)}>
                  {t("cellDetailClose")}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
