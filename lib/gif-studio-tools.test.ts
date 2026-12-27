import { describe, expect, it } from "vitest"
import { encodeAnimatedGif, encodeSingleFrameGif, type AnimatedGifFrameInput } from "./gif-encoder"
import {
  buildPlaybackSequence,
  compositeRgbaFrame,
  computeFitDrawRect,
  dataUrlToImageFile,
  decodeAnimatedGif,
  encodeRgbaToPng,
  GifStudioError,
  hasPngAnimationChunk,
  hasWebpAnimationChunks,
  inspectGifSummary,
  resolveMakerCanvasSize,
} from "./gif-studio-tools"
import { detectTransferRoute, unwrapIncomingGifTransfer, withSvgExplicitDimensions } from "./gif-studio-client"
import { getToolEntry } from "./tools/catalog"

function makeSolidRgba(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
  a = 255,
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r
    data[i + 1] = g
    data[i + 2] = b
    data[i + 3] = a
  }
  return data
}

function getPixel(rgba: Uint8ClampedArray, width: number, x: number, y: number): [number, number, number, number] {
  const off = (y * width + x) * 4
  return [rgba[off], rgba[off + 1], rgba[off + 2], rgba[off + 3]]
}

describe("GIF Studio core encoder & pure-TS decoder", () => {
  it("preserves encodeSingleFrameGif single-frame output & decodes cleanly via decodeAnimatedGif", () => {
    const singleBytes = encodeSingleFrameGif({
      width: 2,
      height: 2,
      data: new Uint8ClampedArray([
        255, 0, 0, 255,
        0, 255, 0, 255,
        0, 0, 255, 255,
        10, 20, 30, 0,
      ]),
    })
    const decoded = decodeAnimatedGif(singleBytes)
    expect(decoded.version).toBe("GIF89a")
    expect(decoded.width).toBe(2)
    expect(decoded.height).toBe(2)
    expect(decoded.hasLoopExtension).toBe(false)
    expect(decoded.loopCount).toBeNull()
    expect(decoded.frames).toHaveLength(1)
    expect(getPixel(decoded.frames[0].rgba, 2, 0, 0)).toEqual([255, 0, 0, 255])
    expect(getPixel(decoded.frames[0].rgba, 2, 1, 0)).toEqual([0, 255, 0, 255])
    expect(getPixel(decoded.frames[0].rgba, 2, 0, 1)).toEqual([0, 0, 255, 255])
    expect(getPixel(decoded.frames[0].rgba, 2, 1, 1)).toEqual([0, 0, 0, 0])
  })

  it("encodes and decodes NETSCAPE2.0 loopCount = 0 (infinite), finite N, and null (once)", () => {
    const f1: AnimatedGifFrameInput = { width: 2, height: 2, data: makeSolidRgba(2, 2, 255, 0, 0), delayMs: 80 }
    const f2: AnimatedGifFrameInput = { width: 2, height: 2, data: makeSolidRgba(2, 2, 0, 255, 0), delayMs: 120 }

    const inf = decodeAnimatedGif(encodeAnimatedGif([f1, f2], { loopCount: 0 }))
    expect(inf.hasLoopExtension).toBe(true)
    expect(inf.loopCount).toBe(0)
    expect(inf.frames.map((f) => f.delayMs)).toEqual([80, 120])

    const finite = decodeAnimatedGif(encodeAnimatedGif([f1, f2], { loopCount: 7 }))
    expect(finite.hasLoopExtension).toBe(true)
    expect(finite.loopCount).toBe(7)

    const once = decodeAnimatedGif(encodeAnimatedGif([f1, f2], { loopCount: null }))
    expect(once.hasLoopExtension).toBe(false)
    expect(once.loopCount).toBeNull()
  })

  it("clamps 0ms / 10ms delays to 100ms while preserving rawDelayMs metadata", () => {
    const frames: AnimatedGifFrameInput[] = [
      { width: 2, height: 2, data: makeSolidRgba(2, 2, 200, 10, 10), delayCs: 0 },
      { width: 2, height: 2, data: makeSolidRgba(2, 2, 10, 200, 10), delayCs: 1 },
      { width: 2, height: 2, data: makeSolidRgba(2, 2, 10, 10, 200), delayCs: 5 },
    ]
    const decoded = decodeAnimatedGif(encodeAnimatedGif(frames))
    expect(decoded.frames.map((f) => f.delayMs)).toEqual([100, 100, 50])
    expect(decoded.frames.map((f) => f.rawDelayMs)).toEqual([0, 10, 50])
    expect(decoded.frames.map((f) => f.delayNormalized)).toEqual([true, true, false])
    expect(decoded.totalDurationMs).toBe(250)
  })

  it("composites Disposal Methods 1 (overlay), 2 (restore background/transparent), 3 (restore previous) & sub-frame offsets accurately", () => {
    // 4x4 logical canvas:
    // Frame 0: full 4x4 RED, disposal = 1 (keep on canvas)
    const frame0: AnimatedGifFrameInput = {
      width: 4,
      height: 4,
      left: 0,
      top: 0,
      data: makeSolidRgba(4, 4, 255, 0, 0, 255),
      delayMs: 100,
      disposalMethod: 1,
    }

    // Frame 1: 2x2 sub-frame at (1, 1) with top-left transparent, other 3 pixels GREEN, disposal = 3 (restore to Frame 0)
    const sub1Data = new Uint8ClampedArray([
      0, 0, 0, 0,     0, 255, 0, 255,
      0, 255, 0, 255, 0, 255, 0, 255,
    ])
    const frame1: AnimatedGifFrameInput = {
      width: 2,
      height: 2,
      left: 1,
      top: 1,
      data: sub1Data,
      delayMs: 120,
      disposalMethod: 3,
    }

    // Frame 2: 2x2 sub-frame at (0, 0) BLUE, disposal = 2 (restore (0,0,2,2) to transparent after Frame 2!)
    const frame2: AnimatedGifFrameInput = {
      width: 2,
      height: 2,
      left: 0,
      top: 0,
      data: makeSolidRgba(2, 2, 0, 0, 255, 255),
      delayMs: 150,
      disposalMethod: 2,
    }

    // Frame 3: 1x1 sub-frame at (3, 3) YELLOW, disposal = 1
    // Note: because Frame 2 had disposal=2 on (0,0,2,2), pixels in (0,0,2,2) MUST now be transparent [0,0,0,0],
    // while pixels outside (0,0,2,2) MUST still be RED from Frame 0 (Frame 1's green was reverted by disposal=3)!
    const frame3: AnimatedGifFrameInput = {
      width: 1,
      height: 1,
      left: 3,
      top: 3,
      data: makeSolidRgba(1, 1, 255, 255, 0, 255),
      delayMs: 200,
      disposalMethod: 1,
    }

    const encoded = encodeAnimatedGif([frame0, frame1, frame2, frame3], {
      width: 4,
      height: 4,
      paletteMode: "per-frame",
      loopCount: 2,
    })
    const decoded = decodeAnimatedGif(encoded)

    expect(decoded.width).toBe(4)
    expect(decoded.height).toBe(4)
    expect(decoded.loopCount).toBe(2)
    expect(decoded.frames).toHaveLength(4)

    // Frame 0: all red
    expect(getPixel(decoded.frames[0].rgba, 4, 0, 0)).toEqual([255, 0, 0, 255])
    expect(getPixel(decoded.frames[0].rgba, 4, 2, 2)).toEqual([255, 0, 0, 255])

    // Frame 1: (1,1) transparent in sub-frame -> stays RED from Frame 0; (2,1) & (2,2) are GREEN
    expect(getPixel(decoded.frames[1].rgba, 4, 1, 1)).toEqual([255, 0, 0, 255])
    expect(getPixel(decoded.frames[1].rgba, 4, 2, 1)).toEqual([0, 255, 0, 255])
    expect(getPixel(decoded.frames[1].rgba, 4, 2, 2)).toEqual([0, 255, 0, 255])
    expect(decoded.frames[1].disposalMethod).toBe(3)

    // Frame 2: (0,0) BLUE, (2,2) reverted back to RED because Frame 1 had disposal=3!
    expect(getPixel(decoded.frames[2].rgba, 4, 0, 0)).toEqual([0, 0, 255, 255])
    expect(getPixel(decoded.frames[2].rgba, 4, 2, 2)).toEqual([255, 0, 0, 255])
    expect(decoded.frames[2].disposalMethod).toBe(2)

    // Frame 3: (0,0) & (1,1) cleared to transparent by Frame 2's disposal=2; (3,0) still RED; (3,3) YELLOW!
    expect(getPixel(decoded.frames[3].rgba, 4, 0, 0)).toEqual([0, 0, 0, 0])
    expect(getPixel(decoded.frames[3].rgba, 4, 1, 1)).toEqual([0, 0, 0, 0])
    expect(getPixel(decoded.frames[3].rgba, 4, 3, 0)).toEqual([255, 0, 0, 255])
    expect(getPixel(decoded.frames[3].rgba, 4, 3, 3)).toEqual([255, 255, 0, 255])
  })

  it("round-trips 4-pass interlaced GIF frames with exact row ordering", () => {
    const width = 4
    const height = 12
    const data = new Uint8ClampedArray(width * height * 4)
    for (let y = 0; y < height; y += 1) {
      const val = (y + 1) * 20
      for (let x = 0; x < width; x += 1) {
        const off = (y * width + x) * 4
        data[off] = val
        data[off + 1] = 255 - val
        data[off + 2] = (y * 17) & 0xff
        data[off + 3] = 255
      }
    }

    const encoded = encodeAnimatedGif(
      [{ width, height, data, interlaced: true, delayMs: 90 }],
      { loopCount: 0 },
    )
    const decoded = decodeAnimatedGif(encoded)
    expect(decoded.frames).toHaveLength(1)
    expect(decoded.frames[0].interlaced).toBe(true)

    for (let y = 0; y < height; y += 1) {
      const expectedR = (y + 1) * 20
      expect(getPixel(decoded.frames[0].rgba, width, 0, y)).toEqual([
        expectedR,
        255 - expectedR,
        (y * 17) & 0xff,
        255,
      ])
    }
  })

  it("quantizes >256-color multi-frame gradients in both per-frame and global palette modes", () => {
    const buildGradient = (shift: number) => {
      const w = 24
      const h = 24
      const data = new Uint8ClampedArray(w * h * 4)
      for (let i = 0; i < w * h; i += 1) {
        const off = i * 4
        data[off] = (i * 3 + shift) & 0xff
        data[off + 1] = (i * 5 + shift) & 0xff
        data[off + 2] = (i * 7 + shift) & 0xff
        data[off + 3] = i % 11 === 0 ? 0 : 255
      }
      return { width: w, height: h, data, delayMs: 80 }
    }

    const frames = [buildGradient(0), buildGradient(60)]
    const perFrameBytes = encodeAnimatedGif(frames, { paletteMode: "per-frame", maxColors: 128 })
    const globalBytes = encodeAnimatedGif(frames, { paletteMode: "global", maxColors: 128 })

    const decodedPerFrame = decodeAnimatedGif(perFrameBytes)
    const decodedGlobal = decodeAnimatedGif(globalBytes)

    expect(decodedPerFrame.frames).toHaveLength(2)
    expect(decodedGlobal.frames).toHaveLength(2)
    // Transparent pixel (0,0) preserved in both modes
    expect(getPixel(decodedPerFrame.frames[0].rgba, 24, 0, 0)[3]).toBe(0)
    expect(getPixel(decodedGlobal.frames[1].rgba, 24, 0, 0)[3]).toBe(0)
    // Shared global palette avoids local color tables on frame 2+
    expect(globalBytes.byteLength).toBeLessThan(perFrameBytes.byteLength)
  })

  it("computes normal, reverse, and ping-pong playback sequences and canvas sizing/fit rects", () => {
    expect(buildPlaybackSequence([1, 2, 3, 4], "normal")).toEqual([1, 2, 3, 4])
    expect(buildPlaybackSequence([1, 2, 3, 4], "reverse")).toEqual([4, 3, 2, 1])
    expect(buildPlaybackSequence([1, 2, 3, 4], "ping-pong")).toEqual([1, 2, 3, 4, 3, 2])
    expect(buildPlaybackSequence([1, 2], "ping-pong")).toEqual([1, 2])
    expect(buildPlaybackSequence([1], "ping-pong")).toEqual([1])

    const dims = [
      { width: 100, height: 80 },
      { width: 240, height: 120 },
    ]
    expect(resolveMakerCanvasSize(dims, { sizeMode: "first-frame", customWidth: 50, customHeight: 50 })).toEqual({
      width: 100,
      height: 80,
    })
    expect(resolveMakerCanvasSize(dims, { sizeMode: "max-bounds", customWidth: 50, customHeight: 50 })).toEqual({
      width: 240,
      height: 120,
    })
    expect(resolveMakerCanvasSize(dims, { sizeMode: "custom", customWidth: 320, customHeight: 180 })).toEqual({
      width: 320,
      height: 180,
    })

    const contain = computeFitDrawRect(200, 100, 100, 100, "contain")
    expect(contain).toEqual({ sx: 0, sy: 0, sw: 200, sh: 100, dx: 0, dy: 25, dw: 100, dh: 50 })

    const composited = compositeRgbaFrame(
      makeSolidRgba(2, 2, 255, 0, 0, 255),
      2,
      2,
      4,
      4,
      "contain",
      "solid",
      "#00ff00",
    )
    expect(composited).toHaveLength(4 * 4 * 4)
    expect(getPixel(composited, 4, 0, 0)).toEqual([255, 0, 0, 255])
  })

  it("rejects malformed/truncated GIF streams & over-budget inputs cleanly without hanging", () => {
    const valid = encodeAnimatedGif([
      { width: 4, height: 4, data: makeSolidRgba(4, 4, 10, 20, 30), delayMs: 60 },
      { width: 4, height: 4, data: makeSolidRgba(4, 4, 40, 50, 60), delayMs: 60 },
    ])

    // Truncate in the middle of sub-blocks / LZW stream
    expect(() => decodeAnimatedGif(valid.subarray(0, 15))).toThrow(GifStudioError)
    expect(() => decodeAnimatedGif(valid.subarray(0, valid.length - 6))).toThrow(GifStudioError)
    expect(() => decodeAnimatedGif(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))).toThrow(
      GifStudioError,
    )
    expect(() => decodeAnimatedGif(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0]))).toThrow(
      GifStudioError,
    )

    // Corrupt LZW stream: inject invalid code >= nextCode
    const forgedHeader = valid.slice(0, valid.length - 12)
    expect(() => decodeAnimatedGif(forgedHeader)).toThrow(GifStudioError)

    // Over frame budget (> 200 frames)
    const manyFrames = Array.from({ length: 201 }, () => ({
      width: 1,
      height: 1,
      data: makeSolidRgba(1, 1, 255, 0, 0),
    }))
    expect(() => encodeAnimatedGif(manyFrames, { maxFrames: 200 })).toThrow("GIF_FRAME_LIMIT_EXCEEDED")

    // Over output byte budget
    expect(() =>
      encodeAnimatedGif(
        [{ width: 10, height: 10, data: makeSolidRgba(10, 10, 100, 150, 200) }],
        { maxOutputBytes: 20 },
      ),
    ).toThrow("GIF_OUTPUT_BUDGET_EXCEEDED")

    // Decode frame budget enforcement
    expect(() => decodeAnimatedGif(valid, { maxFrames: 1 })).toThrow(GifStudioError)
    expect(() => decodeAnimatedGif(valid, { maxTotalPixels: 16 })).toThrow(GifStudioError)
  })

  it("detects animated GIF / WebP / APNG containers and unwraps cross-tool transfer payloads", async () => {
    const gif2Frames = encodeAnimatedGif([
      { width: 2, height: 2, data: makeSolidRgba(2, 2, 255, 0, 0), delayMs: 100 },
      { width: 2, height: 2, data: makeSolidRgba(2, 2, 0, 0, 255), delayMs: 100 },
    ])
    const gif1Frame = encodeSingleFrameGif({
      width: 2,
      height: 2,
      data: makeSolidRgba(2, 2, 255, 0, 0),
    })

    expect(inspectGifSummary(gif2Frames).isAnimated).toBe(true)
    expect(inspectGifSummary(gif1Frame).isAnimated).toBe(false)

    // Animated GIF routes to Splitter
    const animFile = new File([new Uint8Array(gif2Frames)], "anim.gif", { type: "image/gif" })
    const routeAnim = await detectTransferRoute(unwrapIncomingGifTransfer(animFile))
    expect(routeAnim.tab).toBe("split")

    // Static PNG Data URL routes to Maker
    const pngBytes = encodeRgbaToPng(makeSolidRgba(2, 2, 10, 20, 30), 2, 2)
    const dataUrl = `data:image/png;base64,${Buffer.from(pngBytes).toString("base64")}`
    const unwrappedDataUrl = unwrapIncomingGifTransfer(dataUrl)
    expect(unwrappedDataUrl).toHaveLength(1)
    expect(unwrappedDataUrl[0].type).toBe("image/png")
    expect((await detectTransferRoute(unwrappedDataUrl)).tab).toBe("make")

    // File[] routes to Maker
    const pngFile = dataUrlToImageFile(dataUrl, "dot")
    const routeMulti = await detectTransferRoute(unwrapIncomingGifTransfer([animFile, pngFile]))
    expect(routeMulti.tab).toBe("make")
    expect(routeMulti.files).toHaveLength(2)

    const routeStaticGif = await detectTransferRoute(unwrapIncomingGifTransfer(new Blob([new Uint8Array(gif1Frame)], { type: "image/gif" })))
    expect(routeStaticGif.tab).toBe("make")

    // Raw <svg> markup & object wrapper unwrapping ({ file, files, dataUrl, image, svg })
    const rawSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 48"><rect width="64" height="48" fill="red"/></svg>'
    const unwrappedSvg = unwrapIncomingGifTransfer(rawSvg)
    expect(unwrappedSvg).toHaveLength(1)
    expect(unwrappedSvg[0].type).toBe("image/svg+xml")
    expect((await detectTransferRoute(unwrappedSvg)).tab).toBe("make")

    expect(unwrapIncomingGifTransfer({ file: pngFile })).toHaveLength(1)
    expect(unwrapIncomingGifTransfer({ files: [pngFile, animFile] })).toHaveLength(2)
    expect(unwrapIncomingGifTransfer({ dataUrl })[0].type).toBe("image/png")
    expect(unwrapIncomingGifTransfer({ image: rawSvg })[0].type).toBe("image/svg+xml")
    expect(unwrapIncomingGifTransfer({ svg: rawSvg })[0].type).toBe("image/svg+xml")

    // Catalog accepts strictly restricts to ["image"] (never leaks into plain-text tool transfers)
    expect(getToolEntry("gif-studio")?.accepts).toEqual(["image"])

    // Explicit dimension normalization for viewBox-only SVGs
    const normalizedSvg = withSvgExplicitDimensions(rawSvg, 64, 48)
    expect(normalizedSvg).toContain('width="64"')
    expect(normalizedSvg).toContain('height="48"')
    expect(normalizedSvg).toContain('viewBox="0 0 64 48"')
    const missingViewBoxSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="50%" height="50%"><circle cx="10" cy="10" r="8"/></svg>'
    const normalizedMissingVb = withSvgExplicitDimensions(missingViewBoxSvg, 120, 90)
    expect(normalizedMissingVb).toContain('viewBox="0 0 120 90"')
    expect(normalizedMissingVb).toContain('width="120"')
    expect(normalizedMissingVb).toContain('height="90"')

    // WebP ANIM detection
    const fakeAnimWebp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 20, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
      0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0, 0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ])
    expect(hasWebpAnimationChunks(fakeAnimWebp)).toBe(true)

    // APNG acTL detection
    const fakeApng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0, 0, 0, 8, 0x61, 0x63, 0x54, 0x4c, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0,
    ])
    expect(hasPngAnimationChunk(fakeApng)).toBe(true)
    expect(hasPngAnimationChunk(pngBytes)).toBe(false)
  })
})
