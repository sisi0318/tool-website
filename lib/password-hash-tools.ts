import { hkdf } from "@noble/hashes/hkdf.js"
import { sha256, sha512 } from "@noble/hashes/sha2.js"
import { bytesToBase64, bytesToHex, hexToBytes } from "./binary"

export type PasswordHashAlgorithm =
  | "argon2id"
  | "argon2i"
  | "argon2d"
  | "bcrypt"
  | "scrypt"
  | "pbkdf2-sha256"
  | "pbkdf2-sha512"
  | "hkdf-sha256"
  | "hkdf-sha512"

export type BcryptVariant = "2b" | "2a"

export type ByteInputEncoding = "utf8" | "hex" | "base64"

export type PasswordHashErrorCode =
  | "emptyPassword"
  | "passwordTooLong"
  | "bcryptPasswordTooLong"
  | "bcryptPasswordContainsNull"
  | "invalidEncoding"
  | "invalidSaltLength"
  | "invalidParameter"
  | "memoryLimitExceeded"
  | "unsupportedHashFormat"
  | "unsupportedVersion"
  | "unsafeVerifyParameters"
  | "cancelled"
  | "timeout"

export class PasswordHashError extends Error {
  readonly code: PasswordHashErrorCode

  constructor(code: PasswordHashErrorCode, message: string) {
    super(message)
    this.name = "PasswordHashError"
    this.code = code
  }
}

/**
 * 浏览器端防御性资源预算上限，防止极端参数耗尽标签页内存（OOM）或无限占用 CPU。
 */
export const PASSWORD_HASH_LIMITS = {
  maxPasswordBytes: 1024,
  bcryptMaxPasswordBytes: 72,
  saltMaxBytes: 128,
  argon2MinSaltBytes: 8,
  argon2MinMemoryKiB: 8,
  /** 256 MiB 上限 */
  argon2MaxMemoryKiB: 262_144,
  argon2MinIterations: 1,
  argon2MaxIterations: 32,
  argon2MinParallelism: 1,
  argon2MaxParallelism: 16,
  argon2MinHashBytes: 4,
  argon2MaxHashBytes: 128,
  bcryptSaltBytes: 16,
  bcryptMinCost: 4,
  bcryptMaxCost: 16,
  scryptMinCost: 2,
  /** 2^17 = 131072 */
  scryptMaxCost: 131_072,
  scryptMinBlockSize: 1,
  scryptMaxBlockSize: 32,
  scryptMinParallelism: 1,
  scryptMaxParallelism: 16,
  /** 256 MiB (128 * N * r) */
  scryptMaxMemoryBytes: 256 * 1024 * 1024,
  /** N * r * p <= 2^22 */
  scryptMaxWorkProduct: 4_194_304,
  scryptMinHashBytes: 4,
  scryptMaxHashBytes: 128,
  pbkdf2MinIterations: 1,
  pbkdf2MaxIterations: 5_000_000,
  pbkdf2MinHashBytes: 4,
  pbkdf2MaxHashBytes: 128,
  hkdfMinHashBytes: 1,
  hkdfMaxHashBytes: 256,
  hkdfMaxInfoBytes: 256,
  defaultTimeoutMs: 30_000,
} as const

export interface PasswordHashPreset {
  id: string
  algorithm: PasswordHashAlgorithm
  labelKey: string
  memorySize?: number
  iterations?: number
  parallelism?: number
  costFactor?: number
  blockSize?: number
  bcryptVariant?: BcryptVariant
  hashLength?: number
}

export const PASSWORD_HASH_PRESETS: readonly PasswordHashPreset[] = [
  // Argon2 OWASP 推荐预设
  {
    id: "argon2-owasp-19m",
    algorithm: "argon2id",
    labelKey: "presetArgon2Owasp19m",
    memorySize: 19_456,
    iterations: 2,
    parallelism: 1,
    hashLength: 32,
  },
  {
    id: "argon2-owasp-46m",
    algorithm: "argon2id",
    labelKey: "presetArgon2Owasp46m",
    memorySize: 47_104,
    iterations: 1,
    parallelism: 1,
    hashLength: 32,
  },
  {
    id: "argon2-owasp-12m",
    algorithm: "argon2id",
    labelKey: "presetArgon2Owasp12m",
    memorySize: 12_288,
    iterations: 3,
    parallelism: 1,
    hashLength: 32,
  },
  {
    id: "argon2-high-64m",
    algorithm: "argon2id",
    labelKey: "presetArgon2High64m",
    memorySize: 65_536,
    iterations: 3,
    parallelism: 4,
    hashLength: 32,
  },
  // Bcrypt 预设
  {
    id: "bcrypt-owasp-10",
    algorithm: "bcrypt",
    labelKey: "presetBcrypt10",
    costFactor: 10,
    bcryptVariant: "2b",
  },
  {
    id: "bcrypt-recommended-12",
    algorithm: "bcrypt",
    labelKey: "presetBcrypt12",
    costFactor: 12,
    bcryptVariant: "2b",
  },
  {
    id: "bcrypt-high-14",
    algorithm: "bcrypt",
    labelKey: "presetBcrypt14",
    costFactor: 14,
    bcryptVariant: "2b",
  },
  // Scrypt 预设
  {
    id: "scrypt-interactive-16m",
    algorithm: "scrypt",
    labelKey: "presetScrypt16m",
    costFactor: 16_384,
    blockSize: 8,
    parallelism: 1,
    hashLength: 32,
  },
  {
    id: "scrypt-balanced-64m",
    algorithm: "scrypt",
    labelKey: "presetScrypt64m",
    costFactor: 65_536,
    blockSize: 8,
    parallelism: 1,
    hashLength: 32,
  },
  {
    id: "scrypt-owasp-128m",
    algorithm: "scrypt",
    labelKey: "presetScrypt128m",
    costFactor: 131_072,
    blockSize: 8,
    parallelism: 1,
    hashLength: 32,
  },
  // PBKDF2 预设
  {
    id: "pbkdf2-sha256-owasp",
    algorithm: "pbkdf2-sha256",
    labelKey: "presetPbkdf2Sha256Owasp",
    iterations: 600_000,
    hashLength: 32,
  },
  {
    id: "pbkdf2-sha256-fips",
    algorithm: "pbkdf2-sha256",
    labelKey: "presetPbkdf2Sha256Fips",
    iterations: 310_000,
    hashLength: 32,
  },
  {
    id: "pbkdf2-sha512-owasp",
    algorithm: "pbkdf2-sha512",
    labelKey: "presetPbkdf2Sha512Owasp",
    iterations: 210_000,
    hashLength: 64,
  },
  {
    id: "pbkdf2-sha512-high",
    algorithm: "pbkdf2-sha512",
    labelKey: "presetPbkdf2Sha512High",
    iterations: 500_000,
    hashLength: 64,
  },
  // HKDF 预设
  {
    id: "hkdf-256",
    algorithm: "hkdf-sha256",
    labelKey: "presetHkdf32",
    hashLength: 32,
  },
  {
    id: "hkdf-128",
    algorithm: "hkdf-sha256",
    labelKey: "presetHkdf16",
    hashLength: 16,
  },
  {
    id: "hkdf-512",
    algorithm: "hkdf-sha512",
    labelKey: "presetHkdf64",
    hashLength: 64,
  },
]

export interface DerivePasswordHashRequest {
  algorithm: PasswordHashAlgorithm
  password: string
  passwordEncoding?: ByteInputEncoding
  salt: string
  saltEncoding: ByteInputEncoding
  /** Argon2 内存成本（KiB） */
  memorySize?: number
  /** Argon2 时间成本 t / PBKDF2 迭代次数 */
  iterations?: number
  /** Argon2 / Scrypt 并行度 p */
  parallelism?: number
  /** Bcrypt cost (4..16) 或 Scrypt N (2 的幂) */
  costFactor?: number
  /** Scrypt 块大小 r */
  blockSize?: number
  /** Bcrypt 版本前缀 */
  bcryptVariant?: BcryptVariant
  /** 输出密钥字节数（Bcrypt 固定输出除外） */
  hashLength?: number
  /** HKDF 可选上下文 info */
  info?: string
  infoEncoding?: ByteInputEncoding
}

export interface DerivePasswordHashResult {
  algorithm: PasswordHashAlgorithm
  encoded: string
  derivedKeyHex: string
  derivedKeyBase64: string
  saltHex: string
  saltBase64: string
  saltBytesLength: number
  hashBytesLength: number
  memoryKiB?: number
  elapsedMs: number
}

export interface ParsedPasswordHash {
  format: "phc" | "mcf-bcrypt" | "mcf-passlib"
  algorithm: PasswordHashAlgorithm
  algorithmLabel: string
  version?: number
  variant?: string
  parameters: {
    memoryKiB?: number
    iterations?: number
    parallelism?: number
    costFactor?: number
    rounds?: number
    blockSize?: number
    hashLength: number
    infoHex?: string
    infoUtf8?: string
  }
  salt: {
    raw: string
    hex: string
    base64: string
    byteLength: number
  }
  hash: {
    raw: string
    hex: string
    base64: string
    byteLength: number
  }
  withinSafetyLimits: boolean
  safetyIssue?: "memoryLimitExceeded" | "unsafeVerifyParameters"
}

export interface VerifyPasswordHashRequest {
  password: string
  passwordEncoding?: ByteInputEncoding
  encoded: string
}

export interface VerifyPasswordHashResult {
  matched: boolean
  elapsedMs: number
  parsed: ParsedPasswordHash
}

export type PasswordHashWorkerRequest =
  | { action: "derive"; payload: DerivePasswordHashRequest }
  | { action: "verify"; payload: VerifyPasswordHashRequest }

export type PasswordHashWorkerResponse =
  | { action: "derive"; result: DerivePasswordHashResult }
  | { action: "verify"; result: VerifyPasswordHashResult }

const BCRYPT_ALPHABET = "./ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"

export function bytesToBase64NoPad(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/=+$/, "")
}

export function base64StrictToBytes(value: string): Uint8Array {
  const normalized = value.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/")
  if (normalized.length === 0) return new Uint8Array(0)

  const padMatch = normalized.match(/=+$/)
  const padLength = padMatch ? padMatch[0].length : 0
  if (padLength > 2 || (padLength > 0 && normalized.length % 4 !== 0)) {
    throw new PasswordHashError("invalidEncoding", "Invalid Base64 padding")
  }

  const stripped = padLength > 0 ? normalized.slice(0, -padLength) : normalized
  if (stripped.length === 0 || !/^[A-Za-z0-9+/]+$/.test(stripped) || stripped.length % 4 === 1) {
    throw new PasswordHashError("invalidEncoding", "Invalid Base64 input")
  }
  const padded = stripped + "=".repeat((4 - (stripped.length % 4)) % 4)
  try {
    const binary = atob(padded)
    return Uint8Array.from(binary, (char) => char.charCodeAt(0))
  } catch {
    throw new PasswordHashError("invalidEncoding", "Invalid Base64 input")
  }
}

export function decodeInputBytes(value: string, encoding: ByteInputEncoding): Uint8Array {
  if (encoding === "utf8") {
    return new TextEncoder().encode(value)
  }
  if (encoding === "hex") {
    try {
      return hexToBytes(value)
    } catch {
      throw new PasswordHashError("invalidEncoding", "Invalid hexadecimal input")
    }
  }
  return base64StrictToBytes(value)
}

export function generateRandomSaltBytes(byteLength = 16): Uint8Array {
  if (!Number.isInteger(byteLength) || byteLength < 1 || byteLength > PASSWORD_HASH_LIMITS.saltMaxBytes) {
    throw new PasswordHashError("invalidSaltLength", "Invalid random salt length")
  }
  const salt = new Uint8Array(byteLength)
  crypto.getRandomValues(salt)
  return salt
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index += 1) {
    diff |= a[index] ^ b[index]
  }
  return diff === 0
}

export function decodeBcrypt64(encoded: string, maxBytes: number): Uint8Array {
  const out = new Uint8Array(maxBytes)
  let bitBuffer = 0
  let bits = 0
  let outIndex = 0

  for (let index = 0; index < encoded.length; index += 1) {
    const value = BCRYPT_ALPHABET.indexOf(encoded[index])
    if (value < 0) {
      throw new PasswordHashError("unsupportedHashFormat", "Invalid Bcrypt Radix-64 character")
    }
    bitBuffer = (bitBuffer << 6) | value
    bits += 6
    if (bits >= 8 && outIndex < maxBytes) {
      bits -= 8
      out[outIndex] = (bitBuffer >> bits) & 0xff
      outIndex += 1
    }
  }

  return out.subarray(0, outIndex)
}

function isPowerOfTwo(value: number): boolean {
  return Number.isInteger(value) && value >= 2 && (value & (value - 1)) === 0
}

function isArgon2Algorithm(
  algorithm: PasswordHashAlgorithm,
): algorithm is "argon2id" | "argon2i" | "argon2d" {
  return algorithm === "argon2id" || algorithm === "argon2i" || algorithm === "argon2d"
}

function getAlgorithmDisplayLabel(algorithm: PasswordHashAlgorithm, variant?: string): string {
  switch (algorithm) {
    case "argon2id":
      return "Argon2id"
    case "argon2i":
      return "Argon2i"
    case "argon2d":
      return "Argon2d"
    case "bcrypt":
      return variant ? `Bcrypt ($${variant}$)` : "Bcrypt"
    case "scrypt":
      return "Scrypt"
    case "pbkdf2-sha256":
      return "PBKDF2-HMAC-SHA256"
    case "pbkdf2-sha512":
      return "PBKDF2-HMAC-SHA512"
    case "hkdf-sha256":
      return "HKDF-SHA256"
    case "hkdf-sha512":
      return "HKDF-SHA512"
  }
}

async function computePbkdf2Bytes(
  hash: "SHA-256" | "SHA-512",
  passwordBytes: Uint8Array,
  saltBytes: Uint8Array,
  iterations: number,
  hashLength: number,
): Promise<Uint8Array> {
  if (globalThis.crypto?.subtle && passwordBytes.length > 0 && saltBytes.length > 0) {
    try {
      const keyMaterial = await globalThis.crypto.subtle.importKey(
        "raw",
        new Uint8Array(passwordBytes),
        "PBKDF2",
        false,
        ["deriveBits"],
      )
      const bits = await globalThis.crypto.subtle.deriveBits(
        {
          name: "PBKDF2",
          hash,
          salt: new Uint8Array(saltBytes),
          iterations,
        },
        keyMaterial,
        hashLength * 8,
      )
      return new Uint8Array(bits)
    } catch {
      // 若特定运行时的 WebCrypto 拒绝某些边界长度，平滑回退到 WASM 实现
    }
  }

  const wasm = await import("hash-wasm")
  return wasm.pbkdf2({
    password: passwordBytes,
    salt: saltBytes,
    iterations,
    hashLength,
    hashFunction: hash === "SHA-256" ? wasm.createSHA256() : wasm.createSHA512(),
    outputType: "binary",
  })
}

function computeHkdfBytes(
  hash: "SHA-256" | "SHA-512",
  ikmBytes: Uint8Array,
  saltBytes: Uint8Array,
  infoBytes: Uint8Array,
  hashLength: number,
): Uint8Array {
  const hashFn = hash === "SHA-256" ? sha256 : sha512
  return hkdf(
    hashFn,
    ikmBytes,
    saltBytes.length > 0 ? saltBytes : undefined,
    infoBytes.length > 0 ? infoBytes : undefined,
    hashLength,
  )
}

function validatePasswordBytes(passwordBytes: Uint8Array, algorithm: PasswordHashAlgorithm): void {
  if (passwordBytes.length < 1) {
    throw new PasswordHashError("emptyPassword", "Password must not be empty")
  }
  if (algorithm === "bcrypt") {
    if (passwordBytes.includes(0)) {
      throw new PasswordHashError(
        "bcryptPasswordContainsNull",
        "Bcrypt password must not contain NUL (0x00) bytes",
      )
    }
    if (passwordBytes.length > PASSWORD_HASH_LIMITS.bcryptMaxPasswordBytes) {
      throw new PasswordHashError(
        "bcryptPasswordTooLong",
        `Bcrypt password must be at most ${PASSWORD_HASH_LIMITS.bcryptMaxPasswordBytes} UTF-8 bytes`,
      )
    }
  }
  if (passwordBytes.length > PASSWORD_HASH_LIMITS.maxPasswordBytes) {
    throw new PasswordHashError(
      "passwordTooLong",
      `Password exceeds ${PASSWORD_HASH_LIMITS.maxPasswordBytes} bytes`,
    )
  }
}

function validateHashBytesRange(hashLength: number, min: number, max: number): void {
  if (!Number.isInteger(hashLength) || hashLength < min || hashLength > max) {
    throw new PasswordHashError(
      "invalidParameter",
      `Output key length must be an integer between ${min} and ${max} bytes`,
    )
  }
}

export async function derivePasswordHash(
  request: DerivePasswordHashRequest,
): Promise<DerivePasswordHashResult> {
  const passwordBytes = decodeInputBytes(request.password, request.passwordEncoding ?? "utf8")
  validatePasswordBytes(passwordBytes, request.algorithm)

  const saltBytes = decodeInputBytes(request.salt, request.saltEncoding)
  if (saltBytes.length > PASSWORD_HASH_LIMITS.saltMaxBytes) {
    throw new PasswordHashError(
      "invalidSaltLength",
      `Salt must be at most ${PASSWORD_HASH_LIMITS.saltMaxBytes} bytes`,
    )
  }

  const startedAt = performance.now()

  if (isArgon2Algorithm(request.algorithm)) {
    if (saltBytes.length < PASSWORD_HASH_LIMITS.argon2MinSaltBytes) {
      throw new PasswordHashError(
        "invalidSaltLength",
        `Argon2 salt must be at least ${PASSWORD_HASH_LIMITS.argon2MinSaltBytes} bytes`,
      )
    }

    const memorySize = request.memorySize ?? 19_456
    const iterations = request.iterations ?? 2
    const parallelism = request.parallelism ?? 1
    const hashLength = request.hashLength ?? 32

    if (
      !Number.isInteger(parallelism) ||
      parallelism < PASSWORD_HASH_LIMITS.argon2MinParallelism ||
      parallelism > PASSWORD_HASH_LIMITS.argon2MaxParallelism
    ) {
      throw new PasswordHashError("invalidParameter", "Invalid Argon2 parallelism parameter")
    }
    if (
      !Number.isInteger(iterations) ||
      iterations < PASSWORD_HASH_LIMITS.argon2MinIterations ||
      iterations > PASSWORD_HASH_LIMITS.argon2MaxIterations
    ) {
      throw new PasswordHashError("invalidParameter", "Invalid Argon2 iterations parameter")
    }
    if (!Number.isInteger(memorySize) || memorySize < Math.max(PASSWORD_HASH_LIMITS.argon2MinMemoryKiB, 8 * parallelism)) {
      throw new PasswordHashError("invalidParameter", "Argon2 memory must be at least 8 * parallelism KiB")
    }
    if (memorySize > PASSWORD_HASH_LIMITS.argon2MaxMemoryKiB) {
      throw new PasswordHashError(
        "memoryLimitExceeded",
        `Argon2 memory exceeds ${PASSWORD_HASH_LIMITS.argon2MaxMemoryKiB} KiB limit`,
      )
    }
    validateHashBytesRange(
      hashLength,
      PASSWORD_HASH_LIMITS.argon2MinHashBytes,
      PASSWORD_HASH_LIMITS.argon2MaxHashBytes,
    )

    const wasm = await import("hash-wasm")
    const fn =
      request.algorithm === "argon2id"
        ? wasm.argon2id
        : request.algorithm === "argon2i"
          ? wasm.argon2i
          : wasm.argon2d
    const rawBytes = await fn({
      password: passwordBytes,
      salt: saltBytes,
      memorySize,
      iterations,
      parallelism,
      hashLength,
      outputType: "binary",
    })
    const elapsedMs = Math.max(0, Number((performance.now() - startedAt).toFixed(2)))
    const encoded = `$${request.algorithm}$v=19$m=${memorySize},t=${iterations},p=${parallelism}$${bytesToBase64NoPad(saltBytes)}$${bytesToBase64NoPad(rawBytes)}`

    return {
      algorithm: request.algorithm,
      encoded,
      derivedKeyHex: bytesToHex(rawBytes),
      derivedKeyBase64: bytesToBase64(rawBytes),
      saltHex: bytesToHex(saltBytes),
      saltBase64: bytesToBase64(saltBytes),
      saltBytesLength: saltBytes.length,
      hashBytesLength: rawBytes.length,
      memoryKiB: memorySize,
      elapsedMs,
    }
  }

  if (request.algorithm === "bcrypt") {
    if (saltBytes.length !== PASSWORD_HASH_LIMITS.bcryptSaltBytes) {
      throw new PasswordHashError(
        "invalidSaltLength",
        `Bcrypt requires an exact ${PASSWORD_HASH_LIMITS.bcryptSaltBytes}-byte salt`,
      )
    }
    const costFactor = request.costFactor ?? 12
    const variant: BcryptVariant = request.bcryptVariant ?? "2b"
    if (variant !== "2a" && variant !== "2b") {
      throw new PasswordHashError("invalidParameter", "Invalid Bcrypt variant")
    }
    if (
      !Number.isInteger(costFactor) ||
      costFactor < PASSWORD_HASH_LIMITS.bcryptMinCost ||
      costFactor > PASSWORD_HASH_LIMITS.bcryptMaxCost
    ) {
      throw new PasswordHashError(
        "invalidParameter",
        `Bcrypt cost factor must be an integer between ${PASSWORD_HASH_LIMITS.bcryptMinCost} and ${PASSWORD_HASH_LIMITS.bcryptMaxCost}`,
      )
    }

    const wasm = await import("hash-wasm")
    const rawEncoded = await wasm.bcrypt({
      password: passwordBytes,
      salt: saltBytes,
      costFactor,
      outputType: "encoded",
    })
    const elapsedMs = Math.max(0, Number((performance.now() - startedAt).toFixed(2)))
    const encoded = variant === "2b" ? rawEncoded.replace(/^\$2a\$/, "$2b$") : rawEncoded
    const rawBytes = decodeBcrypt64(encoded.slice(29), 23)

    return {
      algorithm: "bcrypt",
      encoded,
      derivedKeyHex: bytesToHex(rawBytes),
      derivedKeyBase64: bytesToBase64(rawBytes),
      saltHex: bytesToHex(saltBytes),
      saltBase64: bytesToBase64(saltBytes),
      saltBytesLength: saltBytes.length,
      hashBytesLength: rawBytes.length,
      elapsedMs,
    }
  }

  if (request.algorithm === "scrypt") {
    if (saltBytes.length < 1) {
      throw new PasswordHashError("invalidSaltLength", "Scrypt salt must be at least 1 byte")
    }
    const costFactor = request.costFactor ?? 65_536
    const blockSize = request.blockSize ?? 8
    const parallelism = request.parallelism ?? 1
    const hashLength = request.hashLength ?? 32

    if (
      !isPowerOfTwo(costFactor) ||
      costFactor < PASSWORD_HASH_LIMITS.scryptMinCost ||
      costFactor > PASSWORD_HASH_LIMITS.scryptMaxCost
    ) {
      throw new PasswordHashError(
        "invalidParameter",
        "Scrypt cost factor N must be a power of 2 within safe limits",
      )
    }
    if (
      !Number.isInteger(blockSize) ||
      blockSize < PASSWORD_HASH_LIMITS.scryptMinBlockSize ||
      blockSize > PASSWORD_HASH_LIMITS.scryptMaxBlockSize
    ) {
      throw new PasswordHashError("invalidParameter", "Invalid Scrypt block size r")
    }
    if (
      !Number.isInteger(parallelism) ||
      parallelism < PASSWORD_HASH_LIMITS.scryptMinParallelism ||
      parallelism > PASSWORD_HASH_LIMITS.scryptMaxParallelism
    ) {
      throw new PasswordHashError("invalidParameter", "Invalid Scrypt parallelism p")
    }
    const memoryBytes = 128 * costFactor * blockSize
    if (memoryBytes > PASSWORD_HASH_LIMITS.scryptMaxMemoryBytes) {
      throw new PasswordHashError(
        "memoryLimitExceeded",
        "Scrypt memory requirement (128 * N * r) exceeds 256 MiB limit",
      )
    }
    if (costFactor * blockSize * parallelism > PASSWORD_HASH_LIMITS.scryptMaxWorkProduct) {
      throw new PasswordHashError(
        "invalidParameter",
        "Scrypt combined work factor (N * r * p) exceeds safe browser limit",
      )
    }
    validateHashBytesRange(
      hashLength,
      PASSWORD_HASH_LIMITS.scryptMinHashBytes,
      PASSWORD_HASH_LIMITS.scryptMaxHashBytes,
    )

    const wasm = await import("hash-wasm")
    const rawBytes = await wasm.scrypt({
      password: passwordBytes,
      salt: saltBytes,
      costFactor,
      blockSize,
      parallelism,
      hashLength,
      outputType: "binary",
    })
    const elapsedMs = Math.max(0, Number((performance.now() - startedAt).toFixed(2)))
    const ln = Math.round(Math.log2(costFactor))
    const encoded = `$scrypt$ln=${ln},r=${blockSize},p=${parallelism}$${bytesToBase64NoPad(saltBytes)}$${bytesToBase64NoPad(rawBytes)}`

    return {
      algorithm: "scrypt",
      encoded,
      derivedKeyHex: bytesToHex(rawBytes),
      derivedKeyBase64: bytesToBase64(rawBytes),
      saltHex: bytesToHex(saltBytes),
      saltBase64: bytesToBase64(saltBytes),
      saltBytesLength: saltBytes.length,
      hashBytesLength: rawBytes.length,
      memoryKiB: Math.round(memoryBytes / 1024),
      elapsedMs,
    }
  }

  if (request.algorithm === "pbkdf2-sha256" || request.algorithm === "pbkdf2-sha512") {
    if (saltBytes.length < 1) {
      throw new PasswordHashError("invalidSaltLength", "PBKDF2 salt must be at least 1 byte")
    }
    const hashName = request.algorithm === "pbkdf2-sha256" ? "SHA-256" : "SHA-512"
    const iterations = request.iterations ?? (hashName === "SHA-256" ? 600_000 : 210_000)
    const hashLength = request.hashLength ?? (hashName === "SHA-256" ? 32 : 64)

    if (
      !Number.isInteger(iterations) ||
      iterations < PASSWORD_HASH_LIMITS.pbkdf2MinIterations ||
      iterations > PASSWORD_HASH_LIMITS.pbkdf2MaxIterations
    ) {
      throw new PasswordHashError("invalidParameter", "PBKDF2 iterations out of bounds")
    }
    validateHashBytesRange(
      hashLength,
      PASSWORD_HASH_LIMITS.pbkdf2MinHashBytes,
      PASSWORD_HASH_LIMITS.pbkdf2MaxHashBytes,
    )

    const rawBytes = await computePbkdf2Bytes(hashName, passwordBytes, saltBytes, iterations, hashLength)
    const elapsedMs = Math.max(0, Number((performance.now() - startedAt).toFixed(2)))
    const encoded = `$${request.algorithm}$i=${iterations}$${bytesToBase64NoPad(saltBytes)}$${bytesToBase64NoPad(rawBytes)}`

    return {
      algorithm: request.algorithm,
      encoded,
      derivedKeyHex: bytesToHex(rawBytes),
      derivedKeyBase64: bytesToBase64(rawBytes),
      saltHex: bytesToHex(saltBytes),
      saltBase64: bytesToBase64(saltBytes),
      saltBytesLength: saltBytes.length,
      hashBytesLength: rawBytes.length,
      elapsedMs,
    }
  }

  // HKDF-SHA256 / HKDF-SHA512
  const hashName = request.algorithm === "hkdf-sha256" ? "SHA-256" : "SHA-512"
  const hashLength = request.hashLength ?? 32
  const infoBytes = request.info
    ? decodeInputBytes(request.info, request.infoEncoding ?? "utf8")
    : new Uint8Array(0)

  if (infoBytes.length > PASSWORD_HASH_LIMITS.hkdfMaxInfoBytes) {
    throw new PasswordHashError(
      "invalidParameter",
      `HKDF info must be at most ${PASSWORD_HASH_LIMITS.hkdfMaxInfoBytes} bytes`,
    )
  }
  validateHashBytesRange(
    hashLength,
    PASSWORD_HASH_LIMITS.hkdfMinHashBytes,
    PASSWORD_HASH_LIMITS.hkdfMaxHashBytes,
  )

  const rawBytes = computeHkdfBytes(hashName, passwordBytes, saltBytes, infoBytes, hashLength)
  const elapsedMs = Math.max(0, Number((performance.now() - startedAt).toFixed(2)))
  const paramsSegment =
    infoBytes.length > 0
      ? `info=${bytesToBase64NoPad(infoBytes)},l=${hashLength}`
      : `l=${hashLength}`
  const encoded = `$${request.algorithm}$${paramsSegment}$${bytesToBase64NoPad(saltBytes)}$${bytesToBase64NoPad(rawBytes)}`

  return {
    algorithm: request.algorithm,
    encoded,
    derivedKeyHex: bytesToHex(rawBytes),
    derivedKeyBase64: bytesToBase64(rawBytes),
    saltHex: bytesToHex(saltBytes),
    saltBase64: bytesToBase64(saltBytes),
    saltBytesLength: saltBytes.length,
    hashBytesLength: rawBytes.length,
    elapsedMs,
  }
}

function parseKeyValuePairs(segment: string): Map<string, string> {
  const pairs = new Map<string, string>()
  for (const part of segment.split(",")) {
    const eqIndex = part.indexOf("=")
    if (eqIndex <= 0 || eqIndex === part.length - 1) {
      throw new PasswordHashError("unsupportedHashFormat", `Malformed parameter "${part}"`)
    }
    const key = part.slice(0, eqIndex)
    const value = part.slice(eqIndex + 1)
    if (pairs.has(key)) {
      throw new PasswordHashError("unsupportedHashFormat", `Duplicate parameter "${key}"`)
    }
    pairs.set(key, value)
  }
  return pairs
}

function parsePositiveInt(raw: string | undefined, name: string): number {
  if (!raw || !/^\d+$/.test(raw)) {
    throw new PasswordHashError("unsupportedHashFormat", `Missing or invalid "${name}" parameter`)
  }
  const num = Number(raw)
  if (!Number.isSafeInteger(num) || num < 1) {
    throw new PasswordHashError("unsupportedHashFormat", `Invalid integer for "${name}"`)
  }
  return num
}

/**
 * 解析标准编码哈希串（Argon2 PHC、Bcrypt $2a$/$2b$/$2y$、Scrypt PHC、PBKDF2 PHC/Passlib、HKDF PHC）。
 */
export function inspectPasswordHash(input: string): ParsedPasswordHash {
  const trimmed = input.trim()
  if (!trimmed) {
    throw new PasswordHashError("unsupportedHashFormat", "Hash string is empty")
  }

  // 1. Bcrypt ($2a$, $2b$, $2y$)
  const bcryptMatch = trimmed.match(/^\$(2[aby])\$([0-3][0-9])\$([./A-Za-z0-9]{22})([./A-Za-z0-9]{31})$/)
  if (bcryptMatch) {
    const [, variant, costRaw, rawSalt, rawHash] = bcryptMatch
    const costFactor = Number(costRaw)
    if (costFactor < 4 || costFactor > 31) {
      throw new PasswordHashError("unsupportedHashFormat", "Bcrypt cost factor must be between 04 and 31")
    }
    const saltBytes = decodeBcrypt64(rawSalt, 16)
    const hashBytes = decodeBcrypt64(rawHash, 23)
    const withinSafetyLimits = costFactor <= PASSWORD_HASH_LIMITS.bcryptMaxCost

    return {
      format: "mcf-bcrypt",
      algorithm: "bcrypt",
      algorithmLabel: getAlgorithmDisplayLabel("bcrypt", variant),
      variant,
      parameters: {
        costFactor,
        rounds: 2 ** costFactor,
        hashLength: hashBytes.length,
      },
      salt: {
        raw: rawSalt,
        hex: bytesToHex(saltBytes),
        base64: bytesToBase64(saltBytes),
        byteLength: saltBytes.length,
      },
      hash: {
        raw: rawHash,
        hex: bytesToHex(hashBytes),
        base64: bytesToBase64(hashBytes),
        byteLength: hashBytes.length,
      },
      withinSafetyLimits,
      safetyIssue: withinSafetyLimits ? undefined : "unsafeVerifyParameters",
    }
  }

  // 2. Argon2 PHC ($argon2id$ / $argon2i$ / $argon2d$)
  const argon2Match = trimmed.match(
    /^\$(argon2id|argon2i|argon2d)(?:\$v=(\d+))?\$([^$]+)\$([A-Za-z0-9+/=]+)\$([A-Za-z0-9+/=]+)$/,
  )
  if (argon2Match) {
    const [, algoRaw, versionRaw, paramSegment, rawSalt, rawHash] = argon2Match
    const algorithm = algoRaw as "argon2id" | "argon2i" | "argon2d"
    const version = versionRaw ? Number(versionRaw) : 19
    if (version !== 19 && version !== 16) {
      throw new PasswordHashError("unsupportedVersion", `Unsupported Argon2 version: ${version}`)
    }

    const params = parseKeyValuePairs(paramSegment)
    for (const key of params.keys()) {
      if (key !== "m" && key !== "t" && key !== "p") {
        throw new PasswordHashError("unsupportedHashFormat", `Unknown Argon2 parameter "${key}"`)
      }
    }
    const memoryKiB = parsePositiveInt(params.get("m"), "m")
    const iterations = parsePositiveInt(params.get("t"), "t")
    const parallelism = parsePositiveInt(params.get("p"), "p")
    if (memoryKiB < 8 * parallelism) {
      throw new PasswordHashError("unsupportedHashFormat", "Argon2 m must be >= 8 * p")
    }

    const saltBytes = base64StrictToBytes(rawSalt)
    const hashBytes = base64StrictToBytes(rawHash)
    if (saltBytes.length < PASSWORD_HASH_LIMITS.argon2MinSaltBytes || hashBytes.length < PASSWORD_HASH_LIMITS.argon2MinHashBytes) {
      throw new PasswordHashError("unsupportedHashFormat", "Invalid Argon2 salt or tag length")
    }

    const memoryOk = memoryKiB <= PASSWORD_HASH_LIMITS.argon2MaxMemoryKiB
    const otherOk =
      iterations <= PASSWORD_HASH_LIMITS.argon2MaxIterations &&
      parallelism <= PASSWORD_HASH_LIMITS.argon2MaxParallelism &&
      saltBytes.length <= PASSWORD_HASH_LIMITS.saltMaxBytes &&
      hashBytes.length <= PASSWORD_HASH_LIMITS.argon2MaxHashBytes
    const withinSafetyLimits = memoryOk && otherOk

    return {
      format: "phc",
      algorithm,
      algorithmLabel: getAlgorithmDisplayLabel(algorithm),
      version,
      parameters: {
        memoryKiB,
        iterations,
        parallelism,
        hashLength: hashBytes.length,
      },
      salt: {
        raw: rawSalt,
        hex: bytesToHex(saltBytes),
        base64: bytesToBase64(saltBytes),
        byteLength: saltBytes.length,
      },
      hash: {
        raw: rawHash,
        hex: bytesToHex(hashBytes),
        base64: bytesToBase64(hashBytes),
        byteLength: hashBytes.length,
      },
      withinSafetyLimits,
      safetyIssue: withinSafetyLimits ? undefined : !memoryOk ? "memoryLimitExceeded" : "unsafeVerifyParameters",
    }
  }

  // 3. Scrypt PHC ($scrypt$ln=16,r=8,p=1$salt$hash 或 $scrypt$n=65536,r=8,p=1$salt$hash)
  const scryptMatch = trimmed.match(/^\$scrypt\$([^$]+)\$([A-Za-z0-9+/=]+)\$([A-Za-z0-9+/=]+)$/)
  if (scryptMatch) {
    const [, paramSegment, rawSalt, rawHash] = scryptMatch
    const params = parseKeyValuePairs(paramSegment)
    for (const key of params.keys()) {
      if (key !== "ln" && key !== "n" && key !== "r" && key !== "p") {
        throw new PasswordHashError("unsupportedHashFormat", `Unknown Scrypt parameter "${key}"`)
      }
    }
    if (params.has("ln") && params.has("n")) {
      throw new PasswordHashError(
        "unsupportedHashFormat",
        'Scrypt PHC string cannot specify both "ln" and "n"',
      )
    }
    let costFactor: number
    if (params.has("ln")) {
      const ln = parsePositiveInt(params.get("ln"), "ln")
      if (ln > 30) {
        throw new PasswordHashError("unsupportedHashFormat", "Scrypt ln parameter too large")
      }
      costFactor = 2 ** ln
    } else {
      costFactor = parsePositiveInt(params.get("n"), "n")
      if (!isPowerOfTwo(costFactor)) {
        throw new PasswordHashError("unsupportedHashFormat", "Scrypt n must be a power of 2")
      }
    }
    const blockSize = parsePositiveInt(params.get("r"), "r")
    const parallelism = parsePositiveInt(params.get("p"), "p")
    const saltBytes = base64StrictToBytes(rawSalt)
    const hashBytes = base64StrictToBytes(rawHash)
    if (saltBytes.length < 1 || hashBytes.length < PASSWORD_HASH_LIMITS.scryptMinHashBytes) {
      throw new PasswordHashError("unsupportedHashFormat", "Invalid Scrypt salt or hash length")
    }

    const memoryBytes = 128 * costFactor * blockSize
    const memoryOk = memoryBytes <= PASSWORD_HASH_LIMITS.scryptMaxMemoryBytes
    const otherOk =
      costFactor <= PASSWORD_HASH_LIMITS.scryptMaxCost &&
      blockSize <= PASSWORD_HASH_LIMITS.scryptMaxBlockSize &&
      parallelism <= PASSWORD_HASH_LIMITS.scryptMaxParallelism &&
      costFactor * blockSize * parallelism <= PASSWORD_HASH_LIMITS.scryptMaxWorkProduct &&
      saltBytes.length <= PASSWORD_HASH_LIMITS.saltMaxBytes &&
      hashBytes.length <= PASSWORD_HASH_LIMITS.scryptMaxHashBytes
    const withinSafetyLimits = memoryOk && otherOk

    return {
      format: "phc",
      algorithm: "scrypt",
      algorithmLabel: getAlgorithmDisplayLabel("scrypt"),
      parameters: {
        costFactor,
        blockSize,
        parallelism,
        memoryKiB: Math.round(memoryBytes / 1024),
        hashLength: hashBytes.length,
      },
      salt: {
        raw: rawSalt,
        hex: bytesToHex(saltBytes),
        base64: bytesToBase64(saltBytes),
        byteLength: saltBytes.length,
      },
      hash: {
        raw: rawHash,
        hex: bytesToHex(hashBytes),
        base64: bytesToBase64(hashBytes),
        byteLength: hashBytes.length,
      },
      withinSafetyLimits,
      safetyIssue: withinSafetyLimits ? undefined : !memoryOk ? "memoryLimitExceeded" : "unsafeVerifyParameters",
    }
  }

  // 4. PBKDF2 PHC ($pbkdf2-sha256$i=600000$salt$hash) 或 Passlib MCF ($pbkdf2-sha256$29000$ab64salt$ab64hash)
  const pbkdf2Match = trimmed.match(
    /^\$(pbkdf2-sha256|pbkdf2-sha512)\$([^$]+)\$([A-Za-z0-9+/=.]+)\$([A-Za-z0-9+/=.]+)$/,
  )
  if (pbkdf2Match) {
    const [, algoRaw, paramSegment, rawSalt, rawHash] = pbkdf2Match
    const algorithm = algoRaw as "pbkdf2-sha256" | "pbkdf2-sha512"
    let iterations: number
    let declaredLength: number | undefined
    let isPasslib = false
    if (/^\d+$/.test(paramSegment)) {
      iterations = parsePositiveInt(paramSegment, "rounds")
      isPasslib = true
    } else {
      const params = parseKeyValuePairs(paramSegment)
      for (const key of params.keys()) {
        if (key !== "i" && key !== "t" && key !== "l") {
          throw new PasswordHashError("unsupportedHashFormat", `Unknown PBKDF2 parameter "${key}"`)
        }
      }
      if (params.has("i") && params.has("t")) {
        throw new PasswordHashError(
          "unsupportedHashFormat",
          'PBKDF2 PHC string cannot specify both "i" and "t"',
        )
      }
      iterations = parsePositiveInt(params.get("i") ?? params.get("t"), "i")
      if (params.has("l")) {
        declaredLength = parsePositiveInt(params.get("l"), "l")
      }
    }

    const saltB64 = isPasslib ? rawSalt.replace(/\./g, "+") : rawSalt
    const hashB64 = isPasslib ? rawHash.replace(/\./g, "+") : rawHash
    if (!isPasslib && (rawSalt.includes(".") || rawHash.includes("."))) {
      throw new PasswordHashError("unsupportedHashFormat", "Invalid Base64 in PBKDF2 PHC string")
    }
    const saltBytes = base64StrictToBytes(saltB64)
    const hashBytes = base64StrictToBytes(hashB64)
    if (saltBytes.length < 1 || hashBytes.length < PASSWORD_HASH_LIMITS.pbkdf2MinHashBytes) {
      throw new PasswordHashError("unsupportedHashFormat", "Invalid PBKDF2 salt or hash length")
    }
    if (declaredLength !== undefined && declaredLength !== hashBytes.length) {
      throw new PasswordHashError(
        "unsupportedHashFormat",
        "PBKDF2 length parameter does not match digest",
      )
    }

    const withinSafetyLimits =
      iterations <= PASSWORD_HASH_LIMITS.pbkdf2MaxIterations &&
      saltBytes.length <= PASSWORD_HASH_LIMITS.saltMaxBytes &&
      hashBytes.length <= PASSWORD_HASH_LIMITS.pbkdf2MaxHashBytes

    return {
      format: isPasslib ? "mcf-passlib" : "phc",
      algorithm,
      algorithmLabel: getAlgorithmDisplayLabel(algorithm),
      parameters: {
        iterations,
        hashLength: hashBytes.length,
      },
      salt: {
        raw: rawSalt,
        hex: bytesToHex(saltBytes),
        base64: bytesToBase64(saltBytes),
        byteLength: saltBytes.length,
      },
      hash: {
        raw: rawHash,
        hex: bytesToHex(hashBytes),
        base64: bytesToBase64(hashBytes),
        byteLength: hashBytes.length,
      },
      withinSafetyLimits,
      safetyIssue: withinSafetyLimits ? undefined : "unsafeVerifyParameters",
    }
  }

  // 5. HKDF PHC ($hkdf-sha256$[info=...,]l=32$salt$hash)
  const hkdfMatch = trimmed.match(
    /^\$(hkdf-sha256|hkdf-sha512)\$([^$]+)\$([A-Za-z0-9+/=]*)\$([A-Za-z0-9+/=]+)$/,
  )
  if (hkdfMatch) {
    const [, algoRaw, paramSegment, rawSalt, rawHash] = hkdfMatch
    const algorithm = algoRaw as "hkdf-sha256" | "hkdf-sha512"
    const params = parseKeyValuePairs(paramSegment)
    for (const key of params.keys()) {
      if (key !== "info" && key !== "l") {
        throw new PasswordHashError("unsupportedHashFormat", `Unknown HKDF parameter "${key}"`)
      }
    }
    const declaredLength = params.has("l") ? parsePositiveInt(params.get("l"), "l") : undefined
    const infoBytes = params.has("info") ? base64StrictToBytes(params.get("info")!) : new Uint8Array(0)
    const saltBytes = rawSalt ? base64StrictToBytes(rawSalt) : new Uint8Array(0)
    const hashBytes = base64StrictToBytes(rawHash)
    if (hashBytes.length < PASSWORD_HASH_LIMITS.hkdfMinHashBytes) {
      throw new PasswordHashError("unsupportedHashFormat", "Invalid HKDF output length")
    }
    if (declaredLength !== undefined && declaredLength !== hashBytes.length) {
      throw new PasswordHashError("unsupportedHashFormat", "HKDF length parameter does not match digest")
    }

    let infoUtf8: string | undefined
    if (infoBytes.length > 0) {
      try {
        infoUtf8 = new TextDecoder("utf-8", { fatal: true }).decode(infoBytes)
      } catch {
        infoUtf8 = undefined
      }
    }

    const withinSafetyLimits =
      saltBytes.length <= PASSWORD_HASH_LIMITS.saltMaxBytes &&
      infoBytes.length <= PASSWORD_HASH_LIMITS.hkdfMaxInfoBytes &&
      hashBytes.length <= PASSWORD_HASH_LIMITS.hkdfMaxHashBytes

    return {
      format: "phc",
      algorithm,
      algorithmLabel: getAlgorithmDisplayLabel(algorithm),
      parameters: {
        hashLength: hashBytes.length,
        infoHex: infoBytes.length > 0 ? bytesToHex(infoBytes) : undefined,
        infoUtf8,
      },
      salt: {
        raw: rawSalt,
        hex: bytesToHex(saltBytes),
        base64: bytesToBase64(saltBytes),
        byteLength: saltBytes.length,
      },
      hash: {
        raw: rawHash,
        hex: bytesToHex(hashBytes),
        base64: bytesToBase64(hashBytes),
        byteLength: hashBytes.length,
      },
      withinSafetyLimits,
      safetyIssue: withinSafetyLimits ? undefined : "unsafeVerifyParameters",
    }
  }

  throw new PasswordHashError("unsupportedHashFormat", "Unrecognized or malformed encoded hash string")
}

export async function verifyPasswordHash(
  request: VerifyPasswordHashRequest,
): Promise<VerifyPasswordHashResult> {
  const parsed = inspectPasswordHash(request.encoded)
  if (!parsed.withinSafetyLimits) {
    throw new PasswordHashError(
      parsed.safetyIssue ?? "unsafeVerifyParameters",
      "Encoded hash parameters exceed safe local verification limits",
    )
  }

  const passwordBytes = decodeInputBytes(request.password, request.passwordEncoding ?? "utf8")
  validatePasswordBytes(passwordBytes, parsed.algorithm)

  const startedAt = performance.now()
  const expectedHashBytes = hexToBytes(parsed.hash.hex)
  const saltBytes = parsed.salt.byteLength > 0 ? hexToBytes(parsed.salt.hex) : new Uint8Array(0)

  if (parsed.algorithm === "bcrypt") {
    const wasm = await import("hash-wasm")
    const matched = await wasm.bcryptVerify({
      password: passwordBytes,
      hash: request.encoded.trim(),
    })
    const elapsedMs = Math.max(0, Number((performance.now() - startedAt).toFixed(2)))
    return { matched, elapsedMs, parsed }
  }

  let actualBytes: Uint8Array

  if (isArgon2Algorithm(parsed.algorithm)) {
    const memorySize = parsed.parameters.memoryKiB!
    const iterations = parsed.parameters.iterations!
    const parallelism = parsed.parameters.parallelism!
    const hashLength = parsed.parameters.hashLength

    if (parsed.version === 16) {
      const nobleArgon = await import("@noble/hashes/argon2.js")
      const fn =
        parsed.algorithm === "argon2id"
          ? nobleArgon.argon2idAsync
          : parsed.algorithm === "argon2i"
            ? nobleArgon.argon2iAsync
            : nobleArgon.argon2dAsync
      actualBytes = await fn(passwordBytes, saltBytes, {
        m: memorySize,
        t: iterations,
        p: parallelism,
        dkLen: hashLength,
        version: 0x10,
      })
    } else {
      const wasm = await import("hash-wasm")
      const fn =
        parsed.algorithm === "argon2id"
          ? wasm.argon2id
          : parsed.algorithm === "argon2i"
            ? wasm.argon2i
            : wasm.argon2d
      actualBytes = await fn({
        password: passwordBytes,
        salt: saltBytes,
        memorySize,
        iterations,
        parallelism,
        hashLength,
        outputType: "binary",
      })
    }
  } else if (parsed.algorithm === "scrypt") {
    const wasm = await import("hash-wasm")
    actualBytes = await wasm.scrypt({
      password: passwordBytes,
      salt: saltBytes,
      costFactor: parsed.parameters.costFactor!,
      blockSize: parsed.parameters.blockSize!,
      parallelism: parsed.parameters.parallelism!,
      hashLength: parsed.parameters.hashLength,
      outputType: "binary",
    })
  } else if (parsed.algorithm === "pbkdf2-sha256" || parsed.algorithm === "pbkdf2-sha512") {
    const hashName = parsed.algorithm === "pbkdf2-sha256" ? "SHA-256" : "SHA-512"
    actualBytes = await computePbkdf2Bytes(
      hashName,
      passwordBytes,
      saltBytes,
      parsed.parameters.iterations!,
      parsed.parameters.hashLength,
    )
  } else {
    const hashName = parsed.algorithm === "hkdf-sha256" ? "SHA-256" : "SHA-512"
    const infoBytes = parsed.parameters.infoHex ? hexToBytes(parsed.parameters.infoHex) : new Uint8Array(0)
    actualBytes = computeHkdfBytes(
      hashName,
      passwordBytes,
      saltBytes,
      infoBytes,
      parsed.parameters.hashLength,
    )
  }

  const matched = constantTimeEqual(actualBytes, expectedHashBytes)
  const elapsedMs = Math.max(0, Number((performance.now() - startedAt).toFixed(2)))
  return { matched, elapsedMs, parsed }
}

/**
 * 供 Worker 内部或主线程降级直接调用的统一任务执行入口。
 * 错误消息前缀编码 PasswordHashError.code，使主线程能无损还原错误码。
 */
export async function executePasswordHashWorkerRequest(
  request: PasswordHashWorkerRequest,
): Promise<PasswordHashWorkerResponse> {
  try {
    if (request.action === "derive") {
      return { action: "derive", result: await derivePasswordHash(request.payload) }
    }
    return { action: "verify", result: await verifyPasswordHash(request.payload) }
  } catch (error) {
    if (error instanceof PasswordHashError) {
      throw new Error(`[${error.code}] ${error.message}`)
    }
    throw error
  }
}

export function parseWorkerError(error: unknown): PasswordHashError | Error {
  if (error instanceof PasswordHashError) return error
  if (error instanceof DOMException && error.name === "AbortError") {
    return new PasswordHashError("cancelled", "Calculation cancelled")
  }
  if (error instanceof Error) {
    const match = error.message.match(/^\[([a-zA-Z]+)\]\s*(.*)$/)
    if (match) {
      return new PasswordHashError(match[1] as PasswordHashErrorCode, match[2])
    }
    return error
  }
  return new Error(String(error))
}
