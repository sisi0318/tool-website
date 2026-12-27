import {
  clampChroma,
  converter,
  formatHex,
  formatHex8,
  formatHsl,
  formatRgb,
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
  type Oklch,
  type Rgb,
} from "culori/fn"

// Tree-shakeable registration of only the CSS color spaces we support.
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
const toLrgb = converter("lrgb")
const toOklch = converter("oklch")
const toP3 = converter("p3")

export type ColorPaletteWcagErrorCode = "emptyInput" | "invalidColor" | "invalidCanvasColor"

export class ColorPaletteWcagError extends Error {
  constructor(
    public readonly code: ColorPaletteWcagErrorCode,
    message?: string,
  ) {
    super(message ?? code)
    this.name = "ColorPaletteWcagError"
  }
}

export interface RgbChannels {
  r: number // 0..1
  g: number // 0..1
  b: number // 0..1
  alpha: number // 0..1
}

export interface OklchChannels {
  l: number // 0..1
  c: number // >= 0
  h: number // 0..360
}

export type GamutStatus = "srgb" | "p3" | "out-of-gamut"

export interface ParsedColor {
  input: string
  rgb: RgbChannels
  rgb255: { r: number; g: number; b: number; alpha: number }
  oklch: OklchChannels
  srgbOklch: OklchChannels
  hex: string
  hex8: string
  cssRgb: string
  cssHsl: string
  cssOklch: string
  inSrgb: boolean
  inP3: boolean
  gamut: GamutStatus
  alpha: number
}

export interface WcagLevels {
  aaNormal: boolean // >= 4.5
  aaLarge: boolean // >= 3.0 (large text & UI components)
  aaaNormal: boolean // >= 7.0
  aaaLarge: boolean // >= 4.5
}

export type WcagGrade = "AAA" | "AA" | "AA-Large" | "Fail"

export interface WcagContrastEvaluation {
  foreground: ParsedColor
  background: ParsedColor
  canvas: ParsedColor
  effectiveForegroundHex: string
  effectiveBackgroundHex: string
  effectiveForegroundRgb: RgbChannels
  effectiveBackgroundRgb: RgbChannels
  foregroundLuminance: number
  backgroundLuminance: number
  contrastRatio: number
  displayRatio: string
  levels: WcagLevels
  grade: WcagGrade
  alphaComposited: boolean
}

export interface AccessibleFixCandidate {
  direction: "darker" | "lighter"
  target: "foreground" | "background"
  hex: string
  outputValue: string
  cssOklch: string
  oklch: OklchChannels
  deltaL: number
  contrastRatio: number
  displayRatio: string
}

export interface AccessibleFixResult {
  targetRatio: number
  alreadyPasses: boolean
  foreground: {
    darker: AccessibleFixCandidate | null
    lighter: AccessibleFixCandidate | null
    recommended: AccessibleFixCandidate | null
  }
  background: {
    darker: AccessibleFixCandidate | null
    lighter: AccessibleFixCandidate | null
    recommended: AccessibleFixCandidate | null
  }
}

export type CvdType = "protanopia" | "deuteranopia" | "tritanopia" | "achromatopsia"

export interface CvdSimulationItem {
  type: CvdType
  foregroundHex: string
  backgroundHex: string
  contrastRatio: number
  displayRatio: string
  levels: WcagLevels
  grade: WcagGrade
}

export const SCALE_STOPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const
export type ScaleStop = (typeof SCALE_STOPS)[number]

export interface OklchScaleOptions {
  /** Anchor the input color to the closest lightness stop (default: true). */
  anchorInput?: boolean
  /** Chroma retention multiplier in [0.25, 1.5] (default: 1.0). */
  chromaRetention?: number
}

export interface OklchScaleSwatch {
  stop: ScaleStop
  hex: string
  rgb255: { r: number; g: number; b: number }
  oklch: OklchChannels
  cssOklch: string
  isAnchored: boolean
  inSrgb: boolean
  contrastOnWhite: number
  contrastOnBlack: number
  wcagOnWhite: WcagLevels
  wcagOnBlack: WcagLevels
  bestTextHex: "#ffffff" | "#000000"
}

export interface OklchScaleResult {
  source: ParsedColor
  anchoredStop: ScaleStop | null
  swatches: OklchScaleSwatch[]
}

export interface PairingMatrixCell {
  fgStop: ScaleStop
  bgStop: ScaleStop
  contrastRatio: number
  displayRatio: string
  grade: WcagGrade
  passesAa: boolean
  passesAaa: boolean
}

export interface AccessiblePairingsMatrix {
  stops: readonly ScaleStop[]
  rows: PairingMatrixCell[][]
  aaCount: number
  aaaCount: number
  aaLargeCount: number
}

export interface ContrastPreset {
  id: string
  foreground: string
  background: string
  canvas?: string
}

export interface BrandColorPreset {
  id: string
  name: string
  color: string
}

export const CONTRAST_PRESETS: readonly ContrastPreset[] = [
  { id: "matchaCream", foreground: "#1b4d2e", background: "#f6f9f4" },
  { id: "mintNeedsFix", foreground: "#5eb07c", background: "#ffffff" },
  { id: "slateDark", foreground: "#e2e8f0", background: "#0f172a" },
  { id: "amberWarning", foreground: "#d97706", background: "#ffffff" },
  { id: "glassOverlay", foreground: "rgba(15, 23, 42, 0.6)", background: "#f8fafc" },
]

export const BRAND_COLOR_PRESETS: readonly BrandColorPreset[] = [
  { id: "matcha", name: "matcha", color: "#1b6b3a" },
  { id: "cobalt", name: "cobalt", color: "#2563eb" },
  { id: "terracotta", name: "terracotta", color: "#dc5a32" },
  { id: "indigo", name: "indigo", color: "#5b21b6" },
  { id: "amber", name: "amber", color: "#d97706" },
]

const MAX_COLOR_INPUT_LENGTH = 200
const GAMUT_EPSILON = 1e-4

// Perceptually balanced OKLCH lightness ramp (strictly monotonically decreasing).
const BASE_STOP_LIGHTNESS: Record<ScaleStop, number> = {
  50: 0.975,
  100: 0.935,
  200: 0.865,
  300: 0.775,
  400: 0.675,
  500: 0.585,
  600: 0.495,
  700: 0.415,
  800: 0.34,
  900: 0.27,
  950: 0.195,
}

// Smooth chroma envelope so very light / very dark stops stay natural and well within gamut.
const BASE_CHROMA_FACTOR: Record<ScaleStop, number> = {
  50: 0.14,
  100: 0.28,
  200: 0.48,
  300: 0.72,
  400: 0.9,
  500: 1.0,
  600: 0.98,
  700: 0.9,
  800: 0.78,
  900: 0.64,
  950: 0.48,
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

function normalizeHue(hue: number | undefined): number {
  if (hue === undefined || !Number.isFinite(hue)) return 0
  return ((hue % 360) + 360) % 360
}

function channelToLinear(c: number): number {
  const clamped = clamp01(c)
  return clamped <= 0.04045 ? clamped / 12.92 : ((clamped + 0.055) / 1.055) ** 2.4
}

function linearToChannel(c: number): number {
  const clamped = clamp01(c)
  return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055
}

export function relativeLuminance(rgb: Pick<RgbChannels, "r" | "g" | "b">): number {
  return (
    0.2126 * channelToLinear(rgb.r) +
    0.7152 * channelToLinear(rgb.g) +
    0.0722 * channelToLinear(rgb.b)
  )
}

export function contrastFromLuminance(l1: number, l2: number): number {
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

export function contrastFromRgb(
  fg: Pick<RgbChannels, "r" | "g" | "b">,
  bg: Pick<RgbChannels, "r" | "g" | "b">,
): number {
  return contrastFromLuminance(relativeLuminance(fg), relativeLuminance(bg))
}

/**
 * Format contrast ratio to 2 decimals without falsely rounding up across a WCAG threshold
 * (e.g. 4.496 displays as "4.49" rather than "4.50" while failing AA).
 */
export function formatContrastRatio(ratio: number): string {
  const safe = Math.max(1, Math.min(21, Number.isFinite(ratio) ? ratio : 1))
  const rounded = Number(safe.toFixed(2))
  const crossesThreshold =
    (safe < 3 && rounded >= 3) ||
    (safe < 4.5 && rounded >= 4.5) ||
    (safe < 7 && rounded >= 7)
  const display = crossesThreshold ? Math.floor(safe * 100) / 100 : rounded
  return display.toFixed(2)
}

export function classifyWcagLevels(ratio: number): WcagLevels {
  return {
    aaNormal: ratio >= 4.5,
    aaLarge: ratio >= 3.0,
    aaaNormal: ratio >= 7.0,
    aaaLarge: ratio >= 4.5,
  }
}

export function classifyWcagGrade(levels: WcagLevels): WcagGrade {
  if (levels.aaaNormal) return "AAA"
  if (levels.aaNormal) return "AA"
  if (levels.aaLarge) return "AA-Large"
  return "Fail"
}

export function formatOklchCss(oklch: OklchChannels, alpha = 1): string {
  const l = clamp01(oklch.l).toFixed(4)
  const c = Math.max(0, oklch.c).toFixed(4)
  const h = oklch.c < 1e-5 ? "0" : normalizeHue(oklch.h).toFixed(2)
  if (alpha < 0.9999) {
    const a = Number(clamp01(alpha).toFixed(3))
    return `oklch(${l} ${c} ${h} / ${a})`
  }
  return `oklch(${l} ${c} ${h})`
}

function rgbToHexString(rgb: Pick<RgbChannels, "r" | "g" | "b">): string {
  const hex = formatHex({
    mode: "rgb",
    r: clamp01(rgb.r),
    g: clamp01(rgb.g),
    b: clamp01(rgb.b),
  })
  return hex ?? "#000000"
}

function rgbToHex8String(rgb: RgbChannels): string {
  const hex8 = formatHex8({
    mode: "rgb",
    r: clamp01(rgb.r),
    g: clamp01(rgb.g),
    b: clamp01(rgb.b),
    alpha: clamp01(rgb.alpha),
  })
  return hex8 ?? "#000000ff"
}

function isWithinUnitCube(
  channels: { r?: number; g?: number; b?: number } | undefined,
  epsilon = GAMUT_EPSILON,
): boolean {
  if (!channels) return false
  const r = channels.r ?? 0
  const g = channels.g ?? 0
  const b = channels.b ?? 0
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return false
  return (
    r >= -epsilon &&
    r <= 1 + epsilon &&
    g >= -epsilon &&
    g <= 1 + epsilon &&
    b >= -epsilon &&
    b <= 1 + epsilon
  )
}

function parseRawCssColor(rawInput: string): Color | undefined {
  const trimmed = rawInput.trim()
  if (!trimmed || trimmed.length > MAX_COLOR_INPUT_LENGTH) return undefined
  const direct = parse(trimmed)
  if (direct) return direct
  // Convenience: accept bare 3/4/6/8-digit hex without leading '#'.
  if (/^(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(trimmed)) {
    return parse(`#${trimmed}`)
  }
  return undefined
}

function mapColorToSrgbRgb(color: Color): RgbChannels {
  const alpha = color.alpha === undefined ? 1 : clamp01(color.alpha)
  const rawRgb = toRgb(color)
  if (isWithinUnitCube(rawRgb, 0)) {
    return {
      r: clamp01(rawRgb?.r ?? 0),
      g: clamp01(rawRgb?.g ?? 0),
      b: clamp01(rawRgb?.b ?? 0),
      alpha,
    }
  }
  // Perceptually preserve OKLCH lightness & hue while clamping chroma into sRGB gamut.
  const gamutMapped = clampChroma(color, "oklch", "rgb")
  const mappedRgb = toRgb(gamutMapped ?? color)
  return {
    r: clamp01(mappedRgb?.r ?? 0),
    g: clamp01(mappedRgb?.g ?? 0),
    b: clamp01(mappedRgb?.b ?? 0),
    alpha,
  }
}

function extractOklch(color: Color): OklchChannels {
  const converted = toOklch(color)
  const l = clamp01(converted?.l ?? 0)
  const c = Math.max(0, Number.isFinite(converted?.c) ? (converted?.c ?? 0) : 0)
  const h = c < 1e-5 ? 0 : normalizeHue(converted?.h)
  return { l, c, h }
}

export function buildParsedColorFromOklch(
  oklchInput: OklchChannels,
  alpha = 1,
  label?: string,
): ParsedColor {
  const cleanOklch: Oklch = {
    mode: "oklch",
    l: clamp01(oklchInput.l),
    c: Math.max(0, Number.isFinite(oklchInput.c) ? oklchInput.c : 0),
    h: normalizeHue(oklchInput.h),
    alpha: clamp01(alpha),
  }
  const rawRgb = toRgb(cleanOklch)
  const rawP3 = toP3(cleanOklch)
  const inSrgb = isWithinUnitCube(rawRgb)
  const inP3 = inSrgb || isWithinUnitCube(rawP3)
  const gamut: GamutStatus = inSrgb ? "srgb" : inP3 ? "p3" : "out-of-gamut"

  const rgb = mapColorToSrgbRgb(cleanOklch)
  const srgbColor: Rgb = { mode: "rgb", r: rgb.r, g: rgb.g, b: rgb.b, alpha: rgb.alpha }
  const srgbOklch = extractOklch(srgbColor)
  const hex = rgbToHexString(rgb)
  const hex8 = rgbToHex8String(rgb)
  const cssOklch = formatOklchCss(
    { l: cleanOklch.l, c: cleanOklch.c, h: cleanOklch.h ?? 0 },
    rgb.alpha,
  )

  return {
    input: label ?? cssOklch,
    rgb,
    rgb255: {
      r: Math.round(rgb.r * 255),
      g: Math.round(rgb.g * 255),
      b: Math.round(rgb.b * 255),
      alpha: rgb.alpha,
    },
    oklch: { l: cleanOklch.l, c: cleanOklch.c, h: cleanOklch.c < 1e-5 ? 0 : normalizeHue(cleanOklch.h) },
    srgbOklch,
    hex,
    hex8,
    cssRgb: formatRgb(srgbColor) ?? `rgb(${Math.round(rgb.r * 255)}, ${Math.round(rgb.g * 255)}, ${Math.round(rgb.b * 255)})`,
    cssHsl: formatHsl(srgbColor) ?? "hsl(0, 0%, 0%)",
    cssOklch,
    inSrgb,
    inP3,
    gamut,
    alpha: rgb.alpha,
  }
}

export function parseColorValue(
  rawInput: string,
  errorCode: ColorPaletteWcagErrorCode = "invalidColor",
): ParsedColor {
  const trimmed = rawInput.trim()
  if (!trimmed) {
    throw new ColorPaletteWcagError("emptyInput")
  }
  const parsed = parseRawCssColor(trimmed)
  if (!parsed) {
    throw new ColorPaletteWcagError(errorCode, `Unrecognized CSS color: ${trimmed}`)
  }

  const rawRgb = toRgb(parsed)
  const rawP3 = toP3(parsed)
  if (!rawRgb || !Number.isFinite(rawRgb.r) || !Number.isFinite(rawRgb.g) || !Number.isFinite(rawRgb.b)) {
    throw new ColorPaletteWcagError(errorCode, `Non-finite color channels: ${trimmed}`)
  }

  const alpha = parsed.alpha === undefined ? 1 : clamp01(parsed.alpha)
  const inSrgb = isWithinUnitCube(rawRgb)
  const inP3 = inSrgb || isWithinUnitCube(rawP3)
  const gamut: GamutStatus = inSrgb ? "srgb" : inP3 ? "p3" : "out-of-gamut"

  const oklch = extractOklch(parsed)
  const rgb = mapColorToSrgbRgb(parsed)
  const srgbColor: Rgb = { mode: "rgb", r: rgb.r, g: rgb.g, b: rgb.b, alpha }
  const srgbOklch = extractOklch(srgbColor)
  const hex = rgbToHexString(rgb)
  const hex8 = rgbToHex8String(rgb)

  return {
    input: trimmed,
    rgb,
    rgb255: {
      r: Math.round(rgb.r * 255),
      g: Math.round(rgb.g * 255),
      b: Math.round(rgb.b * 255),
      alpha,
    },
    oklch,
    srgbOklch,
    hex,
    hex8,
    cssRgb: formatRgb(srgbColor) ?? `rgb(${Math.round(rgb.r * 255)}, ${Math.round(rgb.g * 255)}, ${Math.round(rgb.b * 255)})`,
    cssHsl: formatHsl(srgbColor) ?? "hsl(0, 0%, 0%)",
    cssOklch: formatOklchCss(oklch, alpha),
    inSrgb,
    inP3,
    gamut,
    alpha,
  }
}

export function tryParseColorValue(rawInput: string): ParsedColor | null {
  try {
    return parseColorValue(rawInput)
  } catch {
    return null
  }
}

/**
 * Standard Porter-Duff source-over alpha compositing of `top` over an opaque `bottom`.
 */
export function compositeOver(
  top: RgbChannels,
  bottom: Pick<RgbChannels, "r" | "g" | "b">,
): RgbChannels {
  const a = clamp01(top.alpha)
  const inv = 1 - a
  return {
    r: clamp01(top.r * a + bottom.r * inv),
    g: clamp01(top.g * a + bottom.g * inv),
    b: clamp01(top.b * a + bottom.b * inv),
    alpha: 1,
  }
}

export function evaluateWcagContrast(
  foregroundInput: string,
  backgroundInput: string,
  canvasInput = "#ffffff",
): WcagContrastEvaluation {
  const foreground = parseColorValue(foregroundInput)
  const background = parseColorValue(backgroundInput)
  const canvas = parseColorValue(canvasInput, "invalidCanvasColor")

  const opaqueCanvas: RgbChannels = {
    r: canvas.rgb.r,
    g: canvas.rgb.g,
    b: canvas.rgb.b,
    alpha: 1,
  }
  const effectiveBackgroundRgb =
    background.alpha < 0.9999 ? compositeOver(background.rgb, opaqueCanvas) : { ...background.rgb, alpha: 1 }
  const effectiveForegroundRgb =
    foreground.alpha < 0.9999
      ? compositeOver(foreground.rgb, effectiveBackgroundRgb)
      : { ...foreground.rgb, alpha: 1 }

  const foregroundLuminance = relativeLuminance(effectiveForegroundRgb)
  const backgroundLuminance = relativeLuminance(effectiveBackgroundRgb)
  const contrastRatio = contrastFromLuminance(foregroundLuminance, backgroundLuminance)
  const levels = classifyWcagLevels(contrastRatio)
  const grade = classifyWcagGrade(levels)

  return {
    foreground,
    background,
    canvas,
    effectiveForegroundHex: rgbToHexString(effectiveForegroundRgb),
    effectiveBackgroundHex: rgbToHexString(effectiveBackgroundRgb),
    effectiveForegroundRgb,
    effectiveBackgroundRgb,
    foregroundLuminance,
    backgroundLuminance,
    contrastRatio,
    displayRatio: formatContrastRatio(contrastRatio),
    levels,
    grade,
    alphaComposited: foreground.alpha < 0.9999 || background.alpha < 0.9999,
  }
}

function quantize8BitRgb(rgb: RgbChannels): RgbChannels {
  return {
    r: Math.round(clamp01(rgb.r) * 255) / 255,
    g: Math.round(clamp01(rgb.g) * 255) / 255,
    b: Math.round(clamp01(rgb.b) * 255) / 255,
    alpha: clamp01(rgb.alpha),
  }
}

function oklchLightnessToQuantizedRgb(l: number, c: number, h: number, alpha: number): RgbChannels {
  const mapped = mapColorToSrgbRgb({
    mode: "oklch",
    l: clamp01(l),
    c: Math.max(0, c),
    h: normalizeHue(h),
    alpha: clamp01(alpha),
  })
  return quantize8BitRgb(mapped)
}

function formatAppliedColorValue(rgb: RgbChannels): { hex: string; outputValue: string } {
  const hex = rgbToHexString(rgb)
  const a = rgb.alpha < 0.9999 ? Number(clamp01(rgb.alpha).toFixed(3)) : 1
  if (a < 0.9999) {
    const r = Math.round(rgb.r * 255)
    const g = Math.round(rgb.g * 255)
    const b = Math.round(rgb.b * 255)
    return { hex, outputValue: `rgba(${r}, ${g}, ${b}, ${a})` }
  }
  return { hex, outputValue: hex }
}

function searchOklchFixInDirection(params: {
  direction: "darker" | "lighter"
  target: "foreground" | "background"
  baseOklch: OklchChannels
  baseAlpha: number
  otherRgb: RgbChannels
  canvasRgb: RgbChannels
  targetRatio: number
}): AccessibleFixCandidate | null {
  const { direction, target, baseOklch, baseAlpha, otherRgb, canvasRgb, targetRatio } = params
  // Quantize alpha upfront to match the exact precision serialized by formatAppliedColorValue().
  const appliedAlpha = baseAlpha < 0.9999 ? Number(clamp01(baseAlpha).toFixed(3)) : 1

  const measureAtL = (candidateL: number): { ratio: number; rgb: RgbChannels } => {
    const candidateRgb = oklchLightnessToQuantizedRgb(candidateL, baseOklch.c, baseOklch.h, appliedAlpha)
    if (target === "foreground") {
      const effectiveFg = candidateRgb.alpha < 0.9999 ? compositeOver(candidateRgb, otherRgb) : candidateRgb
      return { ratio: contrastFromRgb(effectiveFg, otherRgb), rgb: candidateRgb }
    }
    // Adjusting background: re-composite background over canvas, then foreground over new background.
    const effectiveBg = candidateRgb.alpha < 0.9999 ? compositeOver(candidateRgb, canvasRgb) : candidateRgb
    const effectiveFg = otherRgb.alpha < 0.9999 ? compositeOver(otherRgb, effectiveBg) : otherRgb
    return { ratio: contrastFromRgb(effectiveFg, effectiveBg), rgb: candidateRgb }
  }

  const extremeL = direction === "darker" ? 0 : 1
  const extremeCheck = measureAtL(extremeL)
  if (extremeCheck.ratio < targetRatio) {
    return null
  }

  // Binary search between baseOklch.l and extremeL to find minimal |L - baseL| that still passes.
  let passL = extremeL
  let failL = baseOklch.l
  for (let i = 0; i < 42; i++) {
    const mid = (passL + failL) / 2
    if (measureAtL(mid).ratio >= targetRatio) {
      passL = mid
    } else {
      failL = mid
    }
  }

  const finalCheck = measureAtL(passL)
  if (finalCheck.ratio < targetRatio) {
    return null
  }

  const srgbOklch = extractOklch({
    mode: "rgb",
    r: finalCheck.rgb.r,
    g: finalCheck.rgb.g,
    b: finalCheck.rgb.b,
  })
  const { hex, outputValue } = formatAppliedColorValue(finalCheck.rgb)
  return {
    direction,
    target,
    hex,
    outputValue,
    cssOklch: formatOklchCss(srgbOklch, finalCheck.rgb.alpha),
    oklch: srgbOklch,
    deltaL: Math.abs(srgbOklch.l - baseOklch.l),
    contrastRatio: finalCheck.ratio,
    displayRatio: formatContrastRatio(finalCheck.ratio),
  }
}

function pickCloserCandidate(
  a: AccessibleFixCandidate | null,
  b: AccessibleFixCandidate | null,
): AccessibleFixCandidate | null {
  if (!a) return b
  if (!b) return a
  return a.deltaL <= b.deltaL ? a : b
}

/**
 * In OKLCH space, keeps Hue fixed and binary-searches Lightness (with sRGB gamut mapping)
 * to find minimal-change foreground or background fixes that satisfy `targetRatio`.
 */
export function suggestAccessibleFixes(
  evaluation: WcagContrastEvaluation,
  targetRatio: number,
): AccessibleFixResult {
  if (evaluation.contrastRatio >= targetRatio) {
    return {
      targetRatio,
      alreadyPasses: true,
      foreground: { darker: null, lighter: null, recommended: null },
      background: { darker: null, lighter: null, recommended: null },
    }
  }

  const fgBase = evaluation.foreground.srgbOklch
  const bgBase = evaluation.background.srgbOklch
  const opaqueCanvas: RgbChannels = { ...evaluation.canvas.rgb, alpha: 1 }

  const fgDarker = searchOklchFixInDirection({
    direction: "darker",
    target: "foreground",
    baseOklch: fgBase,
    baseAlpha: evaluation.foreground.alpha,
    otherRgb: evaluation.effectiveBackgroundRgb,
    canvasRgb: opaqueCanvas,
    targetRatio,
  })
  const fgLighter = searchOklchFixInDirection({
    direction: "lighter",
    target: "foreground",
    baseOklch: fgBase,
    baseAlpha: evaluation.foreground.alpha,
    otherRgb: evaluation.effectiveBackgroundRgb,
    canvasRgb: opaqueCanvas,
    targetRatio,
  })

  const bgDarker = searchOklchFixInDirection({
    direction: "darker",
    target: "background",
    baseOklch: bgBase,
    baseAlpha: evaluation.background.alpha,
    otherRgb: evaluation.foreground.rgb,
    canvasRgb: opaqueCanvas,
    targetRatio,
  })
  const bgLighter = searchOklchFixInDirection({
    direction: "lighter",
    target: "background",
    baseOklch: bgBase,
    baseAlpha: evaluation.background.alpha,
    otherRgb: evaluation.foreground.rgb,
    canvasRgb: opaqueCanvas,
    targetRatio,
  })

  return {
    targetRatio,
    alreadyPasses: false,
    foreground: {
      darker: fgDarker,
      lighter: fgLighter,
      recommended: pickCloserCandidate(fgDarker, fgLighter),
    },
    background: {
      darker: bgDarker,
      lighter: bgLighter,
      recommended: pickCloserCandidate(bgDarker, bgLighter),
    },
  }
}

type Matrix3x3 = readonly [
  number, number, number,
  number, number, number,
  number, number, number,
]

// Exact linear-sRGB CVD matrices (Viénot, Brettel & Mollon 1999 for Protanopia / Deuteranopia;
// Brettel 1997 two-plane linear-sRGB projection for Tritanopia; Rec.709 luminance for Achromatopsia).
const VIENOT_PROTANOPIA_LRGB: Matrix3x3 = [
  0.11238, 0.88762, 0.0,
  0.11238, 0.88762, 0.0,
  0.00401, -0.00401, 1.0,
]

const VIENOT_DEUTERANOPIA_LRGB: Matrix3x3 = [
  0.29275, 0.70725, 0.0,
  0.29275, 0.70725, 0.0,
  -0.02234, 0.02234, 1.0,
]

const BRETTEL_TRITANOPIA_PLANE_A_LRGB: Matrix3x3 = [
  1.01354, 0.14268, -0.15622,
  -0.01181, 0.87561, 0.1362,
  0.07707, 0.81208, 0.11085,
]

const BRETTEL_TRITANOPIA_PLANE_B_LRGB: Matrix3x3 = [
  0.93337, 0.19999, -0.13336,
  0.05809, 0.82565, 0.11626,
  -0.37923, 1.13825, 0.24098,
]

function applyMatrix3x3(m: Matrix3x3, r: number, g: number, b: number): [number, number, number] {
  return [
    clamp01(m[0] * r + m[1] * g + m[2] * b),
    clamp01(m[3] * r + m[4] * g + m[5] * b),
    clamp01(m[6] * r + m[7] * g + m[8] * b),
  ]
}

export function simulateCvdRgb(rgb: Pick<RgbChannels, "r" | "g" | "b">, type: CvdType): RgbChannels {
  const lr = channelToLinear(rgb.r)
  const lg = channelToLinear(rgb.g)
  const lb = channelToLinear(rgb.b)

  let outLr: number
  let outLg: number
  let outLb: number

  switch (type) {
    case "protanopia": {
      ;[outLr, outLg, outLb] = applyMatrix3x3(VIENOT_PROTANOPIA_LRGB, lr, lg, lb)
      break
    }
    case "deuteranopia": {
      ;[outLr, outLg, outLb] = applyMatrix3x3(VIENOT_DEUTERANOPIA_LRGB, lr, lg, lb)
      break
    }
    case "tritanopia": {
      const planeDot = lr * 0.34478 - lg * 0.65518
      const matrix = planeDot >= 0 ? BRETTEL_TRITANOPIA_PLANE_A_LRGB : BRETTEL_TRITANOPIA_PLANE_B_LRGB
      ;[outLr, outLg, outLb] = applyMatrix3x3(matrix, lr, lg, lb)
      break
    }
    case "achromatopsia": {
      const y = clamp01(0.2126 * lr + 0.7152 * lg + 0.0722 * lb)
      outLr = y
      outLg = y
      outLb = y
      break
    }
  }

  return {
    r: linearToChannel(outLr),
    g: linearToChannel(outLg),
    b: linearToChannel(outLb),
    alpha: 1,
  }
}

export const CVD_TYPES: readonly CvdType[] = [
  "protanopia",
  "deuteranopia",
  "tritanopia",
  "achromatopsia",
]

export function evaluateCvdSimulations(evaluation: WcagContrastEvaluation): CvdSimulationItem[] {
  return CVD_TYPES.map((type) => {
    const simFg = simulateCvdRgb(evaluation.effectiveForegroundRgb, type)
    const simBg = simulateCvdRgb(evaluation.effectiveBackgroundRgb, type)
    const ratio = contrastFromRgb(simFg, simBg)
    const levels = classifyWcagLevels(ratio)
    return {
      type,
      foregroundHex: rgbToHexString(simFg),
      backgroundHex: rgbToHexString(simBg),
      contrastRatio: ratio,
      displayRatio: formatContrastRatio(ratio),
      levels,
      grade: classifyWcagGrade(levels),
    }
  })
}

const WHITE_RGB: RgbChannels = { r: 1, g: 1, b: 1, alpha: 1 }
const BLACK_RGB: RgbChannels = { r: 0, g: 0, b: 0, alpha: 1 }

/**
 * Compute a strictly monotonically decreasing 11-stop lightness vector anchored at `anchorIndex`.
 */
function buildAnchoredLightnessRamp(anchorIndex: number, anchorL: number): number[] {
  const count = SCALE_STOPS.length
  const minGap = 0.015
  // Clamp anchorL into a range that leaves room for strictly decreasing stops on both sides.
  const minAllowed = (count - 1 - anchorIndex) * minGap
  const maxAllowed = 1 - anchorIndex * minGap
  const safeAnchorL = Math.max(minAllowed, Math.min(maxAllowed, anchorL))

  const ramp = SCALE_STOPS.map((stop) => BASE_STOP_LIGHTNESS[stop])
  ramp[anchorIndex] = safeAnchorL

  // Interpolate upper stops (0 .. anchorIndex - 1) between top target and anchor.
  if (anchorIndex > 0) {
    const topL = Math.min(0.992, Math.max(BASE_STOP_LIGHTNESS[50], safeAnchorL + anchorIndex * minGap))
    const baseSpan = BASE_STOP_LIGHTNESS[50] - BASE_STOP_LIGHTNESS[SCALE_STOPS[anchorIndex]]
    for (let i = 0; i < anchorIndex; i++) {
      const stop = SCALE_STOPS[i]
      const t = baseSpan > 1e-6 ? (BASE_STOP_LIGHTNESS[50] - BASE_STOP_LIGHTNESS[stop]) / baseSpan : i / anchorIndex
      ramp[i] = topL - t * (topL - safeAnchorL)
    }
  }

  // Interpolate lower stops (anchorIndex + 1 .. count - 1) between anchor and bottom target.
  if (anchorIndex < count - 1) {
    const bottomL = Math.max(
      0.008,
      Math.min(BASE_STOP_LIGHTNESS[950], safeAnchorL - (count - 1 - anchorIndex) * minGap),
    )
    const baseSpan = BASE_STOP_LIGHTNESS[SCALE_STOPS[anchorIndex]] - BASE_STOP_LIGHTNESS[950]
    for (let i = anchorIndex + 1; i < count; i++) {
      const stop = SCALE_STOPS[i]
      const t =
        baseSpan > 1e-6
          ? (BASE_STOP_LIGHTNESS[SCALE_STOPS[anchorIndex]] - BASE_STOP_LIGHTNESS[stop]) / baseSpan
          : (i - anchorIndex) / (count - 1 - anchorIndex)
      ramp[i] = safeAnchorL - t * (safeAnchorL - bottomL)
    }
  }

  // Final monotonic guard to ensure strict spacing even after 8-bit sRGB rounding.
  for (let i = anchorIndex - 1; i >= 0; i--) {
    if (ramp[i] <= ramp[i + 1] + minGap) {
      ramp[i] = Math.min(0.995, ramp[i + 1] + minGap)
    }
  }
  for (let i = anchorIndex + 1; i < count; i++) {
    if (ramp[i] >= ramp[i - 1] - minGap) {
      ramp[i] = Math.max(0.005, ramp[i - 1] - minGap)
    }
  }

  return ramp
}

export function generateOklchScale(
  baseColorInput: string | ParsedColor,
  options: OklchScaleOptions = {},
): OklchScaleResult {
  const source = typeof baseColorInput === "string" ? parseColorValue(baseColorInput) : baseColorInput
  const anchorInput = options.anchorInput ?? true
  const chromaRetention = Math.max(0.25, Math.min(1.5, options.chromaRetention ?? 1.0))

  const baseOklch = source.srgbOklch

  let anchorIndex = -1
  let anchoredStop: ScaleStop | null = null
  if (anchorInput) {
    let bestDist = Infinity
    SCALE_STOPS.forEach((stop, index) => {
      const dist = Math.abs(BASE_STOP_LIGHTNESS[stop] - baseOklch.l)
      if (dist < bestDist) {
        bestDist = dist
        anchorIndex = index
        anchoredStop = stop
      }
    })
  }

  const lightnessRamp =
    anchorInput && anchorIndex >= 0
      ? buildAnchoredLightnessRamp(anchorIndex, baseOklch.l)
      : SCALE_STOPS.map((stop) => BASE_STOP_LIGHTNESS[stop])

  const anchorFactor = anchoredStop ? BASE_CHROMA_FACTOR[anchoredStop] : 1
  // Normalize peak chroma relative to the anchored stop's factor so anchoring preserves saturation smoothly.
  const peakChroma = Math.min(0.37, (baseOklch.c / Math.max(0.35, anchorFactor)) * chromaRetention)

  const swatches: OklchScaleSwatch[] = SCALE_STOPS.map((stop, index) => {
    const isAnchored = anchorInput && index === anchorIndex
    const targetL = lightnessRamp[index]
    const targetC = isAnchored ? baseOklch.c : Math.max(0, peakChroma * BASE_CHROMA_FACTOR[stop])

    let quantizedRgb: RgbChannels
    if (isAnchored && Math.abs(targetL - baseOklch.l) < 1e-4) {
      // Exact brand color preserved when anchored cleanly.
      quantizedRgb = quantize8BitRgb({ ...source.rgb, alpha: 1 })
    } else {
      quantizedRgb = oklchLightnessToQuantizedRgb(targetL, targetC, baseOklch.h, 1)
    }

    const srgbColor: Rgb = {
      mode: "rgb",
      r: quantizedRgb.r,
      g: quantizedRgb.g,
      b: quantizedRgb.b,
    }
    const finalOklch = extractOklch(srgbColor)
    const hex = rgbToHexString(quantizedRgb)
    const contrastOnWhite = contrastFromRgb(quantizedRgb, WHITE_RGB)
    const contrastOnBlack = contrastFromRgb(quantizedRgb, BLACK_RGB)

    return {
      stop,
      hex,
      rgb255: {
        r: Math.round(quantizedRgb.r * 255),
        g: Math.round(quantizedRgb.g * 255),
        b: Math.round(quantizedRgb.b * 255),
      },
      oklch: finalOklch,
      cssOklch: formatOklchCss(finalOklch, 1),
      isAnchored,
      inSrgb: isWithinUnitCube(toRgb(srgbColor)),
      contrastOnWhite,
      contrastOnBlack,
      wcagOnWhite: classifyWcagLevels(contrastOnWhite),
      wcagOnBlack: classifyWcagLevels(contrastOnBlack),
      bestTextHex: contrastOnWhite >= contrastOnBlack ? "#ffffff" : "#000000",
    }
  })

  return {
    source,
    anchoredStop,
    swatches,
  }
}

export function buildAccessiblePairingsMatrix(swatches: readonly OklchScaleSwatch[]): AccessiblePairingsMatrix {
  let aaCount = 0
  let aaaCount = 0
  let aaLargeCount = 0

  const rows: PairingMatrixCell[][] = swatches.map((bg) => {
    const bgRgb = { r: bg.rgb255.r / 255, g: bg.rgb255.g / 255, b: bg.rgb255.b / 255 }
    return swatches.map((fg) => {
      const fgRgb = { r: fg.rgb255.r / 255, g: fg.rgb255.g / 255, b: fg.rgb255.b / 255 }
      const ratio = fg.stop === bg.stop ? 1 : contrastFromRgb(fgRgb, bgRgb)
      const levels = classifyWcagLevels(ratio)
      const grade = classifyWcagGrade(levels)
      if (fg.stop !== bg.stop) {
        if (levels.aaaNormal) aaaCount += 1
        if (levels.aaNormal) aaCount += 1
        if (levels.aaLarge) aaLargeCount += 1
      }
      return {
        fgStop: fg.stop,
        bgStop: bg.stop,
        contrastRatio: ratio,
        displayRatio: formatContrastRatio(ratio),
        grade,
        passesAa: levels.aaNormal,
        passesAaa: levels.aaaNormal,
      }
    })
  })

  return {
    stops: SCALE_STOPS,
    rows,
    aaCount,
    aaaCount,
    aaLargeCount,
  }
}

/**
 * Sanitize user-entered palette token name into a safe CSS custom property / JS key slug.
 */
export function sanitizeTokenName(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)

  if (!cleaned) return "brand"
  return /^[0-9]/.test(cleaned) ? `c-${cleaned}` : cleaned
}

export function exportTailwindV4(swatches: readonly OklchScaleSwatch[], rawName: string): string {
  const name = sanitizeTokenName(rawName)
  const lines = swatches.map((swatch) => `  --color-${name}-${swatch.stop}: ${swatch.cssOklch};`)
  return `@theme {\n${lines.join("\n")}\n}`
}

export function exportTailwindV3(swatches: readonly OklchScaleSwatch[], rawName: string): string {
  const name = sanitizeTokenName(rawName)
  const entries = swatches.map((swatch) => `        ${swatch.stop}: "${swatch.hex}",`)
  return [
    "// tailwind.config.js",
    "module.exports = {",
    "  theme: {",
    "    extend: {",
    "      colors: {",
    `        "${name}": {`,
    ...entries,
    "        },",
    "      },",
    "    },",
    "  },",
    "}",
  ].join("\n")
}

export function exportCssVariables(
  swatches: readonly OklchScaleSwatch[],
  rawName: string,
  format: "oklch" | "hex" = "oklch",
): string {
  const name = sanitizeTokenName(rawName)
  const lines = swatches.map((swatch) => {
    const value = format === "oklch" ? swatch.cssOklch : swatch.hex
    return `  --${name}-${swatch.stop}: ${value};`
  })
  return `:root {\n${lines.join("\n")}\n}`
}

export function exportDesignTokensJson(swatches: readonly OklchScaleSwatch[], rawName: string): string {
  const name = sanitizeTokenName(rawName)
  const tokenGroup: Record<string, unknown> = {
    $type: "color",
  }
  for (const swatch of swatches) {
    tokenGroup[String(swatch.stop)] = {
      $value: swatch.hex,
      $extensions: {
        oklch: swatch.cssOklch,
        contrastOnWhite: Number(formatContrastRatio(swatch.contrastOnWhite)),
        contrastOnBlack: Number(formatContrastRatio(swatch.contrastOnBlack)),
      },
    }
  }
  return JSON.stringify({ [name]: tokenGroup }, null, 2)
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

/**
 * Deterministic vector SVG swatch card with XML-escaped labels.
 */
export function exportPaletteSvg(swatches: readonly OklchScaleSwatch[], rawName: string): string {
  const safeSlug = sanitizeTokenName(rawName)
  const titleText = escapeXml(safeSlug)
  const colWidth = 104
  const gap = 8
  const padX = 24
  const padY = 24
  const headerH = 44
  const swatchH = 148
  const width = padX * 2 + swatches.length * colWidth + (swatches.length - 1) * gap
  const height = padY * 2 + headerH + swatchH

  const cards = swatches
    .map((swatch, index) => {
      const x = padX + index * (colWidth + gap)
      const y = padY + headerH
      const textFill = swatch.bestTextHex
      const hexLabel = escapeXml(swatch.hex.toUpperCase())
      const oklchCompact = escapeXml(
        `L${swatch.oklch.l.toFixed(2)} C${swatch.oklch.c.toFixed(2)}`,
      )
      const ratioLabel = escapeXml(
        `${swatch.bestTextHex === "#ffffff" ? "W" : "B"} ${formatContrastRatio(
          Math.max(swatch.contrastOnWhite, swatch.contrastOnBlack),
        )}:1`,
      )
      const badge = swatch.wcagOnWhite.aaaNormal || swatch.wcagOnBlack.aaaNormal
        ? "AAA"
        : swatch.wcagOnWhite.aaNormal || swatch.wcagOnBlack.aaNormal
          ? "AA"
          : "LG"
      return [
        `  <g transform="translate(${x}, ${y})">`,
        `    <rect width="${colWidth}" height="${swatchH}" rx="12" fill="${escapeXml(swatch.hex)}" stroke="#000000" stroke-opacity="0.08" />`,
        `    <text x="10" y="26" fill="${textFill}" font-family="ui-sans-serif, system-ui, sans-serif" font-size="14" font-weight="700">${swatch.stop}</text>`,
        `    <text x="${colWidth - 10}" y="26" text-anchor="end" fill="${textFill}" fill-opacity="0.88" font-family="ui-monospace, monospace" font-size="10" font-weight="600">${badge}</text>`,
        `    <text x="10" y="96" fill="${textFill}" font-family="ui-monospace, monospace" font-size="11" font-weight="600">${hexLabel}</text>`,
        `    <text x="10" y="114" fill="${textFill}" fill-opacity="0.85" font-family="ui-monospace, monospace" font-size="9.5">${oklchCompact}</text>`,
        `    <text x="10" y="132" fill="${textFill}" fill-opacity="0.8" font-family="ui-monospace, monospace" font-size="9.5">${ratioLabel}</text>`,
        `  </g>`,
      ].join("\n")
    })
    .join("\n")

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${titleText} OKLCH palette">`,
    `  <rect width="${width}" height="${height}" rx="18" fill="#ffffff" />`,
    `  <text x="${padX}" y="${padY + 22}" fill="#111827" font-family="ui-sans-serif, system-ui, sans-serif" font-size="18" font-weight="700">${titleText} · OKLCH 50–950</text>`,
    `  <text x="${width - padX}" y="${padY + 22}" text-anchor="end" fill="#6b7280" font-family="ui-monospace, monospace" font-size="11">WCAG 2.1 · sRGB gamut mapped</text>`,
    cards,
    `</svg>`,
  ].join("\n")
}

// Re-export linear RGB helper for tests or advanced diagnostics
export function toLinearRgb(color: Color): { r: number; g: number; b: number } {
  const lrgb = toLrgb(color)
  return {
    r: clamp01(lrgb?.r ?? 0),
    g: clamp01(lrgb?.g ?? 0),
    b: clamp01(lrgb?.b ?? 0),
  }
}
