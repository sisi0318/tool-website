"use client"

import "katex/dist/katex.min.css"
import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTheme } from "next-themes"
import {
  AlertCircle,
  Check,
  ClipboardPaste,
  Code2,
  Copy,
  Download,
  FileCode2,
  GitBranch,
  ImageDown,
  Loader2,
  Maximize2,
  RotateCcw,
  ShieldCheck,
  Sigma,
  Trash2,
  Upload,
  ZoomIn,
  ZoomOut,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useObjectUrl } from "@/hooks/use-object-url"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import { transferText } from "@/lib/tool-transfer"
import { zhMermaidLatexStudio } from "@/lib/translations/zh-namespaces/mermaidLatexStudio"
import {
  buildLatexStandaloneSvg,
  formatByteSize,
  getUtf8ByteLength,
  insertTextAtCursor,
  LATEX_SAMPLES,
  LATEX_SNIPPETS,
  MERMAID_LATEX_LIMITS,
  MERMAID_SAMPLES,
  MermaidLatexError,
  renderLatexSafe,
  resolveIncomingInput,
  resolveMermaidTheme,
  validateMermaidInput,
  wrapLatexSource,
  type CanvasBgMode,
  type LatexRenderResult,
  type LatexSampleId,
  type LatexWrapMode,
  type MermaidLatexErrorCode,
  type MermaidSampleId,
  type MermaidThemeChoice,
  type PngExportBg,
  type PngScale,
  type StudioMode,
} from "@/lib/mermaid-latex-tools"
import {
  rasterizeLatexToPngFile,
  rasterizeSvgToPngFile,
  renderMermaidDiagram,
  type MermaidRenderResult,
  type PngExportResult,
} from "@/lib/mermaid-latex-client"

const SURFACE_CARD =
  "rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)]"

const CHECKER_STYLE: React.CSSProperties = {
  backgroundColor: "var(--md-sys-color-surface-container-lowest)",
  backgroundImage:
    "conic-gradient(color-mix(in srgb, var(--md-sys-color-outline) 18%, transparent) 25%, transparent 0 50%, color-mix(in srgb, var(--md-sys-color-outline) 18%, transparent) 0 75%, transparent 0)",
  backgroundSize: "20px 20px",
}

const MERMAID_SAMPLE_ORDER: MermaidSampleId[] = [
  "flowchart",
  "sequence",
  "class",
  "state",
  "er",
  "gantt",
]

const LATEX_SAMPLE_ORDER: LatexSampleId[] = [
  "euler",
  "maxwell",
  "matrix",
  "bayes",
  "piecewise",
  "crossEntropy",
]

const MERMAID_THEMES: MermaidThemeChoice[] = ["auto", "default", "dark", "forest", "neutral"]
const PNG_SCALES: PngScale[] = [2, 3, 4]
const PNG_BGS: PngExportBg[] = ["transparent", "light", "dark"]
const CANVAS_BGS: CanvasBgMode[] = ["checker", "light", "dark"]
const LATEX_WRAPS: LatexWrapMode[] = ["raw", "inline", "block"]

function previewCanvasStyle(bg: CanvasBgMode): React.CSSProperties {
  if (bg === "light") return { backgroundColor: "#ffffff", color: "#111827" }
  if (bg === "dark") return { backgroundColor: "#141815", color: "#f1f5f9" }
  return CHECKER_STYLE
}

function readBlobText(blob: Blob): Promise<string> {
  if (typeof blob.text === "function") {
    return blob.text()
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ""))
    reader.onerror = () => reject(new Error("Failed to read file"))
    reader.readAsText(blob)
  })
}

function triggerDownloadFile(file: File): void {
  const url = URL.createObjectURL(file)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = file.name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function triggerDownloadText(content: string, filename: string, mime: string): void {
  const file = new File([content], filename, { type: mime })
  triggerDownloadFile(file)
}

interface RenderErrorState {
  code: MermaidLatexErrorCode
  detail: string
}

export default function MermaidLatexStudioPage() {
  const tRaw = useTranslations("mermaidLatexStudio", zhMermaidLatexStudio)
  const t = useCallback(
    (key: string, params?: Record<string, string | number>) => {
      let text = tRaw(key)
      if (params) {
        for (const [k, v] of Object.entries(params)) {
          text = text.replaceAll(`{${k}}`, String(v))
        }
      }
      return text
    },
    [tRaw],
  )
  const { toast } = useToast()
  const { resolvedTheme } = useTheme()
  const isSiteDark = resolvedTheme === "dark"

  // Studio active mode
  const [mode, setMode] = useState<StudioMode>("mermaid")
  const modeRef = useRef<StudioMode>("mermaid")
  useEffect(() => {
    modeRef.current = mode
  }, [mode])

  // Mermaid state
  const [mermaidSource, setMermaidSource] = useState<string>(MERMAID_SAMPLES.flowchart.code)
  const [mermaidThemeChoice, setMermaidThemeChoice] = useState<MermaidThemeChoice>("auto")
  const [mermaidBg, setMermaidBg] = useState<CanvasBgMode>("checker")
  const [mermaidZoom, setMermaidZoom] = useState<number>(100)
  const [mermaidRendering, setMermaidRendering] = useState<boolean>(false)
  const [mermaidResult, setMermaidResult] = useState<MermaidRenderResult | null>(null)
  const [mermaidError, setMermaidError] = useState<RenderErrorState | null>(null)

  // Mermaid PNG export state
  const [mermaidPngScale, setMermaidPngScale] = useState<PngScale>(2)
  const [mermaidPngBg, setMermaidPngBg] = useState<PngExportBg>("transparent")
  const [mermaidExportingPng, setMermaidExportingPng] = useState<boolean>(false)
  const [mermaidPngResult, setMermaidPngResult] = useState<PngExportResult | null>(null)
  const [mermaidPngError, setMermaidPngError] = useState<RenderErrorState | null>(null)

  // LaTeX state
  const [latexSource, setLatexSource] = useState<string>(LATEX_SAMPLES.maxwell.code)
  const [latexDisplayMode, setLatexDisplayMode] = useState<boolean>(true)
  const [latexFontScale, setLatexFontScale] = useState<number>(130)
  const [latexBg, setLatexBg] = useState<CanvasBgMode>("checker")
  const [latexWrap, setLatexWrap] = useState<LatexWrapMode>("block")

  // LaTeX PNG export state
  const [latexPngScale, setLatexPngScale] = useState<PngScale>(3)
  const [latexPngBg, setLatexPngBg] = useState<PngExportBg>("transparent")
  const [latexExportingPng, setLatexExportingPng] = useState<boolean>(false)
  const [latexPngResult, setLatexPngResult] = useState<PngExportResult | null>(null)
  const [latexPngError, setLatexPngError] = useState<RenderErrorState | null>(null)

  // Copy feedback
  const [copiedId, setCopiedId] = useState<string | null>(null)

  // Refs for DOM & race-condition isolation
  const mermaidFileInputRef = useRef<HTMLInputElement>(null)
  const latexFileInputRef = useRef<HTMLInputElement>(null)
  const mermaidPreviewViewportRef = useRef<HTMLDivElement>(null)
  const latexTextareaRef = useRef<HTMLTextAreaElement>(null)
  const latexPreviewContentRef = useRef<HTMLDivElement>(null)

  const mermaidRenderSeqRef = useRef(0)
  const mermaidRenderAbortRef = useRef<AbortController | null>(null)
  const mermaidExportSeqRef = useRef(0)
  const mermaidExportAbortRef = useRef<AbortController | null>(null)
  const latexExportSeqRef = useRef(0)
  const latexExportAbortRef = useRef<AbortController | null>(null)
  const inputReadSeqRef = useRef(0)

  const mermaidPngUrl = useObjectUrl(mermaidPngResult?.file ?? null)
  const latexPngUrl = useObjectUrl(latexPngResult?.file ?? null)

  const resolvedMermaidTheme = useMemo(
    () => resolveMermaidTheme(mermaidThemeChoice, isSiteDark),
    [mermaidThemeChoice, isSiteDark],
  )

  const mermaidBytes = useMemo(() => getUtf8ByteLength(mermaidSource), [mermaidSource])
  const latexBytes = useMemo(() => getUtf8ByteLength(latexSource), [latexSource])

  // Synchronous, safe KaTeX evaluation (never stale, enforced trust:false / maxSize:100 / maxExpand:500)
  const latexOutcome = useMemo<{
    result: LatexRenderResult | null
    error: RenderErrorState | null
  }>(() => {
    if (!latexSource.trim()) {
      return { result: null, error: null }
    }
    try {
      const result = renderLatexSafe(latexSource, { displayMode: latexDisplayMode })
      return { result, error: null }
    } catch (cause) {
      if (cause instanceof MermaidLatexError) {
        return { result: null, error: { code: cause.code, detail: cause.detail } }
      }
      return {
        result: null,
        error: {
          code: "latexParseFailed",
          detail: cause instanceof Error ? cause.message : String(cause),
        },
      }
    }
  }, [latexSource, latexDisplayMode])

  const latexResult = latexOutcome.result
  const latexError = latexOutcome.error

  // Cleanup all active async operations on unmount
  useEffect(() => {
    const mRenderSeq = mermaidRenderSeqRef
    const mExportSeq = mermaidExportSeqRef
    const lExportSeq = latexExportSeqRef
    const readSeq = inputReadSeqRef
    return () => {
      mRenderSeq.current += 1
      mExportSeq.current += 1
      lExportSeq.current += 1
      readSeq.current += 1
      mermaidRenderAbortRef.current?.abort()
      mermaidExportAbortRef.current?.abort()
      latexExportAbortRef.current?.abort()
    }
  }, [])

  const invalidateMermaidPng = useCallback(() => {
    mermaidExportSeqRef.current += 1
    mermaidExportAbortRef.current?.abort()
    mermaidExportAbortRef.current = null
    setMermaidExportingPng(false)
    setMermaidPngResult(null)
    setMermaidPngError(null)
  }, [])

  const invalidateLatexPng = useCallback(() => {
    latexExportSeqRef.current += 1
    latexExportAbortRef.current?.abort()
    latexExportAbortRef.current = null
    setLatexExportingPng(false)
    setLatexPngResult(null)
    setLatexPngError(null)
  }, [])

  const applyMermaidSource = useCallback(
    (next: string) => {
      mermaidRenderSeqRef.current += 1
      mermaidRenderAbortRef.current?.abort()
      mermaidRenderAbortRef.current = null
      setMermaidResult(null)
      setMermaidError(null)
      invalidateMermaidPng()
      setMermaidSource(next)
    },
    [invalidateMermaidPng],
  )

  const applyMermaidTheme = useCallback(
    (next: MermaidThemeChoice) => {
      mermaidRenderSeqRef.current += 1
      mermaidRenderAbortRef.current?.abort()
      mermaidRenderAbortRef.current = null
      setMermaidResult(null)
      setMermaidError(null)
      invalidateMermaidPng()
      setMermaidThemeChoice(next)
    },
    [invalidateMermaidPng],
  )

  const applyLatexSource = useCallback(
    (next: string) => {
      invalidateLatexPng()
      setLatexSource(next)
    },
    [invalidateLatexPng],
  )

  // Live debounced Mermaid rendering with strict seq + AbortController isolation
  useEffect(() => {
    const seq = ++mermaidRenderSeqRef.current
    mermaidRenderAbortRef.current?.abort()
    const controller = new AbortController()
    mermaidRenderAbortRef.current = controller

    setMermaidResult(null)
    setMermaidError(null)
    invalidateMermaidPng()

    if (!mermaidSource.trim()) {
      setMermaidRendering(false)
      return
    }

    // Immediate budget validation before scheduling async render
    try {
      validateMermaidInput(mermaidSource)
    } catch (cause) {
      setMermaidRendering(false)
      if (cause instanceof MermaidLatexError) {
        setMermaidError({ code: cause.code, detail: cause.detail })
      } else {
        setMermaidError({ code: "mermaidRenderFailed", detail: String(cause) })
      }
      return
    }

    setMermaidRendering(true)
    const timer = setTimeout(() => {
      void renderMermaidDiagram(mermaidSource, {
        theme: resolvedMermaidTheme,
        signal: controller.signal,
      })
        .then((res) => {
          if (seq !== mermaidRenderSeqRef.current || controller.signal.aborted) return
          setMermaidResult(res)
          setMermaidError(null)
        })
        .catch((cause) => {
          if (seq !== mermaidRenderSeqRef.current || controller.signal.aborted) return
          if (cause instanceof MermaidLatexError) {
            if (cause.code === "cancelled") return
            setMermaidError({ code: cause.code, detail: cause.detail })
          } else {
            setMermaidError({
              code: "mermaidRenderFailed",
              detail: cause instanceof Error ? cause.message : String(cause),
            })
          }
          setMermaidResult(null)
        })
        .finally(() => {
          if (seq === mermaidRenderSeqRef.current) {
            setMermaidRendering(false)
          }
        })
    }, 160)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [mermaidSource, resolvedMermaidTheme, invalidateMermaidPng])

  // Incoming transfer handler (correctly unwraps transfer.value and auto-routes Mermaid/LaTeX)
  const applyIncomingText = useCallback(
    (rawText: string, notifyTransfer: boolean) => {
      const resolved = resolveIncomingInput(rawText, modeRef.current)
      if (!resolved.content) return
      if (resolved.mode === "mermaid") {
        setMode("mermaid")
        applyMermaidSource(resolved.content)
        if (notifyTransfer) {
          toast({
            title: t("transferReceivedMermaid"),
            description: resolved.unwrapped ? t("unwrappedNotice") : undefined,
          })
        }
      } else {
        setMode("latex")
        if (typeof resolved.displayMode === "boolean") {
          setLatexDisplayMode(resolved.displayMode)
        }
        applyLatexSource(resolved.content)
        if (notifyTransfer) {
          toast({
            title: t("transferReceivedLatex"),
            description: resolved.unwrapped ? t("unwrappedNotice") : undefined,
          })
        }
      }
    },
    [applyLatexSource, applyMermaidSource, t, toast],
  )

  useIncomingInput((transfer) => {
    const val = transfer.value
    if (val instanceof Blob) {
      if (val.size > MERMAID_LATEX_LIMITS.mermaidMaxBytes * 2) {
        toast({ title: t("errorTitle_mermaidTooLarge"), variant: "destructive" })
        return
      }
      const readSeq = ++inputReadSeqRef.current
      void readBlobText(val)
        .then((text) => {
          if (readSeq !== inputReadSeqRef.current) return
          applyIncomingText(text, true)
        })
        .catch(() => {
          if (readSeq !== inputReadSeqRef.current) return
          toast({ title: t("errorTitle_fileReadFailed"), variant: "destructive" })
        })
      return
    }
    const text = transferText(val)
    if (text) {
      applyIncomingText(text, true)
    }
  })

  // Copy helper with timed checkmark feedback
  const handleCopy = useCallback(
    async (id: string, text: string) => {
      if (!text) return
      const ok = await copyTextToClipboard(text)
      if (ok) {
        setCopiedId(id)
        toast({ title: t("copied") })
        setTimeout(() => {
          setCopiedId((curr) => (curr === id ? null : curr))
        }, 1600)
      } else {
        toast({ title: t("copyFailed"), variant: "destructive" })
      }
    },
    [t, toast],
  )

  // File upload handler (guarded by inputReadSeqRef)
  const handleFileChange = useCallback(
    (targetMode: StudioMode, event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0]
      event.target.value = ""
      if (!file) return
      const maxBytes =
        targetMode === "mermaid"
          ? MERMAID_LATEX_LIMITS.mermaidMaxBytes
          : MERMAID_LATEX_LIMITS.latexMaxBytes
      if (file.size > maxBytes * 2) {
        toast({
          title: t(
            targetMode === "mermaid" ? "errorTitle_mermaidTooLarge" : "errorTitle_latexTooLarge",
          ),
          variant: "destructive",
        })
        return
      }
      const readSeq = ++inputReadSeqRef.current
      void readBlobText(file)
        .then((text) => {
          if (readSeq !== inputReadSeqRef.current) return
          const resolved = resolveIncomingInput(text, targetMode)
          if (targetMode === "mermaid") {
            applyMermaidSource(resolved.unwrapped ? resolved.content : text)
          } else {
            if (typeof resolved.displayMode === "boolean") {
              setLatexDisplayMode(resolved.displayMode)
            }
            applyLatexSource(resolved.unwrapped ? resolved.content : text)
          }
        })
        .catch(() => {
          if (readSeq !== inputReadSeqRef.current) return
          toast({ title: t("errorTitle_fileReadFailed"), variant: "destructive" })
        })
    },
    [applyLatexSource, applyMermaidSource, t, toast],
  )

  // Clipboard paste handler (splits clipboard read error from parsing/validation)
  const handlePaste = useCallback(
    async (targetMode: StudioMode) => {
      const readSeq = ++inputReadSeqRef.current
      let clipText = ""
      try {
        clipText = await navigator.clipboard.readText()
      } catch {
        if (readSeq !== inputReadSeqRef.current) return
        toast({ title: t("pasteFailed"), variant: "destructive" })
        return
      }
      if (readSeq !== inputReadSeqRef.current || !clipText) return
      const resolved = resolveIncomingInput(clipText, targetMode)
      if (resolved.unwrapped && resolved.mode !== targetMode) {
        applyIncomingText(clipText, true)
        return
      }
      if (targetMode === "mermaid") {
        applyMermaidSource(resolved.unwrapped ? resolved.content : clipText)
      } else {
        if (typeof resolved.displayMode === "boolean") {
          setLatexDisplayMode(resolved.displayMode)
        }
        applyLatexSource(resolved.unwrapped ? resolved.content : clipText)
      }
    },
    [applyIncomingText, applyLatexSource, applyMermaidSource, t, toast],
  )

  // Mermaid zoom fit
  const handleMermaidZoomFit = useCallback(() => {
    const viewport = mermaidPreviewViewportRef.current
    if (!viewport || !mermaidResult) {
      setMermaidZoom(100)
      return
    }
    const availW = Math.max(160, viewport.clientWidth - 40)
    const availH = Math.max(160, viewport.clientHeight - 40)
    const ratio = Math.min(availW / mermaidResult.width, availH / mermaidResult.height, 2)
    const pct = Math.max(25, Math.min(200, Math.round(ratio * 100)))
    setMermaidZoom(pct)
  }, [mermaidResult])

  // Mermaid PNG export
  const handleExportMermaidPng = useCallback(async () => {
    if (!mermaidResult) return
    const seq = ++mermaidExportSeqRef.current
    mermaidExportAbortRef.current?.abort()
    const controller = new AbortController()
    mermaidExportAbortRef.current = controller

    setMermaidExportingPng(true)
    setMermaidPngError(null)
    setMermaidPngResult(null)

    try {
      const exported = await rasterizeSvgToPngFile(mermaidResult.svg, {
        scale: mermaidPngScale,
        bg: mermaidPngBg,
        filenameBase: `mermaid-${mermaidResult.diagramType}`,
        width: mermaidResult.width,
        height: mermaidResult.height,
        signal: controller.signal,
      })
      if (seq !== mermaidExportSeqRef.current || controller.signal.aborted) return
      setMermaidPngResult(exported)
      triggerDownloadFile(exported.file)
      toast({ title: t("downloaded", { filename: exported.file.name }) })
    } catch (cause) {
      if (seq !== mermaidExportSeqRef.current || controller.signal.aborted) return
      if (cause instanceof MermaidLatexError) {
        if (cause.code === "cancelled") return
        setMermaidPngError({ code: cause.code, detail: cause.detail })
      } else {
        setMermaidPngError({
          code: "rasterFailed",
          detail: cause instanceof Error ? cause.message : String(cause),
        })
      }
    } finally {
      if (seq === mermaidExportSeqRef.current) {
        setMermaidExportingPng(false)
      }
    }
  }, [mermaidResult, mermaidPngScale, mermaidPngBg, t, toast])

  // LaTeX quick snippet insertion at cursor
  const handleInsertLatexSnippet = useCallback(
    (snippet: string) => {
      const el = latexTextareaRef.current
      const start = el ? el.selectionStart : latexSource.length
      const end = el ? el.selectionEnd : latexSource.length
      const { value, cursor } = insertTextAtCursor(latexSource, snippet, start, end)
      applyLatexSource(value)
      if (el) {
        requestAnimationFrame(() => {
          el.focus()
          el.setSelectionRange(cursor, cursor)
        })
      }
    },
    [applyLatexSource, latexSource],
  )

  // Measure rendered KaTeX dimensions (safe fallback in headless/jsdom)
  const measureLatexBox = useCallback(() => {
    const node = latexPreviewContentRef.current
    if (node) {
      const rect = node.getBoundingClientRect()
      if (rect.width > 10 && rect.height > 10) {
        return {
          width: Math.ceil(rect.width),
          height: Math.ceil(rect.height),
        }
      }
    }
    const fontSizePx = Math.round((16 * latexFontScale) / 100)
    const lines = Math.max(1, latexSource.split(/\r?\n/).length)
    return {
      width: Math.min(900, Math.max(220, Math.round(latexSource.length * fontSizePx * 0.42))),
      height: Math.max(64, Math.round(lines * fontSizePx * 2.4)),
    }
  }, [latexFontScale, latexSource])

  // Standalone LaTeX SVG (computed on demand / memoized for SendToMenu & download)
  const latexStandaloneSvg = useMemo(() => {
    if (!latexResult) return ""
    const fontSizePx = Math.round((16 * latexFontScale) / 100)
    try {
      const lines = Math.max(1, latexSource.split(/\r?\n/).length)
      const estW = Math.min(900, Math.max(220, Math.round(latexSource.length * fontSizePx * 0.42)))
      const estH = Math.max(64, Math.round(lines * fontSizePx * 2.4))
      return buildLatexStandaloneSvg(latexResult.mathml, {
        width: estW,
        height: estH,
        fontSizePx,
        bg: latexPngBg,
      }).svg
    } catch {
      return ""
    }
  }, [latexResult, latexFontScale, latexSource, latexPngBg])

  const handleDownloadLatexSvg = useCallback(() => {
    if (!latexResult) return
    const fontSizePx = Math.round((16 * latexFontScale) / 100)
    const box = measureLatexBox()
    const built = buildLatexStandaloneSvg(latexResult.mathml, {
      width: box.width,
      height: box.height,
      fontSizePx,
      bg: latexPngBg,
    })
    triggerDownloadText(built.svg, "latex-formula.svg", "image/svg+xml;charset=utf-8")
    toast({ title: t("downloaded", { filename: "latex-formula.svg" }) })
  }, [latexResult, latexFontScale, latexPngBg, measureLatexBox, t, toast])

  // LaTeX PNG export
  const handleExportLatexPng = useCallback(async () => {
    if (!latexResult) return
    const seq = ++latexExportSeqRef.current
    latexExportAbortRef.current?.abort()
    const controller = new AbortController()
    latexExportAbortRef.current = controller

    setLatexExportingPng(true)
    setLatexPngError(null)
    setLatexPngResult(null)

    const fontSizePx = Math.round((16 * latexFontScale) / 100)
    const box = measureLatexBox()

    try {
      const exported = await rasterizeLatexToPngFile(latexResult.mathml, latexSource, {
        scale: latexPngScale,
        bg: latexPngBg,
        fontSizePx,
        measuredWidth: box.width,
        measuredHeight: box.height,
        signal: controller.signal,
      })
      if (seq !== latexExportSeqRef.current || controller.signal.aborted) return
      setLatexPngResult(exported)
      triggerDownloadFile(exported.file)
      toast({ title: t("downloaded", { filename: exported.file.name }) })
    } catch (cause) {
      if (seq !== latexExportSeqRef.current || controller.signal.aborted) return
      if (cause instanceof MermaidLatexError) {
        if (cause.code === "cancelled") return
        setLatexPngError({ code: cause.code, detail: cause.detail })
      } else {
        setLatexPngError({
          code: "rasterFailed",
          detail: cause instanceof Error ? cause.message : String(cause),
        })
      }
    } finally {
      if (seq === latexExportSeqRef.current) {
        setLatexExportingPng(false)
      }
    }
  }, [latexResult, latexSource, latexFontScale, latexPngScale, latexPngBg, measureLatexBox, t, toast])

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-8">
      {/* Header */}
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
            <GitBranch className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-semibold tracking-tight text-[var(--md-sys-color-on-surface)]">
              {t("title")}
            </h1>
            <p className="text-sm text-[var(--md-sys-color-on-surface-variant)]">
              {t("description")}
            </p>
          </div>
        </div>
        <div className="inline-flex items-center gap-2 rounded-full bg-[var(--md-sys-color-secondary-container)] px-3 py-1 text-xs font-medium text-[var(--md-sys-color-on-secondary-container)]">
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>{t("localBadge")}</span>
        </div>
      </header>

      {/* Main dual-mode studio tabs */}
      <Tabs
        value={mode}
        onValueChange={(next) => setMode(next as StudioMode)}
        className="space-y-5"
      >
        <TabsList className="grid w-full max-w-md grid-cols-2 rounded-2xl bg-[var(--md-sys-color-surface-container-high)] p-1">
          <TabsTrigger
            value="mermaid"
            className="flex items-center gap-2 rounded-xl data-[state=active]:bg-[var(--md-sys-color-surface-container-lowest)] data-[state=active]:text-[var(--md-sys-color-on-surface)]"
          >
            <GitBranch className="h-4 w-4" />
            <span>{t("tabMermaid")}</span>
          </TabsTrigger>
          <TabsTrigger
            value="latex"
            className="flex items-center gap-2 rounded-xl data-[state=active]:bg-[var(--md-sys-color-surface-container-lowest)] data-[state=active]:text-[var(--md-sys-color-on-surface)]"
          >
            <Sigma className="h-4 w-4" />
            <span>{t("tabLatex")}</span>
          </TabsTrigger>
        </TabsList>

        {/* ======================== MERMAID WORKSPACE ======================== */}
        <TabsContent value="mermaid" className="space-y-5">
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left: Mermaid Editor & Presets */}
            <section className={`${SURFACE_CARD} flex flex-col gap-4 p-4 sm:p-5 lg:col-span-5`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Code2 className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                  <h2 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("mermaidSourceTitle")}
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    ref={mermaidFileInputRef}
                    type="file"
                    accept=".mmd,.mermaid,.md,.txt,text/plain"
                    className="hidden"
                    onChange={(e) => handleFileChange("mermaid", e)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => mermaidFileInputRef.current?.click()}
                  >
                    <Upload className="mr-1.5 h-3.5 w-3.5" />
                    {t("uploadFile")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void handlePaste("mermaid")}
                  >
                    <ClipboardPaste className="mr-1.5 h-3.5 w-3.5" />
                    {t("pasteCode")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => applyMermaidSource("")}
                    disabled={!mermaidSource}
                  >
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                    {t("clearInput")}
                  </Button>
                </div>
              </div>

              {/* 6 Sample Templates */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                  {t("mermaidSampleLabel")}
                </span>
                {MERMAID_SAMPLE_ORDER.map((sampleId) => (
                  <Button
                    key={sampleId}
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="h-7 rounded-full px-2.5 text-xs"
                    onClick={() => applyMermaidSource(MERMAID_SAMPLES[sampleId].code)}
                  >
                    {t(`mermaidSample_${sampleId}`)}
                  </Button>
                ))}
              </div>

              {/* Theme Picker */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-3 py-2">
                <Label className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                  {t("mermaidThemeLabel")}
                </Label>
                <div className="flex flex-wrap gap-1">
                  {MERMAID_THEMES.map((themeOpt) => (
                    <Button
                      key={themeOpt}
                      type="button"
                      variant={mermaidThemeChoice === themeOpt ? "default" : "ghost"}
                      size="sm"
                      className="h-7 rounded-lg px-2.5 text-xs"
                      onClick={() => applyMermaidTheme(themeOpt)}
                    >
                      {t(`mermaidTheme_${themeOpt}`)}
                    </Button>
                  ))}
                </div>
              </div>

              {/* Code Textarea */}
              <Textarea
                value={mermaidSource}
                onChange={(e) => applyMermaidSource(e.target.value)}
                placeholder={t("mermaidPlaceholder")}
                rows={15}
                spellCheck={false}
                data-primary-input={mode === "mermaid" ? "" : undefined}
                className="min-h-[300px] flex-1 resize-y font-mono text-xs leading-relaxed"
              />

              {/* Byte budget bar */}
              <div className="flex items-center justify-between text-xs text-[var(--md-sys-color-on-surface-variant)]">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-[var(--md-sys-color-primary)]" />
                  {t("mermaidSecurityBadge")}
                </span>
                <span
                  className={
                    mermaidBytes > MERMAID_LATEX_LIMITS.mermaidMaxBytes
                      ? "font-medium text-[var(--md-sys-color-error)]"
                      : ""
                  }
                >
                  {t("mermaidBudgetLabel", {
                    used: formatByteSize(mermaidBytes),
                    max: formatByteSize(MERMAID_LATEX_LIMITS.mermaidMaxBytes),
                  })}
                </span>
              </div>
            </section>

            {/* Right: Mermaid Preview & Export */}
            <div className="flex flex-col gap-5 lg:col-span-7">
              <section className={`${SURFACE_CARD} flex flex-col gap-3 p-4 sm:p-5`}>
                {/* Preview toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      {t("mermaidPreviewTitle")}
                    </h2>
                    {mermaidRendering && (
                      <span className="inline-flex items-center gap-1 text-xs text-[var(--md-sys-color-primary)]">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        {t("mermaidRendering")}
                      </span>
                    )}
                    {mermaidResult && !mermaidRendering && (
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        <span className="rounded-full bg-[var(--md-sys-color-surface-container-high)] px-2 py-0.5">
                          {t("mermaidDiagramType", { type: mermaidResult.diagramType })}
                        </span>
                        <span className="rounded-full bg-[var(--md-sys-color-surface-container-high)] px-2 py-0.5">
                          {t("mermaidDimensions", {
                            width: mermaidResult.width,
                            height: mermaidResult.height,
                          })}
                        </span>
                        <span className="rounded-full bg-[var(--md-sys-color-surface-container-high)] px-2 py-0.5">
                          {t("mermaidElapsed", { ms: mermaidResult.elapsedMs })}
                        </span>
                        {mermaidResult.removedCount > 0 && (
                          <span className="rounded-full bg-[var(--md-sys-color-tertiary-container)] px-2 py-0.5 text-[var(--md-sys-color-on-tertiary-container)]">
                            {t("mermaidSanitizedCount", { count: mermaidResult.removedCount })}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Zoom & BG controls */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="inline-flex items-center rounded-lg border border-[var(--md-sys-color-outline-variant)] p-0.5">
                      {CANVAS_BGS.map((bg) => (
                        <Button
                          key={bg}
                          type="button"
                          variant={mermaidBg === bg ? "secondary" : "ghost"}
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => setMermaidBg(bg)}
                        >
                          {t(`bg_${bg}`)}
                        </Button>
                      ))}
                    </div>
                    <div className="inline-flex items-center rounded-lg border border-[var(--md-sys-color-outline-variant)] p-0.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        aria-label={t("zoomOut")}
                        title={t("zoomOut")}
                        onClick={() => setMermaidZoom((z) => Math.max(25, z - 25))}
                      >
                        <ZoomOut className="h-3.5 w-3.5" />
                      </Button>
                      <span className="min-w-[3rem] text-center text-xs font-medium text-[var(--md-sys-color-on-surface)]">
                        {mermaidZoom}%
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        aria-label={t("zoomIn")}
                        title={t("zoomIn")}
                        onClick={() => setMermaidZoom((z) => Math.min(300, z + 25))}
                      >
                        <ZoomIn className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        aria-label={t("zoomReset")}
                        title={t("zoomReset")}
                        onClick={() => setMermaidZoom(100)}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        aria-label={t("zoomFit")}
                        title={t("zoomFit")}
                        onClick={handleMermaidZoomFit}
                      >
                        <Maximize2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>

                {/* Error banner */}
                {mermaidError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] p-3 text-xs text-[var(--md-sys-color-on-error-container)]"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div className="min-w-0 space-y-1">
                      <p className="font-semibold">{t(`errorTitle_${mermaidError.code}`)}</p>
                      {mermaidError.detail && (
                        <pre className="whitespace-pre-wrap break-words font-mono text-[11px] opacity-90">
                          {mermaidError.detail}
                        </pre>
                      )}
                    </div>
                  </div>
                )}

                {/* Preview stage */}
                <div
                  ref={mermaidPreviewViewportRef}
                  style={previewCanvasStyle(mermaidBg)}
                  className="flex min-h-[340px] max-h-[540px] overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)] p-5"
                >
                  {mermaidResult ? (
                    <div
                      data-testid="mermaid-svg-preview"
                      style={{
                        width: `${Math.round((mermaidResult.width * mermaidZoom) / 100)}px`,
                        minWidth: `${Math.round((mermaidResult.width * mermaidZoom) / 100)}px`,
                      }}
                      className="m-auto [&_svg]:block [&_svg]:h-auto [&_svg]:!max-w-none [&_svg]:w-full"
                      dangerouslySetInnerHTML={{ __html: mermaidResult.svg }}
                    />
                  ) : !mermaidError && !mermaidRendering ? (
                    <p className="m-auto text-sm text-[var(--md-sys-color-on-surface-variant)]">
                      {t("mermaidEmptyPreview")}
                    </p>
                  ) : null}
                </div>
              </section>

              {/* Mermaid Export Panel */}
              <section className={`${SURFACE_CARD} space-y-4 p-4 sm:p-5`}>
                <h3 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                  {t("mermaidExportTitle")}
                </h3>

                {/* SVG Export Row */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={!mermaidResult}
                      onClick={() => {
                        if (!mermaidResult) return
                        const filename = `mermaid-${mermaidResult.diagramType}.svg`
                        triggerDownloadText(
                          mermaidResult.svg,
                          filename,
                          "image/svg+xml;charset=utf-8",
                        )
                        toast({ title: t("downloaded", { filename }) })
                      }}
                    >
                      <Download className="mr-1.5 h-4 w-4" />
                      {t("downloadSvg")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!mermaidResult}
                      onClick={() => void handleCopy("mermaid-svg", mermaidResult?.svg ?? "")}
                    >
                      {copiedId === "mermaid-svg" ? (
                        <Check className="mr-1.5 h-4 w-4" />
                      ) : (
                        <Copy className="mr-1.5 h-4 w-4" />
                      )}
                      {t("copySvg")}
                    </Button>
                    <SendToMenu
                      value={mermaidResult?.svg ?? ""}
                      source="mermaid-latex-studio-mermaid-svg"
                      filename={
                        mermaidResult ? `mermaid-${mermaidResult.diagramType}.svg` : "diagram.svg"
                      }
                      disabled={!mermaidResult}
                    />
                  </div>
                  <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("sendSvgHint")}
                  </p>
                </div>

                {/* HD PNG Export Row */}
                <div className="space-y-3 rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3.5">
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                        {t("pngScaleLabel")}
                      </span>
                      <div className="inline-flex rounded-lg border border-[var(--md-sys-color-outline-variant)] p-0.5">
                        {PNG_SCALES.map((scale) => (
                          <Button
                            key={scale}
                            type="button"
                            variant={mermaidPngScale === scale ? "default" : "ghost"}
                            size="sm"
                            className="h-7 px-2.5 text-xs"
                            onClick={() => {
                              invalidateMermaidPng()
                              setMermaidPngScale(scale)
                            }}
                          >
                            {scale}x
                          </Button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                        {t("pngBgLabel")}
                      </span>
                      <div className="inline-flex rounded-lg border border-[var(--md-sys-color-outline-variant)] p-0.5">
                        {PNG_BGS.map((bg) => (
                          <Button
                            key={bg}
                            type="button"
                            variant={mermaidPngBg === bg ? "default" : "ghost"}
                            size="sm"
                            className="h-7 px-2.5 text-xs"
                            onClick={() => {
                              invalidateMermaidPng()
                              setMermaidPngBg(bg)
                            }}
                          >
                            {t(`pngBg_${bg}`)}
                          </Button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={!mermaidResult || mermaidExportingPng}
                      onClick={() => void handleExportMermaidPng()}
                    >
                      {mermaidExportingPng ? (
                        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      ) : (
                        <ImageDown className="mr-1.5 h-4 w-4" />
                      )}
                      {mermaidExportingPng ? t("exportingPng") : t("exportPng")}
                    </Button>

                    {mermaidPngResult && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => triggerDownloadFile(mermaidPngResult.file)}
                        >
                          <Download className="mr-1.5 h-4 w-4" />
                          {t("downloadPng", {
                            width: mermaidPngResult.width,
                            height: mermaidPngResult.height,
                          })}
                        </Button>
                        <SendToMenu
                          value={mermaidPngResult.file}
                          source="mermaid-latex-studio-mermaid-png"
                          filename={mermaidPngResult.file.name}
                        />
                        <span className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {t("pngReadyMeta", {
                            width: mermaidPngResult.width,
                            height: mermaidPngResult.height,
                            size: formatByteSize(mermaidPngResult.bytes),
                          })}
                        </span>
                      </>
                    )}
                  </div>

                  {mermaidPngError && (
                    <div
                      role="alert"
                      className="rounded-lg border border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] px-3 py-2 text-xs text-[var(--md-sys-color-on-error-container)]"
                    >
                      <span className="font-semibold">
                        {t(`errorTitle_${mermaidPngError.code}`)}
                      </span>
                      {mermaidPngError.detail ? ` — ${mermaidPngError.detail}` : ""}
                    </div>
                  )}

                  {mermaidPngUrl && mermaidPngResult && (
                    <div className="flex items-center gap-3 pt-1">
                      <img
                        src={mermaidPngUrl}
                        alt={mermaidPngResult.file.name}
                        className="max-h-20 rounded-lg border border-[var(--md-sys-color-outline-variant)] object-contain"
                      />
                    </div>
                  )}
                </div>
              </section>
            </div>
          </div>
        </TabsContent>

        {/* ======================== LATEX WORKSPACE ======================== */}
        <TabsContent value="latex" className="space-y-5">
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left: LaTeX Editor, Samples & Quick Symbol Bar */}
            <section className={`${SURFACE_CARD} flex flex-col gap-4 p-4 sm:p-5 lg:col-span-5`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sigma className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                  <h2 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("latexSourceTitle")}
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    ref={latexFileInputRef}
                    type="file"
                    accept=".tex,.latex,.md,.txt,text/plain"
                    className="hidden"
                    onChange={(e) => handleFileChange("latex", e)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => latexFileInputRef.current?.click()}
                  >
                    <Upload className="mr-1.5 h-3.5 w-3.5" />
                    {t("uploadFile")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void handlePaste("latex")}
                  >
                    <ClipboardPaste className="mr-1.5 h-3.5 w-3.5" />
                    {t("pasteCode")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => applyLatexSource("")}
                    disabled={!latexSource}
                  >
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                    {t("clearInput")}
                  </Button>
                </div>
              </div>

              {/* 6 LaTeX Samples */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                  {t("latexSampleLabel")}
                </span>
                {LATEX_SAMPLE_ORDER.map((sampleId) => (
                  <Button
                    key={sampleId}
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="h-7 rounded-full px-2.5 text-xs"
                    onClick={() => {
                      setLatexDisplayMode(LATEX_SAMPLES[sampleId].displayMode)
                      applyLatexSource(LATEX_SAMPLES[sampleId].code)
                    }}
                  >
                    {t(`latexSample_${sampleId}`)}
                  </Button>
                ))}
              </div>

              {/* Quick Formula Symbol Bar */}
              <div className="space-y-2 rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3">
                <p className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                  {t("latexSnippetsTitle")}
                </p>
                <div className="flex flex-wrap gap-1">
                  {LATEX_SNIPPETS.map((item) => (
                    <Button
                      key={item.id}
                      type="button"
                      variant="outline"
                      size="sm"
                      title={item.insert}
                      data-testid={`snippet-${item.id}`}
                      className="h-7 min-w-[2.25rem] px-2 font-mono text-xs"
                      onClick={() => handleInsertLatexSnippet(item.insert)}
                    >
                      {item.symbol}
                    </Button>
                  ))}
                </div>
              </div>

              {/* LaTeX Editor */}
              <Textarea
                ref={latexTextareaRef}
                value={latexSource}
                onChange={(e) => applyLatexSource(e.target.value)}
                placeholder={t("latexPlaceholder")}
                rows={10}
                spellCheck={false}
                data-primary-input={mode === "latex" ? "" : undefined}
                className="min-h-[210px] flex-1 resize-y font-mono text-xs leading-relaxed"
              />

              {/* Byte budget bar */}
              <div className="flex items-center justify-between text-xs text-[var(--md-sys-color-on-surface-variant)]">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-[var(--md-sys-color-primary)]" />
                  {t("latexSecurityBadge")}
                </span>
                <span
                  className={
                    latexBytes > MERMAID_LATEX_LIMITS.latexMaxBytes
                      ? "font-medium text-[var(--md-sys-color-error)]"
                      : ""
                  }
                >
                  {t("mermaidBudgetLabel", {
                    used: formatByteSize(latexBytes),
                    max: formatByteSize(MERMAID_LATEX_LIMITS.latexMaxBytes),
                  })}
                </span>
              </div>
            </section>

            {/* Right: KaTeX Live Preview & Exports */}
            <div className="flex flex-col gap-5 lg:col-span-7">
              <section className={`${SURFACE_CARD} flex flex-col gap-4 p-4 sm:p-5`}>
                {/* Preview controls */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("latexPreviewTitle")}
                  </h2>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-lg border border-[var(--md-sys-color-outline-variant)] p-0.5">
                      <Button
                        type="button"
                        variant={latexDisplayMode ? "default" : "ghost"}
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => {
                          invalidateLatexPng()
                          setLatexDisplayMode(true)
                        }}
                      >
                        {t("latexModeDisplay")}
                      </Button>
                      <Button
                        type="button"
                        variant={!latexDisplayMode ? "default" : "ghost"}
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => {
                          invalidateLatexPng()
                          setLatexDisplayMode(false)
                        }}
                      >
                        {t("latexModeInline")}
                      </Button>
                    </div>

                    <div className="inline-flex rounded-lg border border-[var(--md-sys-color-outline-variant)] p-0.5">
                      {CANVAS_BGS.map((bg) => (
                        <Button
                          key={bg}
                          type="button"
                          variant={latexBg === bg ? "secondary" : "ghost"}
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => setLatexBg(bg)}
                        >
                          {t(`bg_${bg}`)}
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Font size slider */}
                <div className="flex items-center gap-3 rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-3 py-2">
                  <Label className="shrink-0 text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                    {t("latexFontScaleLabel")}
                  </Label>
                  <Slider
                    value={[latexFontScale]}
                    min={75}
                    max={250}
                    step={5}
                    onValueChange={(vals) => {
                      invalidateLatexPng()
                      setLatexFontScale(vals[0] ?? 130)
                    }}
                    className="max-w-xs flex-1"
                  />
                  <span className="min-w-[3rem] text-right text-xs font-medium text-[var(--md-sys-color-on-surface)]">
                    {latexFontScale}%
                  </span>
                </div>

                {/* Error alert */}
                {latexError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] p-3 text-xs text-[var(--md-sys-color-on-error-container)]"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div className="min-w-0 space-y-1">
                      <p className="font-semibold">{t(`errorTitle_${latexError.code}`)}</p>
                      {latexError.detail && (
                        <pre className="whitespace-pre-wrap break-words font-mono text-[11px] opacity-90">
                          {latexError.detail}
                        </pre>
                      )}
                    </div>
                  </div>
                )}

                {/* KaTeX render stage */}
                <div
                  style={previewCanvasStyle(latexBg)}
                  className="flex min-h-[220px] overflow-auto rounded-xl border border-[var(--md-sys-color-outline-variant)] p-6"
                >
                  {latexResult ? (
                    <div
                      ref={latexPreviewContentRef}
                      data-testid="latex-katex-preview"
                      style={{ fontSize: `${latexFontScale}%` }}
                      className="m-auto max-w-full overflow-x-auto"
                      dangerouslySetInnerHTML={{ __html: latexResult.html }}
                    />
                  ) : !latexError ? (
                    <p className="m-auto text-sm text-[var(--md-sys-color-on-surface-variant)]">
                      {t("latexEmptyPreview")}
                    </p>
                  ) : null}
                </div>
              </section>

              {/* LaTeX Copy, Word MathML & Image Export */}
              <section className={`${SURFACE_CARD} space-y-4 p-4 sm:p-5`}>
                <h3 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                  {t("latexExportTitle")}
                </h3>

                {/* LaTeX copy with delimiter wrapper */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center rounded-lg border border-[var(--md-sys-color-outline-variant)] p-0.5">
                    {LATEX_WRAPS.map((wrap) => (
                      <Button
                        key={wrap}
                        type="button"
                        variant={latexWrap === wrap ? "secondary" : "ghost"}
                        size="sm"
                        className="h-7 px-2.5 font-mono text-xs"
                        onClick={() => setLatexWrap(wrap)}
                      >
                        {t(`latexWrap_${wrap}`)}
                      </Button>
                    ))}
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!latexSource.trim()}
                    onClick={() =>
                      void handleCopy("latex-source", wrapLatexSource(latexSource, latexWrap))
                    }
                  >
                    {copiedId === "latex-source" ? (
                      <Check className="mr-1.5 h-4 w-4" />
                    ) : (
                      <Copy className="mr-1.5 h-4 w-4" />
                    )}
                    {t("copyLatex")}
                  </Button>
                </div>

                {/* Word MathML + HTML Copy Row */}
                <div className="space-y-2 rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={!latexResult}
                      onClick={() => void handleCopy("latex-mathml", latexResult?.mathml ?? "")}
                    >
                      {copiedId === "latex-mathml" ? (
                        <Check className="mr-1.5 h-4 w-4" />
                      ) : (
                        <FileCode2 className="mr-1.5 h-4 w-4" />
                      )}
                      {t("copyMathMl")}
                    </Button>
                    <SendToMenu
                      value={latexResult?.mathml ?? ""}
                      source="mermaid-latex-studio-latex-mathml"
                      filename="formula.mml"
                      disabled={!latexResult}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!latexResult}
                      onClick={() => void handleCopy("latex-html", latexResult?.html ?? "")}
                    >
                      {copiedId === "latex-html" ? (
                        <Check className="mr-1.5 h-4 w-4" />
                      ) : (
                        <Code2 className="mr-1.5 h-4 w-4" />
                      )}
                      {t("copyHtml")}
                    </Button>
                  </div>
                  <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("copyMathMlHint")}
                  </p>
                  {latexResult && (
                    <details className="rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] px-3 py-2">
                      <summary className="cursor-pointer text-xs font-medium text-[var(--md-sys-color-on-surface)]">
                        {t("mathMlPreviewToggle")}
                      </summary>
                      <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                        {latexResult.mathml}
                      </pre>
                    </details>
                  )}
                </div>

                {/* SVG / PNG Export for LaTeX */}
                <div className="space-y-3 rounded-xl bg-[var(--md-sys-color-surface-container-low)] p-3.5">
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                        {t("pngScaleLabel")}
                      </span>
                      <div className="inline-flex rounded-lg border border-[var(--md-sys-color-outline-variant)] p-0.5">
                        {PNG_SCALES.map((scale) => (
                          <Button
                            key={scale}
                            type="button"
                            variant={latexPngScale === scale ? "default" : "ghost"}
                            size="sm"
                            className="h-7 px-2.5 text-xs"
                            onClick={() => {
                              invalidateLatexPng()
                              setLatexPngScale(scale)
                            }}
                          >
                            {scale}x
                          </Button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                        {t("pngBgLabel")}
                      </span>
                      <div className="inline-flex rounded-lg border border-[var(--md-sys-color-outline-variant)] p-0.5">
                        {PNG_BGS.map((bg) => (
                          <Button
                            key={bg}
                            type="button"
                            variant={latexPngBg === bg ? "default" : "ghost"}
                            size="sm"
                            className="h-7 px-2.5 text-xs"
                            onClick={() => {
                              invalidateLatexPng()
                              setLatexPngBg(bg)
                            }}
                          >
                            {t(`pngBg_${bg}`)}
                          </Button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!latexResult}
                      onClick={handleDownloadLatexSvg}
                    >
                      <Download className="mr-1.5 h-4 w-4" />
                      {t("downloadLatexSvg")}
                    </Button>
                    <SendToMenu
                      value={latexStandaloneSvg}
                      source="mermaid-latex-studio-latex-svg"
                      filename="latex-formula.svg"
                      disabled={!latexStandaloneSvg}
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={!latexResult || latexExportingPng}
                      onClick={() => void handleExportLatexPng()}
                    >
                      {latexExportingPng ? (
                        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      ) : (
                        <ImageDown className="mr-1.5 h-4 w-4" />
                      )}
                      {latexExportingPng ? t("exportingPng") : t("exportLatexPng")}
                    </Button>
                    {latexPngResult && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => triggerDownloadFile(latexPngResult.file)}
                        >
                          <Download className="mr-1.5 h-4 w-4" />
                          {t("downloadPng", {
                            width: latexPngResult.width,
                            height: latexPngResult.height,
                          })}
                        </Button>
                        <SendToMenu
                          value={latexPngResult.file}
                          source="mermaid-latex-studio-latex-png"
                          filename={latexPngResult.file.name}
                        />
                      </>
                    )}
                  </div>

                  {latexPngResult?.usedFallback && (
                    <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("latexFallbackNotice")}
                    </p>
                  )}

                  {latexPngError && (
                    <div
                      role="alert"
                      className="rounded-lg border border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] px-3 py-2 text-xs text-[var(--md-sys-color-on-error-container)]"
                    >
                      <span className="font-semibold">
                        {t(`errorTitle_${latexPngError.code}`)}
                      </span>
                      {latexPngError.detail ? ` — ${latexPngError.detail}` : ""}
                    </div>
                  )}

                  {latexPngUrl && latexPngResult && (
                    <div className="flex items-center gap-3 pt-1">
                      <img
                        src={latexPngUrl}
                        alt={latexPngResult.file.name}
                        className="max-h-20 rounded-lg border border-[var(--md-sys-color-outline-variant)] object-contain"
                      />
                    </div>
                  )}
                </div>
              </section>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
