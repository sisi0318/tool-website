import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import CryptoPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { ToolRuntimeParamsProvider } from "@/components/tool-runtime-params"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"
import { zhCrypto } from "@/lib/translations/zh-namespaces/crypto"
import { zhGmCrypto } from "@/lib/translations/zh-namespaces/gmCrypto"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/crypto",
}))

vi.mock("@/hooks/use-translations", () => ({
  useTranslations: (namespace: string, inlineDict?: Record<string, string>) => {
    const sharedBucket = (zh as Record<string, unknown>)[namespace] as
      | Record<string, string>
      | undefined
    return (key: string) => inlineDict?.[key] ?? sharedBucket?.[key] ?? key
  },
}))

const toastMock = vi.fn()
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastMock }) }))

function selectTab(name: string) {
  const tab = screen.getByRole("tab", { name })
  fireEvent.mouseDown(tab)
  fireEvent.click(tab)
}

beforeEach(() => {
  toastMock.mockClear()
  window.history.replaceState(null, "", "/tools/crypto")

  if (!navigator.clipboard) {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
        readText: vi.fn().mockResolvedValue(""),
      },
    })
  } else {
    vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
  }
})

afterEach(() => {
  toolTransfers.clear()
  vi.restoreAllMocks()
})

describe("CryptoPage (merged Symmetric AES/DES + GM Crypto SM2/SM4)", () => {
  it("renders Symmetric Crypto mode by default and switches cleanly to GM Crypto mode with unique primary inputs", async () => {
    render(
      <main>
        <CryptoPage />
      </main>,
    )

    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(screen.getByLabelText(zhCrypto.input)).toBeInTheDocument()

    // Switch to GM Crypto mode
    fireEvent.click(screen.getByRole("radio", { name: zhCrypto.modeGm }))

    const sm3Link = screen.getByRole("link", { name: zhGmCrypto.openSm3Tool })
    expect(sm3Link).toHaveAttribute("href", "/tools/hash?feature=SM3")

    const kpPrivInput = screen.getByLabelText(zhGmCrypto.keypairPrivateKeyLabel)
    expect(findPrimaryField(document)).toBe(kpPrivInput)
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)

    // Switch across GM tabs
    selectTab(zhGmCrypto.tabSm2Cipher)
    await waitFor(() => {
      const cipherInput = screen.getByLabelText(zhGmCrypto.sm2CipherPlainInputLabel)
      expect(findPrimaryField(document)).toBe(cipherInput)
      expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    })

    selectTab(zhGmCrypto.tabSm4)
    await waitFor(() => {
      const sm4Input = screen.getByLabelText(zhGmCrypto.sm4InputPlainLabel)
      expect(findPrimaryField(document)).toBe(sm4Input)
      expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    })
  })

  it("deep-links to SM4 via ?feature=sm4, runs RFC 8998 SM4-GCM round-trip, and clears stale output on edit", async () => {
    render(
      <ToolRuntimeParamsProvider params={{ feature: "sm4" }}>
        <main>
          <CryptoPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    fireEvent.click(await screen.findByRole("button", { name: zhGmCrypto.sm4LoadRfcVectorBtn }))
    fireEvent.click(screen.getByRole("button", { name: zhGmCrypto.sm4RunEncrypt }))

    const expectedCiphertext =
      "17f399f08c67d5ee19d0dc9969c4bb7d" +
      "5fd46fd3756489069157b282bb200735" +
      "d82710ca5c22f0ccfa7cbf93d496ac15" +
      "a56834cbcf98c397b4024a2691233b8d"
    const expectedTag = "83de3541e4c2b58177e065a9bf7b62ec"

    const combinedOut = (await screen.findByLabelText(
      zhGmCrypto.sm4GcmCombinedLabel,
    )) as HTMLTextAreaElement
    expect(combinedOut.value).toBe(expectedCiphertext + expectedTag)

    // Distinct SendToMenu labels on SM4-GCM output
    const sm4SendLabels = screen
      .getAllByRole("button")
      .map((btn) => btn.getAttribute("aria-label") ?? "")
      .filter((label) => label.includes("继续处理"))
    expect(sm4SendLabels).toHaveLength(3)
    expect(new Set(sm4SendLabels).size).toBe(3)

    // Editing AAD clears stale output
    const aadInput = screen.getByLabelText(zhGmCrypto.sm4AadLabel) as HTMLInputElement
    fireEvent.change(aadInput, { target: { value: "deadbeef" } })
    expect(screen.queryByLabelText(zhGmCrypto.sm4GcmCombinedLabel)).not.toBeInTheDocument()
  })

  it("deep-links to SM2 keygen via ?feature=sm2-keygen and completes SM2 keygen + sign/verify flow", async () => {
    render(
      <ToolRuntimeParamsProvider params={{ feature: "sm2-keygen" }}>
        <main>
          <CryptoPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    fireEvent.click(screen.getByRole("button", { name: zhGmCrypto.keypairGenerateBtn }))
    const privInput = screen.getByLabelText(zhGmCrypto.keypairPrivateKeyLabel) as HTMLInputElement
    expect(privInput.value).toMatch(/^[0-9a-f]{64}$/)

    fireEvent.click(screen.getByRole("button", { name: zhGmCrypto.keypairSendToSign }))
    const msgInput = (await screen.findByLabelText(
      zhGmCrypto.sm2SignMessageLabel,
    )) as HTMLTextAreaElement
    fireEvent.change(msgInput, { target: { value: "Contract #2026-GM" } })
    fireEvent.click(screen.getByRole("button", { name: zhGmCrypto.sm2SignRunSign }))

    const sigOutput = (await screen.findByLabelText(
      zhGmCrypto.sm2SignResultLabel,
    )) as HTMLTextAreaElement
    expect(sigOutput.value).toMatch(/^30[0-9a-f]+$/)

    fireEvent.click(screen.getByRole("button", { name: zhGmCrypto.sm2SignSendToVerify }))
    fireEvent.click(screen.getByRole("button", { name: zhGmCrypto.sm2SignRunVerify }))
    expect(await screen.findByText(zhGmCrypto.sm2VerifyPassTitle)).toBeInTheDocument()
  })
})
