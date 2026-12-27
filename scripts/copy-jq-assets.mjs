import { cp, mkdir, readFile, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { createHash } from "node:crypto"
import path from "node:path"

const EXPECTED_VERSION = "3.0.0-jq-1.8.2"
const EXPECTED_BROWSER_SHA256 =
  "7512b5315c38da9f68f6b069c25a5b0c4463d012e7617417b2c9638dc561489e"
const EXPECTED_RUNTIME_SHA256 =
  "d63835e42a143dea377d6da2ac32a6749974aa735e3bda9a4577d6226d39a9b2"
const EXPECTED_WASM_SHA256 =
  "27d493c06601e9cbc7112ef4198ee71a0dc3e9c9a4a1754e73888841da6c450a"

const require = createRequire(import.meta.url)
const packageFile = require.resolve("jq-wasm/package.json")
const { version } = JSON.parse(await readFile(packageFile, "utf8"))

if (version !== EXPECTED_VERSION) {
  throw new Error(
    `Review the jq-wasm browser adapter before upgrading jq-wasm (expected ${EXPECTED_VERSION}, got ${version})`,
  )
}

const packageDir = path.dirname(packageFile)
const distDir = path.join(packageDir, "dist")
const browserPath = path.join(distDir, "browser.mjs")
const runtimePath = path.join(distDir, "chunk-OUKQZV2W.mjs")
const wasmPath = path.join(distDir, "build", "jq.wasm")

const rawBrowser = (await readFile(browserPath, "utf8")).replace(/\r\n/g, "\n")
if (createHash("sha256").update(rawBrowser).digest("hex") !== EXPECTED_BROWSER_SHA256) {
  throw new Error("jq-wasm browser.mjs changed; review the browser adapter")
}

const rawRuntime = (await readFile(runtimePath, "utf8")).replace(/\r\n/g, "\n")
if (createHash("sha256").update(rawRuntime).digest("hex") !== EXPECTED_RUNTIME_SHA256) {
  throw new Error("jq-wasm runtime chunk changed; review the browser adapter")
}

const wasmBytes = await readFile(wasmPath)
if (createHash("sha256").update(wasmBytes).digest("hex") !== EXPECTED_WASM_SHA256) {
  throw new Error("jq-wasm jq.wasm binary changed; review the browser adapter")
}

if (!rawBrowser.includes('"./chunk-OUKQZV2W.mjs"') || !rawBrowser.includes('"./build/jq.wasm"')) {
  throw new Error("Unexpected import/asset paths in jq-wasm browser.mjs")
}

const browserEsm =
  `// Browser ESM adapter of jq-wasm ${version} (MIT) / jqlang/jq 1.8.2 (MIT); see ./LICENSE and ./JQ-LICENSE-NOTICE.txt.\n` +
  rawBrowser
    .replace('"./chunk-OUKQZV2W.mjs"', '"./jq-runtime.mjs"')
    .replace('"./build/jq.wasm"', '"./jq.wasm"')

const destination = path.resolve("public", "jq", version)
await mkdir(destination, { recursive: true })
await writeFile(path.join(destination, "jq-browser.mjs"), browserEsm)
await writeFile(path.join(destination, "jq-runtime.mjs"), rawRuntime)
await cp(wasmPath, path.join(destination, "jq.wasm"))
await cp(path.join(packageDir, "LICENSE"), path.join(destination, "LICENSE"))

const notice = [
  `jq-wasm ${version} WebAssembly Runtime (single-threaded browser/Worker ESM)`,
  "",
  "1. jq-wasm wrapper",
  "   - License: MIT License (see ./LICENSE)",
  "   - Upstream: https://github.com/owenthereal/jq-wasm",
  "",
  "2. jq 1.8.2 (compiled to WebAssembly via Emscripten)",
  "   - License: MIT License",
  "   - Upstream: https://github.com/jqlang/jq",
  "",
].join("\n")

await writeFile(path.join(destination, "JQ-LICENSE-NOTICE.txt"), notice)
