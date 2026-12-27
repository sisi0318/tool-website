"use client"

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react"
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileKey2,
  FileUp,
  Fingerprint,
  KeyRound,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  XCircle,
} from "lucide-react"

import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolActivity } from "@/components/tool-activity"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NumberInput } from "@/components/ui/number-input"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useOpenInTool } from "@/hooks/use-open-in-tool"
import { useTranslations } from "@/hooks/use-translations"
import { bytesToHex } from "@/lib/binary"
import { copyTextToClipboard } from "@/lib/clipboard"
import { takeInputFiles } from "@/lib/file-input"
import {
  convertKeyMaterialInWorker,
  generateKeypairInWorker,
  generateX509InWorker,
  probeEd25519InWorker,
  signJwtInWorker,
  verifyJwtInWorker,
} from "@/lib/jwt-cert-studio-client"
import {
  bytesToBase64Url,
  detectDerToPem,
  generateRandomBytes,
  HMAC_JWT_ALGORITHMS,
  JWT_ALGORITHMS,
  JWT_CERT_STUDIO_LIMITS,
  JwtCertStudioError,
  type Ed25519Capability,
  type GenerateX509Result,
  type HmacSecretEncoding,
  type JwtAlgorithm,
  type JwtCertStudioErrorCode,
  type KeypairAlgorithmId,
  type KeypairBundleResult,
  type RsaJwkAlgMode,
  type SanEntryInput,
  type SignJwtResult,
  type VerifyDiagnosticCode,
  type VerifyJwtResult,
  type X509ExtendedKeyUsageOption,
  type X509GenerateMode,
  type X509HashAlg,
  type X509KeyUsageOption,
  type X509RsaPadding,
} from "@/lib/jwt-cert-studio-tools"
import { downloadBlob } from "@/lib/object-url"
import { readTextFile, TextFileError } from "@/lib/text-file"
import { transferText } from "@/lib/tool-transfer"
import { zhJwtCertStudio } from "@/lib/translations/zh-namespaces/jwtCertStudio"

type StudioTab = "keypair" | "cert" | "jwt"
type JwtSubMode = "sign" | "verify"
type ActiveTaskKind = "keypair" | "cert" | "jwt-sign" | "jwt-verify"

const KEY_USAGES_ORDER: readonly X509KeyUsageOption[] = [
  "digitalSignature",
  "nonRepudiation",
  "keyEncipherment",
  "dataEncipherment",
  "keyAgreement",
  "keyCertSign",
  "cRLSign",
]

const EKU_ORDER: readonly X509ExtendedKeyUsageOption[] = [
  "serverAuth",
  "clientAuth",
  "codeSigning",
  "emailProtection",
  "timeStamping",
  "ocspSigning",
]

const SAMPLE_PUBLIC_JWK = JSON.stringify(
  {
    kty: "EC",
    crv: "P-256",
    x: "W2y92Dg7WjrM7VnUDOuwpgCSgjcQWKmJiNYzSNBPGVc",
    y: "AYF44x01nt0CevPy4i8ouF-jVbyAYt9pjZyEDjQ1u94",
    use: "sig",
    alg: "ES256",
    kid: "demo-ec-p256",
  },
  null,
  2,
)

const SAMPLE_JWKS = JSON.stringify(
  {
    keys: [
      {
        kty: "EC",
        crv: "P-256",
        x: "W2y92Dg7WjrM7VnUDOuwpgCSgjcQWKmJiNYzSNBPGVc",
        y: "AYF44x01nt0CevPy4i8ouF-jVbyAYt9pjZyEDjQ1u94",
        use: "sig",
        alg: "ES256",
        kid: "demo-ec-p256",
      },
      {
        kty: "EC",
        crv: "P-384",
        x: "zqd81B-CJahDIbqOVsv6TFOZYuJYzRu2pT-KzFqgF0lfjgCWTsyJhLvGY_H0iCdE",
        y: "eJRACrO307JJS-zawyhIVM2CnoN13s-vYpBwJM2ydy2n_9DfccwehdoZuj9rjgB6",
        use: "sig",
        alg: "ES384",
        kid: "demo-ec-p384",
      },
    ],
  },
  null,
  2,
)

const SAMPLE_ALG_NONE_JWT =
  "eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiJhdHRhY2tlciIsInJvbGUiOiJhZG1pbiJ9."

function defaultPayloadJson(): string {
  const now = Math.floor(Date.now() / 1000)
  return JSON.stringify(
    {
      sub: "user-12345",
      name: "Local Developer",
      iss: "https://auth.dev.local",
      aud: "api.dev.local",
      iat: now,
      exp: now + 3600,
    },
    null,
    2,
  )
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    return new Uint8Array(await blob.arrayBuffer())
  }
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"))
    reader.readAsArrayBuffer(blob)
  })
  return new Uint8Array(buffer)
}

function downloadTextArtifact(content: string, filename: string, mime = "text/plain;charset=utf-8"): void {
  downloadBlob(new Blob([content], { type: mime }), filename)
}

function isCompactJwtLike(text: string): boolean {
  const parts = text.trim().split(".")
  if (parts.length !== 3) return false
  return parts[0].length > 0 && parts[1].length > 0 && /^[A-Za-z0-9_-]+$/.test(parts[0]) && /^[A-Za-z0-9_-]+$/.test(parts[1]) && /^[A-Za-z0-9_-]*$/.test(parts[2])
}

function isHmacJwtAlg(alg: JwtAlgorithm): boolean {
  return HMAC_JWT_ALGORITHMS.includes(alg)
}

function mapKeyAlgToDefaultJwtAlg(bundle: KeypairBundleResult): JwtAlgorithm | null {
  return bundle.compatibleJwtAlgs[0] ?? null
}

function formatErrorMessage(
  error: unknown,
  t: (key: string) => string,
): { code: JwtCertStudioErrorCode | "operationFailed"; text: string } {
  if (error instanceof JwtCertStudioError) {
    const translated = t(`error_${error.code}`)
    return {
      code: error.code,
      text: error.detail ? `${translated} (${error.detail})` : translated,
    }
  }
  return {
    code: "operationFailed",
    text: error instanceof Error && error.message ? error.message : t("error_operationFailed"),
  }
}

interface ArtifactBlockProps {
  id: string
  label: string
  value: string
  rows?: number
  source: string
  copied: boolean
  onCopy: () => void
  copyLabel: string
  copiedLabel: string
  downloadLabel?: string
  onDownload?: () => void
  extraActions?: ReactNode
  masked?: boolean
  onToggleMask?: () => void
  revealLabel?: string
  hideLabel?: string
}

function ArtifactBlock({
  id,
  label,
  value,
  rows = 4,
  source,
  copied,
  onCopy,
  copyLabel,
  copiedLabel,
  downloadLabel,
  onDownload,
  extraActions,
  masked = false,
  onToggleMask,
  revealLabel,
  hideLabel,
}: ArtifactBlockProps) {
  const displayValue = masked ? "•".repeat(Math.min(96, Math.max(24, Math.floor(value.length / 4)))) : value
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={id} className="text-xs font-medium text-[var(--md-sys-color-on-surface)] sm:text-sm">
          {label}
        </Label>
        <div className="flex flex-wrap items-center gap-1.5">
          {onToggleMask && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              onClick={onToggleMask}
            >
              {masked ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              {masked ? revealLabel : hideLabel}
            </Button>
          )}
          {extraActions}
          {onDownload && downloadLabel && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              onClick={onDownload}
            >
              <Download className="h-3.5 w-3.5" />
              {downloadLabel}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            onClick={onCopy}
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? copiedLabel : copyLabel}
          </Button>
          <SendToMenu value={value} source={source} compact />
        </div>
      </div>
      <Textarea
        id={id}
        readOnly
        rows={rows}
        value={displayValue}
        className="resize-y bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs leading-5"
      />
    </div>
  )
}

export function JwtCertStudioPanel({
  embedded = false,
  onInspectCertificate,
}: {
  embedded?: boolean
  onInspectCertificate?: (pem: string) => void
}) {
  const t = useTranslations("jwtCertStudio", zhJwtCertStudio)
  const runtimeParams = useToolRuntimeParams()
  const isToolActive = useToolActivity()
  const openInTool = useOpenInTool()
  const fieldId = useId()

  const [activeTab, setActiveTab] = useState<StudioTab>("keypair")
  const [jwtMode, setJwtMode] = useState<JwtSubMode>("sign")
  const [edCapability, setEdCapability] = useState<Ed25519Capability | null>(null)

  // Monotonic task guard + AbortController shared across heavy crypto operations
  const taskSeqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const [runningTask, setRunningTask] = useState<ActiveTaskKind | null>(null)
  const runningTaskRef = useRef<ActiveTaskKind | null>(null)

  const [copiedMap, setCopiedMap] = useState<Record<string, boolean>>({})
  const copyTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({})

  // Tab 1: Keypair & JWK Studio state
  const [kpAlgorithm, setKpAlgorithm] = useState<KeypairAlgorithmId>("ecdsa-p256")
  const [kpRsaJwkAlg, setKpRsaJwkAlg] = useState<RsaJwkAlgMode>("none")
  const [kpImportInput, setKpImportInput] = useState("")
  const [kpJwksKeyIndex, setKpJwksKeyIndex] = useState(0)
  const [kpShowPrivate, setKpShowPrivate] = useState(false)
  const [kpResult, setKpResult] = useState<KeypairBundleResult | null>(null)
  const [kpError, setKpError] = useState<string | null>(null)

  // Tab 2: X.509 Cert & CSR state
  const [certMode, setCertMode] = useState<X509GenerateMode>("both")
  const [certKeySource, setCertKeySource] = useState<"generate" | "import">("generate")
  const [certKeyAlgorithm, setCertKeyAlgorithm] = useState<KeypairAlgorithmId>("ecdsa-p256")
  const [certExistingKey, setCertExistingKey] = useState("")
  const [certRsaPadding, setCertRsaPadding] = useState<X509RsaPadding>("pkcs1")
  const [certHashAlg, setCertHashAlg] = useState<X509HashAlg>("SHA-256")
  const [certCn, setCertCn] = useState("localhost")
  const [certOrg, setCertOrg] = useState("Local Dev Studio")
  const [certOu, setCertOu] = useState("")
  const [certCountry, setCertCountry] = useState("CN")
  const [sanEntries, setSanEntries] = useState<SanEntryInput[]>([
    { type: "dns", value: "localhost" },
    { type: "ip", value: "127.0.0.1" },
    { type: "ip", value: "::1" },
  ])
  const [newSanType, setNewSanType] = useState<"auto" | "dns" | "ip">("auto")
  const [newSanValue, setNewSanValue] = useState("")
  const [certValidityDays, setCertValidityDays] = useState(365)
  const [certIsCa, setCertIsCa] = useState(false)
  const [certPathLengthText, setCertPathLengthText] = useState("")
  const [certKeyUsages, setCertKeyUsages] = useState<X509KeyUsageOption[]>([
    "digitalSignature",
    "keyEncipherment",
  ])
  const [certEkus, setCertEkus] = useState<X509ExtendedKeyUsageOption[]>([
    "serverAuth",
    "clientAuth",
  ])
  const [certShowPrivate, setCertShowPrivate] = useState(false)
  const [certResult, setCertResult] = useState<GenerateX509Result | null>(null)
  const [certError, setCertError] = useState<string | null>(null)

  // Tab 3A: JWT Sign state
  const [jwtSignAlg, setJwtSignAlg] = useState<JwtAlgorithm>("HS256")
  const [jwtHeaderJson, setJwtHeaderJson] = useState(() =>
    JSON.stringify({ alg: "HS256", typ: "JWT" }, null, 2),
  )
  const [jwtPayloadJson, setJwtPayloadJson] = useState(defaultPayloadJson)
  const [jwtHmacSecret, setJwtHmacSecret] = useState("local-dev-secret-change-in-production-32bytes")
  const [jwtHmacEncoding, setJwtHmacEncoding] = useState<HmacSecretEncoding>("utf8")
  const [jwtSignPrivateKey, setJwtSignPrivateKey] = useState("")
  const [jwtAutoSyncKid, setJwtAutoSyncKid] = useState(true)
  const [jwtSignResult, setJwtSignResult] = useState<SignJwtResult | null>(null)
  const [jwtSignError, setJwtSignError] = useState<string | null>(null)

  // Tab 3B: JWT Verify state
  const [jwtVerifyToken, setJwtVerifyToken] = useState("")
  const [jwtVerifyKey, setJwtVerifyKey] = useState("")
  const [jwtVerifyHmacEncoding, setJwtVerifyHmacEncoding] = useState<HmacSecretEncoding>("utf8")
  const [jwtExpectedAlg, setJwtExpectedAlg] = useState<JwtAlgorithm | "any">("any")
  const [jwtExpectedIss, setJwtExpectedIss] = useState("")
  const [jwtExpectedAud, setJwtExpectedAud] = useState("")
  const [jwtClockSkew, setJwtClockSkew] = useState(0)
  const [jwtVerifyResult, setJwtVerifyResult] = useState<VerifyJwtResult | null>(null)
  const [jwtVerifyError, setJwtVerifyError] = useState<string | null>(null)

  const setTaskState = useCallback((kind: ActiveTaskKind | null) => {
    runningTaskRef.current = kind
    setRunningTask(kind)
  }, [])

  const supersedeActiveTask = useCallback((): number => {
    const nextSeq = ++taskSeqRef.current
    abortRef.current?.abort()
    abortRef.current = null
    setTaskState(null)
    return nextSeq
  }, [setTaskState])

  const supersedeSectionTask = useCallback(
    (section: ActiveTaskKind) => {
      if (runningTaskRef.current === section) {
        supersedeActiveTask()
      }
    },
    [supersedeActiveTask],
  )

  const invalidateKeypairOutput = useCallback(() => {
    supersedeSectionTask("keypair")
    setKpResult(null)
    setKpError(null)
  }, [supersedeSectionTask])

  const invalidateCertOutput = useCallback(() => {
    supersedeSectionTask("cert")
    setCertResult(null)
    setCertError(null)
  }, [supersedeSectionTask])

  const invalidateJwtSignOutput = useCallback(() => {
    supersedeSectionTask("jwt-sign")
    setJwtSignResult(null)
    setJwtSignError(null)
  }, [supersedeSectionTask])

  const invalidateJwtVerifyOutput = useCallback(() => {
    supersedeSectionTask("jwt-verify")
    setJwtVerifyResult(null)
    setJwtVerifyError(null)
  }, [supersedeSectionTask])

  // Probe Web Crypto Ed25519 support on mount
  useEffect(() => {
    let active = true
    void probeEd25519InWorker()
      .then((cap) => {
        if (active) setEdCapability(cap)
      })
      .catch(() => {
        if (active) {
          setEdCapability({
            supported: false,
            webCryptoAvailable: Boolean(globalThis.crypto?.subtle),
          })
        }
      })
    return () => {
      active = false
    }
  }, [])

  // Cleanup on unmount or workspace deactivation
  useEffect(() => {
    const timers = copyTimersRef.current
    const seqRef = taskSeqRef
    const activeAbort = abortRef
    return () => {
      Object.values(timers).forEach(clearTimeout)
      seqRef.current += 1
      activeAbort.current?.abort()
      activeAbort.current = null
    }
  }, [])

  useEffect(() => {
    if (!isToolActive) {
      supersedeActiveTask()
    }
  }, [isToolActive, supersedeActiveTask])

  const handleInspectCertificate = useCallback(
    (pem: string) => {
      if (onInspectCertificate) {
        onInspectCertificate(pem)
      } else {
        openInTool("certificate", pem, t("title"))
      }
    },
    [onInspectCertificate, openInTool, t],
  )

  // Sync URL ?feature= parameter from workspace search
  useEffect(() => {
    const feature = runtimeParams?.feature?.toLowerCase().trim()
    if (!feature) return
    if (feature === "keypair" || feature.includes("jwk") || feature.includes("密钥")) {
      setActiveTab("keypair")
    } else if (feature === "cert" || feature.includes("x509") || feature.includes("csr") || feature.includes("证书")) {
      setActiveTab("cert")
    } else if (feature === "jwt-sign" || feature.includes("签发")) {
      setActiveTab("jwt")
      setJwtMode("sign")
    } else if (feature === "jwt-verify" || feature.includes("jwt") || feature.includes("验签")) {
      setActiveTab("jwt")
      setJwtMode("verify")
    }
  }, [runtimeParams?.feature])

  const handleCopy = useCallback(async (key: string, text: string) => {
    if (!(await copyTextToClipboard(text))) return
    if (copyTimersRef.current[key]) {
      clearTimeout(copyTimersRef.current[key])
    }
    setCopiedMap((prev) => ({ ...prev, [key]: true }))
    copyTimersRef.current[key] = setTimeout(() => {
      setCopiedMap((prev) => ({ ...prev, [key]: false }))
    }, 1800)
  }, [])

  const runConvertKey = useCallback(
    async (rawInput: string, keyIndex = 0) => {
      const seq = supersedeActiveTask()
      const controller = new AbortController()
      abortRef.current = controller
      setTaskState("keypair")
      setKpError(null)
      setKpResult(null)

      try {
        const result = await convertKeyMaterialInWorker(
          { input: rawInput, keyIndex },
          { signal: controller.signal },
        )
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        setKpResult(result)
      } catch (error) {
        if (taskSeqRef.current !== seq || controller.signal.aborted) return
        if (error instanceof JwtCertStudioError && error.code === "cancelled") return
        setKpError(formatErrorMessage(error, t).text)
      } finally {
        if (taskSeqRef.current === seq) {
          abortRef.current = null
          setTaskState(null)
        }
      }
    },
    [setTaskState, supersedeActiveTask, t],
  )

  const runGenerateKeypair = useCallback(async () => {
    const seq = supersedeActiveTask()
    const controller = new AbortController()
    abortRef.current = controller
    setTaskState("keypair")
    setKpError(null)
    setKpResult(null)

    try {
      const result = await generateKeypairInWorker(
        {
          algorithm: kpAlgorithm,
          rsaJwkAlg: kpAlgorithm.startsWith("rsa-") ? kpRsaJwkAlg : undefined,
        },
        { signal: controller.signal },
      )
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setKpResult(result)
    } catch (error) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      if (error instanceof JwtCertStudioError && error.code === "cancelled") return
      setKpError(formatErrorMessage(error, t).text)
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setTaskState(null)
      }
    }
  }, [kpAlgorithm, kpRsaJwkAlg, setTaskState, supersedeActiveTask, t])

  const routeIncomingText = useCallback(
    (incomingText: string) => {
      const trimmed = incomingText.trim()
      if (!trimmed) return

      if (isCompactJwtLike(trimmed)) {
        supersedeActiveTask()
        setActiveTab("jwt")
        setJwtMode("verify")
        setJwtVerifyToken(trimmed)
        setJwtVerifyResult(null)
        setJwtVerifyError(null)
        return
      }

      const hasKeyOrCsrPem =
        /-----BEGIN (?:[A-Z0-9 ]*PRIVATE KEY|PUBLIC KEY|CERTIFICATE REQUEST|NEW CERTIFICATE REQUEST)-----/.test(
          trimmed,
        )
      if (!hasKeyOrCsrPem && trimmed.includes("-----BEGIN CERTIFICATE-----")) {
        supersedeActiveTask()
        setActiveTab("jwt")
        setJwtMode("verify")
        setJwtVerifyKey(trimmed)
        setJwtVerifyResult(null)
        setJwtVerifyError(null)
        return
      }

      if (
        trimmed.includes("-----BEGIN ") ||
        trimmed.startsWith("{")
      ) {
        if (trimmed.startsWith("{")) {
          try {
            const parsed = JSON.parse(trimmed) as unknown
            if (
              parsed &&
              typeof parsed === "object" &&
              !Array.isArray(parsed) &&
              !("kty" in parsed) &&
              !("keys" in parsed)
            ) {
              // Plain JSON payload transferred from e.g. /tools/json
              supersedeActiveTask()
              setActiveTab("jwt")
              setJwtMode("sign")
              setJwtPayloadJson(JSON.stringify(parsed, null, 2))
              setJwtSignResult(null)
              setJwtSignError(null)
              return
            }
          } catch {
            // Fall through to keypair import so JSON syntax error surfaces cleanly
          }
        }
        setActiveTab("keypair")
        setKpImportInput(trimmed)
        setKpJwksKeyIndex(0)
        void runConvertKey(trimmed, 0)
        return
      }

      setActiveTab("keypair")
      setKpImportInput(trimmed)
      invalidateKeypairOutput()
    },
    [invalidateKeypairOutput, runConvertKey, supersedeActiveTask],
  )

  const readKeyOrCertFileAsText = useCallback(async (file: File): Promise<string> => {
    if (file.size > JWT_CERT_STUDIO_LIMITS.maxInputChars) {
      throw new JwtCertStudioError("inputTooLarge", "Input file exceeds 512 KB limit")
    }
    let cachedBytes: Uint8Array | null = null
    try {
      if (typeof file.arrayBuffer === "function") {
        return await readTextFile(file, JWT_CERT_STUDIO_LIMITS.maxInputChars)
      }
      cachedBytes = await readBlobBytes(file)
      const blobProxy = {
        size: cachedBytes.byteLength,
        arrayBuffer: async () => Uint8Array.from(cachedBytes!).buffer,
      } as Blob
      return await readTextFile(blobProxy, JWT_CERT_STUDIO_LIMITS.maxInputChars)
    } catch (error) {
      if (error instanceof TextFileError && error.code === "tooLarge") {
        throw new JwtCertStudioError("inputTooLarge", "Input file exceeds 512 KB limit")
      }
      if (!(error instanceof TextFileError)) {
        throw error
      }
      const bytes = cachedBytes ?? (await readBlobBytes(file))
      const detectedPem = await detectDerToPem(bytes)
      if (!detectedPem) {
        throw new JwtCertStudioError(
          "invalidPem",
          "Binary file is not a valid ASN.1 DER certificate, CSR, or key",
        )
      }
      return detectedPem
    }
  }, [])

  const handleIncomingFilePayload = useCallback(
    async (file: File) => {
      try {
        const text = await readKeyOrCertFileAsText(file)
        routeIncomingText(text)
      } catch (error) {
        supersedeActiveTask()
        setActiveTab("keypair")
        setKpResult(null)
        setKpError(formatErrorMessage(error, t).text)
      }
    },
    [readKeyOrCertFileAsText, routeIncomingText, supersedeActiveTask, t],
  )

  // Unwrap transfer.value (supports JWT strings, PEM keys/certs, JWK/JWKS JSON, and Files)
  useIncomingInput((transfer) => {
    const text = transferText(transfer.value)
    if (text !== null) {
      routeIncomingText(text)
      return
    }
    if (transfer.value instanceof File) {
      void handleIncomingFilePayload(transfer.value)
    }
  })

  const handleLoadKeyFile = async (
    event: ChangeEvent<HTMLInputElement>,
    target: "keypair" | "verifyKey",
  ) => {
    const [file] = takeInputFiles(event)
    if (!file) return
    try {
      const content = await readKeyOrCertFileAsText(file)
      if (target === "keypair") {
        setKpImportInput(content)
        setKpJwksKeyIndex(0)
        void runConvertKey(content, 0)
      } else {
        setJwtVerifyKey(content)
        invalidateJwtVerifyOutput()
      }
    } catch (error) {
      const message = formatErrorMessage(error, t).text
      if (target === "keypair") {
        invalidateKeypairOutput()
        setKpError(message)
      } else {
        invalidateJwtVerifyOutput()
        setJwtVerifyError(message)
      }
    }
  }

  const runGenerateCert = async () => {
    const seq = supersedeActiveTask()
    const controller = new AbortController()
    abortRef.current = controller
    setTaskState("cert")
    setCertError(null)
    setCertResult(null)

    const trimmedPathLen = certPathLengthText.trim()
    let parsedPathLen: number | undefined
    if (certIsCa && trimmedPathLen !== "") {
      const num = Number(trimmedPathLen)
      if (!Number.isInteger(num) || num < 0 || num > JWT_CERT_STUDIO_LIMITS.maxPathLength) {
        if (taskSeqRef.current === seq) {
          setCertError(t("error_invalidPathLength"))
          abortRef.current = null
          setTaskState(null)
        }
        return
      }
      parsedPathLen = num
    }

    try {
      const result = await generateX509InWorker(
        {
          mode: certMode,
          keySource: certKeySource,
          keyAlgorithm: certKeyAlgorithm,
          existingPrivateKeyPem: certKeySource === "import" ? certExistingKey : undefined,
          rsaPadding: certRsaPadding,
          hashAlgorithm: certHashAlg,
          subject: {
            commonName: certCn,
            organization: certOrg,
            organizationalUnit: certOu,
            country: certCountry,
          },
          sanEntries: sanEntries.filter((entry) => entry.value.trim().length > 0),
          validityDays: certValidityDays,
          basicConstraints: {
            ca: certIsCa,
            pathLength: parsedPathLen,
          },
          keyUsages: certKeyUsages,
          extendedKeyUsages: certEkus,
        },
        { signal: controller.signal },
      )
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setCertResult(result)
    } catch (error) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      if (error instanceof JwtCertStudioError && error.code === "cancelled") return
      setCertError(formatErrorMessage(error, t).text)
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setTaskState(null)
      }
    }
  }

  const runSignJwt = async () => {
    const seq = supersedeActiveTask()
    const controller = new AbortController()
    abortRef.current = controller
    setTaskState("jwt-sign")
    setJwtSignError(null)
    setJwtSignResult(null)

    try {
      const result = await signJwtInWorker(
        {
          algorithm: jwtSignAlg,
          headerJson: jwtHeaderJson,
          payloadJson: jwtPayloadJson,
          hmacSecret: isHmacJwtAlg(jwtSignAlg) ? jwtHmacSecret : undefined,
          hmacEncoding: isHmacJwtAlg(jwtSignAlg) ? jwtHmacEncoding : undefined,
          privateKeyInput: !isHmacJwtAlg(jwtSignAlg) ? jwtSignPrivateKey : undefined,
          autoSyncKid: jwtAutoSyncKid,
        },
        { signal: controller.signal },
      )
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setJwtSignResult(result)
    } catch (error) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      if (error instanceof JwtCertStudioError && error.code === "cancelled") return
      setJwtSignError(formatErrorMessage(error, t).text)
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setTaskState(null)
      }
    }
  }

  const runVerifyJwt = async (overrideToken?: string, overrideKey?: string) => {
    const seq = supersedeActiveTask()
    const controller = new AbortController()
    abortRef.current = controller
    setTaskState("jwt-verify")
    setJwtVerifyError(null)
    setJwtVerifyResult(null)

    try {
      const result = await verifyJwtInWorker(
        {
          token: overrideToken ?? jwtVerifyToken,
          keyInput: overrideKey ?? jwtVerifyKey,
          hmacEncoding: jwtVerifyHmacEncoding,
          expectedAlgorithm: jwtExpectedAlg,
          expectedIss: jwtExpectedIss,
          expectedAud: jwtExpectedAud,
          clockSkewSeconds: jwtClockSkew,
        },
        { signal: controller.signal },
      )
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setJwtVerifyResult(result)
    } catch (error) {
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      if (error instanceof JwtCertStudioError && error.code === "cancelled") return
      setJwtVerifyError(formatErrorMessage(error, t).text)
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setTaskState(null)
      }
    }
  }

  const handleJwtSignAlgChange = (nextAlg: JwtAlgorithm) => {
    setJwtSignAlg(nextAlg)
    invalidateJwtSignOutput()
    try {
      const parsed = JSON.parse(jwtHeaderJson) as unknown
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        setJwtHeaderJson(JSON.stringify({ ...parsed, alg: nextAlg }, null, 2))
        return
      }
    } catch {
      // Fallback to clean header
    }
    setJwtHeaderJson(JSON.stringify({ alg: nextAlg, typ: "JWT" }, null, 2))
  }

  const updatePayloadClaim = (updater: (obj: Record<string, unknown>) => Record<string, unknown>) => {
    invalidateJwtSignOutput()
    try {
      const parsed = JSON.parse(jwtPayloadJson) as unknown
      const base =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {}
      setJwtPayloadJson(JSON.stringify(updater(base), null, 2))
    } catch {
      setJwtPayloadJson(JSON.stringify(updater({}), null, 2))
    }
  }

  const applyCertPreset = (preset: "https" | "ca" | "client") => {
    invalidateCertOutput()
    if (preset === "https") {
      setCertCn("localhost")
      setCertOrg("Local Dev Studio")
      setCertIsCa(false)
      setCertPathLengthText("")
      setCertValidityDays(365)
      setSanEntries([
        { type: "dns", value: "localhost" },
        { type: "dns", value: "*.dev.local" },
        { type: "ip", value: "127.0.0.1" },
        { type: "ip", value: "::1" },
      ])
      setCertKeyUsages(["digitalSignature", "keyEncipherment"])
      setCertEkus(["serverAuth", "clientAuth"])
    } else if (preset === "ca") {
      setCertCn("Local Development Root CA")
      setCertOrg("Local Dev Studio")
      setCertIsCa(true)
      setCertPathLengthText("0")
      setCertValidityDays(3650)
      setSanEntries([])
      setCertKeyUsages(["keyCertSign", "cRLSign", "digitalSignature"])
      setCertEkus([])
    } else {
      setCertCn("dev-service-client")
      setCertOrg("Local Dev Studio")
      setCertIsCa(false)
      setCertPathLengthText("")
      setCertValidityDays(365)
      setSanEntries([{ type: "dns", value: "client.dev.local" }])
      setCertKeyUsages(["digitalSignature"])
      setCertEkus(["clientAuth"])
    }
  }

  const handleAddSan = () => {
    const val = newSanValue.trim()
    if (!val) return
    invalidateCertOutput()
    setSanEntries((prev) => [...prev, { type: newSanType, value: val }])
    setNewSanValue("")
  }

  const handleQuickAddSan = (type: "dns" | "ip", value: string) => {
    invalidateCertOutput()
    setSanEntries((prev) => {
      if (prev.some((item) => item.value.toLowerCase() === value.toLowerCase())) {
        return prev
      }
      return [...prev, { type, value }]
    })
  }

  const handleUseKeyInCert = (bundle: KeypairBundleResult) => {
    if (!bundle.pkcs8Pem) return
    invalidateCertOutput()
    setCertKeySource("import")
    setCertExistingKey(bundle.pkcs8Pem)
    setActiveTab("cert")
  }

  const handleUseKeyInJwtSign = (bundle: KeypairBundleResult) => {
    invalidateJwtSignOutput()
    if (bundle.kty === "oct" && bundle.privateJwk) {
      const targetAlg = mapKeyAlgToDefaultJwtAlg(bundle) ?? "HS256"
      setJwtSignAlg(targetAlg)
      setJwtHeaderJson(JSON.stringify({ alg: targetAlg, typ: "JWT" }, null, 2))
      setJwtHmacEncoding("utf8")
      setJwtHmacSecret(JSON.stringify(bundle.privateJwk, null, 2))
      setActiveTab("jwt")
      setJwtMode("sign")
      return
    }

    const hasCustomKid =
      typeof bundle.privateJwk?.kid === "string" &&
      bundle.privateJwk.kid !== bundle.jwkThumbprint
    const preferJwk =
      Boolean(bundle.privateJwk) &&
      (hasCustomKid || bundle.sourceKind === "jwk-private" || bundle.sourceKind === "jwks")
    const priv = preferJwk
      ? JSON.stringify(bundle.privateJwk, null, 2)
      : (bundle.pkcs8Pem ?? (bundle.privateJwk ? JSON.stringify(bundle.privateJwk, null, 2) : ""))
    if (!priv) return
    const targetAlg = mapKeyAlgToDefaultJwtAlg(bundle) ?? "RS256"
    setJwtSignAlg(targetAlg)
    setJwtHeaderJson(JSON.stringify({ alg: targetAlg, typ: "JWT" }, null, 2))
    setJwtSignPrivateKey(priv)
    setActiveTab("jwt")
    setJwtMode("sign")
  }

  const handleUseKeyInJwtVerify = (bundle: KeypairBundleResult) => {
    invalidateJwtVerifyOutput()
    if (bundle.kty === "oct" && bundle.privateJwk) {
      setJwtVerifyHmacEncoding("utf8")
      setJwtVerifyKey(JSON.stringify(bundle.privateJwk, null, 2))
      setActiveTab("jwt")
      setJwtMode("verify")
      return
    }

    const hasCustomKid =
      typeof bundle.publicJwk?.kid === "string" &&
      bundle.publicJwk.kid !== bundle.jwkThumbprint
    const preferJwks =
      bundle.sourceKind === "jwks" || (bundle.jwksKeyCount ?? 0) > 1 || hasCustomKid

    const verifyText = preferJwks
      ? (bundle.jwks
          ? JSON.stringify(bundle.jwks, null, 2)
          : bundle.publicJwk
            ? JSON.stringify(bundle.publicJwk, null, 2)
            : (bundle.spkiPem ?? ""))
      : (bundle.spkiPem ??
        (bundle.jwks
          ? JSON.stringify(bundle.jwks, null, 2)
          : bundle.publicJwk
            ? JSON.stringify(bundle.publicJwk, null, 2)
            : ""))
    if (!verifyText) return
    setJwtVerifyKey(verifyText)
    setActiveTab("jwt")
    setJwtMode("verify")
  }

  const handleSendSignedJwtToVerify = () => {
    if (!jwtSignResult) return
    supersedeActiveTask()
    setJwtVerifyToken(jwtSignResult.token)
    if (isHmacJwtAlg(jwtSignResult.algorithm)) {
      setJwtVerifyKey(jwtHmacSecret)
      setJwtVerifyHmacEncoding(jwtHmacEncoding)
    } else if (jwtSignResult.matchedPublicKeyPem) {
      setJwtVerifyKey(jwtSignResult.matchedPublicKeyPem)
    }
    setJwtVerifyResult(null)
    setJwtVerifyError(null)
    setActiveTab("jwt")
    setJwtMode("verify")
    void runVerifyJwt(
      jwtSignResult.token,
      isHmacJwtAlg(jwtSignResult.algorithm)
        ? jwtHmacSecret
        : jwtSignResult.matchedPublicKeyPem ?? jwtVerifyKey,
    )
  }

  const handleGenerateSampleVerifyJwt = async () => {
    const seq = supersedeActiveTask()
    const controller = new AbortController()
    abortRef.current = controller
    setTaskState("jwt-verify")
    setJwtVerifyError(null)
    setJwtVerifyResult(null)

    const secret = "sample-jwt-verify-secret-32bytes-minimum!"
    const now = Math.floor(Date.now() / 1000)
    try {
      const signed = await signJwtInWorker(
        {
          algorithm: "HS256",
          headerJson: JSON.stringify({ alg: "HS256", typ: "JWT" }),
          payloadJson: JSON.stringify({
            sub: "demo-user",
            iss: "https://auth.dev.local",
            aud: "api.dev.local",
            iat: now,
            exp: now + 3600,
          }),
          hmacSecret: secret,
          hmacEncoding: "utf8",
          autoSyncKid: true,
        },
        { signal: controller.signal },
      )
      if (taskSeqRef.current !== seq || controller.signal.aborted) return
      setJwtVerifyToken(signed.token)
      setJwtVerifyKey(secret)
      setJwtVerifyHmacEncoding("utf8")
      setJwtExpectedIss("https://auth.dev.local")
      setJwtExpectedAud("api.dev.local")
    } catch {
      // Ignore cancellation or transient error
    } finally {
      if (taskSeqRef.current === seq) {
        abortRef.current = null
        setTaskState(null)
      }
    }
  }

  const verifyHeaderJsonString = useMemo(
    () => (jwtVerifyResult?.header ? JSON.stringify(jwtVerifyResult.header, null, 2) : ""),
    [jwtVerifyResult],
  )
  const verifyPayloadJsonString = useMemo(
    () => (jwtVerifyResult?.payload ? JSON.stringify(jwtVerifyResult.payload, null, 2) : ""),
    [jwtVerifyResult],
  )

  const renderDiagnosticText = (code: VerifyDiagnosticCode): string => t(`diag_${code}`)

  const isBusy = runningTask !== null

  return (
    <div className={embedded ? "mx-auto max-w-7xl px-1 pb-2 sm:px-3" : "mx-auto max-w-7xl px-1 py-2 sm:px-3"}>
      {/* Header */}
      <section className="mb-4 flex flex-wrap items-start justify-between gap-3 sm:mb-6">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] sm:h-12 sm:w-12">
            <FileKey2 className="h-6 w-6" />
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

        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant="secondary"
            className="gap-1.5 rounded-full bg-[var(--md-sys-color-secondary-container)] px-3 py-1 text-xs font-medium text-[var(--md-sys-color-on-secondary-container)]"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {t("localPrivacyBadge")}
          </Badge>

          {edCapability && (
            <Badge
              variant="secondary"
              className={
                edCapability.supported
                  ? "gap-1.5 rounded-full bg-[var(--md-sys-color-primary-container)] px-3 py-1 text-xs font-medium text-[var(--md-sys-color-on-primary-container)]"
                  : "gap-1.5 rounded-full bg-[var(--md-sys-color-warning-container)] px-3 py-1 text-xs font-medium text-[var(--md-sys-color-on-warning-container)]"
              }
            >
              {edCapability.supported ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5" />
              )}
              {!edCapability.webCryptoAvailable
                ? t("webCryptoUnavailableBadge")
                : edCapability.supported
                  ? t("ed25519SupportedBadge")
                  : t("ed25519UnsupportedBadge")}
            </Badge>
          )}
        </div>
      </section>

      <Tabs
        value={activeTab}
        onValueChange={(val) => setActiveTab(val as StudioTab)}
        className="space-y-4"
      >
        <TabsList className="grid w-full max-w-3xl grid-cols-3">
          <TabsTrigger value="keypair">{t("tabKeypair")}</TabsTrigger>
          <TabsTrigger value="cert">{t("tabCert")}</TabsTrigger>
          <TabsTrigger value="jwt">{t("tabJwt")}</TabsTrigger>
        </TabsList>

        {/* ==================== TAB 1: KEYPAIR & JWK STUDIO ==================== */}
        <TabsContent value="keypair" className="mt-0">
          <div className="grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]">
            <div className="space-y-4 sm:space-y-5">
              {/* Generate Keypair */}
              <Card className="rounded-[var(--md-sys-shape-corner-extra-large)] border-[var(--md-sys-color-outline-variant)]">
                <CardHeader className="p-4 sm:p-6">
                  <CardTitle className="text-base sm:text-lg">{t("kpGenerateTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                  <div className="space-y-2">
                    <Label htmlFor={`${fieldId}-kp-alg`}>{t("kpAlgorithmLabel")}</Label>
                    <Select
                      value={kpAlgorithm}
                      onValueChange={(next) => {
                        setKpAlgorithm(next as KeypairAlgorithmId)
                        invalidateKeypairOutput()
                      }}
                    >
                      <SelectTrigger id={`${fieldId}-kp-alg`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="rsa-2048">{t("kpAlgRsa2048")}</SelectItem>
                        <SelectItem value="rsa-4096">{t("kpAlgRsa4096")}</SelectItem>
                        <SelectItem value="ecdsa-p256">{t("kpAlgP256")}</SelectItem>
                        <SelectItem value="ecdsa-p384">{t("kpAlgP384")}</SelectItem>
                        <SelectItem value="ed25519">{t("kpAlgEd25519")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {kpAlgorithm.startsWith("rsa-") && (
                    <div className="space-y-2">
                      <Label htmlFor={`${fieldId}-kp-rsa-jwk`}>{t("kpRsaJwkAlgLabel")}</Label>
                      <Select
                        value={kpRsaJwkAlg}
                        onValueChange={(next) => {
                          setKpRsaJwkAlg(next as RsaJwkAlgMode)
                          invalidateKeypairOutput()
                        }}
                      >
                        <SelectTrigger id={`${fieldId}-kp-rsa-jwk`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">{t("kpRsaJwkAlgNone")}</SelectItem>
                          <SelectItem value="RS256">{t("kpRsaJwkAlgRs256")}</SelectItem>
                          <SelectItem value="PS256">{t("kpRsaJwkAlgPs256")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      onClick={() => void runGenerateKeypair()}
                      disabled={isBusy}
                      className="min-h-11 flex-1 gap-2"
                    >
                      {runningTask === "keypair" ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          {t("working")}
                        </>
                      ) : (
                        <>
                          <KeyRound className="h-4 w-4" />
                          {t("kpGenerateAction")}
                        </>
                      )}
                    </Button>
                    {runningTask === "keypair" && (
                      <Button
                        type="button"
                        variant="destructive"
                        onClick={supersedeActiveTask}
                        className="min-h-11 gap-1.5"
                      >
                        <Square className="h-4 w-4" />
                        {t("cancel")}
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>

              {/* Import & Bidirectional Convert */}
              <Card className="rounded-[var(--md-sys-shape-corner-extra-large)] border-[var(--md-sys-color-outline-variant)]">
                <CardHeader className="p-4 sm:p-6">
                  <CardTitle className="text-base sm:text-lg">{t("kpImportTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="outline" size="sm" asChild className="h-8 gap-1.5 text-xs">
                      <label className="cursor-pointer">
                        <FileUp className="h-3.5 w-3.5" />
                        {t("kpUploadFile")}
                        <input
                          type="file"
                          className="sr-only"
                          accept=".pem,.key,.pub,.crt,.cer,.der,.jwk,.jwks,.json,.txt"
                          onChange={(event) => void handleLoadKeyFile(event, "keypair")}
                        />
                      </label>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => {
                        setKpImportInput(SAMPLE_PUBLIC_JWK)
                        setKpJwksKeyIndex(0)
                        invalidateKeypairOutput()
                      }}
                    >
                      {t("kpSampleJwk")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => {
                        setKpImportInput(SAMPLE_JWKS)
                        setKpJwksKeyIndex(0)
                        invalidateKeypairOutput()
                      }}
                    >
                      {t("kpSampleJwks")}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="ml-auto h-8 gap-1 text-xs"
                      disabled={!kpImportInput}
                      onClick={() => {
                        setKpImportInput("")
                        invalidateKeypairOutput()
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t("clear")}
                    </Button>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor={`${fieldId}-kp-import`}>{t("kpImportLabel")}</Label>
                    <Textarea
                      id={`${fieldId}-kp-import`}
                      data-primary-input={activeTab === "keypair" ? "" : undefined}
                      rows={6}
                      value={kpImportInput}
                      onChange={(event) => {
                        setKpImportInput(event.target.value)
                        setKpJwksKeyIndex(0)
                        invalidateKeypairOutput()
                      }}
                      placeholder={t("kpImportPlaceholder")}
                      spellCheck={false}
                      className="font-mono text-xs leading-5"
                    />
                  </div>

                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void runConvertKey(kpImportInput, kpJwksKeyIndex)}
                    disabled={isBusy || !kpImportInput.trim()}
                    className="min-h-11 w-full gap-2"
                  >
                    <ArrowRightLeft className="h-4 w-4" />
                    {t("kpConvertAction")}
                  </Button>
                </CardContent>
              </Card>
            </div>

            {/* Keypair Outputs */}
            <Card className="rounded-[var(--md-sys-shape-corner-extra-large)] border-[var(--md-sys-color-outline-variant)]">
              <CardHeader className="p-4 sm:p-6">
                <CardTitle className="text-base sm:text-lg">{t("kpMetadataTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                {kpError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-2xl bg-[var(--md-sys-color-error-container)] p-3.5 text-sm text-[var(--md-sys-color-on-error-container)]"
                  >
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{kpError}</span>
                  </div>
                )}

                {!kpResult ? (
                  !kpError && (
                    <div className="flex min-h-80 flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                      <KeyRound className="mb-3 h-8 w-8 opacity-50" />
                      <p>{t("kpOutputEmpty")}</p>
                    </div>
                  )
                ) : (
                  <div className="space-y-4">
                    {kpResult.warnings.length > 0 && (
                      <div
                        role="note"
                        className="flex items-start gap-2.5 rounded-2xl bg-[var(--md-sys-color-warning-container)] p-3 text-xs leading-5 text-[var(--md-sys-color-on-warning-container)]"
                      >
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <div className="space-y-1">
                          {kpResult.warnings.map((w, idx) => (
                            <p key={idx}>{w}</p>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Quick cross-tab actions */}
                    <div className="flex flex-wrap gap-2">
                      {kpResult.pkcs8Pem && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1.5 text-xs"
                          onClick={() => handleUseKeyInCert(kpResult)}
                        >
                          <ArrowRightLeft className="h-3.5 w-3.5" />
                          {t("useKeyInCert")}
                        </Button>
                      )}
                      {(kpResult.pkcs8Pem || (kpResult.kty === "oct" && kpResult.privateJwk)) && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1.5 text-xs"
                          onClick={() => handleUseKeyInJwtSign(kpResult)}
                        >
                          <ArrowRightLeft className="h-3.5 w-3.5" />
                          {t("useKeyInJwtSign")}
                        </Button>
                      )}
                      {(kpResult.spkiPem ||
                        kpResult.jwks ||
                        kpResult.publicJwk ||
                        (kpResult.kty === "oct" && kpResult.privateJwk)) && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1.5 text-xs"
                          onClick={() => handleUseKeyInJwtVerify(kpResult)}
                        >
                          <ArrowRightLeft className="h-3.5 w-3.5" />
                          {t("useKeyInJwtVerify")}
                        </Button>
                      )}
                    </div>

                    {/* JWKS multi-key selector */}
                    {kpResult.allKeyThumbprints && kpResult.allKeyThumbprints.length > 1 && (
                      <div className="space-y-2 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3">
                        <Label htmlFor={`${fieldId}-jwks-select`}>{t("kpJwksSelectLabel")}</Label>
                        <Select
                          value={String(kpResult.selectedKeyIndex ?? 0)}
                          onValueChange={(next) => {
                            const idx = Number(next)
                            setKpJwksKeyIndex(idx)
                            void runConvertKey(kpImportInput, idx)
                          }}
                        >
                          <SelectTrigger id={`${fieldId}-jwks-select`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {kpResult.allKeyThumbprints.map((item) => (
                              <SelectItem key={item.index} value={String(item.index)}>
                                {t("kpJwksEntryOption")
                                  .replace("{index}", String(item.index + 1))
                                  .replace("{kty}", item.kty)
                                  .replace("{crv}", item.crv ? ` (${item.crv})` : "")
                                  .replace("{kid}", item.kid ?? item.thumbprint.slice(0, 12))}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    {/* Metadata summary grid */}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3">
                        <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {t("kpSourceKindLabel")}
                        </div>
                        <div className="mt-1 text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                          {t(
                            kpResult.sourceKind === "generated"
                              ? "kpSource_generated"
                              : kpResult.sourceKind === "pkcs8-pem"
                                ? "kpSource_pkcs8Pem"
                                : kpResult.sourceKind === "spki-pem"
                                  ? "kpSource_spkiPem"
                                  : kpResult.sourceKind === "x509-cert-pem"
                                    ? "kpSource_x509CertPem"
                                    : kpResult.sourceKind === "csr-pem"
                                      ? "kpSource_csrPem"
                                      : kpResult.sourceKind === "jwk-private"
                                        ? "kpSource_jwkPrivate"
                                        : kpResult.sourceKind === "jwk-public"
                                          ? "kpSource_jwkPublic"
                                          : kpResult.sourceKind === "jwks"
                                            ? "kpSource_jwks"
                                            : "kpSource_octJwk",
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {kpResult.algorithmLabel}
                        </div>
                      </div>

                      <div className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3">
                        <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {t("kpCompatibleJwtLabel")}
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {kpResult.compatibleJwtAlgs.map((alg) => (
                            <Badge
                              key={alg}
                              variant="secondary"
                              className="bg-[var(--md-sys-color-primary-container)] font-mono text-xs text-[var(--md-sys-color-on-primary-container)]"
                            >
                              {alg}
                            </Badge>
                          ))}
                        </div>
                      </div>

                      <div className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3 sm:col-span-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {t("kpThumbprintLabel")}
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-6 gap-1 px-2 text-xs"
                            onClick={() => void handleCopy("kpThumbprint", kpResult.jwkThumbprint)}
                          >
                            {copiedMap.kpThumbprint ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                            {copiedMap.kpThumbprint ? t("copied") : t("copy")}
                          </Button>
                        </div>
                        <div className="mt-1 break-all font-mono text-xs font-semibold text-[var(--md-sys-color-on-surface)] sm:text-sm">
                          {kpResult.jwkThumbprint}
                        </div>
                      </div>

                      {kpResult.spkiFingerprintSha256 && (
                        <div className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3 sm:col-span-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                              {t("kpSpkiFingerprintLabel")}
                            </span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-6 gap-1 px-2 text-xs"
                              onClick={() => void handleCopy("kpSpkiFp", kpResult.spkiFingerprintSha256!)}
                            >
                              {copiedMap.kpSpkiFp ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                              {copiedMap.kpSpkiFp ? t("copied") : t("copy")}
                            </Button>
                          </div>
                          <div className="mt-1 break-all font-mono text-xs text-[var(--md-sys-color-on-surface)]">
                            {kpResult.spkiFingerprintSha256}
                          </div>
                        </div>
                      )}
                    </div>

                    {kpResult.pkcs8Pem && (
                      <ArtifactBlock
                        id={`${fieldId}-kp-pkcs8`}
                        label={t("kpPkcs8PemLabel")}
                        value={kpResult.pkcs8Pem}
                        rows={5}
                        source={`${t("title")} · ${t("kpPkcs8PemLabel")}`}
                        copied={Boolean(copiedMap.kpPkcs8)}
                        onCopy={() => void handleCopy("kpPkcs8", kpResult.pkcs8Pem!)}
                        copyLabel={t("copy")}
                        copiedLabel={t("copied")}
                        downloadLabel={t("kpDownloadPrivatePem")}
                        onDownload={() => downloadTextArtifact(kpResult.pkcs8Pem!, "private-key.key")}
                        masked={!kpShowPrivate}
                        onToggleMask={() => setKpShowPrivate((prev) => !prev)}
                        revealLabel={t("kpShowPrivateMaterial")}
                        hideLabel={t("kpHidePrivateMaterial")}
                      />
                    )}

                    {kpResult.spkiPem && (
                      <ArtifactBlock
                        id={`${fieldId}-kp-spki`}
                        label={t("kpSpkiPemLabel")}
                        value={kpResult.spkiPem}
                        rows={4}
                        source={`${t("title")} · ${t("kpSpkiPemLabel")}`}
                        copied={Boolean(copiedMap.kpSpki)}
                        onCopy={() => void handleCopy("kpSpki", kpResult.spkiPem!)}
                        copyLabel={t("copy")}
                        copiedLabel={t("copied")}
                        downloadLabel={t("kpDownloadPublicPem")}
                        onDownload={() => downloadTextArtifact(kpResult.spkiPem!, "public-key.pem")}
                        extraActions={
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() => handleInspectCertificate(kpResult.spkiPem!)}
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            {t("openInCertificateViewer")}
                          </Button>
                        }
                      />
                    )}

                    {kpResult.privateJwk && (
                      <ArtifactBlock
                        id={`${fieldId}-kp-priv-jwk`}
                        label={t("kpPrivateJwkLabel")}
                        value={JSON.stringify(kpResult.privateJwk, null, 2)}
                        rows={5}
                        source={`${t("title")} · ${t("kpPrivateJwkLabel")}`}
                        copied={Boolean(copiedMap.kpPrivJwk)}
                        onCopy={() =>
                          void handleCopy("kpPrivJwk", JSON.stringify(kpResult.privateJwk, null, 2))
                        }
                        copyLabel={t("copy")}
                        copiedLabel={t("copied")}
                        downloadLabel={t("kpDownloadPrivateJwk")}
                        onDownload={() =>
                          downloadTextArtifact(
                            JSON.stringify(kpResult.privateJwk, null, 2),
                            "private.jwk",
                            "application/json;charset=utf-8",
                          )
                        }
                        masked={!kpShowPrivate}
                        onToggleMask={() => setKpShowPrivate((prev) => !prev)}
                        revealLabel={t("kpShowPrivateMaterial")}
                        hideLabel={t("kpHidePrivateMaterial")}
                      />
                    )}

                    {kpResult.publicJwk && (
                      <ArtifactBlock
                        id={`${fieldId}-kp-pub-jwk`}
                        label={t("kpPublicJwkLabel")}
                        value={JSON.stringify(kpResult.publicJwk, null, 2)}
                        rows={4}
                        source={`${t("title")} · ${t("kpPublicJwkLabel")}`}
                        copied={Boolean(copiedMap.kpPubJwk)}
                        onCopy={() =>
                          void handleCopy("kpPubJwk", JSON.stringify(kpResult.publicJwk, null, 2))
                        }
                        copyLabel={t("copy")}
                        copiedLabel={t("copied")}
                        downloadLabel={t("kpDownloadPublicJwk")}
                        onDownload={() =>
                          downloadTextArtifact(
                            JSON.stringify(kpResult.publicJwk, null, 2),
                            "public.jwk",
                            "application/json;charset=utf-8",
                          )
                        }
                      />
                    )}

                    {kpResult.jwks && (
                      <ArtifactBlock
                        id={`${fieldId}-kp-jwks`}
                        label={t("kpJwksLabel")}
                        value={JSON.stringify(kpResult.jwks, null, 2)}
                        rows={5}
                        source={`${t("title")} · ${t("kpJwksLabel")}`}
                        copied={Boolean(copiedMap.kpJwks)}
                        onCopy={() => void handleCopy("kpJwks", JSON.stringify(kpResult.jwks, null, 2))}
                        copyLabel={t("copy")}
                        copiedLabel={t("copied")}
                        downloadLabel={t("kpDownloadJwks")}
                        onDownload={() =>
                          downloadTextArtifact(
                            JSON.stringify(kpResult.jwks, null, 2),
                            "keys.jwks.json",
                            "application/json;charset=utf-8",
                          )
                        }
                      />
                    )}

                    {kpResult.allKeyThumbprints && kpResult.allKeyThumbprints.length > 1 && (
                      <div className="space-y-2 rounded-2xl border border-[var(--md-sys-color-outline-variant)] p-3">
                        <div className="text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                          {t("kpAllThumbprintsTitle")}
                        </div>
                        <div className="space-y-1.5">
                          {kpResult.allKeyThumbprints.map((item) => (
                            <div
                              key={item.index}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--md-sys-color-surface-container-low)] px-2.5 py-1.5 font-mono text-xs"
                            >
                              <span>
                                #{item.index + 1} · {item.kty}
                                {item.crv ? `(${item.crv})` : ""}
                                {item.kid ? ` · kid=${item.kid}` : ""}
                              </span>
                              <span className="break-all text-[var(--md-sys-color-primary)]">
                                {item.thumbprint}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* ==================== TAB 2: X.509 CERT & CSR ==================== */}
        <TabsContent value="cert" className="mt-0">
          <div className="grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,0.96fr)_minmax(0,1.04fr)]">
            <Card className="rounded-[var(--md-sys-shape-corner-extra-large)] border-[var(--md-sys-color-outline-variant)]">
              <CardHeader className="p-4 sm:p-6">
                <CardTitle className="text-base sm:text-lg">{t("certConfigTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                {/* Mode & Presets */}
                <div className="space-y-2">
                  <Label>{t("certModeLabel")}</Label>
                  <SegmentedControl
                    value={certMode}
                    onValueChange={(next) => {
                      setCertMode(next as X509GenerateMode)
                      invalidateCertOutput()
                    }}
                    className="grid w-full grid-cols-3"
                  >
                    <SegmentedControlItem value="both">{t("certModeBoth")}</SegmentedControlItem>
                    <SegmentedControlItem value="certificate">{t("certModeCert")}</SegmentedControlItem>
                    <SegmentedControlItem value="csr">{t("certModeCsr")}</SegmentedControlItem>
                  </SegmentedControl>
                </div>

                <div className="space-y-2">
                  <Label>{t("certPresetsLabel")}</Label>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => applyCertPreset("https")}
                    >
                      {t("certPresetHttps")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => applyCertPreset("ca")}
                    >
                      {t("certPresetCa")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => applyCertPreset("client")}
                    >
                      {t("certPresetClient")}
                    </Button>
                  </div>
                </div>

                {/* Key Source */}
                <div className="space-y-3 border-t border-[var(--md-sys-color-outline-variant)] pt-3">
                  <Label>{t("certKeySourceLabel")}</Label>
                  <SegmentedControl
                    value={certKeySource}
                    onValueChange={(next) => {
                      setCertKeySource(next as "generate" | "import")
                      invalidateCertOutput()
                    }}
                    className="grid w-full grid-cols-2"
                  >
                    <SegmentedControlItem value="generate">{t("certKeySourceGenerate")}</SegmentedControlItem>
                    <SegmentedControlItem value="import">{t("certKeySourceImport")}</SegmentedControlItem>
                  </SegmentedControl>

                  {certKeySource === "generate" ? (
                    <div className="space-y-2">
                      <Label htmlFor={`${fieldId}-cert-keyalg`}>{t("kpAlgorithmLabel")}</Label>
                      <Select
                        value={certKeyAlgorithm}
                        onValueChange={(next) => {
                          setCertKeyAlgorithm(next as KeypairAlgorithmId)
                          invalidateCertOutput()
                        }}
                      >
                        <SelectTrigger id={`${fieldId}-cert-keyalg`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="ecdsa-p256">{t("kpAlgP256")}</SelectItem>
                          <SelectItem value="ecdsa-p384">{t("kpAlgP384")}</SelectItem>
                          <SelectItem value="rsa-2048">{t("kpAlgRsa2048")}</SelectItem>
                          <SelectItem value="rsa-4096">{t("kpAlgRsa4096")}</SelectItem>
                          <SelectItem value="ed25519">{t("kpAlgEd25519")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <Label htmlFor={`${fieldId}-cert-existing-key`}>{t("certExistingKeyLabel")}</Label>
                      <Textarea
                        id={`${fieldId}-cert-existing-key`}
                        rows={4}
                        value={certExistingKey}
                        onChange={(event) => {
                          setCertExistingKey(event.target.value)
                          invalidateCertOutput()
                        }}
                        placeholder={t("certExistingKeyPlaceholder")}
                        spellCheck={false}
                        className="font-mono text-xs"
                      />
                    </div>
                  )}

                  {(certKeySource === "import" || certKeyAlgorithm.startsWith("rsa-")) && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor={`${fieldId}-cert-rsa-pad`}>{t("certRsaPaddingLabel")}</Label>
                        <Select
                          value={certRsaPadding}
                          onValueChange={(next) => {
                            setCertRsaPadding(next as X509RsaPadding)
                            invalidateCertOutput()
                          }}
                        >
                          <SelectTrigger id={`${fieldId}-cert-rsa-pad`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="pkcs1">RSASSA-PKCS1-v1_5</SelectItem>
                            <SelectItem value="pss">RSA-PSS</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`${fieldId}-cert-hash`}>{t("certHashAlgLabel")}</Label>
                        <Select
                          value={certHashAlg}
                          onValueChange={(next) => {
                            setCertHashAlg(next as X509HashAlg)
                            invalidateCertOutput()
                          }}
                        >
                          <SelectTrigger id={`${fieldId}-cert-hash`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="SHA-256">SHA-256</SelectItem>
                            <SelectItem value="SHA-384">SHA-384</SelectItem>
                            <SelectItem value="SHA-512">SHA-512</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  )}
                </div>

                {/* Subject DN */}
                <div className="space-y-3 border-t border-[var(--md-sys-color-outline-variant)] pt-3">
                  <div className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("certSubjectTitle")}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor={`${fieldId}-cert-cn`}>{t("certCnLabel")}</Label>
                      <Input
                        id={`${fieldId}-cert-cn`}
                        data-primary-input={activeTab === "cert" ? "" : undefined}
                        value={certCn}
                        onChange={(event) => {
                          setCertCn(event.target.value)
                          invalidateCertOutput()
                        }}
                        placeholder={t("certCnPlaceholder")}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`${fieldId}-cert-org`}>{t("certOrgLabel")}</Label>
                      <Input
                        id={`${fieldId}-cert-org`}
                        value={certOrg}
                        onChange={(event) => {
                          setCertOrg(event.target.value)
                          invalidateCertOutput()
                        }}
                        placeholder={t("certOrgPlaceholder")}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`${fieldId}-cert-country`}>{t("certCountryLabel")}</Label>
                      <Input
                        id={`${fieldId}-cert-country`}
                        value={certCountry}
                        maxLength={2}
                        onChange={(event) => {
                          setCertCountry(event.target.value)
                          invalidateCertOutput()
                        }}
                        placeholder={t("certCountryPlaceholder")}
                        className="font-mono uppercase"
                      />
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor={`${fieldId}-cert-ou`}>{t("certOuLabel")}</Label>
                      <Input
                        id={`${fieldId}-cert-ou`}
                        value={certOu}
                        onChange={(event) => {
                          setCertOu(event.target.value)
                          invalidateCertOutput()
                        }}
                        placeholder={t("certOuPlaceholder")}
                      />
                    </div>
                  </div>
                </div>

                {/* SubjectAlternativeName */}
                <div className="space-y-2.5 border-t border-[var(--md-sys-color-outline-variant)] pt-3">
                  <div className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("certSanTitle")}
                  </div>
                  <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("certSanHint")}
                  </p>

                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ["dns", "localhost"],
                        ["dns", "*.dev.local"],
                        ["ip", "127.0.0.1"],
                        ["ip", "::1"],
                      ] as const
                    ).map(([kind, val]) => (
                      <Button
                        key={`${kind}:${val}`}
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 gap-1 px-2 font-mono text-xs"
                        onClick={() => handleQuickAddSan(kind, val)}
                      >
                        <Plus className="h-3 w-3" />
                        {val}
                      </Button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={newSanType}
                      onValueChange={(next) => setNewSanType(next as "auto" | "dns" | "ip")}
                    >
                      <SelectTrigger className="w-32">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="auto">{t("certSanTypeAuto")}</SelectItem>
                        <SelectItem value="dns">{t("certSanTypeDns")}</SelectItem>
                        <SelectItem value="ip">{t("certSanTypeIp")}</SelectItem>
                      </SelectContent>
                    </Select>
                    <Input
                      value={newSanValue}
                      onChange={(event) => setNewSanValue(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault()
                          handleAddSan()
                        }
                      }}
                      placeholder={t("certSanValuePlaceholder")}
                      className="min-w-44 flex-1 font-mono text-xs sm:text-sm"
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="h-10 gap-1"
                      onClick={handleAddSan}
                      disabled={!newSanValue.trim()}
                    >
                      <Plus className="h-4 w-4" />
                      {t("certSanAdd")}
                    </Button>
                  </div>

                  {sanEntries.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {sanEntries.map((entry, idx) => (
                        <div
                          key={`${entry.type}-${entry.value}-${idx}`}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-2.5 py-1 font-mono text-xs text-[var(--md-sys-color-on-surface)]"
                        >
                          <span className="uppercase text-[var(--md-sys-color-primary)]">
                            {entry.type}
                          </span>
                          <span>{entry.value}</span>
                          <button
                            type="button"
                            aria-label={`${t("certSanRemove")} ${entry.value}`}
                            onClick={() => {
                              invalidateCertOutput()
                              setSanEntries((prev) => prev.filter((_, i) => i !== idx))
                            }}
                            className="rounded-full p-0.5 text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-error)]"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Validity & Extensions */}
                <div className="space-y-3 border-t border-[var(--md-sys-color-outline-variant)] pt-3">
                  {certMode !== "csr" && (
                    <div className="space-y-1.5">
                      <Label htmlFor={`${fieldId}-cert-days`}>{t("certValidityLabel")}</Label>
                      <div className="flex flex-wrap items-center gap-2">
                        <NumberInput
                          id={`${fieldId}-cert-days`}
                          value={certValidityDays}
                          min={JWT_CERT_STUDIO_LIMITS.minValidityDays}
                          max={JWT_CERT_STUDIO_LIMITS.maxValidityDays}
                          onValueChange={(next) => {
                            setCertValidityDays(next)
                            invalidateCertOutput()
                          }}
                          className="w-36"
                        />
                        {([30, 90, 365, 825, 3650] as const).map((days) => (
                          <Button
                            key={days}
                            type="button"
                            variant={certValidityDays === days ? "secondary" : "outline"}
                            size="sm"
                            className="h-8 font-mono text-xs"
                            onClick={() => {
                              setCertValidityDays(days)
                              invalidateCertOutput()
                            }}
                          >
                            {days}d
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                    {t("certExtensionsTitle")}
                  </div>

                  <div className="flex items-center gap-2.5">
                    <Checkbox
                      id={`${fieldId}-cert-ca`}
                      checked={certIsCa}
                      onCheckedChange={(checked) => {
                        const nextCa = Boolean(checked)
                        setCertIsCa(nextCa)
                        if (nextCa && !certKeyUsages.includes("keyCertSign")) {
                          setCertKeyUsages((prev) => [...prev, "keyCertSign", "cRLSign"])
                        }
                        invalidateCertOutput()
                      }}
                    />
                    <Label htmlFor={`${fieldId}-cert-ca`} className="cursor-pointer">
                      {t("certBasicConstraintsCa")}
                    </Label>
                  </div>

                  {certIsCa && (
                    <div className="space-y-1.5">
                      <Label htmlFor={`${fieldId}-cert-pathlen`}>{t("certPathLengthLabel")}</Label>
                      <Input
                        id={`${fieldId}-cert-pathlen`}
                        value={certPathLengthText}
                        onChange={(event) => {
                          setCertPathLengthText(event.target.value)
                          invalidateCertOutput()
                        }}
                        placeholder={t("certPathLengthPlaceholder")}
                        className="font-mono text-sm"
                      />
                    </div>
                  )}

                  <div className="space-y-2">
                    <Label>{t("certKeyUsageLabel")}</Label>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {KEY_USAGES_ORDER.map((ku) => {
                        const checked = certKeyUsages.includes(ku)
                        return (
                          <label
                            key={ku}
                            className="flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] px-2.5 py-1.5 text-xs"
                          >
                            <Checkbox
                              checked={checked}
                              onCheckedChange={(val) => {
                                invalidateCertOutput()
                                setCertKeyUsages((prev) =>
                                  val ? [...prev, ku] : prev.filter((item) => item !== ku),
                                )
                              }}
                            />
                            <span>{t(`ku_${ku}`)}</span>
                          </label>
                        )
                      })}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label>{t("certEkuLabel")}</Label>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {EKU_ORDER.map((eku) => {
                        const checked = certEkus.includes(eku)
                        return (
                          <label
                            key={eku}
                            className="flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--md-sys-color-outline-variant)] px-2.5 py-1.5 text-xs"
                          >
                            <Checkbox
                              checked={checked}
                              onCheckedChange={(val) => {
                                invalidateCertOutput()
                                setCertEkus((prev) =>
                                  val ? [...prev, eku] : prev.filter((item) => item !== eku),
                                )
                              }}
                            />
                            <span>{t(`eku_${eku}`)}</span>
                          </label>
                        )
                      })}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <Button
                    type="button"
                    onClick={() => void runGenerateCert()}
                    disabled={isBusy}
                    className="min-h-11 flex-1 gap-2"
                  >
                    {runningTask === "cert" ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {t("working")}
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="h-4 w-4" />
                        {t("certGenerateAction")}
                      </>
                    )}
                  </Button>
                  {runningTask === "cert" && (
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={supersedeActiveTask}
                      className="min-h-11 gap-1.5"
                    >
                      <Square className="h-4 w-4" />
                      {t("cancel")}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Right: Certificate & CSR Output */}
            <Card className="rounded-[var(--md-sys-shape-corner-extra-large)] border-[var(--md-sys-color-outline-variant)]">
              <CardHeader className="p-4 sm:p-6">
                <CardTitle className="text-base sm:text-lg">{t("certSummaryTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                {certError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-2xl bg-[var(--md-sys-color-error-container)] p-3.5 text-sm text-[var(--md-sys-color-on-error-container)]"
                  >
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{certError}</span>
                  </div>
                )}

                {!certResult ? (
                  !certError && (
                    <div className="flex min-h-80 flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                      <ShieldCheck className="mb-3 h-8 w-8 opacity-50" />
                      <p>{t("certOutputEmpty")}</p>
                    </div>
                  )
                ) : (
                  <div className="space-y-4">
                    {/* Quick cross-tool action */}
                    {certResult.certificatePem && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1.5 text-xs"
                          onClick={() => {
                            invalidateJwtVerifyOutput()
                            setJwtVerifyKey(certResult.certificatePem!)
                            setActiveTab("jwt")
                            setJwtMode("verify")
                          }}
                        >
                          <ArrowRightLeft className="h-3.5 w-3.5" />
                          {t("useCertInJwtVerify")}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1.5 text-xs"
                          onClick={() => handleInspectCertificate(certResult.certificatePem!)}
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          {t("openInCertificateViewer")}
                        </Button>
                      </div>
                    )}

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3 sm:col-span-2">
                        <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {t("certSubjectOutLabel")}
                        </div>
                        <div className="mt-1 break-all font-mono text-xs text-[var(--md-sys-color-on-surface)]">
                          {certResult.subject}
                        </div>
                      </div>

                      {certResult.serialNumberHex && (
                        <div className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3">
                          <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {t("certSerialLabel")}
                          </div>
                          <div className="mt-1 break-all font-mono text-xs text-[var(--md-sys-color-on-surface)]">
                            {certResult.serialNumberHex}
                          </div>
                        </div>
                      )}

                      <div className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3">
                        <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {t("certSigAlgOutLabel")}
                        </div>
                        <div className="mt-1 font-mono text-xs text-[var(--md-sys-color-on-surface)]">
                          {certResult.signatureAlgorithmLabel}
                        </div>
                      </div>

                      {certResult.notBeforeIso && certResult.notAfterIso && (
                        <div className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3 sm:col-span-2">
                          <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {t("certValidityWindowLabel")}
                          </div>
                          <div className="mt-1 font-mono text-xs text-[var(--md-sys-color-on-surface)]">
                            {certResult.notBeforeIso} → {certResult.notAfterIso}
                          </div>
                        </div>
                      )}

                      {certResult.certificateFingerprintSha256 && (
                        <div className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3 sm:col-span-2">
                          <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {t("certCertFingerprintLabel")}
                          </div>
                          <div className="mt-1 break-all font-mono text-xs text-[var(--md-sys-color-on-surface)]">
                            {certResult.certificateFingerprintSha256}
                          </div>
                        </div>
                      )}

                      {certResult.csrFingerprintSha256 && (
                        <div className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3 sm:col-span-2">
                          <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                            {t("certCsrFingerprintLabel")}
                          </div>
                          <div className="mt-1 break-all font-mono text-xs text-[var(--md-sys-color-on-surface)]">
                            {certResult.csrFingerprintSha256}
                          </div>
                        </div>
                      )}
                    </div>

                    {certResult.certificatePem && (
                      <ArtifactBlock
                        id={`${fieldId}-cert-pem-out`}
                        label={t("certCertPemLabel")}
                        value={certResult.certificatePem}
                        rows={6}
                        source={`${t("title")} · ${t("certCertPemLabel")}`}
                        copied={Boolean(copiedMap.certPem)}
                        onCopy={() => void handleCopy("certPem", certResult.certificatePem!)}
                        copyLabel={t("copy")}
                        copiedLabel={t("copied")}
                        downloadLabel={t("certDownloadCrt")}
                        onDownload={() =>
                          downloadTextArtifact(certResult.certificatePem!, "certificate.crt")
                        }
                      />
                    )}

                    {certResult.csrPem && (
                      <ArtifactBlock
                        id={`${fieldId}-csr-pem-out`}
                        label={t("certCsrPemLabel")}
                        value={certResult.csrPem}
                        rows={5}
                        source={`${t("title")} · ${t("certCsrPemLabel")}`}
                        copied={Boolean(copiedMap.csrPem)}
                        onCopy={() => void handleCopy("csrPem", certResult.csrPem!)}
                        copyLabel={t("copy")}
                        copiedLabel={t("copied")}
                        downloadLabel={t("certDownloadCsr")}
                        onDownload={() => downloadTextArtifact(certResult.csrPem!, "request.csr")}
                        extraActions={
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() => handleInspectCertificate(certResult.csrPem!)}
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            {t("openInCertificateViewer")}
                          </Button>
                        }
                      />
                    )}

                    <ArtifactBlock
                      id={`${fieldId}-cert-key-out`}
                      label={t("certPrivateKeyPemLabel")}
                      value={certResult.privateKeyPem}
                      rows={5}
                      source={`${t("title")} · ${t("certPrivateKeyPemLabel")}`}
                      copied={Boolean(copiedMap.certKey)}
                      onCopy={() => void handleCopy("certKey", certResult.privateKeyPem)}
                      copyLabel={t("copy")}
                      copiedLabel={t("copied")}
                      downloadLabel={t("certDownloadKey")}
                      onDownload={() =>
                        downloadTextArtifact(certResult.privateKeyPem, "private.key")
                      }
                      masked={!certShowPrivate}
                      onToggleMask={() => setCertShowPrivate((prev) => !prev)}
                      revealLabel={t("kpShowPrivateMaterial")}
                      hideLabel={t("kpHidePrivateMaterial")}
                    />
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* ==================== TAB 3: JWT SIGN & VERIFY ==================== */}
        <TabsContent value="jwt" className="mt-0 space-y-4">
          <div className="max-w-md space-y-1.5">
            <Label>{t("jwtModeLabel")}</Label>
            <SegmentedControl
              value={jwtMode}
              onValueChange={(next) => setJwtMode(next as JwtSubMode)}
              className="grid w-full grid-cols-2"
            >
              <SegmentedControlItem value="sign">{t("jwtModeSign")}</SegmentedControlItem>
              <SegmentedControlItem value="verify">{t("jwtModeVerify")}</SegmentedControlItem>
            </SegmentedControl>
          </div>

          {jwtMode === "sign" ? (
            <div className="grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,0.98fr)_minmax(0,1.02fr)]">
              <Card className="rounded-[var(--md-sys-shape-corner-extra-large)] border-[var(--md-sys-color-outline-variant)]">
                <CardHeader className="p-4 sm:p-6">
                  <CardTitle className="text-base sm:text-lg">{t("jwtModeSign")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                  <div className="space-y-2">
                    <Label htmlFor={`${fieldId}-jwt-sign-alg`}>{t("jwtAlgLabel")}</Label>
                    <Select
                      value={jwtSignAlg}
                      onValueChange={(next) => handleJwtSignAlgChange(next as JwtAlgorithm)}
                    >
                      <SelectTrigger id={`${fieldId}-jwt-sign-alg`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {JWT_ALGORITHMS.map((alg) => (
                          <SelectItem key={alg} value={alg}>
                            {alg}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor={`${fieldId}-jwt-header`}>{t("jwtHeaderLabel")}</Label>
                    <Textarea
                      id={`${fieldId}-jwt-header`}
                      rows={4}
                      value={jwtHeaderJson}
                      onChange={(event) => {
                        setJwtHeaderJson(event.target.value)
                        invalidateJwtSignOutput()
                      }}
                      spellCheck={false}
                      className="font-mono text-xs leading-5"
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label htmlFor={`${fieldId}-jwt-payload`}>{t("jwtPayloadLabel")}</Label>
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() =>
                            updatePayloadClaim((obj) => ({
                              ...obj,
                              iat: Math.floor(Date.now() / 1000),
                            }))
                          }
                        >
                          {t("jwtClaimNow")}
                        </Button>
                        {(
                          [
                            ["jwtClaimExp15m", 900],
                            ["jwtClaimExp1h", 3600],
                            ["jwtClaimExp24h", 86400],
                            ["jwtClaimExp7d", 604800],
                          ] as const
                        ).map(([labelKey, offset]) => (
                          <Button
                            key={labelKey}
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-xs"
                            onClick={() =>
                              updatePayloadClaim((obj) => {
                                const now = Math.floor(Date.now() / 1000)
                                const base =
                                  typeof obj.iat === "number" && Number.isFinite(obj.iat)
                                    ? obj.iat
                                    : now
                                return { ...obj, iat: base, exp: base + offset }
                              })
                            }
                          >
                            {t(labelKey)}
                          </Button>
                        ))}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() =>
                            updatePayloadClaim((obj) => ({
                              ...obj,
                              jti:
                                globalThis.crypto?.randomUUID?.() ??
                                bytesToHex(generateRandomBytes(16)),
                            }))
                          }
                        >
                          {t("jwtClaimJti")}
                        </Button>
                      </div>
                    </div>

                    <Textarea
                      id={`${fieldId}-jwt-payload`}
                      data-primary-input={activeTab === "jwt" && jwtMode === "sign" ? "" : undefined}
                      rows={7}
                      value={jwtPayloadJson}
                      onChange={(event) => {
                        setJwtPayloadJson(event.target.value)
                        invalidateJwtSignOutput()
                      }}
                      spellCheck={false}
                      className="font-mono text-xs leading-5"
                    />
                  </div>

                  <div className="flex items-center gap-2.5">
                    <Checkbox
                      id={`${fieldId}-jwt-autosync-kid`}
                      checked={jwtAutoSyncKid}
                      onCheckedChange={(checked) => {
                        setJwtAutoSyncKid(Boolean(checked))
                        invalidateJwtSignOutput()
                      }}
                    />
                    <Label htmlFor={`${fieldId}-jwt-autosync-kid`} className="cursor-pointer text-xs sm:text-sm">
                      {t("jwtAutoSyncKid")}
                    </Label>
                  </div>

                  {isHmacJwtAlg(jwtSignAlg) ? (
                    <div className="space-y-3 border-t border-[var(--md-sys-color-outline-variant)] pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label htmlFor={`${fieldId}-jwt-hmac-secret`}>
                          {t("jwtHmacSecretLabel")}
                        </Label>
                        <div className="flex flex-wrap gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() => {
                              setJwtHmacEncoding("base64")
                              setJwtHmacSecret(bytesToBase64Url(generateRandomBytes(32)))
                              invalidateJwtSignOutput()
                            }}
                          >
                            <RefreshCw className="h-3 w-3" />
                            {t("jwtGenerateSecret256")}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() => {
                              setJwtHmacEncoding("base64")
                              setJwtHmacSecret(bytesToBase64Url(generateRandomBytes(64)))
                              invalidateJwtSignOutput()
                            }}
                          >
                            <RefreshCw className="h-3 w-3" />
                            {t("jwtGenerateSecret512")}
                          </Button>
                        </div>
                      </div>

                      <SegmentedControl
                        value={jwtHmacEncoding}
                        onValueChange={(next) => {
                          setJwtHmacEncoding(next as HmacSecretEncoding)
                          invalidateJwtSignOutput()
                        }}
                        className="grid w-full grid-cols-3"
                        aria-label={t("jwtHmacEncodingLabel")}
                      >
                        <SegmentedControlItem value="utf8">{t("jwtEncodingUtf8")}</SegmentedControlItem>
                        <SegmentedControlItem value="hex">{t("jwtEncodingHex")}</SegmentedControlItem>
                        <SegmentedControlItem value="base64">{t("jwtEncodingBase64")}</SegmentedControlItem>
                      </SegmentedControl>

                      <Input
                        id={`${fieldId}-jwt-hmac-secret`}
                        value={jwtHmacSecret}
                        onChange={(event) => {
                          setJwtHmacSecret(event.target.value)
                          invalidateJwtSignOutput()
                        }}
                        placeholder={t("jwtHmacSecretPlaceholder")}
                        className="font-mono text-xs sm:text-sm"
                      />
                    </div>
                  ) : (
                    <div className="space-y-2 border-t border-[var(--md-sys-color-outline-variant)] pt-3">
                      <Label htmlFor={`${fieldId}-jwt-priv-key`}>
                        {t("jwtSignPrivateKeyLabel")}
                      </Label>
                      <Textarea
                        id={`${fieldId}-jwt-priv-key`}
                        rows={5}
                        value={jwtSignPrivateKey}
                        onChange={(event) => {
                          setJwtSignPrivateKey(event.target.value)
                          invalidateJwtSignOutput()
                        }}
                        placeholder={t("jwtSignPrivateKeyPlaceholder")}
                        spellCheck={false}
                        className="font-mono text-xs"
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="button"
                      onClick={() => void runSignJwt()}
                      disabled={isBusy}
                      className="min-h-11 flex-1 gap-2"
                    >
                      {runningTask === "jwt-sign" ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          {t("working")}
                        </>
                      ) : (
                        <>
                          <Play className="h-4 w-4" />
                          {t("jwtSignAction")}
                        </>
                      )}
                    </Button>
                    {runningTask === "jwt-sign" && (
                      <Button
                        type="button"
                        variant="destructive"
                        onClick={supersedeActiveTask}
                        className="min-h-11 gap-1.5"
                      >
                        <Square className="h-4 w-4" />
                        {t("cancel")}
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>

              <Card className="rounded-[var(--md-sys-shape-corner-extra-large)] border-[var(--md-sys-color-outline-variant)]">
                <CardHeader className="p-4 sm:p-6">
                  <CardTitle className="text-base sm:text-lg">{t("jwtSignOutputTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                  {jwtSignError && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-2xl bg-[var(--md-sys-color-error-container)] p-3.5 text-sm text-[var(--md-sys-color-on-error-container)]"
                    >
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{jwtSignError}</span>
                    </div>
                  )}

                  {!jwtSignResult ? (
                    !jwtSignError && (
                      <div className="flex min-h-80 flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                        <Fingerprint className="mb-3 h-8 w-8 opacity-50" />
                        <p>{t("jwtSignOutputEmpty")}</p>
                      </div>
                    )
                  ) : (
                    <div className="space-y-4">
                      {jwtSignResult.hmacStrengthWarning && (
                        <div
                          role="note"
                          className="flex items-start gap-2.5 rounded-2xl bg-[var(--md-sys-color-warning-container)] p-3 text-xs leading-5 text-[var(--md-sys-color-on-warning-container)]"
                        >
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                          <span>{t("jwtHmacWeakWarning")}</span>
                        </div>
                      )}

                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1.5 text-xs"
                          onClick={handleSendSignedJwtToVerify}
                        >
                          <ArrowRightLeft className="h-3.5 w-3.5" />
                          {t("sendJwtToVerify")}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1.5 text-xs"
                          onClick={() => openInTool("jwt", jwtSignResult.token, t("title"))}
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          {t("openInJwtParser")}
                        </Button>
                      </div>

                      <ArtifactBlock
                        id={`${fieldId}-signed-jwt-out`}
                        label={t("jwtSignedTokenLabel")}
                        value={jwtSignResult.token}
                        rows={5}
                        source={`${t("title")} · ${t("jwtSignedTokenLabel")}`}
                        copied={Boolean(copiedMap.signedJwt)}
                        onCopy={() => void handleCopy("signedJwt", jwtSignResult.token)}
                        copyLabel={t("copy")}
                        copiedLabel={t("copied")}
                      />

                      {jwtSignResult.matchedPublicKeyPem && (
                        <ArtifactBlock
                          id={`${fieldId}-signed-pub-out`}
                          label={t("jwtMatchedPubPemLabel")}
                          value={jwtSignResult.matchedPublicKeyPem}
                          rows={4}
                          source={`${t("title")} · ${t("jwtMatchedPubPemLabel")}`}
                          copied={Boolean(copiedMap.signedPub)}
                          onCopy={() =>
                            void handleCopy("signedPub", jwtSignResult.matchedPublicKeyPem!)
                          }
                          copyLabel={t("copy")}
                          copiedLabel={t("copied")}
                        />
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          ) : (
            <div className="grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,0.98fr)_minmax(0,1.02fr)]">
              <Card className="rounded-[var(--md-sys-shape-corner-extra-large)] border-[var(--md-sys-color-outline-variant)]">
                <CardHeader className="p-4 sm:p-6">
                  <CardTitle className="text-base sm:text-lg">{t("jwtModeVerify")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 gap-1 text-xs"
                      onClick={() => void handleGenerateSampleVerifyJwt()}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {t("jwtSampleSignedJwt")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => {
                        setJwtVerifyToken(SAMPLE_ALG_NONE_JWT)
                        invalidateJwtVerifyOutput()
                      }}
                    >
                      {t("jwtSampleAlgNone")}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="ml-auto h-8 gap-1 text-xs"
                      disabled={!jwtVerifyToken}
                      onClick={() => {
                        setJwtVerifyToken("")
                        invalidateJwtVerifyOutput()
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t("clear")}
                    </Button>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor={`${fieldId}-verify-token`}>{t("jwtVerifyTokenLabel")}</Label>
                    <Textarea
                      id={`${fieldId}-verify-token`}
                      data-primary-input={activeTab === "jwt" && jwtMode === "verify" ? "" : undefined}
                      rows={4}
                      value={jwtVerifyToken}
                      onChange={(event) => {
                        setJwtVerifyToken(event.target.value)
                        invalidateJwtVerifyOutput()
                      }}
                      placeholder={t("jwtVerifyTokenPlaceholder")}
                      spellCheck={false}
                      className="font-mono text-xs leading-5"
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label htmlFor={`${fieldId}-verify-key`}>{t("jwtVerifyKeyLabel")}</Label>
                      <Button type="button" variant="outline" size="sm" asChild className="h-7 gap-1 px-2 text-xs">
                        <label className="cursor-pointer">
                          <FileUp className="h-3.5 w-3.5" />
                          {t("jwtVerifyUploadKey")}
                          <input
                            type="file"
                            className="sr-only"
                            accept=".pem,.pub,.crt,.cer,.der,.jwk,.jwks,.json,.txt"
                            onChange={(event) => void handleLoadKeyFile(event, "verifyKey")}
                          />
                        </label>
                      </Button>
                    </div>

                    <Textarea
                      id={`${fieldId}-verify-key`}
                      rows={5}
                      value={jwtVerifyKey}
                      onChange={(event) => {
                        setJwtVerifyKey(event.target.value)
                        invalidateJwtVerifyOutput()
                      }}
                      placeholder={t("jwtVerifyKeyPlaceholder")}
                      spellCheck={false}
                      className="font-mono text-xs leading-5"
                    />

                    <SegmentedControl
                      value={jwtVerifyHmacEncoding}
                      onValueChange={(next) => {
                        setJwtVerifyHmacEncoding(next as HmacSecretEncoding)
                        invalidateJwtVerifyOutput()
                      }}
                      className="grid w-full grid-cols-3"
                      aria-label={t("jwtHmacEncodingLabel")}
                    >
                      <SegmentedControlItem value="utf8">{t("jwtEncodingUtf8")}</SegmentedControlItem>
                      <SegmentedControlItem value="hex">{t("jwtEncodingHex")}</SegmentedControlItem>
                      <SegmentedControlItem value="base64">{t("jwtEncodingBase64")}</SegmentedControlItem>
                    </SegmentedControl>
                  </div>

                  {/* Optional assertions */}
                  <div className="space-y-3 border-t border-[var(--md-sys-color-outline-variant)] pt-3">
                    <div className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      {t("jwtAssertionsTitle")}
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5 sm:col-span-2">
                        <Label htmlFor={`${fieldId}-verify-exp-alg`}>{t("jwtExpectedAlgLabel")}</Label>
                        <Select
                          value={jwtExpectedAlg}
                          onValueChange={(next) => {
                            setJwtExpectedAlg(next as JwtAlgorithm | "any")
                            invalidateJwtVerifyOutput()
                          }}
                        >
                          <SelectTrigger id={`${fieldId}-verify-exp-alg`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="any">{t("jwtExpectedAlgAny")}</SelectItem>
                            {JWT_ALGORITHMS.map((alg) => (
                              <SelectItem key={alg} value={alg}>
                                {alg}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor={`${fieldId}-verify-iss`}>{t("jwtExpectedIssLabel")}</Label>
                        <Input
                          id={`${fieldId}-verify-iss`}
                          value={jwtExpectedIss}
                          onChange={(event) => {
                            setJwtExpectedIss(event.target.value)
                            invalidateJwtVerifyOutput()
                          }}
                          placeholder={t("jwtExpectedIssPlaceholder")}
                          className="font-mono text-xs sm:text-sm"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor={`${fieldId}-verify-aud`}>{t("jwtExpectedAudLabel")}</Label>
                        <Input
                          id={`${fieldId}-verify-aud`}
                          value={jwtExpectedAud}
                          onChange={(event) => {
                            setJwtExpectedAud(event.target.value)
                            invalidateJwtVerifyOutput()
                          }}
                          placeholder={t("jwtExpectedAudPlaceholder")}
                          className="font-mono text-xs sm:text-sm"
                        />
                      </div>

                      <div className="space-y-1.5 sm:col-span-2">
                        <Label htmlFor={`${fieldId}-verify-skew`}>{t("jwtClockSkewLabel")}</Label>
                        <NumberInput
                          id={`${fieldId}-verify-skew`}
                          value={jwtClockSkew}
                          min={0}
                          max={300}
                          onValueChange={(next) => {
                            setJwtClockSkew(next)
                            invalidateJwtVerifyOutput()
                          }}
                          className="w-36"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="button"
                      onClick={() => void runVerifyJwt()}
                      disabled={isBusy || !jwtVerifyToken.trim()}
                      className="min-h-11 flex-1 gap-2"
                    >
                      {runningTask === "jwt-verify" ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          {t("working")}
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="h-4 w-4" />
                          {t("jwtVerifyAction")}
                        </>
                      )}
                    </Button>
                    {runningTask === "jwt-verify" && (
                      <Button
                        type="button"
                        variant="destructive"
                        onClick={supersedeActiveTask}
                        className="min-h-11 gap-1.5"
                      >
                        <Square className="h-4 w-4" />
                        {t("cancel")}
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>

              <Card className="rounded-[var(--md-sys-shape-corner-extra-large)] border-[var(--md-sys-color-outline-variant)]">
                <CardHeader className="p-4 sm:p-6">
                  <CardTitle className="text-base sm:text-lg">{t("jwtClaimsSummaryTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                  {jwtVerifyError && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-2xl bg-[var(--md-sys-color-error-container)] p-3.5 text-sm text-[var(--md-sys-color-on-error-container)]"
                    >
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{jwtVerifyError}</span>
                    </div>
                  )}

                  {!jwtVerifyResult ? (
                    !jwtVerifyError && (
                      <div className="flex min-h-80 flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                        <ShieldCheck className="mb-3 h-8 w-8 opacity-50" />
                        <p>{t("jwtVerifyOutputEmpty")}</p>
                      </div>
                    )
                  ) : (
                    <div className="space-y-4">
                      {/* Primary verification status banner */}
                      <div
                        role="status"
                        className={
                          jwtVerifyResult.overallValid
                            ? "flex items-start gap-3 rounded-2xl bg-[var(--md-sys-color-success-container)] p-4 text-[var(--md-sys-color-on-success-container)]"
                            : jwtVerifyResult.signatureValid
                              ? "flex items-start gap-3 rounded-2xl bg-[var(--md-sys-color-warning-container)] p-4 text-[var(--md-sys-color-on-warning-container)]"
                              : "flex items-start gap-3 rounded-2xl bg-[var(--md-sys-color-error-container)] p-4 text-[var(--md-sys-color-on-error-container)]"
                        }
                      >
                        {jwtVerifyResult.overallValid ? (
                          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
                        ) : jwtVerifyResult.signatureValid ? (
                          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                        ) : (
                          <XCircle className="mt-0.5 h-5 w-5 shrink-0" />
                        )}
                        <div className="space-y-1.5">
                          <div className="font-semibold">
                            {t(
                              jwtVerifyResult.status === "valid"
                                ? "jwtStatusTitle_valid"
                                : jwtVerifyResult.status === "claims-invalid"
                                  ? "jwtStatusTitle_claimsInvalid"
                                  : jwtVerifyResult.status === "rejected-alg"
                                    ? "jwtStatusTitle_rejectedAlg"
                                    : jwtVerifyResult.status === "key-error"
                                      ? "jwtStatusTitle_keyError"
                                      : "jwtStatusTitle_signatureInvalid",
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            <Badge
                              variant="secondary"
                              className={
                                jwtVerifyResult.signatureValid
                                  ? "bg-[var(--md-sys-color-surface)] text-[var(--md-sys-color-on-surface)]"
                                  : "bg-[var(--md-sys-color-surface)] text-[var(--md-sys-color-error)]"
                              }
                            >
                              {jwtVerifyResult.signatureValid
                                ? t("jwtSigBadgeValid")
                                : t("jwtSigBadgeInvalid")}
                            </Badge>
                            <Badge
                              variant="secondary"
                              className="bg-[var(--md-sys-color-surface)] text-[var(--md-sys-color-on-surface)]"
                            >
                              {jwtVerifyResult.claimsValid
                                ? t("jwtClaimsBadgeValid")
                                : t("jwtClaimsBadgeInvalid")}
                            </Badge>
                            {jwtVerifyResult.algorithm && (
                              <Badge
                                variant="secondary"
                                className="bg-[var(--md-sys-color-surface)] font-mono text-[var(--md-sys-color-on-surface)]"
                              >
                                alg={jwtVerifyResult.algorithm}
                              </Badge>
                            )}
                          </div>
                          {jwtVerifyResult.errorDetail && (
                            <p className="font-mono text-xs opacity-90">{jwtVerifyResult.errorDetail}</p>
                          )}
                        </div>
                      </div>

                      {/* Diagnostics */}
                      <ul className="space-y-1.5 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3 text-xs">
                        {jwtVerifyResult.diagnostics.map((diag, idx) => (
                          <li key={`${diag}-${idx}`} className="flex items-start gap-2">
                            <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--md-sys-color-primary)]" />
                            <span>{renderDiagnosticText(diag)}</span>
                          </li>
                        ))}
                      </ul>

                      {/* Structured claim checks (iat / nbf / exp / iss / aud) */}
                      {(jwtVerifyResult.checks.iat ||
                        jwtVerifyResult.checks.nbf ||
                        jwtVerifyResult.checks.exp ||
                        jwtVerifyResult.checks.iss ||
                        jwtVerifyResult.checks.aud) && (
                        <div className="grid gap-2 sm:grid-cols-2">
                          {(["iat", "nbf", "exp"] as const).map((claimKey) => {
                            const check = jwtVerifyResult.checks[claimKey]
                            if (!check) return null
                            return (
                              <div
                                key={claimKey}
                                className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono font-semibold">{claimKey}</span>
                                  <span
                                    className={
                                      check.valid
                                        ? "font-medium text-[var(--md-sys-color-primary)]"
                                        : "font-medium text-[var(--md-sys-color-error)]"
                                    }
                                  >
                                    {check.valid ? "OK" : "FAIL"}
                                  </span>
                                </div>
                                <div className="mt-1 break-all font-mono text-[var(--md-sys-color-on-surface-variant)]">
                                  {check.iso ?? String(check.value ?? "—")}
                                </div>
                              </div>
                            )
                          })}
                          {(["iss", "aud"] as const).map((claimKey) => {
                            const check = jwtVerifyResult.checks[claimKey]
                            if (!check) return null
                            return (
                              <div
                                key={claimKey}
                                className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono font-semibold">{claimKey}</span>
                                  <span
                                    className={
                                      check.valid
                                        ? "font-medium text-[var(--md-sys-color-primary)]"
                                        : "font-medium text-[var(--md-sys-color-error)]"
                                    }
                                  >
                                    {check.valid ? "OK" : "FAIL"}
                                  </span>
                                </div>
                                <div className="mt-1 break-all font-mono text-[var(--md-sys-color-on-surface-variant)]">
                                  {Array.isArray(check.actual)
                                    ? check.actual.join(", ")
                                    : String(check.actual ?? "—")}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )}

                      {/* Key / Cert provenance */}
                      {(jwtVerifyResult.keySourceKind || jwtVerifyResult.jwkThumbprint || jwtVerifyResult.matchedKid) && (
                        <div className="grid gap-3 sm:grid-cols-2">
                          {jwtVerifyResult.keySourceKind && (
                            <div className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3">
                              <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                                {t("jwtKeySourceLabel")}
                              </div>
                              <div className="mt-1 font-mono text-xs font-semibold">
                                {jwtVerifyResult.keySourceKind}
                              </div>
                            </div>
                          )}
                          {(jwtVerifyResult.matchedKid || jwtVerifyResult.jwkThumbprint) && (
                            <div className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] p-3">
                              <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                                {t("jwtMatchedKidLabel")}
                              </div>
                              <div className="mt-1 break-all font-mono text-xs">
                                {jwtVerifyResult.matchedKid ?? jwtVerifyResult.jwkThumbprint}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {jwtVerifyResult.certificateSummary && (
                        <div className="space-y-1.5 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3 text-xs">
                          <div className="font-semibold text-[var(--md-sys-color-on-surface)]">
                            {t("jwtCertInfoTitle")}
                          </div>
                          <div className="break-all font-mono">
                            Subject: {jwtVerifyResult.certificateSummary.subject}
                          </div>
                          <div className="break-all font-mono">
                            SHA-256: {jwtVerifyResult.certificateSummary.fingerprintSha256}
                          </div>
                          <div className="font-mono text-[var(--md-sys-color-on-surface-variant)]">
                            {jwtVerifyResult.certificateSummary.notBefore} →{" "}
                            {jwtVerifyResult.certificateSummary.notAfter}
                          </div>
                        </div>
                      )}

                      {verifyHeaderJsonString && (
                        <ArtifactBlock
                          id={`${fieldId}-verify-header-out`}
                          label={t("jwtDecodedHeaderLabel")}
                          value={verifyHeaderJsonString}
                          rows={4}
                          source={`${t("title")} · ${t("jwtDecodedHeaderLabel")}`}
                          copied={Boolean(copiedMap.verifyHeader)}
                          onCopy={() => void handleCopy("verifyHeader", verifyHeaderJsonString)}
                          copyLabel={t("copy")}
                          copiedLabel={t("copied")}
                        />
                      )}

                      {verifyPayloadJsonString && (
                        <ArtifactBlock
                          id={`${fieldId}-verify-payload-out`}
                          label={t("jwtDecodedPayloadLabel")}
                          value={verifyPayloadJsonString}
                          rows={6}
                          source={`${t("title")} · ${t("jwtDecodedPayloadLabel")}`}
                          copied={Boolean(copiedMap.verifyPayload)}
                          onCopy={() => void handleCopy("verifyPayload", verifyPayloadJsonString)}
                          copyLabel={t("copy")}
                          copiedLabel={t("copied")}
                        />
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
