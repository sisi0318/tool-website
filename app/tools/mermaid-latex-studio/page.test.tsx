// @vitest-environment jsdom
import React from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import MermaidLatexStudioPage from "./page"
import { MermaidLatexError } from "@/lib/mermaid-latex-tools"
import type { MermaidRenderResult, PngExportResult } from "@/lib/mermaid-latex-client"
import type { ToolTransfer } from "@/lib/tool-transfer"

const mocks = vi.hoisted(() => ({
  renderMermaidDiagram: vi.fn(),
  rasterizeSvgToPngFile: vi.fn(),
  rasterizeLatexToPngFile: vi.fn(),
  toast: vi.fn(),
  incomingCallback: null as ((transfer: ToolTransfer) => void) | null,
  sendToSources: [] as string[],
}))

vi.mock("@/lib/mermaid-latex-client", () => ({
  renderMermaidDiagram: mocks.renderMermaidDiagram,
  rasterizeSvgToPngFile: mocks.rasterizeSvgToPngFile,
  rasterizeLatexToPngFile: mocks.rasterizeLatexToPngFile,
}))

vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}))

vi.mock("@/hooks/use-incoming-input", () => ({
  useIncomingInput: (cb: (transfer: ToolTransfer) => void) => {
    mocks.incomingCallback = cb
  },
}))

vi.mock("@/hooks/use-object-url", () => ({
  useObjectUrl: (file: File | null) => (file ? `blob:mock-${file.name}` : null),
}))

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mocks.toast }),
}))

vi.mock("@/hooks/use-translations", () => ({
  useTranslations: () => (key: string) => key,
}))

vi.mock("@/components/tools/send-to-menu", () => ({
  SendToMenu: ({ source, disabled }: { source: string; disabled?: boolean }) => {
    mocks.sendToSources.push(source)
    return (
      <button type="button" data-testid={`send-to-${source}`} disabled={disabled}>
        {source}
      </button>
    )
  },
}))

const mockMermaidResult: MermaidRenderResult = {
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><rect width="320" height="200" fill="#eef"/><text x="40" y="100">Flow</text></svg>',
  width: 320,
  height: 200,
  diagramType: "flowchart-v2",
  removedCount: 0,
  elapsedMs: 14,
}

const mockPngResult: PngExportResult = {
  file: new File([new Uint8Array([137, 80, 78, 71])], "mermaid-flowchart-2x.png", {
    type: "image/png",
  }),
  width: 640,
  height: 400,
  scale: 2,
  bytes: 4,
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
  mocks.incomingCallback = null
  mocks.sendToSources = []
  mocks.renderMermaidDiagram.mockResolvedValue(mockMermaidResult)
  mocks.rasterizeSvgToPngFile.mockResolvedValue(mockPngResult)
  mocks.rasterizeLatexToPngFile.mockResolvedValue({
    ...mockPngResult,
    file: new File([new Uint8Array([137, 80, 78, 71])], "latex-formula-3x.png", {
      type: "image/png",
    }),
    scale: 3,
  })
  if (!URL.createObjectURL) {
    Object.defineProperty(URL, "createObjectURL", {
      writable: true,
      value: vi.fn(() => "blob:download"),
    })
  }
  if (!URL.revokeObjectURL) {
    Object.defineProperty(URL, "revokeObjectURL", {
      writable: true,
      value: vi.fn(),
    })
  }
})

describe("MermaidLatexStudioPage", () => {
  it("renders Mermaid sample on load, keeps a single primary input, and uses distinct SendToMenu sources", async () => {
    const { container } = render(<MermaidLatexStudioPage />)

    expect(container.querySelectorAll("[data-primary-input]")).toHaveLength(1)

    await waitFor(() => expect(mocks.renderMermaidDiagram).toHaveBeenCalled())
    expect(await screen.findByTestId("mermaid-svg-preview")).toBeInTheDocument()

    const sendButtons = screen.getAllByTestId(/^send-to-/)
    const sources = sendButtons.map((el) => el.textContent)
    expect(new Set(sources).size).toBe(sources.length)
  })

  it("switches templates and clears stale SVG/PNG outputs immediately when source changes", async () => {
    render(<MermaidLatexStudioPage />)
    await waitFor(() => expect(screen.getByTestId("mermaid-svg-preview")).toBeInTheDocument())

    // Trigger PNG export
    fireEvent.click(screen.getByRole("button", { name: "exportPng" }))
    await waitFor(() => expect(mocks.rasterizeSvgToPngFile).toHaveBeenCalled())
    expect(await screen.findByTestId("send-to-mermaid-latex-studio-mermaid-png")).toBeInTheDocument()

    // Make next render pending so we verify immediate stale clearing
    mocks.renderMermaidDiagram.mockImplementationOnce(() => new Promise(() => {}))
    fireEvent.click(screen.getByRole("button", { name: "mermaidSample_sequence" }))

    // Both old SVG preview and old PNG export should be immediately cleared
    expect(screen.queryByTestId("mermaid-svg-preview")).not.toBeInTheDocument()
    expect(
      screen.queryByTestId("send-to-mermaid-latex-studio-mermaid-png"),
    ).not.toBeInTheDocument()
  })

  it("displays syntax error alert when Mermaid render fails", async () => {
    mocks.renderMermaidDiagram.mockRejectedValueOnce(
      new MermaidLatexError("mermaidRenderFailed", "Line 2, col 5: unexpected token"),
    )
    render(<MermaidLatexStudioPage />)

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("errorTitle_mermaidRenderFailed")
    expect(alert).toHaveTextContent("Line 2, col 5: unexpected token")
  })

  it("switches to LaTeX tab, renders live KaTeX, inserts quick symbols, and blocks macro bombs", async () => {
    const { container } = render(<MermaidLatexStudioPage />)

    // Switch to LaTeX tab (Radix Tabs trigger)
    const latexTab = screen.getByRole("tab", { name: "tabLatex" })
    fireEvent.mouseDown(latexTab)
    fireEvent.click(latexTab)

    const preview = await screen.findByTestId("latex-katex-preview")
    expect(preview.innerHTML).toContain("<math")
    expect(container.querySelectorAll("[data-primary-input]")).toHaveLength(1)

    // Verify distinct SendToMenu sources on LaTeX tab
    const sendButtons = screen.getAllByTestId(/^send-to-/)
    const sources = sendButtons.map((el) => el.textContent)
    expect(sources).toContain("mermaid-latex-studio-latex-mathml")
    expect(sources).toContain("mermaid-latex-studio-latex-svg")
    expect(new Set(sources).size).toBe(sources.length)

    // Switch sample to Euler's identity
    fireEvent.click(screen.getByRole("button", { name: "latexSample_euler" }))
    const textarea = container.querySelector("[data-primary-input]") as HTMLTextAreaElement
    expect(textarea.value).toContain("e^{i\\pi}")

    // Insert quick symbol via shortcut bar
    fireEvent.click(screen.getByTestId("snippet-integral"))
    expect(textarea.value).toContain("\\int_{a}^{b} f(x)\\,dx")

    // Trigger macro expansion bomb -> error alert shown
    fireEvent.change(textarea, { target: { value: "\\def\\a{\\a\\a}\\a" } })
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("errorTitle_latexParseFailed")
  })

  it("unwraps incoming transfer.value and auto-routes between LaTeX and Mermaid tabs", async () => {
    const { container } = render(<MermaidLatexStudioPage />)
    await waitFor(() => expect(mocks.incomingCallback).not.toBeNull())

    // Incoming $$...$$ routes to LaTeX tab with stripped delimiters
    act(() => {
      mocks.incomingCallback!({
        value: "$$\\frac{a}{b}$$",
        valueType: "string",
        source: "markdown",
      })
    })

    const latexPreview = await screen.findByTestId("latex-katex-preview")
    expect(latexPreview.innerHTML).toContain("<math")
    let primaryInput = container.querySelector("[data-primary-input]") as HTMLTextAreaElement
    expect(primaryInput.value).toBe("\\frac{a}{b}")

    // Incoming ```mermaid ... ``` routes back to Mermaid tab with stripped fence
    act(() => {
      mocks.incomingCallback!({
        value: "```mermaid\nsequenceDiagram\n  Alice->>Bob: Hello\n```",
        valueType: "string",
        source: "markdown",
      })
    })

    await waitFor(() => {
      const input = container.querySelector("[data-primary-input]") as HTMLTextAreaElement
      expect(input.value).toBe("sequenceDiagram\n  Alice->>Bob: Hello")
    })
    primaryInput = container.querySelector("[data-primary-input]") as HTMLTextAreaElement
    expect(primaryInput.value).toBe("sequenceDiagram\n  Alice->>Bob: Hello")
  })
})
