import { zlibSync } from "fflate"
import { crc32 } from "./compression-files"

export const FAVICON_WORKER_ERR_PREFIX = "FAVICON_GEN_ERR::"

export const ICO_AVAILABLE_SIZES = [16, 32, 48, 64, 128, 256] as const
export type IcoLayerSize = (typeof ICO_AVAILABLE_SIZES)[number]

export const DEFAULT_ICO_SIZES: readonly IcoLayerSize[] = [16, 32, 48]

export const FAVICON_LIMITS = {
  maxInputBytes: 25 * 1024 * 1024,
  maxSvgBytes: 2 * 1024 * 1024,
  maxSourceWidth: 16_384,
  maxSourceHeight: 16_384,
  maxSourcePixels: 24_000_000,
  maxZipOutputBytes: 64 * 1024 * 1024,
  maxBadgeGraphemes: 4,
  maxBadgeRawLength: 64,
  maxAppNameLength: 120,
  maxShortNameLength: 40,
  maxPathPrefixLength: 200,
} as const

export type FaviconInputMode = "badge" | "logo"
export type FaviconBgStyle = "transparent" | "solid" | "gradient"
export type FaviconShapePreset = "square" | "rounded" | "circle" | "custom"
export type BadgeFontFamilyId = "sans" | "serif" | "mono" | "rounded"
export type BadgeFontWeight = 400 | 600 | 700 | 800
export type ManifestFilename = "site.webmanifest" | "manifest.webmanifest"
export type RasterImageFormat = "png" | "jpeg" | "webp"

export type FaviconGeneratorErrorCode =
  | "emptyFile"
  | "inputTooLarge"
  | "unsupportedFormat"
  | "corruptImage"
  | "invalidSvg"
  | "imageTooLarge"
  | "emptyBadgeText"
  | "badgeTextTooLong"
  | "missingLogo"
  | "invalidIcoLayers"
  | "invalidIcoData"
  | "invalidOptions"
  | "invalidDataUrl"
  | "outputTooLarge"
  | "canvasUnavailable"
  | "cancelled"
  | "timeout"
  | "workerFailed"

export class FaviconGeneratorError extends Error {
  constructor(
    public readonly code: FaviconGeneratorErrorCode,
    public readonly detail = "",
  ) {
    super([code, detail].filter(Boolean).join(": "))
    this.name = "FaviconGeneratorError"
  }
}

export interface BadgeDesignOptions {
  text: string
  fontFamily: BadgeFontFamilyId
  fontWeight: BadgeFontWeight
  fontSizePct: number
  textColor: string
  bgStyle: FaviconBgStyle
  bgColor: string
  bgColorEnd: string
  gradientAngleDeg: number
  paddingPct: number
  shape: FaviconShapePreset
  cornerRadiusPct: number
  includeSvg: boolean
  adaptiveSvgDarkMode: boolean
  darkBgColor: string
  darkBgColorEnd: string
  darkTextColor: string
}

export interface LogoFrameOptions {
  bgStyle: FaviconBgStyle
  bgColor: string
  bgColorEnd: string
  gradientAngleDeg: number
  paddingPct: number
  shape: FaviconShapePreset
  cornerRadiusPct: number
  includeSvg: boolean
}

export interface PlatformIconOptions {
  icoSizes: readonly IcoLayerSize[]
  appleBackgroundColor: string
  applePaddingPct: number
  maskableBackgroundColor: string
  maskablePaddingPct: number
}

export interface WebManifestOptions {
  appName: string
  shortName: string
  themeColor: string
  backgroundColor: string
  pathPrefix: string
  manifestFilename: ManifestFilename
}

export const DEFAULT_BADGE_OPTIONS: BadgeDesignOptions = {
  text: "栈",
  fontFamily: "sans",
  fontWeight: 700,
  fontSizePct: 58,
  textColor: "#ffffff",
  bgStyle: "gradient",
  bgColor: "#4a8135",
  bgColorEnd: "#2e5921",
  gradientAngleDeg: 135,
  paddingPct: 10,
  shape: "rounded",
  cornerRadiusPct: 22,
  includeSvg: true,
  adaptiveSvgDarkMode: true,
  darkBgColor: "#66b269",
  darkBgColorEnd: "#326425",
  darkTextColor: "#0c140a",
}

export const DEFAULT_LOGO_FRAME_OPTIONS: LogoFrameOptions = {
  bgStyle: "transparent",
  bgColor: "#ffffff",
  bgColorEnd: "#e2e8f0",
  gradientAngleDeg: 135,
  paddingPct: 6,
  shape: "square",
  cornerRadiusPct: 0,
  includeSvg: true,
}

export const DEFAULT_PLATFORM_OPTIONS: PlatformIconOptions = {
  icoSizes: [...DEFAULT_ICO_SIZES],
  appleBackgroundColor: "#ffffff",
  applePaddingPct: 12,
  maskableBackgroundColor: "#4a8135",
  maskablePaddingPct: 18,
}

export const DEFAULT_MANIFEST_OPTIONS: WebManifestOptions = {
  appName: "My Web App",
  shortName: "WebApp",
  themeColor: "#40702e",
  backgroundColor: "#fdfdf5",
  pathPrefix: "/",
  manifestFilename: "site.webmanifest",
}

export interface BadgePreset {
  id: string
  badge: Partial<BadgeDesignOptions>
  appleBackgroundColor: string
  maskableBackgroundColor: string
  themeColor: string
}

export const BADGE_PRESETS: readonly BadgePreset[] = [
  {
    id: "matcha",
    badge: {
      text: "栈",
      fontFamily: "sans",
      fontWeight: 700,
      fontSizePct: 58,
      textColor: "#ffffff",
      bgStyle: "gradient",
      bgColor: "#4a8135",
      bgColorEnd: "#2e5921",
      gradientAngleDeg: 135,
      paddingPct: 10,
      shape: "rounded",
      cornerRadiusPct: 22,
      darkBgColor: "#66b269",
      darkBgColorEnd: "#326425",
      darkTextColor: "#0c140a",
    },
    appleBackgroundColor: "#4a8135",
    maskableBackgroundColor: "#4a8135",
    themeColor: "#40702e",
  },
  {
    id: "rocket",
    badge: {
      text: "🚀",
      fontFamily: "sans",
      fontWeight: 700,
      fontSizePct: 62,
      textColor: "#ffffff",
      bgStyle: "gradient",
      bgColor: "#4f46e5",
      bgColorEnd: "#7c3aed",
      gradientAngleDeg: 135,
      paddingPct: 12,
      shape: "rounded",
      cornerRadiusPct: 24,
      darkBgColor: "#6366f1",
      darkBgColorEnd: "#9333ea",
      darkTextColor: "#ffffff",
    },
    appleBackgroundColor: "#4f46e5",
    maskableBackgroundColor: "#4f46e5",
    themeColor: "#4f46e5",
  },
  {
    id: "ai",
    badge: {
      text: "AI",
      fontFamily: "rounded",
      fontWeight: 800,
      fontSizePct: 54,
      textColor: "#ffffff",
      bgStyle: "gradient",
      bgColor: "#0f766e",
      bgColorEnd: "#0284c7",
      gradientAngleDeg: 135,
      paddingPct: 10,
      shape: "circle",
      cornerRadiusPct: 50,
      darkBgColor: "#14b8a6",
      darkBgColorEnd: "#38bdf8",
      darkTextColor: "#042f2e",
    },
    appleBackgroundColor: "#0f766e",
    maskableBackgroundColor: "#0f766e",
    themeColor: "#0f766e",
  },
  {
    id: "js",
    badge: {
      text: "JS",
      fontFamily: "mono",
      fontWeight: 800,
      fontSizePct: 56,
      textColor: "#111827",
      bgStyle: "solid",
      bgColor: "#f59e0b",
      bgColorEnd: "#d97706",
      gradientAngleDeg: 135,
      paddingPct: 10,
      shape: "square",
      cornerRadiusPct: 0,
      darkBgColor: "#fbbf24",
      darkBgColorEnd: "#f59e0b",
      darkTextColor: "#0f172a",
    },
    appleBackgroundColor: "#f59e0b",
    maskableBackgroundColor: "#f59e0b",
    themeColor: "#f59e0b",
  },
  {
    id: "spark",
    badge: {
      text: "⚡",
      fontFamily: "sans",
      fontWeight: 700,
      fontSizePct: 60,
      textColor: "#fde047",
      bgStyle: "gradient",
      bgColor: "#0f172a",
      bgColorEnd: "#334155",
      gradientAngleDeg: 135,
      paddingPct: 10,
      shape: "rounded",
      cornerRadiusPct: 22,
      darkBgColor: "#1e293b",
      darkBgColorEnd: "#475569",
      darkTextColor: "#fef08a",
    },
    appleBackgroundColor: "#0f172a",
    maskableBackgroundColor: "#0f172a",
    themeColor: "#0f172a",
  },
] as const

export const BADGE_FONT_STACKS: Record<BadgeFontFamilyId, string> = {
  sans: 'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif',
  serif: 'Georgia, "Noto Serif SC", "Songti SC", "SimSun", serif',
  mono: 'ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, "Liberation Mono", monospace',
  rounded: '"SF Pro Rounded", ui-rounded, "Hiragino Maru Gothic ProN", "PingFang SC", system-ui, sans-serif',
}

export const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const

function asciiSlice(bytes: Uint8Array, start: number, end: number): string {
  let out = ""
  const limit = Math.min(bytes.length, end)
  for (let i = start; i < limit; i++) {
    out += String.fromCharCode(bytes[i])
  }
  return out
}

export function sanitizeOutputStem(filename: string, fallback = "favicon"): string {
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

// ============================================================================
// Grapheme & Validation Helpers
// ============================================================================

export function splitGraphemes(input: string): string[] {
  const normalized = input.trim()
  if (!normalized) return []
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" })
    return Array.from(segmenter.segment(normalized), (s) => s.segment)
  }
  return Array.from(normalized)
}

export function countGraphemes(input: string): number {
  return splitGraphemes(input).length
}

export function sliceGraphemes(input: string, maxCount: number): string {
  if (maxCount <= 0) return ""
  return splitGraphemes(input).slice(0, maxCount).join("")
}

export function normalizeHexColor(value: string, fallback = "#000000"): string {
  const trimmed = value.trim()
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toLowerCase()
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    const r = trimmed[1]
    const g = trimmed[2]
    const b = trimmed[3]
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase()
  }
  return fallback
}

export function resolveCornerRadiusPct(shape: FaviconShapePreset, customPct: number): number {
  if (shape === "square") return 0
  if (shape === "rounded") return 22
  if (shape === "circle") return 50
  return Math.max(0, Math.min(50, Math.round(customPct)))
}

export function validateBadgeOptions(input: BadgeDesignOptions): BadgeDesignOptions {
  if (input.text.length > FAVICON_LIMITS.maxBadgeRawLength) {
    throw new FaviconGeneratorError("badgeTextTooLong")
  }
  const trimmed = input.text.trim()
  if (!trimmed) {
    throw new FaviconGeneratorError("emptyBadgeText")
  }
  const graphemes = splitGraphemes(trimmed)
  if (graphemes.length > FAVICON_LIMITS.maxBadgeGraphemes) {
    throw new FaviconGeneratorError("badgeTextTooLong", `${graphemes.length}/${FAVICON_LIMITS.maxBadgeGraphemes}`)
  }

  const fontSizePct = Number(input.fontSizePct)
  const paddingPct = Number(input.paddingPct)
  const cornerRadiusPct = Number(input.cornerRadiusPct)
  const gradientAngleDeg = Number(input.gradientAngleDeg)
  if (
    !Number.isFinite(fontSizePct) ||
    fontSizePct < 20 ||
    fontSizePct > 92 ||
    !Number.isFinite(paddingPct) ||
    paddingPct < 0 ||
    paddingPct > 40 ||
    !Number.isFinite(cornerRadiusPct) ||
    cornerRadiusPct < 0 ||
    cornerRadiusPct > 50 ||
    !Number.isFinite(gradientAngleDeg)
  ) {
    throw new FaviconGeneratorError("invalidOptions")
  }

  return {
    ...input,
    text: trimmed,
    fontSizePct: Math.round(fontSizePct),
    paddingPct: Math.round(paddingPct),
    cornerRadiusPct: resolveCornerRadiusPct(input.shape, cornerRadiusPct),
    gradientAngleDeg: ((Math.round(gradientAngleDeg) % 360) + 360) % 360,
    textColor: normalizeHexColor(input.textColor, "#ffffff"),
    bgColor: normalizeHexColor(input.bgColor, "#4a8135"),
    bgColorEnd: normalizeHexColor(input.bgColorEnd, "#2e5921"),
    darkBgColor: normalizeHexColor(input.darkBgColor, "#66b269"),
    darkBgColorEnd: normalizeHexColor(input.darkBgColorEnd, "#326425"),
    darkTextColor: normalizeHexColor(input.darkTextColor, "#0c140a"),
  }
}

export function validateLogoFrameOptions(input: LogoFrameOptions): LogoFrameOptions {
  const paddingPct = Number(input.paddingPct)
  const cornerRadiusPct = Number(input.cornerRadiusPct)
  const gradientAngleDeg = Number(input.gradientAngleDeg)
  if (
    !Number.isFinite(paddingPct) ||
    paddingPct < 0 ||
    paddingPct > 40 ||
    !Number.isFinite(cornerRadiusPct) ||
    cornerRadiusPct < 0 ||
    cornerRadiusPct > 50 ||
    !Number.isFinite(gradientAngleDeg)
  ) {
    throw new FaviconGeneratorError("invalidOptions")
  }
  return {
    ...input,
    paddingPct: Math.round(paddingPct),
    cornerRadiusPct: resolveCornerRadiusPct(input.shape, cornerRadiusPct),
    gradientAngleDeg: ((Math.round(gradientAngleDeg) % 360) + 360) % 360,
    bgColor: normalizeHexColor(input.bgColor, "#ffffff"),
    bgColorEnd: normalizeHexColor(input.bgColorEnd, "#e2e8f0"),
  }
}

export function validateIcoLayerSizes(sizes: readonly number[]): IcoLayerSize[] {
  if (!Array.isArray(sizes) || sizes.length === 0) {
    throw new FaviconGeneratorError("invalidIcoLayers", "At least one ICO layer is required")
  }
  const allowed = new Set<number>(ICO_AVAILABLE_SIZES)
  const unique = new Set<IcoLayerSize>()
  for (const size of sizes) {
    if (!Number.isInteger(size) || !allowed.has(size)) {
      throw new FaviconGeneratorError("invalidIcoLayers", `Unsupported ICO layer size: ${size}`)
    }
    unique.add(size as IcoLayerSize)
  }
  return [...unique].sort((a, b) => a - b)
}

export function validatePlatformOptions(input: PlatformIconOptions): PlatformIconOptions {
  const icoSizes = validateIcoLayerSizes(input.icoSizes)
  const applePaddingPct = Number(input.applePaddingPct)
  const maskablePaddingPct = Number(input.maskablePaddingPct)
  if (
    !Number.isFinite(applePaddingPct) ||
    applePaddingPct < 0 ||
    applePaddingPct > 35 ||
    !Number.isFinite(maskablePaddingPct) ||
    maskablePaddingPct < 5 ||
    maskablePaddingPct > 35
  ) {
    throw new FaviconGeneratorError("invalidOptions")
  }
  return {
    icoSizes,
    appleBackgroundColor: normalizeHexColor(input.appleBackgroundColor, "#ffffff"),
    applePaddingPct: Math.round(applePaddingPct),
    maskableBackgroundColor: normalizeHexColor(input.maskableBackgroundColor, "#4a8135"),
    maskablePaddingPct: Math.round(maskablePaddingPct),
  }
}

// ============================================================================
// Source Dimension & Format Inspection (DoS / Resource Budget Guard)
// ============================================================================

export function validateSourceDimensions(width: number, height: number): void {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1
  ) {
    throw new FaviconGeneratorError("corruptImage", `${width}x${height}`)
  }
  if (
    width > FAVICON_LIMITS.maxSourceWidth ||
    height > FAVICON_LIMITS.maxSourceHeight ||
    width * height > FAVICON_LIMITS.maxSourcePixels
  ) {
    throw new FaviconGeneratorError("imageTooLarge", `${width}x${height}`)
  }
}

export function detectRasterFormat(bytes: Uint8Array): RasterImageFormat | null {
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

function inspectPngDimensions(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 33) throw new FaviconGeneratorError("corruptImage", "PNG too small")
  if (asciiSlice(bytes, 12, 16) !== "IHDR") {
    throw new FaviconGeneratorError("corruptImage", "PNG missing IHDR")
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const ihdrLen = view.getUint32(8, false)
  if (ihdrLen !== 13) throw new FaviconGeneratorError("corruptImage", "Invalid PNG IHDR length")
  const width = view.getUint32(16, false)
  const height = view.getUint32(20, false)
  validateSourceDimensions(width, height)
  return { width, height }
}

const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
])

function inspectJpegDimensions(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let pos = 2
  while (pos < bytes.length) {
    if (bytes[pos] !== 0xff) throw new FaviconGeneratorError("corruptImage", "Invalid JPEG marker")
    while (pos < bytes.length && bytes[pos] === 0xff) pos++
    if (pos >= bytes.length) break
    const marker = bytes[pos++]
    if (marker === 0xd9 || marker === 0xda) break
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue
    if (pos + 2 > bytes.length) throw new FaviconGeneratorError("corruptImage", "Truncated JPEG segment")
    const segLen = view.getUint16(pos, false)
    if (segLen < 2 || pos + segLen > bytes.length) {
      throw new FaviconGeneratorError("corruptImage", "Malformed JPEG segment length")
    }
    if (JPEG_SOF_MARKERS.has(marker) && segLen >= 8) {
      const height = view.getUint16(pos + 3, false)
      const width = view.getUint16(pos + 5, false)
      validateSourceDimensions(width, height)
      return { width, height }
    }
    pos += segLen
  }
  throw new FaviconGeneratorError("corruptImage", "JPEG missing SOF frame")
}

function inspectWebpDimensions(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const riffSize = view.getUint32(4, true)
  const riffEnd = 8 + riffSize
  if (riffSize < 12 || riffEnd > bytes.length) {
    throw new FaviconGeneratorError("corruptImage", "Truncated RIFF WebP container")
  }
  for (let p = 12; p + 8 <= riffEnd; ) {
    const tag = asciiSlice(bytes, p, p + 4)
    const len = view.getUint32(p + 4, true)
    const start = p + 8
    if (start + len > riffEnd) {
      throw new FaviconGeneratorError("corruptImage", "Truncated WebP chunk")
    }
    if (tag === "VP8X" && len >= 10) {
      const u24 = (off: number) => bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16)
      const width = u24(start + 4) + 1
      const height = u24(start + 7) + 1
      validateSourceDimensions(width, height)
      return { width, height }
    }
    if (
      tag === "VP8 " &&
      len >= 10 &&
      bytes[start + 3] === 0x9d &&
      bytes[start + 4] === 0x01 &&
      bytes[start + 5] === 0x2a
    ) {
      const width = view.getUint16(start + 6, true) & 0x3fff
      const height = view.getUint16(start + 8, true) & 0x3fff
      validateSourceDimensions(width, height)
      return { width, height }
    }
    if (tag === "VP8L" && len >= 5 && bytes[start] === 0x2f) {
      const bits = view.getUint32(start + 1, true)
      const width = (bits & 0x3fff) + 1
      const height = ((bits >>> 14) & 0x3fff) + 1
      validateSourceDimensions(width, height)
      return { width, height }
    }
    p = start + len + (len % 2)
  }
  throw new FaviconGeneratorError("corruptImage", "WebP missing bitstream header")
}

export function inspectRasterHeaderDimensions(bytes: Uint8Array): {
  format: RasterImageFormat
  width: number
  height: number
} {
  const format = detectRasterFormat(bytes)
  if (!format) {
    throw new FaviconGeneratorError("unsupportedFormat")
  }
  const dims =
    format === "png"
      ? inspectPngDimensions(bytes)
      : format === "jpeg"
        ? inspectJpegDimensions(bytes)
        : inspectWebpDimensions(bytes)
  return { format, ...dims }
}

function parseSvgLengthPx(raw: string | undefined): number | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.endsWith("%")) return null
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+))\s*(px|pt|pc|cm|mm|in|em|rem)?$/i.exec(trimmed)
  if (!match) return null
  const value = Number(match[1])
  if (!Number.isFinite(value) || value <= 0) return null
  const unit = (match[2] ?? "px").toLowerCase()
  const factor: Record<string, number> = {
    px: 1,
    pt: 96 / 72,
    pc: 16,
    in: 96,
    cm: 96 / 2.54,
    mm: 96 / 25.4,
    em: 16,
    rem: 16,
  }
  return Math.round(value * (factor[unit] ?? 1))
}

export function inspectSvgDimensions(svgText: string): { width: number; height: number } {
  const svgTagMatch = /<svg\b([^>]*)>/i.exec(svgText)
  if (!svgTagMatch) {
    throw new FaviconGeneratorError("invalidSvg", "Missing <svg> root element")
  }
  const attrs = svgTagMatch[1] ?? ""
  const widthAttr = /\bwidth\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs)
  const heightAttr = /\bheight\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs)
  const viewBoxAttr = /\bviewBox\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs)

  let width = parseSvgLengthPx(widthAttr?.[1] ?? widthAttr?.[2])
  let height = parseSvgLengthPx(heightAttr?.[1] ?? heightAttr?.[2])

  if (viewBoxAttr) {
    const vbParts = (viewBoxAttr[1] ?? viewBoxAttr[2] ?? "")
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    if (vbParts.length === 4 && vbParts.every((n) => Number.isFinite(n))) {
      const vbW = Math.round(vbParts[2])
      const vbH = Math.round(vbParts[3])
      if (vbW <= 0 || vbH <= 0) {
        throw new FaviconGeneratorError("invalidSvg", "Invalid SVG viewBox dimensions")
      }
      if (width === null) width = vbW
      if (height === null) height = vbH
    }
  }

  if (width === null && height === null) {
    return { width: 512, height: 512 }
  }
  const resolvedW = width ?? height ?? 512
  const resolvedH = height ?? width ?? 512
  validateSourceDimensions(resolvedW, resolvedH)
  return { width: resolvedW, height: resolvedH }
}

/**
 * Normalizes the sanitized `<svg>` root attributes so the browser rasterizes
 * vector artwork at high resolution (e.g. 1024px max edge) while preserving viewBox.
 */
export function withSvgRasterDimensions(sanitizedSvg: string, targetMaxEdge = 1024): string {
  const { width, height } = inspectSvgDimensions(sanitizedSvg)
  const scale = targetMaxEdge / Math.max(width, height)
  const rasterW = Math.max(1, Math.round(width * scale))
  const rasterH = Math.max(1, Math.round(height * scale))

  return sanitizedSvg.replace(/<svg\b([^>]*)>/i, (_full, rawAttrs: string) => {
    let attrs = rawAttrs
      .replace(/\s+\bwidth\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
      .replace(/\s+\bheight\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
    if (!/\bviewBox\s*=/i.test(attrs)) {
      attrs += ` viewBox="0 0 ${width} ${height}"`
    }
    return `<svg${attrs} width="${rasterW}" height="${rasterH}">`
  })
}

export function dataUrlToImageFile(dataUrl: string, fallbackName = "incoming-image"): File {
  const trimmed = dataUrl.trim()
  const match = /^data:(image\/[a-z0-9.+-]+)((?:;[a-z0-9_.=-]+)*?)(;base64)?,(.*)$/i.exec(trimmed)
  if (!match) {
    throw new FaviconGeneratorError("invalidDataUrl")
  }
  const mime = match[1].toLowerCase()
  const isBase64 = Boolean(match[3])
  const payload = match[4]

  let bytes: Uint8Array<ArrayBuffer>
  try {
    if (isBase64) {
      const normalized = payload.replace(/\s+/g, "")
      if (!normalized || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 !== 0) {
        throw new FaviconGeneratorError("invalidDataUrl")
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
    if (cause instanceof FaviconGeneratorError) throw cause
    throw new FaviconGeneratorError("invalidDataUrl")
  }

  if (bytes.byteLength === 0) throw new FaviconGeneratorError("emptyFile")
  if (bytes.byteLength > FAVICON_LIMITS.maxInputBytes) {
    throw new FaviconGeneratorError("inputTooLarge")
  }

  const extMap: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/svg+xml": "svg",
  }
  const ext = extMap[mime]
  if (!ext) {
    throw new FaviconGeneratorError("unsupportedFormat", mime)
  }
  return new File([bytes], `${sanitizeOutputStem(fallbackName, "incoming-image")}.${ext}`, {
    type: mime === "image/jpg" ? "image/jpeg" : mime,
  })
}

// ============================================================================
// Stepped Downsampling Planner (Prevent >2x Single-Pass Aliasing)
// ============================================================================

export interface DownsampleStep {
  width: number
  height: number
}

/**
 * Computes progressive halving steps from (sourceWidth x sourceHeight) down to
 * (targetWidth x targetHeight) so no single Canvas drawImage pass shrinks by > 2x.
 */
export function computeSteppedDownsampleSteps(
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
): DownsampleStep[] {
  if (
    !Number.isFinite(sourceWidth) ||
    !Number.isFinite(sourceHeight) ||
    !Number.isFinite(targetWidth) ||
    !Number.isFinite(targetHeight) ||
    sourceWidth < 1 ||
    sourceHeight < 1 ||
    targetWidth < 1 ||
    targetHeight < 1
  ) {
    throw new FaviconGeneratorError(
      "invalidOptions",
      `${sourceWidth}x${sourceHeight}->${targetWidth}x${targetHeight}`,
    )
  }
  const tW = Math.round(targetWidth)
  const tH = Math.round(targetHeight)
  let curW = Math.round(sourceWidth)
  let curH = Math.round(sourceHeight)

  const steps: DownsampleStep[] = []
  while (curW > tW * 2 || curH > tH * 2) {
    const nextW = curW > tW * 2 ? Math.max(tW, Math.round(curW / 2)) : tW
    const nextH = curH > tH * 2 ? Math.max(tH, Math.round(curH / 2)) : tH
    if (nextW === curW && nextH === curH) break
    steps.push({ width: nextW, height: nextH })
    curW = nextW
    curH = nextH
  }

  if (steps.length === 0 || curW !== tW || curH !== tH) {
    steps.push({ width: tW, height: tH })
  }
  return steps
}

// ============================================================================
// Pure TS Standard Microsoft ICO Binary Encoder & Strict Validator
// ============================================================================

export interface IcoPngLayerInput {
  size: number
  pngBytes: Uint8Array
}

export interface ParsedIcoEntry {
  index: number
  rawWidthByte: number
  rawHeightByte: number
  width: number
  height: number
  colorCount: number
  reserved: number
  planes: number
  bitCount: number
  bytesInRes: number
  imageOffset: number
  isPng: boolean
  pngWidth: number
  pngHeight: number
  payload: Uint8Array<ArrayBuffer>
}

export interface ParsedIcoArchive {
  reserved: number
  type: number
  count: number
  totalBytes: number
  entries: ParsedIcoEntry[]
}

function readPngIhdrDimensionsStrict(pngBytes: Uint8Array): { width: number; height: number } {
  if (pngBytes.byteLength < 33) {
    throw new FaviconGeneratorError("invalidIcoData", "PNG layer payload is truncated")
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (pngBytes[i] !== PNG_SIGNATURE[i]) {
      throw new FaviconGeneratorError("invalidIcoData", "ICO layer is not a valid PNG")
    }
  }
  if (asciiSlice(pngBytes, 12, 16) !== "IHDR") {
    throw new FaviconGeneratorError("invalidIcoData", "PNG layer missing IHDR")
  }
  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength)
  const ihdrLen = view.getUint32(8, false)
  if (ihdrLen !== 13) {
    throw new FaviconGeneratorError("invalidIcoData", "Invalid PNG IHDR length")
  }
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
  }
}

/**
 * Encodes one or more PNG frames into a standard Microsoft `.ico` binary container:
 * - 6-byte ICONDIR header (reserved=0, type=1, count=N)
 * - N * 16-byte ICONDIRENTRY table (width/height byte 0 represents 256 px)
 * - Concatenated PNG image payloads
 */
export function encodePngLayersToIco(layers: readonly IcoPngLayerInput[]): Uint8Array<ArrayBuffer> {
  if (!Array.isArray(layers) || layers.length === 0) {
    throw new FaviconGeneratorError("invalidIcoLayers", "At least one PNG layer is required")
  }
  if (layers.length > 65535) {
    throw new FaviconGeneratorError("invalidIcoLayers", "Too many ICO layers")
  }

  const seenSizes = new Set<number>()
  const normalizedLayers: { size: number; pngBytes: Uint8Array }[] = []

  for (const layer of layers) {
    if (!Number.isInteger(layer.size) || layer.size < 1 || layer.size > 256) {
      throw new FaviconGeneratorError("invalidIcoLayers", `Invalid ICO layer size: ${layer.size}`)
    }
    if (seenSizes.has(layer.size)) {
      throw new FaviconGeneratorError("invalidIcoLayers", `Duplicate ICO layer size: ${layer.size}`)
    }
    seenSizes.add(layer.size)

    const dims = readPngIhdrDimensionsStrict(layer.pngBytes)
    if (dims.width !== layer.size || dims.height !== layer.size) {
      throw new FaviconGeneratorError(
        "invalidIcoData",
        `PNG dimensions ${dims.width}x${dims.height} do not match layer size ${layer.size}`,
      )
    }
    normalizedLayers.push({ size: layer.size, pngBytes: layer.pngBytes })
  }

  normalizedLayers.sort((a, b) => a.size - b.size)

  const count = normalizedLayers.length
  const headerAndTableBytes = 6 + count * 16
  let payloadTotalBytes = 0
  for (const layer of normalizedLayers) {
    payloadTotalBytes += layer.pngBytes.byteLength
  }

  const totalBytes = headerAndTableBytes + payloadTotalBytes
  const buffer = new ArrayBuffer(totalBytes)
  const out = new Uint8Array(buffer)
  const view = new DataView(buffer)

  // ICONDIR (6 bytes, Little-Endian)
  view.setUint16(0, 0, true) // idReserved = 0
  view.setUint16(2, 1, true) // idType = 1 (ICO)
  view.setUint16(4, count, true) // idCount = N

  let dataOffset = headerAndTableBytes
  for (let i = 0; i < count; i++) {
    const { size, pngBytes } = normalizedLayers[i]
    const entryOffset = 6 + i * 16
    const dimByte = size === 256 ? 0 : size

    // ICONDIRENTRY (16 bytes)
    out[entryOffset + 0] = dimByte // bWidth (0 means 256)
    out[entryOffset + 1] = dimByte // bHeight (0 means 256)
    out[entryOffset + 2] = 0 // bColorCount (0 for >=8bpp)
    out[entryOffset + 3] = 0 // bReserved
    view.setUint16(entryOffset + 4, 1, true) // wPlanes = 1
    view.setUint16(entryOffset + 6, 32, true) // wBitCount = 32
    view.setUint32(entryOffset + 8, pngBytes.byteLength, true) // dwBytesInRes
    view.setUint32(entryOffset + 12, dataOffset, true) // dwImageOffset

    out.set(pngBytes, dataOffset)
    dataOffset += pngBytes.byteLength
  }

  return out
}

/**
 * Unpacks and strictly validates a binary `.ico` file, verifying ICONDIR,
 * every ICONDIRENTRY, non-overlapping payload bounds, and embedded PNG headers.
 */
export function inspectIcoBinary(
  bytes: Uint8Array,
  options: { requirePngPayloads?: boolean } = {},
): ParsedIcoArchive {
  const requirePngPayloads = options.requirePngPayloads ?? true
  if (!bytes || bytes.byteLength < 6) {
    throw new FaviconGeneratorError("invalidIcoData", "ICO buffer smaller than 6-byte ICONDIR")
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const reserved = view.getUint16(0, true)
  const type = view.getUint16(2, true)
  const count = view.getUint16(4, true)

  if (reserved !== 0 || type !== 1 || count < 1) {
    throw new FaviconGeneratorError(
      "invalidIcoData",
      `Invalid ICONDIR header: reserved=${reserved}, type=${type}, count=${count}`,
    )
  }

  const directoryEnd = 6 + count * 16
  if (bytes.byteLength < directoryEnd) {
    throw new FaviconGeneratorError("invalidIcoData", "Truncated ICONDIRENTRY table")
  }

  const entries: ParsedIcoEntry[] = []
  const ranges: { start: number; end: number }[] = []

  for (let i = 0; i < count; i++) {
    const off = 6 + i * 16
    const rawWidthByte = bytes[off]
    const rawHeightByte = bytes[off + 1]
    const width = rawWidthByte === 0 ? 256 : rawWidthByte
    const height = rawHeightByte === 0 ? 256 : rawHeightByte
    const colorCount = bytes[off + 2]
    const entryReserved = bytes[off + 3]
    const planes = view.getUint16(off + 4, true)
    const bitCount = view.getUint16(off + 6, true)
    const bytesInRes = view.getUint32(off + 8, true)
    const imageOffset = view.getUint32(off + 12, true)

    if (entryReserved !== 0) {
      throw new FaviconGeneratorError("invalidIcoData", `Non-zero ICONDIRENTRY reserved byte at #${i}`)
    }
    if (bytesInRes === 0 || imageOffset < directoryEnd || imageOffset + bytesInRes > bytes.byteLength) {
      throw new FaviconGeneratorError("invalidIcoData", `Out-of-bounds image payload at #${i}`)
    }
    const end = imageOffset + bytesInRes
    for (const prev of ranges) {
      if (imageOffset < prev.end && end > prev.start) {
        throw new FaviconGeneratorError("invalidIcoData", `Overlapping ICO payload slices at #${i}`)
      }
    }
    ranges.push({ start: imageOffset, end })

    const slice = new Uint8Array(bytes.subarray(imageOffset, end)) as Uint8Array<ArrayBuffer>
    const isPng =
      slice.byteLength >= 33 && PNG_SIGNATURE.every((b, idx) => slice[idx] === b)

    if (requirePngPayloads && !isPng) {
      throw new FaviconGeneratorError("invalidIcoData", `Layer #${i} does not contain a PNG frame`)
    }

    let pngWidth = width
    let pngHeight = height
    if (isPng) {
      const ihdr = readPngIhdrDimensionsStrict(slice)
      pngWidth = ihdr.width
      pngHeight = ihdr.height
      if (pngWidth !== width || pngHeight !== height) {
        throw new FaviconGeneratorError(
          "invalidIcoData",
          `Layer #${i} PNG IHDR (${pngWidth}x${pngHeight}) mismatches entry (${width}x${height})`,
        )
      }
    }

    entries.push({
      index: i,
      rawWidthByte,
      rawHeightByte,
      width,
      height,
      colorCount,
      reserved: entryReserved,
      planes,
      bitCount,
      bytesInRes,
      imageOffset,
      isPng,
      pngWidth,
      pngHeight,
      payload: slice,
    })
  }

  return {
    reserved,
    type,
    count,
    totalBytes: bytes.byteLength,
    entries,
  }
}

// ============================================================================
// Pure TS Minimal RGBA -> PNG Encoder (Fallback & Deterministic Test Fixture)
// ============================================================================

export function encodeRgbaToPng(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> {
  if (width < 1 || height < 1 || rgba.byteLength !== width * height * 4) {
    throw new FaviconGeneratorError("corruptImage", "Invalid RGBA buffer for PNG encoding")
  }
  const srcBytes =
    rgba instanceof Uint8Array
      ? rgba
      : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength)
  const stride = width * 4 + 1
  const raw = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride
    raw[rowStart] = 0 // Filter type None
    raw.set(srcBytes.subarray(y * width * 4, (y + 1) * width * 4), rowStart + 1)
  }
  const compressed = zlibSync(raw, { level: 6 })

  const makeChunk = (type: string, data: Uint8Array): Uint8Array => {
    const chunk = new Uint8Array(12 + data.byteLength)
    const view = new DataView(chunk.buffer)
    view.setUint32(0, data.byteLength, false)
    for (let i = 0; i < 4; i++) chunk[4 + i] = type.charCodeAt(i)
    chunk.set(data, 8)
    const crc = crc32(chunk.subarray(4, 8 + data.byteLength))
    view.setUint32(8 + data.byteLength, crc, false)
    return chunk
  }

  const ihdr = new Uint8Array(13)
  const ihdrView = new DataView(ihdr.buffer)
  ihdrView.setUint32(0, width, false)
  ihdrView.setUint32(4, height, false)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const sig = new Uint8Array(PNG_SIGNATURE)
  const ihdrChunk = makeChunk("IHDR", ihdr)
  const idatChunk = makeChunk("IDAT", compressed)
  const iendChunk = makeChunk("IEND", new Uint8Array(0))

  const out = new Uint8Array(
    sig.byteLength + ihdrChunk.byteLength + idatChunk.byteLength + iendChunk.byteLength,
  )
  let pos = 0
  for (const part of [sig, ihdrChunk, idatChunk, iendChunk]) {
    out.set(part, pos)
    pos += part.byteLength
  }
  return out
}

// ============================================================================
// Adaptive SVG Markup Generator & Canvas 2D Drawing Primitives
// ============================================================================

export function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

function gradientEndpoints(size: number, angleDeg: number): [number, number, number, number] {
  const rad = ((angleDeg - 90) * Math.PI) / 180
  const dx = Math.cos(rad)
  const dy = Math.sin(rad)
  const half = size / 2
  return [half - dx * half, half - dy * half, half + dx * half, half + dy * half]
}

export function buildBadgeSvgMarkup(
  optionsInput: BadgeDesignOptions,
  size = 512,
): string {
  const options = validateBadgeOptions(optionsInput)
  const radiusPx = Math.round((size * resolveCornerRadiusPct(options.shape, options.cornerRadiusPct)) / 100)
  const graphemes = splitGraphemes(options.text)
  const countFactor =
    graphemes.length <= 1 ? 1 : graphemes.length === 2 ? 0.8 : graphemes.length === 3 ? 0.62 : 0.5
  const padScale = Math.max(0.2, 1 - (options.paddingPct * 2) / 100)
  const fontSize = Math.max(12, Math.round(size * (options.fontSizePct / 100) * padScale * countFactor))
  const fontStack = escapeXmlText(BADGE_FONT_STACKS[options.fontFamily])
  const safeText = escapeXmlText(options.text)

  const [x1, y1, x2, y2] = gradientEndpoints(100, options.gradientAngleDeg)
  const x1Pct = `${Math.round(x1)}%`
  const y1Pct = `${Math.round(y1)}%`
  const x2Pct = `${Math.round(x2)}%`
  const y2Pct = `${Math.round(y2)}%`

  const defsLines: string[] = []
  if (options.bgStyle === "gradient") {
    defsLines.push(
      `    <linearGradient id="bg-light" x1="${x1Pct}" y1="${y1Pct}" x2="${x2Pct}" y2="${y2Pct}">`,
      `      <stop offset="0%" stop-color="${options.bgColor}" />`,
      `      <stop offset="100%" stop-color="${options.bgColorEnd}" />`,
      `    </linearGradient>`,
    )
    if (options.adaptiveSvgDarkMode) {
      defsLines.push(
        `    <linearGradient id="bg-dark" x1="${x1Pct}" y1="${y1Pct}" x2="${x2Pct}" y2="${y2Pct}">`,
        `      <stop offset="0%" stop-color="${options.darkBgColor}" />`,
        `      <stop offset="100%" stop-color="${options.darkBgColorEnd}" />`,
        `    </linearGradient>`,
      )
    }
  }

  const lightFill =
    options.bgStyle === "transparent"
      ? "none"
      : options.bgStyle === "gradient"
        ? "url(#bg-light)"
        : options.bgColor

  const darkFill =
    options.bgStyle === "transparent"
      ? "none"
      : options.bgStyle === "gradient"
        ? "url(#bg-dark)"
        : options.darkBgColor

  const styleBlock = options.adaptiveSvgDarkMode
    ? [
        `  <style>`,
        `    .badge-bg { fill: ${lightFill}; }`,
        `    .badge-fg { fill: ${options.textColor}; }`,
        `    @media (prefers-color-scheme: dark) {`,
        `      .badge-bg { fill: ${darkFill}; }`,
        `      .badge-fg { fill: ${options.darkTextColor}; }`,
        `    }`,
        `  </style>`,
      ].join("\n")
    : [
        `  <style>`,
        `    .badge-bg { fill: ${lightFill}; }`,
        `    .badge-fg { fill: ${options.textColor}; }`,
        `  </style>`,
      ].join("\n")

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    defsLines.length > 0 ? `  <defs>\n${defsLines.join("\n")}\n  </defs>` : "",
    styleBlock,
    options.bgStyle !== "transparent"
      ? `  <rect class="badge-bg" width="${size}" height="${size}" rx="${radiusPx}" ry="${radiusPx}" />`
      : "",
    `  <text class="badge-fg" x="50%" y="52%" text-anchor="middle" dominant-baseline="central" font-family="${fontStack}" font-weight="${options.fontWeight}" font-size="${fontSize}">${safeText}</text>`,
    `</svg>`,
  ]
    .filter(Boolean)
    .join("\n")
}

export type Canvas2DContextLike = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

function traceRoundedRectPath(
  ctx: Canvas2DContextLike,
  size: number,
  radiusPx: number,
): void {
  const r = Math.max(0, Math.min(size / 2, radiusPx))
  ctx.beginPath()
  if (r <= 0) {
    ctx.rect(0, 0, size, size)
    ctx.closePath()
    return
  }
  ctx.moveTo(r, 0)
  ctx.lineTo(size - r, 0)
  ctx.arcTo(size, 0, size, r, r)
  ctx.lineTo(size, size - r)
  ctx.arcTo(size, size, size - r, size, r)
  ctx.lineTo(r, size)
  ctx.arcTo(0, size, 0, size - r, r)
  ctx.lineTo(0, r)
  ctx.arcTo(0, 0, r, 0, r)
  ctx.closePath()
}

function fillBackgroundShape(
  ctx: Canvas2DContextLike,
  size: number,
  bgStyle: FaviconBgStyle,
  bgColor: string,
  bgColorEnd: string,
  gradientAngleDeg: number,
  cornerRadiusPct: number,
): void {
  const radiusPx = (size * Math.max(0, Math.min(50, cornerRadiusPct))) / 100
  traceRoundedRectPath(ctx, size, radiusPx)
  ctx.clip()

  if (bgStyle === "transparent") return

  if (bgStyle === "gradient") {
    const [x1, y1, x2, y2] = gradientEndpoints(size, gradientAngleDeg)
    const grad = ctx.createLinearGradient(x1, y1, x2, y2)
    grad.addColorStop(0, bgColor)
    grad.addColorStop(1, bgColorEnd)
    ctx.fillStyle = grad
  } else {
    ctx.fillStyle = bgColor
  }
  ctx.fillRect(0, 0, size, size)
}

export function drawBadgeOnContext(
  ctx: Canvas2DContextLike,
  size: number,
  optionsInput: BadgeDesignOptions,
  overrides: {
    backdropColor?: string
    insetPct?: number
    bgStyle?: FaviconBgStyle
    bgColor?: string
    bgColorEnd?: string
    paddingPct?: number
    cornerRadiusPct?: number
    darkMode?: boolean
  } = {},
): void {
  const options = validateBadgeOptions(optionsInput)
  const paddingPct = overrides.paddingPct ?? options.paddingPct
  const insetPct = Math.max(0, Math.min(35, overrides.insetPct ?? 0))
  const cornerRadiusPct =
    overrides.cornerRadiusPct ?? resolveCornerRadiusPct(options.shape, options.cornerRadiusPct)
  const bgStyle = overrides.bgStyle ?? options.bgStyle
  const useDark = Boolean(overrides.darkMode && options.adaptiveSvgDarkMode)
  const bgColor = overrides.bgColor ?? (useDark ? options.darkBgColor : options.bgColor)
  const bgColorEnd = overrides.bgColorEnd ?? (useDark ? options.darkBgColorEnd : options.bgColorEnd)
  const textColor = useDark ? options.darkTextColor : options.textColor

  ctx.save()
  ctx.clearRect(0, 0, size, size)
  if (overrides.backdropColor) {
    ctx.fillStyle = normalizeHexColor(overrides.backdropColor, "#ffffff")
    ctx.fillRect(0, 0, size, size)
  }

  const insetPx = (size * insetPct) / 100
  const boxSize = Math.max(4, size - insetPx * 2)
  ctx.translate(insetPx, insetPx)

  fillBackgroundShape(
    ctx,
    boxSize,
    bgStyle,
    bgColor,
    bgColorEnd,
    options.gradientAngleDeg,
    cornerRadiusPct,
  )

  const innerSize = Math.max(4, boxSize * (1 - (paddingPct * 2) / 100))
  const graphemes = splitGraphemes(options.text)
  const countFactor =
    graphemes.length <= 1 ? 1 : graphemes.length === 2 ? 0.84 : graphemes.length === 3 ? 0.68 : 0.56
  let fontSize = Math.max(8, Math.round(innerSize * (options.fontSizePct / 100) * countFactor))
  const fontStack = BADGE_FONT_STACKS[options.fontFamily]

  ctx.font = `${options.fontWeight} ${fontSize}px ${fontStack}`
  const measuredWidth = ctx.measureText(options.text).width
  if (measuredWidth > innerSize * 0.94 && measuredWidth > 0) {
    fontSize = Math.max(6, Math.floor(fontSize * ((innerSize * 0.94) / measuredWidth)))
    ctx.font = `${options.fontWeight} ${fontSize}px ${fontStack}`
  }

  ctx.fillStyle = textColor
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText(options.text, boxSize / 2, boxSize / 2 + boxSize * 0.025)
  ctx.restore()
}

export function drawFittedImageOnContext(
  ctx: Canvas2DContextLike,
  size: number,
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  options: {
    bgStyle: FaviconBgStyle
    bgColor: string
    bgColorEnd: string
    gradientAngleDeg: number
    paddingPct: number
    cornerRadiusPct: number
  },
): void {
  ctx.save()
  ctx.clearRect(0, 0, size, size)
  fillBackgroundShape(
    ctx,
    size,
    options.bgStyle,
    options.bgColor,
    options.bgColorEnd,
    options.gradientAngleDeg,
    options.cornerRadiusPct,
  )

  const pad = Math.max(0, Math.min(0.42, options.paddingPct / 100)) * size
  const availW = Math.max(1, size - pad * 2)
  const availH = Math.max(1, size - pad * 2)
  const scale = Math.min(availW / Math.max(1, srcWidth), availH / Math.max(1, srcHeight))
  const drawW = Math.max(1, srcWidth * scale)
  const drawH = Math.max(1, srcHeight * scale)
  const drawX = (size - drawW) / 2
  const drawY = (size - drawH) / 2

  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(source, drawX, drawY, drawW, drawH)
  ctx.restore()
}

// ============================================================================
// Web Manifest & HTML <link> / <meta> Generators (with Prefix & Attribute Escaping)
// ============================================================================

export function normalizeIconPathPrefix(rawPrefix: string): string {
  if (/[\u0000-\u001f\u007f]/.test(rawPrefix)) {
    throw new FaviconGeneratorError("invalidOptions", "Path prefix contains control characters")
  }
  const trimmed = rawPrefix.trim()
  if (trimmed.length > FAVICON_LIMITS.maxPathPrefixLength) {
    throw new FaviconGeneratorError("invalidOptions", "Path prefix exceeds max length")
  }
  if (/^(?:javascript|vbscript|data):/i.test(trimmed)) {
    throw new FaviconGeneratorError("invalidOptions", "Unsafe URL scheme in path prefix")
  }
  if (!trimmed || trimmed === "/") return "/"

  // Preserve http:// or https:// origins cleanly while normalizing trailing slash
  const originMatch = /^(https?:\/\/[^/?#]+)(\/.*)?$/i.exec(trimmed)
  if (originMatch) {
    const origin = originMatch[1]
    const rawPath = (originMatch[2] ?? "/").replace(/\/{2,}/g, "/")
    const ensured = rawPath.endsWith("/") ? rawPath : `${rawPath}/`
    return `${origin}${ensured}`
  }

  // Relative ./ prefix
  if (trimmed.startsWith("./")) {
    const cleaned = `./${trimmed.slice(2).replace(/\/{2,}/g, "/").replace(/^\/+/, "")}`
    return cleaned.endsWith("/") ? cleaned : `${cleaned}/`
  }

  // Standard site-root path prefix (e.g. "icons" or "/icons/" -> "/icons/")
  const collapsed = trimmed.replace(/\\+/g, "/").replace(/\/{2,}/g, "/")
  const withLeading = collapsed.startsWith("/") ? collapsed : `/${collapsed}`
  return withLeading.endsWith("/") ? withLeading : `${withLeading}/`
}

export function joinIconPath(prefix: string, filename: string): string {
  const normalizedPrefix = normalizeIconPathPrefix(prefix)
  const cleanFile = filename.replace(/^\/+/, "")
  return `${normalizedPrefix}${cleanFile}`
}

export function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

export interface WebManifestIconEntry {
  src: string
  sizes: string
  type: string
  purpose?: "any" | "maskable"
}

export interface WebManifestJson {
  name: string
  short_name: string
  icons: WebManifestIconEntry[]
  theme_color: string
  background_color: string
  display: "standalone"
}

export function validateWebManifestOptions(input: WebManifestOptions): WebManifestOptions {
  const appName = input.appName.trim().slice(0, FAVICON_LIMITS.maxAppNameLength)
  const shortName = input.shortName.trim().slice(0, FAVICON_LIMITS.maxShortNameLength)
  if (/[\u0000-\u001f\u007f]/.test(appName) || /[\u0000-\u001f\u007f]/.test(shortName)) {
    throw new FaviconGeneratorError("invalidOptions", "Manifest names contain control characters")
  }
  return {
    appName: appName || "My Web App",
    shortName: shortName || appName.slice(0, 12) || "WebApp",
    themeColor: normalizeHexColor(input.themeColor, "#40702e"),
    backgroundColor: normalizeHexColor(input.backgroundColor, "#fdfdf5"),
    pathPrefix: normalizeIconPathPrefix(input.pathPrefix),
    manifestFilename:
      input.manifestFilename === "manifest.webmanifest" ? "manifest.webmanifest" : "site.webmanifest",
  }
}

export function buildWebManifestObject(input: WebManifestOptions): WebManifestJson {
  const opts = validateWebManifestOptions(input)
  return {
    name: opts.appName,
    short_name: opts.shortName,
    icons: [
      {
        src: joinIconPath(opts.pathPrefix, "icon-192.png"),
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: joinIconPath(opts.pathPrefix, "icon-512.png"),
        sizes: "512x512",
        type: "image/png",
      },
      {
        src: joinIconPath(opts.pathPrefix, "icon-maskable-512.png"),
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    theme_color: opts.themeColor,
    background_color: opts.backgroundColor,
    display: "standalone",
  }
}

export function formatWebManifestJson(input: WebManifestOptions): string {
  return JSON.stringify(buildWebManifestObject(input), null, 2)
}

export function generateFaviconHtmlTags(
  input: WebManifestOptions,
  options: { includeSvg: boolean },
): string {
  const opts = validateWebManifestOptions(input)
  const attrHref = (filename: string) => escapeHtmlAttr(joinIconPath(opts.pathPrefix, filename))

  const lines: string[] = [
    `<link rel="icon" href="${attrHref("favicon.ico")}" sizes="any" />`,
  ]
  if (options.includeSvg) {
    lines.push(`<link rel="icon" type="image/svg+xml" href="${attrHref("favicon.svg")}" />`)
  }
  lines.push(
    `<link rel="icon" type="image/png" sizes="32x32" href="${attrHref("favicon-32x32.png")}" />`,
    `<link rel="icon" type="image/png" sizes="16x16" href="${attrHref("favicon-16x16.png")}" />`,
    `<link rel="apple-touch-icon" sizes="180x180" href="${attrHref("apple-touch-icon.png")}" />`,
    `<link rel="manifest" href="${attrHref(opts.manifestFilename)}" />`,
    `<meta name="theme-color" content="${escapeHtmlAttr(opts.themeColor)}" />`,
    `<meta name="apple-mobile-web-app-title" content="${escapeHtmlAttr(opts.shortName)}" />`,
  )
  return lines.join("\n")
}
