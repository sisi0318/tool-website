import { jsonErrorLocation, type TextLocation } from "./text-location"

export const JSON_TO_TYPES_LIMITS = {
  maxInputBytes: 2 * 1024 * 1024, // 2 MB
  maxDepth: 64,
  maxNamedTypes: 256,
  maxRefDepth: 32,
  maxSamples: 100,
  maxNodes: 25_000,
} as const

export type InputMode = "auto" | "json" | "multi-json" | "schema"
export type DetectedInputKind = "json" | "multi-json" | "schema"
export type TargetLanguage = "typescript" | "zod" | "go" | "rust" | "python" | "java-kotlin"
export type TypeScriptKind = "interface" | "type"
export type PythonStyle = "pydantic" | "typeddict"
export type JvmStyle = "java" | "kotlin"
export type SemanticStringFormat = "date-time" | "date" | "email" | "uuid" | "uri" | "ipv4"

export type JsonToTypesErrorCode =
  | "emptyInput"
  | "inputTooLarge"
  | "invalidJson"
  | "tooManySamples"
  | "maxDepthExceeded"
  | "maxTypesExceeded"
  | "maxNodesExceeded"
  | "invalidSchema"
  | "unresolvedRef"
  | "circularRef"
  | "refDepthExceeded"

export interface JsonToTypesErrorInfo {
  code: JsonToTypesErrorCode
  message: string
  location?: TextLocation | null
  sampleIndex?: number
  ref?: string
  limit?: number
}

export class JsonToTypesError extends Error {
  readonly info: JsonToTypesErrorInfo

  constructor(info: JsonToTypesErrorInfo) {
    super(info.message)
    this.name = "JsonToTypesError"
    this.info = info
  }
}

export interface GeneratorOptions {
  rootName: string
  inputMode: InputMode
  language: TargetLanguage
  inferStringFormats: boolean
  extractNestedTypes: boolean
  // TypeScript / Zod
  tsKind: TypeScriptKind
  tsExport: boolean
  tsReadonly: boolean
  // Go
  goOmitEmpty: boolean
  // Rust
  rustSerdeDefault: boolean
  // Python
  pythonStyle: PythonStyle
  // Java / Kotlin
  jvmStyle: JvmStyle
}

export const DEFAULT_GENERATOR_OPTIONS: GeneratorOptions = {
  rootName: "ApiResponse",
  inputMode: "auto",
  language: "typescript",
  inferStringFormats: true,
  extractNestedTypes: true,
  tsKind: "interface",
  tsExport: true,
  tsReadonly: false,
  goOmitEmpty: true,
  rustSerdeDefault: true,
  pythonStyle: "pydantic",
  jvmStyle: "java",
}

export interface IrField {
  originalKey: string
  type: IrType
  optional: boolean
  nullable: boolean
  description?: string
}

export interface IrObjectType {
  kind: "object"
  fields: IrField[]
  nameHint?: string
  refKey?: string
  additionalProperties?: IrType | boolean
}

export type IrType =
  | { kind: "any" }
  | { kind: "null" }
  | { kind: "boolean" }
  | { kind: "integer" }
  | { kind: "number" }
  | { kind: "string"; format?: SemanticStringFormat }
  | { kind: "enum"; values: Array<string | number | boolean> }
  | { kind: "array"; element: IrType }
  | IrObjectType
  | { kind: "record"; value: IrType }
  | { kind: "union"; members: IrType[] }

export interface NamedObjectDef {
  name: string
  object: IrObjectType
  signature: string
  refKey?: string
}

export interface GenerationSummary {
  detectedKind: DetectedInputKind
  rootName: string
  sampleCount: number
  defsCount: number
  namedTypes: string[]
  optionalFieldCount: number
  nullableFieldCount: number
  detectedFormats: SemanticStringFormat[]
  lineCount: number
  filename: string
  extension: string
}

export type GenerateTypesResult =
  | {
      ok: true
      code: string
      summary: GenerationSummary
      rootType: IrType
    }
  | {
      ok: false
      error: JsonToTypesErrorInfo
    }

export type PresetId = "ecommerce-order" | "multi-sample-api" | "json-schema-defs"

export interface JsonToTypesPreset {
  id: PresetId
  rootName: string
  inputMode: InputMode
  content: string
}

export const JSON_TO_TYPES_PRESETS: Record<PresetId, JsonToTypesPreset> = {
  "ecommerce-order": {
    id: "ecommerce-order",
    rootName: "OrderResponse",
    inputMode: "auto",
    content: JSON.stringify(
      {
        order_id: "0195c8a2-7b4d-7c1e-9a3f-4e8d2b6c1f0a",
        order_number: "ORD-2026-00419",
        created_at: "2026-04-12T10:25:30Z",
        paid: true,
        subtotal: 299,
        total_amount: 314.5,
        customer: {
          user_id: 10042,
          email: "alice.chen@example.com",
          homepage: "https://alice.dev",
          "vip-tier": "gold",
          default: false,
        },
        shipping_address: {
          country: "CN",
          city: "Shanghai",
          postal_code: "200000",
          apartment: null,
        },
        items: [
          {
            sku: "KB-MECH-84",
            title: "Wireless Mechanical Keyboard",
            quantity: 1,
            unit_price: 199.5,
            discount_note: "Spring Sale -10%",
          },
          {
            sku: "MS-ERGO-02",
            title: "Ergonomic Mouse",
            quantity: 2,
            unit_price: 57.5,
            discount_note: null,
            gift_wrap: true,
          },
        ],
        metadata: {
          "request-ip": "192.168.10.24",
          tags: ["express", "verified"],
        },
      },
      null,
      2,
    ),
  },
  "multi-sample-api": {
    id: "multi-sample-api",
    rootName: "UserAccount",
    inputMode: "multi-json",
    content: [
      JSON.stringify(
        {
          id: 101,
          username: "lin_dev",
          email: "lin@example.com",
          avatar_url: "https://cdn.example.com/avatars/lin.png",
          score: 98,
          roles: ["admin", "editor"],
          profile: {
            bio: "Full-stack TypeScript & Rust engineer",
            city: "Shanghai",
          },
        },
        null,
        2,
      ),
      "---",
      JSON.stringify(
        {
          id: 102,
          username: "mia_ops",
          email: "mia@example.com",
          avatar_url: null,
          score: 95.5,
          roles: ["viewer"],
          last_login_at: "2026-04-12T08:30:00Z",
          profile: {
            bio: null,
            timezone: "UTC+8",
          },
        },
        null,
        2,
      ),
      "---",
      JSON.stringify(
        {
          id: 103,
          username: "kai_qa",
          email: "kai@example.com",
          avatar_url: "https://cdn.example.com/avatars/kai.png",
          score: 88,
          roles: [],
          deleted_at: null,
          profile: {
            bio: "Quality automation lead",
            city: "Shenzhen",
          },
        },
        null,
        2,
      ),
    ].join("\n"),
  },
  "json-schema-defs": {
    id: "json-schema-defs",
    rootName: "InvoicePayload",
    inputMode: "auto",
    content: JSON.stringify(
      {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        title: "InvoicePayload",
        type: "object",
        required: ["invoice_id", "status", "issued_at", "customer_email", "total", "billing_address", "line_items"],
        properties: {
          invoice_id: { type: "string", format: "uuid" },
          status: { type: "string", enum: ["draft", "open", "paid", "void"] },
          issued_at: { type: "string", format: "date-time" },
          due_date: { type: ["string", "null"], format: "date" },
          customer_email: { type: "string", format: "email" },
          total: { $ref: "#/$defs/Money" },
          billing_address: { $ref: "#/$defs/Address" },
          shipping_address: { $ref: "#/$defs/Address", nullable: true },
          line_items: {
            type: "array",
            items: { $ref: "#/$defs/LineItem" },
          },
          payment_method: {
            oneOf: [{ $ref: "#/$defs/CardPayment" }, { $ref: "#/$defs/BankTransfer" }],
          },
          custom_attributes: {
            type: "object",
            additionalProperties: { type: "string" },
          },
        },
        $defs: {
          Money: {
            type: "object",
            required: ["amount_cents", "currency"],
            properties: {
              amount_cents: { type: "integer" },
              currency: { type: "string", enum: ["USD", "EUR", "CNY", "JPY"] },
            },
          },
          Address: {
            type: "object",
            required: ["line1", "city", "country"],
            properties: {
              line1: { type: "string" },
              line2: { type: ["string", "null"] },
              city: { type: "string" },
              country: { type: "string" },
            },
          },
          LineItem: {
            type: "object",
            required: ["description", "quantity", "unit_amount"],
            properties: {
              description: { type: "string" },
              quantity: { type: "integer" },
              unit_amount: { $ref: "#/$defs/Money" },
            },
          },
          CardPayment: {
            type: "object",
            required: ["type", "last4"],
            properties: {
              type: { const: "card" },
              last4: { type: "string" },
            },
          },
          BankTransfer: {
            type: "object",
            required: ["type", "iban"],
            properties: {
              type: { const: "bank_transfer" },
              iban: { type: "string" },
            },
          },
        },
      },
      null,
      2,
    ),
  },
}

// ---------------------------------------------------------------------------
// Utility & Naming Helpers
// ---------------------------------------------------------------------------

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function splitWords(raw: string): string[] {
  const cleaned = raw
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
  if (!cleaned) return []
  return cleaned.split(/\s+/).filter(Boolean)
}

export function toPascalCase(raw: string, fallback = "Type"): string {
  const words = splitWords(raw)
  if (words.length === 0) return fallback
  const joined = words
    .map((word) => word[0].toUpperCase() + word.slice(1).toLowerCase())
    .join("")
  return /^[0-9]/.test(joined) ? `${fallback}${joined}` : joined
}

export function sanitizeRootName(raw: string): string {
  const name = toPascalCase(raw.trim(), "Root")
  return name || "Root"
}

function toCamelCase(raw: string, fallback = "field"): string {
  const words = splitWords(raw)
  if (words.length === 0) return fallback
  const joined = words
    .map((word, idx) =>
      idx === 0
        ? word.toLowerCase()
        : word[0].toUpperCase() + word.slice(1).toLowerCase(),
    )
    .join("")
  return /^[0-9]/.test(joined) ? `${fallback}${joined}` : joined
}

function toSnakeCase(raw: string, fallback = "field"): string {
  const words = splitWords(raw)
  if (words.length === 0) return fallback
  const joined = words.map((w) => w.toLowerCase()).join("_")
  return /^[0-9]/.test(joined) ? `${fallback}_${joined}` : joined
}

function toKebabCase(raw: string, fallback = "types"): string {
  const words = splitWords(raw)
  if (words.length === 0) return fallback
  return words.map((w) => w.toLowerCase()).join("-")
}

const GO_INITIALISMS = new Set([
  "id",
  "url",
  "uri",
  "http",
  "https",
  "api",
  "uuid",
  "ip",
  "ipv4",
  "ipv6",
  "json",
  "html",
  "xml",
  "sql",
  "cpu",
  "dns",
  "tcp",
  "udp",
  "tls",
  "ssl",
  "eof",
  "uid",
  "gid",
  "sku",
  "iban",
])

function toGoExportedName(raw: string, fallback = "Field"): string {
  const words = splitWords(raw)
  if (words.length === 0) return fallback
  const joined = words
    .map((word) => {
      const lower = word.toLowerCase()
      if (GO_INITIALISMS.has(lower)) return lower.toUpperCase()
      return lower[0].toUpperCase() + lower.slice(1)
    })
    .join("")
  return /^[0-9]/.test(joined) ? `${fallback}${joined}` : joined
}

function singularizeWord(name: string): string {
  if (name.length <= 2) return name
  if (/(?:ies)$/i.test(name) && name.length > 3) return `${name.slice(0, -3)}y`
  if (/(?:sses|shes|ches|xes|zes)$/i.test(name) && name.length > 4) return name.slice(0, -2)
  if (/(?:ses)$/i.test(name) && /(?:address|status|alias)es$/i.test(name)) return name.slice(0, -2)
  if (name.endsWith("s") && !name.endsWith("ss") && !name.endsWith("us") && !name.endsWith("is")) {
    return name.slice(0, -1)
  }
  return name
}

export function getOutputFilename(
  rootName: string,
  language: TargetLanguage,
  jvmStyle: JvmStyle,
): { filename: string; extension: string } {
  const safeRoot = sanitizeRootName(rootName)
  switch (language) {
    case "typescript":
      return { filename: `${toKebabCase(safeRoot)}.ts`, extension: ".ts" }
    case "zod":
      return { filename: `${toKebabCase(safeRoot)}.schema.ts`, extension: ".ts" }
    case "go":
      return { filename: `${toSnakeCase(safeRoot)}.go`, extension: ".go" }
    case "rust":
      return { filename: `${toSnakeCase(safeRoot)}.rs`, extension: ".rs" }
    case "python":
      return { filename: `${toSnakeCase(safeRoot)}.py`, extension: ".py" }
    case "java-kotlin":
      return jvmStyle === "kotlin"
        ? { filename: `${safeRoot}.kt`, extension: ".kt" }
        : { filename: `${safeRoot}.java`, extension: ".java" }
  }
}

// ---------------------------------------------------------------------------
// Semantic String Format Detection
// ---------------------------------------------------------------------------

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ISO_DATETIME_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/
const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/
const EMAIL_REGEX = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/
const IPV4_REGEX = /^(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})$/

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

export function detectStringFormat(value: string): SemanticStringFormat | undefined {
  if (value.length === 0 || value.length > 512) return undefined
  if (UUID_REGEX.test(value)) return "uuid"

  const dtMatch = ISO_DATETIME_REGEX.exec(value)
  if (dtMatch) {
    const [, y, m, d, hh, mm, ss] = dtMatch
    if (
      isValidCalendarDate(Number(y), Number(m), Number(d)) &&
      Number(hh) <= 23 &&
      Number(mm) <= 59 &&
      Number(ss) <= 60
    ) {
      return "date-time"
    }
  }

  const dMatch = ISO_DATE_REGEX.exec(value)
  if (dMatch) {
    const [, y, m, d] = dMatch
    if (isValidCalendarDate(Number(y), Number(m), Number(d))) {
      return "date"
    }
  }

  if (value.length <= 254 && EMAIL_REGEX.test(value)) return "email"

  if (IPV4_REGEX.test(value)) {
    const parts = value.split(".")
    if (parts.every((part) => Number(part) <= 255)) return "ipv4"
  }

  if (/^https?:\/\/[^\s]+$/i.test(value)) {
    try {
      const parsed = new URL(value)
      if ((parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname.includes(".")) {
        return "uri"
      }
    } catch {
      // not a valid URL
    }
  }

  return undefined
}

function normalizeSchemaFormat(format: unknown): SemanticStringFormat | undefined {
  if (typeof format !== "string") return undefined
  switch (format.toLowerCase()) {
    case "date-time":
      return "date-time"
    case "date":
      return "date"
    case "email":
    case "idn-email":
      return "email"
    case "uuid":
      return "uuid"
    case "uri":
    case "url":
    case "iri":
      return "uri"
    case "ipv4":
      return "ipv4"
    default:
      return undefined
  }
}

// ---------------------------------------------------------------------------
// Input Detection & Multi-Sample / JSON Schema Parsing
// ---------------------------------------------------------------------------

const SCHEMA_PRIMITIVE_TYPES = new Set([
  "object",
  "array",
  "string",
  "number",
  "integer",
  "boolean",
  "null",
])

const SCHEMA_AUX_KEYWORDS = [
  "properties",
  "items",
  "prefixItems",
  "required",
  "additionalProperties",
  "enum",
  "const",
  "format",
  "nullable",
  "oneOf",
  "anyOf",
  "allOf",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "minLength",
  "maxLength",
  "pattern",
  "minItems",
  "maxItems",
  "uniqueItems",
  "$defs",
  "definitions",
  "$ref",
]

function isValidSchemaTypeValue(value: unknown): boolean {
  if (typeof value === "string") return SCHEMA_PRIMITIVE_TYPES.has(value)
  if (Array.isArray(value) && value.length > 0) {
    return value.every((item) => typeof item === "string" && SCHEMA_PRIMITIVE_TYPES.has(item))
  }
  return false
}

function looksLikeSchemaPropertyMap(props: unknown): boolean {
  if (!isPlainObject(props)) return false
  const keys = Object.keys(props)
  if (keys.length === 0) return false
  return keys.every((key) => {
    const val = props[key]
    if (typeof val === "boolean") return true
    if (!isPlainObject(val)) return false
    return (
      isValidSchemaTypeValue(val.type) ||
      typeof val.$ref === "string" ||
      isPlainObject(val.properties) ||
      val.items !== undefined ||
      Array.isArray(val.enum) ||
      "const" in val ||
      Array.isArray(val.oneOf) ||
      Array.isArray(val.anyOf) ||
      Array.isArray(val.allOf)
    )
  })
}

export function isLikelyJsonSchema(value: unknown): boolean {
  if (!isPlainObject(value)) return false
  if (typeof value.$schema === "string") return true
  if (typeof value.$ref === "string" && value.$ref.startsWith("#")) return true

  const hasDefs = isPlainObject(value.$defs) || isPlainObject(value.definitions)
  if (
    hasDefs &&
    (isValidSchemaTypeValue(value.type) ||
      looksLikeSchemaPropertyMap(value.properties) ||
      Array.isArray(value.oneOf) ||
      Array.isArray(value.anyOf) ||
      Array.isArray(value.allOf))
  ) {
    return true
  }

  for (const combinator of ["oneOf", "anyOf", "allOf"] as const) {
    const list = value[combinator]
    if (
      Array.isArray(list) &&
      list.length > 0 &&
      list.every((item) => typeof item === "boolean" || isPlainObject(item))
    ) {
      return true
    }
  }

  if (isValidSchemaTypeValue(value.type)) {
    for (const kw of SCHEMA_AUX_KEYWORDS) {
      if (!(kw in value)) continue
      if (kw === "properties") {
        if (isPlainObject(value.properties)) return true
      } else if (kw === "required") {
        if (Array.isArray(value.required) && value.required.every((r) => typeof r === "string")) {
          return true
        }
      } else if (kw === "items") {
        if (typeof value.items === "boolean" || isPlainObject(value.items) || Array.isArray(value.items)) {
          return true
        }
      } else if (kw === "enum") {
        if (Array.isArray(value.enum)) return true
      } else if (kw === "additionalProperties") {
        if (typeof value.additionalProperties === "boolean" || isPlainObject(value.additionalProperties)) {
          return true
        }
      } else if (kw === "format" || kw === "pattern") {
        if (typeof value[kw] === "string") return true
      } else if (kw === "nullable" || kw === "uniqueItems") {
        if (typeof value[kw] === "boolean") return true
      } else if (kw === "const") {
        return true
      } else if (typeof value[kw] === "number") {
        return true
      }
    }
  }

  if (
    looksLikeSchemaPropertyMap(value.properties) &&
    (Array.isArray(value.required) ||
      typeof value.title === "string" ||
      typeof value.additionalProperties === "boolean" ||
      isPlainObject(value.additionalProperties))
  ) {
    return true
  }

  return false
}

interface TextChunk {
  text: string
  startLine: number // 1-based line number in original text
}

function splitDelimitedSamples(raw: string): TextChunk[] | null {
  const lines = raw.split(/\r?\n/)
  const hasSeparator = lines.some((line) => /^[ \t]*---[ \t]*$/.test(line))
  if (!hasSeparator) return null

  const chunks: TextChunk[] = []
  let buffer: string[] = []
  let chunkStartLine = 1

  const flush = () => {
    const joined = buffer.join("\n")
    if (joined.trim().length > 0) {
      // Advance startLine past leading blank lines for accurate error location
      let leadingBlank = 0
      while (leadingBlank < buffer.length && buffer[leadingBlank].trim() === "") {
        leadingBlank += 1
      }
      chunks.push({
        text: buffer.slice(leadingBlank).join("\n"),
        startLine: chunkStartLine + leadingBlank,
      })
    }
    buffer = []
  }

  for (let i = 0; i < lines.length; i += 1) {
    if (/^[ \t]*---[ \t]*$/.test(lines[i])) {
      flush()
      chunkStartLine = i + 2 // next line (1-based)
    } else {
      if (buffer.length === 0) chunkStartLine = i + 1
      buffer.push(lines[i])
    }
  }
  flush()

  return chunks.length > 0 ? chunks : null
}

function splitJsonlSamples(raw: string): TextChunk[] | null {
  const lines = raw.split(/\r?\n/)
  const chunks: TextChunk[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim()
    if (!trimmed) continue
    chunks.push({ text: lines[i], startLine: i + 1 })
  }
  return chunks.length >= 2 ? chunks : null
}

function parseJsonChunk(chunk: TextChunk, sampleIndex?: number): unknown {
  try {
    return JSON.parse(chunk.text)
  } catch (error) {
    const localLoc = jsonErrorLocation(chunk.text, error)
    const location: TextLocation | null = localLoc
      ? {
          line: chunk.startLine + localLoc.line - 1,
          column: localLoc.column,
        }
      : { line: chunk.startLine }
    throw new JsonToTypesError({
      code: "invalidJson",
      message: error instanceof Error ? error.message : "Invalid JSON",
      location,
      sampleIndex,
    })
  }
}

interface ParsedInput {
  kind: DetectedInputKind
  samples: unknown[]
  schema?: Record<string, unknown>
}

function parseRawInput(raw: string, mode: InputMode): ParsedInput {
  const byteLength = new TextEncoder().encode(raw).length
  if (byteLength > JSON_TO_TYPES_LIMITS.maxInputBytes) {
    throw new JsonToTypesError({
      code: "inputTooLarge",
      message: `Input exceeds ${Math.round(JSON_TO_TYPES_LIMITS.maxInputBytes / (1024 * 1024))} MB limit.`,
      limit: JSON_TO_TYPES_LIMITS.maxInputBytes,
    })
  }

  if (raw.trim().length === 0) {
    throw new JsonToTypesError({
      code: "emptyInput",
      message: "Input is empty.",
    })
  }

  if (mode === "schema") {
    const parsed = parseJsonChunk({ text: raw, startLine: 1 })
    if (!isPlainObject(parsed)) {
      throw new JsonToTypesError({
        code: "invalidSchema",
        message: "JSON Schema root must be a JSON object.",
      })
    }
    return { kind: "schema", samples: [parsed], schema: parsed }
  }

  if (mode === "json") {
    const parsed = parseJsonChunk({ text: raw, startLine: 1 })
    return { kind: "json", samples: [parsed] }
  }

  if (mode === "multi-json") {
    const delimited = splitDelimitedSamples(raw)
    if (delimited) {
      if (delimited.length > JSON_TO_TYPES_LIMITS.maxSamples) {
        throw new JsonToTypesError({
          code: "tooManySamples",
          message: `Too many samples (max ${JSON_TO_TYPES_LIMITS.maxSamples}).`,
          limit: JSON_TO_TYPES_LIMITS.maxSamples,
        })
      }
      const samples = delimited.map((chunk, idx) => parseJsonChunk(chunk, idx + 1))
      return { kind: "multi-json", samples }
    }

    // Try single JSON parse first: if it's an array of >= 2 items in explicit multi-sample mode, merge its items!
    try {
      const single = JSON.parse(raw)
      if (Array.isArray(single) && single.length >= 2) {
        if (single.length > JSON_TO_TYPES_LIMITS.maxSamples) {
          throw new JsonToTypesError({
            code: "tooManySamples",
            message: `Too many samples (max ${JSON_TO_TYPES_LIMITS.maxSamples}).`,
            limit: JSON_TO_TYPES_LIMITS.maxSamples,
          })
        }
        return { kind: "multi-json", samples: single }
      }
      return { kind: "multi-json", samples: [single] }
    } catch (error) {
      if (error instanceof JsonToTypesError) throw error
      // Try JSONL
      const jsonl = splitJsonlSamples(raw)
      if (jsonl) {
        if (jsonl.length > JSON_TO_TYPES_LIMITS.maxSamples) {
          throw new JsonToTypesError({
            code: "tooManySamples",
            message: `Too many samples (max ${JSON_TO_TYPES_LIMITS.maxSamples}).`,
            limit: JSON_TO_TYPES_LIMITS.maxSamples,
          })
        }
        const samples = jsonl.map((chunk, idx) => parseJsonChunk(chunk, idx + 1))
        return { kind: "multi-json", samples }
      }
      // Re-throw located error on full text
      parseJsonChunk({ text: raw, startLine: 1 })
      throw error
    }
  }

  // mode === "auto"
  const delimited = splitDelimitedSamples(raw)
  if (delimited && delimited.length >= 2) {
    if (delimited.length > JSON_TO_TYPES_LIMITS.maxSamples) {
      throw new JsonToTypesError({
        code: "tooManySamples",
        message: `Too many samples (max ${JSON_TO_TYPES_LIMITS.maxSamples}).`,
        limit: JSON_TO_TYPES_LIMITS.maxSamples,
      })
    }
    const samples = delimited.map((chunk, idx) => parseJsonChunk(chunk, idx + 1))
    return { kind: "multi-json", samples }
  }

  try {
    const parsed = JSON.parse(raw)
    if (isLikelyJsonSchema(parsed)) {
      return { kind: "schema", samples: [parsed], schema: parsed }
    }
    return { kind: "json", samples: [parsed] }
  } catch (singleErr) {
    // Check if it is valid JSONL (2+ JSON values, one per non-empty line)
    const jsonl = splitJsonlSamples(raw)
    if (jsonl) {
      if (jsonl.length > JSON_TO_TYPES_LIMITS.maxSamples) {
        throw new JsonToTypesError({
          code: "tooManySamples",
          message: `Too many samples (max ${JSON_TO_TYPES_LIMITS.maxSamples}).`,
          limit: JSON_TO_TYPES_LIMITS.maxSamples,
        })
      }
      try {
        const samples = jsonl.map((chunk) => JSON.parse(chunk.text))
        return { kind: "multi-json", samples }
      } catch {
        // Not valid JSONL either; fall through to report exact error
        // If line 1 parsed as JSON and line 2 failed, report the broken JSONL line!
        try {
          JSON.parse(jsonl[0].text)
          // Line 1 was valid JSON -> likely JSONL with a broken later line
          jsonl.forEach((chunk, idx) => parseJsonChunk(chunk, idx + 1))
        } catch (err) {
          if (err instanceof JsonToTypesError) throw err
        }
      }
    }

    const loc = jsonErrorLocation(raw, singleErr)
    throw new JsonToTypesError({
      code: "invalidJson",
      message: singleErr instanceof Error ? singleErr.message : "Invalid JSON",
      location: loc,
    })
  }
}

// ---------------------------------------------------------------------------
// IR Helpers & Merging (Multi-Sample & Array Element Unification)
// ---------------------------------------------------------------------------

interface BudgetTracker {
  nodes: number
}

function consumeNode(budget: BudgetTracker): void {
  budget.nodes += 1
  if (budget.nodes > JSON_TO_TYPES_LIMITS.maxNodes) {
    throw new JsonToTypesError({
      code: "maxNodesExceeded",
      message: `Input structure exceeds ${JSON_TO_TYPES_LIMITS.maxNodes} nodes.`,
      limit: JSON_TO_TYPES_LIMITS.maxNodes,
    })
  }
}

function checkDepth(depth: number): void {
  if (depth > JSON_TO_TYPES_LIMITS.maxDepth) {
    throw new JsonToTypesError({
      code: "maxDepthExceeded",
      message: `Nesting depth exceeds limit of ${JSON_TO_TYPES_LIMITS.maxDepth}.`,
      limit: JSON_TO_TYPES_LIMITS.maxDepth,
    })
  }
}

export function splitNullableType(type: IrType): { base: IrType; nullable: boolean } {
  if (type.kind === "null") {
    return { base: { kind: "null" }, nullable: true }
  }
  if (type.kind === "union") {
    const hasNull = type.members.some((m) => m.kind === "null")
    if (!hasNull) return { base: type, nullable: false }
    const rest = type.members.filter((m) => m.kind !== "null")
    if (rest.length === 0) return { base: { kind: "null" }, nullable: true }
    if (rest.length === 1) return { base: rest[0], nullable: true }
    return { base: { kind: "union", members: rest }, nullable: true }
  }
  return { base: type, nullable: false }
}

function combineWithNullable(base: IrType, nullable: boolean): IrType {
  if (!nullable || base.kind === "null") return base
  if (base.kind === "union") {
    if (base.members.some((m) => m.kind === "null")) return base
    return { kind: "union", members: [...base.members, { kind: "null" }] }
  }
  return { kind: "union", members: [base, { kind: "null" }] }
}

function mergeObjectTypes(a: IrObjectType, b: IrObjectType, depth: number): IrObjectType {
  checkDepth(depth)
  const fieldsA = new Map<string, IrField>()
  for (const field of a.fields) fieldsA.set(field.originalKey, field)
  const fieldsB = new Map<string, IrField>()
  for (const field of b.fields) fieldsB.set(field.originalKey, field)

  const orderedKeys: string[] = []
  const seen = new Set<string>()
  for (const field of a.fields) {
    if (!seen.has(field.originalKey)) {
      seen.add(field.originalKey)
      orderedKeys.push(field.originalKey)
    }
  }
  for (const field of b.fields) {
    if (!seen.has(field.originalKey)) {
      seen.add(field.originalKey)
      orderedKeys.push(field.originalKey)
    }
  }

  const mergedFields: IrField[] = []
  for (const key of orderedKeys) {
    const fa = fieldsA.get(key)
    const fb = fieldsB.get(key)
    if (fa && fb) {
      const fullA = combineWithNullable(fa.type, fa.nullable)
      const fullB = combineWithNullable(fb.type, fb.nullable)
      const merged = mergeIrTypes(fullA, fullB, depth + 1)
      const { base, nullable } = splitNullableType(merged)
      mergedFields.push({
        originalKey: key,
        type: base,
        optional: fa.optional || fb.optional,
        nullable: nullable || fa.nullable || fb.nullable,
        description: fa.description ?? fb.description,
      })
    } else if (fa) {
      mergedFields.push({
        ...fa,
        optional: true,
      })
    } else if (fb) {
      mergedFields.push({
        ...fb,
        optional: true,
      })
    }
  }

  let additionalProperties: IrType | boolean | undefined
  if (a.additionalProperties && b.additionalProperties) {
    if (typeof a.additionalProperties === "object" && typeof b.additionalProperties === "object") {
      additionalProperties = mergeIrTypes(a.additionalProperties, b.additionalProperties, depth + 1)
    } else {
      additionalProperties = true
    }
  } else {
    additionalProperties = a.additionalProperties ?? b.additionalProperties
  }

  return {
    kind: "object",
    fields: mergedFields,
    nameHint: a.nameHint ?? b.nameHint,
    refKey: a.refKey && a.refKey === b.refKey ? a.refKey : undefined,
    additionalProperties,
  }
}

function mergeEnumValues(
  a: Array<string | number | boolean>,
  b: Array<string | number | boolean>,
): Array<string | number | boolean> {
  const result = [...a]
  for (const val of b) {
    if (!result.includes(val)) result.push(val)
  }
  return result
}

function flattenUnionMembers(members: IrType[]): IrType[] {
  const out: IrType[] = []
  for (const member of members) {
    if (member.kind === "union") {
      out.push(...flattenUnionMembers(member.members))
    } else {
      out.push(member)
    }
  }
  return out
}

export function mergeIrTypes(a: IrType, b: IrType, depth = 0): IrType {
  checkDepth(depth)

  if (a.kind === "any" && b.kind === "any") return { kind: "any" }
  if (a.kind === "any") return b
  if (b.kind === "any") return a

  // If either is union, merge all members systematically
  if (a.kind === "union" || b.kind === "union") {
    const rawMembers = flattenUnionMembers([a, b])
    return normalizeUnionMembers(rawMembers, depth)
  }

  if (a.kind === b.kind) {
    switch (a.kind) {
      case "null":
      case "boolean":
      case "integer":
      case "number":
        return a
      case "string": {
        const bs = b as Extract<IrType, { kind: "string" }>
        return a.format && a.format === bs.format
          ? { kind: "string", format: a.format }
          : { kind: "string" }
      }
      case "enum": {
        const be = b as Extract<IrType, { kind: "enum" }>
        return { kind: "enum", values: mergeEnumValues(a.values, be.values) }
      }
      case "array": {
        const ba = b as Extract<IrType, { kind: "array" }>
        // Empty array (element: any) adopts the concrete element type of the non-empty array
        return { kind: "array", element: mergeIrTypes(a.element, ba.element, depth + 1) }
      }
      case "record": {
        const br = b as Extract<IrType, { kind: "record" }>
        return { kind: "record", value: mergeIrTypes(a.value, br.value, depth + 1) }
      }
      case "object": {
        return mergeObjectTypes(a, b as IrObjectType, depth + 1)
      }
    }
  }

  // integer + number => number
  if (
    (a.kind === "integer" && b.kind === "number") ||
    (a.kind === "number" && b.kind === "integer")
  ) {
    return { kind: "number" }
  }

  // enum of strings + string => string
  if (a.kind === "enum" && b.kind === "string" && a.values.every((v) => typeof v === "string")) {
    return { kind: "string" }
  }
  if (b.kind === "enum" && a.kind === "string" && b.values.every((v) => typeof v === "string")) {
    return { kind: "string" }
  }

  return normalizeUnionMembers([a, b], depth)
}

function normalizeUnionMembers(rawMembers: IrType[], depth: number): IrType {
  const flat = flattenUnionMembers(rawMembers)
  if (flat.length === 0) return { kind: "any" }

  const buckets: IrType[] = []

  const tryMergeIntoBuckets = (candidate: IrType) => {
    for (let i = 0; i < buckets.length; i += 1) {
      const existing = buckets[i]
      if (existing.kind === "any" || candidate.kind === "any") {
        buckets[i] = { kind: "any" }
        return
      }
      if (existing.kind === candidate.kind) {
        if (
          existing.kind === "null" ||
          existing.kind === "boolean" ||
          existing.kind === "integer" ||
          existing.kind === "number"
        ) {
          return
        }
        if (existing.kind === "string" && candidate.kind === "string") {
          buckets[i] =
            existing.format && existing.format === candidate.format
              ? { kind: "string", format: existing.format }
              : { kind: "string" }
          return
        }
        if (existing.kind === "enum" && candidate.kind === "enum") {
          buckets[i] = { kind: "enum", values: mergeEnumValues(existing.values, candidate.values) }
          return
        }
        if (existing.kind === "array" && candidate.kind === "array") {
          buckets[i] = {
            kind: "array",
            element: mergeIrTypes(existing.element, candidate.element, depth + 1),
          }
          return
        }
        if (existing.kind === "record" && candidate.kind === "record") {
          buckets[i] = {
            kind: "record",
            value: mergeIrTypes(existing.value, candidate.value, depth + 1),
          }
          return
        }
        if (existing.kind === "object" && candidate.kind === "object") {
          // For multi-sample JSON inference objects merge structurally; for schema oneOf/anyOf distinct object variants are kept separately when called via buildUnionFromSchema
          buckets[i] = mergeObjectTypes(existing, candidate, depth + 1)
          return
        }
      }
      if (
        (existing.kind === "integer" && candidate.kind === "number") ||
        (existing.kind === "number" && candidate.kind === "integer")
      ) {
        buckets[i] = { kind: "number" }
        return
      }
    }
    buckets.push(candidate)
  }

  for (const m of flat) {
    tryMergeIntoBuckets(m)
  }

  if (buckets.length === 1) return buckets[0]
  return { kind: "union", members: buckets }
}

/** Union builder for JSON Schema oneOf/anyOf that preserves distinct object variants (discriminated unions). */
function buildSchemaUnion(rawMembers: IrType[], depth: number): IrType {
  const flat = flattenUnionMembers(rawMembers)
  if (flat.length === 0) return { kind: "any" }

  const out: IrType[] = []
  for (const candidate of flat) {
    let merged = false
    for (let i = 0; i < out.length; i += 1) {
      const existing = out[i]
      if (
        existing.kind === candidate.kind &&
        (existing.kind === "null" ||
          existing.kind === "boolean" ||
          existing.kind === "integer" ||
          existing.kind === "number")
      ) {
        merged = true
        break
      }
      if (existing.kind === "string" && candidate.kind === "string") {
        out[i] =
          existing.format && existing.format === candidate.format
            ? { kind: "string", format: existing.format }
            : { kind: "string" }
        merged = true
        break
      }
      if (
        (existing.kind === "integer" && candidate.kind === "number") ||
        (existing.kind === "number" && candidate.kind === "integer")
      ) {
        out[i] = { kind: "number" }
        merged = true
        break
      }
      if (existing.kind === "array" && candidate.kind === "array") {
        out[i] = { kind: "array", element: buildSchemaUnion([existing.element, candidate.element], depth + 1) }
        merged = true
        break
      }
    }
    if (!merged) out.push(candidate)
  }

  if (out.length === 1) return out[0]
  return { kind: "union", members: out }
}

// ---------------------------------------------------------------------------
// JSON Value -> IR Inference
// ---------------------------------------------------------------------------

function inferValueToIr(
  value: unknown,
  inferFormats: boolean,
  budget: BudgetTracker,
  depth: number,
): IrType {
  checkDepth(depth)
  consumeNode(budget)

  if (value === null) return { kind: "null" }
  if (typeof value === "boolean") return { kind: "boolean" }
  if (typeof value === "number") {
    return Number.isInteger(value) ? { kind: "integer" } : { kind: "number" }
  }
  if (typeof value === "string") {
    const format = inferFormats ? detectStringFormat(value) : undefined
    return format ? { kind: "string", format } : { kind: "string" }
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return { kind: "array", element: { kind: "any" } }
    }
    let element: IrType | null = null
    for (const item of value) {
      const inferred = inferValueToIr(item, inferFormats, budget, depth + 1)
      element = element === null ? inferred : mergeIrTypes(element, inferred, depth + 1)
    }
    return { kind: "array", element: element ?? { kind: "any" } }
  }
  if (isPlainObject(value)) {
    const fields: IrField[] = []
    for (const key of Object.keys(value)) {
      const childType = inferValueToIr(value[key], inferFormats, budget, depth + 1)
      const { base, nullable } = splitNullableType(childType)
      fields.push({
        originalKey: key,
        type: base,
        optional: false,
        nullable,
      })
    }
    return { kind: "object", fields }
  }
  return { kind: "any" }
}

function inferSamplesToIr(
  samples: unknown[],
  inferFormats: boolean,
  budget: BudgetTracker,
): IrType {
  let acc: IrType | null = null
  for (const sample of samples) {
    const inferred = inferValueToIr(sample, inferFormats, budget, 0)
    acc = acc === null ? inferred : mergeIrTypes(acc, inferred, 0)
  }
  return acc ?? { kind: "any" }
}

// ---------------------------------------------------------------------------
// JSON Schema -> IR Parser (Draft-07 / 2020-12 with $defs & cycle-safe $ref)
// ---------------------------------------------------------------------------

function resolveJsonPointer(root: Record<string, unknown>, pointer: string): unknown {
  if (pointer === "#") return root
  if (!pointer.startsWith("#/")) {
    throw new JsonToTypesError({
      code: "unresolvedRef",
      message: `Only local JSON Pointer $ref ("#/$defs/...") is supported; received "${pointer}".`,
      ref: pointer,
    })
  }
  const rawSegments = pointer.slice(2).split("/")
  let current: unknown = root
  for (const rawSeg of rawSegments) {
    let decoded: string
    try {
      decoded = decodeURIComponent(rawSeg).replace(/~1/g, "/").replace(/~0/g, "~")
    } catch {
      throw new JsonToTypesError({
        code: "unresolvedRef",
        message: `Malformed percent-encoding in $ref "${pointer}".`,
        ref: pointer,
      })
    }
    if (Array.isArray(current)) {
      const idx = Number(decoded)
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        throw new JsonToTypesError({
          code: "unresolvedRef",
          message: `Could not resolve $ref "${pointer}".`,
          ref: pointer,
        })
      }
      current = current[idx]
    } else if (isPlainObject(current) && Object.prototype.hasOwnProperty.call(current, decoded)) {
      current = current[decoded]
    } else {
      throw new JsonToTypesError({
        code: "unresolvedRef",
        message: `Could not resolve $ref "${pointer}".`,
        ref: pointer,
      })
    }
  }
  return current
}

function nameHintFromRef(pointer: string): string | undefined {
  if (!pointer.startsWith("#/")) return undefined
  const parts = pointer.slice(2).split("/")
  const last = parts[parts.length - 1]
  if (!last) return undefined
  try {
    const decoded = decodeURIComponent(last).replace(/~1/g, "/").replace(/~0/g, "~")
    return toPascalCase(decoded, "") || undefined
  } catch {
    return undefined
  }
}

function mergeAllOfObjects(objects: IrObjectType[], depth: number): IrObjectType {
  checkDepth(depth)
  const fieldMap = new Map<string, IrField>()
  const order: string[] = []

  for (const obj of objects) {
    for (const field of obj.fields) {
      const existing = fieldMap.get(field.originalKey)
      if (!existing) {
        fieldMap.set(field.originalKey, { ...field })
        order.push(field.originalKey)
      } else {
        const merged = mergeIrTypes(
          combineWithNullable(existing.type, existing.nullable),
          combineWithNullable(field.type, field.nullable),
          depth + 1,
        )
        const { base, nullable } = splitNullableType(merged)
        fieldMap.set(field.originalKey, {
          originalKey: field.originalKey,
          type: base,
          // In allOf intersection, if ANY branch requires the field, it is required!
          optional: existing.optional && field.optional,
          nullable: nullable || (existing.nullable && field.nullable),
          description: existing.description ?? field.description,
        })
      }
    }
  }

  return {
    kind: "object",
    fields: order.map((k) => fieldMap.get(k)!),
    nameHint: objects.find((o) => o.nameHint)?.nameHint,
  }
}

function parseSchemaNode(
  node: unknown,
  rootSchema: Record<string, unknown>,
  inferFormats: boolean,
  budget: BudgetTracker,
  depth: number,
  refStack: string[],
): IrType {
  checkDepth(depth)
  consumeNode(budget)

  if (typeof node === "boolean") return { kind: "any" }
  if (!isPlainObject(node)) {
    throw new JsonToTypesError({
      code: "invalidSchema",
      message: "Schema definition must be an object or boolean.",
    })
  }

  // Handle $ref with strict cycle and recursion depth protection
  if (typeof node.$ref === "string") {
    const ref = node.$ref
    if (refStack.includes(ref)) {
      const cycleChain = [...refStack.slice(refStack.indexOf(ref)), ref].join(" -> ")
      throw new JsonToTypesError({
        code: "circularRef",
        message: `Circular $ref detected: ${cycleChain}`,
        ref,
      })
    }
    if (refStack.length >= JSON_TO_TYPES_LIMITS.maxRefDepth) {
      throw new JsonToTypesError({
        code: "refDepthExceeded",
        message: `$ref nesting depth exceeds limit of ${JSON_TO_TYPES_LIMITS.maxRefDepth}.`,
        ref,
        limit: JSON_TO_TYPES_LIMITS.maxRefDepth,
      })
    }
    const target = resolveJsonPointer(rootSchema, ref)
    refStack.push(ref)
    let resolved: IrType
    try {
      resolved = parseSchemaNode(target, rootSchema, inferFormats, budget, depth + 1, refStack)
    } finally {
      refStack.pop()
    }
    if (resolved.kind === "object") {
      resolved = {
        ...resolved,
        nameHint: resolved.nameHint ?? nameHintFromRef(ref),
        refKey: resolved.refKey ?? ref,
      }
    }
    if (node.nullable === true) {
      resolved = combineWithNullable(resolved, true)
    }
    return resolved
  }

  const nullableFlag = node.nullable === true
  const titleHint = typeof node.title === "string" ? toPascalCase(node.title, "") || undefined : undefined

  // Handle const
  if ("const" in node) {
    const val = node.const
    let base: IrType
    if (val === null) {
      base = { kind: "null" }
    } else if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
      base = { kind: "enum", values: [val] }
    } else {
      base = inferValueToIr(val, inferFormats, budget, depth + 1)
    }
    return combineWithNullable(base, nullableFlag)
  }

  // Handle enum
  if (Array.isArray(node.enum) && node.enum.length > 0) {
    let hasNull = nullableFlag
    const literals: Array<string | number | boolean> = []
    for (const item of node.enum) {
      if (item === null) {
        hasNull = true
      } else if (typeof item === "string" || typeof item === "number" || typeof item === "boolean") {
        if (!literals.includes(item)) literals.push(item)
      }
    }
    const base: IrType = literals.length > 0 ? { kind: "enum", values: literals } : { kind: "null" }
    return combineWithNullable(base, hasNull)
  }

  // Handle allOf
  if (Array.isArray(node.allOf) && node.allOf.length > 0) {
    const branches = node.allOf.map((branch) =>
      parseSchemaNode(branch, rootSchema, inferFormats, budget, depth + 1, refStack),
    )
    const objectBranches = branches.filter((b): b is IrObjectType => b.kind === "object")
    if (objectBranches.length === branches.length && objectBranches.length > 0) {
      const merged = mergeAllOfObjects(objectBranches, depth + 1)
      if (titleHint && !merged.nameHint) merged.nameHint = titleHint
      return combineWithNullable(merged, nullableFlag)
    }
    let acc = branches[0]
    for (let i = 1; i < branches.length; i += 1) {
      acc = mergeIrTypes(acc, branches[i], depth + 1)
    }
    return combineWithNullable(acc, nullableFlag)
  }

  // Handle oneOf / anyOf
  const unionList = Array.isArray(node.oneOf)
    ? node.oneOf
    : Array.isArray(node.anyOf)
      ? node.anyOf
      : null
  if (unionList && unionList.length > 0) {
    const branches = unionList.map((branch) =>
      parseSchemaNode(branch, rootSchema, inferFormats, budget, depth + 1, refStack),
    )
    const combined = buildSchemaUnion(branches, depth + 1)
    return combineWithNullable(combined, nullableFlag)
  }

  // Handle type array e.g. ["string", "null"] or ["integer", "string"]
  if (Array.isArray(node.type) && node.type.length > 0) {
    const members: IrType[] = []
    for (const subType of node.type) {
      if (typeof subType !== "string") continue
      members.push(
        parseSchemaByType(subType, node, rootSchema, inferFormats, budget, depth, refStack, titleHint),
      )
    }
    const combined = buildSchemaUnion(members, depth + 1)
    return combineWithNullable(combined, nullableFlag)
  }

  // Determine explicit or implied single type
  let explicitType: string | undefined = typeof node.type === "string" ? node.type : undefined
  if (!explicitType) {
    if (isPlainObject(node.properties) || node.additionalProperties !== undefined) {
      explicitType = "object"
    } else if (node.items !== undefined || Array.isArray(node.prefixItems)) {
      explicitType = "array"
    }
  }

  if (explicitType) {
    const base = parseSchemaByType(
      explicitType,
      node,
      rootSchema,
      inferFormats,
      budget,
      depth,
      refStack,
      titleHint,
    )
    return combineWithNullable(base, nullableFlag)
  }

  return combineWithNullable({ kind: "any" }, nullableFlag)
}

function parseSchemaByType(
  schemaType: string,
  node: Record<string, unknown>,
  rootSchema: Record<string, unknown>,
  inferFormats: boolean,
  budget: BudgetTracker,
  depth: number,
  refStack: string[],
  titleHint?: string,
): IrType {
  switch (schemaType) {
    case "null":
      return { kind: "null" }
    case "boolean":
      return { kind: "boolean" }
    case "integer":
      return { kind: "integer" }
    case "number":
      return { kind: "number" }
    case "string": {
      const format = inferFormats ? normalizeSchemaFormat(node.format) : undefined
      return format ? { kind: "string", format } : { kind: "string" }
    }
    case "array": {
      if (Array.isArray(node.prefixItems) && node.prefixItems.length > 0) {
        const tupleTypes = node.prefixItems.map((item) =>
          parseSchemaNode(item, rootSchema, inferFormats, budget, depth + 1, refStack),
        )
        return { kind: "array", element: buildSchemaUnion(tupleTypes, depth + 1) }
      }
      if (Array.isArray(node.items) && node.items.length > 0) {
        const tupleTypes = node.items.map((item) =>
          parseSchemaNode(item, rootSchema, inferFormats, budget, depth + 1, refStack),
        )
        return { kind: "array", element: buildSchemaUnion(tupleTypes, depth + 1) }
      }
      if (node.items !== undefined) {
        const elem = parseSchemaNode(node.items, rootSchema, inferFormats, budget, depth + 1, refStack)
        return { kind: "array", element: elem }
      }
      return { kind: "array", element: { kind: "any" } }
    }
    case "object": {
      const props = isPlainObject(node.properties) ? node.properties : null
      const propKeys = props ? Object.keys(props) : []
      const requiredSet = new Set<string>(
        Array.isArray(node.required)
          ? node.required.filter((item): item is string => typeof item === "string")
          : [],
      )

      // Pure dictionary / map schema (no properties, has additionalProperties)
      if (propKeys.length === 0 && node.additionalProperties !== undefined && node.additionalProperties !== false) {
        const valType: IrType =
          node.additionalProperties === true
            ? { kind: "any" }
            : parseSchemaNode(
                node.additionalProperties,
                rootSchema,
                inferFormats,
                budget,
                depth + 1,
                refStack,
              )
        return { kind: "record", value: valType }
      }

      const fields: IrField[] = []
      if (props) {
        for (const key of propKeys) {
          const propSchema = props[key]
          const parsedProp = parseSchemaNode(
            propSchema,
            rootSchema,
            inferFormats,
            budget,
            depth + 1,
            refStack,
          )
          const { base, nullable } = splitNullableType(parsedProp)
          const description =
            isPlainObject(propSchema) && typeof propSchema.description === "string"
              ? propSchema.description
              : undefined
          fields.push({
            originalKey: key,
            type: base,
            optional: !requiredSet.has(key),
            nullable,
            description,
          })
        }
      }

      let additionalProperties: IrType | boolean | undefined
      if (typeof node.additionalProperties === "boolean") {
        additionalProperties = node.additionalProperties
      } else if (isPlainObject(node.additionalProperties)) {
        additionalProperties = parseSchemaNode(
          node.additionalProperties,
          rootSchema,
          inferFormats,
          budget,
          depth + 1,
          refStack,
        )
      }

      return {
        kind: "object",
        fields,
        nameHint: titleHint,
        additionalProperties,
      }
    }
    default:
      return { kind: "any" }
  }
}

function countSchemaDefs(schema: Record<string, unknown>): number {
  let count = 0
  if (isPlainObject(schema.$defs)) count += Object.keys(schema.$defs).length
  if (isPlainObject(schema.definitions)) count += Object.keys(schema.definitions).length
  return count
}

// ---------------------------------------------------------------------------
// Named Type Extraction & Conflict-Free Deduplication
// ---------------------------------------------------------------------------

function irSignature(type: IrType): string {
  switch (type.kind) {
    case "any":
    case "null":
    case "boolean":
    case "integer":
    case "number":
      return type.kind
    case "string":
      return type.format ? `string<${type.format}>` : "string"
    case "enum":
      return `enum(${type.values.map((v) => JSON.stringify(v)).join(",")})`
    case "array":
      return `array<${irSignature(type.element)}>`
    case "record":
      return `record<${irSignature(type.value)}>`
    case "union":
      return `union(${type.members.map((m) => irSignature(m)).join("|")})`
    case "object": {
      const fieldSigs = type.fields
        .map(
          (f) =>
            `${JSON.stringify(f.originalKey)}${f.optional ? "?" : ""}${f.nullable ? "|null" : ""}:${irSignature(f.type)}`,
        )
        .join(";")
      return `{${fieldSigs}}`
    }
  }
}

interface ExtractedTypes {
  /** Top-down order: Root first, then nested types in encounter order. */
  topDown: NamedObjectDef[]
  /** Bottom-up order: dependencies declared before dependents (for Zod / Python). */
  bottomUp: NamedObjectDef[]
  /** Maps every IrObjectType instance to its assigned named type identifier. */
  objectNames: Map<IrObjectType, string>
}

function extractNamedTypes(rootType: IrType, rootName: string): ExtractedTypes {
  const objectNames = new Map<IrObjectType, string>()
  const nameToDef = new Map<string, NamedObjectDef>()
  const refToDef = new Map<string, NamedObjectDef>()
  const topDown: NamedObjectDef[] = []
  const bottomUp: NamedObjectDef[] = []

  const registerTypeLimit = () => {
    if (nameToDef.size >= JSON_TO_TYPES_LIMITS.maxNamedTypes) {
      throw new JsonToTypesError({
        code: "maxTypesExceeded",
        message: `Generated type count exceeds limit of ${JSON_TO_TYPES_LIMITS.maxNamedTypes}.`,
        limit: JSON_TO_TYPES_LIMITS.maxNamedTypes,
      })
    }
  }

  const pickUniqueName = (
    preferred: string,
    parentName: string | null,
    signature: string,
    refKey?: string,
  ): { name: string; reused: boolean } => {
    if (refKey) {
      const existingByRef = refToDef.get(refKey)
      if (existingByRef && existingByRef.signature === signature) {
        return { name: existingByRef.name, reused: true }
      }
    }

    const reservedRoot = rootType.kind !== "object" ? rootName : null
    const base = toPascalCase(preferred, "Item")
    if (base !== reservedRoot) {
      const existing = nameToDef.get(base)
      if (!existing) {
        return { name: base, reused: false }
      }
      if (existing.signature === signature) {
        return { name: existing.name, reused: true }
      }
    }

    if (parentName && !base.startsWith(parentName)) {
      const contextual = `${parentName}${base}`
      if (contextual !== reservedRoot) {
        const existingCtx = nameToDef.get(contextual)
        if (!existingCtx) return { name: contextual, reused: false }
        if (existingCtx.signature === signature) return { name: existingCtx.name, reused: true }
      }
    }

    let suffix = 2
    while (suffix < 10_000) {
      const candidate = `${base}${suffix}`
      if (candidate !== reservedRoot) {
        const existingNum = nameToDef.get(candidate)
        if (!existingNum) return { name: candidate, reused: false }
        if (existingNum.signature === signature) return { name: existingNum.name, reused: true }
      }
      suffix += 1
    }
    return { name: `${base}${Date.now()}`, reused: false }
  }

  const visit = (type: IrType, suggestedName: string, parentName: string | null, isRoot: boolean): void => {
    switch (type.kind) {
      case "object": {
        const sig = irSignature(type)
        const preferred = isRoot ? rootName : type.nameHint || suggestedName
        const { name, reused } = isRoot
          ? { name: rootName, reused: false }
          : pickUniqueName(preferred, parentName, sig, type.refKey)

        objectNames.set(type, name)
        if (reused) {
          // Ensure children inside reused duplicate object instances also map to their type names
          for (const field of type.fields) {
            const childName = toPascalCase(field.originalKey, "Field")
            visit(field.type, childName, name, false)
          }
          return
        }

        registerTypeLimit()
        const def: NamedObjectDef = {
          name,
          object: type,
          signature: sig,
          refKey: type.refKey,
        }
        nameToDef.set(name, def)
        if (type.refKey) refToDef.set(type.refKey, def)
        topDown.push(def)

        for (const field of type.fields) {
          const childName = toPascalCase(field.originalKey, "Field")
          visit(field.type, childName, name, false)
        }
        if (type.additionalProperties && typeof type.additionalProperties === "object") {
          visit(type.additionalProperties, `${name}Value`, name, false)
        }

        bottomUp.push(def)
        return
      }
      case "array": {
        const singular = singularizeWord(suggestedName)
        const itemName = singular !== suggestedName ? singular : `${suggestedName}Item`
        visit(type.element, itemName, parentName, false)
        return
      }
      case "record": {
        visit(type.value, `${suggestedName}Value`, parentName, false)
        return
      }
      case "union": {
        let objIdx = 0
        for (const member of type.members) {
          if (member.kind === "object") {
            objIdx += 1
            const hint = member.nameHint || (objIdx === 1 ? suggestedName : `${suggestedName}Variant${objIdx}`)
            visit(member, hint, parentName, false)
          } else {
            visit(member, suggestedName, parentName, false)
          }
        }
        return
      }
      default:
        return
    }
  }

  visit(rootType, rootName, null, true)
  return { topDown, bottomUp, objectNames }
}

// ---------------------------------------------------------------------------
// Summary Statistics Collector
// ---------------------------------------------------------------------------

function collectStats(rootType: IrType): {
  optionalFieldCount: number
  nullableFieldCount: number
  detectedFormats: SemanticStringFormat[]
} {
  let optionalFieldCount = 0
  let nullableFieldCount = 0
  const formats = new Set<SemanticStringFormat>()

  const walk = (type: IrType) => {
    switch (type.kind) {
      case "string":
        if (type.format) formats.add(type.format)
        return
      case "array":
        walk(type.element)
        return
      case "record":
        walk(type.value)
        return
      case "union":
        for (const m of type.members) walk(m)
        return
      case "object":
        for (const f of type.fields) {
          if (f.optional) optionalFieldCount += 1
          if (f.nullable) nullableFieldCount += 1
          walk(f.type)
        }
        return
      default:
        return
    }
  }

  walk(rootType)
  return {
    optionalFieldCount,
    nullableFieldCount,
    detectedFormats: Array.from(formats),
  }
}

// ---------------------------------------------------------------------------
// Generator 1: TypeScript
// ---------------------------------------------------------------------------

const TS_VALID_IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/

function formatTsKey(key: string): string {
  return TS_VALID_IDENT.test(key) ? key : JSON.stringify(key)
}

function generateTypeScript(
  rootType: IrType,
  rootName: string,
  extracted: ExtractedTypes,
  options: GeneratorOptions,
): string {
  const exp = options.tsExport ? "export " : ""
  const ro = options.tsReadonly ? "readonly " : ""

  const renderInlineObject = (obj: IrObjectType, indentLevel: number): string => {
    if (obj.fields.length === 0) {
      if (obj.additionalProperties && typeof obj.additionalProperties === "object") {
        return `Record<string, ${renderType(obj.additionalProperties, indentLevel)}>`
      }
      return "Record<string, unknown>"
    }
    const pad = "  ".repeat(indentLevel + 1)
    const closePad = "  ".repeat(indentLevel)
    const lines = obj.fields.map((field) => {
      const key = formatTsKey(field.originalKey)
      const opt = field.optional ? "?" : ""
      let fieldType = renderType(field.type, indentLevel + 1)
      if (field.nullable && field.type.kind !== "null") {
        fieldType = `${fieldType} | null`
      }
      return `${pad}${ro}${key}${opt}: ${fieldType};`
    })
    return `{\n${lines.join("\n")}\n${closePad}}`
  }

  const renderType = (type: IrType, indentLevel: number): string => {
    switch (type.kind) {
      case "any":
        return "unknown"
      case "null":
        return "null"
      case "boolean":
        return "boolean"
      case "integer":
      case "number":
        return "number"
      case "string":
        return "string"
      case "enum":
        return type.values.map((v) => JSON.stringify(v)).join(" | ")
      case "array": {
        const inner = renderType(type.element, indentLevel)
        const needsParens =
          type.element.kind === "union" ||
          (type.element.kind === "enum" && type.element.values.length > 1) ||
          (options.tsReadonly && type.element.kind === "array")
        const base = needsParens ? `(${inner})` : inner
        return options.tsReadonly ? `readonly ${base}[]` : `${base}[]`
      }
      case "record":
        return `Record<string, ${renderType(type.value, indentLevel)}>`
      case "union":
        return type.members.map((m) => renderType(m, indentLevel)).join(" | ")
      case "object": {
        if (options.extractNestedTypes) {
          const named = extracted.objectNames.get(type)
          if (named) return named
        }
        return renderInlineObject(type, indentLevel)
      }
    }
  }

  const renderObjectDecl = (name: string, obj: IrObjectType): string => {
    const bodyLines = obj.fields.map((field) => {
      const key = formatTsKey(field.originalKey)
      const opt = field.optional ? "?" : ""
      let fieldType = renderType(field.type, 1)
      if (field.nullable && field.type.kind !== "null") {
        fieldType = `${fieldType} | null`
      }
      return `  ${ro}${key}${opt}: ${fieldType};`
    })
    if (options.tsKind === "interface") {
      if (bodyLines.length === 0) return `${exp}interface ${name} {}`
      return `${exp}interface ${name} {\n${bodyLines.join("\n")}\n}`
    }
    if (bodyLines.length === 0) return `${exp}type ${name} = Record<string, unknown>;`
    return `${exp}type ${name} = {\n${bodyLines.join("\n")}\n};`
  }

  if (!options.extractNestedTypes) {
    if (rootType.kind === "object") {
      return renderObjectDecl(rootName, rootType)
    }
    return `${exp}type ${rootName} = ${renderType(rootType, 0)};`
  }

  const blocks: string[] = []
  if (rootType.kind !== "object") {
    blocks.push(`${exp}type ${rootName} = ${renderType(rootType, 0)};`)
  }
  for (const def of extracted.topDown) {
    blocks.push(renderObjectDecl(def.name, def.object))
  }
  return blocks.join("\n\n")
}

// ---------------------------------------------------------------------------
// Generator 2: Zod Schema
// ---------------------------------------------------------------------------

function zodSchemaVarName(typeName: string): string {
  return typeName.endsWith("Schema") ? typeName : `${typeName}Schema`
}

function zodInferredTypeName(typeName: string): string {
  return typeName.endsWith("Schema") ? `${typeName.slice(0, -6) || "Root"}Type` : typeName
}

function generateZod(
  rootType: IrType,
  rootName: string,
  extracted: ExtractedTypes,
  options: GeneratorOptions,
): string {
  const exp = options.tsExport ? "export " : ""
  const schemaVarByTypeName = new Map<string, string>()
  const usedSchemaNames = new Set<string>()

  const allocateSchemaVarName = (typeName: string): string => {
    const existing = schemaVarByTypeName.get(typeName)
    if (existing) return existing
    const preferred = zodSchemaVarName(typeName)
    let candidate = preferred
    let suffix = 2
    while (usedSchemaNames.has(candidate)) {
      candidate = `${preferred}${suffix}`
      suffix += 1
    }
    usedSchemaNames.add(candidate)
    schemaVarByTypeName.set(typeName, candidate)
    return candidate
  }

  if (rootType.kind !== "object") {
    allocateSchemaVarName(rootName)
  }
  for (const def of extracted.topDown) {
    allocateSchemaVarName(def.name)
  }

  const renderStringFormat = (format?: SemanticStringFormat): string => {
    if (!options.inferStringFormats || !format) return "z.string()"
    switch (format) {
      case "date-time":
        return "z.string().datetime()"
      case "date":
        return "z.string().date()"
      case "email":
        return "z.string().email()"
      case "uuid":
        return "z.string().uuid()"
      case "uri":
        return "z.string().url()"
      case "ipv4":
        return 'z.string().ip({ version: "v4" })'
    }
  }

  const renderObjectBody = (obj: IrObjectType, indentLevel: number): string => {
    if (obj.fields.length === 0) return "z.object({})"
    const pad = "  ".repeat(indentLevel + 1)
    const closePad = "  ".repeat(indentLevel)
    const lines = obj.fields.map((field) => {
      const key = formatTsKey(field.originalKey)
      let expr = renderZodType(field.type, indentLevel + 1)
      if (field.nullable && field.type.kind !== "null") {
        expr = `${expr}.nullable()`
      }
      if (field.optional) {
        expr = `${expr}.optional()`
      }
      return `${pad}${key}: ${expr},`
    })
    return `z.object({\n${lines.join("\n")}\n${closePad}})`
  }

  const renderZodType = (type: IrType, indentLevel: number): string => {
    switch (type.kind) {
      case "any":
        return "z.unknown()"
      case "null":
        return "z.null()"
      case "boolean":
        return "z.boolean()"
      case "integer":
        return "z.number().int()"
      case "number":
        return "z.number()"
      case "string":
        return renderStringFormat(type.format)
      case "enum": {
        if (type.values.length === 1) {
          return `z.literal(${JSON.stringify(type.values[0])})`
        }
        if (type.values.every((v): v is string => typeof v === "string")) {
          return `z.enum([${type.values.map((v) => JSON.stringify(v)).join(", ")}])`
        }
        return `z.union([${type.values.map((v) => `z.literal(${JSON.stringify(v)})`).join(", ")}])`
      }
      case "array":
        return `z.array(${renderZodType(type.element, indentLevel)})`
      case "record":
        return `z.record(z.string(), ${renderZodType(type.value, indentLevel)})`
      case "union": {
        if (type.members.length === 1) return renderZodType(type.members[0], indentLevel)
        return `z.union([${type.members.map((m) => renderZodType(m, indentLevel)).join(", ")}])`
      }
      case "object": {
        if (options.extractNestedTypes) {
          const named = extracted.objectNames.get(type)
          if (named) return allocateSchemaVarName(named)
        }
        return renderObjectBody(type, indentLevel)
      }
    }
  }

  const blocks: string[] = ['import { z } from "zod";']

  if (!options.extractNestedTypes) {
    const schemaName = allocateSchemaVarName(rootName)
    const typeName = zodInferredTypeName(rootName)
    const expr = rootType.kind === "object" ? renderObjectBody(rootType, 0) : renderZodType(rootType, 0)
    blocks.push(`${exp}const ${schemaName} = ${expr};`)
    blocks.push(`${exp}type ${typeName} = z.infer<typeof ${schemaName}>;`)
    return blocks.join("\n\n")
  }

  // Bottom-up declaration order so every referenced schema exists before use!
  for (const def of extracted.bottomUp) {
    const schemaName = allocateSchemaVarName(def.name)
    blocks.push(`${exp}const ${schemaName} = ${renderObjectBody(def.object, 0)};`)
  }

  const rootSchemaName = allocateSchemaVarName(rootName)
  const rootInferredName = zodInferredTypeName(rootName)
  if (rootType.kind !== "object") {
    blocks.push(`${exp}const ${rootSchemaName} = ${renderZodType(rootType, 0)};`)
  }
  blocks.push(`${exp}type ${rootInferredName} = z.infer<typeof ${rootSchemaName}>;`)

  return blocks.join("\n\n")
}

// ---------------------------------------------------------------------------
// Generator 3: Go (struct)
// ---------------------------------------------------------------------------

function escapeGoTagValue(raw: string): string {
  return raw.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/`/g, "")
}

function goTypeFor(type: IrType, extracted: ExtractedTypes): string {
  switch (type.kind) {
    case "any":
    case "null":
      return "any"
    case "boolean":
      return "bool"
    case "integer":
      return "int64"
    case "number":
      return "float64"
    case "string":
      return "string"
    case "enum": {
      if (type.values.every((v) => typeof v === "string")) return "string"
      if (type.values.every((v) => typeof v === "number" && Number.isInteger(v))) return "int64"
      if (type.values.every((v) => typeof v === "number")) return "float64"
      if (type.values.every((v) => typeof v === "boolean")) return "bool"
      return "any"
    }
    case "array":
      return `[]${goTypeFor(type.element, extracted)}`
    case "record":
      return `map[string]${goTypeFor(type.value, extracted)}`
    case "union": {
      const { base } = splitNullableType(type)
      if (base.kind !== "union") return goTypeFor(base, extracted)
      return "any"
    }
    case "object":
      return extracted.objectNames.get(type) ?? "map[string]any"
  }
}

function isGoNilableType(goType: string): boolean {
  return goType === "any" || goType.startsWith("[]") || goType.startsWith("map[")
}

function generateGo(
  rootType: IrType,
  rootName: string,
  extracted: ExtractedTypes,
  options: GeneratorOptions,
): string {
  const blocks: string[] = ["package types"]

  if (rootType.kind !== "object") {
    blocks.push(`type ${rootName} ${goTypeFor(rootType, extracted)}`)
  }

  for (const def of extracted.topDown) {
    if (def.object.fields.length === 0) {
      blocks.push(`type ${def.name} struct{}`)
      continue
    }

    const usedNames = new Set<string>()
    const rows = def.object.fields.map((field) => {
      const baseName = toGoExportedName(field.originalKey, "Field")
      let fieldName = baseName
      let suffix = 2
      while (usedNames.has(fieldName)) {
        fieldName = `${baseName}${suffix}`
        suffix += 1
      }
      usedNames.add(fieldName)

      let fieldType = goTypeFor(field.type, extracted)
      if ((field.optional || field.nullable) && !isGoNilableType(fieldType)) {
        fieldType = `*${fieldType}`
      }
      const omit = field.optional && options.goOmitEmpty ? ",omitempty" : ""
      const tagKey = escapeGoTagValue(field.originalKey)
      const tag = `\`json:"${tagKey}${omit}"\``
      return { fieldName, fieldType, tag }
    })

    const maxNameLen = Math.max(...rows.map((r) => r.fieldName.length))
    const maxTypeLen = Math.max(...rows.map((r) => r.fieldType.length))
    const body = rows
      .map(
        (r) =>
          `\t${r.fieldName.padEnd(maxNameLen)} ${r.fieldType.padEnd(maxTypeLen)} ${r.tag}`,
      )
      .join("\n")
    blocks.push(`type ${def.name} struct {\n${body}\n}`)
  }

  return blocks.join("\n\n")
}

// ---------------------------------------------------------------------------
// Generator 4: Rust (serde)
// ---------------------------------------------------------------------------

const RUST_RAW_FORBIDDEN = new Set(["self", "Self", "super", "crate"])
const RUST_KEYWORDS = new Set([
  "as",
  "async",
  "await",
  "break",
  "const",
  "continue",
  "dyn",
  "else",
  "enum",
  "extern",
  "false",
  "fn",
  "for",
  "if",
  "impl",
  "in",
  "let",
  "loop",
  "match",
  "mod",
  "move",
  "mut",
  "pub",
  "ref",
  "return",
  "static",
  "struct",
  "trait",
  "true",
  "type",
  "unsafe",
  "use",
  "where",
  "while",
  "abstract",
  "become",
  "box",
  "do",
  "final",
  "macro",
  "override",
  "priv",
  "try",
  "typeof",
  "unsized",
  "virtual",
  "yield",
])

function rustStructName(name: string): string {
  if (name === "Self") return "SelfModel"
  return name
}

function rustFieldIdent(originalKey: string, used: Set<string>): { ident: string; needsRename: boolean } {
  const snake = toSnakeCase(originalKey, "field")
  let baseRaw = snake
  if (RUST_RAW_FORBIDDEN.has(baseRaw)) {
    baseRaw = `${baseRaw}_field`
  }

  let candidate = baseRaw
  let suffix = 2
  while (used.has(candidate)) {
    candidate = `${baseRaw}_${suffix}`
    suffix += 1
  }
  used.add(candidate)

  const isKeyword = RUST_KEYWORDS.has(candidate)
  const ident = isKeyword ? `r#${candidate}` : candidate
  const needsRename = candidate !== originalKey || isKeyword
  return { ident, needsRename }
}

function generateRust(
  rootType: IrType,
  rootName: string,
  extracted: ExtractedTypes,
  options: GeneratorOptions,
): string {
  let usesHashMap = false

  const rustTypeFor = (type: IrType): string => {
    switch (type.kind) {
      case "any":
      case "null":
        return "serde_json::Value"
      case "boolean":
        return "bool"
      case "integer":
        return "i64"
      case "number":
        return "f64"
      case "string":
        return "String"
      case "enum": {
        if (type.values.every((v) => typeof v === "string")) return "String"
        if (type.values.every((v) => typeof v === "number" && Number.isInteger(v))) return "i64"
        if (type.values.every((v) => typeof v === "number")) return "f64"
        if (type.values.every((v) => typeof v === "boolean")) return "bool"
        return "serde_json::Value"
      }
      case "array":
        return `Vec<${rustTypeFor(type.element)}>`
      case "record":
        usesHashMap = true
        return `HashMap<String, ${rustTypeFor(type.value)}>`
      case "union": {
        const { base, nullable } = splitNullableType(type)
        if (base.kind !== "union") {
          const inner = rustTypeFor(base)
          return nullable ? `Option<${inner}>` : inner
        }
        return "serde_json::Value"
      }
      case "object":
        return rustStructName(extracted.objectNames.get(type) ?? "serde_json::Value")
    }
  }

  const bodyBlocks: string[] = []
  const safeRoot = rustStructName(rootName)

  if (rootType.kind !== "object") {
    bodyBlocks.push(`pub type ${safeRoot} = ${rustTypeFor(rootType)};`)
  }

  for (const def of extracted.topDown) {
    const structName = rustStructName(def.name)
    if (def.object.fields.length === 0) {
      bodyBlocks.push(`#[derive(Debug, Clone, Serialize, Deserialize)]\npub struct ${structName} {}`)
      continue
    }

    const used = new Set<string>()
    const lines: string[] = []
    for (const field of def.object.fields) {
      const { ident, needsRename } = rustFieldIdent(field.originalKey, used)
      const baseType = rustTypeFor(field.type)
      const isOption = field.optional || field.nullable || field.type.kind === "null"
      const rustType = isOption && !baseType.startsWith("Option<") ? `Option<${baseType}>` : baseType

      const serdeAttrs: string[] = []
      if (needsRename) {
        serdeAttrs.push(`rename = ${JSON.stringify(field.originalKey)}`)
      }
      if (field.optional) {
        if (options.rustSerdeDefault) serdeAttrs.push("default")
        serdeAttrs.push('skip_serializing_if = "Option::is_none"')
      }

      if (serdeAttrs.length > 0) {
        lines.push(`    #[serde(${serdeAttrs.join(", ")})]`)
      }
      lines.push(`    pub ${ident}: ${rustType},`)
    }
    bodyBlocks.push(
      `#[derive(Debug, Clone, Serialize, Deserialize)]\npub struct ${structName} {\n${lines.join("\n")}\n}`,
    )
  }

  const imports: string[] = ["use serde::{Deserialize, Serialize};"]
  if (usesHashMap) imports.push("use std::collections::HashMap;")
  return `${imports.join("\n")}\n\n${bodyBlocks.join("\n\n")}`
}

// ---------------------------------------------------------------------------
// Generator 5: Python (Pydantic v2 BaseModel & TypedDict)
// ---------------------------------------------------------------------------

const PYTHON_KEYWORDS = new Set([
  "False",
  "None",
  "True",
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "try",
  "while",
  "with",
  "yield",
  "match",
  "case",
  "type",
])

const PY_VALID_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/

function isValidPythonIdent(name: string): boolean {
  return PY_VALID_IDENT.test(name) && !PYTHON_KEYWORDS.has(name)
}

function pyFieldIdent(originalKey: string, used: Set<string>): { ident: string; needsAlias: boolean } {
  let base = toSnakeCase(originalKey, "field")
  if (PYTHON_KEYWORDS.has(base) || base.startsWith("__") || base === "model_config") {
    base = `${base}_`
  }
  let candidate = base
  let suffix = 2
  while (used.has(candidate)) {
    candidate = `${base}_${suffix}`
    suffix += 1
  }
  used.add(candidate)
  return { ident: candidate, needsAlias: candidate !== originalKey }
}

function formatPyLiteral(value: string | number | boolean): string {
  if (typeof value === "boolean") return value ? "True" : "False"
  return JSON.stringify(value)
}

function generatePython(
  rootType: IrType,
  rootName: string,
  extracted: ExtractedTypes,
  options: GeneratorOptions,
): string {
  const typingImports = new Set<string>()
  const pydanticImports = new Set<string>()

  const pyTypeFor = (type: IrType): string => {
    switch (type.kind) {
      case "any":
      case "null":
        typingImports.add("Any")
        return "Any"
      case "boolean":
        return "bool"
      case "integer":
        return "int"
      case "number":
        return "float"
      case "string":
        return "str"
      case "enum": {
        typingImports.add("Literal")
        return `Literal[${type.values.map(formatPyLiteral).join(", ")}]`
      }
      case "array":
        return `list[${pyTypeFor(type.element)}]`
      case "record":
        return `dict[str, ${pyTypeFor(type.value)}]`
      case "union": {
        const { base, nullable } = splitNullableType(type)
        if (base.kind !== "union") {
          const inner = pyTypeFor(base)
          if (nullable) {
            typingImports.add("Optional")
            return `Optional[${inner}]`
          }
          return inner
        }
        typingImports.add("Union")
        const rendered = base.members.map((m) => pyTypeFor(m))
        const unionStr = `Union[${rendered.join(", ")}]`
        if (nullable) {
          typingImports.add("Optional")
          return `Optional[${unionStr}]`
        }
        return unionStr
      }
      case "object":
        return extracted.objectNames.get(type) ?? "dict[str, Any]"
    }
  }

  const classBlocks: string[] = []

  if (options.pythonStyle === "pydantic") {
    pydanticImports.add("BaseModel")

    for (const def of extracted.bottomUp) {
      if (def.object.fields.length === 0) {
        classBlocks.push(`class ${def.name}(BaseModel):\n    pass`)
        continue
      }

      const used = new Set<string>()
      let hasAlias = false
      const lines: string[] = []

      for (const field of def.object.fields) {
        const { ident, needsAlias } = pyFieldIdent(field.originalKey, used)
        if (needsAlias) hasAlias = true

        const baseType = pyTypeFor(field.type)
        const isOptOrNull = field.optional || field.nullable || field.type.kind === "null"
        let annotated = baseType
        if (isOptOrNull) {
          typingImports.add("Optional")
          annotated = `Optional[${baseType}]`
        }

        if (needsAlias) {
          pydanticImports.add("Field")
          const aliasArg = `alias=${JSON.stringify(field.originalKey)}`
          if (isOptOrNull) {
            lines.push(`    ${ident}: ${annotated} = Field(default=None, ${aliasArg})`)
          } else {
            lines.push(`    ${ident}: ${annotated} = Field(${aliasArg})`)
          }
        } else if (isOptOrNull) {
          lines.push(`    ${ident}: ${annotated} = None`)
        } else {
          lines.push(`    ${ident}: ${annotated}`)
        }
      }

      const headerLines: string[] = [`class ${def.name}(BaseModel):`]
      if (hasAlias) {
        pydanticImports.add("ConfigDict")
        headerLines.push("    model_config = ConfigDict(populate_by_name=True)")
      }
      classBlocks.push([...headerLines, ...lines].join("\n"))
    }

    if (rootType.kind !== "object") {
      classBlocks.push(`${rootName} = ${pyTypeFor(rootType)}`)
    }
  } else {
    // TypedDict
    typingImports.add("TypedDict")

    for (const def of extracted.bottomUp) {
      if (def.object.fields.length === 0) {
        classBlocks.push(`class ${def.name}(TypedDict):\n    pass`)
        continue
      }

      const canUseClassSyntax = def.object.fields.every((f) => isValidPythonIdent(f.originalKey))
      if (canUseClassSyntax) {
        const lines = def.object.fields.map((field) => {
          let annotated = pyTypeFor(field.type)
          if (field.nullable || field.type.kind === "null") {
            typingImports.add("Optional")
            annotated = `Optional[${annotated}]`
          }
          if (field.optional) {
            typingImports.add("NotRequired")
            annotated = `NotRequired[${annotated}]`
          }
          return `    ${field.originalKey}: ${annotated}`
        })
        classBlocks.push(`class ${def.name}(TypedDict):\n${lines.join("\n")}`)
      } else {
        const entries = def.object.fields.map((field) => {
          let annotated = pyTypeFor(field.type)
          if (field.nullable || field.type.kind === "null") {
            typingImports.add("Optional")
            annotated = `Optional[${annotated}]`
          }
          if (field.optional) {
            typingImports.add("NotRequired")
            annotated = `NotRequired[${annotated}]`
          }
          return `    ${JSON.stringify(field.originalKey)}: ${annotated},`
        })
        classBlocks.push(
          `${def.name} = TypedDict(${JSON.stringify(def.name)}, {\n${entries.join("\n")}\n})`,
        )
      }
    }

    if (rootType.kind !== "object") {
      classBlocks.push(`${rootName} = ${pyTypeFor(rootType)}`)
    }
  }

  const imports: string[] = []
  if (typingImports.size > 0) {
    imports.push(`from typing import ${Array.from(typingImports).sort().join(", ")}`)
  }
  if (pydanticImports.size > 0) {
    imports.push(`from pydantic import ${Array.from(pydanticImports).sort().join(", ")}`)
  }

  return imports.length > 0 ? `${imports.join("\n")}\n\n\n${classBlocks.join("\n\n\n")}` : classBlocks.join("\n\n\n")
}

// ---------------------------------------------------------------------------
// Generator 6: Java (record) & Kotlin (data class)
// ---------------------------------------------------------------------------

const JAVA_KEYWORDS = new Set([
  "abstract",
  "assert",
  "boolean",
  "break",
  "byte",
  "case",
  "catch",
  "char",
  "class",
  "const",
  "continue",
  "default",
  "do",
  "double",
  "else",
  "enum",
  "extends",
  "final",
  "finally",
  "float",
  "for",
  "goto",
  "if",
  "implements",
  "import",
  "instanceof",
  "int",
  "interface",
  "long",
  "native",
  "new",
  "null",
  "package",
  "private",
  "protected",
  "public",
  "record",
  "return",
  "short",
  "static",
  "strictfp",
  "super",
  "switch",
  "synchronized",
  "this",
  "throw",
  "throws",
  "transient",
  "true",
  "false",
  "try",
  "var",
  "void",
  "volatile",
  "while",
  "yield",
])

function javaFieldIdent(originalKey: string, used: Set<string>): string {
  let base = toCamelCase(originalKey, "field")
  if (JAVA_KEYWORDS.has(base)) {
    base = `${base}Value`
  }
  let candidate = base
  let suffix = 2
  while (used.has(candidate)) {
    candidate = `${base}${suffix}`
    suffix += 1
  }
  used.add(candidate)
  return candidate
}

function generateJava(rootType: IrType, rootName: string, extracted: ExtractedTypes): string {
  let usesList = false
  let usesMap = false
  let usesJsonProperty = false

  const javaTypeFor = (type: IrType, boxed: boolean): string => {
    switch (type.kind) {
      case "any":
      case "null":
        return "Object"
      case "boolean":
        return boxed ? "Boolean" : "boolean"
      case "integer":
        return boxed ? "Long" : "long"
      case "number":
        return boxed ? "Double" : "double"
      case "string":
        return "String"
      case "enum": {
        if (type.values.every((v) => typeof v === "string")) return "String"
        if (type.values.every((v) => typeof v === "number" && Number.isInteger(v))) {
          return boxed ? "Long" : "long"
        }
        if (type.values.every((v) => typeof v === "number")) return boxed ? "Double" : "double"
        if (type.values.every((v) => typeof v === "boolean")) return boxed ? "Boolean" : "boolean"
        return "Object"
      }
      case "array":
        usesList = true
        return `List<${javaTypeFor(type.element, true)}>`
      case "record":
        usesMap = true
        return `Map<String, ${javaTypeFor(type.value, true)}>`
      case "union": {
        const { base } = splitNullableType(type)
        if (base.kind !== "union") return javaTypeFor(base, true)
        return "Object"
      }
      case "object":
        return extracted.objectNames.get(type) ?? "Object"
    }
  }

  const blocks: string[] = []

  if (rootType.kind !== "object") {
    blocks.push(`public record ${rootName}(${javaTypeFor(rootType, false)} value) {}`)
  }

  extracted.topDown.forEach((def, index) => {
    const visibility = index === 0 && rootType.kind === "object" ? "public " : ""
    if (def.object.fields.length === 0) {
      blocks.push(`${visibility}record ${def.name}() {}`)
      return
    }

    const used = new Set<string>()
    const params = def.object.fields.map((field) => {
      const ident = javaFieldIdent(field.originalKey, used)
      const isNullableOrOpt = field.optional || field.nullable || field.type.kind === "null"
      const jType = javaTypeFor(field.type, isNullableOrOpt)
      usesJsonProperty = true
      return `    @JsonProperty(${JSON.stringify(field.originalKey)}) ${jType} ${ident}`
    })
    blocks.push(`${visibility}record ${def.name}(\n${params.join(",\n")}\n) {}`)
  })

  const imports: string[] = []
  if (usesJsonProperty) imports.push("import com.fasterxml.jackson.annotation.JsonProperty;")
  if (usesList) imports.push("import java.util.List;")
  if (usesMap) imports.push("import java.util.Map;")

  return imports.length > 0 ? `${imports.join("\n")}\n\n${blocks.join("\n\n")}` : blocks.join("\n\n")
}

const KOTLIN_KEYWORDS = new Set([
  "as",
  "break",
  "class",
  "continue",
  "do",
  "else",
  "false",
  "for",
  "fun",
  "if",
  "in",
  "interface",
  "is",
  "null",
  "object",
  "package",
  "return",
  "super",
  "this",
  "throw",
  "true",
  "try",
  "typealias",
  "typeof",
  "val",
  "var",
  "when",
  "while",
])

function kotlinFieldIdent(originalKey: string, used: Set<string>): { ident: string; needsSerialName: boolean } {
  const base = toCamelCase(originalKey, "field")
  let candidate = base
  let suffix = 2
  while (used.has(candidate)) {
    candidate = `${base}${suffix}`
    suffix += 1
  }
  used.add(candidate)

  const isKeyword = KOTLIN_KEYWORDS.has(candidate)
  const ident = isKeyword ? `\`${candidate}\`` : candidate
  return { ident, needsSerialName: candidate !== originalKey || isKeyword }
}

function generateKotlin(rootType: IrType, rootName: string, extracted: ExtractedTypes): string {
  let usesSerialName = false
  let usesJsonElement = false

  const ktTypeFor = (type: IrType): string => {
    switch (type.kind) {
      case "any":
      case "null":
        usesJsonElement = true
        return "JsonElement"
      case "boolean":
        return "Boolean"
      case "integer":
        return "Long"
      case "number":
        return "Double"
      case "string":
        return "String"
      case "enum": {
        if (type.values.every((v) => typeof v === "string")) return "String"
        if (type.values.every((v) => typeof v === "number" && Number.isInteger(v))) return "Long"
        if (type.values.every((v) => typeof v === "number")) return "Double"
        if (type.values.every((v) => typeof v === "boolean")) return "Boolean"
        usesJsonElement = true
        return "JsonElement"
      }
      case "array":
        return `List<${ktTypeFor(type.element)}>`
      case "record":
        return `Map<String, ${ktTypeFor(type.value)}>`
      case "union": {
        const { base, nullable } = splitNullableType(type)
        if (base.kind !== "union") {
          const inner = ktTypeFor(base)
          return nullable ? `${inner}?` : inner
        }
        usesJsonElement = true
        return "JsonElement"
      }
      case "object":
        return extracted.objectNames.get(type) ?? "JsonElement"
    }
  }

  const blocks: string[] = []

  if (rootType.kind !== "object") {
    blocks.push(`typealias ${rootName} = ${ktTypeFor(rootType)}`)
  }

  for (const def of extracted.topDown) {
    if (def.object.fields.length === 0) {
      // Kotlin forbids `data class` with 0 constructor parameters
      blocks.push(`@Serializable\nclass ${def.name}`)
      continue
    }

    const used = new Set<string>()
    const params = def.object.fields.map((field) => {
      const { ident, needsSerialName } = kotlinFieldIdent(field.originalKey, used)
      const baseType = ktTypeFor(field.type)
      const isNullableOrOpt = field.optional || field.nullable || field.type.kind === "null"
      const ktType = isNullableOrOpt
        ? baseType.endsWith("?")
          ? `${baseType} = null`
          : `${baseType}? = null`
        : baseType

      if (needsSerialName) {
        usesSerialName = true
        return `    @SerialName(${JSON.stringify(field.originalKey)})\n    val ${ident}: ${ktType}`
      }
      return `    val ${ident}: ${ktType}`
    })

    blocks.push(`@Serializable\ndata class ${def.name}(\n${params.join(",\n")}\n)`)
  }

  const imports: string[] = []
  if (usesSerialName) imports.push("import kotlinx.serialization.SerialName")
  if (extracted.topDown.length > 0) imports.push("import kotlinx.serialization.Serializable")
  if (usesJsonElement) imports.push("import kotlinx.serialization.json.JsonElement")

  return imports.length > 0 ? `${imports.join("\n")}\n\n${blocks.join("\n\n")}` : blocks.join("\n\n")
}

// ---------------------------------------------------------------------------
// Public Entry Point
// ---------------------------------------------------------------------------

export function generateTypesFromInput(
  rawInput: string,
  partialOptions?: Partial<GeneratorOptions>,
): GenerateTypesResult {
  const options: GeneratorOptions = { ...DEFAULT_GENERATOR_OPTIONS, ...partialOptions }
  const rootName = sanitizeRootName(options.rootName)

  try {
    const parsed = parseRawInput(rawInput, options.inputMode)
    const budget: BudgetTracker = { nodes: 0 }

    let rootType: IrType
    let defsCount = 0

    if (parsed.kind === "schema" && parsed.schema) {
      defsCount = countSchemaDefs(parsed.schema)
      rootType = parseSchemaNode(
        parsed.schema,
        parsed.schema,
        options.inferStringFormats,
        budget,
        0,
        [],
      )
    } else {
      rootType = inferSamplesToIr(parsed.samples, options.inferStringFormats, budget)
    }

    const extracted = extractNamedTypes(rootType, rootName)

    let code: string
    switch (options.language) {
      case "typescript":
        code = generateTypeScript(rootType, rootName, extracted, options)
        break
      case "zod":
        code = generateZod(rootType, rootName, extracted, options)
        break
      case "go":
        code = generateGo(rootType, rootName, extracted, options)
        break
      case "rust":
        code = generateRust(rootType, rootName, extracted, options)
        break
      case "python":
        code = generatePython(rootType, rootName, extracted, options)
        break
      case "java-kotlin":
        code =
          options.jvmStyle === "kotlin"
            ? generateKotlin(rootType, rootName, extracted)
            : generateJava(rootType, rootName, extracted)
        break
    }

    const stats = collectStats(rootType)
    const { filename, extension } = getOutputFilename(rootName, options.language, options.jvmStyle)
    const namedTypes =
      rootType.kind === "object"
        ? extracted.topDown.map((d) => d.name)
        : [rootName, ...extracted.topDown.map((d) => d.name)]

    return {
      ok: true,
      code,
      rootType,
      summary: {
        detectedKind: parsed.kind,
        rootName,
        sampleCount: parsed.samples.length,
        defsCount,
        namedTypes,
        optionalFieldCount: stats.optionalFieldCount,
        nullableFieldCount: stats.nullableFieldCount,
        detectedFormats: stats.detectedFormats,
        lineCount: code.split("\n").length,
        filename,
        extension,
      },
    }
  } catch (error) {
    if (error instanceof JsonToTypesError) {
      return { ok: false, error: error.info }
    }
    return {
      ok: false,
      error: {
        code: "invalidJson",
        message: error instanceof Error ? error.message : "Failed to generate types.",
      },
    }
  }
}
