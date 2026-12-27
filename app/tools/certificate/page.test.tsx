import React from "react"
import { fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import CertificatePage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { ToolRuntimeParamsProvider } from "@/components/tool-runtime-params"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"
import { zhCertificateTools } from "@/lib/translations/zh-namespaces/certificateTools"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/certificate",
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

function getAllSendToLabels(): string[] {
  const buttons = screen.queryAllByRole("button", { name: /^继续处理 · / })
  return buttons.map((btn) => btn.getAttribute("aria-label") ?? "")
}

beforeEach(() => {
  window.history.replaceState(null, "", "/tools/certificate")
})

afterEach(() => {
  toolTransfers.clear()
  vi.restoreAllMocks()
})

describe("CertificatePage (merged Inspect Cert/Key + Keypair, X.509 & JWT Studio)", () => {
  it("starts in Inspect mode with a single primary input and switches cleanly to Studio mode", async () => {
    render(
      <main>
        <CertificatePage />
      </main>,
    )

    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(screen.getByPlaceholderText(zhCertificateTools.placeholder)).toBeInTheDocument()

    // Switch to Studio mode
    fireEvent.click(screen.getByRole("radio", { name: zhCertificateTools.modeStudio }))
    const kpImport = await screen.findByLabelText(
      "粘贴 PKCS#8 私钥 PEM、SPKI 公钥 PEM、X.509 证书 PEM、JWK 或 JWKS JSON",
    )
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(findPrimaryField(document)).toBe(kpImport)
  })

  it("deep-links to X.509 via ?feature=x509, generates cert/CSR with unique SendToMenu labels, and inspects generated cert in-page", async () => {
    render(
      <ToolRuntimeParamsProvider params={{ feature: "x509" }}>
        <main>
          <CertificatePage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    const cnInput = await screen.findByLabelText("Common Name (CN)")
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(findPrimaryField(document)).toBe(cnInput)

    fireEvent.click(screen.getByRole("button", { name: "生成 X.509 证书 / CSR" }))
    const certPemOut = (await screen.findByLabelText("X.509 证书 PEM")) as HTMLTextAreaElement
    expect(certPemOut.value).toContain("-----BEGIN CERTIFICATE-----")
    expect((screen.getByLabelText("PKCS#10 CSR PEM") as HTMLTextAreaElement).value).toContain(
      "-----BEGIN CERTIFICATE REQUEST-----",
    )

    const labels = getAllSendToLabels()
    expect(labels).toHaveLength(3)
    expect(new Set(labels).size).toBe(3)

    // Clicking "去证书查看器检视" switches to Inspect mode in-page with the PEM populated
    const generatedCertPem = certPemOut.value
    const inspectButtons = screen.getAllByRole("button", { name: "去证书查看器检视" })
    fireEvent.click(inspectButtons[0])

    const inspectInput = (await screen.findByPlaceholderText(
      zhCertificateTools.placeholder,
    )) as HTMLTextAreaElement
    expect(inspectInput.value).toBe(generatedCertPem)
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
  })

  it("deep-links to JWT via ?feature=jwt-sign, completes Sign -> Verify -> alg=none rejection flow", async () => {
    render(
      <ToolRuntimeParamsProvider params={{ feature: "jwt-sign" }}>
        <main>
          <CertificatePage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    const payloadArea = await screen.findByLabelText("Payload JSON")
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(findPrimaryField(document)).toBe(payloadArea)

    fireEvent.click(screen.getByRole("button", { name: "签名生成 JWT" }))
    const signedJwtArea = await screen.findByLabelText("已签发 JWT Token")
    expect((signedJwtArea as HTMLTextAreaElement).value.split(".")).toHaveLength(3)

    fireEvent.click(screen.getByRole("button", { name: "送去验签校验" }))
    await screen.findByText("签名与声明全部校验通过")
    expect(screen.getByText("签名有效 (Signature Verified)")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "测试 alg=none 攻击拦截" }))
    fireEvent.click(screen.getByRole("button", { name: "执行加密学验签" }))
    await screen.findByText("已拒绝危险或不支持的算法")
  })
})
