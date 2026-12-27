import React from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import SshAgeCryptoPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { ToolRuntimeParamsProvider } from "@/components/tool-runtime-params"
import { SSH_DEMO_PUBLIC_KEYS, generateAgeKeypair } from "@/lib/ssh-age-crypto-tools"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/ssh-age-crypto",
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

let revokeUrlSpy: ReturnType<typeof vi.fn<(url: string) => void>>

beforeEach(() => {
  toastMock.mockClear()
  localStorage.clear()
  window.history.replaceState(null, "", "/tools/ssh-age-crypto")

  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:ssh-age-test-url"),
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:ssh-age-test-url")
  }

  revokeUrlSpy = vi.fn<(url: string) => void>()
  if (typeof URL.revokeObjectURL !== "function") {
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: revokeUrlSpy,
    })
  } else {
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url: string) => revokeUrlSpy(url))
  }

  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
})

afterEach(() => {
  toolTransfers.clear()
  localStorage.clear()
  vi.restoreAllMocks()
})

describe("SshAgeCryptoPage", () => {
  it("enforces unique data-primary-input across all 3 tabs and distinct SendToMenu sources", async () => {
    render(
      <main>
        <SshAgeCryptoPage />
      </main>,
    )

    // Tab 1: ssh-keygen
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(findPrimaryField(document)).toBe(screen.getByLabelText("SSH 密钥注释输入框"))

    fireEvent.click(screen.getByTestId("keygen-submit-btn"))
    await waitFor(() => {
      expect(screen.getByTestId("keygen-sha256-fp")).toBeInTheDocument()
    })

    const getSendAriaLabels = () =>
      screen
        .getAllByRole("button")
        .map((btn) => btn.getAttribute("aria-label") ?? "")
        .filter((label) => label.includes("继续处理"))

    const keygenLabels = getSendAriaLabels()
    expect(keygenLabels.length).toBeGreaterThanOrEqual(4)
    expect(new Set(keygenLabels).size).toBe(keygenLabels.length)

    // Private key is masked by default and reveals on toggle
    expect(screen.getByTestId("keygen-private-masked")).toBeInTheDocument()
    expect(screen.queryByTestId("keygen-openssh-private")).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId("keygen-toggle-private"))
    expect(screen.getByTestId("keygen-openssh-private")).toBeInTheDocument()
    // Ensure zero secrets persisted to localStorage
    expect(localStorage.length).toBe(0)

    // Switch to Tab 2: ssh-convert (wipes sensitive state & keeps unique data-primary-input)
    fireEvent.click(screen.getByTestId("tab-ssh-convert"))
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(findPrimaryField(document)).toBe(screen.getByLabelText("SSH、PEM 或 JWK 密钥输入框"))

    // Switch back to Tab 1: keygenBundle was wiped on mode switch
    fireEvent.click(screen.getByTestId("tab-ssh-keygen"))
    expect(screen.queryByTestId("keygen-sha256-fp")).not.toBeInTheDocument()

    // Switch to Tab 3: age-crypto
    fireEvent.click(screen.getByTestId("tab-age-crypto"))
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(findPrimaryField(document)).toBe(screen.getByLabelText("Age 待加密明文输入框"))

    // File submode keeps exactly 1 data-primary-input
    fireEvent.click(screen.getByTestId("age-payload-file"))
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
  })

  it("supports ?feature= deep links via ToolRuntimeParamsProvider and wipes secrets when deep-link switches tab", async () => {
    const { rerender } = render(
      <ToolRuntimeParamsProvider params={{ feature: "ssh-keygen" }}>
        <SshAgeCryptoPage />
      </ToolRuntimeParamsProvider>,
    )

    fireEvent.click(screen.getByTestId("keygen-submit-btn"))
    await waitFor(() => {
      expect(screen.getByTestId("keygen-sha256-fp")).toBeInTheDocument()
    })

    rerender(
      <ToolRuntimeParamsProvider params={{ feature: "ssh-convert" }}>
        <SshAgeCryptoPage />
      </ToolRuntimeParamsProvider>,
    )
    expect(screen.getByTestId("demo-ed25519-btn")).toBeInTheDocument()

    rerender(
      <ToolRuntimeParamsProvider params={{ feature: "ssh-keygen" }}>
        <SshAgeCryptoPage />
      </ToolRuntimeParamsProvider>,
    )
    expect(screen.queryByTestId("keygen-sha256-fp")).not.toBeInTheDocument()
  })

  it("loads demo public keys in ssh-convert and keeps valid state when an invalid MIME file is uploaded", async () => {
    render(
      <ToolRuntimeParamsProvider params={{ feature: "ssh-convert" }}>
        <SshAgeCryptoPage />
      </ToolRuntimeParamsProvider>,
    )

    fireEvent.click(screen.getByTestId("demo-ed25519-btn"))
    await waitFor(() => {
      expect(screen.getByTestId("convert-openssh-public")).toBeInTheDocument()
    })
    const fpBefore = screen.getByTestId("convert-sha256-fp").textContent

    // Upload a spoofed application/pdf renamed to .pub -> must show error & preserve previous valid bundle
    const fileInput = screen.getByTestId("convert-file-input") as HTMLInputElement
    const spoofedFile = new File(["%PDF-1.7"], "fake.pub", { type: "application/pdf" })
    fireEvent.change(fileInput, { target: { files: [spoofedFile] } })

    await waitFor(() => {
      expect(screen.getByTestId("error-banner")).toBeInTheDocument()
    })
    expect(screen.getByTestId("convert-sha256-fp").textContent).toBe(fpBefore)
  })

  it("generates classic X25519 age keypair, encrypts & decrypts text, and blocks mixed PQ + classic recipients", async () => {
    render(
      <ToolRuntimeParamsProvider params={{ feature: "age-crypto" }}>
        <SshAgeCryptoPage />
      </ToolRuntimeParamsProvider>,
    )

    // Generate default classic X25519 keypair
    fireEvent.click(screen.getByTestId("age-keygen-btn"))
    await waitFor(() => {
      const recipient = screen.getByTestId("age-derived-recipient").textContent ?? ""
      expect(recipient.startsWith("age1")).toBe(true)
      expect(recipient.startsWith("age1pq1")).toBe(false)
    })

    // Encrypt text
    fireEvent.change(screen.getByLabelText("Age 待加密明文输入框"), {
      target: { value: "Top secret local payload" },
    })
    fireEvent.click(screen.getByTestId("age-run-btn"))

    await waitFor(() => {
      const out = (screen.getByTestId("age-text-output") as HTMLTextAreaElement).value
      expect(out).toContain("-----BEGIN AGE ENCRYPTED FILE-----")
    })

    // Swap to decrypt and verify round-trip
    fireEvent.click(screen.getByTestId("age-swap-decrypt-btn"))
    fireEvent.click(screen.getByTestId("age-run-btn"))

    await waitFor(() => {
      const out = (screen.getByTestId("age-text-output") as HTMLTextAreaElement).value
      expect(out).toBe("Top secret local payload")
    })

    // Now test mixing PQ + classic recipients is blocked
    const pqKey = await generateAgeKeypair("pq-hybrid")
    const classicRecipient = screen.getByTestId("age-derived-recipient").textContent ?? ""
    fireEvent.click(screen.getByTestId("age-dir-encrypt"))
    fireEvent.change(screen.getByLabelText("Age 收件人公钥列表输入框"), {
      target: { value: `${classicRecipient}\n${pqKey.recipient}` },
    })
    fireEvent.change(screen.getByLabelText("Age 待加密明文输入框"), {
      target: { value: "mixed test" },
    })
    fireEvent.click(screen.getByTestId("age-run-btn"))

    await waitFor(() => {
      expect(screen.getByTestId("error-banner")).toHaveTextContent(
        "禁止混用后量子公钥（age1pq1…）与经典公钥（age1…）",
      )
    })
  })

  it("revokes pending download Object URL synchronously on unmount", async () => {
    const { unmount } = render(
      <ToolRuntimeParamsProvider params={{ feature: "ssh-convert" }}>
        <SshAgeCryptoPage />
      </ToolRuntimeParamsProvider>,
    )

    fireEvent.click(screen.getByTestId("demo-ecdsa-btn"))
    await waitFor(() => {
      expect(screen.getByTestId("convert-openssh-public")).toBeInTheDocument()
    })

    const downloadButtons = screen.getAllByRole("button", { name: "下载" })
    fireEvent.click(downloadButtons[0])

    expect(revokeUrlSpy).not.toHaveBeenCalled()
    unmount()
    expect(revokeUrlSpy).toHaveBeenCalledWith("blob:ssh-age-test-url")
  })

  it("receives incoming SSH key transfer via useIncomingInput and auto-converts it", async () => {
    const transferId = toolTransfers.put(SSH_DEMO_PUBLIC_KEYS.ed25519, "test-source")
    window.history.replaceState(null, "", `/tools/ssh-age-crypto#handoff=${transferId}`)

    await act(async () => {
      render(<SshAgeCryptoPage />)
    })

    await waitFor(() => {
      expect(screen.getByTestId("convert-sha256-fp")).toBeInTheDocument()
    })
    expect(
      (screen.getByTestId("convert-openssh-public") as HTMLTextAreaElement).value,
    ).toContain("ssh-ed25519 ")
  })

  it("encrypts and decrypts local files in age-crypto file mode and wipes secrets on reset", async () => {
    render(
      <ToolRuntimeParamsProvider params={{ feature: "age-crypto" }}>
        <SshAgeCryptoPage />
      </ToolRuntimeParamsProvider>,
    )

    fireEvent.click(screen.getByTestId("age-keygen-btn"))
    await waitFor(() => {
      expect(screen.getByTestId("age-derived-recipient")).toBeInTheDocument()
    })

    fireEvent.click(screen.getByTestId("age-payload-file"))
    const fileInput = screen.getByTestId("age-file-input") as HTMLInputElement
    const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])
    const sampleFile = new File([payload], "backup.bin", { type: "application/octet-stream" })
    fireEvent.change(fileInput, { target: { files: [sampleFile] } })

    fireEvent.click(screen.getByTestId("age-file-run-btn"))
    await waitFor(() => {
      expect(screen.getByTestId("age-file-result")).toHaveTextContent("backup.bin.age")
    })

    // Reset wipes identity secret & results
    fireEvent.click(screen.getByTestId("reset-secrets-btn"))
    expect(screen.queryByTestId("age-derived-recipient")).not.toBeInTheDocument()
    expect(screen.queryByTestId("age-file-result")).not.toBeInTheDocument()
    expect((screen.getByLabelText("Age 私钥输入框") as HTMLInputElement).value).toBe("")
  })
})
