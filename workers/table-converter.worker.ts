import {
  executeTableConverterRequestDirect,
  type TableConverterWorkerRequest,
  type TableConverterWorkerResponse,
} from "../lib/table-converter-client"
import {
  TABLE_CONVERTER_WORKER_ERROR_PREFIX,
  TableConverterError,
  type TableConverterErrorCode,
} from "../lib/table-converter-tools"
import { serveWorkerTask } from "../lib/worker-task"

function serializeWorkerError(cause: unknown): Error {
  const err =
    cause instanceof TableConverterError
      ? cause
      : new TableConverterError(
          "invalidFormat" satisfies TableConverterErrorCode,
          cause instanceof Error ? cause.message.slice(0, 512) : "",
        )
  return new Error(
    `${TABLE_CONVERTER_WORKER_ERROR_PREFIX}${JSON.stringify({
      code: err.code,
      detail: err.detail.slice(0, 512),
    })}`,
  )
}

serveWorkerTask<TableConverterWorkerRequest, TableConverterWorkerResponse>(
  async (request, reportProgress) => {
    try {
      return await executeTableConverterRequestDirect(request, reportProgress)
    } catch (cause) {
      throw serializeWorkerError(cause)
    }
  },
  {
    transfer: (response) => {
      if (response.type === "export-xlsx") {
        return [response.bytes.buffer]
      }
      return []
    },
  },
)
