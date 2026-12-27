import { base64ToBytes, bytesToBase64, bytesToHex, hexToBytes } from "./binary"

export const JWT_CERT_STUDIO_LIMITS = {
  maxInputChars: 512_000,
  minValidityDays: 1,
  maxValidityDays: 3650,
  maxSanEntries: 100,
  maxPathLength: 16,
  defaultTimeoutMs: 30_000,
} as const

export type KeypairAlgorithmId =
  | "rsa-2048"
  | "rsa-4096"
  | "ecdsa-p256"
  | "ecdsa-p384"
  | "ed25519"

export type RsaJwkAlgMode = "none" | "RS256" | "PS256"

export type JwtAlgorithm =
  | "HS256"
  | "HS384"
  | "HS512"
  | "RS256"
  | "RS384"
  | "RS512"
  | "PS256"
  | "PS384"
  | "PS512"
  | "ES256"
  | "ES384"
  | "EdDSA"

export const JWT_ALGORITHMS: readonly JwtAlgorithm[] = [
  "HS256",
  "HS384",
  "HS512",
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "ES256",
  "ES384",
  "EdDSA",
]

export const HMAC_JWT_ALGORITHMS: readonly JwtAlgorithm[] = ["HS256", "HS384", "HS512"]

export type HmacSecretEncoding = "utf8" | "hex" | "base64"

export type X509GenerateMode = "certificate" | "csr" | "both"

export type X509RsaPadding = "pkcs1" | "pss"

export type X509HashAlg = "SHA-256" | "SHA-384" | "SHA-512"

export type X509KeyUsageOption =
  | "digitalSignature"
  | "nonRepudiation"
  | "keyEncipherment"
  | "dataEncipherment"
  | "keyAgreement"
  | "keyCertSign"
  | "cRLSign"

export type X509ExtendedKeyUsageOption =
  | "serverAuth"
  | "clientAuth"
  | "codeSigning"
  | "emailProtection"
  | "timeStamping"
  | "ocspSigning"

export interface SanEntryInput {
  type: "auto" | "dns" | "ip"
  value: string
}

export interface ResolvedSanEntry {
  type: "dns" | "ip"
  value: string
}

export type JwtCertStudioErrorCode =
  | "webCryptoUnavailable"
  | "ed25519Unsupported"
  | "emptyInput"
  | "inputTooLarge"
  | "invalidEncoding"
  | "invalidJson"
  | "invalidJsonObject"
  | "encryptedPrivateKeyUnsupported"
  | "legacyPrivateKeyUnsupported"
  | "invalidPem"
  | "invalidJwk"
  | "invalidJwks"
  | "symmetricKeyHasNoPem"
  | "emptySubject"
  | "invalidCountryCode"
  | "invalidSanEntry"
  | "tooManySanEntries"
  | "invalidValidityDays"
  | "invalidPathLength"
  | "emptySigningKey"
  | "invalidJwtFormat"
  | "invalidJwtHeader"
  | "invalidJwtPayload"
  | "rejectedAlgNone"
  | "unsupportedJwtAlgorithm"
  | "algorithmKeyConfusion"
  | "keyAlgorithmMismatch"
  | "missingPrivateKey"
  | "jwksKidNotFound"
  | "jwksNoMatchingKey"
  | "unexpectedJwtAlgorithm"
  | "cancelled"
  | "timeout"
  | "operationFailed"

export class JwtCertStudioError extends Error {
  constructor(
    public readonly code: JwtCertStudioErrorCode,
    message: string,
    public readonly detail?: string,
  ) {
    super(message)
    this.name = "JwtCertStudioError"
  }
}

export interface Ed25519Capability {
  supported: boolean
  webCryptoAvailable: boolean
  reason?: string
}

export interface KeypairThumbprintSummary {
  index: number
  kid?: string
  kty: string
  crv?: string
  hasPrivateKey: boolean
  thumbprint: string
}

export interface KeypairBundleResult {
  sourceKind:
    | "generated"
    | "pkcs8-pem"
    | "spki-pem"
    | "x509-cert-pem"
    | "csr-pem"
    | "jwk-private"
    | "jwk-public"
    | "jwks"
    | "oct-jwk"
  algorithmLabel: string
  kty: "RSA" | "EC" | "OKP" | "oct"
  crv?: string
  modulusLengthBits?: number
  hasPrivateKey: boolean
  compatibleJwtAlgs: JwtAlgorithm[]
  pkcs8Pem: string | null
  spkiPem: string | null
  privateJwk: Record<string, unknown> | null
  publicJwk: Record<string, unknown> | null
  jwks: { keys: Record<string, unknown>[] } | null
  jwkThumbprint: string
  spkiFingerprintSha256: string | null
  jwksKeyCount?: number
  selectedKeyIndex?: number
  allKeyThumbprints?: KeypairThumbprintSummary[]
  warnings: string[]
}

export interface GenerateX509Input {
  mode: X509GenerateMode
  keySource: "generate" | "import"
  keyAlgorithm: KeypairAlgorithmId
  existingPrivateKeyPem?: string
  rsaPadding?: X509RsaPadding
  hashAlgorithm?: X509HashAlg
  subject: {
    commonName: string
    organization?: string
    organizationalUnit?: string
    country?: string
  }
  sanEntries: SanEntryInput[]
  validityDays: number
  basicConstraints: {
    ca: boolean
    pathLength?: number
  }
  keyUsages: X509KeyUsageOption[]
  extendedKeyUsages: X509ExtendedKeyUsageOption[]
}

export interface GenerateX509Result {
  mode: X509GenerateMode
  certificatePem: string | null
  csrPem: string | null
  privateKeyPem: string
  publicKeyPem: string
  serialNumberHex: string | null
  subject: string
  issuer: string | null
  notBeforeIso: string | null
  notAfterIso: string | null
  validityDays: number
  signatureAlgorithmLabel: string
  publicKeyAlgorithmLabel: string
  certificateFingerprintSha256: string | null
  csrFingerprintSha256: string | null
  sanResolved: ResolvedSanEntry[]
  isCa: boolean
  pathLength?: number
  keyUsages: X509KeyUsageOption[]
  extendedKeyUsages: X509ExtendedKeyUsageOption[]
}

export interface SignJwtInput {
  algorithm: JwtAlgorithm
  headerJson: string
  payloadJson: string
  hmacSecret?: string
  hmacEncoding?: HmacSecretEncoding
  privateKeyInput?: string
  autoSyncKid?: boolean
}

export interface SignJwtResult {
  token: string
  algorithm: JwtAlgorithm
  header: Record<string, unknown>
  payload: Record<string, unknown>
  signingInput: string
  signatureB64Url: string
  kid?: string
  matchedPublicKeyPem?: string
  matchedPublicJwk?: Record<string, unknown>
  hmacByteLength?: number
  hmacStrengthWarning?: boolean
}

export interface VerifyJwtInput {
  token: string
  keyInput: string
  hmacEncoding?: HmacSecretEncoding
  expectedAlgorithm?: JwtAlgorithm | "any"
  expectedIss?: string
  expectedAud?: string
  clockSkewSeconds?: number
  nowSeconds?: number
}

export type VerifyDiagnosticCode =
  | "signatureValid"
  | "signatureInvalid"
  | "missingVerificationKey"
  | "rejectedAlgNone"
  | "unsupportedAlgorithm"
  | "unexpectedAlgorithm"
  | "algorithmKeyConfusion"
  | "keyAlgorithmMismatch"
  | "ed25519Unsupported"
  | "invalidKeyMaterial"
  | "jwksKidNotFound"
  | "jwksNoMatchingKey"
  | "tokenExpired"
  | "tokenNotYetValid"
  | "invalidClaimType"
  | "issuerMismatch"
  | "audienceMismatch"
  | "certificateExpiredWarning"

export interface VerifyJwtResult {
  parseable: boolean
  header: Record<string, unknown> | null
  payload: Record<string, unknown> | null
  signatureB64Url: string
  algorithm: string | null
  signatureValid: boolean
  claimsValid: boolean
  overallValid: boolean
  status:
    | "valid"
    | "signature-invalid"
    | "claims-invalid"
    | "rejected-alg"
    | "key-error"
    | "malformed"
  keySourceKind: "hmac" | "spki-pem" | "x509-cert" | "csr-pem" | "pkcs8-pem" | "jwk" | "jwks" | null
  matchedKid?: string | null
  jwkThumbprint?: string | null
  certificateSummary?: {
    subject: string
    issuer: string
    serialNumber: string
    notBefore: string
    notAfter: string
    isExpiredAtEvalTime: boolean
    fingerprintSha256: string
  }
  checks: {
    exp?: { present: boolean; valid: boolean; value?: number; iso?: string }
    nbf?: { present: boolean; valid: boolean; value?: number; iso?: string }
    iat?: { present: boolean; valid: boolean; value?: number; iso?: string }
    iss?: { expected?: string; actual?: unknown; valid: boolean }
    aud?: { expected?: string; actual?: unknown; valid: boolean }
  }
  diagnostics: VerifyDiagnosticCode[]
  errorDetail?: string
}

export type JwtCertStudioWorkerRequest =
  | { action: "probe-ed25519" }
  | {
      action: "generate-keypair"
      payload: { algorithm: KeypairAlgorithmId; rsaJwkAlg?: RsaJwkAlgMode }
    }
  | {
      action: "convert-key"
      payload: { input: string; keyIndex?: number }
    }
  | {
      action: "generate-x509"
      payload: GenerateX509Input
    }
  | {
      action: "sign-jwt"
      payload: SignJwtInput
    }
  | {
      action: "verify-jwt"
      payload: VerifyJwtInput
    }

export type JwtCertStudioWorkerResponse =
  | { action: "probe-ed25519"; result: Ed25519Capability }
  | { action: "generate-keypair"; result: KeypairBundleResult }
  | { action: "convert-key"; result: KeypairBundleResult }
  | { action: "generate-x509"; result: GenerateX509Result }
  | { action: "sign-jwt"; result: SignJwtResult }
  | { action: "verify-jwt"; result: VerifyJwtResult }

const PRIVATE_JWK_FIELDS = new Set(["d", "p", "q", "dp", "dq", "qi", "oth", "k"])

function getSubtleCrypto(cryptoProviderOverride?: Crypto): SubtleCrypto {
  const provider = cryptoProviderOverride ?? globalThis.crypto
  if (!provider?.subtle) {
    throw new JwtCertStudioError(
      "webCryptoUnavailable",
      "Web Crypto SubtleCrypto is unavailable in this runtime context",
    )
  }
  return provider.subtle
}

function getCryptoProvider(cryptoProviderOverride?: Crypto): Crypto {
  const provider = cryptoProviderOverride ?? globalThis.crypto
  if (!provider?.subtle) {
    throw new JwtCertStudioError(
      "webCryptoUnavailable",
      "Web Crypto SubtleCrypto is unavailable in this runtime context",
    )
  }
  return provider
}

function toArrayBuffer(bytes: Uint8Array | ArrayBuffer): ArrayBuffer {
  if (bytes instanceof ArrayBuffer) {
    return bytes.slice(0)
  }
  return Uint8Array.from(bytes).buffer as ArrayBuffer
}

function assertTextLengthWithinLimit(text: string): void {
  if (text.length > JWT_CERT_STUDIO_LIMITS.maxInputChars) {
    throw new JwtCertStudioError(
      "inputTooLarge",
      `Input exceeds ${JWT_CERT_STUDIO_LIMITS.maxInputChars} characters`,
    )
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function isEd25519RuntimeUnsupportedError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return (
    error.name === "NotSupportedError" ||
    /ed25519|unrecognized algorithm|not supported/i.test(error.message)
  )
}

async function loadX509(cryptoOverride?: Crypto) {
  await import("reflect-metadata")
  const x509 = await import("@peculiar/x509")
  const provider = getCryptoProvider(cryptoOverride)
  x509.cryptoProvider.set(provider)
  return x509
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
}

export function base64StrictToBytes(value: string, allowBase64Url = true): Uint8Array {
  const compact = value.replace(/\s+/g, "")
  if (!compact) {
    throw new JwtCertStudioError("invalidEncoding", "Base64 input is empty")
  }
  const normalized = allowBase64Url
    ? compact.replace(/-/g, "+").replace(/_/g, "/")
    : compact
  const match = normalized.match(/^([A-Za-z0-9+/]+)(={0,2})$/)
  if (!match) {
    throw new JwtCertStudioError("invalidEncoding", "Invalid Base64 characters or padding")
  }
  const body = match[1]
  const padding = match[2]
  if (body.length % 4 === 1) {
    throw new JwtCertStudioError("invalidEncoding", "Invalid Base64 quartet length")
  }
  if (padding.length > 0 && (body.length + padding.length) % 4 !== 0) {
    throw new JwtCertStudioError("invalidEncoding", "Mismatched Base64 padding")
  }
  const padded =
    body.length % 4 === 0 ? body : body + "=".repeat(4 - (body.length % 4))
  try {
    return base64ToBytes(padded)
  } catch {
    throw new JwtCertStudioError("invalidEncoding", "Invalid Base64 input")
  }
}

export function base64UrlToBytes(value: string, strictNoPadding = true): Uint8Array {
  if (!value) {
    throw new JwtCertStudioError("invalidEncoding", "Empty Base64url segment")
  }
  if (strictNoPadding) {
    if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) {
      throw new JwtCertStudioError(
        "invalidEncoding",
        "JWT segment must be unpadded Base64url",
      )
    }
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/")
    const padded =
      base64.length % 4 === 0 ? base64 : base64 + "=".repeat(4 - (base64.length % 4))
    return base64ToBytes(padded)
  }
  return base64StrictToBytes(value, true)
}

export function decodeSecretBytes(value: string, encoding: HmacSecretEncoding): Uint8Array {
  if (encoding === "utf8") {
    return new TextEncoder().encode(value)
  }
  if (encoding === "hex") {
    const compact = value.replace(/\s+/g, "")
    if (!compact || compact.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(compact)) {
      throw new JwtCertStudioError("invalidEncoding", "Invalid hexadecimal secret")
    }
    return hexToBytes(compact)
  }
  return base64StrictToBytes(value, true)
}

export function generateRandomBytes(byteLength: number): Uint8Array {
  const provider = globalThis.crypto
  if (!provider?.getRandomValues) {
    throw new JwtCertStudioError("webCryptoUnavailable", "Random generator unavailable")
  }
  const bytes = new Uint8Array(byteLength)
  provider.getRandomValues(bytes)
  return bytes
}

export function formatPem(label: string, rawBytes: ArrayBuffer | Uint8Array): string {
  const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes)
  const b64 = bytesToBase64(bytes)
  const lines = b64.match(/.{1,64}/g) ?? []
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----`
}

export interface ParsedPemBlock {
  label: string
  pem: string
  bytes: Uint8Array
  encrypted: boolean
}

export function extractPemBlocksStrict(input: string): ParsedPemBlock[] {
  const blocks: ParsedPemBlock[] = []
  const expression = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g
  for (const match of input.matchAll(expression)) {
    const label = match[1].trim()
    const bodyLines = match[2].split(/\r?\n/).map((line) => line.trim())
    const body: string[] = []
    let readingHeaders = true
    let sawHeader = false
    for (const line of bodyLines) {
      if (!line) {
        if (sawHeader) readingHeaders = false
        continue
      }
      if (readingHeaders && /^(?:Proc-Type|DEK-Info):\s*/i.test(line)) {
        sawHeader = true
        continue
      }
      readingHeaders = false
      body.push(line)
    }
    const encrypted =
      label.includes("ENCRYPTED") || /Proc-Type:\s*4,ENCRYPTED/i.test(match[2])
    const joined = body.join("")
    if (!joined) {
      throw new JwtCertStudioError("invalidPem", `PEM block "${label}" has empty body`)
    }
    const bytes = encrypted ? new Uint8Array(0) : base64StrictToBytes(joined, false)
    blocks.push({
      label,
      pem: match[0],
      bytes,
      encrypted,
    })
  }
  return blocks
}

export async function computeSha256Fingerprint(
  bytes: ArrayBuffer | Uint8Array,
  cryptoOverride?: Crypto,
): Promise<string> {
  const subtle = getSubtleCrypto(cryptoOverride)
  const digest = await subtle.digest("SHA-256", toArrayBuffer(bytes))
  return (
    bytesToHex(new Uint8Array(digest))
      .match(/.{2}/g)
      ?.join(":")
      .toUpperCase() ?? ""
  )
}

/**
 * Computes RFC 7638 JWK SHA-256 Thumbprint (`kid`) encoded as unpadded Base64url.
 */
export async function computeJwkThumbprint(
  jwk: Record<string, unknown>,
  cryptoOverride?: Crypto,
): Promise<string> {
  const subtle = getSubtleCrypto(cryptoOverride)
  const kty = jwk.kty
  let canonicalJson: string

  if (kty === "RSA") {
    if (typeof jwk.e !== "string" || !jwk.e || typeof jwk.n !== "string" || !jwk.n) {
      throw new JwtCertStudioError("invalidJwk", "RSA JWK requires n and e fields")
    }
    canonicalJson = `{"e":${JSON.stringify(jwk.e)},"kty":"RSA","n":${JSON.stringify(jwk.n)}}`
  } else if (kty === "EC") {
    if (
      typeof jwk.crv !== "string" ||
      !jwk.crv ||
      typeof jwk.x !== "string" ||
      !jwk.x ||
      typeof jwk.y !== "string" ||
      !jwk.y
    ) {
      throw new JwtCertStudioError("invalidJwk", "EC JWK requires crv, x, and y fields")
    }
    canonicalJson = `{"crv":${JSON.stringify(jwk.crv)},"kty":"EC","x":${JSON.stringify(
      jwk.x,
    )},"y":${JSON.stringify(jwk.y)}}`
  } else if (kty === "OKP") {
    if (
      typeof jwk.crv !== "string" ||
      !jwk.crv ||
      typeof jwk.x !== "string" ||
      !jwk.x
    ) {
      throw new JwtCertStudioError("invalidJwk", "OKP JWK requires crv and x fields")
    }
    canonicalJson = `{"crv":${JSON.stringify(jwk.crv)},"kty":"OKP","x":${JSON.stringify(
      jwk.x,
    )}}`
  } else if (kty === "oct") {
    if (typeof jwk.k !== "string" || !jwk.k) {
      throw new JwtCertStudioError("invalidJwk", "oct JWK requires k field")
    }
    canonicalJson = `{"k":${JSON.stringify(jwk.k)},"kty":"oct"}`
  } else {
    throw new JwtCertStudioError("invalidJwk", "Unsupported JWK kty")
  }

  const encoded = new TextEncoder().encode(canonicalJson)
  const digest = await subtle.digest("SHA-256", toArrayBuffer(encoded))
  return bytesToBase64Url(new Uint8Array(digest))
}

interface DerElement {
  tag: number
  headerLength: number
  valueStart: number
  valueEnd: number
  totalEnd: number
}

function readDerElement(bytes: Uint8Array, offset: number): DerElement | null {
  if (offset >= bytes.length) return null
  const tag = bytes[offset]
  if (offset + 1 >= bytes.length) return null
  const lenByte = bytes[offset + 1]
  let length = 0
  let headerLength = 2
  if (lenByte < 0x80) {
    length = lenByte
  } else {
    const octets = lenByte & 0x7f
    if (octets === 0 || octets > 4 || offset + 2 + octets > bytes.length) return null
    for (let i = 0; i < octets; i += 1) {
      length = (length << 8) | bytes[offset + 2 + i]
    }
    headerLength = 2 + octets
  }
  const valueStart = offset + headerLength
  const valueEnd = valueStart + length
  if (valueEnd > bytes.length) return null
  return { tag, headerLength, valueStart, valueEnd, totalEnd: valueEnd }
}

type DetectedAsymmetricKind =
  | { kind: "rsa" }
  | { kind: "rsa-pss" }
  | { kind: "ec"; namedCurve: "P-256" | "P-384" | "P-521" }
  | { kind: "ed25519" }
  | { kind: "unsupported"; detail: string }

function detectPkcs8AlgorithmFromDer(bytes: Uint8Array): DetectedAsymmetricKind | null {
  const root = readDerElement(bytes, 0)
  if (!root || root.tag !== 0x30) return null
  const version = readDerElement(bytes, root.valueStart)
  if (!version || version.tag !== 0x02) return null
  const algSeq = readDerElement(bytes, version.totalEnd)
  if (!algSeq || algSeq.tag !== 0x30) return null
  const oidEl = readDerElement(bytes, algSeq.valueStart)
  if (!oidEl || oidEl.tag !== 0x06) return null
  const oidHex = bytesToHex(bytes.subarray(oidEl.valueStart, oidEl.valueEnd))

  // 1.2.840.113549.1.1.1 (rsaEncryption)
  if (oidHex === "2a864886f70d010101") return { kind: "rsa" }
  // 1.2.840.113549.1.1.10 (id-RSASSA-PSS)
  if (oidHex === "2a864886f70d01010a") return { kind: "rsa-pss" }
  // 1.3.101.112 (id-Ed25519)
  if (oidHex === "2b6570") return { kind: "ed25519" }
  // 1.3.101.113 (id-Ed448)
  if (oidHex === "2b6571") return { kind: "unsupported", detail: "Ed448 is not supported by Web Crypto" }
  // 1.2.840.10045.2.1 (ecPublicKey)
  if (oidHex === "2a8648ce3d0201") {
    const paramEl = readDerElement(bytes, oidEl.totalEnd)
    if (!paramEl || paramEl.tag !== 0x06) {
      return { kind: "unsupported", detail: "EC key is missing namedCurve OID" }
    }
    const curveHex = bytesToHex(bytes.subarray(paramEl.valueStart, paramEl.valueEnd))
    if (curveHex === "2a8648ce3d030107") return { kind: "ec", namedCurve: "P-256" }
    if (curveHex === "2b81040022") return { kind: "ec", namedCurve: "P-384" }
    if (curveHex === "2b81040023") return { kind: "ec", namedCurve: "P-521" }
    return { kind: "unsupported", detail: `Unsupported EC curve OID (0x${curveHex})` }
  }
  return { kind: "unsupported", detail: `Unsupported PKCS#8 OID (0x${oidHex})` }
}

function getCompatibleJwtAlgsForKey(
  kty: "RSA" | "EC" | "OKP" | "oct",
  options: { crv?: string; rsaMode?: "any" | "pkcs1" | "pss"; pinnedAlg?: string },
): JwtAlgorithm[] {
  if (options.pinnedAlg && JWT_ALGORITHMS.includes(options.pinnedAlg as JwtAlgorithm)) {
    return [options.pinnedAlg as JwtAlgorithm]
  }
  if (kty === "RSA") {
    if (options.rsaMode === "pkcs1") return ["RS256", "RS384", "RS512"]
    if (options.rsaMode === "pss") return ["PS256", "PS384", "PS512"]
    return ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512"]
  }
  if (kty === "EC") {
    if (options.crv === "P-256") return ["ES256"]
    if (options.crv === "P-384") return ["ES384"]
    return []
  }
  if (kty === "OKP" && options.crv === "Ed25519") {
    return ["EdDSA"]
  }
  if (kty === "oct") {
    return ["HS256", "HS384", "HS512"]
  }
  return []
}

function buildPublicJwkFromRaw(
  rawJwk: JsonWebKey,
  thumbprint: string,
  options?: { preserveKid?: string; algOverride?: string; keepAlg?: boolean },
): Record<string, unknown> {
  const pub: Record<string, unknown> = {}
  if (rawJwk.kty) pub.kty = rawJwk.kty
  if (rawJwk.crv) pub.crv = rawJwk.crv
  if (rawJwk.n) pub.n = rawJwk.n
  if (rawJwk.e) pub.e = rawJwk.e
  if (rawJwk.x) pub.x = rawJwk.x
  if (rawJwk.y) pub.y = rawJwk.y
  pub.use = typeof rawJwk.use === "string" && rawJwk.use ? rawJwk.use : "sig"
  if (options?.algOverride) {
    pub.alg = options.algOverride
  } else if (options?.keepAlg && typeof rawJwk.alg === "string" && rawJwk.alg) {
    pub.alg = rawJwk.alg
  }
  pub.kid = options?.preserveKid || thumbprint
  return pub
}

function buildPrivateJwkFromRaw(
  rawJwk: JsonWebKey,
  thumbprint: string,
  options?: { preserveKid?: string; algOverride?: string; keepAlg?: boolean },
): Record<string, unknown> {
  const priv = buildPublicJwkFromRaw(rawJwk, thumbprint, options)
  if (rawJwk.d) priv.d = rawJwk.d
  if (rawJwk.p) priv.p = rawJwk.p
  if (rawJwk.q) priv.q = rawJwk.q
  if (rawJwk.dp) priv.dp = rawJwk.dp
  if (rawJwk.dq) priv.dq = rawJwk.dq
  if (rawJwk.qi) priv.qi = rawJwk.qi
  if (rawJwk.oth) priv.oth = rawJwk.oth
  return priv
}

function cleanJwkForWebCryptoImport(jwk: Record<string, unknown>): JsonWebKey {
  const copy = { ...jwk } as JsonWebKey
  delete copy.alg
  delete copy.key_ops
  delete copy.ext
  return copy
}

function jwkBase64UrlByteLength(value: unknown): number | undefined {
  if (typeof value !== "string" || !value) return undefined
  try {
    return base64UrlToBytes(value, true).byteLength
  } catch {
    return undefined
  }
}

function validateAsymmetricJwkStructure(jwk: Record<string, unknown>): {
  kty: "RSA" | "EC" | "OKP" | "oct"
  crv?: string
  hasPrivate: boolean
} {
  const kty = jwk.kty
  if (kty !== "RSA" && kty !== "EC" && kty !== "OKP" && kty !== "oct") {
    throw new JwtCertStudioError("invalidJwk", "JWK kty must be RSA, EC, OKP, or oct")
  }
  const required: Record<"RSA" | "EC" | "OKP" | "oct", string[]> = {
    RSA: ["n", "e"],
    EC: ["crv", "x", "y"],
    OKP: ["crv", "x"],
    oct: ["k"],
  }
  const missing = required[kty].filter(
    (field) => typeof jwk[field] !== "string" || !(jwk[field] as string).trim(),
  )
  if (missing.length > 0) {
    throw new JwtCertStudioError(
      "invalidJwk",
      `JWK ${kty} is missing required field(s): ${missing.join(", ")}`,
    )
  }
  const crv = typeof jwk.crv === "string" ? jwk.crv : undefined
  if (kty === "EC" && crv !== "P-256" && crv !== "P-384" && crv !== "P-521") {
    throw new JwtCertStudioError("invalidJwk", `Unsupported EC curve: ${crv}`)
  }
  if (kty === "OKP" && crv !== "Ed25519") {
    throw new JwtCertStudioError("invalidJwk", `Unsupported OKP curve: ${crv}`)
  }
  const hasPrivate =
    kty === "oct"
      ? true
      : typeof jwk.d === "string" && jwk.d.trim().length > 0
  return { kty, crv, hasPrivate }
}

/**
 * Probes whether the current runtime's Web Crypto API supports Ed25519 keys.
 */
export async function probeEd25519Support(
  cryptoOverride?: Crypto,
): Promise<Ed25519Capability> {
  const provider = cryptoOverride ?? globalThis.crypto
  if (!provider?.subtle) {
    return {
      supported: false,
      webCryptoAvailable: false,
      reason: "Web Crypto SubtleCrypto is unavailable",
    }
  }
  try {
    await provider.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])
    return { supported: true, webCryptoAvailable: true }
  } catch (error) {
    return {
      supported: false,
      webCryptoAvailable: true,
      reason: error instanceof Error ? error.message : String(error),
    }
  }
}

export async function generateKeypairBundle(
  algorithm: KeypairAlgorithmId,
  options: { rsaJwkAlg?: RsaJwkAlgMode } = {},
  cryptoOverride?: Crypto,
): Promise<KeypairBundleResult> {
  const subtle = getSubtleCrypto(cryptoOverride)
  const rsaJwkAlg = options.rsaJwkAlg ?? "none"

  let keyPair: CryptoKeyPair
  let algorithmLabel: string
  let kty: "RSA" | "EC" | "OKP"
  let crv: string | undefined
  let modulusLengthBits: number | undefined
  let algOverride: string | undefined

  try {
    if (algorithm === "rsa-2048" || algorithm === "rsa-4096") {
      modulusLengthBits = algorithm === "rsa-2048" ? 2048 : 4096
      algorithmLabel = `RSA-${modulusLengthBits} (RSASSA-PKCS1-v1_5 / RSA-PSS)`
      kty = "RSA"
      algOverride = rsaJwkAlg === "none" ? undefined : rsaJwkAlg
      keyPair = (await subtle.generateKey(
        {
          name: "RSASSA-PKCS1-v1_5",
          modulusLength: modulusLengthBits,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: "SHA-256",
        },
        true,
        ["sign", "verify"],
      )) as CryptoKeyPair
    } else if (algorithm === "ecdsa-p256" || algorithm === "ecdsa-p384") {
      crv = algorithm === "ecdsa-p256" ? "P-256" : "P-384"
      algorithmLabel = `ECDSA (${crv})`
      kty = "EC"
      algOverride = crv === "P-256" ? "ES256" : "ES384"
      keyPair = (await subtle.generateKey(
        { name: "ECDSA", namedCurve: crv },
        true,
        ["sign", "verify"],
      )) as CryptoKeyPair
    } else {
      crv = "Ed25519"
      algorithmLabel = "Ed25519 (EdDSA)"
      kty = "OKP"
      algOverride = "EdDSA"
      keyPair = (await subtle.generateKey(
        { name: "Ed25519" },
        true,
        ["sign", "verify"],
      )) as CryptoKeyPair
    }
  } catch (error) {
    if (algorithm === "ed25519" || isEd25519RuntimeUnsupportedError(error)) {
      throw new JwtCertStudioError(
        "ed25519Unsupported",
        "Web Crypto Ed25519 is not supported in this browser/runtime",
        error instanceof Error ? error.message : String(error),
      )
    }
    throw new JwtCertStudioError(
      "operationFailed",
      "Failed to generate keypair",
      error instanceof Error ? error.message : String(error),
    )
  }

  const [pkcs8Buffer, spkiBuffer, rawPrivJwk] = await Promise.all([
    subtle.exportKey("pkcs8", keyPair.privateKey),
    subtle.exportKey("spki", keyPair.publicKey),
    subtle.exportKey("jwk", keyPair.privateKey),
  ])

  const thumbprint = await computeJwkThumbprint(
    rawPrivJwk as Record<string, unknown>,
    cryptoOverride,
  )
  const privateJwk = buildPrivateJwkFromRaw(rawPrivJwk, thumbprint, {
    algOverride,
  })
  const publicJwk = buildPublicJwkFromRaw(rawPrivJwk, thumbprint, {
    algOverride,
  })
  const pkcs8Pem = formatPem("PRIVATE KEY", pkcs8Buffer)
  const spkiPem = formatPem("PUBLIC KEY", spkiBuffer)
  const spkiFingerprintSha256 = await computeSha256Fingerprint(
    spkiBuffer,
    cryptoOverride,
  )

  return {
    sourceKind: "generated",
    algorithmLabel,
    kty,
    crv,
    modulusLengthBits,
    hasPrivateKey: true,
    compatibleJwtAlgs: getCompatibleJwtAlgsForKey(kty, {
      crv,
      rsaMode: "any",
      pinnedAlg: algOverride,
    }),
    pkcs8Pem,
    spkiPem,
    privateJwk,
    publicJwk,
    jwks: { keys: [publicJwk] },
    jwkThumbprint: thumbprint,
    spkiFingerprintSha256,
    warnings: [],
  }
}

async function importAsymmetricCryptoKeysFromJwk(
  jwk: Record<string, unknown>,
  kty: "RSA" | "EC" | "OKP",
  crv: string | undefined,
  hasPrivate: boolean,
  cryptoOverride?: Crypto,
): Promise<{
  privateKey: CryptoKey | null
  publicKey: CryptoKey
  pkcs8Bytes: ArrayBuffer | null
  spkiBytes: ArrayBuffer
  rawJwk: JsonWebKey
  modulusLengthBits?: number
  rsaMode?: "any" | "pkcs1" | "pss"
}> {
  const subtle = getSubtleCrypto(cryptoOverride)
  const jwkAlg = typeof jwk.alg === "string" ? jwk.alg : undefined

  let importAlgorithm: AlgorithmIdentifier | RsaHashedImportParams | EcKeyImportParams
  let rsaMode: "any" | "pkcs1" | "pss" | undefined
  if (kty === "RSA") {
    if (jwkAlg === "PS256" || jwkAlg === "PS384" || jwkAlg === "PS512") {
      const hash =
        jwkAlg === "PS384" ? "SHA-384" : jwkAlg === "PS512" ? "SHA-512" : "SHA-256"
      importAlgorithm = { name: "RSA-PSS", hash }
      rsaMode = "pss"
    } else {
      const hash =
        jwkAlg === "RS384" ? "SHA-384" : jwkAlg === "RS512" ? "SHA-512" : "SHA-256"
      importAlgorithm = { name: "RSASSA-PKCS1-v1_5", hash }
      rsaMode = jwkAlg ? "pkcs1" : "any"
    }
  } else if (kty === "EC") {
    importAlgorithm = { name: "ECDSA", namedCurve: crv ?? "P-256" }
  } else {
    importAlgorithm = { name: "Ed25519" }
  }

  const cleanPriv = cleanJwkForWebCryptoImport(jwk)
  const cleanPub = cleanJwkForWebCryptoImport(jwk)
  for (const field of PRIVATE_JWK_FIELDS) {
    delete (cleanPub as Record<string, unknown>)[field]
  }

  try {
    const publicKey = await subtle.importKey(
      "jwk",
      cleanPub,
      importAlgorithm,
      true,
      ["verify"],
    )
    const spkiBytes = await subtle.exportKey("spki", publicKey)

    let privateKey: CryptoKey | null = null
    let pkcs8Bytes: ArrayBuffer | null = null
    let rawJwk: JsonWebKey
    if (hasPrivate) {
      privateKey = await subtle.importKey(
        "jwk",
        cleanPriv,
        importAlgorithm,
        true,
        ["sign"],
      )
      pkcs8Bytes = await subtle.exportKey("pkcs8", privateKey)
      rawJwk = await subtle.exportKey("jwk", privateKey)
    } else {
      rawJwk = await subtle.exportKey("jwk", publicKey)
    }

    const nBytes = jwkBase64UrlByteLength(rawJwk.n)
    return {
      privateKey,
      publicKey,
      pkcs8Bytes,
      spkiBytes,
      rawJwk,
      modulusLengthBits: nBytes ? nBytes * 8 : undefined,
      rsaMode,
    }
  } catch (error) {
    if (kty === "OKP" || isEd25519RuntimeUnsupportedError(error)) {
      throw new JwtCertStudioError(
        "ed25519Unsupported",
        "Web Crypto Ed25519 is not supported in this browser/runtime",
        error instanceof Error ? error.message : String(error),
      )
    }
    throw new JwtCertStudioError(
      "invalidJwk",
      "Failed to import JWK into Web Crypto",
      error instanceof Error ? error.message : String(error),
    )
  }
}

async function importPkcs8PrivateKeyForConversion(
  derBytes: Uint8Array,
  cryptoOverride?: Crypto,
): Promise<{
  privateKey: CryptoKey
  detectedKind: "rsa" | "rsa-pss" | "ec" | "ed25519"
  crv?: string
}> {
  const subtle = getSubtleCrypto(cryptoOverride)
  const detected = detectPkcs8AlgorithmFromDer(derBytes)
  if (detected?.kind === "unsupported") {
    throw new JwtCertStudioError("invalidPem", detected.detail)
  }

  const candidates: Array<{
    kind: "rsa" | "rsa-pss" | "ec" | "ed25519"
    alg: AlgorithmIdentifier | RsaHashedImportParams | EcKeyImportParams
    crv?: string
  }> = []

  if (detected?.kind === "rsa") {
    candidates.push({ kind: "rsa", alg: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } })
  } else if (detected?.kind === "rsa-pss") {
    candidates.push({ kind: "rsa-pss", alg: { name: "RSA-PSS", hash: "SHA-256" } })
  } else if (detected?.kind === "ec") {
    candidates.push({
      kind: "ec",
      alg: { name: "ECDSA", namedCurve: detected.namedCurve },
      crv: detected.namedCurve,
    })
  } else if (detected?.kind === "ed25519") {
    candidates.push({ kind: "ed25519", alg: { name: "Ed25519" }, crv: "Ed25519" })
  } else {
    candidates.push(
      { kind: "rsa", alg: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } },
      { kind: "rsa-pss", alg: { name: "RSA-PSS", hash: "SHA-256" } },
      { kind: "ec", alg: { name: "ECDSA", namedCurve: "P-256" }, crv: "P-256" },
      { kind: "ec", alg: { name: "ECDSA", namedCurve: "P-384" }, crv: "P-384" },
      { kind: "ec", alg: { name: "ECDSA", namedCurve: "P-521" }, crv: "P-521" },
      { kind: "ed25519", alg: { name: "Ed25519" }, crv: "Ed25519" },
    )
  }

  const derBuffer = toArrayBuffer(derBytes)
  let lastError: unknown = null
  for (const candidate of candidates) {
    try {
      const privateKey = await subtle.importKey(
        "pkcs8",
        derBuffer,
        candidate.alg,
        true,
        ["sign"],
      )
      return { privateKey, detectedKind: candidate.kind, crv: candidate.crv }
    } catch (error) {
      lastError = error
      if (candidate.kind === "ed25519" && isEd25519RuntimeUnsupportedError(error)) {
        throw new JwtCertStudioError(
          "ed25519Unsupported",
          "Web Crypto Ed25519 is not supported in this browser/runtime",
          error instanceof Error ? error.message : String(error),
        )
      }
    }
  }

  throw new JwtCertStudioError(
    "invalidPem",
    "Unable to import PKCS#8 private key",
    lastError instanceof Error ? lastError.message : String(lastError),
  )
}

async function importSpkiPublicKeyForConversion(
  spkiPemOrBytes: string | ArrayBuffer,
  cryptoOverride?: Crypto,
): Promise<{
  publicKey: CryptoKey
  spkiBytes: ArrayBuffer
  kty: "RSA" | "EC" | "OKP"
  crv?: string
  rsaMode?: "any" | "pss"
  modulusLengthBits?: number
}> {
  const x509 = await loadX509(cryptoOverride)
  const provider = getCryptoProvider(cryptoOverride)
  const subtle = provider.subtle
  const parsed = new x509.PublicKey(spkiPemOrBytes)
  const alg = parsed.algorithm as Algorithm & {
    namedCurve?: string
    modulusLength?: number
    hash?: { name?: string }
  }
  const algName = alg.name.toLowerCase()

  let importAlg: AlgorithmIdentifier | RsaHashedImportParams | EcKeyImportParams
  let kty: "RSA" | "EC" | "OKP"
  let crv: string | undefined
  let rsaMode: "any" | "pss" | undefined

  if (algName === "rsassa-pkcs1-v1_5") {
    importAlg = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }
    kty = "RSA"
    rsaMode = "any"
  } else if (algName === "rsa-pss") {
    importAlg = {
      name: "RSA-PSS",
      hash: alg.hash?.name ?? "SHA-256",
    }
    kty = "RSA"
    rsaMode = "pss"
  } else if (algName === "ecdsa") {
    crv = alg.namedCurve ?? "P-256"
    importAlg = { name: "ECDSA", namedCurve: crv }
    kty = "EC"
  } else if (algName === "ed25519") {
    crv = "Ed25519"
    importAlg = { name: "Ed25519" }
    kty = "OKP"
  } else {
    throw new JwtCertStudioError(
      "invalidPem",
      `Unsupported SPKI public key algorithm: ${alg.name}`,
    )
  }

  try {
    // PublicKey.export converts id-RSASSA-PSS SPKIs to standard rsaEncryption before importKey
    const publicKey = await parsed.export(importAlg, ["verify"], provider)
    const exportedSpki = await subtle.exportKey("spki", publicKey)
    let modulusLengthBits =
      (publicKey.algorithm as RsaHashedKeyAlgorithm).modulusLength ?? alg.modulusLength
    if (kty === "RSA" && !modulusLengthBits) {
      const exportedJwk = await subtle.exportKey("jwk", publicKey)
      const nBytes = jwkBase64UrlByteLength(exportedJwk.n)
      if (nBytes) modulusLengthBits = nBytes * 8
    }
    return {
      publicKey,
      spkiBytes: exportedSpki,
      kty,
      crv,
      rsaMode,
      modulusLengthBits,
    }
  } catch (error) {
    if (kty === "OKP" || isEd25519RuntimeUnsupportedError(error)) {
      throw new JwtCertStudioError(
        "ed25519Unsupported",
        "Web Crypto Ed25519 is not supported in this browser/runtime",
        error instanceof Error ? error.message : String(error),
      )
    }
    throw new JwtCertStudioError(
      "invalidPem",
      "Failed to import SPKI public key",
      error instanceof Error ? error.message : String(error),
    )
  }
}

/**
 * Inspects a binary ASN.1 DER buffer and wraps it in the matching PEM label
 * (CERTIFICATE, CERTIFICATE REQUEST, PUBLIC KEY, or PRIVATE KEY), or returns null.
 */
export async function detectDerToPem(
  bytes: Uint8Array,
  cryptoOverride?: Crypto,
): Promise<string | null> {
  if (bytes.byteLength === 0) return null
  const x509 = await loadX509(cryptoOverride)
  const derBuffer = toArrayBuffer(bytes)

  try {
    const cert = new x509.X509Certificate(derBuffer)
    if (cert.rawData.byteLength === bytes.byteLength) {
      return formatPem("CERTIFICATE", bytes)
    }
  } catch {
    // Try next ASN.1 type
  }

  try {
    const csr = new x509.Pkcs10CertificateRequest(derBuffer)
    if (csr.rawData.byteLength === bytes.byteLength) {
      return formatPem("CERTIFICATE REQUEST", bytes)
    }
  } catch {
    // Try next ASN.1 type
  }

  try {
    const pub = new x509.PublicKey(derBuffer)
    if (pub.algorithm && pub.rawData.byteLength === bytes.byteLength) {
      return formatPem("PUBLIC KEY", bytes)
    }
  } catch {
    // Try PKCS#8 PrivateKeyInfo
  }

  const pkcs8Kind = detectPkcs8AlgorithmFromDer(bytes)
  if (pkcs8Kind && pkcs8Kind.kind !== "unsupported") {
    return formatPem("PRIVATE KEY", bytes)
  }

  return null
}

/**
 * Converts between PKCS#8 Private Key PEM, SPKI Public Key PEM, X.509 Certificate PEM,
 * JWK (private/public/oct), and JWKS sets, including RFC 7638 JWK Thumbprints.
 */
export async function convertKeyMaterial(
  input: string,
  options: { keyIndex?: number } = {},
  cryptoOverride?: Crypto,
): Promise<KeypairBundleResult> {
  assertTextLengthWithinLimit(input)
  const trimmed = input.trim()
  if (!trimmed) {
    throw new JwtCertStudioError("emptyInput", "Key material input is empty")
  }

  const subtle = getSubtleCrypto(cryptoOverride)

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch (error) {
      throw new JwtCertStudioError(
        "invalidJson",
        "Invalid JSON input",
        error instanceof Error ? error.message : String(error),
      )
    }
    if (!isPlainObject(parsed)) {
      throw new JwtCertStudioError(
        "invalidJsonObject",
        "JWK or JWKS input must be a JSON object",
      )
    }

    if ("keys" in parsed) {
      if (!Array.isArray(parsed.keys) || parsed.keys.length === 0) {
        throw new JwtCertStudioError(
          "invalidJwks",
          "JWKS must contain a non-empty keys array",
        )
      }
      const thumbprints: KeypairThumbprintSummary[] = []
      const normalizedPublicKeys: Record<string, unknown>[] = []
      for (let idx = 0; idx < parsed.keys.length; idx += 1) {
        const entry = parsed.keys[idx]
        if (!isPlainObject(entry)) {
          throw new JwtCertStudioError("invalidJwks", `JWKS entry at index ${idx} is not an object`)
        }
        const meta = validateAsymmetricJwkStructure(entry)
        const tp = await computeJwkThumbprint(entry, cryptoOverride)
        thumbprints.push({
          index: idx,
          kid: typeof entry.kid === "string" ? entry.kid : undefined,
          kty: meta.kty,
          crv: meta.crv,
          hasPrivateKey: meta.hasPrivate,
          thumbprint: tp,
        })
        if (meta.kty !== "oct") {
          normalizedPublicKeys.push(
            buildPublicJwkFromRaw(entry as JsonWebKey, tp, {
              preserveKid: typeof entry.kid === "string" ? entry.kid : undefined,
              keepAlg: true,
            }),
          )
        }
      }

      const rawIndex = options.keyIndex ?? 0
      const selectedIdx =
        rawIndex >= 0 && rawIndex < parsed.keys.length ? rawIndex : 0
      const selectedJwk = parsed.keys[selectedIdx] as Record<string, unknown>
      const single = await convertSingleJwkObject(
        selectedJwk,
        "jwks",
        cryptoOverride,
      )
      return {
        ...single,
        jwks:
          normalizedPublicKeys.length > 0
            ? { keys: normalizedPublicKeys }
            : single.jwks,
        jwksKeyCount: parsed.keys.length,
        selectedKeyIndex: selectedIdx,
        allKeyThumbprints: thumbprints,
      }
    }

    return convertSingleJwkObject(
      parsed,
      typeof parsed.d === "string" ? "jwk-private" : "jwk-public",
      cryptoOverride,
    )
  }

  const blocks = extractPemBlocksStrict(trimmed)
  if (blocks.length === 0) {
    throw new JwtCertStudioError(
      "invalidPem",
      "Expected a PEM block (PRIVATE KEY, PUBLIC KEY, CERTIFICATE) or JWK/JWKS JSON",
    )
  }

  const privateBlock = blocks.find((b) => b.label.includes("PRIVATE KEY"))
  const block = privateBlock ?? blocks[0]

  if (block.encrypted) {
    throw new JwtCertStudioError(
      "encryptedPrivateKeyUnsupported",
      "Encrypted private keys are not supported directly; export an unencrypted PKCS#8 PEM first",
    )
  }
  if (block.label === "RSA PRIVATE KEY" || block.label === "EC PRIVATE KEY") {
    throw new JwtCertStudioError(
      "legacyPrivateKeyUnsupported",
      `Legacy "${block.label}" (PKCS#1/SEC1) is not supported directly by Web Crypto; convert to PKCS#8 ("BEGIN PRIVATE KEY")`,
    )
  }

  if (block.label === "PRIVATE KEY") {
    const { privateKey, detectedKind, crv } = await importPkcs8PrivateKeyForConversion(
      block.bytes,
      cryptoOverride,
    )
    const rawPrivJwk = await subtle.exportKey("jwk", privateKey)
    const thumbprint = await computeJwkThumbprint(
      rawPrivJwk as Record<string, unknown>,
      cryptoOverride,
    )
    const kty = (rawPrivJwk.kty as "RSA" | "EC" | "OKP") ?? "RSA"
    const algOverride =
      kty === "EC"
        ? crv === "P-256"
          ? "ES256"
          : crv === "P-384"
            ? "ES384"
            : "ES512"
        : kty === "OKP"
          ? "EdDSA"
          : detectedKind === "rsa-pss"
            ? "PS256"
            : undefined

    const cleanPubImport = cleanJwkForWebCryptoImport(
      rawPrivJwk as Record<string, unknown>,
    )
    for (const field of PRIVATE_JWK_FIELDS) {
      delete (cleanPubImport as Record<string, unknown>)[field]
    }
    const pubAlg: AlgorithmIdentifier | RsaHashedImportParams | EcKeyImportParams =
      kty === "RSA"
        ? detectedKind === "rsa-pss"
          ? { name: "RSA-PSS", hash: "SHA-256" }
          : { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }
        : kty === "EC"
          ? { name: "ECDSA", namedCurve: crv ?? "P-256" }
          : { name: "Ed25519" }

    const publicKey = await subtle.importKey("jwk", cleanPubImport, pubAlg, true, [
      "verify",
    ])
    const spkiBuffer = await subtle.exportKey("spki", publicKey)
    const nBytes = jwkBase64UrlByteLength(rawPrivJwk.n)
    const modulusLengthBits = nBytes ? nBytes * 8 : undefined
    const privateJwk = buildPrivateJwkFromRaw(rawPrivJwk, thumbprint, {
      algOverride,
    })
    const publicJwk = buildPublicJwkFromRaw(rawPrivJwk, thumbprint, {
      algOverride,
    })

    return {
      sourceKind: "pkcs8-pem",
      algorithmLabel:
        kty === "RSA"
          ? `RSA-${modulusLengthBits ?? ""} (${
              detectedKind === "rsa-pss" ? "RSA-PSS" : "RSASSA-PKCS1-v1_5 / RSA-PSS"
            })`
          : kty === "EC"
            ? `ECDSA (${crv})`
            : "Ed25519 (EdDSA)",
      kty,
      crv: crv ?? (typeof rawPrivJwk.crv === "string" ? rawPrivJwk.crv : undefined),
      modulusLengthBits,
      hasPrivateKey: true,
      compatibleJwtAlgs: getCompatibleJwtAlgsForKey(kty, {
        crv: crv ?? rawPrivJwk.crv,
        rsaMode: detectedKind === "rsa-pss" ? "pss" : "any",
      }),
      pkcs8Pem: formatPem("PRIVATE KEY", block.bytes),
      spkiPem: formatPem("PUBLIC KEY", spkiBuffer),
      privateJwk,
      publicJwk,
      jwks: { keys: [publicJwk] },
      jwkThumbprint: thumbprint,
      spkiFingerprintSha256: await computeSha256Fingerprint(spkiBuffer, cryptoOverride),
      warnings: [],
    }
  }

  if (
    block.label === "PUBLIC KEY" ||
    block.label === "CERTIFICATE" ||
    block.label === "CERTIFICATE REQUEST" ||
    block.label === "NEW CERTIFICATE REQUEST"
  ) {
    let spkiSource: string | ArrayBuffer = block.pem
    let sourceKind: "spki-pem" | "x509-cert-pem" | "csr-pem" = "spki-pem"
    if (block.label === "CERTIFICATE") {
      const x509 = await loadX509(cryptoOverride)
      const cert = new x509.X509Certificate(block.pem)
      spkiSource = cert.publicKey.rawData
      sourceKind = "x509-cert-pem"
    } else if (
      block.label === "CERTIFICATE REQUEST" ||
      block.label === "NEW CERTIFICATE REQUEST"
    ) {
      const x509 = await loadX509(cryptoOverride)
      const csr = new x509.Pkcs10CertificateRequest(block.pem)
      spkiSource = csr.publicKey.rawData
      sourceKind = "csr-pem"
    }

    const imported = await importSpkiPublicKeyForConversion(
      spkiSource,
      cryptoOverride,
    )
    const rawPubJwk = await subtle.exportKey("jwk", imported.publicKey)
    const thumbprint = await computeJwkThumbprint(
      rawPubJwk as Record<string, unknown>,
      cryptoOverride,
    )
    const algOverride =
      imported.kty === "EC"
        ? imported.crv === "P-256"
          ? "ES256"
          : imported.crv === "P-384"
            ? "ES384"
            : "ES512"
        : imported.kty === "OKP"
          ? "EdDSA"
          : imported.rsaMode === "pss"
            ? "PS256"
            : undefined
    const publicJwk = buildPublicJwkFromRaw(rawPubJwk, thumbprint, {
      algOverride,
    })

    return {
      sourceKind,
      algorithmLabel:
        imported.kty === "RSA"
          ? `RSA-${imported.modulusLengthBits ?? ""} (${
              imported.rsaMode === "pss" ? "RSA-PSS" : "RSASSA-PKCS1-v1_5 / RSA-PSS"
            })`
          : imported.kty === "EC"
            ? `ECDSA (${imported.crv})`
            : "Ed25519 (EdDSA)",
      kty: imported.kty,
      crv: imported.crv,
      modulusLengthBits: imported.modulusLengthBits,
      hasPrivateKey: false,
      compatibleJwtAlgs: getCompatibleJwtAlgsForKey(imported.kty, {
        crv: imported.crv,
        rsaMode: imported.rsaMode ?? "any",
      }),
      pkcs8Pem: null,
      spkiPem: formatPem("PUBLIC KEY", imported.spkiBytes),
      privateJwk: null,
      publicJwk,
      jwks: { keys: [publicJwk] },
      jwkThumbprint: thumbprint,
      spkiFingerprintSha256: await computeSha256Fingerprint(
        imported.spkiBytes,
        cryptoOverride,
      ),
      warnings: [],
    }
  }

  throw new JwtCertStudioError(
    "invalidPem",
    `Unsupported PEM label "${block.label}". Expected PRIVATE KEY, PUBLIC KEY, or CERTIFICATE.`,
  )
}

async function convertSingleJwkObject(
  jwk: Record<string, unknown>,
  sourceKind: "jwk-private" | "jwk-public" | "jwks",
  cryptoOverride?: Crypto,
): Promise<KeypairBundleResult> {
  const { kty, crv, hasPrivate } = validateAsymmetricJwkStructure(jwk)
  const thumbprint = await computeJwkThumbprint(jwk, cryptoOverride)

  if (kty === "oct") {
    const keyBytes = base64UrlToBytes(String(jwk.k), false)
    return {
      sourceKind: "oct-jwk",
      algorithmLabel: `Symmetric HMAC (${keyBytes.byteLength * 8}-bit oct)`,
      kty: "oct",
      hasPrivateKey: true,
      compatibleJwtAlgs: getCompatibleJwtAlgsForKey("oct", {
        pinnedAlg: typeof jwk.alg === "string" ? jwk.alg : undefined,
      }),
      pkcs8Pem: null,
      spkiPem: null,
      privateJwk: { ...jwk, kid: typeof jwk.kid === "string" ? jwk.kid : thumbprint },
      publicJwk: null,
      jwks: null,
      jwkThumbprint: thumbprint,
      spkiFingerprintSha256: null,
      warnings: [
        "Symmetric oct JWKs contain raw shared secrets and do not have PKCS#8 or SPKI PEM representations.",
      ],
    }
  }

  const imported = await importAsymmetricCryptoKeysFromJwk(
    jwk,
    kty,
    crv,
    hasPrivate,
    cryptoOverride,
  )
  const preserveKid = typeof jwk.kid === "string" && jwk.kid ? jwk.kid : undefined
  const keepAlg = typeof jwk.alg === "string" && jwk.alg.length > 0
  const algOverride =
    !keepAlg && kty === "EC"
      ? crv === "P-256"
        ? "ES256"
        : crv === "P-384"
          ? "ES384"
          : "ES512"
      : !keepAlg && kty === "OKP"
        ? "EdDSA"
        : keepAlg && kty === "OKP" && jwk.alg === "Ed25519"
          ? "EdDSA"
          : undefined

  const publicJwk = buildPublicJwkFromRaw(imported.rawJwk, thumbprint, {
    preserveKid,
    algOverride,
    keepAlg: keepAlg && !algOverride,
  })
  const privateJwk = hasPrivate
    ? buildPrivateJwkFromRaw(imported.rawJwk, thumbprint, {
        preserveKid,
        algOverride,
        keepAlg: keepAlg && !algOverride,
      })
    : null

  return {
    sourceKind:
      sourceKind === "jwks" ? "jwks" : hasPrivate ? "jwk-private" : "jwk-public",
    algorithmLabel:
      kty === "RSA"
        ? `RSA-${imported.modulusLengthBits ?? ""} (${
            imported.rsaMode === "pss" ? "RSA-PSS" : "RSASSA-PKCS1-v1_5 / RSA-PSS"
          })`
        : kty === "EC"
          ? `ECDSA (${crv})`
          : "Ed25519 (EdDSA)",
    kty,
    crv,
    modulusLengthBits: imported.modulusLengthBits,
    hasPrivateKey: hasPrivate,
    compatibleJwtAlgs: getCompatibleJwtAlgsForKey(kty, {
      crv,
      rsaMode: imported.rsaMode,
      pinnedAlg: typeof publicJwk.alg === "string" ? publicJwk.alg : undefined,
    }),
    pkcs8Pem: imported.pkcs8Bytes ? formatPem("PRIVATE KEY", imported.pkcs8Bytes) : null,
    spkiPem: formatPem("PUBLIC KEY", imported.spkiBytes),
    privateJwk,
    publicJwk,
    jwks: { keys: [publicJwk] },
    jwkThumbprint: thumbprint,
    spkiFingerprintSha256: await computeSha256Fingerprint(
      imported.spkiBytes,
      cryptoOverride,
    ),
    warnings: [],
  }
}

export function isValidIpv4(value: string): boolean {
  const parts = value.split(".")
  if (parts.length !== 4) return false
  return parts.every((part) => {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) return false
    const num = Number(part)
    return num >= 0 && num <= 255
  })
}

export function isValidIpv6(value: string): boolean {
  if (!value || value.includes("%") || /\s/.test(value)) return false
  const doubleColons = value.split("::")
  if (doubleColons.length > 2) return false

  const checkGroups = (segment: string, allowIpv4Tail: boolean): number => {
    if (!segment) return 0
    const groups = segment.split(":")
    let count = 0
    for (let i = 0; i < groups.length; i += 1) {
      const part = groups[i]
      if (allowIpv4Tail && i === groups.length - 1 && part.includes(".")) {
        if (!isValidIpv4(part)) return -1
        count += 2
      } else if (/^[0-9a-fA-F]{1,4}$/.test(part)) {
        count += 1
      } else {
        return -1
      }
    }
    return count
  }

  if (doubleColons.length === 1) {
    return checkGroups(value, true) === 8
  }
  const left = checkGroups(doubleColons[0], false)
  const right = checkGroups(doubleColons[1], true)
  if (left < 0 || right < 0) return false
  return left + right < 8
}

export function isValidDnsSan(value: string): boolean {
  if (!value || value.length > 253) return false
  if (/[\s/:@#\\]/.test(value)) return false
  if (!/^[\x21-\x7e]+$/.test(value)) return false
  const labels = value.split(".")
  if (labels.some((label) => label.length === 0)) return false
  for (let i = 0; i < labels.length; i += 1) {
    const label = labels[i]
    if (label === "*") {
      if (i !== 0 || labels.length < 2) return false
      continue
    }
    if (label.includes("*")) return false
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label)) {
      return false
    }
  }
  return true
}

export function validateAndResolveSanEntries(
  entries: SanEntryInput[],
): ResolvedSanEntry[] {
  if (entries.length > JWT_CERT_STUDIO_LIMITS.maxSanEntries) {
    throw new JwtCertStudioError(
      "tooManySanEntries",
      `Too many SAN entries (max ${JWT_CERT_STUDIO_LIMITS.maxSanEntries})`,
    )
  }

  const resolved: ResolvedSanEntry[] = []
  const seen = new Set<string>()

  for (const entry of entries) {
    let raw = entry.value.trim()
    let explicitType = entry.type
    if (explicitType === "auto") {
      if (/^dns:/i.test(raw)) {
        explicitType = "dns"
        raw = raw.slice(4).trim()
      } else if (/^ip:/i.test(raw)) {
        explicitType = "ip"
        raw = raw.slice(3).trim()
      }
    }
    if (!raw) {
      throw new JwtCertStudioError("invalidSanEntry", "SAN entry cannot be empty")
    }

    let finalEntry: ResolvedSanEntry
    if (explicitType === "ip") {
      if (!isValidIpv4(raw) && !isValidIpv6(raw)) {
        throw new JwtCertStudioError(
          "invalidSanEntry",
          `Invalid IP SAN entry: ${raw}`,
        )
      }
      finalEntry = { type: "ip", value: raw }
    } else if (explicitType === "dns") {
      if (isValidIpv4(raw) || isValidIpv6(raw)) {
        throw new JwtCertStudioError(
          "invalidSanEntry",
          `IP address "${raw}" must be configured as SAN type "ip"`,
        )
      }
      if (!isValidDnsSan(raw)) {
        throw new JwtCertStudioError(
          "invalidSanEntry",
          `Invalid DNS SAN entry: ${raw}`,
        )
      }
      finalEntry = { type: "dns", value: raw }
    } else {
      if (isValidIpv4(raw) || isValidIpv6(raw)) {
        finalEntry = { type: "ip", value: raw }
      } else if (isValidDnsSan(raw)) {
        finalEntry = { type: "dns", value: raw }
      } else {
        throw new JwtCertStudioError(
          "invalidSanEntry",
          `Invalid SAN entry (expected DNS name or IPv4/IPv6): ${raw}`,
        )
      }
    }

    const key = `${finalEntry.type}:${finalEntry.value.toLowerCase()}`
    if (!seen.has(key)) {
      seen.add(key)
      resolved.push(finalEntry)
    }
  }

  return resolved
}

function generatePositiveSerialNumberHex(): string {
  const bytes = generateRandomBytes(16)
  bytes[0] = (bytes[0] & 0x7f) | 0x01
  return bytesToHex(bytes)
}

/**
 * Generates an X.509 v3 self-signed certificate and/or PKCS#10 CSR via `@peculiar/x509`.
 */
export async function generateX509Artifacts(
  input: GenerateX509Input,
  cryptoOverride?: Crypto,
): Promise<GenerateX509Result> {
  const x509 = await loadX509(cryptoOverride)
  const subtle = getSubtleCrypto(cryptoOverride)

  const cn = input.subject.commonName.trim()
  const org = input.subject.organization?.trim() ?? ""
  const ou = input.subject.organizationalUnit?.trim() ?? ""
  const countryRaw = input.subject.country?.trim() ?? ""

  if (countryRaw && !/^[A-Za-z]{2}$/.test(countryRaw)) {
    throw new JwtCertStudioError(
      "invalidCountryCode",
      "Country (C) must be a 2-letter ISO 3166-1 alpha-2 code (e.g. CN, US)",
    )
  }
  const country = countryRaw.toUpperCase()

  if (!cn && !org && !ou && !country) {
    throw new JwtCertStudioError(
      "emptySubject",
      "At least one Subject Distinguished Name field (e.g. CommonName CN) is required",
    )
  }

  if (
    !Number.isInteger(input.validityDays) ||
    input.validityDays < JWT_CERT_STUDIO_LIMITS.minValidityDays ||
    input.validityDays > JWT_CERT_STUDIO_LIMITS.maxValidityDays
  ) {
    throw new JwtCertStudioError(
      "invalidValidityDays",
      `Validity days must be an integer between ${JWT_CERT_STUDIO_LIMITS.minValidityDays} and ${JWT_CERT_STUDIO_LIMITS.maxValidityDays}`,
    )
  }

  if (
    input.basicConstraints.ca &&
    input.basicConstraints.pathLength !== undefined &&
    (!Number.isInteger(input.basicConstraints.pathLength) ||
      input.basicConstraints.pathLength < 0 ||
      input.basicConstraints.pathLength > JWT_CERT_STUDIO_LIMITS.maxPathLength)
  ) {
    throw new JwtCertStudioError(
      "invalidPathLength",
      `Path length constraint must be an integer between 0 and ${JWT_CERT_STUDIO_LIMITS.maxPathLength}`,
    )
  }

  const sanResolved = validateAndResolveSanEntries(input.sanEntries)

  // Validate SAN GeneralNames via @peculiar/x509 upfront
  if (sanResolved.length > 0) {
    try {
      new x509.SubjectAlternativeNameExtension(sanResolved)
    } catch (error) {
      throw new JwtCertStudioError(
        "invalidSanEntry",
        "Failed to encode SAN extension",
        error instanceof Error ? error.message : String(error),
      )
    }
  }

  const rsaPadding = input.rsaPadding ?? "pkcs1"
  const requestedHash = input.hashAlgorithm ?? "SHA-256"

  let pkcs8Bytes: ArrayBuffer
  let spkiBytes: ArrayBuffer
  let signingKey: CryptoKey
  let publicKey: CryptoKey
  let signingAlgorithm: Algorithm | EcdsaParams | { name: "RSA-PSS"; hash: X509HashAlg; saltLength: number }
  let signatureAlgorithmLabel: string
  let publicKeyAlgorithmLabel: string

  if (input.keySource === "import") {
    const rawKeyText = input.existingPrivateKeyPem?.trim() ?? ""
    if (!rawKeyText) {
      throw new JwtCertStudioError(
        "emptyInput",
        "Private key PEM or Private JWK is required when importing an existing key",
      )
    }
    const converted = await convertKeyMaterial(rawKeyText, {}, cryptoOverride)
    if (!converted.hasPrivateKey || !converted.pkcs8Pem || !converted.spkiPem) {
      throw new JwtCertStudioError(
        "missingPrivateKey",
        "Imported key material must contain a private key",
      )
    }
    const pkcs8Block = extractPemBlocksStrict(converted.pkcs8Pem)[0]
    const spkiBlock = extractPemBlocksStrict(converted.spkiPem)[0]
    pkcs8Bytes = toArrayBuffer(pkcs8Block.bytes)
    spkiBytes = toArrayBuffer(spkiBlock.bytes)
    publicKeyAlgorithmLabel = converted.algorithmLabel

    if (converted.kty === "RSA") {
      const effectivePadding =
        converted.algorithmLabel.includes("RSA-PSS") && !converted.algorithmLabel.includes("PKCS1")
          ? "pss"
          : rsaPadding
      const saltLen =
        requestedHash === "SHA-384" ? 48 : requestedHash === "SHA-512" ? 64 : 32
      const importAlg: RsaHashedImportParams =
        effectivePadding === "pss"
          ? { name: "RSA-PSS", hash: requestedHash }
          : { name: "RSASSA-PKCS1-v1_5", hash: requestedHash }
      signingKey = await subtle.importKey("pkcs8", pkcs8Bytes, importAlg, true, ["sign"])
      publicKey = await subtle.importKey("spki", spkiBytes, importAlg, true, ["verify"])
      signingAlgorithm =
        effectivePadding === "pss"
          ? { name: "RSA-PSS", hash: requestedHash, saltLength: saltLen }
          : { name: "RSASSA-PKCS1-v1_5", hash: requestedHash }
      signatureAlgorithmLabel = `${effectivePadding === "pss" ? "RSA-PSS" : "RSASSA-PKCS1-v1_5"} + ${requestedHash}`
    } else if (converted.kty === "EC") {
      const crv = converted.crv ?? "P-256"
      const ecHash = crv === "P-384" ? "SHA-384" : crv === "P-521" ? "SHA-512" : "SHA-256"
      const importAlg: EcKeyImportParams = { name: "ECDSA", namedCurve: crv }
      signingKey = await subtle.importKey("pkcs8", pkcs8Bytes, importAlg, true, ["sign"])
      publicKey = await subtle.importKey("spki", spkiBytes, importAlg, true, ["verify"])
      signingAlgorithm = { name: "ECDSA", hash: ecHash }
      signatureAlgorithmLabel = `ECDSA (${crv}) + ${ecHash}`
    } else {
      try {
        signingKey = await subtle.importKey("pkcs8", pkcs8Bytes, { name: "Ed25519" }, true, ["sign"])
        publicKey = await subtle.importKey("spki", spkiBytes, { name: "Ed25519" }, true, ["verify"])
      } catch (error) {
        if (isEd25519RuntimeUnsupportedError(error)) {
          throw new JwtCertStudioError(
            "ed25519Unsupported",
            "Web Crypto Ed25519 is not supported in this browser/runtime",
          )
        }
        throw error
      }
      signingAlgorithm = { name: "Ed25519" }
      signatureAlgorithmLabel = "Ed25519"
    }
  } else {
    try {
      if (input.keyAlgorithm === "rsa-2048" || input.keyAlgorithm === "rsa-4096") {
        const bits = input.keyAlgorithm === "rsa-2048" ? 2048 : 4096
        const saltLen =
          requestedHash === "SHA-384" ? 48 : requestedHash === "SHA-512" ? 64 : 32
        const algName = rsaPadding === "pss" ? "RSA-PSS" : "RSASSA-PKCS1-v1_5"
        const kp = (await subtle.generateKey(
          {
            name: algName,
            modulusLength: bits,
            publicExponent: new Uint8Array([1, 0, 1]),
            hash: requestedHash,
          },
          true,
          ["sign", "verify"],
        )) as CryptoKeyPair
        signingKey = kp.privateKey
        publicKey = kp.publicKey
        pkcs8Bytes = await subtle.exportKey("pkcs8", kp.privateKey)
        spkiBytes = await subtle.exportKey("spki", kp.publicKey)
        signingAlgorithm =
          rsaPadding === "pss"
            ? { name: "RSA-PSS", hash: requestedHash, saltLength: saltLen }
            : { name: "RSASSA-PKCS1-v1_5", hash: requestedHash }
        signatureAlgorithmLabel = `${algName} + ${requestedHash}`
        publicKeyAlgorithmLabel = `RSA-${bits}`
      } else if (
        input.keyAlgorithm === "ecdsa-p256" ||
        input.keyAlgorithm === "ecdsa-p384"
      ) {
        const crv = input.keyAlgorithm === "ecdsa-p256" ? "P-256" : "P-384"
        const ecHash = crv === "P-384" ? "SHA-384" : "SHA-256"
        const kp = (await subtle.generateKey(
          { name: "ECDSA", namedCurve: crv },
          true,
          ["sign", "verify"],
        )) as CryptoKeyPair
        signingKey = kp.privateKey
        publicKey = kp.publicKey
        pkcs8Bytes = await subtle.exportKey("pkcs8", kp.privateKey)
        spkiBytes = await subtle.exportKey("spki", kp.publicKey)
        signingAlgorithm = { name: "ECDSA", hash: ecHash }
        signatureAlgorithmLabel = `ECDSA (${crv}) + ${ecHash}`
        publicKeyAlgorithmLabel = `ECDSA (${crv})`
      } else {
        const kp = (await subtle.generateKey(
          { name: "Ed25519" },
          true,
          ["sign", "verify"],
        )) as CryptoKeyPair
        signingKey = kp.privateKey
        publicKey = kp.publicKey
        pkcs8Bytes = await subtle.exportKey("pkcs8", kp.privateKey)
        spkiBytes = await subtle.exportKey("spki", kp.publicKey)
        signingAlgorithm = { name: "Ed25519" }
        signatureAlgorithmLabel = "Ed25519"
        publicKeyAlgorithmLabel = "Ed25519"
      }
    } catch (error) {
      if (input.keyAlgorithm === "ed25519" || isEd25519RuntimeUnsupportedError(error)) {
        throw new JwtCertStudioError(
          "ed25519Unsupported",
          "Web Crypto Ed25519 is not supported in this browser/runtime",
          error instanceof Error ? error.message : String(error),
        )
      }
      throw new JwtCertStudioError(
        "operationFailed",
        "Failed to generate X.509 keypair",
        error instanceof Error ? error.message : String(error),
      )
    }
  }

  const nameParts: Array<Record<string, string[]>> = []
  if (cn) nameParts.push({ CN: [cn] })
  if (ou) nameParts.push({ OU: [ou] })
  if (org) nameParts.push({ O: [org] })
  if (country) nameParts.push({ C: [country] })
  const subjectName = new x509.Name(nameParts)

  const extensions: InstanceType<typeof x509.Extension>[] = []
  extensions.push(
    new x509.BasicConstraintsExtension(
      input.basicConstraints.ca,
      input.basicConstraints.ca ? input.basicConstraints.pathLength : undefined,
      true,
    ),
  )

  const keyUsageFlagsMap: Record<X509KeyUsageOption, number> = {
    digitalSignature: x509.KeyUsageFlags.digitalSignature,
    nonRepudiation: x509.KeyUsageFlags.nonRepudiation,
    keyEncipherment: x509.KeyUsageFlags.keyEncipherment,
    dataEncipherment: x509.KeyUsageFlags.dataEncipherment,
    keyAgreement: x509.KeyUsageFlags.keyAgreement,
    keyCertSign: x509.KeyUsageFlags.keyCertSign,
    cRLSign: x509.KeyUsageFlags.cRLSign,
  }
  let combinedUsageFlags = 0
  for (const usage of input.keyUsages) {
    combinedUsageFlags |= keyUsageFlagsMap[usage] ?? 0
  }
  if (combinedUsageFlags > 0) {
    extensions.push(new x509.KeyUsagesExtension(combinedUsageFlags, true))
  }

  if (input.extendedKeyUsages.length > 0) {
    const ekuMap: Record<X509ExtendedKeyUsageOption, string> = {
      serverAuth: x509.ExtendedKeyUsage.serverAuth,
      clientAuth: x509.ExtendedKeyUsage.clientAuth,
      codeSigning: x509.ExtendedKeyUsage.codeSigning,
      emailProtection: x509.ExtendedKeyUsage.emailProtection,
      timeStamping: x509.ExtendedKeyUsage.timeStamping,
      ocspSigning: x509.ExtendedKeyUsage.ocspSigning,
    }
    const ekuOids = input.extendedKeyUsages.map((usage) => ekuMap[usage])
    extensions.push(new x509.ExtendedKeyUsageExtension(ekuOids, false))
  }

  if (sanResolved.length > 0) {
    extensions.push(new x509.SubjectAlternativeNameExtension(sanResolved, false))
  }

  const keys: CryptoKeyPair = { privateKey: signingKey, publicKey }
  const provider = getCryptoProvider(cryptoOverride)

  let certificatePem: string | null = null
  let serialNumberHex: string | null = null
  let issuer: string | null = null
  let notBeforeIso: string | null = null
  let notAfterIso: string | null = null
  let certificateFingerprintSha256: string | null = null

  if (input.mode === "certificate" || input.mode === "both") {
    const notBefore = new Date()
    notBefore.setMilliseconds(0)
    const notAfter = new Date(
      notBefore.getTime() + input.validityDays * 86_400_000,
    )
    const serialHex = generatePositiveSerialNumberHex()
    const skiExt = await x509.SubjectKeyIdentifierExtension.create(
      publicKey,
      false,
      provider,
    )
    const cert = await x509.X509CertificateGenerator.createSelfSigned(
      {
        serialNumber: serialHex,
        name: subjectName,
        notBefore,
        notAfter,
        keys,
        signingAlgorithm,
        extensions: [...extensions, skiExt],
      },
      provider,
    )
    certificatePem = cert.toString("pem")
    serialNumberHex = cert.serialNumber
    issuer = cert.issuer
    notBeforeIso = cert.notBefore.toISOString()
    notAfterIso = cert.notAfter.toISOString()
    certificateFingerprintSha256 = await computeSha256Fingerprint(
      cert.rawData,
      cryptoOverride,
    )
  }

  let csrPem: string | null = null
  let csrFingerprintSha256: string | null = null
  if (input.mode === "csr" || input.mode === "both") {
    const csr = await x509.Pkcs10CertificateRequestGenerator.create(
      {
        name: subjectName,
        keys,
        signingAlgorithm,
        extensions,
      },
      provider,
    )
    csrPem = csr.toString("pem")
    csrFingerprintSha256 = await computeSha256Fingerprint(
      csr.rawData,
      cryptoOverride,
    )
  }

  return {
    mode: input.mode,
    certificatePem,
    csrPem,
    privateKeyPem: formatPem("PRIVATE KEY", pkcs8Bytes),
    publicKeyPem: formatPem("PUBLIC KEY", spkiBytes),
    serialNumberHex,
    subject: subjectName.toString(),
    issuer,
    notBeforeIso,
    notAfterIso,
    validityDays: input.validityDays,
    signatureAlgorithmLabel,
    publicKeyAlgorithmLabel,
    certificateFingerprintSha256,
    csrFingerprintSha256,
    sanResolved,
    isCa: input.basicConstraints.ca,
    pathLength: input.basicConstraints.ca ? input.basicConstraints.pathLength : undefined,
    keyUsages: [...input.keyUsages],
    extendedKeyUsages: [...input.extendedKeyUsages],
  }
}

interface JwtAlgorithmSpec {
  alg: JwtAlgorithm
  family: "hmac" | "rsa-pkcs1" | "rsa-pss" | "ecdsa" | "eddsa"
  hash?: "SHA-256" | "SHA-384" | "SHA-512"
  saltLength?: number
  namedCurve?: "P-256" | "P-384"
  rawSignatureLength?: number
  minHmacBytes?: number
}

const JWT_ALG_SPECS: Record<JwtAlgorithm, JwtAlgorithmSpec> = {
  HS256: { alg: "HS256", family: "hmac", hash: "SHA-256", minHmacBytes: 32 },
  HS384: { alg: "HS384", family: "hmac", hash: "SHA-384", minHmacBytes: 48 },
  HS512: { alg: "HS512", family: "hmac", hash: "SHA-512", minHmacBytes: 64 },
  RS256: { alg: "RS256", family: "rsa-pkcs1", hash: "SHA-256" },
  RS384: { alg: "RS384", family: "rsa-pkcs1", hash: "SHA-384" },
  RS512: { alg: "RS512", family: "rsa-pkcs1", hash: "SHA-512" },
  PS256: { alg: "PS256", family: "rsa-pss", hash: "SHA-256", saltLength: 32 },
  PS384: { alg: "PS384", family: "rsa-pss", hash: "SHA-384", saltLength: 48 },
  PS512: { alg: "PS512", family: "rsa-pss", hash: "SHA-512", saltLength: 64 },
  ES256: {
    alg: "ES256",
    family: "ecdsa",
    hash: "SHA-256",
    namedCurve: "P-256",
    rawSignatureLength: 64,
  },
  ES384: {
    alg: "ES384",
    family: "ecdsa",
    hash: "SHA-384",
    namedCurve: "P-384",
    rawSignatureLength: 96,
  },
  EdDSA: { alg: "EdDSA", family: "eddsa", namedCurve: undefined },
}

function getSignVerifyAlgorithm(
  spec: JwtAlgorithmSpec,
): AlgorithmIdentifier | EcdsaParams | RsaPssParams {
  switch (spec.family) {
    case "hmac":
      return { name: "HMAC" }
    case "rsa-pkcs1":
      return { name: "RSASSA-PKCS1-v1_5" }
    case "rsa-pss":
      return { name: "RSA-PSS", saltLength: spec.saltLength! }
    case "ecdsa":
      return { name: "ECDSA", hash: spec.hash! }
    case "eddsa":
      return { name: "Ed25519" }
  }
}

function getImportAlgorithmForSpec(
  spec: JwtAlgorithmSpec,
): AlgorithmIdentifier | HmacImportParams | RsaHashedImportParams | EcKeyImportParams {
  switch (spec.family) {
    case "hmac":
      return { name: "HMAC", hash: spec.hash! }
    case "rsa-pkcs1":
      return { name: "RSASSA-PKCS1-v1_5", hash: spec.hash! }
    case "rsa-pss":
      return { name: "RSA-PSS", hash: spec.hash! }
    case "ecdsa":
      return { name: "ECDSA", namedCurve: spec.namedCurve! }
    case "eddsa":
      return { name: "Ed25519" }
  }
}

function checkJwkCompatibleWithSpec(
  jwk: Record<string, unknown>,
  spec: JwtAlgorithmSpec,
): void {
  const kty = jwk.kty
  if (typeof jwk.use === "string" && jwk.use && jwk.use !== "sig") {
    throw new JwtCertStudioError(
      "keyAlgorithmMismatch",
      `JWK use "${jwk.use}" cannot be used for signing/verifying`,
    )
  }
  if (typeof jwk.alg === "string" && jwk.alg) {
    const allowedEd = spec.alg === "EdDSA" && (jwk.alg === "EdDSA" || jwk.alg === "Ed25519")
    if (!allowedEd && jwk.alg !== spec.alg) {
      throw new JwtCertStudioError(
        "keyAlgorithmMismatch",
        `JWK alg "${jwk.alg}" does not match JWT algorithm "${spec.alg}"`,
      )
    }
  }
  if (spec.family === "rsa-pkcs1" || spec.family === "rsa-pss") {
    if (kty !== "RSA") {
      throw new JwtCertStudioError(
        "keyAlgorithmMismatch",
        `Algorithm ${spec.alg} requires an RSA key, got ${String(kty)}`,
      )
    }
  } else if (spec.family === "ecdsa") {
    if (kty !== "EC" || jwk.crv !== spec.namedCurve) {
      throw new JwtCertStudioError(
        "keyAlgorithmMismatch",
        `Algorithm ${spec.alg} requires EC ${spec.namedCurve} key, got ${String(kty)}/${String(
          jwk.crv,
        )}`,
      )
    }
  } else if (spec.family === "eddsa") {
    if (kty !== "OKP" || jwk.crv !== "Ed25519") {
      throw new JwtCertStudioError(
        "keyAlgorithmMismatch",
        `Algorithm EdDSA requires OKP Ed25519 key, got ${String(kty)}/${String(jwk.crv)}`,
      )
    }
  } else if (spec.family === "hmac") {
    if (kty !== "oct") {
      throw new JwtCertStudioError(
        "algorithmKeyConfusion",
        `HMAC algorithm ${spec.alg} cannot use asymmetric ${String(kty)} JWK`,
      )
    }
  }
}

/**
 * Signs a JWT (JWS Compact Serialization) using HMAC or asymmetric Web Crypto keys.
 */
export async function signJwt(
  input: SignJwtInput,
  cryptoOverride?: Crypto,
): Promise<SignJwtResult> {
  assertTextLengthWithinLimit(input.headerJson)
  assertTextLengthWithinLimit(input.payloadJson)
  const subtle = getSubtleCrypto(cryptoOverride)
  const spec = JWT_ALG_SPECS[input.algorithm]
  if (!spec) {
    throw new JwtCertStudioError(
      "unsupportedJwtAlgorithm",
      `Unsupported JWT algorithm: ${String(input.algorithm)}`,
    )
  }

  let rawHeader: unknown
  try {
    rawHeader = JSON.parse(input.headerJson)
  } catch (error) {
    throw new JwtCertStudioError(
      "invalidJwtHeader",
      "JWT Header must be valid JSON",
      error instanceof Error ? error.message : String(error),
    )
  }
  if (!isPlainObject(rawHeader)) {
    throw new JwtCertStudioError("invalidJwtHeader", "JWT Header must be a JSON object")
  }

  if (
    typeof rawHeader.alg === "string" &&
    rawHeader.alg.toLowerCase() === "none"
  ) {
    throw new JwtCertStudioError(
      "rejectedAlgNone",
      "Unsecured alg=none JWT signing is forbidden",
    )
  }
  if (
    typeof rawHeader.alg === "string" &&
    rawHeader.alg.trim() !== "" &&
    rawHeader.alg !== input.algorithm
  ) {
    throw new JwtCertStudioError(
      "keyAlgorithmMismatch",
      `Header alg "${rawHeader.alg}" conflicts with selected algorithm "${input.algorithm}"`,
    )
  }

  let rawPayload: unknown
  try {
    rawPayload = JSON.parse(input.payloadJson)
  } catch (error) {
    throw new JwtCertStudioError(
      "invalidJwtPayload",
      "JWT Payload must be valid JSON",
      error instanceof Error ? error.message : String(error),
    )
  }
  if (!isPlainObject(rawPayload)) {
    throw new JwtCertStudioError("invalidJwtPayload", "JWT Payload must be a JSON object")
  }

  const finalHeader: Record<string, unknown> = {
    ...rawHeader,
    alg: input.algorithm,
  }
  if (!("typ" in finalHeader)) {
    finalHeader.typ = "JWT"
  }

  let signingKey: CryptoKey
  let kid: string | undefined
  let matchedPublicKeyPem: string | undefined
  let matchedPublicJwk: Record<string, unknown> | undefined
  let hmacByteLength: number | undefined
  let hmacStrengthWarning = false

  if (spec.family === "hmac") {
    const rawSecret = input.hmacSecret ?? ""
    const encoding = input.hmacEncoding ?? "utf8"
    if (
      encoding === "utf8" ? rawSecret.length === 0 : rawSecret.trim().length === 0
    ) {
      throw new JwtCertStudioError("emptySigningKey", "HMAC secret cannot be empty")
    }

    let secretBytes: Uint8Array | null = null
    let octJwkKid: string | undefined
    const trimmedSecret = rawSecret.trim()
    if (encoding === "utf8" && trimmedSecret.startsWith("{")) {
      let maybeJson: unknown = null
      try {
        maybeJson = JSON.parse(trimmedSecret)
      } catch {
        maybeJson = null
      }
      if (isPlainObject(maybeJson) && ("kty" in maybeJson || "keys" in maybeJson)) {
        if ("keys" in maybeJson) {
          throw new JwtCertStudioError(
            "invalidJwk",
            "Provide a single oct JWK (not a JWKS) for HMAC signing",
          )
        }
        if (maybeJson.kty === "RSA" || maybeJson.kty === "EC" || maybeJson.kty === "OKP") {
          throw new JwtCertStudioError(
            "algorithmKeyConfusion",
            `Rejected asymmetric ${String(maybeJson.kty)} JWK for symmetric ${spec.alg} signing.`,
          )
        }
        if (maybeJson.kty !== "oct" || typeof maybeJson.k !== "string" || !maybeJson.k.trim()) {
          throw new JwtCertStudioError("invalidJwk", "HMAC signing JWK must have kty=\"oct\" and non-empty k")
        }
        checkJwkCompatibleWithSpec(maybeJson, spec)
        secretBytes = base64StrictToBytes(maybeJson.k, true)
        octJwkKid =
          typeof maybeJson.kid === "string" && maybeJson.kid
            ? maybeJson.kid
            : await computeJwkThumbprint(maybeJson, cryptoOverride)
      }
    }

    if (secretBytes === null) {
      secretBytes = decodeSecretBytes(rawSecret, encoding)
    }
    if (secretBytes.byteLength === 0) {
      throw new JwtCertStudioError("emptySigningKey", "HMAC secret cannot be empty")
    }
    hmacByteLength = secretBytes.byteLength
    hmacStrengthWarning = secretBytes.byteLength < (spec.minHmacBytes ?? 32)
    if (input.autoSyncKid) {
      kid =
        octJwkKid ??
        (await computeJwkThumbprint(
          { kty: "oct", k: bytesToBase64Url(secretBytes) },
          cryptoOverride,
        ))
      finalHeader.kid = kid
    }
    signingKey = await subtle.importKey(
      "raw",
      toArrayBuffer(secretBytes),
      getImportAlgorithmForSpec(spec),
      false,
      ["sign"],
    )
  } else {
    const rawKeyText = input.privateKeyInput?.trim() ?? ""
    if (!rawKeyText) {
      throw new JwtCertStudioError(
        "emptySigningKey",
        `Algorithm ${input.algorithm} requires a PKCS#8 Private Key PEM or Private JWK`,
      )
    }

    if (rawKeyText.startsWith("{")) {
      let parsedJwk: unknown
      try {
        parsedJwk = JSON.parse(rawKeyText)
      } catch (error) {
        throw new JwtCertStudioError(
          "invalidJwk",
          "Private key JWK is not valid JSON",
          error instanceof Error ? error.message : String(error),
        )
      }
      if (!isPlainObject(parsedJwk)) {
        throw new JwtCertStudioError("invalidJwk", "Private key JWK must be a JSON object")
      }
      if ("keys" in parsedJwk) {
        throw new JwtCertStudioError(
          "invalidJwk",
          "Provide a single private JWK (not a JWKS) for signing",
        )
      }
      const meta = validateAsymmetricJwkStructure(parsedJwk)
      if (!meta.hasPrivate) {
        throw new JwtCertStudioError(
          "missingPrivateKey",
          "Provided JWK is a public key; private parameter (d) is required for signing",
        )
      }
      checkJwkCompatibleWithSpec(parsedJwk, spec)

      const converted = await convertSingleJwkObject(
        parsedJwk,
        "jwk-private",
        cryptoOverride,
      )
      matchedPublicKeyPem = converted.spkiPem ?? undefined
      matchedPublicJwk = converted.publicJwk ?? undefined
      kid =
        typeof parsedJwk.kid === "string" && parsedJwk.kid
          ? parsedJwk.kid
          : converted.jwkThumbprint
      if (input.autoSyncKid) {
        finalHeader.kid = kid
      }
      try {
        signingKey = await subtle.importKey(
          "jwk",
          cleanJwkForWebCryptoImport(parsedJwk),
          getImportAlgorithmForSpec(spec),
          false,
          ["sign"],
        )
      } catch (error) {
        if (spec.family === "eddsa" || isEd25519RuntimeUnsupportedError(error)) {
          throw new JwtCertStudioError(
            "ed25519Unsupported",
            "Web Crypto Ed25519 is not supported in this browser/runtime",
          )
        }
        throw new JwtCertStudioError(
          "invalidJwk",
          "Failed to import JWK private key for signing",
          error instanceof Error ? error.message : String(error),
        )
      }
    } else {
      const blocks = extractPemBlocksStrict(rawKeyText)
      if (blocks.length === 0) {
        throw new JwtCertStudioError(
          "invalidPem",
          "Private key must be a PKCS#8 PEM block or Private JWK JSON",
        )
      }
      const block = blocks[0]
      if (block.encrypted) {
        throw new JwtCertStudioError("encryptedPrivateKeyUnsupported", "Encrypted PEM private keys are not supported")
      }
      if (block.label === "RSA PRIVATE KEY" || block.label === "EC PRIVATE KEY") {
        throw new JwtCertStudioError(
          "legacyPrivateKeyUnsupported",
          `Legacy "${block.label}" is not supported; convert to PKCS#8 ("BEGIN PRIVATE KEY")`,
        )
      }
      if (block.label !== "PRIVATE KEY") {
        throw new JwtCertStudioError(
          "missingPrivateKey",
          `PEM block "${block.label}" is not a PKCS#8 PRIVATE KEY`,
        )
      }

      const converted = await convertKeyMaterial(block.pem, {}, cryptoOverride)
      if (
        (spec.family === "rsa-pkcs1" || spec.family === "rsa-pss") &&
        converted.kty !== "RSA"
      ) {
        throw new JwtCertStudioError(
          "keyAlgorithmMismatch",
          `Algorithm ${input.algorithm} requires an RSA key, got ${converted.kty}`,
        )
      }
      if (
        spec.family === "ecdsa" &&
        (converted.kty !== "EC" || converted.crv !== spec.namedCurve)
      ) {
        throw new JwtCertStudioError(
          "keyAlgorithmMismatch",
          `Algorithm ${input.algorithm} requires EC ${spec.namedCurve}, got ${converted.kty}/${String(
            converted.crv,
          )}`,
        )
      }
      if (
        spec.family === "eddsa" &&
        (converted.kty !== "OKP" || converted.crv !== "Ed25519")
      ) {
        throw new JwtCertStudioError(
          "keyAlgorithmMismatch",
          `Algorithm EdDSA requires Ed25519 key, got ${converted.kty}`,
        )
      }

      matchedPublicKeyPem = converted.spkiPem ?? undefined
      matchedPublicJwk = converted.publicJwk ?? undefined
      kid = converted.jwkThumbprint
      if (input.autoSyncKid) {
        finalHeader.kid = kid
      }

      try {
        signingKey = await subtle.importKey(
          "pkcs8",
          toArrayBuffer(block.bytes),
          getImportAlgorithmForSpec(spec),
          false,
          ["sign"],
        )
      } catch (error) {
        if (spec.family === "eddsa" || isEd25519RuntimeUnsupportedError(error)) {
          throw new JwtCertStudioError(
            "ed25519Unsupported",
            "Web Crypto Ed25519 is not supported in this browser/runtime",
          )
        }
        throw new JwtCertStudioError(
          "invalidPem",
          "Failed to import PKCS#8 private key for signing",
          error instanceof Error ? error.message : String(error),
        )
      }
    }
  }

  const encoder = new TextEncoder()
  const headerB64 = bytesToBase64Url(encoder.encode(JSON.stringify(finalHeader)))
  const payloadB64 = bytesToBase64Url(encoder.encode(JSON.stringify(rawPayload)))
  const signingInput = `${headerB64}.${payloadB64}`

  let signatureBuffer: ArrayBuffer
  try {
    signatureBuffer = await subtle.sign(
      getSignVerifyAlgorithm(spec),
      signingKey,
      toArrayBuffer(encoder.encode(signingInput)),
    )
  } catch (error) {
    if (spec.family === "eddsa" || isEd25519RuntimeUnsupportedError(error)) {
      throw new JwtCertStudioError(
        "ed25519Unsupported",
        "Web Crypto Ed25519 is not supported in this browser/runtime",
      )
    }
    throw new JwtCertStudioError(
      "operationFailed",
      "JWT signing failed",
      error instanceof Error ? error.message : String(error),
    )
  }

  const signatureB64Url = bytesToBase64Url(new Uint8Array(signatureBuffer))
  return {
    token: `${signingInput}.${signatureB64Url}`,
    algorithm: input.algorithm,
    header: finalHeader,
    payload: rawPayload,
    signingInput,
    signatureB64Url,
    kid,
    matchedPublicKeyPem,
    matchedPublicJwk,
    hmacByteLength,
    hmacStrengthWarning,
  }
}

function decodeJwtUtf8JsonObject(
  segment: string,
  errorCode: "invalidJwtHeader" | "invalidJwtPayload",
  label: string,
): Record<string, unknown> {
  let bytes: Uint8Array
  try {
    bytes = base64UrlToBytes(segment, true)
  } catch {
    throw new JwtCertStudioError(errorCode, `${label} is not valid unpadded Base64url`)
  }
  let text: string
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    throw new JwtCertStudioError(errorCode, `${label} is not valid UTF-8`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new JwtCertStudioError(errorCode, `${label} is not valid JSON`)
  }
  if (!isPlainObject(parsed)) {
    throw new JwtCertStudioError(errorCode, `${label} must be a JSON object`)
  }
  return parsed
}

function evaluateJwtClaims(
  payload: Record<string, unknown>,
  options: {
    nowSeconds: number
    clockSkewSeconds: number
    expectedIss?: string
    expectedAud?: string
  },
): {
  claimsValid: boolean
  checks: VerifyJwtResult["checks"]
  diagnostics: VerifyDiagnosticCode[]
} {
  const diagnostics: VerifyDiagnosticCode[] = []
  const checks: VerifyJwtResult["checks"] = {}
  const skew = Math.max(0, options.clockSkewSeconds)
  let claimsValid = true

  if ("iat" in payload && payload.iat !== undefined) {
    if (typeof payload.iat === "number" && Number.isFinite(payload.iat)) {
      checks.iat = {
        present: true,
        valid: true,
        value: payload.iat,
        iso: new Date(payload.iat * 1000).toISOString(),
      }
    } else {
      checks.iat = { present: true, valid: false }
      diagnostics.push("invalidClaimType")
      claimsValid = false
    }
  }

  if ("exp" in payload && payload.exp !== undefined) {
    if (typeof payload.exp === "number" && Number.isFinite(payload.exp)) {
      const valid = options.nowSeconds < payload.exp + skew
      checks.exp = {
        present: true,
        valid,
        value: payload.exp,
        iso: new Date(payload.exp * 1000).toISOString(),
      }
      if (!valid) {
        diagnostics.push("tokenExpired")
        claimsValid = false
      }
    } else {
      checks.exp = { present: true, valid: false }
      diagnostics.push("invalidClaimType")
      claimsValid = false
    }
  }

  if ("nbf" in payload && payload.nbf !== undefined) {
    if (typeof payload.nbf === "number" && Number.isFinite(payload.nbf)) {
      const valid = options.nowSeconds + skew >= payload.nbf
      checks.nbf = {
        present: true,
        valid,
        value: payload.nbf,
        iso: new Date(payload.nbf * 1000).toISOString(),
      }
      if (!valid) {
        diagnostics.push("tokenNotYetValid")
        claimsValid = false
      }
    } else {
      checks.nbf = { present: true, valid: false }
      diagnostics.push("invalidClaimType")
      claimsValid = false
    }
  }

  const expectedIss = options.expectedIss?.trim()
  if (expectedIss) {
    const valid = typeof payload.iss === "string" && payload.iss === expectedIss
    checks.iss = { expected: expectedIss, actual: payload.iss, valid }
    if (!valid) {
      diagnostics.push("issuerMismatch")
      claimsValid = false
    }
  }

  const expectedAud = options.expectedAud?.trim()
  if (expectedAud) {
    const valid =
      payload.aud === expectedAud ||
      (Array.isArray(payload.aud) && payload.aud.includes(expectedAud))
    checks.aud = { expected: expectedAud, actual: payload.aud, valid }
    if (!valid) {
      diagnostics.push("audienceMismatch")
      claimsValid = false
    }
  }

  return { claimsValid, checks, diagnostics }
}

/**
 * Verifies a JWT's cryptographic signature and standard claims (`exp`, `nbf`, `iss`, `aud`).
 * Never confuses structural decodability with signature validity, blocks `alg=none`,
 * prevents HMAC/asymmetric key confusion, and supports JWKS `kid` matching & X.509 certificates.
 */
export async function verifyJwt(
  input: VerifyJwtInput,
  cryptoOverride?: Crypto,
): Promise<VerifyJwtResult> {
  assertTextLengthWithinLimit(input.token)
  assertTextLengthWithinLimit(input.keyInput)

  const trimmedToken = input.token.trim()
  if (!trimmedToken) {
    throw new JwtCertStudioError("emptyInput", "JWT token is required")
  }

  const parts = trimmedToken.split(".")
  if (parts.length !== 3 || !parts[0] || !parts[1]) {
    throw new JwtCertStudioError(
      "invalidJwtFormat",
      "JWT must contain 3 dot-separated Base64url segments (header.payload.signature)",
    )
  }

  const [headerB64, payloadB64, signatureB64] = parts
  const header = decodeJwtUtf8JsonObject(headerB64, "invalidJwtHeader", "JWT Header")
  const payload = decodeJwtUtf8JsonObject(payloadB64, "invalidJwtPayload", "JWT Payload")

  const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000)
  const skewSeconds =
    typeof input.clockSkewSeconds === "number" && Number.isFinite(input.clockSkewSeconds)
      ? Math.max(0, input.clockSkewSeconds)
      : 0

  const claimsEval = evaluateJwtClaims(payload, {
    nowSeconds,
    clockSkewSeconds: skewSeconds,
    expectedIss: input.expectedIss,
    expectedAud: input.expectedAud,
  })

  const rawAlg = typeof header.alg === "string" ? header.alg : null
  if (!rawAlg || rawAlg.trim().toLowerCase() === "none") {
    return {
      parseable: true,
      header,
      payload,
      signatureB64Url: signatureB64,
      algorithm: rawAlg,
      signatureValid: false,
      claimsValid: claimsEval.claimsValid,
      overallValid: false,
      status: "rejected-alg",
      keySourceKind: null,
      checks: claimsEval.checks,
      diagnostics: ["rejectedAlgNone", ...claimsEval.diagnostics],
      errorDetail: "JWT uses alg=none or omits alg; unsigned tokens are rejected.",
    }
  }

  const spec = JWT_ALG_SPECS[rawAlg as JwtAlgorithm]
  if (!spec) {
    return {
      parseable: true,
      header,
      payload,
      signatureB64Url: signatureB64,
      algorithm: rawAlg,
      signatureValid: false,
      claimsValid: claimsEval.claimsValid,
      overallValid: false,
      status: "rejected-alg",
      keySourceKind: null,
      checks: claimsEval.checks,
      diagnostics: ["unsupportedAlgorithm", ...claimsEval.diagnostics],
      errorDetail: `Unsupported JWT algorithm "${rawAlg}".`,
    }
  }

  if (
    input.expectedAlgorithm &&
    input.expectedAlgorithm !== "any" &&
    input.expectedAlgorithm !== spec.alg
  ) {
    return {
      parseable: true,
      header,
      payload,
      signatureB64Url: signatureB64,
      algorithm: spec.alg,
      signatureValid: false,
      claimsValid: claimsEval.claimsValid,
      overallValid: false,
      status: "rejected-alg",
      keySourceKind: null,
      checks: claimsEval.checks,
      diagnostics: ["unexpectedAlgorithm", ...claimsEval.diagnostics],
      errorDetail: `Expected algorithm ${input.expectedAlgorithm}, token uses ${spec.alg}.`,
    }
  }

  const subtle = getSubtleCrypto(cryptoOverride)
  const rawKeyInput = input.keyInput ?? ""
  const trimmedKey = rawKeyInput.trim()

  const keyMissing =
    spec.family === "hmac"
      ? (input.hmacEncoding ?? "utf8") === "utf8"
        ? rawKeyInput.length === 0
        : trimmedKey.length === 0
      : trimmedKey.length === 0

  if (keyMissing) {
    return {
      parseable: true,
      header,
      payload,
      signatureB64Url: signatureB64,
      algorithm: spec.alg,
      signatureValid: false,
      claimsValid: claimsEval.claimsValid,
      overallValid: false,
      status: "key-error",
      keySourceKind: null,
      checks: claimsEval.checks,
      diagnostics: ["missingVerificationKey", ...claimsEval.diagnostics],
      errorDetail: "Verification key is required to verify the signature.",
    }
  }

  const keyFail = (
    diag: VerifyDiagnosticCode,
    detail: string,
    keySourceKind: VerifyJwtResult["keySourceKind"] = null,
    extraCert?: VerifyJwtResult["certificateSummary"],
  ): VerifyJwtResult => ({
    parseable: true,
    header,
    payload,
    signatureB64Url: signatureB64,
    algorithm: spec.alg,
    signatureValid: false,
    claimsValid: claimsEval.claimsValid,
    overallValid: false,
    status: "key-error",
    keySourceKind,
    certificateSummary: extraCert,
    checks: claimsEval.checks,
    diagnostics: [diag, ...claimsEval.diagnostics],
    errorDetail: detail,
  })

  if (!signatureB64) {
    return {
      parseable: true,
      header,
      payload,
      signatureB64Url: signatureB64,
      algorithm: spec.alg,
      signatureValid: false,
      claimsValid: claimsEval.claimsValid,
      overallValid: false,
      status: "signature-invalid",
      keySourceKind: null,
      checks: claimsEval.checks,
      diagnostics: ["signatureInvalid", ...claimsEval.diagnostics],
      errorDetail: "JWT signature segment is empty.",
    }
  }

  let signatureBytes: Uint8Array
  try {
    signatureBytes = base64UrlToBytes(signatureB64, true)
  } catch {
    return {
      parseable: true,
      header,
      payload,
      signatureB64Url: signatureB64,
      algorithm: spec.alg,
      signatureValid: false,
      claimsValid: claimsEval.claimsValid,
      overallValid: false,
      status: "signature-invalid",
      keySourceKind: null,
      checks: claimsEval.checks,
      diagnostics: ["signatureInvalid", ...claimsEval.diagnostics],
      errorDetail: "JWT signature segment is not valid unpadded Base64url.",
    }
  }

  let verifyKey: CryptoKey
  let keySourceKind: VerifyJwtResult["keySourceKind"] = null
  let matchedKid: string | null = null
  let jwkThumbprint: string | null = null
  let certificateSummary: VerifyJwtResult["certificateSummary"] | undefined
  const extraDiagnostics: VerifyDiagnosticCode[] = []

  if (spec.family === "hmac") {
    // Defense against CVE-2015-9235 / asymmetric-key-as-HMAC-secret confusion
    if (/-----BEGIN [A-Z0-9 ]+-----/.test(trimmedKey)) {
      return keyFail(
        "algorithmKeyConfusion",
        `Rejected PEM public/certificate key for symmetric ${spec.alg} verification (algorithm confusion protection).`,
      )
    }
    if (trimmedKey.startsWith("{")) {
      try {
        const maybeJson = JSON.parse(trimmedKey) as unknown
        if (isPlainObject(maybeJson)) {
          if ("keys" in maybeJson) {
            return keyFail(
              "algorithmKeyConfusion",
              `Cannot use JWKS for symmetric ${spec.alg} verification.`,
              "jwks",
            )
          }
          if (maybeJson.kty === "RSA" || maybeJson.kty === "EC" || maybeJson.kty === "OKP") {
            return keyFail(
              "algorithmKeyConfusion",
              `Rejected asymmetric ${String(maybeJson.kty)} JWK for symmetric ${spec.alg} verification.`,
              "jwk",
            )
          }
          if (maybeJson.kty === "oct" && typeof maybeJson.k === "string") {
            checkJwkCompatibleWithSpec(maybeJson, spec)
            const secretBytes = base64StrictToBytes(maybeJson.k, true)
            if (secretBytes.byteLength === 0) {
              return keyFail("invalidKeyMaterial", "oct JWK k parameter decoded to 0 bytes", "jwk")
            }
            keySourceKind = "jwk"
            matchedKid = typeof maybeJson.kid === "string" ? maybeJson.kid : null
            jwkThumbprint = await computeJwkThumbprint(maybeJson, cryptoOverride)
            verifyKey = await subtle.importKey(
              "raw",
              toArrayBuffer(secretBytes),
              getImportAlgorithmForSpec(spec),
              false,
              ["verify"],
            )
          } else {
            return keyFail("invalidKeyMaterial", "Unsupported JWK for HMAC verification", "jwk")
          }
        }
      } catch (error) {
        if (error instanceof JwtCertStudioError) {
          return keyFail(
            error.code === "algorithmKeyConfusion" || error.code === "keyAlgorithmMismatch"
              ? error.code
              : "invalidKeyMaterial",
            error.message,
            "jwk",
          )
        }
      }
    }

    // Standard raw / hex / base64 HMAC secret
    if (keySourceKind === null) {
      let secretBytes: Uint8Array
      try {
        secretBytes = decodeSecretBytes(rawKeyInput, input.hmacEncoding ?? "utf8")
      } catch (error) {
        return keyFail(
          "invalidKeyMaterial",
          error instanceof Error ? error.message : "Invalid HMAC secret encoding",
          "hmac",
        )
      }
      if (secretBytes.byteLength === 0) {
        return keyFail("missingVerificationKey", "HMAC secret cannot be empty", "hmac")
      }
      keySourceKind = "hmac"
      verifyKey = await subtle.importKey(
        "raw",
        toArrayBuffer(secretBytes),
        getImportAlgorithmForSpec(spec),
        false,
        ["verify"],
      )
    }
  } else {
    // Asymmetric verification (SPKI PEM, X.509 Certificate PEM, PKCS#8 PEM, JWK, JWKS)
    if (trimmedKey.startsWith("{")) {
      let parsed: unknown
      try {
        parsed = JSON.parse(trimmedKey)
      } catch (error) {
        return keyFail(
          "invalidKeyMaterial",
          `Invalid JWK/JWKS JSON: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
      if (!isPlainObject(parsed)) {
        return keyFail("invalidKeyMaterial", "JWK/JWKS must be a JSON object")
      }

      let targetJwk: Record<string, unknown> | null = null
      if ("keys" in parsed) {
        keySourceKind = "jwks"
        if (!Array.isArray(parsed.keys) || parsed.keys.length === 0) {
          return keyFail("invalidKeyMaterial", "JWKS keys array is empty", "jwks")
        }
        const tokenKid = typeof header.kid === "string" && header.kid ? header.kid : null
        const validEntries = parsed.keys.filter(isPlainObject)

        if (tokenKid) {
          const matchedByKid = validEntries.filter((entry) => entry.kid === tokenKid)
          if (matchedByKid.length === 0) {
            return keyFail(
              "jwksKidNotFound",
              `No key in JWKS matched JWT header kid "${tokenKid}".`,
              "jwks",
            )
          }
          for (const candidate of matchedByKid) {
            try {
              validateAsymmetricJwkStructure(candidate)
              checkJwkCompatibleWithSpec(candidate, spec)
              targetJwk = candidate
              matchedKid = tokenKid
              break
            } catch {
              continue
            }
          }
          if (!targetJwk) {
            return keyFail(
              "keyAlgorithmMismatch",
              `JWKS key with kid "${tokenKid}" is incompatible with ${spec.alg}.`,
              "jwks",
            )
          }
        } else {
          for (const candidate of validEntries) {
            try {
              validateAsymmetricJwkStructure(candidate)
              checkJwkCompatibleWithSpec(candidate, spec)
              targetJwk = candidate
              matchedKid = typeof candidate.kid === "string" ? candidate.kid : null
              break
            } catch {
              continue
            }
          }
          if (!targetJwk) {
            return keyFail(
              "jwksNoMatchingKey",
              `No key in JWKS is compatible with ${spec.alg}.`,
              "jwks",
            )
          }
        }
      } else {
        keySourceKind = "jwk"
        targetJwk = parsed
        matchedKid = typeof parsed.kid === "string" ? parsed.kid : null
      }

      try {
        validateAsymmetricJwkStructure(targetJwk)
        checkJwkCompatibleWithSpec(targetJwk, spec)
        jwkThumbprint = await computeJwkThumbprint(targetJwk, cryptoOverride)
        const cleanPub = cleanJwkForWebCryptoImport(targetJwk)
        for (const field of PRIVATE_JWK_FIELDS) {
          delete (cleanPub as Record<string, unknown>)[field]
        }
        verifyKey = await subtle.importKey(
          "jwk",
          cleanPub,
          getImportAlgorithmForSpec(spec),
          false,
          ["verify"],
        )
      } catch (error) {
        if (error instanceof JwtCertStudioError) {
          if (error.code === "ed25519Unsupported") {
            return keyFail("ed25519Unsupported", error.message, keySourceKind)
          }
          if (
            error.code === "keyAlgorithmMismatch" ||
            error.code === "algorithmKeyConfusion"
          ) {
            return keyFail(error.code, error.message, keySourceKind)
          }
          return keyFail("invalidKeyMaterial", error.message, keySourceKind)
        }
        if (spec.family === "eddsa" || isEd25519RuntimeUnsupportedError(error)) {
          return keyFail(
            "ed25519Unsupported",
            "Web Crypto Ed25519 is not supported in this browser/runtime",
            keySourceKind,
          )
        }
        return keyFail(
          "invalidKeyMaterial",
          error instanceof Error ? error.message : "Failed to import JWK",
          keySourceKind,
        )
      }
    } else {
      let blocks: ParsedPemBlock[]
      try {
        blocks = extractPemBlocksStrict(trimmedKey)
      } catch (error) {
        return keyFail(
          "invalidKeyMaterial",
          error instanceof Error ? error.message : "Invalid PEM block",
        )
      }
      if (blocks.length === 0) {
        return keyFail(
          "invalidKeyMaterial",
          `Algorithm ${spec.alg} requires SPKI PUBLIC KEY PEM, X.509 CERTIFICATE PEM, JWK, or JWKS`,
        )
      }

      const block = blocks[0]
      if (block.encrypted) {
        return keyFail("invalidKeyMaterial", "Encrypted PEM blocks cannot be imported")
      }

      try {
        let spkiBytes: ArrayBuffer
        let importedMeta: {
          kty: "RSA" | "EC" | "OKP"
          crv?: string
          rsaMode?: "any" | "pss"
        }

        if (block.label === "CERTIFICATE") {
          keySourceKind = "x509-cert"
          const x509 = await loadX509(cryptoOverride)
          const cert = new x509.X509Certificate(block.pem)
          const evalMs = nowSeconds * 1000
          const isCertExpired =
            evalMs < cert.notBefore.getTime() || evalMs > cert.notAfter.getTime()
          if (isCertExpired) {
            extraDiagnostics.push("certificateExpiredWarning")
          }
          certificateSummary = {
            subject: cert.subject,
            issuer: cert.issuer,
            serialNumber: cert.serialNumber,
            notBefore: cert.notBefore.toISOString(),
            notAfter: cert.notAfter.toISOString(),
            isExpiredAtEvalTime: isCertExpired,
            fingerprintSha256: await computeSha256Fingerprint(
              cert.rawData,
              cryptoOverride,
            ),
          }
          const converted = await importSpkiPublicKeyForConversion(
            cert.publicKey.rawData,
            cryptoOverride,
          )
          spkiBytes = converted.spkiBytes
          importedMeta = converted
        } else if (block.label === "PUBLIC KEY") {
          keySourceKind = "spki-pem"
          const converted = await importSpkiPublicKeyForConversion(
            block.pem,
            cryptoOverride,
          )
          spkiBytes = converted.spkiBytes
          importedMeta = converted
        } else if (
          block.label === "CERTIFICATE REQUEST" ||
          block.label === "NEW CERTIFICATE REQUEST"
        ) {
          keySourceKind = "csr-pem"
          const x509 = await loadX509(cryptoOverride)
          const csr = new x509.Pkcs10CertificateRequest(block.pem)
          const converted = await importSpkiPublicKeyForConversion(
            csr.publicKey.rawData,
            cryptoOverride,
          )
          spkiBytes = converted.spkiBytes
          importedMeta = converted
        } else if (block.label === "PRIVATE KEY") {
          keySourceKind = "pkcs8-pem"
          const converted = await convertKeyMaterial(block.pem, {}, cryptoOverride)
          if (!converted.spkiPem) {
            return keyFail("invalidKeyMaterial", "Unable to extract public key from PKCS#8 PEM", "pkcs8-pem")
          }
          const spkiBlock = extractPemBlocksStrict(converted.spkiPem)[0]
          spkiBytes = toArrayBuffer(spkiBlock.bytes)
          importedMeta = {
            kty: converted.kty as "RSA" | "EC" | "OKP",
            crv: converted.crv,
            rsaMode: converted.algorithmLabel.includes("RSA-PSS") && !converted.algorithmLabel.includes("PKCS1") ? "pss" : "any",
          }
        } else {
          return keyFail(
            "invalidKeyMaterial",
            `Unsupported PEM label "${block.label}" for JWT verification`,
          )
        }

        if ((spec.family === "rsa-pkcs1" || spec.family === "rsa-pss") && importedMeta.kty !== "RSA") {
          return keyFail(
            "keyAlgorithmMismatch",
            `Algorithm ${spec.alg} requires RSA key, got ${importedMeta.kty}`,
            keySourceKind,
            certificateSummary,
          )
        }
        if (spec.family === "rsa-pkcs1" && importedMeta.rsaMode === "pss") {
          return keyFail(
            "keyAlgorithmMismatch",
            `RSA-PSS restricted key cannot verify ${spec.alg}`,
            keySourceKind,
            certificateSummary,
          )
        }
        if (
          spec.family === "ecdsa" &&
          (importedMeta.kty !== "EC" || importedMeta.crv !== spec.namedCurve)
        ) {
          return keyFail(
            "keyAlgorithmMismatch",
            `Algorithm ${spec.alg} requires EC ${spec.namedCurve}, got ${importedMeta.kty}/${String(
              importedMeta.crv,
            )}`,
            keySourceKind,
            certificateSummary,
          )
        }
        if (
          spec.family === "eddsa" &&
          (importedMeta.kty !== "OKP" || importedMeta.crv !== "Ed25519")
        ) {
          return keyFail(
            "keyAlgorithmMismatch",
            `Algorithm EdDSA requires Ed25519 key, got ${importedMeta.kty}`,
            keySourceKind,
            certificateSummary,
          )
        }

        verifyKey = await subtle.importKey(
          "spki",
          spkiBytes,
          getImportAlgorithmForSpec(spec),
          true,
          ["verify"],
        )
        const exportedJwk = await subtle.exportKey("jwk", verifyKey)
        jwkThumbprint = await computeJwkThumbprint(
          exportedJwk as Record<string, unknown>,
          cryptoOverride,
        )
      } catch (error) {
        if (error instanceof JwtCertStudioError && error.code === "ed25519Unsupported") {
          return keyFail("ed25519Unsupported", error.message, keySourceKind, certificateSummary)
        }
        if (spec.family === "eddsa" || isEd25519RuntimeUnsupportedError(error)) {
          return keyFail(
            "ed25519Unsupported",
            "Web Crypto Ed25519 is not supported in this browser/runtime",
            keySourceKind,
            certificateSummary,
          )
        }
        return keyFail(
          "invalidKeyMaterial",
          error instanceof Error ? error.message : "Failed to parse verification key",
          keySourceKind,
          certificateSummary,
        )
      }
    }
  }

  if (
    spec.rawSignatureLength !== undefined &&
    signatureBytes.byteLength !== spec.rawSignatureLength
  ) {
    return {
      parseable: true,
      header,
      payload,
      signatureB64Url: signatureB64,
      algorithm: spec.alg,
      signatureValid: false,
      claimsValid: claimsEval.claimsValid,
      overallValid: false,
      status: "signature-invalid",
      keySourceKind,
      matchedKid,
      jwkThumbprint,
      certificateSummary,
      checks: claimsEval.checks,
      diagnostics: ["signatureInvalid", ...extraDiagnostics, ...claimsEval.diagnostics],
      errorDetail: `Expected ${spec.rawSignatureLength}-byte raw ECDSA signature for ${spec.alg}, got ${signatureBytes.byteLength} bytes.`,
    }
  }

  const signingInputBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`)
  let signatureValid = false
  try {
    signatureValid = await subtle.verify(
      getSignVerifyAlgorithm(spec),
      verifyKey!,
      toArrayBuffer(signatureBytes),
      toArrayBuffer(signingInputBytes),
    )
  } catch (error) {
    if (spec.family === "eddsa" || isEd25519RuntimeUnsupportedError(error)) {
      return keyFail(
        "ed25519Unsupported",
        "Web Crypto Ed25519 is not supported in this browser/runtime",
        keySourceKind,
        certificateSummary,
      )
    }
    signatureValid = false
  }

  const overallValid = signatureValid && claimsEval.claimsValid
  const status: VerifyJwtResult["status"] = !signatureValid
    ? "signature-invalid"
    : claimsEval.claimsValid
      ? "valid"
      : "claims-invalid"

  return {
    parseable: true,
    header,
    payload,
    signatureB64Url: signatureB64,
    algorithm: spec.alg,
    signatureValid,
    claimsValid: claimsEval.claimsValid,
    overallValid,
    status,
    keySourceKind,
    matchedKid,
    jwkThumbprint,
    certificateSummary,
    checks: claimsEval.checks,
    diagnostics: [
      signatureValid ? "signatureValid" : "signatureInvalid",
      ...extraDiagnostics,
      ...claimsEval.diagnostics,
    ],
  }
}

export async function executeJwtCertStudioWorkerRequest(
  request: JwtCertStudioWorkerRequest,
): Promise<JwtCertStudioWorkerResponse> {
  try {
    switch (request.action) {
      case "probe-ed25519":
        return { action: "probe-ed25519", result: await probeEd25519Support() }
      case "generate-keypair":
        return {
          action: "generate-keypair",
          result: await generateKeypairBundle(request.payload.algorithm, {
            rsaJwkAlg: request.payload.rsaJwkAlg,
          }),
        }
      case "convert-key":
        return {
          action: "convert-key",
          result: await convertKeyMaterial(request.payload.input, {
            keyIndex: request.payload.keyIndex,
          }),
        }
      case "generate-x509":
        return {
          action: "generate-x509",
          result: await generateX509Artifacts(request.payload),
        }
      case "sign-jwt":
        return {
          action: "sign-jwt",
          result: await signJwt(request.payload),
        }
      case "verify-jwt":
        return {
          action: "verify-jwt",
          result: await verifyJwt(request.payload),
        }
    }
  } catch (error) {
    if (error instanceof JwtCertStudioError) {
      const encoded = error.detail
        ? `[${error.code}] ${error.message} :: ${error.detail}`
        : `[${error.code}] ${error.message}`
      throw new Error(encoded)
    }
    throw error
  }
}

export function parseJwtCertStudioWorkerError(error: unknown): JwtCertStudioError | Error {
  if (error instanceof JwtCertStudioError) return error
  if (error instanceof DOMException && error.name === "AbortError") {
    return new JwtCertStudioError("cancelled", "Operation cancelled")
  }
  if (error instanceof Error) {
    const match = error.message.match(/^\[([a-zA-Z0-9_]+)\]\s*(.*)$/)
    if (match) {
      const code = match[1] as JwtCertStudioErrorCode
      const rest = match[2]
      const sepIndex = rest.indexOf(" :: ")
      if (sepIndex !== -1) {
        return new JwtCertStudioError(
          code,
          rest.slice(0, sepIndex),
          rest.slice(sepIndex + 4),
        )
      }
      return new JwtCertStudioError(code, rest)
    }
    return error
  }
  return new Error(String(error))
}
