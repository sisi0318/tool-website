import crypto from "node:crypto"
import { describe, expect, it } from "vitest"

import {
  GM_CRYPTO_LIMITS,
  GmCryptoError,
  SM2_CURVE_N,
  SM2_CURVE_P,
  SM2_DEFAULT_USER_ID,
  constantTimeEqual,
  decodeSm2CipherAsn1Der,
  decodeSm2SignatureAsn1Der,
  decryptSm2,
  decryptSm4,
  deriveSm2PublicKey,
  encryptSm2,
  encryptSm4,
  generateSm2KeyPair,
  parseAndConvertSm2PublicKey,
  parseBase64Strict,
  parseHexStrict,
  signSm2,
  validateSm2PrivateKey,
  verifySm2,
} from "@/lib/gm-crypto-tools"

describe("GM/T 0002-2012 & RFC 8998 SM4 official test vectors", () => {
  it("matches GM/T 0002-2012 Appendix A.1 SM4-ECB single-block vector", () => {
    const key = "0123456789abcdeffedcba9876543210"
    const plaintext = "0123456789abcdeffedcba9876543210"
    const expectedCiphertext = "681edf34d206965e86b3e94f536e4246"

    const enc = encryptSm4({
      plaintext,
      plaintextEncoding: "hex",
      key,
      keyEncoding: "hex",
      mode: "ECB",
      padding: "none",
      outputEncoding: "hex",
    })
    expect(enc.output).toBe(expectedCiphertext)

    const dec = decryptSm4({
      ciphertext: expectedCiphertext,
      ciphertextEncoding: "hex",
      key,
      keyEncoding: "hex",
      mode: "ECB",
      padding: "none",
      outputEncoding: "hex",
    })
    expect(dec.plaintext).toBe(plaintext)
  })

  it("matches RFC 8998 Appendix A.1 SM4-GCM official test vector (encrypt & decrypt)", () => {
    const key = "0123456789abcdeffedcba9876543210"
    const nonce = "00001234567800000000abcd"
    const plaintext =
      "aaaaaaaaaaaaaaaabbbbbbbbbbbbbbbb" +
      "ccccccccccccccccdddddddddddddddd" +
      "eeeeeeeeeeeeeeeeffffffffffffffff" +
      "eeeeeeeeeeeeeeeeaaaaaaaaaaaaaaaa"
    const aad = "feedfacedeadbeeffeedfacedeadbeefabaddad2"
    const expectedCiphertext =
      "17f399f08c67d5ee19d0dc9969c4bb7d" +
      "5fd46fd3756489069157b282bb200735" +
      "d82710ca5c22f0ccfa7cbf93d496ac15" +
      "a56834cbcf98c397b4024a2691233b8d"
    const expectedTag = "83de3541e4c2b58177e065a9bf7b62ec"

    const enc = encryptSm4({
      plaintext,
      plaintextEncoding: "hex",
      key,
      keyEncoding: "hex",
      mode: "GCM",
      padding: "none",
      iv: nonce,
      ivEncoding: "hex",
      aad,
      aadEncoding: "hex",
      outputEncoding: "hex",
      gcmTagLayout: "appended",
    })

    expect(enc.ciphertextOnly).toBe(expectedCiphertext)
    expect(enc.tag).toBe(expectedTag)
    expect(enc.output).toBe(expectedCiphertext + expectedTag)

    // Decrypt appended layout
    const decAppended = decryptSm4({
      ciphertext: expectedCiphertext + expectedTag,
      ciphertextEncoding: "hex",
      key,
      keyEncoding: "hex",
      mode: "GCM",
      padding: "none",
      iv: nonce,
      ivEncoding: "hex",
      aad,
      aadEncoding: "hex",
      gcmTagLayout: "appended",
      outputEncoding: "hex",
    })
    expect(decAppended.plaintext).toBe(plaintext)
    expect(decAppended.tagVerified).toBe(true)

    // Decrypt detached layout
    const decDetached = decryptSm4({
      ciphertext: expectedCiphertext,
      ciphertextEncoding: "hex",
      key,
      keyEncoding: "hex",
      mode: "GCM",
      padding: "none",
      iv: nonce,
      ivEncoding: "hex",
      aad,
      aadEncoding: "hex",
      gcmTagLayout: "detached",
      gcmTag: expectedTag,
      gcmTagEncoding: "hex",
      outputEncoding: "hex",
    })
    expect(decDetached.plaintext).toBe(plaintext)
    expect(decDetached.tagVerified).toBe(true)
  })

  it("strictly rejects tampered SM4-GCM ciphertext, AAD, nonce, or tag", () => {
    const key = "0123456789abcdeffedcba9876543210"
    const nonce = "00001234567800000000abcd"
    const aad = "header-auth-v1"
    const enc = encryptSm4({
      plaintext: "Top secret GM payload 国密测试数据",
      plaintextEncoding: "utf8",
      key,
      keyEncoding: "hex",
      mode: "GCM",
      padding: "none",
      iv: nonce,
      ivEncoding: "hex",
      aad,
      aadEncoding: "utf8",
      outputEncoding: "hex",
      gcmTagLayout: "detached",
    })

    // Tamper ciphertext (flip last hex char)
    const tamperedCipher =
      enc.ciphertextOnly.slice(0, -1) + (enc.ciphertextOnly.endsWith("0") ? "1" : "0")
    expect(() =>
      decryptSm4({
        ciphertext: tamperedCipher,
        ciphertextEncoding: "hex",
        key,
        keyEncoding: "hex",
        mode: "GCM",
        padding: "none",
        iv: nonce,
        ivEncoding: "hex",
        aad,
        aadEncoding: "utf8",
        gcmTagLayout: "detached",
        gcmTag: enc.tag!,
        gcmTagEncoding: "hex",
        outputEncoding: "utf8",
      }),
    ).toThrow(GmCryptoError)

    // Tamper AAD
    expect(() =>
      decryptSm4({
        ciphertext: enc.ciphertextOnly,
        ciphertextEncoding: "hex",
        key,
        keyEncoding: "hex",
        mode: "GCM",
        padding: "none",
        iv: nonce,
        ivEncoding: "hex",
        aad: "header-auth-v2",
        aadEncoding: "utf8",
        gcmTagLayout: "detached",
        gcmTag: enc.tag!,
        gcmTagEncoding: "hex",
        outputEncoding: "utf8",
      }),
    ).toThrow(/sm4GcmAuthFailed/)

    // Tamper tag
    const tamperedTag = enc.tag!.slice(0, -1) + (enc.tag!.endsWith("a") ? "b" : "a")
    expect(() =>
      decryptSm4({
        ciphertext: enc.ciphertextOnly,
        ciphertextEncoding: "hex",
        key,
        keyEncoding: "hex",
        mode: "GCM",
        padding: "none",
        iv: nonce,
        ivEncoding: "hex",
        aad,
        aadEncoding: "utf8",
        gcmTagLayout: "detached",
        gcmTag: tamperedTag,
        gcmTagEncoding: "hex",
        outputEncoding: "utf8",
      }),
    ).toThrow(/sm4GcmAuthFailed/)
  })

  it("supports non-12-byte GCM nonces (GHASH normalization) and empty plaintext authentication", () => {
    const key = "fedcba98765432100123456789abcdef"
    const nonce16 = "00112233445566778899aabbccddeeff"
    const enc = encryptSm4({
      plaintext: "",
      plaintextEncoding: "utf8",
      key,
      keyEncoding: "hex",
      mode: "GCM",
      padding: "none",
      iv: nonce16,
      ivEncoding: "hex",
      aad: "aad-only-auth",
      aadEncoding: "utf8",
      outputEncoding: "base64",
      gcmTagLayout: "appended",
    })
    expect(enc.ciphertextBytes.length).toBe(0)
    expect(enc.tagBytes?.length).toBe(16)

    const dec = decryptSm4({
      ciphertext: enc.output,
      ciphertextEncoding: "base64",
      key,
      keyEncoding: "hex",
      mode: "GCM",
      padding: "none",
      iv: nonce16,
      ivEncoding: "hex",
      aad: "aad-only-auth",
      aadEncoding: "utf8",
      gcmTagLayout: "appended",
      outputEncoding: "utf8",
    })
    expect(dec.plaintext).toBe("")
    expect(dec.tagVerified).toBe(true)
  })
})

describe("SM4 CBC / CTR / ECB modes & padding cross-check with OpenSSL", () => {
  it("matches Node OpenSSL sm4-cbc (PKCS#7) and sm4-ctr byte-for-byte", () => {
    const keyBuf = Buffer.from("0123456789abcdeffedcba9876543210", "hex")
    const ivBuf = Buffer.from("000102030405060708090a0b0c0d0e0f", "hex")
    const plaintext = "Hello SM4 cross-language interop! 你好国密 SM4-CBC & CTR"

    // Cross-check CBC against OpenSSL
    const opensslCbc = crypto.createCipheriv("sm4-cbc", keyBuf, ivBuf)
    const expectedCbcHex = Buffer.concat([
      opensslCbc.update(plaintext, "utf8"),
      opensslCbc.final(),
    ]).toString("hex")

    const cbcEnc = encryptSm4({
      plaintext,
      plaintextEncoding: "utf8",
      key: keyBuf.toString("hex"),
      keyEncoding: "hex",
      mode: "CBC",
      padding: "pkcs7",
      iv: ivBuf.toString("hex"),
      ivEncoding: "hex",
      outputEncoding: "hex",
    })
    expect(cbcEnc.output).toBe(expectedCbcHex)

    const cbcDec = decryptSm4({
      ciphertext: cbcEnc.output,
      ciphertextEncoding: "hex",
      key: keyBuf.toString("hex"),
      keyEncoding: "hex",
      mode: "CBC",
      padding: "pkcs7",
      iv: ivBuf.toString("hex"),
      ivEncoding: "hex",
      outputEncoding: "utf8",
    })
    expect(cbcDec.plaintext).toBe(plaintext)

    // Cross-check CTR against OpenSSL
    const opensslCtr = crypto.createCipheriv("sm4-ctr", keyBuf, ivBuf)
    const expectedCtrHex = Buffer.concat([
      opensslCtr.update(plaintext, "utf8"),
      opensslCtr.final(),
    ]).toString("hex")

    const ctrEnc = encryptSm4({
      plaintext,
      plaintextEncoding: "utf8",
      key: keyBuf.toString("hex"),
      keyEncoding: "hex",
      mode: "CTR",
      padding: "none",
      iv: ivBuf.toString("hex"),
      ivEncoding: "hex",
      outputEncoding: "hex",
    })
    expect(ctrEnc.output).toBe(expectedCtrHex)

    const ctrDec = decryptSm4({
      ciphertext: ctrEnc.output,
      ciphertextEncoding: "hex",
      key: keyBuf.toString("hex"),
      keyEncoding: "hex",
      mode: "CTR",
      padding: "none",
      iv: ivBuf.toString("hex"),
      ivEncoding: "hex",
      outputEncoding: "utf8",
    })
    expect(ctrDec.plaintext).toBe(plaintext)
  })

  it("handles ZeroPadding round-trip and strictly rejects corrupted PKCS#7 padding", () => {
    const key = "1234567890abcdef" // 16 UTF-8 bytes
    const iv = "abcdef1234567890"
    const encZero = encryptSm4({
      plaintext: "short",
      plaintextEncoding: "utf8",
      key,
      keyEncoding: "utf8",
      mode: "CBC",
      padding: "zero",
      iv,
      ivEncoding: "utf8",
      outputEncoding: "base64",
    })
    const decZero = decryptSm4({
      ciphertext: encZero.output,
      ciphertextEncoding: "base64",
      key,
      keyEncoding: "utf8",
      mode: "CBC",
      padding: "zero",
      iv,
      ivEncoding: "utf8",
      outputEncoding: "utf8",
    })
    expect(decZero.plaintext).toBe("short")

    // Corrupted PKCS#7 padding must throw sm4InvalidPadding (even when last decrypted byte is 0x00)
    const encPkcs = encryptSm4({
      plaintext: "16-byte-message!",
      plaintextEncoding: "utf8",
      key,
      keyEncoding: "utf8",
      mode: "ECB",
      padding: "pkcs7",
      outputEncoding: "hex",
    })
    const flipped = encPkcs.output.slice(0, -2) + (encPkcs.output.endsWith("00") ? "ff" : "00")
    expect(() =>
      decryptSm4({
        ciphertext: flipped,
        ciphertextEncoding: "hex",
        key,
        keyEncoding: "utf8",
        mode: "ECB",
        padding: "pkcs7",
        outputEncoding: "utf8",
      }),
    ).toThrow(/sm4InvalidPadding/)
  })

  it("rejects NoPadding with non-multiple-of-16 input and enforces key/IV lengths", () => {
    expect(() =>
      encryptSm4({
        plaintext: "15-bytes-string",
        plaintextEncoding: "utf8",
        key: "0123456789abcdeffedcba9876543210",
        keyEncoding: "hex",
        mode: "ECB",
        padding: "none",
        outputEncoding: "hex",
      }),
    ).toThrow(/sm4BlockLengthRequired/)

    expect(() =>
      encryptSm4({
        plaintext: "hello",
        plaintextEncoding: "utf8",
        key: "01234567",
        keyEncoding: "hex",
        mode: "ECB",
        padding: "pkcs7",
        outputEncoding: "hex",
      }),
    ).toThrow(/invalidSm4KeyLength/)

    expect(() =>
      encryptSm4({
        plaintext: "hello",
        plaintextEncoding: "utf8",
        key: "0123456789abcdeffedcba9876543210",
        keyEncoding: "hex",
        mode: "CBC",
        padding: "pkcs7",
        iv: "00112233",
        ivEncoding: "hex",
        outputEncoding: "hex",
      }),
    ).toThrow(/invalidSm4IvLength/)
  })
})

describe("SM2 keypair generation, private->public derivation & public key 3-way conversion", () => {
  it("generates valid SM2 keypairs with 0 < d < n - 1 and round-trips all 3 public key formats", () => {
    const pair = generateSm2KeyPair()
    expect(pair.privateKey).toMatch(/^[0-9a-f]{64}$/)
    expect(pair.uncompressed).toMatch(/^04[0-9a-f]{128}$/)
    expect(pair.compressed).toMatch(/^0[23][0-9a-f]{64}$/)
    expect(pair.rawXY).toMatch(/^[0-9a-f]{128}$/)

    const d = BigInt(`0x${pair.privateKey}`)
    expect(d > BigInt(0) && d < SM2_CURVE_N - BigInt(1)).toBe(true)

    // Re-derive from private key
    const derived = deriveSm2PublicKey(pair.privateKey)
    expect(derived.uncompressed).toBe(pair.uncompressed)
    expect(derived.compressed).toBe(pair.compressed)
    expect(derived.rawXY).toBe(pair.rawXY)

    // Convert from uncompressed, compressed, and raw X||Y losslessly
    const fromUncompressed = parseAndConvertSm2PublicKey(pair.uncompressed)
    const fromCompressed = parseAndConvertSm2PublicKey(pair.compressed)
    const fromRaw = parseAndConvertSm2PublicKey(pair.rawXY)

    expect(fromUncompressed.detectedFormat).toBe("uncompressed")
    expect(fromCompressed.detectedFormat).toBe("compressed")
    expect(fromRaw.detectedFormat).toBe("raw")

    expect(fromCompressed.uncompressed).toBe(pair.uncompressed)
    expect(fromCompressed.rawXY).toBe(pair.rawXY)
    expect(fromRaw.uncompressed).toBe(pair.uncompressed)
    expect(fromRaw.compressed).toBe(pair.compressed)
  })

  it("rejects out-of-range SM2 private keys (0, n-1, n) and off-curve / >= p public keys", () => {
    const zeroKey = "0".repeat(64)
    const nMinusOne = (SM2_CURVE_N - BigInt(1)).toString(16).padStart(64, "0")
    const nKey = SM2_CURVE_N.toString(16).padStart(64, "0")

    expect(() => validateSm2PrivateKey(zeroKey)).toThrow(/invalidSm2PrivateKey/)
    expect(() => validateSm2PrivateKey(nMinusOne)).toThrow(/invalidSm2PrivateKey/)
    expect(() => validateSm2PrivateKey(nKey)).toThrow(/invalidSm2PrivateKey/)

    // Valid edge private keys: 1 and n - 2
    expect(validateSm2PrivateKey("0".repeat(63) + "1")).toBe("0".repeat(63) + "1")
    const nMinusTwo = (SM2_CURVE_N - BigInt(2)).toString(16).padStart(64, "0")
    expect(validateSm2PrivateKey(nMinusTwo)).toBe(nMinusTwo)

    // Off-curve point (04 || 00..01 || 00..01)
    expect(() =>
      parseAndConvertSm2PublicKey("04" + "0".repeat(63) + "1" + "0".repeat(63) + "1"),
    ).toThrow(/invalidSm2PublicKey/)

    // Coordinate >= p (even if congruent mod p to a valid point!)
    const gPoint = deriveSm2PublicKey("0".repeat(63) + "1")
    const xOverP = (BigInt(`0x${gPoint.x}`) + SM2_CURVE_P).toString(16)
    if (xOverP.length === 64) {
      expect(() => parseAndConvertSm2PublicKey(`04${xOverP}${gPoint.y}`)).toThrow(
        /invalidSm2PublicKey/,
      )
    }
  })
})

describe("SM2 asymmetric encryption & decryption (C1C3C2 / C1C2C3, 04 prefix, ASN.1 DER)", () => {
  const pair = deriveSm2PublicKey(
    "3945208f7b2144b13f36e38ac6d39f95889393692860b51a42fb81ef4df7c5b8",
  )

  it("round-trips C1C3C2 and C1C2C3 in Hex/Base64 with and without 04 prefix, and compressed public key", () => {
    const message = "GM/T 0003-2012 SM2 跨语言联调测试 🔐"

    for (const order of ["C1C3C2", "C1C2C3"] as const) {
      for (const outputFormat of ["hex", "base64"] as const) {
        for (const include04Prefix of [true, false]) {
          const enc = encryptSm2({
            plaintext: message,
            plaintextEncoding: "utf8",
            publicKey: include04Prefix ? pair.compressed : pair.rawXY,
            order,
            outputFormat,
            include04Prefix,
          })

          if (outputFormat === "hex") {
            expect(enc.output.startsWith("04")).toBe(include04Prefix)
          }

          const dec = decryptSm2({
            ciphertext: enc.output,
            ciphertextFormat: outputFormat,
            include04Prefix,
            order,
            privateKey: pair.privateKey,
            outputEncoding: "utf8",
          })
          expect(dec.plaintext).toBe(message)
          expect(dec.c1X).toBe(enc.c1X)
          expect(dec.c1Y).toBe(enc.c1Y)
          expect(dec.c3Hex).toBe(enc.c3Hex)
        }
      }
    }
  })

  it("round-trips ASN.1 DER SM2Cipher (Hex and Base64) and matches GM/T 0009 SEQUENCE structure", () => {
    const hexPayload = "deadbeef01020304cafebabe"
    for (const format of ["asn1-hex", "asn1-base64"] as const) {
      const enc = encryptSm2({
        plaintext: hexPayload,
        plaintextEncoding: "hex",
        publicKey: pair.uncompressed,
        order: "C1C3C2",
        outputFormat: format,
        include04Prefix: false,
      })

      const derBytes =
        format === "asn1-hex" ? parseHexStrict(enc.output) : parseBase64Strict(enc.output)
      expect(derBytes[0]).toBe(0x30) // DER SEQUENCE
      const decoded = decodeSm2CipherAsn1Der(derBytes)
      expect(decoded.c3.length).toBe(32)
      expect(decoded.c2.length).toBe(12)

      const dec = decryptSm2({
        ciphertext: enc.output,
        ciphertextFormat: format,
        include04Prefix: false,
        order: "C1C3C2",
        privateKey: pair.privateKey,
        outputEncoding: "hex",
      })
      expect(dec.plaintext).toBe(hexPayload)
    }
  })

  it("gives explicit 04-prefix mismatch diagnostics and rejects wrong order or tampered ciphertext", () => {
    const encWith04 = encryptSm2({
      plaintext: "prefix-test",
      plaintextEncoding: "utf8",
      publicKey: pair.uncompressed,
      order: "C1C3C2",
      outputFormat: "hex",
      include04Prefix: true,
    })

    // Decrypting 04-prefixed ciphertext with include04Prefix=false surfaces unexpected04Prefix
    expect(() =>
      decryptSm2({
        ciphertext: encWith04.output,
        ciphertextFormat: "hex",
        include04Prefix: false,
        order: "C1C3C2",
        privateKey: pair.privateKey,
        outputEncoding: "utf8",
      }),
    ).toThrow(/unexpected04Prefix/)

    // Decrypting raw ciphertext without 04 when include04Prefix=true surfaces missing04Prefix
    const rawNo04 = encWith04.output.slice(2)
    expect(() =>
      decryptSm2({
        ciphertext: rawNo04,
        ciphertextFormat: "hex",
        include04Prefix: true,
        order: "C1C3C2",
        privateKey: pair.privateKey,
        outputEncoding: "utf8",
      }),
    ).toThrow(/missing04Prefix/)

    // Wrong C1C2C3 order fails C3 integrity check
    expect(() =>
      decryptSm2({
        ciphertext: encWith04.output,
        ciphertextFormat: "hex",
        include04Prefix: true,
        order: "C1C2C3",
        privateKey: pair.privateKey,
        outputEncoding: "utf8",
      }),
    ).toThrow(/sm2DecryptFailed/)
  })
})

describe("SM2 digital signature & verification (Raw r||s, ASN.1 DER, SM3+ZA, custom userId)", () => {
  const pair = deriveSm2PublicKey(
    "128b2fa8bd433c6c068c8d803dff79792a519a55171b1b650c23661d15897263",
  )

  it("signs and verifies across all 4 signature formats (raw-hex, raw-base64, der-hex, der-base64)", () => {
    const message = "GM/T 0009 SM2 digital signature test 签名联调"

    for (const format of ["raw-hex", "raw-base64", "der-hex", "der-base64"] as const) {
      const signed = signSm2({
        message,
        messageEncoding: "utf8",
        privateKey: pair.privateKey,
        useSm3Hash: true,
        userId: SM2_DEFAULT_USER_ID,
        outputFormat: format,
      })

      expect(signed.rHex).toMatch(/^[0-9a-f]{64}$/)
      expect(signed.sHex).toMatch(/^[0-9a-f]{64}$/)
      if (format === "der-hex") {
        const parsed = decodeSm2SignatureAsn1Der(parseHexStrict(signed.signature))
        expect(Buffer.from(parsed.rBytes).toString("hex")).toBe(signed.rHex)
        expect(Buffer.from(parsed.sBytes).toString("hex")).toBe(signed.sHex)
      }

      // Verify using compressed public key to ensure cross-format compatibility
      const verified = verifySm2({
        message,
        messageEncoding: "utf8",
        signature: signed.signature,
        signatureFormat: format,
        publicKey: pair.compressed,
        useSm3Hash: true,
        userId: SM2_DEFAULT_USER_ID,
      })
      expect(verified.valid).toBe(true)
      expect(verified.rHex).toBe(signed.rHex)
      expect(verified.sHex).toBe(signed.sHex)
    }
  })

  it("supports custom userId and raw hash=false mode, and rejects tampered message/userId/signature", () => {
    const customUserId = "alice@example.com"
    const message = "contract-hash-2026"

    const signed = signSm2({
      message,
      messageEncoding: "utf8",
      privateKey: pair.privateKey,
      useSm3Hash: true,
      userId: customUserId,
      outputFormat: "der-base64",
    })

    // Same userId succeeds
    expect(
      verifySm2({
        message,
        messageEncoding: "utf8",
        signature: signed.signature,
        signatureFormat: "der-base64",
        publicKey: pair.rawXY,
        useSm3Hash: true,
        userId: customUserId,
      }).valid,
    ).toBe(true)

    // Different userId fails
    expect(
      verifySm2({
        message,
        messageEncoding: "utf8",
        signature: signed.signature,
        signatureFormat: "der-base64",
        publicKey: pair.uncompressed,
        useSm3Hash: true,
        userId: SM2_DEFAULT_USER_ID,
      }).valid,
    ).toBe(false)

    // Tampered message fails
    expect(
      verifySm2({
        message: "contract-hash-2027",
        messageEncoding: "utf8",
        signature: signed.signature,
        signatureFormat: "der-base64",
        publicKey: pair.uncompressed,
        useSm3Hash: true,
        userId: customUserId,
      }).valid,
    ).toBe(false)

    // Tampered raw signature fails
    const tamperedRaw =
      signed.rawHex.slice(0, -1) + (signed.rawHex.endsWith("0") ? "1" : "0")
    const tamperedVerify = verifySm2({
      message,
      messageEncoding: "utf8",
      signature: tamperedRaw,
      signatureFormat: "raw-hex",
      publicKey: pair.uncompressed,
      useSm3Hash: true,
      userId: customUserId,
    })
    expect(tamperedVerify.valid).toBe(false)
    expect(tamperedVerify.failureReason).toBe("signatureMismatch")

    // Raw digest signing (useSm3Hash: false)
    const digestHex = "b524f552cd82b8b028476e005c377fb19a87e6fc682d48bb5d42e3d9b9effe76"
    const rawSigned = signSm2({
      message: digestHex,
      messageEncoding: "hex",
      privateKey: pair.privateKey,
      useSm3Hash: false,
      userId: "",
      outputFormat: "raw-hex",
    })
    expect(
      verifySm2({
        message: digestHex,
        messageEncoding: "hex",
        signature: rawSigned.signature,
        signatureFormat: "raw-hex",
        publicKey: pair.uncompressed,
        useSm3Hash: false,
        userId: "",
      }).valid,
    ).toBe(true)
  })
})

describe("Strict encoding & security helpers", () => {
  it("rejects malformed Base64 strings such as ==== or extra trailing padding", () => {
    expect(() => parseBase64Strict("====")).toThrow(/invalidBase64/)
    expect(() => parseBase64Strict("==")).toThrow(/invalidBase64/)
    expect(() => parseBase64Strict("abc===")).toThrow(/invalidBase64/)
    expect(() => parseBase64Strict("a")).toThrow(/invalidBase64/)
    // Non-zero unused bits in padded base64 (e.g. "AB==" has low 4 bits of 'B' = 1 != 0)
    expect(() => parseBase64Strict("AB==")).toThrow(/invalidBase64/)
    expect(Array.from(parseBase64Strict("AA=="))).toEqual([0])
  })

  it("compares byte arrays in constant time and enforces input size limits", () => {
    expect(constantTimeEqual(Uint8Array.of(1, 2, 3), Uint8Array.of(1, 2, 3))).toBe(true)
    expect(constantTimeEqual(Uint8Array.of(1, 2, 3), Uint8Array.of(1, 2, 4))).toBe(false)
    expect(constantTimeEqual(Uint8Array.of(1, 2), Uint8Array.of(1, 2, 3))).toBe(false)

    const oversized = "a".repeat(GM_CRYPTO_LIMITS.maxSm4InputBytes + 1)
    expect(() =>
      encryptSm4({
        plaintext: oversized,
        plaintextEncoding: "utf8",
        key: "0123456789abcdeffedcba9876543210",
        keyEncoding: "hex",
        mode: "CTR",
        padding: "none",
        iv: "000102030405060708090a0b0c0d0e0f",
        ivEncoding: "hex",
        outputEncoding: "hex",
      }),
    ).toThrow(/inputTooLarge/)
  })
})
