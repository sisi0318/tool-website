import { describe, expect, it } from "vitest"
import {
  DEFAULT_GLASS_CONFIG,
  DEFAULT_GRADIENT_CONFIG,
  DEFAULT_SHADOW_CONFIG,
  DEFAULT_SVG_BG_CONFIG,
  EASING_CURVES,
  GLASS_PRESETS,
  GRADIENT_PRESETS,
  SHADOW_PRESETS,
  SVG_BG_PRESETS,
  buildGlassNoiseDataUri,
  clampInt,
  clampNumber,
  encodeSvgToDataUri,
  escapeXmlAttr,
  evaluateCubicBezier,
  formatByteSize,
  generateGlassmorphism,
  generateLayeredShadow,
  generateModernGradient,
  generateSvgBackground,
  interpolateColorsInSpace,
  lightAngleAndDistanceFromOffset,
  mulberry32,
  nextDeterministicSeed,
  normalizeHexColor,
  normalizeSeed,
  offsetFromLightAngleAndDistance,
  sanitizeSvgIdPrefix,
  toTailwindArbitraryValue,
  tryNormalizeHexColor,
} from "./css-visual-generator-tools"

describe("shared utilities & validation", () => {
  it("clamps numbers and protects against NaN / Infinity", () => {
    expect(clampNumber(150, 0, 100)).toBe(100)
    expect(clampNumber(-20, 0, 100)).toBe(0)
    expect(clampNumber(Number.NaN, 0, 100, 42)).toBe(42)
    expect(clampNumber(Number.POSITIVE_INFINITY, 0, 100, 10)).toBe(10)
    expect(clampInt(5.6, 2, 10)).toBe(6)
    expect(clampInt(Number.NEGATIVE_INFINITY, 2, 10, 4)).toBe(4)
  })

  it("normalizes HEX, bare hex, rgb(), hsl(), and oklch() colors and rejects invalid inputs", () => {
    expect(tryNormalizeHexColor("#abc")).toBe("#aabbcc")
    expect(tryNormalizeHexColor("2563EB")).toBe("#2563eb")
    expect(tryNormalizeHexColor("rgb(16, 185, 129)")).toBe("#10b981")
    expect(tryNormalizeHexColor("oklch(0.65 0.18 250)")).toMatch(/^#[0-9a-f]{6}$/)
    expect(tryNormalizeHexColor("not-a-color")).toBeNull()
    expect(tryNormalizeHexColor("")).toBeNull()
    expect(tryNormalizeHexColor("#".repeat(250))).toBeNull()
    expect(normalizeHexColor("invalid", "#123456")).toBe("#123456")
  })

  it("escapes XML attributes, sanitizes SVG ID prefixes, and encodes compact SVG Data URIs", () => {
    expect(escapeXmlAttr(`a"b'c<d>&e`)).toBe("a&quot;b&apos;c&lt;d&gt;&amp;e")
    expect(sanitizeSvgIdPrefix("123 bad id!@#", "cvg")).toBe("cvg-123-bad-id")
    expect(sanitizeSvgIdPrefix("", "fallback")).toBe("fallback")
    expect(sanitizeSvgIdPrefix("inst_A-1")).toBe("inst_A-1")

    const uri = encodeSvgToDataUri(`<svg xmlns="http://www.w3.org/2000/svg"><rect fill="#ff00aa"/></svg>`)
    expect(uri.startsWith("data:image/svg+xml,")).toBe(true)
    expect(uri).not.toContain("#")
    expect(uri).not.toContain('"')
    expect(uri).not.toContain("<")
    expect(uri).not.toContain(">")
  })

  it("formats Tailwind arbitrary values and byte sizes cleanly", () => {
    expect(toTailwindArbitraryValue("0px 4px 12px rgba(0, 0, 0, 0.2)")).toBe(
      "0px_4px_12px_rgba(0,0,0,0.2)",
    )
    expect(toTailwindArbitraryValue("foo_bar baz")).toBe("foo\\_bar_baz")
    expect(formatByteSize(512)).toBe("512 B")
    expect(formatByteSize(2048)).toBe("2.00 KB")
  })

  it("provides deterministic Mulberry32 PRNG and seed normalization without Math.random", () => {
    expect(normalizeSeed(-99)).toBe(99)
    expect(normalizeSeed("42")).toBe(42)
    expect(normalizeSeed("aurora-mesh")).toBe(normalizeSeed("aurora-mesh"))

    const r1 = mulberry32(2026)
    const r2 = mulberry32(2026)
    const seq1 = [r1(), r1(), r1(), r1()]
    const seq2 = [r2(), r2(), r2(), r2()]
    expect(seq1).toEqual(seq2)
    for (const v of seq1) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }

    const next = nextDeterministicSeed(2026)
    expect(next).not.toBe(2026)
    expect(next).toBe(nextDeterministicSeed(2026))
  })

  it("evaluates cubic-bezier curves accurately at endpoints and midpoints", () => {
    expect(evaluateCubicBezier(0, EASING_CURVES.exponential)).toBe(0)
    expect(evaluateCubicBezier(1, EASING_CURVES.exponential)).toBe(1)
    expect(evaluateCubicBezier(0.5, EASING_CURVES.linear)).toBeCloseTo(0.5, 4)
    // Exponential curve starts slowly (< 0.5 at t=0.5)
    expect(evaluateCubicBezier(0.5, EASING_CURVES.exponential)).toBeLessThan(0.35)
    // Ease-out starts faster (> 0.5 at t=0.5)
    expect(evaluateCubicBezier(0.5, EASING_CURVES.easeOut)).toBeGreaterThan(0.6)
  })
})

describe("Mode 1: Smooth Layered Shadow Generator", () => {
  it("generates 2-10 clamped layers with valid CSS box-shadow and Tailwind arbitrary class", () => {
    const res = generateLayeredShadow(DEFAULT_SHADOW_CONFIG)
    expect(res.layers).toHaveLength(6)
    expect(res.cssCode).toContain(".layered-shadow {")
    expect(res.cssCode).toContain("box-shadow:")
    expect(res.tailwindClass.startsWith("shadow-[")).toBe(true)
    expect(res.tailwindClass).not.toContain(" ")

    // Out-of-range layer counts are strictly clamped to [2, 10]
    expect(generateLayeredShadow({ layers: 1 }).layers).toHaveLength(2)
    expect(generateLayeredShadow({ layers: 99 }).layers).toHaveLength(10)
    expect(generateLayeredShadow({ maxBlur: -50 }).layers.every((l) => l.blur === 0)).toBe(true)
  })

  it("applies independent easing curves to offset, blur, spread, and opacity", () => {
    const exp = generateLayeredShadow({
      layers: 6,
      offsetY: 60,
      maxBlur: 80,
      maxSpread: -12,
      offsetCurve: "exponential",
      blurCurve: "linear",
      spreadCurve: "easeOut",
      opacityCurve: "easeIn",
    })
    const lin = generateLayeredShadow({
      layers: 6,
      offsetY: 60,
      maxBlur: 80,
      maxSpread: -12,
      offsetCurve: "linear",
      blurCurve: "exponential",
      spreadCurve: "easeIn",
      opacityCurve: "easeOut",
    })
    // Layer 3 (t = 0.5): exponential offsetY < linear offsetY, whereas linear blur > exponential blur
    expect(exp.layers[2].offsetY).toBeLessThan(lin.layers[2].offsetY)
    expect(exp.layers[2].blur).toBeGreaterThan(lin.layers[2].blur)
    expect(exp.layers[2].spread).not.toBe(lin.layers[2].spread)
    expect(exp.layers[0].alpha).not.toBe(lin.layers[0].alpha)
  })

  it("supports inset shadows and light angle/distance conversions", () => {
    const insetRes = generateLayeredShadow({ inset: true, layers: 3 })
    expect(insetRes.layers.every((l) => l.cssLayer.startsWith("inset "))).toBe(true)

    const { offsetX, offsetY } = offsetFromLightAngleAndDistance(180, 40)
    expect(offsetX).toBe(0)
    expect(offsetY).toBe(40)
    expect(lightAngleAndDistanceFromOffset(0, 40)).toEqual({ angle: 180, distance: 40 })

    const right = offsetFromLightAngleAndDistance(90, 30)
    expect(right).toEqual({ offsetX: 30, offsetY: 0 })
    expect(lightAngleAndDistanceFromOffset(30, 0)).toEqual({ angle: 90, distance: 30 })
  })

  it("validates all curated shadow presets", () => {
    expect(SHADOW_PRESETS).toHaveLength(4)
    for (const preset of SHADOW_PRESETS) {
      const result = generateLayeredShadow(preset.config)
      expect(result.layers.length).toBeGreaterThanOrEqual(2)
      expect(result.boxShadowValue.length).toBeGreaterThan(20)
    }
  })
})

describe("Mode 2: Glassmorphism Generator", () => {
  it("outputs both -webkit-backdrop-filter and backdrop-filter along with Tailwind classes", () => {
    const res = generateGlassmorphism(DEFAULT_GLASS_CONFIG, "inst-a")
    expect(res.cssCode).toContain("-webkit-backdrop-filter: blur(18px) saturate(165%);")
    expect(res.cssCode).toContain("backdrop-filter: blur(18px) saturate(165%);")
    expect(res.cssCode).toContain("background-image: url(\"data:image/svg+xml,")
    expect(res.tailwindClasses).toContain("backdrop-blur-[18px]")
    expect(res.tailwindClasses).toContain("backdrop-saturate-[165%]")
    expect(res.noiseDataUri).not.toBeNull()
    expect(res.noiseDataUri).toContain("inst-a-f")
  })

  it("omits noise overlay when disabled and isolates filter IDs across instances", () => {
    const noNoise = generateGlassmorphism({ ...DEFAULT_GLASS_CONFIG, noiseOverlay: false })
    expect(noNoise.noiseDataUri).toBeNull()
    expect(noNoise.cssCode).not.toContain("background-image:")

    const uriA = buildGlassNoiseDataUri(0.08, "card-1")
    const uriB = buildGlassNoiseDataUri(0.08, "card-2")
    expect(uriA).toContain("card-1-f")
    expect(uriB).toContain("card-2-f")
    expect(uriA).not.toBe(uriB)
  })

  it("clamps extreme values and validates all curated glass presets", () => {
    const clamped = generateGlassmorphism({ blur: 999, saturate: 10, tintOpacity: 5, borderWidth: -2 })
    expect(clamped.config.blur).toBe(64)
    expect(clamped.config.saturate).toBe(50)
    expect(clamped.config.tintOpacity).toBe(0.9)
    expect(clamped.config.borderWidth).toBe(0)
    expect(clamped.borderValue).toBe("none")

    expect(GLASS_PRESETS).toHaveLength(4)
    for (const preset of GLASS_PRESETS) {
      expect(generateGlassmorphism(preset.config).cssCode).toContain("backdrop-filter:")
    }
  })
})

describe("Mode 3: Modern `in oklch` Multi-Stop Gradient Generator", () => {
  it("eliminates sRGB gray dead-zone on complementary blue-to-yellow gradients in OKLCH", () => {
    const result = generateModernGradient(DEFAULT_GRADIENT_CONFIG)
    expect(result.modernCssValue).toBe("linear-gradient(115deg in oklch, #2563eb 0%, #facc15 100%)")
    expect(result.fallbackCssValue).not.toContain("in oklch")
    // Fallback should include pre-interpolated intermediate stops (> 2 stops)
    expect(result.fallbackCssValue.split(",").length).toBeGreaterThan(4)
    expect(result.cssCode).toContain("/* Fallback for legacy browsers")
    expect(result.cssCode).toContain("in oklch")
    expect(result.tailwindModernClass).toContain("linear-gradient(115deg_in_oklch")

    // Midpoint chroma in OKLCH must be substantially richer (less muddy gray) than sRGB
    expect(result.comparisons.oklch.midpointChroma).toBeGreaterThan(
      result.comparisons.srgb.midpointChroma + 0.05,
    )
    expect(result.comparisons.oklch.midpointHex).not.toBe(result.comparisons.srgb.midpointHex)
  })

  it("supports linear, radial, and conic gradients, auto-sorts stops, and clamps 2-6 stops", () => {
    const radial = generateModernGradient({
      type: "radial",
      radialShape: "circle",
      centerX: 25,
      centerY: 75,
      colorSpace: "oklab",
      stops: [
        { id: "b", color: "#ef4444", position: 80 },
        { id: "a", color: "#10b981", position: 10 },
      ],
    })
    expect(radial.sortedStops[0].id).toBe("a")
    expect(radial.modernCssValue).toBe(
      "radial-gradient(circle at 25% 75% in oklab, #10b981 10%, #ef4444 80%)",
    )

    const conic = generateModernGradient({
      type: "conic",
      angle: 90,
      colorSpace: "oklch",
      hueMethod: "longer",
      stops: [
        { id: "1", color: "#ff0000", position: 0 },
        { id: "2", color: "#0000ff", position: 100 },
      ],
    })
    expect(conic.modernCssValue).toContain("conic-gradient(from 90deg at 50% 50% in oklch longer hue")

    // Fewer than 2 stops padded to 2; more than 6 truncated to 6
    const tooFew = generateModernGradient({ stops: [{ id: "only", color: "#111111", position: 50 }] })
    expect(tooFew.sortedStops).toHaveLength(2)

    const tooMany = generateModernGradient({
      stops: Array.from({ length: 9 }, (_, i) => ({
        id: `s-${i}`,
        color: "#2563eb",
        position: i * 10,
      })),
    })
    expect(tooMany.sortedStops).toHaveLength(6)
  })

  it("handles achromatic endpoints cleanly in OKLCH interpolation and validates presets", () => {
    const mid = interpolateColorsInSpace("#ffffff", "#2563eb", 0.5, "oklch")
    expect(mid).toMatch(/^#[0-9a-f]{6}$/)
    expect(interpolateColorsInSpace("#2563eb", "#facc15", 0, "oklch")).toBe("#2563eb")
    expect(interpolateColorsInSpace("#2563eb", "#facc15", 1, "oklch")).toBe("#facc15")

    expect(GRADIENT_PRESETS).toHaveLength(4)
    for (const preset of GRADIENT_PRESETS) {
      expect(generateModernGradient(preset.config).cssCode).toContain("background-image:")
    }
  })
})

describe("Mode 4: Parametric Deterministic SVG Background Generator", () => {
  it("produces deterministic, byte-identical SVG output for the same seed and varies on seed change", () => {
    const run1 = generateSvgBackground({ ...DEFAULT_SVG_BG_CONFIG, variant: "mesh", seed: 1234 }, "preview-a")
    const run2 = generateSvgBackground({ ...DEFAULT_SVG_BG_CONFIG, variant: "mesh", seed: 1234 }, "preview-a")
    const runDiffSeed = generateSvgBackground({ ...DEFAULT_SVG_BG_CONFIG, variant: "mesh", seed: 5678 }, "preview-a")

    expect(run1.svgCode).toBe(run2.svgCode)
    expect(run1.dataUri).toBe(run2.dataUri)
    expect(run1.svgCode).not.toBe(runDiffSeed.svgCode)
    expect(run1.svgCode).toContain('<svg xmlns="http://www.w3.org/2000/svg"')
    expect(run1.svgCode).toContain("<feGaussianBlur")
    expect(run1.svgCode).toContain("<feTurbulence")
    expect(run1.dataUri.startsWith("data:image/svg+xml,")).toBe(true)
    expect(run1.cssCode).toContain('background-image: url("data:image/svg+xml,')
    expect(run1.filename).toBe("svg-mesh-seed-1234.svg")
    expect(run1.svgBytes).toBeGreaterThan(200)
  })

  it("isolates filter/gradient/pattern IDs per instance prefix across all 4 variants", () => {
    const variants = ["mesh", "waves", "grid", "noise"] as const
    for (const variant of variants) {
      const a = generateSvgBackground({ ...DEFAULT_SVG_BG_CONFIG, variant, seed: 77 }, "inst-one")
      const b = generateSvgBackground({ ...DEFAULT_SVG_BG_CONFIG, variant, seed: 77 }, "inst-two")
      expect(a.svgCode).toContain("inst-one-")
      expect(b.svgCode).toContain("inst-two-")
      expect(a.svgCode).not.toContain("inst-two-")
    }
  })

  it("supports all grid sub-styles, noise feTurbulence controls, and transparent background", () => {
    for (const gridStyle of ["lines", "dots", "isometric", "cross"] as const) {
      const res = generateSvgBackground({
        ...DEFAULT_SVG_BG_CONFIG,
        variant: "grid",
        gridStyle,
        gridFadeEdges: false,
      })
      expect(res.svgCode).toContain("<pattern")
      expect(res.cssCode).toContain("background-repeat: repeat;")
    }

    const noise = generateSvgBackground({
      ...DEFAULT_SVG_BG_CONFIG,
      variant: "noise",
      transparentBg: true,
      noiseMonochrome: false,
      noiseOctaves: 5,
    })
    expect(noise.svgCode).toContain('numOctaves="5"')
    expect(noise.svgCode).toContain('<feColorMatrix type="saturate"')
    expect(noise.cssCode).not.toContain("background-color:")

    expect(SVG_BG_PRESETS).toHaveLength(4)
    for (const preset of SVG_BG_PRESETS) {
      const out = generateSvgBackground({ ...DEFAULT_SVG_BG_CONFIG, ...preset.config })
      expect(out.svgCode.endsWith("</svg>")).toBe(true)
    }
  })
})
