import { describe, expect, it } from "vitest"
import { MAX as UUID_MAX, NIL as UUID_NIL, validate as uuidValidate, version as uuidVersion } from "uuid"

import {
  calculateNanoIdEntropy,
  convertUuidV1V6,
  createUlidMonotonicGenerator,
  decodeSnowflake,
  decodeUlid,
  encodeSnowflake,
  encodeUlid,
  formatCollisionDuration,
  formatGeneratedAsCsv,
  formatGeneratedAsTxt,
  formatIdOutput,
  formatInspectedAsCsv,
  formatRelativeTime,
  generateDeterministicUuidBatch,
  generateNanoIdBatch,
  generateSnowflakeBatch,
  generateUlidBatch,
  generateUuidV4Batch,
  generateUuidV6Batch,
  generateUuidV7Batch,
  ID_TOOLKIT_LIMITS,
  IdToolkitError,
  inspectId,
  inspectIdBatch,
  looksLikeInspectableIds,
  MIXED_INSPECT_SAMPLE,
  NANOID_ALPHABETS,
  normalizeNanoIdAlphabet,
  normalizeUuidString,
  SNOWFLAKE_EPOCHS,
  UUID_NAMESPACES,
} from "./id-toolkit-tools"

describe("UUID generation & RFC 9562 test vectors", () => {
  it("matches RFC 9562 Appendix A standard test vectors for UUID v3 (MD5) and v5 (SHA-1)", () => {
    const v3Results = generateDeterministicUuidBatch({
      version: "v3",
      namespace: UUID_NAMESPACES.DNS,
      names: ["www.example.com"],
    })
    expect(v3Results).toEqual([
      {
        name: "www.example.com",
        uuid: "5df41881-3aed-3515-88a7-2f4a814cf09e",
      },
    ])

    const v5Results = generateDeterministicUuidBatch({
      version: "v5",
      namespace: UUID_NAMESPACES.DNS,
      names: ["www.example.com", ""],
    })
    expect(v5Results[0]).toEqual({
      name: "www.example.com",
      uuid: "2ed6657d-e927-568b-95e1-2665a8aea6a2",
    })
    expect(uuidValidate(v5Results[1].uuid)).toBe(true)
    expect(uuidVersion(v5Results[1].uuid)).toBe(5)
  })

  it("supports custom namespaces (including urn:uuid: / compact 32-hex) and rejects invalid namespaces", () => {
    const customNs = "0195b4a27c007d3a8b1f3c4d5e6f7a8b"
    const res = generateDeterministicUuidBatch({
      version: "v5",
      namespace: `urn:uuid:${customNs}`,
      names: ["order-1", "order-2"],
    })
    expect(res).toHaveLength(2)
    expect(res[0].uuid).not.toBe(res[1].uuid)
    expect(uuidVersion(res[0].uuid)).toBe(5)

    expect(() =>
      generateDeterministicUuidBatch({
        version: "v5",
        namespace: "not-a-uuid",
        names: ["a"],
      }),
    ).toThrow(IdToolkitError)

    expect(() =>
      generateDeterministicUuidBatch({
        version: "v3",
        namespace: UUID_NAMESPACES.URL,
        names: [],
      }),
    ).toThrow(IdToolkitError)
  })

  it("generates time-ordered UUID v7 with exact timestamp roundtrip and strict monotonicity", () => {
    const fixedTs = 1_742_492_171_264 // 2025-03-20T17:36:11.264Z
    const batch = generateUuidV7Batch({ count: 25, timestampMs: fixedTs })
    expect(batch).toHaveLength(25)

    for (let i = 0; i < batch.length; i++) {
      expect(uuidValidate(batch[i])).toBe(true)
      expect(uuidVersion(batch[i])).toBe(7)
      const inspected = inspectId(batch[i])
      expect(inspected.ok).toBe(true)
      if (inspected.ok) {
        expect(inspected.kind).toBe("uuid-v7")
        expect(inspected.timestamp?.unixMs).toBe(fixedTs)
        expect(inspected.timestamp?.utcIso).toBe("2025-03-20T17:36:11.264Z")
      }
      if (i > 0) {
        expect(batch[i] > batch[i - 1]).toBe(true)
      }
    }
  })

  it("generates UUID v6 with exact millisecond roundtrip and lossless v1 <-> v6 conversion (RFC 9562 A.1/A.5)", () => {
    const rfcV1 = "c232ab00-9414-11ec-b3c8-9f6bdeced846"
    const rfcV6 = "1ec9414c-232a-6b00-b3c8-9f6bdeced846"

    const v1To6 = convertUuidV1V6(rfcV1)
    expect(v1To6.sourceVersion).toBe(1)
    expect(v1To6.targetVersion).toBe(6)
    expect(v1To6.converted).toBe(rfcV6)

    const v6To1 = convertUuidV1V6(rfcV6)
    expect(v6To1.sourceVersion).toBe(6)
    expect(v6To1.targetVersion).toBe(1)
    expect(v6To1.converted).toBe(rfcV1)

    const inspectedV1 = inspectId(rfcV1)
    const inspectedV6 = inspectId(rfcV6)
    expect(inspectedV1.ok && inspectedV6.ok).toBe(true)
    if (inspectedV1.ok && inspectedV6.ok) {
      expect(inspectedV1.timestamp?.utcIso).toBe("2022-02-22T19:22:22.000Z")
      expect(inspectedV6.timestamp?.utcIso).toBe("2022-02-22T19:22:22.000Z")
      expect(inspectedV1.timestamp?.rawTicks).toBe(inspectedV6.timestamp?.rawTicks)
      expect(inspectedV1.v1v6Counterpart?.value).toBe(rfcV6)
      expect(inspectedV6.v1v6Counterpart?.value).toBe(rfcV1)
    }

    const fixedTs = 1_710_000_123_456
    const generatedV6 = generateUuidV6Batch({ count: 5, timestampMs: fixedTs })
    for (const id of generatedV6) {
      expect(uuidVersion(id)).toBe(6)
      const parsed = inspectId(id)
      expect(parsed.ok).toBe(true)
      if (parsed.ok) {
        expect(parsed.timestamp?.unixMs).toBe(fixedTs)
        expect(parsed.v1v6Counterpart?.targetVersion).toBe(1)
        const roundtripped = convertUuidV1V6(parsed.v1v6Counterpart!.value)
        expect(roundtripped.converted).toBe(id)
      }
    }

    // Non-v1/v6 UUID cannot be converted
    const v4 = generateUuidV4Batch(1)[0]
    expect(() => convertUuidV1V6(v4)).toThrow(IdToolkitError)
  })

  it("formats negative pre-1970 unixSeconds accurately for UUID v6/v1 timestamps", () => {
    const cases: Array<{ ms: number; expectedSeconds: string; expectedIso: string }> = [
      { ms: -100, expectedSeconds: "-0.100", expectedIso: "1969-12-31T23:59:59.900Z" },
      { ms: -500, expectedSeconds: "-0.500", expectedIso: "1969-12-31T23:59:59.500Z" },
      { ms: -1000, expectedSeconds: "-1", expectedIso: "1969-12-31T23:59:59.000Z" },
      { ms: -1500, expectedSeconds: "-1.500", expectedIso: "1969-12-31T23:59:58.500Z" },
    ]

    for (const item of cases) {
      const [id] = generateUuidV6Batch({ count: 1, timestampMs: item.ms })
      const parsed = inspectId(id)
      expect(parsed.ok).toBe(true)
      if (parsed.ok) {
        expect(parsed.timestamp?.unixMs).toBe(item.ms)
        expect(parsed.timestamp?.unixMsBigInt).toBe(String(item.ms))
        expect(parsed.timestamp?.unixSeconds).toBe(item.expectedSeconds)
        expect(parsed.timestamp?.utcIso).toBe(item.expectedIso)
      }
    }
  })

  it("enforces batch limits and formatting options", () => {
    expect(() => generateUuidV4Batch(0)).toThrow(IdToolkitError)
    expect(() => generateUuidV4Batch(ID_TOOLKIT_LIMITS.maxBatchCount + 1)).toThrow(IdToolkitError)
    expect(() => generateUuidV7Batch({ count: 1, timestampMs: -1 })).toThrow(IdToolkitError)
    expect(() => generateUuidV7Batch({ count: 1, timestampMs: ID_TOOLKIT_LIMITS.maxUint48Ms + 1 })).toThrow(
      IdToolkitError,
    )

    const sample = "0195b4a2-7c00-7d3a-8b1f-3c4d5e6f7a8b"
    expect(formatIdOutput(sample, { uppercase: true, stripHyphens: true, kind: "uuid-v7" })).toBe(
      "0195B4A27C007D3A8B1F3C4D5E6F7A8B",
    )
    // NanoID must never be case-mutated
    expect(formatIdOutput("aBcDeFgH", { uppercase: true, kind: "nanoid" })).toBe("aBcDeFgH")
  })
})

describe("ULID encoding, decoding, and monotonic ordering", () => {
  it("encodes and decodes Crockford Base32 accurately including boundary timestamps", () => {
    const minUlid = encodeUlid(0, BigInt(0))
    expect(minUlid).toBe("00000000000000000000000000")
    expect(decodeUlid(minUlid)?.timestampMs).toBe(0)

    const maxUlid = encodeUlid(
      ID_TOOLKIT_LIMITS.maxUint48Ms,
      (BigInt(1) << BigInt(80)) - BigInt(1),
    )
    expect(maxUlid).toBe("7ZZZZZZZZZZZZZZZZZZZZZZZZZ")
    expect(decodeUlid(maxUlid)?.timestampMs).toBe(ID_TOOLKIT_LIMITS.maxUint48Ms)

    const ts = 1_469_918_176_385
    const ulid = encodeUlid(ts, BigInt("0x1234567890abcdef1234"))
    const decoded = decodeUlid(ulid)
    expect(decoded).not.toBeNull()
    expect(decoded?.timestampMs).toBe(ts)
    expect(decoded?.randomHex).toBe("1234567890abcdef1234")
    expect(decoded?.uuidHex).toHaveLength(36)
  })

  it("maintains strict lexicographical monotonicity within the same millisecond", () => {
    const fixedTs = 1_750_000_000_000
    const batch = generateUlidBatch({ count: 50, monotonic: true, timestampMs: fixedTs })
    expect(batch).toHaveLength(50)

    for (let i = 0; i < batch.length; i++) {
      const decoded = decodeUlid(batch[i])
      expect(decoded?.timestampMs).toBe(fixedTs)
      if (i > 0) {
        expect(batch[i] > batch[i - 1]).toBe(true)
      }
    }
  })

  it("guards against 80-bit random overflow in monotonic mode", () => {
    const allOnesRng = (len: number) => new Uint8Array(len).fill(0xff)
    const gen = createUlidMonotonicGenerator({ randomBytes: allOnesRng })
    const first = gen.next(1_750_000_000_000)
    expect(first.endsWith("ZZZZZZZZZZZZZZZZ")).toBe(true)
    expect(() => gen.next(1_750_000_000_000)).toThrow(IdToolkitError)
    try {
      gen.next(1_750_000_000_000)
    } catch (err) {
      expect((err as IdToolkitError).code).toBe("ulidMonotonicOverflow")
    }
  })

  it("rejects forbidden Crockford characters (I, L, O, U) and >48-bit timestamp overflow", () => {
    expect(decodeUlid("01JPR4M8X0G7K9V2N3B4C5D6EI")).toBeNull()
    expect(decodeUlid("01JPR4M8X0G7K9V2N3B4C5D6EL")).toBeNull()
    expect(decodeUlid("01JPR4M8X0G7K9V2N3B4C5D6EO")).toBeNull()
    expect(decodeUlid("01JPR4M8X0G7K9V2N3B4C5D6EU")).toBeNull()

    const overflowRes = inspectId("80000000000000000000000000")
    expect(overflowRes.ok).toBe(false)
    if (!overflowRes.ok) {
      expect(overflowRes.errorCode).toBe("ulidTimestampOverflow")
    }
  })
})

describe("NanoID unbiased rejection sampling & entropy", () => {
  it("uses bitmask rejection sampling without modulo bias", () => {
    // Alphabet of size 3 ("abc") -> mask = 3 (binary 11).
    // Bytes with (b & 3) === 3 MUST be rejected instead of wrapped via % 3!
    const scriptedBytes = Uint8Array.from([
      0x03, // masked=3 -> REJECT
      0x07, // masked=3 -> REJECT
      0xff, // masked=3 -> REJECT
      0x00, // masked=0 -> 'a'
      0x01, // masked=1 -> 'b'
      0x02, // masked=2 -> 'c'
      0x0b, // masked=3 -> REJECT
      0x06, // masked=2 -> 'c'
      0x04, // masked=0 -> 'a'
      0x05, // masked=1 -> 'b'
    ])
    let cursor = 0
    const rng = (len: number) => {
      const out = new Uint8Array(len)
      for (let i = 0; i < len; i++) {
        out[i] = scriptedBytes[cursor % scriptedBytes.length]
        cursor += 1
      }
      return out
    }

    const { ids } = generateNanoIdBatch({
      count: 1,
      length: 6,
      alphabet: "abc",
      randomBytes: rng,
    })
    expect(ids[0]).toBe("abccab")
  })

  it("deduplicates custom alphabets and validates bounds", () => {
    const normalized = normalizeNanoIdAlphabet("aabbcc1122")
    expect(normalized.alphabet).toBe("abc12")
    expect(normalized.originalLength).toBe(10)
    expect(normalized.uniqueLength).toBe(5)
    expect(normalized.removedDuplicates).toBe(5)

    expect(() => normalizeNanoIdAlphabet("aaaaa")).toThrow(IdToolkitError)
    expect(() => generateNanoIdBatch({ length: 3 })).toThrow(IdToolkitError)
    expect(() => generateNanoIdBatch({ length: 129 })).toThrow(IdToolkitError)
  })

  it("counts Unicode code points accurately for surrogate-pair (Emoji) alphabets with odd lengths", () => {
    const { ids, alphabetInfo } = generateNanoIdBatch({
      count: 10,
      length: 5,
      alphabet: "😀😎🚀😀",
    })
    expect(alphabetInfo.uniqueLength).toBe(3)
    expect(alphabetInfo.removedDuplicates).toBe(1)
    expect(ids).toHaveLength(10)
    for (const id of ids) {
      const codePoints = Array.from(id)
      expect(codePoints).toHaveLength(5)
      for (const cp of codePoints) {
        expect(["😀", "😎", "🚀"]).toContain(cp)
      }
    }
  })

  it("calculates exact entropy bits and collision durations", () => {
    // Standard NanoID: 21 chars from 64-char alphabet = 21 * 6 = 126 bits exact
    // 1% collision bound: n ≈ 1.31e18 IDs => ~41 million years at 1,000 IDs/s, ~41 thousand years at 1M IDs/s
    const stats = calculateNanoIdEntropy(21, NANOID_ALPHABETS.urlSafe.length)
    expect(stats.entropyBits).toBeCloseTo(126, 10)
    expect(formatCollisionDuration(stats.log10SecondsAt1kPerSec, "en")).toContain("million years")
    expect(formatCollisionDuration(stats.log10SecondsAt1kPerSec, "zh")).toContain("百万年")
    expect(formatCollisionDuration(stats.log10SecondsAt1mPerSec, "en")).toContain("thousand years")

    // Short hex ID: 4 chars from 16-char alphabet = 16 bits
    const shortStats = calculateNanoIdEntropy(4, 16)
    expect(shortStats.entropyBits).toBeCloseTo(16, 10)
    expect(shortStats.idsFor1Percent).toBeGreaterThan(20)
    expect(shortStats.idsFor1Percent).toBeLessThan(60)
  })
})

describe("Snowflake 64-bit strict BigInt encode/decode", () => {
  it("losslessly roundtrips 64-bit IDs far exceeding Number.MAX_SAFE_INTEGER", () => {
    const ts = BigInt("1780000123456") // 2026
    const generated = encodeSnowflake({
      epochMs: SNOWFLAKE_EPOCHS.twitter,
      timestampMs: ts,
      datacenterId: 29,
      workerId: 17,
      sequence: 4093, // odd non-zero low bits that JS Number would corrupt!
    })

    expect(generated.exceedsJsSafeInteger).toBe(true)
    expect(generated.value > BigInt(Number.MAX_SAFE_INTEGER)).toBe(true)
    // Verify Number() would indeed have lost precision on this exact value
    expect(BigInt(Number(generated.value))).not.toBe(generated.value)

    // Decode from decimal string via inspectId
    const inspectedDec = inspectId(generated.decimal, { snowflakeEpochMs: SNOWFLAKE_EPOCHS.twitter })
    expect(inspectedDec.ok).toBe(true)
    if (inspectedDec.ok) {
      expect(inspectedDec.kind).toBe("snowflake")
      expect(inspectedDec.normalized).toBe(generated.decimal)
      expect(inspectedDec.timestamp?.unixMsBigInt).toBe(ts.toString())
      expect(inspectedDec.fields.find((f) => f.key === "datacenterId")?.value).toBe("29")
      expect(inspectedDec.fields.find((f) => f.key === "workerId")?.value).toBe("17")
      expect(inspectedDec.fields.find((f) => f.key === "sequence")?.value).toBe("4093")
    }

    // Decode from 0x hex string
    const inspectedHex = inspectId(generated.hex, { snowflakeEpochMs: SNOWFLAKE_EPOCHS.twitter })
    expect(inspectedHex.ok).toBe(true)
    if (inspectedHex.ok) {
      expect(inspectedHex.normalized).toBe(generated.decimal)
      expect(inspectedHex.timestamp?.unixMsBigInt).toBe(ts.toString())
    }

    // Re-decoding with Discord epoch shifts timestamp by exact epoch difference
    const withDiscord = decodeSnowflake(generated.value, SNOWFLAKE_EPOCHS.discord)
    expect(withDiscord.timestampMsBigInt - generated.timestampMsBigInt).toBe(
      SNOWFLAKE_EPOCHS.discord - SNOWFLAKE_EPOCHS.twitter,
    )
  })

  it("carries sequence overflow across 4095 -> 0 (+1ms) and rejects invalid bounds", () => {
    const baseTs = SNOWFLAKE_EPOCHS.discord + BigInt(10_000)
    const batch = generateSnowflakeBatch({
      count: 4,
      epochMs: SNOWFLAKE_EPOCHS.discord,
      timestampMs: baseTs,
      datacenterId: 3,
      workerId: 7,
      startSequence: 4094,
    })

    expect(batch.map((x) => x.sequence)).toEqual([4094, 4095, 0, 1])
    expect(batch.map((x) => x.timestampMsBigInt)).toEqual([
      baseTs,
      baseTs,
      baseTs + BigInt(1),
      baseTs + BigInt(1),
    ])
    // Strict ascending 64-bit order
    for (let i = 1; i < batch.length; i++) {
      expect(batch[i].value > batch[i - 1].value).toBe(true)
    }

    expect(() =>
      encodeSnowflake({
        epochMs: SNOWFLAKE_EPOCHS.twitter,
        timestampMs: SNOWFLAKE_EPOCHS.twitter - BigInt(1),
        datacenterId: 0,
        workerId: 0,
        sequence: 0,
      }),
    ).toThrow(IdToolkitError)

    expect(() =>
      encodeSnowflake({
        epochMs: SNOWFLAKE_EPOCHS.twitter,
        timestampMs: SNOWFLAKE_EPOCHS.twitter + ID_TOOLKIT_LIMITS.maxSnowflakeDeltaMs + BigInt(1),
        datacenterId: 0,
        workerId: 0,
        sequence: 0,
      }),
    ).toThrow(IdToolkitError)

    expect(() =>
      encodeSnowflake({
        epochMs: SNOWFLAKE_EPOCHS.twitter,
        timestampMs: SNOWFLAKE_EPOCHS.twitter + BigInt(100),
        datacenterId: 32,
        workerId: 0,
        sequence: 0,
      }),
    ).toThrow(IdToolkitError)
  })
})

describe("Universal batch inspector, incoming heuristic, and exports", () => {
  it("parses mixed multi-line IDs and reports per-line errors without aborting valid lines", () => {
    const input = [
      MIXED_INSPECT_SAMPLE,
      `{${UUID_MAX}}`,
      "9223372036854775808", // 2^63 -> signed 64-bit overflow
      "-42",
      "not-an-id-at-all",
    ].join("\n")

    const summary = inspectIdBatch(input, { snowflakeEpochMs: SNOWFLAKE_EPOCHS.twitter })
    expect(summary.totalCount).toBe(12)
    expect(summary.validCount).toBe(9)
    expect(summary.invalidCount).toBe(3)

    const kinds = summary.items.filter((x) => x.result.ok).map((x) => (x.result.ok ? x.result.kind : ""))
    expect(kinds).toContain("uuid-v7")
    expect(kinds).toContain("uuid-v6")
    expect(kinds).toContain("uuid-v1")
    expect(kinds).toContain("uuid-v5")
    expect(kinds).toContain("uuid-nil")
    expect(kinds).toContain("uuid-max")
    expect(kinds).toContain("ulid")
    expect(kinds).toContain("snowflake")

    const errors = summary.items
      .filter((x) => !x.result.ok)
      .map((x) => (!x.result.ok ? x.result.errorCode : ""))
    expect(errors).toEqual(["snowflakeOutOfRange", "snowflakeOutOfRange", "unrecognized"])
  })

  it("detects incoming inspectable IDs vs plain text accurately", () => {
    expect(looksLikeInspectableIds("0195b4a2-7c00-7d3a-8b1f-3c4d5e6f7a8b")).toBe(true)
    expect(looksLikeInspectableIds("01JPR4M8X0G7K9V2N3B4C5D6E7\n1903067891234567890")).toBe(true)
    expect(looksLikeInspectableIds("www.example.com")).toBe(false)
    expect(looksLikeInspectableIds("hello world\nfoo bar")).toBe(false)
    expect(looksLikeInspectableIds("   \n  ")).toBe(false)
  })

  it("normalizes UUID wrappers and formats exports safely against CSV formula injection", () => {
    expect(normalizeUuidString(`"${UUID_NIL}"`)).toBe(UUID_NIL)
    expect(normalizeUuidString(`urn:uuid:${UUID_MAX.toUpperCase()}`)).toBe(UUID_MAX)

    const txt = formatGeneratedAsTxt([
      { index: 1, id: "id-one", type: "uuid-v7" },
      { index: 2, id: "id-two", type: "uuid-v7" },
    ])
    expect(txt).toBe("id-one\nid-two")

    const csv = formatGeneratedAsCsv([
      { index: 1, id: "-abc123", type: "nanoid", extra: "=HYPERLINK(\"http://evil\")" },
    ])
    expect(csv).toContain(`"'-abc123"`)
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`)

    const inspected = inspectIdBatch("0195b4a2-7c00-7d3a-8b1f-3c4d5e6f7a8b\n=BAD")
    const inspectCsv = formatInspectedAsCsv(inspected.items)
    expect(inspectCsv).toContain("uuid-v7")
    expect(inspectCsv).toContain(`"'=BAD"`)
  })

  it("formats relative times cleanly in zh and en", () => {
    const now = 1_750_000_000_000
    expect(formatRelativeTime(now - 500, now, "zh")).toBe("刚刚")
    expect(formatRelativeTime(now - 500, now, "en")).toBe("just now")
    expect(formatRelativeTime(now - 120_000, now, "zh")).toBe("2 分钟前")
    expect(formatRelativeTime(now + 7_200_000, now, "en")).toBe("in 2 hours")
  })
})
