import {
  evaluateJsonPathSafe,
  formatJsonataOutput,
  JSON_QUERY_LIMITS,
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
} from "./json-query-tools"
import { runWorkerTask } from "./worker-task"
import type { JsonQueryWorkerRequest } from "../workers/json-query.worker"

export interface JsonQueryRequest {
  engine: JsonQueryEngine
  input: string
  expression: string
  jqFlags?: Partial<JqExecutionFlags>
  jsonPathOptions?: Partial<JsonPathExecutionOptions>
}

export interface JsonQueryTaskContext {
  signal?: AbortSignal
  onProgress?: (progress: number) => void
  timeoutMs?: number
}

export function decodeJsonQueryWorkerError(cause: unknown): JsonQueryError {
  if (cause instanceof JsonQueryError) return cause
  if (cause instanceof DOMException && cause.name === "AbortError") {
    return new JsonQueryError("cancelled")
  }
  if (cause instanceof Error) {
    if (cause.name === "AbortError") {
      return new JsonQueryError("cancelled")
    }
    const idx = cause.message.indexOf(JSON_QUERY_WORKER_ERR_PREFIX)
    if (idx !== -1) {
      const rawJson = cause.message.slice(idx + JSON_QUERY_WORKER_ERR_PREFIX.length)
      try {
        const parsed = JSON.parse(rawJson) as {
          code?: JsonQueryErrorCode
          detail?: string
          line?: number
          column?: number
        }
        if (parsed.code) {
          return new JsonQueryError(parsed.code, parsed.detail ?? "", {
            line: parsed.line,
            column: parsed.column,
          })
        }
      } catch {
        // Fall through to generic execution error
      }
    }
    return new JsonQueryError("executionError", cause.message)
  }
  return new JsonQueryError("executionError", String(cause))
}

async function executeFallbackWithoutWorker(
  request: JsonQueryRequest,
  context: JsonQueryTaskContext,
): Promise<JsonQueryResult> {
  if (context.signal?.aborted) {
    throw new JsonQueryError("cancelled")
  }

  if (request.engine === "jsonpath") {
    context.onProgress?.(40)
    const result = evaluateJsonPathSafe(
      request.input,
      request.expression,
      request.jsonPathOptions,
    )
    context.onProgress?.(100)
    return result
  }

  if (request.engine === "jsonata") {
    const start = typeof performance !== "undefined" ? performance.now() : Date.now()
    const validExpression = validateJsonQueryExpression(request.expression)
    const parsed = parseJsonOrNdjsonInput(request.input)
    context.onProgress?.(30)

    const { default: jsonata } = await import("jsonata")
    if (context.signal?.aborted) {
      throw new JsonQueryError("cancelled")
    }

    let compiled: ReturnType<typeof jsonata>
    try {
      compiled = jsonata(validExpression)
    } catch (cause) {
      const err = cause as Error & { code?: string; position?: number }
      const pos = typeof err.position === "number" ? ` (pos ${err.position})` : ""
      const prefix = typeof err.code === "string" ? `${err.code}: ` : ""
      throw new JsonQueryError("syntaxError", `${prefix}${err.message ?? String(cause)}${pos}`)
    }

    const timeoutMs = context.timeoutMs ?? JSON_QUERY_LIMITS.timeoutMs
    let timer: ReturnType<typeof setTimeout> | null = null
    let onAbort: (() => void) | null = null

    try {
      const evalPromise = compiled.evaluate(parsed.data)
      const guardPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new JsonQueryError("timeout", `${timeoutMs}ms`))
        }, timeoutMs)
        if (context.signal) {
          onAbort = () => reject(new JsonQueryError("cancelled"))
          context.signal.addEventListener("abort", onAbort, { once: true })
        }
      })
      const evaluated = await Promise.race([evalPromise, guardPromise])
      const elapsedMs = Math.max(
        0,
        Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - start),
      )
      context.onProgress?.(100)
      return formatJsonataOutput(evaluated, elapsedMs)
    } catch (cause) {
      if (cause instanceof JsonQueryError) throw cause
      const err = cause as Error & { code?: string; position?: number }
      const pos = typeof err.position === "number" ? ` (pos ${err.position})` : ""
      const prefix = typeof err.code === "string" ? `${err.code}: ` : ""
      throw new JsonQueryError(
        "executionError",
        `${prefix}${err.message ?? String(cause)}${pos}`,
      )
    } finally {
      if (timer !== null) clearTimeout(timer)
      if (onAbort && context.signal) {
        context.signal.removeEventListener("abort", onAbort)
      }
    }
  }

  throw new JsonQueryError("workerUnavailable")
}

/**
 * Executes a jq / JSONata / JSONPath query inside a dedicated one-shot Web Worker.
 * Enforces a hard 10s timeout and immediate `worker.terminate()` circuit breaker
 * on either timeout or user cancellation (via `runWorkerTask` abort handling).
 */
export async function executeJsonQuery(
  request: JsonQueryRequest,
  context: JsonQueryTaskContext = {},
): Promise<JsonQueryResult> {
  if (context.signal?.aborted) {
    throw new JsonQueryError("cancelled")
  }

  validateJsonQueryInputText(request.input)
  validateJsonQueryExpression(request.expression)

  if (typeof Worker === "undefined") {
    return executeFallbackWithoutWorker(request, context)
  }

  let worker: Worker
  try {
    worker = new Worker(new URL("../workers/json-query.worker.ts", import.meta.url), {
      type: "module",
    })
  } catch {
    return executeFallbackWithoutWorker(request, context)
  }

  const timeoutMs = context.timeoutMs ?? JSON_QUERY_LIMITS.timeoutMs
  const innerController = new AbortController()
  let timedOut = false

  const onOuterAbort = () => innerController.abort()
  context.signal?.addEventListener("abort", onOuterAbort, { once: true })

  const timer = setTimeout(() => {
    timedOut = true
    innerController.abort()
  }, timeoutMs)

  try {
    const workerRequest: JsonQueryWorkerRequest = {
      engine: request.engine,
      input: request.input,
      expression: request.expression,
      jqFlags: request.jqFlags,
      jsonPathOptions: request.jsonPathOptions,
    }
    return await runWorkerTask<JsonQueryResult>(worker, workerRequest, {
      signal: innerController.signal,
      onProgress: context.onProgress,
    })
  } catch (cause) {
    if (timedOut) {
      throw new JsonQueryError("timeout", `${timeoutMs}ms`)
    }
    throw decodeJsonQueryWorkerError(cause)
  } finally {
    clearTimeout(timer)
    context.signal?.removeEventListener("abort", onOuterAbort)
  }
}
