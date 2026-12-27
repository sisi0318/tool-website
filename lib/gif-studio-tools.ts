import { zlibSync } from "fflate"
import { crc32 } from "./compression-files"
import type { GifDisposalMethod, GifPaletteMode } from "./gif-encoder"

export const GIF_STUDIO_WORKER_ERR_PREFIX = "GIF_STUDIO_ERR::"

export const GIF_STUDIO_LIMITS = {
  maxInputFileBytes: 30 * 1024 * 1024,
  maxSvgBytes: 2 * 1024 * 1024,
  maxMakerInputFiles: 200,
  maxMakerTotalInputBytes: 150 * 1024 * 1024,
  maxFrames: 200,
  maxFrameEdge: 4096,
  maxFramePixels: 8_000_000,
  maxTotalPixels: 120_000_000,
  maxOutputBytes: 64 * 1024 * 1024,
  minDelayMs: 20,
  maxDelayMs: 60_000,
  defaultDelayMs: 100,
} as const

export type GifStudioErrorCode =
  | "emptyFile"
  | "inputTooLarge"
  | "unsupportedFormat"
  | "corruptGif"
  | "corruptImage"
  | "invalidSvg"
  | "noFrames"
  | "frameLimit"
  | "imageTooLarge"
  | "pixelBudgetExceeded"
  | "outputTooLarge"
  | "invalidOptions"
  | "invalidDataUrl"
  | "animatedContainerUnsupported"
  | "canvasUnavailable"
  | "cancelled"
  | "timeout"
  | "workerFailed"

export class GifStudioError extends Error {
  constructor(
    public readonly code: GifStudioErrorCode,
    public readonly detail = "",
  ) {
    super([code, detail].filter(Boolean).join(": "))
    this.name = "GifStudioError"
  }
}

export type GifStudioTab = "make" | "split"
export type PlaybackOrder = "normal" | "reverse" | "ping-pong"
export type CanvasSizeMode = "first-frame" | "max-bounds" | "custom"
export type CanvasFitMode = "contain" | "cover" | "stretch"
export type CanvasBackgroundMode = "transparent" | "solid"
export type TimingMode = "uniform" | "per-frame"
export type LoopMode = "infinite" | "once" | "custom"
export type DetectedImageContainer = "gif" | "png" | "jpeg" | "webp" | "svg" | "bmp"

export interface GifMakerOptions {
  timingMode: TimingMode
  globalDelayMs: number
  playbackOrder: PlaybackOrder
  loopMode: LoopMode
  loopCount: number
  sizeMode: CanvasSizeMode
  customWidth: number
  customHeight: number
  fitMode: CanvasFitMode
  backgroundMode: CanvasBackgroundMode
  backgroundColor: string
  paletteMode: GifPaletteMode
  maxColors: number
}

export const DEFAULT_GIF_MAKER_OPTIONS: GifMakerOptions = {
  timingMode: "uniform",
  globalDelayMs: 120,
  playbackOrder: "normal",
  loopMode: "infinite",
  loopCount: 3,
  sizeMode: "first-frame",
  customWidth: 480,
  customHeight: 480,
  fitMode: "contain",
  backgroundMode: "transparent",
  backgroundColor: "#ffffff",
  paletteMode: "per-frame",
  maxColors: 256,
}

export interface GifSummary {
  version: "GIF87a" | "GIF89a"
  width: number
  height: number
  frameCount: number
  isAnimated: boolean
  loopCount: number | null
  hasLoopExtension: boolean
}

export interface DecodedGifFrame {
  index: number
  width: number
  height: number
  rgba: Uint8ClampedArray
  delayMs: number
  rawDelayMs: number
  delayCs: number
  delayNormalized: boolean
  disposalMethod: GifDisposalMethod
  hasTransparency: boolean
  transparentIndex: number | null
  interlaced: boolean
  frameLeft: number
  frameTop: number
  frameWidth: number
  frameHeight: number
}

export interface DecodedAnimatedGif {
  version: "GIF87a" | "GIF89a"
  width: number
  height: number
  loopCount: number | null
  hasLoopExtension: boolean
  backgroundColorIndex: number
  totalDurationMs: number
  frames: DecodedGifFrame[]
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const
const INTERLACE_OFFSETS = [0, 4, 2, 1] as const
const INTERLACE_STEPS = [8, 8, 4, 2] as const

function readAscii(bytes: Uint8Array, start: number, end: number): string {
  let out = ""
  const limit = Math.min(bytes.length, end)
  for (let i = start; i < limit; i += 1) {
    out += String.fromCharCode(bytes[i])
  }
  return out
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8)
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  )
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  )
}

export function sanitizeOutputStem(name: string, fallback = "animation"): string {
  const base = name.replace(/\.[^./\\]+$/, "").trim()
  const cleaned = base
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
  return (cleaned || fallback).slice(0, 64)
}

export function formatFrameFilename(prefix: string, index: number, total: number): string {
  const stem = sanitizeOutputStem(prefix, "frame")
  const digits = Math.max(3, String(Math.max(1, total)).length)
  return `${stem}-${String(index + 1).padStart(digits, "0")}.png`
}

export function normalizeHexColor(value: string, fallback = "#ffffff"): string {
  const trimmed = value.trim()
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase()
  const short = /^#([0-9a-fA-F]{3})$/.exec(trimmed)
  if (short) {
    const [r, g, b] = short[1]
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase()
  }
  return fallback
}

export function parseHexColor(hex: string): { r: number; g: number; b: number } {
  const norm = normalizeHexColor(hex, "#ffffff")
  return {
    r: parseInt(norm.slice(1, 3), 16),
    g: parseInt(norm.slice(3, 5), 16),
    b: parseInt(norm.slice(5, 7), 16),
  }
}

export function fpsToDelayMs(fps: number): number {
  if (!Number.isFinite(fps) || fps <= 0) return GIF_STUDIO_LIMITS.defaultDelayMs
  const raw = Math.round(1000 / fps / 10) * 10
  return Math.max(GIF_STUDIO_LIMITS.minDelayMs, Math.min(GIF_STUDIO_LIMITS.maxDelayMs, raw))
}

export function delayMsToFps(delayMs: number): number {
  if (!Number.isFinite(delayMs) || delayMs <= 0) return 10
  return Math.round((1000 / delayMs) * 10) / 10
}

export function buildPlaybackSequence<T>(items: readonly T[], order: PlaybackOrder): T[] {
  if (items.length === 0) return []
  if (order === "normal") return [...items]
  if (order === "reverse") return [...items].reverse()
  if (items.length <= 2) return [...items]
  return [...items, ...items.slice(1, -1).reverse()]
}

export function resolveLoopCountValue(options: Pick<GifMakerOptions, "loopMode" | "loopCount">): number | null {
  if (options.loopMode === "infinite") return 0
  if (options.loopMode === "once") return null
  if (!Number.isInteger(options.loopCount) || options.loopCount < 1 || options.loopCount > 65535) {
    throw new GifStudioError("invalidOptions", "Loop count must be an integer between 1 and 65535")
  }
  return options.loopCount
}

export function validateMakerOptions(options: GifMakerOptions): GifMakerOptions {
  if (
    !Number.isFinite(options.globalDelayMs) ||
    options.globalDelayMs < GIF_STUDIO_LIMITS.minDelayMs ||
    options.globalDelayMs > GIF_STUDIO_LIMITS.maxDelayMs
  ) {
    throw new GifStudioError("invalidOptions", "Delay must be between 20 ms and 60000 ms")
  }
  resolveLoopCountValue(options)
  if (options.sizeMode === "custom") {
    if (
      !Number.isInteger(options.customWidth) ||
      !Number.isInteger(options.customHeight) ||
      options.customWidth < 1 ||
      options.customHeight < 1 ||
      options.customWidth > GIF_STUDIO_LIMITS.maxFrameEdge ||
      options.customHeight > GIF_STUDIO_LIMITS.maxFrameEdge
    ) {
      throw new GifStudioError("imageTooLarge", "Canvas dimensions out of bounds")
    }
    if (options.customWidth * options.customHeight > GIF_STUDIO_LIMITS.maxFramePixels) {
      throw new GifStudioError("pixelBudgetExceeded", "Frame pixel count exceeds 8 MP limit")
    }
  }
  if (!Number.isInteger(options.maxColors) || options.maxColors < 2 || options.maxColors > 256) {
    throw new GifStudioError("invalidOptions", "Palette color count must be between 2 and 256")
  }
  return {
    ...options,
    globalDelayMs: Math.round(options.globalDelayMs / 10) * 10 || GIF_STUDIO_LIMITS.minDelayMs,
    backgroundColor: normalizeHexColor(options.backgroundColor, "#ffffff"),
  }
}

export function resolveMakerCanvasSize(
  frames: readonly { width: number; height: number }[],
  options: Pick<GifMakerOptions, "sizeMode" | "customWidth" | "customHeight">,
): { width: number; height: number } {
  if (frames.length === 0) {
    throw new GifStudioError("noFrames")
  }
  let width: number
  let height: number
  if (options.sizeMode === "custom") {
    width = Math.round(options.customWidth)
    height = Math.round(options.customHeight)
  } else if (options.sizeMode === "max-bounds") {
    width = Math.max(...frames.map((frame) => frame.width))
    height = Math.max(...frames.map((frame) => frame.height))
  } else {
    width = frames[0].width
    height = frames[0].height
  }

  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > GIF_STUDIO_LIMITS.maxFrameEdge ||
    height > GIF_STUDIO_LIMITS.maxFrameEdge
  ) {
    throw new GifStudioError("imageTooLarge")
  }
  if (width * height > GIF_STUDIO_LIMITS.maxFramePixels) {
    throw new GifStudioError("pixelBudgetExceeded")
  }
  return { width, height }
}

export interface FitDrawRect {
  sx: number
  sy: number
  sw: number
  sh: number
  dx: number
  dy: number
  dw: number
  dh: number
}

export function computeFitDrawRect(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  fitMode: CanvasFitMode,
): FitDrawRect {
  if (srcW < 1 || srcH < 1 || dstW < 1 || dstH < 1) {
    throw new GifStudioError("invalidOptions", "Invalid image dimensions")
  }
  if (fitMode === "stretch") {
    return { sx: 0, sy: 0, sw: srcW, sh: srcH, dx: 0, dy: 0, dw: dstW, dh: dstH }
  }
  if (fitMode === "contain") {
    const scale = Math.min(dstW / srcW, dstH / srcH)
    const dw = Math.max(1, Math.round(srcW * scale))
    const dh = Math.max(1, Math.round(srcH * scale))
    const dx = Math.floor((dstW - dw) / 2)
    const dy = Math.floor((dstH - dh) / 2)
    return { sx: 0, sy: 0, sw: srcW, sh: srcH, dx, dy, dw, dh }
  }
  // cover
  const srcRatio = srcW / srcH
  const dstRatio = dstW / dstH
  if (srcRatio > dstRatio) {
    const sw = Math.max(1, srcH * dstRatio)
    const sx = (srcW - sw) / 2
    return { sx, sy: 0, sw, sh: srcH, dx: 0, dy: 0, dw: dstW, dh: dstH }
  }
  const sh = Math.max(1, srcW / dstRatio)
  const sy = (srcH - sh) / 2
  return { sx: 0, sy, sw: srcW, sh, dx: 0, dy: 0, dw: dstW, dh: dstH }
}

/** Pure-TS nearest/bilinear fallback compositor for environments without Canvas 2D. */
export function compositeRgbaFrame(
  srcData: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  fitMode: CanvasFitMode,
  backgroundMode: CanvasBackgroundMode,
  backgroundColor: string,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(dstW * dstH * 4)
  if (backgroundMode === "solid") {
    const { r, g, b } = parseHexColor(backgroundColor)
    for (let i = 0; i < out.length; i += 4) {
      out[i] = r
      out[i + 1] = g
      out[i + 2] = b
      out[i + 3] = 255
    }
  }

  const rect = computeFitDrawRect(srcW, srcH, dstW, dstH, fitMode)
  const xStart = Math.max(0, Math.floor(rect.dx))
  const yStart = Math.max(0, Math.floor(rect.dy))
  const xEnd = Math.min(dstW, Math.ceil(rect.dx + rect.dw))
  const yEnd = Math.min(dstH, Math.ceil(rect.dy + rect.dh))

  for (let y = yStart; y < yEnd; y += 1) {
    const v = (y - rect.dy + 0.5) / rect.dh
    const sy = Math.min(srcH - 1, Math.max(0, Math.floor(rect.sy + v * rect.sh)))
    for (let x = xStart; x < xEnd; x += 1) {
      const u = (x - rect.dx + 0.5) / rect.dw
      const sx = Math.min(srcW - 1, Math.max(0, Math.floor(rect.sx + u * rect.sw)))
      const srcOff = (sy * srcW + sx) * 4
      const dstOff = (y * dstW + x) * 4
      const sa = srcData[srcOff + 3] / 255
      if (sa <= 0) continue
      if (sa >= 1 || out[dstOff + 3] === 0) {
        out[dstOff] = srcData[srcOff]
        out[dstOff + 1] = srcData[srcOff + 1]
        out[dstOff + 2] = srcData[srcOff + 2]
        out[dstOff + 3] = srcData[srcOff + 3]
      } else {
        const da = out[dstOff + 3] / 255
        const oa = sa + da * (1 - sa)
        out[dstOff] = Math.round((srcData[srcOff] * sa + out[dstOff] * da * (1 - sa)) / oa)
        out[dstOff + 1] = Math.round((srcData[srcOff + 1] * sa + out[dstOff + 1] * da * (1 - sa)) / oa)
        out[dstOff + 2] = Math.round((srcData[srcOff + 2] * sa + out[dstOff + 2] * da * (1 - sa)) / oa)
        out[dstOff + 3] = Math.round(oa * 255)
      }
    }
  }
  return out
}

export function detectImageContainer(
  bytes: Uint8Array,
  mime = "",
  name = "",
): DetectedImageContainer | null {
  if (bytes.byteLength >= 6) {
    const header6 = readAscii(bytes, 0, 6)
    if (header6 === "GIF87a" || header6 === "GIF89a") return "gif"
  }
  if (bytes.byteLength >= 8 && PNG_SIGNATURE.every((b, idx) => bytes[idx] === b)) {
    return "png"
  }
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg"
  }
  if (
    bytes.byteLength >= 12 &&
    readAscii(bytes, 0, 4) === "RIFF" &&
    readAscii(bytes, 8, 12) === "WEBP"
  ) {
    return "webp"
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "bmp"
  }
  if (mime === "image/svg+xml" || name.toLowerCase().endsWith(".svg")) {
    return "svg"
  }
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 512))
  if (/^\s*(?:<\?xml[\s\S]*?\?>\s*)?<svg[\s>]/i.test(head)) {
    return "svg"
  }
  return null
}

export function hasWebpAnimationChunks(bytes: Uint8Array): boolean {
  if (
    bytes.byteLength < 12 ||
    readAscii(bytes, 0, 4) !== "RIFF" ||
    readAscii(bytes, 8, 12) !== "WEBP"
  ) {
    return false
  }
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const fourcc = readAscii(bytes, offset, offset + 4)
    const size = readUint32LE(bytes, offset + 4)
    const dataStart = offset + 8
    if (dataStart + size > bytes.length) break
    if (fourcc === "VP8X" && size >= 1 && (bytes[dataStart] & 0x02) !== 0) {
      return true
    }
    if (fourcc === "ANIM" || fourcc === "ANMF") {
      return true
    }
    offset = dataStart + size + (size & 1)
  }
  return false
}

export function hasPngAnimationChunk(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 8 || !PNG_SIGNATURE.every((b, idx) => bytes[idx] === b)) {
    return false
  }
  let offset = 8
  while (offset + 12 <= bytes.length) {
    const length = readUint32BE(bytes, offset)
    const type = readAscii(bytes, offset + 4, offset + 8)
    const next = offset + 12 + length
    if (next > bytes.length) break
    if (type === "acTL") {
      if (length >= 4 && readUint32BE(bytes, offset + 8) > 1) return true
      return false
    }
    if (type === "IDAT" || type === "IEND") break
    offset = next
  }
  return false
}

export function dataUrlToImageFile(dataUrl: string, fallbackName = "incoming-image"): File {
  const trimmed = dataUrl.trim()
  const match = /^data:(image\/[a-z0-9.+-]+)((?:;[a-z0-9_.=-]+)*?)(;base64)?,(.*)$/i.exec(trimmed)
  if (!match) {
    throw new GifStudioError("invalidDataUrl")
  }
  const mime = match[1].toLowerCase()
  const isBase64 = Boolean(match[3])
  const payload = match[4]

  let bytes: Uint8Array<ArrayBuffer>
  try {
    if (isBase64) {
      const normalized = payload.replace(/\s+/g, "")
      if (!normalized || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 !== 0) {
        throw new GifStudioError("invalidDataUrl")
      }
      const binary = atob(normalized)
      bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i)
      }
    } else {
      const decoded = decodeURIComponent(payload)
      bytes = new TextEncoder().encode(decoded) as Uint8Array<ArrayBuffer>
    }
  } catch (cause) {
    if (cause instanceof GifStudioError) throw cause
    throw new GifStudioError("invalidDataUrl")
  }

  if (bytes.byteLength === 0) throw new GifStudioError("emptyFile")
  if (bytes.byteLength > GIF_STUDIO_LIMITS.maxInputFileBytes) {
    throw new GifStudioError("inputTooLarge")
  }

  const extMap: Record<string, string> = {
    "image/gif": "gif",
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/webp": "webp",
    "image/svg+xml": "svg",
    "image/bmp": "bmp",
  }
  const ext = extMap[mime]
  if (!ext) {
    throw new GifStudioError("unsupportedFormat", mime)
  }
  return new File([bytes], `${sanitizeOutputStem(fallbackName, "incoming-image")}.${ext}`, {
    type: mime === "image/jpg" ? "image/jpeg" : mime,
  })
}

function skipGifSubBlocks(bytes: Uint8Array, startOffset: number): number {
  let offset = startOffset
  while (true) {
    if (offset >= bytes.length) {
      throw new GifStudioError("corruptGif", "Unexpected EOF inside GIF sub-block")
    }
    const blockSize = bytes[offset]
    offset += 1
    if (blockSize === 0) return offset
    if (offset + blockSize > bytes.length) {
      throw new GifStudioError("corruptGif", "Truncated GIF sub-block")
    }
    offset += blockSize
  }
}

function readGifSubBlocks(bytes: Uint8Array, startOffset: number): { blocks: Uint8Array[]; nextOffset: number } {
  let offset = startOffset
  const blocks: Uint8Array[] = []
  while (true) {
    if (offset >= bytes.length) {
      throw new GifStudioError("corruptGif", "Unexpected EOF inside GIF sub-block")
    }
    const blockSize = bytes[offset]
    offset += 1
    if (blockSize === 0) return { blocks, nextOffset: offset }
    if (offset + blockSize > bytes.length) {
      throw new GifStudioError("corruptGif", "Truncated GIF sub-block")
    }
    blocks.push(bytes.subarray(offset, offset + blockSize))
    offset += blockSize
  }
}

export function inspectGifSummary(bytes: Uint8Array): GifSummary {
  if (bytes.byteLength < 13) {
    throw new GifStudioError("corruptGif", "GIF header truncated")
  }
  const version = readAscii(bytes, 0, 6)
  if (version !== "GIF87a" && version !== "GIF89a") {
    throw new GifStudioError("corruptGif", "Invalid GIF signature")
  }

  const width = readUint16LE(bytes, 6)
  const height = readUint16LE(bytes, 8)
  if (width < 1 || height < 1) {
    throw new GifStudioError("corruptGif", "Invalid logical screen dimensions")
  }

  const lsdPacked = bytes[10]
  let offset = 13
  if ((lsdPacked & 0x80) !== 0) {
    const gctCount = 2 << (lsdPacked & 0x07)
    if (offset + gctCount * 3 > bytes.length) {
      throw new GifStudioError("corruptGif", "Truncated Global Color Table")
    }
    offset += gctCount * 3
  }

  let frameCount = 0
  let loopCount: number | null = null
  let hasLoopExtension = false

  while (offset < bytes.length) {
    const marker = bytes[offset]
    offset += 1

    if (marker === 0x3b) break
    if (marker === 0x00) continue

    if (marker === 0x21) {
      if (offset >= bytes.length) {
        throw new GifStudioError("corruptGif", "Truncated GIF extension")
      }
      const label = bytes[offset]
      offset += 1
      if (label === 0xff) {
        if (offset >= bytes.length) {
          throw new GifStudioError("corruptGif", "Truncated Application Extension")
        }
        const blockSize = bytes[offset]
        offset += 1
        if (offset + blockSize > bytes.length) {
          throw new GifStudioError("corruptGif", "Truncated Application Extension header")
        }
        const appId = readAscii(bytes, offset, offset + blockSize)
        offset += blockSize
        const { blocks, nextOffset } = readGifSubBlocks(bytes, offset)
        offset = nextOffset
        if ((appId === "NETSCAPE2.0" || appId === "ANIMEXTS1.0") && blocks.length > 0) {
          const sub = blocks[0]
          if (sub.length >= 3 && sub[0] === 0x01) {
            loopCount = sub[1] | (sub[2] << 8)
            hasLoopExtension = true
          }
        }
      } else {
        if (offset >= bytes.length) {
          throw new GifStudioError("corruptGif", "Truncated GIF extension block")
        }
        const blockSize = bytes[offset]
        offset += 1
        if (offset + blockSize > bytes.length) {
          throw new GifStudioError("corruptGif", "Truncated GIF extension payload")
        }
        offset += blockSize
        offset = skipGifSubBlocks(bytes, offset)
      }
      continue
    }

    if (marker === 0x2c) {
      if (offset + 9 > bytes.length) {
        throw new GifStudioError("corruptGif", "Truncated GIF Image Descriptor")
      }
      const imgPacked = bytes[offset + 8]
      offset += 9
      if ((imgPacked & 0x80) !== 0) {
        const lctCount = 2 << (imgPacked & 0x07)
        if (offset + lctCount * 3 > bytes.length) {
          throw new GifStudioError("corruptGif", "Truncated Local Color Table")
        }
        offset += lctCount * 3
      }
      if (offset >= bytes.length) {
        throw new GifStudioError("corruptGif", "Missing LZW minimum code size")
      }
      offset += 1 // minimumCodeSize
      offset = skipGifSubBlocks(bytes, offset)
      frameCount += 1
      if (frameCount > GIF_STUDIO_LIMITS.maxFrames) {
        throw new GifStudioError("frameLimit")
      }
      continue
    }

    throw new GifStudioError("corruptGif", `Unexpected GIF marker 0x${marker.toString(16)}`)
  }

  if (frameCount === 0) {
    throw new GifStudioError("noFrames")
  }

  return {
    version,
    width,
    height,
    frameCount,
    isAnimated: frameCount > 1,
    loopCount,
    hasLoopExtension,
  }
}

function decodeGifLzw(
  chunks: readonly Uint8Array[],
  totalBytes: number,
  minimumCodeSize: number,
  expectedPixels: number,
): Uint8Array {
  if (minimumCodeSize < 2 || minimumCodeSize > 8) {
    throw new GifStudioError("corruptGif", `Invalid LZW minimum code size: ${minimumCodeSize}`)
  }

  const clearCode = 1 << minimumCodeSize
  const endCode = clearCode + 1
  const prefix = new Int16Array(4096)
  const suffix = new Uint8Array(4096)
  const pixelStack = new Uint8Array(4097)
  const output = new Uint8Array(expectedPixels)

  // Flatten chunks into contiguous typed view only once
  const data = new Uint8Array(totalBytes)
  let copyOffset = 0
  for (const chunk of chunks) {
    data.set(chunk, copyOffset)
    copyOffset += chunk.length
  }

  let codeSize = minimumCodeSize + 1
  let codeMask = (1 << codeSize) - 1
  let nextCode = endCode + 1
  let previousCode = -1
  let firstChar = 0
  let outPos = 0

  let bytePos = 0
  let bitBuffer = 0
  let bitCount = 0

  const resetTable = () => {
    codeSize = minimumCodeSize + 1
    codeMask = (1 << codeSize) - 1
    nextCode = endCode + 1
    previousCode = -1
  }

  const readCode = (): number | undefined => {
    while (bitCount < codeSize) {
      if (bytePos >= data.length) return undefined
      bitBuffer |= data[bytePos] << bitCount
      bitCount += 8
      bytePos += 1
    }
    const code = bitBuffer & codeMask
    bitBuffer >>>= codeSize
    bitCount -= codeSize
    return code
  }

  for (let i = 0; i < clearCode; i += 1) {
    prefix[i] = -1
    suffix[i] = i
  }

  while (true) {
    const code = readCode()
    if (code === undefined) {
      if (outPos < expectedPixels) {
        throw new GifStudioError("corruptGif", "Unexpected end of GIF LZW stream")
      }
      break
    }

    if (code === clearCode) {
      resetTable()
      continue
    }

    if (code === endCode) {
      if (outPos < expectedPixels) {
        throw new GifStudioError("corruptGif", "GIF LZW stream ended before completing frame pixels")
      }
      break
    }

    if (code > nextCode || (code === nextCode && previousCode < 0) || (previousCode < 0 && code >= clearCode)) {
      throw new GifStudioError("corruptGif", `Invalid GIF LZW code ${code}`)
    }

    let stackTop = 0
    let inCode = code

    if (code === nextCode) {
      pixelStack[stackTop] = firstChar
      stackTop += 1
      inCode = previousCode
    }

    while (inCode >= clearCode) {
      if (stackTop >= 4096 || inCode >= 4096) {
        throw new GifStudioError("corruptGif", "Corrupt GIF LZW dictionary reference")
      }
      pixelStack[stackTop] = suffix[inCode]
      stackTop += 1
      inCode = prefix[inCode]
      if (inCode < 0) {
        throw new GifStudioError("corruptGif", "Invalid negative LZW prefix pointer")
      }
    }

    firstChar = suffix[inCode]
    pixelStack[stackTop] = firstChar
    stackTop += 1

    if (previousCode >= 0 && nextCode < 4096) {
      prefix[nextCode] = previousCode
      suffix[nextCode] = firstChar
      nextCode += 1
      if (nextCode === 1 << codeSize && codeSize < 12) {
        codeSize += 1
        codeMask = (1 << codeSize) - 1
      }
    }

    previousCode = code

    while (stackTop > 0) {
      stackTop -= 1
      if (outPos < expectedPixels) {
        output[outPos] = pixelStack[stackTop]
        outPos += 1
      }
    }
  }

  return output
}

function deinterlaceGifPixels(pixels: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(pixels.length)
  let srcRow = 0
  for (let pass = 0; pass < 4; pass += 1) {
    for (let y = INTERLACE_OFFSETS[pass]; y < height; y += INTERLACE_STEPS[pass]) {
      const srcStart = srcRow * width
      out.set(pixels.subarray(srcStart, srcStart + width), y * width)
      srcRow += 1
    }
  }
  return out
}

/**
 * Pure TypeScript GIF87a/89a full-canvas compositing decoder.
 * Handles logical screen sizing, global/local color tables, LZW decoding,
 * 4-pass interlacing, transparency, all 4 disposal methods (0/1/2/3),
 * NETSCAPE2.0 loop extension, and browser-standard 0/10ms -> 100ms delay clamping.
 */
export function decodeAnimatedGif(
  bytes: Uint8Array,
  options: {
    maxFrames?: number
    maxFrameEdge?: number
    maxFramePixels?: number
    maxTotalPixels?: number
    signal?: AbortSignal
    onProgress?: (percent: number) => void
  } = {},
): DecodedAnimatedGif {
  if (options.signal?.aborted) {
    throw new GifStudioError("cancelled")
  }
  if (!bytes || bytes.byteLength < 13) {
    throw new GifStudioError("corruptGif", "GIF file too short")
  }
  const version = readAscii(bytes, 0, 6)
  if (version !== "GIF87a" && version !== "GIF89a") {
    throw new GifStudioError("unsupportedFormat", "Not a GIF87a/89a file")
  }

  const maxFrames = options.maxFrames ?? GIF_STUDIO_LIMITS.maxFrames
  const maxFrameEdge = options.maxFrameEdge ?? GIF_STUDIO_LIMITS.maxFrameEdge
  const maxFramePixels = options.maxFramePixels ?? GIF_STUDIO_LIMITS.maxFramePixels
  const maxTotalPixels = options.maxTotalPixels ?? GIF_STUDIO_LIMITS.maxTotalPixels

  const width = readUint16LE(bytes, 6)
  const height = readUint16LE(bytes, 8)
  if (width < 1 || height < 1 || width > maxFrameEdge || height > maxFrameEdge) {
    throw new GifStudioError("imageTooLarge", `GIF canvas ${width}x${height} exceeds limit`)
  }
  const screenPixels = width * height
  if (!Number.isSafeInteger(screenPixels) || screenPixels > maxFramePixels) {
    throw new GifStudioError("pixelBudgetExceeded", `Canvas pixels ${screenPixels} exceed limit`)
  }

  const lsdPacked = bytes[10]
  const backgroundColorIndex = bytes[11]
  let offset = 13

  let globalPalette: Uint8Array | null = null
  if ((lsdPacked & 0x80) !== 0) {
    const gctCount = 2 << (lsdPacked & 0x07)
    const gctBytes = gctCount * 3
    if (offset + gctBytes > bytes.length) {
      throw new GifStudioError("corruptGif", "Truncated Global Color Table")
    }
    globalPalette = bytes.subarray(offset, offset + gctBytes)
    offset += gctBytes
  }

  const canvas = new Uint8ClampedArray(screenPixels * 4)
  const frames: DecodedGifFrame[] = []
  let loopCount: number | null = null
  let hasLoopExtension = false
  let totalCompositedPixels = 0
  let totalDurationMs = 0

  let pendingGce: {
    disposalMethod: GifDisposalMethod
    delayCs: number
    transparentIndex: number | null
  } | null = null

  while (offset < bytes.length) {
    if (options.signal?.aborted) {
      throw new GifStudioError("cancelled")
    }

    const marker = bytes[offset]
    offset += 1

    if (marker === 0x3b) break
    if (marker === 0x00) continue

    if (marker === 0x21) {
      if (offset >= bytes.length) {
        throw new GifStudioError("corruptGif", "Truncated GIF extension")
      }
      const label = bytes[offset]
      offset += 1

      if (label === 0xf9) {
        if (offset >= bytes.length) {
          throw new GifStudioError("corruptGif", "Truncated Graphic Control Extension")
        }
        const blockSize = bytes[offset]
        offset += 1
        if (blockSize !== 4 || offset + 5 > bytes.length) {
          throw new GifStudioError("corruptGif", "Invalid Graphic Control Extension size")
        }
        const gcePacked = bytes[offset]
        const delayCs = readUint16LE(bytes, offset + 1)
        const transIdx = bytes[offset + 3]
        const terminator = bytes[offset + 4]
        if (terminator !== 0x00) {
          throw new GifStudioError("corruptGif", "Invalid Graphic Control Extension terminator")
        }
        const rawDisposal = (gcePacked >>> 2) & 0x07
        const disposalMethod: GifDisposalMethod =
          rawDisposal === 1 || rawDisposal === 2 || rawDisposal === 3 ? rawDisposal : 0
        pendingGce = {
          disposalMethod,
          delayCs,
          transparentIndex: (gcePacked & 0x01) !== 0 ? transIdx : null,
        }
        offset += 5
        continue
      }

      if (label === 0xff) {
        if (offset >= bytes.length) {
          throw new GifStudioError("corruptGif", "Truncated Application Extension")
        }
        const blockSize = bytes[offset]
        offset += 1
        if (offset + blockSize > bytes.length) {
          throw new GifStudioError("corruptGif", "Truncated Application Extension identifier")
        }
        const appId = readAscii(bytes, offset, offset + blockSize)
        offset += blockSize
        const { blocks, nextOffset } = readGifSubBlocks(bytes, offset)
        offset = nextOffset
        if ((appId === "NETSCAPE2.0" || appId === "ANIMEXTS1.0") && blocks.length > 0) {
          const sub = blocks[0]
          if (sub.length >= 3 && sub[0] === 0x01) {
            loopCount = sub[1] | (sub[2] << 8)
            hasLoopExtension = true
          }
        }
        continue
      }

      // Comment / Plain Text / Unknown Extension
      if (offset >= bytes.length) {
        throw new GifStudioError("corruptGif", "Truncated GIF extension payload")
      }
      const extSize = bytes[offset]
      offset += 1
      if (offset + extSize > bytes.length) {
        throw new GifStudioError("corruptGif", "Truncated GIF extension header")
      }
      offset += extSize
      offset = skipGifSubBlocks(bytes, offset)
      continue
    }

    if (marker === 0x2c) {
      if (frames.length + 1 > maxFrames) {
        throw new GifStudioError("frameLimit")
      }
      if (offset + 9 > bytes.length) {
        throw new GifStudioError("corruptGif", "Truncated GIF Image Descriptor")
      }
      const frameLeft = readUint16LE(bytes, offset)
      const frameTop = readUint16LE(bytes, offset + 2)
      const frameWidth = readUint16LE(bytes, offset + 4)
      const frameHeight = readUint16LE(bytes, offset + 6)
      const imgPacked = bytes[offset + 8]
      offset += 9

      if (
        frameWidth < 1 ||
        frameHeight < 1 ||
        frameWidth > maxFrameEdge ||
        frameHeight > maxFrameEdge
      ) {
        throw new GifStudioError("imageTooLarge", `Sub-frame ${frameWidth}x${frameHeight} invalid`)
      }

      const framePixels = frameWidth * frameHeight
      if (!Number.isSafeInteger(framePixels) || framePixels > maxFramePixels) {
        throw new GifStudioError("pixelBudgetExceeded")
      }

      totalCompositedPixels += screenPixels
      if (!Number.isSafeInteger(totalCompositedPixels) || totalCompositedPixels > maxTotalPixels) {
        throw new GifStudioError("pixelBudgetExceeded")
      }

      let activePalette = globalPalette
      if ((imgPacked & 0x80) !== 0) {
        const lctCount = 2 << (imgPacked & 0x07)
        const lctBytes = lctCount * 3
        if (offset + lctBytes > bytes.length) {
          throw new GifStudioError("corruptGif", "Truncated Local Color Table")
        }
        activePalette = bytes.subarray(offset, offset + lctBytes)
        offset += lctBytes
      }

      if (!activePalette) {
        throw new GifStudioError("corruptGif", "GIF frame missing color table")
      }

      if (offset >= bytes.length) {
        throw new GifStudioError("corruptGif", "Missing LZW minimum code size")
      }
      const minimumCodeSize = bytes[offset]
      offset += 1

      const { blocks, nextOffset } = readGifSubBlocks(bytes, offset)
      offset = nextOffset

      let totalCompressedBytes = 0
      for (const block of blocks) totalCompressedBytes += block.length

      let indices = decodeGifLzw(blocks, totalCompressedBytes, minimumCodeSize, framePixels)
      const interlaced = (imgPacked & 0x40) !== 0
      if (interlaced) {
        indices = deinterlaceGifPixels(indices, frameWidth, frameHeight)
      }

      const disposalMethod: GifDisposalMethod = pendingGce?.disposalMethod ?? 0
      const transparentIndex = pendingGce?.transparentIndex ?? null
      const delayCs = pendingGce?.delayCs ?? 0
      const rawDelayMs = delayCs * 10
      const delayNormalized = delayCs <= 1
      const delayMs = delayNormalized ? GIF_STUDIO_LIMITS.defaultDelayMs : rawDelayMs
      pendingGce = null

      const prevCanvas = disposalMethod === 3 ? new Uint8ClampedArray(canvas) : null

      const clipLeft = Math.max(0, frameLeft)
      const clipTop = Math.max(0, frameTop)
      const clipRight = Math.min(width, frameLeft + frameWidth)
      const clipBottom = Math.min(height, frameTop + frameHeight)
      const paletteColorCount = Math.floor(activePalette.length / 3)
      let frameUsedTransparency = false

      for (let dy = clipTop; dy < clipBottom; dy += 1) {
        const sy = dy - frameTop
        const srcRowOffset = sy * frameWidth
        const dstRowOffset = dy * width
        for (let dx = clipLeft; dx < clipRight; dx += 1) {
          const sx = dx - frameLeft
          const colorIdx = indices[srcRowOffset + sx]
          if (transparentIndex !== null && colorIdx === transparentIndex) {
            frameUsedTransparency = true
            continue
          }
          const dstOff = (dstRowOffset + dx) * 4
          if (colorIdx < paletteColorCount) {
            const palOff = colorIdx * 3
            canvas[dstOff] = activePalette[palOff]
            canvas[dstOff + 1] = activePalette[palOff + 1]
            canvas[dstOff + 2] = activePalette[palOff + 2]
            canvas[dstOff + 3] = 255
          } else {
            canvas[dstOff] = 0
            canvas[dstOff + 1] = 0
            canvas[dstOff + 2] = 0
            canvas[dstOff + 3] = 255
          }
        }
      }

      const frameRgba = new Uint8ClampedArray(canvas)
      let hasTransparency = frameUsedTransparency
      if (!hasTransparency) {
        for (let i = 3; i < frameRgba.length; i += 4) {
          if (frameRgba[i] < 255) {
            hasTransparency = true
            break
          }
        }
      }

      frames.push({
        index: frames.length,
        width,
        height,
        rgba: frameRgba,
        delayMs,
        rawDelayMs,
        delayCs,
        delayNormalized,
        disposalMethod,
        hasTransparency,
        transparentIndex,
        interlaced,
        frameLeft,
        frameTop,
        frameWidth,
        frameHeight,
      })
      totalDurationMs += delayMs

      // Apply disposal after rendering frame
      if (disposalMethod === 2) {
        for (let dy = clipTop; dy < clipBottom; dy += 1) {
          const rowStart = (dy * width + clipLeft) * 4
          const rowEnd = (dy * width + clipRight) * 4
          canvas.fill(0, rowStart, rowEnd)
        }
      } else if (disposalMethod === 3 && prevCanvas) {
        canvas.set(prevCanvas)
      }

      options.onProgress?.(Math.min(95, Math.round((offset / bytes.length) * 95)))
      continue
    }

    throw new GifStudioError("corruptGif", `Unexpected GIF marker 0x${marker.toString(16)}`)
  }

  if (frames.length === 0) {
    throw new GifStudioError("noFrames")
  }

  options.onProgress?.(100)

  return {
    version,
    width,
    height,
    loopCount,
    hasLoopExtension,
    backgroundColorIndex,
    totalDurationMs,
    frames,
  }
}

/** Pure TypeScript RGBA -> PNG encoder for Worker fallback & deterministic tests. */
export function encodeRgbaToPng(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    rgba.byteLength !== width * height * 4
  ) {
    throw new GifStudioError("corruptImage", "Invalid RGBA buffer for PNG encoding")
  }
  const srcBytes =
    rgba instanceof Uint8Array
      ? rgba
      : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength)
  const stride = width * 4 + 1
  const raw = new Uint8Array(stride * height)
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride
    raw[rowStart] = 0 // Filter: None
    raw.set(srcBytes.subarray(y * width * 4, (y + 1) * width * 4), rowStart + 1)
  }
  const compressed = zlibSync(raw, { level: 6 })

  const makeChunk = (type: string, data: Uint8Array): Uint8Array => {
    const chunk = new Uint8Array(12 + data.byteLength)
    const view = new DataView(chunk.buffer)
    view.setUint32(0, data.byteLength, false)
    for (let i = 0; i < 4; i += 1) chunk[4 + i] = type.charCodeAt(i)
    chunk.set(data, 8)
    const crc = crc32(chunk.subarray(4, 8 + data.byteLength))
    view.setUint32(8 + data.byteLength, crc, false)
    return chunk
  }

  const ihdr = new Uint8Array(13)
  const ihdrView = new DataView(ihdr.buffer)
  ihdrView.setUint32(0, width, false)
  ihdrView.setUint32(4, height, false)
  ihdr[8] = 8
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
