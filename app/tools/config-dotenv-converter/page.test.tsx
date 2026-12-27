import React from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import ConfigDotenvConverterPage from "./page"
import { findPrimaryField } from "@/components/tool-route-bar"
import { ToolRuntimeParamsProvider } from "@/components/tool-runtime-params"
import { CONFIG_CONVERTER_LIMITS } from "@/lib/config-dotenv-converter-tools"
import { toolTransfers } from "@/lib/tool-transfer"
import { zh } from "@/lib/translations/zh"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/tools/config-dotenv-converter",
}))

vi.mock("@/hooks/use-translations", () => ({
  useTranslations: (namespace: string, inlineDict?: Record<string, string>) => {
    const sharedBucket = (zh as Record<string, unknown>)[namespace] as
      | Record<string, string>
      | undefined
    return (key: string) => inlineDict?.[key] ?? sharedBucket?.[key] ?? key
  },
}))

const toastMock = vi.fn()
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastMock }) }))

function selectTab(name: string) {
  const tab = screen.getByRole("tab", { name })
  fireEvent.mouseDown(tab)
  fireEvent.click(tab)
}

beforeEach(() => {
  toastMock.mockClear()
  window.history.replaceState(null, "", "/tools/config-dotenv-converter")

  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: () => "blob:config-dotenv-test",
    })
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:config-dotenv-test")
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
  if (!navigator.clipboard) {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
        readText: vi.fn().mockResolvedValue(""),
      },
    })
  } else {
    vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
  }
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
})

afterEach(() => {
  toolTransfers.clear()
  vi.restoreAllMocks()
})

describe("ConfigDotenvConverterPage", () => {
  it("maintains unique data-primary-input and distinct semantic SendToMenu sources across tabs", async () => {
    render(
      <main>
        <ConfigDotenvConverterPage />
      </main>,
    )

    // Tab 1: Converter
    const converterInput = screen.getByLabelText("源工程配置输入框") as HTMLTextAreaElement
    expect(findPrimaryField(document)).toBe(converterInput)
    expect(document.querySelectorAll("[data-primary-input]").length).toBe(1)

    const tab1SendLabels = screen
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label") ?? "")
      .filter((label) => label.includes("继续处理"))
    expect(tab1SendLabels).toHaveLength(2)
    expect(new Set(tab1SendLabels).size).toBe(2)

    // Tab 2: .env Redact
    selectTab(".env 安全脱敏 & 对比")
    await waitFor(() => {
      const envInput = screen.getByLabelText("原始 .env 输入框")
      expect(findPrimaryField(document)).toBe(envInput)
      expect(document.querySelectorAll("[data-primary-input]").length).toBe(1)
    })

    // Tab 2: .env Diff sub-mode
    fireEvent.click(screen.getByRole("radio", { name: "双环境漏键对比" }))
    await waitFor(() => {
      const baseInput = screen.getByLabelText("基准环境 .env 输入框")
      expect(findPrimaryField(document)).toBe(baseInput)
      expect(document.querySelectorAll("[data-primary-input]").length).toBe(1)
    })

    // Tab 3: K8s Manifest
    selectTab("K8s ConfigMap / Secret")
    await waitFor(() => {
      const k8sInput = screen.getByLabelText("Kubernetes 配置源输入框")
      expect(findPrimaryField(document)).toBe(k8sInput)
      expect(document.querySelectorAll("[data-primary-input]").length).toBe(1)
    })
  })

  it("converts between formats in Tab 1 including Spring .properties Unicode decoding", async () => {
    render(
      <main>
        <ConfigDotenvConverterPage />
      </main>,
    )

    // Default sample is Cargo.toml -> YAML
    expect(screen.getByTestId("converter-output").textContent).toContain("atlas-order-service")

    // Switch to Spring .properties sample and JSON output
    fireEvent.click(screen.getByRole("button", { name: "Spring .properties" }))
    const targetFormatGroup = screen.getByRole("radiogroup", { name: "目标格式" })
    fireEvent.click(
      Array.from(targetFormatGroup.querySelectorAll('[role="radio"]')).find(
        (el) => el.textContent === "JSON",
      ) as HTMLElement,
    )

    await waitFor(() => {
      const out = screen.getByTestId("converter-output").textContent ?? ""
      expect(out).toContain("订单中心服务 🚀")
      expect(out).toContain('"10.0.1.11"')
    })

    // Copy & download
    fireEvent.click(screen.getByRole("button", { name: "复制结果" }))
    await waitFor(() => {
      expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: "已复制到剪贴板" }))
    })
    fireEvent.click(screen.getByRole("button", { name: "下载文件" }))
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: "已下载 config.json" }))
  })

  it("supports .env redaction modes, audit findings, and masked-by-default dual-env diff in Tab 2", async () => {
    render(
      <main>
        <ConfigDotenvConverterPage />
      </main>,
    )

    selectTab(".env 安全脱敏 & 对比")
    await waitFor(() => {
      const out = screen.getByTestId("env-redacted-output").textContent ?? ""
      expect(out).toContain("# === Database & Cache ===")
      expect(out).toContain("postgres://atlas_admin:<REDACTED>@db.prod.internal:5432/atlas")
      expect(out).toContain("PORT=3000")
      expect(out).not.toContain("S3cr3tP@ss99")
    })

    expect(screen.getByTestId("env-audit-list").textContent).toContain("PORT")

    // Switch to Clear mode
    fireEvent.click(screen.getByRole("radio", { name: "清空全部值" }))
    await waitFor(() => {
      const out = screen.getByTestId("env-redacted-output").textContent ?? ""
      expect(out).toContain("PORT=")
      expect(out).not.toContain("PORT=3000")
    })

    // Switch to Diff sub-mode
    fireEvent.click(screen.getByRole("radio", { name: "双环境漏键对比" }))
    await waitFor(() => {
      const tableText = screen.getByTestId("env-diff-table").textContent ?? ""
      expect(tableText).toContain("STRIPE_WEBHOOK_SECRET")
      expect(tableText).not.toContain("RealProdPass123")
    })

    // Reveal raw values toggle
    fireEvent.click(screen.getByLabelText("显示真实明文值"))
    await waitFor(() => {
      const tableText = screen.getByTestId("env-diff-table").textContent ?? ""
      expect(tableText).toContain("RealProdPass123")
    })
  })

  it("generates K8s auto-split manifests and normalizes invalid RFC 1123 names in Tab 3", async () => {
    render(
      <main>
        <ConfigDotenvConverterPage />
      </main>,
    )

    selectTab("K8s ConfigMap / Secret")
    await waitFor(() => {
      const yamlOut = screen.getByTestId("k8s-yaml-output").textContent ?? ""
      expect(yamlOut).toContain("kind: ConfigMap")
      expect(yamlOut).toContain("kind: Secret")
      expect(yamlOut).toContain("---")
    })

    // Enter invalid RFC 1123 name and click one-click normalize
    const nameInput = screen.getByLabelText("metadata.name") as HTMLInputElement
    fireEvent.change(nameInput, { target: { value: "Bad_Service_Name!" } })
    const fixBtn = await screen.findByRole("button", { name: "一键规范化" })
    fireEvent.click(fixBtn)
    expect(nameInput.value).toBe("bad-service-name")

    // Switch Secret encoding to stringData
    fireEvent.click(screen.getByRole("radio", { name: "明文（stringData:）" }))
    await waitFor(() => {
      expect(screen.getByTestId("k8s-yaml-output").textContent).toContain("stringData:")
    })
  })

  it("unwraps useIncomingInput transfer.value and routes .env to Tab 2 and TOML/files to Tab 1 with size check", async () => {
    const envTransferId = toolTransfers.put(
      "NODE_ENV=production\nAPI_SECRET=top-secret-value",
      "external-tool",
      "config-dotenv-converter",
    )
    window.history.replaceState(
      null,
      "",
      `/tools/config-dotenv-converter#handoff=${encodeURIComponent(envTransferId)}`,
    )

    const { unmount } = render(
      <main>
        <ConfigDotenvConverterPage />
      </main>,
    )

    await waitFor(() => {
      const out = screen.getByTestId("env-redacted-output").textContent ?? ""
      expect(out).toContain("API_SECRET=<REDACTED>")
      expect(out).not.toContain("top-secret-value")
    })
    unmount()

    // Test oversized File blob rejection via incoming transfer
    const hugeBlob = new File(["x"], "huge.toml", { type: "text/plain" })
    Object.defineProperty(hugeBlob, "size", { value: CONFIG_CONVERTER_LIMITS.maxInputBytes + 10 })
    const fileTransferId = toolTransfers.put(hugeBlob, "external-file", "config-dotenv-converter")
    window.history.replaceState(
      null,
      "",
      `/tools/config-dotenv-converter#handoff=${encodeURIComponent(fileTransferId)}`,
    )

    render(
      <main>
        <ConfigDotenvConverterPage />
      </main>,
    )

    await waitFor(() => {
      expect(screen.getByText(/文件大小超过 2 MB 上限/)).toBeInTheDocument()
    })
  })

  it("guards async file loading against race conditions with ioTaskSeqRef", async () => {
    render(
      <main>
        <ConfigDotenvConverterPage />
      </main>,
    )

    let resolveSlowFile!: (buf: ArrayBuffer) => void
    const slowFile = new File(["slow = true"], "slow.toml", { type: "text/plain" })
    slowFile.arrayBuffer = () =>
      new Promise<ArrayBuffer>((resolve) => {
        resolveSlowFile = resolve
      })

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(fileInput, { target: { files: [slowFile] } })

    // User clicks another sample before the slow file resolves
    fireEvent.click(screen.getByRole("button", { name: "app.ini" }))
    await waitFor(() => {
      expect(screen.getByTestId("converter-output").textContent).toContain("Atlas Worker")
    })

    // Resolve slow file now — it must be ignored because ioTaskSeqRef advanced!
    await act(async () => {
      resolveSlowFile(new TextEncoder().encode("slow = true").buffer)
      await Promise.resolve()
    })

    expect(screen.getByTestId("converter-output").textContent).toContain("Atlas Worker")
    expect(screen.getByTestId("converter-output").textContent).not.toContain("slow")
  })

  it("routes ToolRuntimeParamsProvider feature deep-links (env-diff and k8s) and prefixed URL params", async () => {
    const { rerender, unmount } = render(
      <ToolRuntimeParamsProvider params={{ feature: "env-diff" }}>
        <main>
          <ConfigDotenvConverterPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    await waitFor(() => {
      expect(screen.getByLabelText("基准环境 .env 输入框")).toBeInTheDocument()
      expect(screen.getByTestId("env-diff-table")).toBeInTheDocument()
    })

    rerender(
      <ToolRuntimeParamsProvider params={{ feature: "k8s" }}>
        <main>
          <ConfigDotenvConverterPage />
        </main>
      </ToolRuntimeParamsProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId("k8s-yaml-output")).toBeInTheDocument()
    })
    unmount()

    window.history.replaceState(
      null,
      "",
      "/tools/config-dotenv-converter?config-dotenv-converter_feature=k8s",
    )
    render(
      <main>
        <ConfigDotenvConverterPage />
      </main>,
    )
    await waitFor(() => {
      expect(screen.getByTestId("k8s-yaml-output")).toBeInTheDocument()
    })
  })

  it("guards Env Diff slow file reads against manual edits and swap with ioTaskSeqRef", async () => {
    render(
      <main>
        <ConfigDotenvConverterPage />
      </main>,
    )

    selectTab(".env 安全脱敏 & 对比")
    await waitFor(() => {
      expect(screen.getByRole("radio", { name: "双环境漏键对比" })).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole("radio", { name: "双环境漏键对比" }))

    const baseTextarea = (await screen.findByLabelText("基准环境 .env 输入框")) as HTMLTextAreaElement
    let resolveSlowBase!: (buf: ArrayBuffer) => void
    const slowBaseFile = new File(["STALE_KEY=old"], "stale.env", { type: "text/plain" })
    slowBaseFile.arrayBuffer = () =>
      new Promise<ArrayBuffer>((resolve) => {
        resolveSlowBase = resolve
      })

    const fileInputs = document.querySelectorAll('input[type="file"]')
    fireEvent.change(fileInputs[0], { target: { files: [slowBaseFile] } })

    // User manually edits base textarea before slow file resolves
    fireEvent.change(baseTextarea, { target: { value: "FRESH_KEY=new" } })
    expect(baseTextarea.value).toBe("FRESH_KEY=new")

    await act(async () => {
      resolveSlowBase(new TextEncoder().encode("STALE_KEY=old").buffer)
      await Promise.resolve()
    })

    expect(baseTextarea.value).toBe("FRESH_KEY=new")
  })
})
