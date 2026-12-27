import {
  ARCHIVE_EXTRACTOR_LIMITS,
  ArchiveExtractorError,
  formatByteSize,
  LIBARCHIVE_RUNTIME_PATH,
  LIBARCHIVE_WASM_PATH,
  type ArchiveExtractorErrorCode,
  type ArchiveRawEntryType,
} from "../lib/archive-extractor-tools"
import { serveWorkerTask } from "../lib/worker-task"

export interface LibarchiveListedEntry {
  rawPath: string
  rawNameBytes: Uint8Array<ArrayBuffer>
  type: ArchiveRawEntryType
  size: number
  modifiedAt: number
  encrypted: boolean
  libarchivePath: string
}

export interface LibarchiveExtractedFile {
  libarchivePath: string
  rawPath: string
  rawNameBytes: Uint8Array<ArrayBuffer>
  size: number
  modifiedAt: number
  data: Uint8Array<ArrayBuffer>
}

export type ArchiveWorkerRequest =
  | {
      type: "list"
      bytes: Uint8Array
      password?: string
      maxEntries: number
    }
  | {
      type: "extract"
      bytes: Uint8Array
      password?: string
      targetPaths?: string[]
      maxEntries: number
      maxSingleFileBytes: number
      maxTotalExtractedBytes: number
    }

export type ArchiveWorkerResponse =
  | {
      type: "list"
      entries: LibarchiveListedEntry[]
      hasEncryptedEntries: boolean
    }
  | {
      type: "extract"
      files: LibarchiveExtractedFile[]
      totalExtractedBytes: number
    }

interface LibarchiveWasmModule {
  HEAPU8: Uint8Array
  _malloc: (size: number) => number
  _free: (ptr: number) => void
  cwrap: <T extends (...args: never[]) => unknown>(
    ident: string,
    returnType: string | null,
    argTypes: string[],
  ) => T
}

type LibarchiveFactory = (options: {
  locateFile: (path: string) => string
  print: () => void
  printErr: () => void
}) => Promise<LibarchiveWasmModule>

interface ReadOnlyBindings {
  openArchive: (ptr: number, length: number, passphrase: string | null, locale: string) => number
  getNextEntry: (archivePtr: number) => number
  getFileData: (archivePtr: number, size: number) => number
  skipEntry: (archivePtr: number) => number
  closeArchive: (archivePtr: number) => void
  getEntrySize: (entryPtr: number) => number
  getEntryNamePtr: (entryPtr: number) => number
  getEntryNameUtf8: (entryPtr: number) => string
  getEntryType: (entryPtr: number) => number
  getEntryMtimeNsec: (entryPtr: number) => number
  entryIsEncrypted: (entryPtr: number) => number
  hasEncryptedEntries: (archivePtr: number) => number
  getError: (archivePtr: number) => string
}

const AE_IFREG = 0o100000 // 32768
const AE_IFDIR = 0o040000 // 16384
const AE_IFLNK = 0o120000 // 40960
const AE_IFCHR = 0o020000 // 8192
const AE_IFBLK = 0o060000 // 24576
const AE_IFIFO = 0o010000 // 4096
const AE_IFSOCK = 0o140000 // 49152

let cachedModule: LibarchiveWasmModule | null = null
let cachedBindings: ReadOnlyBindings | null = null

function serializeWorkerError(code: ArchiveExtractorErrorCode, detail = ""): string {
  return JSON.stringify({ __archiveWorkerError: true, code, detail })
}

function classifyLibarchiveErrorMessage(message: string, hasPassword: boolean): ArchiveExtractorErrorCode {
  const lower = message.toLowerCase()
  if (
    lower.includes("passphrase") ||
    lower.includes("password") ||
    lower.includes("encrypted") ||
    lower.includes("incorrect") ||
    lower.includes("wrong key")
  ) {
    return hasPassword ? "invalidPassword" : "encrypted"
  }
  if (lower.includes("unrecognized archive format") || lower.includes("unsupported")) {
    return "unsupportedFormat"
  }
  return "corruptArchive"
}

function mapFileType(fileType: number): ArchiveRawEntryType {
  if (fileType === AE_IFREG) return "file"
  if (fileType === AE_IFDIR) return "directory"
  if (fileType === AE_IFLNK) return "symlink"
  if (
    fileType === AE_IFCHR ||
    fileType === AE_IFBLK ||
    fileType === AE_IFIFO ||
    fileType === AE_IFSOCK
  ) {
    return "device"
  }
  return "other"
}

function readCStringBytes(heap: Uint8Array, ptr: number, maxLen = 4096): Uint8Array<ArrayBuffer> {
  if (ptr <= 0) return new Uint8Array(0)
  let end = ptr
  const limit = Math.min(heap.length, ptr + maxLen)
  while (end < limit && heap[end] !== 0) end += 1
  return new Uint8Array(heap.slice(ptr, end))
}

async function getReadOnlyRuntime(): Promise<{
  mod: LibarchiveWasmModule
  api: ReadOnlyBindings
}> {
  if (cachedModule && cachedBindings) {
    return { mod: cachedModule, api: cachedBindings }
  }
  const scope = self as unknown as { location: Location }
  const moduleUrl = new URL(LIBARCHIVE_RUNTIME_PATH, scope.location.origin).href
  const wasmUrl = new URL(LIBARCHIVE_WASM_PATH, scope.location.origin).href

  let factory: LibarchiveFactory
  try {
    const loaded = (await import(/* webpackIgnore: true */ moduleUrl)) as {
      default?: LibarchiveFactory
    }
    if (typeof loaded.default !== "function") {
      throw new Error("Invalid libarchive browser module export")
    }
    factory = loaded.default
  } catch (error) {
    throw new Error(
      serializeWorkerError(
        "workerLoadFailed",
        error instanceof Error ? error.message : String(error),
      ),
    )
  }

  let mod: LibarchiveWasmModule
  try {
    mod = await factory({
      locateFile: () => wasmUrl,
      // Suppress Emscripten stdout/stderr so passwords and archive paths never leak to console.
      print: () => undefined,
      printErr: () => undefined,
    })
  } catch (error) {
    throw new Error(
      serializeWorkerError(
        "workerLoadFailed",
        error instanceof Error ? error.message : String(error),
      ),
    )
  }

  // Strictly bind READ-ONLY functions (no archive write functions exposed).
  const api: ReadOnlyBindings = {
    openArchive: mod.cwrap("archive_open", "number", ["number", "number", "string", "string"]),
    getNextEntry: mod.cwrap("get_next_entry", "number", ["number"]),
    getFileData: mod.cwrap("get_filedata", "number", ["number", "number"]),
    skipEntry: mod.cwrap("archive_read_data_skip", "number", ["number"]),
    closeArchive: mod.cwrap("archive_close", null, ["number"]),
    getEntrySize: mod.cwrap("archive_entry_size", "number", ["number"]),
    getEntryNamePtr: mod.cwrap("archive_entry_pathname", "number", ["number"]),
    getEntryNameUtf8: mod.cwrap("archive_entry_pathname_utf8", "string", ["number"]),
    getEntryType: mod.cwrap("archive_entry_filetype", "number", ["number"]),
    getEntryMtimeNsec: mod.cwrap("archive_entry_mtime_nsec", "number", ["number"]),
    entryIsEncrypted: mod.cwrap("archive_entry_is_encrypted", "number", ["number"]),
    hasEncryptedEntries: mod.cwrap("archive_read_has_encrypted_entries", "number", ["number"]),
    getError: mod.cwrap("archive_error_string", "string", ["number"]),
  }

  cachedModule = mod
  cachedBindings = api
  return { mod, api }
}

function readEntryNameInfo(
  mod: LibarchiveWasmModule,
  api: ReadOnlyBindings,
  entryPtr: number,
): { rawPath: string; rawNameBytes: Uint8Array<ArrayBuffer> } {
  const ptr = api.getEntryNamePtr(entryPtr)
  const rawNameBytes = readCStringBytes(mod.HEAPU8, ptr)
  let rawPath = ""
  try {
    rawPath = api.getEntryNameUtf8(entryPtr) || ""
  } catch {
    rawPath = ""
  }
  if (!rawPath && rawNameBytes.length > 0) {
    rawPath = new TextDecoder("utf-8", { fatal: false }).decode(rawNameBytes)
  }
  return { rawPath, rawNameBytes }
}

async function handleRequest(
  request: ArchiveWorkerRequest,
  reportProgress: (value: number) => void,
): Promise<ArchiveWorkerResponse> {
  if (request.bytes.length > ARCHIVE_EXTRACTOR_LIMITS.maxInputBytes) {
    throw new Error(serializeWorkerError("fileTooLarge", formatByteSize(request.bytes.length)))
  }

  const { mod, api } = await getReadOnlyRuntime()
  const passphrase = request.password && request.password.length > 0 ? request.password : null

  const filePtr = mod._malloc(request.bytes.length)
  if (!filePtr) {
    throw new Error(serializeWorkerError("totalSizeLimitExceeded", "WASM allocation failed"))
  }

  let archivePtr = 0
  try {
    mod.HEAPU8.set(request.bytes, filePtr)
    archivePtr = api.openArchive(filePtr, request.bytes.length, passphrase, "en_US.UTF-8")
    if (!archivePtr) {
      throw new Error(serializeWorkerError("corruptArchive", "Unable to open archive"))
    }

    if (request.type === "list") {
      const entries: LibarchiveListedEntry[] = []
      let hasEncrypted = false
      let entryPtr = 0

      while ((entryPtr = api.getNextEntry(archivePtr)) !== 0) {
        if (entries.length >= request.maxEntries) {
          throw new Error(
            serializeWorkerError("entryLimitExceeded", String(request.maxEntries)),
          )
        }
        const { rawPath, rawNameBytes } = readEntryNameInfo(mod, api, entryPtr)
        const type = mapFileType(api.getEntryType(entryPtr))
        const size = Math.max(0, api.getEntrySize(entryPtr))
        const mtimeNsec = api.getEntryMtimeNsec(entryPtr)
        const modifiedAt =
          Number.isFinite(mtimeNsec) && mtimeNsec > 0 ? Math.floor(mtimeNsec / 1_000_000) : 0
        const encrypted = api.entryIsEncrypted(entryPtr) > 0
        if (encrypted) hasEncrypted = true

        entries.push({
          rawPath,
          rawNameBytes,
          type,
          size,
          modifiedAt,
          encrypted,
          libarchivePath: rawPath,
        })
        api.skipEntry(archivePtr)

        if (entries.length % 100 === 0) {
          reportProgress(entries.length)
        }
      }

      const encStatus = api.hasEncryptedEntries(archivePtr)
      if (encStatus > 0) hasEncrypted = true

      const errMsg = api.getError(archivePtr) || ""
      if (entries.length === 0 && errMsg) {
        const code = classifyLibarchiveErrorMessage(errMsg, passphrase !== null)
        throw new Error(serializeWorkerError(code, errMsg))
      }

      return {
        type: "list",
        entries,
        hasEncryptedEntries: hasEncrypted,
      }
    }

    // Extract mode (bounded by maxEntries, maxSingleFileBytes, maxTotalExtractedBytes)
    const targetSet =
      request.targetPaths && request.targetPaths.length > 0
        ? new Set(request.targetPaths)
        : null
    const files: LibarchiveExtractedFile[] = []
    let seenEntries = 0
    let totalExtractedBytes = 0
    let entryPtr = 0

    while ((entryPtr = api.getNextEntry(archivePtr)) !== 0) {
      seenEntries += 1
      if (seenEntries > request.maxEntries) {
        throw new Error(
          serializeWorkerError("entryLimitExceeded", String(request.maxEntries)),
        )
      }

      const { rawPath, rawNameBytes } = readEntryNameInfo(mod, api, entryPtr)
      const type = mapFileType(api.getEntryType(entryPtr))
      const size = Math.max(0, api.getEntrySize(entryPtr))
      const mtimeNsec = api.getEntryMtimeNsec(entryPtr)
      const modifiedAt =
        Number.isFinite(mtimeNsec) && mtimeNsec > 0 ? Math.floor(mtimeNsec / 1_000_000) : 0

      if (type !== "file" || (targetSet && !targetSet.has(rawPath))) {
        api.skipEntry(archivePtr)
        continue
      }

      if (size > request.maxSingleFileBytes) {
        throw new Error(
          serializeWorkerError("singleFileTooLarge", formatByteSize(size)),
        )
      }
      if (totalExtractedBytes + size > request.maxTotalExtractedBytes) {
        throw new Error(
          serializeWorkerError(
            "totalSizeLimitExceeded",
            formatByteSize(totalExtractedBytes + size),
          ),
        )
      }

      let data: Uint8Array<ArrayBuffer>
      if (size === 0) {
        api.skipEntry(archivePtr)
        data = new Uint8Array(0)
      } else {
        const dataPtr = api.getFileData(archivePtr, size)
        if (dataPtr < 0) {
          const errMsg = api.getError(archivePtr) || "Failed to read entry data"
          const code = classifyLibarchiveErrorMessage(errMsg, passphrase !== null)
          throw new Error(serializeWorkerError(code, errMsg))
        }
        try {
          data = new Uint8Array(mod.HEAPU8.slice(dataPtr, dataPtr + size))
        } finally {
          mod._free(dataPtr)
        }
      }

      totalExtractedBytes += data.length
      files.push({
        libarchivePath: rawPath,
        rawPath,
        rawNameBytes,
        size: data.length,
        modifiedAt,
        data,
      })

      reportProgress(files.length)
      if (targetSet && files.length >= targetSet.size) {
        break
      }
    }

    if (files.length === 0) {
      const errMsg = api.getError(archivePtr) || ""
      if (errMsg) {
        const code = classifyLibarchiveErrorMessage(errMsg, passphrase !== null)
        throw new Error(serializeWorkerError(code, errMsg))
      }
    }

    return {
      type: "extract",
      files,
      totalExtractedBytes,
    }
  } catch (error) {
    if (error instanceof ArchiveExtractorError) {
      throw new Error(serializeWorkerError(error.code, error.detail))
    }
    throw error
  } finally {
    if (archivePtr) {
      try {
        api.closeArchive(archivePtr)
      } catch {
        // Ignore cleanup errors on already-failed handles
      }
    }
    mod._free(filePtr)
  }
}

serveWorkerTask<ArchiveWorkerRequest, ArchiveWorkerResponse>(handleRequest, {
  transfer: (response) => {
    if (response.type === "list") {
      return response.entries.map((entry) => entry.rawNameBytes.buffer)
    }
    return response.files.flatMap((file) => [file.data.buffer, file.rawNameBytes.buffer])
  },
})
