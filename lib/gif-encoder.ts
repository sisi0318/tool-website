export interface RgbaFrame {
  data: Uint8Array | Uint8ClampedArray
  width: number
  height: number
}

export type GifDisposalMethod = 0 | 1 | 2 | 3
export type GifPaletteMode = "per-frame" | "global"

export interface AnimatedGifFrameInput extends RgbaFrame {
  /** Frame delay in milliseconds (rounded to 10ms centiseconds; default 100ms). */
  delayMs?: number
  /** Explicit centisecond delay (0..65535); overrides delayMs when provided. */
  delayCs?: number
  /** Sub-frame X offset inside the logical screen (default 0). */
  left?: number
  /** Sub-frame Y offset inside the logical screen (default 0). */
  top?: number
  /** Disposal method (0..3). Defaults to 2 when frame has transparency, else 1. */
  disposalMethod?: GifDisposalMethod
  /** Write frame pixels using 4-pass GIF interlacing (default false). */
  interlaced?: boolean
}

export interface AnimatedGifEncodeOptions {
  /** Logical screen width; defaults to max (left + width) across frames. */
  width?: number
  /** Logical screen height; defaults to max (top + height) across frames. */
  height?: number
  /**
   * Loop count for NETSCAPE2.0 Application Extension:
   * - `0`: infinite loop (default)
   * - `1..65535`: finite repeat count
   * - `null`: omit NETSCAPE2.0 extension (play once)
   */
  loopCount?: number | null
  /** "per-frame" uses dedicated local color tables; "global" builds one shared palette. */
  paletteMode?: GifPaletteMode
  /** Color palette limit (2..256, default 256). */
  maxColors?: number
  /** Safety budget limits */
  maxFrames?: number
  maxTotalPixels?: number
  maxOutputBytes?: number
  signal?: AbortSignal
  onProgress?: (percent: number) => void
}

export const GIF_ENCODER_LIMITS = {
  maxDimension: 0xffff,
  defaultMaxFrames: 200,
  defaultMaxTotalPixels: 120_000_000,
  defaultMaxOutputBytes: 64 * 1024 * 1024,
} as const

interface IndexedFrame {
  palette: Uint8Array
  pixels: Uint8Array
  transparentIndex?: number
  tableBits: number
  minimumCodeSize: number
}

interface HistogramColor {
  key: number
  count: number
  red: number
  green: number
  blue: number
}

interface ColorBox {
  colors: HistogramColor[]
  count: number
  redTotal: number
  greenTotal: number
  blueTotal: number
  score: number
  splitChannel: "red" | "green" | "blue"
}

const MAX_GIF_DIMENSION = 0xffff
const COLOR_TABLE_SIZE = 256
const TRANSPARENCY_THRESHOLD = 128
const HISTOGRAM_CHANNEL_BITS = 5
const HISTOGRAM_CHANNEL_SHIFT = 8 - HISTOGRAM_CHANNEL_BITS
const HISTOGRAM_SIZE = 1 << (HISTOGRAM_CHANNEL_BITS * 3)

class ByteBuffer {
  private bytes: Uint8Array
  private used = 0

  constructor(initialCapacity = 1024) {
    this.bytes = new Uint8Array(Math.max(16, initialCapacity))
  }

  get length(): number {
    return this.used
  }

  push(value: number): void {
    this.ensureCapacity(this.used + 1)
    this.bytes[this.used] = value
    this.used += 1
  }

  append(values: ArrayLike<number>): void {
    this.ensureCapacity(this.used + values.length)
    this.bytes.set(values, this.used)
    this.used += values.length
  }

  finish(): Uint8Array {
    return this.bytes.slice(0, this.used)
  }

  private ensureCapacity(required: number): void {
    if (required <= this.bytes.length) return

    let capacity = this.bytes.length
    while (capacity < required) capacity *= 2
    const next = new Uint8Array(capacity)
    next.set(this.bytes.subarray(0, this.used))
    this.bytes = next
  }
}

function writeUint16(buffer: ByteBuffer, value: number): void {
  buffer.push(value & 0xff)
  buffer.push((value >>> 8) & 0xff)
}

function colorKey(red: number, green: number, blue: number): number {
  return (red << 16) | (green << 8) | blue
}

function writePaletteColor(palette: Uint8Array, index: number, key: number): void {
  const offset = index * 3
  palette[offset] = (key >>> 16) & 0xff
  palette[offset + 1] = (key >>> 8) & 0xff
  palette[offset + 2] = key & 0xff
}

function histogramKey(red: number, green: number, blue: number): number {
  return (
    ((red >>> HISTOGRAM_CHANNEL_SHIFT) << (HISTOGRAM_CHANNEL_BITS * 2)) |
    ((green >>> HISTOGRAM_CHANNEL_SHIFT) << HISTOGRAM_CHANNEL_BITS) |
    (blue >>> HISTOGRAM_CHANNEL_SHIFT)
  )
}

function buildHistogram(frame: RgbaFrame, pixelCount: number): HistogramColor[] {
  const counts = new Float64Array(HISTOGRAM_SIZE)
  const redTotals = new Float64Array(HISTOGRAM_SIZE)
  const greenTotals = new Float64Array(HISTOGRAM_SIZE)
  const blueTotals = new Float64Array(HISTOGRAM_SIZE)

  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const offset = pixel * 4
    if (frame.data[offset + 3] < TRANSPARENCY_THRESHOLD) continue

    const red = frame.data[offset]
    const green = frame.data[offset + 1]
    const blue = frame.data[offset + 2]
    const key = histogramKey(red, green, blue)
    counts[key] += 1
    redTotals[key] += red
    greenTotals[key] += green
    blueTotals[key] += blue
  }

  const colors: HistogramColor[] = []
  for (let key = 0; key < HISTOGRAM_SIZE; key += 1) {
    const count = counts[key]
    if (count === 0) continue
    colors.push({
      key,
      count,
      red: redTotals[key] / count,
      green: greenTotals[key] / count,
      blue: blueTotals[key] / count,
    })
  }
  return colors
}

function createColorBox(colors: HistogramColor[]): ColorBox {
  let count = 0
  let redTotal = 0
  let greenTotal = 0
  let blueTotal = 0

  for (const color of colors) {
    count += color.count
    redTotal += color.red * color.count
    greenTotal += color.green * color.count
    blueTotal += color.blue * color.count
  }

  const redAverage = redTotal / count
  const greenAverage = greenTotal / count
  const blueAverage = blueTotal / count
  let redError = 0
  let greenError = 0
  let blueError = 0

  for (const color of colors) {
    redError += color.count * (color.red - redAverage) ** 2
    greenError += color.count * (color.green - greenAverage) ** 2
    blueError += color.count * (color.blue - blueAverage) ** 2
  }

  const splitChannel = redError >= greenError && redError >= blueError
    ? "red"
    : greenError >= blueError
      ? "green"
      : "blue"

  return {
    colors,
    count,
    redTotal,
    greenTotal,
    blueTotal,
    score: redError + greenError + blueError,
    splitChannel,
  }
}

function splitColorBox(box: ColorBox): [ColorBox, ColorBox] {
  const channel = box.splitChannel
  const colors = [...box.colors].sort((left, right) => (
    left[channel] - right[channel] || left.key - right.key
  ))
  const midpoint = box.count / 2
  let accumulated = 0
  let splitIndex = colors.length - 1

  for (let index = 0; index < colors.length - 1; index += 1) {
    accumulated += colors[index].count
    if (accumulated >= midpoint) {
      splitIndex = index + 1
      break
    }
  }

  return [
    createColorBox(colors.slice(0, splitIndex)),
    createColorBox(colors.slice(splitIndex)),
  ]
}

const INTERLACE_OFFSETS = [0, 4, 2, 1] as const
const INTERLACE_STEPS = [8, 8, 4, 2] as const

function tableBitsForEntries(entryCount: number): number {
  let bits = 0
  while (bits < 7 && (2 << bits) < entryCount) bits += 1
  return bits
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("GIF encoding cancelled", "AbortError")
  }
}

function quantizeHistogram(colors: HistogramColor[], colorLimit: number): ColorBox[] {
  if (colors.length === 0 || colorLimit < 1) return []

  const boxes = [createColorBox(colors)]
  while (boxes.length < colorLimit) {
    let candidateIndex = -1
    let candidateScore = -1

    for (let index = 0; index < boxes.length; index += 1) {
      const box = boxes[index]
      if (box.colors.length < 2) continue
      if (box.score > candidateScore) {
        candidateIndex = index
        candidateScore = box.score
      }
    }

    if (candidateIndex < 0) break
    const [left, right] = splitColorBox(boxes[candidateIndex])
    boxes.splice(candidateIndex, 1, left, right)
  }
  return boxes
}

function buildAdaptivePalette(
  frame: RgbaFrame,
  pixelCount: number,
  palette: Uint8Array,
  pixels: Uint8Array,
  hasTransparency: boolean,
  maxPaletteEntries = COLOR_TABLE_SIZE,
): void {
  const colorLimit = hasTransparency ? maxPaletteEntries - 1 : maxPaletteEntries
  const boxes = quantizeHistogram(buildHistogram(frame, pixelCount), colorLimit)
  const paletteOffset = hasTransparency ? 1 : 0
  const histogramIndexes = new Uint8Array(HISTOGRAM_SIZE)

  for (let boxIndex = 0; boxIndex < boxes.length; boxIndex += 1) {
    const box = boxes[boxIndex]
    const paletteIndex = paletteOffset + boxIndex
    const offset = paletteIndex * 3
    palette[offset] = Math.round(box.redTotal / box.count)
    palette[offset + 1] = Math.round(box.greenTotal / box.count)
    palette[offset + 2] = Math.round(box.blueTotal / box.count)
    for (const color of box.colors) histogramIndexes[color.key] = paletteIndex
  }

  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const offset = pixel * 4
    if (hasTransparency && frame.data[offset + 3] < TRANSPARENCY_THRESHOLD) {
      pixels[pixel] = 0
      continue
    }
    pixels[pixel] = histogramIndexes[histogramKey(
      frame.data[offset],
      frame.data[offset + 1],
      frame.data[offset + 2],
    )]
  }
}

function buildIndexedFrame(frame: RgbaFrame, maxColors = COLOR_TABLE_SIZE, fixedTableBits?: number): IndexedFrame {
  const pixelCount = frame.width * frame.height
  const exactColors = new Map<number, number>()
  let hasTransparency = false

  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const offset = pixel * 4
    if (frame.data[offset + 3] < TRANSPARENCY_THRESHOLD) {
      hasTransparency = true
      continue
    }

    if (exactColors.size <= maxColors) {
      const key = colorKey(frame.data[offset], frame.data[offset + 1], frame.data[offset + 2])
      if (!exactColors.has(key)) exactColors.set(key, exactColors.size)
    }
  }

  const exactColorLimit = hasTransparency ? maxColors - 1 : maxColors

  if (exactColors.size <= exactColorLimit) {
    const neededEntries = Math.max(2, exactColors.size + (hasTransparency ? 1 : 0))
    const tableBits = fixedTableBits ?? tableBitsForEntries(neededEntries)
    const tableSize = 2 << tableBits
    const palette = new Uint8Array(tableSize * 3)
    const pixels = new Uint8Array(pixelCount)
    const colorIndexes = new Map<number, number>()
    let nextIndex = hasTransparency ? 1 : 0
    for (const key of exactColors.keys()) {
      colorIndexes.set(key, nextIndex)
      writePaletteColor(palette, nextIndex, key)
      nextIndex += 1
    }

    for (let pixel = 0; pixel < pixelCount; pixel += 1) {
      const offset = pixel * 4
      if (hasTransparency && frame.data[offset + 3] < TRANSPARENCY_THRESHOLD) {
        pixels[pixel] = 0
        continue
      }

      const key = colorKey(frame.data[offset], frame.data[offset + 1], frame.data[offset + 2])
      pixels[pixel] = colorIndexes.get(key) ?? 0
    }

    return {
      palette,
      pixels,
      transparentIndex: hasTransparency ? 0 : undefined,
      tableBits,
      minimumCodeSize: Math.max(2, tableBits + 1),
    }
  }

  const tableBits = fixedTableBits ?? tableBitsForEntries(maxColors)
  const tableSize = 2 << tableBits
  const palette = new Uint8Array(tableSize * 3)
  const pixels = new Uint8Array(pixelCount)
  buildAdaptivePalette(frame, pixelCount, palette, pixels, hasTransparency, Math.min(maxColors, tableSize))

  return {
    palette,
    pixels,
    transparentIndex: hasTransparency ? 0 : undefined,
    tableBits,
    minimumCodeSize: Math.max(2, tableBits + 1),
  }
}

function buildGlobalIndexedFrames(
  frames: readonly AnimatedGifFrameInput[],
  maxColors: number,
  signal?: AbortSignal,
): {
  globalPalette: Uint8Array
  tableBits: number
  minimumCodeSize: number
  indexedFrames: IndexedFrame[]
} {
  const exactColors = new Map<number, number>()
  let globalHasTransparency = false
  const frameHasTransparency: boolean[] = []

  for (const frame of frames) {
    assertNotAborted(signal)
    const pixelCount = frame.width * frame.height
    let hasAlpha = false
    for (let pixel = 0; pixel < pixelCount; pixel += 1) {
      const offset = pixel * 4
      if (frame.data[offset + 3] < TRANSPARENCY_THRESHOLD) {
        hasAlpha = true
        globalHasTransparency = true
        continue
      }
      if (exactColors.size <= maxColors) {
        const key = colorKey(frame.data[offset], frame.data[offset + 1], frame.data[offset + 2])
        if (!exactColors.has(key)) exactColors.set(key, exactColors.size)
      }
    }
    frameHasTransparency.push(hasAlpha)
  }

  const exactColorLimit = globalHasTransparency ? maxColors - 1 : maxColors

  if (exactColors.size <= exactColorLimit) {
    const neededEntries = Math.max(2, exactColors.size + (globalHasTransparency ? 1 : 0))
    const tableBits = tableBitsForEntries(neededEntries)
    const tableSize = 2 << tableBits
    const minimumCodeSize = Math.max(2, tableBits + 1)
    const globalPalette = new Uint8Array(tableSize * 3)
    const colorIndexes = new Map<number, number>()
    let nextIndex = globalHasTransparency ? 1 : 0

    for (const key of exactColors.keys()) {
      colorIndexes.set(key, nextIndex)
      writePaletteColor(globalPalette, nextIndex, key)
      nextIndex += 1
    }

    const indexedFrames = frames.map((frame, frameIndex) => {
      assertNotAborted(signal)
      const pixelCount = frame.width * frame.height
      const pixels = new Uint8Array(pixelCount)
      const hasAlpha = frameHasTransparency[frameIndex]
      for (let pixel = 0; pixel < pixelCount; pixel += 1) {
        const offset = pixel * 4
        if (hasAlpha && frame.data[offset + 3] < TRANSPARENCY_THRESHOLD) {
          pixels[pixel] = 0
          continue
        }
        const key = colorKey(frame.data[offset], frame.data[offset + 1], frame.data[offset + 2])
        pixels[pixel] = colorIndexes.get(key) ?? 0
      }
      return {
        palette: globalPalette,
        pixels,
        transparentIndex: hasAlpha ? 0 : undefined,
        tableBits,
        minimumCodeSize,
      }
    })

    return { globalPalette, tableBits, minimumCodeSize, indexedFrames }
  }

  const tableBits = tableBitsForEntries(maxColors)
  const tableSize = 2 << tableBits
  const minimumCodeSize = Math.max(2, tableBits + 1)
  const globalPalette = new Uint8Array(tableSize * 3)
  const counts = new Float64Array(HISTOGRAM_SIZE)
  const redTotals = new Float64Array(HISTOGRAM_SIZE)
  const greenTotals = new Float64Array(HISTOGRAM_SIZE)
  const blueTotals = new Float64Array(HISTOGRAM_SIZE)

  for (const frame of frames) {
    assertNotAborted(signal)
    const pixelCount = frame.width * frame.height
    for (let pixel = 0; pixel < pixelCount; pixel += 1) {
      const offset = pixel * 4
      if (frame.data[offset + 3] < TRANSPARENCY_THRESHOLD) continue
      const red = frame.data[offset]
      const green = frame.data[offset + 1]
      const blue = frame.data[offset + 2]
      const key = histogramKey(red, green, blue)
      counts[key] += 1
      redTotals[key] += red
      greenTotals[key] += green
      blueTotals[key] += blue
    }
  }

  const colors: HistogramColor[] = []
  for (let key = 0; key < HISTOGRAM_SIZE; key += 1) {
    const count = counts[key]
    if (count === 0) continue
    colors.push({
      key,
      count,
      red: redTotals[key] / count,
      green: greenTotals[key] / count,
      blue: blueTotals[key] / count,
    })
  }

  const maxPaletteEntries = Math.min(maxColors, tableSize)
  const colorLimit = globalHasTransparency ? maxPaletteEntries - 1 : maxPaletteEntries
  const boxes = quantizeHistogram(colors, colorLimit)
  const paletteOffset = globalHasTransparency ? 1 : 0
  const histogramIndexes = new Uint8Array(HISTOGRAM_SIZE)

  for (let boxIndex = 0; boxIndex < boxes.length; boxIndex += 1) {
    const box = boxes[boxIndex]
    const paletteIndex = paletteOffset + boxIndex
    const offset = paletteIndex * 3
    globalPalette[offset] = Math.round(box.redTotal / box.count)
    globalPalette[offset + 1] = Math.round(box.greenTotal / box.count)
    globalPalette[offset + 2] = Math.round(box.blueTotal / box.count)
    for (const color of box.colors) histogramIndexes[color.key] = paletteIndex
  }

  const indexedFrames = frames.map((frame, frameIndex) => {
    assertNotAborted(signal)
    const pixelCount = frame.width * frame.height
    const pixels = new Uint8Array(pixelCount)
    const hasAlpha = frameHasTransparency[frameIndex]
    for (let pixel = 0; pixel < pixelCount; pixel += 1) {
      const offset = pixel * 4
      if (hasAlpha && frame.data[offset + 3] < TRANSPARENCY_THRESHOLD) {
        pixels[pixel] = 0
        continue
      }
      pixels[pixel] = histogramIndexes[histogramKey(
        frame.data[offset],
        frame.data[offset + 1],
        frame.data[offset + 2],
      )]
    }
    return {
      palette: globalPalette,
      pixels,
      transparentIndex: hasAlpha ? 0 : undefined,
      tableBits,
      minimumCodeSize,
    }
  })

  return { globalPalette, tableBits, minimumCodeSize, indexedFrames }
}

function interlacePixels(pixels: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(pixels.length)
  let destRow = 0
  for (let pass = 0; pass < 4; pass += 1) {
    for (let y = INTERLACE_OFFSETS[pass]; y < height; y += INTERLACE_STEPS[pass]) {
      const srcStart = y * width
      out.set(pixels.subarray(srcStart, srcStart + width), destRow * width)
      destRow += 1
    }
  }
  return out
}

function encodeLzw(pixels: Uint8Array, minimumCodeSize = 8): Uint8Array {
  const clearCode = 1 << minimumCodeSize
  const endCode = clearCode + 1
  const dictionary = new Map<number, number>()
  const output = new ByteBuffer(Math.max(256, Math.ceil(pixels.length * 0.75)))
  let codeSize = minimumCodeSize + 1
  let nextCode = endCode + 1
  let bitBuffer = 0
  let bitCount = 0

  const writeCode = (code: number) => {
    bitBuffer |= code << bitCount
    bitCount += codeSize

    while (bitCount >= 8) {
      output.push(bitBuffer & 0xff)
      bitBuffer >>>= 8
      bitCount -= 8
    }
  }

  const writeDataCode = (code: number) => {
    writeCode(code)
    // The decoder adds the previous dictionary entry after reading this code,
    // so the wider code size applies to the following code.
    if (codeSize < 12 && nextCode === (1 << codeSize)) codeSize += 1
  }

  writeCode(clearCode)
  let prefix = pixels[0]

  for (let index = 1; index < pixels.length; index += 1) {
    const suffix = pixels[index]
    const key = (prefix << 8) | suffix
    const existingCode = dictionary.get(key)

    if (existingCode !== undefined) {
      prefix = existingCode
      continue
    }

    writeDataCode(prefix)

    if (nextCode < 4096) {
      dictionary.set(key, nextCode)
      nextCode += 1
    } else {
      writeCode(clearCode)
      dictionary.clear()
      codeSize = minimumCodeSize + 1
      nextCode = endCode + 1
    }

    prefix = suffix
  }

  writeDataCode(prefix)
  writeCode(endCode)
  if (bitCount > 0) output.push(bitBuffer & 0xff)
  return output.finish()
}

/** Encode RGBA pixels as a standards-compliant, non-animated GIF89a image. */
export function encodeSingleFrameGif(frame: RgbaFrame): Uint8Array {
  if (
    !Number.isInteger(frame.width) ||
    !Number.isInteger(frame.height) ||
    frame.width < 1 ||
    frame.height < 1 ||
    frame.width > MAX_GIF_DIMENSION ||
    frame.height > MAX_GIF_DIMENSION
  ) {
    throw new Error("INVALID_GIF_DIMENSIONS")
  }

  const pixelCount = frame.width * frame.height
  if (!Number.isSafeInteger(pixelCount) || frame.data.length < pixelCount * 4) {
    throw new Error("INVALID_GIF_PIXEL_DATA")
  }

  const indexed = buildIndexedFrame(frame, COLOR_TABLE_SIZE, 7)
  const imageData = encodeLzw(indexed.pixels, 8)
  const output = new ByteBuffer(6 + 7 + indexed.palette.length + imageData.length)

  output.append([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]) // GIF89a
  writeUint16(output, frame.width)
  writeUint16(output, frame.height)
  output.push(0xf7) // Global color table, 8-bit color resolution, 256 entries
  output.push(0x00) // Background color index
  output.push(0x00) // Pixel aspect ratio
  output.append(indexed.palette)

  if (indexed.transparentIndex !== undefined) {
    output.append([
      0x21, 0xf9, 0x04, 0x01,
      0x00, 0x00,
      indexed.transparentIndex,
      0x00,
    ])
  }

  output.push(0x2c) // Image descriptor
  writeUint16(output, 0)
  writeUint16(output, 0)
  writeUint16(output, frame.width)
  writeUint16(output, frame.height)
  output.push(0x00) // Use the global palette; no interlacing
  output.push(0x08) // LZW minimum code size

  for (let offset = 0; offset < imageData.length; offset += 255) {
    const block = imageData.subarray(offset, offset + 255)
    output.push(block.length)
    output.append(block)
  }
  output.push(0x00) // Image data terminator
  output.push(0x3b) // GIF trailer

  return output.finish()
}

function writeImageSubBlocks(output: ByteBuffer, data: Uint8Array): void {
  for (let offset = 0; offset < data.length; offset += 255) {
    const block = data.subarray(offset, offset + 255)
    output.push(block.length)
    output.append(block)
  }
  output.push(0x00) // Block terminator
}

/**
 * Encode one or more RGBA frames into a standards-compliant animated GIF89a stream
 * with optional NETSCAPE2.0 looping, per-frame GCE delays/transparency/disposal,
 * local or shared Median-Cut palettes, optional interlacing, and safety budgets.
 */
export function encodeAnimatedGif(
  frames: readonly AnimatedGifFrameInput[],
  options: AnimatedGifEncodeOptions = {},
): Uint8Array {
  assertNotAborted(options.signal)

  const maxFrames = options.maxFrames ?? GIF_ENCODER_LIMITS.defaultMaxFrames
  const maxTotalPixels = options.maxTotalPixels ?? GIF_ENCODER_LIMITS.defaultMaxTotalPixels
  const maxOutputBytes = options.maxOutputBytes ?? GIF_ENCODER_LIMITS.defaultMaxOutputBytes
  const paletteMode: GifPaletteMode = options.paletteMode ?? "per-frame"
  const maxColors = options.maxColors ?? COLOR_TABLE_SIZE

  if (!Array.isArray(frames) || frames.length === 0) {
    throw new Error("GIF_NO_FRAMES")
  }
  if (frames.length > maxFrames) {
    throw new Error("GIF_FRAME_LIMIT_EXCEEDED")
  }
  if (!Number.isInteger(maxColors) || maxColors < 2 || maxColors > COLOR_TABLE_SIZE) {
    throw new Error("INVALID_GIF_OPTIONS")
  }

  let loopCount: number | null = options.loopCount === undefined ? 0 : options.loopCount
  if (loopCount !== null) {
    if (!Number.isInteger(loopCount) || loopCount < 0 || loopCount > 0xffff) {
      throw new Error("INVALID_GIF_OPTIONS")
    }
  }

  let inferredWidth = 0
  let inferredHeight = 0
  let totalPixels = 0

  for (const frame of frames) {
    const left = frame.left ?? 0
    const top = frame.top ?? 0
    if (
      !Number.isInteger(frame.width) ||
      !Number.isInteger(frame.height) ||
      frame.width < 1 ||
      frame.height < 1 ||
      frame.width > MAX_GIF_DIMENSION ||
      frame.height > MAX_GIF_DIMENSION ||
      !Number.isInteger(left) ||
      !Number.isInteger(top) ||
      left < 0 ||
      top < 0
    ) {
      throw new Error("INVALID_GIF_DIMENSIONS")
    }

    const pixelCount = frame.width * frame.height
    if (!Number.isSafeInteger(pixelCount) || frame.data.length < pixelCount * 4) {
      throw new Error("INVALID_GIF_PIXEL_DATA")
    }
    totalPixels += pixelCount
    if (!Number.isSafeInteger(totalPixels) || totalPixels > maxTotalPixels) {
      throw new Error("GIF_PIXEL_BUDGET_EXCEEDED")
    }

    if (
      (frame.delayMs !== undefined && (!Number.isFinite(frame.delayMs) || frame.delayMs < 0)) ||
      (frame.delayCs !== undefined &&
        (!Number.isFinite(frame.delayCs) || frame.delayCs < 0 || frame.delayCs > 0xffff))
    ) {
      throw new Error("INVALID_GIF_OPTIONS")
    }

    if (
      frame.disposalMethod !== undefined &&
      frame.disposalMethod !== 0 &&
      frame.disposalMethod !== 1 &&
      frame.disposalMethod !== 2 &&
      frame.disposalMethod !== 3
    ) {
      throw new Error("INVALID_GIF_OPTIONS")
    }

    inferredWidth = Math.max(inferredWidth, left + frame.width)
    inferredHeight = Math.max(inferredHeight, top + frame.height)
  }

  const logicalWidth = options.width ?? inferredWidth
  const logicalHeight = options.height ?? inferredHeight

  if (
    !Number.isInteger(logicalWidth) ||
    !Number.isInteger(logicalHeight) ||
    logicalWidth < 1 ||
    logicalHeight < 1 ||
    logicalWidth > MAX_GIF_DIMENSION ||
    logicalHeight > MAX_GIF_DIMENSION
  ) {
    throw new Error("INVALID_GIF_DIMENSIONS")
  }

  for (const frame of frames) {
    const left = frame.left ?? 0
    const top = frame.top ?? 0
    if (left + frame.width > logicalWidth || top + frame.height > logicalHeight) {
      throw new Error("INVALID_GIF_DIMENSIONS")
    }
  }

  const output = new ByteBuffer(Math.max(1024, frames.length * 1024))
  output.append([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]) // GIF89a
  writeUint16(output, logicalWidth)
  writeUint16(output, logicalHeight)

  let globalIndexedFrames: IndexedFrame[] | null = null
  let firstFrameIndexed: IndexedFrame | null = null
  let globalTableBits = 7

  if (paletteMode === "global") {
    const global = buildGlobalIndexedFrames(frames, maxColors, options.signal)
    globalIndexedFrames = global.indexedFrames
    globalTableBits = global.tableBits
    output.push(0x80 | 0x70 | globalTableBits) // Global color table present, 8-bit source resolution
    output.push(0x00) // Background color index
    output.push(0x00) // Pixel aspect ratio
    output.append(global.globalPalette)
  } else {
    firstFrameIndexed = buildIndexedFrame(frames[0], maxColors)
    globalTableBits = firstFrameIndexed.tableBits
    output.push(0x80 | 0x70 | globalTableBits)
    output.push(0x00)
    output.push(0x00)
    output.append(firstFrameIndexed.palette)
  }

  if (loopCount !== null) {
    // Netscape 2.0 Application Extension
    output.append([
      0x21, 0xff, 0x0b,
      0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
      0x03, 0x01,
      loopCount & 0xff,
      (loopCount >>> 8) & 0xff,
      0x00,
    ])
  }

  for (let i = 0; i < frames.length; i += 1) {
    assertNotAborted(options.signal)
    const frame = frames[i]
    const indexed =
      globalIndexedFrames !== null
        ? globalIndexedFrames[i]
        : i === 0 && firstFrameIndexed !== null
          ? firstFrameIndexed
          : buildIndexedFrame(frame, maxColors)

    const useLocalPalette = paletteMode === "per-frame" && i > 0
    const delayCs =
      frame.delayCs !== undefined
        ? Math.max(0, Math.min(0xffff, Math.round(frame.delayCs)))
        : Math.max(0, Math.min(0xffff, Math.round((frame.delayMs ?? 100) / 10)))

    const disposal: GifDisposalMethod =
      frame.disposalMethod ?? (indexed.transparentIndex !== undefined ? 2 : 1)
    const gcePacked =
      ((disposal & 0x07) << 2) | (indexed.transparentIndex !== undefined ? 0x01 : 0x00)

    // Graphic Control Extension
    output.append([
      0x21, 0xf9, 0x04,
      gcePacked,
      delayCs & 0xff,
      (delayCs >>> 8) & 0xff,
      indexed.transparentIndex ?? 0x00,
      0x00,
    ])

    const left = frame.left ?? 0
    const top = frame.top ?? 0
    const interlaced = Boolean(frame.interlaced)

    // Image Descriptor
    output.push(0x2c)
    writeUint16(output, left)
    writeUint16(output, top)
    writeUint16(output, frame.width)
    writeUint16(output, frame.height)
    const imgPacked =
      (useLocalPalette ? 0x80 | indexed.tableBits : 0x00) |
      (interlaced ? 0x40 : 0x00)
    output.push(imgPacked)

    if (useLocalPalette) {
      output.append(indexed.palette)
    }

    const orderedPixels = interlaced
      ? interlacePixels(indexed.pixels, frame.width, frame.height)
      : indexed.pixels
    const compressed = encodeLzw(orderedPixels, indexed.minimumCodeSize)
    output.push(indexed.minimumCodeSize)
    writeImageSubBlocks(output, compressed)

    if (output.length + 1 > maxOutputBytes) {
      throw new Error("GIF_OUTPUT_BUDGET_EXCEEDED")
    }

    options.onProgress?.(Math.round(((i + 1) / frames.length) * 100))
  }

  output.push(0x3b) // GIF trailer
  if (output.length > maxOutputBytes) {
    throw new Error("GIF_OUTPUT_BUDGET_EXCEEDED")
  }
  return output.finish()
}
