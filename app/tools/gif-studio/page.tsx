"use client"

import type React from "react"
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  CopyPlus,
  Download,
  FileArchive,
  Film,
  GripVertical,
  ImagePlus,
  Layers,
  Loader2,
  Play,
  Pause,
  Repeat,
  RotateCcw,
  Scissors,
  ShieldCheck,
  SkipBack,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react"

import { PanelActivityProvider } from "@/components/tool-activity"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { FileDropZone } from "@/components/tools/file-drop-zone"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NumberInput } from "@/components/ui/number-input"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useObjectUrl } from "@/hooks/use-object-url"
import { usePasteFiles } from "@/hooks/use-paste-files"
import { useTranslations } from "@/hooks/use-translations"
import { createClientId } from "@/lib/client-id"
import type { GifPaletteMode } from "@/lib/gif-encoder"
import {
  createGifFramesZipArchive,
  createSampleAnimatedGifFile,
  createSampleMakerFrames,
  detectTransferRoute,
  expandMakerFiles,
  normalizeGifStudioError,
  splitAnimatedImage,
  synthesizeGif,
  unwrapIncomingGifTransfer,
  type GifSplitResult,
  type GifSynthesisResult,
  type MakerFrameEntry,
  type SplitFrameItem,
} from "@/lib/gif-studio-client"
import {
  buildPlaybackSequence,
  DEFAULT_GIF_MAKER_OPTIONS,
  delayMsToFps,
  formatFrameFilename,
  GIF_STUDIO_LIMITS,
  resolveMakerCanvasSize,
  type CanvasBackgroundMode,
  type CanvasFitMode,
  type CanvasSizeMode,
  type GifMakerOptions,
  type GifStudioErrorCode,
  type GifStudioTab,
  type LoopMode,
  type PlaybackOrder,
  type TimingMode,
} from "@/lib/gif-studio-tools"
import { zhGifStudio } from "@/lib/translations/zh-namespaces/gifStudio"

type ActiveTaskKind = "maker-load" | "encode" | "decode" | "zip"

const QUICK_DELAY_PRESETS = [
  { delayMs: 500, label: "2 FPS (500 ms)" },
  { delayMs: 250, label: "4 FPS (250 ms)" },
  { delayMs: 200, label: "5 FPS (200 ms)" },
  { delayMs: 120, label: "8.3 FPS (120 ms)" },
  { delayMs: 100, label: "10 FPS (100 ms)" },
  { delayMs: 80, label: "12.5 FPS (80 ms)" },
  { delayMs: 70, label: "14.3 FPS (70 ms)" },
  { delayMs: 50, label: "20 FPS (50 ms)" },
  { delayMs: 40, label: "25 FPS (40 ms)" },
  { delayMs: 30, label: "33.3 FPS (30 ms)" },
  { delayMs: 20, label: "50 FPS (20 ms)" },
] as const

const MAKER_ACCEPT =
  "image/png,image/jpeg,image/webp,image/svg+xml,image/gif,image/bmp,.png,.jpg,.jpeg,.webp,.svg,.gif,.bmp"
const SPLIT_ACCEPT = "image/gif,image/webp,image/png,.gif,.webp,.png"

const CHECKERBOARD_STYLE: React.CSSProperties = {
  backgroundColor: "var(--md-sys-color-surface-container-low)",
  backgroundImage:
    "conic-gradient(var(--md-sys-color-surface-container-high) 25%, transparent 0 50%, var(--md-sys-color-surface-container-high) 0 75%, transparent 0)",
  backgroundSize: "14px 14px",
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function resolveErrorCopy(
  t: (key: string) => string,
  code: GifStudioErrorCode,
): { title: string; description: string } {
  return {
    title: t(`errorTitle_${code}`),
    description: t(`errorDesc_${code}`),
  }
}

function FileDownloadButton({
  file,
  label,
  downloadName,
  ariaLabel,
  variant = "default",
  size = "sm",
  disabled = false,
}: {
  file: File | null
  label: string
  downloadName?: string
  ariaLabel?: string
  variant?: "default" | "outline"
  size?: "sm" | "default"
  disabled?: boolean
}) {
  const url = useObjectUrl(file)
  if (!url || !file || disabled) {
    return (
      <Button type="button" size={size} variant={variant} aria-label={ariaLabel} disabled>
        <Download className="h-4 w-4" aria-hidden="true" />
        {label}
      </Button>
    )
  }
  return (
    <Button asChild size={size} variant={variant}>
      <a href={url} download={downloadName ?? file.name} aria-label={ariaLabel}>
        <Download className="h-4 w-4" aria-hidden="true" />
        {label}
      </a>
    </Button>
  )
}

function FileImagePreview({
  file,
  alt,
  className,
}: {
  file: File | null
  alt: string
  className?: string
}) {
  const url = useObjectUrl(file)
  if (!url) {
    return <Film className="h-6 w-6 text-md-on-surface-variant" aria-hidden="true" />
  }
  return <img src={url} alt={alt} className={className} />
}

function MakerFrameCard({
  frame,
  index,
  total,
  timingMode,
  uniformDelayMs,
  isRunning,
  onMoveUp,
  onMoveDown,
  onDuplicate,
  onRemove,
  onChangeDelay,
  onDragStart,
  onDropOn,
  t,
}: {
  frame: MakerFrameEntry
  index: number
  total: number
  timingMode: TimingMode
  uniformDelayMs: number
  isRunning: boolean
  onMoveUp: () => void
  onMoveDown: () => void
  onDuplicate: () => void
  onRemove: () => void
  onChangeDelay: (delayMs: number) => void
  onDragStart: () => void
  onDropOn: () => void
  t: (key: string) => string
}) {
  const displayIndex = index + 1
  return (
    <div
      draggable={!isRunning}
      onDragStart={onDragStart}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        onDropOn()
      }}
      className="flex flex-wrap items-center gap-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3 transition-colors hover:border-md-primary"
    >
      <div className="flex items-center gap-2 text-md-on-surface-variant">
        <GripVertical className="h-4 w-4 cursor-grab" aria-hidden="true" />
        <Badge variant="secondary" className="font-mono text-xs">
          {t("frameIndexLabel").replace("{index}", String(displayIndex))}
        </Badge>
      </div>

      <div
        style={CHECKERBOARD_STYLE}
        className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-md-outline-variant p-0.5"
      >
        <FileImagePreview
          file={frame.file}
          alt={frame.name}
          className="max-h-full max-w-full object-contain"
        />
      </div>

      <div className="min-w-0 flex-1 space-y-1">
        <p className="truncate font-mono text-xs font-medium text-md-on-surface" title={frame.name}>
          {frame.name}
        </p>
        <p className="text-xs text-md-on-surface-variant">
          {t("frameMetaLabel")
            .replace("{width}", String(frame.width))
            .replace("{height}", String(frame.height))}{" "}
          · {formatBytes(frame.file.size)}
        </p>
      </div>

      <div className="flex items-center gap-2">
        <div className="w-24">
          <NumberInput
            value={timingMode === "uniform" ? uniformDelayMs : frame.delayMs}
            min={GIF_STUDIO_LIMITS.minDelayMs}
            max={GIF_STUDIO_LIMITS.maxDelayMs}
            step={10}
            disabled={isRunning}
            aria-label={t("frameDelayInputLabel").replace("{index}", String(displayIndex))}
            onValueChange={onChangeDelay}
            className="h-8 font-mono text-xs"
          />
        </div>
        <span className="text-xs text-md-on-surface-variant">ms</span>
      </div>

      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={isRunning || index === 0}
          onClick={onMoveUp}
          aria-label={t("moveFrameUp").replace("{index}", String(displayIndex))}
          className="h-8 w-8"
        >
          <ArrowUp className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={isRunning || index === total - 1}
          onClick={onMoveDown}
          aria-label={t("moveFrameDown").replace("{index}", String(displayIndex))}
          className="h-8 w-8"
        >
          <ArrowDown className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={isRunning || total >= GIF_STUDIO_LIMITS.maxMakerInputFiles}
          onClick={onDuplicate}
          aria-label={t("duplicateFrame").replace("{index}", String(displayIndex))}
          className="h-8 w-8"
        >
          <CopyPlus className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={isRunning}
          onClick={onRemove}
          aria-label={t("removeFrame").replace("{index}", String(displayIndex))}
          className="h-8 w-8 text-md-error hover:text-md-error"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}

function SplitFrameCard({
  frame,
  total,
  framePrefix,
  isSelected,
  onSelect,
  t,
}: {
  frame: SplitFrameItem
  total: number
  framePrefix: string
  isSelected: boolean
  onSelect: () => void
  t: (key: string) => string
}) {
  const displayIndex = frame.index + 1
  const downloadFilename = formatFrameFilename(framePrefix, frame.index, total)
  return (
    <div
      className={`flex flex-col justify-between gap-2.5 rounded-2xl border p-3 transition-colors ${
        isSelected
          ? "border-md-primary bg-md-primary-container/25"
          : "border-md-outline-variant bg-md-surface-container-low"
      }`}
    >
      <button
        type="button"
        onClick={onSelect}
        style={CHECKERBOARD_STYLE}
        aria-label={t("frameCardNumber").replace("{index}", String(displayIndex))}
        className="relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-xl border border-md-outline-variant p-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-sys-color-primary)]"
      >
        <FileImagePreview
          file={frame.file}
          alt={downloadFilename}
          className="max-h-full max-w-full object-contain"
        />
        <span className="absolute left-2 top-2 rounded-md bg-md-secondary-container px-2 py-0.5 font-mono text-xs font-medium text-md-on-secondary-container">
          {t("frameCardNumber").replace("{index}", String(displayIndex))}
        </span>
      </button>

      <div className="space-y-1.5">
        <p className="truncate font-mono text-xs font-medium text-md-on-surface" title={downloadFilename}>
          {downloadFilename}
        </p>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="secondary" className="font-mono text-[11px]">
            {t("frameDelayBadge").replace("{delay}", String(frame.delayMs))}
          </Badge>
          {frame.delayNormalized && (
            <Badge variant="outline" className="text-[11px]">
              {t("frameClampedBadge").replace("{raw}", String(frame.rawDelayMs))}
            </Badge>
          )}
          <Badge variant="outline" className="text-[11px]">
            {t("frameDisposalBadge").replace("{method}", String(frame.disposalMethod))}
          </Badge>
          {frame.hasTransparency && (
            <Badge variant="outline" className="text-[11px]">
              {t("frameTransparentBadge")}
            </Badge>
          )}
          {frame.interlaced && (
            <Badge variant="outline" className="text-[11px]">
              {t("frameInterlacedBadge")}
            </Badge>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        <FileDownloadButton
          file={frame.file}
          downloadName={downloadFilename}
          label={t("downloadFramePng")}
        />
        <SendToMenu
          value={frame.file}
          source={`${t("sendSplitFramePrefix").replace("{index}", String(displayIndex))}`}
          filename={downloadFilename}
          compact
        />
      </div>
    </div>
  )
}

export default function GifStudioPage() {
  const t = useTranslations("gifStudio", zhGifStudio)
  const runtimeParams = useToolRuntimeParams()
  const baseId = useId()

  const [activeTab, setActiveTab] = useState<GifStudioTab>("make")
  const activeTabRef = useRef<GifStudioTab>("make")
  const updateActiveTab = useCallback((tab: GifStudioTab) => {
    activeTabRef.current = tab
    setActiveTab(tab)
  }, [])

  // Maker state
  const [makerFrames, setMakerFrames] = useState<MakerFrameEntry[]>([])
  const makerFramesRef = useRef<MakerFrameEntry[]>([])
  const updateMakerFramesState = useCallback(
    (updater: (prev: MakerFrameEntry[]) => MakerFrameEntry[]) => {
      const next = updater(makerFramesRef.current)
      makerFramesRef.current = next
      setMakerFrames(next)
    },
    [],
  )
  const [makerOptions, setMakerOptions] = useState<GifMakerOptions>(DEFAULT_GIF_MAKER_OPTIONS)
  const makerOptionsRef = useRef<GifMakerOptions>(DEFAULT_GIF_MAKER_OPTIONS)
  const updateMakerOptionsState = useCallback(
    (updater: (prev: GifMakerOptions) => GifMakerOptions) => {
      const next = updater(makerOptionsRef.current)
      makerOptionsRef.current = next
      setMakerOptions(next)
    },
    [],
  )
  const [makerResult, setMakerResult] = useState<GifSynthesisResult | null>(null)
  const [draggedFrameId, setDraggedFrameId] = useState<string | null>(null)

  // Splitter state
  const [splitResult, setSplitResult] = useState<GifSplitResult | null>(null)
  const [splitZipFile, setSplitZipFile] = useState<File | null>(null)
  const [framePrefix, setFramePrefix] = useState("frame")
  const [playerFrameIndex, setPlayerFrameIndex] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1)

  // Async task guard (monotonic taskSeqRef + AbortController)
  const [runningTask, setRunningTask] = useState<ActiveTaskKind | null>(null)
  const runningTaskRef = useRef<ActiveTaskKind | null>(null)
  const taskSeqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const [progress, setProgress] = useState<{
    percent: number
    stage: "prepare" | "encode" | "decode" | "zip"
  } | null>(null)
  const [errorState, setErrorState] = useState<{
    code: GifStudioErrorCode
    detail?: string
  } | null>(null)
  const [cancelledMessage, setCancelledMessage] = useState(false)
  const [transferNotice, setTransferNotice] = useState<string | null>(null)

  const isRunning = runningTask !== null

  const setTaskState = useCallback((next: ActiveTaskKind | null) => {
    runningTaskRef.current = next
    setRunningTask(next)
  }, [])

  const supersedeActiveTask = useCallback(() => {
    const nextSeq = ++taskSeqRef.current
    abortRef.current?.abort()
    abortRef.current = null
    setTaskState(null)
    setProgress(null)
    return nextSeq
  }, [setTaskState])

  const supersedeTasksIn = useCallback(
    (targets: readonly ActiveTaskKind[]) => {
      if (runningTaskRef.current !== null && targets.includes(runningTaskRef.current)) {
        supersedeActiveTask()
      }
    },
    [supersedeActiveTask],
  )

  useEffect(() => {
    const seqRef = taskSeqRef
    const activeAbortRef = abortRef
    return () => {
      seqRef.current += 1
      activeAbortRef.current?.abort()
      activeAbortRef.current = null
    }
  }, [])

  // Feature deep-link support
  useEffect(() => {
    const feature = runtimeParams?.feature?.trim().toLowerCase()
    if (!feature) return
    if (feature === "split" || feature.includes("拆")) {
      updateActiveTab("split")
    } else if (feature === "ping-pong" || feature.includes("往返")) {
      updateActiveTab("make")
      updateMakerOptionsState((prev) => ({ ...prev, playbackOrder: "ping-pong" }))
    } else if (feature === "make" || feature.includes("合成")) {
      updateActiveTab("make")
    }
  }, [runtimeParams?.feature, updateActiveTab, updateMakerOptionsState])

  const invalidateMakerOutputs = useCallback(() => {
    supersedeTasksIn(["encode"])
    setMakerResult(null)
    setErrorState(null)
    setCancelledMessage(false)
  }, [supersedeTasksIn])

  const invalidateSplitZip = useCallback(() => {
    supersedeTasksIn(["zip"])
    setSplitZipFile(null)
  }, [supersedeTasksIn])

  const invalidateSplitOutputs = useCallback(() => {
    supersedeTasksIn(["decode", "zip"])
    setSplitResult(null)
    setSplitZipFile(null)
    setIsPlaying(false)
    setPlayerFrameIndex(0)
    setErrorState(null)
    setCancelledMessage(false)
  }, [supersedeTasksIn])

  const handleUserCancel = useCallback(() => {
    supersedeActiveTask()
    setErrorState(null)
    setCancelledMessage(true)
  }, [supersedeActiveTask])

  const updateMakerOptions = useCallback(
    (patch: Partial<GifMakerOptions>) => {
      invalidateMakerOutputs()
      updateMakerOptionsState((prev) => ({ ...prev, ...patch }))
    },
    [invalidateMakerOutputs, updateMakerOptionsState],
  )

  // Maker actions
  const handleAddMakerFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return
      const seq = supersedeActiveTask()
      setMakerResult(null)
      setErrorState(null)
      setCancelledMessage(false)

      const controller = new AbortController()
      abortRef.current = controller
      setTaskState("maker-load")
      setProgress({ percent: 15, stage: "prepare" })

      try {
        const added = await expandMakerFiles(
          files,
          makerFramesRef.current.length,
          makerOptions.globalDelayMs,
          controller.signal,
        )
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        updateMakerFramesState((prev) => [...prev, ...added])
      } catch (cause) {
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        const err = normalizeGifStudioError(cause, "corruptImage")
        if (err.code !== "cancelled") {
          setErrorState({ code: err.code, detail: err.detail })
        }
      } finally {
        if (taskSeqRef.current === seq) {
          abortRef.current = null
          setTaskState(null)
          setProgress(null)
        }
      }
    },
    [makerOptions.globalDelayMs, setTaskState, supersedeActiveTask, updateMakerFramesState],
  )

  const handleLoadSampleFrames = useCallback(() => {
    supersedeActiveTask()
    setMakerResult(null)
    setErrorState(null)
    setCancelledMessage(false)
    setTransferNotice(null)
    const samples = createSampleMakerFrames()
    updateMakerFramesState(() => samples)
    updateMakerOptionsState((prev) => ({
      ...prev,
      timingMode: "per-frame",
      globalDelayMs: 110,
    }))
  }, [supersedeActiveTask, updateMakerFramesState, updateMakerOptionsState])

  const handleClearMakerFrames = useCallback(() => {
    supersedeTasksIn(["maker-load", "encode"])
    updateMakerFramesState(() => [])
    setMakerResult(null)
    setErrorState(null)
    setCancelledMessage(false)
    setTransferNotice(null)
  }, [supersedeTasksIn, updateMakerFramesState])

  const handleMoveFrame = useCallback(
    (index: number, direction: -1 | 1) => {
      const target = index + direction
      if (target < 0 || target >= makerFramesRef.current.length) return
      invalidateMakerOutputs()
      updateMakerFramesState((prev) => {
        const copy = [...prev]
        const [item] = copy.splice(index, 1)
        copy.splice(target, 0, item)
        return copy
      })
    },
    [invalidateMakerOutputs, updateMakerFramesState],
  )

  const handleReorderFrame = useCallback(
    (sourceId: string, targetId: string) => {
      if (!sourceId || sourceId === targetId) return
      const current = makerFramesRef.current
      const fromIdx = current.findIndex((item) => item.id === sourceId)
      const toIdx = current.findIndex((item) => item.id === targetId)
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return
      invalidateMakerOutputs()
      updateMakerFramesState((prev) => {
        const copy = [...prev]
        const [item] = copy.splice(fromIdx, 1)
        copy.splice(toIdx, 0, item)
        return copy
      })
    },
    [invalidateMakerOutputs, updateMakerFramesState],
  )

  const handleDuplicateFrame = useCallback(
    (index: number) => {
      if (makerFramesRef.current.length >= GIF_STUDIO_LIMITS.maxMakerInputFiles) {
        setErrorState({ code: "frameLimit" })
        return
      }
      invalidateMakerOutputs()
      updateMakerFramesState((prev) => {
        const source = prev[index]
        if (!source) return prev
        const copy = [...prev]
        copy.splice(index + 1, 0, {
          ...source,
          id: createClientId("gif-frame"),
        })
        return copy
      })
    },
    [invalidateMakerOutputs, updateMakerFramesState],
  )

  const handleRemoveFrame = useCallback(
    (id: string) => {
      invalidateMakerOutputs()
      updateMakerFramesState((prev) => prev.filter((item) => item.id !== id))
    },
    [invalidateMakerOutputs, updateMakerFramesState],
  )

  const handleChangeFrameDelay = useCallback(
    (id: string, delayMs: number) => {
      invalidateMakerOutputs()
      const wasUniform = makerOptionsRef.current.timingMode === "uniform"
      const uniformDelay = makerOptionsRef.current.globalDelayMs
      updateMakerOptionsState((prev) => ({ ...prev, timingMode: "per-frame" }))
      updateMakerFramesState((prev) =>
        prev.map((item) => {
          if (item.id === id) return { ...item, delayMs }
          return wasUniform ? { ...item, delayMs: uniformDelay } : item
        }),
      )
    },
    [invalidateMakerOutputs, updateMakerFramesState, updateMakerOptionsState],
  )

  const handleApplyGlobalDelayToAll = useCallback(() => {
    invalidateMakerOutputs()
    const delay = makerOptions.globalDelayMs
    updateMakerFramesState((prev) => prev.map((item) => ({ ...item, delayMs: delay })))
  }, [invalidateMakerOutputs, makerOptions.globalDelayMs, updateMakerFramesState])

  const handleSynthesizeGif = async () => {
    if (makerFramesRef.current.length === 0) return
    const seq = supersedeActiveTask()
    setMakerResult(null)
    setErrorState(null)
    setCancelledMessage(false)

    const controller = new AbortController()
    abortRef.current = controller
    setTaskState("encode")
    setProgress({ percent: 5, stage: "prepare" })

    try {
      const result = await synthesizeGif(makerFramesRef.current, makerOptions, {
        signal: controller.signal,
        onProgress: (p) => {
          if (taskSeqRef.current === seq && !controller.signal.aborted) {
            setProgress({ percent: p.percent, stage: p.stage })
          }
        },
      })
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setMakerResult(result)
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizeGifStudioError(cause)
      if (err.code !== "cancelled") {
        setErrorState({ code: err.code, detail: err.detail })
      }
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setTaskState(null)
        setProgress(null)
      }
    }
  }

  // Splitter actions
  const handleSplitFile = useCallback(
    async (file: File) => {
      const seq = supersedeActiveTask()
      setSplitResult(null)
      setSplitZipFile(null)
      setIsPlaying(false)
      setPlayerFrameIndex(0)
      setErrorState(null)
      setCancelledMessage(false)

      const controller = new AbortController()
      abortRef.current = controller
      setTaskState("decode")
      setProgress({ percent: 5, stage: "decode" })

      try {
        const result = await splitAnimatedImage(file, framePrefix, {
          signal: controller.signal,
          onProgress: (p) => {
            if (taskSeqRef.current === seq && !controller.signal.aborted) {
              setProgress({ percent: p.percent, stage: p.stage })
            }
          },
        })
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        setSplitResult(result)
        setPlayerFrameIndex(0)
        setIsPlaying(result.frames.length > 1)
      } catch (cause) {
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        const err = normalizeGifStudioError(cause, "corruptGif")
        if (err.code !== "cancelled") {
          setErrorState({ code: err.code, detail: err.detail })
        }
      } finally {
        if (taskSeqRef.current === seq) {
          abortRef.current = null
          setTaskState(null)
          setProgress(null)
        }
      }
    },
    [framePrefix, setTaskState, supersedeActiveTask],
  )

  const handleLoadSampleGif = useCallback(() => {
    setTransferNotice(null)
    const sampleGif = createSampleAnimatedGifFile()
    void handleSplitFile(sampleGif)
  }, [handleSplitFile])

  const handlePackSplitZip = async () => {
    if (!splitResult || splitResult.frames.length === 0) return
    const seq = supersedeActiveTask()
    setSplitZipFile(null)
    setErrorState(null)
    setCancelledMessage(false)

    const controller = new AbortController()
    abortRef.current = controller
    setTaskState("zip")
    setProgress({ percent: 5, stage: "zip" })

    try {
      const zipFile = await createGifFramesZipArchive(splitResult, framePrefix, {
        signal: controller.signal,
        onProgress: (p) => {
          if (taskSeqRef.current === seq && !controller.signal.aborted) {
            setProgress({ percent: p.percent, stage: p.stage })
          }
        },
      })
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setSplitZipFile(zipFile)
    } catch (cause) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      const err = normalizeGifStudioError(cause)
      if (err.code !== "cancelled") {
        setErrorState({ code: err.code, detail: err.detail })
      }
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setTaskState(null)
        setProgress(null)
      }
    }
  }

  const handleSendAllSplitToMaker = useCallback(() => {
    if (!splitResult || splitResult.frames.length === 0) return
    supersedeActiveTask()
    setMakerResult(null)
    setErrorState(null)
    setCancelledMessage(false)
    setIsPlaying(false)

    const entries: MakerFrameEntry[] = splitResult.frames.map((frame, i) => ({
      id: createClientId("gif-loopback"),
      file: frame.file,
      name: formatFrameFilename(framePrefix, i, splitResult.frames.length),
      width: frame.width,
      height: frame.height,
      delayMs: Math.max(GIF_STUDIO_LIMITS.minDelayMs, frame.delayMs),
      container: "png",
    }))

    const firstDelay = entries[0]?.delayMs ?? GIF_STUDIO_LIMITS.defaultDelayMs
    const allSameDelay = entries.every((entry) => entry.delayMs === firstDelay)

    let nextLoopMode: LoopMode = "infinite"
    let nextLoopCount = 3
    if (splitResult.loopCount === null) {
      nextLoopMode = "once"
    } else if (splitResult.loopCount > 0) {
      nextLoopMode = "custom"
      nextLoopCount = splitResult.loopCount
    }

    updateMakerFramesState(() => entries)
    updateMakerOptionsState((prev) => ({
      ...prev,
      timingMode: allSameDelay ? "uniform" : "per-frame",
      globalDelayMs: firstDelay,
      loopMode: nextLoopMode,
      loopCount: nextLoopCount,
      sizeMode: "first-frame",
    }))
    updateActiveTab("make")
    setTransferNotice(
      t("loopbackNotice").replace("{count}", String(entries.length)),
    )
  }, [
    framePrefix,
    splitResult,
    supersedeActiveTask,
    t,
    updateActiveTab,
    updateMakerFramesState,
    updateMakerOptionsState,
  ])

  const handleSendMakerOutputToSplit = useCallback(() => {
    if (!makerResult) return
    setTransferNotice(null)
    updateActiveTab("split")
    void handleSplitFile(makerResult.file)
  }, [handleSplitFile, makerResult, updateActiveTab])

  // Cross-tool incoming handoff (unwraps File, Blob, File[], or data:image/* with smart routing)
  useIncomingInput((transfer) => {
    void (async () => {
      const seq = supersedeActiveTask()
      setErrorState(null)
      setCancelledMessage(false)
      setTransferNotice(null)
      try {
        const files = unwrapIncomingGifTransfer(transfer.value)
        const routed = await detectTransferRoute(files)
        if (taskSeqRef.current !== seq) return

        if (routed.tab === "split" && routed.files[0]) {
          updateActiveTab("split")
          setTransferNotice(t("transferRoutedSplit"))
          await handleSplitFile(routed.files[0])
          return
        }

        updateActiveTab("make")
        setTransferNotice(
          t("transferRoutedMake").replace("{count}", String(routed.files.length)),
        )
        await handleAddMakerFiles(routed.files)
      } catch (cause) {
        if (taskSeqRef.current !== seq) return
        const err = normalizeGifStudioError(cause, "unsupportedFormat")
        setErrorState({ code: err.code, detail: err.detail })
      }
    })()
  })

  // Global Ctrl+V paste routed to active tab
  usePasteFiles((files) => {
    if (!files.length) return
    if (activeTabRef.current === "split") {
      const candidate = files.find((f) => f.type.startsWith("image/")) ?? files[0]
      if (candidate) void handleSplitFile(candidate)
    } else {
      void handleAddMakerFiles(files)
    }
  })

  // Interactive frame player timer
  useEffect(() => {
    if (!isPlaying || activeTab !== "split" || !splitResult || splitResult.frames.length <= 1) {
      return
    }
    const frames = splitResult.frames
    const current = frames[playerFrameIndex] ?? frames[0]
    const intervalMs = Math.max(
      16,
      Math.round((current?.delayMs ?? GIF_STUDIO_LIMITS.defaultDelayMs) / playbackSpeed),
    )
    const timer = window.setTimeout(() => {
      setPlayerFrameIndex((prev) => (prev + 1) % frames.length)
    }, intervalMs)
    return () => window.clearTimeout(timer)
  }, [activeTab, isPlaying, playbackSpeed, playerFrameIndex, splitResult])

  const makerPreviewSummary = useMemo(() => {
    if (makerFrames.length === 0) return null
    try {
      const target = resolveMakerCanvasSize(makerFrames, makerOptions)
      const seqFrames = buildPlaybackSequence(makerFrames, makerOptions.playbackOrder)
      const totalDurationMs = seqFrames.reduce(
        (acc, f) =>
          acc + (makerOptions.timingMode === "uniform" ? makerOptions.globalDelayMs : f.delayMs),
        0,
      )
      return {
        width: target.width,
        height: target.height,
        frameCount: seqFrames.length,
        totalDurationMs,
        overFrameLimit: seqFrames.length > GIF_STUDIO_LIMITS.maxFrames,
      }
    } catch {
      return null
    }
  }, [makerFrames, makerOptions])

  const activeErrorCopy = errorState ? resolveErrorCopy(t, errorState.code) : null
  const quickDelayLabel = useMemo(() => {
    const preset = QUICK_DELAY_PRESETS.find((item) => item.delayMs === makerOptions.globalDelayMs)
    if (preset) return preset.label
    return `~${delayMsToFps(makerOptions.globalDelayMs)} FPS (${makerOptions.globalDelayMs} ms)`
  }, [makerOptions.globalDelayMs])
  const currentSplitFrame =
    splitResult && splitResult.frames.length > 0
      ? (splitResult.frames[playerFrameIndex] ?? splitResult.frames[0])
      : null

  const progressLabel = useMemo(() => {
    if (!progress) return t("progressPrepare").replace("{pct}", "0")
    const pct = String(progress.percent)
    if (progress.stage === "encode") return t("progressEncode").replace("{pct}", pct)
    if (progress.stage === "decode") return t("progressDecode").replace("{pct}", pct)
    if (progress.stage === "zip") return t("progressZip").replace("{pct}", pct)
    return t("progressPrepare").replace("{pct}", pct)
  }, [progress, t])

  const loopSummaryText = useMemo(() => {
    if (!makerResult) return ""
    if (makerResult.loopCount === 0) return t("loopSummaryInfinite")
    if (makerResult.loopCount === null) return t("loopSummaryOnce")
    return t("loopSummaryCount").replace("{count}", String(makerResult.loopCount))
  }, [makerResult, t])

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-1 pb-10 sm:px-3">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <Film className="mt-0.5 h-7 w-7 shrink-0 text-md-primary" aria-hidden="true" />
          <div>
            <h1 className="text-2xl font-semibold text-md-on-surface">{t("title")}</h1>
            <p className="mt-1 text-sm text-md-on-surface-variant">{t("description")}</p>
          </div>
        </div>
        <Badge variant="secondary" className="gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 text-md-primary" aria-hidden="true" />
          {t("localBadge")}
        </Badge>
      </div>

      {/* Progress / Cancellation / Transfer / Error Banners */}
      {isRunning && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-4"
        >
          <div className="flex items-center gap-2.5 text-sm text-md-on-surface">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-md-primary" aria-hidden="true" />
            <span>{progressLabel}</span>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={handleUserCancel}>
            <Square className="h-3.5 w-3.5" aria-hidden="true" />
            {t("cancelTask")}
          </Button>
        </div>
      )}

      {cancelledMessage && !isRunning && (
        <p
          role="status"
          className="rounded-xl border border-md-outline-variant bg-md-surface-container-low px-4 py-3 text-sm text-md-on-surface-variant"
        >
          {t("cancelledNotice")}
        </p>
      )}

      {transferNotice && !isRunning && (
        <p
          role="status"
          className="rounded-xl border border-md-outline-variant bg-md-secondary-container px-4 py-2.5 text-sm text-md-on-secondary-container"
        >
          {transferNotice}
        </p>
      )}

      {activeErrorCopy && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl bg-md-error-container p-4 text-md-on-error-container"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-semibold">{activeErrorCopy.title}</p>
            <p className="text-xs leading-relaxed">{activeErrorCopy.description}</p>
            {errorState?.detail && (
              <p className="break-all font-mono text-[11px] opacity-85">{errorState.detail}</p>
            )}
          </div>
        </div>
      )}

      {/* Dual Tabs: GIF Maker | Frame Splitter */}
      <Tabs value={activeTab} onValueChange={(v) => updateActiveTab(v as GifStudioTab)}>
        <TabsList className="mb-4 grid w-full max-w-md grid-cols-2">
          <TabsTrigger value="make" className="gap-2">
            <Layers className="h-4 w-4" aria-hidden="true" />
            {t("tabMake")}
          </TabsTrigger>
          <TabsTrigger value="split" className="gap-2">
            <Scissors className="h-4 w-4" aria-hidden="true" />
            {t("tabSplit")}
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: GIF Maker */}
        <TabsContent value="make" forceMount className="data-[state=inactive]:hidden">
          <PanelActivityProvider active={activeTab === "make"}>
            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
              {/* Left Column: Frames + Settings */}
              <div className="space-y-4">
                <Card>
                  <CardContent className="space-y-4 p-4 sm:p-5">
                    <FileDropZone
                      onFiles={(files) => void handleAddMakerFiles(files)}
                      accept={MAKER_ACCEPT}
                      multiple
                      maxBytes={GIF_STUDIO_LIMITS.maxInputFileBytes}
                      disabled={isRunning}
                      icon={
                        <ImagePlus
                          className="mx-auto mb-3 h-9 w-9 text-md-primary"
                          aria-hidden="true"
                        />
                      }
                      title={t("makerDropTitle")}
                      hint={t("makerDropHint")}
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isRunning}
                        onClick={handleLoadSampleFrames}
                      >
                        <Sparkles className="h-4 w-4" aria-hidden="true" />
                        {t("loadSampleFrames")}
                      </Button>
                      {makerFrames.length > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isRunning}
                          onClick={handleClearMakerFrames}
                          className="text-md-error hover:text-md-error"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                          {t("clearFrames")}
                        </Button>
                      )}
                    </div>

                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h2 className="text-sm font-semibold text-md-on-surface">
                          {t("frameQueueTitle").replace("{count}", String(makerFrames.length))}
                        </h2>
                        {makerPreviewSummary && (
                          <Badge variant="outline" className="font-mono text-xs">
                            {makerPreviewSummary.width} × {makerPreviewSummary.height} px ·{" "}
                            {makerPreviewSummary.frameCount}f ·{" "}
                            {makerPreviewSummary.totalDurationMs} ms
                          </Badge>
                        )}
                      </div>

                      {makerFrames.length === 0 ? (
                        <p className="rounded-xl border border-dashed border-md-outline-variant bg-md-surface-container-low px-4 py-6 text-center text-xs text-md-on-surface-variant">
                          {t("frameQueueEmpty")}
                        </p>
                      ) : (
                        <div className="max-h-[380px] space-y-2 overflow-y-auto pr-1">
                          {makerFrames.map((frame, index) => (
                            <MakerFrameCard
                              key={frame.id}
                              frame={frame}
                              index={index}
                              total={makerFrames.length}
                              timingMode={makerOptions.timingMode}
                              uniformDelayMs={makerOptions.globalDelayMs}
                              isRunning={isRunning}
                              onMoveUp={() => handleMoveFrame(index, -1)}
                              onMoveDown={() => handleMoveFrame(index, 1)}
                              onDuplicate={() => handleDuplicateFrame(index)}
                              onRemove={() => handleRemoveFrame(frame.id)}
                              onChangeDelay={(val) => handleChangeFrameDelay(frame.id, val)}
                              onDragStart={() => setDraggedFrameId(frame.id)}
                              onDropOn={() => {
                                if (draggedFrameId) handleReorderFrame(draggedFrameId, frame.id)
                                setDraggedFrameId(null)
                              }}
                              t={t}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>

                {/* Timing, Order, Loop & Canvas Settings */}
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-base">{t("timingSectionTitle")}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-2">
                      <Label className="text-xs">{t("timingModeLabel")}</Label>
                      <SegmentedControl
                        value={makerOptions.timingMode}
                        onValueChange={(v) => updateMakerOptions({ timingMode: v as TimingMode })}
                        className="grid h-auto w-full grid-cols-2"
                        aria-label={t("timingModeLabel")}
                      >
                        <SegmentedControlItem value="uniform" className="py-1.5 text-xs">
                          {t("timingUniform")}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="per-frame" className="py-1.5 text-xs">
                          {t("timingPerFrame")}
                        </SegmentedControlItem>
                      </SegmentedControl>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor={`${baseId}-global-delay`} className="text-xs">
                          {t("globalDelayLabel")}
                        </Label>
                        <NumberInput
                          id={`${baseId}-global-delay`}
                          value={makerOptions.globalDelayMs}
                          min={GIF_STUDIO_LIMITS.minDelayMs}
                          max={GIF_STUDIO_LIMITS.maxDelayMs}
                          step={10}
                          disabled={isRunning}
                          data-primary-input={activeTab === "make" ? "" : undefined}
                          aria-label={t("globalDelayLabel")}
                          onValueChange={(val) => updateMakerOptions({ globalDelayMs: val })}
                        />
                        <p className="text-[11px] text-md-on-surface-variant">
                          {t("globalDelayHint").replace(
                            "{fps}",
                            String(delayMsToFps(makerOptions.globalDelayMs)),
                          )}
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor={`${baseId}-quick-fps`} className="text-xs">
                          {t("globalFpsLabel")}
                        </Label>
                        <div className="flex items-center gap-2">
                          <Select
                            value={String(makerOptions.globalDelayMs)}
                            onValueChange={(msStr) =>
                              updateMakerOptions({
                                globalDelayMs: Number(msStr),
                              })
                            }
                          >
                            <SelectTrigger id={`${baseId}-quick-fps`} aria-label={t("globalFpsLabel")}>
                              <SelectValue>{quickDelayLabel}</SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {!QUICK_DELAY_PRESETS.some(
                                (preset) => preset.delayMs === makerOptions.globalDelayMs,
                              ) && (
                                <SelectItem value={String(makerOptions.globalDelayMs)}>
                                  ~{delayMsToFps(makerOptions.globalDelayMs)} FPS (
                                  {makerOptions.globalDelayMs} ms)
                                </SelectItem>
                              )}
                              {QUICK_DELAY_PRESETS.map((preset) => (
                                <SelectItem key={preset.delayMs} value={String(preset.delayMs)}>
                                  {preset.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {makerFrames.length > 0 && makerOptions.timingMode === "per-frame" && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={handleApplyGlobalDelayToAll}
                              className="shrink-0 text-xs"
                            >
                              {t("applyDelayToAll")}
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label className="text-xs">{t("playbackOrderLabel")}</Label>
                      <SegmentedControl
                        value={makerOptions.playbackOrder}
                        onValueChange={(v) =>
                          updateMakerOptions({ playbackOrder: v as PlaybackOrder })
                        }
                        className="grid h-auto w-full grid-cols-3"
                        aria-label={t("playbackOrderLabel")}
                      >
                        <SegmentedControlItem value="normal" className="py-1.5 text-xs">
                          {t("orderNormal")}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="reverse" className="py-1.5 text-xs">
                          {t("orderReverse")}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="ping-pong" className="py-1.5 text-xs">
                          {t("orderPingPong")}
                        </SegmentedControlItem>
                      </SegmentedControl>
                    </div>

                    <div className="space-y-2">
                      <Label className="text-xs">{t("loopSectionTitle")}</Label>
                      <SegmentedControl
                        value={makerOptions.loopMode}
                        onValueChange={(v) => updateMakerOptions({ loopMode: v as LoopMode })}
                        className="grid h-auto w-full grid-cols-3"
                        aria-label={t("loopSectionTitle")}
                      >
                        <SegmentedControlItem value="infinite" className="py-1.5 text-xs">
                          {t("loopInfinite")}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="once" className="py-1.5 text-xs">
                          {t("loopOnce")}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="custom" className="py-1.5 text-xs">
                          {t("loopCustom")}
                        </SegmentedControlItem>
                      </SegmentedControl>
                      {makerOptions.loopMode === "custom" && (
                        <div className="space-y-1 pt-1">
                          <Label htmlFor={`${baseId}-loop-count`} className="text-xs">
                            {t("loopCountLabel")}
                          </Label>
                          <NumberInput
                            id={`${baseId}-loop-count`}
                            value={makerOptions.loopCount}
                            min={1}
                            max={65535}
                            step={1}
                            disabled={isRunning}
                            aria-label={t("loopCountLabel")}
                            onValueChange={(val) => updateMakerOptions({ loopCount: val })}
                          />
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-base">{t("canvasSectionTitle")}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-2">
                      <Label className="text-xs">{t("sizeModeLabel")}</Label>
                      <SegmentedControl
                        value={makerOptions.sizeMode}
                        onValueChange={(v) =>
                          updateMakerOptions({ sizeMode: v as CanvasSizeMode })
                        }
                        className="grid h-auto w-full grid-cols-3"
                        aria-label={t("sizeModeLabel")}
                      >
                        <SegmentedControlItem value="first-frame" className="py-1.5 text-xs">
                          {t("sizeFirstFrame")}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="max-bounds" className="py-1.5 text-xs">
                          {t("sizeMaxBounds")}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="custom" className="py-1.5 text-xs">
                          {t("sizeCustom")}
                        </SegmentedControlItem>
                      </SegmentedControl>
                      {makerOptions.sizeMode === "custom" && (
                        <div className="grid grid-cols-2 gap-3 pt-1">
                          <div className="space-y-1">
                            <Label htmlFor={`${baseId}-custom-w`} className="text-xs">
                              {t("customWidthLabel")}
                            </Label>
                            <NumberInput
                              id={`${baseId}-custom-w`}
                              value={makerOptions.customWidth}
                              min={1}
                              max={GIF_STUDIO_LIMITS.maxFrameEdge}
                              disabled={isRunning}
                              aria-label={t("customWidthLabel")}
                              onValueChange={(val) => updateMakerOptions({ customWidth: val })}
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor={`${baseId}-custom-h`} className="text-xs">
                              {t("customHeightLabel")}
                            </Label>
                            <NumberInput
                              id={`${baseId}-custom-h`}
                              value={makerOptions.customHeight}
                              min={1}
                              max={GIF_STUDIO_LIMITS.maxFrameEdge}
                              disabled={isRunning}
                              aria-label={t("customHeightLabel")}
                              onValueChange={(val) => updateMakerOptions({ customHeight: val })}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor={`${baseId}-fit-mode`} className="text-xs">
                          {t("fitModeLabel")}
                        </Label>
                        <Select
                          value={makerOptions.fitMode}
                          onValueChange={(v) =>
                            updateMakerOptions({ fitMode: v as CanvasFitMode })
                          }
                        >
                          <SelectTrigger id={`${baseId}-fit-mode`} aria-label={t("fitModeLabel")}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="contain">{t("fitContain")}</SelectItem>
                            <SelectItem value="cover">{t("fitCover")}</SelectItem>
                            <SelectItem value="stretch">{t("fitStretch")}</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-xs">{t("backgroundModeLabel")}</Label>
                        <SegmentedControl
                          value={makerOptions.backgroundMode}
                          onValueChange={(v) =>
                            updateMakerOptions({ backgroundMode: v as CanvasBackgroundMode })
                          }
                          className="grid h-auto w-full grid-cols-2"
                          aria-label={t("backgroundModeLabel")}
                        >
                          <SegmentedControlItem value="transparent" className="py-1.5 text-xs">
                            {t("bgTransparent")}
                          </SegmentedControlItem>
                          <SegmentedControlItem value="solid" className="py-1.5 text-xs">
                            {t("bgSolid")}
                          </SegmentedControlItem>
                        </SegmentedControl>
                      </div>
                    </div>

                    {makerOptions.backgroundMode === "solid" && (
                      <div className="flex items-center gap-3">
                        <Label htmlFor={`${baseId}-bg-color`} className="text-xs">
                          {t("backgroundColorLabel")}
                        </Label>
                        <input
                          id={`${baseId}-bg-color`}
                          type="color"
                          value={makerOptions.backgroundColor}
                          onChange={(e) =>
                            updateMakerOptions({ backgroundColor: e.target.value })
                          }
                          aria-label={t("backgroundColorLabel")}
                          className="h-9 w-11 cursor-pointer rounded-lg border border-md-outline-variant bg-md-surface p-0.5"
                        />
                        <span className="font-mono text-xs text-md-on-surface-variant">
                          {makerOptions.backgroundColor}
                        </span>
                      </div>
                    )}

                    <div className="grid gap-3 border-t border-md-outline-variant/60 pt-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor={`${baseId}-palette-mode`} className="text-xs">
                          {t("paletteModeLabel")}
                        </Label>
                        <Select
                          value={makerOptions.paletteMode}
                          onValueChange={(v) =>
                            updateMakerOptions({ paletteMode: v as GifPaletteMode })
                          }
                        >
                          <SelectTrigger
                            id={`${baseId}-palette-mode`}
                            aria-label={t("paletteModeLabel")}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="per-frame">{t("palettePerFrame")}</SelectItem>
                            <SelectItem value="global">{t("paletteGlobal")}</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor={`${baseId}-max-colors`} className="text-xs">
                          {t("maxColorsLabel")}
                        </Label>
                        <Select
                          value={String(makerOptions.maxColors)}
                          onValueChange={(v) =>
                            updateMakerOptions({ maxColors: Number(v) })
                          }
                        >
                          <SelectTrigger
                            id={`${baseId}-max-colors`}
                            aria-label={t("maxColorsLabel")}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {[256, 128, 64, 32, 16].map((count) => (
                              <SelectItem key={count} value={String(count)}>
                                {count}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    <Button
                      type="button"
                      size="lg"
                      disabled={isRunning || makerFrames.length === 0}
                      onClick={() => void handleSynthesizeGif()}
                      className="w-full gap-2"
                    >
                      {runningTask === "encode" ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Film className="h-4 w-4" aria-hidden="true" />
                      )}
                      {makerResult ? t("resynthesizeButton") : t("synthesizeButton")}
                    </Button>
                  </CardContent>
                </Card>
              </div>

              {/* Right Column: Synthesized GIF Preview & Output */}
              <div className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">{t("makerResultTitle")}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {!makerResult ? (
                      <div
                        style={CHECKERBOARD_STYLE}
                        className="flex min-h-[280px] flex-col items-center justify-center rounded-2xl border border-dashed border-md-outline-variant p-6 text-center"
                      >
                        <Film
                          className="mb-3 h-10 w-10 text-md-on-surface-variant"
                          aria-hidden="true"
                        />
                        <p className="max-w-sm text-xs leading-relaxed text-md-on-surface-variant">
                          {t("makerResultEmpty")}
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <div
                          style={CHECKERBOARD_STYLE}
                          className="flex min-h-[280px] items-center justify-center overflow-hidden rounded-2xl border border-md-outline-variant p-3"
                        >
                          <FileImagePreview
                            file={makerResult.file}
                            alt={makerResult.file.name}
                            className="max-h-[380px] max-w-full object-contain"
                          />
                        </div>

                        <div className="space-y-2">
                          <p className="font-mono text-xs text-md-on-surface">
                            {t("makerResultStats")
                              .replace("{width}", String(makerResult.width))
                              .replace("{height}", String(makerResult.height))
                              .replace("{frames}", String(makerResult.frameCount))
                              .replace("{duration}", String(makerResult.totalDurationMs))
                              .replace("{size}", formatBytes(makerResult.file.size))
                              .replace("{ms}", String(makerResult.elapsedMs))}
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <Badge variant="secondary" className="gap-1">
                              <Repeat className="h-3 w-3" aria-hidden="true" />
                              {loopSummaryText}
                            </Badge>
                            <Badge variant="outline">
                              {makerResult.paletteMode === "per-frame"
                                ? t("palettePerFrame")
                                : t("paletteGlobal")}
                            </Badge>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <FileDownloadButton
                            file={makerResult.file}
                            label={t("downloadGif")}
                            variant="default"
                            size="default"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            disabled={isRunning}
                            onClick={handleSendMakerOutputToSplit}
                          >
                            <Scissors className="h-4 w-4" aria-hidden="true" />
                            {t("sendToSplitterBtn")}
                          </Button>
                          <SendToMenu
                            value={makerResult.file}
                            source={t("sendMakerOutputSource")}
                            filename={makerResult.file.name}
                          />
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>
          </PanelActivityProvider>
        </TabsContent>

        {/* Tab 2: Frame Splitter */}
        <TabsContent value="split" forceMount className="data-[state=inactive]:hidden">
          <PanelActivityProvider active={activeTab === "split"}>
            <div className="space-y-5">
              <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
                {/* Left: Upload + Prefix + Actions */}
                <div className="space-y-4">
                  <Card>
                    <CardContent className="space-y-4 p-4 sm:p-5">
                      <FileDropZone
                        onFiles={(files) => {
                          if (files[0]) void handleSplitFile(files[0])
                        }}
                        accept={SPLIT_ACCEPT}
                        multiple={false}
                        maxBytes={GIF_STUDIO_LIMITS.maxInputFileBytes}
                        disabled={isRunning}
                        icon={
                          <Scissors
                            className="mx-auto mb-3 h-9 w-9 text-md-primary"
                            aria-hidden="true"
                          />
                        }
                        title={t("splitDropTitle")}
                        hint={t("splitDropHint")}
                      />

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isRunning}
                          onClick={handleLoadSampleGif}
                        >
                          <Sparkles className="h-4 w-4" aria-hidden="true" />
                          {t("loadSampleGif")}
                        </Button>
                        {splitResult && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={isRunning}
                            onClick={() => {
                              invalidateSplitOutputs()
                              setTransferNotice(null)
                            }}
                            className="text-md-error hover:text-md-error"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                            {t("clearSplit")}
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader className="pb-3">
                      <CardTitle className="text-base">{t("splitOptionsTitle")}</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="space-y-1.5">
                        <Label htmlFor={`${baseId}-frame-prefix`} className="text-xs">
                          {t("framePrefixLabel")}
                        </Label>
                        <Input
                          id={`${baseId}-frame-prefix`}
                          value={framePrefix}
                          disabled={isRunning}
                          data-primary-input={activeTab === "split" ? "" : undefined}
                          placeholder={t("framePrefixPlaceholder")}
                          aria-label={t("framePrefixLabel")}
                          onChange={(e) => {
                            setFramePrefix(e.target.value)
                            invalidateSplitZip()
                          }}
                        />
                        <p className="text-[11px] text-md-on-surface-variant">
                          {t("framePrefixHint")}
                        </p>
                      </div>
                    </CardContent>
                  </Card>

                  {splitResult && (
                    <Card>
                      <CardHeader className="pb-3">
                        <CardTitle className="text-base">{t("splitSummaryTitle")}</CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div className="space-y-2">
                          <p className="truncate font-mono text-xs font-semibold text-md-on-surface">
                            {splitResult.sourceName}
                          </p>
                          <p className="font-mono text-xs text-md-on-surface-variant">
                            {t("splitSummaryStats")
                              .replace("{format}", splitResult.containerLabel)
                              .replace("{width}", String(splitResult.width))
                              .replace("{height}", String(splitResult.height))
                              .replace("{frames}", String(splitResult.frames.length))
                              .replace("{duration}", String(splitResult.totalDurationMs))
                              .replace("{ms}", String(splitResult.elapsedMs))}
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <Badge variant="secondary">
                              {splitResult.isAnimated
                                ? t("splitAnimatedBadge")
                                : t("splitStaticBadge")}
                            </Badge>
                            <Badge variant="outline" className="gap-1">
                              <Repeat className="h-3 w-3" aria-hidden="true" />
                              {splitResult.loopCount === 0
                                ? t("loopSummaryInfinite")
                                : splitResult.loopCount === null
                                  ? t("loopSummaryOnce")
                                  : t("loopSummaryCount").replace(
                                      "{count}",
                                      String(splitResult.loopCount),
                                    )}
                            </Badge>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {!splitZipFile ? (
                            <Button
                              type="button"
                              disabled={isRunning || splitResult.frames.length === 0}
                              onClick={() => void handlePackSplitZip()}
                            >
                              {runningTask === "zip" ? (
                                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                              ) : (
                                <FileArchive className="h-4 w-4" aria-hidden="true" />
                              )}
                              {t("packFramesZip")}
                            </Button>
                          ) : (
                            <>
                              <FileDownloadButton
                                file={splitZipFile}
                                label={t("downloadZip")}
                                variant="default"
                                size="default"
                              />
                              <SendToMenu
                                value={splitZipFile}
                                source={t("sendSplitZipSource")}
                                filename={splitZipFile.name}
                              />
                            </>
                          )}

                          <Button
                            type="button"
                            variant="outline"
                            disabled={isRunning || splitResult.frames.length === 0}
                            onClick={handleSendAllSplitToMaker}
                          >
                            <RotateCcw className="h-4 w-4" aria-hidden="true" />
                            {t("sendAllToMakerBtn")}
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  )}
                </div>

                {/* Right: Interactive Timeline Player */}
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">{t("playerTitle")}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {!splitResult || !currentSplitFrame ? (
                      <div
                        style={CHECKERBOARD_STYLE}
                        className="flex min-h-[280px] flex-col items-center justify-center rounded-2xl border border-dashed border-md-outline-variant p-6 text-center"
                      >
                        <Scissors
                          className="mb-3 h-10 w-10 text-md-on-surface-variant"
                          aria-hidden="true"
                        />
                        <p className="max-w-sm text-xs leading-relaxed text-md-on-surface-variant">
                          {t("playerEmpty")}
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <div
                          style={CHECKERBOARD_STYLE}
                          className="flex min-h-[280px] items-center justify-center overflow-hidden rounded-2xl border border-md-outline-variant p-3"
                        >
                          <FileImagePreview
                            file={currentSplitFrame.file}
                            alt={currentSplitFrame.file.name}
                            className="max-h-[360px] max-w-full object-contain"
                          />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              onClick={() => {
                                setIsPlaying(false)
                                setPlayerFrameIndex(0)
                              }}
                              aria-label={t("firstFrameBtn")}
                            >
                              <SkipBack className="h-4 w-4" aria-hidden="true" />
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              disabled={splitResult.frames.length <= 1}
                              onClick={() => {
                                setIsPlaying(false)
                                setPlayerFrameIndex(
                                  (prev) =>
                                    (prev - 1 + splitResult.frames.length) %
                                    splitResult.frames.length,
                                )
                              }}
                              aria-label={t("prevFrameBtn")}
                            >
                              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                            </Button>
                            <Button
                              type="button"
                              variant="default"
                              size="sm"
                              disabled={splitResult.frames.length <= 1}
                              onClick={() => setIsPlaying((prev) => !prev)}
                              aria-label={isPlaying ? t("pauseBtn") : t("playBtn")}
                              className="gap-1.5"
                            >
                              {isPlaying ? (
                                <Pause className="h-4 w-4" aria-hidden="true" />
                              ) : (
                                <Play className="h-4 w-4" aria-hidden="true" />
                              )}
                              {isPlaying ? t("pauseBtn") : t("playBtn")}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              disabled={splitResult.frames.length <= 1}
                              onClick={() => {
                                setIsPlaying(false)
                                setPlayerFrameIndex(
                                  (prev) => (prev + 1) % splitResult.frames.length,
                                )
                              }}
                              aria-label={t("nextFrameBtn")}
                            >
                              <ChevronRight className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          </div>

                          <div className="flex items-center gap-2">
                            <Label htmlFor={`${baseId}-speed`} className="text-xs">
                              {t("speedLabel")}
                            </Label>
                            <Select
                              value={String(playbackSpeed)}
                              onValueChange={(v) => setPlaybackSpeed(Number(v))}
                            >
                              <SelectTrigger
                                id={`${baseId}-speed`}
                                aria-label={t("speedLabel")}
                                className="h-8 w-24 text-xs"
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {[0.25, 0.5, 1, 1.5, 2].map((speed) => (
                                  <SelectItem key={speed} value={String(speed)}>
                                    {speed}x
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-xs text-md-on-surface-variant">
                            <span>{t("timelineLabel")}</span>
                            <span className="font-mono">
                              {t("playerFrameIndicator")
                                .replace("{current}", String(currentSplitFrame.index + 1))
                                .replace("{total}", String(splitResult.frames.length))
                                .replace("{delay}", String(currentSplitFrame.delayMs))}
                            </span>
                          </div>
                          {splitResult.frames.length > 1 && (
                            <Slider
                              value={[playerFrameIndex]}
                              min={0}
                              max={splitResult.frames.length - 1}
                              step={1}
                              aria-label={t("timelineLabel")}
                              onValueChange={([idx]) => {
                                setIsPlaying(false)
                                setPlayerFrameIndex(idx)
                              }}
                            />
                          )}
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>

              {/* Extracted Frames Grid */}
              {splitResult && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      {t("framesGridTitle").replace(
                        "{count}",
                        String(splitResult.frames.length),
                      )}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                      {splitResult.frames.map((frame) => (
                        <SplitFrameCard
                          key={frame.id}
                          frame={frame}
                          total={splitResult.frames.length}
                          framePrefix={framePrefix}
                          isSelected={frame.index === playerFrameIndex}
                          onSelect={() => {
                            setIsPlaying(false)
                            setPlayerFrameIndex(frame.index)
                          }}
                          t={t}
                        />
                      ))}
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>
          </PanelActivityProvider>
        </TabsContent>
      </Tabs>
    </div>
  )
}
