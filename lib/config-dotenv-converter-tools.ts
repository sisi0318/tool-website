import yaml from "js-yaml"
import { parse as tomlParse, stringify as tomlStringify, TomlDate, TomlError } from "smol-toml"
import { jsonErrorLocation, type TextLocation } from "@/lib/text-location"

export const CONFIG_CONVERTER_LIMITS = {
  maxInputBytes: 2 * 1024 * 1024,
  maxDepth: 64,
  maxNodes: 50_000,
  maxArrayIndex: 10_000,
  maxYamlEvents: 100_000,
} as const

export type ConfigFormat = "toml" | "yaml" | "json" | "ini" | "properties"
export type SourceConfigFormat = "auto" | ConfigFormat
export type K8sInputFormat = "auto" | "env" | "properties" | "yaml" | "json"
export type ConfigSampleId = "cargo-toml" | "spring-properties" | "service-yaml" | "app-ini"
export type EnvRedactMode = "smart" | "clear" | "typed"
export type K8sOutputMode = "auto-split" | "configmap" | "secret"
export type K8sSecretEncoding = "base64" | "stringData"
export type K8sKeyStyle = "preserve" | "upper-snake"

export type ConfigPrimitive = string | number | boolean | null
export type ConfigValue = ConfigPrimitive | ConfigValue[] | { [key: string]: ConfigValue }

export type ConfigWarningCode =
  | "unsafeKeySkipped"
  | "arrayIndexOutOfBounds"
  | "invalidUnicodeEscape"
  | "propertiesPathConflict"
  | "yamlMultiDocument"
  | "tomlNullSkipped"
  | "tomlRootWrapped"
  | "lossyRootArray"
  | "lossyNestedArray"
  | "lossyEmptyContainer"
  | "nullCoercedToEmpty"
  | "iniArrayFlattened"
  | "k8sKeyNormalized"
  | "k8sSplitOnlyConfigMap"
  | "k8sSplitOnlySecret"
  | "k8sNameSanitized"
  | "k8sNamespaceSanitized"
  | "k8sInvalidLabelSkipped"

export interface ConfigWarning {
  code: ConfigWarningCode
  path?: string
  detail?: string
}

export type ConfigErrorCode =
  | "emptyInput"
  | "inputTooLarge"
  | "expansionTooLarge"
  | "maxDepthExceeded"
  | "circularReference"
  | "invalidJson"
  | "invalidYaml"
  | "invalidToml"
  | "invalidIni"
  | "invalidProperties"
  | "invalidEnv"
  | "serializationFailed"

export interface ConfigConvertOptions {
  sourceFormat?: SourceConfigFormat
  targetFormat: ConfigFormat
  filename?: string
  indentSize?: 2 | 4
  sortKeys?: boolean
  propertiesAsciiSafe?: boolean
  propertiesExpandDots?: boolean
  propertiesSeparator?: "=" | ":"
  inferTypes?: boolean
}

export interface ConfigConvertSuccess {
  ok: true
  output: string
  detectedSourceFormat: ConfigFormat
  targetFormat: ConfigFormat
  warnings: ConfigWarning[]
  stats: {
    inputBytes: number
    outputBytes: number
    keyCount: number
    lineCount: number
  }
}

export interface ConfigConvertFailure {
  ok: false
  code: ConfigErrorCode
  message: string
  detectedSourceFormat: ConfigFormat
  location: TextLocation | null
}

export type ConfigConvertResult = ConfigConvertSuccess | ConfigConvertFailure

export interface ConfigSample {
  id: ConfigSampleId
  format: ConfigFormat
  filename: string
  content: string
}

export const CONFIG_SAMPLES: Record<ConfigSampleId, ConfigSample> = {
  "cargo-toml": {
    id: "cargo-toml",
    format: "toml",
    filename: "Cargo.toml",
    content: [
      "# Rust Workspace Service Manifest",
      "[package]",
      'name = "atlas-order-service"',
      'version = "1.4.2"',
      'edition = "2021"',
      'authors = ["Platform Team <platform@example.com>"]',
      'description = "High-throughput order processing gateway"',
      "",
      "[dependencies]",
      'tokio = { version = "1.41", features = ["full", "tracing"] }',
      'serde = { version = "1.0", features = ["derive"] }',
      'axum = "0.7.9"',
      'tracing = "0.1"',
      "",
      "[[bin]]",
      'name = "order-api"',
      'path = "src/main.rs"',
      "",
      "[[bin]]",
      'name = "order-worker"',
      'path = "src/worker.rs"',
      "",
      "[profile.release]",
      "opt-level = 3",
      "lto = true",
      "codegen-units = 1",
    ].join("\n"),
  },
  "spring-properties": {
    id: "spring-properties",
    format: "properties",
    filename: "application.properties",
    content: [
      "# Spring Boot \u5fae\u670d\u52a1\u914d\u7f6e\u793a\u4f8b",
      "! Supports =, :, whitespace separators, \\ continuation and \\uXXXX escapes",
      "spring.application.name=order-center",
      "app.display.title=\\u8ba2\\u5355\\u4e2d\\u5fc3\\u670d\\u52a1 \\uD83D\\uDE80",
      "app.display.welcome: \\u6b22\\u8fce\\u4f7f\\u7528\\u914d\\u7f6e\\u5de5\\u4f5c\\u53f0",
      "server.port = 8080",
      "server.servlet.context-path=/api/v2",
      "spring.datasource.url=jdbc:postgresql://db.internal:5432/orders?\\",
      "  sslmode=require&connectTimeout=5000",
      "spring.datasource.hikari.maximum-pool-size=20",
      "spring.jpa.show-sql=false",
      "app.servers[0].host=10.0.1.11",
      "app.servers[0].port=9001",
      "app.servers[1].host=10.0.1.12",
      "app.servers[1].port=9002",
      "app.features[0]=idempotency",
      "app.features[1]=rate-limit",
    ].join("\n"),
  },
  "service-yaml": {
    id: "service-yaml",
    format: "yaml",
    filename: "config.yaml",
    content: [
      "service:",
      "  name: edge-gateway",
      "  description: \u8fb9\u7f18\u7f51\u5173\u6838\u5fc3\u914d\u7f6e",
      "  version: 2.3.0",
      "  debug: false",
      "server:",
      "  host: 0.0.0.0",
      "  port: 8443",
      "  tls:",
      "    enabled: true",
      "    minVersion: TLSv1.3",
      "database:",
      "  host: pg-primary.internal",
      "  port: 5432",
      "  pool:",
      "    min: 4",
      "    max: 32",
      "  replicaHost: null",
      "upstreams:",
      "  - name: auth",
      "    url: http://auth.internal:8001",
      "    timeoutMs: 3000",
      "  - name: billing",
      "    url: http://billing.internal:8002",
      "    timeoutMs: 5000",
    ].join("\n"),
  },
  "app-ini": {
    id: "app-ini",
    format: "ini",
    filename: "app.ini",
    content: [
      "; Core runtime settings",
      "app_name = Atlas Worker",
      "environment = production",
      "",
      "[server]",
      "host = 0.0.0.0",
      "port = 8080",
      "workers = 4",
      "enable_tls = true",
      "",
      "[database]",
      "driver = postgres",
      "host = db.internal",
      "port = 5432",
      'pool_name = "primary #1"',
      "",
      "[logging]",
      "# Supported: debug, info, warn, error",
      "level = info",
      "json_output = true",
      "tags[] = api",
      "tags[] = worker",
    ].join("\n"),
  },
}

export const ENV_SAMPLE_SOURCE = [
  "# === Runtime Settings ===",
  "NODE_ENV=production",
  "PORT=3000",
  "LOG_LEVEL=info",
  "NEXT_PUBLIC_APP_NAME=Atlas Console",
  "NEXT_PUBLIC_API_URL=https://api.example.com/v1",
  "",
  "# === Database & Cache ===",
  "DATABASE_URL=postgres://atlas_admin:S3cr3tP@ss99@db.prod.internal:5432/atlas?sslmode=require",
  "REDIS_URL=redis://:r3d1sTok3n!@cache.prod.internal:6379/0",
  "DB_POOL_SIZE=16",
  "",
  "# === Third-Party Credentials ===",
  'export JWT_SECRET="super-long-jwt-signing-secret-2026"',
  "OPENAI_API_KEY=sk-proj-9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c",
  "GITHUB_TOKEN=ghp_1234567890abcdefghijklmnopqrstuvwx",
  "AWS_REGION=ap-northeast-1",
  "AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE",
  'SENTRY_DSN="https://9a8b7c6d5e4f@o123456.ingest.sentry.io/789012" # error reporting',
  'APP_SIGNING_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----',
  "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7",
  '-----END PRIVATE KEY-----"',
  "PORT=3001",
  "UNQUOTED_LABEL=Atlas Production Console",
].join("\n")

export const ENV_DIFF_SAMPLE_BASE = [
  "# .env.example (Template)",
  "NODE_ENV=development",
  "PORT=3000",
  "LOG_LEVEL=debug",
  "DATABASE_URL=postgres://user:<REDACTED>@localhost:5432/atlas",
  "REDIS_URL=redis://:<REDACTED>@localhost:6379/0",
  "JWT_SECRET=",
  "STRIPE_WEBHOOK_SECRET=",
  "SENTRY_DSN=",
].join("\n")

export const ENV_DIFF_SAMPLE_TARGET = [
  "# .env.production",
  "NODE_ENV=production",
  "PORT=3000",
  "LOG_LEVEL=info",
  "DATABASE_URL=postgres://prod:RealProdPass123@db.prod.internal:5432/atlas",
  "REDIS_URL=redis://:ProdRedisPass@cache.prod.internal:6379/0",
  "JWT_SECRET=",
  "FEATURE_CANARY_ENABLED=true",
].join("\n")

export const K8S_SAMPLE_INPUT = [
  "# Production service environment",
  "APP_ENV=production",
  "SERVER_PORT=8080",
  "LOG_LEVEL=info",
  "APP_TITLE=\u8ba2\u5355\u4e2d\u5fc3\u670d\u52a1",
  "DATABASE_URL=postgres://order_svc:P@ssw0rd2026@pg.prod.internal:5432/orders",
  "JWT_SIGNING_SECRET=prod-jwt-secret-key-do-not-commit",
  "STRIPE_API_KEY=sk_example_demo_api_key_placeholder",
].join("\n")

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"])

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function isConfigRecord(value: ConfigValue | undefined): value is Record<string, ConfigValue> {
  return value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value)
}

function createSafeRecord<T = ConfigValue>(): Record<string, T> {
  return Object.create(null) as Record<string, T>
}

function setSafeProp<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  })
}

class StructuralLimitError extends Error {
  constructor(
    readonly code: "expansionTooLarge" | "maxDepthExceeded" | "circularReference",
    message: string,
  ) {
    super(message)
    this.name = "StructuralLimitError"
  }
}

interface NormalizeState {
  visited: number
  ancestors: WeakSet<object>
  warnings: ConfigWarning[]
}

function normalizeConfigValue(
  value: unknown,
  depth: number,
  path: string,
  state: NormalizeState,
): ConfigValue {
  state.visited += 1
  if (state.visited > CONFIG_CONVERTER_LIMITS.maxNodes) {
    throw new StructuralLimitError(
      "expansionTooLarge",
      `Document exceeds safety limit of ${CONFIG_CONVERTER_LIMITS.maxNodes.toLocaleString()} nodes`,
    )
  }
  if (depth > CONFIG_CONVERTER_LIMITS.maxDepth) {
    throw new StructuralLimitError(
      "maxDepthExceeded",
      `Document nesting exceeds safety limit of ${CONFIG_CONVERTER_LIMITS.maxDepth} levels`,
    )
  }

  if (value === null || value === undefined) return null
  if (typeof value === "string" || typeof value === "boolean") return value
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value)
  if (typeof value === "bigint") {
    const asNumber = Number(value)
    return Number.isSafeInteger(asNumber) ? asNumber : value.toString()
  }
  if (value instanceof TomlDate || value instanceof Date) {
    return value.toISOString()
  }

  if (Array.isArray(value)) {
    if (state.ancestors.has(value)) {
      throw new StructuralLimitError("circularReference", "Circular alias reference detected")
    }
    state.ancestors.add(value)
    try {
      const out: ConfigValue[] = []
      for (let i = 0; i < value.length; i += 1) {
        out.push(normalizeConfigValue(value[i], depth + 1, `${path}[${i}]`, state))
      }
      return out
    } finally {
      state.ancestors.delete(value)
    }
  }

  if (isPlainRecord(value)) {
    if (state.ancestors.has(value)) {
      throw new StructuralLimitError("circularReference", "Circular alias reference detected")
    }
    state.ancestors.add(value)
    try {
      const out = createSafeRecord<ConfigValue>()
      for (const key of Object.keys(value)) {
        const nextPath = path ? `${path}.${key}` : key
        if (UNSAFE_KEYS.has(key)) {
          state.warnings.push({
            code: "unsafeKeySkipped",
            path: nextPath,
            detail: key,
          })
          continue
        }
        const child = value[key]
        if (child === undefined) continue
        setSafeProp(out, key, normalizeConfigValue(child, depth + 1, nextPath, state))
      }
      return out
    } finally {
      state.ancestors.delete(value)
    }
  }

  return String(value)
}

function sortConfigKeys(value: ConfigValue): ConfigValue {
  if (Array.isArray(value)) {
    return value.map(sortConfigKeys)
  }
  if (isConfigRecord(value)) {
    const out = createSafeRecord<ConfigValue>()
    for (const key of Object.keys(value).sort((a, b) => a.localeCompare(b))) {
      setSafeProp(out, key, sortConfigKeys(value[key]))
    }
    return out
  }
  return value
}

function countLeafKeys(value: ConfigValue): number {
  if (Array.isArray(value)) {
    return value.reduce<number>((sum, item) => sum + countLeafKeys(item), 0)
  }
  if (isConfigRecord(value)) {
    const keys = Object.keys(value)
    if (keys.length === 0) return 0
    return keys.reduce<number>((sum, k) => sum + Math.max(1, countLeafKeys(value[k])), 0)
  }
  return 1
}

function parseScalarValue(raw: string, inferTypes: boolean): ConfigPrimitive {
  if (!inferTypes) return raw
  const trimmed = raw.trim()
  if (trimmed === "") return ""
  if (trimmed === "true") return true
  if (trimmed === "false") return false
  if (trimmed === "null") return null
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(trimmed)) {
    const num = Number(trimmed)
    if (Number.isFinite(num) && (trimmed.includes(".") || trimmed.includes("e") || trimmed.includes("E") || Number.isSafeInteger(num))) {
      return num
    }
  }
  return raw
}

// ============================================================================
// Java Spring .properties Parser & Serializer
// ============================================================================

interface RawPropertyEntry {
  key: string
  value: string
  line: number
}

function unescapePropertiesSegment(
  raw: string,
  line: number,
  warnings: ConfigWarning[],
): string {
  let out = ""
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    if (ch !== "\\" || i + 1 >= raw.length) {
      out += ch
      continue
    }
    const next = raw[i + 1]
    if (next === "u") {
      const hex = raw.slice(i + 2, i + 6)
      if (/^[0-9a-fA-F]{4}$/.test(hex)) {
        out += String.fromCharCode(parseInt(hex, 16))
        i += 5
        continue
      }
      warnings.push({
        code: "invalidUnicodeEscape",
        detail: `Line ${line}: \\u${hex}`,
      })
      out += "\\u"
      i += 1
      continue
    }
    switch (next) {
      case "t":
        out += "\t"
        break
      case "n":
        out += "\n"
        break
      case "r":
        out += "\r"
        break
      case "f":
        out += "\f"
        break
      case "\\":
      case "=":
      case ":":
      case " ":
      case "#":
      case "!":
      case "'":
      case '"':
        out += next
        break
      default:
        out += next
        break
    }
    i += 1
  }
  return out
}

function hasOddTrailingBackslashes(line: string): boolean {
  let count = 0
  for (let i = line.length - 1; i >= 0 && line[i] === "\\"; i -= 1) {
    count += 1
  }
  return count % 2 === 1
}

function parseRawPropertiesEntries(
  text: string,
  warnings: ConfigWarning[],
): RawPropertyEntry[] {
  const normalized = stripBom(text).replace(/\r\n/g, "\n").replace(/\r/g, "\n")
  const rawLines = normalized.split("\n")
  const entries: RawPropertyEntry[] = []

  let i = 0
  while (i < rawLines.length) {
    const startLine = i + 1
    const line = rawLines[i]
    const trimmedStart = line.replace(/^[ \t\f]+/, "")
    if (trimmedStart.length === 0 || trimmedStart[0] === "#" || trimmedStart[0] === "!") {
      i += 1
      continue
    }

    let logical = trimmedStart
    while (hasOddTrailingBackslashes(logical) && i + 1 < rawLines.length) {
      i += 1
      logical = logical.slice(0, -1) + rawLines[i].replace(/^[ \t\f]+/, "")
    }
    i += 1

    // Split key and value following java.util.Properties rules
    let keyEnd = 0
    let escaped = false
    while (keyEnd < logical.length) {
      const ch = logical[keyEnd]
      if (escaped) {
        escaped = false
        keyEnd += 1
        continue
      }
      if (ch === "\\") {
        escaped = true
        keyEnd += 1
        continue
      }
      if (ch === "=" || ch === ":" || ch === " " || ch === "\t" || ch === "\f") {
        break
      }
      keyEnd += 1
    }

    const rawKey = logical.slice(0, keyEnd)
    let valStart = keyEnd
    while (valStart < logical.length && (logical[valStart] === " " || logical[valStart] === "\t" || logical[valStart] === "\f")) {
      valStart += 1
    }
    if (valStart < logical.length && (logical[valStart] === "=" || logical[valStart] === ":")) {
      valStart += 1
      while (valStart < logical.length && (logical[valStart] === " " || logical[valStart] === "\t" || logical[valStart] === "\f")) {
        valStart += 1
      }
    }
    const rawValue = logical.slice(valStart)

    const key = unescapePropertiesSegment(rawKey, startLine, warnings)
    const value = unescapePropertiesSegment(rawValue, startLine, warnings)
    if (key.length > 0) {
      entries.push({ key, value, line: startLine })
    }
  }

  return entries
}

type PathSegment = { kind: "key"; key: string } | { kind: "index"; index: number }

function parsePropertyPathSegments(key: string): PathSegment[] {
  const segments: PathSegment[] = []
  let i = 0
  let token = ""

  const flushToken = () => {
    if (token.length > 0) {
      segments.push({ kind: "key", key: token })
      token = ""
    }
  }

  while (i < key.length) {
    const ch = key[i]
    if (ch === ".") {
      flushToken()
      i += 1
      continue
    }
    if (ch === "[") {
      const closeIdx = key.indexOf("]", i + 1)
      if (closeIdx > i + 1) {
        const inside = key.slice(i + 1, closeIdx)
        if (/^\d+$/.test(inside)) {
          flushToken()
          segments.push({ kind: "index", index: Number(inside) })
          i = closeIdx + 1
          continue
        }
      }
    }
    token += ch
    i += 1
  }
  flushToken()
  return segments.length > 0 ? segments : [{ kind: "key", key }]
}

export function parseProperties(
  text: string,
  options: { expandDots?: boolean; inferTypes?: boolean } = {},
): { value: Record<string, ConfigValue>; warnings: ConfigWarning[] } {
  const expandDots = options.expandDots ?? true
  const inferTypes = options.inferTypes ?? true
  const warnings: ConfigWarning[] = []
  const entries = parseRawPropertiesEntries(text, warnings)
  const root = createSafeRecord<ConfigValue>()
  let nodeCount = 0

  for (const entry of entries) {
    const typedValue = parseScalarValue(entry.value, inferTypes)
    if (!expandDots) {
      if (UNSAFE_KEYS.has(entry.key)) {
        warnings.push({ code: "unsafeKeySkipped", path: entry.key, detail: entry.key })
        continue
      }
      nodeCount += 1
      if (nodeCount > CONFIG_CONVERTER_LIMITS.maxNodes) {
        throw new StructuralLimitError("expansionTooLarge", "Properties entry count exceeds safety limit")
      }
      setSafeProp(root, entry.key, typedValue)
      continue
    }

    const segments = parsePropertyPathSegments(entry.key)
    if (segments.length > CONFIG_CONVERTER_LIMITS.maxDepth) {
      throw new StructuralLimitError("maxDepthExceeded", "Properties nesting depth exceeds safety limit")
    }

    // Check prototype pollution and array index bounds before mutating anything
    let unsafeSegment: string | null = null
    let badIndex: number | null = null
    for (const seg of segments) {
      if (seg.kind === "key" && UNSAFE_KEYS.has(seg.key)) {
        unsafeSegment = seg.key
        break
      }
      if (seg.kind === "index" && (seg.index < 0 || seg.index > CONFIG_CONVERTER_LIMITS.maxArrayIndex)) {
        badIndex = seg.index
        break
      }
    }
    if (unsafeSegment !== null) {
      warnings.push({ code: "unsafeKeySkipped", path: entry.key, detail: unsafeSegment })
      continue
    }
    if (badIndex !== null) {
      warnings.push({ code: "arrayIndexOutOfBounds", path: entry.key, detail: String(badIndex) })
      continue
    }

    // If first segment is an index (e.g. "[0].host"), store under string key cleanly
    if (segments[0].kind === "index") {
      segments[0] = { kind: "key", key: String(segments[0].index) }
    }

    let cursor: Record<string, ConfigValue> | ConfigValue[] = root
    let conflict = false

    for (let s = 0; s < segments.length - 1; s += 1) {
      const seg = segments[s]
      const nextSeg = segments[s + 1]
      const wantArray = nextSeg.kind === "index"

      if (seg.kind === "key") {
        if (Array.isArray(cursor)) {
          conflict = true
          break
        }
        const existing: ConfigValue | undefined = cursor[seg.key]
        if (existing === undefined) {
          nodeCount += 1
          if (nodeCount > CONFIG_CONVERTER_LIMITS.maxNodes) {
            throw new StructuralLimitError("expansionTooLarge", "Expanded properties exceed safety limit")
          }
          const created: Record<string, ConfigValue> | ConfigValue[] = wantArray
            ? []
            : createSafeRecord<ConfigValue>()
          setSafeProp(cursor, seg.key, created)
          cursor = created
        } else if (wantArray && Array.isArray(existing)) {
          cursor = existing
        } else if (!wantArray && isConfigRecord(existing)) {
          cursor = existing
        } else {
          warnings.push({ code: "propertiesPathConflict", path: entry.key, detail: seg.key })
          const created: Record<string, ConfigValue> | ConfigValue[] = wantArray
            ? []
            : createSafeRecord<ConfigValue>()
          setSafeProp(cursor, seg.key, created)
          cursor = created
        }
      } else {
        if (!Array.isArray(cursor)) {
          conflict = true
          break
        }
        while (cursor.length <= seg.index) {
          cursor.push(null)
          nodeCount += 1
          if (nodeCount > CONFIG_CONVERTER_LIMITS.maxNodes) {
            throw new StructuralLimitError("expansionTooLarge", "Expanded properties exceed safety limit")
          }
        }
        const existing: ConfigValue | undefined = cursor[seg.index]
        if (existing === null || existing === undefined) {
          const created: Record<string, ConfigValue> | ConfigValue[] = wantArray
            ? []
            : createSafeRecord<ConfigValue>()
          cursor[seg.index] = created
          cursor = created
        } else if (wantArray && Array.isArray(existing)) {
          cursor = existing
        } else if (!wantArray && isConfigRecord(existing)) {
          cursor = existing
        } else {
          warnings.push({ code: "propertiesPathConflict", path: entry.key, detail: `[${seg.index}]` })
          const created: Record<string, ConfigValue> | ConfigValue[] = wantArray
            ? []
            : createSafeRecord<ConfigValue>()
          cursor[seg.index] = created
          cursor = created
        }
      }
    }

    if (conflict) {
      warnings.push({ code: "propertiesPathConflict", path: entry.key })
      continue
    }

    const last = segments[segments.length - 1]
    if (last.kind === "key") {
      if (Array.isArray(cursor)) {
        warnings.push({ code: "propertiesPathConflict", path: entry.key, detail: last.key })
        continue
      }
      if (isPlainRecord(cursor[last.key]) || Array.isArray(cursor[last.key])) {
        warnings.push({ code: "propertiesPathConflict", path: entry.key, detail: last.key })
        continue
      }
      setSafeProp(cursor, last.key, typedValue)
    } else {
      if (!Array.isArray(cursor)) {
        warnings.push({ code: "propertiesPathConflict", path: entry.key, detail: `[${last.index}]` })
        continue
      }
      while (cursor.length <= last.index) {
        cursor.push(null)
        nodeCount += 1
        if (nodeCount > CONFIG_CONVERTER_LIMITS.maxNodes) {
          throw new StructuralLimitError("expansionTooLarge", "Expanded properties exceed safety limit")
        }
      }
      cursor[last.index] = typedValue
    }
  }

  return { value: root, warnings }
}

function encodeCharToJavaUnicode(ch: string): string {
  let out = ""
  for (let i = 0; i < ch.length; i += 1) {
    const code = ch.charCodeAt(i)
    out += `\\u${code.toString(16).toUpperCase().padStart(4, "0")}`
  }
  return out
}

function escapePropertiesKey(key: string, asciiSafe: boolean): string {
  let out = ""
  for (const ch of key) {
    const code = ch.charCodeAt(0)
    if (ch === "\\") out += "\\\\"
    else if (ch === "\t") out += "\\t"
    else if (ch === "\n") out += "\\n"
    else if (ch === "\r") out += "\\r"
    else if (ch === "\f") out += "\\f"
    else if (ch === "=" || ch === ":" || ch === " " || ch === "#" || ch === "!") out += `\\${ch}`
    else if (code < 0x20 || (asciiSafe && (code > 0x7e || ch.length > 1))) {
      out += encodeCharToJavaUnicode(ch)
    } else {
      out += ch
    }
  }
  return out
}

function escapePropertiesValue(value: string, asciiSafe: boolean): string {
  let out = ""
  let leading = true
  for (const ch of value) {
    const code = ch.charCodeAt(0)
    if (ch === " " && leading) {
      out += "\\ "
      continue
    }
    leading = false
    if (ch === "\\") out += "\\\\"
    else if (ch === "\t") out += "\\t"
    else if (ch === "\n") out += "\\n"
    else if (ch === "\r") out += "\\r"
    else if (ch === "\f") out += "\\f"
    else if (code < 0x20 || (asciiSafe && (code > 0x7e || ch.length > 1))) {
      out += encodeCharToJavaUnicode(ch)
    } else {
      out += ch
    }
  }
  return out
}

export function stringifyProperties(
  value: ConfigValue,
  options: { asciiSafe?: boolean; separator?: "=" | ":"; sortKeys?: boolean } = {},
): { output: string; warnings: ConfigWarning[] } {
  const asciiSafe = options.asciiSafe ?? false
  const separator = options.separator ?? "="
  const warnings: ConfigWarning[] = []
  const lines: string[] = []
  const effective = options.sortKeys ? sortConfigKeys(value) : value

  const emit = (node: ConfigValue, prefix: string) => {
    if (node === null) {
      warnings.push({ code: "nullCoercedToEmpty", path: prefix || "root" })
      lines.push(`${escapePropertiesKey(prefix || "value", asciiSafe)}${separator}`)
      return
    }
    if (typeof node === "string" || typeof node === "number" || typeof node === "boolean") {
      lines.push(
        `${escapePropertiesKey(prefix || "value", asciiSafe)}${separator}${escapePropertiesValue(String(node), asciiSafe)}`,
      )
      return
    }
    if (Array.isArray(node)) {
      if (prefix === "") {
        warnings.push({ code: "lossyRootArray", path: "root" })
      }
      if (node.length === 0) {
        warnings.push({ code: "lossyEmptyContainer", path: prefix || "root" })
        return
      }
      for (let i = 0; i < node.length; i += 1) {
        const nextPrefix = prefix ? `${prefix}[${i}]` : `items[${i}]`
        emit(node[i], nextPrefix)
      }
      return
    }
    const keys = Object.keys(node)
    if (keys.length === 0) {
      if (prefix !== "") {
        warnings.push({ code: "lossyEmptyContainer", path: prefix })
      }
      return
    }
    for (const key of keys) {
      const nextPrefix = prefix ? `${prefix}.${key}` : key
      emit(node[key], nextPrefix)
    }
  }

  emit(effective, "")
  return { output: lines.join("\n"), warnings }
}

// ============================================================================
// Pure TypeScript INI Parser & Serializer
// ============================================================================

function parseIniQuotedOrUnquotedValue(raw: string): { value: string; wasQuoted: boolean } {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return { value: "", wasQuoted: false }
  const first = trimmed[0]
  if (first === '"' || first === "'") {
    let out = ""
    let i = 1
    let closed = false
    while (i < trimmed.length) {
      const ch = trimmed[i]
      if (first === '"' && ch === "\\" && i + 1 < trimmed.length) {
        const next = trimmed[i + 1]
        if (next === "n") out += "\n"
        else if (next === "r") out += "\r"
        else if (next === "t") out += "\t"
        else out += next
        i += 2
        continue
      }
      if (ch === first) {
        closed = true
        break
      }
      out += ch
      i += 1
    }
    if (closed) {
      return { value: out, wasQuoted: true }
    }
  }

  // Strip inline comment preceded by whitespace
  let end = trimmed.length
  for (let i = 0; i < trimmed.length; i += 1) {
    if ((trimmed[i] === ";" || trimmed[i] === "#") && (i === 0 || /\s/.test(trimmed[i - 1]))) {
      end = i
      break
    }
  }
  return { value: trimmed.slice(0, end).trimEnd(), wasQuoted: false }
}

export function parseIni(
  text: string,
  options: { inferTypes?: boolean } = {},
): { value: Record<string, ConfigValue>; warnings: ConfigWarning[] } {
  const inferTypes = options.inferTypes ?? true
  const warnings: ConfigWarning[] = []
  const normalized = stripBom(text).replace(/\r\n/g, "\n").replace(/\r/g, "\n")
  const lines = normalized.split("\n")
  const root = createSafeRecord<ConfigValue>()
  let currentSection: Record<string, ConfigValue> = root
  let currentSectionPath = ""
  let skipSection = false
  let nodeCount = 0

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNum = idx + 1
    const trimmed = lines[idx].trim()
    if (!trimmed || trimmed.startsWith(";") || trimmed.startsWith("#")) {
      continue
    }

    if (trimmed.startsWith("[")) {
      const closeBracket = trimmed.indexOf("]")
      if (closeBracket === -1) {
        const err = new Error(`Unclosed INI section header at line ${lineNum}`)
        ;(err as Error & { line?: number }).line = lineNum
        throw err
      }
      const trailing = trimmed.slice(closeBracket + 1).trim()
      if (trailing.length > 0 && !trailing.startsWith(";") && !trailing.startsWith("#")) {
        const err = new Error(`Unexpected trailing characters after section header at line ${lineNum}`)
        ;(err as Error & { line?: number }).line = lineNum
        throw err
      }
      const sectionName = trimmed.slice(1, closeBracket).trim()
      if (!sectionName) {
        const err = new Error(`Empty INI section name at line ${lineNum}`)
        ;(err as Error & { line?: number }).line = lineNum
        throw err
      }
      const parts = sectionName.split(".").map((p) => p.trim()).filter(Boolean)
      if (parts.length > CONFIG_CONVERTER_LIMITS.maxDepth) {
        throw new StructuralLimitError("maxDepthExceeded", "INI section nesting exceeds safety limit")
      }
      const badPart = parts.find((p) => UNSAFE_KEYS.has(p))
      if (badPart) {
        warnings.push({ code: "unsafeKeySkipped", path: sectionName, detail: badPart })
        skipSection = true
        currentSectionPath = sectionName
        continue
      }
      skipSection = false
      currentSectionPath = parts.join(".")
      let cursor = root
      for (const part of parts) {
        const existing = cursor[part]
        if (!isPlainRecord(existing)) {
          nodeCount += 1
          if (nodeCount > CONFIG_CONVERTER_LIMITS.maxNodes) {
            throw new StructuralLimitError("expansionTooLarge", "INI structure exceeds safety limit")
          }
          const created = createSafeRecord<ConfigValue>()
          setSafeProp(cursor, part, created)
          cursor = created
        } else {
          cursor = existing
        }
      }
      currentSection = cursor
      continue
    }

    if (skipSection) continue

    const eqIdx = trimmed.indexOf("=")
    if (eqIdx === -1) {
      const err = new Error(`Expected '=' in INI entry at line ${lineNum}`)
      ;(err as Error & { line?: number }).line = lineNum
      throw err
    }

    let key = trimmed.slice(0, eqIdx).trim()
    const isArrayPush = key.endsWith("[]")
    if (isArrayPush) {
      key = key.slice(0, -2).trim()
    }
    if (!key) {
      const err = new Error(`Empty INI key at line ${lineNum}`)
      ;(err as Error & { line?: number }).line = lineNum
      throw err
    }

    const fullPath = currentSectionPath ? `${currentSectionPath}.${key}` : key
    if (UNSAFE_KEYS.has(key)) {
      warnings.push({ code: "unsafeKeySkipped", path: fullPath, detail: key })
      continue
    }

    const { value: rawParsed, wasQuoted } = parseIniQuotedOrUnquotedValue(trimmed.slice(eqIdx + 1))
    const finalVal: ConfigPrimitive = wasQuoted ? rawParsed : parseScalarValue(rawParsed, inferTypes)

    nodeCount += 1
    if (nodeCount > CONFIG_CONVERTER_LIMITS.maxNodes) {
      throw new StructuralLimitError("expansionTooLarge", "INI entry count exceeds safety limit")
    }

    const existing = currentSection[key]
    if (isArrayPush) {
      if (Array.isArray(existing)) {
        existing.push(finalVal)
      } else if (existing === undefined) {
        setSafeProp(currentSection, key, [finalVal])
      } else {
        setSafeProp(currentSection, key, [existing, finalVal])
      }
    } else if (existing !== undefined) {
      if (Array.isArray(existing)) {
        existing.push(finalVal)
      } else {
        setSafeProp(currentSection, key, [existing, finalVal])
      }
    } else {
      setSafeProp(currentSection, key, finalVal)
    }
  }

  return { value: root, warnings }
}

function formatIniValue(val: ConfigPrimitive): string {
  if (val === null) return ""
  if (typeof val === "boolean" || typeof val === "number") return String(val)
  const needsQuote =
    val.length === 0
      ? false
      : /^\s|\s$|[#;"'\n\r\t]/.test(val)
  if (!needsQuote) return val
  return `"${val
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t")
    .replace(/"/g, '\\"')}"`
}

export function stringifyIni(
  value: ConfigValue,
  options: { sortKeys?: boolean } = {},
): { output: string; warnings: ConfigWarning[] } {
  const warnings: ConfigWarning[] = []
  const effective = options.sortKeys ? sortConfigKeys(value) : value
  const rootLines: string[] = []
  const sections: Array<{ name: string; lines: string[] }> = []

  const emitRecord = (record: Record<string, ConfigValue>, sectionPrefix: string) => {
    const scalarLines: string[] = []
    const childSections: Array<[string, Record<string, ConfigValue>]> = []

    for (const key of Object.keys(record)) {
      const child = record[key]
      const fullPath = sectionPrefix ? `${sectionPrefix}.${key}` : key

      if (child === null) {
        warnings.push({ code: "nullCoercedToEmpty", path: fullPath })
        scalarLines.push(`${key} =`)
      } else if (typeof child === "string" || typeof child === "number" || typeof child === "boolean") {
        scalarLines.push(`${key} = ${formatIniValue(child)}`)
      } else if (Array.isArray(child)) {
        if (child.length === 0) {
          warnings.push({ code: "lossyEmptyContainer", path: fullPath })
          continue
        }
        const allPrimitive = child.every(
          (item) => item === null || (typeof item !== "object"),
        )
        if (allPrimitive) {
          warnings.push({ code: "iniArrayFlattened", path: fullPath })
          for (const item of child) {
            if (item === null) {
              warnings.push({ code: "nullCoercedToEmpty", path: fullPath })
            }
            scalarLines.push(`${key}[] = ${formatIniValue(item as ConfigPrimitive)}`)
          }
        } else {
          warnings.push({ code: "lossyNestedArray", path: fullPath })
          for (let i = 0; i < child.length; i += 1) {
            const item = child[i]
            const itemPath = `${fullPath}.${i}`
            if (isPlainRecord(item)) {
              childSections.push([itemPath, item])
            } else if (Array.isArray(item)) {
              const wrapped = createSafeRecord<ConfigValue>()
              for (let j = 0; j < item.length; j += 1) {
                setSafeProp(wrapped, String(j), item[j])
              }
              childSections.push([itemPath, wrapped])
            } else {
              scalarLines.push(`${key}.${i} = ${formatIniValue(item as ConfigPrimitive)}`)
            }
          }
        }
      } else if (isPlainRecord(child)) {
        if (Object.keys(child).length === 0) {
          warnings.push({ code: "lossyEmptyContainer", path: fullPath })
          continue
        }
        childSections.push([fullPath, child])
      }
    }

    if (sectionPrefix === "") {
      rootLines.push(...scalarLines)
    } else if (scalarLines.length > 0) {
      sections.push({ name: sectionPrefix, lines: scalarLines })
    }

    for (const [childPath, childObj] of childSections) {
      emitRecord(childObj, childPath)
    }
  }

  if (Array.isArray(effective)) {
    warnings.push({ code: "lossyRootArray", path: "root" })
    const wrapped = createSafeRecord<ConfigValue>()
    setSafeProp(wrapped, "items", effective)
    emitRecord(wrapped, "")
  } else if (isPlainRecord(effective)) {
    emitRecord(effective, "")
  } else {
    rootLines.push(`value = ${formatIniValue(effective)}`)
  }

  const blocks: string[] = []
  if (rootLines.length > 0) blocks.push(rootLines.join("\n"))
  for (const sec of sections) {
    blocks.push(`[${sec.name}]\n${sec.lines.join("\n")}`)
  }
  return { output: blocks.join("\n\n"), warnings }
}

// ============================================================================
// TOML Safe Sanitization (strip nulls + wrap non-object root with warnings)
// ============================================================================

function sanitizeForToml(
  value: ConfigValue,
  path: string,
  warnings: ConfigWarning[],
): unknown {
  if (value === null) {
    warnings.push({ code: "tomlNullSkipped", path: path || "root" })
    return undefined
  }
  if (Array.isArray(value)) {
    const out: unknown[] = []
    for (let i = 0; i < value.length; i += 1) {
      const cleaned = sanitizeForToml(value[i], `${path}[${i}]`, warnings)
      if (cleaned !== undefined) out.push(cleaned)
    }
    return out
  }
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value)) {
      const nextPath = path ? `${path}.${key}` : key
      const cleaned = sanitizeForToml(value[key], nextPath, warnings)
      if (cleaned !== undefined) {
        out[key] = cleaned
      }
    }
    return out
  }
  return value
}

// ============================================================================
// Format Auto-Detection & 5-Way Converter
// ============================================================================

export function detectFormatFromFilename(filename?: string | null): ConfigFormat | null {
  if (!filename) return null
  const lower = filename.toLowerCase().trim()
  const ext = lower.includes(".") ? lower.split(".").pop() ?? "" : ""
  if (ext === "toml") return "toml"
  if (ext === "yaml" || ext === "yml") return "yaml"
  if (ext === "json" || ext === "jsonc") return "json"
  if (ext === "ini" || ext === "cfg" || ext === "conf") return "ini"
  if (ext === "properties") return "properties"
  return null
}

export function detectIncomingTargetTab(
  text: string,
  filename?: string | null,
): "converter" | "env" {
  if (filename) {
    const base = filename.trim().split(/[/\\]/).pop()?.toLowerCase() ?? ""
    if (base === ".env" || base.startsWith(".env.") || base.endsWith(".env")) {
      return "env"
    }
    if (detectFormatFromFilename(base) !== null) {
      return "converter"
    }
  }

  const lines = stripBom(text)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"))
  if (lines.length === 0) return "converter"
  if (lines[0].startsWith("{") || lines[0].startsWith("[") || lines[0] === "---") {
    return "converter"
  }
  let envLike = 0
  for (const line of lines) {
    if (/^(?:export\s+)?[A-Z][A-Z0-9_]*\s*=/.test(line)) {
      envLike += 1
    } else if (/^\[.+\]$/.test(line) || /^[a-z0-9_-]+\.[a-z0-9_.-]+\s*[=:]/.test(line)) {
      return "converter"
    }
  }
  return envLike > 0 && envLike / lines.length >= 0.7 ? "env" : "converter"
}

export function detectConfigFormat(input: string, filename?: string | null): ConfigFormat {
  const byName = detectFormatFromFilename(filename)
  if (byName) return byName

  const trimmed = stripBom(input).trim()
  if (!trimmed) return "toml"

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      JSON.parse(trimmed)
      return "json"
    } catch {
      // Could be TOML / INI starting with [section]
    }
  }

  const lines = trimmed.split(/\r?\n/)
  const nonEmpty = lines.map((l) => l.trim()).filter((l) => l.length > 0)

  const hasSectionHeader = nonEmpty.some((l) => /^\[{1,2}[^\]\r\n]+\]{1,2}\s*(?:[#;].*)?$/.test(l))
  const hasSemicolonComment = nonEmpty.some((l) => l.startsWith(";"))
  const hasDoubleBracket = nonEmpty.some((l) => /^\[\[[^\]\r\n]+\]\]/.test(l))
  const hasBangComment = nonEmpty.some((l) => l.startsWith("!"))
  const hasUnicodeEscape = /\\u[0-9a-fA-F]{4}/.test(trimmed)
  const hasYamlDocMarker = nonEmpty[0] === "---"
  const hasYamlListItem = nonEmpty.some((l) => /^-\s+\S/.test(l))

  if (hasYamlDocMarker) return "yaml"
  if (hasDoubleBracket) return "toml"

  if (hasSectionHeader) {
    if (hasSemicolonComment) return "ini"
    try {
      tomlParse(trimmed, { maxDepth: CONFIG_CONVERTER_LIMITS.maxDepth })
      return "toml"
    } catch {
      return "ini"
    }
  }

  if (hasBangComment || hasUnicodeEscape) {
    return "properties"
  }

  // Distinguish YAML vs properties vs INI/TOML without section headers
  let eqCount = 0
  let dottedEqCount = 0
  let yamlColonCount = 0
  let quotedTomlEqCount = 0

  for (const line of nonEmpty) {
    if (line.startsWith("#") || line.startsWith(";") || line.startsWith("!")) continue
    if (/^[A-Za-z0-9_.-]+(?:\[\d+\])?(?:\.[A-Za-z0-9_.-]+(?:\[\d+\])?)+\s*[=:]/.test(line)) {
      dottedEqCount += 1
    }
    if (/^[^:=#;\s][^:=]*=/.test(line)) {
      eqCount += 1
      if (/=\s*(?:["'\[{]|true\b|false\b|-?\d+(?:\.\d+)?\s*(?:#.*)?$)/.test(line)) {
        quotedTomlEqCount += 1
      }
    } else if (/^[A-Za-z0-9_.-]+\s*:(?:\s+.*|\s*)$/.test(line)) {
      yamlColonCount += 1
    }
  }

  if (hasYamlListItem || (yamlColonCount > 0 && eqCount === 0 && dottedEqCount === 0)) {
    return "yaml"
  }
  if (dottedEqCount > 0 && !hasSemicolonComment) {
    return "properties"
  }
  if (hasSemicolonComment && eqCount > 0) {
    return "ini"
  }
  if (eqCount > 0) {
    if (quotedTomlEqCount === eqCount) {
      try {
        tomlParse(trimmed, { maxDepth: CONFIG_CONVERTER_LIMITS.maxDepth })
        return "toml"
      } catch {
        // Fall through to properties
      }
    }
    return "properties"
  }

  return "yaml"
}

function yamlErrorLocation(error: unknown): TextLocation | null {
  const mark = (error as { mark?: { line?: number; column?: number } } | null)?.mark
  if (typeof mark?.line !== "number") return null
  return {
    line: mark.line + 1,
    column: typeof mark.column === "number" ? mark.column + 1 : 1,
  }
}

export function parseYamlSafe(
  text: string,
  warnings: ConfigWarning[],
): ConfigValue {
  let eventCount = 0
  const docs: unknown[] = []
  yaml.loadAll(
    stripBom(text),
    (doc) => {
      if (doc !== undefined) docs.push(doc)
    },
    {
      schema: yaml.JSON_SCHEMA,
      listener: () => {
        eventCount += 1
        if (eventCount > CONFIG_CONVERTER_LIMITS.maxYamlEvents) {
          throw new StructuralLimitError(
            "expansionTooLarge",
            `YAML parse events exceeded safety limit (${CONFIG_CONVERTER_LIMITS.maxYamlEvents.toLocaleString()})`,
          )
        }
      },
    },
  )

  if (docs.length === 0) {
    return createSafeRecord<ConfigValue>()
  }
  const raw = docs.length === 1 ? docs[0] : docs
  if (docs.length > 1) {
    warnings.push({ code: "yamlMultiDocument", detail: String(docs.length) })
  }
  return normalizeConfigValue(raw, 0, "", {
    visited: 0,
    ancestors: new WeakSet<object>(),
    warnings,
  })
}

export function parseConfigSource(
  input: string,
  format: ConfigFormat,
  options: { propertiesExpandDots?: boolean; inferTypes?: boolean } = {},
): { ok: true; value: ConfigValue; warnings: ConfigWarning[] } | { ok: false; code: ConfigErrorCode; message: string; location: TextLocation | null } {
  const warnings: ConfigWarning[] = []
  try {
    if (format === "json") {
      const parsed = JSON.parse(stripBom(input)) as unknown
      const value = normalizeConfigValue(parsed, 0, "", {
        visited: 0,
        ancestors: new WeakSet<object>(),
        warnings,
      })
      return { ok: true, value, warnings }
    }

    if (format === "yaml") {
      const value = parseYamlSafe(input, warnings)
      return { ok: true, value, warnings }
    }

    if (format === "toml") {
      const parsed = tomlParse(stripBom(input), {
        maxDepth: CONFIG_CONVERTER_LIMITS.maxDepth,
        unsafeKeyBehaviour: "keep",
      })
      const value = normalizeConfigValue(parsed, 0, "", {
        visited: 0,
        ancestors: new WeakSet<object>(),
        warnings,
      })
      return { ok: true, value, warnings }
    }

    if (format === "ini") {
      const parsed = parseIni(input, { inferTypes: options.inferTypes })
      return { ok: true, value: parsed.value, warnings: parsed.warnings }
    }

    const parsed = parseProperties(input, {
      expandDots: options.propertiesExpandDots ?? true,
      inferTypes: options.inferTypes ?? true,
    })
    return { ok: true, value: parsed.value, warnings: parsed.warnings }
  } catch (error) {
    if (error instanceof StructuralLimitError) {
      return { ok: false, code: error.code, message: error.message, location: null }
    }
    if (error instanceof TomlError) {
      return {
        ok: false,
        code: "invalidToml",
        message: error.message,
        location: { line: error.line, column: error.column },
      }
    }
    const message = error instanceof Error ? error.message : String(error)
    if (format === "json") {
      return {
        ok: false,
        code: "invalidJson",
        message,
        location: error instanceof Error ? jsonErrorLocation(input, error) : null,
      }
    }
    if (format === "yaml") {
      return {
        ok: false,
        code: "invalidYaml",
        message,
        location: yamlErrorLocation(error),
      }
    }
    const line = (error as { line?: number } | null)?.line
    return {
      ok: false,
      code: format === "ini" ? "invalidIni" : "invalidProperties",
      message,
      location: typeof line === "number" ? { line, column: 1 } : null,
    }
  }
}

export function convertConfig(input: string, options: ConfigConvertOptions): ConfigConvertResult {
  const inputBytes = utf8ByteLength(input)
  const detectedSourceFormat: ConfigFormat =
    !options.sourceFormat || options.sourceFormat === "auto"
      ? detectConfigFormat(input, options.filename)
      : options.sourceFormat

  if (inputBytes > CONFIG_CONVERTER_LIMITS.maxInputBytes) {
    return {
      ok: false,
      code: "inputTooLarge",
      message: "Input exceeds 2 MB limit",
      detectedSourceFormat,
      location: null,
    }
  }

  if (stripBom(input).trim().length === 0) {
    return {
      ok: false,
      code: "emptyInput",
      message: "Input is empty",
      detectedSourceFormat,
      location: null,
    }
  }

  const parsed = parseConfigSource(input, detectedSourceFormat, {
    propertiesExpandDots: options.propertiesExpandDots,
    inferTypes: options.inferTypes,
  })
  if (!parsed.ok) {
    return {
      ok: false,
      code: parsed.code,
      message: parsed.message,
      detectedSourceFormat,
      location: parsed.location,
    }
  }

  const warnings: ConfigWarning[] = [...parsed.warnings]
  const normalizedValue = options.sortKeys ? sortConfigKeys(parsed.value) : parsed.value
  const indentSize = options.indentSize ?? 2

  try {
    let output = ""
    if (options.targetFormat === "json") {
      output = JSON.stringify(normalizedValue, null, indentSize)
    } else if (options.targetFormat === "yaml") {
      output = yaml
        .dump(normalizedValue, {
          schema: yaml.JSON_SCHEMA,
          indent: indentSize,
          lineWidth: -1,
          noRefs: true,
          sortKeys: Boolean(options.sortKeys),
        })
        .trimEnd()
    } else if (options.targetFormat === "toml") {
      let tomlRoot: ConfigValue = normalizedValue
      if (!isPlainRecord(tomlRoot)) {
        warnings.push({ code: "tomlRootWrapped", path: "root" })
        const wrapped = createSafeRecord<ConfigValue>()
        setSafeProp(wrapped, Array.isArray(tomlRoot) ? "items" : "value", tomlRoot)
        tomlRoot = wrapped
      }
      const cleaned = sanitizeForToml(tomlRoot, "", warnings) as Record<string, unknown>
      output = tomlStringify(cleaned, { maxDepth: CONFIG_CONVERTER_LIMITS.maxDepth }).trimEnd()
    } else if (options.targetFormat === "ini") {
      const res = stringifyIni(normalizedValue, { sortKeys: false })
      output = res.output
      warnings.push(...res.warnings)
    } else {
      const res = stringifyProperties(normalizedValue, {
        asciiSafe: options.propertiesAsciiSafe ?? false,
        separator: options.propertiesSeparator ?? "=",
        sortKeys: false,
      })
      output = res.output
      warnings.push(...res.warnings)
    }

    return {
      ok: true,
      output,
      detectedSourceFormat,
      targetFormat: options.targetFormat,
      warnings,
      stats: {
        inputBytes,
        outputBytes: utf8ByteLength(output),
        keyCount: countLeafKeys(normalizedValue),
        lineCount: output ? output.split("\n").length : 0,
      },
    }
  } catch (error) {
    return {
      ok: false,
      code: "serializationFailed",
      message: error instanceof Error ? error.message : String(error),
      detectedSourceFormat,
      location: null,
    }
  }
}

export function getConfigFormatExtension(format: ConfigFormat): string {
  switch (format) {
    case "toml":
      return "toml"
    case "yaml":
      return "yaml"
    case "json":
      return "json"
    case "ini":
      return "ini"
    case "properties":
      return "properties"
  }
}

// ============================================================================
// .env Syntax-Preserving Parser, Redactor, Security Scanner & Dual-Env Diff
// ============================================================================

export type EnvQuoteStyle = "none" | "single" | "double" | "backtick"

export type EnvAstNode =
  | { kind: "blank"; raw: string; line: number }
  | { kind: "comment"; raw: string; line: number }
  | { kind: "invalid"; raw: string; line: number }
  | {
      kind: "entry"
      line: number
      endLine: number
      leadingWhitespace: string
      exportPrefix: string
      key: string
      equalsSeparator: string
      quote: EnvQuoteStyle
      rawValue: string
      value: string
      inlineComment: string
      isMultiline: boolean
      unclosedQuote: boolean
    }

export type EnvAuditCode =
  | "duplicateKey"
  | "unquotedSpace"
  | "unquotedHash"
  | "invalidLine"
  | "unclosedQuote"
  | "leakedSecret"

export interface EnvAuditFinding {
  severity: "error" | "warning" | "info"
  code: EnvAuditCode
  line: number
  key?: string
  detail?: string
}

export interface ParsedEnvDocument {
  nodes: EnvAstNode[]
  entries: Extract<EnvAstNode, { kind: "entry" }>[]
  findings: EnvAuditFinding[]
}

const LEAKED_SECRET_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: "PEM Private Key", regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { label: "OpenAI / Stripe Secret Key", regex: /\b(?:sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|rk_(?:live|test)_[A-Za-z0-9]{16,})\b/ },
  { label: "GitHub Token", regex: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
  { label: "AWS Access Key ID", regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { label: "Slack Token", regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/ },
  { label: "Google API Key", regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { label: "JWT Token", regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
]

const SENSITIVE_KEY_SEGMENTS = new Set([
  "SECRET",
  "SECRETS",
  "KEY",
  "KEYS",
  "TOKEN",
  "TOKENS",
  "PASS",
  "PASSWD",
  "PASSWORD",
  "PASSWORDS",
  "PWD",
  "AUTH",
  "CREDENTIAL",
  "CREDENTIALS",
  "CREDS",
  "PRIVATE",
  "PRIVKEY",
  "SIGNING",
  "SIGNATURE",
  "SALT",
  "PEPPER",
  "HMAC",
  "JWT",
  "CIPHER",
  "ENCRYPTION",
  "APIKEY",
  "ACCESSKEY",
  "SECRETKEY",
  "CLIENTSECRET",
  "WEBHOOK",
  "BEARER",
  "COOKIE",
  "SESSION",
  "PIN",
  "OTP",
  "TOTP",
  "PASSPHRASE",
])

const SAFE_PUBLIC_KEY_HINTS = new Set([
  "PUBLIC",
  "PUBKEY",
  "PUBLISHABLE",
  "SITEKEY",
])

const URL_OR_DSN_SEGMENTS = new Set(["URL", "URI", "DSN", "ENDPOINT", "CONNECTION", "CONN", "HOST"])

function splitKeySegments(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean)
}

export function detectLeakedSecretLabel(value: string): string | null {
  if (!value || value.includes("<REDACTED>")) return null
  for (const pattern of LEAKED_SECRET_PATTERNS) {
    if (pattern.regex.test(value)) {
      return pattern.label
    }
  }
  if (hasUrlCredentials(value)) {
    return "Connection String Credentials"
  }
  return null
}

function hasUrlCredentials(value: string): boolean {
  const match = /^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^\s/?#]+)@([^\s/?#]+)/.exec(value.trim())
  if (!match) return false
  const userinfo = match[2]
  if (!userinfo || userinfo.includes("<REDACTED>")) return false
  const colonIdx = userinfo.indexOf(":")
  if (colonIdx !== -1) {
    const pass = userinfo.slice(colonIdx + 1)
    return pass.length > 0 && !isPlaceholderValue(pass)
  }
  return false
}

function isPlaceholderValue(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return true
  if (/^<[^>]+>$/.test(trimmed)) return true
  if (/^\$\{[^}]+\}$/.test(trimmed)) return true
  if (/^(?:changeme|replace_me|your_.*_here|xxx+|\*+|placeholder|redacted)$/i.test(trimmed)) {
    return true
  }
  return false
}

/**
 * Surgically redacts passwords in connection URLs (postgres://user:pass@host/db,
 * redis://:pass@host, Sentry DSN https://key@sentry.io/1), key=value DSNs
 * (Password=...;), and sensitive URL query params (?token=..., ?api_key=...).
 */
export function redactConnectionStringSecrets(
  value: string,
  placeholder = "<REDACTED>",
): { redacted: string; changed: boolean } {
  let result = value
  let changed = false

  // 1. Standard URI scheme://userinfo@host...
  // Match authority segment safely even when password contains '@' by scanning up to first /, ?, #
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/?#\s]+)(.*)$/.exec(result)
  if (schemeMatch) {
    const scheme = schemeMatch[1]
    const authority = schemeMatch[2]
    const rest = schemeMatch[3]
    const lastAt = authority.lastIndexOf("@")
    if (lastAt > 0) {
      const userinfo = authority.slice(0, lastAt)
      const hostPort = authority.slice(lastAt + 1)
      const colonIdx = userinfo.indexOf(":")
      if (colonIdx !== -1) {
        const user = userinfo.slice(0, colonIdx)
        const pass = userinfo.slice(colonIdx + 1)
        if (pass.length > 0 && pass !== placeholder) {
          result = `${scheme}${user}:${placeholder}@${hostPort}${rest}`
          changed = true
        }
      } else if (userinfo.length > 0 && userinfo !== placeholder) {
        // e.g., Sentry DSN: https://<key>@o123.ingest.sentry.io/456
        result = `${scheme}${placeholder}@${hostPort}${rest}`
        changed = true
      }
    }
  }

  // 2. Sensitive query string parameters (?password=..., &token=..., &api_key=...)
  const queryRedacted = result.replace(
    /([?&](?:pass|password|pwd|token|access_token|api_key|apikey|secret|auth|key)=)([^&#\s]+)/gi,
    (full, prefix: string, paramVal: string) => {
      if (paramVal === placeholder) return full
      changed = true
      return `${prefix}${placeholder}`
    },
  )
  result = queryRedacted

  // 3. Key=Value DSNs (SQL Server / Postgres libpq: Password=xxx; or password=xxx)
  const kvRedacted = result.replace(
    /(\b(?:password|pwd|secret|accesskey|sharedaccesskey)\s*=\s*)([^;\s]+)/gi,
    (full, prefix: string, paramVal: string) => {
      if (paramVal === placeholder) return full
      changed = true
      return `${prefix}${placeholder}`
    },
  )
  result = kvRedacted

  return { redacted: result, changed }
}

export function isSensitiveEnvKey(key: string, value = ""): boolean {
  const segments = splitKeySegments(key)
  const upper = key.toUpperCase()

  // Explicitly public keys are safe unless value itself contains a leaked credential
  const hasPublicMarker =
    upper.startsWith("NEXT_PUBLIC_") ||
    upper.startsWith("VITE_PUBLIC_") ||
    segments.some((s) => SAFE_PUBLIC_KEY_HINTS.has(s))

  if (detectLeakedSecretLabel(value) !== null) {
    return true
  }

  if (hasPublicMarker) {
    // Even NEXT_PUBLIC_SENTRY_DSN or NEXT_PUBLIC_API_KEY could carry URL credentials
    if (segments.includes("DSN") && value.includes("@")) return true
    return false
  }

  if (segments.includes("DSN")) return true

  // URL / URI keys are sensitive only if they carry credentials or also contain a secret segment
  const isUrlKey = segments.some((s) => URL_OR_DSN_SEGMENTS.has(s))
  const hasSecretSegment = segments.some((s) => SENSITIVE_KEY_SEGMENTS.has(s))

  if (hasSecretSegment) {
    // Avoid false positives on harmless metadata keys like KEY_PREFIX, SESSION_TTL, PASSWORD_MIN_LENGTH, TOKEN_EXPIRES_IN
    const lastSeg = segments[segments.length - 1]
    if (
      ["TTL", "TIMEOUT", "EXPIRES", "EXPIRY", "DURATION", "MAX", "MIN", "LENGTH", "LEN", "ALGO", "ALGORITHM", "FORMAT", "HEADER", "PREFIX", "NAME", "TYPE", "MODE", "ENABLED", "DISABLE", "DISABLED", "COUNT", "SIZE", "PORT", "REGION"].includes(
        lastSeg,
      )
    ) {
      return false
    }
    return true
  }

  if (isUrlKey) {
    const conn = redactConnectionStringSecrets(value)
    return conn.changed
  }

  return false
}

function unescapeDoubleQuotedEnv(raw: string): string {
  return raw
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\")
}

export function parseEnvDocument(text: string): ParsedEnvDocument {
  const normalized = stripBom(text).replace(/\r\n/g, "\n").replace(/\r/g, "\n")
  const lines = normalized.split("\n")
  const nodes: EnvAstNode[] = []
  const entries: Extract<EnvAstNode, { kind: "entry" }>[] = []
  const findings: EnvAuditFinding[] = []
  const seenKeys = new Map<string, number>()

  let i = 0
  while (i < lines.length) {
    const lineNum = i + 1
    const rawLine = lines[i]
    const trimmed = rawLine.trim()

    if (trimmed.length === 0) {
      nodes.push({ kind: "blank", raw: rawLine, line: lineNum })
      i += 1
      continue
    }

    if (trimmed.startsWith("#")) {
      nodes.push({ kind: "comment", raw: rawLine, line: lineNum })
      i += 1
      continue
    }

    const headerMatch = /^([ \t]*)(export[ \t]+)?([A-Za-z_][A-Za-z0-9_.-]*)([ \t]*=[ \t]*)(.*)$/.exec(rawLine)
    if (!headerMatch) {
      nodes.push({ kind: "invalid", raw: rawLine, line: lineNum })
      findings.push({
        severity: "error",
        code: "invalidLine",
        line: lineNum,
        detail: trimmed.slice(0, 60),
      })
      i += 1
      continue
    }

    const leadingWhitespace = headerMatch[1]
    const exportPrefix = headerMatch[2] ?? ""
    const key = headerMatch[3]
    let equalsSeparator = headerMatch[4]
    const rest = headerMatch[5]

    let quote: EnvQuoteStyle = "none"
    let rawValue = ""
    let value = ""
    let inlineComment = ""
    let endLine = lineNum
    let isMultiline = false
    let unclosedQuote = false

    if (rest.startsWith('"') || rest.startsWith("'") || rest.startsWith("`")) {
      const qChar = rest[0]
      quote = qChar === '"' ? "double" : qChar === "'" ? "single" : "backtick"

      // Scan for matching closing quote (may span multiple lines)
      let buffer = rest.slice(1)
      let currentLineIdx = i
      let closed = false
      let collected = ""

      while (!closed) {
        let pos = 0
        while (pos < buffer.length) {
          const ch = buffer[pos]
          if (quote === "double" && ch === "\\" && pos + 1 < buffer.length) {
            collected += ch + buffer[pos + 1]
            pos += 2
            continue
          }
          if (ch === qChar) {
            closed = true
            inlineComment = buffer.slice(pos + 1)
            break
          }
          collected += ch
          pos += 1
        }
        if (closed) break
        if (currentLineIdx + 1 >= lines.length) {
          unclosedQuote = true
          break
        }
        currentLineIdx += 1
        isMultiline = true
        collected += "\n"
        buffer = lines[currentLineIdx]
      }

      endLine = currentLineIdx + 1
      i = currentLineIdx + 1
      rawValue = collected
      value = quote === "double" ? unescapeDoubleQuotedEnv(collected) : collected

      if (unclosedQuote) {
        findings.push({
          severity: "error",
          code: "unclosedQuote",
          line: lineNum,
          key,
        })
      }
    } else {
      // Unquoted value: check for inline comment preceded by whitespace
      if (rest.startsWith("#") && /[ \t]$/.test(equalsSeparator)) {
        const trailingWsMatch = /[ \t]+$/.exec(equalsSeparator)
        const ws = trailingWsMatch ? trailingWsMatch[0] : ""
        equalsSeparator = equalsSeparator.slice(0, equalsSeparator.length - ws.length)
        rawValue = ""
        inlineComment = `${ws}${rest}`
      } else {
        let commentIdx = -1
        for (let pos = 0; pos < rest.length; pos += 1) {
          if (rest[pos] === "#" && pos > 0 && /\s/.test(rest[pos - 1])) {
            commentIdx = pos
            break
          }
        }

        if (commentIdx !== -1) {
          // Preserve exact spacing before #
          let wsStart = commentIdx
          while (wsStart > 0 && /\s/.test(rest[wsStart - 1])) {
            wsStart -= 1
          }
          rawValue = rest.slice(0, wsStart)
          inlineComment = rest.slice(wsStart)
        } else {
          rawValue = rest.trimEnd()
          inlineComment = ""
        }
      }
      value = rawValue.trim()
      i += 1

      // Lint unquoted hazards
      if (/\s/.test(value)) {
        findings.push({
          severity: "warning",
          code: "unquotedSpace",
          line: lineNum,
          key,
        })
      }
      if (value.includes("#")) {
        findings.push({
          severity: "warning",
          code: "unquotedHash",
          line: lineNum,
          key,
        })
      }
    }

    const entryNode: Extract<EnvAstNode, { kind: "entry" }> = {
      kind: "entry",
      line: lineNum,
      endLine,
      leadingWhitespace,
      exportPrefix,
      key,
      equalsSeparator,
      quote,
      rawValue,
      value,
      inlineComment,
      isMultiline,
      unclosedQuote,
    }
    nodes.push(entryNode)
    entries.push(entryNode)

    // Duplicate key detection
    const prevLine = seenKeys.get(key)
    if (prevLine !== undefined) {
      findings.push({
        severity: "warning",
        code: "duplicateKey",
        line: lineNum,
        key,
        detail: String(prevLine),
      })
    } else {
      seenKeys.set(key, lineNum)
    }

    // Leaked secret scan
    const secretLabel = detectLeakedSecretLabel(value)
    if (secretLabel) {
      findings.push({
        severity: "error",
        code: "leakedSecret",
        line: lineNum,
        key,
        detail: secretLabel,
      })
    }
  }

  return { nodes, entries, findings }
}

function inferEnvTypePlaceholder(value: string): string {
  const trimmed = value.trim()
  if (trimmed === "") return "<string>"
  if (/^(?:true|false)$/i.test(trimmed)) return "<boolean>"
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) return "<number>"
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/\S+$/.test(trimmed)) return "<url>"
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return "<email>"
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      JSON.parse(trimmed)
      return "<json>"
    } catch {
      // Fall through
    }
  }
  return "<string>"
}

function formatEnvValueWithQuote(value: string, quote: EnvQuoteStyle): string {
  if (quote === "double") {
    const escaped = value
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\r/g, "\\r")
      .replace(/\n/g, "\\n")
    return `"${escaped}"`
  }
  if (quote === "single") {
    return `'${value}'`
  }
  if (quote === "backtick") {
    return `\`${value}\``
  }
  return value
}

function formatPreservedEnvRaw(node: Extract<EnvAstNode, { kind: "entry" }>): string {
  if (node.quote === "none") {
    return node.rawValue
  }
  const qChar = node.quote === "double" ? '"' : node.quote === "single" ? "'" : "`"
  return `${qChar}${node.rawValue}${node.unclosedQuote ? "" : qChar}`
}

export interface EnvRedactOptions {
  mode: EnvRedactMode
  placeholder?: string
  preserveComments?: boolean
}

export interface EnvRedactResult {
  ok: true
  output: string
  findings: EnvAuditFinding[]
  redactedKeys: string[]
  preservedKeys: string[]
  totalEntries: number
}

export interface EnvRedactFailure {
  ok: false
  code: "inputTooLarge"
  message: string
}

export function redactEnvDocument(
  text: string,
  options: EnvRedactOptions,
): EnvRedactResult | EnvRedactFailure {
  if (utf8ByteLength(text) > CONFIG_CONVERTER_LIMITS.maxInputBytes) {
    return { ok: false, code: "inputTooLarge", message: "Input exceeds 2 MB limit" }
  }

  const placeholder = options.placeholder?.trim() || "<REDACTED>"
  const preserveComments = options.preserveComments ?? true
  const parsed = parseEnvDocument(text)
  const outLines: string[] = []
  const redactedKeys: string[] = []
  const preservedKeys: string[] = []

  for (const node of parsed.nodes) {
    if (node.kind === "blank") {
      if (preserveComments) outLines.push(node.raw)
      continue
    }
    if (node.kind === "comment") {
      if (preserveComments) outLines.push(node.raw)
      continue
    }
    if (node.kind === "invalid") {
      outLines.push(node.raw)
      continue
    }

    const prefix = `${node.leadingWhitespace}${node.exportPrefix}${node.key}${node.equalsSeparator}`
    const suffix = preserveComments ? node.inlineComment : ""

    if (options.mode === "clear") {
      outLines.push(`${prefix}${suffix}`)
      redactedKeys.push(node.key)
      continue
    }

    if (options.mode === "typed") {
      const typed = inferEnvTypePlaceholder(node.value)
      const quoteToUse: EnvQuoteStyle = node.quote === "none" ? "none" : node.quote
      outLines.push(`${prefix}${formatEnvValueWithQuote(typed, quoteToUse)}${suffix}`)
      redactedKeys.push(node.key)
      continue
    }

    // Smart sensitive-only mode
    if (node.value.length === 0) {
      outLines.push(`${prefix}${formatPreservedEnvRaw(node)}${suffix}`)
      preservedKeys.push(node.key)
      continue
    }

    // Check surgical connection string redaction first
    const connRedaction = redactConnectionStringSecrets(node.value, placeholder)
    if (connRedaction.changed) {
      outLines.push(`${prefix}${formatEnvValueWithQuote(connRedaction.redacted, node.quote)}${suffix}`)
      redactedKeys.push(node.key)
      continue
    }

    if (isSensitiveEnvKey(node.key, node.value)) {
      // Collapse multiline secrets to single-line placeholder
      const quoteToUse: EnvQuoteStyle = node.isMultiline ? (node.quote === "none" ? "double" : node.quote) : node.quote
      outLines.push(`${prefix}${formatEnvValueWithQuote(placeholder, quoteToUse)}${suffix}`)
      redactedKeys.push(node.key)
    } else {
      outLines.push(`${prefix}${formatPreservedEnvRaw(node)}${suffix}`)
      preservedKeys.push(node.key)
    }
  }

  return {
    ok: true,
    output: outLines.join("\n"),
    findings: parsed.findings,
    redactedKeys,
    preservedKeys,
    totalEntries: parsed.entries.length,
  }
}

// ============================================================================
// Dual-Environment .env Diff
// ============================================================================

export type EnvDiffStatus = "missing" | "extra" | "empty" | "changed" | "unchanged"

export interface EnvDiffItem {
  key: string
  status: EnvDiffStatus
  baseValue: string | null
  targetValue: string | null
  baseMasked: string
  targetMasked: string
  isSensitive: boolean
  targetIsEmpty: boolean
}

export interface EnvDiffResult {
  ok: true
  items: EnvDiffItem[]
  counts: {
    missing: number
    extra: number
    empty: number
    changed: number
    unchanged: number
  }
  missingPatch: string
  baseFindings: EnvAuditFinding[]
  targetFindings: EnvAuditFinding[]
}

export interface EnvDiffFailure {
  ok: false
  code: "inputTooLarge"
  message: string
}

export function maskEnvDisplayValue(value: string | null): string {
  if (value === null) return "—"
  if (value.length === 0) return "(empty)"
  if (value.length <= 4) return "••••"
  return `${value.slice(0, 2)}••••••${value.slice(-2)}`
}

export function diffEnvDocuments(
  baseText: string,
  targetText: string,
): EnvDiffResult | EnvDiffFailure {
  if (
    utf8ByteLength(baseText) > CONFIG_CONVERTER_LIMITS.maxInputBytes ||
    utf8ByteLength(targetText) > CONFIG_CONVERTER_LIMITS.maxInputBytes
  ) {
    return { ok: false, code: "inputTooLarge", message: "Input exceeds 2 MB limit" }
  }

  const baseDoc = parseEnvDocument(baseText)
  const targetDoc = parseEnvDocument(targetText)

  // Last definition wins (standard dotenv semantics), preserving first-seen order
  const baseMap = new Map<string, string>()
  const targetMap = new Map<string, string>()
  const orderedKeys: string[] = []
  const seenOrder = new Set<string>()

  for (const entry of baseDoc.entries) {
    baseMap.set(entry.key, entry.value)
    if (!seenOrder.has(entry.key)) {
      seenOrder.add(entry.key)
      orderedKeys.push(entry.key)
    }
  }
  for (const entry of targetDoc.entries) {
    targetMap.set(entry.key, entry.value)
    if (!seenOrder.has(entry.key)) {
      seenOrder.add(entry.key)
      orderedKeys.push(entry.key)
    }
  }

  const items: EnvDiffItem[] = []
  const counts = { missing: 0, extra: 0, empty: 0, changed: 0, unchanged: 0 }
  const patchLines: string[] = []

  for (const key of orderedKeys) {
    const inBase = baseMap.has(key)
    const inTarget = targetMap.has(key)
    const baseValue = inBase ? (baseMap.get(key) ?? "") : null
    const targetValue = inTarget ? (targetMap.get(key) ?? "") : null
    const targetIsEmpty = inTarget && (targetValue ?? "").trim().length === 0
    const isSensitive =
      isSensitiveEnvKey(key, baseValue ?? "") || isSensitiveEnvKey(key, targetValue ?? "")

    let status: EnvDiffStatus
    if (inBase && !inTarget) {
      status = "missing"
      counts.missing += 1
      let patchVal = baseValue ?? ""
      if (patchVal.length > 0) {
        const conn = redactConnectionStringSecrets(patchVal, "<REDACTED>")
        if (conn.changed) patchVal = conn.redacted
        else if (isSensitiveEnvKey(key, patchVal)) patchVal = "<REDACTED>"
      }
      const needsQuote = /[\s#"'`\\\r\n]/.test(patchVal)
      patchLines.push(
        needsQuote ? `${key}=${formatEnvValueWithQuote(patchVal, "double")}` : `${key}=${patchVal}`,
      )
    } else if (!inBase && inTarget) {
      status = "extra"
      counts.extra += 1
      if (targetIsEmpty) counts.empty += 1
    } else if (targetIsEmpty) {
      status = "empty"
      counts.empty += 1
    } else if (baseValue !== targetValue) {
      status = "changed"
      counts.changed += 1
    } else {
      status = "unchanged"
      counts.unchanged += 1
    }

    items.push({
      key,
      status,
      baseValue,
      targetValue,
      baseMasked: maskEnvDisplayValue(baseValue),
      targetMasked: maskEnvDisplayValue(targetValue),
      isSensitive,
      targetIsEmpty,
    })
  }

  const missingPatch =
    patchLines.length > 0
      ? ["# Missing environment variables patch", ...patchLines].join("\n")
      : ""

  return {
    ok: true,
    items,
    counts,
    missingPatch,
    baseFindings: baseDoc.findings,
    targetFindings: targetDoc.findings,
  }
}

// ============================================================================
// Kubernetes ConfigMap & Secret Manifest Generator
// ============================================================================

const DNS_1123_SUBDOMAIN_REGEX =
  /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/
const DNS_1123_LABEL_REGEX = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/
const K8S_DATA_KEY_REGEX = /^[-._a-zA-Z0-9]+$/
const K8S_LABEL_KEY_REGEX = /^([a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*\/)?[A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?$/
const K8S_LABEL_VALUE_REGEX = /^([A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?)?$/

export function isValidDns1123Subdomain(name: string): boolean {
  return name.length > 0 && name.length <= 253 && DNS_1123_SUBDOMAIN_REGEX.test(name)
}

export function isValidDns1123Label(name: string): boolean {
  return name.length > 0 && name.length <= 63 && DNS_1123_LABEL_REGEX.test(name)
}

export function sanitizeDns1123Subdomain(raw: string, fallback = "app-config"): string {
  const lowered = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "-")
    .replace(/\.+/g, ".")
    .replace(/-+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/[^a-z0-9]+$/, "")
    .slice(0, 253)
    .replace(/[^a-z0-9]+$/, "")

  // Ensure each dot-separated label starts and ends with alphanumeric
  const cleanedLabels = lowered
    .split(".")
    .map((label) => label.replace(/^-+/, "").replace(/-+$/, ""))
    .filter(Boolean)
    .join(".")

  return isValidDns1123Subdomain(cleanedLabels) ? cleanedLabels : fallback
}

export function sanitizeDns1123Label(raw: string, fallback = "default"): string {
  const lowered = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "")
    .slice(0, 63)
    .replace(/-+$/, "")
  return isValidDns1123Label(lowered) ? lowered : fallback
}

export function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  const chunkSize = 0x8000
  let binary = ""
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

export function decodeUtf8Base64(base64: string): string {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
}

function toUpperSnakeKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase()
}

function normalizeK8sDataKey(
  rawKey: string,
  keyStyle: K8sKeyStyle,
  warnings: ConfigWarning[],
): string {
  const styled = keyStyle === "upper-snake" ? toUpperSnakeKey(rawKey) : rawKey
  if (K8S_DATA_KEY_REGEX.test(styled)) return styled
  const fixed = styled.replace(/[^-._a-zA-Z0-9]/g, "_") || "KEY"
  warnings.push({ code: "k8sKeyNormalized", path: rawKey, detail: fixed })
  return fixed
}

function flattenConfigToStringMap(
  value: ConfigValue,
  prefix = "",
  out: Array<[string, string]> = [],
): Array<[string, string]> {
  if (value === null) {
    if (prefix) out.push([prefix, ""])
    return out
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    out.push([prefix || "value", String(value)])
    return out
  }
  if (Array.isArray(value)) {
    const allPrimitive = value.every((v) => v === null || typeof v !== "object")
    if (allPrimitive && prefix) {
      out.push([prefix, value.map((v) => (v === null ? "" : String(v))).join(",")])
      return out
    }
    for (let i = 0; i < value.length; i += 1) {
      flattenConfigToStringMap(value[i], prefix ? `${prefix}_${i}` : `item_${i}`, out)
    }
    return out
  }
  for (const key of Object.keys(value)) {
    const next = prefix ? `${prefix}.${key}` : key
    flattenConfigToStringMap(value[key], next, out)
  }
  return out
}

export function detectK8sInputFormat(text: string): Exclude<K8sInputFormat, "auto"> {
  const trimmed = stripBom(text).trim()
  if (!trimmed) return "env"
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      JSON.parse(trimmed)
      return "json"
    } catch {
      // fall through
    }
  }
  const tab = detectIncomingTargetTab(trimmed)
  if (tab === "env") return "env"
  const detected = detectConfigFormat(trimmed)
  if (detected === "json" || detected === "yaml" || detected === "properties") {
    return detected
  }
  return "env"
}

export interface K8sManifestOptions {
  inputFormat?: K8sInputFormat
  mode: K8sOutputMode
  secretEncoding: K8sSecretEncoding
  keyStyle?: K8sKeyStyle
  name: string
  namespace?: string
  labelsText?: string
}

export interface K8sManifestSuccess {
  ok: true
  yaml: string
  detectedFormat: Exclude<K8sInputFormat, "auto">
  effectiveName: string
  effectiveNamespace: string | null
  configMapKeys: string[]
  secretKeys: string[]
  warnings: ConfigWarning[]
}

export interface K8sManifestFailure {
  ok: false
  code: ConfigErrorCode
  message: string
  location: TextLocation | null
}

export type K8sManifestResult = K8sManifestSuccess | K8sManifestFailure

function parseLabelsText(
  labelsText: string | undefined,
  warnings: ConfigWarning[],
): Record<string, string> | undefined {
  if (!labelsText || labelsText.trim().length === 0) return undefined
  const out = createSafeRecord<string>()
  let count = 0
  const lines = labelsText.replace(/\r\n/g, "\n").split(/[\n,]/)
  for (const raw of lines) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const sep = trimmed.indexOf("=") !== -1 ? trimmed.indexOf("=") : trimmed.indexOf(":")
    if (sep === -1) {
      warnings.push({ code: "k8sInvalidLabelSkipped", detail: trimmed })
      continue
    }
    const k = trimmed.slice(0, sep).trim()
    const v = trimmed.slice(sep + 1).trim()
    if (
      !k ||
      UNSAFE_KEYS.has(k) ||
      !K8S_LABEL_KEY_REGEX.test(k) ||
      !K8S_LABEL_VALUE_REGEX.test(v) ||
      v.length > 63
    ) {
      warnings.push({ code: "k8sInvalidLabelSkipped", detail: trimmed })
      continue
    }
    setSafeProp(out, k, v)
    count += 1
  }
  return count > 0 ? out : undefined
}

function dumpK8sYamlObject(doc: Record<string, unknown>): string {
  // Using JSON_SCHEMA ensures strings like "true", "8080", "null" remain quoted strings,
  // and we additionally force-quote YAML 1.1 ambiguous booleans (yes/no/on/off) via quotingType.
  const raw = yaml
    .dump(doc, {
      schema: yaml.JSON_SCHEMA,
      indent: 2,
      lineWidth: -1,
      noRefs: true,
      quotingType: '"',
      forceQuotes: false,
    })
    .trimEnd()
  return raw
}

export function generateK8sManifest(
  input: string,
  options: K8sManifestOptions,
): K8sManifestResult {
  if (utf8ByteLength(input) > CONFIG_CONVERTER_LIMITS.maxInputBytes) {
    return { ok: false, code: "inputTooLarge", message: "Input exceeds 2 MB limit", location: null }
  }
  if (stripBom(input).trim().length === 0) {
    return { ok: false, code: "emptyInput", message: "Input is empty", location: null }
  }

  const detectedFormat: Exclude<K8sInputFormat, "auto"> =
    !options.inputFormat || options.inputFormat === "auto"
      ? detectK8sInputFormat(input)
      : options.inputFormat

  const warnings: ConfigWarning[] = []
  let pairs: Array<[string, string]> = []

  if (detectedFormat === "env") {
    const parsed = parseEnvDocument(input)
    if (parsed.entries.length === 0) {
      return { ok: false, code: "invalidEnv", message: "No valid KEY=VALUE entries found", location: null }
    }
    const dedup = new Map<string, string>()
    for (const entry of parsed.entries) {
      dedup.set(entry.key, entry.value)
    }
    pairs = Array.from(dedup.entries())
  } else if (detectedFormat === "properties") {
    const parsed = parseConfigSource(input, "properties", {
      propertiesExpandDots: false,
      inferTypes: false,
    })
    if (!parsed.ok) {
      return { ok: false, code: parsed.code, message: parsed.message, location: parsed.location }
    }
    warnings.push(...parsed.warnings)
    pairs = flattenConfigToStringMap(parsed.value)
  } else {
    const parsed = parseConfigSource(input, detectedFormat)
    if (!parsed.ok) {
      return { ok: false, code: parsed.code, message: parsed.message, location: parsed.location }
    }
    warnings.push(...parsed.warnings)
    pairs = flattenConfigToStringMap(parsed.value)
  }

  if (pairs.length === 0) {
    return { ok: false, code: "emptyInput", message: "No key-value entries extracted", location: null }
  }

  const keyStyle: K8sKeyStyle = options.keyStyle ?? "preserve"
  const rawName = options.name.trim()
  const effectiveName = isValidDns1123Subdomain(rawName)
    ? rawName
    : sanitizeDns1123Subdomain(rawName || "app-config")
  if (rawName && effectiveName !== rawName) {
    warnings.push({ code: "k8sNameSanitized", detail: effectiveName })
  }

  const rawNs = options.namespace?.trim() ?? ""
  let effectiveNamespace: string | null = null
  if (rawNs.length > 0) {
    effectiveNamespace = isValidDns1123Label(rawNs) ? rawNs : sanitizeDns1123Label(rawNs)
    if (effectiveNamespace !== rawNs) {
      warnings.push({ code: "k8sNamespaceSanitized", detail: effectiveNamespace })
    }
  }

  const labels = parseLabelsText(options.labelsText, warnings)

  const configMapData = createSafeRecord<string>()
  const secretRawData = createSafeRecord<string>()
  const configMapKeys: string[] = []
  const secretKeys: string[] = []

  for (const [rawKey, rawVal] of pairs) {
    const safeKey = normalizeK8sDataKey(rawKey, keyStyle, warnings)
    if (UNSAFE_KEYS.has(safeKey)) {
      warnings.push({ code: "unsafeKeySkipped", path: rawKey, detail: safeKey })
      continue
    }
    const strVal = String(rawVal)

    if (options.mode === "configmap") {
      if (!(safeKey in configMapData)) configMapKeys.push(safeKey)
      setSafeProp(configMapData, safeKey, strVal)
    } else if (options.mode === "secret") {
      if (!(safeKey in secretRawData)) secretKeys.push(safeKey)
      setSafeProp(secretRawData, safeKey, strVal)
    } else {
      if (isSensitiveEnvKey(rawKey, strVal)) {
        if (!(safeKey in secretRawData)) secretKeys.push(safeKey)
        setSafeProp(secretRawData, safeKey, strVal)
      } else {
        if (!(safeKey in configMapData)) configMapKeys.push(safeKey)
        setSafeProp(configMapData, safeKey, strVal)
      }
    }
  }

  const buildMetadata = (docName: string) => {
    const meta: Record<string, unknown> = { name: docName }
    if (effectiveNamespace) meta.namespace = effectiveNamespace
    if (labels) meta.labels = labels
    return meta
  }

  const buildConfigMapDoc = (docName: string): Record<string, unknown> => ({
    apiVersion: "v1",
    kind: "ConfigMap",
    metadata: buildMetadata(docName),
    data: configMapData,
  })

  const buildSecretDoc = (docName: string): Record<string, unknown> => {
    if (options.secretEncoding === "stringData") {
      return {
        apiVersion: "v1",
        kind: "Secret",
        metadata: buildMetadata(docName),
        type: "Opaque",
        stringData: secretRawData,
      }
    }
    const encoded = createSafeRecord<string>()
    for (const key of Object.keys(secretRawData)) {
      setSafeProp(encoded, key, encodeUtf8Base64(secretRawData[key]))
    }
    return {
      apiVersion: "v1",
      kind: "Secret",
      metadata: buildMetadata(docName),
      type: "Opaque",
      data: encoded,
    }
  }

  const docs: string[] = []
  if (options.mode === "configmap") {
    docs.push(dumpK8sYamlObject(buildConfigMapDoc(effectiveName)))
  } else if (options.mode === "secret") {
    docs.push(dumpK8sYamlObject(buildSecretDoc(effectiveName)))
  } else {
    const cmName = sanitizeDns1123Subdomain(`${effectiveName}-config`, "app-config")
    const secName = sanitizeDns1123Subdomain(`${effectiveName}-secret`, "app-secret")
    if (configMapKeys.length > 0) {
      docs.push(dumpK8sYamlObject(buildConfigMapDoc(cmName)))
    }
    if (secretKeys.length > 0) {
      docs.push(dumpK8sYamlObject(buildSecretDoc(secName)))
    }
    if (configMapKeys.length > 0 && secretKeys.length === 0) {
      warnings.push({ code: "k8sSplitOnlyConfigMap" })
    } else if (secretKeys.length > 0 && configMapKeys.length === 0) {
      warnings.push({ code: "k8sSplitOnlySecret" })
    }
  }

  return {
    ok: true,
    yaml: docs.join("\n---\n"),
    detectedFormat,
    effectiveName,
    effectiveNamespace,
    configMapKeys,
    secretKeys,
    warnings,
  }
}
