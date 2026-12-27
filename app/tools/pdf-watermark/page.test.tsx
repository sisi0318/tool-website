import React from "react"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { PDFDocument, PDFName } from "pdf-lib"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import PdfWatermarkPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import * as pdfWatermarkClient from "@/lib/pdf-watermark-client"
import {
  createPdfWatermarkSampleContract,
  encodeRgbaToPng,
  PdfWatermarkError,
} from "@/lib/pdf-watermark-tools"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/pdf-watermark",
}))

vi.mock("@/lib/pdfjs-runtime", () => ({
  loadPdfJs: vi.fn().mockRejectedValue(new Error("Canvas preview disabled in unit test")),
  pdfJsOptions: () => ({}),
}))

vi.mock("@/hooks/use-translations", () => ({
  useTranslations: (namespace: string, inlineDict?: Record<string, string>) => {
    const sharedBucket = (zh as Record<string, unknown>)[namespace] as
      | Record<string, string>
      | undefined
    return (key: string) => inlineDict?.[key] ?? sharedBucket?.[key] ?? key
  },
}))

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }))

function activateTab(tabElement: HTMLElement) {
  fireEvent.mouseDown(tabElement, { button: 0, ctrlKey: false })
  fireEvent.click(tabElement)
}

beforeEach(() => {
  window.history.replaceState(null, "", "/tools/pdf-watermark")
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
    contextId: string,
  ) {
    if (contextId !== "2d") return null
    const self = this
    return {
      font: "",
      fillStyle: "",
      textAlign: "left",
      textBaseline: "alphabetic",
      measureText: (text: string) =>
        ({
          width: Math.max(12, text.length * 16),
          actualBoundingBoxAscent: 18,
          actualBoundingBoxDescent: 4,
          actualBoundingBoxLeft: 0,
          actualBoundingBoxRight: Math.max(12, text.length * 16),
        }) as TextMetrics,
      clearRect: () => {},
      save: () => {},
      scale: () => {},
      restore: () => {},
      fillText: () => {},
      getImageData: () => {
        const w = Math.max(1, self.width)
        const h = Math.max(1, self.height)
        return { data: new Uint8ClampedArray(w * h * 4).fill(160), width: w, height: h } as ImageData
      },
    } as unknown as CanvasRenderingContext2D
  })
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    cb: BlobCallback,
  ) {
    const w = Math.max(1, Math.min(64, this.width))
    const h = Math.max(1, Math.min(64, this.height))
    const png = encodeRgbaToPng(new Uint8Array(w * h * 4).fill(180), w, h, 4)
    cb(new Blob([png], { type: "image/png" }))
  })
  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:pdf-watermark-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:pdf-watermark-test")
  }
  if (typeof URL.revokeObjectURL !== "function") {
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: () => {},
    })
  } else {
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
  }
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
})

afterEach(() => {
  toolTransfers.clear()
  vi.restoreAllMocks()
})

describe("PdfWatermarkPage", () => {
  it("unwraps incoming File transfers, preserves primary `/` targets across tabs, and flags signed PDFs", async () => {
    const doc = await PDFDocument.create()
    doc.addPage([595, 842])
    doc.addPage([595, 842])
    doc.catalog.set(PDFName.of("Perms"), doc.context.obj({ DocMDP: doc.context.obj({}) }))
    const signedBytes = new Uint8Array(await doc.save({ useObjectStreams: false }))
    const incomingPdf = new File([signedBytes], "signed-agreement.pdf", {
      type: "application/pdf",
    })
    const transferId = toolTransfers.put(incomingPdf, "pdf")
    window.history.replaceState(null, "", `/tools/pdf-watermark#handoff=${transferId}`)

    render(
      <main>
        <PdfWatermarkPage />
      </main>,
    )

    expect(await screen.findByText("signed-agreement.pdf")).toBeInTheDocument()
    expect(screen.getByText("含数字签名")).toBeInTheDocument()
    expect(screen.getByText("检测到文档包含数字签名")).toBeInTheDocument()

    // On Tab 1 (Watermark & Stamp), primary `/` field is the watermark text textarea
    const wmText = screen.getByLabelText("水印文字内容")
    expect(findPrimaryField(document)).toBe(wmText)

    // Switching to Tab 2 (Straddle Seal) keeps `/` focused on the page range input
    activateTab(screen.getByRole("tab", { name: /多页骑缝章/ }))
    const rangeInput = screen.getByLabelText("页码范围表达式")
    expect(findPrimaryField(document)).toBe(rangeInput)
  })

  it("shows a structured error when an invalid non-PDF file is transferred", async () => {
    const pngBytes = encodeRgbaToPng(new Uint8Array([255, 0, 0, 255]), 1, 1, 4)
    const nonPdfFile = new File([pngBytes], "avatar.png", { type: "image/png" })
    const transferId = toolTransfers.put(nonPdfFile, "image-compress")
    window.history.replaceState(null, "", `/tools/pdf-watermark#handoff=${transferId}`)

    render(
      <main>
        <PdfWatermarkPage />
      </main>,
    )

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("不是有效的 PDF 文件")
  })

  it("runs text watermarking, straddle seal slicing, and full metadata stripping with distinct SendToMenu sources and instant stale invalidation", async () => {
    render(
      <main>
        <PdfWatermarkPage />
      </main>,
    )

    // 1. Load 4-page sample contract PDF & sample red seal
    fireEvent.click(screen.getByRole("button", { name: "加载 4 页示例合同 PDF" }))
    await screen.findByText("sample-contract-4pages.pdf")
    expect(screen.getByText(/共 4 页/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "加载测试红章" }))
    await screen.findByText("sample-seal.png")

    // Apply watermark on Tab 1
    fireEvent.click(screen.getByRole("button", { name: "生成水印 PDF (4 页)" }))
    expect(await screen.findByText(/水印 PDF 已生成/)).toBeInTheDocument()
    expect(screen.getByText(/仅嵌入 2 个共享 XObject 图像引用/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "继续处理 · PDF 水印成品" })).toBeInTheDocument()

    // Changing watermark text immediately clears stale watermark result
    fireEvent.change(screen.getByLabelText("水印文字内容"), {
      target: { value: "新水印内容" },
    })
    expect(screen.queryByText(/水印 PDF 已生成/)).not.toBeInTheDocument()

    // 2. Switch to Tab 2 (Straddle Seal) and generate 4-page straddle seal PDF
    activateTab(screen.getByRole("tab", { name: /多页骑缝章/ }))
    fireEvent.click(screen.getByRole("button", { name: "生成骑缝章 PDF (4 页)" }))
    expect(await screen.findByText(/骑缝章 PDF 已生成 · 共 4 片/)).toBeInTheDocument()
    expect(screen.getByText(/第 1 页 · 第 1\/4 片 · 原图横向 0%–25%/)).toBeInTheDocument()
    expect(screen.getByText(/第 4 页 · 第 4\/4 片 · 原图横向 75%–100%/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "继续处理 · PDF 骑缝章成品" })).toBeInTheDocument()

    // 3. Switch to Tab 3 (Metadata Cleaner), verify Info + Company + XMP detected, and wipe to zero
    activateTab(screen.getByRole("tab", { name: /元数据隐私清洗/ }))
    expect(screen.getByText("/Company")).toBeInTheDocument()
    expect(screen.getAllByText(/Internal Office Suite v12.4/).length).toBeGreaterThanOrEqual(2)

    fireEvent.click(screen.getByRole("button", { name: "执行元数据清洗并导出 PDF" }))
    expect(await screen.findByText(/元数据清洗完成/)).toBeInTheDocument()
    expect(
      screen.getByText("已验证完全归零 · 无任何 Info / XMP / PieceInfo 残留"),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "继续处理 · PDF 脱敏清洗成品" }),
    ).toBeInTheDocument()
  })

  it("displays flatten pixel/page safety preflight alert and enables one-click safe downscaling", async () => {
    const hugeDoc = await PDFDocument.create()
    hugeDoc.addPage([5000, 5000])
    const hugePdf = new File([new Uint8Array(await hugeDoc.save())], "huge-blueprint.pdf", {
      type: "application/pdf",
    })
    const transferId = toolTransfers.put(hugePdf, "pdf")
    window.history.replaceState(null, "", `/tools/pdf-watermark#handoff=${transferId}`)

    render(
      <main>
        <PdfWatermarkPage />
      </main>,
    )

    await screen.findByText("huge-blueprint.pdf")

    // Enable Flatten Mode and bump to 300 DPI -> exceeds 36 MP & 16384 px limits
    fireEvent.click(screen.getByRole("switch", { name: "启用防删全页扁平栅格化" }))
    const flattenDpiGroup = screen.getByRole("radiogroup", { name: "扁平化导出清晰度" })
    fireEvent.click(within(flattenDpiGroup).getByRole("radio", { name: "300 DPI · 超清" }))

    expect(await screen.findByText("超出安全渲染预算")).toBeInTheDocument()
    const cta = await screen.findByRole("button", { name: /一键开启安全降采样/ })
    fireEvent.click(cta)

    await waitFor(() => {
      expect(screen.getByText("在安全渲染预算内")).toBeInTheDocument()
    })
  })

  it("aborts superseded in-flight tasks cleanly on PDF replacement while honoring explicit Cancel", async () => {
    const sampleBytes = await createPdfWatermarkSampleContract()
    const initialPdf = new File([sampleBytes], "contract-v1.pdf", {
      type: "application/pdf",
    })
    const transferId = toolTransfers.put(initialPdf, "pdf")
    window.history.replaceState(null, "", `/tools/pdf-watermark#handoff=${transferId}`)

    let capturedSignal: AbortSignal | undefined
    let capturedProgress: ((p: pdfWatermarkClient.PdfWatermarkProgress) => void) | undefined
    let rejectInFlight: ((reason?: unknown) => void) | undefined

    vi.spyOn(pdfWatermarkClient, "cleanPdfMetadataFile").mockImplementation(
      (_file, _policy, ctx) => {
        capturedSignal = ctx?.signal
        capturedProgress = ctx?.onProgress
        return new Promise((_resolve, reject) => {
          rejectInFlight = reject
        })
      },
    )

    render(
      <main>
        <PdfWatermarkPage />
      </main>,
    )

    await screen.findByText("contract-v1.pdf")
    activateTab(screen.getByRole("tab", { name: /元数据隐私清洗/ }))
    fireEvent.click(screen.getByRole("button", { name: "执行元数据清洗并导出 PDF" }))

    expect(await screen.findByRole("button", { name: "取消" })).toBeInTheDocument()
    expect(capturedSignal?.aborted).toBe(false)

    // Replace PDF mid-flight by loading sample contract -> supersedes old task silently
    fireEvent.click(screen.getByRole("button", { name: "加载 4 页示例合同 PDF" }))
    expect(capturedSignal?.aborted).toBe(true)

    capturedProgress?.({ stage: "cleaning", current: 1, total: 1 })
    rejectInFlight?.(new PdfWatermarkError("cancelled"))

    await screen.findByText("sample-contract-4pages.pdf")
    expect(screen.queryByText("已取消当前处理任务。")).not.toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()

    // Explicit user Cancel displays cancelled notice without error alert
    fireEvent.click(screen.getByRole("button", { name: "执行元数据清洗并导出 PDF" }))
    const cancelBtn = await screen.findByRole("button", { name: "取消" })
    fireEvent.click(cancelBtn)
    rejectInFlight?.(new PdfWatermarkError("cancelled"))

    expect(await screen.findByText("已取消当前处理任务。")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("supports custom metadata rewrite mode, field loading, and `/` focus on the Title input", async () => {
    render(
      <main>
        <PdfWatermarkPage />
      </main>,
    )

    fireEvent.click(screen.getByRole("button", { name: "加载 4 页示例合同 PDF" }))
    await screen.findByText("sample-contract-4pages.pdf")

    activateTab(screen.getByRole("tab", { name: /元数据隐私清洗/ }))
    fireEvent.click(screen.getByRole("radio", { name: "自定义重写并清除隐藏流" }))

    const titleInput = screen.getByLabelText("标题 (Title)")
    expect(findPrimaryField(document)).toBe(titleInput)

    fireEvent.click(screen.getByRole("button", { name: "读取当前文档字段" }))
    expect(titleInput).toHaveValue("Technical Service Agreement (Sample Draft)")

    fireEvent.change(titleInput, { target: { value: "Sanitized Contract v2" } })
    fireEvent.change(screen.getByLabelText("作者 (Author)"), { target: { value: "Legal Desk" } })
    fireEvent.click(screen.getByRole("button", { name: "执行元数据清洗并导出 PDF" }))

    expect(await screen.findByText(/元数据清洗完成/)).toBeInTheDocument()
    expect(screen.getByText("已按自定义字段重写完成")).toBeInTheDocument()
    expect(screen.getAllByText("Sanitized Contract v2").length).toBeGreaterThanOrEqual(1)

    // Modifying custom field immediately invalidates stale metadata export result
    fireEvent.change(titleInput, { target: { value: "Sanitized Contract v3" } })
    expect(screen.queryByText(/元数据清洗完成/)).not.toBeInTheDocument()
  })

  it("keeps `/` focus on range input when text watermark is disabled, supports inline custom metadata on Tab 1, and warns on unselected straddle preview page", async () => {
    render(
      <main>
        <PdfWatermarkPage />
      </main>,
    )

    fireEvent.click(screen.getByRole("button", { name: "加载 4 页示例合同 PDF" }))
    await screen.findByText("sample-contract-4pages.pdf")

    // Disabling text watermark on Tab 1 falls back `/` target to the page range input
    fireEvent.click(screen.getByRole("switch", { name: "启用文字水印" }))
    const rangeInput = screen.getByLabelText("页码范围表达式")
    expect(findPrimaryField(document)).toBe(rangeInput)

    // Re-enable text watermark and select custom metadata rewrite inline on Tab 1
    fireEvent.click(screen.getByRole("switch", { name: "启用文字水印" }))
    fireEvent.click(screen.getByRole("radio", { name: "应用自定义重写元数据" }))
    const inlineTitle = screen.getByLabelText("标题 (Title)")
    expect(findPrimaryField(document)).toBe(screen.getByLabelText("水印文字内容"))

    fireEvent.change(inlineTitle, { target: { value: "Watermarked Custom Title" } })
    fireEvent.click(screen.getByRole("button", { name: "生成水印 PDF (4 页)" }))
    expect(await screen.findByText(/水印 PDF 已生成/)).toBeInTheDocument()

    // Clearing custom fields in Tab 3 invalidates Tab 1's stale watermark result
    activateTab(screen.getByRole("tab", { name: /元数据隐私清洗/ }))
    fireEvent.click(screen.getByRole("radio", { name: "自定义重写并清除隐藏流" }))
    fireEvent.click(screen.getByRole("button", { name: "清空字段" }))
    activateTab(screen.getByRole("tab", { name: /水印与印章/ }))
    expect(screen.queryByText(/水印 PDF 已生成/)).not.toBeInTheDocument()

    // Unselected page preview notice appears in Straddle Seal tab too
    fireEvent.change(rangeInput, { target: { value: "2-4" } })
    activateTab(screen.getByRole("tab", { name: /多页骑缝章/ }))
    await waitFor(() => {
      expect(screen.queryByText("正在渲染 PDF 页面底图…")).not.toBeInTheDocument()
    })
    expect(
      screen.getByText("当前预览第 1 页不在所选目标页码内，导出时本页将保持原样不加水印/印章。"),
    ).toBeInTheDocument()
  })
})
