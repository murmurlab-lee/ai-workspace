import type { CompleteLeasedJobInput, FailLeasedJobInput, HeartbeatLeaseInput, LeasedJob, LeaseNextJobInput, ProgressLeasedJobInput, QueueFailureResult, QueueLease, QueueProgressResult } from '../../src/features/jobs/queue-service.ts'
import type { Job } from '../../src/features/jobs/types.ts'
import type { FileRef } from '../../src/storage/types.ts'
import type { SkillArtifactOutput, SkillInputFile, SkillProviderContext } from '../../packages/skill-sdk/index.ts'

/** 本地与独立进程共用的 Worker 边界；Adapter 不需要感知传输方式。 */
export interface SkillWorkerGateway {
  leaseNext(input: LeaseNextJobInput, signal?: AbortSignal): Promise<LeasedJob | null>
  heartbeat(input: HeartbeatLeaseInput, signal?: AbortSignal): Promise<QueueLease>
  progress(input: ProgressLeasedJobInput, signal?: AbortSignal): Promise<QueueProgressResult>
  saveExecution(input: { jobId: string; leaseId: string; workerId: string; data: Record<string, unknown> }, signal?: AbortSignal): Promise<Job>
  complete(input: CompleteLeasedJobInput, generatedFiles: Readonly<Record<string, FileRef>>, signal?: AbortSignal): Promise<Job>
  fail(input: FailLeasedJobInput): Promise<QueueFailureResult>
  inputFiles(leased: LeasedJob, signal?: AbortSignal): Promise<SkillInputFile[]>
  providerContexts(leased: LeasedJob, signal?: AbortSignal): Promise<Record<string, SkillProviderContext> | undefined>
  uploadArtifacts(leased: LeasedJob, artifacts: readonly SkillArtifactOutput[], signal?: AbortSignal): Promise<Record<string, FileRef>>
}
