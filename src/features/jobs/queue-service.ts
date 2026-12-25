import type { Job } from './types'

/**
 * Server queue adapter boundary. Leasing must atomically enforce capacity,
 * rate limits, attempt ownership and idempotency. A browser timer is never
 * authoritative without a valid server lease.
 */

export interface EnqueueJobInput {
  jobId: string
  queueKey: string
  attempt: number
  reason: 'created' | 'confirmed' | 'retry'
  idempotencyKey: string
  notBefore?: string
}

export interface QueueTicket {
  jobId: string
  queueKey: string
  attempt: number
  enqueuedAt: string
}

export interface LeaseNextJobInput {
  workerId: string
  queueKeys: string[]
  leaseMs: number
  requestId: string
}

export interface QueueLease {
  jobId: string
  queueKey: string
  attempt: number
  leaseId: string
  workerId: string
  leasedAt: string
  expiresAt: string
}

export interface LeasedJob {
  lease: QueueLease
  job: Job
}

export interface HeartbeatLeaseInput {
  jobId: string
  leaseId: string
  workerId: string
  extendMs: number
}

export interface ProgressLeasedJobInput {
  jobId: string
  leaseId: string
  workerId: string
  attempt: number
  stepIndex: number
}

export interface QueueProgressResult {
  job: Job
  next: 'continue' | 'waiting' | 'complete'
}

export interface CompleteLeasedJobInput {
  jobId: string
  leaseId: string
  workerId: string
  idempotencyKey: string
}

export interface FailLeasedJobInput {
  jobId: string
  leaseId: string
  workerId: string
  idempotencyKey: string
  error: {
    code: string
    message: string
    retryable: boolean
  }
  retryAfterMs?: number
  /** 自动重试时从头执行或从真实检查点恢复；仅 retryable 失败使用。 */
  resumeStrategy?: 'restart' | 'checkpoint'
}

export interface QueueFailureResult {
  job: Job
  outcome: 'retry-scheduled' | 'failed'
  retryAt?: string
}

export interface JobQueueService {
  enqueue(input: EnqueueJobInput): Promise<QueueTicket>
  leaseNext(input: LeaseNextJobInput): Promise<LeasedJob | null>
  heartbeat(input: HeartbeatLeaseInput): Promise<QueueLease>
  progress(input: ProgressLeasedJobInput): Promise<QueueProgressResult>
  complete(input: CompleteLeasedJobInput): Promise<Job>
  fail(input: FailLeasedJobInput): Promise<QueueFailureResult>
}
