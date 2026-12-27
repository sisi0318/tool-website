import React from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import BarcodeGeneratorPage from "./page"
import type { ToolTransfer } from "@/lib/tool-transfer"
import type { BarcodePngExportResult, BarcodeZipExportResult } from "@/lib/barcode-generator-client"

const mocks = vi.hoisted(() => ({
  rasterizeBarcodeSvgToPng: vi.fn(),
  buildBatchSvgZipFile: vi.fn(),
  buildBatchPngZipFile: vi.fn(),
  downloadBlob: vi.fn(),
  copyTextToClipboard: vi.fn(),
  toast: vi.fn(),
  incomingCallback: null as ((transfer: ToolTransfer) => void) | null,
}))

vi.mock("@/lib/barcode-generator-client", () => ({
  rasterizeBarcodeSvgToPng: mocks.rasterizeBarcodeSvgToPng,
  buildBatchSvgZipFile: mocks.buildBatchSvgZipFile,
  buildBatchPngZipFile: mocks.buildBatchPngZipFile,
}))

vi.mock("@/lib/object-url", () => ({
  downloadBlob: mocks.downloadBlob,
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: mocks.copyTextToClipboard,
}))

vi.mock("@/hooks/use-incoming-input", () => ({
  useIncomingInput: (cb: (transfer: ToolTransfer) => void) => {
    mocks.incomingCallback = cb
  },
}))

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mocks.toast }),
}))

vi.mock("@/hooks/use-translations", () => {
  const translate = (key: string) => {
    if (key === "fixCheckDigit") return "fixCheckDigit {suggested}"
    if (key === "batchValidCount") return "batchValidCount {count}"
    if (key === "batchInvalidCount") return "batchInvalidCount {count}"
    if (key === "zipReady") return "zipReady {count} {size}"
    if (key === "a4ColsOption") return "a4ColsOption {cols} {perPage}"
    if (key === "err_invalidCheckDigit") return "err_invalidCheckDigit {actual} {expected}"
    return key
  }
  return { useTranslations: () => translate }
})

vi.mock("@/components/tools/send-to-menu", () => ({
  SendToMenu: ({ source, disabled }: { source: string; disabled?: boolean }) => (
    <button type="button" data-testid={`send-to-${source}`} disabled={disabled}>
      {source}
    </button>
  ),
}))

const mockPngResult: BarcodePngExportResult = {
  file: new File([new Uint8Array([137, 80, 78, 71])], "TECH-2026-0088-2x.png", { type: "image/png" }),
  blob: new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
  width: 600,
  height: 260,
  bytes: 4,
  scale: 2,
}

const mockZipResult: BarcodeZipExportResult = {
  file: new File([new Uint8Array([80, 75, 3, 4])], "barcodes-code128-svg.zip", { type: "application/zip" }),
  bytes: 1280,
  count: 2,
  format: "svg",
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.incomingCallback = null
  mocks.copyTextToClipboard.mockResolvedValue(true)
  mocks.rasterizeBarcodeSvgToPng.mockResolvedValue(mockPngResult)
  mocks.buildBatchSvgZipFile.mockResolvedValue(mockZipResult)
  mocks.buildBatchPngZipFile.mockResolvedValue({ ...mockZipResult, format: "png", scale: 2 })
})

describe("BarcodeGeneratorPage", () => {
  it("renders default CODE128 preview, enforces a single data-primary-input, and uses unique SendToMenu sources", () => {
    const { container } = render(<BarcodeGeneratorPage />)

    const primaryInputs = container.querySelectorAll("[data-primary-input]")
    expect(primaryInputs).toHaveLength(1)

    const sendButtons = screen.getAllByTestId(/^send-to-/)
    const sources = sendButtons.map((el) => el.textContent)
    expect(new Set(sources).size).toBe(sources.length)
    expect(sources).toContain("barcode-single-svg")
    expect(sources).toContain("barcode-single-value")

    expect(screen.getByRole("img", { name: /CODE 128.*TECH-2026-0088/i })).toBeInTheDocument()
  })

  it("validates EAN-13 check digits, shows mismatch error, and supports one-click check-digit fix", () => {
    render(<BarcodeGeneratorPage />)

    // Click quick preset chip for EAN-13
    fireEvent.click(screen.getByRole("button", { name: "EAN-13" }))
    const input = screen.getByLabelText("valueLabel") as HTMLInputElement

    // Enter 12 digits -> auto-appends 13th check digit (4)
    fireEvent.change(input, { target: { value: "978020137962" } })
    expect(screen.getByTestId("check-digit-badge")).toHaveTextContent("4")
    expect(screen.getByText("9780201379624")).toBeInTheDocument()

    // Enter wrong 13th digit -> shows alert & fix button
    fireEvent.change(input, { target: { value: "9780201379620" } })
    expect(screen.getByRole("alert")).toHaveTextContent("err_invalidCheckDigit 0 4")

    const fixBtn = screen.getByRole("button", { name: /fixCheckDigit 9780201379624/i })
    fireEvent.click(fixBtn)
    expect(input.value).toBe("9780201379624")
    expect(screen.getByTestId("check-digit-badge")).toHaveTextContent("4")
  })

  it("alerts scanner risk when bar and background colors are inverted", () => {
    render(<BarcodeGeneratorPage />)

    expect(screen.getByTestId("compliance-panel")).toHaveTextContent("compliancePass")

    fireEvent.click(screen.getByRole("button", { name: /swapColors/i }))
    expect(screen.getByTestId("compliance-panel")).toHaveTextContent("complianceInverted")
  })

  it("unwraps transfer.value in useIncomingInput: routes single line to Single tab, multi-line & CSV to Batch tab, and rejects oversized files", async () => {
    const { container } = render(<BarcodeGeneratorPage />)
    expect(mocks.incomingCallback).toBeTypeOf("function")

    // 1. Single-line text -> Single tab
    act(() => {
      mocks.incomingCallback!({
        value: "INCOMING-999",
        valueType: "string",
        source: "encoding",
      })
    })
    expect((screen.getByLabelText("valueLabel") as HTMLInputElement).value).toBe("INCOMING-999")

    // 2. Multi-line text -> Batch tab
    act(() => {
      mocks.incomingCallback!({
        value: "SKU-A1,Alpha\nSKU-B2,Beta",
        valueType: "string",
        source: "text-lines",
      })
    })
    await waitFor(() => {
      expect(screen.getByTestId("batch-valid-badge")).toHaveTextContent("batchValidCount 2")
    })
    expect(container.querySelectorAll("[data-primary-input]")).toHaveLength(1)

    // 3. CSV File -> Batch CSV mode
    const csvFile = new File(["code,name\nSKU-101,Tea\nSKU-102,Cup"], "items.csv", { type: "text/csv" })
    act(() => {
      mocks.incomingCallback!({
        value: csvFile,
        valueType: "bytes",
        source: "csv",
      })
    })
    await waitFor(() => {
      expect(screen.getByTestId("batch-valid-badge")).toHaveTextContent("batchValidCount 2")
    })

    // 4. Oversized file (> 5MB) -> destructive toast without crashing
    const hugeFile = {
      name: "huge.csv",
      size: 6 * 1024 * 1024,
      type: "text/csv",
      text: vi.fn(),
    } as unknown as File
    Object.setPrototypeOf(hugeFile, File.prototype)
    act(() => {
      mocks.incomingCallback!({
        value: hugeFile,
        valueType: "bytes",
        source: "csv",
      })
    })
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "err_csvTooLarge", variant: "destructive" }),
    )
  })

  it("handles mixed valid/invalid batch rows, invalidates cached ZIP on edit, switches A4 columns, and triggers print", async () => {
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {})
    render(<BarcodeGeneratorPage />)

    // Switch to EAN-13 then route to Batch via multi-line incoming input (with 1 valid, 1 invalid)
    fireEvent.click(screen.getByRole("button", { name: "EAN-13" }))
    act(() => {
      mocks.incomingCallback!({
        value: "6901234567892,Valid Tea\n6901234567890,Bad Check Digit",
        valueType: "string",
        source: "csv",
      })
    })

    await waitFor(() => {
      expect(screen.getByTestId("batch-valid-badge")).toHaveTextContent("batchValidCount 1")
      expect(screen.getByTestId("batch-invalid-badge")).toHaveTextContent("batchInvalidCount 1")
    })

    // Export SVG ZIP
    fireEvent.click(screen.getByRole("button", { name: /exportSvgZip/i }))
    await waitFor(() => {
      expect(mocks.buildBatchSvgZipFile).toHaveBeenCalled()
      expect(screen.getByTestId("batch-zip-ready")).toBeInTheDocument()
    })

    // Editing batch input must immediately clear stale cached ZIP
    const textarea = screen.getByLabelText("batchLinesLabel")
    fireEvent.change(textarea, { target: { value: "6901234567892,Valid Tea\n6901234567885,Valid Oolong" } })
    expect(screen.queryByTestId("batch-zip-ready")).not.toBeInTheDocument()

    // Switch A4 columns to 4
    fireEvent.click(screen.getByRole("button", { name: /a4ColsOption 4 40/i }))
    expect(screen.getByTestId("a4-preview-sheet")).toHaveAttribute("data-columns", "4")

    // Trigger A4 Print -> stays in barcode-print-mode until afterprint fires
    fireEvent.click(screen.getByRole("button", { name: /a4PrintBtn/i }))
    expect(printSpy).toHaveBeenCalledTimes(1)
    expect(document.body.classList.contains("barcode-print-mode")).toBe(true)
    act(() => {
      window.dispatchEvent(new Event("afterprint"))
    })
    expect(document.body.classList.contains("barcode-print-mode")).toBe(false)
    printSpy.mockRestore()
  })
})
