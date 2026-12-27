import {
  clampChroma,
  converter,
  formatHex,
  modeHsl,
  modeHwb,
  modeLab,
  modeLch,
  modeLrgb,
  modeOklab,
  modeOklch,
  modeP3,
  modeRgb,
  modeXyz50,
  modeXyz65,
  parse,
  useMode as registerMode,
  type Color,
  type Oklab,
  type Oklch,
} from "culori/fn"

// Tree-shakeable color space registration (zero new npm dependencies).
registerMode(modeRgb)
registerMode(modeLrgb)
registerMode(modeHsl)
registerMode(modeHwb)
registerMode(modeLab)
registerMode(modeLch)
registerMode(modeOklab)
registerMode(modeOklch)
registerMode(modeP3)
registerMode(modeXyz65)
registerMode(modeXyz50)

const toRgb = converter("rgb")
const toOklch = converter("oklch")
const toOklab = converter("oklab")

// ---------------------------------------------------------------------------
// Shared validation, clamping, deterministic PRNG, & serialization helpers
// ---------------------------------------------------------------------------

const MAX_COLOR_INPUT_LENGTH = 200
const MIN_SEED = 0
const MAX_SEED = 2_147_483_647

export function clampNumber(value: number, min: number, max: number, fallback = min): number {
  if (!Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, value))
}

export function clampInt(value: number, min: number, max: number, fallback = min): number {
  const rounded = Math.round(clampNumber(value, min, max, fallback))
  return Object.is(rounded, -0) ? 0 : rounded
}

export function roundTo(value: number, decimals = 2): number {
  if (!Number.isFinite(value)) return 0
  const factor = 10 ** decimals
  const rounded = Math.round(value * factor) / factor
  return Object.is(rounded, -0) ? 0 : rounded
}

export interface Rgb255 {
  r: number
  g: number
  b: number
}

/**
 * Parse a HEX (3/4/6/8 digits, with or without `#`) or any CSS Color 4 string
 * into a normalized lowercase `#rrggbb` string (gamut-mapped cleanly to sRGB).
 */
export function tryNormalizeHexColor(input: string): string | null {
  if (typeof input !== "string") return null
  const trimmed = input.trim()
  if (!trimmed || trimmed.length > MAX_COLOR_INPUT_LENGTH) return null

  const candidate = /^(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(trimmed)
    ? `#${trimmed}`
    : trimmed

  const parsed: Color | undefined = parse(candidate)
  if (!parsed) return null

  const rawRgb = toRgb(parsed)
  if (!rawRgb || !Number.isFinite(rawRgb.r) || !Number.isFinite(rawRgb.g) || !Number.isFinite(rawRgb.b)) {
    return null
  }

  const inSrgb =
    rawRgb.r >= 0 && rawRgb.r <= 1 && rawRgb.g >= 0 && rawRgb.g <= 1 && rawRgb.b >= 0 && rawRgb.b <= 1
  const mapped = inSrgb ? rawRgb : toRgb(clampChroma(parsed, "oklch", "rgb") ?? parsed)
  if (!mapped) return null

  const hex = formatHex({
    mode: "rgb",
    r: clampNumber(mapped.r, 0, 1, 0),
    g: clampNumber(mapped.g, 0, 1, 0),
    b: clampNumber(mapped.b, 0, 1, 0),
  })
  return hex ? hex.toLowerCase() : null
}

export function normalizeHexColor(input: string, fallback = "#0f172a"): string {
  return tryNormalizeHexColor(input) ?? fallback
}

export function hexToRgb255(hex: string, fallback = "#0f172a"): Rgb255 {
  const safe = normalizeHexColor(hex, fallback)
  const r = Number.parseInt(safe.slice(1, 3), 16)
  const g = Number.parseInt(safe.slice(3, 5), 16)
  const b = Number.parseInt(safe.slice(5, 7), 16)
  return { r, g, b }
}

export function formatRgba(hex: string, alpha: number, fallback = "#0f172a"): string {
  const { r, g, b } = hexToRgb255(hex, fallback)
  const a = roundTo(clampNumber(alpha, 0, 1, 1), 3)
  return `rgba(${r}, ${g}, ${b}, ${a})`
}

export function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

/**
 * Sanitize an SVG `id` prefix so filter/gradient IDs are always valid XML NCName
 * tokens and isolated across multiple SVG instances on the page.
 */
export function sanitizeSvgIdPrefix(prefix: string | undefined, fallback = "cvg"): string {
  const cleaned = (prefix ?? "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
  if (!cleaned) return fallback
  return /^[a-zA-Z]/.test(cleaned) ? cleaned : `${fallback}-${cleaned}`
}

/**
 * Encode an SVG document into a compact, CSS-safe `data:image/svg+xml,...` URI.
 */
export function encodeSvgToDataUri(svg: string): string {
  const compact = svg
    .trim()
    .replace(/\r?\n\s*/g, " ")
    .replace(/>\s+</g, "><")
    .replace(/\s{2,}/g, " ")

  const encoded = compact
    .replace(/%/g, "%25")
    .replace(/#/g, "%23")
    .replace(/\{/g, "%7B")
    .replace(/\}/g, "%7D")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E")
    .replace(/"/g, "'")
    .replace(/\s+/g, "%20")

  return `data:image/svg+xml,${encoded}`
}

/**
 * Convert a CSS value for Tailwind arbitrary value brackets `[...]`:
 * escapes literal underscores, collapses whitespace to `_`, and removes newlines.
 */
export function toTailwindArbitraryValue(cssValue: string): string {
  return cssValue
    .trim()
    .replace(/\r?\n+/g, " ")
    .replace(/\s*,\s*/g, ",")
    .replace(/\s+/g, " ")
    .replace(/_/g, "\\_")
    .replace(/ /g, "_")
}

export function getUtf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength
}

export function formatByteSize(bytes: number): string {
  const safe = Math.max(0, Number.isFinite(bytes) ? bytes : 0)
  if (safe < 1024) return `${safe} B`
  return `${(safe / 1024).toFixed(2)} KB`
}

/**
 * Normalize seed to a bounded non-negative 32-bit integer (no Math.random).
 */
export function normalizeSeed(seed: number | string): number {
  if (typeof seed === "number") {
    if (!Number.isFinite(seed)) return 42
    return clampInt(Math.abs(Math.trunc(seed)), MIN_SEED, MAX_SEED, 42)
  }
  const trimmed = seed.trim()
  if (/^\d+$/.test(trimmed)) {
    return clampInt(Number.parseInt(trimmed, 10), MIN_SEED, MAX_SEED, 42)
  }
  // Deterministic FNV-1a hash for arbitrary string seeds.
  let hash = 2_166_136_261
  for (let i = 0; i < trimmed.length; i++) {
    hash ^= trimmed.charCodeAt(i)
    hash = Math.imul(hash, 16_777_619)
  }
  return (hash >>> 0) % MAX_SEED
}

/**
 * Deterministic Mulberry32 PRNG returning values in [0, 1).
 */
export function mulberry32(seed: number): () => number {
  let state = normalizeSeed(seed) >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

/**
 * Advance a seed deterministically without calling Math.random().
 */
export function nextDeterministicSeed(currentSeed: number): number {
  const next = (Math.imul(normalizeSeed(currentSeed) + 1, 1_103_515_245) + 12_345) >>> 0
  return (next % (MAX_SEED - 1)) + 1
}

// ---------------------------------------------------------------------------
// Cubic-Bezier easing evaluator
// ---------------------------------------------------------------------------

export type CubicBezierTuple = readonly [number, number, number, number]

export type EasingCurveId =
  | "linear"
  | "easeIn"
  | "easeOut"
  | "easeInOut"
  | "exponential"
  | "smoothStep"

export const EASING_CURVES: Record<EasingCurveId, CubicBezierTuple> = {
  linear: [0, 0, 1, 1],
  easeIn: [0.42, 0, 1, 1],
  easeOut: [0, 0, 0.58, 1],
  easeInOut: [0.42, 0, 0.58, 1],
  exponential: [0.7, 0, 0.84, 0],
  smoothStep: [0.25, 0.1, 0.25, 1],
}

export const EASING_CURVE_IDS: readonly EasingCurveId[] = [
  "exponential",
  "easeIn",
  "smoothStep",
  "easeOut",
  "easeInOut",
  "linear",
]

function sampleBezierAxis(u: number, p1: number, p2: number): number {
  const inv = 1 - u
  return 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u
}

function sampleBezierDerivative(u: number, p1: number, p2: number): number {
  const inv = 1 - u
  return 3 * inv * inv * p1 + 6 * inv * u * (p2 - p1) + 3 * u * u * (1 - p2)
}

/**
 * Evaluate cubic-bezier(x1, y1, x2, y2) at progress `t` in [0, 1].
 */
export function evaluateCubicBezier(t: number, curve: CubicBezierTuple): number {
  const clampedT = clampNumber(t, 0, 1, 0)
  if (clampedT <= 0) return 0
  if (clampedT >= 1) return 1

  const x1 = clampNumber(curve[0], 0, 1, 0)
  const y1 = clampNumber(curve[1], -1, 2, 0)
  const x2 = clampNumber(curve[2], 0, 1, 1)
  const y2 = clampNumber(curve[3], -1, 2, 1)

  if (x1 === y1 && x2 === y2) return clampedT

  let u = clampedT
  for (let i = 0; i < 6; i++) {
    const xErr = sampleBezierAxis(u, x1, x2) - clampedT
    if (Math.abs(xErr) < 1e-6) break
    const dx = sampleBezierDerivative(u, x1, x2)
    if (Math.abs(dx) < 1e-6) break
    u = clampNumber(u - xErr / dx, 0, 1, u)
  }

  // Bisection safeguard if Newton overshot.
  if (Math.abs(sampleBezierAxis(u, x1, x2) - clampedT) > 1e-4) {
    let lo = 0
    let hi = 1
    u = clampedT
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2
      const xMid = sampleBezierAxis(mid, x1, x2)
      if (xMid < clampedT) lo = mid
      else hi = mid
      u = mid
    }
  }

  return clampNumber(sampleBezierAxis(u, y1, y2), 0, 1, clampedT)
}

// ---------------------------------------------------------------------------
// Mode 1: Smooth Layered Shadow Generator
// ---------------------------------------------------------------------------

export interface ShadowConfig {
  layers: number // 2..10
  offsetX: number // -120..120 px
  offsetY: number // -120..120 px
  maxBlur: number // 0..240 px
  maxSpread: number // -40..40 px
  finalOpacity: number // 0.01..1
  color: string // #rrggbb
  inset: boolean
  offsetCurve: EasingCurveId
  blurCurve: EasingCurveId
  spreadCurve: EasingCurveId
  opacityCurve: EasingCurveId
  previewTheme: "light" | "dark"
}

export interface ShadowLayerDetail {
  index: number
  progress: number
  offsetX: number
  offsetY: number
  blur: number
  spread: number
  alpha: number
  rgba: string
  cssLayer: string
}

export interface ShadowResult {
  config: ShadowConfig
  lightAngle: number
  lightDistance: number
  layers: ShadowLayerDetail[]
  boxShadowValue: string
  cssCode: string
  tailwindClass: string
}

export interface ShadowPreset {
  id: "softFloat" | "cardElevation" | "deepHover" | "neonGlow"
  config: ShadowConfig
}

export const SHADOW_LIMITS = {
  minLayers: 2,
  maxLayers: 10,
  minOffset: -120,
  maxOffset: 120,
  minBlur: 0,
  maxBlur: 240,
  minSpread: -40,
  maxSpread: 40,
  minOpacity: 0.01,
  maxOpacity: 1,
  maxDistance: 120,
} as const

export const DEFAULT_SHADOW_CONFIG: ShadowConfig = {
  layers: 6,
  offsetX: 0,
  offsetY: 32,
  maxBlur: 64,
  maxSpread: -8,
  finalOpacity: 0.16,
  color: "#0f172a",
  inset: false,
  offsetCurve: "exponential",
  blurCurve: "exponential",
  spreadCurve: "easeIn",
  opacityCurve: "easeOut",
  previewTheme: "light",
}

export const SHADOW_PRESETS: readonly ShadowPreset[] = [
  {
    id: "softFloat",
    config: {
      layers: 6,
      offsetX: 0,
      offsetY: 28,
      maxBlur: 64,
      maxSpread: -6,
      finalOpacity: 0.14,
      color: "#0f172a",
      inset: false,
      offsetCurve: "exponential",
      blurCurve: "exponential",
      spreadCurve: "easeIn",
      opacityCurve: "easeOut",
      previewTheme: "light",
    },
  },
  {
    id: "cardElevation",
    config: {
      layers: 5,
      offsetX: 6,
      offsetY: 16,
      maxBlur: 32,
      maxSpread: -4,
      finalOpacity: 0.18,
      color: "#1e293b",
      inset: false,
      offsetCurve: "easeIn",
      blurCurve: "easeIn",
      spreadCurve: "linear",
      opacityCurve: "smoothStep",
      previewTheme: "light",
    },
  },
  {
    id: "deepHover",
    config: {
      layers: 8,
      offsetX: 12,
      offsetY: 56,
      maxBlur: 112,
      maxSpread: -14,
      finalOpacity: 0.28,
      color: "#020617",
      inset: false,
      offsetCurve: "exponential",
      blurCurve: "exponential",
      spreadCurve: "easeIn",
      opacityCurve: "easeInOut",
      previewTheme: "light",
    },
  },
  {
    id: "neonGlow",
    config: {
      layers: 6,
      offsetX: 0,
      offsetY: 12,
      maxBlur: 96,
      maxSpread: 4,
      finalOpacity: 0.55,
      color: "#38bdf8",
      inset: false,
      offsetCurve: "smoothStep",
      blurCurve: "exponential",
      spreadCurve: "easeOut",
      opacityCurve: "easeOut",
      previewTheme: "dark",
    },
  },
]

export function lightAngleAndDistanceFromOffset(
  offsetX: number,
  offsetY: number,
): { angle: number; distance: number } {
  const x = clampNumber(offsetX, SHADOW_LIMITS.minOffset, SHADOW_LIMITS.maxOffset, 0)
  const y = clampNumber(offsetY, SHADOW_LIMITS.minOffset, SHADOW_LIMITS.maxOffset, 0)
  const distance = roundTo(Math.min(SHADOW_LIMITS.maxDistance, Math.hypot(x, y)), 1)
  if (distance < 0.05) {
    return { angle: 180, distance: 0 }
  }
  // 0 deg = light from bottom pushing shadow up (-Y); 180 deg = light from top pushing shadow down (+Y)
  // Using CSS-friendly bearing where 0deg = up, 90deg = right, 180deg = down, 270deg = left.
  const rad = Math.atan2(x, -y)
  const angle = Math.round(((rad * 180) / Math.PI + 360) % 360)
  return { angle, distance }
}

export function offsetFromLightAngleAndDistance(
  angleDeg: number,
  distance: number,
): { offsetX: number; offsetY: number } {
  const safeDist = clampNumber(distance, 0, SHADOW_LIMITS.maxDistance, 0)
  const rad = (((Number.isFinite(angleDeg) ? angleDeg : 180) % 360) * Math.PI) / 180
  const offsetX = clampInt(Math.round(Math.sin(rad) * safeDist), SHADOW_LIMITS.minOffset, SHADOW_LIMITS.maxOffset, 0)
  const offsetY = clampInt(Math.round(-Math.cos(rad) * safeDist), SHADOW_LIMITS.minOffset, SHADOW_LIMITS.maxOffset, 0)
  return { offsetX, offsetY }
}

function resolveEasingCurve(id: EasingCurveId): CubicBezierTuple {
  return EASING_CURVES[id] ?? EASING_CURVES.exponential
}

export function sanitizeShadowConfig(input: Partial<ShadowConfig>): ShadowConfig {
  const layers = clampInt(input.layers ?? DEFAULT_SHADOW_CONFIG.layers, SHADOW_LIMITS.minLayers, SHADOW_LIMITS.maxLayers, DEFAULT_SHADOW_CONFIG.layers)
  const offsetX = clampInt(input.offsetX ?? DEFAULT_SHADOW_CONFIG.offsetX, SHADOW_LIMITS.minOffset, SHADOW_LIMITS.maxOffset, DEFAULT_SHADOW_CONFIG.offsetX)
  const offsetY = clampInt(input.offsetY ?? DEFAULT_SHADOW_CONFIG.offsetY, SHADOW_LIMITS.minOffset, SHADOW_LIMITS.maxOffset, DEFAULT_SHADOW_CONFIG.offsetY)
  const maxBlur = clampInt(input.maxBlur ?? DEFAULT_SHADOW_CONFIG.maxBlur, SHADOW_LIMITS.minBlur, SHADOW_LIMITS.maxBlur, DEFAULT_SHADOW_CONFIG.maxBlur)
  const maxSpread = clampInt(input.maxSpread ?? DEFAULT_SHADOW_CONFIG.maxSpread, SHADOW_LIMITS.minSpread, SHADOW_LIMITS.maxSpread, DEFAULT_SHADOW_CONFIG.maxSpread)
  const finalOpacity = roundTo(
    clampNumber(input.finalOpacity ?? DEFAULT_SHADOW_CONFIG.finalOpacity, SHADOW_LIMITS.minOpacity, SHADOW_LIMITS.maxOpacity, DEFAULT_SHADOW_CONFIG.finalOpacity),
    3,
  )
  const color = normalizeHexColor(input.color ?? DEFAULT_SHADOW_CONFIG.color, DEFAULT_SHADOW_CONFIG.color)
  const validCurve = (c: EasingCurveId | undefined, fallback: EasingCurveId): EasingCurveId =>
    c && c in EASING_CURVES ? c : fallback

  return {
    layers,
    offsetX,
    offsetY,
    maxBlur,
    maxSpread,
    finalOpacity,
    color,
    inset: Boolean(input.inset),
    offsetCurve: validCurve(input.offsetCurve, DEFAULT_SHADOW_CONFIG.offsetCurve),
    blurCurve: validCurve(input.blurCurve, DEFAULT_SHADOW_CONFIG.blurCurve),
    spreadCurve: validCurve(input.spreadCurve, DEFAULT_SHADOW_CONFIG.spreadCurve),
    opacityCurve: validCurve(input.opacityCurve, DEFAULT_SHADOW_CONFIG.opacityCurve),
    previewTheme: input.previewTheme === "dark" ? "dark" : "light",
  }
}

export function generateLayeredShadow(input: Partial<ShadowConfig>): ShadowResult {
  const config = sanitizeShadowConfig(input)
  const offsetBezier = resolveEasingCurve(config.offsetCurve)
  const blurBezier = resolveEasingCurve(config.blurCurve)
  const spreadBezier = resolveEasingCurve(config.spreadCurve)
  const opacityBezier = resolveEasingCurve(config.opacityCurve)

  const { angle: lightAngle, distance: lightDistance } = lightAngleAndDistanceFromOffset(
    config.offsetX,
    config.offsetY,
  )

  // Compute raw opacity weights using the opacity easing curve and normalize so the
  // cumulative visual density stays faithful to `finalOpacity` without muddying out.
  const rawWeights: number[] = []
  for (let i = 1; i <= config.layers; i++) {
    const t = i / config.layers
    const curved = evaluateCubicBezier(t, opacityBezier)
    // Keep every layer visibly non-zero (at least 18% of peak weight) so inner crisp layers remain crisp.
    rawWeights.push(0.18 + 0.82 * curved)
  }
  const weightSum = rawWeights.reduce((acc, w) => acc + w, 0) || 1
  // Layer alpha budget: multi-layer shadows stack additively, so distribute roughly 1.35x finalOpacity across layers.
  const alphaBudget = Math.min(config.layers * 0.85, config.finalOpacity * 1.45)

  const layers: ShadowLayerDetail[] = []
  for (let i = 1; i <= config.layers; i++) {
    const t = i / config.layers
    const offsetFactor = evaluateCubicBezier(t, offsetBezier)
    const blurFactor = evaluateCubicBezier(t, blurBezier)
    const spreadFactor = evaluateCubicBezier(t, spreadBezier)

    const ox = roundTo(config.offsetX * offsetFactor, 1)
    const oy = roundTo(config.offsetY * offsetFactor, 1)
    const blur = roundTo(Math.max(0, config.maxBlur * blurFactor), 1)
    const spread = roundTo(config.maxSpread * spreadFactor, 1)
    const alpha = roundTo(
      clampNumber((alphaBudget * rawWeights[i - 1]) / weightSum, 0.005, 0.95, 0.05),
      3,
    )
    const rgba = formatRgba(config.color, alpha)
    const prefix = config.inset ? "inset " : ""
    const spreadPart = spread !== 0 ? ` ${spread}px` : ""
    const cssLayer = `${prefix}${ox}px ${oy}px ${blur}px${spreadPart} ${rgba}`

    layers.push({
      index: i,
      progress: roundTo(t, 3),
      offsetX: ox,
      offsetY: oy,
      blur,
      spread,
      alpha,
      rgba,
      cssLayer,
    })
  }

  const boxShadowValue = layers.map((l) => l.cssLayer).join(", ")
  const cssCode = [
    ".layered-shadow {",
    "  box-shadow:",
    ...layers.map((l, idx) => `    ${l.cssLayer}${idx === layers.length - 1 ? ";" : ","}`),
    "}",
  ].join("\n")

  const tailwindClass = `shadow-[${toTailwindArbitraryValue(boxShadowValue)}]`

  return {
    config,
    lightAngle,
    lightDistance,
    layers,
    boxShadowValue,
    cssCode,
    tailwindClass,
  }
}

// ---------------------------------------------------------------------------
// Mode 2: Glassmorphism Generator
// ---------------------------------------------------------------------------

export type GlassBackdropPattern = "aurora" | "mesh-grid" | "polka-dots"

export interface GlassConfig {
  blur: number // 0..64 px
  saturate: number // 50..300 %
  tintColor: string // #rrggbb
  tintOpacity: number // 0..0.9
  borderOpacity: number // 0..0.9
  borderWidth: number // 0..4 px
  borderRadius: number // 0..48 px
  innerHighlight: number // 0..0.8
  noiseOverlay: boolean
  noiseOpacity: number // 0.02..0.25
  backdropPattern: GlassBackdropPattern
  previewTheme: "light" | "dark"
}

export interface GlassResult {
  config: GlassConfig
  backdropFilterValue: string
  backgroundColor: string
  borderValue: string
  boxShadowValue: string
  noiseDataUri: string | null
  cssCode: string
  tailwindClasses: string
}

export interface GlassPreset {
  id: "frostedCrystal" | "obsidianGlass" | "appleVision" | "pastelMist"
  config: GlassConfig
}

export const GLASS_LIMITS = {
  minBlur: 0,
  maxBlur: 64,
  minSaturate: 50,
  maxSaturate: 300,
  minTintOpacity: 0,
  maxTintOpacity: 0.9,
  minBorderOpacity: 0,
  maxBorderOpacity: 0.9,
  minBorderWidth: 0,
  maxBorderWidth: 4,
  minRadius: 0,
  maxRadius: 48,
  minInnerHighlight: 0,
  maxInnerHighlight: 0.8,
  minNoiseOpacity: 0.02,
  maxNoiseOpacity: 0.25,
} as const

export const DEFAULT_GLASS_CONFIG: GlassConfig = {
  blur: 18,
  saturate: 165,
  tintColor: "#ffffff",
  tintOpacity: 0.22,
  borderOpacity: 0.4,
  borderWidth: 1,
  borderRadius: 24,
  innerHighlight: 0.35,
  noiseOverlay: true,
  noiseOpacity: 0.06,
  backdropPattern: "aurora",
  previewTheme: "light",
}

export const GLASS_PRESETS: readonly GlassPreset[] = [
  {
    id: "frostedCrystal",
    config: { ...DEFAULT_GLASS_CONFIG },
  },
  {
    id: "obsidianGlass",
    config: {
      blur: 24,
      saturate: 180,
      tintColor: "#0f172a",
      tintOpacity: 0.45,
      borderOpacity: 0.22,
      borderWidth: 1,
      borderRadius: 24,
      innerHighlight: 0.22,
      noiseOverlay: true,
      noiseOpacity: 0.08,
      backdropPattern: "aurora",
      previewTheme: "dark",
    },
  },
  {
    id: "appleVision",
    config: {
      blur: 32,
      saturate: 200,
      tintColor: "#f8fafc",
      tintOpacity: 0.18,
      borderOpacity: 0.5,
      borderWidth: 1.5,
      borderRadius: 32,
      innerHighlight: 0.55,
      noiseOverlay: false,
      noiseOpacity: 0.04,
      backdropPattern: "mesh-grid",
      previewTheme: "dark",
    },
  },
  {
    id: "pastelMist",
    config: {
      blur: 14,
      saturate: 140,
      tintColor: "#ecfdf5",
      tintOpacity: 0.34,
      borderOpacity: 0.55,
      borderWidth: 1,
      borderRadius: 20,
      innerHighlight: 0.4,
      noiseOverlay: true,
      noiseOpacity: 0.05,
      backdropPattern: "polka-dots",
      previewTheme: "light",
    },
  },
]

export function sanitizeGlassConfig(input: Partial<GlassConfig>): GlassConfig {
  const backdropPattern: GlassBackdropPattern =
    input.backdropPattern === "mesh-grid" || input.backdropPattern === "polka-dots"
      ? input.backdropPattern
      : "aurora"

  return {
    blur: clampInt(input.blur ?? DEFAULT_GLASS_CONFIG.blur, GLASS_LIMITS.minBlur, GLASS_LIMITS.maxBlur, DEFAULT_GLASS_CONFIG.blur),
    saturate: clampInt(input.saturate ?? DEFAULT_GLASS_CONFIG.saturate, GLASS_LIMITS.minSaturate, GLASS_LIMITS.maxSaturate, DEFAULT_GLASS_CONFIG.saturate),
    tintColor: normalizeHexColor(input.tintColor ?? DEFAULT_GLASS_CONFIG.tintColor, DEFAULT_GLASS_CONFIG.tintColor),
    tintOpacity: roundTo(
      clampNumber(input.tintOpacity ?? DEFAULT_GLASS_CONFIG.tintOpacity, GLASS_LIMITS.minTintOpacity, GLASS_LIMITS.maxTintOpacity, DEFAULT_GLASS_CONFIG.tintOpacity),
      2,
    ),
    borderOpacity: roundTo(
      clampNumber(input.borderOpacity ?? DEFAULT_GLASS_CONFIG.borderOpacity, GLASS_LIMITS.minBorderOpacity, GLASS_LIMITS.maxBorderOpacity, DEFAULT_GLASS_CONFIG.borderOpacity),
      2,
    ),
    borderWidth: roundTo(
      clampNumber(input.borderWidth ?? DEFAULT_GLASS_CONFIG.borderWidth, GLASS_LIMITS.minBorderWidth, GLASS_LIMITS.maxBorderWidth, DEFAULT_GLASS_CONFIG.borderWidth),
      1,
    ),
    borderRadius: clampInt(input.borderRadius ?? DEFAULT_GLASS_CONFIG.borderRadius, GLASS_LIMITS.minRadius, GLASS_LIMITS.maxRadius, DEFAULT_GLASS_CONFIG.borderRadius),
    innerHighlight: roundTo(
      clampNumber(input.innerHighlight ?? DEFAULT_GLASS_CONFIG.innerHighlight, GLASS_LIMITS.minInnerHighlight, GLASS_LIMITS.maxInnerHighlight, DEFAULT_GLASS_CONFIG.innerHighlight),
      2,
    ),
    noiseOverlay: input.noiseOverlay ?? DEFAULT_GLASS_CONFIG.noiseOverlay,
    noiseOpacity: roundTo(
      clampNumber(input.noiseOpacity ?? DEFAULT_GLASS_CONFIG.noiseOpacity, GLASS_LIMITS.minNoiseOpacity, GLASS_LIMITS.maxNoiseOpacity, DEFAULT_GLASS_CONFIG.noiseOpacity),
      2,
    ),
    backdropPattern,
    previewTheme: input.previewTheme === "dark" ? "dark" : "light",
  }
}

/**
 * Generate a compact deterministic SVG fractal-noise tile for optional glass grain overlay.
 */
export function buildGlassNoiseDataUri(noiseOpacity: number, idPrefix = "cvg-glass-noise"): string {
  const safePrefix = sanitizeSvgIdPrefix(idPrefix, "cvg-glass-noise")
  const alpha = roundTo(clampNumber(noiseOpacity, GLASS_LIMITS.minNoiseOpacity, GLASS_LIMITS.maxNoiseOpacity, 0.06), 3)
  const filterId = `${safePrefix}-f`
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">` +
    `<defs><filter id="${escapeXmlAttr(filterId)}">` +
    `<feTurbulence type="fractalNoise" baseFrequency="0.82" numOctaves="3" seed="17" stitchTiles="stitch"/>` +
    `<feColorMatrix type="saturate" values="0"/>` +
    `</filter></defs>` +
    `<rect width="100%" height="100%" filter="url(#${escapeXmlAttr(filterId)})" opacity="${alpha}"/>` +
    `</svg>`
  return encodeSvgToDataUri(svg)
}

export function generateGlassmorphism(input: Partial<GlassConfig>, idPrefix = "cvg-glass"): GlassResult {
  const config = sanitizeGlassConfig(input)
  const backdropFilterValue = `blur(${config.blur}px) saturate(${config.saturate}%)`
  const backgroundColor = formatRgba(config.tintColor, config.tintOpacity)
  const borderColor = formatRgba("#ffffff", config.borderOpacity)
  const borderValue = config.borderWidth > 0 ? `${config.borderWidth}px solid ${borderColor}` : "none"

  const shadowParts: string[] = []
  if (config.innerHighlight > 0) {
    shadowParts.push(`inset 0 1px 1px rgba(255, 255, 255, ${config.innerHighlight})`)
    shadowParts.push(`inset 0 -1px 1px rgba(255, 255, 255, ${roundTo(config.innerHighlight * 0.25, 3)})`)
  }
  const ambientAlpha = config.previewTheme === "dark" ? 0.36 : 0.14
  shadowParts.push(`0 12px 32px rgba(15, 23, 42, ${ambientAlpha})`)
  const boxShadowValue = shadowParts.join(", ")

  const noiseDataUri = config.noiseOverlay
    ? buildGlassNoiseDataUri(config.noiseOpacity, idPrefix)
    : null

  const cssLines = [
    ".glass-surface {",
    `  background-color: ${backgroundColor};`,
    `  -webkit-backdrop-filter: ${backdropFilterValue};`,
    `  backdrop-filter: ${backdropFilterValue};`,
    `  border: ${borderValue};`,
    `  border-radius: ${config.borderRadius}px;`,
    `  box-shadow: ${boxShadowValue};`,
  ]
  if (noiseDataUri) {
    cssLines.push(`  background-image: url("${noiseDataUri}");`)
    cssLines.push("  background-repeat: repeat;")
  }
  cssLines.push("}")
  const cssCode = cssLines.join("\n")

  const twParts = [
    `backdrop-blur-[${config.blur}px]`,
    `backdrop-saturate-[${config.saturate}%]`,
    `bg-[${toTailwindArbitraryValue(backgroundColor)}]`,
    config.borderWidth > 0
      ? `border-[${config.borderWidth}px] border-[${toTailwindArbitraryValue(borderColor)}]`
      : "border-0",
    `rounded-[${config.borderRadius}px]`,
    `shadow-[${toTailwindArbitraryValue(boxShadowValue)}]`,
  ]
  if (noiseDataUri) {
    twParts.push(`bg-[url("${noiseDataUri}")]`)
  }

  return {
    config,
    backdropFilterValue,
    backgroundColor,
    borderValue,
    boxShadowValue,
    noiseDataUri,
    cssCode,
    tailwindClasses: twParts.join(" "),
  }
}

// ---------------------------------------------------------------------------
// Mode 3: Modern `in oklch` Multi-Stop Gradient Generator
// ---------------------------------------------------------------------------

export type GradientType = "linear" | "radial" | "conic"
export type GradientColorSpace = "oklch" | "oklab" | "srgb"
export type OklchHueMethod = "shorter" | "longer" | "increasing" | "decreasing"

export interface GradientStop {
  id: string
  color: string // #rrggbb
  position: number // 0..100
}

export interface GradientConfig {
  type: GradientType
  angle: number // 0..360 deg
  radialShape: "circle" | "ellipse"
  centerX: number // 0..100 %
  centerY: number // 0..100 %
  colorSpace: GradientColorSpace
  hueMethod: OklchHueMethod
  fallbackSubdivisions: number // 2..8 per segment
  stops: GradientStop[] // 2..6
}

export interface GradientComparisonItem {
  space: GradientColorSpace
  modernCssValue: string
  previewCssValue: string
  midpointHex: string
  midpointChroma: number
}

export interface GradientResult {
  config: GradientConfig
  sortedStops: GradientStop[]
  modernCssValue: string
  fallbackCssValue: string
  cssCode: string
  tailwindModernClass: string
  tailwindFallbackClass: string
  comparisons: Record<GradientColorSpace, GradientComparisonItem>
}

export interface GradientPreset {
  id: "cobaltToAmber" | "cyanToRose" | "matchaAurora" | "sunsetConic"
  config: GradientConfig
}

export const GRADIENT_LIMITS = {
  minStops: 2,
  maxStops: 6,
  minSubdivisions: 2,
  maxSubdivisions: 8,
} as const

export const DEFAULT_GRADIENT_CONFIG: GradientConfig = {
  type: "linear",
  angle: 115,
  radialShape: "ellipse",
  centerX: 50,
  centerY: 50,
  colorSpace: "oklch",
  hueMethod: "shorter",
  fallbackSubdivisions: 4,
  stops: [
    { id: "stop-1", color: "#2563eb", position: 0 },
    { id: "stop-2", color: "#facc15", position: 100 },
  ],
}

export const GRADIENT_PRESETS: readonly GradientPreset[] = [
  {
    id: "cobaltToAmber",
    config: { ...DEFAULT_GRADIENT_CONFIG },
  },
  {
    id: "cyanToRose",
    config: {
      type: "linear",
      angle: 135,
      radialShape: "ellipse",
      centerX: 50,
      centerY: 50,
      colorSpace: "oklch",
      hueMethod: "shorter",
      fallbackSubdivisions: 4,
      stops: [
        { id: "stop-1", color: "#06b6d4", position: 0 },
        { id: "stop-2", color: "#f43f5e", position: 100 },
      ],
    },
  },
  {
    id: "matchaAurora",
    config: {
      type: "radial",
      angle: 120,
      radialShape: "circle",
      centerX: 30,
      centerY: 30,
      colorSpace: "oklch",
      hueMethod: "shorter",
      fallbackSubdivisions: 4,
      stops: [
        { id: "stop-1", color: "#10b981", position: 0 },
        { id: "stop-2", color: "#3b82f6", position: 52 },
        { id: "stop-3", color: "#7c3aed", position: 100 },
      ],
    },
  },
  {
    id: "sunsetConic",
    config: {
      type: "conic",
      angle: 45,
      radialShape: "circle",
      centerX: 50,
      centerY: 50,
      colorSpace: "oklch",
      hueMethod: "longer",
      fallbackSubdivisions: 5,
      stops: [
        { id: "stop-1", color: "#ec4899", position: 0 },
        { id: "stop-2", color: "#f97316", position: 35 },
        { id: "stop-3", color: "#06b6d4", position: 70 },
        { id: "stop-4", color: "#ec4899", position: 100 },
      ],
    },
  },
]

function normalizeHueDeg(h: number): number {
  if (!Number.isFinite(h)) return 0
  return ((h % 360) + 360) % 360
}

function interpolateHue(h1: number, h2: number, t: number, method: OklchHueMethod): number {
  let a = normalizeHueDeg(h1)
  let b = normalizeHueDeg(h2)
  const diff = b - a

  if (method === "shorter") {
    if (diff > 180) a += 360
    else if (diff < -180) b += 360
  } else if (method === "longer") {
    if (diff > 0 && diff < 180) a += 360
    else if (diff > -180 && diff <= 0) b += 360
  } else if (method === "increasing") {
    if (b < a) b += 360
  } else if (method === "decreasing") {
    if (a < b) a += 360
  }

  return normalizeHueDeg(a + (b - a) * t)
}

/**
 * Perceptually accurate interpolation between two sRGB hex colors in `oklch`, `oklab`, or `srgb`.
 * Out-of-gamut OKLCH/OKLab intermediates are chroma-clamped cleanly back into sRGB.
 */
export function interpolateColorsInSpace(
  hexA: string,
  hexB: string,
  t: number,
  space: GradientColorSpace,
  hueMethod: OklchHueMethod = "shorter",
): string {
  const safeT = clampNumber(t, 0, 1, 0)
  const colorA = normalizeHexColor(hexA, "#2563eb")
  const colorB = normalizeHexColor(hexB, "#facc15")
  if (safeT <= 0) return colorA
  if (safeT >= 1) return colorB

  if (space === "srgb") {
    const a = hexToRgb255(colorA)
    const b = hexToRgb255(colorB)
    const r = Math.round(a.r + (b.r - a.r) * safeT)
    const g = Math.round(a.g + (b.g - a.g) * safeT)
    const bl = Math.round(a.b + (b.b - a.b) * safeT)
    return `#${[r, g, bl].map((c) => clampInt(c, 0, 255, 0).toString(16).padStart(2, "0")).join("")}`
  }

  if (space === "oklab") {
    const labA = toOklab(colorA)
    const labB = toOklab(colorB)
    if (!labA || !labB) return colorA
    const mixed: Oklab = {
      mode: "oklab",
      l: labA.l + (labB.l - labA.l) * safeT,
      a: labA.a + (labB.a - labA.a) * safeT,
      b: labA.b + (labB.b - labA.b) * safeT,
    }
    const mapped = toRgb(clampChroma(mixed, "oklch", "rgb") ?? mixed)
    if (!mapped) return colorA
    return (
      formatHex({
        mode: "rgb",
        r: clampNumber(mapped.r, 0, 1, 0),
        g: clampNumber(mapped.g, 0, 1, 0),
        b: clampNumber(mapped.b, 0, 1, 0),
      }) ?? colorA
    ).toLowerCase()
  }

  // OKLCH cylindrical interpolation with CSS Color 4 powerless-hue carry-forward.
  const lchA = toOklch(colorA)
  const lchB = toOklch(colorB)
  if (!lchA || !lchB) return colorA

  const aChromatic = (lchA.c ?? 0) >= 1e-4 && lchA.h !== undefined
  const bChromatic = (lchB.c ?? 0) >= 1e-4 && lchB.h !== undefined

  let hue = 0
  if (aChromatic && bChromatic) {
    hue = interpolateHue(lchA.h ?? 0, lchB.h ?? 0, safeT, hueMethod)
  } else if (aChromatic) {
    hue = normalizeHueDeg(lchA.h ?? 0)
  } else if (bChromatic) {
    hue = normalizeHueDeg(lchB.h ?? 0)
  }

  const mixed: Oklch = {
    mode: "oklch",
    l: lchA.l + (lchB.l - lchA.l) * safeT,
    c: (lchA.c ?? 0) + ((lchB.c ?? 0) - (lchA.c ?? 0)) * safeT,
    h: hue,
  }
  const mapped = toRgb(clampChroma(mixed, "oklch", "rgb") ?? mixed)
  if (!mapped) return colorA
  return (
    formatHex({
      mode: "rgb",
      r: clampNumber(mapped.r, 0, 1, 0),
      g: clampNumber(mapped.g, 0, 1, 0),
      b: clampNumber(mapped.b, 0, 1, 0),
    }) ?? colorA
  ).toLowerCase()
}

export function sanitizeGradientConfig(input: Partial<GradientConfig>): GradientConfig {
  const type: GradientType =
    input.type === "radial" || input.type === "conic" ? input.type : "linear"
  const colorSpace: GradientColorSpace =
    input.colorSpace === "oklab" || input.colorSpace === "srgb" ? input.colorSpace : "oklch"
  const hueMethod: OklchHueMethod =
    input.hueMethod === "longer" ||
    input.hueMethod === "increasing" ||
    input.hueMethod === "decreasing"
      ? input.hueMethod
      : "shorter"

  const rawStops = Array.isArray(input.stops) ? input.stops : DEFAULT_GRADIENT_CONFIG.stops
  const cleanedStops: GradientStop[] = rawStops
    .slice(0, GRADIENT_LIMITS.maxStops)
    .map((stop, index) => ({
      id: typeof stop?.id === "string" && stop.id.trim() ? stop.id.trim() : `stop-${index + 1}`,
      color: normalizeHexColor(stop?.color ?? "#2563eb", "#2563eb"),
      position: clampInt(stop?.position ?? index * 100, 0, 100, 0),
    }))

  while (cleanedStops.length < GRADIENT_LIMITS.minStops) {
    const idx = cleanedStops.length
    cleanedStops.push({
      id: `stop-fallback-${idx + 1}`,
      color: idx === 0 ? "#2563eb" : "#facc15",
      position: idx === 0 ? 0 : 100,
    })
  }

  return {
    type,
    angle: clampInt(input.angle ?? DEFAULT_GRADIENT_CONFIG.angle, 0, 360, DEFAULT_GRADIENT_CONFIG.angle),
    radialShape: input.radialShape === "circle" ? "circle" : "ellipse",
    centerX: clampInt(input.centerX ?? 50, 0, 100, 50),
    centerY: clampInt(input.centerY ?? 50, 0, 100, 50),
    colorSpace,
    hueMethod,
    fallbackSubdivisions: clampInt(
      input.fallbackSubdivisions ?? DEFAULT_GRADIENT_CONFIG.fallbackSubdivisions,
      GRADIENT_LIMITS.minSubdivisions,
      GRADIENT_LIMITS.maxSubdivisions,
      DEFAULT_GRADIENT_CONFIG.fallbackSubdivisions,
    ),
    stops: cleanedStops,
  }
}

function buildGradientHeader(
  config: GradientConfig,
  space: GradientColorSpace | null,
): string {
  const spaceSuffix =
    space === null
      ? ""
      : space === "oklch" && config.hueMethod !== "shorter"
        ? ` in oklch ${config.hueMethod} hue`
        : ` in ${space}`

  if (config.type === "linear") {
    return `linear-gradient(${config.angle}deg${spaceSuffix}`
  }
  if (config.type === "radial") {
    return `radial-gradient(${config.radialShape} at ${config.centerX}% ${config.centerY}%${spaceSuffix}`
  }
  return `conic-gradient(from ${config.angle}deg at ${config.centerX}% ${config.centerY}%${spaceSuffix}`
}

function formatStopList(stops: readonly { color: string; position: number }[]): string {
  return stops.map((s) => `${s.color} ${roundTo(s.position, 1)}%`).join(", ")
}

function sampleInterpolatedStops(
  sortedStops: readonly GradientStop[],
  space: GradientColorSpace,
  hueMethod: OklchHueMethod,
  subdivisions: number,
): { color: string; position: number }[] {
  const sampled: { color: string; position: number }[] = []

  for (let i = 0; i < sortedStops.length - 1; i++) {
    const start = sortedStops[i]
    const end = sortedStops[i + 1]
    sampled.push({ color: start.color, position: start.position })

    // Only subdivide when stops are separated in position.
    if (end.position > start.position + 0.5) {
      for (let step = 1; step < subdivisions; step++) {
        const t = step / subdivisions
        const pos = roundTo(start.position + (end.position - start.position) * t, 1)
        const hex = interpolateColorsInSpace(start.color, end.color, t, space, hueMethod)
        sampled.push({ color: hex, position: pos })
      }
    }
  }

  const last = sortedStops[sortedStops.length - 1]
  sampled.push({ color: last.color, position: last.position })
  return sampled
}

function sampleGradientMidpoint(
  sortedStops: readonly GradientStop[],
  space: GradientColorSpace,
  hueMethod: OklchHueMethod,
): { hex: string; chroma: number } {
  // Sample midpoint of the widest stop span for gray-zone comparison.
  let bestIdx = 0
  let bestSpan = -1
  for (let i = 0; i < sortedStops.length - 1; i++) {
    const span = sortedStops[i + 1].position - sortedStops[i].position
    if (span > bestSpan) {
      bestSpan = span
      bestIdx = i
    }
  }
  const a = sortedStops[bestIdx]
  const b = sortedStops[bestIdx + 1]
  const hex = interpolateColorsInSpace(a.color, b.color, 0.5, space, hueMethod)
  const lch = toOklch(hex)
  return {
    hex,
    chroma: roundTo(Math.max(0, lch?.c ?? 0), 3),
  }
}

export function generateModernGradient(input: Partial<GradientConfig>): GradientResult {
  const config = sanitizeGradientConfig(input)
  const sortedStops = [...config.stops].sort((a, b) => a.position - b.position)
  const rawStopStr = formatStopList(sortedStops)

  const buildComparison = (space: GradientColorSpace): GradientComparisonItem => {
    const modernCssValue = `${buildGradientHeader(config, space)}, ${rawStopStr})`
    const sampled = sampleInterpolatedStops(
      sortedStops,
      space,
      config.hueMethod,
      space === "srgb" ? 2 : config.fallbackSubdivisions,
    )
    const previewCssValue = `${buildGradientHeader(config, null)}, ${formatStopList(sampled)})`
    const mid = sampleGradientMidpoint(sortedStops, space, config.hueMethod)
    return {
      space,
      modernCssValue,
      previewCssValue,
      midpointHex: mid.hex,
      midpointChroma: mid.chroma,
    }
  }

  const comparisons: Record<GradientColorSpace, GradientComparisonItem> = {
    oklch: buildComparison("oklch"),
    oklab: buildComparison("oklab"),
    srgb: buildComparison("srgb"),
  }

  const active = comparisons[config.colorSpace]
  const modernCssValue = active.modernCssValue
  const fallbackCssValue = active.previewCssValue

  const cssCode =
    config.colorSpace === "srgb"
      ? [
          ".modern-gradient {",
          `  background-image: ${fallbackCssValue};`,
          "}",
        ].join("\n")
      : [
          ".modern-gradient {",
          `  /* Fallback for legacy browsers (${config.colorSpace.toUpperCase()} pre-interpolated stops) */`,
          `  background-image: ${fallbackCssValue};`,
          "  /* Modern CSS Color 4 interpolation */",
          `  background-image: ${modernCssValue};`,
          "}",
        ].join("\n")

  const tailwindModernClass = `bg-[${toTailwindArbitraryValue(modernCssValue)}]`
  const tailwindFallbackClass = `bg-[${toTailwindArbitraryValue(fallbackCssValue)}]`

  return {
    config,
    sortedStops,
    modernCssValue,
    fallbackCssValue,
    cssCode,
    tailwindModernClass,
    tailwindFallbackClass,
    comparisons,
  }
}

// ---------------------------------------------------------------------------
// Mode 4: Parametric Deterministic SVG Background Generator
// ---------------------------------------------------------------------------

export type SvgBgVariant = "mesh" | "waves" | "grid" | "noise"
export type SvgGridStyle = "lines" | "dots" | "isometric" | "cross"

export interface SvgBgConfig {
  variant: SvgBgVariant
  seed: number // 0..2147483647 (deterministic Mulberry32)
  width: number // 160..2400
  height: number // 160..2400
  bgColor: string // #rrggbb
  transparentBg: boolean
  color1: string // #rrggbb
  color2: string // #rrggbb
  color3: string // #rrggbb
  // Mesh params
  blobCount: number // 3..10
  blobBlur: number // 20..140
  blobScale: number // 0.5..2.0
  meshGrain: boolean
  // Wave params
  waveLayers: number // 2..7
  waveAmplitude: number // 15..140
  waveFrequency: number // 1..5
  waveOpacity: number // 0.2..1.0
  // Grid params
  gridStyle: SvgGridStyle
  gridSize: number // 16..120
  gridStrokeWidth: number // 0.5..6
  gridOpacity: number // 0.08..1.0
  gridFadeEdges: boolean
  // Noise params
  noiseFrequency: number // 0.15..1.5
  noiseOctaves: number // 1..6
  noiseOpacity: number // 0.05..0.95
  noiseMonochrome: boolean
}

export interface SvgBgResult {
  config: SvgBgConfig
  svgCode: string
  dataUri: string
  cssCode: string
  tailwindClass: string
  svgBytes: number
  dataUriBytes: number
  filename: string
}

export interface SvgBgPreset {
  id: "auroraMesh" | "oceanWaves" | "blueprintGrid" | "analogGrain"
  config: Partial<SvgBgConfig>
}

export const SVG_BG_LIMITS = {
  minDim: 160,
  maxDim: 2400,
  minBlobs: 3,
  maxBlobs: 10,
  minBlobBlur: 20,
  maxBlobBlur: 140,
  minBlobScale: 0.5,
  maxBlobScale: 2.0,
  minWaveLayers: 2,
  maxWaveLayers: 7,
  minWaveAmp: 15,
  maxWaveAmp: 140,
  minWaveFreq: 1,
  maxWaveFreq: 5,
  minGridSize: 16,
  maxGridSize: 120,
  minStrokeWidth: 0.5,
  maxStrokeWidth: 6,
  minNoiseFreq: 0.15,
  maxNoiseFreq: 1.5,
  minNoiseOctaves: 1,
  maxNoiseOctaves: 6,
} as const

export const DEFAULT_SVG_BG_CONFIG: SvgBgConfig = {
  variant: "mesh",
  seed: 2026,
  width: 800,
  height: 500,
  bgColor: "#0b1120",
  transparentBg: false,
  color1: "#38bdf8",
  color2: "#818cf8",
  color3: "#34d399",
  blobCount: 6,
  blobBlur: 72,
  blobScale: 1.0,
  meshGrain: true,
  waveLayers: 4,
  waveAmplitude: 56,
  waveFrequency: 2,
  waveOpacity: 0.85,
  gridStyle: "lines",
  gridSize: 40,
  gridStrokeWidth: 1,
  gridOpacity: 0.28,
  gridFadeEdges: true,
  noiseFrequency: 0.72,
  noiseOctaves: 4,
  noiseOpacity: 0.35,
  noiseMonochrome: true,
}

export const SVG_BG_PRESETS: readonly SvgBgPreset[] = [
  {
    id: "auroraMesh",
    config: {
      variant: "mesh",
      seed: 2026,
      bgColor: "#0b1120",
      transparentBg: false,
      color1: "#38bdf8",
      color2: "#818cf8",
      color3: "#34d399",
      blobCount: 6,
      blobBlur: 72,
      blobScale: 1.0,
      meshGrain: true,
    },
  },
  {
    id: "oceanWaves",
    config: {
      variant: "waves",
      seed: 108,
      bgColor: "#f0fdf4",
      transparentBg: false,
      color1: "#10b981",
      color2: "#0284c7",
      color3: "#1e3a8a",
      waveLayers: 5,
      waveAmplitude: 64,
      waveFrequency: 2,
      waveOpacity: 0.88,
    },
  },
  {
    id: "blueprintGrid",
    config: {
      variant: "grid",
      seed: 42,
      bgColor: "#0f172a",
      transparentBg: false,
      color1: "#38bdf8",
      color2: "#818cf8",
      color3: "#94a3b8",
      gridStyle: "lines",
      gridSize: 36,
      gridStrokeWidth: 1,
      gridOpacity: 0.28,
      gridFadeEdges: true,
    },
  },
  {
    id: "analogGrain",
    config: {
      variant: "noise",
      seed: 777,
      bgColor: "#1c1917",
      transparentBg: false,
      color1: "#e7e5e4",
      color2: "#a8a29e",
      color3: "#57534e",
      noiseFrequency: 0.8,
      noiseOctaves: 4,
      noiseOpacity: 0.28,
      noiseMonochrome: true,
    },
  },
]

export function sanitizeSvgBgConfig(input: Partial<SvgBgConfig>): SvgBgConfig {
  const variant: SvgBgVariant =
    input.variant === "waves" || input.variant === "grid" || input.variant === "noise"
      ? input.variant
      : "mesh"
  const gridStyle: SvgGridStyle =
    input.gridStyle === "dots" || input.gridStyle === "isometric" || input.gridStyle === "cross"
      ? input.gridStyle
      : "lines"

  return {
    variant,
    seed: normalizeSeed(input.seed ?? DEFAULT_SVG_BG_CONFIG.seed),
    width: clampInt(input.width ?? DEFAULT_SVG_BG_CONFIG.width, SVG_BG_LIMITS.minDim, SVG_BG_LIMITS.maxDim, DEFAULT_SVG_BG_CONFIG.width),
    height: clampInt(input.height ?? DEFAULT_SVG_BG_CONFIG.height, SVG_BG_LIMITS.minDim, SVG_BG_LIMITS.maxDim, DEFAULT_SVG_BG_CONFIG.height),
    bgColor: normalizeHexColor(input.bgColor ?? DEFAULT_SVG_BG_CONFIG.bgColor, DEFAULT_SVG_BG_CONFIG.bgColor),
    transparentBg: Boolean(input.transparentBg),
    color1: normalizeHexColor(input.color1 ?? DEFAULT_SVG_BG_CONFIG.color1, DEFAULT_SVG_BG_CONFIG.color1),
    color2: normalizeHexColor(input.color2 ?? DEFAULT_SVG_BG_CONFIG.color2, DEFAULT_SVG_BG_CONFIG.color2),
    color3: normalizeHexColor(input.color3 ?? DEFAULT_SVG_BG_CONFIG.color3, DEFAULT_SVG_BG_CONFIG.color3),
    blobCount: clampInt(input.blobCount ?? DEFAULT_SVG_BG_CONFIG.blobCount, SVG_BG_LIMITS.minBlobs, SVG_BG_LIMITS.maxBlobs, DEFAULT_SVG_BG_CONFIG.blobCount),
    blobBlur: clampInt(input.blobBlur ?? DEFAULT_SVG_BG_CONFIG.blobBlur, SVG_BG_LIMITS.minBlobBlur, SVG_BG_LIMITS.maxBlobBlur, DEFAULT_SVG_BG_CONFIG.blobBlur),
    blobScale: roundTo(clampNumber(input.blobScale ?? DEFAULT_SVG_BG_CONFIG.blobScale, SVG_BG_LIMITS.minBlobScale, SVG_BG_LIMITS.maxBlobScale, DEFAULT_SVG_BG_CONFIG.blobScale), 2),
    meshGrain: input.meshGrain ?? DEFAULT_SVG_BG_CONFIG.meshGrain,
    waveLayers: clampInt(input.waveLayers ?? DEFAULT_SVG_BG_CONFIG.waveLayers, SVG_BG_LIMITS.minWaveLayers, SVG_BG_LIMITS.maxWaveLayers, DEFAULT_SVG_BG_CONFIG.waveLayers),
    waveAmplitude: clampInt(input.waveAmplitude ?? DEFAULT_SVG_BG_CONFIG.waveAmplitude, SVG_BG_LIMITS.minWaveAmp, SVG_BG_LIMITS.maxWaveAmp, DEFAULT_SVG_BG_CONFIG.waveAmplitude),
    waveFrequency: clampInt(input.waveFrequency ?? DEFAULT_SVG_BG_CONFIG.waveFrequency, SVG_BG_LIMITS.minWaveFreq, SVG_BG_LIMITS.maxWaveFreq, DEFAULT_SVG_BG_CONFIG.waveFrequency),
    waveOpacity: roundTo(clampNumber(input.waveOpacity ?? DEFAULT_SVG_BG_CONFIG.waveOpacity, 0.2, 1.0, DEFAULT_SVG_BG_CONFIG.waveOpacity), 2),
    gridStyle,
    gridSize: clampInt(input.gridSize ?? DEFAULT_SVG_BG_CONFIG.gridSize, SVG_BG_LIMITS.minGridSize, SVG_BG_LIMITS.maxGridSize, DEFAULT_SVG_BG_CONFIG.gridSize),
    gridStrokeWidth: roundTo(clampNumber(input.gridStrokeWidth ?? DEFAULT_SVG_BG_CONFIG.gridStrokeWidth, SVG_BG_LIMITS.minStrokeWidth, SVG_BG_LIMITS.maxStrokeWidth, DEFAULT_SVG_BG_CONFIG.gridStrokeWidth), 1),
    gridOpacity: roundTo(clampNumber(input.gridOpacity ?? DEFAULT_SVG_BG_CONFIG.gridOpacity, 0.08, 1.0, DEFAULT_SVG_BG_CONFIG.gridOpacity), 2),
    gridFadeEdges: input.gridFadeEdges ?? DEFAULT_SVG_BG_CONFIG.gridFadeEdges,
    noiseFrequency: roundTo(clampNumber(input.noiseFrequency ?? DEFAULT_SVG_BG_CONFIG.noiseFrequency, SVG_BG_LIMITS.minNoiseFreq, SVG_BG_LIMITS.maxNoiseFreq, DEFAULT_SVG_BG_CONFIG.noiseFrequency), 2),
    noiseOctaves: clampInt(input.noiseOctaves ?? DEFAULT_SVG_BG_CONFIG.noiseOctaves, SVG_BG_LIMITS.minNoiseOctaves, SVG_BG_LIMITS.maxNoiseOctaves, DEFAULT_SVG_BG_CONFIG.noiseOctaves),
    noiseOpacity: roundTo(clampNumber(input.noiseOpacity ?? DEFAULT_SVG_BG_CONFIG.noiseOpacity, 0.05, 0.95, DEFAULT_SVG_BG_CONFIG.noiseOpacity), 2),
    noiseMonochrome: input.noiseMonochrome ?? DEFAULT_SVG_BG_CONFIG.noiseMonochrome,
  }
}

function buildMeshSvg(config: SvgBgConfig, idPrefix: string): string {
  const rand = mulberry32(config.seed)
  const palette = [config.color1, config.color2, config.color3]
  const blurId = `${idPrefix}-blur`
  const grainId = `${idPrefix}-grain`
  const clipId = `${idPrefix}-clip`

  const defs: string[] = [
    `    <clipPath id="${escapeXmlAttr(clipId)}"><rect width="${config.width}" height="${config.height}"/></clipPath>`,
    `    <filter id="${escapeXmlAttr(blurId)}" x="-30%" y="-30%" width="160%" height="160%">`,
    `      <feGaussianBlur stdDeviation="${config.blobBlur}"/>`,
    "    </filter>",
  ]

  if (config.meshGrain) {
    defs.push(
      `    <filter id="${escapeXmlAttr(grainId)}">`,
      `      <feTurbulence type="fractalNoise" baseFrequency="0.78" numOctaves="3" seed="${(config.seed % 997) + 1}" stitchTiles="stitch"/>`,
      `      <feColorMatrix type="saturate" values="0"/>`,
      "    </filter>",
    )
  }

  const shapes: string[] = []
  const minSide = Math.min(config.width, config.height)
  for (let i = 0; i < config.blobCount; i++) {
    const cx = roundTo((0.08 + rand() * 0.84) * config.width, 1)
    const cy = roundTo((0.08 + rand() * 0.84) * config.height, 1)
    const rx = roundTo((0.18 + rand() * 0.28) * minSide * config.blobScale, 1)
    const ry = roundTo((0.16 + rand() * 0.26) * minSide * config.blobScale, 1)
    const rot = roundTo(rand() * 180, 1)
    const fill = palette[i % palette.length]
    const opacity = roundTo(0.45 + rand() * 0.4, 2)
    shapes.push(
      `      <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" fill-opacity="${opacity}" transform="rotate(${rot} ${cx} ${cy})"/>`,
    )
  }

  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${config.width} ${config.height}" width="${config.width}" height="${config.height}">`,
    "  <defs>",
    ...defs,
    "  </defs>",
    `  <g clip-path="url(#${escapeXmlAttr(clipId)})">`,
  ]
  if (!config.transparentBg) {
    lines.push(`    <rect width="${config.width}" height="${config.height}" fill="${config.bgColor}"/>`)
  }
  lines.push(`    <g filter="url(#${escapeXmlAttr(blurId)})">`, ...shapes, "    </g>")
  if (config.meshGrain) {
    lines.push(
      `    <rect width="${config.width}" height="${config.height}" filter="url(#${escapeXmlAttr(grainId)})" opacity="0.1"/>`,
    )
  }
  lines.push("  </g>", "</svg>")
  return lines.join("\n")
}

function buildWavesSvg(config: SvgBgConfig, idPrefix: string): string {
  const rand = mulberry32(config.seed)
  const clipId = `${idPrefix}-clip`
  const paths: string[] = []

  for (let layer = 0; layer < config.waveLayers; layer++) {
    const ratio = config.waveLayers === 1 ? 0.5 : layer / (config.waveLayers - 1)
    // Smooth 3-color OKLCH progression across wave layers.
    const fill =
      ratio <= 0.5
        ? interpolateColorsInSpace(config.color1, config.color2, ratio * 2, "oklch")
        : interpolateColorsInSpace(config.color2, config.color3, (ratio - 0.5) * 2, "oklch")

    const baseY = config.height * (0.28 + ratio * 0.56)
    const phase = rand() * Math.PI * 2
    const amp = config.waveAmplitude * (0.65 + (1 - ratio * 0.45) * 0.5)
    const segments = Math.max(2, config.waveFrequency * 2)
    const stepX = config.width / segments

    const points: { x: number; y: number }[] = []
    for (let s = 0; s <= segments; s++) {
      const x = roundTo(s * stepX, 1)
      const jitter = (rand() - 0.5) * amp * 0.35
      const waveY = baseY + Math.sin(phase + (s / segments) * Math.PI * 2 * config.waveFrequency) * amp + jitter
      points.push({ x, y: roundTo(clampNumber(waveY, 12, config.height - 12, baseY), 1) })
    }

    let d = `M 0 ${config.height} L ${points[0].x} ${points[0].y}`
    for (let s = 0; s < points.length - 1; s++) {
      const curr = points[s]
      const next = points[s + 1]
      const midX = roundTo((curr.x + next.x) / 2, 1)
      d += ` C ${midX} ${curr.y}, ${midX} ${next.y}, ${next.x} ${next.y}`
    }
    d += ` L ${config.width} ${config.height} Z`

    const layerOpacity = roundTo(clampNumber(config.waveOpacity * (0.72 + ratio * 0.28), 0.15, 1, 0.8), 2)
    paths.push(`    <path d="${d}" fill="${fill}" fill-opacity="${layerOpacity}"/>`)
  }

  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${config.width} ${config.height}" width="${config.width}" height="${config.height}">`,
    "  <defs>",
    `    <clipPath id="${escapeXmlAttr(clipId)}"><rect width="${config.width}" height="${config.height}"/></clipPath>`,
    "  </defs>",
    `  <g clip-path="url(#${escapeXmlAttr(clipId)})">`,
  ]
  if (!config.transparentBg) {
    lines.push(`    <rect width="${config.width}" height="${config.height}" fill="${config.bgColor}"/>`)
  }
  lines.push(...paths, "  </g>", "</svg>")
  return lines.join("\n")
}

function buildGridSvg(config: SvgBgConfig, idPrefix: string): string {
  const rand = mulberry32(config.seed)
  const patId = `${idPrefix}-pat`
  const maskId = `${idPrefix}-mask`
  const fadeGradId = `${idPrefix}-fade`
  const size = config.gridSize
  const sw = config.gridStrokeWidth

  let patWidth = size
  let patHeight = size
  let patternBody = ""

  if (config.gridStyle === "lines") {
    patternBody = `<path d="M ${size} 0 L 0 0 0 ${size}" fill="none" stroke="${config.color1}" stroke-width="${sw}" stroke-opacity="${config.gridOpacity}"/>`
  } else if (config.gridStyle === "dots") {
    const r = roundTo(Math.max(1, sw * 1.15), 2)
    const half = roundTo(size / 2, 1)
    patternBody = `<circle cx="${half}" cy="${half}" r="${r}" fill="${config.color1}" fill-opacity="${config.gridOpacity}"/>`
  } else if (config.gridStyle === "cross") {
    const half = roundTo(size / 2, 1)
    const arm = roundTo(Math.max(3, size * 0.14), 1)
    patternBody =
      `<path d="M ${half - arm} ${half} H ${half + arm} M ${half} ${half - arm} V ${half + arm}" ` +
      `fill="none" stroke="${config.color1}" stroke-width="${sw}" stroke-linecap="round" stroke-opacity="${config.gridOpacity}"/>`
  } else {
    // Isometric diamond grid
    patWidth = size
    patHeight = roundTo(size * 0.5774, 2)
    const hw = roundTo(patWidth / 2, 2)
    const hh = roundTo(patHeight / 2, 2)
    patternBody =
      `<path d="M 0 ${hh} L ${hw} 0 L ${patWidth} ${hh} L ${hw} ${patHeight} Z" ` +
      `fill="none" stroke="${config.color1}" stroke-width="${sw}" stroke-opacity="${config.gridOpacity}"/>`
  }

  // Deterministic subtle accent cells driven by seed for visual depth.
  const accentCells: string[] = []
  const cols = Math.max(1, Math.floor(config.width / patWidth))
  const rows = Math.max(1, Math.floor(config.height / patHeight))
  const accentCount = Math.min(12, Math.max(3, Math.floor((cols * rows) / 28)))
  for (let i = 0; i < accentCount; i++) {
    const col = Math.floor(rand() * cols)
    const row = Math.floor(rand() * rows)
    const fill = i % 2 === 0 ? config.color2 : config.color1
    const op = roundTo(clampNumber(config.gridOpacity * 0.42, 0.04, 0.35, 0.12), 3)
    accentCells.push(
      `    <rect x="${roundTo(col * patWidth, 1)}" y="${roundTo(row * patHeight, 1)}" width="${patWidth}" height="${patHeight}" fill="${fill}" fill-opacity="${op}"/>`,
    )
  }

  const defs = [
    `    <pattern id="${escapeXmlAttr(patId)}" width="${patWidth}" height="${patHeight}" patternUnits="userSpaceOnUse">`,
    `      ${patternBody}`,
    "    </pattern>",
  ]
  if (config.gridFadeEdges) {
    defs.push(
      `    <radialGradient id="${escapeXmlAttr(fadeGradId)}" cx="50%" cy="50%" r="65%">`,
      `      <stop offset="0%" stop-color="#ffffff" stop-opacity="1"/>`,
      `      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>`,
      "    </radialGradient>",
      `    <mask id="${escapeXmlAttr(maskId)}">`,
      `      <rect width="${config.width}" height="${config.height}" fill="url(#${escapeXmlAttr(fadeGradId)})"/>`,
      "    </mask>",
    )
  }

  const maskAttr = config.gridFadeEdges ? ` mask="url(#${escapeXmlAttr(maskId)})"` : ""
  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${config.width} ${config.height}" width="${config.width}" height="${config.height}">`,
    "  <defs>",
    ...defs,
    "  </defs>",
  ]
  if (!config.transparentBg) {
    lines.push(`  <rect width="${config.width}" height="${config.height}" fill="${config.bgColor}"/>`)
  }
  lines.push(
    `  <g${maskAttr}>`,
    ...accentCells,
    `    <rect width="${config.width}" height="${config.height}" fill="url(#${escapeXmlAttr(patId)})"/>`,
    "  </g>",
    "</svg>",
  )
  return lines.join("\n")
}

function buildNoiseSvg(config: SvgBgConfig, idPrefix: string): string {
  const filterId = `${idPrefix}-turb`
  const turbSeed = (config.seed % 9_999) + 1
  const tintRgb = hexToRgb255(config.color1, "#e7e5e4")
  const rScale = roundTo(tintRgb.r / 255, 3)
  const gScale = roundTo(tintRgb.g / 255, 3)
  const bScale = roundTo(tintRgb.b / 255, 3)

  const colorMatrix = config.noiseMonochrome
    ? `      <feColorMatrix type="matrix" values="${rScale} 0 0 0 0 0 ${gScale} 0 0 0 0 0 ${bScale} 0 0 0 0 0 1 0"/>`
    : `      <feColorMatrix type="saturate" values="1.25"/>`

  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${config.width} ${config.height}" width="${config.width}" height="${config.height}">`,
    "  <defs>",
    `    <filter id="${escapeXmlAttr(filterId)}" x="0%" y="0%" width="100%" height="100%">`,
    `      <feTurbulence type="fractalNoise" baseFrequency="${config.noiseFrequency}" numOctaves="${config.noiseOctaves}" seed="${turbSeed}" stitchTiles="stitch"/>`,
    colorMatrix,
    "    </filter>",
    "  </defs>",
  ]
  if (!config.transparentBg) {
    lines.push(`  <rect width="${config.width}" height="${config.height}" fill="${config.bgColor}"/>`)
  }
  lines.push(
    `  <rect width="${config.width}" height="${config.height}" filter="url(#${escapeXmlAttr(filterId)})" opacity="${config.noiseOpacity}"/>`,
    "</svg>",
  )
  return lines.join("\n")
}

export function generateSvgBackground(
  input: Partial<SvgBgConfig>,
  idPrefix?: string,
): SvgBgResult {
  const config = sanitizeSvgBgConfig(input)
  const safePrefix = sanitizeSvgIdPrefix(idPrefix ?? `cvg-${config.variant}-${config.seed}`, "cvg")

  let svgCode: string
  switch (config.variant) {
    case "mesh":
      svgCode = buildMeshSvg(config, safePrefix)
      break
    case "waves":
      svgCode = buildWavesSvg(config, safePrefix)
      break
    case "grid":
      svgCode = buildGridSvg(config, safePrefix)
      break
    case "noise":
      svgCode = buildNoiseSvg(config, safePrefix)
      break
  }

  const dataUri = encodeSvgToDataUri(svgCode)
  const isTileable = config.variant === "noise" || (config.variant === "grid" && !config.gridFadeEdges)

  const cssLines = [".svg-background {"]
  if (!config.transparentBg) {
    cssLines.push(`  background-color: ${config.bgColor};`)
  }
  cssLines.push(`  background-image: url("${dataUri}");`)
  cssLines.push(isTileable ? "  background-repeat: repeat;" : "  background-size: cover;")
  if (!isTileable) {
    cssLines.push("  background-position: center;")
    cssLines.push("  background-repeat: no-repeat;")
  }
  cssLines.push("}")

  const cssCode = cssLines.join("\n")
  const tailwindClass = `bg-[url("${dataUri}")] ${isTileable ? "bg-repeat" : "bg-cover bg-center bg-no-repeat"}`

  return {
    config,
    svgCode,
    dataUri,
    cssCode,
    tailwindClass,
    svgBytes: getUtf8ByteLength(svgCode),
    dataUriBytes: getUtf8ByteLength(dataUri),
    filename: `svg-${config.variant}-seed-${config.seed}.svg`,
  }
}
