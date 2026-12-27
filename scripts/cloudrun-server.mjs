import { spawn } from "node:child_process"
import { createReadStream } from "node:fs"
import { stat } from "node:fs/promises"
import http from "node:http"
import http2 from "node:http2"
import net from "node:net"
import path from "node:path"
import { fileURLToPath } from "node:url"

const HEAVY_ASSET_PREFIXES = [
  "/duckdb/",
  "/ocr/",
  "/pdfjs/",
  "/qpdf/",
  "/libarchive/",
  "/font-subsetter/",
  "/jq/",
  "/vtracer/",
]

const MIME_TYPES = {
  ".wasm": "application/wasm",
  ".mjs": "application/javascript; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".tar": "application/x-tar",
  ".bcmap": "application/octet-stream",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".pfb": "application/octet-stream",
}

const ENFORCED_CSP = [
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ")

const REPORT_ONLY_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https:",
  "worker-src 'self' blob:",
  "media-src 'self' blob:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ")

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "SAMEORIGIN",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(self)",
  "strict-transport-security": "max-age=63072000; includeSubDomains",
  "content-security-policy": ENFORCED_CSP,
  "content-security-policy-report-only": REPORT_ONLY_CSP,
}

// Headers forbidden in HTTP/2 responses (RFC 9113 Section 8.2.2)
const HTTP2_FORBIDDEN_RESPONSE_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-connection",
  "transfer-encoding",
  "upgrade",
])

function acceptsEncoding(acceptEncodingHeader, encoding) {
  if (!acceptEncodingHeader) return false
  const parts = String(acceptEncodingHeader).toLowerCase().split(",")
  for (const part of parts) {
    const [token, ...params] = part.trim().split(";")
    if (token.trim() !== encoding) continue
    const qParam = params.find((p) => p.trim().startsWith("q="))
    if (!qParam) return true
    const q = Number.parseFloat(qParam.trim().slice(2))
    return Number.isFinite(q) && q > 0
  }
  return false
}

function resolveHeavyAssetPath(pathname, publicDir) {
  if (!HEAVY_ASSET_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return null
  }
  let decoded
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return { forbidden: true }
  }
  if (decoded.includes("\0") || decoded.includes("\\")) {
    return { forbidden: true }
  }
  // Do not allow direct access to precompressed sidecar files
  if (decoded.endsWith(".br") || decoded.endsWith(".gz")) {
    return { forbidden: true }
  }
  const normalizedPublic = path.resolve(publicDir)
  const resolved = path.resolve(normalizedPublic, `.${decoded}`)
  if (!resolved.startsWith(`${normalizedPublic}${path.sep}`)) {
    return { forbidden: true }
  }
  return { filePath: resolved }
}

async function tryStatFile(filePath) {
  try {
    const info = await stat(filePath)
    return info.isFile() ? info : null
  } catch {
    return null
  }
}

async function tryServeHeavyAsset(req, res, pathname, publicDir) {
  const method = req.method || "GET"
  if (method !== "GET" && method !== "HEAD") return false

  const lookup = resolveHeavyAssetPath(pathname, publicDir)
  if (!lookup) return false
  if (lookup.forbidden) {
    res.writeHead(400, { "content-type": "text/plain; charset=utf-8", ...SECURITY_HEADERS })
    res.end("Bad Request")
    return true
  }

  const rawInfo = await tryStatFile(lookup.filePath)
  if (!rawInfo) return false

  const acceptEncoding = req.headers["accept-encoding"]
  let servePath = lookup.filePath
  let serveInfo = rawInfo
  let encoding = null

  if (acceptsEncoding(acceptEncoding, "br")) {
    const brInfo = await tryStatFile(`${lookup.filePath}.br`)
    if (brInfo) {
      servePath = `${lookup.filePath}.br`
      serveInfo = brInfo
      encoding = "br"
    }
  }
  if (!encoding && acceptsEncoding(acceptEncoding, "gzip")) {
    const gzInfo = await tryStatFile(`${lookup.filePath}.gz`)
    if (gzInfo) {
      servePath = `${lookup.filePath}.gz`
      serveInfo = gzInfo
      encoding = "gzip"
    }
  }

  const ext = path.extname(lookup.filePath).toLowerCase()
  const contentType = MIME_TYPES[ext] || "application/octet-stream"
  const etag = `W/"${serveInfo.size.toString(16)}-${Math.trunc(serveInfo.mtimeMs).toString(16)}${encoding ? `-${encoding}` : ""}"`

  const headers = {
    ...SECURITY_HEADERS,
    "content-type": contentType,
    "cache-control": "public, max-age=31536000, immutable",
    vary: "Accept-Encoding",
    etag,
  }
  if (encoding) {
    headers["content-encoding"] = encoding
  }

  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, headers)
    res.end()
    return true
  }

  headers["content-length"] = String(serveInfo.size)
  res.writeHead(200, headers)
  if (method === "HEAD") {
    res.end()
    return true
  }

  const stream = createReadStream(servePath)
  stream.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" })
    }
    res.end()
  })
  res.on("close", () => {
    if (!stream.destroyed) stream.destroy()
  })
  stream.pipe(res)
  return true
}

function buildUpstreamHeaders(reqHeaders) {
  const out = {}
  for (const [rawKey, value] of Object.entries(reqHeaders)) {
    if (value === undefined) continue
    const key = rawKey.toLowerCase()
    if (key === ":authority") {
      if (!out.host) out.host = Array.isArray(value) ? value[0] : value
      continue
    }
    if (key.startsWith(":")) continue
    out[key] = value
  }
  return out
}

function filterDownstreamHeaders(upstreamHeaders, isHttp2) {
  const out = {}
  for (const [rawKey, value] of Object.entries(upstreamHeaders)) {
    if (value === undefined) continue
    const key = rawKey.toLowerCase()
    if (isHttp2 && HTTP2_FORBIDDEN_RESPONSE_HEADERS.has(key)) continue
    out[key] = value
  }
  return out
}

function proxyToUpstream(req, res, upstreamHost, upstreamPort) {
  const isHttp2 = req.httpVersionMajor >= 2
  const headers = buildUpstreamHeaders(req.headers)
  const upstreamReq = http.request(
    {
      hostname: upstreamHost,
      port: upstreamPort,
      method: req.method,
      path: req.url || "/",
      headers,
    },
    (upstreamRes) => {
      const responseHeaders = filterDownstreamHeaders(upstreamRes.headers, isHttp2)
      res.writeHead(upstreamRes.statusCode || 502, responseHeaders)
      upstreamRes.pipe(res)
    },
  )

  upstreamReq.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(502, { "content-type": "text/plain; charset=utf-8" })
    }
    res.end("Bad Gateway")
  })

  req.on("aborted", () => upstreamReq.destroy())
  res.on("close", () => {
    if (!upstreamReq.destroyed && !res.writableEnded) upstreamReq.destroy()
  })

  req.pipe(upstreamReq)
}

const HTTP2_PREFACE = Buffer.from("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n")

export function createCloudRunProxyServer({
  publicDir = path.resolve("public"),
  upstreamHost = "127.0.0.1",
  upstreamPort = 3001,
} = {}) {
  const handleRequest = async (req, res) => {
    const rawUrl = req.url || "/"
    const queryIdx = rawUrl.indexOf("?")
    const pathname = queryIdx === -1 ? rawUrl : rawUrl.slice(0, queryIdx)

    try {
      const handled = await tryServeHeavyAsset(req, res, pathname, publicDir)
      if (handled) return
    } catch {
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "text/plain; charset=utf-8" })
      }
      res.end("Internal Server Error")
      return
    }

    proxyToUpstream(req, res, upstreamHost, upstreamPort)
  }

  const http1Server = http.createServer(handleRequest)
  const http2Server = http2.createServer(handleRequest)

  let http1Port = 0
  let http2Port = 0
  const internalReady = Promise.all([
    new Promise((resolve, reject) => {
      http1Server.once("error", reject)
      http1Server.listen(0, "127.0.0.1", () => {
        http1Port = http1Server.address().port
        resolve()
      })
    }),
    new Promise((resolve, reject) => {
      http2Server.once("error", reject)
      http2Server.listen(0, "127.0.0.1", () => {
        http2Port = http2Server.address().port
        resolve()
      })
    }),
  ])

  const activeSockets = new Set()

  // Cleartext dual-protocol dispatcher: routes RFC 9113 h2c prior-knowledge
  // connections (Cloud Run --use-http2) to http2Server, and HTTP/1.1 connections
  // (default Cloud Run) to http1Server on the same $PORT without touching private
  // Node.js socket._handle internals.
  const tcpServer = net.createServer((socket) => {
    activeSockets.add(socket)
    socket.on("close", () => activeSockets.delete(socket))

    let buffered = Buffer.alloc(0)
    let dispatched = false

    const dispatch = (targetPort) => {
      if (dispatched) return
      dispatched = true
      socket.off("data", onData)
      socket.pause()

      internalReady
        .then(() => {
          if (socket.destroyed) return
          const target = net.connect({ host: "127.0.0.1", port: targetPort })
          activeSockets.add(target)
          target.on("close", () => activeSockets.delete(target))
          target.on("error", () => socket.destroy())
          socket.on("error", () => target.destroy())
          target.write(buffered)
          socket.pipe(target)
          target.pipe(socket)
          socket.resume()
        })
        .catch(() => {
          socket.destroy()
        })
    }

    const onData = (chunk) => {
      buffered = buffered.length === 0 ? chunk : Buffer.concat([buffered, chunk])
      const checkLen = Math.min(buffered.length, HTTP2_PREFACE.length)
      const matchesPrefix = buffered.subarray(0, checkLen).equals(HTTP2_PREFACE.subarray(0, checkLen))

      if (!matchesPrefix) {
        dispatch(http1Port)
        return
      }
      if (buffered.length >= HTTP2_PREFACE.length) {
        dispatch(http2Port)
      }
    }

    socket.on("data", onData)
    socket.on("error", () => {
      socket.destroy()
    })
  })

  const origListen = tcpServer.listen.bind(tcpServer)
  tcpServer.listen = (...args) => {
    internalReady.then(() => origListen(...args)).catch((err) => tcpServer.emit("error", err))
    return tcpServer
  }

  const origClose = tcpServer.close.bind(tcpServer)
  tcpServer.close = (callback) => {
    for (const s of activeSockets) s.destroy()
    http1Server.close()
    http1Server.closeAllConnections?.()
    http2Server.close()
    return origClose(callback)
  }

  return tcpServer
}

async function waitForPort(host, port, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const ready = await new Promise((resolve) => {
      const socket = net.connect({ host, port }, () => {
        socket.end()
        resolve(true)
      })
      socket.on("error", () => {
        socket.destroy()
        resolve(false)
      })
    })
    if (ready) return
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error(`Upstream Next.js server on ${host}:${port} did not become ready within ${timeoutMs}ms`)
}

async function startMain() {
  const publicPort = Number.parseInt(process.env.PORT || "8080", 10)
  const hostname = process.env.HOSTNAME || "0.0.0.0"
  const internalPort = Number.parseInt(process.env.INTERNAL_NEXT_PORT || "3001", 10)
  const publicDir = path.resolve(process.env.PUBLIC_DIR || "public")
  const nextEntry = path.resolve(process.env.NEXT_STANDALONE_ENTRY || "server.js")

  const child = spawn(process.execPath, [nextEntry], {
    stdio: "inherit",
    env: {
      ...process.env,
      PORT: String(internalPort),
      HOSTNAME: "127.0.0.1",
    },
  })

  let shuttingDown = false
  child.on("exit", (code, signal) => {
    if (!shuttingDown) {
      console.error(`[cloudrun-server] Next.js process exited unexpectedly (code=${code}, signal=${signal})`)
      process.exit(code ?? 1)
    }
  })

  await waitForPort("127.0.0.1", internalPort)

  const server = createCloudRunProxyServer({
    publicDir,
    upstreamHost: "127.0.0.1",
    upstreamPort: internalPort,
  })

  await new Promise((resolve) => {
    server.listen(publicPort, hostname, () => {
      console.log(
        `[cloudrun-server] Listening on http://${hostname}:${publicPort} (HTTP/1.1 + h2c) -> Next.js 127.0.0.1:${internalPort}`,
      )
      resolve()
    })
  })

  const shutdown = (signal) => {
    if (shuttingDown) return
    shuttingDown = true
    console.log(`[cloudrun-server] Received ${signal}, shutting down gracefully`)
    server.close(() => {
      if (!child.killed) child.kill("SIGTERM")
      process.exit(0)
    })
    setTimeout(() => {
      if (!child.killed) child.kill("SIGKILL")
      process.exit(0)
    }, 8000).unref()
  }

  process.on("SIGTERM", () => shutdown("SIGTERM"))
  process.on("SIGINT", () => shutdown("SIGINT"))
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  startMain().catch((error) => {
    console.error("[cloudrun-server] Failed to start:", error)
    process.exit(1)
  })
}
