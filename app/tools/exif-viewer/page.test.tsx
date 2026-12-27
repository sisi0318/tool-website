import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import ExifViewerPage from "./page"
import { createSampleExifPhotoFile } from "@/lib/image-watermark-client"
import { stripImageMetadataLossless } from "@/lib/image-watermark-tools"
import { toolTransfers } from "@/lib/tool-transfer"

const pushMock = vi.fn()
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/exif-viewer",
}))

const toast = vi.fn()
vi.mock("@/hooks/use-translations", () => { const translate = (key: string) => key; return { useTranslations: () => translate } })
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }))
vi.mock("@/components/tools/send-to-menu", () => ({ SendToMenu: () => null }))

describe("EXIF viewer intake", () => {
  beforeEach(() => {
    toast.mockClear()
    pushMock.mockClear()
  })

  afterEach(() => {
    toolTransfers.clear()
  })

  it("tells the user when dropped files are not supported instead of ignoring them", async () => {
    render(<ExifViewerPage />)
    const notes = new File(["hello"], "notes.txt", { type: "text/plain" })
    fireEvent.drop(screen.getByRole("button", { name: "selectImage" }), { dataTransfer: { files: [notes] } })
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "unsupportedFormatTitle" })))
  })

  it("treats a pasted file like a chosen one", async () => {
    render(<ExifViewerPage />)
    const event = new Event("paste", { bubbles: true, cancelable: true })
    Object.defineProperty(event, "clipboardData", { value: { files: [new File(["x"], "notes.txt", { type: "text/plain" })], types: ["Files"], items: [] } })
    document.body.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "unsupportedFormatTitle" })))
  })

  it("offers one-click handoff to /tools/image-watermark?feature=strip when EXIF metadata is detected", async () => {
    if (typeof URL.createObjectURL !== "function") {
      Object.defineProperty(URL, "createObjectURL", { configurable: true, writable: true, value: () => "blob:exif-test" })
    }
    if (typeof URL.revokeObjectURL !== "function") {
      Object.defineProperty(URL, "revokeObjectURL", { configurable: true, writable: true, value: () => {} })
    }
    const photo = await createSampleExifPhotoFile()
    render(<ExifViewerPage />)
    fireEvent.drop(screen.getByRole("button", { name: "selectImage" }), { dataTransfer: { files: [photo] } })

    const stripBtn = await screen.findByRole("button", { name: "stripMetadataBtn" })
    fireEvent.click(stripBtn)

    expect(pushMock).toHaveBeenCalledTimes(1)
    const targetUrl = String(pushMock.mock.calls[0][0])
    expect(targetUrl).toMatch(/^\/tools\/image-watermark\?feature=strip#handoff=/)
    const handoffId = targetUrl.split("#handoff=")[1]
    const transfer = toolTransfers.take(decodeURIComponent(handoffId))
    expect(transfer?.value).toBeInstanceOf(File)
    expect((transfer?.value as File).name).toBe("sample-gps-photo.jpg")
  })

  it("does not trigger privacyDetectedAlert for losslessly stripped images preserving ICC/IHDR/JFIF", async () => {
    if (typeof URL.createObjectURL !== "function") {
      Object.defineProperty(URL, "createObjectURL", { configurable: true, writable: true, value: () => "blob:exif-test" })
    }
    if (typeof URL.revokeObjectURL !== "function") {
      Object.defineProperty(URL, "revokeObjectURL", { configurable: true, writable: true, value: () => {} })
    }
    const dirtyPhoto = await createSampleExifPhotoFile()
    const dirtyBuf = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.onerror = () => reject(reader.error)
      reader.readAsArrayBuffer(dirtyPhoto)
    })
    const dirtyBytes = new Uint8Array(dirtyBuf)
    const stripped = stripImageMetadataLossless(dirtyBytes, {
      preserveIccProfile: true,
      preservePhysicalResolution: true,
    })
    expect(stripped.preservedIcc).toBe(true)

    const cleanFile = new File([stripped.bytes], "clean-with-icc.jpg", { type: "image/jpeg" })
    render(<ExifViewerPage />)
    fireEvent.drop(screen.getByRole("button", { name: "selectImage" }), {
      dataTransfer: { files: [cleanFile] },
    })

    await screen.findByRole("heading", { name: "clean-with-icc.jpg" })
    expect(screen.queryByRole("button", { name: "stripMetadataBtn" })).not.toBeInTheDocument()
    expect(screen.queryByText(/privacyDetectedAlert/)).not.toBeInTheDocument()
  })
})
