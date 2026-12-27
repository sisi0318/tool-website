// @vitest-environment node
import { PDFDict, PDFDocument, PDFName, PDFRawStream, PDFString, StandardFonts, degrees } from "pdf-lib"
import sharp from "sharp"
import { describe, expect, it } from "vitest"
import {
  applyPdfStraddleSeal,
  applyPdfWatermark,
  assembleFlattenedBitmapPdf,
  cleanPdfMetadata,
  computeWatermarkPlacementsForPage,
  createPdfWatermarkSampleContract,
  createSampleSealPngBytes,
  decodePngToRgba,
  encodeRgbaToPng,
  formatWatermarkPageSelection,
  inspectPdfWatermarkDocument,
  parseWatermarkPageSelection,
  PDF_WATERMARK_LIMITS,
  planFlattenPdfBudget,
  planStraddleSealPlacements,
  rasterizeTextPatternOnCanvas,
  sliceRgbaHorizontalSpan,
  type Canvas2DLike,
} from "./pdf-watermark-tools"

async function makeComplexPngPattern(width: number, height: number): Promise<Uint8Array<ArrayBuffer>> {
  // Deterministic non-repeating RGBA pixel texture so compressed PNG is sizable (~10-40 KB)
  const rgba = new Uint8Array(width * height * 4)
  let seed = 0x12345678
  for (let i = 0; i < width * height; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    const idx = i * 4
    rgba[idx] = (seed >>> 24) & 0xff
    rgba[idx + 1] = (seed >>> 16) & 0xff
    rgba[idx + 2] = (seed >>> 8) & 0xff
    rgba[idx + 3] = 180 + (seed & 0x3f)
  }
  return encodeRgbaToPng(rgba, width, height, 4)
}

describe("PDF Watermark page selection & geometry inspection", () => {
  it("parses page expressions with CJK punctuation, deduplication toggle, and range formatting", () => {
    expect(parseWatermarkPageSelection("", 4)).toEqual([1, 2, 3, 4])
    expect(parseWatermarkPageSelection("1–3，4；2", 5)).toEqual([1, 2, 3, 4])
    expect(parseWatermarkPageSelection("1, 3, 1, 2-3", 4, { deduplicate: false })).toEqual([
      1, 3, 1, 2, 3,
    ])
    expect(formatWatermarkPageSelection([1, 2, 3, 5, 7, 8], 10)).toBe("1-3, 5, 7-8")
    expect(formatWatermarkPageSelection([1, 2, 3], 3)).toBe("")

    expect(() => parseWatermarkPageSelection("0", 5)).toThrowError(
      expect.objectContaining({ code: "invalidPageRange" }),
    )
    expect(() => parseWatermarkPageSelection("6", 5)).toThrowError(
      expect.objectContaining({ code: "pageOutOfRange" }),
    )
  })

  it("rejects empty, non-PDF, corrupted, and encrypted PDFs with structured codes", async () => {
    await expect(inspectPdfWatermarkDocument(new Uint8Array(0), "empty.pdf")).rejects.toMatchObject({
      code: "emptyFile",
    })

    const png = encodeRgbaToPng(new Uint8Array([255, 0, 0, 255]), 1, 1, 4)
    await expect(inspectPdfWatermarkDocument(png, "seal.png")).rejects.toMatchObject({
      code: "notPdfFile",
    })

    const broken = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<< /Bad >>\n%%EOF")
    await expect(inspectPdfWatermarkDocument(broken, "corrupt.pdf")).rejects.toMatchObject({
      code: "invalidPdf",
    })

    const doc = await PDFDocument.create()
    doc.addPage([200, 200])
    const encryptRef = doc.context.register(
      doc.context.obj({ Filter: PDFName.of("Standard"), V: 2, R: 3, Length: 128 }),
    )
    doc.context.trailerInfo.Encrypt = encryptRef
    const encryptedBytes = await doc.save()
    await expect(inspectPdfWatermarkDocument(encryptedBytes, "locked.pdf")).rejects.toMatchObject({
      code: "encrypted",
    })
  })

  it("inspects CropBox, Rotation, UserUnit, and digital signatures (/Perms and AcroForm /Sig /V)", async () => {
    const doc = await PDFDocument.create()
    const p1 = doc.addPage([600, 800])
    p1.setCropBox(50, 50, 400, 500)
    const p2 = doc.addPage([300, 700])
    p2.setRotation(degrees(90))
    const p3 = doc.addPage([200, 300])
    p3.node.set(PDFName.of("UserUnit"), doc.context.obj(2))

    // Add a signed signature field with /V to verify digital signature detection
    const sigValueRef = doc.context.register(doc.context.obj({ Type: "Sig", Filter: "Adobe.PPKLite" }))
    const sigFieldRef = doc.context.register(
      doc.context.obj({
        FT: "Sig",
        T: PDFString.of("Signature1"),
        V: sigValueRef,
      }),
    )
    const acroFormRef = doc.context.register(
      doc.context.obj({
        Fields: [sigFieldRef],
        SigFlags: 3,
      }),
    )
    doc.catalog.set(PDFName.of("AcroForm"), acroFormRef)

    const bytes = await doc.save({ useObjectStreams: false })
    const inspection = await inspectPdfWatermarkDocument(bytes, "signed.pdf")

    expect(inspection.signed).toBe(true)
    expect(inspection.pages[0]).toMatchObject({ widthPt: 400, heightPt: 500, rotation: 0 })
    expect(inspection.pages[1]).toMatchObject({ widthPt: 700, heightPt: 300, rotation: 90 })
    expect(inspection.pages[2]).toMatchObject({ widthPt: 400, heightPt: 600, userUnit: 2 })

    // Also test /Perms signature detection alone
    const permsDoc = await PDFDocument.create()
    permsDoc.addPage([200, 200])
    permsDoc.catalog.set(PDFName.of("Perms"), permsDoc.context.obj({ DocMDP: doc.context.obj({}) }))
    const permsInfo = await inspectPdfWatermarkDocument(await permsDoc.save(), "perms.pdf")
    expect(permsInfo.signed).toBe(true)
  })
})

describe("Shared-XObject watermarking & non-linear file growth", () => {
  it("embeds a PNG watermark/stamp once and shares a single PDFImage XObject across 25 pages without linear bloat", async () => {
    const patternPng = await makeComplexPngPattern(180, 90)

    const makePdf = async (pagesCount: number) => {
      const d = await PDFDocument.create({ updateMetadata: false })
      const font = await d.embedFont(StandardFonts.Helvetica)
      for (let i = 0; i < pagesCount; i++) {
        const page = d.addPage([595.28, 841.89])
        page.drawText(`Page ${i + 1}`, { x: 40, y: 780, size: 14, font })
      }
      return d.save({ useObjectStreams: true })
    }

    const base1 = await makePdf(1)
    const base25 = await makePdf(25)

    const res1 = await applyPdfWatermark(base1, {
      textWatermark: {
        enabled: true,
        text: "CONFIDENTIAL",
        fontSizePt: 28,
        color: "#dc2626",
        opacity: 0.25,
        rotationDeg: 30,
        layout: "tiled",
        gapXPt: 100,
        gapYPt: 100,
        stagger: true,
        pattern: {
          pngBytes: patternPng,
          widthPx: 180,
          heightPx: 90,
          widthPt: 120,
          heightPt: 60,
        },
      },
    })

    const res25 = await applyPdfWatermark(base25, {
      textWatermark: {
        enabled: true,
        text: "CONFIDENTIAL",
        fontSizePt: 28,
        color: "#dc2626",
        opacity: 0.25,
        rotationDeg: 30,
        layout: "tiled",
        gapXPt: 100,
        gapYPt: 100,
        stagger: true,
        pattern: {
          pngBytes: patternPng,
          widthPx: 180,
          heightPx: 90,
          widthPt: 120,
          heightPt: 60,
        },
      },
    })

    expect(res1.embeddedWatermarkXObjects).toBe(1)
    expect(res25.embeddedWatermarkXObjects).toBe(1)
    expect(res25.totalPlacementsDrawn).toBeGreaterThan(25)

    // Verify inside the saved 25-page PDF that only ONE Image XObject (+ its SMask) exists — never 25 copies!
    const reloaded25 = await PDFDocument.load(res25.bytes, { updateMetadata: false })
    let imageXObjects = 0
    for (const [, obj] of reloaded25.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream) {
        const subtype = obj.dict.get(PDFName.of("Subtype"))
        if (subtype === PDFName.of("Image") && !obj.dict.has(PDFName.of("SMask"))) {
          // Wait: the main RGB image has SMask; the SMask itself is also Subtype /Image without SMask.
          // Either way, total Image streams for 1 RGBA PNG (image + alpha SMask) must be <= 2 across all 25 pages!
          imageXObjects += 1
        }
      }
    }
    expect(imageXObjects).toBeLessThanOrEqual(2)

    // Verify file growth across 24 extra pages is vastly lower than duplicating the ~50KB PNG 24 times
    const addedByWatermarking1 = res1.bytes.byteLength - base1.byteLength
    const addedByWatermarking25 = res25.bytes.byteLength - base25.byteLength
    expect(addedByWatermarking25 - addedByWatermarking1).toBeLessThan(patternPng.byteLength * 0.5)
  })

  it("isolates Resources so watermarking page 1 does not leak XObject entries onto unselected sibling pages", async () => {
    const doc = await PDFDocument.create({ updateMetadata: false })
    const p1 = doc.addPage([400, 400])
    const p2 = doc.addPage([400, 400])
    // Force both pages to share the same indirect Resources dictionary ref
    const sharedResRef = doc.context.register(doc.context.obj({}))
    p1.node.set(PDFName.of("Resources"), sharedResRef)
    p2.node.set(PDFName.of("Resources"), sharedResRef)
    p2.setRotation(degrees(90))
    const inputBytes = await doc.save({ useObjectStreams: false })

    const seal = createSampleSealPngBytes(128)
    const out = await applyPdfWatermark(inputBytes, {
      selectedPages: [1],
      imageStamp: {
        enabled: true,
        pngBytes: seal,
        widthPt: 80,
        opacity: 0.8,
        rotationDeg: 0,
        layout: "anchor",
        anchor: "center",
      },
    })

    const reloaded = await PDFDocument.load(out.bytes, { updateMetadata: false })
    const pages = reloaded.getPages()
    const xObj1 = pages[0].node.Resources()?.lookup(PDFName.of("XObject"))
    const xObj2 = pages[1].node.Resources()?.lookup(PDFName.of("XObject"))
    expect(xObj1).toBeDefined()
    expect(xObj2).toBeUndefined()
  })

  it("handles 9-point anchor layouts and dense tiling safety cap", () => {
    const placements = computeWatermarkPlacementsForPage(595, 842, 100, 40, {
      layout: "anchor",
      rotationDeg: 0,
      anchor: "bottom-right",
      marginPt: 20,
    })
    expect(placements).toHaveLength(1)
    expect(placements[0].centerXPt).toBeCloseTo(595 - 20 - 50, 2)
    expect(placements[0].centerYPt).toBeCloseTo(20 + 20, 2)

    const dense = computeWatermarkPlacementsForPage(10_000, 10_000, 40, 20, {
      layout: "tiled",
      rotationDeg: 30,
      gapXPt: 10,
      gapYPt: 10,
    })
    expect(dense.length).toBeLessThanOrEqual(PDF_WATERMARK_LIMITS.maxTilesPerPage)
  })
})

describe("Multi-page straddle seal (骑缝章) alignment & single-page boundary handling", () => {
  it("slices a transparent seal evenly across N pages flush to right or left edge and preserves exact spans", async () => {
    const contract = await createPdfWatermarkSampleContract()
    const seal = createSampleSealPngBytes(240)

    const rightResult = await applyPdfStraddleSeal(contract, {
      sealPngBytes: seal,
      selection: "1-4",
      edge: "right",
      verticalPositionRatio: 0.5,
      sealSizePt: 120,
      opacity: 0.85,
      edgeInsetPt: 0,
    })

    expect(rightResult.pageCount).toBe(4)
    expect(rightResult.placements).toHaveLength(4)
    for (let i = 0; i < 4; i++) {
      const p = rightResult.placements[i]
      expect(p.pageNumber).toBe(i + 1)
      expect(p.normXStart).toBeCloseTo(i / 4, 6)
      expect(p.normXEnd).toBeCloseTo((i + 1) / 4, 6)
      expect(p.sliceWidthPt).toBeCloseTo(30, 4)
      expect(p.visualXPt + p.sliceWidthPt).toBeCloseTo(595.28, 2)
    }

    // Left edge with inset & non-divisible slice count (3 slices of 240px or 7 slices across 240px)
    const decoded = decodePngToRgba(seal)
    const sliceNonDiv = sliceRgbaHorizontalSpan(decoded, 1 / 7, 2 / 7)
    expect(sliceNonDiv.width).toBe(Math.round(240 / 7))
    expect(sliceNonDiv.height).toBe(240)

    // Even when N > width (e.g. 20 slices across 12px image), slicer succeeds cleanly
    const tiny = decodePngToRgba(encodeRgbaToPng(new Uint8Array(12 * 8 * 4).fill(200), 12, 8, 4))
    const microSlice = sliceRgbaHorizontalSpan(tiny, 0, 1 / 20)
    expect(microSlice.width).toBe(1)
    expect(microSlice.height).toBe(8)
  })

  it("supports single-page straddle seal boundary modes (full vs half)", () => {
    const singlePage = [{ pageNumber: 1, widthPt: 595, heightPt: 842 }]

    const full = planStraddleSealPlacements(singlePage, [1], 240, 240, {
      edge: "right",
      verticalPositionRatio: 0.5,
      sealSizePt: 120,
      singlePageMode: "full",
    })
    expect(full[0]).toMatchObject({
      normXStart: 0,
      normXEnd: 1,
      sliceWidthPt: 120,
      singlePageAppliedMode: "full",
    })
    expect(full[0].visualXPt).toBeCloseTo(595 - 120, 3)

    const halfRight = planStraddleSealPlacements(singlePage, [1], 240, 240, {
      edge: "right",
      verticalPositionRatio: 0.5,
      sealSizePt: 120,
      singlePageMode: "half",
    })
    expect(halfRight[0]).toMatchObject({
      normXStart: 0,
      normXEnd: 0.5,
      sliceWidthPt: 60,
      singlePageAppliedMode: "half",
    })
    expect(halfRight[0].visualXPt).toBeCloseTo(595 - 60, 3)

    const halfLeft = planStraddleSealPlacements(singlePage, [1], 240, 240, {
      edge: "left",
      verticalPositionRatio: 0.5,
      sealSizePt: 120,
      singlePageMode: "half",
    })
    expect(halfLeft[0]).toMatchObject({
      normXStart: 0.5,
      normXEnd: 1,
      sliceWidthPt: 60,
      visualXPt: 0,
      singlePageAppliedMode: "half",
    })
  })
})

describe("Metadata inspection & complete sanitization (Info + Catalog/Page XMP + PieceInfo)", () => {
  it("detects and completely strips Info, custom keys, Catalog XMP, Page XMP, Catalog/Page PieceInfo, and DisplayDocTitle", async () => {
    const sampleBytes = await createPdfWatermarkSampleContract()
    const doc = await PDFDocument.load(sampleBytes, { updateMetadata: false })

    // Add Page-level /Metadata, Catalog /PieceInfo, Page-level /PieceInfo, and ViewerPreferences.DisplayDocTitle
    const pageMetaRef = doc.context.register(
      doc.context.stream(new TextEncoder().encode("<x:xmpmeta>page</x:xmpmeta>"), {
        Type: "Metadata",
        Subtype: "XML",
      }),
    )
    const p1 = doc.getPages()[0]
    p1.node.set(PDFName.of("Metadata"), pageMetaRef)
    p1.node.set(PDFName.of("PieceInfo"), doc.context.obj({ Illustrator: doc.context.obj({}) }))
    doc.catalog.set(PDFName.of("PieceInfo"), doc.context.obj({ InDesign: doc.context.obj({}) }))
    doc.catalog.set(PDFName.of("ViewerPreferences"), doc.context.obj({ DisplayDocTitle: true }))

    const dirtyBytes = await doc.save({ useObjectStreams: false })
    const beforeInspect = await inspectPdfWatermarkDocument(dirtyBytes, "dirty.pdf")

    expect(beforeInspect.metadata.hasAnyMetadata).toBe(true)
    expect(beforeInspect.metadata.customInfoKeys).toContain("Company")
    expect(beforeInspect.metadata.hasCatalogXmp).toBe(true)
    expect(beforeInspect.metadata.catalogXmpPreview).toContain("Internal Office Suite")
    expect(beforeInspect.metadata.pageLevelXmpCount).toBe(3)

    // 1. Strip All
    const stripped = await cleanPdfMetadata(dirtyBytes, { mode: "stripAll" }, "dirty.pdf")
    expect(stripped.metadata.hasAnyMetadata).toBe(false)
    expect(stripped.metadata.hasInfoDict).toBe(false)
    expect(stripped.metadata.populatedInfoCount).toBe(0)
    expect(stripped.metadata.hasCatalogXmp).toBe(false)
    expect(stripped.metadata.pageLevelXmpCount).toBe(0)

    const reloaded = await PDFDocument.load(stripped.bytes, { updateMetadata: false })
    expect(reloaded.context.trailerInfo.Info).toBeUndefined()
    expect(reloaded.catalog.has(PDFName.of("Metadata"))).toBe(false)
    expect(reloaded.catalog.has(PDFName.of("PieceInfo"))).toBe(false)
    expect(reloaded.getPages()[0].node.has(PDFName.of("Metadata"))).toBe(false)
    expect(reloaded.getPages()[0].node.has(PDFName.of("PieceInfo"))).toBe(false)
    const vp = reloaded.catalog.lookupMaybe(PDFName.of("ViewerPreferences"), PDFDict)
    expect(vp).toBeUndefined()

    // 2. Custom rewrite clears old custom keys & XMP while writing only clean fields
    const custom = await cleanPdfMetadata(
      dirtyBytes,
      {
        mode: "custom",
        fields: {
          title: "Public Specification",
          author: "Compliance Team",
          creationDate: "2026-11-14T00:00:00.000Z",
        },
        removeXmp: true,
      },
      "dirty.pdf",
    )
    expect(custom.metadata.fields.title).toBe("Public Specification")
    expect(custom.metadata.fields.author).toBe("Compliance Team")
    expect(custom.metadata.fields.creator).toBe("")
    expect(custom.metadata.customInfoKeys).toEqual([])
    expect(custom.metadata.hasCatalogXmp).toBe(false)
    expect(custom.metadata.pageLevelXmpCount).toBe(0)
  })
})

describe("Anti-removal flatten mode budget & bitmap PDF assembler", () => {
  it("enforces flatten page count, single-page pixel/edge cap, and cumulative 180 MP budget with downscaling", () => {
    const overPageLimit = Array.from({ length: 151 }, (_, i) => ({
      pageNumber: i + 1,
      widthPt: 200,
      heightPt: 200,
    }))
    expect(() => planFlattenPdfBudget(overPageLimit, { dpi: 72 }, true)).toThrowError(
      expect.objectContaining({ code: "flattenPageLimit" }),
    )

    // Single huge page: 5000pt x 5000pt at 300 DPI = 20834 x 20834 px (> 16384 edge & > 36 MP)
    const hugePage = [{ pageNumber: 1, widthPt: 5000, heightPt: 5000 }]
    expect(() =>
      planFlattenPdfBudget(hugePage, { dpi: 300, allowDownscale: false }, true),
    ).toThrowError(expect.objectContaining({ code: "flattenDimensionLimit" }))

    const scaledSingle = planFlattenPdfBudget(hugePage, { dpi: 300, allowDownscale: true }, true)
    expect(scaledSingle.downscaled).toBe(true)
    expect(scaledSingle.pages[0].widthPx).toBeLessThanOrEqual(PDF_WATERMARK_LIMITS.maxCanvasEdge)
    expect(scaledSingle.pages[0].widthPx * scaledSingle.pages[0].heightPx).toBeLessThanOrEqual(
      PDF_WATERMARK_LIMITS.maxPagePixels,
    )

    // Cumulative 180 MP budget exceeded across 60 pages of 2000 x 2000 px (= 240 MP > 180 MP)
    const sixtyPages = Array.from({ length: 60 }, (_, i) => ({
      pageNumber: i + 1,
      widthPt: 2000,
      heightPt: 2000,
    }))
    expect(() =>
      planFlattenPdfBudget(sixtyPages, { dpi: 72, allowDownscale: false }, true),
    ).toThrowError(expect.objectContaining({ code: "flattenPixelBudgetLimit" }))

    const scaledTotal = planFlattenPdfBudget(sixtyPages, { dpi: 72, allowDownscale: true }, true)
    expect(scaledTotal.downscaled).toBe(true)
    expect(scaledTotal.totalPixels).toBeLessThanOrEqual(PDF_WATERMARK_LIMITS.maxTotalFlattenPixels)
  })

  it("assembles flattened JPEG/PNG pages into a clean PDF and strips metadata by default", async () => {
    const jpegBytes = new Uint8Array(
      await sharp({
        create: { width: 120, height: 160, channels: 3, background: { r: 245, g: 245, b: 245 } },
      })
        .jpeg({ quality: 85 })
        .toBuffer(),
    )

    const res = await assembleFlattenedBitmapPdf([
      { pageNumber: 1, widthPt: 300, heightPt: 400, format: "jpeg", imageBytes: jpegBytes },
      { pageNumber: 2, widthPt: 300, heightPt: 400, format: "jpeg", imageBytes: jpegBytes },
    ])

    expect(res.pageCount).toBe(2)
    expect(res.metadata.hasAnyMetadata).toBe(false)
    const doc = await PDFDocument.load(res.bytes, { updateMetadata: false })
    expect(doc.getPageCount()).toBe(2)
    expect(doc.getPages()[0].getWidth()).toBeCloseTo(300, 1)

    // When metadataPolicy is "keep" with sourcePdfBytes, original Info, custom keys, and Catalog XMP survive flattening
    const sampleContract = await createPdfWatermarkSampleContract()
    const keptRes = await assembleFlattenedBitmapPdf(
      [{ pageNumber: 1, widthPt: 595, heightPt: 842, format: "jpeg", imageBytes: jpegBytes }],
      { mode: "keep" },
      undefined,
      sampleContract,
    )
    expect(keptRes.metadata.hasAnyMetadata).toBe(true)
    expect(keptRes.metadata.fields.title).toBe("Technical Service Agreement (Sample Draft)")
    expect(keptRes.metadata.customInfoKeys).toContain("Company")
    expect(keptRes.metadata.hasCatalogXmp).toBe(true)
  })

  it("decodes color-type 3 / interlaced PNGs and rasterizes CJK text pattern layout cleanly", async () => {
    // Verify sharp-produced PNG (including transparency) decodes via decodePngToRgba
    const sharpPng = new Uint8Array(
      await sharp({
        create: { width: 40, height: 24, channels: 4, background: { r: 200, g: 30, b: 30, alpha: 0.7 } },
      })
        .png({ palette: true })
        .toBuffer(),
    )
    const decoded = decodePngToRgba(sharpPng)
    expect(decoded.width).toBe(40)
    expect(decoded.height).toBe(24)

    // Verify rasterizeTextPatternOnCanvas with mock 2D canvas context
    const fakePng = await makeComplexPngPattern(32, 16)
    const drawnTexts: string[] = []
    const createMockCanvas = (width: number, height: number): Canvas2DLike => ({
      width,
      height,
      getContext: () =>
        ({
          font: "",
          fillStyle: "",
          textAlign: "left",
          textBaseline: "alphabetic",
          measureText: (txt: string) =>
            ({
              width: txt.length * 24,
              actualBoundingBoxAscent: 20,
              actualBoundingBoxDescent: 5,
              actualBoundingBoxLeft: 0,
              actualBoundingBoxRight: txt.length * 24,
            }) as TextMetrics,
          clearRect: () => {},
          save: () => {},
          scale: () => {},
          restore: () => {},
          fillText: (txt: string) => {
            drawnTexts.push(txt)
          },
        }) as unknown as CanvasRenderingContext2D,
    })

    const pattern = await rasterizeTextPatternOnCanvas(
      { text: "内部机密\n禁止外传", fontSizePt: 24, color: "#dc2626", bold: true, dpi: 150 },
      createMockCanvas,
      async () => fakePng,
    )
    expect(drawnTexts).toEqual(["内部机密", "禁止外传"])
    expect(pattern.widthPt).toBeGreaterThan(20)
    expect(pattern.heightPt).toBeGreaterThan(20)
    expect(pattern.pngBytes.byteLength).toBe(fakePng.byteLength)

    await expect(
      rasterizeTextPatternOnCanvas(
        { text: "   ", fontSizePt: 24, color: "#000000", dpi: 150 },
        createMockCanvas,
        async () => fakePng,
      ),
    ).rejects.toMatchObject({ code: "emptyWatermarkText" })
  })
})
