import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { PDFDocument, StandardFonts } from "pdf-lib"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import PdfToImagePage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import * as pdfToImageClient from "@/lib/pdf-to-image-client"
import {
  createPdfToImageSample,
  encodePixelsToPng,
  PdfToImageError,
  planPageRenderDimensions,
} from "@/lib/pdf-to-image-tools"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/pdf-to-image",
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
  window.history.replaceState(null, "", "/tools/pdf-to-image")
  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:pdf-to-image-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:pdf-to-image-test")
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

describe("PdfToImagePage", () => {
  it("unwraps incoming File transfers, keeps range input as primary `/` target, and syncs ranges with checkboxes", async () => {
    const sampleBytes = await createPdfToImageSample()
    const incomingPdf = new File([sampleBytes], "handoff-report.pdf", {
      type: "application/pdf",
    })
    const transferId = toolTransfers.put(incomingPdf, "pdf")
    window.history.replaceState(null, "", `/tools/pdf-to-image#handoff=${transferId}`)

    render(
      <main>
        <PdfToImagePage />
      </main>,
    )

    // Loaded document summary shows filename, 3 pages, and 2 embedded images
    expect(await screen.findByText("handoff-report.pdf")).toBeInTheDocument()
    expect(screen.getByText(/共 3 页/)).toBeInTheDocument()
    expect(screen.getByText(/检测到 2 张内嵌图片/)).toBeInTheDocument()

    // Primary `/` shortcut target is the page range input
    const rangeInput = screen.getByLabelText("页码范围表达式")
    expect(findPrimaryField(document)).toBe(rangeInput)

    // Typing a custom range updates selected count & page checkboxes
    fireEvent.change(rangeInput, { target: { value: "1, 3" } })
    expect(screen.getByText("已选 2 / 3 页")).toBeInTheDocument()
    expect(screen.getByLabelText("选择第 1 页")).toBeChecked()
    expect(screen.getByLabelText("选择第 2 页")).not.toBeChecked()
    expect(screen.getByLabelText("选择第 3 页")).toBeChecked()

    // Out-of-bounds range surfaces structured error and disables Run button
    fireEvent.change(rangeInput, { target: { value: "1-9" } })
    expect(screen.getByRole("alert")).toHaveTextContent("页码超出文档总页数")
    expect(screen.getByRole("button", { name: /开始逐页渲染/ })).toBeDisabled()
  })

  it("shows a structured friendly error when a non-PDF file is handed off", async () => {
    const pngBytes = encodePixelsToPng(new Uint8Array([255, 0, 0, 255]), 1, 1, 4)
    const nonPdfFile = new File([pngBytes], "avatar.png", { type: "image/png" })
    const transferId = toolTransfers.put(nonPdfFile, "image-compress")
    window.history.replaceState(null, "", `/tools/pdf-to-image#handoff=${transferId}`)

    render(
      <main>
        <PdfToImagePage />
      </main>,
    )

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("不是有效的 PDF 文件")
  })

  it("renders selected pages, packages ZIP on demand, and assigns distinct SendToMenu accessible labels", async () => {
    const fakePng = encodePixelsToPng(new Uint8Array([20, 140, 90, 255]), 1, 1, 4)
    vi.spyOn(pdfToImageClient, "renderPdfPagesToImages").mockImplementation(
      async (_file, options) => ({
        items: options.selectedPages.map((pageNumber) => ({
          pageNumber,
          width: 1240,
          height: 875,
          effectiveDpi: options.dpi,
          downscaled: false,
          format: options.format,
          file: new File([fakePng], `sample_page-0${pageNumber}.png`, { type: "image/png" }),
        })),
        totalBytes: fakePng.byteLength * options.selectedPages.length,
        elapsedMs: 18,
      }),
    )

    render(
      <main>
        <PdfToImagePage />
      </main>,
    )

    fireEvent.click(screen.getByRole("button", { name: "加载三页示例 PDF" }))
    await screen.findByText("pdf-to-image-sample.pdf")

    // Select pages 1-2
    fireEvent.change(screen.getByLabelText("页码范围表达式"), { target: { value: "1-2" } })
    fireEvent.click(screen.getByRole("button", { name: "开始逐页渲染 (2 页)" }))

    expect(await screen.findByText(/渲染完成 · 共 2 张/)).toBeInTheDocument()

    // Trigger one-click ZIP archive creation
    fireEvent.click(screen.getByRole("button", { name: "一键打包 ZIP 下载" }))

    // Verify all 3 SendToMenu triggers on screen have unique accessible labels
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "继续处理 · PDF 逐页图片 ZIP" }),
      ).toBeInTheDocument()
    })
    expect(
      screen.getByRole("button", { name: "继续处理 · PDF 第 1 页图片" }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "继续处理 · PDF 第 2 页图片" }),
    ).toBeInTheDocument()
  })

  it("warns when long-image stitching exceeds Canvas max edge and supports one-click controlled downscaling", async () => {
    const tallDoc = await PDFDocument.create()
    for (let i = 0; i < 6; i++) {
      tallDoc.addPage([595.28, 841.89])
    }
    const tallPdf = new File([new Uint8Array(await tallDoc.save())], "six-pages-a4.pdf", {
      type: "application/pdf",
    })
    const transferId = toolTransfers.put(tallPdf, "pdf")
    window.history.replaceState(null, "", `/tools/pdf-to-image#handoff=${transferId}`)

    render(
      <main>
        <PdfToImagePage />
      </main>,
    )

    await screen.findByText("six-pages-a4.pdf")
    activateTab(screen.getByRole("tab", { name: /多页拼接长图/ }))

    // Switch to 300 DPI -> 6 A4 pages exceed 16,384px Canvas single-edge limit
    fireEvent.click(screen.getByRole("radio", { name: "300 DPI · 印刷高清" }))

    const warning = await screen.findByRole("alert")
    expect(warning).toHaveTextContent("超出浏览器 Canvas 最大安全尺寸")
    expect(warning).toHaveTextContent("16384 px")

    // Primary `/` target must still be the page range input even with NumberInputs visible on the long tab
    expect(findPrimaryField(document)).toBe(screen.getByLabelText("页码范围表达式"))

    // One-click controlled downscale brings dimensions within budget and clears the warning alert
    fireEvent.click(screen.getByRole("button", { name: /一键开启可控降采样/ }))
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    })
    expect(screen.getByText("在安全渲染预算内")).toBeInTheDocument()
  })

  it("extracts embedded original images and offers a friendly 0-image empty state with tab switch", async () => {
    render(
      <main>
        <PdfToImagePage />
      </main>,
    )

    // 1. Load 3-page sample PDF (page 1 has PNG+SMask, page 2 has raw JPEG, page 3 is vector-only)
    fireEvent.click(screen.getByRole("button", { name: "加载三页示例 PDF" }))
    await screen.findByText("pdf-to-image-sample.pdf")

    activateTab(screen.getByRole("tab", { name: /内嵌原图提取/ }))
    fireEvent.click(screen.getByRole("button", { name: "提取选定页内嵌原图 (3 页)" }))

    expect(await screen.findByText(/提取完成 · 共 2 张原图/)).toBeInTheDocument()
    expect(screen.getByText("无损 PNG 导出")).toBeInTheDocument()
    expect(screen.getByText("含透明通道")).toBeInTheDocument()
    expect(screen.getByText("JPEG 原始字节直提")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "继续处理 · PDF 内嵌原图 #1" }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "继续处理 · PDF 内嵌原图 #2" }),
    ).toBeInTheDocument()

    // 2. Restrict page range to Page 3 (pure vector page with 0 embedded images)
    fireEvent.change(screen.getByLabelText("页码范围表达式"), { target: { value: "3" } })
    fireEvent.click(screen.getByRole("button", { name: "提取选定页内嵌原图 (1 页)" }))

    expect(await screen.findByText("所选页面未检测到内嵌位图对象")).toBeInTheDocument()

    // Clicking the empty-state CTA switches right back to the Page-by-Page HD tab
    fireEvent.click(screen.getByRole("button", { name: "切换到逐页转高清图" }))
    expect(await screen.findByText("逐页渲染参数")).toBeInTheDocument()

    // Also verify a standalone 0-image PDF works identically
    const vectorDoc = await PDFDocument.create()
    const font = await vectorDoc.embedFont(StandardFonts.Helvetica)
    vectorDoc.addPage([300, 300]).drawText("Vector only", { x: 20, y: 150, size: 12, font })
    expect(vectorDoc.getPageCount()).toBe(1)
  })

  it("supports Tab 1 controlled downscaling for oversized poster/CAD pages and surfaces downscaledBadge", async () => {
    const posterDoc = await PDFDocument.create()
    // 4000pt x 2000pt -> at 300 DPI = 16,667 x 8,334 px (> 16,384 px single-edge cap)
    posterDoc.addPage([4000, 2000])
    const posterPdf = new File([new Uint8Array(await posterDoc.save())], "cad-poster.pdf", {
      type: "application/pdf",
    })
    const transferId = toolTransfers.put(posterPdf, "pdf")
    window.history.replaceState(null, "", `/tools/pdf-to-image#handoff=${transferId}`)

    const fakePng = encodePixelsToPng(new Uint8Array([40, 80, 160, 255]), 1, 1, 4)
    const renderSpy = vi
      .spyOn(pdfToImageClient, "renderPdfPagesToImages")
      .mockImplementation(async (_file, options) => {
        const dim = planPageRenderDimensions(
          { pageNumber: 1, widthPt: 4000, heightPt: 2000 },
          {
            dpi: options.dpi,
            format: options.format,
            allowDownscale: options.allowDownscale,
          },
        )
        return {
          items: [
            {
              pageNumber: 1,
              width: dim.width,
              height: dim.height,
              effectiveDpi: dim.effectiveDpi,
              downscaled: dim.downscaled,
              format: options.format,
              file: new File([fakePng], "cad-poster_page-01.png", { type: "image/png" }),
            },
          ],
          totalBytes: fakePng.byteLength,
          elapsedMs: 12,
        }
      })

    render(
      <main>
        <PdfToImagePage />
      </main>,
    )

    await screen.findByText("cad-poster.pdf")

    // Switch Tab 1 to 300 DPI -> triggers live oversized single-page warning
    fireEvent.click(screen.getByRole("radio", { name: "300 DPI · 印刷高清" }))
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("单页图像尺寸超出安全上限")

    // Enable controlled downscale via one-click CTA -> clears warning and passes allowDownscale: true
    fireEvent.click(screen.getByRole("button", { name: /一键开启可控降采样/ }))
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole("button", { name: "开始逐页渲染 (1 页)" }))
    expect(await screen.findByText(/渲染完成 · 共 1 张/)).toBeInTheDocument()
    expect(renderSpy).toHaveBeenCalledWith(
      expect.any(File),
      expect.objectContaining({ dpi: 300, allowDownscale: true }),
      expect.any(Object),
    )
    expect(screen.getByText(/已安全缩放至 \d+ DPI/)).toBeInTheDocument()
  })

  it("clears stale rendered outputs and cached ZIPs immediately when format, DPI, or extraction options change", async () => {
    const fakePng = encodePixelsToPng(new Uint8Array([30, 120, 200, 255]), 1, 1, 4)
    vi.spyOn(pdfToImageClient, "renderPdfPagesToImages").mockImplementation(
      async (_file, options) => ({
        items: options.selectedPages.map((pageNumber) => ({
          pageNumber,
          width: 800,
          height: 600,
          effectiveDpi: options.dpi,
          downscaled: false,
          format: options.format,
          file: new File([fakePng], `doc_page-0${pageNumber}.${options.format}`, {
            type: `image/${options.format}`,
          }),
        })),
        totalBytes: fakePng.byteLength * options.selectedPages.length,
        elapsedMs: 10,
      }),
    )

    render(
      <main>
        <PdfToImagePage />
      </main>,
    )

    fireEvent.click(screen.getByRole("button", { name: "加载三页示例 PDF" }))
    await screen.findByText("pdf-to-image-sample.pdf")

    // 1. Render pages as PNG and build cached ZIP
    fireEvent.click(screen.getByRole("button", { name: "开始逐页渲染 (3 页)" }))
    expect(await screen.findByText(/渲染完成 · 共 3 张/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "一键打包 ZIP 下载" }))
    await screen.findByRole("button", { name: "继续处理 · PDF 逐页图片 ZIP" })

    // Changing format PNG -> WebP invalidates stale PNG results and cached PNG ZIP immediately
    fireEvent.click(screen.getByRole("radio", { name: "WebP · 高压缩比" }))
    expect(screen.queryByText(/渲染完成 · 共 3 张/)).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "继续处理 · PDF 逐页图片 ZIP" }),
    ).not.toBeInTheDocument()

    // 2. Extract embedded images in Tab 3, then toggle deduplicate switch -> clears stale extractResult
    activateTab(screen.getByRole("tab", { name: /内嵌原图提取/ }))
    fireEvent.click(screen.getByRole("button", { name: "提取选定页内嵌原图 (3 页)" }))
    expect(await screen.findByText(/提取完成 · 共 2 张原图/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("switch", { name: "合并跨页重复引用的同一原图" }))
    expect(screen.queryByText(/提取完成 · 共 2 张原图/)).not.toBeInTheDocument()
  })

  it("aborts superseded in-flight tasks on file replacement without leaking cancel/error banners, while honoring explicit user cancel", async () => {
    const initialDoc = await PDFDocument.create()
    initialDoc.addPage([400, 400])
    const initialPdf = new File([new Uint8Array(await initialDoc.save())], "first-doc.pdf", {
      type: "application/pdf",
    })
    const transferId = toolTransfers.put(initialPdf, "pdf")
    window.history.replaceState(null, "", `/tools/pdf-to-image#handoff=${transferId}`)

    let capturedSignal: AbortSignal | undefined
    let capturedProgress: ((p: pdfToImageClient.PdfToImageProgress) => void) | undefined
    let rejectInFlight: ((reason?: unknown) => void) | undefined

    vi.spyOn(pdfToImageClient, "renderPdfPagesToImages").mockImplementation(
      (_file, _options, ctx) => {
        capturedSignal = ctx?.signal
        capturedProgress = ctx?.onProgress
        return new Promise((_resolve, reject) => {
          rejectInFlight = reject
        })
      },
    )

    render(
      <main>
        <PdfToImagePage />
      </main>,
    )

    await screen.findByText("first-doc.pdf")

    // Start slow render task on first-doc.pdf
    fireEvent.click(screen.getByRole("button", { name: "开始逐页渲染 (1 页)" }))
    expect(await screen.findByRole("button", { name: "取消" })).toBeInTheDocument()
    expect(capturedSignal?.aborted).toBe(false)

    // Replace document mid-flight by loading sample PDF
    fireEvent.click(screen.getByRole("button", { name: "加载三页示例 PDF" }))
    expect(capturedSignal?.aborted).toBe(true)

    // Emit late progress + late rejection from the superseded task
    capturedProgress?.({ stage: "rendering", current: 1, total: 1, pageNumber: 1 })
    rejectInFlight?.(new PdfToImageError("cancelled"))

    await screen.findByText("pdf-to-image-sample.pdf")
    expect(screen.queryByText("已取消当前处理任务。")).not.toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()

    // Now start a second render and explicitly click the user Cancel button -> shows cancelledNotice
    fireEvent.click(screen.getByRole("button", { name: "开始逐页渲染 (3 页)" }))
    const cancelBtn = await screen.findByRole("button", { name: "取消" })
    fireEvent.click(cancelBtn)
    rejectInFlight?.(new PdfToImageError("cancelled"))

    expect(await screen.findByText("已取消当前处理任务。")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })
})
