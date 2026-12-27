import { cp, mkdir, readFile, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { createHash } from "node:crypto"
import path from "node:path"

const require = createRequire(import.meta.url)
const packageFile = require.resolve("@neslinesli93/qpdf-wasm/package.json")
const { version } = JSON.parse(await readFile(packageFile, "utf8"))
if (version !== "0.3.1") {
  throw new Error("Review the QPDF browser adapter before upgrading @neslinesli93/qpdf-wasm")
}

const packageDir = path.dirname(packageFile)
const distDir = path.join(packageDir, "dist")
const rawGlue = (await readFile(path.join(distDir, "qpdf.js"), "utf8")).replace(/\r\n/g, "\n")
const expectedSha256 = "c0e8fe62e0c3385dd8cb5d6b613f74d87a4138a3a3343e2add45a067a14d0884"
if (createHash("sha256").update(rawGlue).digest("hex") !== expectedSha256) {
  throw new Error("@neslinesli93/qpdf-wasm glue script changed; review the browser adapter")
}

const umdMarker = "\nif (typeof exports === 'object' && typeof module === 'object') {"
const umdIndex = rawGlue.indexOf(umdMarker)
if (umdIndex === -1) {
  throw new Error("Unable to locate UMD footer in qpdf.js")
}

const browserEsm =
  `// Browser ESM adapter of @neslinesli93/qpdf-wasm ${version} (ISC) / QPDF 12.2.0 (Apache-2.0); see ./LICENSE.\n` +
  rawGlue.slice(0, umdIndex) +
  "\nexport default Module;\n"

const destination = path.resolve("public", "qpdf", version)
await mkdir(destination, { recursive: true })
await writeFile(path.join(destination, "qpdf-browser.mjs"), browserEsm)
await cp(path.join(distDir, "qpdf.wasm"), path.join(destination, "qpdf.wasm"))
await cp(path.join(packageDir, "LICENSE"), path.join(destination, "LICENSE"))

const qpdfNotice = [
  "QPDF 12.2.0 WebAssembly runtime",
  "Copyright (c) 2005-2021 Jay Berkenbilt",
  "Copyright (c) 2022-2025 Jay Berkenbilt and Manfred Holger",
  "",
  "QPDF is licensed under the Apache License, Version 2.0.",
  "https://www.apache.org/licenses/LICENSE-2.0",
  "",
  "JavaScript/WASM packaging by @neslinesli93/qpdf-wasm (ISC License); see ./LICENSE.",
  "",
].join("\n")
await writeFile(path.join(destination, "QPDF-LICENSE-NOTICE.txt"), qpdfNotice)
