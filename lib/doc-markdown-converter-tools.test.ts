import { describe, expect, it } from "vitest"
import {
  buildDocxMarkdownZip,
  buildDocxPreviewHtmlWithUrls,
  buildSampleDocxBytes,
  cleanRichHtml,
  convertDocxToMarkdown,
  convertMarkdownToDocx,
  convertRichHtmlToMarkdown,
  createSamplePngBytes,
  DOC_MARKDOWN_LIMITS,
  DocMarkdownError,
  isLegacyDocBytes,
  isZipMagicBytes,
  renderDocxMarkdownForImageMode,
  renderMarkdownToSafePreviewHtml,
  SAMPLE_DIRTY_RICH_HTML,
  SAMPLE_MARKDOWN_SPEC,
  validateDocxBytes,
} from "./doc-markdown-converter-tools"
import { extractZipEntry, inspectZip } from "./zip-tools"

describe("doc-markdown-converter-tools", () => {
  it("completes a real end-to-end round-trip: Markdown -> real .docx -> mammoth + turndown -> Markdown", async () => {
    const sourceMarkdown = `# Architecture Overview

## Core Features

This paragraph has **bold text**, *italic note*, ~~deprecated part~~, \`inlineCode()\` and a [Spec Link](https://example.com/spec).

- First bullet item
- Second bullet item
  - Nested child item

1. Step one
2. Step two

- [x] Done task
- [ ] Open task

> Local processing keeps private documents offline.

| Module | Engine | Status |
| :--- | :---: | ---: |
| Parser | mammoth | Ready |
| Writer | docx | Ready |

\`\`\`ts
const answer = 42
\`\`\`

---`

    const built = await convertMarkdownToDocx(sourceMarkdown, {
      title: "Architecture Overview",
      author: "QA Bot",
      includePageNumbers: true,
      fontPreset: "cjk-sans",
      baseFontSizePt: 11,
    })

    expect(built.filename).toBe("Architecture-Overview.docx")
    expect(built.bytes.byteLength).toBeGreaterThan(2000)
    expect(isZipMagicBytes(built.bytes)).toBe(true)
    expect(built.stats.headings).toBe(2)
    expect(built.stats.tables).toBe(1)
    expect(built.stats.codeBlocks).toBe(1)
    expect(built.stats.links).toBe(1)
    expect(built.stats.listItems).toBe(7)

    // Verify DOCX archive itself has expected OOXML structure
    const docxZip = inspectZip(built.bytes)
    const docxPaths = docxZip.entries.map((entry) => entry.path)
    expect(docxPaths).toContain("word/document.xml")
    expect(docxPaths).toContain("[Content_Types].xml")

    // Round-trip: feed the generated .docx binary straight back into mammoth + turndown
    const roundTrip = await convertDocxToMarkdown(built.bytes, {
      fileName: built.filename,
      imageMode: "relative",
    })

    expect(roundTrip.markdown).toContain("# Architecture Overview")
    expect(roundTrip.markdown).toContain("## Core Features")
    expect(roundTrip.markdown).toContain("**bold text**")
    expect(roundTrip.markdown).toContain("*italic note*")
    expect(roundTrip.markdown).toContain("~~deprecated part~~")
    expect(roundTrip.markdown).toContain("[Spec Link](https://example.com/spec)")
    expect(roundTrip.markdown).toContain("First bullet item")
    expect(roundTrip.markdown).toContain("Nested child item")
    expect(roundTrip.markdown).toContain("Step one")
    expect(roundTrip.markdown).toContain("☑ Done task")
    expect(roundTrip.markdown).toContain("☐ Open task")
    expect(roundTrip.markdown).toContain("> ")
    expect(roundTrip.markdown).toContain("Local processing keeps private documents offline.")
    expect(roundTrip.markdown).toContain("| Module | Engine | Status |")
    expect(roundTrip.markdown).toContain("| Parser | mammoth | Ready |")
    expect(roundTrip.markdown).toContain("| Writer | docx | Ready |")
    expect(roundTrip.markdown).toContain("const answer = 42")
  })

  it("extracts embedded images losslessly from .docx, supports all 3 image modes, and builds a valid ZIP bundle", async () => {
    const sampleDocx = await buildSampleDocxBytes()
    expect(isZipMagicBytes(sampleDocx)).toBe(true)

    const result = await convertDocxToMarkdown(sampleDocx, {
      fileName: "architecture-review.docx",
      imageMode: "relative",
    })

    expect(result.baseName).toBe("architecture-review")
    expect(result.images).toHaveLength(1)

    const img = result.images[0]
    expect(img.id).toBe("image-001")
    expect(img.path).toBe("images/image-001.png")
    expect(img.mimeType).toBe("image/png")
    expect(img.extension).toBe("png")
    expect(img.previewable).toBe(true)
    // Verify PNG signature bytes are intact (lossless extraction)
    expect(Array.from(img.bytes.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    expect(img.size).toBe(img.bytes.byteLength)
    expect(result.totalImageBytes).toBe(img.size)

    // Relative mode references images/image-001.png
    expect(result.markdown).toContain("](images/image-001.png)")
    expect(result.markdown).toContain("RFC-2026 设计文档")
    expect(result.markdown).toContain("| 模块 | 引擎 | 状态 |")

    // Base64 mode inlines data URI
    const base64Md = renderDocxMarkdownForImageMode(result.cleanHtml, result.images, "base64")
    expect(base64Md).toContain("](data:image/png;base64,")
    expect(base64Md).not.toContain("](images/image-001.png)")

    // Remove mode strips images completely
    const removedMd = renderDocxMarkdownForImageMode(result.cleanHtml, result.images, "remove")
    expect(removedMd).not.toContain("![")
    expect(removedMd).not.toContain("image-001.png")

    // ZIP packaging bundles document.md + lossless images/*
    const zipBytes = await buildDocxMarkdownZip(result.markdown, result.images, result.baseName)
    const archive = inspectZip(zipBytes)
    const paths = archive.entries.map((e) => e.path)
    expect(paths).toEqual(["architecture-review.md", "images/image-001.png"])

    const mdEntry = archive.entries.find((e) => e.path === "architecture-review.md")!
    const imgEntry = archive.entries.find((e) => e.path === "images/image-001.png")!
    const extractedMd = new TextDecoder().decode(await extractZipEntry(archive, mdEntry.id))
    const extractedPng = await extractZipEntry(archive, imgEntry.id)
    expect(extractedMd).toBe(result.markdown)
    expect(Array.from(extractedPng)).toEqual(Array.from(img.bytes))
  })

  it("sanitizes XSS payloads and dirty office styles from rich HTML and respects Turndown options", () => {
    const dirty = `${SAMPLE_DIRTY_RICH_HTML}
      <p><a href="javascript:alert(9)">bad js link</a></p>
      <iframe src="https://evil.example/embed"></iframe>
      <img src="javascript:alert(1)" alt="bad" />`

    const res = convertRichHtmlToMarkdown(dirty)

    // XSS & dirty attributes must be completely absent from cleanHtml & previewHtml & markdown
    expect(res.cleanHtml).not.toMatch(/<script/i)
    expect(res.cleanHtml).not.toMatch(/<style/i)
    expect(res.cleanHtml).not.toMatch(/<iframe/i)
    expect(res.cleanHtml).not.toMatch(/onerror\s*=/i)
    expect(res.cleanHtml).not.toMatch(/onclick\s*=/i)
    expect(res.cleanHtml).not.toMatch(/javascript:/i)
    expect(res.cleanHtml).not.toMatch(/\sstyle\s*=/i)
    expect(res.cleanHtml).not.toMatch(/\sdata-[a-z0-9-]+\s*=/i)
    expect(res.previewHtml).not.toMatch(/<input/i)

    expect(res.markdown).not.toContain("window.__xss")
    expect(res.markdown).not.toContain("javascript:")
    expect(res.markdown).toContain("# 飞书 / 公众号富文本清洗示例")
    expect(res.markdown).toContain("**飞书文档**")
    expect(res.markdown).toContain("*Notion*")
    expect(res.markdown).toContain("~~冗余内联样式~~")
    expect(res.markdown).toContain("[参考链接](https://example.com/docs)")
    expect(res.markdown).toContain("- [x] 移除内联")
    expect(res.markdown).toContain("- [ ] 保留 GFM 表格列对齐与代码块语言标注")
    expect(res.markdown).toContain("| 来源平台 | 常见脏标签 | 清洗结果 |")
    expect(res.markdown).toContain("| :--- | :---: | ---: |")
    expect(res.markdown).toContain("```ts\nexport function hello")
    expect(res.markdown).toContain("![示例配图](https://example.com/banner.png)")
    expect(res.strippedStats.removedScriptsOrActive).toBeGreaterThanOrEqual(3)
    expect(res.strippedStats.removedStylesOrAttrs).toBeGreaterThan(5)

    // Fine-tuning options: setext headings, * bullets, ~~~ fence, strip images & links
    const tuned = convertRichHtmlToMarkdown(SAMPLE_DIRTY_RICH_HTML, {
      headingStyle: "setext",
      bulletListMarker: "*",
      fence: "~~~",
      keepImages: false,
      keepLinks: false,
    })
    expect(tuned.markdown).toContain("飞书 / 公众号富文本清洗示例\n===")
    expect(tuned.markdown).toContain("* [x] ")
    expect(tuned.markdown).toContain("~~~ts\n")
    expect(tuned.markdown).not.toContain("![示例配图]")
    expect(tuned.markdown).not.toContain("https://example.com/docs")
    expect(tuned.markdown).toContain("参考链接")
  })

  it("blocks legacy binary .doc files, invalid/corrupt .docx payloads, and oversized inputs", async () => {
    // Legacy OLE2 .doc signature
    const legacyDoc = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00])
    expect(isLegacyDocBytes(legacyDoc)).toBe(true)
    expect(() => validateDocxBytes(legacyDoc, "old-report.doc")).toThrowError(DocMarkdownError)
    try {
      await convertDocxToMarkdown(legacyDoc, { fileName: "old-report.doc" })
      expect.unreachable("should reject legacy .doc")
    } catch (err) {
      expect(err).toBeInstanceOf(DocMarkdownError)
      expect((err as DocMarkdownError).code).toBe("legacyDocUnsupported")
    }

    // Random non-ZIP bytes with .docx name
    const bogus = new TextEncoder().encode("not a valid docx zip archive")
    await expect(convertDocxToMarkdown(bogus, { fileName: "fake.docx" })).rejects.toMatchObject({
      code: "invalidDocx",
    })

    // Empty input
    await expect(convertDocxToMarkdown(new Uint8Array(0))).rejects.toMatchObject({
      code: "emptyInput",
    })
    expect(() => convertRichHtmlToMarkdown("   ")).toThrowError(DocMarkdownError)
    await expect(convertMarkdownToDocx("   ")).rejects.toMatchObject({ code: "emptyInput" })

    // Oversized HTML & Markdown
    const hugeHtml = `<p>${"a".repeat(DOC_MARKDOWN_LIMITS.maxHtmlChars + 10)}</p>`
    expect(() => convertRichHtmlToMarkdown(hugeHtml)).toThrowError(
      expect.objectContaining({ code: "htmlTooLarge" }),
    )
    const hugeMd = "x".repeat(DOC_MARKDOWN_LIMITS.maxMarkdownChars + 10)
    await expect(convertMarkdownToDocx(hugeMd)).rejects.toMatchObject({
      code: "markdownTooLarge",
    })

    // Oversized DOCX check via mock object with size > 32 MB
    const oversizedBuf = new Uint8Array(DOC_MARKDOWN_LIMITS.maxDocxBytes + 1)
    expect(() => validateDocxBytes(oversizedBuf, "huge.docx")).toThrowError(
      expect.objectContaining({ code: "docxTooLarge" }),
    )
  })

  it("handles SAMPLE_MARKDOWN_SPEC, inline data-URL images, and strips dangerous links/XSS in preview", async () => {
    const png = createSamplePngBytes(40, 20)
    const dataUrl = `data:image/png;base64,${Buffer.from(png).toString("base64")}`
    const mdWithMediaAndXss = `${SAMPLE_MARKDOWN_SPEC}

![Tiny Banner](${dataUrl})

[Unsafe](javascript:alert(1))

<script>alert('xss')</script>`

    const preview = renderMarkdownToSafePreviewHtml(mdWithMediaAndXss)
    expect(preview).not.toMatch(/<script/i)
    expect(preview).not.toMatch(/javascript:/i)
    expect(preview).toContain("本地文档转换引擎技术方案")

    const docxResult = await convertMarkdownToDocx(mdWithMediaAndXss, {
      title: "Spec\x00Doc",
      author: "Tester",
      includePageNumbers: false,
      fontPreset: "cjk-serif",
      baseFontSizePt: 12,
    })
    expect(isZipMagicBytes(docxResult.bytes)).toBe(true)

    // Verify embedded PNG from Markdown data-URL is actually extractable back out of the generated .docx!
    const back = await convertDocxToMarkdown(docxResult.bytes, { fileName: docxResult.filename })
    expect(back.images).toHaveLength(1)
    expect(back.images[0].mimeType).toBe("image/png")
    expect(back.markdown).not.toContain("javascript:")
  })

  it("cleanRichHtml returns empty result on blank input", () => {
    expect(cleanRichHtml("   ").cleanHtml).toBe("")
  })

  it("buildDocxPreviewHtmlWithUrls preserves mapped local blob: images while blocking XSS and attacker blob: URIs", () => {
    const rawHtml = `<p>Hello</p>
      <script>alert(1)</script>
      <img src="images/image-001.png" alt="Diagram" onerror="alert(2)" />
      <img src="blob:https://evil.example/unmapped" alt="Attacker" />
      <img src="images/image-002.png" alt="RejectedNonBlob" />`

    const urlMap = new Map<string, string>([
      ["images/image-001.png", "blob:http://localhost/safe-img-1"],
      ["images/image-002.png", "javascript:alert(3)"],
    ])

    const preview = buildDocxPreviewHtmlWithUrls(rawHtml, urlMap)
    expect(preview).not.toMatch(/<script/i)
    expect(preview).not.toMatch(/onerror\s*=/i)
    expect(preview).not.toContain("blob:https://evil.example/unmapped")
    expect(preview).not.toContain("javascript:alert(3)")
    expect(preview).toContain('src="blob:http://localhost/safe-img-1"')
  })

  it("renderMarkdownToSafePreviewHtml renders GFM task list checkboxes as ☑/☐ without <input> tags", () => {
    const preview = renderMarkdownToSafePreviewHtml("- [x] Finished item\n- [ ] Pending item")
    expect(preview).not.toMatch(/<input/i)
    expect(preview).toContain("☑")
    expect(preview).toContain("☐")
    expect(preview).toContain("Finished item")
    expect(preview).toContain("Pending item")
  })
})
