// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import {
  buildLatexStandaloneSvg,
  detectStudioMode,
  extractStandaloneMathMl,
  findRootSvgOpeningTag,
  insertTextAtCursor,
  inspectSvgDimensions,
  LATEX_SAMPLES,
  MERMAID_LATEX_LIMITS,
  MERMAID_SAMPLES,
  MermaidLatexError,
  prepareSvgForExport,
  renderLatexSafe,
  resolveIncomingInput,
  resolveMermaidTheme,
  validateLatexInput,
  validateMermaidInput,
  validateRasterExportDimensions,
  wrapLatexSource,
} from "./mermaid-latex-tools"
import { sanitizeRenderedSvg } from "./mermaid-latex-client"
import { zhMermaidLatexStudio } from "./translations/zh-namespaces/mermaidLatexStudio"
import { en } from "./translations/en"

describe("mermaid-latex-tools: incoming unwrapping & auto-detection", () => {
  it("strips ```mermaid and ~~~mmd fences and routes to mermaid", () => {
    const res1 = resolveIncomingInput("```mermaid\nflowchart LR\n  A --> B\n```", "latex")
    expect(res1.mode).toBe("mermaid")
    expect(res1.unwrapped).toBe(true)
    expect(res1.delimiter).toBe("mermaid-fence")
    expect(res1.content).toBe("flowchart LR\n  A --> B")

    const res2 = resolveIncomingInput("~~~mmd\nsequenceDiagram\n  A->>B: ping\n~~~", "latex")
    expect(res2.mode).toBe("mermaid")
    expect(res2.unwrapped).toBe(true)
    expect(res2.content).toBe("sequenceDiagram\n  A->>B: ping")
  })

  it("strips ```latex fences and math delimiters ($$, \\[\\], \\(\\), $)", () => {
    const fenced = resolveIncomingInput("```latex\n\\frac{a}{b}\n```", "mermaid")
    expect(fenced.mode).toBe("latex")
    expect(fenced.unwrapped).toBe(true)
    expect(fenced.displayMode).toBe(true)
    expect(fenced.content).toBe("\\frac{a}{b}")

    const blockDollar = resolveIncomingInput("$$\nE = mc^2\n$$", "mermaid")
    expect(blockDollar.mode).toBe("latex")
    expect(blockDollar.delimiter).toBe("double-dollar")
    expect(blockDollar.displayMode).toBe(true)
    expect(blockDollar.content).toBe("E = mc^2")

    const bracket = resolveIncomingInput("\\[\\int_0^1 x\\,dx\\]", "mermaid")
    expect(bracket.mode).toBe("latex")
    expect(bracket.delimiter).toBe("bracket")
    expect(bracket.displayMode).toBe(true)
    expect(bracket.content).toBe("\\int_0^1 x\\,dx")

    const paren = resolveIncomingInput("\\(a^2 + b^2 = c^2\\)", "mermaid")
    expect(paren.mode).toBe("latex")
    expect(paren.delimiter).toBe("paren")
    expect(paren.displayMode).toBe(false)
    expect(paren.content).toBe("a^2 + b^2 = c^2")

    const inlineDollar = resolveIncomingInput("$e^{i\\pi} + 1 = 0$", "mermaid")
    expect(inlineDollar.mode).toBe("latex")
    expect(inlineDollar.delimiter).toBe("single-dollar")
    expect(inlineDollar.displayMode).toBe(false)
    expect(inlineDollar.content).toBe("e^{i\\pi} + 1 = 0")
  })

  it("does not misclassify plain currency $100$ or unlabelled fences", () => {
    const currency = resolveIncomingInput("$100$", "mermaid")
    expect(currency.unwrapped).toBe(false)
    expect(currency.mode).toBe("mermaid")

    const genericMermaid = resolveIncomingInput("```\nstateDiagram-v2\n  [*] --> Active\n```", "latex")
    expect(genericMermaid.mode).toBe("mermaid")
    expect(genericMermaid.delimiter).toBe("generic-fence")

    const genericLatex = resolveIncomingInput("```\n\\sum_{i=1}^n i\n```", "mermaid")
    expect(genericLatex.mode).toBe("latex")
    expect(genericLatex.delimiter).toBe("generic-fence")
  })

  it("auto-detects Mermaid with frontmatter/comments and LaTeX commands", () => {
    const withFrontmatter = `---
title: Demo
---
%% comment line
erDiagram
  USER ||--o{ ORDER : places`
    expect(detectStudioMode(withFrontmatter, "latex")).toBe("mermaid")
    expect(detectStudioMode("pie title Share\n  \"A\" : 1", "latex")).toBe("mermaid")
    expect(detectStudioMode("mindmap\n  root((A))", "latex")).toBe("mermaid")
    expect(detectStudioMode("\\begin{aligned} a &= b \\end{aligned}", "mermaid")).toBe("latex")
    expect(detectStudioMode("x_{i}^{2} + y_{i}^{2}", "mermaid")).toBe("latex")
  })
})

describe("mermaid-latex-tools: KaTeX rendering, MathML & security defenses", () => {
  it("renders all 6 built-in LaTeX samples cleanly and extracts standalone Word MathML", () => {
    for (const sample of Object.values(LATEX_SAMPLES)) {
      const rendered = renderLatexSafe(sample.code, { displayMode: sample.displayMode })
      expect(rendered.html).toContain("katex")
      expect(rendered.mathml.startsWith("<math")).toBe(true)
      expect(rendered.mathml.endsWith("</math>")).toBe(true)
      expect(rendered.mathml).toContain('xmlns="http://www.w3.org/1998/Math/MathML"')
      expect(rendered.mathml).not.toContain('<span class="katex">')
    }
  })

  it("supports inline and display mode rendering", () => {
    const inlineRes = renderLatexSafe("\\frac{1}{2}", { displayMode: false })
    const displayRes = renderLatexSafe("\\frac{1}{2}", { displayMode: true })
    expect(inlineRes.displayMode).toBe(false)
    expect(displayRes.displayMode).toBe(true)
    expect(displayRes.html).toContain("katex-display")
    expect(inlineRes.html).not.toContain("katex-display")
  })

  it("enforces trust:false blocking javascript: href, url, raw HTML extensions, and includegraphics", () => {
    const payloads = [
      "\\href{javascript:alert(1)}{click}",
      "\\url{javascript:alert(1)}",
      "\\htmlStyle{background:url(javascript:alert(1))}{x}",
      "\\htmlClass{evil}{x}",
      "\\includegraphics{https://evil.example/a.png}",
    ]
    for (const payload of payloads) {
      const res = renderLatexSafe(payload, { displayMode: true })
      expect(res.html).not.toMatch(/<a\b/i)
      expect(res.html).not.toMatch(/<img\b/i)
      expect(res.html).not.toMatch(/\bhref\s*=/i)
      expect(res.mathml).not.toMatch(/<a\b/i)
      expect(res.mathml).not.toMatch(/\bhref\s*=/i)
    }
  })

  it("blocks TeX macro expansion DoS bombs via maxExpand:500", () => {
    expect(() => renderLatexSafe("\\def\\a{\\a\\a}\\a")).toThrowError(MermaidLatexError)
    try {
      renderLatexSafe("\\def\\a{\\a\\a}\\a")
    } catch (err) {
      expect(err).toBeInstanceOf(MermaidLatexError)
      expect((err as MermaidLatexError).code).toBe("latexParseFailed")
      expect((err as MermaidLatexError).detail.toLowerCase()).toContain("maxexpand")
    }
  })

  it("throws latexParseFailed on broken LaTeX syntax", () => {
    expect(() => renderLatexSafe("\\frac{1}{")).toThrowError(MermaidLatexError)
  })

  it("extracts standalone MathML cleanly", () => {
    const wrapped =
      '<span class="katex"><math xmlns="http://www.w3.org/1998/Math/MathML"><mi>x</mi></math></span>'
    expect(extractStandaloneMathMl(wrapped)).toBe(
      '<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>x</mi></math>',
    )
  })
})

describe("mermaid-latex-tools: budget limits, SVG inspection & export helpers", () => {
  it("enforces Mermaid 200 KB and LaTeX 32 KB input budgets", () => {
    expect(() => validateMermaidInput("   ")).toThrowError(MermaidLatexError)
    const bigMermaid = "A".repeat(MERMAID_LATEX_LIMITS.mermaidMaxBytes + 1)
    try {
      validateMermaidInput(bigMermaid)
      expect.fail("should have thrown")
    } catch (err) {
      expect((err as MermaidLatexError).code).toBe("mermaidTooLarge")
    }

    expect(() => validateLatexInput("   ")).toThrowError(MermaidLatexError)
    const bigLatex = "x".repeat(MERMAID_LATEX_LIMITS.latexMaxBytes + 1)
    try {
      validateLatexInput(bigLatex)
      expect.fail("should have thrown")
    } catch (err) {
      expect((err as MermaidLatexError).code).toBe("latexTooLarge")
    }

    for (const sample of Object.values(MERMAID_SAMPLES)) {
      expect(() => validateMermaidInput(sample.code)).not.toThrow()
    }
  })

  it("locates root <svg> ignoring leading XML comments with fake <svg> and > inside quotes", () => {
    const tricky = `<?xml version="1.0"?>
<!-- <svg width="999" height="999"> -->
<svg data-label="a > b" viewBox="0 0 320 180" width="100%"><rect width="10" height="10"/></svg>`
    const opening = findRootSvgOpeningTag(tricky)
    expect(opening).not.toBeNull()
    expect(opening!.tag).toContain('data-label="a > b"')

    const dims = inspectSvgDimensions(tricky)
    expect(dims).toEqual({
      width: 320,
      height: 180,
      viewBox: "0 0 320 180",
      source: "viewBox",
    })
  })

  it("prepares standalone SVG with xmlns, numeric width/height, viewBox, and negative viewBox bg rect", () => {
    const raw = `<svg viewBox="-10 -20 200 100" width="100%"><path d="M0 0 L10 10"/></svg>`
    const prepared = prepareSvgForExport(raw, { bgColor: "#ffffff" })
    expect(prepared.width).toBe(200)
    expect(prepared.height).toBe(100)
    expect(prepared.svg).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(prepared.svg).toContain('width="200"')
    expect(prepared.svg).toContain('height="100"')
    expect(prepared.svg).toContain('<rect x="-10" y="-20" width="100%" height="100%" fill="#ffffff"/>')
  })

  it("strips root inline max-width while preserving other CSS style declarations", () => {
    const mermaidOnlyMaxWidth = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 168 147" width="100%" style="max-width:168px"><rect width="10" height="10"/></svg>`
    const cleaned1 = prepareSvgForExport(mermaidOnlyMaxWidth, { width: 336, height: 294 })
    expect(cleaned1.svg).not.toMatch(/max-width/i)
    expect(cleaned1.svg).not.toMatch(/\bstyle\s*=/i)
    expect(cleaned1.svg).toContain('width="336"')
    expect(cleaned1.svg).toContain('height="294"')
    expect(cleaned1.svg).toContain('viewBox="0 0 168 147"')

    const mermaidMultiStyle = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 168 147" style="max-width: 168px; color: #111; background: transparent"><rect width="10" height="10"/></svg>`
    const cleaned2 = prepareSvgForExport(mermaidMultiStyle)
    expect(cleaned2.svg).not.toMatch(/max-width/i)
    expect(cleaned2.svg).toContain('style="color: #111;background: transparent"')
  })

  it("enforces max edge (8192 px) and pixel cap (32 MP) on raster export", () => {
    expect(validateRasterExportDimensions(640, 400, 4)).toEqual({
      width: 2560,
      height: 1600,
      scale: 4,
      pixels: 4_096_000,
    })

    expect(() => validateRasterExportDimensions(3000, 3000, 4)).toThrowError(MermaidLatexError)
    try {
      validateRasterExportDimensions(3000, 3000, 4)
    } catch (err) {
      expect((err as MermaidLatexError).code).toBe("exportDimensionsExceeded")
    }
  })

  it("builds standalone LaTeX SVG without <annotation> and prepares crisp multi-scale dimensions", () => {
    const res = renderLatexSafe("E = mc^2", { displayMode: true })
    const built = buildLatexStandaloneSvg(res.mathml, {
      width: 240,
      height: 60,
      fontSizePx: 24,
      bg: "dark",
    })
    expect(built.svg).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(built.svg).toContain("<foreignObject")
    expect(built.svg).toContain("<math")
    expect(built.svg).not.toContain("<annotation")
    expect(built.svg).toContain('fill="#141815"')

    const planned = validateRasterExportDimensions(built.width, built.height, 3)
    const scaled = prepareSvgForExport(built.svg, {
      width: planned.width,
      height: planned.height,
    })
    expect(scaled.width).toBe(built.width * 3)
    expect(scaled.height).toBe(built.height * 3)
    expect(scaled.svg).toContain(`width="${built.width * 3}"`)
    expect(scaled.svg).toContain(`height="${built.height * 3}"`)
    expect(scaled.svg).toContain(`viewBox="0 0 ${built.width} ${built.height}"`)
  })

  it("reports removedCount === 0 on clean Mermaid v13 SVG with role=img and exact count on single onclick", async () => {
    const cleanMermaidV13 = `<svg xmlns="http://www.w3.org/2000/svg" id="demo" class="mermaid mermaid-flowchart" viewBox="0 0 168 147" width="100%" role="img" aria-roledescription="flowchart" data-mermaid-version="13.0.0" style="max-width:168px"><g class="nodes"><rect x="10" y="10" width="80" height="40" fill="#eee" stroke="#333"/><text x="50" y="34" text-anchor="middle">Start</text></g></svg>`
    const cleanRes = await sanitizeRenderedSvg(cleanMermaidV13)
    expect(cleanRes.removedCount).toBe(0)
    expect(cleanRes.svg).toContain('role="img"')

    const singleOnclickSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img"><rect width="50" height="50" onclick="alert(1)"/></svg>`
    const singleRes = await sanitizeRenderedSvg(singleOnclickSvg)
    expect(singleRes.removedCount).toBe(1)
    expect(singleRes.svg).not.toMatch(/onclick/i)
    expect(singleRes.svg).toContain('role="img"')
  })

  it("sanitizes unsafe Mermaid SVG payloads via DOMPurify without double-counting", async () => {
    const evilSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <script>alert(1)</script>
      <foreignObject width="100" height="100"><div>evil</div></foreignObject>
      <a href="javascript:alert(1)"><rect width="50" height="50" onclick="alert(2)"/></a>
      <style>@import url("https://evil.example/a.css"); .ok { fill: red; }</style>
      <text x="10" y="20">Safe</text>
    </svg>`
    const { svg, removedCount } = await sanitizeRenderedSvg(evilSvg)
    expect(svg).not.toMatch(/<script/i)
    expect(svg).not.toMatch(/<foreignObject/i)
    expect(svg).not.toMatch(/onclick/i)
    expect(svg).not.toMatch(/javascript:/i)
    expect(svg).not.toMatch(/@import/i)
    expect(svg).toContain("Safe")
    expect(removedCount).toBeGreaterThan(0)
  })

  it("handles cursor snippet insertion, LaTeX wrapping, and theme resolution", () => {
    expect(insertTextAtCursor("a + b", "\\frac{1}{2}", 2, 2)).toEqual({
      value: "a \\frac{1}{2}+ b",
      cursor: 13,
    })
    expect(wrapLatexSource("E=mc^2", "raw")).toBe("E=mc^2")
    expect(wrapLatexSource("E=mc^2", "inline")).toBe("$E=mc^2$")
    expect(wrapLatexSource("E=mc^2", "block")).toBe("$$\nE=mc^2\n$$")
    expect(resolveMermaidTheme("auto", true)).toBe("dark")
    expect(resolveMermaidTheme("auto", false)).toBe("default")
    expect(resolveMermaidTheme("forest", true)).toBe("forest")
  })

  it("keeps zh and en translation namespaces 100% key-aligned", () => {
    const zhKeys = Object.keys(zhMermaidLatexStudio).sort()
    const enKeys = Object.keys(en.mermaidLatexStudio).sort()
    expect(enKeys).toEqual(zhKeys)
  })
})
