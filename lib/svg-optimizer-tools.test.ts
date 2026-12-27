import { describe, expect, it } from "vitest"
import {
  DEFAULT_SVG_OPTIMIZE_OPTIONS,
  SVG_OPTIMIZE_PRESETS,
  SVG_OPTIMIZER_LIMITS,
  SVG_SAMPLES,
  SvgOptimizerError,
  buildSvgoConfig,
  computeSvgSizeMetrics,
  decodeSvgDataUri,
  encodeSvgDataUri,
  inspectSvgDimensions,
  isValidComponentName,
  prepareSvgForRasterization,
  suggestComponentName,
  svgAttrNameToJsx,
  transpileSvgToComponent,
  validateRasterDimensions,
  validateSvgInput,
} from "./svg-optimizer-tools"
import { optimizeSvgFallback, sanitizeSvgForPreview } from "./svg-optimizer-client"
import { zhSvgOptimizer } from "./translations/zh-namespaces/svgOptimizer"
import { en } from "./translations/en"

describe("SVG optimizer core (SVGO v4 browser engine)", () => {
  it("significantly reduces raw and real Gzip sizes for curated samples while preserving viewBox by default", async () => {
    expect(DEFAULT_SVG_OPTIMIZE_OPTIONS.removeViewBox).toBe(false)

    for (const sampleKey of ["icon", "illustration", "badge"] as const) {
      const result = await optimizeSvgFallback(SVG_SAMPLES[sampleKey].svg, DEFAULT_SVG_OPTIMIZE_OPTIONS)
      expect(result.metrics.optimizedBytes).toBeLessThan(result.metrics.originalBytes)
      expect(result.metrics.savedPercent).toBeGreaterThan(20)
      expect(result.metrics.optimizedGzipBytes).toBeLessThan(result.metrics.originalGzipBytes)
      expect(result.optimizedSvg).toContain("viewBox=")
      expect(result.dimensions.width).toBeGreaterThan(0)
      expect(result.dimensions.height).toBeGreaterThan(0)
    }
  })

  it("keeps viewBox in all 3 presets and only removes viewBox when removeViewBox is explicitly enabled", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" fill="#336699"/></svg>'

    for (const preset of ["balanced", "aggressive", "icon"] as const) {
      expect(SVG_OPTIMIZE_PRESETS[preset].removeViewBox).toBe(false)
      const res = await optimizeSvgFallback(svg, SVG_OPTIMIZE_PRESETS[preset])
      expect(res.optimizedSvg).toContain("viewBox=")
    }

    const stripped = await optimizeSvgFallback(svg, {
      ...DEFAULT_SVG_OPTIMIZE_OPTIONS,
      removeViewBox: true,
      removeDimensions: false,
    })
    expect(stripped.optimizedSvg).not.toContain("viewBox=")
  })

  it("respects fine-grained plugin toggles (comments, pretty print, removeDimensions)", async () => {
    const svg = '<!-- keep me --><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M0 0L24 24"/></svg>'

    const keptComment = await optimizeSvgFallback(svg, {
      ...DEFAULT_SVG_OPTIMIZE_OPTIONS,
      removeComments: false,
      pretty: true,
    })
    expect(keptComment.optimizedSvg).toMatch(/<!--\s*keep me\s*-->/)
    expect(keptComment.optimizedSvg).toContain("\n")

    const noDims = await optimizeSvgFallback(svg, {
      ...DEFAULT_SVG_OPTIMIZE_OPTIONS,
      removeDimensions: true,
    })
    expect(noDims.optimizedSvg).not.toMatch(/\bwidth=/)
    expect(noDims.optimizedSvg).not.toMatch(/\bheight=/)
    expect(noDims.optimizedSvg).toContain("viewBox=")

    const config = buildSvgoConfig({ removeViewBox: false, removeDimensions: true })
    expect(config.plugins).toContain("removeDimensions")
    expect(config.plugins).not.toContain("removeViewBox")
  })

  it("rejects empty, invalid non-SVG documents, and > 5 MB inputs", () => {
    expect(() => validateSvgInput("   ")).toThrowError(SvgOptimizerError)
    expect(() => validateSvgInput("<!DOCTYPE html><html><body><div>Not SVG</div></body></html>")).toThrowError(
      /invalidSvg/,
    )
    expect(() => validateSvgInput('{"hello":"world"}')).toThrowError(/invalidSvg/)
    expect(() => validateSvgInput("<svg><rect />")).toThrowError(/invalidSvg/)

    const oversized = `<svg>${"a".repeat(SVG_OPTIMIZER_LIMITS.maxInputBytes + 10)}</svg>`
    expect(() => validateSvgInput(oversized)).toThrowError(/inputTooLarge/)
  })
})

describe("SVG to React JSX/TSX and Vue 3 SFC transpiler", () => {
  const sampleMarkup = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="24" height="24" viewBox="0 0 24 24" class="icon-cls" aria-label="Check" data-testid="check-svg">
    <defs><clipPath id="cp"><rect width="24" height="24"/></clipPath></defs>
    <g clip-path="url(#cp)">
      <path d="M2 12L9 19L22 5" fill="none" stroke="#1f4d20" stroke-width="2" fill-rule="evenodd" stroke-linecap="round" style="stroke-dasharray: 4 2; fill: #00aa55; opacity: 0.9" />
      <use xlink:href="#cp" />
    </g>
  </svg>`

  it("camelCases SVG/XML attributes, preserves data-* and aria-*, and converts inline style to JSX object", () => {
    expect(svgAttrNameToJsx("stroke-width")).toBe("strokeWidth")
    expect(svgAttrNameToJsx("fill-rule")).toBe("fillRule")
    expect(svgAttrNameToJsx("clip-path")).toBe("clipPath")
    expect(svgAttrNameToJsx("class")).toBe("className")
    expect(svgAttrNameToJsx("xlink:href")).toBe("xlinkHref")
    expect(svgAttrNameToJsx("xmlns:xlink")).toBe("xmlnsXlink")
    expect(svgAttrNameToJsx("data-testid")).toBe("data-testid")
    expect(svgAttrNameToJsx("aria-label")).toBe("aria-label")

    const res = transpileSvgToComponent(sampleMarkup, {
      framework: "react",
      componentName: "CheckMarkIcon",
      typescript: true,
      replaceColorsWithCurrentColor: false,
      removeDimensions: false,
      spreadProps: true,
    })

    expect(res.filename).toBe("CheckMarkIcon.tsx")
    expect(res.code).toContain('import type { SVGProps } from "react"')
    expect(res.code).toContain("export function CheckMarkIcon(props: SVGProps<SVGSVGElement>)")
    expect(res.code).toContain('className="icon-cls"')
    expect(res.code).toContain('xmlnsXlink="http://www.w3.org/1999/xlink"')
    expect(res.code).toContain('xlinkHref="#cp"')
    expect(res.code).toContain('clipPath="url(#cp)"')
    expect(res.code).toContain('strokeWidth="2"')
    expect(res.code).toContain('fillRule="evenodd"')
    expect(res.code).toContain('strokeLinecap="round"')
    expect(res.code).toContain('aria-label="Check"')
    expect(res.code).toContain('data-testid="check-svg"')
    expect(res.code).toContain('style={{ strokeDasharray: "4 2", fill: "#00aa55", opacity: "0.9" }}')
    expect(res.code).toContain("{...props}")
  })

  it("replaces fill/stroke with currentColor while preserving none and url(#...)", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32">
      <rect fill="url(#grad)" stroke="#222222" width="10" height="10" />
      <path fill="none" stroke="#334455" style="fill: #ff0000; stroke: none" d="M0 0L10 10" />
    </svg>`

    const res = transpileSvgToComponent(svg, {
      framework: "react",
      componentName: "MonoIcon",
      typescript: false,
      replaceColorsWithCurrentColor: true,
      removeDimensions: true,
      spreadProps: false,
    })

    expect(res.filename).toBe("MonoIcon.jsx")
    expect(res.code).toContain("export function MonoIcon()")
    expect(res.code).not.toContain("{...props}")
    expect(res.code).not.toContain('width="32"')
    expect(res.code).toContain('viewBox="0 0 32 32"')
    expect(res.code).toContain('fill="url(#grad)"')
    expect(res.code).toContain('stroke="currentColor"')
    expect(res.code).toContain('fill="none"')
    expect(res.code).toContain('style={{ fill: "currentColor", stroke: "none" }}')
  })

  it("generates clean Vue 3 SFC template keeping standard kebab-case attributes", () => {
    const res = transpileSvgToComponent(sampleMarkup, {
      framework: "vue",
      componentName: "CheckBadge",
      typescript: true,
      replaceColorsWithCurrentColor: true,
      removeDimensions: true,
      spreadProps: true,
    })

    expect(res.filename).toBe("CheckBadge.vue")
    expect(res.code).toContain("<template>")
    expect(res.code).toContain('class="icon-cls"')
    expect(res.code).toContain('stroke-width="2"')
    expect(res.code).toContain('fill-rule="evenodd"')
    expect(res.code).toContain('v-bind="$attrs"')
    expect(res.code).toContain('<script setup lang="ts">')
    expect(res.code).toContain('defineOptions({ name: "CheckBadge" })')
  })

  it("validates PascalCase component names and strips dangerous XSS nodes in transpiled output", () => {
    expect(isValidComponentName("MyIcon2")).toBe(true)
    expect(isValidComponentName("myIcon")).toBe(false)
    expect(isValidComponentName("123Icon")).toBe(false)
    expect(isValidComponentName("Bad-Name")).toBe(false)
    expect(isValidComponentName("Class")).toBe(false)
    expect(suggestComponentName("hero-rocket_icon.svg")).toBe("HeroRocketIcon")

    expect(() =>
      transpileSvgToComponent('<svg viewBox="0 0 10 10"><rect /></svg>', {
        componentName: "invalid_name",
      }),
    ).toThrowError(/invalidComponentName/)

    const malicious = `<svg viewBox="0 0 24 24" onload="alert(1)"><script>alert(1)</script><foreignObject><div>xss</div></foreignObject><a href="javascript:alert(2)"><rect width="10" height="10" onclick="evil()"/></a></svg>`
    const safe = transpileSvgToComponent(malicious, { componentName: "SafeIcon" })
    expect(safe.code).not.toContain("<script")
    expect(safe.code).not.toContain("foreignObject")
    expect(safe.code).not.toContain("onload")
    expect(safe.code).not.toContain("onclick")
    expect(safe.code).not.toContain("javascript:")
  })

  it("safely escapes text nodes (<, >, &, {{ }}) in Vue & JSX and uses JSX expressions for quoted/multiline attrs", () => {
    const trickySvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40" aria-label='Say "Hi" \\ now'>
      <path d="M0 0\nL10 10" />
      <text x="4" y="20">&lt;img src=x onerror=alert(1)&gt; &amp; {{ secret }} &lt; 2 &gt; 0 {val}</text>
    </svg>`

    const vue = transpileSvgToComponent(trickySvg, {
      framework: "vue",
      componentName: "SafeVueText",
      typescript: true,
    })
    expect(vue.code).not.toContain("<img")
    expect(vue.code).not.toContain("{{")
    expect(vue.code).not.toContain("}}")
    expect(vue.code).toContain("&lt;img src=x onerror=alert(1)&gt;")
    expect(vue.code).toContain("&amp;")
    expect(vue.code).toContain("&#123;&#123; secret &#125;&#125;")

    const jsx = transpileSvgToComponent(trickySvg, {
      framework: "react",
      componentName: "SafeJsxText",
      typescript: true,
    })
    // Text node escapes <, >, {, }
    expect(jsx.code).not.toContain("<img")
    expect(jsx.code).toContain('{"<"}img src=x onerror=alert(1){">"}')
    expect(jsx.code).toContain('{"{"}val{"}"}')
    // Quoted/backslash/multiline attribute values use JSX expression syntax ={...}
    expect(jsx.code).toContain('aria-label={"Say \\"Hi\\" \\\\ now"}')
    expect(jsx.code).toContain('d={"M0 0\\nL10 10"}')
  })
})

describe("Data URI, CSS encoding, dimensions & XSS sanitization", () => {
  it("produces compact percent-encoded Data URI smaller than Base64 and round-trips UTF-8 SVGs", () => {
    const svg = '<svg viewBox="0 0 120 40"><text x="8" y="24" fill="#336633">工具站 SVG</text></svg>'
    const encoded = encodeSvgDataUri(svg)

    expect(encoded.compactDataUri.startsWith("data:image/svg+xml,")).toBe(true)
    expect(encoded.base64DataUri.startsWith("data:image/svg+xml;base64,")).toBe(true)
    expect(encoded.cssBackgroundImage).toMatch(/^background-image: url\("data:image\/svg\+xml,.*"\);$/)
    expect(encoded.compactBytes).toBeLessThan(encoded.base64Bytes)

    const decodedCompact = decodeSvgDataUri(encoded.compactDataUri)
    const decodedBase64 = decodeSvgDataUri(encoded.base64DataUri)
    expect(decodedCompact).toContain("工具站 SVG")
    expect(decodedBase64).toContain("工具站 SVG")
  })

  it("encodes '?' as %3F in compact Data URI and locates root <svg> past leading comments and quoted '>'", () => {
    const svgWithQuestion = '<?xml version="1.0" encoding="UTF-8"?><!-- <svg width="999" height="999"> --><svg viewBox="0 0 80 40" data-expr="a > b"><text x="4" y="24">Help?</text></svg>'

    const encoded = encodeSvgDataUri(svgWithQuestion)
    expect(encoded.compactDataUri).not.toContain("?")
    expect(encoded.compactDataUri).toContain("%3F")
    expect(encoded.compactDataUri).toContain("xmlns=")
    expect(decodeSvgDataUri(encoded.compactDataUri)).toContain("Help?")

    // Root <svg> locator ignores fake <svg width="999"> inside leading comment and '>' inside attr quotes
    const dims = inspectSvgDimensions(svgWithQuestion)
    expect(dims).toMatchObject({ width: 80, height: 40, source: "viewBox" })

    const rasterReady = prepareSvgForRasterization(svgWithQuestion, 160, 80)
    expect(rasterReady).toContain('<!-- <svg width="999" height="999"> -->')
    expect(rasterReady).toMatch(/-->\s*<svg[^>]*data-expr="a > b"[^>]*width="160" height="80">/)
  })

  it("computes real gzip metrics and resolves dimensions / rasterization budgets", () => {
    const metrics = computeSvgSizeMetrics(SVG_SAMPLES.icon.svg, '<svg viewBox="0 0 128 128"><rect width="128" height="128"/></svg>')
    expect(metrics.originalGzipBytes).toBeGreaterThan(0)
    expect(metrics.optimizedGzipBytes).toBeLessThan(metrics.originalGzipBytes)

    const vbOnly = '<svg viewBox="0 0 48 24"><rect width="48" height="24"/></svg>'
    const dims = inspectSvgDimensions(vbOnly)
    expect(dims).toMatchObject({ width: 48, height: 24, source: "viewBox", hasExplicitDimensions: false })

    const rasterReady = prepareSvgForRasterization(vbOnly, 144, 72)
    expect(rasterReady).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(rasterReady).toContain('width="144"')
    expect(rasterReady).toContain('height="72"')

    // Explicit width/height without viewBox synthesizes viewBox so 3x scaling works
    const noVb = '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><circle cx="25" cy="25" r="20"/></svg>'
    const scaled = prepareSvgForRasterization(noVb, 150, 150)
    expect(scaled).toContain('viewBox="0 0 50 50"')
    expect(scaled).toContain('width="150"')

    expect(() => validateRasterDimensions(0, 100)).toThrowError(/invalidDimensions/)
    expect(() => validateRasterDimensions(9000, 100)).toThrowError(/rasterTooLarge/)
    expect(() => validateRasterDimensions(6000, 6000)).toThrowError(/rasterTooLarge/)
  })

  it("sanitizes malicious SVG XSS payloads via DOMPurify", async () => {
    const xssSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" onload="alert('xss')">
      <script>window.__pwned = true</script>
      <foreignObject width="64" height="64"><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(1)" /></body></foreignObject>
      <a xlink:href="javascript:alert(2)"><rect width="32" height="32" fill="#4a8135" onclick="alert(3)" /></a>
    </svg>`

    const { sanitized, wasSanitized, removedCount } = await sanitizeSvgForPreview(xssSvg)
    expect(wasSanitized).toBe(true)
    expect(removedCount).toBeGreaterThan(0)
    expect(sanitized).not.toMatch(/<script/i)
    expect(sanitized).not.toMatch(/foreignObject/i)
    expect(sanitized).not.toMatch(/\bonload=/i)
    expect(sanitized).not.toMatch(/\bonclick=/i)
    expect(sanitized).not.toMatch(/javascript:/i)
    expect(sanitized).toContain("<rect")

    // Clean SVG reports 0 removed items (synthetic HTML parser <body> wrapper is excluded)
    const cleanSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="#4a8135" /></svg>'
    const cleanRes = await sanitizeSvgForPreview(cleanSvg)
    expect(cleanRes.wasSanitized).toBe(false)
    expect(cleanRes.removedCount).toBe(0)

    // Exact removal count: single unsafe attribute must count as 1 (no double counting with DOMPurify.removed)
    const singleAttrSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" onclick="alert(1)" /></svg>'
    const exact = await sanitizeSvgForPreview(singleAttrSvg)
    expect(exact.wasSanitized).toBe(true)
    expect(exact.removedCount).toBe(1)
  })

  it("keeps zhSvgOptimizer and en.svgOptimizer translation keys 100% aligned", () => {
    const zhKeys = Object.keys(zhSvgOptimizer).sort()
    const enKeys = Object.keys(en.svgOptimizer).sort()
    expect(enKeys).toEqual(zhKeys)
  })
})
