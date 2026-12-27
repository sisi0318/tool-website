"use client"

import type React from "react"
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import {
  AlertCircle,
  ArrowRightLeft,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileKey2,
  FileLock2,
  FileUp,
  Fingerprint,
  KeyRound,
  Loader2,
  Lock,
  LockOpen,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react"

import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import { takeInputFiles } from "@/lib/file-input"
import {
  SSH_AGE_LIMITS,
  SSH_DEMO_PUBLIC_KEYS,
  SshAgeCryptoError,
  decryptAgeFile,
  decryptAgeText,
  encryptAgeFile,
  encryptAgeText,
  formatByteSize,
  generateAgeKeypair,
  generateSshKeypair,
  inspectAndConvertKey,
  parseAgeIdentities,
  resolveSshAgeFeature,
  unwrapIncomingTransferValue,
  validateAgeInputFile,
  validateKeyTextFile,
  type AgeCryptoAuthMode,
  type AgeFileDecryptResult,
  type AgeFileEncryptResult,
  type AgeIdentityMode,
  type AgeKeypairResult,
  type AgeTextDecryptResult,
  type AgeTextEncryptResult,
  type ParsedAgeIdentity,
  type SshAgeCryptoErrorCode,
  type SshAgeFeatureTab,
  type SshInputFormat,
  type SshKeyAlgorithm,
  type SshKeyBundle,
} from "@/lib/ssh-age-crypto-tools"
import { readTextFile, TextFileError } from "@/lib/text-file"
import { zhSshAgeCrypto } from "@/lib/translations/zh-namespaces/sshAgeCrypto"

const DOWNLOAD_REVOKE_DELAY_MS = 1000

type AgeDirection = "encrypt" | "decrypt"
type AgePayloadType = "text" | "file"

interface ErrorBannerState {
  code: SshAgeCryptoErrorCode
  detail?: string
}

function interpolate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) =>
    key in vars ? String(vars[key]) : `{${key}}`,
  )
}

function formatLabelKey(format: SshInputFormat): string {
  switch (format) {
    case "openssh-public":
      return "formatLabel_opensshPublic"
    case "openssh-private":
      return "formatLabel_opensshPrivate"
    case "spki-pem":
      return "formatLabel_spkiPem"
    case "pkcs8-pem":
      return "formatLabel_pkcs8Pem"
    case "pkcs1-rsa-public":
      return "formatLabel_pkcs1RsaPublic"
    case "pkcs1-rsa-private":
      return "formatLabel_pkcs1RsaPrivate"
    case "sec1-ec-private":
      return "formatLabel_sec1EcPrivate"
    case "jwk-public":
      return "formatLabel_jwkPublic"
    case "jwk-private":
      return "formatLabel_jwkPrivate"
  }
}

function normalizeError(err: unknown): ErrorBannerState {
  if (err instanceof SshAgeCryptoError) {
    return { code: err.code, detail: err.detail }
  }
  if (err instanceof TextFileError) {
    return { code: err.code === "tooLarge" ? "inputTooLarge" : "invalidFileType" }
  }
  return {
    code: "invalidSshKey",
    detail: err instanceof Error ? err.message : undefined,
  }
}

function suggestedSshFilePrefix(bundle: SshKeyBundle): string {
  if (bundle.family === "ed25519") return "id_ed25519"
  if (bundle.family === "ecdsa") return `id_ecdsa_${bundle.curve?.toLowerCase() ?? "p256"}`
  return `id_rsa_${bundle.bitLength}`
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    return new Uint8Array(await blob.arrayBuffer())
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result))
      } else {
        reject(new Error("Failed to read file bytes"))
      }
    }
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"))
    reader.readAsArrayBuffer(blob)
  })
}

export default function SshAgeCryptoPage() {
  const t = useTranslations("sshAgeCrypto", zhSshAgeCrypto)
  const runtimeParams = useToolRuntimeParams()
  const { toast } = useToast()

  const baseId = useId()
  const keygenCommentId = `${baseId}-keygen-comment`
  const convertInputId = `${baseId}-convert-input`
  const convertCommentId = `${baseId}-convert-comment`
  const ageIdentityId = `${baseId}-age-identity`
  const ageRecipientsId = `${baseId}-age-recipients`
  const agePassphraseId = `${baseId}-age-passphrase`
  const ageTextInputId = `${baseId}-age-text-input`
  const ageArmorToggleId = `${baseId}-age-armor-toggle`

  const convertFileInputRef = useRef<HTMLInputElement | null>(null)
  const ageFileInputRef = useRef<HTMLInputElement | null>(null)
  const taskSeqRef = useRef(0)
  const copyTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const downloadTimersRef = useRef<Map<ReturnType<typeof setTimeout>, string>>(new Map())

  const [activeTab, setActiveTab] = useState<SshAgeFeatureTab>("ssh-keygen")
  const activeTabRef = useRef<SshAgeFeatureTab>("ssh-keygen")
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [errorBanner, setErrorBanner] = useState<ErrorBannerState | null>(null)

  // Mode 1: SSH Keygen state
  const [keygenAlgorithm, setKeygenAlgorithm] = useState<SshKeyAlgorithm>("ed25519")
  const [keygenComment, setKeygenComment] = useState<string>("user@workstation")
  const [keygenBusy, setKeygenBusy] = useState(false)
  const [keygenBundle, setKeygenBundle] = useState<SshKeyBundle | null>(null)
  const [keygenPrivateRevealed, setKeygenPrivateRevealed] = useState(false)

  // Mode 2: SSH / PEM / JWK Convert state
  const [convertInput, setConvertInput] = useState("")
  const [convertCommentOverride, setConvertCommentOverride] = useState("")
  const [convertBusy, setConvertBusy] = useState(false)
  const [convertBundle, setConvertBundle] = useState<SshKeyBundle | null>(null)
  const [convertPrivateRevealed, setConvertPrivateRevealed] = useState(false)

  // Mode 3: Age Crypto state
  const [ageKeyMode, setAgeKeyMode] = useState<AgeIdentityMode>("x25519")
  const [ageKeypair, setAgeKeypair] = useState<AgeKeypairResult | null>(null)
  const [ageIdentityText, setAgeIdentityText] = useState("")
  const [ageIdentityRevealed, setAgeIdentityRevealed] = useState(false)
  const [ageDerivedIdentities, setAgeDerivedIdentities] = useState<ParsedAgeIdentity[]>([])

  const [ageDirection, setAgeDirection] = useState<AgeDirection>("encrypt")
  const [agePayloadType, setAgePayloadType] = useState<AgePayloadType>("text")
  const [ageAuthMode, setAgeAuthMode] = useState<AgeCryptoAuthMode>("recipients")
  const [ageRecipientsText, setAgeRecipientsText] = useState("")
  const [agePassphrase, setAgePassphrase] = useState("")
  const [agePassphraseRevealed, setAgePassphraseRevealed] = useState(false)
  const [ageWorkFactor, setAgeWorkFactor] = useState<number>(SSH_AGE_LIMITS.defaultScryptWorkFactor)
  const [ageFileArmored, setAgeFileArmored] = useState(false)

  const [ageTextInput, setAgeTextInput] = useState("")
  const [ageBusy, setAgeBusy] = useState(false)
  const [ageTextEncryptResult, setAgeTextEncryptResult] = useState<AgeTextEncryptResult | null>(null)
  const [ageTextDecryptResult, setAgeTextDecryptResult] = useState<AgeTextDecryptResult | null>(null)

  const [ageSelectedFile, setAgeSelectedFile] = useState<File | null>(null)
  const [ageFileEncryptResult, setAgeFileEncryptResult] = useState<AgeFileEncryptResult | null>(null)
  const [ageFileDecryptResult, setAgeFileDecryptResult] = useState<AgeFileDecryptResult | null>(null)

  // Unmount cleanup: revoke all pending Object URLs & clear timers & invalidate in-flight tasks
  useEffect(() => {
    activeTabRef.current = activeTab
  }, [activeTab])

  useEffect(() => {
    const copyTimers = copyTimersRef.current
    const downloadTimers = downloadTimersRef.current
    return () => {
      taskSeqRef.current += 1
      for (const timer of copyTimers.values()) clearTimeout(timer)
      copyTimers.clear()
      for (const [timer, url] of downloadTimers.entries()) {
        clearTimeout(timer)
        URL.revokeObjectURL(url)
      }
      downloadTimers.clear()
    }
  }, [])

  const triggerManagedDownload = useCallback(
    (blob: Blob, filename: string) => {
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement("a")
      anchor.href = url
      anchor.download = filename
      anchor.style.display = "none"
      document.body.appendChild(anchor)
      try {
        anchor.click()
      } finally {
        anchor.remove()
      }
      const timer = setTimeout(() => {
        URL.revokeObjectURL(url)
        downloadTimersRef.current.delete(timer)
      }, DOWNLOAD_REVOKE_DELAY_MS)
      downloadTimersRef.current.set(timer, url)
      toast({ title: interpolate(t("toastDownloaded"), { filename }) })
    },
    [t, toast],
  )

  const handleCopy = useCallback(
    async (id: string, text: string) => {
      if (!text) return
      const ok = await copyTextToClipboard(text)
      if (!ok) return
      setCopiedId(id)
      const prev = copyTimersRef.current.get(id)
      if (prev) clearTimeout(prev)
      const timer = setTimeout(() => {
        setCopiedId((curr) => (curr === id ? null : curr))
        copyTimersRef.current.delete(id)
      }, 1600)
      copyTimersRef.current.set(id, timer)
      toast({ title: t("toastCopied") })
    },
    [t, toast],
  )

  // Clear all sensitive secrets in memory (called on reset and mode switches)
  const wipeSensitiveState = useCallback(() => {
    taskSeqRef.current += 1
    setErrorBanner(null)
    setKeygenBusy(false)
    setKeygenBundle(null)
    setKeygenPrivateRevealed(false)
    setConvertBusy(false)
    setConvertInput("")
    setConvertCommentOverride("")
    setConvertBundle(null)
    setConvertPrivateRevealed(false)
    setAgeBusy(false)
    setAgeKeypair(null)
    setAgeIdentityText("")
    setAgeIdentityRevealed(false)
    setAgeDerivedIdentities([])
    setAgePassphrase("")
    setAgePassphraseRevealed(false)
    setAgeTextEncryptResult(null)
    setAgeTextDecryptResult(null)
    setAgeFileEncryptResult(null)
    setAgeFileDecryptResult(null)
  }, [])

  const handleTabChange = useCallback(
    (next: string) => {
      const nextTab = resolveSshAgeFeature(next)
      if (nextTab === activeTabRef.current) return
      // Wipe sensitive keys & passphrases when switching modes
      wipeSensitiveState()
      activeTabRef.current = nextTab
      setActiveTab(nextTab)
    },
    [wipeSensitiveState],
  )

  // Sync deep-link ?feature= param through the same sensitive-state wipe path
  useEffect(() => {
    const feature = runtimeParams?.feature
    if (!feature) return
    const nextTab = resolveSshAgeFeature(feature)
    if (nextTab === activeTabRef.current) return
    wipeSensitiveState()
    activeTabRef.current = nextTab
    setActiveTab(nextTab)
  }, [runtimeParams?.feature, wipeSensitiveState])

  const handleResetAll = useCallback(() => {
    wipeSensitiveState()
    setAgeRecipientsText("")
    setAgeTextInput("")
    setAgeSelectedFile(null)
    toast({ title: t("toastSensitiveCleared") })
  }, [t, toast, wipeSensitiveState])

  // Incoming transfer handler (validate completely BEFORE replacing old state)
  useIncomingInput(
    useCallback(
      (transfer) => {
        let resolved
        try {
          resolved = unwrapIncomingTransferValue(transfer.value)
        } catch (err) {
          setErrorBanner(normalizeError(err))
          return
        }
        if (!resolved) {
          setErrorBanner({ code: "invalidFileType" })
          return
        }

        if (resolved.kind === "ssh-key-text" && resolved.text) {
          const seq = ++taskSeqRef.current
          setConvertBusy(true)
          void inspectAndConvertKey(resolved.text)
            .then((bundle) => {
              if (seq !== taskSeqRef.current) return
              if (activeTabRef.current !== "ssh-convert") {
                wipeSensitiveState()
              }
              setErrorBanner(null)
              activeTabRef.current = "ssh-convert"
              setActiveTab("ssh-convert")
              setConvertInput(resolved.text ?? "")
              setConvertCommentOverride("")
              setConvertBundle(bundle)
              setConvertPrivateRevealed(false)
              toast({ title: t("toastIncomingLoaded") })
            })
            .catch((err) => {
              if (seq !== taskSeqRef.current) return
              setErrorBanner(normalizeError(err))
            })
            .finally(() => {
              if (seq === taskSeqRef.current) setConvertBusy(false)
            })
          return
        }

        if (resolved.kind === "age-identity-text" && resolved.text) {
          const seq = ++taskSeqRef.current
          void parseAgeIdentities(resolved.text)
            .then((identities) => {
              if (seq !== taskSeqRef.current) return
              if (activeTabRef.current !== "age-crypto") {
                wipeSensitiveState()
              }
              setErrorBanner(null)
              activeTabRef.current = "age-crypto"
              setActiveTab("age-crypto")
              setAgeIdentityText(resolved.text ?? "")
              setAgeDerivedIdentities(identities)
              setAgeIdentityRevealed(false)
              setAgeDirection("decrypt")
              setAgeAuthMode("recipients")
              toast({ title: t("toastIncomingLoaded") })
            })
            .catch((err) => {
              if (seq !== taskSeqRef.current) return
              setErrorBanner(normalizeError(err))
            })
          return
        }

        if (activeTabRef.current !== resolved.targetTab) {
          wipeSensitiveState()
        }
        setErrorBanner(null)
        activeTabRef.current = resolved.targetTab
        setActiveTab(resolved.targetTab)
        if (resolved.kind === "age-ciphertext-text" && resolved.text) {
          setAgeDirection("decrypt")
          setAgePayloadType("text")
          setAgeTextInput(resolved.text)
          setAgeTextDecryptResult(null)
        } else if (resolved.kind === "age-recipient-text" && resolved.text) {
          setAgeDirection("encrypt")
          setAgeAuthMode("recipients")
          setAgeRecipientsText(resolved.text)
        } else if (resolved.kind === "age-plaintext-text" && resolved.text) {
          setAgeDirection("encrypt")
          setAgePayloadType("text")
          setAgeTextInput(resolved.text)
          setAgeTextEncryptResult(null)
        } else if (resolved.kind === "age-file" && resolved.file) {
          setAgePayloadType("file")
          setAgeDirection(resolved.ageDirection ?? "encrypt")
          setAgeSelectedFile(resolved.file)
          setAgeFileEncryptResult(null)
          setAgeFileDecryptResult(null)
        }
        toast({ title: t("toastIncomingLoaded") })
      },
      [t, toast, wipeSensitiveState],
    ),
  )

  // ============================================================================
  // Mode 1: SSH Keygen Actions
  // ============================================================================

  const handleGenerateSshKeypair = useCallback(async () => {
    const seq = ++taskSeqRef.current
    setErrorBanner(null)
    setKeygenBusy(true)
    setKeygenPrivateRevealed(false)
    try {
      const bundle = await generateSshKeypair(keygenAlgorithm, keygenComment)
      if (seq !== taskSeqRef.current) return
      setKeygenBundle(bundle)
      toast({
        title: interpolate(t("toastKeygenSuccess"), { algorithm: bundle.algorithmLabel }),
      })
    } catch (err) {
      if (seq !== taskSeqRef.current) return
      setErrorBanner(normalizeError(err))
    } finally {
      if (seq === taskSeqRef.current) setKeygenBusy(false)
    }
  }, [keygenAlgorithm, keygenComment, t, toast])

  // ============================================================================
  // Mode 2: SSH / PEM / JWK Convert Actions
  // ============================================================================

  const runConvert = useCallback(
    async (rawText: string, commentOverride?: string) => {
      const seq = ++taskSeqRef.current
      setErrorBanner(null)
      setConvertBusy(true)
      try {
        const bundle = await inspectAndConvertKey(
          rawText,
          commentOverride && commentOverride.trim().length > 0 ? commentOverride : undefined,
        )
        if (seq !== taskSeqRef.current) return
        setConvertBundle(bundle)
        setConvertPrivateRevealed(false)
        toast({
          title: interpolate(t("toastConvertSuccess"), { algorithm: bundle.algorithmLabel }),
        })
      } catch (err) {
        if (seq !== taskSeqRef.current) return
        setErrorBanner(normalizeError(err))
      } finally {
        if (seq === taskSeqRef.current) setConvertBusy(false)
      }
    },
    [t, toast],
  )

  const handleLoadDemoKey = useCallback(
    async (kind: "ed25519" | "ecdsaP256") => {
      const sample = SSH_DEMO_PUBLIC_KEYS[kind]
      setConvertInput(sample)
      setConvertCommentOverride("")
      await runConvert(sample)
    },
    [runConvert],
  )

  const handleImportKeyFile = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const [file] = takeInputFiles(event)
      if (!file) return
      // Validate size & MIME BEFORE modifying existing state
      try {
        validateKeyTextFile(file)
      } catch (err) {
        setErrorBanner(normalizeError(err))
        return
      }
      const seq = ++taskSeqRef.current
      setConvertBusy(true)
      try {
        const text = await readTextFile(file, SSH_AGE_LIMITS.maxKeyTextChars)
        const bundle = await inspectAndConvertKey(
          text,
          convertCommentOverride.trim() ? convertCommentOverride : undefined,
        )
        if (seq !== taskSeqRef.current) return
        setErrorBanner(null)
        setConvertInput(text)
        setConvertBundle(bundle)
        setConvertPrivateRevealed(false)
        toast({
          title: interpolate(t("toastConvertSuccess"), { algorithm: bundle.algorithmLabel }),
        })
      } catch (err) {
        if (seq !== taskSeqRef.current) return
        setErrorBanner(normalizeError(err))
      } finally {
        if (seq === taskSeqRef.current) setConvertBusy(false)
      }
    },
    [convertCommentOverride, t, toast],
  )

  // ============================================================================
  // Mode 3: Age Crypto Actions
  // ============================================================================

  const handleGenerateAgeKeypair = useCallback(async () => {
    const seq = ++taskSeqRef.current
    setErrorBanner(null)
    try {
      const generated = await generateAgeKeypair(ageKeyMode)
      if (seq !== taskSeqRef.current) return
      setAgeKeypair(generated)
      setAgeIdentityText(generated.identity)
      setAgeIdentityRevealed(false)
      setAgeDerivedIdentities([
        {
          identity: generated.identity,
          recipient: generated.recipient,
          mode: generated.mode,
        },
      ])
      setAgeRecipientsText(generated.recipient)
      toast({ title: t("toastAgeKeygenSuccess") })
    } catch (err) {
      if (seq !== taskSeqRef.current) return
      setErrorBanner(normalizeError(err))
    }
  }, [ageKeyMode, t, toast])

  const handleDeriveAgeRecipients = useCallback(async () => {
    const seq = ++taskSeqRef.current
    setErrorBanner(null)
    try {
      const parsed = await parseAgeIdentities(ageIdentityText)
      if (seq !== taskSeqRef.current) return
      setAgeDerivedIdentities(parsed)
    } catch (err) {
      if (seq !== taskSeqRef.current) return
      setErrorBanner(normalizeError(err))
    }
  }, [ageIdentityText])

  const handleUseDerivedAsRecipients = useCallback(() => {
    if (ageDerivedIdentities.length === 0) return
    setAgeAuthMode("recipients")
    setAgeRecipientsText(ageDerivedIdentities.map((item) => item.recipient).join("\n"))
  }, [ageDerivedIdentities])

  const handleSelectAgeFile = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const [file] = takeInputFiles(event)
    if (!file) return
    // Validate BEFORE replacing old file/results
    try {
      validateAgeInputFile(file)
    } catch (err) {
      setErrorBanner(normalizeError(err))
      return
    }
    setErrorBanner(null)
    setAgeSelectedFile(file)
    setAgeFileEncryptResult(null)
    setAgeFileDecryptResult(null)
  }, [])

  const handleRunAgeOperation = useCallback(async () => {
    const seq = ++taskSeqRef.current
    setErrorBanner(null)
    setAgeBusy(true)

    try {
      if (agePayloadType === "text") {
        if (ageDirection === "encrypt") {
          const result = await encryptAgeText({
            plaintext: ageTextInput,
            authMode: ageAuthMode,
            recipientsText: ageRecipientsText,
            passphrase: agePassphrase,
            scryptWorkFactor: ageWorkFactor,
          })
          if (seq !== taskSeqRef.current) return
          setAgeTextEncryptResult(result)
          setAgeTextDecryptResult(null)
          toast({ title: t("toastAgeEncryptSuccess") })
        } else {
          const result = await decryptAgeText({
            ciphertextText: ageTextInput,
            authMode: ageAuthMode,
            identitiesText: ageIdentityText,
            passphrase: agePassphrase,
          })
          if (seq !== taskSeqRef.current) return
          setAgeTextDecryptResult(result)
          setAgeTextEncryptResult(null)
          toast({ title: t("toastAgeDecryptSuccess") })
        }
      } else {
        if (!ageSelectedFile) {
          throw new SshAgeCryptoError("emptyAgeInput")
        }
        validateAgeInputFile(ageSelectedFile)
        const fileBytes = await readBlobBytes(ageSelectedFile)
        if (seq !== taskSeqRef.current) return

        if (ageDirection === "encrypt") {
          const result = await encryptAgeFile({
            fileBytes,
            fileName: ageSelectedFile.name,
            authMode: ageAuthMode,
            recipientsText: ageRecipientsText,
            passphrase: agePassphrase,
            scryptWorkFactor: ageWorkFactor,
            armored: ageFileArmored,
          })
          if (seq !== taskSeqRef.current) return
          setAgeFileEncryptResult(result)
          setAgeFileDecryptResult(null)
          toast({ title: t("toastAgeEncryptSuccess") })
        } else {
          const result = await decryptAgeFile({
            fileBytes,
            fileName: ageSelectedFile.name,
            authMode: ageAuthMode,
            identitiesText: ageIdentityText,
            passphrase: agePassphrase,
          })
          if (seq !== taskSeqRef.current) return
          setAgeFileDecryptResult(result)
          setAgeFileEncryptResult(null)
          toast({ title: t("toastAgeDecryptSuccess") })
        }
      }
    } catch (err) {
      if (seq !== taskSeqRef.current) return
      setErrorBanner(normalizeError(err))
    } finally {
      if (seq === taskSeqRef.current) setAgeBusy(false)
    }
  }, [
    ageAuthMode,
    ageDirection,
    ageFileArmored,
    ageIdentityText,
    agePassphrase,
    agePayloadType,
    ageRecipientsText,
    ageSelectedFile,
    ageTextInput,
    ageWorkFactor,
    t,
    toast,
  ])

  const handleSwapCiphertextToDecrypt = useCallback(() => {
    if (!ageTextEncryptResult) return
    setAgeDirection("decrypt")
    setAgePayloadType("text")
    setAgeTextInput(ageTextEncryptResult.armoredText)
    setAgeTextEncryptResult(null)
    setAgeTextDecryptResult(null)
    setErrorBanner(null)
  }, [ageTextEncryptResult])

  const ageOutputFileForTransfer = useMemo(() => {
    if (ageFileEncryptResult) {
      return new File([new Uint8Array(ageFileEncryptResult.bytes)], ageFileEncryptResult.fileName, {
        type: ageFileEncryptResult.mimeType,
      })
    }
    if (ageFileDecryptResult) {
      return new File([new Uint8Array(ageFileDecryptResult.bytes)], ageFileDecryptResult.fileName, {
        type: "application/octet-stream",
      })
    }
    return null
  }, [ageFileDecryptResult, ageFileEncryptResult])

  // Render helper for SSH Bundle (used by both Mode 1 and Mode 2 with distinct SendToMenu sources)
  const renderSshBundlePanel = (
    bundle: SshKeyBundle,
    scope: "keygen" | "convert",
    privateRevealed: boolean,
    onTogglePrivate: () => void,
  ) => {
    const filePrefix = suggestedSshFilePrefix(bundle)
    const sendPublicSource =
      scope === "keygen" ? t("sendSourceKeygenPublic") : t("sendSourceConvertPublic")
    const sendSpkiSource =
      scope === "keygen" ? t("sendSourceKeygenSpki") : t("sendSourceConvertSpki")
    const sendJwkSource =
      scope === "keygen" ? t("sendSourceKeygenPublicJwk") : t("sendSourceConvertPublicJwk")
    const sendFpSource =
      scope === "keygen" ? t("sendSourceKeygenFingerprint") : t("sendSourceConvertFingerprint")

    return (
      <div className="flex flex-col gap-4">
        {/* Fingerprints & Randomart */}
        <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base text-[var(--md-sys-color-on-surface)]">
                <Fingerprint className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                {t("fingerprintTitle")}
              </CardTitle>
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="secondary"
                  className="border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                >
                  {bundle.algorithmLabel}
                </Badge>
                <Badge
                  variant="secondary"
                  className="border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]"
                >
                  {bundle.kind === "private" ? t("keyPairBadge") : t("publicOnlyBadge")}
                </Badge>
              </div>
            </div>
          </CardHeader>
          <CardContent className="grid gap-4 lg:grid-cols-[1fr_auto]">
            <div className="flex flex-col gap-3">
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] p-2.5">
                  <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("metaFormatLabel")}
                  </div>
                  <div className="mt-0.5 font-mono text-xs font-medium text-[var(--md-sys-color-on-surface)]">
                    {t(formatLabelKey(bundle.detectedFormat))}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] p-2.5">
                  <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("metaAlgorithmLabel")}
                  </div>
                  <div className="mt-0.5 font-mono text-xs font-medium text-[var(--md-sys-color-on-surface)]">
                    {bundle.sshKeyType}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] p-2.5">
                  <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("metaCommentLabel")}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-xs font-medium text-[var(--md-sys-color-on-surface)]">
                    {bundle.comment || t("metaNoComment")}
                  </div>
                </div>
              </div>

              {/* SHA-256 */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                    {t("fpSha256Label")}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 px-2 text-xs"
                      onClick={() => void handleCopy(`${scope}-sha256`, bundle.sha256Fingerprint)}
                    >
                      {copiedId === `${scope}-sha256` ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === `${scope}-sha256` ? t("copiedBtn") : t("copyBtn")}
                    </Button>
                    <SendToMenu
                      value={bundle.sha256Fingerprint}
                      source={sendFpSource}
                      compact
                    />
                  </div>
                </div>
                <code
                  data-testid={`${scope}-sha256-fp`}
                  className="block overflow-x-auto rounded-md border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] px-3 py-1.5 font-mono text-xs text-[var(--md-sys-color-on-surface)]"
                >
                  {bundle.sha256Fingerprint}
                </code>
              </div>

              {/* MD5 */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                    {t("fpMd5Label")}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() => void handleCopy(`${scope}-md5`, bundle.md5Fingerprint)}
                  >
                    {copiedId === `${scope}-md5` ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedId === `${scope}-md5` ? t("copiedBtn") : t("copyBtn")}
                  </Button>
                </div>
                <code
                  data-testid={`${scope}-md5-fp`}
                  className="block overflow-x-auto rounded-md border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] px-3 py-1.5 font-mono text-xs text-[var(--md-sys-color-on-surface)]"
                >
                  {bundle.md5Fingerprint}
                </code>
              </div>

              {/* JWK Thumbprint */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                    {t("fpJwkThumbprintLabel")}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() => void handleCopy(`${scope}-jkt`, bundle.jwkThumbprint)}
                  >
                    {copiedId === `${scope}-jkt` ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedId === `${scope}-jkt` ? t("copiedBtn") : t("copyBtn")}
                  </Button>
                </div>
                <code
                  data-testid={`${scope}-jwk-thumbprint`}
                  className="block overflow-x-auto rounded-md border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] px-3 py-1.5 font-mono text-xs text-[var(--md-sys-color-on-surface)]"
                >
                  {bundle.jwkThumbprint}
                </code>
              </div>
            </div>

            {/* Randomart */}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                {t("randomartTitle")}
              </span>
              <pre
                data-testid={`${scope}-randomart`}
                className="rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-highest)] p-3 font-mono text-xs leading-tight text-[var(--md-sys-color-on-surface)]"
              >
                {bundle.randomart}
              </pre>
            </div>
          </CardContent>
        </Card>

        {/* Public Key Formats */}
        <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base text-[var(--md-sys-color-on-surface)]">
              <KeyRound className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
              {t("outputPublicSectionTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 lg:grid-cols-2">
            {/* OpenSSH Public */}
            <div className="flex flex-col gap-2 lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                  {t("formatOpenSshPublic")}
                </Label>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() => void handleCopy(`${scope}-ssh-pub`, bundle.opensshPublic)}
                  >
                    {copiedId === `${scope}-ssh-pub` ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedId === `${scope}-ssh-pub` ? t("copiedBtn") : t("copyBtn")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() =>
                      triggerManagedDownload(
                        new Blob([`${bundle.opensshPublic}\n`], {
                          type: "text/plain;charset=utf-8",
                        }),
                        `${filePrefix}.pub`,
                      )
                    }
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t("downloadBtn")}
                  </Button>
                  <SendToMenu
                    value={bundle.opensshPublic}
                    source={sendPublicSource}
                    filename={`${filePrefix}.pub`}
                    compact
                  />
                </div>
              </div>
              <Textarea
                readOnly
                value={bundle.opensshPublic}
                data-testid={`${scope}-openssh-public`}
                className="min-h-[68px] resize-y bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-xs"
              />
            </div>

            {/* SPKI PEM */}
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                  {t("formatSpkiPem")}
                </Label>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() => void handleCopy(`${scope}-spki-pem`, bundle.spkiPem)}
                  >
                    {copiedId === `${scope}-spki-pem` ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedId === `${scope}-spki-pem` ? t("copiedBtn") : t("copyBtn")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() =>
                      triggerManagedDownload(
                        new Blob([`${bundle.spkiPem}\n`], {
                          type: "application/x-pem-file;charset=utf-8",
                        }),
                        `${filePrefix}.spki.pem`,
                      )
                    }
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t("downloadBtn")}
                  </Button>
                  <SendToMenu
                    value={bundle.spkiPem}
                    source={sendSpkiSource}
                    filename={`${filePrefix}.spki.pem`}
                    compact
                  />
                </div>
              </div>
              <Textarea
                readOnly
                value={bundle.spkiPem}
                data-testid={`${scope}-spki-pem`}
                className="min-h-[140px] resize-y bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-xs"
              />
            </div>

            {/* Public JWK */}
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                  {t("formatPublicJwk")}
                </Label>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() => void handleCopy(`${scope}-pub-jwk`, bundle.publicJwkJson)}
                  >
                    {copiedId === `${scope}-pub-jwk` ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedId === `${scope}-pub-jwk` ? t("copiedBtn") : t("copyBtn")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() =>
                      triggerManagedDownload(
                        new Blob([`${bundle.publicJwkJson}\n`], {
                          type: "application/json;charset=utf-8",
                        }),
                        `${filePrefix}.public.jwk.json`,
                      )
                    }
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t("downloadBtn")}
                  </Button>
                  <SendToMenu
                    value={bundle.publicJwkJson}
                    source={sendJwkSource}
                    filename={`${filePrefix}.public.jwk.json`}
                    compact
                  />
                </div>
              </div>
              <Textarea
                readOnly
                value={bundle.publicJwkJson}
                data-testid={`${scope}-public-jwk`}
                className="min-h-[140px] resize-y bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-xs"
              />
            </div>
          </CardContent>
        </Card>

        {/* Private Key Formats (masked/collapsed by default) */}
        {bundle.kind === "private" &&
          bundle.opensshPrivate &&
          bundle.pkcs8Pem &&
          bundle.privateJwkJson && (
            <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="flex items-center gap-2 text-base text-[var(--md-sys-color-on-surface)]">
                      <FileKey2 className="h-4 w-4 text-[var(--md-sys-color-error)]" />
                      {t("outputPrivateSectionTitle")}
                    </CardTitle>
                    <Badge
                      variant="secondary"
                      className="border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)]"
                    >
                      <ShieldAlert className="mr-1 h-3 w-3" />
                      {t("privateKeyWarningBadge")}
                    </Badge>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid={`${scope}-toggle-private`}
                    className="gap-1.5"
                    onClick={onTogglePrivate}
                  >
                    {privateRevealed ? (
                      <>
                        <EyeOff className="h-4 w-4" />
                        {t("hideBtn")}
                      </>
                    ) : (
                      <>
                        <Eye className="h-4 w-4" />
                        {t("revealBtn")}
                      </>
                    )}
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                {!privateRevealed ? (
                  <div
                    data-testid={`${scope}-private-masked`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-[var(--md-sys-color-outline)] bg-[var(--md-sys-color-surface-container-high)] p-4"
                  >
                    <p className="text-sm text-[var(--md-sys-color-on-surface-variant)]">
                      {t("privateKeyMaskedHint")}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="gap-1.5"
                        onClick={() =>
                          triggerManagedDownload(
                            new Blob([`${bundle.opensshPrivate}\n`], {
                              type: "text/plain;charset=utf-8",
                            }),
                            filePrefix,
                          )
                        }
                      >
                        <Download className="h-3.5 w-3.5" />
                        {filePrefix}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="gap-1.5"
                        onClick={() =>
                          triggerManagedDownload(
                            new Blob([`${bundle.pkcs8Pem}\n`], {
                              type: "application/x-pem-file;charset=utf-8",
                            }),
                            `${filePrefix}.pkcs8.pem`,
                          )
                        }
                      >
                        <Download className="h-3.5 w-3.5" />
                        PKCS#8
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-4 lg:grid-cols-2">
                    {/* OpenSSH Private */}
                    <div className="flex flex-col gap-2 lg:col-span-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label className="text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                          {t("formatOpenSshPrivate")}
                        </Label>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() =>
                              void handleCopy(`${scope}-ssh-priv`, bundle.opensshPrivate ?? "")
                            }
                          >
                            {copiedId === `${scope}-ssh-priv` ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedId === `${scope}-ssh-priv` ? t("copiedBtn") : t("copyBtn")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() =>
                              triggerManagedDownload(
                                new Blob([`${bundle.opensshPrivate}\n`], {
                                  type: "text/plain;charset=utf-8",
                                }),
                                filePrefix,
                              )
                            }
                          >
                            <Download className="h-3.5 w-3.5" />
                            {t("downloadBtn")}
                          </Button>
                        </div>
                      </div>
                      <Textarea
                        readOnly
                        value={bundle.opensshPrivate}
                        data-testid={`${scope}-openssh-private`}
                        className="min-h-[140px] resize-y bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-xs"
                      />
                    </div>

                    {/* PKCS#8 PEM */}
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label className="text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                          {t("formatPkcs8Pem")}
                        </Label>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() =>
                              void handleCopy(`${scope}-pkcs8-pem`, bundle.pkcs8Pem ?? "")
                            }
                          >
                            {copiedId === `${scope}-pkcs8-pem` ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedId === `${scope}-pkcs8-pem` ? t("copiedBtn") : t("copyBtn")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() =>
                              triggerManagedDownload(
                                new Blob([`${bundle.pkcs8Pem}\n`], {
                                  type: "application/x-pem-file;charset=utf-8",
                                }),
                                `${filePrefix}.pkcs8.pem`,
                              )
                            }
                          >
                            <Download className="h-3.5 w-3.5" />
                            {t("downloadBtn")}
                          </Button>
                        </div>
                      </div>
                      <Textarea
                        readOnly
                        value={bundle.pkcs8Pem}
                        data-testid={`${scope}-pkcs8-pem`}
                        className="min-h-[140px] resize-y bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-xs"
                      />
                    </div>

                    {/* Private JWK */}
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label className="text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                          {t("formatPrivateJwk")}
                        </Label>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() =>
                              void handleCopy(`${scope}-priv-jwk`, bundle.privateJwkJson ?? "")
                            }
                          >
                            {copiedId === `${scope}-priv-jwk` ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedId === `${scope}-priv-jwk` ? t("copiedBtn") : t("copyBtn")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() =>
                              triggerManagedDownload(
                                new Blob([`${bundle.privateJwkJson}\n`], {
                                  type: "application/json;charset=utf-8",
                                }),
                                `${filePrefix}.private.jwk.json`,
                              )
                            }
                          >
                            <Download className="h-3.5 w-3.5" />
                            {t("downloadBtn")}
                          </Button>
                        </div>
                      </div>
                      <Textarea
                        readOnly
                        value={bundle.privateJwkJson}
                        data-testid={`${scope}-private-jwk`}
                        className="min-h-[140px] resize-y bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-xs"
                      />
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 pb-8">
      {/* Header */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
              <FileLock2 className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-[var(--md-sys-color-on-surface)]">
                {t("title")}
              </h1>
              <p className="text-sm text-[var(--md-sys-color-on-surface-variant)]">
                {t("description")}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="secondary"
              className="gap-1.5 border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)]"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-[var(--md-sys-color-primary)]" />
              {t("localPrivacyBadge")}
            </Badge>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="reset-secrets-btn"
              className="gap-1.5"
              onClick={handleResetAll}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t("resetBtn")}
            </Button>
          </div>
        </div>
      </div>

      {/* Mode Switcher */}
      <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-3">
          <SegmentedControl
            value={activeTab}
            onValueChange={handleTabChange}
            aria-label={t("tabsLabel")}
          >
            <SegmentedControlItem value="ssh-keygen" data-testid="tab-ssh-keygen">
              <KeyRound className="mr-1.5 h-3.5 w-3.5" />
              {t("tabKeygen")}
            </SegmentedControlItem>
            <SegmentedControlItem value="ssh-convert" data-testid="tab-ssh-convert">
              <ArrowRightLeft className="mr-1.5 h-3.5 w-3.5" />
              {t("tabConvert")}
            </SegmentedControlItem>
            <SegmentedControlItem value="age-crypto" data-testid="tab-age-crypto">
              <Lock className="mr-1.5 h-3.5 w-3.5" />
              {t("tabAge")}
            </SegmentedControlItem>
          </SegmentedControl>
        </CardContent>
      </Card>

      {/* Error Banner */}
      {errorBanner && (
        <Alert
          variant="destructive"
          data-testid="error-banner"
          className="border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)]"
        >
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>{t(`errorTitle_${errorBanner.code}`)}</AlertTitle>
          {errorBanner.detail && (
            <AlertDescription className="font-mono text-xs">{errorBanner.detail}</AlertDescription>
          )}
        </Alert>
      )}

      {/* ===================================================================== */}
      {/* MODE 1: SSH KEYPAIR GENERATOR                                         */}
      {/* ===================================================================== */}
      {activeTab === "ssh-keygen" && (
        <div className="flex flex-col gap-4">
          <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
            <CardHeader className="pb-3">
              <CardTitle className="text-base text-[var(--md-sys-color-on-surface)]">
                {t("keygenConfigTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-[260px_1fr_auto] md:items-end">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${baseId}-keygen-algo`} className="text-xs font-medium">
                  {t("keygenAlgorithmLabel")}
                </Label>
                <Select
                  value={keygenAlgorithm}
                  onValueChange={(value) => {
                    setKeygenAlgorithm(value as SshKeyAlgorithm)
                    setKeygenBundle(null)
                    setKeygenPrivateRevealed(false)
                    setErrorBanner(null)
                  }}
                >
                  <SelectTrigger
                    id={`${baseId}-keygen-algo`}
                    data-testid="keygen-algo-select"
                    className="bg-[var(--md-sys-color-surface-container-lowest)]"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ed25519">{t("keygenAlgoEd25519")}</SelectItem>
                    <SelectItem value="ecdsa-p256">{t("keygenAlgoEcdsaP256")}</SelectItem>
                    <SelectItem value="ecdsa-p384">{t("keygenAlgoEcdsaP384")}</SelectItem>
                    <SelectItem value="ecdsa-p521">{t("keygenAlgoEcdsaP521")}</SelectItem>
                    <SelectItem value="rsa-2048">{t("keygenAlgoRsa2048")}</SelectItem>
                    <SelectItem value="rsa-4096">{t("keygenAlgoRsa4096")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor={keygenCommentId} className="text-xs font-medium">
                  {t("keygenCommentLabel")}
                </Label>
                <Input
                  id={keygenCommentId}
                  data-primary-input
                  aria-label={t("keygenCommentAriaLabel")}
                  value={keygenComment}
                  onChange={(event) => {
                    setKeygenComment(event.target.value)
                    setErrorBanner(null)
                  }}
                  placeholder={t("keygenCommentPlaceholder")}
                  className="bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-sm"
                />
              </div>

              <Button
                type="button"
                data-testid="keygen-submit-btn"
                disabled={keygenBusy}
                onClick={() => void handleGenerateSshKeypair()}
                className="gap-1.5"
              >
                {keygenBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                {keygenBusy ? t("keygenGeneratingBtn") : t("keygenGenerateBtn")}
              </Button>
            </CardContent>
          </Card>

          {keygenBundle ? (
            renderSshBundlePanel(keygenBundle, "keygen", keygenPrivateRevealed, () =>
              setKeygenPrivateRevealed((prev) => !prev),
            )
          ) : (
            <Card className="border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
              <CardContent className="flex flex-col items-center justify-center gap-2 py-12 text-center">
                <KeyRound className="h-8 w-8 text-[var(--md-sys-color-on-surface-variant)]" />
                <div className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                  {t("keygenEmptyTitle")}
                </div>
                <p className="max-w-lg text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  {t("keygenEmptyDesc")}
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODE 2: SSH / PEM / JWK CONVERT & INSPECT                             */}
      {/* ===================================================================== */}
      {activeTab === "ssh-convert" && (
        <div className="flex flex-col gap-4">
          <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base text-[var(--md-sys-color-on-surface)]">
                  {t("convertInputTitle")}
                </CardTitle>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="demo-ed25519-btn"
                    className="h-7 gap-1 px-2.5 text-xs"
                    onClick={() => void handleLoadDemoKey("ed25519")}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {t("convertDemoEd25519Btn")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="demo-ecdsa-btn"
                    className="h-7 gap-1 px-2.5 text-xs"
                    onClick={() => void handleLoadDemoKey("ecdsaP256")}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {t("convertDemoEcdsaBtn")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 px-2.5 text-xs"
                    onClick={() => convertFileInputRef.current?.click()}
                  >
                    <FileUp className="h-3.5 w-3.5" />
                    {t("convertImportFileBtn")}
                  </Button>
                  <input
                    ref={convertFileInputRef}
                    type="file"
                    data-testid="convert-file-input"
                    className="hidden"
                    onChange={(event) => void handleImportKeyFile(event)}
                  />
                </div>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <Textarea
                id={convertInputId}
                data-primary-input
                aria-label={t("convertInputAriaLabel")}
                value={convertInput}
                onChange={(event) => {
                  setConvertInput(event.target.value)
                  setConvertBundle(null)
                  setConvertPrivateRevealed(false)
                  setErrorBanner(null)
                }}
                placeholder={t("convertInputPlaceholder")}
                className="min-h-[140px] resize-y bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-xs"
              />
              <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={convertCommentId} className="text-xs font-medium">
                    {t("convertCommentOverrideLabel")}
                  </Label>
                  <Input
                    id={convertCommentId}
                    value={convertCommentOverride}
                    onChange={(event) => {
                      setConvertCommentOverride(event.target.value)
                      setConvertBundle(null)
                      setConvertPrivateRevealed(false)
                    }}
                    placeholder={t("convertCommentOverridePlaceholder")}
                    className="bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-xs"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setConvertInput("")
                      setConvertCommentOverride("")
                      setConvertBundle(null)
                      setConvertPrivateRevealed(false)
                      setErrorBanner(null)
                    }}
                  >
                    {t("clearBtn")}
                  </Button>
                  <Button
                    type="button"
                    data-testid="convert-submit-btn"
                    disabled={convertBusy}
                    onClick={() => void runConvert(convertInput, convertCommentOverride)}
                    className="gap-1.5"
                  >
                    {convertBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowRightLeft className="h-4 w-4" />
                    )}
                    {convertBusy ? t("convertRunningBtn") : t("convertRunBtn")}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          {convertBundle ? (
            renderSshBundlePanel(convertBundle, "convert", convertPrivateRevealed, () =>
              setConvertPrivateRevealed((prev) => !prev),
            )
          ) : (
            <Card className="border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
              <CardContent className="flex flex-col items-center justify-center gap-2 py-12 text-center">
                <ArrowRightLeft className="h-8 w-8 text-[var(--md-sys-color-on-surface-variant)]" />
                <div className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                  {t("convertEmptyTitle")}
                </div>
                <p className="max-w-lg text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  {t("convertEmptyDesc")}
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODE 3: AGE MODERN LOCAL ENCRYPTION                                   */}
      {/* ===================================================================== */}
      {activeTab === "age-crypto" && (
        <div className="flex flex-col gap-4">
          {/* Identity Keypair Manager */}
          <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base text-[var(--md-sys-color-on-surface)]">
                  <KeyRound className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                  {t("ageKeyManagerTitle")}
                </CardTitle>
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    value={ageKeyMode}
                    onValueChange={(value) => setAgeKeyMode(value as AgeIdentityMode)}
                  >
                    <SelectTrigger
                      data-testid="age-keymode-select"
                      aria-label={t("ageKeyModeLabel")}
                      className="h-8 w-[280px] bg-[var(--md-sys-color-surface-container-lowest)] text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="x25519">{t("ageKeyModeX25519")}</SelectItem>
                      <SelectItem value="pq-hybrid">{t("ageKeyModePq")}</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    size="sm"
                    data-testid="age-keygen-btn"
                    onClick={() => void handleGenerateAgeKeypair()}
                    className="gap-1.5"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    {t("ageGenerateIdentityBtn")}
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor={ageIdentityId} className="text-xs font-medium">
                    {t("ageIdentityLabel")}
                  </Label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 px-2 text-xs"
                      onClick={() => setAgeIdentityRevealed((prev) => !prev)}
                    >
                      {ageIdentityRevealed ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                      {ageIdentityRevealed ? t("hideBtn") : t("revealBtn")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-testid="age-derive-btn"
                      className="h-7 gap-1 px-2 text-xs"
                      onClick={() => void handleDeriveAgeRecipients()}
                    >
                      {t("ageDeriveFromIdentityBtn")}
                    </Button>
                    {ageKeypair && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 px-2 text-xs"
                        onClick={() =>
                          triggerManagedDownload(
                            new Blob([`${ageKeypair.keyFileText}\n`], {
                              type: "text/plain;charset=utf-8",
                            }),
                            ageKeypair.mode === "pq-hybrid"
                              ? "age-pq-identity.txt"
                              : "age-identity.txt",
                          )
                        }
                      >
                        <Download className="h-3.5 w-3.5" />
                        {t("ageDownloadKeyFileBtn")}
                      </Button>
                    )}
                  </div>
                </div>
                {ageIdentityRevealed ? (
                  <Textarea
                    id={ageIdentityId}
                    data-primary-input={
                      agePayloadType === "file" &&
                      ageAuthMode === "recipients" &&
                      ageDirection === "decrypt"
                        ? ""
                        : undefined
                    }
                    aria-label={t("ageIdentityAriaLabel")}
                    value={ageIdentityText}
                    onChange={(event) => {
                      setAgeIdentityText(event.target.value)
                      setAgeKeypair(null)
                      setAgeTextDecryptResult(null)
                      setAgeFileDecryptResult(null)
                      setErrorBanner(null)
                    }}
                    placeholder={t("ageIdentityPlaceholder")}
                    className="min-h-[72px] resize-y bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-xs"
                  />
                ) : (
                  <Input
                    id={ageIdentityId}
                    type="password"
                    data-primary-input={
                      agePayloadType === "file" &&
                      ageAuthMode === "recipients" &&
                      ageDirection === "decrypt"
                        ? ""
                        : undefined
                    }
                    aria-label={t("ageIdentityAriaLabel")}
                    value={ageIdentityText}
                    onChange={(event) => {
                      setAgeIdentityText(event.target.value)
                      setAgeKeypair(null)
                      setAgeTextDecryptResult(null)
                      setAgeFileDecryptResult(null)
                      setErrorBanner(null)
                    }}
                    placeholder={t("ageIdentityPlaceholder")}
                    autoComplete="off"
                    className="bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-xs"
                  />
                )}
              </div>

              {ageDerivedIdentities.length > 0 && (
                <div className="flex flex-col gap-2 rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">
                      {t("ageDerivedPublicLabel")}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 px-2 text-xs"
                        onClick={handleUseDerivedAsRecipients}
                      >
                        {t("ageUseAsRecipientBtn")}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 px-2 text-xs"
                        onClick={() =>
                          void handleCopy(
                            "age-derived-pub",
                            ageDerivedIdentities.map((i) => i.recipient).join("\n"),
                          )
                        }
                      >
                        {copiedId === "age-derived-pub" ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedId === "age-derived-pub" ? t("copiedBtn") : t("copyBtn")}
                      </Button>
                      <SendToMenu
                        value={ageDerivedIdentities.map((i) => i.recipient).join("\n")}
                        source={t("sendSourceAgeRecipient")}
                        compact
                      />
                    </div>
                  </div>
                  <div className="flex flex-col gap-1">
                    {ageDerivedIdentities.map((item) => (
                      <code
                        key={item.recipient}
                        data-testid="age-derived-recipient"
                        className="block overflow-x-auto font-mono text-xs text-[var(--md-sys-color-on-surface)]"
                      >
                        {item.recipient}
                      </code>
                    ))}
                  </div>
                </div>
              )}

              <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                {t("agePqWarningNote")}
              </p>
            </CardContent>
          </Card>

          {/* Encrypt / Decrypt Workbench */}
          <Card className="border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)]">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <CardTitle className="flex items-center gap-2 text-base text-[var(--md-sys-color-on-surface)]">
                  {ageDirection === "encrypt" ? (
                    <Lock className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                  ) : (
                    <LockOpen className="h-4 w-4 text-[var(--md-sys-color-primary)]" />
                  )}
                  {t("ageWorkbenchTitle")}
                </CardTitle>

                <div className="flex flex-wrap items-center gap-2">
                  <SegmentedControl
                    value={ageDirection}
                    onValueChange={(value) => {
                      setAgeDirection(value as AgeDirection)
                      setAgeTextEncryptResult(null)
                      setAgeTextDecryptResult(null)
                      setAgeFileEncryptResult(null)
                      setAgeFileDecryptResult(null)
                      setErrorBanner(null)
                    }}
                    aria-label={t("ageDirectionLabel")}
                  >
                    <SegmentedControlItem value="encrypt" data-testid="age-dir-encrypt">
                      {t("ageDirectionEncrypt")}
                    </SegmentedControlItem>
                    <SegmentedControlItem value="decrypt" data-testid="age-dir-decrypt">
                      {t("ageDirectionDecrypt")}
                    </SegmentedControlItem>
                  </SegmentedControl>

                  <SegmentedControl
                    value={agePayloadType}
                    onValueChange={(value) => {
                      setAgePayloadType(value as AgePayloadType)
                      setErrorBanner(null)
                    }}
                    aria-label={t("agePayloadTypeLabel")}
                  >
                    <SegmentedControlItem value="text" data-testid="age-payload-text">
                      {t("agePayloadText")}
                    </SegmentedControlItem>
                    <SegmentedControlItem value="file" data-testid="age-payload-file">
                      {t("agePayloadFile")}
                    </SegmentedControlItem>
                  </SegmentedControl>

                  <SegmentedControl
                    value={ageAuthMode}
                    onValueChange={(value) => {
                      setAgeAuthMode(value as AgeCryptoAuthMode)
                      setAgeTextEncryptResult(null)
                      setAgeTextDecryptResult(null)
                      setAgeFileEncryptResult(null)
                      setAgeFileDecryptResult(null)
                      setErrorBanner(null)
                    }}
                    aria-label={t("ageAuthModeLabel")}
                  >
                    <SegmentedControlItem value="recipients" data-testid="age-auth-recipients">
                      {t("ageAuthRecipients")}
                    </SegmentedControlItem>
                    <SegmentedControlItem value="passphrase" data-testid="age-auth-passphrase">
                      {t("ageAuthPassphrase")}
                    </SegmentedControlItem>
                  </SegmentedControl>
                </div>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {/* Recipients OR Passphrase Controls */}
              {ageAuthMode === "recipients" && ageDirection === "encrypt" && (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={ageRecipientsId} className="text-xs font-medium">
                    {t("ageRecipientsLabel")}
                  </Label>
                  <Textarea
                    id={ageRecipientsId}
                    data-primary-input={agePayloadType === "file" ? "" : undefined}
                    aria-label={t("ageRecipientsAriaLabel")}
                    value={ageRecipientsText}
                    onChange={(event) => {
                      setAgeRecipientsText(event.target.value)
                      setAgeTextEncryptResult(null)
                      setAgeFileEncryptResult(null)
                      setErrorBanner(null)
                    }}
                    placeholder={t("ageRecipientsPlaceholder")}
                    className="min-h-[80px] resize-y bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-xs"
                  />
                </div>
              )}

              {ageAuthMode === "passphrase" && (
                <div className="grid gap-3 md:grid-cols-[1fr_240px] md:items-end">
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor={agePassphraseId} className="text-xs font-medium">
                        {t("agePassphraseLabel")}
                      </Label>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 gap-1 px-2 text-xs"
                        onClick={() => setAgePassphraseRevealed((prev) => !prev)}
                      >
                        {agePassphraseRevealed ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                        {agePassphraseRevealed
                          ? t("ageHidePassphraseBtn")
                          : t("ageRevealPassphraseBtn")}
                      </Button>
                    </div>
                    <Input
                      id={agePassphraseId}
                      type={agePassphraseRevealed ? "text" : "password"}
                      data-primary-input={agePayloadType === "file" ? "" : undefined}
                      aria-label={t("agePassphraseAriaLabel")}
                      value={agePassphrase}
                      onChange={(event) => {
                        setAgePassphrase(event.target.value)
                        setAgeTextEncryptResult(null)
                        setAgeTextDecryptResult(null)
                        setAgeFileEncryptResult(null)
                        setAgeFileDecryptResult(null)
                        setErrorBanner(null)
                      }}
                      placeholder={t("agePassphrasePlaceholder")}
                      autoComplete="off"
                      className="bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-sm"
                    />
                  </div>
                  {ageDirection === "encrypt" && (
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor={`${baseId}-work-factor`} className="text-xs font-medium">
                        {t("ageWorkFactorLabel")}
                      </Label>
                      <Select
                        value={String(ageWorkFactor)}
                        onValueChange={(value) => {
                          setAgeWorkFactor(Number(value))
                          setAgeTextEncryptResult(null)
                          setAgeFileEncryptResult(null)
                        }}
                      >
                        <SelectTrigger
                          id={`${baseId}-work-factor`}
                          className="bg-[var(--md-sys-color-surface-container-lowest)] text-xs"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="14">{t("ageWorkFactor14")}</SelectItem>
                          <SelectItem value="16">{t("ageWorkFactor16")}</SelectItem>
                          <SelectItem value="18">{t("ageWorkFactor18")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>
              )}

              {/* Text Payload Mode */}
              {agePayloadType === "text" && (
                <div className="grid gap-4 lg:grid-cols-2">
                  <div className="flex flex-col gap-2">
                    <Label htmlFor={ageTextInputId} className="text-xs font-medium">
                      {ageDirection === "encrypt"
                        ? t("agePlaintextLabel")
                        : t("ageCiphertextLabel")}
                    </Label>
                    <Textarea
                      id={ageTextInputId}
                      data-primary-input
                      aria-label={
                        ageDirection === "encrypt"
                          ? t("agePlaintextAriaLabel")
                          : t("ageCiphertextAriaLabel")
                      }
                      value={ageTextInput}
                      onChange={(event) => {
                        setAgeTextInput(event.target.value)
                        setAgeTextEncryptResult(null)
                        setAgeTextDecryptResult(null)
                        setErrorBanner(null)
                      }}
                      placeholder={
                        ageDirection === "encrypt"
                          ? t("agePlaintextPlaceholder")
                          : t("ageCiphertextPlaceholder")
                      }
                      className="min-h-[200px] resize-y bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-xs"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setAgeTextInput("")
                          setAgeTextEncryptResult(null)
                          setAgeTextDecryptResult(null)
                          setErrorBanner(null)
                        }}
                      >
                        {t("clearBtn")}
                      </Button>
                      <Button
                        type="button"
                        data-testid="age-run-btn"
                        disabled={ageBusy}
                        onClick={() => void handleRunAgeOperation()}
                        className="gap-1.5"
                      >
                        {ageBusy ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : ageDirection === "encrypt" ? (
                          <Lock className="h-4 w-4" />
                        ) : (
                          <LockOpen className="h-4 w-4" />
                        )}
                        {ageBusy
                          ? t("ageProcessingBtn")
                          : ageDirection === "encrypt"
                            ? t("ageEncryptBtn")
                            : t("ageDecryptBtn")}
                      </Button>
                    </div>
                  </div>

                  {/* Text Output */}
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label className="text-xs font-medium">{t("ageOutputTextTitle")}</Label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {ageTextEncryptResult && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              data-testid="age-swap-decrypt-btn"
                              className="h-7 px-2 text-xs"
                              onClick={handleSwapCiphertextToDecrypt}
                            >
                              {t("ageSwapToDecryptBtn")}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 gap-1 px-2 text-xs"
                              onClick={() =>
                                void handleCopy("age-cipher", ageTextEncryptResult.armoredText)
                              }
                            >
                              {copiedId === "age-cipher" ? (
                                <Check className="h-3.5 w-3.5" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                              {copiedId === "age-cipher" ? t("copiedBtn") : t("copyBtn")}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 gap-1 px-2 text-xs"
                              onClick={() =>
                                triggerManagedDownload(
                                  new Blob([ageTextEncryptResult.armoredText], {
                                    type: "text/plain;charset=utf-8",
                                  }),
                                  "message.age",
                                )
                              }
                            >
                              <Download className="h-3.5 w-3.5" />
                              {t("downloadBtn")}
                            </Button>
                            <SendToMenu
                              value={ageTextEncryptResult.armoredText}
                              source={t("sendSourceAgeCiphertext")}
                              filename="message.age"
                              compact
                            />
                          </>
                        )}
                        {ageTextDecryptResult && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 gap-1 px-2 text-xs"
                              onClick={() =>
                                void handleCopy("age-plain", ageTextDecryptResult.plaintext)
                              }
                            >
                              {copiedId === "age-plain" ? (
                                <Check className="h-3.5 w-3.5" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                              {copiedId === "age-plain" ? t("copiedBtn") : t("copyBtn")}
                            </Button>
                            <SendToMenu
                              value={ageTextDecryptResult.plaintext}
                              source={t("sendSourceAgePlaintext")}
                              compact
                            />
                          </>
                        )}
                      </div>
                    </div>
                    <Textarea
                      readOnly
                      data-testid="age-text-output"
                      value={
                        ageTextEncryptResult?.armoredText ??
                        ageTextDecryptResult?.plaintext ??
                        ""
                      }
                      className="min-h-[200px] resize-y bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-xs"
                    />
                    {(ageTextEncryptResult || ageTextDecryptResult) && (
                      <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {interpolate(t("ageStatsSummary"), {
                          inputSize: formatByteSize(
                            ageTextEncryptResult?.inputBytes ??
                              ageTextDecryptResult?.inputBytes ??
                              0,
                          ),
                          outputSize: formatByteSize(
                            ageTextEncryptResult?.outputBytes ??
                              ageTextDecryptResult?.outputBytes ??
                              0,
                          ),
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* File Payload Mode */}
              {agePayloadType === "file" && (
                <div className="flex flex-col gap-3">
                  {ageDirection === "encrypt" && (
                    <div className="flex items-center gap-2">
                      <Switch
                        id={ageArmorToggleId}
                        checked={ageFileArmored}
                        onCheckedChange={(checked) => {
                          setAgeFileArmored(checked)
                          setAgeFileEncryptResult(null)
                        }}
                      />
                      <Label htmlFor={ageArmorToggleId} className="cursor-pointer text-xs">
                        {t("ageFileArmorToggle")}
                      </Label>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-[var(--md-sys-color-outline)] bg-[var(--md-sys-color-surface-container-lowest)] p-4">
                    <div className="flex flex-col gap-1">
                      <div className="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                        {ageSelectedFile
                          ? interpolate(t("ageFileSelectedMeta"), {
                              name: ageSelectedFile.name,
                              size: formatByteSize(ageSelectedFile.size),
                            })
                          : t("ageFileDropLabel")}
                      </div>
                      <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("ageFileLimitHint")}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        className="gap-1.5"
                        onClick={() => ageFileInputRef.current?.click()}
                      >
                        <FileUp className="h-4 w-4" />
                        {t("ageFileSelectBtn")}
                      </Button>
                      <input
                        ref={ageFileInputRef}
                        type="file"
                        data-testid="age-file-input"
                        className="hidden"
                        onChange={handleSelectAgeFile}
                      />
                      <Button
                        type="button"
                        data-testid="age-file-run-btn"
                        disabled={ageBusy || !ageSelectedFile}
                        onClick={() => void handleRunAgeOperation()}
                        className="gap-1.5"
                      >
                        {ageBusy ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : ageDirection === "encrypt" ? (
                          <Lock className="h-4 w-4" />
                        ) : (
                          <LockOpen className="h-4 w-4" />
                        )}
                        {ageBusy
                          ? t("ageProcessingBtn")
                          : ageDirection === "encrypt"
                            ? t("ageEncryptBtn")
                            : t("ageDecryptBtn")}
                      </Button>
                    </div>
                  </div>

                  {(ageFileEncryptResult || ageFileDecryptResult) && (
                    <div
                      data-testid="age-file-result"
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-primary-container)] p-4 text-[var(--md-sys-color-on-primary-container)]"
                    >
                      <div className="flex flex-col gap-0.5">
                        <div className="text-sm font-semibold">{t("ageFileResultTitle")}</div>
                        <div className="font-mono text-xs">
                          {interpolate(t("ageFileResultMeta"), {
                            name:
                              ageFileEncryptResult?.fileName ??
                              ageFileDecryptResult?.fileName ??
                              "",
                            inputSize: formatByteSize(
                              ageFileEncryptResult?.inputBytes ??
                                ageFileDecryptResult?.inputBytes ??
                                0,
                            ),
                            outputSize: formatByteSize(
                              ageFileEncryptResult?.outputBytes ??
                                ageFileDecryptResult?.outputBytes ??
                                0,
                            ),
                          })}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          data-testid="age-file-download-btn"
                          className="gap-1.5"
                          onClick={() => {
                            if (ageFileEncryptResult) {
                              triggerManagedDownload(
                                new Blob([new Uint8Array(ageFileEncryptResult.bytes)], {
                                  type: ageFileEncryptResult.mimeType,
                                }),
                                ageFileEncryptResult.fileName,
                              )
                            } else if (ageFileDecryptResult) {
                              triggerManagedDownload(
                                new Blob([new Uint8Array(ageFileDecryptResult.bytes)], {
                                  type: "application/octet-stream",
                                }),
                                ageFileDecryptResult.fileName,
                              )
                            }
                          }}
                        >
                          <Download className="h-4 w-4" />
                          {t("ageFileDownloadBtn")}
                        </Button>
                        {ageOutputFileForTransfer && (
                          <SendToMenu
                            value={ageOutputFileForTransfer}
                            source={t("sendSourceAgeFile")}
                            filename={ageOutputFileForTransfer.name}
                          />
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  )
}
