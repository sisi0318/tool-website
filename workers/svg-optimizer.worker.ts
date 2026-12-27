import { optimize } from "svgo/browser"
import {
  buildSvgoConfig,
  computeSvgSizeMetrics,
  inspectSvgDimensions,
  normalizeSvgOptimizeOptions,
  SVG_OPTIMIZER_WORKER_ERR_PREFIX,
  SvgOptimizerError,
  validateSvgInput,
  type SvgOptimizeOptions,
  type SvgOptimizeResult,
} from "../lib/svg-optimizer-tools"
import { serveWorkerTask } from "../lib/worker-task"

export interface SvgOptimizerWorkerRequest {
  svg: string
  options: SvgOptimizeOptions
}

function encodeWorkerError(cause: unknown): Error {
  if (cause instanceof SvgOptimizerError) {
    return new Error(
      SVG_OPTIMIZER_WORKER_ERR_PREFIX +
        JSON.stringify({ code: cause.code, detail: cause.detail }),
    )
  }
  if (cause instanceof Error) {
    if (cause.message.startsWith(SVG_OPTIMIZER_WORKER_ERR_PREFIX)) return cause
    const lower = cause.message.toLowerCase()
    const isParseError =
      lower.includes("parse") ||
      lower.includes("unexpected") ||
      lower.includes("unclosed") ||
      lower.includes("invalid") ||
      lower.includes("malformed")
    return new Error(
      SVG_OPTIMIZER_WORKER_ERR_PREFIX +
        JSON.stringify({
          code: isParseError ? "invalidSvg" : "workerFailed",
          detail: cause.message,
        }),
    )
  }
  return new Error(
    SVG_OPTIMIZER_WORKER_ERR_PREFIX +
      JSON.stringify({ code: "workerFailed", detail: String(cause) }),
  )
}

serveWorkerTask<SvgOptimizerWorkerRequest, SvgOptimizeResult>(
  async (request, progress) => {
    try {
      const start = performance.now()
      progress(15)
      const validSvg = validateSvgInput(request.svg)
      const normalizedOptions = normalizeSvgOptimizeOptions(request.options)
      const config = buildSvgoConfig(normalizedOptions)
      progress(45)

      const output = optimize(validSvg, config)
      if (!output || typeof output.data !== "string" || !/<svg\b/i.test(output.data)) {
        throw new SvgOptimizerError("invalidSvg", "SVGO returned empty SVG")
      }
      progress(80)

      const metrics = computeSvgSizeMetrics(validSvg, output.data)
      const dimensions = inspectSvgDimensions(output.data)
      const elapsedMs = Math.max(0, Math.round(performance.now() - start))
      progress(100)

      return {
        optimizedSvg: output.data,
        metrics,
        dimensions,
        elapsedMs,
      }
    } catch (cause) {
      throw encodeWorkerError(cause)
    }
  },
)
