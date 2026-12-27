"use client"

import { useEffect, useState } from "react"
import { takeInputFiles } from "@/lib/file-input"
import { FileUp, ShieldCheck } from "lucide-react"

import { JwtCertStudioPanel } from "@/components/tools/jwt-cert-studio-panel"
import { SendToMenu } from "@/components/tools/send-to-menu"
import { UtilityWorkbench, workbenchError, type WorkbenchError } from "@/components/tools/utility-workbench"
import { useToolRuntimeParams } from "@/components/tool-runtime-params"
import { Button } from "@/components/ui/button"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"
import { useTranslations } from "@/hooks/use-translations"
import { zhCertificateTools } from "@/lib/translations/zh-namespaces/certificateTools"
import { inspectCryptoMaterial } from "@/lib/certificate-tools"
import { bytesToBase64 } from "@/lib/compression"
import {
  FILE_SIZE_LIMITS,
  formatFileSizeLimit,
  isFileWithinLimit,
} from "@/lib/file-limits"

const SAMPLE = JSON.stringify({ kty: "EC", crv: "P-256", kid: "signing-key", use: "sig", alg: "ES256", x: "f83OJ3D2xF4", y: "x_FEzRu9m36" }, null, 2)

type CertificatePageMode = "inspect" | "studio"

function isStudioFeature(feature?: string): boolean {
  const normalized = feature?.toLowerCase().trim()
  if (!normalized) return false
  return (
    normalized.includes("keypair") ||
    normalized.includes("jwk") ||
    normalized.includes("x509") ||
    normalized.includes("cert") ||
    normalized.includes("csr") ||
    normalized.includes("jwt") ||
    normalized.includes("studio") ||
    normalized.includes("密钥") ||
    normalized.includes("证书") ||
    normalized.includes("签发") ||
    normalized.includes("验签")
  )
}

function CertificateInspectView({ initialInput }: { initialInput?: string }) {
  const t = useTranslations("certificateTools", zhCertificateTools)
  const [input, setInput] = useState(() => initialInput ?? "")
  const [output, setOutput] = useState("")
  const [error, setError] = useState<string | WorkbenchError>("")
  const [running, setRunning] = useState(false)

  const run = async () => {
    setRunning(true)
    try {
      setOutput(JSON.stringify(await inspectCryptoMaterial(input), null, 2))
      setError("")
    } catch (cause) {
      setOutput("")
      setError(workbenchError(t("failed"), cause))
    } finally {
      setRunning(false)
    }
  }

  const loadFile = async (file: File) => {
    if (!isFileWithinLimit(file, FILE_SIZE_LIMITS.certificate)) {
      setError(t("fileTooLarge").replace(
        "{size}",
        formatFileSizeLimit(FILE_SIZE_LIMITS.certificate),
      ))
      return
    }

    const bytes = new Uint8Array(await file.arrayBuffer())
    const isText = /(?:pem|crt|cer|csr|key|json|jwk|txt)$/i.test(file.name)
    setInput(isText ? new TextDecoder().decode(bytes) : bytesToBase64(bytes))
    setOutput("")
    setError("")
  }

  return (
    <UtilityWorkbench onIncomingFile={(file) => void loadFile(file)}
      title={t("title")}
      description={t("description")}
      icon={<ShieldCheck className="h-6 w-6" />}
      input={input}
      output={output}
      operation="inspect"
      operations={[{ value: "inspect", label: t("inspect") }]}
      onInputChange={setInput}
      onOperationChange={() => undefined}
      onRun={run}
      onClear={() => { setInput(""); setOutput(""); setError("") }}
      onSample={() => { setInput(SAMPLE); setOutput(""); setError("") }}
      running={running}
      error={error}
      inputPlaceholder={t("placeholder")}
      controls={(
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" asChild className="min-h-11 gap-2">
            <label><FileUp className="h-4 w-4" />{t("chooseFile")}<input type="file" className="sr-only" onChange={(event) => { const [file] = takeInputFiles(event); if (file) void loadFile(file) }} /></label>
          </Button>
          <SendToMenu value={input.trim()} source={`${t("title")} · ${t("inspect")}`} disabled={!input.trim()} />
        </div>
      )}
      footer={<p className="text-xs leading-5 text-[var(--md-sys-color-on-surface-variant)]">{t("privacyNote")}</p>}
    />
  )
}

export default function CertificatePage() {
  const t = useTranslations("certificateTools", zhCertificateTools)
  const runtimeParams = useToolRuntimeParams()
  const [pageMode, setPageMode] = useState<CertificatePageMode>(() =>
    isStudioFeature(runtimeParams?.feature) ? "studio" : "inspect",
  )
  const [inspectorSeed, setInspectorSeed] = useState<string | undefined>(undefined)

  useEffect(() => {
    const raw = runtimeParams?.feature?.trim()
    if (!raw) return
    if (isStudioFeature(raw)) {
      setPageMode("studio")
    } else if (raw.toLowerCase() === "inspect") {
      setPageMode("inspect")
    }
  }, [runtimeParams?.feature])

  return (
    <div className="space-y-2">
      <div className="mx-auto flex max-w-7xl justify-center px-1 pt-2 sm:px-3">
        <SegmentedControl
          value={pageMode}
          onValueChange={(value) => {
            setInspectorSeed(undefined)
            setPageMode(value as CertificatePageMode)
          }}
          aria-label={t("title")}
          className="grid w-full max-w-xl grid-cols-2"
        >
          <SegmentedControlItem value="inspect">{t("modeInspect")}</SegmentedControlItem>
          <SegmentedControlItem value="studio">{t("modeStudio")}</SegmentedControlItem>
        </SegmentedControl>
      </div>

      {pageMode === "inspect" ? (
        <CertificateInspectView initialInput={inspectorSeed} />
      ) : (
        <JwtCertStudioPanel
          embedded
          onInspectCertificate={(pem) => {
            setInspectorSeed(pem)
            setPageMode("inspect")
          }}
        />
      )}
    </div>
  )
}
