import {
  executePasswordHashWorkerRequest,
  type PasswordHashWorkerRequest,
  type PasswordHashWorkerResponse,
} from "../lib/password-hash-tools"
import { serveWorkerTask } from "../lib/worker-task"

serveWorkerTask<PasswordHashWorkerRequest, PasswordHashWorkerResponse>((request) =>
  executePasswordHashWorkerRequest(request),
)
