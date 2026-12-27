import type { Jq, JqError, JqLoadOptions } from "jq-wasm"
import jsonata from "jsonata"
import {
  assertOutputBytesWithinLimit,
  buildJqCliFlags,
  DEFAULT_JQ_FLAGS,
  evaluateJsonPathSafe,
  formatJsonataOutput,
  formatStructuredValues,
  JSON_QUERY_WORKER_ERR_PREFIX,
  JsonQueryError,
  parseJsonOrNdjsonInput,
  validateJsonQueryExpression,
  validateJsonQueryInputText,
  type JqExecutionFlags,
  type JsonPathExecutionOptions,
  type JsonQueryEngine,
  type JsonQueryErrorCode,
  type JsonQueryResult,
} from "../lib/json-query-tools"
import { serveWorkerTask } from "../lib/worker-task"

export interface JsonQueryWorkerRequest {
  engine: JsonQueryEngine
  input: string
  expression: string
  jqFlags?: Partial<JqExecutionFlags>
  jsonPathOptions?: Partial<JsonPathExecutionOptions>
}

interface JqBrowserModule {
  loadJq: (options?: JqLoadOptions) => Promise<Jq>
  JqError: typeof JqError
}

function classifyJqError(stderr: string): JsonQueryErrorCode {
  const lower = stderr.toLowerCase()
  if (lower.includes("parse error")) return "invalidJson"
  if (
    lower.includes("syntax error") ||
    lower.includes("compile error") ||
    lower.includes("is not defined")
  ) {
    return "syntaxError"
  }
  return "executionError"
}

function encodeWorkerError(cause: unknown): Error {
  if (cause instanceof JsonQueryError) {
    return new Error(
      JSON_QUERY_WORKER_ERR_PREFIX +
        JSON.stringify({
          code: cause.code,
          detail: cause.detail,
          line: cause.line,
          column: cause.column,
        }),
    )
  }
  if (cause instanceof Error) {
    if (cause.message.startsWith(JSON_QUERY_WORKER_ERR_PREFIX)) return cause
    const withStderr = cause as Error & { stderr?: unknown; code?: unknown; position?: unknown }
    if (typeof withStderr.stderr === "string" && withStderr.stderr.trim()) {
      const stderr = withStderr.stderr.trim()
      return new Error(
        JSON_QUERY_WORKER_ERR_PREFIX +
          JSON.stringify({
            code: classifyJqError(stderr),
            detail: stderr,
          }),
      )
    }
    if (typeof withStderr.code === "string" && /^S\d{4}$/.test(withStderr.code)) {
      const posSuffix =
        typeof withStderr.position === "number" ? ` (pos ${withStderr.position})` : ""
      return new Error(
        JSON_QUERY_WORKER_ERR_PREFIX +
          JSON.stringify({
            code: "syntaxError" satisfies JsonQueryErrorCode,
            detail: `${withStderr.code}: ${cause.message}${posSuffix}`,
          }),
      )
    }
    return new Error(
      JSON_QUERY_WORKER_ERR_PREFIX +
        JSON.stringify({
          code: "executionError" satisfies JsonQueryErrorCode,
          detail: cause.message,
        }),
    )
  }
  return new Error(
    JSON_QUERY_WORKER_ERR_PREFIX +
      JSON.stringify({
        code: "executionError" satisfies JsonQueryErrorCode,
        detail: String(cause),
      }),
  )
}

async function loadJqRuntime(): Promise<{ jq: Jq; JqErrorClass: typeof JqError }> {
  const browserUrl = new URL("/jq/3.0.0-jq-1.8.2/jq-browser.mjs", self.location.origin).href
  const wasmUrl = new URL("/jq/3.0.0-jq-1.8.2/jq.wasm", self.location.origin).href
  const jqMod = (await import(/* webpackIgnore: true */ browserUrl)) as JqBrowserModule
  const jq = await jqMod.loadJq({ wasmURL: wasmUrl })
  return { jq, JqErrorClass: jqMod.JqError }
}

async function runJqQuery(
  rawInput: string,
  rawExpression: string,
  jqFlagsInput: Partial<JqExecutionFlags> | undefined,
  progress: (value: number) => void,
): Promise<JsonQueryResult> {
  const start = performance.now()
  const validInput = validateJsonQueryInputText(rawInput)
  const validExpression = validateJsonQueryExpression(rawExpression)
  const flags: JqExecutionFlags = { ...DEFAULT_JQ_FLAGS, ...jqFlagsInput }
  const { cliFlags, usesRawMode } = buildJqCliFlags(flags)

  progress(25)
  const { jq, JqErrorClass } = await loadJqRuntime()
  progress(60)

  try {
    if (usesRawMode) {
      const res = jq.raw(validInput, validExpression, cliFlags)
      if (res.exitCode !== 0) {
        const stderr = (res.stderr || res.stdout || `jq exited with code ${res.exitCode}`).trim()
        throw new JsonQueryError(classifyJqError(stderr), stderr)
      }
      const stdout = res.stdout
      const outputBytes = assertOutputBytesWithinLimit(stdout)
      let itemCount = 0
      if (stdout.length > 0) {
        if (flags.rawOutput || flags.compactOutput) {
          itemCount = stdout.split(/\r?\n/).length
        } else {
          try {
            const parsed = JSON.parse(stdout) as unknown
            itemCount = Array.isArray(parsed) ? parsed.length : 1
          } catch {
            itemCount = stdout.split(/\r?\n/).filter((line) => line.trim().length > 0).length
          }
        }
      }
      const elapsedMs = Math.max(0, Math.round(performance.now() - start))
      progress(100)
      return {
        engine: "jq",
        formattedText: stdout,
        rawText: stdout,
        isRawOutput: flags.rawOutput,
        itemCount,
        outputBytes,
        elapsedMs,
        engineVersion: jq.version,
      }
    }

    const values = jq.json(validInput, validExpression, cliFlags)
    const formatted = formatStructuredValues(values, { singleUnwrap: true })
    const elapsedMs = Math.max(0, Math.round(performance.now() - start))
    progress(100)
    return {
      engine: "jq",
      formattedText: formatted.formattedText,
      rawText: formatted.rawText,
      isRawOutput: false,
      itemCount: formatted.itemCount,
      outputBytes: formatted.outputBytes,
      elapsedMs,
      engineVersion: jq.version,
    }
  } catch (cause) {
    if (cause instanceof JsonQueryError) throw cause
    if (cause instanceof JqErrorClass) {
      const detail = (cause.stderr || cause.message).trim()
      throw new JsonQueryError(classifyJqError(detail), detail)
    }
    throw cause
  }
}

async function runJsonataQuery(
  rawInput: string,
  rawExpression: string,
  progress: (value: number) => void,
): Promise<JsonQueryResult> {
  const start = performance.now()
  const validExpression = validateJsonQueryExpression(rawExpression)
  const parsed = parseJsonOrNdjsonInput(rawInput)
  progress(35)

  let compiled: ReturnType<typeof jsonata>
  try {
    compiled = jsonata(validExpression)
  } catch (cause) {
    const err = cause as Error & { code?: string; position?: number }
    const pos = typeof err.position === "number" ? ` (pos ${err.position})` : ""
    const prefix = typeof err.code === "string" ? `${err.code}: ` : ""
    throw new JsonQueryError("syntaxError", `${prefix}${err.message ?? String(cause)}${pos}`)
  }

  progress(65)
  let evaluated: unknown
  try {
    evaluated = await compiled.evaluate(parsed.data)
  } catch (cause) {
    const err = cause as Error & { code?: string; position?: number }
    const pos = typeof err.position === "number" ? ` (pos ${err.position})` : ""
    const prefix = typeof err.code === "string" ? `${err.code}: ` : ""
    throw new JsonQueryError("executionError", `${prefix}${err.message ?? String(cause)}${pos}`)
  }

  const elapsedMs = Math.max(0, Math.round(performance.now() - start))
  progress(100)
  return formatJsonataOutput(evaluated, elapsedMs)
}

serveWorkerTask<JsonQueryWorkerRequest, JsonQueryResult>(async (request, progress) => {
  try {
    progress(10)
    if (request.engine === "jq") {
      return await runJqQuery(request.input, request.expression, request.jqFlags, progress)
    }
    if (request.engine === "jsonata") {
      return await runJsonataQuery(request.input, request.expression, progress)
    }
    const result = evaluateJsonPathSafe(
      request.input,
      request.expression,
      request.jsonPathOptions,
    )
    progress(100)
    return result
  } catch (cause) {
    throw encodeWorkerError(cause)
  }
})
