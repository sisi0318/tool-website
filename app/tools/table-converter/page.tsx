"use client"

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react"
import {
  AlertCircle,
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowLeftRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eraser,
  FileSpreadsheet,
  Filter,
  Loader2,
  Play,
  Plus,
  Scissors,
  ShieldCheck,
  Sparkles,
  Square,
  TableProperties,
  Trash2,
  Undo2,
  Upload,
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
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useObjectUrl } from "@/hooks/use-object-url"
import { usePasteFiles } from "@/hooks/use-paste-files"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import { downloadBlob } from "@/lib/object-url"
import {
  exportTableTextInWorker,
  exportTableXlsxInWorker,
  normalizeTableConverterError,
  parseTableFileInWorker,
  parseTableTextInWorker,
  type ExportXlsxResult,
} from "@/lib/table-converter-client"
import {
  addGridColumn,
  addGridRow,
  columnLetters,
  deduplicateGridRows,
  deleteGridColumn,
  deleteGridRow,
  exportTableText,
  normalizeGrid,
  parseHtmlTable,
  removeEmptyGridRows,
  setColumnAlignment,
  TABLE_CONVERTER_LIMITS,
  TABLE_SAMPLE_HTML,
  TABLE_SAMPLE_JSON,
  TABLE_SAMPLE_MARKDOWN,
  TABLE_SAMPLE_TSV,
  TableConverterError,
  transposeGrid,
  trimGridCells,
  updateGridCell,
  type ColumnAlignment,
  type LatexStyle,
  type JsonShape,
  type ParsedWorkbookSheet,
  type SqlDialect,
  type TableConverterErrorCode,
  type TableExportFormat,
  type TableExportOptions,
  type TableGridData,
  type TableInputFormat,
} from "@/lib/table-converter-tools"
import { transferText } from "@/lib/tool-transfer"
import { zhTableConverter } from "@/lib/translations/zh-namespaces/tableConverter"

const GRID_PAGE_ROWS = 50
const GRID_PAGE_COLS = 50
const MAX_UNDO_HISTORY = 12
const ACCEPTED_TABLE_FILES = ".xlsx,.xls,.xlsm,.xlsb,.ods,.csv,.tsv,.tab,.json,.jsonl,.ndjson,.md,.markdown,.html,.htm,.txt"

const EXPORT_FORMATS: readonly TableExportFormat[] = [
  "markdown",
  "latex",
  "sql",
  "html",
  "csv",
  "tsv",
  "json",
  "jsonl",
  "xlsx",
]

type ActiveTaskKind = "parse-text" | "parse-file" | "export-text" | "export-xlsx"

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function resolveExportFileExtension(format: TableExportFormat): { ext: string; mime: string } {
  switch (format) {
    case "markdown":
      return { ext: "md", mime: "text/markdown;charset=utf-8" }
    case "latex":
      return { ext: "tex", mime: "application/x-tex;charset=utf-8" }
    case "sql":
      return { ext: "sql", mime: "application/sql;charset=utf-8" }
    case "html":
      return { ext: "html", mime: "text/html;charset=utf-8" }
    case "csv":
      return { ext: "csv", mime: "text/csv;charset=utf-8" }
    case "tsv":
      return { ext: "tsv", mime: "text/tab-separated-values;charset=utf-8" }
    case "json":
      return { ext: "json", mime: "application/json;charset=utf-8" }
    case "jsonl":
      return { ext: "jsonl", mime: "application/x-ndjson;charset=utf-8" }
    case "xlsx":
      return {
        ext: "xlsx",
        mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }
  }
}

function extractCompactHtmlTableSlice(html: string): string {
  const match = html.match(/<table\b[\s\S]*<\/table>/i)
  return match ? match[0] : html
}

export default function TableConverterPage() {
  const t = useTranslations("tableConverter", zhTableConverter)
  const runtimeParams = useToolRuntimeParams()
  const baseId = useId()

  // Source input & workbook sheet state
  const [rawInput, setRawInput] = useState("")
  const [inputFormat, setInputFormat] = useState<TableInputFormat>("auto")
  const [fileMeta, setFileMeta] = useState<{ name: string; size: number } | null>(null)
  const [loadedFileIsWorkbook, setLoadedFileIsWorkbook] = useState(false)
  const [filePreviewTruncated, setFilePreviewTruncated] = useState(false)
  const [workbookSheets, setWorkbookSheets] = useState<ParsedWorkbookSheet[]>([])
  const [activeSheetIndex, setActiveSheetIndex] = useState(0)
  const [clipboardHtmlNotice, setClipboardHtmlNotice] = useState(false)
  const loadedFileRef = useRef<File | null>(null)

  // Editable grid state
  const [grid, setGrid] = useState<TableGridData | null>(null)
  const [undoStack, setUndoStack] = useState<TableGridData[]>([])
  const [editingCell, setEditingCell] = useState<{ row: number; col: number } | null>(null)
  const editStartGridRef = useRef<TableGridData | null>(null)
  const [rowPage, setRowPage] = useState(0)
  const [colPage, setColPage] = useState(0)
  const [transformNotice, setTransformNotice] = useState<string | null>(null)

  // Export format & options
  const [exportFormat, setExportFormat] = useState<TableExportFormat>("markdown")
  const [markdownPrettyAlign, setMarkdownPrettyAlign] = useState(true)
  const [latexStyle, setLatexStyle] = useState<LatexStyle>("booktabs")
  const [latexWrapTable, setLatexWrapTable] = useState(true)
  const [latexBorders, setLatexBorders] = useState(true)
  const [sqlDialect, setSqlDialect] = useState<SqlDialect>("postgresql")
  const [sqlTableName, setSqlTableName] = useState("my_table")
  const [sqlIncludeCreate, setSqlIncludeCreate] = useState(true)
  const [sqlIncludeInsert, setSqlIncludeInsert] = useState(true)
  const [sqlEmptyAsNull, setSqlEmptyAsNull] = useState(true)
  const [htmlIncludeAlignment, setHtmlIncludeAlignment] = useState(true)
  const [csvEscapeFormulas, setCsvEscapeFormulas] = useState(true)
  const [csvIncludeBom, setCsvIncludeBom] = useState(true)
  const [jsonShape, setJsonShape] = useState<JsonShape>("auto")
  const [inferTypes, setInferTypes] = useState(true)
  const [jsonPretty, setJsonPretty] = useState(true)
  const [xlsxSheetName, setXlsxSheetName] = useState("Table")

  // Export artifact state
  const [largeTextExport, setLargeTextExport] = useState<string | null>(null)
  const [xlsxResult, setXlsxResult] = useState<ExportXlsxResult | null>(null)
  const [xlsxNeedsRebuild, setXlsxNeedsRebuild] = useState(false)
  const [copiedOutput, setCopiedOutput] = useState(false)

  // Async task lifecycle guarded by monotonic taskSeqRef + AbortController
  const taskSeqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const copyTimerRef = useRef<number | null>(null)
  const hasXlsxResultRef = useRef(false)
  const [activeTask, setActiveTask] = useState<ActiveTaskKind | null>(null)
  const [taskProgress, setTaskProgress] = useState(0)
  const [errorCode, setErrorCode] = useState<TableConverterErrorCode | null>(null)
  const [cancelledNotice, setCancelledNotice] = useState(false)

  useEffect(() => {
    hasXlsxResultRef.current = xlsxResult !== null
  }, [xlsxResult])

  useEffect(() => {
    return () => {
      taskSeqRef.current += 1
      abortRef.current?.abort()
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  const supersedeActiveTask = useCallback((): number => {
    const nextSeq = ++taskSeqRef.current
    abortRef.current?.abort()
    abortRef.current = null
    setActiveTask(null)
    setTaskProgress(0)
    return nextSeq
  }, [])

  const cancelActiveTask = useCallback(() => {
    supersedeActiveTask()
    setCancelledNotice(true)
  }, [supersedeActiveTask])

  const invalidateAsyncExports = useCallback(() => {
    if (hasXlsxResultRef.current) {
      hasXlsxResultRef.current = false
      setXlsxNeedsRebuild(true)
    }
    setXlsxResult(null)
    setLargeTextExport(null)
    setCopiedOutput(false)
  }, [])

  const applyParsedGrid = useCallback(
    (nextGrid: TableGridData) => {
      hasXlsxResultRef.current = false
      editStartGridRef.current = null
      setGrid(nextGrid)
      setUndoStack([])
      setEditingCell(null)
      setRowPage(0)
      setColPage(0)
      setTransformNotice(null)
      setErrorCode(null)
      setCancelledNotice(false)
      setXlsxNeedsRebuild(false)
      invalidateAsyncExports()
    },
    [invalidateAsyncExports],
  )

  const commitGridChange = useCallback(
    (nextGrid: TableGridData, recordUndo = true) => {
      if (recordUndo && grid) {
        editStartGridRef.current = null
        setUndoStack((stack) => [...stack.slice(-(MAX_UNDO_HISTORY - 1)), grid])
      }
      setGrid(nextGrid)
      setErrorCode(null)
      invalidateAsyncExports()
    },
    [grid, invalidateAsyncExports],
  )

  const exportOptions: TableExportOptions = useMemo(
    () => ({
      markdownPrettyAlign,
      latexStyle,
      latexWrapTable,
      latexBorders,
      sqlDialect,
      sqlTableName,
      sqlIncludeCreateTable: sqlIncludeCreate,
      sqlIncludeInsert,
      sqlEmptyAsNull,
      htmlIncludeAlignment,
      csvEscapeFormulas,
      csvIncludeBom: false,
      jsonShape,
      inferTypes,
      jsonPretty,
      xlsxSheetName,
    }),
    [
      csvEscapeFormulas,
      htmlIncludeAlignment,
      inferTypes,
      jsonPretty,
      jsonShape,
      latexBorders,
      latexStyle,
      latexWrapTable,
      markdownPrettyAlign,
      sqlDialect,
      sqlEmptyAsNull,
      sqlIncludeCreate,
      sqlIncludeInsert,
      sqlTableName,
      xlsxSheetName,
    ],
  )

  const runParseText = useCallback(
    async (text: string, format: TableInputFormat) => {
      const seq = supersedeActiveTask()
      setErrorCode(null)
      setCancelledNotice(false)
      setTransformNotice(null)

      if (!text.trim()) {
        setGrid(null)
        setUndoStack([])
        setEditingCell(null)
        invalidateAsyncExports()
        setErrorCode("emptyInput")
        return
      }

      const controller = new AbortController()
      abortRef.current = controller
      setActiveTask("parse-text")
      setTaskProgress(20)

      try {
        const { parsed } = await parseTableTextInWorker(text, format, {
          signal: controller.signal,
          onProgress: (pct) => {
            if (taskSeqRef.current === seq && !controller.signal.aborted) {
              setTaskProgress(pct)
            }
          },
        })
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        applyParsedGrid({
          rows: parsed.rows,
          alignments: parsed.alignments,
          hasHeader: parsed.suggestedHasHeader,
          detectedFormat: parsed.detectedFormat,
        })
      } catch (cause) {
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        const err = normalizeTableConverterError(cause)
        if (err.code !== "cancelled") {
          setErrorCode(err.code)
        }
      } finally {
        if (taskSeqRef.current === seq) {
          abortRef.current = null
          setActiveTask(null)
          setTaskProgress(0)
        }
      }
    },
    [applyParsedGrid, invalidateAsyncExports, supersedeActiveTask],
  )

  const runParseFile = useCallback(
    async (file: File, format: TableInputFormat = inputFormat) => {
      const seq = supersedeActiveTask()
      loadedFileRef.current = file
      setLoadedFileIsWorkbook(false)
      setFilePreviewTruncated(false)
      setErrorCode(null)
      setCancelledNotice(false)
      setClipboardHtmlNotice(false)
      setTransformNotice(null)
      setWorkbookSheets([])
      setActiveSheetIndex(0)
      setFileMeta({ name: file.name, size: file.size })
      invalidateAsyncExports()

      const controller = new AbortController()
      abortRef.current = controller
      setActiveTask("parse-file")
      setTaskProgress(15)

      try {
        const outcome = await parseTableFileInWorker(file, format, {
          signal: controller.signal,
          onProgress: (pct) => {
            if (taskSeqRef.current === seq && !controller.signal.aborted) {
              setTaskProgress(pct)
            }
          },
        })
        if (taskSeqRef.current !== seq || controller.signal.aborted) return

        if (outcome.kind === "workbook") {
          setLoadedFileIsWorkbook(true)
          setWorkbookSheets(outcome.sheets)
          const firstNonEmptyIdx = Math.max(
            0,
            outcome.sheets.findIndex((sheet) => sheet.rows.length > 0),
          )
          const firstSheet = outcome.sheets[firstNonEmptyIdx]
          setActiveSheetIndex(firstNonEmptyIdx)
          if (!firstSheet || firstSheet.rows.length === 0) {
            setGrid(null)
            setRawInput("")
            setErrorCode("emptyWorkbook")
            return
          }
          const nextGrid = normalizeGrid(firstSheet.rows, undefined, true, "xlsx")
          applyParsedGrid(nextGrid)
          // Do not inject unescaped tab-joined rows into rawInput for binary workbooks
          setRawInput("")
          setXlsxSheetName(firstSheet.name.slice(0, 31) || "Table")
        } else {
          setLoadedFileIsWorkbook(false)
          if (outcome.text.length > 200_000) {
            setFilePreviewTruncated(true)
            setRawInput(outcome.text.slice(0, 200_000))
          } else {
            setFilePreviewTruncated(false)
            setRawInput(outcome.text)
          }
          applyParsedGrid({
            rows: outcome.parsed.rows,
            alignments: outcome.parsed.alignments,
            hasHeader: outcome.parsed.suggestedHasHeader,
            detectedFormat: outcome.parsed.detectedFormat,
          })
        }
      } catch (cause) {
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        const err = normalizeTableConverterError(cause)
        if (err.code !== "cancelled") {
          setGrid(null)
          setErrorCode(err.code)
        }
      } finally {
        if (taskSeqRef.current === seq) {
          abortRef.current = null
          setActiveTask(null)
          setTaskProgress(0)
        }
      }
    },
    [applyParsedGrid, inputFormat, invalidateAsyncExports, supersedeActiveTask],
  )

  const handleSelectWorkbookSheet = useCallback(
    (indexStr: string) => {
      const idx = Number.parseInt(indexStr, 10)
      if (!Number.isFinite(idx) || idx < 0 || idx >= workbookSheets.length) return
      const sheet = workbookSheets[idx]
      setActiveSheetIndex(idx)
      setErrorCode(null)
      setCancelledNotice(false)
      if (!sheet || sheet.rows.length === 0) {
        setGrid(null)
        setErrorCode("emptyInput")
        return
      }
      try {
        const nextGrid = normalizeGrid(sheet.rows, undefined, true, "xlsx")
        applyParsedGrid(nextGrid)
        setRawInput("")
        setXlsxSheetName(sheet.name.slice(0, 31) || "Table")
      } catch (cause) {
        setErrorCode(normalizeTableConverterError(cause).code)
      }
    },
    [applyParsedGrid, workbookSheets],
  )

  // Handle cross-tool incoming transfers (text & file) via transfer.value
  useIncomingInput((transfer) => {
    const payload = transfer.value
    if (payload instanceof File) {
      void runParseFile(payload, "auto")
      return
    }
    if (payload instanceof Blob) {
      const wrapped = new File([payload], "incoming-table.csv", {
        type: payload.type || "text/csv",
      })
      void runParseFile(wrapped, "auto")
      return
    }
    const text = transferText(payload)
    if (text !== null) {
      loadedFileRef.current = null
      setLoadedFileIsWorkbook(false)
      setFilePreviewTruncated(false)
      setFileMeta(null)
      setWorkbookSheets([])
      setActiveSheetIndex(0)
      setClipboardHtmlNotice(false)
      setInputFormat("auto")
      setRawInput(text)
      if (text.trim()) {
        void runParseText(text, "auto")
      } else {
        supersedeActiveTask()
        setGrid(null)
        setUndoStack([])
        invalidateAsyncExports()
      }
      return
    }
    loadedFileRef.current = null
    setLoadedFileIsWorkbook(false)
    setFilePreviewTruncated(false)
    supersedeActiveTask()
    setGrid(null)
    setErrorCode("invalidFormat")
  })

  // Support global Ctrl+V file paste
  usePasteFiles((files) => {
    if (files[0]) void runParseFile(files[0], "auto")
  })

  // Handle runtimeParams feature jump if opened from Command Palette
  useEffect(() => {
    const feature = runtimeParams?.feature?.toLowerCase().trim()
    if (!feature) return
    if (feature.includes("export")) setExportFormat("markdown")
  }, [runtimeParams?.feature])

  const handleTextareaPaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const htmlData = event.clipboardData?.getData("text/html") ?? ""
      const canCaptureHtml =
        (inputFormat === "auto" || inputFormat === "html") &&
        (/<table\b/i.test(htmlData) ||
          (/<tr\b/i.test(htmlData) && /<\/t[dh]>/i.test(htmlData)))

      if (!canCaptureHtml) return

      try {
        const parsed = parseHtmlTable(htmlData)
        event.preventDefault()
        supersedeActiveTask()
        loadedFileRef.current = null
        setLoadedFileIsWorkbook(false)
        setFilePreviewTruncated(false)
        setFileMeta(null)
        setWorkbookSheets([])
        setActiveSheetIndex(0)
        setRawInput(extractCompactHtmlTableSlice(htmlData))
        setClipboardHtmlNotice(true)
        applyParsedGrid({
          rows: parsed.rows,
          alignments: parsed.alignments,
          hasHeader: parsed.suggestedHasHeader,
          detectedFormat: "html",
        })
      } catch {
        // Fall back gracefully to default plain-text paste
      }
    },
    [applyParsedGrid, inputFormat, supersedeActiveTask],
  )

  const handleLoadSample = useCallback(
    (kind: "tsv" | "html" | "markdown" | "json") => {
      const sampleText =
        kind === "html"
          ? TABLE_SAMPLE_HTML
          : kind === "markdown"
            ? TABLE_SAMPLE_MARKDOWN
            : kind === "json"
              ? TABLE_SAMPLE_JSON
              : TABLE_SAMPLE_TSV
      loadedFileRef.current = null
      setLoadedFileIsWorkbook(false)
      setFilePreviewTruncated(false)
      setFileMeta(null)
      setWorkbookSheets([])
      setActiveSheetIndex(0)
      setClipboardHtmlNotice(false)
      setInputFormat("auto")
      setRawInput(sampleText)
      void runParseText(sampleText, "auto")
    },
    [runParseText],
  )

  const handleClearAll = useCallback(() => {
    supersedeActiveTask()
    hasXlsxResultRef.current = false
    loadedFileRef.current = null
    editStartGridRef.current = null
    setLoadedFileIsWorkbook(false)
    setFilePreviewTruncated(false)
    setRawInput("")
    setInputFormat("auto")
    setFileMeta(null)
    setWorkbookSheets([])
    setActiveSheetIndex(0)
    setClipboardHtmlNotice(false)
    setGrid(null)
    setUndoStack([])
    setEditingCell(null)
    setRowPage(0)
    setColPage(0)
    setTransformNotice(null)
    setErrorCode(null)
    setCancelledNotice(false)
    setXlsxNeedsRebuild(false)
    invalidateAsyncExports()
  }, [invalidateAsyncExports, supersedeActiveTask])

  // Grid operations
  const totalRows = grid?.rows.length ?? 0
  const totalCols = grid?.rows[0]?.length ?? 0
  const totalCells = totalRows * totalCols

  const handleToggleHeader = useCallback(
    (checked: boolean) => {
      if (!grid) return
      commitGridChange({ ...grid, hasHeader: checked })
    },
    [commitGridChange, grid],
  )

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return
    const previous = undoStack[undoStack.length - 1]
    editStartGridRef.current = null
    setUndoStack((stack) => stack.slice(0, -1))
    setGrid(previous)
    setEditingCell(null)
    setTransformNotice(null)
    setErrorCode(null)
    invalidateAsyncExports()
  }, [invalidateAsyncExports, undoStack])

  const handleTranspose = useCallback(() => {
    if (!grid) return
    try {
      const next = transposeGrid(grid)
      commitGridChange(next)
      setEditingCell(null)
      setRowPage(0)
      setColPage(0)
      setTransformNotice(
        t("transformNotice_transposed")
          .replace("{rows}", String(next.rows.length))
          .replace("{cols}", String(next.rows[0].length)),
      )
    } catch (cause) {
      setErrorCode(normalizeTableConverterError(cause).code)
    }
  }, [commitGridChange, grid, t])

  const handleTrimAll = useCallback(() => {
    if (!grid) return
    commitGridChange(trimGridCells(grid))
    setTransformNotice(t("transformNotice_trimmed"))
  }, [commitGridChange, grid, t])

  const handleRemoveEmptyRows = useCallback(() => {
    if (!grid) return
    const next = removeEmptyGridRows(grid)
    const removed = Math.max(0, grid.rows.length - next.rows.length)
    commitGridChange(next)
    setRowPage(0)
    setTransformNotice(
      t("transformNotice_removedEmpty").replace("{count}", String(removed)),
    )
  }, [commitGridChange, grid, t])

  const handleDeduplicateRows = useCallback(() => {
    if (!grid) return
    const next = deduplicateGridRows(grid)
    const removed = Math.max(0, grid.rows.length - next.rows.length)
    commitGridChange(next)
    setRowPage(0)
    setTransformNotice(
      t("transformNotice_deduped").replace("{count}", String(removed)),
    )
  }, [commitGridChange, grid, t])

  const handleAddRow = useCallback(() => {
    if (!grid) return
    try {
      const next = addGridRow(grid)
      commitGridChange(next)
      setRowPage(Math.max(0, Math.ceil(next.rows.length / GRID_PAGE_ROWS) - 1))
    } catch (cause) {
      setErrorCode(normalizeTableConverterError(cause).code)
    }
  }, [commitGridChange, grid])

  const handleAddColumn = useCallback(() => {
    if (!grid) return
    try {
      const next = addGridColumn(grid)
      commitGridChange(next)
      setColPage(Math.max(0, Math.ceil(next.rows[0].length / GRID_PAGE_COLS) - 1))
    } catch (cause) {
      setErrorCode(normalizeTableConverterError(cause).code)
    }
  }, [commitGridChange, grid])

  const handleDeleteRow = useCallback(
    (absRow: number) => {
      if (!grid || grid.rows.length <= 1) return
      const next = deleteGridRow(grid, absRow)
      commitGridChange(next)
      setEditingCell(null)
    },
    [commitGridChange, grid],
  )

  const handleDeleteColumn = useCallback(
    (absCol: number) => {
      if (!grid || grid.rows[0].length <= 1) return
      const next = deleteGridColumn(grid, absCol)
      commitGridChange(next)
      setEditingCell(null)
    },
    [commitGridChange, grid],
  )

  const handleSetAlignment = useCallback(
    (absCol: number, alignment: ColumnAlignment) => {
      if (!grid) return
      commitGridChange(setColumnAlignment(grid, absCol, alignment))
    },
    [commitGridChange, grid],
  )

  const handleEditCellStart = useCallback(
    (absRow: number, absCol: number) => {
      if (!grid) return
      editStartGridRef.current = grid
      setEditingCell({ row: absRow, col: absCol })
    },
    [grid],
  )

  const handleEditCellChange = useCallback(
    (absRow: number, absCol: number, value: string) => {
      if (!grid) return
      try {
        const next = updateGridCell(grid, absRow, absCol, value)
        commitGridChange(next, false)
      } catch (cause) {
        setErrorCode(normalizeTableConverterError(cause).code)
      }
    },
    [commitGridChange, grid],
  )

  const handleEditCellCommit = useCallback(() => {
    const preEdit = editStartGridRef.current
    editStartGridRef.current = null
    setEditingCell(null)
    if (!preEdit || !grid || preEdit === grid) return
    const changed = preEdit.rows.some((row, r) =>
      row.some((cell, c) => cell !== grid.rows[r]?.[c]),
    )
    if (changed) {
      setUndoStack((stack) => [...stack.slice(-(MAX_UNDO_HISTORY - 1)), preEdit])
    }
  }, [grid])

  const handleEditCellCancel = useCallback(() => {
    const preEdit = editStartGridRef.current
    editStartGridRef.current = null
    setEditingCell(null)
    if (!preEdit) return
    const changed =
      grid !== null &&
      preEdit.rows.some((row, r) => row.some((cell, c) => cell !== grid.rows[r]?.[c]))
    setGrid(preEdit)
    setErrorCode(null)
    if (changed) invalidateAsyncExports()
  }, [grid, invalidateAsyncExports])

  const handleCellEditorKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === "Escape") {
        event.preventDefault()
        handleEditCellCancel()
      } else if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault()
        handleEditCellCommit()
      }
    },
    [handleEditCellCancel, handleEditCellCommit],
  )

  // Synchronous text export for small/medium tables; async Worker export for large tables (> 2,500 cells)
  const useWorkerForTextExport =
    grid !== null &&
    exportFormat !== "xlsx" &&
    totalCells > TABLE_CONVERTER_LIMITS.workerTextExportCellThreshold

  const syncTextOutput = useMemo(() => {
    if (!grid || exportFormat === "xlsx" || useWorkerForTextExport) return ""
    try {
      return exportTableText(grid, exportFormat, exportOptions)
    } catch {
      return ""
    }
  }, [exportFormat, exportOptions, grid, useWorkerForTextExport])

  useEffect(() => {
    if (!grid || exportFormat === "xlsx" || !useWorkerForTextExport) {
      return
    }
    const seq = supersedeActiveTask()
    const controller = new AbortController()
    abortRef.current = controller
    setLargeTextExport(null)
    setActiveTask("export-text")
    setTaskProgress(25)

    void exportTableTextInWorker(grid, exportFormat, exportOptions, {
      signal: controller.signal,
      onProgress: (pct) => {
        if (taskSeqRef.current === seq && !controller.signal.aborted) {
          setTaskProgress(pct)
        }
      },
    })
      .then((res) => {
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        setLargeTextExport(res.output)
      })
      .catch((cause) => {
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        const err = normalizeTableConverterError(cause)
        if (err.code !== "cancelled") setErrorCode(err.code)
      })
      .finally(() => {
        if (taskSeqRef.current === seq) {
          abortRef.current = null
          setActiveTask(null)
          setTaskProgress(0)
        }
      })

    return () => {
      controller.abort()
    }
  }, [exportFormat, exportOptions, grid, supersedeActiveTask, useWorkerForTextExport])

  const activeTextOutput =
    exportFormat === "xlsx"
      ? ""
      : useWorkerForTextExport
        ? (largeTextExport ?? "")
        : syncTextOutput

  const handleBuildXlsx = useCallback(async () => {
    if (!grid) return
    const seq = supersedeActiveTask()
    setErrorCode(null)
    setCancelledNotice(false)
    setXlsxResult(null)
    setXlsxNeedsRebuild(false)

    const controller = new AbortController()
    abortRef.current = controller
    setActiveTask("export-xlsx")
    setTaskProgress(20)

    try {
      const result = await exportTableXlsxInWorker(
        grid,
        {
          fileName: fileMeta?.name ?? "table-export",
          sheetName: xlsxSheetName,
          inferTypes,
        },
        {
          signal: controller.signal,
          onProgress: (pct) => {
            if (taskSeqRef.current === seq && !controller.signal.aborted) {
              setTaskProgress(pct)
            }
          },
        },
      )
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setXlsxResult(result)
      setXlsxNeedsRebuild(false)
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizeTableConverterError(cause)
      if (err.code !== "cancelled") setErrorCode(err.code)
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setActiveTask(null)
        setTaskProgress(0)
      }
    }
  }, [fileMeta?.name, grid, inferTypes, supersedeActiveTask, xlsxSheetName])

  const handleCopyTextOutput = useCallback(async () => {
    if (!activeTextOutput) return
    const ok = await copyTextToClipboard(activeTextOutput)
    if (!ok) return
    setCopiedOutput(true)
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => setCopiedOutput(false), 1800)
  }, [activeTextOutput])

  const handleDownloadTextOutput = useCallback(() => {
    if (!activeTextOutput || exportFormat === "xlsx") return
    const { ext, mime } = resolveExportFileExtension(exportFormat)
    const needsBom =
      csvIncludeBom && (exportFormat === "csv" || exportFormat === "tsv")
    const payload = needsBom ? `\ufeff${activeTextOutput}` : activeTextOutput
    const stem =
      fileMeta?.name
        .replace(/\.[^.]*$/, "")
        .replace(/[\\/\u0000-\u001f]/g, "_")
        .trim()
        .slice(0, 80) || "table-export"
    downloadBlob(new Blob([payload], { type: mime }), `${stem}.${ext}`)
  }, [activeTextOutput, csvIncludeBom, exportFormat, fileMeta?.name])

  const xlsxDownloadUrl = useObjectUrl(xlsxResult?.file)

  // Pagination slices for the interactive grid
  const totalRowPages = Math.max(1, Math.ceil(totalRows / GRID_PAGE_ROWS))
  const currentRowPage = Math.min(rowPage, totalRowPages - 1)
  const rowOffset = currentRowPage * GRID_PAGE_ROWS
  const visibleRows = grid
    ? grid.rows.slice(rowOffset, rowOffset + GRID_PAGE_ROWS)
    : []

  const totalColPages = Math.max(1, Math.ceil(totalCols / GRID_PAGE_COLS))
  const currentColPage = Math.min(colPage, totalColPages - 1)
  const colOffset = currentColPage * GRID_PAGE_COLS
  const visibleColEnd = Math.min(totalCols, colOffset + GRID_PAGE_COLS)
  const visibleColIndices = useMemo(
    () =>
      Array.from(
        { length: Math.max(0, visibleColEnd - colOffset) },
        (_, idx) => colOffset + idx,
      ),
    [colOffset, visibleColEnd],
  )

  const outputLineCount = activeTextOutput ? activeTextOutput.split("\n").length : 0

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-2 py-4 sm:px-4 sm:py-6">
      {/* Header */}
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
            <TableProperties className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-bold tracking-tight text-[var(--md-sys-color-on-surface)] sm:text-3xl">
              {t("title")}
            </h1>
            <p className="mt-1 text-sm leading-relaxed text-[var(--md-sys-color-on-surface-variant)]">
              {t("description")}
            </p>
          </div>
          <Badge variant="secondary" className="gap-1.5 px-3 py-1 text-xs">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            {t("localBadge")}
          </Badge>
        </div>
      </header>

      {/* Section 1: Multi-source Smart Import & Paste */}
      <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-lg">
              <Upload className="h-5 w-5 text-[var(--md-sys-color-primary)]" aria-hidden="true" />
              {t("inputSectionTitle")}
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              {grid?.detectedFormat && (
                <Badge variant="outline" className="text-xs">
                  {t("detectedFormatBadge").replace(
                    "{format}",
                    t(`formatBadge_${grid.detectedFormat}`),
                  )}
                </Badge>
              )}
              {fileMeta && (
                <Badge variant="secondary" className="font-mono text-xs">
                  {t("fileLoadedMeta")
                    .replace("{name}", fileMeta.name)
                    .replace("{size}", formatByteSize(fileMeta.size))}
                </Badge>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <FileDropZone
            accept={ACCEPTED_TABLE_FILES}
            maxBytes={TABLE_CONVERTER_LIMITS.maxInputBytes}
            title={t("dropTitle")}
            hint={t("dropHint")}
            onFiles={(files) => {
              if (files[0]) void runParseFile(files[0], inputFormat)
            }}
          >
            {(browse) => (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                    {t("dropTitle")}
                  </p>
                  <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("dropHint")} · {t("limitsHint")}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={browse}>
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    {fileMeta ? t("replaceFile") : t("chooseFile")}
                  </Button>
                  {(rawInput || grid || fileMeta) && (
                    <Button type="button" variant="ghost" size="sm" onClick={handleClearAll}>
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      {t("clearAll")}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </FileDropZone>

          {/* Controls row: Input format selector + Workbook sheet selector + Samples */}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-56 space-y-1.5">
                <Label htmlFor={`${baseId}-input-format`}>{t("inputFormatLabel")}</Label>
                <Select
                  value={inputFormat}
                  disabled={loadedFileIsWorkbook}
                  onValueChange={(value) => {
                    const nextFormat = value as TableInputFormat
                    setInputFormat(nextFormat)
                    if (loadedFileRef.current && !loadedFileIsWorkbook) {
                      void runParseFile(loadedFileRef.current, nextFormat)
                    } else if (rawInput.trim()) {
                      void runParseText(rawInput, nextFormat)
                    }
                  }}
                >
                  <SelectTrigger id={`${baseId}-input-format`} aria-label={t("inputFormatLabel")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">{t("formatAuto")}</SelectItem>
                    <SelectItem value="html">{t("formatHtml")}</SelectItem>
                    <SelectItem value="tsv">{t("formatTsv")}</SelectItem>
                    <SelectItem value="csv">{t("formatCsv")}</SelectItem>
                    <SelectItem value="markdown">{t("formatMarkdown")}</SelectItem>
                    <SelectItem value="json">{t("formatJson")}</SelectItem>
                    <SelectItem value="jsonl">{t("formatJsonl")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {workbookSheets.length > 0 && (
                <div className="w-60 space-y-1.5">
                  <Label htmlFor={`${baseId}-sheet-select`}>{t("sheetSelectLabel")}</Label>
                  <Select
                    value={String(activeSheetIndex)}
                    onValueChange={handleSelectWorkbookSheet}
                  >
                    <SelectTrigger id={`${baseId}-sheet-select`} aria-label={t("sheetSelectLabel")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {workbookSheets.map((sheet, idx) => (
                        <SelectItem key={`${sheet.name}-${idx}`} value={String(idx)}>
                          {t("sheetOptionMeta")
                            .replace("{name}", sheet.name)
                            .replace("{rows}", String(sheet.rows.length))
                            .replace("{cols}", String(sheet.columnCount))}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => handleLoadSample("tsv")}
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                {t("sampleDefault")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleLoadSample("html")}
              >
                {t("sampleHtml")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleLoadSample("markdown")}
              >
                {t("sampleMarkdown")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleLoadSample("json")}
              >
                {t("sampleJson")}
              </Button>
            </div>
          </div>

          {/* Primary paste/text input area */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor={`${baseId}-raw-input`}>{t("rawInputLabel")}</Label>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  if (loadedFileRef.current) {
                    void runParseFile(loadedFileRef.current, inputFormat)
                  } else {
                    void runParseText(rawInput, inputFormat)
                  }
                }}
                disabled={activeTask === "parse-file"}
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                {t("parseAction")}
              </Button>
            </div>
            <Textarea
              id={`${baseId}-raw-input`}
              data-primary-input=""
              value={rawInput}
              onPaste={handleTextareaPaste}
              onKeyDown={(event) => {
                if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                  event.preventDefault()
                  if (loadedFileRef.current) {
                    void runParseFile(loadedFileRef.current, inputFormat)
                  } else {
                    void runParseText(rawInput, inputFormat)
                  }
                }
              }}
              onChange={(event) => {
                const nextValue = event.target.value
                loadedFileRef.current = null
                setLoadedFileIsWorkbook(false)
                setFilePreviewTruncated(false)
                setRawInput(nextValue)
                setFileMeta(null)
                setWorkbookSheets([])
                setActiveSheetIndex(0)
                setClipboardHtmlNotice(false)
                setErrorCode(null)
                setCancelledNotice(false)
                supersedeActiveTask()
              }}
              placeholder={t("rawInputPlaceholder")}
              className="min-h-36 font-mono text-xs leading-relaxed"
              spellCheck={false}
            />
          </div>

          {/* Status banners */}
          {loadedFileIsWorkbook && (
            <p
              role="status"
              className="rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-3 py-2 text-xs text-[var(--md-sys-color-on-surface-variant)]"
            >
              {t("workbookInputHint")}
            </p>
          )}

          {filePreviewTruncated && (
            <p
              role="status"
              className="rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-3 py-2 text-xs text-[var(--md-sys-color-on-surface-variant)]"
            >
              {t("fileTruncatedPreviewHint")}
            </p>
          )}
          {clipboardHtmlNotice && (
            <p
              role="status"
              className="rounded-xl bg-[var(--md-sys-color-secondary-container)] px-3 py-2 text-xs text-[var(--md-sys-color-on-secondary-container)]"
            >
              {t("clipboardHtmlNotice")}
            </p>
          )}

          {activeTask && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--md-sys-color-surface-container-high)] px-3 py-2.5 text-sm text-[var(--md-sys-color-on-surface)]"
            >
              <span className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--md-sys-color-primary)]" />
                {activeTask === "export-text" || activeTask === "export-xlsx"
                  ? t("exportingProgress").replace("{pct}", String(taskProgress))
                  : t("parsingProgress").replace("{pct}", String(taskProgress))}
              </span>
              <Button type="button" variant="outline" size="sm" onClick={cancelActiveTask}>
                <Square className="h-3.5 w-3.5" aria-hidden="true" />
                {t("cancelTask")}
              </Button>
            </div>
          )}

          {cancelledNotice && !activeTask && (
            <p
              role="status"
              className="rounded-xl bg-[var(--md-sys-color-surface-container)] px-3 py-2 text-xs text-[var(--md-sys-color-on-surface-variant)]"
            >
              {t("cancelledNotice")}
            </p>
          )}

          {errorCode && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl bg-[var(--md-sys-color-error-container)] px-4 py-3 text-sm text-[var(--md-sys-color-on-error-container)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">{t(`errorTitle_${errorCode}`)}</p>
                <p className="mt-0.5 text-xs opacity-90">{t(`errorDesc_${errorCode}`)}</p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Section 2: Interactive Editable Grid Workbench */}
      <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-lg">{t("gridSectionTitle")}</CardTitle>
              {grid && (
                <Badge variant="secondary" className="text-xs">
                  {t("gridDimensionsBadge")
                    .replace("{rows}", String(totalRows))
                    .replace("{cols}", String(totalCols))}
                </Badge>
              )}
            </div>

            {grid && (
              <div className="flex items-center gap-2 rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-3 py-1.5">
                <Label htmlFor={`${baseId}-has-header`} className="text-xs font-medium">
                  {t("hasHeaderLabel")}
                </Label>
                <Switch
                  id={`${baseId}-has-header`}
                  checked={grid.hasHeader}
                  onCheckedChange={handleToggleHeader}
                />
              </div>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {!grid ? (
            <div className="flex min-h-36 items-center justify-center rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
              {t("gridEmptyHint")}
            </div>
          ) : (
            <>
              {/* Grid transformation toolbar */}
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={handleAddRow}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {t("addRow")}
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={handleAddColumn}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {t("addColumn")}
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={handleTranspose}>
                  <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
                  {t("transpose")}
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={handleTrimAll}>
                  <Scissors className="h-4 w-4" aria-hidden="true" />
                  {t("trimAll")}
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={handleRemoveEmptyRows}>
                  <Eraser className="h-4 w-4" aria-hidden="true" />
                  {t("removeEmptyRows")}
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={handleDeduplicateRows}>
                  <Filter className="h-4 w-4" aria-hidden="true" />
                  {t("deduplicateRows")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={undoStack.length === 0}
                  onClick={handleUndo}
                >
                  <Undo2 className="h-4 w-4" aria-hidden="true" />
                  {t("undoAction")}
                </Button>
              </div>

              {transformNotice && (
                <p
                  role="status"
                  className="rounded-xl bg-[var(--md-sys-color-secondary-container)] px-3 py-1.5 text-xs text-[var(--md-sys-color-on-secondary-container)]"
                >
                  {transformNotice}
                </p>
              )}

              {/* Bounded paginated interactive table */}
              <div className="scrollbar-m3 max-h-[460px] overflow-auto rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)]">
                <table className="w-full border-collapse text-sm">
                  <thead className="sticky top-0 z-10 bg-[var(--md-sys-color-surface-container)]">
                    <tr>
                      <th
                        scope="col"
                        className="w-16 border-b border-r border-[var(--md-sys-color-outline-variant)] px-2 py-2 text-center text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]"
                      >
                        #
                      </th>
                      {visibleColIndices.map((absCol) => {
                        const align = grid.alignments[absCol] ?? "left"
                        return (
                          <th
                            key={absCol}
                            scope="col"
                            className="min-w-36 border-b border-r border-[var(--md-sys-color-outline-variant)] px-2 py-2 align-middle last:border-r-0"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-mono text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                                {columnLetters(absCol)}
                              </span>
                              <div className="flex items-center gap-0.5">
                                <button
                                  type="button"
                                  data-compact="true"
                                  aria-label={t("alignLeftAria").replace("{col}", String(absCol + 1))}
                                  aria-pressed={align === "left"}
                                  onClick={() => handleSetAlignment(absCol, "left")}
                                  className={`inline-flex h-6 w-6 items-center justify-center rounded ${
                                    align === "left"
                                      ? "bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]"
                                      : "text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-surface-container-high)]"
                                  }`}
                                >
                                  <AlignLeft className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  data-compact="true"
                                  aria-label={t("alignCenterAria").replace("{col}", String(absCol + 1))}
                                  aria-pressed={align === "center"}
                                  onClick={() => handleSetAlignment(absCol, "center")}
                                  className={`inline-flex h-6 w-6 items-center justify-center rounded ${
                                    align === "center"
                                      ? "bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]"
                                      : "text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-surface-container-high)]"
                                  }`}
                                >
                                  <AlignCenter className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  data-compact="true"
                                  aria-label={t("alignRightAria").replace("{col}", String(absCol + 1))}
                                  aria-pressed={align === "right"}
                                  onClick={() => handleSetAlignment(absCol, "right")}
                                  className={`inline-flex h-6 w-6 items-center justify-center rounded ${
                                    align === "right"
                                      ? "bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]"
                                      : "text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-surface-container-high)]"
                                  }`}
                                >
                                  <AlignRight className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  data-compact="true"
                                  disabled={totalCols <= 1}
                                  aria-label={t("deleteColAria").replace("{col}", String(absCol + 1))}
                                  onClick={() => handleDeleteColumn(absCol)}
                                  className="ml-0.5 inline-flex h-6 w-6 items-center justify-center rounded text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-error-container)] hover:text-[var(--md-sys-color-on-error-container)] disabled:opacity-35"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </div>
                            </div>
                          </th>
                        )
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row, localIdx) => {
                      const absRow = rowOffset + localIdx
                      const isHeaderRow = grid.hasHeader && absRow === 0
                      return (
                        <tr
                          key={absRow}
                          className={
                            isHeaderRow
                              ? "bg-[var(--md-sys-color-surface-container-high)] font-semibold"
                              : "bg-[var(--md-sys-color-surface)] hover:bg-[var(--md-sys-color-surface-container-low)]"
                          }
                        >
                          <td className="border-b border-r border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-2 py-1.5 text-center align-middle">
                            <div className="flex items-center justify-center gap-1">
                              <span className="font-mono text-xs text-[var(--md-sys-color-on-surface-variant)]">
                                {absRow + 1}
                              </span>
                              <button
                                type="button"
                                data-compact="true"
                                disabled={totalRows <= 1}
                                aria-label={t("deleteRowAria").replace("{row}", String(absRow + 1))}
                                onClick={() => handleDeleteRow(absRow)}
                                className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-error-container)] hover:text-[var(--md-sys-color-on-error-container)] disabled:opacity-35"
                              >
                                <Trash2 className="h-3 w-3" aria-hidden="true" />
                              </button>
                            </div>
                          </td>
                          {visibleColIndices.map((absCol) => {
                            const cellValue = row[absCol] ?? ""
                            const align = grid.alignments[absCol] ?? "left"
                            const alignClass =
                              align === "center"
                                ? "text-center"
                                : align === "right"
                                  ? "text-right"
                                  : "text-left"
                            const isEditing =
                              editingCell?.row === absRow && editingCell?.col === absCol
                            const cellAriaLabel = t("cellAria")
                              .replace("{row}", String(absRow + 1))
                              .replace("{col}", String(absCol + 1))

                            return (
                              <td
                                key={absCol}
                                className="border-b border-r border-[var(--md-sys-color-outline-variant)] p-0 align-middle last:border-r-0"
                              >
                                {isEditing ? (
                                  <textarea
                                    autoFocus
                                    aria-label={cellAriaLabel}
                                    value={cellValue}
                                    rows={Math.min(5, Math.max(1, cellValue.split("\n").length))}
                                    maxLength={TABLE_CONVERTER_LIMITS.maxCellChars}
                                    onChange={(event) =>
                                      handleEditCellChange(absRow, absCol, event.target.value)
                                    }
                                    onBlur={handleEditCellCommit}
                                    onKeyDown={handleCellEditorKeyDown}
                                    className={`block min-h-9 w-full resize-y bg-[var(--md-sys-color-surface-container-highest)] px-3 py-2 text-sm text-[var(--md-sys-color-on-surface)] focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[var(--md-sys-color-primary)] ${alignClass}`}
                                  />
                                ) : (
                                  <button
                                    type="button"
                                    aria-label={cellAriaLabel}
                                    onClick={() => handleEditCellStart(absRow, absCol)}
                                    className={`block min-h-9 w-full px-3 py-2 text-sm text-[var(--md-sys-color-on-surface)] transition-colors hover:bg-[var(--md-sys-color-surface-container-low)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--md-sys-color-primary)] ${alignClass}`}
                                  >
                                    {cellValue ? (
                                      <span className="whitespace-pre-wrap break-words">
                                        {cellValue}
                                      </span>
                                    ) : (
                                      <span className="text-xs italic text-[var(--md-sys-color-on-surface-variant)] opacity-55">
                                        {t("emptyCellPlaceholder")}
                                      </span>
                                    )}
                                  </button>
                                )}
                              </td>
                            )
                          })}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {/* Row & Column Pagination Controls */}
              {(totalRowPages > 1 || totalColPages > 1) && (
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  {totalRowPages > 1 ? (
                    <div className="flex items-center gap-2">
                      <span role="status">
                        {t("rowRangeSummary")
                          .replace("{start}", String(rowOffset + 1))
                          .replace("{end}", String(rowOffset + visibleRows.length))
                          .replace("{total}", String(totalRows))}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-7 w-7"
                        aria-label={t("prevPage")}
                        disabled={currentRowPage === 0}
                        onClick={() => setRowPage(currentRowPage - 1)}
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </Button>
                      <span>
                        {currentRowPage + 1} / {totalRowPages}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-7 w-7"
                        aria-label={t("nextPage")}
                        disabled={currentRowPage >= totalRowPages - 1}
                        onClick={() => setRowPage(currentRowPage + 1)}
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </div>
                  ) : (
                    <span />
                  )}

                  {totalColPages > 1 && (
                    <div className="flex items-center gap-2">
                      <span>
                        {t("colRangeSummary")
                          .replace("{start}", String(colOffset + 1))
                          .replace("{end}", String(visibleColEnd))
                          .replace("{total}", String(totalCols))}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-7 w-7"
                        aria-label={t("prevCols")}
                        disabled={currentColPage === 0}
                        onClick={() => setColPage(currentColPage - 1)}
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </Button>
                      <span>
                        {currentColPage + 1} / {totalColPages}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-7 w-7"
                        aria-label={t("nextCols")}
                        disabled={currentColPage >= totalColPages - 1}
                        onClick={() => setColPage(currentColPage + 1)}
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Section 3: 7-Format Output Converter & Exporter */}
      <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)]">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-lg">{t("exportSectionTitle")}</CardTitle>
            {grid && exportFormat !== "xlsx" && activeTextOutput && (
              <span className="font-mono text-xs text-[var(--md-sys-color-on-surface-variant)]">
                {t("outputLineCharSummary")
                  .replace("{lines}", String(outputLineCount))
                  .replace("{chars}", String(activeTextOutput.length))}
              </span>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {/* Format switcher */}
          <div className="overflow-x-auto pb-1">
            <SegmentedControl
              aria-label={t("exportFormatLabel")}
              value={exportFormat}
              onValueChange={(value) => {
                setExportFormat(value as TableExportFormat)
                setCopiedOutput(false)
              }}
            >
              {EXPORT_FORMATS.map((fmt) => (
                <SegmentedControlItem key={fmt} value={fmt}>
                  {t(`exp_${fmt}`)}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
          </div>

          {/* Format-specific options */}
          {exportFormat === "markdown" && (
            <div className="flex items-center justify-between rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-4 py-2.5">
              <Label htmlFor={`${baseId}-md-align`}>{t("markdownPrettyAlignLabel")}</Label>
              <Switch
                id={`${baseId}-md-align`}
                checked={markdownPrettyAlign}
                onCheckedChange={(checked) => {
                  setMarkdownPrettyAlign(checked)
                  invalidateAsyncExports()
                }}
              />
            </div>
          )}

          {exportFormat === "latex" && (
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-latex-style`}>{t("latexStyleLabel")}</Label>
                <Select
                  value={latexStyle}
                  onValueChange={(value) => {
                    setLatexStyle(value as LatexStyle)
                    invalidateAsyncExports()
                  }}
                >
                  <SelectTrigger id={`${baseId}-latex-style`} aria-label={t("latexStyleLabel")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="booktabs">{t("latexBooktabs")}</SelectItem>
                    <SelectItem value="tabular">{t("latexTabular")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-4 py-2.5">
                  <Label htmlFor={`${baseId}-latex-wrap`}>{t("latexWrapTableLabel")}</Label>
                  <Switch
                    id={`${baseId}-latex-wrap`}
                    checked={latexWrapTable}
                    onCheckedChange={(checked) => {
                      setLatexWrapTable(checked)
                      invalidateAsyncExports()
                    }}
                  />
                </div>
                {latexStyle === "tabular" && (
                  <div className="flex items-center justify-between rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-4 py-2.5">
                    <Label htmlFor={`${baseId}-latex-borders`}>{t("latexBordersLabel")}</Label>
                    <Switch
                      id={`${baseId}-latex-borders`}
                      checked={latexBorders}
                      onCheckedChange={(checked) => {
                        setLatexBorders(checked)
                        invalidateAsyncExports()
                      }}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {exportFormat === "sql" && (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-sql-dialect`}>{t("sqlDialectLabel")}</Label>
                  <Select
                    value={sqlDialect}
                    onValueChange={(value) => {
                      setSqlDialect(value as SqlDialect)
                      invalidateAsyncExports()
                    }}
                  >
                    <SelectTrigger id={`${baseId}-sql-dialect`} aria-label={t("sqlDialectLabel")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="mysql">{t("sqlDialectMysql")}</SelectItem>
                      <SelectItem value="postgresql">{t("sqlDialectPostgres")}</SelectItem>
                      <SelectItem value="sqlite">{t("sqlDialectSqlite")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-sql-table`}>{t("sqlTableNameLabel")}</Label>
                  <Input
                    id={`${baseId}-sql-table`}
                    value={sqlTableName}
                    placeholder={t("sqlTableNamePlaceholder")}
                    onChange={(event) => {
                      setSqlTableName(event.target.value)
                      invalidateAsyncExports()
                    }}
                    className="font-mono text-sm"
                  />
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-3 py-2">
                  <Label htmlFor={`${baseId}-sql-create`} className="text-xs">
                    {t("sqlIncludeCreateLabel")}
                  </Label>
                  <Switch
                    id={`${baseId}-sql-create`}
                    checked={sqlIncludeCreate}
                    onCheckedChange={(checked) => {
                      setSqlIncludeCreate(checked)
                      invalidateAsyncExports()
                    }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-3 py-2">
                  <Label htmlFor={`${baseId}-sql-insert`} className="text-xs">
                    {t("sqlIncludeInsertLabel")}
                  </Label>
                  <Switch
                    id={`${baseId}-sql-insert`}
                    checked={sqlIncludeInsert}
                    onCheckedChange={(checked) => {
                      setSqlIncludeInsert(checked)
                      invalidateAsyncExports()
                    }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-3 py-2">
                  <Label htmlFor={`${baseId}-sql-null`} className="text-xs">
                    {t("sqlEmptyAsNullLabel")}
                  </Label>
                  <Switch
                    id={`${baseId}-sql-null`}
                    checked={sqlEmptyAsNull}
                    onCheckedChange={(checked) => {
                      setSqlEmptyAsNull(checked)
                      invalidateAsyncExports()
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          {exportFormat === "html" && (
            <div className="flex items-center justify-between rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-4 py-2.5">
              <Label htmlFor={`${baseId}-html-align`}>{t("htmlIncludeAlignmentLabel")}</Label>
              <Switch
                id={`${baseId}-html-align`}
                checked={htmlIncludeAlignment}
                onCheckedChange={(checked) => {
                  setHtmlIncludeAlignment(checked)
                  invalidateAsyncExports()
                }}
              />
            </div>
          )}

          {(exportFormat === "csv" || exportFormat === "tsv") && (
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-4 py-2.5">
                <div className="space-y-0.5">
                  <Label htmlFor={`${baseId}-csv-escape`}>{t("csvEscapeFormulasLabel")}</Label>
                  <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("csvEscapeFormulasHint")}
                  </p>
                </div>
                <Switch
                  id={`${baseId}-csv-escape`}
                  checked={csvEscapeFormulas}
                  onCheckedChange={(checked) => {
                    setCsvEscapeFormulas(checked)
                    invalidateAsyncExports()
                  }}
                />
              </div>
              <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-4 py-2.5">
                <Label htmlFor={`${baseId}-csv-bom`}>{t("csvIncludeBomLabel")}</Label>
                <Switch
                  id={`${baseId}-csv-bom`}
                  checked={csvIncludeBom}
                  onCheckedChange={setCsvIncludeBom}
                />
              </div>
            </div>
          )}

          {(exportFormat === "json" || exportFormat === "jsonl") && (
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-json-shape`}>{t("jsonShapeLabel")}</Label>
                <Select
                  value={jsonShape}
                  onValueChange={(value) => {
                    setJsonShape(value as JsonShape)
                    invalidateAsyncExports()
                  }}
                >
                  <SelectTrigger id={`${baseId}-json-shape`} aria-label={t("jsonShapeLabel")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">{t("jsonShapeAuto")}</SelectItem>
                    <SelectItem value="objects">{t("jsonShapeObjects")}</SelectItem>
                    <SelectItem value="arrays">{t("jsonShapeArrays")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-4 py-2.5">
                  <Label htmlFor={`${baseId}-json-infer`} className="text-xs">
                    {t("inferTypesLabel")}
                  </Label>
                  <Switch
                    id={`${baseId}-json-infer`}
                    checked={inferTypes}
                    onCheckedChange={(checked) => {
                      setInferTypes(checked)
                      invalidateAsyncExports()
                    }}
                  />
                </div>
                {exportFormat === "json" && (
                  <div className="flex items-center justify-between rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-4 py-2.5">
                    <Label htmlFor={`${baseId}-json-pretty`} className="text-xs">
                      {t("jsonPrettyLabel")}
                    </Label>
                    <Switch
                      id={`${baseId}-json-pretty`}
                      checked={jsonPretty}
                      onCheckedChange={(checked) => {
                        setJsonPretty(checked)
                        invalidateAsyncExports()
                      }}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {exportFormat === "xlsx" && (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-xlsx-sheet`}>{t("xlsxSheetNameLabel")}</Label>
                  <Input
                    id={`${baseId}-xlsx-sheet`}
                    value={xlsxSheetName}
                    placeholder={t("xlsxSheetNamePlaceholder")}
                    maxLength={31}
                    onChange={(event) => {
                      setXlsxSheetName(event.target.value)
                      invalidateAsyncExports()
                    }}
                  />
                </div>
                <div className="flex items-center justify-between self-end rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-4 py-2.5">
                  <Label htmlFor={`${baseId}-xlsx-infer`} className="text-xs">
                    {t("inferTypesLabel")}
                  </Label>
                  <Switch
                    id={`${baseId}-xlsx-infer`}
                    checked={inferTypes}
                    onCheckedChange={(checked) => {
                      setInferTypes(checked)
                      invalidateAsyncExports()
                    }}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  disabled={!grid || activeTask === "export-xlsx"}
                  onClick={() => void handleBuildXlsx()}
                >
                  <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                  {t("exportXlsxButton")}
                </Button>

                {xlsxResult && xlsxDownloadUrl && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button asChild variant="outline" size="sm">
                      <a href={xlsxDownloadUrl} download={xlsxResult.file.name}>
                        <Download className="h-4 w-4" aria-hidden="true" />
                        {t("downloadXlsx")}
                      </a>
                    </Button>
                    <SendToMenu
                      value={xlsxResult.file}
                      source={t("sendXlsxSource")}
                      filename={xlsxResult.file.name}
                    />
                  </div>
                )}
              </div>

              {xlsxResult && (
                <p
                  role="status"
                  className="rounded-xl bg-[var(--md-sys-color-secondary-container)] px-3 py-2 text-xs text-[var(--md-sys-color-on-secondary-container)]"
                >
                  {t("xlsxReadyTitle")
                    .replace("{name}", xlsxResult.file.name)
                    .replace("{size}", formatByteSize(xlsxResult.byteLength))
                    .replace("{ms}", String(xlsxResult.elapsedMs))}
                </p>
              )}

              {xlsxNeedsRebuild && !xlsxResult && grid && (
                <p
                  role="status"
                  className="rounded-xl bg-[var(--md-sys-color-surface-container)] px-3 py-2 text-xs text-[var(--md-sys-color-on-surface-variant)]"
                >
                  {t("xlsxStaleNotice")}
                </p>
              )}
            </div>
          )}

          {/* Text format output preview + Copy / Download / SendToMenu */}
          {exportFormat !== "xlsx" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor={`${baseId}-export-output`}>{t("outputPreviewLabel")}</Label>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!activeTextOutput}
                    onClick={() => void handleCopyTextOutput()}
                  >
                    {copiedOutput ? (
                      <Check className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                    {copiedOutput ? t("copiedOutput") : t("copyOutput")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!activeTextOutput}
                    onClick={handleDownloadTextOutput}
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    {t("downloadOutput")}
                  </Button>
                  <SendToMenu
                    value={activeTextOutput}
                    source={t("sendTextExportSource").replace(
                      "{format}",
                      t(`exp_${exportFormat}`),
                    )}
                    disabled={!activeTextOutput}
                  />
                </div>
              </div>

              {useWorkerForTextExport && activeTask === "export-text" && !largeTextExport ? (
                <div
                  role="status"
                  className="flex min-h-40 items-center justify-center gap-2 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] text-sm text-[var(--md-sys-color-on-surface-variant)]"
                >
                  <Loader2 className="h-4 w-4 animate-spin text-[var(--md-sys-color-primary)]" />
                  {t("computingExport")}
                </div>
              ) : (
                <Textarea
                  id={`${baseId}-export-output`}
                  readOnly
                  value={activeTextOutput}
                  aria-label={t("outputPreviewLabel")}
                  className="min-h-56 font-mono text-xs leading-relaxed"
                  spellCheck={false}
                />
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
