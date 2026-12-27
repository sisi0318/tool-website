"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  Archive,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Download,
  FileCode2,
  FileImage,
  FileText,
  Image as ImageIcon,
  Info,
  Layers,
  ListTree,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  CheckSquare,
  Trash2,
  Upload,
  X,
} from "lucide-react"

import { FileDropZone } from "@/components/tools/file-drop-zone"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  buildChaptersMarkdownZip,
  buildImagesZip,
  buildMergedChaptersMarkdown,
  buildMergedChaptersPlainText,
  buildReaderChapterHtml,
  computeRagStats,
  convertChapterToMarkdown,
  createSampleEpubFile,
  DEFAULT_MARKDOWN_EXPORT_OPTIONS,
  EPUB_TOOLKIT_LIMITS,
  EpubToolkitError,
  formatByteSize,
  parseEpubBytes,
  parseReaderInternalHref,
  searchEpubChapters,
  unwrapIncomingEpubFile,
  validateEpubFile,
  type EpubImageAsset,
  type EpubTocItem,
  type EpubToolkitErrorCode,
  type MarkdownExportOptions,
  type ParsedEpubBook,
} from "@/lib/epub-toolkit-tools"
import { zhEpubToolkit } from "@/lib/translations/zh-namespaces/epubToolkit"

type EpubTab = "reader" | "metadata-images" | "markdown-export"
type ReaderPaperTheme = "surface" | "warm" | "contrast" | "inverse"
type ReaderLayoutMode = "single" | "double"
type ExportPreviewMode = "md" | "txt"

const EPUB_FILE_ACCEPT = ".epub,application/epub+zip,application/epub,application/octet-stream"

function resolveFeatureTab(rawFeature: string | undefined): EpubTab | null {
  if (!rawFeature) return null
  const normalized = rawFeature.trim().toLowerCase()
  if (normalized === "reader" || normalized === "read" || normalized === "viewer") {
    return "reader"
  }
  if (
    normalized === "metadata-images" ||
    normalized === "metadata" ||
    normalized === "images" ||
    normalized === "inspect"
  ) {
    return "metadata-images"
  }
  if (
    normalized === "markdown-export" ||
    normalized === "markdown" ||
    normalized === "export" ||
    normalized === "rag"
  ) {
    return "markdown-export"
  }
  return null
}

function interpolate(template: string, vars: Record<string, string | number>): string {
  return Object.entries(vars).reduce(
    (acc, [key, value]) => acc.replaceAll(`{${key}}`, String(value)),
    template,
  )
}

function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === "function") {
    return file.arrayBuffer().then((buf) => new Uint8Array(buf))
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result))
      } else {
        reject(new EpubToolkitError("parseFailed"))
      }
    }
    reader.onerror = () => reject(new EpubToolkitError("parseFailed"))
    reader.readAsArrayBuffer(file)
  })
}

function normalizeEpubError(error: unknown): { code: EpubToolkitErrorCode; detail?: string } {
  if (error instanceof EpubToolkitError) {
    return { code: error.code, detail: error.detail }
  }
  return {
    code: "parseFailed",
    detail: error instanceof Error ? error.message : String(error),
  }
}

function TocBranch({
  items,
  depth,
  activeChapterIndex,
  onNavigate,
}: {
  items: EpubTocItem[]
  depth: number
  activeChapterIndex: number
  onNavigate: (chapterIndex: number, fragment: string) => void
}) {
  return (
    <ul className="space-y-0.5">
      {items.map((item) => {
        const isActive = item.chapterIndex !== null && item.chapterIndex === activeChapterIndex
        const clickable = item.chapterIndex !== null
        return (
          <li key={item.id}>
            <button
              type="button"
              disabled={!clickable}
              onClick={() => {
                if (item.chapterIndex !== null) {
                  onNavigate(item.chapterIndex, item.fragment)
                }
              }}
              style={{ paddingLeft: `${Math.min(depth, 5) * 14 + 10}px` }}
              className={`flex w-full items-center gap-2 rounded-lg py-1.5 pr-2 text-left text-xs transition-colors ${
                isActive
                  ? "bg-md-secondary-container font-medium text-md-on-secondary-container"
                  : clickable
                    ? "text-md-on-surface hover:bg-md-surface-container-high"
                    : "cursor-default text-md-on-surface-variant"
              }`}
            >
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
            </button>
            {item.children.length > 0 && (
              <TocBranch
                items={item.children}
                depth={depth + 1}
                activeChapterIndex={activeChapterIndex}
                onNavigate={onNavigate}
              />
            )}
          </li>
        )
      })}
    </ul>
  )
}

export default function EpubToolkitPage() {
  const t = useTranslations("epubToolkit", zhEpubToolkit)
  const runtimeParams = useToolRuntimeParams()
  const { toast } = useToast()

  const [activeTab, setActiveTab] = useState<EpubTab>(
    () => resolveFeatureTab(runtimeParams?.feature) ?? "reader",
  )

  // Book & loading state
  const [book, setBook] = useState<ParsedEpubBook | null>(null)
  const [parsing, setParsing] = useState(false)
  const [errorState, setErrorState] = useState<{
    code: EpubToolkitErrorCode
    detail?: string
  } | null>(null)

  // Reader state
  const [activeChapterIndex, setActiveChapterIndex] = useState(0)
  const [pendingAnchorId, setPendingAnchorId] = useState<string | null>(null)
  const [tocOpen, setTocOpen] = useState(true)
  const [tocPaneMode, setTocPaneMode] = useState<"toc" | "spine">("toc")
  const [readerSearchQuery, setReaderSearchQuery] = useState("")
  const [fontSizePx, setFontSizePx] = useState(16)
  const [lineHeightVal, setLineHeightVal] = useState<"1.5" | "1.75" | "2.0">("1.75")
  const [readerLayout, setReaderLayout] = useState<ReaderLayoutMode>("single")
  const [paperTheme, setPaperTheme] = useState<ReaderPaperTheme>("surface")

  // Metadata & Images state
  const [imageFilterQuery, setImageFilterQuery] = useState("")
  const [imagesZipFile, setImagesZipFile] = useState<File | null>(null)

  // Markdown Export (RAG) state
  const [exportFilterQuery, setExportFilterQuery] = useState("")
  const [selectedChapterIndices, setSelectedChapterIndices] = useState<Set<number>>(() => new Set())
  const [exportOptions, setExportOptions] = useState<MarkdownExportOptions>(
    DEFAULT_MARKDOWN_EXPORT_OPTIONS,
  )
  const [exportPreviewMode, setExportPreviewMode] = useState<ExportPreviewMode>("md")
  const [chaptersZipFile, setChaptersZipFile] = useState<File | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  // Safe image ObjectURL map (created & cleaned up strictly inside useEffect for React 19 StrictMode)
  const [imageUrlMap, setImageUrlMap] = useState<ReadonlyMap<string, string>>(() => new Map())

  // Lifecycle refs
  const taskSeqRef = useRef(0)
  const abortControllerRef = useRef<AbortController | null>(null)
  const downloadTimersRef = useRef<Map<ReturnType<typeof setTimeout>, string>>(new Map())
  const readerArticleRef = useRef<HTMLElement | null>(null)

  // Sync deep-linked ?feature= param
  useEffect(() => {
    const resolved = resolveFeatureTab(runtimeParams?.feature)
    if (resolved) setActiveTab(resolved)
  }, [runtimeParams?.feature])

  // Manage book image ObjectURLs cleanly across StrictMode, book switches, and unmount
  useEffect(() => {
    if (!book || book.images.length === 0) {
      setImageUrlMap(new Map())
      return
    }
    const nextMap = new Map<string, string>()
    const createdUrls: string[] = []
    for (const img of book.images) {
      const blob = new Blob([img.bytes], { type: img.mimeType })
      const url = URL.createObjectURL(blob)
      nextMap.set(img.id, url)
      createdUrls.push(url)
    }
    setImageUrlMap(nextMap)

    return () => {
      for (const url of createdUrls) {
        URL.revokeObjectURL(url)
      }
    }
  }, [book])

  // Cleanup active tasks & pending download ObjectURLs on unmount
  useEffect(() => {
    const timers = downloadTimersRef.current
    return () => {
      taskSeqRef.current += 1
      abortControllerRef.current?.abort()
      abortControllerRef.current = null
      for (const [timer, url] of timers.entries()) {
        clearTimeout(timer)
        URL.revokeObjectURL(url)
      }
      timers.clear()
    }
  }, [])

  // Scroll to target anchor after chapter switch
  useEffect(() => {
    if (!pendingAnchorId) return
    const container = readerArticleRef.current
    if (!container) return
    const safeSelector =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? `#${CSS.escape(pendingAnchorId)}`
        : `#${pendingAnchorId}`
    const target = container.querySelector<HTMLElement>(safeSelector)
    if (target && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ behavior: "smooth", block: "start" })
    }
    setPendingAnchorId(null)
  }, [pendingAnchorId, activeChapterIndex])

  const triggerDownload = useCallback((file: File) => {
    const url = URL.createObjectURL(file)
    const link = document.createElement("a")
    link.href = url
    link.download = file.name
    document.body.appendChild(link)
    link.click()
    link.remove()
    const timer = setTimeout(() => {
      URL.revokeObjectURL(url)
      downloadTimersRef.current.delete(timer)
    }, 1000)
    downloadTimersRef.current.set(timer, url)
  }, [])

  const applyParsedBook = useCallback((parsed: ParsedEpubBook) => {
    setBook(parsed)
    setActiveChapterIndex(0)
    setPendingAnchorId(null)
    setReaderSearchQuery("")
    setImageFilterQuery("")
    setExportFilterQuery("")
    setImagesZipFile(null)
    setChaptersZipFile(null)
    setSelectedChapterIndices(new Set(parsed.chapters.map((ch) => ch.index)))
    setErrorState(null)
  }, [])

  const loadEpubFile = useCallback(
    async (file: File, toastMessage?: string) => {
      // Strictly validate BEFORE disturbing existing loaded book!
      try {
        validateEpubFile(file)
      } catch (err) {
        setErrorState(normalizeEpubError(err))
        return
      }

      const seq = taskSeqRef.current + 1
      taskSeqRef.current = seq
      abortControllerRef.current?.abort()
      const controller = new AbortController()
      abortControllerRef.current = controller

      setParsing(true)
      setErrorState(null)

      try {
        const bytes = await readFileBytes(file)
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        const parsed = parseEpubBytes(bytes, {
          fileName: file.name,
          signal: controller.signal,
        })
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        applyParsedBook(parsed)
        if (toastMessage) {
          toast({ title: toastMessage })
        }
      } catch (err) {
        if (taskSeqRef.current !== seq) return
        const normalized = normalizeEpubError(err)
        if (normalized.code !== "cancelled") {
          setErrorState(normalized)
        }
      } finally {
        if (taskSeqRef.current === seq) {
          setParsing(false)
          if (abortControllerRef.current === controller) {
            abortControllerRef.current = null
          }
        }
      }
    },
    [applyParsedBook, toast],
  )

  const handleLoadSample = useCallback(() => {
    const sampleFile = createSampleEpubFile()
    void loadEpubFile(sampleFile, t("loadedSampleToast"))
  }, [loadEpubFile, t])

  const handleClearBook = useCallback(() => {
    taskSeqRef.current += 1
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
    setParsing(false)
    setBook(null)
    setActiveChapterIndex(0)
    setPendingAnchorId(null)
    setReaderSearchQuery("")
    setImageFilterQuery("")
    setExportFilterQuery("")
    setSelectedChapterIndices(new Set())
    setImagesZipFile(null)
    setChaptersZipFile(null)
    setErrorState(null)
  }, [])

  // Cross-tool incoming file handoff (strict Blob validation without forging .epub)
  useIncomingInput((transfer) => {
    try {
      const incoming = unwrapIncomingEpubFile(transfer.value)
      if (!incoming) {
        setErrorState({ code: "invalidMimeType" })
        return
      }
      void loadEpubFile(
        incoming,
        interpolate(t("loadedIncomingToast"), { name: incoming.name }),
      )
    } catch (err) {
      setErrorState(normalizeEpubError(err))
    }
  })

  // Reader derived data
  const activeChapter = useMemo(() => {
    if (!book || book.chapters.length === 0) return null
    const clamped = Math.max(0, Math.min(activeChapterIndex, book.chapters.length - 1))
    return book.chapters[clamped] ?? null
  }, [book, activeChapterIndex])

  const renderedChapterHtml = useMemo(() => {
    if (!activeChapter) return ""
    return buildReaderChapterHtml(activeChapter.sanitizedHtml, imageUrlMap)
  }, [activeChapter, imageUrlMap])

  const activeChapterMarkdown = useMemo(() => {
    if (!book || !activeChapter) return ""
    return convertChapterToMarkdown(book, activeChapter, exportOptions)
  }, [book, activeChapter, exportOptions])

  const searchHits = useMemo(() => {
    if (!book || !readerSearchQuery.trim()) return []
    return searchEpubChapters(book, readerSearchQuery)
  }, [book, readerSearchQuery])

  const totalSearchMatches = useMemo(
    () => searchHits.reduce((sum, hit) => sum + hit.matchCount, 0),
    [searchHits],
  )

  const handleReaderLinkClick = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      const target = event.target as HTMLElement | null
      const anchor = target?.closest("a")
      if (!anchor) return
      event.preventDefault()

      const href = anchor.getAttribute("href") ?? ""
      const parsedHref = parseReaderInternalHref(href)
      if (!parsedHref || !book) return

      if (parsedHref.type === "chapter") {
        if (parsedHref.chapterIndex >= 0 && parsedHref.chapterIndex < book.chapters.length) {
          setActiveChapterIndex(parsedHref.chapterIndex)
          setPendingAnchorId(parsedHref.anchorId)
        }
      } else if (parsedHref.type === "anchor") {
        const container = readerArticleRef.current
        const safeSelector =
          typeof CSS !== "undefined" && typeof CSS.escape === "function"
            ? `#${CSS.escape(parsedHref.anchorId)}`
            : `#${parsedHref.anchorId}`
        const anchorEl = container?.querySelector<HTMLElement>(safeSelector)
        if (anchorEl && typeof anchorEl.scrollIntoView === "function") {
          anchorEl.scrollIntoView({ behavior: "smooth", block: "start" })
        }
      }
    },
    [book],
  )

  const handleNavigateFromToc = useCallback((chapterIndex: number, fragment: string) => {
    setActiveChapterIndex(chapterIndex)
    if (fragment) {
      const safeFrag = fragment.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 96)
      setPendingAnchorId(safeFrag ? `epub-anchor-${safeFrag}` : null)
    } else {
      setPendingAnchorId(null)
    }
  }, [])

  // Metadata & Images derived data
  const filteredImages = useMemo(() => {
    if (!book) return []
    const q = imageFilterQuery.trim().toLowerCase()
    if (!q) return book.images
    return book.images.filter(
      (img) =>
        img.filename.toLowerCase().includes(q) ||
        img.path.toLowerCase().includes(q) ||
        img.mimeType.toLowerCase().includes(q) ||
        img.extension.toLowerCase().includes(q),
    )
  }, [book, imageFilterQuery])

  const imageFilesById = useMemo(() => {
    const map = new Map<string, File>()
    if (!book) return map
    for (const img of book.images) {
      map.set(img.id, new File([img.bytes], img.filename, { type: img.mimeType }))
    }
    return map
  }, [book])

  const handleDownloadSingleImage = useCallback(
    (img: EpubImageAsset) => {
      const file = imageFilesById.get(img.id) ?? new File([img.bytes], img.filename, { type: img.mimeType })
      triggerDownload(file)
      toast({ title: interpolate(t("exportDownloadedToast"), { filename: file.name }) })
    },
    [imageFilesById, triggerDownload, toast, t],
  )

  const handleDownloadAllImagesZip = useCallback(() => {
    if (!book || book.images.length === 0) return
    try {
      const result = buildImagesZip(book)
      const file = new File([result.bytes], result.fileName, { type: "application/zip" })
      setImagesZipFile(file)
      triggerDownload(file)
      toast({
        title: interpolate(t("imagesZipReadyToast"), {
          count: book.images.length,
          filename: file.name,
        }),
      })
    } catch (err) {
      setErrorState(normalizeEpubError(err))
    }
  }, [book, triggerDownload, toast, t])

  // Markdown Export (RAG) derived data
  const filteredExportChapters = useMemo(() => {
    if (!book) return []
    const q = exportFilterQuery.trim().toLowerCase()
    if (!q) return book.chapters
    return book.chapters.filter(
      (ch) => ch.title.toLowerCase().includes(q) || ch.path.toLowerCase().includes(q),
    )
  }, [book, exportFilterQuery])

  const orderedSelectedIndices = useMemo(
    () => Array.from(selectedChapterIndices).sort((a, b) => a - b),
    [selectedChapterIndices],
  )

  const mergedMarkdown = useMemo(() => {
    if (!book || orderedSelectedIndices.length === 0) return ""
    try {
      return buildMergedChaptersMarkdown(book, orderedSelectedIndices, exportOptions)
    } catch {
      return ""
    }
  }, [book, orderedSelectedIndices, exportOptions])

  const mergedPlainText = useMemo(() => {
    if (!book || orderedSelectedIndices.length === 0) return ""
    try {
      return buildMergedChaptersPlainText(book, orderedSelectedIndices)
    } catch {
      return ""
    }
  }, [book, orderedSelectedIndices])

  const activeExportText = exportPreviewMode === "md" ? mergedMarkdown : mergedPlainText
  const ragStats = useMemo(() => computeRagStats(activeExportText), [activeExportText])

  const updateExportOptions = useCallback((patch: Partial<MarkdownExportOptions>) => {
    setExportOptions((prev) => ({ ...prev, ...patch }))
    setChaptersZipFile(null)
  }, [])

  const toggleChapterSelected = useCallback((index: number) => {
    setSelectedChapterIndices((prev) => {
      const next = new Set(prev)
      if (next.has(index)) {
        next.delete(index)
      } else {
        next.add(index)
      }
      return next
    })
    setChaptersZipFile(null)
  }, [])

  const handleSelectAllChapters = useCallback(() => {
    if (!book) return
    setSelectedChapterIndices(new Set(book.chapters.map((ch) => ch.index)))
    setChaptersZipFile(null)
  }, [book])

  const handleDeselectAllChapters = useCallback(() => {
    setSelectedChapterIndices(new Set())
    setChaptersZipFile(null)
  }, [])

  const handleInvertChapterSelection = useCallback(() => {
    if (!book) return
    setSelectedChapterIndices((prev) => {
      const next = new Set<number>()
      for (const ch of book.chapters) {
        if (!prev.has(ch.index)) next.add(ch.index)
      }
      return next
    })
    setChaptersZipFile(null)
  }, [book])

  const handleCopyExportText = useCallback(async () => {
    if (!activeExportText) return
    const ok = await copyTextToClipboard(activeExportText)
    if (ok) {
      setCopiedKey("export")
      toast({ title: t("exportCopiedToast") })
      setTimeout(() => setCopiedKey((prev) => (prev === "export" ? null : prev)), 1500)
    }
  }, [activeExportText, toast, t])

  const handleDownloadMergedFile = useCallback(
    (kind: "md" | "txt") => {
      if (!book || orderedSelectedIndices.length === 0) return
      const content = kind === "md" ? mergedMarkdown : mergedPlainText
      if (!content) return
      const fileName = `${book.baseName}.${kind}`
      const mime = kind === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8"
      const file = new File([content], fileName, { type: mime })
      triggerDownload(file)
      toast({ title: interpolate(t("exportDownloadedToast"), { filename: fileName }) })
    },
    [book, orderedSelectedIndices.length, mergedMarkdown, mergedPlainText, triggerDownload, toast, t],
  )

  const handleExportChaptersZip = useCallback(() => {
    if (!book || orderedSelectedIndices.length === 0) return
    try {
      const result = buildChaptersMarkdownZip(book, orderedSelectedIndices, exportOptions)
      const file = new File([result.bytes], result.fileName, { type: "application/zip" })
      setChaptersZipFile(file)
      triggerDownload(file)
      toast({
        title: interpolate(t("exportZipBuiltToast"), {
          count: result.entryNames.length,
          filename: file.name,
        }),
      })
    } catch (err) {
      setErrorState(normalizeEpubError(err))
    }
  }, [book, orderedSelectedIndices, exportOptions, triggerDownload, toast, t])

  const hasSecurityNotices =
    book !== null &&
    (book.security.blockedPaths.length > 0 ||
      book.security.skippedSvgImages > 0 ||
      book.security.strippedExternalResources > 0 ||
      book.security.strippedActiveTags > 0 ||
      book.security.hasDrmNotice)

  const paperThemeClass = useMemo(() => {
    switch (paperTheme) {
      case "warm":
        return "bg-md-secondary-container/25 text-md-on-surface border-md-outline-variant"
      case "contrast":
        return "bg-md-surface-container-highest text-md-on-surface border-md-outline"
      case "inverse":
        return "bg-md-inverse-surface text-md-inverse-on-surface border-md-outline"
      case "surface":
      default:
        return "bg-md-surface text-md-on-surface border-md-outline-variant"
    }
  }, [paperTheme])

  const coverAsset = useMemo(() => {
    if (!book || !book.coverImageId) return null
    return book.images.find((img) => img.id === book.coverImageId) ?? null
  }, [book])

  const coverUrl = coverAsset ? imageUrlMap.get(coverAsset.id) ?? null : null

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 px-4 py-6 sm:px-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-md-on-surface">{t("title")}</h1>
            <Badge
              variant="secondary"
              className="gap-1.5 bg-md-secondary-container text-md-on-secondary-container"
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {t("localPrivacyBadge")}
            </Badge>
          </div>
          <p className="max-w-3xl text-sm text-md-on-surface-variant">{t("description")}</p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleLoadSample}
            disabled={parsing}
            className="gap-1.5"
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            {t("loadSampleBtn")}
          </Button>
        </div>
      </div>

      {/* Upload DropZone or Loaded Book Banner (supports drag-and-drop replacement anytime) */}
      {!book ? (
        <FileDropZone
          onFiles={(files) => {
            if (files[0]) void loadEpubFile(files[0])
          }}
          title={t("dropTitle")}
          hint={t("dropHint")}
          accept={EPUB_FILE_ACCEPT}
          maxBytes={EPUB_TOOLKIT_LIMITS.maxInputBytes}
          disabled={parsing}
          icon={<BookOpen className="mx-auto mb-3 h-10 w-10 text-md-primary" aria-hidden="true" />}
        />
      ) : (
        <FileDropZone
          onFiles={(files) => {
            if (files[0]) void loadEpubFile(files[0])
          }}
          title={t("dropTitle")}
          accept={EPUB_FILE_ACCEPT}
          maxBytes={EPUB_TOOLKIT_LIMITS.maxInputBytes}
          disabled={parsing}
        >
          {(browse) => (
            <Card className="border-md-outline-variant bg-md-surface-container-low">
              <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
                <div className="flex min-w-0 items-center gap-3">
                  {coverUrl ? (
                    <img
                      src={coverUrl}
                      alt={book.metadata.title}
                      className="h-14 w-10 shrink-0 rounded-md border border-md-outline-variant object-cover"
                    />
                  ) : (
                    <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded-md bg-md-primary-container text-md-on-primary-container">
                      <BookOpen className="h-5 w-5" aria-hidden="true" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-md-on-surface">{book.metadata.title}</p>
                    <p className="truncate text-xs text-md-on-surface-variant">
                      {book.metadata.author || t("metaUnknownValue")}
                      {" · "}
                      {book.fileName}
                    </p>
                    <p className="mt-0.5 text-xs text-md-on-surface-variant">
                      {interpolate(t("bookSummaryMeta"), {
                        chapters: book.chapters.length,
                        images: book.images.length,
                        size: formatByteSize(book.fileSize),
                        version: book.metadata.epubVersion,
                      })}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="gap-1.5 border-md-outline-variant text-xs">
                    <ShieldCheck className="h-3.5 w-3.5 text-md-primary" aria-hidden="true" />
                    {t("readerSanitizedBadge")}
                  </Badge>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={browse}
                    disabled={parsing}
                    className="gap-1.5"
                  >
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    {t("replaceFileBtn")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleClearBook}
                    disabled={parsing}
                    className="gap-1.5 text-md-error hover:bg-md-error-container/50 hover:text-md-on-error-container"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    {t("clearBookBtn")}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
        </FileDropZone>
      )}

      {/* Parsing indicator */}
      {parsing && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-md-outline-variant bg-md-surface-container px-4 py-3 text-sm text-md-on-surface"
        >
          <Loader2 className="h-4 w-4 animate-spin text-md-primary" aria-hidden="true" />
          <span>{t("parsingStatus")}</span>
        </div>
      )}

      {/* Error Alert */}
      {errorState && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-md-error/40 bg-md-error-container/70 px-4 py-3 text-sm text-md-on-error-container"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="space-y-0.5">
              <p className="font-semibold">{t(`errorTitle_${errorState.code}`)}</p>
              <p className="text-xs opacity-90">{t(`errorDesc_${errorState.code}`)}</p>
              {errorState.detail && (
                <p className="font-mono text-[11px] opacity-80">{errorState.detail}</p>
              )}
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setErrorState(null)}
            className="h-7 w-7 shrink-0 text-md-on-error-container"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}

      {/* Security Summary Banner (when suspicious items were sanitized/blocked) */}
      {hasSecurityNotices && book && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-md-warning/40 bg-md-warning-container/60 px-4 py-2.5 text-xs text-md-on-warning-container"
        >
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="font-semibold">{t("securityBannerTitle")}</span>
          {book.security.blockedPaths.length > 0 && (
            <Badge variant="outline" className="border-md-warning/50 bg-md-surface/70 text-md-on-surface">
              {interpolate(t("securityBlockedPaths"), { count: book.security.blockedPaths.length })}
            </Badge>
          )}
          {book.security.skippedSvgImages > 0 && (
            <Badge variant="outline" className="border-md-warning/50 bg-md-surface/70 text-md-on-surface">
              {interpolate(t("securitySkippedSvg"), { count: book.security.skippedSvgImages })}
            </Badge>
          )}
          {book.security.strippedExternalResources > 0 && (
            <Badge variant="outline" className="border-md-warning/50 bg-md-surface/70 text-md-on-surface">
              {interpolate(t("securityStrippedExternal"), {
                count: book.security.strippedExternalResources,
              })}
            </Badge>
          )}
          {book.security.strippedActiveTags > 0 && (
            <Badge variant="outline" className="border-md-warning/50 bg-md-surface/70 text-md-on-surface">
              {interpolate(t("securityStrippedActive"), { count: book.security.strippedActiveTags })}
            </Badge>
          )}
          {book.security.hasDrmNotice && (
            <Badge variant="outline" className="border-md-warning/50 bg-md-surface/70 text-md-on-surface">
              {t("securityDrmNotice")}
            </Badge>
          )}
        </div>
      )}

      {/* 3 Core Mode Tabs */}
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as EpubTab)} className="w-full">
        <TabsList className="grid w-full grid-cols-3 bg-md-surface-container">
          <TabsTrigger value="reader" className="gap-1.5">
            <BookOpen className="h-4 w-4" aria-hidden="true" />
            <span>{t("tabReader")}</span>
          </TabsTrigger>
          <TabsTrigger value="metadata-images" className="gap-1.5">
            <ImageIcon className="h-4 w-4" aria-hidden="true" />
            <span>{t("tabMetadataImages")}</span>
          </TabsTrigger>
          <TabsTrigger value="markdown-export" className="gap-1.5">
            <FileCode2 className="h-4 w-4" aria-hidden="true" />
            <span>{t("tabMarkdownExport")}</span>
          </TabsTrigger>
        </TabsList>

        {/* ================================================================= */}
        {/* TAB 1: Offline Safe Reader (Zero iframe)                          */}
        {/* ================================================================= */}
        <TabsContent value="reader" className="mt-4 space-y-4">
          {/* Reader Toolbar */}
          <Card className="border-md-outline-variant bg-md-surface-container-low">
            <CardContent className="flex flex-wrap items-center gap-3 p-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setTocOpen((v) => !v)}
                aria-label={t("readerToggleToc")}
                className="gap-1.5"
              >
                {tocOpen ? (
                  <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">{t("readerTocTab")}</span>
              </Button>

              {/* Primary input for Reader tab */}
              <div className="relative min-w-[200px] flex-1">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-md-on-surface-variant"
                  aria-hidden="true"
                />
                <Input
                  data-primary-input
                  aria-label={t("readerSearchLabel")}
                  value={readerSearchQuery}
                  onChange={(e) => setReaderSearchQuery(e.target.value)}
                  placeholder={t("readerSearchPlaceholder")}
                  className="h-9 bg-md-surface pl-8 pr-8 text-sm"
                />
                {readerSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setReaderSearchQuery("")}
                    aria-label={t("readerSearchClear")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-md-on-surface-variant hover:text-md-on-surface"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Typography & Theme Controls */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded-lg border border-md-outline-variant bg-md-surface px-1.5 py-0.5">
                  <span className="px-1 text-xs text-md-on-surface-variant">
                    {t("readerFontSizeLabel")}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setFontSizePx((s) => Math.max(13, s - 1))}
                    className="h-7 px-2 text-xs"
                    aria-label="A-"
                  >
                    A-
                  </Button>
                  <span className="w-8 text-center font-mono text-xs text-md-on-surface">
                    {fontSizePx}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setFontSizePx((s) => Math.min(24, s + 1))}
                    className="h-7 px-2 text-xs"
                    aria-label="A+"
                  >
                    A+
                  </Button>
                </div>

                <Select
                  value={lineHeightVal}
                  onValueChange={(v) => setLineHeightVal(v as "1.5" | "1.75" | "2.0")}
                >
                  <SelectTrigger className="h-9 w-[108px] bg-md-surface text-xs" aria-label={t("readerLineHeightLabel")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1.5">{`${t("readerLineHeightLabel")} 1.5`}</SelectItem>
                    <SelectItem value="1.75">{`${t("readerLineHeightLabel")} 1.75`}</SelectItem>
                    <SelectItem value="2.0">{`${t("readerLineHeightLabel")} 2.0`}</SelectItem>
                  </SelectContent>
                </Select>

                <Button
                  type="button"
                  variant={readerLayout === "double" ? "secondary" : "outline"}
                  size="sm"
                  onClick={() =>
                    setReaderLayout((prev) => (prev === "single" ? "double" : "single"))
                  }
                  className="h-9 gap-1.5 text-xs"
                >
                  <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {readerLayout === "double" ? t("readerLayoutDouble") : t("readerLayoutSingle")}
                  </span>
                </Button>

                <Select
                  value={paperTheme}
                  onValueChange={(v) => setPaperTheme(v as ReaderPaperTheme)}
                >
                  <SelectTrigger className="h-9 w-[124px] bg-md-surface text-xs" aria-label={t("readerThemeSurface")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="surface">{t("readerThemeSurface")}</SelectItem>
                    <SelectItem value="warm">{t("readerThemeWarm")}</SelectItem>
                    <SelectItem value="contrast">{t("readerThemeContrast")}</SelectItem>
                    <SelectItem value="inverse">{t("readerThemeInverse")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          {!book || !activeChapter ? (
            <Card className="border-dashed border-md-outline-variant bg-md-surface-container-low">
              <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
                <BookOpen className="h-10 w-10 text-md-on-surface-variant" aria-hidden="true" />
                <h2 className="text-base font-semibold text-md-on-surface">{t("readerEmptyTitle")}</h2>
                <p className="max-w-md text-sm text-md-on-surface-variant">{t("readerEmptyDesc")}</p>
                <Button type="button" onClick={handleLoadSample} className="mt-1 gap-1.5">
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  {t("loadSampleBtn")}
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              {/* Collapsible TOC & Search Sidebar */}
              {tocOpen && (
                <Card className="border-md-outline-variant bg-md-surface-container-low lg:col-span-4 xl:col-span-3">
                  <CardHeader className="space-y-2 p-3 pb-2">
                    <div className="flex items-center gap-1 rounded-lg bg-md-surface-container p-1">
                      <button
                        type="button"
                        onClick={() => setTocPaneMode("toc")}
                        className={`flex-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                          tocPaneMode === "toc"
                            ? "bg-md-surface text-md-on-surface shadow-sm"
                            : "text-md-on-surface-variant hover:text-md-on-surface"
                        }`}
                      >
                        {t("readerTocTab")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setTocPaneMode("spine")}
                        className={`flex-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                          tocPaneMode === "spine"
                            ? "bg-md-surface text-md-on-surface shadow-sm"
                            : "text-md-on-surface-variant hover:text-md-on-surface"
                        }`}
                      >
                        {t("readerSpineTab")}
                      </button>
                    </div>
                  </CardHeader>
                  <CardContent className="max-h-[68vh] overflow-y-auto p-3 pt-1">
                    {readerSearchQuery.trim() ? (
                      <div className="space-y-2">
                        {searchHits.length > 0 ? (
                          <>
                            <p className="text-xs font-medium text-md-primary">
                              {interpolate(t("readerSearchHits"), {
                                chapters: searchHits.length,
                                matches: totalSearchMatches,
                              })}
                            </p>
                            <div className="space-y-1.5">
                              {searchHits.map((hit) => (
                                <button
                                  key={hit.chapterIndex}
                                  type="button"
                                  onClick={() => setActiveChapterIndex(hit.chapterIndex)}
                                  className={`w-full rounded-lg border p-2 text-left text-xs transition-colors ${
                                    hit.chapterIndex === activeChapter.index
                                      ? "border-md-primary bg-md-primary-container/50 text-md-on-surface"
                                      : "border-md-outline-variant bg-md-surface text-md-on-surface hover:bg-md-surface-container-high"
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2 font-medium">
                                    <span className="truncate">{hit.chapterTitle}</span>
                                    <Badge variant="secondary" className="shrink-0 text-[10px]">
                                      {hit.matchCount}
                                    </Badge>
                                  </div>
                                  <p className="mt-1 line-clamp-2 text-[11px] text-md-on-surface-variant">
                                    {hit.snippet}
                                  </p>
                                </button>
                              ))}
                            </div>
                          </>
                        ) : (
                          <p className="py-6 text-center text-xs text-md-on-surface-variant">
                            {interpolate(t("readerSearchNoHits"), {
                              query: readerSearchQuery.trim(),
                            })}
                          </p>
                        )}
                      </div>
                    ) : tocPaneMode === "toc" ? (
                      <TocBranch
                        items={book.toc}
                        depth={0}
                        activeChapterIndex={activeChapter.index}
                        onNavigate={handleNavigateFromToc}
                      />
                    ) : (
                      <ul className="space-y-1">
                        {book.chapters.map((ch) => (
                          <li key={ch.idref}>
                            <button
                              type="button"
                              onClick={() => setActiveChapterIndex(ch.index)}
                              className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                                ch.index === activeChapter.index
                                  ? "bg-md-secondary-container font-medium text-md-on-secondary-container"
                                  : "text-md-on-surface hover:bg-md-surface-container-high"
                              }`}
                            >
                              <span className="w-5 shrink-0 font-mono text-[11px] text-md-on-surface-variant">
                                {ch.index + 1}
                              </span>
                              <span className="min-w-0 flex-1 truncate">{ch.title}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </CardContent>
                </Card>
              )}

              {/* Chapter Reading Pane (ZERO iframe, DOMPurify sanitized HTML) */}
              <div className={tocOpen ? "lg:col-span-8 xl:col-span-9" : "lg:col-span-12"}>
                <div className={`rounded-2xl border transition-colors ${paperThemeClass}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-md-outline-variant/60 px-5 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{activeChapter.title}</p>
                      <p className="text-xs opacity-75">
                        {interpolate(t("readerChapterIndicator"), {
                          current: activeChapter.index + 1,
                          total: book.chapters.length,
                        })}
                        {" · "}
                        {interpolate(t("readerChapterWords"), {
                          words: activeChapter.wordCount,
                          tokens: activeChapter.estimatedTokens,
                        })}
                      </p>
                    </div>
                    <SendToMenu
                      value={activeChapterMarkdown}
                      source="epub-toolkit-reader-chapter"
                      filename={`${book.baseName}-ch${activeChapter.index + 1}.md`}
                      disabled={!activeChapterMarkdown}
                    />
                  </div>

                  <div className="max-h-[65vh] overflow-y-auto px-6 py-6 sm:px-10">
                    {renderedChapterHtml ? (
                      <article
                        ref={readerArticleRef}
                        onClick={handleReaderLinkClick}
                        style={{
                          fontSize: `${fontSizePx}px`,
                          lineHeight: Number(lineHeightVal),
                        }}
                        className={`epub-reader-content mx-auto max-w-none break-words [&_a]:underline [&_a]:decoration-md-primary [&_a]:underline-offset-2 [&_blockquote]:my-4 [&_blockquote]:border-l-4 [&_blockquote]:border-md-primary [&_blockquote]:pl-4 [&_blockquote]:italic [&_code]:rounded [&_code]:bg-md-surface-container-high [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.9em] [&_code]:text-md-on-surface [&_figcaption]:mt-2 [&_figcaption]:text-center [&_figcaption]:text-xs [&_figcaption]:opacity-75 [&_figure]:my-5 [&_h1]:mb-4 [&_h1]:mt-2 [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:mb-3 [&_h2]:mt-6 [&_h2]:text-xl [&_h2]:font-semibold [&_h3]:mb-2 [&_h3]:mt-5 [&_h3]:text-lg [&_h3]:font-semibold [&_img]:mx-auto [&_img]:my-4 [&_img]:max-h-[480px] [&_img]:max-w-full [&_img]:rounded-lg [&_img]:border [&_img]:border-md-outline-variant [&_li]:my-1 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-3 [&_pre]:my-4 [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:bg-md-surface-container-high [&_pre]:p-4 [&_pre]:text-md-on-surface [&_table]:my-4 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-md-outline-variant [&_td]:px-3 [&_td]:py-2 [&_th]:border [&_th]:border-md-outline-variant [&_th]:bg-md-surface-container [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold [&_th]:text-md-on-surface [&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6 ${
                          readerLayout === "double" ? "md:columns-2 md:gap-10" : "max-w-3xl"
                        }`}
                        dangerouslySetInnerHTML={{ __html: renderedChapterHtml }}
                      />
                    ) : (
                      <p className="py-12 text-center text-sm opacity-75">
                        {t("readerChapterNoText")}
                      </p>
                    )}
                  </div>

                  {/* Chapter Footer Nav */}
                  <div className="flex items-center justify-between border-t border-md-outline-variant/60 px-5 py-3">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={activeChapter.index <= 0}
                      onClick={() => setActiveChapterIndex((i) => Math.max(0, i - 1))}
                      className="gap-1.5"
                    >
                      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                      {t("readerPrevChapter")}
                    </Button>
                    <span className="text-xs opacity-75">
                      {interpolate(t("readerChapterIndicator"), {
                        current: activeChapter.index + 1,
                        total: book.chapters.length,
                      })}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={activeChapter.index >= book.chapters.length - 1}
                      onClick={() =>
                        setActiveChapterIndex((i) => Math.min(book.chapters.length - 1, i + 1))
                      }
                      className="gap-1.5"
                    >
                      {t("readerNextChapter")}
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </TabsContent>

        {/* ================================================================= */}
        {/* TAB 2: OPF Metadata, Spine Structure & HD Images                  */}
        {/* ================================================================= */}
        <TabsContent value="metadata-images" className="mt-4 space-y-4">
          {/* Primary filter bar for Metadata & Images tab */}
          <Card className="border-md-outline-variant bg-md-surface-container-low">
            <CardContent className="flex flex-wrap items-center gap-3 p-3">
              <div className="relative min-w-[220px] flex-1">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-md-on-surface-variant"
                  aria-hidden="true"
                />
                <Input
                  data-primary-input
                  aria-label={t("metaFilterLabel")}
                  value={imageFilterQuery}
                  onChange={(e) => setImageFilterQuery(e.target.value)}
                  placeholder={t("metaFilterPlaceholder")}
                  className="h-9 bg-md-surface pl-8 text-sm"
                />
              </div>
              {book && book.images.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleDownloadAllImagesZip}
                    className="gap-1.5"
                  >
                    <Archive className="h-4 w-4" aria-hidden="true" />
                    {t("imagesDownloadAllZip")}
                  </Button>
                  <SendToMenu
                    value={imagesZipFile}
                    source="epub-toolkit-images-zip"
                    filename={imagesZipFile?.name ?? `${book.baseName}-images.zip`}
                    disabled={!imagesZipFile}
                  />
                </div>
              )}
            </CardContent>
          </Card>

          {!book ? (
            <Card className="border-dashed border-md-outline-variant bg-md-surface-container-low">
              <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
                <Info className="h-10 w-10 text-md-on-surface-variant" aria-hidden="true" />
                <h2 className="text-base font-semibold text-md-on-surface">{t("readerEmptyTitle")}</h2>
                <p className="max-w-md text-sm text-md-on-surface-variant">{t("readerEmptyDesc")}</p>
                <Button type="button" onClick={handleLoadSample} className="mt-1 gap-1.5">
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  {t("loadSampleBtn")}
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              {/* Dublin Core Metadata & Resource Distribution */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <Card className="border-md-outline-variant bg-md-surface-container-low lg:col-span-7">
                  <CardHeader className="pb-3">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Info className="h-4 w-4 text-md-primary" aria-hidden="true" />
                      {t("metaCardTitle")}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="flex flex-col gap-4 sm:flex-row">
                      {coverUrl && (
                        <div className="shrink-0">
                          <img
                            src={coverUrl}
                            alt={book.metadata.title}
                            className="h-40 w-28 rounded-lg border border-md-outline-variant object-cover shadow-sm"
                          />
                        </div>
                      )}
                      <dl className="grid flex-1 grid-cols-1 gap-x-4 gap-y-2 text-xs sm:grid-cols-2">
                        <div>
                          <dt className="text-md-on-surface-variant">{t("metaFieldTitle")}</dt>
                          <dd className="font-medium text-md-on-surface">{book.metadata.title}</dd>
                        </div>
                        <div>
                          <dt className="text-md-on-surface-variant">{t("metaFieldAuthor")}</dt>
                          <dd className="font-medium text-md-on-surface">
                            {book.metadata.author || t("metaUnknownValue")}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-md-on-surface-variant">{t("metaFieldLanguage")}</dt>
                          <dd className="font-mono text-md-on-surface">{book.metadata.language}</dd>
                        </div>
                        <div>
                          <dt className="text-md-on-surface-variant">{t("metaFieldPublisher")}</dt>
                          <dd className="text-md-on-surface">
                            {book.metadata.publisher || t("metaUnknownValue")}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-md-on-surface-variant">{t("metaFieldIdentifier")}</dt>
                          <dd className="break-all font-mono text-md-on-surface">
                            {book.metadata.identifier || t("metaUnknownValue")}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-md-on-surface-variant">{t("metaFieldDate")}</dt>
                          <dd className="font-mono text-md-on-surface">
                            {book.metadata.date || t("metaUnknownValue")}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-md-on-surface-variant">{t("metaFieldVersion")}</dt>
                          <dd className="font-mono text-md-on-surface">
                            {`EPUB ${book.metadata.epubVersion}`}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-md-on-surface-variant">{t("metaFieldOpfPath")}</dt>
                          <dd className="break-all font-mono text-md-on-surface">{book.opfPath}</dd>
                        </div>
                      </dl>
                    </div>

                    {book.metadata.subjects.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-xs text-md-on-surface-variant">
                          {t("metaFieldSubjects")}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {book.metadata.subjects.map((subj) => (
                            <Badge
                              key={subj}
                              variant="secondary"
                              className="bg-md-secondary-container text-md-on-secondary-container"
                            >
                              {subj}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    )}

                    {book.metadata.description && (
                      <div className="space-y-1">
                        <p className="text-xs text-md-on-surface-variant">
                          {t("metaFieldDescription")}
                        </p>
                        <p className="rounded-xl bg-md-surface p-3 text-xs leading-relaxed text-md-on-surface">
                          {book.metadata.description}
                        </p>
                      </div>
                    )}
                  </CardContent>
                </Card>

                <Card className="border-md-outline-variant bg-md-surface-container-low lg:col-span-5">
                  <CardHeader className="pb-3">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Layers className="h-4 w-4 text-md-primary" aria-hidden="true" />
                      {t("resourcesCardTitle")}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    <p className="text-md-on-surface-variant">
                      {interpolate(t("resourceTotalUnpacked"), {
                        size: formatByteSize(book.resources.totalUnpackedBytes),
                        entries: book.resources.totalEntries,
                      })}
                    </p>
                    <div className="space-y-2">
                      {[
                        {
                          label: interpolate(t("resourceChapters"), {
                            count: book.resources.chaptersCount,
                          }),
                          bytes: book.resources.chaptersBytes,
                          barClass: "bg-md-primary",
                        },
                        {
                          label: interpolate(t("resourceImages"), {
                            count: book.resources.imagesCount,
                          }),
                          bytes: book.resources.imagesBytes,
                          barClass: "bg-md-tertiary",
                        },
                        {
                          label: interpolate(t("resourceStyles"), {
                            count: book.resources.stylesCount,
                          }),
                          bytes: book.resources.stylesBytes,
                          barClass: "bg-md-secondary",
                        },
                        {
                          label: interpolate(t("resourceFonts"), {
                            count: book.resources.fontsCount,
                          }),
                          bytes: book.resources.fontsBytes,
                          barClass: "bg-md-primary/70",
                        },
                        {
                          label: interpolate(t("resourceOther"), {
                            count: book.resources.otherCount,
                          }),
                          bytes: book.resources.otherBytes,
                          barClass: "bg-md-outline",
                        },
                      ].map((row) => {
                        const pct =
                          book.resources.totalUnpackedBytes > 0
                            ? Math.round((row.bytes / book.resources.totalUnpackedBytes) * 100)
                            : 0
                        return (
                          <div key={row.label} className="space-y-1">
                            <div className="flex items-center justify-between text-md-on-surface">
                              <span>{row.label}</span>
                              <span className="font-mono text-md-on-surface-variant">
                                {`${formatByteSize(row.bytes)} (${pct}%)`}
                              </span>
                            </div>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-md-surface-container-highest">
                              <div
                                className={`h-full rounded-full ${row.barClass}`}
                                style={{ width: `${Math.max(pct > 0 ? 3 : 0, pct)}%` }}
                              />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Extracted Safe Raster Images Gallery */}
              <Card className="border-md-outline-variant bg-md-surface-container-low">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <FileImage className="h-4 w-4 text-md-primary" aria-hidden="true" />
                    {interpolate(t("imagesCardTitle"), { count: filteredImages.length })}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {book.images.length === 0 ? (
                    <p className="py-8 text-center text-sm text-md-on-surface-variant">
                      {t("imagesEmpty")}
                    </p>
                  ) : filteredImages.length === 0 ? (
                    <p className="py-8 text-center text-sm text-md-on-surface-variant">
                      {t("imagesFilterEmpty")}
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                      {filteredImages.map((img) => {
                        const url = imageUrlMap.get(img.id)
                        const imgFile = imageFilesById.get(img.id)
                        return (
                          <div
                            key={img.id}
                            className="flex flex-col overflow-hidden rounded-xl border border-md-outline-variant bg-md-surface"
                          >
                            <div className="relative flex h-40 items-center justify-center bg-md-surface-container p-2">
                              {url ? (
                                <img
                                  src={url}
                                  alt={img.filename}
                                  className="max-h-full max-w-full rounded object-contain"
                                />
                              ) : (
                                <FileImage className="h-8 w-8 text-md-on-surface-variant" />
                              )}
                              {img.isCover && (
                                <Badge className="absolute left-2 top-2 bg-md-primary text-md-on-primary text-[10px]">
                                  {t("imagesCoverBadge")}
                                </Badge>
                              )}
                            </div>
                            <div className="flex flex-1 flex-col justify-between gap-2 p-3">
                              <div className="space-y-1">
                                <p className="truncate font-mono text-xs font-medium text-md-on-surface">
                                  {img.filename}
                                </p>
                                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-md-on-surface-variant">
                                  <Badge variant="outline" className="text-[10px] uppercase">
                                    {img.extension}
                                  </Badge>
                                  <span>{formatByteSize(img.size)}</span>
                                  {img.width && img.height && (
                                    <span>
                                      {interpolate(t("imagesDimensions"), {
                                        width: img.width,
                                        height: img.height,
                                      })}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 pt-1">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => handleDownloadSingleImage(img)}
                                  className="h-8 flex-1 gap-1.5 text-xs"
                                >
                                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                  {t("imagesDownloadSingle")}
                                </Button>
                                <SendToMenu
                                  value={imgFile}
                                  source={`epub-toolkit-image-${img.id}`}
                                  filename={img.filename}
                                  disabled={!imgFile}
                                  compact
                                />
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Spine Table */}
              <Card className="border-md-outline-variant bg-md-surface-container-low">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <ListTree className="h-4 w-4 text-md-primary" aria-hidden="true" />
                    {interpolate(t("spineTableTitle"), { count: book.chapters.length })}
                  </CardTitle>
                </CardHeader>
                <CardContent className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-md-outline-variant text-md-on-surface-variant">
                        <th className="py-2 pr-3 font-medium">{t("spineColIndex")}</th>
                        <th className="py-2 pr-3 font-medium">{t("spineColTitle")}</th>
                        <th className="py-2 pr-3 font-medium">{t("spineColPath")}</th>
                        <th className="py-2 pr-3 text-right font-medium">{t("spineColWords")}</th>
                        <th className="py-2 pr-3 text-right font-medium">{t("spineColSize")}</th>
                        <th className="py-2 text-right font-medium" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-md-outline-variant/60">
                      {book.chapters.map((ch) => (
                        <tr key={ch.idref} className="text-md-on-surface">
                          <td className="py-2 pr-3 font-mono text-md-on-surface-variant">
                            {ch.index + 1}
                          </td>
                          <td className="py-2 pr-3 font-medium">{ch.title}</td>
                          <td className="py-2 pr-3 font-mono text-md-on-surface-variant">
                            {ch.path}
                          </td>
                          <td className="py-2 pr-3 text-right font-mono">{ch.wordCount}</td>
                          <td className="py-2 pr-3 text-right font-mono text-md-on-surface-variant">
                            {formatByteSize(ch.byteSize)}
                          </td>
                          <td className="py-2 text-right">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setActiveChapterIndex(ch.index)
                                setActiveTab("reader")
                              }}
                              className="h-7 px-2 text-xs"
                            >
                              {t("spineJumpBtn")}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>
            </div>
          )}
        </TabsContent>

        {/* ================================================================= */}
        {/* TAB 3: Batch Markdown Chapter Export for RAG                      */}
        {/* ================================================================= */}
        <TabsContent value="markdown-export" className="mt-4 space-y-4">
          {/* Primary filter bar for Markdown Export tab */}
          <Card className="border-md-outline-variant bg-md-surface-container-low">
            <CardContent className="flex flex-wrap items-center gap-3 p-3">
              <div className="relative min-w-[220px] flex-1">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-md-on-surface-variant"
                  aria-hidden="true"
                />
                <Input
                  data-primary-input
                  aria-label={t("exportFilterLabel")}
                  value={exportFilterQuery}
                  onChange={(e) => setExportFilterQuery(e.target.value)}
                  placeholder={t("exportFilterPlaceholder")}
                  className="h-9 bg-md-surface pl-8 text-sm"
                />
              </div>
              {book && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleSelectAllChapters}
                    className="h-8 gap-1 text-xs"
                  >
                    <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("exportSelectAll")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleDeselectAllChapters}
                    className="h-8 gap-1 text-xs"
                  >
                    <Square className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("exportDeselectAll")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleInvertChapterSelection}
                    className="h-8 text-xs"
                  >
                    {t("exportInvertSelection")}
                  </Button>
                  <Badge variant="secondary" className="bg-md-secondary-container text-md-on-secondary-container">
                    {interpolate(t("exportSelectedSummary"), {
                      selected: orderedSelectedIndices.length,
                      total: book.chapters.length,
                    })}
                  </Badge>
                </div>
              )}
            </CardContent>
          </Card>

          {!book ? (
            <Card className="border-dashed border-md-outline-variant bg-md-surface-container-low">
              <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
                <FileText className="h-10 w-10 text-md-on-surface-variant" aria-hidden="true" />
                <h2 className="text-base font-semibold text-md-on-surface">
                  {t("exportEmptyTitle")}
                </h2>
                <p className="max-w-md text-sm text-md-on-surface-variant">
                  {t("exportEmptyDesc")}
                </p>
                <Button type="button" onClick={handleLoadSample} className="mt-1 gap-1.5">
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  {t("loadSampleBtn")}
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              {/* Left Column: Chapter Checklist + Options */}
              <div className="space-y-4 lg:col-span-5">
                <Card className="border-md-outline-variant bg-md-surface-container-low">
                  <CardContent className="max-h-[340px] space-y-1.5 overflow-y-auto p-3">
                    {filteredExportChapters.map((ch) => {
                      const checked = selectedChapterIndices.has(ch.index)
                      return (
                        <label
                          key={ch.idref}
                          className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 text-xs transition-colors ${
                            checked
                              ? "border-md-primary/50 bg-md-primary-container/35 text-md-on-surface"
                              : "border-md-outline-variant bg-md-surface text-md-on-surface hover:bg-md-surface-container-high"
                          }`}
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={() => toggleChapterSelected(ch.index)}
                            className="mt-0.5"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">
                              {`${String(ch.index + 1).padStart(2, "0")}. ${ch.title}`}
                            </p>
                            <p className="mt-0.5 font-mono text-[11px] text-md-on-surface-variant">
                              {interpolate(t("readerChapterWords"), {
                                words: ch.wordCount,
                                tokens: ch.estimatedTokens,
                              })}
                            </p>
                          </div>
                        </label>
                      )
                    })}
                  </CardContent>
                </Card>

                <Card className="border-md-outline-variant bg-md-surface-container-low">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm">{t("exportOptionsTitle")}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    <div className="flex items-center justify-between gap-3">
                      <Label htmlFor="epub-opt-frontmatter" className="cursor-pointer text-xs">
                        {t("exportIncludeFrontmatter")}
                      </Label>
                      <Switch
                        id="epub-opt-frontmatter"
                        checked={exportOptions.includeFrontmatter}
                        onCheckedChange={(checked) =>
                          updateExportOptions({ includeFrontmatter: checked })
                        }
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <Label htmlFor="epub-opt-blanks" className="cursor-pointer text-xs">
                        {t("exportCollapseBlankLines")}
                      </Label>
                      <Switch
                        id="epub-opt-blanks"
                        checked={exportOptions.collapseBlankLines}
                        onCheckedChange={(checked) =>
                          updateExportOptions({ collapseBlankLines: checked })
                        }
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <Label htmlFor="epub-opt-images" className="cursor-pointer text-xs">
                        {t("exportIncludeImageRefs")}
                      </Label>
                      <Switch
                        id="epub-opt-images"
                        checked={exportOptions.includeImageRefs}
                        onCheckedChange={(checked) =>
                          updateExportOptions({ includeImageRefs: checked })
                        }
                      />
                    </div>
                    <div className="space-y-1.5 pt-1">
                      <Label className="text-xs text-md-on-surface-variant">
                        {t("exportSeparatorLabel")}
                      </Label>
                      <Select
                        value={exportOptions.chapterSeparator}
                        onValueChange={(v) =>
                          updateExportOptions({ chapterSeparator: v as "hr" | "blank" })
                        }
                      >
                        <SelectTrigger className="h-9 bg-md-surface text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="hr">{t("exportSeparatorHr")}</SelectItem>
                          <SelectItem value="blank">{t("exportSeparatorBlank")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Right Column: RAG Stats + Live Preview + Export Actions */}
              <div className="space-y-4 lg:col-span-7">
                {/* RAG Metrics */}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {[
                    {
                      label: t("exportStatsChapters"),
                      value: `${orderedSelectedIndices.length}/${book.chapters.length}`,
                    },
                    { label: t("exportStatsWords"), value: ragStats.words.toLocaleString() },
                    { label: t("exportStatsChars"), value: ragStats.chars.toLocaleString() },
                    {
                      label: t("exportStatsTokens"),
                      value: `~${ragStats.estimatedTokens.toLocaleString()}`,
                    },
                  ].map((metric) => (
                    <Card
                      key={metric.label}
                      className="border-md-outline-variant bg-md-surface-container-low"
                    >
                      <CardContent className="p-3">
                        <p className="text-[11px] text-md-on-surface-variant">{metric.label}</p>
                        <p className="mt-1 font-mono text-lg font-semibold text-md-on-surface">
                          {metric.value}
                        </p>
                      </CardContent>
                    </Card>
                  ))}
                </div>

                {/* Live Preview & Actions */}
                <Card className="border-md-outline-variant bg-md-surface-container-low">
                  <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
                    <div className="flex items-center gap-1 rounded-lg bg-md-surface-container p-1">
                      <button
                        type="button"
                        onClick={() => setExportPreviewMode("md")}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                          exportPreviewMode === "md"
                            ? "bg-md-surface text-md-on-surface shadow-sm"
                            : "text-md-on-surface-variant hover:text-md-on-surface"
                        }`}
                      >
                        {t("exportPreviewTabMd")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setExportPreviewMode("txt")}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                          exportPreviewMode === "txt"
                            ? "bg-md-surface text-md-on-surface shadow-sm"
                            : "text-md-on-surface-variant hover:text-md-on-surface"
                        }`}
                      >
                        {t("exportPreviewTabTxt")}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!activeExportText}
                        onClick={() => void handleCopyExportText()}
                        className="h-8 gap-1.5 text-xs"
                      >
                        {copiedKey === "export" ? (
                          <Check className="h-3.5 w-3.5 text-md-primary" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {t("exportCopyBtn")}
                      </Button>
                      <SendToMenu
                        value={mergedMarkdown}
                        source="epub-toolkit-rag-markdown"
                        filename={`${book.baseName}.md`}
                        disabled={!mergedMarkdown}
                      />
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-3">
                    {orderedSelectedIndices.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-md-outline-variant bg-md-surface py-12 text-center text-xs text-md-on-surface-variant">
                        {t("exportNoSelectionHint")}
                      </div>
                    ) : (
                      <Textarea
                        readOnly
                        aria-label={t("exportPreviewLabel")}
                        value={activeExportText}
                        rows={14}
                        className="resize-y bg-md-surface font-mono text-xs leading-relaxed"
                      />
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Button
                        type="button"
                        size="sm"
                        disabled={orderedSelectedIndices.length === 0}
                        onClick={handleExportChaptersZip}
                        className="gap-1.5"
                      >
                        <Archive className="h-4 w-4" aria-hidden="true" />
                        {t("exportDownloadZipBtn")}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={!mergedMarkdown}
                        onClick={() => handleDownloadMergedFile("md")}
                        className="gap-1.5"
                      >
                        <Download className="h-4 w-4" aria-hidden="true" />
                        {t("exportDownloadMdBtn")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!mergedPlainText}
                        onClick={() => handleDownloadMergedFile("txt")}
                        className="gap-1.5"
                      >
                        <FileText className="h-4 w-4" aria-hidden="true" />
                        {t("exportDownloadTxtBtn")}
                      </Button>
                      <SendToMenu
                        value={mergedPlainText}
                        source="epub-toolkit-rag-text"
                        filename={`${book.baseName}.txt`}
                        disabled={!mergedPlainText}
                      />
                      {chaptersZipFile && (
                        <SendToMenu
                          value={chaptersZipFile}
                          source="epub-toolkit-chapters-zip"
                          filename={chaptersZipFile.name}
                        />
                      )}
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
