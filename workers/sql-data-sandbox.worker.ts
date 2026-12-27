import {
  SqlSandboxWorkerHost,
  type SandboxWorkerRequest,
  type SandboxWorkerResponse,
} from "../lib/sql-data-sandbox-host"
import { SqlSandboxError } from "../lib/sql-data-sandbox-tools"

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<SandboxWorkerRequest>) => void) | null
  postMessage: (message: SandboxWorkerResponse, transfer?: Transferable[]) => void
}

const host = new SqlSandboxWorkerHost()

async function handle(request: SandboxWorkerRequest) {
  const { id, ...payload } = request
  try {
    const { value, transfer } = await host.handle(payload)
    scope.postMessage({ id, ok: true, value }, transfer ?? [])
  } catch (cause) {
    const error =
      cause instanceof SqlSandboxError
        ? cause
        : new SqlSandboxError("loadFailed", cause instanceof Error ? cause.message : "")
    scope.postMessage({
      id,
      ok: false,
      error: { code: error.code, detail: error.detail.slice(0, 2048) },
    })
  }
}

let queue = Promise.resolve()
scope.onmessage = (event) => {
  queue = queue.then(() => handle(event.data))
}
