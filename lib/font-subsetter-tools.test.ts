import fs from "node:fs/promises"
import path from "node:path"
import { zlibSync } from "fflate"
import { describe, expect, it } from "vitest"

import {
  buildOutputFontFileName,
  computeCharacterCoverage,
  createDemoFontBytes,
  createDemoFontFile,
  decompressWoff1ToSfnt,
  detectFontMagicFormat,
  escapeCssString,
  extractCodepointsFromText,
  extractGlyphVector,
  filterGlyphRecords,
  FONT_SUBSETTER_ASSET_VERSION,
  FONT_SUBSETTER_LIMITS,
  FontSubsetterError,
  formatFontVariationSettings,
  formatGlyphCssEscape,
  formatGlyphHtmlEntity,
  formatSizeDeltaPercent,
  formatUnicodeRangeCss,
  generateFontFaceCss,
  getSyncPresetCodepoints,
  inspectSfntFont,
  isFontCollectionHeader,
  parseUnicodeRangesInput,
  sanitizeCssUrl,
  unwrapIncomingFontFile,
  validateFontBytes,
  validateFontFile,
} from "./font-subsetter-tools"
import {
  CJK_COMMON_3500_CHARS,
  CJK_COMMON_3500_COUNT,
  getCjkCommon3500Codepoints,
} from "./font-subsetter-cjk3500"
import {
  createHarfBuzzSubsetRuntime,
  createWoff2CodecRuntime,
} from "./font-subsetter-wasm"
import { en } from "./translations/en"
import { zhFontSubsetter } from "./translations/zh-namespaces/fontSubsetter"

function buildValidWoff1FromSfnt(sfnt: Uint8Array): Uint8Array {
  const view = new DataView(sfnt.buffer, sfnt.byteOffset, sfnt.byteLength)
  const flavor = view.getUint32(0, false)
  const numTables = view.getUint16(4, false)

  interface CompressedTable {
    tag: number
    origChecksum: number
    origLength: number
    compData: Uint8Array
  }

  const tables: CompressedTable[] = []
  let totalSfntSize = 12 + numTables * 16
  for (let i = 0; i < numTables; i++) {
    const base = 12 + i * 16
    const tag = view.getUint32(base, false)
    const checksum = view.getUint32(base + 4, false)
    const offset = view.getUint32(base + 8, false)
    const length = view.getUint32(base + 12, false)
    const raw = sfnt.subarray(offset, offset + length)
    const zipped = zlibSync(raw)
    const compData = zipped.byteLength < raw.byteLength ? zipped : raw
    tables.push({ tag, origChecksum: checksum, origLength: length, compData })
    totalSfntSize += (length + 3) & ~3
  }

  let dataSize = 0
  for (const t of tables) {
    dataSize += (t.compData.byteLength + 3) & ~3
  }
  const totalWoffLen = 44 + numTables * 20 + dataSize
  const out = new Uint8Array(totalWoffLen)
  const outView = new DataView(out.buffer)

  outView.setUint32(0, 0x774f4646, false) // 'wOFF'
  outView.setUint32(4, flavor, false)
  outView.setUint32(8, totalWoffLen, false)
  outView.setUint16(12, numTables, false)
  outView.setUint16(14, 0, false)
  outView.setUint32(16, totalSfntSize, false)

  let cursor = 44 + numTables * 20
  for (let i = 0; i < tables.length; i++) {
    const t = tables[i]
    const dirPos = 44 + i * 20
    outView.setUint32(dirPos, t.tag, false)
    outView.setUint32(dirPos + 4, cursor, false)
    outView.setUint32(dirPos + 8, t.compData.byteLength, false)
    outView.setUint32(dirPos + 12, t.origLength, false)
    outView.setUint32(dirPos + 16, t.origChecksum, false)
    out.set(t.compData, cursor)
    cursor += (t.compData.byteLength + 3) & ~3
  }

  return out
}

describe("font-subsetter magic bytes, MIME anti-bypass & incoming transfer safety", () => {
  it("detects TTF (00010000 and true), OTF (OTTO), WOFF (wOFF), WOFF2 (wOF2) and rejects TTC/OTC", () => {
    expect(detectFontMagicFormat(Uint8Array.of(0x00, 0x01, 0x00, 0x00))).toBe("ttf")
    expect(detectFontMagicFormat(Uint8Array.of(0x74, 0x72, 0x75, 0x65))).toBe("ttf")
    expect(detectFontMagicFormat(Uint8Array.of(0x4f, 0x54, 0x54, 0x4f))).toBe("otf")
    expect(detectFontMagicFormat(Uint8Array.of(0x77, 0x4f, 0x46, 0x46))).toBe("woff")
    expect(detectFontMagicFormat(Uint8Array.of(0x77, 0x4f, 0x46, 0x32))).toBe("woff2")
    expect(detectFontMagicFormat(Uint8Array.of(0x89, 0x50, 0x4e, 0x47))).toBeNull()

    const ttcf = Uint8Array.of(0x74, 0x74, 0x63, 0x66, 0x00, 0x01, 0x00, 0x00)
    expect(isFontCollectionHeader(ttcf)).toBe(true)
    expect(() => validateFontBytes(ttcf)).toThrow(FontSubsetterError)
    try {
      validateFontBytes(ttcf)
    } catch (e) {
      expect((e as FontSubsetterError).code).toBe("collectionUnsupported")
    }
  })

  it("rejects disguised non-font MIME types even with .ttf / .woff2 extensions", () => {
    const disguisedCases = [
      { name: "evil.ttf", size: 1024, type: "text/html" },
      { name: "fake.woff2", size: 1024, type: "application/pdf" },
      { name: "spoof.otf", size: 1024, type: "image/png" },
      { name: "xss.woff", size: 1024, type: "image/svg+xml" },
      { name: "plain.ttf", size: 1024, type: "text/plain; charset=utf-8" },
    ]
    for (const bad of disguisedCases) {
      expect(() => validateFontFile(bad)).toThrow(FontSubsetterError)
      try {
        validateFontFile(bad)
      } catch (e) {
        expect((e as FontSubsetterError).code).toBe("invalidMime")
      }
    }

    // Valid MIME or empty/octet-stream with valid font extension passes
    expect(() => validateFontFile({ name: "demo.ttf", size: 1024, type: "font/ttf" })).not.toThrow()
    expect(() => validateFontFile({ name: "demo.woff2", size: 1024, type: "" })).not.toThrow()
    expect(() =>
      validateFontFile({ name: "demo.otf", size: 1024, type: "application/octet-stream" }),
    ).not.toThrow()

    // Empty or oversized file fails
    expect(() => validateFontFile({ name: "empty.ttf", size: 0, type: "font/ttf" })).toThrow(
      FontSubsetterError,
    )
    expect(() =>
      validateFontFile({
        name: "huge.ttf",
        size: FONT_SUBSETTER_LIMITS.maxInputBytes + 1,
        type: "font/ttf",
      }),
    ).toThrow(FontSubsetterError)
  })

  it("unwrapIncomingFontFile strictly rejects invalid raw Blobs without forging extensions", () => {
    expect(unwrapIncomingFontFile(new Blob(["<html>"], { type: "text/html" }))).toBeNull()
    expect(unwrapIncomingFontFile(new Blob(["%PDF-1.7"], { type: "application/pdf" }))).toBeNull()
    expect(unwrapIncomingFontFile(new Blob(["raw"], { type: "" }))).toBeNull()
    expect(
      unwrapIncomingFontFile(new Blob(["raw"], { type: "application/octet-stream" })),
    ).toBeNull()
    expect(unwrapIncomingFontFile(new Blob([], { type: "font/woff2" }))).toBeNull()

    const validBlob = new Blob([Uint8Array.of(0x77, 0x4f, 0x46, 0x32)], { type: "font/woff2" })
    const unwrapped = unwrapIncomingFontFile(validBlob)
    expect(unwrapped).toBeInstanceOf(File)
    expect(unwrapped?.name).toBe("incoming-font.woff2")
    expect(unwrapped?.type).toBe("font/woff2")

    const disguisedFile = new File(["<svg/>"], "fake.ttf", { type: "image/svg+xml" })
    expect(unwrapIncomingFontFile(disguisedFile)).toBeNull()
  })
})

describe("Unicode ranges, presets, CSS injection escaping & CJK 3500+ table", () => {
  it("parses Unicode ranges, wildcards, reports invalid tokens, and compresses contiguous unicode-range", () => {
    const parsed = parseUnicodeRangesInput("U+0041-0043, 0x44, U+4E2D, U+003?, bogus-token, U+999999")
    expect(parsed.invalidTokens).toEqual(["bogus-token", "U+999999"])
    expect(parsed.codepoints).toContain(0x41)
    expect(parsed.codepoints).toContain(0x44)
    expect(parsed.codepoints).toContain(0x30)
    expect(parsed.codepoints).toContain(0x3f)
    expect(parsed.codepoints).toContain(0x4e2d)

    expect(formatUnicodeRangeCss([0x41, 0x42, 0x43, 0x44, 0x4e2d, 0x4e2e, 0x1f680])).toBe(
      "U+0041-0044, U+4E2D-4E2E, U+1F680",
    )

    // Surrogate pair handling in text extraction
    const textPoints = extractCodepointsFromText("A中🚀A")
    expect(textPoints).toEqual([0x41, 0x4e2d, 0x1f680])
  })

  it("escapes CSS injection payloads in @font-face font-family, url, and descriptors", () => {
    const evilFamily = 'Evil"; } </style><script>alert(1)</script> \\'
    const escaped = escapeCssString(evilFamily)
    expect(escaped).not.toContain('";')
    expect(escaped).not.toContain("</style>")

    expect(sanitizeCssUrl("javascript:alert(1)")).toBe("./font.woff2")
    expect(sanitizeCssUrl("data:text/html,<script>")).toBe("./font.woff2")

    const css = generateFontFaceCss({
      fontFamily: evilFamily,
      srcUrl: './fonts/demo"(1).woff2\n} body { color: red',
      format: "woff2",
      fontWeight: "900; color: red",
      fontStyle: "normal",
      fontDisplay: "swap",
      unicodeRange: "U+0020-007E; } body {}",
    })

    expect(css).toContain("@font-face {")
    expect(css).toContain("font-weight: 400;")
    expect(css).not.toContain("</style>")
    expect(css).not.toContain("color: red")
    expect(css).toContain("unicode-range: U+0020-007E;")
  })

  it("provides 3,500+ unique common Chinese characters in lazy module and accurate formatting helpers", () => {
    expect(CJK_COMMON_3500_COUNT).toBeGreaterThanOrEqual(3500)
    const cps = getCjkCommon3500Codepoints()
    expect(cps.length).toBe(CJK_COMMON_3500_COUNT)
    expect(new Set(cps).size).toBe(cps.length)
    expect(CJK_COMMON_3500_CHARS).toContain("中")
    expect(CJK_COMMON_3500_CHARS).toContain("字")
    expect(CJK_COMMON_3500_CHARS).toContain("座")

    expect(getSyncPresetCodepoints("ascii")).toHaveLength(95)
    expect(getSyncPresetCodepoints("latin1")).toHaveLength(96)
    expect(formatGlyphCssEscape(0x4e2d)).toBe("\\4E2D")
    expect(formatGlyphHtmlEntity(0x4e2d)).toBe("&#x4E2D;")
    expect(formatSizeDeltaPercent(1000, 150)).toBe("-85.0%")
    expect(buildOutputFontFileName("Noto Sans SC.ttf", "subset", "woff2")).toBe(
      "Noto-Sans-SC-subset.woff2",
    )
    expect(formatFontVariationSettings({ wght: 650, wdth: 95.5 })).toBe('"wght" 650, "wdth" 95.5')
  })
})

describe("Demo font builder, WOFF1 bounded decompression, and real HarfBuzz + WOFF2 WASM round-trip", () => {
  it("builds and inspects the built-in demo TTF with metadata, tables, and declarative SVG glyph paths", () => {
    const demoFile = createDemoFontFile()
    expect(demoFile.name).toBe("ToolStationDemo-Regular.otf")
    const bytes = createDemoFontBytes()
    expect(detectFontMagicFormat(bytes)).toBe("otf")

    const inspected = inspectSfntFont(bytes, "otf", bytes.byteLength)
    expect(inspected.familyName).toBe("ToolStation Demo Sans")
    expect(inspected.outlineFormat).toBe("cff")
    expect(inspected.numGlyphs).toBeGreaterThan(110)
    expect(inspected.asciiCount).toBe(95)
    expect(inspected.cjkCount).toBeGreaterThanOrEqual(18)
    expect(inspected.tables.length).toBeGreaterThanOrEqual(8)

    const filtered = filterGlyphRecords(inspected.glyphs, "U+4E2D")
    expect(filtered).toHaveLength(1)
    expect(filtered[0].unicode).toBe(0x4e2d)

    const vector = extractGlyphVector(inspected.parsedFont, filtered[0])
    expect(vector.pathData.length).toBeGreaterThan(10)
    expect(vector.viewBox.split(" ")).toHaveLength(4)

    const cov = computeCharacterCoverage(
      extractCodepointsFromText("中A龥"),
      inspected.supportedCodepoints,
    )
    expect(cov.matchedCodepoints).toEqual([0x41, 0x4e2d])
    expect(cov.missingCodepoints).toEqual([0x9fa5])
  })

  it("decompresses valid WOFF1 to SFNT and immediately aborts WOFF1 decompression bombs", () => {
    const demoBytes = createDemoFontBytes()
    const woff1 = buildValidWoff1FromSfnt(demoBytes)
    expect(detectFontMagicFormat(woff1)).toBe("woff")

    const unpacked = decompressWoff1ToSfnt(woff1)
    expect(detectFontMagicFormat(unpacked)).toBe("otf")
    const inspected = inspectSfntFont(unpacked, "woff", woff1.byteLength)
    expect(inspected.familyName).toBe("ToolStation Demo Sans")
    expect(inspected.supportedCodepoints.has(0x4e2d)).toBe(true)

    // Tight budget triggers outputTooLarge immediately
    expect(() => decompressWoff1ToSfnt(woff1, 128)).toThrow(FontSubsetterError)
    try {
      decompressWoff1ToSfnt(woff1, 128)
    } catch (e) {
      expect((e as FontSubsetterError).code).toBe("outputTooLarge")
    }
  })

  it("subsets the demo TTF with real hb-subset.wasm and round-trips through real woff2-codec.wasm", async () => {
    const assetDir = path.resolve("public", "font-subsetter", FONT_SUBSETTER_ASSET_VERSION)
    const [hbWasm, woff2Wasm] = await Promise.all([
      fs.readFile(path.join(assetDir, "hb-subset.wasm")),
      fs.readFile(path.join(assetDir, "woff2-codec.wasm")),
    ])

    const hb = await createHarfBuzzSubsetRuntime(hbWasm)
    const woff2 = await createWoff2CodecRuntime(woff2Wasm)

    const fullTtf = createDemoFontBytes()
    const targetPoints = extractCodepointsFromText("中文字体AB")

    // 1. Real HarfBuzz subsetting
    const subsetTtf = hb.subset(fullTtf, {
      codepoints: targetPoints,
      layoutFeatures: "default",
      stripHinting: true,
      retainGlyphNames: false,
    })
    expect(subsetTtf.byteLength).toBeLessThan(fullTtf.byteLength)
    const subsetInspected = inspectSfntFont(subsetTtf, "otf", subsetTtf.byteLength)
    expect(subsetInspected.supportedCodepoints.has(0x4e2d)).toBe(true)
    expect(subsetInspected.supportedCodepoints.has(0x41)).toBe(true)
    expect(subsetInspected.supportedCodepoints.has(0x42)).toBe(true)
    expect(subsetInspected.supportedCodepoints.has(0x43)).toBe(false) // 'C' dropped

    // 2. Real Google WOFF2 encode & decode round-trip
    const encodedWoff2 = woff2.encode(subsetTtf, { quality: 11, allowTransforms: true })
    expect(detectFontMagicFormat(encodedWoff2)).toBe("woff2")
    expect(encodedWoff2.byteLength).toBeLessThan(subsetTtf.byteLength)

    const decodedTtf = woff2.decode(encodedWoff2)
    expect(detectFontMagicFormat(decodedTtf)).toBe("otf")
    const roundTripInspected = inspectSfntFont(decodedTtf, "woff2", encodedWoff2.byteLength)
    expect(roundTripInspected.supportedCodepoints.has(0x4e2d)).toBe(true)
    expect(roundTripInspected.supportedCodepoints.has(0x41)).toBe(true)
    expect(roundTripInspected.supportedCodepoints.has(0x43)).toBe(false)

    // 3. Repeated subsetting with layoutFeatures: "none" & "all" works cleanly without WASM leaks
    const stripped = hb.subset(decodedTtf, {
      codepoints: [0x41],
      layoutFeatures: "none",
      stripHinting: true,
    })
    expect(detectFontMagicFormat(stripped)).toBe("otf")
    const keptAll = hb.subset(decodedTtf, {
      codepoints: [0x41, 0x4e2d],
      layoutFeatures: "all",
      stripHinting: false,
      retainGlyphNames: true,
    })
    expect(detectFontMagicFormat(keptAll)).toBe("otf")

    woff2.dispose()
  })
})

describe("fontSubsetter ZH / EN i18n key and placeholder parity", () => {
  it("matches 100% of keys and {placeholder} tokens between zhFontSubsetter and en.fontSubsetter", () => {
    const zhDict = zhFontSubsetter as Record<string, string>
    const enDict = en.fontSubsetter as Record<string, string>

    const zhKeys = Object.keys(zhDict).sort()
    const enKeys = Object.keys(enDict).sort()
    expect(zhKeys).toEqual(enKeys)

    const extractPlaceholders = (str: string) =>
      Array.from(str.matchAll(/\{[a-zA-Z0-9_]+\}/g), (m) => m[0]).sort()

    for (const key of zhKeys) {
      expect(zhDict[key].trim(), `zh.${key} must be non-empty`).toBeTruthy()
      expect(enDict[key].trim(), `en.${key} must be non-empty`).toBeTruthy()
      expect(
        extractPlaceholders(zhDict[key]),
        `placeholder mismatch for key "${key}"`,
      ).toEqual(extractPlaceholders(enDict[key]))
    }
  })
})
