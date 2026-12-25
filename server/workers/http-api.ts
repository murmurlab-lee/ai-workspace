import { createReadStream } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { logServerError } from '../log.ts'
import type { CompleteLeasedJobInput, FailLeasedJobInput, HeartbeatLeaseInput, LeaseNextJobInput, ProgressLeasedJobInput } from '../../src/features/jobs/queue-service.ts'
import type { FileRef, PrepareUploadInput } from '../../src/storage/types.ts'
import type { AuthService } from '../auth/service.ts'
import { HttpError, readJson, requestPath, sendJson, type Next } from '../http.ts'
import type { ProviderService } from '../integrations/service.ts'
import { JobStoreError, type JobQueueStore } from '../job-store.ts'
import { MAX_LOCAL_FILE_BYTES, type LocalFileStorageService } from '../storage/service.ts'
import type { WorkspaceService } from '../workspace/service.ts'
import { requestWorker } from './auth.ts'

interface WorkerApiDependencies {
  store: JobQueueStore
  auth: AuthService
  storage: LocalFileStorageService
  providers: ProviderService
  workspace: WorkspaceService
}

interface LeaseBody {
  leaseId?: unknown
}

function decode(value: string) {
  try { return decodeURIComponent(value) } catch { throw new HttpError(400, 'Worker 资源 ID 编码无效。') }
}

function contentDisposition(fileName: string) {
  const fallback = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}

function checkDeclaredLength(request: IncomingMessage, expected: number) {
  const value = request.headers['content-length']
  if (value === undefined) return
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    request.resume()
    throw new HttpError(400, 'Content-Length 无效。')
  }
  const declared = Number(value)
  if (declared > MAX_LOCAL_FILE_BYTES) {
    request.resume()
    throw new HttpError(413, '单个文件不能超过 100 MB。')
  }
  if (declared !== expected) {
    request.resume()
    throw new HttpError(400, `文件大小不一致，应为 ${expected} 字节。`)
  }
}

function header(request: IncomingMessage, name: string) {
  const value = request.headers[name]
  if (Array.isArray(value)) throw new HttpError(400, 'Worker 请求头无效。')
  return value?.trim() ?? ''
}

export function createWorkerApiMiddleware(dependencies: WorkerApiDependencies) {
  const { store, auth, storage, providers } = dependencies

  function scoped<T extends object>(request: IncomingMessage, input: T): Omit<T, 'workerId'> & { workerId: string } {
    return { ...input, workerId: requestWorker(request).id }
  }

  async function leasedContext(request: IncomingMessage, jobId: string, leaseId: unknown) {
    if (typeof leaseId !== 'string' || !leaseId) throw new HttpError(400, 'Worker 请求缺少有效租约 ID。')
    const job = await store.getLeasedJob(scoped(request, { jobId, leaseId }))
    const actor = auth.getUser(job.ownerId)
    if (!actor || !job.projectId) throw new HttpError(409, '任务提交成员或项目归属无效。')
    return { job, actor }
  }

  async function complete(request: IncomingMessage) {
    const input = await readJson<CompleteLeasedJobInput & { generatedFiles?: Record<string, FileRef> }>(request, 2_000_000)
    const job = await store.getJob(input.jobId)
    const actor = auth.getUser(job.ownerId)
    if (!actor) throw new HttpError(409, '任务提交成员无效。')
    return store.complete(scoped(request, input), {
      workspace: dependencies.workspace,
      generatedFiles: input.generatedFiles ?? {},
      validateGeneratedFiles: (current, files) => storage.validateGeneratedFiles(actor, current, files),
    })
  }

  return async function middleware(request: IncomingMessage, response: ServerResponse, next: Next) {
    const pathname = requestPath(request)
    if (!pathname.startsWith('/api/worker/')) { next(); return }
    try {
      if (pathname === '/api/worker/queue/lease-next' && request.method === 'POST') {
        sendJson(response, 200, await store.leaseNext(scoped(request, await readJson<LeaseNextJobInput>(request))))
        return
      }
      if (pathname === '/api/worker/queue/heartbeat' && request.method === 'POST') {
        sendJson(response, 200, await store.heartbeat(scoped(request, await readJson<HeartbeatLeaseInput>(request))))
        return
      }
      if (pathname === '/api/worker/queue/progress' && request.method === 'POST') {
        sendJson(response, 200, await store.progress(scoped(request, await readJson<ProgressLeasedJobInput>(request))))
        return
      }
      if (pathname === '/api/worker/queue/execution' && request.method === 'POST') {
        const input = await readJson<{ jobId: string; leaseId: string; workerId: string; data: Record<string, unknown> }>(request, 2_000_000)
        sendJson(response, 200, await store.saveExecution(scoped(request, input)))
        return
      }
      if (pathname === '/api/worker/queue/complete' && request.method === 'POST') {
        sendJson(response, 200, await complete(request))
        return
      }
      if (pathname === '/api/worker/queue/fail' && request.method === 'POST') {
        sendJson(response, 200, await store.fail(scoped(request, await readJson<FailLeasedJobInput>(request))))
        return
      }

      const providerMatch = pathname.match(/^\/api\/worker\/jobs\/([^/]+)\/providers$/)
      if (providerMatch && request.method === 'POST') {
        const input = await readJson<LeaseBody>(request)
        const { job } = await leasedContext(request, decode(providerMatch[1]), input.leaseId)
        const requirements = job.manifestSnapshot.extensions?.execution?.providers ?? []
        const credentials = await providers.executionProviderCredentials(job.skillId, requirements.map((item) => item.role))
        sendJson(response, 200, { providers: credentials })
        return
      }

      const inputMatch = pathname.match(/^\/api\/worker\/jobs\/([^/]+)\/input-files\/([^/]+)\/content$/)
      if (inputMatch && request.method === 'POST') {
        const input = await readJson<LeaseBody>(request)
        const { job, actor } = await leasedContext(request, decode(inputMatch[1]), input.leaseId)
        const fileId = decode(inputMatch[2])
        const allowed = Object.entries(job.manifestSnapshot.input_schema.properties).some(([field, definition]) => {
          if (definition.type !== 'file') return false
          const reference = job.inputSnapshot[field] as Partial<FileRef> | undefined
          return reference?.id === fileId && reference.storage === 'local'
        })
        if (!allowed) throw new HttpError(404, '文件不属于这个任务的输入清单。')
        const file = storage.download(actor, fileId)
        response.statusCode = 200
        response.setHeader('Content-Type', file.mimeType)
        response.setHeader('Content-Length', file.size)
        response.setHeader('Content-Disposition', contentDisposition(file.fileName))
        response.setHeader('Cache-Control', 'private, no-store')
        const stream = createReadStream(file.path)
        stream.on('error', () => response.destroy())
        stream.pipe(response)
        return
      }

      const uploadsMatch = pathname.match(/^\/api\/worker\/jobs\/([^/]+)\/uploads$/)
      if (uploadsMatch && request.method === 'POST') {
        const input = await readJson<PrepareUploadInput & LeaseBody>(request)
        const { job, actor } = await leasedContext(request, decode(uploadsMatch[1]), input.leaseId)
        const session = storage.prepare(actor, {
          projectId: job.projectId!, jobId: job.id,
          fileName: input.fileName, mimeType: input.mimeType, size: input.size,
        })
        session.uploadUrl = `/api/worker/jobs/${encodeURIComponent(job.id)}/uploads/${encodeURIComponent(session.uploadId)}/content`
        sendJson(response, 201, session)
        return
      }

      const contentMatch = pathname.match(/^\/api\/worker\/jobs\/([^/]+)\/uploads\/([^/]+)\/content$/)
      if (contentMatch && request.method === 'PUT') {
        const jobId = decode(contentMatch[1])
        const uploadId = decode(contentMatch[2])
        const { actor } = await leasedContext(request, jobId, header(request, 'x-atelier-lease-id'))
        const session = storage.authorizeJobUpload(actor, jobId, uploadId)
        checkDeclaredLength(request, session.size)
        await storage.writeContentStream(actor, uploadId, request)
        sendJson(response, 200, { ok: true })
        return
      }

      const uploadCompleteMatch = pathname.match(/^\/api\/worker\/jobs\/([^/]+)\/uploads\/([^/]+)\/complete$/)
      if (uploadCompleteMatch && request.method === 'POST') {
        const input = await readJson<LeaseBody>(request)
        const { actor } = await leasedContext(request, decode(uploadCompleteMatch[1]), input.leaseId)
        sendJson(response, 200, storage.completeJobUpload(actor, decode(uploadCompleteMatch[1]), decode(uploadCompleteMatch[2])))
        return
      }
      throw new HttpError(404, 'Worker 接口不存在。')
    } catch (reason) {
      const status = reason instanceof HttpError || reason instanceof JobStoreError ? reason.status : 500
      if (status === 500) logServerError('[atelier-worker-api]', reason)
      sendJson(response, status, { error: reason instanceof Error ? reason.message : 'Worker 请求处理失败。' })
    }
  }
}
