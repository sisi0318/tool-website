"use client"

import "@xyflow/react/dist/style.css"

import { memo, useEffect, useMemo } from "react"
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge as FlowEdge,
  type Node as FlowNode,
  type NodeProps,
  type NodeTypes,
} from "@xyflow/react"
import { ChevronDown, ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"
import type {
  GraphLayoutDirection,
  GraphPropertyRow,
  GraphSearchMatch,
  JsonGraphNode,
  LaidOutGraph,
} from "@/lib/json-graph-tools"

export interface GraphSelection {
  nodeId: string
  rowId?: string
}

interface GraphCardNodeData extends Record<string, unknown> {
  graphNode: JsonGraphNode
  direction: GraphLayoutDirection
  isCollapsed: boolean
  collapsedHiddenCount: number
  isSelected: boolean
  selectedRowId: string | null
  isSearchMatch: boolean
  isActiveSearchMatch: boolean
  matchedRowIds: ReadonlySet<string>
  hasParent: boolean
  hasChildren: boolean
  emptyLabel: string
  moreRowsTemplate: string
  collapseAriaTemplate: string
  expandAriaTemplate: string
  onSelectNode: (nodeId: string) => void
  onSelectRow: (nodeId: string, row: GraphPropertyRow) => void
  onToggleCollapse: (nodeId: string) => void
}

type GraphFlowNode = FlowNode<GraphCardNodeData, "graphCard">

const VALUE_COLOR_CLASS: Record<GraphPropertyRow["valueType"], string> = {
  string: "text-[var(--md-sys-color-primary)]",
  number: "text-[var(--md-sys-color-secondary)]",
  boolean: "text-[var(--md-sys-color-tertiary)]",
  null: "text-[var(--md-sys-color-on-surface-variant)] italic",
}

const GraphCardNode = memo(function GraphCardNode({ data }: NodeProps<GraphFlowNode>) {
  const {
    graphNode,
    direction,
    isCollapsed,
    collapsedHiddenCount,
    isSelected,
    selectedRowId,
    isSearchMatch,
    isActiveSearchMatch,
    matchedRowIds,
    hasParent,
    hasChildren,
    emptyLabel,
    moreRowsTemplate,
    collapseAriaTemplate,
    expandAriaTemplate,
    onSelectNode,
    onSelectRow,
    onToggleCollapse,
  } = data

  const targetPosition = direction === "LR" ? Position.Left : Position.Top
  const sourcePosition = direction === "LR" ? Position.Right : Position.Bottom

  const typeBadge =
    graphNode.kind === "array"
      ? `[${graphNode.entryCount}]`
      : graphNode.kind === "object"
        ? `{${graphNode.entryCount}}`
        : graphNode.valueType

  const collapseAria = isCollapsed
    ? expandAriaTemplate
        .replace("{label}", graphNode.label)
        .replace("{count}", String(collapsedHiddenCount))
    : collapseAriaTemplate.replace("{label}", graphNode.label)

  return (
    <div
      data-testid={`graph-node-${graphNode.id || "root"}`}
      data-node-selected={isSelected ? "true" : "false"}
      data-search-match={isSearchMatch ? "true" : "false"}
      data-search-active={isActiveSearchMatch ? "true" : "false"}
      style={{ width: graphNode.size.width }}
      onClick={() => onSelectNode(graphNode.id)}
      className={cn(
        "rounded-xl border bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-sm transition-shadow select-none cursor-pointer",
        isActiveSearchMatch
          ? "border-2 border-[var(--md-sys-color-primary)] ring-4 ring-[color-mix(in_srgb,var(--md-sys-color-primary)_26%,transparent)]"
          : isSelected
            ? "border-[var(--md-sys-color-primary)] canvas-node-selected"
            : isSearchMatch
              ? "border-[var(--md-sys-color-tertiary)] ring-2 ring-[color-mix(in_srgb,var(--md-sys-color-tertiary)_24%,transparent)]"
              : "border-[var(--md-sys-color-outline-variant)] hover:border-[var(--md-sys-color-outline)]",
      )}
    >
      {hasParent && (
        <Handle
          type="target"
          position={targetPosition}
          isConnectable={false}
          className="!h-2.5 !w-2.5 !border-2 !border-[var(--md-sys-color-surface)] !bg-[var(--md-sys-color-outline)]"
        />
      )}

      <div className="flex items-center justify-between gap-2 rounded-t-[11px] border-b border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-high)] px-3 py-1.5">
        <span
          className="truncate font-mono text-xs font-semibold text-[var(--md-sys-color-on-surface)]"
          title={graphNode.label}
        >
          {graphNode.label}
        </span>

        <div className="flex shrink-0 items-center gap-1.5">
          <span className="rounded-md bg-[var(--md-sys-color-primary-container)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--md-sys-color-on-primary-container)]">
            {typeBadge}
          </span>

          {hasChildren && (
            <button
              type="button"
              aria-label={collapseAria}
              aria-expanded={!isCollapsed}
              onClick={(event) => {
                event.stopPropagation()
                onToggleCollapse(graphNode.id)
              }}
              className={cn(
                "nodrag inline-flex h-5 items-center gap-0.5 rounded-md px-1.5 font-mono text-[10px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-sys-color-primary)]",
                isCollapsed
                  ? "bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]"
                  : "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-surface-container)]",
              )}
            >
              {isCollapsed ? (
                <>
                  <ChevronRight className="h-3 w-3" aria-hidden="true" />
                  <span>+{collapsedHiddenCount}</span>
                </>
              ) : (
                <ChevronDown className="h-3 w-3" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      </div>

      {graphNode.rows.length > 0 ? (
        <div className="divide-y divide-[color-mix(in_srgb,var(--md-sys-color-outline-variant)_50%,transparent)] px-1.5 py-1">
          {graphNode.rows.map((row) => {
            const rowSelected = isSelected && selectedRowId === row.id
            const rowMatched = matchedRowIds.has(row.id)
            return (
              <button
                key={row.id}
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  onSelectRow(graphNode.id, row)
                }}
                className={cn(
                  "nodrag flex w-full items-center justify-between gap-2 rounded-md px-1.5 py-0.5 text-left font-mono text-[11px] leading-[19px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--md-sys-color-primary)]",
                  rowSelected
                    ? "bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]"
                    : rowMatched
                      ? "bg-[color-mix(in_srgb,var(--md-sys-color-primary)_14%,transparent)]"
                      : "hover:bg-[var(--md-sys-color-surface-container)]",
                )}
              >
                <span
                  className="max-w-[46%] shrink-0 truncate text-[var(--md-sys-color-on-surface-variant)]"
                  title={row.key}
                >
                  {row.key}
                </span>
                <span
                  className={cn("min-w-0 truncate text-right", VALUE_COLOR_CLASS[row.valueType])}
                  title={String(row.rawValue)}
                >
                  {row.displayValue}
                </span>
              </button>
            )
          })}

          {graphNode.hiddenRowCount > 0 && (
            <div className="px-1.5 pt-1 text-[10px] text-[var(--md-sys-color-on-surface-variant)]">
              {moreRowsTemplate.replace("{count}", String(graphNode.hiddenRowCount))}
            </div>
          )}
        </div>
      ) : graphNode.childNodeIds.length === 0 ? (
        <div className="px-3 py-1.5 font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
          {emptyLabel}
        </div>
      ) : null}

      {hasChildren && (
        <Handle
          type="source"
          position={sourcePosition}
          isConnectable={false}
          className="!h-2.5 !w-2.5 !border-2 !border-[var(--md-sys-color-surface)] !bg-[var(--md-sys-color-primary)]"
        />
      )}
    </div>
  )
})

const NODE_TYPES: NodeTypes = {
  graphCard: GraphCardNode,
}

export interface JsonGraphCanvasProps {
  layout: LaidOutGraph
  selection: GraphSelection | null
  searchMatches: readonly GraphSearchMatch[]
  activeMatchNodeId: string | null
  focusRequest: { nodeId: string; seq: number } | null
  fitViewSeq: number
  emptyLabel: string
  moreRowsTemplate: string
  collapseAriaTemplate: string
  expandAriaTemplate: string
  onSelectNode: (nodeId: string) => void
  onSelectRow: (nodeId: string, row: GraphPropertyRow) => void
  onToggleCollapse: (nodeId: string) => void
}

function JsonGraphFlowInner({
  layout,
  selection,
  searchMatches,
  activeMatchNodeId,
  focusRequest,
  fitViewSeq,
  emptyLabel,
  moreRowsTemplate,
  collapseAriaTemplate,
  expandAriaTemplate,
  onSelectNode,
  onSelectRow,
  onToggleCollapse,
}: JsonGraphCanvasProps) {
  const { fitView, setCenter, getZoom } = useReactFlow()

  const matchMap = useMemo(() => {
    const map = new Map<string, ReadonlySet<string>>()
    for (const match of searchMatches) {
      map.set(match.nodeId, new Set(match.matchedRowIds))
    }
    return map
  }, [searchMatches])

  const flowNodes = useMemo<GraphFlowNode[]>(() => {
    const emptySet: ReadonlySet<string> = new Set()
    return layout.nodes.map((item) => {
      const matchedRows = matchMap.get(item.node.id)
      const isSelected = selection?.nodeId === item.node.id
      return {
        id: item.node.id || "__root__",
        type: "graphCard",
        position: { x: item.x, y: item.y },
        draggable: false,
        selectable: true,
        data: {
          graphNode: item.node,
          direction: layout.direction,
          isCollapsed: item.isCollapsed,
          collapsedHiddenCount: item.collapsedHiddenCount,
          isSelected,
          selectedRowId: isSelected ? selection?.rowId ?? null : null,
          isSearchMatch: matchedRows !== undefined,
          isActiveSearchMatch: activeMatchNodeId === item.node.id,
          matchedRowIds: matchedRows ?? emptySet,
          hasParent: item.node.parentId !== null,
          hasChildren: item.node.childNodeIds.length > 0,
          emptyLabel,
          moreRowsTemplate,
          collapseAriaTemplate,
          expandAriaTemplate,
          onSelectNode,
          onSelectRow,
          onToggleCollapse,
        },
      }
    })
  }, [
    layout.nodes,
    layout.direction,
    matchMap,
    selection,
    activeMatchNodeId,
    emptyLabel,
    moreRowsTemplate,
    collapseAriaTemplate,
    expandAriaTemplate,
    onSelectNode,
    onSelectRow,
    onToggleCollapse,
  ])

  const flowEdges = useMemo<FlowEdge[]>(() => {
    return layout.edges.map((edge) => {
      const isActive =
        selection?.nodeId === edge.source ||
        selection?.nodeId === edge.target ||
        activeMatchNodeId === edge.target
      return {
        id: edge.id,
        source: edge.source || "__root__",
        target: edge.target || "__root__",
        label: edge.label,
        type: "smoothstep",
        className: isActive ? "canvas-edge-active" : undefined,
        style: {
          stroke: isActive ? "var(--md-sys-color-primary)" : "var(--md-sys-color-outline)",
        },
        labelStyle: {
          fill: "var(--md-sys-color-on-surface)",
          fontSize: 11,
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
  }, [layout.edges, selection?.nodeId, activeMatchNodeId])

  useEffect(() => {
    if (fitViewSeq <= 0) return
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.16, maxZoom: 1, duration: 220 })
    }, 30)
    return () => window.clearTimeout(timer)
  }, [fitViewSeq, fitView])

  useEffect(() => {
    if (!focusRequest) return
    const target = layout.nodesById.get(focusRequest.nodeId)
    if (!target) return
    const zoom = Math.max(getZoom(), 0.85)
    void setCenter(target.x + target.width / 2, target.y + target.height / 2, {
      zoom,
      duration: 260,
    })
  }, [focusRequest, layout.nodesById, setCenter, getZoom])

  return (
    <ReactFlow
      nodes={flowNodes}
      edges={flowEdges}
      nodeTypes={NODE_TYPES}
      fitView
      fitViewOptions={{ padding: 0.16, maxZoom: 1 }}
      minZoom={0.12}
      maxZoom={2}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable
      onlyRenderVisibleElements
      proOptions={{ hideAttribution: true }}
      className="bg-[var(--md-sys-color-surface)]"
    >
      <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} />
      <Controls
        showInteractive={false}
        className="!rounded-xl !border !border-[var(--md-sys-color-outline-variant)] !bg-[var(--md-sys-color-surface-container)] !shadow-sm [&>button]:!border-[var(--md-sys-color-outline-variant)] [&>button]:!bg-[var(--md-sys-color-surface-container)] [&>button]:!fill-[var(--md-sys-color-on-surface)] [&>button:hover]:!bg-[var(--md-sys-color-surface-container-high)]"
      />
      <MiniMap
        pannable
        zoomable
        className="hidden sm:block"
      />
    </ReactFlow>
  )
}

export function JsonGraphCanvas(props: JsonGraphCanvasProps) {
  return (
    <ReactFlowProvider>
      <JsonGraphFlowInner {...props} />
    </ReactFlowProvider>
  )
}
