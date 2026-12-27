"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import {
  AlertTriangle,
  Archive,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FileImage,
  FileText,
  Folder,
  FolderArchive,
  FolderOpen,
  HardDrive,
  KeyRound,
  Layers,
  Loader2,
  PackageOpen,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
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
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useObjectUrl } from "@/hooks/use-object-url"
import { usePasteFiles } from "@/hooks/use-paste-files"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import {
  convertArchiveSessionToZip,
  extractSelectedEntriesAsZip,
  extractSingleArchiveEntry,
  inspectArchiveFile,
  normalizeArchiveError,
  switchSessionEncoding,
  type ArchiveTaskProgress,
  type ConvertToZipResult,
  type LoadedArchiveSession,
} from "@/lib/archive-extractor-client"
import {
  ARCHIVE_EXTRACTOR_LIMITS,
  ARCHIVE_NAME_ENCODINGS,
  buildArchiveFolderTree,
  buildConvertedZipFileName,
  classifyPreviewKind,
  createSampleTarGzArchive,
  detectSafeRasterMime,
  filterArchiveEntries,
  formatByteSize,
  getFormatLabel,
  unwrapIncomingArchiveFile,
  validateArchiveFile,
  type ArchiveEntryRecord,
  type ArchiveExtractorErrorCode,
  type ArchiveNameEncoding,
  type ArchivePreviewKind,
  type ArchiveTreeNode,
  type ZipCompressionLevel,
} from "@/lib/archive-extractor-tools"
import { copyTextToClipboard } from "@/lib/clipboard"
import { zhArchiveExtractor } from "@/lib/translations/zh-namespaces/archiveExtractor"

type ArchiveTab = "browse" | "extract" | "to-zip"

const ARCHIVE_FILE_ACCEPT =
  ".7z,.rar,.tar,.tar.gz,.tgz,.tar.xz,.txz,.tar.bz2,.tbz2,.tbz,.tar.zst,.tzst,.tar.zstd,.gz,.gzip,.xz,.zst,.zstd,.bz2,.zip,.cab,.cpio,.iso,application/zip,application/x-zip-compressed,application/x-7z-compressed,application/vnd.rar,application/x-rar-compressed,application/x-tar,application/gzip,application/x-gzip,application/x-xz,application/x-bzip2,application/zstd,application/octet-stream"

const PAGE_SIZE = 50

interface PreviewState {
  entry: ArchiveEntryRecord
  kind: ArchivePreviewKind
  file: File
  textContent: string | null
  truncated: boolean
  imageBlob: Blob | null
}

interface ExtractOutputState {
  mode: "single" | "bundle"
  file: File
  fileCount: number
  size: number
  renamedDuplicates: number
}

function resolveFeatureTab(rawFeature: string | undefined): ArchiveTab | null {
  if (!rawFeature) return null
  const normalized = rawFeature.trim().toLowerCase()
  if (normalized === "browse" || normalized === "preview" || normalized === "tree") {
    return "browse"
  }
  if (normalized === "extract" || normalized === "unpack" || normalized === "select") {
    return "extract"
  }
  if (normalized === "to-zip" || normalized === "tozip" || normalized === "convert" || normalized === "zip") {
    return "to-zip"
  }
  return null
}

function getEncodingLabel(t: (key: string) => string, encoding: ArchiveNameEncoding): string {
  switch (encoding) {
    case "auto":
      return t("encodingAuto")
    case "utf-8":
      return t("encodingUtf8")
    case "gb18030":
      return t("encodingGb18030")
    case "big5":
      return t("encodingBig5")
    case "shift_jis":
      return t("encodingShiftJis")
    case "euc-kr":
      return t("encodingEucKr")
    case "windows-1252":
      return t("encodingWindows1252")
  }
}

function resolveErrorCopy(
  t: (key: string) => string,
  code: ArchiveExtractorErrorCode,
): { title: string; description: string } {
  return {
    title: t(`errorTitle_${code}`),
    description: t(`errorDesc_${code}`),
  }
}

function FolderTreeBranch({
  node,
  depth,
  selectedFolder,
  onSelectFolder,
  rootLabel,
}: {
  node: ArchiveTreeNode
  depth: number
  selectedFolder: string
  onSelectFolder: (path: string) => void
  rootLabel: string
}) {
  const isSelected = selectedFolder === node.path
  const label = node.path === "" ? rootLabel : node.name
  return (
    <div>
      <button
        type="button"
        onClick={() => onSelectFolder(node.path)}
        style={{ paddingLeft: `${Math.min(depth, 6) * 14 + 8}px` }}
        className={`flex w-full items-center gap-2 rounded-lg py-1.5 pr-2 text-left text-xs transition-colors ${
          isSelected
            ? "bg-md-secondary-container font-medium text-md-on-secondary-container"
            : "text-md-on-surface hover:bg-md-surface-container-high"
        }`}
      >
        {isSelected ? (
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-md-primary" />
        ) : (
          <Folder className="h-3.5 w-3.5 shrink-0 text-md-on-surface-variant" />
        )}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="shrink-0 font-mono text-[11px] text-md-on-surface-variant">
          {node.fileCount}
        </span>
      </button>
      {node.children.length > 0 && (
        <div className="space-y-0.5">
          {node.children.map((child) => (
            <FolderTreeBranch
              key={child.path}
              node={child}
              depth={depth + 1}
              selectedFolder={selectedFolder}
              onSelectFolder={onSelectFolder}
              rootLabel={rootLabel}
            />
          ))}
        </div>
      )}
    </div>
  )
}

export default function ArchiveExtractorPage() {
  const t = useTranslations("archiveExtractor", zhArchiveExtractor)
  const runtimeParams = useToolRuntimeParams()
  const { toast } = useToast()

  const [activeTab, setActiveTab] = useState<ArchiveTab>(
    () => resolveFeatureTab(runtimeParams?.feature) ?? "browse",
  )

  // Session & archive state
  const [session, setSession] = useState<LoadedArchiveSession | null>(null)
  const [pendingEncryptedFile, setPendingEncryptedFile] = useState<File | null>(null)
  const [encoding, setEncoding] = useState<ArchiveNameEncoding>("auto")
  const [archivePassword, setArchivePassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)

  // Browse / filter state
  const [selectedFolder, setSelectedFolder] = useState("")
  const [searchQuery, setSearchQuery] = useState("")
  const [onlyRisky, setOnlyRisky] = useState(false)
  const [showDirectories, setShowDirectories] = useState(false)
  const [page, setPage] = useState(0)

  // Selection & preview state
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set())
  const [previewState, setPreviewState] = useState<PreviewState | null>(null)

  // Extract & To-ZIP state
  const [extractLevel, setExtractLevel] = useState<ZipCompressionLevel>(6)
  const [extractResult, setExtractResult] = useState<ExtractOutputState | null>(null)
  const [toZipLevel, setToZipLevel] = useState<ZipCompressionLevel>(6)
  const [toZipOutputName, setToZipOutputName] = useState("")
  const [toZipResult, setToZipResult] = useState<ConvertToZipResult | null>(null)

  // Task progress / error / cancel state
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<ArchiveTaskProgress | null>(null)
  const [errorState, setErrorState] = useState<{
    code: ArchiveExtractorErrorCode
    detail?: string
  } | null>(null)
  const [cancelledNotice, setCancelledNotice] = useState(false)

  const taskSeqRef = useRef(0)
  const abortControllerRef = useRef<AbortController | null>(null)
  const downloadTimersRef = useRef<Map<ReturnType<typeof setTimeout>, string>>(new Map())

  const previewImageUrl = useObjectUrl(previewState?.imageBlob ?? null)

  // Sync deep-linked ?feature= param
  useEffect(() => {
    const resolved = resolveFeatureTab(runtimeParams?.feature)
    if (resolved) setActiveTab(resolved)
  }, [runtimeParams?.feature])

  // Cleanup active worker & pending download Object URLs on unmount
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

  const supersedeActiveTask = useCallback(() => {
    taskSeqRef.current += 1
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
    return taskSeqRef.current
  }, [])

  const handleCancelActiveTask = useCallback(() => {
    taskSeqRef.current += 1
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
    setRunning(false)
    setProgress(null)
    setCancelledNotice(true)
  }, [])

  const clearOutputsAndSelection = useCallback(() => {
    setSelectedIds(new Set())
    setPreviewState(null)
    setExtractResult(null)
    setToZipResult(null)
  }, [])

  const clearAllArchiveState = useCallback(() => {
    supersedeActiveTask()
    setSession(null)
    setPendingEncryptedFile(null)
    setArchivePassword("")
    setShowPassword(false)
    setSelectedFolder("")
    setSearchQuery("")
    setOnlyRisky(false)
    setPage(0)
    setToZipOutputName("")
    clearOutputsAndSelection()
    setRunning(false)
    setProgress(null)
    setErrorState(null)
    setCancelledNotice(false)
  }, [clearOutputsAndSelection, supersedeActiveTask])

  const loadArchiveFile = useCallback(
    async (
      file: File,
      options: {
        password?: string
        keepPassword?: boolean
        useLibarchiveForZip?: boolean
        nextEncoding?: ArchiveNameEncoding
        silentInvalidToast?: boolean
      } = {},
    ) => {
      // Security & state hygiene: validate BEFORE clearing any existing valid archive!
      try {
        validateArchiveFile(file)
      } catch (error) {
        const normalized = normalizeArchiveError(error)
        setErrorState({ code: normalized.code, detail: normalized.detail })
        setCancelledNotice(false)
        if (!options.silentInvalidToast && session) {
          toast({ title: t("invalidFileKeptToast"), variant: "destructive" })
        }
        return
      }

      const seq = supersedeActiveTask()
      const controller = new AbortController()
      abortControllerRef.current = controller

      const isDifferentFile =
        !options.keepPassword &&
        (!session ||
          session.file.name !== file.name ||
          session.file.size !== file.size ||
          session.file.lastModified !== file.lastModified)

      const effectiveEncoding = options.nextEncoding ?? (isDifferentFile ? "auto" : encoding)

      setRunning(true)
      setProgress({ stage: "reading", current: 0, total: 1 })
      setErrorState(null)
      setCancelledNotice(false)

      try {
        const loaded = await inspectArchiveFile(
          file,
          {
            encoding: effectiveEncoding,
            password: options.password,
            useLibarchiveForZip: options.useLibarchiveForZip,
          },
          {
            signal: controller.signal,
            onProgress: (p) => {
              if (taskSeqRef.current === seq) setProgress(p)
            },
          },
        )
        if (taskSeqRef.current !== seq) return
        if (isDifferentFile) {
          setArchivePassword("")
          setShowPassword(false)
          if (!options.nextEncoding) setEncoding("auto")
        }
        setSession(loaded)
        setPendingEncryptedFile(loaded.hasEncryptedEntries && !loaded.passwordApplied ? file : null)
        setSelectedFolder("")
        setSearchQuery("")
        setPage(0)
        setToZipOutputName(buildConvertedZipFileName(file.name))
        clearOutputsAndSelection()
        setErrorState(null)
      } catch (error) {
        if (taskSeqRef.current !== seq) return
        const normalized = normalizeArchiveError(error)
        if (normalized.code === "cancelled") {
          setCancelledNotice(true)
          return
        }
        if (normalized.code === "encrypted" || normalized.code === "invalidPassword") {
          setPendingEncryptedFile(file)
          if (isDifferentFile) {
            setArchivePassword("")
            setShowPassword(false)
            setSession(null)
            clearOutputsAndSelection()
          }
        }
        setErrorState({ code: normalized.code, detail: normalized.detail })
      } finally {
        if (taskSeqRef.current === seq) {
          setRunning(false)
          setProgress(null)
          if (abortControllerRef.current === controller) {
            abortControllerRef.current = null
          }
        }
      }
    },
    [clearOutputsAndSelection, encoding, session, supersedeActiveTask, t, toast],
  )

  const handleLoadSample = useCallback(async () => {
    setErrorState(null)
    setCancelledNotice(false)
    try {
      const { file } = await createSampleTarGzArchive()
      await loadArchiveFile(file, { nextEncoding: "auto" })
      toast({ title: t("sampleLoadedToast") })
    } catch (error) {
      const normalized = normalizeArchiveError(error)
      setErrorState({ code: normalized.code, detail: normalized.detail })
    }
  }, [loadArchiveFile, t, toast])

  // Receive cross-tool file handoff safely via unwrapIncomingArchiveFile(transfer.value)
  useIncomingInput((transfer) => {
    const incoming = unwrapIncomingArchiveFile(transfer.value)
    if (!incoming) {
      setErrorState({ code: "invalidMime" })
      toast({ title: t("incomingRejectedToast"), variant: "destructive" })
      return
    }
    toast({ title: t("incomingLoadedToast") })
    void loadArchiveFile(incoming, { silentInvalidToast: true })
  })

  usePasteFiles((files) => {
    if (running || files.length === 0) return
    void loadArchiveFile(files[0])
  })

  const handleUnlockWithPassword = useCallback(async () => {
    const targetFile = pendingEncryptedFile ?? session?.file
    if (!targetFile || !archivePassword) return
    const useLibarchiveForZip = session?.format === "zip" || targetFile.name.toLowerCase().endsWith(".zip")
    await loadArchiveFile(targetFile, {
      password: archivePassword,
      keepPassword: true,
      useLibarchiveForZip,
      nextEncoding: encoding,
    })
  }, [archivePassword, encoding, loadArchiveFile, pendingEncryptedFile, session])

  const handleEncodingChange = useCallback(
    (next: string) => {
      const nextEncoding = next as ArchiveNameEncoding
      setEncoding(nextEncoding)
      setToZipResult(null)
      setExtractResult(null)
      setPreviewState(null)
      setSession((prev) => (prev ? switchSessionEncoding(prev, nextEncoding) : null))
    },
    [],
  )

  // Computed tree & filtered entries
  const folderTree = useMemo(
    () => (session ? buildArchiveFolderTree(session.entries) : null),
    [session],
  )

  const filteredEntries = useMemo(() => {
    if (!session) return []
    return filterArchiveEntries(session.entries, {
      folder: selectedFolder,
      query: searchQuery,
      onlyRisky,
      includeDirectories: showDirectories,
    })
  }, [onlyRisky, searchQuery, selectedFolder, session, showDirectories])

  const totalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages - 1)
  const pageEntries = useMemo(
    () => filteredEntries.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE),
    [filteredEntries, safePage],
  )

  const extractableEntries = useMemo(() => {
    if (!session) return []
    return session.entries.filter(
      (entry) =>
        !entry.isDirectory &&
        !entry.skipped &&
        entry.blockedReason !== "oversize" &&
        (!entry.encrypted || session.passwordApplied || archivePassword.length > 0),
    )
  }, [archivePassword.length, session])

  const extractableIdSet = useMemo(
    () => new Set(extractableEntries.map((entry) => entry.id)),
    [extractableEntries],
  )

  const selectedEntries = useMemo(() => {
    if (!session) return []
    return session.entries.filter(
      (entry) => selectedIds.has(entry.id) && extractableIdSet.has(entry.id),
    )
  }, [extractableIdSet, selectedIds, session])

  const selectedTotalBytes = useMemo(
    () => selectedEntries.reduce((sum, entry) => sum + entry.size, 0),
    [selectedEntries],
  )

  const fileAndDirCounts = useMemo(() => {
    if (!session) return { files: 0, dirs: 0 }
    let files = 0
    let dirs = 0
    for (const entry of session.entries) {
      if (entry.isDirectory) dirs += 1
      else files += 1
    }
    return { files, dirs }
  }, [session])

  const toggleEntrySelection = useCallback(
    (entryId: number, checked: boolean) => {
      if (!extractableIdSet.has(entryId)) return
      setExtractResult(null)
      setSelectedIds((prev) => {
        const next = new Set(prev)
        if (checked) next.add(entryId)
        else next.delete(entryId)
        return next
      })
    },
    [extractableIdSet],
  )

  const handleSelectVisible = useCallback(() => {
    setExtractResult(null)
    setSelectedIds((prev) => {
      const next = new Set(prev)
      for (const entry of filteredEntries) {
        if (extractableIdSet.has(entry.id)) next.add(entry.id)
      }
      return next
    })
  }, [extractableIdSet, filteredEntries])

  const handleSelectAllExtractable = useCallback(() => {
    setExtractResult(null)
    setSelectedIds(new Set(extractableEntries.map((entry) => entry.id)))
  }, [extractableEntries])

  const handleClearSelection = useCallback(() => {
    setExtractResult(null)
    setSelectedIds(new Set())
  }, [])

  const handlePreviewEntry = useCallback(
    async (entry: ArchiveEntryRecord) => {
      if (!session || entry.isDirectory || entry.skipped) return
      const seq = supersedeActiveTask()
      const controller = new AbortController()
      abortControllerRef.current = controller

      setRunning(true)
      setProgress({ stage: "extracting", current: 0, total: 1 })
      setErrorState(null)
      setCancelledNotice(false)

      try {
        const extracted = await extractSingleArchiveEntry(
          session,
          entry.id,
          { password: archivePassword || undefined },
          {
            signal: controller.signal,
            onProgress: (p) => {
              if (taskSeqRef.current === seq) setProgress(p)
            },
          },
        )
        if (taskSeqRef.current !== seq) return
        const kind = classifyPreviewKind(entry.path, extracted.bytes)

        if (kind === "image") {
          const rasterMime = detectSafeRasterMime(extracted.bytes)
          if (rasterMime && extracted.bytes.length <= ARCHIVE_EXTRACTOR_LIMITS.maxImagePreviewBytes) {
            setPreviewState({
              entry,
              kind: "image",
              file: extracted.file,
              textContent: null,
              truncated: false,
              imageBlob: new Blob([extracted.bytes], { type: rasterMime }),
            })
          } else {
            setPreviewState({
              entry,
              kind: "binary",
              file: extracted.file,
              textContent: null,
              truncated: false,
              imageBlob: null,
            })
          }
        } else if (kind === "text" || kind === "code" || kind === "json" || kind === "unsafeText") {
          const truncated = extracted.bytes.length > ARCHIVE_EXTRACTOR_LIMITS.maxTextPreviewBytes
          const slice = truncated
            ? extracted.bytes.subarray(0, ARCHIVE_EXTRACTOR_LIMITS.maxTextPreviewBytes)
            : extracted.bytes
          let decodedText = new TextDecoder("utf-8", { fatal: false }).decode(slice)
          if (kind === "json" && !truncated) {
            try {
              decodedText = JSON.stringify(JSON.parse(decodedText), null, 2)
            } catch {
              // Keep raw text when JSON is invalid or JSONL
            }
          }
          setPreviewState({
            entry,
            kind,
            file: extracted.file,
            textContent: decodedText,
            truncated,
            imageBlob: null,
          })
        } else {
          setPreviewState({
            entry,
            kind: "binary",
            file: extracted.file,
            textContent: null,
            truncated: false,
            imageBlob: null,
          })
        }
      } catch (error) {
        if (taskSeqRef.current !== seq) return
        const normalized = normalizeArchiveError(error)
        if (normalized.code === "cancelled") {
          setCancelledNotice(true)
          return
        }
        setErrorState({ code: normalized.code, detail: normalized.detail })
      } finally {
        if (taskSeqRef.current === seq) {
          setRunning(false)
          setProgress(null)
          if (abortControllerRef.current === controller) abortControllerRef.current = null
        }
      }
    },
    [archivePassword, session, supersedeActiveTask],
  )

  const handleDownloadSingleEntry = useCallback(
    async (entry: ArchiveEntryRecord) => {
      if (!session || entry.isDirectory || entry.skipped) return
      const seq = supersedeActiveTask()
      const controller = new AbortController()
      abortControllerRef.current = controller

      setRunning(true)
      setProgress({ stage: "extracting", current: 0, total: 1 })
      setErrorState(null)
      setCancelledNotice(false)

      try {
        const extracted = await extractSingleArchiveEntry(
          session,
          entry.id,
          { password: archivePassword || undefined },
          {
            signal: controller.signal,
            onProgress: (p) => {
              if (taskSeqRef.current === seq) setProgress(p)
            },
          },
        )
        if (taskSeqRef.current !== seq) return
        triggerDownload(extracted.file)
      } catch (error) {
        if (taskSeqRef.current !== seq) return
        const normalized = normalizeArchiveError(error)
        if (normalized.code === "cancelled") {
          setCancelledNotice(true)
          return
        }
        setErrorState({ code: normalized.code, detail: normalized.detail })
      } finally {
        if (taskSeqRef.current === seq) {
          setRunning(false)
          setProgress(null)
          if (abortControllerRef.current === controller) abortControllerRef.current = null
        }
      }
    },
    [archivePassword, session, supersedeActiveTask, triggerDownload],
  )

  const handleExtractSelected = useCallback(
    async (asZipBundle: boolean) => {
      if (!session || selectedEntries.length === 0) return
      const seq = supersedeActiveTask()
      const controller = new AbortController()
      abortControllerRef.current = controller

      setRunning(true)
      setExtractResult(null)
      setErrorState(null)
      setCancelledNotice(false)

      try {
        if (!asZipBundle && selectedEntries.length === 1) {
          const extracted = await extractSingleArchiveEntry(
            session,
            selectedEntries[0].id,
            { password: archivePassword || undefined },
            {
              signal: controller.signal,
              onProgress: (p) => {
                if (taskSeqRef.current === seq) setProgress(p)
              },
            },
          )
          if (taskSeqRef.current !== seq) return
          setExtractResult({
            mode: "single",
            file: extracted.file,
            fileCount: 1,
            size: extracted.file.size,
            renamedDuplicates: 0,
          })
          return
        }

        const result = await extractSelectedEntriesAsZip(
          session,
          selectedEntries.map((entry) => entry.id),
          {
            level: extractLevel,
            password: archivePassword || undefined,
            outputFileName: "selected-entries.zip",
          },
          {
            signal: controller.signal,
            onProgress: (p) => {
              if (taskSeqRef.current === seq) setProgress(p)
            },
          },
        )
        if (taskSeqRef.current !== seq) return
        setExtractResult({
          mode: "bundle",
          file: result.file,
          fileCount: result.fileCount,
          size: result.outputBytes,
          renamedDuplicates: result.renamedDuplicates,
        })
      } catch (error) {
        if (taskSeqRef.current !== seq) return
        const normalized = normalizeArchiveError(error)
        if (normalized.code === "cancelled") {
          setCancelledNotice(true)
          return
        }
        setErrorState({ code: normalized.code, detail: normalized.detail })
      } finally {
        if (taskSeqRef.current === seq) {
          setRunning(false)
          setProgress(null)
          if (abortControllerRef.current === controller) abortControllerRef.current = null
        }
      }
    },
    [archivePassword, extractLevel, selectedEntries, session, supersedeActiveTask],
  )

  const handleConvertToZip = useCallback(async () => {
    if (!session) return
    const seq = supersedeActiveTask()
    const controller = new AbortController()
    abortControllerRef.current = controller

    setRunning(true)
    setToZipResult(null)
    setErrorState(null)
    setCancelledNotice(false)

    try {
      const converted = await convertArchiveSessionToZip(
        session,
        {
          level: toZipLevel,
          password: archivePassword || undefined,
          outputFileName: toZipOutputName || undefined,
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            if (taskSeqRef.current === seq) setProgress(p)
          },
        },
      )
      if (taskSeqRef.current !== seq) return
      setToZipResult(converted)
    } catch (error) {
      if (taskSeqRef.current !== seq) return
      const normalized = normalizeArchiveError(error)
      if (normalized.code === "cancelled") {
        setCancelledNotice(true)
        return
      }
      setErrorState({ code: normalized.code, detail: normalized.detail })
    } finally {
      if (taskSeqRef.current === seq) {
        setRunning(false)
        setProgress(null)
        if (abortControllerRef.current === controller) abortControllerRef.current = null
      }
    }
  }, [archivePassword, session, supersedeActiveTask, toZipLevel, toZipOutputName])

  const handleCopyPreviewText = useCallback(async () => {
    if (!previewState?.textContent) return
    const ok = await copyTextToClipboard(previewState.textContent)
    toast({
      title: ok ? t("previewCopiedToast") : t("previewCopyFailedToast"),
      variant: ok ? "default" : "destructive",
    })
  }, [previewState, t, toast])

  const hasSecurityNotices = Boolean(
    session &&
      (session.security.traversalSegmentsStrippedCount > 0 ||
        session.security.sanitizedPathsCount > 0 ||
        session.security.skippedSymlinksCount > 0 ||
        session.security.skippedHardlinksCount > 0 ||
        session.security.skippedDevicesCount > 0 ||
        session.security.encryptedEntriesCount > 0 ||
        session.security.oversizeEntriesCount > 0),
  )

  const progressPercent = useMemo(() => {
    if (!progress || progress.total <= 0) return 35
    return Math.min(100, Math.max(5, Math.round((progress.current / progress.total) * 100)))
  }, [progress])

  const sizeDeltaText = useMemo(() => {
    if (!toZipResult || toZipResult.sourceBytes <= 0) return "0%"
    const pct = ((toZipResult.outputBytes - toZipResult.sourceBytes) / toZipResult.sourceBytes) * 100
    const sign = pct > 0 ? "+" : ""
    return `${sign}${pct.toFixed(1)}%`
  }, [toZipResult])

  const showPasswordCard = Boolean(
    pendingEncryptedFile || (session?.hasEncryptedEntries && !session.passwordApplied),
  )

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-12">
      {/* Header */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5" />
            {t("localOnlyBadge")}
          </Badge>
          <Badge variant="outline" className="gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5" />
            {t("securityGuardBadge")}
          </Badge>
          {session && (
            <Badge
              variant={session.engine === "js" ? "secondary" : "default"}
              className="gap-1.5"
            >
              <Layers className="h-3.5 w-3.5" />
              {session.engine === "js" ? t("engineJsBadge") : t("engineLibarchiveBadge")}
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight text-md-on-surface sm:text-3xl">
              <FolderArchive className="h-7 w-7 shrink-0 text-md-primary" />
              {t("title")}
            </h1>
            <p className="max-w-3xl text-sm leading-relaxed text-md-on-surface-variant">
              {t("subtitle")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={running}
              onClick={() => void handleLoadSample()}
            >
              <Sparkles className="h-4 w-4" />
              {t("loadSample")}
            </Button>
            {(session || pendingEncryptedFile) && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={running}
                onClick={clearAllArchiveState}
              >
                <Trash2 className="h-4 w-4" />
                {t("clearArchive")}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* File Dropzone */}
      <FileDropZone
        accept={ARCHIVE_FILE_ACCEPT}
        maxBytes={ARCHIVE_EXTRACTOR_LIMITS.maxInputBytes}
        disabled={running}
        title={t("dropTitle")}
        hint={t("dropHint")}
        icon={<Archive className="h-8 w-8 text-md-primary" />}
        onFiles={(files) => {
          if (files[0]) void loadArchiveFile(files[0])
        }}
      >
        {session
          ? (browse) => (
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-md-primary-container text-md-on-primary-container">
                    <FolderArchive className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-md-on-surface">
                      {session.file.name}
                    </p>
                    <p className="text-xs text-md-on-surface-variant">
                      {session.rarVersion
                        ? t("statRarVersion").replace("{version}", String(session.rarVersion))
                        : getFormatLabel(session.format)}{" "}
                      · {formatByteSize(session.file.size)} ·{" "}
                      {t("statFilesAndDirs")
                        .replace("{files}", String(fileAndDirCounts.files))
                        .replace("{dirs}", String(fileAndDirCounts.dirs))}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" size="sm" disabled={running} onClick={browse}>
                    {t("replaceFile")}
                  </Button>
                </div>
              </div>
            )
          : undefined}
      </FileDropZone>

      {/* Active Task Progress Bar */}
      {running && (
        <Card className="border-md-outline-variant bg-md-surface-container-low">
          <CardContent className="flex flex-wrap items-center gap-4 p-4">
            <Loader2 className="h-5 w-5 shrink-0 animate-spin text-md-primary" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="text-sm font-medium text-md-on-surface">
                {progress ? t(`stage_${progress.stage}`) : t("stage_inspecting")}
              </p>
              <Progress value={progressPercent} className="h-2" />
            </div>
            <Button type="button" variant="outline" size="sm" onClick={handleCancelActiveTask}>
              <X className="h-4 w-4" />
              {t("cancelTask")}
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Cancelled notice */}
      {cancelledNotice && !running && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-md-outline-variant bg-md-surface-container px-4 py-3 text-sm text-md-on-surface-variant"
        >
          <span>{t("cancelledNotice")}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setCancelledNotice(false)}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}

      {/* Error Alert */}
      {errorState && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-md-error/30 bg-md-error-container p-4 text-md-on-error-container"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-sm font-semibold">{resolveErrorCopy(t, errorState.code).title}</p>
            <p className="text-xs opacity-90">{resolveErrorCopy(t, errorState.code).description}</p>
            {errorState.detail && (
              <p className="break-all font-mono text-xs opacity-80">{errorState.detail}</p>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setErrorState(null)}
            className="text-md-on-error-container"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}

      {/* Encrypted Archive Password Card */}
      {showPasswordCard && (
        <Card className="border-md-outline-variant bg-md-surface-container-low">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="h-4 w-4 text-md-primary" />
              {t("passwordCardTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs leading-relaxed text-md-on-surface-variant">
              {t("passwordCardDesc")}
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[14rem] flex-1 space-y-1.5">
                <Label htmlFor="archive-password-input">{t("passwordLabel")}</Label>
                <div className="relative">
                  <Input
                    id="archive-password-input"
                    type={showPassword ? "text" : "password"}
                    autoComplete="off"
                    value={archivePassword}
                    placeholder={t("passwordPlaceholder")}
                    disabled={running}
                    onChange={(event) => setArchivePassword(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && archivePassword) {
                        void handleUnlockWithPassword()
                      }
                    }}
                    className="pr-10"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={showPassword ? t("hidePassword") : t("showPassword")}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </Button>
                </div>
              </div>
              <Button
                type="button"
                disabled={running || !archivePassword}
                onClick={() => void handleUnlockWithPassword()}
              >
                <KeyRound className="h-4 w-4" />
                {running ? t("unlockingArchive") : t("unlockArchiveBtn")}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Overview Metrics & Security Summary */}
      {session && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Card className="border-md-outline-variant bg-md-surface-container-low">
              <CardContent className="p-3.5">
                <p className="text-xs text-md-on-surface-variant">{t("statFormat")}</p>
                <p className="mt-1 truncate text-sm font-semibold text-md-on-surface">
                  {session.rarVersion
                    ? t("statRarVersion").replace("{version}", String(session.rarVersion))
                    : getFormatLabel(session.format)}
                </p>
              </CardContent>
            </Card>
            <Card className="border-md-outline-variant bg-md-surface-container-low">
              <CardContent className="p-3.5">
                <p className="text-xs text-md-on-surface-variant">{t("statEngine")}</p>
                <p className="mt-1 truncate text-sm font-semibold text-md-on-surface">
                  {session.engine === "js" ? "Pure JS" : "libarchive"}
                </p>
              </CardContent>
            </Card>
            <Card className="border-md-outline-variant bg-md-surface-container-low">
              <CardContent className="p-3.5">
                <p className="text-xs text-md-on-surface-variant">{t("statEntries")}</p>
                <p className="mt-1 text-sm font-semibold text-md-on-surface">
                  {session.entries.length}
                </p>
              </CardContent>
            </Card>
            <Card className="border-md-outline-variant bg-md-surface-container-low">
              <CardContent className="p-3.5">
                <p className="text-xs text-md-on-surface-variant">{t("statArchiveSize")}</p>
                <p className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                  {formatByteSize(session.file.size)}
                </p>
              </CardContent>
            </Card>
            <Card className="border-md-outline-variant bg-md-surface-container-low">
              <CardContent className="p-3.5">
                <p className="text-xs text-md-on-surface-variant">{t("statUnpackedSize")}</p>
                <p className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                  {formatByteSize(session.totalUnpackedBytes)}
                </p>
              </CardContent>
            </Card>
            <Card className="border-md-outline-variant bg-md-surface-container-low">
              <CardContent className="p-3.5">
                <p className="text-xs text-md-on-surface-variant">{t("statElapsed")}</p>
                <p className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                  {session.elapsedMs} ms
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Security Summary & Encoding Switcher Row */}
          <div className="grid gap-4 lg:grid-cols-12">
            <Card className="border-md-outline-variant bg-md-surface-container-low lg:col-span-7">
              <CardContent className="space-y-2.5 p-4">
                <div className="flex items-center gap-2 text-sm font-medium text-md-on-surface">
                  {hasSecurityNotices ? (
                    <ShieldAlert className="h-4 w-4 text-md-tertiary" />
                  ) : (
                    <ShieldCheck className="h-4 w-4 text-md-primary" />
                  )}
                  {t("securitySummaryTitle")}
                  {session.passwordApplied && (
                    <Badge variant="secondary" className="ml-auto text-xs">
                      {t("passwordAppliedBadge")}
                    </Badge>
                  )}
                </div>
                {!hasSecurityNotices ? (
                  <p className="text-xs text-md-on-surface-variant">{t("securityAllClean")}</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {session.security.traversalSegmentsStrippedCount > 0 && (
                      <Badge variant="destructive">
                        {t("securityTraversalBadge").replace(
                          "{count}",
                          String(session.security.traversalSegmentsStrippedCount),
                        )}
                      </Badge>
                    )}
                    {session.security.sanitizedPathsCount > 0 && (
                      <Badge variant="secondary">
                        {t("securitySanitizedBadge").replace(
                          "{count}",
                          String(session.security.sanitizedPathsCount),
                        )}
                      </Badge>
                    )}
                    {session.security.skippedSymlinksCount > 0 && (
                      <Badge variant="destructive">
                        {t("securitySymlinkBadge").replace(
                          "{count}",
                          String(session.security.skippedSymlinksCount),
                        )}
                      </Badge>
                    )}
                    {session.security.skippedHardlinksCount > 0 && (
                      <Badge variant="destructive">
                        {t("securityHardlinkBadge").replace(
                          "{count}",
                          String(session.security.skippedHardlinksCount),
                        )}
                      </Badge>
                    )}
                    {session.security.skippedDevicesCount > 0 && (
                      <Badge variant="destructive">
                        {t("securityDeviceBadge").replace(
                          "{count}",
                          String(session.security.skippedDevicesCount),
                        )}
                      </Badge>
                    )}
                    {session.security.encryptedEntriesCount > 0 && (
                      <Badge variant="outline">
                        {t("securityEncryptedBadge").replace(
                          "{count}",
                          String(session.security.encryptedEntriesCount),
                        )}
                      </Badge>
                    )}
                    {session.security.oversizeEntriesCount > 0 && (
                      <Badge variant="destructive">
                        {t("securityOversizeBadge").replace(
                          "{count}",
                          String(session.security.oversizeEntriesCount),
                        )}
                      </Badge>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card className="border-md-outline-variant bg-md-surface-container-low lg:col-span-5">
              <CardContent className="space-y-2 p-4">
                <Label htmlFor="archive-encoding-select">{t("encodingLabel")}</Label>
                <Select
                  value={encoding}
                  disabled={running || !session.supportsEncodingSwitch}
                  onValueChange={handleEncodingChange}
                >
                  <SelectTrigger id="archive-encoding-select" aria-label={t("encodingLabel")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ARCHIVE_NAME_ENCODINGS.map((enc) => (
                      <SelectItem key={enc} value={enc}>
                        {getEncodingLabel(t, enc)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!session.supportsEncodingSwitch && (
                  <p className="text-xs text-md-on-surface-variant">
                    {t("encodingNotSupportedHint")}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* 3 Core Modes */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as ArchiveTab)}
        className="space-y-4"
      >
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="browse" className="gap-1.5">
            <FolderOpen className="h-4 w-4" />
            <span className="truncate">{t("tabBrowse")}</span>
          </TabsTrigger>
          <TabsTrigger value="extract" className="gap-1.5">
            <PackageOpen className="h-4 w-4" />
            <span className="truncate">{t("tabExtract")}</span>
          </TabsTrigger>
          <TabsTrigger value="to-zip" className="gap-1.5">
            <Archive className="h-4 w-4" />
            <span className="truncate">{t("tabToZip")}</span>
          </TabsTrigger>
        </TabsList>

        {/* MODE 1: Tree Browse & Safe Preview */}
        <TabsContent value="browse" className="space-y-4">
          <Card className="border-md-outline-variant bg-md-surface-container-low">
            <CardContent className="flex flex-wrap items-center gap-3 p-4">
              <div className="relative min-w-[14rem] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-md-on-surface-variant" />
                <Input
                  data-primary-input
                  aria-label={t("searchLabel")}
                  placeholder={t("searchPlaceholder")}
                  value={searchQuery}
                  onChange={(event) => {
                    setSearchQuery(event.target.value)
                    setPage(0)
                  }}
                  className="pl-9"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-md-on-surface">
                <Switch
                  checked={onlyRisky}
                  onCheckedChange={(checked) => {
                    setOnlyRisky(checked)
                    setPage(0)
                  }}
                />
                {t("onlyRiskyLabel")}
              </label>
              <label className="flex items-center gap-2 text-xs text-md-on-surface">
                <Switch
                  checked={showDirectories}
                  onCheckedChange={(checked) => {
                    setShowDirectories(checked)
                    setPage(0)
                  }}
                />
                {t("showDirsLabel")}
              </label>
            </CardContent>
          </Card>

          {!session ? (
            <Card className="border-md-outline-variant bg-md-surface-container-low">
              <CardContent className="p-8 text-center text-sm text-md-on-surface-variant">
                {t("toZipNeedArchiveHint")}
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4 lg:grid-cols-12">
              {/* Left Folder Tree */}
              <Card className="border-md-outline-variant bg-md-surface-container-low lg:col-span-4">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <Folder className="h-4 w-4 text-md-primary" />
                    {t("folderTreeTitle")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="max-h-[28rem] overflow-y-auto p-3 pt-0">
                  {folderTree && (
                    <FolderTreeBranch
                      node={folderTree}
                      depth={0}
                      selectedFolder={selectedFolder}
                      onSelectFolder={(nextFolder) => {
                        setSelectedFolder(nextFolder)
                        setPage(0)
                      }}
                      rootLabel={t("rootFolder")}
                    />
                  )}
                </CardContent>
              </Card>

              {/* Right File List */}
              <Card className="border-md-outline-variant bg-md-surface-container-low lg:col-span-8">
                <CardContent className="space-y-3 p-4">
                  <div className="overflow-x-auto rounded-xl border border-md-outline-variant">
                    <table className="w-full min-w-[28rem] text-left text-xs">
                      <thead className="bg-md-surface-container text-md-on-surface-variant">
                        <tr>
                          <th className="w-10 p-2.5">
                            <span className="sr-only">{t("colSelect")}</span>
                          </th>
                          <th className="p-2.5">{t("colPath")}</th>
                          <th className="whitespace-nowrap p-2.5">{t("colSize")}</th>
                          <th className="p-2.5">{t("colRisk")}</th>
                          <th className="p-2.5 text-right">{t("colAction")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pageEntries.map((entry) => {
                          const canExtract = extractableIdSet.has(entry.id)
                          return (
                            <tr
                              key={entry.id}
                              className="border-t border-md-outline-variant hover:bg-md-surface-container/50"
                            >
                              <td className="p-2.5">
                                <Checkbox
                                  aria-label={`${t("colSelect")} ${entry.path || entry.rawPath}`}
                                  checked={selectedIds.has(entry.id)}
                                  disabled={!canExtract || running}
                                  onCheckedChange={(checked) =>
                                    toggleEntrySelection(entry.id, checked === true)
                                  }
                                />
                              </td>
                              <td className="max-w-[20rem] p-2.5">
                                <div className="flex items-center gap-2">
                                  {entry.isDirectory ? (
                                    <Folder className="h-3.5 w-3.5 shrink-0 text-md-primary" />
                                  ) : (
                                    <FileText className="h-3.5 w-3.5 shrink-0 text-md-on-surface-variant" />
                                  )}
                                  <span className="truncate font-mono text-md-on-surface">
                                    {entry.path || entry.rawPath}
                                  </span>
                                </div>
                              </td>
                              <td className="whitespace-nowrap p-2.5 font-mono text-md-on-surface-variant">
                                {entry.isDirectory ? "-" : formatByteSize(entry.size)}
                              </td>
                              <td className="p-2.5">
                                <div className="flex flex-wrap gap-1">
                                  {entry.isDirectory && (
                                    <Badge variant="outline" className="text-[10px]">
                                      {t("badgeDirectory")}
                                    </Badge>
                                  )}
                                  {entry.hadTraversal && (
                                    <Badge variant="destructive" className="text-[10px]">
                                      {t("badgeTraversal")}
                                    </Badge>
                                  )}
                                  {entry.wasSanitized && !entry.skipped && !entry.hadTraversal && (
                                    <Badge variant="secondary" className="text-[10px]">
                                      {t("badgeSanitized")}
                                    </Badge>
                                  )}
                                  {entry.skipped && (
                                    <Badge variant="destructive" className="text-[10px]">
                                      {t("badgeSkippedUnsafe")}
                                    </Badge>
                                  )}
                                  {entry.encrypted && (
                                    <Badge variant="outline" className="text-[10px]">
                                      {t("badgeEncrypted")}
                                    </Badge>
                                  )}
                                  {entry.blockedReason === "oversize" && (
                                    <Badge variant="destructive" className="text-[10px]">
                                      {t("badgeOversize")}
                                    </Badge>
                                  )}
                                  {entry.blockedReason === "unsupportedMethod" && (
                                    <Badge variant="outline" className="text-[10px]">
                                      {t("badgeUnsupportedMethod")}
                                    </Badge>
                                  )}
                                </div>
                              </td>
                              <td className="whitespace-nowrap p-2.5 text-right">
                                {!entry.isDirectory && canExtract && (
                                  <div className="inline-flex items-center gap-1">
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      disabled={running}
                                      onClick={() => void handlePreviewEntry(entry)}
                                    >
                                      <Eye className="h-3.5 w-3.5" />
                                      {t("previewBtn")}
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon"
                                      aria-label={`${t("downloadBtn")} ${entry.path}`}
                                      disabled={running}
                                      onClick={() => void handleDownloadSingleEntry(entry)}
                                      className="h-8 w-8"
                                    >
                                      <Download className="h-3.5 w-3.5" />
                                    </Button>
                                  </div>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                    {pageEntries.length === 0 && (
                      <p className="p-6 text-center text-xs text-md-on-surface-variant">
                        {t("noEntriesMatch")}
                      </p>
                    )}
                  </div>

                  {totalPages > 1 && (
                    <div className="flex items-center justify-between text-xs text-md-on-surface-variant">
                      <span>
                        {t("pageSummary")
                          .replace("{page}", String(safePage + 1))
                          .replace("{total}", String(totalPages))
                          .replace("{count}", String(filteredEntries.length))}
                      </span>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={t("prevPage")}
                          disabled={safePage === 0}
                          onClick={() => setPage((prev) => Math.max(0, prev - 1))}
                        >
                          <ChevronLeft className="h-4 w-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={t("nextPage")}
                          disabled={safePage + 1 >= totalPages}
                          onClick={() => setPage((prev) => Math.min(totalPages - 1, prev + 1))}
                        >
                          <ChevronRight className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {/* Read-Only Safe Preview Pane */}
          {session && (
            <Card className="border-md-outline-variant bg-md-surface-container-low">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  {previewState?.kind === "image" ? (
                    <FileImage className="h-4 w-4 text-md-primary" />
                  ) : (
                    <FileCode2 className="h-4 w-4 text-md-primary" />
                  )}
                  {t("previewTitle")}
                  {previewState && (
                    <span className="font-mono text-xs font-normal text-md-on-surface-variant">
                      {previewState.entry.path}
                    </span>
                  )}
                </CardTitle>
                {previewState && (
                  <div className="flex flex-wrap items-center gap-2">
                    {previewState.textContent !== null && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleCopyPreviewText()}
                      >
                        <Copy className="h-3.5 w-3.5" />
                        {t("previewCopyBtn")}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => triggerDownload(previewState.file)}
                    >
                      <Download className="h-3.5 w-3.5" />
                      {t("previewDownloadBtn")}
                    </Button>
                    <SendToMenu
                      value={previewState.textContent ?? previewState.file}
                      filename={previewState.file.name}
                      source="archive-extractor-preview"
                    />
                  </div>
                )}
              </CardHeader>
              <CardContent className="space-y-3">
                {!previewState ? (
                  <p className="text-xs text-md-on-surface-variant">{t("previewEmptyHint")}</p>
                ) : (
                  <>
                    {previewState.entry.wasSanitized && (
                      <div className="space-y-0.5 rounded-lg border border-md-outline-variant bg-md-surface-container px-3 py-2 font-mono text-xs text-md-on-surface-variant">
                        <p>
                          {t("previewOriginalPath").replace("{path}", previewState.entry.rawPath)}
                        </p>
                        <p>
                          {t("previewSanitizedPath").replace("{path}", previewState.entry.path)}
                        </p>
                      </div>
                    )}
                    {previewState.kind === "unsafeText" && (
                      <div className="flex items-center gap-2 rounded-lg bg-md-tertiary-container px-3 py-2 text-xs text-md-on-tertiary-container">
                        <ShieldAlert className="h-4 w-4 shrink-0" />
                        <span>{t("previewUnsafeTextNotice")}</span>
                      </div>
                    )}
                    {previewState.truncated && (
                      <p className="text-xs text-md-on-surface-variant">
                        {t("previewTruncatedNotice")}
                      </p>
                    )}
                    {previewState.kind === "image" && previewImageUrl ? (
                      <div className="flex items-center justify-center rounded-xl border border-md-outline-variant bg-md-surface p-4">
                        <img
                          src={previewImageUrl}
                          alt={t("previewImageAlt")}
                          className="max-h-96 max-w-full rounded object-contain"
                        />
                      </div>
                    ) : previewState.textContent !== null ? (
                      <pre className="max-h-96 overflow-auto rounded-xl border border-md-outline-variant bg-md-surface p-4 font-mono text-xs leading-relaxed text-md-on-surface">
                        {previewState.textContent}
                      </pre>
                    ) : (
                      <p className="rounded-xl border border-md-outline-variant bg-md-surface p-4 text-xs text-md-on-surface-variant">
                        {t("previewBinaryNotice")}
                      </p>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* MODE 2: Selective Single-File / Batch Extraction */}
        <TabsContent value="extract" className="space-y-4">
          <Card className="border-md-outline-variant bg-md-surface-container-low">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <PackageOpen className="h-4 w-4 text-md-primary" />
                {t("extractHeaderTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-xs leading-relaxed text-md-on-surface-variant">
                {t("extractHeaderDesc")}
              </p>

              <div className="flex flex-wrap items-center gap-3">
                <div className="relative min-w-[14rem] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-md-on-surface-variant" />
                  <Input
                    data-primary-input
                    aria-label={t("searchLabel")}
                    placeholder={t("searchPlaceholder")}
                    value={searchQuery}
                    onChange={(event) => {
                      setSearchQuery(event.target.value)
                      setPage(0)
                    }}
                    className="pl-9"
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!session || running}
                  onClick={handleSelectVisible}
                >
                  <CheckSquare className="h-4 w-4" />
                  {t("selectVisibleBtn")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!session || running}
                  onClick={handleSelectAllExtractable}
                >
                  <CheckSquare className="h-4 w-4" />
                  {t("selectAllExtractableBtn")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={selectedIds.size === 0 || running}
                  onClick={handleClearSelection}
                >
                  <Square className="h-4 w-4" />
                  {t("clearSelectionBtn")}
                </Button>
              </div>

              {session && (
                <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-md-outline-variant bg-md-surface p-4">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-md-on-surface">
                      {t("selectedSummary")
                        .replace("{count}", String(selectedEntries.length))
                        .replace("{size}", formatByteSize(selectedTotalBytes))}
                    </p>
                    {selectedEntries.length === 0 && (
                      <p className="text-xs text-md-on-surface-variant">{t("noSelectionHint")}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-end gap-3">
                    <div className="w-56 space-y-1">
                      <Label htmlFor="extract-zip-level">{t("extractLevelLabel")}</Label>
                      <Select
                        value={String(extractLevel)}
                        disabled={running}
                        onValueChange={(value) => {
                          setExtractLevel(Number(value) as ZipCompressionLevel)
                          setExtractResult(null)
                        }}
                      >
                        <SelectTrigger id="extract-zip-level" aria-label={t("extractLevelLabel")}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="0">{t("levelStore")}</SelectItem>
                          <SelectItem value="6">{t("levelBalanced")}</SelectItem>
                          <SelectItem value="9">{t("levelMax")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {selectedEntries.length === 1 && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={running}
                        onClick={() => void handleExtractSelected(false)}
                      >
                        <Download className="h-4 w-4" />
                        {t("extractSingleDirectBtn")}
                      </Button>
                    )}
                    <Button
                      type="button"
                      disabled={running || selectedEntries.length === 0}
                      onClick={() => void handleExtractSelected(true)}
                    >
                      <Archive className="h-4 w-4" />
                      {t("extractBundleZipBtn")}
                    </Button>
                  </div>
                </div>
              )}

              {/* Compact selectable table for Extract tab */}
              {session ? (
                <div className="max-h-80 overflow-auto rounded-xl border border-md-outline-variant">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-md-surface-container text-md-on-surface-variant">
                      <tr>
                        <th className="w-10 p-2.5">
                          <span className="sr-only">{t("colSelect")}</span>
                        </th>
                        <th className="p-2.5">{t("colPath")}</th>
                        <th className="whitespace-nowrap p-2.5">{t("colSize")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredEntries
                        .filter((entry) => !entry.isDirectory)
                        .slice(0, 200)
                        .map((entry) => {
                          const canExtract = extractableIdSet.has(entry.id)
                          return (
                            <tr
                              key={entry.id}
                              className="border-t border-md-outline-variant hover:bg-md-surface-container/50"
                            >
                              <td className="p-2.5">
                                <Checkbox
                                  aria-label={`${t("colSelect")} ${entry.path || entry.rawPath}`}
                                  checked={selectedIds.has(entry.id)}
                                  disabled={!canExtract || running}
                                  onCheckedChange={(checked) =>
                                    toggleEntrySelection(entry.id, checked === true)
                                  }
                                />
                              </td>
                              <td className="p-2.5 font-mono text-md-on-surface">
                                {entry.path || entry.rawPath}
                              </td>
                              <td className="whitespace-nowrap p-2.5 font-mono text-md-on-surface-variant">
                                {formatByteSize(entry.size)}
                              </td>
                            </tr>
                          )
                        })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="py-4 text-center text-sm text-md-on-surface-variant">
                  {t("toZipNeedArchiveHint")}
                </p>
              )}

              {/* Extract Output Card */}
              {extractResult && (
                <Card className="border-md-primary/30 bg-md-surface">
                  <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-md-on-surface">
                        {t("extractResultTitle")}
                      </p>
                      <p className="text-xs text-md-on-surface-variant">
                        {extractResult.mode === "single"
                          ? t("extractSingleReady")
                              .replace("{name}", extractResult.file.name)
                              .replace("{size}", formatByteSize(extractResult.size))
                          : t("extractBundleReady")
                              .replace("{count}", String(extractResult.fileCount))
                              .replace("{size}", formatByteSize(extractResult.size))}
                      </p>
                      {extractResult.renamedDuplicates > 0 && (
                        <p className="text-xs text-md-tertiary">
                          {t("toZipRenamedNotice").replace(
                            "{count}",
                            String(extractResult.renamedDuplicates),
                          )}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => triggerDownload(extractResult.file)}
                      >
                        <Download className="h-4 w-4" />
                        {t("extractDownloadResultBtn")}
                      </Button>
                      <SendToMenu
                        value={extractResult.file}
                        filename={extractResult.file.name}
                        source="archive-extractor-extract-output"
                      />
                    </div>
                  </CardContent>
                </Card>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* MODE 3: One-Click Offline Convert to Standard UTF-8 ZIP */}
        <TabsContent value="to-zip" className="space-y-4">
          <Card className="border-md-outline-variant bg-md-surface-container-low">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Archive className="h-4 w-4 text-md-primary" />
                {t("toZipTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-xs leading-relaxed text-md-on-surface-variant">
                {t("toZipDesc")}
              </p>

              <div className="flex flex-wrap items-end gap-4">
                <div className="min-w-[14rem] flex-1 space-y-1.5">
                  <Label htmlFor="to-zip-output-name">{t("toZipOutputNameLabel")}</Label>
                  <Input
                    id="to-zip-output-name"
                    data-primary-input
                    aria-label={t("toZipOutputNameLabel")}
                    placeholder={t("toZipOutputNamePlaceholder")}
                    value={toZipOutputName}
                    disabled={running}
                    onChange={(event) => {
                      setToZipOutputName(event.target.value)
                      setToZipResult(null)
                    }}
                  />
                </div>
                <div className="w-64 space-y-1.5">
                  <Label htmlFor="to-zip-level-select">{t("toZipLevelLabel")}</Label>
                  <Select
                    value={String(toZipLevel)}
                    disabled={running}
                    onValueChange={(value) => {
                      setToZipLevel(Number(value) as ZipCompressionLevel)
                      setToZipResult(null)
                    }}
                  >
                    <SelectTrigger
                      id="to-zip-level-select"
                      aria-label={t("toZipLevelLabel")}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="0">{t("levelStore")}</SelectItem>
                      <SelectItem value="6">{t("levelBalanced")}</SelectItem>
                      <SelectItem value="9">{t("levelMax")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <Button
                  type="button"
                  disabled={!session || running}
                  onClick={() => void handleConvertToZip()}
                >
                  {running ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Archive className="h-4 w-4" />
                  )}
                  {running ? t("toZipConverting") : t("toZipConvertBtn")}
                </Button>

                <Button type="button" variant="outline" asChild>
                  <Link href="/tools/compression">
                    <HardDrive className="h-4 w-4" />
                    {t("toZipLinkCompression")}
                  </Link>
                </Button>
              </div>

              {session ? (
                <p className="text-xs text-md-on-surface-variant">
                  {t("toZipEncodingSummary").replace(
                    "{encoding}",
                    getEncodingLabel(t, encoding),
                  )}
                </p>
              ) : (
                <p className="text-xs text-md-on-surface-variant">
                  {t("toZipNeedArchiveHint")}
                </p>
              )}

              {toZipResult && (
                <Card className="border-md-primary/30 bg-md-surface">
                  <CardContent className="space-y-4 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-md-on-surface">
                          {t("toZipResultTitle")}
                        </p>
                        <p className="font-mono text-xs text-md-on-surface-variant">
                          {toZipResult.file.name} · {toZipResult.elapsedMs} ms
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => triggerDownload(toZipResult.file)}
                        >
                          <Download className="h-4 w-4" />
                          {t("toZipDownloadBtn")}
                        </Button>
                        <SendToMenu
                          value={toZipResult.file}
                          filename={toZipResult.file.name}
                          source="archive-extractor-to-zip-output"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
                        <p className="text-xs text-md-on-surface-variant">
                          {t("toZipBeforeSize")}
                        </p>
                        <p className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                          {formatByteSize(toZipResult.sourceBytes)}
                        </p>
                      </div>
                      <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
                        <p className="text-xs text-md-on-surface-variant">
                          {t("toZipAfterSize")}
                        </p>
                        <p className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                          {formatByteSize(toZipResult.outputBytes)}
                        </p>
                      </div>
                      <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
                        <p className="text-xs text-md-on-surface-variant">
                          {t("toZipDelta")}
                        </p>
                        <p className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                          {sizeDeltaText}
                        </p>
                      </div>
                      <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
                        <p className="text-xs text-md-on-surface-variant">
                          {t("toZipFileCount")}
                        </p>
                        <p className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                          {toZipResult.fileCount}
                        </p>
                      </div>
                    </div>

                    {toZipResult.renamedDuplicates > 0 && (
                      <p className="text-xs text-md-tertiary">
                        {t("toZipRenamedNotice").replace(
                          "{count}",
                          String(toZipResult.renamedDuplicates),
                        )}
                      </p>
                    )}
                  </CardContent>
                </Card>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
