import React from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import SvgOptimizerPage from "./page"
import type { SvgOptimizeResult } from "@/lib/svg-optimizer-tools"
import type { RasterExportResult } from "@/lib/svg-optimizer-client"
import type { ToolTransfer } from "@/lib/tool-transfer"

const mocks = vi.hoisted(() => ({
  optimizeSvg: vi.fn(),
  sanitizeSvgForPreview: vi.fn(),
  rasterizeSvgToFile: vi.fn(),
  toast: vi.fn(),
  incomingCallback: null as ((transfer: ToolTransfer) => void) | null,
  sendToSources: [] as string[],
}))

vi.mock("@/lib/svg-optimizer-client", () => ({
  optimizeSvg: mocks.optimizeSvg,
  sanitizeSvgForPreview: mocks.sanitizeSvgForPreview,
  rasterizeSvgToFile: mocks.rasterizeSvgToFile,
}))

vi.mock("@/hooks/use-incoming-input", () => ({
  useIncomingInput: (cb: (transfer: ToolTransfer) => void) => {
    mocks.incomingCallback = cb
  },
}))

vi.mock("@/hooks/use-paste-files", () => ({
  usePasteFiles: () => {},
}))

vi.mock("@/hooks/use-object-url", () => ({
  useObjectUrl: (file: File | null) => (file ? `blob:mock-${file.name}` : null),
}))

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mocks.toast }),
}))

vi.mock("@/hooks/use-translations", () => {
  const translate = (key: string) => {
    if (key === "metricSaved") return "metricSaved {pct}%"
    if (key === "sanitizedBadge") return "sanitizedBadge {count}"
    return key
  }
  return { useTranslations: () => translate }
})

vi.mock("@/components/tools/send-to-menu", () => ({
  SendToMenu: ({ source }: { source: string }) => {
    mocks.sendToSources.push(source)
    return <button type="button" data-testid={`send-to-${source}`}>{source}</button>
  },
}))

const mockOptResult: SvgOptimizeResult = {
  optimizedSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" fill="#4a8135"/></svg>',
  metrics: {
    originalBytes: 2400,
    optimizedBytes: 620,
    savedBytes: 1780,
    savedPercent: 74.2,
    originalGzipBytes: 1120,
    optimizedGzipBytes: 380,
    gzipSavedBytes: 740,
    gzipSavedPercent: 66.1,
  },
  dimensions: {
    width: 128,
    height: 128,
    viewBox: "0 0 128 128",
    hasExplicitDimensions: false,
    source: "viewBox",
  },
  elapsedMs: 12,
}

const mockRasterResult: RasterExportResult = {
  file: new File([new Uint8Array([137, 80, 78, 71])], "icon-256x256.png", { type: "image/png" }),
  format: "png",
  width: 256,
  height: 256,
  bytes: 4,
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.incomingCallback = null
  mocks.sendToSources = []
  mocks.optimizeSvg.mockResolvedValue(mockOptResult)
  mocks.sanitizeSvgForPreview.mockImplementation(async (svg: string) => ({
    sanitized: svg,
    previewSvg: svg,
    wasSanitized: false,
    removedCount: 0,
  }))
  mocks.rasterizeSvgToFile.mockResolvedValue(mockRasterResult)
})

describe("SvgOptimizerPage", () => {
  it("optimizes default sample on load, has a single primary input, and uses distinct SendToMenu sources", async () => {
    const { container } = render(<SvgOptimizerPage />)

    const primaryInputs = container.querySelectorAll("[data-primary-input]")
    expect(primaryInputs).toHaveLength(1)

    await waitFor(() => expect(mocks.optimizeSvg).toHaveBeenCalled())
    expect(await screen.findByText(/metricSaved.*74\.2/)).toBeInTheDocument()

    // Verify rendered SendToMenu sources on the active tab are distinct
    const sendButtons = screen.getAllByTestId(/^send-to-/)
    const labels = sendButtons.map((el) => el.textContent)
    expect(new Set(labels).size).toBe(labels.length)
  })

  it("accepts incoming File and Data URI via useIncomingInput unwrapping transfer.value", async () => {
    render(<SvgOptimizerPage />)
    await waitFor(() => expect(mocks.optimizeSvg).toHaveBeenCalled())
    mocks.optimizeSvg.mockClear()

    // 1. Incoming SVG File (e.g. from /tools/image-to-svg)
    const incomingSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="15"/></svg>'
    const svgFile = new File([incomingSvg], "traced-logo.svg", { type: "image/svg+xml" })
    await act(async () => {
      mocks.incomingCallback?.({
        value: svgFile,
        valueType: "bytes",
        source: "图片转 SVG",
      })
    })

    const textarea = screen.getByRole("textbox", { name: "sourceTitle" }) as HTMLTextAreaElement
    await waitFor(() => expect(textarea.value).toBe(incomingSvg))
    expect(mocks.toast).toHaveBeenCalledWith({ description: "transferReceived" })

    // 2. Incoming data:image/svg+xml URI string
    const uriSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16"/></svg>'
    const dataUri = `data:image/svg+xml,${encodeURIComponent(uriSvg)}`
    await act(async () => {
      mocks.incomingCallback?.({
        value: dataUri,
        valueType: "string",
        source: "data-uri-source",
      })
    })
    await waitFor(() => expect(textarea.value).toBe(uriSvg))
  })

  it("shows alert on invalid SVG input and displays sanitized badge when DOMPurify strips payloads", async () => {
    mocks.sanitizeSvgForPreview.mockResolvedValue({
      sanitized: '<svg viewBox="0 0 10 10"><rect/></svg>',
      previewSvg: '<svg viewBox="0 0 10 10" width="10" height="10"><rect/></svg>',
      wasSanitized: true,
      removedCount: 2,
    })

    render(<SvgOptimizerPage />)
    expect(await screen.findByText(/sanitizedBadge.*4/)).toBeInTheDocument()

    const textarea = screen.getByRole("textbox", { name: "sourceTitle" })
    fireEvent.change(textarea, { target: { value: "<html><body>Not an SVG</body></html>" } })

    expect(await screen.findByRole("alert")).toHaveTextContent("errorTitle_invalidSvg")
  })

  it("cancels in-flight optimization and ignores late stale results", async () => {
    let resolvePending!: (value: SvgOptimizeResult) => void
    mocks.optimizeSvg.mockImplementation(
      () =>
        new Promise<SvgOptimizeResult>((resolve) => {
          resolvePending = resolve
        }),
    )

    render(<SvgOptimizerPage />)
    const cancelBtn = await screen.findByRole("button", { name: "cancelOptimize" })
    fireEvent.click(cancelBtn)

    expect(await screen.findByRole("status")).toHaveTextContent("cancelledNotice")
    const signal = mocks.optimizeSvg.mock.calls[0]?.[2]?.signal as AbortSignal
    expect(signal.aborted).toBe(true)

    // Late resolution must not populate results
    await act(async () => {
      resolvePending(mockOptResult)
    })
    expect(screen.queryByText(/metricSaved/)).not.toBeInTheDocument()
  })

  it("exports raster image and immediately clears stale export when format or source changes", async () => {
    render(<SvgOptimizerPage />)
    await waitFor(() => expect(mocks.optimizeSvg).toHaveBeenCalled())

    // Switch to raster tab
    const rasterTab = screen.getByRole("tab", { name: "tab_raster" })
    fireEvent.mouseDown(rasterTab)
    fireEvent.click(rasterTab)

    const exportBtn = await screen.findByRole("button", { name: "rasterExportBtn" })
    fireEvent.click(exportBtn)

    expect(await screen.findByRole("img", { name: "rasterPreviewAlt" })).toBeInTheDocument()
    expect(mocks.rasterizeSvgToFile).toHaveBeenCalledWith(
      mockOptResult.optimizedSvg,
      expect.objectContaining({ width: 256, height: 256, format: "png" }),
    )

    // Switching format to WebP must immediately clear the stale PNG export
    fireEvent.click(screen.getByRole("button", { name: "WEBP" }))
    expect(screen.queryByRole("img", { name: "rasterPreviewAlt" })).not.toBeInTheDocument()
  })

  it("transpiles React TSX and Vue 3 SFC in component tab and validates PascalCase component name", async () => {
    render(<SvgOptimizerPage />)
    await waitFor(() => expect(mocks.optimizeSvg).toHaveBeenCalled())

    const componentTab = screen.getByRole("tab", { name: "tab_component" })
    fireEvent.mouseDown(componentTab)
    fireEvent.click(componentTab)

    expect(await screen.findByText(/SVGProps<SVGSVGElement>/)).toBeInTheDocument()

    // Switch to Vue 3 SFC
    fireEvent.click(screen.getByRole("button", { name: "framework_vue" }))
    expect(await screen.findByText(/<template>/)).toBeInTheDocument()

    // Invalid component name triggers inline alert
    const nameInput = screen.getByLabelText("componentNameLabel")
    fireEvent.change(nameInput, { target: { value: "bad-name" } })
    expect(await screen.findByRole("alert")).toHaveTextContent("errorTitle_invalidComponentName")
  })

  it("immediately invalidates stale optResult and raster export when preset or option changes", async () => {
    render(<SvgOptimizerPage />)
    await waitFor(() => expect(mocks.optimizeSvg).toHaveBeenCalled())
    expect(await screen.findByText(/metricSaved.*74\.2/)).toBeInTheDocument()

    // Export a raster image first
    const rasterTab = screen.getByRole("tab", { name: "tab_raster" })
    fireEvent.mouseDown(rasterTab)
    fireEvent.click(rasterTab)
    fireEvent.click(await screen.findByRole("button", { name: "rasterExportBtn" }))
    expect(await screen.findByRole("img", { name: "rasterPreviewAlt" })).toBeInTheDocument()

    // Now block the next optimization so we can observe immediate invalidation before debounce/worker completes
    mocks.optimizeSvg.mockImplementation(() => new Promise<SvgOptimizeResult>(() => {}))
    mocks.sanitizeSvgForPreview.mockClear()

    // Click Aggressive preset -> stale optResult & raster preview MUST disappear immediately
    fireEvent.click(screen.getByRole("button", { name: "preset_aggressive" }))
    expect(screen.queryByText(/metricSaved/)).not.toBeInTheDocument()
    expect(screen.queryByRole("img", { name: "rasterPreviewAlt" })).not.toBeInTheDocument()
    // Preview sanitization must not run with mismatched stale optResult
    expect(mocks.sanitizeSvgForPreview).not.toHaveBeenCalled()
  })

  it("reports invalidDataUrl alert (not pasteFailed toast) when clipboard contains malformed SVG Data URI", async () => {
    const readTextMock = vi.fn().mockResolvedValue("data:image/svg+xml;base64,!!!")
    Object.defineProperty(navigator, "clipboard", {
      value: { readText: readTextMock },
      configurable: true,
    })

    render(<SvgOptimizerPage />)
    await waitFor(() => expect(mocks.optimizeSvg).toHaveBeenCalled())
    mocks.toast.mockClear()

    fireEvent.click(screen.getByRole("button", { name: "pasteSvg" }))

    expect(await screen.findByRole("alert")).toHaveTextContent("errorTitle_invalidDataUrl")
    expect(mocks.toast).not.toHaveBeenCalledWith(
      expect.objectContaining({ description: "pasteFailed" }),
    )
    // Stale optResult must also be cleared
    expect(screen.queryByText(/metricSaved/)).not.toBeInTheDocument()
  })
})
