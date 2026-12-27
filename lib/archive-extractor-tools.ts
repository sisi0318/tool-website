import {
  gzipSync,
  Gunzip,
  Inflate,
  Zip,
  ZipDeflate,
  ZipPassThrough,
  type FlateError,
} from "fflate"
import { Decompress as ZstdDecompress } from "fzstd"
import { createTarDecoder, packTar, type ParsedTarEntry } from "modern-tar"

import { concatByteChunks, crc32 } from "@/lib/compression-files"

export const LIBARCHIVE_VERSION = "2.0.2"
export const LIBARCHIVE_RUNTIME_PATH = `/libarchive/${LIBARCHIVE_VERSION}/libarchive-browser.mjs`
export const LIBARCHIVE_WASM_PATH = `/libarchive/${LIBARCHIVE_VERSION}/libarchive.wasm`

export const ARCHIVE_EXTRACTOR_LIMITS = {
  maxInputBytes: 200 * 1024 * 1024, // 200 MB input archive limit
  maxEntries: 10_000, // 10,000 entries max
  maxSingleFileBytes: 150 * 1024 * 1024, // 150 MB single extracted file limit
  maxTotalExtractedBytes: 300 * 1024 * 1024, // 300 MB cumulative decompressed bytes limit
  maxTextPreviewBytes: 512 * 1024, // 512 KB text/code preview limit
  maxImagePreviewBytes: 10 * 1024 * 1024, // 10 MB safe raster preview limit
  maxPathLength: 2048,
  maxPathDepth: 64,
  workerTimeoutMs: 60_000,
} as const

export type ArchiveFormatId =
  | "zip"
  | "7z"
  | "rar"
  | "tar"
  | "tar.gz"
  | "tar.xz"
  | "tar.bz2"
  | "tar.zst"
  | "gz"
  | "xz"
  | "zst"
  | "bz2"
  | "cab"
  | "cpio"
  | "iso"

export type ArchiveEngineKind = "js" | "libarchive"

export type ArchiveNameEncoding =
  | "auto"
  | "utf-8"
  | "gb18030"
  | "big5"
  | "shift_jis"
  | "euc-kr"
  | "windows-1252"

export const ARCHIVE_NAME_ENCODINGS: readonly ArchiveNameEncoding[] = [
  "auto",
  "utf-8",
  "gb18030",
  "big5",
  "shift_jis",
  "euc-kr",
  "windows-1252",
] as const

export type ArchiveRawEntryType =
  | "file"
  | "directory"
  | "symlink"
  | "hardlink"
  | "device"
  | "other"

export type ArchivePathWarning =
  | "leadingSlash"
  | "pathTraversal"
  | "drivePrefix"
  | "nullByte"
  | "controlChar"
  | "backslashNormalized"
  | "symlinkSkipped"
  | "hardlinkSkipped"
  | "deviceSkipped"
  | "unsupportedTypeSkipped"
  | "emptyPathSkipped"
  | "pathTooLong"
  | "depthExceeded"

export type ArchiveSkipReason =
  | "symlink"
  | "hardlink"
  | "device"
  | "unsupportedType"
  | "emptyPath"
  | "pathTooLong"
  | "depthExceeded"

export type ArchiveExtractorErrorCode =
  | "emptyFile"
  | "fileTooLarge"
  | "invalidMime"
  | "unsupportedFormat"
  | "corruptArchive"
  | "encrypted"
  | "invalidPassword"
  | "entryLimitExceeded"
  | "singleFileTooLarge"
  | "totalSizeLimitExceeded"
  | "timeout"
  | "cancelled"
  | "workerLoadFailed"
  | "extractionFailed"
  | "noExtractableEntries"

export class ArchiveExtractorError extends Error {
  constructor(
    public readonly code: ArchiveExtractorErrorCode,
    public readonly detail = "",
  ) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = "ArchiveExtractorError"
  }
}

export interface ArchiveFormatDetection {
  format: ArchiveFormatId | null
  engine: ArchiveEngineKind | null
  detectedBy: "magic" | "extension" | "none"
  rarVersion?: 4 | 5
}

export interface SanitizeArchivePathResult {
  safePath: string
  isDirectory: boolean
  wasSanitized: boolean
  hadTraversal: boolean
  skipped: boolean
  skipReason?: ArchiveSkipReason
  warnings: ArchivePathWarning[]
}

export interface ZipEntryMeta {
  method: number
  crc: number
  dataOffset: number
  compressedSize: number
}

export interface ArchiveEntryRecord {
  id: number
  rawPath: string
  rawNameBytes?: Uint8Array
  utf8Flag?: boolean
  unicodePath?: string
  path: string
  name: string
  extension: string
  type: ArchiveRawEntryType
  isDirectory: boolean
  size: number
  compressedSize?: number
  modifiedAt: number
  encrypted: boolean
  wasSanitized: boolean
  hadTraversal: boolean
  skipped: boolean
  skipReason?: ArchiveSkipReason
  warnings: ArchivePathWarning[]
  blockedReason?: "encrypted" | "oversize" | "unsupportedMethod" | "skippedUnsafe"
  data?: Uint8Array<ArrayBuffer>
  zipMeta?: ZipEntryMeta
  libarchivePath?: string
}

export interface ArchiveSecuritySummary {
  sanitizedPathsCount: number
  traversalSegmentsStrippedCount: number
  skippedSymlinksCount: number
  skippedHardlinksCount: number
  skippedDevicesCount: number
  skippedOtherUnsafeCount: number
  encryptedEntriesCount: number
  oversizeEntriesCount: number
}

export interface ArchiveTreeNode {
  path: string
  name: string
  fileCount: number
  totalSize: number
  children: ArchiveTreeNode[]
}

export type ArchivePreviewKind = "text" | "json" | "code" | "image" | "unsafeText" | "binary"

export interface PureJsArchiveParseResult {
  format: ArchiveFormatId
  engine: "js"
  entries: ArchiveEntryRecord[]
  security: ArchiveSecuritySummary
  totalUnpackedBytes: number
  hasEncryptedEntries: boolean
  supportsEncodingSwitch: boolean
  zipBytes?: Uint8Array<ArrayBuffer>
}

export type ZipCompressionLevel = 0 | 6 | 9

export interface RepackZipSource {
  path: string
  data: Uint8Array
  modifiedAt?: number
  isDirectory?: boolean
}

export interface RepackZipResult {
  bytes: Uint8Array<ArrayBuffer>
  fileCount: number
  totalInputBytes: number
  renamedDuplicates: number
}

const ARCHIVE_EXTENSION_MAP: ReadonlyArray<[string, ArchiveFormatId]> = [
  [".tar.gz", "tar.gz"],
  [".tgz", "tar.gz"],
  [".tar.xz", "tar.xz"],
  [".txz", "tar.xz"],
  [".tar.bz2", "tar.bz2"],
  [".tbz2", "tar.bz2"],
  [".tbz", "tar.bz2"],
  [".tar.zst", "tar.zst"],
  [".tzst", "tar.zst"],
  [".tar.zstd", "tar.zst"],
  [".7z", "7z"],
  [".rar", "rar"],
  [".tar", "tar"],
  [".gz", "gz"],
  [".gzip", "gz"],
  [".xz", "xz"],
  [".zst", "zst"],
  [".zstd", "zst"],
  [".bz2", "bz2"],
  [".zip", "zip"],
  [".cab", "cab"],
  [".cpio", "cpio"],
  [".iso", "iso"],
]

const EXPLICIT_ARCHIVE_MIME_TO_EXT: Readonly<Record<string, string>> = {
  "application/zip": "zip",
  "application/x-zip": "zip",
  "application/x-zip-compressed": "zip",
  "multipart/x-zip": "zip",
  "application/x-7z-compressed": "7z",
  "application/vnd.rar": "rar",
  "application/x-rar-compressed": "rar",
  "application/x-rar": "rar",
  "application/x-tar": "tar",
  "application/tar": "tar",
  "application/gzip": "gz",
  "application/x-gzip": "gz",
  "application/x-tgz": "tar.gz",
  "application/x-compressed-tar": "tar.gz",
  "application/x-xz": "xz",
  "application/x-bzip2": "bz2",
  "application/bzip2": "bz2",
  "application/zstd": "zst",
  "application/x-zstd": "zst",
  "application/vnd.ms-cab-compressed": "cab",
  "application/x-cpio": "cpio",
  "application/x-iso9660-image": "iso",
}

const GENERIC_BINARY_MIMES = new Set([
  "",
  "application/octet-stream",
  "binary/octet-stream",
  "application/x-compressed",
  "application/x-archive",
])

const ALLOWED_ARCHIVE_MIMES = new Set<string>([
  ...Object.keys(EXPLICIT_ARCHIVE_MIME_TO_EXT),
  "application/x-compressed",
  "application/x-archive",
])

const JS_ENGINE_FORMATS = new Set<ArchiveFormatId>([
  "zip",
  "tar",
  "tar.gz",
  "tar.xz",
  "tar.zst",
  "gz",
  "xz",
  "zst",
])

export function getArchiveEngine(format: ArchiveFormatId): ArchiveEngineKind {
  return JS_ENGINE_FORMATS.has(format) ? "js" : "libarchive"
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B"
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const units = ["KB", "MB", "GB"]
  let value = bytes / 1024
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[unitIndex]}`
}

export function getFormatLabel(format: ArchiveFormatId): string {
  switch (format) {
    case "zip":
      return "ZIP"
    case "7z":
      return "7-Zip (.7z)"
    case "rar":
      return "RAR"
    case "tar":
      return "TAR"
    case "tar.gz":
      return "TAR.GZ"
    case "tar.xz":
      return "TAR.XZ"
    case "tar.bz2":
      return "TAR.BZ2"
    case "tar.zst":
      return "TAR.ZST"
    case "gz":
      return "GZip (.gz)"
    case "xz":
      return "XZ (.xz)"
    case "zst":
      return "Zstandard (.zst)"
    case "bz2":
      return "BZip2 (.bz2)"
    case "cab":
      return "CAB"
    case "cpio":
      return "CPIO"
    case "iso":
      return "ISO 9660"
  }
}

export function matchArchiveExtension(fileName: string): ArchiveFormatId | null {
  const lower = fileName.trim().toLowerCase()
  for (const [ext, format] of ARCHIVE_EXTENSION_MAP) {
    if (lower.endsWith(ext)) return format
  }
  return null
}

function bytesMatchAt(bytes: Uint8Array, offset: number, signature: readonly number[]): boolean {
  if (bytes.length < offset + signature.length) return false
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[offset + i] !== signature[i]) return false
  }
  return true
}

export function isTarHeaderBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 512) return false
  // Standard POSIX ustar magic at offset 257 ("ustar\0" or "ustar ")
  if (
    bytesMatchAt(bytes, 257, [0x75, 0x73, 0x74, 0x61, 0x72, 0x00]) ||
    bytesMatchAt(bytes, 257, [0x75, 0x73, 0x74, 0x61, 0x72, 0x20])
  ) {
    return true
  }
  // Fallback: verify traditional v7 TAR header checksum (bytes 148..155)
  let nonZero = false
  for (let i = 0; i < 100; i += 1) {
    if (bytes[i] !== 0) {
      nonZero = true
      break
    }
  }
  if (!nonZero) return false
  let storedStr = ""
  for (let i = 148; i < 156; i += 1) {
    const ch = bytes[i]
    if (ch === 0) break
    storedStr += String.fromCharCode(ch)
  }
  const trimmed = storedStr.trim()
  if (!/^[0-7]+$/.test(trimmed)) return false
  const expected = Number.parseInt(trimmed, 8)
  if (!Number.isFinite(expected)) return false
  let unsignedSum = 0
  let signedSum = 0
  for (let i = 0; i < 512; i += 1) {
    const b = i >= 148 && i < 156 ? 0x20 : bytes[i]
    unsignedSum += b
    signedSum += b > 127 ? b - 256 : b
  }
  return unsignedSum === expected || signedSum === expected
}

export function detectArchiveFormat(
  headerBytes: Uint8Array,
  fileName = "",
): ArchiveFormatDetection {
  const extFormat = matchArchiveExtension(fileName)

  // 1. 7z: 37 7A BC AF 27 1C
  if (bytesMatchAt(headerBytes, 0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) {
    return { format: "7z", engine: "libarchive", detectedBy: "magic" }
  }
  // 2. RAR5: 52 61 72 21 1A 07 01 00
  if (bytesMatchAt(headerBytes, 0, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])) {
    return { format: "rar", engine: "libarchive", detectedBy: "magic", rarVersion: 5 }
  }
  // 3. RAR4: 52 61 72 21 1A 07 00
  if (bytesMatchAt(headerBytes, 0, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00])) {
    return { format: "rar", engine: "libarchive", detectedBy: "magic", rarVersion: 4 }
  }
  // 4. ZIP: PK\x03\x04 or PK\x05\x06 (empty zip) or PK\x07\x08
  if (
    bytesMatchAt(headerBytes, 0, [0x50, 0x4b, 0x03, 0x04]) ||
    bytesMatchAt(headerBytes, 0, [0x50, 0x4b, 0x05, 0x06]) ||
    bytesMatchAt(headerBytes, 0, [0x50, 0x4b, 0x07, 0x08])
  ) {
    return { format: "zip", engine: "js", detectedBy: "magic" }
  }
  // 5. GZip: 1F 8B
  if (bytesMatchAt(headerBytes, 0, [0x1f, 0x8b])) {
    const format: ArchiveFormatId = extFormat === "tar.gz" ? "tar.gz" : "gz"
    return { format, engine: "js", detectedBy: "magic" }
  }
  // 6. XZ: FD 37 7A 58 5A 00
  if (bytesMatchAt(headerBytes, 0, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) {
    const format: ArchiveFormatId = extFormat === "tar.xz" ? "tar.xz" : "xz"
    return { format, engine: "js", detectedBy: "magic" }
  }
  // 7. BZip2: 42 5A 68 ("BZh")
  if (bytesMatchAt(headerBytes, 0, [0x42, 0x5a, 0x68])) {
    const format: ArchiveFormatId = extFormat === "tar.bz2" ? "tar.bz2" : "bz2"
    return { format, engine: "libarchive", detectedBy: "magic" }
  }
  // 8. Zstandard: 28 B5 2F FD
  if (bytesMatchAt(headerBytes, 0, [0x28, 0xb5, 0x2f, 0xfd])) {
    const format: ArchiveFormatId = extFormat === "tar.zst" ? "tar.zst" : "zst"
    return { format, engine: "js", detectedBy: "magic" }
  }
  // 9. CAB: MSCF
  if (bytesMatchAt(headerBytes, 0, [0x4d, 0x53, 0x43, 0x46])) {
    return { format: "cab", engine: "libarchive", detectedBy: "magic" }
  }
  // 10. CPIO: 070701 / 070702 / 070707 / binary 0x71C7
  if (
    bytesMatchAt(headerBytes, 0, [0x30, 0x37, 0x30, 0x37, 0x30, 0x31]) ||
    bytesMatchAt(headerBytes, 0, [0x30, 0x37, 0x30, 0x37, 0x30, 0x32]) ||
    bytesMatchAt(headerBytes, 0, [0x30, 0x37, 0x30, 0x37, 0x30, 0x37]) ||
    bytesMatchAt(headerBytes, 0, [0xc7, 0x71]) ||
    bytesMatchAt(headerBytes, 0, [0x71, 0xc7])
  ) {
    return { format: "cpio", engine: "libarchive", detectedBy: "magic" }
  }
  // 11. TAR: ustar at offset 257 or valid v7 header checksum
  if (isTarHeaderBytes(headerBytes)) {
    return { format: "tar", engine: "js", detectedBy: "magic" }
  }
  // 12. ISO 9660: "CD001" at 0x8001
  if (bytesMatchAt(headerBytes, 0x8001, [0x43, 0x44, 0x30, 0x30, 0x31])) {
    return { format: "iso", engine: "libarchive", detectedBy: "magic" }
  }

  if (extFormat) {
    return {
      format: extFormat,
      engine: getArchiveEngine(extFormat),
      detectedBy: "extension",
    }
  }

  return { format: null, engine: null, detectedBy: "none" }
}

/**
 * Strict archive file validation:
 * - Rejects empty and oversized files (> 200 MB).
 * - Rejects explicitly non-archive MIME types (e.g. text/html, image/png, application/pdf)
 *   even when disguised with a .zip / .tar.gz / .7z extension.
 * - Only falls back to extension / magic bytes when MIME is empty or generic binary.
 */
export function validateArchiveFile(
  file: Pick<File, "name" | "size" | "type">,
  headerBytes?: Uint8Array,
): void {
  if (!Number.isFinite(file.size) || file.size <= 0) {
    throw new ArchiveExtractorError("emptyFile")
  }
  if (file.size > ARCHIVE_EXTRACTOR_LIMITS.maxInputBytes) {
    throw new ArchiveExtractorError("fileTooLarge", formatByteSize(file.size))
  }

  const normalizedMime = (file.type || "").split(";")[0].trim().toLowerCase()
  const isGenericBinary = GENERIC_BINARY_MIMES.has(normalizedMime)

  if (!isGenericBinary && !ALLOWED_ARCHIVE_MIMES.has(normalizedMime)) {
    throw new ArchiveExtractorError("invalidMime", normalizedMime)
  }

  const extMatch = matchArchiveExtension(file.name)
  if (headerBytes && headerBytes.length > 0) {
    const detected = detectArchiveFormat(headerBytes, file.name)
    if (!detected.format) {
      throw new ArchiveExtractorError("unsupportedFormat", file.name)
    }
    return
  }

  if (isGenericBinary && !extMatch) {
    throw new ArchiveExtractorError("unsupportedFormat", file.name)
  }
}

/**
 * Safely unwraps incoming cross-tool transfers.
 * Never forges archive extensions for raw Blobs with empty or non-archive MIME types.
 */
export function unwrapIncomingArchiveFile(value: unknown): File | null {
  if (typeof File !== "undefined" && value instanceof File) {
    try {
      validateArchiveFile(value)
      return value
    } catch {
      return null
    }
  }

  if (typeof Blob !== "undefined" && value instanceof Blob) {
    if (!Number.isFinite(value.size) || value.size <= 0) return null
    if (value.size > ARCHIVE_EXTRACTOR_LIMITS.maxInputBytes) return null
    const normalizedMime = (value.type || "").split(";")[0].trim().toLowerCase()
    const ext = EXPLICIT_ARCHIVE_MIME_TO_EXT[normalizedMime]
    if (!ext) return null
    return new File([value], `incoming-archive.${ext}`, { type: normalizedMime })
  }

  return null
}

/**
 * Zip-Slip & path traversal sanitizer applied uniformly to ALL archive entries
 * (from modern-tar, fflate, and libarchive.js).
 */
export function sanitizeArchiveEntryPath(
  rawPath: string,
  entryType: ArchiveRawEntryType = "file",
): SanitizeArchivePathResult {
  if (entryType === "symlink") {
    return {
      safePath: "",
      isDirectory: false,
      wasSanitized: true,
      hadTraversal: false,
      skipped: true,
      skipReason: "symlink",
      warnings: ["symlinkSkipped"],
    }
  }
  if (entryType === "hardlink") {
    return {
      safePath: "",
      isDirectory: false,
      wasSanitized: true,
      hadTraversal: false,
      skipped: true,
      skipReason: "hardlink",
      warnings: ["hardlinkSkipped"],
    }
  }
  if (entryType === "device") {
    return {
      safePath: "",
      isDirectory: false,
      wasSanitized: true,
      hadTraversal: false,
      skipped: true,
      skipReason: "device",
      warnings: ["deviceSkipped"],
    }
  }
  if (entryType === "other") {
    return {
      safePath: "",
      isDirectory: false,
      wasSanitized: true,
      hadTraversal: false,
      skipped: true,
      skipReason: "unsupportedType",
      warnings: ["unsupportedTypeSkipped"],
    }
  }

  const warnings: ArchivePathWarning[] = []
  let working = rawPath

  if (working.includes("\0")) {
    warnings.push("nullByte")
    working = working.replace(/\0/g, "")
  }

  if (/[\x01-\x1f\x7f]/.test(working)) {
    warnings.push("controlChar")
    working = working.replace(/[\x01-\x1f\x7f]/g, "")
  }

  if (working.includes("\\")) {
    warnings.push("backslashNormalized")
    working = working.replace(/\\/g, "/")
  }

  const trailingSlash = working.endsWith("/")
  const isDirectory = entryType === "directory" || trailingSlash

  // Strip Windows drive letter prefix (e.g. C:, D:/) and UNC prefix (//host/)
  if (/^[a-zA-Z]:/.test(working)) {
    warnings.push("drivePrefix")
    working = working.replace(/^[a-zA-Z]:+/, "")
  }

  if (working.startsWith("/")) {
    warnings.push("leadingSlash")
    working = working.replace(/^\/+/, "")
  }

  // Also strip drive prefix if it followed a leading slash like /C:/Windows/...
  if (/^[a-zA-Z]:/.test(working)) {
    if (!warnings.includes("drivePrefix")) warnings.push("drivePrefix")
    working = working.replace(/^[a-zA-Z]:+/, "").replace(/^\/+/, "")
  }

  const rawSegments = working.split("/")
  const cleanSegments: string[] = []
  let hadTraversal = false

  for (const segment of rawSegments) {
    if (!segment || segment === ".") continue
    if (segment === "..") {
      hadTraversal = true
      continue
    }
    cleanSegments.push(segment)
  }

  if (hadTraversal) {
    warnings.push("pathTraversal")
  }

  if (cleanSegments.length === 0) {
    warnings.push("emptyPathSkipped")
    return {
      safePath: "",
      isDirectory,
      wasSanitized: true,
      hadTraversal,
      skipped: true,
      skipReason: "emptyPath",
      warnings,
    }
  }

  if (cleanSegments.length > ARCHIVE_EXTRACTOR_LIMITS.maxPathDepth) {
    warnings.push("depthExceeded")
    return {
      safePath: "",
      isDirectory,
      wasSanitized: true,
      hadTraversal,
      skipped: true,
      skipReason: "depthExceeded",
      warnings,
    }
  }

  const safePath = cleanSegments.join("/") + (isDirectory ? "/" : "")
  if (safePath.length > ARCHIVE_EXTRACTOR_LIMITS.maxPathLength) {
    warnings.push("pathTooLong")
    return {
      safePath: "",
      isDirectory,
      wasSanitized: true,
      hadTraversal,
      skipped: true,
      skipReason: "pathTooLong",
      warnings,
    }
  }

  const wasSanitized =
    warnings.length > 0 || safePath !== rawPath.replace(/\/+$/, isDirectory ? "/" : "")

  return {
    safePath,
    isDirectory,
    wasSanitized,
    hadTraversal,
    skipped: false,
    warnings,
  }
}

function getLeafName(path: string): string {
  const trimmed = path.replace(/\/+$/, "")
  const idx = trimmed.lastIndexOf("/")
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed
}

function getExtension(name: string): string {
  const idx = name.lastIndexOf(".")
  if (idx <= 0 || idx === name.length - 1) return ""
  return name.slice(idx + 1).toLowerCase()
}

function tryDecodeStrict(bytes: Uint8Array, encoding: string): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

export function decodeArchiveEntryName(
  rawBytes: Uint8Array,
  encoding: ArchiveNameEncoding = "auto",
  options?: { utf8Flag?: boolean; unicodePath?: string },
): string {
  if (encoding === "auto") {
    if (options?.unicodePath) return options.unicodePath
    if (options?.utf8Flag) {
      return new TextDecoder("utf-8", { fatal: false }).decode(rawBytes)
    }
    const strictUtf8 = tryDecodeStrict(rawBytes, "utf-8")
    if (strictUtf8 !== null) return strictUtf8

    const strictGb = tryDecodeStrict(rawBytes, "gb18030")
    if (strictGb !== null) return strictGb

    return new TextDecoder("windows-1252", { fatal: false }).decode(rawBytes)
  }

  try {
    return new TextDecoder(encoding, { fatal: false }).decode(rawBytes)
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(rawBytes)
  }
}

export function buildArchiveEntryRecord(params: {
  id: number
  rawPath: string
  rawNameBytes?: Uint8Array
  utf8Flag?: boolean
  unicodePath?: string
  type: ArchiveRawEntryType
  size: number
  compressedSize?: number
  modifiedAt: number
  encrypted?: boolean
  unsupportedMethod?: boolean
  data?: Uint8Array<ArrayBuffer>
  zipMeta?: ZipEntryMeta
  libarchivePath?: string
}): ArchiveEntryRecord {
  const sanitized = sanitizeArchiveEntryPath(params.rawPath, params.type)
  const effectivePath = sanitized.skipped ? params.rawPath : sanitized.safePath
  const name = getLeafName(effectivePath || params.rawPath)
  const extension = sanitized.isDirectory ? "" : getExtension(name)
  const encrypted = Boolean(params.encrypted)

  let blockedReason: ArchiveEntryRecord["blockedReason"]
  if (sanitized.skipped) {
    blockedReason = "skippedUnsafe"
  } else if (encrypted) {
    blockedReason = "encrypted"
  } else if (params.unsupportedMethod) {
    blockedReason = "unsupportedMethod"
  } else if (params.size > ARCHIVE_EXTRACTOR_LIMITS.maxSingleFileBytes) {
    blockedReason = "oversize"
  }

  return {
    id: params.id,
    rawPath: params.rawPath,
    rawNameBytes: params.rawNameBytes,
    utf8Flag: params.utf8Flag,
    unicodePath: params.unicodePath,
    path: sanitized.safePath,
    name: name || params.rawPath,
    extension,
    type: params.type,
    isDirectory: sanitized.isDirectory,
    size: Math.max(0, params.size),
    compressedSize: params.compressedSize,
    modifiedAt: Number.isFinite(params.modifiedAt) ? params.modifiedAt : 0,
    encrypted,
    wasSanitized: sanitized.wasSanitized,
    hadTraversal: sanitized.hadTraversal,
    skipped: sanitized.skipped,
    skipReason: sanitized.skipReason,
    warnings: sanitized.warnings,
    blockedReason,
    data: params.data,
    zipMeta: params.zipMeta,
    libarchivePath: params.libarchivePath,
  }
}

export function summarizeArchiveSecurity(
  entries: readonly ArchiveEntryRecord[],
): ArchiveSecuritySummary {
  let sanitizedPathsCount = 0
  let traversalSegmentsStrippedCount = 0
  let skippedSymlinksCount = 0
  let skippedHardlinksCount = 0
  let skippedDevicesCount = 0
  let skippedOtherUnsafeCount = 0
  let encryptedEntriesCount = 0
  let oversizeEntriesCount = 0

  for (const entry of entries) {
    if (entry.skipped) {
      if (entry.skipReason === "symlink") skippedSymlinksCount += 1
      else if (entry.skipReason === "hardlink") skippedHardlinksCount += 1
      else if (entry.skipReason === "device") skippedDevicesCount += 1
      else skippedOtherUnsafeCount += 1
    } else if (entry.wasSanitized) {
      sanitizedPathsCount += 1
    }
    if (entry.hadTraversal) traversalSegmentsStrippedCount += 1
    if (entry.encrypted) encryptedEntriesCount += 1
    if (entry.blockedReason === "oversize") oversizeEntriesCount += 1
  }

  return {
    sanitizedPathsCount,
    traversalSegmentsStrippedCount,
    skippedSymlinksCount,
    skippedHardlinksCount,
    skippedDevicesCount,
    skippedOtherUnsafeCount,
    encryptedEntriesCount,
    oversizeEntriesCount,
  }
}

export function redecodeArchiveEntries(
  entries: readonly ArchiveEntryRecord[],
  encoding: ArchiveNameEncoding,
): { entries: ArchiveEntryRecord[]; security: ArchiveSecuritySummary } {
  const next = entries.map((entry) => {
    if (!entry.rawNameBytes) return entry
    const decoded = decodeArchiveEntryName(entry.rawNameBytes, encoding, {
      utf8Flag: entry.utf8Flag,
      unicodePath: entry.unicodePath,
    })
    return buildArchiveEntryRecord({
      id: entry.id,
      rawPath: decoded,
      rawNameBytes: entry.rawNameBytes,
      utf8Flag: entry.utf8Flag,
      unicodePath: entry.unicodePath,
      type: entry.type,
      size: entry.size,
      compressedSize: entry.compressedSize,
      modifiedAt: entry.modifiedAt,
      encrypted: entry.encrypted,
      unsupportedMethod: entry.blockedReason === "unsupportedMethod",
      data: entry.data,
      zipMeta: entry.zipMeta,
      libarchivePath: entry.libarchivePath,
    })
  })
  return { entries: next, security: summarizeArchiveSecurity(next) }
}

export function buildArchiveFolderTree(
  entries: readonly ArchiveEntryRecord[],
): ArchiveTreeNode {
  const root: ArchiveTreeNode = {
    path: "",
    name: "/",
    fileCount: 0,
    totalSize: 0,
    children: [],
  }
  const nodeMap = new Map<string, ArchiveTreeNode>([["", root]])

  const ensureDir = (dirPath: string): ArchiveTreeNode => {
    const existing = nodeMap.get(dirPath)
    if (existing) return existing
    const trimmed = dirPath.replace(/\/+$/, "")
    const slash = trimmed.lastIndexOf("/")
    const parentPath = slash >= 0 ? trimmed.slice(0, slash + 1) : ""
    const name = slash >= 0 ? trimmed.slice(slash + 1) : trimmed
    const parent = ensureDir(parentPath)
    const node: ArchiveTreeNode = {
      path: dirPath,
      name,
      fileCount: 0,
      totalSize: 0,
      children: [],
    }
    parent.children.push(node)
    nodeMap.set(dirPath, node)
    return node
  }

  for (const entry of entries) {
    if (entry.skipped || !entry.path) continue
    if (entry.isDirectory) {
      ensureDir(entry.path)
      continue
    }
    const parts = entry.path.split("/")
    let currentPath = ""
    root.fileCount += 1
    root.totalSize += entry.size
    for (let i = 0; i < parts.length - 1; i += 1) {
      currentPath += `${parts[i]}/`
      const dirNode = ensureDir(currentPath)
      dirNode.fileCount += 1
      dirNode.totalSize += entry.size
    }
  }

  const sortChildren = (node: ArchiveTreeNode) => {
    node.children.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true }),
    )
    for (const child of node.children) sortChildren(child)
  }
  sortChildren(root)
  return root
}

export function filterArchiveEntries(
  entries: readonly ArchiveEntryRecord[],
  options: {
    folder?: string
    query?: string
    onlyRisky?: boolean
    includeDirectories?: boolean
  } = {},
): ArchiveEntryRecord[] {
  const folder = options.folder ?? ""
  const needle = (options.query ?? "").trim().toLowerCase()
  const onlyRisky = Boolean(options.onlyRisky)
  const includeDirectories = Boolean(options.includeDirectories)

  return entries
    .filter((entry) => {
      if (!includeDirectories && entry.isDirectory && !entry.skipped) return false
      if (onlyRisky && !entry.wasSanitized && !entry.skipped && !entry.blockedReason) {
        return false
      }
      if (folder) {
        if (entry.skipped) return false
        if (!entry.path.startsWith(folder) || entry.path === folder) return false
      }
      if (needle) {
        const hay = `${entry.path} ${entry.rawPath} ${entry.name}`.toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
    .sort((a, b) => {
      if (a.skipped !== b.skipped) return Number(b.skipped) - Number(a.skipped)
      if (a.isDirectory !== b.isDirectory) return Number(b.isDirectory) - Number(a.isDirectory)
      return a.path.localeCompare(b.path, undefined, { numeric: true })
    })
}

const UNSAFE_RENDER_EXTENSIONS = new Set([
  "svg",
  "svgz",
  "html",
  "htm",
  "xhtml",
  "mhtml",
  "mht",
])

const JSON_EXTENSIONS = new Set(["json", "jsonl", "ndjson", "geojson", "map"])

const CODE_EXTENSIONS = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "css",
  "scss",
  "less",
  "py",
  "go",
  "rs",
  "java",
  "kt",
  "c",
  "cpp",
  "h",
  "hpp",
  "cs",
  "php",
  "rb",
  "sh",
  "bash",
  "zsh",
  "ps1",
  "sql",
  "yaml",
  "yml",
  "toml",
  "ini",
  "xml",
  "env",
  "dockerfile",
  "makefile",
  "gradle",
  "properties",
])

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "csv",
  "tsv",
  "log",
  "cfg",
  "conf",
  "gitignore",
  "license",
  "readme",
])

const SAFE_IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif"])

export function detectSafeRasterMime(bytes: Uint8Array): string | null {
  if (bytesMatchAt(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png"
  }
  if (bytesMatchAt(bytes, 0, [0xff, 0xd8, 0xff])) {
    return "image/jpeg"
  }
  if (
    bytesMatchAt(bytes, 0, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    bytesMatchAt(bytes, 0, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) {
    return "image/gif"
  }
  if (
    bytes.length >= 12 &&
    bytesMatchAt(bytes, 0, [0x52, 0x49, 0x46, 0x46]) &&
    bytesMatchAt(bytes, 8, [0x57, 0x45, 0x42, 0x50])
  ) {
    return "image/webp"
  }
  return null
}

function looksLikeTextBytes(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 4096)
  if (sampleLen === 0) return true
  let suspicious = 0
  for (let i = 0; i < sampleLen; i += 1) {
    const b = bytes[i]
    if (b === 0) return false
    if (b < 0x09 || (b > 0x0d && b < 0x20 && b !== 0x1b)) {
      suspicious += 1
    }
  }
  return suspicious / sampleLen < 0.05
}

/**
 * Classifies how an extracted file may be safely previewed.
 * Security rule: NEVER render untrusted .svg or .html as HTML/<img>;
 * only expose them as escaped plain-text source ("unsafeText").
 */
export function classifyPreviewKind(
  path: string,
  bytes?: Uint8Array,
): ArchivePreviewKind {
  const leaf = getLeafName(path).toLowerCase()
  const ext = getExtension(leaf)

  if (UNSAFE_RENDER_EXTENSIONS.has(ext)) {
    return "unsafeText"
  }
  if (SAFE_IMAGE_EXTENSIONS.has(ext)) {
    if (!bytes) return "image"
    return detectSafeRasterMime(bytes) ? "image" : "binary"
  }
  if (JSON_EXTENSIONS.has(ext)) return "json"
  if (CODE_EXTENSIONS.has(ext)) return "code"
  if (TEXT_EXTENSIONS.has(ext) || leaf === "readme" || leaf === "license") {
    return "text"
  }
  if (bytes) {
    if (detectSafeRasterMime(bytes)) return "image"
    if (looksLikeTextBytes(bytes)) return "text"
  }
  return "binary"
}

export function guessSafeOutputMime(path: string, bytes?: Uint8Array): string {
  const ext = getExtension(getLeafName(path))
  if (bytes) {
    const raster = detectSafeRasterMime(bytes)
    if (raster) return raster
  }
  if (ext === "json" || ext === "jsonl" || ext === "ndjson") return "application/json"
  if (ext === "txt" || ext === "md" || ext === "log" || ext === "csv") return "text/plain"
  if (ext === "zip") return "application/zip"
  if (ext === "pdf") return "application/pdf"
  return "application/octet-stream"
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new ArchiveExtractorError("cancelled")
  }
}

export async function decompressGzipBounded(
  bytes: Uint8Array,
  maxOutputBytes: number = ARCHIVE_EXTRACTOR_LIMITS.maxTotalExtractedBytes,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  assertNotAborted(signal)
  const chunks: Uint8Array[] = []
  let total = 0
  let streamError: unknown = null

  const gunzip = new Gunzip((chunk) => {
    if (streamError) throw streamError
    if (signal?.aborted) {
      streamError = new ArchiveExtractorError("cancelled")
      throw streamError
    }
    total += chunk.length
    if (total > maxOutputBytes) {
      streamError = new ArchiveExtractorError("totalSizeLimitExceeded", formatByteSize(total))
      throw streamError
    }
    if (chunk.length > 0) chunks.push(chunk)
  })

  // RFC 1951 max DEFLATE expansion ratio is 1032:1; adapt input slice size to remaining budget
  // so high-ratio GZip bombs cannot explode inside a single push() call.
  let offset = 0
  let iterations = 0
  try {
    if (bytes.length === 0) {
      throw new ArchiveExtractorError("corruptArchive", "Empty gzip stream")
    }
    while (offset < bytes.length) {
      assertNotAborted(signal)
      const remaining = Math.max(0, maxOutputBytes - total)
      const sliceSize = Math.max(32, Math.min(8 * 1024, Math.floor(remaining / 1032)))
      const end = Math.min(offset + sliceSize, bytes.length)
      gunzip.push(bytes.subarray(offset, end), end >= bytes.length)
      offset = end
      if (streamError) throw streamError
      iterations += 1
      if (iterations % 64 === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
    }
  } catch (error) {
    if (error instanceof ArchiveExtractorError) throw error
    if (streamError instanceof ArchiveExtractorError) throw streamError
    throw new ArchiveExtractorError(
      "corruptArchive",
      error instanceof Error ? error.message : String(error),
    )
  }

  if (streamError) {
    throw streamError instanceof ArchiveExtractorError
      ? streamError
      : new ArchiveExtractorError("corruptArchive", String(streamError))
  }

  return concatByteChunks(chunks, total)
}

export async function decompressZstdBounded(
  bytes: Uint8Array,
  maxOutputBytes: number = ARCHIVE_EXTRACTOR_LIMITS.maxTotalExtractedBytes,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  assertNotAborted(signal)
  const chunks: Uint8Array[] = []
  let total = 0
  let limitError: ArchiveExtractorError | null = null

  const zstd = new ZstdDecompress((chunk) => {
    if (limitError) return
    if (signal?.aborted) {
      limitError = new ArchiveExtractorError("cancelled")
      return
    }
    total += chunk.length
    if (total > maxOutputBytes) {
      limitError = new ArchiveExtractorError("totalSizeLimitExceeded", formatByteSize(total))
      throw limitError
    }
    if (chunk.length > 0) chunks.push(chunk.slice())
  })

  const chunkSize = 64 * 1024
  try {
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      assertNotAborted(signal)
      const end = Math.min(offset + chunkSize, bytes.length)
      zstd.push(bytes.subarray(offset, end), end >= bytes.length)
      if (limitError) throw limitError
      if (offset > 0 && (offset / chunkSize) % 16 === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
    }
  } catch (error) {
    if (error instanceof ArchiveExtractorError) throw error
    if (limitError) throw limitError
    throw new ArchiveExtractorError(
      "corruptArchive",
      error instanceof Error ? error.message : String(error),
    )
  }

  return concatByteChunks(chunks, total)
}

export async function decompressXzBounded(
  bytes: Uint8Array,
  maxOutputBytes: number = ARCHIVE_EXTRACTOR_LIMITS.maxTotalExtractedBytes,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  assertNotAborted(signal)
  const xzModule = (await import("xz-decompress")) as {
    XzReadableStream?: new (stream: ReadableStream<Uint8Array>) => ReadableStream<Uint8Array>
    default?: {
      XzReadableStream?: new (stream: ReadableStream<Uint8Array>) => ReadableStream<Uint8Array>
    }
  }
  const XzReadableStreamCtor =
    xzModule.XzReadableStream ?? xzModule.default?.XzReadableStream
  if (!XzReadableStreamCtor) {
    throw new ArchiveExtractorError("extractionFailed", "XZ decoder unavailable")
  }

  const chunkSize = 64 * 1024
  let offset = 0
  const sourceStream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close()
        return
      }
      const end = Math.min(offset + chunkSize, bytes.length)
      controller.enqueue(bytes.subarray(offset, end))
      offset = end
    },
  })

  const decompressedStream = new XzReadableStreamCtor(sourceStream)
  const reader = decompressedStream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0

  try {
    while (true) {
      assertNotAborted(signal)
      const { done, value } = await reader.read()
      if (done) break
      if (value && value.length > 0) {
        total += value.length
        if (total > maxOutputBytes) {
          await reader.cancel().catch(() => undefined)
          throw new ArchiveExtractorError("totalSizeLimitExceeded", formatByteSize(total))
        }
        chunks.push(value.slice())
      }
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    if (error instanceof ArchiveExtractorError) throw error
    throw new ArchiveExtractorError(
      "corruptArchive",
      error instanceof Error ? error.message : String(error),
    )
  } finally {
    reader.releaseLock()
  }

  return concatByteChunks(chunks, total)
}

function readTarOctal(bytes: Uint8Array, start: number, length: number): number {
  if (bytes[start] & 0x80) {
    // GNU base-256 big-endian integer encoding
    let value = bytes[start] & 0x7f
    for (let i = start + 1; i < start + length; i += 1) {
      value = value * 256 + bytes[i]
    }
    return value
  }
  let str = ""
  for (let i = start; i < start + length; i += 1) {
    const ch = bytes[i]
    if (ch === 0) break
    str += String.fromCharCode(ch)
  }
  const trimmed = str.trim()
  if (!trimmed) return 0
  const parsed = Number.parseInt(trimmed, 8)
  return Number.isFinite(parsed) ? parsed : 0
}

function readNullTerminatedBytes(bytes: Uint8Array, start: number, maxLen: number): Uint8Array {
  let end = start
  const limit = Math.min(bytes.length, start + maxLen)
  while (end < limit && bytes[end] !== 0) end += 1
  return bytes.slice(start, end)
}

function parsePaxPathBytes(paxData: Uint8Array): Uint8Array | null {
  let offset = 0
  while (offset < paxData.length) {
    let spaceIdx = offset
    while (spaceIdx < paxData.length && paxData[spaceIdx] !== 0x20) spaceIdx += 1
    if (spaceIdx >= paxData.length) break
    const lenStr = new TextDecoder("ascii").decode(paxData.subarray(offset, spaceIdx))
    const recordLen = Number.parseInt(lenStr, 10)
    if (!Number.isFinite(recordLen) || recordLen <= 0 || offset + recordLen > paxData.length) {
      break
    }
    const contentStart = spaceIdx + 1
    const contentEnd = offset + recordLen - 1 // strip trailing '\n'
    const prefix = "path="
    let matches = contentEnd - contentStart >= prefix.length
    for (let i = 0; matches && i < prefix.length; i += 1) {
      if (paxData[contentStart + i] !== prefix.charCodeAt(i)) matches = false
    }
    if (matches) {
      return paxData.slice(contentStart + prefix.length, contentEnd)
    }
    offset += recordLen
  }
  return null
}

/**
 * Extracts raw undecoded filename bytes from 512-byte TAR headers (USTAR prefix+name,
 * GNU LongName 'L', PAX 'x') so users can switch filename encodings (GB18030/Big5/Shift_JIS)
 * without losing original bytes to UTF-8 replacement characters.
 */
function extractTarRawNameBytesList(tarBytes: Uint8Array): Uint8Array[] {
  const result: Uint8Array[] = []
  let offset = 0
  let pendingLongName: Uint8Array | null = null
  let pendingPaxPath: Uint8Array | null = null

  while (offset + 512 <= tarBytes.length) {
    let allZero = true
    for (let i = 0; i < 512; i += 1) {
      if (tarBytes[offset + i] !== 0) {
        allZero = false
        break
      }
    }
    if (allZero) break

    const size = readTarOctal(tarBytes, offset + 124, 12)
    const typeFlag = tarBytes[offset + 156]
    const dataStart = offset + 512
    const paddedSize = Math.ceil(size / 512) * 512

    if (typeFlag === 0x4c /* 'L' GNU LongName */) {
      if (dataStart + size <= tarBytes.length) {
        pendingLongName = readNullTerminatedBytes(tarBytes, dataStart, size)
      }
    } else if (typeFlag === 0x78 /* 'x' PAX */) {
      if (dataStart + size <= tarBytes.length) {
        const paxPath = parsePaxPathBytes(tarBytes.subarray(dataStart, dataStart + size))
        if (paxPath) pendingPaxPath = paxPath
      }
    } else if (typeFlag === 0x67 /* 'g' PAX global */ || typeFlag === 0x4b /* 'K' GNU LongLink */) {
      // Skip metadata headers
    } else {
      let rawName: Uint8Array
      if (pendingPaxPath) {
        rawName = pendingPaxPath
      } else if (pendingLongName) {
        rawName = pendingLongName
      } else {
        const nameBytes = readNullTerminatedBytes(tarBytes, offset, 100)
        const prefixBytes = readNullTerminatedBytes(tarBytes, offset + 345, 155)
        if (prefixBytes.length > 0) {
          rawName = new Uint8Array(prefixBytes.length + 1 + nameBytes.length)
          rawName.set(prefixBytes, 0)
          rawName[prefixBytes.length] = 0x2f // '/'
          rawName.set(nameBytes, prefixBytes.length + 1)
        } else {
          rawName = nameBytes
        }
      }
      result.push(rawName)
      pendingLongName = null
      pendingPaxPath = null
    }

    if (size < 0 || dataStart + paddedSize > tarBytes.length + 512) break
    offset = dataStart + paddedSize
    if (result.length > ARCHIVE_EXTRACTOR_LIMITS.maxEntries + 1) break
  }

  return result
}

function mapModernTarType(type: string | undefined): ArchiveRawEntryType {
  switch (type) {
    case "file":
    case "contiguous-file":
      return "file"
    case "directory":
      return "directory"
    case "symlink":
      return "symlink"
    case "link":
      return "hardlink"
    case "character-device":
    case "block-device":
    case "fifo":
      return "device"
    default:
      return "other"
  }
}

export async function parseTarBytesBounded(
  tarBytes: Uint8Array,
  options: {
    encoding?: ArchiveNameEncoding
    maxEntries?: number
    maxSingleFileBytes?: number
    maxTotalExtractedBytes?: number
    signal?: AbortSignal
  } = {},
): Promise<{
  entries: ArchiveEntryRecord[]
  security: ArchiveSecuritySummary
  totalUnpackedBytes: number
}> {
  assertNotAborted(options.signal)
  const encoding = options.encoding ?? "auto"
  const maxEntries = options.maxEntries ?? ARCHIVE_EXTRACTOR_LIMITS.maxEntries
  const maxSingleFileBytes =
    options.maxSingleFileBytes ?? ARCHIVE_EXTRACTOR_LIMITS.maxSingleFileBytes
  const maxTotalExtractedBytes =
    options.maxTotalExtractedBytes ?? ARCHIVE_EXTRACTOR_LIMITS.maxTotalExtractedBytes

  const rawNames = extractTarRawNameBytesList(tarBytes)
  const entries: ArchiveEntryRecord[] = []
  let totalUnpackedBytes = 0

  const sourceStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(tarBytes)
      controller.close()
    },
  })

  const decoder = createTarDecoder({ strict: false })
  const entryStream = sourceStream.pipeThrough(decoder)
  const reader = entryStream.getReader()
  let index = 0

  try {
    while (true) {
      assertNotAborted(options.signal)
      const { done, value } = await reader.read()
      if (done) break
      const parsedEntry: ParsedTarEntry = value
      const header = parsedEntry.header

      if (entries.length >= maxEntries) {
        await parsedEntry.body.cancel().catch(() => undefined)
        await reader.cancel().catch(() => undefined)
        throw new ArchiveExtractorError("entryLimitExceeded", String(maxEntries))
      }

      const entryType = mapModernTarType(header.type)
      const declaredSize = Math.max(0, header.size ?? 0)
      const rawNameBytes = rawNames[index]
      index += 1

      const rawPath = rawNameBytes
        ? decodeArchiveEntryName(rawNameBytes, encoding)
        : header.name

      let fileData: Uint8Array<ArrayBuffer> | undefined

      if (entryType === "file") {
        if (declaredSize > maxSingleFileBytes) {
          await parsedEntry.body.cancel().catch(() => undefined)
          await reader.cancel().catch(() => undefined)
          throw new ArchiveExtractorError(
            "singleFileTooLarge",
            formatByteSize(declaredSize),
          )
        }
        const bodyReader = parsedEntry.body.getReader()
        const bodyChunks: Uint8Array[] = []
        let entryReadBytes = 0
        try {
          while (true) {
            assertNotAborted(options.signal)
            const chunkResult = await bodyReader.read()
            if (chunkResult.done) break
            const chunk = chunkResult.value
            if (chunk && chunk.length > 0) {
              entryReadBytes += chunk.length
              totalUnpackedBytes += chunk.length
              if (entryReadBytes > maxSingleFileBytes) {
                await bodyReader.cancel().catch(() => undefined)
                throw new ArchiveExtractorError(
                  "singleFileTooLarge",
                  formatByteSize(entryReadBytes),
                )
              }
              if (totalUnpackedBytes > maxTotalExtractedBytes) {
                await bodyReader.cancel().catch(() => undefined)
                throw new ArchiveExtractorError(
                  "totalSizeLimitExceeded",
                  formatByteSize(totalUnpackedBytes),
                )
              }
              bodyChunks.push(chunk.slice())
            }
          }
        } finally {
          bodyReader.releaseLock()
        }
        fileData = concatByteChunks(bodyChunks, entryReadBytes)
      } else {
        await parsedEntry.body.cancel().catch(() => undefined)
      }

      const modifiedAt = header.mtime instanceof Date ? header.mtime.getTime() : 0
      const record = buildArchiveEntryRecord({
        id: entries.length,
        rawPath,
        rawNameBytes,
        type: entryType,
        size: fileData ? fileData.length : declaredSize,
        modifiedAt,
        data: fileData,
      })
      entries.push(record)
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    if (error instanceof ArchiveExtractorError) throw error
    throw new ArchiveExtractorError(
      "corruptArchive",
      error instanceof Error ? error.message : String(error),
    )
  } finally {
    reader.releaseLock()
  }

  return {
    entries,
    security: summarizeArchiveSecurity(entries),
    totalUnpackedBytes,
  }
}

/**
 * Parses ZIP central directory metadata without decompressing payloads,
 * preserving raw filename bytes for live encoding switches and detecting
 * Unix symlinks, encryption flags, and ZIP64 sizes.
 */
export function parseZipBytesMetadata(
  bytes: Uint8Array,
  options: {
    encoding?: ArchiveNameEncoding
    maxEntries?: number
  } = {},
): {
  entries: ArchiveEntryRecord[]
  security: ArchiveSecuritySummary
  totalUnpackedBytes: number
  hasEncryptedEntries: boolean
} {
  const encoding = options.encoding ?? "auto"
  const maxEntries = options.maxEntries ?? ARCHIVE_EXTRACTOR_LIMITS.maxEntries
  if (bytes.length < 22) {
    throw new ArchiveExtractorError("corruptArchive", "ZIP too short")
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const ensureBounds = (offset: number, length: number, end = bytes.length) => {
    if (!Number.isSafeInteger(offset) || offset < 0 || length < 0 || offset + length > end) {
      throw new ArchiveExtractorError("corruptArchive", "ZIP bounds exceeded")
    }
  }
  const u16 = (offset: number) => {
    ensureBounds(offset, 2)
    return view.getUint16(offset, true)
  }
  const u32 = (offset: number) => {
    ensureBounds(offset, 4)
    return view.getUint32(offset, true)
  }
  const u64 = (offset: number, end = bytes.length) => {
    ensureBounds(offset, 8, end)
    const val = view.getBigUint64(offset, true)
    if (val > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new ArchiveExtractorError("totalSizeLimitExceeded")
    }
    return Number(val)
  }

  let eocd = -1
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset -= 1) {
    if (u32(offset) === 0x06054b50 && offset + 22 + u16(offset + 20) === bytes.length) {
      eocd = offset
      break
    }
  }
  if (eocd < 0) {
    throw new ArchiveExtractorError("corruptArchive", "Missing ZIP EOCD")
  }

  let count = u16(eocd + 10)
  let centralSize = u32(eocd + 12)
  let centralOffset = u32(eocd + 16)
  let centralBoundary = eocd

  if (count === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    const locator = eocd - 20
    if (locator < 0 || u32(locator) !== 0x07064b50) {
      throw new ArchiveExtractorError("corruptArchive", "Invalid ZIP64 locator")
    }
    const record = u64(locator + 8)
    ensureBounds(record, 56, locator)
    if (u32(record) !== 0x06064b50) {
      throw new ArchiveExtractorError("corruptArchive", "Invalid ZIP64 EOCD")
    }
    count = u64(record + 32)
    centralSize = u64(record + 40)
    centralOffset = u64(record + 48)
    centralBoundary = record
  }

  if (count > maxEntries) {
    throw new ArchiveExtractorError("entryLimitExceeded", String(maxEntries))
  }

  let base = 0
  if (count > 0 && (centralOffset + 4 > bytes.length || u32(centralOffset) !== 0x02014b50)) {
    base = centralBoundary - centralSize - centralOffset
    if (base < 0) throw new ArchiveExtractorError("corruptArchive", "Invalid ZIP offset")
    centralOffset += base
  }
  ensureBounds(centralOffset, centralSize, centralBoundary)

  const end = centralOffset + centralSize
  const entries: ArchiveEntryRecord[] = []
  let offset = centralOffset
  let totalUnpackedBytes = 0
  let hasEncryptedEntries = false

  for (let id = 0; id < count; id += 1) {
    ensureBounds(offset, 46, end)
    if (u32(offset) !== 0x02014b50) {
      throw new ArchiveExtractorError("corruptArchive", "Invalid central directory header")
    }
    const versionMadeBy = u16(offset + 4)
    const flags = u16(offset + 8)
    const method = u16(offset + 10)
    const dosTime = u16(offset + 12)
    const dosDate = u16(offset + 14)
    const entryCrc = u32(offset + 16)
    let compressedSize = u32(offset + 20)
    let originalSize = u32(offset + 24)
    const nameLength = u16(offset + 28)
    const extraLength = u16(offset + 30)
    const commentLength = u16(offset + 32)
    const externalAttrs = u32(offset + 38)
    let localOffset = u32(offset + 42)

    const extraStart = offset + 46 + nameLength
    const extraEnd = extraStart + extraLength
    const next = extraEnd + commentLength
    ensureBounds(offset, next - offset, end)

    const rawNameBytes = bytes.slice(offset + 46, extraStart)
    let unicodePath: string | undefined

    for (let extra = extraStart; extra < extraEnd; ) {
      ensureBounds(extra, 4, extraEnd)
      const headerId = u16(extra)
      const dataStart = extra + 4
      const dataEnd = dataStart + u16(extra + 2)
      ensureBounds(dataStart, dataEnd - dataStart, extraEnd)
      if (headerId === 0x0001) {
        let cursor = dataStart
        if (originalSize === 0xffffffff) {
          originalSize = u64(cursor, dataEnd)
          cursor += 8
        }
        if (compressedSize === 0xffffffff) {
          compressedSize = u64(cursor, dataEnd)
          cursor += 8
        }
        if (localOffset === 0xffffffff) {
          localOffset = u64(cursor, dataEnd)
          cursor += 8
        }
      } else if (
        headerId === 0x7075 &&
        dataEnd - dataStart >= 5 &&
        bytes[dataStart] === 1 &&
        u32(dataStart + 1) === crc32(rawNameBytes)
      ) {
        unicodePath = new TextDecoder("utf-8", { fatal: false }).decode(
          bytes.subarray(dataStart + 5, dataEnd),
        )
      }
      extra = dataEnd
    }

    localOffset += base
    ensureBounds(localOffset, 30, centralOffset)
    if (u32(localOffset) !== 0x04034b50) {
      throw new ArchiveExtractorError("corruptArchive", "Invalid local file header")
    }
    const localNameLen = u16(localOffset + 26)
    const localExtraLen = u16(localOffset + 28)
    const dataOffset = localOffset + 30 + localNameLen + localExtraLen
    ensureBounds(dataOffset, compressedSize, centralOffset)

    const utf8Flag = (flags & 0x800) !== 0
    const rawPath = decodeArchiveEntryName(rawNameBytes, encoding, {
      utf8Flag,
      unicodePath,
    })

    const isUnix = (versionMadeBy >>> 8) === 3
    const unixMode = (externalAttrs >>> 16) & 0xf000
    let entryType: ArchiveRawEntryType = "file"
    if (isUnix && unixMode === 0xa000) {
      entryType = "symlink"
    } else if (
      isUnix &&
      (unixMode === 0x2000 || unixMode === 0x6000 || unixMode === 0x1000 || unixMode === 0xc000)
    ) {
      entryType = "device"
    } else if (
      rawPath.endsWith("/") ||
      rawPath.endsWith("\\") ||
      (externalAttrs & 0x10) !== 0 ||
      (isUnix && unixMode === 0x4000)
    ) {
      entryType = "directory"
    }

    const encrypted = (flags & 0x2041) !== 0
    if (encrypted) hasEncryptedEntries = true
    const unsupportedMethod = !encrypted && method !== 0 && method !== 8

    const modifiedAt = new Date(
      1980 + (dosDate >>> 9),
      ((dosDate >>> 5) & 15) - 1,
      dosDate & 31,
      dosTime >>> 11,
      (dosTime >>> 5) & 63,
      (dosTime & 31) * 2,
    ).getTime()

    const record = buildArchiveEntryRecord({
      id,
      rawPath,
      rawNameBytes,
      utf8Flag,
      unicodePath,
      type: entryType,
      size: originalSize,
      compressedSize,
      modifiedAt,
      encrypted,
      unsupportedMethod,
      zipMeta: {
        method,
        crc: entryCrc,
        dataOffset,
        compressedSize,
      },
    })
    entries.push(record)
    if (!record.isDirectory && !record.skipped) {
      totalUnpackedBytes += originalSize
    }
    offset = next
  }

  return {
    entries,
    security: summarizeArchiveSecurity(entries),
    totalUnpackedBytes,
    hasEncryptedEntries,
  }
}

export async function extractZipEntryBytesBounded(
  zipBytes: Uint8Array,
  entry: ArchiveEntryRecord,
  maxBytes: number = ARCHIVE_EXTRACTOR_LIMITS.maxSingleFileBytes,
  signal?: AbortSignal,
  limitErrorCode: "singleFileTooLarge" | "totalSizeLimitExceeded" = "singleFileTooLarge",
): Promise<Uint8Array<ArrayBuffer>> {
  assertNotAborted(signal)
  if (entry.skipped) {
    throw new ArchiveExtractorError("extractionFailed", "Unsafe entry skipped")
  }
  if (entry.encrypted) {
    throw new ArchiveExtractorError("encrypted", entry.path)
  }
  if (!entry.zipMeta) {
    throw new ArchiveExtractorError("extractionFailed", "Missing ZIP metadata")
  }
  if (entry.size > maxBytes) {
    throw new ArchiveExtractorError(limitErrorCode, formatByteSize(entry.size))
  }

  const { method, crc, dataOffset, compressedSize } = entry.zipMeta
  const compressed = zipBytes.subarray(dataOffset, dataOffset + compressedSize)

  let output: Uint8Array<ArrayBuffer>
  if (method === 0) {
    if (compressed.length > maxBytes) {
      throw new ArchiveExtractorError(limitErrorCode, formatByteSize(compressed.length))
    }
    output = compressed.slice()
  } else if (method === 8) {
    const chunks: Uint8Array[] = []
    let total = 0
    let streamError: unknown = null

    const inflate = new Inflate((chunk) => {
      if (streamError) throw streamError
      if (signal?.aborted) {
        streamError = new ArchiveExtractorError("cancelled")
        throw streamError
      }
      total += chunk.length
      if (total > maxBytes) {
        streamError = new ArchiveExtractorError(limitErrorCode, formatByteSize(total))
        throw streamError
      }
      if (chunk.length > 0) chunks.push(chunk)
    })

    let offset = 0
    try {
      while (offset < compressed.length) {
        assertNotAborted(signal)
        const remaining = Math.max(0, maxBytes - total)
        const sliceSize = Math.max(32, Math.min(8 * 1024, Math.floor(remaining / 1032)))
        const end = Math.min(offset + sliceSize, compressed.length)
        inflate.push(compressed.subarray(offset, end), end >= compressed.length)
        offset = end
        if (streamError) throw streamError
      }
      if (compressed.length === 0) {
        inflate.push(new Uint8Array(0), true)
      }
    } catch (error) {
      if (error instanceof ArchiveExtractorError) throw error
      if (streamError instanceof ArchiveExtractorError) throw streamError
      throw new ArchiveExtractorError(
        "corruptArchive",
        error instanceof Error ? error.message : String(error),
      )
    }

    if (streamError) {
      throw streamError instanceof ArchiveExtractorError
        ? streamError
        : new ArchiveExtractorError("corruptArchive", String(streamError))
    }
    output = concatByteChunks(chunks, total)
  } else {
    throw new ArchiveExtractorError("unsupportedFormat", `ZIP method ${method}`)
  }

  if (output.length !== entry.size || crc32(output) !== crc) {
    throw new ArchiveExtractorError("corruptArchive", entry.path)
  }
  return output
}

function stripSingleCompressionExt(fileName: string, ext: string): string {
  const lower = fileName.toLowerCase()
  if (lower.endsWith(ext) && fileName.length > ext.length) {
    return fileName.slice(0, fileName.length - ext.length)
  }
  return `${fileName}.out`
}

/**
 * Pure-JS parser for .zip, .tar, .tar.gz/.tgz, .tar.xz/.txz, .tar.zst/.tzst, .gz, .xz, .zst.
 * Never touches libarchive.wasm or spawns a WASM worker.
 */
export async function parsePureJsArchive(
  bytes: Uint8Array<ArrayBuffer>,
  fileName: string,
  options: {
    format?: ArchiveFormatId
    encoding?: ArchiveNameEncoding
    maxEntries?: number
    maxSingleFileBytes?: number
    maxTotalExtractedBytes?: number
    signal?: AbortSignal
  } = {},
): Promise<PureJsArchiveParseResult> {
  assertNotAborted(options.signal)
  const encoding = options.encoding ?? "auto"
  const maxEntries = options.maxEntries ?? ARCHIVE_EXTRACTOR_LIMITS.maxEntries
  const maxSingleFileBytes =
    options.maxSingleFileBytes ?? ARCHIVE_EXTRACTOR_LIMITS.maxSingleFileBytes
  const maxTotalExtractedBytes =
    options.maxTotalExtractedBytes ?? ARCHIVE_EXTRACTOR_LIMITS.maxTotalExtractedBytes

  const detected = options.format ?? detectArchiveFormat(bytes, fileName).format
  if (!detected || getArchiveEngine(detected) !== "js") {
    throw new ArchiveExtractorError("unsupportedFormat", fileName)
  }

  if (detected === "zip") {
    const parsed = parseZipBytesMetadata(bytes, { encoding, maxEntries })
    return {
      format: "zip",
      engine: "js",
      entries: parsed.entries,
      security: parsed.security,
      totalUnpackedBytes: parsed.totalUnpackedBytes,
      hasEncryptedEntries: parsed.hasEncryptedEntries,
      supportsEncodingSwitch: true,
      zipBytes: bytes,
    }
  }

  if (detected === "tar") {
    const parsed = await parseTarBytesBounded(bytes, {
      encoding,
      maxEntries,
      maxSingleFileBytes,
      maxTotalExtractedBytes,
      signal: options.signal,
    })
    return {
      format: "tar",
      engine: "js",
      entries: parsed.entries,
      security: parsed.security,
      totalUnpackedBytes: parsed.totalUnpackedBytes,
      hasEncryptedEntries: false,
      supportsEncodingSwitch: true,
    }
  }

  let decompressed: Uint8Array<ArrayBuffer>
  let singleExt = ".bin"
  let tarVariant: ArchiveFormatId = "tar.gz"
  let singleVariant: ArchiveFormatId = "gz"

  if (detected === "gz" || detected === "tar.gz") {
    decompressed = await decompressGzipBounded(bytes, maxTotalExtractedBytes, options.signal)
    singleExt = ".gz"
    tarVariant = "tar.gz"
    singleVariant = "gz"
  } else if (detected === "zst" || detected === "tar.zst") {
    decompressed = await decompressZstdBounded(bytes, maxTotalExtractedBytes, options.signal)
    singleExt = ".zst"
    tarVariant = "tar.zst"
    singleVariant = "zst"
  } else {
    decompressed = await decompressXzBounded(bytes, maxTotalExtractedBytes, options.signal)
    singleExt = ".xz"
    tarVariant = "tar.xz"
    singleVariant = "xz"
  }

  const looksLikeTar =
    detected === "tar.gz" ||
    detected === "tar.xz" ||
    detected === "tar.zst" ||
    isTarHeaderBytes(decompressed)

  if (looksLikeTar && isTarHeaderBytes(decompressed)) {
    const parsed = await parseTarBytesBounded(decompressed, {
      encoding,
      maxEntries,
      maxSingleFileBytes,
      maxTotalExtractedBytes,
      signal: options.signal,
    })
    return {
      format: tarVariant,
      engine: "js",
      entries: parsed.entries,
      security: parsed.security,
      totalUnpackedBytes: parsed.totalUnpackedBytes,
      hasEncryptedEntries: false,
      supportsEncodingSwitch: true,
    }
  }

  // Single-file compressed stream (.gz / .xz / .zst)
  if (decompressed.length > maxSingleFileBytes) {
    throw new ArchiveExtractorError("singleFileTooLarge", formatByteSize(decompressed.length))
  }
  const innerName = stripSingleCompressionExt(fileName || `decompressed${singleExt}`, singleExt)
  const record = buildArchiveEntryRecord({
    id: 0,
    rawPath: innerName,
    type: "file",
    size: decompressed.length,
    compressedSize: bytes.length,
    modifiedAt: Date.now(),
    data: decompressed,
  })
  return {
    format: singleVariant,
    engine: "js",
    entries: [record],
    security: summarizeArchiveSecurity([record]),
    totalUnpackedBytes: decompressed.length,
    hasEncryptedEntries: false,
    supportsEncodingSwitch: false,
  }
}

function deduplicateZipPath(candidate: string, used: Set<string>): { path: string; renamed: boolean } {
  if (!used.has(candidate)) {
    used.add(candidate)
    return { path: candidate, renamed: false }
  }
  const isDir = candidate.endsWith("/")
  const base = isDir ? candidate.slice(0, -1) : candidate
  const slash = base.lastIndexOf("/")
  const dir = slash >= 0 ? base.slice(0, slash + 1) : ""
  const leaf = slash >= 0 ? base.slice(slash + 1) : base
  const dot = !isDir ? leaf.lastIndexOf(".") : -1
  const stem = dot > 0 ? leaf.slice(0, dot) : leaf
  const ext = dot > 0 ? leaf.slice(dot) : ""

  let counter = 1
  while (counter < 10_000) {
    const next = `${dir}${stem}-${counter}${ext}${isDir ? "/" : ""}`
    if (!used.has(next)) {
      used.add(next)
      return { path: next, renamed: true }
    }
    counter += 1
  }
  throw new ArchiveExtractorError("extractionFailed", "Unable to deduplicate archive path")
}

/**
 * Repacks extracted entries into a universal UTF-8 .zip archive.
 * All paths pass through sanitizeArchiveEntryPath and collision deduplication.
 */
export async function repackEntriesToUtf8Zip(
  sources: readonly RepackZipSource[],
  options: {
    level?: ZipCompressionLevel
    signal?: AbortSignal
    onProgress?: (current: number, total: number) => void
  } = {},
): Promise<RepackZipResult> {
  assertNotAborted(options.signal)
  const level = options.level ?? 6
  const maxEntries = ARCHIVE_EXTRACTOR_LIMITS.maxEntries
  const maxTotal = ARCHIVE_EXTRACTOR_LIMITS.maxTotalExtractedBytes

  if (sources.length === 0) {
    throw new ArchiveExtractorError("noExtractableEntries")
  }
  if (sources.length > maxEntries) {
    throw new ArchiveExtractorError("entryLimitExceeded", String(maxEntries))
  }

  const normalizedSources: Array<{
    path: string
    data: Uint8Array
    modifiedAt: number
    isDirectory: boolean
  }> = []
  const usedPaths = new Set<string>()
  const usedFilePaths = new Set<string>()
  let renamedDuplicates = 0
  let totalInputBytes = 0

  for (const source of sources) {
    const sanitized = sanitizeArchiveEntryPath(
      source.path,
      source.isDirectory ? "directory" : "file",
    )
    if (sanitized.skipped || !sanitized.safePath) continue
    if (sanitized.isDirectory) {
      if (usedPaths.has(sanitized.safePath) || usedFilePaths.has(sanitized.safePath.slice(0, -1))) {
        continue
      }
      usedPaths.add(sanitized.safePath)
      normalizedSources.push({
        path: sanitized.safePath,
        data: new Uint8Array(0),
        modifiedAt: source.modifiedAt ?? Date.now(),
        isDirectory: true,
      })
      continue
    }

    if (source.data.length > ARCHIVE_EXTRACTOR_LIMITS.maxSingleFileBytes) {
      throw new ArchiveExtractorError("singleFileTooLarge", formatByteSize(source.data.length))
    }
    totalInputBytes += source.data.length
    if (totalInputBytes > maxTotal) {
      throw new ArchiveExtractorError("totalSizeLimitExceeded", formatByteSize(totalInputBytes))
    }

    const deduped = deduplicateZipPath(sanitized.safePath, usedPaths)
    if (deduped.renamed) renamedDuplicates += 1
    usedFilePaths.add(deduped.path)
    normalizedSources.push({
      path: deduped.path,
      data: source.data,
      modifiedAt: source.modifiedAt ?? Date.now(),
      isDirectory: false,
    })
  }

  if (normalizedSources.length === 0) {
    throw new ArchiveExtractorError("noExtractableEntries")
  }

  const outChunks: Uint8Array[] = []
  let outLength = 0
  const zipState: { error: FlateError | ArchiveExtractorError | null } = { error: null }

  const zip = new Zip((err, chunk) => {
    if (err) {
      zipState.error = err
      return
    }
    outLength += chunk.length
    if (outLength > maxTotal) {
      zipState.error = new ArchiveExtractorError(
        "totalSizeLimitExceeded",
        formatByteSize(outLength),
      )
      return
    }
    if (chunk.length > 0) outChunks.push(chunk)
  })

  const total = normalizedSources.length
  const minDosMs = new Date(1980, 0, 1).getTime()
  const maxDosMs = new Date(2107, 11, 31).getTime()

  for (let i = 0; i < total; i += 1) {
    assertNotAborted(options.signal)
    if (zipState.error) break
    const item = normalizedSources[i]
    const entryStream =
      level === 0 || item.isDirectory
        ? new ZipPassThrough(item.path)
        : new ZipDeflate(item.path, { level })

    const safeMs =
      Number.isFinite(item.modifiedAt) && item.modifiedAt > 0
        ? Math.max(minDosMs, Math.min(maxDosMs, item.modifiedAt))
        : Date.now()
    entryStream.mtime = new Date(safeMs)

    zip.add(entryStream)
    entryStream.push(item.data, true)
    options.onProgress?.(i + 1, total)

    if (i > 0 && i % 25 === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  assertNotAborted(options.signal)
  if (!zipState.error) {
    zip.end()
  }
  if (zipState.error) {
    throw zipState.error instanceof ArchiveExtractorError
      ? zipState.error
      : new ArchiveExtractorError("extractionFailed", zipState.error.message)
  }

  return {
    bytes: concatByteChunks(outChunks, outLength),
    fileCount: normalizedSources.filter((item) => !item.isDirectory).length,
    totalInputBytes,
    renamedDuplicates,
  }
}

export function buildConvertedZipFileName(sourceFileName: string): string {
  const trimmed = sourceFileName.trim()
  if (!trimmed) return "converted-archive.zip"
  const lower = trimmed.toLowerCase()
  for (const [ext] of ARCHIVE_EXTENSION_MAP) {
    if (lower.endsWith(ext) && trimmed.length > ext.length) {
      return `${trimmed.slice(0, trimmed.length - ext.length)}.zip`
    }
  }
  return `${trimmed}.zip`
}

// Valid minimal 1x1 teal PNG (68 bytes) for safe bitmap preview in the sample archive.
const SAMPLE_PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48,
  0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00,
  0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08,
  0xd7, 0x63, 0x28, 0xc9, 0xc8, 0x00, 0x00, 0x01, 0x82, 0x00, 0xf2, 0x66, 0x9b, 0x60,
  0x57, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
])

// Raw GBK bytes for "docs/项目说明.txt":
// "docs/" + 项(CF EE) 目(C4 BF) 说(CB B5) 明(C3 F7) + ".txt"
export const SAMPLE_GBK_FILENAME_BYTES = Uint8Array.from([
  0x64, 0x6f, 0x63, 0x73, 0x2f, 0xcf, 0xee, 0xc4, 0xbf, 0xcb, 0xb5, 0xc3, 0xf7, 0x2e,
  0x74, 0x78, 0x74,
])

function patchTarHeaderNameBytes(
  tarBytes: Uint8Array,
  placeholderAscii: string,
  replacementBytes: Uint8Array,
): void {
  const placeholder = new TextEncoder().encode(placeholderAscii)
  let offset = 0
  while (offset + 512 <= tarBytes.length) {
    let allZero = true
    for (let i = 0; i < 512; i += 1) {
      if (tarBytes[offset + i] !== 0) {
        allZero = false
        break
      }
    }
    if (allZero) break

    let matches = true
    for (let i = 0; i < placeholder.length; i += 1) {
      if (tarBytes[offset + i] !== placeholder[i]) {
        matches = false
        break
      }
    }
    if (matches && tarBytes[offset + placeholder.length] === 0) {
      // Clear 100-byte name field and write raw replacement bytes
      tarBytes.fill(0, offset, offset + 100)
      tarBytes.set(replacementBytes, offset)
      // Recompute 8-byte TAR header checksum at offset + 148
      tarBytes.fill(0x20, offset + 148, offset + 156)
      let sum = 0
      for (let i = 0; i < 512; i += 1) sum += tarBytes[offset + i]
      const octal = sum.toString(8).padStart(6, "0")
      for (let i = 0; i < 6; i += 1) tarBytes[offset + 148 + i] = octal.charCodeAt(i)
      tarBytes[offset + 154] = 0
      tarBytes[offset + 155] = 0x20
      return
    }

    const size = readTarOctal(tarBytes, offset + 124, 12)
    offset += 512 + Math.ceil(size / 512) * 512
  }
}

/**
 * Dynamically synthesizes a real .tar.gz sample archive containing nested folders,
 * UTF-8 & JSON files, a valid PNG bitmap, a genuine GBK-encoded Chinese filename
 * (for testing live encoding switching), and a harmless symlink entry (for testing
 * Zip-Slip / symlink security filtering).
 */
export async function createSampleTarGzArchive(): Promise<{
  file: File
  bytes: Uint8Array<ArrayBuffer>
}> {
  const readmeText = [
    "# Archive Extractor Demo Bundle",
    "",
    "This .tar.gz archive was generated 100% locally in your browser.",
    "- Nested directories (docs/, src/, assets/)",
    "- Live filename encoding switcher (try GB18030 vs UTF-8 on docs/项目说明.txt)",
    "- Built-in Zip-Slip & symlink guard (docs/external-symlink is automatically skipped)",
    "",
  ].join("\n")
  const gbkDocText =
    "这是一个文件名采用 GBK 编码的示例文件。切换文件名编码为 GB18030 或 Auto 即可正确显示中文文件名。\n"
  const configText = JSON.stringify(
    {
      name: "archive-extractor-demo",
      offline: true,
      supportedEngines: ["modern-tar", "fflate", "fzstd", "xz-decompress", "libarchive.js"],
      security: {
        zipSlipProtection: true,
        symlinkFiltering: true,
        maxInputMb: 200,
      },
    },
    null,
    2,
  )
  const encoder = new TextEncoder()
  const readmeBytes = Uint8Array.from(encoder.encode(readmeText))
  const gbkDocBytes = Uint8Array.from(encoder.encode(gbkDocText))
  const configBytes = Uint8Array.from(encoder.encode(configText))
  const pngBytes = Uint8Array.from(SAMPLE_PNG_BYTES)
  const placeholderName = "docs/gbk_placeholder_01.txt"
  const mtime = new Date("2026-01-15T08:00:00Z")

  const rawTar = await packTar([
    { header: { name: "docs/", type: "directory", size: 0, mtime } },
    {
      header: { name: "docs/README.md", type: "file", size: readmeBytes.length, mtime },
      body: readmeBytes,
    },
    {
      header: { name: placeholderName, type: "file", size: gbkDocBytes.length, mtime },
      body: gbkDocBytes,
    },
    {
      header: {
        name: "docs/external-symlink",
        type: "symlink",
        size: 0,
        linkname: "/etc/hosts",
        mtime,
      },
    },
    { header: { name: "src/", type: "directory", size: 0, mtime } },
    {
      header: { name: "src/config.json", type: "file", size: configBytes.length, mtime },
      body: configBytes,
    },
    { header: { name: "assets/", type: "directory", size: 0, mtime } },
    {
      header: { name: "assets/badge.png", type: "file", size: pngBytes.length, mtime },
      body: pngBytes,
    },
  ])

  const tarCopy = new Uint8Array(rawTar)
  patchTarHeaderNameBytes(tarCopy, placeholderName, SAMPLE_GBK_FILENAME_BYTES)

  const gzBytes = new Uint8Array(gzipSync(tarCopy, { level: 6 }))
  const file = new File([gzBytes], "demo-archive-bundle.tar.gz", {
    type: "application/gzip",
  })
  return { file, bytes: gzBytes }
}
