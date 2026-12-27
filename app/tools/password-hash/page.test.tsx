import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import PasswordHashPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { toolTransfers } from "@/lib/tool-transfer"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/password-hash",
}))
vi.mock("@/hooks/use-translations", () => {
  const translate = (key: string) => key
  return { useTranslations: () => translate }
})
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }))

beforeEach(() => {
  window.history.replaceState(null, "", "/tools/password-hash")
})

afterEach(() => {
  toolTransfers.clear()
})

describe("PasswordHashPage", () => {
  it("routes incoming plaintext to generate password input without serializing the transfer envelope", async () => {
    const id = toolTransfers.put("CrossToolSecret!2026", "password-generator")
    window.history.replaceState(null, "", `/tools/password-hash#handoff=${id}`)

    render(
      <main>
        <PasswordHashPage />
      </main>,
    )

    const passwordInput = await screen.findByPlaceholderText("passwordPlaceholder")
    await waitFor(() => expect(passwordInput).toHaveValue("CrossToolSecret!2026"))
    expect(findPrimaryField(document)).toBe(passwordInput)
  })

  it("routes incoming $... encoded hash strings directly to the verify & inspect tab", async () => {
    const incomingBcrypt = "$2b$10$a0DqbAziXUztJR.vKhKyLOFrzEtm6Wi6SeZ9sAFwh46tj/NWNdZBm"
    const id = toolTransfers.put(incomingBcrypt, "hash")
    window.history.replaceState(null, "", `/tools/password-hash#handoff=${id}`)

    render(
      <main>
        <PasswordHashPage />
      </main>,
    )

    const hashTextarea = await screen.findByPlaceholderText("verifyHashPlaceholder")
    await waitFor(() => expect(hashTextarea).toHaveValue(incomingBcrypt))
    expect(screen.getByText("Bcrypt ($2b$)")).toBeInTheDocument()
    expect(findPrimaryField(document)).toBe(hashTextarea)
  })

  it("uses distinct SendToMenu labels, pairs derived output on sendToVerify, and clears stale results on input change", async () => {
    render(
      <main>
        <PasswordHashPage />
      </main>,
    )

    // Switch to HKDF for instant deterministic derivation in jsdom
    fireEvent.click(screen.getByRole("radio", { name: "familyHkdf" }))
    const ikmInput = screen.getByPlaceholderText("ikmPlaceholder")
    fireEvent.change(ikmInput, { target: { value: "initial-key-material" } })

    fireEvent.click(screen.getByRole("button", { name: "generateAction" }))

    const encodedOut = await screen.findByLabelText("encodedHashLabel")
    expect((encodedOut as HTMLTextAreaElement).value).toMatch(/^\$hkdf-sha256\$/)

    // Three SendToMenu triggers must have distinct accessible labels
    expect(
      screen.getByRole("button", { name: "continue · title · encodedHashLabel" }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "continue · title · derivedKeyHexLabel" }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "continue · title · derivedKeyBase64Label" }),
    ).toBeInTheDocument()

    // Editing the input invalidates stale output immediately
    fireEvent.change(ikmInput, { target: { value: "modified-key-material" } })
    expect(screen.queryByLabelText("encodedHashLabel")).not.toBeInTheDocument()

    // Re-derive and send to verify tab
    fireEvent.click(screen.getByRole("button", { name: "generateAction" }))
    const freshEncoded = (await screen.findByLabelText("encodedHashLabel")) as HTMLTextAreaElement
    const generatedHashValue = freshEncoded.value

    fireEvent.click(screen.getByRole("button", { name: "sendToVerify" }))
    const verifyTextarea = await screen.findByPlaceholderText("verifyHashPlaceholder")
    const candidateInput = screen.getByPlaceholderText("candidatePasswordPlaceholder")
    expect(verifyTextarea).toHaveValue(generatedHashValue)
    expect(candidateInput).toHaveValue("modified-key-material")
  })
})
