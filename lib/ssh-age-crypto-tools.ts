import {
  Decrypter,
  Encrypter,
  armor,
  generateHybridIdentity,
  generateX25519Identity,
  identityToRecipient,
} from "age-encryption"
import { ed25519 } from "@noble/curves/ed25519.js"
import { p256, p384, p521 } from "@noble/curves/nist.js"
import { md5 } from "@noble/hashes/legacy.js"
import { sha256 } from "@noble/hashes/sha2.js"
import { calculateJwkThumbprint, type JWK } from "jose"

import { base64ToBytes, bytesToBase64, bytesToHex } from "./binary"

export const SSH_AGE_LIMITS = {
  maxKeyTextChars: 256 * 1024,
  maxAgeTextChars: 10 * 1024 * 1024,
  maxFileBytes: 50 * 1024 * 1024,
  maxRecipients: 64,
  maxCommentLength: 256,
  minScryptWorkFactor: 10,
  maxScryptWorkFactor: 20,
  defaultScryptWorkFactor: 16,
} as const

export type SshAgeFeatureTab = "ssh-keygen" | "ssh-convert" | "age-crypto"

export type SshKeyAlgorithm =
  | "ed25519"
  | "ecdsa-p256"
  | "ecdsa-p384"
  | "ecdsa-p521"
  | "rsa-2048"
  | "rsa-4096"

export type SshKeyFamily = "ed25519" | "ecdsa" | "rsa"

export type SshInputFormat =
  | "openssh-public"
  | "openssh-private"
  | "spki-pem"
  | "pkcs8-pem"
  | "pkcs1-rsa-public"
  | "pkcs1-rsa-private"
  | "sec1-ec-private"
  | "jwk-public"
  | "jwk-private"

export type AgeIdentityMode = "x25519" | "pq-hybrid"
export type AgeCryptoAuthMode = "recipients" | "passphrase"
export type AgeRecipientClass = "classic" | "pq-hybrid"

export type SshAgeCryptoErrorCode =
  | "emptyInput"
  | "inputTooLarge"
  | "fileTooLarge"
  | "invalidFileType"
  | "invalidSshKey"
  | "unsupportedKeyType"
  | "encryptedPrivateKeyUnsupported"
  | "invalidPem"
  | "invalidJwk"
  | "invalidComment"
  | "webCryptoUnavailable"
  | "emptyAgeInput"
  | "invalidAgeRecipient"
  | "mixedAgeRecipientModes"
  | "tooManyRecipients"
  | "invalidAgeIdentity"
  | "emptyPassphrase"
  | "invalidWorkFactor"
  | "invalidAgeCiphertext"
  | "ageDecryptFailed"
  | "notUtf8Plaintext"

export class SshAgeCryptoError extends Error {
  constructor(
    readonly code: SshAgeCryptoErrorCode,
    readonly detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = "SshAgeCryptoError"
  }
}

export interface SshKeyBundle {
  kind: "public" | "private"
  detectedFormat: SshInputFormat
  family: SshKeyFamily
  sshKeyType: string
  algorithmLabel: string
  curve?: "Ed25519" | "P-256" | "P-384" | "P-521"
  bitLength: number
  comment: string
  opensshPublic: string
  opensshPrivate?: string
  spkiPem: string
  pkcs8Pem?: string
  publicJwk: JWK
  publicJwkJson: string
  privateJwk?: JWK
  privateJwkJson?: string
  sha256Fingerprint: string
  md5Fingerprint: string
  jwkThumbprint: string
  randomart: string
}

export interface AgeKeypairResult {
  mode: AgeIdentityMode
  identity: string
  recipient: string
  createdAtIso: string
  keyFileText: string
}

export interface ParsedAgeIdentity {
  identity: string
  recipient: string
  mode: AgeIdentityMode
}

export interface ParsedAgeRecipients {
  recipients: string[]
  recipientClass: AgeRecipientClass
}

export interface AgeTextEncryptResult {
  armoredText: string
  bytes: Uint8Array
  inputBytes: number
  outputBytes: number
  authMode: AgeCryptoAuthMode
  recipientCount: number
  recipientClass?: AgeRecipientClass
}

export interface AgeTextDecryptResult {
  plaintext: string
  bytes: Uint8Array
  inputBytes: number
  outputBytes: number
}

export interface AgeFileEncryptResult {
  bytes: Uint8Array
  fileName: string
  mimeType: string
  inputBytes: number
  outputBytes: number
  armored: boolean
  authMode: AgeCryptoAuthMode
  recipientCount: number
  recipientClass?: AgeRecipientClass
}

export interface AgeFileDecryptResult {
  bytes: Uint8Array
  fileName: string
  inputBytes: number
  outputBytes: number
  wasArmored: boolean
}

export interface IncomingTransferResolution {
  targetTab: SshAgeFeatureTab
  kind: "ssh-key-text" | "age-ciphertext-text" | "age-identity-text" | "age-recipient-text" | "age-plaintext-text" | "age-file"
  text?: string
  file?: File
  ageDirection?: "encrypt" | "decrypt"
}

interface EcdsaCurveSpec {
  namedCurve: "P-256" | "P-384" | "P-521"
  sshType: string
  sshCurveName: string
  coordLength: number
  bitLength: number
  oidBytes: Uint8Array
  nobleCurve: typeof p256 | typeof p384 | typeof p521
}

const ECDSA_CURVES: Record<"P-256" | "P-384" | "P-521", EcdsaCurveSpec> = {
  "P-256": {
    namedCurve: "P-256",
    sshType: "ecdsa-sha2-nistp256",
    sshCurveName: "nistp256",
    coordLength: 32,
    bitLength: 256,
    oidBytes: new Uint8Array([0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07]),
    nobleCurve: p256,
  },
  "P-384": {
    namedCurve: "P-384",
    sshType: "ecdsa-sha2-nistp384",
    sshCurveName: "nistp384",
    coordLength: 48,
    bitLength: 384,
    oidBytes: new Uint8Array([0x2b, 0x81, 0x04, 0x00, 0x22]),
    nobleCurve: p384,
  },
  "P-521": {
    namedCurve: "P-521",
    sshType: "ecdsa-sha2-nistp521",
    sshCurveName: "nistp521",
    coordLength: 66,
    bitLength: 521,
    oidBytes: new Uint8Array([0x2b, 0x81, 0x04, 0x00, 0x23]),
    nobleCurve: p521,
  },
}

const ECDSA_BY_SSH_TYPE: Record<string, EcdsaCurveSpec> = {
  "ecdsa-sha2-nistp256": ECDSA_CURVES["P-256"],
  "ecdsa-sha2-nistp384": ECDSA_CURVES["P-384"],
  "ecdsa-sha2-nistp521": ECDSA_CURVES["P-521"],
}

// RFC 8410 Ed25519 ASN.1 DER prefixes
const ED25519_SPKI_PREFIX = new Uint8Array([
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
])
const ED25519_PKCS8_PREFIX = new Uint8Array([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
])
const ED25519_OID = new Uint8Array([0x2b, 0x65, 0x70])
const OPENSSH_AUTH_MAGIC = new TextEncoder().encode("openssh-key-v1\0")

const ALLOWED_KEY_TEXT_MIME_EXACT = new Set([
  "application/json",
  "application/jwk+json",
  "application/x-pem-file",
  "application/pkcs8",
  "application/pkix-cert",
  "application/x-x509-ca-cert",
  "application/pgp-keys",
])

const ALLOWED_KEY_TEXT_EXTENSIONS = new Set([
  "pub",
  "pem",
  "key",
  "jwk",
  "json",
  "txt",
  "age",
  "agekey",
])

const textEncoder = new TextEncoder()
const textDecoderStrict = new TextDecoder("utf-8", { fatal: true })

export function resolveSshAgeFeature(feature?: string | null): SshAgeFeatureTab {
  if (!feature) return "ssh-keygen"
  const normalized = feature.trim().toLowerCase()
  if (
    normalized === "ssh-convert" ||
    normalized === "convert" ||
    normalized === "fingerprint" ||
    normalized === "inspect"
  ) {
    return "ssh-convert"
  }
  if (
    normalized === "age-crypto" ||
    normalized === "age" ||
    normalized === "encrypt" ||
    normalized === "decrypt"
  ) {
    return "age-crypto"
  }
  return "ssh-keygen"
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function getSubtleCrypto(): SubtleCrypto {
  if (typeof globalThis.crypto === "undefined" || !globalThis.crypto.subtle) {
    throw new SshAgeCryptoError("webCryptoUnavailable")
  }
  return globalThis.crypto.subtle
}

function getRandomBytes(length: number): Uint8Array {
  if (typeof globalThis.crypto === "undefined" || !globalThis.crypto.getRandomValues) {
    throw new SshAgeCryptoError("webCryptoUnavailable")
  }
  const buf = new Uint8Array(length)
  globalThis.crypto.getRandomValues(buf)
  return buf
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  let total = 0
  for (const chunk of chunks) total += chunk.length
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
}

function base64UrlToBytes(value: string): Uint8Array {
  const cleaned = value.trim()
  if (!cleaned || !/^[A-Za-z0-9_-]+$/.test(cleaned)) {
    throw new SshAgeCryptoError("invalidJwk", "Invalid Base64URL component")
  }
  const padded = cleaned.replace(/-/g, "+").replace(/_/g, "/")
  const mod = padded.length % 4
  if (mod === 1) throw new SshAgeCryptoError("invalidJwk", "Malformed Base64URL length")
  const suffix = mod === 0 ? "" : "=".repeat(4 - mod)
  return base64ToBytes(padded + suffix)
}

function strictBase64Decode(value: string): Uint8Array {
  const normalized = value.replace(/\s+/g, "")
  if (!normalized || normalized.length % 4 === 1) {
    throw new SshAgeCryptoError("invalidSshKey", "Malformed Base64 payload")
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) {
    throw new SshAgeCryptoError("invalidSshKey", "Invalid Base64 characters")
  }
  const mod = normalized.length % 4
  const padded = mod === 0 ? normalized : normalized + "=".repeat(4 - mod)
  return base64ToBytes(padded)
}

function wrapLines(text: string, width: number): string {
  const lines: string[] = []
  for (let i = 0; i < text.length; i += width) {
    lines.push(text.slice(i, i + width))
  }
  return lines.join("\n")
}

function formatPem(label: string, der: Uint8Array, lineWidth = 64): string {
  const body = wrapLines(bytesToBase64(der), lineWidth)
  return `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----`
}

function parsePemBlock(
  pemText: string,
): { label: string; der: Uint8Array } | null {
  const match = pemText.match(
    /-----BEGIN ([A-Z0-9 -]+)-----\r?\n([\s\S]+?)\r?\n-----END \1-----/,
  )
  if (!match) return null
  const label = match[1].trim()
  const rawBody = match[2]
  if (/Proc-Type:\s*4,\s*ENCRYPTED/i.test(rawBody) || /DEK-Info:/i.test(rawBody)) {
    throw new SshAgeCryptoError("encryptedPrivateKeyUnsupported")
  }
  const base64Body = rawBody.replace(/\s+/g, "")
  if (!base64Body || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64Body) || base64Body.length % 4 !== 0) {
    throw new SshAgeCryptoError("invalidPem", "Malformed PEM Base64 body")
  }
  try {
    return { label, der: base64ToBytes(base64Body) }
  } catch {
    throw new SshAgeCryptoError("invalidPem", "Unable to decode PEM Base64 body")
  }
}

export function sanitizeComment(comment: string | undefined): string {
  if (!comment) return ""
  const trimmed = comment.trim()
  if (trimmed.length > SSH_AGE_LIMITS.maxCommentLength) {
    throw new SshAgeCryptoError(
      "invalidComment",
      `Comment exceeds ${SSH_AGE_LIMITS.maxCommentLength} characters`,
    )
  }
  if (/[\r\n\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new SshAgeCryptoError("invalidComment", "Control characters are not allowed in key comment")
  }
  return trimmed
}

// ============================================================================
// SSH Binary Wire Format Reader / Writer (RFC 4251 / OpenSSH PROTOCOL.key)
// ============================================================================

class SshBufferWriter {
  private readonly chunks: Uint8Array[] = []

  writeRaw(bytes: Uint8Array): void {
    this.chunks.push(bytes)
  }

  writeUint32(value: number): void {
    const buf = new Uint8Array(4)
    new DataView(buf.buffer).setUint32(0, value >>> 0, false)
    this.chunks.push(buf)
  }

  writeString(bytesOrText: Uint8Array | string): void {
    const bytes = typeof bytesOrText === "string" ? textEncoder.encode(bytesOrText) : bytesOrText
    this.writeUint32(bytes.length)
    this.chunks.push(bytes)
  }

  writeMpint(unsignedBigEndian: Uint8Array): void {
    let start = 0
    while (start < unsignedBigEndian.length && unsignedBigEndian[start] === 0) {
      start += 1
    }
    const trimmed = unsignedBigEndian.subarray(start)
    if (trimmed.length === 0) {
      this.writeUint32(0)
      return
    }
    if ((trimmed[0] & 0x80) !== 0) {
      const prefixed = new Uint8Array(trimmed.length + 1)
      prefixed[0] = 0
      prefixed.set(trimmed, 1)
      this.writeString(prefixed)
    } else {
      this.writeString(trimmed)
    }
  }

  toBytes(): Uint8Array {
    return concatBytes(...this.chunks)
  }
}

class SshBufferReader {
  private offset = 0
  private readonly view: DataView

  constructor(private readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  }

  get remaining(): number {
    return this.data.length - this.offset
  }

  readRaw(length: number): Uint8Array {
    if (length < 0 || this.offset + length > this.data.length) {
      throw new SshAgeCryptoError("invalidSshKey", "Unexpected end of SSH key buffer")
    }
    const slice = this.data.subarray(this.offset, this.offset + length)
    this.offset += length
    return slice
  }

  readUint32(): number {
    if (this.offset + 4 > this.data.length) {
      throw new SshAgeCryptoError("invalidSshKey", "Unexpected end of SSH uint32")
    }
    const val = this.view.getUint32(this.offset, false)
    this.offset += 4
    return val
  }

  readBytes(): Uint8Array {
    const len = this.readUint32()
    return this.readRaw(len)
  }

  readUtf8(): string {
    const bytes = this.readBytes()
    try {
      return textDecoderStrict.decode(bytes)
    } catch {
      throw new SshAgeCryptoError("invalidSshKey", "Invalid UTF-8 string in SSH key")
    }
  }

  readMpintUnsigned(): Uint8Array {
    const raw = this.readBytes()
    if (raw.length === 0) return new Uint8Array(0)
    if ((raw[0] & 0x80) !== 0) {
      throw new SshAgeCryptoError("invalidSshKey", "Negative SSH mpint is not supported")
    }
    let start = 0
    while (start < raw.length && raw[start] === 0) start += 1
    return raw.slice(start)
  }
}

// ============================================================================
// Minimal ASN.1 DER Parser (for RFC 8410 Ed25519, PKCS#1 RSA, SEC1 ECDSA)
// ============================================================================

interface DerNode {
  tag: number
  value: Uint8Array
  nextOffset: number
}

function readDerNode(bytes: Uint8Array, offset: number): DerNode {
  if (offset >= bytes.length) {
    throw new SshAgeCryptoError("invalidPem", "Truncated ASN.1 DER structure")
  }
  const tag = bytes[offset]
  let cursor = offset + 1
  if (cursor >= bytes.length) {
    throw new SshAgeCryptoError("invalidPem", "Truncated ASN.1 DER length")
  }
  const firstLen = bytes[cursor]
  cursor += 1
  let length = 0
  if ((firstLen & 0x80) === 0) {
    length = firstLen
  } else {
    const numOctets = firstLen & 0x7f
    if (numOctets === 0 || numOctets > 4 || cursor + numOctets > bytes.length) {
      throw new SshAgeCryptoError("invalidPem", "Unsupported ASN.1 DER length encoding")
    }
    for (let i = 0; i < numOctets; i++) {
      length = (length << 8) | bytes[cursor + i]
    }
    cursor += numOctets
  }
  if (cursor + length > bytes.length) {
    throw new SshAgeCryptoError("invalidPem", "ASN.1 DER element overflows buffer")
  }
  return {
    tag,
    value: bytes.subarray(cursor, cursor + length),
    nextOffset: cursor + length,
  }
}

function readDerChildren(bytes: Uint8Array): DerNode[] {
  const nodes: DerNode[] = []
  let offset = 0
  while (offset < bytes.length) {
    const node = readDerNode(bytes, offset)
    nodes.push(node)
    offset = node.nextOffset
  }
  return nodes
}

function derIntegerToUnsignedBytes(value: Uint8Array): Uint8Array {
  if (value.length === 0 || (value[0] & 0x80) !== 0) {
    throw new SshAgeCryptoError("invalidPem", "Invalid ASN.1 unsigned INTEGER")
  }
  let start = 0
  while (start < value.length - 1 && value[start] === 0) start += 1
  return value.slice(start)
}

function leftPadBytes(bytes: Uint8Array, targetLength: number): Uint8Array {
  if (bytes.length > targetLength) {
    throw new SshAgeCryptoError("invalidSshKey", "Integer exceeds curve coordinate length")
  }
  if (bytes.length === targetLength) return bytes
  const out = new Uint8Array(targetLength)
  out.set(bytes, targetLength - bytes.length)
  return out
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  if (bytes.length === 0) return BigInt(0)
  return BigInt(`0x${bytesToHex(bytes)}`)
}

function bigIntToMinimalBytes(value: bigint): Uint8Array {
  if (value < BigInt(0)) throw new SshAgeCryptoError("invalidSshKey", "Negative integer")
  if (value === BigInt(0)) return new Uint8Array([0])
  let hex = value.toString(16)
  if (hex.length % 2 === 1) hex = `0${hex}`
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return bytes
}

function bitLengthOfBytes(bytes: Uint8Array): number {
  let start = 0
  while (start < bytes.length && bytes[start] === 0) start += 1
  if (start === bytes.length) return 0
  const first = bytes[start]
  const topBits = 32 - Math.clz32(first)
  return (bytes.length - start - 1) * 8 + topBits
}

// ============================================================================
// SSH Public / Private Blob Encoders & Decoders
// ============================================================================

function encodeEd25519PublicBlob(publicKey32: Uint8Array): Uint8Array {
  const writer = new SshBufferWriter()
  writer.writeString("ssh-ed25519")
  writer.writeString(publicKey32)
  return writer.toBytes()
}

function encodeEcdsaPublicBlob(spec: EcdsaCurveSpec, uncompressedPoint: Uint8Array): Uint8Array {
  const writer = new SshBufferWriter()
  writer.writeString(spec.sshType)
  writer.writeString(spec.sshCurveName)
  writer.writeString(uncompressedPoint)
  return writer.toBytes()
}

function encodeRsaPublicBlob(eBytes: Uint8Array, nBytes: Uint8Array): Uint8Array {
  const writer = new SshBufferWriter()
  writer.writeString("ssh-rsa")
  writer.writeMpint(eBytes)
  writer.writeMpint(nBytes)
  return writer.toBytes()
}

function buildDemoEd25519PublicKey(): string {
  const seed = new Uint8Array(32)
  for (let i = 0; i < 32; i++) seed[i] = (i * 7 + 11) & 0xff
  const pub = ed25519.getPublicKey(seed)
  const blob = encodeEd25519PublicBlob(pub)
  return `ssh-ed25519 ${bytesToBase64(blob)} demo-ed25519@workstation`
}

function buildDemoEcdsaP256PublicKey(): string {
  const secret = new Uint8Array(32)
  for (let i = 0; i < 32; i++) secret[i] = (i * 13 + 3) & 0xff
  secret[0] = 0x1a
  const uncompressed = p256.getPublicKey(secret, false)
  const blob = encodeEcdsaPublicBlob(ECDSA_CURVES["P-256"], uncompressed)
  return `ecdsa-sha2-nistp256 ${bytesToBase64(blob)} demo-ecdsa-p256@workstation`
}

// Deterministic demo public keys (public material only, derived from fixed test seeds)
export const SSH_DEMO_PUBLIC_KEYS = {
  ed25519: buildDemoEd25519PublicKey(),
  ecdsaP256: buildDemoEcdsaP256PublicKey(),
} as const

function wrapOpenSshPrivateKey(publicBlob: Uint8Array, privateInner: Uint8Array): string {
  // Pad private section to 8-byte block boundary with 1, 2, 3, ...
  const blockSize = 8
  const padLen = (blockSize - (privateInner.length % blockSize)) % blockSize
  const padding = new Uint8Array(padLen)
  for (let i = 0; i < padLen; i++) padding[i] = i + 1
  const paddedPrivate = concatBytes(privateInner, padding)

  const outer = new SshBufferWriter()
  outer.writeRaw(OPENSSH_AUTH_MAGIC)
  outer.writeString("none") // ciphername
  outer.writeString("none") // kdfname
  outer.writeString(new Uint8Array(0)) // kdfoptions
  outer.writeUint32(1) // number of keys
  outer.writeString(publicBlob)
  outer.writeString(paddedPrivate)

  return formatPem("OPENSSH PRIVATE KEY", outer.toBytes(), 70)
}

function encodeEd25519OpenSshPrivateKey(
  seed32: Uint8Array,
  publicKey32: Uint8Array,
  comment: string,
): string {
  const publicBlob = encodeEd25519PublicBlob(publicKey32)
  const checkBytes = getRandomBytes(4)
  const checkInt = new DataView(checkBytes.buffer).getUint32(0, false)

  const priv = new SshBufferWriter()
  priv.writeUint32(checkInt)
  priv.writeUint32(checkInt)
  priv.writeString("ssh-ed25519")
  priv.writeString(publicKey32)
  priv.writeString(concatBytes(seed32, publicKey32))
  priv.writeString(comment)
  return wrapOpenSshPrivateKey(publicBlob, priv.toBytes())
}

function encodeEcdsaOpenSshPrivateKey(
  spec: EcdsaCurveSpec,
  uncompressedPoint: Uint8Array,
  privateScalar: Uint8Array,
  comment: string,
): string {
  const publicBlob = encodeEcdsaPublicBlob(spec, uncompressedPoint)
  const checkBytes = getRandomBytes(4)
  const checkInt = new DataView(checkBytes.buffer).getUint32(0, false)

  const priv = new SshBufferWriter()
  priv.writeUint32(checkInt)
  priv.writeUint32(checkInt)
  priv.writeString(spec.sshType)
  priv.writeString(spec.sshCurveName)
  priv.writeString(uncompressedPoint)
  priv.writeMpint(privateScalar)
  priv.writeString(comment)
  return wrapOpenSshPrivateKey(publicBlob, priv.toBytes())
}

function encodeRsaOpenSshPrivateKey(
  params: {
    n: Uint8Array
    e: Uint8Array
    d: Uint8Array
    qi: Uint8Array
    p: Uint8Array
    q: Uint8Array
  },
  comment: string,
): string {
  const publicBlob = encodeRsaPublicBlob(params.e, params.n)
  const checkBytes = getRandomBytes(4)
  const checkInt = new DataView(checkBytes.buffer).getUint32(0, false)

  const priv = new SshBufferWriter()
  priv.writeUint32(checkInt)
  priv.writeUint32(checkInt)
  priv.writeString("ssh-rsa")
  priv.writeMpint(params.n)
  priv.writeMpint(params.e)
  priv.writeMpint(params.d)
  priv.writeMpint(params.qi)
  priv.writeMpint(params.p)
  priv.writeMpint(params.q)
  priv.writeString(comment)
  return wrapOpenSshPrivateKey(publicBlob, priv.toBytes())
}

// ============================================================================
// Fingerprints & OpenSSH Drunken Bishop ASCII Randomart
// ============================================================================

export function computeSshSha256Fingerprint(publicKeyBlob: Uint8Array): string {
  const digest = sha256(publicKeyBlob)
  const b64 = bytesToBase64(digest).replace(/=+$/g, "")
  return `SHA256:${b64}`
}

export function computeSshMd5Fingerprint(publicKeyBlob: Uint8Array): string {
  const digest = md5(publicKeyBlob)
  const pairs: string[] = []
  for (let i = 0; i < digest.length; i++) {
    pairs.push(digest[i].toString(16).padStart(2, "0"))
  }
  return `MD5:${pairs.join(":")}`
}

/**
 * OpenSSH Drunken Bishop ASCII Randomart (matches OpenSSH sshkey_fingerprint_randomart).
 */
export function renderDrunkenBishopRandomart(
  digest: Uint8Array,
  headerLabel: string,
  hashLabel = "SHA256",
): string {
  const width = 17
  const height = 9
  const augmentation = " .o+=*BOX@%&#/^SE"
  const maxSteps = augmentation.length - 3 // 14

  const field = new Uint8Array(width * height)
  const startX = 8
  const startY = 4
  let x = startX
  let y = startY

  for (let i = 0; i < digest.length; i++) {
    let byte = digest[i]
    for (let step = 0; step < 4; step++) {
      x += (byte & 0x01) !== 0 ? 1 : -1
      y += (byte & 0x02) !== 0 ? 1 : -1
      if (x < 0) x = 0
      if (x >= width) x = width - 1
      if (y < 0) y = 0
      if (y >= height) y = height - 1
      const idx = y * width + x
      if (field[idx] < maxSteps) field[idx] += 1
      byte >>= 2
    }
  }

  field[startY * width + startX] = augmentation.length - 2 // 'S'
  field[y * width + x] = augmentation.length - 1 // 'E'

  const formatBorder = (tag: string): string => {
    const bracketed = `[${tag}]`
    if (bracketed.length >= width) {
      return `+${bracketed.slice(0, width)}+`
    }
    const padTotal = width - bracketed.length
    const leftPad = Math.floor(padTotal / 2)
    const rightPad = padTotal - leftPad
    return `+${"-".repeat(leftPad)}${bracketed}${"-".repeat(rightPad)}+`
  }

  const lines: string[] = [formatBorder(headerLabel)]
  for (let row = 0; row < height; row++) {
    let line = "|"
    for (let col = 0; col < width; col++) {
      const val = field[row * width + col]
      line += augmentation[Math.min(val, augmentation.length - 1)]
    }
    line += "|"
    lines.push(line)
  }
  lines.push(formatBorder(hashLabel))
  return lines.join("\n")
}

// ============================================================================
// Normalized Key Builders -> Full SshKeyBundle
// ============================================================================

async function buildEd25519Bundle(params: {
  publicKey32: Uint8Array
  seed32?: Uint8Array
  comment: string
  detectedFormat: SshInputFormat
}): Promise<SshKeyBundle> {
  if (params.publicKey32.length !== 32) {
    throw new SshAgeCryptoError("invalidSshKey", "Ed25519 public key must be 32 bytes")
  }
  if (params.seed32) {
    if (params.seed32.length !== 32) {
      throw new SshAgeCryptoError("invalidSshKey", "Ed25519 private seed must be 32 bytes")
    }
    const derivedPub = ed25519.getPublicKey(params.seed32)
    if (!bytesEqual(derivedPub, params.publicKey32)) {
      throw new SshAgeCryptoError("invalidSshKey", "Ed25519 public key does not match private seed")
    }
  }

  const comment = sanitizeComment(params.comment)
  const publicBlob = encodeEd25519PublicBlob(params.publicKey32)
  const opensshPublic = comment
    ? `ssh-ed25519 ${bytesToBase64(publicBlob)} ${comment}`
    : `ssh-ed25519 ${bytesToBase64(publicBlob)}`

  const spkiDer = concatBytes(ED25519_SPKI_PREFIX, params.publicKey32)
  const spkiPem = formatPem("PUBLIC KEY", spkiDer, 64)

  const publicJwk: JWK = {
    kty: "OKP",
    crv: "Ed25519",
    x: bytesToBase64Url(params.publicKey32),
  }

  let opensshPrivate: string | undefined
  let pkcs8Pem: string | undefined
  let privateJwk: JWK | undefined
  if (params.seed32) {
    opensshPrivate = encodeEd25519OpenSshPrivateKey(params.seed32, params.publicKey32, comment)
    const pkcs8Der = concatBytes(ED25519_PKCS8_PREFIX, params.seed32)
    pkcs8Pem = formatPem("PRIVATE KEY", pkcs8Der, 64)
    privateJwk = {
      ...publicJwk,
      d: bytesToBase64Url(params.seed32),
    }
  }

  const sha256Digest = sha256(publicBlob)
  const sha256Fingerprint = computeSshSha256Fingerprint(publicBlob)
  const md5Fingerprint = computeSshMd5Fingerprint(publicBlob)
  const jwkThumbprint = await calculateJwkThumbprint(publicJwk, "sha256")
  const randomart = renderDrunkenBishopRandomart(sha256Digest, "ED25519 256", "SHA256")

  return {
    kind: params.seed32 ? "private" : "public",
    detectedFormat: params.detectedFormat,
    family: "ed25519",
    sshKeyType: "ssh-ed25519",
    algorithmLabel: "Ed25519",
    curve: "Ed25519",
    bitLength: 256,
    comment,
    opensshPublic,
    opensshPrivate,
    spkiPem,
    pkcs8Pem,
    publicJwk,
    publicJwkJson: JSON.stringify(publicJwk, null, 2),
    privateJwk,
    privateJwkJson: privateJwk ? JSON.stringify(privateJwk, null, 2) : undefined,
    sha256Fingerprint,
    md5Fingerprint,
    jwkThumbprint,
    randomart,
  }
}

async function buildEcdsaBundle(params: {
  spec: EcdsaCurveSpec
  xBytes: Uint8Array
  yBytes: Uint8Array
  dBytes?: Uint8Array
  comment: string
  detectedFormat: SshInputFormat
}): Promise<SshKeyBundle> {
  const subtle = getSubtleCrypto()
  const { spec } = params
  const xPadded = leftPadBytes(params.xBytes, spec.coordLength)
  const yPadded = leftPadBytes(params.yBytes, spec.coordLength)
  const uncompressed = concatBytes(new Uint8Array([0x04]), xPadded, yPadded)

  let dPadded: Uint8Array | undefined
  if (params.dBytes) {
    dPadded = leftPadBytes(params.dBytes, spec.coordLength)
    try {
      const derived = spec.nobleCurve.getPublicKey(dPadded, false)
      if (!bytesEqual(derived, uncompressed)) {
        throw new SshAgeCryptoError("invalidSshKey", "ECDSA public point does not match private key")
      }
    } catch (err) {
      if (err instanceof SshAgeCryptoError) throw err
      throw new SshAgeCryptoError("invalidSshKey", "Invalid ECDSA private scalar")
    }
  }

  const publicJwk: JWK = {
    kty: "EC",
    crv: spec.namedCurve,
    x: bytesToBase64Url(xPadded),
    y: bytesToBase64Url(yPadded),
  }

  let spkiPem: string
  try {
    const publicCryptoKey = await subtle.importKey(
      "jwk",
      publicJwk,
      { name: "ECDSA", namedCurve: spec.namedCurve },
      true,
      ["verify"],
    )
    const spkiBuf = await subtle.exportKey("spki", publicCryptoKey)
    spkiPem = formatPem("PUBLIC KEY", new Uint8Array(spkiBuf), 64)
  } catch {
    throw new SshAgeCryptoError("invalidSshKey", "ECDSA public key point is invalid for curve")
  }

  const comment = sanitizeComment(params.comment)
  const publicBlob = encodeEcdsaPublicBlob(spec, uncompressed)
  const opensshPublic = comment
    ? `${spec.sshType} ${bytesToBase64(publicBlob)} ${comment}`
    : `${spec.sshType} ${bytesToBase64(publicBlob)}`

  let opensshPrivate: string | undefined
  let pkcs8Pem: string | undefined
  let privateJwk: JWK | undefined
  if (dPadded) {
    privateJwk = {
      ...publicJwk,
      d: bytesToBase64Url(dPadded),
    }
    try {
      const privateCryptoKey = await subtle.importKey(
        "jwk",
        privateJwk,
        { name: "ECDSA", namedCurve: spec.namedCurve },
        true,
        ["sign"],
      )
      const pkcs8Buf = await subtle.exportKey("pkcs8", privateCryptoKey)
      pkcs8Pem = formatPem("PRIVATE KEY", new Uint8Array(pkcs8Buf), 64)
    } catch {
      throw new SshAgeCryptoError("invalidSshKey", "Unable to export ECDSA PKCS#8 private key")
    }
    opensshPrivate = encodeEcdsaOpenSshPrivateKey(spec, uncompressed, dPadded, comment)
  }

  const sha256Digest = sha256(publicBlob)
  const sha256Fingerprint = computeSshSha256Fingerprint(publicBlob)
  const md5Fingerprint = computeSshMd5Fingerprint(publicBlob)
  const jwkThumbprint = await calculateJwkThumbprint(publicJwk, "sha256")
  const randomart = renderDrunkenBishopRandomart(
    sha256Digest,
    `ECDSA ${spec.bitLength}`,
    "SHA256",
  )

  return {
    kind: dPadded ? "private" : "public",
    detectedFormat: params.detectedFormat,
    family: "ecdsa",
    sshKeyType: spec.sshType,
    algorithmLabel: `ECDSA ${spec.namedCurve}`,
    curve: spec.namedCurve,
    bitLength: spec.bitLength,
    comment,
    opensshPublic,
    opensshPrivate,
    spkiPem,
    pkcs8Pem,
    publicJwk,
    publicJwkJson: JSON.stringify(publicJwk, null, 2),
    privateJwk,
    privateJwkJson: privateJwk ? JSON.stringify(privateJwk, null, 2) : undefined,
    sha256Fingerprint,
    md5Fingerprint,
    jwkThumbprint,
    randomart,
  }
}

async function buildRsaBundle(params: {
  nBytes: Uint8Array
  eBytes: Uint8Array
  privateParts?: {
    d: Uint8Array
    p: Uint8Array
    q: Uint8Array
    dp?: Uint8Array
    dq?: Uint8Array
    qi: Uint8Array
  }
  comment: string
  detectedFormat: SshInputFormat
}): Promise<SshKeyBundle> {
  const subtle = getSubtleCrypto()
  const nMinimal = bigIntToMinimalBytes(bytesToBigInt(params.nBytes))
  const eMinimal = bigIntToMinimalBytes(bytesToBigInt(params.eBytes))
  const bitLength = bitLengthOfBytes(nMinimal)
  if (bitLength < 1024 || bitLength > 8192) {
    throw new SshAgeCryptoError("unsupportedKeyType", `Unsupported RSA key size: ${bitLength} bits`)
  }

  const publicJwk: JWK = {
    kty: "RSA",
    n: bytesToBase64Url(nMinimal),
    e: bytesToBase64Url(eMinimal),
  }

  let spkiPem: string
  try {
    const publicCryptoKey = await subtle.importKey(
      "jwk",
      publicJwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      true,
      ["verify"],
    )
    const spkiBuf = await subtle.exportKey("spki", publicCryptoKey)
    spkiPem = formatPem("PUBLIC KEY", new Uint8Array(spkiBuf), 64)
  } catch {
    throw new SshAgeCryptoError("invalidSshKey", "Invalid RSA public key parameters")
  }

  const comment = sanitizeComment(params.comment)
  const publicBlob = encodeRsaPublicBlob(eMinimal, nMinimal)
  const opensshPublic = comment
    ? `ssh-rsa ${bytesToBase64(publicBlob)} ${comment}`
    : `ssh-rsa ${bytesToBase64(publicBlob)}`

  let opensshPrivate: string | undefined
  let pkcs8Pem: string | undefined
  let privateJwk: JWK | undefined

  if (params.privateParts) {
    const nBig = bytesToBigInt(nMinimal)
    const dBig = bytesToBigInt(params.privateParts.d)
    const pBig = bytesToBigInt(params.privateParts.p)
    const qBig = bytesToBigInt(params.privateParts.q)
    const qiBig = bytesToBigInt(params.privateParts.qi)
    const one = BigInt(1)
    if (pBig <= one || qBig <= one || pBig * qBig !== nBig) {
      throw new SshAgeCryptoError("invalidSshKey", "RSA private key primes do not match modulus")
    }
    const dpBig = params.privateParts.dp ? bytesToBigInt(params.privateParts.dp) : dBig % (pBig - one)
    const dqBig = params.privateParts.dq ? bytesToBigInt(params.privateParts.dq) : dBig % (qBig - one)

    const dMinimal = bigIntToMinimalBytes(dBig)
    const pMinimal = bigIntToMinimalBytes(pBig)
    const qMinimal = bigIntToMinimalBytes(qBig)
    const dpMinimal = bigIntToMinimalBytes(dpBig)
    const dqMinimal = bigIntToMinimalBytes(dqBig)
    const qiMinimal = bigIntToMinimalBytes(qiBig)

    privateJwk = {
      ...publicJwk,
      d: bytesToBase64Url(dMinimal),
      p: bytesToBase64Url(pMinimal),
      q: bytesToBase64Url(qMinimal),
      dp: bytesToBase64Url(dpMinimal),
      dq: bytesToBase64Url(dqMinimal),
      qi: bytesToBase64Url(qiMinimal),
    }

    try {
      const privateCryptoKey = await subtle.importKey(
        "jwk",
        privateJwk,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        true,
        ["sign"],
      )
      const pkcs8Buf = await subtle.exportKey("pkcs8", privateCryptoKey)
      pkcs8Pem = formatPem("PRIVATE KEY", new Uint8Array(pkcs8Buf), 64)
    } catch {
      throw new SshAgeCryptoError("invalidSshKey", "Unable to export RSA PKCS#8 private key")
    }

    opensshPrivate = encodeRsaOpenSshPrivateKey(
      {
        n: nMinimal,
        e: eMinimal,
        d: dMinimal,
        qi: qiMinimal,
        p: pMinimal,
        q: qMinimal,
      },
      comment,
    )
  }

  const sha256Digest = sha256(publicBlob)
  const sha256Fingerprint = computeSshSha256Fingerprint(publicBlob)
  const md5Fingerprint = computeSshMd5Fingerprint(publicBlob)
  const jwkThumbprint = await calculateJwkThumbprint(publicJwk, "sha256")
  const randomart = renderDrunkenBishopRandomart(sha256Digest, `RSA ${bitLength}`, "SHA256")

  return {
    kind: params.privateParts ? "private" : "public",
    detectedFormat: params.detectedFormat,
    family: "rsa",
    sshKeyType: "ssh-rsa",
    algorithmLabel: `RSA ${bitLength}`,
    bitLength,
    comment,
    opensshPublic,
    opensshPrivate,
    spkiPem,
    pkcs8Pem,
    publicJwk,
    publicJwkJson: JSON.stringify(publicJwk, null, 2),
    privateJwk,
    privateJwkJson: privateJwk ? JSON.stringify(privateJwk, null, 2) : undefined,
    sha256Fingerprint,
    md5Fingerprint,
    jwkThumbprint,
    randomart,
  }
}

// ============================================================================
// Mode 1: SSH Keypair Generation
// ============================================================================

export async function generateSshKeypair(
  algorithm: SshKeyAlgorithm,
  commentInput = "",
): Promise<SshKeyBundle> {
  const comment = sanitizeComment(commentInput)

  if (algorithm === "ed25519") {
    const { secretKey, publicKey } = ed25519.keygen()
    return buildEd25519Bundle({
      publicKey32: publicKey,
      seed32: secretKey,
      comment,
      detectedFormat: "openssh-private",
    })
  }

  if (algorithm === "ecdsa-p256" || algorithm === "ecdsa-p384" || algorithm === "ecdsa-p521") {
    const namedCurve =
      algorithm === "ecdsa-p256" ? "P-256" : algorithm === "ecdsa-p384" ? "P-384" : "P-521"
    const spec = ECDSA_CURVES[namedCurve]
    const subtle = getSubtleCrypto()
    const keyPair = await subtle.generateKey(
      { name: "ECDSA", namedCurve },
      true,
      ["sign", "verify"],
    )
    const privJwk = (await subtle.exportKey("jwk", keyPair.privateKey)) as JWK
    if (!privJwk.x || !privJwk.y || !privJwk.d) {
      throw new SshAgeCryptoError("invalidJwk", "Generated ECDSA key missing coordinates")
    }
    return buildEcdsaBundle({
      spec,
      xBytes: base64UrlToBytes(privJwk.x),
      yBytes: base64UrlToBytes(privJwk.y),
      dBytes: base64UrlToBytes(privJwk.d),
      comment,
      detectedFormat: "openssh-private",
    })
  }

  if (algorithm === "rsa-2048" || algorithm === "rsa-4096") {
    const modulusLength = algorithm === "rsa-2048" ? 2048 : 4096
    const subtle = getSubtleCrypto()
    const keyPair = await subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength,
        publicExponent: new Uint8Array([0x01, 0x00, 0x01]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    )
    const privJwk = (await subtle.exportKey("jwk", keyPair.privateKey)) as JWK
    if (
      !privJwk.n ||
      !privJwk.e ||
      !privJwk.d ||
      !privJwk.p ||
      !privJwk.q ||
      !privJwk.dp ||
      !privJwk.dq ||
      !privJwk.qi
    ) {
      throw new SshAgeCryptoError("invalidJwk", "Generated RSA key missing CRT components")
    }
    return buildRsaBundle({
      nBytes: base64UrlToBytes(privJwk.n),
      eBytes: base64UrlToBytes(privJwk.e),
      privateParts: {
        d: base64UrlToBytes(privJwk.d),
        p: base64UrlToBytes(privJwk.p),
        q: base64UrlToBytes(privJwk.q),
        dp: base64UrlToBytes(privJwk.dp),
        dq: base64UrlToBytes(privJwk.dq),
        qi: base64UrlToBytes(privJwk.qi),
      },
      comment,
      detectedFormat: "openssh-private",
    })
  }

  throw new SshAgeCryptoError("unsupportedKeyType", `Unsupported algorithm: ${String(algorithm)}`)
}

// ============================================================================
// Mode 2: SSH / PEM / JWK Auto-Detection, Inspection & Lossless Conversion
// ============================================================================

async function parseOpenSshPublicKey(rawText: string): Promise<SshKeyBundle> {
  const singleLine = rawText.trim()
  const match = singleLine.match(/^(\S+)\s+([A-Za-z0-9+/=]+)(?:\s+([\s\S]*))?$/)
  if (!match) {
    throw new SshAgeCryptoError("invalidSshKey", "Malformed OpenSSH public key line")
  }
  const declaredType = match[1]
  const blob = strictBase64Decode(match[2])
  const comment = sanitizeComment(match[3] ?? "")
  const reader = new SshBufferReader(blob)
  const keyType = reader.readUtf8()
  if (keyType !== declaredType) {
    throw new SshAgeCryptoError(
      "invalidSshKey",
      `Key type mismatch: line declares "${declaredType}" but blob encodes "${keyType}"`,
    )
  }

  if (keyType === "ssh-ed25519") {
    const pub32 = reader.readBytes()
    if (reader.remaining !== 0) {
      throw new SshAgeCryptoError("invalidSshKey", "Trailing bytes in Ed25519 public blob")
    }
    return buildEd25519Bundle({
      publicKey32: pub32,
      comment,
      detectedFormat: "openssh-public",
    })
  }

  if (keyType in ECDSA_BY_SSH_TYPE) {
    const spec = ECDSA_BY_SSH_TYPE[keyType]
    const curveName = reader.readUtf8()
    if (curveName !== spec.sshCurveName) {
      throw new SshAgeCryptoError("invalidSshKey", `Unexpected ECDSA curve "${curveName}"`)
    }
    const point = reader.readBytes()
    if (reader.remaining !== 0) {
      throw new SshAgeCryptoError("invalidSshKey", "Trailing bytes in ECDSA public blob")
    }
    if (point.length !== 1 + spec.coordLength * 2 || point[0] !== 0x04) {
      throw new SshAgeCryptoError("invalidSshKey", "Only uncompressed SEC1 ECDSA points are supported")
    }
    const xBytes = point.subarray(1, 1 + spec.coordLength)
    const yBytes = point.subarray(1 + spec.coordLength)
    return buildEcdsaBundle({
      spec,
      xBytes,
      yBytes,
      comment,
      detectedFormat: "openssh-public",
    })
  }

  if (keyType === "ssh-rsa") {
    const eBytes = reader.readMpintUnsigned()
    const nBytes = reader.readMpintUnsigned()
    if (reader.remaining !== 0) {
      throw new SshAgeCryptoError("invalidSshKey", "Trailing bytes in RSA public blob")
    }
    return buildRsaBundle({
      nBytes,
      eBytes,
      comment,
      detectedFormat: "openssh-public",
    })
  }

  throw new SshAgeCryptoError("unsupportedKeyType", `Unsupported OpenSSH key type: ${keyType}`)
}

async function parseOpenSshPrivateKey(der: Uint8Array): Promise<SshKeyBundle> {
  if (
    der.length < OPENSSH_AUTH_MAGIC.length ||
    !bytesEqual(der.subarray(0, OPENSSH_AUTH_MAGIC.length), OPENSSH_AUTH_MAGIC)
  ) {
    throw new SshAgeCryptoError("invalidSshKey", "Missing openssh-key-v1 magic header")
  }
  const reader = new SshBufferReader(der.subarray(OPENSSH_AUTH_MAGIC.length))
  const cipherName = reader.readUtf8()
  const kdfName = reader.readUtf8()
  reader.readBytes() // kdfoptions
  const keyCount = reader.readUint32()

  if (cipherName !== "none" || kdfName !== "none") {
    throw new SshAgeCryptoError("encryptedPrivateKeyUnsupported")
  }
  if (keyCount !== 1) {
    throw new SshAgeCryptoError(
      "unsupportedKeyType",
      `Expected 1 key in OpenSSH container, found ${keyCount}`,
    )
  }

  const publicBlob = reader.readBytes()
  const privateSection = reader.readBytes()
  const privReader = new SshBufferReader(privateSection)
  const check1 = privReader.readUint32()
  const check2 = privReader.readUint32()
  if (check1 !== check2) {
    throw new SshAgeCryptoError("invalidSshKey", "OpenSSH private key checkint mismatch")
  }

  const keyType = privReader.readUtf8()

  if (keyType === "ssh-ed25519") {
    const pub32 = privReader.readBytes()
    const sk64 = privReader.readBytes()
    const comment = privReader.readUtf8()
    verifyOpenSshPadding(privReader)
    if (pub32.length !== 32 || sk64.length !== 64) {
      throw new SshAgeCryptoError("invalidSshKey", "Invalid Ed25519 private key length")
    }
    const seed32 = sk64.subarray(0, 32)
    const skPub = sk64.subarray(32, 64)
    if (!bytesEqual(pub32, skPub) || !bytesEqual(encodeEd25519PublicBlob(pub32), publicBlob)) {
      throw new SshAgeCryptoError("invalidSshKey", "Ed25519 public/private blob mismatch")
    }
    return buildEd25519Bundle({
      publicKey32: pub32,
      seed32,
      comment,
      detectedFormat: "openssh-private",
    })
  }

  if (keyType in ECDSA_BY_SSH_TYPE) {
    const spec = ECDSA_BY_SSH_TYPE[keyType]
    const curveName = privReader.readUtf8()
    if (curveName !== spec.sshCurveName) {
      throw new SshAgeCryptoError("invalidSshKey", `Unexpected ECDSA curve "${curveName}"`)
    }
    const point = privReader.readBytes()
    const dBytes = privReader.readMpintUnsigned()
    const comment = privReader.readUtf8()
    verifyOpenSshPadding(privReader)
    if (point.length !== 1 + spec.coordLength * 2 || point[0] !== 0x04) {
      throw new SshAgeCryptoError("invalidSshKey", "Invalid uncompressed ECDSA public point")
    }
    if (!bytesEqual(encodeEcdsaPublicBlob(spec, point), publicBlob)) {
      throw new SshAgeCryptoError("invalidSshKey", "ECDSA public/private blob mismatch")
    }
    return buildEcdsaBundle({
      spec,
      xBytes: point.subarray(1, 1 + spec.coordLength),
      yBytes: point.subarray(1 + spec.coordLength),
      dBytes,
      comment,
      detectedFormat: "openssh-private",
    })
  }

  if (keyType === "ssh-rsa") {
    const nBytes = privReader.readMpintUnsigned()
    const eBytes = privReader.readMpintUnsigned()
    const dBytes = privReader.readMpintUnsigned()
    const qiBytes = privReader.readMpintUnsigned()
    const pBytes = privReader.readMpintUnsigned()
    const qBytes = privReader.readMpintUnsigned()
    const comment = privReader.readUtf8()
    verifyOpenSshPadding(privReader)
    if (!bytesEqual(encodeRsaPublicBlob(eBytes, nBytes), publicBlob)) {
      throw new SshAgeCryptoError("invalidSshKey", "RSA public/private blob mismatch")
    }
    return buildRsaBundle({
      nBytes,
      eBytes,
      privateParts: { d: dBytes, p: pBytes, q: qBytes, qi: qiBytes },
      comment,
      detectedFormat: "openssh-private",
    })
  }

  throw new SshAgeCryptoError("unsupportedKeyType", `Unsupported OpenSSH key type: ${keyType}`)
}

function verifyOpenSshPadding(reader: SshBufferReader): void {
  const pad = reader.readRaw(reader.remaining)
  for (let i = 0; i < pad.length; i++) {
    if (pad[i] !== i + 1) {
      throw new SshAgeCryptoError("invalidSshKey", "Invalid OpenSSH private key padding")
    }
  }
}

async function parseSpkiPem(der: Uint8Array): Promise<SshKeyBundle> {
  // Check Ed25519 SPKI directly via ASN.1 (works in all runtimes regardless of WebCrypto Ed25519 support)
  try {
    const top = readDerNode(der, 0)
    if (top.tag === 0x30 && top.nextOffset === der.length) {
      const topChildren = readDerChildren(top.value)
      if (topChildren.length === 2 && topChildren[0].tag === 0x30 && topChildren[1].tag === 0x03) {
        const algChildren = readDerChildren(topChildren[0].value)
        if (
          algChildren.length >= 1 &&
          algChildren[0].tag === 0x06 &&
          bytesEqual(algChildren[0].value, ED25519_OID)
        ) {
          const bitString = topChildren[1].value
          if (bitString.length === 33 && bitString[0] === 0x00) {
            return buildEd25519Bundle({
              publicKey32: bitString.subarray(1),
              comment: "",
              detectedFormat: "spki-pem",
            })
          }
        }
      }
    }
  } catch {
    // Fall through to WebCrypto SPKI attempts
  }

  const subtle = getSubtleCrypto()
  const derBuf = der.slice().buffer

  // Try ECDSA curves
  for (const namedCurve of ["P-256", "P-384", "P-521"] as const) {
    try {
      const key = await subtle.importKey(
        "spki",
        derBuf,
        { name: "ECDSA", namedCurve },
        true,
        ["verify"],
      )
      const jwk = (await subtle.exportKey("jwk", key)) as JWK
      if (jwk.x && jwk.y) {
        return buildEcdsaBundle({
          spec: ECDSA_CURVES[namedCurve],
          xBytes: base64UrlToBytes(jwk.x),
          yBytes: base64UrlToBytes(jwk.y),
          comment: "",
          detectedFormat: "spki-pem",
        })
      }
    } catch {
      // Try next algorithm
    }
  }

  // Try RSA
  try {
    const key = await subtle.importKey(
      "spki",
      derBuf,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      true,
      ["verify"],
    )
    const jwk = (await subtle.exportKey("jwk", key)) as JWK
    if (jwk.n && jwk.e) {
      return buildRsaBundle({
        nBytes: base64UrlToBytes(jwk.n),
        eBytes: base64UrlToBytes(jwk.e),
        comment: "",
        detectedFormat: "spki-pem",
      })
    }
  } catch {
    // Not RSA SPKI
  }

  throw new SshAgeCryptoError("invalidPem", "Unsupported or malformed SPKI PUBLIC KEY PEM")
}

async function parsePkcs8Pem(der: Uint8Array): Promise<SshKeyBundle> {
  // Check Ed25519 PKCS#8 (RFC 8410 v1 or v2) directly via ASN.1
  try {
    const top = readDerNode(der, 0)
    if (top.tag === 0x30 && top.nextOffset === der.length) {
      const topChildren = readDerChildren(top.value)
      if (
        topChildren.length >= 3 &&
        topChildren[0].tag === 0x02 &&
        topChildren[1].tag === 0x30 &&
        topChildren[2].tag === 0x04
      ) {
        const algChildren = readDerChildren(topChildren[1].value)
        if (
          algChildren.length >= 1 &&
          algChildren[0].tag === 0x06 &&
          bytesEqual(algChildren[0].value, ED25519_OID)
        ) {
          const innerOctet = readDerNode(topChildren[2].value, 0)
          if (innerOctet.tag === 0x04 && innerOctet.value.length === 32) {
            const seed32 = innerOctet.value
            const pub32 = ed25519.getPublicKey(seed32)
            return buildEd25519Bundle({
              publicKey32: pub32,
              seed32,
              comment: "",
              detectedFormat: "pkcs8-pem",
            })
          }
        }
      }
    }
  } catch {
    // Fall through to WebCrypto PKCS#8 attempts
  }

  const subtle = getSubtleCrypto()
  const derBuf = der.slice().buffer

  for (const namedCurve of ["P-256", "P-384", "P-521"] as const) {
    try {
      const key = await subtle.importKey(
        "pkcs8",
        derBuf,
        { name: "ECDSA", namedCurve },
        true,
        ["sign"],
      )
      const jwk = (await subtle.exportKey("jwk", key)) as JWK
      if (jwk.x && jwk.y && jwk.d) {
        return buildEcdsaBundle({
          spec: ECDSA_CURVES[namedCurve],
          xBytes: base64UrlToBytes(jwk.x),
          yBytes: base64UrlToBytes(jwk.y),
          dBytes: base64UrlToBytes(jwk.d),
          comment: "",
          detectedFormat: "pkcs8-pem",
        })
      }
    } catch {
      // Try next curve
    }
  }

  try {
    const key = await subtle.importKey(
      "pkcs8",
      derBuf,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      true,
      ["sign"],
    )
    const jwk = (await subtle.exportKey("jwk", key)) as JWK
    if (jwk.n && jwk.e && jwk.d && jwk.p && jwk.q && jwk.dp && jwk.dq && jwk.qi) {
      return buildRsaBundle({
        nBytes: base64UrlToBytes(jwk.n),
        eBytes: base64UrlToBytes(jwk.e),
        privateParts: {
          d: base64UrlToBytes(jwk.d),
          p: base64UrlToBytes(jwk.p),
          q: base64UrlToBytes(jwk.q),
          dp: base64UrlToBytes(jwk.dp),
          dq: base64UrlToBytes(jwk.dq),
          qi: base64UrlToBytes(jwk.qi),
        },
        comment: "",
        detectedFormat: "pkcs8-pem",
      })
    }
  } catch {
    // Not RSA PKCS#8
  }

  throw new SshAgeCryptoError("invalidPem", "Unsupported or malformed PKCS#8 PRIVATE KEY PEM")
}

async function parsePkcs1RsaPublicPem(der: Uint8Array): Promise<SshKeyBundle> {
  const seq = readDerNode(der, 0)
  if (seq.tag !== 0x30 || seq.nextOffset !== der.length) {
    throw new SshAgeCryptoError("invalidPem", "Invalid PKCS#1 RSA PUBLIC KEY structure")
  }
  const fields = readDerChildren(seq.value)
  if (fields.length !== 2 || fields[0].tag !== 0x02 || fields[1].tag !== 0x02) {
    throw new SshAgeCryptoError("invalidPem", "Invalid PKCS#1 RSA PUBLIC KEY integers")
  }
  return buildRsaBundle({
    nBytes: derIntegerToUnsignedBytes(fields[0].value),
    eBytes: derIntegerToUnsignedBytes(fields[1].value),
    comment: "",
    detectedFormat: "pkcs1-rsa-public",
  })
}

async function parsePkcs1RsaPrivatePem(der: Uint8Array): Promise<SshKeyBundle> {
  const seq = readDerNode(der, 0)
  if (seq.tag !== 0x30 || seq.nextOffset !== der.length) {
    throw new SshAgeCryptoError("invalidPem", "Invalid PKCS#1 RSA PRIVATE KEY structure")
  }
  const fields = readDerChildren(seq.value)
  if (fields.length < 9 || fields.slice(0, 9).some((node) => node.tag !== 0x02)) {
    throw new SshAgeCryptoError("invalidPem", "Invalid PKCS#1 RSA PRIVATE KEY fields")
  }
  return buildRsaBundle({
    nBytes: derIntegerToUnsignedBytes(fields[1].value),
    eBytes: derIntegerToUnsignedBytes(fields[2].value),
    privateParts: {
      d: derIntegerToUnsignedBytes(fields[3].value),
      p: derIntegerToUnsignedBytes(fields[4].value),
      q: derIntegerToUnsignedBytes(fields[5].value),
      dp: derIntegerToUnsignedBytes(fields[6].value),
      dq: derIntegerToUnsignedBytes(fields[7].value),
      qi: derIntegerToUnsignedBytes(fields[8].value),
    },
    comment: "",
    detectedFormat: "pkcs1-rsa-private",
  })
}

async function parseSec1EcPrivatePem(der: Uint8Array): Promise<SshKeyBundle> {
  const seq = readDerNode(der, 0)
  if (seq.tag !== 0x30 || seq.nextOffset !== der.length) {
    throw new SshAgeCryptoError("invalidPem", "Invalid SEC1 EC PRIVATE KEY structure")
  }
  const fields = readDerChildren(seq.value)
  if (fields.length < 2 || fields[0].tag !== 0x02 || fields[1].tag !== 0x04) {
    throw new SshAgeCryptoError("invalidPem", "Missing SEC1 EC private scalar")
  }
  const dBytes = fields[1].value
  let matchedSpec: EcdsaCurveSpec | undefined
  for (const node of fields.slice(2)) {
    if (node.tag === 0xa0) {
      const oidNode = readDerNode(node.value, 0)
      if (oidNode.tag === 0x06) {
        matchedSpec = Object.values(ECDSA_CURVES).find((spec) =>
          bytesEqual(spec.oidBytes, oidNode.value),
        )
      }
    }
  }
  if (!matchedSpec) {
    throw new SshAgeCryptoError("unsupportedKeyType", "Unsupported SEC1 EC curve OID")
  }
  const dPadded = leftPadBytes(dBytes, matchedSpec.coordLength)
  const uncompressed = matchedSpec.nobleCurve.getPublicKey(dPadded, false)
  return buildEcdsaBundle({
    spec: matchedSpec,
    xBytes: uncompressed.subarray(1, 1 + matchedSpec.coordLength),
    yBytes: uncompressed.subarray(1 + matchedSpec.coordLength),
    dBytes: dPadded,
    comment: "",
    detectedFormat: "sec1-ec-private",
  })
}

async function parseJwkInput(rawText: string): Promise<SshKeyBundle> {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch {
    throw new SshAgeCryptoError("invalidJwk", "Input is not valid JSON")
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new SshAgeCryptoError("invalidJwk", "JWK must be a JSON object")
  }
  const jwk = parsed as JWK

  if (jwk.kty === "OKP") {
    if (jwk.crv !== "Ed25519") {
      throw new SshAgeCryptoError("unsupportedKeyType", `Unsupported OKP curve: ${String(jwk.crv)}`)
    }
    const seed32 = typeof jwk.d === "string" ? base64UrlToBytes(jwk.d) : undefined
    let pub32: Uint8Array
    if (typeof jwk.x === "string") {
      pub32 = base64UrlToBytes(jwk.x)
    } else if (seed32) {
      pub32 = ed25519.getPublicKey(seed32)
    } else {
      throw new SshAgeCryptoError("invalidJwk", "Ed25519 JWK requires x or d")
    }
    return buildEd25519Bundle({
      publicKey32: pub32,
      seed32,
      comment: "",
      detectedFormat: seed32 ? "jwk-private" : "jwk-public",
    })
  }

  if (jwk.kty === "EC") {
    if (jwk.crv !== "P-256" && jwk.crv !== "P-384" && jwk.crv !== "P-521") {
      throw new SshAgeCryptoError("unsupportedKeyType", `Unsupported EC curve: ${String(jwk.crv)}`)
    }
    const spec = ECDSA_CURVES[jwk.crv]
    const dBytes = typeof jwk.d === "string" ? base64UrlToBytes(jwk.d) : undefined
    let xBytes: Uint8Array
    let yBytes: Uint8Array
    if (typeof jwk.x === "string" && typeof jwk.y === "string") {
      xBytes = base64UrlToBytes(jwk.x)
      yBytes = base64UrlToBytes(jwk.y)
    } else if (dBytes) {
      const uncompressed = spec.nobleCurve.getPublicKey(leftPadBytes(dBytes, spec.coordLength), false)
      xBytes = uncompressed.subarray(1, 1 + spec.coordLength)
      yBytes = uncompressed.subarray(1 + spec.coordLength)
    } else {
      throw new SshAgeCryptoError("invalidJwk", "EC JWK requires x and y coordinates")
    }
    return buildEcdsaBundle({
      spec,
      xBytes,
      yBytes,
      dBytes,
      comment: "",
      detectedFormat: dBytes ? "jwk-private" : "jwk-public",
    })
  }

  if (jwk.kty === "RSA") {
    if (typeof jwk.n !== "string" || typeof jwk.e !== "string") {
      throw new SshAgeCryptoError("invalidJwk", "RSA JWK requires n and e")
    }
    const isPrivate = typeof jwk.d === "string"
    if (isPrivate) {
      if (
        typeof jwk.p !== "string" ||
        typeof jwk.q !== "string" ||
        typeof jwk.qi !== "string"
      ) {
        throw new SshAgeCryptoError(
          "invalidJwk",
          "RSA private JWK requires full CRT parameters (d, p, q, qi)",
        )
      }
      return buildRsaBundle({
        nBytes: base64UrlToBytes(jwk.n),
        eBytes: base64UrlToBytes(jwk.e),
        privateParts: {
          d: base64UrlToBytes(jwk.d as string),
          p: base64UrlToBytes(jwk.p),
          q: base64UrlToBytes(jwk.q),
          dp: typeof jwk.dp === "string" ? base64UrlToBytes(jwk.dp) : undefined,
          dq: typeof jwk.dq === "string" ? base64UrlToBytes(jwk.dq) : undefined,
          qi: base64UrlToBytes(jwk.qi),
        },
        comment: "",
        detectedFormat: "jwk-private",
      })
    }
    return buildRsaBundle({
      nBytes: base64UrlToBytes(jwk.n),
      eBytes: base64UrlToBytes(jwk.e),
      comment: "",
      detectedFormat: "jwk-public",
    })
  }

  throw new SshAgeCryptoError("unsupportedKeyType", `Unsupported JWK key type: ${String(jwk.kty)}`)
}

export async function inspectAndConvertKey(
  rawInput: string,
  commentOverride?: string,
): Promise<SshKeyBundle> {
  if (rawInput.length > SSH_AGE_LIMITS.maxKeyTextChars) {
    throw new SshAgeCryptoError("inputTooLarge")
  }
  const trimmed = rawInput.trim()
  if (!trimmed) {
    throw new SshAgeCryptoError("emptyInput")
  }

  let bundle: SshKeyBundle

  if (trimmed.startsWith("{")) {
    bundle = await parseJwkInput(trimmed)
  } else if (trimmed.includes("-----BEGIN ")) {
    const pem = parsePemBlock(trimmed)
    if (!pem) {
      throw new SshAgeCryptoError("invalidPem", "Could not locate matching PEM header and footer")
    }
    switch (pem.label) {
      case "OPENSSH PRIVATE KEY":
        bundle = await parseOpenSshPrivateKey(pem.der)
        break
      case "PUBLIC KEY":
        bundle = await parseSpkiPem(pem.der)
        break
      case "PRIVATE KEY":
        bundle = await parsePkcs8Pem(pem.der)
        break
      case "ENCRYPTED PRIVATE KEY":
        throw new SshAgeCryptoError("encryptedPrivateKeyUnsupported")
      case "RSA PUBLIC KEY":
        bundle = await parsePkcs1RsaPublicPem(pem.der)
        break
      case "RSA PRIVATE KEY":
        bundle = await parsePkcs1RsaPrivatePem(pem.der)
        break
      case "EC PRIVATE KEY":
        bundle = await parseSec1EcPrivatePem(pem.der)
        break
      default:
        throw new SshAgeCryptoError("unsupportedKeyType", `Unsupported PEM label: ${pem.label}`)
    }
  } else if (
    /^(?:ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384|ecdsa-sha2-nistp521)\s+/.test(
      trimmed,
    )
  ) {
    bundle = await parseOpenSshPublicKey(trimmed)
  } else {
    throw new SshAgeCryptoError("invalidSshKey", "Unrecognized key format (expected OpenSSH, PEM, or JWK)")
  }

  if (commentOverride !== undefined && commentOverride !== bundle.comment) {
    const nextComment = sanitizeComment(commentOverride)
    const parts = bundle.opensshPublic.split(/\s+/)
    const opensshPublic = nextComment ? `${parts[0]} ${parts[1]} ${nextComment}` : `${parts[0]} ${parts[1]}`
    let opensshPrivate = bundle.opensshPrivate
    if (bundle.kind === "private" && bundle.privateJwk) {
      if (bundle.family === "ed25519" && bundle.privateJwk.d && bundle.privateJwk.x) {
        opensshPrivate = encodeEd25519OpenSshPrivateKey(
          base64UrlToBytes(bundle.privateJwk.d),
          base64UrlToBytes(bundle.privateJwk.x),
          nextComment,
        )
      } else if (bundle.family === "ecdsa" && bundle.curve && bundle.curve !== "Ed25519" && bundle.privateJwk.d && bundle.privateJwk.x && bundle.privateJwk.y) {
        const spec = ECDSA_CURVES[bundle.curve]
        const x = leftPadBytes(base64UrlToBytes(bundle.privateJwk.x), spec.coordLength)
        const y = leftPadBytes(base64UrlToBytes(bundle.privateJwk.y), spec.coordLength)
        const d = leftPadBytes(base64UrlToBytes(bundle.privateJwk.d), spec.coordLength)
        opensshPrivate = encodeEcdsaOpenSshPrivateKey(
          spec,
          concatBytes(new Uint8Array([0x04]), x, y),
          d,
          nextComment,
        )
      } else if (
        bundle.family === "rsa" &&
        bundle.privateJwk.n &&
        bundle.privateJwk.e &&
        bundle.privateJwk.d &&
        bundle.privateJwk.p &&
        bundle.privateJwk.q &&
        bundle.privateJwk.qi
      ) {
        opensshPrivate = encodeRsaOpenSshPrivateKey(
          {
            n: base64UrlToBytes(bundle.privateJwk.n),
            e: base64UrlToBytes(bundle.privateJwk.e),
            d: base64UrlToBytes(bundle.privateJwk.d),
            p: base64UrlToBytes(bundle.privateJwk.p),
            q: base64UrlToBytes(bundle.privateJwk.q),
            qi: base64UrlToBytes(bundle.privateJwk.qi),
          },
          nextComment,
        )
      }
    }
    return {
      ...bundle,
      comment: nextComment,
      opensshPublic,
      opensshPrivate,
    }
  }

  return bundle
}

// ============================================================================
// Mode 3: age Modern Local Encryption (age-encryption@0.4.0)
// ============================================================================

export async function generateAgeKeypair(
  mode: AgeIdentityMode = "x25519",
): Promise<AgeKeypairResult> {
  // CRITICAL: age-encryption@0.4.0 generateIdentity() defaults to PQ hybrid.
  // Explicitly call generateX25519Identity() for classic X25519 and generateHybridIdentity() for PQ hybrid.
  const identity =
    mode === "pq-hybrid"
      ? await generateHybridIdentity()
      : await generateX25519Identity()
  const recipient = await identityToRecipient(identity)
  const createdAtIso = new Date().toISOString()
  const keyFileText = [
    `# created: ${createdAtIso}`,
    `# public key: ${recipient}`,
    identity,
  ].join("\n")

  return {
    mode,
    identity,
    recipient,
    createdAtIso,
    keyFileText,
  }
}

export function classifyAgeRecipient(recipient: string): AgeRecipientClass {
  const normalized = recipient.trim()
  if (normalized.startsWith("age1pq1") || normalized.startsWith("age1tagpq1")) {
    return "pq-hybrid"
  }
  if (normalized.startsWith("age1")) {
    return "classic"
  }
  throw new SshAgeCryptoError("invalidAgeRecipient", `Unrecognized age recipient: ${normalized.slice(0, 24)}`)
}

export function parseAgeRecipients(rawText: string): ParsedAgeRecipients {
  if (rawInputTooLong(rawText, SSH_AGE_LIMITS.maxKeyTextChars)) {
    throw new SshAgeCryptoError("inputTooLarge")
  }
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))

  if (lines.length === 0) {
    throw new SshAgeCryptoError("invalidAgeRecipient", "At least one age recipient is required")
  }
  if (lines.length > SSH_AGE_LIMITS.maxRecipients) {
    throw new SshAgeCryptoError("tooManyRecipients")
  }

  const probe = new Encrypter()
  const deduped: string[] = []
  const seen = new Set<string>()
  let detectedClass: AgeRecipientClass | null = null

  for (const line of lines) {
    const recClass = classifyAgeRecipient(line)
    if (detectedClass !== null && detectedClass !== recClass) {
      throw new SshAgeCryptoError(
        "mixedAgeRecipientModes",
        "Cannot mix post-quantum hybrid (age1pq1...) and classic X25519 (age1...) recipients",
      )
    }
    detectedClass = recClass
    if (seen.has(line)) continue
    try {
      probe.addRecipient(line)
    } catch (err) {
      throw new SshAgeCryptoError(
        "invalidAgeRecipient",
        err instanceof Error ? err.message : "Invalid age recipient",
      )
    }
    seen.add(line)
    deduped.push(line)
  }

  return {
    recipients: deduped,
    recipientClass: detectedClass!,
  }
}

export async function parseAgeIdentities(rawText: string): Promise<ParsedAgeIdentity[]> {
  if (rawInputTooLong(rawText, SSH_AGE_LIMITS.maxKeyTextChars)) {
    throw new SshAgeCryptoError("inputTooLarge")
  }
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))

  if (lines.length === 0) {
    throw new SshAgeCryptoError("invalidAgeIdentity", "At least one AGE-SECRET-KEY identity is required")
  }
  if (lines.length > SSH_AGE_LIMITS.maxRecipients) {
    throw new SshAgeCryptoError("tooManyRecipients")
  }

  const results: ParsedAgeIdentity[] = []
  const seen = new Set<string>()
  for (const line of lines) {
    if (!line.startsWith("AGE-SECRET-KEY-1") && !line.startsWith("AGE-SECRET-KEY-PQ-1")) {
      throw new SshAgeCryptoError("invalidAgeIdentity", "Identity must start with AGE-SECRET-KEY-1 or AGE-SECRET-KEY-PQ-1")
    }
    if (seen.has(line)) continue
    let recipient: string
    try {
      recipient = await identityToRecipient(line)
    } catch {
      throw new SshAgeCryptoError("invalidAgeIdentity", "Malformed age secret key")
    }
    seen.add(line)
    results.push({
      identity: line,
      recipient,
      mode: line.startsWith("AGE-SECRET-KEY-PQ-1") ? "pq-hybrid" : "x25519",
    })
  }
  return results
}

function buildAgeEncrypter(options: {
  authMode: AgeCryptoAuthMode
  recipientsText?: string
  passphrase?: string
  scryptWorkFactor?: number
}): { encrypter: Encrypter; recipientCount: number; recipientClass?: AgeRecipientClass } {
  const encrypter = new Encrypter()

  if (options.authMode === "passphrase") {
    const passphrase = options.passphrase ?? ""
    if (!passphrase) {
      throw new SshAgeCryptoError("emptyPassphrase")
    }
    const workFactor = options.scryptWorkFactor ?? SSH_AGE_LIMITS.defaultScryptWorkFactor
    if (
      !Number.isInteger(workFactor) ||
      workFactor < SSH_AGE_LIMITS.minScryptWorkFactor ||
      workFactor > SSH_AGE_LIMITS.maxScryptWorkFactor
    ) {
      throw new SshAgeCryptoError("invalidWorkFactor")
    }
    encrypter.setScryptWorkFactor(workFactor)
    encrypter.setPassphrase(passphrase)
    return { encrypter, recipientCount: 1 }
  }

  const parsed = parseAgeRecipients(options.recipientsText ?? "")
  for (const recipient of parsed.recipients) {
    encrypter.addRecipient(recipient)
  }
  return {
    encrypter,
    recipientCount: parsed.recipients.length,
    recipientClass: parsed.recipientClass,
  }
}

async function buildAgeDecrypter(options: {
  authMode: AgeCryptoAuthMode
  identitiesText?: string
  passphrase?: string
}): Promise<Decrypter> {
  const decrypter = new Decrypter()
  if (options.authMode === "passphrase") {
    const passphrase = options.passphrase ?? ""
    if (!passphrase) {
      throw new SshAgeCryptoError("emptyPassphrase")
    }
    decrypter.addPassphrase(passphrase)
    return decrypter
  }

  const identities = await parseAgeIdentities(options.identitiesText ?? "")
  for (const item of identities) {
    decrypter.addIdentity(item.identity)
  }
  return decrypter
}

export async function encryptAgeText(options: {
  plaintext: string
  authMode: AgeCryptoAuthMode
  recipientsText?: string
  passphrase?: string
  scryptWorkFactor?: number
}): Promise<AgeTextEncryptResult> {
  if (!options.plaintext) {
    throw new SshAgeCryptoError("emptyAgeInput")
  }
  const inputBytes = textEncoder.encode(options.plaintext)
  if (inputBytes.byteLength > SSH_AGE_LIMITS.maxAgeTextChars) {
    throw new SshAgeCryptoError("inputTooLarge")
  }

  const { encrypter, recipientCount, recipientClass } = buildAgeEncrypter(options)
  const encryptedBytes = await encrypter.encrypt(inputBytes)
  const armoredText = armor.encode(encryptedBytes)

  return {
    armoredText,
    bytes: encryptedBytes,
    inputBytes: inputBytes.byteLength,
    outputBytes: encryptedBytes.byteLength,
    authMode: options.authMode,
    recipientCount,
    recipientClass,
  }
}

export async function decryptAgeText(options: {
  ciphertextText: string
  authMode: AgeCryptoAuthMode
  identitiesText?: string
  passphrase?: string
}): Promise<AgeTextDecryptResult> {
  const trimmed = options.ciphertextText.trim()
  if (!trimmed) {
    throw new SshAgeCryptoError("emptyAgeInput")
  }
  if (trimmed.length > SSH_AGE_LIMITS.maxAgeTextChars) {
    throw new SshAgeCryptoError("inputTooLarge")
  }

  let ciphertextBytes: Uint8Array
  try {
    ciphertextBytes = armor.decode(trimmed)
  } catch (err) {
    throw new SshAgeCryptoError(
      "invalidAgeCiphertext",
      err instanceof Error ? err.message : "Invalid age ASCII armor",
    )
  }

  const decrypter = await buildAgeDecrypter(options)
  let plainBytes: Uint8Array
  try {
    plainBytes = await decrypter.decrypt(ciphertextBytes)
  } catch (err) {
    throw new SshAgeCryptoError(
      "ageDecryptFailed",
      err instanceof Error ? err.message : "Failed to decrypt age payload",
    )
  }

  let plaintext: string
  try {
    plaintext = textDecoderStrict.decode(plainBytes)
  } catch {
    throw new SshAgeCryptoError("notUtf8Plaintext")
  }

  return {
    plaintext,
    bytes: plainBytes,
    inputBytes: ciphertextBytes.byteLength,
    outputBytes: plainBytes.byteLength,
  }
}

export function isArmoredAgeBytes(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 64)
  if (sampleLen < 33) return false
  try {
    const prefix = new TextDecoder("ascii", { fatal: false }).decode(bytes.subarray(0, sampleLen))
    return prefix.trimStart().startsWith("-----BEGIN AGE ENCRYPTED FILE-----")
  } catch {
    return false
  }
}

export function sanitizeOutputFileName(name: string, fallback = "output"): string {
  const base = name.split(/[/\\]/).pop()?.trim() ?? ""
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "_").trim()
  if (!cleaned || cleaned === "." || cleaned === "..") return fallback
  return cleaned
}

export function deriveDecryptedFileName(fileName: string): string {
  const safe = sanitizeOutputFileName(fileName, "decrypted.bin")
  if (/\.age\.txt$/i.test(safe)) {
    const stripped = safe.slice(0, -8)
    return stripped || "decrypted.bin"
  }
  if (/\.age$/i.test(safe)) {
    const stripped = safe.slice(0, -4)
    return stripped || "decrypted.bin"
  }
  return `${safe}.decrypted`
}

export async function encryptAgeFile(options: {
  fileBytes: Uint8Array
  fileName: string
  authMode: AgeCryptoAuthMode
  recipientsText?: string
  passphrase?: string
  scryptWorkFactor?: number
  armored?: boolean
}): Promise<AgeFileEncryptResult> {
  if (options.fileBytes.byteLength === 0) {
    throw new SshAgeCryptoError("emptyAgeInput")
  }
  if (options.fileBytes.byteLength > SSH_AGE_LIMITS.maxFileBytes) {
    throw new SshAgeCryptoError("fileTooLarge")
  }

  const { encrypter, recipientCount, recipientClass } = buildAgeEncrypter(options)
  const rawCipher = await encrypter.encrypt(options.fileBytes)
  const armored = Boolean(options.armored)
  const outBytes = armored ? textEncoder.encode(armor.encode(rawCipher)) : rawCipher
  const safeBase = sanitizeOutputFileName(options.fileName, "file")
  const outName = safeBase.toLowerCase().endsWith(".age") ? safeBase : `${safeBase}.age`

  return {
    bytes: outBytes,
    fileName: outName,
    mimeType: armored ? "text/plain;charset=utf-8" : "application/octet-stream",
    inputBytes: options.fileBytes.byteLength,
    outputBytes: outBytes.byteLength,
    armored,
    authMode: options.authMode,
    recipientCount,
    recipientClass,
  }
}

export async function decryptAgeFile(options: {
  fileBytes: Uint8Array
  fileName: string
  authMode: AgeCryptoAuthMode
  identitiesText?: string
  passphrase?: string
}): Promise<AgeFileDecryptResult> {
  if (options.fileBytes.byteLength === 0) {
    throw new SshAgeCryptoError("emptyAgeInput")
  }
  if (options.fileBytes.byteLength > SSH_AGE_LIMITS.maxFileBytes) {
    throw new SshAgeCryptoError("fileTooLarge")
  }

  let rawCipher = options.fileBytes
  let wasArmored = false
  if (isArmoredAgeBytes(options.fileBytes)) {
    wasArmored = true
    try {
      const armorText = textDecoderStrict.decode(options.fileBytes)
      rawCipher = armor.decode(armorText)
    } catch (err) {
      throw new SshAgeCryptoError(
        "invalidAgeCiphertext",
        err instanceof Error ? err.message : "Invalid armored age file",
      )
    }
  }

  const decrypter = await buildAgeDecrypter(options)
  let plainBytes: Uint8Array
  try {
    plainBytes = await decrypter.decrypt(rawCipher)
  } catch (err) {
    throw new SshAgeCryptoError(
      "ageDecryptFailed",
      err instanceof Error ? err.message : "Failed to decrypt age file",
    )
  }

  return {
    bytes: plainBytes,
    fileName: deriveDecryptedFileName(options.fileName),
    inputBytes: options.fileBytes.byteLength,
    outputBytes: plainBytes.byteLength,
    wasArmored,
  }
}

// ============================================================================
// Strict File Size, MIME & Raw Blob Guards
// ============================================================================

function rawInputTooLong(text: string, maxChars: number): boolean {
  return text.length > maxChars
}

function normalizeMime(mime: string | undefined): string {
  return (mime ?? "").split(";")[0].trim().toLowerCase()
}

function getFileExtension(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? ""
  const dot = base.lastIndexOf(".")
  if (dot <= 0 || dot === base.length - 1) return ""
  return base.slice(dot + 1).toLowerCase()
}

export function validateKeyTextFile(file: File | Blob): void {
  if (file.size === 0) {
    throw new SshAgeCryptoError("emptyInput")
  }
  if (file.size > SSH_AGE_LIMITS.maxKeyTextChars) {
    throw new SshAgeCryptoError("inputTooLarge")
  }
  const mime = normalizeMime(file.type)
  if (mime && mime !== "application/octet-stream") {
    const allowedMime = mime.startsWith("text/") || ALLOWED_KEY_TEXT_MIME_EXACT.has(mime)
    if (!allowedMime) {
      throw new SshAgeCryptoError("invalidFileType", `Rejected MIME type for key file: ${mime}`)
    }
    return
  }
  if (file instanceof File) {
    const ext = getFileExtension(file.name)
    // Extensionless OpenSSH private keys like id_ed25519 / id_rsa are common!
    // Allow extensionless files or known key extensions when MIME is empty / octet-stream.
    if (ext && !ALLOWED_KEY_TEXT_EXTENSIONS.has(ext)) {
      throw new SshAgeCryptoError("invalidFileType", `Unsupported key file extension: .${ext}`)
    }
  }
}

export function validateAgeInputFile(file: File | Blob): void {
  if (file.size === 0) {
    throw new SshAgeCryptoError("emptyAgeInput")
  }
  if (file.size > SSH_AGE_LIMITS.maxFileBytes) {
    throw new SshAgeCryptoError("fileTooLarge")
  }
}

function extensionFromBlobMime(mime: string): string {
  const normalized = normalizeMime(mime)
  if (normalized === "text/plain") return "txt"
  if (normalized === "application/json") return "json"
  if (normalized === "application/pdf") return "pdf"
  if (normalized === "image/png") return "png"
  if (normalized === "image/jpeg") return "jpg"
  if (normalized === "image/webp") return "webp"
  if (normalized === "application/zip") return "zip"
  return "bin"
}

export function unwrapIncomingTransferValue(value: unknown): IncomingTransferResolution | null {
  if (typeof value === "string") {
    if (value.length > SSH_AGE_LIMITS.maxAgeTextChars) {
      throw new SshAgeCryptoError("inputTooLarge")
    }
    const trimmed = value.trim()
    if (!trimmed) return null

    if (trimmed.includes("-----BEGIN AGE ENCRYPTED FILE-----")) {
      return {
        targetTab: "age-crypto",
        kind: "age-ciphertext-text",
        text: trimmed,
        ageDirection: "decrypt",
      }
    }
    if (/^AGE-SECRET-KEY-(?:PQ-)?1/m.test(trimmed)) {
      return {
        targetTab: "age-crypto",
        kind: "age-identity-text",
        text: trimmed,
        ageDirection: "decrypt",
      }
    }
    if (/^age1(?:pq1|tag1|tagpq1)?[0-9a-z]+/m.test(trimmed)) {
      return {
        targetTab: "age-crypto",
        kind: "age-recipient-text",
        text: trimmed,
        ageDirection: "encrypt",
      }
    }
    if (
      trimmed.includes("-----BEGIN ") ||
      /^(?:ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384|ecdsa-sha2-nistp521)\s+/.test(
        trimmed,
      ) ||
      (trimmed.startsWith("{") && /"kty"\s*:/.test(trimmed))
    ) {
      return {
        targetTab: "ssh-convert",
        kind: "ssh-key-text",
        text: trimmed,
      }
    }
    return {
      targetTab: "age-crypto",
      kind: "age-plaintext-text",
      text: value,
      ageDirection: "encrypt",
    }
  }

  if (typeof Blob !== "undefined" && value instanceof Blob) {
    validateAgeInputFile(value)
    if (value instanceof File) {
      const lower = value.name.toLowerCase()
      return {
        targetTab: "age-crypto",
        kind: "age-file",
        file: value,
        ageDirection: lower.endsWith(".age") ? "decrypt" : "encrypt",
      }
    }
    // Raw Blob: do not forge fake MIME or fake key extension
    const ext = extensionFromBlobMime(value.type)
    const wrapped = new File([value], `incoming-file.${ext}`, {
      type: value.type || "application/octet-stream",
    })
    return {
      targetTab: "age-crypto",
      kind: "age-file",
      file: wrapped,
      ageDirection: "encrypt",
    }
  }

  return null
}
