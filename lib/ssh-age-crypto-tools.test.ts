import { readFileSync } from "node:fs"
import { join } from "node:path"
import { importPKCS8, importSPKI } from "jose"
import { describe, expect, it } from "vitest"

import {
  SSH_AGE_LIMITS,
  SSH_DEMO_PUBLIC_KEYS,
  SshAgeCryptoError,
  computeSshMd5Fingerprint,
  computeSshSha256Fingerprint,
  decryptAgeFile,
  decryptAgeText,
  deriveDecryptedFileName,
  encryptAgeFile,
  encryptAgeText,
  generateAgeKeypair,
  generateSshKeypair,
  inspectAndConvertKey,
  parseAgeIdentities,
  parseAgeRecipients,
  renderDrunkenBishopRandomart,
  resolveSshAgeFeature,
  sanitizeOutputFileName,
  unwrapIncomingTransferValue,
  validateAgeInputFile,
  validateKeyTextFile,
} from "./ssh-age-crypto-tools"
import * as zhNamespaceModule from "./translations/zh-namespaces/sshAgeCrypto"
import {
  enSshAgeCrypto,
  enSshAgeCryptoToolMeta,
} from "./translations/en-namespaces/sshAgeCrypto"
import { zhSshAgeCrypto } from "./translations/zh-namespaces/sshAgeCrypto"

async function expectSshErrorCode(
  fn: () => Promise<unknown> | unknown,
  expectedCode: SshAgeCryptoError["code"],
) {
  try {
    await fn()
    expect.unreachable(`Expected SshAgeCryptoError(${expectedCode})`)
  } catch (err) {
    expect(err).toBeInstanceOf(SshAgeCryptoError)
    expect((err as SshAgeCryptoError).code).toBe(expectedCode)
  }
}

describe("SSH keypair generation & lossless OpenSSH / PEM / JWK round-trip", () => {
  it("generates Ed25519 keypair and round-trips losslessly across OpenSSH, PEM, and JWK", async () => {
    const generated = await generateSshKeypair("ed25519", "alice@devbox")

    expect(generated.kind).toBe("private")
    expect(generated.family).toBe("ed25519")
    expect(generated.sshKeyType).toBe("ssh-ed25519")
    expect(generated.bitLength).toBe(256)
    expect(generated.comment).toBe("alice@devbox")
    expect(generated.opensshPublic).toMatch(/^ssh-ed25519 AAAA[A-Za-z0-9+/=]+ alice@devbox$/)
    expect(generated.opensshPrivate).toContain("-----BEGIN OPENSSH PRIVATE KEY-----")
    expect(generated.spkiPem).toContain("-----BEGIN PUBLIC KEY-----")
    expect(generated.pkcs8Pem).toContain("-----BEGIN PRIVATE KEY-----")
    expect(generated.sha256Fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/)
    expect(generated.md5Fingerprint).toMatch(/^MD5:(?:[0-9a-f]{2}:){15}[0-9a-f]{2}$/)
    expect(generated.jwkThumbprint).toMatch(/^[A-Za-z0-9_-]{43}$/)

    // Verify jose / WebCrypto compatibility for emitted RFC 8410 PEMs
    await expect(importSPKI(generated.spkiPem, "EdDSA")).resolves.toBeDefined()
    await expect(importPKCS8(generated.pkcs8Pem!, "EdDSA")).resolves.toBeDefined()

    // Round-trip from all 6 representations
    const fromOpenSshPub = await inspectAndConvertKey(generated.opensshPublic)
    const fromOpenSshPriv = await inspectAndConvertKey(generated.opensshPrivate!)
    const fromSpki = await inspectAndConvertKey(generated.spkiPem)
    const fromPkcs8 = await inspectAndConvertKey(generated.pkcs8Pem!)
    const fromPubJwk = await inspectAndConvertKey(generated.publicJwkJson)
    const fromPrivJwk = await inspectAndConvertKey(generated.privateJwkJson!)

    for (const bundle of [
      fromOpenSshPub,
      fromOpenSshPriv,
      fromSpki,
      fromPkcs8,
      fromPubJwk,
      fromPrivJwk,
    ]) {
      expect(bundle.sha256Fingerprint).toBe(generated.sha256Fingerprint)
      expect(bundle.md5Fingerprint).toBe(generated.md5Fingerprint)
      expect(bundle.jwkThumbprint).toBe(generated.jwkThumbprint)
      expect(bundle.spkiPem).toBe(generated.spkiPem)
      expect(bundle.publicJwk).toEqual(generated.publicJwk)
      expect(bundle.randomart).toBe(generated.randomart)
    }

    // Public-only inputs must NOT fabricate private keys
    expect(fromOpenSshPub.kind).toBe("public")
    expect(fromOpenSshPub.opensshPrivate).toBeUndefined()
    expect(fromSpki.kind).toBe("public")
    expect(fromPubJwk.kind).toBe("public")

    // Private inputs preserve private material identically
    expect(fromOpenSshPriv.kind).toBe("private")
    expect(fromOpenSshPriv.comment).toBe("alice@devbox")
    expect(fromOpenSshPriv.pkcs8Pem).toBe(generated.pkcs8Pem)
    expect(fromOpenSshPriv.privateJwk).toEqual(generated.privateJwk)
    expect(fromPkcs8.privateJwk).toEqual(generated.privateJwk)
    expect(fromPrivJwk.pkcs8Pem).toBe(generated.pkcs8Pem)
  })

  it.each([
    ["ecdsa-p256", "ecdsa-sha2-nistp256", "P-256", 256, "ES256"],
    ["ecdsa-p384", "ecdsa-sha2-nistp384", "P-384", 384, "ES384"],
    ["ecdsa-p521", "ecdsa-sha2-nistp521", "P-521", 521, "ES512"],
  ] as const)(
    "generates %s keypair and round-trips losslessly across OpenSSH, PEM, and JWK",
    async (algo, sshType, curve, bitLength, joseAlg) => {
      const generated = await generateSshKeypair(algo, `ops@${curve.toLowerCase()}`)
      expect(generated.sshKeyType).toBe(sshType)
      expect(generated.curve).toBe(curve)
      expect(generated.bitLength).toBe(bitLength)

      await expect(importSPKI(generated.spkiPem, joseAlg)).resolves.toBeDefined()
      await expect(importPKCS8(generated.pkcs8Pem!, joseAlg)).resolves.toBeDefined()

      const fromOpenSshPriv = await inspectAndConvertKey(generated.opensshPrivate!)
      const fromOpenSshPub = await inspectAndConvertKey(generated.opensshPublic)
      const fromPkcs8 = await inspectAndConvertKey(generated.pkcs8Pem!)
      const fromSpki = await inspectAndConvertKey(generated.spkiPem)
      const fromPrivJwk = await inspectAndConvertKey(generated.privateJwkJson!)

      for (const b of [fromOpenSshPriv, fromOpenSshPub, fromPkcs8, fromSpki, fromPrivJwk]) {
        expect(b.sha256Fingerprint).toBe(generated.sha256Fingerprint)
        expect(b.md5Fingerprint).toBe(generated.md5Fingerprint)
        expect(b.jwkThumbprint).toBe(generated.jwkThumbprint)
        expect(b.spkiPem).toBe(generated.spkiPem)
      }
      expect(fromOpenSshPriv.privateJwk).toEqual(generated.privateJwk)
      expect(fromPkcs8.privateJwk).toEqual(generated.privateJwk)
      expect(fromPrivJwk.pkcs8Pem).toBe(generated.pkcs8Pem)
    },
  )

  it("generates RSA-2048 keypair and round-trips OpenSSH private key (CRT dp/dq recomputation) to PKCS#8 & JWK", async () => {
    const generated = await generateSshKeypair("rsa-2048", "build@ci")
    expect(generated.family).toBe("rsa")
    expect(generated.sshKeyType).toBe("ssh-rsa")
    expect(generated.bitLength).toBe(2048)

    await expect(importSPKI(generated.spkiPem, "RS256")).resolves.toBeDefined()
    await expect(importPKCS8(generated.pkcs8Pem!, "RS256")).resolves.toBeDefined()

    const fromOpenSshPriv = await inspectAndConvertKey(generated.opensshPrivate!)
    const fromOpenSshPub = await inspectAndConvertKey(generated.opensshPublic)
    const fromPkcs8 = await inspectAndConvertKey(generated.pkcs8Pem!)
    const fromPrivJwk = await inspectAndConvertKey(generated.privateJwkJson!)

    expect(fromOpenSshPriv.comment).toBe("build@ci")
    expect(fromOpenSshPriv.sha256Fingerprint).toBe(generated.sha256Fingerprint)
    expect(fromOpenSshPriv.md5Fingerprint).toBe(generated.md5Fingerprint)
    expect(fromOpenSshPriv.jwkThumbprint).toBe(generated.jwkThumbprint)
    expect(fromOpenSshPriv.privateJwk).toEqual(generated.privateJwk)
    expect(fromOpenSshPriv.pkcs8Pem).toBe(generated.pkcs8Pem)

    expect(fromOpenSshPub.kind).toBe("public")
    expect(fromOpenSshPub.sha256Fingerprint).toBe(generated.sha256Fingerprint)
    expect(fromPkcs8.privateJwk).toEqual(generated.privateJwk)
    expect(fromPrivJwk.pkcs8Pem).toBe(generated.pkcs8Pem)
  })

  it("inspects built-in demo public keys and applies comment override cleanly", async () => {
    const edDemo = await inspectAndConvertKey(SSH_DEMO_PUBLIC_KEYS.ed25519, "custom@host")
    expect(edDemo.family).toBe("ed25519")
    expect(edDemo.kind).toBe("public")
    expect(edDemo.comment).toBe("custom@host")
    expect(edDemo.opensshPublic.endsWith(" custom@host")).toBe(true)

    const ecDemo = await inspectAndConvertKey(SSH_DEMO_PUBLIC_KEYS.ecdsaP256)
    expect(ecDemo.family).toBe("ecdsa")
    expect(ecDemo.curve).toBe("P-256")
    expect(ecDemo.comment).toBe("demo-ecdsa-p256@workstation")
  })

  it("rejects encrypted private keys, control chars in comments, and malformed inputs", async () => {
    await expectSshErrorCode(() => inspectAndConvertKey("   "), "emptyInput")
    await expectSshErrorCode(
      () =>
        inspectAndConvertKey(
          "-----BEGIN ENCRYPTED PRIVATE KEY-----\nMIIFDjBABgkqhkiG9w0BBQ0wMzAbBgkqhkiG9w0BBQwwDgQI\n-----END ENCRYPTED PRIVATE KEY-----",
        ),
      "encryptedPrivateKeyUnsupported",
    )
    await expectSshErrorCode(
      () => generateSshKeypair("ed25519", "bad\ncomment"),
      "invalidComment",
    )
    await expectSshErrorCode(() => inspectAndConvertKey("not-a-valid-key"), "invalidSshKey")
    await expectSshErrorCode(() => inspectAndConvertKey('{"kty":"oct","k":"abc"}'), "unsupportedKeyType")
  })
})

describe("SSH fingerprints & Drunken Bishop ASCII Randomart", () => {
  it("computes deterministic SHA-256, MD5, and OpenSSH 17x9 Drunken Bishop Randomart", () => {
    const sampleBlob = new TextEncoder().encode("ssh-ed25519-sample-blob")
    const shaFp = computeSshSha256Fingerprint(sampleBlob)
    const md5Fp = computeSshMd5Fingerprint(sampleBlob)
    expect(shaFp).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/)
    expect(md5Fp).toMatch(/^MD5:(?:[0-9a-f]{2}:){15}[0-9a-f]{2}$/)

    const art = renderDrunkenBishopRandomart(new Uint8Array(32), "ED25519 256", "SHA256")
    const lines = art.split("\n")
    expect(lines).toHaveLength(11)
    expect(lines[0]).toBe("+--[ED25519 256]--+")
    expect(lines[10]).toBe("+----[SHA256]-----+")
    for (const line of lines.slice(1, 10)) {
      expect(line).toHaveLength(19)
      expect(line.startsWith("|")).toBe(true)
      expect(line.endsWith("|")).toBe(true)
    }
    expect(art).toContain("S")
    expect(art).toContain("E")
  })
})

describe("Age modern local encryption (age-encryption@0.4.0)", () => {
  it("generates classic X25519 (age1...) by default and PQ hybrid (age1pq1...) on demand", async () => {
    const classic = await generateAgeKeypair("x25519")
    expect(classic.identity.startsWith("AGE-SECRET-KEY-1")).toBe(true)
    expect(classic.recipient.startsWith("age1")).toBe(true)
    expect(classic.recipient.startsWith("age1pq1")).toBe(false)
    expect(classic.keyFileText).toContain(`# public key: ${classic.recipient}`)

    const pq = await generateAgeKeypair("pq-hybrid")
    expect(pq.identity.startsWith("AGE-SECRET-KEY-PQ-1")).toBe(true)
    expect(pq.recipient.startsWith("age1pq1")).toBe(true)

    const parsed = await parseAgeIdentities(`${classic.keyFileText}\n\n${pq.identity}`)
    expect(parsed).toHaveLength(2)
    expect(parsed[0].recipient).toBe(classic.recipient)
    expect(parsed[0].mode).toBe("x25519")
    expect(parsed[1].recipient).toBe(pq.recipient)
    expect(parsed[1].mode).toBe("pq-hybrid")
  })

  it("round-trips multi-recipient classic X25519 text & binary file encryption", async () => {
    const alice = await generateAgeKeypair("x25519")
    const bob = await generateAgeKeypair("x25519")
    const carol = await generateAgeKeypair("x25519")
    const recipientsText = `# team keys\n${alice.recipient}\n${bob.recipient}`

    const plaintext = "Confidential deployment token: 中文测试 🔐"
    const encrypted = await encryptAgeText({
      plaintext,
      authMode: "recipients",
      recipientsText,
    })
    expect(encrypted.armoredText).toContain("-----BEGIN AGE ENCRYPTED FILE-----")
    expect(encrypted.recipientCount).toBe(2)
    expect(encrypted.recipientClass).toBe("classic")

    const decAlice = await decryptAgeText({
      ciphertextText: encrypted.armoredText,
      authMode: "recipients",
      identitiesText: alice.identity,
    })
    const decBob = await decryptAgeText({
      ciphertextText: encrypted.armoredText,
      authMode: "recipients",
      identitiesText: bob.identity,
    })
    expect(decAlice.plaintext).toBe(plaintext)
    expect(decBob.plaintext).toBe(plaintext)

    await expectSshErrorCode(
      () =>
        decryptAgeText({
          ciphertextText: encrypted.armoredText,
          authMode: "recipients",
          identitiesText: carol.identity,
        }),
      "ageDecryptFailed",
    )

    // Binary file round-trip (raw .age + armored .age)
    const binaryPayload = new Uint8Array([0x00, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff])
    const encFile = await encryptAgeFile({
      fileBytes: binaryPayload,
      fileName: "diagram.png",
      authMode: "recipients",
      recipientsText: alice.recipient,
      armored: false,
    })
    expect(encFile.fileName).toBe("diagram.png.age")

    const decFile = await decryptAgeFile({
      fileBytes: encFile.bytes,
      fileName: encFile.fileName,
      authMode: "recipients",
      identitiesText: alice.identity,
    })
    expect(decFile.fileName).toBe("diagram.png")
    expect(decFile.wasArmored).toBe(false)
    expect(Array.from(decFile.bytes)).toEqual(Array.from(binaryPayload))

    // Armored file round-trip
    const encArmoredFile = await encryptAgeFile({
      fileBytes: binaryPayload,
      fileName: "archive.tar.gz",
      authMode: "recipients",
      recipientsText: bob.recipient,
      armored: true,
    })
    const decArmoredFile = await decryptAgeFile({
      fileBytes: encArmoredFile.bytes,
      fileName: encArmoredFile.fileName,
      authMode: "recipients",
      identitiesText: bob.identity,
    })
    expect(decArmoredFile.fileName).toBe("archive.tar.gz")
    expect(decArmoredFile.wasArmored).toBe(true)
    expect(Array.from(decArmoredFile.bytes)).toEqual(Array.from(binaryPayload))
  })

  it("round-trips post-quantum hybrid age encryption and blocks mixing PQ & classic recipients", async () => {
    const pq = await generateAgeKeypair("pq-hybrid")
    const classic = await generateAgeKeypair("x25519")

    // Mixing PQ and classic recipients must be explicitly blocked
    await expectSshErrorCode(
      () => parseAgeRecipients(`${classic.recipient}\n${pq.recipient}`),
      "mixedAgeRecipientModes",
    )
    await expectSshErrorCode(
      () =>
        encryptAgeText({
          plaintext: "should fail",
          authMode: "recipients",
          recipientsText: `${pq.recipient}\n${classic.recipient}`,
        }),
      "mixedAgeRecipientModes",
    )

    // Pure PQ hybrid works end-to-end
    const encrypted = await encryptAgeText({
      plaintext: "Post-quantum payload",
      authMode: "recipients",
      recipientsText: pq.recipient,
    })
    expect(encrypted.recipientClass).toBe("pq-hybrid")

    const decrypted = await decryptAgeText({
      ciphertextText: encrypted.armoredText,
      authMode: "recipients",
      identitiesText: pq.identity,
    })
    expect(decrypted.plaintext).toBe("Post-quantum payload")
  })

  it("round-trips passphrase (scrypt) text & file encryption and rejects wrong passphrase", async () => {
    const encrypted = await encryptAgeText({
      plaintext: "Passphrase-protected note",
      authMode: "passphrase",
      passphrase: "correct-horse-battery-staple",
      scryptWorkFactor: 10,
    })
    const decrypted = await decryptAgeText({
      ciphertextText: encrypted.armoredText,
      authMode: "passphrase",
      passphrase: "correct-horse-battery-staple",
    })
    expect(decrypted.plaintext).toBe("Passphrase-protected note")

    await expectSshErrorCode(
      () =>
        decryptAgeText({
          ciphertextText: encrypted.armoredText,
          authMode: "passphrase",
          passphrase: "wrong-passphrase",
        }),
      "ageDecryptFailed",
    )
    await expectSshErrorCode(
      () =>
        encryptAgeText({
          plaintext: "x",
          authMode: "passphrase",
          passphrase: "abc",
          scryptWorkFactor: 99,
        }),
      "invalidWorkFactor",
    )
  })
})

describe("File size, MIME, raw Blob, filename, and feature routing guards", () => {
  it("enforces MIME & size guards on key files and age files", async () => {
    // Reject spoofed MIME with .pub extension
    const fakePdf = new File(["%PDF-1.7"], "id_ed25519.pub", { type: "application/pdf" })
    await expectSshErrorCode(() => validateKeyTextFile(fakePdf), "invalidFileType")

    const fakeImage = new File(["png"], "key.pem", { type: "image/png" })
    await expectSshErrorCode(() => validateKeyTextFile(fakeImage), "invalidFileType")

    // Allow extensionless OpenSSH key with empty MIME or octet-stream
    const extensionless = new File(["-----BEGIN OPENSSH PRIVATE KEY-----\n"], "id_ed25519", {
      type: "",
    })
    expect(() => validateKeyTextFile(extensionless)).not.toThrow()

    // Reject oversized key file (> 256 KB)
    const hugeKey = new File([new Uint8Array(SSH_AGE_LIMITS.maxKeyTextChars + 1)], "huge.pem", {
      type: "text/plain",
    })
    await expectSshErrorCode(() => validateKeyTextFile(hugeKey), "inputTooLarge")

    // Age file size guards (0 bytes and > 50 MB)
    const emptyFile = new File([], "empty.bin", { type: "application/octet-stream" })
    await expectSshErrorCode(() => validateAgeInputFile(emptyFile), "emptyAgeInput")

    const oversizedMock = { size: SSH_AGE_LIMITS.maxFileBytes + 1, type: "application/octet-stream" } as Blob
    await expectSshErrorCode(() => validateAgeInputFile(oversizedMock), "fileTooLarge")
  })

  it("routes incoming transfers safely and preserves raw Blob MIME without spoofing", async () => {
    const sshRes = unwrapIncomingTransferValue(SSH_DEMO_PUBLIC_KEYS.ed25519)
    expect(sshRes?.targetTab).toBe("ssh-convert")
    expect(sshRes?.kind).toBe("ssh-key-text")

    const armorRes = unwrapIncomingTransferValue(
      "-----BEGIN AGE ENCRYPTED FILE-----\nYWdl\n-----END AGE ENCRYPTED FILE-----",
    )
    expect(armorRes?.targetTab).toBe("age-crypto")
    expect(armorRes?.kind).toBe("age-ciphertext-text")
    expect(armorRes?.ageDirection).toBe("decrypt")

    const plainRes = unwrapIncomingTransferValue("hello secret world")
    expect(plainRes?.targetTab).toBe("age-crypto")
    expect(plainRes?.kind).toBe("age-plaintext-text")
    expect(plainRes?.ageDirection).toBe("encrypt")

    const rawPdfBlob = new Blob(["%PDF-1.4"], { type: "application/pdf" })
    const blobRes = unwrapIncomingTransferValue(rawPdfBlob)
    expect(blobRes?.kind).toBe("age-file")
    expect(blobRes?.file?.name).toBe("incoming-file.pdf")
    expect(blobRes?.file?.type).toBe("application/pdf")

    const emptyBlob = new Blob([], { type: "application/octet-stream" })
    await expectSshErrorCode(() => unwrapIncomingTransferValue(emptyBlob), "emptyAgeInput")
    expect(unwrapIncomingTransferValue({ notValid: true })).toBeNull()
  })

  it("sanitizes output filenames and resolves deep-link feature tabs", () => {
    expect(deriveDecryptedFileName("backup.tar.gz.age")).toBe("backup.tar.gz")
    expect(deriveDecryptedFileName("secret.txt.age.txt")).toBe("secret.txt")
    expect(deriveDecryptedFileName("../etc/passwd.age")).toBe("passwd")
    expect(sanitizeOutputFileName("..\\..\\evil:name?.bin")).toBe("evil_name_.bin")

    expect(resolveSshAgeFeature("ssh-keygen")).toBe("ssh-keygen")
    expect(resolveSshAgeFeature("ssh-convert")).toBe("ssh-convert")
    expect(resolveSshAgeFeature("age-crypto")).toBe("age-crypto")
    expect(resolveSshAgeFeature("unknown")).toBe("ssh-keygen")
  })
})

describe("ZH / EN sshAgeCrypto translations 100% key & placeholder alignment", () => {
  it("exports only zhSshAgeCrypto from zh namespace and aligns all keys & placeholders with en", () => {
    expect(Object.keys(zhNamespaceModule)).toEqual(["zhSshAgeCrypto"])
    expect(enSshAgeCryptoToolMeta.name.trim()).not.toBe("")
    expect(enSshAgeCryptoToolMeta.description.trim()).not.toBe("")

    const zhKeys = Object.keys(zhSshAgeCrypto).sort()
    const enKeys = Object.keys(enSshAgeCrypto).sort()
    expect(zhKeys).toEqual(enKeys)

    const extractPlaceholders = (text: string) =>
      [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

    for (const key of zhKeys) {
      const zhVal = zhSshAgeCrypto[key as keyof typeof zhSshAgeCrypto]
      const enVal = enSshAgeCrypto[key as keyof typeof enSshAgeCrypto]
      expect(zhVal.trim(), `zh.${key} must not be empty`).not.toBe("")
      expect(enVal.trim(), `en.${key} must not be empty`).not.toBe("")
      expect(
        extractPlaceholders(zhVal),
        `placeholder mismatch for key "${key}"`,
      ).toEqual(extractPlaceholders(enVal))
    }

    // Verify every literal t("...") key in app/tools/ssh-age-crypto/page.tsx exists in both zh and en
    const pageSource = readFileSync(
      join(process.cwd(), "app/tools/ssh-age-crypto/page.tsx"),
      "utf8",
    )
    for (const match of pageSource.matchAll(/(?<![\w.$])t\(\s*["']([\w.]+)["']\s*\)/g)) {
      const key = match[1]
      expect(key in zhSshAgeCrypto, `Missing zh key: ${key}`).toBe(true)
      expect(key in enSshAgeCrypto, `Missing en key: ${key}`).toBe(true)
    }

    // Verify no invalid bg-[var(...)]/opacity syntax and no dangerouslySetInnerHTML in page.tsx
    expect(pageSource).not.toMatch(/bg-\[var\([^)]+\)\]\//)
    expect(pageSource).not.toContain("dangerouslySetInnerHTML")
    expect(pageSource).not.toContain("localStorage")
    expect(pageSource).not.toContain("console.")
  })
})
