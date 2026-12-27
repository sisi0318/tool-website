/**
 * Pure TypeScript core engine and Canvas 2D vector renderer for
 * Screenshot Beautifier & Open Graph Social Share Card Studio.
 *
 * Zero external runtime dependencies: all dominant color extraction,
 * deterministic film grain generation, layout geometry, CJK/Latin mixed
 * text line wrapping, and layered Canvas 2D rendering run locally.
 */

export type ToolMode = "beautify" | "og-card"

export type BackgroundKind = "preset" | "custom-gradient" | "solid" | "transparent"

export type WindowFrameStyle =
  | "none"
  | "macos-light"
  | "macos-dark"
  | "browser-light"
  | "browser-dark"
  | "glass"
  | "solid-frame"

export type ShadowPreset = "none" | "soft" | "standard" | "dramatic"

export type BeautifyAspectPreset = "auto" | "16:9" | "4:3" | "1:1" | "3:4" | "9:16" | "og"

export type OgCardPresetId = "og-1200x630" | "x-1200x675" | "xhs-1080x1440" | "square-1080x1080"

export type OgCardLayout = "left" | "center" | "split"

export type OgTextTheme = "auto" | "light" | "dark"

export type ExportFormat = "png" | "webp" | "jpeg"

export type ExportScale = 1 | 2

export type WatermarkPosition = "bottom-right" | "bottom-left" | "bottom-center"

export type DemoVariant = "code" | "dashboard"

export type ScreenshotBeautifierErrorCode =
  | "fileTooLarge"
  | "unsupportedFormat"
  | "invalidDataUrl"
  | "imageDecodeFailed"
  | "sourceDimensionsExceeded"
  | "outputDimensionsExceeded"
  | "canvasUnavailable"
  | "exportFailed"
  | "emptyScreenshot"
  | "cancelled"

export const SCREENSHOT_BEAUTIFIER_LIMITS = {
  maxFileBytes: 32 * 1024 * 1024,
  maxLogoBytes: 8 * 1024 * 1024,
  maxSourceEdge: 8192,
  maxSourcePixels: 32_000_000,
  maxOutputEdge: 8192,
  maxOutputPixels: 32_000_000,
  maxWatermarkChars: 80,
  maxWindowTitleChars: 80,
  maxBrowserUrlChars: 120,
  maxBadgeChars: 40,
  maxTitleChars: 120,
  maxSubtitleChars: 240,
  maxFooterChars: 100,
  minPadding: 0,
  maxPadding: 240,
  minRadius: 0,
  maxWindowRadius: 40,
  maxCanvasRadius: 48,
} as const

export class ScreenshotBeautifierError extends Error {
  readonly code: ScreenshotBeautifierErrorCode
  readonly detail: string

  constructor(code: ScreenshotBeautifierErrorCode, detail = "") {
    super(detail ? `${code}: ${detail}` : code)
    this.name = "ScreenshotBeautifierError"
    this.code = code
    this.detail = detail
  }
}

export interface BackgroundPreset {
  id: string
  kind: "gradient" | "solid" | "transparent"
  colors: readonly string[]
  angle: number
}

export const BACKGROUND_PRESETS: readonly BackgroundPreset[] = [
  { id: "matcha", kind: "gradient", colors: ["#d4f0c2", "#67b26f", "#2f6b4f"], angle: 135 },
  { id: "sunset", kind: "gradient", colors: ["#ff7e5f", "#feb47b", "#86a8e7"], angle: 135 },
  { id: "aurora", kind: "gradient", colors: ["#0f2027", "#2c5364", "#48c6ef"], angle: 130 },
  { id: "ocean", kind: "gradient", colors: ["#1e3c72", "#2193b0", "#6dd5ed"], angle: 140 },
  { id: "obsidian", kind: "gradient", colors: ["#090d16", "#172033", "#27344d"], angle: 140 },
  { id: "paper", kind: "gradient", colors: ["#faf8f5", "#efeae1", "#e4dccf"], angle: 150 },
  { id: "lavender", kind: "gradient", colors: ["#e0c3fc", "#8ec5fc"], angle: 135 },
  { id: "ember", kind: "gradient", colors: ["#f12711", "#f5af19"], angle: 125 },
  { id: "mint-glass", kind: "gradient", colors: ["#d9f99d", "#a7f3d0", "#67e8f9"], angle: 130 },
  { id: "midnight-indigo", kind: "gradient", colors: ["#1e1b4b", "#4338ca", "#0ea5e9"], angle: 135 },
  { id: "studio-slate", kind: "gradient", colors: ["#334155", "#64748b", "#94a3b8"], angle: 140 },
  { id: "transparent", kind: "transparent", colors: [], angle: 135 },
] as const

export interface BackgroundSettings {
  kind: BackgroundKind
  presetId: string
  color1: string
  color2: string
  color3: string
  useThreeStops: boolean
  angle: number
  solidColor: string
  noiseIntensity: number
}

export interface BeautifyOptions {
  aspectPreset: BeautifyAspectPreset
  padding: number
  canvasRadius: number
  windowRadius: number
  frameStyle: WindowFrameStyle
  shadowPreset: ShadowPreset
  windowTitle: string
  browserUrl: string
  watermarkText: string
  watermarkPosition: WatermarkPosition
  background: BackgroundSettings
}

export interface OgCardPresetSpec {
  id: OgCardPresetId
  width: number
  height: number
  aspectLabel: string
}

export const OG_CARD_PRESETS: readonly OgCardPresetSpec[] = [
  { id: "og-1200x630", width: 1200, height: 630, aspectLabel: "1200 × 630" },
  { id: "x-1200x675", width: 1200, height: 675, aspectLabel: "1200 × 675" },
  { id: "xhs-1080x1440", width: 1080, height: 1440, aspectLabel: "1080 × 1440" },
  { id: "square-1080x1080", width: 1080, height: 1080, aspectLabel: "1080 × 1080" },
] as const

export interface OgCardOptions {
  presetId: OgCardPresetId
  layout: OgCardLayout
  textTheme: OgTextTheme
  badge: string
  title: string
  subtitle: string
  footer: string
  canvasRadius: number
  showDecorativeGrid: boolean
  background: BackgroundSettings
}

export interface ExportOptions {
  format: ExportFormat
  scale: ExportScale
  quality: number
  jpegFallbackColor: string
}

export const DEFAULT_BACKGROUND_SETTINGS: BackgroundSettings = {
  kind: "preset",
  presetId: "matcha",
  color1: "#d4f0c2",
  color2: "#67b26f",
  color3: "#2f6b4f",
  useThreeStops: true,
  angle: 135,
  solidColor: "#f3f6f1",
  noiseIntensity: 18,
}

export const DEFAULT_BEAUTIFY_OPTIONS: BeautifyOptions = {
  aspectPreset: "auto",
  padding: 64,
  canvasRadius: 20,
  windowRadius: 14,
  frameStyle: "macos-dark",
  shadowPreset: "standard",
  windowTitle: "screenshot-beautifier.ts",
  browserUrl: "https://tools.local/screenshot-beautifier",
  watermarkText: "",
  watermarkPosition: "bottom-right",
  background: { ...DEFAULT_BACKGROUND_SETTINGS },
}

export const DEFAULT_OG_CARD_OPTIONS: OgCardOptions = {
  presetId: "og-1200x630",
  layout: "left",
  textTheme: "auto",
  badge: "OPEN SOURCE",
  title: "Ship crisp product visuals directly in your browser",
  subtitle:
    "Pure Canvas 2D screenshot framing, dominant-color gradients, and social cards with zero uploads.",
  footer: "tool-website · 100% Local Canvas Engine",
  canvasRadius: 24,
  showDecorativeGrid: true,
  background: {
    ...DEFAULT_BACKGROUND_SETTINGS,
    kind: "preset",
    presetId: "aurora",
    noiseIntensity: 16,
  },
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  format: "png",
  scale: 2,
  quality: 0.92,
  jpegFallbackColor: "#ffffff",
}

export interface RgbColor {
  r: number
  g: number
  b: number
}

export interface DominantColorResult {
  primaryHex: string
  secondaryHex: string
  tertiaryHex: string
  isDarkDominant: boolean
  palette: string[]
  derivedGradient: {
    color1: string
    color2: string
    color3: string
    useThreeStops: boolean
    angle: number
  }
}

export interface FrameInsets {
  top: number
  right: number
  bottom: number
  left: number
  headerHeight: number
  borderWidth: number
}

export interface RectBox {
  x: number
  y: number
  width: number
  height: number
}

export interface BeautifyLayoutPlan {
  canvasWidth: number
  canvasHeight: number
  outputWidth: number
  outputHeight: number
  exportScale: ExportScale
  uiScale: number
  frameInsets: FrameInsets
  frameRect: RectBox
  imageRect: RectBox
}

export interface OgCardLayoutPlan {
  canvasWidth: number
  canvasHeight: number
  outputWidth: number
  outputHeight: number
  exportScale: ExportScale
}

export interface WrappedTextResult {
  lines: string[]
  truncated: boolean
}

export interface RenderableImageAsset {
  source: CanvasImageSource
  width: number
  height: number
}

export interface OgCardRenderAssets {
  logo?: RenderableImageAsset | null
  previewImage?: RenderableImageAsset | null
}

// ---------------------------------------------------------------------------
// Input validation & transfer unwrapping
// ---------------------------------------------------------------------------

const SUPPORTED_IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
  "image/bmp",
  "image/avif",
])

const SUPPORTED_IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".avif"]

const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/avif": "avif",
}

export function isSupportedImageFile(file: Pick<File, "name" | "type">): boolean {
  const mime = (file.type || "").trim().toLowerCase()
  if (mime && SUPPORTED_IMAGE_MIME_TYPES.has(mime)) return true
  const lowerName = (file.name || "").trim().toLowerCase()
  return SUPPORTED_IMAGE_EXTENSIONS.some((ext) => lowerName.endsWith(ext))
}

export function validateImageFile(
  file: Pick<File, "name" | "type" | "size">,
  maxBytes: number = SCREENSHOT_BEAUTIFIER_LIMITS.maxFileBytes,
): void {
  if (!file || typeof file.size !== "number" || file.size <= 0) {
    throw new ScreenshotBeautifierError("unsupportedFormat", "Empty image file")
  }
  if (file.size > maxBytes) {
    throw new ScreenshotBeautifierError(
      "fileTooLarge",
      `${file.size} bytes exceeds ${maxBytes} bytes`,
    )
  }
  if (!isSupportedImageFile(file)) {
    throw new ScreenshotBeautifierError(
      "unsupportedFormat",
      file.type || file.name || "unknown format",
    )
  }
}

function decodeBase64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const cleaned = base64.replace(/\s+/g, "")
  if (!cleaned || cleaned.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) {
    throw new ScreenshotBeautifierError("invalidDataUrl", "Malformed base64 payload")
  }
  if (typeof atob === "function") {
    const binary = atob(cleaned)
    const buffer = new ArrayBuffer(binary.length)
    const bytes = new Uint8Array(buffer)
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i)
    }
    return bytes
  }
  const nodeBuf = Buffer.from(cleaned, "base64")
  const buffer = new ArrayBuffer(nodeBuf.byteLength)
  const bytes = new Uint8Array(buffer)
  bytes.set(nodeBuf)
  return bytes
}

export function dataUrlToImageFile(
  dataUrl: string,
  defaultBaseName = "incoming-screenshot",
  maxBytes: number = SCREENSHOT_BEAUTIFIER_LIMITS.maxFileBytes,
): File {
  const trimmed = dataUrl.trim()
  const match = /^data:(image\/[a-z0-9.+-]+)(?:;[a-z0-9=._+-]+)*;base64,([A-Za-z0-9+/=\s]+)$/i.exec(
    trimmed,
  )
  if (!match) {
    throw new ScreenshotBeautifierError("invalidDataUrl", "Expected base64 image data URL")
  }
  const mime = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase()
  if (!SUPPORTED_IMAGE_MIME_TYPES.has(mime)) {
    throw new ScreenshotBeautifierError("unsupportedFormat", mime)
  }
  const payload = match[2].replace(/\s+/g, "")
  const estimatedBytes = Math.floor((payload.length * 3) / 4)
  if (estimatedBytes > maxBytes) {
    throw new ScreenshotBeautifierError(
      "fileTooLarge",
      `Estimated ${estimatedBytes} bytes exceeds ${maxBytes}`,
    )
  }
  const bytes = decodeBase64ToBytes(payload)
  if (bytes.byteLength === 0) {
    throw new ScreenshotBeautifierError("invalidDataUrl", "Decoded empty image payload")
  }
  if (bytes.byteLength > maxBytes) {
    throw new ScreenshotBeautifierError(
      "fileTooLarge",
      `${bytes.byteLength} bytes exceeds ${maxBytes}`,
    )
  }
  const ext = MIME_TO_EXT[mime] ?? "png"
  return new File([bytes], `${defaultBaseName}.${ext}`, { type: mime })
}

export function unwrapIncomingScreenshotTransfer(
  transferValue: unknown,
  maxBytes: number = SCREENSHOT_BEAUTIFIER_LIMITS.maxFileBytes,
): File {
  if (typeof File !== "undefined" && transferValue instanceof File) {
    validateImageFile(transferValue, maxBytes)
    return transferValue
  }
  if (typeof Blob !== "undefined" && transferValue instanceof Blob) {
    if (transferValue.size <= 0) {
      throw new ScreenshotBeautifierError("unsupportedFormat", "Empty image blob")
    }
    if (transferValue.size > maxBytes) {
      throw new ScreenshotBeautifierError(
        "fileTooLarge",
        `${transferValue.size} bytes exceeds ${maxBytes} bytes`,
      )
    }
    const rawMime = (transferValue.type || "").trim().toLowerCase()
    const mime = rawMime === "image/jpg" ? "image/jpeg" : rawMime
    if (!mime || !SUPPORTED_IMAGE_MIME_TYPES.has(mime)) {
      throw new ScreenshotBeautifierError("unsupportedFormat", rawMime || "unknown blob mime")
    }
    const ext = MIME_TO_EXT[mime]
    return new File([transferValue], `incoming-screenshot.${ext}`, { type: mime })
  }
  if (typeof transferValue === "string") {
    return dataUrlToImageFile(transferValue, "incoming-screenshot", maxBytes)
  }
  throw new ScreenshotBeautifierError("unsupportedFormat", "Unsupported incoming transfer value")
}

export function validateSourceDimensions(width: number, height: number): void {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new ScreenshotBeautifierError("imageDecodeFailed", "Invalid image dimensions")
  }
  const w = Math.round(width)
  const h = Math.round(height)
  if (
    w > SCREENSHOT_BEAUTIFIER_LIMITS.maxSourceEdge ||
    h > SCREENSHOT_BEAUTIFIER_LIMITS.maxSourceEdge ||
    w * h > SCREENSHOT_BEAUTIFIER_LIMITS.maxSourcePixels
  ) {
    throw new ScreenshotBeautifierError(
      "sourceDimensionsExceeded",
      `${w}x${h} exceeds ${SCREENSHOT_BEAUTIFIER_LIMITS.maxSourceEdge}px / 32MP`,
    )
  }
}

export function validateOutputBudget(width: number, height: number): void {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new ScreenshotBeautifierError("outputDimensionsExceeded", "Invalid output dimensions")
  }
  const w = Math.round(width)
  const h = Math.round(height)
  if (
    w > SCREENSHOT_BEAUTIFIER_LIMITS.maxOutputEdge ||
    h > SCREENSHOT_BEAUTIFIER_LIMITS.maxOutputEdge ||
    w * h > SCREENSHOT_BEAUTIFIER_LIMITS.maxOutputPixels
  ) {
    throw new ScreenshotBeautifierError(
      "outputDimensionsExceeded",
      `${w}x${h} exceeds ${SCREENSHOT_BEAUTIFIER_LIMITS.maxOutputEdge}px / 32MP`,
    )
  }
}

// ---------------------------------------------------------------------------
// Color utilities & dominant color extraction
// ---------------------------------------------------------------------------

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

export function normalizeHexColor(raw: string, fallback = "#67b26f"): string {
  const trimmed = raw.trim()
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase()
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1]
    const g = trimmed[2]
    const b = trimmed[3]
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase()
  }
  return fallback.toLowerCase()
}

export function hexToRgb(hex: string): RgbColor {
  const norm = normalizeHexColor(hex, "#000000")
  return {
    r: Number.parseInt(norm.slice(1, 3), 16),
    g: Number.parseInt(norm.slice(3, 5), 16),
    b: Number.parseInt(norm.slice(5, 7), 16),
  }
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0")
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`
}

export function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = clamp(r, 0, 255) / 255
  const gn = clamp(g, 0, 255) / 255
  const bn = clamp(b, 0, 255) / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const delta = max - min
  const l = (max + min) / 2

  let h = 0
  let s = 0
  if (delta !== 0) {
    s = delta / (1 - Math.abs(2 * l - 1))
    if (max === rn) {
      h = 60 * (((gn - bn) / delta) % 6)
    } else if (max === gn) {
      h = 60 * ((bn - rn) / delta + 2)
    } else {
      h = 60 * ((rn - gn) / delta + 4)
    }
    if (h < 0) h += 360
  }
  return { h, s, l }
}

export function hslToRgb(h: number, s: number, l: number): RgbColor {
  const hn = ((h % 360) + 360) % 360
  const sn = clamp(s, 0, 1)
  const ln = clamp(l, 0, 1)
  const c = (1 - Math.abs(2 * ln - 1)) * sn
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1))
  const m = ln - c / 2

  let rp = 0
  let gp = 0
  let bp = 0
  if (hn < 60) {
    rp = c
    gp = x
  } else if (hn < 120) {
    rp = x
    gp = c
  } else if (hn < 180) {
    gp = c
    bp = x
  } else if (hn < 240) {
    gp = x
    bp = c
  } else if (hn < 300) {
    rp = x
    bp = c
  } else {
    rp = c
    bp = x
  }

  return {
    r: Math.round((rp + m) * 255),
    g: Math.round((gp + m) * 255),
    b: Math.round((bp + m) * 255),
  }
}

export function relativeLuminance(rgb: RgbColor): number {
  const linearize = (channel: number) => {
    const v = clamp(channel, 0, 255) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linearize(rgb.r) + 0.7152 * linearize(rgb.g) + 0.0722 * linearize(rgb.b)
}

function rgbDistance(a: RgbColor, b: RgbColor): number {
  const dr = a.r - b.r
  const dg = a.g - b.g
  const db = a.b - b.b
  return Math.sqrt(dr * dr + dg * dg + db * db)
}

export function resolveBackgroundColors(bg: BackgroundSettings): {
  kind: "gradient" | "solid" | "transparent"
  colors: string[]
  angle: number
} {
  if (bg.kind === "transparent") {
    return { kind: "transparent", colors: [], angle: bg.angle }
  }
  if (bg.kind === "solid") {
    return { kind: "solid", colors: [normalizeHexColor(bg.solidColor, "#f3f6f1")], angle: 0 }
  }
  if (bg.kind === "custom-gradient") {
    const c1 = normalizeHexColor(bg.color1, "#d4f0c2")
    const c2 = normalizeHexColor(bg.color2, "#67b26f")
    const c3 = normalizeHexColor(bg.color3, "#2f6b4f")
    return {
      kind: "gradient",
      colors: bg.useThreeStops ? [c1, c2, c3] : [c1, c2],
      angle: ((bg.angle % 360) + 360) % 360,
    }
  }
  const preset = BACKGROUND_PRESETS.find((p) => p.id === bg.presetId) ?? BACKGROUND_PRESETS[0]
  if (preset.kind === "transparent") {
    return { kind: "transparent", colors: [], angle: preset.angle }
  }
  return {
    kind: preset.kind,
    colors: [...preset.colors],
    angle: preset.angle,
  }
}

export function estimateBackgroundLuminance(bg: BackgroundSettings): number {
  const resolved = resolveBackgroundColors(bg)
  if (resolved.kind === "transparent" || resolved.colors.length === 0) return 0.85
  let sum = 0
  for (const hex of resolved.colors) {
    sum += relativeLuminance(hexToRgb(hex))
  }
  return sum / resolved.colors.length
}

export function formatBackgroundCssPreview(bg: BackgroundSettings): string {
  const resolved = resolveBackgroundColors(bg)
  if (resolved.kind === "transparent" || resolved.colors.length === 0) {
    return "transparent"
  }
  if (resolved.kind === "solid" || resolved.colors.length === 1) {
    return resolved.colors[0]
  }
  return `linear-gradient(${Math.round(resolved.angle)}deg, ${resolved.colors.join(", ")})`
}

/**
 * Pure TS dominant & accent color extractor from RGBA pixel buffer.
 * Quantizes into 4096 buckets (4 bits/channel), favors vibrant non-extreme colors
 * for UI screenshots, and derives a harmonious 3-stop background gradient.
 */
export function extractDominantColorsFromRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): DominantColorResult {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return {
      primaryHex: "#67b26f",
      secondaryHex: "#2f6b4f",
      tertiaryHex: "#d4f0c2",
      isDarkDominant: false,
      palette: ["#67b26f", "#2f6b4f", "#d4f0c2"],
      derivedGradient: {
        color1: "#d4f0c2",
        color2: "#67b26f",
        color3: "#2f6b4f",
        useThreeStops: true,
        angle: 135,
      },
    }
  }

  interface ColorBucket {
    sumR: number
    sumG: number
    sumB: number
    count: number
    score: number
  }

  const buckets = new Map<number, ColorBucket>()
  const totalPixels = width * height
  const step = Math.max(1, Math.floor(Math.sqrt(totalPixels / 6400)))

  let lumSum = 0
  let validSamples = 0

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const idx = (y * width + x) * 4
      const a = rgba[idx + 3]
      if (a < 32) continue
      const r = rgba[idx]
      const g = rgba[idx + 1]
      const b = rgba[idx + 2]
      const { s, l } = rgbToHsl(r, g, b)

      lumSum += relativeLuminance({ r, g, b })
      validSamples += 1

      // Favor mid-lightness saturated accents slightly while preserving dominant hues
      const midLightness = 1 - Math.abs(l - 0.5) * 1.45
      const weight = 0.65 + s * 2.5 * Math.max(0.18, midLightness)

      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)
      const existing = buckets.get(key)
      if (existing) {
        existing.sumR += r
        existing.sumG += g
        existing.sumB += b
        existing.count += 1
        existing.score += weight
      } else {
        buckets.set(key, { sumR: r, sumG: g, sumB: b, count: 1, score: weight })
      }
    }
  }

  if (validSamples === 0 || buckets.size === 0) {
    return {
      primaryHex: "#67b26f",
      secondaryHex: "#2f6b4f",
      tertiaryHex: "#d4f0c2",
      isDarkDominant: false,
      palette: ["#67b26f", "#2f6b4f", "#d4f0c2"],
      derivedGradient: {
        color1: "#d4f0c2",
        color2: "#67b26f",
        color3: "#2f6b4f",
        useThreeStops: true,
        angle: 135,
      },
    }
  }

  const ranked = Array.from(buckets.values())
    .map((b) => ({
      rgb: {
        r: Math.round(b.sumR / b.count),
        g: Math.round(b.sumG / b.count),
        b: Math.round(b.sumB / b.count),
      },
      count: b.count,
      score: b.score,
    }))
    .sort((a, b) => b.score - a.score)

  const selected: RgbColor[] = [ranked[0].rgb]

  // Pick distinct colors by Euclidean RGB distance
  for (const minDist of [64, 38]) {
    for (const candidate of ranked) {
      if (selected.length >= 4) break
      if (selected.every((existing) => rgbDistance(existing, candidate.rgb) >= minDist)) {
        selected.push(candidate.rgb)
      }
    }
  }

  const primary = selected[0]
  const primaryHsl = rgbToHsl(primary.r, primary.g, primary.b)

  const secondary =
    selected[1] ??
    hslToRgb(
      (primaryHsl.h + 32) % 360,
      clamp(primaryHsl.s * 0.9 + 0.12, 0.18, 0.82),
      clamp(primaryHsl.l > 0.5 ? primaryHsl.l - 0.18 : primaryHsl.l + 0.18, 0.18, 0.84),
    )

  const tertiary =
    selected[2] ??
    hslToRgb(
      (primaryHsl.h + 332) % 360,
      clamp(primaryHsl.s * 0.8 + 0.08, 0.14, 0.78),
      clamp(primaryHsl.l > 0.5 ? primaryHsl.l - 0.28 : primaryHsl.l + 0.28, 0.14, 0.9),
    )

  const isDarkDominant = lumSum / validSamples < 0.34

  // Derive a refined studio background gradient that frames the screenshot nicely
  const pHsl = rgbToHsl(primary.r, primary.g, primary.b)
  const sHsl = rgbToHsl(secondary.r, secondary.g, secondary.b)
  const tHsl = rgbToHsl(tertiary.r, tertiary.g, tertiary.b)

  const stop1Rgb = hslToRgb(
    pHsl.h,
    clamp(Math.max(pHsl.s, 0.28), 0.24, 0.78),
    isDarkDominant ? clamp(pHsl.l * 0.6 + 0.22, 0.2, 0.48) : clamp(pHsl.l * 0.45 + 0.44, 0.58, 0.86),
  )
  const stop2Rgb = hslToRgb(
    sHsl.h,
    clamp(Math.max(sHsl.s, 0.26), 0.22, 0.76),
    isDarkDominant ? clamp(sHsl.l * 0.55 + 0.16, 0.14, 0.42) : clamp(sHsl.l * 0.5 + 0.3, 0.42, 0.74),
  )
  const stop3Rgb = hslToRgb(
    tHsl.h,
    clamp(Math.max(tHsl.s, 0.24), 0.2, 0.72),
    isDarkDominant ? clamp(tHsl.l * 0.5 + 0.1, 0.1, 0.34) : clamp(tHsl.l * 0.5 + 0.2, 0.3, 0.62),
  )

  const primaryHex = rgbToHex(primary.r, primary.g, primary.b)
  const secondaryHex = rgbToHex(secondary.r, secondary.g, secondary.b)
  const tertiaryHex = rgbToHex(tertiary.r, tertiary.g, tertiary.b)

  const palette = Array.from(
    new Set([
      primaryHex,
      secondaryHex,
      tertiaryHex,
      ...selected.map((c) => rgbToHex(c.r, c.g, c.b)),
    ]),
  ).slice(0, 5)

  return {
    primaryHex,
    secondaryHex,
    tertiaryHex,
    isDarkDominant,
    palette,
    derivedGradient: {
      color1: rgbToHex(stop1Rgb.r, stop1Rgb.g, stop1Rgb.b),
      color2: rgbToHex(stop2Rgb.r, stop2Rgb.g, stop2Rgb.b),
      color3: rgbToHex(stop3Rgb.r, stop3Rgb.g, stop3Rgb.b),
      useThreeStops: true,
      angle: 135,
    },
  }
}

// ---------------------------------------------------------------------------
// Deterministic film grain noise texture
// ---------------------------------------------------------------------------

/**
 * Mulberry32 deterministic PRNG for repeatable tileable film grain.
 */
export function generateDeterministicNoiseRgba(
  size = 128,
  seed = 0x5f3759df,
): Uint8ClampedArray {
  const safeSize = Math.max(8, Math.min(256, Math.round(size)))
  const data = new Uint8ClampedArray(safeSize * safeSize * 4)
  let state = seed >>> 0

  for (let i = 0; i < safeSize * safeSize; i++) {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    const rand = ((t ^ (t >>> 14)) >>> 0) / 4294967296

    const offset = i * 4
    // Balanced monochrome grain centered around neutral with alpha modulation
    const bright = rand >= 0.5 ? 255 : 0
    const alpha = Math.round(Math.abs(rand - 0.5) * 2 * 185)
    data[offset] = bright
    data[offset + 1] = bright
    data[offset + 2] = bright
    data[offset + 3] = alpha
  }

  return data
}

let cachedNoiseTile: HTMLCanvasElement | null = null

function getOrCreateNoiseTileCanvas(): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null
  if (cachedNoiseTile) return cachedNoiseTile
  const size = 128
  const tile = document.createElement("canvas")
  tile.width = size
  tile.height = size
  const ctx = tile.getContext("2d")
  if (!ctx || typeof ctx.createImageData !== "function" || typeof ctx.putImageData !== "function") {
    return null
  }
  const rgba = generateDeterministicNoiseRgba(size)
  const imageData = ctx.createImageData(size, size)
  imageData.data.set(rgba)
  ctx.putImageData(imageData, 0, 0)
  cachedNoiseTile = tile
  return tile
}

export function drawFilmGrainOnContext(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  intensityPct: number,
): void {
  const clampedIntensity = clamp(intensityPct, 0, 100)
  if (clampedIntensity <= 0) return

  const tile = getOrCreateNoiseTileCanvas()
  if (!tile || typeof ctx.createPattern !== "function") return

  const pattern = ctx.createPattern(tile, "repeat")
  if (!pattern) return

  ctx.save()
  ctx.globalAlpha = (clampedIntensity / 100) * 0.32
  ctx.fillStyle = pattern
  ctx.fillRect(0, 0, width, height)
  ctx.restore()
}

// ---------------------------------------------------------------------------
// Frame insets & layout geometry calculations
// ---------------------------------------------------------------------------

export function computeFrameInsets(frameStyle: WindowFrameStyle, uiScale = 1): FrameInsets {
  const scale = clamp(uiScale, 0.5, 2.5)
  switch (frameStyle) {
    case "none":
      return { top: 0, right: 0, bottom: 0, left: 0, headerHeight: 0, borderWidth: 0 }
    case "macos-light":
    case "macos-dark": {
      const headerHeight = Math.round(40 * scale)
      return { top: headerHeight, right: 0, bottom: 0, left: 0, headerHeight, borderWidth: 1 }
    }
    case "browser-light":
    case "browser-dark": {
      const headerHeight = Math.round(52 * scale)
      return { top: headerHeight, right: 0, bottom: 0, left: 0, headerHeight, borderWidth: 1 }
    }
    case "glass": {
      const bw = Math.round(14 * scale)
      return { top: bw, right: bw, bottom: bw, left: bw, headerHeight: 0, borderWidth: bw }
    }
    case "solid-frame": {
      const bw = Math.round(20 * scale)
      const bottom = Math.round(26 * scale)
      return { top: bw, right: bw, bottom, left: bw, headerHeight: 0, borderWidth: bw }
    }
  }
}

const FIXED_ASPECT_RATIOS: Record<
  Exclude<BeautifyAspectPreset, "auto" | "og">,
  { ratio: number; minW: number; minH: number }
> = {
  "16:9": { ratio: 16 / 9, minW: 1600, minH: 900 },
  "4:3": { ratio: 4 / 3, minW: 1440, minH: 1080 },
  "1:1": { ratio: 1, minW: 1200, minH: 1200 },
  "3:4": { ratio: 3 / 4, minW: 1080, minH: 1440 },
  "9:16": { ratio: 9 / 16, minW: 1080, minH: 1920 },
}

export function computeBeautifyLayout(
  sourceWidth: number,
  sourceHeight: number,
  options: BeautifyOptions,
  exportScale: ExportScale = 1,
): BeautifyLayoutPlan {
  validateSourceDimensions(sourceWidth, sourceHeight)

  const srcW = Math.round(sourceWidth)
  const srcH = Math.round(sourceHeight)
  const padding = Math.round(
    clamp(options.padding, SCREENSHOT_BEAUTIFIER_LIMITS.minPadding, SCREENSHOT_BEAUTIFIER_LIMITS.maxPadding),
  )

  const uiScale = clamp(Math.min(srcW, srcH) / 900, 0.75, 1.4)
  const rawInsets = computeFrameInsets(options.frameStyle, uiScale)
  const naturalFrameW = srcW + rawInsets.left + rawInsets.right
  const naturalFrameH = srcH + rawInsets.top + rawInsets.bottom

  let canvasWidth = naturalFrameW + padding * 2
  let canvasHeight = naturalFrameH + padding * 2

  const hasWatermark = options.watermarkText.trim().length > 0
  const minWatermarkBottom = hasWatermark ? Math.max(padding, 36) : padding

  if (options.aspectPreset === "auto") {
    canvasWidth = naturalFrameW + padding * 2
    canvasHeight = naturalFrameH + padding + minWatermarkBottom
  } else if (options.aspectPreset === "og") {
    canvasWidth = 1200
    canvasHeight = 630
  } else {
    const spec = FIXED_ASPECT_RATIOS[options.aspectPreset]
    const requiredW = naturalFrameW + padding * 2
    const requiredH = naturalFrameH + padding + minWatermarkBottom

    let targetW = Math.max(spec.minW, requiredW)
    let targetH = Math.round(targetW / spec.ratio)
    if (targetH < Math.max(spec.minH, requiredH)) {
      targetH = Math.max(spec.minH, requiredH)
      targetW = Math.round(targetH * spec.ratio)
    }

    // Keep logical 1x canvas within safe 1x cap if source itself is large
    const maxEdge = SCREENSHOT_BEAUTIFIER_LIMITS.maxOutputEdge
    if (targetW > maxEdge || targetH > maxEdge) {
      const shrink = Math.min(maxEdge / targetW, maxEdge / targetH)
      targetW = Math.max(1, Math.floor(targetW * shrink))
      targetH = Math.max(1, Math.floor(targetH * shrink))
    }
    if (targetW * targetH > SCREENSHOT_BEAUTIFIER_LIMITS.maxOutputPixels) {
      const shrink = Math.sqrt(SCREENSHOT_BEAUTIFIER_LIMITS.maxOutputPixels / (targetW * targetH))
      targetW = Math.max(1, Math.floor(targetW * shrink))
      targetH = Math.max(1, Math.floor(targetH * shrink))
    }

    canvasWidth = targetW
    canvasHeight = targetH
  }

  const outputWidth = Math.round(canvasWidth * exportScale)
  const outputHeight = Math.round(canvasHeight * exportScale)
  validateOutputBudget(outputWidth, outputHeight)

  // Fit framed screenshot inside available inner bounds
  const effectivePadX = Math.min(padding, Math.floor(canvasWidth * 0.35))
  const effectivePadTop = Math.min(padding, Math.floor(canvasHeight * 0.32))
  const effectivePadBottom = Math.min(
    hasWatermark ? Math.max(padding, 36) : padding,
    Math.floor(canvasHeight * 0.35),
  )

  const availW = Math.max(40, canvasWidth - effectivePadX * 2)
  const availH = Math.max(40, canvasHeight - effectivePadTop - effectivePadBottom)

  const fitRatio =
    options.aspectPreset === "auto"
      ? 1
      : Math.min(availW / naturalFrameW, availH / naturalFrameH)

  const fittedUiScale = clamp(uiScale * fitRatio, 0.55, 1.4)
  const frameInsets = computeFrameInsets(options.frameStyle, fittedUiScale)

  const imgAvailW = Math.max(16, availW - frameInsets.left - frameInsets.right)
  const imgAvailH = Math.max(16, availH - frameInsets.top - frameInsets.bottom)

  const imgScale =
    options.aspectPreset === "auto" ? 1 : Math.min(imgAvailW / srcW, imgAvailH / srcH)

  const imgW = Math.max(1, Math.round(srcW * imgScale))
  const imgH = Math.max(1, Math.round(srcH * imgScale))

  const frameW = imgW + frameInsets.left + frameInsets.right
  const frameH = imgH + frameInsets.top + frameInsets.bottom

  const frameX = Math.round((canvasWidth - frameW) / 2)
  const frameY = Math.round(
    effectivePadTop + (canvasHeight - effectivePadTop - effectivePadBottom - frameH) / 2,
  )

  return {
    canvasWidth,
    canvasHeight,
    outputWidth,
    outputHeight,
    exportScale,
    uiScale: fittedUiScale,
    frameInsets,
    frameRect: { x: frameX, y: frameY, width: frameW, height: frameH },
    imageRect: {
      x: frameX + frameInsets.left,
      y: frameY + frameInsets.top,
      width: imgW,
      height: imgH,
    },
  }
}

export function computeOgCardLayout(
  options: Pick<OgCardOptions, "presetId">,
  exportScale: ExportScale = 1,
): OgCardLayoutPlan {
  const spec = OG_CARD_PRESETS.find((p) => p.id === options.presetId) ?? OG_CARD_PRESETS[0]
  const outputWidth = Math.round(spec.width * exportScale)
  const outputHeight = Math.round(spec.height * exportScale)
  validateOutputBudget(outputWidth, outputHeight)
  return {
    canvasWidth: spec.width,
    canvasHeight: spec.height,
    outputWidth,
    outputHeight,
    exportScale,
  }
}

// ---------------------------------------------------------------------------
// Pure TS CJK + Latin mixed text line wrapping with ellipsis truncation
// ---------------------------------------------------------------------------

const CJK_CHAR_RE =
  /[\u2E80-\u2EFF\u3000-\u303F\u3040-\u309F\u30A0-\u30FF\u3100-\u312F\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/

const NO_LINE_START_PUNCT = new Set([
  "，",
  "。",
  "！",
  "？",
  "；",
  "：",
  "、",
  "）",
  "》",
  "」",
  "』",
  "】",
  "”",
  "’",
  ",",
  ".",
  "!",
  "?",
  ";",
  ":",
  ")",
  "]",
  "}",
])

function tokenizeMixedLine(paragraph: string): string[] {
  const tokens: string[] = []
  let buffer = ""

  const flush = () => {
    if (buffer) {
      tokens.push(buffer)
      buffer = ""
    }
  }

  for (const ch of Array.from(paragraph)) {
    if (ch === " " || ch === "\t") {
      flush()
      if (tokens.length > 0 && tokens[tokens.length - 1] !== " ") {
        tokens.push(" ")
      }
      continue
    }
    if (CJK_CHAR_RE.test(ch)) {
      flush()
      if (NO_LINE_START_PUNCT.has(ch) && tokens.length > 0 && tokens[tokens.length - 1] !== " ") {
        tokens[tokens.length - 1] += ch
      } else {
        tokens.push(ch)
      }
      continue
    }
    buffer += ch
  }
  flush()
  return tokens
}

function truncateLineWithEllipsis(
  line: string,
  maxWidth: number,
  measureWidth: (text: string) => number,
): string {
  const ellipsis = "…"
  const trimmedBase = line.trimEnd()
  if (measureWidth(trimmedBase + ellipsis) <= maxWidth) {
    return trimmedBase + ellipsis
  }
  const chars = Array.from(trimmedBase)
  while (chars.length > 0) {
    chars.pop()
    const candidate = chars.join("").trimEnd() + ellipsis
    if (measureWidth(candidate) <= maxWidth) {
      return candidate
    }
  }
  return measureWidth(ellipsis) <= maxWidth ? ellipsis : ""
}

/**
 * Pure TS mixed CJK + Latin word wrapper.
 * - CJK characters wrap individually (keeping closing punctuation attached).
 * - Latin words stay intact unless a single word exceeds maxWidth, in which case it breaks by character.
 * - Enforces maxLines and appends an ellipsis ("…") that fits within maxWidth when truncated.
 */
export function wrapMixedTextLines(
  text: string,
  maxWidth: number,
  maxLines: number,
  measureWidth: (segment: string) => number,
): WrappedTextResult {
  const normalized = text.replace(/\r\n?/g, "\n").trim()
  if (!normalized || maxWidth <= 0 || maxLines <= 0) {
    return { lines: [], truncated: false }
  }

  const paragraphs = normalized.split("\n")
  const allLines: string[] = []

  for (const rawParagraph of paragraphs) {
    const paragraph = rawParagraph.trim()
    if (!paragraph) {
      if (allLines.length > 0) allLines.push("")
      continue
    }

    const tokens = tokenizeMixedLine(paragraph)
    let currentLine = ""

    const pushLine = () => {
      allLines.push(currentLine.trimEnd())
      currentLine = ""
    }

    for (const token of tokens) {
      if (token === " ") {
        if (!currentLine) continue
        if (measureWidth(currentLine + " ") <= maxWidth) {
          currentLine += " "
        } else {
          pushLine()
        }
        continue
      }

      const candidate = currentLine ? currentLine + token : token
      if (measureWidth(candidate) <= maxWidth) {
        currentLine = candidate
        continue
      }

      // If current line already has content, flush it and retry token on new line
      if (currentLine) {
        pushLine()
        if (measureWidth(token) <= maxWidth) {
          currentLine = token
          continue
        }
      }

      // Single token exceeds maxWidth: split by grapheme/character
      for (const ch of Array.from(token)) {
        const next = currentLine + ch
        if (currentLine && measureWidth(next) > maxWidth) {
          pushLine()
          currentLine = ch
        } else {
          currentLine = next
        }
      }
    }

    if (currentLine) {
      pushLine()
    }
  }

  if (allLines.length <= maxLines) {
    return { lines: allLines, truncated: false }
  }

  const kept = allLines.slice(0, maxLines)
  kept[maxLines - 1] = truncateLineWithEllipsis(kept[maxLines - 1], maxWidth, measureWidth)
  return { lines: kept, truncated: true }
}

// ---------------------------------------------------------------------------
// Canvas 2D vector drawing helpers
// ---------------------------------------------------------------------------

function traceRoundedRectSubpath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number | { tl: number; tr: number; br: number; bl: number },
): void {
  const maxR = Math.max(0, Math.min(width, height) / 2)
  const r =
    typeof radius === "number"
      ? {
          tl: clamp(radius, 0, maxR),
          tr: clamp(radius, 0, maxR),
          br: clamp(radius, 0, maxR),
          bl: clamp(radius, 0, maxR),
        }
      : {
          tl: clamp(radius.tl, 0, maxR),
          tr: clamp(radius.tr, 0, maxR),
          br: clamp(radius.br, 0, maxR),
          bl: clamp(radius.bl, 0, maxR),
        }

  ctx.moveTo(x + r.tl, y)
  ctx.lineTo(x + width - r.tr, y)
  ctx.arcTo(x + width, y, x + width, y + r.tr, r.tr)
  ctx.lineTo(x + width, y + height - r.br)
  ctx.arcTo(x + width, y + height, x + width - r.br, y + height, r.br)
  ctx.lineTo(x + r.bl, y + height)
  ctx.arcTo(x, y + height, x, y + height - r.bl, r.bl)
  ctx.lineTo(x, y + r.tl)
  ctx.arcTo(x, y, x + r.tl, y, r.tl)
  ctx.closePath()
}

export function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number | { tl: number; tr: number; br: number; bl: number },
): void {
  ctx.beginPath()
  traceRoundedRectSubpath(ctx, x, y, width, height, radius)
}

function createAngledGradient(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  angleDeg: number,
  colors: readonly string[],
): CanvasGradient {
  // CSS linear-gradient angle convention: 0deg = up, 90deg = right, 135deg = bottom-right
  const rad = ((angleDeg - 90) * Math.PI) / 180
  const dx = Math.cos(rad)
  const dy = Math.sin(rad)
  const halfLen = (Math.abs(width * dx) + Math.abs(height * dy)) / 2
  const cx = width / 2
  const cy = height / 2
  const grad = ctx.createLinearGradient(
    cx - dx * halfLen,
    cy - dy * halfLen,
    cx + dx * halfLen,
    cy + dy * halfLen,
  )
  if (colors.length === 1) {
    grad.addColorStop(0, colors[0])
    grad.addColorStop(1, colors[0])
  } else {
    colors.forEach((color, idx) => {
      grad.addColorStop(idx / (colors.length - 1), color)
    })
  }
  return grad
}

export function drawBackgroundOnContext(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  bg: BackgroundSettings,
  canvasRadius: number,
  opaqueFallbackHex?: string,
): void {
  ctx.clearRect(0, 0, width, height)

  if (opaqueFallbackHex) {
    ctx.save()
    ctx.fillStyle = normalizeHexColor(opaqueFallbackHex, "#ffffff")
    ctx.fillRect(0, 0, width, height)
    ctx.restore()
  }

  const resolved = resolveBackgroundColors(bg)
  if (resolved.kind === "transparent") return

  ctx.save()
  if (canvasRadius > 0) {
    traceRoundedRect(ctx, 0, 0, width, height, canvasRadius)
    ctx.clip()
  }

  if (resolved.kind === "solid" || resolved.colors.length === 1) {
    ctx.fillStyle = resolved.colors[0]
    ctx.fillRect(0, 0, width, height)
  } else {
    ctx.fillStyle = createAngledGradient(ctx, width, height, resolved.angle, resolved.colors)
    ctx.fillRect(0, 0, width, height)
  }

  if (bg.noiseIntensity > 0) {
    drawFilmGrainOnContext(ctx, width, height, bg.noiseIntensity)
  }
  ctx.restore()
}

interface ShadowLayerSpec {
  offsetY: number
  blur: number
  color: string
}

const SHADOW_LAYERS: Record<ShadowPreset, readonly ShadowLayerSpec[]> = {
  none: [],
  soft: [
    { offsetY: 12, blur: 28, color: "rgba(15, 23, 42, 0.16)" },
    { offsetY: 4, blur: 10, color: "rgba(15, 23, 42, 0.08)" },
  ],
  standard: [
    { offsetY: 28, blur: 58, color: "rgba(15, 23, 42, 0.28)" },
    { offsetY: 10, blur: 20, color: "rgba(15, 23, 42, 0.14)" },
    { offsetY: 2, blur: 6, color: "rgba(15, 23, 42, 0.10)" },
  ],
  dramatic: [
    { offsetY: 44, blur: 92, color: "rgba(9, 13, 22, 0.44)" },
    { offsetY: 18, blur: 36, color: "rgba(9, 13, 22, 0.24)" },
    { offsetY: 4, blur: 10, color: "rgba(9, 13, 22, 0.16)" },
  ],
}

function drawLayeredShadow(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  rect: RectBox,
  radius: number,
  preset: ShadowPreset,
  scaleFactor: number,
): void {
  const layers = SHADOW_LAYERS[preset]
  if (!layers.length) return

  // Clip strictly to the exterior of `rect` via evenodd rule so soft shadows
  // never paint an opaque dark backdrop beneath frosted glass bezels or
  // transparent PNG screenshots.
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, canvasWidth, canvasHeight)
  traceRoundedRectSubpath(ctx, rect.x, rect.y, rect.width, rect.height, radius)
  ctx.clip("evenodd")

  for (const layer of layers) {
    ctx.save()
    ctx.shadowColor = layer.color
    ctx.shadowBlur = layer.blur * scaleFactor
    ctx.shadowOffsetX = 0
    ctx.shadowOffsetY = layer.offsetY * scaleFactor
    ctx.fillStyle = "rgba(15, 23, 42, 0.85)"
    traceRoundedRect(ctx, rect.x, rect.y, rect.width, rect.height, radius)
    ctx.fill()
    ctx.restore()
  }

  ctx.restore()
}

function drawTrafficLights(
  ctx: CanvasRenderingContext2D,
  startX: number,
  centerY: number,
  uiScale: number,
): void {
  const r = Math.max(4, 6 * uiScale)
  const gap = Math.max(12, 20 * uiScale)
  const colors = ["#ff5f56", "#ffbd2e", "#27c93f"]
  const strokes = ["rgba(224, 68, 62, 0.8)", "rgba(222, 161, 35, 0.8)", "rgba(26, 171, 41, 0.8)"]

  colors.forEach((fill, idx) => {
    const cx = startX + idx * gap
    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, centerY, r, 0, Math.PI * 2)
    ctx.fillStyle = fill
    ctx.fill()
    ctx.lineWidth = Math.max(0.75, uiScale * 0.8)
    ctx.strokeStyle = strokes[idx]
    ctx.stroke()
    ctx.restore()
  })
}

function drawLockIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  centerY: number,
  size: number,
  color: string,
): void {
  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = Math.max(1.2, size * 0.14)

  const bodyW = size * 0.72
  const bodyH = size * 0.52
  const bodyX = x
  const bodyY = centerY - bodyH * 0.2

  // Shackle arc
  ctx.beginPath()
  ctx.arc(bodyX + bodyW / 2, bodyY, bodyW * 0.3, Math.PI, 0, false)
  ctx.stroke()

  // Lock body
  traceRoundedRect(ctx, bodyX, bodyY, bodyW, bodyH, size * 0.14)
  ctx.fill()
  ctx.restore()
}

function truncateSingleLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (!text || maxWidth <= 8) return ""
  if (ctx.measureText(text).width <= maxWidth) return text
  const chars = Array.from(text)
  while (chars.length > 0) {
    chars.pop()
    const candidate = `${chars.join("")}…`
    if (ctx.measureText(candidate).width <= maxWidth) return candidate
  }
  return "…"
}

const SANS_FONT_STACK =
  '"Inter", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, -apple-system, sans-serif'
const MONO_FONT_STACK =
  '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'

/**
 * Full Mode 1 (Screenshot Beautifier) Canvas 2D renderer.
 */
export function renderBeautifyOnContext(
  ctx: CanvasRenderingContext2D,
  screenshot: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  options: BeautifyOptions,
  exportScale: ExportScale = 1,
  opaqueFallbackHex?: string,
): BeautifyLayoutPlan {
  const plan = computeBeautifyLayout(sourceWidth, sourceHeight, options, exportScale)

  ctx.save()
  ctx.scale(exportScale, exportScale)

  const canvasRadius = clamp(options.canvasRadius, 0, SCREENSHOT_BEAUTIFIER_LIMITS.maxCanvasRadius)
  const windowRadius = clamp(options.windowRadius, 0, SCREENSHOT_BEAUTIFIER_LIMITS.maxWindowRadius)

  drawBackgroundOnContext(
    ctx,
    plan.canvasWidth,
    plan.canvasHeight,
    options.background,
    canvasRadius,
    opaqueFallbackHex,
  )

  const { frameRect, imageRect, frameInsets, uiScale } = plan

  // Multi-layer exterior shadow beneath window frame
  drawLayeredShadow(
    ctx,
    plan.canvasWidth,
    plan.canvasHeight,
    frameRect,
    windowRadius,
    options.shadowPreset,
    Math.max(0.65, uiScale),
  )

  const isMac = options.frameStyle === "macos-light" || options.frameStyle === "macos-dark"
  const isBrowser = options.frameStyle === "browser-light" || options.frameStyle === "browser-dark"
  const isDarkChrome = options.frameStyle === "macos-dark" || options.frameStyle === "browser-dark"

  if (options.frameStyle === "glass") {
    ctx.save()
    traceRoundedRect(ctx, frameRect.x, frameRect.y, frameRect.width, frameRect.height, windowRadius)
    ctx.fillStyle = "rgba(255, 255, 255, 0.24)"
    ctx.fill()
    ctx.lineWidth = Math.max(1.2, 1.5 * uiScale)
    ctx.strokeStyle = "rgba(255, 255, 255, 0.5)"
    ctx.stroke()
    ctx.restore()
  } else if (options.frameStyle === "solid-frame") {
    ctx.save()
    traceRoundedRect(ctx, frameRect.x, frameRect.y, frameRect.width, frameRect.height, windowRadius)
    ctx.fillStyle = "#ffffff"
    ctx.fill()
    ctx.lineWidth = 1
    ctx.strokeStyle = "rgba(15, 23, 42, 0.08)"
    ctx.stroke()
    ctx.restore()
  } else if (isMac || isBrowser) {
    ctx.save()
    traceRoundedRect(ctx, frameRect.x, frameRect.y, frameRect.width, frameRect.height, windowRadius)
    ctx.clip()

    // Window header background
    const headerGrad = ctx.createLinearGradient(
      frameRect.x,
      frameRect.y,
      frameRect.x,
      frameRect.y + frameInsets.headerHeight,
    )
    if (isDarkChrome) {
      headerGrad.addColorStop(0, "#262934")
      headerGrad.addColorStop(1, "#1e2028")
    } else {
      headerGrad.addColorStop(0, "#f9fafb")
      headerGrad.addColorStop(1, "#eef1f5")
    }
    ctx.fillStyle = headerGrad
    ctx.fillRect(frameRect.x, frameRect.y, frameRect.width, frameInsets.headerHeight)

    // Bottom hairline divider
    ctx.fillStyle = isDarkChrome ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.09)"
    ctx.fillRect(frameRect.x, frameRect.y + frameInsets.headerHeight - 1, frameRect.width, 1)

    const headerCenterY = frameRect.y + frameInsets.headerHeight / 2
    const lightsX = frameRect.x + Math.round(20 * uiScale)
    drawTrafficLights(ctx, lightsX, headerCenterY, uiScale)

    if (isMac) {
      const titleText = options.windowTitle.trim()
      if (titleText) {
        ctx.font = `500 ${Math.round(13 * uiScale)}px ${SANS_FONT_STACK}`
        ctx.fillStyle = isDarkChrome ? "rgba(241, 245, 249, 0.78)" : "rgba(30, 41, 59, 0.76)"
        ctx.textAlign = "center"
        ctx.textBaseline = "middle"
        const safeMaxW = Math.max(40, frameRect.width - Math.round(160 * uiScale))
        ctx.fillText(
          truncateSingleLine(ctx, titleText, safeMaxW),
          frameRect.x + frameRect.width / 2,
          headerCenterY,
        )
      }
    } else if (isBrowser) {
      const pillH = Math.round(28 * uiScale)
      const pillW = Math.max(
        100,
        Math.min(frameRect.width - Math.round(150 * uiScale), Math.round(frameRect.width * 0.56)),
      )
      const pillX = frameRect.x + Math.round((frameRect.width - pillW) / 2)
      const pillY = Math.round(headerCenterY - pillH / 2)

      traceRoundedRect(ctx, pillX, pillY, pillW, pillH, pillH / 2)
      ctx.fillStyle = isDarkChrome ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)"
      ctx.fill()

      const lockSize = Math.round(12 * uiScale)
      const urlText = options.browserUrl.trim() || "https://example.com"
      ctx.font = `400 ${Math.round(12 * uiScale)}px ${SANS_FONT_STACK}`
      const textMaxW = Math.max(30, pillW - lockSize - Math.round(30 * uiScale))
      const displayUrl = truncateSingleLine(ctx, urlText, textMaxW)
      const textW = ctx.measureText(displayUrl).width
      const groupW = lockSize + Math.round(6 * uiScale) + textW
      const startX = pillX + Math.round((pillW - groupW) / 2)

      drawLockIcon(
        ctx,
        startX,
        headerCenterY,
        lockSize,
        isDarkChrome ? "rgba(148, 163, 184, 0.85)" : "rgba(71, 85, 105, 0.78)",
      )

      ctx.fillStyle = isDarkChrome ? "rgba(226, 232, 240, 0.88)" : "rgba(30, 41, 59, 0.82)"
      ctx.textAlign = "left"
      ctx.textBaseline = "middle"
      ctx.fillText(displayUrl, startX + lockSize + Math.round(6 * uiScale), headerCenterY)
    }

    ctx.restore()
  }

  // Draw the screenshot image clipped cleanly to inner radius
  ctx.save()
  const innerRadius =
    options.frameStyle === "glass" || options.frameStyle === "solid-frame"
      ? Math.max(0, windowRadius - Math.round(frameInsets.borderWidth * 0.45))
      : isMac || isBrowser
        ? { tl: 0, tr: 0, br: windowRadius, bl: windowRadius }
        : windowRadius

  traceRoundedRect(ctx, imageRect.x, imageRect.y, imageRect.width, imageRect.height, innerRadius)
  ctx.clip()
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(screenshot, imageRect.x, imageRect.y, imageRect.width, imageRect.height)
  ctx.restore()

  // Crisp subtle outer rim for elevated frames
  if (options.frameStyle !== "none") {
    ctx.save()
    traceRoundedRect(ctx, frameRect.x, frameRect.y, frameRect.width, frameRect.height, windowRadius)
    ctx.lineWidth = 1
    ctx.strokeStyle = isDarkChrome
      ? "rgba(255, 255, 255, 0.14)"
      : options.frameStyle === "glass"
        ? "rgba(255, 255, 255, 0.45)"
        : "rgba(15, 23, 42, 0.12)"
    ctx.stroke()
    ctx.restore()
  }

  // Optional bottom corner watermark / signature
  const watermark = options.watermarkText.trim().slice(0, SCREENSHOT_BEAUTIFIER_LIMITS.maxWatermarkChars)
  if (watermark) {
    const bgLum = estimateBackgroundLuminance(options.background)
    const isLightBg = bgLum >= 0.48
    const fontSize = Math.round(clamp(Math.min(plan.canvasWidth, plan.canvasHeight) * 0.02, 12, 20))
    const marginX = Math.round(Math.max(20, plan.canvasWidth * 0.026))
    const marginY = Math.round(Math.max(16, Math.min(28, plan.canvasHeight * 0.025)))

    ctx.save()
    ctx.font = `600 ${fontSize}px ${SANS_FONT_STACK}`
    ctx.textBaseline = "bottom"
    ctx.fillStyle = isLightBg ? "rgba(15, 23, 42, 0.62)" : "rgba(255, 255, 255, 0.78)"
    ctx.shadowColor = isLightBg ? "rgba(255, 255, 255, 0.45)" : "rgba(0, 0, 0, 0.35)"
    ctx.shadowBlur = 4
    ctx.shadowOffsetY = 1

    const maxWatermarkW = Math.max(80, plan.canvasWidth - marginX * 2)
    const displayWatermark = truncateSingleLine(ctx, watermark, maxWatermarkW)

    if (options.watermarkPosition === "bottom-left") {
      ctx.textAlign = "left"
      ctx.fillText(displayWatermark, marginX, plan.canvasHeight - marginY)
    } else if (options.watermarkPosition === "bottom-center") {
      ctx.textAlign = "center"
      ctx.fillText(displayWatermark, plan.canvasWidth / 2, plan.canvasHeight - marginY)
    } else {
      ctx.textAlign = "right"
      ctx.fillText(displayWatermark, plan.canvasWidth - marginX, plan.canvasHeight - marginY)
    }
    ctx.restore()
  }

  ctx.restore()
  return plan
}

// ---------------------------------------------------------------------------
// Mode 2: Social Share Card (Open Graph) Canvas 2D renderer
// ---------------------------------------------------------------------------

function resolveOgPalette(options: OgCardOptions): {
  titleColor: string
  subtitleColor: string
  footerColor: string
  badgeBg: string
  badgeBorder: string
  badgeText: string
  cardBorder: string
  gridLine: string
} {
  const bgLum = estimateBackgroundLuminance(options.background)
  const useDarkText =
    options.textTheme === "dark" || (options.textTheme === "auto" && bgLum >= 0.48)

  if (useDarkText) {
    return {
      titleColor: "#0f172a",
      subtitleColor: "rgba(30, 41, 59, 0.8)",
      footerColor: "rgba(30, 41, 59, 0.72)",
      badgeBg: "rgba(15, 23, 42, 0.08)",
      badgeBorder: "rgba(15, 23, 42, 0.16)",
      badgeText: "#0f172a",
      cardBorder: "rgba(15, 23, 42, 0.12)",
      gridLine: "rgba(15, 23, 42, 0.055)",
    }
  }
  return {
    titleColor: "#f8fafc",
    subtitleColor: "rgba(226, 232, 240, 0.86)",
    footerColor: "rgba(226, 232, 240, 0.78)",
    badgeBg: "rgba(255, 255, 255, 0.14)",
    badgeBorder: "rgba(255, 255, 255, 0.28)",
    badgeText: "#ffffff",
    cardBorder: "rgba(255, 255, 255, 0.22)",
    gridLine: "rgba(255, 255, 255, 0.075)",
  }
}

export function renderOgCardOnContext(
  ctx: CanvasRenderingContext2D,
  options: OgCardOptions,
  assets: OgCardRenderAssets = {},
  exportScale: ExportScale = 1,
  opaqueFallbackHex?: string,
): OgCardLayoutPlan {
  const plan = computeOgCardLayout(options, exportScale)
  const { canvasWidth: W, canvasHeight: H } = plan

  ctx.save()
  ctx.scale(exportScale, exportScale)

  const canvasRadius = clamp(options.canvasRadius, 0, SCREENSHOT_BEAUTIFIER_LIMITS.maxCanvasRadius)
  drawBackgroundOnContext(ctx, W, H, options.background, canvasRadius, opaqueFallbackHex)

  const palette = resolveOgPalette(options)

  // Clip decorative layers to canvas radius
  ctx.save()
  if (canvasRadius > 0) {
    traceRoundedRect(ctx, 0, 0, W, H, canvasRadius)
    ctx.clip()
  }

  // Subtle geometric grid overlay for editorial polish
  if (options.showDecorativeGrid) {
    ctx.save()
    ctx.strokeStyle = palette.gridLine
    ctx.lineWidth = 1
    const step = 48
    for (let x = step; x < W; x += step) {
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, H)
      ctx.stroke()
    }
    for (let y = step; y < H; y += step) {
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(W, y)
      ctx.stroke()
    }
    ctx.restore()
  }

  // Subtle inner editorial frame
  const inset = Math.round(Math.min(W, H) * 0.045)
  traceRoundedRect(ctx, inset, inset, W - inset * 2, H - inset * 2, Math.max(12, canvasRadius * 0.7))
  ctx.lineWidth = 1.25
  ctx.strokeStyle = palette.cardBorder
  ctx.stroke()

  const isPortrait = H > W
  const padX = Math.round(W * (isPortrait ? 0.085 : 0.075))
  const padY = Math.round(H * (isPortrait ? 0.085 : 0.115))

  const isSplit = options.layout === "split"
  const isCentered = options.layout === "center"

  const textColX = padX
  const textColW = isSplit && !isPortrait ? Math.round((W - padX * 2) * 0.54) : W - padX * 2

  const titleFontSize = Math.round(
    isPortrait ? 62 : isSplit ? 48 : options.presetId === "square-1080x1080" ? 60 : 56,
  )
  const subtitleFontSize = Math.round(isPortrait ? 29 : isSplit ? 22 : 25)
  const badgeFontSize = Math.round(isPortrait ? 20 : 16)
  const footerFontSize = Math.round(isPortrait ? 24 : 20)

  const badgeText = options.badge.trim().slice(0, SCREENSHOT_BEAUTIFIER_LIMITS.maxBadgeChars)
  const titleText = options.title.trim().slice(0, SCREENSHOT_BEAUTIFIER_LIMITS.maxTitleChars)
  const subtitleText = options.subtitle.trim().slice(0, SCREENSHOT_BEAUTIFIER_LIMITS.maxSubtitleChars)
  const footerText = options.footer.trim().slice(0, SCREENSHOT_BEAUTIFIER_LIMITS.maxFooterChars)

  // Measure & wrap title and subtitle
  ctx.font = `800 ${titleFontSize}px ${SANS_FONT_STACK}`
  const titleWrapped = wrapMixedTextLines(
    titleText,
    textColW,
    isPortrait ? 4 : 3,
    (seg) => ctx.measureText(seg).width,
  )

  ctx.font = `400 ${subtitleFontSize}px ${SANS_FONT_STACK}`
  const subtitleWrapped = wrapMixedTextLines(
    subtitleText,
    textColW,
    isPortrait ? 4 : 3,
    (seg) => ctx.measureText(seg).width,
  )

  const badgeH = badgeText ? Math.round(badgeFontSize * 2.1) : 0
  const titleLineH = Math.round(titleFontSize * 1.2)
  const subtitleLineH = Math.round(subtitleFontSize * 1.45)

  const titleBlockH = titleWrapped.lines.length * titleLineH
  const subtitleBlockH = subtitleWrapped.lines.length * subtitleLineH
  const gapAfterBadge = badgeText ? Math.round(titleFontSize * 0.45) : 0
  const gapAfterTitle = subtitleWrapped.lines.length > 0 ? Math.round(subtitleFontSize * 0.85) : 0

  const footerH = Math.max(44, Math.round(footerFontSize * 2.1))
  const splitVisualH = isSplit && isPortrait ? Math.round(H * 0.34) : 0

  const contentAreaTop = padY
  const contentAreaBottom = H - padY - footerH - (splitVisualH > 0 ? splitVisualH + 36 : 24)
  const totalTextH = badgeH + gapAfterBadge + titleBlockH + gapAfterTitle + subtitleBlockH

  let cursorY = Math.max(
    contentAreaTop,
    Math.round(contentAreaTop + (contentAreaBottom - contentAreaTop - totalTextH) / 2),
  )

  const textAnchorX = isCentered ? W / 2 : textColX

  // 1. Badge pill
  if (badgeText) {
    ctx.save()
    ctx.font = `700 ${badgeFontSize}px ${SANS_FONT_STACK}`
    const maxBadgeW = Math.max(80, textColW)
    const displayBadge = truncateSingleLine(ctx, badgeText, maxBadgeW - 36)
    const pillW = Math.min(maxBadgeW, Math.round(ctx.measureText(displayBadge).width + 34))
    const pillX = isCentered ? Math.round((W - pillW) / 2) : textColX

    traceRoundedRect(ctx, pillX, cursorY, pillW, badgeH, badgeH / 2)
    ctx.fillStyle = palette.badgeBg
    ctx.fill()
    ctx.lineWidth = 1.2
    ctx.strokeStyle = palette.badgeBorder
    ctx.stroke()

    ctx.fillStyle = palette.badgeText
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(displayBadge, pillX + pillW / 2, cursorY + badgeH / 2 + 0.5)
    ctx.restore()

    cursorY += badgeH + gapAfterBadge
  }

  // 2. Main headline
  if (titleWrapped.lines.length > 0) {
    ctx.save()
    ctx.font = `800 ${titleFontSize}px ${SANS_FONT_STACK}`
    ctx.fillStyle = palette.titleColor
    ctx.textAlign = isCentered ? "center" : "left"
    ctx.textBaseline = "top"
    titleWrapped.lines.forEach((line, idx) => {
      ctx.fillText(line, textAnchorX, cursorY + idx * titleLineH)
    })
    ctx.restore()
    cursorY += titleBlockH + gapAfterTitle
  }

  // 3. Subtitle
  if (subtitleWrapped.lines.length > 0) {
    ctx.save()
    ctx.font = `400 ${subtitleFontSize}px ${SANS_FONT_STACK}`
    ctx.fillStyle = palette.subtitleColor
    ctx.textAlign = isCentered ? "center" : "left"
    ctx.textBaseline = "top"
    subtitleWrapped.lines.forEach((line, idx) => {
      ctx.fillText(line, textAnchorX, cursorY + idx * subtitleLineH)
    })
    ctx.restore()
  }

  // 4. Split-layout embedded screenshot preview card
  if (isSplit) {
    const previewBox: RectBox = isPortrait
      ? {
          x: padX,
          y: H - padY - footerH - splitVisualH - 18,
          width: W - padX * 2,
          height: splitVisualH,
        }
      : {
          x: textColX + textColW + Math.round(W * 0.035),
          y: padY + 8,
          width: W - padX - (textColX + textColW + Math.round(W * 0.035)),
          height: H - padY * 2 - 16,
        }

    drawLayeredShadow(ctx, W, H, previewBox, 16, "standard", 0.75)

    ctx.save()
    traceRoundedRect(ctx, previewBox.x, previewBox.y, previewBox.width, previewBox.height, 16)
    ctx.clip()

    const headerH = 30
    ctx.fillStyle = "#1e2028"
    ctx.fillRect(previewBox.x, previewBox.y, previewBox.width, headerH)
    drawTrafficLights(ctx, previewBox.x + 16, previewBox.y + headerH / 2, 0.72)

    const bodyX = previewBox.x
    const bodyY = previewBox.y + headerH
    const bodyW = previewBox.width
    const bodyH = Math.max(20, previewBox.height - headerH)

    if (assets.previewImage) {
      ctx.fillStyle = "#0f172a"
      ctx.fillRect(bodyX, bodyY, bodyW, bodyH)
      // Cover-fit preview image neatly inside the split card
      const scale = Math.max(bodyW / assets.previewImage.width, bodyH / assets.previewImage.height)
      const drawW = assets.previewImage.width * scale
      const drawH = assets.previewImage.height * scale
      const drawX = bodyX + (bodyW - drawW) / 2
      const drawY = bodyY + (bodyH - drawH) / 2
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = "high"
      ctx.drawImage(assets.previewImage.source, drawX, drawY, drawW, drawH)
    } else {
      // Built-in decorative vector mini-window when no screenshot uploaded yet
      ctx.save()
      ctx.translate(bodyX, bodyY)
      renderDemoScreenshotOnContext(ctx, bodyW, bodyH, "code")
      ctx.restore()
    }
    ctx.restore()

    ctx.save()
    traceRoundedRect(ctx, previewBox.x, previewBox.y, previewBox.width, previewBox.height, 16)
    ctx.lineWidth = 1.2
    ctx.strokeStyle = "rgba(255, 255, 255, 0.25)"
    ctx.stroke()
    ctx.restore()
  }

  // 5. Footer row with optional Logo / Avatar
  const footerCenterY = H - padY - footerH / 2
  const logoSize = Math.round(footerFontSize * 1.9)
  const logoGap = 14

  ctx.save()
  ctx.font = `600 ${footerFontSize}px ${SANS_FONT_STACK}`
  const maxFooterTextW = Math.max(80, textColW - (assets.logo ? logoSize + logoGap : 0))
  const displayFooter = truncateSingleLine(ctx, footerText, maxFooterTextW)
  const footerTextW = displayFooter ? ctx.measureText(displayFooter).width : 0
  const totalFooterW = (assets.logo ? logoSize + (displayFooter ? logoGap : 0) : 0) + footerTextW

  let footerStartX = isCentered ? Math.round((W - totalFooterW) / 2) : textColX

  if (assets.logo) {
    const logoY = Math.round(footerCenterY - logoSize / 2)
    ctx.save()
    traceRoundedRect(ctx, footerStartX, logoY, logoSize, logoSize, Math.round(logoSize * 0.28))
    ctx.clip()
    const scale = Math.max(logoSize / assets.logo.width, logoSize / assets.logo.height)
    const drawW = assets.logo.width * scale
    const drawH = assets.logo.height * scale
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(
      assets.logo.source,
      footerStartX + (logoSize - drawW) / 2,
      logoY + (logoSize - drawH) / 2,
      drawW,
      drawH,
    )
    ctx.restore()

    ctx.save()
    traceRoundedRect(ctx, footerStartX, logoY, logoSize, logoSize, Math.round(logoSize * 0.28))
    ctx.lineWidth = 1.2
    ctx.strokeStyle = palette.badgeBorder
    ctx.stroke()
    ctx.restore()

    footerStartX += logoSize + logoGap
  }

  if (displayFooter) {
    ctx.fillStyle = palette.footerColor
    ctx.textAlign = "left"
    ctx.textBaseline = "middle"
    ctx.fillText(displayFooter, footerStartX, footerCenterY)
  }
  ctx.restore()

  ctx.restore()
  ctx.restore()
  return plan
}

// ---------------------------------------------------------------------------
// Built-in high-DPI demo screenshot renderer (zero external assets)
// ---------------------------------------------------------------------------

export function renderDemoScreenshotOnContext(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  variant: DemoVariant = "code",
): void {
  ctx.save()

  if (variant === "dashboard") {
    // Clean light SaaS product analytics screenshot
    ctx.fillStyle = "#f8fafc"
    ctx.fillRect(0, 0, width, height)

    const s = Math.min(width / 1280, height / 800)

    // Left sidebar
    const sidebarW = Math.round(220 * s)
    ctx.fillStyle = "#ffffff"
    ctx.fillRect(0, 0, sidebarW, height)
    ctx.fillStyle = "#e2e8f0"
    ctx.fillRect(sidebarW - 1, 0, 1, height)

    // Brand mark
    traceRoundedRect(ctx, 24 * s, 26 * s, 32 * s, 32 * s, 9 * s)
    ctx.fillStyle = "#16a34a"
    ctx.fill()
    ctx.font = `700 ${Math.round(17 * s)}px ${SANS_FONT_STACK}`
    ctx.fillStyle = "#0f172a"
    ctx.textAlign = "left"
    ctx.textBaseline = "middle"
    ctx.fillText("Metrics Studio", 68 * s, 42 * s)

    const navItems = ["Overview", "Traffic & SEO", "Open Graph", "Conversions", "Deployments"]
    navItems.forEach((item, idx) => {
      const ny = (96 + idx * 44) * s
      if (idx === 0) {
        traceRoundedRect(ctx, 16 * s, ny - 16 * s, sidebarW - 32 * s, 34 * s, 10 * s)
        ctx.fillStyle = "#dcfce7"
        ctx.fill()
      }
      ctx.font = `${idx === 0 ? 600 : 500} ${Math.round(14 * s)}px ${SANS_FONT_STACK}`
      ctx.fillStyle = idx === 0 ? "#166534" : "#475569"
      ctx.fillText(item, 32 * s, ny + 1 * s)
    })

    // Header
    const mainX = sidebarW + 32 * s
    const mainW = width - mainX - 32 * s
    ctx.font = `700 ${Math.round(26 * s)}px ${SANS_FONT_STACK}`
    ctx.fillStyle = "#0f172a"
    ctx.fillText("Weekly Product Performance", mainX, 52 * s)

    ctx.font = `400 ${Math.round(14 * s)}px ${SANS_FONT_STACK}`
    ctx.fillStyle = "#64748b"
    ctx.fillText("Local-first telemetry · Updated 2 mins ago", mainX, 78 * s)

    // 3 KPI cards
    const kpis = [
      { label: "Active Creators", value: "48,920", delta: "+18.4%", color: "#16a34a" },
      { label: "Exports / Day", value: "126,410", delta: "+24.1%", color: "#0284c7" },
      { label: "Avg Render Time", value: "14.2 ms", delta: "-31.0%", color: "#7c3aed" },
    ]
    const gap = 20 * s
    const cardW = (mainW - gap * 2) / 3
    const cardY = 112 * s
    const cardH = 128 * s

    kpis.forEach((kpi, idx) => {
      const cx = mainX + idx * (cardW + gap)
      traceRoundedRect(ctx, cx, cardY, cardW, cardH, 16 * s)
      ctx.fillStyle = "#ffffff"
      ctx.fill()
      ctx.strokeStyle = "#e2e8f0"
      ctx.lineWidth = Math.max(1, s)
      ctx.stroke()

      ctx.font = `500 ${Math.round(14 * s)}px ${SANS_FONT_STACK}`
      ctx.fillStyle = "#64748b"
      ctx.fillText(kpi.label, cx + 22 * s, cardY + 34 * s)

      ctx.font = `800 ${Math.round(32 * s)}px ${SANS_FONT_STACK}`
      ctx.fillStyle = "#0f172a"
      ctx.fillText(kpi.value, cx + 22 * s, cardY + 76 * s)

      ctx.font = `600 ${Math.round(13 * s)}px ${SANS_FONT_STACK}`
      ctx.fillStyle = kpi.color
      ctx.fillText(kpi.delta, cx + 22 * s, cardY + 106 * s)
    })

    // Main chart panel
    const chartY = cardY + cardH + 24 * s
    const chartH = Math.max(160 * s, height - chartY - 32 * s)
    traceRoundedRect(ctx, mainX, chartY, mainW, chartH, 18 * s)
    ctx.fillStyle = "#ffffff"
    ctx.fill()
    ctx.strokeStyle = "#e2e8f0"
    ctx.stroke()

    ctx.font = `600 ${Math.round(16 * s)}px ${SANS_FONT_STACK}`
    ctx.fillStyle = "#0f172a"
    ctx.fillText("Canvas Export Volume (7 Days)", mainX + 24 * s, chartY + 34 * s)

    const bars = [0.42, 0.58, 0.52, 0.74, 0.86, 0.79, 0.94]
    const barAreaX = mainX + 36 * s
    const barAreaW = mainW - 72 * s
    const barAreaBottom = chartY + chartH - 36 * s
    const barMaxH = Math.max(40, chartH - 110 * s)
    const barGap = 24 * s
    const barW = Math.max(12, (barAreaW - barGap * (bars.length - 1)) / bars.length)

    bars.forEach((ratio, idx) => {
      const bh = Math.round(barMaxH * ratio)
      const bx = barAreaX + idx * (barW + barGap)
      const by = barAreaBottom - bh
      const grad = ctx.createLinearGradient(bx, by, bx, barAreaBottom)
      grad.addColorStop(0, idx === bars.length - 1 ? "#16a34a" : "#38bdf8")
      grad.addColorStop(1, idx === bars.length - 1 ? "#86efac" : "#bae6fd")
      traceRoundedRect(ctx, bx, by, barW, bh, 10 * s)
      ctx.fillStyle = grad
      ctx.fill()
    })

    ctx.restore()
    return
  }

  // Default: sleek dark code editor demo screenshot
  ctx.fillStyle = "#0f172a"
  ctx.fillRect(0, 0, width, height)

  const s = Math.min(width / 1280, height / 800)

  // Subtle ambient glow
  const glow = ctx.createRadialGradient(
    width * 0.78,
    height * 0.2,
    20 * s,
    width * 0.78,
    height * 0.2,
    width * 0.55,
  )
  glow.addColorStop(0, "rgba(56, 189, 248, 0.14)")
  glow.addColorStop(1, "rgba(15, 23, 42, 0)")
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, width, height)

  // Sidebar file list
  const sidebarW = Math.round(230 * s)
  ctx.fillStyle = "#0b1120"
  ctx.fillRect(0, 0, sidebarW, height)
  ctx.fillStyle = "rgba(148, 163, 184, 0.14)"
  ctx.fillRect(sidebarW - 1, 0, 1, height)

  ctx.font = `700 ${Math.round(12 * s)}px ${SANS_FONT_STACK}`
  ctx.fillStyle = "#64748b"
  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  ctx.fillText("EXPLORER", 22 * s, 32 * s)

  const files = [
    { name: "src/canvas-engine.ts", active: true, color: "#38bdf8" },
    { name: "src/color-extract.ts", active: false, color: "#4ade80" },
    { name: "src/text-wrapper.ts", active: false, color: "#f59e0b" },
    { name: "src/film-grain.ts", active: false, color: "#a78bfa" },
  ]
  files.forEach((file, idx) => {
    const fy = (70 + idx * 38) * s
    if (file.active) {
      traceRoundedRect(ctx, 12 * s, fy - 14 * s, sidebarW - 24 * s, 28 * s, 7 * s)
      ctx.fillStyle = "rgba(56, 189, 248, 0.14)"
      ctx.fill()
    }
    ctx.beginPath()
    ctx.arc(26 * s, fy, 4 * s, 0, Math.PI * 2)
    ctx.fillStyle = file.color
    ctx.fill()

    ctx.font = `500 ${Math.round(13 * s)}px ${MONO_FONT_STACK}`
    ctx.fillStyle = file.active ? "#f1f5f9" : "#94a3b8"
    ctx.fillText(file.name, 40 * s, fy)
  })

  // Code lines
  const codeLines: Array<Array<[string, string]>> = [
    [
      ["export ", "#c084fc"],
      ["function ", "#c084fc"],
      ["renderStudioCard", "#38bdf8"],
      ["(", "#94a3b8"],
      ["ctx", "#f8fafc"],
      [": ", "#94a3b8"],
      ["CanvasRenderingContext2D", "#4ade80"],
      [") {", "#94a3b8"],
    ],
    [
      ["  const ", "#c084fc"],
      ["palette", "#f8fafc"],
      [" = ", "#94a3b8"],
      ["extractDominantColors", "#38bdf8"],
      ["(pixels, width, height)", "#e2e8f0"],
    ],
    [
      ["  const ", "#c084fc"],
      ["gradient", "#f8fafc"],
      [" = ", "#94a3b8"],
      ["deriveHarmoniousGradient", "#38bdf8"],
      ["(palette)", "#e2e8f0"],
    ],
    [],
    [["  // Pure Canvas 2D vector chrome + deterministic film grain", "#64748b"]],
    [
      ["  ", "#94a3b8"],
      ["drawGradientBackground", "#38bdf8"],
      ["(ctx, gradient, ", "#e2e8f0"],
      ["{ noise: ", "#e2e8f0"],
      ["0.18", "#f59e0b"],
      [" })", "#e2e8f0"],
    ],
    [
      ["  ", "#94a3b8"],
      ["drawMacWindowFrame", "#38bdf8"],
      ["(ctx, screenshot, ", "#e2e8f0"],
      ["{ shadow: ", "#e2e8f0"],
      ['"dramatic"', "#4ade80"],
      [" })", "#e2e8f0"],
    ],
    [],
    [
      ["  return ", "#c084fc"],
      ["{ width: ", "#e2e8f0"],
      ["1200", "#f59e0b"],
      [", height: ", "#e2e8f0"],
      ["630", "#f59e0b"],
      [", format: ", "#e2e8f0"],
      ['"image/png"', "#4ade80"],
      [" }", "#e2e8f0"],
    ],
    [["}", "#94a3b8"]],
  ]

  const codeX = sidebarW + 44 * s
  const codeTop = 58 * s
  const lineH = Math.max(24, Math.round(38 * s))
  const fontSize = Math.max(12, Math.round(18 * s))

  codeLines.forEach((tokens, lineIdx) => {
    const y = codeTop + lineIdx * lineH
    if (y > height - 44 * s) return

    ctx.font = `400 ${Math.round(fontSize * 0.85)}px ${MONO_FONT_STACK}`
    ctx.fillStyle = "#475569"
    ctx.textAlign = "right"
    ctx.fillText(String(lineIdx + 1), codeX - 16 * s, y)

    ctx.font = `500 ${fontSize}px ${MONO_FONT_STACK}`
    ctx.textAlign = "left"
    let cursorX = codeX
    for (const [segment, color] of tokens) {
      ctx.fillStyle = color
      ctx.fillText(segment, cursorX, y)
      cursorX += ctx.measureText(segment).width
    }
  })

  // Bottom status bar
  const barH = Math.max(26, Math.round(34 * s))
  ctx.fillStyle = "#1e293b"
  ctx.fillRect(0, height - barH, width, barH)
  ctx.font = `600 ${Math.round(12 * s)}px ${MONO_FONT_STACK}`
  ctx.fillStyle = "#38bdf8"
  ctx.textAlign = "left"
  ctx.fillText("main*  ✓ 0 errors  ·  Canvas 2D Local Engine  ·  UTF-8", 18 * s, height - barH / 2)

  ctx.restore()
}
