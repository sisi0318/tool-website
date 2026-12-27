import { readdir, readFile, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { brotliCompress, constants as zlibConstants, gzip } from "node:zlib"
import { promisify } from "node:util"

const brotliCompressAsync = promisify(brotliCompress)
const gzipAsync = promisify(gzip)

export const HEAVY_ASSET_DIRS = [
  "duckdb",
  "ocr",
  "pdfjs",
  "qpdf",
  "libarchive",
  "font-subsetter",
  "jq",
  "vtracer",
]

const COMPRESSIBLE_EXTENSIONS = new Set([
  ".wasm",
  ".mjs",
  ".js",
  ".tar",
  ".json",
  ".bcmap",
  ".ttf",
  ".otf",
  ".svg",
  ".txt",
])

const MIN_COMPRESS_BYTES = 256 * 1024

async function collectFiles(dirPath) {
  const results = []
  let entries
  try {
    entries = await readdir(dirPath, { withFileTypes: true })
  } catch {
    return results
  }
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name)
    if (entry.isDirectory()) {
      results.push(...(await collectFiles(fullPath)))
    } else if (entry.isFile()) {
      results.push(fullPath)
    }
  }
  return results
}

export async function precompressHeavyAssets({
  publicDir = path.resolve("public"),
  minBytes = MIN_COMPRESS_BYTES,
  brotliQuality = 6,
  quiet = false,
} = {}) {
  let processed = 0
  let rawTotal = 0
  let brTotal = 0
  let gzTotal = 0

  for (const folder of HEAVY_ASSET_DIRS) {
    const targetDir = path.join(publicDir, folder)
    const files = await collectFiles(targetDir)
    for (const filePath of files) {
      const ext = path.extname(filePath).toLowerCase()
      if (!COMPRESSIBLE_EXTENSIONS.has(ext)) continue
      const info = await stat(filePath)
      if (info.size < minBytes) continue

      const raw = await readFile(filePath)
      const [brBuf, gzBuf] = await Promise.all([
        brotliCompressAsync(raw, {
          params: {
            [zlibConstants.BROTLI_PARAM_QUALITY]: brotliQuality,
            [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength,
          },
        }),
        gzipAsync(raw, { level: 9 }),
      ])

      if (brBuf.byteLength < raw.byteLength) {
        await writeFile(`${filePath}.br`, brBuf)
        brTotal += brBuf.byteLength
      } else {
        brTotal += raw.byteLength
      }

      if (gzBuf.byteLength < raw.byteLength) {
        await writeFile(`${filePath}.gz`, gzBuf)
        gzTotal += gzBuf.byteLength
      } else {
        gzTotal += raw.byteLength
      }

      rawTotal += raw.byteLength
      processed += 1

      if (!quiet && raw.byteLength >= 4 * 1024 * 1024) {
        const rel = path.relative(publicDir, filePath).replace(/\\/g, "/")
        const toMb = (n) => `${(n / (1024 * 1024)).toFixed(2)} MB`
        console.log(
          `[precompress] ${rel}: raw ${toMb(raw.byteLength)} -> br ${toMb(brBuf.byteLength)} / gz ${toMb(gzBuf.byteLength)}`,
        )
      }
    }
  }

  if (!quiet) {
    const toMb = (n) => `${(n / (1024 * 1024)).toFixed(2)} MB`
    console.log(
      `[precompress] Done (${processed} files): raw ${toMb(rawTotal)} -> br ${toMb(brTotal)} / gz ${toMb(gzTotal)}`,
    )
  }

  return { processed, rawTotal, brTotal, gzTotal }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  await precompressHeavyAssets()
}
