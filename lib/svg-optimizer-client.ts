import type { UponSanitizeAttributeHook, UponSanitizeElementHook } from "dompurify"
import {
  buildSvgoConfig,
  computeSvgSizeMetrics,
  inspectSvgDimensions,
  normalizeSvgOptimizeOptions,
  prepareSvgForRasterization,
  SVG_OPTIMIZER_LIMITS,
  SVG_OPTIMIZER_WORKER_ERR_PREFIX,
  SvgOptimizerError,
  validateRasterDimensions,
  validateSvgInput,
  type SvgOptimizeOptions,
  type SvgOptimizeResult,
  type SvgOptimizerErrorCode,
} from "./svg-optimizer-tools"
import { runWorkerTask } from "./worker-task"
import type { SvgOptimizerWorkerRequest } from "../workers/svg-optimizer.worker"

export interface SvgOptimizeTaskContext {
  signal?: AbortSignal
  onProgress?: (progress: number) => void
  timeoutMs?: number
}

export interface SanitizedSvgPreviewResult {
  sanitized: string
  previewSvg: string
  wasSanitized: boolean
  removedCount: number
}

export type RasterExportFormat = "png" | "webp"

export interface RasterExportResult {
  file: File
  format: RasterExportFormat
  width: number
  height: number
  bytes: number
}

function decodeWorkerError(cause: unknown): SvgOptimizerError {
  if (cause instanceof SvgOptimizerError) return cause
  if (cause instanceof DOMException && cause.name === "AbortError") {
    return new SvgOptimizerError("cancelled")
  }
  if (cause instanceof Error) {
    if (cause.name === "AbortError") {
      return new SvgOptimizerError("cancelled")
    }
    const idx = cause.message.indexOf(SVG_OPTIMIZER_WORKER_ERR_PREFIX)
    if (idx !== -1) {
      const jsonPart = cause.message.slice(idx + SVG_OPTIMIZER_WORKER_ERR_PREFIX.length)
      try {
        const parsed = JSON.parse(jsonPart) as { code?: SvgOptimizerErrorCode; detail?: string }
        if (parsed.code) {
          return new SvgOptimizerError(parsed.code, parsed.detail ?? "")
        }
      } catch {
        // Fallback below
      }
    }
    const lower = cause.message.toLowerCase()
    if (
      lower.includes("parse") ||
      lower.includes("unclosed") ||
      lower.includes("unexpected") ||
      lower.includes("malformed")
    ) {
      return new SvgOptimizerError("invalidSvg", cause.message)
    }
    return new SvgOptimizerError("workerFailed", cause.message)
  }
  return new SvgOptimizerError("workerFailed", String(cause))
}

/**
 * Fallback SVGO runner when Web Worker is unavailable (e.g. restricted environments or unit tests).
 * Uses dynamic `import("svgo/browser")` so SVGO never bloats the main page chunk.
 */
export async function optimizeSvgFallback(
  rawSvg: string,
  inputOptions: Partial<SvgOptimizeOptions> = {},
  context: SvgOptimizeTaskContext = {},
): Promise<SvgOptimizeResult> {
  if (context.signal?.aborted) {
    throw new SvgOptimizerError("cancelled")
  }
  const start = typeof performance !== "undefined" ? performance.now() : Date.now()
  const validSvg = validateSvgInput(rawSvg)
  const normalizedOptions = normalizeSvgOptimizeOptions(inputOptions)
  const config = buildSvgoConfig(normalizedOptions)
  context.onProgress?.(35)

  const { optimize } = await import("svgo/browser")
  if (context.signal?.aborted) {
    throw new SvgOptimizerError("cancelled")
  }

  let outputData: string
  try {
    const out = optimize(validSvg, config)
    outputData = out.data
  } catch (cause) {
    throw new SvgOptimizerError(
      "invalidSvg",
      cause instanceof Error ? cause.message : String(cause),
    )
  }

  if (!outputData || !/<svg\b/i.test(outputData)) {
    throw new SvgOptimizerError("invalidSvg", "SVGO produced invalid output")
  }

  context.onProgress?.(85)
  const metrics = computeSvgSizeMetrics(validSvg, outputData)
  const dimensions = inspectSvgDimensions(outputData)
  const elapsedMs = Math.max(
    0,
    Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - start),
  )
  context.onProgress?.(100)

  return {
    optimizedSvg: outputData,
    metrics,
    dimensions,
    elapsedMs,
  }
}

/**
 * Optimizes an SVG document in an isolated Web Worker (`workers/svg-optimizer.worker.ts`)
 * with AbortSignal cancellation, timeout protection, and automatic no-Worker fallback.
 */
export async function optimizeSvg(
  rawSvg: string,
  inputOptions: Partial<SvgOptimizeOptions> = {},
  context: SvgOptimizeTaskContext = {},
): Promise<SvgOptimizeResult> {
  if (context.signal?.aborted) {
    throw new SvgOptimizerError("cancelled")
  }
  const validSvg = validateSvgInput(rawSvg)
  const normalizedOptions = normalizeSvgOptimizeOptions(inputOptions)

  if (typeof Worker === "undefined") {
    return optimizeSvgFallback(validSvg, normalizedOptions, context)
  }

  let worker: Worker
  try {
    worker = new Worker(new URL("../workers/svg-optimizer.worker.ts", import.meta.url), {
      type: "module",
    })
  } catch {
    return optimizeSvgFallback(validSvg, normalizedOptions, context)
  }

  const timeoutMs = context.timeoutMs ?? SVG_OPTIMIZER_LIMITS.timeoutMs
  const innerController = new AbortController()
  let timedOut = false

  const onOuterAbort = () => innerController.abort()
  context.signal?.addEventListener("abort", onOuterAbort, { once: true })

  const timer = setTimeout(() => {
    timedOut = true
    innerController.abort()
  }, timeoutMs)

  try {
    const request: SvgOptimizerWorkerRequest = {
      svg: validSvg,
      options: normalizedOptions,
    }
    return await runWorkerTask<SvgOptimizeResult>(worker, request, {
      signal: innerController.signal,
      onProgress: context.onProgress,
    })
  } catch (cause) {
    if (timedOut) {
      throw new SvgOptimizerError("timeout")
    }
    throw decodeWorkerError(cause)
  } finally {
    clearTimeout(timer)
    context.signal?.removeEventListener("abort", onOuterAbort)
  }
}

/**
 * Sanitizes untrusted SVG markup via DOMPurify (SVG profile) prior to preview or rasterization.
 * Strictly strips <script>, <foreignObject>, inline on* handlers, javascript: URIs, and unsafe CSS.
 */
export async function sanitizeSvgForPreview(
  rawSvg: string,
): Promise<SanitizedSvgPreviewResult> {
  const validSvg = validateSvgInput(rawSvg)

  if (typeof window === "undefined") {
    throw new SvgOptimizerError("invalidSvg")
  }

  const DOMPurify = (await import("dompurify")).default
  if (!DOMPurify || typeof DOMPurify.sanitize !== "function") {
    throw new SvgOptimizerError("invalidSvg")
  }

  let cssRewritesByHook = 0
  const attrHook: UponSanitizeAttributeHook = (_node, data) => {
    const name = data.attrName.toLowerCase()
    const val = data.attrValue.trim()
    if (name.startsWith("on")) {
      data.keepAttr = false
      return
    }
    const normalizedVal = val.replace(/[\u0000-\u0020]+/g, "").toLowerCase()
    if (
      normalizedVal.startsWith("javascript:") ||
      normalizedVal.startsWith("vbscript:") ||
      normalizedVal.startsWith("data:text/")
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
        .replace(/url\(\s*['"]?\s*(?:https?:|javascript:|vbscript:|data:text)[^)]*\)/gi, "none")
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
    sanitized = DOMPurify.sanitize(validSvg, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: [
        "script",
        "foreignObject",
        "iframe",
        "object",
        "embed",
        "audio",
        "video",
      ],
      ALLOW_DATA_ATTR: false,
      ALLOW_UNKNOWN_PROTOCOLS: false,
    })
    removedFromPurify = Array.isArray(DOMPurify.removed)
      ? DOMPurify.removed.filter((entry) => {
          // DOMPurify's HTML parser wraps SVG fragments in a synthetic <body> and logs it as removed;
          // exclude that wrapper so clean SVGs accurately report 0 removed items.
          if ("attribute" in entry && entry.attribute) return true
          const el = "element" in entry ? (entry.element as { tagName?: string } | undefined) : undefined
          const tag = el?.tagName?.toUpperCase()
          return tag !== "BODY" && tag !== "HEAD" && tag !== "HTML"
        }).length
      : 0
  } finally {
    DOMPurify.removeHook("uponSanitizeAttribute", attrHook)
    DOMPurify.removeHook("uponSanitizeElement", elemHook)
  }

  if (!sanitized || !/<svg\b/i.test(sanitized)) {
    throw new SvgOptimizerError("invalidSvg", "No valid <svg> remaining after sanitization")
  }

  // Ensure standalone Blob <img> rendering always has explicit xmlns + viewBox/dimensions.
  // Clamp preview intrinsic pixel size proportionally so huge viewBoxes still preview safely.
  const dims = inspectSvgDimensions(sanitized)
  const maxPreviewEdge = 1024
  let previewW = dims.width
  let previewH = dims.height
  if (previewW > maxPreviewEdge || previewH > maxPreviewEdge) {
    const scale = maxPreviewEdge / Math.max(previewW, previewH)
    previewW = Math.max(1, Math.round(previewW * scale))
    previewH = Math.max(1, Math.round(previewH * scale))
  }
  const previewSvg = prepareSvgForRasterization(sanitized, previewW, previewH)
  const totalRemoved = removedFromPurify + cssRewritesByHook

  return {
    sanitized,
    previewSvg,
    wasSanitized: totalRemoved > 0,
    removedCount: totalRemoved,
  }
}

/**
 * Rasterizes a sanitized SVG string to high-resolution PNG or WebP using an isolated Canvas.
 */
export async function rasterizeSvgToFile(
  rawOrSanitizedSvg: string,
  options: {
    width: number
    height: number
    format: RasterExportFormat
    quality?: number
    filenameBase?: string
    signal?: AbortSignal
  },
): Promise<RasterExportResult> {
  if (options.signal?.aborted) {
    throw new SvgOptimizerError("cancelled")
  }
  const { width, height } = validateRasterDimensions(options.width, options.height)
  const { sanitized } = await sanitizeSvgForPreview(rawOrSanitizedSvg)
  if (options.signal?.aborted) {
    throw new SvgOptimizerError("cancelled")
  }

  const readySvg = prepareSvgForRasterization(sanitized, width, height)
  const svgBlob = new Blob([readySvg], { type: "image/svg+xml;charset=utf-8" })
  const objectUrl = URL.createObjectURL(svgBlob)

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      const onAbort = () => {
        el.onload = null
        el.onerror = null
        reject(new SvgOptimizerError("cancelled"))
      }
      if (options.signal?.aborted) {
        onAbort()
        return
      }
      options.signal?.addEventListener("abort", onAbort, { once: true })

      el.onload = () => {
        options.signal?.removeEventListener("abort", onAbort)
        resolve(el)
      }
      el.onerror = () => {
        options.signal?.removeEventListener("abort", onAbort)
        reject(new SvgOptimizerError("rasterFailed", "Failed to decode SVG image"))
      }
      el.decoding = "async"
      el.src = objectUrl
    })

    if (options.signal?.aborted) {
      throw new SvgOptimizerError("cancelled")
    }

    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext("2d")
    if (!ctx) {
      throw new SvgOptimizerError("canvasUnavailable")
    }

    try {
      ctx.clearRect(0, 0, width, height)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = "high"
      ctx.drawImage(img, 0, 0, width, height)

      const mime = options.format === "webp" ? "image/webp" : "image/png"
      const quality =
        options.format === "webp"
          ? Math.max(0.1, Math.min(1, options.quality ?? 0.92))
          : undefined

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (result) => {
            if (!result || result.size === 0) {
              reject(new SvgOptimizerError("rasterFailed", `Canvas failed to encode ${mime}`))
              return
            }
            resolve(result)
          },
          mime,
          quality,
        )
      })

      if (options.signal?.aborted) {
        throw new SvgOptimizerError("cancelled")
      }

      const stem =
        (options.filenameBase || "svg-export")
          .replace(/\.svg$/i, "")
          .replace(/[^\w.-]+/g, "-")
          .replace(/^-+|-+$/g, "") || "svg-export"
      const ext = options.format === "webp" ? "webp" : "png"
      const file = new File([blob], `${stem}-${width}x${height}.${ext}`, { type: mime })

      return {
        file,
        format: options.format,
        width,
        height,
        bytes: file.size,
      }
    } finally {
      canvas.width = 1
      canvas.height = 1
    }
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
