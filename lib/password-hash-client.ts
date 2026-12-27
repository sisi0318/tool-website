import {
  executePasswordHashWorkerRequest,
  parseWorkerError,
  PASSWORD_HASH_LIMITS,
  PasswordHashError,
  type DerivePasswordHashRequest,
  type DerivePasswordHashResult,
  type PasswordHashWorkerRequest,
  type PasswordHashWorkerResponse,
  type VerifyPasswordHashRequest,
  type VerifyPasswordHashResult,
} from "./password-hash-tools"
import { runWorkerTask } from "./worker-task"

export interface PasswordHashRunOptions {
  signal?: AbortSignal
  timeoutMs?: number
}

const defaultWorkerFactory = (): Worker =>
  new Worker(new URL("../workers/password-hash.worker.ts", import.meta.url), { type: "module" })

/**
 * 在独立 Web Worker 中执行慢哈希或密钥派生任务。
 * 支持取消（立即 terminate Worker 释放内存）、超时保护，以及无 Worker 环境降级。
 */
export async function runPasswordHashWorkerTask(
  request: PasswordHashWorkerRequest,
  options: PasswordHashRunOptions = {},
  factory: () => Worker = defaultWorkerFactory,
): Promise<PasswordHashWorkerResponse> {
  if (options.signal?.aborted) {
    throw new PasswordHashError("cancelled", "Calculation cancelled")
  }

  const timeoutMs = options.timeoutMs ?? PASSWORD_HASH_LIMITS.defaultTimeoutMs
  const controller = new AbortController()
  let timedOut = false

  const onExternalAbort = () => controller.abort()
  options.signal?.addEventListener("abort", onExternalAbort, { once: true })

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true
          controller.abort()
        }, timeoutMs)
      : undefined

  try {
    let worker: Worker | null = null
    try {
      worker = factory()
    } catch {
      worker = null
    }

    if (!worker) {
      // 无 Worker 环境（如测试或受限沙盒）降级在当前线程执行，仍受取消/超时约束
      const fallbackPromise = executePasswordHashWorkerRequest(request)
      const response = await new Promise<PasswordHashWorkerResponse>((resolve, reject) => {
        const abortFallback = () => {
          reject(
            timedOut
              ? new PasswordHashError("timeout", "Calculation timed out")
              : new PasswordHashError("cancelled", "Calculation cancelled"),
          )
        }
        if (controller.signal.aborted) {
          abortFallback()
          return
        }
        controller.signal.addEventListener("abort", abortFallback, { once: true })
        fallbackPromise.then(
          (res) => {
            controller.signal.removeEventListener("abort", abortFallback)
            resolve(res)
          },
          (err) => {
            controller.signal.removeEventListener("abort", abortFallback)
            reject(err)
          },
        )
      })
      return response
    }

    return await runWorkerTask<PasswordHashWorkerResponse>(worker, request, {
      signal: controller.signal,
    })
  } catch (error) {
    if (timedOut) {
      throw new PasswordHashError("timeout", "Calculation timed out")
    }
    if (options.signal?.aborted) {
      throw new PasswordHashError("cancelled", "Calculation cancelled")
    }
    throw parseWorkerError(error)
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    options.signal?.removeEventListener("abort", onExternalAbort)
  }
}

export async function derivePasswordHashInWorker(
  payload: DerivePasswordHashRequest,
  options?: PasswordHashRunOptions,
  factory?: () => Worker,
): Promise<DerivePasswordHashResult> {
  const response = await runPasswordHashWorkerTask({ action: "derive", payload }, options, factory)
  if (response.action !== "derive") {
    throw new Error("Unexpected worker response")
  }
  return response.result
}

export async function verifyPasswordHashInWorker(
  payload: VerifyPasswordHashRequest,
  options?: PasswordHashRunOptions,
  factory?: () => Worker,
): Promise<VerifyPasswordHashResult> {
  const response = await runPasswordHashWorkerTask({ action: "verify", payload }, options, factory)
  if (response.action !== "verify") {
    throw new Error("Unexpected worker response")
  }
  return response.result
}
