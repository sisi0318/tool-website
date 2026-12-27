import { describe, expect, it, vi } from "vitest"

import {
  BACKGROUND_PRESETS,
  computeBeautifyLayout,
  computeFrameInsets,
  computeOgCardLayout,
  dataUrlToImageFile,
  DEFAULT_BEAUTIFY_OPTIONS,
  extractDominantColorsFromRgba,
  generateDeterministicNoiseRgba,
  OG_CARD_PRESETS,
  renderBeautifyOnContext,
  SCREENSHOT_BEAUTIFIER_LIMITS,
  ScreenshotBeautifierError,
  unwrapIncomingScreenshotTransfer,
  validateImageFile,
  validateOutputBudget,
  validateSourceDimensions,
  wrapMixedTextLines,
} from "./screenshot-beautifier-tools"
import { en } from "./translations/en"
import { zhScreenshotBeautifier } from "./translations/zh-namespaces/screenshotBeautifier"

function makeSolidOrSplitRgba(
  width: number,
  height: number,
  leftRgba: [number, number, number, number],
  rightRgba?: [number, number, number, number],
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4
      const color = rightRgba && x >= width / 2 ? rightRgba : leftRgba
      data[idx] = color[0]
      data[idx + 1] = color[1]
      data[idx + 2] = color[2]
      data[idx + 3] = color[3]
    }
  }
  return data
}

describe("screenshot-beautifier dominant color extraction & gradient derivation", () => {
  it("extracts distinct dominant primary & secondary colors from a two-tone screenshot", () => {
    const rgba = makeSolidOrSplitRgba(64, 64, [34, 139, 87, 255], [37, 99, 235, 255])
    const result = extractDominantColorsFromRgba(rgba, 64, 64)

    expect(result.primaryHex).toMatch(/^#[0-9a-f]{6}$/)
    expect(result.secondaryHex).toMatch(/^#[0-9a-f]{6}$/)
    expect(result.primaryHex).not.toBe(result.secondaryHex)
    expect(result.palette.length).toBeGreaterThanOrEqual(2)
    expect(result.derivedGradient.useThreeStops).toBe(true)
    expect(result.derivedGradient.color1).toMatch(/^#[0-9a-f]{6}$/)
    expect(result.derivedGradient.color2).toMatch(/^#[0-9a-f]{6}$/)
    expect(result.derivedGradient.color3).toMatch(/^#[0-9a-f]{6}$/)
  })

  it("detects dark-dominant vs light-dominant screenshots accurately", () => {
    const darkRgba = makeSolidOrSplitRgba(32, 32, [15, 23, 42, 255])
    const lightRgba = makeSolidOrSplitRgba(32, 32, [245, 248, 252, 255])

    const darkResult = extractDominantColorsFromRgba(darkRgba, 32, 32)
    const lightResult = extractDominantColorsFromRgba(lightRgba, 32, 32)

    expect(darkResult.isDarkDominant).toBe(true)
    expect(lightResult.isDarkDominant).toBe(false)
    // Monochrome screenshot still derives distinct companion stops
    expect(darkResult.derivedGradient.color1).not.toBe(darkResult.derivedGradient.color3)
  })

  it("falls back gracefully on transparent or empty pixel buffers", () => {
    const transparent = makeSolidOrSplitRgba(16, 16, [0, 0, 0, 0])
    const res1 = extractDominantColorsFromRgba(transparent, 16, 16)
    const res2 = extractDominantColorsFromRgba(new Uint8ClampedArray(0), 0, 0)

    expect(res1.palette.length).toBeGreaterThan(0)
    expect(res2.derivedGradient.color1).toMatch(/^#[0-9a-f]{6}$/)
  })
})

describe("deterministic film grain texture & preset catalog", () => {
  it("generates repeatable deterministic RGBA noise tiles", () => {
    const a = generateDeterministicNoiseRgba(32, 12345)
    const b = generateDeterministicNoiseRgba(32, 12345)
    const c = generateDeterministicNoiseRgba(32, 99999)

    expect(a.length).toBe(32 * 32 * 4)
    expect(Array.from(a)).toEqual(Array.from(b))
    expect(Array.from(a)).not.toEqual(Array.from(c))
  })

  it("exposes at least 10 curated background presets including matcha and transparent", () => {
    expect(BACKGROUND_PRESETS.length).toBeGreaterThanOrEqual(10)
    expect(BACKGROUND_PRESETS.some((p) => p.id === "matcha")).toBe(true)
    expect(BACKGROUND_PRESETS.some((p) => p.id === "transparent" && p.kind === "transparent")).toBe(
      true,
    )
  })
})

describe("window frame insets & multi-aspect layout geometry", () => {
  it("computes accurate frame insets for every window chrome style", () => {
    const none = computeFrameInsets("none", 1)
    expect(none).toEqual({ top: 0, right: 0, bottom: 0, left: 0, headerHeight: 0, borderWidth: 0 })

    const macDark = computeFrameInsets("macos-dark", 1)
    expect(macDark.top).toBe(40)
    expect(macDark.headerHeight).toBe(40)
    expect(macDark.left).toBe(0)

    const browser = computeFrameInsets("browser-light", 1)
    expect(browser.top).toBeGreaterThan(macDark.top)
    expect(browser.headerHeight).toBe(browser.top)

    const glass = computeFrameInsets("glass", 1)
    expect(glass.top).toBe(14)
    expect(glass.left).toBe(14)
    expect(glass.right).toBe(14)
    expect(glass.bottom).toBe(14)

    const solid = computeFrameInsets("solid-frame", 1)
    expect(solid.top).toBeGreaterThan(0)
    expect(solid.bottom).toBeGreaterThan(solid.top)
  })

  it("computes exact auto, 16:9, 3:4, and 1200x630 OG layout geometry", () => {
    const autoPlan = computeBeautifyLayout(
      1000,
      600,
      { ...DEFAULT_BEAUTIFY_OPTIONS, aspectPreset: "auto", padding: 50, frameStyle: "none" },
      1,
    )
    expect(autoPlan.canvasWidth).toBe(1100)
    expect(autoPlan.canvasHeight).toBe(700)
    expect(autoPlan.imageRect).toEqual({ x: 50, y: 50, width: 1000, height: 600 })

    const ratio169 = computeBeautifyLayout(
      1000,
      600,
      { ...DEFAULT_BEAUTIFY_OPTIONS, aspectPreset: "16:9", padding: 60, frameStyle: "macos-dark" },
      2,
    )
    expect(Math.abs(ratio169.canvasWidth / ratio169.canvasHeight - 16 / 9)).toBeLessThan(0.02)
    expect(ratio169.outputWidth).toBe(ratio169.canvasWidth * 2)
    expect(ratio169.outputHeight).toBe(ratio169.canvasHeight * 2)
    // Image aspect ratio is preserved inside the fitted frame
    expect(Math.abs(ratio169.imageRect.width / ratio169.imageRect.height - 1000 / 600)).toBeLessThan(
      0.03,
    )

    const ratio34 = computeBeautifyLayout(
      1200,
      800,
      { ...DEFAULT_BEAUTIFY_OPTIONS, aspectPreset: "3:4", padding: 48, frameStyle: "glass" },
      1,
    )
    expect(Math.abs(ratio34.canvasWidth / ratio34.canvasHeight - 3 / 4)).toBeLessThan(0.02)

    const ogPlan = computeBeautifyLayout(
      1400,
      900,
      { ...DEFAULT_BEAUTIFY_OPTIONS, aspectPreset: "og", padding: 40, frameStyle: "browser-dark" },
      2,
    )
    expect(ogPlan.canvasWidth).toBe(1200)
    expect(ogPlan.canvasHeight).toBe(630)
    expect(ogPlan.outputWidth).toBe(2400)
    expect(ogPlan.outputHeight).toBe(1260)
    expect(ogPlan.imageRect.x).toBeGreaterThanOrEqual(ogPlan.frameRect.x)
    expect(ogPlan.imageRect.y).toBeGreaterThan(ogPlan.frameRect.y)
  })

  it("enforces 8192 px edge and 32 MP total pixel budget protection", () => {
    expect(() => validateSourceDimensions(8193, 500)).toThrow(ScreenshotBeautifierError)
    expect(() => validateSourceDimensions(6000, 6000)).toThrow(ScreenshotBeautifierError)
    expect(() => validateOutputBudget(8193, 100)).toThrow(ScreenshotBeautifierError)
    expect(() => validateOutputBudget(6000, 6000)).toThrow(ScreenshotBeautifierError)

    // 4200x2600 at 2x scale exceeds 8192 px single edge
    expect(() =>
      computeBeautifyLayout(
        4200,
        2600,
        { ...DEFAULT_BEAUTIFY_OPTIONS, aspectPreset: "auto", padding: 64, frameStyle: "none" },
        2,
      ),
    ).toThrow(ScreenshotBeautifierError)

    // Every OG card preset at 2x stays well within 8192 px & 32 MP
    for (const preset of OG_CARD_PRESETS) {
      const plan = computeOgCardLayout({ presetId: preset.id }, 2)
      expect(plan.outputWidth).toBe(preset.width * 2)
      expect(plan.outputHeight).toBe(preset.height * 2)
      expect(plan.outputWidth * plan.outputHeight).toBeLessThanOrEqual(
        SCREENSHOT_BEAUTIFIER_LIMITS.maxOutputPixels,
      )
    }
  })
})

describe("mixed CJK + Latin auto line wrapping & ellipsis truncation", () => {
  // Deterministic mock width: CJK/fullwidth = 20px, ASCII/ellipsis = 10px
  const mockMeasure = (segment: string) => {
    let width = 0
    for (const ch of Array.from(segment)) {
      width += /[\u2E80-\u9FFF\uFF00-\uFFEF]/.test(ch) ? 20 : 10
    }
    return width
  }

  it("wraps CJK character-by-character and keeps closing punctuation off line starts", () => {
    const result = wrapMixedTextLines("纯前端截图美化，支持高清导出。", 120, 4, mockMeasure)
    expect(result.truncated).toBe(false)
    expect(result.lines.length).toBeGreaterThanOrEqual(2)
    for (const line of result.lines) {
      expect(mockMeasure(line)).toBeLessThanOrEqual(120)
      expect(line.startsWith("，")).toBe(false)
      expect(line.startsWith("。")).toBe(false)
    }
  })

  it("wraps English text on word boundaries without splitting short words mid-word", () => {
    const result = wrapMixedTextLines("Pure Canvas 2D screenshot studio", 140, 4, mockMeasure)
    expect(result.truncated).toBe(false)
    expect(result.lines).toEqual(["Pure Canvas 2D", "screenshot", "studio"])
  })

  it("breaks overly long single tokens cleanly within maxWidth", () => {
    const longToken = "https://example.com/very-long-unbroken-segment"
    const result = wrapMixedTextLines(longToken, 120, 6, mockMeasure)
    expect(result.lines.length).toBeGreaterThan(2)
    for (const line of result.lines) {
      expect(mockMeasure(line)).toBeLessThanOrEqual(120)
    }
  })

  it("truncates overflowing mixed CJK/Latin paragraphs with ellipsis fitting maxWidth", () => {
    const text =
      "发布 Release v2.0 版本：支持 Open Graph 1200×630 卡片与自动提取主色渐变背景生成，完全在本地浏览器运行。"
    const result = wrapMixedTextLines(text, 160, 2, mockMeasure)
    expect(result.truncated).toBe(true)
    expect(result.lines).toHaveLength(2)
    expect(result.lines[1].endsWith("…")).toBe(true)
    expect(mockMeasure(result.lines[0])).toBeLessThanOrEqual(160)
    expect(mockMeasure(result.lines[1])).toBeLessThanOrEqual(160)
  })
})

describe("image file & incoming transfer validation", () => {
  it("accepts valid image Files, Blobs, and base64 data URLs", () => {
    const validFile = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", {
      type: "image/png",
    })
    expect(() => validateImageFile(validFile)).not.toThrow()
    expect(unwrapIncomingScreenshotTransfer(validFile)).toBe(validFile)

    const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/webp" })
    const fromBlob = unwrapIncomingScreenshotTransfer(blob)
    expect(fromBlob).toBeInstanceOf(File)
    expect(fromBlob.type).toBe("image/webp")

    const b64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64")
    const fromUrl = dataUrlToImageFile(`data:image/png;base64,${b64}`)
    expect(fromUrl.name).toBe("incoming-screenshot.png")
    expect(fromUrl.size).toBe(8)
  })

  it("rejects non-image files, empty files, oversized files, and invalid data URLs", () => {
    const textFile = new File(["hello"], "notes.txt", { type: "text/plain" })
    expect(() => validateImageFile(textFile)).toThrow(ScreenshotBeautifierError)

    const emptyFile = new File([], "empty.png", { type: "image/png" })
    expect(() => validateImageFile(emptyFile)).toThrow(ScreenshotBeautifierError)

    const oversizedMock = {
      name: "huge.png",
      type: "image/png",
      size: SCREENSHOT_BEAUTIFIER_LIMITS.maxFileBytes + 1,
    }
    try {
      validateImageFile(oversizedMock)
      expect.unreachable("should have thrown fileTooLarge")
    } catch (err) {
      expect(err).toBeInstanceOf(ScreenshotBeautifierError)
      expect((err as ScreenshotBeautifierError).code).toBe("fileTooLarge")
    }

    expect(() => dataUrlToImageFile("not-a-data-url")).toThrow(ScreenshotBeautifierError)
    expect(() => dataUrlToImageFile("data:text/plain;base64,SGVsbG8=")).toThrow(
      ScreenshotBeautifierError,
    )
    expect(() => unwrapIncomingScreenshotTransfer({ arbitrary: true })).toThrow(
      ScreenshotBeautifierError,
    )

    // Strictly reject non-image & empty-MIME Blobs (must never forge .png extension)
    const pdfBlob = new Blob(["%PDF-1.4"], { type: "application/pdf" })
    expect(() => unwrapIncomingScreenshotTransfer(pdfBlob)).toThrow(ScreenshotBeautifierError)

    const textBlob = new Blob(["hello"], { type: "text/plain" })
    expect(() => unwrapIncomingScreenshotTransfer(textBlob)).toThrow(ScreenshotBeautifierError)

    const emptyMimeBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "" })
    expect(() => unwrapIncomingScreenshotTransfer(emptyMimeBlob)).toThrow(
      ScreenshotBeautifierError,
    )

    const emptySizeBlob = new Blob([], { type: "image/png" })
    expect(() => unwrapIncomingScreenshotTransfer(emptySizeBlob)).toThrow(
      ScreenshotBeautifierError,
    )

    // Oversized Blob rejected before constructing File
    const oversizedBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" })
    Object.defineProperty(oversizedBlob, "size", {
      value: SCREENSHOT_BEAUTIFIER_LIMITS.maxFileBytes + 1,
    })
    try {
      unwrapIncomingScreenshotTransfer(oversizedBlob)
      expect.unreachable("should have thrown fileTooLarge")
    } catch (err) {
      expect(err).toBeInstanceOf(ScreenshotBeautifierError)
      expect((err as ScreenshotBeautifierError).code).toBe("fileTooLarge")
    }
  })

  it("clips layered shadows strictly outside frameRect with evenodd so glass bezels stay translucent", () => {
    const rectSpy = vi.fn()
    const clipSpy = vi.fn()
    const mockCtx = {
      font: "",
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      globalAlpha: 1,
      shadowColor: "",
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      textAlign: "left",
      textBaseline: "middle",
      measureText: (text: string) => ({ width: text.length * 10 }),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      fillText: vi.fn(),
      drawImage: vi.fn(),
      beginPath: vi.fn(),
      rect: rectSpy,
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      arcTo: vi.fn(),
      arc: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      clip: clipSpy,
      save: vi.fn(),
      restore: vi.fn(),
      scale: vi.fn(),
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
      createPattern: () => null,
    } as unknown as CanvasRenderingContext2D

    const plan = renderBeautifyOnContext(
      mockCtx,
      {} as CanvasImageSource,
      800,
      500,
      {
        ...DEFAULT_BEAUTIFY_OPTIONS,
        frameStyle: "glass",
        shadowPreset: "standard",
      },
      1,
    )

    expect(rectSpy).toHaveBeenCalledWith(0, 0, plan.canvasWidth, plan.canvasHeight)
    expect(clipSpy).toHaveBeenCalledWith("evenodd")
  })
})

describe("bilingual translations parity", () => {
  it("keeps zhScreenshotBeautifier and en.screenshotBeautifier keys 100% aligned", () => {
    const zhKeys = Object.keys(zhScreenshotBeautifier).sort()
    const enKeys = Object.keys(en.screenshotBeautifier).sort()
    expect(zhKeys).toEqual(enKeys)
  })
})
