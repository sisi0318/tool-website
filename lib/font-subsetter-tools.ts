import { Unzlib } from "fflate"
import * as opentype from "opentype.js"

export const FONT_SUBSETTER_ASSET_VERSION = "1.6.4-0.3.2"
export const HB_SUBSET_WASM_PATH = `/font-subsetter/${FONT_SUBSETTER_ASSET_VERSION}/hb-subset.wasm`
export const WOFF2_CODEC_WASM_PATH = `/font-subsetter/${FONT_SUBSETTER_ASSET_VERSION}/woff2-codec.wasm`

export const FONT_SUBSETTER_LIMITS = {
  maxInputBytes: 60 * 1024 * 1024,
  maxDecompressedBytes: 60 * 1024 * 1024,
  maxOutputBytes: 60 * 1024 * 1024,
  maxCustomTextChars: 500_000,
  maxUnicodeCodepoints: 131_072,
  workerTimeoutMs: 60_000,
  glyphPageSize: 48,
} as const

export type FontContainerFormat = "ttf" | "otf" | "woff" | "woff2"
export type FontOutlineFormat = "truetype" | "cff"
export type SubsetTargetFormat = "woff2" | "ttf" | "otf"
export type LayoutFeaturePolicy = "default" | "all" | "none"
export type FontDisplayValue = "swap" | "block" | "fallback" | "optional" | "auto"
export type FontStyleValue = "normal" | "italic" | "oblique"

export type FontSubsetterErrorCode =
  | "fileEmpty"
  | "fileTooLarge"
  | "unsupportedFormat"
  | "invalidMime"
  | "corruptFont"
  | "collectionUnsupported"
  | "emptySelection"
  | "noMatchedGlyphs"
  | "incompatibleOutlineFormat"
  | "outputTooLarge"
  | "wasmLoadFailed"
  | "subsetFailed"
  | "convertFailed"
  | "cancelled"
  | "timeout"

export class FontSubsetterError extends Error {
  readonly code: FontSubsetterErrorCode
  readonly detail: string

  constructor(code: FontSubsetterErrorCode, detail = "") {
    super(detail ? `${code}: ${detail}` : code)
    this.name = "FontSubsetterError"
    this.code = code
    this.detail = detail
  }
}

export function serializeFontWorkerError(code: FontSubsetterErrorCode, detail = ""): string {
  return JSON.stringify({ __fontWorkerError: true, code, detail })
}

export function parseFontWorkerError(message: string): FontSubsetterError | null {
  if (!message || !message.startsWith("{")) return null
  try {
    const parsed = JSON.parse(message) as {
      __fontWorkerError?: boolean
      code?: FontSubsetterErrorCode
      detail?: string
    }
    if (parsed.__fontWorkerError && typeof parsed.code === "string") {
      return new FontSubsetterError(parsed.code, typeof parsed.detail === "string" ? parsed.detail : "")
    }
  } catch {
    return null
  }
  return null
}

const ALLOWED_FONT_EXTENSIONS = new Set([".ttf", ".otf", ".woff", ".woff2"])

export const ALLOWED_FONT_MIMES = new Set([
  "font/ttf",
  "font/otf",
  "font/woff",
  "font/woff2",
  "font/sfnt",
  "application/font-woff",
  "application/font-woff2",
  "application/x-font-ttf",
  "application/x-font-truetype",
  "application/x-font-opentype",
  "application/vnd.ms-opentype",
  "application/font-sfnt",
])

const MIME_TO_EXTENSION: Record<string, string> = {
  "font/woff2": ".woff2",
  "application/font-woff2": ".woff2",
  "font/woff": ".woff",
  "application/font-woff": ".woff",
  "font/otf": ".otf",
  "application/x-font-opentype": ".otf",
  "application/vnd.ms-opentype": ".otf",
  "font/ttf": ".ttf",
  "application/x-font-ttf": ".ttf",
  "application/x-font-truetype": ".ttf",
  "font/sfnt": ".ttf",
  "application/font-sfnt": ".ttf",
}

function normalizeMime(raw: string | undefined): string {
  return (raw ?? "").split(";")[0]?.trim().toLowerCase() ?? ""
}

function getLowerExtension(name: string): string {
  const clean = name.trim().toLowerCase()
  const dot = clean.lastIndexOf(".")
  return dot >= 0 ? clean.slice(dot) : ""
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B"
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function formatSizeDeltaPercent(beforeBytes: number, afterBytes: number): string {
  if (!Number.isFinite(beforeBytes) || beforeBytes <= 0) return "0.0%"
  const delta = ((afterBytes - beforeBytes) / beforeBytes) * 100
  const rounded = Math.abs(delta) < 0.05 ? 0 : delta
  const sign = rounded > 0 ? "+" : ""
  return `${sign}${rounded.toFixed(1)}%`
}

/**
 * Detect font container format strictly from the 4-byte magic signature.
 * - TTF: 0x00010000 or 'true' (0x74727565)
 * - OTF (CFF): 'OTTO' (0x4F54544F)
 * - WOFF1: 'wOFF' (0x774F4646)
 * - WOFF2: 'wOF2' (0x774F4632)
 * - TTC/OTC: 'ttcf' (0x74746366) -> explicitly rejected as collectionUnsupported
 */
export function detectFontMagicFormat(bytes: Uint8Array): FontContainerFormat | null {
  if (bytes.byteLength < 4) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const magic = view.getUint32(0, false)
  if (magic === 0x00010000 || magic === 0x74727565) return "ttf"
  if (magic === 0x4f54544f) return "otf"
  if (magic === 0x774f4646) return "woff"
  if (magic === 0x774f4632) return "woff2"
  return null
}

export function isFontCollectionHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return view.getUint32(0, false) === 0x74746366 // 'ttcf'
}

export function detectSfntOutlineFormat(sfntBytes: Uint8Array): FontOutlineFormat | null {
  if (sfntBytes.byteLength < 4) return null
  const view = new DataView(sfntBytes.buffer, sfntBytes.byteOffset, sfntBytes.byteLength)
  const magic = view.getUint32(0, false)
  if (magic === 0x00010000 || magic === 0x74727565) return "truetype"
  if (magic === 0x4f54544f) return "cff"
  return null
}

/**
 * Strict file metadata & MIME validation before touching current state.
 * Rejects disguised non-font MIME types (e.g., text/html, application/pdf, image/png)
 * even when the filename ends in .ttf / .woff2.
 */
export function validateFontFile(file: Pick<File, "name" | "size" | "type">): void {
  if (file.size <= 0) {
    throw new FontSubsetterError("fileEmpty")
  }
  if (file.size > FONT_SUBSETTER_LIMITS.maxInputBytes) {
    throw new FontSubsetterError(
      "fileTooLarge",
      formatByteSize(file.size),
    )
  }

  const mime = normalizeMime(file.type)
  const ext = getLowerExtension(file.name)

  if (mime !== "" && mime !== "application/octet-stream") {
    if (!ALLOWED_FONT_MIMES.has(mime)) {
      throw new FontSubsetterError("invalidMime", mime)
    }
    return
  }

  if (!ALLOWED_FONT_EXTENSIONS.has(ext)) {
    throw new FontSubsetterError("unsupportedFormat", ext || file.name)
  }
}

export function validateFontBytes(bytes: Uint8Array): FontContainerFormat {
  if (bytes.byteLength <= 0) {
    throw new FontSubsetterError("fileEmpty")
  }
  if (bytes.byteLength > FONT_SUBSETTER_LIMITS.maxInputBytes) {
    throw new FontSubsetterError("fileTooLarge", formatByteSize(bytes.byteLength))
  }
  if (isFontCollectionHeader(bytes)) {
    throw new FontSubsetterError("collectionUnsupported", "TTC/OTC")
  }
  const format = detectFontMagicFormat(bytes)
  if (!format) {
    throw new FontSubsetterError("unsupportedFormat")
  }
  return format
}

/**
 * Safely unwrap incoming cross-tool file transfer.
 * For raw non-File Blobs, strictly enforces size + verified font MIME whitelist
 * and never forges an extension for empty/generic/non-font Blobs.
 */
export function unwrapIncomingFontFile(value: unknown): File | null {
  if (typeof File !== "undefined" && value instanceof File) {
    try {
      validateFontFile(value)
      return value
    } catch {
      return null
    }
  }
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    if (value.size <= 0 || value.size > FONT_SUBSETTER_LIMITS.maxInputBytes) {
      return null
    }
    const mime = normalizeMime(value.type)
    if (!mime || !ALLOWED_FONT_MIMES.has(mime)) {
      return null
    }
    const ext = MIME_TO_EXTENSION[mime]
    if (!ext) return null
    return new File([value], `incoming-font${ext}`, { type: mime })
  }
  return null
}

/**
 * Bounded pure-TS WOFF 1.0 (wOFF) to SFNT decompressor.
 * Uses streaming fflate Unzlib with immediate throw on output limit overflow
 * to defend against decompression bombs.
 */
function decompressZlibBounded(
  compressed: Uint8Array,
  expectedLength: number,
  maxBudget: number,
): Uint8Array<ArrayBuffer> {
  if (expectedLength > maxBudget) {
    throw new FontSubsetterError("outputTooLarge", formatByteSize(expectedLength))
  }
  const chunks: Uint8Array[] = []
  let total = 0
  let streamError: FontSubsetterError | null = null

  const unzlib = new Unzlib((chunk) => {
    total += chunk.byteLength
    if (total > expectedLength || total > maxBudget) {
      streamError = new FontSubsetterError("outputTooLarge", formatByteSize(total))
      throw streamError
    }
    chunks.push(chunk.slice())
  })

  try {
    const chunkSize = 64 * 1024
    for (let offset = 0; offset < compressed.byteLength; offset += chunkSize) {
      const end = Math.min(offset + chunkSize, compressed.byteLength)
      const isFinal = end === compressed.byteLength
      unzlib.push(compressed.subarray(offset, end), isFinal)
    }
  } catch (err) {
    if (streamError) throw streamError
    if (err instanceof FontSubsetterError) throw err
    throw new FontSubsetterError(
      "corruptFont",
      err instanceof Error ? err.message : "Invalid WOFF zlib stream",
    )
  }

  if (streamError) throw streamError
  if (total !== expectedLength) {
    throw new FontSubsetterError(
      "corruptFont",
      `WOFF table length mismatch (${total} != ${expectedLength})`,
    )
  }

  const out = new Uint8Array(new ArrayBuffer(total))
  let pos = 0
  for (const chunk of chunks) {
    out.set(chunk, pos)
    pos += chunk.byteLength
  }
  return out
}

export function decompressWoff1ToSfnt(
  woffBytes: Uint8Array,
  maxOutputBytes: number = FONT_SUBSETTER_LIMITS.maxDecompressedBytes,
): Uint8Array<ArrayBuffer> {
  if (woffBytes.byteLength < 44) {
    throw new FontSubsetterError("corruptFont", "Truncated WOFF header")
  }
  const view = new DataView(woffBytes.buffer, woffBytes.byteOffset, woffBytes.byteLength)
  const signature = view.getUint32(0, false)
  if (signature !== 0x774f4646) {
    throw new FontSubsetterError("unsupportedFormat", "Expected wOFF signature")
  }

  const flavor = view.getUint32(4, false)
  if (flavor === 0x74746366) {
    throw new FontSubsetterError("collectionUnsupported", "WOFF collection")
  }
  if (flavor !== 0x00010000 && flavor !== 0x74727565 && flavor !== 0x4f54544f) {
    throw new FontSubsetterError("corruptFont", "Unsupported WOFF SFNT flavor")
  }

  const declaredLength = view.getUint32(8, false)
  const numTables = view.getUint16(12, false)
  const reserved = view.getUint16(14, false)
  const totalSfntSize = view.getUint32(16, false)

  if (reserved !== 0 || numTables === 0 || declaredLength > woffBytes.byteLength) {
    throw new FontSubsetterError("corruptFont", "Invalid WOFF header fields")
  }
  const dirEnd = 44 + numTables * 20
  if (dirEnd > woffBytes.byteLength) {
    throw new FontSubsetterError("corruptFont", "Truncated WOFF table directory")
  }
  if (totalSfntSize === 0 || totalSfntSize > maxOutputBytes) {
    throw new FontSubsetterError("outputTooLarge", formatByteSize(totalSfntSize))
  }

  interface WoffTableRecord {
    tag: number
    offset: number
    compLength: number
    origLength: number
    origChecksum: number
  }

  const tables: WoffTableRecord[] = []
  let computedSfntSize = 12 + numTables * 16
  for (let i = 0; i < numTables; i++) {
    const base = 44 + i * 20
    const tag = view.getUint32(base, false)
    const offset = view.getUint32(base + 4, false)
    const compLength = view.getUint32(base + 8, false)
    const origLength = view.getUint32(base + 12, false)
    const origChecksum = view.getUint32(base + 16, false)

    if (
      offset < dirEnd ||
      offset > woffBytes.byteLength ||
      compLength > woffBytes.byteLength - offset ||
      compLength > origLength
    ) {
      throw new FontSubsetterError("corruptFont", "Invalid WOFF table bounds")
    }
    const paddedOrig = (origLength + 3) & ~3
    computedSfntSize += paddedOrig
    if (computedSfntSize > maxOutputBytes) {
      throw new FontSubsetterError("outputTooLarge", formatByteSize(computedSfntSize))
    }
    tables.push({ tag, offset, compLength, origLength, origChecksum })
  }

  tables.sort((a, b) => a.tag - b.tag)

  const out = new Uint8Array(new ArrayBuffer(computedSfntSize))
  const outView = new DataView(out.buffer)

  // SFNT offset table header
  let maxPower2 = 1
  let entrySelector = 0
  while (maxPower2 * 2 <= numTables) {
    maxPower2 *= 2
    entrySelector += 1
  }
  const searchRange = maxPower2 * 16
  const rangeShift = numTables * 16 - searchRange

  outView.setUint32(0, flavor, false)
  outView.setUint16(4, numTables, false)
  outView.setUint16(6, searchRange, false)
  outView.setUint16(8, entrySelector, false)
  outView.setUint16(10, rangeShift, false)

  let dataCursor = 12 + numTables * 16
  let remainingBudget = maxOutputBytes - dataCursor

  for (let i = 0; i < tables.length; i++) {
    const t = tables[i]
    const rawSlice = woffBytes.subarray(t.offset, t.offset + t.compLength)
    const tableBytes =
      t.compLength === t.origLength
        ? rawSlice
        : decompressZlibBounded(rawSlice, t.origLength, remainingBudget)

    if (tableBytes.byteLength > remainingBudget) {
      throw new FontSubsetterError("outputTooLarge", formatByteSize(dataCursor + tableBytes.byteLength))
    }

    const paddedLen = (t.origLength + 3) & ~3
    out.set(tableBytes, dataCursor)

    const dirPos = 12 + i * 16
    outView.setUint32(dirPos, t.tag, false)
    outView.setUint32(dirPos + 4, t.origChecksum, false)
    outView.setUint32(dirPos + 8, dataCursor, false)
    outView.setUint32(dirPos + 12, t.origLength, false)

    dataCursor += paddedLen
    remainingBudget -= paddedLen
  }

  return out
}

// ============================================================================
// Unicode Range Parsing, Presets & CSS unicode-range Compression
// ============================================================================

export type CharacterPresetId =
  | "ascii"
  | "latin1"
  | "numbersCurrency"
  | "cjkPunctuation"
  | "cjk3500"

const NUMBERS_CURRENCY_STRING = "0123456789+-.,%:/()[]{}#$€£¥¢₹₩₽₿‰°±×÷=~"
const CJK_PUNCTUATION_STRING = "，。、；：？！“”‘’（）【】《》—…·「」『』〈〉〔〕～￥"

export function getSyncPresetCodepoints(
  preset: Exclude<CharacterPresetId, "cjk3500">,
): number[] {
  const out: number[] = []
  if (preset === "ascii") {
    for (let cp = 0x0020; cp <= 0x007e; cp++) out.push(cp)
    return out
  }
  if (preset === "latin1") {
    for (let cp = 0x00a0; cp <= 0x00ff; cp++) out.push(cp)
    return out
  }
  if (preset === "numbersCurrency") {
    return extractCodepointsFromText(NUMBERS_CURRENCY_STRING)
  }
  return extractCodepointsFromText(CJK_PUNCTUATION_STRING)
}

export function extractCodepointsFromText(text: string): number[] {
  const limited =
    text.length > FONT_SUBSETTER_LIMITS.maxCustomTextChars
      ? text.slice(0, FONT_SUBSETTER_LIMITS.maxCustomTextChars)
      : text
  const set = new Set<number>()
  for (const ch of limited) {
    const cp = ch.codePointAt(0)
    if (cp !== undefined) {
      set.add(cp)
    }
  }
  return Array.from(set).sort((a, b) => a - b)
}

export interface ParsedUnicodeRangesResult {
  codepoints: number[]
  invalidTokens: string[]
  truncated: boolean
}

const SINGLE_HEX_RE = /^(?:u\+|0x)?([0-9a-f]{1,6})$/i
const RANGE_HEX_RE = /^(?:u\+|0x)?([0-9a-f]{1,6})\s*[-–]\s*(?:u\+|0x)?([0-9a-f]{1,6})$/i
const WILDCARD_HEX_RE = /^u\+([0-9a-f]{0,5}\?{1,6})$/i

export function parseUnicodeRangesInput(
  raw: string,
  maxCodepoints: number = FONT_SUBSETTER_LIMITS.maxUnicodeCodepoints,
): ParsedUnicodeRangesResult {
  const tokens = raw
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean)

  const set = new Set<number>()
  const invalidTokens: string[] = []
  let truncated = false

  for (const token of tokens) {
    const wildcardMatch = WILDCARD_HEX_RE.exec(token)
    if (wildcardMatch) {
      const body = wildcardMatch[1]
      if (body.length > 6 || !/^[0-9a-f]*\?+$/i.test(body)) {
        invalidTokens.push(token)
        continue
      }
      const start = Number.parseInt(body.replace(/\?/g, "0"), 16)
      const end = Math.min(0x10ffff, Number.parseInt(body.replace(/\?/g, "F"), 16))
      if (start > 0x10ffff || start > end) {
        invalidTokens.push(token)
        continue
      }
      for (let cp = start; cp <= end; cp++) {
        if (set.size >= maxCodepoints) {
          truncated = true
          break
        }
        set.add(cp)
      }
      continue
    }

    const rangeMatch = RANGE_HEX_RE.exec(token)
    if (rangeMatch) {
      const start = Number.parseInt(rangeMatch[1], 16)
      const end = Number.parseInt(rangeMatch[2], 16)
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < 0 ||
        end > 0x10ffff ||
        start > end
      ) {
        invalidTokens.push(token)
        continue
      }
      for (let cp = start; cp <= end; cp++) {
        if (set.size >= maxCodepoints) {
          truncated = true
          break
        }
        set.add(cp)
      }
      continue
    }

    const singleMatch = SINGLE_HEX_RE.exec(token)
    if (singleMatch) {
      const cp = Number.parseInt(singleMatch[1], 16)
      if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff) {
        invalidTokens.push(token)
        continue
      }
      if (set.size < maxCodepoints) {
        set.add(cp)
      } else {
        truncated = true
      }
      continue
    }

    invalidTokens.push(token)
  }

  return {
    codepoints: Array.from(set).sort((a, b) => a - b),
    invalidTokens,
    truncated,
  }
}

export function formatCodepointHex(cp: number): string {
  return cp.toString(16).toUpperCase().padStart(4, "0")
}

export function formatUnicodeRangeCss(codepoints: readonly number[]): string {
  const valid = Array.from(
    new Set(codepoints.filter((cp) => Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff)),
  ).sort((a, b) => a - b)

  if (valid.length === 0) return ""

  const ranges: string[] = []
  let start = valid[0]
  let prev = valid[0]

  for (let i = 1; i < valid.length; i++) {
    const curr = valid[i]
    if (curr === prev + 1) {
      prev = curr
    } else {
      ranges.push(
        start === prev
          ? `U+${formatCodepointHex(start)}`
          : `U+${formatCodepointHex(start)}-${formatCodepointHex(prev)}`,
      )
      start = curr
      prev = curr
    }
  }

  ranges.push(
    start === prev
      ? `U+${formatCodepointHex(start)}`
      : `U+${formatCodepointHex(start)}-${formatCodepointHex(prev)}`,
  )

  return ranges.join(", ")
}

export function mergeCodepointLists(...lists: ReadonlyArray<readonly number[]>): number[] {
  const merged = new Set<number>()
  for (const list of lists) {
    for (const cp of list) {
      if (Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff) {
        merged.add(cp)
      }
    }
  }
  return Array.from(merged).sort((a, b) => a - b)
}

export interface CharacterCoverageStats {
  requestedCount: number
  matchedCodepoints: number[]
  missingCodepoints: number[]
}

export function computeCharacterCoverage(
  requestedCodepoints: readonly number[],
  supportedCodepoints: ReadonlySet<number>,
): CharacterCoverageStats {
  const matchedCodepoints: number[] = []
  const missingCodepoints: number[] = []
  for (const cp of requestedCodepoints) {
    if (supportedCodepoints.has(cp)) {
      matchedCodepoints.push(cp)
    } else {
      missingCodepoints.push(cp)
    }
  }
  return {
    requestedCount: requestedCodepoints.length,
    matchedCodepoints,
    missingCodepoints,
  }
}

// ============================================================================
// Safe @font-face CSS Generation (anti-CSS-injection escaping)
// ============================================================================

/**
 * Escapes arbitrary strings for safe placement inside a double-quoted CSS string literal.
 * Prevents breaking out via ", ', \, newlines, NUL, or </style> closing tags.
 */
export function escapeCssString(raw: string): string {
  let out = ""
  for (const ch of raw) {
    const cp = ch.codePointAt(0) ?? 0
    if (cp === 0) {
      out += "\\FFFD "
    } else if (ch === "\\") {
      out += "\\\\"
    } else if (ch === '"') {
      out += "\\22 "
    } else if (ch === "'") {
      out += "\\27 "
    } else if (ch === "<") {
      out += "\\3C "
    } else if (ch === ">") {
      out += "\\3E "
    } else if (cp <= 0x1f || cp === 0x7f) {
      out += `\\${cp.toString(16)} `
    } else {
      out += ch
    }
  }
  return out
}

/**
 * Sanitizes a font URL path for use inside `url("...")`.
 * Strips ASCII control characters and escapes CSS string / URL breakout chars.
 */
export function sanitizeCssUrl(raw: string): string {
  const trimmed = raw.trim().replace(/[\u0000-\u001f\u007f]/g, "")
  if (!trimmed) return "./font.woff2"
  // Block javascript:/vbscript:/data: scheme injections
  const lower = trimmed.toLowerCase()
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("data:")
  ) {
    return "./font.woff2"
  }
  // Percent-encode whitespace and CSS URL/string breakout delimiters
  const encoded = trimmed.replace(/[\s"'\\(){};<>]/g, (ch) =>
    `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
  )
  return escapeCssString(encoded)
}

const VALID_FONT_DISPLAY = new Set<FontDisplayValue>([
  "swap",
  "block",
  "fallback",
  "optional",
  "auto",
])
const VALID_FONT_STYLE = new Set<FontStyleValue>(["normal", "italic", "oblique"])
const SAFE_FONT_WEIGHT_RE = /^(?:normal|bold|[1-9]\d{2}(?:\s+[1-9]\d{2})?|1000(?:\s+1000)?|[1-9]\d{2}\s+1000)$/i

export interface GenerateFontFaceCssOptions {
  fontFamily: string
  srcUrl: string
  format: SubsetTargetFormat
  fontWeight?: string
  fontStyle?: FontStyleValue
  fontDisplay?: FontDisplayValue
  unicodeRange?: string
}

export function getCssFormatKeyword(format: SubsetTargetFormat): string {
  if (format === "woff2") return "woff2"
  if (format === "otf") return "opentype"
  return "truetype"
}

export function generateFontFaceCss(options: GenerateFontFaceCssOptions): string {
  const safeFamily = escapeCssString(options.fontFamily.trim() || "CustomFont")
  const safeUrl = sanitizeCssUrl(options.srcUrl)
  const formatKeyword = getCssFormatKeyword(options.format)
  const rawWeight = (options.fontWeight ?? "400").trim()
  const safeWeight = SAFE_FONT_WEIGHT_RE.test(rawWeight) ? rawWeight : "400"
  const safeStyle =
    options.fontStyle && VALID_FONT_STYLE.has(options.fontStyle)
      ? options.fontStyle
      : "normal"
  const safeDisplay =
    options.fontDisplay && VALID_FONT_DISPLAY.has(options.fontDisplay)
      ? options.fontDisplay
      : "swap"

  const lines = [
    "@font-face {",
    `  font-family: "${safeFamily}";`,
    `  src: url("${safeUrl}") format("${formatKeyword}");`,
    `  font-weight: ${safeWeight};`,
    `  font-style: ${safeStyle};`,
    `  font-display: ${safeDisplay};`,
  ]

  if (options.unicodeRange && options.unicodeRange.trim()) {
    // Strictly keep only valid CSS unicode-range tokens (e.g. U+0020-007E, U+4E2D, U+003?)
    const validTokens = options.unicodeRange
      .split(/[\s,;]+/)
      .map((tok) => tok.trim().toUpperCase())
      .filter((tok) =>
        /^U\+[0-9A-F]{1,6}(?:-[0-9A-F]{1,6})?$/.test(tok) ||
        /^U\+[0-9A-F]{0,5}\?{1,6}$/.test(tok),
      )
    if (validTokens.length > 0) {
      lines.push(`  unicode-range: ${validTokens.join(", ")};`)
    }
  }

  lines.push("}")
  return lines.join("\n")
}

export function buildOutputFontFileName(
  sourceName: string,
  suffix: "subset" | "converted",
  targetFormat: SubsetTargetFormat,
): string {
  const base = sourceName
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9._\-\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "")
  const safeBase = base || "font"
  return `${safeBase}-${suffix}.${targetFormat}`
}

// ============================================================================
// Built-in Demo TTF Font Generator (pure local opentype.js, zero network)
// ============================================================================

function addRect(path: opentype.Path, x: number, y: number, w: number, h: number): void {
  path.moveTo(x, y)
  path.lineTo(x + w, y)
  path.lineTo(x + w, y + h)
  path.lineTo(x, y + h)
  path.close()
}

function createGeometricAsciiPath(cp: number): opentype.Path {
  const p = new opentype.Path()
  if (cp === 0x20) return p // space

  // Create distinct crisp geometric glyph contours so every character renders legibly
  const ch = String.fromCodePoint(cp)
  if (ch >= "A" && ch <= "Z") {
    const idx = cp - 65
    // Outer vertical stem + distinctive crossbar/block motif per letter
    addRect(p, 80, 0, 90, 700)
    addRect(p, 430, 0, 90, 700)
    addRect(p, 80, 610, 440, 90)
    const barY = 120 + ((idx * 53) % 360)
    addRect(p, 170, barY, 260, 80)
    if (idx % 2 === 0) {
      addRect(p, 80, 0, 440, 80)
    }
    return p
  }
  if (ch >= "a" && ch <= "z") {
    const idx = cp - 97
    addRect(p, 90, 0, 80, 500)
    addRect(p, 400, 0, 80, 500)
    addRect(p, 90, 420, 390, 80)
    addRect(p, 90, 0, 390, 80)
    const accentY = 140 + ((idx * 41) % 210)
    addRect(p, 210, accentY, 150, 70)
    return p
  }
  if (ch >= "0" && ch <= "9") {
    const d = cp - 48
    addRect(p, 100, 0, 85, 680)
    addRect(p, 415, 0, 85, 680)
    addRect(p, 100, 595, 400, 85)
    addRect(p, 100, 0, 400, 85)
    const notch = 160 + d * 36
    addRect(p, 220, notch, 160, 70)
    return p
  }
  // Punctuation / symbols
  const hash = (cp * 37) % 5
  if (hash === 0) {
    addRect(p, 220, 0, 120, 120)
    addRect(p, 220, 260, 120, 360)
  } else if (hash === 1) {
    addRect(p, 120, 280, 360, 90)
  } else if (hash === 2) {
    addRect(p, 140, 100, 90, 520)
    addRect(p, 340, 100, 90, 520)
  } else if (hash === 3) {
    addRect(p, 120, 290, 360, 80)
    addRect(p, 260, 140, 80, 380)
  } else {
    addRect(p, 150, 150, 280, 380)
  }
  return p
}

function createGeometricCjkPath(cp: number): opentype.Path {
  const p = new opentype.Path()
  // Clean CJK-proportioned square stroke design (em=1000, y in [-120..760])
  if (cp === 0x4e2d) {
    // 中: outer box + central vertical stroke
    addRect(p, 140, 210, 720, 75)
    addRect(p, 140, 525, 720, 75)
    addRect(p, 140, 210, 75, 390)
    addRect(p, 785, 210, 75, 390)
    addRect(p, 460, -60, 80, 820)
    return p
  }
  // Distinct stroke arrangement per CJK codepoint
  const seed = cp & 0xff
  // Top horizontal stroke
  addRect(p, 120, 640, 760, 70)
  // Bottom horizontal stroke
  addRect(p, 140, 40, 720, 70)
  // Left & right strokes
  addRect(p, 180, 40, 70, 620)
  addRect(p, 750, 40, 70, 620)
  // Middle horizontal & vertical accents
  const midY = 260 + ((seed * 19) % 220)
  addRect(p, 180, midY, 640, 65)
  const midX = 360 + ((seed * 29) % 240)
  addRect(p, midX, 110, 70, 530)
  return p
}

const DEMO_EXTRA_SYMBOLS = "¥€£°±×÷，。？！"
const DEMO_CJK_CHARS = "中文字体子集工具站测试预览精简转换永"

let cachedDemoFontBytes: Uint8Array<ArrayBuffer> | null = null

export function createDemoFontBytes(): Uint8Array<ArrayBuffer> {
  if (cachedDemoFontBytes) {
    return new Uint8Array(cachedDemoFontBytes.slice().buffer)
  }

  const notdefPath = new opentype.Path()
  addRect(notdefPath, 80, 0, 440, 700)
  const notdefGlyph = new opentype.Glyph({
    name: ".notdef",
    unicode: 0,
    advanceWidth: 600,
    path: notdefPath,
  })

  const glyphs: opentype.Glyph[] = [notdefGlyph]
  const seen = new Set<number>()

  // Printable ASCII U+0020..U+007E
  for (let cp = 0x0020; cp <= 0x007e; cp++) {
    seen.add(cp)
    glyphs.push(
      new opentype.Glyph({
        name: cp === 0x20 ? "space" : `uni${formatCodepointHex(cp)}`,
        unicode: cp,
        advanceWidth: cp === 0x20 ? 320 : 600,
        path: createGeometricAsciiPath(cp),
      }),
    )
  }

  // Extra symbols
  for (const ch of DEMO_EXTRA_SYMBOLS) {
    const cp = ch.codePointAt(0)
    if (cp === undefined || seen.has(cp)) continue
    seen.add(cp)
    const isWide = cp >= 0x3000
    glyphs.push(
      new opentype.Glyph({
        name: `uni${formatCodepointHex(cp)}`,
        unicode: cp,
        advanceWidth: isWide ? 1000 : 620,
        path: isWide ? createGeometricCjkPath(cp) : createGeometricAsciiPath(cp),
      }),
    )
  }

  // Sample CJK Hanzi
  for (const ch of DEMO_CJK_CHARS) {
    const cp = ch.codePointAt(0)
    if (cp === undefined || seen.has(cp)) continue
    seen.add(cp)
    glyphs.push(
      new opentype.Glyph({
        name: `uni${formatCodepointHex(cp)}`,
        unicode: cp,
        advanceWidth: 1000,
        path: createGeometricCjkPath(cp),
      }),
    )
  }

  const font = new opentype.Font({
    familyName: "ToolStation Demo Sans",
    styleName: "Regular",
    unitsPerEm: 1000,
    ascender: 820,
    descender: -180,
    designer: "Tool Station Local Font Generator",
    manufacturer: "Tool Station",
    copyright: "MIT License - Generated locally in browser with opentype.js",
    version: "Version 1.000",
    glyphs,
  })

  const arrayBuffer = font.toArrayBuffer()
  cachedDemoFontBytes = new Uint8Array(arrayBuffer.slice(0))
  return new Uint8Array(cachedDemoFontBytes.slice().buffer)
}

export function createDemoFontFile(): File {
  const bytes = createDemoFontBytes()
  return new File([bytes], "ToolStationDemo-Regular.otf", { type: "font/otf" })
}

// ============================================================================
// Font Metadata, OpenType Tables, Variable Axes (fvar) & Paginated Glyphs
// ============================================================================

export interface SfntTableEntry {
  tag: string
  offset: number
  length: number
  percent: number
}

export interface FontVariableAxis {
  tag: string
  name: string
  minValue: number
  defaultValue: number
  maxValue: number
}

export interface FontVariableInstance {
  name: string
  coordinates: Record<string, number>
}

export interface FontGlyphRecord {
  id: number
  name: string
  unicode: number | null
  unicodes: number[]
  advanceWidth: number
}

export interface FontGlyphVector {
  id: number
  name: string
  unicode: number | null
  advanceWidth: number
  pathData: string
  viewBox: string
  bbox: { x1: number; y1: number; x2: number; y2: number }
}

export interface FontInspectionResult {
  originalFormat: FontContainerFormat
  outlineFormat: FontOutlineFormat
  originalSize: number
  sfntSize: number
  familyName: string
  subfamilyName: string
  fullName: string
  postScriptName: string
  version: string
  copyright: string
  license: string
  licenseUrl: string
  designer: string
  manufacturer: string
  unitsPerEm: number
  ascender: number
  descender: number
  numGlyphs: number
  mappedCodepointCount: number
  asciiCount: number
  latin1Count: number
  cjkCount: number
  tables: SfntTableEntry[]
  featureTags: string[]
  scriptTags: string[]
  variableAxes: FontVariableAxis[]
  variableInstances: FontVariableInstance[]
  glyphs: FontGlyphRecord[]
  supportedCodepoints: Set<number>
  parsedFont: opentype.Font
}

export function parseSfntTableDirectory(sfntBytes: Uint8Array): SfntTableEntry[] {
  if (sfntBytes.byteLength < 12) return []
  const view = new DataView(sfntBytes.buffer, sfntBytes.byteOffset, sfntBytes.byteLength)
  const numTables = view.getUint16(4, false)
  if (numTables === 0 || 12 + numTables * 16 > sfntBytes.byteLength) return []

  const totalBytes = Math.max(1, sfntBytes.byteLength)
  const entries: SfntTableEntry[] = []

  for (let i = 0; i < numTables; i++) {
    const base = 12 + i * 16
    const tag = String.fromCharCode(
      sfntBytes[base],
      sfntBytes[base + 1],
      sfntBytes[base + 2],
      sfntBytes[base + 3],
    )
    const offset = view.getUint32(base + 8, false)
    const length = view.getUint32(base + 12, false)
    entries.push({
      tag,
      offset,
      length,
      percent: Number(((length / totalBytes) * 100).toFixed(2)),
    })
  }

  entries.sort((a, b) => b.length - a.length)
  return entries
}

function readLocalizedName(field: unknown): string {
  if (!field) return ""
  if (typeof field === "string") return field.trim()
  if (typeof field === "object") {
    const rec = field as Record<string, unknown>
    for (const key of ["zh", "zh-CN", "en", "en-US"]) {
      const val = rec[key]
      if (typeof val === "string" && val.trim()) return val.trim()
    }
    for (const val of Object.values(rec)) {
      if (typeof val === "string" && val.trim()) return val.trim()
    }
  }
  return ""
}

function readFontNameField(names: Record<string, unknown>, ...keys: string[]): string {
  const buckets: Array<Record<string, unknown>> = []
  for (const platform of ["windows", "unicode", "macintosh"]) {
    const sub = names[platform]
    if (sub && typeof sub === "object") {
      buckets.push(sub as Record<string, unknown>)
    }
  }
  buckets.push(names)

  for (const key of keys) {
    for (const bucket of buckets) {
      const value = readLocalizedName(bucket[key])
      if (value) return value
    }
  }
  return ""
}

export function inspectSfntFont(
  sfntBytes: Uint8Array,
  originalFormat: FontContainerFormat,
  originalSize: number,
): FontInspectionResult {
  const outlineFormat = detectSfntOutlineFormat(sfntBytes)
  if (!outlineFormat) {
    throw new FontSubsetterError("corruptFont", "Invalid SFNT signature")
  }

  let font: opentype.Font
  try {
    const copiedBuffer = sfntBytes.slice().buffer
    font = opentype.parse(copiedBuffer)
  } catch (err) {
    throw new FontSubsetterError(
      "corruptFont",
      err instanceof Error ? err.message : "Failed to parse SFNT tables",
    )
  }

  const names = (font.names ?? {}) as unknown as Record<string, unknown>
  const tables = parseSfntTableDirectory(sfntBytes)
  const supportedCodepoints = new Set<number>()
  const glyphs: FontGlyphRecord[] = []

  const totalGlyphs = font.glyphs.length
  for (let i = 0; i < totalGlyphs; i++) {
    const g = font.glyphs.get(i)
    const unicodes: number[] = []
    if (Array.isArray(g.unicodes) && g.unicodes.length > 0) {
      for (const u of g.unicodes) {
        if (Number.isInteger(u) && u >= 0 && u <= 0x10ffff) {
          unicodes.push(u)
          supportedCodepoints.add(u)
        }
      }
    } else if (typeof g.unicode === "number" && Number.isInteger(g.unicode) && g.unicode >= 0) {
      unicodes.push(g.unicode)
      supportedCodepoints.add(g.unicode)
    }

    glyphs.push({
      id: i,
      name: g.name || `gid${i}`,
      unicode: unicodes[0] ?? null,
      unicodes,
      advanceWidth: typeof g.advanceWidth === "number" ? Math.round(g.advanceWidth) : 0,
    })
  }

  let asciiCount = 0
  let latin1Count = 0
  let cjkCount = 0
  for (const cp of supportedCodepoints) {
    if (cp >= 0x0020 && cp <= 0x007e) asciiCount += 1
    else if (cp >= 0x00a0 && cp <= 0x00ff) latin1Count += 1
    else if (
      (cp >= 0x4e00 && cp <= 0x9fff) ||
      (cp >= 0x3400 && cp <= 0x4dbf) ||
      (cp >= 0x20000 && cp <= 0x2a6df)
    ) {
      cjkCount += 1
    }
  }

  // Extract OpenType feature tags and script tags from GSUB / GPOS
  const featureSet = new Set<string>()
  const scriptSet = new Set<string>()
  const rawTables = (font.tables ?? {}) as Record<string, unknown>
  for (const tableKey of ["gsub", "gpos"]) {
    const otTable = rawTables[tableKey] as
      | {
          features?: Array<{ tag?: string }>
          scripts?: Array<{ tag?: string }>
        }
      | undefined
    if (Array.isArray(otTable?.features)) {
      for (const feat of otTable.features) {
        if (typeof feat?.tag === "string" && feat.tag.trim()) {
          featureSet.add(feat.tag.trim())
        }
      }
    }
    if (Array.isArray(otTable?.scripts)) {
      for (const sc of otTable.scripts) {
        if (typeof sc?.tag === "string" && sc.tag.trim()) {
          scriptSet.add(sc.tag.trim())
        }
      }
    }
  }

  // Extract Variable Font axes & named instances from fvar table
  const variableAxes: FontVariableAxis[] = []
  const variableInstances: FontVariableInstance[] = []
  const fvar = rawTables.fvar as
    | {
        axes?: Array<{
          tag?: string
          name?: unknown
          minValue?: number
          defaultValue?: number
          maxValue?: number
        }>
        instances?: Array<{
          name?: unknown
          coordinates?: Record<string, number>
        }>
      }
    | undefined

  if (Array.isArray(fvar?.axes)) {
    for (const axis of fvar.axes) {
      if (
        typeof axis?.tag === "string" &&
        typeof axis.minValue === "number" &&
        typeof axis.maxValue === "number"
      ) {
        const defVal =
          typeof axis.defaultValue === "number" ? axis.defaultValue : axis.minValue
        variableAxes.push({
          tag: axis.tag,
          name: readLocalizedName(axis.name) || axis.tag,
          minValue: axis.minValue,
          defaultValue: defVal,
          maxValue: axis.maxValue,
        })
      }
    }
  }

  if (Array.isArray(fvar?.instances)) {
    for (const inst of fvar.instances) {
      if (inst && inst.coordinates && typeof inst.coordinates === "object") {
        const coords: Record<string, number> = {}
        for (const [k, v] of Object.entries(inst.coordinates)) {
          if (typeof v === "number" && Number.isFinite(v)) {
            coords[k] = v
          }
        }
        variableInstances.push({
          name: readLocalizedName(inst.name) || "Instance",
          coordinates: coords,
        })
      }
    }
  }

  return {
    originalFormat,
    outlineFormat,
    originalSize,
    sfntSize: sfntBytes.byteLength,
    familyName: readFontNameField(names, "preferredFamily", "fontFamily") || "Unknown Font",
    subfamilyName: readFontNameField(names, "preferredSubfamily", "fontSubfamily") || "Regular",
    fullName: readFontNameField(names, "fullName", "fontFamily"),
    postScriptName: readFontNameField(names, "postScriptName"),
    version: readFontNameField(names, "version"),
    copyright: readFontNameField(names, "copyright"),
    license: readFontNameField(names, "license"),
    licenseUrl: readFontNameField(names, "licenseURL"),
    designer: readFontNameField(names, "designer"),
    manufacturer: readFontNameField(names, "manufacturer"),
    unitsPerEm: font.unitsPerEm || 1000,
    ascender: font.ascender || 800,
    descender: font.descender || -200,
    numGlyphs: totalGlyphs,
    mappedCodepointCount: supportedCodepoints.size,
    asciiCount,
    latin1Count,
    cjkCount,
    tables,
    featureTags: Array.from(featureSet).sort(),
    scriptTags: Array.from(scriptSet).sort(),
    variableAxes,
    variableInstances,
    glyphs,
    supportedCodepoints,
    parsedFont: font,
  }
}

export function filterGlyphRecords(
  glyphs: readonly FontGlyphRecord[],
  query: string,
): FontGlyphRecord[] {
  const trimmed = query.trim()
  if (!trimmed) return glyphs as FontGlyphRecord[]

  const lower = trimmed.toLowerCase()
  const chars = Array.from(trimmed)
  const singleCharCp = chars.length === 1 ? chars[0].codePointAt(0) ?? null : null
  const hexMatch = /^(?:u\+|0x)?([0-9a-f]{2,6})$/i.exec(trimmed)
  const hexCp = hexMatch ? Number.parseInt(hexMatch[1], 16) : null

  return glyphs.filter((g) => {
    if (singleCharCp !== null && g.unicodes.includes(singleCharCp)) return true
    if (hexCp !== null && g.unicodes.includes(hexCp)) return true
    if (g.name.toLowerCase().includes(lower)) return true
    if (g.unicode !== null) {
      const uStr = `u+${formatCodepointHex(g.unicode).toLowerCase()}`
      if (uStr.includes(lower)) return true
    }
    return false
  })
}

/**
 * Extracts declarative SVG path data & viewBox ONLY for the requested glyph records
 * (e.g., current page of 48 glyphs), keeping memory and DOM overhead tiny for CJK fonts.
 */
export function extractGlyphVector(
  font: opentype.Font,
  record: FontGlyphRecord,
): FontGlyphVector {
  const upm = font.unitsPerEm || 1000
  const asc = font.ascender || Math.round(upm * 0.8)
  const desc = font.descender || -Math.round(upm * 0.2)
  const height = Math.max(1, asc - desc)

  const glyph = font.glyphs.get(record.id)
  const path = glyph.getPath(0, asc, upm)
  const bbox = path.getBoundingBox()
  const pathData = path.toPathData(2)

  const pad = Math.round(upm * 0.12)
  const minX = Math.min(0, Number.isFinite(bbox.x1) ? bbox.x1 : 0) - pad
  const maxX = Math.max(record.advanceWidth || upm * 0.6, Number.isFinite(bbox.x2) ? bbox.x2 : upm) + pad
  const minY = Math.min(0, Number.isFinite(bbox.y1) ? bbox.y1 : 0) - pad
  const maxY = Math.max(height, Number.isFinite(bbox.y2) ? bbox.y2 : height) + pad

  return {
    id: record.id,
    name: record.name,
    unicode: record.unicode,
    advanceWidth: record.advanceWidth,
    pathData,
    viewBox: `${Math.floor(minX)} ${Math.floor(minY)} ${Math.ceil(maxX - minX)} ${Math.ceil(maxY - minY)}`,
    bbox: {
      x1: Number.isFinite(bbox.x1) ? Math.round(bbox.x1) : 0,
      y1: Number.isFinite(bbox.y1) ? Math.round(bbox.y1) : 0,
      x2: Number.isFinite(bbox.x2) ? Math.round(bbox.x2) : 0,
      y2: Number.isFinite(bbox.y2) ? Math.round(bbox.y2) : 0,
    },
  }
}

export function formatGlyphCssEscape(codepoint: number): string {
  return `\\${codepoint.toString(16).toUpperCase().padStart(4, "0")}`
}

export function formatGlyphHtmlEntity(codepoint: number): string {
  return `&#x${codepoint.toString(16).toUpperCase()};`
}

export function formatFontVariationSettings(values: Record<string, number>): string {
  const entries = Object.entries(values)
  if (entries.length === 0) return "normal"
  return entries
    .map(([tag, val]) => `"${tag.replace(/[^A-Za-z0-9 _-]/g, "").slice(0, 4)}" ${Number(val.toFixed(2))}`)
    .join(", ")
}
