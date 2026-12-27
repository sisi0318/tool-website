import {
  assembleRasterizedPdfBytes,
  buildLockedPdfInspection,
  buildQpdfDecryptArgs,
  buildQpdfEncryptArgs,
  buildQpdfInspectArgs,
  buildQpdfLosslessCompressArgs,
  classifyQpdfFailure,
  createSampleSecurityPdfBytes,
  hasPdfMagicHeader,
  parsePdfHeaderVersion,
  parseQpdfInspectionJson,
  PDF_SECURITY_LIMITS,
  PdfSecurityError,
  QPDF_RUNTIME_PATH,
  QPDF_WASM_PATH,
  sanitizeQpdfStderr,
  serializePdfSecurityWorkerError,
  stripPdfMetadataBytes,
  VIRTUAL_INPUT_PATH,
  VIRTUAL_OUTPUT_PATH,
  VIRTUAL_WORK_DIR,
  type PdfEncryptOptions,
  type PdfLosslessCompressOptions,
  type PdfSecurityInspection,
  type RasterAssembledPageInput,
} from "../lib/pdf-security-compress-tools"
import { serveWorkerTask } from "../lib/worker-task"

export type PdfSecurityWorkerRequest =
  | { type: "inspect"; bytes: Uint8Array; fileName: string; password?: string }
  | { type: "decrypt"; bytes: Uint8Array; fileName: string; password?: string }
  | { type: "encrypt"; bytes: Uint8Array; fileName: string; options: PdfEncryptOptions }
  | {
      type: "compress-lossless"
      bytes: Uint8Array
      fileName: string
      options: PdfLosslessCompressOptions
    }
  | { type: "assemble-raster"; pages: RasterAssembledPageInput[] }
  | { type: "sample" }
  | { type: "sample-locked"; password: string }

export type PdfSecurityWorkerResponse =
  | { type: "inspect"; inspection: PdfSecurityInspection }
  | {
      type: "decrypt"
      bytes: Uint8Array<ArrayBuffer>
      afterInspection: PdfSecurityInspection
      warnings: string[]
    }
  | {
      type: "encrypt"
      bytes: Uint8Array<ArrayBuffer>
      afterInspection: PdfSecurityInspection
      warnings: string[]
    }
  | {
      type: "compress-lossless"
      bytes: Uint8Array<ArrayBuffer>
      warnings: string[]
    }
  | {
      type: "assemble-raster"
      bytes: Uint8Array<ArrayBuffer>
    }
  | {
      type: "sample"
      fileName: string
      bytes: Uint8Array<ArrayBuffer>
      inspection: PdfSecurityInspection
    }
  | {
      type: "sample-locked"
      fileName: string
      bytes: Uint8Array<ArrayBuffer>
      inspection: PdfSecurityInspection
    }

interface QpdfRuntimeFs {
  init: (
    input: (() => number | null) | null,
    output: ((ch: number | null) => void) | null,
    error: ((ch: number | null) => void) | null,
  ) => void
  mkdir: (path: string) => void
  writeFile: (path: string, data: Uint8Array) => void
  readFile: (path: string) => Uint8Array
  unlink: (path: string) => void
}

interface QpdfRuntimeInstance {
  callMain: (args: string[]) => number
  FS: QpdfRuntimeFs
}

type QpdfModuleFactory = (options: {
  locateFile: () => string
  noInitialRun: boolean
  preRun: Array<(module: QpdfRuntimeInstance) => void>
}) => Promise<QpdfRuntimeInstance>

let cachedQpdfFactory: QpdfModuleFactory | null = null

async function loadQpdfFactory(): Promise<QpdfModuleFactory> {
  if (cachedQpdfFactory) return cachedQpdfFactory
  const scope = self as unknown as { location: Location }
  const moduleUrl = new URL(QPDF_RUNTIME_PATH, scope.location.origin).href
  try {
    const loaded = (await import(/* webpackIgnore: true */ moduleUrl)) as {
      default?: QpdfModuleFactory
    }
    if (typeof loaded.default !== "function") {
      throw new PdfSecurityError("qpdfLoadFailed", "Invalid QPDF module export")
    }
    cachedQpdfFactory = loaded.default
    return cachedQpdfFactory
  } catch (cause) {
    if (cause instanceof PdfSecurityError) throw cause
    throw new PdfSecurityError(
      "qpdfLoadFailed",
      cause instanceof Error ? cause.message : "",
    )
  }
}

interface QpdfRunResult {
  exitCode: number
  stdout: string
  stderr: string
  outputBytes: Uint8Array<ArrayBuffer> | null
}

async function executeQpdf(
  inputBytes: Uint8Array,
  args: string[],
  expectOutput: boolean,
  secrets: readonly string[] = [],
): Promise<QpdfRunResult> {
  const factory = await loadQpdfFactory()
  const scope = self as unknown as { location: Location }
  const wasmUrl = new URL(QPDF_WASM_PATH, scope.location.origin).href

  const stdoutChunks: number[] = []
  const stderrChunks: number[] = []

  let qpdf: QpdfRuntimeInstance
  try {
    qpdf = await factory({
      locateFile: () => wasmUrl,
      noInitialRun: true,
      preRun: [
        (mod) => {
          mod.FS.init(
            null,
            (ch) => {
              if (ch !== null && ch !== undefined) stdoutChunks.push(ch & 0xff)
            },
            (ch) => {
              if (ch !== null && ch !== undefined) stderrChunks.push(ch & 0xff)
            },
          )
        },
      ],
    })
  } catch (cause) {
    throw new PdfSecurityError(
      "qpdfLoadFailed",
      cause instanceof Error ? sanitizeQpdfStderr(cause.message, secrets) : "",
    )
  }

  try {
    qpdf.FS.mkdir(VIRTUAL_WORK_DIR)
  } catch {
    // Directory may already exist
  }

  let outputBytes: Uint8Array<ArrayBuffer> | null = null
  try {
    qpdf.FS.writeFile(VIRTUAL_INPUT_PATH, inputBytes)
    const exitCode = qpdf.callMain(args)
    if (expectOutput && (exitCode === 0 || exitCode === 3)) {
      try {
        const raw = qpdf.FS.readFile(VIRTUAL_OUTPUT_PATH)
        if (raw.byteLength > PDF_SECURITY_LIMITS.maxOutputBytes) {
          throw new PdfSecurityError("outputTooLarge")
        }
        const copied = new Uint8Array(raw.byteLength)
        copied.set(raw)
        outputBytes = copied
      } catch (readCause) {
        if (readCause instanceof PdfSecurityError) throw readCause
        outputBytes = null
      }
    }
    const decoder = new TextDecoder()
    return {
      exitCode,
      stdout: decoder.decode(new Uint8Array(stdoutChunks)),
      stderr: decoder.decode(new Uint8Array(stderrChunks)),
      outputBytes,
    }
  } finally {
    try {
      qpdf.FS.unlink(VIRTUAL_INPUT_PATH)
    } catch {
      // Ignore cleanup miss
    }
    try {
      qpdf.FS.unlink(VIRTUAL_OUTPUT_PATH)
    } catch {
      // Ignore cleanup miss
    }
  }
}

async function inspectBytesWithQpdf(
  bytes: Uint8Array,
  fileName: string,
  password?: string,
): Promise<PdfSecurityInspection> {
  if (!hasPdfMagicHeader(bytes)) {
    throw new PdfSecurityError("invalidPdfHeader")
  }
  const pdfVersion = parsePdfHeaderVersion(bytes)
  const secrets = password ? [password] : []
  const args = buildQpdfInspectArgs(password)
  const run = await executeQpdf(bytes, args, false, secrets)

  if (run.exitCode === 0 || run.exitCode === 3) {
    return parseQpdfInspectionJson(run.stdout, {
      fileName,
      fileSize: bytes.byteLength,
      pdfVersion,
      unlockedWithPassword: Boolean(password),
    })
  }

  if (/invalid password/i.test(run.stderr)) {
    if (!password) {
      return buildLockedPdfInspection({
        fileName,
        fileSize: bytes.byteLength,
        pdfVersion,
      })
    }
    throw new PdfSecurityError("wrongPassword")
  }

  throw classifyQpdfFailure(run.stderr, Boolean(password), secrets)
}

function collectWarnings(stderr: string, secrets: readonly string[]): string[] {
  const sanitized = sanitizeQpdfStderr(stderr, secrets)
  if (!sanitized) return []
  return sanitized
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 6)
}

serveWorkerTask<PdfSecurityWorkerRequest, PdfSecurityWorkerResponse>(
  async (request, progress) => {
    try {
      if (request.type === "inspect") {
        progress(20)
        const inspection = await inspectBytesWithQpdf(
          request.bytes,
          request.fileName,
          request.password,
        )
        progress(100)
        return { type: "inspect", inspection }
      }

      if (request.type === "decrypt") {
        if (!hasPdfMagicHeader(request.bytes)) {
          throw new PdfSecurityError("invalidPdfHeader")
        }
        progress(20)
        const secrets = request.password ? [request.password] : []
        const args = buildQpdfDecryptArgs(request.password)
        const run = await executeQpdf(request.bytes, args, true, secrets)
        if ((run.exitCode !== 0 && run.exitCode !== 3) || !run.outputBytes) {
          throw classifyQpdfFailure(run.stderr, Boolean(request.password), secrets)
        }
        progress(75)
        const afterInspection = await inspectBytesWithQpdf(run.outputBytes, request.fileName)
        progress(100)
        return {
          type: "decrypt",
          bytes: run.outputBytes,
          afterInspection,
          warnings: collectWarnings(run.stderr, secrets),
        }
      }

      if (request.type === "encrypt") {
        if (!hasPdfMagicHeader(request.bytes)) {
          throw new PdfSecurityError("invalidPdfHeader")
        }
        progress(20)
        const secrets = [
          request.options.userPassword,
          request.options.ownerPassword,
          request.options.inputPassword ?? "",
        ].filter(Boolean)
        const args = buildQpdfEncryptArgs(request.options)
        const run = await executeQpdf(request.bytes, args, true, secrets)
        if ((run.exitCode !== 0 && run.exitCode !== 3) || !run.outputBytes) {
          throw classifyQpdfFailure(
            run.stderr,
            Boolean(request.options.inputPassword),
            secrets,
          )
        }
        progress(75)
        const verifyPw = request.options.userPassword || undefined
        const afterInspection = await inspectBytesWithQpdf(
          run.outputBytes,
          request.fileName,
          verifyPw,
        )
        progress(100)
        return {
          type: "encrypt",
          bytes: run.outputBytes,
          afterInspection,
          warnings: collectWarnings(run.stderr, secrets),
        }
      }

      if (request.type === "compress-lossless") {
        if (!hasPdfMagicHeader(request.bytes)) {
          throw new PdfSecurityError("invalidPdfHeader")
        }
        progress(15)
        const secrets = request.options.inputPassword ? [request.options.inputPassword] : []
        let workingBytes: Uint8Array = request.bytes
        let effectiveOptions: PdfLosslessCompressOptions = request.options

        if (request.options.stripMetadata) {
          // If the PDF is encrypted, decrypt first so pdf-lib can strip Info & XMP cleanly
          if (request.options.inputPassword) {
            const dec = await executeQpdf(
              workingBytes,
              buildQpdfDecryptArgs(request.options.inputPassword),
              true,
              secrets,
            )
            if ((dec.exitCode !== 0 && dec.exitCode !== 3) || !dec.outputBytes) {
              throw classifyQpdfFailure(dec.stderr, true, secrets)
            }
            progress(45)
            workingBytes = await stripPdfMetadataBytes(dec.outputBytes)
          } else {
            try {
              workingBytes = await stripPdfMetadataBytes(workingBytes)
              progress(45)
            } catch (stripCause) {
              if (stripCause instanceof PdfSecurityError && stripCause.code === "outputTooLarge") {
                throw stripCause
              }
              const dec = await executeQpdf(workingBytes, buildQpdfDecryptArgs(), true, secrets)
              if ((dec.exitCode !== 0 && dec.exitCode !== 3) || !dec.outputBytes) {
                throw classifyQpdfFailure(dec.stderr, false, secrets)
              }
              progress(45)
              workingBytes = await stripPdfMetadataBytes(dec.outputBytes)
            }
          }
          effectiveOptions = { ...request.options, inputPassword: undefined }
        }

        progress(60)
        const args = buildQpdfLosslessCompressArgs(effectiveOptions)
        const run = await executeQpdf(workingBytes, args, true, secrets)
        if ((run.exitCode !== 0 && run.exitCode !== 3) || !run.outputBytes) {
          throw classifyQpdfFailure(
            run.stderr,
            Boolean(effectiveOptions.inputPassword),
            secrets,
          )
        }
        progress(100)
        return {
          type: "compress-lossless",
          bytes: run.outputBytes,
          warnings: collectWarnings(run.stderr, secrets),
        }
      }

      if (request.type === "assemble-raster") {
        const bytes = await assembleRasterizedPdfBytes(request.pages, (done, total) => {
          progress(total > 0 ? Math.round((done / total) * 100) : 100)
        })
        return { type: "assemble-raster", bytes }
      }

      if (request.type === "sample") {
        progress(30)
        const bytes = await createSampleSecurityPdfBytes()
        const fileName = "sample-security-report.pdf"
        const inspection = await inspectBytesWithQpdf(bytes, fileName)
        progress(100)
        return { type: "sample", fileName, bytes, inspection }
      }

      if (request.type === "sample-locked") {
        progress(25)
        const raw = await createSampleSecurityPdfBytes()
        const password = request.password || "demo123"
        const args = buildQpdfEncryptArgs({
          userPassword: password,
          ownerPassword: `${password}_owner`,
          encryptionLevel: "aes-256",
          printPermission: "low",
          allowExtract: false,
          modifyPermission: "none",
          allowAccessibility: true,
        })
        const enc = await executeQpdf(raw, args, true, [password, `${password}_owner`])
        if ((enc.exitCode !== 0 && enc.exitCode !== 3) || !enc.outputBytes) {
          throw new PdfSecurityError("qpdfFailed")
        }
        const fileName = "sample-protected-demo123.pdf"
        const inspection = await inspectBytesWithQpdf(enc.outputBytes, fileName)
        progress(100)
        return { type: "sample-locked", fileName, bytes: enc.outputBytes, inspection }
      }

      throw new PdfSecurityError("workerFailed")
    } catch (cause) {
      if (cause instanceof PdfSecurityError) {
        throw new Error(serializePdfSecurityWorkerError(cause))
      }
      const fallback = new PdfSecurityError(
        "workerFailed",
        cause instanceof Error ? cause.message : "",
      )
      throw new Error(serializePdfSecurityWorkerError(fallback))
    }
  },
  {
    transfer: (response) => {
      if ("bytes" in response && response.bytes instanceof Uint8Array) {
        return [response.bytes.buffer]
      }
      return []
    },
  },
)
