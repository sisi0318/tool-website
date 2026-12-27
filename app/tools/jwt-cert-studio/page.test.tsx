import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import JwtCertStudioPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import * as studioClient from "@/lib/jwt-cert-studio-client"
import { generateKeypairBundle, generateX509Artifacts } from "@/lib/jwt-cert-studio-tools"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/jwt-cert-studio",
}))

vi.mock("@/hooks/use-translations", () => ({
  useTranslations: (namespace: string, inlineDict?: Record<string, string>) => {
    const sharedBucket = (zh as Record<string, unknown>)[namespace] as
      | Record<string, string>
      | undefined
    return (key: string) => inlineDict?.[key] ?? sharedBucket?.[key] ?? key
  },
}))

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }))

function activateTab(tabElement: HTMLElement) {
  fireEvent.mouseDown(tabElement, { button: 0, ctrlKey: false })
  fireEvent.click(tabElement)
}

function getAllSendToLabels(): string[] {
  const buttons = screen.queryAllByRole("button", { name: /^继续处理 · / })
  return buttons.map((btn) => btn.getAttribute("aria-label") ?? "")
}

beforeEach(() => {
  window.history.replaceState(null, "", "/tools/jwt-cert-studio")
})

afterEach(() => {
  toolTransfers.clear()
  vi.restoreAllMocks()
})

describe("JwtCertStudioPage", () => {
  it("routes incoming JWT string via useIncomingInput transfer.value directly to JWT Verifier without serializing the envelope", async () => {
    const incomingJwt =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ0ZXN0LXVzZXIifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c"
    const id = toolTransfers.put(incomingJwt, "jwt")
    window.history.replaceState(null, "", `/tools/jwt-cert-studio#handoff=${id}`)

    render(
      <main>
        <JwtCertStudioPage />
      </main>,
    )

    const verifyTextarea = await screen.findByLabelText("待验签 JWT Token")
    await waitFor(() => expect(verifyTextarea).toHaveValue(incomingJwt))
    expect(findPrimaryField(document)).toBe(verifyTextarea)
  })

  it("routes incoming JWK object via useIncomingInput to Keypair Studio and auto-converts with unique SendToMenu labels", async () => {
    const kp = await generateKeypairBundle("ecdsa-p256")
    const id = toolTransfers.put(kp.publicJwk, "certificate")
    window.history.replaceState(null, "", `/tools/jwt-cert-studio#handoff=${id}`)

    render(
      <main>
        <JwtCertStudioPage />
      </main>,
    )

    await screen.findByText(kp.jwkThumbprint)
    expect(screen.getByLabelText("SPKI 公钥 PEM")).toHaveValue(kp.spkiPem!)

    const labels = getAllSendToLabels()
    expect(labels.length).toBeGreaterThanOrEqual(3)
    expect(new Set(labels).size).toBe(labels.length)
  })

  it("routes incoming X.509 Certificate PEM to JWT Verify key input and plain JSON to JWT Sign payload", async () => {
    const cert = await generateX509Artifacts({
      mode: "certificate",
      keySource: "generate",
      keyAlgorithm: "ecdsa-p256",
      subject: { commonName: "incoming-cert.local" },
      sanEntries: [{ type: "dns", value: "incoming-cert.local" }],
      validityDays: 30,
      basicConstraints: { ca: false },
      keyUsages: ["digitalSignature"],
      extendedKeyUsages: [],
    })

    const certId = toolTransfers.put(cert.certificatePem!, "certificate")
    window.history.replaceState(null, "", `/tools/jwt-cert-studio#handoff=${certId}`)

    const { unmount } = render(
      <main>
        <JwtCertStudioPage />
      </main>,
    )

    const verifyKeyInput = await screen.findByLabelText(
      "验证密钥（HMAC Secret、SPKI 公钥 PEM、X.509 证书 PEM、JWK 或 JWKS JSON）",
    )
    await waitFor(() => expect(verifyKeyInput).toHaveValue(cert.certificatePem!))
    unmount()

    const payloadObj = { sub: "from-json-tool", role: "editor" }
    const jsonId = toolTransfers.put(payloadObj, "json")
    window.history.replaceState(null, "", `/tools/jwt-cert-studio#handoff=${jsonId}`)

    render(
      <main>
        <JwtCertStudioPage />
      </main>,
    )

    const payloadTextarea = await screen.findByLabelText("Payload JSON")
    await waitFor(() => expect(payloadTextarea).toHaveValue(JSON.stringify(payloadObj, null, 2)))
    expect(findPrimaryField(document)).toBe(payloadTextarea)
  })

  it("tracks a single primary input across all tabs, generates keypair + cert/CSR, and clears stale results on parameter edits", async () => {
    render(
      <main>
        <JwtCertStudioPage />
      </main>,
    )

    // Tab 1: Keypair
    const kpImport = await screen.findByLabelText(
      "粘贴 PKCS#8 私钥 PEM、SPKI 公钥 PEM、X.509 证书 PEM、JWK 或 JWKS JSON",
    )
    expect(findPrimaryField(document)).toBe(kpImport)

    fireEvent.click(screen.getByRole("button", { name: "生成密钥对" }))
    await screen.findByLabelText("PKCS#8 私钥 PEM")
    const labelsTab1 = getAllSendToLabels()
    expect(labelsTab1).toHaveLength(5)
    expect(new Set(labelsTab1).size).toBe(5)

    // Editing import text clears stale generated keypair output
    fireEvent.change(kpImport, { target: { value: "{}" } })
    expect(screen.queryByLabelText("PKCS#8 私钥 PEM")).not.toBeInTheDocument()

    // Tab 2: X.509 Cert & CSR
    activateTab(screen.getByRole("tab", { name: "X.509 自签名证书 & CSR" }))
    const cnInput = await screen.findByLabelText("Common Name (CN)")
    expect(findPrimaryField(document)).toBe(cnInput)

    fireEvent.click(screen.getByRole("button", { name: "生成 X.509 证书 / CSR" }))
    const certPemOut = await screen.findByLabelText("X.509 证书 PEM")
    expect((certPemOut as HTMLTextAreaElement).value).toContain("-----BEGIN CERTIFICATE-----")
    expect((screen.getByLabelText("PKCS#10 CSR PEM") as HTMLTextAreaElement).value).toContain(
      "-----BEGIN CERTIFICATE REQUEST-----",
    )

    const labelsTab2 = getAllSendToLabels()
    expect(labelsTab2).toHaveLength(3)
    expect(new Set(labelsTab2).size).toBe(3)

    // Changing CN invalidates stale cert/CSR artifacts immediately
    fireEvent.change(cnInput, { target: { value: "changed.local" } })
    expect(screen.queryByLabelText("X.509 证书 PEM")).not.toBeInTheDocument()
  })

  it("guards in-flight async tasks with taskSeqRef + AbortController so superseded tasks never overwrite newer UI state", async () => {
    let rejectFirst!: (err: Error) => void
    const generateSpy = vi.spyOn(studioClient, "generateKeypairInWorker")
    generateSpy.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectFirst = reject
        }),
    )

    render(
      <main>
        <JwtCertStudioPage />
      </main>,
    )

    fireEvent.click(screen.getByRole("button", { name: "生成密钥对" }))
    expect(screen.getByRole("button", { name: "取消中止" })).toBeInTheDocument()

    // Supersede by editing import input (triggers supersedeSectionTask)
    const kpImport = screen.getByLabelText(
      "粘贴 PKCS#8 私钥 PEM、SPKI 公钥 PEM、X.509 证书 PEM、JWK 或 JWKS JSON",
    )
    fireEvent.change(kpImport, { target: { value: "fresh-input" } })

    // Now resolve/reject the superseded task; no error alert may leak into UI
    rejectFirst(new Error("late failure from superseded task"))
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument())
    expect(screen.queryByRole("button", { name: "取消中止" })).not.toBeInTheDocument()
  })

  it("completes Sign -> Send to Verifier -> Verify -> alg=none security rejection flow cleanly", async () => {
    render(
      <main>
        <JwtCertStudioPage />
      </main>,
    )

    activateTab(screen.getByRole("tab", { name: "JWT 签发 & 验签" }))
    const payloadArea = await screen.findByLabelText("Payload JSON")
    expect(findPrimaryField(document)).toBe(payloadArea)

    fireEvent.click(screen.getByRole("button", { name: "签名生成 JWT" }))
    const signedJwtArea = await screen.findByLabelText("已签发 JWT Token")
    const signedJwt = (signedJwtArea as HTMLTextAreaElement).value
    expect(signedJwt.split(".")).toHaveLength(3)

    fireEvent.click(screen.getByRole("button", { name: "送去验签校验" }))
    await screen.findByText("签名与声明全部校验通过")
    expect(screen.getByText("签名有效 (Signature Verified)")).toBeInTheDocument()
    expect(screen.getByLabelText("解码 Header")).toBeInTheDocument()
    expect(screen.getByLabelText("解码 Payload")).toBeInTheDocument()

    // Now test alg=none rejection while keeping decoded header/payload visible
    fireEvent.click(screen.getByRole("button", { name: "测试 alg=none 攻击拦截" }))
    expect(screen.queryByText("签名与声明全部校验通过")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "执行加密学验签" }))
    await screen.findByText("已拒绝危险或不支持的算法")
    expect(screen.getByText("签名未通过 (Signature Invalid / Unverified)")).toBeInTheDocument()
    expect(screen.getByText("安全拦截：拒绝 alg=none 或缺失 alg 的无签名 JWT。")).toBeInTheDocument()
  })

  it("preserves full JWKS, custom kid on private JWK, and oct JWK across tab handoffs", async () => {
    const p256 = await generateKeypairBundle("ecdsa-p256")
    const p384 = await generateKeypairBundle("ecdsa-p384")
    const customPrivJwk = { ...p256.privateJwk!, kid: "custom-prod-kid-1" }
    const customJwks = {
      keys: [
        { ...p384.publicJwk!, kid: "other-key" },
        { ...p256.publicJwk!, kid: "custom-prod-kid-1" },
      ],
    }

    render(
      <main>
        <JwtCertStudioPage />
      </main>,
    )

    // 1. Parse multi-key JWKS and forward to JWT Verifier -> must preserve JWKS JSON, not drop to single SPKI PEM
    const kpImport = await screen.findByLabelText(
      "粘贴 PKCS#8 私钥 PEM、SPKI 公钥 PEM、X.509 证书 PEM、JWK 或 JWKS JSON",
    )
    fireEvent.change(kpImport, { target: { value: JSON.stringify(customJwks, null, 2) } })
    fireEvent.click(screen.getByRole("button", { name: "解析并互转" }))
    await screen.findByText("JWKS 全部条目 RFC 7638 Thumbprint")

    fireEvent.click(screen.getByRole("button", { name: "填入 JWT 验签" }))
    const verifyKeyField = (await screen.findByLabelText(
      "验证密钥（HMAC Secret、SPKI 公钥 PEM、X.509 证书 PEM、JWK 或 JWKS JSON）",
    )) as HTMLTextAreaElement
    expect(JSON.parse(verifyKeyField.value).keys).toHaveLength(2)

    // 2. Parse Private JWK with custom kid -> forward to JWT Signer -> sign -> verify against custom JWKS
    activateTab(screen.getByRole("tab", { name: "密钥对 & JWK 互转" }))
    const kpImportSecond = await screen.findByLabelText(
      "粘贴 PKCS#8 私钥 PEM、SPKI 公钥 PEM、X.509 证书 PEM、JWK 或 JWKS JSON",
    )
    fireEvent.change(kpImportSecond, { target: { value: JSON.stringify(customPrivJwk, null, 2) } })
    fireEvent.click(screen.getByRole("button", { name: "解析并互转" }))
    await screen.findByLabelText("私钥 JWK")

    fireEvent.click(screen.getByRole("button", { name: "填入 JWT 签名" }))
    const signPrivArea = (await screen.findByLabelText(
      "签名私钥（PKCS#8 PEM 或私钥 JWK JSON）",
    )) as HTMLTextAreaElement
    expect(JSON.parse(signPrivArea.value).kid).toBe("custom-prod-kid-1")

    fireEvent.click(screen.getByRole("button", { name: "签名生成 JWT" }))
    const signedJwt = ((await screen.findByLabelText("已签发 JWT Token")) as HTMLTextAreaElement)
      .value
    const decodedHeader = JSON.parse(
      atob(signedJwt.split(".")[0].replace(/-/g, "+").replace(/_/g, "/")),
    ) as { kid?: string }
    expect(decodedHeader.kid).toBe("custom-prod-kid-1")

    // 3. Symmetric oct JWK handoff -> Sign -> Send to Verifier
    activateTab(screen.getByRole("tab", { name: "密钥对 & JWK 互转" }))
    const kpImportThird = await screen.findByLabelText(
      "粘贴 PKCS#8 私钥 PEM、SPKI 公钥 PEM、X.509 证书 PEM、JWK 或 JWKS JSON",
    )
    const octJwk = {
      kty: "oct",
      k: "b2N0LXN5bW1ldHJpYy1rZXktMzJieXRlcy1sb25n",
      alg: "HS256",
      kid: "oct-kid-9",
    }
    fireEvent.change(kpImportThird, { target: { value: JSON.stringify(octJwk) } })
    fireEvent.click(screen.getByRole("button", { name: "解析并互转" }))
    await screen.findByText("对称密钥 oct JWK")

    fireEvent.click(screen.getByRole("button", { name: "填入 JWT 签名" }))
    fireEvent.click(screen.getByRole("button", { name: "签名生成 JWT" }))
    await screen.findByLabelText("已签发 JWT Token")
    fireEvent.click(screen.getByRole("button", { name: "送去验签校验" }))
    await screen.findByText("签名与声明全部校验通过")
  })

  it("routes composite PRIVATE KEY + CERTIFICATE PEM to Keypair Studio and surfaces errors on oversized or invalid binary files", async () => {
    const certOut = await generateX509Artifacts({
      mode: "certificate",
      keySource: "generate",
      keyAlgorithm: "ecdsa-p256",
      subject: { commonName: "bundle.local" },
      sanEntries: [],
      validityDays: 30,
      basicConstraints: { ca: false },
      keyUsages: ["digitalSignature"],
      extendedKeyUsages: [],
    })
    const compositePem = `${certOut.privateKeyPem}\n${certOut.certificatePem!}`
    const compositeId = toolTransfers.put(compositePem, "certificate")
    window.history.replaceState(null, "", `/tools/jwt-cert-studio#handoff=${compositeId}`)

    render(
      <main>
        <JwtCertStudioPage />
      </main>,
    )

    // Composite PEM should route to Keypair Studio and extract the private key
    await screen.findByLabelText("PKCS#8 私钥 PEM")

    // Uploading oversized file must clear stale outputs and show error_inputTooLarge
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const hugeFile = new File(["x"], "huge.pem", { type: "application/x-pem-file" })
    Object.defineProperty(hugeFile, "size", { value: 600_000 })
    fireEvent.change(fileInput, { target: { files: [hugeFile] } })

    await screen.findByText("输入文本超过 512 KB 安全上限。")
    expect(screen.queryByLabelText("PKCS#8 私钥 PEM")).not.toBeInTheDocument()

    // Uploading invalid binary file must show error_invalidPem rather than silently failing
    const garbageFile = new File([new Uint8Array([0xff, 0x00, 0x11, 0x22])], "bad.der", {
      type: "application/octet-stream",
    })
    fireEvent.change(fileInput, { target: { files: [garbageFile] } })
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("无效或不受支持的 PEM 容器。")
    })

    // Uploading valid binary DER X.509 certificate must auto-convert to PEM and extract SPKI
    const certBase64 = certOut.certificatePem!
      .replace(/-----BEGIN CERTIFICATE-----/, "")
      .replace(/-----END CERTIFICATE-----/, "")
      .replace(/\s+/g, "")
    const certDerBytes = Uint8Array.from(atob(certBase64), (c) => c.charCodeAt(0))
    const validDerFile = new File([certDerBytes], "bundle.der", {
      type: "application/pkix-cert",
    })
    fireEvent.change(fileInput, { target: { files: [validDerFile] } })
    await screen.findByLabelText("SPKI 公钥 PEM")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })
})
