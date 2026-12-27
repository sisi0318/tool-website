"use client"

import Link from "next/link"
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  ArrowRightLeft,
  Binary,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Hash,
  IdCard,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react"

import { useI18n } from "@/components/i18n-provider"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useOpenInTool } from "@/hooks/use-open-in-tool"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  calculateNanoIdEntropy,
  formatCollisionDuration,
  formatGeneratedAsCsv,
  formatGeneratedAsTxt,
  formatIdOutput,
  formatInspectedAsCsv,
  formatRelativeTime,
  generateDeterministicUuidBatch,
  generateNanoIdBatch,
  generateSnowflakeBatch,
  generateUlidBatch,
  generateUuidV4Batch,
  generateUuidV6Batch,
  generateUuidV7Batch,
  ID_TOOLKIT_LIMITS,
  IdToolkitError,
  inspectIdBatch,
  looksLikeInspectableIds,
  MIXED_INSPECT_SAMPLE,
  NANOID_ALPHABETS,
  normalizeNanoIdAlphabet,
  normalizeUuidString,
  parseBigIntEpoch,
  SNOWFLAKE_EPOCHS,
  UUID_NAMESPACES,
  type ExportGeneratedRow,
  type IdGeneratorType,
  type IdToolkitErrorCode,
  type InspectedIdSuccess,
  type NanoIdAlphabetPreset,
  type SnowflakeEpochPreset,
  type SnowflakeGeneratedItem,
  type UuidNamespacePreset,
} from "@/lib/id-toolkit-tools"
import { downloadBlob } from "@/lib/object-url"
import { transferText } from "@/lib/tool-transfer"
import { zhIdToolkit } from "@/lib/translations/zh-namespaces/idToolkit"

interface GeneratedBatchState {
  type: IdGeneratorType
  items: Array<{
    raw: string
    extra?: string
    snowflake?: SnowflakeGeneratedItem
  }>
}

const SAMPLE_NAMESPACE_NAMES = "www.example.com\napi.example.com\norder:2026:0001"

const ID_TYPE_CARDS: ReadonlyArray<{
  id: IdGeneratorType
  titleKey: string
  subKey: string
}> = [
  { id: "uuid-v7", titleKey: "typeUuidV7", subKey: "typeUuidV7Sub" },
  { id: "uuid-v6", titleKey: "typeUuidV6", subKey: "typeUuidV6Sub" },
  { id: "uuid-v4", titleKey: "typeUuidV4", subKey: "typeUuidV4Sub" },
  { id: "uuid-v3", titleKey: "typeUuidV3", subKey: "typeUuidV3Sub" },
  { id: "uuid-v5", titleKey: "typeUuidV5", subKey: "typeUuidV5Sub" },
  { id: "ulid", titleKey: "typeUlid", subKey: "typeUlidSub" },
  { id: "nanoid", titleKey: "typeNanoId", subKey: "typeNanoIdSub" },
  { id: "snowflake", titleKey: "typeSnowflake", subKey: "typeSnowflakeSub" },
]

function supportsCustomTimestamp(type: IdGeneratorType): boolean {
  return type === "uuid-v7" || type === "uuid-v6" || type === "ulid" || type === "snowflake"
}

function isDeterministicUuid(type: IdGeneratorType): boolean {
  return type === "uuid-v3" || type === "uuid-v5"
}

export function IdToolkitPanel({ embedded = false }: { embedded?: boolean }) {
  const t = useTranslations("idToolkit", zhIdToolkit)
  const { locale } = useI18n()
  const runtimeParams = useToolRuntimeParams()
  const openInTool = useOpenInTool()
  const fieldId = useId()

  const [activeTab, setActiveTab] = useState<"generate" | "inspect">("generate")

  // Generator state
  const [idType, setIdType] = useState<IdGeneratorType>("uuid-v7")
  const [count, setCount] = useState<number>(5)
  const [useCustomTimestamp, setUseCustomTimestamp] = useState(false)
  const [customTimestampInput, setCustomTimestampInput] = useState("")
  const [uppercase, setUppercase] = useState(false)
  const [stripHyphens, setStripHyphens] = useState(false)

  // UUID v3 / v5 namespace state
  const [namespacePreset, setNamespacePreset] = useState<UuidNamespacePreset>("DNS")
  const [customNamespace, setCustomNamespace] = useState<string>(UUID_NAMESPACES.DNS)
  const [namespaceNamesText, setNamespaceNamesText] = useState<string>(SAMPLE_NAMESPACE_NAMES)
  const [batchNamesByLine, setBatchNamesByLine] = useState(true)

  // ULID state
  const [ulidMonotonic, setUlidMonotonic] = useState(true)

  // NanoID state
  const [nanoidLength, setNanoidLength] = useState(21)
  const [nanoidPreset, setNanoidPreset] = useState<NanoIdAlphabetPreset>("urlSafe")
  const [customAlphabet, setCustomAlphabet] = useState<string>(NANOID_ALPHABETS.urlSafe)

  // Snowflake state
  const [snowflakeEpochPreset, setSnowflakeEpochPreset] = useState<SnowflakeEpochPreset>("twitter")
  const [customSnowflakeEpoch, setCustomSnowflakeEpoch] = useState<string>(
    SNOWFLAKE_EPOCHS.twitter.toString(),
  )
  const [datacenterId, setDatacenterId] = useState(1)
  const [workerId, setWorkerId] = useState(1)
  const [startSequence, setStartSequence] = useState(0)
  const [snowflakeFormat, setSnowflakeFormat] = useState<"decimal" | "hex">("decimal")

  const [generatedBatch, setGeneratedBatch] = useState<GeneratedBatchState | null>(null)
  const [generateError, setGenerateError] = useState<IdToolkitErrorCode | null>(null)

  // Inspect & Decode state
  const [inspectInput, setInspectInput] = useState("")
  const [inspectEpochPreset, setInspectEpochPreset] = useState<SnowflakeEpochPreset>("twitter")
  const [inspectCustomEpoch, setInspectCustomEpoch] = useState<string>(
    SNOWFLAKE_EPOCHS.twitter.toString(),
  )
  const [convertedMap, setConvertedMap] = useState<Record<number, { version: 1 | 6; value: string }>>({})
  const [referenceNowMs, setReferenceNowMs] = useState<number>(() => Date.now())

  // Clipboard copy feedback
  const [copiedMap, setCopiedMap] = useState<Record<string, boolean>>({})
  const copyTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({})

  const clearGeneratedOutput = useCallback(() => {
    setGeneratedBatch(null)
    setGenerateError(null)
  }, [])

  // Initial sample batch on mount (UUID v7 x 5)
  useEffect(() => {
    try {
      const initial = generateUuidV7Batch({ count: 5 })
      setGeneratedBatch({
        type: "uuid-v7",
        items: initial.map((raw) => ({ raw })),
      })
    } catch {
      // ignore if crypto unavailable in minimal env
    }
  }, [])

  useEffect(() => {
    const timers = copyTimersRef.current
    return () => {
      Object.values(timers).forEach(clearTimeout)
    }
  }, [])

  // Feature routing from command palette search
  useEffect(() => {
    const rawFeature = runtimeParams?.feature?.toLowerCase().trim()
    if (!rawFeature) return
    if (rawFeature.includes("inspect") || rawFeature.includes("decode") || rawFeature.includes("解析") || rawFeature.includes("反解")) {
      setActiveTab("inspect")
      return
    }
    setActiveTab("generate")
    if (rawFeature.includes("ulid")) {
      setIdType("ulid")
      clearGeneratedOutput()
    } else if (rawFeature.includes("nano")) {
      setIdType("nanoid")
      clearGeneratedOutput()
    } else if (rawFeature.includes("snowflake") || rawFeature.includes("雪花")) {
      setIdType("snowflake")
      clearGeneratedOutput()
    } else if (rawFeature.includes("v6")) {
      setIdType("uuid-v6")
      clearGeneratedOutput()
    } else if (rawFeature.includes("v5")) {
      setIdType("uuid-v5")
      clearGeneratedOutput()
    } else if (rawFeature.includes("v3")) {
      setIdType("uuid-v3")
      clearGeneratedOutput()
    } else if (rawFeature.includes("v4")) {
      setIdType("uuid-v4")
      clearGeneratedOutput()
    } else if (rawFeature.includes("v7")) {
      setIdType("uuid-v7")
      clearGeneratedOutput()
    }
  }, [clearGeneratedOutput, runtimeParams?.feature])

  // Incoming transfer handler (correctly unwraps transfer.value!)
  useIncomingInput((transfer) => {
    const text = transferText(transfer.value)
    if (!text) return
    if (looksLikeInspectableIds(text)) {
      setInspectInput(text)
      setConvertedMap({})
      setReferenceNowMs(Date.now())
      setActiveTab("inspect")
    } else {
      setIdType("uuid-v5")
      setNamespaceNamesText(text)
      clearGeneratedOutput()
      setActiveTab("generate")
    }
  })

  const copyWithFeedback = useCallback((text: string, key: string) => {
    void copyTextToClipboard(text).then((ok) => {
      if (!ok) return
      if (copyTimersRef.current[key]) {
        clearTimeout(copyTimersRef.current[key])
      }
      setCopiedMap((prev) => ({ ...prev, [key]: true }))
      copyTimersRef.current[key] = setTimeout(() => {
        setCopiedMap((prev) => ({ ...prev, [key]: false }))
      }, 1800)
    })
  }, [])

  const activeNamespaceValue = useMemo(() => {
    if (namespacePreset === "custom") return customNamespace
    return UUID_NAMESPACES[namespacePreset]
  }, [customNamespace, namespacePreset])

  const isNamespaceValid = useMemo(
    () => normalizeUuidString(activeNamespaceValue) !== null,
    [activeNamespaceValue],
  )

  const parsedNamespaceNames = useMemo(() => {
    if (!batchNamesByLine) {
      return [namespaceNamesText]
    }
    return namespaceNamesText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
  }, [batchNamesByLine, namespaceNamesText])

  const activeNanoIdAlphabet = useMemo(() => {
    return nanoidPreset === "custom" ? customAlphabet : NANOID_ALPHABETS[nanoidPreset]
  }, [customAlphabet, nanoidPreset])

  const nanoIdPreview = useMemo(() => {
    try {
      const alphabetInfo = normalizeNanoIdAlphabet(activeNanoIdAlphabet)
      const safeLen = Math.min(
        Math.max(nanoidLength || ID_TOOLKIT_LIMITS.minNanoIdLength, ID_TOOLKIT_LIMITS.minNanoIdLength),
        ID_TOOLKIT_LIMITS.maxNanoIdLength,
      )
      const entropy = calculateNanoIdEntropy(safeLen, alphabetInfo.uniqueLength)
      return { ok: true as const, alphabetInfo, entropy }
    } catch {
      return { ok: false as const }
    }
  }, [activeNanoIdAlphabet, nanoidLength])

  const resolveSnowflakeEpoch = useCallback(
    (preset: SnowflakeEpochPreset, customText: string): bigint => {
      if (preset === "twitter") return SNOWFLAKE_EPOCHS.twitter
      if (preset === "discord") return SNOWFLAKE_EPOCHS.discord
      return parseBigIntEpoch(customText)
    },
    [],
  )

  const handleGenerate = useCallback(() => {
    setGenerateError(null)
    try {
      let parsedCustomTs: number | undefined
      if (supportsCustomTimestamp(idType) && useCustomTimestamp) {
        const trimmed = customTimestampInput.trim()
        if (!/^-?\d+$/.test(trimmed)) {
          throw new IdToolkitError("invalidTimestamp")
        }
        const num = Number(trimmed)
        if (!Number.isSafeInteger(num)) {
          throw new IdToolkitError("invalidTimestamp")
        }
        parsedCustomTs = num
      }

      if (idType === "uuid-v7") {
        const ids = generateUuidV7Batch({ count, timestampMs: parsedCustomTs })
        setGeneratedBatch({ type: idType, items: ids.map((raw) => ({ raw })) })
        return
      }
      if (idType === "uuid-v6") {
        const ids = generateUuidV6Batch({ count, timestampMs: parsedCustomTs })
        setGeneratedBatch({ type: idType, items: ids.map((raw) => ({ raw })) })
        return
      }
      if (idType === "uuid-v4") {
        const ids = generateUuidV4Batch(count)
        setGeneratedBatch({ type: idType, items: ids.map((raw) => ({ raw })) })
        return
      }
      if (idType === "uuid-v3" || idType === "uuid-v5") {
        const items = generateDeterministicUuidBatch({
          version: idType === "uuid-v3" ? "v3" : "v5",
          namespace: activeNamespaceValue,
          names: parsedNamespaceNames,
        })
        setGeneratedBatch({
          type: idType,
          items: items.map((item) => ({ raw: item.uuid, extra: item.name })),
        })
        return
      }
      if (idType === "ulid") {
        const ids = generateUlidBatch({
          count,
          monotonic: ulidMonotonic,
          timestampMs: parsedCustomTs,
        })
        setGeneratedBatch({ type: idType, items: ids.map((raw) => ({ raw })) })
        return
      }
      if (idType === "nanoid") {
        const { ids } = generateNanoIdBatch({
          count,
          length: nanoidLength,
          alphabet: activeNanoIdAlphabet,
        })
        setGeneratedBatch({ type: idType, items: ids.map((raw) => ({ raw })) })
        return
      }

      // Snowflake
      const epochMs = resolveSnowflakeEpoch(snowflakeEpochPreset, customSnowflakeEpoch)
      let tsBigInt: bigint | undefined
      if (useCustomTimestamp) {
        const trimmed = customTimestampInput.trim()
        if (!/^\d+$/.test(trimmed)) {
          throw new IdToolkitError("invalidTimestamp")
        }
        tsBigInt = BigInt(trimmed)
      }
      const snowflakes = generateSnowflakeBatch({
        count,
        epochMs,
        timestampMs: tsBigInt,
        datacenterId,
        workerId,
        startSequence,
      })
      setGeneratedBatch({
        type: "snowflake",
        items: snowflakes.map((sf) => ({
          raw: sf.decimal,
          extra: `hex=${sf.hex}; dc=${sf.datacenterId}; worker=${sf.workerId}; seq=${sf.sequence}`,
          snowflake: sf,
        })),
      })
    } catch (error) {
      if (error instanceof IdToolkitError) {
        setGenerateError(error.code)
      } else {
        setGenerateError("invalidCount")
      }
      setGeneratedBatch(null)
    }
  }, [
    activeNanoIdAlphabet,
    activeNamespaceValue,
    count,
    customSnowflakeEpoch,
    customTimestampInput,
    datacenterId,
    idType,
    nanoidLength,
    parsedNamespaceNames,
    resolveSnowflakeEpoch,
    snowflakeEpochPreset,
    startSequence,
    ulidMonotonic,
    useCustomTimestamp,
    workerId,
  ])

  // Live formatted output rows (toggling uppercase/hyphens/hex updates view cleanly)
  const formattedRows: ExportGeneratedRow[] = useMemo(() => {
    if (!generatedBatch) return []
    return generatedBatch.items.map((item, idx) => {
      let base = item.raw
      if (generatedBatch.type === "snowflake" && item.snowflake) {
        base = snowflakeFormat === "hex" ? item.snowflake.hex : item.snowflake.decimal
      }
      const formatted = formatIdOutput(base, {
        uppercase,
        stripHyphens,
        kind: generatedBatch.type,
      })
      return {
        index: idx + 1,
        id: formatted,
        type: generatedBatch.type,
        extra: item.extra,
      }
    })
  }, [generatedBatch, snowflakeFormat, stripHyphens, uppercase])

  const generatedTxt = useMemo(() => formatGeneratedAsTxt(formattedRows), [formattedRows])
  const generatedCsv = useMemo(() => formatGeneratedAsCsv(formattedRows), [formattedRows])

  const snowflakeHexTxt = useMemo(() => {
    if (!generatedBatch || generatedBatch.type !== "snowflake") return ""
    return generatedBatch.items
      .map((item) =>
        formatIdOutput(item.snowflake?.hex ?? "", {
          uppercase,
          kind: "snowflake",
        }),
      )
      .join("\n")
  }, [generatedBatch, uppercase])

  const firstSnowflake = generatedBatch?.type === "snowflake" ? generatedBatch.items[0]?.snowflake ?? null : null

  // Inspect & Decode memoized live computation
  const inspectEpochEvaluation = useMemo(() => {
    try {
      const epochMs = resolveSnowflakeEpoch(inspectEpochPreset, inspectCustomEpoch)
      return { ok: true as const, epochMs }
    } catch {
      return { ok: false as const, epochMs: SNOWFLAKE_EPOCHS.twitter }
    }
  }, [inspectCustomEpoch, inspectEpochPreset, resolveSnowflakeEpoch])

  const inspectEvaluation = useMemo(() => {
    if (!inspectInput.trim()) {
      return { kind: "empty" as const }
    }
    if (!inspectEpochEvaluation.ok) {
      return { kind: "error" as const, code: "invalidSnowflakeEpoch" as IdToolkitErrorCode }
    }
    try {
      const summary = inspectIdBatch(inspectInput, {
        snowflakeEpochMs: inspectEpochEvaluation.epochMs,
      })
      return { kind: "ok" as const, summary }
    } catch (error) {
      if (error instanceof IdToolkitError) {
        return { kind: "error" as const, code: error.code }
      }
      return { kind: "error" as const, code: "inspectInputTooLarge" as IdToolkitErrorCode }
    }
  }, [inspectEpochEvaluation, inspectInput])

  const inspectCsv = useMemo(() => {
    if (inspectEvaluation.kind !== "ok") return ""
    return formatInspectedAsCsv(inspectEvaluation.summary.items)
  }, [inspectEvaluation])

  const handleSendGeneratedToInspect = useCallback(() => {
    if (!generatedTxt) return
    if (generatedBatch?.type === "snowflake") {
      setInspectEpochPreset(snowflakeEpochPreset)
      setInspectCustomEpoch(customSnowflakeEpoch)
    }
    setInspectInput(generatedTxt)
    setConvertedMap({})
    setReferenceNowMs(Date.now())
    setActiveTab("inspect")
  }, [customSnowflakeEpoch, generatedBatch?.type, generatedTxt, snowflakeEpochPreset])

  const handleDownloadTxt = useCallback(() => {
    if (!generatedTxt) return
    const blob = new Blob([generatedTxt], { type: "text/plain;charset=utf-8" })
    downloadBlob(blob, `${generatedBatch?.type ?? "ids"}-${formattedRows.length}.txt`)
  }, [formattedRows.length, generatedBatch?.type, generatedTxt])

  const handleDownloadCsv = useCallback(() => {
    if (!generatedCsv) return
    const blob = new Blob([`\uFEFF${generatedCsv}`], { type: "text/csv;charset=utf-8" })
    downloadBlob(blob, `${generatedBatch?.type ?? "ids"}-${formattedRows.length}.csv`)
  }, [formattedRows.length, generatedBatch?.type, generatedCsv])

  const handleDownloadInspectCsv = useCallback(() => {
    if (!inspectCsv) return
    const blob = new Blob([`\uFEFF${inspectCsv}`], { type: "text/csv;charset=utf-8" })
    downloadBlob(blob, "id-inspect-report.csv")
  }, [inspectCsv])

  const handleConvertV1V6 = useCallback((lineNumber: number, item: InspectedIdSuccess) => {
    if (!item.v1v6Counterpart) return
    setConvertedMap((prev) => ({
      ...prev,
      [lineNumber]: {
        version: item.v1v6Counterpart!.targetVersion,
        value: item.v1v6Counterpart!.value,
      },
    }))
  }, [])

  const formatFieldLabel = useCallback(
    (key: string) => {
      const translated = t(`field_${key}`)
      return translated === `idToolkit.field_${key}` ? key : translated
    },
    [t],
  )

  return (
    <div className={embedded ? "space-y-5" : "container mx-auto max-w-6xl space-y-6 px-4 py-4 sm:py-6"}>
      {/* Header */}
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="max-w-3xl text-sm text-[var(--md-sys-color-on-surface-variant)]">
            {t("description")}
          </p>
          <Badge
            variant="secondary"
            className="gap-1.5 bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {t("localPrivacyBadge")}
          </Badge>
        </div>
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
                <IdCard className="h-5 w-5" />
              </div>
              <h1 className="text-xl font-bold tracking-tight text-[var(--md-sys-color-on-surface)] sm:text-2xl">
                {t("title")}
              </h1>
            </div>
            <p className="max-w-3xl text-sm text-[var(--md-sys-color-on-surface-variant)]">
              {t("description")}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <Badge
                variant="secondary"
                className="gap-1.5 bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {t("localPrivacyBadge")}
              </Badge>
              <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-3 py-1 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                <span>{t("classicUuidHint")}</span>
                <Link
                  href="/tools/uuid"
                  className="inline-flex items-center gap-1 font-medium text-[var(--md-sys-color-primary)] hover:underline"
                >
                  {t("openClassicUuid")}
                  <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as "generate" | "inspect")}
        className="space-y-4"
      >
        <TabsList className="grid w-full grid-cols-2 sm:w-auto sm:inline-grid">
          <TabsTrigger value="generate" className="gap-2">
            <Sparkles className="h-4 w-4" />
            {t("tabGenerate")}
          </TabsTrigger>
          <TabsTrigger value="inspect" className="gap-2">
            <ScanSearch className="h-4 w-4" />
            {t("tabInspect")}
          </TabsTrigger>
        </TabsList>

        {/* ===================== TAB 1: GENERATE ===================== */}
        <TabsContent value="generate" className="space-y-5">
          {/* ID Format Selector */}
          <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
            <CardHeader className="pb-3">
              <CardTitle className="text-base text-[var(--md-sys-color-on-surface)]">
                {t("idTypeSection")}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div
                role="radiogroup"
                aria-label={t("idTypeSection")}
                className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
              >
                {ID_TYPE_CARDS.map((card) => {
                  const selected = idType === card.id
                  return (
                    <button
                      key={card.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => {
                        setIdType(card.id)
                        clearGeneratedOutput()
                      }}
                      className={`flex flex-col items-start rounded-xl border p-3 text-left transition-colors ${
                        selected
                          ? "border-[var(--md-sys-color-primary)] bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]"
                          : "border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-high)]"
                      }`}
                    >
                      <span className="text-sm font-semibold">{t(card.titleKey)}</span>
                      <span
                        className={`mt-0.5 text-xs ${
                          selected
                            ? "text-[var(--md-sys-color-on-primary-container)] opacity-90"
                            : "text-[var(--md-sys-color-on-surface-variant)]"
                        }`}
                      >
                        {t(card.subKey)}
                      </span>
                    </button>
                  )
                })}
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left column: Parameters */}
            <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] lg:col-span-5">
              <CardHeader className="pb-3">
                <CardTitle className="text-base text-[var(--md-sys-color-on-surface)]">
                  {t("configSection")}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Batch Count (for non-v3/v5) */}
                {!isDeterministicUuid(idType) && (
                  <div className="space-y-1.5">
                    <Label htmlFor={`${fieldId}-count`}>{t("countLabel")}</Label>
                    <Input
                      id={`${fieldId}-count`}
                      type="number"
                      min={ID_TOOLKIT_LIMITS.minBatchCount}
                      max={ID_TOOLKIT_LIMITS.maxBatchCount}
                      value={count}
                      data-primary-input="true"
                      onChange={(e) => {
                        const next = Number.parseInt(e.target.value, 10)
                        setCount(Number.isNaN(next) ? 1 : next)
                        clearGeneratedOutput()
                      }}
                    />
                  </div>
                )}

                {/* UUID v3 / v5 Namespace Controls */}
                {isDeterministicUuid(idType) && (
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor={`${fieldId}-ns-preset`}>{t("namespacePresetLabel")}</Label>
                      <Select
                        value={namespacePreset}
                        onValueChange={(value) => {
                          const preset = value as UuidNamespacePreset
                          setNamespacePreset(preset)
                          if (preset !== "custom") {
                            setCustomNamespace(UUID_NAMESPACES[preset])
                          }
                          clearGeneratedOutput()
                        }}
                      >
                        <SelectTrigger id={`${fieldId}-ns-preset`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="DNS">{t("namespaceDns")}</SelectItem>
                          <SelectItem value="URL">{t("namespaceUrl")}</SelectItem>
                          <SelectItem value="OID">{t("namespaceOid")}</SelectItem>
                          <SelectItem value="X500">{t("namespaceX500")}</SelectItem>
                          <SelectItem value="custom">{t("namespaceCustom")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor={`${fieldId}-ns-uuid`}>{t("namespaceUuidLabel")}</Label>
                        <span
                          className={`text-xs font-medium ${
                            isNamespaceValid
                              ? "text-[var(--md-sys-color-primary)]"
                              : "text-[var(--md-sys-color-error)]"
                          }`}
                        >
                          {isNamespaceValid ? t("namespaceValid") : t("namespaceInvalid")}
                        </span>
                      </div>
                      <Input
                        id={`${fieldId}-ns-uuid`}
                        value={activeNamespaceValue}
                        readOnly={namespacePreset !== "custom"}
                        placeholder={t("namespaceUuidPlaceholder")}
                        className="font-mono text-xs"
                        onChange={(e) => {
                          setCustomNamespace(e.target.value)
                          clearGeneratedOutput()
                        }}
                      />
                    </div>

                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label htmlFor={`${fieldId}-ns-names`}>{t("namespaceNamesLabel")}</Label>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => {
                            setNamespaceNamesText(SAMPLE_NAMESPACE_NAMES)
                            clearGeneratedOutput()
                          }}
                        >
                          {t("loadNamespaceSample")}
                        </Button>
                      </div>
                      <Textarea
                        id={`${fieldId}-ns-names`}
                        rows={4}
                        value={namespaceNamesText}
                        placeholder={t("namespaceNamesPlaceholder")}
                        data-primary-input="true"
                        className="font-mono text-sm"
                        onChange={(e) => {
                          setNamespaceNamesText(e.target.value)
                          clearGeneratedOutput()
                        }}
                      />
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Switch
                            id={`${fieldId}-ns-batch`}
                            checked={batchNamesByLine}
                            onCheckedChange={(checked) => {
                              setBatchNamesByLine(checked)
                              clearGeneratedOutput()
                            }}
                          />
                          <Label htmlFor={`${fieldId}-ns-batch`} className="cursor-pointer text-xs">
                            {t("batchByLineToggle")}
                          </Label>
                        </div>
                        <span className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {t("namesCountHint").replace("{count}", String(parsedNamespaceNames.length))}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* ULID Monotonic Option */}
                {idType === "ulid" && (
                  <div className="space-y-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor={`${fieldId}-ulid-mono`} className="cursor-pointer font-medium">
                        {t("ulidMonotonicToggle")}
                      </Label>
                      <Switch
                        id={`${fieldId}-ulid-mono`}
                        checked={ulidMonotonic}
                        onCheckedChange={(checked) => {
                          setUlidMonotonic(checked)
                          clearGeneratedOutput()
                        }}
                      />
                    </div>
                    <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("ulidMonotonicHint")}
                    </p>
                  </div>
                )}

                {/* NanoID Controls */}
                {idType === "nanoid" && (
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor={`${fieldId}-nanoid-len`}>{t("nanoidLengthLabel")}</Label>
                      <Input
                        id={`${fieldId}-nanoid-len`}
                        type="number"
                        min={ID_TOOLKIT_LIMITS.minNanoIdLength}
                        max={ID_TOOLKIT_LIMITS.maxNanoIdLength}
                        value={nanoidLength}
                        onChange={(e) => {
                          const next = Number.parseInt(e.target.value, 10)
                          setNanoidLength(Number.isNaN(next) ? 21 : next)
                          clearGeneratedOutput()
                        }}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={`${fieldId}-nanoid-preset`}>{t("nanoidPresetLabel")}</Label>
                      <Select
                        value={nanoidPreset}
                        onValueChange={(value) => {
                          const nextPreset = value as NanoIdAlphabetPreset
                          setNanoidPreset(nextPreset)
                          if (nextPreset !== "custom") {
                            setCustomAlphabet(NANOID_ALPHABETS[nextPreset])
                          }
                          clearGeneratedOutput()
                        }}
                      >
                        <SelectTrigger id={`${fieldId}-nanoid-preset`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="urlSafe">{t("nanoidPresetUrlSafe")}</SelectItem>
                          <SelectItem value="alphanumeric">{t("nanoidPresetAlphanumeric")}</SelectItem>
                          <SelectItem value="hex">{t("nanoidPresetHex")}</SelectItem>
                          <SelectItem value="lowercaseUnambiguous">
                            {t("nanoidPresetUnambiguous")}
                          </SelectItem>
                          <SelectItem value="custom">{t("nanoidPresetCustom")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={`${fieldId}-nanoid-alpha`}>{t("nanoidAlphabetLabel")}</Label>
                      <Input
                        id={`${fieldId}-nanoid-alpha`}
                        value={activeNanoIdAlphabet}
                        readOnly={nanoidPreset !== "custom"}
                        placeholder={t("nanoidAlphabetPlaceholder")}
                        className="font-mono text-xs"
                        onChange={(e) => {
                          setCustomAlphabet(e.target.value)
                          clearGeneratedOutput()
                        }}
                      />
                      {nanoIdPreview.ok && nanoIdPreview.alphabetInfo.removedDuplicates > 0 && (
                        <p className="text-xs text-[var(--md-sys-color-primary)]">
                          {t("nanoidDedupNotice")
                            .replace("{removed}", String(nanoIdPreview.alphabetInfo.removedDuplicates))
                            .replace("{unique}", String(nanoIdPreview.alphabetInfo.uniqueLength))}
                        </p>
                      )}
                    </div>

                    {nanoIdPreview.ok && (
                      <div className="space-y-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] p-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="font-semibold text-[var(--md-sys-color-on-surface)]">
                            {t("nanoidEntropyTitle")}
                          </span>
                          <Badge
                            variant="secondary"
                            className="bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)]"
                          >
                            {t("nanoidUnbiasedBadge")}
                          </Badge>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5 text-[var(--md-sys-color-on-surface-variant)]">
                          <span>
                            {t("nanoidEntropyBits").replace(
                              "{bits}",
                              nanoIdPreview.entropy.entropyBits.toFixed(1),
                            )}
                          </span>
                          <span>
                            {t("nanoidAlphabetSize").replace(
                              "{size}",
                              String(nanoIdPreview.entropy.alphabetSize),
                            )}
                          </span>
                        </div>
                        <p className="text-[var(--md-sys-color-on-surface-variant)]">
                          {t("nanoidCollision1k").replace(
                            "{duration}",
                            formatCollisionDuration(
                              nanoIdPreview.entropy.log10SecondsAt1kPerSec,
                              locale,
                            ),
                          )}
                        </p>
                        <p className="text-[var(--md-sys-color-on-surface-variant)]">
                          {t("nanoidCollision1m").replace(
                            "{duration}",
                            formatCollisionDuration(
                              nanoIdPreview.entropy.log10SecondsAt1mPerSec,
                              locale,
                            ),
                          )}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* Snowflake Controls */}
                {idType === "snowflake" && (
                  <div className="space-y-3.5">
                    <Badge
                      variant="secondary"
                      className="gap-1.5 bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)]"
                    >
                      <Binary className="h-3.5 w-3.5" />
                      {t("snowflakeBigIntBadge")}
                    </Badge>

                    <div className="space-y-1.5">
                      <Label htmlFor={`${fieldId}-sf-epoch`}>{t("snowflakeEpochPresetLabel")}</Label>
                      <Select
                        value={snowflakeEpochPreset}
                        onValueChange={(value) => {
                          const preset = value as SnowflakeEpochPreset
                          setSnowflakeEpochPreset(preset)
                          if (preset === "twitter") {
                            setCustomSnowflakeEpoch(SNOWFLAKE_EPOCHS.twitter.toString())
                          } else if (preset === "discord") {
                            setCustomSnowflakeEpoch(SNOWFLAKE_EPOCHS.discord.toString())
                          }
                          clearGeneratedOutput()
                        }}
                      >
                        <SelectTrigger id={`${fieldId}-sf-epoch`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="twitter">{t("snowflakeEpochTwitter")}</SelectItem>
                          <SelectItem value="discord">{t("snowflakeEpochDiscord")}</SelectItem>
                          <SelectItem value="custom">{t("snowflakeEpochCustom")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {snowflakeEpochPreset === "custom" && (
                      <div className="space-y-1.5">
                        <Label htmlFor={`${fieldId}-sf-custom-epoch`}>
                          {t("snowflakeEpochCustomLabel")}
                        </Label>
                        <Input
                          id={`${fieldId}-sf-custom-epoch`}
                          value={customSnowflakeEpoch}
                          placeholder={t("snowflakeEpochCustomPlaceholder")}
                          className="font-mono text-sm"
                          onChange={(e) => {
                            setCustomSnowflakeEpoch(e.target.value)
                            clearGeneratedOutput()
                          }}
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-2.5">
                      <div className="space-y-1.5">
                        <Label htmlFor={`${fieldId}-sf-dc`} className="text-xs">
                          {t("snowflakeDatacenterLabel")}
                        </Label>
                        <Input
                          id={`${fieldId}-sf-dc`}
                          type="number"
                          min={0}
                          max={31}
                          value={datacenterId}
                          onChange={(e) => {
                            const next = Number.parseInt(e.target.value, 10)
                            setDatacenterId(Number.isNaN(next) ? 0 : next)
                            clearGeneratedOutput()
                          }}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`${fieldId}-sf-worker`} className="text-xs">
                          {t("snowflakeWorkerLabel")}
                        </Label>
                        <Input
                          id={`${fieldId}-sf-worker`}
                          type="number"
                          min={0}
                          max={31}
                          value={workerId}
                          onChange={(e) => {
                            const next = Number.parseInt(e.target.value, 10)
                            setWorkerId(Number.isNaN(next) ? 0 : next)
                            clearGeneratedOutput()
                          }}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`${fieldId}-sf-seq`} className="text-xs">
                          {t("snowflakeSequenceLabel")}
                        </Label>
                        <Input
                          id={`${fieldId}-sf-seq`}
                          type="number"
                          min={0}
                          max={4095}
                          value={startSequence}
                          onChange={(e) => {
                            const next = Number.parseInt(e.target.value, 10)
                            setStartSequence(Number.isNaN(next) ? 0 : next)
                            clearGeneratedOutput()
                          }}
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={`${fieldId}-sf-fmt`}>{t("snowflakeOutputFormatLabel")}</Label>
                      <Select
                        value={snowflakeFormat}
                        onValueChange={(value) => setSnowflakeFormat(value as "decimal" | "hex")}
                      >
                        <SelectTrigger id={`${fieldId}-sf-fmt`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="decimal">{t("snowflakeFormatDecimal")}</SelectItem>
                          <SelectItem value="hex">{t("snowflakeFormatHex")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                )}

                {/* Custom Timestamp (v7 / v6 / ULID / Snowflake) */}
                {supportsCustomTimestamp(idType) && (
                  <div className="space-y-2.5 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor={`${fieldId}-custom-ts-toggle`} className="cursor-pointer text-xs font-medium">
                        {t("customTimestampToggle")}
                      </Label>
                      <Switch
                        id={`${fieldId}-custom-ts-toggle`}
                        checked={useCustomTimestamp}
                        onCheckedChange={(checked) => {
                          setUseCustomTimestamp(checked)
                          if (checked && !customTimestampInput) {
                            setCustomTimestampInput(String(Date.now()))
                          }
                          clearGeneratedOutput()
                        }}
                      />
                    </div>
                    {useCustomTimestamp && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor={`${fieldId}-custom-ts`} className="text-xs">
                            {t("customTimestampLabel")}
                          </Label>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-6 px-2 text-xs"
                            onClick={() => {
                              setCustomTimestampInput(String(Date.now()))
                              clearGeneratedOutput()
                            }}
                          >
                            {t("useCurrentTime")}
                          </Button>
                        </div>
                        <Input
                          id={`${fieldId}-custom-ts`}
                          value={customTimestampInput}
                          placeholder={t("customTimestampPlaceholder")}
                          className="font-mono text-xs"
                          onChange={(e) => {
                            setCustomTimestampInput(e.target.value)
                            clearGeneratedOutput()
                          }}
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Format Options */}
                <div className="flex flex-wrap items-center gap-4 pt-1">
                  {idType !== "nanoid" ? (
                    <div className="flex items-center gap-2">
                      <Switch
                        id={`${fieldId}-upper`}
                        checked={uppercase}
                        onCheckedChange={setUppercase}
                      />
                      <Label htmlFor={`${fieldId}-upper`} className="cursor-pointer text-xs">
                        {t("formatUppercase")}
                      </Label>
                    </div>
                  ) : (
                    <span className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("nanoidCaseHint")}
                    </span>
                  )}
                  {idType.startsWith("uuid-") && (
                    <div className="flex items-center gap-2">
                      <Switch
                        id={`${fieldId}-strip`}
                        checked={stripHyphens}
                        onCheckedChange={setStripHyphens}
                      />
                      <Label htmlFor={`${fieldId}-strip`} className="cursor-pointer text-xs">
                        {t("formatStripHyphens")}
                      </Label>
                    </div>
                  )}
                </div>

                {/* Generate Error Banner */}
                {generateError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl bg-[var(--md-sys-color-error-container)] p-3 text-xs text-[var(--md-sys-color-on-error-container)]"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{t(`error_${generateError}`)}</span>
                  </div>
                )}

                {/* Generate Button */}
                <Button type="button" onClick={handleGenerate} className="w-full gap-2">
                  <RefreshCw className="h-4 w-4" />
                  {t("generateAction")}
                </Button>
              </CardContent>
            </Card>

            {/* Right column: Output */}
            <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] lg:col-span-7">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-base text-[var(--md-sys-color-on-surface)]">
                    {t("outputSection").replace("{count}", String(formattedRows.length))}
                  </CardTitle>
                  {formattedRows.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="gap-1.5"
                        onClick={() => copyWithFeedback(generatedTxt, "all-gen")}
                      >
                        {copiedMap["all-gen"] ? (
                          <Check className="h-3.5 w-3.5 text-[var(--md-sys-color-primary)]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedMap["all-gen"] ? t("copied") : t("copyAll")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="gap-1.5"
                        onClick={handleDownloadTxt}
                      >
                        <Download className="h-3.5 w-3.5" />
                        {t("exportTxt")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="gap-1.5"
                        onClick={handleDownloadCsv}
                      >
                        <Download className="h-3.5 w-3.5" />
                        {t("exportCsv")}
                      </Button>
                      {generatedBatch?.type !== "nanoid" && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="gap-1.5"
                          onClick={handleSendGeneratedToInspect}
                        >
                          <ScanSearch className="h-3.5 w-3.5" />
                          {t("sendToInspect")}
                        </Button>
                      )}
                      <SendToMenu
                        value={generatedTxt}
                        source={t("sendGeneratedSource")}
                        filename={`${generatedBatch?.type ?? "ids"}.txt`}
                        compact
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        aria-label={t("clear")}
                        onClick={clearGeneratedOutput}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {formattedRows.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--md-sys-color-outline-variant)] p-8 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                    {t("outputEmpty")}
                  </div>
                ) : (
                  <>
                    {/* Snowflake 64-bit Binary Visualizer for First Generated Item */}
                    {firstSnowflake && (
                      <div className="space-y-2.5 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                            {t("snowflakeBitLayoutTitle")}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <code className="rounded bg-[var(--md-sys-color-surface-container-high)] px-2 py-0.5 font-mono text-xs text-[var(--md-sys-color-on-surface)]">
                              {formatIdOutput(firstSnowflake.hex, { uppercase, kind: "snowflake" })}
                            </code>
                            <SendToMenu
                              value={snowflakeHexTxt}
                              source={t("sendSnowflakeHexSource")}
                              filename="snowflake-hex.txt"
                              compact
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-1.5 font-mono text-[11px] sm:grid-cols-5">
                          <div className="rounded-lg bg-[var(--md-sys-color-surface-container-high)] p-2">
                            <div className="text-[10px] text-[var(--md-sys-color-on-surface-variant)]">
                              {t("snowflakeBitSign")}
                            </div>
                            <div className="mt-0.5 font-semibold text-[var(--md-sys-color-on-surface)]">
                              {firstSnowflake.binarySegments.sign}
                            </div>
                          </div>
                          <div className="rounded-lg bg-[var(--md-sys-color-primary-container)] p-2 text-[var(--md-sys-color-on-primary-container)] sm:col-span-2">
                            <div className="text-[10px] opacity-85">{t("snowflakeBitTime")}</div>
                            <div className="mt-0.5 break-all font-semibold">
                              {firstSnowflake.binarySegments.timestamp}
                            </div>
                          </div>
                          <div className="rounded-lg bg-[var(--md-sys-color-secondary-container)] p-2 text-[var(--md-sys-color-on-secondary-container)]">
                            <div className="text-[10px] opacity-85">
                              {t("snowflakeBitDc")} / {t("snowflakeBitWorker")}
                            </div>
                            <div className="mt-0.5 font-semibold">
                              {firstSnowflake.binarySegments.datacenter}{" "}
                              {firstSnowflake.binarySegments.worker}
                            </div>
                          </div>
                          <div className="rounded-lg bg-[var(--md-sys-color-tertiary-container)] p-2 text-[var(--md-sys-color-on-tertiary-container)]">
                            <div className="text-[10px] opacity-85">{t("snowflakeBitSeq")}</div>
                            <div className="mt-0.5 font-semibold">
                              {firstSnowflake.binarySegments.sequence}
                            </div>
                          </div>
                        </div>

                        {firstSnowflake.exceedsJsSafeInteger && (
                          <p className="text-xs text-[var(--md-sys-color-primary)]">
                            {t("snowflakeSafeIntWarn")}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Generated Items List */}
                    <div className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
                      {formattedRows.map((row) => {
                        const copyKey = `row-${row.index}`
                        return (
                          <div
                            key={row.index}
                            className="flex items-center justify-between gap-2 rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] px-3 py-2"
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="text-xs tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                                  #{row.index}
                                </span>
                                <code className="break-all font-mono text-sm text-[var(--md-sys-color-on-surface)]">
                                  {row.id}
                                </code>
                              </div>
                              {row.extra && (
                                <p className="truncate pl-6 font-mono text-xs text-[var(--md-sys-color-on-surface-variant)]">
                                  {row.extra}
                                </p>
                              )}
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 shrink-0"
                              aria-label={`${t("copy")} #${row.index}`}
                              onClick={() => copyWithFeedback(row.id, copyKey)}
                            >
                              {copiedMap[copyKey] ? (
                                <Check className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                              ) : (
                                <Copy className="h-4 w-4" />
                              )}
                            </Button>
                          </div>
                        )
                      })}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* ===================== TAB 2: INSPECT & DECODE ===================== */}
        <TabsContent value="inspect" className="space-y-5">
          <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base text-[var(--md-sys-color-on-surface)]">
                  {t("inspectInputTitle")}
                </CardTitle>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="gap-1.5"
                    onClick={() => {
                      setInspectInput(MIXED_INSPECT_SAMPLE)
                      setConvertedMap({})
                      setReferenceNowMs(Date.now())
                    }}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {t("loadMixedSample")}
                  </Button>
                  {inspectInput && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="gap-1.5"
                      onClick={() => {
                        setInspectInput("")
                        setConvertedMap({})
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t("clear")}
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor={`${fieldId}-inspect-input`} className="sr-only">
                  {t("inspectInputLabel")}
                </Label>
                <Textarea
                  id={`${fieldId}-inspect-input`}
                  rows={5}
                  value={inspectInput}
                  placeholder={t("inspectInputPlaceholder")}
                  data-primary-input="true"
                  className="font-mono text-sm"
                  onChange={(e) => {
                    setInspectInput(e.target.value)
                    setConvertedMap({})
                    setReferenceNowMs(Date.now())
                  }}
                />
              </div>

              {/* Live Snowflake Epoch Switcher */}
              <div className="flex flex-col gap-3 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] p-3 sm:flex-row sm:items-end">
                <div className="flex-1 space-y-1.5">
                  <Label htmlFor={`${fieldId}-inspect-epoch`} className="text-xs">
                    {t("inspectEpochLabel")}
                  </Label>
                  <Select
                    value={inspectEpochPreset}
                    onValueChange={(value) => {
                      const preset = value as SnowflakeEpochPreset
                      setInspectEpochPreset(preset)
                      if (preset === "twitter") {
                        setInspectCustomEpoch(SNOWFLAKE_EPOCHS.twitter.toString())
                      } else if (preset === "discord") {
                        setInspectCustomEpoch(SNOWFLAKE_EPOCHS.discord.toString())
                      }
                    }}
                  >
                    <SelectTrigger id={`${fieldId}-inspect-epoch`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="twitter">{t("snowflakeEpochTwitter")}</SelectItem>
                      <SelectItem value="discord">{t("snowflakeEpochDiscord")}</SelectItem>
                      <SelectItem value="custom">{t("snowflakeEpochCustom")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {inspectEpochPreset === "custom" && (
                  <div className="flex-1 space-y-1.5">
                    <Label htmlFor={`${fieldId}-inspect-custom-epoch`} className="text-xs">
                      {t("snowflakeEpochCustomLabel")}
                    </Label>
                    <Input
                      id={`${fieldId}-inspect-custom-epoch`}
                      value={inspectCustomEpoch}
                      placeholder={t("snowflakeEpochCustomPlaceholder")}
                      className="font-mono text-sm"
                      onChange={(e) => setInspectCustomEpoch(e.target.value)}
                    />
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Inspect Results */}
          {inspectEvaluation.kind === "empty" && (
            <div className="rounded-xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-8 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
              {t("inspectEmpty")}
            </div>
          )}

          {inspectEvaluation.kind === "error" && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl bg-[var(--md-sys-color-error-container)] p-4 text-sm text-[var(--md-sys-color-on-error-container)]"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{t(`error_${inspectEvaluation.code}`)}</span>
            </div>
          )}

          {inspectEvaluation.kind === "ok" && (
            <div className="space-y-4">
              {/* Summary Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] px-4 py-2.5">
                <span className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                  {t("inspectSummary")
                    .replace("{total}", String(inspectEvaluation.summary.totalCount))
                    .replace("{valid}", String(inspectEvaluation.summary.validCount))
                    .replace("{invalid}", String(inspectEvaluation.summary.invalidCount))}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="gap-1.5"
                    onClick={handleDownloadInspectCsv}
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t("inspectExportCsv")}
                  </Button>
                  <SendToMenu
                    value={inspectCsv}
                    source={t("sendInspectCsvSource")}
                    filename="id-inspect-report.csv"
                    compact
                  />
                </div>
              </div>

              {/* Per-line Result Cards */}
              <div className="space-y-3">
                {inspectEvaluation.summary.items.map(({ lineNumber, result }) => {
                  if (!result.ok) {
                    return (
                      <Card
                        key={lineNumber}
                        className="border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)]"
                      >
                        <CardContent className="flex items-start gap-3 p-4">
                          <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--md-sys-color-on-error-container)]" />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge
                                variant="secondary"
                                className="bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-error)]"
                              >
                                {t("inspectLineBadge").replace("{line}", String(lineNumber))}
                              </Badge>
                              <code className="break-all font-mono text-sm text-[var(--md-sys-color-on-error-container)]">
                                {result.raw}
                              </code>
                            </div>
                            <p className="text-xs text-[var(--md-sys-color-on-error-container)]">
                              {t(`inspectError_${result.errorCode}`)}
                            </p>
                          </div>
                        </CardContent>
                      </Card>
                    )
                  }

                  const converted = convertedMap[lineNumber]

                  return (
                    <Card
                      key={lineNumber}
                      className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]"
                    >
                      <CardContent className="space-y-4 p-4">
                        {/* Card Top Row */}
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge
                                variant="secondary"
                                className="bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                              >
                                {t("inspectLineBadge").replace("{line}", String(lineNumber))}
                              </Badge>
                              <Badge className="gap-1 bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] hover:bg-[var(--md-sys-color-primary-container)]">
                                <CheckCircle2 className="h-3 w-3" />
                                {result.label}
                              </Badge>
                              {result.exceedsJsSafeInteger && (
                                <Badge
                                  variant="secondary"
                                  className="bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)]"
                                >
                                  BigInt &gt; 2⁵³-1
                                </Badge>
                              )}
                            </div>
                            <code className="block break-all font-mono text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                              {result.normalized}
                            </code>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-8 gap-1.5"
                              onClick={() => copyWithFeedback(result.normalized, `ins-${lineNumber}`)}
                            >
                              {copiedMap[`ins-${lineNumber}`] ? (
                                <Check className="h-3.5 w-3.5 text-[var(--md-sys-color-primary)]" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                              {copiedMap[`ins-${lineNumber}`] ? t("copied") : t("copy")}
                            </Button>

                            {result.v1v6Counterpart && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                className="h-8 gap-1.5"
                                onClick={() => handleConvertV1V6(lineNumber, result)}
                              >
                                <ArrowRightLeft className="h-3.5 w-3.5" />
                                {result.v1v6Counterpart.targetVersion === 6
                                  ? t("inspectV1ToV6Btn")
                                  : t("inspectV6ToV1Btn")}
                              </Button>
                            )}
                          </div>
                        </div>

                        {/* Metadata & Timestamp Grid */}
                        <div className="grid gap-3 md:grid-cols-2">
                          <div className="space-y-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] p-3 text-xs">
                            <div className="flex items-center gap-1.5 font-semibold text-[var(--md-sys-color-on-surface)]">
                              <Clock className="h-3.5 w-3.5 text-[var(--md-sys-color-primary)]" />
                              {result.timestamp ? t("inspectUtcIso") : t("inspectVersion")}
                            </div>

                            {result.timestamp ? (
                              <dl className="space-y-1.5">
                                <div className="flex justify-between gap-2">
                                  <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                                    {t("inspectUtcIso")}
                                  </dt>
                                  <dd className="font-mono font-medium text-[var(--md-sys-color-on-surface)]">
                                    {result.timestamp.utcIso}
                                  </dd>
                                </div>
                                <div className="flex justify-between gap-2">
                                  <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                                    {t("inspectLocalTime")}
                                  </dt>
                                  <dd className="text-right font-mono text-[var(--md-sys-color-on-surface)]">
                                    {result.timestamp.localReadable}
                                  </dd>
                                </div>
                                <div className="flex justify-between gap-2">
                                  <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                                    {t("inspectUnixMs")}
                                  </dt>
                                  <dd className="font-mono text-[var(--md-sys-color-on-surface)]">
                                    {result.timestamp.unixMsBigInt}
                                  </dd>
                                </div>
                                <div className="flex justify-between gap-2">
                                  <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                                    {t("inspectUnixSec")}
                                  </dt>
                                  <dd className="font-mono text-[var(--md-sys-color-on-surface)]">
                                    {result.timestamp.unixSeconds}
                                  </dd>
                                </div>
                                <div className="flex justify-between gap-2">
                                  <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                                    {t("inspectRelative")}
                                  </dt>
                                  <dd className="font-medium text-[var(--md-sys-color-primary)]">
                                    {formatRelativeTime(
                                      result.timestamp.unixMs,
                                      referenceNowMs,
                                      locale,
                                    )}
                                  </dd>
                                </div>
                                <div className="pt-1">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 gap-1 px-2 text-xs text-[var(--md-sys-color-primary)]"
                                    onClick={() =>
                                      openInTool(
                                        "time",
                                        result.timestamp!.unixMsBigInt,
                                        `${t("title")} #${lineNumber}`,
                                      )
                                    }
                                  >
                                    <Clock className="h-3 w-3" />
                                    {t("inspectSendTimestampToTime")}
                                  </Button>
                                </div>
                              </dl>
                            ) : (
                              <p className="text-[var(--md-sys-color-on-surface-variant)]">
                                {t("inspectNoTimestamp")}
                              </p>
                            )}
                          </div>

                          {/* Internal Fields Breakdown */}
                          <div className="space-y-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container)] p-3 text-xs">
                            <div className="flex items-center gap-1.5 font-semibold text-[var(--md-sys-color-on-surface)]">
                              <Hash className="h-3.5 w-3.5 text-[var(--md-sys-color-primary)]" />
                              {t("inspectFieldsTitle")}
                            </div>
                            <dl className="space-y-1.5">
                              <div className="flex justify-between gap-2">
                                <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                                  {t("inspectVersion")}
                                </dt>
                                <dd className="font-mono text-[var(--md-sys-color-on-surface)]">
                                  {result.version}
                                </dd>
                              </div>
                              <div className="flex justify-between gap-2">
                                <dt className="text-[var(--md-sys-color-on-surface-variant)]">
                                  {t("inspectVariant")}
                                </dt>
                                <dd className="text-right font-mono text-[var(--md-sys-color-on-surface)]">
                                  {result.variant}
                                </dd>
                              </div>
                              {result.fields.map((field) => (
                                <div key={field.key} className="flex justify-between gap-2">
                                  <dt className="shrink-0 text-[var(--md-sys-color-on-surface-variant)]">
                                    {formatFieldLabel(field.key)}
                                    {field.bits ? ` (${field.bits})` : ""}
                                  </dt>
                                  <dd className="min-w-0 break-all text-right font-mono text-[var(--md-sys-color-on-surface)]">
                                    {field.value}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          </div>
                        </div>

                        {/* Snowflake 64-bit Binary Segments */}
                        {result.binarySegments && (
                          <div className="grid grid-cols-1 gap-1.5 font-mono text-[11px] sm:grid-cols-5">
                            <div className="rounded-lg bg-[var(--md-sys-color-surface-container-high)] p-2">
                              <div className="text-[10px] text-[var(--md-sys-color-on-surface-variant)]">
                                {t("snowflakeBitSign")}
                              </div>
                              <div className="font-semibold text-[var(--md-sys-color-on-surface)]">
                                {result.binarySegments.sign}
                              </div>
                            </div>
                            <div className="rounded-lg bg-[var(--md-sys-color-primary-container)] p-2 text-[var(--md-sys-color-on-primary-container)] sm:col-span-2">
                              <div className="text-[10px] opacity-85">{t("snowflakeBitTime")}</div>
                              <div className="break-all font-semibold">
                                {result.binarySegments.timestamp}
                              </div>
                            </div>
                            <div className="rounded-lg bg-[var(--md-sys-color-secondary-container)] p-2 text-[var(--md-sys-color-on-secondary-container)]">
                              <div className="text-[10px] opacity-85">
                                {t("snowflakeBitDc")} / {t("snowflakeBitWorker")}
                              </div>
                              <div className="font-semibold">
                                {result.binarySegments.datacenter} {result.binarySegments.worker}
                              </div>
                            </div>
                            <div className="rounded-lg bg-[var(--md-sys-color-tertiary-container)] p-2 text-[var(--md-sys-color-on-tertiary-container)]">
                              <div className="text-[10px] opacity-85">{t("snowflakeBitSeq")}</div>
                              <div className="font-semibold">{result.binarySegments.sequence}</div>
                            </div>
                          </div>
                        )}

                        {/* UUID v1 <-> v6 Lossless Converted Panel */}
                        {converted && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--md-sys-color-primary)] bg-[var(--md-sys-color-primary-container)] px-3 py-2.5 text-[var(--md-sys-color-on-primary-container)]">
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="text-xs font-semibold text-[var(--md-sys-color-on-primary-container)]">
                                {t("inspectConvertedLabel").replace(
                                  "{version}",
                                  String(converted.version),
                                )}
                              </div>
                              <code className="block break-all font-mono text-sm text-[var(--md-sys-color-on-primary-container)]">
                                {converted.value}
                              </code>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-8 gap-1"
                                onClick={() =>
                                  copyWithFeedback(converted.value, `conv-${lineNumber}`)
                                }
                              >
                                {copiedMap[`conv-${lineNumber}`] ? (
                                  <Check className="h-3.5 w-3.5 text-[var(--md-sys-color-primary)]" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                                {copiedMap[`conv-${lineNumber}`] ? t("copied") : t("copy")}
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                className="h-8"
                                onClick={() => {
                                  setInspectInput(converted.value)
                                  setConvertedMap({})
                                  setReferenceNowMs(Date.now())
                                }}
                              >
                                {t("inspectInspectConverted")}
                              </Button>
                              <SendToMenu
                                value={converted.value}
                                source={`${t("sendConvertedSource")} #${lineNumber}`}
                                filename={`uuid-v${converted.version}.txt`}
                                compact
                              />
                            </div>
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  )
                })}
              </div>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
