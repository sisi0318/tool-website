"use client"

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from "react"
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  Check,
  ClipboardPaste,
  Code2,
  Copy,
  Download,
  Eye,
  FileCode2,
  FileDown,
  FileText,
  FileUp,
  Image as ImageIcon,
  Loader2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react"

import { FileDropZone } from "@/components/tools/file-drop-zone"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  buildDocxMarkdownZip,
  buildDocxPreviewHtmlWithUrls,
  buildSampleDocxBytes,
  convertDocxToMarkdown,
  convertMarkdownToDocx,
  convertRichHtmlToMarkdown,
  DEFAULT_HTML_TO_MARKDOWN_OPTIONS,
  DEFAULT_MARKDOWN_TO_DOCX_OPTIONS,
  detectIncomingTextKind,
  DOC_MARKDOWN_LIMITS,
  DocMarkdownError,
  isLegacyDocBytes,
  isZipMagicBytes,
  renderDocxMarkdownForImageMode,
  renderMarkdownToSafePreviewHtml,
  SAMPLE_DIRTY_RICH_HTML,
  SAMPLE_MARKDOWN_SPEC,
  type DocMarkdownErrorCode,
  type DocxConversionResult,
  type DocxFontPreset,
  type DocxImageMode,
  type ExtractedDocxImage,
  type HtmlToMarkdownOptions,
  type MarkdownBulletMarker,
  type MarkdownCodeFence,
  type MarkdownHeadingStyle,
  type MarkdownToDocxOptions,
  type MarkdownToDocxResult,
  type RichHtmlConversionResult,
} from "@/lib/doc-markdown-converter-tools"
import { takeInputFiles } from "@/lib/file-input"
import { createObjectUrl, downloadBlob, revokeObjectUrls } from "@/lib/object-url"
import { transferText, type ToolTransfer } from "@/lib/tool-transfer"
import { zhDocMarkdownConverter } from "@/lib/translations/zh-namespaces/docMarkdownConverter"

type ConverterTab = "docx-to-md" | "html-to-md" | "md-to-docx"
type OutputSubTab = "markdown" | "html" | "preview"
type RichInputMode = "paste" | "source"

interface ErrorDisplay {
  code: DocMarkdownErrorCode | "fileReadFailed"
  detail?: string
}

const PREVIEW_ARTICLE_CLASSES =
  "min-h-64 max-h-[34rem] overflow-auto rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-4 text-sm leading-relaxed text-[var(--md-sys-color-on-surface)] sm:p-5 " +
  "[&_h1]:mb-3 [&_h1]:mt-1 [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:text-[var(--md-sys-color-on-surface)] " +
  "[&_h2]:mb-2 [&_h2]:mt-5 [&_h2]:text-xl [&_h2]:font-semibold " +
  "[&_h3]:mb-2 [&_h3]:mt-4 [&_h3]:text-lg [&_h3]:font-semibold " +
  "[&_p]:my-2.5 [&_a]:text-[var(--md-sys-color-primary)] [&_a]:underline " +
  "[&_blockquote]:my-3 [&_blockquote]:border-l-4 [&_blockquote]:border-[var(--md-sys-color-primary)] [&_blockquote]:bg-[var(--md-sys-color-surface-container)] [&_blockquote]:px-4 [&_blockquote]:py-2 [&_blockquote]:italic [&_blockquote]:text-[var(--md-sys-color-on-surface-variant)] " +
  "[&_code]:rounded [&_code]:bg-[var(--md-sys-color-surface-container-high)] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs " +
  "[&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:bg-[var(--md-sys-color-surface-container-high)] [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 " +
  "[&_ul]:my-2.5 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-2.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-1 " +
  "[&_table]:my-3 [&_table]:w-full [&_table]:border-collapse [&_table]:text-xs " +
  "[&_th]:border [&_th]:border-[var(--md-sys-color-outline-variant)] [&_th]:bg-[var(--md-sys-color-surface-container-high)] [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:font-semibold " +
  "[&_td]:border [&_td]:border-[var(--md-sys-color-outline-variant)] [&_td]:px-2.5 [&_td]:py-1.5 " +
  "[&_hr]:my-4 [&_hr]:border-[var(--md-sys-color-outline-variant)] " +
  "[&_img]:my-3 [&_img]:max-h-72 [&_img]:max-w-full [&_img]:rounded-xl [&_img]:border [&_img]:border-[var(--md-sys-color-outline-variant)]"

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function plainTextToHtml(plain: string): string {
  const paragraphs = plain
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
  if (paragraphs.length === 0) return ""
  return paragraphs
    .map((block) => `<p>${escapeHtmlText(block).replace(/\n/g, "<br>")}</p>`)
    .join("\n")
}

function normalizeError(error: unknown): ErrorDisplay {
  if (error instanceof DocMarkdownError) {
    return { code: error.code, detail: error.detail }
  }
  return {
    code: "docxConvertFailed",
    detail: error instanceof Error ? error.message : String(error),
  }
}

export default function DocMarkdownConverterPage() {
  const t = useTranslations("docMarkdownConverter", zhDocMarkdownConverter)
  const runtimeParams = useToolRuntimeParams()

  const [activeTab, setActiveTab] = useState<ConverterTab>("docx-to-md")
  const [incomingNotice, setIncomingNotice] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // ---------------------------------------------------------------------------
  // Tab 1 State: Word (.docx) -> Markdown / HTML + Lossless Images
  // ---------------------------------------------------------------------------
  const [docxFileMeta, setDocxFileMeta] = useState<{ name: string; size: number } | null>(null)
  const [docxLoading, setDocxLoading] = useState(false)
  const [docxError, setDocxError] = useState<ErrorDisplay | null>(null)
  const [docxResult, setDocxResult] = useState<DocxConversionResult | null>(null)
  const [docxImageMode, setDocxImageMode] = useState<DocxImageMode>("relative")
  const [docxMdOptions, setDocxMdOptions] = useState<Omit<HtmlToMarkdownOptions, "keepImages">>({
    headingStyle: DEFAULT_HTML_TO_MARKDOWN_OPTIONS.headingStyle,
    bulletListMarker: DEFAULT_HTML_TO_MARKDOWN_OPTIONS.bulletListMarker,
    fence: DEFAULT_HTML_TO_MARKDOWN_OPTIONS.fence,
    keepLinks: DEFAULT_HTML_TO_MARKDOWN_OPTIONS.keepLinks,
  })
  const [docxOutputTab, setDocxOutputTab] = useState<OutputSubTab>("markdown")
  const [docxZipBuilding, setDocxZipBuilding] = useState(false)
  const [cachedZipBlob, setCachedZipBlob] = useState<{ blob: Blob; filename: string } | null>(null)

  const docxTaskSeqRef = useRef(0)
  const zipTaskSeqRef = useRef(0)
  const zipAbortRef = useRef<AbortController | null>(null)

  // Manage preview Object URLs inside useEffect (StrictMode-safe: remount recreates revoked URLs)
  const [imagePreviewUrls, setImagePreviewUrls] = useState<Map<string, string>>(() => new Map())

  useEffect(() => {
    if (!docxResult || docxResult.images.length === 0) {
      setImagePreviewUrls(new Map())
      return
    }
    const nextMap = new Map<string, string>()
    for (const img of docxResult.images) {
      if (img.previewable) {
        nextMap.set(img.path, createObjectUrl(new Blob([img.bytes], { type: img.mimeType })))
      }
    }
    setImagePreviewUrls(nextMap)
    return () => {
      revokeObjectUrls(nextMap.values())
    }
  }, [docxResult])

  const docxMarkdown = useMemo(() => {
    if (!docxResult) return ""
    return renderDocxMarkdownForImageMode(
      docxResult.cleanHtml,
      docxResult.images,
      docxImageMode,
      docxMdOptions,
    )
  }, [docxResult, docxImageMode, docxMdOptions])

  const docxPreviewHtml = useMemo(() => {
    if (!docxResult) return ""
    return buildDocxPreviewHtmlWithUrls(docxResult.cleanHtml, imagePreviewUrls)
  }, [docxResult, imagePreviewUrls])

  const invalidateZipCache = useCallback(() => {
    zipTaskSeqRef.current += 1
    zipAbortRef.current?.abort()
    zipAbortRef.current = null
    setDocxZipBuilding(false)
    setCachedZipBlob(null)
  }, [])

  // ---------------------------------------------------------------------------
  // Tab 2 State: Rich Text / Clipboard HTML -> Clean GFM Markdown
  // ---------------------------------------------------------------------------
  const [richInputMode, setRichInputMode] = useState<RichInputMode>("paste")
  const [richRawHtml, setRichRawHtml] = useState("")
  const [richPasteText, setRichPasteText] = useState("")
  const [richCaptureBadge, setRichCaptureBadge] = useState<string | null>(null)
  const [richOptions, setRichOptions] = useState<HtmlToMarkdownOptions>(DEFAULT_HTML_TO_MARKDOWN_OPTIONS)
  const [richOutputTab, setRichOutputTab] = useState<OutputSubTab>("markdown")
  const [richError, setRichError] = useState<ErrorDisplay | null>(null)

  const richResult: RichHtmlConversionResult | null = useMemo(() => {
    if (!richRawHtml.trim()) return null
    try {
      return convertRichHtmlToMarkdown(richRawHtml, richOptions)
    } catch {
      return null
    }
  }, [richRawHtml, richOptions])

  useEffect(() => {
    if (!richRawHtml.trim()) {
      setRichError(null)
      return
    }
    if (richRawHtml.length > DOC_MARKDOWN_LIMITS.maxHtmlChars) {
      setRichError({ code: "htmlTooLarge" })
    } else {
      setRichError(null)
    }
  }, [richRawHtml])

  // ---------------------------------------------------------------------------
  // Tab 3 State: Markdown -> Formatted Word (.docx)
  // ---------------------------------------------------------------------------
  const [mdInput, setMdInput] = useState("")
  const [mdOptions, setMdOptions] = useState<MarkdownToDocxOptions>(DEFAULT_MARKDOWN_TO_DOCX_OPTIONS)
  const [mdBuilding, setMdBuilding] = useState(false)
  const [mdError, setMdError] = useState<ErrorDisplay | null>(null)
  const [mdResult, setMdResult] = useState<MarkdownToDocxResult | null>(null)
  const [mdResultStale, setMdResultStale] = useState(false)
  const [mdDragActive, setMdDragActive] = useState(false)

  const mdBuildSeqRef = useRef(0)
  const mdFileSeqRef = useRef(0)
  const mdFileInputRef = useRef<HTMLInputElement>(null)
  const incomingSeqRef = useRef(0)

  const mdPreviewHtml = useMemo(() => {
    if (!mdInput.trim() || mdInput.length > DOC_MARKDOWN_LIMITS.maxMarkdownChars) return ""
    return renderMarkdownToSafePreviewHtml(mdInput)
  }, [mdInput])

  const invalidateMdDocxResult = useCallback((markStaleIfHadResult = true) => {
    mdBuildSeqRef.current += 1
    setMdBuilding(false)
    setMdResult((prev) => {
      if (prev && markStaleIfHadResult) {
        setMdResultStale(true)
      } else {
        setMdResultStale(false)
      }
      return null
    })
  }, [])

  const mdDocxTransferFile = useMemo(() => {
    if (!mdResult) return null
    return new File([mdResult.bytes], mdResult.filename, {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    })
  }, [mdResult])

  // Cleanup timers and aborts on unmount
  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      zipAbortRef.current?.abort()
    }
  }, [])

  // Handle runtime feature deep-link
  useEffect(() => {
    const feature = runtimeParams?.feature?.toLowerCase()
    if (!feature) return
    if (feature === "docx-to-md" || feature === "docx") setActiveTab("docx-to-md")
    else if (feature === "html-to-md" || feature === "rich-html" || feature === "html") setActiveTab("html-to-md")
    else if (feature === "md-to-docx" || feature === "markdown") setActiveTab("md-to-docx")
  }, [runtimeParams?.feature])

  const triggerCopy = useCallback(async (key: string, text: string) => {
    if (!text) return
    const ok = await copyTextToClipboard(text)
    if (!ok) return
    setCopiedKey(key)
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1600)
  }, [])

  // ---------------------------------------------------------------------------
  // Tab 1 Handlers
  // ---------------------------------------------------------------------------
  const runDocxConversionFromBytes = useCallback(
    async (bytes: Uint8Array, fileName: string, fileSize: number) => {
      const seq = ++docxTaskSeqRef.current
      invalidateZipCache()
      setDocxFileMeta({ name: fileName, size: fileSize })
      setDocxResult(null)
      setDocxError(null)
      setDocxLoading(true)

      try {
        const res = await convertDocxToMarkdown(bytes, {
          fileName,
          imageMode: docxImageMode,
          markdownOptions: docxMdOptions,
        })
        if (seq !== docxTaskSeqRef.current) return
        setDocxResult(res)
        setDocxError(null)
      } catch (error) {
        if (seq !== docxTaskSeqRef.current) return
        setDocxResult(null)
        setDocxError(normalizeError(error))
      } finally {
        if (seq === docxTaskSeqRef.current) {
          setDocxLoading(false)
        }
      }
    },
    [docxImageMode, docxMdOptions, invalidateZipCache],
  )

  const handleDocxFile = useCallback(
    async (file: File) => {
      const seq = ++docxTaskSeqRef.current
      invalidateZipCache()
      setDocxFileMeta({ name: file.name, size: file.size })
      setDocxResult(null)
      setDocxError(null)
      setDocxLoading(true)

      if (file.size === 0) {
        setDocxLoading(false)
        setDocxError({ code: "emptyInput" })
        return
      }
      if (file.size > DOC_MARKDOWN_LIMITS.maxDocxBytes) {
        setDocxLoading(false)
        setDocxError({ code: "docxTooLarge" })
        return
      }

      try {
        const buf = await file.arrayBuffer()
        if (seq !== docxTaskSeqRef.current) return
        const bytes = new Uint8Array(buf)
        const res = await convertDocxToMarkdown(bytes, {
          fileName: file.name,
          imageMode: docxImageMode,
          markdownOptions: docxMdOptions,
        })
        if (seq !== docxTaskSeqRef.current) return
        setDocxResult(res)
        setDocxError(null)
      } catch (error) {
        if (seq !== docxTaskSeqRef.current) return
        setDocxResult(null)
        setDocxError(normalizeError(error))
      } finally {
        if (seq === docxTaskSeqRef.current) {
          setDocxLoading(false)
        }
      }
    },
    [docxImageMode, docxMdOptions, invalidateZipCache],
  )

  const handleLoadSampleDocx = useCallback(async () => {
    const seq = ++docxTaskSeqRef.current
    invalidateZipCache()
    setDocxResult(null)
    setDocxError(null)
    setDocxLoading(true)
    setDocxFileMeta({ name: "architecture-review-sample.docx", size: 0 })

    try {
      const sampleBytes = await buildSampleDocxBytes()
      if (seq !== docxTaskSeqRef.current) return
      setDocxFileMeta({ name: "architecture-review-sample.docx", size: sampleBytes.byteLength })
      const res = await convertDocxToMarkdown(sampleBytes, {
        fileName: "architecture-review-sample.docx",
        imageMode: docxImageMode,
        markdownOptions: docxMdOptions,
      })
      if (seq !== docxTaskSeqRef.current) return
      setDocxResult(res)
      setDocxError(null)
    } catch (error) {
      if (seq !== docxTaskSeqRef.current) return
      setDocxResult(null)
      setDocxError(normalizeError(error))
    } finally {
      if (seq === docxTaskSeqRef.current) {
        setDocxLoading(false)
      }
    }
  }, [docxImageMode, docxMdOptions, invalidateZipCache])

  const handleClearDocx = useCallback(() => {
    docxTaskSeqRef.current += 1
    invalidateZipCache()
    setDocxFileMeta(null)
    setDocxResult(null)
    setDocxError(null)
    setDocxLoading(false)
  }, [invalidateZipCache])

  const handleDocxImageModeChange = useCallback(
    (mode: DocxImageMode) => {
      invalidateZipCache()
      setDocxImageMode(mode)
    },
    [invalidateZipCache],
  )

  const updateDocxMdOption = useCallback(
    <K extends keyof Omit<HtmlToMarkdownOptions, "keepImages">>(
      key: K,
      value: Omit<HtmlToMarkdownOptions, "keepImages">[K],
    ) => {
      invalidateZipCache()
      setDocxMdOptions((prev) => ({ ...prev, [key]: value }))
    },
    [invalidateZipCache],
  )

  const handleDownloadDocxMd = useCallback(() => {
    if (!docxResult || !docxMarkdown) return
    downloadBlob(
      new Blob([docxMarkdown], { type: "text/markdown;charset=utf-8" }),
      `${docxResult.baseName}.md`,
    )
  }, [docxMarkdown, docxResult])

  const handleDownloadSingleImage = useCallback((img: ExtractedDocxImage) => {
    downloadBlob(new Blob([img.bytes], { type: img.mimeType }), img.filename)
  }, [])

  const handleDownloadDocxZip = useCallback(async () => {
    if (!docxResult) return
    if (cachedZipBlob) {
      downloadBlob(cachedZipBlob.blob, cachedZipBlob.filename)
      return
    }
    const seq = ++zipTaskSeqRef.current
    zipAbortRef.current?.abort()
    const controller = new AbortController()
    zipAbortRef.current = controller
    setDocxZipBuilding(true)
    setDocxError(null)

    try {
      // For ZIP package, always ensure markdown references relative images when images exist unless user chose remove
      const mdForZip =
        docxImageMode === "relative"
          ? docxMarkdown
          : renderDocxMarkdownForImageMode(
              docxResult.cleanHtml,
              docxResult.images,
              "relative",
              docxMdOptions,
            )
      const zipBytes = await buildDocxMarkdownZip(
        mdForZip,
        docxResult.images,
        docxResult.baseName,
        controller.signal,
      )
      if (seq !== zipTaskSeqRef.current) return
      const blob = new Blob([zipBytes], { type: "application/zip" })
      const filename = `${docxResult.baseName}-markdown-bundle.zip`
      setCachedZipBlob({ blob, filename })
      downloadBlob(blob, filename)
    } catch (error) {
      if (seq !== zipTaskSeqRef.current || controller.signal.aborted) return
      setDocxError(normalizeError(error))
    } finally {
      if (seq === zipTaskSeqRef.current) {
        setDocxZipBuilding(false)
      }
    }
  }, [cachedZipBlob, docxImageMode, docxMarkdown, docxMdOptions, docxResult])

  // ---------------------------------------------------------------------------
  // Tab 2 Handlers (Rich Text / Clipboard HTML)
  // ---------------------------------------------------------------------------
  const handleRichPaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const html = event.clipboardData?.getData("text/html") ?? ""
      const plain = event.clipboardData?.getData("text/plain") ?? ""
      if (html.trim()) {
        event.preventDefault()
        setRichRawHtml(html)
        setRichPasteText(plain || html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 600))
        setRichCaptureBadge(
          t("richCapturedHtmlBadge").replace("{size}", formatBytes(new TextEncoder().encode(html).byteLength)),
        )
      } else if (plain.trim() && richInputMode === "paste") {
        event.preventDefault()
        setRichPasteText(plain)
        const looksHtml = detectIncomingTextKind(plain) === "html"
        setRichRawHtml(looksHtml ? plain : plainTextToHtml(plain))
        setRichCaptureBadge(looksHtml ? null : t("richCapturedPlainBadge"))
      }
    },
    [richInputMode, t],
  )

  const handleRichPasteTextChange = useCallback((value: string) => {
    setRichPasteText(value)
    setRichCaptureBadge(null)
    if (!value.trim()) {
      setRichRawHtml("")
      return
    }
    const looksHtml = detectIncomingTextKind(value) === "html"
    setRichRawHtml(looksHtml ? value : plainTextToHtml(value))
  }, [])

  const handleLoadDirtyHtmlSample = useCallback(() => {
    setRichRawHtml(SAMPLE_DIRTY_RICH_HTML)
    setRichPasteText(t("richSamplePasteSummary"))
    setRichCaptureBadge(
      t("richCapturedHtmlBadge").replace(
        "{size}",
        formatBytes(new TextEncoder().encode(SAMPLE_DIRTY_RICH_HTML).byteLength),
      ),
    )
    setRichError(null)
  }, [t])

  const handleClearRich = useCallback(() => {
    setRichRawHtml("")
    setRichPasteText("")
    setRichCaptureBadge(null)
    setRichError(null)
  }, [])

  const handleDownloadRichMd = useCallback(() => {
    if (!richResult?.markdown) return
    downloadBlob(
      new Blob([richResult.markdown], { type: "text/markdown;charset=utf-8" }),
      "cleaned-document.md",
    )
  }, [richResult])

  // ---------------------------------------------------------------------------
  // Tab 3 Handlers (Markdown -> Word .docx)
  // ---------------------------------------------------------------------------
  const handleMdInputChange = useCallback(
    (value: string) => {
      setMdInput(value)
      setMdError(
        value.length > DOC_MARKDOWN_LIMITS.maxMarkdownChars
          ? { code: "markdownTooLarge" }
          : null,
      )
      invalidateMdDocxResult(true)
    },
    [invalidateMdDocxResult],
  )

  const updateMdOption = useCallback(
    <K extends keyof MarkdownToDocxOptions>(key: K, value: MarkdownToDocxOptions[K]) => {
      setMdOptions((prev) => ({ ...prev, [key]: value }))
      invalidateMdDocxResult(true)
    },
    [invalidateMdDocxResult],
  )

  const handleMdFile = useCallback(
    async (file: File) => {
      const seq = ++mdFileSeqRef.current
      invalidateMdDocxResult(false)
      setMdError(null)
      if (file.size > DOC_MARKDOWN_LIMITS.maxMarkdownChars * 2) {
        setMdError({ code: "markdownTooLarge" })
        return
      }
      try {
        const text = await file.text()
        if (seq !== mdFileSeqRef.current) return
        if (text.length > DOC_MARKDOWN_LIMITS.maxMarkdownChars) {
          setMdError({ code: "markdownTooLarge" })
          return
        }
        setMdInput(text)
      } catch {
        if (seq !== mdFileSeqRef.current) return
        setMdError({ code: "fileReadFailed" })
      }
    },
    [invalidateMdDocxResult],
  )

  const handleMdDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault()
      setMdDragActive(false)
      const file = event.dataTransfer?.files?.[0]
      if (file) void handleMdFile(file)
    },
    [handleMdFile],
  )

  const handleGenerateDocx = useCallback(async () => {
    const seq = ++mdBuildSeqRef.current
    setMdError(null)
    setMdResult(null)
    setMdResultStale(false)
    setMdBuilding(true)

    try {
      const res = await convertMarkdownToDocx(mdInput, mdOptions)
      if (seq !== mdBuildSeqRef.current) return
      setMdResult(res)
      setMdResultStale(false)
      setMdError(null)
    } catch (error) {
      if (seq !== mdBuildSeqRef.current) return
      setMdResult(null)
      setMdError(normalizeError(error))
    } finally {
      if (seq === mdBuildSeqRef.current) {
        setMdBuilding(false)
      }
    }
  }, [mdInput, mdOptions])

  const handleDownloadBuiltDocx = useCallback(() => {
    if (!mdResult) return
    downloadBlob(
      new Blob([mdResult.bytes], {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
      mdResult.filename,
    )
  }, [mdResult])

  const handleClearMd = useCallback(() => {
    mdFileSeqRef.current += 1
    invalidateMdDocxResult(false)
    setMdInput("")
    setMdError(null)
    setMdResultStale(false)
  }, [invalidateMdDocxResult])

  const handleLoadSampleMd = useCallback(() => {
    mdFileSeqRef.current += 1
    invalidateMdDocxResult(false)
    setMdInput(SAMPLE_MARKDOWN_SPEC)
    setMdError(null)
    setMdResultStale(false)
  }, [invalidateMdDocxResult])

  // ---------------------------------------------------------------------------
  // Cross-Tool Incoming Transfer (ALWAYS unwrap transfer.value!)
  // ---------------------------------------------------------------------------
  useIncomingInput((transfer: ToolTransfer) => {
    const seq = ++incomingSeqRef.current
    const payload = transfer.value

    if (typeof Blob !== "undefined" && payload instanceof Blob) {
      const incomingFile =
        payload instanceof File
          ? payload
          : new File([payload], "incoming-document", {
              type: payload.type || "application/octet-stream",
            })
      const lowerName = incomingFile.name.toLowerCase()
      const lowerMime = incomingFile.type.toLowerCase()

      const isWordHint =
        lowerName.endsWith(".docx") ||
        lowerName.endsWith(".doc") ||
        lowerMime.includes("wordprocessingml") ||
        lowerMime === "application/msword"

      if (isWordHint) {
        setActiveTab("docx-to-md")
        setIncomingNotice(t("incomingDocxNotice").replace("{name}", incomingFile.name))
        void handleDocxFile(incomingFile)
        return
      }

      if (lowerName.endsWith(".html") || lowerName.endsWith(".htm") || lowerMime.includes("text/html")) {
        setActiveTab("html-to-md")
        if (incomingFile.size > DOC_MARKDOWN_LIMITS.maxHtmlChars * 2) {
          setRichRawHtml("")
          setRichPasteText("")
          setRichCaptureBadge(null)
          setRichError({ code: "htmlTooLarge" })
          return
        }
        void incomingFile
          .text()
          .then((text) => {
            if (seq !== incomingSeqRef.current) return
            if (text.length > DOC_MARKDOWN_LIMITS.maxHtmlChars) {
              setRichRawHtml("")
              setRichPasteText("")
              setRichCaptureBadge(null)
              setRichError({ code: "htmlTooLarge" })
              return
            }
            setRichInputMode("source")
            setRichRawHtml(text)
            setRichPasteText(text.slice(0, 400))
            setRichCaptureBadge(null)
            setRichError(null)
            setIncomingNotice(t("incomingHtmlNotice"))
          })
          .catch(() => {
            if (seq !== incomingSeqRef.current) return
            setRichError({ code: "fileReadFailed" })
          })
        return
      }

      if (lowerName.endsWith(".md") || lowerName.endsWith(".markdown") || lowerMime.includes("markdown")) {
        setActiveTab("md-to-docx")
        if (incomingFile.size > DOC_MARKDOWN_LIMITS.maxMarkdownChars * 2) {
          invalidateMdDocxResult(false)
          setMdError({ code: "markdownTooLarge" })
          return
        }
        void incomingFile
          .text()
          .then((text) => {
            if (seq !== incomingSeqRef.current) return
            if (text.length > DOC_MARKDOWN_LIMITS.maxMarkdownChars) {
              invalidateMdDocxResult(false)
              setMdError({ code: "markdownTooLarge" })
              return
            }
            handleMdInputChange(text)
            setIncomingNotice(t("incomingMdNotice"))
          })
          .catch(() => {
            if (seq !== incomingSeqRef.current) return
            setMdError({ code: "fileReadFailed" })
          })
        return
      }

      // Sniff raw bytes when extension/MIME is generic (enforce size guard before reading into memory)
      if (incomingFile.size === 0) {
        setActiveTab("docx-to-md")
        setDocxError({ code: "emptyInput" })
        return
      }
      if (incomingFile.size > DOC_MARKDOWN_LIMITS.maxDocxBytes) {
        setActiveTab("docx-to-md")
        setDocxError({ code: "docxTooLarge" })
        return
      }

      void incomingFile
        .arrayBuffer()
        .then((buf) => {
          if (seq !== incomingSeqRef.current) return
          const bytes = new Uint8Array(buf)
          if (isZipMagicBytes(bytes) || isLegacyDocBytes(bytes)) {
            setActiveTab("docx-to-md")
            setIncomingNotice(t("incomingDocxNotice").replace("{name}", incomingFile.name))
            void runDocxConversionFromBytes(bytes, incomingFile.name, bytes.byteLength)
            return
          }
          const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes)
          if (detectIncomingTextKind(text) === "html") {
            setActiveTab("html-to-md")
            if (text.length > DOC_MARKDOWN_LIMITS.maxHtmlChars) {
              setRichRawHtml("")
              setRichPasteText("")
              setRichCaptureBadge(null)
              setRichError({ code: "htmlTooLarge" })
              return
            }
            setRichInputMode("source")
            setRichRawHtml(text)
            setRichPasteText(text.slice(0, 400))
            setRichCaptureBadge(null)
            setRichError(null)
            setIncomingNotice(t("incomingHtmlNotice"))
          } else {
            setActiveTab("md-to-docx")
            if (text.length > DOC_MARKDOWN_LIMITS.maxMarkdownChars) {
              invalidateMdDocxResult(false)
              setMdError({ code: "markdownTooLarge" })
              return
            }
            handleMdInputChange(text)
            setIncomingNotice(t("incomingMdNotice"))
          }
        })
        .catch(() => {
          if (seq !== incomingSeqRef.current) return
          setActiveTab("docx-to-md")
          setDocxError({ code: "fileReadFailed" })
        })
      return
    }

    const text = transferText(payload)
    if (!text || !text.trim()) return

    if (detectIncomingTextKind(text) === "html") {
      setActiveTab("html-to-md")
      setRichInputMode("source")
      setRichRawHtml(text)
      setRichPasteText(text.slice(0, 400))
      setRichCaptureBadge(null)
      setIncomingNotice(t("incomingHtmlNotice"))
    } else {
      setActiveTab("md-to-docx")
      handleMdInputChange(text)
      setIncomingNotice(t("incomingMdNotice"))
    }
  })

  // ---------------------------------------------------------------------------
  // Error Rendering Helper
  // ---------------------------------------------------------------------------
  const renderErrorBanner = (err: ErrorDisplay | null) => {
    if (!err) return null
    const titleKey = `errorTitle_${err.code}` as keyof typeof zhDocMarkdownConverter
    const hintKey = `errorHint_${err.code}` as keyof typeof zhDocMarkdownConverter
    const title = t(titleKey)
    const hint =
      hintKey in zhDocMarkdownConverter ? t(hintKey) : t("errorFallbackHint")
    return (
      <div
        role="alert"
        className="flex items-start gap-3 rounded-2xl border border-md-error/40 bg-[var(--md-sys-color-error-container)] px-4 py-3 text-sm text-[var(--md-sys-color-on-error-container)]"
      >
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="min-w-0 space-y-0.5">
          <p className="font-semibold">{title}</p>
          <p className="text-xs opacity-90">{hint}</p>
        </div>
      </div>
    )
  }

  const docxStatsText = useMemo(() => {
    if (!docxResult) return ""
    const lines = docxMarkdown ? docxMarkdown.split("\n").length : 0
    return t("docxQuickStats")
      .replace("{chars}", String(docxMarkdown.length))
      .replace("{lines}", String(lines))
      .replace("{images}", String(docxResult.images.length))
  }, [docxMarkdown, docxResult, t])

  return (
    <div className="container mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-[var(--md-sys-color-on-surface)] sm:text-3xl">
              {t("title")}
            </h1>
            <Badge
              variant="secondary"
              className="gap-1.5 bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {t("localBadge")}
            </Badge>
          </div>
          <p className="max-w-3xl text-sm text-[var(--md-sys-color-on-surface-variant)]">
            {t("description")}
          </p>
        </div>
      </div>

      {incomingNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-secondary-container)] px-4 py-2.5 text-sm text-[var(--md-sys-color-on-secondary-container)]"
        >
          <span>{incomingNotice}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setIncomingNotice(null)}
            className="h-7 px-2 text-xs"
          >
            ×
          </Button>
        </div>
      )}

      {/* Main 3-Tab Workbench */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as ConverterTab)}
        className="space-y-5"
      >
        <TabsList className="grid h-auto w-full grid-cols-1 gap-1 rounded-2xl bg-[var(--md-sys-color-surface-container)] p-1.5 sm:grid-cols-3">
          <TabsTrigger
            value="docx-to-md"
            className="gap-2 rounded-xl py-2.5 text-xs font-medium data-[state=active]:bg-[var(--md-sys-color-surface)] data-[state=active]:text-[var(--md-sys-color-primary)] sm:text-sm"
          >
            <FileText className="h-4 w-4 shrink-0" />
            <span>{t("tabDocxToMd")}</span>
          </TabsTrigger>
          <TabsTrigger
            value="html-to-md"
            className="gap-2 rounded-xl py-2.5 text-xs font-medium data-[state=active]:bg-[var(--md-sys-color-surface)] data-[state=active]:text-[var(--md-sys-color-primary)] sm:text-sm"
          >
            <ClipboardPaste className="h-4 w-4 shrink-0" />
            <span>{t("tabHtmlToMd")}</span>
          </TabsTrigger>
          <TabsTrigger
            value="md-to-docx"
            className="gap-2 rounded-xl py-2.5 text-xs font-medium data-[state=active]:bg-[var(--md-sys-color-surface)] data-[state=active]:text-[var(--md-sys-color-primary)] sm:text-sm"
          >
            <FileDown className="h-4 w-4 shrink-0" />
            <span>{t("tabMdToDocx")}</span>
          </TabsTrigger>
        </TabsList>

        {/* ================================================================= */}
        {/* TAB 1: Word (.docx) -> Markdown / Semantic HTML + Embedded Images */}
        {/* ================================================================= */}
        <TabsContent value="docx-to-md" className="space-y-5">
          <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
            <CardContent className="space-y-4 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleLoadSampleDocx()}
                    disabled={docxLoading}
                    className="gap-1.5"
                  >
                    <Sparkles className="h-4 w-4" />
                    {t("docxLoadSample")}
                  </Button>
                  {docxFileMeta && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleClearDocx}
                      className="gap-1.5"
                    >
                      <Trash2 className="h-4 w-4" />
                      {t("docxClear")}
                    </Button>
                  )}
                </div>
                {docxStatsText && (
                  <Badge variant="outline" className="font-mono text-xs">
                    {docxStatsText}
                  </Badge>
                )}
              </div>

              <FileDropZone
                onFiles={(files) => {
                  const file = files[0]
                  if (file) void handleDocxFile(file)
                }}
                accept=".docx,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword"
                maxBytes={DOC_MARKDOWN_LIMITS.maxDocxBytes}
                title={t("docxDropTitle")}
                hint={t("docxDropHint")}
                icon={<Upload className="h-6 w-6" />}
              >
                {docxFileMeta
                  ? (browse) => (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--md-sys-color-surface)] p-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
                            {docxLoading ? (
                              <Loader2 className="h-5 w-5 animate-spin" />
                            ) : (
                              <FileText className="h-5 w-5" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                              {t("docxFileMeta")
                                .replace("{name}", docxFileMeta.name)
                                .replace("{size}", formatBytes(docxFileMeta.size))}
                            </p>
                            <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                              {docxLoading ? t("docxConverting") : t("docxDropHint")}
                            </p>
                          </div>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={browse}
                          disabled={docxLoading}
                        >
                          {t("docxReplaceFile")}
                        </Button>
                      </div>
                    )
                  : undefined}
              </FileDropZone>

              {/* Conversion Controls */}
              <div className="grid grid-cols-1 gap-3 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-3.5 sm:grid-cols-2 lg:grid-cols-5">
                <div className="space-y-1.5 sm:col-span-2 lg:col-span-2">
                  <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("docxImageModeLabel")}
                  </Label>
                  <Select
                    value={docxImageMode}
                    onValueChange={(v) => handleDocxImageModeChange(v as DocxImageMode)}
                  >
                    <SelectTrigger aria-label={t("docxImageModeLabel")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="relative">{t("docxImageModeRelative")}</SelectItem>
                      <SelectItem value="base64">{t("docxImageModeBase64")}</SelectItem>
                      <SelectItem value="remove">{t("docxImageModeRemove")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("docxHeadingStyleLabel")}
                  </Label>
                  <Select
                    value={docxMdOptions.headingStyle}
                    onValueChange={(v) => updateDocxMdOption("headingStyle", v as MarkdownHeadingStyle)}
                  >
                    <SelectTrigger aria-label={t("docxHeadingStyleLabel")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="atx">{t("optionHeadingAtx")}</SelectItem>
                      <SelectItem value="setext">{t("optionHeadingSetext")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("docxBulletMarkerLabel")}
                  </Label>
                  <Select
                    value={docxMdOptions.bulletListMarker}
                    onValueChange={(v) => updateDocxMdOption("bulletListMarker", v as MarkdownBulletMarker)}
                  >
                    <SelectTrigger aria-label={t("docxBulletMarkerLabel")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="-">{t("optionBulletDash")}</SelectItem>
                      <SelectItem value="*">{t("optionBulletStar")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-center justify-between gap-2 pt-4 sm:pt-5">
                  <Label htmlFor="docx-keep-links" className="cursor-pointer text-xs">
                    {t("docxKeepLinksLabel")}
                  </Label>
                  <Switch
                    id="docx-keep-links"
                    checked={docxMdOptions.keepLinks}
                    onCheckedChange={(checked) => updateDocxMdOption("keepLinks", checked)}
                  />
                </div>
              </div>

              {renderErrorBanner(docxError)}

              {docxResult &&
                docxImageMode === "base64" &&
                docxResult.totalImageBytes >= DOC_MARKDOWN_LIMITS.largeInlineBase64WarnBytes && (
                  <div
                    role="status"
                    className="flex items-start gap-2.5 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-tertiary-container)] px-4 py-3 text-xs text-[var(--md-sys-color-on-tertiary-container)]"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div className="space-y-0.5">
                      <p className="font-semibold">{t("docxBase64WarnTitle")}</p>
                      <p>
                        {t("docxBase64WarnDesc").replace(
                          "{size}",
                          formatBytes(docxResult.totalImageBytes),
                        )}
                      </p>
                    </div>
                  </div>
                )}
            </CardContent>
          </Card>

          {docxResult ? (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              {/* Left/Main Output Card (2 cols) */}
              <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] lg:col-span-2">
                <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
                  <SegmentedControl
                    value={docxOutputTab}
                    onValueChange={(v) => setDocxOutputTab(v as OutputSubTab)}
                  >
                    <SegmentedControlItem value="markdown">
                      {t("docxOutputTabMd")}
                    </SegmentedControlItem>
                    <SegmentedControlItem value="html">
                      {t("docxOutputTabHtml")}
                    </SegmentedControlItem>
                    <SegmentedControlItem value="preview">
                      {t("docxOutputTabPreview")}
                    </SegmentedControlItem>
                  </SegmentedControl>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        void triggerCopy(
                          docxOutputTab === "html" ? "docx-html" : "docx-md",
                          docxOutputTab === "html" ? docxResult.cleanHtml : docxMarkdown,
                        )
                      }
                      className="gap-1.5"
                    >
                      {copiedKey === (docxOutputTab === "html" ? "docx-html" : "docx-md") ? (
                        <Check className="h-4 w-4" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                      {copiedKey === (docxOutputTab === "html" ? "docx-html" : "docx-md")
                        ? t("docxCopied")
                        : docxOutputTab === "html"
                          ? t("docxCopyHtml")
                          : t("docxCopyMd")}
                    </Button>

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleDownloadDocxMd}
                      className="gap-1.5"
                    >
                      <Download className="h-4 w-4" />
                      {t("docxDownloadMd")}
                    </Button>

                    {docxResult.images.length > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => void handleDownloadDocxZip()}
                        disabled={docxZipBuilding}
                        className="gap-1.5"
                      >
                        {docxZipBuilding ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Archive className="h-4 w-4" />
                        )}
                        {docxZipBuilding ? t("docxBuildingZip") : t("docxDownloadZip")}
                      </Button>
                    )}

                    <SendToMenu
                      value={docxMarkdown}
                      source={t("sendToMdSource")}
                      filename={`${docxResult.baseName}.md`}
                      disabled={!docxMarkdown}
                      compact
                    />
                    <SendToMenu
                      value={docxResult.cleanHtml}
                      source={t("sendToHtmlSource")}
                      filename={`${docxResult.baseName}.html`}
                      disabled={!docxResult.cleanHtml}
                      compact
                    />
                  </div>
                </CardHeader>

                <CardContent className="pt-0">
                  {docxOutputTab === "markdown" && (
                    <Textarea
                      readOnly
                      value={docxMarkdown}
                      aria-label={t("docxOutputTabMd")}
                      className="min-h-[24rem] font-mono text-xs leading-relaxed sm:text-sm"
                    />
                  )}
                  {docxOutputTab === "html" && (
                    <Textarea
                      readOnly
                      value={docxResult.cleanHtml}
                      aria-label={t("docxOutputTabHtml")}
                      className="min-h-[24rem] font-mono text-xs leading-relaxed"
                    />
                  )}
                  {docxOutputTab === "preview" && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        <span className="inline-flex items-center gap-1.5">
                          <Eye className="h-3.5 w-3.5" />
                          {t("docxOutputTabPreview")}
                        </span>
                        <Badge variant="outline" className="gap-1 text-[11px]">
                          <ShieldCheck className="h-3 w-3" />
                          {t("docxPreviewSanitizedBadge")}
                        </Badge>
                      </div>
                      <article
                        className={PREVIEW_ARTICLE_CLASSES}
                        dangerouslySetInnerHTML={{ __html: docxPreviewHtml }}
                      />
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Right Column: Lossless Embedded Images + Mammoth Warnings */}
              <div className="space-y-5">
                <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                  <CardHeader className="flex flex-row items-center justify-between pb-3">
                    <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                      <ImageIcon className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                      {t("docxImagesTitle").replace("{count}", String(docxResult.images.length))}
                    </CardTitle>
                    {docxResult.images.length > 0 && (
                      <Badge variant="secondary" className="font-mono text-[11px]">
                        {t("docxImagesTotalSize").replace(
                          "{size}",
                          formatBytes(docxResult.totalImageBytes),
                        )}
                      </Badge>
                    )}
                  </CardHeader>
                  <CardContent className="space-y-2.5 pt-0">
                    {docxResult.images.length === 0 ? (
                      <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("docxNoImages")}
                      </p>
                    ) : (
                      <div className="max-h-80 space-y-2.5 overflow-y-auto pr-1">
                        {docxResult.images.map((img) => {
                          const previewUrl = imagePreviewUrls.get(img.path)
                          return (
                            <div
                              key={img.id}
                              className="flex items-center gap-3 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] p-2.5"
                            >
                              <div className="flex h-14 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--md-sys-color-surface-container-high)]">
                                {previewUrl ? (
                                  <img
                                    src={previewUrl}
                                    alt={img.alt || img.filename}
                                    className="h-full w-full object-contain"
                                  />
                                ) : (
                                  <ImageIcon className="h-5 w-5 text-[var(--md-sys-color-on-surface-variant)]" />
                                )}
                              </div>
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <p className="truncate font-mono text-xs font-medium text-[var(--md-sys-color-on-surface)]">
                                  {img.path}
                                </p>
                                <p className="text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                                  {img.extension.toUpperCase()} · {formatBytes(img.size)}
                                </p>
                                {!img.previewable && (
                                  <p className="text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                                    {t("docxImageNonRasterHint")}
                                  </p>
                                )}
                              </div>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                onClick={() => handleDownloadSingleImage(img)}
                                aria-label={`${t("docxImageDownload")} ${img.filename}`}
                                title={t("docxImageDownload")}
                                className="h-8 w-8 shrink-0"
                              >
                                <Download className="h-4 w-4" />
                              </Button>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </CardContent>
                </Card>

                <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                  <CardHeader className="pb-2.5">
                    <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                      <AlertTriangle className="h-4 w-4 text-[var(--md-sys-color-on-surface-variant)]" />
                      {t("docxWarningsTitle").replace("{count}", String(docxResult.warnings.length))}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="pt-0">
                    {docxResult.warnings.length === 0 ? (
                      <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("docxWarningsEmpty")}
                      </p>
                    ) : (
                      <ul className="max-h-48 space-y-1.5 overflow-y-auto text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {docxResult.warnings.map((w, idx) => (
                          <li
                            key={`${w.type}-${idx}`}
                            className="rounded-lg bg-[var(--md-sys-color-surface)] px-2.5 py-1.5"
                          >
                            <span className="font-semibold uppercase text-[var(--md-sys-color-primary)]">
                              [{w.type}]
                            </span>{" "}
                            {w.message}
                          </li>
                        ))}
                      </ul>
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>
          ) : (
            !docxLoading &&
            !docxError && (
              <div className="rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-6 py-10 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                {t("docxEmptyResultHint")}
              </div>
            )
          )}
        </TabsContent>

        {/* ================================================================= */}
        {/* TAB 2: Rich Text / Clipboard HTML -> Clean GFM Markdown           */}
        {/* ================================================================= */}
        <TabsContent value="html-to-md" className="space-y-5">
          {/* Options Strip */}
          <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
            <CardContent className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--md-sys-color-on-surface-variant)]">
                  {t("richOptionsTitle")}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleLoadDirtyHtmlSample}
                    className="gap-1.5"
                  >
                    <Sparkles className="h-4 w-4" />
                    {t("richLoadSample")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleClearRich}
                    disabled={!richRawHtml && !richPasteText}
                    className="gap-1.5"
                  >
                    <Trash2 className="h-4 w-4" />
                    {t("richClear")}
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <div className="space-y-1">
                  <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("docxHeadingStyleLabel")}
                  </Label>
                  <Select
                    value={richOptions.headingStyle}
                    onValueChange={(v) =>
                      setRichOptions((prev) => ({ ...prev, headingStyle: v as MarkdownHeadingStyle }))
                    }
                  >
                    <SelectTrigger aria-label={t("docxHeadingStyleLabel")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="atx">{t("optionHeadingAtx")}</SelectItem>
                      <SelectItem value="setext">{t("optionHeadingSetext")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("docxBulletMarkerLabel")}
                  </Label>
                  <Select
                    value={richOptions.bulletListMarker}
                    onValueChange={(v) =>
                      setRichOptions((prev) => ({
                        ...prev,
                        bulletListMarker: v as MarkdownBulletMarker,
                      }))
                    }
                  >
                    <SelectTrigger aria-label={t("docxBulletMarkerLabel")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="-">{t("optionBulletDash")}</SelectItem>
                      <SelectItem value="*">{t("optionBulletStar")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("docxFenceLabel")}
                  </Label>
                  <Select
                    value={richOptions.fence}
                    onValueChange={(v) =>
                      setRichOptions((prev) => ({ ...prev, fence: v as MarkdownCodeFence }))
                    }
                  >
                    <SelectTrigger aria-label={t("docxFenceLabel")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="```">{t("optionFenceBacktick")}</SelectItem>
                      <SelectItem value="~~~">{t("optionFenceTilde")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] px-3 py-2">
                  <Label htmlFor="rich-keep-images" className="cursor-pointer text-xs">
                    {t("optionKeepImages")}
                  </Label>
                  <Switch
                    id="rich-keep-images"
                    checked={richOptions.keepImages}
                    onCheckedChange={(checked) =>
                      setRichOptions((prev) => ({ ...prev, keepImages: checked }))
                    }
                  />
                </div>

                <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] px-3 py-2">
                  <Label htmlFor="rich-keep-links" className="cursor-pointer text-xs">
                    {t("optionKeepLinks")}
                  </Label>
                  <Switch
                    id="rich-keep-links"
                    checked={richOptions.keepLinks}
                    onCheckedChange={(checked) =>
                      setRichOptions((prev) => ({ ...prev, keepLinks: checked }))
                    }
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          {renderErrorBanner(richError)}

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Left: Rich Paste / Raw HTML Source */}
            <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
              <CardHeader className="flex flex-col gap-2.5 pb-3 sm:flex-row sm:items-center sm:justify-between">
                <SegmentedControl
                  value={richInputMode}
                  onValueChange={(v) => setRichInputMode(v as RichInputMode)}
                >
                  <SegmentedControlItem value="paste">
                    <ClipboardPaste className="mr-1.5 inline h-3.5 w-3.5" />
                    {t("richModePaste")}
                  </SegmentedControlItem>
                  <SegmentedControlItem value="source">
                    <Code2 className="mr-1.5 inline h-3.5 w-3.5" />
                    {t("richModeSource")}
                  </SegmentedControlItem>
                </SegmentedControl>

                {richCaptureBadge && (
                  <Badge variant="secondary" className="text-[11px]">
                    {richCaptureBadge}
                  </Badge>
                )}
              </CardHeader>
              <CardContent className="space-y-3 pt-0">
                {richInputMode === "paste" ? (
                  <>
                    <Label htmlFor="rich-paste-input" className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("richPasteLabel")}
                    </Label>
                    <Textarea
                      id="rich-paste-input"
                      data-primary-input={activeTab === "html-to-md" ? "" : undefined}
                      value={richPasteText}
                      onChange={(e) => handleRichPasteTextChange(e.target.value)}
                      onPaste={handleRichPaste}
                      placeholder={t("richPastePlaceholder")}
                      className="min-h-[16rem] text-sm leading-relaxed"
                    />
                    {richResult?.previewHtml && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          <span>{t("richOutputTabPreview")}</span>
                          <Badge variant="outline" className="gap-1 text-[11px]">
                            <ShieldCheck className="h-3 w-3" />
                            {t("docxPreviewSanitizedBadge")}
                          </Badge>
                        </div>
                        <article
                          className={`${PREVIEW_ARTICLE_CLASSES} max-h-60 min-h-24`}
                          dangerouslySetInnerHTML={{ __html: richResult.previewHtml }}
                        />
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <Label htmlFor="rich-source-input" className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("richSourceLabel")}
                    </Label>
                    <Textarea
                      id="rich-source-input"
                      data-primary-input={activeTab === "html-to-md" ? "" : undefined}
                      value={richRawHtml}
                      onChange={(e) => {
                        setRichRawHtml(e.target.value)
                        setRichCaptureBadge(null)
                      }}
                      placeholder={t("richSourcePlaceholder")}
                      className="min-h-[24rem] font-mono text-xs leading-relaxed"
                    />
                  </>
                )}
              </CardContent>
            </Card>

            {/* Right: Clean GFM Markdown & Cleaned HTML */}
            <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
              <CardHeader className="flex flex-col gap-2.5 pb-3 sm:flex-row sm:items-center sm:justify-between">
                <SegmentedControl
                  value={richOutputTab}
                  onValueChange={(v) => setRichOutputTab(v as OutputSubTab)}
                >
                  <SegmentedControlItem value="markdown">
                    {t("richOutputTabMd")}
                  </SegmentedControlItem>
                  <SegmentedControlItem value="html">
                    {t("richOutputTabHtml")}
                  </SegmentedControlItem>
                  <SegmentedControlItem value="preview">
                    {t("richOutputTabPreview")}
                  </SegmentedControlItem>
                </SegmentedControl>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!richResult}
                    onClick={() =>
                      void triggerCopy(
                        richOutputTab === "html" ? "rich-html" : "rich-md",
                        richOutputTab === "html"
                          ? (richResult?.cleanHtml ?? "")
                          : (richResult?.markdown ?? ""),
                      )
                    }
                    className="gap-1.5"
                  >
                    {copiedKey === (richOutputTab === "html" ? "rich-html" : "rich-md") ? (
                      <Check className="h-4 w-4" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                    {copiedKey === (richOutputTab === "html" ? "rich-html" : "rich-md")
                      ? t("docxCopied")
                      : richOutputTab === "html"
                        ? t("docxCopyHtml")
                        : t("docxCopyMd")}
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!richResult?.markdown}
                    onClick={handleDownloadRichMd}
                    className="gap-1.5"
                  >
                    <Download className="h-4 w-4" />
                    {t("richDownloadMd")}
                  </Button>

                  <SendToMenu
                    value={richResult?.markdown ?? ""}
                    source={t("sendToRichMdSource")}
                    filename="cleaned-document.md"
                    disabled={!richResult?.markdown}
                    compact
                  />
                  <SendToMenu
                    value={richResult?.cleanHtml ?? ""}
                    source={t("sendToRichHtmlSource")}
                    filename="cleaned-document.html"
                    disabled={!richResult?.cleanHtml}
                    compact
                  />
                </div>
              </CardHeader>

              <CardContent className="space-y-3 pt-0">
                {richResult ? (
                  <>
                    <div className="rounded-xl bg-[var(--md-sys-color-surface)] px-3 py-2 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("richStrippedSummary")
                        .replace("{rawSize}", formatBytes(richResult.rawBytes))
                        .replace("{cleanSize}", formatBytes(richResult.cleanBytes))
                        .replace("{scripts}", String(richResult.strippedStats.removedScriptsOrActive))
                        .replace("{attrs}", String(richResult.strippedStats.removedStylesOrAttrs))}
                    </div>

                    {richOutputTab === "markdown" && (
                      <Textarea
                        readOnly
                        value={richResult.markdown}
                        aria-label={t("richOutputTabMd")}
                        className="min-h-[22rem] font-mono text-xs leading-relaxed sm:text-sm"
                      />
                    )}
                    {richOutputTab === "html" && (
                      <Textarea
                        readOnly
                        value={richResult.cleanHtml}
                        aria-label={t("richOutputTabHtml")}
                        className="min-h-[22rem] font-mono text-xs leading-relaxed"
                      />
                    )}
                    {richOutputTab === "preview" && (
                      <article
                        className={PREVIEW_ARTICLE_CLASSES}
                        dangerouslySetInnerHTML={{ __html: richResult.previewHtml }}
                      />
                    )}
                  </>
                ) : (
                  <div className="rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] px-6 py-16 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                    {t("richEmptyHint")}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* ================================================================= */}
        {/* TAB 3: Markdown -> Formatted Word (.docx)                         */}
        {/* ================================================================= */}
        <TabsContent value="md-to-docx" className="space-y-5">
          {/* Layout & Metadata Options */}
          <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
            <CardContent className="space-y-4 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--md-sys-color-on-surface-variant)]">
                  {t("mdOptionsTitle")}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={mdFileInputRef}
                    type="file"
                    accept=".md,.markdown,.txt,text/markdown,text/plain"
                    className="hidden"
                    onChange={(e) => {
                      const file = takeInputFiles(e)[0]
                      if (file) void handleMdFile(file)
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => mdFileInputRef.current?.click()}
                    className="gap-1.5"
                  >
                    <FileUp className="h-4 w-4" />
                    {t("mdImportFile")}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleLoadSampleMd}
                    className="gap-1.5"
                  >
                    <Sparkles className="h-4 w-4" />
                    {t("mdLoadSample")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleClearMd}
                    disabled={!mdInput && !mdResult}
                    className="gap-1.5"
                  >
                    <Trash2 className="h-4 w-4" />
                    {t("mdClear")}
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1">
                  <Label htmlFor="md-doc-title" className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("mdDocTitleLabel")}
                  </Label>
                  <Input
                    id="md-doc-title"
                    value={mdOptions.title}
                    onChange={(e) => updateMdOption("title", e.target.value)}
                    placeholder={t("mdDocTitlePlaceholder")}
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="md-doc-author" className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("mdDocAuthorLabel")}
                  </Label>
                  <Input
                    id="md-doc-author"
                    value={mdOptions.author}
                    onChange={(e) => updateMdOption("author", e.target.value)}
                    placeholder={t("mdDocAuthorPlaceholder")}
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("mdFontPresetLabel")}
                  </Label>
                  <Select
                    value={mdOptions.fontPreset}
                    onValueChange={(v) => updateMdOption("fontPreset", v as DocxFontPreset)}
                  >
                    <SelectTrigger aria-label={t("mdFontPresetLabel")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="cjk-sans">{t("mdFontCjkSans")}</SelectItem>
                      <SelectItem value="cjk-serif">{t("mdFontCjkSerif")}</SelectItem>
                      <SelectItem value="latin-clean">{t("mdFontLatinClean")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("mdFontSizeLabel").replace("{pt}", String(mdOptions.baseFontSizePt))}
                  </Label>
                  <Select
                    value={String(mdOptions.baseFontSizePt)}
                    onValueChange={(v) => updateMdOption("baseFontSizePt", Number(v))}
                  >
                    <SelectTrigger aria-label={t("mdFontSizeLabel").replace("{pt}", String(mdOptions.baseFontSizePt))}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="10">10 pt</SelectItem>
                      <SelectItem value="11">11 pt</SelectItem>
                      <SelectItem value="12">12 pt</SelectItem>
                      <SelectItem value="14">14 pt</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] px-3.5 py-2.5">
                <div className="flex items-center gap-2.5">
                  <Switch
                    id="md-page-numbers"
                    checked={mdOptions.includePageNumbers}
                    onCheckedChange={(checked) => updateMdOption("includePageNumbers", checked)}
                  />
                  <Label htmlFor="md-page-numbers" className="cursor-pointer text-xs">
                    {t("mdIncludePageNumbersLabel")}
                  </Label>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    onClick={() => void handleGenerateDocx()}
                    disabled={
                      mdBuilding ||
                      !mdInput.trim() ||
                      mdInput.length > DOC_MARKDOWN_LIMITS.maxMarkdownChars
                    }
                    className="gap-1.5"
                  >
                    {mdBuilding ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <FileDown className="h-4 w-4" />
                    )}
                    {mdBuilding ? t("mdGeneratingDocx") : t("mdGenerateDocx")}
                  </Button>

                  {mdResult && (
                    <>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={handleDownloadBuiltDocx}
                        className="gap-1.5"
                      >
                        <Download className="h-4 w-4" />
                        {t("mdDownloadDocx").replace("{filename}", mdResult.filename)}
                      </Button>

                      {mdDocxTransferFile && (
                        <SendToMenu
                          value={mdDocxTransferFile}
                          source={t("sendToDocxSource")}
                          filename={mdResult.filename}
                          compact
                        />
                      )}
                    </>
                  )}
                </div>
              </div>

              {mdResult && (
                <div
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--md-sys-color-secondary-container)] px-3.5 py-2 text-xs text-[var(--md-sys-color-on-secondary-container)]"
                >
                  <span>
                    {t("mdDocxReadySummary")
                      .replace("{filename}", mdResult.filename)
                      .replace("{size}", formatBytes(mdResult.stats.byteLength))
                      .replace("{headings}", String(mdResult.stats.headings))
                      .replace("{tables}", String(mdResult.stats.tables))
                      .replace("{lists}", String(mdResult.stats.listItems))}
                  </span>
                </div>
              )}

              {mdResultStale && !mdResult && (
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-xl bg-[var(--md-sys-color-tertiary-container)] px-3.5 py-2 text-xs text-[var(--md-sys-color-on-tertiary-container)]"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{t("mdStaleNotice")}</span>
                </div>
              )}

              {renderErrorBanner(mdError)}
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Left: Markdown Source Input (supports drag & drop .md) */}
            <Card
              className={`border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] transition-colors ${
                mdDragActive ? "ring-2 ring-[var(--md-sys-color-primary)]" : ""
              }`}
              onDragOver={(e) => {
                e.preventDefault()
                setMdDragActive(true)
              }}
              onDragLeave={() => setMdDragActive(false)}
              onDrop={handleMdDrop}
            >
              <CardHeader className="flex flex-row items-center justify-between pb-2.5">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                  <FileCode2 className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                  {t("mdInputLabel")}
                </CardTitle>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                    {t("mdCharLimitHint")
                      .replace("{used}", formatBytes(new TextEncoder().encode(mdInput).byteLength))
                      .replace("{max}", "2 MB")}
                  </span>
                  <SendToMenu
                    value={mdInput}
                    source={t("sendToMdInputSource")}
                    filename="document.md"
                    disabled={!mdInput.trim()}
                    compact
                  />
                </div>
              </CardHeader>
              <CardContent className="space-y-2 pt-0">
                <Textarea
                  id="md-to-docx-input"
                  data-primary-input={activeTab === "md-to-docx" ? "" : undefined}
                  value={mdInput}
                  onChange={(e) => handleMdInputChange(e.target.value)}
                  placeholder={t("mdInputPlaceholder")}
                  className="min-h-[26rem] font-mono text-xs leading-relaxed sm:text-sm"
                />
                <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  {t("mdDropHint")}
                </p>
              </CardContent>
            </Card>

            {/* Right: Live Safe Markdown Preview */}
            <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
              <CardHeader className="flex flex-row items-center justify-between pb-2.5">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                  <Eye className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                  {t("mdPreviewTitle")}
                </CardTitle>
                <Badge variant="outline" className="gap-1 text-[11px]">
                  <ShieldCheck className="h-3 w-3" />
                  {t("docxPreviewSanitizedBadge")}
                </Badge>
              </CardHeader>
              <CardContent className="pt-0">
                {mdPreviewHtml ? (
                  <article
                    className={`${PREVIEW_ARTICLE_CLASSES} min-h-[26rem]`}
                    dangerouslySetInnerHTML={{ __html: mdPreviewHtml }}
                  />
                ) : (
                  <div className="flex min-h-[26rem] items-center justify-center rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] px-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                    {t("mdPreviewEmpty")}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
