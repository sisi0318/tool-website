import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import IdToolkitPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { toolTransfers } from "@/lib/tool-transfer"
import { en } from "@/lib/translations/en"
import { zhIdToolkit } from "@/lib/translations/zh-namespaces/idToolkit"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/id-toolkit",
}))
vi.mock("@/hooks/use-translations", () => {
  const translate = (key: string) => key
  return { useTranslations: () => translate }
})
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }))

beforeEach(() => {
  window.history.replaceState(null, "", "/tools/id-toolkit")
})

afterEach(() => {
  toolTransfers.clear()
})

describe("IdToolkitPage", () => {
  it("keeps zhIdToolkit and en.idToolkit translation keys 100% aligned", () => {
    const zhKeys = Object.keys(zhIdToolkit).sort()
    const enKeys = Object.keys(en.idToolkit).sort()
    expect(enKeys).toEqual(zhKeys)
  })

  it("unwraps incoming ID transfer.value, routes directly to Inspect & Decode tab, and decodes immediately", async () => {
    const incomingIds = [
      "0195b4a2-7c00-7d3a-8b1f-3c4d5e6f7a8b",
      "01JPR4M8X0G7K9V2N3B4C5D6E7",
      "1903067891234567890",
    ].join("\n")
    const id = toolTransfers.put(incomingIds, "uuid")
    window.history.replaceState(null, "", `/tools/id-toolkit#handoff=${id}`)

    render(
      <main>
        <IdToolkitPage />
      </main>,
    )

    const inspectTextarea = await screen.findByPlaceholderText("inspectInputPlaceholder")
    await waitFor(() => expect(inspectTextarea).toHaveValue(incomingIds))

    // Decoded results appear immediately without any envelope JSON leakage
    expect(screen.getByText("UUID v7 (Unix Epoch Time-Ordered)")).toBeInTheDocument()
    expect(screen.getByText("ULID (Crockford Base32)")).toBeInTheDocument()
    expect(screen.getByText("Snowflake 64-bit ID")).toBeInTheDocument()
    expect(screen.getByText(new Date(0x0195b4a27c00).toISOString())).toBeInTheDocument()

    // Unique active data-primary-input points to inspectTextarea
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(findPrimaryField(document)).toBe(inspectTextarea)
  })

  it("routes non-ID incoming text to Generate tab (UUID v5 namespace names)", async () => {
    const id = toolTransfers.put("www.example.com", "text-lines")
    window.history.replaceState(null, "", `/tools/id-toolkit#handoff=${id}`)

    render(
      <main>
        <IdToolkitPage />
      </main>,
    )

    const namesTextarea = await screen.findByPlaceholderText("namespaceNamesPlaceholder")
    await waitFor(() => expect(namesTextarea).toHaveValue("www.example.com"))
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(findPrimaryField(document)).toBe(namesTextarea)

    fireEvent.click(screen.getByRole("button", { name: "generateAction" }))
    expect(await screen.findByText("2ed6657d-e927-568b-95e1-2665a8aea6a2")).toBeInTheDocument()
  })

  it("generates Snowflake BigInt IDs with distinct SendToMenu sources and clears stale results on param change", async () => {
    render(
      <main>
        <IdToolkitPage />
      </main>,
    )

    // Switch to Snowflake
    fireEvent.click(screen.getByRole("radio", { name: /typeSnowflake/ }))
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)

    const countInput = screen.getByLabelText("countLabel")
    expect(findPrimaryField(document)).toBe(countInput)
    fireEvent.change(countInput, { target: { value: "3" } })

    fireEvent.click(screen.getByRole("button", { name: "generateAction" }))

    // Two SendToMenu controls on Snowflake view must have distinct accessible labels
    expect(
      await screen.findByRole("button", { name: "continue · sendGeneratedSource" }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "continue · sendSnowflakeHexSource" }),
    ).toBeInTheDocument()

    // Modifying datacenter ID invalidates stale batch
    const dcInput = screen.getByLabelText("snowflakeDatacenterLabel")
    fireEvent.change(dcInput, { target: { value: "7" } })
    expect(screen.queryByRole("button", { name: "continue · sendSnowflakeHexSource" })).not.toBeInTheDocument()
    expect(screen.getByText("outputEmpty")).toBeInTheDocument()
  })

  it("supports lossless UUID v1 <-> v6 conversion and mixed multi-type sample in Inspect tab", async () => {
    const rfcV1 = "c232ab00-9414-11ec-b3c8-9f6bdeced846"
    const rfcV6 = "1ec9414c-232a-6b00-b3c8-9f6bdeced846"
    const id = toolTransfers.put(rfcV1, "uuid")
    window.history.replaceState(null, "", `/tools/id-toolkit#handoff=${id}`)

    render(
      <main>
        <IdToolkitPage />
      </main>,
    )

    expect(await screen.findByText("2022-02-22T19:22:22.000Z")).toBeInTheDocument()

    const convertBtn = screen.getByRole("button", { name: "inspectV1ToV6Btn" })
    fireEvent.click(convertBtn)

    expect(await screen.findByText(rfcV6)).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "continue · sendConvertedSource #1" }),
    ).toBeInTheDocument()

    // Click mixed sample button
    fireEvent.click(screen.getByRole("button", { name: "loadMixedSample" }))
    expect(await screen.findByText("NIL UUID")).toBeInTheDocument()
    expect(screen.getByText("UUID v5 (SHA-1 Name-Based)")).toBeInTheDocument()
  })
})
