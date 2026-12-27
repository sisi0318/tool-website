import yaml from "js-yaml"
import { XMLParser, XMLValidator } from "fast-xml-parser"
import type { AutoLayoutNodeSize } from "@/lib/canvas/auto-layout"
import type { JsonTreeValue } from "@/lib/json-tree"
import { jsonErrorLocation, type TextLocation } from "@/lib/text-location"

export type JsonGraphFormat = "auto" | "json" | "yaml" | "xml"
export type DetectedGraphFormat = "json" | "yaml" | "xml"
export type GraphLayoutDirection = "LR" | "TB"
export type GraphValueType = "object" | "array" | "string" | "number" | "boolean" | "null"
export type GraphSampleId = "api-json" | "compose-yaml" | "config-xml"

export const JSON_GRAPH_LIMITS = {
  maxInputBytes: 2 * 1024 * 1024,
  maxVisibleNodes: 1_200,
  maxIndexNodes: 25_000,
  maxNormalizedEntries: 200_000,
  maxDepth: 64,
  maxRowsPerNode: 40,
  maxExportDimension: 8_192,
  maxExportPixels: 32_000_000,
} as const

export type JsonGraphErrorCode =
  | "emptyInput"
  | "inputTooLarge"
  | "expansionTooLarge"
  | "invalidJson"
  | "invalidYaml"
  | "invalidXml"

export interface JsonGraphParseFailure {
  ok: false
  code: JsonGraphErrorCode
  message: string
  location: TextLocation | null
  format: DetectedGraphFormat
}

export interface JsonGraphParseSuccess {
  ok: true
  value: JsonTreeValue
  detectedFormat: DetectedGraphFormat
  byteLength: number
}

export type JsonGraphParseResult = JsonGraphParseSuccess | JsonGraphParseFailure

export interface GraphPropertyRow {
  id: string
  key: string
  isArrayItem: boolean
  valueType: Exclude<GraphValueType, "object" | "array">
  rawValue: string | number | boolean | null
  displayValue: string
  jsonPath: string
  jsonPointer: string
}

export interface JsonGraphNode {
  id: string
  parentId: string | null
  label: string
  edgeLabel: string
  kind: "object" | "array" | "primitive"
  valueType: GraphValueType
  depth: number
  entryCount: number
  rows: GraphPropertyRow[]
  allRowCount: number
  hiddenRowCount: number
  childNodeIds: string[]
  descendantNodeCount: number
  jsonPath: string
  jsonPointer: string
  rawValue: JsonTreeValue
  size: AutoLayoutNodeSize
}

export interface JsonGraphModel {
  rootId: string
  nodesById: Map<string, JsonGraphNode>
  orderedNodeIds: string[]
  totalNodes: number
  totalProperties: number
  maxDepthObserved: number
  truncatedByIndexLimit: boolean
  truncatedByDepthLimit: boolean
}

export interface LaidOutGraphNode {
  node: JsonGraphNode
  x: number
  y: number
  width: number
  height: number
  isCollapsed: boolean
  collapsedHiddenCount: number
  collapsedByBudget: boolean
}

export interface LaidOutGraphEdge {
  id: string
  source: string
  target: string
  label: string
}

export interface LaidOutGraph {
  direction: GraphLayoutDirection
  nodes: LaidOutGraphNode[]
  nodesById: Map<string, LaidOutGraphNode>
  edges: LaidOutGraphEdge[]
  bounds: { width: number; height: number }
  visibleNodeCount: number
  totalNodeCount: number
  budgetExceeded: boolean
  hiddenByBudgetCount: number
}

export interface GraphSearchMatch {
  nodeId: string
  matchedRowIds: string[]
  matchedHeader: boolean
  matchedPath: boolean
  matchedHiddenRow: boolean
}

export interface GraphSvgTheme {
  background: string
  surface: string
  surfaceHeader: string
  border: string
  borderHighlight: string
  textPrimary: string
  textSecondary: string
  badgeBg: string
  badgeText: string
  edgeStroke: string
  edgeLabelBg: string
  edgeLabelText: string
  typeString: string
  typeNumber: string
  typeBoolean: string
  typeNull: string
  collapsedBg: string
  collapsedText: string
}

export interface PngExportPlan {
  width: number
  height: number
  effectiveScale: number
  downscaled: boolean
}

export interface GraphSamplePreset {
  id: GraphSampleId
  format: DetectedGraphFormat
  filename: string
  content: string
}

export const GRAPH_SAMPLE_PRESETS: Record<GraphSampleId, GraphSamplePreset> = {
  "api-json": {
    id: "api-json",
    format: "json",
    filename: "api-response.json",
    content: JSON.stringify(
      {
        status: "ok",
        version: "2.4.0",
        "x.trace-id": "req_9f8a7c6b",
        meta: {
          region: "ap-east-1",
          latencyMs: 42,
          cached: true,
          "rate/limit~window": "60s",
        },
        user: {
          id: "usr_1042",
          name: "Lin Wei",
          roles: ["admin", "developer"],
          preferences: {
            theme: "dark",
            notifications: {
              email: true,
              webhook: false,
            },
          },
        },
        orders: [
          {
            orderId: "ORD-2026-01",
            total: 189.5,
            paid: true,
            items: [
              { sku: "KB-84", title: "Mechanical Keyboard", qty: 1 },
              { sku: "MS-02", title: "Wireless Mouse", qty: 2 },
            ],
          },
          {
            orderId: "ORD-2026-02",
            total: 49.0,
            paid: false,
            note: null,
          },
        ],
      },
      null,
      2,
    ),
  },
  "compose-yaml": {
    id: "compose-yaml",
    format: "yaml",
    filename: "docker-compose.yml",
    content: [
      'name: "edge-platform"',
      "services:",
      "  gateway:",
      "    image: nginx:1.27-alpine",
      "    restart: unless-stopped",
      "    ports:",
      '      - "8080:80"',
      '      - "8443:443"',
      "    depends_on:",
      "      - api",
      "    healthcheck:",
      '      test: ["CMD", "wget", "-qO-", "http://localhost/health"]',
      "      interval: 15s",
      "      retries: 3",
      "  api:",
      "    build:",
      "      context: ./services/api",
      "      dockerfile: Dockerfile.prod",
      "    environment:",
      "      NODE_ENV: production",
      "      PORT: 3000",
      "      LOG_LEVEL: info",
      "    deploy:",
      "      replicas: 3",
      "      resources:",
      "        limits:",
      '          cpus: "1.0"',
      "          memory: 512M",
      "  postgres:",
      "    image: postgres:16-alpine",
      "    environment:",
      "      POSTGRES_DB: app_prod",
      "      POSTGRES_USER: service_user",
      "    volumes:",
      "      - pg_data:/var/lib/postgresql/data",
      "volumes:",
      "  pg_data:",
      "    driver: local",
    ].join("\n"),
  },
  "config-xml": {
    id: "config-xml",
    format: "xml",
    filename: "service-config.xml",
    content: [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<application name="atlas-gateway" env="production" debug="false">',
      '  <server host="0.0.0.0" port="8443">',
      '    <tls enabled="true" minVersion="TLSv1.3">',
      "      <certPath>/etc/ssl/certs/atlas.pem</certPath>",
      "      <keyPath>/etc/ssl/private/atlas.key</keyPath>",
      "    </tls>",
      "    <timeouts connectMs=\"3000\" readMs=\"15000\" />",
      "  </server>",
      "  <database poolSize=\"16\">",
      '    <primary readOnly="false">postgres://db-primary:5432/atlas</primary>',
      '    <replica readOnly="true">postgres://db-replica:5432/atlas</replica>',
      "  </database>",
      "  <features>",
      '    <flag key="rate-limit" enabled="true">1000/min</flag>',
      '    <flag key="canary-routing" enabled="false">5%</flag>',
      "  </features>",
      "</application>",
    ].join("\n"),
  },
}

const SIMPLE_JSONPATH_IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/

export function escapeJsonPointerToken(token: string): string {
  return token.replace(/~/g, "~0").replace(/\//g, "~1")
}

export function formatJsonPointer(segments: readonly string[]): string {
  if (segments.length === 0) return ""
  return `/${segments.map(escapeJsonPointerToken).join("/")}`
}

export function appendJsonPointer(parentPointer: string, segment: string): string {
  return `${parentPointer}/${escapeJsonPointerToken(segment)}`
}

export function escapeJsonPathSingleQuoted(key: string): string {
  return key
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t")
}

export function appendJsonPath(parentPath: string, key: string, isArrayIndex: boolean): string {
  if (isArrayIndex) return `${parentPath}[${key}]`
  if (SIMPLE_JSONPATH_IDENT.test(key)) return `${parentPath}.${key}`
  return `${parentPath}['${escapeJsonPathSingleQuoted(key)}']`
}

export function formatJsonPath(segments: ReadonlyArray<{ key: string; isArrayIndex: boolean }>): string {
  let path = "$"
  for (const segment of segments) {
    path = appendJsonPath(path, segment.key, segment.isArrayIndex)
  }
  return path
}

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

class NormalizationLimitError extends Error {
  constructor(
    readonly reason: "cycle" | "expansionLimit",
    message: string,
  ) {
    super(message)
    this.name = "NormalizationLimitError"
  }
}

interface NormalizeContext {
  visited: number
  maxEntries: number
  ancestors: WeakSet<object>
}

function normalizeToJsonTreeValue(
  value: unknown,
  depth = 0,
  ctx: NormalizeContext = {
    visited: 0,
    maxEntries: JSON_GRAPH_LIMITS.maxNormalizedEntries,
    ancestors: new WeakSet<object>(),
  },
): JsonTreeValue {
  ctx.visited += 1
  if (ctx.visited > ctx.maxEntries) {
    throw new NormalizationLimitError(
      "expansionLimit",
      `Expanded structure exceeds safety limit (${ctx.maxEntries.toLocaleString()} entries)`,
    )
  }

  if (value === null || value === undefined) return null
  if (typeof value === "string" || typeof value === "boolean") return value
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value)
  if (typeof value === "bigint") return value.toString()
  if (depth >= JSON_GRAPH_LIMITS.maxDepth + 2) return "[Max Depth]"

  if (Array.isArray(value)) {
    if (ctx.ancestors.has(value)) {
      throw new NormalizationLimitError("cycle", "Circular reference detected in document")
    }
    ctx.ancestors.add(value)
    try {
      const out: JsonTreeValue[] = []
      for (let i = 0; i < value.length; i += 1) {
        out.push(normalizeToJsonTreeValue(value[i], depth + 1, ctx))
      }
      return out
    } finally {
      ctx.ancestors.delete(value)
    }
  }

  if (isPlainObject(value)) {
    if (ctx.ancestors.has(value)) {
      throw new NormalizationLimitError("cycle", "Circular reference detected in document")
    }
    ctx.ancestors.add(value)
    try {
      const out: Record<string, JsonTreeValue> = Object.create(null) as Record<string, JsonTreeValue>
      for (const key of Object.keys(value)) {
        const child = value[key]
        if (child === undefined) continue
        Object.defineProperty(out, key, {
          value: normalizeToJsonTreeValue(child, depth + 1, ctx),
          enumerable: true,
          writable: true,
          configurable: true,
        })
      }
      return out
    } finally {
      ctx.ancestors.delete(value)
    }
  }

  return String(value)
}

function yamlErrorLocation(error: unknown): TextLocation | null {
  const mark = (error as { mark?: { line?: number; column?: number } } | null)?.mark
  if (typeof mark?.line !== "number") return null
  return {
    line: mark.line + 1,
    column: typeof mark.column === "number" ? mark.column + 1 : 1,
  }
}

export function formatFromFilename(filename?: string | null): DetectedGraphFormat | null {
  if (!filename) return null
  const ext = filename.toLowerCase().trim().split(".").pop() ?? ""
  if (ext === "json" || ext === "geojson" || ext === "jsonl") return "json"
  if (ext === "yaml" || ext === "yml") return "yaml"
  if (ext === "xml" || ext === "xhtml" || ext === "svg" || ext === "plist") return "xml"
  return null
}

function parseJsonInternal(text: string, byteLength: number): JsonGraphParseResult {
  try {
    const parsed = JSON.parse(text) as unknown
    return {
      ok: true,
      value: normalizeToJsonTreeValue(parsed),
      detectedFormat: "json",
      byteLength,
    }
  } catch (error) {
    if (error instanceof NormalizationLimitError) {
      return {
        ok: false,
        code: error.reason === "expansionLimit" ? "expansionTooLarge" : "invalidJson",
        message: error.message,
        location: null,
        format: "json",
      }
    }
    const message = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      code: "invalidJson",
      message,
      location: error instanceof Error ? jsonErrorLocation(text, error) : null,
      format: "json",
    }
  }
}

function parseYamlInternal(text: string, byteLength: number): JsonGraphParseResult {
  try {
    const docs: unknown[] = []
    yaml.loadAll(
      text,
      (doc) => {
        if (doc !== undefined) docs.push(doc)
      },
      { schema: yaml.JSON_SCHEMA },
    )
    if (docs.length === 0) {
      return {
        ok: false,
        code: "emptyInput",
        message: "YAML document is empty",
        location: null,
        format: "yaml",
      }
    }
    const raw = docs.length === 1 ? docs[0] : docs
    return {
      ok: true,
      value: normalizeToJsonTreeValue(raw),
      detectedFormat: "yaml",
      byteLength,
    }
  } catch (error) {
    if (error instanceof NormalizationLimitError) {
      return {
        ok: false,
        code: error.reason === "expansionLimit" ? "expansionTooLarge" : "invalidYaml",
        message: error.message,
        location: null,
        format: "yaml",
      }
    }
    const message = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      code: "invalidYaml",
      message,
      location: yamlErrorLocation(error),
      format: "yaml",
    }
  }
}

function parseXmlInternal(text: string, byteLength: number): JsonGraphParseResult {
  const validation = XMLValidator.validate(text, { allowBooleanAttributes: true })
  if (validation !== true) {
    return {
      ok: false,
      code: "invalidXml",
      message: validation.err.msg,
      location: { line: validation.err.line, column: validation.err.col },
      format: "xml",
    }
  }
  try {
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: "@",
      textNodeName: "#text",
      parseTagValue: true,
      parseAttributeValue: true,
      trimValues: true,
      allowBooleanAttributes: true,
      ignoreDeclaration: true,
      ignorePiTags: true,
    })
    const parsed = parser.parse(text) as unknown
    if (
      parsed === null ||
      parsed === undefined ||
      (isPlainObject(parsed) && Object.keys(parsed).length === 0)
    ) {
      return {
        ok: false,
        code: "invalidXml",
        message: "XML document has no root element",
        location: { line: 1, column: 1 },
        format: "xml",
      }
    }
    return {
      ok: true,
      value: normalizeToJsonTreeValue(parsed),
      detectedFormat: "xml",
      byteLength,
    }
  } catch (error) {
    if (error instanceof NormalizationLimitError) {
      return {
        ok: false,
        code: error.reason === "expansionLimit" ? "expansionTooLarge" : "invalidXml",
        message: error.message,
        location: null,
        format: "xml",
      }
    }
    return {
      ok: false,
      code: "invalidXml",
      message: error instanceof Error ? error.message : String(error),
      location: null,
      format: "xml",
    }
  }
}

export function detectGraphFormat(input: string, filenameHint?: string | null): DetectedGraphFormat {
  const fromName = formatFromFilename(filenameHint)
  if (fromName) return fromName

  const cleaned = input.replace(/^\uFEFF/, "").trim()
  if (!cleaned) return "json"

  if (cleaned.startsWith("<?xml") || (cleaned.startsWith("<") && !cleaned.startsWith("<<"))) {
    return "xml"
  }

  if (cleaned.startsWith("{") || cleaned.startsWith("[")) {
    try {
      JSON.parse(cleaned)
      return "json"
    } catch {
      try {
        const docs: unknown[] = []
        yaml.loadAll(cleaned, (doc) => {
          if (doc !== undefined) docs.push(doc)
        }, { schema: yaml.JSON_SCHEMA })
        if (docs.length > 0) return "yaml"
      } catch {
        return "json"
      }
    }
  }

  try {
    JSON.parse(cleaned)
    return "json"
  } catch {
    return "yaml"
  }
}

export function parseGraphInput(
  input: string,
  format: JsonGraphFormat = "auto",
  options: { filenameHint?: string | null; maxInputBytes?: number } = {},
): JsonGraphParseResult {
  const maxBytes = options.maxInputBytes ?? JSON_GRAPH_LIMITS.maxInputBytes
  const cleaned = input.replace(/^\uFEFF/, "")
  const byteLength = utf8ByteLength(cleaned)

  if (byteLength > maxBytes) {
    return {
      ok: false,
      code: "inputTooLarge",
      message: `Input exceeds maximum size of ${Math.round(maxBytes / (1024 * 1024))} MB`,
      location: null,
      format: format === "auto" ? detectGraphFormat(cleaned.slice(0, 2048), options.filenameHint) : format,
    }
  }

  const trimmed = cleaned.trim()
  if (!trimmed) {
    return {
      ok: false,
      code: "emptyInput",
      message: "Input is empty",
      location: null,
      format: format === "auto" ? formatFromFilename(options.filenameHint) ?? "json" : format,
    }
  }

  if (format === "json") return parseJsonInternal(cleaned, byteLength)
  if (format === "yaml") return parseYamlInternal(cleaned, byteLength)
  if (format === "xml") return parseXmlInternal(cleaned, byteLength)

  const hintFormat = formatFromFilename(options.filenameHint)
  if (hintFormat === "xml") return parseXmlInternal(cleaned, byteLength)
  if (hintFormat === "yaml") return parseYamlInternal(cleaned, byteLength)
  if (hintFormat === "json") return parseJsonInternal(cleaned, byteLength)

  if (trimmed.startsWith("<?xml") || (trimmed.startsWith("<") && !trimmed.startsWith("<<"))) {
    return parseXmlInternal(cleaned, byteLength)
  }

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const asJson = parseJsonInternal(cleaned, byteLength)
    if (asJson.ok) return asJson
    const asYaml = parseYamlInternal(cleaned, byteLength)
    if (asYaml.ok) return asYaml
    return asJson
  }

  const asJson = parseJsonInternal(cleaned, byteLength)
  if (asJson.ok) return asJson
  return parseYamlInternal(cleaned, byteLength)
}

function getValueType(value: JsonTreeValue): GraphValueType {
  if (value === null) return "null"
  if (Array.isArray(value)) return "array"
  if (typeof value === "object") return "object"
  return typeof value as Exclude<GraphValueType, "object" | "array" | "null">
}

function isContainerValue(value: JsonTreeValue): value is JsonTreeValue[] | Record<string, JsonTreeValue> {
  return value !== null && typeof value === "object"
}

export function formatScalarPreview(value: string | number | boolean | null, maxChars = 42): string {
  if (value === null) return "null"
  if (typeof value === "boolean" || typeof value === "number") return String(value)
  const compact = value.replace(/\r?\n/g, "\\n")
  if (compact.length <= maxChars) return `"${compact}"`
  return `"${compact.slice(0, Math.max(1, maxChars - 1))}…"`
}

function estimateNodeSize(
  label: string,
  kind: JsonGraphNode["kind"],
  rows: readonly GraphPropertyRow[],
  hiddenRowCount: number,
  childCount: number,
): AutoLayoutNodeSize {
  const headerText = `${label} ${kind === "array" ? `[${rows.length + childCount}]` : kind === "object" ? `{${rows.length + childCount}}` : ""}`
  let maxChars = headerText.length + 6
  for (const row of rows) {
    const lineLen = row.key.length + row.displayValue.length + 3
    if (lineLen > maxChars) maxChars = lineLen
  }
  const width = Math.min(340, Math.max(210, Math.round(maxChars * 7.2 + 52)))

  const headerHeight = 36
  if (rows.length === 0) {
    const bodyHeight = childCount > 0 ? 8 : 30
    return { width, height: headerHeight + bodyHeight }
  }
  const rowsHeight = rows.length * 25 + 12 + (hiddenRowCount > 0 ? 22 : 0)
  return { width, height: headerHeight + rowsHeight }
}

export function buildJsonGraphModel(
  rootValue: JsonTreeValue,
  options: { maxIndexNodes?: number; maxDepth?: number; maxRowsPerNode?: number } = {},
): JsonGraphModel {
  const maxIndexNodes = options.maxIndexNodes ?? JSON_GRAPH_LIMITS.maxIndexNodes
  const maxDepth = options.maxDepth ?? JSON_GRAPH_LIMITS.maxDepth
  const maxRowsPerNode = options.maxRowsPerNode ?? JSON_GRAPH_LIMITS.maxRowsPerNode

  const nodesById = new Map<string, JsonGraphNode>()
  const orderedNodeIds: string[] = []
  let totalProperties = 0
  let maxDepthObserved = 0
  let truncatedByIndexLimit = false
  let truncatedByDepthLimit = false

  interface QueueItem {
    id: string
    parentId: string | null
    label: string
    edgeLabel: string
    depth: number
    jsonPath: string
    jsonPointer: string
    value: JsonTreeValue
  }

  const rootId = ""
  const queue: QueueItem[] = [
    {
      id: rootId,
      parentId: null,
      label: "$",
      edgeLabel: "$",
      depth: 0,
      jsonPath: "$",
      jsonPointer: "",
      value: rootValue,
    },
  ]

  let cursor = 0
  while (cursor < queue.length) {
    const current = queue[cursor++]
    const valueType = getValueType(current.value)
    const rows: GraphPropertyRow[] = []
    let allRowCount = 0
    const childNodeIds: string[] = []
    let entryCount = 0

    if (current.depth > maxDepthObserved) maxDepthObserved = current.depth

    if (valueType === "object" || valueType === "array") {
      const isArray = valueType === "array"
      const keys = isArray
        ? (current.value as JsonTreeValue[]).map((_, index) => String(index))
        : Object.keys(current.value as Record<string, JsonTreeValue>)
      entryCount = keys.length

      for (const key of keys) {
        const childValue = isArray
          ? (current.value as JsonTreeValue[])[Number(key)]
          : (current.value as Record<string, JsonTreeValue>)[key]
        const childPointer = appendJsonPointer(current.jsonPointer, key)
        const childPath = appendJsonPath(current.jsonPath, key, isArray)

        if (isContainerValue(childValue)) {
          if (current.depth + 1 > maxDepth) {
            truncatedByDepthLimit = true
            continue
          }
          if (queue.length >= maxIndexNodes) {
            truncatedByIndexLimit = true
            continue
          }
          const edgeLabel = isArray ? `[${key}]` : key
          childNodeIds.push(childPointer)
          queue.push({
            id: childPointer,
            parentId: current.id,
            label: edgeLabel,
            edgeLabel,
            depth: current.depth + 1,
            jsonPath: childPath,
            jsonPointer: childPointer,
            value: childValue,
          })
        } else {
          allRowCount += 1
          totalProperties += 1
          if (rows.length < maxRowsPerNode) {
            rows.push({
              id: childPointer,
              key: isArray ? `[${key}]` : key,
              isArrayItem: isArray,
              valueType: getValueType(childValue) as Exclude<GraphValueType, "object" | "array">,
              rawValue: childValue,
              displayValue: formatScalarPreview(childValue),
              jsonPath: childPath,
              jsonPointer: childPointer,
            })
          }
        }
      }
    } else {
      allRowCount = 1
      totalProperties += 1
      rows.push({
        id: `${current.id}#value`,
        key: "value",
        isArrayItem: false,
        valueType,
        rawValue: current.value as string | number | boolean | null,
        displayValue: formatScalarPreview(current.value as string | number | boolean | null),
        jsonPath: current.jsonPath,
        jsonPointer: current.jsonPointer,
      })
    }

    const hiddenRowCount = Math.max(0, allRowCount - rows.length)
    const kind: JsonGraphNode["kind"] =
      valueType === "object" ? "object" : valueType === "array" ? "array" : "primitive"

    const node: JsonGraphNode = {
      id: current.id,
      parentId: current.parentId,
      label: current.label,
      edgeLabel: current.edgeLabel,
      kind,
      valueType,
      depth: current.depth,
      entryCount,
      rows,
      allRowCount,
      hiddenRowCount,
      childNodeIds,
      descendantNodeCount: 0,
      jsonPath: current.jsonPath,
      jsonPointer: current.jsonPointer,
      rawValue: current.value,
      size: estimateNodeSize(current.label, kind, rows, hiddenRowCount, childNodeIds.length),
    }

    nodesById.set(node.id, node)
    orderedNodeIds.push(node.id)
  }

  // Bottom-up descendant count in reverse BFS order (children always appear after parents).
  for (let i = orderedNodeIds.length - 1; i >= 0; i -= 1) {
    const node = nodesById.get(orderedNodeIds[i])!
    let count = 0
    for (const childId of node.childNodeIds) {
      const child = nodesById.get(childId)
      if (child) count += 1 + child.descendantNodeCount
    }
    node.descendantNodeCount = count
  }

  return {
    rootId,
    nodesById,
    orderedNodeIds,
    totalNodes: orderedNodeIds.length,
    totalProperties,
    maxDepthObserved,
    truncatedByIndexLimit,
    truncatedByDepthLimit,
  }
}

export function computeInitialCollapsedIds(
  model: JsonGraphModel,
  maxVisibleNodes: number = JSON_GRAPH_LIMITS.maxVisibleNodes,
): { collapsedIds: Set<string>; autoCollapsed: boolean } {
  if (model.totalNodes <= maxVisibleNodes) {
    return { collapsedIds: new Set(), autoCollapsed: false }
  }

  const visible = new Set<string>([model.rootId])
  const collapsedIds = new Set<string>()
  const queue: string[] = [model.rootId]
  let cursor = 0

  while (cursor < queue.length) {
    const id = queue[cursor++]
    const node = model.nodesById.get(id)
    if (!node || node.childNodeIds.length === 0) continue

    if (visible.size + node.childNodeIds.length <= maxVisibleNodes) {
      for (const childId of node.childNodeIds) {
        visible.add(childId)
        queue.push(childId)
      }
    } else {
      collapsedIds.add(id)
    }
  }

  return { collapsedIds, autoCollapsed: true }
}

export function computeDepthCollapsedIds(model: JsonGraphModel, maxDepth: number): Set<string> {
  const collapsedIds = new Set<string>()
  for (const id of model.orderedNodeIds) {
    const node = model.nodesById.get(id)!
    if (node.depth >= maxDepth && node.childNodeIds.length > 0) {
      collapsedIds.add(id)
    }
  }
  return collapsedIds
}

export function getAncestorIds(model: JsonGraphModel, nodeId: string): string[] {
  const ancestors: string[] = []
  let current = model.nodesById.get(nodeId)
  while (current && current.parentId !== null) {
    ancestors.push(current.parentId)
    current = model.nodesById.get(current.parentId)
  }
  return ancestors
}

/**
 * Uncollapses `requiredOpenIds` and all of their ancestors while keeping total visible nodes
 * within `maxVisibleNodes`. When expanding would exceed the budget, unrelated open sibling
 * branches (deepest first) are folded to free capacity so on-demand expansion and search
 * focus always succeed within the DOM node budget.
 */
export function ensureNodesExpandedWithinBudget(
  model: JsonGraphModel,
  currentCollapsedIds: ReadonlySet<string>,
  requiredOpenIds: ReadonlyArray<string>,
  maxVisibleNodes: number = JSON_GRAPH_LIMITS.maxVisibleNodes,
): Set<string> {
  const protectedOpen = new Set<string>()
  for (const id of requiredOpenIds) {
    if (!model.nodesById.has(id)) continue
    protectedOpen.add(id)
    for (const ancestorId of getAncestorIds(model, id)) {
      protectedOpen.add(ancestorId)
    }
  }

  const nextCollapsed = new Set<string>(currentCollapsedIds)
  for (const id of protectedOpen) {
    nextCollapsed.delete(id)
  }

  // Simulate visibility under nextCollapsed (without budget truncation) to see if we must fold siblings.
  const visibleSet = new Set<string>()
  const visibleChildrenOf = new Map<string, string[]>()
  const openCandidates: string[] = []

  const queue: string[] = [model.rootId]
  visibleSet.add(model.rootId)
  let cursor = 0

  while (cursor < queue.length) {
    const id = queue[cursor++]
    const node = model.nodesById.get(id)
    if (!node || node.childNodeIds.length === 0 || nextCollapsed.has(id)) {
      visibleChildrenOf.set(id, [])
      continue
    }

    const activeChildren: string[] = []
    for (const childId of node.childNodeIds) {
      if (model.nodesById.has(childId) && !visibleSet.has(childId)) {
        visibleSet.add(childId)
        queue.push(childId)
        activeChildren.push(childId)
      }
    }
    visibleChildrenOf.set(id, activeChildren)
    if (activeChildren.length > 0 && !protectedOpen.has(id)) {
      openCandidates.push(id)
    }
  }

  if (visibleSet.size <= maxVisibleNodes) {
    return nextCollapsed
  }

  // Fold deepest unrelated open branches first so shallow structure stays intact.
  openCandidates.sort((a, b) => {
    const depthDiff = (model.nodesById.get(b)?.depth ?? 0) - (model.nodesById.get(a)?.depth ?? 0)
    return depthDiff
  })

  for (const candidateId of openCandidates) {
    if (visibleSet.size <= maxVisibleNodes) break
    if (!visibleSet.has(candidateId) || nextCollapsed.has(candidateId)) continue

    nextCollapsed.add(candidateId)

    // Remove all currently visible descendants of candidateId from visibleSet.
    const pruneStack = [...(visibleChildrenOf.get(candidateId) ?? [])]
    while (pruneStack.length > 0) {
      const descId = pruneStack.pop()!
      if (!visibleSet.delete(descId)) continue
      const grandChildren = visibleChildrenOf.get(descId)
      if (grandChildren) {
        for (const gc of grandChildren) pruneStack.push(gc)
      }
    }
  }

  return nextCollapsed
}

export function searchJsonGraph(model: JsonGraphModel, query: string): GraphSearchMatch[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []

  const matches: GraphSearchMatch[] = []
  for (const id of model.orderedNodeIds) {
    const node = model.nodesById.get(id)!
    const matchedHeader =
      node.label.toLowerCase().includes(needle) || node.edgeLabel.toLowerCase().includes(needle)
    const matchedPath =
      node.jsonPath.toLowerCase().includes(needle) || node.jsonPointer.toLowerCase().includes(needle)

    const matchedRowIds: string[] = []
    for (const row of node.rows) {
      const keyHit = row.key.toLowerCase().includes(needle)
      const valHit = String(row.rawValue).toLowerCase().includes(needle)
      const rowPathHit =
        row.jsonPath.toLowerCase().includes(needle) || row.jsonPointer.toLowerCase().includes(needle)
      if (keyHit || valHit || rowPathHit) {
        matchedRowIds.push(row.id)
      }
    }

    let matchedHiddenRow = false
    if (node.hiddenRowCount > 0 && isContainerValue(node.rawValue)) {
      if (Array.isArray(node.rawValue)) {
        for (let i = 0; i < node.rawValue.length; i += 1) {
          const item = node.rawValue[i]
          if (isContainerValue(item)) continue
          if (`[${i}]`.includes(needle) || String(item).toLowerCase().includes(needle)) {
            matchedHiddenRow = true
            break
          }
        }
      } else {
        for (const [k, v] of Object.entries(node.rawValue)) {
          if (isContainerValue(v)) continue
          if (k.toLowerCase().includes(needle) || String(v).toLowerCase().includes(needle)) {
            matchedHiddenRow = true
            break
          }
        }
      }
    }

    if (matchedHeader || matchedPath || matchedRowIds.length > 0 || matchedHiddenRow) {
      matches.push({
        nodeId: id,
        matchedRowIds,
        matchedHeader,
        matchedPath,
        matchedHiddenRow,
      })
    }
  }

  return matches
}

export function layoutVisibleJsonGraph(
  model: JsonGraphModel,
  collapsedIds: ReadonlySet<string>,
  direction: GraphLayoutDirection,
  options: {
    maxVisibleNodes?: number
    padding?: number
    horizontalGap?: number
    verticalGap?: number
  } = {},
): LaidOutGraph {
  const maxVisibleNodes = options.maxVisibleNodes ?? JSON_GRAPH_LIMITS.maxVisibleNodes
  const padding = options.padding ?? 40
  const horizontalGap = options.horizontalGap ?? (direction === "LR" ? 96 : 36)
  const verticalGap = options.verticalGap ?? (direction === "LR" ? 28 : 76)

  // BFS visibility selection respecting both user collapsedIds and hard maxVisibleNodes budget.
  const visibleChildrenMap = new Map<string, string[]>()
  const visibleOrder: string[] = []
  const effectiveCollapsed = new Set<string>()
  const budgetCollapsed = new Set<string>()
  let budgetExceeded = false

  const queue: string[] = [model.rootId]
  const queued = new Set<string>([model.rootId])
  let cursor = 0

  while (cursor < queue.length) {
    const id = queue[cursor++]
    const node = model.nodesById.get(id)
    if (!node) continue
    visibleOrder.push(id)

    if (node.childNodeIds.length === 0) {
      visibleChildrenMap.set(id, [])
      continue
    }

    if (collapsedIds.has(id)) {
      effectiveCollapsed.add(id)
      visibleChildrenMap.set(id, [])
      continue
    }

    if (queued.size + node.childNodeIds.length > maxVisibleNodes) {
      effectiveCollapsed.add(id)
      budgetCollapsed.add(id)
      budgetExceeded = true
      visibleChildrenMap.set(id, [])
      continue
    }

    const activeChildren: string[] = []
    for (const childId of node.childNodeIds) {
      if (model.nodesById.has(childId) && !queued.has(childId)) {
        queued.add(childId)
        queue.push(childId)
        activeChildren.push(childId)
      }
    }
    visibleChildrenMap.set(id, activeChildren)
  }

  // Compute max width (LR) or max height (TB) per depth so adjacent depth layers never overlap.
  const depthPrimaryExtent = new Map<number, number>()
  for (const id of visibleOrder) {
    const node = model.nodesById.get(id)!
    const extent = direction === "LR" ? node.size.width : node.size.height
    const prev = depthPrimaryExtent.get(node.depth) ?? 0
    if (extent > prev) depthPrimaryExtent.set(node.depth, extent)
  }

  const maxDepth = Math.max(0, ...depthPrimaryExtent.keys())
  const primaryOffsetByDepth = new Map<number, number>()
  let currentPrimary = padding
  const primaryGap = direction === "LR" ? horizontalGap : verticalGap
  const secondaryGap = direction === "LR" ? verticalGap : horizontalGap

  for (let d = 0; d <= maxDepth; d += 1) {
    primaryOffsetByDepth.set(d, currentPrimary)
    currentPrimary += (depthPrimaryExtent.get(d) ?? 0) + primaryGap
  }

  // Compute subtree secondary spans bottom-up (post-order via reverse BFS order).
  const subtreeSpan = new Map<string, number>()
  const childrenSpan = new Map<string, number>()

  for (let i = visibleOrder.length - 1; i >= 0; i -= 1) {
    const id = visibleOrder[i]
    const node = model.nodesById.get(id)!
    const ownSpan = direction === "LR" ? node.size.height : node.size.width
    const children = visibleChildrenMap.get(id) ?? []

    if (children.length === 0) {
      childrenSpan.set(id, 0)
      subtreeSpan.set(id, ownSpan)
    } else {
      let sum = 0
      for (let c = 0; c < children.length; c += 1) {
        sum += subtreeSpan.get(children[c]) ?? 0
        if (c > 0) sum += secondaryGap
      }
      childrenSpan.set(id, sum)
      subtreeSpan.set(id, Math.max(ownSpan, sum))
    }
  }

  // Assign deterministic non-overlapping coordinates top-down.
  const positions = new Map<string, { x: number; y: number }>()
  const stack: Array<{ id: string; bandStart: number }> = [{ id: model.rootId, bandStart: padding }]

  while (stack.length > 0) {
    const { id, bandStart } = stack.pop()!
    const node = model.nodesById.get(id)!
    const span = subtreeSpan.get(id) ?? (direction === "LR" ? node.size.height : node.size.width)
    const ownSpan = direction === "LR" ? node.size.height : node.size.width
    const primary = primaryOffsetByDepth.get(node.depth) ?? padding
    const secondary = Math.round(bandStart + (span - ownSpan) / 2)

    if (direction === "LR") {
      positions.set(id, { x: Math.round(primary), y: secondary })
    } else {
      positions.set(id, { x: secondary, y: Math.round(primary) })
    }

    const children = visibleChildrenMap.get(id) ?? []
    if (children.length > 0) {
      const cSpan = childrenSpan.get(id) ?? 0
      let childStart = bandStart + (span - cSpan) / 2
      // Push in reverse so first child is popped first (deterministic order).
      const childStarts: Array<{ id: string; bandStart: number }> = []
      for (const childId of children) {
        childStarts.push({ id: childId, bandStart: childStart })
        childStart += (subtreeSpan.get(childId) ?? 0) + secondaryGap
      }
      for (let i = childStarts.length - 1; i >= 0; i -= 1) {
        stack.push(childStarts[i])
      }
    }
  }

  const nodes: LaidOutGraphNode[] = []
  const nodesById = new Map<string, LaidOutGraphNode>()
  const edges: LaidOutGraphEdge[] = []
  let maxX = padding
  let maxY = padding

  for (const id of visibleOrder) {
    const node = model.nodesById.get(id)!
    const pos = positions.get(id) ?? { x: padding, y: padding }
    const isCollapsed = effectiveCollapsed.has(id)
    const collapsedByBudget = budgetCollapsed.has(id)
    const laidOut: LaidOutGraphNode = {
      node,
      x: pos.x,
      y: pos.y,
      width: node.size.width,
      height: node.size.height,
      isCollapsed,
      collapsedHiddenCount: isCollapsed ? node.descendantNodeCount : 0,
      collapsedByBudget,
    }
    nodes.push(laidOut)
    nodesById.set(id, laidOut)

    if (pos.x + node.size.width > maxX) maxX = pos.x + node.size.width
    if (pos.y + node.size.height > maxY) maxY = pos.y + node.size.height

    const children = visibleChildrenMap.get(id) ?? []
    for (const childId of children) {
      const childNode = model.nodesById.get(childId)
      if (!childNode) continue
      edges.push({
        id: `${id}->${childId}`,
        source: id,
        target: childId,
        label: childNode.edgeLabel,
      })
    }
  }

  let hiddenByBudgetCount = 0
  for (const id of budgetCollapsed) {
    hiddenByBudgetCount += model.nodesById.get(id)?.descendantNodeCount ?? 0
  }

  return {
    direction,
    nodes,
    nodesById,
    edges,
    bounds: {
      width: Math.max(320, Math.round(maxX + padding)),
      height: Math.max(200, Math.round(maxY + padding)),
    },
    visibleNodeCount: nodes.length,
    totalNodeCount: model.totalNodes,
    budgetExceeded,
    hiddenByBudgetCount,
  }
}

export const DEFAULT_GRAPH_SVG_THEME: GraphSvgTheme = {
  background: "#f8faf8",
  surface: "#ffffff",
  surfaceHeader: "#eef2ee",
  border: "#c4ccc4",
  borderHighlight: "#2f6b4f",
  textPrimary: "#191c1a",
  textSecondary: "#525c54",
  badgeBg: "#d8eee2",
  badgeText: "#15432e",
  edgeStroke: "#737d75",
  edgeLabelBg: "#eef2ee",
  edgeLabelText: "#191c1a",
  typeString: "#2f6b4f",
  typeNumber: "#2c5d8f",
  typeBoolean: "#7c4d9b",
  typeNull: "#757c76",
  collapsedBg: "#e0e7df",
  collapsedText: "#233529",
}

export function resolveGraphSvgTheme(element?: Element | null): GraphSvgTheme {
  if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") {
    return { ...DEFAULT_GRAPH_SVG_THEME }
  }
  const target = element ?? document.documentElement
  const styles = window.getComputedStyle(target)
  const readVar = (name: string, fallback: string) => {
    const value = styles.getPropertyValue(name).trim()
    return value || fallback
  }

  return {
    background: readVar("--md-sys-color-surface", DEFAULT_GRAPH_SVG_THEME.background),
    surface: readVar("--md-sys-color-surface-container-lowest", readVar("--md-sys-color-surface-container", DEFAULT_GRAPH_SVG_THEME.surface)),
    surfaceHeader: readVar("--md-sys-color-surface-container-high", DEFAULT_GRAPH_SVG_THEME.surfaceHeader),
    border: readVar("--md-sys-color-outline-variant", DEFAULT_GRAPH_SVG_THEME.border),
    borderHighlight: readVar("--md-sys-color-primary", DEFAULT_GRAPH_SVG_THEME.borderHighlight),
    textPrimary: readVar("--md-sys-color-on-surface", DEFAULT_GRAPH_SVG_THEME.textPrimary),
    textSecondary: readVar("--md-sys-color-on-surface-variant", DEFAULT_GRAPH_SVG_THEME.textSecondary),
    badgeBg: readVar("--md-sys-color-primary-container", DEFAULT_GRAPH_SVG_THEME.badgeBg),
    badgeText: readVar("--md-sys-color-on-primary-container", DEFAULT_GRAPH_SVG_THEME.badgeText),
    edgeStroke: readVar("--md-sys-color-outline", DEFAULT_GRAPH_SVG_THEME.edgeStroke),
    edgeLabelBg: readVar("--md-sys-color-surface-container-high", DEFAULT_GRAPH_SVG_THEME.edgeLabelBg),
    edgeLabelText: readVar("--md-sys-color-on-surface", DEFAULT_GRAPH_SVG_THEME.edgeLabelText),
    typeString: readVar("--md-sys-color-primary", DEFAULT_GRAPH_SVG_THEME.typeString),
    typeNumber: readVar("--md-sys-color-secondary", DEFAULT_GRAPH_SVG_THEME.typeNumber),
    typeBoolean: readVar("--md-sys-color-tertiary", DEFAULT_GRAPH_SVG_THEME.typeBoolean),
    typeNull: readVar("--md-sys-color-on-surface-variant", DEFAULT_GRAPH_SVG_THEME.typeNull),
    collapsedBg: readVar("--md-sys-color-secondary-container", DEFAULT_GRAPH_SVG_THEME.collapsedBg),
    collapsedText: readVar("--md-sys-color-on-secondary-container", DEFAULT_GRAPH_SVG_THEME.collapsedText),
  }
}

export function escapeXmlText(value: string): string {
  return value
    // Strip XML 1.0 illegal control characters while preserving tab/lf/cr.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

function truncateSvgLabel(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value
  return `${value.slice(0, Math.max(1, maxChars - 1))}…`
}

function colorForRowType(type: GraphPropertyRow["valueType"], theme: GraphSvgTheme): string {
  switch (type) {
    case "string":
      return theme.typeString
    case "number":
      return theme.typeNumber
    case "boolean":
      return theme.typeBoolean
    case "null":
      return theme.typeNull
  }
}

export function exportGraphToSvg(
  layout: LaidOutGraph,
  theme: GraphSvgTheme = DEFAULT_GRAPH_SVG_THEME,
  options: { highlightedNodeIds?: ReadonlySet<string> } = {},
): string {
  const { width, height } = layout.bounds
  const highlighted = options.highlightedNodeIds
  const fontMono = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
  const fontSans = "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"

  const parts: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="JSON Graph">`,
    `<rect x="0" y="0" width="${width}" height="${height}" fill="${escapeXmlText(theme.background)}" />`,
    `<g id="edges">`,
  ]

  for (const edge of layout.edges) {
    const src = layout.nodesById.get(edge.source)
    const dst = layout.nodesById.get(edge.target)
    if (!src || !dst) continue

    let pathD: string
    let labelX: number
    let labelY: number

    if (layout.direction === "LR") {
      const sx = src.x + src.width
      const sy = src.y + src.height / 2
      const tx = dst.x
      const ty = dst.y + dst.height / 2
      const midX = (sx + tx) / 2
      pathD = `M ${sx} ${sy} C ${midX} ${sy}, ${midX} ${ty}, ${tx} ${ty}`
      const t = 0.62
      const inv = 1 - t
      labelX = inv * inv * inv * sx + 3 * inv * inv * t * midX + 3 * inv * t * t * midX + t * t * t * tx
      labelY = inv * inv * inv * sy + 3 * inv * inv * t * sy + 3 * inv * t * t * ty + t * t * t * ty
    } else {
      const sx = src.x + src.width / 2
      const sy = src.y + src.height
      const tx = dst.x + dst.width / 2
      const ty = dst.y
      const midY = (sy + ty) / 2
      pathD = `M ${sx} ${sy} C ${sx} ${midY}, ${tx} ${midY}, ${tx} ${ty}`
      const t = 0.62
      const inv = 1 - t
      labelX = inv * inv * inv * sx + 3 * inv * inv * t * sx + 3 * inv * t * t * tx + t * t * t * tx
      labelY = inv * inv * inv * sy + 3 * inv * inv * t * midY + 3 * inv * t * t * midY + t * t * t * ty
    }

    const labelText = truncateSvgLabel(edge.label, 22)
    const pillWidth = Math.max(28, Math.round(labelText.length * 6.8 + 14))
    const pillHeight = 20

    parts.push(
      `<path d="${pathD}" fill="none" stroke="${escapeXmlText(theme.edgeStroke)}" stroke-width="1.6" stroke-opacity="0.72" />`,
      `<rect x="${Math.round(labelX - pillWidth / 2)}" y="${Math.round(labelY - pillHeight / 2)}" width="${pillWidth}" height="${pillHeight}" rx="6" fill="${escapeXmlText(theme.edgeLabelBg)}" stroke="${escapeXmlText(theme.border)}" stroke-width="1" />`,
      `<text x="${Math.round(labelX)}" y="${Math.round(labelY + 4)}" text-anchor="middle" font-family="${fontMono}" font-size="11" fill="${escapeXmlText(theme.edgeLabelText)}">${escapeXmlText(labelText)}</text>`,
    )
  }

  parts.push(`</g>`, `<g id="nodes">`)

  for (const item of layout.nodes) {
    const { node, x, y, width: w, height: h, isCollapsed, collapsedHiddenCount } = item
    const isHit = highlighted?.has(node.id) ?? false
    const strokeColor = isHit ? theme.borderHighlight : theme.border
    const strokeWidth = isHit ? 2.2 : 1.2
    const badgeLabel =
      node.kind === "array"
        ? `[${node.entryCount}]`
        : node.kind === "object"
          ? `{${node.entryCount}}`
          : node.valueType

    const maxHeaderChars = Math.max(8, Math.floor((w - 110) / 7.5))
    const headerTitle = truncateSvgLabel(node.label, maxHeaderChars)
    const badgeWidth = Math.max(30, badgeLabel.length * 6.8 + 12)
    const collapseBadgeText = isCollapsed ? `+${collapsedHiddenCount}` : ""
    const collapseWidth = isCollapsed ? Math.max(28, collapseBadgeText.length * 6.8 + 12) : 0

    parts.push(
      `<g transform="translate(${x}, ${y})">`,
      `<rect x="0" y="0" width="${w}" height="${h}" rx="12" fill="${escapeXmlText(theme.surface)}" stroke="${escapeXmlText(strokeColor)}" stroke-width="${strokeWidth}" />`,
      `<path d="M 12 0 H ${w - 12} Q ${w} 0 ${w} 12 V 36 H 0 V 12 Q 0 0 12 0 Z" fill="${escapeXmlText(theme.surfaceHeader)}" />`,
      `<line x1="0" y1="36" x2="${w}" y2="36" stroke="${escapeXmlText(theme.border)}" stroke-width="1" />`,
      `<text x="12" y="23" font-family="${fontSans}" font-size="12.5" font-weight="600" fill="${escapeXmlText(theme.textPrimary)}">${escapeXmlText(headerTitle)}</text>`,
      `<rect x="${w - badgeWidth - (isCollapsed ? collapseWidth + 14 : 10)}" y="8" width="${badgeWidth}" height="20" rx="6" fill="${escapeXmlText(theme.badgeBg)}" />`,
      `<text x="${w - badgeWidth / 2 - (isCollapsed ? collapseWidth + 14 : 10)}" y="22" text-anchor="middle" font-family="${fontMono}" font-size="10.5" font-weight="600" fill="${escapeXmlText(theme.badgeText)}">${escapeXmlText(badgeLabel)}</text>`,
    )

    if (isCollapsed) {
      parts.push(
        `<rect x="${w - collapseWidth - 8}" y="8" width="${collapseWidth}" height="20" rx="6" fill="${escapeXmlText(theme.collapsedBg)}" />`,
        `<text x="${w - collapseWidth / 2 - 8}" y="22" text-anchor="middle" font-family="${fontMono}" font-size="10.5" font-weight="600" fill="${escapeXmlText(theme.collapsedText)}">${escapeXmlText(collapseBadgeText)}</text>`,
      )
    }

    if (node.rows.length === 0 && node.childNodeIds.length === 0) {
      const emptyLabel = node.kind === "array" ? "[]" : "{}"
      parts.push(
        `<text x="12" y="56" font-family="${fontMono}" font-size="11.5" fill="${escapeXmlText(theme.textSecondary)}">${escapeXmlText(emptyLabel)}</text>`,
      )
    } else {
      const maxRowChars = Math.max(12, Math.floor((w - 28) / 7))
      node.rows.forEach((row, index) => {
        const rowY = 58 + index * 25
        const keyBudget = Math.min(row.key.length, Math.floor(maxRowChars * 0.45))
        const keyLabel = truncateSvgLabel(row.key, Math.max(4, keyBudget))
        const valueBudget = Math.max(6, maxRowChars - keyLabel.length - 2)
        const valueLabel = truncateSvgLabel(row.displayValue, valueBudget)
        const valueColor = colorForRowType(row.valueType, theme)

        parts.push(
          `<text x="12" y="${rowY}" font-family="${fontMono}" font-size="11.5" fill="${escapeXmlText(theme.textSecondary)}">${escapeXmlText(keyLabel)}:</text>`,
          `<text x="${w - 12}" y="${rowY}" text-anchor="end" font-family="${fontMono}" font-size="11.5" fill="${escapeXmlText(valueColor)}">${escapeXmlText(valueLabel)}</text>`,
        )
      })

      if (node.hiddenRowCount > 0) {
        const footerY = 58 + node.rows.length * 25
        parts.push(
          `<text x="12" y="${footerY}" font-family="${fontSans}" font-size="11" fill="${escapeXmlText(theme.textSecondary)}">+${node.hiddenRowCount} more</text>`,
        )
      }
    }

    parts.push(`</g>`)
  }

  parts.push(`</g>`, `</svg>`)
  return parts.join("\n")
}

export function planPngExportDimensions(
  svgWidth: number,
  svgHeight: number,
  desiredScale = 2,
  limits: { maxDimension?: number; maxPixels?: number } = {},
): PngExportPlan {
  const maxDimension = limits.maxDimension ?? JSON_GRAPH_LIMITS.maxExportDimension
  const maxPixels = limits.maxPixels ?? JSON_GRAPH_LIMITS.maxExportPixels
  const safeW = Math.max(1, svgWidth)
  const safeH = Math.max(1, svgHeight)

  let scale = Math.max(0.25, desiredScale)
  if (safeW * scale > maxDimension) {
    scale = Math.min(scale, maxDimension / safeW)
  }
  if (safeH * scale > maxDimension) {
    scale = Math.min(scale, maxDimension / safeH)
  }
  if (safeW * scale * safeH * scale > maxPixels) {
    scale = Math.min(scale, Math.sqrt(maxPixels / (safeW * safeH)))
  }

  const width = Math.max(1, Math.floor(safeW * scale))
  const height = Math.max(1, Math.floor(safeH * scale))
  const downscaled = scale < desiredScale - 1e-4

  return {
    width,
    height,
    effectiveScale: Number(scale.toFixed(3)),
    downscaled,
  }
}

export function formatParsedValueForExport(value: JsonTreeValue): string {
  return JSON.stringify(value, null, 2)
}
