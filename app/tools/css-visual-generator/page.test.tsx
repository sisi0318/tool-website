import React from "react"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import CssVisualGeneratorPage from "./page"
import type { ToolTransfer } from "@/lib/tool-transfer"

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  copyTextToClipboard: vi.fn(async (_text: string) => true),
  downloadBlob: vi.fn(),
  openInTool: vi.fn(() => true),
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

vi.mock("@/hooks/use-open-in-tool", () => ({
  useOpenInTool: () => mocks.openInTool,
}))

vi.mock("@/hooks/use-object-url", () => ({
  useObjectUrl: (source: Blob | null | undefined) => (source ? "blob:mock-svg-preview" : null),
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

describe("CssVisualGeneratorPage", () => {
  it("renders Tab 1 (Layered Shadow) with single primary input, presets, CSS/Tailwind toggle, and clipboard copy", async () => {
    const { container } = render(<CssVisualGeneratorPage />)

    expect(container.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(screen.getByTestId("shadow-code-output").textContent).toContain("box-shadow:")

    // Switch to Neon Glow preset -> updates shadow preview and dark canvas
    fireEvent.click(screen.getByRole("button", { name: "shadowPreset_neonGlow" }))
    expect(screen.getByTestId("shadow-code-output").textContent).toContain("rgba(56, 189, 248,")

    // Switch to Tailwind view
    fireEvent.click(screen.getByRole("button", { name: "shadowTailwindTab" }))
    expect(screen.getByTestId("shadow-code-output").textContent).toMatch(/^shadow-\[/)

    // Copy CSS button calls clipboard
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "copyCss" }))
    })
    expect(mocks.copyTextToClipboard).toHaveBeenCalledTimes(1)
    expect(mocks.copyTextToClipboard.mock.calls[0]?.[0]).toContain(".layered-shadow")
  })

  it("deep-links to Tab 2 (Glassmorphism) via ?feature=glass with -webkit-backdrop-filter & backdrop patterns", () => {
    mocks.runtimeParams = { feature: "glass" }
    const { container } = render(<CssVisualGeneratorPage />)

    expect(container.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    const code = screen.getByTestId("glass-code-output").textContent ?? ""
    expect(code).toContain("-webkit-backdrop-filter:")
    expect(code).toContain("backdrop-filter:")

    // Switch preset and backdrop pattern
    fireEvent.click(screen.getByRole("button", { name: "glassPreset_obsidianGlass" }))
    fireEvent.click(screen.getByRole("button", { name: "glassPattern_polkaDots" }))
    expect(screen.getByTestId("glass-preview-card")).toBeInTheDocument()

    // Switch to Tailwind snippet
    fireEvent.click(screen.getByRole("button", { name: "shadowTailwindTab" }))
    expect(screen.getByTestId("glass-code-output").textContent).toContain("backdrop-blur-[")
  })

  it("deep-links to Tab 3 (OKLCH Gradient) via ?feature=gradient, supports adding/removing stops, space comparison, and WCAG handoff", () => {
    mocks.runtimeParams = { feature: "gradient" }
    const { container } = render(<CssVisualGeneratorPage />)

    expect(container.querySelectorAll("[data-primary-input]")).toHaveLength(1)
    expect(screen.getByTestId("gradient-compare-oklch")).toBeInTheDocument()
    expect(screen.getByTestId("gradient-compare-oklab")).toBeInTheDocument()
    expect(screen.getByTestId("gradient-compare-srgb")).toBeInTheDocument()

    const codeText = () => screen.getByTestId("gradient-code-output").textContent ?? ""
    expect(codeText()).toContain("in oklch")
    expect(codeText()).toContain("Fallback for legacy browsers")

    // Add a 3rd stop, then remove it
    expect(screen.getAllByLabelText("gradientStopColorAria")).toHaveLength(2)
    fireEvent.click(screen.getByRole("button", { name: "gradientAddStop" }))
    expect(screen.getAllByLabelText("gradientStopColorAria")).toHaveLength(3)
    const removeButtons = screen.getAllByRole("button", { name: "gradientRemoveStopAria" })
    fireEvent.click(removeButtons[2])
    expect(screen.getAllByLabelText("gradientStopColorAria")).toHaveLength(2)

    // Switch comparison strip to oklab
    fireEvent.click(screen.getByTestId("gradient-compare-oklab"))
    expect(codeText()).toContain("in oklab")

    // Direct handoff to /tools/color (WCAG & OKLCH palette mode)
    fireEvent.click(screen.getByRole("button", { name: "gradientWcagDirectBtn" }))
    expect(mocks.openInTool).toHaveBeenCalledWith(
      "color",
      expect.stringMatching(/^#[0-9a-f]{6}$/),
      "css-visual-generator-gradient-wcag",
    )
  })

  it("deep-links to Tab 4 (SVG BG) via ?feature=svg-bg with safe <img> preview, deterministic seed, distinct SendToMenu sources, and SVG download", () => {
    mocks.runtimeParams = { feature: "svg-bg" }
    const { container } = render(<CssVisualGeneratorPage />)

    expect(container.querySelectorAll("[data-primary-input]")).toHaveLength(1)

    // Safe <img> preview using Object URL (never dangerouslySetInnerHTML)
    const img = screen.getByTestId("svg-preview-image") as HTMLImageElement
    expect(img.tagName).toBe("IMG")
    expect(img.getAttribute("src")).toBe("blob:mock-svg-preview")

    // Distinct SendToMenu sources
    const sendButtons = screen.getAllByTestId(/^send-to-/)
    const sources = sendButtons.map((el) => el.textContent)
    expect(sources).toEqual(["sendSourceSvgFile", "sendSourceSvgCss"])
    expect(new Set(sources).size).toBe(sources.length)

    // Deterministic seed stepping changes SVG deterministically
    const initialSvg = screen.getByTestId("svg-code-output").textContent ?? ""
    expect(initialSvg).toContain('<svg xmlns="http://www.w3.org/2000/svg"')

    fireEvent.click(screen.getByRole("button", { name: "svgNextSeedBtn" }))
    const updatedSvg = screen.getByTestId("svg-code-output").textContent ?? ""
    expect(updatedSvg).not.toBe(initialSvg)

    // Switch to Noise variant (<feTurbulence>) and CSS Data URI output
    fireEvent.click(screen.getByRole("button", { name: "svgVariant_noise" }))
    expect(screen.getByTestId("svg-code-output").textContent).toContain("<feTurbulence")

    fireEvent.click(screen.getByRole("button", { name: "svgExportCssTab" }))
    expect(screen.getByTestId("svg-code-output").textContent).toContain(
      'background-image: url("data:image/svg+xml,',
    )

    // Download .svg triggers downloadBlob
    fireEvent.click(screen.getByRole("button", { name: "downloadSvg" }))
    expect(mocks.downloadBlob).toHaveBeenCalledTimes(1)

    // Send directly to svg-optimizer
    fireEvent.click(screen.getByRole("button", { name: "svgOptimizeBtn" }))
    expect(mocks.openInTool).toHaveBeenCalledWith(
      "svg-optimizer",
      expect.any(File),
      "sendSourceSvgFile",
      expect.stringMatching(/\.svg$/),
    )
  })

  it("unwraps transfer.value in useIncomingInput and validates CSS colors before applying", () => {
    render(<CssVisualGeneratorPage />)
    expect(mocks.incomingCallback).not.toBeNull()

    act(() => {
      mocks.incomingCallback?.({
        value: "rgb(16, 185, 129)",
        valueType: "string",
        source: "color-picker",
      })
    })
    expect(screen.getByLabelText("shadowColorLabel")).toHaveValue("#10b981")

    // Invalid transfer payload triggers destructive toast and leaves current color intact
    act(() => {
      mocks.incomingCallback?.({
        value: "definitely-not-a-color",
        valueType: "string",
        source: "text-lines",
      })
    })
    expect(screen.getByLabelText("shadowColorLabel")).toHaveValue("#10b981")
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "incomingColorInvalid", variant: "destructive" }),
    )
  })
})
