import exifr from "exifr"
import { zlibSync } from "fflate"
import sharp from "sharp"
import { describe, expect, it } from "vitest"

import { crc32 } from "./compression-files"
import {
  checkBatchImageQueueBudget,
  checkSingleImageDimensions,
  computeAnchorWatermarkPlacement,
  computeTiledWatermarkPlacements,
  dataUrlToImageFile,
  DEFAULT_BATCH_LOGO_OPTIONS,
  extractSensitiveSummary,
  extractXmpSummaryTags,
  ImageWatermarkError,
  injectSampleMetadataIntoJpeg,
  inspectBinaryContainerMetadata,
  stripImageMetadataLossless,
  validateBatchLogoOptions,
  validateIdWatermarkOptions,
} from "./image-watermark-tools"

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length, false)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false)
  return out
}

function makeWebpChunk(tag: string, payload: Uint8Array): Uint8Array {
  const pad = payload.length % 2
  const out = new Uint8Array(8 + payload.length + pad)
  const view = new DataView(out.buffer)
  for (let i = 0; i < 4; i++) out[i] = tag.charCodeAt(i)
  view.setUint32(4, payload.length, true)
  out.set(payload, 8)
  return out
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, p) => sum + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}

describe("image-watermark-tools lossless JPEG stripping", () => {
  it("strips APP1 EXIF/GPS/XMP, APP13 IPTC, and COM while keeping ICC and raw pixels 100% lossless", async () => {
    const cleanJpeg = new Uint8Array(
      await sharp({
        create: { width: 32, height: 24, channels: 3, background: { r: 64, g: 112, b: 46 } },
      })
        .jpeg({ quality: 92 })
        .toBuffer(),
    )

    // Inject real APP1 EXIF (Camera+GPS+Time+Software), APP1 XMP, APP2 ICC, and COM
    const withExifXmpIcc = injectSampleMetadataIntoJpeg(cleanJpeg)
    // Also inject a valid APP13 IPTC/Photoshop 8BIM segment right after SOI
    const iptcRecord = new Uint8Array([0x1c, 0x02, 0x50, 0x00, 0x03, 0x42, 0x6f, 0x62]) // Dataset 2:80 Byline="Bob"
    const app13Header = new TextEncoder().encode("Photoshop 3.0\x008BIM")
    const iptcPayload = concatBytes([
      app13Header,
      new Uint8Array([0x04, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, iptcRecord.length]),
      iptcRecord,
    ])
    const app13Seg = new Uint8Array(4 + iptcPayload.length)
    app13Seg[0] = 0xff
    app13Seg[1] = 0xed
    app13Seg[2] = ((2 + iptcPayload.length) >>> 8) & 0xff
    app13Seg[3] = (2 + iptcPayload.length) & 0xff
    app13Seg.set(iptcPayload, 4)

    const infectedJpeg = concatBytes([
      withExifXmpIcc.subarray(0, 2),
      app13Seg,
      withExifXmpIcc.subarray(2),
    ])

    // Before: exifr detects Make, Model, Software, Artist, DateTimeOriginal, GPS coordinates
    const beforeExif = (await exifr.parse(infectedJpeg, {
      tiff: true,
      xmp: true,
      iptc: true,
      jfif: false,
      ihdr: false,
      icc: false,
    })) as Record<string, unknown>
    expect(beforeExif).toBeDefined()
    expect(beforeExif.Make).toBe("DemoCam")
    expect(beforeExif.Model).toBe("Studio Pro X1")
    expect(beforeExif.Software).toBe("Demo Camera App 4.2")
    expect(beforeExif.Byline).toBe("Bob")
    expect(beforeExif.latitude).toBeCloseTo(39.9042, 3)
    expect(beforeExif.longitude).toBeCloseTo(116.4074, 3)

    // Strip with ICC preserved (default)
    const strippedKeepIcc = stripImageMetadataLossless(infectedJpeg, {
      preserveIccProfile: true,
      preservePhysicalResolution: true,
    })
    expect(strippedKeepIcc.format).toBe("jpeg")
    expect(strippedKeepIcc.imageStreamIntact).toBe(true)
    expect(strippedKeepIcc.preservedIcc).toBe(true)
    expect(strippedKeepIcc.bytesRemoved).toBeGreaterThan(200)
    expect(strippedKeepIcc.removedSegments).toEqual(
      expect.arrayContaining(["APP13 (IPTC/Photoshop)", "APP1 (EXIF)", "APP1 (XMP)", "COM (Comment)"]),
    )
    expect(strippedKeepIcc.keptSegments).toContain("APP2 (ICC Profile)")

    // After: exifr finds ZERO EXIF/GPS/XMP/IPTC fields
    const afterPrivacyExif = await exifr.parse(strippedKeepIcc.bytes, {
      tiff: true,
      xmp: true,
      iptc: true,
      jfif: false,
      ihdr: false,
      icc: false,
    })
    expect(afterPrivacyExif).toBeUndefined()

    // ICC Profile is still present when preserveIccProfile is true
    const afterInspect = inspectBinaryContainerMetadata(strippedKeepIcc.bytes)
    expect(afterInspect.hasIccProfile).toBe(true)
    expect(afterInspect.hasExif).toBe(false)
    expect(afterInspect.hasXmp).toBe(false)

    // Verify 100% identical decoded RGB pixels (zero re-encoding loss)
    const origPixels = await sharp(infectedJpeg).raw().toBuffer()
    const strippedPixels = await sharp(strippedKeepIcc.bytes).raw().toBuffer()
    expect(Buffer.compare(origPixels, strippedPixels)).toBe(0)

    // Now strip with preserveIccProfile: false
    const strippedNoIcc = stripImageMetadataLossless(infectedJpeg, {
      preserveIccProfile: false,
      preservePhysicalResolution: true,
    })
    expect(strippedNoIcc.preservedIcc).toBe(false)
    expect(strippedNoIcc.removedSegments).toContain("APP2 (ICC Profile)")
    expect(inspectBinaryContainerMetadata(strippedNoIcc.bytes).hasIccProfile).toBe(false)
    expect(await exifr.parse(strippedNoIcc.bytes, true)).toBeUndefined()
  })

  it("handles progressive multi-scan JPEGs and 0xFF00 / RSTn markers inside SOS entropy scans", async () => {
    const progressive = new Uint8Array(
      await sharp({
        create: { width: 64, height: 48, channels: 3, background: { r: 190, g: 80, b: 30 } },
      })
        .jpeg({ quality: 88, progressive: true })
        .toBuffer(),
    )
    const withExif = injectSampleMetadataIntoJpeg(progressive)
    const stripped = stripImageMetadataLossless(withExif)

    expect(stripped.imageStreamIntact).toBe(true)
    expect(await exifr.parse(stripped.bytes, { tiff: true, xmp: true, iptc: true, icc: false })).toBeUndefined()

    const origPixels = await sharp(withExif).raw().toBuffer()
    const outPixels = await sharp(stripped.bytes).raw().toBuffer()
    expect(Buffer.compare(origPixels, outPixels)).toBe(0)

    // Construct a synthetic SOS scan containing literal 0xFF 0x00 stuffing and 0xFF 0xD0 (RST0)
    // and verify the SOS scan payload is never truncated early
    const sosIdx = withExif.findIndex((b, idx) => b === 0xff && withExif[idx + 1] === 0xda)
    expect(sosIdx).toBeGreaterThan(2)
    // Inject a benign 0xFF 0x00 stuffed byte pattern or verify stuffed bytes already in scan remain untouched
    const beforeInspection = inspectBinaryContainerMetadata(withExif)
    expect(beforeInspection.segments.filter((s) => s.id === "SOS").length).toBeGreaterThan(1)

    // Also test a baseline JPEG whose SOS scan contains stuffed 0xFF 0x00 and RST0 (0xFF 0xD0)
    // and ensure our scanner does not split or strip bytes inside the scan stream
    const baseJpeg = new Uint8Array(
      await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 10, g: 20, b: 30 } } })
        .jpeg()
        .toBuffer(),
    )
    const eoiIndex = baseJpeg.length - 2
    expect(baseJpeg[eoiIndex]).toBe(0xff)
    expect(baseJpeg[eoiIndex + 1]).toBe(0xd9)
    const scanWithFf00Rst0 = concatBytes([
      baseJpeg.subarray(0, eoiIndex),
      new Uint8Array([0xff, 0x00, 0x12, 0xff, 0xd0, 0x34]),
      baseJpeg.subarray(eoiIndex),
    ])
    const withExifScan = injectSampleMetadataIntoJpeg(scanWithFf00Rst0)
    const strippedScan = stripImageMetadataLossless(withExifScan, { preserveIccProfile: false })
    expect(strippedScan.imageStreamIntact).toBe(true)
    expect(strippedScan.bytes).toEqual(scanWithFf00Rst0)
  })
})

describe("image-watermark-tools lossless PNG stripping", () => {
  it("strips eXIf, tEXt, zTXt, iTXt (XMP), tIME while preserving IDAT, CRC32, and optional iCCP/pHYs", async () => {
    const basePng = new Uint8Array(
      await sharp({
        create: { width: 24, height: 24, channels: 4, background: { r: 20, g: 140, b: 210, alpha: 0.85 } },
      })
        .png()
        .toBuffer(),
    )
    const iendOffset = basePng.length - 12

    const textChunk = makePngChunk("tEXt", new TextEncoder().encode("Comment\0Private GPS 39.9,116.4"))
    const ztxtPayload = concatBytes([
      new TextEncoder().encode("Software\0"),
      new Uint8Array([0]),
      zlibSync(new TextEncoder().encode("Secret Photo Editor 9.0")),
    ])
    const ztxtChunk = makePngChunk("zTXt", ztxtPayload)
    const xmpXml =
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator><rdf:Seq><rdf:li>Alice</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>'
    const itxtChunk = makePngChunk(
      "iTXt",
      concatBytes([
        new TextEncoder().encode("XML:com.adobe.xmp\0\0\0\0\0"),
        new TextEncoder().encode(xmpXml),
      ]),
    )
    const timeChunk = makePngChunk("tIME", new Uint8Array([0x07, 0xea, 11, 14, 10, 30, 0]))
    const physChunk = makePngChunk("pHYs", new Uint8Array([0, 0, 0x0b, 0x13, 0, 0, 0x0b, 0x13, 1]))
    // Minimal synthetic TIFF inside eXIf chunk
    const exifChunk = makePngChunk(
      "eXIf",
      new Uint8Array([
        0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
        0x01, 0x00, 0x0f, 0x01, 0x02, 0x00, 0x04, 0x00, 0x00, 0x00,
        0x43, 0x61, 0x6d, 0x00, // "Cam\0" inline
        0x00, 0x00, 0x00, 0x00,
      ]),
    )
    const iccRaw = new Uint8Array(132)
    iccRaw[3] = 132
    iccRaw.set([0x61, 0x63, 0x73, 0x70], 36)
    for (let i = 40; i < 132; i++) iccRaw[i] = (i * 37) & 0xff
    const iccpChunk = makePngChunk(
      "iCCP",
      concatBytes([
        new TextEncoder().encode("sRGB\0"),
        new Uint8Array([0]),
        zlibSync(iccRaw),
      ]),
    )

    const dirtyPng = concatBytes([
      basePng.subarray(0, iendOffset),
      iccpChunk,
      physChunk,
      exifChunk,
      textChunk,
      ztxtChunk,
      itxtChunk,
      timeChunk,
      basePng.subarray(iendOffset),
    ])

    const beforeExif = (await exifr.parse(dirtyPng, {
      tiff: true,
      xmp: true,
      iptc: true,
      jfif: false,
      ihdr: false,
      icc: false,
    })) as Record<string, unknown>
    expect(beforeExif).toBeDefined()
    expect(beforeExif.Make).toBe("Cam")
    expect(beforeExif.creator).toBe("Alice")

    const beforeMeta = inspectBinaryContainerMetadata(dirtyPng)
    expect(beforeMeta.pngTextEntries.map((e) => e.chunk)).toEqual(["tEXt", "zTXt", "iTXt"])
    expect(beforeMeta.hasIccProfile).toBe(true)
    expect(beforeMeta.hasPhysicalInfo).toBe(true)

    // Strip preserving ICC and pHYs
    const cleaned = stripImageMetadataLossless(dirtyPng, {
      preserveIccProfile: true,
      preservePhysicalResolution: true,
    })
    expect(cleaned.format).toBe("png")
    expect(cleaned.imageStreamIntact).toBe(true)
    expect(cleaned.preservedIcc).toBe(true)
    expect(cleaned.preservedPhysical).toBe(true)
    expect(cleaned.removedSegments).toEqual(
      expect.arrayContaining(["eXIf", "tEXt", "zTXt", "iTXt", "tIME"]),
    )

    const afterExif = await exifr.parse(cleaned.bytes, {
      tiff: true,
      xmp: true,
      iptc: true,
      jfif: false,
      ihdr: false,
      icc: false,
    })
    expect(afterExif).toBeUndefined()

    const afterMeta = inspectBinaryContainerMetadata(cleaned.bytes)
    expect(afterMeta.pngTextEntries).toHaveLength(0)
    expect(afterMeta.hasExif).toBe(false)
    expect(afterMeta.hasXmp).toBe(false)
    expect(afterMeta.hasIccProfile).toBe(true)
    expect(afterMeta.hasPhysicalInfo).toBe(true)

    const origRaw = await sharp(dirtyPng).raw().toBuffer()
    const cleanRaw = await sharp(cleaned.bytes).raw().toBuffer()
    expect(Buffer.compare(origRaw, cleanRaw)).toBe(0)

    // Strip everything including iCCP and pHYs
    const fullyStripped = stripImageMetadataLossless(dirtyPng, {
      preserveIccProfile: false,
      preservePhysicalResolution: false,
    })
    const fullyMeta = inspectBinaryContainerMetadata(fullyStripped.bytes)
    expect(fullyMeta.hasIccProfile).toBe(false)
    expect(fullyMeta.hasPhysicalInfo).toBe(false)
  })
})

describe("image-watermark-tools lossless WebP RIFF stripping", () => {
  it("strips EXIF & XMP chunks (including odd-length alignment), updates VP8X flags & RIFF size, and preserves pixels/ICC", async () => {
    const baseWebp = new Uint8Array(
      await sharp({
        create: { width: 20, height: 20, channels: 4, background: { r: 220, g: 50, b: 90, alpha: 0.7 } },
      })
        .webp()
        .withMetadata({ exif: { IFD0: { Make: "Sony", Model: "A7C2" } } })
        .toBuffer(),
    )

    // Append an odd-length XMP chunk (205 bytes) and turn on VP8X XMP bit (0x04)
    const xmpBytes = new TextEncoder().encode(
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Bob</dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>',
    )
    // Make sure xmpBytes length is odd to test padding!
    const oddXmp = xmpBytes.length % 2 === 1 ? xmpBytes : concatBytes([xmpBytes, new Uint8Array([0x20])])
    expect(oddXmp.length % 2).toBe(1)

    const xmpChunk = makeWebpChunk("XMP ", oddXmp)
    const dirtyWebp = concatBytes([baseWebp, xmpChunk])
    // Update RIFF header size and VP8X XMP bit (0x04)
    const dirtyView = new DataView(dirtyWebp.buffer)
    dirtyView.setUint32(4, dirtyWebp.length - 8, true)
    // VP8X starts at offset 12, flags at 20
    dirtyWebp[20] |= 0x04
    const initialFlags = dirtyWebp[20]
    expect(initialFlags & 0x08).toBe(0x08) // EXIF bit
    expect(initialFlags & 0x04).toBe(0x04) // XMP bit
    expect(initialFlags & 0x10).toBe(0x10) // ALPH bit
    expect(initialFlags & 0x20).toBe(0x20) // ICCP bit

    const beforeInspect = inspectBinaryContainerMetadata(dirtyWebp)
    expect(beforeInspect.hasExif).toBe(true)
    expect(beforeInspect.hasXmp).toBe(true)
    expect(beforeInspect.webpExifPayload).toBeDefined()
    const webpExifBefore = (await exifr.parse(beforeInspect.webpExifPayload!, {
      tiff: true,
    })) as Record<string, unknown>
    expect(webpExifBefore.Make).toBe("Sony")

    // Strip keeping ICC
    const stripped = stripImageMetadataLossless(dirtyWebp, {
      preserveIccProfile: true,
      preservePhysicalResolution: true,
    })
    expect(stripped.format).toBe("webp")
    expect(stripped.imageStreamIntact).toBe(true)
    expect(stripped.preservedIcc).toBe(true)
    expect(stripped.removedSegments).toEqual(expect.arrayContaining(["EXIF", "XMP"]))

    // Verify RIFF size matches actual byte length - 8
    const outView = new DataView(stripped.bytes.buffer)
    expect(outView.getUint32(4, true)).toBe(stripped.bytes.length - 8)

    // Verify VP8X cleared EXIF (0x08) and XMP (0x04), kept ALPH (0x10) and ICCP (0x20)
    const newFlags = stripped.bytes[20]
    expect(newFlags & 0x08).toBe(0)
    expect(newFlags & 0x04).toBe(0)
    expect(newFlags & 0x10).toBe(0x10)
    expect(newFlags & 0x20).toBe(0x20)

    const afterInspect = inspectBinaryContainerMetadata(stripped.bytes)
    expect(afterInspect.hasExif).toBe(false)
    expect(afterInspect.hasXmp).toBe(false)
    expect(afterInspect.hasIccProfile).toBe(true)

    // Verify sharp decodes cleanly to identical RGBA pixels
    const origRaw = await sharp(dirtyWebp).raw().toBuffer()
    const cleanRaw = await sharp(stripped.bytes).raw().toBuffer()
    expect(Buffer.compare(origRaw, cleanRaw)).toBe(0)

    // Strip with preserveIccProfile: false clears 0x20 as well
    const strippedNoIcc = stripImageMetadataLossless(dirtyWebp, {
      preserveIccProfile: false,
      preservePhysicalResolution: true,
    })
    expect(strippedNoIcc.bytes[20] & 0x20).toBe(0)
    expect(inspectBinaryContainerMetadata(strippedNoIcc.bytes).hasIccProfile).toBe(false)
  })

  it("extracts compact RDF attribute-style XMP tags and enforces RFC 9649 WebP chunk order (VP8X -> ICCP -> ALPH -> VP8)", async () => {
    const baseWebp = new Uint8Array(
      await sharp({
        create: { width: 16, height: 16, channels: 4, background: { r: 30, g: 180, b: 120, alpha: 0.5 } },
      })
        .webp()
        .withMetadata({ exif: { IFD0: { Make: "Canon" } } })
        .toBuffer(),
    )

    // Extract chunks and deliberately reorder ALPH/VP8 before ICCP to verify RFC 9649 canonicalization
    const rawChunks: Record<string, Uint8Array> = {}
    for (let p = 12; p + 8 <= baseWebp.length;) {
      const tag = String.fromCharCode(...baseWebp.subarray(p, p + 4))
      const len = new DataView(baseWebp.buffer, baseWebp.byteOffset).getUint32(p + 4, true)
      rawChunks[tag] = baseWebp.subarray(p + 8, p + 8 + len)
      p += 8 + len + (len % 2)
    }

    const attrXmpXml =
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
      '<rdf:Description tiff:Make="Canon" xmp:CreatorTool="Lightroom 13.0" exif:GPSLatitude="39,54.25N" exif:GPSLongitude="116,24.44E" dc:creator="Studio" />' +
      "</rdf:RDF></x:xmpmeta>"
    const parsedXmp = extractXmpSummaryTags(attrXmpXml)
    expect(parsedXmp).toMatchObject({
      Make: "Canon",
      CreatorTool: "Lightroom 13.0",
      GPSLatitude: "39,54.25N",
      GPSLongitude: "116,24.44E",
      Creator: "Studio",
    })

    const vp8xBuf = new Uint8Array(rawChunks["VP8X"])
    vp8xBuf[0] |= 0x04 // XMP bit
    const reorderedChunks = [
      makeWebpChunk("VP8X", vp8xBuf),
      makeWebpChunk("ALPH", rawChunks["ALPH"]),
      makeWebpChunk("VP8 ", rawChunks["VP8 "]),
      makeWebpChunk("ICCP", rawChunks["ICCP"]),
      makeWebpChunk("XMP ", new TextEncoder().encode(attrXmpXml)),
    ]
    const outOfOrderWebp = concatBytes([
      new TextEncoder().encode("RIFF\0\0\0\0WEBP"),
      ...reorderedChunks,
    ])
    new DataView(outOfOrderWebp.buffer).setUint32(4, outOfOrderWebp.length - 8, true)

    const beforeInspect = inspectBinaryContainerMetadata(outOfOrderWebp)
    const beforeAudit = extractSensitiveSummary(null, beforeInspect)
    expect(beforeAudit.privacyFieldCount).toBeGreaterThanOrEqual(5)
    expect(beforeAudit.hasGps).toBe(true)

    const stripped = stripImageMetadataLossless(outOfOrderWebp, { preserveIccProfile: true })
    expect(stripped.keptSegments).toEqual(["VP8X", "ICCP", "ALPH", "VP8"])

    const decoded = await sharp(stripped.bytes).raw().toBuffer()
    expect(decoded.length).toBe(16 * 16 * 4)
  })
})

describe("image-watermark-tools malformed input rejection", () => {
  it("rejects truncated, bad-CRC, empty, and non-image inputs with structured ImageWatermarkError", async () => {
    expect(() => stripImageMetadataLossless(new Uint8Array(0))).toThrowError(ImageWatermarkError)
    expect(() => stripImageMetadataLossless(new TextEncoder().encode("not an image"))).toThrowError(
      /unsupportedFormat/,
    )

    // Truncated JPEG
    const jpeg = new Uint8Array(
      await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } } })
        .jpeg()
        .toBuffer(),
    )
    expect(() => stripImageMetadataLossless(jpeg.subarray(0, jpeg.length - 10))).toThrowError(
      /corruptImage/,
    )

    // PNG with corrupted CRC32
    const png = new Uint8Array(
      await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 1 } } })
        .png()
        .toBuffer(),
    )
    const corruptedPng = new Uint8Array(png)
    corruptedPng[corruptedPng.length - 15] ^= 0xff
    expect(() => stripImageMetadataLossless(corruptedPng)).toThrowError(/corruptImage/)

    // Truncated WebP RIFF header
    const webp = new Uint8Array(
      await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } } })
        .webp()
        .toBuffer(),
    )
    expect(() => stripImageMetadataLossless(webp.subarray(0, webp.length - 5))).toThrowError(
      /corruptImage/,
    )
  })
})

describe("image-watermark-tools layout math, data URLs, and budgets", () => {
  it("computes staggered tiled placements and deterministic anti-AI micro-jitter within tile limits", () => {
    const plain = computeTiledWatermarkPlacements({
      canvasWidth: 1200,
      canvasHeight: 800,
      itemWidth: 220,
      itemHeight: 40,
      gapX: 100,
      gapY: 80,
      angleDeg: -30,
      stagger: true,
      antiAiNoise: false,
      seed: 42,
    })
    expect(plain.length).toBeGreaterThan(8)
    expect(plain.every((p) => p.angleDeg === -30 && p.scale === 1 && p.opacityMultiplier === 1)).toBe(
      true,
    )
    // Verify alternating dual-color indices
    expect(new Set(plain.map((p) => p.colorIndex))).toEqual(new Set([0, 1]))

    // Deterministic anti-AI jitter produces exact reproducible perturbation
    const jitterA = computeTiledWatermarkPlacements({
      canvasWidth: 1200,
      canvasHeight: 800,
      itemWidth: 220,
      itemHeight: 40,
      gapX: 100,
      gapY: 80,
      angleDeg: -30,
      stagger: true,
      antiAiNoise: true,
      seed: 42,
    })
    const jitterB = computeTiledWatermarkPlacements({
      canvasWidth: 1200,
      canvasHeight: 800,
      itemWidth: 220,
      itemHeight: 40,
      gapX: 100,
      gapY: 80,
      angleDeg: -30,
      stagger: true,
      antiAiNoise: true,
      seed: 42,
    })
    expect(jitterA).toEqual(jitterB)
    expect(jitterA.some((p) => p.angleDeg !== -30)).toBe(true)

    // Bounded by maxTileDraws even with tiny gaps
    const capped = computeTiledWatermarkPlacements({
      canvasWidth: 8000,
      canvasHeight: 8000,
      itemWidth: 10,
      itemHeight: 10,
      gapX: 16,
      gapY: 16,
      angleDeg: 0,
      stagger: false,
      antiAiNoise: false,
    })
    expect(capped.length).toBeLessThanOrEqual(2000)
  })

  it("computes 9-grid anchor coordinates accurately", () => {
    const tl = computeAnchorWatermarkPlacement({
      canvasWidth: 1000,
      canvasHeight: 800,
      itemWidth: 120,
      itemHeight: 60,
      anchor: "top-left",
      marginX: 30,
      marginY: 20,
    })
    expect(tl).toEqual({ x: 30, y: 20, width: 120, height: 60, centerX: 90, centerY: 50 })

    const br = computeAnchorWatermarkPlacement({
      canvasWidth: 1000,
      canvasHeight: 800,
      itemWidth: 120,
      itemHeight: 60,
      anchor: "bottom-right",
      marginX: 30,
      marginY: 20,
    })
    expect(br).toEqual({ x: 850, y: 720, width: 120, height: 60, centerX: 910, centerY: 750 })

    const center = computeAnchorWatermarkPlacement({
      canvasWidth: 1000,
      canvasHeight: 800,
      itemWidth: 120,
      itemHeight: 60,
      anchor: "center",
      marginX: 30,
      marginY: 20,
    })
    expect(center).toEqual({ x: 440, y: 370, width: 120, height: 60, centerX: 500, centerY: 400 })
  })

  it("validates watermark options, data URL decoding, and pixel/batch budgets", () => {
    expect(DEFAULT_BATCH_LOGO_OPTIONS.logoEnabled).toBe(false)
    expect(DEFAULT_BATCH_LOGO_OPTIONS.textEnabled).toBe(true)
    expect(() => validateIdWatermarkOptions({ text: "   " })).toThrowError(/emptyWatermarkText/)
    expect(() => validateIdWatermarkOptions({ text: "a".repeat(201) })).toThrowError(
      /watermarkTextTooLong/,
    )
    expect(() => validateBatchLogoOptions({ logoEnabled: true, textEnabled: false }, false)).toThrowError(
      /missingLogo/,
    )
    expect(() => checkSingleImageDimensions(6000, 5000)).toThrowError(/imageTooLarge/) // 30 MP > 24 MP
    expect(() =>
      checkBatchImageQueueBudget(
        Array.from({ length: 31 }, () => ({ size: 1024, width: 100, height: 100 })),
      ),
    ).toThrowError(/batchFileLimit/)
    expect(() =>
      checkBatchImageQueueBudget(
        Array.from({ length: 10 }, () => ({ size: 1024, width: 5000, height: 4000 })),
      ),
    ).toThrowError(/batchPixelBudget/) // 200 MP > 180 MP

    const pngBase64 =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    const decoded = dataUrlToImageFile(pngBase64, "dot")
    expect(decoded.type).toBe("image/png")
    expect(decoded.name).toBe("dot.png")
    expect(decoded.size).toBeGreaterThan(0)

    const svgDataUrl =
      "data:image/svg+xml;utf8,%3Csvg%20xmlns%3D'http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg'%20width%3D'10'%20height%3D'10'%3E%3C%2Fsvg%3E"
    const decodedSvg = dataUrlToImageFile(svgDataUrl, "badge")
    expect(decodedSvg.type).toBe("image/svg+xml")
    expect(decodedSvg.name).toBe("badge.svg")

    expect(() => dataUrlToImageFile("data:text/plain;base64,SGVsbG8=")).toThrowError(/invalidDataUrl/)
  })
})
