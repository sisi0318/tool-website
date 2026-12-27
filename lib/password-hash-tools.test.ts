import { argon2d, argon2i, argon2id } from "@noble/hashes/argon2.js"
import { describe, expect, it, vi } from "vitest"
import { bytesToHex } from "./binary"
import {
  derivePasswordHashInWorker,
  runPasswordHashWorkerTask,
  verifyPasswordHashInWorker,
} from "./password-hash-client"
import {
  base64StrictToBytes,
  bytesToBase64NoPad,
  constantTimeEqual,
  decodeInputBytes,
  derivePasswordHash,
  generateRandomSaltBytes,
  inspectPasswordHash,
  PASSWORD_HASH_LIMITS,
  PASSWORD_HASH_PRESETS,
  PasswordHashError,
  verifyPasswordHash,
} from "./password-hash-tools"

describe("password-hash-tools standard vectors", () => {
  it("matches RFC 7914 §11 PBKDF2-HMAC-SHA256 and PBKDF2-HMAC-SHA512 vectors", async () => {
    const v1 = await derivePasswordHash({
      algorithm: "pbkdf2-sha256",
      password: "password",
      salt: "salt",
      saltEncoding: "utf8",
      iterations: 2,
      hashLength: 32,
    })
    expect(v1.derivedKeyHex).toBe(
      "ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43",
    )

    const v2 = await derivePasswordHash({
      algorithm: "pbkdf2-sha256",
      password: "password",
      salt: "salt",
      saltEncoding: "utf8",
      iterations: 4096,
      hashLength: 32,
    })
    expect(v2.derivedKeyHex).toBe(
      "c5e478d59288c841aa530db6845c4c8d962893a001ce4e11a4963873aa98134a",
    )

    const v512 = await derivePasswordHash({
      algorithm: "pbkdf2-sha512",
      password: "password",
      salt: "salt",
      saltEncoding: "utf8",
      iterations: 2,
      hashLength: 64,
    })
    expect(v512.derivedKeyHex).toBe(
      "e1d9c16aa681708a45f5c7c4e215ceb66e011a2e9f0040713f18aefdb866d53cf76cab2868a39b9f7840edce4fef5a82be67335c77a6068e04112754f27ccf4e",
    )
  })

  it("matches RFC 5869 HKDF-SHA256 test cases 1 and 3", async () => {
    const tc1 = await derivePasswordHash({
      algorithm: "hkdf-sha256",
      password: "0b".repeat(22),
      passwordEncoding: "hex",
      salt: "000102030405060708090a0b0c",
      saltEncoding: "hex",
      info: "f0f1f2f3f4f5f6f7f8f9",
      infoEncoding: "hex",
      hashLength: 42,
    })
    expect(tc1.derivedKeyHex).toBe(
      "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865",
    )

    const tc3 = await derivePasswordHash({
      algorithm: "hkdf-sha256",
      password: "0b".repeat(22),
      passwordEncoding: "hex",
      salt: "",
      saltEncoding: "hex",
      info: "",
      infoEncoding: "hex",
      hashLength: 42,
    })
    expect(tc3.derivedKeyHex).toBe(
      "8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8",
    )
  })

  it("matches RFC 7914 Scrypt vector", async () => {
    const res = await derivePasswordHash({
      algorithm: "scrypt",
      password: "pleaseletmein",
      salt: "SodiumChloride",
      saltEncoding: "utf8",
      costFactor: 16384,
      blockSize: 8,
      parallelism: 1,
      hashLength: 64,
    })
    expect(res.derivedKeyHex).toBe(
      "7023bdcb3afd7348461c06cd81fd38ebfda8fbba904f8e3ea9b543f6545da1f2d5432955613f0fcf62d49705242a9af9e61e85dc0d651e40dfcf017b45575887",
    )
    expect(res.encoded.startsWith("$scrypt$ln=14,r=8,p=1$")).toBe(true)
  })

  it("cross-verifies Argon2id, Argon2i, and Argon2d against @noble/hashes reference", async () => {
    const pwBytes = new TextEncoder().encode("hunter2-口令测试")
    const saltBytes = new TextEncoder().encode("0123456789abcdef")

    for (const [algo, nobleFn] of [
      ["argon2id", argon2id],
      ["argon2i", argon2i],
      ["argon2d", argon2d],
    ] as const) {
      const derived = await derivePasswordHash({
        algorithm: algo,
        password: "hunter2-口令测试",
        salt: "0123456789abcdef",
        saltEncoding: "utf8",
        memorySize: 64,
        iterations: 2,
        parallelism: 2,
        hashLength: 32,
      })
      const expected = bytesToHex(
        nobleFn(pwBytes, saltBytes, { m: 64, t: 2, p: 2, dkLen: 32 }),
      )
      expect(derived.derivedKeyHex).toBe(expected)
      expect(derived.encoded).toMatch(new RegExp(`^\\$${algo}\\$v=19\\$m=64,t=2,p=2\\$`))
    }
  })

  it("verifies external $2a$, $2b$, and $2y$ Bcrypt hashes", async () => {
    const php2y = "$2y$05$bvIG6Nmid91Mu9RcmmWZfO5HJIMCT8riNW0hEp8f6/FuA2/mHZFpe"
    const parsed2y = inspectPasswordHash(php2y)
    expect(parsed2y.algorithm).toBe("bcrypt")
    expect(parsed2y.variant).toBe("2y")
    expect(parsed2y.parameters.costFactor).toBe(5)
    expect(parsed2y.parameters.rounds).toBe(32)
    expect(parsed2y.salt.byteLength).toBe(16)
    expect(parsed2y.hash.byteLength).toBe(23)

    const ok = await verifyPasswordHash({ encoded: php2y, password: "password" })
    expect(ok.matched).toBe(true)

    const bad = await verifyPasswordHash({ encoded: php2y, password: "wrong-password" })
    expect(bad.matched).toBe(false)
  })
})

describe("password-hash-tools round-trip & encoding formats", () => {
  it("round-trips derive -> inspect -> verify across all supported algorithms", async () => {
    const salt16Hex = "00112233445566778899aabbccddeeff"
    const cases = [
      {
        algorithm: "argon2id" as const,
        memorySize: 128,
        iterations: 2,
        parallelism: 1,
        hashLength: 32,
      },
      {
        algorithm: "argon2i" as const,
        memorySize: 128,
        iterations: 2,
        parallelism: 1,
        hashLength: 32,
      },
      {
        algorithm: "argon2d" as const,
        memorySize: 128,
        iterations: 2,
        parallelism: 1,
        hashLength: 32,
      },
      {
        algorithm: "bcrypt" as const,
        costFactor: 4,
        bcryptVariant: "2b" as const,
      },
      {
        algorithm: "bcrypt" as const,
        costFactor: 4,
        bcryptVariant: "2a" as const,
      },
      {
        algorithm: "scrypt" as const,
        costFactor: 1024,
        blockSize: 8,
        parallelism: 1,
        hashLength: 32,
      },
      {
        algorithm: "pbkdf2-sha256" as const,
        iterations: 2500,
        hashLength: 32,
      },
      {
        algorithm: "pbkdf2-sha512" as const,
        iterations: 2500,
        hashLength: 64,
      },
      {
        algorithm: "hkdf-sha256" as const,
        hashLength: 32,
        info: "session-encryption-v1",
      },
      {
        algorithm: "hkdf-sha512" as const,
        hashLength: 48,
      },
    ]

    for (const item of cases) {
      const result = await derivePasswordHash({
        ...item,
        password: "S3cur3-口令!🔑",
        salt: salt16Hex,
        saltEncoding: "hex",
      })

      expect(result.elapsedMs).toBeGreaterThanOrEqual(0)
      expect(result.saltHex).toBe(salt16Hex)

      const parsed = inspectPasswordHash(result.encoded)
      expect(parsed.algorithm).toBe(item.algorithm)
      expect(parsed.withinSafetyLimits).toBe(true)
      expect(parsed.salt.hex).toBe(salt16Hex)
      expect(parsed.hash.hex).toBe(result.derivedKeyHex)

      const verified = await verifyPasswordHash({
        encoded: result.encoded,
        password: "S3cur3-口令!🔑",
      })
      expect(verified.matched, `${item.algorithm} should match`).toBe(true)

      const rejected = await verifyPasswordHash({
        encoded: result.encoded,
        password: "S3cur3-口令!🔓",
      })
      expect(rejected.matched, `${item.algorithm} should reject wrong password`).toBe(false)
    }
  })

  it("supports Base64 salt input, Argon2 v=16 PHC strings, Scrypt n= format, and Passlib PBKDF2 MCF", async () => {
    const saltBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])
    const b64Salt = "AQIDBAUGBwgJCgsMDQ4PEA=="
    expect(decodeInputBytes(b64Salt, "base64")).toEqual(saltBytes)

    // Argon2 v=16 legacy PHC
    const v16Tag = argon2id(new TextEncoder().encode("legacy-pass"), saltBytes, {
      m: 64,
      t: 2,
      p: 1,
      dkLen: 32,
      version: 0x10,
    })
    const v16Encoded = `$argon2id$v=16$m=64,t=2,p=1$${bytesToBase64NoPad(saltBytes)}$${bytesToBase64NoPad(v16Tag)}`
    const v16Parsed = inspectPasswordHash(v16Encoded)
    expect(v16Parsed.version).toBe(16)
    const v16Verified = await verifyPasswordHash({ encoded: v16Encoded, password: "legacy-pass" })
    expect(v16Verified.matched).toBe(true)

    // Scrypt with explicit n= parameter
    const scryptDerived = await derivePasswordHash({
      algorithm: "scrypt",
      password: "alpha",
      salt: b64Salt,
      saltEncoding: "base64",
      costFactor: 1024,
      blockSize: 4,
      parallelism: 1,
      hashLength: 32,
    })
    const scryptNFormat = scryptDerived.encoded.replace("$ln=10,", "$n=1024,")
    expect(inspectPasswordHash(scryptNFormat).parameters.costFactor).toBe(1024)
    expect((await verifyPasswordHash({ encoded: scryptNFormat, password: "alpha" })).matched).toBe(
      true,
    )

    // Passlib PBKDF2 MCF ($pbkdf2-sha256$rounds$ab64salt$ab64hash)
    const pbkdf2Std = await derivePasswordHash({
      algorithm: "pbkdf2-sha256",
      password: "passlib-secret",
      salt: b64Salt,
      saltEncoding: "base64",
      iterations: 1200,
      hashLength: 32,
    })
    const [, , , rawSaltSeg, rawHashSeg] = pbkdf2Std.encoded.split("$")
    const passlibMcf = `$pbkdf2-sha256$1200$${rawSaltSeg.replace(/\+/g, ".")}$${rawHashSeg.replace(/\+/g, ".")}`
    const parsedPasslib = inspectPasswordHash(passlibMcf)
    expect(parsedPasslib.format).toBe("mcf-passlib")
    expect(parsedPasslib.parameters.iterations).toBe(1200)
    expect(
      (await verifyPasswordHash({ encoded: passlibMcf, password: "passlib-secret" })).matched,
    ).toBe(true)
  })

  it("generates CSPRNG salts and performs constant-time comparison", () => {
    const s1 = generateRandomSaltBytes(16)
    const s2 = generateRandomSaltBytes(16)
    expect(s1.byteLength).toBe(16)
    expect(s2.byteLength).toBe(16)
    expect(constantTimeEqual(s1, s1)).toBe(true)
    expect(constantTimeEqual(s1, s2)).toBe(false)
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false)
    expect(PASSWORD_HASH_PRESETS.length).toBeGreaterThanOrEqual(15)
  })
})

describe("password-hash-tools defensive bounds & safety interception", () => {
  const validSalt16Hex = "00112233445566778899aabbccddeeff"

  it("rejects empty, overlong, and >72-byte Bcrypt passwords", async () => {
    await expect(
      derivePasswordHash({
        algorithm: "argon2id",
        password: "",
        salt: validSalt16Hex,
        saltEncoding: "hex",
      }),
    ).rejects.toMatchObject({ code: "emptyPassword" })

    // 25 CJK chars = 75 UTF-8 bytes (> 72 Bcrypt byte limit)
    await expect(
      derivePasswordHash({
        algorithm: "bcrypt",
        password: "密".repeat(25),
        salt: validSalt16Hex,
        saltEncoding: "hex",
        costFactor: 4,
      }),
    ).rejects.toMatchObject({ code: "bcryptPasswordTooLong" })

    await expect(
      derivePasswordHash({
        algorithm: "argon2id",
        password: "a".repeat(PASSWORD_HASH_LIMITS.maxPasswordBytes + 1),
        salt: validSalt16Hex,
        saltEncoding: "hex",
      }),
    ).rejects.toMatchObject({ code: "passwordTooLong" })

    // Bcrypt rejects NUL (0x00) bytes in both derive and verify to prevent C-string truncation
    await expect(
      derivePasswordHash({
        algorithm: "bcrypt",
        password: "abc\u0000def",
        salt: validSalt16Hex,
        saltEncoding: "hex",
        costFactor: 4,
      }),
    ).rejects.toMatchObject({ code: "bcryptPasswordContainsNull" })

    await expect(
      derivePasswordHash({
        algorithm: "bcrypt",
        password: "610062",
        passwordEncoding: "hex",
        salt: validSalt16Hex,
        saltEncoding: "hex",
        costFactor: 4,
      }),
    ).rejects.toMatchObject({ code: "bcryptPasswordContainsNull" })

    await expect(
      verifyPasswordHash({
        encoded: "$2y$05$bvIG6Nmid91Mu9RcmmWZfO5HJIMCT8riNW0hEp8f6/FuA2/mHZFpe",
        password: "password\u0000extra",
      }),
    ).rejects.toMatchObject({ code: "bcryptPasswordContainsNull" })
  })

  it("rejects pure-padding Base64, conflicting Scrypt ln/n, and mismatched PBKDF2 l= parameters", () => {
    expect(base64StrictToBytes("")).toEqual(new Uint8Array(0))
    for (const invalidB64 of ["=", "==", "===", "====", "QUJD=", "QUJD==", "QUJD===", "QUJD====", "Q=="]) {
      expect(() => base64StrictToBytes(invalidB64), `should reject "${invalidB64}"`).toThrowError(
        expect.objectContaining({ code: "invalidEncoding" }),
      )
    }

    // Scrypt cannot specify both ln= and n=
    expect(() =>
      inspectPasswordHash(
        "$scrypt$ln=14,n=16384,r=8,p=1$c2FsdC1kZW1vLTAxMjM0NQ$s8gFUQS9kTjfSd2m4Wx5wCMjGZHw2tikTg16pTEnE+I",
      ),
    ).toThrowError(expect.objectContaining({ code: "unsupportedHashFormat" }))

    // PBKDF2 l= validation
    const validPbkdf2WithL =
      "$pbkdf2-sha256$i=1200,l=32$c2FsdC1kZW1vLTAxMjM0NQ$fOcrZR9nmm9PqpR+3dbz0ScjMbrA3t24mtk/xs47fKY"
    expect(inspectPasswordHash(validPbkdf2WithL).parameters.hashLength).toBe(32)

    expect(() =>
      inspectPasswordHash(
        "$pbkdf2-sha256$i=1200,l=abc$c2FsdC1kZW1vLTAxMjM0NQ$fOcrZR9nmm9PqpR+3dbz0ScjMbrA3t24mtk/xs47fKY",
      ),
    ).toThrowError(expect.objectContaining({ code: "unsupportedHashFormat" }))

    expect(() =>
      inspectPasswordHash(
        "$pbkdf2-sha256$i=1200,l=999$c2FsdC1kZW1vLTAxMjM0NQ$fOcrZR9nmm9PqpR+3dbz0ScjMbrA3t24mtk/xs47fKY",
      ),
    ).toThrowError(expect.objectContaining({ code: "unsupportedHashFormat" }))

    expect(() =>
      inspectPasswordHash(
        "$pbkdf2-sha256$i=1200,t=1200$c2FsdC1kZW1vLTAxMjM0NQ$fOcrZR9nmm9PqpR+3dbz0ScjMbrA3t24mtk/xs47fKY",
      ),
    ).toThrowError(expect.objectContaining({ code: "unsupportedHashFormat" }))
  })

  it("enforces salt length, encoding validity, and OOM memory ceilings", async () => {
    await expect(
      derivePasswordHash({
        algorithm: "argon2id",
        password: "secret",
        salt: "not-valid-hex!",
        saltEncoding: "hex",
      }),
    ).rejects.toMatchObject({ code: "invalidEncoding" })

    await expect(
      derivePasswordHash({
        algorithm: "argon2id",
        password: "secret",
        salt: "short7b",
        saltEncoding: "utf8",
      }),
    ).rejects.toMatchObject({ code: "invalidSaltLength" })

    await expect(
      derivePasswordHash({
        algorithm: "bcrypt",
        password: "secret",
        salt: "0011223344556677",
        saltEncoding: "hex",
      }),
    ).rejects.toMatchObject({ code: "invalidSaltLength" })

    // Argon2 > 256 MiB ceiling
    await expect(
      derivePasswordHash({
        algorithm: "argon2id",
        password: "secret",
        salt: validSalt16Hex,
        saltEncoding: "hex",
        memorySize: PASSWORD_HASH_LIMITS.argon2MaxMemoryKiB + 1024,
      }),
    ).rejects.toMatchObject({ code: "memoryLimitExceeded" })

    // Scrypt 128 * N * r > 256 MiB ceiling (128 * 131072 * 32 = 512 MiB)
    await expect(
      derivePasswordHash({
        algorithm: "scrypt",
        password: "secret",
        salt: validSalt16Hex,
        saltEncoding: "hex",
        costFactor: 131072,
        blockSize: 32,
        parallelism: 1,
      }),
    ).rejects.toMatchObject({ code: "memoryLimitExceeded" })

    // Scrypt non-power-of-two N
    await expect(
      derivePasswordHash({
        algorithm: "scrypt",
        password: "secret",
        salt: validSalt16Hex,
        saltEncoding: "hex",
        costFactor: 10000,
        blockSize: 8,
        parallelism: 1,
      }),
    ).rejects.toMatchObject({ code: "invalidParameter" })
  })

  it("allows static inspection of extreme untrusted hashes while blocking unsafe local verification", async () => {
    const extremeArgon2 =
      "$argon2id$v=19$m=1048576,t=4,p=4$c2FsdC1kZW1vLTAxMjM0NQ$fOcrZR9nmm9PqpR+3dbz0ScjMbrA3t24mtk/xs47fKY"
    const parsedArgon2 = inspectPasswordHash(extremeArgon2)
    expect(parsedArgon2.withinSafetyLimits).toBe(false)
    expect(parsedArgon2.safetyIssue).toBe("memoryLimitExceeded")
    expect(parsedArgon2.parameters.memoryKiB).toBe(1_048_576)

    await expect(
      verifyPasswordHash({ encoded: extremeArgon2, password: "test" }),
    ).rejects.toMatchObject({ code: "memoryLimitExceeded" })

    const extremeBcrypt = "$2b$24$a0DqbAziXUztJR.vKhKyLOFrzEtm6Wi6SeZ9sAFwh46tj/NWNdZBm"
    const parsedBcrypt = inspectPasswordHash(extremeBcrypt)
    expect(parsedBcrypt.withinSafetyLimits).toBe(false)
    expect(parsedBcrypt.safetyIssue).toBe("unsafeVerifyParameters")

    await expect(
      verifyPasswordHash({ encoded: extremeBcrypt, password: "test" }),
    ).rejects.toMatchObject({ code: "unsafeVerifyParameters" })

    expect(() => inspectPasswordHash("not-a-hash-string")).toThrowError(PasswordHashError)
  })
})

describe("password-hash-client Worker task wrapper", () => {
  const noWorkerFactory = (): Worker => {
    throw new Error("Worker unavailable in Node test environment")
  }

  it("falls back cleanly when Worker constructor is unavailable", async () => {
    const derived = await derivePasswordHashInWorker(
      {
        algorithm: "hkdf-sha256",
        password: "master-secret",
        salt: "00112233445566778899aabbccddeeff",
        saltEncoding: "hex",
        hashLength: 32,
      },
      undefined,
      noWorkerFactory,
    )
    expect(derived.derivedKeyHex).toHaveLength(64)

    const verified = await verifyPasswordHashInWorker(
      {
        encoded: derived.encoded,
        password: "master-secret",
      },
      undefined,
      noWorkerFactory,
    )
    expect(verified.matched).toBe(true)
  })

  it("terminates active Worker immediately on AbortSignal cancellation and timeout", async () => {
    const terminate = vi.fn()
    const hangingWorkerFactory = () =>
      ({
        onmessage: null,
        onerror: null,
        postMessage: vi.fn(),
        terminate,
      }) as unknown as Worker

    const controller = new AbortController()
    const pending = runPasswordHashWorkerTask(
      {
        action: "derive",
        payload: {
          algorithm: "argon2id",
          password: "secret",
          salt: "00112233445566778899aabbccddeeff",
          saltEncoding: "hex",
        },
      },
      { signal: controller.signal },
      hangingWorkerFactory,
    )

    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: "cancelled" })
    expect(terminate).toHaveBeenCalledTimes(1)

    const terminateTimeout = vi.fn()
    const timedOutTask = runPasswordHashWorkerTask(
      {
        action: "derive",
        payload: {
          algorithm: "argon2id",
          password: "secret",
          salt: "00112233445566778899aabbccddeeff",
          saltEncoding: "hex",
        },
      },
      { timeoutMs: 15 },
      () =>
        ({
          onmessage: null,
          onerror: null,
          postMessage: vi.fn(),
          terminate: terminateTimeout,
        }) as unknown as Worker,
    )

    await expect(timedOutTask).rejects.toMatchObject({ code: "timeout" })
    expect(terminateTimeout).toHaveBeenCalledTimes(1)
  })
})
