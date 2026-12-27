import { JSONPath, type ReturnObject } from "jsonpath-plus"
import { jsonErrorLocation } from "./text-location"

export type JsonQueryEngine = "jq" | "jsonata" | "jsonpath"
export type JsonQuerySampleId = "k8s-pods" | "cloud-billing" | "github-events"
export type JsonQueryOutputView = "formatted" | "raw" | "pointers"

export interface JqExecutionFlags {
  rawOutput: boolean
  compactOutput: boolean
  sortKeys: boolean
  slurp: boolean
}

export interface JsonPathExecutionOptions {
  includePointers: boolean
  strictNoEval: boolean
}

export interface JsonPathMatchEntry {
  pointer: string
  path: string
  value: unknown
}

export interface JsonQueryResult {
  engine: JsonQueryEngine
  formattedText: string
  rawText: string
  isRawOutput: boolean
  itemCount: number
  outputBytes: number
  elapsedMs: number
  engineVersion?: string
  pointers?: JsonPathMatchEntry[]
}

export interface JsonQuerySample {
  id: JsonQuerySampleId
  filename: string
  content: string
}

export interface JsonQueryRecipe {
  id: string
  engine: JsonQueryEngine
  sampleId: JsonQuerySampleId
  titleKey: string
  expression: string
  jqFlags?: Partial<JqExecutionFlags>
  jsonPathOptions?: Partial<JsonPathExecutionOptions>
}

export type JsonQueryErrorCode =
  | "emptyInput"
  | "emptyExpression"
  | "inputTooLarge"
  | "outputTooLarge"
  | "expressionTooLong"
  | "invalidJson"
  | "invalidFileType"
  | "notTextFile"
  | "unsafeJsonPath"
  | "syntaxError"
  | "executionError"
  | "timeout"
  | "cancelled"
  | "workerUnavailable"

export const JSON_QUERY_LIMITS = {
  maxInputBytes: 20 * 1024 * 1024, // 20 MB
  maxOutputBytes: 20 * 1024 * 1024, // 20 MB
  maxExpressionChars: 32 * 1024, // 32 KB
  timeoutMs: 10_000, // 10 seconds hard circuit breaker
  maxJsonPathMatches: 100_000,
  maxFilterAstDepth: 32,
  maxFilterSteps: 20_000,
  maxPointerListRender: 500,
} as const

export const JSON_QUERY_WORKER_ERR_PREFIX = "__JSON_QUERY_ERR__:"

export const DEFAULT_JQ_FLAGS: JqExecutionFlags = {
  rawOutput: false,
  compactOutput: false,
  sortKeys: false,
  slurp: false,
}

export const DEFAULT_JSONPATH_OPTIONS: JsonPathExecutionOptions = {
  includePointers: false,
  strictNoEval: false,
}

export const ALLOWED_JSON_QUERY_EXTENSIONS = new Set([
  "json",
  "ndjson",
  "jsonl",
  "txt",
])

export const ALLOWED_JSON_QUERY_MIMES = new Set([
  "application/json",
  "text/json",
  "application/x-ndjson",
  "application/ndjson",
  "application/jsonl",
  "application/jsonlines",
  "text/plain",
])

export class JsonQueryError extends Error {
  readonly code: JsonQueryErrorCode
  readonly detail: string
  readonly line?: number
  readonly column?: number

  constructor(
    code: JsonQueryErrorCode,
    detail = "",
    location?: { line?: number; column?: number },
  ) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = "JsonQueryError"
    this.code = code
    this.detail = detail
    this.line = location?.line
    this.column = location?.column
  }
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

export function resolveJsonQueryFeature(feature: string | undefined): JsonQueryEngine | null {
  if (!feature) return null
  const normalized = feature.trim().toLowerCase()
  if (normalized === "jq" || normalized === "jq-wasm" || normalized === "jq_wasm") {
    return "jq"
  }
  if (normalized === "jsonata") {
    return "jsonata"
  }
  if (normalized === "jsonpath" || normalized === "json-path" || normalized === "path") {
    return "jsonpath"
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
 * Strictly validates an uploaded JSON / NDJSON file.
 * If an explicit MIME type (other than empty or application/octet-stream) is provided,
 * it MUST be in the allowed JSON/NDJSON/text MIME allowlist and cannot be bypassed by a `.json` extension.
 */
export function validateJsonQueryFile(file: {
  name: string
  size: number
  type?: string
}): void {
  if (!file || typeof file.size !== "number" || file.size <= 0) {
    throw new JsonQueryError("emptyInput")
  }
  if (file.size > JSON_QUERY_LIMITS.maxInputBytes) {
    throw new JsonQueryError(
      "inputTooLarge",
      `${formatByteSize(file.size)} > ${formatByteSize(JSON_QUERY_LIMITS.maxInputBytes)}`,
    )
  }

  const mime = normalizeMime(file.type)
  if (mime !== "" && mime !== "application/octet-stream") {
    if (!ALLOWED_JSON_QUERY_MIMES.has(mime)) {
      throw new JsonQueryError("invalidFileType", mime)
    }
    return
  }

  const ext = extractExtension(file.name)
  if (!ALLOWED_JSON_QUERY_EXTENSIONS.has(ext)) {
    throw new JsonQueryError("invalidFileType", ext || file.name)
  }
}

/**
 * Strictly validates a raw Blob or File coming through cross-tool transfer (`useIncomingInput`).
 * Raw Blobs (non-File) must carry an explicit allowed text/JSON MIME and non-zero bounded size;
 * empty MIME or binary/document MIME blobs are rejected rather than forged as `.json`.
 */
export function validateIncomingBlob(blob: Blob): void {
  if (blob instanceof File) {
    validateJsonQueryFile(blob)
    return
  }
  if (blob.size <= 0) {
    throw new JsonQueryError("emptyInput")
  }
  if (blob.size > JSON_QUERY_LIMITS.maxInputBytes) {
    throw new JsonQueryError(
      "inputTooLarge",
      `${formatByteSize(blob.size)} > ${formatByteSize(JSON_QUERY_LIMITS.maxInputBytes)}`,
    )
  }
  const mime = normalizeMime(blob.type)
  if (!mime || !ALLOWED_JSON_QUERY_MIMES.has(mime)) {
    throw new JsonQueryError("invalidFileType", mime || "unknown")
  }
}

export function validateJsonQueryInputText(text: string): string {
  if (!text || !text.trim()) {
    throw new JsonQueryError("emptyInput")
  }
  const bytes = utf8ByteLength(text)
  if (bytes > JSON_QUERY_LIMITS.maxInputBytes) {
    throw new JsonQueryError(
      "inputTooLarge",
      `${formatByteSize(bytes)} > ${formatByteSize(JSON_QUERY_LIMITS.maxInputBytes)}`,
    )
  }
  return text
}

export function validateJsonQueryExpression(expression: string): string {
  const trimmed = expression.trim()
  if (!trimmed) {
    throw new JsonQueryError("emptyExpression")
  }
  if (trimmed.length > JSON_QUERY_LIMITS.maxExpressionChars) {
    throw new JsonQueryError(
      "expressionTooLong",
      `${trimmed.length} > ${JSON_QUERY_LIMITS.maxExpressionChars}`,
    )
  }
  return trimmed
}

export function assertOutputBytesWithinLimit(text: string): number {
  const bytes = utf8ByteLength(text)
  if (bytes > JSON_QUERY_LIMITS.maxOutputBytes) {
    throw new JsonQueryError(
      "outputTooLarge",
      `${formatByteSize(bytes)} > ${formatByteSize(JSON_QUERY_LIMITS.maxOutputBytes)}`,
    )
  }
  return bytes
}

export interface ParsedJsonInput {
  data: unknown
  isNdjson: boolean
  itemCount: number
}

/**
 * Parses standard JSON or NDJSON (newline-delimited JSON).
 * For single JSON documents, returns the parsed root directly.
 * For NDJSON streams (2+ non-empty JSON lines), returns an array of parsed line values.
 */
export function parseJsonOrNdjsonInput(text: string): ParsedJsonInput {
  const validText = validateJsonQueryInputText(text)
  try {
    const parsed = JSON.parse(validText) as unknown
    return {
      data: parsed,
      isNdjson: false,
      itemCount: Array.isArray(parsed) ? parsed.length : 1,
    }
  } catch (primaryError) {
    const lines = validText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)

    if (lines.length >= 2) {
      const parsedLines: unknown[] = []
      let allValid = true
      for (const line of lines) {
        try {
          parsedLines.push(JSON.parse(line) as unknown)
        } catch {
          allValid = false
          break
        }
      }
      if (allValid) {
        return {
          data: parsedLines,
          isNdjson: true,
          itemCount: parsedLines.length,
        }
      }
    }

    const detail = primaryError instanceof Error ? primaryError.message : String(primaryError)
    const loc = jsonErrorLocation(validText, primaryError)
    throw new JsonQueryError(
      "invalidJson",
      detail,
      loc ? { line: loc.line, column: loc.column } : undefined,
    )
  }
}

export function formatJsonInputText(text: string, mode: "pretty" | "compact"): string {
  const parsed = parseJsonOrNdjsonInput(text)
  if (parsed.isNdjson && Array.isArray(parsed.data)) {
    const formatted =
      mode === "pretty"
        ? parsed.data.map((item) => JSON.stringify(item, null, 2)).join("\n")
        : parsed.data.map((item) => JSON.stringify(item)).join("\n")
    assertOutputBytesWithinLimit(formatted)
    return formatted
  }
  const formatted =
    mode === "pretty" ? JSON.stringify(parsed.data, null, 2) : JSON.stringify(parsed.data)
  assertOutputBytesWithinLimit(formatted)
  return formatted
}

export function buildJqCliFlags(flags: Partial<JqExecutionFlags> = {}): {
  cliFlags: string[]
  usesRawMode: boolean
} {
  const normalized: JqExecutionFlags = {
    ...DEFAULT_JQ_FLAGS,
    ...flags,
  }
  const cliFlags: string[] = []
  if (normalized.slurp) cliFlags.push("-s")
  if (normalized.sortKeys) cliFlags.push("-S")
  if (normalized.compactOutput) cliFlags.push("-c")
  if (normalized.rawOutput) cliFlags.push("-r")

  const usesRawMode =
    normalized.rawOutput || normalized.compactOutput || normalized.sortKeys
  return { cliFlags, usesRawMode }
}

/**
 * Formats an array of values returned by jq-wasm v3 `jq.json()` (which always returns `T[]`)
 * or JSONata / JSONPath into consistent formatted + raw strings with strict output size guards.
 */
export function formatStructuredValues(
  values: unknown[],
  options: { singleUnwrap?: boolean; rawStrings?: boolean } = {},
): { formattedText: string; rawText: string; itemCount: number; outputBytes: number } {
  if (values.length === 0) {
    return { formattedText: "", rawText: "", itemCount: 0, outputBytes: 0 }
  }

  let formattedText: string
  let rawText: string

  if (options.singleUnwrap && values.length === 1) {
    const single = values[0]
    if (single === undefined) {
      return { formattedText: "", rawText: "", itemCount: 0, outputBytes: 0 }
    }
    formattedText =
      options.rawStrings && typeof single === "string"
        ? single
        : JSON.stringify(single, null, 2)
    rawText =
      options.rawStrings && typeof single === "string"
        ? single
        : JSON.stringify(single)
  } else {
    formattedText = values
      .map((item) =>
        options.rawStrings && typeof item === "string"
          ? item
          : JSON.stringify(item, null, 2),
      )
      .join("\n")
    rawText = values
      .map((item) =>
        options.rawStrings && typeof item === "string" ? item : JSON.stringify(item),
      )
      .join("\n")
  }

  const outputBytes = assertOutputBytesWithinLimit(formattedText)
  assertOutputBytesWithinLimit(rawText)

  return {
    formattedText,
    rawText,
    itemCount: values.length,
    outputBytes,
  }
}

export function formatJsonataOutput(
  value: unknown,
  elapsedMs: number,
): JsonQueryResult {
  if (value === undefined) {
    return {
      engine: "jsonata",
      formattedText: "",
      rawText: "",
      isRawOutput: false,
      itemCount: 0,
      outputBytes: 0,
      elapsedMs,
      engineVersion: "jsonata 2.3",
    }
  }

  const formattedText = JSON.stringify(value, null, 2) ?? ""
  const rawText = JSON.stringify(value) ?? ""
  const outputBytes = assertOutputBytesWithinLimit(formattedText)
  assertOutputBytesWithinLimit(rawText)
  const itemCount = Array.isArray(value) ? value.length : 1

  return {
    engine: "jsonata",
    formattedText,
    rawText,
    isRawOutput: false,
    itemCount,
    outputBytes,
    elapsedMs,
    engineVersion: "jsonata 2.3",
  }
}

/* ============================================================================
 * Zero-Eval Safe JSONPath Filter Evaluator
 * ----------------------------------------------------------------------------
 * jsonpath-plus 11.x supports custom `eval` callbacks as well as `eval: false`.
 * To eliminate ALL arbitrary JavaScript execution vectors (new Function, vm,
 * prototype chain traversal, method invocations, assignments, global access),
 * we NEVER use `"native"`, `true`, or built-in `CallExpression`/`AssignmentExpression`.
 *
 * Instead:
 * 1) `assertSafeJsonPathExpression` rejects script-index `[(expr)]` syntax,
 *    `@other()`/`@function()` hooks, and obvious prototype/global identifiers.
 * 2) When `strictNoEval` is true, we pass `eval: false` directly to `JSONPath`.
 * 3) When `strictNoEval` is false, we pass `strictSafeJsonPathEval` — a pure
 *    read-only recursive-descent predicate interpreter supporting ONLY literals,
 *    context property access (`Object.hasOwn` + array/string `.length`),
 *    arithmetic, comparisons, and boolean logic — with ZERO function calls,
 *    ZERO assignments, ZERO prototype walks, and bounded AST depth/steps.
 * ============================================================================ */

const BLOCKED_IDENTIFIERS = new Set([
  "constructor",
  "__proto__",
  "prototype",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
  "globalThis",
  "window",
  "document",
  "self",
  "global",
  "process",
  "require",
  "module",
  "exports",
  "import",
  "eval",
  "Function",
  "Reflect",
  "Proxy",
  "fetch",
  "XMLHttpRequest",
  "alert",
  "confirm",
  "prompt",
  "setTimeout",
  "setInterval",
  "this",
  "new",
  "delete",
])

const ALLOWED_FILTER_CONTEXT_VARS = new Set([
  "_$_v",
  "_$_root",
  "_$_parent",
  "_$_property",
  "_$_parentProperty",
  "_$_path",
])

type FilterTokenKind =
  | "number"
  | "string"
  | "ident"
  | "op"
  | "lparen"
  | "rparen"
  | "lbracket"
  | "rbracket"
  | "dot"
  | "eof"

interface FilterToken {
  kind: FilterTokenKind
  value: string
}

const MULTI_CHAR_OPS = new Set(["===", "!==", "==", "!=", "<=", ">=", "&&", "||"])
const SINGLE_CHAR_OPS = new Set(["<", ">", "+", "-", "*", "/", "%", "!"])

function tokenizeFilterExpr(source: string): FilterToken[] {
  const tokens: FilterToken[] = []
  let i = 0
  const len = source.length

  while (i < len) {
    const ch = source[i]!
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i += 1
      continue
    }

    // Reject disallowed JS syntax characters immediately
    if (
      ch === ";" ||
      ch === "," ||
      ch === "{" ||
      ch === "}" ||
      ch === "`" ||
      ch === "?" ||
      ch === ":" ||
      ch === "~" ||
      ch === "^"
    ) {
      throw new JsonQueryError(
        "unsafeJsonPath",
        `Disallowed token "${ch}" in JSONPath filter expression`,
      )
    }

    if (ch === "(") {
      tokens.push({ kind: "lparen", value: "(" })
      i += 1
      continue
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen", value: ")" })
      i += 1
      continue
    }
    if (ch === "[") {
      tokens.push({ kind: "lbracket", value: "[" })
      i += 1
      continue
    }
    if (ch === "]") {
      tokens.push({ kind: "rbracket", value: "]" })
      i += 1
      continue
    }
    if (ch === ".") {
      tokens.push({ kind: "dot", value: "." })
      i += 1
      continue
    }

    // Strings ('...' or "...")
    if (ch === "'" || ch === '"') {
      const quote = ch
      i += 1
      let str = ""
      let closed = false
      while (i < len) {
        const c = source[i]!
        if (c === "\\") {
          i += 1
          if (i >= len) {
            throw new JsonQueryError("syntaxError", "Unterminated escape in string literal")
          }
          const esc = source[i]!
          if (esc === "n") str += "\n"
          else if (esc === "t") str += "\t"
          else if (esc === "r") str += "\r"
          else str += esc
          i += 1
          continue
        }
        if (c === quote) {
          closed = true
          i += 1
          break
        }
        str += c
        i += 1
      }
      if (!closed) {
        throw new JsonQueryError("syntaxError", "Unterminated string literal in JSONPath filter")
      }
      tokens.push({ kind: "string", value: str })
      continue
    }

    // Numbers
    if (ch >= "0" && ch <= "9") {
      let numStr = ""
      let seenDot = false
      while (i < len) {
        const c = source[i]!
        if (c >= "0" && c <= "9") {
          numStr += c
          i += 1
        } else if (c === "." && !seenDot && i + 1 < len && source[i + 1]! >= "0" && source[i + 1]! <= "9") {
          seenDot = true
          numStr += c
          i += 1
        } else {
          break
        }
      }
      tokens.push({ kind: "number", value: numStr })
      continue
    }

    // Operators (check 3-char, 2-char, 1-char)
    const three = source.slice(i, i + 3)
    if (MULTI_CHAR_OPS.has(three)) {
      tokens.push({ kind: "op", value: three })
      i += 3
      continue
    }
    const two = source.slice(i, i + 2)
    if (two === "=>" || two === "++" || two === "--" || two === "+=" || two === "-=" || two === "*=" || two === "/=") {
      throw new JsonQueryError(
        "unsafeJsonPath",
        `Disallowed operator "${two}" in JSONPath filter expression`,
      )
    }
    if (MULTI_CHAR_OPS.has(two)) {
      tokens.push({ kind: "op", value: two })
      i += 2
      continue
    }
    if (ch === "=") {
      throw new JsonQueryError(
        "unsafeJsonPath",
        'Assignment "=" is not allowed in JSONPath filter expressions (use "==")',
      )
    }
    if (SINGLE_CHAR_OPS.has(ch)) {
      tokens.push({ kind: "op", value: ch })
      i += 1
      continue
    }

    // Identifiers
    if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$") {
      let ident = ""
      while (i < len) {
        const c = source[i]!
        if (
          (c >= "a" && c <= "z") ||
          (c >= "A" && c <= "Z") ||
          (c >= "0" && c <= "9") ||
          c === "_" ||
          c === "$"
        ) {
          ident += c
          i += 1
        } else {
          break
        }
      }
      tokens.push({ kind: "ident", value: ident })
      continue
    }

    throw new JsonQueryError(
      "unsafeJsonPath",
      `Unsupported character "${ch}" in JSONPath filter expression`,
    )
  }

  tokens.push({ kind: "eof", value: "" })
  return tokens
}

function readSafeProperty(target: unknown, key: string): unknown {
  if (BLOCKED_IDENTIFIERS.has(key)) {
    throw new JsonQueryError(
      "unsafeJsonPath",
      `Blocked property access "${key}" in JSONPath filter`,
    )
  }
  if (target === null || target === undefined) return undefined
  if (typeof target === "string" || Array.isArray(target)) {
    if (key === "length") return target.length
  }
  if (typeof target !== "object") return undefined
  if (!Object.hasOwn(target, key)) return undefined
  return (target as Record<string, unknown>)[key]
}

class SafeFilterParser {
  private pos = 0
  private depth = 0
  private steps = 0

  constructor(
    private readonly tokens: FilterToken[],
    private readonly context: Record<string, unknown>,
  ) {}

  private peek(): FilterToken {
    return this.tokens[this.pos] ?? { kind: "eof", value: "" }
  }

  private consume(): FilterToken {
    const tok = this.peek()
    this.pos += 1
    this.steps += 1
    if (this.steps > JSON_QUERY_LIMITS.maxFilterSteps) {
      throw new JsonQueryError("unsafeJsonPath", "JSONPath filter exceeded complexity limit")
    }
    return tok
  }

  private enterDepth(): void {
    this.depth += 1
    if (this.depth > JSON_QUERY_LIMITS.maxFilterAstDepth) {
      throw new JsonQueryError("unsafeJsonPath", "JSONPath filter nesting depth exceeded")
    }
  }

  private exitDepth(): void {
    this.depth -= 1
  }

  parse(): unknown {
    const value = this.parseOr()
    const next = this.peek()
    if (next.kind !== "eof") {
      if (next.kind === "lparen") {
        throw new JsonQueryError(
          "unsafeJsonPath",
          "Function calls are disabled in JSONPath filter expressions",
        )
      }
      throw new JsonQueryError(
        "syntaxError",
        `Unexpected token "${next.value}" in JSONPath filter`,
      )
    }
    return value
  }

  private parseOr(): unknown {
    let left = this.parseAnd()
    while (this.peek().kind === "op" && this.peek().value === "||") {
      this.consume()
      const right = this.parseAnd()
      left = left || right
    }
    return left
  }

  private parseAnd(): unknown {
    let left = this.parseEquality()
    while (this.peek().kind === "op" && this.peek().value === "&&") {
      this.consume()
      const right = this.parseEquality()
      left = left && right
    }
    return left
  }

  private parseEquality(): unknown {
    let left = this.parseRelational()
    while (
      this.peek().kind === "op" &&
      (this.peek().value === "==" ||
        this.peek().value === "!=" ||
        this.peek().value === "===" ||
        this.peek().value === "!==")
    ) {
      const op = this.consume().value
      const right = this.parseRelational()
      if (op === "==") left = left == right
      else if (op === "!=") left = left != right
      else if (op === "===") left = left === right
      else left = left !== right
    }
    return left
  }

  private parseRelational(): unknown {
    let left = this.parseAdditive()
    while (
      this.peek().kind === "op" &&
      (this.peek().value === "<" ||
        this.peek().value === "<=" ||
        this.peek().value === ">" ||
        this.peek().value === ">=")
    ) {
      const op = this.consume().value
      const right = this.parseAdditive()
      const l = left as number | string
      const r = right as number | string
      if (op === "<") left = l < r
      else if (op === "<=") left = l <= r
      else if (op === ">") left = l > r
      else left = l >= r
    }
    return left
  }

  private parseAdditive(): unknown {
    let left = this.parseMultiplicative()
    while (this.peek().kind === "op" && (this.peek().value === "+" || this.peek().value === "-")) {
      const op = this.consume().value
      const right = this.parseMultiplicative()
      if (op === "+") {
        if (typeof left === "string" || typeof right === "string") {
          left = String(left) + String(right)
        } else {
          left = Number(left) + Number(right)
        }
      } else {
        left = Number(left) - Number(right)
      }
    }
    return left
  }

  private parseMultiplicative(): unknown {
    let left = this.parseUnary()
    while (
      this.peek().kind === "op" &&
      (this.peek().value === "*" || this.peek().value === "/" || this.peek().value === "%")
    ) {
      const op = this.consume().value
      const right = this.parseUnary()
      if (op === "*") left = Number(left) * Number(right)
      else if (op === "/") left = Number(left) / Number(right)
      else left = Number(left) % Number(right)
    }
    return left
  }

  private parseUnary(): unknown {
    if (this.peek().kind === "op" && (this.peek().value === "!" || this.peek().value === "-" || this.peek().value === "+")) {
      const op = this.consume().value
      this.enterDepth()
      try {
        const operand = this.parseUnary()
        if (op === "!") return !operand
        if (op === "-") return -Number(operand)
        return +Number(operand)
      } finally {
        this.exitDepth()
      }
    }
    return this.parsePostfix()
  }

  private parsePostfix(): unknown {
    let value = this.parsePrimary()
    while (true) {
      const next = this.peek()
      if (next.kind === "dot") {
        this.consume()
        const propTok = this.peek()
        if (propTok.kind !== "ident") {
          throw new JsonQueryError("syntaxError", "Expected property name after '.' in JSONPath filter")
        }
        this.consume()
        value = readSafeProperty(value, propTok.value)
        continue
      }
      if (next.kind === "lbracket") {
        this.consume()
        this.enterDepth()
        let keyVal: unknown
        try {
          keyVal = this.parseOr()
        } finally {
          this.exitDepth()
        }
        if (this.peek().kind !== "rbracket") {
          throw new JsonQueryError("syntaxError", "Expected ']' in JSONPath filter")
        }
        this.consume()
        value = readSafeProperty(value, String(keyVal))
        continue
      }
      if (next.kind === "lparen") {
        throw new JsonQueryError(
          "unsafeJsonPath",
          "Function and method calls are disabled in JSONPath filter expressions",
        )
      }
      break
    }
    return value
  }

  private parsePrimary(): unknown {
    const tok = this.peek()
    if (tok.kind === "number") {
      this.consume()
      return Number(tok.value)
    }
    if (tok.kind === "string") {
      this.consume()
      return tok.value
    }
    if (tok.kind === "lparen") {
      this.consume()
      this.enterDepth()
      try {
        const inner = this.parseOr()
        if (this.peek().kind !== "rparen") {
          throw new JsonQueryError("syntaxError", "Missing closing ')' in JSONPath filter")
        }
        this.consume()
        return inner
      } finally {
        this.exitDepth()
      }
    }
    if (tok.kind === "ident") {
      this.consume()
      if (tok.value === "true") return true
      if (tok.value === "false") return false
      if (tok.value === "null") return null
      if (tok.value === "undefined") return undefined
      if (ALLOWED_FILTER_CONTEXT_VARS.has(tok.value)) {
        return this.context[tok.value]
      }
      if (BLOCKED_IDENTIFIERS.has(tok.value)) {
        throw new JsonQueryError(
          "unsafeJsonPath",
          `Blocked identifier "${tok.value}" in JSONPath filter`,
        )
      }
      if (this.peek().kind === "lparen") {
        throw new JsonQueryError(
          "unsafeJsonPath",
          `Function call "${tok.value}()" is disabled in JSONPath filter`,
        )
      }
      throw new JsonQueryError(
        "unsafeJsonPath",
        `Unknown identifier "${tok.value}" in JSONPath filter (prefix fields with @.)`,
      )
    }
    throw new JsonQueryError(
      "syntaxError",
      `Unexpected token "${tok.value || "EOF"}" in JSONPath filter`,
    )
  }
}

/**
 * Pure read-only AST evaluator callback passed as `eval` to `jsonpath-plus`.
 * Never invokes `eval`, `new Function`, `vm`, or any JS methods/assignments.
 */
export function strictSafeJsonPathEval(
  code: string,
  context: Record<string, unknown>,
): unknown {
  const tokens = tokenizeFilterExpr(code)
  const parser = new SafeFilterParser(tokens, context ?? {})
  return parser.parse()
}

/**
 * Pre-validates a JSONPath expression before invoking `jsonpath-plus`:
 * - Blocks arbitrary dynamic script selectors `[(...)]` (non-filter parenthesized expressions)
 * - Blocks `@other(...)` / `@function(...)` extensions
 * - Blocks explicit JS eval / prototype escape syntax outside string literals
 */
export function assertSafeJsonPathExpression(expression: string): string {
  const trimmed = validateJsonQueryExpression(expression)

  // Strip quoted strings to inspect structural syntax accurately
  const stripped = trimmed.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, '""')

  // Block `[(...)]` script index expressions (allow `[?(...)]` filter predicates only)
  if (/\[\s*\(/.test(stripped)) {
    throw new JsonQueryError(
      "unsafeJsonPath",
      "Dynamic script expressions [(...)] are disabled for security",
    )
  }

  // Block `@(...)` standalone script calls and `@other()`/`@function()` hooks
  if (/@\s*\(/.test(stripped) || /@(?:other|function)\s*\(/i.test(stripped)) {
    throw new JsonQueryError(
      "unsafeJsonPath",
      "Script evaluation syntax @(...) is disabled for security",
    )
  }

  // Block prototype / global escape identifiers anywhere in path expression
  if (/\b(?:__proto__|constructor|prototype|globalThis|window|document|process|Function|eval)\b/.test(stripped)) {
    throw new JsonQueryError(
      "unsafeJsonPath",
      "Blocked JavaScript identifier in JSONPath expression",
    )
  }

  return trimmed
}

/**
 * Safely evaluates a JSONPath expression against parsed JSON data.
 * Never permits arbitrary JavaScript `eval` or `new Function`.
 */
export function evaluateJsonPathSafe(
  rawInputText: string,
  expression: string,
  options: Partial<JsonPathExecutionOptions> = {},
): JsonQueryResult {
  const start = typeof performance !== "undefined" ? performance.now() : Date.now()
  const safePath = assertSafeJsonPathExpression(expression)
  const { data } = parseJsonOrNdjsonInput(rawInputText)
  const normalized: JsonPathExecutionOptions = {
    ...DEFAULT_JSONPATH_OPTIONS,
    ...options,
  }

  let rawMatches: ReturnObject[]
  try {
    const out = JSONPath({
      path: safePath,
      json: data,
      resultType: "all",
      wrap: true,
      eval: normalized.strictNoEval ? false : strictSafeJsonPathEval,
      ignoreEvalErrors: false,
    })
    rawMatches = Array.isArray(out) ? (out as ReturnObject[]) : []
  } catch (cause) {
    if (cause instanceof JsonQueryError) throw cause
    const errWithCause = cause as Error & { cause?: unknown }
    if (errWithCause?.cause instanceof JsonQueryError) {
      throw errWithCause.cause
    }
    const msg = cause instanceof Error ? cause.message : String(cause)
    if (
      msg.includes("prevented in JSONPath expression") ||
      msg.includes("unsafeJsonPath") ||
      msg.includes("Function constructor is disabled") ||
      msg.includes("is disabled")
    ) {
      throw new JsonQueryError("unsafeJsonPath", msg)
    }
    throw new JsonQueryError("syntaxError", msg)
  } finally {
    JSONPath.clearCache()
  }

  if (rawMatches.length > JSON_QUERY_LIMITS.maxJsonPathMatches) {
    throw new JsonQueryError(
      "outputTooLarge",
      `${rawMatches.length} matches > ${JSON_QUERY_LIMITS.maxJsonPathMatches}`,
    )
  }

  const pointers: JsonPathMatchEntry[] = rawMatches.map((entry) => ({
    pointer: entry.pointer ?? "",
    path: typeof entry.path === "string" ? entry.path : JSONPath.toPathString(entry.path.map(String)),
    value: entry.value,
  }))

  const payload = normalized.includePointers
    ? pointers.map((item) => ({
        pointer: item.pointer,
        path: item.path,
        value: item.value,
      }))
    : pointers.map((item) => item.value)

  const formattedText = JSON.stringify(payload, null, 2)
  const rawText = JSON.stringify(payload)
  const outputBytes = assertOutputBytesWithinLimit(formattedText)
  assertOutputBytesWithinLimit(rawText)

  const elapsedMs = Math.max(
    0,
    Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - start),
  )

  return {
    engine: "jsonpath",
    formattedText,
    rawText,
    isRawOutput: false,
    itemCount: pointers.length,
    outputBytes,
    elapsedMs,
    engineVersion: "jsonpath-plus 11.3 (safe)",
    pointers,
  }
}

/* ============================================================================
 * Built-in Realistic Sample Datasets (K8s Pods / Cloud Billing / GitHub Events)
 * ============================================================================ */

export const JSON_QUERY_SAMPLES: Record<JsonQuerySampleId, JsonQuerySample> = {
  "k8s-pods": {
    id: "k8s-pods",
    filename: "k8s-pods.json",
    content: JSON.stringify(
      {
        apiVersion: "v1",
        kind: "PodList",
        cluster: "prod-ap-east-1",
        items: [
          {
            metadata: {
              name: "api-gateway-7d8f9c6b4-k2m9x",
              namespace: "prod",
              labels: { app: "api-gateway", tier: "edge" },
            },
            spec: {
              nodeName: "node-pool-a-01",
              containers: [
                {
                  name: "gateway",
                  image: "registry.internal/api-gateway:2.14.3",
                  resources: { requests: { cpu: "250m", memory: "512Mi" } },
                },
                {
                  name: "envoy-sidecar",
                  image: "envoyproxy/envoy:v1.31.2",
                  resources: { requests: { cpu: "100m", memory: "128Mi" } },
                },
              ],
            },
            status: {
              phase: "Running",
              containerStatuses: [
                { name: "gateway", ready: true, restartCount: 0, state: "running" },
                { name: "envoy-sidecar", ready: true, restartCount: 0, state: "running" },
              ],
            },
          },
          {
            metadata: {
              name: "payment-worker-5f4c8d9c7-p9v2z",
              namespace: "payments",
              labels: { app: "payment-worker", tier: "backend" },
            },
            spec: {
              nodeName: "node-pool-b-03",
              containers: [
                {
                  name: "worker",
                  image: "registry.internal/payment-worker:4.8.1",
                  resources: { requests: { cpu: "500m", memory: "1Gi" } },
                },
              ],
            },
            status: {
              phase: "CrashLoopBackOff",
              containerStatuses: [
                { name: "worker", ready: false, restartCount: 7, state: "waiting" },
              ],
            },
          },
          {
            metadata: {
              name: "search-indexer-6c9b7f5a2-q4r8n",
              namespace: "prod",
              labels: { app: "search-indexer", tier: "data" },
            },
            spec: {
              nodeName: "node-pool-a-02",
              containers: [
                {
                  name: "indexer",
                  image: "registry.internal/search-indexer:1.9.0",
                  resources: { requests: { cpu: "1000m", memory: "2Gi" } },
                },
              ],
            },
            status: {
              phase: "Running",
              containerStatuses: [
                { name: "indexer", ready: true, restartCount: 2, state: "running" },
              ],
            },
          },
          {
            metadata: {
              name: "checkout-canary-9a2e1b4d8-w6t1j",
              namespace: "payments",
              labels: { app: "checkout", tier: "backend" },
            },
            spec: {
              nodeName: "node-pool-b-01",
              containers: [
                {
                  name: "checkout",
                  image: "registry.internal/checkout:3.2.0-rc2",
                  resources: { requests: { cpu: "300m", memory: "512Mi" } },
                },
              ],
            },
            status: {
              phase: "Pending",
              containerStatuses: [
                { name: "checkout", ready: false, restartCount: 0, state: "waiting" },
              ],
            },
          },
          {
            metadata: {
              name: "preview-web-4b7d2e8f1-m3x5k",
              namespace: "staging",
              labels: { app: "web-frontend", tier: "edge" },
            },
            spec: {
              nodeName: "node-pool-c-01",
              containers: [
                {
                  name: "web",
                  image: "registry.internal/web-frontend:5.1.0-beta",
                  resources: { requests: { cpu: "150m", memory: "256Mi" } },
                },
              ],
            },
            status: {
              phase: "Running",
              containerStatuses: [
                { name: "web", ready: true, restartCount: 0, state: "running" },
              ],
            },
          },
        ],
      },
      null,
      2,
    ),
  },

  "cloud-billing": {
    id: "cloud-billing",
    filename: "cloud-billing.json",
    content: JSON.stringify(
      {
        billingPeriod: "2026-11",
        currency: "USD",
        account: { id: "acct-94821", org: "Acme Cloud Platform" },
        lineItems: [
          {
            id: "inv-001",
            service: "Kubernetes Compute",
            region: "us-east-1",
            env: "prod",
            team: "platform",
            usageHours: 720,
            unitPrice: 0.42,
            costUsd: 302.4,
            tags: ["eks", "autoscale"],
          },
          {
            id: "inv-002",
            service: "Managed PostgreSQL",
            region: "us-east-1",
            env: "prod",
            team: "payments",
            usageHours: 720,
            unitPrice: 0.65,
            costUsd: 468.0,
            tags: ["rds", "multi-az"],
          },
          {
            id: "inv-003",
            service: "Object Storage",
            region: "eu-west-1",
            env: "prod",
            team: "data",
            usageHours: 720,
            unitPrice: 0.12,
            costUsd: 86.4,
            tags: ["s3", "archive"],
          },
          {
            id: "inv-004",
            service: "GPU Inference Nodes",
            region: "us-west-2",
            env: "prod",
            team: "ai",
            usageHours: 310,
            unitPrice: 2.15,
            costUsd: 666.5,
            tags: ["gpu", "inference"],
          },
          {
            id: "inv-005",
            service: "Kubernetes Compute",
            region: "us-east-1",
            env: "staging",
            team: "platform",
            usageHours: 480,
            unitPrice: 0.18,
            costUsd: 86.4,
            tags: ["eks", "ephemeral"],
          },
          {
            id: "inv-006",
            service: "CDN Edge Egress",
            region: "global",
            env: "prod",
            team: "platform",
            usageHours: 720,
            unitPrice: 0.24,
            costUsd: 172.8,
            tags: ["cdn", "edge"],
          },
        ],
      },
      null,
      2,
    ),
  },

  "github-events": {
    id: "github-events",
    filename: "github-events.json",
    content: JSON.stringify(
      {
        repository: "acme/tool-platform",
        generatedAt: "2026-12-20T09:30:00Z",
        events: [
          {
            id: "evt-901",
            type: "PushEvent",
            actor: { login: "alice-dev", role: "maintainer" },
            createdAt: "2026-12-20T08:15:00Z",
            payload: {
              ref: "refs/heads/main",
              commits: [
                { sha: "a1b2c3d", message: "feat(query): add jq-wasm worker pipeline" },
                { sha: "e4f5g6h", message: "test(query): add jsonpath safety guards" },
              ],
            },
          },
          {
            id: "evt-902",
            type: "PullRequestEvent",
            actor: { login: "bob-sec", role: "reviewer" },
            createdAt: "2026-12-20T08:42:00Z",
            payload: {
              action: "closed",
              number: 418,
              title: "fix(csp): harden sandbox worker policy",
              merged: true,
              additions: 142,
              deletions: 28,
              labels: ["security", "verified"],
            },
          },
          {
            id: "evt-903",
            type: "IssuesEvent",
            actor: { login: "carol-ops", role: "contributor" },
            createdAt: "2026-12-20T09:05:00Z",
            payload: {
              action: "opened",
              number: 419,
              title: "Support NDJSON slurp flag in query sandbox",
              labels: ["enhancement", "ux"],
            },
          },
          {
            id: "evt-904",
            type: "PullRequestEvent",
            actor: { login: "alice-dev", role: "maintainer" },
            createdAt: "2026-12-20T09:18:00Z",
            payload: {
              action: "opened",
              number: 420,
              title: "feat(i18n): add bilingual json-query copy",
              merged: false,
              additions: 210,
              deletions: 12,
              labels: ["i18n"],
            },
          },
          {
            id: "evt-905",
            type: "PushEvent",
            actor: { login: "dave-fe", role: "contributor" },
            createdAt: "2026-12-20T09:27:00Z",
            payload: {
              ref: "refs/heads/ui-polish",
              commits: [
                { sha: "j7k8l9m", message: "style(tokens): replace hardcoded colors with M3 tokens" },
              ],
            },
          },
        ],
      },
      null,
      2,
    ),
  },
}

/* ============================================================================
 * Curated Recipes across all 3 Engines x 3 Sample Datasets
 * ============================================================================ */

export const JSON_QUERY_RECIPES: readonly JsonQueryRecipe[] = [
  // ---- jq: k8s-pods ----
  {
    id: "jq-k8s-unhealthy",
    engine: "jq",
    sampleId: "k8s-pods",
    titleKey: "recipeJqK8sUnhealthy",
    expression:
      '.items[] | select(.status.phase != "Running" or (.status.containerStatuses | any(.restartCount > 0))) | {name: .metadata.name, namespace: .metadata.namespace, phase: .status.phase, restarts: ([.status.containerStatuses[].restartCount] | add)}',
  },
  {
    id: "jq-k8s-by-ns",
    engine: "jq",
    sampleId: "k8s-pods",
    titleKey: "recipeJqK8sByNamespace",
    expression:
      ".items | group_by(.metadata.namespace) | map({namespace: .[0].metadata.namespace, count: length, pods: map(.metadata.name)})",
  },
  {
    id: "jq-k8s-images-raw",
    engine: "jq",
    sampleId: "k8s-pods",
    titleKey: "recipeJqK8sImagesRaw",
    expression: ".items[].spec.containers[].image",
    jqFlags: { rawOutput: true },
  },
  {
    id: "jq-k8s-sort-restarts",
    engine: "jq",
    sampleId: "k8s-pods",
    titleKey: "recipeJqK8sSortRestarts",
    expression:
      ".items | map({name: .metadata.name, restarts: ([.status.containerStatuses[].restartCount] | add)}) | sort_by(-.restarts)",
  },

  // ---- jq: cloud-billing ----
  {
    id: "jq-bill-by-team",
    engine: "jq",
    sampleId: "cloud-billing",
    titleKey: "recipeJqBillByTeam",
    expression:
      ".lineItems | group_by(.team) | map({team: .[0].team, totalUsd: (map(.costUsd) | add | (. * 100 | round) / 100), items: length}) | sort_by(-.totalUsd)",
  },
  {
    id: "jq-bill-prod-over-100",
    engine: "jq",
    sampleId: "cloud-billing",
    titleKey: "recipeJqBillProdHigh",
    expression:
      '[.lineItems[] | select(.env == "prod" and .costUsd > 100) | {service, region, team, costUsd}]',
  },
  {
    id: "jq-bill-total",
    engine: "jq",
    sampleId: "cloud-billing",
    titleKey: "recipeJqBillTotal",
    expression:
      "{period: .billingPeriod, currency: .currency, totalUsd: ([.lineItems[].costUsd] | add | (. * 100 | round) / 100)}",
  },
  {
    id: "jq-bill-services-raw",
    engine: "jq",
    sampleId: "cloud-billing",
    titleKey: "recipeJqBillServicesRaw",
    expression: ".lineItems | map(.service) | unique[]",
    jqFlags: { rawOutput: true },
  },

  // ---- jq: github-events ----
  {
    id: "jq-gh-push-commits",
    engine: "jq",
    sampleId: "github-events",
    titleKey: "recipeJqGhPushCommits",
    expression:
      '[.events[] | select(.type == "PushEvent") | {actor: .actor.login, ref: .payload.ref, commits: [.payload.commits[].message]}]',
  },
  {
    id: "jq-gh-count-by-type",
    engine: "jq",
    sampleId: "github-events",
    titleKey: "recipeJqGhCountByType",
    expression: ".events | group_by(.type) | map({type: .[0].type, count: length})",
  },
  {
    id: "jq-gh-merged-prs",
    engine: "jq",
    sampleId: "github-events",
    titleKey: "recipeJqGhMergedPrs",
    expression:
      '[.events[] | select(.type == "PullRequestEvent" and .payload.merged == true) | {number: .payload.number, title: .payload.title, author: .actor.login}]',
  },
  {
    id: "jq-gh-actors-raw",
    engine: "jq",
    sampleId: "github-events",
    titleKey: "recipeJqGhActorsRaw",
    expression: ".events | map(.actor.login) | unique[]",
    jqFlags: { rawOutput: true },
  },

  // ---- jsonata: k8s-pods ----
  {
    id: "jsonata-k8s-group-ns",
    engine: "jsonata",
    sampleId: "k8s-pods",
    titleKey: "recipeJsonataK8sGroupNs",
    expression:
      'items{metadata.namespace: {"pods": [metadata.name], "totalRestarts": $sum(status.containerStatuses.restartCount)}}',
  },
  {
    id: "jsonata-k8s-unhealthy",
    engine: "jsonata",
    sampleId: "k8s-pods",
    titleKey: "recipeJsonataK8sUnhealthy",
    expression:
      'items[status.phase != "Running" or $sum(status.containerStatuses.restartCount) > 0].{"pod": metadata.name, "namespace": metadata.namespace, "phase": status.phase, "restarts": $sum(status.containerStatuses.restartCount)}',
  },
  {
    id: "jsonata-k8s-flatten",
    engine: "jsonata",
    sampleId: "k8s-pods",
    titleKey: "recipeJsonataK8sFlatten",
    expression:
      'items.( $pod := metadata.name; spec.containers.{"pod": $pod, "container": name, "image": image} )',
  },
  {
    id: "jsonata-k8s-kpi",
    engine: "jsonata",
    sampleId: "k8s-pods",
    titleKey: "recipeJsonataK8sKpi",
    expression:
      '{"total": $count(items), "running": $count(items[status.phase = "Running"]), "readyRate": $round($count(items[status.phase = "Running"]) / $count(items) * 100, 1) & "%"}',
  },

  // ---- jsonata: cloud-billing ----
  {
    id: "jsonata-bill-group-team",
    engine: "jsonata",
    sampleId: "cloud-billing",
    titleKey: "recipeJsonataBillGroupTeam",
    expression:
      'lineItems{team: {"totalUsd": $round($sum(costUsd), 2), "services": $distinct(service)}}',
  },
  {
    id: "jsonata-bill-prod-region",
    engine: "jsonata",
    sampleId: "cloud-billing",
    titleKey: "recipeJsonataBillProdRegion",
    expression: 'lineItems[env = "prod"]{region: $round($sum(costUsd), 2)}',
  },
  {
    id: "jsonata-bill-top-cost",
    engine: "jsonata",
    sampleId: "cloud-billing",
    titleKey: "recipeJsonataBillTopCost",
    expression:
      'lineItems[costUsd >= 100]^(>costUsd).{"id": id, "label": service & " (" & region & ")", "team": team, "costUsd": costUsd}',
  },
  {
    id: "jsonata-bill-summary",
    engine: "jsonata",
    sampleId: "cloud-billing",
    titleKey: "recipeJsonataBillSummary",
    expression:
      '{"period": billingPeriod, "totalUsd": $round($sum(lineItems.costUsd), 2), "avgUsd": $round($average(lineItems.costUsd), 2), "topService": (lineItems^(>costUsd))[0].service}',
  },

  // ---- jsonata: github-events ----
  {
    id: "jsonata-gh-group-actor",
    engine: "jsonata",
    sampleId: "github-events",
    titleKey: "recipeJsonataGhGroupActor",
    expression: 'events{actor.login: {"count": $count(id), "types": $distinct(type)}}',
  },
  {
    id: "jsonata-gh-commits",
    engine: "jsonata",
    sampleId: "github-events",
    titleKey: "recipeJsonataGhCommits",
    expression:
      'events[type = "PushEvent"].payload.commits.{"sha": sha, "message": message}',
  },
  {
    id: "jsonata-gh-pr-churn",
    engine: "jsonata",
    sampleId: "github-events",
    titleKey: "recipeJsonataGhPrChurn",
    expression:
      'events[type = "PullRequestEvent"].{"pr": "#" & payload.number, "title": payload.title, "delta": payload.additions + payload.deletions, "merged": payload.merged}',
  },
  {
    id: "jsonata-gh-totals",
    engine: "jsonata",
    sampleId: "github-events",
    titleKey: "recipeJsonataGhTotals",
    expression:
      '{"prCount": $count(events[type = "PullRequestEvent"]), "additions": $sum(events[type = "PullRequestEvent"].payload.additions), "deletions": $sum(events[type = "PullRequestEvent"].payload.deletions)}',
  },

  // ---- jsonpath: k8s-pods ----
  {
    id: "jp-k8s-pod-names",
    engine: "jsonpath",
    sampleId: "k8s-pods",
    titleKey: "recipeJpK8sPodNames",
    expression: "$.items[*].metadata.name",
  },
  {
    id: "jp-k8s-non-running",
    engine: "jsonpath",
    sampleId: "k8s-pods",
    titleKey: "recipeJpK8sNonRunning",
    expression: '$.items[?(@.status.phase != "Running")].metadata.name',
  },
  {
    id: "jp-k8s-images",
    engine: "jsonpath",
    sampleId: "k8s-pods",
    titleKey: "recipeJpK8sImages",
    expression: "$..containers[*].image",
  },
  {
    id: "jp-k8s-restarts",
    engine: "jsonpath",
    sampleId: "k8s-pods",
    titleKey: "recipeJpK8sRestarts",
    expression: "$..containerStatuses[?(@.restartCount > 0)]",
    jsonPathOptions: { includePointers: true },
  },

  // ---- jsonpath: cloud-billing ----
  {
    id: "jp-bill-prod-high",
    engine: "jsonpath",
    sampleId: "cloud-billing",
    titleKey: "recipeJpBillProdHigh",
    expression: '$.lineItems[?(@.env == "prod" && @.costUsd > 100)]',
  },
  {
    id: "jp-bill-services",
    engine: "jsonpath",
    sampleId: "cloud-billing",
    titleKey: "recipeJpBillServices",
    expression: "$.lineItems[*].service",
  },
  {
    id: "jp-bill-platform-costs",
    engine: "jsonpath",
    sampleId: "cloud-billing",
    titleKey: "recipeJpBillPlatformCosts",
    expression: '$.lineItems[?(@.team == "platform")].costUsd',
  },
  {
    id: "jp-bill-slice",
    engine: "jsonpath",
    sampleId: "cloud-billing",
    titleKey: "recipeJpBillSlice",
    expression: "$.lineItems[0:3]",
    jsonPathOptions: { includePointers: true },
  },

  // ---- jsonpath: github-events ----
  {
    id: "jp-gh-actors",
    engine: "jsonpath",
    sampleId: "github-events",
    titleKey: "recipeJpGhActors",
    expression: "$.events[*].actor.login",
  },
  {
    id: "jp-gh-push",
    engine: "jsonpath",
    sampleId: "github-events",
    titleKey: "recipeJpGhPush",
    expression: '$.events[?(@.type == "PushEvent")]',
  },
  {
    id: "jp-gh-commits",
    engine: "jsonpath",
    sampleId: "github-events",
    titleKey: "recipeJpGhCommits",
    expression: "$..commits[*].message",
  },
  {
    id: "jp-gh-merged-pr",
    engine: "jsonpath",
    sampleId: "github-events",
    titleKey: "recipeJpGhMergedPr",
    expression: '$.events[?(@.type == "PullRequestEvent" && @.payload.merged == true)].payload',
    jsonPathOptions: { includePointers: true },
  },
]

export function getRecipesFor(
  engine: JsonQueryEngine,
  sampleId: JsonQuerySampleId,
): JsonQueryRecipe[] {
  return JSON_QUERY_RECIPES.filter(
    (recipe) => recipe.engine === engine && recipe.sampleId === sampleId,
  )
}

export function getDefaultExpressionFor(
  engine: JsonQueryEngine,
  sampleId: JsonQuerySampleId,
): string {
  const first = getRecipesFor(engine, sampleId)[0]
  if (first) return first.expression
  if (engine === "jq") return "."
  if (engine === "jsonata") return "$"
  return "$"
}
