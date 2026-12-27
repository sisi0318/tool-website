import React from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import GmCryptoPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { ToolRuntimeParamsProvider } from "@/components/tool-runtime-params"
import { GM_CRYPTO_LIMITS, deriveSm2PublicKey } from "@/lib/gm-crypto-tools"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"
import { zhGmCrypto } from "@/lib/translations/zh-namespaces/gmCrypto"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/gm-crypto",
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
  window.history.replaceState(null, "", "/tools/gm-crypto")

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

describe("GmCryptoPage", () => {
  it("switches across all 4 tabs with unique data-primary-input and renders the SM3 hash link", async () => {
    render(
      <main>
        <GmCryptoPage />
      </main>,
    )

    // SM3 suite link points to /tools/hash?feature=SM3
    const sm3Link = screen.getByRole("link", { name: zhGmCrypto.openSm3Tool })
    expect(sm3Link).toHaveAttribute("href", "/tools/hash?feature=SM3")

    // Tab 1: SM2 Keypair
    const kpPrivInput = screen.getByLabelText(zhGmCrypto.keypairPrivateKeyLabel)
    expect(findPrimaryField(document)).toBe(kpPrivInput)
    expect(document.querySelectorAll("[data-primary-input]").length).toBe(1)

    // Tab 2: SM2 Cipher
    selectTab(zhGmCrypto.tabSm2Cipher)
    await waitFor(() => {
      const cipherInput = screen.getByLabelText(zhGmCrypto.sm2CipherPlainInputLabel)
      expect(findPrimaryField(document)).toBe(cipherInput)
      expect(document.querySelectorAll("[data-primary-input]").length).toBe(1)
    })

    // Tab 3: SM2 Sign & Verify
    selectTab(zhGmCrypto.tabSm2Sign)
    await waitFor(() => {
      const signMsgInput = screen.getByLabelText(zhGmCrypto.sm2SignMessageLabel)
      expect(findPrimaryField(document)).toBe(signMsgInput)
      expect(document.querySelectorAll("[data-primary-input]").length).toBe(1)
    })

    // Tab 4: SM4 Block Cipher
    selectTab(zhGmCrypto.tabSm4)
    await waitFor(() => {
      const sm4Input = screen.getByLabelText(zhGmCrypto.sm4InputPlainLabel)
      expect(findPrimaryField(document)).toBe(sm4Input)
      expect(document.querySelectorAll("[data-primary-input]").length).toBe(1)
    })
  })

  it("routes ToolRuntimeParamsProvider feature deep-links and prefixed URL params", async () => {
    const { rerender, unmount } = render(
      <ToolRuntimeParamsProvider params={{ feature: "sm2-sign" }}>
        <main>
          <GmCryptoPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    await waitFor(() => {
      expect(screen.getByLabelText(zhGmCrypto.sm2SignMessageLabel)).toBeInTheDocument()
    })

    rerender(
      <ToolRuntimeParamsProvider params={{ feature: "sm4-ecb" }}>
        <main>
          <GmCryptoPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText(zhGmCrypto.sm4EcbWarningTitle)).toBeInTheDocument()
    })
    unmount()

    window.history.replaceState(null, "", "/tools/gm-crypto?gm-crypto_feature=sm2-cipher")
    render(
      <main>
        <GmCryptoPage />
      </main>,
    )
    await waitFor(() => {
      expect(screen.getByLabelText(zhGmCrypto.sm2CipherPlainInputLabel)).toBeInTheDocument()
    })
  })

  it("generates an SM2 keypair with 4 distinct SendToMenu sources and completes Cipher & Sign round-trips", async () => {
    render(
      <main>
        <GmCryptoPage />
      </main>,
    )

    // Generate CSPRNG SM2 keypair
    fireEvent.click(screen.getByRole("button", { name: zhGmCrypto.keypairGenerateBtn }))

    const privInput = screen.getByLabelText(zhGmCrypto.keypairPrivateKeyLabel) as HTMLInputElement
    expect(privInput.value).toMatch(/^[0-9a-f]{64}$/)

    const uncompOut = screen.getByLabelText(
      zhGmCrypto.pubkeyUncompressedLabel,
    ) as HTMLTextAreaElement
    const compOut = screen.getByLabelText(zhGmCrypto.pubkeyCompressedLabel) as HTMLInputElement
    const rawOut = screen.getByLabelText(zhGmCrypto.pubkeyRawLabel) as HTMLTextAreaElement
    expect(uncompOut.value).toMatch(/^04[0-9a-f]{128}$/)
    expect(compOut.value).toMatch(/^0[23][0-9a-f]{64}$/)
    expect(rawOut.value).toMatch(/^[0-9a-f]{128}$/)

    // Tab 1 has 4 SendToMenu buttons with distinct accessible labels
    const tab1SendLabels = screen
      .getAllByRole("button")
      .map((btn) => btn.getAttribute("aria-label") ?? "")
      .filter((label) => label.includes("继续处理"))
    expect(tab1SendLabels).toHaveLength(4)
    expect(new Set(tab1SendLabels).size).toBe(4)

    // One-click send keypair into Tab 2 (SM2 Cipher)
    fireEvent.click(screen.getByRole("button", { name: zhGmCrypto.keypairSendToCipher }))
    const cipherInput = (await screen.findByLabelText(
      zhGmCrypto.sm2CipherPlainInputLabel,
    )) as HTMLTextAreaElement
    const secretText = "GM/T 0003-2012 SM2 E2E test payload"
    fireEvent.change(cipherInput, { target: { value: secretText } })
    fireEvent.click(screen.getByRole("button", { name: zhGmCrypto.sm2CipherRunEncrypt }))

    const cipherOutput = (await screen.findByLabelText(
      zhGmCrypto.sm2CipherOutputTitle,
    )) as HTMLTextAreaElement
    expect(cipherOutput.value).toMatch(/^04[0-9a-f]+$/)

    // Send encrypted output to decrypt and verify round-trip
    fireEvent.click(screen.getByRole("button", { name: zhGmCrypto.sm2CipherUseOutputToDecrypt }))
    fireEvent.click(screen.getByRole("button", { name: zhGmCrypto.sm2CipherRunDecrypt }))
    const decryptedOutput = (await screen.findByLabelText(
      zhGmCrypto.sm2CipherOutputTitle,
    )) as HTMLTextAreaElement
    expect(decryptedOutput.value).toBe(secretText)

    // Back to Tab 1 and send keypair into Tab 3 (SM2 Sign & Verify)
    selectTab(zhGmCrypto.tabSm2Keypair)
    fireEvent.click(await screen.findByRole("button", { name: zhGmCrypto.keypairSendToSign }))

    const msgInput = (await screen.findByLabelText(
      zhGmCrypto.sm2SignMessageLabel,
    )) as HTMLTextAreaElement
    fireEvent.change(msgInput, { target: { value: "Contract #2026-GM" } })
    fireEvent.click(screen.getByRole("button", { name: zhGmCrypto.sm2SignRunSign }))

    const sigOutput = (await screen.findByLabelText(
      zhGmCrypto.sm2SignResultLabel,
    )) as HTMLTextAreaElement
    expect(sigOutput.value).toMatch(/^30[0-9a-f]+$/)

    // Send signature to Verify mode -> valid badge
    fireEvent.click(screen.getByRole("button", { name: zhGmCrypto.sm2SignSendToVerify }))
    fireEvent.click(screen.getByRole("button", { name: zhGmCrypto.sm2SignRunVerify }))
    expect(await screen.findByText(zhGmCrypto.sm2VerifyPassTitle)).toBeInTheDocument()

    // Tamper message -> stale verify status cleared, re-verify fails
    const verifyMsgInput = screen.getByLabelText(zhGmCrypto.sm2SignMessageLabel)
    fireEvent.change(verifyMsgInput, { target: { value: "Contract #2026-GM-TAMPERED" } })
    expect(screen.queryByText(zhGmCrypto.sm2VerifyPassTitle)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: zhGmCrypto.sm2SignRunVerify }))
    expect(await screen.findByText(zhGmCrypto.sm2VerifyFailTitle)).toBeInTheDocument()
  })

  it("runs RFC 8998 SM4-GCM encrypt/decrypt, verifies distinct SendToMenu sources, and clears stale output on edit", async () => {
    render(
      <ToolRuntimeParamsProvider params={{ feature: "sm4" }}>
        <main>
          <GmCryptoPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    // Load RFC 8998 official vector and encrypt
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
    const cipherOnlyOut = screen.getByLabelText(
      zhGmCrypto.sm4GcmCipherOnlyLabel,
    ) as HTMLTextAreaElement
    const tagOut = screen.getByLabelText(zhGmCrypto.sm4GcmTagOutputLabel) as HTMLInputElement

    expect(cipherOnlyOut.value).toBe(expectedCiphertext)
    expect(tagOut.value).toBe(expectedTag)
    expect(combinedOut.value).toBe(expectedCiphertext + expectedTag)

    // Tab 4 GCM output has 3 SendToMenu triggers with distinct sources
    const sm4SendLabels = screen
      .getAllByRole("button")
      .map((btn) => btn.getAttribute("aria-label") ?? "")
      .filter((label) => label.includes("继续处理"))
    expect(sm4SendLabels).toHaveLength(3)
    expect(new Set(sm4SendLabels).size).toBe(3)

    // Editing AAD immediately clears stale ciphertext output
    const aadInput = screen.getByLabelText(zhGmCrypto.sm4AadLabel) as HTMLInputElement
    const originalAad = aadInput.value
    fireEvent.change(aadInput, { target: { value: "deadbeef" } })
    expect(screen.queryByLabelText(zhGmCrypto.sm4GcmCombinedLabel)).not.toBeInTheDocument()

    // Restore original AAD, re-encrypt, and use output to decrypt
    fireEvent.change(aadInput, { target: { value: originalAad } })
    fireEvent.click(screen.getByRole("button", { name: zhGmCrypto.sm4RunEncrypt }))
    fireEvent.click(await screen.findByRole("button", { name: zhGmCrypto.sm4UseOutputToDecrypt }))
    fireEvent.click(screen.getByRole("button", { name: zhGmCrypto.sm4RunDecrypt }))

    expect(await screen.findByText(zhGmCrypto.sm4GcmAuthVerifiedBadge)).toBeInTheDocument()
    const decOut = screen.getByLabelText(zhGmCrypto.sm4OutputTitle) as HTMLTextAreaElement
    expect(decOut.value).toBe(
      "aaaaaaaaaaaaaaaabbbbbbbbbbbbbbbb" +
        "ccccccccccccccccdddddddddddddddd" +
        "eeeeeeeeeeeeeeeeffffffffffffffff" +
        "eeeeeeeeeeeeeeeeaaaaaaaaaaaaaaaa",
    )
  })

  it("unwraps useIncomingInput transfer.value for SM2 keys, text, and rejects oversized files before reading", async () => {
    const samplePriv = "3945208f7b2144b13f36e38ac6d39f95889393692860b51a42fb81ef4df7c5b8"
    const expectedPub = deriveSm2PublicKey(samplePriv)

    // 1. Incoming SM2 private key auto-routes to Tab 1 and derives public keys
    const keyTransferId = toolTransfers.put(samplePriv, "external-key-tool", "gm-crypto")
    window.history.replaceState(
      null,
      "",
      `/tools/gm-crypto#handoff=${encodeURIComponent(keyTransferId)}`,
    )

    const { unmount } = render(
      <main>
        <GmCryptoPage />
      </main>,
    )

    await waitFor(() => {
      const pubUncomp = screen.getByLabelText(
        zhGmCrypto.pubkeyUncompressedLabel,
      ) as HTMLTextAreaElement
      expect(pubUncomp.value).toBe(expectedPub.uncompressed)
    })
    unmount()

    // 2. Incoming plain text auto-routes to SM4 input panel
    const textTransferId = toolTransfers.put("CrossToolSM4Payload", "encoding", "gm-crypto")
    window.history.replaceState(
      null,
      "",
      `/tools/gm-crypto#handoff=${encodeURIComponent(textTransferId)}`,
    )
    const renderedText = render(
      <main>
        <GmCryptoPage />
      </main>,
    )
    await waitFor(() => {
      const sm4Input = screen.getByLabelText(
        zhGmCrypto.sm4InputPlainLabel,
      ) as HTMLTextAreaElement
      expect(sm4Input.value).toBe("CrossToolSM4Payload")
    })
    renderedText.unmount()

    // 3. Oversized incoming File is rejected before arrayBuffer() is called
    const hugeFile = new File(["x"], "huge.txt", { type: "text/plain" })
    Object.defineProperty(hugeFile, "size", { value: GM_CRYPTO_LIMITS.maxTextFileBytes + 1 })
    const arrayBufferSpy = vi.fn().mockResolvedValue(new ArrayBuffer(0))
    hugeFile.arrayBuffer = arrayBufferSpy
    const fileTransferId = toolTransfers.put(hugeFile, "file-source", "gm-crypto")
    window.history.replaceState(
      null,
      "",
      `/tools/gm-crypto#handoff=${encodeURIComponent(fileTransferId)}`,
    )

    render(
      <main>
        <GmCryptoPage />
      </main>,
    )

    await waitFor(() => {
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: zhGmCrypto.errorFileTooLarge,
          variant: "destructive",
        }),
      )
    })
    expect(arrayBufferSpy).not.toHaveBeenCalled()
  })

  it("guards slow async file import with ioTaskSeqRef so stale reads cannot overwrite fresh edits", async () => {
    render(
      <ToolRuntimeParamsProvider params={{ feature: "sm4" }}>
        <main>
          <GmCryptoPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    const sm4Textarea = (await screen.findByLabelText(
      zhGmCrypto.sm4InputPlainLabel,
    )) as HTMLTextAreaElement

    let resolveSlowFile!: (buf: ArrayBuffer) => void
    const slowFile = new File(["STALE_FILE_CONTENT"], "stale.txt", { type: "text/plain" })
    slowFile.arrayBuffer = () =>
      new Promise<ArrayBuffer>((resolve) => {
        resolveSlowFile = resolve
      })

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(fileInput, { target: { files: [slowFile] } })

    // User manually types fresh content before slow file finishes
    fireEvent.change(sm4Textarea, { target: { value: "FRESH_MANUAL_INPUT" } })
    expect(sm4Textarea.value).toBe("FRESH_MANUAL_INPUT")

    // Resolve slow file now — must be ignored by ioTaskSeqRef
    await act(async () => {
      resolveSlowFile(new TextEncoder().encode("STALE_FILE_CONTENT").buffer)
      await Promise.resolve()
    })

    expect(sm4Textarea.value).toBe("FRESH_MANUAL_INPUT")
  })
})
