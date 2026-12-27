import type { UponSanitizeAttributeHook, UponSanitizeElementHook } from "dompurify"
import {
  buildBadgeSvgMarkup,
  computeSteppedDownsampleSteps,
  dataUrlToImageFile,
  drawBadgeOnContext,
  drawFittedImageOnContext,
  encodePngLayersToIco,
  encodeRgbaToPng,
  FAVICON_LIMITS,
  FAVICON_WORKER_ERR_PREFIX,
  FaviconGeneratorError,
  formatWebManifestJson,
  inspectIcoBinary,
  inspectRasterHeaderDimensions,
  inspectSvgDimensions,
  resolveCornerRadiusPct,
  sliceGraphemes,
  splitGraphemes,
  validateBadgeOptions,
  validateLogoFrameOptions,
  validatePlatformOptions,
  validateSourceDimensions,
  validateWebManifestOptions,
  withSvgRasterDimensions,
  type BadgeDesignOptions,
  type FaviconGeneratorErrorCode,
  type FaviconInputMode,
  type LogoFrameOptions,
  type ParsedIcoArchive,
  type PlatformIconOptions,
  type RasterImageFormat,
  type WebManifestOptions,
} from "./favicon-generator-tools"
import { runWorkerTask, workerTaskCancelledError } from "./worker-task"
import { createZip, type ZipSource } from "./zip-tools"
import type {
  FaviconWorkerRequest,
  FaviconWorkerResponse,
} from "../workers/favicon-generator.worker"

const WORKER_TIMEOUT_MS = 60_000

export interface FaviconTaskContext {
  signal?: AbortSignal
  onProgress?: (progress: { percent: number; stage: "prepare" | "downsample" | "ico" | "zip" }) => void
}

export interface LoadedLogoSource {
  file: File
  format: RasterImageFormat | "svg"
  width: number
  height: number
  sanitizedSvg?: string
  svgModifiedBySanitizer?: boolean
}

export type GeneratedAssetKind = "ico" | "png" | "svg" | "manifest"

export interface GeneratedFaviconAsset {
  id: string
  name: string
  kind: GeneratedAssetKind
  file: File
  sizeLabel: string
  width?: number
  height?: number
  purpose?: "standard" | "apple-touch" | "maskable" | "ico" | "svg" | "manifest"
}

export interface GeneratedFaviconPack {
  assets: GeneratedFaviconAsset[]
  icoArchive: ParsedIcoArchive
  manifestJson: string
  includeSvg: boolean
  elapsedMs: number
  downsampleStepsSummary: {
    to16: number
    to32: number
    to180: number
    to512: number
  }
}

export type UnwrappedIncomingPayload =
  | { kind: "file"; file: File }
  | { kind: "badge-text"; text: string; truncated: boolean }

function isAbortError(cause: unknown): boolean {
  if (!cause) return false
  if (cause instanceof FaviconGeneratorError && cause.code === "cancelled") return true
  if (cause instanceof DOMException && cause.name === "AbortError") return true
  if (cause instanceof Error && cause.name === "AbortError") return true
  return false
}

export function normalizeFaviconGeneratorError(
  cause: unknown,
  fallbackCode: FaviconGeneratorErrorCode = "workerFailed",
): FaviconGeneratorError {
  if (cause instanceof FaviconGeneratorError) return cause
  if (isAbortError(cause)) return new FaviconGeneratorError("cancelled")
  if (cause instanceof Error) {
    if (cause.message.startsWith(FAVICON_WORKER_ERR_PREFIX)) {
      try {
        const parsed = JSON.parse(
          cause.message.slice(FAVICON_WORKER_ERR_PREFIX.length),
        ) as { code?: FaviconGeneratorErrorCode; detail?: string }
        if (parsed.code) return new FaviconGeneratorError(parsed.code, parsed.detail ?? "")
      } catch {
        // Fall through
      }
    }
    if (cause.message === "WORKER_CANVAS_UNAVAILABLE") {
      return new FaviconGeneratorError("canvasUnavailable", "WORKER_CANVAS_UNAVAILABLE")
    }
  }
  return new FaviconGeneratorError(fallbackCode, cause instanceof Error ? cause.message : "")
}

export async function readBlobBytes(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof blob.arrayBuffer === "function") {
    return new Uint8Array(await blob.arrayBuffer()) as Uint8Array<ArrayBuffer>
  }
  if (typeof FileReader !== "undefined") {
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.onerror = () => reject(reader.error ?? new Error("Failed to read Blob"))
      reader.readAsArrayBuffer(blob)
    })
    return new Uint8Array(buffer) as Uint8Array<ArrayBuffer>
  }
  return new Uint8Array(await new Response(blob).arrayBuffer()) as Uint8Array<ArrayBuffer>
}

function isSvgCandidate(file: File, headBytes: Uint8Array): boolean {
  if (file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg")) {
    return true
  }
  const head = new TextDecoder("utf-8", { fatal: false }).decode(headBytes.subarray(0, 512))
  return /^\s*(?:<\?xml[\s\S]*?\?>\s*)?<svg[\s>]/i.test(head)
}

/**
 * Sanitizes an untrusted SVG string via DOMPurify before preview or rasterization,
 * removing scripts, foreignObject, inline event handlers, and external URL references.
 */
export async function sanitizeSvgMarkup(rawSvg: string): Promise<{
  sanitized: string
  modified: boolean
  width: number
  height: number
}> {
  if (new TextEncoder().encode(rawSvg).byteLength > FAVICON_LIMITS.maxSvgBytes) {
    throw new FaviconGeneratorError("inputTooLarge", "SVG exceeds 2 MB limit")
  }
  if (typeof window === "undefined") {
    throw new FaviconGeneratorError("invalidSvg")
  }
  const DOMPurify = (await import("dompurify")).default
  if (!DOMPurify || typeof DOMPurify.sanitize !== "function") {
    throw new FaviconGeneratorError("invalidSvg")
  }

  let removedDuringHook = false
  const attrHook: UponSanitizeAttributeHook = (_node, data) => {
    const name = data.attrName.toLowerCase()
    const val = data.attrValue.trim()
    if (name.startsWith("on")) {
      data.keepAttr = false
      removedDuringHook = true
      return
    }
    if (
      (name === "href" || name === "xlink:href" || name === "src") &&
      val &&
      !val.startsWith("#") &&
      !/^data:image\/(?:png|jpeg|webp);/i.test(val)
    ) {
      data.keepAttr = false
      removedDuringHook = true
      return
    }
    if (/url\(\s*['"]?\s*(?:https?:|javascript:|vbscript:|data:text)/i.test(val)) {
      data.keepAttr = false
      removedDuringHook = true
    }
  }

  const elemHook: UponSanitizeElementHook = (node, data) => {
    if (data.tagName.toLowerCase() === "style" && node.textContent) {
      const cleanedCss = node.textContent
        .replace(/@import\b[^;]*;?/gi, "")
        .replace(/expression\s*\(/gi, "/*blocked*/(")
        .replace(/url\(\s*['"]?\s*(?:https?:|javascript:|vbscript:|data:text)[^)]*\)/gi, "none")
      if (cleanedCss !== node.textContent) {
        node.textContent = cleanedCss
        removedDuringHook = true
      }
    }
  }

  DOMPurify.addHook("uponSanitizeAttribute", attrHook)
  DOMPurify.addHook("uponSanitizeElement", elemHook)
  let sanitized = ""
  let removedCount = 0
  try {
    sanitized = DOMPurify.sanitize(rawSvg, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ["script", "foreignObject", "iframe", "object", "embed", "audio", "video"],
      ALLOW_DATA_ATTR: false,
      ALLOW_UNKNOWN_PROTOCOLS: false,
    })
    removedCount = Array.isArray(DOMPurify.removed) ? DOMPurify.removed.length : 0
  } finally {
    DOMPurify.removeHook("uponSanitizeAttribute", attrHook)
    DOMPurify.removeHook("uponSanitizeElement", elemHook)
  }

  if (!sanitized || !/<svg\b/i.test(sanitized)) {
    throw new FaviconGeneratorError("invalidSvg")
  }
  const dims = inspectSvgDimensions(sanitized)
  return {
    sanitized,
    modified: removedDuringHook || removedCount > 0,
    width: dims.width,
    height: dims.height,
  }
}

export async function loadLogoSourceFile(
  file: File,
  signal?: AbortSignal,
): Promise<LoadedLogoSource> {
  if (signal?.aborted) throw new FaviconGeneratorError("cancelled")
  if (!file || file.size === 0) throw new FaviconGeneratorError("emptyFile")
  if (file.size > FAVICON_LIMITS.maxInputBytes) {
    throw new FaviconGeneratorError("inputTooLarge")
  }

  const bytes = await readBlobBytes(file)
  if (signal?.aborted) throw new FaviconGeneratorError("cancelled")

  if (isSvgCandidate(file, bytes)) {
    if (bytes.byteLength > FAVICON_LIMITS.maxSvgBytes) {
      throw new FaviconGeneratorError("inputTooLarge", "SVG exceeds 2 MB limit")
    }
    const rawSvg = new TextDecoder("utf-8", { fatal: false }).decode(bytes)
    const { sanitized, modified, width, height } = await sanitizeSvgMarkup(rawSvg)
    if (signal?.aborted) throw new FaviconGeneratorError("cancelled")
    const sanitizedFile = new File(
      [sanitized],
      file.name.toLowerCase().endsWith(".svg") ? file.name : `${file.name}.svg`,
      { type: "image/svg+xml" },
    )
    return {
      file: sanitizedFile,
      format: "svg",
      width,
      height,
      sanitizedSvg: sanitized,
      svgModifiedBySanitizer: modified,
    }
  }

  const header = inspectRasterHeaderDimensions(bytes)
  return {
    file,
    format: header.format,
    width: header.width,
    height: header.height,
  }
}

export function createSampleSvgLogoFile(): File {
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">`,
    `  <defs>`,
    `    <linearGradient id="sample-bg" x1="0%" y1="0%" x2="100%" y2="100%">`,
    `      <stop offset="0%" stop-color="#4a8135" />`,
    `      <stop offset="100%" stop-color="#2e5921" />`,
    `    </linearGradient>`,
    `  </defs>`,
    `  <rect width="512" height="512" rx="112" fill="url(#sample-bg)" />`,
    `  <rect x="116" y="116" width="124" height="124" rx="34" fill="#fdfdf5" />`,
    `  <rect x="272" y="116" width="124" height="124" rx="34" fill="#fdfdf5" />`,
    `  <rect x="116" y="272" width="124" height="124" rx="34" fill="#fdfdf5" />`,
    `  <rect x="272" y="272" width="124" height="124" rx="34" fill="#c8e6c9" />`,
    `</svg>`,
  ].join("\n")
  return new File([svg], "sample-logo.svg", { type: "image/svg+xml" })
}

function inferExtensionFromMime(mime: string): string {
  const lower = mime.toLowerCase()
  if (lower.includes("svg")) return "svg"
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg"
  if (lower.includes("webp")) return "webp"
  return "png"
}

export function unwrapIncomingFaviconTransfer(value: unknown): UnwrappedIncomingPayload {
  if (value instanceof File) {
    return { kind: "file", file: value }
  }
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    const ext = inferExtensionFromMime(value.type || "image/png")
    return {
      kind: "file",
      file: new File([value], `incoming-image.${ext}`, { type: value.type || "image/png" }),
    }
  }
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (!trimmed) {
      throw new FaviconGeneratorError("emptyBadgeText")
    }
    if (/^data:/i.test(trimmed)) {
      return { kind: "file", file: dataUrlToImageFile(trimmed, "incoming-image") }
    }
    if (/^(?:<\?xml[\s\S]*?\?>\s*)?<svg[\s>]/i.test(trimmed) || /^<svg\b/i.test(trimmed)) {
      return {
        kind: "file",
        file: new File([trimmed], "incoming-logo.svg", { type: "image/svg+xml" }),
      }
    }
    const bounded = trimmed.slice(0, 256)
    const graphemes = splitGraphemes(bounded)
    if (graphemes.length === 0) {
      throw new FaviconGeneratorError("emptyBadgeText")
    }
    const truncated = graphemes.length > FAVICON_LIMITS.maxBadgeGraphemes || trimmed.length > 256
    return {
      kind: "badge-text",
      text: sliceGraphemes(bounded, FAVICON_LIMITS.maxBadgeGraphemes),
      truncated,
    }
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>
    if (record.file !== undefined) return unwrapIncomingFaviconTransfer(record.file)
    if (typeof record.image === "string") return unwrapIncomingFaviconTransfer(record.image)
    if (typeof record.dataUrl === "string") return unwrapIncomingFaviconTransfer(record.dataUrl)
    if (typeof record.svg === "string") return unwrapIncomingFaviconTransfer(record.svg)
    if (typeof record.text === "string") return unwrapIncomingFaviconTransfer(record.text)
  }
  throw new FaviconGeneratorError("unsupportedFormat")
}

// ============================================================================
// Image Decoding & Master Canvas Rendering
// ============================================================================

async function decodeLogoSourceToCanvasImage(
  logo: LoadedLogoSource,
  signal?: AbortSignal,
): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  if (signal?.aborted) throw new FaviconGeneratorError("cancelled")

  if (logo.format === "svg" && logo.sanitizedSvg) {
    if (typeof document === "undefined" || typeof Image === "undefined") {
      throw new FaviconGeneratorError("canvasUnavailable")
    }
    const rasterSvg = withSvgRasterDimensions(logo.sanitizedSvg, 1024)
    const blob = new Blob([rasterSvg], { type: "image/svg+xml" })
    const url = URL.createObjectURL(blob)
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image()
        const onAbort = () => {
          element.src = ""
          reject(new FaviconGeneratorError("cancelled"))
        }
        signal?.addEventListener("abort", onAbort, { once: true })
        element.onload = () => {
          signal?.removeEventListener("abort", onAbort)
          resolve(element)
        }
        element.onerror = () => {
          signal?.removeEventListener("abort", onAbort)
          reject(new FaviconGeneratorError("invalidSvg"))
        }
        element.src = url
      })
      const w = img.naturalWidth || img.width || 1024
      const h = img.naturalHeight || img.height || 1024
      validateSourceDimensions(w, h)
      return { source: img, width: w, height: h, cleanup: () => {} }
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(logo.file, { imageOrientation: "from-image" })
      validateSourceDimensions(bitmap.width, bitmap.height)
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      }
    } catch (cause) {
      if (cause instanceof FaviconGeneratorError) throw cause
    }
  }

  if (typeof document === "undefined" || typeof Image === "undefined") {
    throw new FaviconGeneratorError("canvasUnavailable")
  }
  const url = URL.createObjectURL(logo.file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image()
      const onAbort = () => {
        element.src = ""
        reject(new FaviconGeneratorError("cancelled"))
      }
      signal?.addEventListener("abort", onAbort, { once: true })
      element.onload = () => {
        signal?.removeEventListener("abort", onAbort)
        resolve(element)
      }
      element.onerror = () => {
        signal?.removeEventListener("abort", onAbort)
        reject(new FaviconGeneratorError("corruptImage"))
      }
      element.src = url
    })
    const w = img.naturalWidth || img.width || logo.width
    const h = img.naturalHeight || img.height || logo.height
    validateSourceDimensions(w, h)
    return { source: img, width: w, height: h, cleanup: () => {} }
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function encodeHtmlCanvasToPngBytes(
  canvas: HTMLCanvasElement,
): Promise<Uint8Array<ArrayBuffer>> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
  if (blob && blob.size > 0) {
    return await readBlobBytes(blob)
  }
  const ctx = canvas.getContext("2d")
  if (ctx && typeof ctx.getImageData === "function") {
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const rgbaBytes = new Uint8Array(
      data.data.buffer,
      data.data.byteOffset,
      data.data.byteLength,
    )
    return encodeRgbaToPng(rgbaBytes, canvas.width, canvas.height)
  }
  throw new FaviconGeneratorError("canvasUnavailable")
}

function resizeHtmlCanvasStep(
  source: HTMLCanvasElement,
  targetSize: number,
): HTMLCanvasElement {
  const next = document.createElement("canvas")
  next.width = targetSize
  next.height = targetSize
  const ctx = next.getContext("2d")
  if (!ctx) throw new FaviconGeneratorError("canvasUnavailable")
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.clearRect(0, 0, targetSize, targetSize)
  ctx.drawImage(source, 0, 0, targetSize, targetSize)
  return next
}

async function steppedDownsampleHtmlCanvas(
  source: HTMLCanvasElement,
  targetSize: number,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  if (signal?.aborted) throw new FaviconGeneratorError("cancelled")
  const steps = computeSteppedDownsampleSteps(
    source.width,
    source.height,
    targetSize,
    targetSize,
  )
  let current = source
  const intermediates: HTMLCanvasElement[] = []
  try {
    for (const step of steps) {
      if (signal?.aborted) throw new FaviconGeneratorError("cancelled")
      const next = resizeHtmlCanvasStep(current, step.width)
      intermediates.push(next)
      current = next
    }
    return await encodeHtmlCanvasToPngBytes(current)
  } finally {
    for (const c of intermediates) {
      c.width = 1
      c.height = 1
    }
  }
}

async function runFaviconWorker(
  request: FaviconWorkerRequest,
  signal?: AbortSignal,
  onProgress?: (pct: number) => void,
): Promise<FaviconWorkerResponse> {
  if (signal?.aborted) throw workerTaskCancelledError()
  if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") {
    throw new FaviconGeneratorError("workerFailed", "WORKER_UNAVAILABLE")
  }
  let worker: Worker
  try {
    worker = new Worker(new URL("../workers/favicon-generator.worker.ts", import.meta.url), {
      type: "module",
    })
  } catch {
    throw new FaviconGeneratorError("workerFailed", "WORKER_UNAVAILABLE")
  }

  const timeoutController = new AbortController()
  let timedOut = false
  const onParentAbort = () => timeoutController.abort()
  signal?.addEventListener("abort", onParentAbort, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    timeoutController.abort()
  }, WORKER_TIMEOUT_MS)

  try {
    return await runWorkerTask<FaviconWorkerResponse>(worker, request, {
      signal: timeoutController.signal,
      onProgress,
      transfer: [
        request.standardRgba.buffer,
        request.appleRgba.buffer,
        request.maskableRgba.buffer,
      ],
    })
  } catch (cause) {
    if (timedOut) throw new FaviconGeneratorError("timeout")
    throw normalizeFaviconGeneratorError(cause)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", onParentAbort)
  }
}

async function generateOnMainThread(
  standardCanvas: HTMLCanvasElement,
  appleCanvas: HTMLCanvasElement,
  maskableCanvas: HTMLCanvasElement,
  icoSizes: readonly number[],
  context: FaviconTaskContext,
): Promise<FaviconWorkerResponse> {
  const mip512 = resizeHtmlCanvasStep(standardCanvas, 512)
  const mip256 = resizeHtmlCanvasStep(mip512, 256)
  const mip128 = resizeHtmlCanvasStep(mip256, 128)
  const mip64 = resizeHtmlCanvasStep(mip128, 64)
  const mip32 = resizeHtmlCanvasStep(mip64, 32)
  const mip16 = resizeHtmlCanvasStep(mip32, 16)

  try {
    context.onProgress?.({ percent: 45, stage: "downsample" })
    const pngBySize = new Map<number, Uint8Array<ArrayBuffer>>()
    pngBySize.set(512, await encodeHtmlCanvasToPngBytes(mip512))
    pngBySize.set(32, await encodeHtmlCanvasToPngBytes(mip32))
    pngBySize.set(16, await encodeHtmlCanvasToPngBytes(mip16))

    const png192 = await steppedDownsampleHtmlCanvas(mip256, 192, context.signal)
    if (icoSizes.includes(256)) pngBySize.set(256, await encodeHtmlCanvasToPngBytes(mip256))
    if (icoSizes.includes(128)) pngBySize.set(128, await encodeHtmlCanvasToPngBytes(mip128))
    if (icoSizes.includes(64)) pngBySize.set(64, await encodeHtmlCanvasToPngBytes(mip64))
    if (icoSizes.includes(48)) {
      pngBySize.set(48, await steppedDownsampleHtmlCanvas(mip64, 48, context.signal))
    }

    context.onProgress?.({ percent: 75, stage: "downsample" })
    const png180 = await steppedDownsampleHtmlCanvas(appleCanvas, 180, context.signal)
    const pngMaskable512 = await steppedDownsampleHtmlCanvas(maskableCanvas, 512, context.signal)

    context.onProgress?.({ percent: 90, stage: "ico" })
    const icoBytes = encodePngLayersToIco(
      icoSizes.map((size) => {
        const bytes = pngBySize.get(size)
        if (!bytes) throw new FaviconGeneratorError("invalidIcoLayers")
        return { size, pngBytes: bytes }
      }),
    )

    return {
      icoBytes,
      png16: pngBySize.get(16)!,
      png32: pngBySize.get(32)!,
      png180,
      png192,
      png512: pngBySize.get(512)!,
      pngMaskable512,
    }
  } finally {
    for (const c of [mip512, mip256, mip128, mip64, mip32, mip16]) {
      c.width = 1
      c.height = 1
    }
  }
}

export interface GenerateFaviconPackInput {
  mode: FaviconInputMode
  badgeOptions: BadgeDesignOptions
  logoSource: LoadedLogoSource | null
  logoFrameOptions: LogoFrameOptions
  platformOptions: PlatformIconOptions
  manifestOptions: WebManifestOptions
}

export async function generateFaviconPack(
  input: GenerateFaviconPackInput,
  context: FaviconTaskContext = {},
): Promise<GeneratedFaviconPack> {
  if (context.signal?.aborted) throw new FaviconGeneratorError("cancelled")
  if (typeof document === "undefined") {
    throw new FaviconGeneratorError("canvasUnavailable")
  }
  const started = performance.now()
  const platform = validatePlatformOptions(input.platformOptions)
  const manifest = validateWebManifestOptions(input.manifestOptions)

  const STANDARD_SIZE = 1024
  const APPLE_SIZE = 720
  const MASKABLE_SIZE = 1024

  const standardCanvas = document.createElement("canvas")
  const appleCanvas = document.createElement("canvas")
  const maskableCanvas = document.createElement("canvas")
  standardCanvas.width = STANDARD_SIZE
  standardCanvas.height = STANDARD_SIZE
  appleCanvas.width = APPLE_SIZE
  appleCanvas.height = APPLE_SIZE
  maskableCanvas.width = MASKABLE_SIZE
  maskableCanvas.height = MASKABLE_SIZE

  let cleanupDecoded: (() => void) | undefined
  let includeSvg = false
  let svgText: string | null = null

  try {
    context.onProgress?.({ percent: 10, stage: "prepare" })
    const stdCtx = standardCanvas.getContext("2d")
    const appleCtx = appleCanvas.getContext("2d")
    const maskCtx = maskableCanvas.getContext("2d")
    if (!stdCtx || !appleCtx || !maskCtx) {
      throw new FaviconGeneratorError("canvasUnavailable")
    }

    if (input.mode === "badge") {
      const badge = validateBadgeOptions(input.badgeOptions)
      drawBadgeOnContext(stdCtx, STANDARD_SIZE, badge)
      drawBadgeOnContext(appleCtx, APPLE_SIZE, badge, {
        backdropColor: platform.appleBackgroundColor,
        insetPct: platform.applePaddingPct,
      })
      drawBadgeOnContext(maskCtx, MASKABLE_SIZE, badge, {
        backdropColor: platform.maskableBackgroundColor,
        insetPct: platform.maskablePaddingPct,
      })
      if (badge.includeSvg) {
        includeSvg = true
        svgText = buildBadgeSvgMarkup(badge, 512)
      }
    } else {
      if (!input.logoSource) {
        throw new FaviconGeneratorError("missingLogo")
      }
      const frame = validateLogoFrameOptions(input.logoFrameOptions)
      const decoded = await decodeLogoSourceToCanvasImage(input.logoSource, context.signal)
      cleanupDecoded = decoded.cleanup
      if (context.signal?.aborted) throw new FaviconGeneratorError("cancelled")

      drawFittedImageOnContext(stdCtx, STANDARD_SIZE, decoded.source, decoded.width, decoded.height, {
        bgStyle: frame.bgStyle,
        bgColor: frame.bgColor,
        bgColorEnd: frame.bgColorEnd,
        gradientAngleDeg: frame.gradientAngleDeg,
        paddingPct: frame.paddingPct,
        cornerRadiusPct: resolveCornerRadiusPct(frame.shape, frame.cornerRadiusPct),
      })
      drawFittedImageOnContext(appleCtx, APPLE_SIZE, decoded.source, decoded.width, decoded.height, {
        bgStyle: "solid",
        bgColor: platform.appleBackgroundColor,
        bgColorEnd: platform.appleBackgroundColor,
        gradientAngleDeg: 0,
        paddingPct: platform.applePaddingPct,
        cornerRadiusPct: 0,
      })
      drawFittedImageOnContext(
        maskCtx,
        MASKABLE_SIZE,
        decoded.source,
        decoded.width,
        decoded.height,
        {
          bgStyle: "solid",
          bgColor: platform.maskableBackgroundColor,
          bgColorEnd: platform.maskableBackgroundColor,
          gradientAngleDeg: 0,
          paddingPct: platform.maskablePaddingPct,
          cornerRadiusPct: 0,
        },
      )

      if (frame.includeSvg && input.logoSource.format === "svg" && input.logoSource.sanitizedSvg) {
        includeSvg = true
        svgText = input.logoSource.sanitizedSvg
      }
    }

    if (context.signal?.aborted) throw new FaviconGeneratorError("cancelled")

    let workerOutput: FaviconWorkerResponse
    const canTryWorker =
      typeof Worker !== "undefined" &&
      typeof OffscreenCanvas !== "undefined" &&
      typeof stdCtx.getImageData === "function" &&
      typeof appleCtx.getImageData === "function" &&
      typeof maskCtx.getImageData === "function"

    if (canTryWorker) {
      try {
        const stdData = stdCtx.getImageData(0, 0, STANDARD_SIZE, STANDARD_SIZE).data
        const appleData = appleCtx.getImageData(0, 0, APPLE_SIZE, APPLE_SIZE).data
        const maskData = maskCtx.getImageData(0, 0, MASKABLE_SIZE, MASKABLE_SIZE).data
        workerOutput = await runFaviconWorker(
          {
            standardRgba: stdData,
            standardSize: STANDARD_SIZE,
            appleRgba: appleData,
            appleSize: APPLE_SIZE,
            maskableRgba: maskData,
            maskableSize: MASKABLE_SIZE,
            icoSizes: platform.icoSizes,
          },
          context.signal,
          (pct) => {
            context.onProgress?.({
              percent: pct,
              stage: pct >= 85 ? "ico" : "downsample",
            })
          },
        )
      } catch (cause) {
        const normalized = normalizeFaviconGeneratorError(cause)
        if (
          normalized.code === "workerFailed" ||
          (normalized.code === "canvasUnavailable" &&
            normalized.detail.includes("WORKER_CANVAS_UNAVAILABLE"))
        ) {
          workerOutput = await generateOnMainThread(
            standardCanvas,
            appleCanvas,
            maskableCanvas,
            platform.icoSizes,
            context,
          )
        } else {
          throw normalized
        }
      }
    } else {
      workerOutput = await generateOnMainThread(
        standardCanvas,
        appleCanvas,
        maskableCanvas,
        platform.icoSizes,
        context,
      )
    }

    if (context.signal?.aborted) throw new FaviconGeneratorError("cancelled")

    const icoArchive = inspectIcoBinary(workerOutput.icoBytes)
    const manifestJson = formatWebManifestJson(manifest)

    const assets: GeneratedFaviconAsset[] = [
      {
        id: "ico",
        name: "favicon.ico",
        kind: "ico",
        file: new File([workerOutput.icoBytes], "favicon.ico", { type: "image/x-icon" }),
        sizeLabel: platform.icoSizes.map((s) => `${s}×${s}`).join(" / "),
        purpose: "ico",
      },
      {
        id: "png-16",
        name: "favicon-16x16.png",
        kind: "png",
        file: new File([workerOutput.png16], "favicon-16x16.png", { type: "image/png" }),
        sizeLabel: "16 × 16 px",
        width: 16,
        height: 16,
        purpose: "standard",
      },
      {
        id: "png-32",
        name: "favicon-32x32.png",
        kind: "png",
        file: new File([workerOutput.png32], "favicon-32x32.png", { type: "image/png" }),
        sizeLabel: "32 × 32 px",
        width: 32,
        height: 32,
        purpose: "standard",
      },
      {
        id: "apple-touch",
        name: "apple-touch-icon.png",
        kind: "png",
        file: new File([workerOutput.png180], "apple-touch-icon.png", { type: "image/png" }),
        sizeLabel: "180 × 180 px",
        width: 180,
        height: 180,
        purpose: "apple-touch",
      },
      {
        id: "icon-192",
        name: "icon-192.png",
        kind: "png",
        file: new File([workerOutput.png192], "icon-192.png", { type: "image/png" }),
        sizeLabel: "192 × 192 px",
        width: 192,
        height: 192,
        purpose: "standard",
      },
      {
        id: "icon-512",
        name: "icon-512.png",
        kind: "png",
        file: new File([workerOutput.png512], "icon-512.png", { type: "image/png" }),
        sizeLabel: "512 × 512 px",
        width: 512,
        height: 512,
        purpose: "standard",
      },
      {
        id: "icon-maskable-512",
        name: "icon-maskable-512.png",
        kind: "png",
        file: new File([workerOutput.pngMaskable512], "icon-maskable-512.png", {
          type: "image/png",
        }),
        sizeLabel: "512 × 512 px (Maskable)",
        width: 512,
        height: 512,
        purpose: "maskable",
      },
    ]

    if (includeSvg && svgText) {
      assets.push({
        id: "svg",
        name: "favicon.svg",
        kind: "svg",
        file: new File([svgText], "favicon.svg", { type: "image/svg+xml" }),
        sizeLabel: "SVG Vector",
        purpose: "svg",
      })
    }

    assets.push({
      id: "manifest",
      name: manifest.manifestFilename,
      kind: "manifest",
      file: new File([manifestJson], manifest.manifestFilename, {
        type: "application/manifest+json",
      }),
      sizeLabel: "Web App Manifest",
      purpose: "manifest",
    })

    return {
      assets,
      icoArchive,
      manifestJson,
      includeSvg,
      elapsedMs: Math.max(1, Math.round(performance.now() - started)),
      downsampleStepsSummary: {
        to16: computeSteppedDownsampleSteps(STANDARD_SIZE, STANDARD_SIZE, 16, 16).length,
        to32: computeSteppedDownsampleSteps(STANDARD_SIZE, STANDARD_SIZE, 32, 32).length,
        to180: computeSteppedDownsampleSteps(APPLE_SIZE, APPLE_SIZE, 180, 180).length,
        to512: computeSteppedDownsampleSteps(STANDARD_SIZE, STANDARD_SIZE, 512, 512).length,
      },
    }
  } finally {
    cleanupDecoded?.()
    standardCanvas.width = 1
    standardCanvas.height = 1
    appleCanvas.width = 1
    appleCanvas.height = 1
    maskableCanvas.width = 1
    maskableCanvas.height = 1
  }
}

export async function createFaviconZipArchive(
  pack: GeneratedFaviconPack,
  context: FaviconTaskContext = {},
): Promise<File> {
  if (context.signal?.aborted) throw new FaviconGeneratorError("cancelled")
  const sources: ZipSource[] = []
  let totalBytes = 0

  for (let i = 0; i < pack.assets.length; i++) {
    if (context.signal?.aborted) throw new FaviconGeneratorError("cancelled")
    const asset = pack.assets[i]
    const data = await readBlobBytes(asset.file)
    totalBytes += data.byteLength
    if (totalBytes > FAVICON_LIMITS.maxZipOutputBytes) {
      throw new FaviconGeneratorError("outputTooLarge")
    }
    sources.push({ name: asset.name, data })
  }

  try {
    // PNGs and PNG-backed ICOs are already DEFLATE-compressed; store mode avoids
    // spawning redundant deflate workers per asset while keeping ZIP instant.
    const zipBytes = await createZip(sources, {
      level: 0,
      signal: context.signal,
      onProgress: (count) => {
        const pct = Math.round((count / Math.max(1, sources.length)) * 100)
        context.onProgress?.({ percent: pct, stage: "zip" })
      },
    })
    if (zipBytes.byteLength > FAVICON_LIMITS.maxZipOutputBytes) {
      throw new FaviconGeneratorError("outputTooLarge")
    }
    return new File([zipBytes], "favicon-pack.zip", { type: "application/zip" })
  } catch (cause) {
    if (cause instanceof Error && cause.message.includes("cancelled")) {
      throw new FaviconGeneratorError("cancelled")
    }
    if (cause instanceof Error && cause.message.includes("outputLimit")) {
      throw new FaviconGeneratorError("outputTooLarge")
    }
    throw normalizeFaviconGeneratorError(cause, "workerFailed")
  }
}
