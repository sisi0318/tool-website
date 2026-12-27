import DOMPurify from "dompurify"
import { XMLParser } from "fast-xml-parser"
import { Inflate, zipSync, zlibSync, type Zippable } from "fflate"
import TurndownService from "turndown"

export const EPUB_TOOLKIT_LIMITS = {
  maxInputBytes: 100 * 1024 * 1024, // 100 MB input archive cap
  maxEntries: 5000, // 5,000 ZIP entries cap
  maxSingleEntryBytes: 50 * 1024 * 1024, // 50 MB per entry cap
  maxTotalUnpackedBytes: 200 * 1024 * 1024, // 200 MB cumulative decompressed budget
  maxExportZipBytes: 200 * 1024 * 1024, // 200 MB export ZIP cap
  maxXmlBytes: 16 * 1024 * 1024, // 16 MB for XML metadata/container/nav/ncx
  maxChapterHtmlBytes: 16 * 1024 * 1024, // 16 MB per chapter XHTML
  maxImagesExtract: 2000, // 2,000 raster images cap
} as const

export interface EpubParseLimits {
  maxInputBytes?: number
  maxEntries?: number
  maxSingleEntryBytes?: number
  maxTotalUnpackedBytes?: number
  maxXmlBytes?: number
  maxChapterHtmlBytes?: number
  maxImagesExtract?: number
}

export type EpubToolkitErrorCode =
  | "emptyFile"
  | "fileTooLarge"
  | "invalidMimeType"
  | "invalidExtension"
  | "invalidZipMagic"
  | "tooManyEntries"
  | "singleEntryTooLarge"
  | "totalSizeLimitExceeded"
  | "encryptedEntry"
  | "unsupportedCompression"
  | "missingContainerXml"
  | "missingOpf"
  | "noChapters"
  | "parseFailed"
  | "noSelection"
  | "exportFailed"
  | "cancelled"

export class EpubToolkitError extends Error {
  constructor(
    public readonly code: EpubToolkitErrorCode,
    public readonly detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = "EpubToolkitError"
  }
}

export interface EpubMetadata {
  title: string
  creators: string[]
  author: string
  language: string
  publisher: string
  identifier: string
  date: string
  description: string
  rights: string
  subjects: string[]
  epubVersion: string
}

export interface EpubTocItem {
  id: string
  label: string
  href: string
  targetPath: string
  fragment: string
  chapterIndex: number | null
  children: EpubTocItem[]
}

export interface EpubImageAsset {
  id: string
  path: string
  filename: string
  mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp"
  extension: "png" | "jpg" | "gif" | "webp"
  bytes: Uint8Array<ArrayBuffer>
  size: number
  isCover: boolean
  width: number | null
  height: number | null
}

export interface EpubChapter {
  index: number
  idref: string
  path: string
  title: string
  byteSize: number
  sanitizedHtml: string
  plainText: string
  wordCount: number
  estimatedTokens: number
  imageIds: string[]
  strippedExternalCount: number
  strippedActiveTagCount: number
}

export interface EpubResourceBreakdown {
  chaptersCount: number
  chaptersBytes: number
  imagesCount: number
  imagesBytes: number
  stylesCount: number
  stylesBytes: number
  fontsCount: number
  fontsBytes: number
  otherCount: number
  otherBytes: number
  totalEntries: number
  totalUnpackedBytes: number
}

export interface EpubSecurityReport {
  blockedPaths: string[]
  skippedSvgImages: number
  strippedExternalResources: number
  strippedActiveTags: number
  hasDrmNotice: boolean
}

export interface ParsedEpubBook {
  fileName: string
  fileSize: number
  baseName: string
  opfPath: string
  metadata: EpubMetadata
  toc: EpubTocItem[]
  chapters: EpubChapter[]
  images: EpubImageAsset[]
  coverImageId: string | null
  resources: EpubResourceBreakdown
  security: EpubSecurityReport
}

export interface MarkdownExportOptions {
  includeFrontmatter: boolean
  collapseBlankLines: boolean
  includeImageRefs: boolean
  chapterSeparator: "hr" | "blank"
}

export const DEFAULT_MARKDOWN_EXPORT_OPTIONS: MarkdownExportOptions = {
  includeFrontmatter: true,
  collapseBlankLines: true,
  includeImageRefs: true,
  chapterSeparator: "hr",
}

export interface RagTextStats {
  chars: number
  nonWhitespaceChars: number
  cjkChars: number
  latinWords: number
  words: number
  lines: number
  estimatedTokens: number
}

export interface ChapterSearchHit {
  chapterIndex: number
  chapterTitle: string
  matchCount: number
  snippet: string
}

const ALLOWED_EPUB_EXACT_MIMES = new Set([
  "application/epub+zip",
  "application/epub",
  "application/x-epub+zip",
])

const GENERIC_BINARY_MIMES = new Set([
  "",
  "application/octet-stream",
  "application/zip",
  "application/x-zip-compressed",
])

const STRICT_FORBIDDEN_TAGS = [
  "script",
  "iframe",
  "object",
  "embed",
  "form",
  "input",
  "button",
  "select",
  "textarea",
  "style",
  "link",
  "base",
  "meta",
  "svg",
  "math",
  "audio",
  "video",
  "source",
  "track",
  "canvas",
  "template",
  "noscript",
  "applet",
  "frame",
  "frameset",
  "portal",
]

const STRICT_FORBIDDEN_ATTRS = [
  "style",
  "srcdoc",
  "formaction",
  "xlink:href",
  "action",
  "background",
  "poster",
  "ping",
  "srcset",
  "usemap",
  "dynsrc",
  "lowsrc",
]

const STAGE_A_URI_REGEXP = /^#[a-zA-Z0-9._:%-]*$/i
const STAGE_B_URI_REGEXP = /^(?:#[a-zA-Z0-9._:%-]*|blob:[^\s"'<>]+)$/i

// CRC-32 lookup table (IEEE 802.3)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function toOwnedBytes(input: Uint8Array | ArrayBuffer): Uint8Array<ArrayBuffer> {
  if (input instanceof ArrayBuffer) {
    const out = new Uint8Array(new ArrayBuffer(input.byteLength))
    out.set(new Uint8Array(input))
    return out
  }
  const out = new Uint8Array(new ArrayBuffer(input.byteLength))
  out.set(input)
  return out
}

function encodeUtf8(text: string): Uint8Array<ArrayBuffer> {
  const raw = new TextEncoder().encode(text)
  const out = new Uint8Array(new ArrayBuffer(raw.byteLength))
  out.set(raw)
  return out
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes)
}

function normalizeMime(mime: string | undefined | null): string {
  return (mime ?? "").split(";")[0].trim().toLowerCase()
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  const units = ["B", "KB", "MB", "GB"]
  let value = bytes
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx += 1
  }
  return idx === 0 ? `${Math.round(value)} ${units[idx]}` : `${value.toFixed(value >= 100 ? 0 : 1)} ${units[idx]}`
}

export function sanitizeBaseFileName(name: string, fallback = "epub-book"): string {
  const withoutExt = name.replace(/\.epub$/i, "")
  const cleaned = withoutExt
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f\x7f]+/g, "-")
    .replace(/\.\.+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
  return cleaned.slice(0, 80) || fallback
}

export function sanitizeExportSegment(name: string, fallback = "chapter"): string {
  const cleaned = name
    .normalize("NFKC")
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f\x7f]+/g, "-")
    .replace(/\.\.+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
  return cleaned.slice(0, 64) || fallback
}

/**
 * Validates an EPUB File metadata before reading bytes.
 * Strictly blocks disallowed explicit MIME types (e.g. text/html, application/pdf, image/png)
 * even if the filename ends with `.epub`.
 */
export function validateEpubFile(
  file: Pick<File, "name" | "size" | "type">,
  maxBytes: number = EPUB_TOOLKIT_LIMITS.maxInputBytes,
): void {
  if (!file || typeof file.size !== "number" || file.size <= 0) {
    throw new EpubToolkitError("emptyFile")
  }
  if (file.size > maxBytes) {
    throw new EpubToolkitError("fileTooLarge", formatByteSize(file.size))
  }
  const mime = normalizeMime(file.type)
  const hasEpubExt = (file.name ?? "").trim().toLowerCase().endsWith(".epub")

  if (mime !== "" && !ALLOWED_EPUB_EXACT_MIMES.has(mime) && !GENERIC_BINARY_MIMES.has(mime)) {
    throw new EpubToolkitError("invalidMimeType", mime)
  }
  if (!ALLOWED_EPUB_EXACT_MIMES.has(mime) && !hasEpubExt) {
    throw new EpubToolkitError("invalidExtension", file.name || "")
  }
}

/**
 * Safely unwraps incoming data from `useIncomingInput`.
 * Never forges `.epub` for raw Blobs with empty or non-EPUB MIME types.
 */
export function unwrapIncomingEpubFile(
  value: unknown,
  maxBytes: number = EPUB_TOOLKIT_LIMITS.maxInputBytes,
): File | null {
  if (typeof File !== "undefined" && value instanceof File) {
    return value
  }
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    if (value.size <= 0) {
      throw new EpubToolkitError("emptyFile")
    }
    if (value.size > maxBytes) {
      throw new EpubToolkitError("fileTooLarge", formatByteSize(value.size))
    }
    const mime = normalizeMime(value.type)
    if (!ALLOWED_EPUB_EXACT_MIMES.has(mime)) {
      throw new EpubToolkitError("invalidMimeType", mime || "empty")
    }
    return new File([value], "incoming-book.epub", { type: mime })
  }
  return null
}

/**
 * Validates ZIP local file header magic `PK\x03\x04`.
 */
export function isZipLocalHeaderMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  )
}

/**
 * Sanitizes an internal ZIP archive path against Zip-Slip traversal,
 * leading slashes, Windows drive letters, NUL/control characters, and excessive depth.
 * Returns normalized POSIX path or `null` if unsafe.
 */
export function sanitizeArchivePath(rawPath: string): string | null {
  if (!rawPath || rawPath.length > 2048) return null
  if (/[\x00-\x1f\x7f]/.test(rawPath)) return null
  const normalized = rawPath.replace(/\\/g, "/")
  if (normalized.startsWith("/") || /^[a-z]:/i.test(normalized)) return null
  const rawParts = normalized.split("/")
  const cleanParts: string[] = []
  for (const part of rawParts) {
    if (!part || part === ".") continue
    if (part === "..") return null
    if (/^[a-z]:/i.test(part)) return null
    cleanParts.push(part)
  }
  if (cleanParts.length === 0 || cleanParts.length > 64) return null
  return cleanParts.join("/")
}

function safeDecodeUri(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * Resolves a relative href inside an EPUB (e.g. `../images/fig1.png` from `OEBPS/text/ch1.xhtml`)
 * strictly within archive root bounds. Returns `null` if it escapes root or is an external/unsafe URI.
 */
export function resolveEpubRelativePath(baseFilePath: string, rawHref: string): string | null {
  const trimmed = rawHref.trim()
  if (!trimmed) return null
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return null
  // Reject any URI scheme (http:, https:, javascript:, data:, file:, blob:, etc.) or protocol-relative //
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("//")) return null

  const withoutQueryOrHash = trimmed.split(/[?#]/)[0]
  if (!withoutQueryOrHash) return null

  const decoded = safeDecodeUri(withoutQueryOrHash).replace(/\\/g, "/")
  if (/[\x00-\x1f\x7f]/.test(decoded) || /^[a-z]:/i.test(decoded)) return null

  const baseDirParts = baseFilePath.includes("/")
    ? baseFilePath.slice(0, baseFilePath.lastIndexOf("/")).split("/").filter(Boolean)
    : []

  const stack = decoded.startsWith("/") ? [] : [...baseDirParts]
  for (const part of decoded.split("/")) {
    if (!part || part === ".") continue
    if (part === "..") {
      if (stack.length === 0) return null // Escapes archive root!
      stack.pop()
      continue
    }
    if (/^[a-z]:/i.test(part)) return null
    stack.push(part)
  }

  if (stack.length === 0 || stack.length > 64) return null
  return stack.join("/")
}

function splitHrefAndFragment(rawHref: string): { pathPart: string; fragment: string } {
  const trimmed = rawHref.trim()
  const hashIdx = trimmed.indexOf("#")
  if (hashIdx < 0) {
    return { pathPart: trimmed.split("?")[0], fragment: "" }
  }
  return {
    pathPart: trimmed.slice(0, hashIdx).split("?")[0],
    fragment: safeDecodeUri(trimmed.slice(hashIdx + 1)).trim(),
  }
}

function toSafeAnchorToken(raw: string): string {
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(0, 96)
}

/**
 * Detects safe raster image MIME & dimensions from raw magic bytes.
 * Explicitly rejects SVG, HTML, scripts, and unrecognized payloads.
 */
export function detectSafeRasterImage(
  bytes: Uint8Array,
  declaredMime?: string,
): {
  mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp"
  extension: "png" | "jpg" | "gif" | "webp"
  width: number | null
  height: number | null
} | null {
  const decl = normalizeMime(declaredMime)
  if (decl === "image/svg+xml" || decl.includes("svg") || decl.includes("html") || decl.includes("javascript")) {
    return null
  }
  if (bytes.length < 8) return null

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    let width: number | null = null
    let height: number | null = null
    if (bytes.length >= 24 && bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      width = view.getUint32(16, false)
      height = view.getUint32(20, false)
    }
    return { mimeType: "image/png", extension: "png", width, height }
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    const dims = parseJpegDimensions(bytes)
    return { mimeType: "image/jpeg", extension: "jpg", width: dims?.width ?? null, height: dims?.height ?? null }
  }

  // GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const width = bytes.length >= 10 ? view.getUint16(6, true) : null
    const height = bytes.length >= 10 ? view.getUint16(8, true) : null
    return { mimeType: "image/gif", extension: "gif", width, height }
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    const dims = parseWebpDimensions(bytes)
    return { mimeType: "image/webp", extension: "webp", width: dims?.width ?? null, height: dims?.height ?? null }
  }

  return null
}

function parseJpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  let offset = 2
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) break
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1
    if (offset >= bytes.length) break
    const marker = bytes[offset]
    offset += 1
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue
    }
    if (offset + 2 > bytes.length) break
    const length = (bytes[offset] << 8) | bytes[offset + 1]
    if (length < 2 || offset + length > bytes.length) break
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    if (isSof && offset + 7 < bytes.length) {
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4]
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6]
      return { width, height }
    }
    offset += length
  }
  return null
}

function parseWebpDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 30) return null
  const chunkTag = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15])
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (chunkTag === "VP8X" && bytes.length >= 30) {
    const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16))
    const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16))
    return { width, height }
  }
  if (chunkTag === "VP8 " && bytes.length >= 30) {
    const width = view.getUint16(26, true) & 0x3fff
    const height = view.getUint16(28, true) & 0x3fff
    return { width, height }
  }
  if (chunkTag === "VP8L" && bytes.length >= 25) {
    const bits = view.getUint32(21, true)
    const width = (bits & 0x3fff) + 1
    const height = ((bits >> 14) & 0x3fff) + 1
    return { width, height }
  }
  return null
}

interface ZipEntryMeta {
  rawPath: string
  path: string
  isDirectory: boolean
  method: number
  crc: number
  compressedSize: number
  originalSize: number
  dataOffset: number
  encrypted: boolean
}

interface ParsedZipIndex {
  entriesByPath: Map<string, ZipEntryMeta>
  entriesByLowerPath: Map<string, ZipEntryMeta>
  allEntries: ZipEntryMeta[]
  blockedPaths: string[]
}

const CP437 =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0"

function decodeZipName(raw: Uint8Array, isUtf8: boolean): string {
  if (isUtf8) {
    return new TextDecoder("utf-8", { fatal: false }).decode(raw)
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(raw)
  } catch {
    return Array.from(raw, (b) => (b < 128 ? String.fromCharCode(b) : CP437[b - 128])).join("")
  }
}

/**
 * Inspects a ZIP archive central directory without inflating any payloads.
 * Enforces `PK\x03\x04` magic, entry count cap, and Zip-Slip path sanitization.
 */
function inspectEpubZip(
  bytes: Uint8Array,
  limits: Required<EpubParseLimits>,
): ParsedZipIndex {
  if (bytes.byteLength === 0) {
    throw new EpubToolkitError("emptyFile")
  }
  if (bytes.byteLength > limits.maxInputBytes) {
    throw new EpubToolkitError("fileTooLarge", formatByteSize(bytes.byteLength))
  }
  if (!isZipLocalHeaderMagic(bytes)) {
    throw new EpubToolkitError("invalidZipMagic")
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const checkBounds = (offset: number, length: number, end = bytes.length) => {
    if (!Number.isSafeInteger(offset) || offset < 0 || length < 0 || offset + length > end) {
      throw new EpubToolkitError("invalidZipMagic", "Truncated ZIP structure")
    }
  }
  const u16 = (offset: number) => {
    checkBounds(offset, 2)
    return view.getUint16(offset, true)
  }
  const u32 = (offset: number) => {
    checkBounds(offset, 4)
    return view.getUint32(offset, true)
  }
  const u64 = (offset: number, end = bytes.length) => {
    checkBounds(offset, 8, end)
    const v = view.getBigUint64(offset, true)
    if (v > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new EpubToolkitError("totalSizeLimitExceeded")
    }
    return Number(v)
  }

  let eocd = -1
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset -= 1) {
    if (u32(offset) === 0x06054b50 && offset + 22 + u16(offset + 20) === bytes.length) {
      eocd = offset
      break
    }
  }
  if (eocd < 0) {
    throw new EpubToolkitError("invalidZipMagic", "Missing EOCD")
  }

  let count = u16(eocd + 10)
  let centralSize = u32(eocd + 12)
  let centralOffset = u32(eocd + 16)
  let centralBoundary = eocd

  if (count === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    const locator = eocd - 20
    if (locator < 0 || u32(locator) !== 0x07064b50) {
      throw new EpubToolkitError("invalidZipMagic", "Invalid ZIP64 locator")
    }
    const record = u64(locator + 8)
    checkBounds(record, 56, locator)
    if (u32(record) !== 0x06064b50) {
      throw new EpubToolkitError("invalidZipMagic", "Invalid ZIP64 record")
    }
    count = u64(record + 32)
    centralSize = u64(record + 40)
    centralOffset = u64(record + 48)
    centralBoundary = record
  }

  if (count > limits.maxEntries) {
    throw new EpubToolkitError("tooManyEntries", String(count))
  }

  checkBounds(centralOffset, centralSize, centralBoundary)
  const end = centralOffset + centralSize
  let offset = centralOffset

  const entriesByPath = new Map<string, ZipEntryMeta>()
  const entriesByLowerPath = new Map<string, ZipEntryMeta>()
  const allEntries: ZipEntryMeta[] = []
  const blockedPaths: string[] = []

  for (let i = 0; i < count; i += 1) {
    checkBounds(offset, 46, end)
    if (u32(offset) !== 0x02014b50) {
      throw new EpubToolkitError("invalidZipMagic", "Invalid central directory header")
    }
    const flags = u16(offset + 8)
    const method = u16(offset + 10)
    const crc = u32(offset + 16)
    let compressedSize = u32(offset + 20)
    let originalSize = u32(offset + 24)
    const nameLen = u16(offset + 28)
    const extraLen = u16(offset + 30)
    const commentLen = u16(offset + 32)
    let localOffset = u32(offset + 42)
    const extAttr = u32(offset + 38)

    const extraStart = offset + 46 + nameLen
    const extraEnd = extraStart + extraLen
    const next = extraEnd + commentLen
    checkBounds(offset, next - offset, end)

    const rawName = bytes.subarray(offset + 46, extraStart)
    let unicodeName: string | undefined

    for (let ex = extraStart; ex < extraEnd; ) {
      checkBounds(ex, 4, extraEnd)
      const type = u16(ex)
      const size = u16(ex + 2)
      const dataStart = ex + 4
      const dataEnd = dataStart + size
      checkBounds(dataStart, size, extraEnd)
      if (type === 1) {
        let cur = dataStart
        if (originalSize === 0xffffffff) {
          originalSize = u64(cur, dataEnd)
          cur += 8
        }
        if (compressedSize === 0xffffffff) {
          compressedSize = u64(cur, dataEnd)
          cur += 8
        }
        if (localOffset === 0xffffffff) {
          localOffset = u64(cur, dataEnd)
          cur += 8
        }
      } else if (type === 0x7075 && size >= 5 && bytes[dataStart] === 1 && u32(dataStart + 1) === computeCrc32(rawName)) {
        unicodeName = decodeUtf8(bytes.subarray(dataStart + 5, dataEnd))
      }
      ex = dataEnd
    }

    const rawPath = unicodeName ?? decodeZipName(rawName, (flags & 0x800) !== 0)
    const isDir = rawPath.endsWith("/") || (extAttr & 0x10) !== 0 || ((extAttr >>> 16) & 0xf000) === 0x4000
    const safePath = sanitizeArchivePath(rawPath)

    if (!safePath) {
      blockedPaths.push(rawPath)
      offset = next
      continue
    }

    checkBounds(localOffset, 30, centralOffset)
    if (u32(localOffset) !== 0x04034b50) {
      throw new EpubToolkitError("invalidZipMagic", "Invalid local file header")
    }
    const localNameLen = u16(localOffset + 26)
    const localExtraLen = u16(localOffset + 28)
    const dataOffset = localOffset + 30 + localNameLen + localExtraLen
    checkBounds(dataOffset, compressedSize, centralOffset)

    const encrypted = (flags & 0x2041) !== 0
    const meta: ZipEntryMeta = {
      rawPath,
      path: safePath,
      isDirectory: isDir,
      method,
      crc,
      compressedSize,
      originalSize,
      dataOffset,
      encrypted,
    }

    if (!isDir) {
      allEntries.push(meta)
      entriesByPath.set(safePath, meta)
      entriesByLowerPath.set(safePath.toLowerCase(), meta)
    }

    offset = next
  }

  return {
    entriesByPath,
    entriesByLowerPath,
    allEntries,
    blockedPaths,
  }
}

class BoundedZipExtractor {
  private cumulativeBytes = 0
  private readonly cache = new Map<string, Uint8Array<ArrayBuffer>>()

  constructor(
    private readonly zipBytes: Uint8Array,
    private readonly limits: Required<EpubParseLimits>,
    private readonly signal?: AbortSignal,
  ) {}

  get totalDecompressedBytes(): number {
    return this.cumulativeBytes
  }

  extract(entry: ZipEntryMeta, perEntryMaxBytes?: number): Uint8Array<ArrayBuffer> {
    if (this.signal?.aborted) {
      throw new EpubToolkitError("cancelled")
    }
    const cached = this.cache.get(entry.path)
    if (cached) return cached

    if (entry.encrypted) {
      throw new EpubToolkitError("encryptedEntry", entry.path)
    }
    if (entry.method !== 0 && entry.method !== 8) {
      throw new EpubToolkitError("unsupportedCompression", `${entry.path} (method ${entry.method})`)
    }

    const effectiveSingleCap = Math.min(
      this.limits.maxSingleEntryBytes,
      perEntryMaxBytes ?? this.limits.maxSingleEntryBytes,
    )
    const remainingTotalBudget = Math.max(0, this.limits.maxTotalUnpackedBytes - this.cumulativeBytes)

    if (entry.originalSize > effectiveSingleCap) {
      throw new EpubToolkitError("singleEntryTooLarge", `${entry.path} (${formatByteSize(entry.originalSize)})`)
    }
    if (entry.originalSize > remainingTotalBudget) {
      throw new EpubToolkitError("totalSizeLimitExceeded", formatByteSize(this.cumulativeBytes + entry.originalSize))
    }

    const activeLimit = Math.min(effectiveSingleCap, remainingTotalBudget)
    const limitErrorCode: EpubToolkitErrorCode =
      remainingTotalBudget < effectiveSingleCap ? "totalSizeLimitExceeded" : "singleEntryTooLarge"

    const compressed = this.zipBytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize)
    let output: Uint8Array<ArrayBuffer>

    if (entry.method === 0) {
      if (compressed.length > activeLimit) {
        throw new EpubToolkitError(limitErrorCode, formatByteSize(compressed.length))
      }
      output = toOwnedBytes(compressed)
    } else {
      const chunks: Uint8Array[] = []
      let total = 0
      let streamError: EpubToolkitError | null = null

      const inflate = new Inflate((chunk) => {
        if (streamError) throw streamError
        if (this.signal?.aborted) {
          streamError = new EpubToolkitError("cancelled")
          throw streamError
        }
        total += chunk.length
        if (total > activeLimit) {
          streamError = new EpubToolkitError(limitErrorCode, formatByteSize(total))
          throw streamError
        }
        if (chunk.length > 0) {
          chunks.push(chunk)
        }
      })

      let offset = 0
      try {
        while (offset < compressed.length) {
          if (this.signal?.aborted) {
            throw new EpubToolkitError("cancelled")
          }
          const remaining = Math.max(0, activeLimit - total)
          // RFC 1951 max DEFLATE expansion ratio is 1032:1; pace slice size to trip bombs immediately
          const sliceSize = Math.max(32, Math.min(8 * 1024, Math.floor(remaining / 1032)))
          const end = Math.min(offset + sliceSize, compressed.length)
          inflate.push(compressed.subarray(offset, end), end >= compressed.length)
          offset = end
          if (streamError) throw streamError
        }
        if (compressed.length === 0) {
          inflate.push(new Uint8Array(0), true)
        }
      } catch (err) {
        if (err instanceof EpubToolkitError) throw err
        if (streamError) throw streamError
        throw new EpubToolkitError("parseFailed", err instanceof Error ? err.message : String(err))
      }

      output = new Uint8Array(new ArrayBuffer(total))
      let cursor = 0
      for (const chunk of chunks) {
        output.set(chunk, cursor)
        cursor += chunk.length
      }
    }

    if (entry.crc !== 0 && computeCrc32(output) !== entry.crc) {
      throw new EpubToolkitError("parseFailed", `CRC mismatch on ${entry.path}`)
    }

    this.cumulativeBytes += output.byteLength
    if (this.cumulativeBytes > this.limits.maxTotalUnpackedBytes) {
      throw new EpubToolkitError("totalSizeLimitExceeded", formatByteSize(this.cumulativeBytes))
    }

    this.cache.set(entry.path, output)
    return output
  }
}

function stripXmlDoctype(xml: string): string {
  // Neutralize DTD/ENTITY declarations to prevent XXE & Billion Laughs expansion
  return xml
    .replace(/<!DOCTYPE\s+[^[>]*\[[\s\S]*?\]\s*>/gi, "")
    .replace(/<!DOCTYPE\s+[^>]*>/gi, "")
}

function decodeBasicXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const cp = Number.parseInt(hex, 16)
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ""
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const cp = Number.parseInt(dec, 10)
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ""
    })
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
}

function createSafeXmlParser(): XMLParser {
  return new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    textNodeName: "#text",
    removeNSPrefix: true,
    trimValues: true,
    parseTagValue: false,
    parseAttributeValue: false,
    processEntities: false,
  })
}

function toArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return []
  return Array.isArray(val) ? val : [val]
}

function extractXmlText(node: unknown): string {
  if (typeof node === "string") return decodeBasicXmlEntities(node).trim()
  if (typeof node === "number" || typeof node === "boolean") return String(node)
  if (Array.isArray(node)) {
    return node.map(extractXmlText).filter(Boolean).join(" ").trim()
  }
  if (node && typeof node === "object") {
    const record = node as Record<string, unknown>
    if (typeof record["#text"] === "string") {
      return decodeBasicXmlEntities(record["#text"]).trim()
    }
    const parts: string[] = []
    for (const [k, v] of Object.entries(record)) {
      if (k.startsWith("@_")) continue
      const t = extractXmlText(v)
      if (t) parts.push(t)
    }
    return parts.join(" ").trim()
  }
  return ""
}

function stripTagsToPlainText(raw: string): string {
  return decodeBasicXmlEntities(raw)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function parseNavXhtmlToc(
  navXhtml: string,
  navPath: string,
  chapterIndexByPath: ReadonlyMap<string, number>,
): EpubTocItem[] {
  if (typeof DOMParser === "undefined") return []
  const cleaned = stripXmlDoctype(navXhtml).replace(/<\?xml[\s\S]*?\?>/gi, "")
  const doc = new DOMParser().parseFromString(cleaned, "text/html")

  const navElements = Array.from(doc.querySelectorAll("nav"))
  let tocNav = navElements.find((el) => {
    const epubType = (el.getAttribute("epub:type") ?? el.getAttribute("type") ?? "").toLowerCase()
    const role = (el.getAttribute("role") ?? "").toLowerCase()
    return epubType.split(/\s+/).includes("toc") || role === "doc-toc"
  })
  if (!tocNav) {
    tocNav = navElements[0]
  }
  if (!tocNav) return []

  const rootList = tocNav.querySelector("ol, ul")
  if (!rootList) return []

  let counter = 0
  const walkList = (listEl: Element): EpubTocItem[] => {
    const items: EpubTocItem[] = []
    const directLis = Array.from(listEl.children).filter((child) => child.tagName.toLowerCase() === "li")
    for (const li of directLis) {
      const link = Array.from(li.children).find((child) => child.tagName.toLowerCase() === "a")
        ?? li.querySelector(":scope > span > a, :scope > a")
      const labelSpan = Array.from(li.children).find((child) => child.tagName.toLowerCase() === "span")
      const rawLabel = (link?.textContent ?? labelSpan?.textContent ?? "").replace(/\s+/g, " ").trim()
      const rawHref = link?.getAttribute("href")?.trim() ?? ""
      const { pathPart, fragment } = splitHrefAndFragment(rawHref)
      const resolvedPath = pathPart ? resolveEpubRelativePath(navPath, pathPart) ?? "" : ""
      const chapterIndex = resolvedPath
        ? chapterIndexByPath.get(resolvedPath.toLowerCase()) ?? null
        : null

      const nestedList = Array.from(li.children).find(
        (child) => child.tagName.toLowerCase() === "ol" || child.tagName.toLowerCase() === "ul",
      )
      const children = nestedList ? walkList(nestedList) : []

      if (rawLabel || children.length > 0) {
        counter += 1
        items.push({
          id: `toc-${counter}`,
          label: rawLabel || `Section ${counter}`,
          href: rawHref,
          targetPath: resolvedPath,
          fragment,
          chapterIndex,
          children,
        })
      }
    }
    return items
  }

  return walkList(rootList)
}

function parseNcxToc(
  ncxXml: string,
  ncxPath: string,
  chapterIndexByPath: ReadonlyMap<string, number>,
): EpubTocItem[] {
  const parser = createSafeXmlParser()
  let parsed: Record<string, unknown>
  try {
    parsed = parser.parse(stripXmlDoctype(ncxXml)) as Record<string, unknown>
  } catch {
    return []
  }
  const ncx = parsed.ncx as Record<string, unknown> | undefined
  const navMap = ncx?.navMap as Record<string, unknown> | undefined
  if (!navMap) return []

  let counter = 0
  const walkPoints = (points: unknown): EpubTocItem[] => {
    const list = toArray(points)
    const items: EpubTocItem[] = []
    for (const rawPoint of list) {
      if (!rawPoint || typeof rawPoint !== "object") continue
      const point = rawPoint as Record<string, unknown>
      const navLabel = point.navLabel as Record<string, unknown> | undefined
      const label = extractXmlText(navLabel?.text ?? navLabel)
      const content = point.content as Record<string, unknown> | undefined
      const rawHref = typeof content?.["@_src"] === "string" ? content["@_src"].trim() : ""
      const { pathPart, fragment } = splitHrefAndFragment(rawHref)
      const resolvedPath = pathPart ? resolveEpubRelativePath(ncxPath, pathPart) ?? "" : ""
      const chapterIndex = resolvedPath
        ? chapterIndexByPath.get(resolvedPath.toLowerCase()) ?? null
        : null
      const children = walkPoints(point.navPoint)
      if (label || children.length > 0) {
        counter += 1
        items.push({
          id: `ncx-${counter}`,
          label: label || `Section ${counter}`,
          href: rawHref,
          targetPath: resolvedPath,
          fragment,
          chapterIndex,
          children,
        })
      }
    }
    return items
  }

  return walkPoints(navMap.navPoint)
}

function canUseDomPurify(): boolean {
  return typeof window !== "undefined" && typeof DOMPurify.sanitize === "function"
}

/**
 * Sanitizes a raw EPUB chapter XHTML document into strict XSS-free HTML with:
 * - Zero `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, `<style>`, `<link>`, `<base>`, `<svg>`, `on*`
 * - Zero external `http://`/`https://` image tracking pixels or attacker-supplied `blob:` URIs
 * - Verified local raster images rewritten to internal `#epub-img-<imageId>` markers
 * - Internal chapter/anchor links rewritten to `#epub-ch-<idx>` / `#epub-anchor-<token>`
 */
export function sanitizeChapterXhtml(
  rawXhtml: string,
  chapterPath: string,
  imageIdByLowerPath: ReadonlyMap<string, string>,
  chapterIndexByLowerPath: ReadonlyMap<string, number>,
): {
  sanitizedHtml: string
  plainText: string
  extractedTitle: string
  imageIds: string[]
  strippedExternalCount: number
  strippedActiveTagCount: number
} {
  const withoutXmlDecl = stripXmlDoctype(rawXhtml).replace(/<\?xml[\s\S]*?\?>/gi, "")
  const strippedActiveTagCount = (
    withoutXmlDecl.match(/<(?:script|iframe|object|embed|form|style|link|base|svg)\b/gi) ?? []
  ).length

  if (typeof DOMParser === "undefined" || !canUseDomPurify()) {
    return {
      sanitizedHtml: "",
      plainText: "",
      extractedTitle: "",
      imageIds: [],
      strippedExternalCount: 0,
      strippedActiveTagCount,
    }
  }

  const parsedDoc = new DOMParser().parseFromString(withoutXmlDecl, "text/html")
  const titleFromHead = (parsedDoc.querySelector("title")?.textContent ?? "").replace(/\s+/g, " ").trim()
  const body = parsedDoc.body
  if (!body) {
    return {
      sanitizedHtml: "",
      plainText: "",
      extractedTitle: titleFromHead,
      imageIds: [],
      strippedExternalCount: 0,
      strippedActiveTagCount,
    }
  }

  let strippedExternalCount = 0
  const referencedImageIds = new Set<string>()

  // Remove dangerous elements immediately before URI rewriting
  for (const dangerous of Array.from(body.querySelectorAll(STRICT_FORBIDDEN_TAGS.join(",")))) {
    // Check if an <svg> wraps an <image href="...raster..."> (common in EPUB cover wrappers)
    if (dangerous.tagName.toLowerCase() === "svg") {
      const svgImage = dangerous.querySelector("image")
      const rawRef =
        svgImage?.getAttribute("href") ??
        svgImage?.getAttribute("xlink:href") ??
        ""
      const resolved = rawRef ? resolveEpubRelativePath(chapterPath, rawRef) : null
      const matchedId = resolved ? imageIdByLowerPath.get(resolved.toLowerCase()) : undefined
      if (matchedId) {
        const replacementImg = parsedDoc.createElement("img")
        replacementImg.setAttribute("src", `#epub-img-${matchedId}`)
        replacementImg.setAttribute("alt", "Cover")
        dangerous.replaceWith(replacementImg)
        referencedImageIds.add(matchedId)
        continue
      }
    }
    dangerous.remove()
  }

  // Namespace element IDs so chapter anchors never collide with application DOM IDs
  for (const el of Array.from(body.querySelectorAll("[id]"))) {
    const rawId = el.getAttribute("id") ?? ""
    const safeToken = toSafeAnchorToken(rawId)
    if (safeToken) {
      el.setAttribute("id", `epub-anchor-${safeToken}`)
    } else {
      el.removeAttribute("id")
    }
  }

  // Rewrite <img> src strictly to verified local raster assets or strip external/unsafe images
  for (const img of Array.from(body.querySelectorAll("img"))) {
    const rawSrc = (img.getAttribute("src") ?? "").trim()
    img.removeAttribute("srcset")
    if (rawSrc.startsWith("#epub-img-")) {
      continue
    }
    if (!rawSrc) {
      img.remove()
      continue
    }
    if (/^(?:https?:|\/\/|data:|blob:|javascript:|vbscript:)/i.test(rawSrc)) {
      strippedExternalCount += 1
      img.remove()
      continue
    }
    const resolved = resolveEpubRelativePath(chapterPath, rawSrc)
    const imageId = resolved ? imageIdByLowerPath.get(resolved.toLowerCase()) : undefined
    if (imageId) {
      img.setAttribute("src", `#epub-img-${imageId}`)
      referencedImageIds.add(imageId)
    } else {
      strippedExternalCount += 1
      img.remove()
    }
  }

  // Rewrite <a href> strictly to internal #epub-ch-* or #epub-anchor-* anchors
  for (const anchor of Array.from(body.querySelectorAll("a"))) {
    const rawHref = (anchor.getAttribute("href") ?? "").trim()
    if (!rawHref) {
      anchor.removeAttribute("href")
      continue
    }
    if (rawHref.startsWith("#")) {
      const token = toSafeAnchorToken(safeDecodeUri(rawHref.slice(1)))
      if (token) {
        anchor.setAttribute("href", `#epub-anchor-${token}`)
      } else {
        anchor.removeAttribute("href")
      }
      continue
    }
    if (/^(?:https?:|mailto:|\/\/|javascript:|data:|blob:|vbscript:)/i.test(rawHref)) {
      // Strip external & active link targets so ALLOWED_URI_REGEXP permits only # and blob:
      anchor.removeAttribute("href")
      if (/^https?:/i.test(rawHref)) {
        strippedExternalCount += 1
      }
      continue
    }
    const { pathPart, fragment } = splitHrefAndFragment(rawHref)
    const resolvedPath = pathPart ? resolveEpubRelativePath(chapterPath, pathPart) : null
    const targetChapterIdx = resolvedPath
      ? chapterIndexByLowerPath.get(resolvedPath.toLowerCase())
      : undefined
    if (targetChapterIdx !== undefined) {
      const fragToken = fragment ? toSafeAnchorToken(fragment) : ""
      anchor.setAttribute(
        "href",
        fragToken ? `#epub-ch-${targetChapterIdx}--${fragToken}` : `#epub-ch-${targetChapterIdx}`,
      )
    } else {
      anchor.removeAttribute("href")
    }
  }

  // Stage A DOMPurify pass: ONLY `#` anchors allowed — zero remote URLs, zero attacker blob:, zero scripts/iframes/on*
  const sanitizedHtml = DOMPurify.sanitize(body.innerHTML, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: STRICT_FORBIDDEN_TAGS,
    FORBID_ATTR: STRICT_FORBIDDEN_ATTRS,
    ALLOW_DATA_ATTR: false,
    ALLOWED_URI_REGEXP: STAGE_A_URI_REGEXP,
  })

  const postDoc = new DOMParser().parseFromString(sanitizedHtml, "text/html")
  // Drop any stray <img> whose src was stripped by DOMPurify
  for (const img of Array.from(postDoc.body.querySelectorAll("img"))) {
    const src = img.getAttribute("src") ?? ""
    if (!/^#epub-img-[a-z0-9-]+$/i.test(src)) {
      img.remove()
    }
  }

  const finalSanitized = postDoc.body.innerHTML
  const firstHeading = (postDoc.body.querySelector("h1, h2, h3")?.textContent ?? "").replace(/\s+/g, " ").trim()
  const extractedTitle = firstHeading || titleFromHead
  const plainText = (postDoc.body.textContent ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()

  return {
    sanitizedHtml: finalSanitized,
    plainText,
    extractedTitle,
    imageIds: Array.from(referencedImageIds),
    strippedExternalCount,
    strippedActiveTagCount,
  }
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

/**
 * Substitutes internal `#epub-img-<id>` placeholders with locally generated trusted `blob:` URLs,
 * then runs a final strict DOMPurify pass permitting ONLY `blob:` URLs and internal `#` anchors.
 */
export function buildReaderChapterHtml(
  sanitizedHtml: string,
  trustedBlobUrlMap: ReadonlyMap<string, string>,
): string {
  if (!sanitizedHtml || !canUseDomPurify()) return ""

  const withBlobUrls = sanitizedHtml.replace(
    /(<img\b[^>]*\bsrc=")#epub-img-([a-z0-9-]+)(")/gi,
    (_match, prefix: string, imageId: string, suffix: string) => {
      const blobUrl = trustedBlobUrlMap.get(imageId)
      if (blobUrl && blobUrl.startsWith("blob:")) {
        return `${prefix}${escapeHtmlAttribute(blobUrl)}${suffix}`
      }
      return `${prefix}#epub-img-missing${suffix}`
    },
  )

  return DOMPurify.sanitize(withBlobUrls, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: STRICT_FORBIDDEN_TAGS,
    FORBID_ATTR: STRICT_FORBIDDEN_ATTRS,
    ALLOW_DATA_ATTR: false,
    ALLOWED_URI_REGEXP: STAGE_B_URI_REGEXP,
  })
}

/**
 * Parses an internal reader link href (e.g. `#epub-ch-2--sec-1` or `#epub-anchor-note-1`).
 */
export function parseReaderInternalHref(
  href: string,
): { type: "chapter"; chapterIndex: number; anchorId: string | null } | { type: "anchor"; anchorId: string } | null {
  const trimmed = href.trim()
  const chMatch = trimmed.match(/^#epub-ch-(\d+)(?:--([a-zA-Z0-9._-]+))?$/)
  if (chMatch) {
    const idx = Number.parseInt(chMatch[1], 10)
    if (!Number.isSafeInteger(idx) || idx < 0) return null
    return {
      type: "chapter",
      chapterIndex: idx,
      anchorId: chMatch[2] ? `epub-anchor-${chMatch[2]}` : null,
    }
  }
  const anchorMatch = trimmed.match(/^#(epub-anchor-[a-zA-Z0-9._-]+)$/)
  if (anchorMatch) {
    return {
      type: "anchor",
      anchorId: anchorMatch[1],
    }
  }
  return null
}

/**
 * Computes bilingual word count & practical LLM token estimate for RAG workflows.
 */
export function computeRagStats(text: string): RagTextStats {
  if (!text) {
    return {
      chars: 0,
      nonWhitespaceChars: 0,
      cjkChars: 0,
      latinWords: 0,
      words: 0,
      lines: 0,
      estimatedTokens: 0,
    }
  }
  const chars = text.length
  const nonWhitespaceChars = text.replace(/\s/g, "").length
  const cjkMatches = text.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g)
  const cjkChars = cjkMatches ? cjkMatches.length : 0
  const latinMatches = text.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g)
  const latinWords = latinMatches ? latinMatches.length : 0
  const words = cjkChars + latinWords
  const lines = text.split(/\r?\n/).length
  const remainingNonWs = Math.max(0, nonWhitespaceChars - cjkChars - latinWords * 4)
  const estimatedTokens = Math.max(
    words > 0 ? 1 : 0,
    Math.ceil(cjkChars * 1.5 + latinWords * 1.3 + remainingNonWs * 0.35),
  )
  return {
    chars,
    nonWhitespaceChars,
    cjkChars,
    latinWords,
    words,
    lines,
    estimatedTokens,
  }
}

/**
 * Parses an EPUB 2 / EPUB 3 archive completely offline with strict Zip-Slip,
 * decompression bomb, SVG/MIME, and DOMPurify security guards.
 */
export function parseEpubBytes(
  rawBytes: Uint8Array | ArrayBuffer,
  options: {
    fileName?: string
    limits?: EpubParseLimits
    signal?: AbortSignal
  } = {},
): ParsedEpubBook {
  const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes)
  const limits: Required<EpubParseLimits> = {
    maxInputBytes: options.limits?.maxInputBytes ?? EPUB_TOOLKIT_LIMITS.maxInputBytes,
    maxEntries: options.limits?.maxEntries ?? EPUB_TOOLKIT_LIMITS.maxEntries,
    maxSingleEntryBytes: options.limits?.maxSingleEntryBytes ?? EPUB_TOOLKIT_LIMITS.maxSingleEntryBytes,
    maxTotalUnpackedBytes: options.limits?.maxTotalUnpackedBytes ?? EPUB_TOOLKIT_LIMITS.maxTotalUnpackedBytes,
    maxXmlBytes: options.limits?.maxXmlBytes ?? EPUB_TOOLKIT_LIMITS.maxXmlBytes,
    maxChapterHtmlBytes: options.limits?.maxChapterHtmlBytes ?? EPUB_TOOLKIT_LIMITS.maxChapterHtmlBytes,
    maxImagesExtract: options.limits?.maxImagesExtract ?? EPUB_TOOLKIT_LIMITS.maxImagesExtract,
  }

  const zipIndex = inspectEpubZip(bytes, limits)
  const extractor = new BoundedZipExtractor(bytes, limits, options.signal)

  // 1. Parse META-INF/container.xml
  const containerEntry = zipIndex.entriesByLowerPath.get("meta-inf/container.xml")
  if (!containerEntry) {
    throw new EpubToolkitError("missingContainerXml")
  }
  const containerXml = decodeUtf8(extractor.extract(containerEntry, limits.maxXmlBytes))
  const xmlParser = createSafeXmlParser()
  let containerParsed: Record<string, unknown>
  try {
    containerParsed = xmlParser.parse(stripXmlDoctype(containerXml)) as Record<string, unknown>
  } catch (err) {
    throw new EpubToolkitError("missingContainerXml", err instanceof Error ? err.message : String(err))
  }

  const containerObj = containerParsed.container as Record<string, unknown> | undefined
  const rootfilesObj = containerObj?.rootfiles as Record<string, unknown> | undefined
  const rootfiles = toArray(rootfilesObj?.rootfile)
  const opfRootfile =
    rootfiles.find(
      (rf) =>
        rf &&
        typeof rf === "object" &&
        normalizeMime((rf as Record<string, unknown>)["@_media-type"] as string) === "application/oebps-package+xml",
    ) ?? rootfiles[0]

  const rawOpfPath =
    opfRootfile && typeof opfRootfile === "object"
      ? String((opfRootfile as Record<string, unknown>)["@_full-path"] ?? "")
      : ""
  const opfPath = sanitizeArchivePath(safeDecodeUri(rawOpfPath))
  if (!opfPath) {
    throw new EpubToolkitError("missingOpf", rawOpfPath)
  }

  const opfEntry =
    zipIndex.entriesByPath.get(opfPath) ?? zipIndex.entriesByLowerPath.get(opfPath.toLowerCase())
  if (!opfEntry) {
    throw new EpubToolkitError("missingOpf", opfPath)
  }

  // Check optional META-INF/encryption.xml for DRM notice
  const hasDrmNotice = zipIndex.entriesByLowerPath.has("meta-inf/encryption.xml")

  // 2. Parse OPF Package Document
  const opfXml = decodeUtf8(extractor.extract(opfEntry, limits.maxXmlBytes))
  let opfParsed: Record<string, unknown>
  try {
    opfParsed = xmlParser.parse(stripXmlDoctype(opfXml)) as Record<string, unknown>
  } catch (err) {
    throw new EpubToolkitError("missingOpf", err instanceof Error ? err.message : String(err))
  }

  const pkg = opfParsed.package as Record<string, unknown> | undefined
  if (!pkg) {
    throw new EpubToolkitError("missingOpf", "Missing <package> root element")
  }

  const epubVersion = String(pkg["@_version"] ?? "3.0").trim() || "3.0"
  const rawMeta = (pkg.metadata ?? {}) as Record<string, unknown>
  const metaTags = toArray(rawMeta.meta)

  const title = extractXmlText(rawMeta.title) || sanitizeBaseFileName(options.fileName ?? "Untitled EPUB", "Untitled EPUB")
  const creators = toArray(rawMeta.creator).map(extractXmlText).filter(Boolean)
  const language = extractXmlText(rawMeta.language) || "und"
  const publisher = extractXmlText(rawMeta.publisher)
  const identifiers = toArray(rawMeta.identifier).map(extractXmlText).filter(Boolean)
  const identifier = identifiers[0] ?? ""
  const rawDate = extractXmlText(rawMeta.date)
  const modifiedMeta = metaTags.find(
    (m) => m && typeof m === "object" && String((m as Record<string, unknown>)["@_property"] ?? "") === "dcterms:modified",
  )
  const date = rawDate || extractXmlText(modifiedMeta)
  const description = stripTagsToPlainText(extractXmlText(rawMeta.description))
  const rights = extractXmlText(rawMeta.rights)
  const subjects = toArray(rawMeta.subject).map(extractXmlText).filter(Boolean)

  const metadata: EpubMetadata = {
    title,
    creators,
    author: creators.join(", "),
    language,
    publisher,
    identifier,
    date,
    description,
    rights,
    subjects,
    epubVersion,
  }

  // 3. Parse OPF Manifest
  interface ManifestItem {
    id: string
    href: string
    resolvedPath: string
    mediaType: string
    properties: Set<string>
  }

  const manifestObj = pkg.manifest as Record<string, unknown> | undefined
  const rawItems = toArray(manifestObj?.item)
  const manifestById = new Map<string, ManifestItem>()
  const manifestByLowerPath = new Map<string, ManifestItem>()

  let coverManifestId: string | null = null
  const coverMeta = metaTags.find(
    (m) => m && typeof m === "object" && String((m as Record<string, unknown>)["@_name"] ?? "").toLowerCase() === "cover",
  )
  if (coverMeta && typeof coverMeta === "object") {
    const contentId = String((coverMeta as Record<string, unknown>)["@_content"] ?? "").trim()
    if (contentId) coverManifestId = contentId
  }

  let navItem: ManifestItem | null = null
  let ncxItem: ManifestItem | null = null

  for (const rawItem of rawItems) {
    if (!rawItem || typeof rawItem !== "object") continue
    const rec = rawItem as Record<string, unknown>
    const id = String(rec["@_id"] ?? "").trim()
    const href = String(rec["@_href"] ?? "").trim()
    const mediaType = normalizeMime(String(rec["@_media-type"] ?? ""))
    const propStr = String(rec["@_properties"] ?? "").trim()
    const properties = new Set(propStr ? propStr.split(/\s+/).filter(Boolean) : [])
    if (!id || !href) continue

    const resolvedPath = resolveEpubRelativePath(opfPath, href)
    if (!resolvedPath) continue

    const item: ManifestItem = { id, href, resolvedPath, mediaType, properties }
    manifestById.set(id, item)
    manifestByLowerPath.set(resolvedPath.toLowerCase(), item)

    if (properties.has("cover-image")) {
      coverManifestId = id
    }
    if (properties.has("nav")) {
      navItem = item
    }
    if (mediaType === "application/x-dtbncx+xml") {
      ncxItem = item
    }
  }

  // 4. Parse Spine
  const spineObj = pkg.spine as Record<string, unknown> | undefined
  const spineTocId = typeof spineObj?.["@_toc"] === "string" ? spineObj["@_toc"].trim() : ""
  if (spineTocId && manifestById.has(spineTocId)) {
    ncxItem = manifestById.get(spineTocId) ?? ncxItem
  }

  const rawItemRefs = toArray(spineObj?.itemref)
  const spineItems: Array<{ idref: string; item: ManifestItem; linear: boolean }> = []
  for (const ref of rawItemRefs) {
    if (!ref || typeof ref !== "object") continue
    const rec = ref as Record<string, unknown>
    const idref = String(rec["@_idref"] ?? "").trim()
    const linear = String(rec["@_linear"] ?? "yes").toLowerCase() !== "no"
    const item = manifestById.get(idref)
    if (item) {
      spineItems.push({ idref, item, linear })
    }
  }

  const readableSpine = spineItems.some((s) => s.linear)
    ? spineItems.filter((s) => s.linear)
    : spineItems

  if (readableSpine.length === 0) {
    throw new EpubToolkitError("noChapters")
  }

  // 5. Extract validated safe raster images (PNG / JPEG / GIF / WebP; exclude SVG)
  const images: EpubImageAsset[] = []
  const imageIdByLowerPath = new Map<string, string>()
  let skippedSvgImages = 0
  let coverImageId: string | null = null
  const seenImageLowerPaths = new Set<string>()

  const considerImageCandidate = (
    zipEntry: ZipEntryMeta,
    declaredMime?: string,
    manifestItemId?: string,
  ) => {
    const lowerPath = zipEntry.path.toLowerCase()
    if (seenImageLowerPaths.has(lowerPath)) return
    seenImageLowerPaths.add(lowerPath)

    const normMime = normalizeMime(declaredMime)
    if (normMime === "image/svg+xml" || lowerPath.endsWith(".svg") || lowerPath.endsWith(".svgz")) {
      skippedSvgImages += 1
      return
    }
    if (images.length >= limits.maxImagesExtract) return

    const rawImgBytes = extractor.extract(zipEntry)
    const detected = detectSafeRasterImage(rawImgBytes, normMime)
    if (!detected) return

    const idx = images.length + 1
    const id = `img-${String(idx).padStart(3, "0")}`
    const rawBaseName = zipEntry.path.split("/").pop() ?? `${id}.${detected.extension}`
    const safeFileBase = sanitizeExportSegment(rawBaseName.replace(/\.[^.]+$/, ""), id)
    const filename = `${safeFileBase}.${detected.extension}`
    const isCover =
      (coverManifestId !== null && manifestItemId === coverManifestId) ||
      (coverImageId === null && /cover/i.test(zipEntry.path))

    if (isCover) {
      coverImageId = id
    }

    images.push({
      id,
      path: zipEntry.path,
      filename,
      mimeType: detected.mimeType,
      extension: detected.extension,
      bytes: rawImgBytes,
      size: rawImgBytes.byteLength,
      isCover,
      width: detected.width,
      height: detected.height,
    })
    imageIdByLowerPath.set(lowerPath, id)
  }

  // Pass 1: manifest image items
  for (const item of manifestById.values()) {
    const lowerPath = item.resolvedPath.toLowerCase()
    const isImageCandidate =
      item.mediaType.startsWith("image/") ||
      /\.(?:png|jpe?g|gif|webp|svg|svgz)$/i.test(lowerPath)
    if (!isImageCandidate) continue
    const zipEntry = zipIndex.entriesByLowerPath.get(lowerPath)
    if (zipEntry) {
      considerImageCandidate(zipEntry, item.mediaType, item.id)
    }
  }

  // Pass 2: any unmanifested raster/svg files inside the archive
  for (const zipEntry of zipIndex.allEntries) {
    const lowerPath = zipEntry.path.toLowerCase()
    if (/\.(?:png|jpe?g|gif|webp|svg|svgz)$/i.test(lowerPath)) {
      considerImageCandidate(zipEntry)
    }
  }

  // Ensure exact cover flag consistency
  if (coverImageId) {
    for (const img of images) {
      img.isCover = img.id === coverImageId
    }
  }

  // 6. Map chapter paths -> spine indices
  const chapterIndexByLowerPath = new Map<string, number>()
  readableSpine.forEach((entry, index) => {
    chapterIndexByLowerPath.set(entry.item.resolvedPath.toLowerCase(), index)
  })

  // 7. Parse & sanitize each spine chapter
  const chapters: EpubChapter[] = []
  let totalStrippedExternal = 0
  let totalStrippedActive = 0

  for (let i = 0; i < readableSpine.length; i += 1) {
    const spineEntry = readableSpine[i]
    const zipEntry = zipIndex.entriesByLowerPath.get(spineEntry.item.resolvedPath.toLowerCase())
    if (!zipEntry) continue

    const rawBytesChapter = extractor.extract(zipEntry, limits.maxChapterHtmlBytes)
    const rawXhtml = decodeUtf8(rawBytesChapter)
    const sanitized = sanitizeChapterXhtml(
      rawXhtml,
      zipEntry.path,
      imageIdByLowerPath,
      chapterIndexByLowerPath,
    )

    totalStrippedExternal += sanitized.strippedExternalCount
    totalStrippedActive += sanitized.strippedActiveTagCount
    const stats = computeRagStats(sanitized.plainText)

    chapters.push({
      index: chapters.length,
      idref: spineEntry.idref,
      path: zipEntry.path,
      title: sanitized.extractedTitle || `Chapter ${chapters.length + 1}`,
      byteSize: rawBytesChapter.byteLength,
      sanitizedHtml: sanitized.sanitizedHtml,
      plainText: sanitized.plainText,
      wordCount: stats.words,
      estimatedTokens: stats.estimatedTokens,
      imageIds: sanitized.imageIds,
      strippedExternalCount: sanitized.strippedExternalCount,
      strippedActiveTagCount: sanitized.strippedActiveTagCount,
    })
  }

  if (chapters.length === 0) {
    throw new EpubToolkitError("noChapters")
  }

  // Rebuild exact path -> final chapter index map
  const finalChapterIndexByLowerPath = new Map<string, number>()
  for (const ch of chapters) {
    finalChapterIndexByLowerPath.set(ch.path.toLowerCase(), ch.index)
  }

  // 8. Parse TOC (EPUB 3 nav.xhtml preferred, fallback to EPUB 2 toc.ncx, fallback to spine)
  let toc: EpubTocItem[] = []
  if (navItem) {
    const navEntry = zipIndex.entriesByLowerPath.get(navItem.resolvedPath.toLowerCase())
    if (navEntry) {
      const navXhtml = decodeUtf8(extractor.extract(navEntry, limits.maxXmlBytes))
      toc = parseNavXhtmlToc(navXhtml, navEntry.path, finalChapterIndexByLowerPath)
    }
  }
  if (toc.length === 0 && ncxItem) {
    const ncxEntry = zipIndex.entriesByLowerPath.get(ncxItem.resolvedPath.toLowerCase())
    if (ncxEntry) {
      const ncxXml = decodeUtf8(extractor.extract(ncxEntry, limits.maxXmlBytes))
      toc = parseNcxToc(ncxXml, ncxEntry.path, finalChapterIndexByLowerPath)
    }
  }
  if (toc.length === 0) {
    toc = chapters.map((ch) => ({
      id: `spine-toc-${ch.index + 1}`,
      label: ch.title,
      href: ch.path,
      targetPath: ch.path,
      fragment: "",
      chapterIndex: ch.index,
      children: [],
    }))
  }

  // 9. Compute resource breakdown across all safe archive entries
  const resources: EpubResourceBreakdown = {
    chaptersCount: 0,
    chaptersBytes: 0,
    imagesCount: 0,
    imagesBytes: 0,
    stylesCount: 0,
    stylesBytes: 0,
    fontsCount: 0,
    fontsBytes: 0,
    otherCount: 0,
    otherBytes: 0,
    totalEntries: zipIndex.allEntries.length,
    totalUnpackedBytes: 0,
  }

  for (const entry of zipIndex.allEntries) {
    const lower = entry.path.toLowerCase()
    const mItem = manifestByLowerPath.get(lower)
    const mime = mItem?.mediaType ?? ""
    resources.totalUnpackedBytes += entry.originalSize

    if (
      finalChapterIndexByLowerPath.has(lower) ||
      mime.includes("xhtml") ||
      mime === "text/html" ||
      /\.(?:xhtml|html|htm)$/i.test(lower)
    ) {
      resources.chaptersCount += 1
      resources.chaptersBytes += entry.originalSize
    } else if (mime.startsWith("image/") || /\.(?:png|jpe?g|gif|webp|svg|bmp)$/i.test(lower)) {
      resources.imagesCount += 1
      resources.imagesBytes += entry.originalSize
    } else if (mime === "text/css" || lower.endsWith(".css")) {
      resources.stylesCount += 1
      resources.stylesBytes += entry.originalSize
    } else if (mime.startsWith("font/") || /\.(?:woff2?|ttf|otf|eot)$/i.test(lower)) {
      resources.fontsCount += 1
      resources.fontsBytes += entry.originalSize
    } else {
      resources.otherCount += 1
      resources.otherBytes += entry.originalSize
    }
  }

  const fileName = options.fileName?.trim() || `${sanitizeBaseFileName(metadata.title)}.epub`

  return {
    fileName,
    fileSize: bytes.byteLength,
    baseName: sanitizeBaseFileName(fileName, sanitizeBaseFileName(metadata.title)),
    opfPath,
    metadata,
    toc,
    chapters,
    images,
    coverImageId,
    resources,
    security: {
      blockedPaths: zipIndex.blockedPaths,
      skippedSvgImages,
      strippedExternalResources: totalStrippedExternal,
      strippedActiveTags: totalStrippedActive,
      hasDrmNotice,
    },
  }
}

/**
 * Searches all chapters for a keyword (case-insensitive) and returns match counts & snippets.
 */
export function searchEpubChapters(book: ParsedEpubBook, rawQuery: string): ChapterSearchHit[] {
  const query = rawQuery.trim()
  if (!query) return []
  const needle = query.toLowerCase()
  const hits: ChapterSearchHit[] = []

  for (const chapter of book.chapters) {
    const haystack = chapter.plainText
    const lower = haystack.toLowerCase()
    let pos = lower.indexOf(needle)
    if (pos < 0) continue

    const firstPos = pos
    let count = 0
    while (pos >= 0) {
      count += 1
      pos = lower.indexOf(needle, pos + needle.length)
    }

    const start = Math.max(0, firstPos - 40)
    const end = Math.min(haystack.length, firstPos + query.length + 70)
    const prefix = start > 0 ? "…" : ""
    const suffix = end < haystack.length ? "…" : ""
    const snippet = `${prefix}${haystack.slice(start, end).replace(/\s+/g, " ").trim()}${suffix}`

    hits.push({
      chapterIndex: chapter.index,
      chapterTitle: chapter.title,
      matchCount: count,
      snippet,
    })
  }

  return hits
}

function escapeYamlString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/\r?\n/g, " ")}"`
}

function createTurndownService(
  imagesById: ReadonlyMap<string, EpubImageAsset>,
  includeImageRefs: boolean,
): TurndownService {
  const service = new TurndownService({
    headingStyle: "atx",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    fence: "```",
    emDelimiter: "*",
    strongDelimiter: "**",
    hr: "---",
  })

  // GFM Strikethrough
  service.addRule("gfmStrikethrough", {
    filter: ["del", "s"],
    replacement: (content) => (content.trim() ? `~~${content.trim()}~~` : ""),
  })

  // GFM Tables
  service.addRule("gfmTable", {
    filter: "table",
    replacement: (_content, node) => {
      const tableEl = node as HTMLTableElement
      const rows = Array.from(tableEl.querySelectorAll("tr"))
      if (rows.length === 0) return ""
      const matrix = rows.map((tr) =>
        Array.from(tr.querySelectorAll("th, td")).map((cell) =>
          (cell.textContent ?? "")
            .replace(/\s+/g, " ")
            .replace(/\|/g, "\\|")
            .trim(),
        ),
      )
      const colCount = Math.max(...matrix.map((r) => r.length), 1)
      const normalizeRow = (cells: string[]) => {
        const padded = [...cells]
        while (padded.length < colCount) padded.push("")
        return `| ${padded.join(" | ")} |`
      }
      const header = normalizeRow(matrix[0])
      const separator = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`
      const bodyRows = matrix.slice(1).map(normalizeRow)
      return `\n\n${[header, separator, ...bodyRows].join("\n")}\n\n`
    },
  })

  // Internal EPUB images (#epub-img-<id>) -> ![alt](images/<filename>) or stripped
  service.addRule("epubImage", {
    filter: "img",
    replacement: (_content, node) => {
      if (!includeImageRefs) return ""
      const el = node as HTMLImageElement
      const src = el.getAttribute("src") ?? ""
      const match = src.match(/^#epub-img-([a-z0-9-]+)$/i)
      if (!match) return ""
      const asset = imagesById.get(match[1])
      if (!asset) return ""
      const alt = (el.getAttribute("alt") ?? asset.filename).replace(/[\r\n[\]]+/g, " ").trim()
      return `![${alt}](images/${asset.filename})`
    },
  })

  // Internal EPUB navigation links -> clean plain text so RAG output stays noise-free
  service.addRule("epubInternalLink", {
    filter: (node) => node.nodeName === "A",
    replacement: (content) => content,
  })

  return service
}

/**
 * Converts a single sanitized EPUB chapter into clean GFM Markdown.
 */
export function convertChapterToMarkdown(
  book: ParsedEpubBook,
  chapter: EpubChapter,
  options: MarkdownExportOptions = DEFAULT_MARKDOWN_EXPORT_OPTIONS,
): string {
  const imagesById = new Map(book.images.map((img) => [img.id, img]))
  const turndown = createTurndownService(imagesById, options.includeImageRefs)
  let bodyMd = turndown.turndown(chapter.sanitizedHtml || "")

  if (options.collapseBlankLines) {
    bodyMd = bodyMd
      .replace(/[ \t]+$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  } else {
    bodyMd = bodyMd.trim()
  }

  if (!options.includeFrontmatter) {
    return bodyMd
  }

  const frontmatterLines = [
    "---",
    `title: ${escapeYamlString(book.metadata.title)}`,
    ...(book.metadata.author ? [`author: ${escapeYamlString(book.metadata.author)}`] : []),
    `chapter: ${escapeYamlString(chapter.title)}`,
    `chapter_index: ${chapter.index + 1}`,
    `language: ${escapeYamlString(book.metadata.language)}`,
    "---",
    "",
  ]
  return `${frontmatterLines.join("\n")}${bodyMd}`
}

/**
 * Builds a single merged GFM Markdown document from selected chapter indices.
 */
export function buildMergedChaptersMarkdown(
  book: ParsedEpubBook,
  selectedIndices: number[],
  options: MarkdownExportOptions = DEFAULT_MARKDOWN_EXPORT_OPTIONS,
): string {
  const ordered = Array.from(new Set(selectedIndices))
    .filter((idx) => idx >= 0 && idx < book.chapters.length)
    .sort((a, b) => a - b)

  if (ordered.length === 0) {
    throw new EpubToolkitError("noSelection")
  }

  const perChapterOpts: MarkdownExportOptions = {
    ...options,
    includeFrontmatter: false,
  }
  const sections = ordered.map((idx) => {
    const ch = book.chapters[idx]
    const md = convertChapterToMarkdown(book, ch, perChapterOpts)
    const startsWithHeading = /^#{1,6}\s+/.test(md)
    return startsWithHeading ? md : `## ${ch.title}\n\n${md}`
  })

  const separator = options.chapterSeparator === "hr" ? "\n\n---\n\n" : "\n\n"
  let merged = sections.join(separator)
  if (options.collapseBlankLines) {
    merged = merged.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim()
  }

  if (!options.includeFrontmatter) {
    return merged
  }

  const fm = [
    "---",
    `title: ${escapeYamlString(book.metadata.title)}`,
    ...(book.metadata.author ? [`author: ${escapeYamlString(book.metadata.author)}`] : []),
    `language: ${escapeYamlString(book.metadata.language)}`,
    `chapters_exported: ${ordered.length}`,
    "---",
    "",
  ]
  return `${fm.join("\n")}${merged}`
}

/**
 * Builds a single merged clean plain-text (.txt) export from selected chapter indices.
 */
export function buildMergedChaptersPlainText(
  book: ParsedEpubBook,
  selectedIndices: number[],
): string {
  const ordered = Array.from(new Set(selectedIndices))
    .filter((idx) => idx >= 0 && idx < book.chapters.length)
    .sort((a, b) => a - b)

  if (ordered.length === 0) {
    throw new EpubToolkitError("noSelection")
  }

  const headerLines = [
    book.metadata.title,
    ...(book.metadata.author ? [book.metadata.author] : []),
    "=".repeat(40),
    "",
  ]

  const sections = ordered.map((idx) => {
    const ch = book.chapters[idx]
    const body = ch.plainText.replace(/\n{3,}/g, "\n\n").trim()
    return `${ch.title}\n${"-".repeat(Math.min(40, Math.max(8, ch.title.length)))}\n\n${body}`
  })

  return `${headerLines.join("\n")}${sections.join("\n\n\n")}\n`
}

/**
 * Packages selected chapters as numbered, Zip-Slip-free Markdown files (`01-slug.md`, `02-slug.md`, ...).
 */
export function buildChaptersMarkdownZip(
  book: ParsedEpubBook,
  selectedIndices: number[],
  options: MarkdownExportOptions = DEFAULT_MARKDOWN_EXPORT_OPTIONS,
): { bytes: Uint8Array<ArrayBuffer>; fileName: string; entryNames: string[] } {
  const ordered = Array.from(new Set(selectedIndices))
    .filter((idx) => idx >= 0 && idx < book.chapters.length)
    .sort((a, b) => a - b)

  if (ordered.length === 0) {
    throw new EpubToolkitError("noSelection")
  }

  const padWidth = Math.max(2, String(book.chapters.length).length)
  const files: Zippable = {}
  const usedNames = new Set<string>()
  const entryNames: string[] = []
  let totalBytes = 0

  for (const idx of ordered) {
    const chapter = book.chapters[idx]
    const md = convertChapterToMarkdown(book, chapter, options)
    const encoded = encodeUtf8(md)
    totalBytes += encoded.byteLength
    if (totalBytes > EPUB_TOOLKIT_LIMITS.maxExportZipBytes) {
      throw new EpubToolkitError("exportFailed", "Export ZIP size budget exceeded")
    }

    const prefix = String(chapter.index + 1).padStart(padWidth, "0")
    const slug = sanitizeExportSegment(chapter.title, `chapter-${prefix}`)
    let candidate = `${prefix}-${slug}.md`
    let dedup = 2
    while (usedNames.has(candidate.toLowerCase())) {
      candidate = `${prefix}-${slug}-${dedup}.md`
      dedup += 1
    }
    usedNames.add(candidate.toLowerCase())
    files[candidate] = [encoded, { level: 6 }]
    entryNames.push(candidate)
  }

  const zipped = zipSync(files)
  const out = toOwnedBytes(zipped)
  if (out.byteLength > EPUB_TOOLKIT_LIMITS.maxExportZipBytes) {
    throw new EpubToolkitError("exportFailed", "Export ZIP exceeds 200 MB limit")
  }
  return {
    bytes: out,
    fileName: `${book.baseName}-chapters-md.zip`,
    entryNames,
  }
}

/**
 * Packages all extracted safe raster images into a single `.zip` archive with deduplicated safe filenames.
 */
export function buildImagesZip(
  book: ParsedEpubBook,
): { bytes: Uint8Array<ArrayBuffer>; fileName: string; entryNames: string[] } {
  if (book.images.length === 0) {
    throw new EpubToolkitError("noSelection")
  }

  const files: Zippable = {}
  const usedNames = new Set<string>()
  const entryNames: string[] = []
  let totalBytes = 0

  for (const img of book.images) {
    totalBytes += img.bytes.byteLength
    if (totalBytes > EPUB_TOOLKIT_LIMITS.maxExportZipBytes) {
      throw new EpubToolkitError("exportFailed", "Images ZIP exceeds 200 MB limit")
    }
    const basePart = img.isCover ? `00-cover` : sanitizeExportSegment(img.filename.replace(/\.[^.]+$/, ""), img.id)
    let candidate = `${basePart}.${img.extension}`
    let dedup = 2
    while (usedNames.has(candidate.toLowerCase())) {
      candidate = `${basePart}-${dedup}.${img.extension}`
      dedup += 1
    }
    usedNames.add(candidate.toLowerCase())
    // Already compressed raster images store efficiently at level 0
    files[candidate] = [toOwnedBytes(img.bytes), { level: 0 }]
    entryNames.push(candidate)
  }

  const zipped = zipSync(files)
  return {
    bytes: toOwnedBytes(zipped),
    fileName: `${book.baseName}-images.zip`,
    entryNames,
  }
}

// ============================================================================
// Built-in Bilingual + Illustrated EPUB 3 Sample Synthesizer (Pure TS + fflate)
// ============================================================================

function writePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length, false)
  for (let i = 0; i < 4; i += 1) {
    out[4 + i] = type.charCodeAt(i)
  }
  out.set(data, 8)
  const crcInput = out.subarray(4, 8 + data.length)
  view.setUint32(8 + data.length, computeCrc32(crcInput), false)
  return out
}

/**
 * Generates a valid, visually crisp solid/gradient geometric PNG completely in memory.
 */
export function createSamplePngBytes(
  width: number,
  height: number,
  palette: { topRgb: [number, number, number]; bottomRgb: [number, number, number]; accentRgb: [number, number, number] },
): Uint8Array<ArrayBuffer> {
  const rawStride = 1 + width * 3
  const raw = new Uint8Array(rawStride * height)
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rawStride
    raw[rowStart] = 0 // filter None
    const t = height > 1 ? y / (height - 1) : 0
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 3
      const inBanner = y >= Math.floor(height * 0.25) && y <= Math.floor(height * 0.45) && x >= Math.floor(width * 0.14) && x <= Math.floor(width * 0.86)
      const inStripe = y >= Math.floor(height * 0.62) && y <= Math.floor(height * 0.68) && x >= Math.floor(width * 0.2) && x <= Math.floor(width * 0.8)
      if (inBanner || inStripe) {
        raw[px] = palette.accentRgb[0]
        raw[px + 1] = palette.accentRgb[1]
        raw[px + 2] = palette.accentRgb[2]
      } else {
        raw[px] = Math.round(palette.topRgb[0] + (palette.bottomRgb[0] - palette.topRgb[0]) * t)
        raw[px + 1] = Math.round(palette.topRgb[1] + (palette.bottomRgb[1] - palette.topRgb[1]) * t)
        raw[px + 2] = Math.round(palette.topRgb[2] + (palette.bottomRgb[2] - palette.topRgb[2]) * t)
      }
    }
  }

  const ihdr = new Uint8Array(13)
  const ihdrView = new DataView(ihdr.buffer)
  ihdrView.setUint32(0, width, false)
  ihdrView.setUint32(4, height, false)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const compressedIdat = zlibSync(raw, { level: 6 })
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const cIhdr = writePngChunk("IHDR", ihdr)
  const cIdat = writePngChunk("IDAT", compressedIdat)
  const cIend = writePngChunk("IEND", new Uint8Array(0))

  const totalLen = sig.length + cIhdr.length + cIdat.length + cIend.length
  const png = new Uint8Array(new ArrayBuffer(totalLen))
  let offset = 0
  for (const part of [sig, cIhdr, cIdat, cIend]) {
    png.set(part, offset)
    offset += part.length
  }
  return png
}

/**
 * Synthesizes a valid multi-chapter bilingual (Chinese + English) illustrated EPUB 3.0 archive in memory.
 */
export function buildSampleEpubBytes(): Uint8Array<ArrayBuffer> {
  const coverPng = createSamplePngBytes(240, 320, {
    topRgb: [37, 99, 235],
    bottomRgb: [30, 58, 138],
    accentRgb: [224, 242, 254],
  })
  const diagramPng = createSamplePngBytes(320, 180, {
    topRgb: [15, 118, 110],
    bottomRgb: [19, 78, 74],
    accentRgb: [204, 251, 241],
  })

  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`

  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">urn:isbn:978-0-000-00350-1</dc:identifier>
    <dc:title>离线 EPUB 3 工程手册 · Local EPUB 3 Handbook</dc:title>
    <dc:creator>Tool Website Editorial</dc:creator>
    <dc:language>zh-CN</dc:language>
    <dc:publisher>Local Web Workbench Press</dc:publisher>
    <dc:date>2026-01-15</dc:date>
    <dc:description>一本内置的中英双语 EPUB 3 演示电子书，用于验证离线零 iframe 安全阅读、OPF 元数据与插图提取，以及面向 RAG 知识库的 Markdown 章节批量导出。</dc:description>
    <dc:subject>EPUB 3</dc:subject>
    <dc:subject>Markdown &amp; RAG</dc:subject>
    <dc:subject>Browser Security</dc:subject>
    <meta property="dcterms:modified">2026-01-15T08:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="cover-img" href="images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="arch-img" href="images/architecture.png" media-type="image/png"/>
    <item id="ch1" href="text/ch01-intro.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="text/ch02-architecture.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch3" href="text/ch03-rag-guide.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="ch3"/>
  </spine>
</package>`

  const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="zh-CN">
<head><title>目录</title></head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>目录</h1>
    <ol>
      <li>
        <a href="text/ch01-intro.xhtml">第 1 章 离线安全阅读导览</a>
        <ol>
          <li><a href="text/ch01-intro.xhtml#note-security">安全沙盒说明</a></li>
        </ol>
      </li>
      <li><a href="text/ch02-architecture.xhtml">Chapter 2 · EPUB 3 Package &amp; Architecture</a></li>
      <li><a href="text/ch03-rag-guide.xhtml">第 3 章 RAG 知识库 Markdown 切片实践</a></li>
    </ol>
  </nav>
</body>
</html>`

  const tocNcx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="urn:isbn:978-0-000-00350-1"/></head>
  <docTitle><text>离线 EPUB 3 工程手册</text></docTitle>
  <navMap>
    <navPoint id="np-1" playOrder="1">
      <navLabel><text>第 1 章 离线安全阅读导览</text></navLabel>
      <content src="text/ch01-intro.xhtml"/>
    </navPoint>
    <navPoint id="np-2" playOrder="2">
      <navLabel><text>Chapter 2 · EPUB 3 Package &amp; Architecture</text></navLabel>
      <content src="text/ch02-architecture.xhtml"/>
    </navPoint>
    <navPoint id="np-3" playOrder="3">
      <navLabel><text>第 3 章 RAG 知识库 Markdown 切片实践</text></navLabel>
      <content src="text/ch03-rag-guide.xhtml"/>
    </navPoint>
  </navMap>
</ncx>`

  const ch1Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN">
<head><title>第 1 章 离线安全阅读导览</title></head>
<body>
  <h1>第 1 章 离线安全阅读导览</h1>
  <p>欢迎阅读内置示例电子书。本工具完全在浏览器本地解包 <code>.epub</code> 容器，不上传任何文件内容，也不使用 <code>iframe</code> 渲染章节。</p>
  <p>您可以点击 <a href="#note-security">页内安全说明锚点</a>，或直接跳转至 <a href="ch02-architecture.xhtml">第 2 章（架构与插图）</a> 测试应用内无缝跳转。</p>
  <blockquote>
    <p>Privacy-first local reading: every XHTML document is sanitized through DOMPurify before entering the DOM.</p>
  </blockquote>
  <h2 id="note-security">1.1 零 iframe 与防追踪设计</h2>
  <ul>
    <li>强制拦截 Zip-Slip 路径穿越（<code>../</code>）与高压缩比解压炸弹。</li>
    <li>仅允许本工具生成的安全位图 <code>blob:</code> URL 与内部 <code>#</code> 锚点，阻断远程追踪像素与 XSS 脚本。</li>
    <li>支持按章导出干净的 GFM Markdown 与估算 Token 统计。</li>
  </ul>
</body>
</html>`

  const ch2Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
<head><title>Chapter 2 · EPUB 3 Package &amp; Architecture</title></head>
<body>
  <h1>Chapter 2 · EPUB 3 Package &amp; Architecture</h1>
  <p>An EPUB 3 publication is a standard ZIP container beginning with an uncompressed <code>mimetype</code> entry, followed by <code>META-INF/container.xml</code> and an OPF package document.</p>
  <figure>
    <img src="../images/architecture.png" alt="EPUB 3 Pipeline Architecture Diagram"/>
    <figcaption>Figure 2.1 — Local EPUB unpack, sanitize, and Markdown export pipeline.</figcaption>
  </figure>
  <h2>2.1 Core Container Files</h2>
  <table>
    <thead>
      <tr><th>File Path</th><th>Role</th><th>Spec</th></tr>
    </thead>
    <tbody>
      <tr><td>META-INF/container.xml</td><td>Locates the root OPF package</td><td>OCF 3.0</td></tr>
      <tr><td>OEBPS/content.opf</td><td>Metadata, manifest, and reading spine</td><td>OPF 3.0</td></tr>
      <tr><td>OEBPS/nav.xhtml</td><td>Hierarchical table of contents</td><td>EPUB 3 Nav</td></tr>
    </tbody>
  </table>
  <p>Continue to <a href="ch03-rag-guide.xhtml">Chapter 3 (RAG Export Guide)</a>.</p>
</body>
</html>`

  const ch3Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN">
<head><title>第 3 章 RAG 知识库 Markdown 切片实践</title></head>
<body>
  <h1>第 3 章 RAG 知识库 Markdown 切片实践</h1>
  <p>在构建大语言模型（LLM）知识库与检索增强生成（RAG）管线时，直接切分原始 HTML 往往会引入大量无意义标签与样式噪声。将 EPUB 章节转换为规范的 <strong>GFM Markdown</strong> 并附带 YAML Frontmatter 可以显著提升语义检索召回质量。</p>
  <h2>3.1 推荐导出策略</h2>
  <ol>
    <li>勾选需要入库的章节，排除版权页或空白页。</li>
    <li>开启 <strong>YAML Frontmatter</strong>，保留书名、作者与章节编号元数据。</li>
    <li>批量下载编号分章 <code>.zip</code>，或导出单文件合并 <code>.md</code> / <code>.txt</code> 直接喂入切片器。</li>
  </ol>
  <pre><code>---
title: "Local EPUB 3 Handbook"
chapter_index: 3
---</code></pre>
  <p>阅读完毕？点击 <a href="ch01-intro.xhtml">返回第 1 章开头</a>。</p>
</body>
</html>`

  const archive: Zippable = {
    mimetype: [encodeUtf8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": [encodeUtf8(containerXml), { level: 6 }],
    "OEBPS/content.opf": [encodeUtf8(contentOpf), { level: 6 }],
    "OEBPS/nav.xhtml": [encodeUtf8(navXhtml), { level: 6 }],
    "OEBPS/toc.ncx": [encodeUtf8(tocNcx), { level: 6 }],
    "OEBPS/images/cover.png": [coverPng, { level: 0 }],
    "OEBPS/images/architecture.png": [diagramPng, { level: 0 }],
    "OEBPS/text/ch01-intro.xhtml": [encodeUtf8(ch1Xhtml), { level: 6 }],
    "OEBPS/text/ch02-architecture.xhtml": [encodeUtf8(ch2Xhtml), { level: 6 }],
    "OEBPS/text/ch03-rag-guide.xhtml": [encodeUtf8(ch3Xhtml), { level: 6 }],
  }

  return toOwnedBytes(zipSync(archive))
}

export function createSampleEpubFile(): File {
  const bytes = buildSampleEpubBytes()
  return new File([bytes], "sample-epub3-handbook.epub", {
    type: "application/epub+zip",
  })
}
