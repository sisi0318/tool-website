// @vitest-environment node
import { zlibSync } from "fflate"
import { PDFDocument, PDFName, PDFRawStream, StandardFonts, degrees } from "pdf-lib"
import sharp from "sharp"
import { describe, expect, it, vi } from "vitest"
import { createImagesZipFile, extractImagesFromPdfFile } from "./pdf-to-image-client"

const pdfjsMocks = vi.hoisted(() => ({
  loadPdfJs: vi.fn(),
}))

vi.mock("./pdfjs-runtime", () => ({
  loadPdfJs: pdfjsMocks.loadPdfJs,
  pdfJsOptions: () => ({}),
}))
import {
  createPdfToImageSample,
  encodePixelsToPng,
  extractEmbeddedPdfImages,
  formatPageSelection,
  inspectPdfDocument,
  parsePageSelection,
  PDF_TO_IMAGE_LIMITS,
  PdfToImageError,
  planLongImageLayout,
  planPageRenderDimensions,
} from "./pdf-to-image-tools"
import { inspectZip } from "./zip-tools"

describe("PDF page selection & formatting", () => {
  it("parses empty selection, custom ranges, Chinese punctuation, and reversed spans", () => {
    expect(parsePageSelection("", 5)).toEqual([1, 2, 3, 4, 5])
    expect(parsePageSelection("1-3, 5", 6)).toEqual([1, 2, 3, 5])
    expect(parsePageSelection("1–3，5；6", 6)).toEqual([1, 2, 3, 5, 6])
    expect(parsePageSelection("4-2, 3, 1", 5)).toEqual([4, 3, 2, 1])
    expect(parsePageSelection("2, 2, 1-2", 4, { deduplicate: false })).toEqual([2, 2, 1, 2])
  })

  it("formats sorted page numbers into compact range expressions", () => {
    expect(formatPageSelection([1, 2, 3, 5, 7, 8], 10)).toBe("1-3, 5, 7-8")
    expect(formatPageSelection([3, 1, 2], 3)).toBe("")
    expect(formatPageSelection([], 3)).toBe("")
  })

  it("distinguishes invalid syntax from out-of-bounds page numbers", () => {
    for (const bad of ["0", "-2", "abc", "1,,3", "2-", ""]) {
      expect(() =>
        parsePageSelection(bad, 5, { allowEmpty: bad !== "" }),
      ).toThrowError(
        expect.objectContaining({
          name: "PdfToImageError",
          code: "invalidPageRange",
        }),
      )
    }

    for (const oob of ["6", "2-7", "9-4"]) {
      expect(() => parsePageSelection(oob, 5)).toThrowError(
        expect.objectContaining({
          name: "PdfToImageError",
          code: "pageOutOfRange",
        }),
      )
    }
  })
})

describe("PDF inspection & input validation guardrails", () => {
  it("inspects page geometry honoring CropBox, Rotation, UserUnit, and embedded image counts", async () => {
    const doc = await PDFDocument.create()
    const page1 = doc.addPage([600, 800])
    page1.setCropBox(50, 100, 500, 600)

    const page2 = doc.addPage([400, 700])
    page2.setRotation(degrees(90))

    const page3 = doc.addPage([300, 400])
    page3.node.set(PDFName.of("UserUnit"), doc.context.obj(2))

    const tinyPng = encodePixelsToPng(new Uint8Array([255, 0, 0, 255]), 1, 1, 4)
    const img = await doc.embedPng(tinyPng)
    page1.drawImage(img, { x: 60, y: 120, width: 40, height: 40 })

    const bytes = await doc.save()
    const info = await inspectPdfDocument(bytes, "geometry.pdf")

    expect(info.pageCount).toBe(3)
    expect(info.totalEmbeddedImageRefs).toBe(1)
    expect(info.pages[0]).toMatchObject({
      pageNumber: 1,
      widthPt: 500,
      heightPt: 600,
      rotation: 0,
      userUnit: 1,
      embeddedImageCount: 1,
    })
    expect(info.pages[1]).toMatchObject({
      pageNumber: 2,
      widthPt: 700,
      heightPt: 400,
      rotation: 90,
      embeddedImageCount: 0,
    })
    expect(info.pages[2]).toMatchObject({
      pageNumber: 3,
      widthPt: 600,
      heightPt: 800,
      userUnit: 2,
      embeddedImageCount: 0,
    })
  })

  it("rejects empty files, non-PDF files, corrupted PDFs, and encrypted PDFs with structured codes", async () => {
    await expect(inspectPdfDocument(new Uint8Array(0), "empty.pdf")).rejects.toMatchObject({
      code: "emptyFile",
    })

    const fakePng = encodePixelsToPng(new Uint8Array([10, 20, 30, 255]), 1, 1, 4)
    await expect(inspectPdfDocument(fakePng, "photo.png")).rejects.toMatchObject({
      code: "notPdfFile",
    })

    const corrupted = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<< /Broken >>\n%%EOF")
    await expect(inspectPdfDocument(corrupted, "corrupt.pdf")).rejects.toMatchObject({
      code: "invalidPdf",
    })

    // Construct a PDF with an /Encrypt dictionary in its trailer to verify encrypted detection
    const doc = await PDFDocument.create()
    doc.addPage([200, 200])
    const encryptRef = doc.context.register(
      doc.context.obj({
        Filter: PDFName.of("Standard"),
        V: 2,
        R: 3,
        Length: 128,
      }),
    )
    doc.context.trailerInfo.Encrypt = encryptRef
    const encryptedBytes = await doc.save()

    await expect(inspectPdfDocument(encryptedBytes, "locked.pdf")).rejects.toMatchObject({
      code: "encrypted",
    })
  })
})

describe("Single-page & seamless long-image Canvas defense boundaries", () => {
  const samplePages = [
    { pageNumber: 1, widthPt: 595, heightPt: 842, rotation: 0, userUnit: 1, embeddedImageCount: 0 },
    { pageNumber: 2, widthPt: 420, heightPt: 600, rotation: 0, userUnit: 1, embeddedImageCount: 0 },
    { pageNumber: 3, widthPt: 595, heightPt: 842, rotation: 0, userUnit: 1, embeddedImageCount: 0 },
  ]

  it("computes vertical stitching coordinates with outer padding, gaps, and centered narrower pages", () => {
    const plan = planLongImageLayout(samplePages, [1, 2, 3], {
      dpi: 72,
      format: "png",
      padding: 20,
      pageGap: 12,
      backgroundColor: "#f8fafc",
    })

    expect(plan.exceedsBudget).toBe(false)
    expect(plan.downscaled).toBe(false)
    expect(plan.width).toBe(595 + 40)
    expect(plan.height).toBe(842 + 600 + 842 + 24 + 40)
    expect(plan.placements[0]).toMatchObject({ pageNumber: 1, x: 20, y: 20, width: 595, height: 842 })
    // Page 2 (420px wide) is horizontally centered within 595px content column
    expect(plan.placements[1]).toMatchObject({
      pageNumber: 2,
      x: 20 + Math.floor((595 - 420) / 2),
      y: 20 + 842 + 12,
      width: 420,
      height: 600,
    })
    expect(plan.placements[2]).toMatchObject({
      pageNumber: 3,
      x: 20,
      y: 20 + 842 + 12 + 600 + 12,
      width: 595,
      height: 842,
    })
  })

  it("enforces single-edge Canvas max (16384px PNG/JPEG vs 16383px WebP) and supports proportional downscaling", () => {
    // 6 A4 pages at 300 DPI -> height ~ 6 * 3509 = 21,054px > 16,384px
    const sixPages = Array.from({ length: 6 }, (_, i) => ({
      pageNumber: i + 1,
      widthPt: 595.28,
      heightPt: 841.89,
      rotation: 0,
      userUnit: 1,
      embeddedImageCount: 0,
    }))

    expect(() =>
      planLongImageLayout(sixPages, [1, 2, 3, 4, 5, 6], {
        dpi: 300,
        format: "png",
        allowDownscale: false,
      }),
    ).toThrowError(
      expect.objectContaining({
        code: "longImageDimensionLimit",
      }),
    )

    // Non-strict preflight mode returns budget diagnostics without throwing
    const preflight = planLongImageLayout(
      sixPages,
      [1, 2, 3, 4, 5, 6],
      { dpi: 300, format: "png", allowDownscale: false },
      false,
    )
    expect(preflight.exceedsMaxEdge).toBe(true)
    expect(preflight.exceedsBudget).toBe(true)
    expect(preflight.recommendedDpi).toBeLessThan(300)

    // Controlled downscale brings dimensions safely within 16,384px and 64 MP
    const scaled = planLongImageLayout(sixPages, [1, 2, 3, 4, 5, 6], {
      dpi: 300,
      format: "png",
      pageGap: 16,
      padding: 24,
      allowDownscale: true,
    })
    expect(scaled.downscaled).toBe(true)
    expect(scaled.width).toBeLessThanOrEqual(PDF_TO_IMAGE_LIMITS.maxCanvasEdge)
    expect(scaled.height).toBeLessThanOrEqual(PDF_TO_IMAGE_LIMITS.maxCanvasEdge)
    expect(scaled.totalPixels).toBeLessThanOrEqual(PDF_TO_IMAGE_LIMITS.maxLongImagePixels)

    // Exact 16,384px single-edge boundary: valid for PNG (< 64 MP), rejected for WebP (> 16,383px)
    const exactBoundaryPage = [
      { pageNumber: 1, widthPt: 1000, heightPt: 16384, rotation: 0, userUnit: 1, embeddedImageCount: 0 },
    ]
    expect(
      planLongImageLayout(exactBoundaryPage, [1], { dpi: 72, format: "png" }).height,
    ).toBe(16384)
    expect(() =>
      planLongImageLayout(exactBoundaryPage, [1], { dpi: 72, format: "webp" }),
    ).toThrowError(expect.objectContaining({ code: "longImageDimensionLimit" }))
  })

  it("enforces total megapixel budget even when both width and height are below 16384px", () => {
    // 2 pages of 6000 x 6000 px -> stitched 6000 x 12000 = 72 MP > 64 MP (both edges < 16384)
    const widePages = [
      { pageNumber: 1, widthPt: 6000, heightPt: 6000, rotation: 0, userUnit: 1, embeddedImageCount: 0 },
      { pageNumber: 2, widthPt: 6000, heightPt: 6000, rotation: 0, userUnit: 1, embeddedImageCount: 0 },
    ]
    expect(() =>
      planLongImageLayout(widePages, [1, 2], { dpi: 72, format: "jpeg", allowDownscale: false }),
    ).toThrowError(expect.objectContaining({ code: "longImagePixelLimit" }))

    const scaled = planLongImageLayout(widePages, [1, 2], {
      dpi: 72,
      format: "jpeg",
      allowDownscale: true,
    })
    expect(scaled.downscaled).toBe(true)
    expect(scaled.totalPixels).toBeLessThanOrEqual(PDF_TO_IMAGE_LIMITS.maxLongImagePixels)
  })

  it("guards single-page render dimensions when allowDownscale is false vs true", () => {
    const hugePage = { pageNumber: 1, widthPt: 5000, heightPt: 5000 }
    expect(() =>
      planPageRenderDimensions(hugePage, { dpi: 300, format: "png", allowDownscale: false }),
    ).toThrowError(expect.objectContaining({ code: "pageDimensionLimit" }))

    const safe = planPageRenderDimensions(hugePage, { dpi: 300, format: "webp", allowDownscale: true })
    expect(safe.downscaled).toBe(true)
    expect(safe.width).toBeLessThanOrEqual(PDF_TO_IMAGE_LIMITS.maxWebpEdge)
    expect(safe.height).toBeLessThanOrEqual(PDF_TO_IMAGE_LIMITS.maxWebpEdge)
  })
})

describe("PDF embedded original image extraction", () => {
  it("extracts raw DCTDecode JPEG bytes identically and RGBA PNGs (Flate + SMask + Indexed Predictor) losslessly", async () => {
    const doc = await PDFDocument.create()

    // 1. Create a 96x64 RGB JPEG via sharp
    const jpegRawRgb = new Uint8Array(96 * 64 * 3)
    for (let i = 0; i < 96 * 64; i++) {
      jpegRawRgb[i * 3] = (i * 7) & 0xff
      jpegRawRgb[i * 3 + 1] = (i * 13) & 0xff
      jpegRawRgb[i * 3 + 2] = 140
    }
    const sourceJpegBuffer = await sharp(jpegRawRgb, {
      raw: { width: 96, height: 64, channels: 3 },
    })
      .jpeg({ quality: 90 })
      .toBuffer()

    // 2. Create an 80x48 RGBA PNG with distinct transparent & opaque regions
    const rgbaPixels = new Uint8Array(80 * 48 * 4)
    for (let y = 0; y < 48; y++) {
      for (let x = 0; x < 80; x++) {
        const idx = (y * 80 + x) * 4
        rgbaPixels[idx] = 24
        rgbaPixels[idx + 1] = 180
        rgbaPixels[idx + 2] = 120
        rgbaPixels[idx + 3] = x < 40 ? 0 : 255
      }
    }
    const sourcePngBuffer = await sharp(rgbaPixels, {
      raw: { width: 80, height: 48, channels: 4 },
    })
      .png()
      .toBuffer()

    const embeddedJpg = await doc.embedJpg(sourceJpegBuffer)
    const embeddedPng = await doc.embedPng(sourcePngBuffer)

    const page1 = doc.addPage([500, 500])
    page1.drawImage(embeddedJpg, { x: 40, y: 260, width: 192, height: 128 })

    const page2 = doc.addPage([500, 500])
    page2.drawImage(embeddedPng, { x: 40, y: 260, width: 160, height: 96 })

    // 3. Page 3 reuses embeddedJpg AND embeds a manual Indexed + PNG-Up Predictor (12) XObject
    const page3 = doc.addPage([500, 500])
    page3.drawImage(embeddedJpg, { x: 20, y: 20, width: 96, height: 64 })

    const idxW = 16
    const idxH = 16
    // Palette: index 0 = red (220, 30, 50), index 1 = blue (30, 90, 230)
    const paletteBytes = new Uint8Array([220, 30, 50, 30, 90, 230])
    const indexedFiltered = new Uint8Array(idxH * (1 + idxW))
    for (let y = 0; y < idxH; y++) {
      const rowOffset = y * (1 + idxW)
      indexedFiltered[rowOffset] = 0 // PNG Filter None
      for (let x = 0; x < idxW; x++) {
        indexedFiltered[rowOffset + 1 + x] = x < 8 ? 0 : 1
      }
    }
    const compressedIndexed = zlibSync(indexedFiltered)
    const indexedStreamRef = doc.context.register(
      PDFRawStream.of(
        doc.context.obj({
          Type: PDFName.of("XObject"),
          Subtype: PDFName.of("Image"),
          Width: idxW,
          Height: idxH,
          BitsPerComponent: 8,
          ColorSpace: doc.context.obj([
            PDFName.of("Indexed"),
            PDFName.of("DeviceRGB"),
            1,
            doc.context.flateStream(paletteBytes),
          ]),
          Filter: PDFName.of("FlateDecode"),
          DecodeParms: doc.context.obj({
            Predictor: 12,
            Columns: idxW,
            Colors: 1,
            BitsPerComponent: 8,
          }),
        }),
        compressedIndexed,
      ),
    )
    page3.node.setXObject(PDFName.of("ImIndexed"), indexedStreamRef)

    const pdfBytes = await doc.save()

    // Deduplicated extraction across all pages
    const extracted = await extractEmbeddedPdfImages(pdfBytes, {
      baseName: "catalog.pdf",
      deduplicateShared: true,
    })

    expect(extracted.fallbackPages).toEqual([])
    expect(extracted.images).toHaveLength(3)

    // Verify Item 1: Raw lossless DCTDecode JPEG byte-for-byte match + shared page tracking [1, 3]
    const jpgItem = extracted.images[0]
    expect(jpgItem).toMatchObject({
      pageNumber: 1,
      pages: [1, 3],
      width: 96,
      height: 64,
      format: "jpeg",
      sourceFilter: "DCTDecode",
      losslessDirect: true,
      hasAlpha: false,
    })
    expect(Buffer.compare(Buffer.from(jpgItem.bytes), sourceJpegBuffer)).toBe(0)

    // Verify Item 2: RGBA PNG with preserved alpha channel from SMask
    const pngItem = extracted.images[1]
    expect(pngItem).toMatchObject({
      pageNumber: 2,
      pages: [2],
      width: 80,
      height: 48,
      format: "png",
      hasAlpha: true,
      losslessDirect: false,
    })
    const decodedRgba = await sharp(Buffer.from(pngItem.bytes))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    expect(decodedRgba.info.width).toBe(80)
    expect(decodedRgba.info.height).toBe(48)
    // Left half pixel (x=5, y=10) alpha === 0; right half pixel (x=60, y=10) alpha === 255 & RGB === (24,180,120)
    expect(decodedRgba.data[(10 * 80 + 5) * 4 + 3]).toBe(0)
    const opaqueOffset = (10 * 80 + 60) * 4
    expect([
      decodedRgba.data[opaqueOffset],
      decodedRgba.data[opaqueOffset + 1],
      decodedRgba.data[opaqueOffset + 2],
      decodedRgba.data[opaqueOffset + 3],
    ]).toEqual([24, 180, 120, 255])

    // Verify Item 3: Indexed palette image decoded accurately
    const indexedItem = extracted.images[2]
    expect(indexedItem).toMatchObject({
      pageNumber: 3,
      width: 16,
      height: 16,
      format: "png",
      hasAlpha: false,
    })
    const decodedIndexed = await sharp(Buffer.from(indexedItem.bytes))
      .raw()
      .toBuffer({ resolveWithObject: true })
    expect(Array.from(decodedIndexed.data.subarray(0, 3))).toEqual([220, 30, 50])
    expect(Array.from(decodedIndexed.data.subarray(8 * 3, 8 * 3 + 3))).toEqual([30, 90, 230])

    // Without deduplication, shared JPEG appears twice (4 total items)
    const nonDedup = await extractEmbeddedPdfImages(pdfBytes, { deduplicateShared: false })
    expect(nonDedup.images).toHaveLength(4)
  })

  it("handles 0-image PDFs gracefully and packages sample PDF extractions into a valid fflate ZIP", async () => {
    const textOnlyDoc = await PDFDocument.create()
    const font = await textOnlyDoc.embedFont(StandardFonts.Helvetica)
    const p = textOnlyDoc.addPage([400, 300])
    p.drawText("Vector text only, zero embedded XObject images", { x: 24, y: 150, size: 12, font })
    const zeroResult = await extractEmbeddedPdfImages(await textOnlyDoc.save())
    expect(zeroResult.images).toEqual([])
    expect(zeroResult.pageCount).toBe(1)

    // Built-in sample PDF round-trip + fflate ZIP verification
    const sampleBytes = await createPdfToImageSample()
    const sampleInfo = await inspectPdfDocument(sampleBytes, "sample.pdf")
    expect(sampleInfo.pageCount).toBe(3)
    expect(sampleInfo.totalEmbeddedImageRefs).toBe(2)

    const sampleExtract = await extractEmbeddedPdfImages(sampleBytes, { baseName: "sample.pdf" })
    expect(sampleExtract.images).toHaveLength(2)

    const files = sampleExtract.images.map(
      (img) => new File([img.bytes], img.fileName, { type: img.mimeType }),
    )
    const zipFile = await createImagesZipFile(files, "sample_extracted")
    expect(zipFile.name).toBe("sample_extracted.zip")

    const zipArchive = inspectZip(new Uint8Array(await zipFile.arrayBuffer()))
    expect(zipArchive.entries.map((e) => e.name)).toEqual(
      sampleExtract.images.map((img) => img.fileName),
    )
  })

  it("isolates fallback XObjects on mixed pages without duplicating normal DCTDecode/Flate images and enforces fallback limits", async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([600, 400])

    // 1. Normal DCTDecode RGB JPEG (must be extracted once as raw lossless bytes)
    const normalRgb = new Uint8Array(32 * 24 * 3)
    for (let i = 0; i < normalRgb.length; i++) normalRgb[i] = (i * 17) & 0xff
    const normalJpegBuf = await sharp(normalRgb, {
      raw: { width: 32, height: 24, channels: 3 },
    })
      .jpeg({ quality: 92 })
      .toBuffer()
    const normalJpeg = await doc.embedJpg(normalJpegBuf)
    page.drawImage(normalJpeg, { x: 20, y: 200, width: 64, height: 48 })

    // 2. PPT/Word-style DCTDecode + SMask transparent image (must go to fallbackTargets, NOT raw JPEG)
    const smaskAlpha = zlibSync(new Uint8Array(32 * 24).fill(180))
    const smaskRef = doc.context.register(
      PDFRawStream.of(
        doc.context.obj({
          Type: PDFName.of("XObject"),
          Subtype: PDFName.of("Image"),
          Width: 32,
          Height: 24,
          BitsPerComponent: 8,
          ColorSpace: PDFName.of("DeviceGray"),
          Filter: PDFName.of("FlateDecode"),
        }),
        smaskAlpha,
      ),
    )
    const maskedJpegRef = doc.context.register(
      PDFRawStream.of(
        doc.context.obj({
          Type: PDFName.of("XObject"),
          Subtype: PDFName.of("Image"),
          Width: 32,
          Height: 24,
          BitsPerComponent: 8,
          ColorSpace: PDFName.of("DeviceRGB"),
          Filter: PDFName.of("DCTDecode"),
          SMask: smaskRef,
        }),
        new Uint8Array(normalJpegBuf),
      ),
    )
    page.node.setXObject(PDFName.of("ImMaskedJpg"), maskedJpegRef)

    // 3. DCTDecode with /Indexed palette ColorSpace (must NOT bypass palette mapping via raw JPEG dump)
    const grayRaw = new Uint8Array(16 * 16).fill(1)
    const grayJpegBuf = await sharp(grayRaw, {
      raw: { width: 16, height: 16, channels: 1 },
    })
      .jpeg({ quality: 90 })
      .toBuffer()
    const indexedJpegRef = doc.context.register(
      PDFRawStream.of(
        doc.context.obj({
          Type: PDFName.of("XObject"),
          Subtype: PDFName.of("Image"),
          Width: 16,
          Height: 16,
          BitsPerComponent: 8,
          ColorSpace: doc.context.obj([
            PDFName.of("Indexed"),
            PDFName.of("DeviceRGB"),
            1,
            doc.context.flateStream(new Uint8Array([10, 20, 30, 240, 120, 40])),
          ]),
          Filter: PDFName.of("DCTDecode"),
        }),
        new Uint8Array(grayJpegBuf),
      ),
    )
    page.node.setXObject(PDFName.of("ImIndexedJpg"), indexedJpegRef)

    // 4. Normal FlateDecode RGB raster image on the same mixed page
    const flatePixels = new Uint8Array(12 * 12 * 3).fill(95)
    const flateRef = doc.context.register(
      PDFRawStream.of(
        doc.context.obj({
          Type: PDFName.of("XObject"),
          Subtype: PDFName.of("Image"),
          Width: 12,
          Height: 12,
          BitsPerComponent: 8,
          ColorSpace: PDFName.of("DeviceRGB"),
          Filter: PDFName.of("FlateDecode"),
        }),
        zlibSync(flatePixels),
      ),
    )
    page.node.setXObject(PDFName.of("ImFlateRgb"), flateRef)

    const mixedPdfBytes = new Uint8Array(await doc.save())
    const pureResult = await extractEmbeddedPdfImages(mixedPdfBytes, {
      baseName: "mixed-slide.pdf",
    })

    // Pure-TS pass extracts ONLY the normal JPEG (raw bytes) and normal Flate RGB (PNG)
    expect(pureResult.images).toHaveLength(2)
    expect(pureResult.images[0]).toMatchObject({
      slotIndex: 0,
      format: "jpeg",
      losslessDirect: true,
      width: 32,
      height: 24,
    })
    expect(Buffer.compare(Buffer.from(pureResult.images[0].bytes), normalJpegBuf)).toBe(0)
    expect(pureResult.images[1]).toMatchObject({
      slotIndex: 3,
      resourceName: "ImFlateRgb",
      format: "png",
      losslessDirect: false,
      width: 12,
      height: 12,
    })

    // Fallback targets contain ONLY the 2 special XObjects (SMask JPEG + Indexed JPEG)
    expect(pureResult.fallbackTargets.map((t) => ({
      slotIndex: t.slotIndex,
      fallbackPageNumber: t.fallbackPageNumber,
      resourceName: t.resourceName,
    }))).toEqual([
      { slotIndex: 1, fallbackPageNumber: 1, resourceName: "ImMaskedJpg" },
      { slotIndex: 2, fallbackPageNumber: 2, resourceName: "ImIndexedJpg" },
    ])
    expect(pureResult.fallbackPdfBytes).toBeDefined()

    // Synthetic fallback PDF contains ONLY 2 isolated pages and 2 XObject images (never the normal images!)
    const fallbackInspection = await inspectPdfDocument(
      pureResult.fallbackPdfBytes!,
      "fallback.pdf",
    )
    expect(fallbackInspection.pageCount).toBe(2)
    expect(fallbackInspection.totalEmbeddedImageRefs).toBe(2)

    // Verify end-to-end client merge & fallback budget enforcement
    const prevDoc = (globalThis as { document?: unknown }).document
    ;(globalThis as { document?: unknown }).document = {
      createElement: (tag: string) => {
        if (tag !== "canvas") return {}
        let cw = 1
        let ch = 1
        return {
          get width() {
            return cw
          },
          set width(v: number) {
            cw = v
          },
          get height() {
            return ch
          },
          set height(v: number) {
            ch = v
          },
          getContext: () => ({
            clearRect: () => {},
            getImageData: (_x: number, _y: number, w: number, h: number) => {
              const data = new Uint8ClampedArray(w * h * 4)
              for (let p = 0; p < w * h; p++) {
                data[p * 4] = 240
                data[p * 4 + 1] = 120
                data[p * 4 + 2] = 40
                // Page 1 (ImMaskedJpg, 32x24) has translucent alpha; Page 2 (ImIndexedJpg, 16x16) is opaque
                data[p * 4 + 3] = w === 32 ? 180 : 255
              }
              return { data, width: w, height: h }
            },
          }),
        }
      },
    }

    pdfjsMocks.loadPdfJs.mockResolvedValue({
      version: "test",
      OPS: { paintImageXObject: 85, paintInlineImageXObject: 86 },
      PDFWorker: {
        create: () => ({ destroy: () => {} }),
      },
      getDocument: ({ data }: { data: Uint8Array }) => ({
        onPassword: null,
        destroy: async () => {},
        promise: (async () => {
          const loaded = await inspectPdfDocument(data, "synthetic-fallback.pdf")
          return {
            numPages: loaded.pageCount,
            getPage: async (pageNo: number) => {
              const geo = loaded.pages[pageNo - 1]
              return {
                getViewport: ({ scale }: { scale: number }) => ({
                  width: geo.widthPt * scale,
                  height: geo.heightPt * scale,
                }),
                render: () => ({ promise: Promise.resolve() }),
                getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
                cleanup: () => {},
              }
            },
          }
        })(),
      }),
    })

    try {
      const mixedFile = new File([mixedPdfBytes], "mixed-slide.pdf", {
        type: "application/pdf",
      })
      const merged = await extractImagesFromPdfFile(mixedFile)

      // Exactly 4 images (zero duplicates!), ordered by original slotIndex 0..3
      expect(merged.items).toHaveLength(4)
      expect(merged.items.map((i) => ({
        index: i.index,
        format: i.format,
        losslessDirect: i.losslessDirect,
        hasAlpha: i.hasAlpha,
        fileName: i.fileName,
      }))).toEqual([
        {
          index: 1,
          format: "jpeg",
          losslessDirect: true,
          hasAlpha: false,
          fileName: "mixed-slide_p001_img001.jpg",
        },
        {
          index: 2,
          format: "png",
          losslessDirect: false,
          hasAlpha: true,
          fileName: "mixed-slide_p001_img002.png",
        },
        {
          index: 3,
          format: "png",
          losslessDirect: false,
          hasAlpha: false,
          fileName: "mixed-slide_p001_img003.png",
        },
        {
          index: 4,
          format: "png",
          losslessDirect: false,
          hasAlpha: false,
          fileName: "mixed-slide_p001_img004.png",
        },
      ])
      expect(
        Buffer.compare(Buffer.from(await merged.items[0].file.arrayBuffer()), normalJpegBuf),
      ).toBe(0)

      // Enforce maxExtractedImages inside fallback loop
      const origMaxImages = PDF_TO_IMAGE_LIMITS.maxExtractedImages
      try {
        Object.defineProperty(PDF_TO_IMAGE_LIMITS, "maxExtractedImages", {
          configurable: true,
          value: 4,
        })
        pdfjsMocks.loadPdfJs.mockImplementationOnce(async () => {
          // Simulate limit reached mid-fallback
          Object.defineProperty(PDF_TO_IMAGE_LIMITS, "maxExtractedImages", {
            configurable: true,
            value: 3,
          })
          return {
            version: "test",
            OPS: { paintImageXObject: 85, paintInlineImageXObject: 86 },
            PDFWorker: { create: () => ({ destroy: () => {} }) },
            getDocument: () => ({
              onPassword: null,
              destroy: async () => {},
              promise: Promise.resolve({
                getPage: async () => ({
                  getViewport: () => ({ width: 16, height: 16 }),
                  render: () => ({ promise: Promise.resolve() }),
                  cleanup: () => {},
                }),
              }),
            }),
          }
        })
        await expect(extractImagesFromPdfFile(mixedFile)).rejects.toMatchObject({
          code: "embeddedImageLimit",
        })
      } finally {
        Object.defineProperty(PDF_TO_IMAGE_LIMITS, "maxExtractedImages", {
          configurable: true,
          value: origMaxImages,
        })
      }

      // Enforce outputBytes budget immediately inside fallback loop
      const origOutputBytes = PDF_TO_IMAGE_LIMITS.outputBytes
      pdfjsMocks.loadPdfJs.mockImplementationOnce(async () => {
        Object.defineProperty(PDF_TO_IMAGE_LIMITS, "outputBytes", {
          configurable: true,
          value: normalJpegBuf.byteLength + 120,
        })
        return {
          version: "test",
          OPS: { paintImageXObject: 85, paintInlineImageXObject: 86 },
          PDFWorker: { create: () => ({ destroy: () => {} }) },
          getDocument: () => ({
            onPassword: null,
            destroy: async () => {},
            promise: Promise.resolve({
              getPage: async () => ({
                getViewport: () => ({ width: 32, height: 24 }),
                render: () => ({ promise: Promise.resolve() }),
                cleanup: () => {},
              }),
            }),
          }),
        }
      })
      try {
        await expect(extractImagesFromPdfFile(mixedFile)).rejects.toMatchObject({
          code: "outputTooLarge",
        })
      } finally {
        Object.defineProperty(PDF_TO_IMAGE_LIMITS, "outputBytes", {
          configurable: true,
          value: origOutputBytes,
        })
      }
    } finally {
      pdfjsMocks.loadPdfJs.mockReset()
      ;(globalThis as { document?: unknown }).document = prevDoc
    }
  })

  it("exposes PdfToImageError instance cleanly for downstream UI handlers", () => {
    const err = new PdfToImageError("longImageDimensionLimit", "4000x20000")
    expect(err).toBeInstanceOf(Error)
    expect(err.code).toBe("longImageDimensionLimit")
    expect(err.detail).toBe("4000x20000")
  })
})
