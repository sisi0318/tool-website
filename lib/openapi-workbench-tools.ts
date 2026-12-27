import yaml from "js-yaml"
import {
  dereference,
  toJson,
  toYaml,
  upgrade,
  validate,
  type ErrorObject,
} from "@scalar/openapi-parser"
import { jsonErrorLocation } from "./text-location"

export type OpenApiFeatureMode = "validate" | "upgrade" | "endpoints"
export type OpenApiDocFormat = "yaml" | "json"
export type OpenApiSampleId = "swagger2-petstore" | "openapi31-orders"
export type OpenApiSpecFamily =
  | "swagger-2.0"
  | "openapi-3.0"
  | "openapi-3.1"
  | "openapi-3.2"
  | "unknown"

export type OpenApiHttpMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "HEAD"
  | "OPTIONS"
  | "TRACE"

export type OpenApiWorkbenchErrorCode =
  | "emptyInput"
  | "inputTooLarge"
  | "outputTooLarge"
  | "invalidFileType"
  | "notTextFile"
  | "parseError"
  | "yamlAliasBomb"
  | "notObjectRoot"
  | "upgradeFailed"
  | "dereferenceFailed"
  | "validationFailed"

export const OPENAPI_WORKBENCH_LIMITS = {
  maxInputBytes: 10 * 1024 * 1024, // 10 MB
  maxOutputBytes: 20 * 1024 * 1024, // 20 MB
  maxYamlAliases: 256,
  maxYamlExpansionBudget: 50_000,
  maxParsedNodes: 100_000,
  maxSerializedNodes: 150_000,
  maxNestingDepth: 64,
  maxSampleDepth: 6,
  maxEndpointsDisplay: 500,
} as const

export const ALLOWED_OPENAPI_EXTENSIONS = new Set(["yaml", "yml", "json", "txt"])

export const ALLOWED_OPENAPI_MIMES = new Set([
  "application/json",
  "text/json",
  "application/yaml",
  "application/x-yaml",
  "text/yaml",
  "text/x-yaml",
  "application/vnd.oai.openapi",
  "application/vnd.oai.openapi+json",
  "text/plain",
])

const HTTP_METHOD_KEYS: readonly Lowercase<OpenApiHttpMethod>[] = [
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
  "trace",
]

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"])

export class OpenApiWorkbenchError extends Error {
  readonly code: OpenApiWorkbenchErrorCode
  readonly detail: string
  readonly line?: number
  readonly column?: number

  constructor(
    code: OpenApiWorkbenchErrorCode,
    detail = "",
    location?: { line?: number; column?: number },
  ) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = "OpenApiWorkbenchError"
    this.code = code
    this.detail = detail
    this.line = location?.line
    this.column = location?.column
  }
}

export interface ParsedOpenApiDocument {
  document: Record<string, unknown>
  format: OpenApiDocFormat
  rawBytes: number
  specVersion: string
  specFamily: OpenApiSpecFamily
}

export interface OpenApiValidationIssue {
  path: string
  message: string
  code?: string
  line?: number
  column?: number
}

export interface OpenApiContractSummary {
  title: string
  apiVersion: string
  description: string
  specVersion: string
  specFamily: OpenApiSpecFamily
  serversCount: number
  servers: string[]
  tagsCount: number
  tags: string[]
  pathsCount: number
  operationsCount: number
  methodCounts: Partial<Record<OpenApiHttpMethod, number>>
  schemasCount: number
  securitySchemesCount: number
}

export interface OpenApiValidationResult {
  valid: boolean
  specVersion: string
  specFamily: OpenApiSpecFamily
  format: OpenApiDocFormat
  rawBytes: number
  summary: OpenApiContractSummary
  errors: OpenApiValidationIssue[]
}

export type UpgradeChangeKey =
  | "serversConverted"
  | "definitionsMoved"
  | "securityMoved"
  | "requestBodiesConverted"
  | "responsesConverted"
  | "jsonSchemaAligned"
  | "alreadyLatest"

export interface UpgradeChangeItem {
  key: UpgradeChangeKey
  count?: number
}

export interface OpenApiUpgradeResult {
  beforeVersion: string
  beforeFamily: OpenApiSpecFamily
  afterVersion: string
  afterFamily: OpenApiSpecFamily
  wasUpgraded: boolean
  changes: UpgradeChangeItem[]
  sanitizedDocument: Record<string, unknown>
  outputText: string
  outputFormat: OpenApiDocFormat
  outputBytes: number
}

export interface OpenApiDereferenceResult {
  specVersion: string
  specFamily: OpenApiSpecFamily
  refsFound: number
  refsResolved: number
  circularRefsHandled: number
  circularPaths: string[]
  errors: OpenApiValidationIssue[]
  sanitizedDocument: Record<string, unknown>
  outputText: string
  outputFormat: OpenApiDocFormat
  outputBytes: number
}

export interface OpenApiEndpointParameter {
  name: string
  in: string
  required: boolean
  type: string
  description: string
  example: string
}

export interface OpenApiEndpointRequestBody {
  required: boolean
  contentType: string
  description: string
  exampleJson: string
}

export interface OpenApiEndpointResponse {
  status: string
  description: string
  contentType: string
  exampleJson: string
}

export interface OpenApiEndpointItem {
  id: string
  method: OpenApiHttpMethod
  path: string
  operationId: string
  summary: string
  description: string
  deprecated: boolean
  tags: string[]
  parameters: OpenApiEndpointParameter[]
  requestBody: OpenApiEndpointRequestBody | null
  responses: OpenApiEndpointResponse[]
  securitySchemes: string[]
  authHeaderHint: { name: string; value: string } | null
  curlCommand: string
}

export interface OpenApiEndpointsCatalog {
  specVersion: string
  specFamily: OpenApiSpecFamily
  title: string
  servers: string[]
  tags: string[]
  totalCount: number
  truncated: boolean
  endpoints: OpenApiEndpointItem[]
}

export interface OpenApiSampleSpec {
  id: OpenApiSampleId
  filename: string
  format: OpenApiDocFormat
  content: string
}

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function resolveOpenApiFeature(feature: string | undefined): OpenApiFeatureMode | null {
  if (!feature) return null
  const normalized = feature.trim().toLowerCase()
  if (
    normalized === "validate" ||
    normalized === "validator" ||
    normalized === "check" ||
    normalized === "convert" ||
    normalized === "format"
  ) {
    return "validate"
  }
  if (
    normalized === "upgrade" ||
    normalized === "migrate" ||
    normalized === "dereference" ||
    normalized === "deref" ||
    normalized === "3.1"
  ) {
    return "upgrade"
  }
  if (
    normalized === "endpoints" ||
    normalized === "explorer" ||
    normalized === "routes" ||
    normalized === "curl" ||
    normalized === "api"
  ) {
    return "endpoints"
  }
  return null
}

function normalizeMime(type: string | undefined): string {
  if (!type) return ""
  return type.split(";")[0]?.trim().toLowerCase() ?? ""
}

function extractExtension(name: string): string {
  const base = name.trim().toLowerCase()
  const dot = base.lastIndexOf(".")
  if (dot <= 0 || dot === base.length - 1) return ""
  return base.slice(dot + 1)
}

/**
 * Strictly validates an uploaded OpenAPI file.
 * If an explicit MIME type (other than empty or application/octet-stream) is provided,
 * it MUST be in ALLOWED_OPENAPI_MIMES and cannot be bypassed via a spoofed `.yaml`/`.json` extension.
 */
export function validateOpenApiFile(file: {
  name: string
  size: number
  type?: string
}): void {
  if (!file || typeof file.size !== "number" || file.size <= 0) {
    throw new OpenApiWorkbenchError("emptyInput")
  }
  if (file.size > OPENAPI_WORKBENCH_LIMITS.maxInputBytes) {
    throw new OpenApiWorkbenchError(
      "inputTooLarge",
      `${formatByteSize(file.size)} > ${formatByteSize(OPENAPI_WORKBENCH_LIMITS.maxInputBytes)}`,
    )
  }

  const mime = normalizeMime(file.type)
  if (mime !== "" && mime !== "application/octet-stream") {
    if (!ALLOWED_OPENAPI_MIMES.has(mime)) {
      throw new OpenApiWorkbenchError("invalidFileType", mime)
    }
    return
  }

  const ext = extractExtension(file.name)
  if (!ALLOWED_OPENAPI_EXTENSIONS.has(ext)) {
    throw new OpenApiWorkbenchError("invalidFileType", ext || file.name)
  }
}

/**
 * Strictly validates a raw Blob or File coming through cross-tool transfer (`useIncomingInput`).
 * Raw Blobs (non-File) must carry an explicit allowed OpenAPI/YAML/JSON/text MIME and bounded non-zero size.
 */
export function validateIncomingOpenApiBlob(blob: Blob): void {
  if (blob instanceof File) {
    validateOpenApiFile(blob)
    return
  }
  if (blob.size <= 0) {
    throw new OpenApiWorkbenchError("emptyInput")
  }
  if (blob.size > OPENAPI_WORKBENCH_LIMITS.maxInputBytes) {
    throw new OpenApiWorkbenchError(
      "inputTooLarge",
      `${formatByteSize(blob.size)} > ${formatByteSize(OPENAPI_WORKBENCH_LIMITS.maxInputBytes)}`,
    )
  }
  const mime = normalizeMime(blob.type)
  if (!mime || !ALLOWED_OPENAPI_MIMES.has(mime)) {
    throw new OpenApiWorkbenchError("invalidFileType", mime || "unknown")
  }
}

export function validateOpenApiInputText(text: string): string {
  if (!text || !text.trim()) {
    throw new OpenApiWorkbenchError("emptyInput")
  }
  const bytes = utf8ByteLength(text)
  if (bytes > OPENAPI_WORKBENCH_LIMITS.maxInputBytes) {
    throw new OpenApiWorkbenchError(
      "inputTooLarge",
      `${formatByteSize(bytes)} > ${formatByteSize(OPENAPI_WORKBENCH_LIMITS.maxInputBytes)}`,
    )
  }
  return text
}

export function detectDocumentFormat(text: string): OpenApiDocFormat {
  const trimmed = text.trimStart()
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return "json"
  }
  return "yaml"
}

/**
 * Strips single/double quoted string interiors and comments from a YAML line
 * so anchor (&name) and alias (*name) scanning avoids false positives inside descriptions/examples.
 */
function stripYamlStringsAndComments(line: string): string {
  let out = ""
  let quote: "'" | '"' | null = null
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (quote !== null) {
      if (quote === '"' && ch === "\\") {
        i += 1
        continue
      }
      if (quote === "'" && ch === "'" && line[i + 1] === "'") {
        i += 1
        continue
      }
      if (ch === quote) {
        quote = null
      }
      out += " "
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      out += " "
      continue
    }
    if (ch === "#" && (i === 0 || /\s/.test(line[i - 1] ?? ""))) {
      break
    }
    out += ch
  }
  return out
}

/**
 * Pre-parse YAML Billion Laughs / alias bomb detector.
 * Evaluates anchor-to-alias expansion multipliers and total alias count before js-yaml loads the document.
 */
export function guardAgainstYamlAliasBomb(text: string): void {
  const lines = text.split(/\r?\n/)
  const anchorWeights = new Map<string, number>()
  let totalAliases = 0
  let totalExpandedEstimate = 0
  let activeAnchor: { name: string; indent: number } | null = null
  let blockScalarIndent: number | null = null

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const rawLine = lines[lineIdx] ?? ""
    if (!rawLine.trim()) continue

    const indent = rawLine.length - rawLine.trimStart().length

    // Skip lines inside literal/folded block scalars (|, >)
    if (blockScalarIndent !== null) {
      if (indent > blockScalarIndent) {
        continue
      }
      blockScalarIndent = null
    }

    const cleaned = stripYamlStringsAndComments(rawLine)

    // Detect start of block scalar header (e.g. `description: |` or `summary: >-`)
    if (/:\s*[|>][+-]?\d*\s*$/.test(cleaned) || /^-\s+[|>][+-]?\d*\s*$/.test(cleaned.trim())) {
      blockScalarIndent = indent
    }

    if (activeAnchor !== null && indent <= activeAnchor.indent) {
      activeAnchor = null
    }

    let lineAnchorName: string | null = null
    const tokenRegex = /(?:^|[\s:[,{])([&*])([A-Za-z0-9_-]+)/g
    let match: RegExpExecArray | null
    while ((match = tokenRegex.exec(cleaned)) !== null) {
      const sigil = match[1]
      const tokenName = match[2]
      if (!tokenName) continue

      if (sigil === "&") {
        lineAnchorName = tokenName
        if (!anchorWeights.has(tokenName)) {
          anchorWeights.set(tokenName, 1)
        }
        activeAnchor = { name: tokenName, indent }
        continue
      }

      const aliasName = tokenName
      totalAliases += 1
      if (totalAliases > OPENAPI_WORKBENCH_LIMITS.maxYamlAliases) {
        throw new OpenApiWorkbenchError(
          "yamlAliasBomb",
          `Aliases exceed limit (${OPENAPI_WORKBENCH_LIMITS.maxYamlAliases})`,
          { line: lineIdx + 1 },
        )
      }

      const refWeight = anchorWeights.get(aliasName) ?? 1
      totalExpandedEstimate += refWeight
      if (totalExpandedEstimate > OPENAPI_WORKBENCH_LIMITS.maxYamlExpansionBudget) {
        throw new OpenApiWorkbenchError(
          "yamlAliasBomb",
          `Expanded YAML alias budget exceeded (${OPENAPI_WORKBENCH_LIMITS.maxYamlExpansionBudget})`,
          { line: lineIdx + 1 },
        )
      }

      const targetAnchor = lineAnchorName ?? activeAnchor?.name ?? null
      if (targetAnchor) {
        if (targetAnchor === aliasName) {
          throw new OpenApiWorkbenchError(
            "yamlAliasBomb",
            `Self-referencing YAML alias *${aliasName}`,
            { line: lineIdx + 1 },
          )
        }
        const nextWeight = (anchorWeights.get(targetAnchor) ?? 1) + refWeight
        anchorWeights.set(targetAnchor, nextWeight)
        if (nextWeight > OPENAPI_WORKBENCH_LIMITS.maxYamlExpansionBudget) {
          throw new OpenApiWorkbenchError(
            "yamlAliasBomb",
            `Exponential YAML alias expansion at &${targetAnchor}`,
            { line: lineIdx + 1 },
          )
        }
      }
    }
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Post-parse bounded deep clone with ancestor WeakSet cycle guard and visited node budget.
 * Catches both cyclic YAML aliases and exponential DAG expansion before downstream processing.
 */
function cloneAndBoundDocument(
  root: unknown,
  maxNodes: number = OPENAPI_WORKBENCH_LIMITS.maxParsedNodes,
): unknown {
  let visited = 0
  const ancestors = new WeakSet<object>()

  const walk = (value: unknown, depth: number): unknown => {
    visited += 1
    if (visited > maxNodes) {
      throw new OpenApiWorkbenchError(
        "yamlAliasBomb",
        `Parsed document exceeded node budget (${maxNodes})`,
      )
    }
    if (depth > OPENAPI_WORKBENCH_LIMITS.maxNestingDepth) {
      throw new OpenApiWorkbenchError(
        "yamlAliasBomb",
        `Document nesting exceeded ${OPENAPI_WORKBENCH_LIMITS.maxNestingDepth} levels`,
      )
    }
    if (value === null || typeof value !== "object") {
      return value
    }
    if (ancestors.has(value)) {
      throw new OpenApiWorkbenchError("yamlAliasBomb", "Circular YAML reference detected")
    }
    ancestors.add(value)
    try {
      if (Array.isArray(value)) {
        const result: unknown[] = new Array(value.length)
        for (let i = 0; i < value.length; i += 1) {
          result[i] = walk(value[i], depth + 1)
        }
        return result
      }
      const out: Record<string, unknown> = {}
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        if (FORBIDDEN_KEYS.has(key)) continue
        out[key] = walk(child, depth + 1)
      }
      return out
    } finally {
      ancestors.delete(value)
    }
  }

  return walk(root, 0)
}

export function detectSpecVersionInfo(doc: Record<string, unknown>): {
  specVersion: string
  specFamily: OpenApiSpecFamily
} {
  if (typeof doc.swagger === "string" && doc.swagger.trim()) {
    const ver = doc.swagger.trim()
    if (ver === "2.0" || ver.startsWith("2.")) {
      return { specVersion: `Swagger ${ver}`, specFamily: "swagger-2.0" }
    }
    return { specVersion: `Swagger ${ver}`, specFamily: "unknown" }
  }
  if (typeof doc.openapi === "string" && doc.openapi.trim()) {
    const ver = doc.openapi.trim()
    if (ver.startsWith("3.0")) {
      return { specVersion: `OpenAPI ${ver}`, specFamily: "openapi-3.0" }
    }
    if (ver.startsWith("3.1")) {
      return { specVersion: `OpenAPI ${ver}`, specFamily: "openapi-3.1" }
    }
    if (ver.startsWith("3.2")) {
      return { specVersion: `OpenAPI ${ver}`, specFamily: "openapi-3.2" }
    }
    return { specVersion: `OpenAPI ${ver}`, specFamily: "unknown" }
  }
  return { specVersion: "Unknown", specFamily: "unknown" }
}

/**
 * Parses an OpenAPI JSON or YAML string safely in memory with size + YAML alias bomb guards.
 */
export function parseOpenApiDocument(text: string): ParsedOpenApiDocument {
  validateOpenApiInputText(text)
  const rawBytes = utf8ByteLength(text)
  const format = detectDocumentFormat(text)
  let rawParsed: unknown

  if (format === "json") {
    try {
      rawParsed = JSON.parse(text)
    } catch (cause) {
      const loc = jsonErrorLocation(text, cause)
      throw new OpenApiWorkbenchError(
        "parseError",
        cause instanceof Error ? cause.message : String(cause),
        loc ? { line: loc.line, column: loc.column } : undefined,
      )
    }
  } else {
    guardAgainstYamlAliasBomb(text)
    try {
      rawParsed = yaml.load(text, { schema: yaml.CORE_SCHEMA })
    } catch (cause) {
      const yamlErr = cause as {
        reason?: string
        message?: string
        mark?: { line?: number; column?: number }
      }
      const line =
        typeof yamlErr?.mark?.line === "number" ? yamlErr.mark.line + 1 : undefined
      const column =
        typeof yamlErr?.mark?.column === "number" ? yamlErr.mark.column + 1 : undefined
      throw new OpenApiWorkbenchError(
        "parseError",
        yamlErr?.reason || yamlErr?.message || String(cause),
        line !== undefined ? { line, column } : undefined,
      )
    }
  }

  if (!isPlainRecord(rawParsed)) {
    throw new OpenApiWorkbenchError("notObjectRoot")
  }

  const bounded = cloneAndBoundDocument(rawParsed) as Record<string, unknown>
  const { specVersion, specFamily } = detectSpecVersionInfo(bounded)
  return {
    document: bounded,
    format,
    rawBytes,
    specVersion,
    specFamily,
  }
}

export interface SanitizeCircularResult {
  value: Record<string, unknown>
  circularRefsHandled: number
  circularPaths: string[]
}

/**
 * Replaces circular JS object edges (such as those produced by dereference() on recursive $ref schemas)
 * with a safe JSON/YAML-serializable `[Circular $ref]` marker so JSON.stringify / toJson / toYaml never throws.
 */
export function sanitizeCircularForSerialization(
  root: Record<string, unknown>,
  maxNodes: number = OPENAPI_WORKBENCH_LIMITS.maxSerializedNodes,
): SanitizeCircularResult {
  const ancestors = new WeakSet<object>()
  let circularRefsHandled = 0
  const circularPaths: string[] = []
  let visited = 0

  const walk = (node: unknown, pathParts: string[], depth: number): unknown => {
    visited += 1
    if (visited > maxNodes) {
      return "[Truncated: Node limit exceeded]"
    }
    if (depth > OPENAPI_WORKBENCH_LIMITS.maxNestingDepth) {
      return "[Truncated: Max depth reached]"
    }
    if (node === null || typeof node !== "object") {
      return node
    }
    if (ancestors.has(node)) {
      circularRefsHandled += 1
      const pointer = pathParts.length > 0 ? `#/${pathParts.join("/")}` : "#"
      if (circularPaths.length < 30) {
        circularPaths.push(pointer)
      }
      return { $circularRef: `[Circular $ref: ${pointer}]` }
    }
    ancestors.add(node)
    try {
      if (Array.isArray(node)) {
        return node.map((item, idx) => walk(item, [...pathParts, String(idx)], depth + 1))
      }
      const out: Record<string, unknown> = {}
      for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
        if (FORBIDDEN_KEYS.has(key)) continue
        const escaped = key.replace(/~/g, "~0").replace(/\//g, "~1")
        out[key] = walk(child, [...pathParts, escaped], depth + 1)
      }
      return out
    } finally {
      ancestors.delete(node)
    }
  }

  const sanitized = walk(root, [], 0)
  return {
    value: isPlainRecord(sanitized) ? sanitized : {},
    circularRefsHandled,
    circularPaths,
  }
}

/**
 * Serializes a sanitized OpenAPI document to formatted JSON or YAML using @scalar/openapi-parser's
 * in-memory `toJson` / `toYaml`, guarded against circular structures and maxOutputBytes.
 */
export function serializeOpenApiDocument(
  doc: Record<string, unknown>,
  targetFormat: OpenApiDocFormat,
): { text: string; bytes: number; circularRefsHandled: number } {
  const { value: safeDoc, circularRefsHandled } = sanitizeCircularForSerialization(doc)
  const text = targetFormat === "json" ? toJson(safeDoc) : toYaml(safeDoc)
  const bytes = utf8ByteLength(text)
  if (bytes > OPENAPI_WORKBENCH_LIMITS.maxOutputBytes) {
    throw new OpenApiWorkbenchError(
      "outputTooLarge",
      `${formatByteSize(bytes)} > ${formatByteSize(OPENAPI_WORKBENCH_LIMITS.maxOutputBytes)}`,
    )
  }
  return { text, bytes, circularRefsHandled }
}

/**
 * Converts a raw OpenAPI YAML/JSON string into formatted YAML or JSON.
 */
export function convertOpenApiFormat(
  text: string,
  targetFormat: OpenApiDocFormat,
): { text: string; bytes: number; format: OpenApiDocFormat } {
  const parsed = parseOpenApiDocument(text)
  const serialized = serializeOpenApiDocument(parsed.document, targetFormat)
  return {
    text: serialized.text,
    bytes: serialized.bytes,
    format: targetFormat,
  }
}

function unescapePointerSegment(segment: string): string {
  return segment.replace(/~1/g, "/").replace(/~0/g, "~")
}

function normalizeErrorPath(path: string | string[] | undefined): {
  displayPath: string
  segments: string[]
} {
  if (!path) {
    return { displayPath: "/", segments: [] }
  }
  if (Array.isArray(path)) {
    const segments = path.map((s) => String(s))
    const displayPath =
      segments.length === 0
        ? "/"
        : `/${segments.map((s) => s.replace(/~/g, "~0").replace(/\//g, "~1")).join("/")}`
    return { displayPath, segments }
  }
  const trimmed = path.trim()
  if (!trimmed || trimmed === "/") {
    return { displayPath: "/", segments: [] }
  }
  const clean = trimmed.startsWith("#/")
    ? trimmed.slice(2)
    : trimmed.startsWith("/")
      ? trimmed.slice(1)
      : trimmed
  const segments = clean.split("/").filter(Boolean).map(unescapePointerSegment)
  return { displayPath: trimmed.startsWith("/") ? trimmed : `/${clean}`, segments }
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/**
 * Best-effort source line locator for JSON Pointer / path segments inside YAML or JSON source text.
 */
export function locatePathInSource(
  rawText: string,
  segments: string[],
): { line: number; column: number } | undefined {
  if (segments.length === 0) return undefined
  const lines = rawText.split(/\r?\n/)
  let searchStart = 0
  let lastMatched: { line: number; column: number } | undefined

  for (const segment of segments) {
    if (/^\d+$/.test(segment)) continue
    const escaped = escapeRegExp(segment)
    const jsonKeyPattern = new RegExp(`"${escaped}"\\s*:`)
    const yamlKeyPattern = new RegExp(`^\\s*['"]?${escaped}['"]?\\s*:`)
    let found = false
    for (let i = searchStart; i < lines.length; i += 1) {
      const lineText = lines[i] ?? ""
      const m = jsonKeyPattern.exec(lineText) ?? yamlKeyPattern.exec(lineText)
      if (m) {
        const col = lineText.indexOf(segment)
        lastMatched = { line: i + 1, column: col >= 0 ? col + 1 : 1 }
        searchStart = i + 1
        found = true
        break
      }
    }
    if (!found) break
  }

  return lastMatched
}

function normalizeValidationErrors(
  errors: ErrorObject[] | undefined,
  rawText: string,
): OpenApiValidationIssue[] {
  if (!errors || errors.length === 0) return []
  return errors.map((err) => {
    const { displayPath, segments } = normalizeErrorPath(err.path)
    const location = locatePathInSource(rawText, segments)
    return {
      path: displayPath,
      message: err.message || "Validation error",
      code: err.code ? String(err.code) : undefined,
      line: location?.line,
      column: location?.column,
    }
  })
}

function extractServersFromDocument(doc: Record<string, unknown>): string[] {
  if (Array.isArray(doc.servers)) {
    const urls: string[] = []
    for (const item of doc.servers) {
      if (!isPlainRecord(item) || typeof item.url !== "string" || !item.url.trim()) continue
      let url = item.url.trim()
      if (isPlainRecord(item.variables)) {
        for (const [varName, varDef] of Object.entries(item.variables)) {
          if (isPlainRecord(varDef) && typeof varDef.default === "string") {
            url = url.replace(new RegExp(`\\{${escapeRegExp(varName)}\\}`, "g"), varDef.default)
          }
        }
      }
      urls.push(url)
    }
    return urls
  }

  // Swagger 2.0 host / basePath / schemes
  if (typeof doc.host === "string" && doc.host.trim()) {
    const host = doc.host.trim()
    const basePath =
      typeof doc.basePath === "string" && doc.basePath.trim()
        ? doc.basePath.trim().startsWith("/")
          ? doc.basePath.trim()
          : `/${doc.basePath.trim()}`
        : ""
    const schemes =
      Array.isArray(doc.schemes) && doc.schemes.length > 0
        ? doc.schemes.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        : ["https"]
    return schemes.map((scheme) => `${scheme}://${host}${basePath}`)
  }

  return []
}

export function extractContractSummary(doc: Record<string, unknown>): OpenApiContractSummary {
  const { specVersion, specFamily } = detectSpecVersionInfo(doc)
  const info = isPlainRecord(doc.info) ? doc.info : {}
  const title = typeof info.title === "string" && info.title.trim() ? info.title.trim() : "Untitled API"
  const apiVersion = typeof info.version === "string" ? info.version.trim() : ""
  const description = typeof info.description === "string" ? info.description.trim() : ""

  const servers = extractServersFromDocument(doc)

  const tagSet = new Set<string>()
  if (Array.isArray(doc.tags)) {
    for (const tag of doc.tags) {
      if (isPlainRecord(tag) && typeof tag.name === "string" && tag.name.trim()) {
        tagSet.add(tag.name.trim())
      }
    }
  }

  const pathsObj = isPlainRecord(doc.paths) ? doc.paths : {}
  const pathKeys = Object.keys(pathsObj).filter((k) => !k.startsWith("x-"))
  let operationsCount = 0
  const methodCounts: Partial<Record<OpenApiHttpMethod, number>> = {}

  for (const pathKey of pathKeys) {
    const pathItem = pathsObj[pathKey]
    if (!isPlainRecord(pathItem)) continue
    for (const methodKey of HTTP_METHOD_KEYS) {
      const op = pathItem[methodKey]
      if (!isPlainRecord(op)) continue
      operationsCount += 1
      const upper = methodKey.toUpperCase() as OpenApiHttpMethod
      methodCounts[upper] = (methodCounts[upper] ?? 0) + 1
      if (Array.isArray(op.tags)) {
        for (const t of op.tags) {
          if (typeof t === "string" && t.trim()) {
            tagSet.add(t.trim())
          }
        }
      }
    }
  }

  let schemasCount = 0
  let securitySchemesCount = 0
  if (isPlainRecord(doc.components)) {
    if (isPlainRecord(doc.components.schemas)) {
      schemasCount = Object.keys(doc.components.schemas).length
    }
    if (isPlainRecord(doc.components.securitySchemes)) {
      securitySchemesCount = Object.keys(doc.components.securitySchemes).length
    }
  } else {
    if (isPlainRecord(doc.definitions)) {
      schemasCount = Object.keys(doc.definitions).length
    }
    if (isPlainRecord(doc.securityDefinitions)) {
      securitySchemesCount = Object.keys(doc.securityDefinitions).length
    }
  }

  const tags = Array.from(tagSet)

  return {
    title,
    apiVersion,
    description,
    specVersion,
    specFamily,
    serversCount: servers.length,
    servers,
    tagsCount: tags.length,
    tags,
    pathsCount: pathKeys.length,
    operationsCount,
    methodCounts,
    schemasCount,
    securitySchemesCount,
  }
}

/**
 * Mode 1: Validates an OpenAPI / Swagger document purely in memory using @scalar/openapi-parser.
 */
export async function validateOpenApiContract(text: string): Promise<OpenApiValidationResult> {
  const parsed = parseOpenApiDocument(text)
  const summary = extractContractSummary(parsed.document)
  const docClone = cloneAndBoundDocument(parsed.document) as Record<string, unknown>

  const result = await validate(docClone)
  const errors = normalizeValidationErrors(result.errors, text)

  return {
    valid: Boolean(result.valid) && errors.length === 0,
    specVersion: summary.specVersion,
    specFamily: summary.specFamily,
    format: parsed.format,
    rawBytes: parsed.rawBytes,
    summary,
    errors,
  }
}

function countBodyParams(doc: Record<string, unknown>): number {
  const paths = isPlainRecord(doc.paths) ? doc.paths : {}
  let count = 0
  for (const pathItem of Object.values(paths)) {
    if (!isPlainRecord(pathItem)) continue
    for (const methodKey of HTTP_METHOD_KEYS) {
      const op = pathItem[methodKey]
      if (!isPlainRecord(op) || !Array.isArray(op.parameters)) continue
      for (const param of op.parameters) {
        if (isPlainRecord(param) && (param.in === "body" || param.in === "formData")) {
          count += 1
        }
      }
    }
  }
  return count
}

function countRequestBodies(doc: Record<string, unknown>): number {
  const paths = isPlainRecord(doc.paths) ? doc.paths : {}
  let count = 0
  for (const pathItem of Object.values(paths)) {
    if (!isPlainRecord(pathItem)) continue
    for (const methodKey of HTTP_METHOD_KEYS) {
      const op = pathItem[methodKey]
      if (isPlainRecord(op) && isPlainRecord(op.requestBody)) {
        count += 1
      }
    }
  }
  return count
}

function countResponsesWithContent(doc: Record<string, unknown>): number {
  const paths = isPlainRecord(doc.paths) ? doc.paths : {}
  let count = 0
  for (const pathItem of Object.values(paths)) {
    if (!isPlainRecord(pathItem)) continue
    for (const methodKey of HTTP_METHOD_KEYS) {
      const op = pathItem[methodKey]
      if (!isPlainRecord(op) || !isPlainRecord(op.responses)) continue
      for (const resp of Object.values(op.responses)) {
        if (isPlainRecord(resp) && isPlainRecord(resp.content)) {
          count += 1
        }
      }
    }
  }
  return count
}

/**
 * Mode 2A: Losslessly upgrades Swagger 2.0 / OpenAPI 3.0.x documents to OpenAPI 3.1.1 in memory.
 */
export function upgradeOpenApiContract(
  text: string,
  outputFormat: OpenApiDocFormat = "yaml",
): OpenApiUpgradeResult {
  const parsed = parseOpenApiDocument(text)
  const beforeDoc = parsed.document
  const docClone = cloneAndBoundDocument(beforeDoc) as Record<string, unknown>

  const upgraded = upgrade(docClone)
  if (!upgraded.specification || !isPlainRecord(upgraded.specification)) {
    throw new OpenApiWorkbenchError(
      "upgradeFailed",
      `Unsupported or unrecognized document version (${parsed.specVersion})`,
    )
  }

  const afterDoc = upgraded.specification as Record<string, unknown>
  const afterInfo = detectSpecVersionInfo(afterDoc)

  const wasUpgraded = parsed.specFamily === "swagger-2.0" || parsed.specFamily === "openapi-3.0"
  const changes: UpgradeChangeItem[] = []

  if (!wasUpgraded) {
    changes.push({ key: "alreadyLatest" })
  } else {
    if (parsed.specFamily === "swagger-2.0") {
      const newServers = Array.isArray(afterDoc.servers) ? afterDoc.servers.length : 0
      if (newServers > 0 || typeof beforeDoc.host === "string") {
        changes.push({ key: "serversConverted", count: Math.max(1, newServers) })
      }
      const defCount = isPlainRecord(beforeDoc.definitions)
        ? Object.keys(beforeDoc.definitions).length
        : 0
      if (defCount > 0) {
        changes.push({ key: "definitionsMoved", count: defCount })
      }
      const secCount = isPlainRecord(beforeDoc.securityDefinitions)
        ? Object.keys(beforeDoc.securityDefinitions).length
        : 0
      if (secCount > 0) {
        changes.push({ key: "securityMoved", count: secCount })
      }
      const convertedBodies = Math.max(countBodyParams(beforeDoc), countRequestBodies(afterDoc))
      if (convertedBodies > 0) {
        changes.push({ key: "requestBodiesConverted", count: convertedBodies })
      }
      const convertedResponses = countResponsesWithContent(afterDoc)
      if (convertedResponses > 0) {
        changes.push({ key: "responsesConverted", count: convertedResponses })
      }
    }
    changes.push({ key: "jsonSchemaAligned" })
  }

  const { value: sanitizedDocument } = sanitizeCircularForSerialization(afterDoc)
  const serialized = serializeOpenApiDocument(sanitizedDocument, outputFormat)

  return {
    beforeVersion: parsed.specVersion,
    beforeFamily: parsed.specFamily,
    afterVersion: afterInfo.specVersion,
    afterFamily: afterInfo.specFamily,
    wasUpgraded,
    changes,
    sanitizedDocument,
    outputText: serialized.text,
    outputFormat,
    outputBytes: serialized.bytes,
  }
}

function countDollarRefs(root: unknown): number {
  let count = 0
  const visited = new WeakSet<object>()
  const walk = (node: unknown): void => {
    if (node === null || typeof node !== "object") return
    if (visited.has(node)) return
    visited.add(node)
    if (Array.isArray(node)) {
      for (const item of node) walk(item)
      return
    }
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === "$ref" && typeof v === "string") {
        count += 1
      } else {
        walk(v)
      }
    }
  }
  walk(root)
  return count
}

/**
 * Mode 2B: Dereferences internal `#/...` `$ref` pointers purely in memory, safely handling
 * circular `$ref` graphs without throwing `TypeError: Converting circular structure to JSON`.
 */
export function dereferenceOpenApiContract(
  text: string,
  outputFormat: OpenApiDocFormat = "yaml",
): OpenApiDereferenceResult {
  const parsed = parseOpenApiDocument(text)
  const refsFound = countDollarRefs(parsed.document)
  const docClone = cloneAndBoundDocument(parsed.document) as Record<string, unknown>

  let refsResolved = 0
  const derefResult = dereference(docClone, {
    onDereference: () => {
      refsResolved += 1
    },
  })

  const targetObj = derefResult.schema ?? derefResult.specification
  if (!targetObj || !isPlainRecord(targetObj)) {
    throw new OpenApiWorkbenchError("dereferenceFailed")
  }

  const {
    value: sanitizedDocument,
    circularRefsHandled,
    circularPaths,
  } = sanitizeCircularForSerialization(targetObj)
  const serialized = serializeOpenApiDocument(sanitizedDocument, outputFormat)
  const errors = normalizeValidationErrors(derefResult.errors, text)

  return {
    specVersion: parsed.specVersion,
    specFamily: parsed.specFamily,
    refsFound,
    refsResolved,
    circularRefsHandled,
    circularPaths,
    errors,
    sanitizedDocument,
    outputText: serialized.text,
    outputFormat,
    outputBytes: serialized.bytes,
  }
}

function resolveLocalPointer(
  root: Record<string, unknown>,
  ref: string,
): unknown {
  if (!ref.startsWith("#/")) return undefined
  const parts = ref.slice(2).split("/").map(unescapePointerSegment)
  let current: unknown = root
  for (const part of parts) {
    if (Array.isArray(current)) {
      const idx = Number(part)
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return undefined
      current = current[idx]
    } else if (isPlainRecord(current) && Object.prototype.hasOwnProperty.call(current, part)) {
      current = current[part]
    } else {
      return undefined
    }
  }
  return current
}

function resolveMaybeRef(
  root: Record<string, unknown>,
  node: unknown,
  seenRefs: Set<string> = new Set(),
): unknown {
  if (!isPlainRecord(node)) return node
  if (typeof node.$ref === "string" && node.$ref.startsWith("#/")) {
    if (seenRefs.has(node.$ref)) return undefined
    const nextSeen = new Set(seenRefs)
    nextSeen.add(node.$ref)
    const resolved = resolveLocalPointer(root, node.$ref)
    if (resolved === undefined) return node
    return resolveMaybeRef(root, resolved, nextSeen)
  }
  return node
}

function inferPrimarySchemaType(schema: Record<string, unknown>): string {
  if (typeof schema.type === "string") return schema.type
  if (Array.isArray(schema.type)) {
    const nonNull = schema.type.find((t): t is string => typeof t === "string" && t !== "null")
    if (nonNull) return nonNull
  }
  if (isPlainRecord(schema.properties)) return "object"
  if (schema.items !== undefined) return "array"
  return "string"
}

function synthesizeStringExample(schema: Record<string, unknown>, fieldName?: string): string {
  const format = typeof schema.format === "string" ? schema.format.toLowerCase() : ""
  if (format === "email") return "user@example.com"
  if (format === "uuid") return "550e8400-e29b-41d4-a716-446655440000"
  if (format === "date-time") return "2026-01-15T08:30:00Z"
  if (format === "date") return "2026-01-15"
  if (format === "uri" || format === "url") return "https://api.example.com/resource"
  if (format === "ipv4") return "192.0.2.1"
  if (format === "ipv6") return "2001:db8::1"
  if (format === "hostname") return "api.example.com"

  const lower = (fieldName ?? "").toLowerCase()
  if (lower.includes("email")) return "user@example.com"
  if (lower.includes("currency")) return "USD"
  if (lower.includes("status")) return "active"
  if (lower === "id" || lower.endsWith("id") || lower.endsWith("_id")) return "ord_10042"
  if (lower.includes("name")) return "sample-item"
  if (lower.includes("url") || lower.includes("link")) return "https://example.com"
  if (lower.includes("phone")) return "+1-555-0199"
  return "string"
}

/**
 * Synthesizes a realistic JSON example payload from an OpenAPI 2.0/3.0/3.1 schema,
 * safely resolving local `$ref`s with circular-reference and depth guards.
 */
export function synthesizeExampleFromSchema(
  schemaInput: unknown,
  rootDoc: Record<string, unknown>,
  fieldName?: string,
  depth = 0,
  seenRefs: Set<string> = new Set(),
): unknown {
  if (depth > OPENAPI_WORKBENCH_LIMITS.maxSampleDepth) {
    return "[Circular $ref]"
  }
  if (!isPlainRecord(schemaInput)) return undefined

  if (typeof schemaInput.$ref === "string") {
    const ref = schemaInput.$ref
    if (seenRefs.has(ref)) {
      return `[Circular $ref: ${ref}]`
    }
    const target = resolveLocalPointer(rootDoc, ref)
    if (!target) return {}
    const nextSeen = new Set(seenRefs)
    nextSeen.add(ref)
    return synthesizeExampleFromSchema(target, rootDoc, fieldName, depth + 1, nextSeen)
  }

  if (schemaInput.example !== undefined) return schemaInput.example
  if (Array.isArray(schemaInput.examples) && schemaInput.examples.length > 0) {
    return schemaInput.examples[0]
  }
  if (schemaInput.const !== undefined) return schemaInput.const
  if (schemaInput.default !== undefined) return schemaInput.default
  if (Array.isArray(schemaInput.enum) && schemaInput.enum.length > 0) {
    return schemaInput.enum[0]
  }

  if (Array.isArray(schemaInput.allOf) && schemaInput.allOf.length > 0) {
    const merged: Record<string, unknown> = {}
    for (const part of schemaInput.allOf) {
      const partExample = synthesizeExampleFromSchema(part, rootDoc, fieldName, depth + 1, seenRefs)
      if (isPlainRecord(partExample)) {
        Object.assign(merged, partExample)
      }
    }
    return merged
  }

  const branchList = Array.isArray(schemaInput.oneOf)
    ? schemaInput.oneOf
    : Array.isArray(schemaInput.anyOf)
      ? schemaInput.anyOf
      : null
  if (branchList && branchList.length > 0) {
    const chosen =
      branchList.find((branch) => !(isPlainRecord(branch) && branch.type === "null")) ??
      branchList[0]
    return synthesizeExampleFromSchema(chosen, rootDoc, fieldName, depth + 1, seenRefs)
  }

  const schemaType = inferPrimarySchemaType(schemaInput)
  switch (schemaType) {
    case "object": {
      const result: Record<string, unknown> = {}
      if (isPlainRecord(schemaInput.properties)) {
        for (const [propName, propSchema] of Object.entries(schemaInput.properties)) {
          if (FORBIDDEN_KEYS.has(propName)) continue
          result[propName] = synthesizeExampleFromSchema(
            propSchema,
            rootDoc,
            propName,
            depth + 1,
            seenRefs,
          )
        }
      } else if (isPlainRecord(schemaInput.additionalProperties)) {
        result.key = synthesizeExampleFromSchema(
          schemaInput.additionalProperties,
          rootDoc,
          "key",
          depth + 1,
          seenRefs,
        )
      }
      return result
    }
    case "array": {
      if (schemaInput.items !== undefined) {
        const item = synthesizeExampleFromSchema(
          schemaInput.items,
          rootDoc,
          fieldName,
          depth + 1,
          seenRefs,
        )
        return item === undefined ? [] : [item]
      }
      return []
    }
    case "integer": {
      if (typeof schemaInput.minimum === "number") return Math.ceil(schemaInput.minimum)
      return 1
    }
    case "number": {
      if (typeof schemaInput.minimum === "number") return schemaInput.minimum
      return 19.99
    }
    case "boolean":
      return true
    case "null":
      return null
    default:
      return synthesizeStringExample(schemaInput, fieldName)
  }
}

function singleQuoteShell(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

export function buildEndpointRequestUrl(
  baseUrl: string,
  endpoint: Pick<OpenApiEndpointItem, "path" | "parameters">,
): string {
  const cleanBase = (baseUrl || "https://api.example.com").replace(/\/+$/, "")
  let resolvedPath = endpoint.path.startsWith("/") ? endpoint.path : `/${endpoint.path}`

  for (const param of endpoint.parameters) {
    if (param.in === "path") {
      const replacement = encodeURIComponent(param.example || "123")
      resolvedPath = resolvedPath.replace(
        new RegExp(`\\{${escapeRegExp(param.name)}\\}`, "g"),
        replacement,
      )
    }
  }

  const queryParts: string[] = []
  for (const param of endpoint.parameters) {
    if (param.in === "query" && (param.required || queryParts.length < 3)) {
      queryParts.push(
        `${encodeURIComponent(param.name)}=${encodeURIComponent(param.example || "sample")}`,
      )
    }
  }

  const querySuffix = queryParts.length > 0 ? `?${queryParts.join("&")}` : ""
  return `${cleanBase}${resolvedPath}${querySuffix}`
}

/**
 * Generates a ready-to-run POSIX cURL command for a selected OpenAPI endpoint.
 */
export function generateEndpointCurl(
  endpoint: Pick<
    OpenApiEndpointItem,
    "method" | "path" | "parameters" | "requestBody" | "authHeaderHint"
  >,
  baseUrl: string,
): string {
  const fullUrl = buildEndpointRequestUrl(baseUrl, endpoint)
  const lines: string[] = [`curl -X ${endpoint.method} ${singleQuoteShell(fullUrl)}`]

  const headers: Array<[string, string]> = [["Accept", "application/json"]]
  if (endpoint.authHeaderHint) {
    headers.push([endpoint.authHeaderHint.name, endpoint.authHeaderHint.value])
  }
  for (const param of endpoint.parameters) {
    if (param.in === "header") {
      headers.push([param.name, param.example || "sample"])
    }
  }
  if (endpoint.requestBody) {
    headers.push(["Content-Type", endpoint.requestBody.contentType || "application/json"])
  }

  for (const [hName, hVal] of headers) {
    lines.push(`  -H ${singleQuoteShell(`${hName}: ${hVal}`)}`)
  }

  if (endpoint.requestBody?.exampleJson) {
    lines.push(`  -d ${singleQuoteShell(endpoint.requestBody.exampleJson)}`)
  }

  return lines.join(" \\\n")
}

function resolveAuthHeaderHint(
  doc: Record<string, unknown>,
  schemeNames: string[],
): { name: string; value: string } | null {
  if (schemeNames.length === 0) return null
  const securityDefs = isPlainRecord(doc.components) && isPlainRecord(doc.components.securitySchemes)
    ? doc.components.securitySchemes
    : isPlainRecord(doc.securityDefinitions)
      ? doc.securityDefinitions
      : null

  if (!securityDefs) {
    return { name: "Authorization", value: "Bearer <YOUR_TOKEN>" }
  }

  for (const name of schemeNames) {
    const scheme = resolveMaybeRef(doc, securityDefs[name])
    if (!isPlainRecord(scheme)) continue
    const type = typeof scheme.type === "string" ? scheme.type.toLowerCase() : ""
    if (type === "apikey") {
      if (scheme.in === "header" && typeof scheme.name === "string" && scheme.name.trim()) {
        return { name: scheme.name.trim(), value: "<YOUR_API_KEY>" }
      }
      return { name: "X-API-Key", value: "<YOUR_API_KEY>" }
    }
    if (type === "http") {
      const httpScheme = typeof scheme.scheme === "string" ? scheme.scheme.toLowerCase() : "bearer"
      if (httpScheme === "basic") {
        return { name: "Authorization", value: "Basic <BASE64_CREDENTIALS>" }
      }
      return { name: "Authorization", value: "Bearer <YOUR_TOKEN>" }
    }
    if (type === "oauth2" || type === "openidconnect") {
      return { name: "Authorization", value: "Bearer <YOUR_ACCESS_TOKEN>" }
    }
  }

  return { name: "Authorization", value: "Bearer <YOUR_TOKEN>" }
}

function extractSecuritySchemeNames(
  op: Record<string, unknown>,
  doc: Record<string, unknown>,
): string[] {
  const securityArr = Array.isArray(op.security)
    ? op.security
    : Array.isArray(doc.security)
      ? doc.security
      : []
  const names = new Set<string>()
  for (const entry of securityArr) {
    if (!isPlainRecord(entry)) continue
    for (const key of Object.keys(entry)) {
      names.add(key)
    }
  }
  return Array.from(names)
}

function extractExampleJsonFromMediaMap(
  mediaMap: Record<string, unknown>,
  rootDoc: Record<string, unknown>,
): { contentType: string; exampleJson: string } {
  const entries = Object.entries(mediaMap)
  const preferred =
    entries.find(([ct]) => ct.toLowerCase().includes("json")) ?? entries[0]
  if (!preferred) {
    return { contentType: "application/json", exampleJson: "" }
  }
  const [contentType, mediaObjRaw] = preferred
  const mediaObj = resolveMaybeRef(rootDoc, mediaObjRaw)
  if (!isPlainRecord(mediaObj)) {
    return { contentType, exampleJson: "" }
  }

  if (mediaObj.example !== undefined) {
    return { contentType, exampleJson: JSON.stringify(mediaObj.example, null, 2) }
  }
  if (isPlainRecord(mediaObj.examples)) {
    const firstEx = Object.values(mediaObj.examples)[0]
    const resolvedEx = resolveMaybeRef(rootDoc, firstEx)
    if (isPlainRecord(resolvedEx) && resolvedEx.value !== undefined) {
      return { contentType, exampleJson: JSON.stringify(resolvedEx.value, null, 2) }
    }
  }
  if (mediaObj.schema !== undefined) {
    const synthesized = synthesizeExampleFromSchema(mediaObj.schema, rootDoc)
    if (synthesized !== undefined) {
      return { contentType, exampleJson: JSON.stringify(synthesized, null, 2) }
    }
  }
  return { contentType, exampleJson: "" }
}

/**
 * Mode 3: Extracts searchable API endpoints catalog with synthesized JSON payloads & cURL commands.
 */
export function extractOpenApiEndpoints(text: string): OpenApiEndpointsCatalog {
  const parsed = parseOpenApiDocument(text)
  const doc = parsed.document
  const summary = extractContractSummary(doc)
  const servers =
    summary.servers.length > 0 ? summary.servers : ["https://api.example.com"]
  const defaultBaseUrl = servers[0] ?? "https://api.example.com"

  const pathsObj = isPlainRecord(doc.paths) ? doc.paths : {}
  const endpoints: OpenApiEndpointItem[] = []
  const tagSet = new Set<string>(summary.tags)
  let totalCount = 0

  for (const [pathKey, rawPathItem] of Object.entries(pathsObj)) {
    if (pathKey.startsWith("x-")) continue
    const pathItem = resolveMaybeRef(doc, rawPathItem)
    if (!isPlainRecord(pathItem)) continue

    const pathParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : []

    for (const methodKey of HTTP_METHOD_KEYS) {
      const op = pathItem[methodKey]
      if (!isPlainRecord(op)) continue

      totalCount += 1
      if (endpoints.length >= OPENAPI_WORKBENCH_LIMITS.maxEndpointsDisplay) {
        continue
      }

      const method = methodKey.toUpperCase() as OpenApiHttpMethod
      const opParams = Array.isArray(op.parameters) ? op.parameters : []

      // Merge path-level and operation-level parameters (operation overrides path by name+in)
      const mergedParamMap = new Map<string, Record<string, unknown>>()
      let swaggerBodyParam: Record<string, unknown> | null = null

      for (const rawParam of [...pathParams, ...opParams]) {
        const param = resolveMaybeRef(doc, rawParam)
        if (!isPlainRecord(param)) continue
        const pIn = typeof param.in === "string" ? param.in : ""
        const pName = typeof param.name === "string" ? param.name : ""
        if (pIn === "body") {
          swaggerBodyParam = param
          continue
        }
        if (!pName) continue
        mergedParamMap.set(`${pIn}:${pName}`, param)
      }

      const parameters: OpenApiEndpointParameter[] = Array.from(mergedParamMap.values()).map(
        (param) => {
          const schema = isPlainRecord(param.schema)
            ? (resolveMaybeRef(doc, param.schema) as Record<string, unknown>)
            : param
          const pType = isPlainRecord(schema) ? inferPrimarySchemaType(schema) : "string"
          let exVal: unknown = param.example ?? (isPlainRecord(schema) ? schema.example : undefined)
          if (exVal === undefined && isPlainRecord(schema)) {
            exVal = synthesizeExampleFromSchema(schema, doc, String(param.name ?? ""))
          }
          const exampleStr =
            exVal === undefined || exVal === null
              ? ""
              : typeof exVal === "object"
                ? JSON.stringify(exVal)
                : String(exVal)
          return {
            name: String(param.name ?? ""),
            in: String(param.in ?? "query"),
            required: Boolean(param.required || param.in === "path"),
            type: pType,
            description: typeof param.description === "string" ? param.description : "",
            example: exampleStr,
          }
        },
      )

      // Request body (OAS 3.x requestBody or Swagger 2.0 body param)
      let requestBody: OpenApiEndpointRequestBody | null = null
      if (op.requestBody !== undefined) {
        const rb = resolveMaybeRef(doc, op.requestBody)
        if (isPlainRecord(rb) && isPlainRecord(rb.content)) {
          const { contentType, exampleJson } = extractExampleJsonFromMediaMap(rb.content, doc)
          requestBody = {
            required: Boolean(rb.required),
            contentType,
            description: typeof rb.description === "string" ? rb.description : "",
            exampleJson,
          }
        }
      } else if (swaggerBodyParam) {
        const consumes = Array.isArray(op.consumes)
          ? op.consumes
          : Array.isArray(doc.consumes)
            ? doc.consumes
            : ["application/json"]
        const contentType =
          typeof consumes[0] === "string" ? consumes[0] : "application/json"
        const synthesized = swaggerBodyParam.schema
          ? synthesizeExampleFromSchema(swaggerBodyParam.schema, doc)
          : undefined
        requestBody = {
          required: Boolean(swaggerBodyParam.required),
          contentType,
          description:
            typeof swaggerBodyParam.description === "string"
              ? swaggerBodyParam.description
              : "",
          exampleJson: synthesized !== undefined ? JSON.stringify(synthesized, null, 2) : "",
        }
      }

      // Responses
      const responses: OpenApiEndpointResponse[] = []
      if (isPlainRecord(op.responses)) {
        for (const [status, rawResp] of Object.entries(op.responses)) {
          const resp = resolveMaybeRef(doc, rawResp)
          if (!isPlainRecord(resp)) continue
          let contentType = ""
          let exampleJson = ""
          if (isPlainRecord(resp.content)) {
            const extracted = extractExampleJsonFromMediaMap(resp.content, doc)
            contentType = extracted.contentType
            exampleJson = extracted.exampleJson
          } else if (resp.schema !== undefined) {
            const produces = Array.isArray(op.produces)
              ? op.produces
              : Array.isArray(doc.produces)
                ? doc.produces
                : ["application/json"]
            contentType = typeof produces[0] === "string" ? produces[0] : "application/json"
            const synthesized = synthesizeExampleFromSchema(resp.schema, doc)
            if (synthesized !== undefined) {
              exampleJson = JSON.stringify(synthesized, null, 2)
            }
          }
          responses.push({
            status,
            description: typeof resp.description === "string" ? resp.description : "",
            contentType,
            exampleJson,
          })
        }
      }

      const tags = Array.isArray(op.tags)
        ? op.tags.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
        : []
      for (const tag of tags) tagSet.add(tag)

      const securitySchemes = extractSecuritySchemeNames(op, doc)
      const authHeaderHint = resolveAuthHeaderHint(doc, securitySchemes)

      const baseEndpoint = {
        id: `${method}:${pathKey}`,
        method,
        path: pathKey,
        operationId: typeof op.operationId === "string" ? op.operationId : "",
        summary: typeof op.summary === "string" ? op.summary : "",
        description: typeof op.description === "string" ? op.description : "",
        deprecated: Boolean(op.deprecated),
        tags,
        parameters,
        requestBody,
        responses,
        securitySchemes,
        authHeaderHint,
      }

      endpoints.push({
        ...baseEndpoint,
        curlCommand: generateEndpointCurl(baseEndpoint, defaultBaseUrl),
      })
    }
  }

  return {
    specVersion: parsed.specVersion,
    specFamily: parsed.specFamily,
    title: summary.title,
    servers,
    tags: Array.from(tagSet),
    totalCount,
    truncated: totalCount > endpoints.length,
    endpoints,
  }
}

export const OPENAPI_WORKBENCH_SAMPLES: Record<OpenApiSampleId, OpenApiSampleSpec> = {
  "swagger2-petstore": {
    id: "swagger2-petstore",
    filename: "petstore-swagger-2.0.yaml",
    format: "yaml",
    content: `swagger: "2.0"
info:
  title: Petstore Legacy API
  version: 2.4.0
  description: Classic Swagger 2.0 specification ready for validation, 3.1 upgrade, and endpoint inspection.
host: api.petstore.example.com
basePath: /v2
schemes:
  - https
consumes:
  - application/json
produces:
  - application/json
tags:
  - name: pets
    description: Manage store pets
  - name: store
    description: Pet inventory and orders
securityDefinitions:
  apiKeyAuth:
    type: apiKey
    in: header
    name: X-API-Key
paths:
  /pets:
    get:
      tags:
        - pets
      summary: List available pets
      operationId: listPets
      parameters:
        - name: status
          in: query
          required: false
          type: string
          enum:
            - available
            - pending
            - sold
          default: available
          description: Filter pets by adoption status
        - name: limit
          in: query
          required: false
          type: integer
          default: 20
          description: Maximum number of records
      responses:
        "200":
          description: A paged list of pets
          schema:
            type: array
            items:
              $ref: "#/definitions/Pet"
    post:
      tags:
        - pets
      summary: Register a new pet
      operationId: createPet
      security:
        - apiKeyAuth: []
      parameters:
        - name: body
          in: body
          required: true
          description: Pet payload to add to the store
          schema:
            $ref: "#/definitions/NewPetInput"
      responses:
        "201":
          description: Pet created successfully
          schema:
            $ref: "#/definitions/Pet"
        "400":
          description: Invalid request payload
          schema:
            $ref: "#/definitions/ErrorResponse"
  /pets/{petId}:
    get:
      tags:
        - pets
      summary: Fetch a single pet by ID
      operationId: getPetById
      parameters:
        - name: petId
          in: path
          required: true
          type: string
          default: pet_4092
          description: Unique pet identifier
      responses:
        "200":
          description: Pet details
          schema:
            $ref: "#/definitions/Pet"
        "404":
          description: Pet not found
          schema:
            $ref: "#/definitions/ErrorResponse"
  /store/orders:
    post:
      tags:
        - store
      summary: Place an adoption order
      operationId: placeOrder
      security:
        - apiKeyAuth: []
      parameters:
        - name: body
          in: body
          required: true
          schema:
            $ref: "#/definitions/OrderRequest"
      responses:
        "201":
          description: Order confirmed
          schema:
            $ref: "#/definitions/OrderReceipt"
definitions:
  Category:
    type: object
    required:
      - id
      - name
    properties:
      id:
        type: integer
        example: 10
      name:
        type: string
        example: Dogs
  Pet:
    type: object
    required:
      - id
      - name
      - status
    properties:
      id:
        type: string
        example: pet_4092
      name:
        type: string
        example: Mochi
      status:
        type: string
        enum:
          - available
          - pending
          - sold
        example: available
      category:
        $ref: "#/definitions/Category"
      tags:
        type: array
        items:
          type: string
        example:
          - vaccinated
          - friendly
  NewPetInput:
    type: object
    required:
      - name
    properties:
      name:
        type: string
        example: Mochi
      status:
        type: string
        default: available
      category:
        $ref: "#/definitions/Category"
  OrderRequest:
    type: object
    required:
      - petId
      - quantity
    properties:
      petId:
        type: string
        example: pet_4092
      quantity:
        type: integer
        minimum: 1
        example: 1
      shipDate:
        type: string
        format: date-time
        example: "2026-06-15T10:30:00Z"
  OrderReceipt:
    type: object
    properties:
      orderId:
        type: string
        example: ord_90210
      petId:
        type: string
        example: pet_4092
      status:
        type: string
        example: approved
  ErrorResponse:
    type: object
    required:
      - code
      - message
    properties:
      code:
        type: string
        example: INVALID_INPUT
      message:
        type: string
        example: Pet name is required
`,
  },
  "openapi31-orders": {
    id: "openapi31-orders",
    filename: "cloud-orders-openapi-3.1.yaml",
    format: "yaml",
    content: `openapi: 3.1.0
info:
  title: Cloud Orders & Billing API
  version: 3.2.0
  summary: Modern OpenAPI 3.1 contract for SaaS order lifecycle and webhook subscriptions.
  description: Production API specification using JSON Schema 2020-12 semantics, Bearer auth, and typed payloads.
servers:
  - url: https://api.cloudorders.example.com/v3
    description: Production cluster
  - url: https://sandbox.cloudorders.example.com/v3
    description: Sandbox environment
tags:
  - name: Orders
    description: Create, inspect, and update customer orders
  - name: Customers
    description: Customer billing profiles
  - name: Webhooks
    description: Real-time event delivery endpoints
security:
  - bearerAuth: []
paths:
  /orders:
    get:
      tags:
        - Orders
      summary: Search customer orders
      operationId: searchOrders
      parameters:
        - name: status
          in: query
          required: false
          description: Filter by fulfillment status
          schema:
            type: string
            enum:
              - pending
              - paid
              - shipped
              - refunded
            example: paid
        - name: pageSize
          in: query
          required: false
          schema:
            type: integer
            minimum: 1
            maximum: 100
            default: 25
      responses:
        "200":
          description: Paginated orders response
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/OrderListResponse"
    post:
      tags:
        - Orders
      summary: Create a new order
      operationId: createOrder
      requestBody:
        required: true
        description: Order line items and billing metadata
        content:
          application/json:
            schema:
              $ref: "#/components/schemas/CreateOrderRequest"
      responses:
        "201":
          description: Order created
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/Order"
        "422":
          description: Validation error
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/ProblemDetails"
  /orders/{orderId}:
    parameters:
      - name: orderId
        in: path
        required: true
        description: Order identifier
        schema:
          type: string
          example: ord_2026_8841
    get:
      tags:
        - Orders
      summary: Get order details
      operationId: getOrder
      responses:
        "200":
          description: Order details
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/Order"
        "404":
          description: Order not found
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/ProblemDetails"
    patch:
      tags:
        - Orders
      summary: Update order status or metadata
      operationId: updateOrder
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: "#/components/schemas/UpdateOrderRequest"
      responses:
        "200":
          description: Updated order
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/Order"
    delete:
      tags:
        - Orders
      summary: Cancel an unpaid order
      operationId: cancelOrder
      responses:
        "204":
          description: Order cancelled
  /customers/{customerId}:
    get:
      tags:
        - Customers
      summary: Retrieve customer billing profile
      operationId: getCustomer
      parameters:
        - name: customerId
          in: path
          required: true
          schema:
            type: string
            example: cus_77192
      responses:
        "200":
          description: Customer profile
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/CustomerProfile"
  /webhooks/subscriptions:
    post:
      tags:
        - Webhooks
      summary: Register an order event webhook
      operationId: createWebhookSubscription
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: "#/components/schemas/WebhookSubscriptionInput"
      responses:
        "201":
          description: Webhook subscription active
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/WebhookSubscription"
components:
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
      bearerFormat: JWT
  schemas:
    LineItem:
      type: object
      required:
        - sku
        - quantity
        - unitPriceCents
      properties:
        sku:
          type: string
          example: PLAN-PRO-SEAT
        quantity:
          type: integer
          minimum: 1
          example: 5
        unitPriceCents:
          type: integer
          minimum: 0
          example: 2900
    CreateOrderRequest:
      type: object
      required:
        - customerId
        - currency
        - items
      properties:
        customerId:
          type: string
          example: cus_77192
        currency:
          type: string
          enum:
            - USD
            - EUR
            - CNY
          example: USD
        couponCode:
          type:
            - string
            - "null"
          example: SPRING2026
        items:
          type: array
          items:
            $ref: "#/components/schemas/LineItem"
    UpdateOrderRequest:
      type: object
      properties:
        status:
          type: string
          enum:
            - paid
            - shipped
            - refunded
          example: shipped
        trackingNumber:
          type: string
          example: TRK-99812044
    Order:
      type: object
      required:
        - id
        - customerId
        - status
        - currency
        - totalCents
        - createdAt
      properties:
        id:
          type: string
          example: ord_2026_8841
        customerId:
          type: string
          example: cus_77192
        status:
          type: string
          example: paid
        currency:
          type: string
          example: USD
        totalCents:
          type: integer
          example: 14500
        items:
          type: array
          items:
            $ref: "#/components/schemas/LineItem"
        createdAt:
          type: string
          format: date-time
          example: "2026-04-12T09:15:00Z"
    OrderListResponse:
      type: object
      properties:
        data:
          type: array
          items:
            $ref: "#/components/schemas/Order"
        nextCursor:
          type:
            - string
            - "null"
          example: cur_991a
    CustomerProfile:
      type: object
      required:
        - id
        - email
        - company
      properties:
        id:
          type: string
          example: cus_77192
        email:
          type: string
          format: email
          example: billing@acme.example.com
        company:
          type: string
          example: Acme Cloud Labs
        taxVerified:
          type: boolean
          example: true
    WebhookSubscriptionInput:
      type: object
      required:
        - targetUrl
        - events
      properties:
        targetUrl:
          type: string
          format: uri
          example: https://hooks.acme.example.com/orders
        events:
          type: array
          items:
            type: string
          example:
            - order.created
            - order.paid
    WebhookSubscription:
      type: object
      properties:
        id:
          type: string
          example: wh_5501
        targetUrl:
          type: string
          format: uri
          example: https://hooks.acme.example.com/orders
        active:
          type: boolean
          example: true
    ProblemDetails:
      type: object
      required:
        - type
        - title
        - status
      properties:
        type:
          type: string
          format: uri
          example: https://api.cloudorders.example.com/errors/validation
        title:
          type: string
          example: Invalid Order Payload
        status:
          type: integer
          example: 422
        detail:
          type: string
          example: At least one line item is required
`,
  },
}
