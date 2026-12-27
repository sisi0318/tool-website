import { unzipSync, zipSync, type Zippable } from "fflate"
import { describe, expect, it } from "vitest"

import {
  buildChaptersMarkdownZip,
  buildImagesZip,
  buildMergedChaptersMarkdown,
  buildMergedChaptersPlainText,
  buildReaderChapterHtml,
  buildSampleEpubBytes,
  computeRagStats,
  convertChapterToMarkdown,
  createSampleEpubFile,
  createSamplePngBytes,
  DEFAULT_MARKDOWN_EXPORT_OPTIONS,
  detectSafeRasterImage,
  EpubToolkitError,
  isZipLocalHeaderMagic,
  parseEpubBytes,
  parseReaderInternalHref,
  resolveEpubRelativePath,
  sanitizeArchivePath,
  searchEpubChapters,
  unwrapIncomingEpubFile,
  validateEpubFile,
} from "./epub-toolkit-tools"
import { enEpubToolkit, enEpubToolkitToolMeta } from "./translations/en-namespaces/epubToolkit"
import { zhEpubToolkit } from "./translations/zh-namespaces/epubToolkit"

function utf8(text: string): Uint8Array {
  const raw = new TextEncoder().encode(text)
  return new Uint8Array(raw)
}

function buildCustomEpubZip(entries: Record<string, Uint8Array | string>): Uint8Array {
  const zippable: Zippable = {}
  for (const [path, val] of Object.entries(entries)) {
    const data = typeof val === "string" ? utf8(val) : new Uint8Array(val)
    zippable[path] = [data, { level: path === "mimetype" ? 0 : 6 }]
  }
  return new Uint8Array(zipSync(zippable))
}

function extractPlaceholders(text: string): string[] {
  return Array.from(new Set(text.match(/\{[a-zA-Z0-9_]+\}/g) ?? [])).sort()
}

describe("epub-toolkit-tools", () => {
  it("synthesizes a valid bilingual illustrated EPUB 3 and completes full parse round-trip", () => {
    const sampleBytes = buildSampleEpubBytes()
    expect(isZipLocalHeaderMagic(sampleBytes)).toBe(true)

    const book = parseEpubBytes(sampleBytes, { fileName: "sample-epub3-handbook.epub" })
    expect(book.metadata.title).toContain("离线 EPUB 3 工程手册")
    expect(book.metadata.author).toBe("Tool Website Editorial")
    expect(book.metadata.language).toBe("zh-CN")
    expect(book.metadata.publisher).toBe("Local Web Workbench Press")
    expect(book.metadata.identifier).toBe("urn:isbn:978-0-000-00350-1")
    expect(book.metadata.epubVersion).toBe("3.0")
    expect(book.metadata.subjects).toContain("EPUB 3")

    // TOC & nested subsection
    expect(book.toc).toHaveLength(3)
    expect(book.toc[0].chapterIndex).toBe(0)
    expect(book.toc[0].children).toHaveLength(1)
    expect(book.toc[0].children[0].fragment).toBe("note-security")
    expect(book.toc[1].chapterIndex).toBe(1)
    expect(book.toc[2].chapterIndex).toBe(2)

    // 3 chapters + cross-chapter internal link rewriting
    expect(book.chapters).toHaveLength(3)
    expect(book.chapters[0].sanitizedHtml).toContain('href="#epub-ch-1"')
    expect(book.chapters[0].sanitizedHtml).toContain('href="#epub-anchor-note-security"')
    expect(book.chapters[0].sanitizedHtml).toContain('id="epub-anchor-note-security"')

    // Safe raster images (cover + chapter 2 diagram) with parsed PNG dimensions
    expect(book.images).toHaveLength(2)
    expect(book.coverImageId).toBeTruthy()
    const cover = book.images.find((img) => img.isCover)
    expect(cover).toBeDefined()
    expect(cover?.width).toBe(240)
    expect(cover?.height).toBe(320)
    expect(cover?.mimeType).toBe("image/png")

    const diagram = book.images.find((img) => !img.isCover)
    expect(diagram).toBeDefined()
    expect(diagram?.width).toBe(320)
    expect(diagram?.height).toBe(180)
    expect(book.chapters[1].imageIds).toContain(diagram!.id)

    // Full-book keyword search
    const hits = searchEpubChapters(book, "DOMPurify")
    expect(hits.length).toBeGreaterThanOrEqual(1)
    expect(hits[0].chapterIndex).toBe(0)
    expect(hits[0].matchCount).toBeGreaterThanOrEqual(1)

    // Internal link parser
    expect(parseReaderInternalHref("#epub-ch-1--sec-2")).toEqual({
      type: "chapter",
      chapterIndex: 1,
      anchorId: "epub-anchor-sec-2",
    })
    expect(parseReaderInternalHref("#epub-anchor-note-security")).toEqual({
      type: "anchor",
      anchorId: "epub-anchor-note-security",
    })
  })

  it("falls back cleanly to EPUB 2 toc.ncx when EPUB 3 nav.xhtml is absent", () => {
    const epub2Bytes = buildCustomEpubZip({
      mimetype: "application/epub+zip",
      "META-INF/container.xml": `<?xml version="1.0"?><container version="1.0"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
      "content.opf": `<?xml version="1.0"?><package version="2.0">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>EPUB 2 Classic</dc:title>
          <dc:creator>Ada</dc:creator>
          <dc:language>en</dc:language>
        </metadata>
        <manifest>
          <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
          <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine toc="ncx"><itemref idref="c1"/></spine>
      </package>`,
      "toc.ncx": `<?xml version="1.0"?><ncx><navMap><navPoint id="n1"><navLabel><text>Opening</text></navLabel><content src="ch1.xhtml"/></navPoint></navMap></ncx>`,
      "ch1.xhtml": `<html><body><h1>Opening</h1><p>Hello EPUB 2 world.</p></body></html>`,
    })

    const book = parseEpubBytes(epub2Bytes, { fileName: "classic.epub" })
    expect(book.metadata.epubVersion).toBe("2.0")
    expect(book.toc).toHaveLength(1)
    expect(book.toc[0].label).toBe("Opening")
    expect(book.toc[0].chapterIndex).toBe(0)
  })

  it("blocks Zip-Slip traversal paths in ZIP archives and OPF relative path resolution", () => {
    expect(sanitizeArchivePath("../evil.txt")).toBeNull()
    expect(sanitizeArchivePath("OEBPS/../../secret.txt")).toBeNull()
    expect(sanitizeArchivePath("/etc/passwd")).toBeNull()
    expect(sanitizeArchivePath("C:\\Windows\\win.ini")).toBeNull()
    expect(sanitizeArchivePath("OEBPS/ch1.xhtml\x00.png")).toBeNull()
    expect(sanitizeArchivePath("OEBPS/text/ch1.xhtml")).toBe("OEBPS/text/ch1.xhtml")

    expect(resolveEpubRelativePath("OEBPS/text/ch1.xhtml", "../images/a.png")).toBe("OEBPS/images/a.png")
    expect(resolveEpubRelativePath("OEBPS/text/ch1.xhtml", "../../../etc/passwd")).toBeNull()
    expect(resolveEpubRelativePath("OEBPS/text/ch1.xhtml", "https://evil.com/a.png")).toBeNull()
    expect(resolveEpubRelativePath("OEBPS/text/ch1.xhtml", "javascript:alert(1)")).toBeNull()

    const zipWithSlip = buildCustomEpubZip({
      mimetype: "application/epub+zip",
      "../escape.txt": "should never be extracted",
      "/abs-escape.txt": "should never be extracted",
      "META-INF/container.xml": `<?xml version="1.0"?><container version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
      "OEBPS/content.opf": `<?xml version="1.0"?><package version="3.0">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Slip Test</dc:title><dc:language>en</dc:language></metadata>
        <manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest>
        <spine><itemref idref="c1"/></spine>
      </package>`,
      "OEBPS/ch1.xhtml": `<html><body><h1>Safe Chapter</h1><p>Body text.</p></body></html>`,
    })

    const book = parseEpubBytes(zipWithSlip, { fileName: "slip.epub" })
    expect(book.security.blockedPaths).toEqual(
      expect.arrayContaining(["../escape.txt", "/abs-escape.txt"]),
    )
    expect(book.chapters).toHaveLength(1)
  })

  it("enforces entry count, single-entry streaming Inflate bomb, and cumulative decompression budget guards", () => {
    // 1. Entry count guard
    const sampleBytes = buildSampleEpubBytes()
    expect(() =>
      parseEpubBytes(sampleBytes, { limits: { maxEntries: 3 } }),
    ).toThrowError(EpubToolkitError)
    try {
      parseEpubBytes(sampleBytes, { limits: { maxEntries: 3 } })
    } catch (err) {
      expect((err as EpubToolkitError).code).toBe("tooManyEntries")
    }

    // 2. Single-entry high-ratio zero-byte DEFLATE bomb with forged tiny header originalSize
    const hugeZeros = new Uint8Array(256 * 1024) // 256 KB zeros compresses to < 500 B
    const bombZip = buildCustomEpubZip({
      mimetype: "application/epub+zip",
      "META-INF/container.xml": `<?xml version="1.0"?><container version="1.0"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
      "content.opf": `<?xml version="1.0"?><package version="3.0">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Bomb</dc:title><dc:language>en</dc:language></metadata>
        <manifest><item id="c1" href="bomb.xhtml" media-type="application/xhtml+xml"/></manifest>
        <spine><itemref idref="c1"/></spine>
      </package>`,
      "bomb.xhtml": hugeZeros,
    })

    // Forge central directory originalSize of bomb.xhtml to 100 bytes so ONLY streaming Inflate catches it!
    const forgedBomb = new Uint8Array(bombZip)
    const view = new DataView(forgedBomb.buffer)
    const needle = utf8("bomb.xhtml")
    for (let i = 0; i < forgedBomb.length - 46 - needle.length; i += 1) {
      if (
        view.getUint32(i, true) === 0x02014b50 &&
        forgedBomb.subarray(i + 46, i + 46 + needle.length).every((b, idx) => b === needle[idx])
      ) {
        view.setUint32(i + 24, 100, true) // forged uncompressed size = 100 B
        break
      }
    }

    expect(() =>
      parseEpubBytes(forgedBomb, {
        limits: { maxSingleEntryBytes: 16 * 1024, maxTotalUnpackedBytes: 1024 * 1024 },
      }),
    ).toThrowError(EpubToolkitError)
    try {
      parseEpubBytes(forgedBomb, {
        limits: { maxSingleEntryBytes: 16 * 1024, maxTotalUnpackedBytes: 1024 * 1024 },
      })
    } catch (err) {
      expect((err as EpubToolkitError).code).toBe("singleEntryTooLarge")
    }

    // 3. Cumulative unpacked budget guard across multiple entries
    const chPayload = `<html xmlns="http://www.w3.org/1999/xhtml"><body><p>${"A".repeat(8000)}</p></body></html>`
    const multiZip = buildCustomEpubZip({
      mimetype: "application/epub+zip",
      "META-INF/container.xml": `<?xml version="1.0"?><container version="1.0"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
      "content.opf": `<?xml version="1.0"?><package version="3.0">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Multi</dc:title><dc:language>en</dc:language></metadata>
        <manifest>
          <item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>
          <item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/>
          <item id="c3" href="c3.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine>
      </package>`,
      "c1.xhtml": chPayload,
      "c2.xhtml": chPayload,
      "c3.xhtml": chPayload,
    })

    try {
      parseEpubBytes(multiZip, {
        limits: { maxSingleEntryBytes: 20 * 1024, maxTotalUnpackedBytes: 18 * 1024 },
      })
      expect.unreachable("Should have thrown totalSizeLimitExceeded")
    } catch (err) {
      expect(err).toBeInstanceOf(EpubToolkitError)
      expect((err as EpubToolkitError).code).toBe("totalSizeLimitExceeded")
    }
  })

  it("strips <script>, <iframe>, on* handlers, attacker blob:/javascript: URIs, SVG images, and external https:// tracking pixels via DOMPurify", () => {
    const safePng = createSamplePngBytes(16, 16, {
      topRgb: [10, 20, 30],
      bottomRgb: [40, 50, 60],
      accentRgb: [255, 255, 255],
    })
    const hostileEpub = buildCustomEpubZip({
      mimetype: "application/epub+zip",
      "META-INF/container.xml": `<?xml version="1.0"?><container version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
      "OEBPS/content.opf": `<?xml version="1.0"?><package version="3.0">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>XSS Torture</dc:title><dc:language>en</dc:language></metadata>
        <manifest>
          <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
          <item id="good-img" href="images/safe.png" media-type="image/png"/>
          <item id="bad-svg" href="images/evil.svg" media-type="image/svg+xml"/>
        </manifest>
        <spine><itemref idref="c1"/></spine>
      </package>`,
      "OEBPS/images/safe.png": safePng,
      "OEBPS/images/evil.svg": `<svg xmlns="http://www.w3.org/2000/svg" onload="alert('svg')"><script>alert(1)</script></svg>`,
      "OEBPS/text/ch1.xhtml": `<?xml version="1.0"?>
        <html xmlns="http://www.w3.org/1999/xhtml">
          <head><style>body { background: url(https://tracker.evil/bg.png); }</style><link rel="stylesheet" href="https://evil.com/x.css"/><base href="https://evil.com/"/></head>
          <body>
            <h1 onclick="alert('xss')">Safe Heading</h1>
            <script>window.__pwned = true</script>
            <iframe src="https://evil.com/frame"></iframe>
            <object data="https://evil.com/obj"></object>
            <embed src="https://evil.com/emb"/>
            <form action="https://evil.com/steal"><input type="text"/></form>
            <img src="https://tracker.evil/pixel.gif" alt="tracker" onerror="alert(2)"/>
            <img src="blob:https://attacker.example/spoofed" alt="spoof"/>
            <img src="../images/evil.svg" alt="svg"/>
            <img src="../images/safe.png" alt="Valid Diagram" onmouseover="alert(3)"/>
            <a href="javascript:alert(4)">Bad Link</a>
            <p style="color:red">Clean paragraph</p>
          </body>
        </html>`,
    })

    const book = parseEpubBytes(hostileEpub, { fileName: "hostile.epub" })
    expect(book.images).toHaveLength(1)
    expect(book.images[0].filename).toBe("safe.png")
    expect(book.security.skippedSvgImages).toBe(1)
    expect(book.security.strippedExternalResources).toBeGreaterThanOrEqual(2)
    expect(book.security.strippedActiveTags).toBeGreaterThanOrEqual(5)

    // Render with trusted blob: URL map
    const urlMap = new Map<string, string>([[book.images[0].id, "blob:http://localhost/trusted-safe-png"]])
    const rendered = buildReaderChapterHtml(book.chapters[0].sanitizedHtml, urlMap)

    expect(rendered).toContain("Safe Heading")
    expect(rendered).toContain("Clean paragraph")
    expect(rendered).toContain('src="blob:http://localhost/trusted-safe-png"')

    // Zero dangerous elements, handlers, or external URLs survive!
    expect(rendered).not.toMatch(/<script\b/i)
    expect(rendered).not.toMatch(/<iframe\b/i)
    expect(rendered).not.toMatch(/<object\b/i)
    expect(rendered).not.toMatch(/<embed\b/i)
    expect(rendered).not.toMatch(/<form\b/i)
    expect(rendered).not.toMatch(/<style\b/i)
    expect(rendered).not.toMatch(/<link\b/i)
    expect(rendered).not.toMatch(/<base\b/i)
    expect(rendered).not.toMatch(/<svg\b/i)
    expect(rendered).not.toMatch(/\son[a-z]+\s*=/i)
    expect(rendered).not.toContain("tracker.evil")
    expect(rendered).not.toContain("attacker.example")
    expect(rendered).not.toContain("javascript:")
    expect(rendered).not.toContain("style=")

    // Also verify detectSafeRasterImage blocks SVG masquerading with magic or declared MIME
    expect(detectSafeRasterImage(utf8("<svg></svg>"), "image/svg+xml")).toBeNull()
    expect(detectSafeRasterImage(safePng, "image/svg+xml")).toBeNull()
  })

  it("exports images ZIP, numbered Zip-Slip-free chapter Markdown ZIP, merged Markdown with frontmatter, and merged TXT", () => {
    const book = parseEpubBytes(buildSampleEpubBytes(), { fileName: "handbook.epub" })

    // 1. Images ZIP
    const imgZip = buildImagesZip(book)
    expect(imgZip.fileName).toBe("handbook-images.zip")
    expect(imgZip.entryNames).toHaveLength(2)
    expect(imgZip.entryNames[0]).toBe("00-cover.png")
    const unpackedImgs = unzipSync(imgZip.bytes)
    expect(Object.keys(unpackedImgs)).toHaveLength(2)
    expect(detectSafeRasterImage(unpackedImgs["00-cover.png"])?.mimeType).toBe("image/png")

    // 2. Numbered Markdown chapters ZIP
    const mdZip = buildChaptersMarkdownZip(book, [0, 1, 2], DEFAULT_MARKDOWN_EXPORT_OPTIONS)
    expect(mdZip.fileName).toBe("handbook-chapters-md.zip")
    expect(mdZip.entryNames).toHaveLength(3)
    for (const name of mdZip.entryNames) {
      expect(name).toMatch(/^0[1-3]-.+\.md$/)
      expect(name).not.toContain("..")
      expect(name).not.toContain("/")
      expect(name).not.toContain("\\")
    }
    const unpackedMd = unzipSync(mdZip.bytes)
    const ch2Md = new TextDecoder().decode(unpackedMd[mdZip.entryNames[1]])
    expect(ch2Md).toContain("title:")
    expect(ch2Md).toContain("chapter_index: 2")
    expect(ch2Md).toContain("![EPUB 3 Pipeline Architecture Diagram](images/architecture.png)")
    expect(ch2Md).toContain("| File Path | Role | Spec |")

    // 3. Single chapter conversion without frontmatter or image refs
    const ch2PlainMd = convertChapterToMarkdown(book, book.chapters[1], {
      ...DEFAULT_MARKDOWN_EXPORT_OPTIONS,
      includeFrontmatter: false,
      includeImageRefs: false,
    })
    expect(ch2PlainMd).not.toMatch(/^---/)
    expect(ch2PlainMd).not.toContain("images/architecture.png")

    // 4. Merged Markdown & Plain Text + RAG token stats
    const mergedMd = buildMergedChaptersMarkdown(book, [0, 2], DEFAULT_MARKDOWN_EXPORT_OPTIONS)
    expect(mergedMd).toContain("chapters_exported: 2")
    expect(mergedMd).toContain("第 1 章 离线安全阅读导览")
    expect(mergedMd).toContain("第 3 章 RAG 知识库 Markdown 切片实践")

    const mergedTxt = buildMergedChaptersPlainText(book, [0, 1])
    expect(mergedTxt).toContain(book.metadata.title)
    expect(mergedTxt).toContain("Chapter 2 · EPUB 3 Package & Architecture")

    const ragStats = computeRagStats(mergedMd)
    expect(ragStats.cjkChars).toBeGreaterThan(50)
    expect(ragStats.latinWords).toBeGreaterThan(10)
    expect(ragStats.words).toBe(ragStats.cjkChars + ragStats.latinWords)
    expect(ragStats.estimatedTokens).toBeGreaterThan(ragStats.words)
  })

  it("rejects spoofed MIME types, invalid extensions, missing magic/container, and raw invalid/empty Blobs without forging .epub", () => {
    // Valid sample File passes
    const sampleFile = createSampleEpubFile()
    expect(() => validateEpubFile(sampleFile)).not.toThrow()

    // Empty file rejected
    const emptyFile = new File([], "empty.epub", { type: "application/epub+zip" })
    expect(() => validateEpubFile(emptyFile)).toThrowError(EpubToolkitError)

    // Spoofed MIME with .epub extension rejected
    for (const badMime of ["text/html", "application/pdf", "image/png", "image/svg+xml", "text/plain"]) {
      const fake = new File(["hello"], "spoofed.epub", { type: badMime })
      try {
        validateEpubFile(fake)
        expect.unreachable(`Should reject MIME ${badMime}`)
      } catch (err) {
        expect(err).toBeInstanceOf(EpubToolkitError)
        expect((err as EpubToolkitError).code).toBe("invalidMimeType")
      }
    }

    // Wrong extension with empty/generic MIME rejected
    const wrongExt = new File(["PK\x03\x04"], "notes.txt", { type: "" })
    try {
      validateEpubFile(wrongExt)
      expect.unreachable("Should reject .txt")
    } catch (err) {
      expect((err as EpubToolkitError).code).toBe("invalidExtension")
    }

    // Invalid ZIP magic rejected
    try {
      parseEpubBytes(utf8("%PDF-1.7 not a zip"))
      expect.unreachable("Should reject non-ZIP magic")
    } catch (err) {
      expect((err as EpubToolkitError).code).toBe("invalidZipMagic")
    }

    // ZIP without META-INF/container.xml rejected
    const plainZip = buildCustomEpubZip({ "hello.txt": "world" })
    try {
      parseEpubBytes(plainZip)
      expect.unreachable("Should reject missing container.xml")
    } catch (err) {
      expect((err as EpubToolkitError).code).toBe("missingContainerXml")
    }

    // unwrapIncomingEpubFile: strictly rejects empty Blob, empty-MIME Blob, and non-EPUB Blob
    const emptyBlob = new Blob([], { type: "application/epub+zip" })
    expect(() => unwrapIncomingEpubFile(emptyBlob)).toThrowError(EpubToolkitError)

    const noMimeBlob = new Blob([buildSampleEpubBytes()], { type: "" })
    try {
      unwrapIncomingEpubFile(noMimeBlob)
      expect.unreachable("Should reject raw Blob with empty MIME")
    } catch (err) {
      expect((err as EpubToolkitError).code).toBe("invalidMimeType")
    }

    const pdfBlob = new Blob(["%PDF-1.7"], { type: "application/pdf" })
    try {
      unwrapIncomingEpubFile(pdfBlob)
      expect.unreachable("Should reject raw application/pdf Blob")
    } catch (err) {
      expect((err as EpubToolkitError).code).toBe("invalidMimeType")
    }

    // Valid raw Blob with application/epub+zip MIME is accepted cleanly
    const validEpubBlob = new Blob([buildSampleEpubBytes()], { type: "application/epub+zip" })
    const unwrapped = unwrapIncomingEpubFile(validEpubBlob)
    expect(unwrapped).toBeInstanceOf(File)
    expect(unwrapped?.type).toBe("application/epub+zip")
    expect(unwrapped?.name).toBe("incoming-book.epub")
  })

  it("maintains 100% key and {placeholder} parity between zhEpubToolkit and enEpubToolkit", () => {
    const zhKeys = Object.keys(zhEpubToolkit).sort()
    const enKeys = Object.keys(enEpubToolkit).sort()
    expect(enKeys).toEqual(zhKeys)
    expect(zhKeys.length).toBeGreaterThan(80)

    for (const key of zhKeys) {
      const zhVal = zhEpubToolkit[key as keyof typeof zhEpubToolkit]
      const enVal = enEpubToolkit[key as keyof typeof enEpubToolkit]
      expect(typeof zhVal).toBe("string")
      expect(typeof enVal).toBe("string")
      expect(zhVal.trim().length).toBeGreaterThan(0)
      expect(enVal.trim().length).toBeGreaterThan(0)
      expect(extractPlaceholders(enVal)).toEqual(extractPlaceholders(zhVal))
    }

    expect(enEpubToolkitToolMeta.name.trim().length).toBeGreaterThan(5)
    expect(enEpubToolkitToolMeta.description.trim().length).toBeGreaterThan(15)
  })

  it("neutralizes XML DOCTYPE/ENTITY expansion (Billion Laughs) and honors AbortSignal cancellation", () => {
    const xxeEpub = buildCustomEpubZip({
      mimetype: "application/epub+zip",
      "META-INF/container.xml": `<?xml version="1.0"?>
        <!DOCTYPE container [
          <!ENTITY lol "lol">
          <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
        ]>
        <container version="1.0"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
      "content.opf": `<?xml version="1.0"?>
        <!DOCTYPE package [<!ENTITY bomb "BOOM_EXPANDED">]>
        <package version="3.0">
          <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Safe &amp; Sound &bomb;</dc:title><dc:language>en</dc:language></metadata>
          <manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest>
          <spine><itemref idref="c1"/></spine>
        </package>`,
      "ch1.xhtml": `<html><body><h1>Entity Test</h1><p>Clean text &amp; entities.</p></body></html>`,
    })

    const book = parseEpubBytes(xxeEpub, { fileName: "xxe.epub" })
    expect(book.metadata.title).toContain("Safe & Sound")
    expect(book.metadata.title).not.toContain("BOOM_EXPANDED")

    const controller = new AbortController()
    controller.abort()
    try {
      parseEpubBytes(buildSampleEpubBytes(), { signal: controller.signal })
      expect.unreachable("Should abort immediately")
    } catch (err) {
      expect(err).toBeInstanceOf(EpubToolkitError)
      expect((err as EpubToolkitError).code).toBe("cancelled")
    }
  })
})
