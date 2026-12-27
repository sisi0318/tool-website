"use client"

import "@xyflow/react/dist/style.css"

import type React from "react"
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownUp,
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clipboard,
  Copy,
  Download,
  FileCode2,
  GitFork,
  ImageDown,
  Loader2,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Trash2,
  UnfoldHorizontal,
  Upload,
  X,
} from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import { Textarea } from "@/components/ui/textarea"
import { ErrorLocation } from "@/components/tools/error-location"
import { JsonGraphCanvas, type GraphSelection } from "@/components/tools/json-graph-canvas"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  buildJsonGraphModel,
  computeDepthCollapsedIds,
  computeInitialCollapsedIds,
  ensureNodesExpandedWithinBudget,
  exportGraphToSvg,
  formatParsedValueForExport,
  getAncestorIds,
  GRAPH_SAMPLE_PRESETS,
  JSON_GRAPH_LIMITS,
  layoutVisibleJsonGraph,
  parseGraphInput,
  planPngExportDimensions,
  resolveGraphSvgTheme,
  searchJsonGraph,
  type GraphLayoutDirection,
  type GraphPropertyRow,
  type GraphSampleId,
  type JsonGraphFormat,
  type LaidOutGraph,
} from "@/lib/json-graph-tools"
import { createObjectUrl, downloadBlob, revokeObjectUrl } from "@/lib/object-url"
import { readTextFile, TextFileError } from "@/lib/text-file"
import { transferText } from "@/lib/tool-transfer"
import { zhJsonGraph } from "@/lib/translations/zh-namespaces/jsonGraph"
import { cn } from "@/lib/utils"

const INPUT_EDITOR_ID = "json-graph-input"
const ACCEPTED_EXTENSIONS = ".json,.yaml,.yml,.xml,application/json,text/yaml,application/x-yaml,application/xml,text/xml"

async function rasterizeSvgToPngBlob(
  svgString: string,
  targetWidth: number,
  targetHeight: number,
): Promise<Blob> {
  const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" })
  const url = createObjectUrl(svgBlob)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image()
      image.decoding = "async"
      image.onload = () => resolve(image)
      image.onerror = () => reject(new Error("Failed to decode SVG for PNG export"))
      image.src = url
    })

    const canvas = document.createElement("canvas")
    canvas.width = targetWidth
    canvas.height = targetHeight
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("Canvas 2D context is unavailable")
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight)

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob)
          else reject(new Error("Failed to encode PNG blob"))
        },
        "image/png",
      )
    })
  } finally {
    revokeObjectUrl(url)
  }
}

export default function JsonGraphPage() {
  const t = useTranslations("jsonGraph", zhJsonGraph)
  const tc = useTranslations("common")
  const { toast } = useToast()

  const [sourceText, setSourceText] = useState<string>(GRAPH_SAMPLE_PRESETS["api-json"].content)
  const [formatMode, setFormatMode] = useState<JsonGraphFormat>("auto")
  const [filenameHint, setFilenameHint] = useState<string | null>(GRAPH_SAMPLE_PRESETS["api-json"].filename)
  const [direction, setDirection] = useState<GraphLayoutDirection>("LR")
  const [editorVisible, setEditorVisible] = useState(true)
  const [isDraggingFile, setIsDraggingFile] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)

  const [searchQuery, setSearchQuery] = useState("")
  const deferredSearchQuery = useDeferredValue(searchQuery)
  const [activeMatchIndex, setActiveMatchIndex] = useState(0)
  const [focusRequest, setFocusRequest] = useState<{ nodeId: string; seq: number } | null>(null)
  const [fitViewSeq, setFitViewSeq] = useState(0)

  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set())
  const [autoCollapsedOnLoad, setAutoCollapsedOnLoad] = useState(false)
  const [selection, setSelection] = useState<GraphSelection | null>(null)
  const [copiedField, setCopiedField] = useState<string | null>(null)
  const [isExportingPng, setIsExportingPng] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const canvasContainerRef = useRef<HTMLDivElement>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const focusSeqRef = useRef(0)

  // Monotonic task sequence guards prevent stale async file reads / PNG exports from
  // overwriting newer state after user edits, preset switches, or incoming transfers.
  const ioTaskSeqRef = useRef(0)
  const exportTaskSeqRef = useRef(0)

  const invalidateAsyncTasks = useCallback(() => {
    ioTaskSeqRef.current += 1
    exportTaskSeqRef.current += 1
    setIsExportingPng(false)
  }, [])

  const applyNewSource = useCallback(
    (nextText: string, nextFormat: JsonGraphFormat, nextFilename: string | null) => {
      invalidateAsyncTasks()
      setFileError(null)
      setSourceText(nextText)
      setFormatMode(nextFormat)
      setFilenameHint(nextFilename)
      setSearchQuery("")
      setActiveMatchIndex(0)
      setSelection(null)
      setFocusRequest(null)
      setFitViewSeq((prev) => prev + 1)
    },
    [invalidateAsyncTasks],
  )

  const handleLoadFile = useCallback(
    async (file: Blob, fileName?: string) => {
      const seq = ++ioTaskSeqRef.current
      exportTaskSeqRef.current += 1
      setIsExportingPng(false)
      setFileError(null)

      try {
        const text = await readTextFile(file, JSON_GRAPH_LIMITS.maxInputBytes)
        if (ioTaskSeqRef.current !== seq) return
        setSourceText(text)
        setFormatMode("auto")
        setFilenameHint(fileName ?? (file instanceof File ? file.name : null))
        setSearchQuery("")
        setActiveMatchIndex(0)
        setSelection(null)
        setFocusRequest(null)
        setFitViewSeq((prev) => prev + 1)
      } catch (error) {
        if (ioTaskSeqRef.current !== seq) return
        if (error instanceof TextFileError) {
          setFileError(error.code === "tooLarge" ? t("errorFileTooLarge") : t("errorFileNotText"))
        } else {
          setFileError(t("errorFileReadFailed"))
        }
      }
    },
    [t],
  )

  useIncomingInput((transfer) => {
    const raw = transfer.value
    if (typeof Blob !== "undefined" && raw instanceof Blob) {
      void handleLoadFile(raw, raw instanceof File ? raw.name : undefined)
      return
    }
    const text = transferText(raw)
    if (text !== null) {
      applyNewSource(text, "auto", null)
    }
  })

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      ioTaskSeqRef.current += 1
      exportTaskSeqRef.current += 1
    }
  }, [])

  const parseResult = useMemo(
    () => parseGraphInput(sourceText, formatMode, { filenameHint }),
    [sourceText, formatMode, filenameHint],
  )

  const model = useMemo(() => {
    if (!parseResult.ok) return null
    return buildJsonGraphModel(parseResult.value)
  }, [parseResult])

  // Re-initialize defensive auto-folding when parsed structure changes.
  useEffect(() => {
    if (!model) {
      setCollapsedIds(new Set())
      setAutoCollapsedOnLoad(false)
      setSelection(null)
      return
    }
    const initial = computeInitialCollapsedIds(model, JSON_GRAPH_LIMITS.maxVisibleNodes)
    setCollapsedIds(initial.collapsedIds)
    setAutoCollapsedOnLoad(initial.autoCollapsed)
    setSelection((prev) => {
      if (prev && model.nodesById.has(prev.nodeId)) return prev
      return { nodeId: model.rootId }
    })
  }, [model])

  const layout = useMemo<LaidOutGraph | null>(() => {
    if (!model) return null
    return layoutVisibleJsonGraph(model, collapsedIds, direction, {
      maxVisibleNodes: JSON_GRAPH_LIMITS.maxVisibleNodes,
    })
  }, [model, collapsedIds, direction])

  const searchMatches = useMemo(() => {
    if (!model || !deferredSearchQuery.trim()) return []
    return searchJsonGraph(model, deferredSearchQuery)
  }, [model, deferredSearchQuery])

  const safeMatchIndex =
    searchMatches.length > 0 ? Math.min(activeMatchIndex, searchMatches.length - 1) : 0
  const activeMatch = searchMatches.length > 0 ? searchMatches[safeMatchIndex] : null

  const getEffectiveCollapsedIds = useCallback(
    (prev: ReadonlySet<string>): Set<string> => {
      const merged = new Set<string>(prev)
      if (layout) {
        for (const item of layout.nodes) {
          if (item.isCollapsed) merged.add(item.node.id)
        }
      }
      return merged
    },
    [layout],
  )

  const focusNodeAndReveal = useCallback(
    (nodeId: string) => {
      if (!model) return
      const ancestors = getAncestorIds(model, nodeId)
      if (ancestors.length > 0) {
        setCollapsedIds((prev) =>
          ensureNodesExpandedWithinBudget(
            model,
            getEffectiveCollapsedIds(prev),
            ancestors,
            JSON_GRAPH_LIMITS.maxVisibleNodes,
          ),
        )
      }
      focusSeqRef.current += 1
      setFocusRequest({ nodeId, seq: focusSeqRef.current })
      setSelection({ nodeId })
    },
    [model, getEffectiveCollapsedIds],
  )

  const handleSearchStep = useCallback(
    (delta: number) => {
      if (searchMatches.length === 0) return
      const nextIdx = (safeMatchIndex + delta + searchMatches.length) % searchMatches.length
      setActiveMatchIndex(nextIdx)
      focusNodeAndReveal(searchMatches[nextIdx].nodeId)
    },
    [searchMatches, safeMatchIndex, focusNodeAndReveal],
  )

  const handleToggleCollapse = useCallback(
    (nodeId: string) => {
      exportTaskSeqRef.current += 1
      setIsExportingPng(false)
      setCollapsedIds((prev) => {
        const renderedItem = layout?.nodesById.get(nodeId)
        const isCurrentlyCollapsed = renderedItem ? renderedItem.isCollapsed : prev.has(nodeId)
        if (isCurrentlyCollapsed) {
          if (!model) {
            const next = new Set(prev)
            next.delete(nodeId)
            return next
          }
          return ensureNodesExpandedWithinBudget(
            model,
            getEffectiveCollapsedIds(prev),
            [nodeId],
            JSON_GRAPH_LIMITS.maxVisibleNodes,
          )
        }
        const next = getEffectiveCollapsedIds(prev)
        next.add(nodeId)
        return next
      })
    },
    [layout, model, getEffectiveCollapsedIds],
  )

  const handleExpandAll = useCallback(() => {
    exportTaskSeqRef.current += 1
    setIsExportingPng(false)
    setCollapsedIds(new Set())
    setFitViewSeq((prev) => prev + 1)
  }, [])

  const handleCollapseToDepth = useCallback(
    (depth: number) => {
      if (!model) return
      exportTaskSeqRef.current += 1
      setIsExportingPng(false)
      setCollapsedIds(computeDepthCollapsedIds(model, depth))
      setFitViewSeq((prev) => prev + 1)
    },
    [model],
  )

  const handleSelectNode = useCallback((nodeId: string) => {
    setSelection({ nodeId })
  }, [])

  const handleSelectRow = useCallback((nodeId: string, row: GraphPropertyRow) => {
    setSelection({ nodeId, rowId: row.id })
  }, [])

  const handleCopy = useCallback(async (text: string, fieldKey: string) => {
    const ok = await copyTextToClipboard(text)
    if (!ok) return
    setCopiedField(fieldKey)
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopiedField(null), 1800)
  }, [])

  const handlePaste = useCallback(async () => {
    const seq = ++ioTaskSeqRef.current
    try {
      const text = await navigator.clipboard.readText()
      if (ioTaskSeqRef.current !== seq) return
      if (text) {
        applyNewSource(text, formatMode, null)
      }
    } catch {
      if (ioTaskSeqRef.current !== seq) return
      toast({ title: tc("pasteFailed"), variant: "destructive" })
    }
  }, [applyNewSource, formatMode, toast, tc])

  const handleFileInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0]
      event.target.value = ""
      if (!file) return
      void handleLoadFile(file, file.name)
    },
    [handleLoadFile],
  )

  const handleDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault()
      setIsDraggingFile(false)
      const file = event.dataTransfer.files?.[0]
      if (!file) return
      void handleLoadFile(file, file.name)
    },
    [handleLoadFile],
  )

  const handleExportSvg = useCallback(() => {
    if (!layout) return
    const theme = resolveGraphSvgTheme(canvasContainerRef.current)
    const highlighted = new Set(searchMatches.map((m) => m.nodeId))
    const svg = exportGraphToSvg(layout, theme, { highlightedNodeIds: highlighted })
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" })
    downloadBlob(blob, "json-graph.svg")
    toast({ title: t("exportSvgSuccess") })
  }, [layout, searchMatches, toast, t])

  const handleExportPng = useCallback(async () => {
    if (!layout) return
    const seq = ++exportTaskSeqRef.current
    setIsExportingPng(true)

    try {
      const theme = resolveGraphSvgTheme(canvasContainerRef.current)
      const highlighted = new Set(searchMatches.map((m) => m.nodeId))
      const svg = exportGraphToSvg(layout, theme, { highlightedNodeIds: highlighted })
      const plan = planPngExportDimensions(layout.bounds.width, layout.bounds.height, 2)
      const pngBlob = await rasterizeSvgToPngBlob(svg, plan.width, plan.height)
      if (exportTaskSeqRef.current !== seq) return

      downloadBlob(pngBlob, "json-graph.png")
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
      if (exportTaskSeqRef.current !== seq) return
      toast({ title: t("exportPngFailed"), variant: "destructive" })
    } finally {
      if (exportTaskSeqRef.current === seq) {
        setIsExportingPng(false)
      }
    }
  }, [layout, searchMatches, toast, t])

  const selectedNode = useMemo(() => {
    if (!model || !selection) return null
    return model.nodesById.get(selection.nodeId) ?? null
  }, [model, selection])

  const selectedRow = useMemo(() => {
    if (!selectedNode || !selection?.rowId) return null
    return selectedNode.rows.find((row) => row.id === selection.rowId) ?? null
  }, [selectedNode, selection])

  const inspectedTarget = useMemo(() => {
    if (selectedRow && selectedNode) {
      return {
        label: selectedRow.key,
        valueType: selectedRow.valueType,
        jsonPath: selectedRow.jsonPath,
        jsonPointer: selectedRow.jsonPointer,
        formattedValue: formatParsedValueForExport(selectedRow.rawValue),
        depth: selectedNode.depth + 1,
        entryCount: 0,
        childCount: 0,
        isRow: true as const,
      }
    }
    if (selectedNode) {
      return {
        label: selectedNode.label,
        valueType: selectedNode.valueType,
        jsonPath: selectedNode.jsonPath,
        jsonPointer: selectedNode.jsonPointer,
        formattedValue: formatParsedValueForExport(selectedNode.rawValue),
        depth: selectedNode.depth,
        entryCount: selectedNode.entryCount,
        childCount: selectedNode.childNodeIds.length,
        isRow: false as const,
      }
    }
    return null
  }, [selectedNode, selectedRow])

  const formattedDocumentJson = useMemo(() => {
    if (!parseResult.ok) return ""
    return formatParsedValueForExport(parseResult.value)
  }, [parseResult])

  const showBudgetBanner = Boolean(autoCollapsedOnLoad || layout?.budgetExceeded)
  const selectedNodeLaidOut = selectedNode && layout ? layout.nodesById.get(selectedNode.id) : null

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
      onDrop={handleDrop}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
              <GitFork className="h-5 w-5" aria-hidden="true" />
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
        </div>

        {parseResult.ok && model && layout && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="font-mono text-xs">
              {t("detectedBadge").replace("{format}", parseResult.detectedFormat.toUpperCase())}
            </Badge>
            <Badge variant="outline" className="font-mono text-xs">
              {t("statsNodes")
                .replace("{visible}", String(layout.visibleNodeCount))
                .replace("{total}", String(model.totalNodes))}
            </Badge>
            <Badge variant="outline" className="font-mono text-xs">
              {t("statsProps").replace("{count}", String(model.totalProperties))}
            </Badge>
            <Badge variant="outline" className="font-mono text-xs">
              {t("statsDepth").replace("{depth}", String(model.maxDepthObserved))}
            </Badge>
          </div>
        )}
      </div>

      {/* Top Controls Bar: Formats, Presets, File I/O */}
      <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                {t("formatLabel")}
              </span>
              <SegmentedControl
                value={formatMode}
                onValueChange={(value) => {
                  exportTaskSeqRef.current += 1
                  setIsExportingPng(false)
                  setFormatMode(value as JsonGraphFormat)
                  setFilenameHint(null)
                }}
                aria-label={t("formatLabel")}
              >
                <SegmentedControlItem value="auto">{t("formatAuto")}</SegmentedControlItem>
                <SegmentedControlItem value="json">{t("formatJson")}</SegmentedControlItem>
                <SegmentedControlItem value="yaml">{t("formatYaml")}</SegmentedControlItem>
                <SegmentedControlItem value="xml">{t("formatXml")}</SegmentedControlItem>
              </SegmentedControl>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                {t("samplesLabel")}
              </span>
              {(["api-json", "compose-yaml", "config-xml"] as GraphSampleId[]).map((presetId) => {
                const preset = GRAPH_SAMPLE_PRESETS[presetId]
                const labelKey =
                  presetId === "api-json"
                    ? "sampleApiJson"
                    : presetId === "compose-yaml"
                      ? "sampleComposeYaml"
                      : "sampleConfigXml"
                return (
                  <Button
                    key={presetId}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => applyNewSource(preset.content, "auto", preset.filename)}
                  >
                    {t(labelKey)}
                  </Button>
                )
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPTED_EXTENSIONS}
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
            <Button type="button" variant="outline" size="sm" onClick={() => void handlePaste()}>
              <Clipboard className="mr-1.5 h-4 w-4" aria-hidden="true" />
              {t("pasteBtn")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => applyNewSource("", formatMode, null)}
            >
              <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
              {t("clearBtn")}
            </Button>
            <SendToMenu
              value={formattedDocumentJson}
              source={t("sendDocumentSource")}
              filename="graph-document.json"
              disabled={!parseResult.ok}
            />
          </div>
        </CardContent>
      </Card>

      {/* Drag overlay notice */}
      {isDraggingFile && (
        <div className="rounded-xl border-2 border-dashed border-[var(--md-sys-color-primary)] bg-[color-mix(in_srgb,var(--md-sys-color-primary)_10%,transparent)] px-4 py-3 text-center text-sm font-medium text-[var(--md-sys-color-primary)]">
          {t("dropHint")}
        </div>
      )}

      {/* File & Parse Error Alerts (always visible even when source editor is collapsed) */}
      {fileError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>{fileError}</AlertDescription>
        </Alert>
      )}

      {!parseResult.ok && parseResult.code !== "emptyInput" && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>{t(`errorTitle_${parseResult.code}`)}</AlertTitle>
          <AlertDescription className="space-y-1.5">
            <p className="break-words font-mono text-xs">{parseResult.message}</p>
            {parseResult.location && (
              editorVisible ? (
                <ErrorLocation location={parseResult.location} targetId={INPUT_EDITOR_ID} />
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span>
                    {parseResult.location.column === undefined
                      ? tc("errorAtLine").replace("{line}", String(parseResult.location.line))
                      : tc("errorAt")
                          .replace("{line}", String(parseResult.location.line))
                          .replace("{column}", String(parseResult.location.column))}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2.5 text-xs"
                    onClick={() => setEditorVisible(true)}
                  >
                    {t("toggleEditorShow")}
                  </Button>
                </div>
              )
            )}
          </AlertDescription>
        </Alert>
      )}

      {/* Defensive Budget / Index Truncation Notices */}
      {showBudgetBanner && model && (
        <Alert className="border-[var(--md-sys-color-tertiary)] bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)]">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>
            {t("budgetBannerTitle").replace("{limit}", String(JSON_GRAPH_LIMITS.maxVisibleNodes))}
          </AlertTitle>
          <AlertDescription>
            {t("budgetBannerDesc").replace("{total}", String(model.totalNodes))}
          </AlertDescription>
        </Alert>
      )}

      {model && (model.truncatedByIndexLimit || model.truncatedByDepthLimit) && (
        <Alert className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)]">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>
            {t("indexTruncatedBanner")
              .replace("{limit}", String(JSON_GRAPH_LIMITS.maxIndexNodes))
              .replace("{maxDepth}", String(JSON_GRAPH_LIMITS.maxDepth))}
          </AlertDescription>
        </Alert>
      )}

      {/* Main Split Workbench */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Source Editor Column */}
        {editorVisible && (
          <Card className="flex flex-col border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] lg:col-span-4">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3">
              <div className="flex items-center gap-2">
                <FileCode2 className="h-4 w-4 text-[var(--md-sys-color-primary)]" aria-hidden="true" />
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
              <Label htmlFor={INPUT_EDITOR_ID} className="sr-only">
                {t("editorLabel")}
              </Label>
              <Textarea
                id={INPUT_EDITOR_ID}
                data-primary-input
                value={sourceText}
                onChange={(event) => {
                  invalidateAsyncTasks()
                  setFileError(null)
                  setFilenameHint(null)
                  setSourceText(event.target.value)
                }}
                placeholder={t("editorPlaceholder")}
                spellCheck={false}
                className="min-h-[380px] flex-1 resize-y font-mono text-xs leading-5 lg:min-h-[540px]"
              />
            </CardContent>
          </Card>
        )}

        {/* Graph Canvas + Inspector Column */}
        <div className={cn("flex flex-col gap-4", editorVisible ? "lg:col-span-8" : "lg:col-span-12")}>
          {/* Graph Canvas Card */}
          <Card className="overflow-hidden border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
            {/* Graph Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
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

                {/* Search Input + Prev/Next */}
                <div className="relative flex items-center">
                  <Search
                    className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--md-sys-color-on-surface-variant)]"
                    aria-hidden="true"
                  />
                  <Input
                    type="search"
                    value={searchQuery}
                    onChange={(event) => {
                      setSearchQuery(event.target.value)
                      setActiveMatchIndex(0)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault()
                        handleSearchStep(event.shiftKey ? -1 : 1)
                      }
                    }}
                    placeholder={t("searchPlaceholder")}
                    aria-label={t("searchAria")}
                    className="h-8 w-44 pl-8 pr-7 text-xs sm:w-56"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery("")
                        setActiveMatchIndex(0)
                      }}
                      aria-label={t("searchClear")}
                      className="absolute right-2 text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                {searchQuery.trim() && (
                  <div className="flex items-center gap-1">
                    <span className="min-w-[46px] text-center font-mono text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {searchMatches.length > 0
                        ? t("searchHits")
                            .replace("{current}", String(safeMatchIndex + 1))
                            .replace("{total}", String(searchMatches.length))
                        : t("searchNoHits")}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-8 w-8"
                      disabled={searchMatches.length === 0}
                      onClick={() => handleSearchStep(-1)}
                      aria-label={t("searchPrev")}
                    >
                      <ChevronUp className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-8 w-8"
                      disabled={searchMatches.length === 0}
                      onClick={() => handleSearchStep(1)}
                      aria-label={t("searchNext")}
                    >
                      <ChevronDown className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {/* Layout Direction Toggle */}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    exportTaskSeqRef.current += 1
                    setIsExportingPng(false)
                    setDirection((prev) => (prev === "LR" ? "TB" : "LR"))
                    setFitViewSeq((prev) => prev + 1)
                  }}
                >
                  {direction === "LR" ? (
                    <>
                      <ArrowLeftRight className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {t("layoutLR")}
                    </>
                  ) : (
                    <>
                      <ArrowDownUp className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {t("layoutTB")}
                    </>
                  )}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!model}
                  onClick={handleExpandAll}
                >
                  <UnfoldHorizontal className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  {t("expandAll")}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!model}
                  onClick={() => handleCollapseToDepth(1)}
                >
                  {t("collapseDepth1")}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!model}
                  onClick={() => handleCollapseToDepth(2)}
                >
                  {t("collapseDepth2")}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!model}
                  onClick={() => handleCollapseToDepth(3)}
                >
                  {t("collapseDepth3")}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!layout}
                  onClick={() => setFitViewSeq((prev) => prev + 1)}
                >
                  <Maximize2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  {t("fitView")}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!layout}
                  onClick={handleExportSvg}
                >
                  <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  {t("exportSvg")}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!layout || isExportingPng}
                  onClick={() => void handleExportPng()}
                >
                  {isExportingPng ? (
                    <>
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      {t("exportingPng")}
                    </>
                  ) : (
                    <>
                      <ImageDown className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {t("exportPng")}
                    </>
                  )}
                </Button>
              </div>
            </div>

            {/* Interactive Canvas Viewport */}
            <div ref={canvasContainerRef} className="h-[460px] w-full sm:h-[520px]">
              {layout ? (
                <JsonGraphCanvas
                  layout={layout}
                  selection={selection}
                  searchMatches={searchMatches}
                  activeMatchNodeId={activeMatch?.nodeId ?? null}
                  focusRequest={focusRequest}
                  fitViewSeq={fitViewSeq}
                  emptyLabel={t("emptyContainer")}
                  moreRowsTemplate={t("moreRowsHint")}
                  collapseAriaTemplate={t("nodeCollapseAria")}
                  expandAriaTemplate={t("nodeExpandAria")}
                  onSelectNode={handleSelectNode}
                  onSelectRow={handleSelectRow}
                  onToggleCollapse={handleToggleCollapse}
                />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
                  <GitFork className="h-10 w-10 text-[var(--md-sys-color-outline)]" aria-hidden="true" />
                  <p className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                    {t("emptyStateTitle")}
                  </p>
                  <p className="max-w-md text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("emptyStateDesc")}
                  </p>
                </div>
              )}
            </div>
          </Card>

          {/* Node & Property Inspector */}
          <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 border-b border-[var(--md-sys-color-outline-variant)] px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-sm font-semibold">{t("inspectorTitle")}</CardTitle>
                {inspectedTarget && (
                  <>
                    <Badge variant="secondary" className="font-mono text-xs">
                      {inspectedTarget.label}
                    </Badge>
                    <Badge variant="outline" className="font-mono text-xs">
                      {inspectedTarget.valueType}
                    </Badge>
                    <Badge variant="outline" className="font-mono text-xs">
                      {t("inspectorDepthLabel")}: {inspectedTarget.depth}
                    </Badge>
                    {!inspectedTarget.isRow && (
                      <>
                        <Badge variant="outline" className="font-mono text-xs">
                          {t("inspectorEntriesLabel")}: {inspectedTarget.entryCount}
                        </Badge>
                        <Badge variant="outline" className="font-mono text-xs">
                          {t("inspectorChildrenLabel")}: {inspectedTarget.childCount}
                        </Badge>
                      </>
                    )}
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {selectedNode && selectedNode.childNodeIds.length > 0 && selectedNodeLaidOut && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleToggleCollapse(selectedNode.id)}
                  >
                    {selectedNodeLaidOut.isCollapsed ? (
                      <>
                        <ChevronRight className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                        {t("expandBranch").replace(
                          "{count}",
                          String(selectedNodeLaidOut.collapsedHiddenCount),
                        )}
                      </>
                    ) : (
                      <>
                        <ChevronLeft className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                        {t("collapseBranch")}
                      </>
                    )}
                  </Button>
                )}

                <SendToMenu
                  value={inspectedTarget?.formattedValue ?? ""}
                  source={t("sendSubtreeSource")}
                  filename="subtree.json"
                  disabled={!inspectedTarget}
                />
              </div>
            </CardHeader>

            <CardContent className="p-4">
              {inspectedTarget ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {/* JSONPath */}
                    <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] p-3">
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                          {t("inspectorPathLabel")}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => void handleCopy(inspectedTarget.jsonPath, "jsonPath")}
                        >
                          {copiedField === "jsonPath" ? (
                            <>
                              <Check className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                              {t("copied")}
                            </>
                          ) : (
                            <>
                              <Copy className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                              {t("copyPath")}
                            </>
                          )}
                        </Button>
                      </div>
                      <code
                        data-testid="inspector-jsonpath"
                        className="block break-all font-mono text-xs text-[var(--md-sys-color-on-surface)]"
                      >
                        {inspectedTarget.jsonPath}
                      </code>
                    </div>

                    {/* RFC 6901 JSON Pointer */}
                    <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] p-3">
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                          {t("inspectorPointerLabel")}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => void handleCopy(inspectedTarget.jsonPointer, "jsonPointer")}
                        >
                          {copiedField === "jsonPointer" ? (
                            <>
                              <Check className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                              {t("copied")}
                            </>
                          ) : (
                            <>
                              <Copy className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                              {t("copyPointer")}
                            </>
                          )}
                        </Button>
                      </div>
                      <code
                        data-testid="inspector-jsonpointer"
                        className="block break-all font-mono text-xs text-[var(--md-sys-color-on-surface)]"
                      >
                        {inspectedTarget.jsonPointer === ""
                          ? `"" ${t("inspectorRootPointerHint")}`
                          : inspectedTarget.jsonPointer}
                      </code>
                    </div>
                  </div>

                  {/* Full Value Preview */}
                  <div className="rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] p-3">
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                        {t("inspectorValueLabel")}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => void handleCopy(inspectedTarget.formattedValue, "value")}
                      >
                        {copiedField === "value" ? (
                          <>
                            <Check className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                            {t("copied")}
                          </>
                        ) : (
                          <>
                            <Copy className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                            {t("copyValue")}
                          </>
                        )}
                      </Button>
                    </div>
                    <pre className="max-h-56 overflow-auto rounded-lg bg-[var(--md-sys-color-surface-container)] p-3 font-mono text-xs text-[var(--md-sys-color-on-surface)]">
                      {inspectedTarget.formattedValue}
                    </pre>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  {t("inspectorEmpty")}
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
