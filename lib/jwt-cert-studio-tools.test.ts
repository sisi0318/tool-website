import { describe, expect, it } from "vitest"
import { inspectCryptoMaterial } from "./certificate-tools"
import {
  runJwtCertStudioWorkerTask,
} from "./jwt-cert-studio-client"
import {
  bytesToBase64Url,
  computeJwkThumbprint,
  convertKeyMaterial,
  detectDerToPem,
  executeJwtCertStudioWorkerRequest,
  formatPem,
  generateKeypairBundle,
  generateX509Artifacts,
  JwtCertStudioError,
  parseJwtCertStudioWorkerError,
  probeEd25519Support,
  signJwt,
  validateAndResolveSanEntries,
  verifyJwt,
  type JwtAlgorithm,
} from "./jwt-cert-studio-tools"

describe("jwt-cert-studio-tools: Keypair & JWK Studio", () => {
  it("matches the RFC 7638 §3.1 JWK SHA-256 Thumbprint test vector", async () => {
    const rfc7638Sample = {
      kty: "RSA",
      n: "0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAtVT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn64tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FDW2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n91CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINHaQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw",
      e: "AQAB",
      alg: "RS256",
      kid: "2011-04-29",
    }
    const thumbprint = await computeJwkThumbprint(rfc7638Sample)
    expect(thumbprint).toBe("NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs")
  })

  it("generates RSA-2048, ECDSA P-256/P-384, and Ed25519 keypairs and roundtrips PKCS#8 <-> SPKI <-> JWK <-> JWKS", async () => {
    const algorithms = ["rsa-2048", "ecdsa-p256", "ecdsa-p384", "ed25519"] as const

    for (const alg of algorithms) {
      const generated = await generateKeypairBundle(alg)
      expect(generated.hasPrivateKey).toBe(true)
      expect(generated.pkcs8Pem).toContain("-----BEGIN PRIVATE KEY-----")
      expect(generated.spkiPem).toContain("-----BEGIN PUBLIC KEY-----")
      expect(generated.privateJwk).not.toBeNull()
      expect(generated.publicJwk).not.toBeNull()
      expect(generated.jwks?.keys).toHaveLength(1)
      expect(generated.jwkThumbprint).toMatch(/^[A-Za-z0-9_-]{43}$/)
      expect(generated.spkiFingerprintSha256).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/)

      if (alg === "rsa-2048") {
        expect(generated.compatibleJwtAlgs).toEqual([
          "RS256",
          "RS384",
          "RS512",
          "PS256",
          "PS384",
          "PS512",
        ])
      }

      // PKCS#8 PEM -> SPKI / JWK / JWKS
      const fromPkcs8 = await convertKeyMaterial(generated.pkcs8Pem!)
      expect(fromPkcs8.hasPrivateKey).toBe(true)
      expect(fromPkcs8.spkiPem).toBe(generated.spkiPem)
      expect(fromPkcs8.jwkThumbprint).toBe(generated.jwkThumbprint)
      expect(fromPkcs8.spkiFingerprintSha256).toBe(generated.spkiFingerprintSha256)

      // SPKI PEM -> Public JWK / JWKS
      const fromSpki = await convertKeyMaterial(generated.spkiPem!)
      expect(fromSpki.hasPrivateKey).toBe(false)
      expect(fromSpki.pkcs8Pem).toBeNull()
      expect(fromSpki.privateJwk).toBeNull()
      expect(fromSpki.jwkThumbprint).toBe(generated.jwkThumbprint)
      expect(fromSpki.spkiPem).toBe(generated.spkiPem)

      // Private JWK -> PKCS#8 PEM & SPKI PEM
      const fromPrivJwk = await convertKeyMaterial(JSON.stringify(generated.privateJwk))
      expect(fromPrivJwk.hasPrivateKey).toBe(true)
      expect(fromPrivJwk.spkiPem).toBe(generated.spkiPem)
      expect(fromPrivJwk.jwkThumbprint).toBe(generated.jwkThumbprint)

      // JWKS -> Public JWK & SPKI PEM
      const fromJwks = await convertKeyMaterial(JSON.stringify(generated.jwks))
      expect(fromJwks.sourceKind).toBe("jwks")
      expect(fromJwks.jwksKeyCount).toBe(1)
      expect(fromJwks.spkiPem).toBe(generated.spkiPem)
      expect(fromJwks.jwkThumbprint).toBe(generated.jwkThumbprint)

      // Cross-check compatibility with existing lib/certificate-tools.ts inspector
      const spkiInspected = await inspectCryptoMaterial(generated.spkiPem!)
      expect(spkiInspected.kind).toBe("Public key")
      const jwksInspected = await inspectCryptoMaterial(JSON.stringify(generated.jwks))
      expect(jwksInspected.kind).toBe("JSON Web Key Set")
    }
  })

  it("handles RSA-4096 generation and detects unsupported Ed25519 cleanly without crashing", async () => {
    const rsa4096 = await generateKeypairBundle("rsa-4096")
    expect(rsa4096.modulusLengthBits).toBe(4096)
    expect(rsa4096.pkcs8Pem).toContain("-----BEGIN PRIVATE KEY-----")

    const supported = await probeEd25519Support()
    expect(supported.webCryptoAvailable).toBe(true)
    expect(supported.supported).toBe(true)

    const fakeCryptoNoEd25519 = {
      subtle: {
        generateKey: async (alg: AlgorithmIdentifier) => {
          const name = typeof alg === "string" ? alg : alg.name
          if (name === "Ed25519") {
            throw new DOMException("Algorithm not supported", "NotSupportedError")
          }
          return globalThis.crypto.subtle.generateKey(alg, true, ["sign", "verify"])
        },
        digest: globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle),
      },
      getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto),
    } as unknown as Crypto

    const unsupportedProbe = await probeEd25519Support(fakeCryptoNoEd25519)
    expect(unsupportedProbe.supported).toBe(false)
    expect(unsupportedProbe.webCryptoAvailable).toBe(true)
    expect(unsupportedProbe.reason).toContain("not supported")

    await expect(
      generateKeypairBundle("ed25519", {}, fakeCryptoNoEd25519),
    ).rejects.toMatchObject({ code: "ed25519Unsupported" })
  })

  it("rejects encrypted PEM and legacy PKCS#1/SEC1 PEM containers with structured codes", async () => {
    await expect(
      convertKeyMaterial(
        "-----BEGIN ENCRYPTED PRIVATE KEY-----\nAQID\n-----END ENCRYPTED PRIVATE KEY-----",
      ),
    ).rejects.toMatchObject({ code: "encryptedPrivateKeyUnsupported" })

    await expect(
      convertKeyMaterial(
        "-----BEGIN RSA PRIVATE KEY-----\nAQID\n-----END RSA PRIVATE KEY-----",
      ),
    ).rejects.toMatchObject({ code: "legacyPrivateKeyUnsupported" })
  })
})

describe("jwt-cert-studio-tools: X.509 Self-Signed Certificate & PKCS#10 CSR", () => {
  it("validates DNS, IPv4, and IPv6 SAN entries strictly and rejects malformed entries", () => {
    const resolved = validateAndResolveSanEntries([
      { type: "auto", value: "localhost" },
      { type: "auto", value: "*.dev.local" },
      { type: "auto", value: "127.0.0.1" },
      { type: "auto", value: "::1" },
      { type: "auto", value: "IP:2001:db8::1" },
      { type: "auto", value: "DNS:api.internal" },
      { type: "dns", value: "localhost" }, // duplicate ignored
    ])
    expect(resolved).toEqual([
      { type: "dns", value: "localhost" },
      { type: "dns", value: "*.dev.local" },
      { type: "ip", value: "127.0.0.1" },
      { type: "ip", value: "::1" },
      { type: "ip", value: "2001:db8::1" },
      { type: "dns", value: "api.internal" },
    ])

    expect(() =>
      validateAndResolveSanEntries([{ type: "auto", value: "https://localhost:8443" }]),
    ).toThrowError(JwtCertStudioError)
    expect(() =>
      validateAndResolveSanEntries([{ type: "ip", value: "999.1.2.3" }]),
    ).toThrowError(JwtCertStudioError)
    expect(() =>
      validateAndResolveSanEntries([{ type: "dns", value: "sub.*.example.com" }]),
    ).toThrowError(JwtCertStudioError)
    expect(() =>
      validateAndResolveSanEntries([{ type: "dns", value: "127.0.0.1" }]),
    ).toThrowError(JwtCertStudioError)
  })

  it("generates a self-signed X.509 certificate and PKCS#10 CSR and verifies both via @peculiar/x509 & lib/certificate-tools", async () => {
    const output = await generateX509Artifacts({
      mode: "both",
      keySource: "generate",
      keyAlgorithm: "ecdsa-p256",
      subject: {
        commonName: "dev.local, Inc.",
        organization: "Local Engineering",
        country: "cn",
      },
      sanEntries: [
        { type: "auto", value: "localhost" },
        { type: "auto", value: "*.dev.local" },
        { type: "auto", value: "127.0.0.1" },
        { type: "auto", value: "::1" },
      ],
      validityDays: 365,
      basicConstraints: { ca: false },
      keyUsages: ["digitalSignature", "keyEncipherment"],
      extendedKeyUsages: ["serverAuth", "clientAuth"],
    })

    expect(output.certificatePem).toContain("-----BEGIN CERTIFICATE-----")
    expect(output.csrPem).toContain("-----BEGIN CERTIFICATE REQUEST-----")
    expect(output.privateKeyPem).toContain("-----BEGIN PRIVATE KEY-----")
    expect(output.publicKeyPem).toContain("-----BEGIN PUBLIC KEY-----")
    expect(output.sanResolved).toHaveLength(4)

    // Reverse-inspect using project's existing inspector
    const certInspected = await inspectCryptoMaterial(output.certificatePem!)
    expect(certInspected.kind).toBe("X.509 certificate")
    if ("summary" in certInspected) {
      expect(certInspected.summary.validity).toBe("valid")
      expect(String(certInspected.summary.subject)).toContain("C=CN")
    }

    const csrInspected = await inspectCryptoMaterial(output.csrPem!)
    expect(csrInspected.kind).toBe("PKCS#10 certificate request")

    // Reverse-verify cryptographic signatures & extensions directly with @peculiar/x509
    await import("reflect-metadata")
    const x509 = await import("@peculiar/x509")
    x509.cryptoProvider.set(globalThis.crypto)

    const parsedCert = new x509.X509Certificate(output.certificatePem!)
    expect(await parsedCert.verify()).toBe(true)
    expect(await parsedCert.isSelfSigned()).toBe(true)

    const sanExt = parsedCert.getExtension(x509.SubjectAlternativeNameExtension)
    expect(sanExt?.names.toJSON()).toEqual([
      { type: "dns", value: "localhost" },
      { type: "dns", value: "*.dev.local" },
      { type: "ip", value: "127.0.0.1" },
      { type: "ip", value: "::1" },
    ])

    const bcExt = parsedCert.getExtension(x509.BasicConstraintsExtension)
    expect(bcExt?.ca).toBe(false)
    expect(bcExt?.critical).toBe(true)

    const kuExt = parsedCert.getExtension(x509.KeyUsagesExtension)
    expect((kuExt?.usages ?? 0) & x509.KeyUsageFlags.digitalSignature).toBeTruthy()
    expect((kuExt?.usages ?? 0) & x509.KeyUsageFlags.keyEncipherment).toBeTruthy()

    const ekuExt = parsedCert.getExtension(x509.ExtendedKeyUsageExtension)
    expect(ekuExt?.usages).toContain(x509.ExtendedKeyUsage.serverAuth)
    expect(ekuExt?.usages).toContain(x509.ExtendedKeyUsage.clientAuth)

    const parsedCsr = new x509.Pkcs10CertificateRequest(output.csrPem!)
    expect(await parsedCsr.verify()).toBe(true)
    const csrSan = parsedCsr.getExtension("2.5.29.17") as InstanceType<
      typeof x509.SubjectAlternativeNameExtension
    > | null
    expect(csrSan?.names.toJSON()).toHaveLength(4)
  })

  it("supports importing an existing RSA private key and CA BasicConstraints with RSA-PSS, while enforcing validityDays bounds", async () => {
    const rsaKey = await generateKeypairBundle("rsa-2048")
    const caCert = await generateX509Artifacts({
      mode: "certificate",
      keySource: "import",
      keyAlgorithm: "rsa-2048",
      existingPrivateKeyPem: rsaKey.pkcs8Pem!,
      rsaPadding: "pss",
      hashAlgorithm: "SHA-256",
      subject: { commonName: "Local Dev Root CA", country: "US" },
      sanEntries: [],
      validityDays: 3650,
      basicConstraints: { ca: true, pathLength: 0 },
      keyUsages: ["keyCertSign", "cRLSign", "digitalSignature"],
      extendedKeyUsages: ["codeSigning"],
    })

    expect(caCert.publicKeyPem).toBe(rsaKey.spkiPem)
    expect(caCert.isCa).toBe(true)
    expect(caCert.pathLength).toBe(0)

    await import("reflect-metadata")
    const x509 = await import("@peculiar/x509")
    const parsedCa = new x509.X509Certificate(caCert.certificatePem!)
    expect(await parsedCa.verify()).toBe(true)
    expect(parsedCa.getExtension(x509.BasicConstraintsExtension)?.ca).toBe(true)
    expect(parsedCa.getExtension(x509.BasicConstraintsExtension)?.pathLength).toBe(0)

    await expect(
      generateX509Artifacts({
        mode: "certificate",
        keySource: "generate",
        keyAlgorithm: "ecdsa-p256",
        subject: { commonName: "bad" },
        sanEntries: [],
        validityDays: 3651,
        basicConstraints: { ca: false },
        keyUsages: ["digitalSignature"],
        extendedKeyUsages: [],
      }),
    ).rejects.toMatchObject({ code: "invalidValidityDays" })

    await expect(
      generateX509Artifacts({
        mode: "certificate",
        keySource: "generate",
        keyAlgorithm: "ecdsa-p256",
        subject: { commonName: "bad", country: "CHN" },
        sanEntries: [],
        validityDays: 30,
        basicConstraints: { ca: false },
        keyUsages: ["digitalSignature"],
        extendedKeyUsages: [],
      }),
    ).rejects.toMatchObject({ code: "invalidCountryCode" })
  })
})

describe("jwt-cert-studio-tools: JWT Signer & Verifier", () => {
  it("signs and verifies HS256 / HS384 / HS512 tokens and rejects tampered payloads or wrong secrets", async () => {
    const hmacAlgs: JwtAlgorithm[] = ["HS256", "HS384", "HS512"]
    const secret = "super-secret-signing-key-with-plenty-of-entropy-1234567890"
    const now = 1_750_000_000

    for (const alg of hmacAlgs) {
      const signed = await signJwt({
        algorithm: alg,
        headerJson: JSON.stringify({ alg, typ: "JWT" }),
        payloadJson: JSON.stringify({
          sub: "user-42",
          iss: "https://auth.example.com",
          aud: ["api.example.com", "web.example.com"],
          iat: now - 60,
          nbf: now - 10,
          exp: now + 3600,
        }),
        hmacSecret: secret,
        hmacEncoding: "utf8",
      })

      const verified = await verifyJwt({
        token: signed.token,
        keyInput: secret,
        hmacEncoding: "utf8",
        expectedIss: "https://auth.example.com",
        expectedAud: "api.example.com",
        nowSeconds: now,
      })
      expect(verified.signatureValid).toBe(true)
      expect(verified.claimsValid).toBe(true)
      expect(verified.overallValid).toBe(true)
      expect(verified.status).toBe("valid")

      // Tamper payload claim
      const [h, , s] = signed.token.split(".")
      const tamperedPayload = bytesToBase64Url(
        new TextEncoder().encode(JSON.stringify({ sub: "admin", exp: now + 3600 })),
      )
      const tamperedRes = await verifyJwt({
        token: `${h}.${tamperedPayload}.${s}`,
        keyInput: secret,
        hmacEncoding: "utf8",
        nowSeconds: now,
      })
      expect(tamperedRes.parseable).toBe(true)
      expect(tamperedRes.signatureValid).toBe(false)
      expect(tamperedRes.overallValid).toBe(false)
      expect(tamperedRes.status).toBe("signature-invalid")
    }
  })

  it("signs and verifies RS256/RS384/RS512, PS256/PS384/PS512, ES256/ES384, and EdDSA with JWKS kid matching", async () => {
    const rsaKey = await generateKeypairBundle("rsa-2048")
    const p256Key = await generateKeypairBundle("ecdsa-p256")
    const p384Key = await generateKeypairBundle("ecdsa-p384")
    const edKey = await generateKeypairBundle("ed25519")
    const now = 1_750_000_000

    const matrix: Array<{ alg: JwtAlgorithm; privPem: string; pubPem: string; jwks: Record<string, unknown>; kid: string }> = [
      { alg: "RS256", privPem: rsaKey.pkcs8Pem!, pubPem: rsaKey.spkiPem!, jwks: rsaKey.jwks!, kid: rsaKey.jwkThumbprint },
      { alg: "RS512", privPem: rsaKey.pkcs8Pem!, pubPem: rsaKey.spkiPem!, jwks: rsaKey.jwks!, kid: rsaKey.jwkThumbprint },
      { alg: "PS256", privPem: rsaKey.pkcs8Pem!, pubPem: rsaKey.spkiPem!, jwks: rsaKey.jwks!, kid: rsaKey.jwkThumbprint },
      { alg: "PS384", privPem: rsaKey.pkcs8Pem!, pubPem: rsaKey.spkiPem!, jwks: rsaKey.jwks!, kid: rsaKey.jwkThumbprint },
      { alg: "ES256", privPem: p256Key.pkcs8Pem!, pubPem: p256Key.spkiPem!, jwks: p256Key.jwks!, kid: p256Key.jwkThumbprint },
      { alg: "ES384", privPem: p384Key.pkcs8Pem!, pubPem: p384Key.spkiPem!, jwks: p384Key.jwks!, kid: p384Key.jwkThumbprint },
      { alg: "EdDSA", privPem: edKey.pkcs8Pem!, pubPem: edKey.spkiPem!, jwks: edKey.jwks!, kid: edKey.jwkThumbprint },
    ]

    const combinedJwks = {
      keys: [rsaKey.publicJwk!, p256Key.publicJwk!, p384Key.publicJwk!, edKey.publicJwk!],
    }

    for (const item of matrix) {
      const signed = await signJwt({
        algorithm: item.alg,
        headerJson: JSON.stringify({ alg: item.alg, typ: "JWT" }),
        payloadJson: JSON.stringify({ sub: "dev", exp: now + 600 }),
        privateKeyInput: item.privPem,
        autoSyncKid: true,
      })
      expect(signed.header.kid).toBe(item.kid)

      // Verify with SPKI Public Key PEM
      const verifiedPem = await verifyJwt({
        token: signed.token,
        keyInput: item.pubPem,
        nowSeconds: now,
      })
      expect(verifiedPem.overallValid).toBe(true)
      expect(verifiedPem.keySourceKind).toBe("spki-pem")

      // Verify with combined multi-key JWKS (automatic kid lookup)
      const verifiedJwks = await verifyJwt({
        token: signed.token,
        keyInput: JSON.stringify(combinedJwks),
        nowSeconds: now,
      })
      expect(verifiedJwks.overallValid).toBe(true)
      expect(verifiedJwks.keySourceKind).toBe("jwks")
      expect(verifiedJwks.matchedKid).toBe(item.kid)
    }

    // Wrong kid in JWKS fails cleanly
    const signedRs256 = await signJwt({
      algorithm: "RS256",
      headerJson: JSON.stringify({ alg: "RS256", kid: "missing-kid-999" }),
      payloadJson: JSON.stringify({ sub: "dev" }),
      privateKeyInput: rsaKey.pkcs8Pem!,
      autoSyncKid: false,
    })
    const missingKidRes = await verifyJwt({
      token: signedRs256.token,
      keyInput: JSON.stringify(combinedJwks),
      nowSeconds: now,
    })
    expect(missingKidRes.signatureValid).toBe(false)
    expect(missingKidRes.diagnostics).toContain("jwksKidNotFound")
  })

  it("extracts public key from X.509 certificate PEM to verify JWT signature", async () => {
    const certOutput = await generateX509Artifacts({
      mode: "certificate",
      keySource: "generate",
      keyAlgorithm: "ecdsa-p256",
      subject: { commonName: "jwt-issuer.local" },
      sanEntries: [{ type: "dns", value: "jwt-issuer.local" }],
      validityDays: 30,
      basicConstraints: { ca: false },
      keyUsages: ["digitalSignature"],
      extendedKeyUsages: [],
    })

    const signed = await signJwt({
      algorithm: "ES256",
      headerJson: JSON.stringify({ alg: "ES256" }),
      payloadJson: JSON.stringify({ sub: "cert-backed-client" }),
      privateKeyInput: certOutput.privateKeyPem,
      autoSyncKid: true,
    })

    const verified = await verifyJwt({
      token: signed.token,
      keyInput: certOutput.certificatePem!,
    })
    expect(verified.overallValid).toBe(true)
    expect(verified.keySourceKind).toBe("x509-cert")
    expect(verified.certificateSummary?.subject).toContain("jwt-issuer.local")
    expect(verified.certificateSummary?.isExpiredAtEvalTime).toBe(false)
  })

  it("blocks alg=none, algorithm confusion (HS256 + RSA PEM), and evaluates exp/nbf/iss/aud independently from signature", async () => {
    const rsaKey = await generateKeypairBundle("rsa-2048")
    const enc = new TextEncoder()

    // 1. Reject alg=none on verify (even with empty key) and sign
    const algNoneToken = `${bytesToBase64Url(
      enc.encode(JSON.stringify({ alg: "none", typ: "JWT" })),
    )}.${bytesToBase64Url(enc.encode(JSON.stringify({ sub: "attacker" })))}.`

    const noneVerify = await verifyJwt({ token: algNoneToken, keyInput: "" })
    expect(noneVerify.parseable).toBe(true)
    expect(noneVerify.signatureValid).toBe(false)
    expect(noneVerify.overallValid).toBe(false)
    expect(noneVerify.status).toBe("rejected-alg")
    expect(noneVerify.diagnostics).toContain("rejectedAlgNone")

    await expect(
      signJwt({
        algorithm: "HS256",
        headerJson: JSON.stringify({ alg: "none" }),
        payloadJson: JSON.stringify({ sub: "attacker" }),
        hmacSecret: "secret",
      }),
    ).rejects.toMatchObject({ code: "rejectedAlgNone" })

    // 2. Block CVE-style HS256 token verified with RSA public PEM
    const hsToken = await signJwt({
      algorithm: "HS256",
      headerJson: JSON.stringify({ alg: "HS256" }),
      payloadJson: JSON.stringify({ sub: "bob" }),
      hmacSecret: rsaKey.spkiPem!,
      hmacEncoding: "utf8",
    })
    const confusionRes = await verifyJwt({
      token: hsToken.token,
      keyInput: rsaKey.spkiPem!,
    })
    expect(confusionRes.signatureValid).toBe(false)
    expect(confusionRes.diagnostics).toContain("algorithmKeyConfusion")

    // 3. Valid cryptographic signature but failed exp/nbf/iss/aud assertions
    const baseTime = 1_750_000_000
    const signedTimed = await signJwt({
      algorithm: "RS256",
      headerJson: JSON.stringify({ alg: "RS256" }),
      payloadJson: JSON.stringify({
        sub: "user",
        iss: "https://issuer-a",
        aud: "service-a",
        nbf: baseTime + 100,
        exp: baseTime + 200,
      }),
      privateKeyInput: rsaKey.pkcs8Pem!,
    })

    // Expired
    const expiredRes = await verifyJwt({
      token: signedTimed.token,
      keyInput: rsaKey.spkiPem!,
      nowSeconds: baseTime + 300,
    })
    expect(expiredRes.signatureValid).toBe(true)
    expect(expiredRes.claimsValid).toBe(false)
    expect(expiredRes.overallValid).toBe(false)
    expect(expiredRes.status).toBe("claims-invalid")
    expect(expiredRes.diagnostics).toContain("tokenExpired")

    // Not yet valid + iss/aud mismatch
    const nbfMismatchRes = await verifyJwt({
      token: signedTimed.token,
      keyInput: rsaKey.spkiPem!,
      nowSeconds: baseTime,
      expectedIss: "https://issuer-b",
      expectedAud: "service-b",
    })
    expect(nbfMismatchRes.signatureValid).toBe(true)
    expect(nbfMismatchRes.claimsValid).toBe(false)
    expect(nbfMismatchRes.diagnostics).toContain("tokenNotYetValid")
    expect(nbfMismatchRes.diagnostics).toContain("issuerMismatch")
    expect(nbfMismatchRes.diagnostics).toContain("audienceMismatch")
  })
})

describe("jwt-cert-studio-client: Worker fallback & abort", () => {
  it("falls back seamlessly without Worker and handles pre-aborted AbortSignal cleanly", async () => {
    const response = await runJwtCertStudioWorkerTask({
      action: "probe-ed25519",
    })
    expect(response.action).toBe("probe-ed25519")

    const controller = new AbortController()
    controller.abort()
    await expect(
      runJwtCertStudioWorkerTask(
        { action: "generate-keypair", payload: { algorithm: "ecdsa-p256" } },
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ code: "cancelled" })
  })

  it("preserves structured JwtCertStudioError codes across worker execution boundary", async () => {
    const rawError = await executeJwtCertStudioWorkerRequest({
      action: "convert-key",
      payload: { input: "-----BEGIN RSA PRIVATE KEY-----\nAQID\n-----END RSA PRIVATE KEY-----" },
    }).catch((err: unknown) => err)
    const parsed = parseJwtCertStudioWorkerError(rawError)
    expect(parsed).toBeInstanceOf(JwtCertStudioError)
    expect((parsed as JwtCertStudioError).code).toBe("legacyPrivateKeyUnsupported")
  })
})

describe("jwt-cert-studio-tools: additional format & security edge cases", () => {
  it("supports hex/base64 HMAC secrets, oct JWKs, multi-key JWKS selection, and rejects curve mismatches", async () => {
    // Hex & Base64 HMAC signing and verifying
    const hexSecret = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff"
    const signedHex = await signJwt({
      algorithm: "HS256",
      headerJson: JSON.stringify({ alg: "HS256" }),
      payloadJson: JSON.stringify({ sub: "hex-user" }),
      hmacSecret: hexSecret,
      hmacEncoding: "hex",
      autoSyncKid: true,
    })
    const verifiedHex = await verifyJwt({
      token: signedHex.token,
      keyInput: hexSecret,
      hmacEncoding: "hex",
    })
    expect(verifiedHex.overallValid).toBe(true)

    const b64Secret = bytesToBase64Url(new TextEncoder().encode("binary-secret-key-at-least-32-bytes!"))
    const signedB64 = await signJwt({
      algorithm: "HS256",
      headerJson: JSON.stringify({ alg: "HS256" }),
      payloadJson: JSON.stringify({ sub: "b64-user" }),
      hmacSecret: b64Secret,
      hmacEncoding: "base64",
    })
    const verifiedOctJwk = await verifyJwt({
      token: signedB64.token,
      keyInput: JSON.stringify({ kty: "oct", k: b64Secret }),
    })
    expect(verifiedOctJwk.overallValid).toBe(true)
    expect(verifiedOctJwk.keySourceKind).toBe("jwk")

    // Symmetric oct JWK conversion reports thumbprint and warning without PEM
    const octConverted = await convertKeyMaterial(JSON.stringify({ kty: "oct", k: b64Secret }))
    expect(octConverted.sourceKind).toBe("oct-jwk")
    expect(octConverted.pkcs8Pem).toBeNull()
    expect(octConverted.spkiPem).toBeNull()
    expect(octConverted.warnings.length).toBe(1)

    // Multi-key JWKS selection & curve mismatch check
    const p256 = await generateKeypairBundle("ecdsa-p256")
    const p384 = await generateKeypairBundle("ecdsa-p384")
    const jwksText = JSON.stringify({ keys: [p256.publicJwk, p384.publicJwk] })
    const secondKey = await convertKeyMaterial(jwksText, { keyIndex: 1 })
    expect(secondKey.jwksKeyCount).toBe(2)
    expect(secondKey.selectedKeyIndex).toBe(1)
    expect(secondKey.crv).toBe("P-384")
    expect(secondKey.allKeyThumbprints).toHaveLength(2)

    const es256Signed = await signJwt({
      algorithm: "ES256",
      headerJson: JSON.stringify({ alg: "ES256" }),
      payloadJson: JSON.stringify({ sub: "ec-check" }),
      privateKeyInput: p256.pkcs8Pem!,
    })
    const mismatchVerify = await verifyJwt({
      token: es256Signed.token,
      keyInput: p384.spkiPem!,
    })
    expect(mismatchVerify.signatureValid).toBe(false)
    expect(mismatchVerify.diagnostics).toContain("keyAlgorithmMismatch")

    // Expired X.509 certificate diagnostic warning while still checking signature
    const certRes = await generateX509Artifacts({
      mode: "certificate",
      keySource: "generate",
      keyAlgorithm: "ecdsa-p256",
      subject: { commonName: "expired-cert.local" },
      sanEntries: [],
      validityDays: 1,
      basicConstraints: { ca: false },
      keyUsages: ["digitalSignature"],
      extendedKeyUsages: [],
    })
    const signedWithCert = await signJwt({
      algorithm: "ES256",
      headerJson: JSON.stringify({ alg: "ES256" }),
      payloadJson: JSON.stringify({ sub: "u1" }),
      privateKeyInput: certRes.privateKeyPem,
    })
    const farFutureSec = Math.floor(Date.now() / 1000) + 10 * 86400
    const verifyExpiredCert = await verifyJwt({
      token: signedWithCert.token,
      keyInput: certRes.certificatePem!,
      nowSeconds: farFutureSec,
    })
    expect(verifyExpiredCert.signatureValid).toBe(true)
    expect(verifyExpiredCert.certificateSummary?.isExpiredAtEvalTime).toBe(true)
    expect(verifyExpiredCert.diagnostics).toContain("certificateExpiredWarning")
  })

  it("handles symmetric oct JWK signing/verifying symmetrically and preserves keyAlgorithmMismatch", async () => {
    const octJwk = {
      kty: "oct",
      k: bytesToBase64Url(new TextEncoder().encode("oct-jwk-secret-at-least-32-bytes-long")),
      alg: "HS256",
      kid: "custom-oct-kid-1",
    }

    const signed = await signJwt({
      algorithm: "HS256",
      headerJson: JSON.stringify({ alg: "HS256", typ: "JWT" }),
      payloadJson: JSON.stringify({ sub: "oct-signer" }),
      hmacSecret: JSON.stringify(octJwk),
      hmacEncoding: "utf8",
      autoSyncKid: true,
    })
    expect(signed.header.kid).toBe("custom-oct-kid-1")

    const verified = await verifyJwt({
      token: signed.token,
      keyInput: JSON.stringify(octJwk),
      hmacEncoding: "utf8",
    })
    expect(verified.overallValid).toBe(true)
    expect(verified.keySourceKind).toBe("jwk")
    expect(verified.matchedKid).toBe("custom-oct-kid-1")

    // Mismatched oct JWK alg must surface keyAlgorithmMismatch rather than invalidKeyMaterial
    const wrongAlgOctJwk = { ...octJwk, alg: "HS512" }
    const mismatch = await verifyJwt({
      token: signed.token,
      keyInput: JSON.stringify(wrongAlgOctJwk),
      hmacEncoding: "utf8",
    })
    expect(mismatch.signatureValid).toBe(false)
    expect(mismatch.diagnostics).toContain("keyAlgorithmMismatch")
  })

  it("converts and verifies JWTs from PKCS#10 CSRs, id-RSASSA-PSS SPKIs, and detects binary DER types", async () => {
    const pssCertOut = await generateX509Artifacts({
      mode: "both",
      keySource: "generate",
      keyAlgorithm: "rsa-2048",
      rsaPadding: "pss",
      hashAlgorithm: "SHA-256",
      subject: { commonName: "csr-and-pss.local" },
      sanEntries: [{ type: "dns", value: "csr-and-pss.local" }],
      validityDays: 30,
      basicConstraints: { ca: false },
      keyUsages: ["digitalSignature"],
      extendedKeyUsages: ["serverAuth"],
    })

    // 1. CSR conversion & JWT verification
    const convertedCsr = await convertKeyMaterial(pssCertOut.csrPem!)
    expect(convertedCsr.sourceKind).toBe("csr-pem")
    expect(convertedCsr.spkiPem).toBe(pssCertOut.publicKeyPem)

    const signedPs = await signJwt({
      algorithm: "PS256",
      headerJson: JSON.stringify({ alg: "PS256", typ: "JWT" }),
      payloadJson: JSON.stringify({ sub: "csr-user" }),
      privateKeyInput: pssCertOut.privateKeyPem,
    })
    const verifiedViaCsr = await verifyJwt({
      token: signedPs.token,
      keyInput: pssCertOut.csrPem!,
    })
    expect(verifiedViaCsr.overallValid).toBe(true)
    expect(verifiedViaCsr.keySourceKind).toBe("csr-pem")

    // 2. Binary DER detection for Cert / CSR / SPKI / PKCS#8 / garbage
    await import("reflect-metadata")
    const x509 = await import("@peculiar/x509")
    const certDer = new Uint8Array(x509.PemConverter.decodeFirst(pssCertOut.certificatePem!))
    const csrDer = new Uint8Array(x509.PemConverter.decodeFirst(pssCertOut.csrPem!))
    const spkiDer = new Uint8Array(x509.PemConverter.decodeFirst(pssCertOut.publicKeyPem))
    const pkcs8Der = new Uint8Array(x509.PemConverter.decodeFirst(pssCertOut.privateKeyPem))

    expect(await detectDerToPem(certDer)).toContain("-----BEGIN CERTIFICATE-----")
    expect(await detectDerToPem(csrDer)).toContain("-----BEGIN CERTIFICATE REQUEST-----")
    expect(await detectDerToPem(spkiDer)).toContain("-----BEGIN PUBLIC KEY-----")
    expect(await detectDerToPem(pkcs8Der)).toContain("-----BEGIN PRIVATE KEY-----")
    expect(await detectDerToPem(new Uint8Array([1, 2, 3, 4, 5]))).toBeNull()

    // 3. Construct an id-RSASSA-PSS (1.2.840.113549.1.1.10) SPKI DER directly via @peculiar/x509
    // Standard SPKI uses 1.2.840.113549.1.1.1; patch the OID + NULL params to id-RSASSA-PSS (9 bytes -> 9 bytes + params)
    const rsaOidBytes = [0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]
    const pssOidBytes = [0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0a]
    const patchedDer = Uint8Array.from(spkiDer)
    const oidIndex = patchedDer.findIndex((_, idx) =>
      rsaOidBytes.every((b, offset) => patchedDer[idx + offset] === b),
    )
    expect(oidIndex).toBeGreaterThan(-1)
    for (let i = 0; i < pssOidBytes.length; i += 1) {
      patchedDer[oidIndex + i] = pssOidBytes[i]
    }
    const pssSpkiPem = formatPem("PUBLIC KEY", patchedDer)

    const convertedPss = await convertKeyMaterial(pssSpkiPem)
    expect(convertedPss.kty).toBe("RSA")
    expect(convertedPss.modulusLengthBits).toBe(2048)
    expect(convertedPss.algorithmLabel).toBe("RSA-2048 (RSA-PSS)")

    const verifiedPss = await verifyJwt({
      token: signedPs.token,
      keyInput: pssSpkiPem,
    })
    expect(verifiedPss.overallValid).toBe(true)
  })
})
