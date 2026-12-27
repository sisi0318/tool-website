import {
  executeJwtCertStudioWorkerRequest,
  type JwtCertStudioWorkerRequest,
  type JwtCertStudioWorkerResponse,
} from "../lib/jwt-cert-studio-tools"
import { serveWorkerTask } from "../lib/worker-task"

serveWorkerTask<JwtCertStudioWorkerRequest, JwtCertStudioWorkerResponse>((request) =>
  executeJwtCertStudioWorkerRequest(request),
)
