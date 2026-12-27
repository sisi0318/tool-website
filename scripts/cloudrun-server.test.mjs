// @vitest-environment node
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import http from "node:http"
import http2 from "node:http2"
import os from "node:os"
import path from "node:path"
import { brotliDecompressSync, gunzipSync } from "node:zlib"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { createCloudRunProxyServer } from "./cloudrun-server.mjs"
import { precompressHeavyAssets } from "./precompress-wasm.mjs"

function http1Request(port, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: "127.0.0.1", port, path: reqPath, method: "GET", headers },
      (res) => {
        const chunks = []
        res.on("data", (chunk) => chunks.push(chunk))
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        )
      },
    )
    req.on("error", reject)
    req.end()
  })
}

function http2Request(port, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const client = http2.connect(`http://127.0.0.1:${port}`)
    client.on("error", reject)
    const req = client.request({ ":path": reqPath, ":method": "GET", ...headers })
    let responseHeaders = {}
    const chunks = []
    req.on("response", (h) => {
      responseHeaders = h
    })
    req.on("data", (chunk) => chunks.push(chunk))
    req.on("end", () => {
      client.close()
      resolve({
        status: responseHeaders[":status"],
        headers: responseHeaders,
        body: Buffer.concat(chunks),
      })
    })
    req.on("error", (err) => {
      client.close()
      reject(err)
    })
    req.end()
  })
}

describe("Cloud Run precompress & HTTP/1.1 + h2c proxy server", () => {
  let tmpDir
  let publicDir
  let upstreamServer
  let upstreamPort
  let proxyServer
  let proxyPort
  let sampleWasm

  beforeAll(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "cloudrun-test-"))
    publicDir = path.join(tmpDir, "public")
    const duckdbDir = path.join(publicDir, "duckdb", "1.32.0")
    await mkdir(duckdbDir, { recursive: true })

    // Highly compressible synthetic WASM payload (> 256 KB)
    sampleWasm = Buffer.concat([
      Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
      Buffer.from("DUCKDB_TEST_SEGMENT_".repeat(16000)),
    ])
    await writeFile(path.join(duckdbDir, "duckdb-eh.wasm"), sampleWasm)

    await precompressHeavyAssets({ publicDir, minBytes: 1024, quiet: true })

    upstreamServer = http.createServer((req, res) => {
      // Deliberately send HTTP/1.1 hop-by-hop headers to verify HTTP/2 filtering
      res.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        connection: "keep-alive",
      })
      res.end(JSON.stringify({ ok: true, url: req.url, host: req.headers.host }))
    })
    await new Promise((resolve) => {
      upstreamServer.listen(0, "127.0.0.1", () => {
        upstreamPort = upstreamServer.address().port
        resolve()
      })
    })

    proxyServer = createCloudRunProxyServer({
      publicDir,
      upstreamHost: "127.0.0.1",
      upstreamPort,
    })
    await new Promise((resolve) => {
      proxyServer.listen(0, "127.0.0.1", () => {
        proxyPort = proxyServer.address().port
        resolve()
      })
    })
  })

  afterAll(async () => {
    await Promise.all([
      new Promise((resolve) => proxyServer?.close(resolve)),
      new Promise((resolve) => upstreamServer?.close(resolve)),
    ])
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true })
  })

  it("serves precompressed Brotli and Gzip WASM with immutable caching, ETag 304, and security headers", async () => {
    const brRes = await http1Request(proxyPort, "/duckdb/1.32.0/duckdb-eh.wasm", {
      "accept-encoding": "gzip, deflate, br",
    })
    expect(brRes.status).toBe(200)
    expect(brRes.headers["content-encoding"]).toBe("br")
    expect(brRes.headers["content-type"]).toBe("application/wasm")
    expect(brRes.headers["cache-control"]).toBe("public, max-age=31536000, immutable")
    expect(brRes.headers["x-content-type-options"]).toBe("nosniff")
    expect(brRes.body.byteLength).toBeLessThan(sampleWasm.byteLength / 10)
    expect(brotliDecompressSync(brRes.body)).toEqual(sampleWasm)

    const notModified = await http1Request(proxyPort, "/duckdb/1.32.0/duckdb-eh.wasm", {
      "accept-encoding": "br",
      "if-none-match": brRes.headers.etag,
    })
    expect(notModified.status).toBe(304)
    expect(notModified.body.byteLength).toBe(0)

    const gzRes = await http1Request(proxyPort, "/duckdb/1.32.0/duckdb-eh.wasm", {
      "accept-encoding": "gzip",
    })
    expect(gzRes.status).toBe(200)
    expect(gzRes.headers["content-encoding"]).toBe("gzip")
    expect(gunzipSync(gzRes.body)).toEqual(sampleWasm)
  })

  it("supports end-to-end HTTP/2 (h2c) for both WASM assets and proxied Next.js API routes", async () => {
    const wasmRes = await http2Request(proxyPort, "/duckdb/1.32.0/duckdb-eh.wasm", {
      "accept-encoding": "br",
    })
    expect(wasmRes.status).toBe(200)
    expect(wasmRes.headers["content-encoding"]).toBe("br")
    expect(brotliDecompressSync(wasmRes.body)).toEqual(sampleWasm)

    const apiRes = await http2Request(proxyPort, "/api/whois?domain=example.com")
    expect(apiRes.status).toBe(200)
    expect(apiRes.headers["connection"]).toBeUndefined()
    expect(apiRes.headers["transfer-encoding"]).toBeUndefined()
    const payload = JSON.parse(apiRes.body.toString("utf8"))
    expect(payload.ok).toBe(true)
    expect(payload.url).toBe("/api/whois?domain=example.com")
  })

  it("blocks path traversal and direct requests to .br/.gz sidecars", async () => {
    const traversal = await http1Request(proxyPort, "/duckdb/%2e%2e/%2e%2e/package.json")
    expect(traversal.status).toBe(400)

    const sidecar = await http1Request(proxyPort, "/duckdb/1.32.0/duckdb-eh.wasm.br")
    expect(sidecar.status).toBe(400)
  })
})
