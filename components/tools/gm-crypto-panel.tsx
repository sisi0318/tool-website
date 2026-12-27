"use client"

import Link from "next/link"
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react"
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Eye,
  EyeOff,
  FileUp,
  Hash,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Signature,
  Sparkles,
  Trash2,
  Unlock,
  XCircle,
} from "lucide-react"

import { SendToMenu } from "@/components/tools/send-to-menu"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { useWorkspace } from "@/components/workspace-context"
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useIncomingInput } from "@/hooks/use-incoming-input"
import { useToast } from "@/hooks/use-toast"
import { useTranslations } from "@/hooks/use-translations"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  GM_CRYPTO_LIMITS,
  GmCryptoError,
  SM2_DEFAULT_USER_ID,
  decryptSm2,
  decryptSm4,
  deriveSm2PublicKey,
  encryptSm2,
  encryptSm4,
  generateSm2KeyPair,
  parseAndConvertSm2PublicKey,
  randomHex,
  signSm2,
  tryMeasureInputBytes,
  validateSm2PrivateKey,
  verifySm2,
  type GmBinaryEncoding,
  type GmCryptoErrorCode,
  type GmDataEncoding,
  type Sm2CipherFormat,
  type Sm2CipherOrder,
  type Sm2DecryptResult,
  type Sm2EncryptResult,
  type Sm2PublicKeyInfo,
  type Sm2SignResult,
  type Sm2SignatureFormat,
  type Sm2VerifyResult,
  type Sm4DecryptResult,
  type Sm4EncryptResult,
  type Sm4GcmTagLayout,
  type Sm4Mode,
  type Sm4Padding,
} from "@/lib/gm-crypto-tools"
import { readTextFile, TextFileError } from "@/lib/text-file"
import { transferText } from "@/lib/tool-transfer"
import { zhGmCrypto } from "@/lib/translations/zh-namespaces/gmCrypto"

type GmTab = "sm2-keypair" | "sm2-cipher" | "sm2-sign" | "sm4"

const CARD_CLASS =
  "min-w-0 rounded-[var(--md-sys-shape-corner-extra-large)] border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)]"

const SAMPLE_SM2_PRIVATE_KEY =
  "3945208f7b2144b13f36e38ac6d39f95889393692860b51a42fb81ef4df7c5b8"
const SAMPLE_SM2_PLAINTEXT = "Hello GM/T 0003-2012 SM2 跨语言联调测试"
const SAMPLE_SM2_SIGN_MESSAGE = "GM/T 0009 SM2 digital signature payload"

const GMT_0002_SM4_KEY = "0123456789abcdeffedcba9876543210"
const GMT_0002_SM4_PLAINTEXT = "0123456789abcdeffedcba9876543210"

const RFC_8998_SM4_KEY = "0123456789abcdeffedcba9876543210"
const RFC_8998_SM4_NONCE = "00001234567800000000abcd"
const RFC_8998_SM4_PLAINTEXT =
  "aaaaaaaaaaaaaaaabbbbbbbbbbbbbbbb" +
  "ccccccccccccccccdddddddddddddddd" +
  "eeeeeeeeeeeeeeeeffffffffffffffff" +
  "eeeeeeeeeeeeeeeeaaaaaaaaaaaaaaaa"
const RFC_8998_SM4_AAD = "feedfacedeadbeeffeedfacedeadbeefabaddad2"

export function GmCryptoPanel({ embedded = false }: { embedded?: boolean }) {
  const t = useTranslations("gmCrypto", zhGmCrypto)
  const runtimeParams = useToolRuntimeParams()
  const workspace = useWorkspace()
  const { toast } = useToast()
  const fieldId = useId()

  const [activeTab, setActiveTab] = useState<GmTab>("sm2-keypair")
  const [uppercaseHex, setUppercaseHex] = useState(false)
  const [copiedMap, setCopiedMap] = useState<Record<string, boolean>>({})

  // Tab 1: SM2 Keypair & Public Key Converter
  const [kpPrivateKey, setKpPrivateKey] = useState("")
  const [kpShowPrivate, setKpShowPrivate] = useState(true)
  const [kpPubkeyInput, setKpPubkeyInput] = useState("")
  const [kpPubInfo, setKpPubInfo] = useState<Sm2PublicKeyInfo | null>(null)
  const [kpErrorCode, setKpErrorCode] = useState<GmCryptoErrorCode | null>(null)

  // Tab 2: SM2 Cipher
  const [sm2CipherOp, setSm2CipherOp] = useState<"encrypt" | "decrypt">("encrypt")
  const [sm2CipherOrder, setSm2CipherOrder] = useState<Sm2CipherOrder>("C1C3C2")
  const [sm2CipherFormat, setSm2CipherFormat] = useState<Sm2CipherFormat>("hex")
  const [sm2Cipher04Prefix, setSm2Cipher04Prefix] = useState(true)
  const [sm2CipherPubKey, setSm2CipherPubKey] = useState("")
  const [sm2CipherPrivKey, setSm2CipherPrivKey] = useState("")
  const [sm2CipherPlainEncoding, setSm2CipherPlainEncoding] = useState<GmDataEncoding>("utf8")
  const [sm2CipherOutputEncoding, setSm2CipherOutputEncoding] = useState<GmDataEncoding>("utf8")
  const [sm2CipherInput, setSm2CipherInput] = useState("")
  const [sm2EncryptResult, setSm2EncryptResult] = useState<Sm2EncryptResult | null>(null)
  const [sm2DecryptResult, setSm2DecryptResult] = useState<Sm2DecryptResult | null>(null)
  const [sm2CipherErrorCode, setSm2CipherErrorCode] = useState<GmCryptoErrorCode | null>(null)

  // Tab 3: SM2 Sign & Verify
  const [sm2SignOp, setSm2SignOp] = useState<"sign" | "verify">("sign")
  const [sm2SignUseHash, setSm2SignUseHash] = useState(true)
  const [sm2SignUserId, setSm2SignUserId] = useState(SM2_DEFAULT_USER_ID)
  const [sm2SignFormat, setSm2SignFormat] = useState<Sm2SignatureFormat>("der-hex")
  const [sm2SignMsgEncoding, setSm2SignMsgEncoding] = useState<GmDataEncoding>("utf8")
  const [sm2SignMessage, setSm2SignMessage] = useState("")
  const [sm2SignPrivKey, setSm2SignPrivKey] = useState("")
  const [sm2SignPubKey, setSm2SignPubKey] = useState("")
  const [sm2SignSigInput, setSm2SignSigInput] = useState("")
  const [sm2SignResult, setSm2SignResult] = useState<Sm2SignResult | null>(null)
  const [sm2VerifyResult, setSm2VerifyResult] = useState<Sm2VerifyResult | null>(null)
  const [sm2SignErrorCode, setSm2SignErrorCode] = useState<GmCryptoErrorCode | null>(null)

  // Tab 4: SM4 Block Cipher
  const [sm4Op, setSm4Op] = useState<"encrypt" | "decrypt">("encrypt")
  const [sm4Mode, setSm4Mode] = useState<Sm4Mode>("GCM")
  const [sm4Padding, setSm4Padding] = useState<Sm4Padding>("pkcs7")
  const [sm4Key, setSm4Key] = useState("")
  const [sm4KeyEncoding, setSm4KeyEncoding] = useState<GmDataEncoding>("hex")
  const [sm4Iv, setSm4Iv] = useState("")
  const [sm4IvEncoding, setSm4IvEncoding] = useState<GmDataEncoding>("hex")
  const [sm4Aad, setSm4Aad] = useState("")
  const [sm4AadEncoding, setSm4AadEncoding] = useState<GmDataEncoding>("utf8")
  const [sm4GcmLayout, setSm4GcmLayout] = useState<Sm4GcmTagLayout>("appended")
  const [sm4GcmTag, setSm4GcmTag] = useState("")
  const [sm4GcmTagEncoding, setSm4GcmTagEncoding] = useState<GmBinaryEncoding>("hex")
  const [sm4PlainEncoding, setSm4PlainEncoding] = useState<GmDataEncoding>("utf8")
  const [sm4CipherEncoding, setSm4CipherEncoding] = useState<GmBinaryEncoding>("hex")
  const [sm4OutputEncoding, setSm4OutputEncoding] = useState<GmDataEncoding>("utf8")
  const [sm4Input, setSm4Input] = useState("")
  const [sm4EncryptResult, setSm4EncryptResult] = useState<Sm4EncryptResult | null>(null)
  const [sm4DecryptResult, setSm4DecryptResult] = useState<Sm4DecryptResult | null>(null)
  const [sm4ErrorCode, setSm4ErrorCode] = useState<GmCryptoErrorCode | null>(null)

  const copyTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const ioTaskSeqRef = useRef(0)
  const sm2CipherFileInputRef = useRef<HTMLInputElement>(null)
  const sm2SignFileInputRef = useRef<HTMLInputElement>(null)
  const sm4FileInputRef = useRef<HTMLInputElement>(null)

  const clearSm2CipherResults = useCallback(() => {
    ioTaskSeqRef.current += 1
    setSm2EncryptResult(null)
    setSm2DecryptResult(null)
    setSm2CipherErrorCode(null)
  }, [])

  const clearSm2SignResults = useCallback(() => {
    ioTaskSeqRef.current += 1
    setSm2SignResult(null)
    setSm2VerifyResult(null)
    setSm2SignErrorCode(null)
  }, [])

  const clearSm4Results = useCallback(() => {
    ioTaskSeqRef.current += 1
    setSm4EncryptResult(null)
    setSm4DecryptResult(null)
    setSm4ErrorCode(null)
  }, [])

  const formatHexDisplay = useCallback(
    (hex: string) => (uppercaseHex ? hex.toUpperCase() : hex.toLowerCase()),
    [uppercaseHex],
  )

  useEffect(() => {
    const timers = copyTimersRef.current
    return () => {
      ioTaskSeqRef.current += 1
      Object.values(timers).forEach(clearTimeout)
    }
  }, [])

  // 响应独立页与工作台 ?feature= 深链切换
  useEffect(() => {
    const raw = runtimeParams?.feature?.toLowerCase().trim()
    if (!raw) return
    if (raw === "sm2-keypair" || raw.includes("keypair") || raw.includes("keygen") || raw.includes("pubkey")) {
      setActiveTab("sm2-keypair")
    } else if (
      raw === "sm2-cipher" ||
      raw.includes("cipher") ||
      raw.includes("c1c3c2") ||
      raw.includes("c1c2c3") ||
      raw === "encrypt" ||
      raw === "decrypt"
    ) {
      setActiveTab("sm2-cipher")
    } else if (raw === "sm2-sign" || raw.includes("sign") || raw.includes("verify")) {
      setActiveTab("sm2-sign")
    } else if (raw.includes("sm4") || raw === "gcm" || raw === "cbc" || raw === "ecb" || raw === "ctr") {
      setActiveTab("sm4")
      if (raw.includes("gcm")) {
        setSm4Mode("GCM")
        clearSm4Results()
      } else if (raw.includes("cbc")) {
        setSm4Mode("CBC")
        clearSm4Results()
      } else if (raw.includes("ecb")) {
        setSm4Mode("ECB")
        clearSm4Results()
      } else if (raw.includes("ctr")) {
        setSm4Mode("CTR")
        clearSm4Results()
      }
    }
  }, [clearSm4Results, runtimeParams?.feature])

  const applyIncomingText = useCallback(
    (text: string) => {
      const trimmed = text.trim()
      if (!trimmed) return

      // 自动识别是否为 SM2 私钥或公钥
      try {
        const validPriv = validateSm2PrivateKey(trimmed)
        const derived = deriveSm2PublicKey(validPriv)
        setKpPrivateKey(validPriv)
        setKpPubkeyInput(derived.uncompressed)
        setKpPubInfo(derived)
        setKpErrorCode(null)
        setActiveTab("sm2-keypair")
        toast({ title: t("incomingRoutedKeypair") })
        return
      } catch {
        // 不是私钥，继续探测公钥
      }

      try {
        const pubInfo = parseAndConvertSm2PublicKey(trimmed)
        setKpPubkeyInput(trimmed)
        setKpPubInfo(pubInfo)
        setKpErrorCode(null)
        setActiveTab("sm2-keypair")
        toast({ title: t("incomingRoutedKeypair") })
        return
      } catch {
        // 普通文本数据，载入当前或默认数据输入面板
      }

      if (activeTab === "sm2-cipher") {
        setSm2CipherInput(text)
        clearSm2CipherResults()
      } else if (activeTab === "sm2-sign") {
        setSm2SignMessage(text)
        clearSm2SignResults()
      } else {
        setActiveTab("sm4")
        setSm4Input(text)
        clearSm4Results()
      }
      toast({ title: t("incomingLoadedNotice") })
    },
    [activeTab, clearSm2CipherResults, clearSm2SignResults, clearSm4Results, t, toast],
  )

  useIncomingInput((transfer) => {
    const val = transfer.value
    if (val instanceof File) {
      if (val.size > GM_CRYPTO_LIMITS.maxTextFileBytes) {
        toast({ title: t("errorFileTooLarge"), variant: "destructive" })
        return
      }
      const seq = ++ioTaskSeqRef.current
      void readTextFile(val, GM_CRYPTO_LIMITS.maxTextFileBytes)
        .then((text) => {
          if (seq !== ioTaskSeqRef.current) return
          applyIncomingText(text)
        })
        .catch((error) => {
          if (seq !== ioTaskSeqRef.current) return
          const msg =
            error instanceof TextFileError
              ? error.code === "tooLarge"
                ? t("errorFileTooLarge")
                : t("errorFileNotText")
              : t("errorFileReadFailed")
          toast({ title: msg, variant: "destructive" })
        })
      return
    }

    const text = transferText(val)
    if (text) {
      ioTaskSeqRef.current += 1
      applyIncomingText(text)
    }
  })

  const translateError = useCallback(
    (code: GmCryptoErrorCode): string => {
      return t(`err_${code}`)
    },
    [t],
  )

  const handleCopy = useCallback(
    async (key: string, text: string) => {
      if (!text) return
      const ok = await copyTextToClipboard(text)
      if (!ok) {
        toast({ title: t("errorCopyFailed"), variant: "destructive" })
        return
      }
      setCopiedMap((prev) => ({ ...prev, [key]: true }))
      if (copyTimersRef.current[key]) {
        clearTimeout(copyTimersRef.current[key])
      }
      copyTimersRef.current[key] = setTimeout(() => {
        setCopiedMap((prev) => ({ ...prev, [key]: false }))
      }, 1500)
    },
    [t, toast],
  )

  const handlePasteInto = useCallback(
    (apply: (text: string) => void) => {
      if (typeof navigator === "undefined" || !navigator.clipboard?.readText) {
        toast({ title: t("errorPasteFailed"), variant: "destructive" })
        return
      }
      const seq = ++ioTaskSeqRef.current
      void navigator.clipboard
        .readText()
        .then((text) => {
          if (seq !== ioTaskSeqRef.current) return
          apply(text)
        })
        .catch(() => {
          if (seq !== ioTaskSeqRef.current) return
          toast({ title: t("errorPasteFailed"), variant: "destructive" })
        })
    },
    [t, toast],
  )

  const handleTextFileChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>, apply: (text: string) => void) => {
      const file = event.target.files?.[0]
      event.target.value = ""
      if (!file) return
      if (file.size > GM_CRYPTO_LIMITS.maxTextFileBytes) {
        toast({ title: t("errorFileTooLarge"), variant: "destructive" })
        return
      }
      const seq = ++ioTaskSeqRef.current
      void readTextFile(file, GM_CRYPTO_LIMITS.maxTextFileBytes)
        .then((text) => {
          if (seq !== ioTaskSeqRef.current) return
          apply(text)
        })
        .catch((error) => {
          if (seq !== ioTaskSeqRef.current) return
          const msg =
            error instanceof TextFileError
              ? error.code === "tooLarge"
                ? t("errorFileTooLarge")
                : t("errorFileNotText")
              : t("errorFileReadFailed")
          toast({ title: msg, variant: "destructive" })
        })
    },
    [t, toast],
  )

  const handleOpenSm3Link = useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      if (workspace) {
        event.preventDefault()
        workspace.openTool("hash", { feature: "SM3" })
      }
    },
    [workspace],
  )

  // ============================================================================
  // Tab 1 Handlers: SM2 Keypair & Public Key Conversion
  // ============================================================================

  const handlePrivateKeyChange = useCallback((nextValue: string) => {
    ioTaskSeqRef.current += 1
    setKpPrivateKey(nextValue)
    setKpErrorCode(null)
    const compact = nextValue.replace(/\s+/g, "").replace(/^0x/i, "")
    if (compact.length === 64) {
      try {
        const derived = deriveSm2PublicKey(nextValue)
        setKpPubkeyInput(derived.uncompressed)
        setKpPubInfo(derived)
        return
      } catch (error) {
        setKpPubInfo(null)
        setKpErrorCode(error instanceof GmCryptoError ? error.code : "invalidSm2PrivateKey")
        return
      }
    }
    setKpPubInfo(null)
  }, [])

  const handleGenerateKeypair = () => {
    ioTaskSeqRef.current += 1
    try {
      const pair = generateSm2KeyPair()
      setKpPrivateKey(pair.privateKey)
      setKpPubkeyInput(pair.uncompressed)
      setKpPubInfo(pair)
      setKpErrorCode(null)
    } catch (error) {
      setKpErrorCode(error instanceof GmCryptoError ? error.code : "invalidSm2PrivateKey")
    }
  }

  const handleDeriveFromPrivate = () => {
    ioTaskSeqRef.current += 1
    try {
      const derived = deriveSm2PublicKey(kpPrivateKey)
      setKpPrivateKey(derived.privateKey)
      setKpPubkeyInput(derived.uncompressed)
      setKpPubInfo(derived)
      setKpErrorCode(null)
    } catch (error) {
      setKpPubInfo(null)
      setKpErrorCode(error instanceof GmCryptoError ? error.code : "invalidSm2PrivateKey")
    }
  }

  const handleConvertPublicKey = () => {
    ioTaskSeqRef.current += 1
    try {
      const info = parseAndConvertSm2PublicKey(kpPubkeyInput)
      setKpPubInfo(info)
      setKpErrorCode(null)
    } catch (error) {
      setKpPubInfo(null)
      setKpErrorCode(error instanceof GmCryptoError ? error.code : "invalidSm2PublicKey")
    }
  }

  const handleSendKeypairToCipher = () => {
    if (!kpPubInfo) return
    setSm2CipherPubKey(formatHexDisplay(kpPubInfo.uncompressed))
    const trimmedPriv = kpPrivateKey.trim()
    if (trimmedPriv) {
      try {
        setSm2CipherPrivKey(formatHexDisplay(validateSm2PrivateKey(trimmedPriv)))
      } catch {
        setSm2CipherPrivKey("")
      }
    } else {
      setSm2CipherPrivKey("")
    }
    clearSm2CipherResults()
    setActiveTab("sm2-cipher")
    toast({ title: t("keypairSentToCipherToast") })
  }

  const handleSendKeypairToSign = () => {
    if (!kpPubInfo) return
    setSm2SignPubKey(formatHexDisplay(kpPubInfo.uncompressed))
    const trimmedPriv = kpPrivateKey.trim()
    if (trimmedPriv) {
      try {
        setSm2SignPrivKey(formatHexDisplay(validateSm2PrivateKey(trimmedPriv)))
      } catch {
        setSm2SignPrivKey("")
      }
    } else {
      setSm2SignPrivKey("")
    }
    clearSm2SignResults()
    setActiveTab("sm2-sign")
    toast({ title: t("keypairSentToSignToast") })
  }

  // ============================================================================
  // Tab 2 Handlers: SM2 Asymmetric Encrypt / Decrypt
  // ============================================================================

  const runSm2Cipher = () => {
    clearSm2CipherResults()
    try {
      if (sm2CipherOp === "encrypt") {
        const res = encryptSm2({
          plaintext: sm2CipherInput,
          plaintextEncoding: sm2CipherPlainEncoding,
          publicKey: sm2CipherPubKey,
          order: sm2CipherOrder,
          outputFormat: sm2CipherFormat,
          include04Prefix: sm2Cipher04Prefix,
          uppercaseHex,
        })
        setSm2EncryptResult(res)
      } else {
        const res = decryptSm2({
          ciphertext: sm2CipherInput,
          ciphertextFormat: sm2CipherFormat,
          include04Prefix: sm2Cipher04Prefix,
          order: sm2CipherOrder,
          privateKey: sm2CipherPrivKey,
          outputEncoding: sm2CipherOutputEncoding,
          uppercaseHex,
        })
        setSm2DecryptResult(res)
      }
    } catch (error) {
      setSm2CipherErrorCode(error instanceof GmCryptoError ? error.code : "sm2DecryptFailed")
    }
  }

  const handleSm2CipherKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault()
      runSm2Cipher()
    }
  }

  const handleLoadSm2CipherSample = () => {
    const derived = deriveSm2PublicKey(SAMPLE_SM2_PRIVATE_KEY)
    setSm2CipherPubKey(formatHexDisplay(derived.uncompressed))
    setSm2CipherPrivKey(formatHexDisplay(derived.privateKey))
    setSm2CipherOp("encrypt")
    setSm2CipherOrder("C1C3C2")
    setSm2CipherFormat("hex")
    setSm2Cipher04Prefix(true)
    setSm2CipherPlainEncoding("utf8")
    setSm2CipherInput(SAMPLE_SM2_PLAINTEXT)
    clearSm2CipherResults()
  }

  const handleUseSm2CipherOutputToDecrypt = () => {
    if (!sm2EncryptResult) return
    setSm2CipherInput(sm2EncryptResult.output)
    setSm2CipherOp("decrypt")
    setSm2CipherOutputEncoding(sm2CipherPlainEncoding)
    clearSm2CipherResults()
  }

  // ============================================================================
  // Tab 3 Handlers: SM2 Sign & Verify
  // ============================================================================

  const runSm2SignOrVerify = () => {
    clearSm2SignResults()
    try {
      if (sm2SignOp === "sign") {
        const res = signSm2({
          message: sm2SignMessage,
          messageEncoding: sm2SignMsgEncoding,
          privateKey: sm2SignPrivKey,
          useSm3Hash: sm2SignUseHash,
          userId: sm2SignUserId,
          outputFormat: sm2SignFormat,
          uppercaseHex,
        })
        setSm2SignResult(res)
      } else {
        const res = verifySm2({
          message: sm2SignMessage,
          messageEncoding: sm2SignMsgEncoding,
          signature: sm2SignSigInput,
          signatureFormat: sm2SignFormat,
          publicKey: sm2SignPubKey,
          useSm3Hash: sm2SignUseHash,
          userId: sm2SignUserId,
        })
        setSm2VerifyResult(res)
      }
    } catch (error) {
      setSm2SignErrorCode(error instanceof GmCryptoError ? error.code : "invalidSm2Signature")
    }
  }

  const handleSm2SignKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault()
      runSm2SignOrVerify()
    }
  }

  const handleLoadSm2SignSample = () => {
    const derived = deriveSm2PublicKey(SAMPLE_SM2_PRIVATE_KEY)
    setSm2SignPrivKey(formatHexDisplay(derived.privateKey))
    setSm2SignPubKey(formatHexDisplay(derived.uncompressed))
    setSm2SignOp("sign")
    setSm2SignUseHash(true)
    setSm2SignUserId(SM2_DEFAULT_USER_ID)
    setSm2SignFormat("der-hex")
    setSm2SignMsgEncoding("utf8")
    setSm2SignMessage(SAMPLE_SM2_SIGN_MESSAGE)
    clearSm2SignResults()
  }

  const handleSendSm2SignResultToVerify = () => {
    if (!sm2SignResult) return
    setSm2SignSigInput(sm2SignResult.signature)
    setSm2SignPubKey(formatHexDisplay(sm2SignResult.derivedPublicKey))
    setSm2SignOp("verify")
    clearSm2SignResults()
  }

  // ============================================================================
  // Tab 4 Handlers: SM4 Block Cipher
  // ============================================================================

  const runSm4 = () => {
    clearSm4Results()
    try {
      if (sm4Op === "encrypt") {
        const res = encryptSm4({
          plaintext: sm4Input,
          plaintextEncoding: sm4PlainEncoding,
          key: sm4Key,
          keyEncoding: sm4KeyEncoding,
          mode: sm4Mode,
          padding: sm4Padding,
          iv: sm4Iv,
          ivEncoding: sm4IvEncoding,
          aad: sm4Aad,
          aadEncoding: sm4AadEncoding,
          outputEncoding: sm4CipherEncoding,
          gcmTagLayout: sm4GcmLayout,
          uppercaseHex,
        })
        setSm4EncryptResult(res)
      } else {
        const res = decryptSm4({
          ciphertext: sm4Input,
          ciphertextEncoding: sm4CipherEncoding,
          key: sm4Key,
          keyEncoding: sm4KeyEncoding,
          mode: sm4Mode,
          padding: sm4Padding,
          iv: sm4Iv,
          ivEncoding: sm4IvEncoding,
          aad: sm4Aad,
          aadEncoding: sm4AadEncoding,
          gcmTagLayout: sm4GcmLayout,
          gcmTag: sm4GcmTag,
          gcmTagEncoding: sm4GcmTagEncoding,
          outputEncoding: sm4OutputEncoding,
          uppercaseHex,
        })
        setSm4DecryptResult(res)
      }
    } catch (error) {
      setSm4ErrorCode(error instanceof GmCryptoError ? error.code : "sm4InvalidPadding")
    }
  }

  const handleSm4KeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault()
      runSm4()
    }
  }

  const handleLoadRfc8998Vector = () => {
    setSm4Op("encrypt")
    setSm4Mode("GCM")
    setSm4KeyEncoding("hex")
    setSm4Key(formatHexDisplay(RFC_8998_SM4_KEY))
    setSm4IvEncoding("hex")
    setSm4Iv(formatHexDisplay(RFC_8998_SM4_NONCE))
    setSm4AadEncoding("hex")
    setSm4Aad(formatHexDisplay(RFC_8998_SM4_AAD))
    setSm4PlainEncoding("hex")
    setSm4CipherEncoding("hex")
    setSm4GcmLayout("appended")
    setSm4Input(formatHexDisplay(RFC_8998_SM4_PLAINTEXT))
    clearSm4Results()
  }

  const handleLoadGmt0002Vector = () => {
    setSm4Op("encrypt")
    setSm4Mode("ECB")
    setSm4Padding("none")
    setSm4KeyEncoding("hex")
    setSm4Key(formatHexDisplay(GMT_0002_SM4_KEY))
    setSm4PlainEncoding("hex")
    setSm4CipherEncoding("hex")
    setSm4Input(formatHexDisplay(GMT_0002_SM4_PLAINTEXT))
    clearSm4Results()
  }

  const handleUseSm4OutputToDecrypt = () => {
    if (!sm4EncryptResult) return
    setSm4Op("decrypt")
    setSm4OutputEncoding(sm4PlainEncoding)
    if (sm4Mode === "GCM" && sm4GcmLayout === "detached") {
      setSm4Input(sm4EncryptResult.ciphertextOnly)
      setSm4GcmTag(sm4EncryptResult.tag ?? "")
      setSm4GcmTagEncoding(sm4CipherEncoding)
    } else {
      setSm4Input(sm4EncryptResult.output)
    }
    clearSm4Results()
  }

  // Live byte measurements for SM4 key / IV
  const sm4KeyBytes = useMemo(
    () => (sm4Key ? tryMeasureInputBytes(sm4Key, sm4KeyEncoding) : 0),
    [sm4Key, sm4KeyEncoding],
  )
  const sm4IvBytes = useMemo(
    () => (sm4Iv ? tryMeasureInputBytes(sm4Iv, sm4IvEncoding) : 0),
    [sm4Iv, sm4IvEncoding],
  )

  const isAsn1CipherFormat = sm2CipherFormat === "asn1-hex" || sm2CipherFormat === "asn1-base64"
  const sm4SupportsPadding = sm4Mode === "ECB" || sm4Mode === "CBC"
  const sm4RequiresIv = sm4Mode !== "ECB"

  const pubkeyDetectedFormatLabel = kpPubInfo
    ? kpPubInfo.detectedFormat === "uncompressed"
      ? t("pubkeyFormatUncompressed")
      : kpPubInfo.detectedFormat === "compressed"
        ? t("pubkeyFormatCompressed")
        : t("pubkeyFormatRaw")
    : ""

  const handleToggleUppercase = (checked: boolean) => {
    setUppercaseHex(checked)
    clearSm2CipherResults()
    clearSm2SignResults()
    clearSm4Results()
  }

  return (
    <div className={embedded ? "space-y-4" : "mx-auto max-w-7xl px-1 py-2 sm:px-3"}>
      {/* Header */}
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="max-w-3xl text-sm text-[var(--md-sys-color-on-surface-variant)]">
            {t("description")}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="secondary"
              className="gap-1.5 rounded-full bg-[var(--md-sys-color-secondary-container)] px-3 py-1 text-xs font-medium text-[var(--md-sys-color-on-secondary-container)]"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {t("localPrivacyBadge")}
            </Badge>

            <Link
              href="/tools/hash?feature=SM3"
              onClick={handleOpenSm3Link}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-tertiary-container)] px-3 py-1 text-xs font-medium text-[var(--md-sys-color-on-tertiary-container)] transition-opacity hover:opacity-90"
              title={t("sm3SuiteHint")}
            >
              <Hash className="h-3.5 w-3.5" />
              <span>{t("openSm3Tool")}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      ) : (
        <section className="mb-4 flex flex-wrap items-start justify-between gap-3 sm:mb-6">
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] sm:h-12 sm:w-12">
              <ShieldCheck className="h-6 w-6" />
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

            <Link
              href="/tools/hash?feature=SM3"
              onClick={handleOpenSm3Link}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-tertiary-container)] px-3 py-1 text-xs font-medium text-[var(--md-sys-color-on-tertiary-container)] transition-opacity hover:opacity-90"
              title={t("sm3SuiteHint")}
            >
              <Hash className="h-3.5 w-3.5" />
              <span>{t("openSm3Tool")}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </section>
      )}

      {/* Main 4-Tab Workspace */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as GmTab)}
        className="space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList className="grid w-full max-w-2xl grid-cols-2 sm:grid-cols-4">
            <TabsTrigger value="sm2-keypair" className="gap-1.5">
              <KeyRound className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t("tabSm2Keypair")}</span>
            </TabsTrigger>
            <TabsTrigger value="sm2-cipher" className="gap-1.5">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t("tabSm2Cipher")}</span>
            </TabsTrigger>
            <TabsTrigger value="sm2-sign" className="gap-1.5">
              <Signature className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t("tabSm2Sign")}</span>
            </TabsTrigger>
            <TabsTrigger value="sm4" className="gap-1.5">
              <ArrowRightLeft className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t("tabSm4")}</span>
            </TabsTrigger>
          </TabsList>

          <div className="flex items-center gap-2 rounded-full border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] px-3 py-1.5">
            <Switch
              id={`${fieldId}-upper-hex`}
              checked={uppercaseHex}
              onCheckedChange={handleToggleUppercase}
            />
            <Label htmlFor={`${fieldId}-upper-hex`} className="cursor-pointer text-xs">
              {t("uppercaseHex")}
            </Label>
          </div>
        </div>

        {/* =================================================================== */}
        {/* TAB 1: SM2 Keypair & Public Key Format Conversion                    */}
        {/* =================================================================== */}
        <TabsContent value="sm2-keypair" className="mt-0">
          <div className="grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
            <div className="space-y-4 sm:space-y-5">
              <Card className={CARD_CLASS}>
                <CardHeader className="p-4 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-base sm:text-lg">{t("keypairCardTitle")}</CardTitle>
                    <Button
                      type="button"
                      size="sm"
                      className="gap-1.5"
                      onClick={handleGenerateKeypair}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      {t("keypairGenerateBtn")}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label htmlFor={`${fieldId}-kp-priv`}>{t("keypairPrivateKeyLabel")}</Label>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          onClick={() =>
                            handlePasteInto((text) => {
                              handlePrivateKeyChange(text.trim())
                            })
                          }
                        >
                          <ClipboardPaste className="h-3.5 w-3.5" />
                          {t("paste")}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          onClick={() => setKpShowPrivate((prev) => !prev)}
                          aria-label={
                            kpShowPrivate ? t("keypairHidePrivate") : t("keypairShowPrivate")
                          }
                        >
                          {kpShowPrivate ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          disabled={!kpPrivateKey}
                          onClick={() =>
                            void handleCopy("kp-priv", formatHexDisplay(kpPrivateKey.trim()))
                          }
                        >
                          {copiedMap["kp-priv"] ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          {copiedMap["kp-priv"] ? t("copied") : t("copy")}
                        </Button>
                        <SendToMenu
                          value={kpPrivateKey.trim() ? formatHexDisplay(kpPrivateKey.trim()) : ""}
                          source={t("sendSourceKeypairPrivate")}
                          disabled={!kpPrivateKey.trim()}
                          compact
                        />
                      </div>
                    </div>

                    <Input
                      id={`${fieldId}-kp-priv`}
                      type={kpShowPrivate ? "text" : "password"}
                      value={kpPrivateKey}
                      onChange={(event) => {
                        handlePrivateKeyChange(event.target.value)
                      }}
                      placeholder={t("keypairPrivateKeyPlaceholder")}
                      className="font-mono text-xs sm:text-sm"
                      data-primary-input={activeTab === "sm2-keypair" ? "true" : undefined}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="gap-1.5"
                      onClick={handleDeriveFromPrivate}
                    >
                      <ArrowRight className="h-3.5 w-3.5" />
                      {t("keypairDeriveBtn")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="gap-1.5"
                      disabled={!kpPubInfo}
                      onClick={handleSendKeypairToCipher}
                    >
                      <Lock className="h-3.5 w-3.5" />
                      {t("keypairSendToCipher")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="gap-1.5"
                      disabled={!kpPubInfo}
                      onClick={handleSendKeypairToSign}
                    >
                      <Signature className="h-3.5 w-3.5" />
                      {t("keypairSendToSign")}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              <Card className={CARD_CLASS}>
                <CardHeader className="p-4 sm:p-6">
                  <CardTitle className="text-base sm:text-lg">{t("pubkeyConvertTitle")}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 p-4 pt-0 sm:p-6 sm:pt-0">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label htmlFor={`${fieldId}-kp-pub`}>{t("pubkeyInputLabel")}</Label>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          onClick={() =>
                            handlePasteInto((text) => {
                              setKpPubkeyInput(text.trim())
                              setKpPubInfo(null)
                              setKpErrorCode(null)
                            })
                          }
                        >
                          <ClipboardPaste className="h-3.5 w-3.5" />
                          {t("paste")}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          disabled={!kpPubkeyInput}
                          onClick={() => {
                            ioTaskSeqRef.current += 1
                            setKpPubkeyInput("")
                            setKpPubInfo(null)
                            setKpErrorCode(null)
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {t("clear")}
                        </Button>
                      </div>
                    </div>

                    <Textarea
                      id={`${fieldId}-kp-pub`}
                      rows={3}
                      value={kpPubkeyInput}
                      onChange={(event) => {
                        ioTaskSeqRef.current += 1
                        setKpPubkeyInput(event.target.value)
                        setKpPubInfo(null)
                        setKpErrorCode(null)
                      }}
                      placeholder={t("pubkeyInputPlaceholder")}
                      className="font-mono text-xs break-all sm:text-sm"
                    />
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    className="gap-1.5"
                    onClick={handleConvertPublicKey}
                  >
                    <ArrowRightLeft className="h-3.5 w-3.5" />
                    {t("pubkeyConvertBtn")}
                  </Button>

                  {kpErrorCode && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-2xl border border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] p-3 text-xs text-[var(--md-sys-color-on-error-container)] sm:text-sm"
                    >
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{translateError(kpErrorCode)}</span>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Tab 1 Output Panel */}
            <Card className={CARD_CLASS}>
              <CardHeader className="p-4 sm:p-6">
                <CardTitle className="text-base sm:text-lg">{t("pubkeyConvertTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                {!kpPubInfo ? (
                  <p className="rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                    {t("pubkeyEmptyHint")}
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant="secondary"
                        className="gap-1 rounded-full bg-[var(--md-sys-color-success-container)] text-[var(--md-sys-color-on-success-container)]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {t("pubkeyOnCurveBadge")}
                      </Badge>
                      <Badge
                        variant="secondary"
                        className="rounded-full bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]"
                      >
                        {t("pubkeyDetectedBadge").replace("{format}", pubkeyDetectedFormatLabel)}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="rounded-full border-[var(--md-sys-color-outline-variant)] text-[var(--md-sys-color-on-surface-variant)]"
                      >
                        {kpPubInfo.yParity === "even" ? t("pubkeyParityEven") : t("pubkeyParityOdd")}
                      </Badge>
                    </div>

                    {/* Uncompressed */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor={`${fieldId}-pub-uncomp`}>{t("pubkeyUncompressedLabel")}</Label>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() =>
                              void handleCopy("pub-uncomp", formatHexDisplay(kpPubInfo.uncompressed))
                            }
                          >
                            {copiedMap["pub-uncomp"] ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedMap["pub-uncomp"] ? t("copied") : t("copy")}
                          </Button>
                          <SendToMenu
                            value={formatHexDisplay(kpPubInfo.uncompressed)}
                            source={t("sendSourceKeypairUncompressed")}
                            compact
                          />
                        </div>
                      </div>
                      <Textarea
                        id={`${fieldId}-pub-uncomp`}
                        readOnly
                        rows={2}
                        value={formatHexDisplay(kpPubInfo.uncompressed)}
                        className="bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs break-all"
                      />
                    </div>

                    {/* Compressed */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor={`${fieldId}-pub-comp`}>{t("pubkeyCompressedLabel")}</Label>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() =>
                              void handleCopy("pub-comp", formatHexDisplay(kpPubInfo.compressed))
                            }
                          >
                            {copiedMap["pub-comp"] ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedMap["pub-comp"] ? t("copied") : t("copy")}
                          </Button>
                          <SendToMenu
                            value={formatHexDisplay(kpPubInfo.compressed)}
                            source={t("sendSourceKeypairCompressed")}
                            compact
                          />
                        </div>
                      </div>
                      <Input
                        id={`${fieldId}-pub-comp`}
                        readOnly
                        value={formatHexDisplay(kpPubInfo.compressed)}
                        className="bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs"
                      />
                    </div>

                    {/* Raw X || Y */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor={`${fieldId}-pub-raw`}>{t("pubkeyRawLabel")}</Label>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() =>
                              void handleCopy("pub-raw", formatHexDisplay(kpPubInfo.rawXY))
                            }
                          >
                            {copiedMap["pub-raw"] ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedMap["pub-raw"] ? t("copied") : t("copy")}
                          </Button>
                          <SendToMenu
                            value={formatHexDisplay(kpPubInfo.rawXY)}
                            source={t("sendSourceKeypairRaw")}
                            compact
                          />
                        </div>
                      </div>
                      <Textarea
                        id={`${fieldId}-pub-raw`}
                        readOnly
                        rows={2}
                        value={formatHexDisplay(kpPubInfo.rawXY)}
                        className="bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs break-all"
                      />
                    </div>

                    {/* Coordinates X / Y */}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor={`${fieldId}-pub-x`} className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {t("pubkeyCoordXLabel")}
                        </Label>
                        <Input
                          id={`${fieldId}-pub-x`}
                          readOnly
                          value={formatHexDisplay(kpPubInfo.x)}
                          className="bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`${fieldId}-pub-y`} className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                          {t("pubkeyCoordYLabel")}
                        </Label>
                        <Input
                          id={`${fieldId}-pub-y`}
                          readOnly
                          value={formatHexDisplay(kpPubInfo.y)}
                          className="bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs"
                        />
                      </div>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* =================================================================== */}
        {/* TAB 2: SM2 Asymmetric Encryption & Decryption                       */}
        {/* =================================================================== */}
        <TabsContent value="sm2-cipher" className="mt-0">
          <div
            onKeyDown={handleSm2CipherKeyDown}
            className="grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
          >
            <div className="space-y-4 sm:space-y-5">
              <Card className={CARD_CLASS}>
                <CardHeader className="p-4 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-base sm:text-lg">{t("sm2CipherParamsTitle")}</CardTitle>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1 px-2 text-xs"
                      onClick={handleLoadSm2CipherSample}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {t("fillSample")}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                  <div className="space-y-2">
                    <Label>{t("sm2CipherModeLabel")}</Label>
                    <SegmentedControl
                      value={sm2CipherOp}
                      onValueChange={(next) => {
                        setSm2CipherOp(next as "encrypt" | "decrypt")
                        clearSm2CipherResults()
                      }}
                      className="grid w-full grid-cols-2"
                    >
                      <SegmentedControlItem value="encrypt">{t("sm2CipherEncrypt")}</SegmentedControlItem>
                      <SegmentedControlItem value="decrypt">{t("sm2CipherDecrypt")}</SegmentedControlItem>
                    </SegmentedControl>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor={`${fieldId}-sm2-order`}>{t("sm2CipherOrderLabel")}</Label>
                      <Select
                        value={sm2CipherOrder}
                        disabled={isAsn1CipherFormat}
                        onValueChange={(next) => {
                          setSm2CipherOrder(next as Sm2CipherOrder)
                          clearSm2CipherResults()
                        }}
                      >
                        <SelectTrigger id={`${fieldId}-sm2-order`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="C1C3C2">{t("sm2CipherOrderC1C3C2")}</SelectItem>
                          <SelectItem value="C1C2C3">{t("sm2CipherOrderC1C2C3")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={`${fieldId}-sm2-fmt`}>{t("sm2CipherFormatLabel")}</Label>
                      <Select
                        value={sm2CipherFormat}
                        onValueChange={(next) => {
                          setSm2CipherFormat(next as Sm2CipherFormat)
                          clearSm2CipherResults()
                        }}
                      >
                        <SelectTrigger id={`${fieldId}-sm2-fmt`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="hex">{t("sm2CipherFormatHex")}</SelectItem>
                          <SelectItem value="base64">{t("sm2CipherFormatBase64")}</SelectItem>
                          <SelectItem value="asn1-hex">{t("sm2CipherFormatAsn1Hex")}</SelectItem>
                          <SelectItem value="asn1-base64">{t("sm2CipherFormatAsn1Base64")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3">
                    <Switch
                      id={`${fieldId}-sm2-04`}
                      checked={sm2Cipher04Prefix}
                      disabled={isAsn1CipherFormat}
                      onCheckedChange={(checked) => {
                        setSm2Cipher04Prefix(checked)
                        clearSm2CipherResults()
                      }}
                    />
                    <div className="space-y-0.5">
                      <Label htmlFor={`${fieldId}-sm2-04`} className="cursor-pointer text-xs font-medium sm:text-sm">
                        {t("sm2Cipher04PrefixLabel")}
                      </Label>
                      <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {t("sm2Cipher04PrefixHint")}
                      </p>
                    </div>
                  </div>

                  {sm2CipherOp === "encrypt" ? (
                    <div className="space-y-1.5">
                      <Label htmlFor={`${fieldId}-sm2-cipher-pub`}>{t("sm2CipherPubKeyLabel")}</Label>
                      <Textarea
                        id={`${fieldId}-sm2-cipher-pub`}
                        rows={2}
                        value={sm2CipherPubKey}
                        onChange={(event) => {
                          setSm2CipherPubKey(event.target.value)
                          clearSm2CipherResults()
                        }}
                        placeholder={t("sm2CipherPubKeyPlaceholder")}
                        className="font-mono text-xs break-all"
                      />
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <Label htmlFor={`${fieldId}-sm2-cipher-priv`}>{t("sm2CipherPrivKeyLabel")}</Label>
                      <Input
                        id={`${fieldId}-sm2-cipher-priv`}
                        value={sm2CipherPrivKey}
                        onChange={(event) => {
                          setSm2CipherPrivKey(event.target.value)
                          clearSm2CipherResults()
                        }}
                        placeholder={t("sm2CipherPrivKeyPlaceholder")}
                        className="font-mono text-xs"
                      />
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label htmlFor={`${fieldId}-sm2-cipher-in`}>
                        {sm2CipherOp === "encrypt"
                          ? t("sm2CipherPlainInputLabel")
                          : t("sm2CipherCipherInputLabel")}
                      </Label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {sm2CipherOp === "encrypt" ? (
                          <SegmentedControl
                            value={sm2CipherPlainEncoding}
                            onValueChange={(next) => {
                              setSm2CipherPlainEncoding(next as GmDataEncoding)
                              clearSm2CipherResults()
                            }}
                          >
                            <SegmentedControlItem value="utf8">{t("encodingUtf8")}</SegmentedControlItem>
                            <SegmentedControlItem value="hex">{t("encodingHex")}</SegmentedControlItem>
                            <SegmentedControlItem value="base64">{t("encodingBase64")}</SegmentedControlItem>
                          </SegmentedControl>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                              {t("sm2CipherOutputEncodingLabel")}
                            </span>
                            <SegmentedControl
                              value={sm2CipherOutputEncoding}
                              onValueChange={(next) => {
                                setSm2CipherOutputEncoding(next as GmDataEncoding)
                                clearSm2CipherResults()
                              }}
                            >
                              <SegmentedControlItem value="utf8">{t("encodingUtf8")}</SegmentedControlItem>
                              <SegmentedControlItem value="hex">{t("encodingHex")}</SegmentedControlItem>
                              <SegmentedControlItem value="base64">{t("encodingBase64")}</SegmentedControlItem>
                            </SegmentedControl>
                          </div>
                        )}
                        <input
                          ref={sm2CipherFileInputRef}
                          type="file"
                          className="hidden"
                          onChange={(event) =>
                            handleTextFileChange(event, (text) => {
                              setSm2CipherInput(text)
                              clearSm2CipherResults()
                            })
                          }
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          onClick={() => sm2CipherFileInputRef.current?.click()}
                        >
                          <FileUp className="h-3.5 w-3.5" />
                          {t("importFile")}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          disabled={!sm2CipherInput}
                          onClick={() => {
                            setSm2CipherInput("")
                            clearSm2CipherResults()
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {t("clear")}
                        </Button>
                      </div>
                    </div>

                    <Textarea
                      id={`${fieldId}-sm2-cipher-in`}
                      rows={5}
                      value={sm2CipherInput}
                      onChange={(event) => {
                        setSm2CipherInput(event.target.value)
                        clearSm2CipherResults()
                      }}
                      placeholder={
                        sm2CipherOp === "encrypt"
                          ? t("sm2CipherPlainInputPlaceholder")
                          : t("sm2CipherCipherInputPlaceholder")
                      }
                      className="font-mono text-xs break-all sm:text-sm"
                      data-primary-input={activeTab === "sm2-cipher" ? "true" : undefined}
                    />
                  </div>

                  <Button type="button" className="w-full gap-2" onClick={runSm2Cipher}>
                    {sm2CipherOp === "encrypt" ? (
                      <Lock className="h-4 w-4" />
                    ) : (
                      <Unlock className="h-4 w-4" />
                    )}
                    {sm2CipherOp === "encrypt"
                      ? t("sm2CipherRunEncrypt")
                      : t("sm2CipherRunDecrypt")}
                  </Button>
                </CardContent>
              </Card>
            </div>

            {/* Tab 2 Output Panel */}
            <Card className={CARD_CLASS}>
              <CardHeader className="p-4 sm:p-6">
                <CardTitle className="text-base sm:text-lg">{t("sm2CipherOutputTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                {sm2CipherErrorCode && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-2xl border border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] p-3 text-xs text-[var(--md-sys-color-on-error-container)] sm:text-sm"
                  >
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{translateError(sm2CipherErrorCode)}</span>
                  </div>
                )}

                {!sm2EncryptResult && !sm2DecryptResult && !sm2CipherErrorCode && (
                  <p className="rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                    {t("sm2CipherOutputEmpty")}
                  </p>
                )}

                {(sm2EncryptResult || sm2DecryptResult) && (
                  <>
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label htmlFor={`${fieldId}-sm2-cipher-out`}>
                          {t("sm2CipherOutputTitle")}
                        </Label>
                        <div className="flex items-center gap-1.5">
                          {sm2EncryptResult && (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              className="h-7 gap-1 px-2 text-xs"
                              onClick={handleUseSm2CipherOutputToDecrypt}
                            >
                              <Unlock className="h-3.5 w-3.5" />
                              {t("sm2CipherUseOutputToDecrypt")}
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() =>
                              void handleCopy(
                                "sm2-cipher-out",
                                sm2EncryptResult
                                  ? sm2EncryptResult.output
                                  : (sm2DecryptResult?.plaintext ?? ""),
                              )
                            }
                          >
                            {copiedMap["sm2-cipher-out"] ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedMap["sm2-cipher-out"] ? t("copied") : t("copy")}
                          </Button>
                          <SendToMenu
                            value={
                              sm2EncryptResult
                                ? sm2EncryptResult.output
                                : (sm2DecryptResult?.plaintext ?? "")
                            }
                            source={t("sendSourceSm2CipherOutput")}
                            compact
                          />
                        </div>
                      </div>
                      <Textarea
                        id={`${fieldId}-sm2-cipher-out`}
                        readOnly
                        rows={6}
                        value={
                          sm2EncryptResult
                            ? sm2EncryptResult.output
                            : (sm2DecryptResult?.plaintext ?? "")
                        }
                        className="bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs break-all sm:text-sm"
                      />
                    </div>

                    {/* C1 / C3 / C2 Component Breakdown */}
                    <div className="space-y-2.5 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
                          {t("sm2CipherBreakdownTitle")}
                        </span>
                        <Badge
                          variant="secondary"
                          className="rounded-full bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]"
                        >
                          {t("sm2CipherFieldC2Len")}{" "}
                          {t("bytesCount").replace(
                            "{bytes}",
                            String(
                              sm2EncryptResult?.c2ByteLength ??
                                sm2DecryptResult?.c2ByteLength ??
                                0,
                            ),
                          )}
                        </Badge>
                      </div>
                      <div className="space-y-1.5 text-xs">
                        <div>
                          <div className="text-[var(--md-sys-color-on-surface-variant)]">
                            {t("sm2CipherFieldC1X")}
                          </div>
                          <code className="block break-all font-mono text-[var(--md-sys-color-on-surface)]">
                            {sm2EncryptResult?.c1X ?? sm2DecryptResult?.c1X}
                          </code>
                        </div>
                        <div>
                          <div className="text-[var(--md-sys-color-on-surface-variant)]">
                            {t("sm2CipherFieldC1Y")}
                          </div>
                          <code className="block break-all font-mono text-[var(--md-sys-color-on-surface)]">
                            {sm2EncryptResult?.c1Y ?? sm2DecryptResult?.c1Y}
                          </code>
                        </div>
                        <div>
                          <div className="text-[var(--md-sys-color-on-surface-variant)]">
                            {t("sm2CipherFieldC3")}
                          </div>
                          <code className="block break-all font-mono text-[var(--md-sys-color-on-surface)]">
                            {sm2EncryptResult?.c3Hex ?? sm2DecryptResult?.c3Hex}
                          </code>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* =================================================================== */}
        {/* TAB 3: SM2 Digital Signature & Verification                         */}
        {/* =================================================================== */}
        <TabsContent value="sm2-sign" className="mt-0">
          <div
            onKeyDown={handleSm2SignKeyDown}
            className="grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
          >
            <Card className={CARD_CLASS}>
              <CardHeader className="p-4 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-base sm:text-lg">{t("sm2SignParamsTitle")}</CardTitle>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={handleLoadSm2SignSample}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {t("fillSample")}
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                <div className="space-y-2">
                  <Label>{t("sm2SignModeLabel")}</Label>
                  <SegmentedControl
                    value={sm2SignOp}
                    onValueChange={(next) => {
                      setSm2SignOp(next as "sign" | "verify")
                      clearSm2SignResults()
                    }}
                    className="grid w-full grid-cols-2"
                  >
                    <SegmentedControlItem value="sign">{t("sm2SignModeSign")}</SegmentedControlItem>
                    <SegmentedControlItem value="verify">{t("sm2SignModeVerify")}</SegmentedControlItem>
                  </SegmentedControl>
                </div>

                <div className="flex items-start gap-3 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3">
                  <Switch
                    id={`${fieldId}-sm2-sign-hash`}
                    checked={sm2SignUseHash}
                    onCheckedChange={(checked) => {
                      setSm2SignUseHash(checked)
                      clearSm2SignResults()
                    }}
                  />
                  <div className="space-y-0.5">
                    <Label
                      htmlFor={`${fieldId}-sm2-sign-hash`}
                      className="cursor-pointer text-xs font-medium sm:text-sm"
                    >
                      {t("sm2SignHashToggleLabel")}
                    </Label>
                    <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {t("sm2SignHashToggleHint")}
                    </p>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor={`${fieldId}-sm2-userid`}>{t("sm2SignUserIdLabel")}</Label>
                      {sm2SignUserId !== SM2_DEFAULT_USER_ID && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 px-1.5 text-xs"
                          onClick={() => {
                            setSm2SignUserId(SM2_DEFAULT_USER_ID)
                            clearSm2SignResults()
                          }}
                        >
                          {t("sm2SignResetUserId")}
                        </Button>
                      )}
                    </div>
                    <Input
                      id={`${fieldId}-sm2-userid`}
                      value={sm2SignUserId}
                      disabled={!sm2SignUseHash}
                      onChange={(event) => {
                        setSm2SignUserId(event.target.value)
                        clearSm2SignResults()
                      }}
                      placeholder={t("sm2SignUserIdPlaceholder")}
                      className="font-mono text-xs"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={`${fieldId}-sm2-sigfmt`}>{t("sm2SignFormatLabel")}</Label>
                    <Select
                      value={sm2SignFormat}
                      onValueChange={(next) => {
                        setSm2SignFormat(next as Sm2SignatureFormat)
                        clearSm2SignResults()
                      }}
                    >
                      <SelectTrigger id={`${fieldId}-sm2-sigfmt`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="der-hex">{t("sm2SignFormatDerHex")}</SelectItem>
                        <SelectItem value="der-base64">{t("sm2SignFormatDerBase64")}</SelectItem>
                        <SelectItem value="raw-hex">{t("sm2SignFormatRawHex")}</SelectItem>
                        <SelectItem value="raw-base64">{t("sm2SignFormatRawBase64")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {sm2SignOp === "sign" ? (
                  <div className="space-y-1.5">
                    <Label htmlFor={`${fieldId}-sm2-sign-priv`}>{t("sm2SignPrivKeyLabel")}</Label>
                    <Input
                      id={`${fieldId}-sm2-sign-priv`}
                      value={sm2SignPrivKey}
                      onChange={(event) => {
                        setSm2SignPrivKey(event.target.value)
                        clearSm2SignResults()
                      }}
                      placeholder={t("sm2SignPrivKeyPlaceholder")}
                      className="font-mono text-xs"
                    />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor={`${fieldId}-sm2-sign-pub`}>{t("sm2SignPubKeyLabel")}</Label>
                    <Textarea
                      id={`${fieldId}-sm2-sign-pub`}
                      rows={2}
                      value={sm2SignPubKey}
                      onChange={(event) => {
                        setSm2SignPubKey(event.target.value)
                        clearSm2SignResults()
                      }}
                      placeholder={t("sm2SignPubKeyPlaceholder")}
                      className="font-mono text-xs break-all"
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor={`${fieldId}-sm2-sign-msg`}>{t("sm2SignMessageLabel")}</Label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <SegmentedControl
                        value={sm2SignMsgEncoding}
                        onValueChange={(next) => {
                          setSm2SignMsgEncoding(next as GmDataEncoding)
                          clearSm2SignResults()
                        }}
                      >
                        <SegmentedControlItem value="utf8">{t("encodingUtf8")}</SegmentedControlItem>
                        <SegmentedControlItem value="hex">{t("encodingHex")}</SegmentedControlItem>
                        <SegmentedControlItem value="base64">{t("encodingBase64")}</SegmentedControlItem>
                      </SegmentedControl>
                      <input
                        ref={sm2SignFileInputRef}
                        type="file"
                        className="hidden"
                        onChange={(event) =>
                          handleTextFileChange(event, (text) => {
                            setSm2SignMessage(text)
                            clearSm2SignResults()
                          })
                        }
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-2 text-xs"
                        onClick={() => sm2SignFileInputRef.current?.click()}
                      >
                        <FileUp className="h-3.5 w-3.5" />
                        {t("importFile")}
                      </Button>
                    </div>
                  </div>
                  <Textarea
                    id={`${fieldId}-sm2-sign-msg`}
                    rows={4}
                    value={sm2SignMessage}
                    onChange={(event) => {
                      setSm2SignMessage(event.target.value)
                      clearSm2SignResults()
                    }}
                    placeholder={t("sm2SignMessagePlaceholder")}
                    className="font-mono text-xs break-all sm:text-sm"
                    data-primary-input={activeTab === "sm2-sign" ? "true" : undefined}
                  />
                </div>

                {sm2SignOp === "verify" && (
                  <div className="space-y-1.5">
                    <Label htmlFor={`${fieldId}-sm2-sig-in`}>{t("sm2SignSigInputLabel")}</Label>
                    <Textarea
                      id={`${fieldId}-sm2-sig-in`}
                      rows={3}
                      value={sm2SignSigInput}
                      onChange={(event) => {
                        setSm2SignSigInput(event.target.value)
                        clearSm2SignResults()
                      }}
                      placeholder={t("sm2SignSigInputPlaceholder")}
                      className="font-mono text-xs break-all"
                    />
                  </div>
                )}

                <Button type="button" className="w-full gap-2" onClick={runSm2SignOrVerify}>
                  <Signature className="h-4 w-4" />
                  {sm2SignOp === "sign" ? t("sm2SignRunSign") : t("sm2SignRunVerify")}
                </Button>
              </CardContent>
            </Card>

            {/* Tab 3 Output Panel */}
            <Card className={CARD_CLASS}>
              <CardHeader className="p-4 sm:p-6">
                <CardTitle className="text-base sm:text-lg">{t("sm2SignOutputTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                {sm2SignErrorCode && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-2xl border border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] p-3 text-xs text-[var(--md-sys-color-on-error-container)] sm:text-sm"
                  >
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{translateError(sm2SignErrorCode)}</span>
                  </div>
                )}

                {!sm2SignResult && !sm2VerifyResult && !sm2SignErrorCode && (
                  <p className="rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                    {t("sm2SignOutputEmpty")}
                  </p>
                )}

                {sm2SignResult && (
                  <>
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label htmlFor={`${fieldId}-sm2-sign-out`}>{t("sm2SignResultLabel")}</Label>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={handleSendSm2SignResultToVerify}
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                            {t("sm2SignSendToVerify")}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() =>
                              void handleCopy("sm2-sign-out", sm2SignResult.signature)
                            }
                          >
                            {copiedMap["sm2-sign-out"] ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedMap["sm2-sign-out"] ? t("copied") : t("copy")}
                          </Button>
                          <SendToMenu
                            value={sm2SignResult.signature}
                            source={t("sendSourceSm2SignOutput")}
                            compact
                          />
                        </div>
                      </div>
                      <Textarea
                        id={`${fieldId}-sm2-sign-out`}
                        readOnly
                        rows={4}
                        value={sm2SignResult.signature}
                        className="bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs break-all sm:text-sm"
                      />
                    </div>

                    <div className="space-y-2 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3.5 text-xs">
                      <div>
                        <div className="text-[var(--md-sys-color-on-surface-variant)]">
                          {t("sm2SignComponentR")}
                        </div>
                        <code className="block break-all font-mono text-[var(--md-sys-color-on-surface)]">
                          {sm2SignResult.rHex}
                        </code>
                      </div>
                      <div>
                        <div className="text-[var(--md-sys-color-on-surface-variant)]">
                          {t("sm2SignComponentS")}
                        </div>
                        <code className="block break-all font-mono text-[var(--md-sys-color-on-surface)]">
                          {sm2SignResult.sHex}
                        </code>
                      </div>
                      <div>
                        <div className="text-[var(--md-sys-color-on-surface-variant)]">
                          {sm2SignFormat.startsWith("der")
                            ? t("sm2SignAltRawLabel")
                            : t("sm2SignAltDerLabel")}
                        </div>
                        <code className="block break-all font-mono text-[var(--md-sys-color-on-surface)]">
                          {sm2SignFormat.startsWith("der")
                            ? sm2SignResult.rawHex
                            : sm2SignResult.derHex}
                        </code>
                      </div>
                    </div>
                  </>
                )}

                {sm2VerifyResult && (
                  <div className="space-y-4">
                    <div
                      role="status"
                      className={
                        sm2VerifyResult.valid
                          ? "flex items-start gap-3 rounded-2xl border border-[var(--md-sys-color-success)] bg-[var(--md-sys-color-success-container)] p-4 text-[var(--md-sys-color-on-success-container)]"
                          : "flex items-start gap-3 rounded-2xl border border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] p-4 text-[var(--md-sys-color-on-error-container)]"
                      }
                    >
                      {sm2VerifyResult.valid ? (
                        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
                      ) : (
                        <XCircle className="mt-0.5 h-5 w-5 shrink-0" />
                      )}
                      <div className="space-y-1">
                        <div className="text-sm font-semibold">
                          {sm2VerifyResult.valid
                            ? t("sm2VerifyPassTitle")
                            : t("sm2VerifyFailTitle")}
                        </div>
                        <p className="text-xs leading-5">
                          {sm2VerifyResult.valid
                            ? t("sm2VerifyPassDesc")
                            : sm2VerifyResult.failureReason === "signatureFormat"
                              ? t("sm2VerifyFailFormatDesc")
                              : t("sm2VerifyFailMismatchDesc")}
                        </p>
                      </div>
                    </div>

                    {sm2VerifyResult.rHex && sm2VerifyResult.sHex && (
                      <div className="space-y-2 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3.5 text-xs">
                        <div>
                          <div className="text-[var(--md-sys-color-on-surface-variant)]">
                            {t("sm2SignComponentR")}
                          </div>
                          <code className="block break-all font-mono text-[var(--md-sys-color-on-surface)]">
                            {formatHexDisplay(sm2VerifyResult.rHex)}
                          </code>
                        </div>
                        <div>
                          <div className="text-[var(--md-sys-color-on-surface-variant)]">
                            {t("sm2SignComponentS")}
                          </div>
                          <code className="block break-all font-mono text-[var(--md-sys-color-on-surface)]">
                            {formatHexDisplay(sm2VerifyResult.sHex)}
                          </code>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* =================================================================== */}
        {/* TAB 4: SM4 Symmetric Block Cipher (ECB / CBC / CTR / GCM)           */}
        {/* =================================================================== */}
        <TabsContent value="sm4" className="mt-0">
          <div
            onKeyDown={handleSm4KeyDown}
            className="grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
          >
            <Card className={CARD_CLASS}>
              <CardHeader className="p-4 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-base sm:text-lg">{t("sm4ParamsTitle")}</CardTitle>
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1 px-2 text-xs"
                      onClick={handleLoadRfc8998Vector}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {t("sm4LoadRfcVectorBtn")}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1 px-2 text-xs"
                      onClick={handleLoadGmt0002Vector}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {t("sm4LoadGmtVectorBtn")}
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>{t("sm4OpLabel")}</Label>
                    <SegmentedControl
                      value={sm4Op}
                      onValueChange={(next) => {
                        setSm4Op(next as "encrypt" | "decrypt")
                        clearSm4Results()
                      }}
                      className="grid w-full grid-cols-2"
                    >
                      <SegmentedControlItem value="encrypt">{t("sm4Encrypt")}</SegmentedControlItem>
                      <SegmentedControlItem value="decrypt">{t("sm4Decrypt")}</SegmentedControlItem>
                    </SegmentedControl>
                  </div>

                  <div className="space-y-1.5">
                    <Label>{t("sm4ModeLabel")}</Label>
                    <SegmentedControl
                      value={sm4Mode}
                      onValueChange={(next) => {
                        setSm4Mode(next as Sm4Mode)
                        clearSm4Results()
                      }}
                      className="grid w-full grid-cols-4"
                    >
                      <SegmentedControlItem value="GCM">{t("sm4ModeGcm")}</SegmentedControlItem>
                      <SegmentedControlItem value="CBC">{t("sm4ModeCbc")}</SegmentedControlItem>
                      <SegmentedControlItem value="CTR">{t("sm4ModeCtr")}</SegmentedControlItem>
                      <SegmentedControlItem value="ECB">{t("sm4ModeEcb")}</SegmentedControlItem>
                    </SegmentedControl>
                  </div>
                </div>

                {sm4Mode === "ECB" && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-2xl border border-[var(--md-sys-color-warning)] bg-[var(--md-sys-color-warning-container)] p-3 text-xs text-[var(--md-sys-color-on-warning-container)]"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div className="space-y-0.5">
                      <div className="font-semibold">{t("sm4EcbWarningTitle")}</div>
                      <p className="leading-5">{t("sm4EcbWarningDesc")}</p>
                    </div>
                  </div>
                )}

                {sm4SupportsPadding ? (
                  <div className="space-y-1.5">
                    <Label htmlFor={`${fieldId}-sm4-pad`}>{t("sm4PaddingLabel")}</Label>
                    <Select
                      value={sm4Padding}
                      onValueChange={(next) => {
                        setSm4Padding(next as Sm4Padding)
                        clearSm4Results()
                      }}
                    >
                      <SelectTrigger id={`${fieldId}-sm4-pad`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="pkcs7">{t("sm4PaddingPkcs7")}</SelectItem>
                        <SelectItem value="zero">{t("sm4PaddingZero")}</SelectItem>
                        <SelectItem value="none">{t("sm4PaddingNone")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                ) : (
                  <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {t("sm4PaddingStreamHint")}
                  </p>
                )}

                {/* SM4 Key */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor={`${fieldId}-sm4-key`}>{t("sm4KeyLabel")}</Label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <SegmentedControl
                        value={sm4KeyEncoding}
                        onValueChange={(next) => {
                          setSm4KeyEncoding(next as GmDataEncoding)
                          clearSm4Results()
                        }}
                      >
                        <SegmentedControlItem value="hex">{t("encodingHex")}</SegmentedControlItem>
                        <SegmentedControlItem value="utf8">{t("encodingUtf8")}</SegmentedControlItem>
                        <SegmentedControlItem value="base64">{t("encodingBase64")}</SegmentedControlItem>
                      </SegmentedControl>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 gap-1 px-2 text-xs"
                        onClick={() => {
                          setSm4KeyEncoding("hex")
                          setSm4Key(formatHexDisplay(randomHex(16)))
                          clearSm4Results()
                        }}
                      >
                        <RefreshCw className="h-3 w-3" />
                        {t("sm4RandomKeyBtn")}
                      </Button>
                    </div>
                  </div>
                  <Input
                    id={`${fieldId}-sm4-key`}
                    value={sm4Key}
                    onChange={(event) => {
                      setSm4Key(event.target.value)
                      clearSm4Results()
                    }}
                    placeholder={t("sm4KeyPlaceholder")}
                    className="font-mono text-xs"
                  />
                  {sm4Key && (
                    <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      {sm4KeyBytes === null
                        ? t("invalidEncodingInline")
                        : t("bytesCount").replace("{bytes}", String(sm4KeyBytes))}
                    </p>
                  )}
                </div>

                {/* SM4 IV / Nonce */}
                {sm4RequiresIv && (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label htmlFor={`${fieldId}-sm4-iv`}>
                        {sm4Mode === "GCM" ? t("sm4NonceLabel") : t("sm4IvLabel")}
                      </Label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <SegmentedControl
                          value={sm4IvEncoding}
                          onValueChange={(next) => {
                            setSm4IvEncoding(next as GmDataEncoding)
                            clearSm4Results()
                          }}
                        >
                          <SegmentedControlItem value="hex">{t("encodingHex")}</SegmentedControlItem>
                          <SegmentedControlItem value="utf8">{t("encodingUtf8")}</SegmentedControlItem>
                          <SegmentedControlItem value="base64">{t("encodingBase64")}</SegmentedControlItem>
                        </SegmentedControl>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          onClick={() => {
                            setSm4IvEncoding("hex")
                            setSm4Iv(formatHexDisplay(randomHex(sm4Mode === "GCM" ? 12 : 16)))
                            clearSm4Results()
                          }}
                        >
                          <RefreshCw className="h-3 w-3" />
                          {sm4Mode === "GCM" ? t("sm4RandomNonceBtn") : t("sm4RandomIvBtn")}
                        </Button>
                      </div>
                    </div>
                    <Input
                      id={`${fieldId}-sm4-iv`}
                      value={sm4Iv}
                      onChange={(event) => {
                        setSm4Iv(event.target.value)
                        clearSm4Results()
                      }}
                      placeholder={
                        sm4Mode === "GCM" ? t("sm4NoncePlaceholder") : t("sm4IvPlaceholder")
                      }
                      className="font-mono text-xs"
                    />
                    {sm4Iv && (
                      <p className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                        {sm4IvBytes === null
                          ? t("invalidEncodingInline")
                          : t("bytesCount").replace("{bytes}", String(sm4IvBytes))}
                      </p>
                    )}
                  </div>
                )}

                {/* GCM AAD & Tag Layout */}
                {sm4Mode === "GCM" && (
                  <div className="space-y-3 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3.5">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label htmlFor={`${fieldId}-sm4-aad`}>{t("sm4AadLabel")}</Label>
                        <SegmentedControl
                          value={sm4AadEncoding}
                          onValueChange={(next) => {
                            setSm4AadEncoding(next as GmDataEncoding)
                            clearSm4Results()
                          }}
                        >
                          <SegmentedControlItem value="utf8">{t("encodingUtf8")}</SegmentedControlItem>
                          <SegmentedControlItem value="hex">{t("encodingHex")}</SegmentedControlItem>
                          <SegmentedControlItem value="base64">{t("encodingBase64")}</SegmentedControlItem>
                        </SegmentedControl>
                      </div>
                      <Input
                        id={`${fieldId}-sm4-aad`}
                        value={sm4Aad}
                        onChange={(event) => {
                          setSm4Aad(event.target.value)
                          clearSm4Results()
                        }}
                        placeholder={t("sm4AadPlaceholder")}
                        className="font-mono text-xs"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={`${fieldId}-sm4-gcm-layout`}>{t("sm4GcmLayoutLabel")}</Label>
                      <Select
                        value={sm4GcmLayout}
                        onValueChange={(next) => {
                          setSm4GcmLayout(next as Sm4GcmTagLayout)
                          clearSm4Results()
                        }}
                      >
                        <SelectTrigger id={`${fieldId}-sm4-gcm-layout`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="appended">{t("sm4GcmLayoutAppended")}</SelectItem>
                          <SelectItem value="detached">{t("sm4GcmLayoutDetached")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {sm4Op === "decrypt" && sm4GcmLayout === "detached" && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor={`${fieldId}-sm4-gcm-tag`}>{t("sm4GcmTagInputLabel")}</Label>
                          <SegmentedControl
                            value={sm4GcmTagEncoding}
                            onValueChange={(next) => {
                              setSm4GcmTagEncoding(next as GmBinaryEncoding)
                              clearSm4Results()
                            }}
                          >
                            <SegmentedControlItem value="hex">{t("encodingHex")}</SegmentedControlItem>
                            <SegmentedControlItem value="base64">{t("encodingBase64")}</SegmentedControlItem>
                          </SegmentedControl>
                        </div>
                        <Input
                          id={`${fieldId}-sm4-gcm-tag`}
                          value={sm4GcmTag}
                          onChange={(event) => {
                            setSm4GcmTag(event.target.value)
                            clearSm4Results()
                          }}
                          placeholder={t("sm4GcmTagInputPlaceholder")}
                          className="font-mono text-xs"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Encodings & Main Input */}
                <div className="grid gap-3 sm:grid-cols-2">
                  {sm4Op === "encrypt" ? (
                    <>
                      <div className="space-y-1.5">
                        <Label>{t("sm4PlainEncodingLabel")}</Label>
                        <SegmentedControl
                          value={sm4PlainEncoding}
                          onValueChange={(next) => {
                            setSm4PlainEncoding(next as GmDataEncoding)
                            clearSm4Results()
                          }}
                          className="grid w-full grid-cols-3"
                        >
                          <SegmentedControlItem value="utf8">{t("encodingUtf8")}</SegmentedControlItem>
                          <SegmentedControlItem value="hex">{t("encodingHex")}</SegmentedControlItem>
                          <SegmentedControlItem value="base64">{t("encodingBase64")}</SegmentedControlItem>
                        </SegmentedControl>
                      </div>
                      <div className="space-y-1.5">
                        <Label>{t("sm4CipherEncodingLabel")}</Label>
                        <SegmentedControl
                          value={sm4CipherEncoding}
                          onValueChange={(next) => {
                            setSm4CipherEncoding(next as GmBinaryEncoding)
                            clearSm4Results()
                          }}
                          className="grid w-full grid-cols-2"
                        >
                          <SegmentedControlItem value="hex">{t("encodingHex")}</SegmentedControlItem>
                          <SegmentedControlItem value="base64">{t("encodingBase64")}</SegmentedControlItem>
                        </SegmentedControl>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="space-y-1.5">
                        <Label>{t("sm4CipherEncodingLabel")}</Label>
                        <SegmentedControl
                          value={sm4CipherEncoding}
                          onValueChange={(next) => {
                            setSm4CipherEncoding(next as GmBinaryEncoding)
                            clearSm4Results()
                          }}
                          className="grid w-full grid-cols-2"
                        >
                          <SegmentedControlItem value="hex">{t("encodingHex")}</SegmentedControlItem>
                          <SegmentedControlItem value="base64">{t("encodingBase64")}</SegmentedControlItem>
                        </SegmentedControl>
                      </div>
                      <div className="space-y-1.5">
                        <Label>{t("sm4OutputEncodingLabel")}</Label>
                        <SegmentedControl
                          value={sm4OutputEncoding}
                          onValueChange={(next) => {
                            setSm4OutputEncoding(next as GmDataEncoding)
                            clearSm4Results()
                          }}
                          className="grid w-full grid-cols-3"
                        >
                          <SegmentedControlItem value="utf8">{t("encodingUtf8")}</SegmentedControlItem>
                          <SegmentedControlItem value="hex">{t("encodingHex")}</SegmentedControlItem>
                          <SegmentedControlItem value="base64">{t("encodingBase64")}</SegmentedControlItem>
                        </SegmentedControl>
                      </div>
                    </>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor={`${fieldId}-sm4-input`}>
                      {sm4Op === "encrypt" ? t("sm4InputPlainLabel") : t("sm4InputCipherLabel")}
                    </Label>
                    <div className="flex items-center gap-1">
                      <input
                        ref={sm4FileInputRef}
                        type="file"
                        className="hidden"
                        onChange={(event) =>
                          handleTextFileChange(event, (text) => {
                            setSm4Input(text)
                            clearSm4Results()
                          })
                        }
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-2 text-xs"
                        onClick={() => sm4FileInputRef.current?.click()}
                      >
                        <FileUp className="h-3.5 w-3.5" />
                        {t("importFile")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-2 text-xs"
                        disabled={!sm4Input}
                        onClick={() => {
                          setSm4Input("")
                          clearSm4Results()
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {t("clear")}
                      </Button>
                    </div>
                  </div>
                  <Textarea
                    id={`${fieldId}-sm4-input`}
                    rows={5}
                    value={sm4Input}
                    onChange={(event) => {
                      setSm4Input(event.target.value)
                      clearSm4Results()
                    }}
                    placeholder={
                      sm4Op === "encrypt"
                        ? t("sm4InputPlainPlaceholder")
                        : t("sm4InputCipherPlaceholder")
                    }
                    className="font-mono text-xs break-all sm:text-sm"
                    data-primary-input={activeTab === "sm4" ? "true" : undefined}
                  />
                </div>

                <Button type="button" className="w-full gap-2" onClick={runSm4}>
                  {sm4Op === "encrypt" ? (
                    <Lock className="h-4 w-4" />
                  ) : (
                    <Unlock className="h-4 w-4" />
                  )}
                  {sm4Op === "encrypt" ? t("sm4RunEncrypt") : t("sm4RunDecrypt")}
                </Button>
              </CardContent>
            </Card>

            {/* Tab 4 Output Panel */}
            <Card className={CARD_CLASS}>
              <CardHeader className="p-4 sm:p-6">
                <CardTitle className="text-base sm:text-lg">{t("sm4OutputTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                {sm4ErrorCode && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-2xl border border-[var(--md-sys-color-error)] bg-[var(--md-sys-color-error-container)] p-3 text-xs text-[var(--md-sys-color-on-error-container)] sm:text-sm"
                  >
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{translateError(sm4ErrorCode)}</span>
                  </div>
                )}

                {!sm4EncryptResult && !sm4DecryptResult && !sm4ErrorCode && (
                  <p className="rounded-2xl border border-dashed border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-6 text-center text-sm text-[var(--md-sys-color-on-surface-variant)]">
                    {t("sm4OutputEmpty")}
                  </p>
                )}

                {sm4EncryptResult && (
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label htmlFor={`${fieldId}-sm4-out`}>
                          {sm4Mode === "GCM" && sm4GcmLayout === "appended"
                            ? t("sm4GcmCombinedLabel")
                            : t("sm4OutputTitle")}
                        </Label>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={handleUseSm4OutputToDecrypt}
                          >
                            <Unlock className="h-3.5 w-3.5" />
                            {t("sm4UseOutputToDecrypt")}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() => void handleCopy("sm4-out", sm4EncryptResult.output)}
                          >
                            {copiedMap["sm4-out"] ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedMap["sm4-out"] ? t("copied") : t("copy")}
                          </Button>
                          <SendToMenu
                            value={sm4EncryptResult.output}
                            source={t("sendSourceSm4Output")}
                            compact
                          />
                        </div>
                      </div>
                      <Textarea
                        id={`${fieldId}-sm4-out`}
                        readOnly
                        rows={5}
                        value={sm4EncryptResult.output}
                        className="bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs break-all sm:text-sm"
                      />
                    </div>

                    {sm4EncryptResult.tag && (
                      <div className="space-y-3 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-3.5">
                        {sm4GcmLayout === "appended" && (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <Label htmlFor={`${fieldId}-sm4-gcm-cipher`} className="text-xs">
                                {t("sm4GcmCipherOnlyLabel")}
                              </Label>
                              <div className="flex items-center gap-1">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 gap-1 px-2 text-xs"
                                  onClick={() =>
                                    void handleCopy("sm4-gcm-cipher", sm4EncryptResult.ciphertextOnly)
                                  }
                                >
                                  {copiedMap["sm4-gcm-cipher"] ? (
                                    <Check className="h-3.5 w-3.5" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                  {copiedMap["sm4-gcm-cipher"] ? t("copied") : t("copy")}
                                </Button>
                                <SendToMenu
                                  value={sm4EncryptResult.ciphertextOnly}
                                  source={t("sendSourceSm4GcmCipherOnly")}
                                  compact
                                />
                              </div>
                            </div>
                            <Textarea
                              id={`${fieldId}-sm4-gcm-cipher`}
                              readOnly
                              rows={3}
                              value={sm4EncryptResult.ciphertextOnly}
                              className="bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-xs break-all"
                            />
                          </div>
                        )}

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <Label htmlFor={`${fieldId}-sm4-gcm-tag-out`} className="text-xs">
                              {t("sm4GcmTagOutputLabel")}
                            </Label>
                            <div className="flex items-center gap-1">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 gap-1 px-2 text-xs"
                                onClick={() =>
                                  void handleCopy("sm4-gcm-tag", sm4EncryptResult.tag ?? "")
                                }
                              >
                                {copiedMap["sm4-gcm-tag"] ? (
                                  <Check className="h-3.5 w-3.5" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                                {copiedMap["sm4-gcm-tag"] ? t("copied") : t("copy")}
                              </Button>
                              <SendToMenu
                                value={sm4EncryptResult.tag}
                                source={t("sendSourceSm4GcmTag")}
                                compact
                              />
                            </div>
                          </div>
                          <Input
                            id={`${fieldId}-sm4-gcm-tag-out`}
                            readOnly
                            value={sm4EncryptResult.tag}
                            className="bg-[var(--md-sys-color-surface-container-lowest)] font-mono text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {sm4DecryptResult && (
                  <div className="space-y-3">
                    {sm4DecryptResult.tagVerified && (
                      <div
                        role="status"
                        className="flex items-center gap-2 rounded-2xl border border-[var(--md-sys-color-success)] bg-[var(--md-sys-color-success-container)] px-3.5 py-2.5 text-xs font-medium text-[var(--md-sys-color-on-success-container)]"
                      >
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        <span>{t("sm4GcmAuthVerifiedBadge")}</span>
                      </div>
                    )}

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor={`${fieldId}-sm4-dec-out`}>{t("sm4OutputTitle")}</Label>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() =>
                              void handleCopy("sm4-dec-out", sm4DecryptResult.plaintext)
                            }
                          >
                            {copiedMap["sm4-dec-out"] ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedMap["sm4-dec-out"] ? t("copied") : t("copy")}
                          </Button>
                          <SendToMenu
                            value={sm4DecryptResult.plaintext}
                            source={t("sendSourceSm4Output")}
                            compact
                          />
                        </div>
                      </div>
                      <Textarea
                        id={`${fieldId}-sm4-dec-out`}
                        readOnly
                        rows={6}
                        value={sm4DecryptResult.plaintext}
                        className="bg-[var(--md-sys-color-surface-container-low)] font-mono text-xs break-all sm:text-sm"
                      />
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
