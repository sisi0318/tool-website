import React from "react"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import ColorPaletteWcagPage from "./page"
import type { ToolTransfer } from "@/lib/tool-transfer"

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  copyTextToClipboard: vi.fn(async () => true),
  downloadBlob: vi.fn(),
  incomingCallback: null as ((transfer: ToolTransfer) => void) | null,
  runtimeParams: null as { feature?: string; handoff?: string } | null,
}))

vi.mock("@/hooks/use-incoming-input", () => ({
  useIncomingInput: (cb: (transfer: ToolTransfer) => void) => {
    mocks.incomingCallback = cb
  },
}))

vi.mock("@/components/tool-runtime-params", () => ({
  useToolRuntimeParams: () => mocks.runtimeParams,
}))

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mocks.toast }),
}))

vi.mock("@/hooks/use-translations", () => {
  const translate = (key: string) => key
  return { useTranslations: () => translate }
})

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: mocks.copyTextToClipboard,
}))

vi.mock("@/lib/object-url", () => ({
  downloadBlob: mocks.downloadBlob,
}))

vi.mock("@/components/tools/send-to-menu", () => ({
  SendToMenu: ({ source }: { source: string }) => (
    <button type="button" data-testid={`send-to-${source}`}>
      {source}
    </button>
  ),
}))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.incomingCallback = null
  mocks.runtimeParams = null
})

describe("ColorPaletteWcagPage", () => {
  it("renders Tab 1 with a single primary input, distinct SendToMenu sources, WCAG scoreboard, and 4 CVD cards", () => {
    const { container } = render(<ColorPaletteWcagPage />)

    expect(container.querySelectorAll("[data-primary-input]")).toHaveLength(1)

    const sendButtons = screen.getAllByTestId(/^send-to-/)
    const sources = sendButtons.map((el) => el.textContent)
    expect(sources.length).toBeGreaterThanOrEqual(2)
    expect(new Set(sources).size).toBe(sources.length)

    // Default pair #5eb07c on #ffffff fails AA normal -> shows auto-fix options & 4 CVD cards
    expect(screen.getByTestId("wcag-contrast-ratio").textContent).toMatch(/^\d+\.\d{2}:1$/)
    expect(screen.getByText("cvd_protanopia")).toBeInTheDocument()
    expect(screen.getByText("cvd_deuteranopia")).toBeInTheDocument()
    expect(screen.getByText("cvd_tritanopia")).toBeInTheDocument()
    expect(screen.getByText("cvd_achromatopsia")).toBeInTheDocument()
  })

  it("applies one-click OKLCH auto-fix to achieve >= 4.5:1 AA contrast", () => {
    render(<ColorPaletteWcagPage />)

    const initialRatio = Number.parseFloat(screen.getByTestId("wcag-contrast-ratio").textContent ?? "1")
    expect(initialRatio).toBeLessThan(4.5)

    // Click the first "autoFixApply" button (AA foreground fix)
    const applyButtons = screen.getAllByRole("button", { name: "autoFixApply" })
    fireEvent.click(applyButtons[0])

    const updatedRatio = Number.parseFloat(screen.getByTestId("wcag-contrast-ratio").textContent ?? "1")
    expect(updatedRatio).toBeGreaterThanOrEqual(4.5)
    expect(mocks.toast).toHaveBeenCalled()
  })

  it("handles alpha compositing, color swap, and invalid input errors gracefully", () => {
    render(<ColorPaletteWcagPage />)
    const fgInput = screen.getByLabelText("foregroundLabel")
    const bgInput = screen.getByLabelText("backgroundLabel")

    fireEvent.change(fgInput, { target: { value: "rgba(0, 0, 0, 0.5)" } })
    fireEvent.change(bgInput, { target: { value: "#ffffff" } })
    expect(screen.getByText(/alphaCompositedHint/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "swapColors" }))
    expect(fgInput).toHaveValue("#ffffff")
    expect(bgInput).toHaveValue("rgba(0, 0, 0, 0.5)")

    fireEvent.change(fgInput, { target: { value: "not-a-color" } })
    expect(screen.getByRole("alert")).toHaveTextContent("error_invalidColor")
  })

  it("unwraps transfer.value in useIncomingInput and syncs valid CSS colors (including oklch)", () => {
    render(<ColorPaletteWcagPage />)
    expect(mocks.incomingCallback).not.toBeNull()

    act(() => {
      mocks.incomingCallback?.({
        value: "oklch(0.62 0.19 260)",
        valueType: "string",
        source: "color-picker-hex",
      })
    })
    expect(screen.getByLabelText("foregroundLabel")).toHaveValue("oklch(0.62 0.19 260)")

    // Invalid incoming text should warn via destructive toast and keep previous valid value
    act(() => {
      mocks.incomingCallback?.({
        value: "hello world not a color",
        valueType: "string",
        source: "text-lines",
      })
    })
    expect(screen.getByLabelText("foregroundLabel")).toHaveValue("oklch(0.62 0.19 260)")
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "incomingColorInvalid", variant: "destructive" }),
    )
  })

  it("renders Tab 2 OKLCH 50-950 scale, distinct SendToMenu sources, all 5 export formats, and swatch-to-contrast handoff", () => {
    mocks.runtimeParams = { feature: "palette" }
    const { container } = render(<ColorPaletteWcagPage />)

    // Tab 2 should be active via runtime feature param
    expect(container.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(screen.getByTestId("swatch-50")).toBeInTheDocument()
    expect(screen.getByTestId("swatch-500")).toBeInTheDocument()
    expect(screen.getByTestId("swatch-950")).toBeInTheDocument()

    // Verify all rendered SendToMenu sources in Tab 2 are distinct
    const sendButtons = screen.getAllByTestId(/^send-to-/)
    const sources = sendButtons.map((el) => el.textContent)
    expect(sources).toEqual(
      expect.arrayContaining([
        "color-palette-wcag-brand-color",
        "color-palette-wcag-tokens",
        "color-palette-wcag-svg",
      ]),
    )
    expect(new Set(sources).size).toBe(sources.length)

    // Switch through all 5 export formats
    const codeEl = () => screen.getByTestId("palette-export-code").textContent ?? ""
    expect(codeEl()).toContain("@theme {")

    fireEvent.click(screen.getByRole("button", { name: "exportFormatTw3" }))
    expect(codeEl()).toContain("module.exports = {")

    fireEvent.click(screen.getByRole("button", { name: "exportFormatCss" }))
    expect(codeEl()).toContain(":root {")
    expect(codeEl()).toContain("oklch(")
    fireEvent.click(screen.getByRole("button", { name: "HEX" }))
    expect(codeEl()).toContain("#")

    fireEvent.click(screen.getByRole("button", { name: "exportFormatJson" }))
    expect(codeEl()).toContain('"$type": "color"')

    fireEvent.click(screen.getByRole("button", { name: "exportFormatSvg" }))
    expect(codeEl()).toContain('<svg xmlns="http://www.w3.org/2000/svg"')

    // Download triggers downloadBlob
    fireEvent.click(screen.getByRole("button", { name: "downloadFile" }))
    expect(mocks.downloadBlob).toHaveBeenCalledTimes(1)

    // Clicking "Test Contrast" on swatch 500 switches to Tab 1 with that swatch's hex
    const testContrastButtons = screen.getAllByRole("button", { name: "sendToContrast" })
    fireEvent.click(testContrastButtons[5])
    expect(screen.getByTestId("wcag-contrast-ratio")).toBeInTheDocument()
  })
})
