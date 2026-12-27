import { Inflate, Unzlib, zlibSync } from "fflate"
import {
  decodePDFRawStream,
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFObjectCopier,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  StandardFonts,
  degrees,
  rgb,
  type PDFPage,
} from "pdf-lib"
import { crc32 } from "./compression-files"

export const PDF_DPI_PRESETS = [72, 150, 300] as const
export type PdfDpiPreset = (typeof PDF_DPI_PRESETS)[number]
export type PdfImageFormat = "png" | "jpeg" | "webp"

export const PDF_TO_IMAGE_LIMITS = {
  inputBytes: 64 * 1024 * 1024,
  outputBytes: 128 * 1024 * 1024,
  maxPages: 500,
  maxExtractedImages: 500,
  /** Safe cross-browser 2D Canvas maximum single-edge length (px) */
  maxCanvasEdge: 16_384,
  /** RFC 9649 VP8 / VP8L WebP bitstream maximum single-edge length (px) */
  maxWebpEdge: 16_383,
  /** Maximum pixels for a single rendered page (64 MP) */
  maxPagePixels: 64_000_000,
  /** Maximum total pixel budget for vertical stitched long image (64 MP ≈ 256 MB RGBA) */
  maxLongImagePixels: 64_000_000,
  /** Maximum pixels for a single extracted embedded image (64 MP) */
  maxEmbeddedImagePixels: 64_000_000,
  /** Decompression bomb limits for embedded PDF streams */
  maxStreamBytes: 96 * 1024 * 1024,
  maxTotalStreamBytes: 256 * 1024 * 1024,
} as const

export type PdfToImageErrorCode =
  | "emptyFile"
  | "inputTooLarge"
  | "notPdfFile"
  | "encrypted"
  | "invalidPdf"
  | "pageLimit"
  | "invalidPageRange"
  | "pageOutOfRange"
  | "invalidOptions"
  | "pageDimensionLimit"
  | "longImageDimensionLimit"
  | "longImagePixelLimit"
  | "outputTooLarge"
  | "embeddedImageLimit"
  | "noEmbeddedImages"
  | "unsupportedFormat"
  | "canvasUnavailable"
  | "cancelled"
  | "timeout"
  | "workerFailed"

export class PdfToImageError extends Error {
  constructor(
    public readonly code: PdfToImageErrorCode,
    public readonly detail = "",
  ) {
    super([code, detail].filter(Boolean).join(": "))
    this.name = "PdfToImageError"
  }
}

export interface PdfToImagePageGeometry {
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
  /** Count of primary embedded image XObjects referenced on this page */
  embeddedImageCount: number
}

export interface PdfDocumentInspection {
  name: string
  byteLength: number
  pageCount: number
  pages: PdfToImagePageGeometry[]
  totalEmbeddedImageRefs: number
}

export interface PageRenderDimension {
  pageNumber: number
  width: number
  height: number
  scale: number
  effectiveDpi: number
  downscaled: boolean
}

export interface LongImageOptions {
  dpi: number
  format: PdfImageFormat
  quality?: number
  /** Spacing between consecutive pages in px (0..200) */
  pageGap?: number
  /** Outer padding around the stitched canvas in px (0..200) */
  padding?: number
  /** Hex background color (#RRGGBB) */
  backgroundColor?: string
  /** When true, proportionally downscales pages/padding/gaps to fit within Canvas & format limits */
  allowDownscale?: boolean
  /** Optional custom single-edge cap override (capped by format hardware limit) */
  maxEdge?: number
  /** Optional custom pixel budget override */
  maxPixels?: number
}

export interface LongImagePagePlacement {
  pageNumber: number
  x: number
  y: number
  width: number
  height: number
  scale: number
}

export interface LongImageLayoutPlan {
  width: number
  height: number
  totalPixels: number
  naturalWidth: number
  naturalHeight: number
  naturalTotalPixels: number
  maxEdgeLimit: number
  maxPixelsLimit: number
  exceedsMaxEdge: boolean
  exceedsMaxPixels: boolean
  exceedsBudget: boolean
  downscaled: boolean
  scaleFactor: number
  recommendedScaleFactor: number
  effectiveDpi: number
  recommendedDpi: number
  padding: number
  pageGap: number
  backgroundColor: string
  placements: LongImagePagePlacement[]
}

export interface ExtractedPdfImageItem {
  /** 1-based sequential index among extracted images */
  index: number
  /** Optional 0-based scan order slot for deterministic merging with fallback decoders */
  slotIndex?: number
  /** Object identifier or synthetic name */
  objectKey: string
  /** Resource name on page (e.g. "Im0") */
  resourceName: string
  /** First 1-based page where this image appears */
  pageNumber: number
  /** All 1-based pages referencing this image within the selected range */
  pages: number[]
  width: number
  height: number
  format: "jpeg" | "png"
  mimeType: "image/jpeg" | "image/png"
  extension: "jpg" | "png"
  /** Underlying PDF stream filter (e.g. "DCTDecode", "FlateDecode") */
  sourceFilter: string
  /** Underlying PDF color space name (e.g. "DeviceRGB", "DeviceGray", "Indexed") */
  colorSpace: string
  bitsPerComponent: number
  hasAlpha: boolean
  /** True when raw embedded bytes were extracted directly without re-encoding */
  losslessDirect: boolean
  fileName: string
  bytes: Uint8Array<ArrayBuffer>
}

export interface FallbackPdfImageTarget {
  /** 0-based scan order slot across all candidates */
  slotIndex: number
  /** 1-based page number inside `fallbackPdfBytes` containing only this isolated image XObject */
  fallbackPageNumber: number
  objectKey: string
  resourceName: string
  pageNumber: number
  pages: number[]
  width: number
  height: number
  sourceFilter: string
  colorSpace: string
  bitsPerComponent: number
  hasAlpha: boolean
}

export interface ExtractEmbeddedImagesOptions {
  /** Optional page selection string (e.g. "1-3, 5") or empty for all pages */
  selection?: string
  /** Explicit 1-based selected page numbers (overrides `selection` when provided) */
  selectedPages?: number[]
  /** Merge identical PDFRef image objects shared across multiple pages (default true) */
  deduplicateShared?: boolean
  /** Base file name for generated image filenames */
  baseName?: string
  onProgress?: (completed: number, total: number) => void
}

export interface ExtractEmbeddedImagesResult {
  images: ExtractedPdfImageItem[]
  /** 1-based page numbers that contain exotic filters (JPX/JBIG2/CCITT/SMask-JPEG/special-CS) needing browser fallback */
  fallbackPages: number[]
  /** Exact per-object fallback targets so already-extracted images on mixed pages are never duplicated */
  fallbackTargets: FallbackPdfImageTarget[]
  /** Minimal synthetic PDF containing 1 isolated page per `FallbackPdfImageTarget` */
  fallbackPdfBytes?: Uint8Array<ArrayBuffer>
  pageCount: number
  scannedPages: number[]
}

const MIME_BY_FORMAT: Record<PdfImageFormat, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
}

const EXT_BY_FORMAT: Record<PdfImageFormat, string> = {
  png: "png",
  jpeg: "jpg",
  webp: "webp",
}

export function pdfImageMimeType(format: PdfImageFormat): string {
  return MIME_BY_FORMAT[format]
}

export function pdfImageExtension(format: PdfImageFormat): string {
  return EXT_BY_FORMAT[format]
}

export function sanitizeOutputStem(name: string | undefined, fallback = "document"): string {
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
    throw new PdfToImageError("emptyFile", name)
  }
  if (bytes.byteLength > PDF_TO_IMAGE_LIMITS.inputBytes) {
    throw new PdfToImageError("inputTooLarge", name)
  }
  if (!hasPdfMagicHeader(bytes)) {
    throw new PdfToImageError("notPdfFile", name)
  }
}

function looksLikeEncryptedPdfBytes(bytes: Uint8Array): boolean {
  // Scan tail and head chunks for an /Encrypt dictionary entry when PDFDocument.load fails
  const decoder = new TextDecoder("latin1")
  const tailStart = Math.max(0, bytes.length - 65536)
  const sample =
    tailStart > 0
      ? `${decoder.decode(bytes.subarray(0, Math.min(32768, bytes.length)))}\n${decoder.decode(bytes.subarray(tailStart))}`
      : decoder.decode(bytes)
  return /\/Encrypt(?:\s+\d+\s+\d+\s+R|\s*<<)/.test(sample)
}

function normalizeRotationAngle(angle: number): number {
  if (!Number.isFinite(angle) || angle % 90 !== 0) {
    throw new PdfToImageError("invalidPdf", "Invalid page rotation")
  }
  return ((angle % 360) + 360) % 360
}

function visiblePageBox(page: PDFPage) {
  const crop = page.getCropBox()
  const media = page.getMediaBox()
  const x = Math.max(crop.x, media.x)
  const y = Math.max(crop.y, media.y)
  const width = Math.min(crop.x + crop.width, media.x + media.width) - x
  const height = Math.min(crop.y + crop.height, media.y + media.height) - y
  return width > 0 && height > 0 ? { x, y, width, height } : media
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
    throw new PdfToImageError(isEncryptErr ? "encrypted" : "invalidPdf", name)
  }
  if (pdf.isEncrypted) {
    throw new PdfToImageError("encrypted", name)
  }
  const pageCount = pdf.getPageCount()
  if (pageCount < 1 || pageCount > PDF_TO_IMAGE_LIMITS.maxPages) {
    throw new PdfToImageError("pageLimit", String(pageCount))
  }
  return pdf
}

/**
 * Parse a 1-based page range string such as `"1-3, 5"` or `"1–3，5"` into 1-based page numbers.
 */
export function parsePageSelection(
  expression: string,
  totalPages: number,
  options: { deduplicate?: boolean; allowEmpty?: boolean } = {},
): number[] {
  if (
    !Number.isInteger(totalPages) ||
    totalPages < 1 ||
    totalPages > PDF_TO_IMAGE_LIMITS.maxPages
  ) {
    throw new PdfToImageError("pageLimit", String(totalPages))
  }
  if (expression.length > 10_000) {
    throw new PdfToImageError("invalidPageRange")
  }

  const deduplicate = options.deduplicate ?? true
  const allowEmpty = options.allowEmpty ?? true
  const normalized = expression
    .replace(/[，、；;]/g, ",")
    .replace(/[–—~～]/g, "-")
    .trim()

  if (!normalized) {
    if (!allowEmpty) throw new PdfToImageError("invalidPageRange")
    return Array.from({ length: totalPages }, (_, index) => index + 1)
  }

  const tokens = normalized.split(",")
  const result: number[] = []
  const seen = new Set<number>()

  for (const token of tokens) {
    const trimmed = token.trim()
    if (!trimmed) {
      throw new PdfToImageError("invalidPageRange", token)
    }
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(trimmed)
    if (!match) {
      throw new PdfToImageError("invalidPageRange", trimmed)
    }
    const start = Number(match[1])
    const end = Number(match[2] ?? match[1])
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
      throw new PdfToImageError("invalidPageRange", trimmed)
    }
    if (start < 1 || end < 1) {
      throw new PdfToImageError("invalidPageRange", trimmed)
    }
    if (start > totalPages || end > totalPages) {
      throw new PdfToImageError("pageOutOfRange", `${trimmed} (1-${totalPages})`)
    }
    const span = Math.abs(end - start) + 1
    if (!deduplicate && result.length + span > PDF_TO_IMAGE_LIMITS.maxPages) {
      throw new PdfToImageError("pageLimit")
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
    throw new PdfToImageError("invalidPageRange")
  }
  return result
}

/**
 * Format a sorted or arbitrary array of 1-based page numbers into a compact range string
 * like `"1-3, 5"`. Returns `""` when `pages` covers `1..totalPages` in ascending order.
 */
export function formatPageSelection(pages: readonly number[], totalPages?: number): string {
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

function collectMaskObjectSet(pdf: PDFDocument): Set<PDFObject> {
  const masks = new Set<PDFObject>()
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    const dict = object instanceof PDFStream ? object.dict : object instanceof PDFDict ? object : undefined
    if (!dict || dict.lookupMaybe(PDFName.of("Subtype"), PDFName) !== PDFName.of("Image")) continue
    const smask = dict.get(PDFName.of("SMask"))
    if (smask instanceof PDFRef) {
      const target = pdf.context.lookup(smask)
      if (target) masks.add(target)
    } else if (smask instanceof PDFStream) {
      masks.add(smask)
    }
    const mask = dict.get(PDFName.of("Mask"))
    if (mask instanceof PDFRef) {
      const target = pdf.context.lookup(mask)
      if (target instanceof PDFStream) masks.add(target)
    } else if (mask instanceof PDFStream) {
      masks.add(mask)
    }
  }
  return masks
}

interface PageImageRefEntry {
  resourceName: string
  refKey: string
  stream: PDFRawStream
}

function collectPageImageStreams(
  pdf: PDFDocument,
  page: PDFPage,
  maskObjects: Set<PDFObject>,
): { entries: PageImageRefEntry[]; hasInlineImage: boolean } {
  const entries: PageImageRefEntry[] = []
  const visitedContainers = new Set<PDFObject>()
  const seenOnPage = new Set<PDFObject>()
  let safetyCounter = 0

  const walkResources = (resourcesObj: PDFObject | undefined) => {
    if (!resourcesObj) return
    const resources =
      resourcesObj instanceof PDFRef ? pdf.context.lookupMaybe(resourcesObj, PDFDict) : resourcesObj instanceof PDFDict ? resourcesObj : undefined
    if (!resources || visitedContainers.has(resources)) return
    visitedContainers.add(resources)
    if (++safetyCounter > 50_000) throw new PdfToImageError("invalidPdf")

    const xObjectDict = resources.lookupMaybe(PDFName.of("XObject"), PDFDict)
    if (xObjectDict) {
      for (const [nameObj, rawTarget] of xObjectDict.entries()) {
        const resolved = rawTarget instanceof PDFRef ? pdf.context.lookup(rawTarget) : rawTarget
        if (!resolved || maskObjects.has(resolved)) continue
        if (resolved instanceof PDFRawStream) {
          const subtype = resolved.dict.lookupMaybe(PDFName.of("Subtype"), PDFName)
          if (subtype === PDFName.of("Image")) {
            if (!seenOnPage.has(resolved)) {
              seenOnPage.add(resolved)
              entries.push({
                resourceName: nameObj.decodeText(),
                refKey: rawTarget instanceof PDFRef ? rawTarget.toString() : `inline-${entries.length + 1}`,
                stream: resolved,
              })
            }
          } else if (subtype === PDFName.of("Form")) {
            if (!visitedContainers.has(resolved)) {
              visitedContainers.add(resolved)
              walkResources(resolved.dict.get(PDFName.of("Resources")))
            }
          }
        }
      }
    }

    const patternDict = resources.lookupMaybe(PDFName.of("Pattern"), PDFDict)
    if (patternDict) {
      for (const [, rawPattern] of patternDict.entries()) {
        const resolved = rawPattern instanceof PDFRef ? pdf.context.lookup(rawPattern) : rawPattern
        if (resolved instanceof PDFStream && !visitedContainers.has(resolved)) {
          visitedContainers.add(resolved)
          walkResources(resolved.dict.get(PDFName.of("Resources")))
        } else if (resolved instanceof PDFDict && !visitedContainers.has(resolved)) {
          visitedContainers.add(resolved)
          walkResources(resolved.get(PDFName.of("Resources")))
        }
      }
    }
  }

  const pageResources = page.node.getInheritableAttribute(PDFName.of("Resources"))
  walkResources(pageResources)

  const annots = page.node.Annots()?.asArray() ?? []
  for (const annotRef of annots) {
    const annot = annotRef instanceof PDFRef ? pdf.context.lookupMaybe(annotRef, PDFDict) : annotRef instanceof PDFDict ? annotRef : undefined
    const ap = annot?.lookupMaybe(PDFName.of("AP"), PDFDict)
    if (!ap) continue
    for (const [, apEntry] of ap.entries()) {
      const resolved = apEntry instanceof PDFRef ? pdf.context.lookup(apEntry) : apEntry
      if (resolved instanceof PDFStream && !visitedContainers.has(resolved)) {
        visitedContainers.add(resolved)
        walkResources(resolved.dict.get(PDFName.of("Resources")))
      }
    }
  }

  return { entries, hasInlineImage: false }
}

/**
 * Inspect PDF geometry (width/height in pt, rotation, UserUnit) and count embedded images.
 */
export async function inspectPdfDocument(
  bytes: Uint8Array,
  name = "document.pdf",
): Promise<PdfDocumentInspection> {
  const pdf = await loadPdfDocumentChecked(bytes, name)
  const maskObjects = collectMaskObjectSet(pdf)
  const uniqueStreams = new Set<PDFRawStream>()

  const pages: PdfToImagePageGeometry[] = pdf.getPages().map((page, idx) => {
    const box = visiblePageBox(page)
    const rotation = normalizeRotationAngle(page.getRotation().angle)
    const userUnit = page.node.lookupMaybe(PDFName.of("UserUnit"), PDFNumber)?.asNumber() ?? 1
    if (
      ![box.x, box.y, box.width, box.height, userUnit].every(Number.isFinite) ||
      box.width <= 0 ||
      box.height <= 0 ||
      userUnit <= 0 ||
      userUnit > 75_000
    ) {
      throw new PdfToImageError("invalidPdf", name)
    }
    const widthPt = (rotation % 180 !== 0 ? box.height : box.width) * userUnit
    const heightPt = (rotation % 180 !== 0 ? box.width : box.height) * userUnit
    if (widthPt > 14_400 * 4 || heightPt > 14_400 * 4) {
      throw new PdfToImageError("pageDimensionLimit", `Page ${idx + 1}`)
    }
    const { entries } = collectPageImageStreams(pdf, page, maskObjects)
    for (const entry of entries) uniqueStreams.add(entry.stream)

    return {
      pageNumber: idx + 1,
      widthPt,
      heightPt,
      rotation,
      userUnit,
      embeddedImageCount: entries.length,
    }
  })

  return {
    name,
    byteLength: bytes.byteLength,
    pageCount: pages.length,
    pages,
    totalEmbeddedImageRefs: uniqueStreams.size,
  }
}

export function maxEdgeForFormat(format: PdfImageFormat, customMaxEdge?: number): number {
  const formatCap =
    format === "webp" ? PDF_TO_IMAGE_LIMITS.maxWebpEdge : PDF_TO_IMAGE_LIMITS.maxCanvasEdge
  if (customMaxEdge === undefined) return formatCap
  if (!Number.isFinite(customMaxEdge) || customMaxEdge < 1) {
    throw new PdfToImageError("invalidOptions", "maxEdge")
  }
  return Math.min(Math.floor(customMaxEdge), formatCap)
}

export function validateRenderBasicOptions(options: {
  dpi: number
  format: PdfImageFormat
  quality?: number
}): void {
  if (!Number.isFinite(options.dpi) || options.dpi < 18 || options.dpi > 600) {
    throw new PdfToImageError("invalidOptions", "dpi")
  }
  if (!["png", "jpeg", "webp"].includes(options.format)) {
    throw new PdfToImageError("invalidOptions", "format")
  }
  if (
    options.quality !== undefined &&
    (!Number.isFinite(options.quality) || options.quality < 0.05 || options.quality > 1)
  ) {
    throw new PdfToImageError("invalidOptions", "quality")
  }
}

/**
 * Compute pixel dimensions for rendering a single PDF page at `dpi`, guarding against
 * oversized page canvases (> maxEdge or > maxPagePixels).
 */
export function planPageRenderDimensions(
  page: Pick<PdfToImagePageGeometry, "pageNumber" | "widthPt" | "heightPt">,
  options: {
    dpi: number
    format: PdfImageFormat
    allowDownscale?: boolean
    maxEdge?: number
    maxPixels?: number
  },
): PageRenderDimension {
  validateRenderBasicOptions(options)
  const maxEdge = maxEdgeForFormat(options.format, options.maxEdge)
  const maxPixels = options.maxPixels ?? PDF_TO_IMAGE_LIMITS.maxPagePixels
  if (!Number.isFinite(maxPixels) || maxPixels < 1) {
    throw new PdfToImageError("invalidOptions", "maxPixels")
  }

  const requestedScale = options.dpi / 72
  const naturalW = Math.max(1, Math.ceil(page.widthPt * requestedScale))
  const naturalH = Math.max(1, Math.ceil(page.heightPt * requestedScale))
  const exceeds =
    naturalW > maxEdge || naturalH > maxEdge || naturalW * naturalH > maxPixels

  if (!exceeds) {
    return {
      pageNumber: page.pageNumber,
      width: naturalW,
      height: naturalH,
      scale: requestedScale,
      effectiveDpi: Math.round(options.dpi),
      downscaled: false,
    }
  }

  if (!options.allowDownscale) {
    throw new PdfToImageError(
      "pageDimensionLimit",
      `Page ${page.pageNumber}: ${naturalW}x${naturalH}px exceeds ${maxEdge}px / ${(maxPixels / 1_000_000).toFixed(1)}MP`,
    )
  }

  let factor = Math.min(
    maxEdge / (page.widthPt * requestedScale),
    maxEdge / (page.heightPt * requestedScale),
    Math.sqrt(maxPixels / (page.widthPt * requestedScale * page.heightPt * requestedScale)),
  )
  let scale = requestedScale * factor
  let width = Math.max(1, Math.floor(page.widthPt * scale))
  let height = Math.max(1, Math.floor(page.heightPt * scale))
  for (let attempt = 0; attempt < 8 && (width > maxEdge || height > maxEdge || width * height > maxPixels); attempt++) {
    factor *= 0.98
    scale = requestedScale * factor
    width = Math.max(1, Math.floor(page.widthPt * scale))
    height = Math.max(1, Math.floor(page.heightPt * scale))
  }
  if (width > maxEdge || height > maxEdge || width * height > maxPixels) {
    throw new PdfToImageError("pageDimensionLimit", `Page ${page.pageNumber}`)
  }

  return {
    pageNumber: page.pageNumber,
    width,
    height,
    scale,
    effectiveDpi: Math.max(1, Math.round(scale * 72)),
    downscaled: true,
  }
}

/**
 * Plan and validate vertical seamless long-image stitching layout.
 *
 * When `strict` is true (default) and `options.allowDownscale` is false, throws:
 * - `longImageDimensionLimit` if width or stitched height exceeds browser/WebP Canvas edge cap
 * - `longImagePixelLimit` if total pixel area exceeds the megapixel safety budget
 */
export function planLongImageLayout(
  allPages: readonly PdfToImagePageGeometry[],
  selectedPageNumbers: readonly number[],
  options: LongImageOptions,
  strict = true,
): LongImageLayoutPlan {
  validateRenderBasicOptions(options)
  if (!selectedPageNumbers.length || selectedPageNumbers.length > PDF_TO_IMAGE_LIMITS.maxPages) {
    throw new PdfToImageError("pageLimit")
  }

  const pageGap = options.pageGap ?? 0
  const padding = options.padding ?? 0
  const backgroundColor = (options.backgroundColor ?? "#ffffff").trim()

  if (
    !Number.isFinite(pageGap) ||
    !Number.isInteger(pageGap) ||
    pageGap < 0 ||
    pageGap > 200 ||
    !Number.isFinite(padding) ||
    !Number.isInteger(padding) ||
    padding < 0 ||
    padding > 200 ||
    !/^#[0-9a-fA-F]{6}$/.test(backgroundColor)
  ) {
    throw new PdfToImageError("invalidOptions", "stitching layout parameters")
  }

  const byPage = new Map(allPages.map((p) => [p.pageNumber, p]))
  const selectedGeometries = selectedPageNumbers.map((num) => {
    const found = byPage.get(num)
    if (!found) throw new PdfToImageError("pageOutOfRange", String(num))
    return found
  })

  const maxEdgeLimit = maxEdgeForFormat(options.format, options.maxEdge)
  const maxPixelsLimit = options.maxPixels ?? PDF_TO_IMAGE_LIMITS.maxLongImagePixels
  if (!Number.isFinite(maxPixelsLimit) || maxPixelsLimit < 1) {
    throw new PdfToImageError("invalidOptions", "maxPixels")
  }

  const baseScale = options.dpi / 72
  const naturalSizes = selectedGeometries.map((g) => ({
    pageNumber: g.pageNumber,
    widthPt: g.widthPt,
    heightPt: g.heightPt,
    width: Math.max(1, Math.ceil(g.widthPt * baseScale)),
    height: Math.max(1, Math.ceil(g.heightPt * baseScale)),
  }))

  const naturalContentWidth = Math.max(...naturalSizes.map((s) => s.width))
  const naturalContentHeight =
    naturalSizes.reduce((sum, s) => sum + s.height, 0) +
    Math.max(0, naturalSizes.length - 1) * pageGap
  const naturalWidth = naturalContentWidth + padding * 2
  const naturalHeight = naturalContentHeight + padding * 2
  const naturalTotalPixels = naturalWidth * naturalHeight

  const exceedsMaxEdge = naturalWidth > maxEdgeLimit || naturalHeight > maxEdgeLimit
  const exceedsMaxPixels = naturalTotalPixels > maxPixelsLimit
  const exceedsBudget = exceedsMaxEdge || exceedsMaxPixels

  // Compute exact recommended downscale multiplier so users see projected safe DPI/size
  const computeScaledLayout = (factor: number) => {
    const appliedPadding = factor < 1 ? Math.floor(padding * factor) : padding
    const appliedGap = factor < 1 ? Math.floor(pageGap * factor) : pageGap
    const pageRects = selectedGeometries.map((g) => {
      const pageScale = baseScale * factor
      const w =
        factor < 1
          ? Math.max(1, Math.floor(g.widthPt * pageScale))
          : Math.max(1, Math.ceil(g.widthPt * pageScale))
      const h =
        factor < 1
          ? Math.max(1, Math.floor(g.heightPt * pageScale))
          : Math.max(1, Math.ceil(g.heightPt * pageScale))
      return { pageNumber: g.pageNumber, width: w, height: h, scale: pageScale }
    })
    const contentW = Math.max(...pageRects.map((r) => r.width))
    const width = contentW + appliedPadding * 2
    let cursorY = appliedPadding
    const placements: LongImagePagePlacement[] = pageRects.map((r, idx) => {
      const x = appliedPadding + Math.floor((contentW - r.width) / 2)
      const y = cursorY
      cursorY += r.height + (idx + 1 < pageRects.length ? appliedGap : 0)
      return {
        pageNumber: r.pageNumber,
        x,
        y,
        width: r.width,
        height: r.height,
        scale: r.scale,
      }
    })
    const height = cursorY + appliedPadding
    return {
      width,
      height,
      totalPixels: width * height,
      padding: appliedPadding,
      pageGap: appliedGap,
      placements,
    }
  }

  let recommendedScaleFactor = 1
  let downscaledCandidate = computeScaledLayout(1)

  if (exceedsBudget) {
    let factor =
      Math.min(
        maxEdgeLimit / naturalWidth,
        maxEdgeLimit / naturalHeight,
        Math.sqrt(maxPixelsLimit / naturalTotalPixels),
      ) * 0.998
    factor = Math.max(0.005, Math.min(1, factor))
    downscaledCandidate = computeScaledLayout(factor)

    for (
      let step = 0;
      step < 16 &&
      (downscaledCandidate.width > maxEdgeLimit ||
        downscaledCandidate.height > maxEdgeLimit ||
        downscaledCandidate.totalPixels > maxPixelsLimit);
      step++
    ) {
      factor *= 0.96
      downscaledCandidate = computeScaledLayout(factor)
    }
    recommendedScaleFactor = factor
  }

  const recommendedDpi = Math.max(1, Math.round(options.dpi * recommendedScaleFactor))

  if (exceedsBudget && !options.allowDownscale) {
    if (strict) {
      // Prioritize single-edge error if single edge exceeded, else total MP budget error
      if (exceedsMaxEdge) {
        throw new PdfToImageError(
          "longImageDimensionLimit",
          `${naturalWidth}x${naturalHeight}px > ${maxEdgeLimit}px`,
        )
      }
      throw new PdfToImageError(
        "longImagePixelLimit",
        `${(naturalTotalPixels / 1_000_000).toFixed(1)}MP > ${(maxPixelsLimit / 1_000_000).toFixed(1)}MP`,
      )
    }

    const naturalLayout = computeScaledLayout(1)
    return {
      width: naturalLayout.width,
      height: naturalLayout.height,
      totalPixels: naturalLayout.totalPixels,
      naturalWidth,
      naturalHeight,
      naturalTotalPixels,
      maxEdgeLimit,
      maxPixelsLimit,
      exceedsMaxEdge,
      exceedsMaxPixels,
      exceedsBudget: true,
      downscaled: false,
      scaleFactor: 1,
      recommendedScaleFactor,
      effectiveDpi: Math.round(options.dpi),
      recommendedDpi,
      padding,
      pageGap,
      backgroundColor,
      placements: naturalLayout.placements,
    }
  }

  if (
    downscaledCandidate.width > maxEdgeLimit ||
    downscaledCandidate.height > maxEdgeLimit ||
    downscaledCandidate.totalPixels > maxPixelsLimit
  ) {
    throw new PdfToImageError(
      downscaledCandidate.width > maxEdgeLimit || downscaledCandidate.height > maxEdgeLimit
        ? "longImageDimensionLimit"
        : "longImagePixelLimit",
      `${downscaledCandidate.width}x${downscaledCandidate.height}px`,
    )
  }

  const activeScaleFactor = exceedsBudget ? recommendedScaleFactor : 1
  return {
    width: downscaledCandidate.width,
    height: downscaledCandidate.height,
    totalPixels: downscaledCandidate.totalPixels,
    naturalWidth,
    naturalHeight,
    naturalTotalPixels,
    maxEdgeLimit,
    maxPixelsLimit,
    exceedsMaxEdge,
    exceedsMaxPixels,
    exceedsBudget,
    downscaled: exceedsBudget,
    scaleFactor: activeScaleFactor,
    recommendedScaleFactor,
    effectiveDpi: Math.max(1, Math.round(options.dpi * activeScaleFactor)),
    recommendedDpi,
    padding: downscaledCandidate.padding,
    pageGap: downscaledCandidate.pageGap,
    backgroundColor,
    placements: downscaledCandidate.placements,
  }
}

// ============================================================================
// Pure-TypeScript Standards-Compliant Lossless PNG Encoder (via fflate + CRC32)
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

/**
 * Encode 8-bit Grayscale (1ch), Gray+Alpha (2ch), RGB (3ch), or RGBA (4ch) pixels
 * into a lossless PNG image without needing DOM Canvas.
 */
export function encodePixelsToPng(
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
    width * height > PDF_TO_IMAGE_LIMITS.maxEmbeddedImagePixels
  ) {
    throw new PdfToImageError("pageDimensionLimit", `${width}x${height}`)
  }
  const rowBytes = width * channels
  if (pixels.length < rowBytes * height) {
    throw new PdfToImageError("invalidPdf", "Truncated pixel buffer for PNG encoding")
  }

  const colorTypeByChannels: Record<1 | 2 | 3 | 4, number> = {
    1: 0, // Grayscale
    2: 4, // Grayscale + Alpha
    3: 2, // Truecolor RGB
    4: 6, // Truecolor + Alpha RGBA
  }

  // Apply PNG Sub filter (type 1) per scanline for better lossless compression on photos/gradients
  const rawScanlines = new Uint8Array((1 + rowBytes) * height)
  for (let y = 0; y < height; y++) {
    const srcRow = y * rowBytes
    const dstRow = y * (1 + rowBytes)
    rawScanlines[dstRow] = 1 // Filter type 1: Sub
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
  ihdr[8] = 8 // 8 bits per sample
  ihdr[9] = colorTypeByChannels[channels]
  ihdr[10] = 0 // Deflate compression
  ihdr[11] = 0 // Adaptive filtering
  ihdr[12] = 0 // Non-interlaced

  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdrChunk = makePngChunk("IHDR", ihdr)
  const idatChunk = makePngChunk("IDAT", compressedIdat)
  const iendChunk = makePngChunk("IEND", new Uint8Array(0))

  const totalLength =
    signature.length + ihdrChunk.length + idatChunk.length + iendChunk.length
  const output = new Uint8Array(totalLength)
  let offset = 0
  for (const part of [signature, ihdrChunk, idatChunk, iendChunk]) {
    output.set(part, offset)
    offset += part.length
  }
  return output
}

// ============================================================================
// PDF Embedded Image Stream Decoding & Predictor Unfiltering
// ============================================================================

interface StreamBudget {
  totalBytes: number
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  return pb <= pc ? b : c
}

function unfilterPdfPredictor(
  data: Uint8Array,
  parms: PDFDict | undefined,
  fallbackColumns: number,
): Uint8Array {
  if (!parms) return data
  const predictor = parms.lookupMaybe(PDFName.of("Predictor"), PDFNumber)?.asNumber() ?? 1
  if (predictor <= 1) return data

  const colors = parms.lookupMaybe(PDFName.of("Colors"), PDFNumber)?.asNumber() ?? 1
  const bpc = parms.lookupMaybe(PDFName.of("BitsPerComponent"), PDFNumber)?.asNumber() ?? 8
  let columns = parms.lookupMaybe(PDFName.of("Columns"), PDFNumber)?.asNumber()
  if (!columns || columns < 1) {
    columns = fallbackColumns
  }
  if (colors < 1 || colors > 32 || ![1, 2, 4, 8, 16].includes(bpc) || columns < 1) {
    throw new PdfToImageError("invalidPdf", "Invalid predictor parameters")
  }

  const bitsPerPixel = colors * bpc
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8))
  const rowBytes = Math.ceil((columns * bitsPerPixel) / 8)

  if (predictor === 2) {
    // TIFF Predictor 2: horizontal differencing within each row
    const rows = Math.floor(data.length / rowBytes)
    const out = data.slice()
    if (bpc === 8) {
      for (let r = 0; r < rows; r++) {
        const base = r * rowBytes
        for (let i = bpp; i < rowBytes; i++) {
          out[base + i] = (out[base + i] + out[base + i - bpp]) & 0xff
        }
      }
      return out
    }
    if (bpc === 16) {
      const view = new DataView(out.buffer, out.byteOffset, out.byteLength)
      const samplesPerRow = columns * colors
      for (let r = 0; r < rows; r++) {
        const base = r * rowBytes
        for (let s = colors; s < samplesPerRow; s++) {
          const prev = view.getUint16(base + (s - colors) * 2, false)
          const cur = view.getUint16(base + s * 2, false)
          view.setUint16(base + s * 2, (cur + prev) & 0xffff, false)
        }
      }
      return out
    }
    return out
  }

  if (predictor >= 10 && predictor <= 15) {
    // PNG Predictors: each row begins with 1 filter-type byte
    const stride = 1 + rowBytes
    const rows = Math.floor(data.length / stride)
    const out = new Uint8Array(rows * rowBytes)
    let prevRow = new Uint8Array(rowBytes)

    for (let r = 0; r < rows; r++) {
      const srcOffset = r * stride
      const filterType = data[srcOffset]
      const dstOffset = r * rowBytes
      const curRow = out.subarray(dstOffset, dstOffset + rowBytes)

      for (let i = 0; i < rowBytes; i++) {
        const raw = data[srcOffset + 1 + i]
        const left = i >= bpp ? curRow[i - bpp] : 0
        const up = prevRow[i]
        const upLeft = i >= bpp ? prevRow[i - bpp] : 0
        switch (filterType) {
          case 0:
            curRow[i] = raw
            break
          case 1:
            curRow[i] = (raw + left) & 0xff
            break
          case 2:
            curRow[i] = (raw + up) & 0xff
            break
          case 3:
            curRow[i] = (raw + ((left + up) >> 1)) & 0xff
            break
          case 4:
            curRow[i] = (raw + paethPredictor(left, up, upLeft)) & 0xff
            break
          default:
            throw new PdfToImageError("invalidPdf", `Unsupported PNG filter byte ${filterType}`)
        }
      }
      prevRow = curRow
    }
    return out
  }

  throw new PdfToImageError("invalidPdf", `Unsupported predictor ${predictor}`)
}

function inflateBounded(compressed: Uint8Array, budget: StreamBudget): Uint8Array {
  const runDecompress = (rawDeflate: boolean): Uint8Array => {
    const chunks: Uint8Array[] = []
    let length = 0
    const onData = (chunk: Uint8Array) => {
      length += chunk.length
      budget.totalBytes += chunk.length
      if (
        length > PDF_TO_IMAGE_LIMITS.maxStreamBytes ||
        budget.totalBytes > PDF_TO_IMAGE_LIMITS.maxTotalStreamBytes
      ) {
        throw new PdfToImageError("outputTooLarge", "Decompressed stream exceeded limit")
      }
      chunks.push(chunk)
    }
    const decompressor = rawDeflate ? new Inflate(onData) : new Unzlib(onData)
    for (let offset = 0; offset < compressed.length; offset += 4096) {
      decompressor.push(
        compressed.subarray(offset, offset + 4096),
        offset + 4096 >= compressed.length,
      )
    }
    const out = new Uint8Array(length)
    let pos = 0
    for (const c of chunks) {
      out.set(c, pos)
      pos += c.length
    }
    return out
  }

  try {
    return runDecompress(false)
  } catch (err) {
    if (err instanceof PdfToImageError) throw err
    // Fallback for PDF writers that emit raw headerless deflate inside /FlateDecode
    return runDecompress(true)
  }
}

function getStreamFilters(dict: PDFDict): { filters: string[]; decodeParms: Array<PDFDict | undefined> } {
  const rawFilter = dict.lookup(PDFName.of("Filter"))
  const rawParms = dict.lookup(PDFName.of("DecodeParms"))

  if (!rawFilter || rawFilter.toString() === "null") {
    return { filters: [], decodeParms: [] }
  }
  if (rawFilter instanceof PDFName) {
    return {
      filters: [rawFilter.decodeText()],
      decodeParms: [rawParms instanceof PDFDict ? rawParms : undefined],
    }
  }
  if (rawFilter instanceof PDFArray) {
    const filters: string[] = []
    const decodeParms: Array<PDFDict | undefined> = []
    for (let i = 0; i < rawFilter.size(); i++) {
      const f = rawFilter.lookupMaybe(i, PDFName)
      if (!f) throw new PdfToImageError("invalidPdf", "Invalid Filter array entry")
      filters.push(f.decodeText())
      const p = rawParms instanceof PDFArray ? rawParms.lookupMaybe(i, PDFDict) : i === 0 && rawParms instanceof PDFDict ? rawParms : undefined
      decodeParms.push(p)
    }
    return { filters, decodeParms }
  }
  throw new PdfToImageError("invalidPdf", "Unexpected Filter type")
}

const CANONICAL_FILTER_MAP: Record<string, string> = {
  Fl: "FlateDecode",
  FlateDecode: "FlateDecode",
  LZW: "LZWDecode",
  LZWDecode: "LZWDecode",
  A85: "ASCII85Decode",
  ASCII85Decode: "ASCII85Decode",
  AHx: "ASCIIHexDecode",
  ASCIIHexDecode: "ASCIIHexDecode",
  RL: "RunLengthDecode",
  RunLengthDecode: "RunLengthDecode",
  DCT: "DCTDecode",
  DCTDecode: "DCTDecode",
  JPXDecode: "JPXDecode",
  CCITTFaxDecode: "CCITTFaxDecode",
  CCF: "CCITTFaxDecode",
  JBIG2Decode: "JBIG2Decode",
  Crypt: "Crypt",
}

const EXOTIC_BROWSER_FILTERS = new Set(["JPXDecode", "CCITTFaxDecode", "JBIG2Decode"])

function applySingleFilter(
  pdf: PDFDocument,
  bytes: Uint8Array,
  filterName: string,
  parms: PDFDict | undefined,
  fallbackColumns: number,
  budget: StreamBudget,
): Uint8Array {
  const canonical = CANONICAL_FILTER_MAP[filterName] ?? filterName
  if (canonical === "FlateDecode") {
    const inflated = inflateBounded(bytes, budget)
    return unfilterPdfPredictor(inflated, parms, fallbackColumns)
  }
  if (
    canonical === "LZWDecode" ||
    canonical === "ASCII85Decode" ||
    canonical === "ASCIIHexDecode" ||
    canonical === "RunLengthDecode"
  ) {
    const tempDict = pdf.context.obj({
      Filter: PDFName.of(canonical),
      ...(parms ? { DecodeParms: parms } : {}),
    })
    const tempStream = PDFRawStream.of(tempDict, bytes)
    const decoded = decodePDFRawStream(tempStream).decode()
    budget.totalBytes += decoded.length
    if (
      decoded.length > PDF_TO_IMAGE_LIMITS.maxStreamBytes ||
      budget.totalBytes > PDF_TO_IMAGE_LIMITS.maxTotalStreamBytes
    ) {
      throw new PdfToImageError("outputTooLarge")
    }
    return canonical === "LZWDecode"
      ? unfilterPdfPredictor(decoded, parms, fallbackColumns)
      : decoded
  }
  throw new PdfToImageError("unsupportedFormat", canonical)
}

interface ResolvedColorSpace {
  kind: "gray" | "rgb" | "cmyk" | "indexed"
  channels: number
  label: string
  hival?: number
  paletteRgb?: Uint8Array
}

function resolveColorSpace(
  pdf: PDFDocument,
  rawCs: PDFObject | undefined,
  isImageMask: boolean,
  budget: StreamBudget,
): ResolvedColorSpace | null {
  if (isImageMask) {
    return { kind: "gray", channels: 1, label: "ImageMask" }
  }
  const cs = rawCs instanceof PDFRef ? pdf.context.lookup(rawCs) : rawCs
  if (!cs) {
    return { kind: "gray", channels: 1, label: "DeviceGray" }
  }
  if (cs instanceof PDFName) {
    const name = cs.decodeText()
    if (name === "DeviceGray" || name === "G") {
      return { kind: "gray", channels: 1, label: "DeviceGray" }
    }
    if (name === "DeviceRGB" || name === "RGB") {
      return { kind: "rgb", channels: 3, label: "DeviceRGB" }
    }
    if (name === "DeviceCMYK" || name === "CMYK") {
      return { kind: "cmyk", channels: 4, label: "DeviceCMYK" }
    }
    return null
  }
  if (cs instanceof PDFArray && cs.size() >= 1) {
    const family = cs.lookupMaybe(0, PDFName)?.decodeText()
    if (family === "CalGray") {
      return { kind: "gray", channels: 1, label: "CalGray" }
    }
    if (family === "CalRGB") {
      return { kind: "rgb", channels: 3, label: "CalRGB" }
    }
    if (family === "ICCBased" && cs.size() >= 2) {
      const profileStream = cs.lookup(1)
      const dict =
        profileStream instanceof PDFStream
          ? profileStream.dict
          : profileStream instanceof PDFDict
            ? profileStream
            : undefined
      const n = dict?.lookupMaybe(PDFName.of("N"), PDFNumber)?.asNumber()
      if (n === 1) return { kind: "gray", channels: 1, label: "ICCBased(1)" }
      if (n === 3) return { kind: "rgb", channels: 3, label: "ICCBased(3)" }
      if (n === 4) return { kind: "cmyk", channels: 4, label: "ICCBased(4)" }
      return null
    }
    if ((family === "Indexed" || family === "I") && cs.size() >= 4) {
      const base = resolveColorSpace(pdf, cs.get(1), false, budget)
      if (!base || base.kind === "indexed") return null
      const hival = cs.lookupMaybe(2, PDFNumber)?.asNumber() ?? 255
      if (!Number.isInteger(hival) || hival < 0 || hival > 255) return null
      const lookupObj = cs.lookup(3)
      let tableBytes: Uint8Array
      if (lookupObj instanceof PDFRawStream) {
        const { filters, decodeParms } = getStreamFilters(lookupObj.dict)
        tableBytes = lookupObj.getContents()
        for (let i = 0; i < filters.length; i++) {
          tableBytes = applySingleFilter(pdf, tableBytes, filters[i], decodeParms[i], (hival + 1) * base.channels, budget)
        }
      } else if (lookupObj instanceof PDFHexString) {
        tableBytes = lookupObj.asBytes()
      } else if (lookupObj instanceof PDFString) {
        tableBytes = lookupObj.asBytes()
      } else {
        return null
      }

      const entriesCount = hival + 1
      const paletteRgb = new Uint8Array(entriesCount * 3)
      for (let idx = 0; idx < entriesCount; idx++) {
        const srcPos = idx * base.channels
        const dstPos = idx * 3
        if (base.kind === "rgb") {
          paletteRgb[dstPos] = tableBytes[srcPos] ?? 0
          paletteRgb[dstPos + 1] = tableBytes[srcPos + 1] ?? 0
          paletteRgb[dstPos + 2] = tableBytes[srcPos + 2] ?? 0
        } else if (base.kind === "gray") {
          const g = tableBytes[srcPos] ?? 0
          paletteRgb[dstPos] = g
          paletteRgb[dstPos + 1] = g
          paletteRgb[dstPos + 2] = g
        } else if (base.kind === "cmyk") {
          const c = tableBytes[srcPos] ?? 0
          const m = tableBytes[srcPos + 1] ?? 0
          const y = tableBytes[srcPos + 2] ?? 0
          const k = tableBytes[srcPos + 3] ?? 0
          paletteRgb[dstPos] = Math.round(((255 - c) * (255 - k)) / 255)
          paletteRgb[dstPos + 1] = Math.round(((255 - m) * (255 - k)) / 255)
          paletteRgb[dstPos + 2] = Math.round(((255 - y) * (255 - k)) / 255)
        }
      }
      return { kind: "indexed", channels: 1, label: `Indexed(${base.label})`, hival, paletteRgb }
    }
  }
  return null
}

/**
 * Unpack row-aligned PDF sample bits (1, 2, 4, 8, or 16 bpc) into 8-bit samples
 * (or raw index values when `scaleToByte` is false for Indexed color spaces).
 */
function unpackImageSamplesTo8Bit(
  rawBytes: Uint8Array,
  width: number,
  height: number,
  channels: number,
  bpc: number,
  scaleToByte: boolean,
  decodeArray?: number[],
): Uint8Array {
  const samplesPerRow = width * channels
  const rowByteStride = Math.ceil((samplesPerRow * bpc) / 8)
  const expectedMinBytes = rowByteStride * height
  if (rawBytes.length < expectedMinBytes) {
    throw new PdfToImageError("invalidPdf", "Truncated image sample stream")
  }

  const out = new Uint8Array(width * height * channels)
  const maxSample = bpc === 16 ? 65535 : (1 << bpc) - 1

  for (let y = 0; y < height; y++) {
    const rowStart = y * rowByteStride
    const dstRowStart = y * samplesPerRow

    if (bpc === 8) {
      out.set(rawBytes.subarray(rowStart, rowStart + samplesPerRow), dstRowStart)
    } else if (bpc === 16) {
      for (let s = 0; s < samplesPerRow; s++) {
        const hi = rawBytes[rowStart + s * 2]
        const lo = rawBytes[rowStart + s * 2 + 1]
        const val16 = (hi << 8) | lo
        out[dstRowStart + s] = scaleToByte ? Math.round((val16 * 255) / 65535) : hi
      }
    } else {
      // 1, 2, or 4 bits per component, MSB first per byte
      let bitOffset = 0
      const mask = (1 << bpc) - 1
      for (let s = 0; s < samplesPerRow; s++) {
        const byteIdx = rowStart + (bitOffset >> 3)
        const shift = 8 - bpc - (bitOffset & 7)
        const sample = (rawBytes[byteIdx] >> shift) & mask
        out[dstRowStart + s] = scaleToByte ? Math.round((sample * 255) / maxSample) : sample
        bitOffset += bpc
      }
    }

    if (decodeArray && decodeArray.length >= channels * 2 && scaleToByte) {
      for (let x = 0; x < width; x++) {
        for (let c = 0; c < channels; c++) {
          const dMin = decodeArray[c * 2]
          const dMax = decodeArray[c * 2 + 1]
          if (dMin !== 0 || dMax !== 1) {
            const idx = dstRowStart + x * channels + c
            const norm = out[idx] / 255
            const mapped = dMin + norm * (dMax - dMin)
            out[idx] = Math.max(0, Math.min(255, Math.round(mapped * 255)))
          }
        }
      }
    }
  }

  return out
}

function readDecodeArray(dict: PDFDict): number[] | undefined {
  const arr = dict.lookupMaybe(PDFName.of("Decode"), PDFArray) ?? dict.lookupMaybe(PDFName.of("D"), PDFArray)
  if (!arr) return undefined
  const nums: number[] = []
  for (let i = 0; i < arr.size(); i++) {
    const n = arr.lookupMaybe(i, PDFNumber)?.asNumber()
    if (n === undefined || !Number.isFinite(n)) return undefined
    nums.push(n)
  }
  return nums
}

function decodeSoftMaskAlpha(
  pdf: PDFDocument,
  smaskStream: PDFRawStream,
  expectedWidth: number,
  expectedHeight: number,
  budget: StreamBudget,
): { alpha: Uint8Array; matte?: number[] } | null {
  const dict = smaskStream.dict
  const w = dict.lookupMaybe(PDFName.of("Width"), PDFNumber)?.asNumber() ?? dict.lookupMaybe(PDFName.of("W"), PDFNumber)?.asNumber()
  const h = dict.lookupMaybe(PDFName.of("Height"), PDFNumber)?.asNumber() ?? dict.lookupMaybe(PDFName.of("H"), PDFNumber)?.asNumber()
  if (w !== expectedWidth || h !== expectedHeight) return null

  const bpc = dict.lookupMaybe(PDFName.of("BitsPerComponent"), PDFNumber)?.asNumber() ?? dict.lookupMaybe(PDFName.of("BPC"), PDFNumber)?.asNumber() ?? 8
  const { filters, decodeParms } = getStreamFilters(dict)
  if (filters.some((f) => EXOTIC_BROWSER_FILTERS.has(CANONICAL_FILTER_MAP[f] ?? f))) {
    return null
  }

  let data: Uint8Array = smaskStream.getContents()
  for (let i = 0; i < filters.length; i++) {
    data = applySingleFilter(pdf, data, filters[i], decodeParms[i], expectedWidth, budget)
  }
  const decodeArr = readDecodeArray(dict)
  const alpha = unpackImageSamplesTo8Bit(data, expectedWidth, expectedHeight, 1, bpc, true, decodeArr)

  let matte: number[] | undefined
  const matteArr = dict.lookupMaybe(PDFName.of("Matte"), PDFArray)
  if (matteArr) {
    const vals: number[] = []
    for (let i = 0; i < matteArr.size(); i++) {
      const v = matteArr.lookupMaybe(i, PDFNumber)?.asNumber()
      if (v !== undefined) vals.push(v)
    }
    if (vals.length) matte = vals
  }

  return { alpha, matte }
}

const STRIPPED_FALLBACK_IMAGE_KEYS = ["OC", "StructParent", "Metadata", "OPI", "PieceInfo"] as const

interface PendingFallbackImage {
  stream: PDFRawStream
  slotIndex: number
  objectKey: string
  resourceName: string
  pageNumber: number
  pages: number[]
  width: number
  height: number
  sourceFilter: string
  colorSpace: string
  bitsPerComponent: number
  hasAlpha: boolean
}

async function buildIsolatedFallbackPdf(
  srcPdf: PDFDocument,
  pending: PendingFallbackImage[],
): Promise<{
  fallbackTargets: FallbackPdfImageTarget[]
  fallbackPdfBytes: Uint8Array<ArrayBuffer>
}> {
  const fallbackDoc = await PDFDocument.create()
  const copier = PDFObjectCopier.for(srcPdf.context, fallbackDoc.context)
  const fallbackTargets: FallbackPdfImageTarget[] = []

  for (let i = 0; i < pending.length; i++) {
    const item = pending[i]
    const preparedStream = item.stream.clone(srcPdf.context)
    for (const key of STRIPPED_FALLBACK_IMAGE_KEYS) {
      preparedStream.dict.delete(PDFName.of(key))
    }
    preparedStream.dict.set(PDFName.of("Interpolate"), PDFBool.False)

    const copiedStream = copier.copy(preparedStream)
    const xObjRef = fallbackDoc.context.register(copiedStream)

    const unitScale = Math.max(1, Math.ceil(Math.max(item.width, item.height) / 4096))
    const pageW = item.width / unitScale
    const pageH = item.height / unitScale

    const page = fallbackDoc.addPage([pageW, pageH])
    const xObjectDict = PDFDict.withContext(fallbackDoc.context)
    xObjectDict.set(PDFName.of("Im0"), xObjRef)
    const resourcesDict = PDFDict.withContext(fallbackDoc.context)
    resourcesDict.set(PDFName.of("XObject"), xObjectDict)
    page.node.set(PDFName.Resources, resourcesDict)

    const contentStream = fallbackDoc.context.flateStream(
      `q 0 0 0 rg ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q`,
    )
    page.node.set(PDFName.Contents, fallbackDoc.context.register(contentStream))

    fallbackTargets.push({
      slotIndex: item.slotIndex,
      fallbackPageNumber: i + 1,
      objectKey: item.objectKey,
      resourceName: item.resourceName,
      pageNumber: item.pageNumber,
      pages: item.pages,
      width: item.width,
      height: item.height,
      sourceFilter: item.sourceFilter,
      colorSpace: item.colorSpace,
      bitsPerComponent: item.bitsPerComponent,
      hasAlpha: item.hasAlpha,
    })
  }

  const saved = await fallbackDoc.save({ useObjectStreams: false })
  const fallbackPdfBytes = new Uint8Array(saved.byteLength)
  fallbackPdfBytes.set(saved)
  return { fallbackTargets, fallbackPdfBytes }
}

/**
 * Extract embedded original images from a PDF document:
 * - `DCTDecode` JPEG streams without soft-masks (in standard RGB/Gray/CMYK color spaces) are extracted
 *   as raw original JPEG bytes (zero re-encoding loss).
 * - Lossless raster streams (`FlateDecode`, `LZWDecode`, `ASCII85Decode`, `RunLengthDecode`, uncompressed,
 *   including PNG/TIFF predictors, Indexed palettes, CMYK, and `SMask` transparency) are exported as lossless PNGs.
 * - Exotic / soft-masked / special-colorspace streams (`JPXDecode`, `JBIG2Decode`, `CCITTFaxDecode`,
 *   `DCTDecode + SMask`, `DCTDecode + Indexed/Separation/DeviceN`) are isolated per-XObject into
 *   `fallbackTargets` + `fallbackPdfBytes` so browser fallback never re-extracts normal images on mixed pages.
 */
export async function extractEmbeddedPdfImages(
  bytes: Uint8Array,
  options: ExtractEmbeddedImagesOptions = {},
): Promise<ExtractEmbeddedImagesResult> {
  const stem = sanitizeOutputStem(options.baseName, "pdf")
  const pdf = await loadPdfDocumentChecked(bytes, options.baseName ?? "document.pdf")
  const pageCount = pdf.getPageCount()
  const scannedPages = options.selectedPages?.length
    ? [...options.selectedPages]
    : parsePageSelection(options.selection ?? "", pageCount)

  for (const p of scannedPages) {
    if (!Number.isInteger(p) || p < 1 || p > pageCount) {
      throw new PdfToImageError("pageOutOfRange", String(p))
    }
  }

  const deduplicateShared = options.deduplicateShared ?? true
  const maskObjects = collectMaskObjectSet(pdf)
  const budget: StreamBudget = { totalBytes: 0 }

  interface CandidateRecord {
    stream: PDFRawStream
    refKey: string
    resourceName: string
    firstPage: number
    pages: number[]
  }

  const candidates: CandidateRecord[] = []
  const byStream = new Map<PDFRawStream, CandidateRecord>()
  const fallbackPageSet = new Set<number>()
  const pendingFallbacks: PendingFallbackImage[] = []

  for (const pageNumber of scannedPages) {
    const page = pdf.getPage(pageNumber - 1)
    const { entries } = collectPageImageStreams(pdf, page, maskObjects)
    for (const entry of entries) {
      if (deduplicateShared) {
        const existing = byStream.get(entry.stream)
        if (existing) {
          if (!existing.pages.includes(pageNumber)) existing.pages.push(pageNumber)
          continue
        }
      }
      const record: CandidateRecord = {
        stream: entry.stream,
        refKey: entry.refKey,
        resourceName: entry.resourceName,
        firstPage: pageNumber,
        pages: [pageNumber],
      }
      candidates.push(record)
      if (deduplicateShared) byStream.set(entry.stream, record)
    }
  }

  if (candidates.length > PDF_TO_IMAGE_LIMITS.maxExtractedImages) {
    throw new PdfToImageError("embeddedImageLimit", String(candidates.length))
  }

  const extracted: ExtractedPdfImageItem[] = []
  let totalOutputBytes = 0

  for (let idx = 0; idx < candidates.length; idx++) {
    const candidate = candidates[idx]
    const dict = candidate.stream.dict
    const width =
      dict.lookupMaybe(PDFName.of("Width"), PDFNumber)?.asNumber() ??
      dict.lookupMaybe(PDFName.of("W"), PDFNumber)?.asNumber() ??
      0
    const height =
      dict.lookupMaybe(PDFName.of("Height"), PDFNumber)?.asNumber() ??
      dict.lookupMaybe(PDFName.of("H"), PDFNumber)?.asNumber() ??
      0

    if (
      !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) ||
      width < 1 ||
      height < 1
    ) {
      throw new PdfToImageError("invalidPdf", `Invalid embedded image dimensions on page ${candidate.firstPage}`)
    }
    if (width * height > PDF_TO_IMAGE_LIMITS.maxEmbeddedImagePixels) {
      throw new PdfToImageError("pageDimensionLimit", `${width}x${height}`)
    }

    const isImageMask =
      dict.lookupMaybe(PDFName.of("ImageMask"), PDFBool)?.asBoolean() === true ||
      dict.lookupMaybe(PDFName.of("IM"), PDFBool)?.asBoolean() === true
    const bpc =
      dict.lookupMaybe(PDFName.of("BitsPerComponent"), PDFNumber)?.asNumber() ??
      dict.lookupMaybe(PDFName.of("BPC"), PDFNumber)?.asNumber() ??
      (isImageMask ? 1 : 8)

    const { filters, decodeParms } = getStreamFilters(dict)
    const canonicalFilters = filters.map((f) => CANONICAL_FILTER_MAP[f] ?? f)
    const primaryFilter = canonicalFilters[canonicalFilters.length - 1] ?? "Raw"

    const smaskObj = dict.lookup(PDFName.of("SMask"))
    const maskObj = dict.lookup(PDFName.of("Mask"))
    const hasAlphaMask = Boolean(
      smaskObj instanceof PDFRawStream || maskObj instanceof PDFRawStream || maskObj instanceof PDFArray,
    )

    if (canonicalFilters.some((f) => EXOTIC_BROWSER_FILTERS.has(f))) {
      let exoticCsLabel = isImageMask ? "ImageMask" : "Auto"
      try {
        const resolved = resolveColorSpace(
          pdf,
          dict.get(PDFName.of("ColorSpace")) ?? dict.get(PDFName.of("CS")),
          isImageMask,
          budget,
        )
        if (resolved) exoticCsLabel = resolved.label
      } catch {
        // Defer exotic color space decoding to PDF.js fallback
      }
      for (const p of candidate.pages) fallbackPageSet.add(p)
      pendingFallbacks.push({
        stream: candidate.stream,
        slotIndex: idx,
        objectKey: candidate.refKey,
        resourceName: candidate.resourceName,
        pageNumber: candidate.firstPage,
        pages: candidate.pages,
        width,
        height,
        sourceFilter: primaryFilter,
        colorSpace: exoticCsLabel,
        bitsPerComponent: bpc,
        hasAlpha: hasAlphaMask || isImageMask,
      })
      options.onProgress?.(idx + 1, candidates.length)
      continue
    }

    const csInfo = resolveColorSpace(
      pdf,
      dict.get(PDFName.of("ColorSpace")) ?? dict.get(PDFName.of("CS")),
      isImageMask,
      budget,
    )

    // Case 1: Direct lossless JPEG extraction (`DCTDecode` without alpha mask and with non-indexed standard colorSpace)
    if (
      primaryFilter === "DCTDecode" &&
      !hasAlphaMask &&
      csInfo !== null &&
      csInfo.kind !== "indexed"
    ) {
      let jpegBytes: Uint8Array = candidate.stream.getContents()
      for (let fIdx = 0; fIdx < canonicalFilters.length - 1; fIdx++) {
        jpegBytes = applySingleFilter(
          pdf,
          jpegBytes,
          canonicalFilters[fIdx],
          decodeParms[fIdx],
          width,
          budget,
        )
      }
      if (jpegBytes.length >= 4 && jpegBytes[0] === 0xff && jpegBytes[1] === 0xd8) {
        const copied = new Uint8Array(jpegBytes.length)
        copied.set(jpegBytes)
        totalOutputBytes += copied.byteLength
        if (totalOutputBytes > PDF_TO_IMAGE_LIMITS.outputBytes) {
          throw new PdfToImageError("outputTooLarge")
        }
        const itemIndex = extracted.length + 1
        extracted.push({
          index: itemIndex,
          slotIndex: idx,
          objectKey: candidate.refKey,
          resourceName: candidate.resourceName,
          pageNumber: candidate.firstPage,
          pages: candidate.pages,
          width,
          height,
          format: "jpeg",
          mimeType: "image/jpeg",
          extension: "jpg",
          sourceFilter: "DCTDecode",
          colorSpace: csInfo.label,
          bitsPerComponent: bpc,
          hasAlpha: false,
          losslessDirect: true,
          fileName: `${stem}_p${String(candidate.firstPage).padStart(3, "0")}_img${String(itemIndex).padStart(3, "0")}.jpg`,
          bytes: copied,
        })
        options.onProgress?.(idx + 1, candidates.length)
        continue
      }
    }

    // If DCTDecode has SMask / Indexed / Separation / DeviceN, or raster stream has unsupported colorSpace, isolate for browser fallback
    if (primaryFilter === "DCTDecode" || !csInfo) {
      for (const p of candidate.pages) fallbackPageSet.add(p)
      pendingFallbacks.push({
        stream: candidate.stream,
        slotIndex: idx,
        objectKey: candidate.refKey,
        resourceName: candidate.resourceName,
        pageNumber: candidate.firstPage,
        pages: candidate.pages,
        width,
        height,
        sourceFilter: primaryFilter,
        colorSpace: csInfo?.label ?? "Custom",
        bitsPerComponent: bpc,
        hasAlpha: hasAlphaMask || isImageMask,
      })
      options.onProgress?.(idx + 1, candidates.length)
      continue
    }

    // Case 2: Lossless raster stream -> PNG export
    let decodedBytes: Uint8Array = candidate.stream.getContents()
    for (let fIdx = 0; fIdx < canonicalFilters.length; fIdx++) {
      decodedBytes = applySingleFilter(
        pdf,
        decodedBytes,
        canonicalFilters[fIdx],
        decodeParms[fIdx],
        width,
        budget,
      )
    }

    const decodeArr = readDecodeArray(dict)
    const samples = unpackImageSamplesTo8Bit(
      decodedBytes,
      width,
      height,
      csInfo.channels,
      bpc,
      csInfo.kind !== "indexed",
      decodeArr,
    )

    let smaskDecoded: { alpha: Uint8Array; matte?: number[] } | null = null
    if (smaskObj instanceof PDFRawStream) {
      smaskDecoded = decodeSoftMaskAlpha(pdf, smaskObj, width, height, budget)
    }

    let colorKeyMask: number[] | undefined
    if (!smaskDecoded && maskObj instanceof PDFArray && maskObj.size() === csInfo.channels * 2) {
      const bounds: number[] = []
      for (let i = 0; i < maskObj.size(); i++) {
        const n = maskObj.lookupMaybe(i, PDFNumber)?.asNumber()
        if (n !== undefined) bounds.push(n)
      }
      if (bounds.length === csInfo.channels * 2) colorKeyMask = bounds
    }

    const pixelCount = width * height
    const withAlpha = Boolean(smaskDecoded || colorKeyMask)
    let pngBytes: Uint8Array<ArrayBuffer>

    if (csInfo.kind === "gray" && !withAlpha) {
      pngBytes = encodePixelsToPng(samples, width, height, 1)
    } else if (csInfo.kind === "gray" && withAlpha) {
      const ga = new Uint8Array(pixelCount * 2)
      const matteG = smaskDecoded?.matte?.[0]
      for (let p = 0; p < pixelCount; p++) {
        let g = samples[p]
        const a = smaskDecoded
          ? smaskDecoded.alpha[p]
          : colorKeyMask && g >= colorKeyMask[0] && g <= colorKeyMask[1]
            ? 0
            : 255
        if (matteG !== undefined && a > 0 && a < 255) {
          const m255 = matteG * 255
          g = Math.max(0, Math.min(255, Math.round(m255 + ((g - m255) * 255) / a)))
        }
        ga[p * 2] = g
        ga[p * 2 + 1] = a
      }
      pngBytes = encodePixelsToPng(ga, width, height, 2)
    } else {
      const outChannels = withAlpha ? 4 : 3
      const outPixels = new Uint8Array(pixelCount * outChannels)
      const palette = csInfo.paletteRgb
      const matte = smaskDecoded?.matte

      for (let p = 0; p < pixelCount; p++) {
        let r = 0
        let g = 0
        let b = 0
        if (csInfo.kind === "rgb") {
          r = samples[p * 3]
          g = samples[p * 3 + 1]
          b = samples[p * 3 + 2]
        } else if (csInfo.kind === "cmyk") {
          const c = samples[p * 4]
          const m = samples[p * 4 + 1]
          const y = samples[p * 4 + 2]
          const k = samples[p * 4 + 3]
          r = Math.round(((255 - c) * (255 - k)) / 255)
          g = Math.round(((255 - m) * (255 - k)) / 255)
          b = Math.round(((255 - y) * (255 - k)) / 255)
        } else if (csInfo.kind === "indexed" && palette) {
          const clampedIdx = Math.min(samples[p], csInfo.hival ?? 255) * 3
          r = palette[clampedIdx] ?? 0
          g = palette[clampedIdx + 1] ?? 0
          b = palette[clampedIdx + 2] ?? 0
        }

        if (withAlpha) {
          let a = 255
          if (smaskDecoded) {
            a = smaskDecoded.alpha[p]
            if (matte && matte.length >= 3 && a > 0 && a < 255) {
              const mr = matte[0] * 255
              const mg = matte[1] * 255
              const mb = matte[2] * 255
              r = Math.max(0, Math.min(255, Math.round(mr + ((r - mr) * 255) / a)))
              g = Math.max(0, Math.min(255, Math.round(mg + ((g - mg) * 255) / a)))
              b = Math.max(0, Math.min(255, Math.round(mb + ((b - mb) * 255) / a)))
            }
          } else if (colorKeyMask) {
            if (csInfo.kind === "indexed") {
              const idxVal = samples[p]
              if (idxVal >= colorKeyMask[0] && idxVal <= colorKeyMask[1]) a = 0
            } else if (
              r >= colorKeyMask[0] &&
              r <= colorKeyMask[1] &&
              g >= colorKeyMask[2] &&
              g <= colorKeyMask[3] &&
              b >= colorKeyMask[4] &&
              b <= colorKeyMask[5]
            ) {
              a = 0
            }
          }
          const dst = p * 4
          outPixels[dst] = r
          outPixels[dst + 1] = g
          outPixels[dst + 2] = b
          outPixels[dst + 3] = a
        } else {
          const dst = p * 3
          outPixels[dst] = r
          outPixels[dst + 1] = g
          outPixels[dst + 2] = b
        }
      }

      pngBytes = encodePixelsToPng(outPixels, width, height, outChannels)
    }

    totalOutputBytes += pngBytes.byteLength
    if (totalOutputBytes > PDF_TO_IMAGE_LIMITS.outputBytes) {
      throw new PdfToImageError("outputTooLarge")
    }

    const itemIndex = extracted.length + 1
    extracted.push({
      index: itemIndex,
      slotIndex: idx,
      objectKey: candidate.refKey,
      resourceName: candidate.resourceName,
      pageNumber: candidate.firstPage,
      pages: candidate.pages,
      width,
      height,
      format: "png",
      mimeType: "image/png",
      extension: "png",
      sourceFilter: primaryFilter,
      colorSpace: csInfo.label,
      bitsPerComponent: bpc,
      hasAlpha: withAlpha,
      losslessDirect: false,
      fileName: `${stem}_p${String(candidate.firstPage).padStart(3, "0")}_img${String(itemIndex).padStart(3, "0")}.png`,
      bytes: pngBytes,
    })
    options.onProgress?.(idx + 1, candidates.length)
  }

  let fallbackTargets: FallbackPdfImageTarget[] = []
  let fallbackPdfBytes: Uint8Array<ArrayBuffer> | undefined
  if (pendingFallbacks.length > 0) {
    const built = await buildIsolatedFallbackPdf(pdf, pendingFallbacks)
    fallbackTargets = built.fallbackTargets
    fallbackPdfBytes = built.fallbackPdfBytes
  }

  return {
    images: extracted,
    fallbackPages: [...fallbackPageSet].sort((a, b) => a - b),
    fallbackTargets,
    fallbackPdfBytes,
    pageCount,
    scannedPages,
  }
}

// Compact standards-compliant 48x32 baseline RGB JPEG for built-in sample PDF
const SAMPLE_JPEG_BASE64 =
  "/9j/2wBDAAQDAwMDAgQDAwMEBAQFBgoGBgUFBgwICQcKDgwPDg4MDQ0PERYTDxAVEQ0NExoTFRcYGRkZDxIbHRsYHRYYGRj/2wBDAQQEBAYFBgsGBgsYEA0QGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBj/wAARCAAgADADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAABQb/xAAZEAACAwEAAAAAAAAAAAAAAAAAAwQiMSH/xAAYAQEBAAMAAAAAAAAAAAAAAAAHBQEGCP/EABkRAAIDAQAAAAAAAAAAAAAAAAAEAwUhMf/aAAwDAQACEQMRAD8AgkQcqKIg5USRByomiDnBNmcNDrX+aGog5wTRBzgkiDlRNEHOEmZwQK1/mhqIOcE0QcqJog5UTRBypKmcECtf5pCog5UTRBzgkiDnBNEHKmZnDkqtf5oaiDnBNEHOCSIOcFEQcqSZnBArX+aGIg5UTRByomiDlRNEHKkmZwQK1/mn/9k="

function base64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(b64, "base64")
    const out = new Uint8Array(buf.length)
    out.set(buf)
    return out
  }
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/**
 * Dynamically build a 3-page sample PDF containing vector typography, cards,
 * an embedded RGBA PNG (`FlateDecode` + `SMask`), and an embedded `DCTDecode` JPEG.
 */
export async function createPdfToImageSample(): Promise<Uint8Array<ArrayBuffer>> {
  const doc = await PDFDocument.create()
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold)
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica)

  // Build a 64x64 RGBA PNG badge with alpha transparency
  const badgeW = 64
  const badgeH = 64
  const rgba = new Uint8Array(badgeW * badgeH * 4)
  for (let y = 0; y < badgeH; y++) {
    for (let x = 0; x < badgeW; x++) {
      const dx = x - 31.5
      const dy = y - 31.5
      const dist = Math.sqrt(dx * dx + dy * dy)
      const dst = (y * badgeW + x) * 4
      if (dist <= 29) {
        rgba[dst] = Math.round(28 + (x / badgeW) * 60)
        rgba[dst + 1] = Math.round(132 + (y / badgeH) * 68)
        rgba[dst + 2] = 114
        rgba[dst + 3] = dist > 27.5 ? Math.round((29 - dist) * 170) : 255
      }
    }
  }
  const pngBytes = encodePixelsToPng(rgba, badgeW, badgeH, 4)
  const embeddedPng = await doc.embedPng(pngBytes)
  const embeddedJpg = await doc.embedJpg(base64ToUint8Array(SAMPLE_JPEG_BASE64))

  const pageThemes = [
    {
      title: "Page 1 · High-DPI Raster & PNG Badge",
      subtitle: "Export pages at 72 / 150 / 300 DPI or extract embedded lossless images.",
      accent: rgb(0.11, 0.43, 0.37),
    },
    {
      title: "Page 2 · Seamless Stitching & Raw JPEG",
      subtitle: "Combine selected pages vertically with margin, spacing, and Canvas guardrails.",
      accent: rgb(0.16, 0.34, 0.56),
    },
    {
      title: "Page 3 · Vector Charts & Layout Check",
      subtitle: "100% local processing in your browser — zero server uploads.",
      accent: rgb(0.47, 0.26, 0.16),
    },
  ]

  for (let i = 0; i < pageThemes.length; i++) {
    const theme = pageThemes[i]
    const page = doc.addPage([595.28, 420])
    page.drawRectangle({
      x: 28,
      y: 316,
      width: 539.28,
      height: 76,
      color: theme.accent,
    })
    page.drawText(theme.title, {
      x: 46,
      y: 360,
      size: 18,
      font: fontBold,
      color: rgb(1, 1, 1),
    })
    page.drawText(theme.subtitle, {
      x: 46,
      y: 334,
      size: 11,
      font: fontRegular,
      color: rgb(0.92, 0.96, 0.95),
    })

    page.drawRectangle({
      x: 28,
      y: 36,
      width: 539.28,
      height: 256,
      color: rgb(0.97, 0.98, 0.97),
      borderColor: rgb(0.82, 0.85, 0.83),
      borderWidth: 1,
    })

    if (i === 0) {
      page.drawImage(embeddedPng, { x: 52, y: 176, width: 88, height: 88 })
      page.drawText("Embedded RGBA PNG (FlateDecode + SMask, 64 x 64 px)", {
        x: 160,
        y: 232,
        size: 13,
        font: fontBold,
        color: rgb(0.12, 0.16, 0.15),
      })
      page.drawText("Alpha channel is preserved losslessly during extraction.", {
        x: 160,
        y: 208,
        size: 11,
        font: fontRegular,
        color: rgb(0.3, 0.35, 0.34),
      })
    } else if (i === 1) {
      page.drawImage(embeddedJpg, { x: 52, y: 184, width: 132, height: 88 })
      page.drawText("Embedded Baseline JPEG (DCTDecode, 48 x 32 px)", {
        x: 204,
        y: 232,
        size: 13,
        font: fontBold,
        color: rgb(0.12, 0.16, 0.15),
      })
      page.drawText("Extracted directly as original JPEG bytes without re-compression.", {
        x: 204,
        y: 208,
        size: 11,
        font: fontRegular,
        color: rgb(0.3, 0.35, 0.34),
      })
    } else {
      for (let bar = 0; bar < 5; bar++) {
        const barH = 44 + bar * 28
        page.drawRectangle({
          x: 60 + bar * 92,
          y: 72,
          width: 56,
          height: barH,
          color: theme.accent,
        })
        page.drawText(`Q${bar + 1}`, {
          x: 78 + bar * 92,
          y: 52,
          size: 10,
          font: fontBold,
          color: rgb(0.25, 0.28, 0.28),
        })
      }
      page.drawText("Pure Vector Page · Ideal for DPI comparison & stitched strip bottom", {
        x: 60,
        y: 256,
        size: 12,
        font: fontBold,
        color: rgb(0.15, 0.18, 0.18),
      })
    }

    page.drawText(`Sample Document · Page ${i + 1} / 3`, {
      x: 46,
      y: 52,
      size: 9,
      font: fontRegular,
      color: rgb(0.45, 0.48, 0.47),
      rotate: degrees(0),
    })
  }

  const saved = await doc.save()
  const result = new Uint8Array(saved.byteLength)
  result.set(saved)
  return result
}
