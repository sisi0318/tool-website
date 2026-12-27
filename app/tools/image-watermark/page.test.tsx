import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import ImageWatermarkPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import * as imageWatermarkClient from "@/lib/image-watermark-client"
import { encodeRgbaToPng, ImageWatermarkError } from "@/lib/image-watermark-tools"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/image-watermark",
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
  window.history.replaceState(null, "", "/tools/image-watermark")
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
    contextId: string,
  ) {
    if (contextId !== "2d") return null
    return {
      font: "",
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      lineJoin: "round",
      globalAlpha: 1,
      textAlign: "left",
      textBaseline: "alphabetic",
      measureText: (text: string) =>
        ({
          width: Math.max(12, text.length * 14),
        }) as TextMetrics,
      clearRect: () => {},
      fillRect: () => {},
      strokeRect: () => {},
      fillText: () => {},
      strokeText: () => {},
      drawImage: () => {},
      beginPath: () => {},
      arc: () => {},
      moveTo: () => {},
      lineTo: () => {},
      fill: () => {},
      stroke: () => {},
      save: () => {},
      restore: () => {},
      translate: () => {},
      rotate: () => {},
      scale: () => {},
      createLinearGradient: () => ({ addColorStop: () => {} }),
    } as unknown as CanvasRenderingContext2D
  })

  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    cb: BlobCallback,
    type = "image/png",
  ) {
    const w = Math.max(1, Math.min(32, this.width || 16))
    const h = Math.max(1, Math.min(32, this.height || 16))
    const png = encodeRgbaToPng(new Uint8Array(w * h * 4).fill(180), w, h, 4)
    cb(new Blob([png], { type }))
  })

  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:image-watermark-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:image-watermark-test")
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
})

afterEach(() => {
  toolTransfers.clear()
  vi.restoreAllMocks()
})

describe("ImageWatermarkPage", () => {
  it("unwraps incoming File with ?feature=strip directly to Lossless EXIF Stripper and inspects GPS/EXIF", async () => {
    const exifPhoto = await imageWatermarkClient.createSampleExifPhotoFile()
    const transferId = toolTransfers.put(exifPhoto, "exif-viewer-strip", "image-watermark", exifPhoto.name)
    window.history.replaceState(
      null,
      "",
      `/tools/image-watermark?feature=strip#handoff=${transferId}`,
    )

    render(
      <main>
        <ImageWatermarkPage />
      </main>,
    )

    expect(await screen.findByText(/1\. sample-gps-photo\.jpg/)).toBeInTheDocument()
    expect(await screen.findByText(/含 GPS 经纬度/)).toBeInTheDocument()
    expect(screen.getByText("DemoCam")).toBeInTheDocument()
    expect(screen.getByText("Studio Pro X1")).toBeInTheDocument()

    // Unique primary field on Tab 3 is the metadata filter input
    const filterInput = screen.getByLabelText("筛选隐私字段 / Chunk")
    expect(document.querySelectorAll("main [data-primary-input]").length).toBe(1)
    expect(findPrimaryField(document)).toBe(filterInput)
  })

  it("unwraps incoming Data URL string transfer into an image File and flags invalid transfers", async () => {
    const pngBase64 =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    const transferId = toolTransfers.put(pngBase64, "image-to-base64")
    window.history.replaceState(null, "", `/tools/image-watermark#handoff=${transferId}`)

    render(
      <main>
        <ImageWatermarkPage />
      </main>,
    )

    expect(await screen.findByText("incoming-image.png")).toBeInTheDocument()

    // Now test invalid text transfer -> structured error alert
    const badId = toolTransfers.put("not-an-image-data-url", "text")
    window.history.replaceState(null, "", `/tools/image-watermark#handoff=${badId}`)
    fireEvent(window, new HashChangeEvent("hashchange"))

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("传入的图像 Data URL 无效")
  })

  it("maintains unique data-primary-input across all 3 tabs and renders ID watermark with instant stale invalidation", async () => {
    const renderSpy = vi
      .spyOn(imageWatermarkClient, "renderIdWatermarkFile")
      .mockImplementation(async (file, options) => ({
        file: new File([new Uint8Array([1, 2, 3])], `out.${options.outputFormat}`, {
          type: `image/${options.outputFormat}`,
        }),
        width: 1120,
        height: 700,
        elapsedMs: 18,
        format: options.outputFormat,
      }))

    render(
      <main>
        <ImageWatermarkPage />
      </main>,
    )

    // Tab 1 primary field
    const idTextarea = screen.getByLabelText("水印文字内容")
    expect(document.querySelectorAll("main [data-primary-input]").length).toBe(1)
    expect(findPrimaryField(document)).toBe(idTextarea)

    // Load sample ID card and render watermark
    fireEvent.click(screen.getByRole("button", { name: "生成演示证件样例图" }))
    await screen.findByText("sample-id-card.png")

    fireEvent.click(screen.getByRole("button", { name: "生成防盗水印证件图" }))
    expect(await screen.findByText(/防盗水印成品已生成/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "继续处理 · 证件防盗水印成品" })).toBeInTheDocument()
    expect(renderSpy).toHaveBeenCalledTimes(1)

    // Changing watermark text immediately invalidates stale result
    fireEvent.change(idTextarea, { target: { value: "仅供银行开户使用 · 他用无效" } })
    expect(screen.queryByText(/防盗水印成品已生成/)).not.toBeInTheDocument()

    // Tab 2 primary field
    activateTab(screen.getByRole("tab", { name: /批量 Logo 与角标/ }))
    const batchTextInput = screen.getByLabelText("角标签名文字")
    expect(document.querySelectorAll("main [data-primary-input]").length).toBe(1)
    expect(findPrimaryField(document)).toBe(batchTextInput)

    // Tab 3 primary field
    activateTab(screen.getByRole("tab", { name: /无损 EXIF 隐私抹除/ }))
    const stripFilterInput = screen.getByLabelText("筛选隐私字段 / Chunk")
    expect(document.querySelectorAll("main [data-primary-input]").length).toBe(1)
    expect(findPrimaryField(document)).toBe(stripFilterInput)
  })

  it("executes real lossless EXIF/GPS/XMP stripping with exifr re-check = 0, ICC preserved, and prevents superseded task leakage", async () => {
    render(
      <main>
        <ImageWatermarkPage />
      </main>,
    )

    activateTab(screen.getByRole("tab", { name: /无损 EXIF 隐私抹除/ }))

    // Load built-in sample GPS/EXIF photo
    fireEvent.click(screen.getByRole("button", { name: "加载含 GPS/EXIF 演示样图" }))
    await screen.findByText(/1\. sample-gps-photo\.jpg/)
    expect(await screen.findByText(/含 GPS 经纬度/)).toBeInTheDocument()

    // Execute real pure-TS binary stripping + exifr verification
    fireEvent.click(screen.getByRole("button", { name: "执行二进制无损抹除 (1 张)" }))
    expect(await screen.findByText("exifr 复检 0 敏感字段 · 已彻底清零")).toBeInTheDocument()
    expect(screen.getByText("100% 零重编码 · 原始图像压缩流完整保留")).toBeInTheDocument()
    expect(screen.getByText("ICC 色彩配置已保留")).toBeInTheDocument()
    expect(screen.getByText("APP1 (EXIF)")).toBeInTheDocument()
    expect(screen.getByText("APP1 (XMP)")).toBeInTheDocument()
    expect(screen.getByText("COM (Comment)")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "继续处理 · 无损脱敏成品 · sample-gps-photo.jpg" }),
    ).toBeInTheDocument()

    // Changing ICC toggle immediately clears stale strip report
    fireEvent.click(screen.getByRole("switch", { name: /保留 ICC 色彩配置文件/ }))
    expect(screen.queryByText("exifr 复检 0 敏感字段 · 已彻底清零")).not.toBeInTheDocument()

    // Race-safety check: start slow strip task, then supersede by loading a new sample photo
    let rejectSlow!: (reason?: unknown) => void
    vi.spyOn(imageWatermarkClient, "stripImagesLosslessly").mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectSlow = reject
        }),
    )

    fireEvent.click(screen.getByRole("button", { name: "执行二进制无损抹除 (1 张)" }))
    expect(await screen.findByRole("button", { name: "取消处理" })).toBeInTheDocument()

    // Supersede active task by loading sample again
    fireEvent.click(screen.getByRole("button", { name: "加载含 GPS/EXIF 演示样图" }))
    rejectSlow(new ImageWatermarkError("cancelled"))

    await screen.findByText(/含 GPS 经纬度/)
    expect(screen.queryByText("已取消当前处理任务。")).not.toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("supports batch watermark cancellation and ZIP creation cleanly", async () => {
    render(
      <main>
        <ImageWatermarkPage />
      </main>,
    )

    activateTab(screen.getByRole("tab", { name: /批量 Logo 与角标/ }))

    fireEvent.click(screen.getByRole("button", { name: "加载演示图集" }))
    await screen.findByText("图片队列 · 2")

    // Test explicit user cancellation during batch run
    vi.spyOn(imageWatermarkClient, "renderBatchLogoItems").mockImplementationOnce(
      async (_items, _opts, _logo, ctx) =>
        new Promise((_resolve, reject) => {
          ctx.signal?.addEventListener("abort", () => reject(new ImageWatermarkError("cancelled")), {
            once: true,
          })
        }),
    )

    fireEvent.click(screen.getByRole("button", { name: "批量添加水印 (2 张)" }))
    const cancelBtn = await screen.findByRole("button", { name: "取消处理" })
    fireEvent.click(cancelBtn)
    expect(await screen.findByText("已取消当前处理任务。")).toBeInTheDocument()

    // Now test successful batch run + ZIP packing + distinct SendToMenu source
    vi.spyOn(imageWatermarkClient, "renderBatchLogoItems").mockImplementationOnce(
      async (items, _opts, _logo, ctx) => {
        for (const item of items) {
          ctx.onItemUpdate(item.id, {
            status: "done",
            result: {
              file: new File([new Uint8Array([9, 8, 7])], `wm-${item.file.name}`, {
                type: "image/png",
              }),
              width: 800,
              height: 600,
              elapsedMs: 12,
              format: "png",
            },
          })
        }
        return { completedCount: items.length, totalOutputBytes: 6 }
      },
    )

    fireEvent.click(screen.getByRole("button", { name: "批量添加水印 (2 张)" }))
    await screen.findByText("已完成 2 · 失败 0")
    expect(
      screen.getByRole("button", { name: /继续处理 · 批量水印单图成品 · / }),
    ).toBeInTheDocument()

    vi.spyOn(imageWatermarkClient, "createWatermarkArchiveZip").mockResolvedValueOnce(
      new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], "watermarked-images.zip", {
        type: "application/zip",
      }),
    )
    fireEvent.click(screen.getByRole("button", { name: "打包下载 ZIP (2 张)" }))
    expect(await screen.findByRole("link", { name: "打包下载 ZIP" })).toHaveAttribute(
      "download",
      "watermarked-images.zip",
    )
  })

  it("runs Tab 2 batch out-of-the-box with text-only default, keeps / primary input focusable when textEnabled is off, fills JPEG preview white background, and clears alerts on Clear", async () => {
    const origCreateImageBitmap = globalThis.createImageBitmap
    globalThis.createImageBitmap = vi.fn().mockResolvedValue({
      width: 120,
      height: 80,
      close: () => {},
    }) as unknown as typeof createImageBitmap
    try {
      const fillRectStyles: string[] = []
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
        this: HTMLCanvasElement,
        contextId: string,
      ) {
        if (contextId !== "2d") return null
        let currentFill = ""
        return {
          font: "",
          set fillStyle(val: string) {
            currentFill = val
          },
          get fillStyle() {
            return currentFill
          },
          strokeStyle: "",
          lineWidth: 1,
          lineJoin: "round",
          globalAlpha: 1,
          textAlign: "left",
          textBaseline: "alphabetic",
          measureText: (text: string) => ({ width: Math.max(12, text.length * 14) }) as TextMetrics,
          clearRect: () => {},
          fillRect: () => {
            fillRectStyles.push(currentFill)
          },
          strokeRect: () => {},
          fillText: () => {},
          strokeText: () => {},
          drawImage: () => {},
          beginPath: () => {},
          arc: () => {},
          moveTo: () => {},
          lineTo: () => {},
          fill: () => {},
          stroke: () => {},
          save: () => {},
          restore: () => {},
          translate: () => {},
          rotate: () => {},
          scale: () => {},
          createLinearGradient: () => ({ addColorStop: () => {} }),
        } as unknown as CanvasRenderingContext2D
      })

      // 1. Trigger error on Tab 1 via invalid incoming transfer, load sample, then Clear -> error clears too
      const badId = toolTransfers.put("not-valid", "text")
      window.history.replaceState(null, "", `/tools/image-watermark#handoff=${badId}`)

      render(
        <main>
          <ImageWatermarkPage />
        </main>,
      )

      expect(await screen.findByRole("alert")).toHaveTextContent("传入的图像 Data URL 无效")
      fireEvent.click(screen.getByRole("button", { name: "生成演示证件样例图" }))
      await screen.findByText("sample-id-card.png")
      await waitFor(() => expect(fillRectStyles).toContain("#ffffff"))

      // Trigger another error and click Clear -> alert disappears
      const badId2 = toolTransfers.put("still-bad", "text")
      window.history.replaceState(null, "", `/tools/image-watermark#handoff=${badId2}`)
      fireEvent(window, new HashChangeEvent("hashchange"))
      await screen.findByRole("alert")
      fireEvent.click(screen.getByRole("button", { name: "清空" }))
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()

      // 2. Switch to Tab 2 WITHOUT loading any Logo first -> drop a file and run directly (no missingLogo!)
      activateTab(screen.getByRole("tab", { name: /批量 Logo 与角标/ }))
      const batchSpy = vi
        .spyOn(imageWatermarkClient, "renderBatchLogoItems")
        .mockImplementationOnce(async (items, _opts, _logo, ctx) => {
          for (const item of items) {
            ctx.onItemUpdate(item.id, {
              status: "done",
              result: {
                file: new File([new Uint8Array([1, 2])], `wm-${item.file.name}`, { type: "image/png" }),
                width: 64,
                height: 40,
                elapsedMs: 5,
                format: "png",
              },
            })
          }
          return { completedCount: items.length, totalOutputBytes: 2 }
        })

      const pngBytes = encodeRgbaToPng(new Uint8Array(4 * 4 * 4).fill(200), 4, 4, 4)
      const droppedPng = new File([pngBytes], "product.png", { type: "image/png" })
      const dropZones = screen.getAllByRole("button", { name: /拖入、粘贴或选择多张待加水印图片/ })
      fireEvent.drop(dropZones[0], { dataTransfer: { files: [droppedPng] } })

      fireEvent.click(screen.getByRole("button", { name: "批量添加水印 (1 张)" }))
      await screen.findByText("已完成 1 · 失败 0")
      expect(batchSpy).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()

      // 3. Turn off textEnabled -> primary `/` input remains focusable and typing re-enables textEnabled
      const textSwitch = screen.getByRole("switch", { name: "叠加角标文字签名" })
      fireEvent.click(textSwitch)
      expect(textSwitch).toHaveAttribute("aria-checked", "false")
      const batchInput = screen.getByLabelText("角标签名文字")
      expect(findPrimaryField(document)).toBe(batchInput)

      fireEvent.change(batchInput, { target: { value: "New Watermark" } })
      expect(textSwitch).toHaveAttribute("aria-checked", "true")
    } finally {
      globalThis.createImageBitmap = origCreateImageBitmap
    }
  })
})
