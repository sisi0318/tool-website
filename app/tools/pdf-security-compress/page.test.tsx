import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import PdfSecurityCompressPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import * as pdfSecurityClient from "@/lib/pdf-security-compress-client"
import {
  PdfSecurityError,
  type PdfSecurityInspection,
} from "@/lib/pdf-security-compress-tools"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/pdf-security-compress",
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

function makePdfFile(name = "sample.pdf", content = "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n"): File {
  return new File([content], name, { type: "application/pdf" })
}

const SAMPLE_INSPECTION: PdfSecurityInspection = {
  fileName: "sample.pdf",
  fileSize: 2048,
  pdfVersion: "1.7",
  pageCount: 3,
  status: "owner-locked",
  encrypted: true,
  requiresOpenPassword: false,
  algorithm: "AES-256 (R6)",
  keyBits: 256,
  revision: 6,
  versionNumber: 5,
  permissions: {
    print: "low",
    extract: false,
    modify: "none",
    annotate: false,
    form: false,
    assemble: false,
    accessibility: true,
  },
}

const UNENCRYPTED_INSPECTION: PdfSecurityInspection = {
  fileName: "sample.pdf",
  fileSize: 1900,
  pdfVersion: "1.7",
  pageCount: 3,
  status: "unencrypted",
  encrypted: false,
  requiresOpenPassword: false,
  algorithm: "None",
  keyBits: 0,
  revision: 0,
  versionNumber: 0,
  permissions: {
    print: "full",
    extract: true,
    modify: "all",
    annotate: true,
    form: true,
    assemble: true,
    accessibility: true,
  },
}

beforeEach(() => {
  window.history.replaceState(null, "", "/tools/pdf-security-compress")
  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:pdf-security-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:pdf-security-test")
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
  vi.restoreAllMocks()
})

describe("PdfSecurityCompressPage", () => {
  it("supports ?feature= deep-linking and exposes a unique data-primary-input per active tab", async () => {
    window.history.replaceState(null, "", "/tools/pdf-security-compress?feature=protect")
    render(
      <main>
        <PdfSecurityCompressPage />
      </main>,
    )

    await waitFor(() => {
      const protectTab = screen.getByRole("tab", { name: /AES-256 加密/ })
      expect(protectTab).toHaveAttribute("aria-selected", "true")
    })
    expect(document.querySelectorAll("main [data-primary-input]")).toHaveLength(1)
    expect(findPrimaryField()).not.toBeNull()

    activateTab(screen.getByRole("tab", { name: /密码解密/ }))
    await waitFor(() => {
      expect(document.querySelectorAll("main [data-primary-input]")).toHaveLength(1)
    })
    expect(findPrimaryField()).not.toBeNull()

    activateTab(screen.getByRole("tab", { name: /PDF 体积瘦身/ }))
    await waitFor(() => {
      expect(document.querySelectorAll("main [data-primary-input]")).toHaveLength(1)
    })
    expect(findPrimaryField()).not.toBeNull()
  })

  it("inspects loaded PDF, unlocks it with distinct SendToMenu source, and preserves valid state on subsequent invalid file", async () => {
    vi.spyOn(pdfSecurityClient, "inspectPdfSecurityFile").mockResolvedValue(SAMPLE_INSPECTION)
    vi.spyOn(pdfSecurityClient, "decryptPdfFile").mockResolvedValue({
      file: makePdfFile("sample_unlocked.pdf"),
      beforeInspection: SAMPLE_INSPECTION,
      afterInspection: UNENCRYPTED_INSPECTION,
      warnings: [],
      elapsedMs: 42,
    })

    const { container } = render(
      <main>
        <PdfSecurityCompressPage />
      </main>,
    )

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    expect(fileInput).not.toBeNull()

    fireEvent.change(fileInput, { target: { files: [makePdfFile("contract.pdf")] } })

    await waitFor(() => {
      expect(screen.getByText("AES-256 (R6)")).toBeInTheDocument()
      expect(screen.getByText("3 页")).toBeInTheDocument()
    })

    // Click Unlock
    fireEvent.click(screen.getByRole("button", { name: /立即解密并导出/ }))
    await waitFor(() => {
      expect(screen.getByText("解锁完成")).toBeInTheDocument()
    })
    expect(
      screen.getByRole("button", { name: /pdf-security-unlock/ }),
    ).toBeInTheDocument()

    // Now drop an invalid file (wrong MIME masquerading as .pdf): MUST NOT clear loaded file or unlock result!
    const spoofed = new File(["not a pdf"], "spoofed.pdf", { type: "text/plain" })
    fireEvent.change(fileInput, { target: { files: [spoofed] } })

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument()
    })
    // Existing loaded PDF & unlock result remain intact
    expect(screen.getByText("contract.pdf")).toBeInTheDocument()
    expect(screen.getByText("解锁完成")).toBeInTheDocument()
  })

  it("cleans half-loaded state when cancelling during PDF inspection", async () => {
    vi.spyOn(pdfSecurityClient, "inspectPdfSecurityFile").mockImplementation(
      (_file, _opts, ctx) =>
        new Promise((_resolve, reject) => {
          ctx?.signal?.addEventListener("abort", () => {
            reject(new PdfSecurityError("cancelled"))
          })
        }),
    )

    const { container } = render(
      <main>
        <PdfSecurityCompressPage />
      </main>,
    )
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(fileInput, { target: { files: [makePdfFile("slow.pdf")] } })

    const cancelBtn = await screen.findByRole("button", { name: /取消任务/ })
    fireEvent.click(cancelBtn)

    await waitFor(() => {
      expect(screen.getByText(/已取消当前处理任务/)).toBeInTheDocument()
    })
    // Half-loaded sourceFile must be cleared (drop zone title is visible again)
    expect(screen.getByText("拖放或选择本地 PDF 文件")).toBeInTheDocument()
  })

  it("strictly validates incoming transfer blobs via useIncomingInput", async () => {
    const inspectSpy = vi
      .spyOn(pdfSecurityClient, "inspectPdfSecurityFile")
      .mockResolvedValue(UNENCRYPTED_INSPECTION)

    // 1. Raw Blob with empty MIME must be rejected
    const badId = toolTransfers.put(new Blob(["%PDF-1.7"], { type: "" }), "other-tool")
    window.history.replaceState(
      null,
      "",
      `/tools/pdf-security-compress#handoff=${encodeURIComponent(badId)}`,
    )

    const { unmount } = render(
      <main>
        <PdfSecurityCompressPage />
      </main>,
    )
    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument()
    })
    expect(inspectSpy).not.toHaveBeenCalled()
    unmount()

    // 2. Valid application/pdf Blob is accepted
    const goodId = toolTransfers.put(
      new Blob(["%PDF-1.7\nbody"], { type: "application/pdf" }),
      "pdf-watermark",
    )
    window.history.replaceState(
      null,
      "",
      `/tools/pdf-security-compress#handoff=${encodeURIComponent(goodId)}`,
    )
    render(
      <main>
        <PdfSecurityCompressPage />
      </main>,
    )
    await waitFor(() => {
      expect(inspectSpy).toHaveBeenCalledTimes(1)
    })
  })

  it("handles protect validation, honest compress size-growth notice, and password wipe on clear", async () => {
    vi.spyOn(pdfSecurityClient, "inspectPdfSecurityFile").mockResolvedValue(UNENCRYPTED_INSPECTION)
    vi.spyOn(pdfSecurityClient, "encryptPdfFile").mockResolvedValue({
      file: makePdfFile("sample_protected.pdf"),
      afterInspection: SAMPLE_INSPECTION,
      hasUserPassword: true,
      hasOwnerPassword: true,
      originalBytes: 2048,
      outputBytes: 2400,
      warnings: [],
      elapsedMs: 35,
    })
    vi.spyOn(pdfSecurityClient, "compressPdfLosslessFile").mockResolvedValue({
      mode: "lossless",
      file: makePdfFile("sample_compressed.pdf"),
      stats: {
        originalBytes: 2048,
        outputBytes: 2560,
        savedBytes: -512,
        savedPercent: -25,
        grewLarger: true,
      },
      warnings: [],
      elapsedMs: 28,
    })

    const { container } = render(
      <main>
        <PdfSecurityCompressPage />
      </main>,
    )
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(fileInput, { target: { files: [makePdfFile("doc.pdf")] } })

    await waitFor(() => {
      expect(screen.getByText("未加密（开放权限）")).toBeInTheDocument()
    })

    // Protect tab
    activateTab(screen.getByRole("tab", { name: /AES-256 加密/ }))
    const userPwInput = await screen.findByLabelText(/打开密码/)
    const ownerPwInput = screen.getByLabelText(/权限管理密码/)
    fireEvent.change(userPwInput, { target: { value: "UserPass123!" } })
    fireEvent.change(ownerPwInput, { target: { value: "OwnerPass456!" } })
    fireEvent.click(screen.getByRole("button", { name: /执行加密并导出/ }))

    await waitFor(() => {
      expect(screen.getByText("加密完成")).toBeInTheDocument()
    })
    expect(
      screen.getByRole("button", { name: /pdf-security-protect/ }),
    ).toBeInTheDocument()

    // Compress tab: lossless returns larger file -> honest warning shown
    activateTab(screen.getByRole("tab", { name: /PDF 体积瘦身/ }))
    fireEvent.click(await screen.findByRole("button", { name: /开始无损结构重压缩/ }))
    await waitFor(() => {
      expect(screen.getByText(/诚实提示/)).toBeInTheDocument()
    })
    expect(
      screen.getByRole("button", { name: /pdf-security-compress/ }),
    ).toBeInTheDocument()

    // Switch to raster sub-mode -> explicit non-selectable text warning shown
    fireEvent.click(screen.getByRole("radio", { name: /扫描件 DPI 栅格瘦身/ }))
    expect(screen.getByText(/页面文字将转为图片且不可选中/)).toBeInTheDocument()

    // Clear wipes passwords and file
    fireEvent.click(screen.getByRole("button", { name: /清空文件与密码/ }))
    activateTab(screen.getByRole("tab", { name: /AES-256 加密/ }))
    expect((await screen.findByLabelText(/打开密码/) as HTMLInputElement).value).toBe("")
  })

  it("clears stale source passwords when replacing a PDF so owner-locked unlock passes password: undefined", async () => {
    vi.spyOn(pdfSecurityClient, "createLockedSamplePdfFile").mockResolvedValue({
      file: makePdfFile("sample-protected-demo123.pdf"),
      inspection: {
        ...SAMPLE_INSPECTION,
        status: "user-locked",
        requiresOpenPassword: true,
        permissions: null,
      },
      password: "demo123",
    })
    vi.spyOn(pdfSecurityClient, "inspectPdfSecurityFile").mockResolvedValue(SAMPLE_INSPECTION)
    const decryptSpy = vi.spyOn(pdfSecurityClient, "decryptPdfFile").mockResolvedValue({
      file: makePdfFile("owner_only_unlocked.pdf"),
      beforeInspection: SAMPLE_INSPECTION,
      afterInspection: UNENCRYPTED_INSPECTION,
      warnings: [],
      elapsedMs: 18,
    })

    const { container } = render(
      <main>
        <PdfSecurityCompressPage />
      </main>,
    )

    // 1. Load locked sample which pre-fills unlockPassword = "demo123"
    fireEvent.click(screen.getByRole("button", { name: /加载加密示例/ }))
    const unlockInput = (await screen.findByLabelText(/PDF 打开密码/)) as HTMLInputElement
    await waitFor(() => {
      expect(unlockInput.value).toBe("demo123")
    })

    // 2. Replace with a new owner-locked PDF -> stale unlockPassword MUST be wiped
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(fileInput, { target: { files: [makePdfFile("owner_only.pdf")] } })

    await waitFor(() => {
      expect(screen.getByText("owner_only.pdf")).toBeInTheDocument()
      expect(unlockInput.value).toBe("")
    })

    // 3. Click Unlock -> decryptPdfFile must receive password: undefined (not stale "demo123")
    fireEvent.click(screen.getByRole("button", { name: /立即解密并导出/ }))
    await waitFor(() => {
      expect(decryptSpy).toHaveBeenCalledTimes(1)
    })
    expect(decryptSpy.mock.calls[0][1]?.password).toBeUndefined()
  })
})
