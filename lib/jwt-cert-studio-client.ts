import {
  executeJwtCertStudioWorkerRequest,
  JWT_CERT_STUDIO_LIMITS,
  JwtCertStudioError,
  parseJwtCertStudioWorkerError,
  type Ed25519Capability,
  type GenerateX509Input,
  type GenerateX509Result,
  type JwtCertStudioWorkerRequest,
  type JwtCertStudioWorkerResponse,
  type KeypairAlgorithmId,
  type KeypairBundleResult,
  type RsaJwkAlgMode,
  type SignJwtInput,
  type SignJwtResult,
  type VerifyJwtInput,
  type VerifyJwtResult,
} from "./jwt-cert-studio-tools"
import { runWorkerTask } from "./worker-task"

export interface JwtCertStudioRunOptions {
  signal?: AbortSignal
  timeoutMs?: number
}

const defaultWorkerFactory = (): Worker =>
  new Worker(new URL("../workers/jwt-cert-studio.worker.ts", import.meta.url), {
    type: "module",
  })

/**
 * Runs cryptographic operations in a dedicated Web Worker (with immediate termination on cancel
 * and timeout protection), falling back cleanly on environments without Worker support.
 */
export async function runJwtCertStudioWorkerTask(
  request: JwtCertStudioWorkerRequest,
  options: JwtCertStudioRunOptions = {},
  factory: () => Worker = defaultWorkerFactory,
): Promise<JwtCertStudioWorkerResponse> {
  if (options.signal?.aborted) {
    throw new JwtCertStudioError("cancelled", "Operation cancelled")
  }

  const timeoutMs = options.timeoutMs ?? JWT_CERT_STUDIO_LIMITS.defaultTimeoutMs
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
    if (typeof Worker !== "undefined") {
      try {
        worker = factory()
      } catch {
        worker = null
      }
    }

    if (!worker) {
      const fallbackPromise = executeJwtCertStudioWorkerRequest(request)
      return await new Promise<JwtCertStudioWorkerResponse>((resolve, reject) => {
        const abortFallback = () => {
          reject(
            timedOut
              ? new JwtCertStudioError("timeout", "Operation timed out")
              : new JwtCertStudioError("cancelled", "Operation cancelled"),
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
    }

    return await runWorkerTask<JwtCertStudioWorkerResponse>(worker, request, {
      signal: controller.signal,
    })
  } catch (error) {
    if (timedOut) {
      throw new JwtCertStudioError("timeout", "Operation timed out")
    }
    if (options.signal?.aborted) {
      throw new JwtCertStudioError("cancelled", "Operation cancelled")
    }
    throw parseJwtCertStudioWorkerError(error)
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    options.signal?.removeEventListener("abort", onExternalAbort)
  }
}

export async function probeEd25519InWorker(
  options?: JwtCertStudioRunOptions,
  factory?: () => Worker,
): Promise<Ed25519Capability> {
  const response = await runJwtCertStudioWorkerTask(
    { action: "probe-ed25519" },
    options,
    factory,
  )
  if (response.action !== "probe-ed25519") {
    throw new Error("Unexpected worker response")
  }
  return response.result
}

export async function generateKeypairInWorker(
  payload: { algorithm: KeypairAlgorithmId; rsaJwkAlg?: RsaJwkAlgMode },
  options?: JwtCertStudioRunOptions,
  factory?: () => Worker,
): Promise<KeypairBundleResult> {
  const response = await runJwtCertStudioWorkerTask(
    { action: "generate-keypair", payload },
    options,
    factory,
  )
  if (response.action !== "generate-keypair") {
    throw new Error("Unexpected worker response")
  }
  return response.result
}

export async function convertKeyMaterialInWorker(
  payload: { input: string; keyIndex?: number },
  options?: JwtCertStudioRunOptions,
  factory?: () => Worker,
): Promise<KeypairBundleResult> {
  const response = await runJwtCertStudioWorkerTask(
    { action: "convert-key", payload },
    options,
    factory,
  )
  if (response.action !== "convert-key") {
    throw new Error("Unexpected worker response")
  }
  return response.result
}

export async function generateX509InWorker(
  payload: GenerateX509Input,
  options?: JwtCertStudioRunOptions,
  factory?: () => Worker,
): Promise<GenerateX509Result> {
  const response = await runJwtCertStudioWorkerTask(
    { action: "generate-x509", payload },
    options,
    factory,
  )
  if (response.action !== "generate-x509") {
    throw new Error("Unexpected worker response")
  }
  return response.result
}

export async function signJwtInWorker(
  payload: SignJwtInput,
  options?: JwtCertStudioRunOptions,
  factory?: () => Worker,
): Promise<SignJwtResult> {
  const response = await runJwtCertStudioWorkerTask(
    { action: "sign-jwt", payload },
    options,
    factory,
  )
  if (response.action !== "sign-jwt") {
    throw new Error("Unexpected worker response")
  }
  return response.result
}

export async function verifyJwtInWorker(
  payload: VerifyJwtInput,
  options?: JwtCertStudioRunOptions,
  factory?: () => Worker,
): Promise<VerifyJwtResult> {
  const response = await runJwtCertStudioWorkerTask(
    { action: "verify-jwt", payload },
    options,
    factory,
  )
  if (response.action !== "verify-jwt") {
    throw new Error("Unexpected worker response")
  }
  return response.result
}
