import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import HashPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { ToolRuntimeParamsProvider } from "@/components/tool-runtime-params"
import { toolTransfers } from "@/lib/tool-transfer"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/hash",
}))
vi.mock("@/hooks/use-translations", () => { const translate = (key: string) => key; return { useTranslations: () => translate } })
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock("@/components/tools/send-to-menu", () => ({
  SendToMenu: ({ source }: { source: string }) => (
    <button type="button" aria-label={`continue · ${source}`}>
      {source}
    </button>
  ),
}))
const hashFile = vi.hoisted(() => vi.fn())
vi.mock("@/lib/file-hash", () => ({ hashFile }))

describe("hash file input", () => {
  beforeEach(() => window.localStorage.clear())

  it("lets another file be dropped onto the chosen one to replace it", async () => {
    render(<HashPage />)
    const fileTab = screen.getByRole("tab", { name: "fileMode" })
    fireEvent.mouseDown(fileTab)
    await waitFor(() => expect(fileTab).toHaveAttribute("aria-selected", "true"))

    fireEvent.drop(screen.getByRole("button", { name: /dropFileHere/ }), { dataTransfer: { files: [new File(["a"], "first.txt")] } })
    expect(screen.getByText("first.txt")).toBeInTheDocument()

    fireEvent.drop(screen.getByText("first.txt"), { dataTransfer: { files: [new File(["b"], "second.txt")] } })
    expect(screen.getByText("second.txt")).toBeInTheDocument()
    expect(screen.queryByText("first.txt")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "replaceFile" })).toBeInTheDocument()
  })

  it("hashes the file off the main thread, once for all algorithms when all results are shown", async () => {
    hashFile.mockReset()
    hashFile.mockImplementation(async (request: { algorithms: unknown[] }, context: { onProgress?: (percent: number) => void }) => {
      context.onProgress?.(100)
      return request.algorithms.map((_, index) => `digest-${index}`)
    })
    render(<HashPage />)
    const fileTab = screen.getByRole("tab", { name: "fileMode" })
    fireEvent.mouseDown(fileTab)
    await waitFor(() => expect(fileTab).toHaveAttribute("aria-selected", "true"))
    const file = new File(["abc"], "data.bin")
    fireEvent.drop(screen.getByRole("button", { name: /dropFileHere/ }), { dataTransfer: { files: [file] } })

    fireEvent.click(screen.getByRole("button", { name: "calculate" }))
    expect(await screen.findByText("digest-0")).toBeInTheDocument()
    expect(hashFile.mock.calls[0][0]).toMatchObject({ file, algorithms: [{ algorithm: "md5" }] })

    fireEvent.click(screen.getByRole("switch", { name: "showAllResults" }))
    fireEvent.click(screen.getByRole("button", { name: "calculate" }))
    await waitFor(() => expect(hashFile).toHaveBeenCalledTimes(2))
    const algorithms = hashFile.mock.calls[1][0].algorithms as Array<{ algorithm: string; size?: number }>
    expect(algorithms.length).toBeGreaterThan(15)
    expect(algorithms).toContainEqual({ algorithm: "sha2", size: 256 })
    expect(await screen.findByText(`digest-${algorithms.length - 1}`)).toBeInTheDocument()
  })
})

describe("hash password-hash & KDF mode", () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.history.replaceState(null, "", "/tools/hash")
  })

  afterEach(() => {
    toolTransfers.clear()
  })

  it("switches to Password Hash & KDF mode with a single active primary input and derives HKDF", async () => {
    render(
      <main>
        <HashPage />
      </main>,
    )

    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)

    fireEvent.click(screen.getByRole("radio", { name: "modePasswordHash" }))
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)

    fireEvent.click(screen.getByRole("radio", { name: "familyHkdf" }))
    const ikmInput = screen.getByPlaceholderText("ikmPlaceholder")
    expect(findPrimaryField(document)).toBe(ikmInput)
    fireEvent.change(ikmInput, { target: { value: "initial-key-material" } })

    fireEvent.click(screen.getByRole("button", { name: "generateAction" }))
    const encodedOut = await screen.findByLabelText("encodedHashLabel")
    expect((encodedOut as HTMLTextAreaElement).value).toMatch(/^\$hkdf-sha256\$/)

    expect(
      screen.getByRole("button", { name: "continue · title · encodedHashLabel" }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "continue · title · derivedKeyHexLabel" }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "continue · title · derivedKeyBase64Label" }),
    ).toBeInTheDocument()

    // Editing input invalidates stale output immediately
    fireEvent.change(ikmInput, { target: { value: "modified-key-material" } })
    expect(screen.queryByLabelText("encodedHashLabel")).not.toBeInTheDocument()
  })

  it("deep-links via ?feature=argon2 and routes incoming $... hash strings to verify & inspect", async () => {
    const incomingBcrypt = "$2b$10$a0DqbAziXUztJR.vKhKyLOFrzEtm6Wi6SeZ9sAFwh46tj/NWNdZBm"
    const id = toolTransfers.put(incomingBcrypt, "hash")
    window.history.replaceState(null, "", `/tools/hash#handoff=${id}`)

    render(
      <ToolRuntimeParamsProvider params={{ feature: "argon2" }}>
        <main>
          <HashPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    const hashTextarea = await screen.findByPlaceholderText("verifyHashPlaceholder")
    await waitFor(() => expect(hashTextarea).toHaveValue(incomingBcrypt))
    expect(screen.getByText("Bcrypt ($2b$)")).toBeInTheDocument()
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(findPrimaryField(document)).toBe(hashTextarea)
  })
})
