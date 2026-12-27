import {
  decompressWoff1ToSfnt,
  detectSfntOutlineFormat,
  FONT_SUBSETTER_LIMITS,
  FontSubsetterError,
  HB_SUBSET_WASM_PATH,
  serializeFontWorkerError,
  validateFontBytes,
  WOFF2_CODEC_WASM_PATH,
  type FontContainerFormat,
  type FontOutlineFormat,
  type LayoutFeaturePolicy,
  type SubsetTargetFormat,
} from "../lib/font-subsetter-tools"
import {
  createHarfBuzzSubsetRuntime,
  createWoff2CodecRuntime,
  type HarfBuzzSubsetInstance,
  type Woff2CodecRuntime,
} from "../lib/font-subsetter-wasm"
import { serveWorkerTask } from "../lib/worker-task"

export type FontWorkerRequest =
  | {
      type: "decode-to-sfnt"
      bytes: Uint8Array
    }
  | {
      type: "subset"
      bytes: Uint8Array
      codepoints: number[]
      targetFormat: SubsetTargetFormat
      layoutFeatures: LayoutFeaturePolicy
      stripHinting: boolean
      retainGlyphNames: boolean
      woff2Quality: number
    }
  | {
      type: "convert"
      bytes: Uint8Array
      targetFormat: "woff2" | "sfnt"
      woff2Quality: number
      allowTransforms: boolean
    }

export type FontWorkerResponse =
  | {
      type: "decode-to-sfnt"
      sfntBytes: Uint8Array<ArrayBuffer>
      originalFormat: FontContainerFormat
      outlineFormat: FontOutlineFormat
    }
  | {
      type: "subset"
      outputBytes: Uint8Array<ArrayBuffer>
      outputFormat: SubsetTargetFormat
      outlineFormat: FontOutlineFormat
      sfntSubsetBytes: Uint8Array<ArrayBuffer>
    }
  | {
      type: "convert"
      outputBytes: Uint8Array<ArrayBuffer>
      outputFormat: SubsetTargetFormat
      outlineFormat: FontOutlineFormat
    }

let cachedHbRuntime: HarfBuzzSubsetInstance | null = null
let cachedWoff2Runtime: Woff2CodecRuntime | null = null

async function fetchWasmBytes(assetPath: string): Promise<ArrayBuffer> {
  const scope = self as unknown as { location: Location }
  const url = new URL(assetPath, scope.location.origin).href
  let response: Response
  try {
    response = await fetch(url)
  } catch (err) {
    throw new FontSubsetterError(
      "wasmLoadFailed",
      err instanceof Error ? err.message : `Failed to fetch ${assetPath}`,
    )
  }
  if (!response.ok) {
    throw new FontSubsetterError("wasmLoadFailed", `HTTP ${response.status} loading ${assetPath}`)
  }
  return response.arrayBuffer()
}

async function getHbRuntime(): Promise<HarfBuzzSubsetInstance> {
  if (cachedHbRuntime) return cachedHbRuntime
  const bytes = await fetchWasmBytes(HB_SUBSET_WASM_PATH)
  cachedHbRuntime = await createHarfBuzzSubsetRuntime(bytes)
  return cachedHbRuntime
}

async function getWoff2Runtime(): Promise<Woff2CodecRuntime> {
  if (cachedWoff2Runtime) return cachedWoff2Runtime
  const bytes = await fetchWasmBytes(WOFF2_CODEC_WASM_PATH)
  cachedWoff2Runtime = await createWoff2CodecRuntime(bytes, {
    maxInputBytes: FONT_SUBSETTER_LIMITS.maxInputBytes,
    maxOutputBytes: FONT_SUBSETTER_LIMITS.maxOutputBytes,
  })
  return cachedWoff2Runtime
}

async function ensureSfntBytes(
  rawBytes: Uint8Array,
  progress?: (value: number) => void,
): Promise<{
  sfntBytes: Uint8Array<ArrayBuffer>
  originalFormat: FontContainerFormat
  outlineFormat: FontOutlineFormat
}> {
  const format = validateFontBytes(rawBytes)
  let sfntBytes: Uint8Array<ArrayBuffer>

  if (format === "woff2") {
    progress?.(20)
    const codec = await getWoff2Runtime()
    sfntBytes = codec.decode(rawBytes)
  } else if (format === "woff") {
    progress?.(20)
    sfntBytes = decompressWoff1ToSfnt(rawBytes, FONT_SUBSETTER_LIMITS.maxDecompressedBytes)
  } else {
    const copy = new Uint8Array(new ArrayBuffer(rawBytes.byteLength))
    copy.set(rawBytes)
    sfntBytes = copy
  }

  if (sfntBytes.byteLength > FONT_SUBSETTER_LIMITS.maxDecompressedBytes) {
    throw new FontSubsetterError("outputTooLarge")
  }

  const outlineFormat = detectSfntOutlineFormat(sfntBytes)
  if (!outlineFormat) {
    throw new FontSubsetterError("corruptFont", "Decoded font lacks valid SFNT signature")
  }

  return { sfntBytes, originalFormat: format, outlineFormat }
}

serveWorkerTask<FontWorkerRequest, FontWorkerResponse>(
  async (request, progress) => {
    try {
      if (request.type === "decode-to-sfnt") {
        progress(10)
        const decoded = await ensureSfntBytes(request.bytes, progress)
        progress(100)
        return {
          type: "decode-to-sfnt",
          sfntBytes: decoded.sfntBytes,
          originalFormat: decoded.originalFormat,
          outlineFormat: decoded.outlineFormat,
        }
      }

      if (request.type === "subset") {
        progress(10)
        const { sfntBytes, outlineFormat } = await ensureSfntBytes(request.bytes, progress)

        const nativeSfntFormat: SubsetTargetFormat = outlineFormat === "cff" ? "otf" : "ttf"
        if (request.targetFormat !== "woff2" && request.targetFormat !== nativeSfntFormat) {
          throw new FontSubsetterError(
            "incompatibleOutlineFormat",
            `${outlineFormat} -> ${request.targetFormat}`,
          )
        }

        progress(40)
        const hb = await getHbRuntime()
        progress(55)
        const sfntSubsetBytes = hb.subset(sfntBytes, {
          codepoints: request.codepoints,
          layoutFeatures: request.layoutFeatures,
          stripHinting: request.stripHinting,
          retainGlyphNames: request.retainGlyphNames,
          maxInputBytes: FONT_SUBSETTER_LIMITS.maxInputBytes,
          maxOutputBytes: FONT_SUBSETTER_LIMITS.maxOutputBytes,
        })

        let outputBytes: Uint8Array<ArrayBuffer>
        let outputFormat: SubsetTargetFormat

        if (request.targetFormat === "woff2") {
          progress(78)
          const codec = await getWoff2Runtime()
          outputBytes = codec.encode(sfntSubsetBytes, {
            quality: request.woff2Quality,
            allowTransforms: true,
          })
          outputFormat = "woff2"
        } else {
          const copy = new Uint8Array(new ArrayBuffer(sfntSubsetBytes.byteLength))
          copy.set(sfntSubsetBytes)
          outputBytes = copy
          outputFormat = nativeSfntFormat
        }

        progress(100)
        return {
          type: "subset",
          outputBytes,
          outputFormat,
          outlineFormat,
          sfntSubsetBytes,
        }
      }

      // convert
      progress(10)
      const { sfntBytes, outlineFormat } = await ensureSfntBytes(request.bytes, progress)
      const nativeSfntFormat: SubsetTargetFormat = outlineFormat === "cff" ? "otf" : "ttf"

      if (request.targetFormat === "woff2") {
        progress(50)
        const codec = await getWoff2Runtime()
        const outputBytes = codec.encode(sfntBytes, {
          quality: request.woff2Quality,
          allowTransforms: request.allowTransforms,
        })
        progress(100)
        return {
          type: "convert",
          outputBytes,
          outputFormat: "woff2",
          outlineFormat,
        }
      }

      progress(100)
      return {
        type: "convert",
        outputBytes: sfntBytes,
        outputFormat: nativeSfntFormat,
        outlineFormat,
      }
    } catch (error) {
      if (error instanceof FontSubsetterError) {
        throw new Error(serializeFontWorkerError(error.code, error.detail))
      }
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(serializeFontWorkerError("subsetFailed", message))
    }
  },
  {
    transfer(result) {
      if (result.type === "decode-to-sfnt") {
        return [result.sfntBytes.buffer]
      }
      if (result.type === "subset") {
        if (result.outputBytes.buffer === result.sfntSubsetBytes.buffer) {
          return [result.outputBytes.buffer]
        }
        return [result.outputBytes.buffer, result.sfntSubsetBytes.buffer]
      }
      return [result.outputBytes.buffer]
    },
  },
)
