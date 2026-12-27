"use client"

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react"
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Fingerprint,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  XCircle,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NumberInput } from "@/components/ui/number-input"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolActivity } from "@/components/tool-activity"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useTranslations } from "@/hooks/use-translations"
import { bytesToBase64, bytesToHex } from "@/lib/binary"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  derivePasswordHashInWorker,
  verifyPasswordHashInWorker,
} from "@/lib/password-hash-client"
import {
  decodeInputBytes,
  generateRandomSaltBytes,
  inspectPasswordHash,
  PASSWORD_HASH_LIMITS,
  PASSWORD_HASH_PRESETS,
  PasswordHashError,
  type BcryptVariant,
  type ByteInputEncoding,
  type DerivePasswordHashResult,
  type ParsedPasswordHash,
  type PasswordHashAlgorithm,
  type PasswordHashErrorCode,
  type PasswordHashPreset,
  type VerifyPasswordHashResult,
} from "@/lib/password-hash-tools"
import { transferText } from "@/lib/tool-transfer"
import { zhPasswordHash } from "@/lib/translations/zh-namespaces/passwordHash"

type AlgorithmFamily = "argon2" | "bcrypt" | "scrypt" | "pbkdf2" | "hkdf"

const SAMPLE_PASSWORD = "CorrectHorseBatteryStaple!42"
const SAMPLE_ARGON2 =
  "$argon2id$v=19$m=19456,t=2,p=1$c2FsdC1kZW1vLTAxMjM0NQ$fOcrZR9nmm9PqpR+3dbz0ScjMbrA3t24mtk/xs47fKY"
const SAMPLE_BCRYPT =
  "$2b$10$a0DqbAziXUztJR.vKhKyLOFrzEtm6Wi6SeZ9sAFwh46tj/NWNdZBm"
const SAMPLE_SCRYPT =
  "$scrypt$ln=14,r=8,p=1$c2FsdC1kZW1vLTAxMjM0NQ$s8gFUQS9kTjfSd2m4Wx5wCMjGZHw2tikTg16pTEnE+I"

const SCRYPT_COST_OPTIONS = [
  { value: 1024, label: "2¹⁰ (1,024)" },
  { value: 2048, label: "2¹¹ (2,048)" },
  { value: 4096, label: "2¹² (4,096)" },
  { value: 8192, label: "2¹³ (8,192)" },
  { value: 16384, label: "2¹⁴ (16,384)" },
  { value: 32768, label: "2¹⁵ (32,768)" },
  { value: 65536, label: "2¹⁶ (65,536)" },
  { value: 131072, label: "2¹⁷ (131,072)" },
] as const

function getFamilyForAlgorithm(algorithm: PasswordHashAlgorithm): AlgorithmFamily {
  if (algorithm === "argon2id" || algorithm === "argon2i" || algorithm === "argon2d") {
    return "argon2"
  }
  if (algorithm === "bcrypt") return "bcrypt"
  if (algorithm === "scrypt") return "scrypt"
  if (algorithm === "pbkdf2-sha256" || algorithm === "pbkdf2-sha512") return "pbkdf2"
  return "hkdf"
}

function formatCostSummary(parsed: ParsedPasswordHash): string {
  const p = parsed.parameters
  switch (parsed.algorithm) {
    case "argon2id":
    case "argon2i":
    case "argon2d": {
      const mib = ((p.memoryKiB ?? 0) / 1024).toFixed(1)
      return `m=${p.memoryKiB} KiB (${mib} MiB), t=${p.iterations}, p=${p.parallelism}, dkLen=${p.hashLength} B`
    }
    case "bcrypt":
      return `cost=${String(p.costFactor ?? 0).padStart(2, "0")} (2^${p.costFactor} = ${(p.rounds ?? 0).toLocaleString()} rounds)`
    case "scrypt": {
      const ln = p.costFactor ? Math.round(Math.log2(p.costFactor)) : 0
      const mib = ((p.memoryKiB ?? 0) / 1024).toFixed(1)
      return `N=${p.costFactor} (2^${ln}), r=${p.blockSize}, p=${p.parallelism}, mem≈${mib} MiB, dkLen=${p.hashLength} B`
    }
    case "pbkdf2-sha256":
    case "pbkdf2-sha512":
      return `iterations=${(p.iterations ?? 0).toLocaleString()}, dkLen=${p.hashLength} B`
    case "hkdf-sha256":
    case "hkdf-sha512": {
      const infoDesc = p.infoUtf8
        ? `info="${p.infoUtf8}"`
        : p.infoHex
          ? `info=0x${p.infoHex}`
          : "info=(empty)"
      return `dkLen=${p.hashLength} B, ${infoDesc}`
    }
  }
}

export function PasswordHashPanel({ embedded = false }: { embedded?: boolean }) {
  const t = useTranslations("passwordHash", zhPasswordHash)
  const runtimeParams = useToolRuntimeParams()
  const isToolActive = useToolActivity()
  const fieldId = useId()

  const [activeTab, setActiveTab] = useState<"generate" | "verify">("generate")

  // 生成与派生状态
  const [family, setFamily] = useState<AlgorithmFamily>("argon2")
  const [argon2Variant, setArgon2Variant] = useState<"argon2id" | "argon2i" | "argon2d">("argon2id")
  const [bcryptVariant, setBcryptVariant] = useState<BcryptVariant>("2b")
  const [pbkdf2Variant, setPbkdf2Variant] = useState<"pbkdf2-sha256" | "pbkdf2-sha512">("pbkdf2-sha256")
  const [hkdfVariant, setHkdfVariant] = useState<"hkdf-sha256" | "hkdf-sha512">("hkdf-sha256")

  const [argon2MemoryKiB, setArgon2MemoryKiB] = useState(19_456)
  const [argon2Iterations, setArgon2Iterations] = useState(2)
  const [argon2Parallelism, setArgon2Parallelism] = useState(1)
  const [argon2HashLength, setArgon2HashLength] = useState(32)

  const [bcryptCost, setBcryptCost] = useState(12)

  const [scryptCostN, setScryptCostN] = useState(65_536)
  const [scryptBlockSize, setScryptBlockSize] = useState(8)
  const [scryptParallelism, setScryptParallelism] = useState(1)
  const [scryptHashLength, setScryptHashLength] = useState(32)

  const [pbkdf2Iterations, setPbkdf2Iterations] = useState(600_000)
  const [pbkdf2HashLength, setPbkdf2HashLength] = useState(32)

  const [hkdfHashLength, setHkdfHashLength] = useState(32)
  const [hkdfInfo, setHkdfInfo] = useState("")

  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [salt, setSalt] = useState("")
  const [saltEncoding, setSaltEncoding] = useState<ByteInputEncoding>("hex")

  const [isGenerating, setIsGenerating] = useState(false)
  const [generateErrorCode, setGenerateErrorCode] = useState<PasswordHashErrorCode | "unknown" | null>(null)
  const [deriveResult, setDeriveResult] = useState<DerivePasswordHashResult | null>(null)
  const [derivedPasswordSnapshot, setDerivedPasswordSnapshot] = useState("")

  // 验密与参数拆解状态
  const [verifyEncoded, setVerifyEncoded] = useState(SAMPLE_ARGON2)
  const [verifyPassword, setVerifyPassword] = useState(SAMPLE_PASSWORD)
  const [showVerifyPassword, setShowVerifyPassword] = useState(false)
  const [isVerifying, setIsVerifying] = useState(false)
  const [verifyErrorCode, setVerifyErrorCode] = useState<PasswordHashErrorCode | "unknown" | null>(null)
  const [verifyResult, setVerifyResult] = useState<VerifyPasswordHashResult | null>(null)

  const [copiedMap, setCopiedMap] = useState<Record<string, boolean>>({})
  const copyTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const deriveAbortRef = useRef<AbortController | null>(null)
  const verifyAbortRef = useRef<AbortController | null>(null)

  const activeAlgorithm: PasswordHashAlgorithm = useMemo(() => {
    switch (family) {
      case "argon2":
        return argon2Variant
      case "bcrypt":
        return "bcrypt"
      case "scrypt":
        return "scrypt"
      case "pbkdf2":
        return pbkdf2Variant
      case "hkdf":
        return hkdfVariant
    }
  }, [argon2Variant, family, hkdfVariant, pbkdf2Variant])

  // 首次挂载默认生成 16 字节密码学随机 Hex 盐（兼容 Argon2 / Bcrypt / Scrypt / PBKDF2 / HKDF 全部算法）
  useEffect(() => {
    setSalt((current) => current || bytesToHex(generateRandomSaltBytes(16)))
  }, [])

  useEffect(() => {
    const timers = copyTimersRef.current
    return () => {
      Object.values(timers).forEach(clearTimeout)
      deriveAbortRef.current?.abort()
      verifyAbortRef.current?.abort()
    }
  }, [])

  const abortAllWorkers = useCallback(() => {
    deriveAbortRef.current?.abort()
    deriveAbortRef.current = null
    verifyAbortRef.current?.abort()
    verifyAbortRef.current = null
    setIsGenerating(false)
    setIsVerifying(false)
  }, [])

  useEffect(() => {
    if (!isToolActive) {
      abortAllWorkers()
    }
  }, [abortAllWorkers, isToolActive])

  const invalidateDeriveOutput = useCallback(() => {
    deriveAbortRef.current?.abort()
    deriveAbortRef.current = null
    setIsGenerating(false)
    setDeriveResult(null)
    setDerivedPasswordSnapshot("")
    setGenerateErrorCode(null)
  }, [])

  // 响应目录搜索 feature 参数跳转（如点击 Bcrypt / Scrypt / PBKDF2 / HKDF / PHC 拆解）
  useEffect(() => {
    const rawFeature = runtimeParams?.feature?.toLowerCase().trim()
    if (!rawFeature) return
    if (rawFeature.includes("verify") || rawFeature.includes("phc") || rawFeature.includes("拆解") || rawFeature.includes("验密")) {
      setActiveTab("verify")
      return
    }
    if (rawFeature.includes("bcrypt")) {
      setActiveTab("generate")
      setFamily("bcrypt")
      invalidateDeriveOutput()
    } else if (rawFeature.includes("scrypt")) {
      setActiveTab("generate")
      setFamily("scrypt")
      invalidateDeriveOutput()
    } else if (rawFeature.includes("pbkdf2")) {
      setActiveTab("generate")
      setFamily("pbkdf2")
      invalidateDeriveOutput()
    } else if (rawFeature.includes("hkdf")) {
      setActiveTab("generate")
      setFamily("hkdf")
      invalidateDeriveOutput()
    } else if (rawFeature.includes("argon2")) {
      setActiveTab("generate")
      setFamily("argon2")
      invalidateDeriveOutput()
    }
  }, [invalidateDeriveOutput, runtimeParams?.feature])

  // 接收跨工具传来的文本：若是 $... 编码哈希串则路由到验密拆解，否则填入待哈希口令
  useIncomingInput((transfer) => {
    const text = transferText(transfer.value)
    if (!text) return
    const trimmed = text.trim()
    if (trimmed.startsWith("$")) {
      setVerifyEncoded(trimmed)
      setVerifyResult(null)
      setVerifyErrorCode(null)
      setActiveTab("verify")
    } else {
      setPassword(text)
      invalidateDeriveOutput()
      setActiveTab("generate")
    }
  })

  const translateErrorCode = useCallback(
    (code: PasswordHashErrorCode | "unknown"): string => {
      switch (code) {
        case "emptyPassword":
          return t("error_emptyPassword")
        case "passwordTooLong":
          return t("error_passwordTooLong")
        case "bcryptPasswordTooLong":
          return t("error_bcryptPasswordTooLong")
        case "bcryptPasswordContainsNull":
          return t("error_bcryptPasswordContainsNull")
        case "invalidEncoding":
          return t("error_invalidEncoding")
        case "invalidSaltLength":
          return t("error_invalidSaltLength")
        case "invalidParameter":
          return t("error_invalidParameter")
        case "memoryLimitExceeded":
          return t("error_memoryLimitExceeded")
        case "unsupportedHashFormat":
          return t("error_unsupportedHashFormat")
        case "unsupportedVersion":
          return t("error_unsupportedVersion")
        case "unsafeVerifyParameters":
          return t("error_unsafeVerifyParameters")
        case "cancelled":
          return t("error_cancelled")
        case "timeout":
          return t("error_timeout")
        case "unknown":
          return t("error_unknown")
      }
    },
    [t],
  )

  const renderPresetLabel = useCallback(
    (preset: PasswordHashPreset): string => {
      switch (preset.labelKey) {
        case "presetArgon2Owasp19m":
          return t("presetArgon2Owasp19m")
        case "presetArgon2Owasp46m":
          return t("presetArgon2Owasp46m")
        case "presetArgon2Owasp12m":
          return t("presetArgon2Owasp12m")
        case "presetArgon2High64m":
          return t("presetArgon2High64m")
        case "presetBcrypt10":
          return t("presetBcrypt10")
        case "presetBcrypt12":
          return t("presetBcrypt12")
        case "presetBcrypt14":
          return t("presetBcrypt14")
        case "presetScrypt16m":
          return t("presetScrypt16m")
        case "presetScrypt64m":
          return t("presetScrypt64m")
        case "presetScrypt128m":
          return t("presetScrypt128m")
        case "presetPbkdf2Sha256Owasp":
          return t("presetPbkdf2Sha256Owasp")
        case "presetPbkdf2Sha256Fips":
          return t("presetPbkdf2Sha256Fips")
        case "presetPbkdf2Sha512Owasp":
          return t("presetPbkdf2Sha512Owasp")
        case "presetPbkdf2Sha512High":
          return t("presetPbkdf2Sha512High")
        case "presetHkdf32":
          return t("presetHkdf32")
        case "presetHkdf16":
          return t("presetHkdf16")
        case "presetHkdf64":
          return t("presetHkdf64")
        default:
          return preset.id
      }
    },
    [t],
  )

  const familyPresets = useMemo(
    () => PASSWORD_HASH_PRESETS.filter((preset) => getFamilyForAlgorithm(preset.algorithm) === family),
    [family],
  )

  const applyPreset = (preset: PasswordHashPreset) => {
    invalidateDeriveOutput()
    if (
      preset.algorithm === "argon2id" ||
      preset.algorithm === "argon2i" ||
      preset.algorithm === "argon2d"
    ) {
      setArgon2Variant(preset.algorithm)
      if (preset.memorySize !== undefined) setArgon2MemoryKiB(preset.memorySize)
      if (preset.iterations !== undefined) setArgon2Iterations(preset.iterations)
      if (preset.parallelism !== undefined) setArgon2Parallelism(preset.parallelism)
      if (preset.hashLength !== undefined) setArgon2HashLength(preset.hashLength)
    } else if (preset.algorithm === "bcrypt") {
      if (preset.bcryptVariant) setBcryptVariant(preset.bcryptVariant)
      if (preset.costFactor !== undefined) setBcryptCost(preset.costFactor)
    } else if (preset.algorithm === "scrypt") {
      if (preset.costFactor !== undefined) setScryptCostN(preset.costFactor)
      if (preset.blockSize !== undefined) setScryptBlockSize(preset.blockSize)
      if (preset.parallelism !== undefined) setScryptParallelism(preset.parallelism)
      if (preset.hashLength !== undefined) setScryptHashLength(preset.hashLength)
    } else if (preset.algorithm === "pbkdf2-sha256" || preset.algorithm === "pbkdf2-sha512") {
      setPbkdf2Variant(preset.algorithm)
      if (preset.iterations !== undefined) setPbkdf2Iterations(preset.iterations)
      if (preset.hashLength !== undefined) setPbkdf2HashLength(preset.hashLength)
    } else if (preset.algorithm === "hkdf-sha256" || preset.algorithm === "hkdf-sha512") {
      setHkdfVariant(preset.algorithm)
      if (preset.hashLength !== undefined) setHkdfHashLength(preset.hashLength)
    }
  }

  const passwordByteLength = useMemo(() => new TextEncoder().encode(password).length, [password])

  const decodedSaltByteLength = useMemo(() => {
    try {
      return decodeInputBytes(salt, saltEncoding).length
    } catch {
      return null
    }
  }, [salt, saltEncoding])

  const scryptEstimatedMiB = useMemo(
    () => (128 * scryptCostN * scryptBlockSize) / (1024 * 1024),
    [scryptBlockSize, scryptCostN],
  )

  const handleGenerateRandomSalt = (byteLength: number) => {
    const bytes = generateRandomSaltBytes(byteLength)
    invalidateDeriveOutput()
    if (saltEncoding === "base64") {
      setSalt(bytesToBase64(bytes))
    } else {
      if (saltEncoding === "utf8") {
        setSaltEncoding("hex")
      }
      setSalt(bytesToHex(bytes))
    }
  }

  const handleCopy = async (key: string, text: string) => {
    if (!text) return
    const ok = await copyTextToClipboard(text)
    if (!ok) return
    setCopiedMap((prev) => ({ ...prev, [key]: true }))
    if (copyTimersRef.current[key]) clearTimeout(copyTimersRef.current[key])
    copyTimersRef.current[key] = setTimeout(() => {
      setCopiedMap((prev) => ({ ...prev, [key]: false }))
    }, 1800)
  }

  const runDerive = async () => {
    deriveAbortRef.current?.abort()
    const controller = new AbortController()
    deriveAbortRef.current = controller

    const requestedPassword = password
    setIsGenerating(true)
    setGenerateErrorCode(null)

    try {
      const result = await derivePasswordHashInWorker(
        {
          algorithm: activeAlgorithm,
          password: requestedPassword,
          salt,
          saltEncoding,
          memorySize: family === "argon2" ? argon2MemoryKiB : undefined,
          iterations:
            family === "argon2"
              ? argon2Iterations
              : family === "pbkdf2"
                ? pbkdf2Iterations
                : undefined,
          parallelism:
            family === "argon2"
              ? argon2Parallelism
              : family === "scrypt"
                ? scryptParallelism
                : undefined,
          costFactor:
            family === "bcrypt"
              ? bcryptCost
              : family === "scrypt"
                ? scryptCostN
                : undefined,
          blockSize: family === "scrypt" ? scryptBlockSize : undefined,
          bcryptVariant: family === "bcrypt" ? bcryptVariant : undefined,
          hashLength:
            family === "argon2"
              ? argon2HashLength
              : family === "scrypt"
                ? scryptHashLength
                : family === "pbkdf2"
                  ? pbkdf2HashLength
                  : family === "hkdf"
                    ? hkdfHashLength
                    : undefined,
          info: family === "hkdf" ? hkdfInfo : undefined,
          infoEncoding: "utf8",
        },
        { signal: controller.signal },
      )
      if (deriveAbortRef.current !== controller) return
      setDeriveResult(result)
      setDerivedPasswordSnapshot(requestedPassword)
    } catch (error) {
      if (error instanceof PasswordHashError) {
        setGenerateErrorCode(error.code)
      } else {
        setGenerateErrorCode("unknown")
      }
    } finally {
      if (deriveAbortRef.current === controller) {
        deriveAbortRef.current = null
        setIsGenerating(false)
      }
    }
  }

  const handleGenerateKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !isGenerating) {
      event.preventDefault()
      void runDerive()
    }
  }

  // 实时拆解待测哈希串
  const inspectionState = useMemo((): {
    parsed: ParsedPasswordHash | null
    errorCode: PasswordHashErrorCode | null
  } => {
    if (!verifyEncoded.trim()) {
      return { parsed: null, errorCode: null }
    }
    try {
      return { parsed: inspectPasswordHash(verifyEncoded), errorCode: null }
    } catch (error) {
      if (error instanceof PasswordHashError) {
        return { parsed: null, errorCode: error.code }
      }
      return { parsed: null, errorCode: "unsupportedHashFormat" }
    }
  }, [verifyEncoded])

  const runVerify = async () => {
    verifyAbortRef.current?.abort()
    const controller = new AbortController()
    verifyAbortRef.current = controller

    setIsVerifying(true)
    setVerifyErrorCode(null)
    setVerifyResult(null)

    try {
      const result = await verifyPasswordHashInWorker(
        {
          encoded: verifyEncoded,
          password: verifyPassword,
        },
        { signal: controller.signal },
      )
      setVerifyResult(result)
    } catch (error) {
      if (error instanceof PasswordHashError) {
        setVerifyErrorCode(error.code)
      } else {
        setVerifyErrorCode("unknown")
      }
    } finally {
      if (verifyAbortRef.current === controller) {
        verifyAbortRef.current = null
        setIsVerifying(false)
      }
    }
  }

  const handleVerifyKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !isVerifying) {
      event.preventDefault()
      void runVerify()
    }
  }

  const handleSendResultToVerify = () => {
    if (!deriveResult) return
    setVerifyEncoded(deriveResult.encoded)
    setVerifyPassword(derivedPasswordSnapshot)
    setVerifyResult(null)
    setVerifyErrorCode(null)
    setActiveTab("verify")
  }

  const timingNote = useMemo(() => {
    if (!deriveResult) return null
    if (deriveResult.algorithm === "hkdf-sha256" || deriveResult.algorithm === "hkdf-sha512") {
      return null
    }
    if (deriveResult.elapsedMs < 50) return t("timingFast")
    if (deriveResult.elapsedMs <= 600) return t("timingBalanced")
    return t("timingHeavy")
  }, [deriveResult, t])

  return (
    <div className={embedded ? "space-y-4" : "mx-auto max-w-7xl px-1 py-2 sm:px-3"}>
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="max-w-3xl text-sm text-[var(--md-sys-color-on-surface-variant)]">
            {t("description")}
          </p>
          <Badge
            variant="secondary"
            className="gap-1.5 rounded-full bg-[var(--md-sys-color-secondary-container)] px-3 py-1 text-xs font-medium text-[var(--md-sys-color-on-secondary-container)]"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {t("localPrivacyBadge")}
          </Badge>
        </div>
      ) : (
        <section className="mb-4 flex flex-wrap items-start justify-between gap-3 sm:mb-6">
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] sm:h-12 sm:w-12">
              <Fingerprint className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <h1 className="text-xl font-bold tracking-tight text-[var(--md-sys-color-on-surface)] sm:text-3xl">
                {t("title")}
              </h1>
              <p className="mt-1 text-sm leading-6 text-[var(--md-sys-color-on-surface-variant)] sm:text-base">
                {t("description")}
              </p>
            </div>
          </div>

          <Badge
            variant="secondary"
            className="gap-1.5 rounded-full bg-[var(--md-sys-color-secondary-container)] px-3 py-1 text-xs font-medium text-[var(--md-sys-color-on-secondary-container)]"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {t("localPrivacyBadge")}
          </Badge>
        </section>
      )}

      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as "generate" | "verify")}
        className="space-y-4"
      >
        <TabsList className="grid w-full max-w-md grid-cols-2">
          <TabsTrigger value="generate">{t("tabGenerate")}</TabsTrigger>
          <TabsTrigger value="verify">{t("tabVerify")}</TabsTrigger>
        </TabsList>

        {/* Tab 1: 哈希生成与密钥派生 */}
        <TabsContent value="generate" className="mt-0">
          <div
            onKeyDown={handleGenerateKeyDown}
            className="grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,0.98fr)_minmax(0,1.02fr)]"
          >
            <div className="space-y-4 sm:space-y-5">
              {/* 算法与成本参数卡片 */}
              <Card className="rounded-[var(--md-sys-shape-corner-extra-large)] border-[var(--md-sys-color-outline-variant)]">
                <CardHeader className="p-4 sm:p-6">
                  <CardTitle className="text-base sm:text-lg">{t("parametersTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                  <div className="space-y-2">
                    <Label>{t("algorithmFamily")}</Label>
                    <SegmentedControl
                      value={family}
                      onValueChange={(next) => {
                        setFamily(next as AlgorithmFamily)
                        invalidateDeriveOutput()
                      }}
                      className="grid w-full grid-cols-5"
                    >
                      <SegmentedControlItem value="argon2">{t("familyArgon2")}</SegmentedControlItem>
                      <SegmentedControlItem value="bcrypt">{t("familyBcrypt")}</SegmentedControlItem>
                      <SegmentedControlItem value="scrypt">{t("familyScrypt")}</SegmentedControlItem>
                      <SegmentedControlItem value="pbkdf2">{t("familyPbkdf2")}</SegmentedControlItem>
                      <SegmentedControlItem value="hkdf">{t("familyHkdf")}</SegmentedControlItem>
                    </SegmentedControl>
                  </div>

                  {/* 变体选择 */}
                  {family === "argon2" && (
                    <div className="space-y-2">
                      <Label>{t("variantLabel")}</Label>
                      <SegmentedControl
                        value={argon2Variant}
                        onValueChange={(next) => {
                          setArgon2Variant(next as "argon2id" | "argon2i" | "argon2d")
                          invalidateDeriveOutput()
                        }}
                        className="grid w-full grid-cols-3"
                      >
                        <SegmentedControlItem value="argon2id">Argon2id</SegmentedControlItem>
                        <SegmentedControlItem value="argon2i">Argon2i</SegmentedControlItem>
                        <SegmentedControlItem value="argon2d">Argon2d</SegmentedControlItem>
                      </SegmentedControl>
                    </div>
                  )}

                  {family === "bcrypt" && (
                    <div className="space-y-2">
                      <Label>{t("variantLabel")}</Label>
                      <SegmentedControl
                        value={bcryptVariant}
                        onValueChange={(next) => {
                          setBcryptVariant(next as BcryptVariant)
                          invalidateDeriveOutput()
                        }}
                        className="grid w-full grid-cols-2"
                      >
                        <SegmentedControlItem value="2b">$2b$ (RFC / Modern)</SegmentedControlItem>
                        <SegmentedControlItem value="2a">$2a$ (OpenBSD)</SegmentedControlItem>
                      </SegmentedControl>
                    </div>
                  )}

                  {family === "pbkdf2" && (
                    <div className="space-y-2">
                      <Label>{t("variantLabel")}</Label>
                      <SegmentedControl
                        value={pbkdf2Variant}
                        onValueChange={(next) => {
                          setPbkdf2Variant(next as "pbkdf2-sha256" | "pbkdf2-sha512")
                          invalidateDeriveOutput()
                        }}
                        className="grid w-full grid-cols-2"
                      >
                        <SegmentedControlItem value="pbkdf2-sha256">HMAC-SHA256</SegmentedControlItem>
                        <SegmentedControlItem value="pbkdf2-sha512">HMAC-SHA512</SegmentedControlItem>
                      </SegmentedControl>
                    </div>
                  )}

                  {family === "hkdf" && (
                    <div className="space-y-2">
                      <Label>{t("variantLabel")}</Label>
                      <SegmentedControl
                        value={hkdfVariant}
                        onValueChange={(next) => {
                          setHkdfVariant(next as "hkdf-sha256" | "hkdf-sha512")
                          invalidateDeriveOutput()
                        }}
                        className="grid w-full grid-cols-2"
                      >
                        <SegmentedControlItem value="hkdf-sha256">HKDF-SHA256</SegmentedControlItem>
                        <SegmentedControlItem value="hkdf-sha512">HKDF-SHA512</SegmentedControlItem>
                      </SegmentedControl>
                    </div>
                  )}

                  {/* OWASP 推荐预设 */}
                  <div className="space-y-2">
                    <Label>{t("presetsLabel")}</Label>
                    <div className="flex flex-wrap gap-2">
                      {familyPresets.map((preset) => (
                        <Button
                          key={preset.id}
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => applyPreset(preset)}
                          className="h-auto min-h-8 whitespace-normal py-1.5 text-left text-xs"
                        >
                          {renderPresetLabel(preset)}
                        </Button>
                      ))}
                    </div>
                  </div>

                  {/* HKDF 快速密钥扩展提示 */}
                  {family === "hkdf" && (
                    <div
                      role="note"
                      className="flex items-start gap-2.5 rounded-2xl bg-[var(--md-sys-color-warning-container)] p-3 text-xs leading-5 text-[var(--md-sys-color-on-warning-container)]"
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{t("hkdfSecurityNotice")}</span>
                    </div>
                  )}

                  {/* 各算法细分参数 */}
                  {family === "argon2" && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5 sm:col-span-2">
                        <Label htmlFor={`${fieldId}-argon2-m`}>{t("memoryKiB")}</Label>
                        <NumberInput
                          id={`${fieldId}-argon2-m`}
                          value={argon2MemoryKiB}
                          min={PASSWORD_HASH_LIMITS.argon2MinMemoryKiB}
                          max={PASSWORD_HASH_LIMITS.argon2MaxMemoryKiB}
                          onValueChange={(next) => {
                            setArgon2MemoryKiB(next)
                            invalidateDeriveOutput()
                          }}
                        />
                        <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {t("memoryHint").replace("{mib}", (argon2MemoryKiB / 1024).toFixed(1))}
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor={`${fieldId}-argon2-t`}>{t("iterations")}</Label>
                        <NumberInput
                          id={`${fieldId}-argon2-t`}
                          value={argon2Iterations}
                          min={PASSWORD_HASH_LIMITS.argon2MinIterations}
                          max={PASSWORD_HASH_LIMITS.argon2MaxIterations}
                          onValueChange={(next) => {
                            setArgon2Iterations(next)
                            invalidateDeriveOutput()
                          }}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor={`${fieldId}-argon2-p`}>{t("parallelism")}</Label>
                        <NumberInput
                          id={`${fieldId}-argon2-p`}
                          value={argon2Parallelism}
                          min={PASSWORD_HASH_LIMITS.argon2MinParallelism}
                          max={PASSWORD_HASH_LIMITS.argon2MaxParallelism}
                          onValueChange={(next) => {
                            setArgon2Parallelism(next)
                            invalidateDeriveOutput()
                          }}
                        />
                      </div>

                      <div className="space-y-1.5 sm:col-span-2">
                        <Label htmlFor={`${fieldId}-argon2-len`}>{t("hashLength")}</Label>
                        <NumberInput
                          id={`${fieldId}-argon2-len`}
                          value={argon2HashLength}
                          min={PASSWORD_HASH_LIMITS.argon2MinHashBytes}
                          max={PASSWORD_HASH_LIMITS.argon2MaxHashBytes}
                          onValueChange={(next) => {
                            setArgon2HashLength(next)
                            invalidateDeriveOutput()
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {family === "bcrypt" && (
                    <div className="space-y-1.5">
                      <Label htmlFor={`${fieldId}-bcrypt-cost`}>{t("bcryptCost")}</Label>
                      <NumberInput
                        id={`${fieldId}-bcrypt-cost`}
                        value={bcryptCost}
                        min={PASSWORD_HASH_LIMITS.bcryptMinCost}
                        max={PASSWORD_HASH_LIMITS.bcryptMaxCost}
                        onValueChange={(next) => {
                          setBcryptCost(next)
                          invalidateDeriveOutput()
                        }}
                      />
                      <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("bcryptRoundsHint")
                          .replace("{cost}", String(bcryptCost))
                          .replace("{rounds}", (2 ** bcryptCost).toLocaleString())}
                      </p>
                    </div>
                  )}

                  {family === "scrypt" && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5 sm:col-span-2">
                        <Label htmlFor={`${fieldId}-scrypt-n`}>{t("scryptCostN")}</Label>
                        <Select
                          value={String(scryptCostN)}
                          onValueChange={(val) => {
                            setScryptCostN(Number(val))
                            invalidateDeriveOutput()
                          }}
                        >
                          <SelectTrigger id={`${fieldId}-scrypt-n`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {SCRYPT_COST_OPTIONS.map((opt) => (
                              <SelectItem key={opt.value} value={String(opt.value)}>
                                {opt.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <p
                          className={
                            scryptEstimatedMiB > 256
                              ? "text-xs font-medium text-[var(--md-sys-color-error)]"
                              : "text-xs text-[var(--md-sys-color-on-surface-variant)]"
                          }
                        >
                          {t("scryptMemoryHint").replace("{mib}", scryptEstimatedMiB.toFixed(2))}
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor={`${fieldId}-scrypt-r`}>{t("scryptBlockSize")}</Label>
                        <NumberInput
                          id={`${fieldId}-scrypt-r`}
                          value={scryptBlockSize}
                          min={PASSWORD_HASH_LIMITS.scryptMinBlockSize}
                          max={PASSWORD_HASH_LIMITS.scryptMaxBlockSize}
                          onValueChange={(next) => {
                            setScryptBlockSize(next)
                            invalidateDeriveOutput()
                          }}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor={`${fieldId}-scrypt-p`}>{t("parallelism")}</Label>
                        <NumberInput
                          id={`${fieldId}-scrypt-p`}
                          value={scryptParallelism}
                          min={PASSWORD_HASH_LIMITS.scryptMinParallelism}
                          max={PASSWORD_HASH_LIMITS.scryptMaxParallelism}
                          onValueChange={(next) => {
                            setScryptParallelism(next)
                            invalidateDeriveOutput()
                          }}
                        />
                      </div>

                      <div className="space-y-1.5 sm:col-span-2">
                        <Label htmlFor={`${fieldId}-scrypt-len`}>{t("hashLength")}</Label>
                        <NumberInput
                          id={`${fieldId}-scrypt-len`}
                          value={scryptHashLength}
                          min={PASSWORD_HASH_LIMITS.scryptMinHashBytes}
                          max={PASSWORD_HASH_LIMITS.scryptMaxHashBytes}
                          onValueChange={(next) => {
                            setScryptHashLength(next)
                            invalidateDeriveOutput()
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {family === "pbkdf2" && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor={`${fieldId}-pbkdf2-iter`}>{t("pbkdf2Iterations")}</Label>
                        <NumberInput
                          id={`${fieldId}-pbkdf2-iter`}
                          value={pbkdf2Iterations}
                          min={PASSWORD_HASH_LIMITS.pbkdf2MinIterations}
                          max={PASSWORD_HASH_LIMITS.pbkdf2MaxIterations}
                          onValueChange={(next) => {
                            setPbkdf2Iterations(next)
                            invalidateDeriveOutput()
                          }}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor={`${fieldId}-pbkdf2-len`}>{t("hashLength")}</Label>
                        <NumberInput
                          id={`${fieldId}-pbkdf2-len`}
                          value={pbkdf2HashLength}
                          min={PASSWORD_HASH_LIMITS.pbkdf2MinHashBytes}
                          max={PASSWORD_HASH_LIMITS.pbkdf2MaxHashBytes}
                          onValueChange={(next) => {
                            setPbkdf2HashLength(next)
                            invalidateDeriveOutput()
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {family === "hkdf" && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor={`${fieldId}-hkdf-len`}>{t("hashLength")}</Label>
                        <NumberInput
                          id={`${fieldId}-hkdf-len`}
                          value={hkdfHashLength}
                          min={PASSWORD_HASH_LIMITS.hkdfMinHashBytes}
                          max={PASSWORD_HASH_LIMITS.hkdfMaxHashBytes}
                          onValueChange={(next) => {
                            setHkdfHashLength(next)
                            invalidateDeriveOutput()
                          }}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor={`${fieldId}-hkdf-info`}>{t("hkdfInfo")}</Label>
                        <Input
                          id={`${fieldId}-hkdf-info`}
                          value={hkdfInfo}
                          onChange={(event) => {
                            setHkdfInfo(event.target.value)
                            invalidateDeriveOutput()
                          }}
                          placeholder={t("hkdfInfoPlaceholder")}
                        />
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* 口令与盐值输入卡片 */}
              <Card className="rounded-[var(--md-sys-shape-corner-extra-large)] border-[var(--md-sys-color-outline-variant)]">
                <CardHeader className="p-4 sm:p-6">
                  <CardTitle className="text-base sm:text-lg">{t("passwordSection")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label htmlFor={`${fieldId}-password`}>
                        {family === "hkdf" ? t("ikmLabel") : t("passwordLabel")}
                      </Label>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          onClick={() => {
                            setPassword(SAMPLE_PASSWORD)
                            invalidateDeriveOutput()
                          }}
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          {t("fillSample")}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          disabled={!password}
                          onClick={() => {
                            setPassword("")
                            invalidateDeriveOutput()
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {t("clear")}
                        </Button>
                      </div>
                    </div>

                    <div className="relative">
                      <Input
                        id={`${fieldId}-password`}
                        data-primary-input
                        type={showPassword ? "text" : "password"}
                        value={password}
                        onChange={(event) => {
                          setPassword(event.target.value)
                          invalidateDeriveOutput()
                        }}
                        placeholder={
                          family === "hkdf" ? t("ikmPlaceholder") : t("passwordPlaceholder")
                        }
                        className="pr-10 font-mono"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? t("hidePassword") : t("showPassword")}
                        title={showPassword ? t("hidePassword") : t("showPassword")}
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </Button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-[var(--md-sys-color-on-surface-variant)]">
                        {t("byteCount").replace("{bytes}", String(passwordByteLength))}
                      </span>
                      {family === "bcrypt" &&
                        passwordByteLength > PASSWORD_HASH_LIMITS.bcryptMaxPasswordBytes && (
                          <span className="font-medium text-[var(--md-sys-color-error)]">
                            {t("bcryptByteLimitWarn").replace("{bytes}", String(passwordByteLength))}
                          </span>
                        )}
                    </div>
                  </div>

                  {/* 盐值配置 */}
                  <div className="space-y-2 border-t border-[var(--md-sys-color-outline-variant)] pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label htmlFor={`${fieldId}-salt`}>{t("saltSection")}</Label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 gap-1 px-2.5 text-xs"
                          onClick={() => handleGenerateRandomSalt(16)}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          {t("randomSalt16")}
                        </Button>
                        {family !== "bcrypt" && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 gap-1 px-2.5 text-xs"
                            onClick={() => handleGenerateRandomSalt(32)}
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            {t("randomSalt32")}
                          </Button>
                        )}
                      </div>
                    </div>

                    <SegmentedControl
                      value={saltEncoding}
                      onValueChange={(next) => {
                        setSaltEncoding(next as ByteInputEncoding)
                        invalidateDeriveOutput()
                      }}
                      className="grid w-full grid-cols-3"
                      aria-label={t("saltEncoding")}
                    >
                      <SegmentedControlItem value="hex">{t("encodingHex")}</SegmentedControlItem>
                      <SegmentedControlItem value="utf8">{t("encodingUtf8")}</SegmentedControlItem>
                      <SegmentedControlItem value="base64">{t("encodingBase64")}</SegmentedControlItem>
                    </SegmentedControl>

                    <Input
                      id={`${fieldId}-salt`}
                      value={salt}
                      onChange={(event) => {
                        setSalt(event.target.value)
                        invalidateDeriveOutput()
                      }}
                      placeholder={t("saltPlaceholder")}
                      className="font-mono text-sm"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span
                        className={
                          decodedSaltByteLength === null
                            ? "font-medium text-[var(--md-sys-color-error)]"
                            : "text-[var(--md-sys-color-on-surface-variant)]"
                        }
                      >
                        {decodedSaltByteLength === null
                          ? t("saltInvalidEncoding")
                          : t("saltDecodedBytes").replace("{bytes}", String(decodedSaltByteLength))}
                      </span>
                      <span className="text-[var(--md-sys-color-on-surface-variant)]">
                        {family === "bcrypt"
                          ? t("bcryptSaltHint")
                          : family === "argon2"
                            ? t("argon2SaltHint")
                            : family === "hkdf"
                              ? t("hkdfSaltHint")
                              : ""}
                      </span>
                    </div>
                  </div>

                  {/* 执行与取消按钮 */}
                  <div className="flex flex-wrap items-center gap-2.5 pt-2">
                    <Button
                      type="button"
                      onClick={() => void runDerive()}
                      disabled={isGenerating}
                      className="min-h-11 flex-1 gap-2"
                    >
                      {isGenerating ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          {t("generating")}
                        </>
                      ) : (
                        <>
                          <Play className="h-4 w-4" />
                          {t("generateAction")}
                        </>
                      )}
                    </Button>

                    {isGenerating && (
                      <Button
                        type="button"
                        variant="destructive"
                        onClick={abortAllWorkers}
                        className="min-h-11 gap-1.5"
                      >
                        <Square className="h-4 w-4" />
                        {t("cancel")}
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* 右侧：输出结果与耗时基线 */}
            <Card className="rounded-[var(--md-sys-shape-corner-extra-large)] border-[var(--md-sys-color-outline-variant)]">
              <CardHeader className="p-4 sm:p-6">
                <CardTitle className="text-base sm:text-lg">{t("outputTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                {generateErrorCode && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-2xl bg-[var(--md-sys-color-error-container)] p-3.5 text-sm text-[var(--md-sys-color-on-error-container)]"
                  >
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{translateErrorCode(generateErrorCode)}</span>
                  </div>
                )}

                {!deriveResult ? (
                  <div className="flex min-h-72 flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                    <Fingerprint className="mb-3 h-8 w-8 opacity-50" />
                    <p>{t("outputEmpty")}</p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* 本地耗时与资源指标横幅 */}
                    <div className="rounded-2xl bg-[var(--md-sys-color-surface-container)] p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Clock className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                          <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                            {t("elapsedLabel")}
                          </span>
                          <span className="rounded-full bg-[var(--md-sys-color-primary-container)] px-2.5 py-0.5 font-mono text-xs font-semibold text-[var(--md-sys-color-on-primary-container)]">
                            {t("elapsedMs").replace("{ms}", String(deriveResult.elapsedMs))}
                          </span>
                        </div>

                        {deriveResult.memoryKiB !== undefined && (
                          <span className="rounded-full bg-[var(--md-sys-color-tertiary-container)] px-2.5 py-0.5 font-mono text-xs font-medium text-[var(--md-sys-color-on-tertiary-container)]">
                            {t("memoryBadge").replace(
                              "{mib}",
                              (deriveResult.memoryKiB / 1024).toFixed(1),
                            )}
                          </span>
                        )}
                      </div>

                      {timingNote && (
                        <p className="mt-2 text-xs leading-5 text-[var(--md-sys-color-on-surface-variant)]">
                          {timingNote}
                        </p>
                      )}
                    </div>

                    {/* 标准编码串（PHC / MCF） */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label htmlFor={`${fieldId}-encoded-out`}>{t("encodedHashLabel")}</Label>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-8 gap-1.5 text-xs"
                            onClick={handleSendResultToVerify}
                          >
                            <ArrowRightLeft className="h-3.5 w-3.5" />
                            {t("sendToVerify")}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-8 gap-1.5 text-xs"
                            onClick={() => void handleCopy("encoded", deriveResult.encoded)}
                          >
                            {copiedMap.encoded ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedMap.encoded ? t("copied") : t("copy")}
                          </Button>
                          <SendToMenu
                            value={deriveResult.encoded}
                            source={`${t("title")} · ${t("encodedHashLabel")}`}
                            compact
                          />
                        </div>
                      </div>
                      <Textarea
                        id={`${fieldId}-encoded-out`}
                        readOnly
                        value={deriveResult.encoded}
                        rows={3}
                        className="resize-none bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs sm:text-sm"
                      />
                    </div>

                    {/* 原始派生密钥 Hex */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor={`${fieldId}-dk-hex`}>{t("derivedKeyHexLabel")}</Label>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() => void handleCopy("dkHex", deriveResult.derivedKeyHex)}
                          >
                            {copiedMap.dkHex ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedMap.dkHex ? t("copied") : t("copy")}
                          </Button>
                          <SendToMenu
                            value={deriveResult.derivedKeyHex}
                            source={`${t("title")} · ${t("derivedKeyHexLabel")}`}
                            compact
                          />
                        </div>
                      </div>
                      <Input
                        id={`${fieldId}-dk-hex`}
                        readOnly
                        value={deriveResult.derivedKeyHex}
                        className="bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs sm:text-sm"
                      />
                    </div>

                    {/* 原始派生密钥 Base64 */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor={`${fieldId}-dk-b64`}>{t("derivedKeyBase64Label")}</Label>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() => void handleCopy("dkB64", deriveResult.derivedKeyBase64)}
                          >
                            {copiedMap.dkB64 ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedMap.dkB64 ? t("copied") : t("copy")}
                          </Button>
                          <SendToMenu
                            value={deriveResult.derivedKeyBase64}
                            source={`${t("title")} · ${t("derivedKeyBase64Label")}`}
                            compact
                          />
                        </div>
                      </div>
                      <Input
                        id={`${fieldId}-dk-b64`}
                        readOnly
                        value={deriveResult.derivedKeyBase64}
                        className="bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs sm:text-sm"
                      />
                    </div>

                    {/* 实际使用盐值 Hex */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor={`${fieldId}-salt-hex`}>
                          {t("usedSaltHexLabel").replace(
                            "{bytes}",
                            String(deriveResult.saltBytesLength),
                          )}
                        </Label>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          onClick={() => void handleCopy("saltHex", deriveResult.saltHex)}
                        >
                          {copiedMap.saltHex ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          {copiedMap.saltHex ? t("copied") : t("copy")}
                        </Button>
                      </div>
                      <Input
                        id={`${fieldId}-salt-hex`}
                        readOnly
                        value={deriveResult.saltHex}
                        className="bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs sm:text-sm"
                      />
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* Tab 2: 口令验密与参数拆解 */}
        <TabsContent value="verify" className="mt-0">
          <div
            onKeyDown={handleVerifyKeyDown}
            className="grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]"
          >
            <div className="space-y-4 sm:space-y-5">
              {/* 待测哈希串输入 */}
              <Card className="rounded-[var(--md-sys-shape-corner-extra-large)] border-[var(--md-sys-color-outline-variant)]">
                <CardHeader className="p-4 sm:p-6">
                  <CardTitle className="text-base sm:text-lg">{t("verifyHashTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => {
                        setVerifyEncoded(SAMPLE_ARGON2)
                        setVerifyPassword(SAMPLE_PASSWORD)
                        setVerifyResult(null)
                        setVerifyErrorCode(null)
                      }}
                    >
                      {t("sampleArgon2")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => {
                        setVerifyEncoded(SAMPLE_BCRYPT)
                        setVerifyPassword(SAMPLE_PASSWORD)
                        setVerifyResult(null)
                        setVerifyErrorCode(null)
                      }}
                    >
                      {t("sampleBcrypt")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => {
                        setVerifyEncoded(SAMPLE_SCRYPT)
                        setVerifyPassword(SAMPLE_PASSWORD)
                        setVerifyResult(null)
                        setVerifyErrorCode(null)
                      }}
                    >
                      {t("sampleScrypt")}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="ml-auto h-8 gap-1 text-xs"
                      disabled={!verifyEncoded}
                      onClick={() => {
                        setVerifyEncoded("")
                        setVerifyResult(null)
                        setVerifyErrorCode(null)
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t("clear")}
                    </Button>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor={`${fieldId}-verify-hash`}>{t("verifyHashLabel")}</Label>
                    <Textarea
                      id={`${fieldId}-verify-hash`}
                      data-primary-input
                      value={verifyEncoded}
                      onChange={(event) => {
                        setVerifyEncoded(event.target.value)
                        setVerifyResult(null)
                        setVerifyErrorCode(null)
                      }}
                      rows={4}
                      placeholder={t("verifyHashPlaceholder")}
                      className="font-mono text-xs sm:text-sm"
                    />
                  </div>
                </CardContent>
              </Card>

              {/* 离线口令匹配校验 */}
              <Card className="rounded-[var(--md-sys-shape-corner-extra-large)] border-[var(--md-sys-color-outline-variant)]">
                <CardHeader className="p-4 sm:p-6">
                  <CardTitle className="text-base sm:text-lg">{t("verifyPasswordTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                  <div className="space-y-2">
                    <Label htmlFor={`${fieldId}-candidate-pw`}>{t("candidatePasswordLabel")}</Label>
                    <div className="relative">
                      <Input
                        id={`${fieldId}-candidate-pw`}
                        type={showVerifyPassword ? "text" : "password"}
                        value={verifyPassword}
                        onChange={(event) => {
                          setVerifyPassword(event.target.value)
                          setVerifyResult(null)
                          setVerifyErrorCode(null)
                        }}
                        placeholder={t("candidatePasswordPlaceholder")}
                        className="pr-10 font-mono"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2"
                        onClick={() => setShowVerifyPassword((prev) => !prev)}
                        aria-label={showVerifyPassword ? t("hidePassword") : t("showPassword")}
                        title={showVerifyPassword ? t("hidePassword") : t("showPassword")}
                      >
                        {showVerifyPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <Button
                      type="button"
                      onClick={() => void runVerify()}
                      disabled={
                        isVerifying ||
                        !inspectionState.parsed ||
                        !inspectionState.parsed.withinSafetyLimits
                      }
                      className="min-h-11 flex-1 gap-2"
                    >
                      {isVerifying ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          {t("verifying")}
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="h-4 w-4" />
                          {t("verifyAction")}
                        </>
                      )}
                    </Button>

                    {isVerifying && (
                      <Button
                        type="button"
                        variant="destructive"
                        onClick={abortAllWorkers}
                        className="min-h-11 gap-1.5"
                      >
                        <Square className="h-4 w-4" />
                        {t("cancel")}
                      </Button>
                    )}
                  </div>

                  {verifyErrorCode && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-2xl bg-[var(--md-sys-color-error-container)] p-3.5 text-sm text-[var(--md-sys-color-on-error-container)]"
                    >
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{translateErrorCode(verifyErrorCode)}</span>
                    </div>
                  )}

                  {verifyResult && (
                    <div
                      role="status"
                      className={
                        verifyResult.matched
                          ? "flex items-start gap-3 rounded-2xl bg-[var(--md-sys-color-success-container)] p-4 text-[var(--md-sys-color-on-success-container)]"
                          : "flex items-start gap-3 rounded-2xl bg-[var(--md-sys-color-error-container)] p-4 text-[var(--md-sys-color-on-error-container)]"
                      }
                    >
                      {verifyResult.matched ? (
                        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
                      ) : (
                        <XCircle className="mt-0.5 h-5 w-5 shrink-0" />
                      )}
                      <div className="space-y-1">
                        <p className="font-semibold">
                          {verifyResult.matched ? t("verifyMatchedTitle") : t("verifyMismatchTitle")}
                        </p>
                        <p className="text-xs leading-5 sm:text-sm">
                          {(verifyResult.matched
                            ? t("verifyMatchedDesc")
                            : t("verifyMismatchDesc")
                          ).replace("{ms}", String(verifyResult.elapsedMs))}
                        </p>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* 右侧：结构化参数拆解面板 */}
            <Card className="rounded-[var(--md-sys-shape-corner-extra-large)] border-[var(--md-sys-color-outline-variant)]">
              <CardHeader className="p-4 sm:p-6">
                <CardTitle className="text-base sm:text-lg">{t("inspectorTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                {inspectionState.errorCode && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-2xl bg-[var(--md-sys-color-error-container)] p-3.5 text-sm text-[var(--md-sys-color-on-error-container)]"
                  >
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{translateErrorCode(inspectionState.errorCode)}</span>
                  </div>
                )}

                {!inspectionState.parsed ? (
                  !inspectionState.errorCode && (
                    <div className="flex min-h-72 flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                      <Fingerprint className="mb-3 h-8 w-8 opacity-50" />
                      <p>{t("inspectorEmpty")}</p>
                    </div>
                  )
                ) : (
                  <div className="space-y-4">
                    {/* 安全预算评估徽章 */}
                    <div
                      className={
                        inspectionState.parsed.withinSafetyLimits
                          ? "flex items-center gap-2 rounded-2xl bg-[var(--md-sys-color-primary-container)] px-3.5 py-2.5 text-xs font-medium text-[var(--md-sys-color-on-primary-container)]"
                          : "flex items-start gap-2 rounded-2xl bg-[var(--md-sys-color-warning-container)] px-3.5 py-2.5 text-xs font-medium text-[var(--md-sys-color-on-warning-container)]"
                      }
                    >
                      {inspectionState.parsed.withinSafetyLimits ? (
                        <ShieldCheck className="h-4 w-4 shrink-0" />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      )}
                      <span>
                        {inspectionState.parsed.withinSafetyLimits
                          ? t("safetyOkBadge")
                          : t("safetyExceededBadge")}
                      </span>
                    </div>

                    {/* 基本元数据网格 */}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3">
                        <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {t("fieldAlgorithm")}
                        </div>
                        <div className="mt-1 font-mono text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                          {inspectionState.parsed.algorithmLabel}
                        </div>
                      </div>

                      <div className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3">
                        <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {t("fieldFormat")}
                        </div>
                        <div className="mt-1 text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                          {inspectionState.parsed.format === "phc"
                            ? t("formatPhc")
                            : inspectionState.parsed.format === "mcf-bcrypt"
                              ? t("formatBcrypt")
                              : t("formatPasslib")}
                        </div>
                      </div>

                      {(inspectionState.parsed.version !== undefined ||
                        inspectionState.parsed.variant !== undefined) && (
                        <div className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3 sm:col-span-2">
                          <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {t("fieldVersion")}
                          </div>
                          <div className="mt-1 font-mono text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                            {inspectionState.parsed.version !== undefined
                              ? `v=${inspectionState.parsed.version} (0x${inspectionState.parsed.version.toString(16)})`
                              : `$${inspectionState.parsed.variant}$`}
                          </div>
                        </div>
                      )}

                      <div className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3 sm:col-span-2">
                        <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {t("fieldCostSummary")}
                        </div>
                        <div className="mt-1 font-mono text-xs leading-5 text-[var(--md-sys-color-on-surface)] sm:text-sm">
                          {formatCostSummary(inspectionState.parsed)}
                        </div>
                      </div>
                    </div>

                    {/* 盐值拆解 */}
                    <div className="space-y-2 border-t border-[var(--md-sys-color-outline-variant)] pt-3">
                      <div className="flex items-center justify-between gap-2">
                        <Label>
                          {t("fieldSaltHex").replace(
                            "{bytes}",
                            String(inspectionState.parsed.salt.byteLength),
                          )}
                        </Label>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          disabled={!inspectionState.parsed.salt.hex}
                          onClick={() =>
                            void handleCopy("inspectSaltHex", inspectionState.parsed!.salt.hex)
                          }
                        >
                          {copiedMap.inspectSaltHex ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          {copiedMap.inspectSaltHex ? t("copied") : t("copy")}
                        </Button>
                      </div>
                      <Input
                        readOnly
                        value={inspectionState.parsed.salt.hex || "—"}
                        className="bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs"
                      />

                      <div className="grid gap-2 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {t("fieldSaltBase64")}
                          </Label>
                          <Input
                            readOnly
                            value={inspectionState.parsed.salt.base64 || "—"}
                            className="bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {t("fieldSaltRaw")}
                          </Label>
                          <Input
                            readOnly
                            value={inspectionState.parsed.salt.raw || "—"}
                            className="bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs"
                          />
                        </div>
                      </div>
                    </div>

                    {/* 摘要拆解 */}
                    <div className="space-y-2 border-t border-[var(--md-sys-color-outline-variant)] pt-3">
                      <div className="flex items-center justify-between gap-2">
                        <Label>
                          {t("fieldHashHex").replace(
                            "{bytes}",
                            String(inspectionState.parsed.hash.byteLength),
                          )}
                        </Label>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          onClick={() =>
                            void handleCopy("inspectHashHex", inspectionState.parsed!.hash.hex)
                          }
                        >
                          {copiedMap.inspectHashHex ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          {copiedMap.inspectHashHex ? t("copied") : t("copy")}
                        </Button>
                      </div>
                      <Input
                        readOnly
                        value={inspectionState.parsed.hash.hex}
                        className="bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs"
                      />

                      <div className="space-y-1">
                        <Label className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {t("fieldHashBase64")}
                        </Label>
                        <Input
                          readOnly
                          value={inspectionState.parsed.hash.base64}
                          className="bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs"
                        />
                      </div>
                    </div>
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
