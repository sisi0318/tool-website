import {
  FONT_SUBSETTER_LIMITS,
  FontSubsetterError,
  formatByteSize,
  type LayoutFeaturePolicy,
} from "./font-subsetter-tools"

// HarfBuzz subset constants (from harfbuzz/src/hb-subset.h)
const HB_MEMORY_MODE_WRITABLE = 2
const HB_SUBSET_SETS_LAYOUT_FEATURE_TAG = 6
const HB_SUBSET_FLAGS_NO_HINTING = 0x00000001
const HB_SUBSET_FLAGS_NOTDEF_OUTLINE = 0x00000040
const HB_SUBSET_FLAGS_GLYPH_NAMES = 0x00000080

interface HarfBuzzSubsetExports {
  memory: WebAssembly.Memory
  _initialize: () => void
  malloc: (size: number) => number
  free: (ptr: number) => void
  hb_blob_create: (
    data: number,
    length: number,
    mode: number,
    userData: number,
    destroy: number,
  ) => number
  hb_blob_destroy: (blob: number) => void
  hb_blob_get_length: (blob: number) => number
  hb_blob_get_data: (blob: number, lengthOutPtr: number) => number
  hb_face_create: (blob: number, index: number) => number
  hb_face_destroy: (face: number) => void
  hb_face_reference_blob: (face: number) => number
  hb_set_clear: (set: number) => void
  hb_set_add: (set: number, codepoint: number) => void
  hb_set_invert: (set: number) => void
  hb_subset_input_create_or_fail: () => number
  hb_subset_input_destroy: (input: number) => void
  hb_subset_input_unicode_set: (input: number) => number
  hb_subset_input_set: (input: number, setType: number) => number
  hb_subset_input_set_flags: (input: number, flags: number) => void
  hb_subset_or_fail: (face: number, input: number) => number
}

export interface HarfBuzzSubsetOptions {
  codepoints: readonly number[]
  layoutFeatures: LayoutFeaturePolicy
  stripHinting: boolean
  retainGlyphNames?: boolean
  maxInputBytes?: number
  maxOutputBytes?: number
}

export interface HarfBuzzSubsetInstance {
  subset: (sfntBytes: Uint8Array, options: HarfBuzzSubsetOptions) => Uint8Array<ArrayBuffer>
}

export async function createHarfBuzzSubsetRuntime(
  wasmBytes: ArrayBuffer | Uint8Array,
): Promise<HarfBuzzSubsetInstance> {
  const source =
    wasmBytes instanceof Uint8Array
      ? new Uint8Array(wasmBytes.buffer, wasmBytes.byteOffset, wasmBytes.byteLength).slice()
      : wasmBytes.slice(0)

  let exports: HarfBuzzSubsetExports
  try {
    const compiled = await WebAssembly.compile(source)
    const instantiated = await WebAssembly.instantiate(compiled, {})
    exports = instantiated.exports as unknown as HarfBuzzSubsetExports
    if (typeof exports._initialize === "function") {
      exports._initialize()
    }
  } catch (err) {
    throw new FontSubsetterError(
      "wasmLoadFailed",
      err instanceof Error ? err.message : "Failed to initialize hb-subset.wasm",
    )
  }

  return {
    subset(sfntBytes: Uint8Array, options: HarfBuzzSubsetOptions): Uint8Array<ArrayBuffer> {
      const maxIn = options.maxInputBytes ?? FONT_SUBSETTER_LIMITS.maxInputBytes
      const maxOut = options.maxOutputBytes ?? FONT_SUBSETTER_LIMITS.maxOutputBytes

      if (sfntBytes.byteLength <= 0) {
        throw new FontSubsetterError("fileEmpty")
      }
      if (sfntBytes.byteLength > maxIn) {
        throw new FontSubsetterError("fileTooLarge", formatByteSize(sfntBytes.byteLength))
      }
      if (options.codepoints.length === 0) {
        throw new FontSubsetterError("emptySelection")
      }

      let fontPtr = 0
      let inputBlob = 0
      let sourceFace = 0
      let subsetInput = 0
      let subsetFace = 0
      let resultBlob = 0

      try {
        fontPtr = exports.malloc(sfntBytes.byteLength)
        if (!fontPtr) {
          throw new FontSubsetterError("subsetFailed", "WASM memory allocation failed")
        }
        // Re-acquire memory view after malloc in case linear memory grew
        new Uint8Array(exports.memory.buffer, fontPtr, sfntBytes.byteLength).set(sfntBytes)

        inputBlob = exports.hb_blob_create(
          fontPtr,
          sfntBytes.byteLength,
          HB_MEMORY_MODE_WRITABLE,
          0,
          0,
        )
        if (!inputBlob) {
          throw new FontSubsetterError("subsetFailed", "hb_blob_create failed")
        }

        sourceFace = exports.hb_face_create(inputBlob, 0)
        exports.hb_blob_destroy(inputBlob)
        inputBlob = 0
        if (!sourceFace) {
          throw new FontSubsetterError("corruptFont", "hb_face_create failed")
        }

        subsetInput = exports.hb_subset_input_create_or_fail()
        if (!subsetInput) {
          throw new FontSubsetterError("subsetFailed", "hb_subset_input_create_or_fail failed")
        }

        const unicodeSet = exports.hb_subset_input_unicode_set(subsetInput)
        for (const cp of options.codepoints) {
          if (Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff) {
            exports.hb_set_add(unicodeSet, cp)
          }
        }

        const layoutFeatureSet = exports.hb_subset_input_set(
          subsetInput,
          HB_SUBSET_SETS_LAYOUT_FEATURE_TAG,
        )
        if (options.layoutFeatures === "all") {
          exports.hb_set_clear(layoutFeatureSet)
          exports.hb_set_invert(layoutFeatureSet)
        } else if (options.layoutFeatures === "none") {
          exports.hb_set_clear(layoutFeatureSet)
        }

        let flags = HB_SUBSET_FLAGS_NOTDEF_OUTLINE
        if (options.stripHinting) {
          flags |= HB_SUBSET_FLAGS_NO_HINTING
        }
        if (options.retainGlyphNames) {
          flags |= HB_SUBSET_FLAGS_GLYPH_NAMES
        }
        exports.hb_subset_input_set_flags(subsetInput, flags)

        subsetFace = exports.hb_subset_or_fail(sourceFace, subsetInput)
        if (!subsetFace) {
          throw new FontSubsetterError("subsetFailed", "hb_subset_or_fail returned null")
        }

        resultBlob = exports.hb_face_reference_blob(subsetFace)
        if (!resultBlob) {
          throw new FontSubsetterError("subsetFailed", "hb_face_reference_blob returned null")
        }

        const outLen = exports.hb_blob_get_length(resultBlob)
        if (outLen <= 0) {
          throw new FontSubsetterError("subsetFailed", "Subset output is empty")
        }
        if (outLen > maxOut) {
          throw new FontSubsetterError("outputTooLarge", formatByteSize(outLen))
        }

        const outPtr = exports.hb_blob_get_data(resultBlob, 0)
        if (!outPtr) {
          throw new FontSubsetterError("subsetFailed", "hb_blob_get_data returned null")
        }

        // Copy out of WASM linear memory BEFORE destroying handles in finally
        const view = new Uint8Array(exports.memory.buffer, outPtr, outLen)
        const copied = new Uint8Array(new ArrayBuffer(outLen))
        copied.set(view)
        return copied
      } catch (err) {
        if (err instanceof FontSubsetterError) throw err
        throw new FontSubsetterError(
          "subsetFailed",
          err instanceof Error ? err.message : "HarfBuzz WASM execution failed",
        )
      } finally {
        if (resultBlob) exports.hb_blob_destroy(resultBlob)
        if (subsetFace) exports.hb_face_destroy(subsetFace)
        if (subsetInput) exports.hb_subset_input_destroy(subsetInput)
        if (sourceFace) exports.hb_face_destroy(sourceFace)
        if (inputBlob) exports.hb_blob_destroy(inputBlob)
        if (fontPtr) exports.free(fontPtr)
      }
    },
  }
}

// ============================================================================
// Standalone Google WOFF2 WASM Codec (woff2-codec@0.3.2 codec.wasm)
// ============================================================================

interface Woff2CodecExports {
  memory: WebAssembly.Memory
  _initialize: () => void
  malloc: (size: number) => number
  free: (ptr: number) => void
  codec_run: (
    inputPtr: number,
    inputLen: number,
    operation: number,
    maxOutputBytes: number,
    quality: number,
    allowTransforms: number,
    metadataPtr: number,
    metadataLen: number,
    privatePtr: number,
    privateLen: number,
    engine: number,
    iterations: number,
  ) => number
  codec_status: () => number
  codec_size: () => number
  codec_release: () => void
}

export interface Woff2EncodeOptions {
  quality?: number
  allowTransforms?: boolean
}

export interface Woff2CodecRuntime {
  encode: (sfntBytes: Uint8Array, options?: Woff2EncodeOptions) => Uint8Array<ArrayBuffer>
  decode: (woff2Bytes: Uint8Array) => Uint8Array<ArrayBuffer>
  dispose: () => void
}

export async function createWoff2CodecRuntime(
  wasmBytes: ArrayBuffer | Uint8Array,
  limits: { maxInputBytes?: number; maxOutputBytes?: number } = {},
): Promise<Woff2CodecRuntime> {
  const maxInputBytes = limits.maxInputBytes ?? FONT_SUBSETTER_LIMITS.maxInputBytes
  const maxOutputBytes = limits.maxOutputBytes ?? FONT_SUBSETTER_LIMITS.maxOutputBytes

  const source =
    wasmBytes instanceof Uint8Array
      ? new Uint8Array(wasmBytes.buffer, wasmBytes.byteOffset, wasmBytes.byteLength).slice()
      : wasmBytes.slice(0)

  let native: Woff2CodecExports | null = null
  try {
    const compiled = await WebAssembly.compile(source)
    const instantiated = await WebAssembly.instantiate(compiled, {
      wasi_snapshot_preview1: {
        proc_exit: (code: number) => {
          throw new Error(`WOFF2 WASM exited (${code})`)
        },
        fd_write: () => 0,
        fd_close: () => 0,
        fd_seek: () => 0,
        environ_sizes_get: () => 0,
        environ_get: () => 0,
      },
      env: {
        emscripten_notify_memory_growth: () => {},
      },
    })
    native = instantiated.exports as unknown as Woff2CodecExports
    native._initialize()
  } catch (err) {
    throw new FontSubsetterError(
      "wasmLoadFailed",
      err instanceof Error ? err.message : "Failed to initialize woff2-codec.wasm",
    )
  }

  const runOperation = (
    input: Uint8Array,
    operation: 1 | 2,
    quality = 11,
    allowTransforms = 1,
  ): Uint8Array<ArrayBuffer> => {
    if (!native) {
      throw new FontSubsetterError("wasmLoadFailed", "WOFF2 codec has been disposed")
    }
    if (input.byteLength <= 0) {
      throw new FontSubsetterError("fileEmpty")
    }
    if (input.byteLength > maxInputBytes) {
      throw new FontSubsetterError("fileTooLarge", formatByteSize(input.byteLength))
    }

    const n = native
    let inputPtr = 0
    try {
      inputPtr = n.malloc(input.byteLength + 4)
      if (!inputPtr) {
        throw new FontSubsetterError("outputTooLarge", "WOFF2 WASM memory allocation failed")
      }
      const heap = new Uint8Array(n.memory.buffer)
      heap.set(input, inputPtr)
      heap.fill(0, inputPtr + input.byteLength, inputPtr + input.byteLength + 4)

      const outPtr = n.codec_run(
        inputPtr,
        input.byteLength,
        operation,
        maxOutputBytes,
        quality,
        allowTransforms,
        0,
        0,
        0,
        0,
        0,
        15,
      )
      const status = n.codec_status() & 255
      const outLen = n.codec_size()

      if (status !== 0) {
        if (status === 1 || status === 128) {
          throw new FontSubsetterError("outputTooLarge", `WOFF2 limit exceeded (status ${status})`)
        }
        throw new FontSubsetterError(
          operation === 1 ? "convertFailed" : "corruptFont",
          `WOFF2 codec rejected input (status ${status})`,
        )
      }
      if (outLen <= 0) {
        throw new FontSubsetterError("convertFailed", "WOFF2 codec produced empty output")
      }
      if (outLen > maxOutputBytes) {
        throw new FontSubsetterError("outputTooLarge", formatByteSize(outLen))
      }

      const copied = new Uint8Array(new ArrayBuffer(outLen))
      copied.set(new Uint8Array(n.memory.buffer, outPtr, outLen))
      return copied
    } catch (err) {
      if (err instanceof FontSubsetterError) throw err
      native = null
      throw new FontSubsetterError(
        "convertFailed",
        err instanceof Error ? err.message : "WOFF2 WASM execution failed",
      )
    } finally {
      if (native === n) {
        n.codec_release()
        if (inputPtr) n.free(inputPtr)
      }
    }
  }

  return {
    encode(sfntBytes: Uint8Array, options: Woff2EncodeOptions = {}): Uint8Array<ArrayBuffer> {
      const quality = Math.max(0, Math.min(11, Math.round(options.quality ?? 11)))
      const allowTransforms = options.allowTransforms === false ? 0 : 1
      return runOperation(sfntBytes, 1, quality, allowTransforms)
    },
    decode(woff2Bytes: Uint8Array): Uint8Array<ArrayBuffer> {
      return runOperation(woff2Bytes, 2, 0, 0)
    },
    dispose() {
      native = null
    },
  }
}
