import { readFile } from "node:fs/promises"
import path from "node:path"
import { loadJq, JqError } from "jq-wasm"
import jsonata from "jsonata"
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  assertOutputBytesWithinLimit,
  assertSafeJsonPathExpression,
  buildJqCliFlags,
  evaluateJsonPathSafe,
  formatJsonInputText,
  formatStructuredValues,
  getRecipesFor,
  JSON_QUERY_LIMITS,
  JSON_QUERY_RECIPES,
  JSON_QUERY_SAMPLES,
  JSON_QUERY_WORKER_ERR_PREFIX,
  JsonQueryError,
  parseJsonOrNdjsonInput,
  resolveJsonQueryFeature,
  validateIncomingBlob,
  validateJsonQueryFile,
  type JsonQueryResult,
} from "./json-query-tools"
import { decodeJsonQueryWorkerError, executeJsonQuery } from "./json-query-client"
import { zhJsonQuery } from "./translations/zh-namespaces/jsonQuery"
import { enJsonQuery, enJsonQueryToolMeta } from "./translations/en-namespaces/jsonQuery"

function extractPlaceholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort()
}

describe("json-query translations parity (ZH / EN)", () => {
  it("has 100% matching keys and placeholder tokens between zhJsonQuery and enJsonQuery", () => {
    const zhKeys = Object.keys(zhJsonQuery).sort()
    const enKeys = Object.keys(enJsonQuery).sort()
    expect(enKeys).toEqual(zhKeys)

    for (const key of zhKeys) {
      const zhVal = zhJsonQuery[key as keyof typeof zhJsonQuery]
      const enVal = enJsonQuery[key as keyof typeof enJsonQuery]
      expect(zhVal.trim().length, `empty zh value for ${key}`).toBeGreaterThan(0)
      expect(enVal.trim().length, `empty en value for ${key}`).toBeGreaterThan(0)
      expect(
        extractPlaceholders(enVal),
        `placeholder mismatch for key "${key}"`,
      ).toEqual(extractPlaceholders(zhVal))
    }

    expect(enJsonQueryToolMeta.name.trim().length).toBeGreaterThan(0)
    expect(enJsonQueryToolMeta.description.trim().length).toBeGreaterThan(0)
  })

  it("ensures every curated recipe titleKey exists in both zhJsonQuery and enJsonQuery", () => {
    for (const recipe of JSON_QUERY_RECIPES) {
      expect(recipe.titleKey in zhJsonQuery, `missing zh key ${recipe.titleKey}`).toBe(true)
      expect(recipe.titleKey in enJsonQuery, `missing en key ${recipe.titleKey}`).toBe(true)
    }
  })
})

describe("json-query validation, parsing & formatting guards", () => {
  it("resolves ?feature= deep-link values accurately", () => {
    expect(resolveJsonQueryFeature("jq")).toBe("jq")
    expect(resolveJsonQueryFeature("JQ-WASM")).toBe("jq")
    expect(resolveJsonQueryFeature("jsonata")).toBe("jsonata")
    expect(resolveJsonQueryFeature("JSONPath")).toBe("jsonpath")
    expect(resolveJsonQueryFeature("path")).toBe("jsonpath")
    expect(resolveJsonQueryFeature("unknown")).toBeNull()
    expect(resolveJsonQueryFeature(undefined)).toBeNull()
  })

  it("rejects spoofed MIME types disguised with a .json extension", () => {
    const spoofedMimes = [
      "application/pdf",
      "image/png",
      "image/svg+xml",
      "text/html",
      "application/javascript",
      "application/zip",
    ]
    for (const mime of spoofedMimes) {
      expect(() =>
        validateJsonQueryFile({ name: "payload.json", size: 128, type: mime }),
      ).toThrowError(JsonQueryError)
      try {
        validateJsonQueryFile({ name: "payload.json", size: 128, type: mime })
      } catch (err) {
        expect((err as JsonQueryError).code).toBe("invalidFileType")
      }
    }

    // Valid files pass
    expect(() =>
      validateJsonQueryFile({ name: "pods.json", size: 256, type: "application/json" }),
    ).not.toThrow()
    expect(() =>
      validateJsonQueryFile({ name: "logs.ndjson", size: 256, type: "" }),
    ).not.toThrow()
    expect(() =>
      validateJsonQueryFile({ name: "logs.jsonl", size: 256, type: "application/octet-stream" }),
    ).not.toThrow()

    // Disallowed extension with empty MIME fails
    expect(() =>
      validateJsonQueryFile({ name: "archive.bin", size: 256, type: "" }),
    ).toThrowError(JsonQueryError)

    // Oversized & empty files fail
    expect(() =>
      validateJsonQueryFile({
        name: "huge.json",
        size: JSON_QUERY_LIMITS.maxInputBytes + 1,
        type: "application/json",
      }),
    ).toThrowError(JsonQueryError)
    expect(() =>
      validateJsonQueryFile({ name: "empty.json", size: 0, type: "application/json" }),
    ).toThrowError(JsonQueryError)
  })

  it("validates raw incoming Blobs strictly without forging .json", () => {
    const pdfBlob = new Blob(["%PDF-1.7"], { type: "application/pdf" })
    expect(() => validateIncomingBlob(pdfBlob)).toThrowError(JsonQueryError)

    const untypedBlob = new Blob(['{"ok":true}'])
    expect(() => validateIncomingBlob(untypedBlob)).toThrowError(JsonQueryError)

    const validJsonBlob = new Blob(['{"ok":true}'], { type: "application/json" })
    expect(() => validateIncomingBlob(validJsonBlob)).not.toThrow()

    const validTextBlob = new Blob(['{"ok":true}\n{"ok":false}'], { type: "text/plain" })
    expect(() => validateIncomingBlob(validTextBlob)).not.toThrow()
  })

  it("parses JSON and NDJSON inputs and formats pretty/compact outputs", () => {
    const ndjson = '{"id":1,"v":"a"}\n{"id":2,"v":"b"}\n'
    const parsed = parseJsonOrNdjsonInput(ndjson)
    expect(parsed.isNdjson).toBe(true)
    expect(parsed.itemCount).toBe(2)
    expect(parsed.data).toEqual([
      { id: 1, v: "a" },
      { id: 2, v: "b" },
    ])

    expect(formatJsonInputText('{"b":1,"a":2}', "compact")).toBe('{"b":1,"a":2}')
    expect(formatJsonInputText('{"b":1}', "pretty")).toBe('{\n  "b": 1\n}')
    expect(formatJsonInputText(ndjson, "compact")).toBe('{"id":1,"v":"a"}\n{"id":2,"v":"b"}')

    try {
      parseJsonOrNdjsonInput('{\n  "bad": ,\n}')
      expect.unreachable("should throw invalidJson")
    } catch (err) {
      expect(err).toBeInstanceOf(JsonQueryError)
      expect((err as JsonQueryError).code).toBe("invalidJson")
    }
  })

  it("enforces output size guard cleanly", () => {
    expect(assertOutputBytesWithinLimit("hello")).toBe(5)
    const oversized = "a".repeat(JSON_QUERY_LIMITS.maxOutputBytes + 16)
    try {
      assertOutputBytesWithinLimit(oversized)
      expect.unreachable("should throw outputTooLarge")
    } catch (err) {
      expect(err).toBeInstanceOf(JsonQueryError)
      expect((err as JsonQueryError).code).toBe("outputTooLarge")
    }
  })
})

describe("jsonpath-plus safe evaluation & arbitrary JS eval security redlines", () => {
  it("runs all curated jsonpath recipes across all 3 sample datasets with JSON Pointers", () => {
    const jpRecipes = JSON_QUERY_RECIPES.filter((r) => r.engine === "jsonpath")
    expect(jpRecipes.length).toBe(12)

    for (const recipe of jpRecipes) {
      const sample = JSON_QUERY_SAMPLES[recipe.sampleId]
      const res = evaluateJsonPathSafe(sample.content, recipe.expression, {
        includePointers: true,
      })
      expect(res.itemCount, `recipe ${recipe.id} should match items`).toBeGreaterThan(0)
      expect(res.pointers?.length).toBe(res.itemCount)
      expect(res.pointers?.[0]?.pointer.startsWith("/")).toBe(true)
    }
  })

  it("blocks ALL arbitrary JS execution & prototype escape vectors in JSONPath", () => {
    const canaryKey = "__json_query_security_canary__"
    const g = globalThis as Record<string, unknown>
    delete g[canaryKey]

    const sample = JSON_QUERY_SAMPLES["k8s-pods"].content
    const maliciousExpressions = [
      // Classic CVE-2024-21534 / CVE-2025-1302 payloads
      `$.items[?(@.constructor.constructor("globalThis.${canaryKey} = 1")())]`,
      `$.items[?(@["constructor"]["constructor"]("return 1")())]`,
      `$.items[?(this.constructor.constructor("return 1")())]`,
      `$.items[?(globalThis.${canaryKey} = true)]`,
      `$.items[?(window.alert(1))]`,
      `$.items[?(eval("1+1"))]`,
      `$.items[?(Function("return 1")())]`,
      `$.items[?(@.__proto__.polluted = 1)]`,
      // Dynamic script selector [(...)] & @(...)
      `$.items[(@.length - 1)]`,
      `$.items[(alert(1))]`,
      `$.items[@(globalThis.${canaryKey} = 1)]`,
      `$.items.@other()`,
      `$.items.@function()`,
      // Method calls & assignments inside filter
      `$.items[?(@.metadata.name.repeat(1000000))]`,
      `$.items[?(@.status.phase = "Hacked")]`,
      `$.items[?((@.a = 1, true))]`,
      `$.items[?((() => true)())]`,
    ]

    for (const expr of maliciousExpressions) {
      let caught: unknown = null
      try {
        evaluateJsonPathSafe(sample, expr)
      } catch (err) {
        caught = err
      }
      expect(caught, `malicious expression should be rejected: ${expr}`).toBeInstanceOf(
        JsonQueryError,
      )
      expect(
        (caught as JsonQueryError).code,
        `expected unsafeJsonPath for: ${expr}`,
      ).toBe("unsafeJsonPath")
    }

    // Prove no side-effect or prototype pollution occurred
    expect(g[canaryKey]).toBeUndefined()
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it("supports strictNoEval (eval: false) mode disabling all [?(...)] filter scripts", () => {
    const sample = JSON_QUERY_SAMPLES["k8s-pods"].content

    // Pure path selector works in strictNoEval mode
    const ok = evaluateJsonPathSafe(sample, "$.items[*].metadata.name", {
      strictNoEval: true,
    })
    expect(ok.itemCount).toBe(5)

    // Filter predicate is explicitly rejected when strictNoEval (eval: false) is enabled
    try {
      evaluateJsonPathSafe(sample, '$.items[?(@.status.phase != "Running")]', {
        strictNoEval: true,
      })
      expect.unreachable("should reject filter in strictNoEval mode")
    } catch (err) {
      expect(err).toBeInstanceOf(JsonQueryError)
      expect((err as JsonQueryError).code).toBe("unsafeJsonPath")
    }
  })

  it("allows string literals containing blocked words while blocking them in code", () => {
    const data = JSON.stringify({
      records: [
        { role: "constructor", id: 1 },
        { role: "viewer", id: 2 },
      ],
    })
    expect(() =>
      assertSafeJsonPathExpression('$.records[?(@.role == "constructor")].id'),
    ).not.toThrow()
    const res = evaluateJsonPathSafe(data, '$.records[?(@.role == "constructor")].id')
    expect(JSON.parse(res.formattedText)).toEqual([1])
  })
})

describe("real jsonata@2.3.3 evaluation & curated recipes", () => {
  it("evaluates all 12 curated jsonata recipes accurately across all 3 datasets", async () => {
    const jsonataRecipes = JSON_QUERY_RECIPES.filter((r) => r.engine === "jsonata")
    expect(jsonataRecipes.length).toBe(12)

    for (const recipe of jsonataRecipes) {
      const sample = JSON_QUERY_SAMPLES[recipe.sampleId]
      const parsed = JSON.parse(sample.content) as unknown
      const evaluated = await jsonata(recipe.expression).evaluate(parsed)
      expect(evaluated, `recipe ${recipe.id} should produce a result`).toBeDefined()
    }

    // Spot check cloud-billing team aggregation value
    const teamRecipe = getRecipesFor("jsonata", "cloud-billing")[0]!
    const res = await executeJsonQuery({
      engine: "jsonata",
      input: JSON_QUERY_SAMPLES["cloud-billing"].content,
      expression: teamRecipe.expression,
    })
    const parsedOut = JSON.parse(res.formattedText) as Record<
      string,
      { totalUsd: number; services: string[] }
    >
    expect(parsedOut.ai?.totalUsd).toBe(666.5)
    expect(parsedOut.payments?.totalUsd).toBe(468)
    expect(parsedOut.platform?.totalUsd).toBe(561.6)
  })
})

describe("real jq-wasm@3.0.0-jq-1.8.2 runtime verification", () => {
  it("loads public/jq/3.0.0-jq-1.8.2/jq.wasm and runs all 12 curated jq recipes, flags & JqError", async () => {
    const wasmPath = path.resolve("public", "jq", "3.0.0-jq-1.8.2", "jq.wasm")
    const wasmBinary = await readFile(wasmPath)
    const jq = await loadJq({ wasmBinary })

    expect(jq.version).toContain("1.8.2")

    // Verify all 12 built-in jq recipes
    const jqRecipes = JSON_QUERY_RECIPES.filter((r) => r.engine === "jq")
    expect(jqRecipes.length).toBe(12)

    for (const recipe of jqRecipes) {
      const sample = JSON_QUERY_SAMPLES[recipe.sampleId]
      const { cliFlags, usesRawMode } = buildJqCliFlags(recipe.jqFlags)
      if (usesRawMode) {
        const rawRes = jq.raw(sample.content, recipe.expression, cliFlags)
        expect(rawRes.exitCode, `recipe ${recipe.id} stderr: ${rawRes.stderr}`).toBe(0)
        expect(rawRes.stdout.length, `recipe ${recipe.id} stdout`).toBeGreaterThan(0)
      } else {
        const values = jq.json(sample.content, recipe.expression, cliFlags)
        expect(Array.isArray(values)).toBe(true)
        expect(values.length, `recipe ${recipe.id} values`).toBeGreaterThan(0)
      }
    }

    // Verify v3 jq.json() always returns T[] even on 0 results
    const emptyArr = jq.json('{"items":[]}', ".items[]")
    expect(emptyArr).toEqual([])

    // Verify -r, -c, -S, -s flags via jq.raw()
    const rawLines = jq.raw('{"names":["alice","bob"]}', ".names[]", ["-r"])
    expect(rawLines.exitCode).toBe(0)
    expect(rawLines.stdout).toBe("alice\nbob")

    const sortedCompact = jq.raw('{"z":1,"a":2}', ".", ["-c", "-S"])
    expect(sortedCompact.exitCode).toBe(0)
    expect(sortedCompact.stdout).toBe('{"a":2,"z":1}')

    const slurped = jq.json('{"v":1}\n{"v":2}\n{"v":3}', "map(.v) | add", ["-s"])
    expect(slurped).toEqual([6])

    // Verify formatStructuredValues helper on multi-value jq.json() output
    const multiFormatted = formatStructuredValues([1, 2, 3], { singleUnwrap: true })
    expect(multiFormatted.itemCount).toBe(3)
    expect(multiFormatted.rawText).toBe("1\n2\n3")

    // Verify JqError.stderr on invalid jq syntax
    let jqErr: unknown = null
    try {
      jq.json('{"a":1}', ".a | invalid_func(((")
    } catch (err) {
      jqErr = err
    }
    expect(jqErr).toBeInstanceOf(JqError)
    expect((jqErr as JqError).stderr.length).toBeGreaterThan(0)
    expect((jqErr as JqError).exitCode).not.toBe(0)
  })
})

describe("json-query-client Worker timeout & termination circuit breaker", () => {
  const OriginalWorker = globalThis.Worker

  afterEach(() => {
    if (OriginalWorker === undefined) {
      delete (globalThis as Record<string, unknown>).Worker
    } else {
      globalThis.Worker = OriginalWorker
    }
    vi.restoreAllMocks()
  })

  it("terminates worker immediately on hard timeout (infinite loop circuit breaker)", async () => {
    let terminated = false

    class HangingMockWorker {
      onmessage: ((event: MessageEvent) => void) | null = null
      onerror: ((event: ErrorEvent) => void) | null = null
      constructor() {
        queueMicrotask(() => {
          this.onmessage?.({ data: { ready: true } } as MessageEvent)
        })
      }
      postMessage() {
        // Simulates an infinite loop like jq `while(true; .)` that never replies
      }
      terminate() {
        terminated = true
      }
    }

    globalThis.Worker = HangingMockWorker as unknown as typeof Worker

    let caught: unknown = null
    try {
      await executeJsonQuery(
        { engine: "jq", input: '{"a":1}', expression: "while(true; .)" },
        { timeoutMs: 40 },
      )
    } catch (err) {
      caught = err
    }

    expect(terminated).toBe(true)
    expect(caught).toBeInstanceOf(JsonQueryError)
    expect((caught as JsonQueryError).code).toBe("timeout")
  })

  it("terminates worker immediately on user AbortSignal cancellation", async () => {
    let terminated = false

    class HangingMockWorker {
      onmessage: ((event: MessageEvent) => void) | null = null
      onerror: ((event: ErrorEvent) => void) | null = null
      constructor() {
        queueMicrotask(() => {
          this.onmessage?.({ data: { ready: true } } as MessageEvent)
        })
      }
      postMessage() {
        // Never finishes
      }
      terminate() {
        terminated = true
      }
    }

    globalThis.Worker = HangingMockWorker as unknown as typeof Worker

    const controller = new AbortController()
    const promise = executeJsonQuery(
      { engine: "jq", input: '{"a":1}', expression: "." },
      { signal: controller.signal, timeoutMs: 5_000 },
    )
    controller.abort()

    let caught: unknown = null
    try {
      await promise
    } catch (err) {
      caught = err
    }

    expect(terminated).toBe(true)
    expect(caught).toBeInstanceOf(JsonQueryError)
    expect((caught as JsonQueryError).code).toBe("cancelled")
  })

  it("decodes structured worker errors and returns worker results cleanly", async () => {
    const mockResult: JsonQueryResult = {
      engine: "jq",
      formattedText: '"ok"',
      rawText: '"ok"',
      isRawOutput: false,
      itemCount: 1,
      outputBytes: 4,
      elapsedMs: 3,
      engineVersion: "jq-1.8.2",
    }

    class SuccessMockWorker {
      onmessage: ((event: MessageEvent) => void) | null = null
      onerror: ((event: ErrorEvent) => void) | null = null
      constructor() {
        queueMicrotask(() => {
          this.onmessage?.({ data: { ready: true } } as MessageEvent)
        })
      }
      postMessage() {
        queueMicrotask(() => {
          this.onmessage?.({ data: { result: mockResult } } as MessageEvent)
        })
      }
      terminate() {}
    }

    globalThis.Worker = SuccessMockWorker as unknown as typeof Worker

    const res = await executeJsonQuery({
      engine: "jq",
      input: '{"ok":true}',
      expression: ".",
    })
    expect(res).toEqual(mockResult)

    const decoded = decodeJsonQueryWorkerError(
      new Error(
        JSON_QUERY_WORKER_ERR_PREFIX +
          JSON.stringify({ code: "syntaxError", detail: "jq: error: syntax error" }),
      ),
    )
    expect(decoded).toBeInstanceOf(JsonQueryError)
    expect(decoded.code).toBe("syntaxError")
    expect(decoded.detail).toBe("jq: error: syntax error")
  })
})
