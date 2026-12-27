import { describe, expect, it } from "vitest"
import {
  ColorPaletteWcagError,
  SCALE_STOPS,
  buildAccessiblePairingsMatrix,
  buildParsedColorFromOklch,
  escapeXml,
  evaluateCvdSimulations,
  evaluateWcagContrast,
  exportCssVariables,
  exportDesignTokensJson,
  exportPaletteSvg,
  exportTailwindV3,
  exportTailwindV4,
  formatContrastRatio,
  generateOklchScale,
  parseColorValue,
  sanitizeTokenName,
  simulateCvdRgb,
  suggestAccessibleFixes,
} from "./color-palette-wcag-tools"

describe("parseColorValue & gamut detection", () => {
  it("parses HEX (#RGB, #RRGGBB, #RRGGBBAA), rgb/rgba, hsl, oklch, lch, and CSS named colors", () => {
    expect(parseColorValue("#fff").hex).toBe("#ffffff")
    expect(parseColorValue("#106a2f").hex).toBe("#106a2f")
    expect(parseColorValue("106a2f").hex).toBe("#106a2f")

    const hex8 = parseColorValue("#1e293b80")
    expect(hex8.hex).toBe("#1e293b")
    expect(hex8.alpha).toBeCloseTo(128 / 255, 3)

    const rgba = parseColorValue("rgba(16, 106, 47, 0.5)")
    expect(rgba.hex).toBe("#106a2f")
    expect(rgba.alpha).toBeCloseTo(0.5, 4)

    const hsl = parseColorValue("hsl(221, 83%, 53%)")
    expect(hsl.hex).toBe("#2463eb")

    const oklch = parseColorValue("oklch(0.62 0.19 260)")
    expect(oklch.inSrgb).toBe(true)
    expect(oklch.gamut).toBe("srgb")
    expect(oklch.hex).toMatch(/^#[0-9a-f]{6}$/)

    const lch = parseColorValue("lch(50% 40 140)")
    expect(lch.hex).toMatch(/^#[0-9a-f]{6}$/)

    const named = parseColorValue("rebeccapurple")
    expect(named.hex).toBe("#663399")
  })

  it("detects Display-P3 and out-of-gamut OKLCH colors while clamping output to valid sRGB", () => {
    const p3Green = parseColorValue("oklch(0.72 0.27 145)")
    expect(p3Green.inSrgb).toBe(false)
    expect(p3Green.inP3).toBe(true)
    expect(p3Green.gamut).toBe("p3")
    expect(p3Green.hex).toMatch(/^#[0-9a-f]{6}$/)
    expect(p3Green.rgb.r).toBeGreaterThanOrEqual(0)
    expect(p3Green.rgb.r).toBeLessThanOrEqual(1)

    const ultraChroma = buildParsedColorFromOklch({ l: 0.7, c: 0.39, h: 145 })
    expect(ultraChroma.inSrgb).toBe(false)
    expect(ultraChroma.inP3).toBe(false)
    expect(ultraChroma.gamut).toBe("out-of-gamut")
    expect(ultraChroma.hex).toMatch(/^#[0-9a-f]{6}$/)
  })

  it("throws structured ColorPaletteWcagError on empty or invalid color strings", () => {
    expect(() => parseColorValue("")).toThrow(ColorPaletteWcagError)
    try {
      parseColorValue("   ")
    } catch (error) {
      expect((error as ColorPaletteWcagError).code).toBe("emptyInput")
    }

    for (const invalid of ["not-a-color", "#12", "#12345", "#zzzzzz", "rgb(1, 2)", "oklch(foo bar baz)"]) {
      expect(() => parseColorValue(invalid)).toThrow(ColorPaletteWcagError)
    }
  })
})

describe("evaluateWcagContrast & alpha compositing", () => {
  it("computes exact 21.00:1 for black on white and 1.00:1 for identical colors", () => {
    const bw = evaluateWcagContrast("#000000", "#ffffff")
    expect(bw.contrastRatio).toBeCloseTo(21, 5)
    expect(bw.displayRatio).toBe("21.00")
    expect(bw.levels).toEqual({
      aaNormal: true,
      aaLarge: true,
      aaaNormal: true,
      aaaLarge: true,
    })
    expect(bw.grade).toBe("AAA")

    const same = evaluateWcagContrast("#3b82f6", "#3b82f6")
    expect(same.contrastRatio).toBeCloseTo(1, 5)
    expect(same.displayRatio).toBe("1.00")
    expect(same.grade).toBe("Fail")
  })

  it("matches canonical WCAG 2.1 reference contrast ratios", () => {
    // #767676 on #ffffff is the canonical WCAG AA 4.54:1 gray boundary
    const grayPass = evaluateWcagContrast("#767676", "#ffffff")
    expect(grayPass.contrastRatio).toBeCloseTo(4.542, 2)
    expect(grayPass.levels.aaNormal).toBe(true)
    expect(grayPass.levels.aaaNormal).toBe(false)
    expect(grayPass.grade).toBe("AA")

    // #777777 on #ffffff is 4.48:1 -> passes AA Large (3.0) but fails AA Normal (4.5)
    const grayFail = evaluateWcagContrast("#777777", "#ffffff")
    expect(grayFail.contrastRatio).toBeCloseTo(4.478, 2)
    expect(grayFail.levels.aaNormal).toBe(false)
    expect(grayFail.levels.aaLarge).toBe(true)
    expect(grayFail.grade).toBe("AA-Large")

    // Pure blue #0000ff on #ffffff is 8.59:1 -> AAA
    const blue = evaluateWcagContrast("#0000ff", "#ffffff")
    expect(blue.contrastRatio).toBeCloseTo(8.592, 2)
    expect(blue.grade).toBe("AAA")
  })

  it("never rounds display ratio up across WCAG thresholds", () => {
    expect(formatContrastRatio(4.496)).toBe("4.49")
    expect(formatContrastRatio(6.998)).toBe("6.99")
    expect(formatContrastRatio(2.999)).toBe("2.99")
    expect(formatContrastRatio(4.5)).toBe("4.50")
  })

  it("composites translucent foreground over background and translucent background over canvas", () => {
    // 50% black over white -> effective gray #808080 (exact 0.500 -> ~3.95:1)
    const halfBlack = evaluateWcagContrast("rgba(0, 0, 0, 0.5)", "#ffffff")
    expect(halfBlack.alphaComposited).toBe(true)
    expect(halfBlack.effectiveForegroundHex).toBe("#808080")
    expect(halfBlack.contrastRatio).toBeGreaterThan(3.9)
    expect(halfBlack.contrastRatio).toBeLessThan(4.0)
    expect(halfBlack.levels.aaNormal).toBe(false)
    expect(halfBlack.levels.aaLarge).toBe(true)

    // Semi-transparent white background over dark canvas vs light canvas yields different contrast
    const overDarkCanvas = evaluateWcagContrast("#000000", "rgba(255, 255, 255, 0.5)", "#000000")
    const overLightCanvas = evaluateWcagContrast("#000000", "rgba(255, 255, 255, 0.5)", "#ffffff")
    expect(overDarkCanvas.effectiveBackgroundHex).toBe("#808080")
    expect(overLightCanvas.effectiveBackgroundHex).toBe("#ffffff")
    expect(overLightCanvas.contrastRatio).toBeGreaterThan(overDarkCanvas.contrastRatio)
  })
})

describe("suggestAccessibleFixes (OKLCH binary search)", () => {
  it("finds valid sRGB fixes reaching >= 4.5:1 (AA) and >= 7.0:1 (AAA) while keeping Hue close", () => {
    const failing = evaluateWcagContrast("#5eb07c", "#ffffff")
    expect(failing.levels.aaNormal).toBe(false)

    const aaFix = suggestAccessibleFixes(failing, 4.5)
    expect(aaFix.alreadyPasses).toBe(false)
    expect(aaFix.foreground.darker).not.toBeNull()
    expect(aaFix.foreground.lighter).toBeNull() // cannot lighten past #ffffff
    expect(aaFix.foreground.recommended?.hex).toMatch(/^#[0-9a-f]{6}$/)

    // Re-evaluate the applied output color to guarantee true WCAG compliance after 8-bit hex rounding
    const verifiedAa = evaluateWcagContrast(aaFix.foreground.recommended!.outputValue, "#ffffff")
    expect(verifiedAa.contrastRatio).toBeGreaterThanOrEqual(4.5)
    expect(verifiedAa.contrastRatio).toBeLessThan(4.8) // minimal perceptual change!
    expect(Math.abs(verifiedAa.foreground.srgbOklch.h - failing.foreground.srgbOklch.h)).toBeLessThan(3)

    const aaaFix = suggestAccessibleFixes(failing, 7.0)
    expect(aaaFix.foreground.recommended).not.toBeNull()
    const verifiedAaa = evaluateWcagContrast(aaaFix.foreground.recommended!.outputValue, "#ffffff")
    expect(verifiedAaa.contrastRatio).toBeGreaterThanOrEqual(7.0)
    expect(verifiedAaa.contrastRatio).toBeLessThan(7.4)
  })

  it("handles mid-gray background where both darker and lighter solutions may exist and picks minimum deltaL", () => {
    const mid = evaluateWcagContrast("#6b7280", "#8c939e")
    const fix = suggestAccessibleFixes(mid, 4.5)
    expect(fix.foreground.darker).not.toBeNull()
    const verified = evaluateWcagContrast(fix.foreground.recommended!.outputValue, "#8c939e")
    expect(verified.contrastRatio).toBeGreaterThanOrEqual(4.5)
  })

  it("also fixes background color when requested, including translucent foregrounds", () => {
    const translucent = evaluateWcagContrast("rgba(15, 23, 42, 0.7)", "#64748b")
    const fix = suggestAccessibleFixes(translucent, 4.5)
    expect(fix.background.lighter).not.toBeNull()
    const verifiedBg = evaluateWcagContrast("rgba(15, 23, 42, 0.7)", fix.background.lighter!.outputValue)
    expect(verifiedBg.contrastRatio).toBeGreaterThanOrEqual(4.5)
  })

  it("never drops below WCAG AA (4.5) or AAA (7.0) after applying 8-digit HEX / high-precision alpha fixes", () => {
    const cases: readonly [string, string, number][] = [
      ["#5eb07c96", "#0f172a", 4.5],
      ["#a855f796", "#ffffff", 4.5],
      ["#5eb07ca4", "#ffffff", 4.5],
      ["#3b82f6b9", "#ffffff", 4.5],
      ["#5eb07cd0", "#ffffff", 7.0],
      ["#a855f7d8", "#0f172a", 7.0],
    ]

    for (const [fg, bg, target] of cases) {
      const evaluation = evaluateWcagContrast(fg, bg)
      const fix = suggestAccessibleFixes(evaluation, target)
      for (const candidate of [fix.foreground.darker, fix.foreground.lighter]) {
        if (!candidate) continue
        const rechecked = evaluateWcagContrast(candidate.outputValue, bg)
        expect(rechecked.contrastRatio).toBeGreaterThanOrEqual(target)
      }
      for (const candidate of [fix.background.darker, fix.background.lighter]) {
        if (!candidate) continue
        const rechecked = evaluateWcagContrast(fg, candidate.outputValue)
        expect(rechecked.contrastRatio).toBeGreaterThanOrEqual(target)
      }
    }

    // Sweep every 8-bit alpha byte from 0x80 to 0xfe on #5eb07c over #ffffff and #0f172a
    for (let a = 0x80; a <= 0xfe; a += 1) {
      const fg = `#5eb07c${a.toString(16).padStart(2, "0")}`
      for (const bg of ["#ffffff", "#0f172a"]) {
        const evaluation = evaluateWcagContrast(fg, bg)
        for (const target of [4.5, 7.0]) {
          const fix = suggestAccessibleFixes(evaluation, target)
          for (const candidate of [fix.foreground.darker, fix.foreground.lighter]) {
            if (!candidate) continue
            const rechecked = evaluateWcagContrast(candidate.outputValue, bg)
            expect(rechecked.contrastRatio).toBeGreaterThanOrEqual(target)
          }
        }
      }
    }
  })
})

describe("CVD simulation (linear RGB Viénot / Brettel / Achromatopsia)", () => {
  it("produces valid sRGB channels for all 4 CVD types and exact neutral grayscale for achromatopsia", () => {
    const evalResult = evaluateWcagContrast("#d92626", "#16a34a")
    const sims = evaluateCvdSimulations(evalResult)
    expect(sims.map((s) => s.type)).toEqual([
      "protanopia",
      "deuteranopia",
      "tritanopia",
      "achromatopsia",
    ])

    for (const sim of sims) {
      expect(sim.foregroundHex).toMatch(/^#[0-9a-f]{6}$/)
      expect(sim.backgroundHex).toMatch(/^#[0-9a-f]{6}$/)
      expect(sim.contrastRatio).toBeGreaterThanOrEqual(1)
      expect(sim.contrastRatio).toBeLessThanOrEqual(21)
    }

    // Achromatopsia strictly produces R === G === B grayscale
    const achrom = simulateCvdRgb({ r: 0.85, g: 0.2, b: 0.1 }, "achromatopsia")
    expect(achrom.r).toBeCloseTo(achrom.g, 6)
    expect(achrom.g).toBeCloseTo(achrom.b, 6)

    // White and black are fixed points across all 4 CVD transforms
    for (const type of ["protanopia", "deuteranopia", "tritanopia", "achromatopsia"] as const) {
      const white = simulateCvdRgb({ r: 1, g: 1, b: 1 }, type)
      expect(white.r).toBeCloseTo(1, 3)
      expect(white.g).toBeCloseTo(1, 3)
      expect(white.b).toBeCloseTo(1, 3)
      const black = simulateCvdRgb({ r: 0, g: 0, b: 0 }, type)
      expect(black.r).toBeCloseTo(0, 3)
      expect(black.g).toBeCloseTo(0, 3)
      expect(black.b).toBeCloseTo(0, 3)
    }
  })
})

describe("generateOklchScale & accessible pairings matrix", () => {
  it("generates 11 stops (50-950) with strictly monotonically decreasing lightness and 100% sRGB gamut", () => {
    const testColors = [
      "#1b6b3a",
      "#2563eb",
      "#dc5a32",
      "#ffff00",
      "#ffffff",
      "#000000",
      "#808080",
      "oklch(0.72 0.27 145)",
    ]

    for (const color of testColors) {
      for (const anchorInput of [true, false]) {
        const result = generateOklchScale(color, { anchorInput })
        expect(result.swatches).toHaveLength(11)
        expect(result.swatches.map((s) => s.stop)).toEqual([...SCALE_STOPS])

        for (let i = 0; i < result.swatches.length; i++) {
          const swatch = result.swatches[i]
          expect(swatch.inSrgb).toBe(true)
          expect(swatch.hex).toMatch(/^#[0-9a-f]{6}$/)
          expect(swatch.cssOklch).toMatch(/^oklch\(\d\.\d{4} \d\.\d{4} \d+(?:\.\d{2})?\)$/)
          if (i > 0) {
            expect(swatch.oklch.l).toBeLessThan(result.swatches[i - 1].oklch.l)
          }
        }
      }
    }
  })

  it("preserves exact anchored brand hex when anchorInput is true", () => {
    const scale = generateOklchScale("#2563eb", { anchorInput: true })
    const anchored = scale.swatches.find((s) => s.isAnchored)
    expect(anchored).toBeDefined()
    expect(anchored?.hex).toBe("#2563eb")
  })

  it("builds 11x11 accessible pairings matrix with accurate AA and AAA counts", () => {
    const scale = generateOklchScale("#1b6b3a")
    const matrix = buildAccessiblePairingsMatrix(scale.swatches)
    expect(matrix.rows).toHaveLength(11)
    expect(matrix.rows[0]).toHaveLength(11)
    expect(matrix.aaCount).toBeGreaterThan(20)
    expect(matrix.aaaCount).toBeGreaterThan(10)
    // Stop 50 vs 950 should always pass AAA
    expect(matrix.rows[0][10].passesAaa).toBe(true)
    expect(matrix.rows[10][0].passesAaa).toBe(true)
  })
})

describe("token exports & dangerous name sanitization", () => {
  it("sanitizes dangerous or invalid palette names safely", () => {
    expect(sanitizeTokenName("Matcha Green!")).toBe("matcha-green")
    expect(sanitizeTokenName("123-brand")).toBe("c-123-brand")
    expect(sanitizeTokenName("brand}; body{color:red} /*")).toBe("brand-body-color-red")
    expect(sanitizeTokenName('"><script>alert(1)</script>')).toBe("script-alert-1-script")
    expect(sanitizeTokenName("   !!!   ")).toBe("brand")
  })

  it("exports Tailwind v4, Tailwind v3, CSS variables (hex/oklch), W3C Design Tokens JSON, and safe SVG", () => {
    const scale = generateOklchScale("#1b6b3a")
    const dangerousName = 'Matcha"><script>alert(1)</script>'

    const tw4 = exportTailwindV4(scale.swatches, dangerousName)
    expect(tw4).toContain("@theme {")
    expect(tw4).toContain("--color-matcha-script-alert-1-script-50: oklch(")
    expect(tw4).toContain("--color-matcha-script-alert-1-script-950: oklch(")
    expect(tw4).not.toContain("<script>")

    const tw3 = exportTailwindV3(scale.swatches, dangerousName)
    expect(tw3).toContain("module.exports = {")
    expect(tw3).toContain('"matcha-script-alert-1-script": {')
    expect(tw3).toContain(`50: "${scale.swatches[0].hex}",`)
    expect(tw3).toContain(`950: "${scale.swatches[10].hex}",`)

    const cssHex = exportCssVariables(scale.swatches, "matcha", "hex")
    expect(cssHex).toContain(":root {")
    expect(cssHex).toContain(`--matcha-500: ${scale.swatches[5].hex};`)

    const cssOklch = exportCssVariables(scale.swatches, "matcha", "oklch")
    expect(cssOklch).toContain(`--matcha-500: ${scale.swatches[5].cssOklch};`)

    const jsonStr = exportDesignTokensJson(scale.swatches, "matcha")
    const parsed = JSON.parse(jsonStr) as Record<string, Record<string, unknown>>
    expect(parsed.matcha.$type).toBe("color")
    expect((parsed.matcha["500"] as { $value: string }).$value).toBe(scale.swatches[5].hex)

    const svg = exportPaletteSvg(scale.swatches, dangerousName)
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true)
    expect(svg).not.toContain("<script>")
    expect(svg).toContain(scale.swatches[0].hex.toUpperCase())
    expect(svg).toContain("950")
    expect(escapeXml(`<a "b" 'c' & d>`)).toBe("&lt;a &quot;b&quot; &apos;c&apos; &amp; d&gt;")
  })
})
