"use client"

import type React from "react"
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import WaveSurfer from "wavesurfer.js"
import RegionsPlugin, { type Region } from "wavesurfer.js/dist/plugins/regions.esm.js"
import {
  Activity,
  AlertTriangle,
  AudioWaveform,
  CheckCircle2,
  Download,
  FileAudio,
  Gauge,
  Image as ImageIcon,
  Info,
  Loader2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Scissors,
  ShieldCheck,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Upload,
  ZoomIn,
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useObjectUrl } from "@/hooks/use-object-url"
import { useTranslations } from "@/hooks/use-translations"
import {
  analyzeAudioSpectrogram,
  decodeAudioFile,
  exportSpectrogramPng,
  normalizeAudioStudioError,
  probeAudioEncoderCapabilities,
  renderAndEncodeAudio,
  renderSpectrogramToCanvas,
  type AudioOperationResult,
  type AudioStudioProgressStage,
  type DecodedAudioAsset,
  type SpectrogramAnalysisResult,
  type SpectrogramRenderOptions,
} from "@/lib/audio-studio-client"
import {
  AUDIO_FILE_ACCEPT,
  AUDIO_STUDIO_LIMITS,
  computeSizeComparison,
  formatAudioTimestamp,
  formatBitrate,
  formatFileSize,
  formatSampleRate,
  generateDemoAudioWav,
  inferExtensionFromAudioMime,
  isSafeAudioMime,
  normalizeAudioTrimRange,
  parseAudioTimestamp,
  resolveAudioStudioFeature,
  validateAudioFile,
  type AudioEncoderCapabilities,
  type AudioExportFormat,
  type AudioStudioErrorCode,
  type AudioStudioMode,
  type ChannelModeOption,
  type FftSizeOption,
  type LosslessVerdict,
  type SampleRateOption,
  type SpectrogramColormap,
} from "@/lib/audio-studio-tools"
import { zhAudioStudio } from "@/lib/translations/zh-namespaces/audioStudio"

function resolveThemeToken(varName: string, fallback: string): string {
  if (typeof window === "undefined") return fallback
  const value = getComputedStyle(document.documentElement).getPropertyValue(varName).trim()
  return value || fallback
}

function computeWaveSurferPeaks(channels: readonly Float32Array[], maxPoints = 1600): number[][] {
  if (channels.length === 0) return []
  const length = channels[0].length
  if (length === 0) return []
  const bins = Math.min(maxPoints, length)
  const blockSize = Math.max(1, Math.floor(length / bins))
  return channels.slice(0, 2).map((ch) => {
    const peaks = new Array<number>(bins)
    for (let i = 0; i < bins; i += 1) {
      const start = i * blockSize
      const end = Math.min(length, start + blockSize)
      let maxVal = 0
      for (let j = start; j < end; j += 1) {
        const abs = Math.abs(ch[j])
        if (abs > maxVal) maxVal = abs
      }
      peaks[i] = Math.round(maxVal * 1000) / 1000
    }
    return peaks
  })
}

function wrapValidatedAudioBlob(blob: Blob): File | null {
  if (blob instanceof File) return blob
  if (
    !Number.isFinite(blob.size) ||
    blob.size <= 0 ||
    blob.size > AUDIO_STUDIO_LIMITS.maxInputBytes
  ) {
    return null
  }
  const mime = (blob.type || "").trim().toLowerCase()
  if (!isSafeAudioMime(mime)) return null
  const ext = inferExtensionFromAudioMime(mime)
  return new File([blob], `incoming-audio.${ext}`, { type: mime })
}

function unwrapIncomingAudioFile(value: unknown): File | null {
  if (value instanceof File) return value
  if (value instanceof Blob) return wrapValidatedAudioBlob(value)
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = unwrapIncomingAudioFile(item)
      if (found) return found
    }
    return null
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>
    if (record.file instanceof File) return record.file
    if (record.file instanceof Blob) return wrapValidatedAudioBlob(record.file)
    if (Array.isArray(record.files)) {
      return unwrapIncomingAudioFile(record.files)
    }
  }
  return null
}

function DownloadFileButton({
  file,
  label,
  disabled = false,
}: {
  file: File | null
  label: string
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
      <a href={url} download={file.name}>
        <Download className="h-4 w-4" aria-hidden="true" />
        {label}
      </a>
    </Button>
  )
}

function AudioPreviewPlayer({ file }: { file: File | null }) {
  const url = useObjectUrl(file)
  if (!file || !url) return null
  return (
    <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
      <audio src={url} controls className="w-full" />
    </div>
  )
}

function SizeComparisonGrid({
  result,
  t,
}: {
  result: AudioOperationResult
  t: (key: string) => string
}) {
  const metrics = computeSizeComparison(result.originalBytes, result.outputBytes)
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

function verdictToKeySuffix(verdict: LosslessVerdict): string {
  return verdict.replace(/-/g, "_")
}

function verdictToneClass(verdict: LosslessVerdict): string {
  if (verdict === "likely-lossless") {
    return "border-md-primary/40 bg-md-primary-container/50 text-md-on-primary-container"
  }
  if (verdict === "suspect-128k" || verdict === "suspect-192-256k") {
    return "border-md-error/40 bg-md-error-container/50 text-md-on-error-container"
  }
  if (verdict === "suspect-320k") {
    return "border-md-tertiary/40 bg-md-tertiary-container/50 text-md-on-tertiary-container"
  }
  return "border-md-outline-variant bg-md-surface-container-low text-md-on-surface"
}

function formatChannelLabel(channels: number, t: (key: string) => string): string {
  if (channels === 1) return t("channelsMono")
  if (channels === 2) return t("channelsStereo")
  return t("channelsMulti").replace("{count}", String(channels))
}

function formatFormatShort(format: AudioExportFormat): string {
  switch (format) {
    case "wav-16":
      return "WAV 16-bit"
    case "wav-24":
      return "WAV 24-bit"
    case "m4a":
      return "M4A (AAC)"
    case "webm":
      return "WebM (Opus)"
    case "flac":
      return "FLAC"
  }
}

function isFormatSupported(format: AudioExportFormat, caps: AudioEncoderCapabilities): boolean {
  switch (format) {
    case "wav-16":
      return caps.wav16
    case "wav-24":
      return caps.wav24
    case "m4a":
      return caps.m4a
    case "webm":
      return caps.webm
    case "flac":
      return caps.flac
  }
}

export default function AudioStudioPage() {
  const t = useTranslations("audioStudio", zhAudioStudio)
  const runtimeParams = useToolRuntimeParams()
  const idPrefix = useId()

  const [activeTab, setActiveTab] = useState<AudioStudioMode>(() =>
    resolveAudioStudioFeature(runtimeParams?.feature),
  )

  useEffect(() => {
    if (runtimeParams?.feature) {
      setActiveTab(resolveAudioStudioFeature(runtimeParams.feature))
    }
  }, [runtimeParams?.feature])

  // Runtime WebCodecs AudioEncoder capabilities
  const [capabilities, setCapabilities] = useState<AudioEncoderCapabilities>({
    wav16: true,
    wav24: true,
    m4a: false,
    webm: false,
    flac: false,
    hasWebCodecsAudioEncoder: false,
  })

  useEffect(() => {
    let active = true
    void probeAudioEncoderCapabilities().then((caps) => {
      if (active) setCapabilities(caps)
    })
    return () => {
      active = false
    }
  }, [])

  // Source audio state
  const [sourceFile, setSourceFile] = useState<File | null>(null)
  const [decodedAsset, setDecodedAsset] = useState<DecodedAudioAsset | null>(null)
  const sourceAudioUrl = useObjectUrl(sourceFile)

  // Task / abort / race-condition guard state
  const taskSeqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const explicitCancelRef = useRef(false)
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const replaceInputRef = useRef<HTMLInputElement | null>(null)

  const [busyStage, setBusyStage] = useState<AudioStudioProgressStage | null>(null)
  const [progressPct, setProgressPct] = useState(0)
  const [errorState, setErrorState] = useState<{ code: AudioStudioErrorCode; detail?: string } | null>(
    null,
  )
  const [cancelledNotice, setCancelledNotice] = useState(false)
  const [statusNotice, setStatusNotice] = useState<string | null>(null)

  // WaveSurfer refs & playback state
  const waveformContainerRef = useRef<HTMLDivElement | null>(null)
  const waveSurferRef = useRef<WaveSurfer | null>(null)
  const regionsPluginRef = useRef<RegionsPlugin | null>(null)
  const activeRegionRef = useRef<Region | null>(null)
  const wsReadyRef = useRef(false)
  const loopRegionRef = useRef(false)

  const [isPlaying, setIsPlaying] = useState(false)
  const [playheadSec, setPlayheadSec] = useState(0)
  const [loopRegion, setLoopRegion] = useState(false)
  const [zoomPxPerSec, setZoomPxPerSec] = useState(0)

  useEffect(() => {
    loopRegionRef.current = loopRegion
  }, [loopRegion])

  // Mode 1: Trim & Loudness state
  const [trimStartSec, setTrimStartSec] = useState(0)
  const [trimEndSec, setTrimEndSec] = useState(10)
  const [trimStartText, setTrimStartText] = useState("00:00.00")
  const [trimEndText, setTrimEndText] = useState("00:10.00")
  const [fadeInSec, setFadeInSec] = useState(0)
  const [fadeOutSec, setFadeOutSec] = useState(0)
  const [normalizePeak, setNormalizePeak] = useState(false)
  const [targetPeakDbfs, setTargetPeakDbfs] = useState(-1)
  const [gainDb, setGainDb] = useState(0)
  const [mixToMono, setMixToMono] = useState(false)
  const [trimFormat, setTrimFormat] = useState<AudioExportFormat>("wav-16")
  const [trimResult, setTrimResult] = useState<AudioOperationResult | null>(null)

  // Mode 2: Convert state
  const [convertFormat, setConvertFormat] = useState<AudioExportFormat>("wav-16")
  const [convertSampleRate, setConvertSampleRate] = useState<SampleRateOption>("original")
  const [convertChannelMode, setConvertChannelMode] = useState<ChannelModeOption>("original")
  const [convertBitrateKbps, setConvertBitrateKbps] = useState(192)
  const [convertFilePrefix, setConvertFilePrefix] = useState("")
  const [convertResult, setConvertResult] = useState<AudioOperationResult | null>(null)

  // Mode 3: Spectrogram state
  const [fftSize, setFftSize] = useState<FftSizeOption>(2048)
  const [colormap, setColormap] = useState<SpectrogramColormap>("magma")
  const [dynamicRangeDb, setDynamicRangeDb] = useState<number>(
    AUDIO_STUDIO_LIMITS.defaultDynamicRangeDb,
  )
  const [spectrogramResult, setSpectrogramResult] = useState<SpectrogramAnalysisResult | null>(null)
  const [spectrogramPngFile, setSpectrogramPngFile] = useState<File | null>(null)
  const spectrogramCanvasRef = useRef<HTMLCanvasElement | null>(null)

  const showTransientNotice = useCallback((message: string) => {
    setStatusNotice(message)
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = setTimeout(() => {
      setStatusNotice(null)
      noticeTimerRef.current = null
    }, 4500)
  }, [])

  const supersedeActiveTask = useCallback(() => {
    taskSeqRef.current += 1
    explicitCancelRef.current = false
    if (abortRef.current) {
      abortRef.current.abort()
      abortRef.current = null
    }
    setBusyStage(null)
    setProgressPct(0)
  }, [])

  const cancelActiveTask = useCallback(() => {
    if (!abortRef.current) return
    explicitCancelRef.current = true
    abortRef.current.abort()
  }, [])

  const invalidateAllResults = useCallback(() => {
    setTrimResult(null)
    setConvertResult(null)
    setSpectrogramResult(null)
    setSpectrogramPngFile(null)
  }, [])

  // Unmount cleanup
  useEffect(() => {
    return () => {
      if (abortRef.current) {
        abortRef.current.abort()
        abortRef.current = null
      }
      if (noticeTimerRef.current) {
        clearTimeout(noticeTimerRef.current)
        noticeTimerRef.current = null
      }
      if (waveSurferRef.current) {
        try {
          waveSurferRef.current.destroy()
        } catch {
          // ignore destroy errors on unmount
        }
        waveSurferRef.current = null
      }
    }
  }, [])

  // Initialize and clean up WaveSurfer v7 + RegionsPlugin when audio is loaded on trim-edit tab
  useEffect(() => {
    if (activeTab !== "trim-edit" || !sourceAudioUrl || !decodedAsset || !waveformContainerRef.current) {
      return
    }

    const container = waveformContainerRef.current
    const regions = RegionsPlugin.create()
    regionsPluginRef.current = regions
    wsReadyRef.current = false
    activeRegionRef.current = null
    setIsPlaying(false)
    setPlayheadSec(0)

    const waveColor = resolveThemeToken("--md-sys-color-outline", "GrayText")
    const progressColor = resolveThemeToken("--md-sys-color-primary", "Highlight")
    const cursorColor = resolveThemeToken("--md-sys-color-tertiary", "CanvasText")
    const regionColor = `color-mix(in srgb, var(--md-sys-color-primary) 24%, transparent)`

    const peaks = computeWaveSurferPeaks(decodedAsset.channels)

    let ws: WaveSurfer | null = null
    try {
      ws = WaveSurfer.create({
        container,
        url: sourceAudioUrl,
        peaks,
        duration: decodedAsset.durationSec,
        height: 116,
        normalize: true,
        waveColor,
        progressColor,
        cursorColor,
        cursorWidth: 2,
        barWidth: 2,
        barGap: 1,
        barRadius: 2,
        minPxPerSec: zoomPxPerSec,
        plugins: [regions],
      })
    } catch {
      return
    }

    waveSurferRef.current = ws

    const createSelectionRegion = (duration: number) => {
      regions.clearRegions()
      const initStart = Math.max(0, Math.min(duration - AUDIO_STUDIO_LIMITS.minTrimGapSec, trimStartSec))
      const initEnd = Math.max(
        initStart + AUDIO_STUDIO_LIMITS.minTrimGapSec,
        Math.min(duration, trimEndSec > initStart ? trimEndSec : duration),
      )
      const reg = regions.addRegion({
        id: "audio-trim-region",
        start: initStart,
        end: initEnd,
        color: regionColor,
        drag: true,
        resize: true,
        minLength: AUDIO_STUDIO_LIMITS.minTrimGapSec,
      })
      activeRegionRef.current = reg
    }

    ws.on("ready", (dur) => {
      wsReadyRef.current = true
      createSelectionRegion(dur || decodedAsset.durationSec)
    })

    ws.on("play", () => setIsPlaying(true))
    ws.on("pause", () => setIsPlaying(false))
    ws.on("finish", () => setIsPlaying(false))
    ws.on("timeupdate", (time) => setPlayheadSec(time))

    regions.on("region-updated", (region) => {
      activeRegionRef.current = region
      const roundedStart = Math.round(region.start * 100) / 100
      const roundedEnd = Math.round(region.end * 100) / 100
      setTrimStartSec(roundedStart)
      setTrimEndSec(roundedEnd)
      setTrimStartText(formatAudioTimestamp(roundedStart))
      setTrimEndText(formatAudioTimestamp(roundedEnd))
      setTrimResult(null)
    })

    regions.on("region-out", (region) => {
      if (loopRegionRef.current) {
        region.play(true)
      }
    })

    return () => {
      wsReadyRef.current = false
      activeRegionRef.current = null
      regionsPluginRef.current = null
      if (ws) {
        try {
          ws.destroy()
        } catch {
          // ignore cleanup error
        }
      }
      if (waveSurferRef.current === ws) {
        waveSurferRef.current = null
      }
    }
    // Re-create WaveSurfer only when source audio asset or active tab mounts/unmounts
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, sourceAudioUrl, decodedAsset])

  // Apply zoom smoothly when zoom slider changes
  useEffect(() => {
    if (!waveSurferRef.current || !wsReadyRef.current) return
    try {
      waveSurferRef.current.zoom(zoomPxPerSec)
    } catch {
      // ignore zoom before buffer decode completes
    }
  }, [zoomPxPerSec])

  // Sync manual timestamp edits to WaveSurfer region
  const syncRegionBounds = useCallback((start: number, end: number) => {
    const reg = activeRegionRef.current
    if (!reg) return
    try {
      reg.setOptions({ start, end })
    } catch {
      // ignore if region detached
    }
  }, [])

  // Validate BEFORE clearing state (#232 safety red-line)
  const loadAudioFile = useCallback(
    async (file: File, noticeTemplate?: string) => {
      try {
        validateAudioFile(file)
      } catch (cause) {
        const normalized = normalizeAudioStudioError(cause)
        setErrorState({ code: normalized.code, detail: normalized.detail })
        return
      }

      supersedeActiveTask()
      invalidateAllResults()
      setErrorState(null)
      setCancelledNotice(false)

      const seq = taskSeqRef.current
      const controller = new AbortController()
      abortRef.current = controller
      setSourceFile(file)
      setDecodedAsset(null)
      setBusyStage("decode")
      setProgressPct(10)

      try {
        const asset = await decodeAudioFile(file, {
          signal: controller.signal,
          onProgress: ({ percent, stage }) => {
            if (taskSeqRef.current !== seq) return
            setBusyStage(stage)
            setProgressPct(percent)
          },
        })
        if (taskSeqRef.current !== seq) return

        setDecodedAsset(asset)
        setTrimStartSec(0)
        setTrimEndSec(asset.durationSec)
        setTrimStartText(formatAudioTimestamp(0))
        setTrimEndText(formatAudioTimestamp(asset.durationSec))
        setZoomPxPerSec(0)
        if (noticeTemplate) {
          showTransientNotice(noticeTemplate.replace("{name}", file.name))
        }
      } catch (cause) {
        if (taskSeqRef.current !== seq) return
        const normalized = normalizeAudioStudioError(cause)
        setSourceFile(null)
        setDecodedAsset(null)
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

  // Receive incoming transfer via SendToMenu / Data Journey
  useIncomingInput((transfer) => {
    const file = unwrapIncomingAudioFile(transfer.value)
    if (!file) {
      setErrorState({ code: "unsupportedFormat", detail: "Incoming transfer is not a valid audio file" })
      return
    }
    void loadAudioFile(file, t("incomingLoadedNotice"))
  })

  const handleLoadDemo = useCallback(
    (preset: "fullband" | "cutoff-16k") => {
      const demoFile = generateDemoAudioWav(preset)
      void loadAudioFile(demoFile, t("demoLoadedNotice"))
    },
    [loadAudioFile, t],
  )

  const handleClearSource = useCallback(() => {
    supersedeActiveTask()
    invalidateAllResults()
    setSourceFile(null)
    setDecodedAsset(null)
    setErrorState(null)
    setCancelledNotice(false)
    setStatusNotice(null)
    setPlayheadSec(0)
    setIsPlaying(false)
  }, [invalidateAllResults, supersedeActiveTask])

  // Trim range helpers
  const applyTrimStartText = useCallback(
    (raw: string) => {
      setTrimStartText(raw)
      setTrimResult(null)
      if (!decodedAsset) return
      const parsed = parseAudioTimestamp(raw)
      if (parsed === null) return
      const clamped = Math.max(
        0,
        Math.min(Math.max(0, trimEndSec - AUDIO_STUDIO_LIMITS.minTrimGapSec), parsed),
      )
      setTrimStartSec(clamped)
      syncRegionBounds(clamped, trimEndSec)
    },
    [decodedAsset, syncRegionBounds, trimEndSec],
  )

  const applyTrimEndText = useCallback(
    (raw: string) => {
      setTrimEndText(raw)
      setTrimResult(null)
      if (!decodedAsset) return
      const parsed = parseAudioTimestamp(raw)
      if (parsed === null) return
      const clamped = Math.min(
        decodedAsset.durationSec,
        Math.max(trimStartSec + AUDIO_STUDIO_LIMITS.minTrimGapSec, parsed),
      )
      setTrimEndSec(clamped)
      syncRegionBounds(trimStartSec, clamped)
    },
    [decodedAsset, syncRegionBounds, trimStartSec],
  )

  const handleSetStartFromPlayhead = useCallback(() => {
    if (!decodedAsset) return
    const nextStart = Math.max(
      0,
      Math.min(trimEndSec - AUDIO_STUDIO_LIMITS.minTrimGapSec, Math.round(playheadSec * 100) / 100),
    )
    setTrimStartSec(nextStart)
    setTrimStartText(formatAudioTimestamp(nextStart))
    setTrimResult(null)
    syncRegionBounds(nextStart, trimEndSec)
  }, [decodedAsset, playheadSec, syncRegionBounds, trimEndSec])

  const handleSetEndFromPlayhead = useCallback(() => {
    if (!decodedAsset) return
    const nextEnd = Math.min(
      decodedAsset.durationSec,
      Math.max(trimStartSec + AUDIO_STUDIO_LIMITS.minTrimGapSec, Math.round(playheadSec * 100) / 100),
    )
    setTrimEndSec(nextEnd)
    setTrimEndText(formatAudioTimestamp(nextEnd))
    setTrimResult(null)
    syncRegionBounds(trimStartSec, nextEnd)
  }, [decodedAsset, playheadSec, syncRegionBounds, trimStartSec])

  const handleResetRegion = useCallback(() => {
    if (!decodedAsset) return
    setTrimStartSec(0)
    setTrimEndSec(decodedAsset.durationSec)
    setTrimStartText(formatAudioTimestamp(0))
    setTrimEndText(formatAudioTimestamp(decodedAsset.durationSec))
    setTrimResult(null)
    syncRegionBounds(0, decodedAsset.durationSec)
  }, [decodedAsset, syncRegionBounds])

  const handleTogglePlayPause = useCallback(() => {
    const ws = waveSurferRef.current
    if (!ws) return
    void ws.playPause()
  }, [])

  const handlePlayRegion = useCallback(() => {
    const reg = activeRegionRef.current
    if (reg) {
      reg.play(true)
      return
    }
    const ws = waveSurferRef.current
    if (ws) {
      ws.setTime(trimStartSec)
      void ws.play()
    }
  }, [trimStartSec])

  const trimRangeValidation = useMemo(() => {
    if (!decodedAsset) return null
    try {
      return normalizeAudioTrimRange(trimStartSec, trimEndSec, decodedAsset.durationSec)
    } catch {
      return null
    }
  }, [decodedAsset, trimStartSec, trimEndSec])

  // Mode 1: Run Trim & DSP export
  const handleRunTrimExport = useCallback(async () => {
    if (!decodedAsset) return
    if (!isFormatSupported(trimFormat, capabilities)) {
      setErrorState({ code: "encoderUnavailable", detail: trimFormat })
      return
    }

    supersedeActiveTask()
    setErrorState(null)
    setCancelledNotice(false)
    setTrimResult(null)

    const seq = taskSeqRef.current
    const controller = new AbortController()
    abortRef.current = controller
    setBusyStage("process")
    setProgressPct(10)

    try {
      const result = await renderAndEncodeAudio(
        decodedAsset,
        {
          dsp: {
            startSec: trimStartSec,
            endSec: trimEndSec,
            fadeInSec,
            fadeOutSec,
            normalizePeak,
            targetPeakDbfs,
            gainDb,
            mixToMono,
          },
          targetSampleRate: "original",
          channelMode: mixToMono ? "mono" : "original",
          format: trimFormat,
          bitrateKbps: 192,
          outputSuffix: "trimmed",
        },
        {
          signal: controller.signal,
          onProgress: ({ percent, stage }) => {
            if (taskSeqRef.current !== seq) return
            setBusyStage(stage)
            setProgressPct(percent)
          },
        },
      )
      if (taskSeqRef.current !== seq) return
      setTrimResult(result)
    } catch (cause) {
      if (taskSeqRef.current !== seq) return
      const normalized = normalizeAudioStudioError(cause)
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
  }, [
    capabilities,
    decodedAsset,
    fadeInSec,
    fadeOutSec,
    gainDb,
    mixToMono,
    normalizePeak,
    supersedeActiveTask,
    targetPeakDbfs,
    trimEndSec,
    trimFormat,
    trimStartSec,
  ])

  // Mode 2: Run Format Conversion
  const handleRunConvert = useCallback(async () => {
    if (!decodedAsset) return
    if (!isFormatSupported(convertFormat, capabilities)) {
      setErrorState({ code: "encoderUnavailable", detail: convertFormat })
      return
    }

    supersedeActiveTask()
    setErrorState(null)
    setCancelledNotice(false)
    setConvertResult(null)

    const seq = taskSeqRef.current
    const controller = new AbortController()
    abortRef.current = controller
    setBusyStage("process")
    setProgressPct(10)

    try {
      const result = await renderAndEncodeAudio(
        decodedAsset,
        {
          targetSampleRate: convertSampleRate,
          channelMode: convertChannelMode,
          format: convertFormat,
          bitrateKbps: convertBitrateKbps,
          outputSuffix: "converted",
          filePrefix: convertFilePrefix,
        },
        {
          signal: controller.signal,
          onProgress: ({ percent, stage }) => {
            if (taskSeqRef.current !== seq) return
            setBusyStage(stage)
            setProgressPct(percent)
          },
        },
      )
      if (taskSeqRef.current !== seq) return
      setConvertResult(result)
    } catch (cause) {
      if (taskSeqRef.current !== seq) return
      const normalized = normalizeAudioStudioError(cause)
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
  }, [
    capabilities,
    convertBitrateKbps,
    convertChannelMode,
    convertFilePrefix,
    convertFormat,
    convertSampleRate,
    decodedAsset,
    supersedeActiveTask,
  ])

  // Mode 3: Run FFT Spectrogram Analysis
  const handleRunSpectrogram = useCallback(async () => {
    if (!decodedAsset) return

    supersedeActiveTask()
    setErrorState(null)
    setCancelledNotice(false)
    setSpectrogramPngFile(null)

    const seq = taskSeqRef.current
    const controller = new AbortController()
    abortRef.current = controller
    setBusyStage("spectrogram")
    setProgressPct(8)

    try {
      const result = await analyzeAudioSpectrogram(
        decodedAsset,
        { fftSize, maxFrames: 768 },
        {
          signal: controller.signal,
          onProgress: ({ percent, stage }) => {
            if (taskSeqRef.current !== seq) return
            setBusyStage(stage)
            setProgressPct(percent)
          },
        },
      )
      if (taskSeqRef.current !== seq) return
      setSpectrogramResult(result)
    } catch (cause) {
      if (taskSeqRef.current !== seq) return
      const normalized = normalizeAudioStudioError(cause)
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
  }, [decodedAsset, fftSize, supersedeActiveTask])

  // Build localized render options for both interactive canvas & PNG export
  const spectrogramRenderOptions = useMemo((): SpectrogramRenderOptions | null => {
    if (!decodedAsset || !spectrogramResult) return null
    const { spectrogram, report } = spectrogramResult
    const subtitleText = t("canvasSubtitle")
      .replace("{rate}", formatSampleRate(spectrogram.sampleRate))
      .replace("{nyquist}", formatSampleRate(spectrogram.nyquistHz))
      .replace("{fft}", String(spectrogram.fftSize))
      .replace("{duration}", formatAudioTimestamp(spectrogram.durationSec, 1))

    const showCutoffLine =
      report.estimatedCutoffHz !== null &&
      report.verdict !== "likely-lossless" &&
      report.verdict !== "low-sample-rate" &&
      report.verdict !== "inconclusive"

    return {
      colormap,
      dynamicRangeDb,
      titleText: decodedAsset.fileName,
      subtitleText,
      cutoffHz: showCutoffLine ? report.estimatedCutoffHz : null,
      cutoffLabel:
        showCutoffLine && report.estimatedCutoffHz !== null
          ? t("canvasCutoffMarker").replace("{khz}", (report.estimatedCutoffHz / 1000).toFixed(1))
          : undefined,
      freqAxisLabel: t("canvasFreqAxis"),
      timeAxisLabel: t("canvasTimeAxis"),
      dbAxisLabel: t("canvasDbAxis"),
    }
  }, [colormap, decodedAsset, dynamicRangeDb, spectrogramResult, t])

  // Paint preview canvas whenever spectrogram data or visualization controls change
  useEffect(() => {
    if (
      activeTab !== "spectrogram" ||
      !spectrogramResult ||
      !spectrogramRenderOptions ||
      !spectrogramCanvasRef.current
    ) {
      return
    }
    try {
      renderSpectrogramToCanvas(
        spectrogramCanvasRef.current,
        spectrogramResult.spectrogram,
        spectrogramRenderOptions,
      )
    } catch {
      // ignore canvas errors in headless environments without 2D context
    }
  }, [activeTab, spectrogramRenderOptions, spectrogramResult])

  // Export HD PNG
  const handleExportSpectrogramPng = useCallback(async () => {
    if (!decodedAsset || !spectrogramResult || !spectrogramRenderOptions) return
    setErrorState(null)
    try {
      const pngFile = await exportSpectrogramPng(
        spectrogramResult.spectrogram,
        decodedAsset.fileName,
        spectrogramRenderOptions,
      )
      setSpectrogramPngFile(pngFile)
      showTransientNotice(t("spectrogramPngReady"))
    } catch (cause) {
      const normalized = normalizeAudioStudioError(cause)
      setErrorState({ code: normalized.code, detail: normalized.detail })
    }
  }, [decodedAsset, showTransientNotice, spectrogramRenderOptions, spectrogramResult, t])

  const formatOptions: Array<{ value: AudioExportFormat; labelKey: string; supported: boolean }> =
    useMemo(
      () => [
        { value: "wav-16", labelKey: "formatWav16", supported: capabilities.wav16 },
        { value: "wav-24", labelKey: "formatWav24", supported: capabilities.wav24 },
        { value: "m4a", labelKey: "formatM4a", supported: capabilities.m4a },
        { value: "webm", labelKey: "formatWebm", supported: capabilities.webm },
        { value: "flac", labelKey: "formatFlac", supported: capabilities.flac },
      ],
      [capabilities],
    )

  const isBusy = busyStage !== null
  const isLossyConvert = convertFormat === "m4a" || convertFormat === "webm"
  const webCodecsAnyEncoded = capabilities.m4a || capabilities.webm || capabilities.flac

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-8">
      {/* Header */}
      <header className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-md-primary-container text-md-on-primary-container">
              <AudioWaveform className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-md-on-surface">{t("title")}</h1>
              <p className="text-sm text-md-on-surface-variant">{t("description")}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="gap-1.5 rounded-full px-3 py-1 text-xs">
              <ShieldCheck className="h-3.5 w-3.5 text-md-primary" aria-hidden="true" />
              {t("localPrivacyBadge")}
            </Badge>
            <Badge
              variant={webCodecsAnyEncoded ? "default" : "outline"}
              className="gap-1.5 rounded-full px-3 py-1 text-xs"
            >
              <Gauge className="h-3.5 w-3.5" aria-hidden="true" />
              {webCodecsAnyEncoded ? t("webCodecsReadyBadge") : t("webCodecsFallbackBadge")}
            </Badge>
          </div>
        </div>
      </header>

      {/* Alerts & Transient Notices */}
      {errorState && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-md-error/40 bg-md-error-container/60 p-4 text-md-on-error-container"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div className="space-y-1 text-sm">
            <div className="font-semibold">{t(`errorTitle_${errorState.code}`)}</div>
            <div>{t(`errorDesc_${errorState.code}`)}</div>
            {errorState.detail && (
              <div className="font-mono text-xs opacity-80">{errorState.detail}</div>
            )}
          </div>
        </div>
      )}

      {cancelledNotice && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-2xl border border-md-outline-variant bg-md-surface-container-low px-4 py-3 text-sm text-md-on-surface"
        >
          <Info className="h-4 w-4 text-md-primary" aria-hidden="true" />
          <span>{t("cancelledBanner")}</span>
        </div>
      )}

      {statusNotice && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-2xl border border-md-primary/30 bg-md-primary-container/40 px-4 py-3 text-sm text-md-on-surface"
        >
          <CheckCircle2 className="h-4 w-4 text-md-primary" aria-hidden="true" />
          <span>{statusNotice}</span>
        </div>
      )}

      {/* Progress & Cancel Bar */}
      {isBusy && (
        <Card className="border-md-primary/30 bg-md-surface-container-low">
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-medium text-md-on-surface">
                <Loader2 className="h-4 w-4 animate-spin text-md-primary" aria-hidden="true" />
                <span>{t(`stage_${busyStage}`)}</span>
                <span className="font-mono text-xs text-md-on-surface-variant">{progressPct}%</span>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={cancelActiveTask}>
                <Square className="h-3.5 w-3.5" aria-hidden="true" />
                {t("cancelTaskBtn")}
              </Button>
            </div>
            <Progress value={progressPct} className="h-2" />
          </CardContent>
        </Card>
      )}

      {/* Audio File Upload / Source Deck */}
      <Card className="border-md-outline-variant bg-md-surface">
        <CardContent className="p-5">
          {!sourceFile || !decodedAsset ? (
            <div className="space-y-4">
              <FileDropZone
                accept={AUDIO_FILE_ACCEPT}
                onFiles={(files) => {
                  const first = files[0]
                  if (first) void loadAudioFile(first)
                }}
                icon={<FileAudio className="mx-auto mb-3 h-9 w-9 text-md-primary" aria-hidden="true" />}
                title={t("uploadTitle")}
                hint={t("uploadDescription")}
              />
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => handleLoadDemo("fullband")}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("demoFullbandBtn")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => handleLoadDemo("cutoff-16k")}
                >
                  <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("demoCutoffBtn")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-md-secondary-container text-md-on-secondary-container">
                    <FileAudio className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-md-on-surface">
                      {decodedAsset.fileName}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-md-on-surface-variant">
                      <span>
                        {decodedAsset.containerLabel}
                        {decodedAsset.codecLabel ? ` / ${decodedAsset.codecLabel}` : ""}
                      </span>
                      <span>·</span>
                      <span className="font-mono">{formatFileSize(decodedAsset.fileSize)}</span>
                      <span>·</span>
                      <span className="font-mono">
                        {formatAudioTimestamp(decodedAsset.durationSec)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={replaceInputRef}
                    type="file"
                    accept={AUDIO_FILE_ACCEPT}
                    className="sr-only"
                    aria-label={t("replaceFileBtn")}
                    onChange={(e) => {
                      const nextFile = e.target.files?.[0]
                      e.target.value = ""
                      if (nextFile) void loadAudioFile(nextFile)
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isBusy}
                    onClick={() => replaceInputRef.current?.click()}
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("replaceFileBtn")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isBusy}
                    onClick={handleClearSource}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("clearFileBtn")}
                  </Button>
                </div>
              </div>

              {/* Quick Acoustic Telemetry Pills */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low px-3 py-2">
                  <div className="text-xs text-md-on-surface-variant">{t("metaSampleRate")}</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-md-on-surface">
                    {formatSampleRate(decodedAsset.sampleRate)}
                  </div>
                </div>
                <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low px-3 py-2">
                  <div className="text-xs text-md-on-surface-variant">{t("metaChannels")}</div>
                  <div className="mt-0.5 text-sm font-semibold text-md-on-surface">
                    {formatChannelLabel(decodedAsset.numberOfChannels, t)}
                  </div>
                </div>
                <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low px-3 py-2">
                  <div className="text-xs text-md-on-surface-variant">{t("metaDuration")}</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-md-on-surface">
                    {formatAudioTimestamp(decodedAsset.durationSec)}
                  </div>
                </div>
                <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low px-3 py-2">
                  <div className="text-xs text-md-on-surface-variant">{t("metaBitrate")}</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-md-on-surface">
                    {formatBitrate(decodedAsset.metrics.estimatedBitrateBps)}
                  </div>
                </div>
                <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low px-3 py-2">
                  <div className="text-xs text-md-on-surface-variant">{t("metaPeakDbfs")}</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-md-on-surface">
                    {decodedAsset.metrics.peakDbfs.toFixed(1)} dBFS
                  </div>
                </div>
                <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low px-3 py-2">
                  <div className="text-xs text-md-on-surface-variant">{t("metaRmsDbfs")}</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-md-on-surface">
                    {decodedAsset.metrics.rmsDbfs.toFixed(1)} dBFS
                  </div>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Main 3-Mode Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(next) => {
          setActiveTab(next as AudioStudioMode)
          setErrorState(null)
        }}
        className="space-y-4"
      >
        <TabsList className="grid w-full grid-cols-3 rounded-2xl bg-md-surface-container-low p-1">
          <TabsTrigger value="trim-edit" className="gap-2 rounded-xl">
            <Scissors className="h-4 w-4" aria-hidden="true" />
            <span>{t("tabTrimEdit")}</span>
          </TabsTrigger>
          <TabsTrigger value="convert" className="gap-2 rounded-xl">
            <Sliders className="h-4 w-4" aria-hidden="true" />
            <span>{t("tabConvert")}</span>
          </TabsTrigger>
          <TabsTrigger value="spectrogram" className="gap-2 rounded-xl">
            <Activity className="h-4 w-4" aria-hidden="true" />
            <span>{t("tabSpectrogram")}</span>
          </TabsTrigger>
        </TabsList>

        {/* MODE 1: Waveform Trim & Loudness DSP */}
        <TabsContent value="trim-edit" className="space-y-4">
          <Card className="border-md-outline-variant bg-md-surface">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Scissors className="h-4 w-4 text-md-primary" aria-hidden="true" />
                {t("waveformTitle")}
              </CardTitle>
              <p className="text-xs text-md-on-surface-variant">{t("waveformHint")}</p>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* WaveSurfer Canvas Mount */}
              <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
                <div
                  ref={waveformContainerRef}
                  data-testid="waveform-container"
                  className="min-h-[116px] w-full overflow-x-auto"
                />
              </div>

              {/* Playback & Zoom Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!decodedAsset}
                    onClick={handleTogglePlayPause}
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
                    size="sm"
                    disabled={!decodedAsset}
                    onClick={handlePlayRegion}
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("playRegionBtn")}
                  </Button>
                  <div className="flex items-center gap-2 rounded-lg border border-md-outline-variant px-2.5 py-1.5">
                    <Repeat className="h-3.5 w-3.5 text-md-on-surface-variant" aria-hidden="true" />
                    <Label htmlFor={`${idPrefix}-loop-region`} className="text-xs">
                      {t("loopRegionLabel")}
                    </Label>
                    <Switch
                      id={`${idPrefix}-loop-region`}
                      checked={loopRegion}
                      disabled={!decodedAsset}
                      onCheckedChange={setLoopRegion}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={!decodedAsset}
                    onClick={handleResetRegion}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("resetRegionBtn")}
                  </Button>
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-2">
                    <ZoomIn className="h-4 w-4 text-md-on-surface-variant" aria-hidden="true" />
                    <Label htmlFor={`${idPrefix}-zoom`} className="text-xs text-md-on-surface-variant">
                      {t("zoomLabel")}
                    </Label>
                    <div className="w-28">
                      <Slider
                        id={`${idPrefix}-zoom`}
                        aria-label={t("zoomLabel")}
                        min={0}
                        max={200}
                        step={10}
                        disabled={!decodedAsset}
                        value={[zoomPxPerSec]}
                        onValueChange={(vals) => setZoomPxPerSec(vals[0] ?? 0)}
                      />
                    </div>
                  </div>
                  <span className="font-mono text-xs text-md-on-surface-variant">
                    {t("playheadLabel").replace("{time}", formatAudioTimestamp(playheadSec))}
                  </span>
                </div>
              </div>

              {/* Exact Start / End Timestamp Inputs */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor={`${idPrefix}-trim-start`}>{t("startTimeLabel")}</Label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-xs"
                      disabled={!decodedAsset}
                      onClick={handleSetStartFromPlayhead}
                    >
                      {t("setStartFromPlayheadBtn")}
                    </Button>
                  </div>
                  <Input
                    id={`${idPrefix}-trim-start`}
                    data-primary-input
                    value={trimStartText}
                    onChange={(e) => applyTrimStartText(e.target.value)}
                    placeholder="00:00.00"
                    className="font-mono"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor={`${idPrefix}-trim-end`}>{t("endTimeLabel")}</Label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-xs"
                      disabled={!decodedAsset}
                      onClick={handleSetEndFromPlayhead}
                    >
                      {t("setEndFromPlayheadBtn")}
                    </Button>
                  </div>
                  <Input
                    id={`${idPrefix}-trim-end`}
                    value={trimEndText}
                    onChange={(e) => applyTrimEndText(e.target.value)}
                    placeholder="00:10.00"
                    className="font-mono"
                  />
                </div>
              </div>

              {trimRangeValidation && (
                <div className="text-xs font-medium text-md-primary">
                  {t("selectedDurationLabel").replace(
                    "{duration}",
                    formatAudioTimestamp(trimRangeValidation.clipDurationSec),
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* DSP & Export Settings */}
          <Card className="border-md-outline-variant bg-md-surface">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{t("dspSectionTitle")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-fade-in`}>{t("fadeInLabel")}</Label>
                  <Input
                    id={`${idPrefix}-fade-in`}
                    type="number"
                    min={0}
                    max={10}
                    step={0.1}
                    value={fadeInSec}
                    onChange={(e) => {
                      const val = Number(e.target.value)
                      if (Number.isFinite(val)) {
                        setFadeInSec(Math.max(0, Math.min(10, val)))
                        setTrimResult(null)
                      }
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-fade-out`}>{t("fadeOutLabel")}</Label>
                  <Input
                    id={`${idPrefix}-fade-out`}
                    type="number"
                    min={0}
                    max={10}
                    step={0.1}
                    value={fadeOutSec}
                    onChange={(e) => {
                      const val = Number(e.target.value)
                      if (Number.isFinite(val)) {
                        setFadeOutSec(Math.max(0, Math.min(10, val)))
                        setTrimResult(null)
                      }
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-gain-db`}>{t("gainDbLabel")}</Label>
                  <Input
                    id={`${idPrefix}-gain-db`}
                    type="number"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={gainDb}
                    onChange={(e) => {
                      const val = Number(e.target.value)
                      if (Number.isFinite(val)) {
                        setGainDb(Math.max(-12, Math.min(12, val)))
                        setTrimResult(null)
                      }
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-trim-format`}>{t("exportFormatLabel")}</Label>
                  <Select
                    value={trimFormat}
                    onValueChange={(val) => {
                      setTrimFormat(val as AudioExportFormat)
                      setTrimResult(null)
                    }}
                  >
                    <SelectTrigger id={`${idPrefix}-trim-format`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {formatOptions.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value} disabled={!opt.supported}>
                          {t(opt.labelKey)} ·{" "}
                          {opt.supported ? t("codecSupportedTag") : t("codecUnavailableTag")}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="flex items-start justify-between gap-3 rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3.5">
                  <div className="space-y-1">
                    <Label htmlFor={`${idPrefix}-normalize`} className="text-sm font-medium">
                      {t("normalizeLabel")}
                    </Label>
                    <p className="text-xs text-md-on-surface-variant">{t("normalizeHint")}</p>
                    {normalizePeak && (
                      <div className="pt-2">
                        <Label htmlFor={`${idPrefix}-target-peak`} className="text-xs">
                          {t("targetPeakLabel")}
                        </Label>
                        <Input
                          id={`${idPrefix}-target-peak`}
                          type="number"
                          min={-12}
                          max={-0.1}
                          step={0.1}
                          value={targetPeakDbfs}
                          className="mt-1 h-8 w-36"
                          onChange={(e) => {
                            const val = Number(e.target.value)
                            if (Number.isFinite(val)) {
                              setTargetPeakDbfs(Math.max(-12, Math.min(-0.1, val)))
                              setTrimResult(null)
                            }
                          }}
                        />
                      </div>
                    )}
                  </div>
                  <Switch
                    id={`${idPrefix}-normalize`}
                    checked={normalizePeak}
                    onCheckedChange={(checked) => {
                      setNormalizePeak(checked)
                      setTrimResult(null)
                    }}
                  />
                </div>

                <div className="flex items-start justify-between gap-3 rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3.5">
                  <div className="space-y-1">
                    <Label htmlFor={`${idPrefix}-mono`} className="text-sm font-medium">
                      {t("mixToMonoLabel")}
                    </Label>
                    <p className="text-xs text-md-on-surface-variant">{t("mixToMonoHint")}</p>
                  </div>
                  <Switch
                    id={`${idPrefix}-mono`}
                    checked={mixToMono}
                    onCheckedChange={(checked) => {
                      setMixToMono(checked)
                      setTrimResult(null)
                    }}
                  />
                </div>
              </div>

              <p className="text-xs text-md-on-surface-variant">{t("codecCapabilityHint")}</p>

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  disabled={!decodedAsset || isBusy || !trimRangeValidation}
                  onClick={() => void handleRunTrimExport()}
                >
                  <Scissors className="h-4 w-4" aria-hidden="true" />
                  {t("trimRunBtn")}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Trim Result Output */}
          {trimResult && (
            <Card className="border-md-primary/30 bg-md-surface">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-base">{t("trimOutputTitle")}</CardTitle>
                  <div className="flex flex-wrap items-center gap-2">
                    <DownloadFileButton file={trimResult.file} label={t("trimDownloadBtn")} />
                    <SendToMenu
                      value={trimResult.file}
                      source={t("sendSourceTrim")}
                      filename={trimResult.file.name}
                    />
                  </div>
                </div>
                <p className="font-mono text-xs text-md-on-surface-variant">
                  {t("statOutputSummary")
                    .replace("{format}", formatFormatShort(trimResult.format))
                    .replace("{rate}", formatSampleRate(trimResult.sampleRate))
                    .replace("{channels}", formatChannelLabel(trimResult.numberOfChannels, t))
                    .replace("{peak}", trimResult.metrics.peakDbfs.toFixed(1))}
                </p>
              </CardHeader>
              <CardContent className="space-y-4">
                <AudioPreviewPlayer file={trimResult.file} />
                <SizeComparisonGrid result={trimResult} t={t} />
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* MODE 2: Acoustic Health Inspection & Format Conversion */}
        <TabsContent value="convert" className="space-y-4">
          {decodedAsset && (
            <Card className="border-md-outline-variant bg-md-surface">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-base">{t("healthTitle")}</CardTitle>
                  <Badge
                    variant={decodedAsset.metrics.clippedSamples > 0 ? "destructive" : "secondary"}
                    className="rounded-full"
                  >
                    {decodedAsset.metrics.clippedSamples > 0
                      ? t("clippingWarnBadge")
                          .replace("{count}", String(decodedAsset.metrics.clippedSamples))
                          .replace("{pct}", String(decodedAsset.metrics.clippedPercent))
                      : t("clippingCleanBadge")}
                  </Badge>
                </div>
                <p className="text-xs text-md-on-surface-variant">{t("healthDesc")}</p>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
                    <div className="text-xs text-md-on-surface-variant">{t("metaPeakDbfs")}</div>
                    <div className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                      {decodedAsset.metrics.peakDbfs.toFixed(2)} dBFS
                    </div>
                  </div>
                  <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
                    <div className="text-xs text-md-on-surface-variant">{t("metaRmsDbfs")}</div>
                    <div className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                      {decodedAsset.metrics.rmsDbfs.toFixed(2)} dBFS
                    </div>
                  </div>
                  <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
                    <div className="text-xs text-md-on-surface-variant">{t("metaCrestFactor")}</div>
                    <div className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                      {decodedAsset.metrics.crestFactorDb.toFixed(1)} dB
                    </div>
                  </div>
                  <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
                    <div className="text-xs text-md-on-surface-variant">{t("metaClippedSamples")}</div>
                    <div className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                      {decodedAsset.metrics.clippedSamples}
                    </div>
                  </div>
                  <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
                    <div className="text-xs text-md-on-surface-variant">{t("metaDcOffset")}</div>
                    <div className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                      {decodedAsset.metrics.dcOffset.toFixed(4)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
                    <div className="text-xs text-md-on-surface-variant">{t("metaNyquist")}</div>
                    <div className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                      {formatSampleRate(decodedAsset.metrics.nyquistHz)}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          <Card className="border-md-outline-variant bg-md-surface">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{t("convertSectionTitle")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-convert-format`}>{t("exportFormatLabel")}</Label>
                  <Select
                    value={convertFormat}
                    onValueChange={(val) => {
                      setConvertFormat(val as AudioExportFormat)
                      setConvertResult(null)
                    }}
                  >
                    <SelectTrigger id={`${idPrefix}-convert-format`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {formatOptions.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value} disabled={!opt.supported}>
                          {t(opt.labelKey)} ·{" "}
                          {opt.supported ? t("codecSupportedTag") : t("codecUnavailableTag")}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-sample-rate`}>{t("sampleRateLabel")}</Label>
                  <Select
                    value={String(convertSampleRate)}
                    onValueChange={(val) => {
                      setConvertSampleRate(
                        val === "original" ? "original" : (Number(val) as SampleRateOption),
                      )
                      setConvertResult(null)
                    }}
                  >
                    <SelectTrigger id={`${idPrefix}-sample-rate`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="original">
                        {t("sampleRateOriginal").replace(
                          "{rate}",
                          decodedAsset ? formatSampleRate(decodedAsset.sampleRate) : "—",
                        )}
                      </SelectItem>
                      <SelectItem value="48000">{t("sampleRate48k")}</SelectItem>
                      <SelectItem value="44100">{t("sampleRate44k1")}</SelectItem>
                      <SelectItem value="22050">{t("sampleRate22k05")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-channel-mode`}>{t("channelModeLabel")}</Label>
                  <Select
                    value={convertChannelMode}
                    onValueChange={(val) => {
                      setConvertChannelMode(val as ChannelModeOption)
                      setConvertResult(null)
                    }}
                  >
                    <SelectTrigger id={`${idPrefix}-channel-mode`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="original">{t("channelModeOriginal")}</SelectItem>
                      <SelectItem value="stereo">{t("channelModeStereo")}</SelectItem>
                      <SelectItem value="mono">{t("channelModeMono")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-convert-prefix`}>{t("filePrefixLabel")}</Label>
                  <Input
                    id={`${idPrefix}-convert-prefix`}
                    data-primary-input
                    value={convertFilePrefix}
                    onChange={(e) => {
                      setConvertFilePrefix(e.target.value)
                      setConvertResult(null)
                    }}
                    placeholder={t("filePrefixPlaceholder")}
                  />
                </div>
              </div>

              {isLossyConvert && (
                <div className="max-w-xs space-y-1.5">
                  <Label htmlFor={`${idPrefix}-convert-bitrate`}>{t("bitrateLabel")}</Label>
                  <Select
                    value={String(convertBitrateKbps)}
                    onValueChange={(val) => {
                      setConvertBitrateKbps(Number(val))
                      setConvertResult(null)
                    }}
                  >
                    <SelectTrigger id={`${idPrefix}-convert-bitrate`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[96, 128, 192, 256, 320].map((kbps) => (
                        <SelectItem key={kbps} value={String(kbps)}>
                          {kbps} kbps
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <p className="text-xs text-md-on-surface-variant">{t("codecCapabilityHint")}</p>

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  disabled={!decodedAsset || isBusy}
                  onClick={() => void handleRunConvert()}
                >
                  <Sliders className="h-4 w-4" aria-hidden="true" />
                  {t("convertRunBtn")}
                </Button>
              </div>
            </CardContent>
          </Card>

          {convertResult && (
            <Card className="border-md-primary/30 bg-md-surface">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-base">{t("convertOutputTitle")}</CardTitle>
                  <div className="flex flex-wrap items-center gap-2">
                    <DownloadFileButton file={convertResult.file} label={t("convertDownloadBtn")} />
                    <SendToMenu
                      value={convertResult.file}
                      source={t("sendSourceConvert")}
                      filename={convertResult.file.name}
                    />
                  </div>
                </div>
                <p className="font-mono text-xs text-md-on-surface-variant">
                  {t("statOutputSummary")
                    .replace("{format}", formatFormatShort(convertResult.format))
                    .replace("{rate}", formatSampleRate(convertResult.sampleRate))
                    .replace("{channels}", formatChannelLabel(convertResult.numberOfChannels, t))
                    .replace("{peak}", convertResult.metrics.peakDbfs.toFixed(1))}
                </p>
              </CardHeader>
              <CardContent className="space-y-4">
                <AudioPreviewPlayer file={convertResult.file} />
                <SizeComparisonGrid result={convertResult} t={t} />
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* MODE 3: FFT Spectrogram & Lossless Authenticity */}
        <TabsContent value="spectrogram" className="space-y-4">
          <Card className="border-md-outline-variant bg-md-surface">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Activity className="h-4 w-4 text-md-primary" aria-hidden="true" />
                {t("spectrogramTitle")}
              </CardTitle>
              <p className="text-xs text-md-on-surface-variant">{t("spectrogramDesc")}</p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-fft-size`}>{t("fftSizeLabel")}</Label>
                  <Select
                    value={String(fftSize)}
                    onValueChange={(val) => {
                      setFftSize(Number(val) as FftSizeOption)
                      setSpectrogramResult(null)
                      setSpectrogramPngFile(null)
                    }}
                  >
                    <SelectTrigger id={`${idPrefix}-fft-size`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="1024">{t("fftSize1024")}</SelectItem>
                      <SelectItem value="2048">{t("fftSize2048")}</SelectItem>
                      <SelectItem value="4096">{t("fftSize4096")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-colormap`}>{t("colormapLabel")}</Label>
                  <Select
                    value={colormap}
                    onValueChange={(val) => {
                      setColormap(val as SpectrogramColormap)
                      setSpectrogramPngFile(null)
                    }}
                  >
                    <SelectTrigger id={`${idPrefix}-colormap`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="magma">{t("colormapMagma")}</SelectItem>
                      <SelectItem value="viridis">{t("colormapViridis")}</SelectItem>
                      <SelectItem value="grayscale">{t("colormapGrayscale")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-dynamic-range`}>{t("dynamicRangeLabel")}</Label>
                  <NumberInput
                    id={`${idPrefix}-dynamic-range`}
                    data-primary-input
                    min={AUDIO_STUDIO_LIMITS.minDynamicRangeDb}
                    max={AUDIO_STUDIO_LIMITS.maxDynamicRangeDb}
                    value={dynamicRangeDb}
                    onValueChange={(val) => {
                      setDynamicRangeDb(val)
                      setSpectrogramPngFile(null)
                    }}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  disabled={!decodedAsset || isBusy}
                  onClick={() => void handleRunSpectrogram()}
                >
                  <Activity className="h-4 w-4" aria-hidden="true" />
                  {t("analyzeSpectrogramBtn")}
                </Button>

                {spectrogramResult && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => void handleExportSpectrogramPng()}
                    >
                      <ImageIcon className="h-4 w-4" aria-hidden="true" />
                      {t("exportPngBtn")}
                    </Button>
                    {spectrogramPngFile && (
                      <>
                        <DownloadFileButton
                          file={spectrogramPngFile}
                          label={t("downloadPngBtn")}
                        />
                        <SendToMenu
                          value={spectrogramPngFile}
                          source={t("sendSourceSpectrogram")}
                          filename={spectrogramPngFile.name}
                        />
                      </>
                    )}
                  </>
                )}
              </div>
            </CardContent>
          </Card>

          {spectrogramResult && (
            <>
              {/* Spectrogram Canvas Display */}
              <Card className="border-md-outline-variant bg-md-surface">
                <CardContent className="p-4">
                  <div className="overflow-x-auto rounded-xl border border-md-outline-variant bg-md-surface-container-lowest">
                    <canvas
                      ref={spectrogramCanvasRef}
                      width={1120}
                      height={480}
                      className="block h-auto w-full"
                    />
                  </div>
                </CardContent>
              </Card>

              {/* Lossless Authenticity Report */}
              <Card className="border-md-outline-variant bg-md-surface">
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-base">{t("authReportTitle")}</CardTitle>
                    <Badge variant="outline" className="rounded-full font-mono text-xs">
                      {t(
                        `authConfidence${
                          spectrogramResult.report.confidence[0].toUpperCase() +
                          spectrogramResult.report.confidence.slice(1)
                        }`,
                      )}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div
                    className={`rounded-2xl border p-4 ${verdictToneClass(spectrogramResult.report.verdict)}`}
                  >
                    <div className="text-sm font-semibold">
                      {t(`verdict_${verdictToKeySuffix(spectrogramResult.report.verdict)}`)}
                    </div>
                    <p className="mt-1 text-xs opacity-90">
                      {t(`verdictDesc_${verdictToKeySuffix(spectrogramResult.report.verdict)}`)}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
                      <div className="text-xs text-md-on-surface-variant">
                        {t("authCutoffMetric")}
                      </div>
                      <div className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                        {spectrogramResult.report.estimatedCutoffHz !== null
                          ? `${(spectrogramResult.report.estimatedCutoffHz / 1000).toFixed(1)} kHz`
                          : t("authNoCutoff")}
                      </div>
                    </div>
                    <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
                      <div className="text-xs text-md-on-surface-variant">
                        {t("authMidBandMetric")}
                      </div>
                      <div className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                        {spectrogramResult.report.midBandDb.toFixed(1)} dBFS
                      </div>
                    </div>
                    <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
                      <div className="text-xs text-md-on-surface-variant">
                        {t("authHighBandMetric")}
                      </div>
                      <div className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                        {spectrogramResult.report.highBand16to20Db.toFixed(1)} dBFS
                      </div>
                    </div>
                    <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
                      <div className="text-xs text-md-on-surface-variant">
                        {t("authUltraBandMetric")}
                      </div>
                      <div className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                        {spectrogramResult.report.ultraBand20PlusDb.toFixed(1)} dBFS
                      </div>
                    </div>
                    <div className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3">
                      <div className="text-xs text-md-on-surface-variant">
                        {t("authCliffDropMetric")}
                      </div>
                      <div className="mt-1 font-mono text-sm font-semibold text-md-on-surface">
                        {spectrogramResult.report.cliffDropDb.toFixed(1)} dB
                      </div>
                    </div>
                  </div>

                  <p className="rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3 text-xs leading-relaxed text-md-on-surface-variant">
                    {t("authDisclaimer")}
                  </p>
                </CardContent>
              </Card>
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
