import { cp, mkdir, readFile, stat, writeFile } from "node:fs/promises"
import path from "node:path"

const EXPECTED_DUCKDB_VERSION = "1.32.0"

const packageDir = path.resolve("node_modules", "@duckdb", "duckdb-wasm")
const packageFile = path.join(packageDir, "package.json")
const { version } = JSON.parse(await readFile(packageFile, "utf8"))

if (version !== EXPECTED_DUCKDB_VERSION) {
  throw new Error(
    `Review the DuckDB-WASM single-threaded asset adapter before upgrading @duckdb/duckdb-wasm (expected ${EXPECTED_DUCKDB_VERSION}, got ${version})`,
  )
}

const distDir = path.join(packageDir, "dist")
// Only copy single-threaded EH and MVP worker bundles (no COI / SharedArrayBuffer bundles).
const singleThreadAssets = [
  "duckdb-eh.wasm",
  "duckdb-browser-eh.worker.js",
  "duckdb-mvp.wasm",
  "duckdb-browser-mvp.worker.js",
]

const destination = path.resolve("public", "duckdb", version)
await mkdir(destination, { recursive: true })

for (const assetName of singleThreadAssets) {
  const sourcePath = path.join(distDir, assetName)
  await cp(sourcePath, path.join(destination, assetName))
}

const upstreamLicensePath = path.join(packageDir, "LICENSE")
let hasUpstreamLicense = false
try {
  await stat(upstreamLicensePath)
  hasUpstreamLicense = true
} catch {
  hasUpstreamLicense = false
}

if (hasUpstreamLicense) {
  await cp(upstreamLicensePath, path.join(destination, "LICENSE"))
} else {
  const mitNotice = [
    `DuckDB-Wasm ${version} Single-Threaded WebAssembly Runtime (EH & MVP bundles)`,
    "Source: https://github.com/duckdb/duckdb-wasm",
    "Package: @duckdb/duckdb-wasm (MIT License)",
    "",
    "Copyright 2018-2025 Stichting DuckDB Foundation",
    "",
    "Permission is hereby granted, free of charge, to any person obtaining a copy",
    "of this software and associated documentation files (the \"Software\"), to deal",
    "in the Software without restriction, including without limitation the rights",
    "to use, copy, modify, merge, publish, distribute, sublicense, and/or sell",
    "copies of the Software, and to permit persons to whom the Software is",
    "furnished to do so, subject to the following conditions:",
    "",
    "The above copyright notice and this permission notice shall be included in all",
    "copies or substantial portions of the Software.",
    "",
    "THE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR",
    "IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,",
    "FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE",
    "AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER",
    "LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,",
    "OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE",
    "SOFTWARE.",
    "",
  ].join("\n")
  await writeFile(path.join(destination, "LICENSE"), mitNotice)
}
