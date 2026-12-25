import { readFile } from 'node:fs/promises'
import type { CompleteLeasedJobInput, FailLeasedJobInput, HeartbeatLeaseInput, LeasedJob, LeaseNextJobInput, ProgressLeasedJobInput } from '../../src/features/jobs/queue-service.ts'
import type { FileRef } from '../../src/storage/types.ts'
import type { SkillArtifactOutput, SkillInputFile } from '../../packages/skill-sdk/index.ts'
import type { AuthService } from '../auth/service.ts'
import type { JobQueueStore } from '../job-store.ts'
import type { ProviderService } from '../integrations/service.ts'
import { MAX_LOCAL_FILE_BYTES, type LocalFileStorageService } from '../storage/service.ts'
import type { WorkspaceService } from '../workspace/service.ts'
import { artifactContent, isLocalFileRef } from './artifacts.ts'
import type { SkillWorkerGateway } from './gateway.ts'

export interface LocalSkillWorkerGatewayDependencies {
  store: JobQueueStore
  auth: AuthService
  workspace: WorkspaceService
  storage: LocalFileStorageService
  providers?: ProviderService
}

export class LocalSkillWorkerGateway implements SkillWorkerGateway {
  private readonly dependencies: LocalSkillWorkerGatewayDependencies

  constructor(dependencies: LocalSkillWorkerGatewayDependencies) {
    this.dependencies = dependencies
  }

  leaseNext(input: LeaseNextJobInput) { return this.dependencies.store.leaseNext(input) }
  heartbeat(input: HeartbeatLeaseInput) { return this.dependencies.store.heartbeat(input) }
  progress(input: ProgressLeasedJobInput) { return this.dependencies.store.progress(input) }
  saveExecution(input: { jobId: string; leaseId: string; workerId: string; data: Record<string, unknown> }) { return this.dependencies.store.saveExecution(input) }
  fail(input: FailLeasedJobInput) { return this.dependencies.store.fail(input) }

  complete(input: CompleteLeasedJobInput, generatedFiles: Readonly<Record<string, FileRef>>) {
    const { store, workspace, storage, auth } = this.dependencies
    return store.complete(input, {
      workspace, generatedFiles,
      validateGeneratedFiles: (job, files) => {
        const actor = auth.getUser(job.ownerId)
        if (!actor) throw new Error('任务提交成员无效。')
        storage.validateGeneratedFiles(actor, job, files)
      },
    })
  }

  private actor(leased: LeasedJob) {
    const actor = this.dependencies.auth.getUser(leased.job.ownerId)
    if (!actor || !leased.job.projectId) throw new Error('任务提交成员或项目归属无效。')
    return actor
  }

  async inputFiles(leased: LeasedJob, signal?: AbortSignal): Promise<SkillInputFile[]> {
    const { job } = leased
    const actor = this.actor(leased)
    const files: SkillInputFile[] = []
    for (const [field, definition] of Object.entries(job.manifestSnapshot.input_schema.properties)) {
      if (definition.type !== 'file') continue
      const reference = job.inputSnapshot[field]
      if (!isLocalFileRef(reference)) {
        if (job.manifestSnapshot.input_schema.required?.includes(field)) throw new Error(`输入文件 ${definition.title} 尚未完成服务端上传。`)
        continue
      }
      const stored = this.dependencies.storage.download(actor, reference.id)
      files.push({
        field,
        fileName: stored.fileName,
        mimeType: stored.mimeType,
        byteSize: stored.size,
        read: async () => {
          const content = await readFile(stored.path, { signal })
          if (content.byteLength > MAX_LOCAL_FILE_BYTES || content.byteLength !== stored.size) throw new Error(`输入文件 ${stored.fileName} 的大小校验失败。`)
          return new Uint8Array(content.buffer, content.byteOffset, content.byteLength)
        },
      })
    }
    return files
  }

  async providerContexts(leased: LeasedJob) {
    const requirements = leased.job.manifestSnapshot.extensions?.execution?.providers ?? []
    if (!requirements.length) return undefined
    if (!this.dependencies.providers) throw new Error('服务端 Provider 配置不可用。')
    return this.dependencies.providers.executionProviders(leased.job.skillId, requirements.map((item) => item.role))
  }

  async uploadArtifacts(leased: LeasedJob, artifacts: readonly SkillArtifactOutput[], signal?: AbortSignal) {
    const actor = this.actor(leased)
    const generatedFiles: Record<string, FileRef> = {}
    for (const artifact of artifacts) {
      const content = await artifactContent(artifact, signal)
      if (content.byteLength > MAX_LOCAL_FILE_BYTES) throw new Error('Worker 成果超过本地文件大小限制。')
      signal?.throwIfAborted()
      const session = this.dependencies.storage.prepare(actor, {
        projectId: leased.job.projectId!, jobId: leased.job.id,
        fileName: artifact.fileName, mimeType: artifact.mimeType, size: content.byteLength,
      })
      this.dependencies.storage.writeContent(actor, session.uploadId, content)
      signal?.throwIfAborted()
      generatedFiles[artifact.name] = this.dependencies.storage.complete(actor, session.uploadId)
    }
    return generatedFiles
  }
}
