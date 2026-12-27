"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Database,
  DatabaseZap,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Table2,
  Trash2,
  Wand2,
  X,
} from "lucide-react"

import { JsonTreeView } from "@/components/json-tree-view"
import { BinaryFileResult } from "@/components/tools/binary-file-result"
import { FileDropZone } from "@/components/tools/file-drop-zone"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useObjectUrl } from "@/hooks/use-object-url"
import { useOpenInTool } from "@/hooks/use-open-in-tool"
import { usePasteFiles } from "@/hooks/use-paste-files"
import { useTranslations } from "@/hooks/use-translations"
import { base64ToBytes } from "@/lib/binary"
import { copyTextToClipboard } from "@/lib/clipboard"
import { createBinaryFile } from "@/lib/file-signature"
import {
  SqlSandboxClient,
  type SandboxTerminatedReason,
  type SandboxWorkerState,
} from "@/lib/sql-data-sandbox-client"
import {
  classifyIncomingText,
  decodeUtfTextBytes,
  exportQueryResultCsv,
  exportQueryResultJson,
  exportQueryResultMarkdown,
  formatSqlIdentifierForInsert,
  getAdaptiveSqlTemplates,
  inferIncomingBlobExtension,
  quoteSqliteIdentifier,
  SAMPLE_JOIN_SQL,
  SQL_SANDBOX_LIMITS,
  sqliteCellText,
  SqlSandboxError,
  type SandboxQueryResult,
  type SandboxSchemaSnapshot,
  type SandboxTextFormat,
  type SchemaObjectInfo,
  type SqliteCell,
  type WorkbookSheetPreview,
} from "@/lib/sql-data-sandbox-tools"
import { transferText } from "@/lib/tool-transfer"
import { zhSqlDataSandbox } from "@/lib/translations/zh-namespaces/sqlDataSandbox"

type BusyKind = "import" | "query" | "export" | "rebuild" | null
type ResultExportFormat = "csv" | "json" | "markdown" | "xlsx"

interface PendingSheetDraft {
  workbookToken: string
  fileName: string
  sheets: Array<WorkbookSheetPreview & { selected: boolean; tableName: string }>
}

const DATA_FILE_ACCEPT =
  ".csv,.tsv,.tab,.xlsx,.xls,.xlsm,.xlsb,.ods,.json,.jsonl,.ndjson,.txt,.sql,text/csv,text/tab-separated-values,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"

const RESULT_PAGE_SIZE = 50
const DEFAULT_SQL =
  "-- 点击「加载多表演示数据集」或拖入 CSV / Excel / JSON 文件开始多表 SQL 分析\nSELECT sqlite_version() AS engine_version;"

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function estimateBase64Bytes(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding)
}

function FileDownloadLinkButton({
  file,
  label,
  variant = "outline",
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

export default function SqlDataSandboxPage() {
  const t = useTranslations("sqlDataSandbox", zhSqlDataSandbox)
  const openInTool = useOpenInTool()

  const clientRef = useRef<SqlSandboxClient | null>(null)
  const taskSeqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const sqlTextareaRef = useRef<HTMLTextAreaElement | null>(null)
  const hasXlsxRef = useRef(false)
  const hasSqliteRef = useRef(false)

  const getClient = useCallback(() => {
    if (!clientRef.current) {
      clientRef.current = new SqlSandboxClient()
    }
    return clientRef.current
  }, [])

  const [schema, setSchema] = useState<SandboxSchemaSnapshot | null>(null)
  const [workerState, setWorkerState] = useState<SandboxWorkerState>("idle")
  const [terminatedReason, setTerminatedReason] = useState<SandboxTerminatedReason>(null)
  const [trackedSourcesCount, setTrackedSourcesCount] = useState(0)
  const [totalInputBytes, setTotalInputBytes] = useState(0)

  const [busyKind, setBusyKind] = useState<BusyKind>(null)
  const [errorState, setErrorState] = useState<{ title: string; description: string; detail?: string } | null>(null)
  const [statusNotice, setStatusNotice] = useState<string | null>(null)
  const [cancelledNotice, setCancelledNotice] = useState(false)

  // Sheet picker & paste text table creation
  const [pendingSheetsQueue, setPendingSheetsQueue] = useState<PendingSheetDraft[]>([])
  const pendingSheets = pendingSheetsQueue[0] ?? null
  const [showPastePanel, setShowPastePanel] = useState(false)
  const [pasteTableName, setPasteTableName] = useState("")
  const [pasteFormat, setPasteFormat] = useState<SandboxTextFormat>("auto")
  const [pasteHasHeader, setPasteHasHeader] = useState(true)
  const [pasteText, setPasteText] = useState("")

  // Schema explorer controls
  const [schemaSearch, setSchemaSearch] = useState("")
  const [expandedTables, setExpandedTables] = useState<Set<string>>(() => new Set())
  const [renamingTable, setRenamingTable] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState("")

  // SQL workbench & query results
  const [sql, setSql] = useState(DEFAULT_SQL)
  const [rowLimit, setRowLimit] = useState("1000")
  const [queryResult, setQueryResult] = useState<SandboxQueryResult | null>(null)
  const [resultPage, setResultPage] = useState(0)
  const [inspectedRow, setInspectedRow] = useState<{ index: number; values: SqliteCell[] } | null>(null)
  const [inspectedBinary, setInspectedBinary] = useState<File | null>(null)

  // Exports
  const [exportFormat, setExportFormat] = useState<ResultExportFormat>("csv")
  const [csvEscapeFormulas, setCsvEscapeFormulas] = useState(true)
  const [csvIncludeBom, setCsvIncludeBom] = useState(false)
  const [copiedNotice, setCopiedNotice] = useState(false)
  const [xlsxFile, setXlsxFile] = useState<File | null>(null)
  const [xlsxStale, setXlsxStale] = useState(false)
  const [sqliteFile, setSqliteFile] = useState<File | null>(null)
  const [sqliteStale, setSqliteStale] = useState(false)

  const syncClientMeta = useCallback(() => {
    const client = getClient()
    setWorkerState(client.workerState)
    setTerminatedReason(client.terminatedReason)
    setTrackedSourcesCount(client.trackedSourceCount)
    setTotalInputBytes(client.totalInputBytes)
  }, [getClient])

  useEffect(() => {
    return () => {
      taskSeqRef.current += 1
      abortRef.current?.abort()
      clientRef.current?.close()
      clientRef.current = null
    }
  }, [])

  const beginTask = useCallback((kind: Exclude<BusyKind, null>) => {
    taskSeqRef.current += 1
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setBusyKind(kind)
    setErrorState(null)
    setCancelledNotice(false)
    return { seq: taskSeqRef.current, signal: controller.signal }
  }, [])

  const applyError = useCallback(
    (cause: unknown, seq: number, signal: AbortSignal) => {
      if (seq !== taskSeqRef.current || signal.aborted) return
      syncClientMeta()
      if (cause instanceof SqlSandboxError) {
        if (cause.code === "cancelled") return
        setErrorState({
          title: t(`errorTitle_${cause.code}`),
          description: t(`errorDesc_${cause.code}`),
          detail: cause.detail || undefined,
        })
        return
      }
      setErrorState({
        title: t("errorTitle_loadFailed"),
        description: t("errorDesc_loadFailed"),
        detail: cause instanceof Error ? cause.message : undefined,
      })
    },
    [syncClientMeta, t],
  )

  const invalidateQueryAndExports = useCallback((invalidateDb: boolean) => {
    setQueryResult(null)
    setResultPage(0)
    setInspectedRow(null)
    setInspectedBinary(null)
    hasXlsxRef.current = false
    setXlsxFile(null)
    setXlsxStale(false)
    if (invalidateDb) {
      if (hasSqliteRef.current) {
        hasSqliteRef.current = false
        setSqliteStale(true)
      }
      setSqliteFile(null)
    }
  }, [])

  const invalidateResultArtifactsOnQuery = useCallback(() => {
    setResultPage(0)
    setInspectedRow(null)
    setInspectedBinary(null)
    if (hasXlsxRef.current) {
      hasXlsxRef.current = false
      setXlsxStale(true)
    }
    setXlsxFile(null)
    if (hasSqliteRef.current) {
      hasSqliteRef.current = false
      setSqliteStale(true)
    }
    setSqliteFile(null)
  }, [])

  const expandImportedTables = useCallback((names: string[]) => {
    setExpandedTables((prev) => {
      const next = new Set(prev)
      names.forEach((n) => next.add(n))
      return next
    })
  }, [])

  const openSheetPreview = useCallback(
    (workbookToken: string, fileName: string, sheets: WorkbookSheetPreview[]) => {
      setPendingSheetsQueue((prev) => [
        ...prev,
        {
          workbookToken,
          fileName,
          sheets: sheets.map((sheet) => ({
            ...sheet,
            selected: !sheet.empty,
            tableName: sheet.candidateTableName,
          })),
        },
      ])
    },
    [],
  )

  const updateCurrentSheetDraft = useCallback(
    (updater: (draft: PendingSheetDraft) => PendingSheetDraft) => {
      setPendingSheetsQueue((prev) =>
        prev.length === 0 ? prev : [updater(prev[0]), ...prev.slice(1)],
      )
    },
    [],
  )

  const handleLoadSample = useCallback(async () => {
    const { seq, signal } = beginTask("import")
    setPendingSheetsQueue([])
    setStatusNotice(null)
    invalidateQueryAndExports(true)
    try {
      const client = getClient()
      const { schema: nextSchema, imported } = await client.loadSample(signal)
      if (seq !== taskSeqRef.current || signal.aborted) return
      setSchema(nextSchema)
      expandImportedTables(imported.map((i) => i.tableName))
      setSql(SAMPLE_JOIN_SQL)
      syncClientMeta()

      setBusyKind("query")
      const queryRes = await client.executeSql(SAMPLE_JOIN_SQL, Number(rowLimit) || 1000, signal)
      if (seq !== taskSeqRef.current || signal.aborted) return
      setSchema(queryRes.schema)
      setQueryResult(queryRes.result)
      setStatusNotice(t("sampleLoadedNotice"))
      syncClientMeta()
    } catch (cause) {
      applyError(cause, seq, signal)
    } finally {
      if (seq === taskSeqRef.current) {
        setBusyKind(null)
        abortRef.current = null
      }
    }
  }, [
    applyError,
    beginTask,
    expandImportedTables,
    getClient,
    invalidateQueryAndExports,
    rowLimit,
    syncClientMeta,
    t,
  ])

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return
      const { seq, signal } = beginTask("import")
      setStatusNotice(null)

      try {
        const client = getClient()
        let latestSchema: SandboxSchemaSnapshot | null = null
        const importedAll: string[] = []
        let loadedSqlFromFile: string | null = null

        for (const file of files) {
          if (seq !== taskSeqRef.current || signal.aborted) return

          if (/\.sql$/i.test(file.name)) {
            if (file.size === 0) throw new SqlSandboxError("emptyFile", file.name)
            if (file.size > SQL_SANDBOX_LIMITS.maxFileBytes) {
              throw new SqlSandboxError("fileTooLarge", file.name)
            }
            const buf =
              typeof file.arrayBuffer === "function"
                ? await file.arrayBuffer()
                : await new Response(file).arrayBuffer()
            if (seq !== taskSeqRef.current || signal.aborted) return
            const text = decodeUtfTextBytes(new Uint8Array(buf))
            if (text.length > SQL_SANDBOX_LIMITS.maxQueryChars) {
              throw new SqlSandboxError("sqlLimit", file.name)
            }
            loadedSqlFromFile = text
            continue
          }

          if (/\.txt$/i.test(file.name) && file.size > 0 && file.size <= SQL_SANDBOX_LIMITS.maxQueryChars) {
            const buf =
              typeof file.arrayBuffer === "function"
                ? await file.arrayBuffer()
                : await new Response(file).arrayBuffer()
            if (seq !== taskSeqRef.current || signal.aborted) return
            const text = decodeUtfTextBytes(new Uint8Array(buf))
            if (classifyIncomingText(text) === "sql") {
              loadedSqlFromFile = text
              continue
            }
          }

          const outcome = await client.importFile(file, signal)
          if (seq !== taskSeqRef.current || signal.aborted) return

          if (outcome.kind === "needs-sheet-selection") {
            openSheetPreview(outcome.workbookToken, outcome.fileName, outcome.sheets)
            setStatusNotice(
              t("incomingWorkbookNotice").replace("{name}", outcome.fileName),
            )
            syncClientMeta()
            continue
          }

          latestSchema = outcome.schema
          const batchNames = outcome.imported.map((item) => item.tableName)
          importedAll.push(...batchNames)
          setSchema(outcome.schema)
          expandImportedTables(batchNames)
          invalidateQueryAndExports(true)
          syncClientMeta()
        }

        if (seq !== taskSeqRef.current || signal.aborted) return

        if (loadedSqlFromFile !== null) {
          setSql(loadedSqlFromFile)
          setStatusNotice(t("incomingSqlNotice"))
          invalidateResultArtifactsOnQuery()
        }

        if (latestSchema) {
          const firstImported = importedAll[0]
          if (firstImported && loadedSqlFromFile === null) {
            setSql(`SELECT * FROM ${quoteSqliteIdentifier(firstImported)} LIMIT 100;`)
            setStatusNotice(
              t("incomingTableNotice")
                .replace("{table}", importedAll.join(", "))
                .replace("{rows}", String(latestSchema.totalRows)),
            )
          }
        }
        syncClientMeta()
      } catch (cause) {
        applyError(cause, seq, signal)
      } finally {
        if (seq === taskSeqRef.current) {
          setBusyKind(null)
          abortRef.current = null
        }
      }
    },
    [
      applyError,
      beginTask,
      expandImportedTables,
      getClient,
      invalidateQueryAndExports,
      invalidateResultArtifactsOnQuery,
      openSheetPreview,
      syncClientMeta,
      t,
    ],
  )

  const handleConfirmSheetImport = useCallback(async () => {
    if (!pendingSheets) return
    const selected = pendingSheets.sheets
      .filter((s) => s.selected && !s.empty)
      .map((s) => ({
        sheetName: s.sheetName,
        tableName: s.tableName.trim() || s.candidateTableName,
      }))
    if (selected.length === 0) return

    const { seq, signal } = beginTask("import")
    try {
      const client = getClient()
      const { schema: nextSchema, imported } = await client.confirmWorkbookSheets(
        pendingSheets.workbookToken,
        selected,
        signal,
      )
      if (seq !== taskSeqRef.current || signal.aborted) return
      setPendingSheetsQueue((prev) => prev.slice(1))
      setSchema(nextSchema)
      expandImportedTables(imported.map((i) => i.tableName))
      invalidateQueryAndExports(true)
      if (imported[0]) {
        setSql(`SELECT * FROM ${quoteSqliteIdentifier(imported[0].tableName)} LIMIT 100;`)
        setStatusNotice(
          t("incomingTableNotice")
            .replace("{table}", imported.map((i) => i.tableName).join(", "))
            .replace(
              "{rows}",
              String(imported.reduce((sum, i) => sum + i.rowCount, 0)),
            ),
        )
      }
      syncClientMeta()
    } catch (cause) {
      applyError(cause, seq, signal)
    } finally {
      if (seq === taskSeqRef.current) {
        setBusyKind(null)
        abortRef.current = null
      }
    }
  }, [
    applyError,
    beginTask,
    expandImportedTables,
    getClient,
    invalidateQueryAndExports,
    pendingSheets,
    syncClientMeta,
    t,
  ])

  const handleCancelSheetPicker = useCallback(() => {
    if (pendingSheets) {
      getClient().discardPendingWorkbook(pendingSheets.workbookToken)
      setPendingSheetsQueue((prev) => prev.slice(1))
    }
  }, [getClient, pendingSheets])

  const importRawTextAsTable = useCallback(
    async (
      text: string,
      tableNameHint: string,
      format: SandboxTextFormat,
      hasHeader: boolean,
      sourceName = "pasted-data",
    ) => {
      const { seq, signal } = beginTask("import")
      setStatusNotice(null)
      try {
        const client = getClient()
        const { schema: nextSchema, imported } = await client.importText(
          { text, tableNameHint, sourceName, format, hasHeader },
          signal,
        )
        if (seq !== taskSeqRef.current || signal.aborted) return
        setSchema(nextSchema)
        expandImportedTables(imported.map((i) => i.tableName))
        invalidateQueryAndExports(true)
        setShowPastePanel(false)
        setPasteText("")
        setPasteTableName("")
        if (imported[0]) {
          setSql(`SELECT * FROM ${quoteSqliteIdentifier(imported[0].tableName)} LIMIT 100;`)
          setStatusNotice(
            t("incomingTableNotice")
              .replace("{table}", imported[0].tableName)
              .replace("{rows}", String(imported[0].rowCount)),
          )
        }
        syncClientMeta()
      } catch (cause) {
        applyError(cause, seq, signal)
      } finally {
        if (seq === taskSeqRef.current) {
          setBusyKind(null)
          abortRef.current = null
        }
      }
    },
    [
      applyError,
      beginTask,
      expandImportedTables,
      getClient,
      invalidateQueryAndExports,
      syncClientMeta,
      t,
    ],
  )

  const handleRunSql = useCallback(
    async (overrideSql?: string) => {
      const targetSql = overrideSql ?? sql
      if (!targetSql.trim()) return
      const { seq, signal } = beginTask("query")
      setStatusNotice(null)
      invalidateResultArtifactsOnQuery()
      try {
        const client = getClient()
        const { result, schema: nextSchema } = await client.executeSql(
          targetSql,
          Number(rowLimit) || 1000,
          signal,
        )
        if (seq !== taskSeqRef.current || signal.aborted) return
        setSchema(nextSchema)
        setQueryResult(result)
        syncClientMeta()
      } catch (cause) {
        applyError(cause, seq, signal)
      } finally {
        if (seq === taskSeqRef.current) {
          setBusyKind(null)
          abortRef.current = null
        }
      }
    },
    [
      applyError,
      beginTask,
      getClient,
      invalidateResultArtifactsOnQuery,
      rowLimit,
      sql,
      syncClientMeta,
    ],
  )

  const handleCancelTask = useCallback(() => {
    taskSeqRef.current += 1
    abortRef.current?.abort()
    abortRef.current = null
    getClient().cancel()
    setBusyKind(null)
    setCancelledNotice(true)
    syncClientMeta()
  }, [getClient, syncClientMeta])

  const handleRebuildWorker = useCallback(async () => {
    const { seq, signal } = beginTask("rebuild")
    setStatusNotice(null)
    invalidateQueryAndExports(true)
    try {
      const client = getClient()
      const nextSchema = await client.rebuild(signal)
      if (seq !== taskSeqRef.current || signal.aborted) return
      setSchema(nextSchema)
      syncClientMeta()
    } catch (cause) {
      applyError(cause, seq, signal)
    } finally {
      if (seq === taskSeqRef.current) {
        setBusyKind(null)
        abortRef.current = null
      }
    }
  }, [applyError, beginTask, getClient, invalidateQueryAndExports, syncClientMeta])

  const handleClearSandbox = useCallback(async () => {
    const { seq, signal } = beginTask("rebuild")
    setPendingSheetsQueue([])
    setStatusNotice(null)
    setRenamingTable(null)
    invalidateQueryAndExports(true)
    try {
      const client = getClient()
      const nextSchema = await client.clearAll(signal)
      if (seq !== taskSeqRef.current || signal.aborted) return
      setSchema(nextSchema)
      setExpandedTables(new Set())
      setSql(DEFAULT_SQL)
      syncClientMeta()
    } catch (cause) {
      applyError(cause, seq, signal)
    } finally {
      if (seq === taskSeqRef.current) {
        setBusyKind(null)
        abortRef.current = null
      }
    }
  }, [applyError, beginTask, getClient, invalidateQueryAndExports, syncClientMeta])

  const handleRenameTable = useCallback(
    async (oldName: string) => {
      const nextName = renameDraft.trim()
      if (!nextName) return
      const { seq, signal } = beginTask("import")
      setStatusNotice(null)
      try {
        const client = getClient()
        const { newName, schema: nextSchema } = await client.renameTable(oldName, nextName, signal)
        if (seq !== taskSeqRef.current || signal.aborted) return
        setSchema(nextSchema)
        setRenamingTable(null)
        setRenameDraft("")
        setExpandedTables((prev) => {
          const next = new Set(prev)
          if (next.delete(oldName)) next.add(newName)
          return next
        })
        invalidateQueryAndExports(true)
        syncClientMeta()
      } catch (cause) {
        applyError(cause, seq, signal)
      } finally {
        if (seq === taskSeqRef.current) {
          setBusyKind(null)
          abortRef.current = null
        }
      }
    },
    [
      applyError,
      beginTask,
      getClient,
      invalidateQueryAndExports,
      renameDraft,
      syncClientMeta,
    ],
  )

  const handleDropTable = useCallback(
    async (tableName: string) => {
      const { seq, signal } = beginTask("import")
      setStatusNotice(null)
      try {
        const client = getClient()
        const nextSchema = await client.dropTable(tableName, signal)
        if (seq !== taskSeqRef.current || signal.aborted) return
        setSchema(nextSchema)
        setExpandedTables((prev) => {
          const next = new Set(prev)
          next.delete(tableName)
          return next
        })
        invalidateQueryAndExports(true)
        syncClientMeta()
      } catch (cause) {
        applyError(cause, seq, signal)
      } finally {
        if (seq === taskSeqRef.current) {
          setBusyKind(null)
          abortRef.current = null
        }
      }
    },
    [applyError, beginTask, getClient, invalidateQueryAndExports, syncClientMeta],
  )

  const handleFormatSql = useCallback(async () => {
    const targetSql = sql
    if (!targetSql.trim()) return
    try {
      const { format } = await import("sql-formatter")
      const formatted = format(targetSql, {
        language: "sqlite",
        keywordCase: "upper",
        tabWidth: 2,
        linesBetweenQueries: 1,
      })
      setSql((prev) => (prev === targetSql ? formatted : prev))
      setErrorState(null)
    } catch (cause) {
      setErrorState({
        title: t("errorTitle_queryFailed"),
        description: t("errorDesc_queryFailed"),
        detail: cause instanceof Error ? cause.message : undefined,
      })
    }
  }, [sql, t])

  const handleGenerateXlsx = useCallback(async () => {
    if (!queryResult || queryResult.columns.length === 0) return
    const { seq, signal } = beginTask("export")
    try {
      const file = await getClient().exportResultXlsx(queryResult, "QueryResult", signal)
      if (seq !== taskSeqRef.current || signal.aborted) return
      hasXlsxRef.current = true
      setXlsxFile(file)
      setXlsxStale(false)
    } catch (cause) {
      applyError(cause, seq, signal)
    } finally {
      if (seq === taskSeqRef.current) {
        setBusyKind(null)
        abortRef.current = null
      }
    }
  }, [applyError, beginTask, getClient, queryResult])

  const handleGenerateSqlite = useCallback(async () => {
    const { seq, signal } = beginTask("export")
    try {
      const file = await getClient().exportSqliteFile("sandbox-database.sqlite", signal)
      if (seq !== taskSeqRef.current || signal.aborted) return
      hasSqliteRef.current = true
      setSqliteFile(file)
      setSqliteStale(false)
      syncClientMeta()
    } catch (cause) {
      applyError(cause, seq, signal)
    } finally {
      if (seq === taskSeqRef.current) {
        setBusyKind(null)
        abortRef.current = null
      }
    }
  }, [applyError, beginTask, getClient, syncClientMeta])

  // Incoming transfers from SendToMenu / Data Journey
  useIncomingInput((transfer) => {
    const payload = transfer.value
    if (payload instanceof File) {
      const mimeExt = inferIncomingBlobExtension(payload.type)
      const hasKnownExt =
        /\.(?:csv|tsv|tab|xlsx|xls|xlsm|xlsb|ods|json|jsonl|ndjson|txt|sql)$/i.test(payload.name)
      const normalizedFile =
        !hasKnownExt && (mimeExt === "xlsx" || mimeExt === "xls" || mimeExt === "ods")
          ? new File(
              [payload],
              `${payload.name.replace(/\.[^.]+$/, "") || "incoming-data"}.${mimeExt}`,
              { type: payload.type },
            )
          : payload
      void handleFilesSelected([normalizedFile])
      return
    }
    if (payload instanceof Blob) {
      const ext = inferIncomingBlobExtension(payload.type)
      const wrapped = new File([payload], `incoming-data.${ext}`, {
        type: payload.type || "text/csv",
      })
      void handleFilesSelected([wrapped])
      return
    }
    if (payload !== null && typeof payload === "object") {
      const serialized = transferText(payload)
      if (serialized !== null) {
        void importRawTextAsTable(serialized, "imported_data", "json", true, transfer.source || "handoff")
      }
      return
    }
    const text = transferText(payload)
    if (text !== null) {
      if (!text.trim()) return
      const kind = classifyIncomingText(text)
      if (kind === "sql") {
        taskSeqRef.current += 1
        abortRef.current?.abort()
        setBusyKind(null)
        setSql(text)
        setErrorState(null)
        setStatusNotice(t("incomingSqlNotice"))
        invalidateResultArtifactsOnQuery()
      } else {
        void importRawTextAsTable(text, "imported_data", kind, true, transfer.source || "handoff")
      }
    }
  })

  // Global Ctrl+V paste for data files
  usePasteFiles((files) => {
    if (files.length > 0 && busyKind === null) {
      void handleFilesSelected(files)
    }
  })

  const insertTokenIntoSql = useCallback((token: string) => {
    const el = sqlTextareaRef.current
    if (!el || typeof el.selectionStart !== "number") {
      setSql((prev) => (prev.trim() ? `${prev.trimEnd()} ${token}` : token))
      return
    }
    const start = el.selectionStart
    const end = el.selectionEnd ?? start
    setSql((prev) => {
      const before = prev.slice(0, start)
      const after = prev.slice(end)
      const needsLeadSpace = before.length > 0 && !/[\s(,.]$/.test(before)
      const needsTrailSpace = after.length > 0 && !/^[\s),.;]/.test(after)
      const inserted = `${needsLeadSpace ? " " : ""}${token}${needsTrailSpace ? " " : ""}`
      return `${before}${inserted}${after}`
    })
  }, [])

  const templates = useMemo(() => getAdaptiveSqlTemplates(schema), [schema])

  const filteredSchemaObjects = useMemo(() => {
    const all = schema?.objects ?? []
    const needle = schemaSearch.trim().toLowerCase()
    if (!needle) return all
    return all.filter(
      (obj) =>
        obj.name.toLowerCase().includes(needle) ||
        obj.tableName.toLowerCase().includes(needle) ||
        obj.columns.some((c) => c.name.toLowerCase().includes(needle)) ||
        obj.indexes.some((idx) => idx.name.toLowerCase().includes(needle)),
    )
  }, [schema, schemaSearch])

  const tableObjects = useMemo(
    () => filteredSchemaObjects.filter((obj) => obj.type === "table"),
    [filteredSchemaObjects],
  )
  const otherObjects = useMemo(
    () => filteredSchemaObjects.filter((obj) => obj.type !== "table"),
    [filteredSchemaObjects],
  )

  const exportedText = useMemo(() => {
    if (!queryResult || !queryResult.hasResultSet || queryResult.columns.length === 0) return ""
    if (exportFormat === "csv") {
      return exportQueryResultCsv(queryResult, {
        escapeFormulas: csvEscapeFormulas,
        includeBom: csvIncludeBom,
      })
    }
    if (exportFormat === "json") {
      return exportQueryResultJson(queryResult, { pretty: true })
    }
    if (exportFormat === "markdown") {
      return exportQueryResultMarkdown(queryResult, { prettyAlign: true })
    }
    return ""
  }, [csvEscapeFormulas, csvIncludeBom, exportFormat, queryResult])

  const exportedTextFile = useMemo(() => {
    if (!exportedText || exportFormat === "xlsx") return null
    const ext = exportFormat === "markdown" ? "md" : exportFormat
    const mime =
      exportFormat === "csv"
        ? "text/csv;charset=utf-8"
        : exportFormat === "json"
          ? "application/json;charset=utf-8"
          : "text/markdown;charset=utf-8"
    return new File([exportedText], `sql-query-result.${ext}`, { type: mime })
  }, [exportFormat, exportedText])

  const exportTextSendSource =
    exportFormat === "json"
      ? t("sendResultJsonSource")
      : exportFormat === "markdown"
        ? t("sendResultMarkdownSource")
        : t("sendResultCsvSource")

  const totalResultPages = Math.max(
    1,
    Math.ceil((queryResult?.rows.length ?? 0) / RESULT_PAGE_SIZE),
  )
  const visibleRows = useMemo(
    () =>
      queryResult?.rows.slice(
        resultPage * RESULT_PAGE_SIZE,
        (resultPage + 1) * RESULT_PAGE_SIZE,
      ) ?? [],
    [queryResult, resultPage],
  )

  const renderCell = (value: SqliteCell, rowIndex: number, colIndex: number) => {
    if (value === null) {
      return (
        <span className="inline-flex rounded bg-md-surface-container-high px-1.5 py-0.5 font-mono text-[11px] italic text-md-on-surface-variant">
          {t("nullBadge")}
        </span>
      )
    }
    if (typeof value === "object") {
      if ("$bigint" in value) {
        return (
          <span className="inline-flex items-center gap-1.5 font-mono text-xs text-md-on-surface">
            <span>{value.$bigint}</span>
            <Badge variant="outline" className="px-1 py-0 text-[10px] font-normal">
              {t("bigintBadge")}
            </Badge>
          </span>
        )
      }
      if ("$binary" in value || "$textBytes" in value) {
        const b64 = "$binary" in value ? value.$binary : value.$textBytes
        const byteCount = estimateBase64Bytes(b64)
        const label = ("$binary" in value ? t("blobButtonLabel") : t("textBytesButtonLabel")).replace(
          "{bytes}",
          String(byteCount),
        )
        return (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 font-mono text-xs"
            onClick={() => {
              setInspectedRow(null)
              setInspectedBinary(
                createBinaryFile(
                  new Uint8Array(base64ToBytes(b64)),
                  `row-${rowIndex + 1}-col-${colIndex + 1}.bin`,
                ),
              )
            }}
          >
            {label}
          </Button>
        )
      }
    }
    const text = sqliteCellText(value)
    return (
      <span className="whitespace-pre-wrap break-all font-mono text-xs">
        {text.slice(0, 240)}
        {text.length > 240 ? "…" : ""}
      </span>
    )
  }

  const toggleExpandTable = (tableName: string) => {
    setExpandedTables((prev) => {
      const next = new Set(prev)
      if (next.has(tableName)) next.delete(tableName)
      else next.add(tableName)
      return next
    })
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-1 pb-10 sm:px-3">
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-md-primary-container text-md-on-primary-container">
            <DatabaseZap className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-md-on-surface">{t("title")}</h1>
            <p className="mt-1 max-w-4xl text-sm text-md-on-surface-variant">{t("description")}</p>
          </div>
        </div>
        <Badge variant="secondary" className="gap-1.5 px-3 py-1 text-xs">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          {t("localBadge")}
        </Badge>
      </header>

      {/* Section 1: Multi-Source Data Ingestion */}
      <Card className="border-md-outline-variant bg-md-surface-container-low">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <FileSpreadsheet className="h-5 w-5 text-md-primary" aria-hidden="true" />
              {t("importCardTitle")}
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleLoadSample()}
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                {t("loadSampleBtn")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowPastePanel((v) => !v)}
              >
                <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
                {t("pasteDataBtn")}
              </Button>
              {(trackedSourcesCount > 0 || (schema?.totalTables ?? 0) > 0) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleClearSandbox()}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  {t("clearSandboxBtn")}
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <FileDropZone
            accept={DATA_FILE_ACCEPT}
            multiple
            maxBytes={SQL_SANDBOX_LIMITS.maxFileBytes}
            title={t("dropTitle")}
            hint={t("dropHint")}
            onFiles={(files) => void handleFilesSelected(files)}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-md-on-surface-variant">
            <span>{t("limitsHint")}</span>
            <span className="font-mono">
              {t("sourceSummary")
                .replace("{version}", schema?.version || t("sqliteVersionPending"))
                .replace("{tables}", String(schema?.totalTables ?? 0))
                .replace("{rows}", String(schema?.totalRows ?? 0))
                .replace("{size}", formatBytes(totalInputBytes))}
            </span>
          </div>

          {/* Paste Raw Text Quick Table Creator */}
          {showPastePanel && (
            <section className="space-y-3 rounded-2xl border border-md-outline-variant bg-md-surface-container p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-md-on-surface">
                    {t("pasteModalTitle")}
                  </h3>
                  <p className="text-xs text-md-on-surface-variant">{t("pasteModalDesc")}</p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("pasteCancelBtn")}
                  onClick={() => setShowPastePanel(false)}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="paste-table-name">{t("pasteTableNameLabel")}</Label>
                  <Input
                    id="paste-table-name"
                    value={pasteTableName}
                    onChange={(e) => setPasteTableName(e.target.value)}
                    placeholder={t("pasteTableNamePlaceholder")}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="paste-format-select">{t("pasteFormatLabel")}</Label>
                  <Select
                    value={pasteFormat}
                    onValueChange={(v) => setPasteFormat(v as SandboxTextFormat)}
                  >
                    <SelectTrigger id="paste-format-select" aria-label={t("pasteFormatLabel")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">{t("pasteFormatAuto")}</SelectItem>
                      <SelectItem value="csv">{t("pasteFormatCsv")}</SelectItem>
                      <SelectItem value="tsv">{t("pasteFormatTsv")}</SelectItem>
                      <SelectItem value="json">{t("pasteFormatJson")}</SelectItem>
                      <SelectItem value="jsonl">{t("pasteFormatJsonl")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-end pb-2">
                  <div className="flex items-center gap-2">
                    <Switch
                      id="paste-has-header"
                      checked={pasteHasHeader}
                      onCheckedChange={setPasteHasHeader}
                    />
                    <Label htmlFor="paste-has-header">{t("pasteHasHeaderLabel")}</Label>
                  </div>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="paste-table-content">{t("pasteContentLabel")}</Label>
                <Textarea
                  id="paste-table-content"
                  rows={5}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={t("pasteContentPlaceholder")}
                  className="font-mono text-xs"
                  spellCheck={false}
                />
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowPastePanel(false)}
                >
                  {t("pasteCancelBtn")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={!pasteText.trim() || busyKind !== null}
                  onClick={() =>
                    void importRawTextAsTable(
                      pasteText,
                      pasteTableName.trim() || "pasted_table",
                      pasteFormat,
                      pasteHasHeader,
                      "pasted-text",
                    )
                  }
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {t("pasteConfirmBtn")}
                </Button>
              </div>
            </section>
          )}

          {/* Multi-Sheet Excel Picker */}
          {pendingSheets && (
            <section
              aria-label={t("sheetPickerTitle")}
              className="space-y-3 rounded-2xl border border-md-primary bg-md-surface-container p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-md-on-surface">
                    {t("sheetPickerTitle")}
                  </h3>
                  <p className="text-xs text-md-on-surface-variant">
                    {t("sheetPickerDesc")
                      .replace("{name}", pendingSheets.fileName)
                      .replace("{count}", String(pendingSheets.sheets.length))}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      updateCurrentSheetDraft((prev) => ({
                        ...prev,
                        sheets: prev.sheets.map((s) => ({
                          ...s,
                          selected: !s.empty,
                        })),
                      }))
                    }
                  >
                    {t("sheetSelectAll")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      updateCurrentSheetDraft((prev) => ({
                        ...prev,
                        sheets: prev.sheets.map((s) => ({ ...s, selected: false })),
                      }))
                    }
                  >
                    {t("sheetDeselectAll")}
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                {pendingSheets.sheets.map((sheet, idx) => (
                  <div
                    key={`${sheet.sheetName}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <Checkbox
                        id={`sheet-check-${idx}`}
                        aria-label={sheet.sheetName}
                        checked={sheet.selected}
                        disabled={sheet.empty}
                        onCheckedChange={(checked) =>
                          updateCurrentSheetDraft((prev) => ({
                            ...prev,
                            sheets: prev.sheets.map((s, sIdx) =>
                              sIdx === idx ? { ...s, selected: Boolean(checked) } : s,
                            ),
                          }))
                        }
                      />
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Label
                            htmlFor={`sheet-check-${idx}`}
                            className="font-mono text-sm font-medium text-md-on-surface"
                          >
                            {sheet.sheetName}
                          </Label>
                          {sheet.empty ? (
                            <Badge variant="outline" className="text-[11px]">
                              {t("sheetEmptyBadge")}
                            </Badge>
                          ) : (
                            <Badge variant="secondary" className="text-[11px]">
                              {t("sheetDimensions")
                                .replace("{rows}", String(sheet.rowCount))
                                .replace("{cols}", String(sheet.columnCount))}
                            </Badge>
                          )}
                        </div>
                        {!sheet.empty && sheet.previewHeaders.length > 0 && (
                          <p className="truncate text-xs text-md-on-surface-variant">
                            {t("sheetPreviewCols").replace(
                              "{cols}",
                              sheet.previewHeaders.join(", "),
                            )}
                          </p>
                        )}
                      </div>
                    </div>

                    {!sheet.empty && (
                      <div className="flex items-center gap-2">
                        <Label
                          htmlFor={`sheet-name-${idx}`}
                          className="shrink-0 text-xs text-md-on-surface-variant"
                        >
                          {t("sheetCandidateLabel")}
                        </Label>
                        <Input
                          id={`sheet-name-${idx}`}
                          aria-label={`${sheet.sheetName} ${t("sheetCandidateLabel")}`}
                          value={sheet.tableName}
                          disabled={!sheet.selected}
                          onChange={(e) =>
                            updateCurrentSheetDraft((prev) => ({
                              ...prev,
                              sheets: prev.sheets.map((s, sIdx) =>
                                sIdx === idx ? { ...s, tableName: e.target.value } : s,
                              ),
                            }))
                          }
                          className="h-8 w-44 font-mono text-xs"
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleCancelSheetPicker}
                >
                  {t("sheetCancelBtn")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={
                    busyKind !== null ||
                    pendingSheets.sheets.filter((s) => s.selected && !s.empty).length === 0
                  }
                  onClick={() => void handleConfirmSheetImport()}
                >
                  {t("sheetConfirmBtn").replace(
                    "{count}",
                    String(pendingSheets.sheets.filter((s) => s.selected && !s.empty).length),
                  )}
                </Button>
              </div>
            </section>
          )}
        </CardContent>
      </Card>

      {/* Worker Terminated Recovery Banner */}
      {workerState === "terminated" && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-md-outline-variant bg-md-tertiary-container p-4 text-md-on-tertiary-container"
        >
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div className="space-y-1 text-sm">
              <p className="font-semibold">{t("workerTerminatedTitle")}</p>
              <p className="text-xs leading-relaxed">
                {(terminatedReason === "timeout"
                  ? t("workerTerminatedTimeout")
                  : terminatedReason === "cancelled"
                    ? t("workerTerminatedCancelled")
                    : t("workerTerminatedError")
                ).replace("{count}", String(trackedSourcesCount))}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busyKind === "rebuild"}
            onClick={() => void handleRebuildWorker()}
          >
            <RefreshCw className={busyKind === "rebuild" ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
            {busyKind === "rebuild" ? t("rebuildingStatus") : t("rebuildWorkerBtn")}
          </Button>
        </div>
      )}

      {/* Status, Cancel & Error Banners */}
      {cancelledNotice && workerState !== "terminated" && (
        <p
          role="status"
          className="rounded-xl bg-md-surface-container-high px-4 py-2.5 text-sm text-md-on-surface"
        >
          {t("cancelledNotice")}
        </p>
      )}
      {statusNotice && (
        <p
          role="status"
          className="rounded-xl bg-md-secondary-container px-4 py-2.5 text-sm text-md-on-secondary-container"
        >
          {statusNotice}
        </p>
      )}
      {errorState && (
        <div
          role="alert"
          className="space-y-1 rounded-xl bg-md-error-container p-4 text-sm text-md-on-error-container"
        >
          <p className="font-semibold">{errorState.title}</p>
          <p className="text-xs">{errorState.description}</p>
          {errorState.detail && (
            <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-xs opacity-90">
              {errorState.detail}
            </pre>
          )}
        </div>
      )}

      {/* Main Workspace Grid: Schema Explorer (left) + SQL Editor & Results (right) */}
      <div className="grid min-w-0 gap-4 lg:grid-cols-[19rem_minmax(0,1fr)]">
        {/* Schema Explorer */}
        <aside className="min-w-0 space-y-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-md-on-surface">
              <Database className="h-4 w-4 text-md-primary" aria-hidden="true" />
              {t("schemaTitle")}
            </h2>
            <Badge variant="outline" className="font-mono text-xs">
              {schema?.totalTables ?? 0}
            </Badge>
          </div>

          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-md-on-surface-variant"
              aria-hidden="true"
            />
            <Input
              aria-label={t("schemaSearchPlaceholder")}
              placeholder={t("schemaSearchPlaceholder")}
              value={schemaSearch}
              onChange={(e) => setSchemaSearch(e.target.value)}
              className="h-9 pl-8 text-xs"
            />
          </div>

          {tableObjects.length === 0 && otherObjects.length === 0 ? (
            <p className="rounded-xl border border-dashed border-md-outline-variant p-4 text-xs leading-relaxed text-md-on-surface-variant">
              {t("schemaEmpty")}
            </p>
          ) : (
            <div className="max-h-[42rem] space-y-2 overflow-y-auto pr-1">
              {tableObjects.map((tbl: SchemaObjectInfo) => {
                const expanded = expandedTables.has(tbl.name)
                const isRenaming = renamingTable === tbl.name
                return (
                  <div
                    key={tbl.name}
                    className="rounded-xl border border-md-outline-variant bg-md-surface-container p-2.5"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => toggleExpandTable(tbl.name)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        {expanded ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-md-on-surface-variant" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-md-on-surface-variant" />
                        )}
                        <Table2 className="h-3.5 w-3.5 shrink-0 text-md-primary" aria-hidden="true" />
                        <span
                          className="truncate font-mono text-xs font-semibold text-md-on-surface"
                          title={tbl.name}
                        >
                          {tbl.name}
                        </span>
                      </button>
                      <Badge variant="secondary" className="shrink-0 px-1.5 py-0 font-mono text-[10px]">
                        {t("schemaTableRows").replace("{count}", String(tbl.rowCount ?? 0))}
                      </Badge>
                    </div>

                    {isRenaming ? (
                      <div className="mt-2 flex items-center gap-1">
                        <Input
                          aria-label={`${t("schemaRenameBtn")} ${tbl.name}`}
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          placeholder={t("schemaRenamePlaceholder")}
                          className="h-7 font-mono text-xs"
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault()
                              void handleRenameTable(tbl.name)
                            } else if (e.key === "Escape") {
                              setRenamingTable(null)
                            }
                          }}
                        />
                        <Button
                          type="button"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => void handleRenameTable(tbl.name)}
                        >
                          {t("schemaRenameConfirm")}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => setRenamingTable(null)}
                        >
                          {t("schemaRenameCancel")}
                        </Button>
                      </div>
                    ) : (
                      <div className="mt-2 flex flex-wrap items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 px-1.5 text-[11px]"
                          title={t("schemaPreviewBtn")}
                          aria-label={`${t("schemaPreviewBtn")} ${tbl.name}`}
                          disabled={busyKind !== null}
                          onClick={() => {
                            const previewSql = `SELECT * FROM ${quoteSqliteIdentifier(tbl.name)} LIMIT 100;`
                            setSql(previewSql)
                            void handleRunSql(previewSql)
                          }}
                        >
                          <Eye className="h-3 w-3" aria-hidden="true" />
                          {t("schemaPreviewBtn")}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6"
                          title={t("schemaInsertTableBtn")}
                          aria-label={`${t("schemaInsertTableBtn")} ${tbl.name}`}
                          onClick={() => insertTokenIntoSql(formatSqlIdentifierForInsert(tbl.name))}
                        >
                          <Plus className="h-3 w-3" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6"
                          title={t("schemaRenameBtn")}
                          aria-label={`${t("schemaRenameBtn")} ${tbl.name}`}
                          disabled={busyKind !== null}
                          onClick={() => {
                            setRenamingTable(tbl.name)
                            setRenameDraft(tbl.name)
                          }}
                        >
                          <Pencil className="h-3 w-3" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 text-md-error"
                          title={t("schemaDeleteBtn")}
                          aria-label={`${t("schemaDeleteBtn")} ${tbl.name}`}
                          disabled={busyKind !== null}
                          onClick={() => void handleDropTable(tbl.name)}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    )}

                    {expanded && (
                      <div className="mt-2 space-y-2 border-t border-md-outline-variant pt-2">
                        <p className="text-[11px] font-medium text-md-on-surface-variant">
                          {t("schemaColumnsTitle").replace("{count}", String(tbl.columns.length))}
                        </p>
                        <ul className="space-y-1">
                          {tbl.columns.map((col) => (
                            <li key={col.name} className="flex items-center justify-between gap-1 text-xs">
                              <button
                                type="button"
                                onClick={() =>
                                  insertTokenIntoSql(formatSqlIdentifierForInsert(col.name))
                                }
                                className="min-w-0 truncate text-left font-mono text-[11px] text-md-on-surface hover:text-md-primary"
                                title={col.name}
                              >
                                {col.name}
                              </button>
                              <div className="flex shrink-0 items-center gap-1">
                                {col.pk > 0 && (
                                  <Badge variant="outline" className="px-1 py-0 text-[9px]">
                                    {t("schemaPkBadge")}
                                  </Badge>
                                )}
                                {col.notNull && (
                                  <Badge variant="outline" className="px-1 py-0 text-[9px]">
                                    {t("schemaNotNullBadge")}
                                  </Badge>
                                )}
                                <Badge variant="secondary" className="px-1.5 py-0 font-mono text-[10px]">
                                  {col.type || "TEXT"}
                                </Badge>
                              </div>
                            </li>
                          ))}
                        </ul>

                        {tbl.indexes.length > 0 && (
                          <div className="space-y-1 border-t border-md-outline-variant/60 pt-1.5">
                            <p className="flex items-center gap-1 text-[11px] font-medium text-md-on-surface-variant">
                              <KeyRound className="h-3 w-3" aria-hidden="true" />
                              {t("schemaIndexesTitle").replace("{count}", String(tbl.indexes.length))}
                            </p>
                            <ul className="space-y-1">
                              {tbl.indexes.map((idx) => (
                                <li
                                  key={idx.name}
                                  className="flex items-center justify-between gap-1 font-mono text-[11px] text-md-on-surface-variant"
                                >
                                  <span className="truncate" title={idx.name}>
                                    {idx.name} ({idx.columns.join(", ")})
                                  </span>
                                  {idx.unique && (
                                    <Badge variant="outline" className="px-1 py-0 text-[9px]">
                                      {t("schemaUniqueBadge")}
                                    </Badge>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}

              {otherObjects.length > 0 && (
                <div className="space-y-1.5 pt-2">
                  <p className="text-[11px] font-medium text-md-on-surface-variant">
                    {t("schemaViewsTitle")}
                  </p>
                  {otherObjects.map((obj) => (
                    <div
                      key={`${obj.type}:${obj.name}`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-md-outline-variant bg-md-surface-container px-2.5 py-2 text-xs"
                    >
                      <span className="truncate font-mono text-md-on-surface">{obj.name}</span>
                      <Badge variant="outline" className="shrink-0 text-[10px] uppercase">
                        {obj.type}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </aside>

        {/* Right Column: SQL Editor + Results & Exports */}
        <div className="min-w-0 space-y-4">
          {/* Section 2: SQL Editor & Templates */}
          <Card className="border-md-outline-variant bg-md-surface-container-low">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base">{t("editorTitle")}</CardTitle>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!sql.trim()}
                    onClick={() => void handleFormatSql()}
                  >
                    <Wand2 className="h-4 w-4" aria-hidden="true" />
                    {t("formatSqlBtn")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={!sql.trim()}
                    onClick={() => setSql("")}
                  >
                    {t("clearSqlBtn")}
                  </Button>
                  <SendToMenu
                    value={sql}
                    source={t("sendSqlSource")}
                    filename="sandbox-query.sql"
                    disabled={!sql.trim()}
                  />
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-md-on-surface-variant">
                  {t("templatesLabel")}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {templates.map((tpl) => (
                    <Button
                      key={tpl.id}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2.5 text-xs"
                      title={t(tpl.descriptionKey)}
                      onClick={() => setSql(tpl.sql)}
                    >
                      {t(tpl.titleKey)}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sandbox-sql-editor">{t("sqlEditorLabel")}</Label>
                <Textarea
                  ref={sqlTextareaRef}
                  id="sandbox-sql-editor"
                  data-primary-input="true"
                  rows={8}
                  value={sql}
                  onChange={(e) => setSql(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                      e.preventDefault()
                      if (busyKind === null && sql.trim()) {
                        void handleRunSql()
                      }
                    }
                  }}
                  placeholder={t("sqlEditorPlaceholder")}
                  className="min-h-40 font-mono text-sm leading-relaxed"
                  spellCheck={false}
                />
                <p className="text-xs text-md-on-surface-variant">{t("sqlEditorHint")}</p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Label htmlFor="sandbox-row-limit" className="text-xs">
                    {t("rowLimitLabel")}
                  </Label>
                  <Select value={rowLimit} onValueChange={setRowLimit} disabled={busyKind !== null}>
                    <SelectTrigger
                      id="sandbox-row-limit"
                      aria-label={t("rowLimitLabel")}
                      className="h-9 w-28"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {["100", "1000", "5000", "10000"].map((val) => (
                        <SelectItem key={val} value={val}>
                          {val}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {busyKind !== null && (
                    <>
                      <span
                        role="status"
                        className="flex items-center gap-1.5 text-xs text-md-on-surface-variant"
                      >
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        {busyKind === "rebuild" ? t("rebuildingStatus") : t("runningStatus")}
                      </span>
                      <Button type="button" variant="outline" size="sm" onClick={handleCancelTask}>
                        <Square className="h-3.5 w-3.5" aria-hidden="true" />
                        {t("cancelTaskBtn")}
                      </Button>
                    </>
                  )}
                  <Button
                    type="button"
                    disabled={busyKind !== null || !sql.trim()}
                    onClick={() => void handleRunSql()}
                  >
                    <Play className="h-4 w-4" aria-hidden="true" />
                    {t("runSqlBtn")}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Section 3: Results Grid + 5-Way Exports */}
          <Card className="border-md-outline-variant bg-md-surface-container-low">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base">{t("resultTitle")}</CardTitle>
                {queryResult && (
                  <p role="status" className="font-mono text-xs text-md-on-surface-variant">
                    {(queryResult.hasResultSet ? t("resultStats") : t("resultNoRowsDml"))
                      .replace("{rows}", String(queryResult.rows.length))
                      .replace("{cols}", String(queryResult.columns.length))
                      .replace("{ms}", String(queryResult.durationMs))
                      .replace("{changes}", String(queryResult.changes))
                      .replace("{stmts}", String(queryResult.statementsExecuted))}
                  </p>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {!queryResult ? (
                <p className="rounded-xl border border-dashed border-md-outline-variant p-6 text-center text-sm text-md-on-surface-variant">
                  {t("resultEmptyHint")}
                </p>
              ) : (
                <>
                  {queryResult.truncated && (
                    <p className="rounded-xl bg-md-tertiary-container p-3 text-xs text-md-on-tertiary-container">
                      {t("truncatedBanner").replaceAll("{limit}", String(queryResult.rowLimit))}
                    </p>
                  )}

                  {queryResult.hasResultSet && queryResult.columns.length > 0 && (
                    <>
                      <div className="overflow-x-auto rounded-xl border border-md-outline-variant bg-md-surface">
                        <table className="w-full text-left text-xs [&_td]:align-top [&_th]:align-middle">
                          <thead className="bg-md-surface-container">
                            <tr>
                              <th className="w-12 p-2.5 font-mono text-md-on-surface-variant">#</th>
                              {queryResult.columns.map((col, cIdx) => (
                                <th
                                  key={`${col}-${cIdx}`}
                                  className="min-w-28 max-w-64 break-all p-2.5 font-mono text-md-on-surface"
                                >
                                  {col}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {visibleRows.map((row, rIdx) => {
                              const absoluteIndex = resultPage * RESULT_PAGE_SIZE + rIdx
                              return (
                                <tr
                                  key={absoluteIndex}
                                  className="border-t border-md-outline-variant hover:bg-md-surface-container-low"
                                >
                                  <td className="p-2">
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 min-w-8 px-1.5 font-mono text-xs"
                                      aria-label={t("inspectRowAria").replace(
                                        "{row}",
                                        String(absoluteIndex + 1),
                                      )}
                                      onClick={() => {
                                        setInspectedBinary(null)
                                        setInspectedRow({ index: absoluteIndex, values: row })
                                      }}
                                    >
                                      {absoluteIndex + 1}
                                    </Button>
                                  </td>
                                  {row.map((val, cIdx) => (
                                    <td key={cIdx} className="max-w-64 p-2.5">
                                      {renderCell(val, absoluteIndex, cIdx)}
                                    </td>
                                  ))}
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>

                      {totalResultPages > 1 && (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-md-on-surface-variant">
                          <span>
                            {t("pageIndicator")
                              .replace("{page}", String(resultPage + 1))
                              .replace("{total}", String(totalResultPages))
                              .replace("{rows}", String(queryResult.rows.length))}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              aria-label={t("prevPage")}
                              disabled={resultPage === 0}
                              onClick={() => setResultPage((p) => Math.max(0, p - 1))}
                            >
                              <ChevronLeft className="h-4 w-4" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              aria-label={t("nextPage")}
                              disabled={resultPage + 1 >= totalResultPages}
                              onClick={() =>
                                setResultPage((p) => Math.min(totalResultPages - 1, p + 1))
                              }
                            >
                              <ChevronRight className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                      )}

                      {inspectedRow && (
                        <div className="space-y-2 rounded-xl border border-md-outline-variant bg-md-surface-container p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-md-on-surface">
                              {t("rowInspectTitle").replace(
                                "{row}",
                                String(inspectedRow.index + 1),
                              )}
                            </span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setInspectedRow(null)}
                            >
                              {t("closeRowInspect")}
                            </Button>
                          </div>
                          <JsonTreeView
                            jsonText={JSON.stringify({
                              columns: queryResult.columns,
                              values: inspectedRow.values,
                            })}
                          />
                        </div>
                      )}

                      {inspectedBinary && (
                        <BinaryFileResult file={inspectedBinary} source={t("sendBlobSource")} />
                      )}

                      {/* 4-Way Query Result Export */}
                      <div className="space-y-3 rounded-2xl border border-md-outline-variant bg-md-surface-container p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold text-md-on-surface">
                            {t("exportResultTitle")}
                          </h3>
                          <SegmentedControl
                            aria-label={t("exportFormatLabel")}
                            value={exportFormat}
                            onValueChange={(v) => setExportFormat(v as ResultExportFormat)}
                          >
                            <SegmentedControlItem value="csv">CSV</SegmentedControlItem>
                            <SegmentedControlItem value="json">JSON</SegmentedControlItem>
                            <SegmentedControlItem value="markdown">Markdown</SegmentedControlItem>
                            <SegmentedControlItem value="xlsx">Excel (.xlsx)</SegmentedControlItem>
                          </SegmentedControl>
                        </div>

                        {exportFormat === "csv" && (
                          <div className="flex flex-wrap gap-4 text-xs">
                            <div className="flex items-center gap-2">
                              <Switch
                                id="csv-escape-formulas"
                                checked={csvEscapeFormulas}
                                onCheckedChange={setCsvEscapeFormulas}
                              />
                              <Label htmlFor="csv-escape-formulas">
                                {t("exportCsvFormulaLabel")}
                              </Label>
                            </div>
                            <div className="flex items-center gap-2">
                              <Switch
                                id="csv-include-bom"
                                checked={csvIncludeBom}
                                onCheckedChange={setCsvIncludeBom}
                              />
                              <Label htmlFor="csv-include-bom">{t("exportCsvBomLabel")}</Label>
                            </div>
                          </div>
                        )}

                        {exportFormat === "xlsx" ? (
                          <div className="space-y-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                type="button"
                                size="sm"
                                disabled={busyKind !== null}
                                onClick={() => void handleGenerateXlsx()}
                              >
                                <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                                {t("generateXlsxBtn")}
                              </Button>
                              {xlsxFile && (
                                <>
                                  <FileDownloadLinkButton
                                    file={xlsxFile}
                                    label={t("downloadXlsxBtn")}
                                    variant="secondary"
                                  />
                                  <SendToMenu
                                    value={xlsxFile}
                                    source={t("sendResultXlsxSource")}
                                    filename={xlsxFile.name}
                                  />
                                </>
                              )}
                            </div>
                            {xlsxFile && (
                              <p className="text-xs text-md-primary">
                                {t("xlsxReadyNotice").replace("{size}", formatBytes(xlsxFile.size))}
                              </p>
                            )}
                            {xlsxStale && !xlsxFile && (
                              <p className="text-xs text-md-on-surface-variant">
                                {t("xlsxStaleNotice")}
                              </p>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <pre className="max-h-44 overflow-auto rounded-xl border border-md-outline-variant bg-md-surface p-3 font-mono text-xs text-md-on-surface">
                              {exportedText.slice(0, 12_000)}
                              {exportedText.length > 12_000 ? "\n…" : ""}
                            </pre>
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={!exportedText}
                                onClick={() =>
                                  void copyTextToClipboard(exportedText, {
                                    reportFailure: false,
                                  }).then((ok) => {
                                    if (ok) {
                                      setCopiedNotice(true)
                                      setTimeout(() => setCopiedNotice(false), 1800)
                                    }
                                  })
                                }
                              >
                                {copiedNotice ? (
                                  <Check className="h-4 w-4" aria-hidden="true" />
                                ) : (
                                  <Copy className="h-4 w-4" aria-hidden="true" />
                                )}
                                {copiedNotice ? t("copiedResultNotice") : t("copyResultBtn")}
                              </Button>
                              <FileDownloadLinkButton
                                file={exportedTextFile}
                                label={t("downloadResultBtn")}
                                variant="secondary"
                              />
                              <SendToMenu
                                value={exportedText}
                                source={exportTextSendSource}
                                filename={exportedTextFile?.name}
                                disabled={!exportedText}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </>
              )}

              {/* 5th Export: Full In-Memory SQLite Binary Database (.sqlite) */}
              <div className="space-y-3 rounded-2xl border border-md-outline-variant bg-md-surface-container p-4">
                <div className="space-y-1">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-md-on-surface">
                    <Database className="h-4 w-4 text-md-primary" aria-hidden="true" />
                    {t("exportDbTitle")}
                  </h3>
                  <p className="text-xs text-md-on-surface-variant">{t("exportDbDesc")}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busyKind !== null}
                    onClick={() => void handleGenerateSqlite()}
                  >
                    <Database className="h-4 w-4" aria-hidden="true" />
                    {t("generateSqliteBtn")}
                  </Button>
                  {sqliteFile && (
                    <>
                      <FileDownloadLinkButton
                        file={sqliteFile}
                        label={t("downloadSqliteBtn")}
                        variant="secondary"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          openInTool(
                            "sqlite",
                            sqliteFile,
                            t("sendSqliteDbSource"),
                            sqliteFile.name,
                          )
                        }
                      >
                        <ExternalLink className="h-4 w-4" aria-hidden="true" />
                        {t("openInSqliteViewerBtn")}
                      </Button>
                      <SendToMenu
                        value={sqliteFile}
                        source={t("sendSqliteDbSource")}
                        filename={sqliteFile.name}
                      />
                    </>
                  )}
                </div>
                {sqliteFile && (
                  <p className="text-xs text-md-primary">
                    {t("sqliteReadyNotice").replace("{size}", formatBytes(sqliteFile.size))}
                  </p>
                )}
                {sqliteStale && !sqliteFile && (
                  <p className="text-xs text-md-on-surface-variant">{t("sqliteStaleNotice")}</p>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
