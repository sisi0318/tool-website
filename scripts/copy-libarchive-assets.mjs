import { cp, mkdir, readFile, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { createHash } from "node:crypto"
import path from "node:path"

const EXPECTED_VERSION = "2.0.2"
const EXPECTED_GLUE_SHA256 =
  "bed41a1003bddc2a018def530c147661944f0889968adcb0d1435e4c88f60d95"
const EXPECTED_WASM_SHA256 =
  "8a66066ed3ea1e6db0469ec752d8fca888a6bf737c6cff21fdbcb62241a72424"

const require = createRequire(import.meta.url)
const packageFile = require.resolve("libarchive.js/package.json")
const { version } = JSON.parse(await readFile(packageFile, "utf8"))

if (version !== EXPECTED_VERSION) {
  throw new Error(
    `Review the libarchive.js browser adapter before upgrading (expected ${EXPECTED_VERSION}, got ${version})`,
  )
}

const packageDir = path.dirname(packageFile)
const gluePath = path.join(packageDir, "src", "webworker", "wasm-gen", "libarchive.js")
const wasmPath = path.join(packageDir, "dist", "libarchive.wasm")

const rawGlue = (await readFile(gluePath, "utf8")).replace(/\r\n/g, "\n")
if (createHash("sha256").update(rawGlue).digest("hex") !== EXPECTED_GLUE_SHA256) {
  throw new Error("libarchive.js glue script changed; review the browser adapter")
}

const wasmBytes = await readFile(wasmPath)
if (createHash("sha256").update(wasmBytes).digest("hex") !== EXPECTED_WASM_SHA256) {
  throw new Error("libarchive.wasm binary changed; review the browser adapter")
}

const browserEsm =
  `// Browser ESM adapter of libarchive.js ${version} (MIT) / libarchive 3.7.2 (BSD-2-Clause); see ./LICENSE and ./LIBARCHIVE-LICENSE-NOTICE.txt.\n` +
  rawGlue

const destination = path.resolve("public", "libarchive", version)
await mkdir(destination, { recursive: true })
await writeFile(path.join(destination, "libarchive-browser.mjs"), browserEsm)
await cp(wasmPath, path.join(destination, "libarchive.wasm"))
await cp(path.join(packageDir, "LICENSE"), path.join(destination, "LICENSE"))

const libarchiveNotice = [
  "libarchive 3.7.2 WebAssembly Runtime (read-only extraction adapter)",
  "Upstream project: https://www.libarchive.org/",
  "Upstream license: BSD-2-Clause (New BSD License)",
  "",
  "JavaScript/WASM packaging by libarchive.js 2.0.2 (MIT License); see ./LICENSE.",
  "Source: https://github.com/nika-begiashvili/libarchivejs",
  "",
].join("\n")

await writeFile(path.join(destination, "LIBARCHIVE-LICENSE-NOTICE.txt"), libarchiveNotice)
