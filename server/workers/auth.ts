import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { AppConfig } from '../config.ts'
import { HttpError } from '../http.ts'

export interface WorkerIdentity {
  id: string
}

const requestWorkers = new WeakMap<IncomingMessage, WorkerIdentity>()

function digest(value: string) {
  return createHash('sha256').update(value, 'utf8').digest()
}

/** Worker 使用独立 Bearer 凭据；同一凭据始终映射到同一服务端身份。 */
export function authenticateWorker(request: IncomingMessage, config: AppConfig): WorkerIdentity {
  if (config.mode !== 'team') throw new HttpError(403, '独立 Worker 仅在 Team 模式提供。')
  if (!config.workerToken) throw new HttpError(503, '服务端尚未配置 ATELIER_WORKER_TOKEN。')
  const match = request.headers.authorization?.match(/^Bearer\s+(.+)$/i)
  if (!match) throw new HttpError(401, 'Worker 凭据缺失，请使用 Bearer Token。')
  const token = match[1].trim()
  const actual = digest(token)
  const expected = digest(config.workerToken)
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new HttpError(401, 'Worker 凭据无效或已轮换。')
  }
  const identity = { id: `worker-${digest(token).toString('hex').slice(0, 16)}` }
  requestWorkers.set(request, identity)
  return identity
}

export function requestWorker(request: IncomingMessage): WorkerIdentity {
  const identity = requestWorkers.get(request)
  if (!identity) throw new HttpError(401, 'Worker 身份尚未通过鉴权。')
  return identity
}
