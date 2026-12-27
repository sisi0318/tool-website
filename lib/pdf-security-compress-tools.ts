import { PDFDocument, PDFName } from "pdf-lib"

export const QPDF_PACKAGE_VERSION = "0.3.1"
export const QPDF_RUNTIME_PATH = `/qpdf/${QPDF_PACKAGE_VERSION}/qpdf-browser.mjs`
export const QPDF_WASM_PATH = `/qpdf/${QPDF_PACKAGE_VERSION}/qpdf.wasm`

export const VIRTUAL_WORK_DIR = "/work"
export const VIRTUAL_INPUT_PATH = "/work/input.pdf"
export const VIRTUAL_OUTPUT_PATH = "/work/output.pdf"

export const PDF_SECURITY_WORKER_ERROR_PREFIX = "PDFSEC_ERR:"

export const PDF_SECURITY_DPI_PRESETS = [72, 96, 120, 150] as const
export type PdfRasterDpiPreset = (typeof PDF_SECURITY_DPI_PRESETS)[number]

export const PDF_SECURITY_LIMITS = {
  maxInputBytes: 100 * 1024 * 1024, // 100 MB
  maxOutputBytes: 150 * 1024 * 1024, // 150 MB
  maxRasterPages: 120,
  maxPagePixels: 25_000_000, // 25 MP per single page
  maxPageEdgePx: 8_192,
  maxTotalRasterPixels: 250_000_000, // 250 MP total across all pages
  maxPasswordLength: 256,
  minJpegQuality: 45,
  maxJpegQuality: 90,
  magicHeaderScanBytes: 1024,
} as const

export type PdfSecurityErrorCode =
  | "emptyFile"
  | "inputTooLarge"
  | "invalidFileType"
  | "invalidPdfHeader"
  | "corruptedPdf"
  | "passwordRequired"
  | "wrongPassword"
  | "passwordMissing"
  | "ownerPasswordRequired"
  | "invalidPasswordChars"
  | "outputTooLarge"
  | "rasterPageLimit"
  | "rasterPixelLimit"
  | "canvasUnavailable"
  | "qpdfLoadFailed"
  | "qpdfFailed"
  | "workerFailed"
  | "timeout"
  | "cancelled"

export class PdfSecurityError extends Error {
  readonly code: PdfSecurityErrorCode
  readonly detail: string

  constructor(code: PdfSecurityErrorCode, detail = "") {
    super(detail ? `${code}: ${detail}` : code)
    this.name = "PdfSecurityError"
    this.code = code
    this.detail = detail
  }
}

export function serializePdfSecurityWorkerError(error: PdfSecurityError): string {
  return `${PDF_SECURITY_WORKER_ERROR_PREFIX}${JSON.stringify({
    code: error.code,
    detail: error.detail,
  })}`
}

export function parsePdfSecurityWorkerError(message: string): PdfSecurityError | null {
  if (!message.startsWith(PDF_SECURITY_WORKER_ERROR_PREFIX)) return null
  try {
    const parsed = JSON.parse(message.slice(PDF_SECURITY_WORKER_ERROR_PREFIX.length)) as {
      code?: PdfSecurityErrorCode
      detail?: string
    }
    if (parsed.code) {
      return new PdfSecurityError(parsed.code, parsed.detail ?? "")
    }
  } catch {
    // Fall through
  }
  return null
}

export type PdfEncryptionStatus = "unencrypted" | "owner-locked" | "user-locked"
export type PdfEncryptionLevel = "aes-256" | "aes-128"
export type PdfPrintPermission = "full" | "low" | "none"
export type PdfModifyPermission = "all" | "annotate" | "form" | "none"
export type PdfModifyCapability = "all" | "annotate" | "form" | "assembly" | "none"

export interface PdfPermissionSummary {
  print: PdfPrintPermission
  extract: boolean
  modify: PdfModifyCapability
  annotate: boolean
  form: boolean
  assemble: boolean
  accessibility: boolean
}

export interface PdfSecurityInspection {
  fileName: string
  fileSize: number
  pdfVersion: string | null
  pageCount: number | null
  status: PdfEncryptionStatus
  encrypted: boolean
  requiresOpenPassword: boolean
  algorithm: string
  keyBits: number
  revision: number
  versionNumber: number
  permissions: PdfPermissionSummary | null
  unlockedWithPassword?: boolean
}

export interface PdfEncryptOptions {
  userPassword: string
  ownerPassword: string
  encryptionLevel: PdfEncryptionLevel
  printPermission: PdfPrintPermission
  allowExtract: boolean
  modifyPermission: PdfModifyPermission
  allowAccessibility: boolean
  inputPassword?: string
}

export interface PdfLosslessCompressOptions {
  objectStreams: boolean
  recompressFlate: boolean
  linearize: boolean
  removeUnreferenced: boolean
  stripMetadata: boolean
  inputPassword?: string
}

export interface PdfRasterCompressOptions {
  dpi: number
  jpegQuality: number
  grayscale: boolean
  inputPassword?: string
}

export interface PdfCompressionStats {
  originalBytes: number
  outputBytes: number
  savedBytes: number
  savedPercent: number
  grewLarger: boolean
}

export type PasswordStrengthLevel = "empty" | "weak" | "fair" | "good" | "strong"

export interface PasswordStrengthResult {
  score: 0 | 1 | 2 | 3 | 4
  level: PasswordStrengthLevel
}

export interface PdfPageGeometry {
  pageNumber: number
  widthPt: number
  heightPt: number
}

export interface PlannedRasterPage {
  pageNumber: number
  widthPt: number
  heightPt: number
  widthPx: number
  heightPx: number
  scale: number
  effectiveDpi: number
  downscaled: boolean
}

export interface RasterCompressionPlan {
  pages: PlannedRasterPage[]
  totalPixels: number
  downscaledCount: number
  dpi: number
  jpegQuality: number
  grayscale: boolean
}

const PDF_MAGIC_BYTES = [0x25, 0x50, 0x44, 0x46, 0x2d] as const // "%PDF-"

/**
 * Check whether the first 1024 bytes contain the `%PDF-` magic header.
 */
export function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.byteLength, PDF_SECURITY_LIMITS.magicHeaderScanBytes)
  if (limit < PDF_MAGIC_BYTES.length) return false
  outer: for (let i = 0; i <= limit - PDF_MAGIC_BYTES.length; i++) {
    for (let j = 0; j < PDF_MAGIC_BYTES.length; j++) {
      if (bytes[i + j] !== PDF_MAGIC_BYTES[j]) continue outer
    }
    return true
  }
  return false
}

/**
 * Extract `%PDF-X.Y` version string from the first 1024 bytes of a PDF file.
 */
export function parsePdfHeaderVersion(bytes: Uint8Array): string | null {
  const limit = Math.min(bytes.byteLength, PDF_SECURITY_LIMITS.magicHeaderScanBytes)
  if (limit < 8) return null
  let ascii = ""
  for (let i = 0; i < limit; i++) {
    const b = bytes[i]
    ascii += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : " "
  }
  const match = ascii.match(/%PDF-(\d+\.\d+)/)
  return match ? match[1] : null
}

/**
 * Synchronously validate PDF file metadata (size + strict MIME bypass defense).
 * If MIME is non-empty and not `application/octet-stream`, it MUST be `application/pdf`.
 * Extension `.pdf` fallback is only permitted when MIME is empty or `application/octet-stream`.
 */
export function validatePdfFile(
  file: Pick<File, "name" | "size" | "type"> | null | undefined,
): void {
  if (!file || typeof file.size !== "number" || file.size <= 0) {
    throw new PdfSecurityError("emptyFile")
  }
  if (file.size > PDF_SECURITY_LIMITS.maxInputBytes) {
    throw new PdfSecurityError("inputTooLarge")
  }
  const mime = (file.type || "").trim().toLowerCase()
  if (mime !== "" && mime !== "application/octet-stream") {
    if (mime !== "application/pdf") {
      throw new PdfSecurityError("invalidFileType", mime)
    }
    return
  }
  const name = (file.name || "").trim()
  if (!/\.pdf$/i.test(name)) {
    throw new PdfSecurityError("invalidFileType", name)
  }
}

/**
 * Read only the first 1024 bytes of a Blob/File to verify the `%PDF-` magic header.
 */
export async function validatePdfFileMagic(
  blob: Blob,
): Promise<{ pdfVersion: string | null }> {
  const headSlice = blob.slice(0, PDF_SECURITY_LIMITS.magicHeaderScanBytes)
  let buffer: ArrayBuffer
  if (typeof headSlice.arrayBuffer === "function") {
    buffer = await headSlice.arrayBuffer()
  } else {
    buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) resolve(reader.result)
        else reject(new PdfSecurityError("invalidPdfHeader"))
      }
      reader.onerror = () => reject(new PdfSecurityError("invalidPdfHeader"))
      reader.readAsArrayBuffer(headSlice)
    })
  }
  const bytes = new Uint8Array(buffer)
  if (!hasPdfMagicHeader(bytes)) {
    throw new PdfSecurityError("invalidPdfHeader")
  }
  return { pdfVersion: parsePdfHeaderVersion(bytes) }
}

/**
 * Strictly unwrap incoming tool transfer payload into a validated PDF File.
 * Rejects raw non-File Blobs with empty or non-`application/pdf` MIME, or exceeding size limits.
 */
export function unwrapIncomingPdfFile(value: unknown): File | null {
  if (!value) return null
  if (typeof File !== "undefined" && value instanceof File) {
    try {
      validatePdfFile(value)
      return value
    } catch {
      return null
    }
  }
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    const mime = (value.type || "").trim().toLowerCase()
    if (
      value.size <= 0 ||
      value.size > PDF_SECURITY_LIMITS.maxInputBytes ||
      mime !== "application/pdf"
    ) {
      return null
    }
    return new File([value], "incoming.pdf", { type: "application/pdf" })
  }
  return null
}

/**
 * Validate password string before passing to QPDF argv.
 * Blocks NUL bytes (which truncate C strings in Emscripten) and excessive length.
 */
export function validatePasswordInput(password: string): void {
  if (typeof password !== "string") {
    throw new PdfSecurityError("invalidPasswordChars")
  }
  if (password.includes("\0")) {
    throw new PdfSecurityError("invalidPasswordChars")
  }
  if (password.length > PDF_SECURITY_LIMITS.maxPasswordLength) {
    throw new PdfSecurityError("invalidPasswordChars")
  }
}

/**
 * Build safe QPDF argv for inspecting encryption and page count.
 * Never interpolates user filenames; always operates on VIRTUAL_INPUT_PATH.
 */
export function buildQpdfInspectArgs(password?: string): string[] {
  const args: string[] = []
  if (password !== undefined && password.length > 0) {
    validatePasswordInput(password)
    args.push(`--password=${password}`)
  }
  args.push("--json", "--json-key=encrypt", "--json-key=pages", VIRTUAL_INPUT_PATH)
  return args
}

/**
 * Build safe QPDF argv for decryption / permission removal (`--decrypt`).
 */
export function buildQpdfDecryptArgs(password?: string): string[] {
  const args: string[] = []
  if (password !== undefined && password.length > 0) {
    validatePasswordInput(password)
    args.push(`--password=${password}`)
  }
  args.push("--decrypt", VIRTUAL_INPUT_PATH, VIRTUAL_OUTPUT_PATH)
  return args
}

/**
 * Build safe QPDF argv for AES-256 / AES-128 encryption and fine-grained permissions.
 * Uses QPDF 12 `--user-password=` / `--owner-password=` / `--bits=` flag syntax so
 * passwords starting with `-` or `--` can never be misinterpreted as CLI options.
 */
export function buildQpdfEncryptArgs(options: PdfEncryptOptions): string[] {
  const userPw = options.userPassword ?? ""
  const ownerPw = options.ownerPassword ?? ""
  validatePasswordInput(userPw)
  validatePasswordInput(ownerPw)

  if (!userPw && !ownerPw) {
    throw new PdfSecurityError("passwordMissing")
  }
  if (userPw && !ownerPw) {
    throw new PdfSecurityError("ownerPasswordRequired")
  }

  const args: string[] = []
  if (options.inputPassword !== undefined && options.inputPassword.length > 0) {
    validatePasswordInput(options.inputPassword)
    args.push(`--password=${options.inputPassword}`)
  }

  const bits = options.encryptionLevel === "aes-128" ? "128" : "256"
  args.push("--encrypt")
  args.push(`--user-password=${userPw}`)
  args.push(`--owner-password=${ownerPw}`)
  args.push(`--bits=${bits}`)
  if (options.encryptionLevel === "aes-128") {
    args.push("--use-aes=y")
  }
  args.push(`--print=${options.printPermission}`)
  args.push(`--extract=${options.allowExtract ? "y" : "n"}`)
  args.push(`--modify=${options.modifyPermission}`)
  args.push(`--accessibility=${options.allowAccessibility ? "y" : "n"}`)
  args.push("--")
  args.push(VIRTUAL_INPUT_PATH)
  args.push(VIRTUAL_OUTPUT_PATH)
  return args
}

/**
 * Build safe QPDF argv for lossless structural recompression.
 */
export function buildQpdfLosslessCompressArgs(options: PdfLosslessCompressOptions): string[] {
  const args: string[] = []
  if (options.inputPassword !== undefined && options.inputPassword.length > 0) {
    validatePasswordInput(options.inputPassword)
    args.push(`--password=${options.inputPassword}`)
  }

  args.push(options.objectStreams ? "--object-streams=generate" : "--object-streams=preserve")
  if (options.recompressFlate) {
    args.push("--recompress-flate", "--compression-level=9", "--compress-streams=y")
  } else {
    args.push("--compress-streams=y")
  }
  if (options.removeUnreferenced) {
    args.push("--remove-unreferenced-resources=yes")
  }
  if (options.linearize) {
    args.push("--linearize")
  }
  args.push(VIRTUAL_INPUT_PATH, VIRTUAL_OUTPUT_PATH)
  return args
}

/**
 * Sanitize QPDF stderr diagnostics: strip virtual FS paths, program name, and
 * any secret password strings so plaintext passwords are NEVER echoed in errors or logs.
 */
export function sanitizeQpdfStderr(stderr: string, secrets: readonly string[] = []): string {
  let cleaned = stderr
    .replace(/\r\n/g, "\n")
    .replace(/this\.program:\s*/gi, "")
    .replaceAll(VIRTUAL_INPUT_PATH, "input.pdf")
    .replaceAll(VIRTUAL_OUTPUT_PATH, "output.pdf")
    .replaceAll(VIRTUAL_WORK_DIR, "")

  for (const secret of secrets) {
    if (secret && secret.length > 0) {
      cleaned = cleaned.replaceAll(secret, "[REDACTED]")
    }
  }
  cleaned = cleaned.replace(/--(user-password|owner-password|password)=[^\s]+/gi, "--$1=[REDACTED]")
  return cleaned.trim().slice(0, 400)
}

/**
 * Classify QPDF non-zero stderr into a typed PdfSecurityErrorCode.
 */
export function classifyQpdfFailure(
  stderr: string,
  hasPasswordSupplied: boolean,
  secrets: readonly string[] = [],
): PdfSecurityError {
  const sanitized = sanitizeQpdfStderr(stderr, secrets)
  if (/invalid password/i.test(stderr)) {
    return new PdfSecurityError(hasPasswordSupplied ? "wrongPassword" : "passwordRequired")
  }
  if (
    /can't find startxref|not a pdf|damaged|xref|premature end|unexpected eof|unable to find trailer|expected dictionary|syntax error/i.test(
      stderr,
    )
  ) {
    return new PdfSecurityError("corruptedPdf", sanitized)
  }
  return new PdfSecurityError("qpdfFailed", sanitized)
}

function formatAlgorithmLabel(params: {
  method?: string
  bits?: number
  R?: number
  V?: number
}): string {
  const method = (params.method || "").toUpperCase()
  const bits = Number(params.bits || 0)
  const rev = Number(params.R || 0)
  if (!method || method === "NONE" || bits === 0) return "None"
  if (method.includes("AESV3") || (method.includes("AES") && bits >= 256)) {
    return rev ? `AES-256 (R${rev})` : "AES-256"
  }
  if (method.includes("AESV2") || (method.includes("AES") && bits === 128)) {
    return rev ? `AES-128 (R${rev})` : "AES-128"
  }
  if (method.includes("RC4")) {
    return bits ? `RC4-${bits}` : "RC4"
  }
  return bits ? `${params.method} (${bits}-bit)` : String(params.method)
}

function deriveModifyCapability(cap: {
  modify?: boolean
  modifyannotations?: boolean
  modifyforms?: boolean
  modifyassembly?: boolean
  modifyother?: boolean
}): PdfModifyCapability {
  if (cap.modify || cap.modifyother) return "all"
  if (cap.modifyannotations) return "annotate"
  if (cap.modifyforms) return "form"
  if (cap.modifyassembly) return "assembly"
  return "none"
}

function derivePrintCapability(cap: {
  printhigh?: boolean
  printlow?: boolean
}): PdfPrintPermission {
  if (cap.printhigh) return "full"
  if (cap.printlow) return "low"
  return "none"
}

interface RawQpdfJson {
  pages?: unknown[]
  encrypt?: {
    encrypted?: boolean
    userpasswordmatched?: boolean
    ownerpasswordmatched?: boolean
    capabilities?: {
      accessibility?: boolean
      extract?: boolean
      modify?: boolean
      modifyannotations?: boolean
      modifyassembly?: boolean
      modifyforms?: boolean
      modifyother?: boolean
      printhigh?: boolean
      printlow?: boolean
    }
    parameters?: {
      P?: number
      R?: number
      V?: number
      bits?: number
      method?: string
      streammethod?: string
      stringmethod?: string
      filemethod?: string
    }
  }
}

/**
 * Parse QPDF `--json --json-key=encrypt --json-key=pages` output into a structured inspection object.
 */
export function parseQpdfInspectionJson(
  jsonText: string,
  meta: {
    fileName: string
    fileSize: number
    pdfVersion: string | null
    unlockedWithPassword?: boolean
  },
): PdfSecurityInspection {
  let parsed: RawQpdfJson
  try {
    parsed = JSON.parse(jsonText) as RawQpdfJson
  } catch {
    throw new PdfSecurityError("corruptedPdf", "Invalid QPDF JSON response")
  }

  const enc = parsed.encrypt
  const encrypted = Boolean(enc?.encrypted)
  const params = enc?.parameters ?? {}
  const cap = enc?.capabilities ?? {}
  const pageCount = Array.isArray(parsed.pages) ? parsed.pages.length : null

  const permissions: PdfPermissionSummary = {
    print: derivePrintCapability(cap),
    extract: Boolean(cap.extract ?? !encrypted),
    modify: deriveModifyCapability(cap),
    annotate: Boolean(cap.modifyannotations ?? cap.modify ?? !encrypted),
    form: Boolean(cap.modifyforms ?? cap.modify ?? !encrypted),
    assemble: Boolean(cap.modifyassembly ?? cap.modify ?? !encrypted),
    accessibility: Boolean(cap.accessibility ?? true),
  }

  let status: PdfEncryptionStatus = "unencrypted"
  if (encrypted) {
    status = meta.unlockedWithPassword ? "user-locked" : "owner-locked"
  }

  return {
    fileName: meta.fileName,
    fileSize: meta.fileSize,
    pdfVersion: meta.pdfVersion,
    pageCount,
    status,
    encrypted,
    requiresOpenPassword: Boolean(encrypted && meta.unlockedWithPassword),
    algorithm: encrypted ? formatAlgorithmLabel(params) : "None",
    keyBits: encrypted ? Number(params.bits ?? 0) : 0,
    revision: encrypted ? Number(params.R ?? 0) : 0,
    versionNumber: encrypted ? Number(params.V ?? 0) : 0,
    permissions,
    unlockedWithPassword: meta.unlockedWithPassword,
  }
}

/**
 * Parse QPDF `--show-encryption` plain text output as a fallback / reference parser.
 */
export function parseQpdfShowEncryptionText(
  text: string,
): {
  encrypted: boolean
  revision: number
  versionNumber: number
  keyBits: number
  algorithm: string
  permissions: PdfPermissionSummary | null
} {
  const normalized = text.replace(/\r\n/g, "\n")
  if (/file is not encrypted/i.test(normalized)) {
    return {
      encrypted: false,
      revision: 0,
      versionNumber: 0,
      keyBits: 0,
      algorithm: "None",
      permissions: {
        print: "full",
        extract: true,
        modify: "all",
        annotate: true,
        form: true,
        assemble: true,
        accessibility: true,
      },
    }
  }

  const revMatch = normalized.match(/^R\s*=\s*(\d+)/im)
  const verMatch = normalized.match(/^V\s*=\s*(\d+)/im)
  const r = revMatch ? Number(revMatch[1]) : 0
  const v = verMatch ? Number(verMatch[1]) : 0
  const methodMatch = normalized.match(/stream encryption method:\s*([^\n]+)/i)
  const rawMethod = methodMatch ? methodMatch[1].trim() : ""

  let keyBits = 0
  if (r >= 5 || v >= 5 || /AESv3/i.test(rawMethod)) keyBits = 256
  else if (r === 3 || r === 4 || v === 4 || /AESv2/i.test(rawMethod)) keyBits = 128
  else if (r === 2 || v === 1) keyBits = 40

  const boolField = (pattern: RegExp, fallback: boolean): boolean => {
    const m = normalized.match(pattern)
    if (!m) return fallback
    return /^(allowed|yes|true)$/i.test(m[1].trim())
  }

  const extract = boolField(/^extract\s+for\s+accessibility:\s*([^\n]+)/im, true)
  const extractContent = boolField(/^extract(?:\s+text)?:\s*([^\n]+)/im, false)
  const printFullAllowed = boolField(/^print\s+full:\s*([^\n]+)/im, false)
  const printLowAllowed = boolField(/^print\s+low\s+resolution:\s*([^\n]+)/im, false)
  const printGenericMatch = normalized.match(/^print:\s*([^\n]+)/im)
  let print: PdfPrintPermission = "none"
  if (printFullAllowed) {
    print = "full"
  } else if (printLowAllowed) {
    print = "low"
  } else if (printGenericMatch) {
    const rawPrint = printGenericMatch[1].trim().toLowerCase()
    if (/^(full|allowed|yes)$/.test(rawPrint)) print = "full"
    else if (/^low/.test(rawPrint)) print = "low"
  }

  const annotate = boolField(/^modify\s+annotations:\s*([^\n]+)/im, false)
  const form = boolField(/^modify\s+forms?:\s*([^\n]+)/im, false)
  const assemble = boolField(/^modify\s+assembly:\s*([^\n]+)/im, false)
  const modifyOther = boolField(/^modify\s+other:\s*([^\n]+)/im, false)

  const modify: PdfModifyCapability = modifyOther
    ? "all"
    : annotate
      ? "annotate"
      : form
        ? "form"
        : assemble
          ? "assembly"
          : "none"

  return {
    encrypted: true,
    revision: r,
    versionNumber: v,
    keyBits,
    algorithm: formatAlgorithmLabel({ method: rawMethod, bits: keyBits, R: r, V: v }),
    permissions: {
      print,
      extract: extractContent,
      modify,
      annotate,
      form,
      assemble,
      accessibility: extract,
    },
  }
}

/**
 * Create a locked inspection summary when QPDF reports `invalid password` during initial probe.
 */
export function buildLockedPdfInspection(meta: {
  fileName: string
  fileSize: number
  pdfVersion: string | null
}): PdfSecurityInspection {
  return {
    fileName: meta.fileName,
    fileSize: meta.fileSize,
    pdfVersion: meta.pdfVersion,
    pageCount: null,
    status: "user-locked",
    encrypted: true,
    requiresOpenPassword: true,
    algorithm: "Encrypted",
    keyBits: 0,
    revision: 0,
    versionNumber: 0,
    permissions: null,
    unlockedWithPassword: false,
  }
}

/**
 * Compute honest compression statistics, clearly flagging when output grew larger or stayed unchanged.
 */
export function computeCompressionStats(
  originalBytes: number,
  outputBytes: number,
): PdfCompressionStats {
  const safeOriginal = Math.max(0, Math.floor(originalBytes))
  const safeOutput = Math.max(0, Math.floor(outputBytes))
  const savedBytes = safeOriginal - safeOutput
  const savedPercent =
    safeOriginal > 0 ? Math.round((savedBytes / safeOriginal) * 1000) / 10 : 0
  return {
    originalBytes: safeOriginal,
    outputBytes: safeOutput,
    savedBytes,
    savedPercent,
    grewLarger: safeOutput >= safeOriginal,
  }
}

/**
 * Evaluate password strength locally without external dependencies.
 */
export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  if (!password) return { score: 0, level: "empty" }
  let classes = 0
  if (/[a-z]/.test(password)) classes++
  if (/[A-Z]/.test(password)) classes++
  if (/\d/.test(password)) classes++
  if (/[^a-zA-Z0-9]/.test(password)) classes++

  let points = 0
  if (password.length >= 6) points++
  if (password.length >= 10) points++
  if (password.length >= 14) points++
  if (classes >= 2) points++
  if (classes >= 3) points++
  if (classes >= 4 && password.length >= 12) points++

  if (password.length < 6 || points <= 1) return { score: 1, level: "weak" }
  if (points <= 2) return { score: 2, level: "fair" }
  if (points <= 4) return { score: 3, level: "good" }
  return { score: 4, level: "strong" }
}

/**
 * Generate a cryptographically strong owner password locally using Web Crypto.
 */
export function generateStrongOwnerPassword(length = 20): string {
  const charset = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*"
  const safeLen = Math.max(12, Math.min(64, Math.floor(length)))
  const randomBytes = new Uint8Array(safeLen)
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(randomBytes)
  } else {
    for (let i = 0; i < safeLen; i++) {
      randomBytes[i] = Math.floor(Math.random() * 256)
    }
  }
  let out = ""
  for (let i = 0; i < safeLen; i++) {
    out += charset[randomBytes[i] % charset.length]
  }
  return out
}

/**
 * Build a sanitized output `.pdf` filename from the original file name and operation suffix.
 */
export function buildPdfSecurityOutputFileName(
  originalName: string,
  suffix: string,
): string {
  const withoutExt = (originalName || "document")
    .replace(/\.pdf$/i, "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
    .replace(/^[.\-_]+|[.\-_]+$/g, "")
    .trim()
  const safeStem = (withoutExt || "document").slice(0, 80)
  const safeSuffix = suffix.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "output"
  return `${safeStem}_${safeSuffix}.pdf`
}

/**
 * Plan raster compression page dimensions with strict per-page and total pixel OOM guardrails.
 */
export function planRasterCompressionBudget(
  pages: readonly PdfPageGeometry[],
  options: Pick<PdfRasterCompressOptions, "dpi" | "jpegQuality" | "grayscale">,
): RasterCompressionPlan {
  if (!pages.length) {
    throw new PdfSecurityError("corruptedPdf", "PDF contains no pages")
  }
  if (pages.length > PDF_SECURITY_LIMITS.maxRasterPages) {
    throw new PdfSecurityError(
      "rasterPageLimit",
      `${pages.length} > ${PDF_SECURITY_LIMITS.maxRasterPages}`,
    )
  }

  const dpi = Math.max(50, Math.min(200, Math.round(options.dpi || 120)))
  const jpegQuality = Math.max(
    PDF_SECURITY_LIMITS.minJpegQuality,
    Math.min(PDF_SECURITY_LIMITS.maxJpegQuality, Math.round(options.jpegQuality || 75)),
  )

  const planned: PlannedRasterPage[] = []
  let totalPixels = 0
  let downscaledCount = 0

  for (const page of pages) {
    const widthPt = Math.max(1, Number(page.widthPt) || 595)
    const heightPt = Math.max(1, Number(page.heightPt) || 842)
    let scale = dpi / 72
    let widthPx = Math.max(1, Math.round(widthPt * scale))
    let heightPx = Math.max(1, Math.round(heightPt * scale))
    let downscaled = false

    const edgeRatio = Math.max(
      widthPx / PDF_SECURITY_LIMITS.maxPageEdgePx,
      heightPx / PDF_SECURITY_LIMITS.maxPageEdgePx,
    )
    if (edgeRatio > 1) {
      scale /= edgeRatio
      widthPx = Math.max(1, Math.floor(widthPt * scale))
      heightPx = Math.max(1, Math.floor(heightPt * scale))
      downscaled = true
    }

    const pixels = widthPx * heightPx
    if (pixels > PDF_SECURITY_LIMITS.maxPagePixels) {
      const factor = Math.sqrt(PDF_SECURITY_LIMITS.maxPagePixels / pixels)
      scale *= factor
      widthPx = Math.max(1, Math.floor(widthPt * scale))
      heightPx = Math.max(1, Math.floor(heightPt * scale))
      downscaled = true
    }

    totalPixels += widthPx * heightPx
    if (totalPixels > PDF_SECURITY_LIMITS.maxTotalRasterPixels) {
      throw new PdfSecurityError(
        "rasterPixelLimit",
        `${totalPixels} > ${PDF_SECURITY_LIMITS.maxTotalRasterPixels}`,
      )
    }

    if (downscaled) downscaledCount++
    planned.push({
      pageNumber: page.pageNumber,
      widthPt,
      heightPt,
      widthPx,
      heightPx,
      scale,
      effectiveDpi: Math.max(1, Math.round(scale * 72)),
      downscaled,
    })
  }

  return {
    pages: planned,
    totalPixels,
    downscaledCount,
    dpi,
    jpegQuality,
    grayscale: Boolean(options.grayscale),
  }
}

/**
 * Strip Document Info and Catalog/Page XMP metadata streams via `pdf-lib`.
 */
export async function stripPdfMetadataBytes(
  bytes: Uint8Array,
  maxOutputBytes: number = PDF_SECURITY_LIMITS.maxOutputBytes,
): Promise<Uint8Array<ArrayBuffer>> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  doc.setTitle("")
  doc.setAuthor("")
  doc.setSubject("")
  doc.setKeywords([])
  doc.setCreator("")
  doc.setProducer("")
  const catalog = doc.catalog
  if (catalog.has(PDFName.of("Metadata"))) {
    catalog.delete(PDFName.of("Metadata"))
  }
  if (catalog.has(PDFName.of("PieceInfo"))) {
    catalog.delete(PDFName.of("PieceInfo"))
  }
  for (const page of doc.getPages()) {
    if (page.node.has(PDFName.of("Metadata"))) {
      page.node.delete(PDFName.of("Metadata"))
    }
    if (page.node.has(PDFName.of("PieceInfo"))) {
      page.node.delete(PDFName.of("PieceInfo"))
    }
  }
  const saved = await doc.save({ useObjectStreams: false })
  if (saved.byteLength > maxOutputBytes) {
    throw new PdfSecurityError("outputTooLarge")
  }
  const copied = new Uint8Array(saved.byteLength)
  copied.set(saved)
  return copied
}

export interface RasterAssembledPageInput {
  widthPt: number
  heightPt: number
  jpegBytes: Uint8Array
}

/**
 * Assemble JPEG-rasterized pages back into a compact PDF document via `pdf-lib`.
 */
export async function assembleRasterizedPdfBytes(
  pages: readonly RasterAssembledPageInput[],
  onProgress?: (completed: number, total: number) => void,
): Promise<Uint8Array<ArrayBuffer>> {
  const outDoc = await PDFDocument.create()
  for (let i = 0; i < pages.length; i++) {
    const item = pages[i]
    const embedded = await outDoc.embedJpg(item.jpegBytes)
    const page = outDoc.addPage([item.widthPt, item.heightPt])
    page.drawImage(embedded, {
      x: 0,
      y: 0,
      width: item.widthPt,
      height: item.heightPt,
    })
    onProgress?.(i + 1, pages.length)
  }
  const saved = await outDoc.save({ useObjectStreams: true })
  if (saved.byteLength > PDF_SECURITY_LIMITS.maxOutputBytes) {
    throw new PdfSecurityError("outputTooLarge")
  }
  const copied = new Uint8Array(saved.byteLength)
  copied.set(saved)
  return copied
}

/**
 * Create a lightweight multi-page sample PDF for instant local testing.
 */
export async function createSampleSecurityPdfBytes(): Promise<Uint8Array<ArrayBuffer>> {
  const doc = await PDFDocument.create()
  doc.setTitle("Sample Security & Compression Report")
  doc.setAuthor("Local Tool Station")
  doc.setSubject("QPDF AES-256 Encryption, Unlock & Compression Demo")
  doc.setKeywords(["pdf", "qpdf", "aes-256", "compress", "security"])
  doc.setCreator("Tool Station Sample Generator")

  for (let p = 1; p <= 3; p++) {
    const page = doc.addPage([595, 842])
    page.drawText(`PDF Security & Compression Demo - Page ${p} / 3`, {
      x: 56,
      y: 770,
      size: 18,
    })
    for (let row = 0; row < 24; row++) {
      page.drawText(
        `Section ${p}.${row + 1} - Local browser WASM QPDF test payload for AES-256 encryption and lossless object stream compression.`,
        {
          x: 56,
          y: 720 - row * 24,
          size: 10,
        },
      )
    }
  }

  // Save without object streams so lossless compression demonstrates measurable optimization
  const saved = await doc.save({ useObjectStreams: false })
  if (saved.byteLength > PDF_SECURITY_LIMITS.maxOutputBytes) {
    throw new PdfSecurityError("outputTooLarge")
  }
  const copied = new Uint8Array(saved.byteLength)
  copied.set(saved)
  return copied
}
