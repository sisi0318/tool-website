import type { UponSanitizeAttributeHook, UponSanitizeElementHook } from "dompurify"
import {
  buildLatexStandaloneSvg,
  inspectSvgDimensions,
  MermaidLatexError,
  prepareSvgForExport,
  resolveExportBgColor,
  validateMermaidInput,
  validateRasterExportDimensions,
  type MermaidResolvedTheme,
  type PngExportBg,
  type PngScale,
} from "./mermaid-latex-tools"

export interface MermaidRenderResult {
  svg: string
  width: number
  height: number
  diagramType: string
  removedCount: number
  elapsedMs: number
}

export interface PngExportResult {
  file: File
  width: number
  height: number
  scale: PngScale
  bytes: number
  usedFallback?: boolean
}

let mermaidInitDone = false
let mermaidRenderCounter = 0

async function getMermaidEngine() {
  const mod = await import("mermaid")
  const engine = mod.default ?? mod
  if (!mermaidInitDone) {
    engine.initialize({
      startOnLoad: false,
      securityLevel: "strict",
    })
    mermaidInitDone = true
  }
  return engine
}

/**
 * Sanitizes Mermaid-generated SVG via DOMPurify (SVG profile + strict hooks)
 * before DOM insertion or export. Strips <script>, <foreignObject>, inline on*
 * handlers, javascript: URIs, external href/src, and unsafe CSS directives.
 */
export async function sanitizeRenderedSvg(rawSvg: string): Promise<{
  svg: string
  removedCount: number
}> {
  if (typeof window === "undefined") {
    throw new MermaidLatexError("invalidSvg", "DOMPurify requires browser environment")
  }
  const DOMPurify = (await import("dompurify")).default
  if (!DOMPurify || typeof DOMPurify.sanitize !== "function") {
    throw new MermaidLatexError("invalidSvg", "DOMPurify unavailable")
  }

  let cssRewritesByHook = 0

  const attrHook: UponSanitizeAttributeHook = (_node, data) => {
    const name = data.attrName.toLowerCase()
    const val = data.attrValue.trim()
    if (name.startsWith("on")) {
      data.keepAttr = false
      return
    }
    const compact = val.replace(/[\u0000-\u0020]+/g, "").toLowerCase()
    if (
      compact.startsWith("javascript:") ||
      compact.startsWith("vbscript:") ||
      compact.startsWith("data:text/")
    ) {
      data.keepAttr = false
      return
    }
    if (
      (name === "href" || name === "xlink:href" || name === "src") &&
      val &&
      !val.startsWith("#") &&
      !/^data:image\/(?:png|jpeg|webp);/i.test(val)
    ) {
      data.keepAttr = false
      return
    }
    if (/url\(\s*['"]?\s*(?:https?:|javascript:|vbscript:|data:text)/i.test(val)) {
      data.keepAttr = false
    }
  }

  const elemHook: UponSanitizeElementHook = (node, data) => {
    if (data.tagName.toLowerCase() === "style" && node.textContent) {
      const cleaned = node.textContent
        .replace(/@import\b[^;]*;?/gi, "")
        .replace(/expression\s*\(/gi, "/*blocked*/(")
        .replace(
          /url\(\s*['"]?\s*(?:https?:|javascript:|vbscript:|data:text)[^)]*\)/gi,
          "none",
        )
      if (cleaned !== node.textContent) {
        node.textContent = cleaned
        cssRewritesByHook++
      }
    }
  }

  DOMPurify.addHook("uponSanitizeAttribute", attrHook)
  DOMPurify.addHook("uponSanitizeElement", elemHook)

  let sanitized = ""
  let removedFromPurify = 0
  try {
    sanitized = DOMPurify.sanitize(rawSvg, {
      USE_PROFILES: { svg: true, svgFilters: true },
      ADD_ATTR: ["role"],
      FORBID_TAGS: [
        "script",
        "foreignObject",
        "iframe",
        "object",
        "embed",
        "audio",
        "video",
        "link",
        "meta",
      ],
      FORBID_ATTR: ["onload", "onerror", "onclick", "onmouseover", "onfocus"],
      KEEP_CONTENT: false,
      RETURN_TRUSTED_TYPE: false,
    })
    removedFromPurify = Array.isArray(DOMPurify.removed)
      ? DOMPurify.removed.filter((entry) => {
          // Exclude synthetic HTML parser wrapper nodes (<body>/<head>/<html>) so clean SVGs report 0.
          if ("attribute" in entry && entry.attribute) return true
          const el =
            "element" in entry
              ? (entry.element as { tagName?: string } | undefined)
              : undefined
          const tag = el?.tagName?.toUpperCase()
          return tag !== "BODY" && tag !== "HEAD" && tag !== "HTML"
        }).length
      : 0
  } finally {
    DOMPurify.removeHook("uponSanitizeAttribute", attrHook)
    DOMPurify.removeHook("uponSanitizeElement", elemHook)
  }

  if (!sanitized || !/<svg\b/i.test(sanitized)) {
    throw new MermaidLatexError("invalidSvg")
  }

  return {
    svg: sanitized,
    removedCount: removedFromPurify + cssRewritesByHook,
  }
}

function formatMermaidError(cause: unknown): string {
  if (cause && typeof cause === "object") {
    const err = cause as {
      line?: unknown
      column?: unknown
      shortMessage?: unknown
      message?: unknown
    }
    const line = typeof err.line === "number" ? err.line : null
    const col = typeof err.column === "number" ? err.column : null
    const base =
      typeof err.shortMessage === "string" && err.shortMessage.trim()
        ? err.shortMessage.trim()
        : typeof err.message === "string"
          ? err.message.trim()
          : String(cause)
    if (line !== null && col !== null) {
      return `Line ${line}, col ${col}: ${base}`
    }
    if (line !== null) {
      return `Line ${line}: ${base}`
    }
    return base
  }
  return String(cause)
}

/**
 * Lazily loads Mermaid on the client, renders with `securityLevel: "strict"` and
 * pure vector SVG output (`output.cssVariables: false`), and sanitizes the result
 * through DOMPurify before returning.
 */
export async function renderMermaidDiagram(
  source: string,
  options: {
    theme: MermaidResolvedTheme
    signal?: AbortSignal
  },
): Promise<MermaidRenderResult> {
  if (options.signal?.aborted) {
    throw new MermaidLatexError("cancelled")
  }

  const validSource = validateMermaidInput(source)
  const start = typeof performance !== "undefined" ? performance.now() : Date.now()
  const mermaid = await getMermaidEngine()

  if (options.signal?.aborted) {
    throw new MermaidLatexError("cancelled")
  }

  const renderId = `mermaid-studio-${++mermaidRenderCounter}`
  let rendered: {
    svg: string
    diagramType?: string
    width?: number
    height?: number
  }

  try {
    rendered = await mermaid.render(renderId, validSource, {
      config: {
        securityLevel: "strict",
        theme: options.theme,
        output: {
          cssVariables: false,
        },
      },
    })
  } catch (cause) {
    if (cause instanceof MermaidLatexError) throw cause
    throw new MermaidLatexError("mermaidRenderFailed", formatMermaidError(cause))
  }

  if (options.signal?.aborted) {
    throw new MermaidLatexError("cancelled")
  }

  const { svg: sanitizedSvg, removedCount } = await sanitizeRenderedSvg(rendered.svg)
  if (options.signal?.aborted) {
    throw new MermaidLatexError("cancelled")
  }

  const dims = inspectSvgDimensions(sanitizedSvg, {
    width: rendered.width,
    height: rendered.height,
  })
  const prepared = prepareSvgForExport(sanitizedSvg, {
    width: dims.width,
    height: dims.height,
  })

  const elapsedMs = Math.max(
    0,
    Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - start),
  )

  return {
    svg: prepared.svg,
    width: prepared.width,
    height: prepared.height,
    diagramType: rendered.diagramType || "diagram",
    removedCount,
    elapsedMs,
  }
}

function loadImageFromSvg(svg: string, signal?: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new MermaidLatexError("cancelled"))
      return
    }
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.decoding = "async"

    const cleanup = () => {
      URL.revokeObjectURL(url)
      signal?.removeEventListener("abort", onAbort)
    }

    const onAbort = () => {
      cleanup()
      reject(new MermaidLatexError("cancelled"))
    }

    signal?.addEventListener("abort", onAbort, { once: true })

    img.onload = () => {
      cleanup()
      resolve(img)
    }
    img.onerror = () => {
      cleanup()
      reject(new MermaidLatexError("rasterFailed", "Failed to decode SVG image"))
    }
    img.src = url
  })
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob)
        else reject(new MermaidLatexError("rasterFailed", "Canvas toBlob returned null"))
      }, "image/png")
    } catch (cause) {
      reject(
        new MermaidLatexError(
          "rasterFailed",
          cause instanceof Error ? cause.message : String(cause),
        ),
      )
    }
  })
}

/**
 * Rasterizes a standalone pure-vector SVG (e.g. Mermaid v13 output) to a crisp
 * 2x / 3x / 4x PNG File with transparent or solid background and OOM caps.
 */
export async function rasterizeSvgToPngFile(
  svg: string,
  options: {
    scale: PngScale
    bg: PngExportBg
    filenameBase?: string
    width?: number
    height?: number
    signal?: AbortSignal
  },
): Promise<PngExportResult> {
  if (options.signal?.aborted) {
    throw new MermaidLatexError("cancelled")
  }

  const dims = inspectSvgDimensions(svg, {
    width: options.width,
    height: options.height,
  })
  const planned = validateRasterExportDimensions(dims.width, dims.height, options.scale)
  const bgColor = resolveExportBgColor(options.bg)
  const prepared = prepareSvgForExport(svg, {
    width: planned.width,
    height: planned.height,
    bgColor: null,
  })

  const img = await loadImageFromSvg(prepared.svg, options.signal)
  if (options.signal?.aborted) {
    throw new MermaidLatexError("cancelled")
  }

  const canvas = document.createElement("canvas")
  canvas.width = planned.width
  canvas.height = planned.height
  let blob: Blob
  try {
    const ctx = canvas.getContext("2d")
    if (!ctx) {
      throw new MermaidLatexError("rasterFailed", "2D canvas context unavailable")
    }

    if (bgColor) {
      ctx.fillStyle = bgColor
      ctx.fillRect(0, 0, planned.width, planned.height)
    }
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(img, 0, 0, planned.width, planned.height)

    blob = await canvasToPngBlob(canvas)
  } finally {
    canvas.width = 1
    canvas.height = 1
  }
  if (options.signal?.aborted) {
    throw new MermaidLatexError("cancelled")
  }

  const base = (options.filenameBase || "mermaid-diagram").replace(/[^a-zA-Z0-9_-]+/g, "-")
  const filename = `${base}-${options.scale}x.png`
  const file = new File([blob], filename, { type: "image/png" })

  return {
    file,
    width: planned.width,
    height: planned.height,
    scale: options.scale,
    bytes: file.size,
  }
}

/**
 * Rasterizes a LaTeX formula (via standalone MathML-in-SVG) to a crisp 2x/3x/4x PNG,
 * with a clean Canvas 2D fallback if the environment blocks `<foreignObject>` rasterization.
 */
export async function rasterizeLatexToPngFile(
  mathml: string,
  latexSource: string,
  options: {
    scale: PngScale
    bg: PngExportBg
    fontSizePx: number
    measuredWidth?: number
    measuredHeight?: number
    signal?: AbortSignal
  },
): Promise<PngExportResult> {
  if (options.signal?.aborted) {
    throw new MermaidLatexError("cancelled")
  }

  const built = buildLatexStandaloneSvg(mathml, {
    width: options.measuredWidth,
    height: options.measuredHeight,
    fontSizePx: options.fontSizePx,
    bg: options.bg,
  })
  const planned = validateRasterExportDimensions(built.width, built.height, options.scale)
  const bgColor = resolveExportBgColor(options.bg)
  // Scale root SVG width/height to target high-DPI pixels while preserving original viewBox
  // so the browser rasterizes crisp vector MathML at 2x/3x/4x instead of upscaling 1x pixels.
  const scaledSvg = prepareSvgForExport(built.svg, {
    width: planned.width,
    height: planned.height,
    bgColor: null,
  })

  try {
    const img = await loadImageFromSvg(scaledSvg.svg, options.signal)
    if (options.signal?.aborted) {
      throw new MermaidLatexError("cancelled")
    }

    const canvas = document.createElement("canvas")
    canvas.width = planned.width
    canvas.height = planned.height
    let blob: Blob
    try {
      const ctx = canvas.getContext("2d")
      if (!ctx) {
        throw new MermaidLatexError("rasterFailed", "2D canvas context unavailable")
      }

      if (bgColor) {
        ctx.fillStyle = bgColor
        ctx.fillRect(0, 0, planned.width, planned.height)
      }
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = "high"
      ctx.drawImage(img, 0, 0, planned.width, planned.height)

      blob = await canvasToPngBlob(canvas)
    } finally {
      canvas.width = 1
      canvas.height = 1
    }
    if (options.signal?.aborted) {
      throw new MermaidLatexError("cancelled")
    }

    const file = new File([blob], `latex-formula-${options.scale}x.png`, {
      type: "image/png",
    })
    return {
      file,
      width: planned.width,
      height: planned.height,
      scale: options.scale,
      bytes: file.size,
      usedFallback: false,
    }
  } catch (cause) {
    if (cause instanceof MermaidLatexError && cause.code === "cancelled") {
      throw cause
    }
    if (cause instanceof MermaidLatexError && cause.code === "exportDimensionsExceeded") {
      throw cause
    }

    // Robust fallback: draw clean serif representation directly onto Canvas 2D
    const canvas = document.createElement("canvas")
    canvas.width = planned.width
    canvas.height = planned.height
    let blob: Blob
    try {
      const ctx = canvas.getContext("2d")
      if (!ctx) {
        throw new MermaidLatexError("rasterFailed", "2D canvas context unavailable")
      }

      if (bgColor) {
        ctx.fillStyle = bgColor
        ctx.fillRect(0, 0, planned.width, planned.height)
      }
      ctx.fillStyle = options.bg === "dark" ? "#f1f5f9" : "#111827"
      const scaledFont = Math.max(16, Math.round(options.fontSizePx * options.scale * 0.85))
      ctx.font = `${scaledFont}px "Cambria Math", "STIX Two Math", Georgia, serif`
      ctx.textAlign = "center"
      ctx.textBaseline = "middle"
      const lines = latexSource.trim().split(/\r?\n/).slice(0, 12)
      const lineHeight = Math.round(scaledFont * 1.35)
      const startY = planned.height / 2 - ((lines.length - 1) * lineHeight) / 2
      lines.forEach((line, idx) => {
        ctx.fillText(line, planned.width / 2, startY + idx * lineHeight, planned.width - 32)
      })

      blob = await canvasToPngBlob(canvas)
    } finally {
      canvas.width = 1
      canvas.height = 1
    }
    if (options.signal?.aborted) {
      throw new MermaidLatexError("cancelled")
    }
    const file = new File([blob], `latex-formula-${options.scale}x.png`, {
      type: "image/png",
    })
    return {
      file,
      width: planned.width,
      height: planned.height,
      scale: options.scale,
      bytes: file.size,
      usedFallback: true,
    }
  }
}
