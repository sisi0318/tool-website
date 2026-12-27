/**
 * Pure TypeScript cURL Lexer (POSIX Bash + Windows CMD), Argument Parser,
 * and 12-Language Idiomatic HTTP Client Code Generator.
 *
 * Zero external runtime dependencies, 100% browser-safe.
 */

export const CURL_CONVERTER_LIMITS = {
  maxInputBytes: 1024 * 1024, // 1 MB
  maxTokens: 2048,
  maxHeaders: 256,
  maxQueryParams: 512,
  maxFormFields: 256,
  maxDataParts: 256,
} as const

export type ShellMode = "auto" | "bash" | "cmd"
export type DetectedShell = "bash" | "cmd"

export type TargetLanguage =
  | "javascript-fetch"
  | "typescript-fetch"
  | "javascript-axios"
  | "python-requests"
  | "python-httpx"
  | "go-http"
  | "rust-reqwest"
  | "java-httpclient"
  | "csharp-httpclient"
  | "php-curl"
  | "ruby-net-http"
  | "http-raw"

export type HttpRawStyle = "raw" | "httpie"

export type BodyKind = "none" | "json" | "urlencoded" | "multipart" | "raw"

export type PresetId =
  | "bearer-json"
  | "multipart-upload"
  | "get-query-cookie"
  | "windows-cmd"

export interface CurlHeader {
  name: string
  value: string
  /** True when explicitly set via `-H "Name;"` (curl empty-value header syntax) */
  emptyValue?: boolean
}

export interface CurlQueryParam {
  key: string
  value: string
}

export interface CurlCookie {
  name: string
  value: string
}

export interface CurlBasicAuth {
  username: string
  password: string
}

export interface CurlMultipartField {
  name: string
  value: string
  isFile: boolean
  filePath?: string
  contentType?: string
  filename?: string
}

export interface CurlWarning {
  code:
    | "unknownOption"
    | "unsupportedOption"
    | "multipleUrls"
    | "inferredHttpScheme"
    | "dataFileNotSupported"
    | "cookieFileNotSupported"
    | "conflictingBodyFlags"
    | "invalidHeaderIgnored"
    | "invalidTimeoutIgnored"
    | "removedDefaultHeader"
  option?: string
  detail?: string
}

export interface ParsedCurlRequest {
  shell: DetectedShell
  method: string
  methodExplicit: boolean
  url: string
  baseUrl: string
  hash: string
  queryParams: CurlQueryParam[]
  headers: CurlHeader[]
  removedHeaders: string[]
  cookies: CurlCookie[]
  auth: CurlBasicAuth | null
  bodyKind: BodyKind
  rawBody: string
  parsedJson?: unknown
  hasParsedJson: boolean
  urlEncodedParams: CurlQueryParam[]
  multipartFields: CurlMultipartField[]
  bodyFile?: string
  followRedirects: boolean
  insecure: boolean
  compressed: boolean
  maxTimeSeconds: number | null
  connectTimeoutSeconds: number | null
  proxy: string | null
  warnings: CurlWarning[]
}

export type CurlErrorCode =
  | "emptyInput"
  | "inputTooLarge"
  | "unclosedQuote"
  | "tooManyTokens"
  | "invalidCurlCommand"
  | "missingOptionValue"
  | "missingUrl"
  | "invalidUrl"
  | "unsupportedProtocol"
  | "invalidMethod"
  | "invalidFormField"
  | "limitExceeded"

export interface CurlErrorLocation {
  line: number
  column: number
  offset: number
}

export interface CurlParseError {
  code: CurlErrorCode
  message: string
  option?: string
  location?: CurlErrorLocation
}

export interface CurlGeneratorOptions {
  language: TargetLanguage
  shellMode: ShellMode
  useNativeJson: boolean
  maskSecrets: boolean
  includeImportsAndComments: boolean
  httpRawStyle: HttpRawStyle
}

export const DEFAULT_GENERATOR_OPTIONS: CurlGeneratorOptions = {
  language: "javascript-fetch",
  shellMode: "auto",
  useNativeJson: true,
  maskSecrets: false,
  includeImportsAndComments: true,
  httpRawStyle: "raw",
}

export interface GeneratedCodeSummary {
  language: TargetLanguage
  extension: string
  filename: string
  lineCount: number
  maskedEnvVars: string[]
}

export type ConvertCurlResult =
  | {
      ok: true
      request: ParsedCurlRequest
      code: string
      summary: GeneratedCodeSummary
    }
  | {
      ok: false
      error: CurlParseError
    }

export interface CurlPreset {
  id: PresetId
  command: string
}

export const CURL_PRESETS: Record<PresetId, CurlPreset> = {
  "bearer-json": {
    id: "bearer-json",
    command: `curl -L --compressed 'https://api.example.com/v2/orders?include=items&expand=customer' \\
  -H 'Accept: application/json' \\
  -H 'Content-Type: application/json' \\
  -H 'Authorization: Bearer sk_live_9f8a7b6c5d4e3f2a1b' \\
  -H 'X-Request-Id: req-2026-001' \\
  --data-raw '{"customer_id":"cus_8842","currency":"USD","express":true,"items":[{"sku":"KB-75","qty":1,"price":149.5}]}'`,
  },
  "multipart-upload": {
    id: "multipart-upload",
    command: `curl -X POST 'https://uploads.example.com/v1/assets' \\
  -H 'X-API-Key: key_prod_a1b2c3d4e5f6' \\
  -F 'file=@./assets/avatar.png;type=image/png;filename=profile-avatar.png' \\
  -F 'title=Team Avatar' \\
  -F 'metadata={"folder":"profiles","public":true};type=application/json'`,
  },
  "get-query-cookie": {
    id: "get-query-cookie",
    command: `curl -G 'https://search.example.com/v1/logs' \\
  -u 'ops_reader:s3cr3t!Pass:2026' \\
  -b 'session_id=sess_9912ab; theme=dark' \\
  -A 'ObservabilityCLI/2.4' \\
  -m 15 \\
  --data-urlencode 'q=level:error AND service:"checkout api"' \\
  --data-urlencode 'limit=50'`,
  },
  "windows-cmd": {
    id: "windows-cmd",
    command: String.raw`curl ^"https://api.example.com/v1/webhooks?env=staging^&retry=true^" ^
  -H ^"accept: application/json^" ^
  -H ^"content-type: application/json^" ^
  -H ^"x-webhook-secret: whsec_live_778899^" ^
  --data-raw ^"^{^\^"event^\^":^\^"invoice.paid^\^",^\^"amount^\^":4200,^\^"paid^\^":true^}^"`,
  },
}

// ---------------------------------------------------------------------------
// Utility helpers
// ---------------------------------------------------------------------------

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

function offsetToLocation(text: string, offset: number): CurlErrorLocation {
  const clamped = Math.max(0, Math.min(offset, text.length))
  let line = 1
  let column = 1
  for (let i = 0; i < clamped; i += 1) {
    if (text[i] === "\n") {
      line += 1
      column = 1
    } else {
      column += 1
    }
  }
  return { line, column, offset: clamped }
}

function strictEncodeURIComponent(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => "%" + ch.charCodeAt(0).toString(16).toUpperCase(),
  )
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, " "))
  } catch {
    return value
  }
}

// ---------------------------------------------------------------------------
// Shell detection & Dual Lexer (POSIX Bash + Windows CMD)
// ---------------------------------------------------------------------------

export function detectShellSyntax(input: string): DetectedShell {
  if (/\^"/.test(input)) return "cmd"
  if (/\^\r?\n/.test(input)) return "cmd"
  if (/^\s*curl\.exe\b/i.test(input)) return "cmd"
  if (/\^[&|<>%{}]/.test(input) && !/\\(?:\r?\n|'|"|\$)/.test(input)) return "cmd"
  return "bash"
}

interface LexResult {
  ok: true
  tokens: string[]
}

interface LexErrorResult {
  ok: false
  error: CurlParseError
}

function decodeAnsiCString(
  input: string,
  startQuoteIndex: number,
): { ok: true; value: string; nextIndex: number } | LexErrorResult {
  let out = ""
  let i = startQuoteIndex + 1 // right after opening '
  while (i < input.length) {
    const ch = input[i]
    if (ch === "'") {
      return { ok: true, value: out, nextIndex: i }
    }
    if (ch === "\\" && i + 1 < input.length) {
      const next = input[i + 1]
      switch (next) {
        case "a":
          out += "\x07"
          i += 2
          continue
        case "b":
          out += "\b"
          i += 2
          continue
        case "e":
        case "E":
          out += "\x1b"
          i += 2
          continue
        case "f":
          out += "\f"
          i += 2
          continue
        case "n":
          out += "\n"
          i += 2
          continue
        case "r":
          out += "\r"
          i += 2
          continue
        case "t":
          out += "\t"
          i += 2
          continue
        case "v":
          out += "\v"
          i += 2
          continue
        case "\\":
          out += "\\"
          i += 2
          continue
        case "'":
          out += "'"
          i += 2
          continue
        case '"':
          out += '"'
          i += 2
          continue
        case "?":
          out += "?"
          i += 2
          continue
        case "x": {
          const hex = input.slice(i + 2, i + 4).match(/^[0-9a-fA-F]{1,2}/)?.[0]
          if (hex) {
            out += String.fromCharCode(Number.parseInt(hex, 16))
            i += 2 + hex.length
            continue
          }
          out += "\\x"
          i += 2
          continue
        }
        case "u": {
          const hex = input.slice(i + 2, i + 6).match(/^[0-9a-fA-F]{1,4}/)?.[0]
          if (hex) {
            out += String.fromCodePoint(Number.parseInt(hex, 16))
            i += 2 + hex.length
            continue
          }
          out += "\\u"
          i += 2
          continue
        }
        case "U": {
          const hex = input.slice(i + 2, i + 10).match(/^[0-9a-fA-F]{1,8}/)?.[0]
          if (hex) {
            const cp = Number.parseInt(hex, 16)
            if (cp >= 0 && cp <= 0x10ffff) {
              out += String.fromCodePoint(cp)
              i += 2 + hex.length
              continue
            }
          }
          out += "\\U"
          i += 2
          continue
        }
        case "c": {
          if (i + 2 < input.length) {
            const ctrl = input.charCodeAt(i + 2)
            out += String.fromCharCode(ctrl & 0x1f)
            i += 3
            continue
          }
          out += "\\c"
          i += 2
          continue
        }
        default: {
          if (next >= "0" && next <= "7") {
            const oct = input.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] ?? next
            out += String.fromCharCode(Number.parseInt(oct, 8) & 0xff)
            i += 1 + oct.length
            continue
          }
          out += "\\" + next
          i += 2
          continue
        }
      }
    }
    out += ch
    i += 1
  }
  return {
    ok: false,
    error: {
      code: "unclosedQuote",
      message: "Unclosed ANSI-C single quote ($'...')",
      location: offsetToLocation(input, startQuoteIndex - 1),
    },
  }
}

export function tokenizeBash(input: string): LexResult | LexErrorResult {
  const tokens: string[] = []
  let current = ""
  let started = false
  let i = 0

  const pushToken = (): boolean => {
    if (!started) return true
    if (tokens.length >= CURL_CONVERTER_LIMITS.maxTokens) return false
    tokens.push(current)
    current = ""
    started = false
    return true
  }

  while (i < input.length) {
    const ch = input[i]
    const next = input[i + 1]

    // Comments when at token boundary
    if (ch === "#" && !started) {
      while (i < input.length && input[i] !== "\n") i += 1
      continue
    }

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      if (!pushToken()) {
        return {
          ok: false,
          error: {
            code: "tooManyTokens",
            message: `Too many tokens (limit ${CURL_CONVERTER_LIMITS.maxTokens})`,
            location: offsetToLocation(input, i),
          },
        }
      }
      i += 1
      continue
    }

    // Backslash line continuation or single-char escape
    if (ch === "\\") {
      if (next === "\r" && input[i + 2] === "\n") {
        i += 3
        continue
      }
      if (next === "\n" || next === "\r") {
        i += 2
        continue
      }
      if (next !== undefined) {
        current += next
        started = true
        i += 2
        continue
      }
      // Trailing lone backslash
      current += "\\"
      started = true
      i += 1
      continue
    }

    // ANSI-C quoting $'...' or localized $"..."
    if (ch === "$" && next === "'") {
      const decoded = decodeAnsiCString(input, i + 1)
      if (!decoded.ok) return decoded
      current += decoded.value
      started = true
      i = decoded.nextIndex + 1
      continue
    }
    if (ch === "$" && next === '"') {
      i += 1 // fall through to double-quote handling below
    }

    // Single quotes '...'
    if (input[i] === "'") {
      const openIdx = i
      i += 1
      let closed = false
      while (i < input.length) {
        if (input[i] === "'") {
          closed = true
          i += 1
          break
        }
        current += input[i]
        i += 1
      }
      if (!closed) {
        return {
          ok: false,
          error: {
            code: "unclosedQuote",
            message: "Unclosed single quote (')",
            location: offsetToLocation(input, openIdx),
          },
        }
      }
      started = true
      continue
    }

    // Double quotes "..."
    if (input[i] === '"') {
      const openIdx = i
      i += 1
      let closed = false
      while (i < input.length) {
        const c = input[i]
        const n = input[i + 1]
        if (c === '"') {
          closed = true
          i += 1
          break
        }
        if (c === "\\") {
          if (n === "\r" && input[i + 2] === "\n") {
            i += 3
            continue
          }
          if (n === "\n" || n === "\r") {
            i += 2
            continue
          }
          if (n === '"' || n === "\\" || n === "$" || n === "`") {
            current += n
            i += 2
            continue
          }
        }
        current += c
        i += 1
      }
      if (!closed) {
        return {
          ok: false,
          error: {
            code: "unclosedQuote",
            message: 'Unclosed double quote (")',
            location: offsetToLocation(input, openIdx),
          },
        }
      }
      started = true
      continue
    }

    current += input[i]
    started = true
    i += 1
  }

  if (!pushToken()) {
    return {
      ok: false,
      error: {
        code: "tooManyTokens",
        message: `Too many tokens (limit ${CURL_CONVERTER_LIMITS.maxTokens})`,
        location: offsetToLocation(input, input.length),
      },
    }
  }

  return { ok: true, tokens }
}

/**
 * Windows CMD two-phase lexer:
 * Phase 1: cmd.exe caret (`^`) unescaping & line continuation (handles Chrome DevTools `^"..."^"` and standard CMD `^` line continuations).
 * Phase 2: Windows CRT `CommandLineToArgvW` quote & backslash tokenization.
 */
export function tokenizeCmd(input: string): LexResult | LexErrorResult {
  // Phase 1: preprocess cmd.exe caret escapes & line continuations
  let expanded = ""
  let inRawQuotes = false
  let i = 0
  while (i < input.length) {
    const ch = input[i]
    const next = input[i + 1]

    if (!inRawQuotes && ch === "^") {
      // Caret followed by newline (optionally with trailing spaces before newline in pasted snippets)
      if (next === "\r" && input[i + 2] === "\n") {
        // Chrome DevTools encodes embedded newline as ^\r\n\r\n
        if (input[i + 3] === "\r" && input[i + 4] === "\n") {
          expanded += "\n"
          i += 5
          continue
        }
        i += 3
        continue
      }
      if (next === "\n") {
        if (input[i + 2] === "\n") {
          expanded += "\n"
          i += 3
          continue
        }
        i += 2
        continue
      }
      if (next === "\r") {
        i += 2
        continue
      }
      if (next !== undefined) {
        expanded += next
        i += 2
        continue
      }
      i += 1
      continue
    }

    if (ch === '"') {
      // If inside standard quotes and preceded by an odd number of backslashes (manual CMD style \"), keep quote state
      let bsCount = 0
      let j = i - 1
      while (j >= 0 && input[j] === "\\") {
        bsCount += 1
        j -= 1
      }
      if (!(inRawQuotes && bsCount % 2 === 1)) {
        inRawQuotes = !inRawQuotes
      }
      expanded += ch
      i += 1
      continue
    }

    expanded += ch
    i += 1
  }

  // Phase 2: Windows CRT CommandLineToArgvW tokenization
  const tokens: string[] = []
  let current = ""
  let started = false
  let inQuotes = false
  let openQuoteOffset = 0
  let p = 0

  const pushToken = (): boolean => {
    if (!started) return true
    if (tokens.length >= CURL_CONVERTER_LIMITS.maxTokens) return false
    tokens.push(current)
    current = ""
    started = false
    return true
  }

  while (p < expanded.length) {
    const ch = expanded[p]

    if (!inQuotes && (ch === " " || ch === "\t" || ch === "\r" || ch === "\n")) {
      if (!pushToken()) {
        return {
          ok: false,
          error: {
            code: "tooManyTokens",
            message: `Too many tokens (limit ${CURL_CONVERTER_LIMITS.maxTokens})`,
          },
        }
      }
      p += 1
      continue
    }

    if (ch === "\\") {
      let bs = 0
      while (p < expanded.length && expanded[p] === "\\") {
        bs += 1
        p += 1
      }
      if (p < expanded.length && expanded[p] === '"') {
        current += "\\".repeat(Math.floor(bs / 2))
        started = true
        if (bs % 2 === 1) {
          // Escaped literal double quote
          current += '"'
          p += 1
        } else {
          // Quote delimiter (handled on next iteration)
        }
      } else {
        current += "\\".repeat(bs)
        started = true
      }
      continue
    }

    if (ch === '"') {
      if (!inQuotes) {
        inQuotes = true
        openQuoteOffset = p
        started = true
        p += 1
      } else if (expanded[p + 1] === '"') {
        // Escaped quote "" inside quotes in some Windows parsers -> wait: "" could also be empty adjacent quote.
        // In CRT CommandLineToArgvW, "" inside quotes produces a literal quote ONLY when consecutive inside quotes;
        // however curl "" (empty arg) has already opened at first " and closes at second ".
        // Here inQuotes is true, so if p is closing an empty string and p+1 is whitespace, expanded[p+1] !== '"'.
        // If expanded[p+1] === '"', treat as closing quote + reopening quote (Wait: CRT treats "" inside quotes as literal " since 2008).
        inQuotes = false
        p += 1
      } else {
        inQuotes = false
        p += 1
      }
      continue
    }

    current += ch
    started = true
    p += 1
  }

  if (inQuotes) {
    return {
      ok: false,
      error: {
        code: "unclosedQuote",
        message: 'Unclosed double quote (") in CMD command',
        location: offsetToLocation(expanded, openQuoteOffset),
      },
    }
  }

  if (!pushToken()) {
    return {
      ok: false,
      error: {
        code: "tooManyTokens",
        message: `Too many tokens (limit ${CURL_CONVERTER_LIMITS.maxTokens})`,
      },
    }
  }

  return { ok: true, tokens }
}

// ---------------------------------------------------------------------------
// cURL Argument Parser
// ---------------------------------------------------------------------------

// Known curl flags that require a value argument (for short clusters & unsupported option skipping)
const SHORT_FLAGS_WITH_VALUE = new Set([
  "X",
  "H",
  "d",
  "F",
  "b",
  "u",
  "A",
  "e",
  "m",
  "x",
  "o",
  "T",
  "w",
  "K",
  "E",
  "c",
  "r",
  "D",
  "U",
  "Y",
  "y",
  "z",
  "C",
  "t",
  "Q",
])

const LONG_FLAGS_SILENT_IGNORE = new Set([
  "--silent",
  "--show-error",
  "--verbose",
  "--include",
  "--globoff",
  "--no-buffer",
  "--fail",
  "--fail-with-body",
  "--http1.0",
  "--http1.1",
  "--http2",
  "--http2-prior-knowledge",
  "--http3",
  "--tlsv1",
  "--tlsv1.0",
  "--tlsv1.1",
  "--tlsv1.2",
  "--tlsv1.3",
  "--ipv4",
  "--ipv6",
  "--raw",
  "--no-keepalive",
  "--tcp-nodelay",
  "--progress-bar",
  "--location-trusted",
])

const SHORT_FLAGS_SILENT_IGNORE = new Set(["s", "S", "v", "i", "g", "N", "f", "0", "4", "6", "#"])

const UNSUPPORTED_LONG_FLAGS_WITH_VALUE = new Set([
  "--output",
  "--dump-header",
  "--cookie-jar",
  "--upload-file",
  "--write-out",
  "--config",
  "--cert",
  "--key",
  "--cacert",
  "--capath",
  "--pass",
  "--proxy-user",
  "--resolve",
  "--connect-to",
  "--interface",
  "--unix-socket",
  "--retry",
  "--retry-delay",
  "--retry-max-time",
  "--max-redirs",
  "--limit-rate",
  "--range",
  "--ciphers",
  "--oauth2-bearer",
  "--aws-sigv4",
  "--doh-url",
  "--noproxy",
  "--proxy-header",
])

const UNSUPPORTED_SHORT_FLAGS_WITH_VALUE = new Set([
  "o",
  "D",
  "c",
  "T",
  "w",
  "K",
  "E",
  "U",
  "r",
  "C",
  "z",
  "Y",
  "y",
  "t",
  "Q",
])

function isCurlBinaryToken(token: string): boolean {
  const lower = token.toLowerCase()
  if (lower === "curl" || lower === "curl.exe") return true
  return /(?:^|[/\\])curl(?:\.exe)?$/i.test(token)
}

function parseCookiesString(raw: string): CurlCookie[] {
  const cookies: CurlCookie[] = []
  for (const part of raw.split(";")) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const eq = trimmed.indexOf("=")
    if (eq <= 0) continue
    cookies.push({
      name: trimmed.slice(0, eq).trim(),
      value: trimmed.slice(eq + 1).trim(),
    })
  }
  return cookies
}

function unquoteCurlDirective(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\(["\\])/g, "$1")
  }
  return trimmed
}

function parseMultipartField(raw: string, isFormString: boolean): CurlMultipartField | null {
  const eq = raw.indexOf("=")
  if (eq <= 0) return null
  const name = raw.slice(0, eq)
  const rest = raw.slice(eq + 1)

  if (isFormString) {
    return { name, value: rest, isFile: false }
  }

  // Split directives on unquoted semicolons without stripping internal quotes (e.g. JSON values)
  const parts: string[] = []
  let buf = ""
  let inQuotes = false
  for (let i = 0; i < rest.length; i += 1) {
    const ch = rest[i]
    if (ch === "\\" && inQuotes && i + 1 < rest.length) {
      buf += ch + rest[i + 1]
      i += 1
      continue
    }
    if (ch === '"') {
      inQuotes = !inQuotes
      buf += ch
      continue
    }
    if (ch === ";" && !inQuotes) {
      parts.push(buf)
      buf = ""
      continue
    }
    buf += ch
  }
  parts.push(buf)

  const rawMain = parts[0] ?? ""
  const mainValue = unquoteCurlDirective(rawMain)
  let contentType: string | undefined
  let filename: string | undefined
  for (let idx = 1; idx < parts.length; idx += 1) {
    const directive = parts[idx].trim()
    const dEq = directive.indexOf("=")
    if (dEq <= 0) continue
    const dKey = directive.slice(0, dEq).trim().toLowerCase()
    const dVal = unquoteCurlDirective(directive.slice(dEq + 1))
    if (dKey === "type") contentType = dVal
    else if (dKey === "filename") filename = dVal
  }

  if (mainValue.startsWith("@") || mainValue.startsWith("<")) {
    const filePath = unquoteCurlDirective(mainValue.slice(1))
    const fallbackName = filePath.split(/[/\\]/).pop() || "file"
    return {
      name,
      value: filePath,
      isFile: true,
      filePath,
      contentType,
      filename: filename ?? fallbackName,
    }
  }

  return {
    name,
    value: mainValue,
    isFile: false,
    contentType,
  }
}

function parseDataUrlEncode(raw: string, warnings: CurlWarning[]): string {
  const eq = raw.indexOf("=")
  const at = raw.indexOf("@")
  if (at >= 0 && (eq < 0 || at < eq)) {
    warnings.push({
      code: "dataFileNotSupported",
      option: "--data-urlencode",
      detail: raw,
    })
    return raw
  }
  if (eq < 0) return strictEncodeURIComponent(raw)
  if (eq === 0) return strictEncodeURIComponent(raw.slice(1))
  const key = raw.slice(0, eq)
  const val = raw.slice(eq + 1)
  return `${key}=${strictEncodeURIComponent(val)}`
}

function isValidHttpToken(token: string): boolean {
  return /^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/.test(token)
}

export function parseCurl(
  input: string,
  shellMode: ShellMode = "auto",
): { ok: true; request: ParsedCurlRequest } | { ok: false; error: CurlParseError } {
  if (utf8ByteLength(input) > CURL_CONVERTER_LIMITS.maxInputBytes) {
    return {
      ok: false,
      error: {
        code: "inputTooLarge",
        message: "Input exceeds 1 MB safety limit",
      },
    }
  }

  const trimmed = input.trim()
  if (!trimmed) {
    return {
      ok: false,
      error: {
        code: "emptyInput",
        message: "Empty input",
      },
    }
  }

  const shell: DetectedShell = shellMode === "auto" ? detectShellSyntax(trimmed) : shellMode
  const lexed = shell === "cmd" ? tokenizeCmd(trimmed) : tokenizeBash(trimmed)
  if (!lexed.ok) return lexed

  let tokens = lexed.tokens
  // Support pasted shell prompt prefix like `$ curl ...`
  if (tokens.length >= 2 && tokens[0] === "$" && isCurlBinaryToken(tokens[1])) {
    tokens = tokens.slice(1)
  }

  if (tokens.length === 0 || !isCurlBinaryToken(tokens[0])) {
    return {
      ok: false,
      error: {
        code: "invalidCurlCommand",
        message: 'Command must start with "curl"',
      },
    }
  }

  let method = "GET"
  let methodExplicit = false
  let isHead = false
  let useGet = false
  let rawUrl = ""
  const headers: CurlHeader[] = []
  const removedHeaders: string[] = []
  const cookies: CurlCookie[] = []
  let auth: CurlBasicAuth | null = null
  const dataParts: string[] = []
  let hasJsonFlag = false
  let bodyFile: string | undefined
  const multipartFields: CurlMultipartField[] = []
  let followRedirects = false
  let insecure = false
  let compressed = false
  let maxTimeSeconds: number | null = null
  let connectTimeoutSeconds: number | null = null
  let proxy: string | null = null
  const warnings: CurlWarning[] = []

  const setOrAppendHeader = (
    name: string,
    value: string,
    opts?: { replace?: boolean; emptyValue?: boolean },
  ): CurlParseError | null => {
    const cleanName = name.trim()
    if (!cleanName || /[\r\n]/.test(cleanName) || /[\r\n]/.test(value)) {
      warnings.push({ code: "invalidHeaderIgnored", detail: `${name}: ${value}` })
      return null
    }
    const lower = cleanName.toLowerCase()
    if (lower === "cookie") {
      if (value.trim() === "" && !opts?.emptyValue) {
        cookies.length = 0
        if (!removedHeaders.some((h) => h.toLowerCase() === "cookie")) {
          removedHeaders.push(cleanName)
        }
        return null
      }
      cookies.push(...parseCookiesString(value))
      return null
    }

    if (opts?.replace) {
      for (let i = headers.length - 1; i >= 0; i -= 1) {
        if (headers[i].name.toLowerCase() === lower) {
          headers.splice(i, 1)
        }
      }
    }
    if (headers.length >= CURL_CONVERTER_LIMITS.maxHeaders) {
      return {
        code: "limitExceeded",
        message: `Too many headers (limit ${CURL_CONVERTER_LIMITS.maxHeaders})`,
      }
    }
    headers.push({
      name: cleanName,
      value,
      ...(opts?.emptyValue ? { emptyValue: true } : {}),
    })
    return null
  }

  const processHeaderFlag = (raw: string): CurlParseError | null => {
    const colon = raw.indexOf(":")
    if (colon > 0) {
      const name = raw.slice(0, colon).trim()
      const rest = raw.slice(colon + 1)
      if (rest.trim() === "") {
        // curl syntax `-H "User-Agent:"` removes a default header
        const lower = name.toLowerCase()
        for (let i = headers.length - 1; i >= 0; i -= 1) {
          if (headers[i].name.toLowerCase() === lower) headers.splice(i, 1)
        }
        if (lower === "cookie") cookies.length = 0
        if (!removedHeaders.some((h) => h.toLowerCase() === lower)) {
          removedHeaders.push(name)
          warnings.push({ code: "removedDefaultHeader", option: name })
        }
        return null
      }
      return setOrAppendHeader(name, rest.trim())
    }
    // curl syntax `-H "X-Empty;"` sends header with empty value
    const trimmedHeader = raw.trim()
    if (trimmedHeader.endsWith(";") && trimmedHeader.length > 1) {
      const name = trimmedHeader.slice(0, -1).trim()
      return setOrAppendHeader(name, "", { emptyValue: true })
    }
    warnings.push({ code: "invalidHeaderIgnored", detail: raw })
    return null
  }

  const processOption = (
    opt: string,
    getValue: () => { ok: true; value: string } | { ok: false; error: CurlParseError },
    hasInline: boolean,
  ): CurlParseError | null => {
    switch (opt) {
      case "-X":
      case "--request": {
        const res = getValue()
        if (!res.ok) return res.error
        const m = res.value.trim().toUpperCase()
        if (!isValidHttpToken(m)) {
          return {
            code: "invalidMethod",
            message: `Invalid HTTP method: ${res.value}`,
            option: opt,
          }
        }
        method = m
        methodExplicit = true
        return null
      }
      case "--url": {
        const res = getValue()
        if (!res.ok) return res.error
        if (rawUrl) {
          warnings.push({ code: "multipleUrls", detail: res.value })
        } else {
          rawUrl = res.value
        }
        return null
      }
      case "-H":
      case "--header": {
        const res = getValue()
        if (!res.ok) return res.error
        return processHeaderFlag(res.value)
      }
      case "-b":
      case "--cookie": {
        const res = getValue()
        if (!res.ok) return res.error
        const val = res.value.trim()
        if (!val.includes("=")) {
          warnings.push({ code: "cookieFileNotSupported", option: opt, detail: val })
        } else {
          cookies.push(...parseCookiesString(val))
        }
        return null
      }
      case "-u":
      case "--user": {
        const res = getValue()
        if (!res.ok) return res.error
        const colon = res.value.indexOf(":")
        if (colon < 0) {
          auth = { username: res.value, password: "" }
        } else {
          auth = { username: res.value.slice(0, colon), password: res.value.slice(colon + 1) }
        }
        return null
      }
      case "-A":
      case "--user-agent": {
        const res = getValue()
        if (!res.ok) return res.error
        return setOrAppendHeader("User-Agent", res.value, { replace: true })
      }
      case "-e":
      case "--referer": {
        const res = getValue()
        if (!res.ok) return res.error
        const cleaned = res.value.replace(/;auto$/i, "")
        return setOrAppendHeader("Referer", cleaned, { replace: true })
      }
      case "-d":
      case "--data":
      case "--data-ascii":
      case "--data-raw":
      case "--data-binary":
      case "--data-urlencode":
      case "--json": {
        const res = getValue()
        if (!res.ok) return res.error
        if (dataParts.length >= CURL_CONVERTER_LIMITS.maxDataParts) {
          return {
            code: "limitExceeded",
            message: `Too many data flags (limit ${CURL_CONVERTER_LIMITS.maxDataParts})`,
            option: opt,
          }
        }
        if (opt === "--json") {
          hasJsonFlag = true
          if (res.value.startsWith("@")) {
            bodyFile = res.value.slice(1)
            warnings.push({ code: "dataFileNotSupported", option: opt, detail: res.value })
          } else {
            dataParts.push(res.value)
          }
        } else if (opt === "--data-urlencode") {
          dataParts.push(parseDataUrlEncode(res.value, warnings))
        } else if (opt !== "--data-raw" && res.value.startsWith("@")) {
          bodyFile = res.value.slice(1)
          warnings.push({ code: "dataFileNotSupported", option: opt, detail: res.value })
        } else {
          dataParts.push(res.value)
        }
        return null
      }
      case "-F":
      case "--form":
      case "--form-string": {
        const res = getValue()
        if (!res.ok) return res.error
        if (multipartFields.length >= CURL_CONVERTER_LIMITS.maxFormFields) {
          return {
            code: "limitExceeded",
            message: `Too many form fields (limit ${CURL_CONVERTER_LIMITS.maxFormFields})`,
            option: opt,
          }
        }
        const parsedField = parseMultipartField(res.value, opt === "--form-string")
        if (!parsedField) {
          return {
            code: "invalidFormField",
            message: `Invalid multipart form field: ${res.value}`,
            option: opt,
          }
        }
        multipartFields.push(parsedField)
        return null
      }
      case "-G":
      case "--get": {
        useGet = true
        return null
      }
      case "-I":
      case "--head": {
        isHead = true
        return null
      }
      case "-L":
      case "--location": {
        followRedirects = true
        return null
      }
      case "-k":
      case "--insecure": {
        insecure = true
        return null
      }
      case "--compressed": {
        compressed = true
        return null
      }
      case "-m":
      case "--max-time": {
        const res = getValue()
        if (!res.ok) return res.error
        const num = Number(res.value)
        if (!Number.isFinite(num) || num <= 0) {
          warnings.push({ code: "invalidTimeoutIgnored", option: opt, detail: res.value })
        } else {
          maxTimeSeconds = num
        }
        return null
      }
      case "--connect-timeout": {
        const res = getValue()
        if (!res.ok) return res.error
        const num = Number(res.value)
        if (!Number.isFinite(num) || num <= 0) {
          warnings.push({ code: "invalidTimeoutIgnored", option: opt, detail: res.value })
        } else {
          connectTimeoutSeconds = num
        }
        return null
      }
      case "-x":
      case "--proxy": {
        const res = getValue()
        if (!res.ok) return res.error
        proxy = res.value.trim()
        return null
      }
      default: {
        if (LONG_FLAGS_SILENT_IGNORE.has(opt)) {
          return null
        }
        if (UNSUPPORTED_LONG_FLAGS_WITH_VALUE.has(opt)) {
          const valRes = hasInline ? getValue() : getValue()
          const detail = valRes.ok ? valRes.value : undefined
          warnings.push({ code: "unsupportedOption", option: opt, detail })
          return null
        }
        if (opt.length === 2 && opt.startsWith("-") && UNSUPPORTED_SHORT_FLAGS_WITH_VALUE.has(opt[1])) {
          const valRes = getValue()
          const detail = valRes.ok ? valRes.value : undefined
          warnings.push({ code: "unsupportedOption", option: opt, detail })
          return null
        }
        warnings.push({
          code: "unknownOption",
          option: opt,
          detail: hasInline ? (getValue().ok ? undefined : undefined) : undefined,
        })
        return null
      }
    }
  }

  let endOfOptions = false
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i]

    if (!endOfOptions && token === "--") {
      endOfOptions = true
      continue
    }

    if (!endOfOptions && token.startsWith("--") && token.length > 2) {
      const eq = token.indexOf("=")
      const opt = eq >= 0 ? token.slice(0, eq) : token
      const inline = eq >= 0 ? token.slice(eq + 1) : undefined
      const err = processOption(
        opt,
        () => {
          if (inline !== undefined) return { ok: true, value: inline }
          if (i + 1 >= tokens.length) {
            return {
              ok: false,
              error: {
                code: "missingOptionValue",
                message: `Option ${opt} requires a value`,
                option: opt,
              },
            }
          }
          i += 1
          return { ok: true, value: tokens[i] }
        },
        inline !== undefined,
      )
      if (err) return { ok: false, error: err }
      continue
    }

    if (!endOfOptions && token.startsWith("-") && token.length > 1) {
      // Short option or cluster (e.g. -sSL, -XPOST, -H"a: b")
      for (let c = 1; c < token.length; c += 1) {
        const flagChar = token[c]
        const opt = `-${flagChar}`
        if (SHORT_FLAGS_SILENT_IGNORE.has(flagChar)) {
          continue
        }
        if (SHORT_FLAGS_WITH_VALUE.has(flagChar)) {
          const rest = token.slice(c + 1)
          const hasInline = rest.length > 0
          const err = processOption(
            opt,
            () => {
              if (hasInline) return { ok: true, value: rest }
              if (i + 1 >= tokens.length) {
                return {
                  ok: false,
                  error: {
                    code: "missingOptionValue",
                    message: `Option ${opt} requires a value`,
                    option: opt,
                  },
                }
              }
              i += 1
              return { ok: true, value: tokens[i] }
            },
            hasInline,
          )
          if (err) return { ok: false, error: err }
          break // remainder was consumed as value
        } else {
          const err = processOption(
            opt,
            () => ({
              ok: false,
              error: {
                code: "missingOptionValue",
                message: `Option ${opt} requires a value`,
                option: opt,
              },
            }),
            false,
          )
          if (err) return { ok: false, error: err }
        }
      }
      continue
    }

    // Positional URL
    if (rawUrl) {
      warnings.push({ code: "multipleUrls", detail: token })
    } else {
      rawUrl = token
    }
  }

  if (!rawUrl) {
    return {
      ok: false,
      error: {
        code: "missingUrl",
        message: "No request URL found in cURL command",
      },
    }
  }

  // Normalize URL (auto-prepend http:// if scheme is missing, matching curl default)
  let normalizedUrlStr = rawUrl.trim()
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(normalizedUrlStr)) {
    if (normalizedUrlStr.startsWith("//")) {
      normalizedUrlStr = `https:${normalizedUrlStr}`
    } else {
      normalizedUrlStr = `http://${normalizedUrlStr}`
      warnings.push({ code: "inferredHttpScheme", detail: normalizedUrlStr })
    }
  }

  let parsedUrl: URL
  try {
    parsedUrl = new URL(normalizedUrlStr)
  } catch {
    return {
      ok: false,
      error: {
        code: "invalidUrl",
        message: `Invalid URL: ${rawUrl}`,
      },
    }
  }

  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    return {
      ok: false,
      error: {
        code: "unsupportedProtocol",
        message: `Unsupported URL protocol: ${parsedUrl.protocol}`,
      },
    }
  }

  // Apply --json automatic headers (only if not explicitly set or removed)
  if (hasJsonFlag) {
    const hasHeaderOrRemoved = (name: string) =>
      headers.some((h) => h.name.toLowerCase() === name) ||
      removedHeaders.some((h) => h.toLowerCase() === name)
    if (!hasHeaderOrRemoved("content-type")) {
      headers.push({ name: "Content-Type", value: "application/json" })
    }
    if (!hasHeaderOrRemoved("accept")) {
      headers.push({ name: "Accept", value: "application/json" })
    }
  }

  // Extract existing URL query params
  const queryParams: CurlQueryParam[] = []
  for (const [key, value] of parsedUrl.searchParams.entries()) {
    if (queryParams.length >= CURL_CONVERTER_LIMITS.maxQueryParams) {
      return {
        ok: false,
        error: {
          code: "limitExceeded",
          message: `Too many query parameters (limit ${CURL_CONVERTER_LIMITS.maxQueryParams})`,
        },
      }
    }
    queryParams.push({ key, value })
  }

  // Handle -G / --get: move dataParts into query parameters
  let effectiveDataParts = dataParts
  if (useGet && dataParts.length > 0) {
    const joined = dataParts.join("&")
    for (const pair of joined.split("&")) {
      if (!pair) continue
      if (queryParams.length >= CURL_CONVERTER_LIMITS.maxQueryParams) {
        return {
          ok: false,
          error: {
            code: "limitExceeded",
            message: `Too many query parameters (limit ${CURL_CONVERTER_LIMITS.maxQueryParams})`,
          },
        }
      }
      const eq = pair.indexOf("=")
      if (eq < 0) {
        const key = safeDecodeURIComponent(pair)
        queryParams.push({ key, value: "" })
        parsedUrl.searchParams.append(key, "")
      } else {
        const key = safeDecodeURIComponent(pair.slice(0, eq))
        const value = safeDecodeURIComponent(pair.slice(eq + 1))
        queryParams.push({ key, value })
        parsedUrl.searchParams.append(key, value)
      }
    }
    effectiveDataParts = []
  }

  // Resolve conflicting -d and -F
  if (effectiveDataParts.length > 0 && multipartFields.length > 0) {
    warnings.push({ code: "conflictingBodyFlags" })
  }

  // Method inference
  if (!methodExplicit) {
    if (isHead) {
      method = "HEAD"
    } else if (useGet) {
      method = "GET"
    } else if (multipartFields.length > 0 || effectiveDataParts.length > 0 || bodyFile) {
      method = "POST"
    } else {
      method = "GET"
    }
  }

  // Determine body kind and parse JSON / urlencoded
  let bodyKind: BodyKind = "none"
  let rawBody = ""
  let parsedJson: unknown = undefined
  let hasParsedJson = false
  const urlEncodedParams: CurlQueryParam[] = []

  const contentTypeHeader = headers.find((h) => h.name.toLowerCase() === "content-type")
  const contentTypeLower = contentTypeHeader?.value.toLowerCase() ?? ""

  if (multipartFields.length > 0) {
    bodyKind = "multipart"
  } else if (effectiveDataParts.length > 0) {
    rawBody = effectiveDataParts.join("&")
    const looksLikeJsonContentType = /\bjson\b|\+json\b/.test(contentTypeLower)
    const isExplicitUrlEncoded = contentTypeLower.includes("application/x-www-form-urlencoded")

    // Try JSON parse if content-type is JSON, or if no content-type and starts with { or [
    const trimmedBody = rawBody.trim()
    if (
      looksLikeJsonContentType ||
      (!contentTypeHeader && (trimmedBody.startsWith("{") || trimmedBody.startsWith("[")))
    ) {
      try {
        parsedJson = JSON.parse(rawBody)
        hasParsedJson = true
        bodyKind = "json"
      } catch {
        // Keep as raw if JSON is malformed
        bodyKind = "raw"
      }
    } else if (
      isExplicitUrlEncoded ||
      (!contentTypeHeader && rawBody.includes("=") && !trimmedBody.startsWith("<"))
    ) {
      bodyKind = "urlencoded"
      for (const pair of rawBody.split("&")) {
        if (!pair) continue
        const eq = pair.indexOf("=")
        if (eq < 0) {
          urlEncodedParams.push({ key: safeDecodeURIComponent(pair), value: "" })
        } else {
          urlEncodedParams.push({
            key: safeDecodeURIComponent(pair.slice(0, eq)),
            value: safeDecodeURIComponent(pair.slice(eq + 1)),
          })
        }
      }
    } else {
      bodyKind = "raw"
    }
  } else if (bodyFile) {
    bodyKind = "raw"
    rawBody = `@${bodyFile}`
  }

  const baseUrl = `${parsedUrl.origin}${parsedUrl.pathname}`
  const finalUrl = parsedUrl.toString()

  return {
    ok: true,
    request: {
      shell,
      method,
      methodExplicit,
      url: finalUrl,
      baseUrl,
      hash: parsedUrl.hash,
      queryParams,
      headers,
      removedHeaders,
      cookies,
      auth,
      bodyKind,
      rawBody,
      parsedJson,
      hasParsedJson,
      urlEncodedParams,
      multipartFields,
      bodyFile,
      followRedirects,
      insecure,
      compressed,
      maxTimeSeconds,
      connectTimeoutSeconds,
      proxy,
      warnings,
    },
  }
}

// ---------------------------------------------------------------------------
// Secret Masking Analysis
// ---------------------------------------------------------------------------

interface SecretValuePlan {
  masked: boolean
  prefix?: string
  envVar?: string
  rawValue: string
}

const SENSITIVE_HEADER_RE = /(?:token|key|secret|auth|password|passwd|credential|session)/i

function headerNameToEnvVar(name: string): string {
  const cleaned = name
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase()
  if (!cleaned) return "API_SECRET"
  return /^[0-9]/.test(cleaned) ? `ENV_${cleaned}` : cleaned
}

function normalizeProxyUrl(proxy: string): string {
  const trimmed = proxy.trim()
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) return trimmed
  return `http://${trimmed}`
}

function needsDefaultUrlEncodedContentType(req: ParsedCurlRequest): boolean {
  if (req.bodyKind !== "urlencoded") return false
  if (hasHeaderCaseInsensitive(req.headers, "content-type")) return false
  if (req.removedHeaders.some((h) => h.toLowerCase() === "content-type")) return false
  return true
}

function cookieNameToEnvVar(name: string): string {
  const cleaned = name
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase()
  return cleaned ? `COOKIE_${cleaned}` : "API_COOKIE"
}

function planHeaderValue(
  header: CurlHeader,
  maskSecrets: boolean,
  usedEnvVars: Set<string>,
): SecretValuePlan {
  if (!maskSecrets) {
    return { masked: false, rawValue: header.value }
  }
  const lower = header.name.toLowerCase()
  if (lower === "authorization" || lower === "proxy-authorization") {
    const schemeMatch = header.value.match(/^(Bearer|Basic|Token|Digest)\s+(.+)$/i)
    if (schemeMatch) {
      const scheme = schemeMatch[1]
      const envVar =
        lower === "proxy-authorization"
          ? "PROXY_AUTH_TOKEN"
          : scheme.toLowerCase() === "basic"
            ? "API_BASIC_AUTH"
            : "API_TOKEN"
      usedEnvVars.add(envVar)
      return {
        masked: true,
        prefix: `${scheme} `,
        envVar,
        rawValue: header.value,
      }
    }
    const envVar = lower === "proxy-authorization" ? "PROXY_AUTH_TOKEN" : "API_TOKEN"
    usedEnvVars.add(envVar)
    return { masked: true, envVar, rawValue: header.value }
  }

  if (lower === "cookie") {
    usedEnvVars.add("API_COOKIE")
    return { masked: true, envVar: "API_COOKIE", rawValue: header.value }
  }

  if (SENSITIVE_HEADER_RE.test(header.name)) {
    const envVar = headerNameToEnvVar(header.name)
    usedEnvVars.add(envVar)
    return { masked: true, envVar, rawValue: header.value }
  }

  return { masked: false, rawValue: header.value }
}

function buildCookieHeaderString(cookies: CurlCookie[]): string {
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ")
}

function hasHeaderCaseInsensitive(headers: CurlHeader[], name: string): boolean {
  const lower = name.toLowerCase()
  return headers.some((h) => h.name.toLowerCase() === lower)
}

function getEffectiveHeadersWithCookies(req: ParsedCurlRequest): CurlHeader[] {
  const list = [...req.headers]
  if (req.cookies.length > 0) {
    list.push({ name: "Cookie", value: buildCookieHeaderString(req.cookies) })
  }
  return list
}

function base64EncodeUtf8(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ""
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i])
  }
  if (typeof btoa === "function") {
    return btoa(binary)
  }
  // Fallback in non-DOM runtimes
  return Buffer.from(bytes).toString("base64")
}

// ---------------------------------------------------------------------------
// Strict Per-Language Escapers & Literal Renderers
// ---------------------------------------------------------------------------

function jsString(value: string): string {
  return JSON.stringify(value)
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")
}

function jsKey(key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : jsString(key)
}

function jsLiteral(value: unknown, indent = 0): string {
  const pad = "  ".repeat(indent)
  const childPad = "  ".repeat(indent + 1)
  if (value === null) return "null"
  if (typeof value === "boolean" || typeof value === "number") return String(value)
  if (typeof value === "string") return jsString(value)
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]"
    const items = value.map((item) => `${childPad}${jsLiteral(item, indent + 1)}`)
    return `[\n${items.join(",\n")},\n${pad}]`
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return "{}"
    const lines = entries.map(([k, v]) => `${childPad}${jsKey(k)}: ${jsLiteral(v, indent + 1)}`)
    return `{\n${lines.join(",\n")},\n${pad}}`
  }
  return "null"
}

function jsHeaderExpr(plan: SecretValuePlan): string {
  if (!plan.masked || !plan.envVar) return jsString(plan.rawValue)
  if (plan.prefix) {
    return `\`${plan.prefix}\${process.env.${plan.envVar} ?? ""}\``
  }
  return `process.env.${plan.envVar} ?? ""`
}

function pyString(value: string): string {
  let out = '"'
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]
    const code = value.charCodeAt(i)
    if (ch === "\\") out += "\\\\"
    else if (ch === '"') out += '\\"'
    else if (ch === "\n") out += "\\n"
    else if (ch === "\r") out += "\\r"
    else if (ch === "\t") out += "\\t"
    else if (code < 0x20 || code === 0x7f) out += `\\x${code.toString(16).padStart(2, "0")}`
    else out += ch
  }
  return out + '"'
}

function pyLiteral(value: unknown, indent = 0): string {
  const pad = "    ".repeat(indent)
  const childPad = "    ".repeat(indent + 1)
  if (value === null) return "None"
  if (typeof value === "boolean") return value ? "True" : "False"
  if (typeof value === "number") return String(value)
  if (typeof value === "string") return pyString(value)
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]"
    const items = value.map((item) => `${childPad}${pyLiteral(item, indent + 1)}`)
    return `[\n${items.join(",\n")},\n${pad}]`
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return "{}"
    const lines = entries.map(
      ([k, v]) => `${childPad}${pyString(k)}: ${pyLiteral(v, indent + 1)}`,
    )
    return `{\n${lines.join(",\n")},\n${pad}}`
  }
  return "None"
}

function pyHeaderExpr(plan: SecretValuePlan): string {
  if (!plan.masked || !plan.envVar) return pyString(plan.rawValue)
  const envExpr = `os.environ.get(${pyString(plan.envVar)}, "")`
  if (plan.prefix) return `${pyString(plan.prefix)} + ${envExpr}`
  return envExpr
}

function goString(value: string): string {
  let out = '"'
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]
    const code = value.charCodeAt(i)
    if (ch === "\\") out += "\\\\"
    else if (ch === '"') out += '\\"'
    else if (ch === "\n") out += "\\n"
    else if (ch === "\r") out += "\\r"
    else if (ch === "\t") out += "\\t"
    else if (code < 0x20 || code === 0x7f) out += `\\x${code.toString(16).padStart(2, "0")}`
    else out += ch
  }
  return out + '"'
}

function goLiteral(value: unknown, indent = 1): string {
  const pad = "\t".repeat(indent)
  const childPad = "\t".repeat(indent + 1)
  if (value === null) return "nil"
  if (typeof value === "boolean" || typeof value === "number") return String(value)
  if (typeof value === "string") return goString(value)
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]any{}"
    const items = value.map((item) => `${childPad}${goLiteral(item, indent + 1)},`)
    return `[]any{\n${items.join("\n")}\n${pad}}`
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return "map[string]any{}"
    const lines = entries.map(
      ([k, v]) => `${childPad}${goString(k)}: ${goLiteral(v, indent + 1)},`,
    )
    return `map[string]any{\n${lines.join("\n")}\n${pad}}`
  }
  return "nil"
}

function goHeaderExpr(plan: SecretValuePlan): string {
  if (!plan.masked || !plan.envVar) return goString(plan.rawValue)
  const envExpr = `os.Getenv(${goString(plan.envVar)})`
  if (plan.prefix) return `${goString(plan.prefix)} + ${envExpr}`
  return envExpr
}

function rustString(value: string): string {
  let out = '"'
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]
    const code = value.charCodeAt(i)
    if (ch === "\\") out += "\\\\"
    else if (ch === '"') out += '\\"'
    else if (ch === "\n") out += "\\n"
    else if (ch === "\r") out += "\\r"
    else if (ch === "\t") out += "\\t"
    else if (code < 0x20 || code === 0x7f) out += `\\u{${code.toString(16)}}`
    else out += ch
  }
  return out + '"'
}

function rustJsonLiteral(value: unknown, indent = 1): string {
  const pad = "    ".repeat(indent)
  const childPad = "    ".repeat(indent + 1)
  if (value === null) return "null"
  if (typeof value === "boolean" || typeof value === "number") return String(value)
  if (typeof value === "string") return rustString(value)
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]"
    const items = value.map((item) => `${childPad}${rustJsonLiteral(item, indent + 1)}`)
    return `[\n${items.join(",\n")}\n${pad}]`
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return "{}"
    const lines = entries.map(
      ([k, v]) => `${childPad}${rustString(k)}: ${rustJsonLiteral(v, indent + 1)}`,
    )
    return `{\n${lines.join(",\n")}\n${pad}}`
  }
  return "null"
}

function rustHeaderExpr(plan: SecretValuePlan): string {
  if (!plan.masked || !plan.envVar) return rustString(plan.rawValue)
  if (plan.prefix) {
    return `format!(${rustString(`${plan.prefix}{}`)}, std::env::var(${rustString(plan.envVar)}).unwrap_or_default())`
  }
  return `std::env::var(${rustString(plan.envVar)}).unwrap_or_default()`
}

function javaString(value: string): string {
  let out = '"'
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]
    const code = value.charCodeAt(i)
    if (ch === "\\") out += "\\\\"
    else if (ch === '"') out += '\\"'
    else if (ch === "\n") out += "\\n"
    else if (ch === "\r") out += "\\r"
    else if (ch === "\t") out += "\\t"
    else if (ch === "\b") out += "\\b"
    else if (ch === "\f") out += "\\f"
    else if (code < 0x20 || code === 0x7f) out += `\\u${code.toString(16).padStart(4, "0")}`
    else out += ch
  }
  return out + '"'
}

function javaTextBlock(prettyJson: string, indent = "        "): string {
  // Escape backslashes and triple quotes inside Java 15+ text block
  const safe = prettyJson.replace(/\\/g, "\\\\").replace(/"""/g, '\\"\\"\\"')
  const lines = safe.split("\n").map((l) => `${indent}${l}`)
  return `"""\n${lines.join("\n")}\n${indent}"""`
}

function javaHeaderExpr(plan: SecretValuePlan): string {
  if (!plan.masked || !plan.envVar) return javaString(plan.rawValue)
  const envExpr = `System.getenv().getOrDefault(${javaString(plan.envVar)}, "")`
  if (plan.prefix) return `${javaString(plan.prefix)} + ${envExpr}`
  return envExpr
}

function csharpString(value: string): string {
  let out = '"'
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]
    const code = value.charCodeAt(i)
    if (ch === "\\") out += "\\\\"
    else if (ch === '"') out += '\\"'
    else if (ch === "\n") out += "\\n"
    else if (ch === "\r") out += "\\r"
    else if (ch === "\t") out += "\\t"
    else if (code < 0x20 || code === 0x7f) out += `\\u${code.toString(16).padStart(4, "0")}`
    else out += ch
  }
  return out + '"'
}

function csharpJsonNodeLiteral(value: unknown, indent = 0): string {
  const pad = "    ".repeat(indent)
  const childPad = "    ".repeat(indent + 1)
  if (value === null) return "null"
  if (typeof value === "boolean" || typeof value === "number") return String(value)
  if (typeof value === "string") return csharpString(value)
  if (Array.isArray(value)) {
    if (value.length === 0) return "new JsonArray()"
    const items = value.map((item) => `${childPad}${csharpJsonNodeLiteral(item, indent + 1)}`)
    return `new JsonArray\n${pad}{\n${items.join(",\n")}\n${pad}}`
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return "new JsonObject()"
    const lines = entries.map(
      ([k, v]) => `${childPad}[${csharpString(k)}] = ${csharpJsonNodeLiteral(v, indent + 1)}`,
    )
    return `new JsonObject\n${pad}{\n${lines.join(",\n")}\n${pad}}`
  }
  return "null"
}

function csharpHeaderExpr(plan: SecretValuePlan): string {
  if (!plan.masked || !plan.envVar) return csharpString(plan.rawValue)
  const envExpr = `(Environment.GetEnvironmentVariable(${csharpString(plan.envVar)}) ?? "")`
  if (plan.prefix) return `${csharpString(plan.prefix)} + ${envExpr}`
  return envExpr
}

function phpString(value: string): string {
  let out = '"'
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]
    const code = value.charCodeAt(i)
    if (ch === "\\") out += "\\\\"
    else if (ch === '"') out += '\\"'
    else if (ch === "$") out += "\\$"
    else if (ch === "\n") out += "\\n"
    else if (ch === "\r") out += "\\r"
    else if (ch === "\t") out += "\\t"
    else if (code < 0x20 || code === 0x7f) out += `\\x${code.toString(16).padStart(2, "0")}`
    else out += ch
  }
  return out + '"'
}

function phpLiteral(value: unknown, indent = 0): string {
  const pad = "    ".repeat(indent)
  const childPad = "    ".repeat(indent + 1)
  if (value === null) return "null"
  if (typeof value === "boolean" || typeof value === "number") return String(value)
  if (typeof value === "string") return phpString(value)
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]"
    const items = value.map((item) => `${childPad}${phpLiteral(item, indent + 1)}`)
    return `[\n${items.join(",\n")},\n${pad}]`
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return "[]"
    const lines = entries.map(
      ([k, v]) => `${childPad}${phpString(k)} => ${phpLiteral(v, indent + 1)}`,
    )
    return `[\n${lines.join(",\n")},\n${pad}]`
  }
  return "null"
}

function phpHeaderExpr(plan: SecretValuePlan): string {
  if (!plan.masked || !plan.envVar) return phpString(plan.rawValue)
  const envExpr = `(getenv(${phpString(plan.envVar)}) ?: '')`
  if (plan.prefix) return `${phpString(plan.prefix)} . ${envExpr}`
  return envExpr
}

function rubyString(value: string): string {
  let out = '"'
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]
    const code = value.charCodeAt(i)
    if (ch === "\\") out += "\\\\"
    else if (ch === '"') out += '\\"'
    else if (ch === "#") out += "\\#"
    else if (ch === "\n") out += "\\n"
    else if (ch === "\r") out += "\\r"
    else if (ch === "\t") out += "\\t"
    else if (code < 0x20 || code === 0x7f) out += `\\x${code.toString(16).padStart(2, "0")}`
    else out += ch
  }
  return out + '"'
}

function rubyLiteral(value: unknown, indent = 0): string {
  const pad = "  ".repeat(indent)
  const childPad = "  ".repeat(indent + 1)
  if (value === null) return "nil"
  if (typeof value === "boolean" || typeof value === "number") return String(value)
  if (typeof value === "string") return rubyString(value)
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]"
    const items = value.map((item) => `${childPad}${rubyLiteral(item, indent + 1)}`)
    return `[\n${items.join(",\n")}\n${pad}]`
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return "{}"
    const lines = entries.map(
      ([k, v]) => `${childPad}${rubyString(k)} => ${rubyLiteral(v, indent + 1)}`,
    )
    return `{\n${lines.join(",\n")}\n${pad}}`
  }
  return "nil"
}

function rubyHeaderExpr(plan: SecretValuePlan): string {
  if (!plan.masked || !plan.envVar) return rubyString(plan.rawValue)
  const envExpr = `ENV.fetch(${rubyString(plan.envVar)}, "")`
  if (plan.prefix) return `${rubyString(plan.prefix)} + ${envExpr}`
  return envExpr
}

function shellSingleQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

// ---------------------------------------------------------------------------
// 12 Language Code Generators
// ---------------------------------------------------------------------------

interface GenContext {
  options: CurlGeneratorOptions
  usedEnvVars: Set<string>
}

function generateFetch(req: ParsedCurlRequest, ctx: GenContext, isTypeScript: boolean): string {
  const { useNativeJson, maskSecrets, includeImportsAndComments } = ctx.options
  const lines: string[] = []
  const effectiveHeaders = getEffectiveHeadersWithCookies(req)

  // Add Basic Auth header if -u was specified and Authorization isn't already present
  let basicAuthExpr: string | null = null
  if (req.auth && !hasHeaderCaseInsensitive(effectiveHeaders, "authorization")) {
    if (maskSecrets) {
      if (req.auth.password === "" && req.auth.username !== "") {
        ctx.usedEnvVars.add("API_TOKEN")
        basicAuthExpr = '`Basic ${btoa((process.env.API_TOKEN ?? "") + ":")}`'
      } else {
        ctx.usedEnvVars.add("API_PASSWORD")
        basicAuthExpr = `\`Basic \${btoa(${jsString(`${req.auth.username}:`)} + (process.env.API_PASSWORD ?? ""))}\``
      }
    } else {
      basicAuthExpr = jsString(`Basic ${base64EncodeUtf8(`${req.auth.username}:${req.auth.password}`)}`)
    }
  }

  if (includeImportsAndComments) {
    lines.push(`// ${req.method} ${req.baseUrl}`)
    if (req.insecure) {
      lines.push("// Note: fetch() does not support skipping TLS verification natively (-k/--insecure).")
    }
    if (req.proxy) {
      lines.push(`// Note: Configure a custom dispatcher (e.g. undici ProxyAgent) for proxy ${req.proxy}`)
    }
  }

  let bodyVarExpr: string | null = null
  if (req.bodyKind === "multipart") {
    lines.push("const formData = new FormData();")
    for (const field of req.multipartFields) {
      if (field.isFile) {
        lines.push(
          `// Attach local file: ${field.filePath ?? field.value}${field.contentType ? ` (${field.contentType})` : ""}`,
        )
        lines.push(
          `formData.append(${jsString(field.name)}, new Blob([], { type: ${jsString(field.contentType ?? "application/octet-stream")} }), ${jsString(field.filename ?? "file")});`,
        )
      } else if (field.contentType) {
        lines.push(
          `formData.append(${jsString(field.name)}, new Blob([${jsString(field.value)}], { type: ${jsString(field.contentType)} }));`,
        )
      } else {
        lines.push(`formData.append(${jsString(field.name)}, ${jsString(field.value)});`)
      }
    }
    bodyVarExpr = "formData"
  } else if (req.bodyKind === "json" && useNativeJson && req.hasParsedJson) {
    lines.push(`const payload = ${jsLiteral(req.parsedJson, 0)};`)
    bodyVarExpr = "JSON.stringify(payload)"
  } else if (req.bodyKind === "urlencoded") {
    lines.push("const body = new URLSearchParams([")
    for (const param of req.urlEncodedParams) {
      lines.push(`  [${jsString(param.key)}, ${jsString(param.value)}],`)
    }
    lines.push("]);")
    bodyVarExpr = "body"
  } else if (req.bodyKind === "raw" || (req.bodyKind === "json" && !useNativeJson)) {
    bodyVarExpr = jsString(req.rawBody)
  }

  // Filter out Content-Type for multipart so fetch generates the boundary automatically
  const filteredHeaders =
    req.bodyKind === "multipart"
      ? effectiveHeaders.filter((h) => h.name.toLowerCase() !== "content-type")
      : effectiveHeaders

  const hasAnyHeaders = filteredHeaders.length > 0 || basicAuthExpr !== null
  if (hasAnyHeaders) {
    lines.push(
      isTypeScript ? "const headers: Record<string, string> = {" : "const headers = {",
    )
    for (const h of filteredHeaders) {
      const plan = planHeaderValue(h, maskSecrets, ctx.usedEnvVars)
      lines.push(`  ${jsString(h.name)}: ${jsHeaderExpr(plan)},`)
    }
    if (basicAuthExpr) {
      lines.push(`  "Authorization": ${basicAuthExpr},`)
    }
    lines.push("};")
  }

  const initLines: string[] = []
  if (req.method !== "GET") {
    initLines.push(`  method: ${jsString(req.method)},`)
  }
  if (hasAnyHeaders) {
    initLines.push("  headers,")
  }
  if (bodyVarExpr) {
    initLines.push(`  body: ${bodyVarExpr},`)
  }
  if (req.followRedirects) {
    initLines.push('  redirect: "follow",')
  }
  if (req.maxTimeSeconds !== null) {
    initLines.push(`  signal: AbortSignal.timeout(${Math.round(req.maxTimeSeconds * 1000)}),`)
  }

  if (lines.length > 0 && lines[lines.length - 1] !== "") {
    lines.push("")
  }

  const responseDecl = isTypeScript ? "const response: Response = " : "const response = "
  if (initLines.length === 0) {
    lines.push(`${responseDecl}await fetch(${jsString(req.url)});`)
  } else {
    lines.push(`${responseDecl}await fetch(${jsString(req.url)}, {`)
    lines.push(...initLines)
    lines.push("});")
  }

  if (includeImportsAndComments) {
    lines.push("")
    lines.push("if (!response.ok) {")
    lines.push("  throw new Error(`HTTP ${response.status} ${response.statusText}`);")
    lines.push("}")
    lines.push(
      isTypeScript
        ? "const result: string = await response.text();"
        : "const result = await response.text();",
    )
    lines.push("console.log(result);")
  }

  return lines.join("\n")
}

function generateAxios(req: ParsedCurlRequest, ctx: GenContext): string {
  const { useNativeJson, maskSecrets, includeImportsAndComments } = ctx.options
  const lines: string[] = []
  const effectiveHeaders = getEffectiveHeadersWithCookies(req)

  if (includeImportsAndComments) {
    lines.push('import axios from "axios";')
    if (req.insecure) {
      lines.push(
        "// Note: To skip TLS verification in Node.js (-k), pass httpsAgent: new https.Agent({ rejectUnauthorized: false })",
      )
    }
    lines.push("")
  }

  let dataExpr: string | null = null
  if (req.bodyKind === "multipart") {
    lines.push("const formData = new FormData();")
    for (const field of req.multipartFields) {
      if (field.isFile) {
        lines.push(`// Attach local file: ${field.filePath ?? field.value}`)
        lines.push(
          `formData.append(${jsString(field.name)}, new Blob([], { type: ${jsString(field.contentType ?? "application/octet-stream")} }), ${jsString(field.filename ?? "file")});`,
        )
      } else {
        lines.push(`formData.append(${jsString(field.name)}, ${jsString(field.value)});`)
      }
    }
    lines.push("")
    dataExpr = "formData"
  } else if (req.bodyKind === "urlencoded") {
    lines.push("const formBody = new URLSearchParams([")
    for (const p of req.urlEncodedParams) {
      lines.push(`  [${jsString(p.key)}, ${jsString(p.value)}],`)
    }
    lines.push("]);")
    lines.push("")
    dataExpr = "formBody"
  } else if (req.bodyKind === "json" && useNativeJson && req.hasParsedJson) {
    dataExpr = jsLiteral(req.parsedJson, 1)
  } else if (req.bodyKind === "raw" || (req.bodyKind === "json" && !useNativeJson)) {
    dataExpr = jsString(req.rawBody)
  }

  // Separate baseUrl + params if query params have unique keys, else full URL
  const uniqueQueryKeys = new Set(req.queryParams.map((q) => q.key)).size === req.queryParams.length
  const useParamsObject = req.queryParams.length > 0 && uniqueQueryKeys && !req.hash

  lines.push("const response = await axios.request({")
  lines.push(`  method: ${jsString(req.method)},`)
  lines.push(`  url: ${jsString(useParamsObject ? req.baseUrl : req.url)},`)

  if (useParamsObject) {
    lines.push("  params: {")
    for (const q of req.queryParams) {
      lines.push(`    ${jsString(q.key)}: ${jsString(q.value)},`)
    }
    lines.push("  },")
  }

  const filteredHeaders =
    req.bodyKind === "multipart"
      ? effectiveHeaders.filter((h) => h.name.toLowerCase() !== "content-type")
      : effectiveHeaders

  if (filteredHeaders.length > 0) {
    lines.push("  headers: {")
    for (const h of filteredHeaders) {
      const plan = planHeaderValue(h, maskSecrets, ctx.usedEnvVars)
      lines.push(`    ${jsString(h.name)}: ${jsHeaderExpr(plan)},`)
    }
    lines.push("  },")
  }

  if (req.auth) {
    lines.push("  auth: {")
    if (maskSecrets && req.auth.password === "" && req.auth.username !== "") {
      ctx.usedEnvVars.add("API_TOKEN")
      lines.push('    username: process.env.API_TOKEN ?? "",')
      lines.push('    password: "",')
    } else if (maskSecrets) {
      ctx.usedEnvVars.add("API_PASSWORD")
      lines.push(`    username: ${jsString(req.auth.username)},`)
      lines.push('    password: process.env.API_PASSWORD ?? "",')
    } else {
      lines.push(`    username: ${jsString(req.auth.username)},`)
      lines.push(`    password: ${jsString(req.auth.password)},`)
    }
    lines.push("  },")
  }

  if (dataExpr !== null) {
    lines.push(`  data: ${dataExpr},`)
  }

  if (req.maxTimeSeconds !== null) {
    lines.push(`  timeout: ${Math.round(req.maxTimeSeconds * 1000)},`)
  }
  if (req.followRedirects) {
    lines.push("  maxRedirects: 10,")
  }
  if (req.proxy) {
    const normalizedProxy = normalizeProxyUrl(req.proxy)
    try {
      const proxyUrl = new URL(normalizedProxy)
      lines.push("  proxy: {")
      lines.push(`    protocol: ${jsString(proxyUrl.protocol.replace(/:$/, ""))},`)
      lines.push(`    host: ${jsString(proxyUrl.hostname)},`)
      if (proxyUrl.port) {
        lines.push(`    port: ${Number(proxyUrl.port)},`)
      }
      lines.push("  },")
    } catch {
      lines.push(`  // Proxy: ${normalizedProxy}`)
    }
  }

  lines.push("});")
  if (includeImportsAndComments) {
    lines.push("")
    lines.push("console.log(response.status, response.data);")
  }
  return lines.join("\n")
}

function generatePython(
  req: ParsedCurlRequest,
  ctx: GenContext,
  client: "requests" | "httpx",
): string {
  const { useNativeJson, maskSecrets, includeImportsAndComments } = ctx.options
  const bodyLines: string[] = []
  let needsOs = false

  // Cookies dictionary
  if (req.cookies.length > 0) {
    bodyLines.push("cookies = {")
    for (const c of req.cookies) {
      if (maskSecrets) {
        const envVar = cookieNameToEnvVar(c.name)
        ctx.usedEnvVars.add(envVar)
        needsOs = true
        bodyLines.push(`    ${pyString(c.name)}: os.environ.get(${pyString(envVar)}, ""),`)
      } else {
        bodyLines.push(`    ${pyString(c.name)}: ${pyString(c.value)},`)
      }
    }
    bodyLines.push("}")
    bodyLines.push("")
  }

  // Headers dictionary (excluding Cookie since passed via cookies=)
  const filteredHeaders =
    req.bodyKind === "multipart"
      ? req.headers.filter((h) => h.name.toLowerCase() !== "content-type")
      : req.headers

  if (filteredHeaders.length > 0) {
    bodyLines.push("headers = {")
    for (const h of filteredHeaders) {
      const plan = planHeaderValue(h, maskSecrets, ctx.usedEnvVars)
      if (plan.masked) needsOs = true
      bodyLines.push(`    ${pyString(h.name)}: ${pyHeaderExpr(plan)},`)
    }
    bodyLines.push("}")
    bodyLines.push("")
  }

  // Query params
  const hasDuplicateParams =
    new Set(req.queryParams.map((q) => q.key)).size !== req.queryParams.length
  const useParamsArg = req.queryParams.length > 0 && !req.hash
  if (useParamsArg) {
    if (hasDuplicateParams) {
      bodyLines.push("params = [")
      for (const q of req.queryParams) {
        bodyLines.push(`    (${pyString(q.key)}, ${pyString(q.value)}),`)
      }
      bodyLines.push("]")
    } else {
      bodyLines.push("params = {")
      for (const q of req.queryParams) {
        bodyLines.push(`    ${pyString(q.key)}: ${pyString(q.value)},`)
      }
      bodyLines.push("}")
    }
    bodyLines.push("")
  }

  // Request body
  let bodyArg: string | null = null
  if (req.bodyKind === "json" && useNativeJson && req.hasParsedJson) {
    bodyLines.push(`json_data = ${pyLiteral(req.parsedJson, 0)}`)
    bodyLines.push("")
    bodyArg = "json=json_data"
  } else if (req.bodyKind === "urlencoded") {
    const dupBodyKeys =
      new Set(req.urlEncodedParams.map((p) => p.key)).size !== req.urlEncodedParams.length
    if (dupBodyKeys) {
      bodyLines.push("data = [")
      for (const p of req.urlEncodedParams) {
        bodyLines.push(`    (${pyString(p.key)}, ${pyString(p.value)}),`)
      }
      bodyLines.push("]")
    } else {
      bodyLines.push("data = {")
      for (const p of req.urlEncodedParams) {
        bodyLines.push(`    ${pyString(p.key)}: ${pyString(p.value)},`)
      }
      bodyLines.push("}")
    }
    bodyLines.push("")
    bodyArg = "data=data"
  } else if (req.bodyKind === "multipart") {
    bodyLines.push("files = [")
    for (const f of req.multipartFields) {
      if (f.isFile) {
        const tupleParts = [
          pyString(f.filename ?? "file"),
          `open(${pyString(f.filePath ?? f.value)}, "rb")`,
        ]
        if (f.contentType) tupleParts.push(pyString(f.contentType))
        bodyLines.push(`    (${pyString(f.name)}, (${tupleParts.join(", ")})),`)
      } else if (f.contentType) {
        bodyLines.push(
          `    (${pyString(f.name)}, (None, ${pyString(f.value)}, ${pyString(f.contentType)})),`,
        )
      } else {
        bodyLines.push(`    (${pyString(f.name)}, (None, ${pyString(f.value)})),`)
      }
    }
    bodyLines.push("]")
    bodyLines.push("")
    bodyArg = "files=files"
  } else if (req.bodyKind === "raw" || (req.bodyKind === "json" && !useNativeJson)) {
    bodyLines.push(`data = ${pyString(req.rawBody)}`)
    bodyLines.push("")
    const hasNonAscii = /[^\x00-\x7f]/.test(req.rawBody)
    bodyArg =
      client === "httpx"
        ? "content=data"
        : hasNonAscii
          ? 'data=data.encode("utf-8")'
          : "data=data"
  }

  // Call arguments
  const standardMethods = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"])
  const callArgs: string[] = []
  let fnCall: string
  const targetUrl = useParamsArg ? req.baseUrl : req.url
  if (standardMethods.has(req.method)) {
    fnCall = `${client}.${req.method.toLowerCase()}`
    callArgs.push(`    ${pyString(targetUrl)},`)
  } else {
    fnCall = `${client}.request`
    callArgs.push(`    ${pyString(req.method)},`)
    callArgs.push(`    ${pyString(targetUrl)},`)
  }

  if (useParamsArg) callArgs.push("    params=params,")
  if (req.cookies.length > 0) callArgs.push("    cookies=cookies,")
  if (filteredHeaders.length > 0) callArgs.push("    headers=headers,")
  if (bodyArg) callArgs.push(`    ${bodyArg},`)

  if (req.auth) {
    if (maskSecrets && req.auth.password === "" && req.auth.username !== "") {
      ctx.usedEnvVars.add("API_TOKEN")
      needsOs = true
      callArgs.push('    auth=(os.environ.get("API_TOKEN", ""), ""),')
    } else if (maskSecrets) {
      ctx.usedEnvVars.add("API_PASSWORD")
      needsOs = true
      callArgs.push(
        `    auth=(${pyString(req.auth.username)}, os.environ.get("API_PASSWORD", "")),`,
      )
    } else {
      callArgs.push(`    auth=(${pyString(req.auth.username)}, ${pyString(req.auth.password)}),`)
    }
  }

  if (req.followRedirects) {
    callArgs.push(client === "httpx" ? "    follow_redirects=True," : "    allow_redirects=True,")
  }
  if (req.insecure) {
    callArgs.push("    verify=False,")
  }
  if (req.maxTimeSeconds !== null && req.connectTimeoutSeconds !== null) {
    if (client === "httpx") {
      callArgs.push(
        `    timeout=httpx.Timeout(${req.maxTimeSeconds}, connect=${req.connectTimeoutSeconds}),`,
      )
    } else {
      callArgs.push(`    timeout=(${req.connectTimeoutSeconds}, ${req.maxTimeSeconds}),`)
    }
  } else if (req.maxTimeSeconds !== null) {
    callArgs.push(`    timeout=${req.maxTimeSeconds},`)
  } else if (req.connectTimeoutSeconds !== null) {
    callArgs.push(`    timeout=${req.connectTimeoutSeconds},`)
  }

  if (req.proxy) {
    const normalizedProxy = normalizeProxyUrl(req.proxy)
    if (client === "httpx") {
      callArgs.push(`    proxy=${pyString(normalizedProxy)},`)
    } else {
      callArgs.push(
        `    proxies={"http": ${pyString(normalizedProxy)}, "https": ${pyString(normalizedProxy)}},`,
      )
    }
  }

  bodyLines.push(`response = ${fnCall}(`)
  bodyLines.push(...callArgs)
  bodyLines.push(")")

  if (includeImportsAndComments) {
    bodyLines.push("response.raise_for_status()")
    bodyLines.push("print(response.text)")
  }

  const headerLines: string[] = []
  if (includeImportsAndComments) {
    if (needsOs) headerLines.push("import os")
    headerLines.push(`import ${client}`)
    headerLines.push("")
  }

  return [...headerLines, ...bodyLines].join("\n")
}

function generateGo(req: ParsedCurlRequest, ctx: GenContext): string {
  const { useNativeJson, maskSecrets, includeImportsAndComments } = ctx.options
  const imports = new Set<string>(["net/http"])
  const body: string[] = []
  const effectiveHeaders = getEffectiveHeadersWithCookies(req)

  let reqBodyExpr = "nil"
  let hasMultipartContentType = false

  if (req.bodyKind === "json" && useNativeJson && req.hasParsedJson) {
    imports.add("bytes")
    imports.add("encoding/json")
    body.push(`\tpayload := ${goLiteral(req.parsedJson, 1)}`)
    body.push("\tpayloadBytes, err := json.Marshal(payload)")
    body.push("\tif err != nil {")
    body.push("\t\tpanic(err)")
    body.push("\t}")
    body.push("\treqBody := bytes.NewReader(payloadBytes)")
    reqBodyExpr = "reqBody"
  } else if (req.bodyKind === "urlencoded") {
    imports.add("net/url")
    imports.add("strings")
    body.push("\tform := url.Values{}")
    for (const p of req.urlEncodedParams) {
      body.push(`\tform.Add(${goString(p.key)}, ${goString(p.value)})`)
    }
    body.push("\treqBody := strings.NewReader(form.Encode())")
    reqBodyExpr = "reqBody"
  } else if (req.bodyKind === "multipart") {
    imports.add("bytes")
    imports.add("mime/multipart")
    body.push("\tvar bodyBuf bytes.Buffer")
    body.push("\twriter := multipart.NewWriter(&bodyBuf)")
    let fileIdx = 0
    for (const f of req.multipartFields) {
      if (f.isFile) {
        fileIdx += 1
        imports.add("io")
        imports.add("os")
        imports.add("path/filepath")
        const fileVar = fileIdx === 1 ? "file" : `file${fileIdx}`
        const partVar = fileIdx === 1 ? "part" : `part${fileIdx}`
        body.push(`\t${fileVar}, err := os.Open(${goString(f.filePath ?? f.value)})`)
        body.push("\tif err != nil {")
        body.push("\t\tpanic(err)")
        body.push("\t}")
        body.push(`\tdefer ${fileVar}.Close()`)
        body.push(
          `\t${partVar}, err := writer.CreateFormFile(${goString(f.name)}, filepath.Base(${goString(f.filename ?? f.filePath ?? "file")}))`,
        )
        body.push("\tif err != nil {")
        body.push("\t\tpanic(err)")
        body.push("\t}")
        body.push(`\tif _, err = io.Copy(${partVar}, ${fileVar}); err != nil {`)
        body.push("\t\tpanic(err)")
        body.push("\t}")
      } else {
        body.push(
          `\tif err := writer.WriteField(${goString(f.name)}, ${goString(f.value)}); err != nil {`,
        )
        body.push("\t\tpanic(err)")
        body.push("\t}")
      }
    }
    body.push("\tif err := writer.Close(); err != nil {")
    body.push("\t\tpanic(err)")
    body.push("\t}")
    reqBodyExpr = "&bodyBuf"
    hasMultipartContentType = true
  } else if (req.bodyKind === "raw" || (req.bodyKind === "json" && !useNativeJson)) {
    imports.add("strings")
    body.push(`\treqBody := strings.NewReader(${goString(req.rawBody)})`)
    reqBodyExpr = "reqBody"
  }

  body.push(
    `\treq, err := http.NewRequest(${goString(req.method)}, ${goString(req.url)}, ${reqBodyExpr})`,
  )
  body.push("\tif err != nil {")
  body.push("\t\tpanic(err)")
  body.push("\t}")

  if (hasMultipartContentType) {
    body.push('\treq.Header.Set("Content-Type", writer.FormDataContentType())')
  } else if (needsDefaultUrlEncodedContentType(req)) {
    body.push('\treq.Header.Set("Content-Type", "application/x-www-form-urlencoded")')
  }

  for (const h of effectiveHeaders) {
    if (hasMultipartContentType && h.name.toLowerCase() === "content-type") continue
    const plan = planHeaderValue(h, maskSecrets, ctx.usedEnvVars)
    if (plan.masked) imports.add("os")
    body.push(`\treq.Header.Add(${goString(h.name)}, ${goHeaderExpr(plan)})`)
  }

  if (req.auth) {
    if (maskSecrets && req.auth.password === "" && req.auth.username !== "") {
      ctx.usedEnvVars.add("API_TOKEN")
      imports.add("os")
      body.push('\treq.SetBasicAuth(os.Getenv("API_TOKEN"), "")')
    } else if (maskSecrets) {
      ctx.usedEnvVars.add("API_PASSWORD")
      imports.add("os")
      body.push(`\treq.SetBasicAuth(${goString(req.auth.username)}, os.Getenv("API_PASSWORD"))`)
    } else {
      body.push(`\treq.SetBasicAuth(${goString(req.auth.username)}, ${goString(req.auth.password)})`)
    }
  }

  const clientFields: string[] = []
  if (req.maxTimeSeconds !== null) {
    imports.add("time")
    clientFields.push(
      `\t\tTimeout: ${Math.round(req.maxTimeSeconds * 1000)} * time.Millisecond,`,
    )
  }

  const transportFields: string[] = []
  if (req.connectTimeoutSeconds !== null) {
    imports.add("net")
    imports.add("time")
    transportFields.push(
      `\t\t\tDialContext: (&net.Dialer{Timeout: ${Math.round(req.connectTimeoutSeconds * 1000)} * time.Millisecond}).DialContext,`,
    )
  }
  if (req.insecure) {
    imports.add("crypto/tls")
    transportFields.push("\t\t\tTLSClientConfig: &tls.Config{InsecureSkipVerify: true},")
  }
  if (req.proxy) {
    imports.add("net/url")
    body.push(`\tproxyURL, err := url.Parse(${goString(normalizeProxyUrl(req.proxy))})`)
    body.push("\tif err != nil {")
    body.push("\t\tpanic(err)")
    body.push("\t}")
    transportFields.push("\t\t\tProxy: http.ProxyURL(proxyURL),")
  }
  if (transportFields.length > 0) {
    clientFields.push("\t\tTransport: &http.Transport{")
    clientFields.push(...transportFields)
    clientFields.push("\t\t},")
  }

  if (clientFields.length === 0) {
    body.push("\tclient := &http.Client{}")
  } else {
    body.push("\tclient := &http.Client{")
    body.push(...clientFields)
    body.push("\t}")
  }

  body.push("\tresp, err := client.Do(req)")
  body.push("\tif err != nil {")
  body.push("\t\tpanic(err)")
  body.push("\t}")
  body.push("\tdefer resp.Body.Close()")

  if (includeImportsAndComments) {
    imports.add("fmt")
    imports.add("io")
    body.push("\trespBody, err := io.ReadAll(resp.Body)")
    body.push("\tif err != nil {")
    body.push("\t\tpanic(err)")
    body.push("\t}")
    body.push("\tfmt.Println(string(respBody))")
  }

  if (!includeImportsAndComments) {
    return body.map((line) => line.replace(/^\t/, "")).join("\n")
  }

  const sortedImports = [...imports].sort()
  const out: string[] = ["package main", "", "import ("]
  for (const imp of sortedImports) {
    out.push(`\t${goString(imp)}`)
  }
  out.push(")", "", "func main() {")
  out.push(...body)
  out.push("}")
  return out.join("\n")
}

function generateRust(req: ParsedCurlRequest, ctx: GenContext): string {
  const { useNativeJson, maskSecrets, includeImportsAndComments } = ctx.options
  const uses = new Set<string>()
  const body: string[] = []
  const effectiveHeaders = getEffectiveHeadersWithCookies(req)

  // Client builder
  const clientOps: string[] = []
  if (req.insecure) clientOps.push("        .danger_accept_invalid_certs(true)")
  if (req.maxTimeSeconds !== null) {
    uses.add("std::time::Duration")
    clientOps.push(`        .timeout(Duration::from_millis(${Math.round(req.maxTimeSeconds * 1000)}))`)
  }
  if (req.connectTimeoutSeconds !== null) {
    uses.add("std::time::Duration")
    clientOps.push(
      `        .connect_timeout(Duration::from_millis(${Math.round(req.connectTimeoutSeconds * 1000)}))`,
    )
  }
  if (req.proxy) {
    clientOps.push(`        .proxy(reqwest::Proxy::all(${rustString(normalizeProxyUrl(req.proxy))})?)`)
  }

  if (clientOps.length === 0) {
    body.push("    let client = reqwest::Client::new();")
  } else {
    body.push("    let client = reqwest::Client::builder()")
    body.push(...clientOps)
    body.push("        .build()?;")
  }

  // Headers
  const filteredHeaders =
    req.bodyKind === "multipart"
      ? effectiveHeaders.filter((h) => h.name.toLowerCase() !== "content-type")
      : effectiveHeaders

  if (filteredHeaders.length > 0) {
    uses.add("reqwest::header::{HeaderMap, HeaderName, HeaderValue}")
    body.push("    let mut headers = HeaderMap::new();")
    for (const h of filteredHeaders) {
      const plan = planHeaderValue(h, maskSecrets, ctx.usedEnvVars)
      const valExpr = plan.masked
        ? `HeaderValue::from_str(&${rustHeaderExpr(plan)})?`
        : `HeaderValue::from_str(${rustHeaderExpr(plan)})?`
      body.push(
        `    headers.append(HeaderName::from_bytes(${rustString(h.name.toLowerCase())}.as_bytes())?, ${valExpr});`,
      )
    }
  }

  // Body setup
  let bodyOp: string | null = null
  if (req.bodyKind === "json" && useNativeJson && req.hasParsedJson) {
    body.push(`    let payload = serde_json::json!(${rustJsonLiteral(req.parsedJson, 1)});`)
    bodyOp = "        .json(&payload)"
  } else if (req.bodyKind === "urlencoded") {
    body.push("    let form = [")
    for (const p of req.urlEncodedParams) {
      body.push(`        (${rustString(p.key)}, ${rustString(p.value)}),`)
    }
    body.push("    ];")
    bodyOp = "        .form(&form)"
  } else if (req.bodyKind === "multipart") {
    uses.add("reqwest::multipart")
    body.push("    let form = multipart::Form::new()")
    for (const f of req.multipartFields) {
      if (f.isFile) {
        body.push(
          `        .file(${rustString(f.name)}, ${rustString(f.filePath ?? f.value)}).await?`,
        )
      } else {
        body.push(`        .text(${rustString(f.name)}, ${rustString(f.value)})`)
      }
    }
    body.push("    ;")
    bodyOp = "        .multipart(form)"
  } else if (req.bodyKind === "raw" || (req.bodyKind === "json" && !useNativeJson)) {
    bodyOp = `        .body(${rustString(req.rawBody)})`
  }

  // Request call
  const methodMap: Record<string, string> = {
    GET: "get",
    POST: "post",
    PUT: "put",
    PATCH: "patch",
    DELETE: "delete",
    HEAD: "head",
  }
  const helper = methodMap[req.method]
  if (helper) {
    body.push(`    let response = client.${helper}(${rustString(req.url)})`)
  } else {
    body.push(
      `    let response = client.request(reqwest::Method::from_bytes(b${rustString(req.method)})?, ${rustString(req.url)})`,
    )
  }

  if (filteredHeaders.length > 0) {
    body.push("        .headers(headers)")
  }
  if (req.auth) {
    if (maskSecrets && req.auth.password === "" && req.auth.username !== "") {
      ctx.usedEnvVars.add("API_TOKEN")
      body.push('        .basic_auth(std::env::var("API_TOKEN").unwrap_or_default(), Option::<&str>::None)')
    } else if (maskSecrets) {
      ctx.usedEnvVars.add("API_PASSWORD")
      body.push(
        `        .basic_auth(${rustString(req.auth.username)}, Some(std::env::var("API_PASSWORD").unwrap_or_default()))`,
      )
    } else {
      body.push(
        `        .basic_auth(${rustString(req.auth.username)}, Some(${rustString(req.auth.password)}))`,
      )
    }
  }
  if (bodyOp) body.push(bodyOp)
  body.push("        .send()")
  body.push("        .await?;")

  if (includeImportsAndComments) {
    body.push('    println!("{}", response.text().await?);')
    body.push("    Ok(())")
  }

  if (!includeImportsAndComments) {
    return body.map((line) => line.replace(/^ {4}/, "")).join("\n")
  }

  const out: string[] = []
  for (const u of [...uses].sort()) {
    out.push(`use ${u};`)
  }
  if (out.length > 0) out.push("")
  out.push("#[tokio::main]")
  out.push("async fn main() -> Result<(), Box<dyn std::error::Error>> {")
  out.push(...body)
  out.push("}")
  return out.join("\n")
}

function generateJava(req: ParsedCurlRequest, ctx: GenContext): string {
  const { useNativeJson, maskSecrets, includeImportsAndComments } = ctx.options
  const imports = new Set<string>([
    "java.net.URI",
    "java.net.http.HttpClient",
    "java.net.http.HttpRequest",
    "java.net.http.HttpResponse",
  ])
  const body: string[] = []
  const effectiveHeaders = getEffectiveHeadersWithCookies(req)

  // Client builder
  const clientOps: string[] = []
  if (req.followRedirects) {
    clientOps.push("            .followRedirects(HttpClient.Redirect.NORMAL)")
  }
  if (req.connectTimeoutSeconds !== null) {
    imports.add("java.time.Duration")
    clientOps.push(
      `            .connectTimeout(Duration.ofMillis(${Math.round(req.connectTimeoutSeconds * 1000)}))`,
    )
  }
  if (req.proxy) {
    const normalizedProxy = normalizeProxyUrl(req.proxy)
    try {
      const p = new URL(normalizedProxy)
      imports.add("java.net.InetSocketAddress")
      imports.add("java.net.ProxySelector")
      const port = p.port ? Number(p.port) : p.protocol === "https:" ? 443 : 80
      clientOps.push(
        `            .proxy(ProxySelector.of(new InetSocketAddress(${javaString(p.hostname)}, ${port})))`,
      )
    } catch {
      body.push(`        // Proxy: ${normalizedProxy}`)
    }
  }
  if (req.insecure) {
    body.push(
      "        // Note: To skip TLS verification (-k), pass a custom .sslContext(...) to HttpClient.newBuilder()",
    )
  }

  if (clientOps.length === 0) {
    body.push("        HttpClient client = HttpClient.newHttpClient();")
  } else {
    body.push("        HttpClient client = HttpClient.newBuilder()")
    body.push(...clientOps)
    body.push("            .build();")
  }

  let bodyPublisher = "HttpRequest.BodyPublishers.noBody()"
  let multipartBoundary: string | null = null

  if (req.bodyKind === "json" && useNativeJson && req.hasParsedJson) {
    const pretty = JSON.stringify(req.parsedJson, null, 2)
    body.push(`        String requestBody = ${javaTextBlock(pretty)};`)
    bodyPublisher = "HttpRequest.BodyPublishers.ofString(requestBody)"
  } else if (req.bodyKind === "multipart") {
    multipartBoundary = "----CurlConverterBoundary7MA4YWxkTrZu0gW"
    body.push(`        String boundary = ${javaString(multipartBoundary)};`)
    body.push("        StringBuilder multipart = new StringBuilder();")
    for (const f of req.multipartFields) {
      body.push('        multipart.append("--").append(boundary).append("\\r\\n");')
      const safeFieldName = f.name.replace(/[\r\n"]/g, "_")
      const safeFileName = (f.filename ?? "file").replace(/[\r\n"]/g, "_")
      if (f.isFile) {
        body.push(
          `        multipart.append(${javaString(`Content-Disposition: form-data; name="${safeFieldName}"; filename="${safeFileName}"\r\n`)});`,
        )
        body.push(
          `        multipart.append(${javaString(`Content-Type: ${(f.contentType ?? "application/octet-stream").replace(/[\r\n]+/g, " ")}\r\n\r\n`)});`,
        )
        body.push(
          `        // Replace with Files.readAllBytes(Path.of(${javaString(f.filePath ?? f.value)})) for binary uploads`,
        )
        body.push('        multipart.append("<file-contents>\\r\\n");')
      } else {
        if (f.contentType) {
          body.push(
            `        multipart.append(${javaString(`Content-Disposition: form-data; name="${safeFieldName}"\r\n`)});`,
          )
          body.push(
            `        multipart.append(${javaString(`Content-Type: ${f.contentType.replace(/[\r\n]+/g, " ")}\r\n\r\n`)});`,
          )
        } else {
          body.push(
            `        multipart.append(${javaString(`Content-Disposition: form-data; name="${safeFieldName}"\r\n\r\n`)});`,
          )
        }
        body.push(`        multipart.append(${javaString(f.value)}).append("\\r\\n");`)
      }
    }
    body.push('        multipart.append("--").append(boundary).append("--\\r\\n");')
    bodyPublisher = "HttpRequest.BodyPublishers.ofString(multipart.toString())"
  } else if (req.bodyKind === "raw" || req.bodyKind === "urlencoded" || req.bodyKind === "json") {
    bodyPublisher = `HttpRequest.BodyPublishers.ofString(${javaString(req.rawBody)})`
  }

  body.push("        HttpRequest.Builder requestBuilder = HttpRequest.newBuilder()")
  body.push(`            .uri(URI.create(${javaString(req.url)}))`)
  if (req.maxTimeSeconds !== null) {
    imports.add("java.time.Duration")
    body.push(
      `            .timeout(Duration.ofMillis(${Math.round(req.maxTimeSeconds * 1000)}))`,
    )
  }
  body.push(`            .method(${javaString(req.method)}, ${bodyPublisher});`)

  if (multipartBoundary) {
    body.push(
      `        requestBuilder.header("Content-Type", "multipart/form-data; boundary=" + boundary);`,
    )
  } else if (needsDefaultUrlEncodedContentType(req)) {
    body.push('        requestBuilder.header("Content-Type", "application/x-www-form-urlencoded");')
  }

  for (const h of effectiveHeaders) {
    if (multipartBoundary && h.name.toLowerCase() === "content-type") continue
    const plan = planHeaderValue(h, maskSecrets, ctx.usedEnvVars)
    body.push(`        requestBuilder.header(${javaString(h.name)}, ${javaHeaderExpr(plan)});`)
  }

  if (req.auth && !hasHeaderCaseInsensitive(effectiveHeaders, "authorization")) {
    imports.add("java.nio.charset.StandardCharsets")
    imports.add("java.util.Base64")
    if (maskSecrets && req.auth.password === "" && req.auth.username !== "") {
      ctx.usedEnvVars.add("API_TOKEN")
      body.push(
        '        String credentials = System.getenv().getOrDefault("API_TOKEN", "") + ":";',
      )
    } else if (maskSecrets) {
      ctx.usedEnvVars.add("API_PASSWORD")
      body.push(
        `        String credentials = ${javaString(`${req.auth.username}:`)} + System.getenv().getOrDefault("API_PASSWORD", "");`,
      )
    } else {
      body.push(
        `        String credentials = ${javaString(`${req.auth.username}:${req.auth.password}`)};`,
      )
    }
    body.push(
      '        String encodedAuth = Base64.getEncoder().encodeToString(credentials.getBytes(StandardCharsets.UTF_8));',
    )
    body.push('        requestBuilder.header("Authorization", "Basic " + encodedAuth);')
  }

  body.push("        HttpRequest request = requestBuilder.build();")
  body.push(
    "        HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());",
  )
  if (includeImportsAndComments) {
    body.push("        System.out.println(response.body());")
  }

  if (!includeImportsAndComments) {
    return body.map((line) => line.replace(/^ {8}/, "")).join("\n")
  }

  const out: string[] = []
  for (const imp of [...imports].sort()) {
    out.push(`import ${imp};`)
  }
  out.push("", "public class Main {")
  out.push("    public static void main(String[] args) throws Exception {")
  out.push(...body)
  out.push("    }")
  out.push("}")
  return out.join("\n")
}

function generateCSharp(req: ParsedCurlRequest, ctx: GenContext): string {
  const { useNativeJson, maskSecrets, includeImportsAndComments } = ctx.options
  const usings = new Set<string>(["System", "System.Net.Http", "System.Text"])
  const body: string[] = []
  const effectiveHeaders = getEffectiveHeadersWithCookies(req)

  // Handler options
  const handlerProps: string[] = []
  if (req.followRedirects) handlerProps.push("    AllowAutoRedirect = true,")
  if (req.insecure) {
    handlerProps.push(
      "    ServerCertificateCustomValidationCallback = HttpClientHandler.DangerousAcceptAnyServerCertificateValidator,",
    )
  }
  if (req.proxy) {
    usings.add("System.Net")
    handlerProps.push(`    Proxy = new WebProxy(${csharpString(normalizeProxyUrl(req.proxy))}),`)
    handlerProps.push("    UseProxy = true,")
  }
  if (req.compressed) {
    usings.add("System.Net")
    handlerProps.push("    AutomaticDecompression = DecompressionMethods.All,")
  }

  if (handlerProps.length > 0) {
    body.push("using var handler = new HttpClientHandler")
    body.push("{")
    body.push(...handlerProps)
    body.push("};")
    body.push("using var client = new HttpClient(handler);")
  } else {
    body.push("using var client = new HttpClient();")
  }

  if (req.maxTimeSeconds !== null) {
    body.push(`client.Timeout = TimeSpan.FromSeconds(${req.maxTimeSeconds});`)
  }

  body.push(
    `using var request = new HttpRequestMessage(new HttpMethod(${csharpString(req.method)}), ${csharpString(req.url)});`,
  )

  const contentTypeHeader = effectiveHeaders.find((h) => h.name.toLowerCase() === "content-type")
  const mediaType = (contentTypeHeader?.value.split(";")[0]?.trim() || "")

  for (const h of effectiveHeaders) {
    if (h.name.toLowerCase() === "content-type" && req.bodyKind !== "none") continue
    const plan = planHeaderValue(h, maskSecrets, ctx.usedEnvVars)
    body.push(
      `request.Headers.TryAddWithoutValidation(${csharpString(h.name)}, ${csharpHeaderExpr(plan)});`,
    )
  }

  if (req.auth && !hasHeaderCaseInsensitive(effectiveHeaders, "authorization")) {
    usings.add("System.Net.Http.Headers")
    if (maskSecrets && req.auth.password === "" && req.auth.username !== "") {
      ctx.usedEnvVars.add("API_TOKEN")
      body.push(
        'var authBytes = Encoding.UTF8.GetBytes((Environment.GetEnvironmentVariable("API_TOKEN") ?? "") + ":");',
      )
    } else if (maskSecrets) {
      ctx.usedEnvVars.add("API_PASSWORD")
      body.push(
        `var authBytes = Encoding.UTF8.GetBytes(${csharpString(`${req.auth.username}:`)} + (Environment.GetEnvironmentVariable("API_PASSWORD") ?? ""));`,
      )
    } else {
      body.push(
        `var authBytes = Encoding.UTF8.GetBytes(${csharpString(`${req.auth.username}:${req.auth.password}`)});`,
      )
    }
    body.push(
      'request.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(authBytes));',
    )
  }

  if (req.bodyKind === "json" && useNativeJson && req.hasParsedJson) {
    if (req.parsedJson !== null && typeof req.parsedJson === "object") {
      usings.add("System.Text.Json.Nodes")
      body.push(`JsonNode payload = ${csharpJsonNodeLiteral(req.parsedJson, 0)};`)
      body.push(
        `request.Content = new StringContent(payload.ToJsonString(), Encoding.UTF8, ${csharpString(mediaType || "application/json")});`,
      )
    } else {
      usings.add("System.Text.Json")
      const primExpr =
        req.parsedJson === null
          ? "JsonSerializer.Serialize<object?>(null)"
          : `JsonSerializer.Serialize(${typeof req.parsedJson === "string" ? csharpString(req.parsedJson) : String(req.parsedJson)})`
      body.push(
        `request.Content = new StringContent(${primExpr}, Encoding.UTF8, ${csharpString(mediaType || "application/json")});`,
      )
    }
  } else if (req.bodyKind === "urlencoded") {
    usings.add("System.Collections.Generic")
    body.push("request.Content = new FormUrlEncodedContent(new[]")
    body.push("{")
    for (const p of req.urlEncodedParams) {
      body.push(
        `    new KeyValuePair<string, string>(${csharpString(p.key)}, ${csharpString(p.value)}),`,
      )
    }
    body.push("});")
  } else if (req.bodyKind === "multipart") {
    body.push("var content = new MultipartFormDataContent();")
    let fileIdx = 0
    for (const f of req.multipartFields) {
      if (f.isFile) {
        usings.add("System.IO")
        fileIdx += 1
        const fileVar = fileIdx === 1 ? "fileContent" : `fileContent${fileIdx}`
        body.push(
          `var ${fileVar} = new ByteArrayContent(await File.ReadAllBytesAsync(${csharpString(f.filePath ?? f.value)}));`,
        )
        if (f.contentType) {
          usings.add("System.Net.Http.Headers")
          body.push(
            `${fileVar}.Headers.ContentType = MediaTypeHeaderValue.Parse(${csharpString(f.contentType)});`,
          )
        }
        body.push(
          `content.Add(${fileVar}, ${csharpString(f.name)}, ${csharpString(f.filename ?? "file")});`,
        )
      } else if (f.contentType) {
        body.push(
          `content.Add(new StringContent(${csharpString(f.value)}, Encoding.UTF8, ${csharpString(f.contentType)}), ${csharpString(f.name)});`,
        )
      } else {
        body.push(`content.Add(new StringContent(${csharpString(f.value)}), ${csharpString(f.name)});`)
      }
    }
    body.push("request.Content = content;")
  } else if (req.bodyKind === "raw" || (req.bodyKind === "json" && !useNativeJson)) {
    body.push(
      `request.Content = new StringContent(${csharpString(req.rawBody)}, Encoding.UTF8, ${csharpString(mediaType || "text/plain")});`,
    )
  }

  body.push("using var response = await client.SendAsync(request);")
  if (includeImportsAndComments) {
    body.push("response.EnsureSuccessStatusCode();")
    body.push("var responseBody = await response.Content.ReadAsStringAsync();")
    body.push("Console.WriteLine(responseBody);")
  }

  if (!includeImportsAndComments) {
    return body.join("\n")
  }

  const out = [...usings].sort().map((u) => `using ${u};`)
  out.push("")
  out.push(...body)
  return out.join("\n")
}

function generatePhp(req: ParsedCurlRequest, ctx: GenContext): string {
  const { useNativeJson, maskSecrets, includeImportsAndComments } = ctx.options
  const lines: string[] = []
  const effectiveHeaders = getEffectiveHeadersWithCookies(req)

  if (includeImportsAndComments) {
    lines.push("<?php")
    lines.push("")
  }

  let postFieldsExpr: string | null = null
  if (req.bodyKind === "json" && useNativeJson && req.hasParsedJson) {
    lines.push(`$payload = ${phpLiteral(req.parsedJson, 0)};`)
    lines.push("")
    postFieldsExpr = "json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)"
  } else if (req.bodyKind === "urlencoded") {
    lines.push("$formFields = [")
    for (const p of req.urlEncodedParams) {
      lines.push(`    ${phpString(p.key)} => ${phpString(p.value)},`)
    }
    lines.push("];")
    lines.push("")
    postFieldsExpr = "http_build_query($formFields)"
  } else if (req.bodyKind === "multipart") {
    lines.push("$postFields = [")
    for (const f of req.multipartFields) {
      if (f.isFile) {
        const args = [phpString(f.filePath ?? f.value)]
        args.push(phpString(f.contentType ?? "application/octet-stream"))
        args.push(phpString(f.filename ?? "file"))
        lines.push(`    ${phpString(f.name)} => new CURLFile(${args.join(", ")}),`)
      } else {
        lines.push(`    ${phpString(f.name)} => ${phpString(f.value)},`)
      }
    }
    lines.push("];")
    lines.push("")
    postFieldsExpr = "$postFields"
  } else if (req.bodyKind === "raw" || (req.bodyKind === "json" && !useNativeJson)) {
    postFieldsExpr = phpString(req.rawBody)
  }

  const filteredHeaders =
    req.bodyKind === "multipart"
      ? effectiveHeaders.filter((h) => h.name.toLowerCase() !== "content-type")
      : effectiveHeaders

  if (filteredHeaders.length > 0) {
    lines.push("$headers = [")
    for (const h of filteredHeaders) {
      const plan = planHeaderValue(h, maskSecrets, ctx.usedEnvVars)
      if (h.emptyValue) {
        lines.push(`    ${phpString(`${h.name};`)},`)
      } else if (plan.masked) {
        lines.push(`    ${phpString(`${h.name}: `)} . ${phpHeaderExpr(plan)},`)
      } else {
        lines.push(`    ${phpString(`${h.name}: ${h.value}`)},`)
      }
    }
    lines.push("];")
    lines.push("")
  }

  lines.push("$ch = curl_init();")
  lines.push("curl_setopt_array($ch, [")
  lines.push(`    CURLOPT_URL => ${phpString(req.url)},`)
  lines.push("    CURLOPT_RETURNTRANSFER => true,")
  if (req.method !== "GET") {
    lines.push(`    CURLOPT_CUSTOMREQUEST => ${phpString(req.method)},`)
  }
  if (filteredHeaders.length > 0) {
    lines.push("    CURLOPT_HTTPHEADER => $headers,")
  }
  if (postFieldsExpr) {
    lines.push(`    CURLOPT_POSTFIELDS => ${postFieldsExpr},`)
  }
  if (req.auth) {
    if (maskSecrets && req.auth.password === "" && req.auth.username !== "") {
      ctx.usedEnvVars.add("API_TOKEN")
      lines.push("    CURLOPT_USERPWD => (getenv('API_TOKEN') ?: '') . ':',")
    } else if (maskSecrets) {
      ctx.usedEnvVars.add("API_PASSWORD")
      lines.push(
        `    CURLOPT_USERPWD => ${phpString(`${req.auth.username}:`)} . (getenv('API_PASSWORD') ?: ''),`,
      )
    } else {
      lines.push(
        `    CURLOPT_USERPWD => ${phpString(`${req.auth.username}:${req.auth.password}`)},`,
      )
    }
  }
  if (req.followRedirects) lines.push("    CURLOPT_FOLLOWLOCATION => true,")
  if (req.compressed) lines.push("    CURLOPT_ENCODING => '',")
  if (req.insecure) {
    lines.push("    CURLOPT_SSL_VERIFYPEER => false,")
    lines.push("    CURLOPT_SSL_VERIFYHOST => 0,")
  }
  if (req.maxTimeSeconds !== null) {
    lines.push(`    CURLOPT_TIMEOUT_MS => ${Math.round(req.maxTimeSeconds * 1000)},`)
  }
  if (req.connectTimeoutSeconds !== null) {
    lines.push(`    CURLOPT_CONNECTTIMEOUT_MS => ${Math.round(req.connectTimeoutSeconds * 1000)},`)
  }
  if (req.proxy) {
    lines.push(`    CURLOPT_PROXY => ${phpString(normalizeProxyUrl(req.proxy))},`)
  }
  lines.push("]);")
  lines.push("")
  lines.push("$response = curl_exec($ch);")
  if (includeImportsAndComments) {
    lines.push("if ($response === false) {")
    lines.push("    throw new RuntimeException('cURL error: ' . curl_error($ch));")
    lines.push("}")
    lines.push("curl_close($ch);")
    lines.push("echo $response;")
  } else {
    lines.push("curl_close($ch);")
  }
  return lines.join("\n")
}

function generateRuby(req: ParsedCurlRequest, ctx: GenContext): string {
  const { useNativeJson, maskSecrets, includeImportsAndComments } = ctx.options
  const requires = new Set<string>(["net/http", "uri"])
  const body: string[] = []
  const effectiveHeaders = getEffectiveHeadersWithCookies(req)

  body.push(`uri = URI.parse(${rubyString(req.url)})`)

  if (req.proxy) {
    body.push(`proxy = URI.parse(${rubyString(normalizeProxyUrl(req.proxy))})`)
    body.push("http = Net::HTTP.new(uri.host, uri.port, proxy.host, proxy.port, proxy.user, proxy.password)")
  } else {
    body.push("http = Net::HTTP.new(uri.host, uri.port)")
  }

  body.push('http.use_ssl = uri.scheme == "https"')
  if (req.insecure) {
    requires.add("openssl")
    body.push("http.verify_mode = OpenSSL::SSL::VERIFY_NONE")
  }
  if (req.maxTimeSeconds !== null) body.push(`http.read_timeout = ${req.maxTimeSeconds}`)
  if (req.connectTimeoutSeconds !== null) {
    body.push(`http.open_timeout = ${req.connectTimeoutSeconds}`)
  }
  body.push("")

  const methodClassMap: Record<string, string> = {
    GET: "Net::HTTP::Get",
    POST: "Net::HTTP::Post",
    PUT: "Net::HTTP::Put",
    PATCH: "Net::HTTP::Patch",
    DELETE: "Net::HTTP::Delete",
    HEAD: "Net::HTTP::Head",
    OPTIONS: "Net::HTTP::Options",
  }
  const cls = methodClassMap[req.method]
  if (cls) {
    body.push(`request = ${cls}.new(uri.request_uri)`)
  } else {
    body.push(
      `request = Net::HTTPGenericRequest.new(${rubyString(req.method)}, ${req.bodyKind !== "none"}, true, uri.request_uri)`,
    )
  }

  const filteredHeaders =
    req.bodyKind === "multipart"
      ? effectiveHeaders.filter((h) => h.name.toLowerCase() !== "content-type")
      : effectiveHeaders

  for (const h of filteredHeaders) {
    const plan = planHeaderValue(h, maskSecrets, ctx.usedEnvVars)
    body.push(`request[${rubyString(h.name)}] = ${rubyHeaderExpr(plan)}`)
  }

  if (req.auth) {
    if (maskSecrets && req.auth.password === "" && req.auth.username !== "") {
      ctx.usedEnvVars.add("API_TOKEN")
      body.push('request.basic_auth(ENV.fetch("API_TOKEN", ""), "")')
    } else if (maskSecrets) {
      ctx.usedEnvVars.add("API_PASSWORD")
      body.push(
        `request.basic_auth(${rubyString(req.auth.username)}, ENV.fetch("API_PASSWORD", ""))`,
      )
    } else {
      body.push(
        `request.basic_auth(${rubyString(req.auth.username)}, ${rubyString(req.auth.password)})`,
      )
    }
  }

  if (req.bodyKind === "json" && useNativeJson && req.hasParsedJson) {
    requires.add("json")
    body.push(`payload = ${rubyLiteral(req.parsedJson, 0)}`)
    body.push("request.body = JSON.generate(payload)")
  } else if (req.bodyKind === "urlencoded") {
    body.push("request.set_form_data([")
    for (const p of req.urlEncodedParams) {
      body.push(`  [${rubyString(p.key)}, ${rubyString(p.value)}],`)
    }
    body.push("])")
  } else if (req.bodyKind === "multipart") {
    body.push("request.set_form([")
    for (const f of req.multipartFields) {
      if (f.isFile) {
        const opts: string[] = []
        if (f.filename) opts.push(`filename: ${rubyString(f.filename)}`)
        if (f.contentType) opts.push(`content_type: ${rubyString(f.contentType)}`)
        body.push(
          `  [${rubyString(f.name)}, File.open(${rubyString(f.filePath ?? f.value)})${opts.length ? `, { ${opts.join(", ")} }` : ""}],`,
        )
      } else {
        body.push(`  [${rubyString(f.name)}, ${rubyString(f.value)}],`)
      }
    }
    body.push('], "multipart/form-data")')
  } else if (req.bodyKind === "raw" || (req.bodyKind === "json" && !useNativeJson)) {
    body.push(`request.body = ${rubyString(req.rawBody)}`)
  }

  body.push("")
  body.push("response = http.request(request)")
  if (includeImportsAndComments) {
    body.push("puts response.body")
  }

  if (!includeImportsAndComments) {
    return body.join("\n")
  }

  const out = [...requires].sort().map((r) => `require "${r}"`)
  out.push("")
  out.push(...body)
  return out.join("\n")
}

function generateRawHttp(req: ParsedCurlRequest, ctx: GenContext): string {
  const { useNativeJson, maskSecrets, includeImportsAndComments } = ctx.options
  const parsed = new URL(req.url)
  const requestTarget = `${parsed.pathname}${parsed.search}` || "/"
  const lines: string[] = []
  const effectiveHeaders = getEffectiveHeadersWithCookies(req)

  if (includeImportsAndComments) {
    lines.push(`### ${req.method} ${req.baseUrl}`)
  }

  lines.push(`${req.method} ${requestTarget} HTTP/1.1`)
  if (!hasHeaderCaseInsensitive(effectiveHeaders, "host")) {
    lines.push(`Host: ${parsed.host}`)
  }

  const sanitizeHeader = (v: string) => v.replace(/[\r\n]+/g, " ")
  let multipartBoundary: string | null = null
  if (req.bodyKind === "multipart") {
    multipartBoundary = "----CurlConverterBoundary7MA4YWxkTrZu0gW"
    lines.push(`Content-Type: multipart/form-data; boundary=${multipartBoundary}`)
  } else if (needsDefaultUrlEncodedContentType(req)) {
    lines.push("Content-Type: application/x-www-form-urlencoded")
  }

  for (const h of effectiveHeaders) {
    if (multipartBoundary && h.name.toLowerCase() === "content-type") continue
    const plan = planHeaderValue(h, maskSecrets, ctx.usedEnvVars)
    if (plan.masked && plan.envVar) {
      lines.push(`${sanitizeHeader(h.name)}: ${plan.prefix ?? ""}{{${plan.envVar}}}`)
    } else {
      lines.push(`${sanitizeHeader(h.name)}: ${sanitizeHeader(h.value)}`)
    }
  }

  if (req.auth && !hasHeaderCaseInsensitive(effectiveHeaders, "authorization")) {
    if (maskSecrets) {
      ctx.usedEnvVars.add("API_BASIC_AUTH")
      lines.push("Authorization: Basic {{API_BASIC_AUTH}}")
    } else {
      lines.push(
        `Authorization: Basic ${base64EncodeUtf8(`${req.auth.username}:${req.auth.password}`)}`,
      )
    }
  }

  if (req.bodyKind === "json" && useNativeJson && req.hasParsedJson) {
    lines.push("")
    lines.push(JSON.stringify(req.parsedJson, null, 2))
  } else if (req.bodyKind === "multipart" && multipartBoundary) {
    lines.push("")
    for (const f of req.multipartFields) {
      const safeName = sanitizeHeader(f.name).replace(/"/g, "_")
      const safeFilename = sanitizeHeader(f.filename ?? "file").replace(/"/g, "_")
      lines.push(`--${multipartBoundary}`)
      if (f.isFile) {
        lines.push(
          `Content-Disposition: form-data; name="${safeName}"; filename="${safeFilename}"`,
        )
        lines.push(`Content-Type: ${sanitizeHeader(f.contentType ?? "application/octet-stream")}`)
        lines.push("")
        lines.push(`< ${sanitizeHeader(f.filePath ?? f.value)}`)
      } else {
        lines.push(`Content-Disposition: form-data; name="${safeName}"`)
        if (f.contentType) lines.push(`Content-Type: ${sanitizeHeader(f.contentType)}`)
        lines.push("")
        lines.push(f.value)
      }
    }
    lines.push(`--${multipartBoundary}--`)
  } else if (req.bodyKind !== "none") {
    lines.push("")
    lines.push(req.rawBody)
  }

  return lines.join("\n")
}

function generateHttpie(req: ParsedCurlRequest, ctx: GenContext): string {
  const { useNativeJson, maskSecrets, includeImportsAndComments } = ctx.options
  const effectiveHeaders = getEffectiveHeadersWithCookies(req)
  const parts: string[] = []
  let prefixStdin = ""

  // Body handling
  const itemArgs: string[] = []
  const flags: string[] = []

  if (req.followRedirects) flags.push("--follow")
  if (req.insecure) flags.push("--verify=no")
  if (req.maxTimeSeconds !== null) flags.push(`--timeout=${req.maxTimeSeconds}`)
  if (req.proxy) {
    const targetScheme = new URL(req.url).protocol.replace(/:$/, "")
    flags.push(`--proxy=${shellSingleQuote(`${targetScheme}:${normalizeProxyUrl(req.proxy)}`)}`)
  }

  if (req.auth) {
    if (maskSecrets && req.auth.password === "" && req.auth.username !== "") {
      ctx.usedEnvVars.add("API_TOKEN")
      flags.push('-a "$API_TOKEN:"')
    } else if (maskSecrets) {
      ctx.usedEnvVars.add("API_PASSWORD")
      flags.push(`-a "${req.auth.username.replace(/(["\\$`])/g, "\\$1")}:$API_PASSWORD"`)
    } else {
      flags.push(`-a ${shellSingleQuote(`${req.auth.username}:${req.auth.password}`)}`)
    }
  }

  if (req.bodyKind === "urlencoded") {
    flags.push("--form")
    for (const p of req.urlEncodedParams) {
      itemArgs.push(shellSingleQuote(`${p.key}=${p.value}`))
    }
  } else if (req.bodyKind === "multipart") {
    flags.push("--multipart")
    for (const f of req.multipartFields) {
      if (f.isFile) {
        const typeSuffix = f.contentType ? `;type=${f.contentType}` : ""
        itemArgs.push(shellSingleQuote(`${f.name}@${f.filePath ?? f.value}${typeSuffix}`))
      } else {
        itemArgs.push(shellSingleQuote(`${f.name}=${f.value}`))
      }
    }
  } else if (
    req.bodyKind === "json" &&
    useNativeJson &&
    req.hasParsedJson &&
    req.parsedJson !== null &&
    typeof req.parsedJson === "object" &&
    !Array.isArray(req.parsedJson) &&
    Object.keys(req.parsedJson as Record<string, unknown>).length > 0 &&
    Object.keys(req.parsedJson as Record<string, unknown>).every((k) =>
      /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(k),
    )
  ) {
    for (const [k, v] of Object.entries(req.parsedJson as Record<string, unknown>)) {
      if (typeof v === "string") {
        itemArgs.push(shellSingleQuote(`${k}=${v}`))
      } else {
        itemArgs.push(shellSingleQuote(`${k}:=${JSON.stringify(v)}`))
      }
    }
  } else if (req.bodyKind !== "none") {
    prefixStdin = `printf '%s' ${shellSingleQuote(req.rawBody)} | `
  }

  // Headers
  for (const h of effectiveHeaders) {
    if (req.bodyKind === "multipart" && h.name.toLowerCase() === "content-type") continue
    const plan = planHeaderValue(h, maskSecrets, ctx.usedEnvVars)
    if (plan.masked && plan.envVar) {
      const safeName = h.name.replace(/(["\\$`])/g, "\\$1")
      itemArgs.push(`"${safeName}:${plan.prefix ?? ""}$${plan.envVar}"`)
    } else if (h.emptyValue) {
      itemArgs.push(shellSingleQuote(`${h.name};`))
    } else {
      itemArgs.push(shellSingleQuote(`${h.name}:${h.value}`))
    }
  }

  const headCmd = `${prefixStdin}http ${[...flags, req.method, shellSingleQuote(req.url)].join(" ")}`
  parts.push(headCmd)
  for (const item of itemArgs) {
    parts.push(`  ${item}`)
  }

  const cmd = parts.join(" \\\n")
  if (includeImportsAndComments) {
    return `# HTTPie CLI\n${cmd}`
  }
  return cmd
}

const LANGUAGE_META: Record<
  TargetLanguage,
  { extension: string; baseName: string }
> = {
  "javascript-fetch": { extension: ".js", baseName: "request" },
  "typescript-fetch": { extension: ".ts", baseName: "request" },
  "javascript-axios": { extension: ".js", baseName: "request-axios" },
  "python-requests": { extension: ".py", baseName: "request" },
  "python-httpx": { extension: ".py", baseName: "request_httpx" },
  "go-http": { extension: ".go", baseName: "main" },
  "rust-reqwest": { extension: ".rs", baseName: "main" },
  "java-httpclient": { extension: ".java", baseName: "Main" },
  "csharp-httpclient": { extension: ".cs", baseName: "Program" },
  "php-curl": { extension: ".php", baseName: "request" },
  "ruby-net-http": { extension: ".rb", baseName: "request" },
  "http-raw": { extension: ".http", baseName: "request" },
}

export function generateCodeFromRequest(
  request: ParsedCurlRequest,
  options: Partial<CurlGeneratorOptions> = {},
): { code: string; summary: GeneratedCodeSummary } {
  const merged: CurlGeneratorOptions = { ...DEFAULT_GENERATOR_OPTIONS, ...options }
  const usedEnvVars = new Set<string>()
  const ctx: GenContext = { options: merged, usedEnvVars }

  let code: string
  switch (merged.language) {
    case "javascript-fetch":
      code = generateFetch(request, ctx, false)
      break
    case "typescript-fetch":
      code = generateFetch(request, ctx, true)
      break
    case "javascript-axios":
      code = generateAxios(request, ctx)
      break
    case "python-requests":
      code = generatePython(request, ctx, "requests")
      break
    case "python-httpx":
      code = generatePython(request, ctx, "httpx")
      break
    case "go-http":
      code = generateGo(request, ctx)
      break
    case "rust-reqwest":
      code = generateRust(request, ctx)
      break
    case "java-httpclient":
      code = generateJava(request, ctx)
      break
    case "csharp-httpclient":
      code = generateCSharp(request, ctx)
      break
    case "php-curl":
      code = generatePhp(request, ctx)
      break
    case "ruby-net-http":
      code = generateRuby(request, ctx)
      break
    case "http-raw":
      code =
        merged.httpRawStyle === "httpie"
          ? generateHttpie(request, ctx)
          : generateRawHttp(request, ctx)
      break
  }

  const meta = LANGUAGE_META[merged.language]
  const extension =
    merged.language === "http-raw" && merged.httpRawStyle === "httpie" ? ".sh" : meta.extension
  const filename = `${meta.baseName}${extension}`
  const lineCount = code.length === 0 ? 0 : code.split("\n").length

  return {
    code,
    summary: {
      language: merged.language,
      extension,
      filename,
      lineCount,
      maskedEnvVars: [...usedEnvVars].sort(),
    },
  }
}

export function convertCurlCommand(
  input: string,
  options: Partial<CurlGeneratorOptions> = {},
): ConvertCurlResult {
  const merged: CurlGeneratorOptions = { ...DEFAULT_GENERATOR_OPTIONS, ...options }
  const parsed = parseCurl(input, merged.shellMode)
  if (!parsed.ok) {
    return { ok: false, error: parsed.error }
  }
  const { code, summary } = generateCodeFromRequest(parsed.request, merged)
  return {
    ok: true,
    request: parsed.request,
    code,
    summary,
  }
}
