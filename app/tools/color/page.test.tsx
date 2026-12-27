import React from "react"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import ColorPickerPage from "./page"
import type { ToolTransfer } from "@/lib/tool-transfer"

const colorMocks = vi.hoisted(() => ({
  incomingCallback: null as ((transfer: ToolTransfer) => void) | null,
  runtimeParams: null as { feature?: string; handoff?: string } | null,
  toast: vi.fn(),
  downloadBlob: vi.fn(),
}))

vi.mock("@/hooks/use-translations", () => { const translate = (key: string) => key; return { useTranslations: () => translate } })
vi.mock("@/lib/clipboard", () => ({ copyTextToClipboard: vi.fn(async () => true) }))
vi.mock("@/lib/object-url", () => ({ downloadBlob: colorMocks.downloadBlob }))
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: colorMocks.toast }) }))
vi.mock("@/components/tool-runtime-params", () => ({
  useToolRuntimeParams: () => colorMocks.runtimeParams,
}))
vi.mock("@/hooks/use-incoming-input", () => ({
  useIncomingInput: (cb: (transfer: ToolTransfer) => void) => {
    colorMocks.incomingCallback = cb
  },
}))
vi.mock("@/components/tools/send-to-menu", () => ({
  SendToMenu: ({ source }: { source: string }) => <button type="button" data-testid={`send-to-${source}`}>{source}</button>,
}))

describe("color picker formats", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    colorMocks.runtimeParams = null
    colorMocks.incomingCallback = null
    colorMocks.toast.mockClear()
    colorMocks.downloadBlob.mockClear()
  })
  afterEach(() => { vi.useRealTimers() })

  it("applies a typed rgb() value to the other formats and keeps the text being typed", () => {
    render(<ColorPickerPage />)
    fireEvent.change(screen.getByLabelText("rgb"), { target: { value: "rgb(255 0 0)" } })
    act(() => { vi.advanceTimersByTime(200) })
    expect(screen.getByLabelText("hex")).toHaveValue("#ff0000")
    expect(screen.getByLabelText("hsl")).toHaveValue("hsl(0, 100%, 50%)")
    expect(screen.getByLabelText("rgb")).toHaveValue("rgb(255 0 0)")
  })

  it("accepts cmyk and lch input", () => {
    render(<ColorPickerPage />)
    fireEvent.change(screen.getByLabelText("cmyk"), { target: { value: "device-cmyk(0% 0% 100% 0%)" } })
    act(() => { vi.advanceTimersByTime(200) })
    expect(screen.getByLabelText("hex")).toHaveValue("#ffff00")
    fireEvent.change(screen.getByLabelText("lch"), { target: { value: "lch(50% 0 0)" } })
    act(() => { vi.advanceTimersByTime(200) })
    expect(screen.getByLabelText("hex")).toHaveValue("#777777")
  })

  it("marks text it cannot parse instead of ignoring it silently", () => {
    render(<ColorPickerPage />)
    fireEvent.change(screen.getByLabelText("rgb"), { target: { value: "rgb(300, 0, 0)" } })
    expect(screen.getByLabelText("rgb")).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByText("invalidFormat")).toBeInTheDocument()
    act(() => { vi.advanceTimersByTime(200) })
    expect(screen.getByLabelText("hex")).toHaveValue("#106a2f")
  })

  it("does not roll the formats back when the copied badge expires", async () => {
    render(<ColorPickerPage />)
    fireEvent.click(screen.getAllByRole("button", { name: "copy" })[0])
    await act(async () => {})
    expect(screen.getByText("copiedToClipboard")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "#ff0000" }))
    act(() => { vi.advanceTimersByTime(200) })
    expect(screen.getByLabelText("hex")).toHaveValue("#ff0000")

    act(() => { vi.advanceTimersByTime(2500) })
    expect(screen.getByLabelText("hex")).toHaveValue("#ff0000")
    expect(screen.getByLabelText("rgb")).toHaveValue("rgb(255, 0, 0)")
    expect(screen.queryByText("copiedToClipboard")).not.toBeInTheDocument()
  })

  it("receives incoming CSS colors via useIncomingInput and exposes SendToMenu", () => {
    render(<ColorPickerPage />)
    expect(screen.getByTestId("send-to-color-picker-hex")).toBeInTheDocument()

    act(() => {
      colorMocks.incomingCallback?.({
        value: "#2563eb",
        valueType: "string",
        source: "color-palette-wcag-brand-color",
      })
    })
    act(() => { vi.advanceTimersByTime(200) })
    expect(screen.getByLabelText("hex")).toHaveValue("#2563eb")
  })
})

describe("color WCAG contrast & OKLCH scales mode", () => {
  beforeEach(() => {
    colorMocks.runtimeParams = null
    colorMocks.incomingCallback = null
    colorMocks.toast.mockClear()
    colorMocks.downloadBlob.mockClear()
  })

  it("switches to WCAG mode via openWcagTool carrying the current color and maintains single primary input", () => {
    const { container } = render(<ColorPickerPage />)
    expect(container.querySelectorAll("[data-primary-input]")).toHaveLength(1)

    fireEvent.click(screen.getByRole("button", { name: "openWcagTool" }))
    expect(container.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(screen.getByLabelText("foregroundLabel")).toHaveValue("#106a2f")
    expect(screen.getByTestId("wcag-contrast-ratio")).toBeInTheDocument()
  })

  it("applies one-click OKLCH auto-fix in WCAG mode and renders 4 CVD simulations", () => {
    render(<ColorPickerPage />)
    fireEvent.click(screen.getByRole("radio", { name: "modeWcag" }))

    const initialRatio = Number.parseFloat(screen.getByTestId("wcag-contrast-ratio").textContent ?? "1")
    expect(initialRatio).toBeLessThan(4.5)
    expect(screen.getByText("cvd_protanopia")).toBeInTheDocument()
    expect(screen.getByText("cvd_deuteranopia")).toBeInTheDocument()
    expect(screen.getByText("cvd_tritanopia")).toBeInTheDocument()
    expect(screen.getByText("cvd_achromatopsia")).toBeInTheDocument()

    const applyButtons = screen.getAllByRole("button", { name: "autoFixApply" })
    fireEvent.click(applyButtons[0])

    const updatedRatio = Number.parseFloat(screen.getByTestId("wcag-contrast-ratio").textContent ?? "1")
    expect(updatedRatio).toBeGreaterThanOrEqual(4.5)
  })

  it("deep-links to OKLCH 50-950 scale via ?feature=palette with distinct SendToMenu sources and all 5 exports", () => {
    colorMocks.runtimeParams = { feature: "palette" }
    const { container } = render(<ColorPickerPage />)

    expect(container.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(screen.getByTestId("swatch-50")).toBeInTheDocument()
    expect(screen.getByTestId("swatch-500")).toBeInTheDocument()
    expect(screen.getByTestId("swatch-950")).toBeInTheDocument()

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

    const codeEl = () => screen.getByTestId("palette-export-code").textContent ?? ""
    expect(codeEl()).toContain("@theme {")
    fireEvent.click(screen.getByRole("button", { name: "exportFormatTw3" }))
    expect(codeEl()).toContain("module.exports = {")
    fireEvent.click(screen.getByRole("button", { name: "exportFormatJson" }))
    expect(codeEl()).toContain('"$type": "color"')
    fireEvent.click(screen.getByRole("button", { name: "exportFormatSvg" }))
    expect(codeEl()).toContain('<svg xmlns="http://www.w3.org/2000/svg"')

    fireEvent.click(screen.getByRole("button", { name: "downloadFile" }))
    expect(colorMocks.downloadBlob).toHaveBeenCalledTimes(1)
  })
})
