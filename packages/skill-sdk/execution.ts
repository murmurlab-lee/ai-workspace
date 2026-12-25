import type { ArtifactType, SkillManifest } from './manifest.ts'

export interface SkillProviderContext {
  id: string
  service: string
  model?: string
  baseUrl?: string
  resolveSecret(reference: string): Promise<string>
}

export interface SkillInputFile {
  field: string
  fileName: string
  mimeType: string
  byteSize: number
  read(): Promise<Uint8Array>
}

export interface SkillExecutionRequest {
  jobId: string
  attempt: number
  /** 每次租约唯一；用于隔离从头重跑时的工作目录，不能用展示编号代替。 */
  executionId?: string
  projectId: string
  skillVersionId: string
  manifest: SkillManifest
  input: Readonly<Record<string, unknown>>
  files: readonly SkillInputFile[]
  stepId?: string
  executionState?: {
    version: 1
    confirmations: Record<string, Record<string, unknown>>
    data: Record<string, unknown>
  }
  provider?: SkillProviderContext
  providers?: Readonly<Record<string, SkillProviderContext>>
}

export interface SkillProgressUpdate {
  stepId?: string
  progress: number
  message: string
}

export interface SkillExecutionContext {
  signal: AbortSignal
  reportProgress(update: SkillProgressUpdate): Promise<void>
}

export interface SkillArtifactOutput {
  name: string
  fileName: string
  type: ArtifactType
  mimeType: string
  description?: string
  required: boolean
  content: string | Uint8Array | AsyncIterable<Uint8Array>
}

export interface SkillExecutionResult {
  summary?: string
  artifacts: SkillArtifactOutput[]
  intermediates?: SkillArtifactOutput[]
  executionData?: Record<string, unknown>
  advance?: SkillProgressUpdate & { stepId: string }
  usagePoints?: number
  metadata?: Record<string, unknown>
}

export interface WorkerAdapter {
  id: string
  /** restart：每次从工作流开头执行；checkpoint：能从持久化当前阶段继续。默认 checkpoint。 */
  resumeStrategy?: 'restart' | 'checkpoint'
  supports(manifest: SkillManifest): boolean
  execute(request: SkillExecutionRequest, context: SkillExecutionContext): Promise<SkillExecutionResult>
}

export function defineSkillAdapter(adapter: WorkerAdapter): WorkerAdapter {
  if (!/^[a-z][a-z0-9-]{2,63}$/.test(adapter.id)) throw new Error('Worker Adapter ID 格式无效。')
  if (typeof adapter.supports !== 'function' || typeof adapter.execute !== 'function') {
    throw new Error(`Worker Adapter ${adapter.id} 必须实现 supports 与 execute。`)
  }
  if (adapter.resumeStrategy !== undefined && !['restart', 'checkpoint'].includes(adapter.resumeStrategy)) {
    throw new Error(`Worker Adapter ${adapter.id} 的恢复策略无效。`)
  }
  return adapter
}
