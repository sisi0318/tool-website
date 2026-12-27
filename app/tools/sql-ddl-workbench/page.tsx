"use client"

import "@xyflow/react/dist/style.css"

import type React from "react"
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
  type Edge as FlowEdge,
  type Node as FlowNode,
  type NodeProps,
  type NodeTypes,
} from "@xyflow/react"
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownUp,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Clipboard,
  Code2,
  Copy,
  Database,
  Download,
  FileCode2,
  GitBranch,
  ImageDown,
  Info,
  Loader2,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  ShieldCheck,
  Table2,
  Trash2,
  Upload,
  X,
} from "lucide-react"

import { ErrorLocation } from "@/components/tools/error-location"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import { createObjectUrl, revokeObjectUrl, triggerDownload } from "@/lib/object-url"
import {
  exportErDiagramToPngBlob,
  parseSqlDdlWithDialect,
} from "@/lib/sql-ddl-workbench-client"
import {
  auditSqlSchema,
  exportErDiagramToSvg,
  generateOrmCode,
  getOrmOutputFilename,
  layoutErDiagram,
  planErPngExportDimensions,
  resolveErSvgTheme,
  serializeSchemaToJson,
  SQL_DDL_LIMITS,
  SQL_DDL_SAMPLE_PRESETS,
  SqlDdlWorkbenchError,
  unwrapIncomingSqlInput,
  validateSqlDdlFile,
  type AuditFindingCode,
  type ErLayoutDirection,
  type LaidOutErDiagram,
  type OrmNamingStyle,
  type OrmTarget,
  type SchemaAuditFinding,
  type SqlDdlErrorCode,
  type SqlDdlSampleId,
  type SqlDialect,
  type SqlSchemaModel,
  type SqlTable,
} from "@/lib/sql-ddl-workbench-tools"
import { readTextFile, TextFileError } from "@/lib/text-file"
import { zhSqlDdlWorkbench } from "@/lib/translations/zh-namespaces/sqlDdlWorkbench"
import { cn } from "@/lib/utils"

type WorkbenchMode = "er-diagram" | "orm-export" | "schema-audit"

const SQL_EDITOR_ID = "sql-ddl-workbench-input"
const ACCEPTED_SQL_FILES = ".sql,.ddl,.txt,text/plain,application/sql,text/sql,text/x-sql"
const DOWNLOAD_REVOKE_DELAY_MS = 1000

function resolveFeatureMode(rawFeature: string | undefined): WorkbenchMode | null {
  if (!rawFeature) return null
  const normalized = rawFeature.trim().toLowerCase()
  if (normalized === "er-diagram" || normalized === "er" || normalized === "diagram") {
    return "er-diagram"
  }
  if (
    normalized === "orm-export" ||
    normalized === "orm" ||
    normalized === "prisma" ||
    normalized === "drizzle" ||
    normalized === "gorm" ||
    normalized === "zod"
  ) {
    return "orm-export"
  }
  if (normalized === "schema-audit" || normalized === "audit" || normalized === "health") {
    return "schema-audit"
  }
  return null
}

// ============================================================================
// Interactive React Flow ER Table Node & Canvas
// ============================================================================

interface ErTableNodeData extends Record<string, unknown> {
  table: SqlTable
  width: number
  direction: ErLayoutDirection
  isSelected: boolean
  isMatched: boolean
  columnsCountText: string
  badgePk: string
  badgeFk: string
  badgeUq: string
  badgeNn: string
  onSelectTable: (tableName: string) => void
}

type ErFlowNode = FlowNode<ErTableNodeData, "erTable">

const ErTableNode = memo(function ErTableNode({ data }: NodeProps<ErFlowNode>) {
  const {
    table,
    width,
    direction,
    isSelected,
    isMatched,
    columnsCountText,
    badgePk,
    badgeFk,
    badgeUq,
    badgeNn,
    onSelectTable,
  } = data

  const targetPos = direction === "LR" ? Position.Left : Position.Top
  const sourcePos = direction === "LR" ? Position.Right : Position.Bottom

  return (
    <div
      data-testid={`er-table-node-${table.name}`}
      data-table-selected={isSelected ? "true" : "false"}
      data-table-matched={isMatched ? "true" : "false"}
      style={{ width }}
      onClick={() => onSelectTable(table.name)}
      className={cn(
        "cursor-pointer select-none rounded-xl border bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-sm transition-shadow",
        isMatched
          ? "border-2 border-[var(--md-sys-color-primary)] ring-4 ring-[color-mix(in_srgb,var(--md-sys-color-primary)_26%,transparent)]"
          : isSelected
            ? "border-2 border-[var(--md-sys-color-primary)]"
            : "border-[var(--md-sys-color-outline-variant)] hover:border-[var(--md-sys-color-outline)]",
      )}
    >
      <Handle
        type="target"
        position={targetPos}
        isConnectable={false}
        className="!h-2.5 !w-2.5 !border-2 !border-[var(--md-sys-color-surface)] !bg-[var(--md-sys-color-outline)]"
      />

      <div className="flex items-center justify-between gap-2 rounded-t-[11px] border-b border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-high)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Table2
            className="h-3.5 w-3.5 shrink-0 text-[var(--md-sys-color-primary)]"
            aria-hidden="true"
          />
          <span
            className="truncate font-mono text-xs font-semibold text-[var(--md-sys-color-on-surface)]"
            title={table.comment ? `${table.name} - ${table.comment}` : table.name}
          >
            {table.name}
          </span>
        </div>
        <span className="shrink-0 rounded-md bg-[var(--md-sys-color-surface-container-lowest)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--md-sys-color-on-surface-variant)]">
          {columnsCountText}
        </span>
      </div>

      <div className="divide-y divide-[color-mix(in_srgb,var(--md-sys-color-outline-variant)_50%,transparent)] px-2 py-1">
        {table.columns.map((col) => (
          <div
            key={col.name}
            className="flex items-center justify-between gap-2 py-1 font-mono text-[11px]"
          >
            <div className="flex min-w-0 items-center gap-1">
              {col.isPrimaryKey && (
                <span className="rounded bg-[var(--md-sys-color-primary-container)] px-1 py-0.2 text-[9px] font-bold text-[var(--md-sys-color-on-primary-container)]">
                  {badgePk}
                </span>
              )}
              {col.isForeignKey && (
                <span className="rounded bg-[var(--md-sys-color-tertiary-container)] px-1 py-0.2 text-[9px] font-bold text-[var(--md-sys-color-on-tertiary-container)]">
                  {badgeFk}
                </span>
              )}
              {col.isUnique && !col.isPrimaryKey && (
                <span className="rounded bg-[var(--md-sys-color-secondary-container)] px-1 py-0.2 text-[9px] font-bold text-[var(--md-sys-color-on-secondary-container)]">
                  {badgeUq}
                </span>
              )}
              {!col.nullable && !col.isPrimaryKey && (
                <span className="rounded bg-[var(--md-sys-color-surface-container-high)] px-1 py-0.2 text-[9px] font-semibold text-[var(--md-sys-color-on-surface-variant)]">
                  {badgeNn}
                </span>
              )}
              <span
                className="truncate text-[var(--md-sys-color-on-surface)]"
                title={col.comment ? `${col.name} - ${col.comment}` : col.name}
              >
                {col.name}
              </span>
            </div>
            <span
              className="shrink-0 truncate text-right text-[10px] text-[var(--md-sys-color-on-surface-variant)]"
              title={col.rawType}
            >
              {col.rawType}
            </span>
          </div>
        ))}
      </div>

      <Handle
        type="source"
        position={sourcePos}
        isConnectable={false}
        className="!h-2.5 !w-2.5 !border-2 !border-[var(--md-sys-color-surface)] !bg-[var(--md-sys-color-primary)]"
      />
    </div>
  )
})

const ER_NODE_TYPES: NodeTypes = {
  erTable: ErTableNode,
}

interface ErDiagramCanvasProps {
  layout: LaidOutErDiagram
  selectedTableName: string | null
  matchedTableNames: ReadonlySet<string>
  focusRequest: { tableName: string; seq: number } | null
  fitViewSeq: number
  relayoutSeq: number
  columnsCountTemplate: string
  badgePk: string
  badgeFk: string
  badgeUq: string
  badgeNn: string
  onSelectTable: (tableName: string) => void
}

function ErDiagramFlowInner({
  layout,
  selectedTableName,
  matchedTableNames,
  focusRequest,
  fitViewSeq,
  relayoutSeq,
  columnsCountTemplate,
  badgePk,
  badgeFk,
  badgeUq,
  badgeNn,
  onSelectTable,
}: ErDiagramCanvasProps) {
  const { fitView, setCenter, getZoom } = useReactFlow()

  const buildFlowNodes = useCallback(
    (preservePositions?: Map<string, { x: number; y: number }>): ErFlowNode[] =>
      layout.nodes.map((item) => {
        const pos = preservePositions?.get(item.table.name) ?? { x: item.x, y: item.y }
        return {
          id: item.table.name,
          type: "erTable",
          position: pos,
          draggable: true,
          selectable: true,
          data: {
            table: item.table,
            width: item.width,
            direction: layout.direction,
            isSelected: selectedTableName === item.table.name,
            isMatched: matchedTableNames.has(item.table.name),
            columnsCountText: columnsCountTemplate.replace(
              "{count}",
              String(item.table.columns.length),
            ),
            badgePk,
            badgeFk,
            badgeUq,
            badgeNn,
            onSelectTable,
          },
        }
      }),
    [
      layout,
      selectedTableName,
      matchedTableNames,
      columnsCountTemplate,
      badgePk,
      badgeFk,
      badgeUq,
      badgeNn,
      onSelectTable,
    ],
  )

  const [nodes, setNodes, onNodesChange] = useNodesState<ErFlowNode>(buildFlowNodes())
  const prevLayoutRef = useRef<{ layout: LaidOutErDiagram; relayoutSeq: number }>({
    layout,
    relayoutSeq,
  })

  // Reset positions when schema/layout/relayoutSeq changes; preserve dragged positions on selection/search changes
  useEffect(() => {
    const layoutChanged =
      prevLayoutRef.current.layout !== layout ||
      prevLayoutRef.current.relayoutSeq !== relayoutSeq
    prevLayoutRef.current = { layout, relayoutSeq }

    if (layoutChanged) {
      setNodes(buildFlowNodes())
    } else {
      setNodes((current) => {
        const posMap = new Map<string, { x: number; y: number }>()
        for (const node of current) {
          posMap.set(node.id, node.position)
        }
        return buildFlowNodes(posMap)
      })
    }
  }, [layout, relayoutSeq, buildFlowNodes, setNodes])

  const flowEdges = useMemo<FlowEdge[]>(() => {
    return layout.edges.map((edge) => {
      const isHighlighted =
        selectedTableName === edge.fk.sourceTable ||
        selectedTableName === edge.fk.targetTable ||
        matchedTableNames.has(edge.fk.sourceTable)
      return {
        id: edge.fk.id,
        source: edge.fk.sourceTable,
        target: edge.fk.targetTable,
        label: edge.label,
        type: "smoothstep",
        animated: isHighlighted,
        style: {
          stroke: isHighlighted
            ? "var(--md-sys-color-primary)"
            : "var(--md-sys-color-outline)",
          strokeWidth: isHighlighted ? 2 : 1.4,
        },
        labelStyle: {
          fill: "var(--md-sys-color-on-surface)",
          fontSize: 10,
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
        },
        labelBgPadding: [6, 3] as [number, number],
        labelBgBorderRadius: 6,
        labelBgStyle: {
          fill: "var(--md-sys-color-surface-container-high)",
          stroke: "var(--md-sys-color-outline-variant)",
          strokeWidth: 1,
        },
      }
    })
  }, [layout.edges, selectedTableName, matchedTableNames])

  useEffect(() => {
    if (fitViewSeq <= 0) return
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.16, maxZoom: 1.1, duration: 220 })
    }, 30)
    return () => window.clearTimeout(timer)
  }, [fitViewSeq, fitView])

  useEffect(() => {
    if (!focusRequest) return
    const target = layout.nodesByTable.get(focusRequest.tableName)
    if (!target) return
    const zoom = Math.max(getZoom(), 0.85)
    void setCenter(target.x + target.width / 2, target.y + target.height / 2, {
      zoom,
      duration: 240,
    })
  }, [focusRequest, layout.nodesByTable, setCenter, getZoom])

  return (
    <ReactFlow
      nodes={nodes}
      edges={flowEdges}
      nodeTypes={ER_NODE_TYPES}
      onNodesChange={onNodesChange}
      fitView
      fitViewOptions={{ padding: 0.16, maxZoom: 1.1 }}
      minZoom={0.15}
      maxZoom={2}
      nodesDraggable
      nodesConnectable={false}
      elementsSelectable
      proOptions={{ hideAttribution: true }}
      className="bg-[var(--md-sys-color-surface)]"
    >
      <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} />
      <Controls
        showInteractive={false}
        className="!rounded-xl !border !border-[var(--md-sys-color-outline-variant)] !bg-[var(--md-sys-color-surface-container)] !shadow-sm [&>button]:!border-[var(--md-sys-color-outline-variant)] [&>button]:!bg-[var(--md-sys-color-surface-container)] [&>button]:!fill-[var(--md-sys-color-on-surface)] [&>button:hover]:!bg-[var(--md-sys-color-surface-container-high)]"
      />
      <MiniMap pannable zoomable className="hidden sm:block" />
    </ReactFlow>
  )
}

function ErDiagramCanvas(props: ErDiagramCanvasProps) {
  return (
    <ReactFlowProvider>
      <ErDiagramFlowInner {...props} />
    </ReactFlowProvider>
  )
}

// ============================================================================
// Main Page Component
// ============================================================================

interface ParseErrorState {
  code: SqlDdlErrorCode
  line?: number
  column?: number
  detail?: string
}

export default function SqlDdlWorkbenchPage() {
  const t = useTranslations("sqlDdlWorkbench", zhSqlDdlWorkbench)
  const tc = useTranslations("common")
  const { toast } = useToast()
  const runtimeParams = useToolRuntimeParams()

  const [activeMode, setActiveMode] = useState<WorkbenchMode>(() => {
    return resolveFeatureMode(runtimeParams?.feature) ?? "er-diagram"
  })
  const [dialect, setDialect] = useState<SqlDialect>("mysql")
  const [sqlText, setSqlText] = useState<string>(SQL_DDL_SAMPLE_PRESETS["ecommerce-mysql"].sql)
  const [editorVisible, setEditorVisible] = useState(true)
  const [isDraggingFile, setIsDraggingFile] = useState(false)

  const [schema, setSchema] = useState<SqlSchemaModel | null>(null)
  const [isParsing, setIsParsing] = useState(false)
  const [parseError, setParseError] = useState<ParseErrorState | null>(null)
  const [fileErrorCode, setFileErrorCode] = useState<SqlDdlErrorCode | null>(null)

  const [layoutDirection, setLayoutDirection] = useState<ErLayoutDirection>("LR")
  const [selectedTableName, setSelectedTableName] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState("")
  const deferredSearch = useDeferredValue(searchQuery)
  const [focusRequest, setFocusRequest] = useState<{ tableName: string; seq: number } | null>(null)
  const [fitViewSeq, setFitViewSeq] = useState(0)
  const [relayoutSeq, setRelayoutSeq] = useState(0)
  const [isExportingPng, setIsExportingPng] = useState(false)

  const [ormTarget, setOrmTarget] = useState<OrmTarget>("prisma")
  const [namingStyle, setNamingStyle] = useState<OrmNamingStyle>("camelCase")
  const [includeComments, setIncludeComments] = useState(true)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const canvasContainerRef = useRef<HTMLDivElement>(null)
  const parseSeqRef = useRef(0)
  const ioSeqRef = useRef(0)
  const exportSeqRef = useRef(0)
  const focusSeqRef = useRef(0)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const downloadTimersRef = useRef<Map<ReturnType<typeof setTimeout>, string>>(new Map())

  // Respond to ?feature= deep links in standalone page or multi-tab workspace
  useEffect(() => {
    const requested = resolveFeatureMode(runtimeParams?.feature)
    if (requested) {
      setActiveMode(requested)
    }
  }, [runtimeParams?.feature])

  // Cleanup all pending timers & Object URLs synchronously on unmount
  useEffect(() => {
    const downloadMap = downloadTimersRef.current
    return () => {
      parseSeqRef.current += 1
      ioSeqRef.current += 1
      exportSeqRef.current += 1
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      for (const [timer, url] of downloadMap.entries()) {
        clearTimeout(timer)
        revokeObjectUrl(url)
      }
      downloadMap.clear()
    }
  }, [])

  const triggerManagedDownload = useCallback((blob: Blob, filename: string) => {
    const url = createObjectUrl(blob)
    try {
      triggerDownload(url, filename)
    } finally {
      const timer = setTimeout(() => {
        downloadTimersRef.current.delete(timer)
        revokeObjectUrl(url)
      }, DOWNLOAD_REVOKE_DELAY_MS)
      downloadTimersRef.current.set(timer, url)
    }
  }, [])

  // Async dialect-lazy SQL DDL parsing with monotonic sequence guard
  useEffect(() => {
    const seq = ++parseSeqRef.current
    if (!sqlText.trim()) {
      setIsParsing(false)
      setSchema(null)
      setParseError({ code: "emptyInput" })
      return
    }

    setIsParsing(true)
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const parsed = await parseSqlDdlWithDialect(sqlText, dialect)
          if (parseSeqRef.current !== seq) return
          setSchema(parsed)
          setParseError(null)
          setSelectedTableName((prev) =>
            prev && parsed.tables.some((tbl) => tbl.name === prev)
              ? prev
              : parsed.tables[0]?.name ?? null,
          )
        } catch (error) {
          if (parseSeqRef.current !== seq) return
          if (error instanceof SqlDdlWorkbenchError) {
            setParseError({
              code: error.code,
              line: error.line,
              column: error.column,
              detail: error.detail,
            })
          } else {
            setParseError({
              code: "parseError",
              detail: error instanceof Error ? error.message : String(error),
            })
          }
          setSchema(null)
        } finally {
          if (parseSeqRef.current === seq) {
            setIsParsing(false)
          }
        }
      })()
    }, 120)

    return () => {
      window.clearTimeout(timer)
    }
  }, [sqlText, dialect])

  const loadValidatedSqlFile = useCallback(
    async (file: Blob, name?: string) => {
      const validation = validateSqlDdlFile({
        name: name ?? (file instanceof File ? file.name : undefined),
        type: file.type,
        size: file.size,
      })
      if (!validation.ok) {
        setFileErrorCode(validation.code ?? "invalidFileType")
        return
      }

      const seq = ++ioSeqRef.current
      try {
        const text = await readTextFile(file, SQL_DDL_LIMITS.maxInputBytes)
        if (ioSeqRef.current !== seq) return
        if (!text.trim()) {
          setFileErrorCode("emptyInput")
          return
        }
        setFileErrorCode(null)
        setSqlText(text)
        setFitViewSeq((prev) => prev + 1)
      } catch (error) {
        if (ioSeqRef.current !== seq) return
        if (error instanceof TextFileError) {
          setFileErrorCode(error.code === "tooLarge" ? "fileTooLarge" : "invalidFileType")
        } else {
          setFileErrorCode("fileReadFailed")
        }
      }
    },
    [],
  )

  useIncomingInput((transfer) => {
    const unwrapped = unwrapIncomingSqlInput(transfer.value)
    if (!unwrapped.ok) {
      setFileErrorCode(unwrapped.code)
      toast({ title: t("incomingRejectedTitle"), variant: "destructive" })
      return
    }
    if (unwrapped.kind === "text") {
      setFileErrorCode(null)
      setSqlText(unwrapped.text)
      setFitViewSeq((prev) => prev + 1)
      toast({ title: t("incomingLoadedTitle") })
      return
    }
    void loadValidatedSqlFile(unwrapped.file, unwrapped.name)
  })

  const erLayout = useMemo<LaidOutErDiagram | null>(() => {
    if (!schema) return null
    return layoutErDiagram(schema, layoutDirection)
  }, [schema, layoutDirection])

  const matchedTableNames = useMemo<Set<string>>(() => {
    const q = deferredSearch.trim().toLowerCase()
    const matches = new Set<string>()
    if (!schema || !q) return matches
    for (const table of schema.tables) {
      if (
        table.name.toLowerCase().includes(q) ||
        table.columns.some((col) => col.name.toLowerCase().includes(q))
      ) {
        matches.add(table.name)
      }
    }
    return matches
  }, [schema, deferredSearch])

  const ormCode = useMemo(() => {
    if (!schema) return ""
    return generateOrmCode(schema, {
      target: ormTarget,
      namingStyle,
      includeComments,
    })
  }, [schema, ormTarget, namingStyle, includeComments])

  const ormFilename = useMemo(
    () => getOrmOutputFilename(ormTarget, dialect),
    [ormTarget, dialect],
  )

  const auditReport = useMemo(() => {
    if (!schema) return null
    return auditSqlSchema(schema)
  }, [schema])

  const schemaJson = useMemo(() => {
    if (!schema || !auditReport) return ""
    return serializeSchemaToJson(schema, auditReport)
  }, [schema, auditReport])

  const selectedTable = useMemo(() => {
    if (!schema || !selectedTableName) return null
    return schema.tables.find((item) => item.name === selectedTableName) ?? null
  }, [schema, selectedTableName])

  const selectedTableForeignKeys = useMemo(() => {
    if (!schema || !selectedTable) return []
    return schema.foreignKeys.filter(
      (fk) => fk.sourceTable === selectedTable.name || fk.targetTable === selectedTable.name,
    )
  }, [schema, selectedTable])

  const handleCopyText = useCallback(
    async (text: string, key: string) => {
      if (!text) return
      const ok = await copyTextToClipboard(text)
      if (!ok) {
        toast({ title: tc("copyFailed"), variant: "destructive" })
        return
      }
      setCopiedKey(key)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1800)
    },
    [toast, tc],
  )

  const handlePasteSql = useCallback(async () => {
    const seq = ++ioSeqRef.current
    try {
      const text = await navigator.clipboard.readText()
      if (ioSeqRef.current !== seq) return
      if (text) {
        setFileErrorCode(null)
        setSqlText(text)
        setFitViewSeq((prev) => prev + 1)
      }
    } catch {
      if (ioSeqRef.current !== seq) return
      toast({ title: tc("pasteFailed"), variant: "destructive" })
    }
  }, [toast, tc])

  const handleApplySample = useCallback((sampleId: SqlDdlSampleId) => {
    const preset = SQL_DDL_SAMPLE_PRESETS[sampleId]
    exportSeqRef.current += 1
    setIsExportingPng(false)
    setFileErrorCode(null)
    setDialect(preset.dialect)
    setSqlText(preset.sql)
    setSearchQuery("")
    setFitViewSeq((prev) => prev + 1)
  }, [])

  const handleFileInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0]
      event.target.value = ""
      if (!file) return
      void loadValidatedSqlFile(file, file.name)
    },
    [loadValidatedSqlFile],
  )

  const handleDropFile = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault()
      setIsDraggingFile(false)
      const file = event.dataTransfer.files?.[0]
      if (!file) return
      void loadValidatedSqlFile(file, file.name)
    },
    [loadValidatedSqlFile],
  )

  const handleExportSvg = useCallback(() => {
    if (!erLayout) return
    const theme = resolveErSvgTheme(canvasContainerRef.current)
    const svg = exportErDiagramToSvg(erLayout, theme, {
      highlightedTables: matchedTableNames,
    })
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" })
    triggerManagedDownload(blob, `er-diagram-${dialect}.svg`)
    toast({ title: t("exportSvgSuccess") })
  }, [erLayout, matchedTableNames, dialect, triggerManagedDownload, toast, t])

  const handleExportPng = useCallback(async () => {
    if (!erLayout) return
    const seq = ++exportSeqRef.current
    setIsExportingPng(true)
    try {
      const theme = resolveErSvgTheme(canvasContainerRef.current)
      const svg = exportErDiagramToSvg(erLayout, theme, {
        highlightedTables: matchedTableNames,
      })
      const plan = planErPngExportDimensions(erLayout.bounds.width, erLayout.bounds.height, 2)
      const pngBlob = await exportErDiagramToPngBlob(svg, plan.width, plan.height)
      if (exportSeqRef.current !== seq) return
      triggerManagedDownload(pngBlob, `er-diagram-${dialect}.png`)
      toast({
        title: plan.downscaled
          ? t("exportPngDownscaled")
              .replace("{width}", String(plan.width))
              .replace("{height}", String(plan.height))
              .replace("{scale}", String(plan.effectiveScale))
          : t("exportPngSuccess")
              .replace("{width}", String(plan.width))
              .replace("{height}", String(plan.height)),
      })
    } catch {
      if (exportSeqRef.current !== seq) return
      toast({ title: t("exportPngFailed"), variant: "destructive" })
    } finally {
      if (exportSeqRef.current === seq) {
        setIsExportingPng(false)
      }
    }
  }, [erLayout, matchedTableNames, dialect, triggerManagedDownload, toast, t])

  const handleDownloadOrm = useCallback(() => {
    if (!ormCode) return
    const blob = new Blob([ormCode], { type: "text/plain;charset=utf-8" })
    triggerManagedDownload(blob, ormFilename)
    toast({ title: t("downloadSuccess").replace("{filename}", ormFilename) })
  }, [ormCode, ormFilename, triggerManagedDownload, toast, t])

  const handleDownloadJson = useCallback(() => {
    if (!schemaJson) return
    const filename = `sql-schema-${dialect}.json`
    const blob = new Blob([schemaJson], { type: "application/json;charset=utf-8" })
    triggerManagedDownload(blob, filename)
    toast({ title: t("downloadSuccess").replace("{filename}", filename) })
  }, [schemaJson, dialect, triggerManagedDownload, toast, t])

  const handleSearchEnter = useCallback(() => {
    const firstMatch = [...matchedTableNames][0]
    if (!firstMatch) return
    focusSeqRef.current += 1
    setSelectedTableName(firstMatch)
    setFocusRequest({ tableName: firstMatch, seq: focusSeqRef.current })
  }, [matchedTableNames])

  const formatAuditFindingCopy = useCallback(
    (finding: SchemaAuditFinding) => {
      const codeKey = `auditCode_${finding.code}` as `auditCode_${AuditFindingCode}`
      const descKey = `auditDesc_${finding.code}` as `auditDesc_${AuditFindingCode}`
      const title = t(codeKey)
      const description = t(descKey)
        .replace("{table}", finding.table)
        .replace("{columns}", finding.columns?.join(", ") ?? "")
        .replace("{detail}", finding.detail ?? "")
      return { title, description }
    },
    [t],
  )

  return (
    <div
      className="container mx-auto flex max-w-[1600px] flex-col gap-4 px-4 py-6"
      onDragOver={(event) => {
        event.preventDefault()
        if (!isDraggingFile) setIsDraggingFile(true)
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
        setIsDraggingFile(false)
      }}
      onDrop={handleDropFile}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
            <Database className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-[var(--md-sys-color-on-surface)] sm:text-2xl">
              {t("title")}
            </h1>
            <p className="text-sm text-[var(--md-sys-color-on-surface-variant)]">
              {t("description")}
            </p>
          </div>
        </div>

        {schema && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="font-mono text-xs">
              {t("statsTables").replace("{count}", String(schema.stats.tableCount))}
            </Badge>
            <Badge variant="outline" className="font-mono text-xs">
              {t("statsColumns").replace("{count}", String(schema.stats.columnCount))}
            </Badge>
            <Badge variant="outline" className="font-mono text-xs">
              {t("statsForeignKeys").replace("{count}", String(schema.stats.foreignKeyCount))}
            </Badge>
            <Badge variant="outline" className="font-mono text-xs">
              {t("statsIndexes").replace("{count}", String(schema.stats.indexCount))}
            </Badge>
          </div>
        )}
      </div>

      {/* Top Controls Bar: Dialect, Built-in Samples, File I/O */}
      <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                {t("dialectLabel")}
              </span>
              <SegmentedControl
                value={dialect}
                onValueChange={(value) => setDialect(value as SqlDialect)}
                aria-label={t("dialectLabel")}
              >
                <SegmentedControlItem value="mysql">{t("dialectMysql")}</SegmentedControlItem>
                <SegmentedControlItem value="postgresql">
                  {t("dialectPostgresql")}
                </SegmentedControlItem>
                <SegmentedControlItem value="sqlite">{t("dialectSqlite")}</SegmentedControlItem>
              </SegmentedControl>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                {t("samplesLabel")}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleApplySample("ecommerce-mysql")}
              >
                {t("sampleEcommerceMysql")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleApplySample("saas-rbac-pg")}
              >
                {t("sampleSaasRbacPg")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleApplySample("blog-sqlite")}
              >
                {t("sampleBlogSqlite")}
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPTED_SQL_FILES}
              onChange={handleFileInputChange}
              className="hidden"
              aria-label={t("uploadBtn")}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="mr-1.5 h-4 w-4" aria-hidden="true" />
              {t("uploadBtn")}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void handlePasteSql()}>
              <Clipboard className="mr-1.5 h-4 w-4" aria-hidden="true" />
              {t("pasteBtn")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setFileErrorCode(null)
                setSqlText("")
              }}
            >
              <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
              {t("clearBtn")}
            </Button>
            <SendToMenu
              value={sqlText}
              source={t("sendDdlSource")}
              filename={`schema-${dialect}.sql`}
              disabled={!sqlText.trim()}
            />
          </div>
        </CardContent>
      </Card>

      {isDraggingFile && (
        <div className="rounded-xl border-2 border-dashed border-[var(--md-sys-color-primary)] bg-[color-mix(in_srgb,var(--md-sys-color-primary)_10%,transparent)] px-4 py-3 text-center text-sm font-medium text-[var(--md-sys-color-primary)]">
          {t("dropHint")}
        </div>
      )}

      {fileErrorCode && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>{t(`errorTitle_${fileErrorCode}`)}</AlertTitle>
          <AlertDescription>{t(`errorDesc_${fileErrorCode}`)}</AlertDescription>
        </Alert>
      )}

      {parseError && parseError.code !== "emptyInput" && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>{t(`errorTitle_${parseError.code}`)}</AlertTitle>
          <AlertDescription className="space-y-1.5">
            <p>{t(`errorDesc_${parseError.code}`)}</p>
            {parseError.detail && (
              <p className="break-words font-mono text-xs">{parseError.detail}</p>
            )}
            {parseError.line !== undefined && editorVisible && (
              <ErrorLocation
                location={{ line: parseError.line, column: parseError.column }}
                targetId={SQL_EDITOR_ID}
              />
            )}
          </AlertDescription>
        </Alert>
      )}

      {schema && schema.warnings.length > 0 && (
        <Alert className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)]">
          <Info className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>
            {t("parseNoticesTitle").replace("{count}", String(schema.warnings.length))}
          </AlertTitle>
          <AlertDescription className="font-mono text-xs">
            {schema.warnings.slice(0, 3).join(" | ")}
          </AlertDescription>
        </Alert>
      )}

      {/* Split Layout: SQL DDL Source Editor + 3-Mode Workbench */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {editorVisible && (
          <Card className="flex flex-col border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] lg:col-span-4">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3">
              <div className="flex items-center gap-2">
                <FileCode2
                  className="h-4 w-4 text-[var(--md-sys-color-primary)]"
                  aria-hidden="true"
                />
                <CardTitle className="text-sm font-semibold">{t("editorTitle")}</CardTitle>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setEditorVisible(false)}
                aria-label={t("toggleEditorHide")}
              >
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              </Button>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col gap-3 p-4">
              <Label htmlFor={SQL_EDITOR_ID} className="sr-only">
                {t("editorLabel")}
              </Label>
              <Textarea
                id={SQL_EDITOR_ID}
                data-primary-input
                value={sqlText}
                onChange={(event) => {
                  setFileErrorCode(null)
                  setSqlText(event.target.value)
                }}
                placeholder={t("editorPlaceholder")}
                spellCheck={false}
                className="min-h-[420px] flex-1 resize-y font-mono text-xs leading-5 lg:min-h-[600px]"
              />
              {isParsing && (
                <div className="flex items-center gap-2 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>{t("parsingStatus")}</span>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        <div
          className={cn(
            "flex flex-col gap-4",
            editorVisible ? "lg:col-span-8" : "lg:col-span-12",
          )}
        >
          <Tabs
            value={activeMode}
            onValueChange={(value) => setActiveMode(value as WorkbenchMode)}
            className="flex flex-col gap-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {!editorVisible && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setEditorVisible(true)}
                  >
                    <PanelLeftOpen className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    {t("toggleEditorShow")}
                  </Button>
                )}
                <TabsList className="grid grid-cols-3">
                  <TabsTrigger value="er-diagram" className="gap-1.5">
                    <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t("tabErDiagram")}</span>
                  </TabsTrigger>
                  <TabsTrigger value="orm-export" className="gap-1.5">
                    <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t("tabOrmExport")}</span>
                  </TabsTrigger>
                  <TabsTrigger value="schema-audit" className="gap-1.5">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t("tabSchemaAudit")}</span>
                  </TabsTrigger>
                </TabsList>
              </div>
            </div>

            {/* Mode 1: Interactive ER Diagram */}
            <TabsContent value="er-diagram" className="mt-0 flex flex-col gap-4">
              <Card className="overflow-hidden border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex items-center">
                      <Search
                        className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--md-sys-color-on-surface-variant)]"
                        aria-hidden="true"
                      />
                      <Input
                        type="search"
                        value={searchQuery}
                        onChange={(event) => setSearchQuery(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault()
                            handleSearchEnter()
                          }
                        }}
                        placeholder={t("searchTablePlaceholder")}
                        aria-label={t("searchTableAria")}
                        className="h-8 w-44 pl-8 pr-7 text-xs sm:w-56"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery("")}
                          aria-label={t("clearBtn")}
                          className="absolute right-2 text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                    {deferredSearch.trim() && (
                      <Badge variant="secondary" className="font-mono text-xs">
                        {t("searchMatchesCount").replace(
                          "{count}",
                          String(matchedTableNames.size),
                        )}
                      </Badge>
                    )}

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setLayoutDirection((prev) => (prev === "LR" ? "TB" : "LR"))
                      }
                      aria-label={t("layoutDirectionLabel")}
                    >
                      {layoutDirection === "LR" ? (
                        <ArrowLeftRight className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ArrowDownUp className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {layoutDirection === "LR" ? t("layoutLr") : t("layoutTb")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!erLayout}
                      onClick={() => {
                        setRelayoutSeq((prev) => prev + 1)
                        setFitViewSeq((prev) => prev + 1)
                      }}
                    >
                      <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {t("relayoutBtn")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!erLayout}
                      onClick={() => setFitViewSeq((prev) => prev + 1)}
                    >
                      <Maximize2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {t("fitViewBtn")}
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!erLayout}
                      onClick={handleExportSvg}
                    >
                      <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {t("exportSvgBtn")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!erLayout || isExportingPng}
                      onClick={() => void handleExportPng()}
                    >
                      {isExportingPng ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <ImageDown className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {isExportingPng ? t("exportingPngBtn") : t("exportPngBtn")}
                    </Button>
                  </div>
                </div>

                <div
                  ref={canvasContainerRef}
                  className="relative h-[480px] w-full bg-[var(--md-sys-color-surface)] lg:h-[540px]"
                >
                  {erLayout ? (
                    <ErDiagramCanvas
                      layout={erLayout}
                      selectedTableName={selectedTableName}
                      matchedTableNames={matchedTableNames}
                      focusRequest={focusRequest}
                      fitViewSeq={fitViewSeq}
                      relayoutSeq={relayoutSeq}
                      columnsCountTemplate={t("tableColumnsCount")}
                      badgePk={t("badgePk")}
                      badgeFk={t("badgeFk")}
                      badgeUq={t("badgeUq")}
                      badgeNn={t("badgeNn")}
                      onSelectTable={setSelectedTableName}
                    />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
                      <Database
                        className="h-8 w-8 text-[var(--md-sys-color-on-surface-variant)]"
                        aria-hidden="true"
                      />
                      <p className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                        {t("erEmptyTitle")}
                      </p>
                      <p className="max-w-md text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("erEmptyDesc")}
                      </p>
                    </div>
                  )}
                </div>
              </Card>

              {/* Selected Table Detail Strip */}
              {schema && (
                <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                  <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-2.5">
                    <CardTitle className="text-sm font-semibold">
                      {t("tableDetailsTitle")}
                    </CardTitle>
                    {selectedTable && (
                      <Badge variant="secondary" className="font-mono text-xs">
                        {selectedTable.name}
                      </Badge>
                    )}
                  </CardHeader>
                  <CardContent className="p-4">
                    {!selectedTable ? (
                      <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("tableDetailsHint")}
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                        <div className="space-y-1">
                          <div className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                            {t("tableDetailComment")}
                          </div>
                          <p className="text-xs text-[var(--md-sys-color-on-surface)]">
                            {selectedTable.comment ?? t("tableDetailNoComment")}
                          </p>
                        </div>

                        <div className="space-y-1.5">
                          <div className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                            {t("tableDetailIndexes")}
                          </div>
                          {selectedTable.indexes.length === 0 ? (
                            <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                              {t("tableDetailNoIndexes")}
                            </p>
                          ) : (
                            <div className="flex flex-col gap-1">
                              {selectedTable.indexes.map((idx) => (
                                <div
                                  key={`${idx.name}-${idx.columns.join(",")}`}
                                  className="flex items-center gap-1.5 font-mono text-xs"
                                >
                                  <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                                    {idx.unique ? t("badgeUniqueIndex") : t("badgeNormalIndex")}
                                  </Badge>
                                  <span className="truncate text-[var(--md-sys-color-on-surface)]">
                                    {idx.name} ({idx.columns.join(", ")})
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <div className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                            {t("tableDetailRelations")}
                          </div>
                          {selectedTableForeignKeys.length === 0 ? (
                            <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                              {t("tableDetailNoRelations")}
                            </p>
                          ) : (
                            <div className="flex flex-col gap-1">
                              {selectedTableForeignKeys.map((fk) => (
                                <div key={fk.id} className="font-mono text-xs text-[var(--md-sys-color-on-surface)]">
                                  {fk.sourceTable}.{fk.sourceColumns.join(",")} → {fk.targetTable}.
                                  {fk.targetColumns.join(",")} ({fk.cardinality})
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}
            </TabsContent>

            {/* Mode 2: Multi-Target ORM & Strong Type Generator */}
            <TabsContent value="orm-export" className="mt-0 flex flex-col gap-4">
              <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                        {t("ormTargetLabel")}
                      </span>
                      <SegmentedControl
                        value={ormTarget}
                        onValueChange={(value) => setOrmTarget(value as OrmTarget)}
                        aria-label={t("ormTargetLabel")}
                      >
                        <SegmentedControlItem value="prisma">
                          {t("ormPrisma")}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="drizzle">
                          {t("ormDrizzle")}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="gorm">{t("ormGorm")}</SegmentedControlItem>
                        <SegmentedControlItem value="typescript-zod">
                          {t("ormTsZod")}
                        </SegmentedControlItem>
                      </SegmentedControl>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                        {t("namingStyleLabel")}
                      </span>
                      <SegmentedControl
                        value={namingStyle}
                        onValueChange={(value) => setNamingStyle(value as OrmNamingStyle)}
                        aria-label={t("namingStyleLabel")}
                      >
                        <SegmentedControlItem value="camelCase">
                          {t("namingCamelCase")}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="snake_case">
                          {t("namingSnakeCase")}
                        </SegmentedControlItem>
                      </SegmentedControl>
                    </div>

                    <div className="flex items-center gap-2">
                      <Switch
                        id="sql-ddl-include-comments"
                        checked={includeComments}
                        onCheckedChange={setIncludeComments}
                      />
                      <Label
                        htmlFor="sql-ddl-include-comments"
                        className="cursor-pointer text-xs text-[var(--md-sys-color-on-surface)]"
                      >
                        {t("includeCommentsLabel")}
                      </Label>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Code2
                      className="h-4 w-4 text-[var(--md-sys-color-primary)]"
                      aria-hidden="true"
                    />
                    <CardTitle className="text-sm font-semibold">{t("ormPreviewTitle")}</CardTitle>
                    <Badge variant="outline" className="font-mono text-xs">
                      {ormFilename}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!ormCode}
                      onClick={() => void handleCopyText(ormCode, "orm")}
                    >
                      {copiedKey === "orm" ? (
                        <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {copiedKey === "orm" ? t("copiedCodeBtn") : t("copyCodeBtn")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!ormCode}
                      onClick={handleDownloadOrm}
                    >
                      <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {t("downloadCodeBtn")}
                    </Button>
                    <SendToMenu
                      value={ormCode}
                      source={t("sendOrmCodeSource")}
                      filename={ormFilename}
                      disabled={!ormCode}
                    />
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  {ormCode ? (
                    <pre
                      data-testid="orm-code-output"
                      className="max-h-[560px] overflow-auto bg-[var(--md-sys-color-surface-container-lowest)] p-4 font-mono text-xs leading-5 text-[var(--md-sys-color-on-surface)]"
                    >
                      <code>{ormCode}</code>
                    </pre>
                  ) : (
                    <div className="p-8 text-center text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("erEmptyDesc")}
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            {/* Mode 3: Schema Health Audit */}
            <TabsContent value="schema-audit" className="mt-0 flex flex-col gap-4">
              {auditReport && schema ? (
                <>
                  {/* Health Summary Cards */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
                      <CardContent className="p-4">
                        <div className="text-xs font-medium opacity-85">
                          {t("auditScoreLabel")}
                        </div>
                        <div
                          data-testid="audit-health-score"
                          className="mt-1 font-mono text-2xl font-bold"
                        >
                          {auditReport.score} / 100
                        </div>
                      </CardContent>
                    </Card>

                    <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)]">
                      <CardContent className="p-4">
                        <div className="text-xs font-medium opacity-85">
                          {t("auditErrorsLabel")}
                        </div>
                        <div className="mt-1 font-mono text-2xl font-bold">
                          {auditReport.summary.errorCount}
                        </div>
                      </CardContent>
                    </Card>

                    <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)]">
                      <CardContent className="p-4">
                        <div className="text-xs font-medium opacity-85">
                          {t("auditWarningsLabel")}
                        </div>
                        <div className="mt-1 font-mono text-2xl font-bold">
                          {auditReport.summary.warningCount}
                        </div>
                      </CardContent>
                    </Card>

                    <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]">
                      <CardContent className="p-4">
                        <div className="text-xs font-medium opacity-85">
                          {t("auditInfosLabel")}
                        </div>
                        <div className="mt-1 font-mono text-2xl font-bold">
                          {auditReport.summary.infoCount}
                        </div>
                      </CardContent>
                    </Card>
                  </div>

                  {/* Findings List */}
                  <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                    <CardHeader className="border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3">
                      <CardTitle className="text-sm font-semibold">
                        {t("auditFindingsTitle")}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="p-4">
                      {auditReport.findings.length === 0 ? (
                        <div className="flex items-center gap-3 rounded-xl bg-[var(--md-sys-color-primary-container)] p-4 text-[var(--md-sys-color-on-primary-container)]">
                          <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                          <div>
                            <div className="text-sm font-semibold">{t("auditHealthyTitle")}</div>
                            <div className="text-xs opacity-90">{t("auditHealthyDesc")}</div>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-2.5" data-testid="audit-findings-list">
                          {auditReport.findings.map((finding) => {
                            const copy = formatAuditFindingCopy(finding)
                            const severityClass =
                              finding.severity === "error"
                                ? "bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)]"
                                : finding.severity === "warning"
                                  ? "bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)]"
                                  : "bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]"
                            const severityLabel =
                              finding.severity === "error"
                                ? t("severityError")
                                : finding.severity === "warning"
                                  ? t("severityWarning")
                                  : t("severityInfo")
                            return (
                              <div
                                key={finding.id}
                                className="flex items-start gap-3 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] p-3"
                              >
                                <span
                                  className={cn(
                                    "mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold",
                                    severityClass,
                                  )}
                                >
                                  {finding.severity === "error" ? (
                                    <AlertCircle className="h-3 w-3" aria-hidden="true" />
                                  ) : finding.severity === "warning" ? (
                                    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                  ) : (
                                    <Info className="h-3 w-3" aria-hidden="true" />
                                  )}
                                  {severityLabel}
                                </span>
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                                      {copy.title}
                                    </span>
                                    <Badge variant="outline" className="font-mono text-[10px]">
                                      {finding.table}
                                    </Badge>
                                  </div>
                                  <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                                    {copy.description}
                                  </p>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  {/* Tables Overview Table */}
                  <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                    <CardHeader className="border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3">
                      <CardTitle className="text-sm font-semibold">
                        {t("auditTablesOverviewTitle")}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="overflow-x-auto p-0">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] text-[var(--md-sys-color-on-surface-variant)]">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">{t("tableColName")}</th>
                            <th className="px-4 py-2.5 font-medium">{t("tableColColsCount")}</th>
                            <th className="px-4 py-2.5 font-medium">{t("tableColPkCount")}</th>
                            <th className="px-4 py-2.5 font-medium">{t("tableColFkCount")}</th>
                            <th className="px-4 py-2.5 font-medium">{t("tableColIdxCount")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--md-sys-color-outline-variant)] font-mono">
                          {schema.tables.map((tbl) => {
                            const fkCount = schema.foreignKeys.filter(
                              (fk) => fk.sourceTable === tbl.name,
                            ).length
                            return (
                              <tr
                                key={tbl.name}
                                className="bg-[var(--md-sys-color-surface-container-lowest)]"
                              >
                                <td className="px-4 py-2 font-semibold text-[var(--md-sys-color-on-surface)]">
                                  {tbl.name}
                                </td>
                                <td className="px-4 py-2 text-[var(--md-sys-color-on-surface-variant)]">
                                  {tbl.columns.length}
                                </td>
                                <td className="px-4 py-2 text-[var(--md-sys-color-on-surface-variant)]">
                                  {tbl.primaryKeyColumns.length > 0
                                    ? tbl.primaryKeyColumns.join(", ")
                                    : "-"}
                                </td>
                                <td className="px-4 py-2 text-[var(--md-sys-color-on-surface-variant)]">
                                  {fkCount}
                                </td>
                                <td className="px-4 py-2 text-[var(--md-sys-color-on-surface-variant)]">
                                  {tbl.indexes.length}
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </CardContent>
                  </Card>

                  {/* Structured Schema JSON Export */}
                  <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3">
                      <CardTitle className="text-sm font-semibold">
                        {t("auditSchemaJsonTitle")}
                      </CardTitle>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void handleCopyText(schemaJson, "json")}
                        >
                          {copiedKey === "json" ? (
                            <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          {copiedKey === "json" ? t("copiedCodeBtn") : t("copyJsonBtn")}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleDownloadJson}
                        >
                          <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                          {t("downloadJsonBtn")}
                        </Button>
                        <SendToMenu
                          value={schemaJson}
                          source={t("sendSchemaJsonSource")}
                          filename={`sql-schema-${dialect}.json`}
                          disabled={!schemaJson}
                        />
                      </div>
                    </CardHeader>
                    <CardContent className="p-0">
                      <pre className="max-h-[320px] overflow-auto bg-[var(--md-sys-color-surface-container-lowest)] p-4 font-mono text-xs leading-5 text-[var(--md-sys-color-on-surface)]">
                        <code>{schemaJson}</code>
                      </pre>
                    </CardContent>
                  </Card>
                </>
              ) : (
                <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                  <CardContent className="p-8 text-center text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("erEmptyDesc")}
                  </CardContent>
                </Card>
              )}
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </div>
  )
}
