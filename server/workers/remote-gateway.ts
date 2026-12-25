import type { CompleteLeasedJobInput, FailLeasedJobInput, HeartbeatLeaseInput, LeasedJob, LeaseNextJobInput, ProgressLeasedJobInput, QueueFailureResult, QueueLease, QueueProgressResult } from '../../src/features/jobs/queue-service.ts'
import type { Job } from '../../src/features/jobs/types.ts'
import type { FileRef, UploadSession } from '../../src/storage/types.ts'
import type { SkillArtifactOutput, SkillInputFile, SkillProviderContext } from '../../packages/skill-sdk/index.ts'
import { MAX_LOCAL_FILE_BYTES } from '../storage/service.ts'
import { artifactContent, isLocalFileRef } from './artifacts.ts'
import type { SkillWorkerGateway } from './gateway.ts'

interface RemoteWorkerOptions {
  apiUrl: string
  token: string
  fetcher?: typeof fetch
}

interface ProviderCredential {
  id: string
  service: string
  model?: string
  baseUrl?: string
  secret: string
}

export class RemoteSkillWorkerGateway implements SkillWorkerGateway {
  private readonly apiUrl: string
  private readonly token: string
  private readonly fetcher: typeof fetch

  constructor(options: RemoteWorkerOptions) {
    this.apiUrl = options.apiUrl.replace(/\/$/, '')
    this.token = options.token
    this.fetcher = options.fetcher ?? fetch
  }

  private async response(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    headers.set('Authorization', `Bearer ${this.token}`)
    headers.set('Accept', 'application/json')
    let response: Response
    try {
      response = await this.fetcher(`${this.apiUrl}${path}`, {
        ...init, headers, redirect: 'error',
        signal: init.signal ?? AbortSignal.timeout(130_000),
      })
    } catch (reason) {
      throw new Error(`Worker 无法连接工作台 API：${reason instanceof Error ? reason.message : '网络错误'}`)
    }
    if (!response.ok) {
      const text = await response.text()
      let message = text
      try {
        const payload = JSON.parse(text) as { error?: string }
        if (payload.error) message = payload.error
      } catch {
        // 保留非 JSON 错误响应，但不输出 Authorization 请求头。
      }
      throw new Error(`Worker API HTTP ${response.status}：${message.slice(0, 2000)}`)
    }
    return response
  }

  private async json<T>(path: string, body?: unknown, method = 'POST', signal?: AbortSignal): Promise<T> {
    const response = await this.response(path, {
      method, signal,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return await response.json() as T
  }

  private async bytes(path: string, body: unknown, expectedSize: number, signal?: AbortSignal) {
    const response = await this.response(path, {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const declared = Number(response.headers.get('content-length'))
    if (Number.isFinite(declared) && declared >= 0 && declared !== expectedSize) throw new Error('Worker 输入文件的响应大小与元数据不一致。')
    const content = new Uint8Array(await response.arrayBuffer())
    if (content.byteLength > MAX_LOCAL_FILE_BYTES || content.byteLength !== expectedSize) throw new Error('Worker 输入文件下载大小校验失败。')
    return content
  }

  leaseNext(input: LeaseNextJobInput, signal?: AbortSignal) { return this.json<LeasedJob | null>('/worker/queue/lease-next', input, 'POST', signal) }
  heartbeat(input: HeartbeatLeaseInput, signal?: AbortSignal) { return this.json<QueueLease>('/worker/queue/heartbeat', input, 'POST', signal) }
  progress(input: ProgressLeasedJobInput, signal?: AbortSignal) { return this.json<QueueProgressResult>('/worker/queue/progress', input, 'POST', signal) }
  saveExecution(input: { jobId: string; leaseId: string; workerId: string; data: Record<string, unknown> }, signal?: AbortSignal) { return this.json<Job>('/worker/queue/execution', input, 'POST', signal) }
  complete(input: CompleteLeasedJobInput, generatedFiles: Readonly<Record<string, FileRef>>, signal?: AbortSignal) { return this.json<Job>('/worker/queue/complete', { ...input, generatedFiles }, 'POST', signal) }
  fail(input: FailLeasedJobInput) { return this.json<QueueFailureResult>('/worker/queue/fail', input) }

  async inputFiles(leased: LeasedJob, signal?: AbortSignal): Promise<SkillInputFile[]> {
    const { job, lease } = leased
    const files: SkillInputFile[] = []
    for (const [field, definition] of Object.entries(job.manifestSnapshot.input_schema.properties)) {
      if (definition.type !== 'file') continue
      const reference = job.inputSnapshot[field]
      if (!isLocalFileRef(reference)) {
        if (job.manifestSnapshot.input_schema.required?.includes(field)) throw new Error(`输入文件 ${definition.title} 尚未完成服务端上传。`)
        continue
      }
      files.push({
        field, fileName: reference.fileName, mimeType: reference.mimeType, byteSize: reference.size,
        read: () => this.bytes(`/worker/jobs/${encodeURIComponent(job.id)}/input-files/${encodeURIComponent(reference.id)}/content`, { leaseId: lease.leaseId }, reference.size, signal),
      })
    }
    return files
  }

  async providerContexts(leased: LeasedJob, signal?: AbortSignal): Promise<Record<string, SkillProviderContext> | undefined> {
    const requirements = leased.job.manifestSnapshot.extensions?.execution?.providers ?? []
    if (!requirements.length) return undefined
    const response = await this.json<{ providers: Record<string, ProviderCredential> }>(`/worker/jobs/${encodeURIComponent(leased.job.id)}/providers`, { leaseId: leased.lease.leaseId }, 'POST', signal)
    const contexts: Record<string, SkillProviderContext> = {}
    for (const requirement of requirements) {
      const credential = response.providers[requirement.role]
      if (!credential || typeof credential.secret !== 'string' || !credential.secret) throw new Error(`Worker 未获得 ${requirement.title} 的有效 Provider 凭据。`)
      contexts[requirement.role] = {
        id: credential.id, service: credential.service, model: credential.model, baseUrl: credential.baseUrl,
        resolveSecret: async () => credential.secret,
      }
    }
    return contexts
  }

  async uploadArtifacts(leased: LeasedJob, artifacts: readonly SkillArtifactOutput[], signal?: AbortSignal) {
    const generatedFiles: Record<string, FileRef> = {}
    const jobPath = `/worker/jobs/${encodeURIComponent(leased.job.id)}`
    for (const artifact of artifacts) {
      const content = await artifactContent(artifact, signal)
      if (content.byteLength > MAX_LOCAL_FILE_BYTES) throw new Error('Worker 成果超过本地文件大小限制。')
      const session = await this.json<UploadSession>(`${jobPath}/uploads`, {
        leaseId: leased.lease.leaseId, fileName: artifact.fileName, mimeType: artifact.mimeType, size: content.byteLength,
      }, 'POST', signal)
      await this.response(`${jobPath}/uploads/${encodeURIComponent(session.uploadId)}/content`, {
        method: 'PUT', signal,
        headers: { 'Content-Type': artifact.mimeType, 'X-Atelier-Lease-Id': leased.lease.leaseId },
        body: content,
      })
      generatedFiles[artifact.name] = await this.json<FileRef>(`${jobPath}/uploads/${encodeURIComponent(session.uploadId)}/complete`, { leaseId: leased.lease.leaseId }, 'POST', signal)
    }
    return generatedFiles
  }
}
