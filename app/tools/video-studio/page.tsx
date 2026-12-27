"use client"

import type React from "react"
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import * as SliderPrimitive from "@radix-ui/react-slider"
import {
  AlertTriangle,
  Clapperboard,
  Clock,
  Download,
  Film,
  Gauge,
  Info,
  Loader2,
  Music,
  Scissors,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react"

import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { FileDropZone } from "@/components/tools/file-drop-zone"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NumberInput } from "@/components/ui/number-input"
import { Progress } from "@/components/ui/progress"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useObjectUrl } from "@/hooks/use-object-url"
import { useTranslations } from "@/hooks/use-translations"
import type { GifPaletteMode } from "@/lib/gif-encoder"
import { zhVideoStudio } from "@/lib/translations/zh-namespaces/videoStudio"
import {
  compressVideo,
  convertVideoToGif,
  normalizeVideoStudioError,
  probeVideoFile,
  processVideoAudio,
  trimVideo,
  type VideoOperationResult,
  type VideoStudioProgressStage,
} from "@/lib/video-studio-client"
import {
  VIDEO_FILE_ACCEPT,
  VIDEO_STUDIO_LIMITS,
  VideoStudioError,
  buildOutputFileName,
  computeCompressionMetrics,
  computeTargetVideoDimensions,
  detectWebCodecsCapabilities,
  formatBitrate,
  formatFileSize,
  formatTimestamp,
  inferExtensionFromVideoMime,
  isSafeVideoMime,
  normalizeTrimRange,
  parseTimestampInput,
  planGifExport,
  resolveTargetFps,
  resolveVideoBitrateBps,
  resolveVideoStudioFeature,
  sanitizeVideoStem,
  validateVideoFile,
  type AudioExtractFormat,
  type AudioOperationMode,
  type FpsCapPreset,
  type GifExportPlan,
  type GifLoopOption,
  type QualityPreset,
  type ResolutionPreset,
  type VideoExportFormat,
  type VideoMetadata,
  type VideoStudioErrorCode,
  type VideoStudioMode,
  type WebCodecsCapabilities,
} from "@/lib/video-studio-tools"

const CHECKERBOARD_STYLE: React.CSSProperties = {
  backgroundColor: "var(--md-sys-color-surface-container-low)",
  backgroundImage:
    "conic-gradient(var(--md-sys-color-surface-container-high) 25%, transparent 0 50%, var(--md-sys-color-surface-container-high) 0 75%, transparent 0)",
  backgroundSize: "14px 14px",
}

function DualRangeSlider({
  min,
  max,
  step = 0.05,
  value,
  onValueChange,
  disabled,
  startAriaLabel,
  endAriaLabel,
}: {
  min: number
  max: number
  step?: number
  value: [number, number]
  onValueChange: (next: [number, number]) => void
  disabled?: boolean
  startAriaLabel: string
  endAriaLabel: string
}) {
  const safeMax = Math.max(min + step, max)
  const clampedA = Math.max(min, Math.min(safeMax, Number.isFinite(value[0]) ? value[0] : min))
  const clampedB = Math.max(min, Math.min(safeMax, Number.isFinite(value[1]) ? value[1] : safeMax))
  const orderedValue: [number, number] = clampedA <= clampedB ? [clampedA, clampedB] : [clampedB, clampedA]
  return (
    <SliderPrimitive.Root
      min={min}
      max={safeMax}
      step={step}
      minStepsBetweenThumbs={1}
      value={orderedValue}
      disabled={disabled}
      onValueChange={(vals) => {
        if (vals.length === 2) {
          onValueChange([vals[0], vals[1]])
        }
      }}
      className="relative flex w-full touch-none select-none items-center py-2"
    >
      <SliderPrimitive.Track className="relative h-2 w-full grow overflow-hidden rounded-full bg-md-surface-container-highest">
        <SliderPrimitive.Range className="absolute h-full bg-md-primary" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        aria-label={startAriaLabel}
        className="block h-5 w-5 rounded-full border-2 border-md-primary bg-md-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-md-primary focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50"
      />
      <SliderPrimitive.Thumb
        aria-label={endAriaLabel}
        className="block h-5 w-5 rounded-full border-2 border-md-primary bg-md-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-md-primary focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50"
      />
    </SliderPrimitive.Root>
  )
}

function DownloadFileButton({
  file,
  label,
  downloadName,
  disabled = false,
}: {
  file: File | null
  label: string
  downloadName?: string
  disabled?: boolean
}) {
  const url = useObjectUrl(file)
  if (!file || !url || disabled) {
    return (
      <Button type="button" size="sm" disabled>
        <Download className="h-4 w-4" aria-hidden="true" />
        {label}
      </Button>
    )
  }
  return (
    <Button asChild size="sm">
      <a href={url} download={downloadName ?? file.name}>
        <Download className="h-4 w-4" aria-hidden="true" />
        {label}
      </a>
    </Button>
  )
}

function OutputMediaPreview({
  file,
  kind,
  alt,
}: {
  file: File | null
  kind: "video" | "audio" | "gif"
  alt?: string
}) {
  const url = useObjectUrl(file)
  if (!file || !url) return null

  if (kind === "audio") {
    return (
      <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-4">
        <audio src={url} controls className="w-full" />
      </div>
    )
  }

  if (kind === "gif") {
    return (
      <div
        className="flex items-center justify-center overflow-hidden rounded-xl border border-md-outline-variant p-3"
        style={CHECKERBOARD_STYLE}
      >
        <img
          src={url}
          alt={alt ?? file.name}
          className="max-h-80 w-auto max-w-full rounded-lg object-contain"
        />
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-xl border border-md-outline-variant bg-md-surface-container-lowest">
      <video
        src={url}
        controls
        playsInline
        className="mx-auto max-h-80 w-full object-contain"
      />
    </div>
  )
}

function SizeComparisonGrid({
  result,
  t,
}: {
  result: VideoOperationResult
  t: (key: string) => string
}) {
  const metrics = computeCompressionMetrics(result.originalBytes, result.outputBytes)
  const savingsLabel =
    metrics.savedPercent > 0
      ? t("statSavedPct").replace("{pct}", String(metrics.savedPercent))
      : metrics.savedPercent < 0
        ? t("statIncreasedPct").replace("{pct}", String(Math.abs(metrics.savedPercent)))
        : t("statUnchangedPct")

  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
      <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
        <div className="text-xs text-md-on-surface-variant">{t("statOriginalSize")}</div>
        <div className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
          {formatFileSize(result.originalBytes)}
        </div>
      </div>
      <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
        <div className="text-xs text-md-on-surface-variant">{t("statOutputSize")}</div>
        <div className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
          {formatFileSize(result.outputBytes)}
        </div>
      </div>
      <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
        <div className="text-xs text-md-on-surface-variant">{t("statSavings")}</div>
        <div
          className={`mt-1 text-sm font-semibold ${
            metrics.isSmaller ? "text-md-primary" : "text-md-on-surface"
          }`}
        >
          {savingsLabel}
        </div>
      </div>
      <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
        <div className="text-xs text-md-on-surface-variant">{t("statElapsed")}</div>
        <div className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
          {result.elapsedMs} ms
        </div>
      </div>
    </div>
  )
}

function wrapValidatedVideoBlob(blob: Blob): File | null {
  if (blob instanceof File) return blob
  if (
    !Number.isFinite(blob.size) ||
    blob.size <= 0 ||
    blob.size > VIDEO_STUDIO_LIMITS.maxInputBytes
  ) {
    return null
  }
  const mime = (blob.type || "").trim().toLowerCase()
  if (!isSafeVideoMime(mime)) return null
  const ext = inferExtensionFromVideoMime(mime)
  return new File([blob], `incoming-video.${ext}`, { type: mime })
}

function unwrapIncomingVideoFile(value: unknown): File | null {
  if (value instanceof File) return value
  if (value instanceof Blob) return wrapValidatedVideoBlob(value)
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = unwrapIncomingVideoFile(item)
      if (found) return found
    }
    return null
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>
    if (record.file instanceof File) return record.file
    if (record.file instanceof Blob) return wrapValidatedVideoBlob(record.file)
    if (Array.isArray(record.files)) {
      return unwrapIncomingVideoFile(record.files)
    }
  }
  return null
}

function resolveErrorCopy(
  t: (key: string) => string,
  code: VideoStudioErrorCode,
): { title: string; description: string } {
  return {
    title: t(`errorTitle_${code}`),
    description: t(`errorDesc_${code}`),
  }
}

export default function VideoStudioPage() {
  const t = useTranslations("videoStudio", zhVideoStudio)
  const runtimeParams = useToolRuntimeParams()
  const idPrefix = useId()

  const [activeTab, setActiveTab] = useState<VideoStudioMode>(() =>
    resolveVideoStudioFeature(runtimeParams?.feature),
  )

  useEffect(() => {
    if (runtimeParams?.feature) {
      setActiveTab(resolveVideoStudioFeature(runtimeParams.feature))
    }
  }, [runtimeParams?.feature])

  // WebCodecs capability detection (client-side)
  const [capabilities, setCapabilities] = useState<WebCodecsCapabilities>(() => ({
    supported: true,
    hasVideoDecoder: true,
    hasVideoEncoder: true,
    hasAudioDecoder: true,
    hasAudioEncoder: true,
    hasVideoFrame: true,
    hasAudioData: true,
    missingApis: [],
  }))

  useEffect(() => {
    setCapabilities(detectWebCodecsCapabilities())
  }, [])

  // Source video state
  const [sourceFile, setSourceFile] = useState<File | null>(null)
  const [metadata, setMetadata] = useState<VideoMetadata | null>(null)
  const sourceVideoUrl = useObjectUrl(sourceFile)
  const videoElRef = useRef<HTMLVideoElement | null>(null)
  const [currentTimeSec, setCurrentTimeSec] = useState(0)

  // Task / abort / race-condition guard state
  const taskSeqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const explicitCancelRef = useRef(false)
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [busyStage, setBusyStage] = useState<VideoStudioProgressStage | null>(null)
  const [progressPct, setProgressPct] = useState(0)
  const [errorState, setErrorState] = useState<{ code: VideoStudioErrorCode; detail?: string } | null>(null)
  const [cancelledNotice, setCancelledNotice] = useState(false)
  const [statusNotice, setStatusNotice] = useState<string | null>(null)

  // Mode 1: Trim options & result
  const [trimStartSec, setTrimStartSec] = useState(0)
  const [trimEndSec, setTrimEndSec] = useState(10)
  const [trimStartText, setTrimStartText] = useState("00:00.00")
  const [trimEndText, setTrimEndText] = useState("00:10.00")
  const [trimFormat, setTrimFormat] = useState<VideoExportFormat>("mp4")
  const [trimReencode, setTrimReencode] = useState(false)
  const [trimResult, setTrimResult] = useState<VideoOperationResult | null>(null)

  // Mode 2: Compress options & result
  const [compressFormat, setCompressFormat] = useState<VideoExportFormat>("mp4")
  const [resolutionPreset, setResolutionPreset] = useState<ResolutionPreset>("720p")
  const [customWidth, setCustomWidth] = useState(1280)
  const [qualityPreset, setQualityPreset] = useState<QualityPreset>("balanced")
  const [customBitrateMbps, setCustomBitrateMbps] = useState(2.5)
  const [fpsCap, setFpsCap] = useState<FpsCapPreset>("30")
  const [compressMute, setCompressMute] = useState(false)
  const [compressResult, setCompressResult] = useState<VideoOperationResult | null>(null)

  // Mode 3: Audio options & result
  const [audioOp, setAudioOp] = useState<AudioOperationMode>("mute")
  const [audioVideoFormat, setAudioVideoFormat] = useState<VideoExportFormat>("mp4")
  const [audioExtractFormat, setAudioExtractFormat] = useState<AudioExtractFormat>("m4a")
  const [audioFilePrefix, setAudioFilePrefix] = useState("")
  const [audioResult, setAudioResult] = useState<VideoOperationResult | null>(null)
  const [audioResultKind, setAudioResultKind] = useState<"video" | "audio">("video")

  // Mode 4: Video-to-GIF options & result
  const [gifStartSec, setGifStartSec] = useState(0)
  const [gifEndSec, setGifEndSec] = useState(5)
  const [gifStartText, setGifStartText] = useState("00:00.00")
  const [gifEndText, setGifEndText] = useState("00:05.00")
  const [gifFps, setGifFps] = useState(10)
  const [gifWidth, setGifWidth] = useState(480)
  const [gifPaletteMode, setGifPaletteMode] = useState<GifPaletteMode>("per-frame")
  const [gifMaxColors, setGifMaxColors] = useState(128)
  const [gifLoopOption, setGifLoopOption] = useState<GifLoopOption>("infinite")
  const [gifLoopCount, setGifLoopCount] = useState(3)
  const [gifResult, setGifResult] = useState<VideoOperationResult | null>(null)

  const clearNoticeTimer = useCallback(() => {
    if (noticeTimerRef.current !== null) {
      clearTimeout(noticeTimerRef.current)
      noticeTimerRef.current = null
    }
  }, [])

  const showTransientNotice = useCallback(
    (message: string) => {
      clearNoticeTimer()
      setStatusNotice(message)
      noticeTimerRef.current = setTimeout(() => {
        setStatusNotice(null)
        noticeTimerRef.current = null
      }, 6000)
    },
    [clearNoticeTimer],
  )

  /** Supersede any in-flight operation without leaking cancelled/error banners. */
  const supersedeActiveTask = useCallback(() => {
    taskSeqRef.current += 1
    explicitCancelRef.current = false
    if (abortRef.current) {
      abortRef.current.abort()
      abortRef.current = null
    }
    setBusyStage(null)
    setProgressPct(0)
    setCancelledNotice(false)
    setErrorState(null)
  }, [])

  /** Explicit user cancel button: aborts active task and displays cancelled banner. */
  const handleExplicitCancel = useCallback(() => {
    if (!abortRef.current) return
    explicitCancelRef.current = true
    abortRef.current.abort()
  }, [])

  useEffect(() => {
    return () => {
      clearNoticeTimer()
      taskSeqRef.current += 1
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [clearNoticeTimer])

  const invalidateAllResults = useCallback(() => {
    setTrimResult(null)
    setCompressResult(null)
    setAudioResult(null)
    setGifResult(null)
  }, [])

  const loadVideoFile = useCallback(
    async (file: File, incomingNotice?: string) => {
      try {
        validateVideoFile(file)
      } catch (err) {
        const normalized = normalizeVideoStudioError(err)
        setErrorState({ code: normalized.code, detail: normalized.detail })
        return
      }

      supersedeActiveTask()
      invalidateAllResults()
      setCurrentTimeSec(0)

      if (incomingNotice) {
        showTransientNotice(incomingNotice)
      }

      setSourceFile(file)
      setMetadata(null)

      const seq = taskSeqRef.current + 1
      taskSeqRef.current = seq
      const controller = new AbortController()
      abortRef.current = controller
      setBusyStage("probe")
      setProgressPct(10)

      try {
        const probed = await probeVideoFile(file, {
          signal: controller.signal,
          onProgress: ({ percent, stage }) => {
            if (taskSeqRef.current !== seq) return
            setBusyStage(stage)
            setProgressPct(percent)
          },
        })
        if (taskSeqRef.current !== seq) return

        setMetadata(probed)
        const dur = Math.max(VIDEO_STUDIO_LIMITS.minTrimGapSec, probed.durationSec || 10)
        setTrimStartSec(0)
        setTrimEndSec(dur)
        setTrimStartText(formatTimestamp(0))
        setTrimEndText(formatTimestamp(dur))

        const initialGifEnd = Math.min(dur, 6)
        setGifStartSec(0)
        setGifEndSec(initialGifEnd)
        setGifStartText(formatTimestamp(0))
        setGifEndText(formatTimestamp(initialGifEnd))

        setCustomWidth(Math.min(VIDEO_STUDIO_LIMITS.maxCustomWidth, Math.max(VIDEO_STUDIO_LIMITS.minCustomWidth, probed.width)))
        setGifWidth(Math.min(VIDEO_STUDIO_LIMITS.maxGifWidth, Math.max(VIDEO_STUDIO_LIMITS.minGifWidth, Math.min(480, probed.width))))
        setAudioFilePrefix(sanitizeVideoStem(file.name, "video"))
      } catch (err) {
        if (taskSeqRef.current !== seq) return
        const normalized = normalizeVideoStudioError(err)
        setSourceFile(null)
        setMetadata(null)
        if (normalized.code === "cancelled") {
          if (explicitCancelRef.current) setCancelledNotice(true)
        } else {
          setErrorState({ code: normalized.code, detail: normalized.detail })
        }
      } finally {
        if (taskSeqRef.current === seq) {
          abortRef.current = null
          explicitCancelRef.current = false
          setBusyStage(null)
          setProgressPct(0)
        }
      }
    },
    [invalidateAllResults, showTransientNotice, supersedeActiveTask],
  )

  // Incoming handoff from SendToMenu / Journey
  useIncomingInput((transfer) => {
    const incoming = unwrapIncomingVideoFile(transfer.value)
    if (!incoming) {
      setErrorState({ code: "unsupportedFormat" })
      showTransientNotice(t("incomingRejectedNotice"))
      return
    }
    try {
      validateVideoFile(incoming)
    } catch (err) {
      const normalized = normalizeVideoStudioError(err)
      setErrorState({ code: normalized.code, detail: normalized.detail })
      showTransientNotice(t("incomingRejectedNotice"))
      return
    }
    void loadVideoFile(
      incoming,
      t("incomingLoadedNotice").replace("{name}", incoming.name),
    )
  })

  const handleClearVideo = useCallback(() => {
    supersedeActiveTask()
    invalidateAllResults()
    setSourceFile(null)
    setMetadata(null)
    setCurrentTimeSec(0)
    setAudioFilePrefix("")
  }, [invalidateAllResults, supersedeActiveTask])

  // Helpers for video cue points
  const seekVideoTo = useCallback((seconds: number) => {
    const el = videoElRef.current
    if (!el) return
    const clamped = Math.max(0, Math.min(metadata?.durationSec ?? seconds, seconds))
    el.currentTime = clamped
    setCurrentTimeSec(clamped)
  }, [metadata?.durationSec])

  const updateTrimRange = useCallback(
    (start: number, end: number) => {
      supersedeActiveTask()
      setTrimResult(null)
      setTrimStartSec(start)
      setTrimEndSec(end)
      setTrimStartText(formatTimestamp(start))
      setTrimEndText(formatTimestamp(end))
    },
    [supersedeActiveTask],
  )

  const updateGifRange = useCallback(
    (start: number, end: number) => {
      supersedeActiveTask()
      setGifResult(null)
      setGifStartSec(start)
      setGifEndSec(end)
      setGifStartText(formatTimestamp(start))
      setGifEndText(formatTimestamp(end))
    },
    [supersedeActiveTask],
  )

  const handleCaptureCue = useCallback(
    (which: "start" | "end") => {
      const duration = metadata?.durationSec ?? 0
      if (duration <= 0) return
      const pos = Math.round((videoElRef.current?.currentTime ?? currentTimeSec) * 100) / 100

      if (activeTab === "to-gif") {
        if (which === "start") {
          const nextEnd = Math.max(pos + VIDEO_STUDIO_LIMITS.minTrimGapSec, gifEndSec)
          updateGifRange(
            Math.min(pos, Math.max(0, duration - VIDEO_STUDIO_LIMITS.minTrimGapSec)),
            Math.min(duration, nextEnd),
          )
        } else {
          const nextStart = Math.min(gifStartSec, Math.max(0, pos - VIDEO_STUDIO_LIMITS.minTrimGapSec))
          updateGifRange(nextStart, Math.max(nextStart + VIDEO_STUDIO_LIMITS.minTrimGapSec, pos))
        }
        return
      }

      if (which === "start") {
        const nextEnd = Math.max(pos + VIDEO_STUDIO_LIMITS.minTrimGapSec, trimEndSec)
        updateTrimRange(
          Math.min(pos, Math.max(0, duration - VIDEO_STUDIO_LIMITS.minTrimGapSec)),
          Math.min(duration, nextEnd),
        )
      } else {
        const nextStart = Math.min(trimStartSec, Math.max(0, pos - VIDEO_STUDIO_LIMITS.minTrimGapSec))
        updateTrimRange(nextStart, Math.max(nextStart + VIDEO_STUDIO_LIMITS.minTrimGapSec, pos))
      }
    },
    [activeTab, currentTimeSec, gifEndSec, gifStartSec, metadata?.durationSec, trimEndSec, trimStartSec, updateGifRange, updateTrimRange],
  )

  // Derived compress preview
  const compressPreview = useMemo(() => {
    if (!metadata) return null
    try {
      const dims = computeTargetVideoDimensions(
        metadata.width,
        metadata.height,
        resolutionPreset,
        customWidth,
      )
      const targetFps = resolveTargetFps(metadata.frameRate, fpsCap)
      const effectiveFps = targetFps ?? metadata.frameRate ?? 30
      const bitrateBps = resolveVideoBitrateBps(
        qualityPreset,
        dims.width,
        dims.height,
        effectiveFps,
        customBitrateMbps,
      )
      return { width: dims.width, height: dims.height, bitrateBps, valid: true as const }
    } catch {
      return { width: metadata.width, height: metadata.height, bitrateBps: null, valid: false as const }
    }
  }, [customBitrateMbps, customWidth, fpsCap, metadata, qualityPreset, resolutionPreset])

  // Derived GIF plan & safety budget status
  const gifPlanPreview = useMemo<
    { ok: true; plan: GifExportPlan } | { ok: false; error: VideoStudioError } | null
  >(() => {
    if (!metadata) return null
    try {
      const plan = planGifExport({
        startSec: gifStartSec,
        endSec: gifEndSec,
        durationSec: metadata.durationSec,
        srcWidth: metadata.width,
        srcHeight: metadata.height,
        fps: gifFps,
        width: gifWidth,
        maxColors: gifMaxColors,
        paletteMode: gifPaletteMode,
        loopOption: gifLoopOption,
        loopCount: gifLoopCount,
      })
      return { ok: true, plan }
    } catch (err) {
      return { ok: false, error: normalizeVideoStudioError(err) }
    }
  }, [
    gifEndSec,
    gifFps,
    gifLoopCount,
    gifLoopOption,
    gifMaxColors,
    gifPaletteMode,
    gifStartSec,
    gifWidth,
    metadata,
  ])

  // Generic guarded task runner
  const runTask = useCallback(
    async <T,>(
      initialStage: VideoStudioProgressStage,
      taskFn: (ctx: {
        signal: AbortSignal
        onProgress: (p: { percent: number; stage: VideoStudioProgressStage }) => void
      }) => Promise<T>,
      onSuccess: (result: T) => void,
    ) => {
      supersedeActiveTask()
      const seq = taskSeqRef.current + 1
      taskSeqRef.current = seq
      const controller = new AbortController()
      abortRef.current = controller
      setBusyStage(initialStage)
      setProgressPct(2)

      try {
        const result = await taskFn({
          signal: controller.signal,
          onProgress: ({ percent, stage }) => {
            if (taskSeqRef.current !== seq) return
            setBusyStage(stage)
            setProgressPct(percent)
          },
        })
        if (taskSeqRef.current !== seq) return
        onSuccess(result)
      } catch (err) {
        if (taskSeqRef.current !== seq) return
        const normalized = normalizeVideoStudioError(err)
        if (normalized.code === "cancelled") {
          if (explicitCancelRef.current) setCancelledNotice(true)
        } else {
          setErrorState({ code: normalized.code, detail: normalized.detail })
        }
      } finally {
        if (taskSeqRef.current === seq) {
          abortRef.current = null
          explicitCancelRef.current = false
          setBusyStage(null)
          setProgressPct(0)
        }
      }
    },
    [supersedeActiveTask],
  )

  // Execution handlers
  const handleRunTrim = useCallback(() => {
    if (!sourceFile || !metadata) return
    try {
      normalizeTrimRange(trimStartSec, trimEndSec, metadata.durationSec)
    } catch (err) {
      const normalized = normalizeVideoStudioError(err)
      setErrorState({ code: normalized.code, detail: normalized.detail })
      return
    }
    setTrimResult(null)
    void runTask(
      "convert",
      (ctx) =>
        trimVideo(
          sourceFile,
          metadata,
          {
            startSec: trimStartSec,
            endSec: trimEndSec,
            format: trimFormat,
            reencode: trimReencode,
          },
          ctx,
        ),
      (res) => setTrimResult(res),
    )
  }, [metadata, runTask, sourceFile, trimEndSec, trimFormat, trimReencode, trimStartSec])

  const handleRunCompress = useCallback(() => {
    if (!sourceFile || !metadata) return
    setCompressResult(null)
    void runTask(
      "convert",
      (ctx) =>
        compressVideo(
          sourceFile,
          metadata,
          {
            format: compressFormat,
            resolutionPreset,
            customWidth,
            qualityPreset,
            customBitrateMbps,
            fpsCap,
            mute: compressMute,
          },
          ctx,
        ),
      (res) => setCompressResult(res),
    )
  }, [
    compressFormat,
    compressMute,
    customBitrateMbps,
    customWidth,
    fpsCap,
    metadata,
    qualityPreset,
    resolutionPreset,
    runTask,
    sourceFile,
  ])

  const handleRunAudio = useCallback(() => {
    if (!sourceFile || !metadata) return
    if (audioOp === "extract" && !metadata.hasAudio) {
      setErrorState({ code: "noAudioTrack" })
      return
    }
    setAudioResult(null)
    const opSnapshot = audioOp
    const prefixSnapshot = audioFilePrefix.trim()
    void runTask(
      "convert",
      (ctx) =>
        processVideoAudio(
          sourceFile,
          metadata,
          {
            mode: opSnapshot,
            videoFormat: audioVideoFormat,
            audioFormat: audioExtractFormat,
          },
          ctx,
        ),
      (res) => {
        if (prefixSnapshot) {
          const ext = res.file.name.split(".").pop() ?? (opSnapshot === "mute" ? audioVideoFormat : audioExtractFormat)
          const suffix = opSnapshot === "mute" ? "muted" : "audio"
          const renamed = new File([res.file], buildOutputFileName(prefixSnapshot, suffix, ext), {
            type: res.file.type,
          })
          setAudioResult({ ...res, file: renamed })
        } else {
          setAudioResult(res)
        }
        setAudioResultKind(opSnapshot === "mute" ? "video" : "audio")
      },
    )
  }, [audioExtractFormat, audioFilePrefix, audioOp, audioVideoFormat, metadata, runTask, sourceFile])

  const handleRunGif = useCallback(() => {
    if (!sourceFile || !metadata) return
    if (gifPlanPreview && !gifPlanPreview.ok) {
      setErrorState({ code: gifPlanPreview.error.code, detail: gifPlanPreview.error.detail })
      return
    }
    setGifResult(null)
    void runTask(
      "extract-frames",
      (ctx) =>
        convertVideoToGif(
          sourceFile,
          metadata,
          {
            startSec: gifStartSec,
            endSec: gifEndSec,
            fps: gifFps,
            width: gifWidth,
            paletteMode: gifPaletteMode,
            maxColors: gifMaxColors,
            loopOption: gifLoopOption,
            loopCount: gifLoopCount,
          },
          ctx,
        ),
      (res) => setGifResult(res),
    )
  }, [
    gifEndSec,
    gifFps,
    gifLoopCount,
    gifLoopOption,
    gifMaxColors,
    gifPaletteMode,
    gifPlanPreview,
    gifStartSec,
    gifWidth,
    metadata,
    runTask,
    sourceFile,
  ])

  const progressMessage = useMemo(() => {
    if (!busyStage) return ""
    const map: Record<VideoStudioProgressStage, string> = {
      probe: t("progressProbe"),
      convert: t("progressConvert"),
      "extract-frames": t("progressExtractFrames"),
      "encode-gif": t("progressEncodeGif"),
    }
    return map[busyStage].replace("{pct}", String(progressPct))
  }, [busyStage, progressPct, t])

  const isBusy = busyStage !== null
  const errorCopy = errorState ? resolveErrorCopy(t, errorState.code) : null

  const trimClipDurationSec = Math.max(0, Math.round((trimEndSec - trimStartSec) * 100) / 100)

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 pb-12">
      {/* Header */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            {t("localBadge")}
          </Badge>
          <Badge
            variant="outline"
            className={
              capabilities.supported
                ? "border-md-primary text-md-primary"
                : "border-md-error text-md-error"
            }
          >
            {capabilities.supported ? t("webCodecsReadyBadge") : t("webCodecsLimitedBadge")}
          </Badge>
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-md-on-surface sm:text-3xl">
            {t("title")}
          </h1>
          <p className="mt-1.5 text-sm text-md-on-surface-variant">{t("description")}</p>
        </div>
      </div>

      {/* WebCodecs unsupported graceful degradation banner */}
      {!capabilities.supported && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-2xl border border-md-outline-variant bg-md-tertiary-container p-4 text-sm text-md-on-tertiary-container"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold">{t("webCodecsBannerTitle")}</p>
            <p className="text-xs opacity-90">
              {t("webCodecsBannerDesc").replace("{apis}", capabilities.missingApis.join(", "))}
            </p>
          </div>
        </div>
      )}

      {/* Transient status notice */}
      {statusNotice && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-xl border border-md-outline-variant bg-md-primary-container px-4 py-3 text-sm text-md-on-primary-container"
        >
          <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{statusNotice}</span>
        </div>
      )}

      {/* Explicit cancellation notice */}
      {cancelledNotice && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-xl border border-md-outline-variant bg-md-surface-container-high px-4 py-3 text-sm text-md-on-surface"
        >
          <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t("cancelledNotice")}</span>
        </div>
      )}

      {/* Structured error alert */}
      {errorCopy && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-md-error bg-md-error-container p-4 text-sm text-md-on-error-container"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold">{errorCopy.title}</p>
            <p className="text-xs opacity-90">{errorCopy.description}</p>
            {errorState?.detail && (
              <p className="font-mono text-xs opacity-80">{errorState.detail}</p>
            )}
          </div>
        </div>
      )}

      {/* Active progress & cancel bar */}
      {isBusy && (
        <Card className="border-md-primary bg-md-surface-container-low">
          <CardContent className="flex flex-col gap-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-medium text-md-on-surface">
                <Loader2 className="h-4 w-4 animate-spin text-md-primary" aria-hidden="true" />
                <span>{progressMessage}</span>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleExplicitCancel}
              >
                <Square className="h-3.5 w-3.5" aria-hidden="true" />
                {t("cancelTaskBtn")}
              </Button>
            </div>
            <Progress value={progressPct} className="h-2" />
          </CardContent>
        </Card>
      )}

      {/* Video Upload / Source Player + Metadata */}
      <FileDropZone
        accept={VIDEO_FILE_ACCEPT}
        maxBytes={VIDEO_STUDIO_LIMITS.maxInputBytes}
        title={t("dropTitle")}
        hint={t("dropHint")}
        icon={<Clapperboard className="mx-auto mb-3 h-10 w-10 text-md-on-surface-variant" aria-hidden="true" />}
        onFiles={(files) => {
          if (files[0]) void loadVideoFile(files[0])
        }}
      >
        {sourceFile
          ? (browse) => (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                {/* Video Preview + Cue Buttons */}
                <Card className="lg:col-span-7">
                  <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Film className="h-4 w-4 text-md-primary" aria-hidden="true" />
                      {t("previewTitle")}
                    </CardTitle>
                    <div className="flex items-center gap-2">
                      <Button type="button" size="sm" variant="outline" onClick={browse}>
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                        {t("replaceVideoBtn")}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={handleClearVideo}>
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        {t("clearVideoBtn")}
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="overflow-hidden rounded-xl border border-md-outline-variant bg-md-surface-container-lowest">
                      {sourceVideoUrl && (
                        <video
                          ref={videoElRef}
                          src={sourceVideoUrl}
                          controls
                          playsInline
                          onTimeUpdate={(event) =>
                            setCurrentTimeSec(event.currentTarget.currentTime)
                          }
                          className="mx-auto max-h-72 w-full object-contain"
                        />
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-md-surface-container-low px-3 py-2 text-xs">
                      <div className="flex items-center gap-1.5 text-md-on-surface-variant">
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t("currentTimeLabel")}</span>
                        <span className="font-mono font-semibold text-md-on-surface">
                          {formatTimestamp(currentTimeSec)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!metadata}
                          onClick={() => handleCaptureCue("start")}
                        >
                          {t("setAsStartBtn")}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!metadata}
                          onClick={() => handleCaptureCue("end")}
                        >
                          {t("setAsEndBtn")}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={!metadata}
                          onClick={() =>
                            seekVideoTo(activeTab === "to-gif" ? gifStartSec : trimStartSec)
                          }
                        >
                          {t("jumpToStartBtn")}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={!metadata}
                          onClick={() =>
                            seekVideoTo(activeTab === "to-gif" ? gifEndSec : trimEndSec)
                          }
                        >
                          {t("jumpToEndBtn")}
                        </Button>
                      </div>
                    </div>
                    <p className="text-xs text-md-on-surface-variant">{t("previewHint")}</p>
                  </CardContent>
                </Card>

                {/* Metadata Card */}
                <Card className="lg:col-span-5">
                  <CardHeader className="pb-3">
                    <CardTitle className="flex items-center justify-between gap-2 text-base">
                      <span>{t("metadataTitle")}</span>
                      <span className="max-w-44 truncate font-mono text-xs font-normal text-md-on-surface-variant">
                        {sourceFile.name}
                      </span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {metadata ? (
                      <>
                        <div className="grid grid-cols-2 gap-2.5 text-xs">
                          <div className="rounded-xl bg-md-surface-container-low p-2.5">
                            <div className="text-md-on-surface-variant">{t("metaContainer")}</div>
                            <div className="mt-0.5 font-medium text-md-on-surface">
                              {metadata.containerName}
                            </div>
                          </div>
                          <div className="rounded-xl bg-md-surface-container-low p-2.5">
                            <div className="text-md-on-surface-variant">{t("metaVideoCodec")}</div>
                            <div className="mt-0.5 truncate font-mono font-medium text-md-on-surface">
                              {(metadata.videoCodecFull ?? metadata.videoCodec ?? t("metaUnknown")).toUpperCase()}
                            </div>
                          </div>
                          <div className="rounded-xl bg-md-surface-container-low p-2.5">
                            <div className="text-md-on-surface-variant">{t("metaResolution")}</div>
                            <div className="mt-0.5 font-mono font-medium text-md-on-surface">
                              {metadata.width} × {metadata.height}
                            </div>
                          </div>
                          <div className="rounded-xl bg-md-surface-container-low p-2.5">
                            <div className="text-md-on-surface-variant">{t("metaFrameRate")}</div>
                            <div className="mt-0.5 font-mono font-medium text-md-on-surface">
                              {metadata.frameRate !== null
                                ? t("metaFpsValue").replace("{fps}", String(metadata.frameRate))
                                : t("metaUnknown")}
                            </div>
                          </div>
                          <div className="rounded-xl bg-md-surface-container-low p-2.5">
                            <div className="text-md-on-surface-variant">{t("metaDuration")}</div>
                            <div className="mt-0.5 font-mono font-medium text-md-on-surface">
                              {formatTimestamp(metadata.durationSec)}
                            </div>
                          </div>
                          <div className="rounded-xl bg-md-surface-container-low p-2.5">
                            <div className="text-md-on-surface-variant">{t("metaBitrate")}</div>
                            <div className="mt-0.5 font-mono font-medium text-md-on-surface">
                              {formatBitrate(metadata.videoBitrateBps)}
                            </div>
                          </div>
                          <div className="rounded-xl bg-md-surface-container-low p-2.5">
                            <div className="text-md-on-surface-variant">{t("metaFileSize")}</div>
                            <div className="mt-0.5 font-mono font-medium text-md-on-surface">
                              {formatFileSize(metadata.fileSize)}
                            </div>
                          </div>
                          <div className="rounded-xl bg-md-surface-container-low p-2.5">
                            <div className="text-md-on-surface-variant">{t("metaAudioTrack")}</div>
                            <div className="mt-0.5 truncate font-medium text-md-on-surface">
                              {metadata.hasAudio
                                ? t("metaAudioSummary")
                                    .replace("{codec}", (metadata.audioCodec ?? "?").toUpperCase())
                                    .replace("{rate}", String(metadata.audioSampleRate ?? "?"))
                                    .replace("{channels}", String(metadata.audioChannels ?? "?"))
                                : t("metaNoAudio")}
                            </div>
                          </div>
                        </div>
                        {!metadata.canDecodeVideo && (
                          <div className="rounded-xl bg-md-tertiary-container p-2.5 text-xs text-md-on-tertiary-container">
                            {t("metaDecodeWarning")}
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="flex items-center gap-2 py-8 text-sm text-md-on-surface-variant">
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>{t("progressProbe").replace("{pct}", String(progressPct))}</span>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            )
          : undefined}
      </FileDropZone>

      {/* 4 Core Mode Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          setActiveTab(value as VideoStudioMode)
          setErrorState(null)
          setCancelledNotice(false)
        }}
        className="w-full"
      >
        <TabsList className="grid w-full grid-cols-2 sm:grid-cols-4">
          <TabsTrigger value="trim" className="gap-1.5">
            <Scissors className="h-4 w-4" aria-hidden="true" />
            <span>{t("tabTrim")}</span>
          </TabsTrigger>
          <TabsTrigger value="compress" className="gap-1.5">
            <Gauge className="h-4 w-4" aria-hidden="true" />
            <span>{t("tabCompress")}</span>
          </TabsTrigger>
          <TabsTrigger value="audio" className="gap-1.5">
            <VolumeX className="h-4 w-4" aria-hidden="true" />
            <span>{t("tabAudio")}</span>
          </TabsTrigger>
          <TabsTrigger value="to-gif" className="gap-1.5">
            <Film className="h-4 w-4" aria-hidden="true" />
            <span>{t("tabGif")}</span>
          </TabsTrigger>
        </TabsList>

        {/* MODE 1: TRIM */}
        <TabsContent value="trim" className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Card className="lg:col-span-6">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("trimSectionTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-md-on-surface-variant">
                    <span>{t("trimRangeSliderLabel")}</span>
                    <span className="font-mono font-medium text-md-primary">
                      {t("trimClipDuration").replace("{duration}", formatTimestamp(trimClipDurationSec))}
                    </span>
                  </div>
                  <DualRangeSlider
                    min={0}
                    max={Math.max(VIDEO_STUDIO_LIMITS.minTrimGapSec, metadata?.durationSec ?? 10)}
                    value={[trimStartSec, trimEndSec]}
                    disabled={!metadata || isBusy}
                    startAriaLabel={t("trimSliderStartAria")}
                    endAriaLabel={t("trimSliderEndAria")}
                    onValueChange={([s, e]) => updateTrimRange(s, e)}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-trim-start`}>{t("trimStartLabel")}</Label>
                    <Input
                      id={`${idPrefix}-trim-start`}
                      data-primary-input
                      value={trimStartText}
                      placeholder={t("trimStartPlaceholder")}
                      onChange={(event) => {
                        const val = event.target.value
                        setTrimStartText(val)
                        const parsed = parseTimestampInput(val)
                        if (parsed !== null) {
                          supersedeActiveTask()
                          setTrimResult(null)
                          setTrimStartSec(parsed)
                        }
                      }}
                      onBlur={() => setTrimStartText(formatTimestamp(trimStartSec))}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-trim-end`}>{t("trimEndLabel")}</Label>
                    <Input
                      id={`${idPrefix}-trim-end`}
                      value={trimEndText}
                      placeholder={t("trimEndPlaceholder")}
                      onChange={(event) => {
                        const val = event.target.value
                        setTrimEndText(val)
                        const parsed = parseTimestampInput(val)
                        if (parsed !== null) {
                          supersedeActiveTask()
                          setTrimResult(null)
                          setTrimEndSec(parsed)
                        }
                      }}
                      onBlur={() => setTrimEndText(formatTimestamp(trimEndSec))}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-trim-format`}>{t("trimFormatLabel")}</Label>
                  <Select
                    value={trimFormat}
                    onValueChange={(value) => {
                      supersedeActiveTask()
                      setTrimResult(null)
                      setTrimFormat(value as VideoExportFormat)
                    }}
                  >
                    <SelectTrigger id={`${idPrefix}-trim-format`} aria-label={t("trimFormatLabel")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="mp4">{t("trimFormatMp4")}</SelectItem>
                      <SelectItem value="webm">{t("trimFormatWebm")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label>{t("trimModeLabel")}</Label>
                  <SegmentedControl
                    value={trimReencode ? "precise" : "fast"}
                    onValueChange={(value) => {
                      supersedeActiveTask()
                      setTrimResult(null)
                      setTrimReencode(value === "precise")
                    }}
                    className="grid w-full grid-cols-2"
                  >
                    <SegmentedControlItem value="fast" className="text-xs">
                      {t("trimModeFast")}
                    </SegmentedControlItem>
                    <SegmentedControlItem value="precise" className="text-xs">
                      {t("trimModePrecise")}
                    </SegmentedControlItem>
                  </SegmentedControl>
                </div>

                <Button
                  type="button"
                  className="w-full"
                  disabled={!sourceFile || !metadata || isBusy}
                  onClick={handleRunTrim}
                >
                  <Scissors className="h-4 w-4" aria-hidden="true" />
                  {t("trimRunBtn")}
                </Button>
              </CardContent>
            </Card>

            <Card className="lg:col-span-6">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("trimOutputTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {trimResult ? (
                  <>
                    <OutputMediaPreview file={trimResult.file} kind="video" />
                    <SizeComparisonGrid result={trimResult} t={t} />
                    <p className="text-xs text-md-on-surface-variant">
                      {t("statMetaLine")
                        .replace("{codec}", trimResult.codecLabel ?? "MP4")
                        .replace("{width}", String(trimResult.width ?? metadata?.width ?? 0))
                        .replace("{height}", String(trimResult.height ?? metadata?.height ?? 0))
                        .replace("{ms}", String(trimResult.elapsedMs))}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <DownloadFileButton file={trimResult.file} label={t("trimDownloadBtn")} />
                      <SendToMenu
                        value={trimResult.file}
                        source={t("sendSourceTrim")}
                        filename={trimResult.file.name}
                      />
                    </div>
                  </>
                ) : (
                  <p className="py-12 text-center text-sm text-md-on-surface-variant">
                    {sourceFile ? t("staleResultHint") : t("noVideoHint")}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* MODE 2: COMPRESS & RESIZE */}
        <TabsContent value="compress" className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Card className="lg:col-span-6">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("compressSectionTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-comp-res`}>{t("compressResolutionLabel")}</Label>
                    <Select
                      value={resolutionPreset}
                      onValueChange={(value) => {
                        supersedeActiveTask()
                        setCompressResult(null)
                        const nextPreset = value as ResolutionPreset
                        setResolutionPreset(nextPreset)
                        if (metadata && nextPreset !== "custom") {
                          const dims = computeTargetVideoDimensions(
                            metadata.width,
                            metadata.height,
                            nextPreset,
                          )
                          setCustomWidth(dims.width)
                        }
                      }}
                    >
                      <SelectTrigger id={`${idPrefix}-comp-res`} aria-label={t("compressResolutionLabel")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="original">{t("resOriginal")}</SelectItem>
                        <SelectItem value="1080p">{t("res1080p")}</SelectItem>
                        <SelectItem value="720p">{t("res720p")}</SelectItem>
                        <SelectItem value="480p">{t("res480p")}</SelectItem>
                        <SelectItem value="custom">{t("resCustom")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-comp-width`}>{t("customWidthLabel")}</Label>
                    <NumberInput
                      id={`${idPrefix}-comp-width`}
                      data-primary-input
                      min={VIDEO_STUDIO_LIMITS.minCustomWidth}
                      max={VIDEO_STUDIO_LIMITS.maxCustomWidth}
                      step={2}
                      value={customWidth}
                      onValueChange={(next) => {
                        supersedeActiveTask()
                        setCompressResult(null)
                        setResolutionPreset("custom")
                        setCustomWidth(next)
                      }}
                    />
                  </div>
                </div>

                <p className="text-xs text-md-on-surface-variant">
                  {t("customWidthHint")}{" "}
                  {compressPreview && (
                    <span className="font-mono font-medium text-md-primary">
                      {t("targetDimPreview")
                        .replace("{width}", String(compressPreview.width))
                        .replace("{height}", String(compressPreview.height))}
                    </span>
                  )}
                </p>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-comp-quality`}>{t("compressQualityLabel")}</Label>
                    <Select
                      value={qualityPreset}
                      onValueChange={(value) => {
                        supersedeActiveTask()
                        setCompressResult(null)
                        setQualityPreset(value as QualityPreset)
                      }}
                    >
                      <SelectTrigger id={`${idPrefix}-comp-quality`} aria-label={t("compressQualityLabel")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="high">{t("qualityHigh")}</SelectItem>
                        <SelectItem value="balanced">{t("qualityBalanced")}</SelectItem>
                        <SelectItem value="compact">{t("qualityCompact")}</SelectItem>
                        <SelectItem value="custom">{t("qualityCustom")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-comp-fps`}>{t("compressFpsLabel")}</Label>
                    <Select
                      value={fpsCap}
                      onValueChange={(value) => {
                        supersedeActiveTask()
                        setCompressResult(null)
                        setFpsCap(value as FpsCapPreset)
                      }}
                    >
                      <SelectTrigger id={`${idPrefix}-comp-fps`} aria-label={t("compressFpsLabel")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="original">{t("fpsOriginal")}</SelectItem>
                        <SelectItem value="30">{t("fps30")}</SelectItem>
                        <SelectItem value="24">{t("fps24")}</SelectItem>
                        <SelectItem value="15">{t("fps15")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {qualityPreset === "custom" && (
                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-comp-mbps`}>{t("customBitrateLabel")}</Label>
                    <Input
                      id={`${idPrefix}-comp-mbps`}
                      type="number"
                      inputMode="decimal"
                      min={VIDEO_STUDIO_LIMITS.minCustomBitrateMbps}
                      max={VIDEO_STUDIO_LIMITS.maxCustomBitrateMbps}
                      step={0.2}
                      value={customBitrateMbps}
                      onChange={(event) => {
                        const parsed = Number(event.target.value)
                        supersedeActiveTask()
                        setCompressResult(null)
                        if (Number.isFinite(parsed)) setCustomBitrateMbps(parsed)
                      }}
                    />
                  </div>
                )}

                <p className="text-xs text-md-on-surface-variant">
                  {t("customBitrateHint").replace(
                    "{bitrate}",
                    formatBitrate(compressPreview?.bitrateBps ?? null),
                  )}
                </p>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-comp-format`}>{t("compressFormatLabel")}</Label>
                    <Select
                      value={compressFormat}
                      onValueChange={(value) => {
                        supersedeActiveTask()
                        setCompressResult(null)
                        setCompressFormat(value as VideoExportFormat)
                      }}
                    >
                      <SelectTrigger id={`${idPrefix}-comp-format`} aria-label={t("compressFormatLabel")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="mp4">{t("trimFormatMp4")}</SelectItem>
                        <SelectItem value="webm">{t("trimFormatWebm")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-xl border border-md-outline-variant bg-md-surface-container-low px-3 py-2">
                    <Label htmlFor={`${idPrefix}-comp-mute`} className="text-xs">
                      {t("compressMuteLabel")}
                    </Label>
                    <Switch
                      id={`${idPrefix}-comp-mute`}
                      checked={compressMute}
                      onCheckedChange={(checked) => {
                        supersedeActiveTask()
                        setCompressResult(null)
                        setCompressMute(checked)
                      }}
                    />
                  </div>
                </div>

                <Button
                  type="button"
                  className="w-full"
                  disabled={!sourceFile || !metadata || isBusy || !capabilities.supported}
                  onClick={handleRunCompress}
                >
                  <Gauge className="h-4 w-4" aria-hidden="true" />
                  {t("compressRunBtn")}
                </Button>
              </CardContent>
            </Card>

            <Card className="lg:col-span-6">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("compressOutputTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {compressResult ? (
                  <>
                    <OutputMediaPreview file={compressResult.file} kind="video" />
                    <SizeComparisonGrid result={compressResult} t={t} />
                    <p className="text-xs text-md-on-surface-variant">
                      {t("statMetaLine")
                        .replace("{codec}", compressResult.codecLabel ?? "AVC")
                        .replace("{width}", String(compressResult.width ?? 0))
                        .replace("{height}", String(compressResult.height ?? 0))
                        .replace("{ms}", String(compressResult.elapsedMs))}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <DownloadFileButton
                        file={compressResult.file}
                        label={t("compressDownloadBtn")}
                      />
                      <SendToMenu
                        value={compressResult.file}
                        source={t("sendSourceCompress")}
                        filename={compressResult.file.name}
                      />
                    </div>
                  </>
                ) : (
                  <p className="py-12 text-center text-sm text-md-on-surface-variant">
                    {sourceFile ? t("staleResultHint") : t("noVideoHint")}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* MODE 3: MUTE & EXTRACT AUDIO */}
        <TabsContent value="audio" className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Card className="lg:col-span-6">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("audioSectionTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label>{t("audioOpLabel")}</Label>
                  <SegmentedControl
                    value={audioOp}
                    onValueChange={(value) => {
                      supersedeActiveTask()
                      setAudioResult(null)
                      setAudioOp(value as AudioOperationMode)
                    }}
                    className="grid w-full grid-cols-2"
                  >
                    <SegmentedControlItem value="mute" className="gap-1.5">
                      <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                      {t("audioOpMute")}
                    </SegmentedControlItem>
                    <SegmentedControlItem value="extract" className="gap-1.5">
                      <Music className="h-3.5 w-3.5" aria-hidden="true" />
                      {t("audioOpExtract")}
                    </SegmentedControlItem>
                  </SegmentedControl>
                </div>

                {metadata && !metadata.hasAudio && (
                  <div
                    role="status"
                    className="flex items-start gap-2.5 rounded-xl border border-md-outline-variant bg-md-tertiary-container p-3 text-xs text-md-on-tertiary-container"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <div className="space-y-0.5">
                      <p className="font-semibold">{t("audioNoTrackAlertTitle")}</p>
                      <p className="opacity-90">{t("audioNoTrackAlertDesc")}</p>
                    </div>
                  </div>
                )}

                {audioOp === "mute" ? (
                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-audio-vfmt`}>{t("audioVideoFormatLabel")}</Label>
                    <Select
                      value={audioVideoFormat}
                      onValueChange={(value) => {
                        supersedeActiveTask()
                        setAudioResult(null)
                        setAudioVideoFormat(value as VideoExportFormat)
                      }}
                    >
                      <SelectTrigger id={`${idPrefix}-audio-vfmt`} aria-label={t("audioVideoFormatLabel")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="mp4">{t("trimFormatMp4")}</SelectItem>
                        <SelectItem value="webm">{t("trimFormatWebm")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-audio-afmt`}>{t("audioExtractFormatLabel")}</Label>
                    <Select
                      value={audioExtractFormat}
                      onValueChange={(value) => {
                        supersedeActiveTask()
                        setAudioResult(null)
                        setAudioExtractFormat(value as AudioExtractFormat)
                      }}
                    >
                      <SelectTrigger id={`${idPrefix}-audio-afmt`} aria-label={t("audioExtractFormatLabel")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="m4a">{t("audioFormatM4a")}</SelectItem>
                        <SelectItem value="webm">{t("audioFormatWebm")}</SelectItem>
                        <SelectItem value="wav">{t("audioFormatWav")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-audio-prefix`}>{t("audioFilePrefixLabel")}</Label>
                  <Input
                    id={`${idPrefix}-audio-prefix`}
                    data-primary-input
                    value={audioFilePrefix}
                    placeholder={t("audioFilePrefixPlaceholder")}
                    onChange={(event) => {
                      supersedeActiveTask()
                      setAudioResult(null)
                      setAudioFilePrefix(event.target.value)
                    }}
                  />
                </div>

                <Button
                  type="button"
                  className="w-full"
                  disabled={
                    !sourceFile ||
                    !metadata ||
                    isBusy ||
                    (audioOp === "extract" && !metadata.hasAudio)
                  }
                  onClick={handleRunAudio}
                >
                  {audioOp === "mute" ? (
                    <VolumeX className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Volume2 className="h-4 w-4" aria-hidden="true" />
                  )}
                  {audioOp === "mute" ? t("audioMuteRunBtn") : t("audioExtractRunBtn")}
                </Button>
              </CardContent>
            </Card>

            <Card className="lg:col-span-6">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("audioOutputTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {audioResult ? (
                  <>
                    <OutputMediaPreview file={audioResult.file} kind={audioResultKind} />
                    <SizeComparisonGrid result={audioResult} t={t} />
                    <p className="text-xs text-md-on-surface-variant">
                      {t("statAudioMetaLine")
                        .replace("{codec}", audioResult.codecLabel ?? "AUDIO")
                        .replace("{size}", formatFileSize(audioResult.outputBytes))
                        .replace("{ms}", String(audioResult.elapsedMs))}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <DownloadFileButton
                        file={audioResult.file}
                        label={
                          audioResultKind === "video"
                            ? t("audioDownloadMutedBtn")
                            : t("audioDownloadExtractedBtn")
                        }
                      />
                      <SendToMenu
                        value={audioResult.file}
                        source={
                          audioResultKind === "video"
                            ? t("sendSourceAudioMuted")
                            : t("sendSourceAudioExtracted")
                        }
                        filename={audioResult.file.name}
                      />
                    </div>
                  </>
                ) : (
                  <p className="py-12 text-center text-sm text-md-on-surface-variant">
                    {sourceFile ? t("staleResultHint") : t("noVideoHint")}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* MODE 4: VIDEO TO GIF */}
        <TabsContent value="to-gif" className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Card className="lg:col-span-6">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("gifSectionTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-md-on-surface-variant">
                    <span>{t("gifRangeLabel")}</span>
                    <span className="font-mono font-medium text-md-primary">
                      {formatTimestamp(Math.max(0, gifEndSec - gifStartSec))}
                    </span>
                  </div>
                  <DualRangeSlider
                    min={0}
                    max={Math.max(VIDEO_STUDIO_LIMITS.minTrimGapSec, metadata?.durationSec ?? 10)}
                    value={[gifStartSec, gifEndSec]}
                    disabled={!metadata || isBusy}
                    startAriaLabel={t("trimSliderStartAria")}
                    endAriaLabel={t("trimSliderEndAria")}
                    onValueChange={([s, e]) => updateGifRange(s, e)}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-gif-start`}>{t("trimStartLabel")}</Label>
                    <Input
                      id={`${idPrefix}-gif-start`}
                      data-primary-input
                      value={gifStartText}
                      placeholder={t("trimStartPlaceholder")}
                      onChange={(event) => {
                        const val = event.target.value
                        setGifStartText(val)
                        const parsed = parseTimestampInput(val)
                        if (parsed !== null) {
                          supersedeActiveTask()
                          setGifResult(null)
                          setGifStartSec(parsed)
                        }
                      }}
                      onBlur={() => setGifStartText(formatTimestamp(gifStartSec))}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-gif-end`}>{t("trimEndLabel")}</Label>
                    <Input
                      id={`${idPrefix}-gif-end`}
                      value={gifEndText}
                      placeholder={t("trimEndPlaceholder")}
                      onChange={(event) => {
                        const val = event.target.value
                        setGifEndText(val)
                        const parsed = parseTimestampInput(val)
                        if (parsed !== null) {
                          supersedeActiveTask()
                          setGifResult(null)
                          setGifEndSec(parsed)
                        }
                      }}
                      onBlur={() => setGifEndText(formatTimestamp(gifEndSec))}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-gif-fps`}>{t("gifFpsLabel")}</Label>
                    <NumberInput
                      id={`${idPrefix}-gif-fps`}
                      min={VIDEO_STUDIO_LIMITS.minGifFps}
                      max={VIDEO_STUDIO_LIMITS.maxGifFps}
                      step={1}
                      value={gifFps}
                      onValueChange={(next) => {
                        supersedeActiveTask()
                        setGifResult(null)
                        setGifFps(next)
                      }}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-gif-width`}>{t("gifWidthLabel")}</Label>
                    <NumberInput
                      id={`${idPrefix}-gif-width`}
                      min={VIDEO_STUDIO_LIMITS.minGifWidth}
                      max={VIDEO_STUDIO_LIMITS.maxGifWidth}
                      step={20}
                      value={gifWidth}
                      onValueChange={(next) => {
                        supersedeActiveTask()
                        setGifResult(null)
                        setGifWidth(next)
                      }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-gif-palette`}>{t("gifPaletteLabel")}</Label>
                    <Select
                      value={gifPaletteMode}
                      onValueChange={(value) => {
                        supersedeActiveTask()
                        setGifResult(null)
                        setGifPaletteMode(value as GifPaletteMode)
                      }}
                    >
                      <SelectTrigger id={`${idPrefix}-gif-palette`} aria-label={t("gifPaletteLabel")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="per-frame">{t("gifPalettePerFrame")}</SelectItem>
                        <SelectItem value="global">{t("gifPaletteGlobal")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-gif-colors`}>{t("gifColorsLabel")}</Label>
                    <Select
                      value={String(gifMaxColors)}
                      onValueChange={(value) => {
                        supersedeActiveTask()
                        setGifResult(null)
                        setGifMaxColors(Number(value))
                      }}
                    >
                      <SelectTrigger id={`${idPrefix}-gif-colors`} aria-label={t("gifColorsLabel")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="256">256</SelectItem>
                        <SelectItem value="128">128</SelectItem>
                        <SelectItem value="64">64</SelectItem>
                        <SelectItem value="32">32</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-gif-loop`}>{t("gifLoopLabel")}</Label>
                    <Select
                      value={gifLoopOption}
                      onValueChange={(value) => {
                        supersedeActiveTask()
                        setGifResult(null)
                        setGifLoopOption(value as GifLoopOption)
                      }}
                    >
                      <SelectTrigger id={`${idPrefix}-gif-loop`} aria-label={t("gifLoopLabel")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="infinite">{t("gifLoopInfinite")}</SelectItem>
                        <SelectItem value="once">{t("gifLoopOnce")}</SelectItem>
                        <SelectItem value="custom">{t("gifLoopCustom")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {gifLoopOption === "custom" && (
                    <div className="space-y-1.5">
                      <Label htmlFor={`${idPrefix}-gif-loop-count`}>{t("gifLoopCountLabel")}</Label>
                      <NumberInput
                        id={`${idPrefix}-gif-loop-count`}
                        min={1}
                        max={65535}
                        step={1}
                        value={gifLoopCount}
                        onValueChange={(next) => {
                          supersedeActiveTask()
                          setGifResult(null)
                          setGifLoopCount(next)
                        }}
                      />
                    </div>
                  )}
                </div>

                {/* Live GIF budget summary / guard */}
                {gifPlanPreview && (
                  gifPlanPreview.ok ? (
                    <div className="rounded-xl bg-md-surface-container-low p-3 text-xs text-md-on-surface-variant">
                      {t("gifBudgetSummary")
                        .replace("{width}", String(gifPlanPreview.plan.width))
                        .replace("{height}", String(gifPlanPreview.plan.height))
                        .replace("{frames}", String(gifPlanPreview.plan.frameCount))
                        .replace("{delay}", String(gifPlanPreview.plan.delayMs))
                        .replace(
                          "{pixels}",
                          (gifPlanPreview.plan.totalPixels / 1_000_000).toFixed(1),
                        )}
                    </div>
                  ) : (
                    <div
                      role="status"
                      className="rounded-xl bg-md-error-container p-3 text-xs text-md-on-error-container"
                    >
                      {t("gifBudgetExceeded").replace(
                        "{reason}",
                        resolveErrorCopy(t, gifPlanPreview.error.code).title,
                      )}
                    </div>
                  )
                )}

                <Button
                  type="button"
                  className="w-full"
                  disabled={
                    !sourceFile ||
                    !metadata ||
                    isBusy ||
                    !capabilities.hasVideoDecoder ||
                    !capabilities.hasVideoFrame ||
                    Boolean(gifPlanPreview && !gifPlanPreview.ok)
                  }
                  onClick={handleRunGif}
                >
                  <Film className="h-4 w-4" aria-hidden="true" />
                  {t("gifRunBtn")}
                </Button>
              </CardContent>
            </Card>

            <Card className="lg:col-span-6">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("gifOutputTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {gifResult ? (
                  <>
                    <OutputMediaPreview
                      file={gifResult.file}
                      kind="gif"
                      alt={t("gifPreviewAlt")}
                    />
                    <SizeComparisonGrid result={gifResult} t={t} />
                    <p className="text-xs text-md-on-surface-variant">
                      {t("statGifMetaLine")
                        .replace("{width}", String(gifResult.width ?? 0))
                        .replace("{height}", String(gifResult.height ?? 0))
                        .replace("{frames}", String(gifResult.frameCount ?? 0))
                        .replace("{duration}", String(gifResult.durationSec ?? 0))
                        .replace("{ms}", String(gifResult.elapsedMs))}
                    </p>
                    <p className="text-xs text-md-on-surface-variant">{t("gifDownstreamHint")}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <DownloadFileButton file={gifResult.file} label={t("gifDownloadBtn")} />
                      <SendToMenu
                        value={gifResult.file}
                        source={t("sendSourceGif")}
                        filename={gifResult.file.name}
                      />
                    </div>
                  </>
                ) : (
                  <p className="py-12 text-center text-sm text-md-on-surface-variant">
                    {sourceFile ? t("staleResultHint") : t("noVideoHint")}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
