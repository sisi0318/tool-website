import { gzipSync } from "fflate"
import type { Config, PluginConfig, PresetDefaultOverrides } from "svgo/browser"

export const SVG_OPTIMIZER_WORKER_ERR_PREFIX = "SVG_OPT_ERR::"

export const SVG_OPTIMIZER_LIMITS = {
  maxInputBytes: 5 * 1024 * 1024,
  timeoutMs: 30_000,
  minFloatPrecision: 0,
  maxFloatPrecision: 8,
  minRasterEdge: 1,
  maxRasterEdge: 8192,
  maxRasterPixels: 24_000_000,
  maxComponentNameLength: 64,
} as const

export type SvgOptimizerErrorCode =
  | "emptyInput"
  | "inputTooLarge"
  | "invalidSvg"
  | "invalidComponentName"
  | "invalidDimensions"
  | "rasterTooLarge"
  | "rasterFailed"
  | "canvasUnavailable"
  | "cancelled"
  | "timeout"
  | "workerFailed"
  | "invalidDataUrl"
  | "unsupportedFile"

export class SvgOptimizerError extends Error {
  constructor(
    public readonly code: SvgOptimizerErrorCode,
    public readonly detail = "",
  ) {
    super([code, detail].filter(Boolean).join(": "))
    this.name = "SvgOptimizerError"
  }
}

export type SvgOptimizePreset = "balanced" | "aggressive" | "icon"

export type SvgPluginToggleKey =
  | "removeDoctype"
  | "removeXMLProcInst"
  | "removeComments"
  | "removeMetadata"
  | "removeEditorsNSData"
  | "cleanupAttrs"
  | "cleanupIds"
  | "removeViewBox"
  | "removeDimensions"
  | "convertColors"
  | "convertPathData"
  | "mergePaths"
  | "collapseGroups"
  | "sortAttrs"
  | "removeUselessDefs"
  | "cleanupNumericValues"

export const SVG_PLUGIN_TOGGLE_KEYS: readonly SvgPluginToggleKey[] = [
  "removeDoctype",
  "removeXMLProcInst",
  "removeComments",
  "removeMetadata",
  "removeEditorsNSData",
  "cleanupAttrs",
  "cleanupIds",
  "removeViewBox",
  "removeDimensions",
  "convertColors",
  "convertPathData",
  "mergePaths",
  "collapseGroups",
  "sortAttrs",
  "removeUselessDefs",
  "cleanupNumericValues",
] as const

export interface SvgOptimizeOptions {
  floatPrecision: number
  multipass: boolean
  pretty: boolean
  removeDoctype: boolean
  removeXMLProcInst: boolean
  removeComments: boolean
  removeMetadata: boolean
  removeEditorsNSData: boolean
  cleanupAttrs: boolean
  cleanupIds: boolean
  /** Default false: keeps responsive scaling intact unless explicitly enabled. */
  removeViewBox: boolean
  removeDimensions: boolean
  convertColors: boolean
  convertPathData: boolean
  mergePaths: boolean
  collapseGroups: boolean
  sortAttrs: boolean
  removeUselessDefs: boolean
  cleanupNumericValues: boolean
}

export const DEFAULT_SVG_OPTIMIZE_OPTIONS: SvgOptimizeOptions = {
  floatPrecision: 3,
  multipass: true,
  pretty: false,
  removeDoctype: true,
  removeXMLProcInst: true,
  removeComments: true,
  removeMetadata: true,
  removeEditorsNSData: true,
  cleanupAttrs: true,
  cleanupIds: true,
  removeViewBox: false,
  removeDimensions: false,
  convertColors: true,
  convertPathData: true,
  mergePaths: true,
  collapseGroups: true,
  sortAttrs: true,
  removeUselessDefs: true,
  cleanupNumericValues: true,
}

export const SVG_OPTIMIZE_PRESETS: Record<SvgOptimizePreset, SvgOptimizeOptions> = {
  balanced: { ...DEFAULT_SVG_OPTIMIZE_OPTIONS },
  aggressive: {
    ...DEFAULT_SVG_OPTIMIZE_OPTIONS,
    floatPrecision: 1,
    multipass: true,
    pretty: false,
    removeViewBox: false,
    removeDimensions: true,
  },
  icon: {
    ...DEFAULT_SVG_OPTIMIZE_OPTIONS,
    floatPrecision: 2,
    multipass: true,
    pretty: true,
    cleanupIds: false,
    removeViewBox: false,
    removeDimensions: true,
    sortAttrs: true,
  },
}

export interface SvgSizeMetrics {
  originalBytes: number
  optimizedBytes: number
  savedBytes: number
  savedPercent: number
  originalGzipBytes: number
  optimizedGzipBytes: number
  gzipSavedBytes: number
  gzipSavedPercent: number
}

export interface SvgDimensionInfo {
  width: number
  height: number
  viewBox: string | null
  hasExplicitDimensions: boolean
  source: "attributes" | "viewBox" | "fallback"
}

export interface SvgOptimizeResult {
  optimizedSvg: string
  metrics: SvgSizeMetrics
  dimensions: SvgDimensionInfo
  elapsedMs: number
}

export type ComponentFramework = "react" | "vue"

export interface SvgComponentOptions {
  framework: ComponentFramework
  componentName: string
  typescript: boolean
  replaceColorsWithCurrentColor: boolean
  removeDimensions: boolean
  spreadProps: boolean
}

export const DEFAULT_SVG_COMPONENT_OPTIONS: SvgComponentOptions = {
  framework: "react",
  componentName: "SvgIcon",
  typescript: true,
  replaceColorsWithCurrentColor: false,
  removeDimensions: false,
  spreadProps: true,
}

export interface SvgDataUriResult {
  compactDataUri: string
  cssBackgroundImage: string
  base64DataUri: string
  compactBytes: number
  base64Bytes: number
}

export type SvgSampleId = "icon" | "illustration" | "badge"

export const SVG_SAMPLES: Record<SvgSampleId, { filename: string; componentName: string; svg: string }> = {
  icon: {
    filename: "cloud-rocket-icon.svg",
    componentName: "CloudRocketIcon",
    svg: `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<!-- Created with Vector Studio Pro 2026 (https://example.invalid/editor) -->
<!-- Layer: AppIcon / Exported at 2x with verbose precision -->
<svg
  xmlns="http://www.w3.org/2000/svg"
  xmlns:xlink="http://www.w3.org/1999/xlink"
  xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"
  xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"
  version="1.1"
  id="Layer_1_Main_Canvas"
  width="128.00000px"
  height="128.00000px"
  viewBox="0 0 128 128"
  inkscape:version="1.4.0"
  sodipodi:docname="cloud-rocket-icon.svg"
>
  <metadata id="editor-metadata-block">
    <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
      <rdf:Description rdf:about="">
        <dc:title xmlns:dc="http://purl.org/dc/elements/1.1/">Cloud Rocket Icon</dc:title>
        <dc:creator xmlns:dc="http://purl.org/dc/elements/1.1/">Design Team Export</dc:creator>
      </rdf:Description>
    </rdf:RDF>
  </metadata>
  <defs id="shared-defs">
    <linearGradient id="unused-gradient-backup" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#ff0000" />
      <stop offset="100%" stop-color="#0000ff" />
    </linearGradient>
    <linearGradient id="bgGradientPrimary" x1="0.0000%" y1="0.0000%" x2="100.0000%" y2="100.0000%">
      <stop offset="0.0000%" stop-color="rgb(74, 129, 53)" stop-opacity="1.0000" />
      <stop offset="100.0000%" stop-color="rgb(41, 84, 30)" stop-opacity="1.0000" />
    </linearGradient>
    <linearGradient id="flameAccent" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#ffdd66" />
      <stop offset="100%" stop-color="#ff7733" />
    </linearGradient>
  </defs>
  <g id="empty-guide-layer" inkscape:groupmode="layer" inkscape:label="Guides"></g>
  <g id="outer-container-group">
    <g id="redundant-wrapper-group">
      <rect
        id="bg-tile"
        x="8.000000"
        y="8.000000"
        width="112.000000"
        height="112.000000"
        rx="28.000000"
        ry="28.000000"
        fill="url(#bgGradientPrimary)"
      />
    </g>
    <g id="rocket-body-layer" inkscape:label="Rocket">
      <path
        id="rocket-hull"
        fill="#ffffff"
        fill-rule="evenodd"
        d="M 64.000001,24.000002 C 77.254834,32.123456 84.500001,49.876543 84.500001,67.000001 L 84.500001,79.500002 L 73.250001,86.000001 L 54.750001,86.000001 L 43.500001,79.500002 L 43.500001,67.000001 C 43.500001,49.876543 50.745166,32.123456 64.000001,24.000002 Z"
      />
      <circle
        id="rocket-window"
        cx="64.000000"
        cy="56.000000"
        r="10.500000"
        fill="rgb(46, 94, 34)"
        stroke="#d8f0c8"
        stroke-width="3.000000"
      />
      <path
        id="left-fin"
        fill="#cde8be"
        d="M 43.500000,66.000000 L 30.000000,78.500000 L 34.000000,88.000000 L 46.500000,81.000000 Z"
      />
      <path
        id="right-fin"
        fill="#cde8be"
        d="M 84.500000,66.000000 L 98.000000,78.500000 L 94.000000,88.000000 L 81.500000,81.000000 Z"
      />
      <path
        id="exhaust-flame"
        fill="url(#flameAccent)"
        d="M 56.000000,88.000000 C 56.000000,97.500000 60.500000,104.500000 64.000000,108.000000 C 67.500000,104.500000 72.000000,97.500000 72.000000,88.000000 Z"
      />
    </g>
  </g>
</svg>`,
  },
  illustration: {
    filename: "mountain-sunrise-card.svg",
    componentName: "MountainSunriseCard",
    svg: `<?xml version="1.0" encoding="utf-8"?>
<!-- Generator: Illustration Exporter 4.2.1, SVG Export Plug-In -->
<svg
  xmlns="http://www.w3.org/2000/svg"
  xmlns:serif="http://www.serif.com/"
  width="320.000px"
  height="200.000px"
  viewBox="0 0 320 200"
>
  <metadata>
    <description>Sunrise landscape illustration with redundant editor groups and long coordinates.</description>
  </metadata>
  <defs>
    <linearGradient id="skyGradientLongName" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#f6efe2" />
      <stop offset="60%" stop-color="#dfecd3" />
      <stop offset="100%" stop-color="#b7d5a3" />
    </linearGradient>
    <clipPath id="cardRoundedClip">
      <rect x="0.00000" y="0.00000" width="320.00000" height="200.00000" rx="20.00000" ry="20.00000" />
    </clipPath>
    <linearGradient id="deadUnusedDef" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#111111" />
      <stop offset="100%" stop-color="#eeeeee" />
    </linearGradient>
  </defs>
  <g clip-path="url(#cardRoundedClip)" serif:id="ArtboardRoot">
    <g>
      <rect x="0.0000" y="0.0000" width="320.0000" height="200.0000" fill="url(#skyGradientLongName)" />
    </g>
    <!-- Sun -->
    <g transform="translate(0, 0)">
      <circle cx="236.00000" cy="58.00000" r="24.00000" fill="rgb(245, 176, 65)" />
      <circle cx="236.00000" cy="58.00000" r="34.00000" fill="rgb(245, 176, 65)" fill-opacity="0.22000" />
    </g>
    <!-- Distant hills -->
    <path
      fill="#7ea96a"
      d="M -4.00000,152.00000 L 58.12345,94.54321 L 124.87654,136.11111 L 194.23456,82.65432 L 266.77777,128.33333 L 324.00000,98.00000 L 324.00000,204.00000 L -4.00000,204.00000 Z"
    />
    <!-- Foreground mountain ridge -->
    <path
      fill="#3d6b2e"
      d="M -4.00000,174.00000 L 82.44444,114.22222 L 154.66666,158.88888 L 228.11111,106.44444 L 324.00000,164.00000 L 324.00000,204.00000 L -4.00000,204.00000 Z"
    />
    <!-- Cloud strokes -->
    <path
      fill="none"
      stroke="#ffffff"
      stroke-width="4.00000"
      stroke-linecap="round"
      stroke-linejoin="round"
      d="M 38.00000,56.00000 L 86.00000,56.00000"
    />
    <path
      fill="none"
      stroke="#ffffff"
      stroke-width="4.00000"
      stroke-linecap="round"
      stroke-linejoin="round"
      d="M 52.00000,68.00000 L 108.00000,68.00000"
    />
  </g>
</svg>`,
  },
  badge: {
    filename: "shield-check-icon.svg",
    componentName: "ShieldCheckIcon",
    svg: `<!-- Monochrome UI icon with inline style and SVG attributes for JSX/Vue testing -->
<svg
  xmlns="http://www.w3.org/2000/svg"
  width="64"
  height="64"
  viewBox="0 0 24 24"
  fill="none"
  class="ui-shield-icon"
  aria-label="Verified shield"
  data-testid="shield-icon"
>
  <g id="shield-wrapper">
    <path
      d="M12.0000 2.5000 L4.0000 6.0000 V11.5000 C4.0000 16.4500 7.4100 20.9800 12.0000 22.0000 C16.5900 20.9800 20.0000 16.4500 20.0000 11.5000 V6.0000 L12.0000 2.5000 Z"
      stroke="#2f5f24"
      stroke-width="1.7500"
      stroke-linecap="round"
      stroke-linejoin="round"
      fill="#2f5f24"
      fill-opacity="0.12"
      fill-rule="evenodd"
    />
    <path
      d="M8.7500 12.2500 L11.0000 14.5000 L15.5000 9.7500"
      style="stroke: #2f5f24; stroke-width: 2px; stroke-linecap: round; stroke-linejoin: round; fill: none;"
    />
  </g>
</svg>`,
  },
}

// ============================================================================
// Validation & Options Normalization
// ============================================================================

const utf8Encoder = new TextEncoder()

export function getUtf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength
}

function stripLeadingXmlProlog(raw: string): string {
  let cursor = raw.replace(/^\uFEFF/, "").trimStart()
  let progressed = true
  while (progressed) {
    progressed = false
    const xmlDecl = cursor.match(/^<\?xml[\s\S]*?\?>\s*/i)
    if (xmlDecl) {
      cursor = cursor.slice(xmlDecl[0].length)
      progressed = true
      continue
    }
    const pi = cursor.match(/^<\?[a-zA-Z_][\w:.-]*[\s\S]*?\?>\s*/)
    if (pi) {
      cursor = cursor.slice(pi[0].length)
      progressed = true
      continue
    }
    const doctype = cursor.match(/^<!DOCTYPE[\s\S]*?>\s*/i)
    if (doctype) {
      cursor = cursor.slice(doctype[0].length)
      progressed = true
      continue
    }
    const comment = cursor.match(/^<!--[\s\S]*?-->\s*/)
    if (comment) {
      cursor = cursor.slice(comment[0].length)
      progressed = true
    }
  }
  return cursor
}

export function validateSvgInput(raw: string): string {
  if (typeof raw !== "string") {
    throw new SvgOptimizerError("invalidSvg")
  }
  const trimmed = raw.replace(/^\uFEFF/, "").trim()
  if (!trimmed) {
    throw new SvgOptimizerError("emptyInput")
  }
  const bytes = getUtf8ByteLength(trimmed)
  if (bytes > SVG_OPTIMIZER_LIMITS.maxInputBytes) {
    throw new SvgOptimizerError(
      "inputTooLarge",
      `${bytes} > ${SVG_OPTIMIZER_LIMITS.maxInputBytes}`,
    )
  }
  const stripped = stripLeadingXmlProlog(trimmed)
  if (!/^<svg(?=[\s>/])/i.test(stripped)) {
    throw new SvgOptimizerError("invalidSvg", "Root element must be <svg>")
  }
  const hasClosing = /<\/svg\s*>/i.test(stripped) || /^<svg\b[^>]*\/\s*>/i.test(stripped)
  if (!hasClosing) {
    throw new SvgOptimizerError("invalidSvg", "Unclosed <svg> element")
  }
  return trimmed
}

export function normalizeSvgOptimizeOptions(
  input: Partial<SvgOptimizeOptions> = {},
): SvgOptimizeOptions {
  const merged = { ...DEFAULT_SVG_OPTIMIZE_OPTIONS, ...input }
  const rawPrecision = Number(merged.floatPrecision)
  const floatPrecision = Number.isFinite(rawPrecision)
    ? Math.max(
        SVG_OPTIMIZER_LIMITS.minFloatPrecision,
        Math.min(SVG_OPTIMIZER_LIMITS.maxFloatPrecision, Math.round(rawPrecision)),
      )
    : DEFAULT_SVG_OPTIMIZE_OPTIONS.floatPrecision

  return {
    floatPrecision,
    multipass: Boolean(merged.multipass),
    pretty: Boolean(merged.pretty),
    removeDoctype: Boolean(merged.removeDoctype),
    removeXMLProcInst: Boolean(merged.removeXMLProcInst),
    removeComments: Boolean(merged.removeComments),
    removeMetadata: Boolean(merged.removeMetadata),
    removeEditorsNSData: Boolean(merged.removeEditorsNSData),
    cleanupAttrs: Boolean(merged.cleanupAttrs),
    cleanupIds: Boolean(merged.cleanupIds),
    removeViewBox: Boolean(merged.removeViewBox),
    removeDimensions: Boolean(merged.removeDimensions),
    convertColors: Boolean(merged.convertColors),
    convertPathData: Boolean(merged.convertPathData),
    mergePaths: Boolean(merged.mergePaths),
    collapseGroups: Boolean(merged.collapseGroups),
    sortAttrs: Boolean(merged.sortAttrs),
    removeUselessDefs: Boolean(merged.removeUselessDefs),
    cleanupNumericValues: Boolean(merged.cleanupNumericValues),
  }
}

export function buildSvgoConfig(rawOptions: Partial<SvgOptimizeOptions> = {}): Config {
  const options = normalizeSvgOptimizeOptions(rawOptions)
  const overrides: PresetDefaultOverrides = {}

  if (!options.removeDoctype) overrides.removeDoctype = false
  if (!options.removeXMLProcInst) overrides.removeXMLProcInst = false
  if (!options.removeComments) overrides.removeComments = false
  if (!options.removeMetadata) overrides.removeMetadata = false
  if (!options.removeEditorsNSData) overrides.removeEditorsNSData = false
  if (!options.cleanupAttrs) overrides.cleanupAttrs = false
  if (!options.cleanupIds) overrides.cleanupIds = false
  if (!options.convertColors) overrides.convertColors = false
  if (!options.convertPathData) overrides.convertPathData = false
  if (!options.mergePaths) overrides.mergePaths = false
  if (!options.collapseGroups) overrides.collapseGroups = false
  if (!options.sortAttrs) overrides.sortAttrs = false
  if (!options.removeUselessDefs) overrides.removeUselessDefs = false
  if (!options.cleanupNumericValues) overrides.cleanupNumericValues = false

  const plugins: PluginConfig[] = [
    {
      name: "preset-default",
      params: {
        floatPrecision: options.floatPrecision,
        overrides,
      },
    },
  ]

  // In SVGO v4, removeViewBox and removeDimensions are standalone builtin plugins (not inside preset-default).
  if (options.removeDimensions) {
    plugins.push("removeDimensions")
  }
  if (options.removeViewBox) {
    plugins.push("removeViewBox")
  }

  return {
    multipass: options.multipass,
    floatPrecision: options.floatPrecision,
    plugins,
    js2svg: {
      pretty: options.pretty,
      indent: 2,
    },
  }
}

// ============================================================================
// Size & Real Gzip Metrics (via fflate gzipSync)
// ============================================================================

export function computeSvgSizeMetrics(
  originalSvg: string,
  optimizedSvg: string,
): SvgSizeMetrics {
  const origBytes = utf8Encoder.encode(originalSvg)
  const optBytes = utf8Encoder.encode(optimizedSvg)
  const origGzip = gzipSync(origBytes, { level: 6 })
  const optGzip = gzipSync(optBytes, { level: 6 })

  const originalBytes = origBytes.byteLength
  const optimizedBytes = optBytes.byteLength
  const savedBytes = originalBytes - optimizedBytes
  const savedPercent =
    originalBytes > 0 ? Number(((savedBytes / originalBytes) * 100).toFixed(1)) : 0

  const originalGzipBytes = origGzip.byteLength
  const optimizedGzipBytes = optGzip.byteLength
  const gzipSavedBytes = originalGzipBytes - optimizedGzipBytes
  const gzipSavedPercent =
    originalGzipBytes > 0
      ? Number(((gzipSavedBytes / originalGzipBytes) * 100).toFixed(1))
      : 0

  return {
    originalBytes,
    optimizedBytes,
    savedBytes,
    savedPercent,
    originalGzipBytes,
    optimizedGzipBytes,
    gzipSavedBytes,
    gzipSavedPercent,
  }
}

// ============================================================================
// SVG Dimension Inspection & Rasterization Preparation
// ============================================================================

function parseSvgLengthPx(rawValue: string | undefined): number | null {
  if (!rawValue) return null
  const trimmed = rawValue.trim()
  if (!trimmed || trimmed.endsWith("%")) return null
  const match = trimmed.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(px|pt|pc|mm|cm|in)?$/i)
  if (!match) return null
  const num = Number.parseFloat(match[1])
  if (!Number.isFinite(num) || num <= 0) return null
  const unit = (match[2] ?? "px").toLowerCase()
  switch (unit) {
    case "px":
      return num
    case "pt":
      return (num * 96) / 72
    case "pc":
      return num * 16
    case "in":
      return num * 96
    case "cm":
      return (num * 96) / 2.54
    case "mm":
      return (num * 96) / 25.4
    default:
      return num
  }
}

function parseViewBoxDims(rawViewBox: string | undefined): { width: number; height: number } | null {
  if (!rawViewBox) return null
  const parts = rawViewBox
    .trim()
    .split(/[\s,]+/)
    .map((part) => Number.parseFloat(part))
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null
  const width = parts[2]
  const height = parts[3]
  if (width <= 0 || height <= 0) return null
  return { width, height }
}

function findRootSvgOpeningTag(svg: string): { start: number; end: number; tag: string } | null {
  let i = 0
  const len = svg.length

  // Strip BOM and skip leading whitespace, XML/PI declarations, DOCTYPE, and comments
  if (svg.charCodeAt(0) === 0xfeff) i = 1
  let progressed = true
  while (progressed && i < len) {
    progressed = false
    while (i < len && /\s/.test(svg[i])) {
      i++
      progressed = true
    }
    if (svg.startsWith("<?", i)) {
      const end = svg.indexOf("?>", i + 2)
      if (end === -1) return null
      i = end + 2
      progressed = true
      continue
    }
    if (/^<!DOCTYPE\b/i.test(svg.slice(i, i + 10))) {
      const end = svg.indexOf(">", i + 9)
      if (end === -1) return null
      i = end + 1
      progressed = true
      continue
    }
    if (svg.startsWith("<!--", i)) {
      const end = svg.indexOf("-->", i + 4)
      if (end === -1) return null
      i = end + 3
      progressed = true
    }
  }

  if (!/^<svg(?=[\s>/])/i.test(svg.slice(i, i + 5))) {
    return null
  }

  const start = i
  i += 4
  let quote: string | null = null
  while (i < len) {
    const ch = svg[i]
    if (quote) {
      if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === ">") {
      return { start, end: i + 1, tag: svg.slice(start, i + 1) }
    }
    i++
  }
  return null
}

function extractOpeningSvgTag(svg: string): string | null {
  return findRootSvgOpeningTag(svg)?.tag ?? null
}

function readTagAttribute(tag: string, name: string): string | undefined {
  const regex = new RegExp(`(?:^|[\\s/])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i")
  const match = tag.match(regex)
  if (!match) return undefined
  return match[1] ?? match[2]
}

export function inspectSvgDimensions(svg: string): SvgDimensionInfo {
  const openTag = extractOpeningSvgTag(svg)
  if (!openTag) {
    return { width: 300, height: 150, viewBox: null, hasExplicitDimensions: false, source: "fallback" }
  }

  const rawWidth = readTagAttribute(openTag, "width")
  const rawHeight = readTagAttribute(openTag, "height")
  const rawViewBox = readTagAttribute(openTag, "viewBox")

  const attrWidth = parseSvgLengthPx(rawWidth)
  const attrHeight = parseSvgLengthPx(rawHeight)
  const vb = parseViewBoxDims(rawViewBox)

  if (attrWidth && attrHeight) {
    return {
      width: Math.max(1, Math.round(attrWidth)),
      height: Math.max(1, Math.round(attrHeight)),
      viewBox: rawViewBox?.trim() || null,
      hasExplicitDimensions: true,
      source: "attributes",
    }
  }

  if (vb) {
    if (attrWidth && !attrHeight) {
      return {
        width: Math.max(1, Math.round(attrWidth)),
        height: Math.max(1, Math.round((attrWidth * vb.height) / vb.width)),
        viewBox: rawViewBox!.trim(),
        hasExplicitDimensions: false,
        source: "viewBox",
      }
    }
    if (!attrWidth && attrHeight) {
      return {
        width: Math.max(1, Math.round((attrHeight * vb.width) / vb.height)),
        height: Math.max(1, Math.round(attrHeight)),
        viewBox: rawViewBox!.trim(),
        hasExplicitDimensions: false,
        source: "viewBox",
      }
    }
    return {
      width: Math.max(1, Math.round(vb.width)),
      height: Math.max(1, Math.round(vb.height)),
      viewBox: rawViewBox!.trim(),
      hasExplicitDimensions: false,
      source: "viewBox",
    }
  }

  if (attrWidth || attrHeight) {
    const edge = Math.max(1, Math.round(attrWidth ?? attrHeight ?? 300))
    return {
      width: edge,
      height: edge,
      viewBox: null,
      hasExplicitDimensions: true,
      source: "attributes",
    }
  }

  return { width: 300, height: 150, viewBox: null, hasExplicitDimensions: false, source: "fallback" }
}

export function validateRasterDimensions(width: number, height: number): { width: number; height: number } {
  const w = Math.round(Number(width))
  const h = Math.round(Number(height))
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < SVG_OPTIMIZER_LIMITS.minRasterEdge || h < SVG_OPTIMIZER_LIMITS.minRasterEdge) {
    throw new SvgOptimizerError("invalidDimensions", `${width}x${height}`)
  }
  if (
    w > SVG_OPTIMIZER_LIMITS.maxRasterEdge ||
    h > SVG_OPTIMIZER_LIMITS.maxRasterEdge ||
    w * h > SVG_OPTIMIZER_LIMITS.maxRasterPixels
  ) {
    throw new SvgOptimizerError("rasterTooLarge", `${w}x${h}`)
  }
  return { width: w, height: h }
}

/**
 * Ensures the sanitized SVG has xmlns, viewBox (synthesized when scaling explicit-dimension SVGs),
 * and explicit pixel width/height attributes for crisp Canvas rasterization and Blob <img> preview.
 */
export function prepareSvgForRasterization(
  sanitizedSvg: string,
  targetWidth: number,
  targetHeight: number,
): string {
  const { width, height } = validateRasterDimensions(targetWidth, targetHeight)
  const dims = inspectSvgDimensions(sanitizedSvg)

  const found = findRootSvgOpeningTag(sanitizedSvg)
  if (!found) {
    throw new SvgOptimizerError("invalidSvg")
  }
  const originalTag = found.tag
  const selfClosing = /\/\s*>$/.test(originalTag)
  let body = originalTag
    .replace(/^<svg\b/i, "")
    .replace(/\/?\s*>$/, "")

  // Strip existing width/height so we inject crisp target pixel dimensions.
  body = body
    .replace(/\s+width\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
    .replace(/\s+height\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")

  if (!/\sxmlns\s*=/i.test(body)) {
    body += ' xmlns="http://www.w3.org/2000/svg"'
  }
  if (!/\sviewBox\s*=/i.test(body)) {
    body += ` viewBox="0 0 ${dims.width} ${dims.height}"`
  }

  const rebuiltTag = `<svg${body} width="${width}" height="${height}"${selfClosing ? " />" : ">"}`
  return sanitizedSvg.slice(0, found.start) + rebuiltTag + sanitizedSvg.slice(found.end)
}

// ============================================================================
// Compact Data URI, CSS background-image, and Base64 Codec
// ============================================================================

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, "")
  const binary = atob(clean)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

/**
 * Generates compact percent-encoded Data URI (much smaller than Base64),
 * ready-to-paste CSS background-image rule, and UTF-8 safe Base64 Data URI.
 */
export function encodeSvgDataUri(rawSvg: string): SvgDataUriResult {
  const svg = validateSvgInput(rawSvg)

  // Ensure xmlns exists on the actual root <svg> tag so standalone Data URIs render in CSS/<img>.
  let normalized = svg
  const rootTag = findRootSvgOpeningTag(normalized)
  if (rootTag && !/\sxmlns\s*=/i.test(rootTag.tag)) {
    const injected = rootTag.tag.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"')
    normalized = normalized.slice(0, rootTag.start) + injected + normalized.slice(rootTag.end)
  }

  // Collapse inter-tag newlines/whitespace gently and switch double quotes to single where safe.
  const collapsed = normalized
    .replace(/\r\n?/g, "\n")
    .replace(/>\s+</g, "><")
    .replace(/\s{2,}/g, " ")
    .trim()

  const withSingleQuotes = collapsed.includes("'")
    ? collapsed
    : collapsed.replace(/"/g, "'")

  const encoded = withSingleQuotes.replace(
    /[\t\n\f\r "#%<>?\\^`{|}]/g,
    (ch) => {
      if (ch === " ") return " "
      return `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`
    },
  )

  const compactDataUri = `data:image/svg+xml,${encoded}`
  const cssSafeUri = compactDataUri.replace(/"/g, "%22")
  const cssBackgroundImage = `background-image: url("${cssSafeUri}");`
  const base64DataUri = `data:image/svg+xml;base64,${bytesToBase64(utf8Encoder.encode(normalized))}`

  return {
    compactDataUri,
    cssBackgroundImage,
    base64DataUri,
    compactBytes: getUtf8ByteLength(compactDataUri),
    base64Bytes: getUtf8ByteLength(base64DataUri),
  }
}

export function decodeSvgDataUri(input: string): string | null {
  const trimmed = input.trim()
  const match = trimmed.match(/^data:image\/svg\+xml([^,]*),([\s\S]*)$/i)
  if (!match) return null
  const meta = match[1].toLowerCase()
  const payload = match[2]
  try {
    if (meta.includes(";base64")) {
      const bytes = base64ToBytes(payload)
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes)
    }
    return decodeURIComponent(payload)
  } catch {
    throw new SvgOptimizerError("invalidDataUrl")
  }
}

// ============================================================================
// Zero-Dependency SVG XML Parser & React JSX/TSX / Vue 3 SFC Transpiler
// ============================================================================

const JS_RESERVED_WORDS = new Set([
  "Break", "Case", "Catch", "Class", "Const", "Continue", "Debugger", "Default",
  "Delete", "Do", "Else", "Enum", "Export", "Extends", "False", "Finally", "For",
  "Function", "If", "Import", "In", "Instanceof", "New", "Null", "Return", "Super",
  "Switch", "This", "Throw", "True", "Try", "Typeof", "Var", "Void", "While", "With",
  "Yield", "Object", "Array", "Function", "Symbol", "Error", "Promise", "Map", "Set",
])

export function isValidComponentName(name: string): boolean {
  const trimmed = name.trim()
  if (
    !trimmed ||
    trimmed.length > SVG_OPTIMIZER_LIMITS.maxComponentNameLength ||
    !/^[A-Z][A-Za-z0-9]*$/.test(trimmed)
  ) {
    return false
  }
  return !JS_RESERVED_WORDS.has(trimmed)
}

export function suggestComponentName(filename?: string): string {
  if (!filename) return DEFAULT_SVG_COMPONENT_OPTIONS.componentName
  const stem = filename.replace(/\.[^.]+$/, "")
  const words = stem.split(/[^A-Za-z0-9]+/).filter(Boolean)
  if (words.length === 0) return DEFAULT_SVG_COMPONENT_OPTIONS.componentName
  let candidate = words
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("")
    .replace(/^[^A-Za-z]+/, "")
  if (!candidate) return DEFAULT_SVG_COMPONENT_OPTIONS.componentName
  candidate = candidate.charAt(0).toUpperCase() + candidate.slice(1)
  if (candidate.length > SVG_OPTIMIZER_LIMITS.maxComponentNameLength) {
    candidate = candidate.slice(0, SVG_OPTIMIZER_LIMITS.maxComponentNameLength)
  }
  if (!isValidComponentName(candidate)) {
    return `${candidate.replace(/[^A-Za-z0-9]/g, "") || "Svg"}Icon`
  }
  return candidate
}

interface SvgAttr {
  name: string
  value: string
}

interface SvgElementNode {
  type: "element"
  tag: string
  attrs: SvgAttr[]
  children: SvgAstNode[]
}

interface SvgTextNode {
  type: "text"
  value: string
}

type SvgAstNode = SvgElementNode | SvgTextNode

const DANGEROUS_TAGS = new Set([
  "script",
  "foreignobject",
  "iframe",
  "object",
  "embed",
  "audio",
  "video",
])

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ""
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ""
    })
    .replace(/&amp;/g, "&")
}

function escapeAttrValue(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

function parseSvgAst(svg: string): SvgElementNode {
  let i = 0
  const len = svg.length
  const stack: SvgElementNode[] = []
  let root: SvgElementNode | null = null

  const skipWhitespace = () => {
    while (i < len && /\s/.test(svg[i])) i++
  }

  while (i < len) {
    if (svg[i] === "<") {
      // Comment
      if (svg.startsWith("<!--", i)) {
        const end = svg.indexOf("-->", i + 4)
        i = end === -1 ? len : end + 3
        continue
      }
      // CDATA
      if (svg.startsWith("<![CDATA[", i)) {
        const end = svg.indexOf("]]>", i + 9)
        const text = end === -1 ? svg.slice(i + 9) : svg.slice(i + 9, end)
        if (stack.length > 0 && text) {
          stack[stack.length - 1].children.push({ type: "text", value: text })
        }
        i = end === -1 ? len : end + 3
        continue
      }
      // Processing instruction (<?xml ... ?>)
      if (svg.startsWith("<?", i)) {
        const end = svg.indexOf("?>", i + 2)
        i = end === -1 ? len : end + 2
        continue
      }
      // DOCTYPE or other declaration
      if (svg.startsWith("<!", i)) {
        const end = svg.indexOf(">", i + 2)
        i = end === -1 ? len : end + 1
        continue
      }
      // Closing tag
      if (svg.startsWith("</", i)) {
        i += 2
        skipWhitespace()
        const startName = i
        while (i < len && !/[\s>]/.test(svg[i])) i++
        const closeTag = svg.slice(startName, i)
        const gt = svg.indexOf(">", i)
        i = gt === -1 ? len : gt + 1
        for (let s = stack.length - 1; s >= 0; s--) {
          if (stack[s].tag.toLowerCase() === closeTag.toLowerCase()) {
            stack.length = s
            break
          }
        }
        continue
      }
      // Opening tag
      i++ // skip '<'
      const startTag = i
      while (i < len && !/[\s/>]/.test(svg[i])) i++
      const tag = svg.slice(startTag, i)
      if (!tag) {
        i++
        continue
      }

      const attrs: SvgAttr[] = []
      let selfClosing = false

      while (i < len) {
        skipWhitespace()
        if (i >= len) break
        if (svg[i] === ">") {
          i++
          break
        }
        if (svg[i] === "/" && svg[i + 1] === ">") {
          selfClosing = true
          i += 2
          break
        }
        const attrStart = i
        while (i < len && !/[\s=/>]/.test(svg[i])) i++
        const attrName = svg.slice(attrStart, i)
        if (!attrName) {
          i++
          continue
        }
        skipWhitespace()
        let attrValue = ""
        if (svg[i] === "=") {
          i++
          skipWhitespace()
          if (svg[i] === '"' || svg[i] === "'") {
            const quote = svg[i++]
            const valStart = i
            while (i < len && svg[i] !== quote) i++
            attrValue = decodeXmlEntities(svg.slice(valStart, i))
            if (svg[i] === quote) i++
          } else {
            const valStart = i
            while (i < len && !/[\s/>]/.test(svg[i])) i++
            attrValue = decodeXmlEntities(svg.slice(valStart, i))
          }
        }
        attrs.push({ name: attrName, value: attrValue })
      }

      const node: SvgElementNode = { type: "element", tag, attrs, children: [] }
      if (!root && tag.toLowerCase() === "svg") {
        root = node
      } else if (stack.length > 0) {
        stack[stack.length - 1].children.push(node)
      }
      if (!selfClosing) {
        stack.push(node)
      }
    } else {
      const nextLt = svg.indexOf("<", i)
      const rawText = nextLt === -1 ? svg.slice(i) : svg.slice(i, nextLt)
      i = nextLt === -1 ? len : nextLt
      if (stack.length > 0) {
        const parentTag = stack[stack.length - 1].tag.toLowerCase()
        const preserveWhitespace = parentTag === "text" || parentTag === "tspan" || parentTag === "style"
        const decoded = decodeXmlEntities(rawText)
        if (preserveWhitespace ? decoded.length > 0 : decoded.trim().length > 0) {
          stack[stack.length - 1].children.push({
            type: "text",
            value: preserveWhitespace ? decoded : decoded.trim(),
          })
        }
      }
    }
  }

  if (!root) {
    throw new SvgOptimizerError("invalidSvg")
  }
  return root
}

const EXACT_JSX_ATTR_MAP: Record<string, string> = {
  class: "className",
  for: "htmlFor",
  tabindex: "tabIndex",
  readonly: "readOnly",
  crossorigin: "crossOrigin",
  viewbox: "viewBox",
  preserveaspectratio: "preserveAspectRatio",
  gradientunits: "gradientUnits",
  gradienttransform: "gradientTransform",
  spreadmethod: "spreadMethod",
  patternunits: "patternUnits",
  patterncontentunits: "patternContentUnits",
  patterntransform: "patternTransform",
  clippathunits: "clipPathUnits",
  maskunits: "maskUnits",
  maskcontentunits: "maskContentUnits",
  filterunits: "filterUnits",
  primitiveunits: "primitiveUnits",
  stddeviation: "stdDeviation",
  basefrequency: "baseFrequency",
  numoctaves: "numOctaves",
  markerwidth: "markerWidth",
  markerheight: "markerHeight",
  markerunits: "markerUnits",
  refx: "refX",
  refy: "refY",
  startoffset: "startOffset",
  textlength: "textLength",
  lengthadjust: "lengthAdjust",
  pathlength: "pathLength",
  surfacescale: "surfaceScale",
  specularconstant: "specularConstant",
  specularexponent: "specularExponent",
  diffuseconstant: "diffuseConstant",
  kernelmatrix: "kernelMatrix",
  kernelunitlength: "kernelUnitLength",
  targetx: "targetX",
  targety: "targetY",
  edgemode: "edgeMode",
  preservealpha: "preserveAlpha",
  limitingconeangle: "limitingConeAngle",
  pointsatx: "pointsAtX",
  pointsaty: "pointsAtY",
  pointsatz: "pointsAtZ",
  tablevalues: "tableValues",
  stitchtiles: "stitchTiles",
  xchannelselector: "xChannelSelector",
  ychannelselector: "yChannelSelector",
  zoomandpan: "zoomAndPan",
  "xmlns:xlink": "xmlnsXlink",
  "xlink:href": "xlinkHref",
  "xlink:actuate": "xlinkActuate",
  "xlink:arcrole": "xlinkArcrole",
  "xlink:role": "xlinkRole",
  "xlink:show": "xlinkShow",
  "xlink:title": "xlinkTitle",
  "xlink:type": "xlinkType",
  "xml:base": "xmlBase",
  "xml:lang": "xmlLang",
  "xml:space": "xmlSpace",
}

export function svgAttrNameToJsx(rawName: string): string {
  const lower = rawName.toLowerCase()
  if (lower.startsWith("data-") || lower.startsWith("aria-")) {
    return rawName
  }
  if (EXACT_JSX_ATTR_MAP[lower]) {
    return EXACT_JSX_ATTR_MAP[lower]
  }
  if (rawName.includes("-") || rawName.includes(":")) {
    return rawName.replace(/[-:]+([a-zA-Z0-9])/g, (_m, ch: string) => ch.toUpperCase())
  }
  return rawName
}

function cssPropertyToJsx(prop: string): string {
  const trimmed = prop.trim()
  if (trimmed.startsWith("--")) return trimmed
  const lower = trimmed.toLowerCase()
  if (lower.startsWith("-ms-")) {
    return "ms" + lower.slice(4).replace(/-([a-z0-9])/g, (_m, ch: string) => ch.toUpperCase())
  }
  return lower.replace(/-([a-z0-9])/g, (_m, ch: string) => ch.toUpperCase())
}

function splitCssDeclarations(styleText: string): Array<[string, string]> {
  const pairs: Array<[string, string]> = []
  let current = ""
  let quote: string | null = null
  let parenDepth = 0

  const flush = () => {
    const trimmed = current.trim()
    current = ""
    if (!trimmed) return
    const colonIdx = trimmed.indexOf(":")
    if (colonIdx <= 0) return
    const key = trimmed.slice(0, colonIdx).trim()
    const val = trimmed.slice(colonIdx + 1).trim()
    if (key && val) pairs.push([key, val])
  }

  for (let idx = 0; idx < styleText.length; idx++) {
    const ch = styleText[idx]
    if (quote) {
      current += ch
      if (ch === quote && styleText[idx - 1] !== "\\") quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
      continue
    }
    if (ch === "(") {
      parenDepth++
      current += ch
      continue
    }
    if (ch === ")" && parenDepth > 0) {
      parenDepth--
      current += ch
      continue
    }
    if (ch === ";" && parenDepth === 0) {
      flush()
      continue
    }
    current += ch
  }
  flush()
  return pairs
}

function isDangerousUrlValue(val: string): boolean {
  const normalized = val.replace(/[\u0000-\u0020]+/g, "").toLowerCase()
  return (
    normalized.startsWith("javascript:") ||
    normalized.startsWith("vbscript:") ||
    normalized.startsWith("data:text/") ||
    /url\(['"]?(?:javascript:|vbscript:|data:text\/)/i.test(normalized) ||
    /expression\(/i.test(normalized)
  )
}

function shouldReplaceColorValue(value: string): boolean {
  const lower = value.trim().toLowerCase()
  if (!lower) return false
  if (
    lower === "none" ||
    lower === "transparent" ||
    lower === "currentcolor" ||
    lower === "inherit" ||
    lower === "context-fill" ||
    lower === "context-stroke"
  ) {
    return false
  }
  if (lower.startsWith("url(")) return false
  return true
}

function sanitizeInlineStyleValue(
  rawStyle: string,
  replaceCurrentColor: boolean,
): Array<[string, string]> {
  const declarations = splitCssDeclarations(rawStyle)
  const cleaned: Array<[string, string]> = []
  for (const [prop, rawVal] of declarations) {
    if (isDangerousUrlValue(rawVal)) continue
    let val = rawVal
    const propLower = prop.toLowerCase()
    if (replaceCurrentColor && (propLower === "fill" || propLower === "stroke")) {
      if (shouldReplaceColorValue(val)) {
        val = "currentColor"
      }
    }
    cleaned.push([prop, val])
  }
  return cleaned
}

function formatJsxStyleObject(declarations: Array<[string, string]>): string | null {
  if (declarations.length === 0) return null
  const entries = declarations.map(([prop, val]) => {
    const jsxKey = cssPropertyToJsx(prop)
    const keyToken = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(jsxKey)
      ? jsxKey
      : JSON.stringify(jsxKey)
    return `${keyToken}: ${JSON.stringify(val)}`
  })
  return `style={{ ${entries.join(", ")} }}`
}

function formatVueStyleAttr(declarations: Array<[string, string]>): string | null {
  if (declarations.length === 0) return null
  const css = declarations.map(([prop, val]) => `${prop}: ${val}`).join("; ")
  return `style="${escapeAttrValue(css)}"`
}

function sanitizeNodeTree(
  node: SvgElementNode,
  isRoot: boolean,
  options: SvgComponentOptions,
  rootDims: SvgDimensionInfo,
): SvgElementNode | null {
  const tagLower = node.tag.toLowerCase()
  if (DANGEROUS_TAGS.has(tagLower)) {
    return null
  }

  const nextAttrs: SvgAttr[] = []
  let hasViewBox = false

  for (const attr of node.attrs) {
    const nameLower = attr.name.toLowerCase()
    // Strip inline event handlers
    if (nameLower.startsWith("on")) continue
    // Strip dangerous protocol URLs
    if (
      (nameLower === "href" || nameLower === "xlink:href" || nameLower === "src") &&
      isDangerousUrlValue(attr.value)
    ) {
      continue
    }
    if (isRoot && options.removeDimensions && (nameLower === "width" || nameLower === "height")) {
      continue
    }
    if (nameLower === "viewbox") {
      hasViewBox = true
    }

    let value = attr.value
    if (
      options.replaceColorsWithCurrentColor &&
      (nameLower === "fill" || nameLower === "stroke") &&
      shouldReplaceColorValue(value)
    ) {
      value = "currentColor"
    }
    nextAttrs.push({ name: attr.name, value })
  }

  if (isRoot && options.removeDimensions && !hasViewBox) {
    nextAttrs.push({ name: "viewBox", value: `0 0 ${rootDims.width} ${rootDims.height}` })
  }

  const nextChildren: SvgAstNode[] = []
  for (const child of node.children) {
    if (child.type === "text") {
      if (tagLower === "style") {
        const cleanedCss = child.value
          .replace(/@import\b[^;]*;?/gi, "")
          .replace(/expression\s*\(/gi, "/*blocked*/(")
          .replace(/url\(\s*['"]?\s*(?:javascript:|vbscript:|data:text)[^)]*\)/gi, "none")
        if (cleanedCss.trim()) {
          nextChildren.push({ type: "text", value: cleanedCss })
        }
      } else {
        nextChildren.push(child)
      }
    } else {
      const sanitizedChild = sanitizeNodeTree(child, false, options, rootDims)
      if (sanitizedChild) nextChildren.push(sanitizedChild)
    }
  }

  return {
    type: "element",
    tag: node.tag,
    attrs: nextAttrs,
    children: nextChildren,
  }
}

function escapeJsxText(text: string): string {
  return text.replace(/[{}<>]/g, (ch) => `{"${ch}"}`)
}

function escapeVueText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\{\{/g, "&#123;&#123;")
    .replace(/\}\}/g, "&#125;&#125;")
}

function formatJsxAttrValue(value: string): string {
  // JSX string attributes do not interpret backslash escapes like \" or \n; use a JSX expression instead.
  if (/["\\\r\n\u2028\u2029]/.test(value)) {
    return `{${JSON.stringify(value)}}`
  }
  return `"${value}"`
}

function serializeAstToJsx(
  node: SvgElementNode,
  options: SvgComponentOptions,
  depth: number,
  isRoot: boolean,
): string {
  const indent = "  ".repeat(depth)
  const attrParts: string[] = []

  for (const attr of node.attrs) {
    const nameLower = attr.name.toLowerCase()
    if (nameLower === "style") {
      const decls = sanitizeInlineStyleValue(attr.value, options.replaceColorsWithCurrentColor)
      const styleExpr = formatJsxStyleObject(decls)
      if (styleExpr) attrParts.push(styleExpr)
      continue
    }
    const jsxName = svgAttrNameToJsx(attr.name)
    // Skip invalid JSX attribute names safely
    if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(jsxName)) continue
    attrParts.push(`${jsxName}=${formatJsxAttrValue(attr.value)}`)
  }

  if (isRoot && options.spreadProps) {
    attrParts.push("{...props}")
  }

  const openAttrs = attrParts.length > 0 ? " " + attrParts.join(" ") : ""

  if (node.children.length === 0) {
    return `${indent}<${node.tag}${openAttrs} />`
  }

  const tagLower = node.tag.toLowerCase()
  if (tagLower === "style") {
    const cssText = node.children
      .filter((c): c is SvgTextNode => c.type === "text")
      .map((c) => c.value)
      .join("")
    const escapedTemplate = cssText
      .replace(/\\/g, "\\\\")
      .replace(/`/g, "\\`")
      .replace(/\$\{/g, "\\${")
    return `${indent}<style${openAttrs}>{\`${escapedTemplate}\`}</style>`
  }

  const onlyText = node.children.every((c) => c.type === "text")
  if (onlyText) {
    const textContent = node.children
      .map((c) => escapeJsxText((c as SvgTextNode).value))
      .join("")
    return `${indent}<${node.tag}${openAttrs}>${textContent}</${node.tag}>`
  }

  const childLines = node.children.map((child) => {
    if (child.type === "text") {
      return `${"  ".repeat(depth + 1)}${escapeJsxText(child.value)}`
    }
    return serializeAstToJsx(child, options, depth + 1, false)
  })

  return `${indent}<${node.tag}${openAttrs}>\n${childLines.join("\n")}\n${indent}</${node.tag}>`
}

function serializeAstToVue(
  node: SvgElementNode,
  options: SvgComponentOptions,
  depth: number,
  isRoot: boolean,
): string {
  const indent = "  ".repeat(depth)
  const attrParts: string[] = []

  for (const attr of node.attrs) {
    const nameLower = attr.name.toLowerCase()
    if (nameLower === "style") {
      const decls = sanitizeInlineStyleValue(attr.value, options.replaceColorsWithCurrentColor)
      const styleAttr = formatVueStyleAttr(decls)
      if (styleAttr) attrParts.push(styleAttr)
      continue
    }
    attrParts.push(`${attr.name}="${escapeAttrValue(attr.value)}"`)
  }

  if (isRoot && options.spreadProps) {
    attrParts.push('v-bind="$attrs"')
  }

  const openAttrs = attrParts.length > 0 ? " " + attrParts.join(" ") : ""

  if (node.children.length === 0) {
    return `${indent}<${node.tag}${openAttrs} />`
  }

  const isStyleTag = node.tag.toLowerCase() === "style"
  const serializeVueText = (raw: string) =>
    isStyleTag ? raw.replace(/<\/style/gi, "<\\/style") : escapeVueText(raw)

  const onlyText = node.children.every((c) => c.type === "text")
  if (onlyText) {
    const textContent = node.children
      .map((c) => serializeVueText((c as SvgTextNode).value))
      .join("")
    return `${indent}<${node.tag}${openAttrs}>${textContent}</${node.tag}>`
  }

  const childLines = node.children.map((child) => {
    if (child.type === "text") {
      return `${"  ".repeat(depth + 1)}${serializeVueText(child.value)}`
    }
    return serializeAstToVue(child, options, depth + 1, false)
  })

  return `${indent}<${node.tag}${openAttrs}>\n${childLines.join("\n")}\n${indent}</${node.tag}>`
}

export function transpileSvgToComponent(
  rawSvg: string,
  inputOptions: Partial<SvgComponentOptions> = {},
): { code: string; filename: string } {
  const svg = validateSvgInput(rawSvg)
  const options: SvgComponentOptions = { ...DEFAULT_SVG_COMPONENT_OPTIONS, ...inputOptions }
  const componentName = options.componentName.trim()
  if (!isValidComponentName(componentName)) {
    throw new SvgOptimizerError("invalidComponentName", componentName)
  }

  const dims = inspectSvgDimensions(svg)
  const rawAst = parseSvgAst(svg)
  const safeAst = sanitizeNodeTree(rawAst, true, options, dims)
  if (!safeAst) {
    throw new SvgOptimizerError("invalidSvg")
  }

  if (options.framework === "vue") {
    const templateBody = serializeAstToVue(safeAst, options, 1, true)
    const scriptBlock = options.typescript
      ? `\n\n<script setup lang="ts">\ndefineOptions({ name: "${componentName}" })\n</script>`
      : `\n\n<script setup>\ndefineOptions({ name: "${componentName}" })\n</script>`
    return {
      code: `<template>\n${templateBody}\n</template>${scriptBlock}\n`,
      filename: `${componentName}.vue`,
    }
  }

  const jsxBody = serializeAstToJsx(safeAst, options, 2, true)
  const lines: string[] = []
  if (options.typescript && options.spreadProps) {
    lines.push('import type { SVGProps } from "react"')
    lines.push("")
    lines.push(`export function ${componentName}(props: SVGProps<SVGSVGElement>) {`)
  } else if (options.spreadProps) {
    lines.push(`export function ${componentName}(props) {`)
  } else {
    lines.push(`export function ${componentName}() {`)
  }
  lines.push("  return (")
  lines.push(jsxBody)
  lines.push("  )")
  lines.push("}")
  lines.push("")
  lines.push(`export default ${componentName}`)
  lines.push("")

  return {
    code: lines.join("\n"),
    filename: `${componentName}.${options.typescript ? "tsx" : "jsx"}`,
  }
}

export function formatSvgBytes(bytes: number): string {
  const abs = Math.abs(bytes)
  const sign = bytes < 0 ? "-" : ""
  if (abs < 1024) return `${sign}${abs} B`
  if (abs < 1024 * 1024) return `${sign}${(abs / 1024).toFixed(2)} KB`
  return `${sign}${(abs / (1024 * 1024)).toFixed(2)} MB`
}

export function makeOptimizedSvgFilename(originalName?: string): string {
  const stem = (originalName || "optimized")
    .replace(/\.svg$/i, "")
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "optimized"
  return stem.endsWith(".min") ? `${stem}.svg` : `${stem}.min.svg`
}
