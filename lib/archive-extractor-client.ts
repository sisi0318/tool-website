import {
  ARCHIVE_EXTRACTOR_LIMITS,
  ArchiveExtractorError,
  buildArchiveEntryRecord,
  buildConvertedZipFileName,
  detectArchiveFormat,
  extractZipEntryBytesBounded,
  formatByteSize,
  getArchiveEngine,
  guessSafeOutputMime,
  parsePureJsArchive,
  redecodeArchiveEntries,
  repackEntriesToUtf8Zip,
  summarizeArchiveSecurity,
  validateArchiveFile,
  type ArchiveEngineKind,
  type ArchiveEntryRecord,
  type ArchiveExtractorErrorCode,
  type ArchiveFormatId,
  type ArchiveNameEncoding,
  type ArchiveSecuritySummary,
  type RepackZipSource,
  type ZipCompressionLevel,
} from "@/lib/archive-extractor-tools"
import { runWorkerTask } from "@/lib/worker-task"
import type {
  ArchiveWorkerRequest,
  ArchiveWorkerResponse,
} from "@/workers/archive-extractor.worker"

export type ArchiveTaskStage =
  | "reading"
  | "inspecting"
  | "extracting"
  | "repacking"

export interface ArchiveTaskProgress {
  stage: ArchiveTaskStage
  current: number
  total: number
}

export interface ArchiveTaskContext {
  signal?: AbortSignal
  onProgress?: (progress: ArchiveTaskProgress) => void
  timeoutMs?: number
}

export interface LoadedArchiveSession {
  file: File
  bytes: Uint8Array<ArrayBuffer>
  format: ArchiveFormatId
  rarVersion?: 4 | 5
  engine: ArchiveEngineKind
  encoding: ArchiveNameEncoding
  entries: ArchiveEntryRecord[]
  security: ArchiveSecuritySummary
  totalUnpackedBytes: number
  hasEncryptedEntries: boolean
  supportsEncodingSwitch: boolean
  passwordApplied: boolean
  elapsedMs: number
}

export interface ExtractedSingleFileResult {
  entry: ArchiveEntryRecord
  bytes: Uint8Array<ArrayBuffer>
  file: File
}

export interface ConvertToZipResult {
  file: File
  bytes: Uint8Array<ArrayBuffer>
  fileCount: number
  sourceBytes: number
  outputBytes: number
  renamedDuplicates: number
  security: ArchiveSecuritySummary
  elapsedMs: number
}

function isAbortLikeError(error: unknown): boolean {
  if (!error) return false
  if (error instanceof ArchiveExtractorError && error.code === "cancelled") return true
  if (error instanceof DOMException && error.name === "AbortError") return true
  if (error instanceof Error && error.name === "AbortError") return true
  return false
}

export function normalizeArchiveError(error: unknown): ArchiveExtractorError {
  if (error instanceof ArchiveExtractorError) return error
  if (isAbortLikeError(error)) return new ArchiveExtractorError("cancelled")
  if (error instanceof Error) {
    try {
      const parsed = JSON.parse(error.message) as {
        __archiveWorkerError?: boolean
        code?: ArchiveExtractorErrorCode
        detail?: string
      }
      if (parsed && parsed.__archiveWorkerError && parsed.code) {
        return new ArchiveExtractorError(parsed.code, parsed.detail ?? "")
      }
    } catch {
      // Plain error message
    }
    return new ArchiveExtractorError("extractionFailed", error.message)
  }
  return new ArchiveExtractorError("extractionFailed", String(error))
}

function createLibarchiveWorker(): Worker {
  if (typeof Worker === "undefined") {
    throw new ArchiveExtractorError("workerLoadFailed", "Web Worker API unavailable")
  }
  return new Worker(new URL("../workers/archive-extractor.worker.ts", import.meta.url), {
    type: "module",
  })
}

/**
 * Runs a single-shot read-only libarchive WASM worker task with a strict hard timeout
 * and AbortController bridge. On timeout or user cancellation, runWorkerTask immediately
 * calls worker.terminate() so malformed archives can never hang or leak memory.
 */
async function runLibarchiveWorkerTask<T extends ArchiveWorkerResponse>(
  request: ArchiveWorkerRequest,
  context: ArchiveTaskContext = {},
): Promise<T> {
  if (context.signal?.aborted) {
    throw new ArchiveExtractorError("cancelled")
  }
  const worker = createLibarchiveWorker()
  const timeoutMs = context.timeoutMs ?? ARCHIVE_EXTRACTOR_LIMITS.workerTimeoutMs
  const mergedController = new AbortController()
  let timedOut = false

  const onOuterAbort = () => {
    mergedController.abort()
  }
  context.signal?.addEventListener("abort", onOuterAbort, { once: true })

  const timer = setTimeout(() => {
    timedOut = true
    mergedController.abort()
  }, timeoutMs)

  // Always clone bytes before transferring so the main-thread session buffer stays intact.
  const transferBytes = new Uint8Array(request.bytes)
  const payload: ArchiveWorkerRequest = { ...request, bytes: transferBytes }

  try {
    const result = await runWorkerTask<T>(worker, payload, {
      signal: mergedController.signal,
      transfer: [transferBytes.buffer],
      onProgress: (count) => {
        context.onProgress?.({
          stage: request.type === "list" ? "inspecting" : "extracting",
          current: count,
          total: 0,
        })
      },
    })
    return result
  } catch (error) {
    if (timedOut) {
      throw new ArchiveExtractorError("timeout", `${Math.round(timeoutMs / 1000)}s`)
    }
    throw normalizeArchiveError(error)
  } finally {
    clearTimeout(timer)
    context.signal?.removeEventListener("abort", onOuterAbort)
  }
}

async function readFileBytesBounded(
  file: File,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  if (signal?.aborted) throw new ArchiveExtractorError("cancelled")
  validateArchiveFile(file)
  let arrayBuffer: ArrayBuffer
  if (typeof file.arrayBuffer === "function") {
    arrayBuffer = await file.arrayBuffer()
  } else {
    arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) resolve(reader.result)
        else reject(new ArchiveExtractorError("extractionFailed", "Unable to read file bytes"))
      }
      reader.onerror = () => reject(new ArchiveExtractorError("extractionFailed", "FileReader error"))
      reader.readAsArrayBuffer(file)
    })
  }
  if (signal?.aborted) throw new ArchiveExtractorError("cancelled")
  const bytes = new Uint8Array(arrayBuffer)
  if (bytes.length === 0) throw new ArchiveExtractorError("emptyFile")
  if (bytes.length > ARCHIVE_EXTRACTOR_LIMITS.maxInputBytes) {
    throw new ArchiveExtractorError("fileTooLarge", formatByteSize(bytes.length))
  }
  return bytes
}

export async function inspectArchiveFile(
  file: File,
  options: {
    encoding?: ArchiveNameEncoding
    password?: string
    useLibarchiveForZip?: boolean
  } = {},
  context: ArchiveTaskContext = {},
): Promise<LoadedArchiveSession> {
  const startedAt = performance.now()
  const encoding = options.encoding ?? "auto"

  context.onProgress?.({ stage: "reading", current: 0, total: 1 })
  const bytes = await readFileBytesBounded(file, context.signal)
  validateArchiveFile(file, bytes.subarray(0, Math.min(bytes.length, 0x8010)))

  const detected = detectArchiveFormat(
    bytes.subarray(0, Math.min(bytes.length, 0x8010)),
    file.name,
  )
  if (!detected.format || !detected.engine) {
    throw new ArchiveExtractorError("unsupportedFormat", file.name)
  }

  context.onProgress?.({ stage: "inspecting", current: 0, total: 1 })

  const shouldUseLibarchive =
    detected.engine === "libarchive" ||
    (detected.format === "zip" && Boolean(options.useLibarchiveForZip))

  if (!shouldUseLibarchive) {
    const parsed = await parsePureJsArchive(bytes, file.name, {
      format: detected.format,
      encoding,
      signal: context.signal,
    })
    return {
      file,
      bytes,
      format: parsed.format,
      rarVersion: detected.rarVersion,
      engine: "js",
      encoding,
      entries: parsed.entries,
      security: parsed.security,
      totalUnpackedBytes: parsed.totalUnpackedBytes,
      hasEncryptedEntries: parsed.hasEncryptedEntries,
      supportsEncodingSwitch: parsed.supportsEncodingSwitch,
      passwordApplied: false,
      elapsedMs: Math.round(performance.now() - startedAt),
    }
  }

  // Strictly on-demand libarchive WASM worker for .7z / .rar / .tar.bz2 / .cab / .cpio / .iso / encrypted ZIP
  const response = await runLibarchiveWorkerTask<
    Extract<ArchiveWorkerResponse, { type: "list" }>
  >(
    {
      type: "list",
      bytes,
      password: options.password,
      maxEntries: ARCHIVE_EXTRACTOR_LIMITS.maxEntries,
    },
    context,
  )

  const rawEntries = response.entries.map((item, idx) =>
    buildArchiveEntryRecord({
      id: idx,
      rawPath: item.rawPath,
      rawNameBytes: item.rawNameBytes.length > 0 ? item.rawNameBytes : undefined,
      type: item.type,
      size: item.size,
      modifiedAt: item.modifiedAt,
      encrypted: item.encrypted && !(options.password && options.password.length > 0),
      libarchivePath: item.libarchivePath,
    }),
  )

  const decoded =
    encoding === "auto"
      ? { entries: rawEntries, security: summarizeArchiveSecurity(rawEntries) }
      : redecodeArchiveEntries(rawEntries, encoding)

  const totalUnpackedBytes = decoded.entries.reduce(
    (sum, entry) => (entry.isDirectory || entry.skipped ? sum : sum + entry.size),
    0,
  )

  return {
    file,
    bytes,
    format: detected.format,
    rarVersion: detected.rarVersion,
    engine: "libarchive",
    encoding,
    entries: decoded.entries,
    security: decoded.security,
    totalUnpackedBytes,
    hasEncryptedEntries: response.hasEncryptedEntries,
    supportsEncodingSwitch: decoded.entries.some((entry) => Boolean(entry.rawNameBytes)),
    passwordApplied: Boolean(options.password && options.password.length > 0),
    elapsedMs: Math.round(performance.now() - startedAt),
  }
}

export function switchSessionEncoding(
  session: LoadedArchiveSession,
  encoding: ArchiveNameEncoding,
): LoadedArchiveSession {
  if (!session.supportsEncodingSwitch) {
    return { ...session, encoding }
  }
  const { entries, security } = redecodeArchiveEntries(session.entries, encoding)
  return {
    ...session,
    encoding,
    entries,
    security,
  }
}

export async function extractSingleArchiveEntry(
  session: LoadedArchiveSession,
  entryId: number,
  options: { password?: string } = {},
  context: ArchiveTaskContext = {},
): Promise<ExtractedSingleFileResult> {
  if (context.signal?.aborted) throw new ArchiveExtractorError("cancelled")
  const entry = session.entries.find((item) => item.id === entryId)
  if (!entry) {
    throw new ArchiveExtractorError("extractionFailed", "Entry not found")
  }
  if (entry.skipped || entry.isDirectory) {
    throw new ArchiveExtractorError("extractionFailed", "Cannot extract directory or unsafe entry")
  }
  if (entry.blockedReason === "oversize") {
    throw new ArchiveExtractorError("singleFileTooLarge", formatByteSize(entry.size))
  }

  let data: Uint8Array<ArrayBuffer>

  if (entry.data) {
    data = entry.data
  } else if (
    session.engine === "js" &&
    session.format === "zip" &&
    !entry.encrypted &&
    entry.blockedReason !== "unsupportedMethod"
  ) {
    context.onProgress?.({ stage: "extracting", current: 0, total: 1 })
    data = await extractZipEntryBytesBounded(
      session.bytes,
      entry,
      ARCHIVE_EXTRACTOR_LIMITS.maxSingleFileBytes,
      context.signal,
    )
    context.onProgress?.({ stage: "extracting", current: 1, total: 1 })
  } else {
    // On-demand libarchive worker (for .7z / .rar / .tar.bz2 / encrypted or exotic ZIP)
    const targetPath = entry.libarchivePath ?? entry.rawPath
    const response = await runLibarchiveWorkerTask<
      Extract<ArchiveWorkerResponse, { type: "extract" }>
    >(
      {
        type: "extract",
        bytes: session.bytes,
        password: options.password,
        targetPaths: [targetPath],
        maxEntries: ARCHIVE_EXTRACTOR_LIMITS.maxEntries,
        maxSingleFileBytes: ARCHIVE_EXTRACTOR_LIMITS.maxSingleFileBytes,
        maxTotalExtractedBytes: ARCHIVE_EXTRACTOR_LIMITS.maxSingleFileBytes,
      },
      context,
    )
    const matched = response.files[0]
    if (!matched) {
      throw new ArchiveExtractorError("extractionFailed", entry.path)
    }
    data = matched.data
  }

  const mime = guessSafeOutputMime(entry.path, data)
  const file = new File([data], entry.name || "extracted-file", {
    type: mime,
    lastModified: entry.modifiedAt > 0 ? entry.modifiedAt : Date.now(),
  })
  return { entry, bytes: data, file }
}

export async function extractSelectedEntriesAsZip(
  session: LoadedArchiveSession,
  entryIds: readonly number[],
  options: {
    level?: ZipCompressionLevel
    password?: string
    outputFileName?: string
    maxTotalExtractedBytes?: number
  } = {},
  context: ArchiveTaskContext = {},
): Promise<ConvertToZipResult> {
  const startedAt = performance.now()
  if (context.signal?.aborted) throw new ArchiveExtractorError("cancelled")

  const maxTotalBudget = Math.min(
    options.maxTotalExtractedBytes ?? ARCHIVE_EXTRACTOR_LIMITS.maxTotalExtractedBytes,
    ARCHIVE_EXTRACTOR_LIMITS.maxTotalExtractedBytes,
  )

  const idSet = new Set(entryIds)
  const targets = session.entries.filter(
    (entry) =>
      idSet.has(entry.id) &&
      !entry.isDirectory &&
      !entry.skipped &&
      entry.blockedReason !== "oversize",
  )

  if (targets.length === 0) {
    throw new ArchiveExtractorError("noExtractableEntries")
  }

  const sources: RepackZipSource[] = []
  let cumulativeBytes = 0

  const needsLibarchiveBatch =
    session.engine === "libarchive" ||
    targets.some((entry) => entry.encrypted || entry.blockedReason === "unsupportedMethod")

  if (!needsLibarchiveBatch) {
    for (let i = 0; i < targets.length; i += 1) {
      if (context.signal?.aborted) throw new ArchiveExtractorError("cancelled")
      const entry = targets[i]
      context.onProgress?.({ stage: "extracting", current: i + 1, total: targets.length })
      const remainingBudget = maxTotalBudget - cumulativeBytes
      if (remainingBudget < 0) {
        throw new ArchiveExtractorError(
          "totalSizeLimitExceeded",
          formatByteSize(cumulativeBytes),
        )
      }
      const boundedByTotal = remainingBudget < ARCHIVE_EXTRACTOR_LIMITS.maxSingleFileBytes
      const entryMaxBytes = Math.min(
        ARCHIVE_EXTRACTOR_LIMITS.maxSingleFileBytes,
        remainingBudget,
      )
      const data = entry.data
        ? entry.data
        : await extractZipEntryBytesBounded(
            session.bytes,
            entry,
            entryMaxBytes,
            context.signal,
            boundedByTotal ? "totalSizeLimitExceeded" : "singleFileTooLarge",
          )
      cumulativeBytes += data.length
      if (cumulativeBytes > maxTotalBudget) {
        throw new ArchiveExtractorError(
          "totalSizeLimitExceeded",
          formatByteSize(cumulativeBytes),
        )
      }
      sources.push({
        path: entry.path,
        data,
        modifiedAt: entry.modifiedAt,
      })
    }
  } else {
    const targetPaths = targets.map((entry) => entry.libarchivePath ?? entry.rawPath)
    const entryByRawPath = new Map<string, ArchiveEntryRecord>()
    for (const entry of targets) {
      entryByRawPath.set(entry.libarchivePath ?? entry.rawPath, entry)
    }

    const response = await runLibarchiveWorkerTask<
      Extract<ArchiveWorkerResponse, { type: "extract" }>
    >(
      {
        type: "extract",
        bytes: session.bytes,
        password: options.password,
        targetPaths,
        maxEntries: ARCHIVE_EXTRACTOR_LIMITS.maxEntries,
        maxSingleFileBytes: ARCHIVE_EXTRACTOR_LIMITS.maxSingleFileBytes,
        maxTotalExtractedBytes: maxTotalBudget,
      },
      context,
    )

    for (const extracted of response.files) {
      const matched = entryByRawPath.get(extracted.libarchivePath)
      const outputPath = matched?.path || extracted.rawPath
      if (!outputPath) continue
      sources.push({
        path: outputPath,
        data: extracted.data,
        modifiedAt: extracted.modifiedAt,
      })
    }
  }

  if (sources.length === 0) {
    throw new ArchiveExtractorError("noExtractableEntries")
  }

  const repacked = await repackEntriesToUtf8Zip(sources, {
    level: options.level ?? 6,
    signal: context.signal,
    onProgress: (current, total) => {
      context.onProgress?.({ stage: "repacking", current, total })
    },
  })

  const outputName = options.outputFileName ?? buildConvertedZipFileName(session.file.name)
  const zipFile = new File([repacked.bytes], outputName, { type: "application/zip" })

  return {
    file: zipFile,
    bytes: repacked.bytes,
    fileCount: repacked.fileCount,
    sourceBytes: session.file.size,
    outputBytes: repacked.bytes.length,
    renamedDuplicates: repacked.renamedDuplicates,
    security: session.security,
    elapsedMs: Math.round(performance.now() - startedAt),
  }
}

export async function convertArchiveSessionToZip(
  session: LoadedArchiveSession,
  options: {
    level?: ZipCompressionLevel
    password?: string
    outputFileName?: string
  } = {},
  context: ArchiveTaskContext = {},
): Promise<ConvertToZipResult> {
  const extractableIds = session.entries
    .filter(
      (entry) =>
        !entry.isDirectory &&
        !entry.skipped &&
        entry.blockedReason !== "oversize" &&
        (!entry.encrypted || Boolean(options.password)),
    )
    .map((entry) => entry.id)

  if (extractableIds.length === 0) {
    if (session.hasEncryptedEntries && !options.password) {
      throw new ArchiveExtractorError("encrypted")
    }
    throw new ArchiveExtractorError("noExtractableEntries")
  }

  const trimmedOutput = options.outputFileName?.trim()
  const resolvedOutputName = trimmedOutput
    ? trimmedOutput.toLowerCase().endsWith(".zip")
      ? trimmedOutput
      : `${trimmedOutput}.zip`
    : buildConvertedZipFileName(session.file.name)

  return extractSelectedEntriesAsZip(
    session,
    extractableIds,
    {
      level: options.level ?? 6,
      password: options.password,
      outputFileName: resolvedOutputName,
    },
    context,
  )
}
