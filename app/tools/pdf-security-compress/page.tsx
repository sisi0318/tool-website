"use client"

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileCheck2,
  FileDown,
  FileKey2,
  FileText,
  KeyRound,
  Loader2,
  Lock,
  LockKeyhole,
  LockOpen,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Wand2,
} from "lucide-react"

import { BusyTabIndicator } from "@/components/tools/busy-tab-indicator"
import { FileDropZone } from "@/components/tools/file-drop-zone"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useObjectUrl } from "@/hooks/use-object-url"
import { usePasteFiles } from "@/hooks/use-paste-files"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import {
  compressPdfLosslessFile,
  compressPdfRasterFile,
  createLockedSamplePdfFile,
  createSampleSecurityPdfFile,
  decryptPdfFile,
  encryptPdfFile,
  inspectPdfSecurityFile,
  normalizePdfSecurityError,
  type CompressPdfLosslessResult,
  type CompressPdfRasterResult,
  type DecryptPdfFileResult,
  type EncryptPdfFileResult,
  type PdfSecurityProgress,
} from "@/lib/pdf-security-compress-client"
import {
  evaluatePasswordStrength,
  generateStrongOwnerPassword,
  PDF_SECURITY_DPI_PRESETS,
  PDF_SECURITY_LIMITS,
  unwrapIncomingPdfFile,
  validatePdfFile,
  validatePdfFileMagic,
  type PdfEncryptionLevel,
  type PdfModifyCapability,
  type PdfModifyPermission,
  type PdfPrintPermission,
  type PdfRasterDpiPreset,
  type PdfSecurityErrorCode,
  type PdfSecurityInspection,
} from "@/lib/pdf-security-compress-tools"
import { zhPdfSecurityCompress } from "@/lib/translations/zh-namespaces/pdfSecurityCompress"

type ToolTabMode = "unlock" | "protect" | "compress"
type CompressSubMode = "lossless" | "raster"
type ActiveTaskKind = "inspect" | "unlock" | "protect" | "compress"

const VALID_TABS = new Set<ToolTabMode>(["unlock", "protect", "compress"])

function formatByteSize(bytes: number): string {
  const abs = Math.abs(bytes)
  const sign = bytes < 0 ? "-" : ""
  if (abs < 1024) return `${sign}${abs} B`
  if (abs < 1024 * 1024) return `${sign}${(abs / 1024).toFixed(1)} KB`
  return `${sign}${(abs / (1024 * 1024)).toFixed(2)} MB`
}

function resolveErrorCopy(
  t: (key: string) => string,
  code: PdfSecurityErrorCode,
): { title: string; description: string } {
  return {
    title: t(`errorTitle_${code}`),
    description: t(`errorDesc_${code}`),
  }
}

function FileDownloadButton({
  file,
  label,
  variant = "default",
}: {
  file: File
  label: string
  variant?: "default" | "outline"
}) {
  const url = useObjectUrl(file)
  if (!url) {
    return (
      <Button type="button" size="sm" variant={variant} disabled>
        <Download className="h-4 w-4" />
        {label}
      </Button>
    )
  }
  return (
    <Button asChild size="sm" variant={variant}>
      <a href={url} download={file.name}>
        <Download className="h-4 w-4" />
        {label}
      </a>
    </Button>
  )
}

function printCapabilityLabel(t: (key: string) => string, value: PdfPrintPermission): string {
  if (value === "full") return t("permPrintFull")
  if (value === "low") return t("permPrintLow")
  return t("permPrintNone")
}

function modifyCapabilityLabel(t: (key: string) => string, value: PdfModifyCapability): string {
  if (value === "all") return t("permModifyAll")
  if (value === "annotate") return t("permModifyAnnotate")
  if (value === "form") return t("permModifyForm")
  if (value === "assembly") return t("permModifyAssembly")
  return t("permModifyNone")
}

function statusBadgeCopy(
  t: (key: string) => string,
  inspection: PdfSecurityInspection,
): { label: string; toneClass: string } {
  if (inspection.status === "unencrypted") {
    return {
      label: t("statusUnencrypted"),
      toneClass: "bg-md-secondary-container text-md-on-secondary-container",
    }
  }
  if (inspection.status === "owner-locked") {
    return {
      label: t("statusOwnerLocked"),
      toneClass: "bg-md-tertiary-container text-md-on-tertiary-container",
    }
  }
  if (inspection.unlockedWithPassword) {
    return {
      label: t("statusUserUnlocked"),
      toneClass: "bg-md-primary-container text-md-on-primary-container",
    }
  }
  return {
    label: t("statusUserLocked"),
    toneClass: "bg-md-error-container text-md-on-error-container",
  }
}

export default function PdfSecurityCompressPage() {
  const t = useTranslations("pdfSecurityCompress", zhPdfSecurityCompress)
  const runtimeParams = useToolRuntimeParams()
  const { toast } = useToast()

  const unlockPwId = useId()
  const protectUserPwId = useId()
  const protectOwnerPwId = useId()
  const protectInputPwId = useId()
  const compressInputPwId = useId()

  // Active tab & deep-link support
  const [activeTab, setActiveTab] = useState<ToolTabMode>("unlock")
  const [compressSubMode, setCompressSubMode] = useState<CompressSubMode>("lossless")

  useEffect(() => {
    const feature = runtimeParams?.feature?.trim().toLowerCase()
    if (feature && VALID_TABS.has(feature as ToolTabMode)) {
      setActiveTab(feature as ToolTabMode)
    }
  }, [runtimeParams?.feature])

  // Source file & inspection state
  const [sourceFile, setSourceFile] = useState<File | null>(null)
  const [inspection, setInspection] = useState<PdfSecurityInspection | null>(null)

  // Task lifecycle & race-guard state
  const [activeTask, setActiveTask] = useState<ActiveTaskKind | null>(null)
  const [progress, setProgress] = useState<PdfSecurityProgress | null>(null)
  const [errorState, setErrorState] = useState<{ code: PdfSecurityErrorCode; detail: string } | null>(
    null,
  )
  const [cancelledNotice, setCancelledNotice] = useState(false)

  const abortControllerRef = useRef<AbortController | null>(null)
  const taskSeqRef = useRef(0)

  // Mode 1: Unlock state
  const [unlockPassword, setUnlockPassword] = useState("")
  const [showUnlockPassword, setShowUnlockPassword] = useState(false)
  const [unlockResult, setUnlockResult] = useState<DecryptPdfFileResult | null>(null)

  // Mode 2: Protect state
  const [protectUserPassword, setProtectUserPassword] = useState("")
  const [protectOwnerPassword, setProtectOwnerPassword] = useState("")
  const [protectInputPassword, setProtectInputPassword] = useState("")
  const [showProtectUserPw, setShowProtectUserPw] = useState(false)
  const [showProtectOwnerPw, setShowProtectOwnerPw] = useState(false)
  const [showProtectInputPw, setShowProtectInputPw] = useState(false)
  const [encryptionLevel, setEncryptionLevel] = useState<PdfEncryptionLevel>("aes-256")
  const [printPermission, setPrintPermission] = useState<PdfPrintPermission>("full")
  const [allowExtract, setAllowExtract] = useState(true)
  const [modifyPermission, setModifyPermission] = useState<PdfModifyPermission>("none")
  const [allowAccessibility, setAllowAccessibility] = useState(true)
  const [protectResult, setProtectResult] = useState<EncryptPdfFileResult | null>(null)

  // Mode 3: Compress state
  const [optObjectStreams, setOptObjectStreams] = useState(true)
  const [optRecompressFlate, setOptRecompressFlate] = useState(true)
  const [optLinearize, setOptLinearize] = useState(false)
  const [optRemoveUnreferenced, setOptRemoveUnreferenced] = useState(true)
  const [optStripMetadata, setOptStripMetadata] = useState(false)
  const [compressInputPassword, setCompressInputPassword] = useState("")
  const [showCompressInputPw, setShowCompressInputPw] = useState(false)
  const [rasterDpi, setRasterDpi] = useState<PdfRasterDpiPreset>(120)
  const [rasterQuality, setRasterQuality] = useState(72)
  const [rasterGrayscale, setRasterGrayscale] = useState(false)
  const [compressResult, setCompressResult] = useState<
    CompressPdfLosslessResult | CompressPdfRasterResult | null
  >(null)

  const wipePasswords = useCallback(() => {
    setUnlockPassword("")
    setShowUnlockPassword(false)
    setProtectUserPassword("")
    setProtectOwnerPassword("")
    setProtectInputPassword("")
    setShowProtectUserPw(false)
    setShowProtectOwnerPw(false)
    setShowProtectInputPw(false)
    setCompressInputPassword("")
    setShowCompressInputPw(false)
  }, [])

  const supersedeActiveTask = useCallback(() => {
    taskSeqRef.current += 1
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
    setActiveTask(null)
    setProgress(null)
  }, [])

  const invalidateAllResults = useCallback(() => {
    setUnlockResult(null)
    setProtectResult(null)
    setCompressResult(null)
  }, [])

  // Cleanup any in-flight Worker & wipe passwords on unmount
  useEffect(() => {
    return () => {
      taskSeqRef.current += 1
      abortControllerRef.current?.abort()
      abortControllerRef.current = null
    }
  }, [])

  const handleCancelCurrentTask = useCallback(() => {
    if (!abortControllerRef.current) return
    abortControllerRef.current.abort()
    abortControllerRef.current = null
    setCancelledNotice(true)
    setErrorState(null)
  }, [])

  const handleClearAll = useCallback(() => {
    supersedeActiveTask()
    setSourceFile(null)
    setInspection(null)
    invalidateAllResults()
    wipePasswords()
    setErrorState(null)
    setCancelledNotice(false)
  }, [invalidateAllResults, supersedeActiveTask, wipePasswords])

  const loadPdfFile = useCallback(
    async (file: File, initialPassword?: string) => {
      // Strictly validate file metadata AND magic header BEFORE touching existing state
      try {
        validatePdfFile(file)
        await validatePdfFileMagic(file)
      } catch (cause) {
        const normalized = normalizePdfSecurityError(cause, "invalidFileType")
        setErrorState({ code: normalized.code, detail: normalized.detail })
        setCancelledNotice(false)
        return
      }

      supersedeActiveTask()
      const seq = ++taskSeqRef.current
      const controller = new AbortController()
      abortControllerRef.current = controller

      setSourceFile(file)
      setInspection(null)
      invalidateAllResults()
      setUnlockPassword(initialPassword ?? "")
      setShowUnlockPassword(false)
      setProtectInputPassword("")
      setShowProtectInputPw(false)
      setCompressInputPassword("")
      setShowCompressInputPw(false)
      setErrorState(null)
      setCancelledNotice(false)
      setActiveTask("inspect")
      setProgress({ stage: "inspecting", current: 0, total: 100 })

      try {
        const result = await inspectPdfSecurityFile(
          file,
          { password: initialPassword },
          {
            signal: controller.signal,
            onProgress: (p) => {
              if (taskSeqRef.current === seq) setProgress(p)
            },
          },
        )
        if (taskSeqRef.current !== seq) return
        setInspection(result)
      } catch (cause) {
        if (taskSeqRef.current !== seq) return
        const normalized = normalizePdfSecurityError(cause, "corruptedPdf")
        if (normalized.code === "cancelled") {
          // Clean half-loaded state on cancel during inspect
          setSourceFile(null)
          setInspection(null)
          setCancelledNotice(true)
        } else {
          setSourceFile(null)
          setInspection(null)
          setErrorState({ code: normalized.code, detail: normalized.detail })
        }
      } finally {
        if (taskSeqRef.current === seq) {
          abortControllerRef.current = null
          setActiveTask(null)
          setProgress(null)
        }
      }
    },
    [invalidateAllResults, supersedeActiveTask],
  )

  // Receive transferred PDF from other tools
  useIncomingInput((transfer) => {
    const incoming = unwrapIncomingPdfFile(transfer.value)
    if (!incoming) {
      setErrorState({ code: "invalidFileType", detail: "" })
      return
    }
    toast({ title: t("incomingLoaded") })
    void loadPdfFile(incoming)
  })

  // Support Ctrl+V file paste
  usePasteFiles((files) => {
    if (files[0]) void loadPdfFile(files[0])
  })

  const handleLoadSample = useCallback(async () => {
    supersedeActiveTask()
    const seq = ++taskSeqRef.current
    const controller = new AbortController()
    abortControllerRef.current = controller

    setErrorState(null)
    setCancelledNotice(false)
    setActiveTask("inspect")
    setProgress({ stage: "inspecting", current: 0, total: 100 })

    try {
      const sample = await createSampleSecurityPdfFile({
        signal: controller.signal,
        onProgress: (p) => {
          if (taskSeqRef.current === seq) setProgress(p)
        },
      })
      if (taskSeqRef.current !== seq) return
      wipePasswords()
      invalidateAllResults()
      setSourceFile(sample.file)
      setInspection(sample.inspection)
    } catch (cause) {
      if (taskSeqRef.current !== seq) return
      const normalized = normalizePdfSecurityError(cause, "workerFailed")
      if (normalized.code === "cancelled") {
        setCancelledNotice(true)
      } else {
        setErrorState({ code: normalized.code, detail: normalized.detail })
      }
    } finally {
      if (taskSeqRef.current === seq) {
        abortControllerRef.current = null
        setActiveTask(null)
        setProgress(null)
      }
    }
  }, [invalidateAllResults, supersedeActiveTask, wipePasswords])

  const handleLoadLockedSample = useCallback(async () => {
    supersedeActiveTask()
    const seq = ++taskSeqRef.current
    const controller = new AbortController()
    abortControllerRef.current = controller

    setErrorState(null)
    setCancelledNotice(false)
    setActiveTask("inspect")
    setProgress({ stage: "inspecting", current: 0, total: 100 })

    try {
      const sample = await createLockedSamplePdfFile("demo123", {
        signal: controller.signal,
        onProgress: (p) => {
          if (taskSeqRef.current === seq) setProgress(p)
        },
      })
      if (taskSeqRef.current !== seq) return
      wipePasswords()
      invalidateAllResults()
      setSourceFile(sample.file)
      setInspection(sample.inspection)
      setUnlockPassword(sample.password)
      setActiveTab("unlock")
    } catch (cause) {
      if (taskSeqRef.current !== seq) return
      const normalized = normalizePdfSecurityError(cause, "workerFailed")
      if (normalized.code === "cancelled") {
        setCancelledNotice(true)
      } else {
        setErrorState({ code: normalized.code, detail: normalized.detail })
      }
    } finally {
      if (taskSeqRef.current === seq) {
        abortControllerRef.current = null
        setActiveTask(null)
        setProgress(null)
      }
    }
  }, [invalidateAllResults, supersedeActiveTask, wipePasswords])

  const handleVerifyLockedInspection = useCallback(async () => {
    if (!sourceFile) return
    if (!unlockPassword) {
      setErrorState({ code: "passwordRequired", detail: "" })
      return
    }
    supersedeActiveTask()
    const seq = ++taskSeqRef.current
    const controller = new AbortController()
    abortControllerRef.current = controller

    setErrorState(null)
    setCancelledNotice(false)
    setActiveTask("inspect")
    setProgress({ stage: "inspecting", current: 0, total: 100 })

    try {
      const detailed = await inspectPdfSecurityFile(
        sourceFile,
        { password: unlockPassword },
        {
          signal: controller.signal,
          onProgress: (p) => {
            if (taskSeqRef.current === seq) setProgress(p)
          },
        },
      )
      if (taskSeqRef.current !== seq) return
      setInspection(detailed)
    } catch (cause) {
      if (taskSeqRef.current !== seq) return
      const normalized = normalizePdfSecurityError(cause, "wrongPassword")
      if (normalized.code === "cancelled") {
        setCancelledNotice(true)
      } else {
        setErrorState({ code: normalized.code, detail: normalized.detail })
      }
    } finally {
      if (taskSeqRef.current === seq) {
        abortControllerRef.current = null
        setActiveTask(null)
        setProgress(null)
      }
    }
  }, [sourceFile, supersedeActiveTask, unlockPassword])

  const handleRunUnlock = useCallback(async () => {
    if (!sourceFile) return
    if (inspection?.requiresOpenPassword && !unlockPassword) {
      setErrorState({ code: "passwordRequired", detail: "" })
      return
    }

    supersedeActiveTask()
    const seq = ++taskSeqRef.current
    const controller = new AbortController()
    abortControllerRef.current = controller

    setErrorState(null)
    setCancelledNotice(false)
    setUnlockResult(null)
    setActiveTask("unlock")
    setProgress({ stage: "decrypting", current: 0, total: 100 })

    try {
      const res = await decryptPdfFile(
        sourceFile,
        {
          password: unlockPassword || undefined,
          beforeInspection: inspection,
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            if (taskSeqRef.current === seq) setProgress(p)
          },
        },
      )
      if (taskSeqRef.current !== seq) return
      setUnlockResult(res)
    } catch (cause) {
      if (taskSeqRef.current !== seq) return
      const normalized = normalizePdfSecurityError(cause, "qpdfFailed")
      if (normalized.code === "cancelled") {
        setCancelledNotice(true)
      } else {
        setErrorState({ code: normalized.code, detail: normalized.detail })
      }
    } finally {
      if (taskSeqRef.current === seq) {
        abortControllerRef.current = null
        setActiveTask(null)
        setProgress(null)
      }
    }
  }, [inspection, sourceFile, supersedeActiveTask, unlockPassword])

  const handleRunProtect = useCallback(async () => {
    if (!sourceFile) return

    supersedeActiveTask()
    const seq = ++taskSeqRef.current
    const controller = new AbortController()
    abortControllerRef.current = controller

    setErrorState(null)
    setCancelledNotice(false)
    setProtectResult(null)
    setActiveTask("protect")
    setProgress({ stage: "encrypting", current: 0, total: 100 })

    try {
      const res = await encryptPdfFile(
        sourceFile,
        {
          userPassword: protectUserPassword,
          ownerPassword: protectOwnerPassword,
          encryptionLevel,
          printPermission,
          allowExtract,
          modifyPermission,
          allowAccessibility,
          inputPassword: protectInputPassword || undefined,
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            if (taskSeqRef.current === seq) setProgress(p)
          },
        },
      )
      if (taskSeqRef.current !== seq) return
      setProtectResult(res)
    } catch (cause) {
      if (taskSeqRef.current !== seq) return
      const normalized = normalizePdfSecurityError(cause, "qpdfFailed")
      if (normalized.code === "cancelled") {
        setCancelledNotice(true)
      } else {
        setErrorState({ code: normalized.code, detail: normalized.detail })
      }
    } finally {
      if (taskSeqRef.current === seq) {
        abortControllerRef.current = null
        setActiveTask(null)
        setProgress(null)
      }
    }
  }, [
    allowAccessibility,
    allowExtract,
    encryptionLevel,
    modifyPermission,
    printPermission,
    protectInputPassword,
    protectOwnerPassword,
    protectUserPassword,
    sourceFile,
    supersedeActiveTask,
  ])

  const handleRunCompress = useCallback(async () => {
    if (!sourceFile) return

    supersedeActiveTask()
    const seq = ++taskSeqRef.current
    const controller = new AbortController()
    abortControllerRef.current = controller

    setErrorState(null)
    setCancelledNotice(false)
    setCompressResult(null)
    setActiveTask("compress")

    try {
      if (compressSubMode === "lossless") {
        setProgress({ stage: "compressing", current: 0, total: 100 })
        const res = await compressPdfLosslessFile(
          sourceFile,
          {
            objectStreams: optObjectStreams,
            recompressFlate: optRecompressFlate,
            linearize: optLinearize,
            removeUnreferenced: optRemoveUnreferenced,
            stripMetadata: optStripMetadata,
            inputPassword: compressInputPassword || undefined,
          },
          {
            signal: controller.signal,
            onProgress: (p) => {
              if (taskSeqRef.current === seq) setProgress(p)
            },
          },
        )
        if (taskSeqRef.current !== seq) return
        setCompressResult(res)
      } else {
        setProgress({ stage: "rendering", current: 0, total: 1 })
        const res = await compressPdfRasterFile(
          sourceFile,
          {
            dpi: rasterDpi,
            jpegQuality: rasterQuality,
            grayscale: rasterGrayscale,
            inputPassword: compressInputPassword || undefined,
          },
          {
            signal: controller.signal,
            onProgress: (p) => {
              if (taskSeqRef.current === seq) setProgress(p)
            },
          },
        )
        if (taskSeqRef.current !== seq) return
        setCompressResult(res)
      }
    } catch (cause) {
      if (taskSeqRef.current !== seq) return
      const normalized = normalizePdfSecurityError(cause, "qpdfFailed")
      if (normalized.code === "cancelled") {
        setCancelledNotice(true)
      } else {
        setErrorState({ code: normalized.code, detail: normalized.detail })
      }
    } finally {
      if (taskSeqRef.current === seq) {
        abortControllerRef.current = null
        setActiveTask(null)
        setProgress(null)
      }
    }
  }, [
    compressInputPassword,
    compressSubMode,
    optLinearize,
    optObjectStreams,
    optRecompressFlate,
    optRemoveUnreferenced,
    optStripMetadata,
    rasterDpi,
    rasterGrayscale,
    rasterQuality,
    sourceFile,
    supersedeActiveTask,
  ])

  const userPwStrength = useMemo(
    () => evaluatePasswordStrength(protectUserPassword),
    [protectUserPassword],
  )
  const ownerPwStrength = useMemo(
    () => evaluatePasswordStrength(protectOwnerPassword),
    [protectOwnerPassword],
  )
  const sameUserAndOwnerPw =
    protectUserPassword.length > 0 && protectUserPassword === protectOwnerPassword

  const isBusy = activeTask !== null
  const progressPercent = useMemo(() => {
    if (!progress || progress.total <= 0) return 0
    return Math.max(0, Math.min(100, Math.round((progress.current / progress.total) * 100)))
  }, [progress])

  const progressCaption = useMemo(() => {
    if (!progress) return ""
    if (progress.stage === "inspecting") return t("healthInspecting")
    if (progress.stage === "decrypting") return t("unlockProcessing")
    if (progress.stage === "encrypting") return t("protectProcessing")
    if (progress.stage === "compressing") return t("compressProcessing")
    if (progress.stage === "rendering") {
      return t("compressRasterPageProgress")
        .replace("{current}", String(progress.current))
        .replace("{total}", String(progress.total))
    }
    return t("compressAssemblingProgress").replace("{pct}", String(progressPercent))
  }, [progress, progressPercent, t])

  const errorCopy = errorState ? resolveErrorCopy(t, errorState.code) : null
  const statusInfo = inspection ? statusBadgeCopy(t, inspection) : null

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-10">
      {/* Header */}
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5" />
            {t("localBadge")}
          </Badge>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-md-on-surface sm:text-3xl">
          {t("title")}
        </h1>
        <p className="max-w-3xl text-sm text-md-on-surface-variant">{t("description")}</p>
      </header>

      {/* File Drop Zone */}
      <Card className="border-md-outline-variant bg-md-surface-container-lowest">
        <CardContent className="pt-6">
          <FileDropZone
            accept=".pdf,application/pdf"
            maxBytes={PDF_SECURITY_LIMITS.maxInputBytes}
            disabled={isBusy}
            title={t("uploadTitle")}
            hint={t("uploadHint")}
            icon={<FileKey2 className="h-6 w-6 text-md-primary" />}
            onFiles={(files) => {
              if (files[0]) void loadPdfFile(files[0])
            }}
          >
            {sourceFile
              ? (browse) => (
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-md-primary-container text-md-on-primary-container">
                        <FileText className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-medium text-md-on-surface">
                          {sourceFile.name}
                        </p>
                        <p className="text-xs text-md-on-surface-variant">
                          {formatByteSize(sourceFile.size)}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isBusy}
                        onClick={browse}
                      >
                        <RefreshCw className="h-4 w-4" />
                        {t("replaceFile")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isBusy}
                        onClick={handleClearAll}
                      >
                        <Trash2 className="h-4 w-4" />
                        {t("clearFile")}
                      </Button>
                    </div>
                  </div>
                )
              : undefined}
          </FileDropZone>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isBusy}
                onClick={() => void handleLoadSample()}
              >
                <Sparkles className="h-4 w-4" />
                {t("loadSample")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isBusy}
                onClick={() => void handleLoadLockedSample()}
              >
                <Lock className="h-4 w-4" />
                {t("loadLockedSample")}
              </Button>
            </div>
            <p className="text-xs text-md-on-surface-variant">{t("passwordClearedHint")}</p>
          </div>
        </CardContent>
      </Card>

      {/* Active Task Progress & Cancel Bar */}
      {isBusy && (
        <div
          role="status"
          aria-live="polite"
          className="space-y-3 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium text-md-on-surface">
              <Loader2 className="h-4 w-4 animate-spin text-md-primary" />
              <span>{progressCaption}</span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleCancelCurrentTask}
            >
              <Square className="h-3.5 w-3.5" />
              {t("cancelTask")}
            </Button>
          </div>
          <Progress value={progressPercent} className="h-2" />
        </div>
      )}

      {/* Error Banner */}
      {errorCopy && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-md-error/40 bg-md-error-container p-4 text-md-on-error-container"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="min-w-0 space-y-1">
            <p className="font-semibold">{errorCopy.title}</p>
            <p className="text-sm opacity-90">{errorCopy.description}</p>
            {errorState?.detail && (
              <p className="break-all font-mono text-xs opacity-80">{errorState.detail}</p>
            )}
          </div>
        </div>
      )}

      {/* Cancelled Notice */}
      {cancelledNotice && !errorCopy && !isBusy && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-2xl border border-md-outline-variant bg-md-surface-container-low px-4 py-3 text-sm text-md-on-surface-variant"
        >
          <ShieldAlert className="h-4 w-4 shrink-0 text-md-tertiary" />
          <span>{t("cancelledNotice")}</span>
        </div>
      )}

      {/* PDF Security Health Check Card */}
      {inspection && statusInfo && (
        <Card className="border-md-outline-variant bg-md-surface-container-lowest">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldCheck className="h-5 w-5 text-md-primary" />
                {t("healthTitle")}
              </CardTitle>
              <Badge className={statusInfo.toneClass}>{statusInfo.label}</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div className="rounded-xl bg-md-surface-container-low p-3">
                <dt className="text-xs text-md-on-surface-variant">{t("fieldAlgorithm")}</dt>
                <dd className="mt-1 font-medium text-md-on-surface">
                  {inspection.encrypted
                    ? inspection.keyBits > 0
                      ? inspection.algorithm
                      : t("algoEncryptedLocked")
                    : t("algoNone")}
                </dd>
              </div>
              <div className="rounded-xl bg-md-surface-container-low p-3">
                <dt className="text-xs text-md-on-surface-variant">{t("fieldPdfVersion")}</dt>
                <dd className="mt-1 font-medium text-md-on-surface">
                  {inspection.pdfVersion ? `PDF ${inspection.pdfVersion}` : t("unknownValue")}
                </dd>
              </div>
              <div className="rounded-xl bg-md-surface-container-low p-3">
                <dt className="text-xs text-md-on-surface-variant">{t("fieldPageCount")}</dt>
                <dd className="mt-1 font-medium text-md-on-surface">
                  {inspection.pageCount !== null
                    ? t("pagesUnit").replace("{count}", String(inspection.pageCount))
                    : t("unknownValue")}
                </dd>
              </div>
              <div className="rounded-xl bg-md-surface-container-low p-3">
                <dt className="text-xs text-md-on-surface-variant">{t("fieldFileSize")}</dt>
                <dd className="mt-1 font-medium text-md-on-surface">
                  {formatByteSize(inspection.fileSize)}
                </dd>
              </div>
            </dl>

            {inspection.permissions ? (
              <div className="space-y-2">
                <p className="text-xs font-medium text-md-on-surface-variant">
                  {t("permMatrixTitle")}
                </p>
                <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2 lg:grid-cols-5">
                  <div className="flex items-center justify-between rounded-xl border border-md-outline-variant bg-md-surface px-3 py-2">
                    <span className="text-md-on-surface-variant">{t("permPrint")}</span>
                    <span className="font-medium text-md-on-surface">
                      {printCapabilityLabel(t, inspection.permissions.print)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-md-outline-variant bg-md-surface px-3 py-2">
                    <span className="text-md-on-surface-variant">{t("permExtract")}</span>
                    <span className="font-medium text-md-on-surface">
                      {inspection.permissions.extract ? t("permAllowed") : t("permDenied")}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-md-outline-variant bg-md-surface px-3 py-2">
                    <span className="text-md-on-surface-variant">{t("permModify")}</span>
                    <span className="font-medium text-md-on-surface">
                      {modifyCapabilityLabel(t, inspection.permissions.modify)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-md-outline-variant bg-md-surface px-3 py-2">
                    <span className="text-md-on-surface-variant">{t("permAnnotate")}</span>
                    <span className="font-medium text-md-on-surface">
                      {inspection.permissions.annotate ? t("permAllowed") : t("permDenied")}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-md-outline-variant bg-md-surface px-3 py-2">
                    <span className="text-md-on-surface-variant">{t("permAccessibility")}</span>
                    <span className="font-medium text-md-on-surface">
                      {inspection.permissions.accessibility ? t("permAllowed") : t("permDenied")}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <p className="rounded-xl bg-md-surface-container-low px-3 py-2.5 text-xs text-md-on-surface-variant">
                {t("permLockedHint")}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* 3 Core Modes Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (VALID_TABS.has(value as ToolTabMode)) {
            setActiveTab(value as ToolTabMode)
            setErrorState(null)
          }
        }}
        className="space-y-4"
      >
        <TabsList className="grid w-full grid-cols-1 gap-1 sm:grid-cols-3">
          <TabsTrigger value="unlock" className="gap-2">
            <LockOpen className="h-4 w-4" />
            <span>{t("tabUnlock")}</span>
            {activeTask === "unlock" && <BusyTabIndicator />}
          </TabsTrigger>
          <TabsTrigger value="protect" className="gap-2">
            <LockKeyhole className="h-4 w-4" />
            <span>{t("tabProtect")}</span>
            {activeTask === "protect" && <BusyTabIndicator />}
          </TabsTrigger>
          <TabsTrigger value="compress" className="gap-2">
            <FileDown className="h-4 w-4" />
            <span>{t("tabCompress")}</span>
            {activeTask === "compress" && <BusyTabIndicator />}
          </TabsTrigger>
        </TabsList>

        {/* MODE 1: UNLOCK / DECRYPT */}
        <TabsContent value="unlock" className="space-y-4">
          <Card className="border-md-outline-variant bg-md-surface-container-lowest">
            <CardHeader>
              <CardTitle className="text-base">{t("unlockHeading")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-xl border border-md-outline-variant bg-md-surface-container-low p-3 text-xs text-md-on-surface-variant">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-md-primary" />
                <p>{t("unlockEthicsNotice")}</p>
              </div>

              {inspection?.status === "owner-locked" && (
                <p className="rounded-xl bg-md-tertiary-container px-3 py-2 text-xs text-md-on-tertiary-container">
                  {t("unlockOwnerOnlyHint")}
                </p>
              )}
              {inspection?.status === "unencrypted" && (
                <p className="rounded-xl bg-md-secondary-container px-3 py-2 text-xs text-md-on-secondary-container">
                  {t("unlockAlreadyOpenHint")}
                </p>
              )}

              <div className="space-y-2">
                <Label htmlFor={unlockPwId}>{t("unlockPasswordLabel")}</Label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Input
                      id={unlockPwId}
                      data-primary-input
                      type={showUnlockPassword ? "text" : "password"}
                      value={unlockPassword}
                      autoComplete="off"
                      placeholder={t("unlockPasswordPlaceholder")}
                      onChange={(e) => {
                        setUnlockPassword(e.target.value)
                        setUnlockResult(null)
                      }}
                      className="pr-10"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={showUnlockPassword ? t("hidePassword") : t("showPassword")}
                      onClick={() => setShowUnlockPassword((prev) => !prev)}
                      className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2"
                    >
                      {showUnlockPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                  {inspection?.requiresOpenPassword && !inspection.permissions && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!sourceFile || isBusy}
                      onClick={() => void handleVerifyLockedInspection()}
                    >
                      <KeyRound className="h-4 w-4" />
                      {t("verifyPasswordBtn")}
                    </Button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  disabled={!sourceFile || isBusy}
                  onClick={() => void handleRunUnlock()}
                >
                  <LockOpen className="h-4 w-4" />
                  {t("unlockButton")}
                </Button>
              </div>
            </CardContent>
          </Card>

          {unlockResult && (
            <Card className="border-md-primary/40 bg-md-surface-container-lowest">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <CheckCircle2 className="h-5 w-5 text-md-primary" />
                    {t("unlockResultTitle")}
                  </CardTitle>
                  <Badge className="bg-md-secondary-container text-md-on-secondary-container">
                    {t("unlockAllOpenBadge")}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                  <div className="rounded-xl bg-md-surface-container-low p-3">
                    <p className="text-xs text-md-on-surface-variant">{t("unlockBeforeLabel")}</p>
                    <p className="mt-1 font-medium text-md-on-surface">
                      {unlockResult.beforeInspection
                        ? statusBadgeCopy(t, unlockResult.beforeInspection).label
                        : t("statusUserLocked")}
                    </p>
                    {unlockResult.beforeInspection && (
                      <p className="mt-0.5 text-xs text-md-on-surface-variant">
                        {formatByteSize(unlockResult.beforeInspection.fileSize)}
                      </p>
                    )}
                  </div>
                  <div className="rounded-xl bg-md-primary-container/40 p-3">
                    <p className="text-xs text-md-on-surface-variant">{t("unlockAfterLabel")}</p>
                    <p className="mt-1 font-medium text-md-on-surface">
                      {statusBadgeCopy(t, unlockResult.afterInspection).label}
                    </p>
                    <p className="mt-0.5 text-xs text-md-on-surface-variant">
                      {formatByteSize(unlockResult.file.size)}{" "}
                      {unlockResult.afterInspection.pageCount !== null
                        ? t("pagesUnit").replace(
                            "{count}",
                            String(unlockResult.afterInspection.pageCount),
                          )
                        : ""}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <FileDownloadButton file={unlockResult.file} label={t("downloadOutput")} />
                  <SendToMenu
                    value={unlockResult.file}
                    source="pdf-security-unlock"
                    filename={unlockResult.file.name}
                  />
                  <span className="text-xs text-md-on-surface-variant">
                    {t("statElapsed").replace("{ms}", String(unlockResult.elapsedMs))}
                  </span>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* MODE 2: PROTECT / ENCRYPT */}
        <TabsContent value="protect" className="space-y-4">
          <Card className="border-md-outline-variant bg-md-surface-container-lowest">
            <CardHeader>
              <CardTitle className="text-base">{t("protectHeading")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              {/* Passwords */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor={protectUserPwId}>{t("protectUserPwLabel")}</Label>
                  <div className="relative">
                    <Input
                      id={protectUserPwId}
                      data-primary-input
                      type={showProtectUserPw ? "text" : "password"}
                      value={protectUserPassword}
                      autoComplete="new-password"
                      placeholder={t("protectUserPwPlaceholder")}
                      onChange={(e) => {
                        setProtectUserPassword(e.target.value)
                        setProtectResult(null)
                      }}
                      className="pr-10"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={showProtectUserPw ? t("hidePassword") : t("showPassword")}
                      onClick={() => setShowProtectUserPw((prev) => !prev)}
                      className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2"
                    >
                      {showProtectUserPw ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                  <div className="flex items-center justify-between text-xs text-md-on-surface-variant">
                    <span>{t("protectUserPwHint")}</span>
                    {protectUserPassword && (
                      <Badge variant="secondary" className="shrink-0">
                        {t("strengthLabel")} {t(`strength_${userPwStrength.level}`)}
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor={protectOwnerPwId}>{t("protectOwnerPwLabel")}</Label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => {
                        setProtectOwnerPassword(generateStrongOwnerPassword(20))
                        setShowProtectOwnerPw(true)
                        setProtectResult(null)
                      }}
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      {t("generateStrongPw")}
                    </Button>
                  </div>
                  <div className="relative">
                    <Input
                      id={protectOwnerPwId}
                      type={showProtectOwnerPw ? "text" : "password"}
                      value={protectOwnerPassword}
                      autoComplete="new-password"
                      placeholder={t("protectOwnerPwPlaceholder")}
                      onChange={(e) => {
                        setProtectOwnerPassword(e.target.value)
                        setProtectResult(null)
                      }}
                      className="pr-10"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={showProtectOwnerPw ? t("hidePassword") : t("showPassword")}
                      onClick={() => setShowProtectOwnerPw((prev) => !prev)}
                      className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2"
                    >
                      {showProtectOwnerPw ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-md-on-surface-variant">
                    <span>{t("protectOwnerPwHint")}</span>
                    {protectOwnerPassword && (
                      <Badge variant="secondary" className="shrink-0">
                        {t("strengthLabel")} {t(`strength_${ownerPwStrength.level}`)}
                      </Badge>
                    )}
                  </div>
                </div>
              </div>

              {sameUserAndOwnerPw && (
                <p className="rounded-xl bg-md-tertiary-container px-3 py-2 text-xs text-md-on-tertiary-container">
                  {t("protectSamePwWarn")}
                </p>
              )}

              {/* Encryption Level */}
              <div className="space-y-2">
                <Label>{t("encryptionLevelLabel")}</Label>
                <SegmentedControl
                  value={encryptionLevel}
                  onValueChange={(value) => {
                    if (value === "aes-256" || value === "aes-128") {
                      setEncryptionLevel(value)
                      setProtectResult(null)
                    }
                  }}
                >
                  <SegmentedControlItem value="aes-256">{t("levelAes256")}</SegmentedControlItem>
                  <SegmentedControlItem value="aes-128">{t("levelAes128")}</SegmentedControlItem>
                </SegmentedControl>
              </div>

              {/* Fine-grained permissions */}
              <div className="space-y-4 rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-4">
                <p className="text-sm font-medium text-md-on-surface">
                  {t("protectPermissionsTitle")}
                </p>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label>{t("protectPrintLabel")}</Label>
                    <SegmentedControl
                      value={printPermission}
                      onValueChange={(value) => {
                        if (value === "full" || value === "low" || value === "none") {
                          setPrintPermission(value)
                          setProtectResult(null)
                        }
                      }}
                    >
                      <SegmentedControlItem value="full">
                        {t("protectPrintFull")}
                      </SegmentedControlItem>
                      <SegmentedControlItem value="low">
                        {t("protectPrintLow")}
                      </SegmentedControlItem>
                      <SegmentedControlItem value="none">
                        {t("protectPrintNone")}
                      </SegmentedControlItem>
                    </SegmentedControl>
                  </div>

                  <div className="space-y-2">
                    <Label>{t("protectModifyLabel")}</Label>
                    <SegmentedControl
                      value={modifyPermission}
                      onValueChange={(value) => {
                        if (
                          value === "all" ||
                          value === "annotate" ||
                          value === "form" ||
                          value === "none"
                        ) {
                          setModifyPermission(value)
                          setProtectResult(null)
                        }
                      }}
                    >
                      <SegmentedControlItem value="all">
                        {t("protectModifyAll")}
                      </SegmentedControlItem>
                      <SegmentedControlItem value="annotate">
                        {t("protectModifyAnnotate")}
                      </SegmentedControlItem>
                      <SegmentedControlItem value="form">
                        {t("protectModifyForm")}
                      </SegmentedControlItem>
                      <SegmentedControlItem value="none">
                        {t("protectModifyNone")}
                      </SegmentedControlItem>
                    </SegmentedControl>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div className="flex items-start justify-between gap-3 rounded-xl bg-md-surface p-3">
                    <div className="space-y-0.5">
                      <Label htmlFor="switch-extract" className="text-sm">
                        {t("protectExtractLabel")}
                      </Label>
                      <p className="text-xs text-md-on-surface-variant">
                        {t("protectExtractHint")}
                      </p>
                    </div>
                    <Switch
                      id="switch-extract"
                      checked={allowExtract}
                      onCheckedChange={(checked) => {
                        setAllowExtract(checked)
                        setProtectResult(null)
                      }}
                    />
                  </div>

                  <div className="flex items-start justify-between gap-3 rounded-xl bg-md-surface p-3">
                    <div className="space-y-0.5">
                      <Label htmlFor="switch-accessibility" className="text-sm">
                        {t("protectAccessibilityLabel")}
                      </Label>
                      <p className="text-xs text-md-on-surface-variant">
                        {t("protectAccessibilityHint")}
                      </p>
                    </div>
                    <Switch
                      id="switch-accessibility"
                      checked={allowAccessibility}
                      onCheckedChange={(checked) => {
                        setAllowAccessibility(checked)
                        setProtectResult(null)
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Optional source open password when re-encrypting an encrypted input */}
              {inspection?.requiresOpenPassword && (
                <div className="space-y-2">
                  <Label htmlFor={protectInputPwId}>{t("protectInputPwLabel")}</Label>
                  <div className="relative">
                    <Input
                      id={protectInputPwId}
                      type={showProtectInputPw ? "text" : "password"}
                      value={protectInputPassword}
                      autoComplete="off"
                      placeholder={t("protectInputPwPlaceholder")}
                      onChange={(e) => {
                        setProtectInputPassword(e.target.value)
                        setProtectResult(null)
                      }}
                      className="pr-10"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={showProtectInputPw ? t("hidePassword") : t("showPassword")}
                      onClick={() => setShowProtectInputPw((prev) => !prev)}
                      className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2"
                    >
                      {showProtectInputPw ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </div>
              )}

              <Button
                type="button"
                disabled={!sourceFile || isBusy}
                onClick={() => void handleRunProtect()}
              >
                <LockKeyhole className="h-4 w-4" />
                {t("protectButton")}
              </Button>
            </CardContent>
          </Card>

          {protectResult && (
            <Card className="border-md-primary/40 bg-md-surface-container-lowest">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <FileCheck2 className="h-5 w-5 text-md-primary" />
                    {t("protectResultTitle")}
                  </CardTitle>
                  <Badge className="bg-md-primary-container text-md-on-primary-container">
                    {protectResult.afterInspection.algorithm}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap gap-2 text-xs">
                  <Badge variant="secondary">
                    {protectResult.hasUserPassword
                      ? t("protectUserPwSet")
                      : t("protectUserPwNone")}
                  </Badge>
                  {protectResult.hasOwnerPassword && (
                    <Badge variant="secondary">{t("protectOwnerPwSet")}</Badge>
                  )}
                  <Badge variant="outline">{formatByteSize(protectResult.outputBytes)}</Badge>
                </div>

                {protectResult.warnings.length > 0 && (
                  <div className="rounded-xl bg-md-surface-container-low p-3 text-xs text-md-on-surface-variant">
                    <p className="font-medium text-md-on-surface">{t("warningsTitle")}</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                      {protectResult.warnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <FileDownloadButton file={protectResult.file} label={t("downloadOutput")} />
                  <SendToMenu
                    value={protectResult.file}
                    source="pdf-security-protect"
                    filename={protectResult.file.name}
                  />
                  <span className="text-xs text-md-on-surface-variant">
                    {t("statElapsed").replace("{ms}", String(protectResult.elapsedMs))}
                  </span>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* MODE 3: COMPRESS */}
        <TabsContent value="compress" className="space-y-4">
          <Card className="border-md-outline-variant bg-md-surface-container-lowest">
            <CardHeader>
              <CardTitle className="text-base">{t("compressHeading")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="space-y-2">
                <Label>{t("compressModeLabel")}</Label>
                <SegmentedControl
                  value={compressSubMode}
                  onValueChange={(value) => {
                    if (value === "lossless" || value === "raster") {
                      setCompressSubMode(value)
                      setCompressResult(null)
                    }
                  }}
                >
                  <SegmentedControlItem value="lossless">
                    {t("compressSubLossless")}
                  </SegmentedControlItem>
                  <SegmentedControlItem value="raster">
                    {t("compressSubRaster")}
                  </SegmentedControlItem>
                </SegmentedControl>
              </div>

              {compressSubMode === "lossless" ? (
                <div className="space-y-4">
                  <div className="space-y-1 rounded-xl bg-md-secondary-container/60 p-3 text-xs text-md-on-secondary-container">
                    <p className="font-semibold">{t("compressLosslessBadge")}</p>
                    <p className="opacity-90">{t("compressLosslessDesc")}</p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="flex items-start justify-between gap-3 rounded-xl border border-md-outline-variant bg-md-surface p-3">
                      <div className="space-y-0.5">
                        <Label htmlFor="switch-obj-streams" className="text-sm">
                          {t("optObjectStreams")}
                        </Label>
                        <p className="text-xs text-md-on-surface-variant">
                          {t("optObjectStreamsHint")}
                        </p>
                      </div>
                      <Switch
                        id="switch-obj-streams"
                        checked={optObjectStreams}
                        onCheckedChange={(checked) => {
                          setOptObjectStreams(checked)
                          setCompressResult(null)
                        }}
                      />
                    </div>

                    <div className="flex items-start justify-between gap-3 rounded-xl border border-md-outline-variant bg-md-surface p-3">
                      <div className="space-y-0.5">
                        <Label htmlFor="switch-recompress-flate" className="text-sm">
                          {t("optRecompressFlate")}
                        </Label>
                        <p className="text-xs text-md-on-surface-variant">
                          {t("optRecompressFlateHint")}
                        </p>
                      </div>
                      <Switch
                        id="switch-recompress-flate"
                        checked={optRecompressFlate}
                        onCheckedChange={(checked) => {
                          setOptRecompressFlate(checked)
                          setCompressResult(null)
                        }}
                      />
                    </div>

                    <div className="flex items-start justify-between gap-3 rounded-xl border border-md-outline-variant bg-md-surface p-3">
                      <div className="space-y-0.5">
                        <Label htmlFor="switch-linearize" className="text-sm">
                          {t("optLinearize")}
                        </Label>
                        <p className="text-xs text-md-on-surface-variant">
                          {t("optLinearizeHint")}
                        </p>
                      </div>
                      <Switch
                        id="switch-linearize"
                        checked={optLinearize}
                        onCheckedChange={(checked) => {
                          setOptLinearize(checked)
                          setCompressResult(null)
                        }}
                      />
                    </div>

                    <div className="flex items-start justify-between gap-3 rounded-xl border border-md-outline-variant bg-md-surface p-3">
                      <div className="space-y-0.5">
                        <Label htmlFor="switch-unreferenced" className="text-sm">
                          {t("optRemoveUnreferenced")}
                        </Label>
                        <p className="text-xs text-md-on-surface-variant">
                          {t("optRemoveUnreferencedHint")}
                        </p>
                      </div>
                      <Switch
                        id="switch-unreferenced"
                        checked={optRemoveUnreferenced}
                        onCheckedChange={(checked) => {
                          setOptRemoveUnreferenced(checked)
                          setCompressResult(null)
                        }}
                      />
                    </div>

                    <div className="flex items-start justify-between gap-3 rounded-xl border border-md-outline-variant bg-md-surface p-3 md:col-span-2">
                      <div className="space-y-0.5">
                        <Label htmlFor="switch-strip-meta" className="text-sm">
                          {t("optStripMetadata")}
                        </Label>
                        <p className="text-xs text-md-on-surface-variant">
                          {t("optStripMetadataHint")}
                        </p>
                      </div>
                      <Switch
                        id="switch-strip-meta"
                        checked={optStripMetadata}
                        onCheckedChange={(checked) => {
                          setOptStripMetadata(checked)
                          setCompressResult(null)
                        }}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-start gap-2.5 rounded-xl bg-md-tertiary-container p-3 text-xs text-md-on-tertiary-container">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <p>{t("compressRasterWarning")}</p>
                  </div>

                  <div className="space-y-2">
                    <Label>{t("rasterDpiLabel")}</Label>
                    <SegmentedControl
                      value={String(rasterDpi)}
                      onValueChange={(value) => {
                        const num = Number(value) as PdfRasterDpiPreset
                        if (PDF_SECURITY_DPI_PRESETS.includes(num)) {
                          setRasterDpi(num)
                          setCompressResult(null)
                        }
                      }}
                    >
                      {PDF_SECURITY_DPI_PRESETS.map((preset) => (
                        <SegmentedControlItem key={preset} value={String(preset)}>
                          {t("rasterDpiOption").replace("{dpi}", String(preset))}
                        </SegmentedControlItem>
                      ))}
                    </SegmentedControl>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-sm">
                      <Label>
                        {t("rasterQualityLabel").replace("{quality}", String(rasterQuality))}
                      </Label>
                    </div>
                    <Slider
                      value={[rasterQuality]}
                      min={PDF_SECURITY_LIMITS.minJpegQuality}
                      max={PDF_SECURITY_LIMITS.maxJpegQuality}
                      step={1}
                      onValueChange={([val]) => {
                        if (typeof val === "number") {
                          setRasterQuality(val)
                          setCompressResult(null)
                        }
                      }}
                    />
                    <p className="text-xs text-md-on-surface-variant">{t("rasterQualityHint")}</p>
                  </div>

                  <div className="flex items-start justify-between gap-3 rounded-xl border border-md-outline-variant bg-md-surface p-3">
                    <div className="space-y-0.5">
                      <Label htmlFor="switch-grayscale" className="text-sm">
                        {t("rasterGrayscaleLabel")}
                      </Label>
                      <p className="text-xs text-md-on-surface-variant">
                        {t("rasterGrayscaleHint")}
                      </p>
                    </div>
                    <Switch
                      id="switch-grayscale"
                      checked={rasterGrayscale}
                      onCheckedChange={(checked) => {
                        setRasterGrayscale(checked)
                        setCompressResult(null)
                      }}
                    />
                  </div>

                  <p className="text-xs text-md-on-surface-variant">{t("rasterLimitsNote")}</p>
                </div>
              )}

              {/* Source open password (also serves as the unique data-primary-input in Compress tab) */}
              <div className="space-y-2">
                <Label htmlFor={compressInputPwId}>{t("compressInputPwLabel")}</Label>
                <div className="relative">
                  <Input
                    id={compressInputPwId}
                    data-primary-input
                    type={showCompressInputPw ? "text" : "password"}
                    value={compressInputPassword}
                    autoComplete="off"
                    placeholder={t("compressInputPwPlaceholder")}
                    onChange={(e) => {
                      setCompressInputPassword(e.target.value)
                      setCompressResult(null)
                    }}
                    className="pr-10"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={showCompressInputPw ? t("hidePassword") : t("showPassword")}
                    onClick={() => setShowCompressInputPw((prev) => !prev)}
                    className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2"
                  >
                    {showCompressInputPw ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </div>

              <Button
                type="button"
                disabled={!sourceFile || isBusy}
                onClick={() => void handleRunCompress()}
              >
                <FileDown className="h-4 w-4" />
                {compressSubMode === "lossless"
                  ? t("compressLosslessBtn")
                  : t("compressRasterBtn")}
              </Button>
            </CardContent>
          </Card>

          {compressResult && (
            <Card className="border-md-primary/40 bg-md-surface-container-lowest">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <CheckCircle2 className="h-5 w-5 text-md-primary" />
                    {t("compressResultTitle")}
                  </CardTitle>
                  <Badge variant="secondary">
                    {compressResult.mode === "lossless"
                      ? t("compressSubLossless")
                      : t("compressSubRaster")}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  <div className="rounded-xl bg-md-surface-container-low p-3">
                    <dt className="text-xs text-md-on-surface-variant">
                      {t("statOriginalSize")}
                    </dt>
                    <dd className="mt-1 font-medium text-md-on-surface">
                      {formatByteSize(compressResult.stats.originalBytes)}
                    </dd>
                  </div>
                  <div className="rounded-xl bg-md-surface-container-low p-3">
                    <dt className="text-xs text-md-on-surface-variant">{t("statOutputSize")}</dt>
                    <dd className="mt-1 font-medium text-md-on-surface">
                      {formatByteSize(compressResult.stats.outputBytes)}
                    </dd>
                  </div>
                  <div className="rounded-xl bg-md-surface-container-low p-3">
                    <dt className="text-xs text-md-on-surface-variant">{t("statSavedBytes")}</dt>
                    <dd className="mt-1 font-medium text-md-on-surface">
                      {formatByteSize(compressResult.stats.savedBytes)}
                    </dd>
                  </div>
                  <div className="rounded-xl bg-md-surface-container-low p-3">
                    <dt className="text-xs text-md-on-surface-variant">
                      {t("statCompressionRatio")}
                    </dt>
                    <dd className="mt-1 font-medium text-md-on-surface">
                      {compressResult.stats.savedPercent > 0
                        ? `-${compressResult.stats.savedPercent}%`
                        : `+${Math.abs(compressResult.stats.savedPercent)}%`}
                    </dd>
                  </div>
                </dl>

                {compressResult.stats.grewLarger && (
                  <div className="flex items-start gap-2.5 rounded-xl bg-md-tertiary-container p-3 text-xs text-md-on-tertiary-container">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <p>
                      {t("statGrewWarning").replace(
                        "{delta}",
                        formatByteSize(Math.abs(compressResult.stats.savedBytes)),
                      )}
                    </p>
                  </div>
                )}

                {compressResult.mode === "raster" && compressResult.downscaledPages > 0 && (
                  <p className="text-xs text-md-on-surface-variant">
                    {t("statDownscaledNote").replace(
                      "{count}",
                      String(compressResult.downscaledPages),
                    )}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <FileDownloadButton file={compressResult.file} label={t("downloadOutput")} />
                  <SendToMenu
                    value={compressResult.file}
                    source="pdf-security-compress"
                    filename={compressResult.file.name}
                  />
                  <span className="text-xs text-md-on-surface-variant">
                    {t("statElapsed").replace("{ms}", String(compressResult.elapsedMs))}
                  </span>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
