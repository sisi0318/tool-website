import { describe, expect, it } from "vitest"

import {
  buildBadgeSvgMarkup,
  buildWebManifestObject,
  computeSteppedDownsampleSteps,
  countGraphemes,
  dataUrlToImageFile,
  DEFAULT_BADGE_OPTIONS,
  DEFAULT_MANIFEST_OPTIONS,
  encodePngLayersToIco,
  encodeRgbaToPng,
  FaviconGeneratorError,
  formatWebManifestJson,
  generateFaviconHtmlTags,
  inspectIcoBinary,
  inspectRasterHeaderDimensions,
  inspectSvgDimensions,
  normalizeIconPathPrefix,
  PNG_SIGNATURE,
  validateBadgeOptions,
  validateIcoLayerSizes,
  withSvgRasterDimensions,
} from "./favicon-generator-tools"
import {
  createFaviconZipArchive,
  readBlobBytes,
  sanitizeSvgMarkup,
  unwrapIncomingFaviconTransfer,
  type GeneratedFaviconPack,
} from "./favicon-generator-client"
import { inspectZip } from "./zip-tools"

function makeSolidPng(size: number, r = 74, g = 129, b = 53, a = 255): Uint8Array<ArrayBuffer> {
  const rgba = new Uint8Array(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    rgba[i * 4] = r
    rgba[i * 4 + 1] = g
    rgba[i * 4 + 2] = b
    rgba[i * 4 + 3] = a
  }
  return encodeRgbaToPng(rgba, size, size)
}

function makeMinimalPngHeaderBytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33)
  bytes.set(PNG_SIGNATURE, 0)
  const view = new DataView(bytes.buffer)
  view.setUint32(8, 13, false)
  bytes.set([73, 72, 68, 82], 12) // IHDR
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  bytes[24] = 8
  bytes[25] = 6
  return bytes
}

describe("favicon-generator-tools: Standard ICO Binary Encoder & Validator", () => {
  it("encodes multi-layer PNGs into a valid Microsoft ICO container including 256px 0-byte rule", () => {
    const png16 = makeSolidPng(16)
    const png32 = makeSolidPng(32)
    const png48 = makeSolidPng(48)
    const png256 = makeSolidPng(256)

    // Pass unsorted intentionally to verify canonical ascending layer sorting
    const icoBytes = encodePngLayersToIco([
      { size: 256, pngBytes: png256 },
      { size: 32, pngBytes: png32 },
      { size: 16, pngBytes: png16 },
      { size: 48, pngBytes: png48 },
    ])

    // Verify ICONDIR (6 bytes LE)
    const view = new DataView(icoBytes.buffer, icoBytes.byteOffset, icoBytes.byteLength)
    expect(view.getUint16(0, true)).toBe(0) // idReserved = 0
    expect(view.getUint16(2, true)).toBe(1) // idType = 1 (ICO)
    expect(view.getUint16(4, true)).toBe(4) // idCount = 4

    // Verify roundtrip via strict inspectIcoBinary
    const parsed = inspectIcoBinary(icoBytes)
    expect(parsed.count).toBe(4)
    expect(parsed.totalBytes).toBe(icoBytes.byteLength)

    const expectedSizes = [16, 32, 48, 256]
    const expectedPayloads = [png16, png32, png48, png256]
    let expectedOffset = 6 + 4 * 16

    for (let i = 0; i < 4; i++) {
      const entry = parsed.entries[i]
      const size = expectedSizes[i]
      const payload = expectedPayloads[i]

      expect(entry.width).toBe(size)
      expect(entry.height).toBe(size)
      expect(entry.rawWidthByte).toBe(size === 256 ? 0 : size)
      expect(entry.rawHeightByte).toBe(size === 256 ? 0 : size)
      expect(entry.colorCount).toBe(0)
      expect(entry.reserved).toBe(0)
      expect(entry.planes).toBe(1)
      expect(entry.bitCount).toBe(32)
      expect(entry.bytesInRes).toBe(payload.byteLength)
      expect(entry.imageOffset).toBe(expectedOffset)
      expect(entry.isPng).toBe(true)
      expect(entry.pngWidth).toBe(size)
      expect(entry.pngHeight).toBe(size)
      expect(Array.from(entry.payload.subarray(0, 8))).toEqual(Array.from(PNG_SIGNATURE))
      expect(entry.payload).toEqual(payload)

      expectedOffset += payload.byteLength
    }
    expect(expectedOffset).toBe(icoBytes.byteLength)
  })

  it("rejects invalid layer inputs, dimension mismatches, and malformed ICO binaries", () => {
    const png16 = makeSolidPng(16)
    const png32 = makeSolidPng(32)

    expect(() => encodePngLayersToIco([])).toThrowError(FaviconGeneratorError)
    expect(() => encodePngLayersToIco([{ size: 512, pngBytes: png16 }])).toThrowError(
      FaviconGeneratorError,
    )
    expect(() =>
      encodePngLayersToIco([
        { size: 16, pngBytes: png16 },
        { size: 16, pngBytes: png16 },
      ]),
    ).toThrowError(FaviconGeneratorError)
    // Dimension mismatch (says 32, payload is 16x16 PNG)
    expect(() => encodePngLayersToIco([{ size: 32, pngBytes: png16 }])).toThrowError(
      FaviconGeneratorError,
    )
    // Non-PNG bytes
    expect(() =>
      encodePngLayersToIco([{ size: 16, pngBytes: new Uint8Array(40).fill(1) }]),
    ).toThrowError(FaviconGeneratorError)

    // Corrupt ICO header & truncated directory
    const valid = encodePngLayersToIco([
      { size: 16, pngBytes: png16 },
      { size: 32, pngBytes: png32 },
    ])
    const badType = new Uint8Array(valid)
    badType[2] = 2 // CUR instead of ICO
    expect(() => inspectIcoBinary(badType)).toThrowError(FaviconGeneratorError)

    const badReserved = new Uint8Array(valid)
    badReserved[6 + 3] = 1 // non-zero ICONDIRENTRY reserved byte
    expect(() => inspectIcoBinary(badReserved)).toThrowError(FaviconGeneratorError)

    const truncated = valid.subarray(0, valid.byteLength - 10)
    expect(() => inspectIcoBinary(truncated)).toThrowError(FaviconGeneratorError)

    expect(() => validateIcoLayerSizes([])).toThrowError(FaviconGeneratorError)
    expect(() => validateIcoLayerSizes([24])).toThrowError(FaviconGeneratorError)
    expect(validateIcoLayerSizes([48, 16, 32, 16])).toEqual([16, 32, 48])
  })
})

describe("favicon-generator-tools: Stepped Downsampling Planner", () => {
  it("halves progressively so no single draw step shrinks by more than 2x", () => {
    expect(computeSteppedDownsampleSteps(1024, 1024, 16, 16)).toEqual([
      { width: 512, height: 512 },
      { width: 256, height: 256 },
      { width: 128, height: 128 },
      { width: 64, height: 64 },
      { width: 32, height: 32 },
      { width: 16, height: 16 },
    ])

    expect(computeSteppedDownsampleSteps(1024, 1024, 48, 48)).toEqual([
      { width: 512, height: 512 },
      { width: 256, height: 256 },
      { width: 128, height: 128 },
      { width: 64, height: 64 },
      { width: 48, height: 48 },
    ])

    expect(computeSteppedDownsampleSteps(720, 720, 180, 180)).toEqual([
      { width: 360, height: 360 },
      { width: 180, height: 180 },
    ])

    expect(computeSteppedDownsampleSteps(256, 256, 192, 192)).toEqual([{ width: 192, height: 192 }])
    expect(computeSteppedDownsampleSteps(32, 32, 64, 64)).toEqual([{ width: 64, height: 64 }])

    const nonSquare = computeSteppedDownsampleSteps(1000, 400, 16, 16)
    let prevW = 1000
    let prevH = 400
    for (const step of nonSquare) {
      expect(prevW / step.width).toBeLessThanOrEqual(2.05)
      expect(prevH / step.height).toBeLessThanOrEqual(2.05)
      prevW = step.width
      prevH = step.height
    }
    expect(nonSquare.at(-1)).toEqual({ width: 16, height: 16 })

    expect(() => computeSteppedDownsampleSteps(0, 100, 16, 16)).toThrowError(FaviconGeneratorError)
    expect(() => computeSteppedDownsampleSteps(100, 100, -1, 16)).toThrowError(FaviconGeneratorError)
  })
})

describe("favicon-generator-tools: Manifest & HTML Snippet Generation + Prefix Escaping", () => {
  it("normalizes path prefixes, builds valid manifest JSON, and escapes HTML attributes", () => {
    expect(normalizeIconPathPrefix("")).toBe("/")
    expect(normalizeIconPathPrefix("/")).toBe("/")
    expect(normalizeIconPathPrefix("icons")).toBe("/icons/")
    expect(normalizeIconPathPrefix("///icons///")).toBe("/icons/")
    expect(normalizeIconPathPrefix("./assets/icons")).toBe("./assets/icons/")
    expect(normalizeIconPathPrefix("https://cdn.example.com/icons")).toBe(
      "https://cdn.example.com/icons/",
    )

    expect(() => normalizeIconPathPrefix("javascript:alert(1)")).toThrowError(FaviconGeneratorError)
    expect(() => normalizeIconPathPrefix("data:text/html,<script>")).toThrowError(
      FaviconGeneratorError,
    )
    expect(() => normalizeIconPathPrefix("/icons/\n")).toThrowError(FaviconGeneratorError)

    const manifest = buildWebManifestObject({
      ...DEFAULT_MANIFEST_OPTIONS,
      appName: "Tool Studio",
      shortName: "Studio",
      themeColor: "#19561d",
      backgroundColor: "#fdfdf5",
      pathPrefix: "icons",
      manifestFilename: "manifest.webmanifest",
    })
    expect(manifest.name).toBe("Tool Studio")
    expect(manifest.short_name).toBe("Studio")
    expect(manifest.icons).toEqual([
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ])

    const parsedJson = JSON.parse(
      formatWebManifestJson({
        ...DEFAULT_MANIFEST_OPTIONS,
        pathPrefix: "/icons/",
      }),
    ) as typeof manifest
    expect(parsedJson.icons[0].src).toBe("/icons/icon-192.png")

    // Verify strict HTML attribute escaping on hostile quote/tag characters in prefix & shortName
    const htmlWithAttack = generateFaviconHtmlTags(
      {
        ...DEFAULT_MANIFEST_OPTIONS,
        shortName: 'App"<script>',
        pathPrefix: '/icons/" onclick="alert(1)/',
        manifestFilename: "site.webmanifest",
      },
      { includeSvg: true },
    )
    expect(htmlWithAttack).not.toContain('<script>')
    expect(htmlWithAttack).not.toContain('" onclick="')
    expect(htmlWithAttack).toContain("&quot;")
    expect(htmlWithAttack).toContain("&lt;script&gt;")
    expect(htmlWithAttack).toContain('type="image/svg+xml"')
    expect(htmlWithAttack).toContain('apple-touch-icon')

    const htmlNoSvg = generateFaviconHtmlTags(DEFAULT_MANIFEST_OPTIONS, { includeSvg: false })
    expect(htmlNoSvg).not.toContain("favicon.svg")
  })
})

describe("favicon-generator-tools: Badge Graphemes, Adaptive SVG & Security Budgets", () => {
  it("validates 1-4 graphemes including complex Emoji and generates adaptive light/dark SVG", () => {
    expect(countGraphemes("🚀")).toBe(1)
    expect(countGraphemes("👨‍👩‍👧")).toBe(1)
    expect(countGraphemes("栈AI")).toBe(3)
    expect(countGraphemes("1234")).toBe(4)

    expect(() => validateBadgeOptions({ ...DEFAULT_BADGE_OPTIONS, text: "   " })).toThrowError(
      FaviconGeneratorError,
    )
    expect(() => validateBadgeOptions({ ...DEFAULT_BADGE_OPTIONS, text: "ABCDE" })).toThrowError(
      FaviconGeneratorError,
    )
    expect(
      validateBadgeOptions({ ...DEFAULT_BADGE_OPTIONS, text: "👨‍👩‍👧🚀🇨🇳⚡" }).text,
    ).toBe("👨‍👩‍👧🚀🇨🇳⚡")

    const adaptiveSvg = buildBadgeSvgMarkup({
      ...DEFAULT_BADGE_OPTIONS,
      text: "A&<",
      adaptiveSvgDarkMode: true,
    })
    expect(adaptiveSvg).toContain("@media (prefers-color-scheme: dark)")
    expect(adaptiveSvg).toContain("A&amp;&lt;")
    expect(adaptiveSvg).toContain("<linearGradient id=\"bg-dark\"")

    const staticSvg = buildBadgeSvgMarkup({
      ...DEFAULT_BADGE_OPTIONS,
      adaptiveSvgDarkMode: false,
    })
    expect(staticSvg).not.toContain("@media (prefers-color-scheme: dark)")
  })

  it("enforces source dimension, pixel budgets, and SVG raster normalization", async () => {
    const validPng = makeSolidPng(64)
    expect(inspectRasterHeaderDimensions(validPng)).toEqual({
      format: "png",
      width: 64,
      height: 64,
    })

    // Oversized edge (> 16384) and > 24 MP budget
    expect(() => inspectRasterHeaderDimensions(makeMinimalPngHeaderBytes(20000, 100))).toThrowError(
      FaviconGeneratorError,
    )
    expect(() => inspectRasterHeaderDimensions(makeMinimalPngHeaderBytes(6000, 6000))).toThrowError(
      FaviconGeneratorError,
    )
    expect(() => inspectRasterHeaderDimensions(new Uint8Array([1, 2, 3, 4, 5]))).toThrowError(
      FaviconGeneratorError,
    )

    expect(inspectSvgDimensions('<svg viewBox="0 0 24 24"></svg>')).toEqual({
      width: 24,
      height: 24,
    })
    expect(() =>
      inspectSvgDimensions('<svg width="20000" height="20000" viewBox="0 0 20 20"></svg>'),
    ).toThrowError(FaviconGeneratorError)

    const normalizedSvg = withSvgRasterDimensions('<svg width="32" height="16"><rect/></svg>', 1024)
    expect(normalizedSvg).toContain('viewBox="0 0 32 16"')
    expect(normalizedSvg).toContain('width="1024"')
    expect(normalizedSvg).toContain('height="512"')
  })

  it("sanitizes malicious SVG markup with DOMPurify and unwraps incoming payloads", async () => {
    const dirtySvg = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" onload="alert(1)">`,
      `<script>alert('xss')</script>`,
      `<foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(2)"/></body></foreignObject>`,
      `<style>@import url("https://evil.test/x.css"); .a { fill: url(https://evil.test/y); }</style>`,
      `<a href="javascript:alert(3)"><rect onclick="alert(4)" width="128" height="128" fill="#4a8135"/></a>`,
      `<image href="https://evil.test/tracker.png" width="10" height="10" />`,
      `</svg>`,
    ].join("")

    const { sanitized, modified, width, height } = await sanitizeSvgMarkup(dirtySvg)
    expect(modified).toBe(true)
    expect(width).toBe(128)
    expect(height).toBe(128)
    expect(sanitized).not.toMatch(/<script/i)
    expect(sanitized).not.toMatch(/foreignObject/i)
    expect(sanitized).not.toMatch(/\bonload\b/i)
    expect(sanitized).not.toMatch(/\bonclick\b/i)
    expect(sanitized).not.toMatch(/\bonerror\b/i)
    expect(sanitized).not.toMatch(/javascript:/i)
    expect(sanitized).not.toMatch(/https:\/\/evil\.test/i)
    expect(sanitized).toContain("<rect")

    // Incoming transfer unwrapping
    const pngBase64 = Buffer.from(makeSolidPng(8)).toString("base64")
    const unwrappedDataUrl = unwrapIncomingFaviconTransfer(`data:image/png;base64,${pngBase64}`)
    expect(unwrappedDataUrl.kind).toBe("file")

    const unwrappedSvg = unwrapIncomingFaviconTransfer("<svg><circle r='10'/></svg>")
    expect(unwrappedSvg.kind).toBe("file")
    if (unwrappedSvg.kind === "file") {
      expect(unwrappedSvg.file.type).toBe("image/svg+xml")
    }

    expect(unwrapIncomingFaviconTransfer("🚀")).toEqual({
      kind: "badge-text",
      text: "🚀",
      truncated: false,
    })
    expect(unwrapIncomingFaviconTransfer("Antigravity")).toEqual({
      kind: "badge-text",
      text: "Anti",
      truncated: true,
    })

    expect(() => dataUrlToImageFile("data:image/png;base64,!!!")).toThrowError(
      FaviconGeneratorError,
    )
    expect(() => unwrapIncomingFaviconTransfer("   ")).toThrowError(FaviconGeneratorError)
  })

  it("packages ICO, PNGs, SVG, and WebManifest into a valid inspectable ZIP archive", async () => {
    const png16 = makeSolidPng(16)
    const png32 = makeSolidPng(32)
    const png48 = makeSolidPng(48)
    const png180 = makeSolidPng(180)
    const png192 = makeSolidPng(192)
    const png512 = makeSolidPng(512)
    const ico = encodePngLayersToIco([
      { size: 16, pngBytes: png16 },
      { size: 32, pngBytes: png32 },
      { size: 48, pngBytes: png48 },
    ])
    const svgText = buildBadgeSvgMarkup(DEFAULT_BADGE_OPTIONS)
    const manifestJson = formatWebManifestJson(DEFAULT_MANIFEST_OPTIONS)

    const pack: GeneratedFaviconPack = {
      assets: [
        {
          id: "ico",
          name: "favicon.ico",
          kind: "ico",
          file: new File([ico], "favicon.ico", { type: "image/x-icon" }),
          sizeLabel: "16×16 / 32×32 / 48×48",
        },
        {
          id: "png-16",
          name: "favicon-16x16.png",
          kind: "png",
          file: new File([png16], "favicon-16x16.png", { type: "image/png" }),
          sizeLabel: "16 × 16 px",
        },
        {
          id: "png-32",
          name: "favicon-32x32.png",
          kind: "png",
          file: new File([png32], "favicon-32x32.png", { type: "image/png" }),
          sizeLabel: "32 × 32 px",
        },
        {
          id: "apple-touch",
          name: "apple-touch-icon.png",
          kind: "png",
          file: new File([png180], "apple-touch-icon.png", { type: "image/png" }),
          sizeLabel: "180 × 180 px",
        },
        {
          id: "icon-192",
          name: "icon-192.png",
          kind: "png",
          file: new File([png192], "icon-192.png", { type: "image/png" }),
          sizeLabel: "192 × 192 px",
        },
        {
          id: "icon-512",
          name: "icon-512.png",
          kind: "png",
          file: new File([png512], "icon-512.png", { type: "image/png" }),
          sizeLabel: "512 × 512 px",
        },
        {
          id: "icon-maskable-512",
          name: "icon-maskable-512.png",
          kind: "png",
          file: new File([png512], "icon-maskable-512.png", { type: "image/png" }),
          sizeLabel: "512 × 512 px",
        },
        {
          id: "svg",
          name: "favicon.svg",
          kind: "svg",
          file: new File([svgText], "favicon.svg", { type: "image/svg+xml" }),
          sizeLabel: "SVG Vector",
        },
        {
          id: "manifest",
          name: "site.webmanifest",
          kind: "manifest",
          file: new File([manifestJson], "site.webmanifest", {
            type: "application/manifest+json",
          }),
          sizeLabel: "Web App Manifest",
        },
      ],
      icoArchive: inspectIcoBinary(ico),
      manifestJson,
      includeSvg: true,
      elapsedMs: 10,
      downsampleStepsSummary: { to16: 6, to32: 5, to180: 2, to512: 1 },
    }

    const zipFile = await createFaviconZipArchive(pack)
    const zipBytes = await readBlobBytes(zipFile)
    const archive = inspectZip(zipBytes)
    expect(archive.entries.map((e) => e.path)).toEqual([
      "favicon.ico",
      "favicon-16x16.png",
      "favicon-32x32.png",
      "apple-touch-icon.png",
      "icon-192.png",
      "icon-512.png",
      "icon-maskable-512.png",
      "favicon.svg",
      "site.webmanifest",
    ])
  })
})
