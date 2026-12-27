import { sm2, sm4 } from "sm-crypto"

import { bytesToBase64, bytesToHex } from "@/lib/binary"

/**
 * SM2 椭圆曲线推荐参数（GM/T 0003.5-2012 / GB/T 32918.5-2017）
 * y^2 = x^3 + a*x + b (mod p)
 */
export const SM2_CURVE_P = BigInt(
  "0xFFFFFFFEFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00000000FFFFFFFFFFFFFFFF",
)
export const SM2_CURVE_A = BigInt(
  "0xFFFFFFFEFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00000000FFFFFFFFFFFFFFFC",
)
export const SM2_CURVE_B = BigInt(
  "0x28E9FA9E9D9F5E344D5A9E4BCF6509A7F39789F515AB8F92DDBCBD414D940E93",
)
export const SM2_CURVE_N = BigInt(
  "0xFFFFFFFEFFFFFFFFFFFFFFFFFFFFFFFF7203DF6B21C6052B53BBF40939D54123",
)
const BIG_ZERO = BigInt(0)
const BIG_ONE = BigInt(1)
const BIG_TWO = BigInt(2)
const BIG_FOUR = BigInt(4)
const SM2_SQRT_EXP = (SM2_CURVE_P + BIG_ONE) / BIG_FOUR

export const SM2_DEFAULT_USER_ID = "1234567812345678"

export const GM_CRYPTO_LIMITS = {
  maxSm2InputBytes: 256 * 1024,
  maxSm4InputBytes: 1 * 1024 * 1024,
  maxSm4AadBytes: 256 * 1024,
  maxUserIdBytes: 8191,
  maxTextFileBytes: 1 * 1024 * 1024,
  sm4KeyBytes: 16,
  sm4BlockBytes: 16,
  sm4IvBytes: 16,
  sm4GcmDefaultNonceBytes: 12,
  sm4GcmTagBytes: 16,
} as const

export type GmDataEncoding = "utf8" | "hex" | "base64"
export type GmBinaryEncoding = "hex" | "base64"
export type Sm2PublicKeyFormat = "uncompressed" | "compressed" | "raw"
export type Sm2CipherOrder = "C1C3C2" | "C1C2C3"
export type Sm2CipherFormat = "hex" | "base64" | "asn1-hex" | "asn1-base64"
export type Sm2SignatureFormat = "raw-hex" | "raw-base64" | "der-hex" | "der-base64"
export type Sm4Mode = "ECB" | "CBC" | "CTR" | "GCM"
export type Sm4Padding = "pkcs7" | "zero" | "none"
export type Sm4GcmTagLayout = "appended" | "detached"

export type GmCryptoErrorCode =
  | "emptyInput"
  | "inputTooLarge"
  | "invalidHex"
  | "invalidBase64"
  | "invalidUtf8Output"
  | "invalidSm2PrivateKey"
  | "invalidSm2PublicKey"
  | "invalidSm2Ciphertext"
  | "missing04Prefix"
  | "unexpected04Prefix"
  | "invalidAsn1Der"
  | "sm2DecryptFailed"
  | "invalidUserIdTooLong"
  | "invalidSm2Signature"
  | "invalidSm4KeyLength"
  | "invalidSm4IvLength"
  | "invalidSm4NonceLength"
  | "sm4BlockLengthRequired"
  | "sm4InvalidPadding"
  | "sm4GcmTagMissing"
  | "sm4GcmTagLength"
  | "sm4GcmAuthFailed"
  | "aadTooLarge"

export class GmCryptoError extends Error {
  readonly code: GmCryptoErrorCode
  readonly detail?: string

  constructor(code: GmCryptoErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = "GmCryptoError"
    this.code = code
    this.detail = detail
  }
}

export interface Sm2PublicKeyInfo {
  detectedFormat: Sm2PublicKeyFormat
  uncompressed: string
  compressed: string
  rawXY: string
  x: string
  y: string
  yParity: "even" | "odd"
}

export interface Sm2KeyPair extends Sm2PublicKeyInfo {
  privateKey: string
}

export interface Sm2EncryptOptions {
  plaintext: string
  plaintextEncoding: GmDataEncoding
  publicKey: string
  order: Sm2CipherOrder
  outputFormat: Sm2CipherFormat
  include04Prefix: boolean
  uppercaseHex?: boolean
}

export interface Sm2EncryptResult {
  output: string
  rawBytesLength: number
  c1X: string
  c1Y: string
  c3Hex: string
  c2ByteLength: number
  has04Prefix: boolean
}

export interface Sm2DecryptOptions {
  ciphertext: string
  ciphertextFormat: Sm2CipherFormat
  include04Prefix: boolean
  order: Sm2CipherOrder
  privateKey: string
  outputEncoding: GmDataEncoding
  uppercaseHex?: boolean
}

export interface Sm2DecryptResult {
  plaintext: string
  plaintextBytes: Uint8Array
  c1X: string
  c1Y: string
  c3Hex: string
  c2ByteLength: number
}

export interface Sm2SignOptions {
  message: string
  messageEncoding: GmDataEncoding
  privateKey: string
  useSm3Hash: boolean
  userId: string
  outputFormat: Sm2SignatureFormat
  uppercaseHex?: boolean
}

export interface Sm2SignResult {
  signature: string
  rHex: string
  sHex: string
  rawHex: string
  rawBase64: string
  derHex: string
  derBase64: string
  derivedPublicKey: string
}

export interface Sm2VerifyOptions {
  message: string
  messageEncoding: GmDataEncoding
  signature: string
  signatureFormat: Sm2SignatureFormat
  publicKey: string
  useSm3Hash: boolean
  userId: string
}

export interface Sm2VerifyResult {
  valid: boolean
  rHex: string | null
  sHex: string | null
  normalizedPublicKey: string
  failureReason?: "signatureFormat" | "signatureMismatch"
}

export interface Sm4EncryptOptions {
  plaintext: string
  plaintextEncoding: GmDataEncoding
  key: string
  keyEncoding: GmDataEncoding
  mode: Sm4Mode
  padding: Sm4Padding
  iv?: string
  ivEncoding?: GmDataEncoding
  aad?: string
  aadEncoding?: GmDataEncoding
  outputEncoding: GmBinaryEncoding
  gcmTagLayout?: Sm4GcmTagLayout
  uppercaseHex?: boolean
}

export interface Sm4EncryptResult {
  output: string
  ciphertextOnly: string
  tag: string | null
  ciphertextBytes: Uint8Array
  tagBytes: Uint8Array | null
}

export interface Sm4DecryptOptions {
  ciphertext: string
  ciphertextEncoding: GmBinaryEncoding
  key: string
  keyEncoding: GmDataEncoding
  mode: Sm4Mode
  padding: Sm4Padding
  iv?: string
  ivEncoding?: GmDataEncoding
  aad?: string
  aadEncoding?: GmDataEncoding
  gcmTagLayout?: Sm4GcmTagLayout
  gcmTag?: string
  gcmTagEncoding?: GmBinaryEncoding
  outputEncoding: GmDataEncoding
  uppercaseHex?: boolean
}

export interface Sm4DecryptResult {
  plaintext: string
  plaintextBytes: Uint8Array
  tagVerified: boolean | null
}

const utf8Encoder = new TextEncoder()
const utf8StrictDecoder = new TextDecoder("utf-8", { fatal: true })

function getWebCrypto(): Crypto {
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.getRandomValues === "function") {
    return globalThis.crypto
  }
  throw new Error("Web Crypto CSPRNG is unavailable")
}

export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length)
  if (length > 0) {
    getWebCrypto().getRandomValues(bytes)
  }
  return bytes
}

export function randomHex(byteLength: number): string {
  return bytesToHex(randomBytes(byteLength))
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i]
  }
  return diff === 0
}

function stripHexPrefixAndWhitespace(input: string): string {
  const compact = input.replace(/\s+/g, "")
  if (compact.startsWith("0x") || compact.startsWith("0X")) {
    return compact.slice(2)
  }
  return compact
}

export function parseHexStrict(input: string, allowEmpty = false): Uint8Array {
  const normalized = stripHexPrefixAndWhitespace(input)
  if (normalized.length === 0) {
    if (allowEmpty) return new Uint8Array(0)
    throw new GmCryptoError("emptyInput")
  }
  if (normalized.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(normalized)) {
    throw new GmCryptoError("invalidHex")
  }
  const bytes = new Uint8Array(normalized.length / 2)
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(normalized.slice(i * 2, i * 2 + 2), 16)
  }
  return bytes
}

export function parseBase64Strict(input: string, allowEmpty = false): Uint8Array {
  const compact = input.replace(/\s+/g, "")
  if (compact.length === 0) {
    if (allowEmpty) return new Uint8Array(0)
    throw new GmCryptoError("emptyInput")
  }

  // 支持标准 Base64 与 Base64URL，拒绝纯 '='、尾部 >2 个 '='、中间出现 '='、length % 4 === 1
  const normalized = compact.replace(/-/g, "+").replace(/_/g, "/")
  const match = /^([A-Za-z0-9+/]*)(={0,2})$/.exec(normalized)
  if (!match) {
    throw new GmCryptoError("invalidBase64")
  }
  const body = match[1]
  const padding = match[2]
  if (body.length === 0) {
    throw new GmCryptoError("invalidBase64")
  }
  if (padding.length > 0 && normalized.length % 4 !== 0) {
    throw new GmCryptoError("invalidBase64")
  }
  if (normalized.length % 4 === 1) {
    throw new GmCryptoError("invalidBase64")
  }

  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), "=")
  // 校验末尾多余比特必须为 0（避免非规范 Base64 编码）
  if (padded.endsWith("==")) {
    const lastChar = padded[padded.length - 3]
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    const val = alphabet.indexOf(lastChar)
    if (val < 0 || (val & 0x0f) !== 0) {
      throw new GmCryptoError("invalidBase64")
    }
  } else if (padded.endsWith("=")) {
    const lastChar = padded[padded.length - 2]
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    const val = alphabet.indexOf(lastChar)
    if (val < 0 || (val & 0x03) !== 0) {
      throw new GmCryptoError("invalidBase64")
    }
  }

  try {
    const binary = atob(padded)
    const out = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i)
    }
    return out
  } catch {
    throw new GmCryptoError("invalidBase64")
  }
}

export function decodeDataInput(input: string, encoding: GmDataEncoding, allowEmpty = true): Uint8Array {
  if (encoding === "utf8") {
    if (!allowEmpty && input.length === 0) {
      throw new GmCryptoError("emptyInput")
    }
    return utf8Encoder.encode(input)
  }
  if (encoding === "hex") {
    return parseHexStrict(input, allowEmpty)
  }
  return parseBase64Strict(input, allowEmpty)
}

export function encodeDataOutput(
  bytes: Uint8Array,
  encoding: GmDataEncoding,
  uppercaseHex = false,
): string {
  if (encoding === "hex") {
    const hex = bytesToHex(bytes)
    return uppercaseHex ? hex.toUpperCase() : hex
  }
  if (encoding === "base64") {
    return bytesToBase64(bytes)
  }
  try {
    return utf8StrictDecoder.decode(bytes)
  } catch {
    throw new GmCryptoError("invalidUtf8Output")
  }
}

export function tryMeasureInputBytes(input: string, encoding: GmDataEncoding): number | null {
  try {
    return decodeDataInput(input, encoding, true).length
  } catch {
    return null
  }
}

function formatHexCase(hex: string, uppercase?: boolean): string {
  return uppercase ? hex.toUpperCase() : hex.toLowerCase()
}

// ============================================================================
// BigInt 有限域与 SM2 椭圆曲线严格校验
// ============================================================================

function modP(value: bigint): bigint {
  const result = value % SM2_CURVE_P
  return result >= BIG_ZERO ? result : result + SM2_CURVE_P
}

function modPow(base: bigint, exp: bigint, modulus: bigint): bigint {
  let result = BIG_ONE
  let b = ((base % modulus) + modulus) % modulus
  let e = exp
  while (e > BIG_ZERO) {
    if ((e & BIG_ONE) === BIG_ONE) {
      result = (result * b) % modulus
    }
    b = (b * b) % modulus
    e >>= BIG_ONE
  }
  return result
}

function isPointOnSm2Curve(x: bigint, y: bigint): boolean {
  if (x < BIG_ZERO || x >= SM2_CURVE_P || y < BIG_ZERO || y >= SM2_CURVE_P) {
    return false
  }
  const lhs = modP(y * y)
  const rhs = modP(modP(modP(x * x) * x) + modP(SM2_CURVE_A * x) + SM2_CURVE_B)
  return lhs === rhs
}

function bigintToFixedHex32(value: bigint): string {
  return value.toString(16).padStart(64, "0")
}

// ============================================================================
// Tab 1: SM2 密钥对生成、私钥推公钥、公钥 3 种格式互转
// ============================================================================

export function validateSm2PrivateKey(input: string): string {
  const hex = stripHexPrefixAndWhitespace(input)
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new GmCryptoError("invalidSm2PrivateKey")
  }
  const d = BigInt(`0x${hex}`)
  // GM/T 0003-2012 要求 1 <= d <= n - 2（即 0 < d < n - 1）
  if (d <= BIG_ZERO || d >= SM2_CURVE_N - BIG_ONE) {
    throw new GmCryptoError("invalidSm2PrivateKey")
  }
  return hex.toLowerCase()
}

export function parseAndConvertSm2PublicKey(input: string): Sm2PublicKeyInfo {
  const hex = stripHexPrefixAndWhitespace(input).toLowerCase()
  if (!/^[0-9a-f]+$/.test(hex)) {
    throw new GmCryptoError("invalidSm2PublicKey")
  }

  let detectedFormat: Sm2PublicKeyFormat
  let xHex: string
  let yHex: string

  if (hex.length === 130 && hex.startsWith("04")) {
    detectedFormat = "uncompressed"
    xHex = hex.slice(2, 66)
    yHex = hex.slice(66, 130)
  } else if (hex.length === 128) {
    detectedFormat = "raw"
    xHex = hex.slice(0, 64)
    yHex = hex.slice(64, 128)
  } else if (hex.length === 66 && (hex.startsWith("02") || hex.startsWith("03"))) {
    detectedFormat = "compressed"
    xHex = hex.slice(2, 66)
    const x = BigInt(`0x${xHex}`)
    if (x < BIG_ZERO || x >= SM2_CURVE_P) {
      throw new GmCryptoError("invalidSm2PublicKey")
    }
    const rhs = modP(modP(modP(x * x) * x) + modP(SM2_CURVE_A * x) + SM2_CURVE_B)
    let y = modPow(rhs, SM2_SQRT_EXP, SM2_CURVE_P)
    if (modP(y * y) !== rhs) {
      throw new GmCryptoError("invalidSm2PublicKey")
    }
    const wantOdd = hex.startsWith("03")
    const isOdd = (y & BIG_ONE) === BIG_ONE
    if (isOdd !== wantOdd) {
      y = y === BIG_ZERO ? BIG_ZERO : SM2_CURVE_P - y
    }
    if (!isPointOnSm2Curve(x, y)) {
      throw new GmCryptoError("invalidSm2PublicKey")
    }
    yHex = bigintToFixedHex32(y)
  } else {
    throw new GmCryptoError("invalidSm2PublicKey")
  }

  const x = BigInt(`0x${xHex}`)
  const y = BigInt(`0x${yHex}`)
  if (!isPointOnSm2Curve(x, y)) {
    throw new GmCryptoError("invalidSm2PublicKey")
  }

  const yParity: "even" | "odd" = (y & BIG_ONE) === BIG_ONE ? "odd" : "even"
  const compressedPrefix = yParity === "odd" ? "03" : "02"

  return {
    detectedFormat,
    uncompressed: `04${xHex}${yHex}`,
    compressed: `${compressedPrefix}${xHex}`,
    rawXY: `${xHex}${yHex}`,
    x: xHex,
    y: yHex,
    yParity,
  }
}

export function deriveSm2PublicKey(privateKeyInput: string): Sm2KeyPair {
  const privateKey = validateSm2PrivateKey(privateKeyInput)
  const uncompressed = sm2.getPublicKeyFromPrivateKey(privateKey).toLowerCase()
  const pubInfo = parseAndConvertSm2PublicKey(uncompressed)
  return {
    privateKey,
    ...pubInfo,
  }
}

export function generateSm2KeyPair(): Sm2KeyPair {
  // 使用 Web Crypto CSPRNG 拒绝采样生成严格满足 0 < d < n - 1 的 SM2 私钥
  for (let attempt = 0; attempt < 64; attempt++) {
    const candidateHex = bytesToHex(randomBytes(32))
    const d = BigInt(`0x${candidateHex}`)
    if (d > BIG_ZERO && d < SM2_CURVE_N - BIG_ONE) {
      return deriveSm2PublicKey(candidateHex)
    }
  }
  // 极端退路（概率 < 2^-512）
  const fallback = sm2.generateKeyPairHex()
  return deriveSm2PublicKey(fallback.privateKey)
}

// ============================================================================
// 严格 ASN.1 DER 编解码（SM2Cipher 与 SM2Signature）
// ============================================================================

function encodeDerLength(length: number): Uint8Array {
  if (length < 0x80) {
    return Uint8Array.of(length)
  }
  const bytes: number[] = []
  let remaining = length
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff)
    remaining >>>= 8
  }
  return Uint8Array.from([0x80 | bytes.length, ...bytes])
}

function concatUint8Arrays(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0
  for (const part of parts) total += part.length
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function encodeDerUnsignedInteger(rawBigEndian: Uint8Array): Uint8Array {
  let start = 0
  while (start < rawBigEndian.length - 1 && rawBigEndian[start] === 0) {
    start++
  }
  const trimmed = rawBigEndian.subarray(start)
  const value =
    trimmed.length > 0 && (trimmed[0] & 0x80) !== 0
      ? concatUint8Arrays([Uint8Array.of(0x00), trimmed])
      : trimmed.length === 0
        ? Uint8Array.of(0x00)
        : trimmed
  return concatUint8Arrays([Uint8Array.of(0x02), encodeDerLength(value.length), value])
}

function encodeDerOctetString(bytes: Uint8Array): Uint8Array {
  return concatUint8Arrays([Uint8Array.of(0x04), encodeDerLength(bytes.length), bytes])
}

function encodeDerSequence(items: readonly Uint8Array[]): Uint8Array {
  const body = concatUint8Arrays(items)
  return concatUint8Arrays([Uint8Array.of(0x30), encodeDerLength(body.length), body])
}

interface ParsedDerTlv {
  tag: number
  value: Uint8Array
  nextOffset: number
}

function readDerTlv(bytes: Uint8Array, offset: number): ParsedDerTlv {
  if (offset + 2 > bytes.length) {
    throw new GmCryptoError("invalidAsn1Der", "truncated TLV header")
  }
  const tag = bytes[offset]
  const firstLen = bytes[offset + 1]
  let len = 0
  let valueStart = offset + 2

  if (firstLen < 0x80) {
    len = firstLen
  } else {
    const numBytes = firstLen & 0x7f
    if (numBytes === 0 || numBytes > 4) {
      throw new GmCryptoError("invalidAsn1Der", "invalid DER length octets")
    }
    if (offset + 2 + numBytes > bytes.length) {
      throw new GmCryptoError("invalidAsn1Der", "truncated DER length")
    }
    if (bytes[offset + 2] === 0x00) {
      throw new GmCryptoError("invalidAsn1Der", "non-minimal DER length")
    }
    for (let i = 0; i < numBytes; i++) {
      len = (len << 8) | bytes[offset + 2 + i]
    }
    if (len < 0x80) {
      throw new GmCryptoError("invalidAsn1Der", "long-form DER length under 128")
    }
    valueStart = offset + 2 + numBytes
  }

  const valueEnd = valueStart + len
  if (valueEnd > bytes.length) {
    throw new GmCryptoError("invalidAsn1Der", "DER value truncated")
  }
  return {
    tag,
    value: bytes.subarray(valueStart, valueEnd),
    nextOffset: valueEnd,
  }
}

function decodeDerPositiveInteger32(tlv: ParsedDerTlv): Uint8Array {
  if (tlv.tag !== 0x02 || tlv.value.length === 0) {
    throw new GmCryptoError("invalidAsn1Der", "expected DER INTEGER")
  }
  const v = tlv.value
  if ((v[0] & 0x80) !== 0) {
    throw new GmCryptoError("invalidAsn1Der", "negative DER INTEGER")
  }
  if (v[0] === 0x00 && v.length > 1 && (v[1] & 0x80) === 0) {
    throw new GmCryptoError("invalidAsn1Der", "non-minimal leading zero in DER INTEGER")
  }
  const stripped = v[0] === 0x00 && v.length > 1 ? v.subarray(1) : v
  if (stripped.length > 32) {
    throw new GmCryptoError("invalidAsn1Der", "DER INTEGER exceeds 32 bytes")
  }
  const out = new Uint8Array(32)
  out.set(stripped, 32 - stripped.length)
  return out
}

export function encodeSm2CipherAsn1Der(
  c1X: Uint8Array,
  c1Y: Uint8Array,
  c3: Uint8Array,
  c2: Uint8Array,
): Uint8Array {
  return encodeDerSequence([
    encodeDerUnsignedInteger(c1X),
    encodeDerUnsignedInteger(c1Y),
    encodeDerOctetString(c3),
    encodeDerOctetString(c2),
  ])
}

export function decodeSm2CipherAsn1Der(derBytes: Uint8Array): {
  c1X: Uint8Array
  c1Y: Uint8Array
  c3: Uint8Array
  c2: Uint8Array
} {
  const seq = readDerTlv(derBytes, 0)
  if (seq.tag !== 0x30 || seq.nextOffset !== derBytes.length) {
    throw new GmCryptoError("invalidAsn1Der", "invalid outer SEQUENCE")
  }
  const body = seq.value
  const xTlv = readDerTlv(body, 0)
  const c1X = decodeDerPositiveInteger32(xTlv)
  const yTlv = readDerTlv(body, xTlv.nextOffset)
  const c1Y = decodeDerPositiveInteger32(yTlv)
  const c3Tlv = readDerTlv(body, yTlv.nextOffset)
  if (c3Tlv.tag !== 0x04 || c3Tlv.value.length !== 32) {
    throw new GmCryptoError("invalidAsn1Der", "HASH OCTET STRING must be 32 bytes")
  }
  const c2Tlv = readDerTlv(body, c3Tlv.nextOffset)
  if (c2Tlv.tag !== 0x04 || c2Tlv.value.length === 0) {
    throw new GmCryptoError("invalidAsn1Der", "CipherText OCTET STRING must be non-empty")
  }
  if (c2Tlv.nextOffset !== body.length) {
    throw new GmCryptoError("invalidAsn1Der", "trailing bytes in SM2Cipher SEQUENCE")
  }
  return {
    c1X,
    c1Y,
    c3: new Uint8Array(c3Tlv.value),
    c2: new Uint8Array(c2Tlv.value),
  }
}

export function encodeSm2SignatureAsn1Der(rBytes: Uint8Array, sBytes: Uint8Array): Uint8Array {
  return encodeDerSequence([encodeDerUnsignedInteger(rBytes), encodeDerUnsignedInteger(sBytes)])
}

export function decodeSm2SignatureAsn1Der(derBytes: Uint8Array): {
  rBytes: Uint8Array
  sBytes: Uint8Array
} {
  const seq = readDerTlv(derBytes, 0)
  if (seq.tag !== 0x30 || seq.nextOffset !== derBytes.length) {
    throw new GmCryptoError("invalidAsn1Der", "invalid signature SEQUENCE")
  }
  const body = seq.value
  const rTlv = readDerTlv(body, 0)
  const rBytes = decodeDerPositiveInteger32(rTlv)
  const sTlv = readDerTlv(body, rTlv.nextOffset)
  const sBytes = decodeDerPositiveInteger32(sTlv)
  if (sTlv.nextOffset !== body.length) {
    throw new GmCryptoError("invalidAsn1Der", "trailing bytes in signature SEQUENCE")
  }
  return { rBytes, sBytes }
}

// ============================================================================
// Tab 2: SM2 非对称加解密（C1C3C2 / C1C2C3 + 04 前缀开关 + ASN.1 DER）
// ============================================================================

export function encryptSm2(options: Sm2EncryptOptions): Sm2EncryptResult {
  const pubInfo = parseAndConvertSm2PublicKey(options.publicKey)
  const plaintextBytes = decodeDataInput(options.plaintext, options.plaintextEncoding, false)
  if (plaintextBytes.length > GM_CRYPTO_LIMITS.maxSm2InputBytes) {
    throw new GmCryptoError("inputTooLarge")
  }

  // 始终用 C1C3C2 (mode = 1) 从 sm-crypto 拿到干净的裸分段，再按目标格式精确封装
  const rawC1C3C2Hex = sm2.doEncrypt(Array.from(plaintextBytes), pubInfo.uncompressed, 1).toLowerCase()
  const c1XHex = rawC1C3C2Hex.slice(0, 64)
  const c1YHex = rawC1C3C2Hex.slice(64, 128)
  const c3Hex = rawC1C3C2Hex.slice(128, 192)
  const c2Hex = rawC1C3C2Hex.slice(192)

  const c1XBytes = parseHexStrict(c1XHex)
  const c1YBytes = parseHexStrict(c1YHex)
  const c3Bytes = parseHexStrict(c3Hex)
  const c2Bytes = parseHexStrict(c2Hex)

  let finalBytes: Uint8Array
  let has04Prefix = false

  if (options.outputFormat === "asn1-hex" || options.outputFormat === "asn1-base64") {
    finalBytes = encodeSm2CipherAsn1Der(c1XBytes, c1YBytes, c3Bytes, c2Bytes)
  } else {
    const orderedParts =
      options.order === "C1C3C2"
        ? [c1XBytes, c1YBytes, c3Bytes, c2Bytes]
        : [c1XBytes, c1YBytes, c2Bytes, c3Bytes]
    if (options.include04Prefix) {
      has04Prefix = true
      finalBytes = concatUint8Arrays([Uint8Array.of(0x04), ...orderedParts])
    } else {
      finalBytes = concatUint8Arrays(orderedParts)
    }
  }

  const output =
    options.outputFormat === "hex" || options.outputFormat === "asn1-hex"
      ? formatHexCase(bytesToHex(finalBytes), options.uppercaseHex)
      : bytesToBase64(finalBytes)

  return {
    output,
    rawBytesLength: finalBytes.length,
    c1X: formatHexCase(c1XHex, options.uppercaseHex),
    c1Y: formatHexCase(c1YHex, options.uppercaseHex),
    c3Hex: formatHexCase(c3Hex, options.uppercaseHex),
    c2ByteLength: c2Bytes.length,
    has04Prefix,
  }
}

function isRaw64BytesOnSm2Curve(bytes: Uint8Array, offset: number): boolean {
  if (bytes.length < offset + 64) return false
  const x = BigInt(`0x${bytesToHex(bytes.subarray(offset, offset + 32))}`)
  const y = BigInt(`0x${bytesToHex(bytes.subarray(offset + 32, offset + 64))}`)
  return isPointOnSm2Curve(x, y)
}

export function decryptSm2(options: Sm2DecryptOptions): Sm2DecryptResult {
  const privateKey = validateSm2PrivateKey(options.privateKey)
  const inputIsHex = options.ciphertextFormat === "hex" || options.ciphertextFormat === "asn1-hex"
  const rawInputBytes = inputIsHex
    ? parseHexStrict(options.ciphertext, false)
    : parseBase64Strict(options.ciphertext, false)

  if (rawInputBytes.length > GM_CRYPTO_LIMITS.maxSm2InputBytes + 512) {
    throw new GmCryptoError("inputTooLarge")
  }

  let c1XHex: string
  let c1YHex: string
  let c3Hex: string
  let c2Hex: string

  if (options.ciphertextFormat === "asn1-hex" || options.ciphertextFormat === "asn1-base64") {
    const parsed = decodeSm2CipherAsn1Der(rawInputBytes)
    c1XHex = bytesToHex(parsed.c1X)
    c1YHex = bytesToHex(parsed.c1Y)
    c3Hex = bytesToHex(parsed.c3)
    c2Hex = bytesToHex(parsed.c2)
  } else {
    let payloadBytes: Uint8Array
    if (options.include04Prefix) {
      if (rawInputBytes.length < 98) {
        if (rawInputBytes.length >= 97 && isRaw64BytesOnSm2Curve(rawInputBytes, 0)) {
          throw new GmCryptoError("missing04Prefix")
        }
        throw new GmCryptoError("invalidSm2Ciphertext")
      }
      if (rawInputBytes[0] !== 0x04) {
        if (isRaw64BytesOnSm2Curve(rawInputBytes, 0)) {
          throw new GmCryptoError("missing04Prefix")
        }
        throw new GmCryptoError("invalidSm2Ciphertext")
      }
      payloadBytes = rawInputBytes.subarray(1)
    } else {
      if (rawInputBytes.length < 97) {
        throw new GmCryptoError("invalidSm2Ciphertext")
      }
      if (!isRaw64BytesOnSm2Curve(rawInputBytes, 0)) {
        if (rawInputBytes[0] === 0x04 && rawInputBytes.length >= 98 && isRaw64BytesOnSm2Curve(rawInputBytes, 1)) {
          throw new GmCryptoError("unexpected04Prefix")
        }
        throw new GmCryptoError("invalidSm2Ciphertext")
      }
      payloadBytes = rawInputBytes
    }

    c1XHex = bytesToHex(payloadBytes.subarray(0, 32))
    c1YHex = bytesToHex(payloadBytes.subarray(32, 64))
    if (options.order === "C1C3C2") {
      c3Hex = bytesToHex(payloadBytes.subarray(64, 96))
      c2Hex = bytesToHex(payloadBytes.subarray(96))
    } else {
      c2Hex = bytesToHex(payloadBytes.subarray(64, payloadBytes.length - 32))
      c3Hex = bytesToHex(payloadBytes.subarray(payloadBytes.length - 32))
    }
  }

  const c1X = BigInt(`0x${c1XHex}`)
  const c1Y = BigInt(`0x${c1YHex}`)
  if (!isPointOnSm2Curve(c1X, c1Y)) {
    throw new GmCryptoError("invalidSm2Ciphertext")
  }
  if (c2Hex.length === 0) {
    throw new GmCryptoError("invalidSm2Ciphertext")
  }

  const canonicalC1C3C2Hex = `${c1XHex}${c1YHex}${c3Hex}${c2Hex}`
  const decrypted = sm2.doDecrypt(canonicalC1C3C2Hex, privateKey, 1, { output: "array" })
  if (!Array.isArray(decrypted) || decrypted.length === 0) {
    throw new GmCryptoError("sm2DecryptFailed")
  }

  const plaintextBytes = Uint8Array.from(decrypted)
  const plaintext = encodeDataOutput(plaintextBytes, options.outputEncoding, options.uppercaseHex)

  return {
    plaintext,
    plaintextBytes,
    c1X: formatHexCase(c1XHex, options.uppercaseHex),
    c1Y: formatHexCase(c1YHex, options.uppercaseHex),
    c3Hex: formatHexCase(c3Hex, options.uppercaseHex),
    c2ByteLength: c2Hex.length / 2,
  }
}

// ============================================================================
// Tab 3: SM2 数字签名与验签（SM3+ZA / 自定义 userId / Raw r||s vs ASN.1 DER）
// ============================================================================

function validateUserId(userId: string): string {
  const bytes = utf8Encoder.encode(userId)
  if (bytes.length > GM_CRYPTO_LIMITS.maxUserIdBytes) {
    throw new GmCryptoError("invalidUserIdTooLong")
  }
  return userId
}

export function signSm2(options: Sm2SignOptions): Sm2SignResult {
  const keyPair = deriveSm2PublicKey(options.privateKey)
  const messageBytes = decodeDataInput(options.message, options.messageEncoding, options.useSm3Hash)
  if (messageBytes.length > GM_CRYPTO_LIMITS.maxSm2InputBytes) {
    throw new GmCryptoError("inputTooLarge")
  }
  if (!options.useSm3Hash && messageBytes.length === 0) {
    throw new GmCryptoError("emptyInput")
  }

  const userId = options.useSm3Hash ? validateUserId(options.userId) : SM2_DEFAULT_USER_ID
  const rawSigHex = sm2
    .doSignature(Array.from(messageBytes), keyPair.privateKey, {
      der: false,
      hash: options.useSm3Hash,
      publicKey: keyPair.uncompressed,
      userId,
    })
    .toLowerCase()

  const rHex = rawSigHex.slice(0, 64)
  const sHex = rawSigHex.slice(64, 128)
  const rBytes = parseHexStrict(rHex)
  const sBytes = parseHexStrict(sHex)
  const rawBytes = concatUint8Arrays([rBytes, sBytes])
  const derBytes = encodeSm2SignatureAsn1Der(rBytes, sBytes)

  const rawHexOut = formatHexCase(rawSigHex, options.uppercaseHex)
  const rawBase64 = bytesToBase64(rawBytes)
  const derHexOut = formatHexCase(bytesToHex(derBytes), options.uppercaseHex)
  const derBase64 = bytesToBase64(derBytes)

  let signature: string
  switch (options.outputFormat) {
    case "raw-hex":
      signature = rawHexOut
      break
    case "raw-base64":
      signature = rawBase64
      break
    case "der-hex":
      signature = derHexOut
      break
    case "der-base64":
      signature = derBase64
      break
  }

  return {
    signature,
    rHex: formatHexCase(rHex, options.uppercaseHex),
    sHex: formatHexCase(sHex, options.uppercaseHex),
    rawHex: rawHexOut,
    rawBase64,
    derHex: derHexOut,
    derBase64,
    derivedPublicKey: keyPair.uncompressed,
  }
}

export function verifySm2(options: Sm2VerifyOptions): Sm2VerifyResult {
  const pubInfo = parseAndConvertSm2PublicKey(options.publicKey)
  const messageBytes = decodeDataInput(options.message, options.messageEncoding, options.useSm3Hash)
  if (messageBytes.length > GM_CRYPTO_LIMITS.maxSm2InputBytes) {
    throw new GmCryptoError("inputTooLarge")
  }
  if (!options.useSm3Hash && messageBytes.length === 0) {
    throw new GmCryptoError("emptyInput")
  }
  const userId = options.useSm3Hash ? validateUserId(options.userId) : SM2_DEFAULT_USER_ID

  let sigBytes: Uint8Array
  try {
    sigBytes =
      options.signatureFormat === "raw-hex" || options.signatureFormat === "der-hex"
        ? parseHexStrict(options.signature, false)
        : parseBase64Strict(options.signature, false)
  } catch (error) {
    if (error instanceof GmCryptoError && error.code === "emptyInput") {
      throw error
    }
    return {
      valid: false,
      rHex: null,
      sHex: null,
      normalizedPublicKey: pubInfo.uncompressed,
      failureReason: "signatureFormat",
    }
  }

  let rBytes: Uint8Array
  let sBytes: Uint8Array
  try {
    if (options.signatureFormat === "der-hex" || options.signatureFormat === "der-base64") {
      const parsed = decodeSm2SignatureAsn1Der(sigBytes)
      rBytes = parsed.rBytes
      sBytes = parsed.sBytes
    } else {
      if (sigBytes.length !== 64) {
        return {
          valid: false,
          rHex: null,
          sHex: null,
          normalizedPublicKey: pubInfo.uncompressed,
          failureReason: "signatureFormat",
        }
      }
      rBytes = sigBytes.subarray(0, 32)
      sBytes = sigBytes.subarray(32, 64)
    }
  } catch {
    return {
      valid: false,
      rHex: null,
      sHex: null,
      normalizedPublicKey: pubInfo.uncompressed,
      failureReason: "signatureFormat",
    }
  }

  const rHex = bytesToHex(rBytes)
  const sHex = bytesToHex(sBytes)
  const rawSigHex = `${rHex}${sHex}`

  const valid = sm2.doVerifySignature(Array.from(messageBytes), rawSigHex, pubInfo.uncompressed, {
    der: false,
    hash: options.useSm3Hash,
    userId,
  })

  return {
    valid,
    rHex,
    sHex,
    normalizedPublicKey: pubInfo.uncompressed,
    failureReason: valid ? undefined : "signatureMismatch",
  }
}

// ============================================================================
// Tab 4: SM4 对称分组加密（ECB / CBC / CTR / RFC 8998 GCM）
// ============================================================================

function sm4EncryptBlocksRaw(blocks: Uint8Array, keyBytes: Uint8Array): Uint8Array {
  if (blocks.length === 0) return new Uint8Array(0)
  const out = sm4.encrypt(Array.from(blocks), Array.from(keyBytes), {
    padding: "none",
    output: "array",
  })
  return Uint8Array.from(out as number[])
}

function sm4DecryptBlocksRaw(blocks: Uint8Array, keyBytes: Uint8Array): Uint8Array {
  if (blocks.length === 0) return new Uint8Array(0)
  const out = sm4.decrypt(Array.from(blocks), Array.from(keyBytes), {
    padding: "none",
    output: "array",
  })
  return Uint8Array.from(out as number[])
}

function applySm4Padding(data: Uint8Array, padding: Sm4Padding): Uint8Array {
  const blockSize = GM_CRYPTO_LIMITS.sm4BlockBytes
  if (padding === "none") {
    if (data.length % blockSize !== 0) {
      throw new GmCryptoError("sm4BlockLengthRequired")
    }
    return data
  }
  if (padding === "zero") {
    if (data.length === 0) return new Uint8Array(0)
    const remainder = data.length % blockSize
    if (remainder === 0) return data
    const out = new Uint8Array(data.length + (blockSize - remainder))
    out.set(data, 0)
    return out
  }
  // PKCS#7: 始终填充 1..16 字节
  const padLen = blockSize - (data.length % blockSize)
  const out = new Uint8Array(data.length + padLen)
  out.set(data, 0)
  out.fill(padLen, data.length)
  return out
}

function removeSm4Padding(data: Uint8Array, padding: Sm4Padding): Uint8Array {
  const blockSize = GM_CRYPTO_LIMITS.sm4BlockBytes
  if (padding === "none") {
    return data
  }
  if (padding === "zero") {
    let end = data.length
    while (end > 0 && data[end - 1] === 0) {
      end--
    }
    return data.subarray(0, end)
  }
  // 严格 PKCS#7 校验（恒定时间）
  if (data.length === 0 || data.length % blockSize !== 0) {
    throw new GmCryptoError("sm4InvalidPadding")
  }
  const padLen = data[data.length - 1]
  let bad = padLen === 0 || padLen > blockSize ? 1 : 0
  const checkLen = bad === 0 ? padLen : 1
  for (let i = 0; i < blockSize; i++) {
    if (i < checkLen) {
      bad |= data[data.length - 1 - i] ^ padLen
    }
  }
  if (bad !== 0) {
    throw new GmCryptoError("sm4InvalidPadding")
  }
  return data.subarray(0, data.length - padLen)
}

function incrementBigEndian128(counter: Uint8Array): void {
  for (let i = 15; i >= 0; i--) {
    const next = (counter[i] + 1) & 0xff
    counter[i] = next
    if (next !== 0) break
  }
}

function incrementGcm32(counter: Uint8Array): void {
  for (let i = 15; i >= 12; i--) {
    const next = (counter[i] + 1) & 0xff
    counter[i] = next
    if (next !== 0) break
  }
}

function sm4CtrTransform(
  input: Uint8Array,
  keyBytes: Uint8Array,
  initialCounter: Uint8Array,
  use32BitIncrement: boolean,
): Uint8Array {
  if (input.length === 0) return new Uint8Array(0)
  const blockCount = Math.ceil(input.length / 16)
  const counterBlocks = new Uint8Array(blockCount * 16)
  const counter = new Uint8Array(initialCounter)

  for (let b = 0; b < blockCount; b++) {
    counterBlocks.set(counter, b * 16)
    if (use32BitIncrement) {
      incrementGcm32(counter)
    } else {
      incrementBigEndian128(counter)
    }
  }

  const keystream = sm4EncryptBlocksRaw(counterBlocks, keyBytes)
  const out = new Uint8Array(input.length)
  for (let i = 0; i < input.length; i++) {
    out[i] = input[i] ^ keystream[i]
  }
  return out
}

// ============================================================================
// 纯 TS GF(2^128) GHASH 与 RFC 8998 SM4-GCM 实现（NIST SP 800-38D）
// ============================================================================

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  )
}

function writeUint32BE(out: Uint8Array, offset: number, value: number): void {
  out[offset] = (value >>> 24) & 0xff
  out[offset + 1] = (value >>> 16) & 0xff
  out[offset + 2] = (value >>> 8) & 0xff
  out[offset + 3] = value & 0xff
}

function gf128MultiplyBlock(x: Uint8Array, hWords: readonly [number, number, number, number]): void {
  let z0 = 0
  let z1 = 0
  let z2 = 0
  let z3 = 0

  let v0 = hWords[0]
  let v1 = hWords[1]
  let v2 = hWords[2]
  let v3 = hWords[3]

  const x0 = readUint32BE(x, 0)
  const x1 = readUint32BE(x, 4)
  const x2 = readUint32BE(x, 8)
  const x3 = readUint32BE(x, 12)
  const xWords = [x0, x1, x2, x3]

  for (let w = 0; w < 4; w++) {
    const word = xWords[w]
    for (let bit = 31; bit >= 0; bit--) {
      if (((word >>> bit) & 1) !== 0) {
        z0 = (z0 ^ v0) >>> 0
        z1 = (z1 ^ v1) >>> 0
        z2 = (z2 ^ v2) >>> 0
        z3 = (z3 ^ v3) >>> 0
      }
      const lsb = v3 & 1
      v3 = ((v3 >>> 1) | ((v2 & 1) << 31)) >>> 0
      v2 = ((v2 >>> 1) | ((v1 & 1) << 31)) >>> 0
      v1 = ((v1 >>> 1) | ((v0 & 1) << 31)) >>> 0
      v0 = v0 >>> 1
      if (lsb !== 0) {
        v0 = (v0 ^ 0xe1000000) >>> 0
      }
    }
  }

  writeUint32BE(x, 0, z0)
  writeUint32BE(x, 4, z1)
  writeUint32BE(x, 8, z2)
  writeUint32BE(x, 12, z3)
}

function ghashUpdate(
  state: Uint8Array,
  data: Uint8Array,
  hWords: readonly [number, number, number, number],
): void {
  let offset = 0
  while (offset < data.length) {
    const chunkLen = Math.min(16, data.length - offset)
    for (let i = 0; i < chunkLen; i++) {
      state[i] ^= data[offset + i]
    }
    gf128MultiplyBlock(state, hWords)
    offset += 16
  }
}

function writeUint64BitLengthBE(out: Uint8Array, offset: number, byteLength: number): void {
  const bitLen = BigInt(byteLength) * BigInt(8)
  const hi = Number((bitLen >> BigInt(32)) & BigInt(0xffffffff))
  const lo = Number(bitLen & BigInt(0xffffffff))
  writeUint32BE(out, offset, hi)
  writeUint32BE(out, offset + 4, lo)
}

function computeGcmJ0(
  nonce: Uint8Array,
  hWords: readonly [number, number, number, number],
): Uint8Array {
  if (nonce.length === 12) {
    const j0 = new Uint8Array(16)
    j0.set(nonce, 0)
    j0[15] = 1
    return j0
  }
  const state = new Uint8Array(16)
  ghashUpdate(state, nonce, hWords)
  const lenBlock = new Uint8Array(16)
  writeUint64BitLengthBE(lenBlock, 8, nonce.length)
  ghashUpdate(state, lenBlock, hWords)
  return state
}

function computeGcmTag(
  keyBytes: Uint8Array,
  hWords: readonly [number, number, number, number],
  j0: Uint8Array,
  aad: Uint8Array,
  ciphertext: Uint8Array,
): Uint8Array {
  const s = new Uint8Array(16)
  if (aad.length > 0) {
    ghashUpdate(s, aad, hWords)
  }
  if (ciphertext.length > 0) {
    ghashUpdate(s, ciphertext, hWords)
  }
  const lenBlock = new Uint8Array(16)
  writeUint64BitLengthBE(lenBlock, 0, aad.length)
  writeUint64BitLengthBE(lenBlock, 8, ciphertext.length)
  ghashUpdate(s, lenBlock, hWords)

  const eJ0 = sm4EncryptBlocksRaw(j0, keyBytes)
  const tag = new Uint8Array(16)
  for (let i = 0; i < 16; i++) {
    tag[i] = s[i] ^ eJ0[i]
  }
  return tag
}

function sm4GcmEncryptBytes(
  plaintext: Uint8Array,
  keyBytes: Uint8Array,
  nonce: Uint8Array,
  aad: Uint8Array,
): { ciphertext: Uint8Array; tag: Uint8Array } {
  const h = sm4EncryptBlocksRaw(new Uint8Array(16), keyBytes)
  const hWords: [number, number, number, number] = [
    readUint32BE(h, 0),
    readUint32BE(h, 4),
    readUint32BE(h, 8),
    readUint32BE(h, 12),
  ]
  const j0 = computeGcmJ0(nonce, hWords)
  const icb = new Uint8Array(j0)
  incrementGcm32(icb)
  const ciphertext = sm4CtrTransform(plaintext, keyBytes, icb, true)
  const tag = computeGcmTag(keyBytes, hWords, j0, aad, ciphertext)
  return { ciphertext, tag }
}

function sm4GcmDecryptBytes(
  ciphertext: Uint8Array,
  keyBytes: Uint8Array,
  nonce: Uint8Array,
  aad: Uint8Array,
  expectedTag: Uint8Array,
): Uint8Array {
  const h = sm4EncryptBlocksRaw(new Uint8Array(16), keyBytes)
  const hWords: [number, number, number, number] = [
    readUint32BE(h, 0),
    readUint32BE(h, 4),
    readUint32BE(h, 8),
    readUint32BE(h, 12),
  ]
  const j0 = computeGcmJ0(nonce, hWords)
  const computedTag = computeGcmTag(keyBytes, hWords, j0, aad, ciphertext)
  // 先恒定时间校验 Tag，校验失败严禁输出任何明文
  if (!constantTimeEqual(computedTag, expectedTag)) {
    throw new GmCryptoError("sm4GcmAuthFailed")
  }
  const icb = new Uint8Array(j0)
  incrementGcm32(icb)
  return sm4CtrTransform(ciphertext, keyBytes, icb, true)
}

function parseSm4Key(key: string, encoding: GmDataEncoding): Uint8Array {
  const bytes = decodeDataInput(key, encoding, false)
  if (bytes.length !== GM_CRYPTO_LIMITS.sm4KeyBytes) {
    throw new GmCryptoError("invalidSm4KeyLength")
  }
  return bytes
}

function parseSm4IvOrNonce(
  mode: Sm4Mode,
  iv: string | undefined,
  encoding: GmDataEncoding,
): Uint8Array {
  if (mode === "ECB") return new Uint8Array(0)
  const bytes = decodeDataInput(iv ?? "", encoding, false)
  if (mode === "GCM") {
    if (bytes.length === 0 || bytes.length > 1024) {
      throw new GmCryptoError("invalidSm4NonceLength")
    }
    return bytes
  }
  if (bytes.length !== GM_CRYPTO_LIMITS.sm4IvBytes) {
    throw new GmCryptoError("invalidSm4IvLength")
  }
  return bytes
}

export function encryptSm4(options: Sm4EncryptOptions): Sm4EncryptResult {
  const keyBytes = parseSm4Key(options.key, options.keyEncoding)
  const ivBytes = parseSm4IvOrNonce(options.mode, options.iv, options.ivEncoding ?? "hex")
  const plaintextBytes = decodeDataInput(options.plaintext, options.plaintextEncoding, true)
  if (plaintextBytes.length > GM_CRYPTO_LIMITS.maxSm4InputBytes) {
    throw new GmCryptoError("inputTooLarge")
  }

  let ciphertextBytes: Uint8Array
  let tagBytes: Uint8Array | null = null

  if (options.mode === "ECB") {
    const padded = applySm4Padding(plaintextBytes, options.padding)
    ciphertextBytes = sm4EncryptBlocksRaw(padded, keyBytes)
  } else if (options.mode === "CBC") {
    const padded = applySm4Padding(plaintextBytes, options.padding)
    if (padded.length === 0) {
      ciphertextBytes = new Uint8Array(0)
    } else {
      const out = sm4.encrypt(Array.from(padded), Array.from(keyBytes), {
        mode: "cbc",
        iv: Array.from(ivBytes),
        padding: "none",
        output: "array",
      })
      ciphertextBytes = Uint8Array.from(out as number[])
    }
  } else if (options.mode === "CTR") {
    ciphertextBytes = sm4CtrTransform(plaintextBytes, keyBytes, ivBytes, false)
  } else {
    const aadBytes = decodeDataInput(options.aad ?? "", options.aadEncoding ?? "utf8", true)
    if (aadBytes.length > GM_CRYPTO_LIMITS.maxSm4AadBytes) {
      throw new GmCryptoError("aadTooLarge")
    }
    const gcmResult = sm4GcmEncryptBytes(plaintextBytes, keyBytes, ivBytes, aadBytes)
    ciphertextBytes = gcmResult.ciphertext
    tagBytes = gcmResult.tag
  }

  const formatBin = (bytes: Uint8Array) =>
    options.outputEncoding === "hex"
      ? formatHexCase(bytesToHex(bytes), options.uppercaseHex)
      : bytesToBase64(bytes)

  const ciphertextOnly = formatBin(ciphertextBytes)
  const tag = tagBytes ? formatBin(tagBytes) : null
  const gcmLayout = options.gcmTagLayout ?? "appended"
  const output =
    tagBytes && gcmLayout === "appended"
      ? formatBin(concatUint8Arrays([ciphertextBytes, tagBytes]))
      : ciphertextOnly

  return {
    output,
    ciphertextOnly,
    tag,
    ciphertextBytes,
    tagBytes,
  }
}

export function decryptSm4(options: Sm4DecryptOptions): Sm4DecryptResult {
  const keyBytes = parseSm4Key(options.key, options.keyEncoding)
  const ivBytes = parseSm4IvOrNonce(options.mode, options.iv, options.ivEncoding ?? "hex")
  const allowEmptyCiphertext =
    options.mode === "CTR" ||
    (options.mode === "GCM" && (options.gcmTagLayout ?? "appended") === "detached") ||
    ((options.mode === "ECB" || options.mode === "CBC") && options.padding !== "pkcs7")
  const rawCiphertextBytes =
    options.ciphertextEncoding === "hex"
      ? parseHexStrict(options.ciphertext, allowEmptyCiphertext)
      : parseBase64Strict(options.ciphertext, allowEmptyCiphertext)

  if (rawCiphertextBytes.length > GM_CRYPTO_LIMITS.maxSm4InputBytes + 32) {
    throw new GmCryptoError("inputTooLarge")
  }

  let plaintextBytes: Uint8Array
  let tagVerified: boolean | null = null

  if (options.mode === "ECB") {
    if (rawCiphertextBytes.length % 16 !== 0) {
      throw new GmCryptoError("sm4BlockLengthRequired")
    }
    const decrypted = sm4DecryptBlocksRaw(rawCiphertextBytes, keyBytes)
    plaintextBytes = removeSm4Padding(decrypted, options.padding)
  } else if (options.mode === "CBC") {
    if (rawCiphertextBytes.length % 16 !== 0) {
      throw new GmCryptoError("sm4BlockLengthRequired")
    }
    const decrypted =
      rawCiphertextBytes.length === 0
        ? new Uint8Array(0)
        : Uint8Array.from(
            sm4.decrypt(Array.from(rawCiphertextBytes), Array.from(keyBytes), {
              mode: "cbc",
              iv: Array.from(ivBytes),
              padding: "none",
              output: "array",
            }) as number[],
          )
    plaintextBytes = removeSm4Padding(decrypted, options.padding)
  } else if (options.mode === "CTR") {
    plaintextBytes = sm4CtrTransform(rawCiphertextBytes, keyBytes, ivBytes, false)
  } else {
    const aadBytes = decodeDataInput(options.aad ?? "", options.aadEncoding ?? "utf8", true)
    if (aadBytes.length > GM_CRYPTO_LIMITS.maxSm4AadBytes) {
      throw new GmCryptoError("aadTooLarge")
    }
    const gcmLayout = options.gcmTagLayout ?? "appended"
    let cipherOnly: Uint8Array
    let tagBytes: Uint8Array

    if (gcmLayout === "appended") {
      if (rawCiphertextBytes.length < GM_CRYPTO_LIMITS.sm4GcmTagBytes) {
        throw new GmCryptoError("sm4GcmTagMissing")
      }
      cipherOnly = rawCiphertextBytes.subarray(
        0,
        rawCiphertextBytes.length - GM_CRYPTO_LIMITS.sm4GcmTagBytes,
      )
      tagBytes = rawCiphertextBytes.subarray(
        rawCiphertextBytes.length - GM_CRYPTO_LIMITS.sm4GcmTagBytes,
      )
    } else {
      const tagEncoding = options.gcmTagEncoding ?? options.ciphertextEncoding
      const tagText = options.gcmTag ?? ""
      if (tagText.trim().length === 0) {
        throw new GmCryptoError("sm4GcmTagMissing")
      }
      tagBytes =
        tagEncoding === "hex" ? parseHexStrict(tagText, false) : parseBase64Strict(tagText, false)
      if (tagBytes.length !== GM_CRYPTO_LIMITS.sm4GcmTagBytes) {
        throw new GmCryptoError("sm4GcmTagLength")
      }
      cipherOnly = rawCiphertextBytes
    }

    plaintextBytes = sm4GcmDecryptBytes(cipherOnly, keyBytes, ivBytes, aadBytes, tagBytes)
    tagVerified = true
  }

  const plaintext = encodeDataOutput(plaintextBytes, options.outputEncoding, options.uppercaseHex)
  return {
    plaintext,
    plaintextBytes,
    tagVerified,
  }
}
