import { unzlibSync, zlibSync } from "fflate"
import { crc32 } from "./compression-files"

export const IMAGE_WATERMARK_WORKER_ERR_PREFIX = "IMAGE_WATERMARK_ERR::"

export type LosslessImageFormat = "jpeg" | "png" | "webp"
export type OutputImageFormat = "png" | "jpeg" | "webp"
export type BatchOutputFormat = "match" | OutputImageFormat
export type WatermarkLayoutMode = "tiled" | "anchor"

export const WATERMARK_ANCHOR_POSITIONS = [
  "top-left",
  "top-center",
  "top-right",
  "middle-left",
  "center",
  "middle-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
] as const

export type WatermarkAnchorPosition = (typeof WATERMARK_ANCHOR_POSITIONS)[number]

export const IMAGE_WATERMARK_LIMITS = {
  inputBytes: 25 * 1024 * 1024,
  stampBytes: 10 * 1024 * 1024,
  batchFiles: 30,
  batchInputBytes: 120 * 1024 * 1024,
  batchOutputBytes: 128 * 1024 * 1024,
  maxSinglePixels: 24_000_000,
  maxCanvasEdge: 16_384,
  maxBatchTotalPixels: 180_000_000,
  maxTextLength: 200,
  maxTileDraws: 2_000,
} as const

export const ID_WATERMARK_PRESET_TEXTS = [
  "仅供实名认证使用 · 他用无效",
  "仅供办理业务使用 · 再次复印无效",
  "仅供内部审核存档 · 严禁传播",
  "FOR VERIFICATION ONLY · DO NOT COPY",
] as const

export type ImageWatermarkErrorCode =
  | "emptyFile"
  | "inputTooLarge"
  | "unsupportedFormat"
  | "corruptImage"
  | "imageTooLarge"
  | "batchFileLimit"
  | "batchInputBudget"
  | "batchPixelBudget"
  | "outputTooLarge"
  | "emptyWatermarkText"
  | "watermarkTextTooLong"
  | "missingLogo"
  | "invalidLogo"
  | "invalidOptions"
  | "canvasUnavailable"
  | "cancelled"
  | "timeout"
  | "workerFailed"
  | "invalidDataUrl"

export class ImageWatermarkError extends Error {
  constructor(
    public readonly code: ImageWatermarkErrorCode,
    public readonly detail = "",
  ) {
    super([code, detail].filter(Boolean).join(": "))
    this.name = "ImageWatermarkError"
  }
}

export interface IdWatermarkOptions {
  text: string
  fontSize: number
  scaleWithImage: boolean
  opacityPct: number
  angleDeg: number
  gapX: number
  gapY: number
  stagger: boolean
  color: string
  strokeEnabled: boolean
  strokeColor: string
  dualColorEnabled: boolean
  secondaryColor: string
  antiAiNoise: boolean
  outputFormat: OutputImageFormat
  qualityPct: number
}

export const DEFAULT_ID_WATERMARK_OPTIONS: IdWatermarkOptions = {
  text: "仅供实名认证使用 · 他用无效",
  fontSize: 28,
  scaleWithImage: true,
  opacityPct: 34,
  angleDeg: -28,
  gapX: 120,
  gapY: 96,
  stagger: true,
  color: "#475569",
  strokeEnabled: true,
  strokeColor: "#ffffff",
  dualColorEnabled: false,
  secondaryColor: "#1d4ed8",
  antiAiNoise: true,
  outputFormat: "jpeg",
  qualityPct: 90,
}

export interface BatchLogoOptions {
  logoEnabled: boolean
  textEnabled: boolean
  text: string
  layout: WatermarkLayoutMode
  anchor: WatermarkAnchorPosition
  marginPct: number
  logoScalePct: number
  fontSizePct: number
  opacityPct: number
  rotationDeg: number
  textColor: string
  textStrokeEnabled: boolean
  textStrokeColor: string
  gapXPct: number
  gapYPct: number
  outputFormat: BatchOutputFormat
  qualityPct: number
}

export const DEFAULT_BATCH_LOGO_OPTIONS: BatchLogoOptions = {
  logoEnabled: false,
  textEnabled: true,
  text: "© Tool Station",
  layout: "anchor",
  anchor: "bottom-right",
  marginPct: 4,
  logoScalePct: 16,
  fontSizePct: 3.2,
  opacityPct: 82,
  rotationDeg: 0,
  textColor: "#ffffff",
  textStrokeEnabled: true,
  textStrokeColor: "#0f172a",
  gapXPct: 18,
  gapYPct: 16,
  outputFormat: "match",
  qualityPct: 90,
}

export interface LosslessStripOptions {
  preserveIccProfile: boolean
  preservePhysicalResolution: boolean
}

export const DEFAULT_LOSSLESS_STRIP_OPTIONS: LosslessStripOptions = {
  preserveIccProfile: true,
  preservePhysicalResolution: true,
}

export interface TilePlacement {
  row: number
  col: number
  x: number
  y: number
  angleDeg: number
  scale: number
  opacityMultiplier: number
  colorIndex: 0 | 1
}

export interface AnchorPlacement {
  x: number
  y: number
  width: number
  height: number
  centerX: number
  centerY: number
}

export interface ContainerSegmentInfo {
  id: string
  category: "privacy" | "icc" | "physical" | "image" | "header"
  byteLength: number
  detail?: string
}

export interface PngTextEntry {
  chunk: "tEXt" | "zTXt" | "iTXt"
  keyword: string
  preview: string
}

export interface BinaryContainerInspection {
  format: LosslessImageFormat
  width: number
  height: number
  animated: boolean
  totalBytes: number
  segments: ContainerSegmentInfo[]
  hasExif: boolean
  hasXmp: boolean
  hasIptc: boolean
  hasComment: boolean
  hasIccProfile: boolean
  iccBytes: number
  hasPhysicalInfo: boolean
  pngTextEntries: PngTextEntry[]
  webpExifPayload?: Uint8Array<ArrayBuffer>
  webpXmpXml?: string
}

export interface LosslessStripResult {
  bytes: Uint8Array<ArrayBuffer>
  format: LosslessImageFormat
  mime: string
  originalBytes: number
  outputBytes: number
  bytesRemoved: number
  removedSegments: string[]
  keptSegments: string[]
  preservedIcc: boolean
  preservedPhysical: boolean
  imagePayloadBytes: number
  imageStreamIntact: boolean
}

export interface SensitiveFieldEntry {
  key: string
  category: "camera" | "location" | "datetime" | "software" | "other"
  value: string
  sensitive: boolean
}

export interface SensitiveMetadataAudit {
  fields: SensitiveFieldEntry[]
  privacyFieldCount: number
  hasGps: boolean
  latitude?: number
  longitude?: number
  hasPrivacyMetadata: boolean
  hasIccProfile: boolean
  iccBytes: number
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const
const ICC_APP2_HEADER = "ICC_PROFILE\0"
const EXIF_HEADER = "Exif\0\0"
const XMP_APP1_HEADER = "http://ns.adobe.com/xap/1.0/\0"
const EXT_XMP_APP1_HEADER = "http://ns.adobe.com/xmp/extension/\0"

const MIME_BY_FORMAT: Record<LosslessImageFormat, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
}

const EXTENSION_BY_FORMAT: Record<LosslessImageFormat, string> = {
  jpeg: "jpg",
  png: "png",
  webp: "webp",
}

const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
])

const PNG_CRITICAL_AND_SAFE_CHUNKS = new Set([
  "IHDR",
  "PLTE",
  "IDAT",
  "IEND",
  "tRNS",
  "gAMA",
  "cHRM",
  "sRGB",
  "sBIT",
  "bKGD",
  "hIST",
  "sPLT",
  "cICP",
  "mDCV",
  "cLLI",
  "acTL",
  "fcTL",
  "fdAT",
])

const PNG_PRIVACY_TEXT_CHUNKS = new Set(["tEXt", "zTXt", "iTXt"])

function asciiSlice(bytes: Uint8Array, start: number, end: number): string {
  let out = ""
  const limit = Math.min(bytes.length, end)
  for (let i = start; i < limit; i++) {
    out += String.fromCharCode(bytes[i])
  }
  return out
}

function startsWithAscii(bytes: Uint8Array, prefix: string): boolean {
  if (bytes.length < prefix.length) return false
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[i] !== prefix.charCodeAt(i)) return false
  }
  return true
}

function writeUint32BE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff
  target[offset + 1] = (value >>> 16) & 0xff
  target[offset + 2] = (value >>> 8) & 0xff
  target[offset + 3] = value & 0xff
}

function writeUint32LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff
  target[offset + 1] = (value >>> 8) & 0xff
  target[offset + 2] = (value >>> 16) & 0xff
  target[offset + 3] = (value >>> 24) & 0xff
}

function writeUint16LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff
  target[offset + 1] = (value >>> 8) & 0xff
}

function concatUint8Arrays(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0
  for (const part of parts) total += part.byteLength
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.byteLength
  }
  return out
}

function bytesEqualChunks(left: readonly Uint8Array[], right: readonly Uint8Array[]): boolean {
  let leftTotal = 0
  let rightTotal = 0
  for (const part of left) leftTotal += part.byteLength
  for (const part of right) rightTotal += part.byteLength
  if (leftTotal !== rightTotal) return false

  let li = 0
  let lo = 0
  let ri = 0
  let ro = 0
  while (li < left.length && ri < right.length) {
    const lChunk = left[li]
    const rChunk = right[ri]
    const step = Math.min(lChunk.byteLength - lo, rChunk.byteLength - ro)
    for (let i = 0; i < step; i++) {
      if (lChunk[lo + i] !== rChunk[ro + i]) return false
    }
    lo += step
    ro += step
    if (lo >= lChunk.byteLength) {
      li++
      lo = 0
    }
    if (ro >= rChunk.byteLength) {
      ri++
      ro = 0
    }
  }
  return li === left.length && ri === right.length
}

/** Deterministic seeded PRNG (Mulberry32) for anti-AI micro-jitter & noise */
export function createSeededPrng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function hashStringSeed(value: string): number {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

export function formatToMime(format: LosslessImageFormat): string {
  return MIME_BY_FORMAT[format]
}

export function formatToExtension(format: LosslessImageFormat): string {
  return EXTENSION_BY_FORMAT[format]
}

export function sanitizeOutputStem(filename: string, fallback = "image"): string {
  const dot = filename.lastIndexOf(".")
  const stem = dot > 0 ? filename.slice(0, dot) : filename
  let cleaned = Array.from(
    stem
      .normalize("NFC")
      .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "_")
      .replace(/^[. ]+|[. ]+$/g, ""),
  )
    .slice(0, 72)
    .join("")
  if (!cleaned) cleaned = fallback
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned)) {
    cleaned = `_${cleaned}`
  }
  return cleaned
}

export function uniqueOutputFilename(
  originalName: string,
  suffix: string,
  extension: string,
  used: Set<string>,
): string {
  const stem = sanitizeOutputStem(originalName)
  const cleanExt = extension.replace(/^\./, "").toLowerCase() || "png"
  const base = suffix ? `${stem}-${suffix}` : stem
  let candidate = `${base}.${cleanExt}`
  let counter = 2
  while (used.has(candidate.toLowerCase())) {
    candidate = `${base}-${counter++}.${cleanExt}`
  }
  used.add(candidate.toLowerCase())
  return candidate
}

/** Detect JPEG / PNG / WebP from binary magic header */
export function detectImageFormat(bytes: Uint8Array): LosslessImageFormat | null {
  if (!bytes || bytes.length < 4) return null
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "jpeg"
  if (bytes.length >= 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return "png"
  if (
    bytes.length >= 12 &&
    asciiSlice(bytes, 0, 4) === "RIFF" &&
    asciiSlice(bytes, 8, 12) === "WEBP"
  ) {
    return "webp"
  }
  return null
}

export function checkSingleImageDimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new ImageWatermarkError("corruptImage", `${width}x${height}`)
  }
  if (
    width > IMAGE_WATERMARK_LIMITS.maxCanvasEdge ||
    height > IMAGE_WATERMARK_LIMITS.maxCanvasEdge ||
    width * height > IMAGE_WATERMARK_LIMITS.maxSinglePixels
  ) {
    throw new ImageWatermarkError("imageTooLarge", `${width}x${height}`)
  }
}

export function checkBatchImageQueueBudget(
  items: ReadonlyArray<{ size: number; width?: number; height?: number }>,
): void {
  if (items.length > IMAGE_WATERMARK_LIMITS.batchFiles) {
    throw new ImageWatermarkError("batchFileLimit", `${items.length}`)
  }
  let totalBytes = 0
  let totalPixels = 0
  for (const item of items) {
    if (item.size <= 0) throw new ImageWatermarkError("emptyFile")
    if (item.size > IMAGE_WATERMARK_LIMITS.inputBytes) {
      throw new ImageWatermarkError("inputTooLarge", `${item.size}`)
    }
    totalBytes += item.size
    if (totalBytes > IMAGE_WATERMARK_LIMITS.batchInputBytes) {
      throw new ImageWatermarkError("batchInputBudget", `${totalBytes}`)
    }
    if (item.width !== undefined && item.height !== undefined) {
      checkSingleImageDimensions(item.width, item.height)
      totalPixels += item.width * item.height
      if (totalPixels > IMAGE_WATERMARK_LIMITS.maxBatchTotalPixels) {
        throw new ImageWatermarkError("batchPixelBudget", `${totalPixels}`)
      }
    }
  }
}

/** Decode a data:image/... URL into a File, rejecting invalid or oversized payloads */
export function dataUrlToImageFile(dataUrl: string, fallbackName = "incoming-image"): File {
  const trimmed = dataUrl.trim()
  const match = /^data:(image\/[a-z0-9.+-]+)((?:;[a-z0-9_.=-]+)*?)(;base64)?,(.*)$/i.exec(trimmed)
  if (!match) {
    throw new ImageWatermarkError("invalidDataUrl")
  }
  const mime = match[1].toLowerCase()
  const isBase64 = Boolean(match[3])
  const payload = match[4]

  let bytes: Uint8Array<ArrayBuffer>
  try {
    if (isBase64) {
      const normalized = payload.replace(/\s+/g, "")
      if (!normalized || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 !== 0) {
        throw new ImageWatermarkError("invalidDataUrl")
      }
      const binary = atob(normalized)
      bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i)
      }
    } else {
      const decoded = decodeURIComponent(payload)
      bytes = new TextEncoder().encode(decoded) as Uint8Array<ArrayBuffer>
    }
  } catch (cause) {
    if (cause instanceof ImageWatermarkError) throw cause
    throw new ImageWatermarkError("invalidDataUrl")
  }

  if (bytes.byteLength === 0) throw new ImageWatermarkError("emptyFile")
  if (bytes.byteLength > IMAGE_WATERMARK_LIMITS.inputBytes) {
    throw new ImageWatermarkError("inputTooLarge")
  }

  const extMap: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/svg+xml": "svg",
    "image/gif": "gif",
    "image/bmp": "bmp",
  }
  const ext = extMap[mime] ?? "bin"
  return new File([bytes], `${sanitizeOutputStem(fallbackName, "incoming-image")}.${ext}`, {
    type: mime === "image/jpg" ? "image/jpeg" : mime,
  })
}

// ============================================================================
// Pure TS Raster Header & Binary Container Inspector / Lossless Stripper
// ============================================================================

function inspectPngHeader(bytes: Uint8Array): { width: number; height: number; animated: boolean } {
  if (bytes.length < 33) throw new ImageWatermarkError("corruptImage", "PNG too small")
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (asciiSlice(bytes, 12, 16) !== "IHDR") {
    throw new ImageWatermarkError("corruptImage", "Missing IHDR")
  }
  const ihdrLen = view.getUint32(8, false)
  if (ihdrLen !== 13) throw new ImageWatermarkError("corruptImage", "Invalid IHDR length")
  const width = view.getUint32(16, false)
  const height = view.getUint32(20, false)
  if (width < 1 || height < 1) throw new ImageWatermarkError("corruptImage", "Zero PNG dimensions")
  let animated = false
  let offset = 8
  while (offset + 12 <= bytes.length) {
    const len = view.getUint32(offset, false)
    const type = asciiSlice(bytes, offset + 4, offset + 8)
    if (offset + 12 + len > bytes.length) break
    if (type === "acTL") animated = true
    if (type === "IDAT" || type === "IEND") break
    offset += 12 + len
  }
  return { width, height, animated }
}

function inspectJpegHeader(bytes: Uint8Array): { width: number; height: number; animated: boolean } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let pos = 2
  while (pos < bytes.length) {
    if (bytes[pos] !== 0xff) throw new ImageWatermarkError("corruptImage", "Invalid JPEG marker")
    while (pos < bytes.length && bytes[pos] === 0xff) pos++
    if (pos >= bytes.length) break
    const marker = bytes[pos++]
    if (marker === 0xd9 || marker === 0xda) break
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue
    if (pos + 2 > bytes.length) throw new ImageWatermarkError("corruptImage", "Truncated JPEG segment")
    const segLen = view.getUint16(pos, false)
    if (segLen < 2 || pos + segLen > bytes.length) {
      throw new ImageWatermarkError("corruptImage", "Malformed JPEG segment length")
    }
    if (JPEG_SOF_MARKERS.has(marker) && segLen >= 8) {
      const height = view.getUint16(pos + 3, false)
      const width = view.getUint16(pos + 5, false)
      if (width < 1 || height < 1) {
        throw new ImageWatermarkError("corruptImage", "Zero JPEG dimensions")
      }
      return { width, height, animated: false }
    }
    pos += segLen
  }
  throw new ImageWatermarkError("corruptImage", "JPEG missing SOF frame header")
}

function inspectWebpHeader(bytes: Uint8Array): { width: number; height: number; animated: boolean } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const riffSize = view.getUint32(4, true)
  const riffEnd = 8 + riffSize
  if (riffSize < 4 || riffEnd > bytes.length) {
    throw new ImageWatermarkError("corruptImage", "Truncated RIFF WebP container")
  }
  for (let p = 12; p + 8 <= riffEnd;) {
    const tag = asciiSlice(bytes, p, p + 4)
    const len = view.getUint32(p + 4, true)
    const start = p + 8
    if (start + len > riffEnd) {
      throw new ImageWatermarkError("corruptImage", "Truncated WebP chunk")
    }
    if (tag === "VP8X" && len >= 10) {
      const u24 = (off: number) => bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16)
      const width = u24(start + 4) + 1
      const height = u24(start + 7) + 1
      return { width, height, animated: Boolean(bytes[start] & 0x02) }
    }
    if (
      tag === "VP8 " &&
      len >= 10 &&
      bytes[start + 3] === 0x9d &&
      bytes[start + 4] === 0x01 &&
      bytes[start + 5] === 0x2a
    ) {
      return {
        width: view.getUint16(start + 6, true) & 0x3fff,
        height: view.getUint16(start + 8, true) & 0x3fff,
        animated: false,
      }
    }
    if (tag === "VP8L" && len >= 5 && bytes[start] === 0x2f) {
      const bits = view.getUint32(start + 1, true)
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >>> 14) & 0x3fff) + 1,
        animated: false,
      }
    }
    p = start + len + (len % 2)
  }
  throw new ImageWatermarkError("corruptImage", "WebP missing bitstream header")
}

export function inspectRasterHeader(bytes: Uint8Array): {
  format: LosslessImageFormat
  width: number
  height: number
  mime: string
  animated: boolean
} {
  if (!bytes || bytes.byteLength === 0) throw new ImageWatermarkError("emptyFile")
  if (bytes.byteLength > IMAGE_WATERMARK_LIMITS.inputBytes) {
    throw new ImageWatermarkError("inputTooLarge")
  }
  const format = detectImageFormat(bytes)
  if (!format) throw new ImageWatermarkError("unsupportedFormat")
  const dims =
    format === "png"
      ? inspectPngHeader(bytes)
      : format === "jpeg"
        ? inspectJpegHeader(bytes)
        : inspectWebpHeader(bytes)
  checkSingleImageDimensions(dims.width, dims.height)
  return {
    format,
    width: dims.width,
    height: dims.height,
    mime: MIME_BY_FORMAT[format],
    animated: dims.animated,
  }
}

interface ParsedJpegSegment {
  marker: number
  rawSegment: Uint8Array
  payload: Uint8Array
  kind: "privacy" | "icc" | "image" | "header"
  label: string
  isExif?: boolean
  isXmp?: boolean
  isIptc?: boolean
  isComment?: boolean
}

function parseJpegContainer(bytes: Uint8Array): {
  width: number
  height: number
  segments: ParsedJpegSegment[]
  imagePayloadChunks: Uint8Array[]
} {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new ImageWatermarkError("corruptImage", "Invalid JPEG SOI")
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const segments: ParsedJpegSegment[] = []
  const imagePayloadChunks: Uint8Array[] = []
  let pos = 2
  let width = 0
  let height = 0
  let seenSof = false
  let seenSos = false
  let seenEoi = false

  while (pos < bytes.length) {
    if (bytes[pos] !== 0xff) {
      throw new ImageWatermarkError("corruptImage", `Expected JPEG 0xFF marker at ${pos}`)
    }
    const markerStart = pos
    while (pos < bytes.length && bytes[pos] === 0xff) pos++
    if (pos >= bytes.length) {
      throw new ImageWatermarkError("corruptImage", "Truncated JPEG marker")
    }
    const marker = bytes[pos++]
    if (marker === 0x00) {
      throw new ImageWatermarkError("corruptImage", "Unexpected stuffed 0xFF00 outside scan")
    }
    if (marker === 0xd8) {
      throw new ImageWatermarkError("corruptImage", "Unexpected nested SOI in top-level stream")
    }
    if (marker === 0xd9) {
      if (!seenSof || !seenSos) {
        throw new ImageWatermarkError("corruptImage", "JPEG reached EOI without frame or scan data")
      }
      seenEoi = true
      segments.push({
        marker,
        rawSegment: new Uint8Array([0xff, 0xd9]),
        payload: new Uint8Array(0),
        kind: "header",
        label: "EOI",
      })
      break
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      segments.push({
        marker,
        rawSegment: new Uint8Array([0xff, marker]),
        payload: new Uint8Array(0),
        kind: "image",
        label: `M_${marker.toString(16).toUpperCase()}`,
      })
      continue
    }
    if (pos + 2 > bytes.length) {
      throw new ImageWatermarkError("corruptImage", "Truncated JPEG segment length")
    }
    const segLen = view.getUint16(pos, false)
    if (segLen < 2 || pos + segLen > bytes.length) {
      throw new ImageWatermarkError("corruptImage", "Invalid JPEG segment bounds")
    }
    const payload = bytes.subarray(pos + 2, pos + segLen)
    const rawSegment = new Uint8Array(2 + segLen)
    rawSegment[0] = 0xff
    rawSegment[1] = marker
    rawSegment.set(bytes.subarray(pos, pos + segLen), 2)

    if (JPEG_SOF_MARKERS.has(marker)) {
      if (segLen < 8) throw new ImageWatermarkError("corruptImage", "Malformed JPEG SOF")
      seenSof = true
      height = view.getUint16(pos + 3, false)
      width = view.getUint16(pos + 5, false)
      segments.push({
        marker,
        rawSegment,
        payload,
        kind: "image",
        label: `SOF${marker - 0xc0}`,
      })
      imagePayloadChunks.push(rawSegment)
      pos += segLen
      continue
    }

    if (marker === 0xda) {
      seenSos = true
      segments.push({
        marker,
        rawSegment,
        payload,
        kind: "image",
        label: "SOS",
      })
      imagePayloadChunks.push(rawSegment)
      pos += segLen
      const scanStart = pos
      while (pos < bytes.length) {
        if (bytes[pos] !== 0xff) {
          pos++
          continue
        }
        let ffEnd = pos + 1
        while (ffEnd < bytes.length && bytes[ffEnd] === 0xff) {
          ffEnd++
        }
        if (ffEnd >= bytes.length) {
          throw new ImageWatermarkError("corruptImage", "Truncated JPEG entropy scan")
        }
        const next = bytes[ffEnd]
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
          pos = ffEnd + 1
          continue
        }
        // Encountered real marker terminating this entropy-coded scan
        const scanSlice = bytes.subarray(scanStart, pos)
        segments.push({
          marker: -1,
          rawSegment: scanSlice,
          payload: scanSlice,
          kind: "image",
          label: "SCAN",
        })
        imagePayloadChunks.push(scanSlice)
        break
      }
      if (pos >= bytes.length) {
        throw new ImageWatermarkError("corruptImage", "JPEG missing EOI after scan")
      }
      continue
    }

    // Non-SOS segments: classify privacy vs ICC vs image/header
    if (marker === 0xe1) {
      const isExif = startsWithAscii(payload, EXIF_HEADER)
      const isXmp =
        startsWithAscii(payload, XMP_APP1_HEADER) || startsWithAscii(payload, EXT_XMP_APP1_HEADER)
      segments.push({
        marker,
        rawSegment,
        payload,
        kind: "privacy",
        label: isExif ? "APP1 (EXIF)" : isXmp ? "APP1 (XMP)" : "APP1",
        isExif,
        isXmp,
      })
    } else if (marker === 0xe2) {
      if (startsWithAscii(payload, ICC_APP2_HEADER)) {
        segments.push({
          marker,
          rawSegment,
          payload,
          kind: "icc",
          label: "APP2 (ICC Profile)",
        })
      } else {
        segments.push({
          marker,
          rawSegment,
          payload,
          kind: "privacy",
          label: "APP2 (Metadata)",
        })
      }
    } else if (marker === 0xed) {
      segments.push({
        marker,
        rawSegment,
        payload,
        kind: "privacy",
        label: "APP13 (IPTC/Photoshop)",
        isIptc: true,
      })
    } else if (marker === 0xec) {
      segments.push({
        marker,
        rawSegment,
        payload,
        kind: "privacy",
        label: "APP12 (PictureInfo)",
      })
    } else if (marker === 0xfe) {
      segments.push({
        marker,
        rawSegment,
        payload,
        kind: "privacy",
        label: "COM (Comment)",
        isComment: true,
      })
    } else if ((marker >= 0xe3 && marker <= 0xeb) || marker === 0xef) {
      segments.push({
        marker,
        rawSegment,
        payload,
        kind: "privacy",
        label: `APP${marker - 0xe0}`,
      })
    } else if (marker === 0xe0 || marker === 0xee) {
      segments.push({
        marker,
        rawSegment,
        payload,
        kind: "header",
        label: marker === 0xe0 ? "APP0 (JFIF)" : "APP14 (Adobe)",
      })
    } else {
      // DQT (0xDB), DHT (0xC4), DRI (0xDD), DAC (0xCC), DNL (0xDC), etc.
      const labelMap: Record<number, string> = {
        0xdb: "DQT",
        0xc4: "DHT",
        0xdd: "DRI",
        0xcc: "DAC",
        0xdc: "DNL",
      }
      segments.push({
        marker,
        rawSegment,
        payload,
        kind: "image",
        label: labelMap[marker] ?? `M_${marker.toString(16).toUpperCase()}`,
      })
      imagePayloadChunks.push(rawSegment)
    }

    pos += segLen
    void markerStart
  }

  if (!seenSof || !seenSos || !seenEoi) {
    throw new ImageWatermarkError("corruptImage", "Incomplete JPEG stream")
  }
  checkSingleImageDimensions(width, height)
  return { width, height, segments, imagePayloadChunks }
}

interface ParsedPngChunk {
  type: string
  data: Uint8Array
  rawChunk: Uint8Array
}

function decodePngTextPreview(type: "tEXt" | "zTXt" | "iTXt", data: Uint8Array): PngTextEntry {
  const nul = data.indexOf(0)
  const keyword =
    nul >= 0 ? asciiSlice(data, 0, Math.min(nul, 80)) : asciiSlice(data, 0, Math.min(data.length, 40))
  let text = ""
  try {
    if (type === "tEXt" && nul >= 0) {
      text = new TextDecoder("latin1").decode(data.subarray(nul + 1, Math.min(data.length, nul + 240)))
    } else if (type === "zTXt" && nul >= 0 && nul + 2 <= data.length) {
      const inflated = unzlibSync(data.subarray(nul + 2))
      text = new TextDecoder("latin1").decode(inflated.subarray(0, 240))
    } else if (type === "iTXt" && nul >= 0 && nul + 3 < data.length) {
      const compFlag = data[nul + 1]
      let cursor = nul + 3
      const langEnd = data.indexOf(0, cursor)
      if (langEnd >= 0) {
        const transEnd = data.indexOf(0, langEnd + 1)
        if (transEnd >= 0) {
          cursor = transEnd + 1
          const rawText = data.subarray(cursor)
          if (compFlag === 1) {
            text = new TextDecoder("utf-8").decode(unzlibSync(rawText).subarray(0, 240))
          } else {
            text = new TextDecoder("utf-8").decode(rawText.subarray(0, 240))
          }
        }
      }
    }
  } catch {
    text = "(compressed/binary text)"
  }
  const cleanPreview = text.replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, 120)
  return { chunk: type, keyword: keyword || type, preview: cleanPreview }
}

function parsePngContainer(bytes: Uint8Array): {
  width: number
  height: number
  animated: boolean
  chunks: ParsedPngChunk[]
  idatChunks: Uint8Array[]
} {
  if (bytes.length < 33 || !PNG_SIGNATURE.every((b, i) => bytes[i] === b)) {
    throw new ImageWatermarkError("corruptImage", "Invalid PNG signature")
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const chunks: ParsedPngChunk[] = []
  const idatChunks: Uint8Array[] = []
  let offset = 8
  let width = 0
  let height = 0
  let animated = false
  let seenIhdr = false
  let seenIdat = false
  let seenIend = false

  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) {
      throw new ImageWatermarkError("corruptImage", "Truncated PNG chunk header")
    }
    const len = view.getUint32(offset, false)
    for (let i = 0; i < 4; i++) {
      const c = bytes[offset + 4 + i]
      const isAlpha = (c >= 65 && c <= 90) || (c >= 97 && c <= 122)
      if (!isAlpha) {
        throw new ImageWatermarkError("corruptImage", "Invalid PNG chunk type")
      }
    }
    const type = asciiSlice(bytes, offset + 4, offset + 8)
    const dataStart = offset + 8
    const dataEnd = dataStart + len
    if (dataEnd + 4 > bytes.length) {
      throw new ImageWatermarkError("corruptImage", `Truncated PNG chunk ${type}`)
    }
    const expectedCrc = crc32(bytes.subarray(offset + 4, dataEnd))
    const actualCrc = view.getUint32(dataEnd, false)
    if (expectedCrc !== actualCrc) {
      throw new ImageWatermarkError("corruptImage", `CRC32 mismatch in PNG chunk ${type}`)
    }
    const data = bytes.subarray(dataStart, dataEnd)
    const rawChunk = bytes.subarray(offset, dataEnd + 4)

    if (!seenIhdr) {
      if (type !== "IHDR" || len !== 13) {
        throw new ImageWatermarkError("corruptImage", "PNG must start with valid IHDR")
      }
      width = view.getUint32(dataStart, false)
      height = view.getUint32(dataStart + 4, false)
      seenIhdr = true
    } else if (type === "IHDR") {
      throw new ImageWatermarkError("corruptImage", "Duplicate PNG IHDR")
    }

    if (type === "acTL") animated = true
    if (type === "IDAT") {
      seenIdat = true
      idatChunks.push(data)
    }

    chunks.push({ type, data, rawChunk })
    offset = dataEnd + 4

    if (type === "IEND") {
      if (len !== 0) throw new ImageWatermarkError("corruptImage", "Invalid PNG IEND length")
      seenIend = true
      break
    }
  }

  if (!seenIhdr || !seenIdat || !seenIend) {
    throw new ImageWatermarkError("corruptImage", "Incomplete PNG chunk sequence")
  }
  checkSingleImageDimensions(width, height)
  return { width, height, animated, chunks, idatChunks }
}

interface ParsedWebpChunk {
  tag: string
  payload: Uint8Array
}

function parseWebpContainer(bytes: Uint8Array): {
  width: number
  height: number
  animated: boolean
  chunks: ParsedWebpChunk[]
  imageChunks: Uint8Array[]
} {
  if (
    bytes.length < 20 ||
    asciiSlice(bytes, 0, 4) !== "RIFF" ||
    asciiSlice(bytes, 8, 12) !== "WEBP"
  ) {
    throw new ImageWatermarkError("corruptImage", "Invalid RIFF WebP header")
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const riffSize = view.getUint32(4, true)
  const riffEnd = 8 + riffSize
  if (riffSize < 12 || riffEnd > bytes.length) {
    throw new ImageWatermarkError("corruptImage", "Truncated RIFF WebP length")
  }

  const chunks: ParsedWebpChunk[] = []
  const imageChunks: Uint8Array[] = []
  let hasBitstream = false
  let offset = 12
  while (offset < riffEnd) {
    if (offset + 8 > riffEnd) {
      throw new ImageWatermarkError("corruptImage", "Truncated WebP chunk header")
    }
    const tag = asciiSlice(bytes, offset, offset + 4)
    const len = view.getUint32(offset + 4, true)
    const payloadStart = offset + 8
    const payloadEnd = payloadStart + len
    if (payloadEnd > riffEnd) {
      throw new ImageWatermarkError("corruptImage", `Truncated WebP chunk ${tag}`)
    }
    const payload = bytes.subarray(payloadStart, payloadEnd)
    chunks.push({ tag, payload })
    if (tag === "VP8 " || tag === "VP8L" || tag === "ANMF") {
      hasBitstream = true
    }
    if (tag === "VP8 " || tag === "VP8L" || tag === "ALPH" || tag === "ANIM" || tag === "ANMF") {
      imageChunks.push(payload)
    }
    offset = payloadEnd + (len % 2)
  }

  if (!hasBitstream) {
    throw new ImageWatermarkError("corruptImage", "WebP missing image bitstream chunk")
  }
  const dims = inspectWebpHeader(bytes)
  checkSingleImageDimensions(dims.width, dims.height)
  return {
    width: dims.width,
    height: dims.height,
    animated: dims.animated,
    chunks,
    imageChunks,
  }
}

function buildWebpChunkBytes(tag: string, payload: Uint8Array): Uint8Array {
  const pad = payload.byteLength % 2
  const out = new Uint8Array(8 + payload.byteLength + pad)
  for (let i = 0; i < 4; i++) {
    out[i] = tag.charCodeAt(i)
  }
  writeUint32LE(out, 4, payload.byteLength)
  out.set(payload, 8)
  return out
}

export function inspectBinaryContainerMetadata(bytes: Uint8Array): BinaryContainerInspection {
  const header = inspectRasterHeader(bytes)

  if (header.format === "jpeg") {
    const parsed = parseJpegContainer(bytes)
    let hasExif = false
    let hasXmp = false
    let hasIptc = false
    let hasComment = false
    let hasIccProfile = false
    let iccBytes = 0
    const segments: ContainerSegmentInfo[] = []

    for (const seg of parsed.segments) {
      if (seg.label === "SCAN" || seg.label === "EOI") continue
      if (seg.isExif) hasExif = true
      if (seg.isXmp) hasXmp = true
      if (seg.isIptc) hasIptc = true
      if (seg.isComment) hasComment = true
      if (seg.kind === "icc") {
        hasIccProfile = true
        iccBytes += seg.payload.byteLength
      }
      segments.push({
        id: seg.label,
        category: seg.kind,
        byteLength: seg.rawSegment.byteLength,
        detail:
          seg.isComment && seg.payload.byteLength > 0
            ? new TextDecoder("utf-8", { fatal: false })
                .decode(seg.payload.subarray(0, 80))
                .replace(/[\u0000-\u001f]+/g, " ")
                .trim()
            : undefined,
      })
    }

    return {
      format: "jpeg",
      width: parsed.width,
      height: parsed.height,
      animated: false,
      totalBytes: bytes.byteLength,
      segments,
      hasExif,
      hasXmp,
      hasIptc,
      hasComment,
      hasIccProfile,
      iccBytes,
      hasPhysicalInfo: false,
      pngTextEntries: [],
    }
  }

  if (header.format === "png") {
    const parsed = parsePngContainer(bytes)
    let hasExif = false
    let hasXmp = false
    let hasComment = false
    let hasIccProfile = false
    let iccBytes = 0
    let hasPhysicalInfo = false
    const pngTextEntries: PngTextEntry[] = []
    const segments: ContainerSegmentInfo[] = []

    for (const chunk of parsed.chunks) {
      if (chunk.type === "IEND") continue
      if (chunk.type === "eXIf") {
        hasExif = true
        segments.push({ id: "eXIf (EXIF)", category: "privacy", byteLength: chunk.rawChunk.byteLength })
      } else if (PNG_PRIVACY_TEXT_CHUNKS.has(chunk.type)) {
        const entry = decodePngTextPreview(chunk.type as "tEXt" | "zTXt" | "iTXt", chunk.data)
        pngTextEntries.push(entry)
        if (/xmp/i.test(entry.keyword)) hasXmp = true
        else hasComment = true
        segments.push({
          id: `${chunk.type} (${entry.keyword})`,
          category: "privacy",
          byteLength: chunk.rawChunk.byteLength,
          detail: entry.preview,
        })
      } else if (chunk.type === "tIME") {
        hasComment = true
        segments.push({ id: "tIME (Timestamp)", category: "privacy", byteLength: chunk.rawChunk.byteLength })
      } else if (chunk.type === "iCCP") {
        hasIccProfile = true
        iccBytes += chunk.data.byteLength
        segments.push({ id: "iCCP (ICC Profile)", category: "icc", byteLength: chunk.rawChunk.byteLength })
      } else if (chunk.type === "pHYs") {
        hasPhysicalInfo = true
        segments.push({ id: "pHYs (Physical DPI)", category: "physical", byteLength: chunk.rawChunk.byteLength })
      } else if (PNG_CRITICAL_AND_SAFE_CHUNKS.has(chunk.type)) {
        segments.push({
          id: chunk.type,
          category: chunk.type === "IHDR" ? "header" : "image",
          byteLength: chunk.rawChunk.byteLength,
        })
      } else {
        segments.push({ id: `${chunk.type} (Ancillary)`, category: "privacy", byteLength: chunk.rawChunk.byteLength })
      }
    }

    return {
      format: "png",
      width: parsed.width,
      height: parsed.height,
      animated: parsed.animated,
      totalBytes: bytes.byteLength,
      segments,
      hasExif,
      hasXmp,
      hasIptc: false,
      hasComment,
      hasIccProfile,
      iccBytes,
      hasPhysicalInfo,
      pngTextEntries,
    }
  }

  // WebP RIFF
  const parsed = parseWebpContainer(bytes)
  let hasExif = false
  let hasXmp = false
  let hasIccProfile = false
  let iccBytes = 0
  let webpExifPayload: Uint8Array<ArrayBuffer> | undefined
  let webpXmpXml: string | undefined
  const segments: ContainerSegmentInfo[] = []

  for (const chunk of parsed.chunks) {
    if (chunk.tag === "EXIF") {
      hasExif = true
      const raw = startsWithAscii(chunk.payload, EXIF_HEADER)
        ? chunk.payload.subarray(EXIF_HEADER.length)
        : chunk.payload
      webpExifPayload = new Uint8Array(raw)
      segments.push({ id: "EXIF", category: "privacy", byteLength: chunk.payload.byteLength + 8 })
    } else if (chunk.tag === "XMP ") {
      hasXmp = true
      webpXmpXml = new TextDecoder("utf-8", { fatal: false }).decode(chunk.payload)
      segments.push({ id: "XMP ", category: "privacy", byteLength: chunk.payload.byteLength + 8 })
    } else if (chunk.tag === "ICCP") {
      hasIccProfile = true
      iccBytes += chunk.payload.byteLength
      segments.push({ id: "ICCP (ICC Profile)", category: "icc", byteLength: chunk.payload.byteLength + 8 })
    } else if (chunk.tag === "VP8X") {
      segments.push({
        id: "VP8X",
        category: "header",
        byteLength: chunk.payload.byteLength + 8,
        detail: `flags=0x${chunk.payload[0].toString(16).padStart(2, "0")}`,
      })
    } else if (["VP8 ", "VP8L", "ALPH", "ANIM", "ANMF"].includes(chunk.tag)) {
      segments.push({ id: chunk.tag, category: "image", byteLength: chunk.payload.byteLength + 8 })
    } else {
      segments.push({ id: chunk.tag, category: "privacy", byteLength: chunk.payload.byteLength + 8 })
    }
  }

  return {
    format: "webp",
    width: parsed.width,
    height: parsed.height,
    animated: parsed.animated,
    totalBytes: bytes.byteLength,
    segments,
    hasExif,
    hasXmp,
    hasIptc: false,
    hasComment: false,
    hasIccProfile,
    iccBytes,
    hasPhysicalInfo: false,
    pngTextEntries: [],
    webpExifPayload,
    webpXmpXml,
  }
}

/**
 * Losslessly strip privacy metadata (EXIF / XMP / IPTC / COM / PNG tEXt/zTXt/iTXt/tIME)
 * without re-encoding or touching compressed image pixel streams.
 */
export function stripImageMetadataLossless(
  bytes: Uint8Array,
  inputOptions: Partial<LosslessStripOptions> = {},
): LosslessStripResult {
  const options: LosslessStripOptions = {
    ...DEFAULT_LOSSLESS_STRIP_OPTIONS,
    ...inputOptions,
  }
  const header = inspectRasterHeader(bytes)

  if (header.format === "jpeg") {
    const parsed = parseJpegContainer(bytes)
    const outParts: Uint8Array[] = [new Uint8Array([0xff, 0xd8])]
    const removedSegments: string[] = []
    const keptSegments: string[] = []
    let preservedIcc = false

    for (const seg of parsed.segments) {
      const strip =
        seg.kind === "privacy" || (seg.kind === "icc" && !options.preserveIccProfile)
      if (strip) {
        removedSegments.push(seg.label)
        continue
      }
      if (seg.kind === "icc") preservedIcc = true
      if (seg.label !== "SCAN" && seg.label !== "EOI") keptSegments.push(seg.label)
      outParts.push(seg.rawSegment)
    }

    const output = concatUint8Arrays(outParts)
    const reparsed = parseJpegContainer(output)
    const imageStreamIntact = bytesEqualChunks(parsed.imagePayloadChunks, reparsed.imagePayloadChunks)
    const imagePayloadBytes = parsed.imagePayloadChunks.reduce((sum, p) => sum + p.byteLength, 0)

    return {
      bytes: output,
      format: "jpeg",
      mime: MIME_BY_FORMAT.jpeg,
      originalBytes: bytes.byteLength,
      outputBytes: output.byteLength,
      bytesRemoved: bytes.byteLength - output.byteLength,
      removedSegments,
      keptSegments,
      preservedIcc,
      preservedPhysical: false,
      imagePayloadBytes,
      imageStreamIntact,
    }
  }

  if (header.format === "png") {
    const parsed = parsePngContainer(bytes)
    const outParts: Uint8Array[] = [new Uint8Array(PNG_SIGNATURE)]
    const removedSegments: string[] = []
    const keptSegments: string[] = []
    let preservedIcc = false
    let preservedPhysical = false

    for (const chunk of parsed.chunks) {
      let keep = PNG_CRITICAL_AND_SAFE_CHUNKS.has(chunk.type)
      if (chunk.type === "iCCP") {
        keep = options.preserveIccProfile
        if (keep) preservedIcc = true
      } else if (chunk.type === "pHYs") {
        keep = options.preservePhysicalResolution
        if (keep) preservedPhysical = true
      }

      if (!keep) {
        removedSegments.push(chunk.type)
        continue
      }
      if (chunk.type !== "IEND") keptSegments.push(chunk.type)
      outParts.push(chunk.rawChunk)
    }

    const output = concatUint8Arrays(outParts)
    const reparsed = parsePngContainer(output)
    const imageStreamIntact = bytesEqualChunks(parsed.idatChunks, reparsed.idatChunks)
    const imagePayloadBytes = parsed.idatChunks.reduce((sum, p) => sum + p.byteLength, 0)

    return {
      bytes: output,
      format: "png",
      mime: MIME_BY_FORMAT.png,
      originalBytes: bytes.byteLength,
      outputBytes: output.byteLength,
      bytesRemoved: bytes.byteLength - output.byteLength,
      removedSegments,
      keptSegments,
      preservedIcc,
      preservedPhysical,
      imagePayloadBytes,
      imageStreamIntact,
    }
  }

  // WebP RIFF (RFC 9649 §2.5 canonical chunk order: VP8X -> ICCP -> ANIM -> ALPH -> VP8/VP8L/ANMF)
  const parsed = parseWebpContainer(bytes)
  const iccpChunks: Uint8Array[] = []
  const animHeaderChunks: Uint8Array[] = []
  const alphChunks: Uint8Array[] = []
  const frameOrBitstreamChunks: Uint8Array[] = []
  const removedSegments: string[] = []
  const keptChunkTags: string[] = []
  let vp8xPayload: Uint8Array | null = null
  let preservedIcc = false
  let hasAlphaChunk = false
  let hasAnimChunk = false

  for (const chunk of parsed.chunks) {
    if (chunk.tag === "VP8X") {
      if (chunk.payload.byteLength < 10) {
        throw new ImageWatermarkError("corruptImage", "Invalid WebP VP8X chunk")
      }
      vp8xPayload = new Uint8Array(chunk.payload)
      continue
    }
    if (chunk.tag === "EXIF" || chunk.tag === "XMP ") {
      removedSegments.push(chunk.tag.trim())
      continue
    }
    if (chunk.tag === "ICCP") {
      if (!options.preserveIccProfile) {
        removedSegments.push("ICCP")
        continue
      }
      preservedIcc = true
      iccpChunks.push(buildWebpChunkBytes(chunk.tag, chunk.payload))
      continue
    }
    if (chunk.tag === "ALPH") {
      hasAlphaChunk = true
      alphChunks.push(buildWebpChunkBytes(chunk.tag, chunk.payload))
      continue
    }
    if (chunk.tag === "ANIM") {
      hasAnimChunk = true
      animHeaderChunks.push(buildWebpChunkBytes(chunk.tag, chunk.payload))
      continue
    }
    if (chunk.tag === "ANMF") {
      hasAnimChunk = true
      frameOrBitstreamChunks.push(buildWebpChunkBytes(chunk.tag, chunk.payload))
      continue
    }
    if (chunk.tag === "VP8 " || chunk.tag === "VP8L") {
      frameOrBitstreamChunks.push(buildWebpChunkBytes(chunk.tag, chunk.payload))
      continue
    }
    removedSegments.push(chunk.tag.trim())
  }

  const outChunks: Uint8Array[] = []
  if (vp8xPayload) {
    // VP8X byte 0 flags: 0x02=ANIM, 0x04=XMP, 0x08=EXIF, 0x10=ALPH, 0x20=ICCP
    let flags = vp8xPayload[0]
    flags &= ~(0x04 | 0x08) // Always strip XMP & EXIF flags
    if (!preservedIcc) flags &= ~0x20
    if (hasAlphaChunk) flags |= 0x10
    if (hasAnimChunk) flags |= 0x02
    vp8xPayload[0] = flags
    keptChunkTags.push("VP8X")
    outChunks.push(buildWebpChunkBytes("VP8X", vp8xPayload))
  }
  if (iccpChunks.length > 0) {
    for (const c of iccpChunks) outChunks.push(c)
    keptChunkTags.push("ICCP")
  }
  for (const c of animHeaderChunks) {
    outChunks.push(c)
    keptChunkTags.push("ANIM")
  }
  for (const c of alphChunks) {
    outChunks.push(c)
    keptChunkTags.push("ALPH")
  }
  for (const c of frameOrBitstreamChunks) {
    outChunks.push(c)
    keptChunkTags.push(asciiSlice(c, 0, 4).trim())
  }
  const keptSegments = keptChunkTags

  const riffHeader = new Uint8Array(12)
  riffHeader.set([0x52, 0x49, 0x46, 0x46], 0) // RIFF
  riffHeader.set([0x57, 0x45, 0x42, 0x50], 8) // WEBP
  let bodyLen = 4
  for (const part of outChunks) bodyLen += part.byteLength
  writeUint32LE(riffHeader, 4, bodyLen)

  const output = concatUint8Arrays([riffHeader, ...outChunks])
  const reparsed = parseWebpContainer(output)
  const imageStreamIntact = bytesEqualChunks(parsed.imageChunks, reparsed.imageChunks)
  const imagePayloadBytes = parsed.imageChunks.reduce((sum, p) => sum + p.byteLength, 0)

  return {
    bytes: output,
    format: "webp",
    mime: MIME_BY_FORMAT.webp,
    originalBytes: bytes.byteLength,
    outputBytes: output.byteLength,
    bytesRemoved: bytes.byteLength - output.byteLength,
    removedSegments,
    keptSegments,
    preservedIcc,
    preservedPhysical: false,
    imagePayloadBytes,
    imageStreamIntact,
  }
}

export function extractXmpSummaryTags(xml: string): Record<string, string> {
  const tags: Record<string, string> = {}
  const rules: ReadonlyArray<{
    label: string
    element: RegExp
    attribute?: RegExp
  }> = [
    {
      label: "Make",
      element: /<(?:tiff|exif):Make[^>]*>([^<]+)</i,
      attribute: /\b(?:tiff|exif):Make\s*=\s*(?:"([^"]+)"|'([^']+)')/i,
    },
    {
      label: "Model",
      element: /<(?:tiff|exif):Model[^>]*>([^<]+)</i,
      attribute: /\b(?:tiff|exif):Model\s*=\s*(?:"([^"]+)"|'([^']+)')/i,
    },
    {
      label: "LensModel",
      element: /<(?:aux|exifEX|exif):Lens(?:Model)?[^>]*>([^<]+)</i,
      attribute: /\b(?:aux|exifEX|exif):Lens(?:Model)?\s*=\s*(?:"([^"]+)"|'([^']+)')/i,
    },
    {
      label: "Software",
      element: /<(?:tiff|xmp):Software[^>]*>([^<]+)</i,
      attribute: /\b(?:tiff|xmp):Software\s*=\s*(?:"([^"]+)"|'([^']+)')/i,
    },
    {
      label: "CreatorTool",
      element: /<xmp:CreatorTool[^>]*>([^<]+)</i,
      attribute: /\bxmp:CreatorTool\s*=\s*(?:"([^"]+)"|'([^']+)')/i,
    },
    {
      label: "DateTimeOriginal",
      element: /<exif:DateTimeOriginal[^>]*>([^<]+)</i,
      attribute: /\bexif:DateTimeOriginal\s*=\s*(?:"([^"]+)"|'([^']+)')/i,
    },
    {
      label: "CreateDate",
      element: /<xmp:CreateDate[^>]*>([^<]+)</i,
      attribute: /\bxmp:CreateDate\s*=\s*(?:"([^"]+)"|'([^']+)')/i,
    },
    {
      label: "ModifyDate",
      element: /<xmp:ModifyDate[^>]*>([^<]+)</i,
      attribute: /\bxmp:ModifyDate\s*=\s*(?:"([^"]+)"|'([^']+)')/i,
    },
    {
      label: "Creator",
      element: /<dc:creator[^>]*>(?:[\s\S]*?<rdf:li[^>]*>([^<]+)<|([^<]+)<)/i,
      attribute: /\bdc:creator\s*=\s*(?:"([^"]+)"|'([^']+)')/i,
    },
    {
      label: "Rights",
      element: /<dc:rights[^>]*>(?:[\s\S]*?<rdf:li[^>]*>([^<]+)<|([^<]+)<)/i,
      attribute: /\bdc:rights\s*=\s*(?:"([^"]+)"|'([^']+)')/i,
    },
    {
      label: "GPSLatitude",
      element: /<exif:GPSLatitude[^>]*>([^<]+)</i,
      attribute: /\bexif:GPSLatitude\s*=\s*(?:"([^"]+)"|'([^']+)')/i,
    },
    {
      label: "GPSLongitude",
      element: /<exif:GPSLongitude[^>]*>([^<]+)</i,
      attribute: /\bexif:GPSLongitude\s*=\s*(?:"([^"]+)"|'([^']+)')/i,
    },
  ]

  for (const rule of rules) {
    const elemMatch = rule.element.exec(xml)
    const elemVal = (elemMatch?.[1] ?? elemMatch?.[2] ?? "").trim()
    if (elemVal) {
      tags[rule.label] = elemVal
      continue
    }
    if (rule.attribute) {
      const attrMatch = rule.attribute.exec(xml)
      const attrVal = (attrMatch?.[1] ?? attrMatch?.[2] ?? "").trim()
      if (attrVal) tags[rule.label] = attrVal
    }
  }
  return tags
}

function classifyExifKey(key: string): SensitiveFieldEntry["category"] {
  const bare = key.replace(/^(?:XMP:|PNG\s+[^:]+:)/i, "")
  if (/^(Make|Model|LensMake|LensModel|SerialNumber|BodySerialNumber|LensSerialNumber|FNumber|ExposureTime|ISO|FocalLength)$/i.test(bare)) {
    return "camera"
  }
  if (/^(latitude|longitude|GPS)/i.test(bare)) {
    return "location"
  }
  if (/Date|Time|Offset/i.test(bare)) {
    return "datetime"
  }
  if (/^(Software|Artist|Copyright|Creator|CreatorTool|HostComputer|ImageDescription|UserComment|Rights)$/i.test(bare)) {
    return "software"
  }
  return "other"
}

function formatExifFieldValue(key: string, value: unknown): string {
  if (value instanceof Date) return value.toISOString()
  if (key === "latitude" || key === "longitude") {
    return typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(6)}°` : String(value)
  }
  if (Array.isArray(value)) return value.join(", ")
  if (value instanceof Uint8Array) return `[${value.byteLength} bytes]`
  if (typeof value === "object" && value !== null) return JSON.stringify(value)
  return String(value)
}

export function extractSensitiveSummary(
  exifrData: Record<string, unknown> | undefined | null,
  container: BinaryContainerInspection,
): SensitiveMetadataAudit {
  const fields: SensitiveFieldEntry[] = []
  const seen = new Set<string>()
  let latitude: number | undefined
  let longitude: number | undefined

  const pushField = (key: string, value: unknown) => {
    if (value === undefined || value === null || value === "") return
    if (seen.has(key)) return
    // Exclude non-privacy structural IHDR tags and parser diagnostic arrays
    if (
      ["ImageWidth", "ImageHeight", "BitDepth", "ColorType", "Compression", "Filter", "Interlace", "errors"].includes(
        key,
      )
    ) {
      return
    }
    seen.add(key)
    const formatted = formatExifFieldValue(key, value).slice(0, 160)
    if (!formatted) return
    fields.push({
      key,
      category: classifyExifKey(key),
      value: formatted,
      sensitive: true,
    })
  }

  if (exifrData && typeof exifrData === "object") {
    if (typeof exifrData.latitude === "number" && Number.isFinite(exifrData.latitude)) {
      latitude = exifrData.latitude
    }
    if (typeof exifrData.longitude === "number" && Number.isFinite(exifrData.longitude)) {
      longitude = exifrData.longitude
    }
    for (const [key, val] of Object.entries(exifrData)) {
      pushField(key, val)
    }
  }

  for (const textEntry of container.pngTextEntries) {
    pushField(`PNG ${textEntry.chunk}:${textEntry.keyword}`, textEntry.preview || textEntry.keyword)
  }

  if (container.webpXmpXml) {
    for (const [k, v] of Object.entries(extractXmpSummaryTags(container.webpXmpXml))) {
      pushField(`XMP:${k}`, v)
    }
  }

  const hasPrivacySegment =
    container.hasExif ||
    container.hasXmp ||
    container.hasIptc ||
    container.hasComment ||
    container.pngTextEntries.length > 0

  return {
    fields,
    privacyFieldCount: fields.length,
    hasGps:
      (latitude !== undefined && longitude !== undefined) ||
      fields.some((f) => f.category === "location"),
    latitude,
    longitude,
    hasPrivacyMetadata: fields.length > 0 || hasPrivacySegment,
    hasIccProfile: container.hasIccProfile,
    iccBytes: container.iccBytes,
  }
}

// ============================================================================
// Sample Binary Metadata Builder (for Built-in EXIF/GPS/XMP/ICC Demo JPEG)
// ============================================================================

function buildMinimalSampleIccProfile(): Uint8Array {
  // 132-byte minimal ICC v2 header + 1 tag count (0) enough for ICC_PROFILE detection
  const icc = new Uint8Array(132)
  writeUint32BE(icc, 0, 132)
  icc.set([0x6c, 0x63, 0x6d, 0x73], 4) // 'lcms'
  writeUint32BE(icc, 8, 0x02100000) // v2.1.0
  icc.set([0x6d, 0x6e, 0x74, 0x72], 12) // 'mntr'
  icc.set([0x52, 0x47, 0x42, 0x20], 16) // 'RGB '
  icc.set([0x58, 0x59, 0x5a, 0x20], 20) // 'XYZ '
  icc.set([0x61, 0x63, 0x73, 0x70], 36) // 'acsp' signature
  return icc
}

function encodeExifAscii(text: string): Uint8Array {
  const raw = new TextEncoder().encode(text)
  const out = new Uint8Array(raw.length + 1)
  out.set(raw, 0)
  out[raw.length] = 0
  return out
}

function encodeExifRationals(pairs: readonly [number, number][]): Uint8Array {
  const out = new Uint8Array(pairs.length * 8)
  for (let i = 0; i < pairs.length; i++) {
    writeUint32LE(out, i * 8, pairs[i][0])
    writeUint32LE(out, i * 8 + 4, pairs[i][1])
  }
  return out
}

interface TiffTagInput {
  tag: number
  type: 2 | 3 | 4 | 5
  count: number
  bytes?: Uint8Array
  inlineValue?: number
}

function buildExifApp1Segment(): Uint8Array {
  // Build standard little-endian TIFF structure with IFD0 + ExifIFD + GPSIFD
  const makeBytes = encodeExifAscii("DemoCam")
  const modelBytes = encodeExifAscii("Studio Pro X1")
  const softBytes = encodeExifAscii("Demo Camera App 4.2")
  const artistBytes = encodeExifAscii("Sample User")
  const dateBytes = encodeExifAscii("2026:11:14 10:30:00")
  const lensBytes = encodeExifAscii("24mm f/1.8")
  const latRef = encodeExifAscii("N")
  const lonRef = encodeExifAscii("E")
  // 39°54'15.12" N = 39.9042° ; 116°24'26.64" E = 116.4074°
  const latVals = encodeExifRationals([
    [39, 1],
    [54, 1],
    [1512, 100],
  ])
  const lonVals = encodeExifRationals([
    [116, 1],
    [24, 1],
    [2664, 100],
  ])

  const ifd0Tags: TiffTagInput[] = [
    { tag: 0x010f, type: 2, count: makeBytes.length, bytes: makeBytes }, // Make
    { tag: 0x0110, type: 2, count: modelBytes.length, bytes: modelBytes }, // Model
    { tag: 0x0112, type: 3, count: 1, inlineValue: 1 }, // Orientation = 1
    { tag: 0x0131, type: 2, count: softBytes.length, bytes: softBytes }, // Software
    { tag: 0x0132, type: 2, count: dateBytes.length, bytes: dateBytes }, // DateTime
    { tag: 0x013b, type: 2, count: artistBytes.length, bytes: artistBytes }, // Artist
    { tag: 0x8769, type: 4, count: 1, inlineValue: 0 }, // ExifIFD pointer (patched)
    { tag: 0x8825, type: 4, count: 1, inlineValue: 0 }, // GPSIFD pointer (patched)
  ]
  const exifTags: TiffTagInput[] = [
    { tag: 0x9003, type: 2, count: dateBytes.length, bytes: dateBytes }, // DateTimeOriginal
    { tag: 0xa434, type: 2, count: lensBytes.length, bytes: lensBytes }, // LensModel
  ]
  const gpsTags: TiffTagInput[] = [
    { tag: 0x0001, type: 2, count: latRef.length, bytes: latRef }, // GPSLatitudeRef
    { tag: 0x0002, type: 5, count: 3, bytes: latVals }, // GPSLatitude
    { tag: 0x0003, type: 2, count: lonRef.length, bytes: lonRef }, // GPSLongitudeRef
    { tag: 0x0004, type: 5, count: 3, bytes: lonVals }, // GPSLongitude
  ]

  const ifdSize = (count: number) => 2 + count * 12 + 4
  const ifd0Offset = 8
  const exifOffset = ifd0Offset + ifdSize(ifd0Tags.length)
  const gpsOffset = exifOffset + ifdSize(exifTags.length)
  let dataCursor = gpsOffset + ifdSize(gpsTags.length)

  ifd0Tags[6].inlineValue = exifOffset
  ifd0Tags[7].inlineValue = gpsOffset

  const extraBlobs: { offset: number; bytes: Uint8Array }[] = []
  const resolveValue = (entry: TiffTagInput): number => {
    if (!entry.bytes) return entry.inlineValue ?? 0
    if (entry.bytes.length <= 4) {
      let packed = 0
      for (let i = 0; i < entry.bytes.length; i++) packed |= entry.bytes[i] << (i * 8)
      return packed >>> 0
    }
    const off = dataCursor
    extraBlobs.push({ offset: off, bytes: entry.bytes })
    dataCursor += entry.bytes.length + (entry.bytes.length % 2)
    return off
  }

  const resolvedIfd0 = ifd0Tags.map((e) => ({ ...e, resolved: resolveValue(e) }))
  const resolvedExif = exifTags.map((e) => ({ ...e, resolved: resolveValue(e) }))
  const resolvedGps = gpsTags.map((e) => ({ ...e, resolved: resolveValue(e) }))

  const tiff = new Uint8Array(dataCursor)
  tiff[0] = 0x49 // 'I'
  tiff[1] = 0x49 // 'I'
  writeUint16LE(tiff, 2, 42)
  writeUint32LE(tiff, 4, ifd0Offset)

  const writeIfd = (base: number, entries: typeof resolvedIfd0) => {
    writeUint16LE(tiff, base, entries.length)
    let p = base + 2
    for (const entry of entries) {
      writeUint16LE(tiff, p, entry.tag)
      writeUint16LE(tiff, p + 2, entry.type)
      writeUint32LE(tiff, p + 4, entry.count)
      writeUint32LE(tiff, p + 8, entry.resolved)
      p += 12
    }
    writeUint32LE(tiff, p, 0) // next IFD = 0
  }

  writeIfd(ifd0Offset, resolvedIfd0)
  writeIfd(exifOffset, resolvedExif)
  writeIfd(gpsOffset, resolvedGps)
  for (const blob of extraBlobs) {
    tiff.set(blob.bytes, blob.offset)
  }

  const payloadLen = 2 + EXIF_HEADER.length + tiff.length
  const seg = new Uint8Array(2 + payloadLen)
  seg[0] = 0xff
  seg[1] = 0xe1
  seg[2] = (payloadLen >>> 8) & 0xff
  seg[3] = payloadLen & 0xff
  for (let i = 0; i < EXIF_HEADER.length; i++) seg[4 + i] = EXIF_HEADER.charCodeAt(i)
  seg.set(tiff, 4 + EXIF_HEADER.length)
  return seg
}

function buildXmpApp1Segment(): Uint8Array {
  const xml =
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">' +
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    '<rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
    "<xmp:CreatorTool>Sample Photo Studio</xmp:CreatorTool>" +
    "<dc:creator><rdf:Seq><rdf:li>Sample User</rdf:li></rdf:Seq></dc:creator>" +
    "</rdf:Description></rdf:RDF></x:xmpmeta>"
  const headerBytes = new TextEncoder().encode(XMP_APP1_HEADER)
  const xmlBytes = new TextEncoder().encode(xml)
  const payloadLen = 2 + headerBytes.length + xmlBytes.length
  const seg = new Uint8Array(2 + payloadLen)
  seg[0] = 0xff
  seg[1] = 0xe1
  seg[2] = (payloadLen >>> 8) & 0xff
  seg[3] = payloadLen & 0xff
  seg.set(headerBytes, 4)
  seg.set(xmlBytes, 4 + headerBytes.length)
  return seg
}

function buildIccApp2Segment(): Uint8Array {
  const icc = buildMinimalSampleIccProfile()
  const headerBytes = new TextEncoder().encode(ICC_APP2_HEADER)
  const payloadLen = 2 + headerBytes.length + 2 + icc.length
  const seg = new Uint8Array(2 + payloadLen)
  seg[0] = 0xff
  seg[1] = 0xe2
  seg[2] = (payloadLen >>> 8) & 0xff
  seg[3] = payloadLen & 0xff
  seg.set(headerBytes, 4)
  seg[4 + headerBytes.length] = 1
  seg[5 + headerBytes.length] = 1
  seg.set(icc, 6 + headerBytes.length)
  return seg
}

function buildCommentSegment(comment: string): Uint8Array {
  const commentBytes = new TextEncoder().encode(comment)
  const payloadLen = 2 + commentBytes.length
  const seg = new Uint8Array(2 + payloadLen)
  seg[0] = 0xff
  seg[1] = 0xfe
  seg[2] = (payloadLen >>> 8) & 0xff
  seg[3] = payloadLen & 0xff
  seg.set(commentBytes, 4)
  return seg
}

/** Inject synthetic EXIF (Camera+GPS+Time+Software), XMP, ICC Profile, and COM into a clean JPEG */
export function injectSampleMetadataIntoJpeg(jpegBytes: Uint8Array): Uint8Array<ArrayBuffer> {
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    throw new ImageWatermarkError("corruptImage", "Expected JPEG for metadata injection")
  }
  const app1Exif = buildExifApp1Segment()
  const app1Xmp = buildXmpApp1Segment()
  const app2Icc = buildIccApp2Segment()
  const comSeg = buildCommentSegment("Captured in Demo Studio · GPS Embedded")
  return concatUint8Arrays([
    jpegBytes.subarray(0, 2),
    app1Exif,
    app1Xmp,
    app2Icc,
    comSeg,
    jpegBytes.subarray(2),
  ])
}

// ============================================================================
// Pure TS PNG Encoder (for fallback demo seal / test fixtures)
// ============================================================================

function makePngChunk(typeAscii: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length)
  writeUint32BE(chunk, 0, data.length)
  for (let i = 0; i < 4; i++) chunk[4 + i] = typeAscii.charCodeAt(i)
  chunk.set(data, 8)
  const crc = crc32(chunk.subarray(4, 8 + data.length))
  writeUint32BE(chunk, 8 + data.length, crc)
  return chunk
}

export function encodeRgbaToPng(
  pixels: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  channels: 1 | 2 | 3 | 4 = 4,
): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new ImageWatermarkError("invalidOptions", `${width}x${height}`)
  }
  const rowBytes = width * channels
  if (pixels.length < rowBytes * height) {
    throw new ImageWatermarkError("corruptImage", "Truncated RGBA buffer")
  }
  const colorTypeMap: Record<1 | 2 | 3 | 4, number> = { 1: 0, 2: 4, 3: 2, 4: 6 }
  const rawScanlines = new Uint8Array((1 + rowBytes) * height)
  for (let y = 0; y < height; y++) {
    const srcRow = y * rowBytes
    const dstRow = y * (1 + rowBytes)
    rawScanlines[dstRow] = 1 // Sub filter
    for (let i = 0; i < rowBytes; i++) {
      const left = i >= channels ? pixels[srcRow + i - channels] : 0
      rawScanlines[dstRow + 1 + i] = (pixels[srcRow + i] - left) & 0xff
    }
  }
  const compressed = zlibSync(rawScanlines, { level: 6 })
  const ihdr = new Uint8Array(13)
  writeUint32BE(ihdr, 0, width)
  writeUint32BE(ihdr, 4, height)
  ihdr[8] = 8
  ihdr[9] = colorTypeMap[channels]
  return concatUint8Arrays([
    new Uint8Array(PNG_SIGNATURE),
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", compressed),
    makePngChunk("IEND", new Uint8Array(0)),
  ])
}

// ============================================================================
// Validation & Watermark Coordinate / Drawing Engine
// ============================================================================

export function validateIdWatermarkOptions(
  input: Partial<IdWatermarkOptions> = {},
): IdWatermarkOptions {
  const opts: IdWatermarkOptions = { ...DEFAULT_ID_WATERMARK_OPTIONS, ...input }
  const trimmed = opts.text.trim()
  if (!trimmed) throw new ImageWatermarkError("emptyWatermarkText")
  if (opts.text.length > IMAGE_WATERMARK_LIMITS.maxTextLength) {
    throw new ImageWatermarkError("watermarkTextTooLong")
  }
  if (
    !Number.isFinite(opts.fontSize) ||
    opts.fontSize < 10 ||
    opts.fontSize > 160 ||
    !Number.isFinite(opts.opacityPct) ||
    opts.opacityPct < 5 ||
    opts.opacityPct > 100 ||
    !Number.isFinite(opts.angleDeg) ||
    opts.angleDeg < -90 ||
    opts.angleDeg > 90 ||
    !Number.isFinite(opts.gapX) ||
    opts.gapX < 16 ||
    opts.gapX > 600 ||
    !Number.isFinite(opts.gapY) ||
    opts.gapY < 16 ||
    opts.gapY > 600 ||
    !Number.isFinite(opts.qualityPct) ||
    opts.qualityPct < 10 ||
    opts.qualityPct > 100 ||
    !["png", "jpeg", "webp"].includes(opts.outputFormat)
  ) {
    throw new ImageWatermarkError("invalidOptions")
  }
  return opts
}

export function validateBatchLogoOptions(
  input: Partial<BatchLogoOptions> = {},
  hasLogo = true,
): BatchLogoOptions {
  const opts: BatchLogoOptions = { ...DEFAULT_BATCH_LOGO_OPTIONS, ...input }
  if (!opts.logoEnabled && !opts.textEnabled) {
    throw new ImageWatermarkError("invalidOptions", "Enable at least logo or text")
  }
  if (opts.logoEnabled && !hasLogo) {
    throw new ImageWatermarkError("missingLogo")
  }
  if (opts.textEnabled) {
    if (!opts.text.trim()) throw new ImageWatermarkError("emptyWatermarkText")
    if (opts.text.length > IMAGE_WATERMARK_LIMITS.maxTextLength) {
      throw new ImageWatermarkError("watermarkTextTooLong")
    }
  }
  if (
    !["tiled", "anchor"].includes(opts.layout) ||
    !WATERMARK_ANCHOR_POSITIONS.includes(opts.anchor) ||
    !Number.isFinite(opts.marginPct) ||
    opts.marginPct < 0 ||
    opts.marginPct > 25 ||
    !Number.isFinite(opts.logoScalePct) ||
    opts.logoScalePct < 3 ||
    opts.logoScalePct > 80 ||
    !Number.isFinite(opts.fontSizePct) ||
    opts.fontSizePct < 1 ||
    opts.fontSizePct > 15 ||
    !Number.isFinite(opts.opacityPct) ||
    opts.opacityPct < 5 ||
    opts.opacityPct > 100 ||
    !Number.isFinite(opts.rotationDeg) ||
    opts.rotationDeg < -90 ||
    opts.rotationDeg > 90 ||
    !Number.isFinite(opts.gapXPct) ||
    opts.gapXPct < 4 ||
    opts.gapXPct > 80 ||
    !Number.isFinite(opts.gapYPct) ||
    opts.gapYPct < 4 ||
    opts.gapYPct > 80 ||
    !Number.isFinite(opts.qualityPct) ||
    opts.qualityPct < 10 ||
    opts.qualityPct > 100 ||
    !["match", "png", "jpeg", "webp"].includes(opts.outputFormat)
  ) {
    throw new ImageWatermarkError("invalidOptions")
  }
  return opts
}

export function computeTiledWatermarkPlacements(params: {
  canvasWidth: number
  canvasHeight: number
  itemWidth: number
  itemHeight: number
  gapX: number
  gapY: number
  angleDeg: number
  stagger: boolean
  antiAiNoise: boolean
  seed?: number
}): TilePlacement[] {
  const {
    canvasWidth,
    canvasHeight,
    itemWidth,
    itemHeight,
    gapX,
    gapY,
    angleDeg,
    stagger,
    antiAiNoise,
    seed = 0x517cc1b7,
  } = params
  if (canvasWidth < 1 || canvasHeight < 1 || itemWidth < 1 || itemHeight < 1) {
    throw new ImageWatermarkError("invalidOptions")
  }
  const stepX = Math.max(24, itemWidth + Math.max(16, gapX))
  const stepY = Math.max(20, itemHeight + Math.max(16, gapY))
  const diag = Math.hypot(canvasWidth, canvasHeight)
  const startX = canvasWidth / 2 - diag / 2 - stepX
  const endX = canvasWidth / 2 + diag / 2 + stepX
  const startY = canvasHeight / 2 - diag / 2 - stepY
  const endY = canvasHeight / 2 + diag / 2 + stepY

  const rand = createSeededPrng(seed)
  const placements: TilePlacement[] = []
  let row = 0
  for (let y = startY; y <= endY; y += stepY) {
    const rowShift = stagger && row % 2 === 1 ? stepX * 0.5 : 0
    let col = 0
    for (let x = startX + rowShift; x <= endX; x += stepX) {
      if (placements.length >= IMAGE_WATERMARK_LIMITS.maxTileDraws) {
        return placements
      }
      const jitterX = antiAiNoise ? (rand() - 0.5) * Math.min(18, stepX * 0.08) : 0
      const jitterY = antiAiNoise ? (rand() - 0.5) * Math.min(18, stepY * 0.08) : 0
      const jitterAngle = antiAiNoise ? (rand() - 0.5) * 4.4 : 0
      const jitterScale = antiAiNoise ? 0.96 + rand() * 0.08 : 1
      const jitterOpacity = antiAiNoise ? 0.86 + rand() * 0.24 : 1

      placements.push({
        row,
        col,
        x: x + jitterX,
        y: y + jitterY,
        angleDeg: angleDeg + jitterAngle,
        scale: jitterScale,
        opacityMultiplier: jitterOpacity,
        colorIndex: ((row + col) % 2) as 0 | 1,
      })
      col++
    }
    row++
  }
  return placements
}

export function computeAnchorWatermarkPlacement(params: {
  canvasWidth: number
  canvasHeight: number
  itemWidth: number
  itemHeight: number
  anchor: WatermarkAnchorPosition
  marginX: number
  marginY: number
}): AnchorPlacement {
  const { canvasWidth, canvasHeight, itemWidth, itemHeight, anchor, marginX, marginY } = params
  const clampedW = Math.min(itemWidth, canvasWidth)
  const clampedH = Math.min(itemHeight, canvasHeight)
  const safeMarginX = Math.max(0, Math.min(marginX, canvasWidth * 0.45))
  const safeMarginY = Math.max(0, Math.min(marginY, canvasHeight * 0.45))

  let x = 0
  if (anchor.endsWith("left")) {
    x = safeMarginX
  } else if (anchor.endsWith("right")) {
    x = canvasWidth - safeMarginX - clampedW
  } else {
    x = (canvasWidth - clampedW) / 2
  }

  let y = 0
  if (anchor.startsWith("top-")) {
    y = safeMarginY
  } else if (anchor.startsWith("bottom-")) {
    y = canvasHeight - safeMarginY - clampedH
  } else {
    y = (canvasHeight - clampedH) / 2
  }

  return {
    x,
    y,
    width: clampedW,
    height: clampedH,
    centerX: x + clampedW / 2,
    centerY: y + clampedH / 2,
  }
}

export type Canvas2DContextLike = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

const WATERMARK_FONT_STACK =
  '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, -apple-system, sans-serif'

export function drawIdWatermarkOnContext(
  ctx: Canvas2DContextLike,
  canvasWidth: number,
  canvasHeight: number,
  optionsInput: IdWatermarkOptions,
): { tileCount: number } {
  const options = validateIdWatermarkOptions(optionsInput)
  const scaleFactor = options.scaleWithImage
    ? Math.max(0.35, Math.max(canvasWidth, canvasHeight) / 1200)
    : 1
  const fontSize = Math.max(10, Math.round(options.fontSize * scaleFactor))
  const gapX = Math.max(16, Math.round(options.gapX * scaleFactor))
  const gapY = Math.max(16, Math.round(options.gapY * scaleFactor))
  const lines = options.text.replace(/\r\n/g, "\n").split("\n")
  const lineHeight = fontSize * 1.28

  ctx.save()
  ctx.font = `600 ${fontSize}px ${WATERMARK_FONT_STACK}`
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"

  let maxLineWidth = fontSize * 2
  for (const line of lines) {
    const measured = ctx.measureText(line || " ").width
    if (measured > maxLineWidth) maxLineWidth = measured
  }
  const blockHeight = Math.max(lineHeight, lines.length * lineHeight)

  const seed = hashStringSeed(`${options.text}|${canvasWidth}x${canvasHeight}`)
  const placements = computeTiledWatermarkPlacements({
    canvasWidth,
    canvasHeight,
    itemWidth: maxLineWidth,
    itemHeight: blockHeight,
    gapX,
    gapY,
    angleDeg: options.angleDeg,
    stagger: options.stagger,
    antiAiNoise: options.antiAiNoise,
    seed,
  })

  const baseAlpha = options.opacityPct / 100
  const strokeWidth = Math.max(1, Math.round(fontSize * 0.08))

  for (const tile of placements) {
    const activeColor =
      options.dualColorEnabled && tile.colorIndex === 1 ? options.secondaryColor : options.color
    ctx.save()
    ctx.translate(tile.x, tile.y)
    ctx.rotate((tile.angleDeg * Math.PI) / 180)
    ctx.scale(tile.scale, tile.scale)
    ctx.globalAlpha = Math.max(0.03, Math.min(1, baseAlpha * tile.opacityMultiplier))
    ctx.font = `600 ${fontSize}px ${WATERMARK_FONT_STACK}`
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"

    const startY = -((lines.length - 1) * lineHeight) / 2
    for (let i = 0; i < lines.length; i++) {
      const ly = startY + i * lineHeight
      if (options.strokeEnabled) {
        ctx.lineJoin = "round"
        ctx.lineWidth = strokeWidth
        ctx.strokeStyle = options.strokeColor
        ctx.strokeText(lines[i], 0, ly)
      }
      ctx.fillStyle = activeColor
      ctx.fillText(lines[i], 0, ly)
    }
    ctx.restore()
  }

  // Subtle deterministic anti-AI micro-speckles and crosshatch threads to resist neural inpainting
  if (options.antiAiNoise) {
    const noiseRand = createSeededPrng(seed ^ 0xa5a5a5a5)
    const dotCount = Math.min(900, Math.max(140, Math.round((canvasWidth * canvasHeight) / 3500)))
    ctx.save()
    for (let i = 0; i < dotCount; i++) {
      const nx = noiseRand() * canvasWidth
      const ny = noiseRand() * canvasHeight
      const radius = Math.max(0.8, scaleFactor * (0.6 + noiseRand() * 1.1))
      ctx.globalAlpha = Math.max(0.02, Math.min(0.14, baseAlpha * (0.14 + noiseRand() * 0.14)))
      ctx.fillStyle = i % 2 === 0 ? options.color : options.strokeColor
      ctx.fillRect(nx, ny, radius, radius)
    }
    const hairCount = Math.min(80, Math.max(16, Math.round(placements.length * 0.45)))
    ctx.lineWidth = Math.max(0.75, scaleFactor * 0.7)
    for (let i = 0; i < hairCount; i++) {
      const hx = noiseRand() * canvasWidth
      const hy = noiseRand() * canvasHeight
      const len = (14 + noiseRand() * 24) * scaleFactor
      const ang = (options.angleDeg + (noiseRand() - 0.5) * 35) * (Math.PI / 180)
      ctx.globalAlpha = Math.max(0.02, Math.min(0.12, baseAlpha * 0.16))
      ctx.strokeStyle =
        options.dualColorEnabled && i % 2 === 1 ? options.secondaryColor : options.color
      ctx.beginPath()
      ctx.moveTo(hx - Math.cos(ang) * len * 0.5, hy - Math.sin(ang) * len * 0.5)
      ctx.lineTo(hx + Math.cos(ang) * len * 0.5, hy + Math.sin(ang) * len * 0.5)
      ctx.stroke()
    }
    ctx.restore()
  }

  ctx.restore()
  return { tileCount: placements.length }
}

export function drawBatchWatermarkOnContext(
  ctx: Canvas2DContextLike,
  canvasWidth: number,
  canvasHeight: number,
  optionsInput: BatchLogoOptions,
  logoSource?: { image: CanvasImageSource; width: number; height: number } | null,
): { drawnCount: number } {
  const options = validateBatchLogoOptions(optionsInput, Boolean(logoSource))
  const shortSide = Math.min(canvasWidth, canvasHeight)
  const marginX = (shortSide * options.marginPct) / 100
  const marginY = (shortSide * options.marginPct) / 100

  let logoTargetW = 0
  let logoTargetH = 0
  if (options.logoEnabled && logoSource && logoSource.width > 0 && logoSource.height > 0) {
    logoTargetW = Math.max(12, Math.round((shortSide * options.logoScalePct) / 100))
    logoTargetH = Math.max(12, Math.round((logoTargetW * logoSource.height) / logoSource.width))
  }

  const fontSize = Math.max(11, Math.round((shortSide * options.fontSizePct) / 100))
  const lines = options.textEnabled ? options.text.replace(/\r\n/g, "\n").split("\n") : []
  const lineHeight = fontSize * 1.25

  ctx.save()
  ctx.font = `600 ${fontSize}px ${WATERMARK_FONT_STACK}`
  let textW = 0
  let textH = 0
  if (options.textEnabled && lines.length > 0) {
    for (const line of lines) {
      textW = Math.max(textW, ctx.measureText(line || " ").width)
    }
    textH = lines.length * lineHeight
  }

  const spacing = logoTargetW > 0 && textW > 0 ? Math.max(6, Math.round(fontSize * 0.45)) : 0
  const combinedW = Math.max(logoTargetW, textW, 12)
  const combinedH = Math.max(logoTargetH + spacing + textH, 12)
  const angleRad = (options.rotationDeg * Math.PI) / 180
  const baseAlpha = options.opacityPct / 100
  const strokeWidth = Math.max(1, Math.round(fontSize * 0.1))

  const drawCompositeAtCenter = (cx: number, cy: number) => {
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(angleRad)
    ctx.globalAlpha = baseAlpha

    let cursorY = -combinedH / 2
    if (options.logoEnabled && logoSource && logoTargetW > 0 && logoTargetH > 0) {
      ctx.drawImage(logoSource.image, -logoTargetW / 2, cursorY, logoTargetW, logoTargetH)
      cursorY += logoTargetH + spacing
    }
    if (options.textEnabled && lines.length > 0) {
      ctx.font = `600 ${fontSize}px ${WATERMARK_FONT_STACK}`
      ctx.textAlign = "center"
      ctx.textBaseline = "middle"
      for (let i = 0; i < lines.length; i++) {
        const ly = cursorY + lineHeight * (i + 0.5)
        if (options.textStrokeEnabled) {
          ctx.lineJoin = "round"
          ctx.lineWidth = strokeWidth
          ctx.strokeStyle = options.textStrokeColor
          ctx.strokeText(lines[i], 0, ly)
        }
        ctx.fillStyle = options.textColor
        ctx.fillText(lines[i], 0, ly)
      }
    }
    ctx.restore()
  }

  let drawnCount = 0
  if (options.layout === "anchor") {
    const pos = computeAnchorWatermarkPlacement({
      canvasWidth,
      canvasHeight,
      itemWidth: combinedW,
      itemHeight: combinedH,
      anchor: options.anchor,
      marginX,
      marginY,
    })
    drawCompositeAtCenter(pos.centerX, pos.centerY)
    drawnCount = 1
  } else {
    const placements = computeTiledWatermarkPlacements({
      canvasWidth,
      canvasHeight,
      itemWidth: combinedW,
      itemHeight: combinedH,
      gapX: Math.max(16, (shortSide * options.gapXPct) / 100),
      gapY: Math.max(16, (shortSide * options.gapYPct) / 100),
      angleDeg: options.rotationDeg,
      stagger: true,
      antiAiNoise: false,
    })
    for (const tile of placements) {
      drawCompositeAtCenter(tile.x, tile.y)
      drawnCount++
    }
  }

  ctx.restore()
  return { drawnCount }
}
