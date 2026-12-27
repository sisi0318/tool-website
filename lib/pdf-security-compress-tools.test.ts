import { createRequire } from "node:module"
import path from "node:path"
import { PDFDocument } from "pdf-lib"
import { describe, expect, it } from "vitest"

import {
  assembleRasterizedPdfBytes,
  buildLockedPdfInspection,
  buildPdfSecurityOutputFileName,
  buildQpdfDecryptArgs,
  buildQpdfEncryptArgs,
  buildQpdfInspectArgs,
  buildQpdfLosslessCompressArgs,
  classifyQpdfFailure,
  computeCompressionStats,
  createSampleSecurityPdfBytes,
  evaluatePasswordStrength,
  generateStrongOwnerPassword,
  hasPdfMagicHeader,
  parsePdfHeaderVersion,
  parsePdfSecurityWorkerError,
  parseQpdfInspectionJson,
  parseQpdfShowEncryptionText,
  PDF_SECURITY_LIMITS,
  PdfSecurityError,
  planRasterCompressionBudget,
  sanitizeQpdfStderr,
  serializePdfSecurityWorkerError,
  stripPdfMetadataBytes,
  unwrapIncomingPdfFile,
  validatePasswordInput,
  validatePdfFile,
  validatePdfFileMagic,
  VIRTUAL_INPUT_PATH,
  VIRTUAL_OUTPUT_PATH,
} from "./pdf-security-compress-tools"
import { en } from "./translations/en"
import { zhPdfSecurityCompress } from "./translations/zh-namespaces/pdfSecurityCompress"

const require = createRequire(import.meta.url)

async function runNodeQpdf(inputBytes: Uint8Array, args: string[]) {
  const createQpdfModule = require("@neslinesli93/qpdf-wasm")
  const wasmPath = require.resolve("@neslinesli93/qpdf-wasm/dist/qpdf.wasm")
  const outChunks: number[] = []
  const errChunks: number[] = []

  const qpdf = await createQpdfModule({
    locateFile: () => path.resolve(wasmPath),
    noInitialRun: true,
    preRun: [
      (mod: {
        FS: {
          init: (
            i: null,
            o: (ch: number | null) => void,
            e: (ch: number | null) => void,
          ) => void
        }
      }) => {
        mod.FS.init(
          null,
          (ch) => {
            if (ch !== null && ch !== undefined) outChunks.push(ch & 0xff)
          },
          (ch) => {
            if (ch !== null && ch !== undefined) errChunks.push(ch & 0xff)
          },
        )
      },
    ],
  })

  try {
    qpdf.FS.mkdir("/work")
  } catch {
    // ignore
  }
  qpdf.FS.writeFile(VIRTUAL_INPUT_PATH, inputBytes)
  let outputBytes: Uint8Array | null = null
  try {
    const exitCode: number = qpdf.callMain(args)
    if (exitCode === 0 || exitCode === 3) {
      try {
        outputBytes = new Uint8Array(qpdf.FS.readFile(VIRTUAL_OUTPUT_PATH))
      } catch {
        outputBytes = null
      }
    }
    const dec = new TextDecoder()
    return {
      exitCode,
      stdout: dec.decode(new Uint8Array(outChunks)),
      stderr: dec.decode(new Uint8Array(errChunks)),
      outputBytes,
    }
  } finally {
    try {
      qpdf.FS.unlink(VIRTUAL_INPUT_PATH)
    } catch {
      // ignore
    }
    try {
      qpdf.FS.unlink(VIRTUAL_OUTPUT_PATH)
    } catch {
      // ignore
    }
  }
}

describe("PDF file validation & magic header checks", () => {
  it("accepts valid PDF MIME and octet-stream/empty MIME with .pdf extension", () => {
    expect(() =>
      validatePdfFile({ name: "report.pdf", size: 1024, type: "application/pdf" }),
    ).not.toThrow()
    expect(() =>
      validatePdfFile({ name: "REPORT.PDF", size: 1024, type: "" }),
    ).not.toThrow()
    expect(() =>
      validatePdfFile({ name: "scan.pdf", size: 1024, type: "application/octet-stream" }),
    ).not.toThrow()
  })

  it("rejects empty files and files exceeding 100 MB", () => {
    expect(() =>
      validatePdfFile({ name: "empty.pdf", size: 0, type: "application/pdf" }),
    ).toThrow(PdfSecurityError)
    try {
      validatePdfFile({
        name: "huge.pdf",
        size: PDF_SECURITY_LIMITS.maxInputBytes + 1,
        type: "application/pdf",
      })
    } catch (err) {
      expect((err as PdfSecurityError).code).toBe("inputTooLarge")
    }
  })

  it("blocks MIME bypass even when filename ends with .pdf", () => {
    for (const badMime of ["text/plain", "image/png", "image/svg+xml", "application/json"]) {
      let caught: PdfSecurityError | null = null
      try {
        validatePdfFile({ name: "spoofed.pdf", size: 512, type: badMime })
      } catch (err) {
        caught = err as PdfSecurityError
      }
      expect(caught?.code).toBe("invalidFileType")
    }
  })

  it("rejects non-.pdf extension when MIME is empty or octet-stream", () => {
    expect(() =>
      validatePdfFile({ name: "document.txt", size: 512, type: "" }),
    ).toThrow(PdfSecurityError)
    expect(() =>
      validatePdfFile({ name: "archive.zip", size: 512, type: "application/octet-stream" }),
    ).toThrow(PdfSecurityError)
  })

  it("verifies %PDF- magic header within first 1024 bytes and parses version", async () => {
    const validBytes = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n")
    expect(hasPdfMagicHeader(validBytes)).toBe(true)
    expect(parsePdfHeaderVersion(validBytes)).toBe("1.7")

    const withJunk = new Uint8Array(32)
    withJunk.fill(0x20)
    withJunk.set(new TextEncoder().encode("%PDF-2.0"), 12)
    expect(hasPdfMagicHeader(withJunk)).toBe(true)
    expect(parsePdfHeaderVersion(withJunk)).toBe("2.0")

    const pastLimit = new Uint8Array(1100)
    pastLimit.set(new TextEncoder().encode("%PDF-1.7"), 1025)
    expect(hasPdfMagicHeader(pastLimit)).toBe(false)

    const validBlob = new Blob([validBytes], { type: "application/pdf" })
    await expect(validatePdfFileMagic(validBlob)).resolves.toEqual({ pdfVersion: "1.7" })

    const fakeBlob = new Blob(["<html>not a pdf</html>"], { type: "application/pdf" })
    await expect(validatePdfFileMagic(fakeBlob)).rejects.toMatchObject({
      code: "invalidPdfHeader",
    })
  })

  it("strictly unwraps incoming transfers without forging .pdf for raw non-PDF blobs", () => {
    const validFile = new File(["%PDF-1.7"], "doc.pdf", { type: "application/pdf" })
    expect(unwrapIncomingPdfFile(validFile)).toBe(validFile)

    const spoofedFile = new File(["hello"], "fake.pdf", { type: "text/plain" })
    expect(unwrapIncomingPdfFile(spoofedFile)).toBeNull()

    const validBlob = new Blob(["%PDF-1.7"], { type: "application/pdf" })
    const unwrapped = unwrapIncomingPdfFile(validBlob)
    expect(unwrapped).toBeInstanceOf(File)
    expect(unwrapped?.type).toBe("application/pdf")

    // Empty MIME or non-PDF MIME raw Blob MUST be rejected
    expect(unwrapIncomingPdfFile(new Blob(["%PDF-1.7"], { type: "" }))).toBeNull()
    expect(unwrapIncomingPdfFile(new Blob(["%PDF-1.7"], { type: "text/plain" }))).toBeNull()
    expect(unwrapIncomingPdfFile(new Blob([], { type: "application/pdf" }))).toBeNull()
    expect(unwrapIncomingPdfFile("plain string")).toBeNull()
  })
})

describe("Safe QPDF argv construction & stderr sanitization", () => {
  it("always uses fixed virtual paths and safely passes dash-prefixed passwords", () => {
    const inspectArgs = buildQpdfInspectArgs("-my-pw")
    expect(inspectArgs).toEqual([
      "--password=-my-pw",
      "--json",
      "--json-key=encrypt",
      "--json-key=pages",
      VIRTUAL_INPUT_PATH,
    ])

    const decryptArgs = buildQpdfDecryptArgs("--weird")
    expect(decryptArgs).toEqual([
      "--password=--weird",
      "--decrypt",
      VIRTUAL_INPUT_PATH,
      VIRTUAL_OUTPUT_PATH,
    ])

    const encryptArgs = buildQpdfEncryptArgs({
      userPassword: "-uPass",
      ownerPassword: "--oPass",
      encryptionLevel: "aes-256",
      printPermission: "low",
      allowExtract: false,
      modifyPermission: "annotate",
      allowAccessibility: true,
    })
    expect(encryptArgs).toEqual([
      "--encrypt",
      "--user-password=-uPass",
      "--owner-password=--oPass",
      "--bits=256",
      "--print=low",
      "--extract=n",
      "--modify=annotate",
      "--accessibility=y",
      "--",
      VIRTUAL_INPUT_PATH,
      VIRTUAL_OUTPUT_PATH,
    ])

    const enc128 = buildQpdfEncryptArgs({
      userPassword: "",
      ownerPassword: "ownerOnly",
      encryptionLevel: "aes-128",
      printPermission: "none",
      allowExtract: false,
      modifyPermission: "none",
      allowAccessibility: false,
    })
    expect(enc128).toContain("--bits=128")
    expect(enc128).toContain("--use-aes=y")
  })

  it("enforces password validation rules (NUL bytes, length, missing/empty owner)", () => {
    expect(() => validatePasswordInput("abc\0def")).toThrow(PdfSecurityError)
    expect(() => validatePasswordInput("a".repeat(257))).toThrow(PdfSecurityError)

    expect(() =>
      buildQpdfEncryptArgs({
        userPassword: "",
        ownerPassword: "",
        encryptionLevel: "aes-256",
        printPermission: "full",
        allowExtract: true,
        modifyPermission: "all",
        allowAccessibility: true,
      }),
    ).toThrow(/passwordMissing/)

    expect(() =>
      buildQpdfEncryptArgs({
        userPassword: "userOnly",
        ownerPassword: "",
        encryptionLevel: "aes-256",
        printPermission: "full",
        allowExtract: true,
        modifyPermission: "all",
        allowAccessibility: true,
      }),
    ).toThrow(/ownerPasswordRequired/)
  })

  it("builds lossless compression argv accurately", () => {
    const args = buildQpdfLosslessCompressArgs({
      objectStreams: true,
      recompressFlate: true,
      linearize: true,
      removeUnreferenced: true,
      stripMetadata: false,
      inputPassword: "secret",
    })
    expect(args).toEqual([
      "--password=secret",
      "--object-streams=generate",
      "--recompress-flate",
      "--compression-level=9",
      "--compress-streams=y",
      "--remove-unreferenced-resources=yes",
      "--linearize",
      VIRTUAL_INPUT_PATH,
      VIRTUAL_OUTPUT_PATH,
    ])
  })

  it("redacts secrets and virtual paths in QPDF stderr & classifies errors", () => {
    const raw = `this.program: ${VIRTUAL_INPUT_PATH}: failed with --password=TopSecret123 and TopSecret123`
    const sanitized = sanitizeQpdfStderr(raw, ["TopSecret123"])
    expect(sanitized).not.toContain("TopSecret123")
    expect(sanitized).not.toContain("/work/")
    expect(sanitized).toContain("[REDACTED]")

    expect(classifyQpdfFailure("this.program: /work/input.pdf: invalid password", false).code).toBe(
      "passwordRequired",
    )
    expect(classifyQpdfFailure("this.program: /work/input.pdf: invalid password", true).code).toBe(
      "wrongPassword",
    )
    expect(
      classifyQpdfFailure("this.program: /work/input.pdf: can't find startxref", false).code,
    ).toBe("corruptedPdf")
  })
})

describe("Inspection parsing, stats, naming & OOM raster budget", () => {
  it("parses QPDF JSON and --show-encryption text outputs", () => {
    const json = JSON.stringify({
      pages: [{ pageposfrom1: 1 }, { pageposfrom1: 2 }],
      encrypt: {
        encrypted: true,
        capabilities: {
          accessibility: true,
          extract: false,
          modify: false,
          modifyannotations: true,
          modifyassembly: true,
          modifyforms: true,
          modifyother: false,
          printhigh: false,
          printlow: true,
        },
        parameters: { R: 6, V: 5, bits: 256, method: "AESv3" },
      },
    })
    const info = parseQpdfInspectionJson(json, {
      fileName: "contract.pdf",
      fileSize: 4096,
      pdfVersion: "1.7",
      unlockedWithPassword: false,
    })
    expect(info.status).toBe("owner-locked")
    expect(info.algorithm).toBe("AES-256 (R6)")
    expect(info.pageCount).toBe(2)
    expect(info.permissions?.print).toBe("low")
    expect(info.permissions?.extract).toBe(false)
    expect(info.permissions?.modify).toBe("annotate")

    const locked = buildLockedPdfInspection({
      fileName: "locked.pdf",
      fileSize: 2048,
      pdfVersion: "1.7",
    })
    expect(locked.status).toBe("user-locked")
    expect(locked.requiresOpenPassword).toBe(true)
    expect(locked.permissions).toBeNull()

    const showEncText = [
      "R = 4",
      "V = 4",
      "stream encryption method: AESv2",
      "extract for accessibility: allowed",
      "extract: not allowed",
      "print low resolution: allowed",
      "print full: not allowed",
      "modify annotations: not allowed",
      "modify forms: allowed",
      "modify assembly: allowed",
      "modify other: not allowed",
    ].join("\n")
    const parsedText = parseQpdfShowEncryptionText(showEncText)
    expect(parsedText.encrypted).toBe(true)
    expect(parsedText.algorithm).toBe("AES-128 (R4)")
    expect(parsedText.permissions?.print).toBe("low")
    expect(parsedText.permissions?.modify).toBe("form")
    expect(parsedText.permissions?.extract).toBe(false)

    expect(parseQpdfShowEncryptionText("File is not encrypted").encrypted).toBe(false)
  })

  it("computes honest compression stats and safe output filenames", () => {
    const shrunk = computeCompressionStats(10_000, 6_000)
    expect(shrunk.savedBytes).toBe(4_000)
    expect(shrunk.savedPercent).toBe(40)
    expect(shrunk.grewLarger).toBe(false)

    const grew = computeCompressionStats(10_000, 11_500)
    expect(grew.savedBytes).toBe(-1_500)
    expect(grew.savedPercent).toBe(-15)
    expect(grew.grewLarger).toBe(true)

    expect(buildPdfSecurityOutputFileName("../--evil:doc*.pdf", "unlocked")).toBe(
      "evil_doc_unlocked.pdf",
    )
    expect(buildPdfSecurityOutputFileName("   ", "compressed")).toBe("document_compressed.pdf")
  })

  it("evaluates password strength & generates strong owner passwords", () => {
    expect(evaluatePasswordStrength("").level).toBe("empty")
    expect(evaluatePasswordStrength("1234").level).toBe("weak")
    expect(evaluatePasswordStrength("Abcdef1234!@#XYZ").level).toBe("strong")
    const gen = generateStrongOwnerPassword(24)
    expect(gen).toHaveLength(24)
    expect(gen).not.toContain("\0")
  })

  it("enforces raster page count and pixel OOM guardrails", () => {
    const normal = planRasterCompressionBudget(
      [{ pageNumber: 1, widthPt: 595, heightPt: 842 }],
      { dpi: 120, jpegQuality: 75, grayscale: true },
    )
    expect(normal.pages[0].widthPx).toBe(992)
    expect(normal.downscaledCount).toBe(0)

    // Oversized poster auto-downscales within single-page edge & pixel cap
    const poster = planRasterCompressionBudget(
      [{ pageNumber: 1, widthPt: 10_000, heightPt: 10_000 }],
      { dpi: 150, jpegQuality: 70, grayscale: false },
    )
    expect(poster.downscaledCount).toBe(1)
    expect(poster.pages[0].widthPx * poster.pages[0].heightPx).toBeLessThanOrEqual(
      PDF_SECURITY_LIMITS.maxPagePixels,
    )

    // Exceeding maxRasterPages throws rasterPageLimit
    const tooManyPages = Array.from({ length: PDF_SECURITY_LIMITS.maxRasterPages + 1 }, (_, i) => ({
      pageNumber: i + 1,
      widthPt: 595,
      heightPt: 842,
    }))
    expect(() =>
      planRasterCompressionBudget(tooManyPages, { dpi: 72, jpegQuality: 70, grayscale: false }),
    ).toThrow(/rasterPageLimit/)

    // Exceeding total pixel budget throws rasterPixelLimit
    const hugeDoc = Array.from({ length: 15 }, (_, i) => ({
      pageNumber: i + 1,
      widthPt: 4000,
      heightPt: 4000,
    }))
    expect(() =>
      planRasterCompressionBudget(hugeDoc, { dpi: 150, jpegQuality: 70, grayscale: false }),
    ).toThrow(/rasterPixelLimit/)
  })

  it("round-trips worker error serialization cleanly", () => {
    const err = new PdfSecurityError("wrongPassword", "detail")
    const parsed = parsePdfSecurityWorkerError(serializePdfSecurityWorkerError(err))
    expect(parsed?.code).toBe("wrongPassword")
    expect(parsed?.detail).toBe("detail")
  })
})

describe("Real QPDF WASM & pdf-lib integration round-trips", () => {
  it("encrypts with AES-256 (dash passwords), inspects, fails wrong password, and decrypts cleanly", async () => {
    const sample = await createSampleSecurityPdfBytes()

    const encArgs = buildQpdfEncryptArgs({
      userPassword: "-uSecret1",
      ownerPassword: "--oSecret2",
      encryptionLevel: "aes-256",
      printPermission: "low",
      allowExtract: false,
      modifyPermission: "form",
      allowAccessibility: true,
    })
    const encrypted = await runNodeQpdf(sample, encArgs)
    expect([0, 3]).toContain(encrypted.exitCode)
    expect(encrypted.outputBytes).not.toBeNull()

    // Inspect without password should fail with invalid password
    const probeLocked = await runNodeQpdf(encrypted.outputBytes!, buildQpdfInspectArgs())
    expect(probeLocked.exitCode).toBe(2)
    expect(classifyQpdfFailure(probeLocked.stderr, false).code).toBe("passwordRequired")

    // Inspect with correct dash-prefixed password succeeds and reports AES-256 R6 + permissions
    const probeOpen = await runNodeQpdf(encrypted.outputBytes!, buildQpdfInspectArgs("-uSecret1"))
    expect([0, 3]).toContain(probeOpen.exitCode)
    const parsed = parseQpdfInspectionJson(probeOpen.stdout, {
      fileName: "enc.pdf",
      fileSize: encrypted.outputBytes!.byteLength,
      pdfVersion: parsePdfHeaderVersion(encrypted.outputBytes!),
      unlockedWithPassword: true,
    })
    expect(parsed.encrypted).toBe(true)
    expect(parsed.algorithm).toBe("AES-256 (R6)")
    expect(parsed.pageCount).toBe(3)
    expect(parsed.permissions?.print).toBe("low")
    expect(parsed.permissions?.extract).toBe(false)
    expect(parsed.permissions?.modify).toBe("form")

    // Decrypt with wrong password fails as wrongPassword
    const badDec = await runNodeQpdf(encrypted.outputBytes!, buildQpdfDecryptArgs("wrong"))
    expect(badDec.exitCode).toBe(2)
    expect(classifyQpdfFailure(badDec.stderr, true).code).toBe("wrongPassword")

    // Decrypt with correct password produces unencrypted PDF
    const okDec = await runNodeQpdf(encrypted.outputBytes!, buildQpdfDecryptArgs("-uSecret1"))
    expect([0, 3]).toContain(okDec.exitCode)
    expect(okDec.outputBytes).not.toBeNull()

    const afterProbe = await runNodeQpdf(okDec.outputBytes!, buildQpdfInspectArgs())
    const afterInfo = parseQpdfInspectionJson(afterProbe.stdout, {
      fileName: "dec.pdf",
      fileSize: okDec.outputBytes!.byteLength,
      pdfVersion: parsePdfHeaderVersion(okDec.outputBytes!),
    })
    expect(afterInfo.encrypted).toBe(false)
    expect(afterInfo.status).toBe("unencrypted")
    expect(afterInfo.pageCount).toBe(3)
  })

  it("supports owner-only AES-128 lock & direct passwordless unlock + lossless compression + metadata strip", async () => {
    const sample = await createSampleSecurityPdfBytes()

    // Strip metadata via pdf-lib and verify fields cleared + output size guardrail
    const stripped = await stripPdfMetadataBytes(sample)
    const reloaded = await PDFDocument.load(stripped)
    expect(reloaded.getTitle()).toBe("")
    expect(reloaded.getAuthor()).toBe("")
    await expect(stripPdfMetadataBytes(sample, 10)).rejects.toMatchObject({
      code: "outputTooLarge",
    })

    // Owner-only AES-128 lock
    const enc128 = await runNodeQpdf(
      sample,
      buildQpdfEncryptArgs({
        userPassword: "",
        ownerPassword: "ownerPass123",
        encryptionLevel: "aes-128",
        printPermission: "none",
        allowExtract: false,
        modifyPermission: "none",
        allowAccessibility: true,
      }),
    )
    expect([0, 3]).toContain(enc128.exitCode)

    const ownerProbe = await runNodeQpdf(enc128.outputBytes!, buildQpdfInspectArgs())
    const ownerInfo = parseQpdfInspectionJson(ownerProbe.stdout, {
      fileName: "owner.pdf",
      fileSize: enc128.outputBytes!.byteLength,
      pdfVersion: parsePdfHeaderVersion(enc128.outputBytes!),
    })
    expect(ownerInfo.status).toBe("owner-locked")
    expect(ownerInfo.algorithm).toBe("AES-128 (R4)")
    expect(ownerInfo.permissions?.print).toBe("none")

    // Direct unlock without password
    const decOwner = await runNodeQpdf(enc128.outputBytes!, buildQpdfDecryptArgs())
    expect([0, 3]).toContain(decOwner.exitCode)
    expect(decOwner.outputBytes).not.toBeNull()

    // Lossless structural compression
    const compressed = await runNodeQpdf(
      sample,
      buildQpdfLosslessCompressArgs({
        objectStreams: true,
        recompressFlate: true,
        linearize: false,
        removeUnreferenced: true,
        stripMetadata: false,
      }),
    )
    expect([0, 3]).toContain(compressed.exitCode)
    expect(compressed.outputBytes).not.toBeNull()
    expect(hasPdfMagicHeader(compressed.outputBytes!)).toBe(true)

    // Also verify empty raster assembly works cleanly
    const assembled = await assembleRasterizedPdfBytes([])
    expect(hasPdfMagicHeader(assembled)).toBe(true)
  })
})

describe("Bilingual translation alignment for pdfSecurityCompress", () => {
  it("matches 100% of keys and interpolation placeholders between zh and en", () => {
    const zhKeys = Object.keys(zhPdfSecurityCompress).sort()
    const enDict = en.pdfSecurityCompress as Record<string, string>
    const enKeys = Object.keys(enDict).sort()
    expect(enKeys).toEqual(zhKeys)

    const placeholderRegex = /\{[a-zA-Z0-9_]+\}/g
    for (const key of zhKeys) {
      const zhVal = zhPdfSecurityCompress[key as keyof typeof zhPdfSecurityCompress]
      const enVal = enDict[key]
      expect(zhVal.trim().length, `zh.${key} empty`).toBeGreaterThan(0)
      expect(enVal.trim().length, `en.${key} empty`).toBeGreaterThan(0)
      const zhPlaceholders = (zhVal.match(placeholderRegex) ?? []).sort()
      const enPlaceholders = (enVal.match(placeholderRegex) ?? []).sort()
      expect(enPlaceholders, `placeholder mismatch on ${key}`).toEqual(zhPlaceholders)
    }
  })
})
