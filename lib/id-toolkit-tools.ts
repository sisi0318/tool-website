import {
  MAX as UUID_MAX,
  NIL as UUID_NIL,
  parse as uuidParse,
  v1ToV6,
  v3 as uuidV3,
  v4 as uuidV4,
  v5 as uuidV5,
  v6 as uuidV6,
  v6ToV1,
  v7 as uuidV7,
  validate as uuidValidate,
  version as uuidVersion,
} from "uuid"

export type IdGeneratorType =
  | "uuid-v7"
  | "uuid-v6"
  | "uuid-v4"
  | "uuid-v3"
  | "uuid-v5"
  | "ulid"
  | "nanoid"
  | "snowflake"

export type UuidNamespacePreset = "DNS" | "URL" | "OID" | "X500" | "custom"

export type NanoIdAlphabetPreset =
  | "urlSafe"
  | "alphanumeric"
  | "hex"
  | "lowercaseUnambiguous"
  | "custom"

export type SnowflakeEpochPreset = "twitter" | "discord" | "custom"

export type IdToolkitErrorCode =
  | "cryptoUnavailable"
  | "invalidCount"
  | "invalidTimestamp"
  | "invalidNamespace"
  | "emptyNames"
  | "tooManyNames"
  | "ulidMonotonicOverflow"
  | "invalidNanoIdLength"
  | "invalidNanoIdAlphabet"
  | "invalidSnowflakeEpoch"
  | "invalidSnowflakeDatacenter"
  | "invalidSnowflakeWorker"
  | "invalidSnowflakeSequence"
  | "snowflakeTimestampBeforeEpoch"
  | "snowflakeTimestampOverflow"
  | "inspectInputTooLarge"
  | "inspectTooManyLines"
  | "invalidUuidForConversion"

export class IdToolkitError extends Error {
  readonly code: IdToolkitErrorCode
  readonly detail?: string

  constructor(code: IdToolkitErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = "IdToolkitError"
    this.code = code
    this.detail = detail
  }
}

const BIG_0 = BigInt(0)
const BIG_1 = BigInt(1)
const BIG_5 = BigInt(5)
const BIG_8 = BigInt(8)
const BIG_12 = BigInt(12)
const BIG_16 = BigInt(16)
const BIG_17 = BigInt(17)
const BIG_22 = BigInt(22)
const BIG_24 = BigInt(24)
const BIG_28 = BigInt(28)
const BIG_31 = BigInt(31)
const BIG_32 = BigInt(32)
const BIG_40 = BigInt(40)
const BIG_41 = BigInt(41)
const BIG_48 = BigInt(48)
const BIG_63 = BigInt(63)
const BIG_80 = BigInt(80)
const BIG_1000 = BigInt(1000)
const BIG_MASK_5 = BigInt(0x1f)
const BIG_MASK_12 = BigInt(0xfff)

export const ID_TOOLKIT_LIMITS = {
  minBatchCount: 1,
  maxBatchCount: 1000,
  minNanoIdLength: 4,
  maxNanoIdLength: 128,
  minAlphabetLength: 2,
  maxAlphabetLength: 256,
  maxNamespaceNames: 1000,
  maxInspectLines: 1000,
  maxInspectChars: 512_000,
  maxUint48Ms: 0xffff_ffff_ffff, // 281,474,976,710,655 (Year 10889)
  minUuidV6Ms: -12_219_292_800_000, // 1582-10-15T00:00:00.000Z
  maxUuidV6Ms: 103_072_857_660_684, // ~Year 5236 AD (60-bit 100ns ticks max)
  maxSnowflakeDatacenterId: 31,
  maxSnowflakeWorkerId: 31,
  maxSnowflakeSequence: 4095,
  maxSnowflakeDeltaMs: (BIG_1 << BIG_41) - BIG_1,
  maxSnowflakeValue: (BIG_1 << BIG_63) - BIG_1,
} as const

/** RFC 9562 / RFC 4122 standard namespace UUIDs */
export const UUID_NAMESPACES = {
  DNS: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
  URL: "6ba7b811-9dad-11d1-80b4-00c04fd430c8",
  OID: "6ba7b812-9dad-11d1-80b4-00c04fd430c8",
  X500: "6ba7b814-9dad-11d1-80b4-00c04fd430c8",
} as const

/** Crockford's Base32 alphabet used by ULID (excludes I, L, O, U) */
export const CROCKFORD_BASE32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

const CROCKFORD_LOOKUP: Record<string, number> = Object.fromEntries(
  Array.from(CROCKFORD_BASE32).map((ch, idx) => [ch, idx]),
)

export const NANOID_ALPHABETS: Record<Exclude<NanoIdAlphabetPreset, "custom">, string> = {
  urlSafe: "_-0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ",
  alphanumeric: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
  hex: "0123456789abcdef",
  lowercaseUnambiguous: "346789abcdefghjkmnpqrtwxyz",
}

export const SNOWFLAKE_EPOCHS = {
  twitter: BigInt("1288834974657"), // 2010-11-04T01:42:54.657Z
  discord: BigInt("1420070400000"), // 2015-01-01T00:00:00.000Z
} as const

const GREGORIAN_EPOCH_OFFSET_MS = BigInt("12219292800000")
const TICKS_PER_MS = BigInt(10_000)
const MAX_ULID_RANDOM_80 = (BIG_1 << BIG_80) - BIG_1
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER)

export type RandomBytesFn = (length: number) => Uint8Array

export function getSecureRandomBytes(length: number): Uint8Array {
  const cryptoObj = globalThis.crypto
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== "function") {
    throw new IdToolkitError("cryptoUnavailable")
  }
  const output = new Uint8Array(length)
  const chunkSize = 65_536
  for (let offset = 0; offset < length; offset += chunkSize) {
    const end = Math.min(offset + chunkSize, length)
    cryptoObj.getRandomValues(output.subarray(offset, end))
  }
  return output
}

function assertBatchCount(count: number): number {
  if (!Number.isInteger(count) || count < ID_TOOLKIT_LIMITS.minBatchCount || count > ID_TOOLKIT_LIMITS.maxBatchCount) {
    throw new IdToolkitError(
      "invalidCount",
      `${ID_TOOLKIT_LIMITS.minBatchCount}-${ID_TOOLKIT_LIMITS.maxBatchCount}`,
    )
  }
  return count
}

function bytesToHexString(bytes: Uint8Array): string {
  let out = ""
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0")
  }
  return out
}

function formatUuidFromHex32(hex32: string): string {
  const lower = hex32.toLowerCase()
  return `${lower.slice(0, 8)}-${lower.slice(8, 12)}-${lower.slice(12, 16)}-${lower.slice(16, 20)}-${lower.slice(20, 32)}`
}

/**
 * Normalize UUID strings with optional urn:uuid:, {...}, quotes, or hyphen-less 32-hex form.
 * Returns canonical lowercase hyphenated UUID or null if invalid.
 */
export function normalizeUuidString(raw: string): string | null {
  let text = raw.trim()
  if (!text) return null
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith("'") && text.endsWith("'"))
  ) {
    text = text.slice(1, -1).trim()
  }
  if (text.startsWith("{") && text.endsWith("}")) {
    text = text.slice(1, -1).trim()
  }
  if (/^urn:uuid:/i.test(text)) {
    text = text.slice(9).trim()
  }
  if (/^[0-9a-fA-F]{32}$/.test(text)) {
    text = formatUuidFromHex32(text)
  }
  const candidate = text.toLowerCase()
  return uuidValidate(candidate) ? candidate : null
}

export function formatIdOutput(
  value: string,
  options: { uppercase?: boolean; stripHyphens?: boolean; kind?: IdGeneratorType },
): string {
  let out = value
  if (options.stripHyphens && options.kind && options.kind.startsWith("uuid-")) {
    out = out.replace(/-/g, "")
  }
  if (options.uppercase) {
    if (options.kind === "snowflake" && out.startsWith("0x")) {
      out = `0x${out.slice(2).toUpperCase()}`
    } else if (options.kind !== "nanoid") {
      // NanoID is case-sensitive by alphabet; never force case conversion on NanoID
      out = out.toUpperCase()
    }
  }
  return out
}

/* -------------------------------------------------------------------------- */
/* 1. UUID Generation (v7, v6, v4, v3, v5)                                    */
/* -------------------------------------------------------------------------- */

export interface GenerateUuidOptions {
  count?: number
  timestampMs?: number
  randomBytes?: RandomBytesFn
}

export function generateUuidV7Batch(options: GenerateUuidOptions = {}): string[] {
  const count = assertBatchCount(options.count ?? 1)
  const rng = options.randomBytes ?? getSecureRandomBytes

  if (options.timestampMs !== undefined) {
    const baseMs = options.timestampMs
    if (!Number.isInteger(baseMs) || baseMs < 0 || baseMs > ID_TOOLKIT_LIMITS.maxUint48Ms) {
      throw new IdToolkitError("invalidTimestamp", `0-${ID_TOOLKIT_LIMITS.maxUint48Ms}`)
    }
    let msecs = baseMs
    const seed = rng(16)
    // Reserve upper bits headroom while keeping randomness so sequential increments stay monotonic
    let seq = (((seed[6] & 0x7f) << 24) | (seed[7] << 16) | (seed[8] << 8) | seed[9]) >>> 0
    const results: string[] = []
    for (let i = 0; i < count; i++) {
      const rnds = i === 0 ? seed : rng(16)
      if (i > 0) {
        seq = (seq + 1) >>> 0
        if (seq === 0) {
          msecs += 1
          if (msecs > ID_TOOLKIT_LIMITS.maxUint48Ms) {
            throw new IdToolkitError("invalidTimestamp", "48-bit overflow")
          }
        }
      }
      results.push(uuidV7({ msecs, seq, random: rnds }))
    }
    return results
  }

  const results: string[] = []
  for (let i = 0; i < count; i++) {
    results.push(uuidV7())
  }
  return results
}

export function generateUuidV6Batch(options: GenerateUuidOptions = {}): string[] {
  const count = assertBatchCount(options.count ?? 1)
  const rng = options.randomBytes ?? getSecureRandomBytes

  if (options.timestampMs !== undefined) {
    const msecs = options.timestampMs
    if (
      !Number.isInteger(msecs) ||
      msecs < ID_TOOLKIT_LIMITS.minUuidV6Ms ||
      msecs > ID_TOOLKIT_LIMITS.maxUuidV6Ms
    ) {
      throw new IdToolkitError("invalidTimestamp")
    }
    const results: string[] = []
    for (let i = 0; i < count; i++) {
      const rnds = rng(16)
      const node = rnds.slice(10, 16)
      node[0] |= 0x01 // RFC 9562 multicast bit for random node IDs
      const clockseq = ((rnds[8] << 8) | rnds[9]) & 0x3fff
      // Pass nsecs: 0 to guarantee exact millisecond roundtrip without uint32 carry
      results.push(uuidV6({ msecs, nsecs: 0, clockseq, node, random: rnds }))
    }
    return results
  }

  const results: string[] = []
  for (let i = 0; i < count; i++) {
    results.push(uuidV6())
  }
  return results
}

export function generateUuidV4Batch(count = 1): string[] {
  const validCount = assertBatchCount(count)
  const results: string[] = []
  for (let i = 0; i < validCount; i++) {
    results.push(uuidV4())
  }
  return results
}

export interface DeterministicUuidItem {
  name: string
  uuid: string
}

export interface GenerateDeterministicUuidOptions {
  version: "v3" | "v5"
  namespace: string
  names: string[]
}

export function generateDeterministicUuidBatch(
  options: GenerateDeterministicUuidOptions,
): DeterministicUuidItem[] {
  const normalizedNs = normalizeUuidString(options.namespace)
  if (!normalizedNs) {
    throw new IdToolkitError("invalidNamespace")
  }
  if (!Array.isArray(options.names) || options.names.length === 0) {
    throw new IdToolkitError("emptyNames")
  }
  if (options.names.length > ID_TOOLKIT_LIMITS.maxNamespaceNames) {
    throw new IdToolkitError("tooManyNames", String(ID_TOOLKIT_LIMITS.maxNamespaceNames))
  }

  const fn = options.version === "v3" ? uuidV3 : uuidV5
  return options.names.map((name) => ({
    name,
    uuid: fn(name, normalizedNs),
  }))
}

export function convertUuidV1V6(rawUuid: string): {
  sourceVersion: 1 | 6
  targetVersion: 1 | 6
  source: string
  converted: string
} {
  const normalized = normalizeUuidString(rawUuid)
  if (!normalized) {
    throw new IdToolkitError("invalidUuidForConversion")
  }
  const ver = uuidVersion(normalized)
  if (ver === 1) {
    return {
      sourceVersion: 1,
      targetVersion: 6,
      source: normalized,
      converted: v1ToV6(normalized),
    }
  }
  if (ver === 6) {
    return {
      sourceVersion: 6,
      targetVersion: 1,
      source: normalized,
      converted: v6ToV1(normalized),
    }
  }
  throw new IdToolkitError("invalidUuidForConversion", `v${ver}`)
}

/* -------------------------------------------------------------------------- */
/* 2. ULID (Crockford Base32, 48-bit ms + 80-bit random, Monotonic mode)      */
/* -------------------------------------------------------------------------- */

function encodeCrockfordBits(value: bigint, length: number): string {
  const chars = new Array<string>(length)
  let current = value
  for (let i = length - 1; i >= 0; i--) {
    chars[i] = CROCKFORD_BASE32[Number(current & BIG_31)]
    current >>= BIG_5
  }
  return chars.join("")
}

function randomBytesToUint80(bytes: Uint8Array): bigint {
  let result = BIG_0
  for (let i = 0; i < 10; i++) {
    result = (result << BIG_8) | BigInt(bytes[i])
  }
  return result
}

export function encodeUlid(timestampMs: number, random80: bigint): string {
  if (!Number.isInteger(timestampMs) || timestampMs < 0 || timestampMs > ID_TOOLKIT_LIMITS.maxUint48Ms) {
    throw new IdToolkitError("invalidTimestamp", `0-${ID_TOOLKIT_LIMITS.maxUint48Ms}`)
  }
  if (random80 < BIG_0 || random80 > MAX_ULID_RANDOM_80) {
    throw new IdToolkitError("ulidMonotonicOverflow")
  }
  return encodeCrockfordBits(BigInt(timestampMs), 10) + encodeCrockfordBits(random80, 16)
}

export interface UlidMonotonicGenerator {
  next(timestampMs?: number): string
}

export function createUlidMonotonicGenerator(options?: {
  randomBytes?: RandomBytesFn
}): UlidMonotonicGenerator {
  const rng = options?.randomBytes ?? getSecureRandomBytes
  let lastTime = -1
  let lastRandom = BIG_0

  return {
    next(timestampMs?: number): string {
      const now = timestampMs ?? Date.now()
      if (!Number.isInteger(now) || now < 0 || now > ID_TOOLKIT_LIMITS.maxUint48Ms) {
        throw new IdToolkitError("invalidTimestamp", `0-${ID_TOOLKIT_LIMITS.maxUint48Ms}`)
      }
      if (now <= lastTime) {
        const nextRandom = lastRandom + BIG_1
        if (nextRandom > MAX_ULID_RANDOM_80) {
          throw new IdToolkitError("ulidMonotonicOverflow")
        }
        lastRandom = nextRandom
        return encodeUlid(lastTime, lastRandom)
      }
      lastTime = now
      lastRandom = randomBytesToUint80(rng(10))
      return encodeUlid(lastTime, lastRandom)
    },
  }
}

export interface GenerateUlidOptions {
  count?: number
  monotonic?: boolean
  timestampMs?: number
  randomBytes?: RandomBytesFn
}

export function generateUlidBatch(options: GenerateUlidOptions = {}): string[] {
  const count = assertBatchCount(options.count ?? 1)
  const monotonic = options.monotonic ?? true
  const rng = options.randomBytes ?? getSecureRandomBytes

  if (options.timestampMs !== undefined) {
    if (
      !Number.isInteger(options.timestampMs) ||
      options.timestampMs < 0 ||
      options.timestampMs > ID_TOOLKIT_LIMITS.maxUint48Ms
    ) {
      throw new IdToolkitError("invalidTimestamp", `0-${ID_TOOLKIT_LIMITS.maxUint48Ms}`)
    }
  }

  if (monotonic) {
    const gen = createUlidMonotonicGenerator({ randomBytes: rng })
    const results: string[] = []
    for (let i = 0; i < count; i++) {
      results.push(gen.next(options.timestampMs))
    }
    return results
  }

  const results: string[] = []
  for (let i = 0; i < count; i++) {
    const ts = options.timestampMs ?? Date.now()
    const rand80 = randomBytesToUint80(rng(10))
    results.push(encodeUlid(ts, rand80))
  }
  return results
}

export interface DecodedUlid {
  canonical: string
  timestampMs: number
  timestampPart: string
  randomPart: string
  randomHex: string
  uuidHex: string
}

export function decodeUlid(raw: string): DecodedUlid | null {
  const text = raw.trim().toUpperCase()
  if (text.length !== 26) return null
  if (!/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(text)) return null

  let ts = BIG_0
  for (let i = 0; i < 10; i++) {
    ts = (ts << BIG_5) | BigInt(CROCKFORD_LOOKUP[text[i]])
  }

  let rand = BIG_0
  for (let i = 10; i < 26; i++) {
    rand = (rand << BIG_5) | BigInt(CROCKFORD_LOOKUP[text[i]])
  }

  const combined128 = (ts << BIG_80) | rand
  const hex32 = combined128.toString(16).padStart(32, "0")

  return {
    canonical: text,
    timestampMs: Number(ts),
    timestampPart: text.slice(0, 10),
    randomPart: text.slice(10),
    randomHex: rand.toString(16).padStart(20, "0"),
    uuidHex: formatUuidFromHex32(hex32),
  }
}

/* -------------------------------------------------------------------------- */
/* 3. NanoID (Unbiased Rejection Sampling + Entropy & Collision Estimator)    */
/* -------------------------------------------------------------------------- */

export interface NormalizedAlphabetResult {
  chars: string[]
  alphabet: string
  originalLength: number
  uniqueLength: number
  removedDuplicates: number
}

export function normalizeNanoIdAlphabet(rawAlphabet: string): NormalizedAlphabetResult {
  const rawChars = Array.from(rawAlphabet)
  const seen = new Set<string>()
  const uniqueChars: string[] = []
  for (const ch of rawChars) {
    if (!seen.has(ch)) {
      seen.add(ch)
      uniqueChars.push(ch)
    }
  }
  if (
    uniqueChars.length < ID_TOOLKIT_LIMITS.minAlphabetLength ||
    uniqueChars.length > ID_TOOLKIT_LIMITS.maxAlphabetLength
  ) {
    throw new IdToolkitError(
      "invalidNanoIdAlphabet",
      `${ID_TOOLKIT_LIMITS.minAlphabetLength}-${ID_TOOLKIT_LIMITS.maxAlphabetLength}`,
    )
  }
  return {
    chars: uniqueChars,
    alphabet: uniqueChars.join(""),
    originalLength: rawChars.length,
    uniqueLength: uniqueChars.length,
    removedDuplicates: rawChars.length - uniqueChars.length,
  }
}

export interface NanoIdEntropyStats {
  alphabetSize: number
  length: number
  entropyBits: number
  /** log10 of expected IDs needed to reach 1% collision probability (birthday bound) */
  log10IdsFor1Percent: number
  /** Exact count when finite & readable, or null when astronomical */
  idsFor1Percent: number | null
  /** Seconds to reach 1% collision probability at 1,000 IDs/s (as log10) */
  log10SecondsAt1kPerSec: number
  /** Seconds to reach 1% collision probability at 1,000,000 IDs/s (as log10) */
  log10SecondsAt1mPerSec: number
}

export function calculateNanoIdEntropy(length: number, alphabetSize: number): NanoIdEntropyStats {
  const entropyBits = length * Math.log2(alphabetSize)
  // p = 1 - exp(-n^2 / (2 * 2^H)) => n = sqrt(-2 * ln(0.99) * 2^H)
  // log10(n) = 0.5 * (log10(-2 * ln(0.99)) + H * log10(2))
  const factor = -2 * Math.log(0.99) // ~0.0201006717
  const log10IdsFor1Percent = 0.5 * (Math.log10(factor) + entropyBits * Math.LOG10E * Math.LN2)
  const idsFor1Percent =
    log10IdsFor1Percent < 15.5 ? Math.max(1, Math.round(Math.pow(10, log10IdsFor1Percent))) : null

  return {
    alphabetSize,
    length,
    entropyBits,
    log10IdsFor1Percent,
    idsFor1Percent,
    log10SecondsAt1kPerSec: log10IdsFor1Percent - 3,
    log10SecondsAt1mPerSec: log10IdsFor1Percent - 6,
  }
}

export function formatCollisionDuration(log10Seconds: number, locale: "zh" | "en"): string {
  // Age of universe ~ 4.35e17 seconds (~13.8 billion years) => log10 ~ 17.64
  if (log10Seconds >= 17.64) {
    const yearsLog10 = log10Seconds - Math.log10(31_557_600)
    const exp = Math.floor(yearsLog10)
    return locale === "zh" ? `> 10^${exp} 年（远超宇宙年龄）` : `> 10^${exp} years (exceeds age of universe)`
  }
  const seconds = Math.pow(10, log10Seconds)
  if (seconds < 1) {
    return locale === "zh" ? "< 1 秒" : "< 1 second"
  }
  if (seconds < 60) {
    const val = Math.round(seconds)
    return locale === "zh" ? `约 ${val} 秒` : `~${val} seconds`
  }
  const minutes = seconds / 60
  if (minutes < 60) {
    const val = Math.round(minutes)
    return locale === "zh" ? `约 ${val} 分钟` : `~${val} minutes`
  }
  const hours = minutes / 60
  if (hours < 24) {
    const val = Math.round(hours)
    return locale === "zh" ? `约 ${val} 小时` : `~${val} hours`
  }
  const days = hours / 24
  if (days < 365.25) {
    const val = Math.round(days)
    return locale === "zh" ? `约 ${val} 天` : `~${val} days`
  }
  const years = days / 365.25
  if (years < 1_000) {
    const val = Math.round(years)
    return locale === "zh" ? `约 ${val.toLocaleString("en-US")} 年` : `~${val.toLocaleString("en-US")} years`
  }
  if (years < 1_000_000) {
    const val = Math.round(years / 1_000)
    return locale === "zh" ? `约 ${val.toLocaleString("en-US")} 千年` : `~${val.toLocaleString("en-US")} thousand years`
  }
  if (years < 1_000_000_000) {
    const val = Math.round(years / 1_000_000)
    return locale === "zh" ? `约 ${val.toLocaleString("en-US")} 百万年` : `~${val.toLocaleString("en-US")} million years`
  }
  const val = Math.round(years / 1_000_000_000)
  return locale === "zh" ? `约 ${val.toLocaleString("en-US")} 十亿年` : `~${val.toLocaleString("en-US")} billion years`
}

export interface GenerateNanoIdOptions {
  count?: number
  length?: number
  alphabet?: string
  randomBytes?: RandomBytesFn
}

export function generateNanoIdBatch(options: GenerateNanoIdOptions = {}): {
  ids: string[]
  alphabetInfo: NormalizedAlphabetResult
  entropy: NanoIdEntropyStats
} {
  const count = assertBatchCount(options.count ?? 1)
  const length = options.length ?? 21
  if (
    !Number.isInteger(length) ||
    length < ID_TOOLKIT_LIMITS.minNanoIdLength ||
    length > ID_TOOLKIT_LIMITS.maxNanoIdLength
  ) {
    throw new IdToolkitError(
      "invalidNanoIdLength",
      `${ID_TOOLKIT_LIMITS.minNanoIdLength}-${ID_TOOLKIT_LIMITS.maxNanoIdLength}`,
    )
  }

  const alphabetInfo = normalizeNanoIdAlphabet(options.alphabet ?? NANOID_ALPHABETS.urlSafe)
  const chars = alphabetInfo.chars
  const alphabetLen = chars.length
  const rng = options.randomBytes ?? getSecureRandomBytes

  // Bitmask rejection sampling: smallest (2^k - 1) >= alphabetLen - 1
  const mask = (2 << Math.floor(Math.log2(alphabetLen - 1))) - 1
  const step = Math.max(16, Math.ceil((1.6 * mask * length) / alphabetLen))

  const ids: string[] = []
  for (let n = 0; n < count; n++) {
    let id = ""
    let generated = 0
    while (generated < length) {
      const bytes = rng(step)
      for (let i = 0; i < bytes.length; i++) {
        const idx = bytes[i] & mask
        if (idx < alphabetLen) {
          id += chars[idx]
          generated += 1
          if (generated === length) break
        }
      }
    }
    ids.push(id)
  }

  return {
    ids,
    alphabetInfo,
    entropy: calculateNanoIdEntropy(length, alphabetLen),
  }
}

/* -------------------------------------------------------------------------- */
/* 4. Snowflake 64-bit ID (Strict BigInt bit operations)                      */
/* -------------------------------------------------------------------------- */

export interface SnowflakeBinarySegments {
  sign: string // 1 bit
  timestamp: string // 41 bits
  datacenter: string // 5 bits
  worker: string // 5 bits
  sequence: string // 12 bits
}

export interface SnowflakeGeneratedItem {
  value: bigint
  decimal: string
  hex: string
  binary: string
  binarySegments: SnowflakeBinarySegments
  epochMs: bigint
  deltaMs: bigint
  timestampMs: number
  timestampMsBigInt: bigint
  datacenterId: number
  workerId: number
  sequence: number
  exceedsJsSafeInteger: boolean
}

export interface GenerateSnowflakeOptions {
  count?: number
  epochMs: bigint
  timestampMs?: bigint | number
  datacenterId: number
  workerId: number
  startSequence?: number
}

export function parseBigIntEpoch(raw: string | number | bigint): bigint {
  if (typeof raw === "bigint") {
    if (raw < BIG_0) throw new IdToolkitError("invalidSnowflakeEpoch")
    return raw
  }
  if (typeof raw === "number") {
    if (!Number.isInteger(raw) || raw < 0) throw new IdToolkitError("invalidSnowflakeEpoch")
    return BigInt(raw)
  }
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) {
    throw new IdToolkitError("invalidSnowflakeEpoch")
  }
  return BigInt(trimmed)
}

export function splitSnowflakeBinary(value: bigint): SnowflakeBinarySegments {
  const binary = value.toString(2).padStart(64, "0")
  return {
    sign: binary.slice(0, 1),
    timestamp: binary.slice(1, 42),
    datacenter: binary.slice(42, 47),
    worker: binary.slice(47, 52),
    sequence: binary.slice(52, 64),
  }
}

export function encodeSnowflake(params: {
  epochMs: bigint
  timestampMs: bigint
  datacenterId: number
  workerId: number
  sequence: number
}): SnowflakeGeneratedItem {
  const { epochMs, timestampMs, datacenterId, workerId, sequence } = params
  if (epochMs < BIG_0) {
    throw new IdToolkitError("invalidSnowflakeEpoch")
  }
  if (
    !Number.isInteger(datacenterId) ||
    datacenterId < 0 ||
    datacenterId > ID_TOOLKIT_LIMITS.maxSnowflakeDatacenterId
  ) {
    throw new IdToolkitError("invalidSnowflakeDatacenter")
  }
  if (
    !Number.isInteger(workerId) ||
    workerId < 0 ||
    workerId > ID_TOOLKIT_LIMITS.maxSnowflakeWorkerId
  ) {
    throw new IdToolkitError("invalidSnowflakeWorker")
  }
  if (
    !Number.isInteger(sequence) ||
    sequence < 0 ||
    sequence > ID_TOOLKIT_LIMITS.maxSnowflakeSequence
  ) {
    throw new IdToolkitError("invalidSnowflakeSequence")
  }

  const deltaMs = timestampMs - epochMs
  if (deltaMs < BIG_0) {
    throw new IdToolkitError("snowflakeTimestampBeforeEpoch")
  }
  if (deltaMs > ID_TOOLKIT_LIMITS.maxSnowflakeDeltaMs) {
    throw new IdToolkitError("snowflakeTimestampOverflow")
  }

  const value =
    (deltaMs << BIG_22) |
    (BigInt(datacenterId) << BIG_17) |
    (BigInt(workerId) << BIG_12) |
    BigInt(sequence)

  const binary = value.toString(2).padStart(64, "0")

  return {
    value,
    decimal: value.toString(10),
    hex: `0x${value.toString(16).padStart(16, "0")}`,
    binary,
    binarySegments: splitSnowflakeBinary(value),
    epochMs,
    deltaMs,
    timestampMs: Number(timestampMs),
    timestampMsBigInt: timestampMs,
    datacenterId,
    workerId,
    sequence,
    exceedsJsSafeInteger: value > MAX_SAFE_BIGINT,
  }
}

export function generateSnowflakeBatch(options: GenerateSnowflakeOptions): SnowflakeGeneratedItem[] {
  const count = assertBatchCount(options.count ?? 1)
  const epochMs = parseBigIntEpoch(options.epochMs)
  const startSeq = options.startSequence ?? 0
  if (
    !Number.isInteger(startSeq) ||
    startSeq < 0 ||
    startSeq > ID_TOOLKIT_LIMITS.maxSnowflakeSequence
  ) {
    throw new IdToolkitError("invalidSnowflakeSequence")
  }

  let baseTimestampMs: bigint
  if (options.timestampMs === undefined) {
    baseTimestampMs = BigInt(Date.now())
  } else if (typeof options.timestampMs === "bigint") {
    baseTimestampMs = options.timestampMs
  } else {
    if (!Number.isInteger(options.timestampMs)) {
      throw new IdToolkitError("invalidTimestamp")
    }
    baseTimestampMs = BigInt(options.timestampMs)
  }

  const results: SnowflakeGeneratedItem[] = []
  for (let i = 0; i < count; i++) {
    const totalSeq = startSeq + i
    const carryMs = BigInt(Math.floor(totalSeq / 4096))
    const seq = totalSeq % 4096
    results.push(
      encodeSnowflake({
        epochMs,
        timestampMs: baseTimestampMs + carryMs,
        datacenterId: options.datacenterId,
        workerId: options.workerId,
        sequence: seq,
      }),
    )
  }
  return results
}

export function decodeSnowflake(value: bigint, epochMs: bigint): SnowflakeGeneratedItem {
  if (epochMs < BIG_0) {
    throw new IdToolkitError("invalidSnowflakeEpoch")
  }
  const deltaMs = (value >> BIG_22) & ID_TOOLKIT_LIMITS.maxSnowflakeDeltaMs
  const datacenterId = Number((value >> BIG_17) & BIG_MASK_5)
  const workerId = Number((value >> BIG_12) & BIG_MASK_5)
  const sequence = Number(value & BIG_MASK_12)
  const timestampMsBigInt = epochMs + deltaMs
  const binary = value.toString(2).padStart(64, "0")

  return {
    value,
    decimal: value.toString(10),
    hex: `0x${value.toString(16).padStart(16, "0")}`,
    binary,
    binarySegments: splitSnowflakeBinary(value),
    epochMs,
    deltaMs,
    timestampMs: Number(timestampMsBigInt),
    timestampMsBigInt,
    datacenterId,
    workerId,
    sequence,
    exceedsJsSafeInteger: value > MAX_SAFE_BIGINT,
  }
}

/* -------------------------------------------------------------------------- */
/* 5. Universal ID Inspector, Timestamp Decoder & v1 <-> v6 Conversion        */
/* -------------------------------------------------------------------------- */

export type InspectedIdKind =
  | "uuid-v1"
  | "uuid-v2"
  | "uuid-v3"
  | "uuid-v4"
  | "uuid-v5"
  | "uuid-v6"
  | "uuid-v7"
  | "uuid-v8"
  | "uuid-nil"
  | "uuid-max"
  | "ulid"
  | "snowflake"

export type InspectErrorCode =
  | "empty"
  | "unrecognized"
  | "ulidTimestampOverflow"
  | "snowflakeOutOfRange"

export interface DecodedTimestampInfo {
  unixMs: number
  unixMsBigInt: string
  unixSeconds: string
  utcIso: string
  localReadable: string
  /** Optional sub-millisecond 100-nanosecond ticks (0..9999) for UUID v1/v6 */
  subMs100ns?: number
  /** Source timestamp scale description */
  sourceKind: "unix-ms-48" | "gregorian-100ns-60" | "snowflake-epoch-41"
  /** Exact 60-bit Gregorian ticks (for UUID v1/v6) or 41-bit delta ms (for Snowflake) */
  rawTicks?: string
}

export interface InspectedField {
  key: string
  value: string
  bits?: string
}

export interface InspectedIdSuccess {
  ok: true
  raw: string
  normalized: string
  kind: InspectedIdKind
  label: string
  version: string
  variant: string
  timestamp: DecodedTimestampInfo | null
  fields: InspectedField[]
  hexBytes?: string
  binarySegments?: SnowflakeBinarySegments
  exceedsJsSafeInteger?: boolean
  /** Populated for UUID v1 <-> v6 lossless conversion */
  v1v6Counterpart?: {
    targetVersion: 1 | 6
    value: string
  }
  /** For Snowflake: decimal & hex forms */
  snowflakeDecimal?: string
  snowflakeHex?: string
}

export interface InspectedIdFailure {
  ok: false
  raw: string
  errorCode: InspectErrorCode
}

export type InspectedIdResult = InspectedIdSuccess | InspectedIdFailure

export interface InspectOptions {
  snowflakeEpochMs?: bigint
}

function formatLocalDateTime(ms: number): string {
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return "Invalid Date"
  const pad2 = (n: number) => String(n).padStart(2, "0")
  const pad3 = (n: number) => String(n).padStart(3, "0")
  const year = date.getFullYear()
  const month = pad2(date.getMonth() + 1)
  const day = pad2(date.getDate())
  const hours = pad2(date.getHours())
  const minutes = pad2(date.getMinutes())
  const seconds = pad2(date.getSeconds())
  const millis = pad3(date.getMilliseconds())
  const offsetMin = -date.getTimezoneOffset()
  const sign = offsetMin >= 0 ? "+" : "-"
  const absMin = Math.abs(offsetMin)
  const offH = pad2(Math.floor(absMin / 60))
  const offM = pad2(absMin % 60)
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}.${millis} (UTC${sign}${offH}:${offM})`
}

function buildTimestampInfo(
  unixMsBigInt: bigint,
  sourceKind: DecodedTimestampInfo["sourceKind"],
  extra?: { subMs100ns?: number; rawTicks?: string },
): DecodedTimestampInfo {
  const unixMs = Number(unixMsBigInt)
  const date = new Date(unixMs)
  const validDate = !Number.isNaN(date.getTime())
  const isNegative = unixMsBigInt < BIG_0
  const absMs = isNegative ? -unixMsBigInt : unixMsBigInt
  const wholeSeconds = absMs / BIG_1000
  const fracMs = Number(absMs % BIG_1000)
  const sign = isNegative && absMs > BIG_0 ? "-" : ""
  const unixSeconds =
    fracMs === 0
      ? `${sign}${wholeSeconds.toString()}`
      : `${sign}${wholeSeconds.toString()}.${String(fracMs).padStart(3, "0")}`

  return {
    unixMs,
    unixMsBigInt: unixMsBigInt.toString(),
    unixSeconds,
    utcIso: validDate ? date.toISOString() : "Out of ISO-8601 Date range",
    localReadable: validDate ? formatLocalDateTime(unixMs) : "Out of Date range",
    subMs100ns: extra?.subMs100ns,
    sourceKind,
    rawTicks: extra?.rawTicks,
  }
}

export function formatRelativeTime(
  targetMs: number,
  nowMs: number,
  locale: "zh" | "en",
): string {
  if (!Number.isFinite(targetMs) || !Number.isFinite(nowMs)) {
    return "—"
  }
  const diffMs = targetMs - nowMs
  const absMs = Math.abs(diffMs)
  const isFuture = diffMs > 0

  if (absMs < 1000) {
    return locale === "zh" ? "刚刚" : "just now"
  }

  const wrap = (num: number, zhUnit: string, enUnit: string) => {
    if (locale === "zh") {
      return isFuture ? `${num} ${zhUnit}后` : `${num} ${zhUnit}前`
    }
    const plural = num === 1 ? enUnit : `${enUnit}s`
    return isFuture ? `in ${num} ${plural}` : `${num} ${plural} ago`
  }

  const sec = Math.floor(absMs / 1000)
  if (sec < 60) return wrap(sec, "秒", "second")
  const min = Math.floor(sec / 60)
  if (min < 60) return wrap(min, "分钟", "minute")
  const hr = Math.floor(min / 60)
  if (hr < 24) return wrap(hr, "小时", "hour")
  const days = Math.floor(hr / 24)
  if (days < 30) return wrap(days, "天", "day")
  const months = Math.floor(days / 30.4375)
  if (months < 12) return wrap(months, "个月", "month")
  const years = Math.floor(days / 365.25)
  return wrap(years, "年", "year")
}

function describeUuidVariant(byte8: number): string {
  if ((byte8 & 0x80) === 0x00) return "NCS (0xxx)"
  if ((byte8 & 0xc0) === 0x80) return "RFC 9562 / RFC 4122 (10xx)"
  if ((byte8 & 0xe0) === 0xc0) return "Microsoft COM (110x)"
  return "Reserved (111x)"
}

function formatMacNode(bytes: Uint8Array, offset: number): string {
  const parts: string[] = []
  for (let i = 0; i < 6; i++) {
    parts.push(bytes[offset + i].toString(16).padStart(2, "0"))
  }
  return parts.join(":")
}

function inspectNormalizedUuid(raw: string, canonical: string): InspectedIdSuccess {
  const bytes = uuidParse(canonical)
  const hexBytes = bytesToHexString(bytes)

  if (canonical === UUID_NIL) {
    return {
      ok: true,
      raw,
      normalized: canonical,
      kind: "uuid-nil",
      label: "NIL UUID",
      version: "0 (NIL)",
      variant: "NIL (All zeros · RFC 9562)",
      timestamp: null,
      hexBytes,
      fields: [{ key: "bits", value: "128 zero bits", bits: "128 bits" }],
    }
  }

  if (canonical === UUID_MAX) {
    return {
      ok: true,
      raw,
      normalized: canonical,
      kind: "uuid-max",
      label: "MAX UUID",
      version: "15 (MAX)",
      variant: "MAX (All ones · RFC 9562)",
      timestamp: null,
      hexBytes,
      fields: [{ key: "bits", value: "128 one bits", bits: "128 bits" }],
    }
  }

  const ver = uuidVersion(canonical)
  const variant = describeUuidVariant(bytes[8])
  const kind = `uuid-v${ver}` as InspectedIdKind

  if (ver === 1) {
    const timeLow =
      (BigInt(bytes[0]) << BIG_24) |
      (BigInt(bytes[1]) << BIG_16) |
      (BigInt(bytes[2]) << BIG_8) |
      BigInt(bytes[3])
    const timeMid = (BigInt(bytes[4]) << BIG_8) | BigInt(bytes[5])
    const timeHi = (BigInt(bytes[6] & 0x0f) << BIG_8) | BigInt(bytes[7])
    const ticks = (timeHi << BIG_48) | (timeMid << BIG_32) | timeLow
    const gregorianMs = ticks / TICKS_PER_MS
    const subMs100ns = Number(ticks % TICKS_PER_MS)
    const unixMsBigInt = gregorianMs - GREGORIAN_EPOCH_OFFSET_MS
    const clockSeq = ((bytes[8] & 0x3f) << 8) | bytes[9]
    const node = formatMacNode(bytes, 10)
    const isMulticast = (bytes[10] & 0x01) === 1

    return {
      ok: true,
      raw,
      normalized: canonical,
      kind: "uuid-v1",
      label: "UUID v1 (Gregorian Time)",
      version: "v1",
      variant,
      hexBytes,
      timestamp: buildTimestampInfo(unixMsBigInt, "gregorian-100ns-60", {
        subMs100ns,
        rawTicks: ticks.toString(),
      }),
      v1v6Counterpart: {
        targetVersion: 6,
        value: v1ToV6(canonical),
      },
      fields: [
        { key: "gregorianTicks", value: ticks.toString(), bits: "60 bits" },
        { key: "subMs100ns", value: `${subMs100ns} × 100ns`, bits: "sub-ms" },
        { key: "clockSeq", value: `${clockSeq} (0x${clockSeq.toString(16).padStart(4, "0")})`, bits: "14 bits" },
        {
          key: "node",
          value: `${node} (${isMulticast ? "random/multicast" : "IEEE 802 MAC"})`,
          bits: "48 bits",
        },
      ],
    }
  }

  if (ver === 6) {
    const timeHigh =
      (BigInt(bytes[0]) << BIG_24) |
      (BigInt(bytes[1]) << BIG_16) |
      (BigInt(bytes[2]) << BIG_8) |
      BigInt(bytes[3])
    const timeMid = (BigInt(bytes[4]) << BIG_8) | BigInt(bytes[5])
    const timeLow = (BigInt(bytes[6] & 0x0f) << BIG_8) | BigInt(bytes[7])
    const ticks = (timeHigh << BIG_28) | (timeMid << BIG_12) | timeLow
    const gregorianMs = ticks / TICKS_PER_MS
    const subMs100ns = Number(ticks % TICKS_PER_MS)
    const unixMsBigInt = gregorianMs - GREGORIAN_EPOCH_OFFSET_MS
    const clockSeq = ((bytes[8] & 0x3f) << 8) | bytes[9]
    const node = formatMacNode(bytes, 10)
    const isMulticast = (bytes[10] & 0x01) === 1

    return {
      ok: true,
      raw,
      normalized: canonical,
      kind: "uuid-v6",
      label: "UUID v6 (Reordered Gregorian Time)",
      version: "v6",
      variant,
      hexBytes,
      timestamp: buildTimestampInfo(unixMsBigInt, "gregorian-100ns-60", {
        subMs100ns,
        rawTicks: ticks.toString(),
      }),
      v1v6Counterpart: {
        targetVersion: 1,
        value: v6ToV1(canonical),
      },
      fields: [
        { key: "gregorianTicks", value: ticks.toString(), bits: "60 bits" },
        { key: "subMs100ns", value: `${subMs100ns} × 100ns`, bits: "sub-ms" },
        { key: "clockSeq", value: `${clockSeq} (0x${clockSeq.toString(16).padStart(4, "0")})`, bits: "14 bits" },
        {
          key: "node",
          value: `${node} (${isMulticast ? "random/multicast" : "IEEE 802 MAC"})`,
          bits: "48 bits",
        },
      ],
    }
  }

  if (ver === 7) {
    const unixMsBigInt =
      (BigInt(bytes[0]) << BIG_40) |
      (BigInt(bytes[1]) << BIG_32) |
      (BigInt(bytes[2]) << BIG_24) |
      (BigInt(bytes[3]) << BIG_16) |
      (BigInt(bytes[4]) << BIG_8) |
      BigInt(bytes[5])
    const randA = ((bytes[6] & 0x0f) << 8) | bytes[7]
    const randBBytes = new Uint8Array(8)
    randBBytes[0] = bytes[8] & 0x3f
    randBBytes.set(bytes.subarray(9, 16), 1)
    const randBHex = bytesToHexString(randBBytes)

    return {
      ok: true,
      raw,
      normalized: canonical,
      kind: "uuid-v7",
      label: "UUID v7 (Unix Epoch Time-Ordered)",
      version: "v7",
      variant,
      hexBytes,
      timestamp: buildTimestampInfo(unixMsBigInt, "unix-ms-48"),
      fields: [
        { key: "unixTsMs", value: unixMsBigInt.toString(), bits: "48 bits" },
        { key: "randA", value: `0x${randA.toString(16).padStart(3, "0")} (${randA})`, bits: "12 bits" },
        { key: "randB", value: `0x${randBHex}`, bits: "62 bits" },
      ],
    }
  }

  if (ver === 4) {
    const randA = hexBytes.slice(0, 12)
    const randB = ((bytes[6] & 0x0f) << 8 | bytes[7]).toString(16).padStart(3, "0")
    const randCBytes = new Uint8Array(8)
    randCBytes[0] = bytes[8] & 0x3f
    randCBytes.set(bytes.subarray(9, 16), 1)
    return {
      ok: true,
      raw,
      normalized: canonical,
      kind: "uuid-v4",
      label: "UUID v4 (Random)",
      version: "v4",
      variant,
      hexBytes,
      timestamp: null,
      fields: [
        { key: "randomness", value: "122 random bits", bits: "122 bits" },
        { key: "randHigh", value: `0x${randA}`, bits: "48 bits" },
        { key: "randMid", value: `0x${randB}`, bits: "12 bits" },
        { key: "randLow", value: `0x${bytesToHexString(randCBytes)}`, bits: "62 bits" },
      ],
    }
  }

  if (ver === 3 || ver === 5) {
    const algo = ver === 3 ? "MD5 (128-bit)" : "SHA-1 (truncated to 122-bit)"
    return {
      ok: true,
      raw,
      normalized: canonical,
      kind: ver === 3 ? "uuid-v3" : "uuid-v5",
      label: ver === 3 ? "UUID v3 (MD5 Name-Based)" : "UUID v5 (SHA-1 Name-Based)",
      version: `v${ver}`,
      variant,
      hexBytes,
      timestamp: null,
      fields: [
        { key: "hashAlgorithm", value: algo, bits: "122 bits" },
        { key: "digestHex", value: `0x${hexBytes}`, bits: "128 bits" },
      ],
    }
  }

  if (ver === 2) {
    const localId =
      (BigInt(bytes[0]) << BIG_24) |
      (BigInt(bytes[1]) << BIG_16) |
      (BigInt(bytes[2]) << BIG_8) |
      BigInt(bytes[3])
    const domain = bytes[9]
    const node = formatMacNode(bytes, 10)
    return {
      ok: true,
      raw,
      normalized: canonical,
      kind: "uuid-v2",
      label: "UUID v2 (DCE Security)",
      version: "v2",
      variant,
      hexBytes,
      timestamp: null,
      fields: [
        { key: "localId", value: localId.toString(), bits: "32 bits" },
        { key: "localDomain", value: `0x${domain.toString(16).padStart(2, "0")} (${domain})`, bits: "8 bits" },
        { key: "node", value: node, bits: "48 bits" },
      ],
    }
  }

  // UUID v8 (RFC 9562 Custom)
  const customA = hexBytes.slice(0, 12)
  const customB = (((bytes[6] & 0x0f) << 8) | bytes[7]).toString(16).padStart(3, "0")
  const customCBytes = new Uint8Array(8)
  customCBytes[0] = bytes[8] & 0x3f
  customCBytes.set(bytes.subarray(9, 16), 1)
  return {
    ok: true,
    raw,
    normalized: canonical,
    kind,
    label: "UUID v8 (Custom RFC 9562)",
    version: `v${ver}`,
    variant,
    hexBytes,
    timestamp: null,
    fields: [
      { key: "customA", value: `0x${customA}`, bits: "48 bits" },
      { key: "customB", value: `0x${customB}`, bits: "12 bits" },
      { key: "customC", value: `0x${bytesToHexString(customCBytes)}`, bits: "62 bits" },
    ],
  }
}

export function inspectId(rawInput: string, options: InspectOptions = {}): InspectedIdResult {
  const raw = rawInput.trim()
  if (!raw) {
    return { ok: false, raw: rawInput, errorCode: "empty" }
  }

  const epochMs = options.snowflakeEpochMs ?? SNOWFLAKE_EPOCHS.twitter

  // 1. UUID check (v1-v8, NIL, MAX, optional urn:uuid:/braces/hyphenless 32-hex)
  const normalizedUuid = normalizeUuidString(raw)
  if (normalizedUuid) {
    return inspectNormalizedUuid(raw, normalizedUuid)
  }

  // 2. ULID check (26 Crockford Base32 chars)
  const upper = raw.toUpperCase()
  if (upper.length === 26 && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(upper)) {
    if (!/^[0-7]/.test(upper)) {
      return { ok: false, raw, errorCode: "ulidTimestampOverflow" }
    }
    const decoded = decodeUlid(upper)
    if (decoded) {
      return {
        ok: true,
        raw,
        normalized: decoded.canonical,
        kind: "ulid",
        label: "ULID (Crockford Base32)",
        version: "ULID 1.0",
        variant: "Crockford Base32 (128-bit)",
        timestamp: buildTimestampInfo(BigInt(decoded.timestampMs), "unix-ms-48"),
        hexBytes: decoded.uuidHex.replace(/-/g, ""),
        fields: [
          { key: "timestampPart", value: `${decoded.timestampPart} (${decoded.timestampMs} ms)`, bits: "48 bits" },
          { key: "randomPart", value: decoded.randomPart, bits: "80 bits" },
          { key: "randomHex", value: `0x${decoded.randomHex}`, bits: "80 bits" },
          { key: "uuidEquiv", value: decoded.uuidHex, bits: "128 bits" },
        ],
      }
    }
  }

  // 3. Snowflake 64-bit check (0x hex or positive decimal integer)
  if (/^-?\d+$/.test(raw)) {
    if (raw.startsWith("-")) {
      return { ok: false, raw, errorCode: "snowflakeOutOfRange" }
    }
    if (raw.length > 1 && raw.startsWith("0")) {
      return { ok: false, raw, errorCode: "unrecognized" }
    }
    const big = BigInt(raw)
    if (big > ID_TOOLKIT_LIMITS.maxSnowflakeValue) {
      return { ok: false, raw, errorCode: "snowflakeOutOfRange" }
    }
    const decoded = decodeSnowflake(big, epochMs)
    return {
      ok: true,
      raw,
      normalized: decoded.decimal,
      kind: "snowflake",
      label: "Snowflake 64-bit ID",
      version: "64-bit (1+41+5+5+12)",
      variant: `Epoch ${epochMs.toString()} ms`,
      timestamp: buildTimestampInfo(decoded.timestampMsBigInt, "snowflake-epoch-41", {
        rawTicks: decoded.deltaMs.toString(),
      }),
      binarySegments: decoded.binarySegments,
      exceedsJsSafeInteger: decoded.exceedsJsSafeInteger,
      snowflakeDecimal: decoded.decimal,
      snowflakeHex: decoded.hex,
      fields: [
        { key: "deltaMs", value: `${decoded.deltaMs.toString()} ms`, bits: "41 bits" },
        { key: "datacenterId", value: String(decoded.datacenterId), bits: "5 bits" },
        { key: "workerId", value: String(decoded.workerId), bits: "5 bits" },
        { key: "sequence", value: String(decoded.sequence), bits: "12 bits" },
        { key: "snowflakeHex", value: decoded.hex, bits: "64 bits" },
      ],
    }
  }

  if (/^0[xX][0-9a-fA-F]+$/.test(raw)) {
    const hexPart = raw.slice(2)
    if (hexPart.length > 16) {
      return { ok: false, raw, errorCode: "snowflakeOutOfRange" }
    }
    const big = BigInt(raw)
    if (big > ID_TOOLKIT_LIMITS.maxSnowflakeValue) {
      return { ok: false, raw, errorCode: "snowflakeOutOfRange" }
    }
    const decoded = decodeSnowflake(big, epochMs)
    return {
      ok: true,
      raw,
      normalized: decoded.decimal,
      kind: "snowflake",
      label: "Snowflake 64-bit ID (Hex)",
      version: "64-bit (1+41+5+5+12)",
      variant: `Epoch ${epochMs.toString()} ms`,
      timestamp: buildTimestampInfo(decoded.timestampMsBigInt, "snowflake-epoch-41", {
        rawTicks: decoded.deltaMs.toString(),
      }),
      binarySegments: decoded.binarySegments,
      exceedsJsSafeInteger: decoded.exceedsJsSafeInteger,
      snowflakeDecimal: decoded.decimal,
      snowflakeHex: decoded.hex,
      fields: [
        { key: "deltaMs", value: `${decoded.deltaMs.toString()} ms`, bits: "41 bits" },
        { key: "datacenterId", value: String(decoded.datacenterId), bits: "5 bits" },
        { key: "workerId", value: String(decoded.workerId), bits: "5 bits" },
        { key: "sequence", value: String(decoded.sequence), bits: "12 bits" },
        { key: "snowflakeDecimal", value: decoded.decimal, bits: "64 bits" },
      ],
    }
  }

  return { ok: false, raw, errorCode: "unrecognized" }
}

export interface InspectBatchLineResult {
  lineNumber: number
  result: InspectedIdResult
}

export interface InspectBatchSummary {
  items: InspectBatchLineResult[]
  totalCount: number
  validCount: number
  invalidCount: number
}

export function inspectIdBatch(
  multilineInput: string,
  options: InspectOptions = {},
): InspectBatchSummary {
  if (multilineInput.length > ID_TOOLKIT_LIMITS.maxInspectChars) {
    throw new IdToolkitError("inspectInputTooLarge", String(ID_TOOLKIT_LIMITS.maxInspectChars))
  }

  const rawLines = multilineInput.split(/\r?\n/)
  const nonEmpty: Array<{ lineNumber: number; text: string }> = []
  for (let i = 0; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim()
    if (trimmed) {
      nonEmpty.push({ lineNumber: i + 1, text: trimmed })
    }
  }

  if (nonEmpty.length > ID_TOOLKIT_LIMITS.maxInspectLines) {
    throw new IdToolkitError("inspectTooManyLines", String(ID_TOOLKIT_LIMITS.maxInspectLines))
  }

  let validCount = 0
  let invalidCount = 0
  const items: InspectBatchLineResult[] = nonEmpty.map(({ lineNumber, text }) => {
    const result = inspectId(text, options)
    if (result.ok) validCount += 1
    else invalidCount += 1
    return { lineNumber, result }
  })

  return {
    items,
    totalCount: items.length,
    validCount,
    invalidCount,
  }
}

/**
 * Heuristic used by useIncomingInput to detect whether transferred text
 * contains one or more inspectable IDs (UUID / ULID / Snowflake).
 */
export function looksLikeInspectableIds(text: string): boolean {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 20)

  if (lines.length === 0) return false
  let matched = 0
  for (const line of lines) {
    const res = inspectId(line)
    if (res.ok) matched += 1
  }
  return matched > 0 && matched * 2 >= lines.length
}

/* -------------------------------------------------------------------------- */
/* 6. Export Helpers (.txt / .csv) & Built-in Samples                         */
/* -------------------------------------------------------------------------- */

function escapeCsvCell(raw: string, escapeFormulas = true): string {
  const safe = escapeFormulas && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
  return `"${safe.replace(/"/g, '""')}"`
}

export interface ExportGeneratedRow {
  index: number
  id: string
  type: IdGeneratorType
  extra?: string
}

export function formatGeneratedAsTxt(rows: ExportGeneratedRow[]): string {
  return rows.map((row) => row.id).join("\n")
}

export function formatGeneratedAsCsv(
  rows: ExportGeneratedRow[],
  options?: { escapeFormulas?: boolean },
): string {
  const escapeFormulas = options?.escapeFormulas ?? true
  const header = ["index", "type", "id", "detail"].join(",")
  const body = rows.map((row) =>
    [
      String(row.index),
      escapeCsvCell(row.type, escapeFormulas),
      escapeCsvCell(row.id, escapeFormulas),
      escapeCsvCell(row.extra ?? "", escapeFormulas),
    ].join(","),
  )
  return [header, ...body].join("\n")
}

export function formatInspectedAsCsv(
  items: InspectBatchLineResult[],
  options?: { escapeFormulas?: boolean },
): string {
  const escapeFormulas = options?.escapeFormulas ?? true
  const header = ["line", "status", "raw", "type", "version", "utc_iso", "unix_ms", "detail"].join(",")
  const body = items.map(({ lineNumber, result }) => {
    if (!result.ok) {
      return [
        String(lineNumber),
        "error",
        escapeCsvCell(result.raw, escapeFormulas),
        "",
        "",
        "",
        "",
        escapeCsvCell(result.errorCode, escapeFormulas),
      ].join(",")
    }
    const detail = result.fields.map((f) => `${f.key}=${f.value}`).join("; ")
    return [
      String(lineNumber),
      "ok",
      escapeCsvCell(result.raw, escapeFormulas),
      escapeCsvCell(result.kind, escapeFormulas),
      escapeCsvCell(result.version, escapeFormulas),
      escapeCsvCell(result.timestamp?.utcIso ?? "", escapeFormulas),
      escapeCsvCell(result.timestamp?.unixMsBigInt ?? "", escapeFormulas),
      escapeCsvCell(detail, escapeFormulas),
    ].join(",")
  })
  return [header, ...body].join("\n")
}

/** Built-in mixed multi-type sample for the Inspect & Decode tab */
export const MIXED_INSPECT_SAMPLE = [
  "0195b4a2-7c00-7d3a-8b1f-3c4d5e6f7a8b",
  "1ef0a1b2-3c4d-6e5f-8a9b-010203040506",
  "c4d3e5f0-a1b2-11ef-8a9b-010203040506",
  "01JPR4M8X0G7K9V2N3B4C5D6E7",
  "1903067891234567890",
  "0x1a69539d42801001",
  "2ed6657d-e927-568b-95e1-2665a8aea6a2",
  "00000000-0000-0000-0000-000000000000",
].join("\n")
