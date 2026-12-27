import { gzipSync } from "fflate"
import { packTar } from "modern-tar"
import { afterEach, describe, expect, it, vi } from "vitest"

import { extractSelectedEntriesAsZip, inspectArchiveFile } from "@/lib/archive-extractor-client"
import {
  ARCHIVE_EXTRACTOR_LIMITS,
  ArchiveExtractorError,
  buildArchiveFolderTree,
  buildConvertedZipFileName,
  classifyPreviewKind,
  createSampleTarGzArchive,
  decodeArchiveEntryName,
  decompressGzipBounded,
  decompressZstdBounded,
  detectArchiveFormat,
  extractZipEntryBytesBounded,
  parsePureJsArchive,
  parseTarBytesBounded,
  parseZipBytesMetadata,
  redecodeArchiveEntries,
  repackEntriesToUtf8Zip,
  SAMPLE_GBK_FILENAME_BYTES,
  sanitizeArchiveEntryPath,
  unwrapIncomingArchiveFile,
  validateArchiveFile,
} from "@/lib/archive-extractor-tools"
import { isOwnedAppCache } from "@/lib/storage/cache-storage"
import { en } from "@/lib/translations/en"
import { zhArchiveExtractor } from "@/lib/translations/zh-namespaces/archiveExtractor"

/**
 * Wraps arbitrary bytes (< 65 KiB) in a valid RFC 8878 Zstandard frame (single raw block).
 */
function encodeValidZstdRawFrame(payload: Uint8Array): Uint8Array<ArrayBuffer> {
  if (payload.length < 256 || payload.length > 65535 + 256) {
    throw new Error("Helper expects payload between 256 and 65791 bytes")
  }
  const out = new Uint8Array(4 + 1 + 2 + 3 + payload.length)
  // Magic: 0xFD2FB528 little-endian
  out.set([0x28, 0xb5, 0x2f, 0xfd], 0)
  // Frame_Header_Descriptor: Single_Segment_Flag=1 (0x20), FCS_Field_Size=1 (0x40 -> 2 bytes, offset +256)
  out[4] = 0x60
  const fcs = payload.length - 256
  out[5] = fcs & 0xff
  out[6] = (fcs >>> 8) & 0xff
  // Block header: Last_Block=1, Block_Type=0 (Raw), Block_Size=payload.length
  const bh = (payload.length << 3) | 1
  out[7] = bh & 0xff
  out[8] = (bh >>> 8) & 0xff
  out[9] = (bh >>> 16) & 0xff
  out.set(payload, 10)
  return out
}

describe("detectArchiveFormat (8+ magic signatures & engine routing)", () => {
  it("identifies 7z, RAR4, RAR5, ZIP, GZ/TAR.GZ, XZ/TAR.XZ, BZ2/TAR.BZ2, ZST/TAR.ZST, TAR, CAB, CPIO, ISO", () => {
    expect(detectArchiveFormat(Uint8Array.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))).toEqual({
      format: "7z",
      engine: "libarchive",
      detectedBy: "magic",
    })
    expect(
      detectArchiveFormat(Uint8Array.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00])),
    ).toEqual({
      format: "rar",
      engine: "libarchive",
      detectedBy: "magic",
      rarVersion: 4,
    })
    expect(
      detectArchiveFormat(Uint8Array.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])),
    ).toEqual({
      format: "rar",
      engine: "libarchive",
      detectedBy: "magic",
      rarVersion: 5,
    })
    expect(detectArchiveFormat(Uint8Array.from([0x50, 0x4b, 0x03, 0x04]))).toEqual({
      format: "zip",
      engine: "js",
      detectedBy: "magic",
    })
    expect(detectArchiveFormat(Uint8Array.from([0x1f, 0x8b, 0x08]), "bundle.tgz")).toEqual({
      format: "tar.gz",
      engine: "js",
      detectedBy: "magic",
    })
    expect(
      detectArchiveFormat(Uint8Array.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]), "src.tar.xz"),
    ).toEqual({
      format: "tar.xz",
      engine: "js",
      detectedBy: "magic",
    })
    expect(
      detectArchiveFormat(Uint8Array.from([0x42, 0x5a, 0x68, 0x39]), "backup.tar.bz2"),
    ).toEqual({
      format: "tar.bz2",
      engine: "libarchive",
      detectedBy: "magic",
    })
    expect(
      detectArchiveFormat(Uint8Array.from([0x28, 0xb5, 0x2f, 0xfd]), "logs.tar.zst"),
    ).toEqual({
      format: "tar.zst",
      engine: "js",
      detectedBy: "magic",
    })

    const ustarHeader = new Uint8Array(512)
    ustarHeader.set([0x75, 0x73, 0x74, 0x61, 0x72, 0x00], 257)
    expect(detectArchiveFormat(ustarHeader)).toEqual({
      format: "tar",
      engine: "js",
      detectedBy: "magic",
    })

    expect(detectArchiveFormat(Uint8Array.from([0x4d, 0x53, 0x43, 0x46]))).toEqual({
      format: "cab",
      engine: "libarchive",
      detectedBy: "magic",
    })
    expect(detectArchiveFormat(new TextEncoder().encode("070701"))).toEqual({
      format: "cpio",
      engine: "libarchive",
      detectedBy: "magic",
    })

    const isoHeader = new Uint8Array(0x8006)
    isoHeader.set([0x43, 0x44, 0x30, 0x30, 0x31], 0x8001)
    expect(detectArchiveFormat(isoHeader)).toEqual({
      format: "iso",
      engine: "libarchive",
      detectedBy: "magic",
    })
  })
})

describe("sanitizeArchiveEntryPath (Zip-Slip, drive letters, null bytes, symlinks)", () => {
  it("strips ../../ traversal segments and leading slashes", () => {
    const res = sanitizeArchiveEntryPath("../../etc/passwd")
    expect(res.skipped).toBe(false)
    expect(res.safePath).toBe("etc/passwd")
    expect(res.hadTraversal).toBe(true)
    expect(res.wasSanitized).toBe(true)
    expect(res.warnings).toContain("pathTraversal")

    const abs = sanitizeArchiveEntryPath("/var/log/../../secret.txt")
    expect(abs.safePath).toBe("var/log/secret.txt")
    expect(abs.warnings).toEqual(expect.arrayContaining(["leadingSlash", "pathTraversal"]))
  })

  it("normalizes Windows drive prefixes, backslashes, and null bytes", () => {
    const win = sanitizeArchiveEntryPath("C:\\Windows\\..\\System32\\evil\0.dll")
    expect(win.skipped).toBe(false)
    expect(win.safePath).toBe("Windows/System32/evil.dll")
    expect(win.warnings).toEqual(
      expect.arrayContaining([
        "drivePrefix",
        "backslashNormalized",
        "pathTraversal",
        "nullByte",
      ]),
    )
  })

  it("blocks symlinks, hardlinks, device nodes, and empty traversal-only paths", () => {
    expect(sanitizeArchiveEntryPath("docs/link", "symlink")).toMatchObject({
      skipped: true,
      skipReason: "symlink",
      safePath: "",
    })
    expect(sanitizeArchiveEntryPath("docs/hard", "hardlink")).toMatchObject({
      skipped: true,
      skipReason: "hardlink",
    })
    expect(sanitizeArchiveEntryPath("dev/null", "device")).toMatchObject({
      skipped: true,
      skipReason: "device",
    })
    expect(sanitizeArchiveEntryPath("../../", "file")).toMatchObject({
      skipped: true,
      skipReason: "emptyPath",
    })
  })
})

describe("MIME spoofing rejection & unwrapIncomingArchiveFile", () => {
  it("rejects explicitly non-archive MIMEs disguised with archive extensions", () => {
    const cases = [
      new File(["<html></html>"], "fake.zip", { type: "text/html" }),
      new File(["png"], "fake.tar.gz", { type: "image/png" }),
      new File(["%PDF-1.7"], "fake.7z", { type: "application/pdf" }),
      new File(["<svg/>"], "fake.rar", { type: "image/svg+xml" }),
    ]
    for (const file of cases) {
      expect(() => validateArchiveFile(file)).toThrowError(ArchiveExtractorError)
      try {
        validateArchiveFile(file)
      } catch (err) {
        expect((err as ArchiveExtractorError).code).toBe("invalidMime")
      }
      expect(unwrapIncomingArchiveFile(file)).toBeNull()
    }
  })

  it("rejects raw Blobs with empty, octet-stream, or non-archive MIME types and never forges extensions", () => {
    expect(unwrapIncomingArchiveFile(new Blob(["abc"], { type: "" }))).toBeNull()
    expect(
      unwrapIncomingArchiveFile(new Blob(["abc"], { type: "application/octet-stream" })),
    ).toBeNull()
    expect(unwrapIncomingArchiveFile(new Blob(["abc"], { type: "application/pdf" }))).toBeNull()
    expect(unwrapIncomingArchiveFile(new Blob([], { type: "application/zip" }))).toBeNull()

    const validBlob = new Blob(["archive-bytes"], { type: "application/x-7z-compressed" })
    const unwrapped = unwrapIncomingArchiveFile(validBlob)
    expect(unwrapped).not.toBeNull()
    expect(unwrapped?.name).toBe("incoming-archive.7z")
    expect(unwrapped?.type).toBe("application/x-7z-compressed")
  })
})

describe("decompression bomb & OOM budget guards", () => {
  it("enforces streaming byte limit on GZip decompression bombs", async () => {
    const payload = new Uint8Array(4096).fill(0x41)
    const gz = gzipSync(payload)
    await expect(decompressGzipBounded(gz, 512)).rejects.toMatchObject({
      code: "totalSizeLimitExceeded",
    })
  })

  it("aborts a single-slice high-ratio GZip bomb immediately on the first overflowing block", async () => {
    // 2 MB of zeros compresses to ~2 KB (< single 8 KB push slice)
    const twoMbZeros = new Uint8Array(2 * 1024 * 1024)
    const gzBomb = gzipSync(twoMbZeros, { level: 9 })
    expect(gzBomb.length).toBeLessThan(8 * 1024)

    let caught: ArchiveExtractorError | null = null
    try {
      await decompressGzipBounded(gzBomb, 64 * 1024)
    } catch (error) {
      caught = error as ArchiveExtractorError
    }
    expect(caught).toBeInstanceOf(ArchiveExtractorError)
    expect(caught?.code).toBe("totalSizeLimitExceeded")
    // Must abort well before decoding all 2 MB (detail should be in KB, not MB)
    expect(caught?.detail).not.toContain("MB")
  })

  it("enforces remaining cumulative byte budget across multi-file ZIP batch extraction", async () => {
    const chunkA = new Uint8Array(600).fill(0x41)
    const chunkB = new Uint8Array(600).fill(0x42)
    const zip = await repackEntriesToUtf8Zip(
      [
        { path: "a.bin", data: chunkA },
        { path: "b.bin", data: chunkB },
      ],
      { level: 6 },
    )
    const zipFile = new File([zip.bytes], "two-files.zip", { type: "application/zip" })
    const session = await inspectArchiveFile(zipFile)

    // Each file is 600 B (< 150 MB), but cumulative budget is 900 B -> second entry must fail with totalSizeLimitExceeded
    await expect(
      extractSelectedEntriesAsZip(
        session,
        session.entries.map((entry) => entry.id),
        { maxTotalExtractedBytes: 900 },
      ),
    ).rejects.toMatchObject({ code: "totalSizeLimitExceeded" })
  })

  it("enforces streaming byte limit on Zstd decompression", async () => {
    const payload = new Uint8Array(1024).fill(0x42)
    const zst = encodeValidZstdRawFrame(payload)
    await expect(decompressZstdBounded(zst, 512)).rejects.toMatchObject({
      code: "totalSizeLimitExceeded",
    })
  })

  it("enforces entry count and single-file size limits on TAR archives", async () => {
    const tar = await packTar([
      { header: { name: "a.txt", size: 2, type: "file" }, body: "aa" },
      { header: { name: "b.txt", size: 2, type: "file" }, body: "bb" },
      { header: { name: "c.txt", size: 2, type: "file" }, body: "cc" },
    ])
    await expect(parseTarBytesBounded(tar, { maxEntries: 2 })).rejects.toMatchObject({
      code: "entryLimitExceeded",
    })
    await expect(parseTarBytesBounded(tar, { maxSingleFileBytes: 1 })).rejects.toMatchObject({
      code: "singleFileTooLarge",
    })
  })
})

describe("GBK mojibake repair, safe preview classification & round-trip conversions", () => {
  it("repairs GBK-encoded Chinese filenames live without re-decompressing", () => {
    const asUtf8 = decodeArchiveEntryName(SAMPLE_GBK_FILENAME_BYTES, "utf-8")
    expect(asUtf8).toContain("\uFFFD")

    const asGb18030 = decodeArchiveEntryName(SAMPLE_GBK_FILENAME_BYTES, "gb18030")
    expect(asGb18030).toBe("docs/项目说明.txt")

    const asAuto = decodeArchiveEntryName(SAMPLE_GBK_FILENAME_BYTES, "auto")
    expect(asAuto).toBe("docs/项目说明.txt")
  })

  it("never classifies untrusted SVG/HTML or spoofed PNGs as renderable images", () => {
    expect(classifyPreviewKind("icon.svg", new TextEncoder().encode("<svg/>"))).toBe("unsafeText")
    expect(classifyPreviewKind("index.html", new TextEncoder().encode("<html/>"))).toBe(
      "unsafeText",
    )
    expect(classifyPreviewKind("fake.png", new TextEncoder().encode("<html>evil</html>"))).toBe(
      "binary",
    )
    const pngMagic = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(classifyPreviewKind("real.png", pngMagic)).toBe("image")
  })

  it("parses sample .tar.gz, switches encoding live, builds tree, and repacks to UTF-8 ZIP", async () => {
    const { bytes, file } = await createSampleTarGzArchive()
    const parsed = await parsePureJsArchive(bytes, file.name, { encoding: "utf-8" })

    expect(parsed.format).toBe("tar.gz")
    expect(parsed.engine).toBe("js")
    expect(parsed.security.skippedSymlinksCount).toBe(1)

    // With utf-8 forced, GBK entry contains replacement chars; switching to gb18030 fixes it live
    expect(parsed.entries.some((e) => e.path.includes("\uFFFD"))).toBe(true)
    const repaired = redecodeArchiveEntries(parsed.entries, "gb18030")
    expect(repaired.entries.some((e) => e.path === "docs/项目说明.txt")).toBe(true)

    const tree = buildArchiveFolderTree(repaired.entries)
    expect(tree.children.map((c) => c.name)).toEqual(["assets", "docs", "src"])

    // Repack into universal UTF-8 ZIP and round-trip verify
    const fileEntries = repaired.entries.filter((e) => !e.isDirectory && !e.skipped && e.data)
    const repacked = await repackEntriesToUtf8Zip(
      fileEntries.map((e) => ({ path: e.path, data: e.data!, modifiedAt: e.modifiedAt })),
      { level: 6 },
    )
    expect(repacked.fileCount).toBe(4)

    const zipMeta = parseZipBytesMetadata(repacked.bytes, { encoding: "auto" })
    const chineseEntry = zipMeta.entries.find((e) => e.path === "docs/项目说明.txt")
    expect(chineseEntry).toBeDefined()
    const extractedBytes = await extractZipEntryBytesBounded(repacked.bytes, chineseEntry!)
    expect(new TextDecoder("utf-8").decode(extractedBytes)).toContain("GBK")
  })

  it("parses real .tar.zst and converts cleanly to standard UTF-8 ZIP", async () => {
    const tar = await packTar([
      { header: { name: "logs/app.json", size: 15, type: "file" }, body: '{"ok":true,"n":1}'.slice(0, 15) },
      { header: { name: "../escape/note.txt", size: 5, type: "file" }, body: "hello" },
    ])
    const zstBytes = encodeValidZstdRawFrame(tar)
    const parsed = await parsePureJsArchive(zstBytes, "logs.tar.zst")

    expect(parsed.format).toBe("tar.zst")
    expect(parsed.engine).toBe("js")
    expect(parsed.security.traversalSegmentsStrippedCount).toBe(1)

    const escaped = parsed.entries.find((e) => e.path === "escape/note.txt")
    expect(escaped).toBeDefined()
    expect(escaped?.hadTraversal).toBe(true)
    expect(new TextDecoder().decode(escaped?.data)).toBe("hello")

    const zip = await repackEntriesToUtf8Zip(
      parsed.entries
        .filter((e) => !e.isDirectory && !e.skipped && e.data)
        .map((e) => ({ path: e.path, data: e.data! })),
    )
    expect(zip.fileCount).toBe(2)
    expect(buildConvertedZipFileName("logs.tar.zst")).toBe("logs.zip")
    expect(ARCHIVE_EXTRACTOR_LIMITS.maxInputBytes).toBe(200 * 1024 * 1024)
  })
})

describe("ZH/EN archiveExtractor i18n alignment", () => {
  it("has 100% matching keys, non-empty values, and matching {placeholders}", () => {
    const zhDict = zhArchiveExtractor as Record<string, string>
    const enDict = en.archiveExtractor as Record<string, string>

    const zhKeys = Object.keys(zhDict).sort()
    const enKeys = Object.keys(enDict).sort()
    expect(zhKeys).toEqual(enKeys)

    const extractPlaceholders = (text: string) =>
      [...text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort()

    for (const key of zhKeys) {
      expect(zhDict[key].trim().length, `zh.${key} empty`).toBeGreaterThan(0)
      expect(enDict[key].trim().length, `en.${key} empty`).toBeGreaterThan(0)
      expect(extractPlaceholders(zhDict[key]), `placeholder mismatch on ${key}`).toEqual(
        extractPlaceholders(enDict[key]),
      )
    }
  })
})

describe("repack duplicate path deduplication, cache storage & worker timeout guard", () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it("deduplicates colliding sanitized paths when repacking into UTF-8 ZIP", async () => {
    const repacked = await repackEntriesToUtf8Zip([
      { path: "../dir/note.txt", data: new TextEncoder().encode("first") },
      { path: "/dir/note.txt", data: new TextEncoder().encode("second") },
    ])
    expect(repacked.fileCount).toBe(2)
    expect(repacked.renamedDuplicates).toBe(1)
    const meta = parseZipBytesMetadata(repacked.bytes)
    expect(meta.entries.map((e) => e.path).sort()).toEqual(["dir/note-1.txt", "dir/note.txt"])
  })

  it("registers libarchive-extractor-assets in owned application caches", () => {
    expect(isOwnedAppCache("libarchive-extractor-assets")).toBe(true)
  })

  it("forcibly terminates the libarchive Worker on timeout without unhandled rejections", async () => {
    const terminateSpy = vi.fn()
    class HangingMockWorker {
      onmessage: ((event: MessageEvent) => void) | null = null
      onerror: ((event: ErrorEvent) => void) | null = null
      postMessage = vi.fn()
      terminate = terminateSpy
      constructor() {
        setTimeout(() => {
          this.onmessage?.({ data: { ready: true } } as MessageEvent)
        }, 0)
      }
    }
    vi.stubGlobal("Worker", HangingMockWorker)

    const fake7z = new File(
      [Uint8Array.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00, 0x04])],
      "bomb.7z",
      { type: "application/x-7z-compressed" },
    )

    await expect(
      inspectArchiveFile(fake7z, {}, { timeoutMs: 40 }),
    ).rejects.toMatchObject({ code: "timeout" })
    expect(terminateSpy).toHaveBeenCalledTimes(1)
  })
})
