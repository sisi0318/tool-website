import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import UUIDPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { ToolRuntimeParamsProvider } from "@/components/tool-runtime-params"
import { toolTransfers } from "@/lib/tool-transfer"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/uuid",
}))
vi.mock("@/hooks/use-translations", () => {
  const translate = (key: string) => key
  return { useTranslations: () => translate }
})
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }))

beforeEach(() => {
  window.history.replaceState(null, "", "/tools/uuid")
})

afterEach(() => {
  toolTransfers.clear()
})

describe("UUIDPage (merged Classic UUID + Distributed ID & Decoder)", () => {
  it("routes non-ID incoming text in toolkit mode to UUID v5 namespace generation", async () => {
    const id = toolTransfers.put("www.example.com", "text-lines")
    window.history.replaceState(null, "", `/tools/uuid#handoff=${id}`)

    render(
      <ToolRuntimeParamsProvider params={{ feature: "v5" }}>
        <main>
          <UUIDPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    const namesTextarea = await screen.findByPlaceholderText("namespaceNamesPlaceholder")
    await waitFor(() => expect(namesTextarea).toHaveValue("www.example.com"))
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(findPrimaryField(document)).toBe(namesTextarea)

    fireEvent.click(screen.getByRole("button", { name: "generateAction" }))
    expect(await screen.findByText("2ed6657d-e927-568b-95e1-2665a8aea6a2")).toBeInTheDocument()
  })

  it("starts in Classic UUID mode with a single primary input and switches cleanly to Distributed ID mode", () => {
    render(
      <main>
        <UUIDPage />
      </main>,
    )

    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(screen.getByRole("button", { name: "generate" })).toBeInTheDocument()

    // Switch to Distributed ID & Decoder mode
    fireEvent.click(screen.getByRole("radio", { name: "modeToolkit" }))
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(screen.getByRole("button", { name: "generateAction" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "generate" })).not.toBeInTheDocument()
  })

  it("deep-links to Snowflake via ?feature=snowflake with distinct SendToMenu sources and clears stale output on edit", async () => {
    render(
      <ToolRuntimeParamsProvider params={{ feature: "snowflake" }}>
        <main>
          <UUIDPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    const countInput = screen.getByLabelText("countLabel")
    expect(findPrimaryField(document)).toBe(countInput)
    fireEvent.change(countInput, { target: { value: "3" } })

    fireEvent.click(screen.getByRole("button", { name: "generateAction" }))

    expect(
      await screen.findByRole("button", { name: "continue · sendGeneratedSource" }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "continue · sendSnowflakeHexSource" }),
    ).toBeInTheDocument()

    const dcInput = screen.getByLabelText("snowflakeDatacenterLabel")
    fireEvent.change(dcInput, { target: { value: "7" } })
    expect(
      screen.queryByRole("button", { name: "continue · sendSnowflakeHexSource" }),
    ).not.toBeInTheDocument()
    expect(screen.getByText("outputEmpty")).toBeInTheDocument()
  })

  it("deep-links to Inspect & Decode via ?feature=decode, unwraps incoming IDs, and supports UUID v1 <-> v6 conversion", async () => {
    const rfcV1 = "c232ab00-9414-11ec-b3c8-9f6bdeced846"
    const rfcV6 = "1ec9414c-232a-6b00-b3c8-9f6bdeced846"
    const id = toolTransfers.put(rfcV1, "uuid")
    window.history.replaceState(null, "", `/tools/uuid#handoff=${id}`)

    render(
      <ToolRuntimeParamsProvider params={{ feature: "decode" }}>
        <main>
          <UUIDPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    const inspectTextarea = await screen.findByPlaceholderText("inspectInputPlaceholder")
    await waitFor(() => expect(inspectTextarea).toHaveValue(rfcV1))
    expect(document.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(findPrimaryField(document)).toBe(inspectTextarea)

    expect(await screen.findByText("2022-02-22T19:22:22.000Z")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "inspectV1ToV6Btn" }))
    expect(await screen.findByText(rfcV6)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "loadMixedSample" }))
    expect(await screen.findByText("NIL UUID")).toBeInTheDocument()
    expect(screen.getByText("UUID v5 (SHA-1 Name-Based)")).toBeInTheDocument()
  })
})
