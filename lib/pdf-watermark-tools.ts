import { unzlibSync, zlibSync } from "fflate"
import {
  clip,
  closePath,
  decodePDFRawStream,
  drawObject,
  endPath,
  lineTo,
  moveTo,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObjectCopier,
  PDFRawStream,
  PDFRef,
  PDFSignature,
  PDFStream,
  PDFString,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  rotateRadians,
  scale,
  setGraphicsState,
  StandardFonts,
  translate,
  type PDFPage,
} from "pdf-lib"
import { crc32 } from "./compression-files"

export const PDF_WATERMARK_DPI_PRESETS = [72, 150, 300] as const
export type PdfWatermarkDpiPreset = (typeof PDF_WATERMARK_DPI_PRESETS)[number]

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

export type WatermarkLayoutMode = "tiled" | "anchor"
export type StraddleSealEdge = "right" | "left"
export type SinglePageSealMode = "full" | "half"
export type PdfMetadataCleanMode = "keep" | "stripAll" | "custom"
export type FlattenImageFormat = "jpeg" | "png"

export const PDF_METADATA_INFO_KEYS = [
  "Title",
  "Author",
  "Subject",
  "Keywords",
  "Creator",
  "Producer",
  "CreationDate",
  "ModDate",
] as const
export type PdfMetadataInfoKey = (typeof PDF_METADATA_INFO_KEYS)[number]

export const PDF_WATERMARK_LIMITS = {
  inputBytes: 64 * 1024 * 1024,
  stampBytes: 20 * 1024 * 1024,
  outputBytes: 128 * 1024 * 1024,
  maxPages: 500,
  maxFlattenPages: 150,
  /** Safe cross-browser 2D Canvas maximum single-edge length (px) */
  maxCanvasEdge: 16_384,
  /** Maximum pixels for a single flattened raster page (36 MP) */
  maxPagePixels: 36_000_000,
  /** Maximum cumulative pixel budget across all pages in Flatten Mode (180 MP) */
  maxTotalFlattenPixels: 180_000_000,
  /** Maximum pixels for an uploaded transparent PNG stamp or seal (20 MP) */
  maxStampPixels: 20_000_000,
  maxWatermarkTextLength: 500,
  maxTilesPerPage: 400,
  maxMetadataFieldLength: 4_096,
  maxXmpDecodeBytes: 4 * 1024 * 1024,
} as const

export type PdfWatermarkErrorCode =
  | "emptyFile"
  | "inputTooLarge"
  | "notPdfFile"
  | "encrypted"
  | "invalidPdf"
  | "pageLimit"
  | "invalidPageRange"
  | "pageOutOfRange"
  | "emptyWatermarkText"
  | "watermarkTextTooLong"
  | "missingStampImage"
  | "invalidStampImage"
  | "invalidOptions"
  | "flattenPageLimit"
  | "flattenDimensionLimit"
  | "flattenPixelBudgetLimit"
  | "outputTooLarge"
  | "canvasUnavailable"
  | "cancelled"
  | "timeout"
  | "workerFailed"

export class PdfWatermarkError extends Error {
  constructor(
    public readonly code: PdfWatermarkErrorCode,
    public readonly detail = "",
  ) {
    super([code, detail].filter(Boolean).join(": "))
    this.name = "PdfWatermarkError"
  }
}

export interface PdfWatermarkPageGeometry {
  /** 1-based page number */
  pageNumber: number
  /** Effective visible width in PDF points (72 pt = 1 inch), honoring CropBox, Rotation, and UserUnit */
  widthPt: number
  /** Effective visible height in PDF points (72 pt = 1 inch), honoring CropBox, Rotation, and UserUnit */
  heightPt: number
  /** Intrinsic page rotation angle (0 | 90 | 180 | 270) */
  rotation: number
  /** PDF UserUnit multiplier (default 1) */
  userUnit: number
}

export interface PdfMetadataFields {
  title: string
  author: string
  subject: string
  keywords: string
  creator: string
  producer: string
  creationDate: string
  modDate: string
}

export interface PdfMetadataInspection {
  fields: PdfMetadataFields
  /** Raw date string if CreationDate could not be parsed as an ISO date */
  rawCreationDate: string
  /** Raw date string if ModDate could not be parsed as an ISO date */
  rawModDate: string
  /** Non-standard custom keys found in Document Info dictionary (e.g. Company, SourceModified) */
  customInfoKeys: string[]
  hasInfoDict: boolean
  populatedInfoCount: number
  hasCatalogXmp: boolean
  /** Raw stream byte length of Catalog /Metadata */
  catalogXmpRawBytes: number
  /** Uncompressed XML byte length of Catalog /Metadata */
  catalogXmpDecodedBytes: number
  /** Short safe preview snippet of decoded XMP XML */
  catalogXmpPreview: string
  /** Number of page-level or sub-object /Metadata entries detected */
  pageLevelXmpCount: number
  /** True when any Info field, custom key, or XMP stream exists */
  hasAnyMetadata: boolean
}

export interface PdfWatermarkDocumentInspection {
  name: string
  byteLength: number
  pageCount: number
  pages: PdfWatermarkPageGeometry[]
  signed: boolean
  metadata: PdfMetadataInspection
}

export type PdfMetadataPolicy =
  | { mode: "keep" }
  | { mode: "stripAll" }
  | {
      mode: "custom"
      fields: Partial<PdfMetadataFields>
      /** Remove Catalog & page-level /Metadata XMP streams so stale author/software tags cannot linger (default true) */
      removeXmp?: boolean
    }

export interface RasterizedWatermarkPattern {
  pngBytes: Uint8Array<ArrayBuffer>
  widthPx: number
  heightPx: number
  /** Physical width on page in PDF points (72 pt = 1 inch) */
  widthPt: number
  /** Physical height on page in PDF points (72 pt = 1 inch) */
  heightPt: number
}

export interface TextWatermarkLayerOptions {
  enabled: boolean
  text: string
  fontSizePt: number
  color: string
  opacity: number
  /** Counter-clockwise visual tilt angle in degrees (-90..90; +30 tilts bottom-left to top-right) */
  rotationDeg: number
  bold?: boolean
  layout: WatermarkLayoutMode
  gapXPt?: number
  gapYPt?: number
  stagger?: boolean
  anchor?: WatermarkAnchorPosition
  marginPt?: number
  /** Pre-rasterized high-DPI transparent PNG pattern */
  pattern?: RasterizedWatermarkPattern
}

export interface ImageStampLayerOptions {
  enabled: boolean
  pngBytes: Uint8Array
  /** Target stamp width in PDF points (12..1200) */
  widthPt: number
  opacity: number
  rotationDeg: number
  layout: WatermarkLayoutMode
  gapXPt?: number
  gapYPt?: number
  stagger?: boolean
  anchor?: WatermarkAnchorPosition
  marginPt?: number
}

export interface ApplyPdfWatermarkOptions {
  selectedPages?: number[]
  selection?: string
  textWatermark?: TextWatermarkLayerOptions
  imageStamp?: ImageStampLayerOptions
  metadataPolicy?: PdfMetadataPolicy
  onProgress?: (completed: number, total: number) => void
}

export interface ApplyPdfWatermarkResult {
  bytes: Uint8Array<ArrayBuffer>
  pageCount: number
  targetPages: number[]
  /** Number of unique PDFImage XObject indirect references embedded for watermarks/stamps */
  embeddedWatermarkXObjects: number
  totalPlacementsDrawn: number
  metadata: PdfMetadataInspection
}

export interface VisualItemPlacement {
  /** Visual center X from left edge in PDF points (0..pageWidthPt) */
  centerXPt: number
  /** Visual center Y from bottom edge in PDF points (0..pageHeightPt) */
  centerYPt: number
  widthPt: number
  heightPt: number
  rotationDeg: number
}

export interface StraddleSealOptions {
  sealPngBytes: Uint8Array
  /** Ordered 1-based page sequence across which the seal is sliced evenly */
  targetPages?: number[]
  selection?: string
  edge: StraddleSealEdge
  /** Vertical center ratio measured from top of page (0.05 .. 0.95, 0.5 = middle) */
  verticalPositionRatio: number
  /** Full un-sliced seal width in PDF points (24 .. 360; 120 pt ≈ 42.3 mm) */
  sealSizePt: number
  opacity: number
  /** Edge inset from page border in PDF points (0 .. 36, default 0 = flush edge) */
  edgeInsetPt?: number
  /** Behavior when target page sequence has only 1 page (default "full") */
  singlePageMode?: SinglePageSealMode
  metadataPolicy?: PdfMetadataPolicy
  onProgress?: (completed: number, total: number) => void
}

export interface StraddleSealPagePlacement {
  pageNumber: number
  sliceIndex: number
  sliceCount: number
  /** Normalized horizontal range [0..1] of the source seal image used on this page */
  normXStart: number
  normXEnd: number
  /** Visual X from left edge of page in PDF points */
  visualXPt: number
  /** Visual Y from bottom edge of page in PDF points */
  visualYPt: number
  sliceWidthPt: number
  sliceHeightPt: number
  fullSealWidthPt: number
  fullSealHeightPt: number
  edge: StraddleSealEdge
  singlePageAppliedMode?: SinglePageSealMode
}

export interface ApplyStraddleSealResult {
  bytes: Uint8Array<ArrayBuffer>
  pageCount: number
  placements: StraddleSealPagePlacement[]
  metadata: PdfMetadataInspection
}

export interface CleanPdfMetadataResult {
  bytes: Uint8Array<ArrayBuffer>
  pageCount: number
  metadata: PdfMetadataInspection
}

export interface FlattenBudgetOptions {
  dpi: number
  format?: FlattenImageFormat
  quality?: number
  allowDownscale?: boolean
  maxFlattenPages?: number
  maxCanvasEdge?: number
  maxPagePixels?: number
  maxTotalPixels?: number
}

export interface FlattenPageRenderPlan {
  pageNumber: number
  widthPt: number
  heightPt: number
  widthPx: number
  heightPx: number
  scale: number
  effectiveDpi: number
  downscaled: boolean
}

export interface FlattenBudgetPlan {
  dpi: number
  effectiveDpi: number
  recommendedDpi: number
  scaleFactor: number
  recommendedScaleFactor: number
  totalPixels: number
  naturalTotalPixels: number
  maxFlattenPages: number
  maxCanvasEdge: number
  maxPagePixels: number
  maxTotalPixels: number
  exceedsPageCount: boolean
  exceedsSinglePage: boolean
  exceedsTotalPixels: boolean
  exceedsBudget: boolean
  downscaled: boolean
  pages: FlattenPageRenderPlan[]
}

export interface FlattenedPageImageInput {
  pageNumber: number
  widthPt: number
  heightPt: number
  format: FlattenImageFormat
  imageBytes: Uint8Array
}

export interface DecodedRgbaImage {
  width: number
  height: number
  rgba: Uint8Array<ArrayBuffer>
}

// ============================================================================
// Basic Validation, Magic Header & Page Selection Utilities
// ============================================================================

export function sanitizeWatermarkOutputStem(name: string | undefined, fallback = "document"): string {
  const stripped = (name ?? "")
    .replace(/\.[^./\\]+$/, "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
    .trim()
    .slice(0, 80)
  return stripped || fallback
}

/** Check for `%PDF-` signature within the first 1,024 bytes (ISO 32000-1 §7.5.2). */
export function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, 1024)
  for (let i = 0; i + 5 <= limit; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true
    }
  }
  return false
}

export function validatePdfInputBytes(bytes: Uint8Array, name = ""): void {
  if (!bytes || bytes.byteLength === 0) {
    throw new PdfWatermarkError("emptyFile", name)
  }
  if (bytes.byteLength > PDF_WATERMARK_LIMITS.inputBytes) {
    throw new PdfWatermarkError("inputTooLarge", name)
  }
  if (!hasPdfMagicHeader(bytes)) {
    throw new PdfWatermarkError("notPdfFile", name)
  }
}

function looksLikeEncryptedPdfBytes(bytes: Uint8Array): boolean {
  const decoder = new TextDecoder("latin1")
  const tailStart = Math.max(0, bytes.length - 65536)
  const sample =
    tailStart > 0
      ? `${decoder.decode(bytes.subarray(0, Math.min(32768, bytes.length)))}\n${decoder.decode(bytes.subarray(tailStart))}`
      : decoder.decode(bytes)
  return /\/Encrypt(?:\s+\d+\s+\d+\s+R|\s*<<)/.test(sample)
}

function normalizePageRotation(angle: number): number {
  if (!Number.isFinite(angle) || angle % 90 !== 0) {
    throw new PdfWatermarkError("invalidPdf", "Invalid page rotation")
  }
  return ((angle % 360) + 360) % 360
}

export function visiblePageBox(page: PDFPage): {
  x: number
  y: number
  width: number
  height: number
} {
  const crop = page.getCropBox()
  const media = page.getMediaBox()
  const x = Math.max(crop.x, media.x)
  const y = Math.max(crop.y, media.y)
  const width = Math.min(crop.x + crop.width, media.x + media.width) - x
  const height = Math.min(crop.y + crop.height, media.y + media.height) - y
  return width > 0 && height > 0 ? { x, y, width, height } : media
}

function extractPageGeometry(page: PDFPage, pageNumber: number): PdfWatermarkPageGeometry {
  const box = visiblePageBox(page)
  const rotation = normalizePageRotation(page.getRotation().angle)
  const userUnit = page.node.lookupMaybe(PDFName.of("UserUnit"), PDFNumber)?.asNumber() ?? 1
  if (
    ![box.x, box.y, box.width, box.height, userUnit].every(Number.isFinite) ||
    box.width <= 0 ||
    box.height <= 0 ||
    userUnit <= 0 ||
    userUnit > 75_000
  ) {
    throw new PdfWatermarkError("invalidPdf", `Page ${pageNumber} geometry`)
  }
  const visualRawWidth = rotation % 180 !== 0 ? box.height : box.width
  const visualRawHeight = rotation % 180 !== 0 ? box.width : box.height
  return {
    pageNumber,
    widthPt: visualRawWidth * userUnit,
    heightPt: visualRawHeight * userUnit,
    rotation,
    userUnit,
  }
}

async function loadPdfDocumentChecked(bytes: Uint8Array, name = "document.pdf"): Promise<PDFDocument> {
  validatePdfInputBytes(bytes, name)
  let pdf: PDFDocument
  try {
    pdf = await PDFDocument.load(bytes, {
      updateMetadata: false,
      throwOnInvalidObject: true,
    })
  } catch (cause) {
    const isEncryptErr =
      (cause instanceof Error &&
        (cause.name === "EncryptedPDFError" || /encrypt/i.test(cause.message))) ||
      looksLikeEncryptedPdfBytes(bytes)
    throw new PdfWatermarkError(isEncryptErr ? "encrypted" : "invalidPdf", name)
  }
  if (pdf.isEncrypted) {
    throw new PdfWatermarkError("encrypted", name)
  }
  const pageCount = pdf.getPageCount()
  if (pageCount < 1 || pageCount > PDF_WATERMARK_LIMITS.maxPages) {
    throw new PdfWatermarkError("pageLimit", String(pageCount))
  }
  return pdf
}

export function parseHexColorRgb(hex: string): { hex: string; r: number; g: number; b: number } {
  const trimmed = (hex ?? "").trim()
  const shortMatch = /^#([0-9a-fA-F]{3})$/.exec(trimmed)
  const fullMatch = /^#([0-9a-fA-F]{6})$/.exec(trimmed)
  if (!shortMatch && !fullMatch) {
    throw new PdfWatermarkError("invalidOptions", `Invalid color: ${hex}`)
  }
  const expanded = shortMatch
    ? shortMatch[1]
        .split("")
        .map((ch) => ch + ch)
        .join("")
    : fullMatch![1]
  const r = parseInt(expanded.slice(0, 2), 16)
  const g = parseInt(expanded.slice(2, 4), 16)
  const b = parseInt(expanded.slice(4, 6), 16)
  return { hex: `#${expanded.toLowerCase()}`, r, g, b }
}

/**
 * Parse a 1-based page range string such as `"1-3, 5"` into 1-based page numbers.
 */
export function parseWatermarkPageSelection(
  expression: string,
  totalPages: number,
  options: { deduplicate?: boolean; allowEmpty?: boolean } = {},
): number[] {
  if (
    !Number.isInteger(totalPages) ||
    totalPages < 1 ||
    totalPages > PDF_WATERMARK_LIMITS.maxPages
  ) {
    throw new PdfWatermarkError("pageLimit", String(totalPages))
  }
  if (expression.length > 10_000) {
    throw new PdfWatermarkError("invalidPageRange")
  }

  const deduplicate = options.deduplicate ?? true
  const allowEmpty = options.allowEmpty ?? true
  const normalized = expression
    .replace(/[，、；;]/g, ",")
    .replace(/[–—~～]/g, "-")
    .trim()

  if (!normalized) {
    if (!allowEmpty) throw new PdfWatermarkError("invalidPageRange")
    return Array.from({ length: totalPages }, (_, index) => index + 1)
  }

  const tokens = normalized.split(",")
  const result: number[] = []
  const seen = new Set<number>()

  for (const token of tokens) {
    const trimmed = token.trim()
    if (!trimmed) {
      throw new PdfWatermarkError("invalidPageRange", token)
    }
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(trimmed)
    if (!match) {
      throw new PdfWatermarkError("invalidPageRange", trimmed)
    }
    const start = Number(match[1])
    const end = Number(match[2] ?? match[1])
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < 1) {
      throw new PdfWatermarkError("invalidPageRange", trimmed)
    }
    if (start > totalPages || end > totalPages) {
      throw new PdfWatermarkError("pageOutOfRange", `${trimmed} (1-${totalPages})`)
    }
    const span = Math.abs(end - start) + 1
    if (!deduplicate && result.length + span > PDF_WATERMARK_LIMITS.maxPages) {
      throw new PdfWatermarkError("pageLimit")
    }
    const step = start <= end ? 1 : -1
    for (let page = start; ; page += step) {
      if (!deduplicate || !seen.has(page)) {
        seen.add(page)
        result.push(page)
      }
      if (page === end) break
    }
  }

  if (result.length === 0) {
    throw new PdfWatermarkError("invalidPageRange")
  }
  return result
}

export function formatWatermarkPageSelection(
  pages: readonly number[],
  totalPages?: number,
): string {
  const uniqueSorted = [...new Set(pages)]
    .filter((p) => Number.isInteger(p) && p >= 1)
    .sort((a, b) => a - b)

  if (uniqueSorted.length === 0) return ""
  if (
    totalPages !== undefined &&
    uniqueSorted.length === totalPages &&
    uniqueSorted[0] === 1 &&
    uniqueSorted[uniqueSorted.length - 1] === totalPages
  ) {
    return ""
  }

  const segments: string[] = []
  let rangeStart = uniqueSorted[0]
  let prev = uniqueSorted[0]

  for (let i = 1; i < uniqueSorted.length; i++) {
    const current = uniqueSorted[i]
    if (current === prev + 1) {
      prev = current
    } else {
      segments.push(rangeStart === prev ? `${rangeStart}` : `${rangeStart}-${prev}`)
      rangeStart = current
      prev = current
    }
  }
  segments.push(rangeStart === prev ? `${rangeStart}` : `${rangeStart}-${prev}`)
  return segments.join(", ")
}

// ============================================================================
// Pure-TS Standards-Compliant PNG Encoder & Decoder (via fflate + CRC32)
// ============================================================================

function makePngChunk(typeAscii: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, data.length, false)
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = typeAscii.charCodeAt(i)
  }
  chunk.set(data, 8)
  const crc = crc32(chunk.subarray(4, 8 + data.length))
  view.setUint32(8 + data.length, crc, false)
  return chunk
}

export function encodeRgbaToPng(
  pixels: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  channels: 1 | 2 | 3 | 4 = 4,
): Uint8Array<ArrayBuffer> {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > PDF_WATERMARK_LIMITS.maxCanvasEdge ||
    height > PDF_WATERMARK_LIMITS.maxCanvasEdge ||
    width * height > PDF_WATERMARK_LIMITS.maxPagePixels
  ) {
    throw new PdfWatermarkError("invalidStampImage", `${width}x${height}`)
  }
  const rowBytes = width * channels
  if (pixels.length < rowBytes * height) {
    throw new PdfWatermarkError("invalidStampImage", "Truncated pixel buffer")
  }

  const colorTypeByChannels: Record<1 | 2 | 3 | 4, number> = {
    1: 0,
    2: 4,
    3: 2,
    4: 6,
  }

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

  const compressedIdat = zlibSync(rawScanlines, { level: 6 })
  const ihdr = new Uint8Array(13)
  const ihdrView = new DataView(ihdr.buffer)
  ihdrView.setUint32(0, width, false)
  ihdrView.setUint32(4, height, false)
  ihdr[8] = 8
  ihdr[9] = colorTypeByChannels[channels]
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdrChunk = makePngChunk("IHDR", ihdr)
  const idatChunk = makePngChunk("IDAT", compressedIdat)
  const iendChunk = makePngChunk("IEND", new Uint8Array(0))

  const output = new Uint8Array(
    signature.length + ihdrChunk.length + idatChunk.length + iendChunk.length,
  )
  let offset = 0
  for (const part of [signature, ihdrChunk, idatChunk, iendChunk]) {
    output.set(part, offset)
    offset += part.length
  }
  return output
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  return pb <= pc ? b : c
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const

/**
 * Decode any standard PNG (color types 0/2/3/4/6, 1/2/4/8/16-bit, Adam7 or non-interlaced,
 * PLTE + tRNS) into straight un-premultiplied 8-bit RGBA pixels.
 */
export function decodePngToRgba(pngBytes: Uint8Array): DecodedRgbaImage {
  if (!pngBytes || pngBytes.byteLength < 33) {
    throw new PdfWatermarkError("invalidStampImage", "PNG too small")
  }
  if (pngBytes.byteLength > PDF_WATERMARK_LIMITS.stampBytes) {
    throw new PdfWatermarkError("invalidStampImage", "PNG exceeds 20 MB limit")
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (pngBytes[i] !== PNG_SIGNATURE[i]) {
      throw new PdfWatermarkError("invalidStampImage", "Invalid PNG signature")
    }
  }

  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength)
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  let seenIhdr = false
  let seenIend = false
  let palette: Uint8Array | null = null
  let trns: Uint8Array | null = null
  const idatParts: Uint8Array[] = []
  let idatTotal = 0

  while (offset + 8 <= pngBytes.byteLength) {
    const length = view.getUint32(offset, false)
    const type = String.fromCharCode(
      pngBytes[offset + 4],
      pngBytes[offset + 5],
      pngBytes[offset + 6],
      pngBytes[offset + 7],
    )
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > pngBytes.byteLength) {
      throw new PdfWatermarkError("invalidStampImage", "Truncated PNG chunk")
    }
    const chunkData = pngBytes.subarray(dataStart, dataEnd)

    if (type === "IHDR") {
      if (seenIhdr || length !== 13) {
        throw new PdfWatermarkError("invalidStampImage", "Malformed IHDR")
      }
      width = view.getUint32(dataStart, false)
      height = view.getUint32(dataStart + 4, false)
      bitDepth = pngBytes[dataStart + 8]
      colorType = pngBytes[dataStart + 9]
      const compression = pngBytes[dataStart + 10]
      const filterMethod = pngBytes[dataStart + 11]
      interlace = pngBytes[dataStart + 12]

      if (
        width < 1 ||
        height < 1 ||
        width > PDF_WATERMARK_LIMITS.maxCanvasEdge ||
        height > PDF_WATERMARK_LIMITS.maxCanvasEdge ||
        width * height > PDF_WATERMARK_LIMITS.maxStampPixels
      ) {
        throw new PdfWatermarkError("invalidStampImage", `PNG dimensions ${width}x${height}`)
      }
      if (compression !== 0 || filterMethod !== 0 || (interlace !== 0 && interlace !== 1)) {
        throw new PdfWatermarkError("invalidStampImage", "Unsupported PNG header method")
      }
      const validDepths: Record<number, readonly number[]> = {
        0: [1, 2, 4, 8, 16],
        2: [8, 16],
        3: [1, 2, 4, 8],
        4: [8, 16],
        6: [8, 16],
      }
      if (!validDepths[colorType]?.includes(bitDepth)) {
        throw new PdfWatermarkError("invalidStampImage", "Invalid PNG color/depth combination")
      }
      seenIhdr = true
    } else if (type === "PLTE") {
      if (length === 0 || length % 3 !== 0 || length > 768) {
        throw new PdfWatermarkError("invalidStampImage", "Invalid PLTE chunk")
      }
      palette = chunkData
    } else if (type === "tRNS") {
      trns = chunkData
    } else if (type === "IDAT") {
      idatParts.push(chunkData)
      idatTotal += chunkData.byteLength
      if (idatTotal > PDF_WATERMARK_LIMITS.stampBytes * 2) {
        throw new PdfWatermarkError("invalidStampImage", "Excessive IDAT size")
      }
    } else if (type === "IEND") {
      seenIend = true
      break
    }

    offset = dataEnd + 4
  }

  if (!seenIhdr || !seenIend || idatParts.length === 0) {
    throw new PdfWatermarkError("invalidStampImage", "Incomplete PNG streams")
  }
  if (colorType === 3 && !palette) {
    throw new PdfWatermarkError("invalidStampImage", "Indexed PNG missing PLTE")
  }

  const compressed = new Uint8Array(idatTotal)
  let writePos = 0
  for (const part of idatParts) {
    compressed.set(part, writePos)
    writePos += part.byteLength
  }

  const samplesPerPixel =
    colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : 4
  const bitsPerPixel = samplesPerPixel * bitDepth
  const filterBpp = Math.max(1, Math.ceil(bitsPerPixel / 8))

  // Compute exact expected decompressed byte count to block decompression bombs
  const passes =
    interlace === 1
      ? [
          { x0: 0, y0: 0, dx: 8, dy: 8 },
          { x0: 4, y0: 0, dx: 8, dy: 8 },
          { x0: 0, y0: 4, dx: 4, dy: 8 },
          { x0: 2, y0: 0, dx: 4, dy: 4 },
          { x0: 0, y0: 2, dx: 2, dy: 4 },
          { x0: 1, y0: 0, dx: 2, dy: 2 },
          { x0: 0, y0: 1, dx: 1, dy: 2 },
        ]
      : [{ x0: 0, y0: 0, dx: 1, dy: 1 }]

  let expectedRawBytes = 0
  for (const p of passes) {
    const pw = width > p.x0 ? Math.floor((width - p.x0 + p.dx - 1) / p.dx) : 0
    const ph = height > p.y0 ? Math.floor((height - p.y0 + p.dy - 1) / p.dy) : 0
    if (pw > 0 && ph > 0) {
      const rowBytes = Math.ceil((pw * bitsPerPixel) / 8)
      expectedRawBytes += ph * (1 + rowBytes)
    }
  }
  if (expectedRawBytes > PDF_WATERMARK_LIMITS.maxStampPixels * 8 + 65536) {
    throw new PdfWatermarkError("invalidStampImage", "Decompressed PNG exceeds pixel budget")
  }

  let inflated: Uint8Array
  try {
    inflated = unzlibSync(compressed, { out: new Uint8Array(expectedRawBytes) })
  } catch {
    try {
      inflated = unzlibSync(compressed)
    } catch {
      throw new PdfWatermarkError("invalidStampImage", "Corrupted PNG zlib data")
    }
  }
  if (inflated.byteLength < expectedRawBytes) {
    throw new PdfWatermarkError("invalidStampImage", "Truncated PNG scanlines")
  }

  const rgba = new Uint8Array(width * height * 4)
  let srcCursor = 0

  const trnsGray = trns && colorType === 0 && trns.length >= 2 ? (trns[0] << 8) | trns[1] : -1
  const trnsR = trns && colorType === 2 && trns.length >= 6 ? (trns[0] << 8) | trns[1] : -1
  const trnsG = trns && colorType === 2 && trns.length >= 6 ? (trns[2] << 8) | trns[3] : -1
  const trnsB = trns && colorType === 2 && trns.length >= 6 ? (trns[4] << 8) | trns[5] : -1

  for (const p of passes) {
    const pw = width > p.x0 ? Math.floor((width - p.x0 + p.dx - 1) / p.dx) : 0
    const ph = height > p.y0 ? Math.floor((height - p.y0 + p.dy - 1) / p.dy) : 0
    if (pw === 0 || ph === 0) continue

    const rowBytes = Math.ceil((pw * bitsPerPixel) / 8)
    let prevRow: Uint8Array = new Uint8Array(rowBytes)

    for (let py = 0; py < ph; py++) {
      const filterType = inflated[srcCursor++]
      const currRow = new Uint8Array(rowBytes)
      for (let i = 0; i < rowBytes; i++) {
        const raw = inflated[srcCursor++]
        const left = i >= filterBpp ? currRow[i - filterBpp] : 0
        const up = prevRow[i]
        const upLeft = i >= filterBpp ? prevRow[i - filterBpp] : 0
        switch (filterType) {
          case 0:
            currRow[i] = raw
            break
          case 1:
            currRow[i] = (raw + left) & 0xff
            break
          case 2:
            currRow[i] = (raw + up) & 0xff
            break
          case 3:
            currRow[i] = (raw + ((left + up) >> 1)) & 0xff
            break
          case 4:
            currRow[i] = (raw + paethPredictor(left, up, upLeft)) & 0xff
            break
          default:
            throw new PdfWatermarkError("invalidStampImage", `Invalid PNG filter ${filterType}`)
        }
      }
      prevRow = currRow

      const dstY = p.y0 + py * p.dy
      for (let px = 0; px < pw; px++) {
        const dstX = p.x0 + px * p.dx
        const dstIdx = (dstY * width + dstX) * 4

        if (bitDepth < 8) {
          const pixelsPerByte = 8 / bitDepth
          const byteIndex = Math.floor(px / pixelsPerByte)
          const shift = 8 - bitDepth * (1 + (px % pixelsPerByte))
          const mask = (1 << bitDepth) - 1
          const sample = (currRow[byteIndex] >> shift) & mask

          if (colorType === 3 && palette) {
            const palOffset = sample * 3
            if (palOffset + 2 >= palette.length) {
              throw new PdfWatermarkError("invalidStampImage", "Palette index out of bounds")
            }
            rgba[dstIdx] = palette[palOffset]
            rgba[dstIdx + 1] = palette[palOffset + 1]
            rgba[dstIdx + 2] = palette[palOffset + 2]
            rgba[dstIdx + 3] = trns && sample < trns.length ? trns[sample] : 255
          } else {
            const maxSample = mask
            const gray8 = Math.round((sample * 255) / maxSample)
            rgba[dstIdx] = gray8
            rgba[dstIdx + 1] = gray8
            rgba[dstIdx + 2] = gray8
            rgba[dstIdx + 3] = trnsGray === sample ? 0 : 255
          }
        } else if (bitDepth === 8) {
          if (colorType === 6) {
            const s = px * 4
            rgba[dstIdx] = currRow[s]
            rgba[dstIdx + 1] = currRow[s + 1]
            rgba[dstIdx + 2] = currRow[s + 2]
            rgba[dstIdx + 3] = currRow[s + 3]
          } else if (colorType === 2) {
            const s = px * 3
            const r = currRow[s]
            const g = currRow[s + 1]
            const b = currRow[s + 2]
            rgba[dstIdx] = r
            rgba[dstIdx + 1] = g
            rgba[dstIdx + 2] = b
            rgba[dstIdx + 3] = r === trnsR && g === trnsG && b === trnsB ? 0 : 255
          } else if (colorType === 3 && palette) {
            const sample = currRow[px]
            const palOffset = sample * 3
            if (palOffset + 2 >= palette.length) {
              throw new PdfWatermarkError("invalidStampImage", "Palette index out of bounds")
            }
            rgba[dstIdx] = palette[palOffset]
            rgba[dstIdx + 1] = palette[palOffset + 1]
            rgba[dstIdx + 2] = palette[palOffset + 2]
            rgba[dstIdx + 3] = trns && sample < trns.length ? trns[sample] : 255
          } else if (colorType === 4) {
            const s = px * 2
            rgba[dstIdx] = currRow[s]
            rgba[dstIdx + 1] = currRow[s]
            rgba[dstIdx + 2] = currRow[s]
            rgba[dstIdx + 3] = currRow[s + 1]
          } else {
            const g = currRow[px]
            rgba[dstIdx] = g
            rgba[dstIdx + 1] = g
            rgba[dstIdx + 2] = g
            rgba[dstIdx + 3] = g === trnsGray ? 0 : 255
          }
        } else {
          // 16-bit per channel -> downscale cleanly to 8-bit
          if (colorType === 6) {
            const s = px * 8
            rgba[dstIdx] = currRow[s]
            rgba[dstIdx + 1] = currRow[s + 2]
            rgba[dstIdx + 2] = currRow[s + 4]
            rgba[dstIdx + 3] = currRow[s + 6]
          } else if (colorType === 2) {
            const s = px * 6
            const r16 = (currRow[s] << 8) | currRow[s + 1]
            const g16 = (currRow[s + 2] << 8) | currRow[s + 3]
            const b16 = (currRow[s + 4] << 8) | currRow[s + 5]
            rgba[dstIdx] = currRow[s]
            rgba[dstIdx + 1] = currRow[s + 2]
            rgba[dstIdx + 2] = currRow[s + 4]
            rgba[dstIdx + 3] = r16 === trnsR && g16 === trnsG && b16 === trnsB ? 0 : 255
          } else if (colorType === 4) {
            const s = px * 4
            rgba[dstIdx] = currRow[s]
            rgba[dstIdx + 1] = currRow[s]
            rgba[dstIdx + 2] = currRow[s]
            rgba[dstIdx + 3] = currRow[s + 2]
          } else {
            const s = px * 2
            const g16 = (currRow[s] << 8) | currRow[s + 1]
            rgba[dstIdx] = currRow[s]
            rgba[dstIdx + 1] = currRow[s]
            rgba[dstIdx + 2] = currRow[s]
            rgba[dstIdx + 3] = g16 === trnsGray ? 0 : 255
          }
        }
      }
    }
  }

  return { width, height, rgba }
}

/**
 * Slice a decoded RGBA image horizontally along `[normXStart, normXEnd]` (`0 <= normXStart < normXEnd <= 1`).
 * Uses exact lossless column copy when pixel boundaries are integral, or sub-pixel linear sampling
 * when `N` does not evenly divide `width` (even when `N > width`), guaranteeing exact geometric alignment!
 */
export function sliceRgbaHorizontalSpan(
  image: DecodedRgbaImage,
  normXStart: number,
  normXEnd: number,
): DecodedRgbaImage {
  if (!(normXEnd > normXStart) || normXStart < -1e-6 || normXEnd > 1 + 1e-6) {
    throw new PdfWatermarkError("invalidOptions", "Invalid seal slice normalized bounds")
  }
  const exactStart = Math.max(0, normXStart * image.width)
  const exactEnd = Math.min(image.width, normXEnd * image.width)
  const spanPx = exactEnd - exactStart
  const outWidth = Math.max(1, Math.round(spanPx))
  const outHeight = image.height
  const outRgba = new Uint8Array(outWidth * outHeight * 4)

  const nearIntStart = Math.round(exactStart)
  const nearIntEnd = Math.round(exactEnd)
  const isExactColumnSlice =
    Math.abs(exactStart - nearIntStart) < 1e-6 &&
    Math.abs(exactEnd - nearIntEnd) < 1e-6 &&
    nearIntEnd - nearIntStart === outWidth

  if (isExactColumnSlice) {
    for (let y = 0; y < outHeight; y++) {
      const srcOffset = (y * image.width + nearIntStart) * 4
      const dstOffset = y * outWidth * 4
      outRgba.set(image.rgba.subarray(srcOffset, srcOffset + outWidth * 4), dstOffset)
    }
    return { width: outWidth, height: outHeight, rgba: outRgba }
  }

  for (let x = 0; x < outWidth; x++) {
    const sampleCenter = exactStart + ((x + 0.5) / outWidth) * spanPx - 0.5
    const x0 = Math.max(0, Math.min(image.width - 1, Math.floor(sampleCenter)))
    const x1 = Math.max(0, Math.min(image.width - 1, x0 + 1))
    const t = Math.max(0, Math.min(1, sampleCenter - x0))

    for (let y = 0; y < outHeight; y++) {
      const idx0 = (y * image.width + x0) * 4
      const idx1 = (y * image.width + x1) * 4
      const dstIdx = (y * outWidth + x) * 4

      const a0 = image.rgba[idx0 + 3]
      const a1 = image.rgba[idx1 + 3]
      const outA = Math.round(a0 * (1 - t) + a1 * t)
      outRgba[dstIdx + 3] = outA

      if (outA > 0) {
        // Premultiplied interpolation avoids dark color fringes at transparent seal borders
        const w0 = a0 * (1 - t)
        const w1 = a1 * t
        const wSum = w0 + w1
        if (wSum > 0) {
          outRgba[dstIdx] = Math.round(
            (image.rgba[idx0] * w0 + image.rgba[idx1] * w1) / wSum,
          )
          outRgba[dstIdx + 1] = Math.round(
            (image.rgba[idx0 + 1] * w0 + image.rgba[idx1 + 1] * w1) / wSum,
          )
          outRgba[dstIdx + 2] = Math.round(
            (image.rgba[idx0 + 2] * w0 + image.rgba[idx1 + 2] * w1) / wSum,
          )
        }
      }
    }
  }

  return { width: outWidth, height: outHeight, rgba: outRgba }
}

// ============================================================================
// PDF Metadata Inspection & Sanitization (Document Info + Catalog/Page XMP)
// ============================================================================

function decodePdfStringObject(value: unknown): string {
  if (value instanceof PDFHexString || value instanceof PDFString) {
    return value.decodeText()
  }
  return ""
}

function decodePdfDateField(value: unknown): { formatted: string; raw: string } {
  if (!(value instanceof PDFHexString) && !(value instanceof PDFString)) {
    return { formatted: "", raw: "" }
  }
  const raw = value.decodeText().trim()
  if (!raw) return { formatted: "", raw: "" }
  try {
    const decoded = value.decodeDate()
    if (decoded instanceof Date && !Number.isNaN(decoded.getTime())) {
      return { formatted: decoded.toISOString(), raw }
    }
  } catch {
    // Fall back to Date.parse or raw literal when PDF date syntax is non-standard
  }
  const parsed = new Date(raw)
  if (!Number.isNaN(parsed.getTime())) {
    return { formatted: parsed.toISOString(), raw }
  }
  return { formatted: raw, raw }
}

function inspectXmpStreamObject(
  pdfDoc: PDFDocument,
  metaObjOrRef: unknown,
): { exists: boolean; rawBytes: number; decodedBytes: number; preview: string } {
  if (!metaObjOrRef) {
    return { exists: false, rawBytes: 0, decodedBytes: 0, preview: "" }
  }
  const resolved = pdfDoc.context.lookup(metaObjOrRef as PDFRef)
  if (resolved instanceof PDFRawStream) {
    const rawBytes = resolved.contents.byteLength
    let decodedBytes = rawBytes
    let preview = ""
    if (rawBytes <= PDF_WATERMARK_LIMITS.maxXmpDecodeBytes) {
      try {
        const decoded = decodePDFRawStream(resolved).decode()
        decodedBytes = decoded.byteLength
        if (decodedBytes <= PDF_WATERMARK_LIMITS.maxXmpDecodeBytes) {
          preview = new TextDecoder("utf-8", { fatal: false })
            .decode(decoded.subarray(0, Math.min(decoded.byteLength, 2048)))
            .replace(/\0+/g, "")
            .trim()
            .slice(0, 600)
        }
      } catch {
        preview = new TextDecoder("utf-8", { fatal: false })
          .decode(resolved.contents.subarray(0, Math.min(rawBytes, 1024)))
          .replace(/\0+/g, "")
          .trim()
          .slice(0, 600)
      }
    }
    return { exists: true, rawBytes, decodedBytes, preview }
  }
  if (resolved instanceof PDFStream) {
    const rawBytes = resolved.getContentsSize()
    return { exists: true, rawBytes, decodedBytes: rawBytes, preview: "" }
  }
  return { exists: false, rawBytes: 0, decodedBytes: 0, preview: "" }
}

export function inspectPdfMetadataFromDoc(pdfDoc: PDFDocument): PdfMetadataInspection {
  const infoRefOrObj = pdfDoc.context.trailerInfo.Info
  const infoDict = infoRefOrObj ? pdfDoc.context.lookupMaybe(infoRefOrObj, PDFDict) : undefined

  const fields: PdfMetadataFields = {
    title: "",
    author: "",
    subject: "",
    keywords: "",
    creator: "",
    producer: "",
    creationDate: "",
    modDate: "",
  }
  let rawCreationDate = ""
  let rawModDate = ""
  const customInfoKeys: string[] = []
  const standardKeySet = new Set<string>(PDF_METADATA_INFO_KEYS)

  if (infoDict) {
    fields.title = decodePdfStringObject(infoDict.lookup(PDFName.of("Title")))
    fields.author = decodePdfStringObject(infoDict.lookup(PDFName.of("Author")))
    fields.subject = decodePdfStringObject(infoDict.lookup(PDFName.of("Subject")))
    fields.keywords = decodePdfStringObject(infoDict.lookup(PDFName.of("Keywords")))
    fields.creator = decodePdfStringObject(infoDict.lookup(PDFName.of("Creator")))
    fields.producer = decodePdfStringObject(infoDict.lookup(PDFName.of("Producer")))

    const creation = decodePdfDateField(infoDict.lookup(PDFName.of("CreationDate")))
    fields.creationDate = creation.formatted
    rawCreationDate = creation.raw

    const mod = decodePdfDateField(infoDict.lookup(PDFName.of("ModDate")))
    fields.modDate = mod.formatted
    rawModDate = mod.raw

    for (const [keyObj] of infoDict.entries()) {
      const cleanKey = keyObj.decodeText()
      if (!standardKeySet.has(cleanKey)) {
        customInfoKeys.push(cleanKey)
      }
    }
  }

  const populatedStandardCount = Object.values(fields).filter((val) => val.trim().length > 0).length
  const populatedInfoCount = populatedStandardCount + customInfoKeys.length

  const catalogMetaEntry = pdfDoc.catalog.get(PDFName.of("Metadata"))
  const catalogXmp = inspectXmpStreamObject(pdfDoc, catalogMetaEntry)

  let pageLevelXmpCount = 0
  for (const page of pdfDoc.getPages()) {
    if (page.node.has(PDFName.of("Metadata"))) {
      pageLevelXmpCount += 1
    }
    if (page.node.has(PDFName.of("PieceInfo"))) {
      pageLevelXmpCount += 1
    }
  }
  if (pdfDoc.catalog.has(PDFName.of("PieceInfo"))) {
    pageLevelXmpCount += 1
  }

  const hasInfoDict = Boolean(infoDict && infoDict.entries().length > 0)
  const hasAnyMetadata =
    populatedInfoCount > 0 || catalogXmp.exists || pageLevelXmpCount > 0 || hasInfoDict

  return {
    fields,
    rawCreationDate,
    rawModDate,
    customInfoKeys,
    hasInfoDict,
    populatedInfoCount,
    hasCatalogXmp: catalogXmp.exists,
    catalogXmpRawBytes: catalogXmp.rawBytes,
    catalogXmpDecodedBytes: catalogXmp.decodedBytes,
    catalogXmpPreview: catalogXmp.preview,
    pageLevelXmpCount,
    hasAnyMetadata,
  }
}

function removeXmpStreamsFromDoc(pdfDoc: PDFDocument): void {
  const catalogMeta = pdfDoc.catalog.get(PDFName.of("Metadata"))
  if (catalogMeta) {
    pdfDoc.catalog.delete(PDFName.of("Metadata"))
    if (catalogMeta instanceof PDFRef) {
      pdfDoc.context.delete(catalogMeta)
    }
  }

  const pieceInfo = pdfDoc.catalog.get(PDFName.of("PieceInfo"))
  if (pieceInfo) {
    pdfDoc.catalog.delete(PDFName.of("PieceInfo"))
    if (pieceInfo instanceof PDFRef) {
      pdfDoc.context.delete(pieceInfo)
    }
  }

  for (const page of pdfDoc.getPages()) {
    const pageMeta = page.node.get(PDFName.of("Metadata"))
    if (pageMeta) {
      page.node.delete(PDFName.of("Metadata"))
      if (pageMeta instanceof PDFRef) {
        pdfDoc.context.delete(pageMeta)
      }
    }
    const pagePiece = page.node.get(PDFName.of("PieceInfo"))
    if (pagePiece) {
      page.node.delete(PDFName.of("PieceInfo"))
      if (pagePiece instanceof PDFRef) {
        pdfDoc.context.delete(pagePiece)
      }
    }
  }
}

function removeDocumentInfoDict(pdfDoc: PDFDocument): void {
  const infoRefOrObj = pdfDoc.context.trailerInfo.Info
  if (infoRefOrObj instanceof PDFRef) {
    const dict = pdfDoc.context.lookupMaybe(infoRefOrObj, PDFDict)
    if (dict) {
      for (const [k] of [...dict.entries()]) {
        dict.delete(k)
      }
    }
    pdfDoc.context.delete(infoRefOrObj)
  } else if (infoRefOrObj instanceof PDFDict) {
    for (const [k] of [...infoRefOrObj.entries()]) {
      infoRefOrObj.delete(k)
    }
  }
  pdfDoc.context.trailerInfo.Info = undefined

  // Also clear DisplayDocTitle if ViewerPreferences was forcing window title bar display
  const viewerPrefs = pdfDoc.catalog.lookupMaybe(PDFName.of("ViewerPreferences"), PDFDict)
  if (viewerPrefs?.has(PDFName.of("DisplayDocTitle"))) {
    viewerPrefs.delete(PDFName.of("DisplayDocTitle"))
    if (viewerPrefs.entries().length === 0) {
      pdfDoc.catalog.delete(PDFName.of("ViewerPreferences"))
    }
  }
}

function validateMetadataFieldString(value: string | undefined, fieldName: string): string {
  const trimmed = (value ?? "").trim()
  if (trimmed.length > PDF_WATERMARK_LIMITS.maxMetadataFieldLength) {
    throw new PdfWatermarkError("invalidOptions", `${fieldName} exceeds maximum length`)
  }
  return trimmed
}

function parseOptionalMetadataDate(raw: string | undefined, fieldName: string): Date | null {
  const trimmed = validateMetadataFieldString(raw, fieldName)
  if (!trimmed) return null
  const date = new Date(trimmed)
  if (Number.isNaN(date.getTime())) {
    throw new PdfWatermarkError("invalidOptions", `Invalid date for ${fieldName}: ${trimmed}`)
  }
  return date
}

export function applyMetadataPolicyToDocument(
  pdfDoc: PDFDocument,
  policy: PdfMetadataPolicy | undefined,
): void {
  if (!policy || policy.mode === "keep") return

  if (policy.mode === "stripAll") {
    removeDocumentInfoDict(pdfDoc)
    removeXmpStreamsFromDoc(pdfDoc)
    return
  }

  // Custom metadata rewrite: start with a clean Info dict so hidden custom keys never survive
  removeDocumentInfoDict(pdfDoc)
  if (policy.removeXmp !== false) {
    removeXmpStreamsFromDoc(pdfDoc)
  }

  const title = validateMetadataFieldString(policy.fields.title, "title")
  const author = validateMetadataFieldString(policy.fields.author, "author")
  const subject = validateMetadataFieldString(policy.fields.subject, "subject")
  const keywords = validateMetadataFieldString(policy.fields.keywords, "keywords")
  const creator = validateMetadataFieldString(policy.fields.creator, "creator")
  const producer = validateMetadataFieldString(policy.fields.producer, "producer")
  const creationDate = parseOptionalMetadataDate(policy.fields.creationDate, "creationDate")
  const modDate = parseOptionalMetadataDate(policy.fields.modDate, "modDate")

  const hasAny =
    Boolean(title || author || subject || keywords || creator || producer) ||
    creationDate !== null ||
    modDate !== null

  if (!hasAny) {
    return
  }

  const infoDict = pdfDoc.context.obj({})
  if (title) infoDict.set(PDFName.of("Title"), PDFHexString.fromText(title))
  if (author) infoDict.set(PDFName.of("Author"), PDFHexString.fromText(author))
  if (subject) infoDict.set(PDFName.of("Subject"), PDFHexString.fromText(subject))
  if (keywords) infoDict.set(PDFName.of("Keywords"), PDFHexString.fromText(keywords))
  if (creator) infoDict.set(PDFName.of("Creator"), PDFHexString.fromText(creator))
  if (producer) infoDict.set(PDFName.of("Producer"), PDFHexString.fromText(producer))

  pdfDoc.context.trailerInfo.Info = pdfDoc.context.register(infoDict)
  if (creationDate) pdfDoc.setCreationDate(creationDate)
  if (modDate) pdfDoc.setModificationDate(modDate)
}

function detectDigitalSignature(pdfDoc: PDFDocument): boolean {
  if (pdfDoc.catalog.has(PDFName.of("Perms"))) return true
  try {
    const acro = pdfDoc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict)
    if (!acro || acro.has(PDFName.of("XFA"))) return false
    const fields = pdfDoc.getForm().getFields()
    return fields.some(
      (field) => field instanceof PDFSignature && field.acroField.dict.has(PDFName.of("V")),
    )
  } catch {
    return false
  }
}

export async function inspectPdfWatermarkDocument(
  bytes: Uint8Array,
  name = "document.pdf",
): Promise<PdfWatermarkDocumentInspection> {
  const pdfDoc = await loadPdfDocumentChecked(bytes, name)
  const pages = pdfDoc
    .getPages()
    .map((page, idx) => extractPageGeometry(page, idx + 1))
  const metadata = inspectPdfMetadataFromDoc(pdfDoc)
  const signed = detectDigitalSignature(pdfDoc)

  return {
    name,
    byteLength: bytes.byteLength,
    pageCount: pages.length,
    pages,
    signed,
    metadata,
  }
}

export async function cleanPdfMetadata(
  bytes: Uint8Array,
  policy: PdfMetadataPolicy,
  name = "document.pdf",
): Promise<CleanPdfMetadataResult> {
  const pdfDoc = await loadPdfDocumentChecked(bytes, name)
  applyMetadataPolicyToDocument(pdfDoc, policy)
  const saved = await pdfDoc.save({
    useObjectStreams: true,
    updateFieldAppearances: false,
  })
  if (saved.byteLength > PDF_WATERMARK_LIMITS.outputBytes) {
    throw new PdfWatermarkError("outputTooLarge")
  }
  const output = new Uint8Array(saved.byteLength)
  output.set(saved)

  const reloaded = await PDFDocument.load(output, { updateMetadata: false })
  const metadata = inspectPdfMetadataFromDoc(reloaded)
  return {
    bytes: output,
    pageCount: reloaded.getPageCount(),
    metadata,
  }
}

// ============================================================================
// Watermark & Stamp Visual Layout Math + Shared-XObject PDF Compositor
// ============================================================================

export function computeWatermarkPlacementsForPage(
  pageWidthPt: number,
  pageHeightPt: number,
  itemWidthPt: number,
  itemHeightPt: number,
  options: {
    layout: WatermarkLayoutMode
    rotationDeg: number
    gapXPt?: number
    gapYPt?: number
    stagger?: boolean
    anchor?: WatermarkAnchorPosition
    marginPt?: number
  },
): VisualItemPlacement[] {
  if (
    !(pageWidthPt > 0) ||
    !(pageHeightPt > 0) ||
    !(itemWidthPt > 0) ||
    !(itemHeightPt > 0) ||
    !Number.isFinite(options.rotationDeg) ||
    Math.abs(options.rotationDeg) > 360
  ) {
    throw new PdfWatermarkError("invalidOptions", "Watermark placement geometry")
  }

  const rad = (options.rotationDeg * Math.PI) / 180
  const absCos = Math.abs(Math.cos(rad))
  const absSin = Math.abs(Math.sin(rad))
  const boundHalfW = (itemWidthPt / 2) * absCos + (itemHeightPt / 2) * absSin
  const boundHalfH = (itemWidthPt / 2) * absSin + (itemHeightPt / 2) * absCos

  if (options.layout === "anchor") {
    const anchor = options.anchor ?? "center"
    if (!WATERMARK_ANCHOR_POSITIONS.includes(anchor)) {
      throw new PdfWatermarkError("invalidOptions", `Invalid anchor: ${anchor}`)
    }
    const marginPt = options.marginPt ?? 28
    if (!Number.isFinite(marginPt) || marginPt < 0 || marginPt > 400) {
      throw new PdfWatermarkError("invalidOptions", "Invalid anchor margin")
    }

    const minX = Math.min(pageWidthPt / 2, marginPt + boundHalfW)
    const maxX = Math.max(pageWidthPt / 2, pageWidthPt - marginPt - boundHalfW)
    const minY = Math.min(pageHeightPt / 2, marginPt + boundHalfH)
    const maxY = Math.max(pageHeightPt / 2, pageHeightPt - marginPt - boundHalfH)

    const centerXPt = anchor.endsWith("left")
      ? minX
      : anchor.endsWith("right")
        ? maxX
        : pageWidthPt / 2
    const centerYPt = anchor.startsWith("bottom")
      ? minY
      : anchor.startsWith("top")
        ? maxY
        : pageHeightPt / 2

    return [
      {
        centerXPt,
        centerYPt,
        widthPt: itemWidthPt,
        heightPt: itemHeightPt,
        rotationDeg: options.rotationDeg,
      },
    ]
  }

  // Tiled diagonal lattice rotated along watermark baseline around visual page center
  const gapXPt = options.gapXPt ?? 96
  const gapYPt = options.gapYPt ?? 88
  if (
    !Number.isFinite(gapXPt) ||
    !Number.isFinite(gapYPt) ||
    gapXPt < 8 ||
    gapXPt > 2_000 ||
    gapYPt < 8 ||
    gapYPt > 2_000
  ) {
    throw new PdfWatermarkError("invalidOptions", "Invalid tile spacing")
  }

  const stagger = options.stagger ?? true
  const stepP = itemWidthPt + gapXPt
  const stepQ = itemHeightPt + gapYPt
  const halfPageW = pageWidthPt / 2
  const halfPageH = pageHeightPt / 2

  const maxP = halfPageW * absCos + halfPageH * absSin + itemWidthPt / 2
  const maxQ = halfPageW * absSin + halfPageH * absCos + itemHeightPt / 2

  let rowHalfSpan = Math.ceil(maxQ / stepQ)
  let colHalfSpan = Math.ceil(maxP / stepP) + 1
  const estimatedGridCount = (rowHalfSpan * 2 + 1) * (colHalfSpan * 2 + 1)

  // Scale step cleanly if user configures dense tiling on huge poster pages to cap per-page operators
  let densityScale = 1
  if (estimatedGridCount > PDF_WATERMARK_LIMITS.maxTilesPerPage * 2) {
    densityScale = Math.sqrt(estimatedGridCount / PDF_WATERMARK_LIMITS.maxTilesPerPage)
    rowHalfSpan = Math.ceil(maxQ / (stepQ * densityScale))
    colHalfSpan = Math.ceil(maxP / (stepP * densityScale)) + 1
  }
  const effectiveStepP = stepP * densityScale
  const effectiveStepQ = stepQ * densityScale

  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const placements: VisualItemPlacement[] = []

  for (let r = -rowHalfSpan; r <= rowHalfSpan; r++) {
    const q = r * effectiveStepQ
    const staggerOffset = stagger && Math.abs(r) % 2 === 1 ? effectiveStepP / 2 : 0
    for (let c = -colHalfSpan; c <= colHalfSpan; c++) {
      const p = c * effectiveStepP + staggerOffset
      const cx = halfPageW + p * cos - q * sin
      const cy = halfPageH + p * sin + q * cos

      if (
        cx + boundHalfW < 0 ||
        cx - boundHalfW > pageWidthPt ||
        cy + boundHalfH < 0 ||
        cy - boundHalfH > pageHeightPt
      ) {
        continue
      }

      placements.push({
        centerXPt: cx,
        centerYPt: cy,
        widthPt: itemWidthPt,
        heightPt: itemHeightPt,
        rotationDeg: options.rotationDeg,
      })

      if (placements.length >= PDF_WATERMARK_LIMITS.maxTilesPerPage) {
        return placements
      }
    }
  }

  if (placements.length === 0) {
    placements.push({
      centerXPt: halfPageW,
      centerYPt: halfPageH,
      widthPt: itemWidthPt,
      heightPt: itemHeightPt,
      rotationDeg: options.rotationDeg,
    })
  }
  return placements
}

function isolatePageResourcesAndContents(page: PDFPage, pdfDoc: PDFDocument): void {
  const contents = page.node.Contents()
  if (contents instanceof PDFArray) {
    page.node.set(PDFName.of("Contents"), contents.clone(pdfDoc.context))
  }
  // Ensure page owns its own Resources dict (and XObject/ExtGState sub-dicts) so adding
  // watermark resources never leaks across un-selected sibling pages sharing an indirect dict.
  const directResources = page.node.get(PDFName.of("Resources"))
  const rawResources = directResources ?? page.node.getInheritableAttribute(PDFName.of("Resources"))
  if (rawResources) {
    const resolved = pdfDoc.context.lookupMaybe(rawResources, PDFDict)
    if (resolved) {
      const clonedResources =
        !directResources || directResources instanceof PDFRef
          ? resolved.clone(pdfDoc.context)
          : resolved
      for (const subKey of [PDFName.of("XObject"), PDFName.of("ExtGState")]) {
        const subEntry = clonedResources.get(subKey)
        if (subEntry instanceof PDFRef) {
          const resolvedSub = pdfDoc.context.lookupMaybe(subEntry, PDFDict)
          if (resolvedSub) {
            clonedResources.set(subKey, resolvedSub.clone(pdfDoc.context))
          }
        }
      }
      page.node.set(PDFName.of("Resources"), clonedResources)
    }
  }
}

/**
 * Map a visual item placement (in viewer points 0..visualWidthPt, 0..visualHeightPt)
 * to raw PDF page coordinates `(x0, y0, widthRaw, heightRaw, rotationRad)` honoring
 * CropBox offset `(box.x, box.y)`, intrinsic `/Rotate` (0/90/180/270), and `UserUnit`.
 */
function mapVisualPlacementToRawPdf(
  page: PDFPage,
  geo: PdfWatermarkPageGeometry,
  placement: VisualItemPlacement,
): { x0: number; y0: number; widthRaw: number; heightRaw: number; rotationRad: number } {
  const box = visiblePageBox(page)
  const cu = placement.centerXPt / geo.userUnit
  const cv = placement.centerYPt / geo.userUnit
  const w = placement.widthPt / geo.userUnit
  const h = placement.heightPt / geo.userUnit
  const thetaRad = (placement.rotationDeg * Math.PI) / 180

  const u0 = cu - (w / 2) * Math.cos(thetaRad) + (h / 2) * Math.sin(thetaRad)
  const v0 = cv - (w / 2) * Math.sin(thetaRad) - (h / 2) * Math.cos(thetaRad)

  if (geo.rotation === 90) {
    return {
      x0: box.x + box.width - v0,
      y0: box.y + u0,
      widthRaw: w,
      heightRaw: h,
      rotationRad: ((90 + placement.rotationDeg) * Math.PI) / 180,
    }
  }
  if (geo.rotation === 180) {
    return {
      x0: box.x + box.width - u0,
      y0: box.y + box.height - v0,
      widthRaw: w,
      heightRaw: h,
      rotationRad: ((180 + placement.rotationDeg) * Math.PI) / 180,
    }
  }
  if (geo.rotation === 270) {
    return {
      x0: box.x + v0,
      y0: box.y + box.height - u0,
      widthRaw: w,
      heightRaw: h,
      rotationRad: ((270 + placement.rotationDeg) * Math.PI) / 180,
    }
  }
  return {
    x0: box.x + u0,
    y0: box.y + v0,
    widthRaw: w,
    heightRaw: h,
    rotationRad: thetaRad,
  }
}

function drawSharedImagePlacementsOnPage(
  page: PDFPage,
  geo: PdfWatermarkPageGeometry,
  imageRef: PDFRef,
  gsRef: PDFRef,
  placements: readonly VisualItemPlacement[],
  prefix: string,
): void {
  if (placements.length === 0) return
  const box = visiblePageBox(page)
  const xObjName = page.node.newXObject(prefix, imageRef)
  const gsName = page.node.newExtGState(`${prefix}GS`, gsRef)

  const ops = [
    pushGraphicsState(),
    moveTo(box.x, box.y),
    lineTo(box.x + box.width, box.y),
    lineTo(box.x + box.width, box.y + box.height),
    lineTo(box.x, box.y + box.height),
    closePath(),
    clip(),
    endPath(),
    setGraphicsState(gsName),
  ]

  for (const item of placements) {
    const raw = mapVisualPlacementToRawPdf(page, geo, item)
    ops.push(
      pushGraphicsState(),
      translate(raw.x0, raw.y0),
      rotateRadians(raw.rotationRad),
      scale(raw.widthRaw, raw.heightRaw),
      drawObject(xObjName),
      popGraphicsState(),
    )
  }

  ops.push(popGraphicsState())
  page.pushOperators(...ops)
}

export async function applyPdfWatermark(
  bytes: Uint8Array,
  options: ApplyPdfWatermarkOptions,
  name = "document.pdf",
): Promise<ApplyPdfWatermarkResult> {
  const textLayer = options.textWatermark?.enabled ? options.textWatermark : undefined
  const stampLayer = options.imageStamp?.enabled ? options.imageStamp : undefined
  if (!textLayer && !stampLayer) {
    throw new PdfWatermarkError("invalidOptions", "At least one watermark or stamp layer must be enabled")
  }

  if (textLayer) {
    const trimmed = (textLayer.text ?? "").trim()
    if (!trimmed) {
      throw new PdfWatermarkError("emptyWatermarkText")
    }
    if (textLayer.text.length > PDF_WATERMARK_LIMITS.maxWatermarkTextLength) {
      throw new PdfWatermarkError("watermarkTextTooLong")
    }
    if (
      !Number.isFinite(textLayer.fontSizePt) ||
      textLayer.fontSizePt < 6 ||
      textLayer.fontSizePt > 200 ||
      !Number.isFinite(textLayer.opacity) ||
      textLayer.opacity < 0.01 ||
      textLayer.opacity > 1 ||
      !Number.isFinite(textLayer.rotationDeg) ||
      Math.abs(textLayer.rotationDeg) > 180
    ) {
      throw new PdfWatermarkError("invalidOptions", "Text watermark parameters out of range")
    }
    parseHexColorRgb(textLayer.color)
    if (!textLayer.pattern || !textLayer.pattern.pngBytes?.byteLength) {
      throw new PdfWatermarkError("canvasUnavailable", "Missing rasterized text pattern")
    }
  }

  let normalizedStamp: { pngBytes: Uint8Array<ArrayBuffer>; widthPt: number; heightPt: number } | undefined
  if (stampLayer) {
    if (!stampLayer.pngBytes || stampLayer.pngBytes.byteLength === 0) {
      throw new PdfWatermarkError("missingStampImage")
    }
    if (
      !Number.isFinite(stampLayer.widthPt) ||
      stampLayer.widthPt < 12 ||
      stampLayer.widthPt > 1_200 ||
      !Number.isFinite(stampLayer.opacity) ||
      stampLayer.opacity < 0.01 ||
      stampLayer.opacity > 1 ||
      !Number.isFinite(stampLayer.rotationDeg) ||
      Math.abs(stampLayer.rotationDeg) > 180
    ) {
      throw new PdfWatermarkError("invalidOptions", "Stamp watermark parameters out of range")
    }
    const decoded = decodePngToRgba(stampLayer.pngBytes)
    const sanitizedPng = encodeRgbaToPng(decoded.rgba, decoded.width, decoded.height, 4)
    const heightPt = (stampLayer.widthPt * decoded.height) / decoded.width
    normalizedStamp = {
      pngBytes: sanitizedPng,
      widthPt: stampLayer.widthPt,
      heightPt,
    }
  }

  const pdfDoc = await loadPdfDocumentChecked(bytes, name)
  const pages = pdfDoc.getPages()
  const totalPages = pages.length
  const targetPages = options.selectedPages?.length
    ? [...new Set(options.selectedPages)].sort((a, b) => a - b)
    : parseWatermarkPageSelection(options.selection ?? "", totalPages)

  if (targetPages.length === 0) {
    throw new PdfWatermarkError("invalidPageRange")
  }
  for (const p of targetPages) {
    if (!Number.isInteger(p) || p < 1 || p > totalPages) {
      throw new PdfWatermarkError("pageOutOfRange", `${p} (1-${totalPages})`)
    }
  }

  // Embed each watermark/stamp image EXACTLY ONCE per PDFDocument so all pages share 1 XObject ref!
  let embeddedWatermarkXObjects = 0
  let sharedTextImageRef: PDFRef | undefined
  let sharedTextGsRef: PDFRef | undefined
  if (textLayer?.pattern) {
    const embeddedTextImg = await pdfDoc.embedPng(textLayer.pattern.pngBytes)
    sharedTextImageRef = embeddedTextImg.ref
    sharedTextGsRef = pdfDoc.context.register(
      pdfDoc.context.obj({
        Type: "ExtGState",
        ca: textLayer.opacity,
        CA: textLayer.opacity,
      }),
    )
    embeddedWatermarkXObjects += 1
  }

  let sharedStampImageRef: PDFRef | undefined
  let sharedStampGsRef: PDFRef | undefined
  if (stampLayer && normalizedStamp) {
    const embeddedStampImg = await pdfDoc.embedPng(normalizedStamp.pngBytes)
    sharedStampImageRef = embeddedStampImg.ref
    sharedStampGsRef = pdfDoc.context.register(
      pdfDoc.context.obj({
        Type: "ExtGState",
        ca: stampLayer.opacity,
        CA: stampLayer.opacity,
      }),
    )
    embeddedWatermarkXObjects += 1
  }

  let totalPlacementsDrawn = 0
  for (let idx = 0; idx < targetPages.length; idx++) {
    const pageNum = targetPages[idx]
    const page = pages[pageNum - 1]
    const geo = extractPageGeometry(page, pageNum)
    isolatePageResourcesAndContents(page, pdfDoc)

    if (textLayer?.pattern && sharedTextImageRef && sharedTextGsRef) {
      const placements = computeWatermarkPlacementsForPage(
        geo.widthPt,
        geo.heightPt,
        textLayer.pattern.widthPt,
        textLayer.pattern.heightPt,
        {
          layout: textLayer.layout,
          rotationDeg: textLayer.rotationDeg,
          gapXPt: textLayer.gapXPt,
          gapYPt: textLayer.gapYPt,
          stagger: textLayer.stagger,
          anchor: textLayer.anchor,
          marginPt: textLayer.marginPt,
        },
      )
      drawSharedImagePlacementsOnPage(
        page,
        geo,
        sharedTextImageRef,
        sharedTextGsRef,
        placements,
        "WmTxt",
      )
      totalPlacementsDrawn += placements.length
    }

    if (stampLayer && normalizedStamp && sharedStampImageRef && sharedStampGsRef) {
      const placements = computeWatermarkPlacementsForPage(
        geo.widthPt,
        geo.heightPt,
        normalizedStamp.widthPt,
        normalizedStamp.heightPt,
        {
          layout: stampLayer.layout,
          rotationDeg: stampLayer.rotationDeg,
          gapXPt: stampLayer.gapXPt,
          gapYPt: stampLayer.gapYPt,
          stagger: stampLayer.stagger,
          anchor: stampLayer.anchor,
          marginPt: stampLayer.marginPt,
        },
      )
      drawSharedImagePlacementsOnPage(
        page,
        geo,
        sharedStampImageRef,
        sharedStampGsRef,
        placements,
        "WmStp",
      )
      totalPlacementsDrawn += placements.length
    }

    options.onProgress?.(idx + 1, targetPages.length)
  }

  applyMetadataPolicyToDocument(pdfDoc, options.metadataPolicy)

  const saved = await pdfDoc.save({
    useObjectStreams: true,
    updateFieldAppearances: false,
  })
  if (saved.byteLength > PDF_WATERMARK_LIMITS.outputBytes) {
    throw new PdfWatermarkError("outputTooLarge")
  }
  const output = new Uint8Array(saved.byteLength)
  output.set(saved)

  const metadata = inspectPdfMetadataFromDoc(pdfDoc)
  return {
    bytes: output,
    pageCount: totalPages,
    targetPages,
    embeddedWatermarkXObjects,
    totalPlacementsDrawn,
    metadata,
  }
}

// ============================================================================
// Multi-Page Straddle Seal (骑缝章) Planner & Slicer
// ============================================================================

export function planStraddleSealPlacements(
  allPages: readonly Pick<PdfWatermarkPageGeometry, "pageNumber" | "widthPt" | "heightPt">[],
  targetPageNumbers: readonly number[],
  sealWidthPx: number,
  sealHeightPx: number,
  options: {
    edge: StraddleSealEdge
    verticalPositionRatio: number
    sealSizePt: number
    edgeInsetPt?: number
    singlePageMode?: SinglePageSealMode
  },
): StraddleSealPagePlacement[] {
  if (!targetPageNumbers.length || targetPageNumbers.length > PDF_WATERMARK_LIMITS.maxPages) {
    throw new PdfWatermarkError("invalidPageRange")
  }
  if (sealWidthPx < 1 || sealHeightPx < 1) {
    throw new PdfWatermarkError("invalidStampImage")
  }
  const { edge, verticalPositionRatio, sealSizePt } = options
  const edgeInsetPt = options.edgeInsetPt ?? 0
  const singlePageMode = options.singlePageMode ?? "full"

  if (
    (edge !== "right" && edge !== "left") ||
    !Number.isFinite(verticalPositionRatio) ||
    verticalPositionRatio < 0.05 ||
    verticalPositionRatio > 0.95 ||
    !Number.isFinite(sealSizePt) ||
    sealSizePt < 24 ||
    sealSizePt > 360 ||
    !Number.isFinite(edgeInsetPt) ||
    edgeInsetPt < 0 ||
    edgeInsetPt > 36 ||
    (singlePageMode !== "full" && singlePageMode !== "half")
  ) {
    throw new PdfWatermarkError("invalidOptions", "Straddle seal geometry options")
  }

  const byPage = new Map(allPages.map((p) => [p.pageNumber, p]))
  const aspectRatio = sealHeightPx / sealWidthPx
  const sliceCount = targetPageNumbers.length

  return targetPageNumbers.map((pageNumber, sliceIndex) => {
    const geo = byPage.get(pageNumber)
    if (!geo) {
      throw new PdfWatermarkError("pageOutOfRange", String(pageNumber))
    }

    const availableWidth = Math.max(8, geo.widthPt - edgeInsetPt)
    const availableHeight = Math.max(8, geo.heightPt)

    // Fit full seal within page height & width bounds cleanly
    let fullSealWidthPt = sealSizePt
    let fullSealHeightPt = fullSealWidthPt * aspectRatio
    if (fullSealHeightPt > availableHeight * 0.92) {
      const scaleDown = (availableHeight * 0.92) / fullSealHeightPt
      fullSealWidthPt *= scaleDown
      fullSealHeightPt *= scaleDown
    }

    let normXStart: number
    let normXEnd: number
    let sliceWidthPt: number
    let singlePageAppliedMode: SinglePageSealMode | undefined

    if (sliceCount === 1) {
      singlePageAppliedMode = singlePageMode
      if (singlePageMode === "half") {
        // Right edge shows left half of seal flush to right edge; left edge shows right half flush to left edge
        normXStart = edge === "right" ? 0 : 0.5
        normXEnd = edge === "right" ? 0.5 : 1
        sliceWidthPt = Math.min(availableWidth, fullSealWidthPt / 2)
      } else {
        if (fullSealWidthPt > availableWidth) {
          const scaleDown = availableWidth / fullSealWidthPt
          fullSealWidthPt *= scaleDown
          fullSealHeightPt *= scaleDown
        }
        normXStart = 0
        normXEnd = 1
        sliceWidthPt = fullSealWidthPt
      }
    } else {
      normXStart = sliceIndex / sliceCount
      normXEnd = (sliceIndex + 1) / sliceCount
      const rawSliceWidth = fullSealWidthPt / sliceCount
      if (rawSliceWidth > availableWidth) {
        const scaleDown = availableWidth / rawSliceWidth
        fullSealWidthPt *= scaleDown
        fullSealHeightPt *= scaleDown
      }
      sliceWidthPt = fullSealWidthPt / sliceCount
    }

    const visualXPt =
      edge === "right" ? geo.widthPt - edgeInsetPt - sliceWidthPt : edgeInsetPt

    // verticalPositionRatio is measured from top of page (0 = top, 1 = bottom)
    const desiredCenterFromBottom = geo.heightPt * (1 - verticalPositionRatio)
    const minCenter = Math.min(geo.heightPt / 2, fullSealHeightPt / 2)
    const maxCenter = Math.max(geo.heightPt / 2, geo.heightPt - fullSealHeightPt / 2)
    const clampedCenterY = Math.max(minCenter, Math.min(maxCenter, desiredCenterFromBottom))
    const visualYPt = clampedCenterY - fullSealHeightPt / 2

    return {
      pageNumber,
      sliceIndex,
      sliceCount,
      normXStart,
      normXEnd,
      visualXPt,
      visualYPt,
      sliceWidthPt,
      sliceHeightPt: fullSealHeightPt,
      fullSealWidthPt,
      fullSealHeightPt,
      edge,
      singlePageAppliedMode,
    }
  })
}

export async function applyPdfStraddleSeal(
  bytes: Uint8Array,
  options: StraddleSealOptions,
  name = "document.pdf",
): Promise<ApplyStraddleSealResult> {
  if (!options.sealPngBytes || options.sealPngBytes.byteLength === 0) {
    throw new PdfWatermarkError("missingStampImage")
  }
  if (!Number.isFinite(options.opacity) || options.opacity < 0.05 || options.opacity > 1) {
    throw new PdfWatermarkError("invalidOptions", "Invalid straddle seal opacity")
  }

  const decodedSeal = decodePngToRgba(options.sealPngBytes)
  const pdfDoc = await loadPdfDocumentChecked(bytes, name)
  const pdfPages = pdfDoc.getPages()
  const totalPages = pdfPages.length
  const geometries = pdfPages.map((p, idx) => extractPageGeometry(p, idx + 1))

  const targetPages = options.targetPages?.length
    ? options.targetPages
    : parseWatermarkPageSelection(options.selection ?? "", totalPages, { deduplicate: false })

  const placements = planStraddleSealPlacements(
    geometries,
    targetPages,
    decodedSeal.width,
    decodedSeal.height,
    {
      edge: options.edge,
      verticalPositionRatio: options.verticalPositionRatio,
      sealSizePt: options.sealSizePt,
      edgeInsetPt: options.edgeInsetPt,
      singlePageMode: options.singlePageMode,
    },
  )

  const sharedGsRef = pdfDoc.context.register(
    pdfDoc.context.obj({
      Type: "ExtGState",
      ca: options.opacity,
      CA: options.opacity,
    }),
  )

  // Cache slice XObjects by exact normalized span key in case duplicate page numbers exist
  const sliceRefCache = new Map<string, PDFRef>()

  for (let i = 0; i < placements.length; i++) {
    const placement = placements[i]
    const spanKey = `${placement.normXStart.toFixed(8)}:${placement.normXEnd.toFixed(8)}`
    let sliceImageRef = sliceRefCache.get(spanKey)
    if (!sliceImageRef) {
      const slicedRgba = sliceRgbaHorizontalSpan(
        decodedSeal,
        placement.normXStart,
        placement.normXEnd,
      )
      const slicePng = encodeRgbaToPng(slicedRgba.rgba, slicedRgba.width, slicedRgba.height, 4)
      const embeddedSlice = await pdfDoc.embedPng(slicePng)
      sliceImageRef = embeddedSlice.ref
      sliceRefCache.set(spanKey, sliceImageRef)
    }

    const page = pdfPages[placement.pageNumber - 1]
    const geo = geometries[placement.pageNumber - 1]
    isolatePageResourcesAndContents(page, pdfDoc)

    drawSharedImagePlacementsOnPage(
      page,
      geo,
      sliceImageRef,
      sharedGsRef,
      [
        {
          centerXPt: placement.visualXPt + placement.sliceWidthPt / 2,
          centerYPt: placement.visualYPt + placement.sliceHeightPt / 2,
          widthPt: placement.sliceWidthPt,
          heightPt: placement.sliceHeightPt,
          rotationDeg: 0,
        },
      ],
      `SealS${i}`,
    )

    options.onProgress?.(i + 1, placements.length)
  }

  applyMetadataPolicyToDocument(pdfDoc, options.metadataPolicy)

  const saved = await pdfDoc.save({
    useObjectStreams: true,
    updateFieldAppearances: false,
  })
  if (saved.byteLength > PDF_WATERMARK_LIMITS.outputBytes) {
    throw new PdfWatermarkError("outputTooLarge")
  }
  const output = new Uint8Array(saved.byteLength)
  output.set(saved)

  return {
    bytes: output,
    pageCount: totalPages,
    placements,
    metadata: inspectPdfMetadataFromDoc(pdfDoc),
  }
}

// ============================================================================
// Anti-Removal Flatten Mode Budget Planner & Bitmap-PDF Assembler
// ============================================================================

export function planFlattenPdfBudget(
  pages: readonly Pick<PdfWatermarkPageGeometry, "pageNumber" | "widthPt" | "heightPt">[],
  options: FlattenBudgetOptions,
  strict = true,
): FlattenBudgetPlan {
  if (!pages.length) {
    throw new PdfWatermarkError("pageLimit", "0")
  }
  if (!Number.isFinite(options.dpi) || options.dpi < 36 || options.dpi > 600) {
    throw new PdfWatermarkError("invalidOptions", "Invalid flatten DPI")
  }

  const maxFlattenPages = options.maxFlattenPages ?? PDF_WATERMARK_LIMITS.maxFlattenPages
  const maxCanvasEdge = options.maxCanvasEdge ?? PDF_WATERMARK_LIMITS.maxCanvasEdge
  const maxPagePixels = options.maxPagePixels ?? PDF_WATERMARK_LIMITS.maxPagePixels
  const maxTotalPixels = options.maxTotalPixels ?? PDF_WATERMARK_LIMITS.maxTotalFlattenPixels

  if (
    maxFlattenPages < 1 ||
    maxCanvasEdge < 64 ||
    maxPagePixels < 1_024 ||
    maxTotalPixels < 1_024
  ) {
    throw new PdfWatermarkError("invalidOptions", "Invalid flatten safety limits")
  }

  const exceedsPageCount = pages.length > maxFlattenPages
  if (exceedsPageCount && strict) {
    throw new PdfWatermarkError("flattenPageLimit", `${pages.length} > ${maxFlattenPages}`)
  }

  const baseScale = options.dpi / 72
  let naturalTotalPixels = 0
  let exceedsSinglePage = false
  let minSinglePageFactor = 1

  for (const p of pages) {
    const natW = Math.max(1, Math.ceil(p.widthPt * baseScale))
    const natH = Math.max(1, Math.ceil(p.heightPt * baseScale))
    const natPixels = natW * natH
    naturalTotalPixels += natPixels

    if (natW > maxCanvasEdge || natH > maxCanvasEdge || natPixels > maxPagePixels) {
      exceedsSinglePage = true
      const factor = Math.min(
        maxCanvasEdge / natW,
        maxCanvasEdge / natH,
        Math.sqrt(maxPagePixels / natPixels),
      )
      minSinglePageFactor = Math.min(minSinglePageFactor, factor)
    }
  }

  const exceedsTotalPixels = naturalTotalPixels > maxTotalPixels
  const exceedsBudget = exceedsPageCount || exceedsSinglePage || exceedsTotalPixels

  let recommendedScaleFactor = 1
  if (exceedsSinglePage || exceedsTotalPixels) {
    const totalFactor = exceedsTotalPixels
      ? Math.sqrt(maxTotalPixels / naturalTotalPixels)
      : 1
    recommendedScaleFactor = Math.max(0.01, Math.min(1, minSinglePageFactor, totalFactor) * 0.995)
  }

  const computePlans = (factor: number): { list: FlattenPageRenderPlan[]; sumPixels: number } => {
    let sumPixels = 0
    const list = pages.map((p) => {
      const effectiveScale = baseScale * factor
      const widthPx =
        factor < 1
          ? Math.max(1, Math.floor(p.widthPt * effectiveScale))
          : Math.max(1, Math.ceil(p.widthPt * effectiveScale))
      const heightPx =
        factor < 1
          ? Math.max(1, Math.floor(p.heightPt * effectiveScale))
          : Math.max(1, Math.ceil(p.heightPt * effectiveScale))
      sumPixels += widthPx * heightPx
      return {
        pageNumber: p.pageNumber,
        widthPt: p.widthPt,
        heightPt: p.heightPt,
        widthPx,
        heightPx,
        scale: effectiveScale,
        effectiveDpi: Math.max(1, Math.round(effectiveScale * 72)),
        downscaled: factor < 1,
      }
    })
    return { list, sumPixels }
  }

  if ((exceedsSinglePage || exceedsTotalPixels) && !options.allowDownscale) {
    if (strict) {
      if (exceedsSinglePage) {
        throw new PdfWatermarkError("flattenDimensionLimit")
      }
      throw new PdfWatermarkError("flattenPixelBudgetLimit")
    }
    const unscaled = computePlans(1)
    return {
      dpi: options.dpi,
      effectiveDpi: Math.round(options.dpi),
      recommendedDpi: Math.max(18, Math.round(options.dpi * recommendedScaleFactor)),
      scaleFactor: 1,
      recommendedScaleFactor,
      totalPixels: unscaled.sumPixels,
      naturalTotalPixels,
      maxFlattenPages,
      maxCanvasEdge,
      maxPagePixels,
      maxTotalPixels,
      exceedsPageCount,
      exceedsSinglePage,
      exceedsTotalPixels,
      exceedsBudget,
      downscaled: false,
      pages: unscaled.list,
    }
  }

  let appliedFactor = exceedsSinglePage || exceedsTotalPixels ? recommendedScaleFactor : 1
  let candidate = computePlans(appliedFactor)
  for (
    let step = 0;
    step < 12 &&
    (candidate.sumPixels > maxTotalPixels ||
      candidate.list.some(
        (item) =>
          item.widthPx > maxCanvasEdge ||
          item.heightPx > maxCanvasEdge ||
          item.widthPx * item.heightPx > maxPagePixels,
      ));
    step++
  ) {
    appliedFactor *= 0.95
    candidate = computePlans(appliedFactor)
  }

  return {
    dpi: options.dpi,
    effectiveDpi: Math.max(1, Math.round(options.dpi * appliedFactor)),
    recommendedDpi: Math.max(18, Math.round(options.dpi * recommendedScaleFactor)),
    scaleFactor: appliedFactor,
    recommendedScaleFactor,
    totalPixels: candidate.sumPixels,
    naturalTotalPixels,
    maxFlattenPages,
    maxCanvasEdge,
    maxPagePixels,
    maxTotalPixels,
    exceedsPageCount,
    exceedsSinglePage,
    exceedsTotalPixels,
    exceedsBudget,
    downscaled: appliedFactor < 1,
    pages: candidate.list,
  }
}

function copyPreservedMetadataToDoc(sourceDoc: PDFDocument, destDoc: PDFDocument): void {
  const copier = PDFObjectCopier.for(sourceDoc.context, destDoc.context)

  const infoRefOrObj = sourceDoc.context.trailerInfo.Info
  if (infoRefOrObj) {
    const copiedInfo = copier.copy(infoRefOrObj)
    if (copiedInfo instanceof PDFRef) {
      destDoc.context.trailerInfo.Info = copiedInfo
    } else if (copiedInfo instanceof PDFDict) {
      destDoc.context.trailerInfo.Info = destDoc.context.register(copiedInfo)
    }
  }

  const catalogMeta = sourceDoc.catalog.get(PDFName.of("Metadata"))
  if (catalogMeta) {
    destDoc.catalog.set(PDFName.of("Metadata"), copier.copy(catalogMeta))
  }

  const pieceInfo = sourceDoc.catalog.get(PDFName.of("PieceInfo"))
  if (pieceInfo) {
    destDoc.catalog.set(PDFName.of("PieceInfo"), copier.copy(pieceInfo))
  }
}

export async function assembleFlattenedBitmapPdf(
  renderedPages: readonly FlattenedPageImageInput[],
  metadataPolicy?: PdfMetadataPolicy,
  onProgress?: (completed: number, total: number) => void,
  sourcePdfBytes?: Uint8Array,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; pageCount: number; metadata: PdfMetadataInspection }> {
  if (!renderedPages.length || renderedPages.length > PDF_WATERMARK_LIMITS.maxFlattenPages) {
    throw new PdfWatermarkError("flattenPageLimit")
  }

  let cumulativeInputBytes = 0
  for (const item of renderedPages) {
    cumulativeInputBytes += item.imageBytes.byteLength
    if (cumulativeInputBytes > PDF_WATERMARK_LIMITS.outputBytes) {
      throw new PdfWatermarkError("outputTooLarge")
    }
  }

  const outDoc = await PDFDocument.create({ updateMetadata: false })
  for (let i = 0; i < renderedPages.length; i++) {
    const item = renderedPages[i]
    const page = outDoc.addPage([item.widthPt, item.heightPt])
    const embedded =
      item.format === "png"
        ? await outDoc.embedPng(item.imageBytes)
        : await outDoc.embedJpg(item.imageBytes)
    page.drawImage(embedded, {
      x: 0,
      y: 0,
      width: item.widthPt,
      height: item.heightPt,
    })
    onProgress?.(i + 1, renderedPages.length)
  }

  if (metadataPolicy?.mode === "custom") {
    applyMetadataPolicyToDocument(outDoc, metadataPolicy)
  } else if (metadataPolicy?.mode === "keep") {
    if (sourcePdfBytes && sourcePdfBytes.byteLength > 0) {
      const sourceDoc = await PDFDocument.load(sourcePdfBytes, {
        updateMetadata: false,
        throwOnInvalidObject: false,
      })
      copyPreservedMetadataToDoc(sourceDoc, outDoc)
    }
  } else {
    applyMetadataPolicyToDocument(outDoc, { mode: "stripAll" })
  }

  const saved = await outDoc.save({
    useObjectStreams: true,
    updateFieldAppearances: false,
  })
  if (saved.byteLength > PDF_WATERMARK_LIMITS.outputBytes) {
    throw new PdfWatermarkError("outputTooLarge")
  }
  const output = new Uint8Array(saved.byteLength)
  output.set(saved)

  return {
    bytes: output,
    pageCount: renderedPages.length,
    metadata: inspectPdfMetadataFromDoc(outDoc),
  }
}

// ============================================================================
// Built-in Sample Generators (4-Page Contract PDF w/ Info + XMP & Test Seal PNG)
// ============================================================================

/**
 * Pure-TS anti-aliased transparent circular test seal PNG generator (`240 × 240 px`).
 * Works identically in Node/Vitest and Browser Workers without needing DOM fonts.
 */
export function createSampleSealPngBytes(sizePx = 240): Uint8Array<ArrayBuffer> {
  const size = Math.max(64, Math.min(512, Math.round(sizePx)))
  const rgba = new Uint8Array(size * size * 4)
  const cx = (size - 1) / 2
  const cy = (size - 1) / 2
  const outerR = size * 0.455
  const outerThick = size * 0.042
  const innerR = size * 0.382
  const innerThick = size * 0.012
  const starOuterR = size * 0.145
  const starInnerR = starOuterR * 0.381966

  // Precompute 5-pointed central star polygon vertices
  const starPts: Array<{ x: number; y: number }> = []
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5
    const r = i % 2 === 0 ? starOuterR : starInnerR
    starPts.push({ x: cx + Math.cos(angle) * r, y: cy + Math.sin(angle) * r })
  }

  const pointInStar = (px: number, py: number): boolean => {
    let inside = false
    for (let i = 0, j = starPts.length - 1; i < starPts.length; j = i++) {
      const xi = starPts[i].x
      const yi = starPts[i].y
      const xj = starPts[j].x
      const yj = starPts[j].y
      const intersect =
        yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi
      if (intersect) inside = !inside
    }
    return inside
  }

  // Vermilion seal ink (#c81e1e)
  const inkR = 200
  const inkG = 30
  const inkB = 30

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx
      const dy = y - cy
      const dist = Math.hypot(dx, dy)
      let alpha = 0

      // Outer bold ring
      const outerEdgeDist = Math.abs(dist - outerR) - outerThick / 2
      if (outerEdgeDist < 1) {
        alpha = Math.max(alpha, Math.min(1, 0.5 - outerEdgeDist))
      }

      // Inner fine ring
      const innerEdgeDist = Math.abs(dist - innerR) - innerThick / 2
      if (innerEdgeDist < 1) {
        alpha = Math.max(alpha, Math.min(1, 0.5 - innerEdgeDist))
      }

      // Decorative arc dashes simulating circular seal inscription along upper/lower arc
      const ringMidDist = Math.abs(dist - size * 0.285)
      if (ringMidDist < size * 0.032) {
        const theta = Math.atan2(dy, dx)
        const upperArc = theta < -0.22 && theta > -Math.PI + 0.22
        const lowerArc = theta > 0.45 && theta < Math.PI - 0.45
        if (upperArc || lowerArc) {
          const spoke = Math.sin(theta * 18)
          if (spoke > -0.15) {
            const bandFade = 1 - ringMidDist / (size * 0.032)
            alpha = Math.max(alpha, Math.min(0.92, bandFade * 1.35))
          }
        }
      }

      // Central 5-pointed star (4x supersampled anti-aliasing near center)
      if (dist <= starOuterR + 2) {
        let hits = 0
        for (const sy of [-0.25, 0.25]) {
          for (const sx of [-0.25, 0.25]) {
            if (pointInStar(x + sx, y + sy)) hits += 1
          }
        }
        if (hits > 0) {
          alpha = Math.max(alpha, hits / 4)
        }
      }

      if (alpha > 0.01) {
        const idx = (y * size + x) * 4
        rgba[idx] = inkR
        rgba[idx + 1] = inkG
        rgba[idx + 2] = inkB
        rgba[idx + 3] = Math.round(Math.min(1, alpha) * 242)
      }
    }
  }

  return encodeRgbaToPng(rgba, size, size, 4)
}

/**
 * Create a realistic 4-page A4 sample contract PDF complete with Document Info fields,
 * a custom hidden Info key (`Company`), AND a Catalog `/Metadata` XMP XML stream
 * so users can immediately test Watermark, 4-slice Straddle Seal, and Metadata Cleaning!
 */
export async function createPdfWatermarkSampleContract(): Promise<Uint8Array<ArrayBuffer>> {
  const pdfDoc = await PDFDocument.create({ updateMetadata: false })
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold)
  const fontBody = await pdfDoc.embedFont(StandardFonts.Helvetica)

  const pageWidth = 595.28
  const pageHeight = 841.89
  const sectionTitles = [
    "SECTION 1. SCOPE OF TECHNICAL SERVICES & DELIVERABLES",
    "SECTION 2. DATA SECURITY, CONFIDENTIALITY & PRIVACY",
    "SECTION 3. ACCEPTANCE CRITERIA & MILESTONE SCHEDULE",
    "SECTION 4. SIGNATURES, SEAL VERIFICATION & EFFECTIVE DATE",
  ]

  for (let i = 0; i < 4; i++) {
    const page = pdfDoc.addPage([pageWidth, pageHeight])

    // Top contract header bar
    page.drawRectangle({
      x: 48,
      y: pageHeight - 92,
      width: pageWidth - 96,
      height: 44,
      color: rgb(0.11, 0.26, 0.22),
    })
    page.drawText("TECHNICAL SERVICE AGREEMENT (SAMPLE CONTRACT)", {
      x: 64,
      y: pageHeight - 68,
      size: 13,
      font: fontBold,
      color: rgb(1, 1, 1),
    })
    page.drawText(`Contract No: TSA-2026-0089  |  Page ${i + 1} of 4`, {
      x: 64,
      y: pageHeight - 83,
      size: 9,
      font: fontBody,
      color: rgb(0.82, 0.92, 0.88),
    })

    // Section heading
    page.drawText(sectionTitles[i], {
      x: 48,
      y: pageHeight - 134,
      size: 13,
      font: fontBold,
      color: rgb(0.12, 0.16, 0.14),
    })

    // Simulated contract clauses
    for (let clause = 0; clause < 5; clause++) {
      const topY = pageHeight - 172 - clause * 112
      page.drawRectangle({
        x: 48,
        y: topY - 76,
        width: pageWidth - 96,
        height: 86,
        color: rgb(0.965, 0.972, 0.965),
        borderColor: rgb(0.82, 0.85, 0.83),
        borderWidth: 0.75,
      })
      page.drawText(`Clause ${i + 1}.${clause + 1}  Standard Demonstration Provision`, {
        x: 62,
        y: topY - 14,
        size: 10.5,
        font: fontBold,
        color: rgb(0.18, 0.24, 0.21),
      })
      page.drawText(
        "All PDF watermarking, multi-page straddle-seal slicing, and XMP/Info metadata",
        { x: 62, y: topY - 34, size: 9.5, font: fontBody, color: rgb(0.28, 0.31, 0.3) },
      )
      page.drawText(
        "sanitization run 100% locally inside your browser without uploading any files.",
        { x: 62, y: topY - 50, size: 9.5, font: fontBody, color: rgb(0.28, 0.31, 0.3) },
      )
      page.drawText(
        "Inspect the right edge in Straddle Seal mode or check hidden metadata in Tab 3.",
        { x: 62, y: topY - 66, size: 9.5, font: fontBody, color: rgb(0.38, 0.42, 0.4) },
      )
    }

    // Signature block on final page
    if (i === 3) {
      page.drawRectangle({
        x: 48,
        y: 96,
        width: 230,
        height: 92,
        borderColor: rgb(0.65, 0.7, 0.67),
        borderWidth: 1,
      })
      page.drawText("Party A (Client Seal / Signature):", {
        x: 60,
        y: 168,
        size: 10,
        font: fontBold,
        color: rgb(0.2, 0.22, 0.2),
      })
      page.drawText("Date: 2026-11-11", {
        x: 60,
        y: 112,
        size: 9,
        font: fontBody,
        color: rgb(0.35, 0.38, 0.36),
      })

      page.drawRectangle({
        x: 317,
        y: 96,
        width: 230,
        height: 92,
        borderColor: rgb(0.65, 0.7, 0.67),
        borderWidth: 1,
      })
      page.drawText("Party B (Provider Seal / Signature):", {
        x: 329,
        y: 168,
        size: 10,
        font: fontBold,
        color: rgb(0.2, 0.22, 0.2),
      })
      page.drawText("Date: 2026-11-11", {
        x: 329,
        y: 112,
        size: 9,
        font: fontBody,
        color: rgb(0.35, 0.38, 0.36),
      })
    }

    // Footer
    page.drawText(`CONFIDENTIAL DRAFT  ·  PAGE ${i + 1} / 4`, {
      x: 48,
      y: 42,
      size: 8.5,
      font: fontBody,
      color: rgb(0.45, 0.48, 0.46),
    })
  }

  // Populate Document Info dictionary + custom internal key to showcase Metadata Cleaner
  pdfDoc.setTitle("Technical Service Agreement (Sample Draft)")
  pdfDoc.setAuthor("Zhang San <zhangsan@internal-demo.example>")
  pdfDoc.setSubject("Enterprise Procurement Contract - Confidential")
  pdfDoc.setKeywords(["contract", "sample", "confidential", "2026"])
  pdfDoc.setCreator("Internal Office Suite v12.4 (Workstation-PC09)")
  pdfDoc.setProducer("Demo Enterprise PDF Generator 3.1")
  pdfDoc.setCreationDate(new Date("2026-11-01T09:30:00.000Z"))
  pdfDoc.setModificationDate(new Date("2026-11-10T16:45:00.000Z"))

  const infoRef = pdfDoc.context.trailerInfo.Info
  const infoDict = infoRef ? pdfDoc.context.lookupMaybe(infoRef, PDFDict) : undefined
  infoDict?.set(
    PDFName.of("Company"),
    PDFHexString.fromText("Internal Demo Corp · Dept-Legal"),
  )

  // Attach a genuine Catalog /Metadata XMP XML stream
  const xmpXml = [
    '<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    '  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '    <rdf:Description rdf:about=""',
    '      xmlns:dc="http://purl.org/dc/elements/1.1/"',
    '      xmlns:xmp="http://ns.adobe.com/xap/1.0/"',
    '      xmlns:pdf="http://ns.adobe.com/pdf/1.3/">',
    "      <xmp:CreatorTool>Internal Office Suite v12.4 (Workstation-PC09)</xmp:CreatorTool>",
    "      <pdf:Producer>Demo Enterprise PDF Generator 3.1</pdf:Producer>",
    "      <dc:creator><rdf:Seq><rdf:li>Zhang San (zhangsan@internal-demo.example)</rdf:li></rdf:Seq></dc:creator>",
    "    </rdf:Description>",
    "  </rdf:RDF>",
    "</x:xmpmeta>",
    '<?xpacket end="w"?>',
  ].join("\n")
  const encodedXmp = new TextEncoder().encode(xmpXml)
  const xmpBytes = new Uint8Array(encodedXmp.byteLength)
  xmpBytes.set(encodedXmp)
  const xmpStream = pdfDoc.context.stream(xmpBytes, {
    Type: "Metadata",
    Subtype: "XML",
    Length: xmpBytes.byteLength,
  })
  const xmpRef = pdfDoc.context.register(xmpStream)
  pdfDoc.catalog.set(PDFName.of("Metadata"), xmpRef)

  const saved = await pdfDoc.save({ useObjectStreams: true, updateFieldAppearances: false })
  const out = new Uint8Array(saved.byteLength)
  out.set(saved)
  return out
}

// ============================================================================
// High-DPI Text Pattern Canvas Rasterization (OffscreenCanvas + Fallback)
// ============================================================================

export const PDF_WATERMARK_WORKER_ERROR_PREFIX = "PDFWM_ERR:"

export const PDF_WATERMARK_DEFAULT_FONT_FAMILY =
  '"PingFang SC", "Microsoft YaHei", "Hiragino Sans GB", "Noto Sans SC", "WenQuanYi Micro Hei", system-ui, -apple-system, sans-serif'

export interface RasterizeTextPatternOptions {
  text: string
  fontSizePt: number
  color: string
  bold?: boolean
  dpi: number
  fontFamily?: string
}

export interface Canvas2DLike {
  width: number
  height: number
  getContext(contextId: "2d"): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
}

export async function rasterizeTextPatternOnCanvas<TCanvas extends Canvas2DLike>(
  options: RasterizeTextPatternOptions,
  createCanvas: (width: number, height: number) => TCanvas,
  encodePng: (canvas: TCanvas) => Promise<Uint8Array<ArrayBuffer>>,
): Promise<RasterizedWatermarkPattern> {
  const rawText = options.text ?? ""
  if (!rawText.trim()) {
    throw new PdfWatermarkError("emptyWatermarkText")
  }
  if (rawText.length > PDF_WATERMARK_LIMITS.maxWatermarkTextLength) {
    throw new PdfWatermarkError("watermarkTextTooLong")
  }
  if (
    !Number.isFinite(options.fontSizePt) ||
    options.fontSizePt < 6 ||
    options.fontSizePt > 200 ||
    !Number.isFinite(options.dpi) ||
    options.dpi < 36 ||
    options.dpi > 600
  ) {
    throw new PdfWatermarkError("invalidOptions", "Text watermark rasterization options")
  }
  const { hex } = parseHexColorRgb(options.color)

  const lines = rawText.replace(/\r\n/g, "\n").split("\n")
  const pxPerPt = options.dpi / 72
  const fontSizePx = options.fontSizePt * pxPerPt
  const weight = options.bold ? "700" : "500"
  const family = options.fontFamily?.trim() || PDF_WATERMARK_DEFAULT_FONT_FAMILY
  const fontCss = `${weight} ${fontSizePx}px ${family}`

  const measureCanvas = createCanvas(1, 1)
  const measureCtx = measureCanvas.getContext("2d")
  if (!measureCtx) {
    throw new PdfWatermarkError("canvasUnavailable")
  }
  measureCtx.font = fontCss

  let maxWidthPx = 0
  let maxAscent = fontSizePx * 0.85
  let maxDescent = fontSizePx * 0.2

  for (const line of lines) {
    const sample = line.length > 0 ? line : " "
    const m = measureCtx.measureText(sample)
    const ascent =
      typeof m.actualBoundingBoxAscent === "number" && m.actualBoundingBoxAscent > 0
        ? m.actualBoundingBoxAscent
        : fontSizePx * 0.85
    const descent =
      typeof m.actualBoundingBoxDescent === "number" && m.actualBoundingBoxDescent > 0
        ? m.actualBoundingBoxDescent
        : fontSizePx * 0.2
    const leftBear =
      typeof m.actualBoundingBoxLeft === "number" && Number.isFinite(m.actualBoundingBoxLeft)
        ? Math.max(0, m.actualBoundingBoxLeft)
        : 0
    const rightBear =
      typeof m.actualBoundingBoxRight === "number" && m.actualBoundingBoxRight > 0
        ? Math.max(m.width || 0, m.actualBoundingBoxRight)
        : Math.max(fontSizePx * 0.5, m.width || fontSizePx * Math.max(1, line.length) * 0.8)

    maxWidthPx = Math.max(maxWidthPx, leftBear + rightBear)
    maxAscent = Math.max(maxAscent, ascent)
    maxDescent = Math.max(maxDescent, descent)
  }

  measureCanvas.width = 1
  measureCanvas.height = 1

  const lineHeightPx = Math.max(fontSizePx * 1.28, maxAscent + maxDescent + fontSizePx * 0.14)
  const padPx = Math.max(4, Math.ceil(fontSizePx * 0.18))
  const naturalW = Math.max(4, Math.ceil(maxWidthPx + padPx * 2))
  const naturalH = Math.max(4, Math.ceil(lineHeightPx * lines.length + padPx * 2))

  let fitScale = 1
  if (
    naturalW > PDF_WATERMARK_LIMITS.maxCanvasEdge ||
    naturalH > PDF_WATERMARK_LIMITS.maxCanvasEdge ||
    naturalW * naturalH > PDF_WATERMARK_LIMITS.maxStampPixels
  ) {
    fitScale =
      Math.min(
        PDF_WATERMARK_LIMITS.maxCanvasEdge / naturalW,
        PDF_WATERMARK_LIMITS.maxCanvasEdge / naturalH,
        Math.sqrt(PDF_WATERMARK_LIMITS.maxStampPixels / (naturalW * naturalH)),
      ) * 0.995
  }

  const canvasW = Math.max(1, Math.floor(naturalW * fitScale))
  const canvasH = Math.max(1, Math.floor(naturalH * fitScale))

  const drawCanvas = createCanvas(canvasW, canvasH)
  try {
    const ctx = drawCanvas.getContext("2d")
    if (!ctx) {
      throw new PdfWatermarkError("canvasUnavailable")
    }
    ctx.clearRect(0, 0, canvasW, canvasH)
    ctx.save()
    if (fitScale < 1) {
      ctx.scale(fitScale, fitScale)
    }
    ctx.font = fontCss
    ctx.fillStyle = hex
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"

    for (let i = 0; i < lines.length; i++) {
      if (lines[i].length > 0) {
        ctx.fillText(lines[i], naturalW / 2, padPx + lineHeightPx * (i + 0.5))
      }
    }
    ctx.restore()

    const pngBytes = await encodePng(drawCanvas)
    if (!pngBytes.byteLength) {
      throw new PdfWatermarkError("canvasUnavailable")
    }
    return {
      pngBytes,
      widthPx: canvasW,
      heightPx: canvasH,
      widthPt: naturalW / pxPerPt,
      heightPt: naturalH / pxPerPt,
    }
  } finally {
    drawCanvas.width = 1
    drawCanvas.height = 1
  }
}

export async function rasterizeTextPatternWithOffscreenCanvas(
  options: RasterizeTextPatternOptions,
): Promise<RasterizedWatermarkPattern> {
  if (typeof OffscreenCanvas === "undefined") {
    throw new PdfWatermarkError("canvasUnavailable")
  }
  return rasterizeTextPatternOnCanvas(
    options,
    (width, height) => new OffscreenCanvas(width, height),
    async (canvas) => {
      const blob = await canvas.convertToBlob({ type: "image/png" })
      if (!blob || blob.size === 0) {
        throw new PdfWatermarkError("canvasUnavailable")
      }
      const buffer = await blob.arrayBuffer()
      return new Uint8Array(buffer)
    },
  )
}
