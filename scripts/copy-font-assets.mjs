import { cp, mkdir, readFile, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { createHash } from "node:crypto"
import path from "node:path"

const EXPECTED_HARFBUZZJS_VERSION = "1.6.4"
const EXPECTED_WOFF2_CODEC_VERSION = "0.3.2"
const ASSET_VERSION = `${EXPECTED_HARFBUZZJS_VERSION}-${EXPECTED_WOFF2_CODEC_VERSION}`

const EXPECTED_HB_SUBSET_SHA256 =
  "62415fe6bad92ef16f3e5d2dbed6c66a4adec7f5a59c6d27084811c92cce1ba5"
const EXPECTED_WOFF2_WASM_SHA256 =
  "722e8daff7f11f907f3e89bc656c17e7e56cbf1ecf75ea090d2a5b3ae13e63b9"

const require = createRequire(import.meta.url)

const hbWasmPath = require.resolve("harfbuzzjs/dist/harfbuzz-subset.wasm")
const hbDir = path.resolve(path.dirname(hbWasmPath), "..")
const hbPkgPath = path.join(hbDir, "package.json")
const { version: hbVersion } = JSON.parse(await readFile(hbPkgPath, "utf8"))
if (hbVersion !== EXPECTED_HARFBUZZJS_VERSION) {
  throw new Error(
    `Review the font-subsetter WASM adapter before upgrading harfbuzzjs (expected ${EXPECTED_HARFBUZZJS_VERSION}, got ${hbVersion})`,
  )
}

const woff2WasmPath = require.resolve("woff2-codec/codec.wasm")
const woff2Dir = path.resolve(path.dirname(woff2WasmPath), "..")
const woff2PkgPath = path.join(woff2Dir, "package.json")
const { version: woff2Version } = JSON.parse(await readFile(woff2PkgPath, "utf8"))
if (woff2Version !== EXPECTED_WOFF2_CODEC_VERSION) {
  throw new Error(
    `Review the font-subsetter WASM adapter before upgrading woff2-codec (expected ${EXPECTED_WOFF2_CODEC_VERSION}, got ${woff2Version})`,
  )
}

const hbWasmBytes = await readFile(hbWasmPath)
const actualHbSha = createHash("sha256").update(hbWasmBytes).digest("hex")
if (actualHbSha !== EXPECTED_HB_SUBSET_SHA256) {
  throw new Error(
    `harfbuzz-subset.wasm SHA-256 mismatch (expected ${EXPECTED_HB_SUBSET_SHA256}, got ${actualHbSha})`,
  )
}

const woff2WasmBytes = await readFile(woff2WasmPath)
const actualWoff2Sha = createHash("sha256").update(woff2WasmBytes).digest("hex")
if (actualWoff2Sha !== EXPECTED_WOFF2_WASM_SHA256) {
  throw new Error(
    `woff2-codec codec.wasm SHA-256 mismatch (expected ${EXPECTED_WOFF2_WASM_SHA256}, got ${actualWoff2Sha})`,
  )
}

const destination = path.resolve("public", "font-subsetter", ASSET_VERSION)
await mkdir(destination, { recursive: true })

await cp(hbWasmPath, path.join(destination, "hb-subset.wasm"))
await cp(woff2WasmPath, path.join(destination, "woff2-codec.wasm"))
await cp(path.join(hbDir, "LICENSE"), path.join(destination, "HARFBUZZJS-LICENSE"))
await cp(path.join(woff2Dir, "LICENSE"), path.join(destination, "WOFF2-CODEC-LICENSE"))
await cp(
  path.join(woff2Dir, "THIRD-PARTY-NOTICES.md"),
  path.join(destination, "WOFF2-CODEC-THIRD-PARTY-NOTICES.md"),
)

const notice = [
  "Font Subsetter & WOFF2 WebAssembly Assets",
  `Asset Bundle Version: ${ASSET_VERSION}`,
  "",
  "1. hb-subset.wasm (from harfbuzzjs 1.6.4)",
  "   - HarfBuzz & harfbuzzjs: MIT License (see ./HARFBUZZJS-LICENSE)",
  "   - Upstream: https://github.com/harfbuzz/harfbuzzjs",
  "",
  "2. woff2-codec.wasm (from woff2-codec 0.3.2)",
  "   - woff2-codec, Google WOFF2, and Brotli: MIT License",
  "   - See ./WOFF2-CODEC-LICENSE and ./WOFF2-CODEC-THIRD-PARTY-NOTICES.md",
  "   - Upstream: https://github.com/jlarmstrongiv/web-font-codecs",
  "",
].join("\n")

await writeFile(path.join(destination, "FONT-SUBSETTER-LICENSE-NOTICE.txt"), notice)
