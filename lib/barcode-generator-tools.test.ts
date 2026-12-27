import { describe, expect, it } from "vitest"
import {
  BARCODE_FORMATS,
  BARCODE_LIMITS,
  BarcodeToolError,
  DEFAULT_BARCODE_STYLE,
  analyzeBarcodeCompliance,
  buildA4PageSvg,
  buildA4PrintableHtml,
  buildBatchManifestCsv,
  buildBatchSvgZip,
  calculateEan13CheckDigit,
  calculateEan8CheckDigit,
  calculateItf14CheckDigit,
  calculateUpcACheckDigit,
  escapeCsvFormulaCell,
  evaluateBatchRows,
  expandUpceToUpca,
  extractBatchRowsFromCsv,
  generateBarcode,
  normalizeAndValidateBarcodeValue,
  paginateBatchItemsForA4,
  parseBatchCsvTable,
  parseBatchTextLines,
  sanitizeBarcodeFilename,
  scaleBarcodeSvgForRaster,
} from "./barcode-generator-tools"
import { extractZipEntry, inspectZip } from "./zip-tools"
import { en } from "./translations/en"
import { zhBarcodeGenerator } from "./translations/zh-namespaces/barcodeGenerator"

describe("GS1 check digit algorithms and strict validation", () => {
  it("computes EAN-13 check digits, auto-appends for 12 digits, and rejects wrong 13th digit with fix suggestion", () => {
    expect(calculateEan13CheckDigit("978020137962")).toBe(4)
    expect(calculateEan13CheckDigit("690123456789")).toBe(2)

    const auto = normalizeAndValidateBarcodeValue("EAN13", "978020137962")
    expect(auto.valid).toBe(true)
    if (auto.valid) {
      expect(auto.encodedValue).toBe("9780201379624")
      expect(auto.checkDigit).toBe("4")
      expect(auto.checkDigitAutoAppended).toBe(true)
    }

    const verified = normalizeAndValidateBarcodeValue("EAN13", "9780201379624")
    expect(verified.valid).toBe(true)
    if (verified.valid) {
      expect(verified.checkDigit).toBe("4")
      expect(verified.checkDigitAutoAppended).toBe(false)
    }

    const wrong = normalizeAndValidateBarcodeValue("EAN13", "9780201379620")
    expect(wrong.valid).toBe(false)
    if (!wrong.valid) {
      expect(wrong.errorCode).toBe("invalidCheckDigit")
      expect(wrong.expectedCheckDigit).toBe("4")
      expect(wrong.actualCheckDigit).toBe("0")
      expect(wrong.suggestedValue).toBe("9780201379624")
    }
  })

  it("handles ISBN-13 hyphen stripping, 978/979 prefix enforcement, and check digit validation", () => {
    const withHyphens = normalizeAndValidateBarcodeValue("ISBN13", "ISBN 978-0-201-37962-4")
    expect(withHyphens.valid).toBe(true)
    if (withHyphens.valid) {
      expect(withHyphens.encodedValue).toBe("9780201379624")
      expect(withHyphens.checkDigit).toBe("4")
      expect(withHyphens.jsBarcodeFormat).toBe("EAN13")
    }

    const autoCheck = normalizeAndValidateBarcodeValue("ISBN13", "979-10-90636-07")
    expect(autoCheck.valid).toBe(true)
    if (autoCheck.valid) {
      expect(autoCheck.encodedValue).toHaveLength(13)
      expect(autoCheck.checkDigitAutoAppended).toBe(true)
    }

    const badPrefix = normalizeAndValidateBarcodeValue("ISBN13", "690-123-456-789-2")
    expect(badPrefix.valid).toBe(false)
    if (!badPrefix.valid) {
      expect(badPrefix.errorCode).toBe("invalidIsbnPrefix")
    }

    const badCheck = normalizeAndValidateBarcodeValue("ISBN13", "978-0-201-37962-9")
    expect(badCheck.valid).toBe(false)
    if (!badCheck.valid) {
      expect(badCheck.errorCode).toBe("invalidCheckDigit")
      expect(badCheck.suggestedValue).toBe("9780201379624")
    }
  })

  it("validates EAN-8, UPC-A, UPC-E, and ITF-14 check digits and rejects mismatches", () => {
    expect(calculateEan8CheckDigit("9638507")).toBe(4)
    const ean8Auto = normalizeAndValidateBarcodeValue("EAN8", "9638507")
    expect(ean8Auto.valid).toBe(true)
    if (ean8Auto.valid) expect(ean8Auto.encodedValue).toBe("96385074")

    const ean8Wrong = normalizeAndValidateBarcodeValue("EAN8", "96385070")
    expect(ean8Wrong.valid).toBe(false)
    if (!ean8Wrong.valid) expect(ean8Wrong.suggestedValue).toBe("96385074")

    expect(calculateUpcACheckDigit("03600029145")).toBe(2)
    const upcAuto = normalizeAndValidateBarcodeValue("UPC", "03600029145")
    expect(upcAuto.valid).toBe(true)
    if (upcAuto.valid) expect(upcAuto.encodedValue).toBe("036000291452")

    const upcWrong = normalizeAndValidateBarcodeValue("UPC", "036000291459")
    expect(upcWrong.valid).toBe(false)
    if (!upcWrong.valid) expect(upcWrong.suggestedValue).toBe("036000291452")

    expect(expandUpceToUpca("123456", "0")).toBe("012345000065")
    const upceAuto = normalizeAndValidateBarcodeValue("UPCE", "123456")
    expect(upceAuto.valid).toBe(true)
    if (upceAuto.valid) {
      expect(upceAuto.encodedValue).toBe("01234565")
      expect(upceAuto.expandedUpcA).toBe("012345000065")
    }
    const upceBadSys = normalizeAndValidateBarcodeValue("UPCE", "21234565")
    expect(upceBadSys.valid).toBe(false)
    if (!upceBadSys.valid) expect(upceBadSys.errorCode).toBe("invalidUpceSystem")

    expect(calculateItf14CheckDigit("1001234567890")).toBe(2)
    const itf14Auto = normalizeAndValidateBarcodeValue("ITF14", "1001234567890")
    expect(itf14Auto.valid).toBe(true)
    if (itf14Auto.valid) expect(itf14Auto.encodedValue).toBe("10012345678902")

    const itf14Wrong = normalizeAndValidateBarcodeValue("ITF14", "10012345678909")
    expect(itf14Wrong.valid).toBe(false)
    if (!itf14Wrong.valid) {
      expect(itf14Wrong.errorCode).toBe("invalidCheckDigit")
      expect(itf14Wrong.suggestedValue).toBe("10012345678902")
    }
  })

  it("enforces strict format rules for pharmacode, CODE128C, ITF, and codabar", () => {
    expect(normalizeAndValidateBarcodeValue("pharmacode", "123abc").valid).toBe(false)
    expect(normalizeAndValidateBarcodeValue("pharmacode", "2").valid).toBe(false)
    expect(normalizeAndValidateBarcodeValue("pharmacode", "131071").valid).toBe(false)
    expect(normalizeAndValidateBarcodeValue("pharmacode", "131070").valid).toBe(true)

    expect(normalizeAndValidateBarcodeValue("CODE128C", "123").valid).toBe(false)
    expect(normalizeAndValidateBarcodeValue("CODE128C", "123456").valid).toBe(true)

    expect(normalizeAndValidateBarcodeValue("ITF", "12345").valid).toBe(false)
    expect(normalizeAndValidateBarcodeValue("ITF", "123456").valid).toBe(true)

    const codabarWrapped = normalizeAndValidateBarcodeValue("codabar", "12345")
    expect(codabarWrapped.valid).toBe(true)
    if (codabarWrapped.valid) expect(codabarWrapped.encodedValue).toBe("A12345A")
    expect(normalizeAndValidateBarcodeValue("codabar", "E12345E").valid).toBe(false)
  })
})

describe("real SVG generation across all 15 symbologies", () => {
  it("generates valid SVG markup with bars and XML-escaped text for every registered format", () => {
    expect(BARCODE_FORMATS.length).toBeGreaterThanOrEqual(15)
    for (const spec of BARCODE_FORMATS) {
      const rendered = generateBarcode(spec.id, spec.sample, DEFAULT_BARCODE_STYLE)
      expect(rendered.svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"')
      expect(rendered.svg).toContain("<rect ")
      expect(rendered.width).toBeGreaterThan(20)
      expect(rendered.height).toBeGreaterThan(30)
      expect(rendered.model.groups.some((g) => g.rects.length > 0)).toBe(true)
    }
  })

  it("XML-escapes special characters in CODE128 human-readable text to prevent SVG injection", () => {
    const rendered = generateBarcode("CODE128", "<SKU&\"1'>", DEFAULT_BARCODE_STYLE)
    expect(rendered.svg).not.toContain("<SKU")
    expect(rendered.svg).toContain("&lt;SKU&amp;&quot;1&apos;&gt;")
  })

  it("positions top human-readable text at y = fontSize without negative clipping or overlapping bars", () => {
    const rendered = generateBarcode("CODE128", "ABC", {
      ...DEFAULT_BARCODE_STYLE,
      textPosition: "top",
      fontSize: 10,
      textMargin: 12,
      quietZone: 0,
    })
    const group = rendered.model.groups[0]
    expect(group.text).toBeDefined()
    expect(group.text!.y).toBe(10)
    expect(group.rects[0].y).toBe(22)
    expect(group.rects[0].y - group.text!.y).toBe(12)
  })

  it("scales root SVG width and height for crisp 2x/3x/4x rasterization while preserving viewBox", () => {
    const rendered = generateBarcode("CODE128", "HI-RES-4X", DEFAULT_BARCODE_STYLE)
    const targetW = rendered.width * 4
    const targetH = rendered.height * 4
    const scaled = scaleBarcodeSvgForRaster(rendered.svg, targetW, targetH)
    expect(scaled).toContain(`width="${targetW}"`)
    expect(scaled).toContain(`height="${targetH}"`)
    expect(scaled).toContain(`viewBox="0 0 ${rendered.width} ${rendered.height}"`)
  })
})

describe("WCAG contrast & scanner compliance audit", () => {
  it("passes classic black-on-white with adequate quiet zone", () => {
    const report = analyzeBarcodeCompliance(DEFAULT_BARCODE_STYLE)
    expect(report.level).toBe("pass")
    expect(report.contrastRatio).toBe(21)
    expect(report.inverted).toBe(false)
    expect(report.lowContrast).toBe(false)
    expect(report.narrowQuietZone).toBe(false)
  })

  it("flags low contrast, inverted bars-on-dark-bg, and narrow quiet zone", () => {
    const lowContrast = analyzeBarcodeCompliance({
      ...DEFAULT_BARCODE_STYLE,
      lineColor: "#888888",
      background: "#CCCCCC",
    })
    expect(lowContrast.lowContrast).toBe(true)
    expect(lowContrast.criticalContrast).toBe(true)
    expect(lowContrast.level).toBe("danger")

    const inverted = analyzeBarcodeCompliance({
      ...DEFAULT_BARCODE_STYLE,
      lineColor: "#FFFFFF",
      background: "#111111",
    })
    expect(inverted.inverted).toBe(true)
    expect(inverted.level).toBe("danger")

    const narrowQuiet = analyzeBarcodeCompliance({
      ...DEFAULT_BARCODE_STYLE,
      quietZone: 4,
    })
    expect(narrowQuiet.narrowQuietZone).toBe(true)
    expect(narrowQuiet.level).toBe("warning")
  })
})

describe("batch parsing, partial error tolerance, filename sanitization, formula escaping, and ZIP packaging", () => {
  it("parses CSV with headers, tolerates mixed valid/invalid rows, sanitizes & deduplicates filenames", () => {
    const csv = [
      "code,product_name",
      "690123456789,Green Tea",
      "6901234567892,Duplicate EAN",
      "6901234567890,Bad Check Digit",
      "invalid_chars,Not Numeric",
    ].join("\n")

    const table = parseBatchCsvTable(csv)
    expect(table.suggestedHasHeader).toBe(true)
    expect(table.suggestedValueCol).toBe(0)
    expect(table.suggestedLabelCol).toBe(1)

    const rows = extractBatchRowsFromCsv(table, {
      hasHeader: true,
      valueCol: 0,
      labelCol: 1,
    })
    const evalResult = evaluateBatchRows(rows, "EAN13", DEFAULT_BARCODE_STYLE)
    expect(evalResult.validCount).toBe(2)
    expect(evalResult.invalidCount).toBe(2)

    // Deduplicated filenames for identical encoded EAN-13 values
    expect(evalResult.items[0].filenameBase).toBe("6901234567892")
    expect(evalResult.items[1].filenameBase).toBe("6901234567892-2")
  })

  it("sanitizes dangerous filenames and Windows reserved device names", () => {
    expect(sanitizeBarcodeFilename("../../etc/passwd")).toBe("etc-passwd")
    expect(sanitizeBarcodeFilename("CON")).toBe("barcode-CON")
    expect(sanitizeBarcodeFilename("aux")).toBe("barcode-aux")
    expect(sanitizeBarcodeFilename("SKU: 01/02*?<|>")).toBe("SKU-01-02")
    expect(sanitizeBarcodeFilename("   ", "row-1")).toBe("row-1")
  })

  it("protects manifest.csv against spreadsheet formula injection", () => {
    expect(escapeCsvFormulaCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0")
    expect(escapeCsvFormulaCell("+1234")).toBe("'+1234")
    expect(escapeCsvFormulaCell("-SUM(A1:A2)")).toBe("'-SUM(A1:A2)")
    expect(escapeCsvFormulaCell("@HYPERLINK")).toBe("'@HYPERLINK")

    const rows = parseBatchTextLines("CODE-1,=HYPERLINK(\"http://evil\")\nCODE-2,Normal Label")
    const evaluated = evaluateBatchRows(rows, "CODE128", DEFAULT_BARCODE_STYLE)
    const manifest = buildBatchManifestCsv(evaluated.items, "CODE128", "svg")
    expect(manifest).toContain("\"'=HYPERLINK(\"\"http://evil\"\")\"")
  })

  it("enforces the 500-row batch limit cleanly", () => {
    const overLimitText = Array.from({ length: BARCODE_LIMITS.maxBatchRows + 1 }, (_, i) => `SKU-${i}`).join("\n")
    expect(() => parseBatchTextLines(overLimitText)).toThrowError(BarcodeToolError)
    try {
      parseBatchTextLines(overLimitText)
    } catch (err) {
      expect((err as BarcodeToolError).code).toBe("batchRowLimit")
    }
  })

  it("packages valid SVG barcodes and manifest.csv into a real fflate ZIP archive", async () => {
    const rows = parseBatchTextLines("SKU-001,Alpha\nSKU-001,Alpha Dup\nSKU-002,Beta")
    const evaluated = evaluateBatchRows(rows, "CODE128", DEFAULT_BARCODE_STYLE)
    const { bytes, count } = await buildBatchSvgZip(evaluated.items, "CODE128")

    expect(count).toBe(3)
    const archive = inspectZip(bytes)
    const names = archive.entries.map((entry) => entry.path).sort()
    expect(names).toEqual(["SKU-001-2.svg", "SKU-001.svg", "SKU-002.svg", "manifest.csv"])

    const svgEntry = archive.entries.find((e) => e.path === "SKU-001.svg")!
    const svgText = new TextDecoder().decode(await extractZipEntry(archive, svgEntry.id))
    expect(svgText).toContain('<svg xmlns="http://www.w3.org/2000/svg"')

    const manifestEntry = archive.entries.find((e) => e.path === "manifest.csv")!
    const manifestText = new TextDecoder().decode(await extractZipEntry(archive, manifestEntry.id))
    expect(manifestText).toContain("SKU-001.svg")
    expect(manifestText).toContain("SKU-001-2.svg")
  })
})

describe("A4 label sheet pagination and safe SVG/HTML export", () => {
  it("paginates items by column count and escapes HTML/XML labels", () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({
      rowNumber: i + 1,
      rawValue: `ITEM-${String(i + 1).padStart(3, "0")}`,
      label: i === 0 ? '<script>alert("xss")</script>' : `Product #${i + 1}`,
    }))
    const evaluated = evaluateBatchRows(rows, "CODE128", DEFAULT_BARCODE_STYLE)
    const pages3Col = paginateBatchItemsForA4(evaluated.validItems, 3)
    // 3 cols * 8 rows = 24 per page => 2 pages for 30 items
    expect(pages3Col).toHaveLength(2)
    expect(pages3Col[0]).toHaveLength(24)
    expect(pages3Col[1]).toHaveLength(6)

    const svgPage = buildA4PageSvg(pages3Col[0], 3, true)
    expect(svgPage).toContain('width="210mm" height="297mm"')
    expect(svgPage).not.toContain("<script>")
    expect(svgPage).toContain("&lt;script&gt;")

    const html = buildA4PrintableHtml(evaluated.validItems, 3)
    expect(html).toContain("@page { size: A4 portrait;")
    expect(html).not.toContain("<script>alert")
  })
})

describe("bilingual translation key parity", () => {
  it("keeps zhBarcodeGenerator and en.barcodeGenerator keys 100% aligned", () => {
    const zhKeys = Object.keys(zhBarcodeGenerator).sort()
    const enKeys = Object.keys(en.barcodeGenerator).sort()
    expect(enKeys).toEqual(zhKeys)
  })
})
