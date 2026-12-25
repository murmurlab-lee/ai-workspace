import { ApiError } from '../../api/client'
import type { Job } from './types'
import type { LeasedJob, QueueLease } from './queue-service'
import { serverJobRepository } from './server-repository'

const LEASE_MS = 15_000
const HEARTBEAT_MS = 5_000

interface WorkerEntry {
  lease: QueueLease
  job: Job
  stepTimer?: number
  heartbeatTimer?: number
  executing: boolean
}

interface WorkerCallbacks {
  onChanged: () => Promise<void>
  onCompleted: (job: Job) => Promise<void>
  onError: (reason: unknown) => void
}

function requestId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export class BrowserJobWorker {
  private readonly workerId = `browser-${requestId()}`
  private readonly callbacks: WorkerCallbacks
  private readonly active = new Map<string, WorkerEntry>()
  private queueKeys = ['local']
  private pollTimer: number | undefined
  private started = false
  private polling = false

  constructor(callbacks: WorkerCallbacks) {
    this.callbacks = callbacks
  }

  setQueueKeys(queueKeys: string[]) {
    this.queueKeys = [...new Set(['local', ...queueKeys])]
  }

  start() {
    if (this.started) return
    this.started = true
    void this.tick()
    this.pollTimer = window.setInterval(() => { void this.tick() }, 1_000)
  }

  stop() {
    this.started = false
    if (this.pollTimer !== undefined) window.clearInterval(this.pollTimer)
    this.pollTimer = undefined
    for (const jobId of [...this.active.keys()]) this.stopEntry(jobId)
  }

  private async tick() {
    if (!this.started || this.polling) return
    this.polling = true
    let leased = false
    try {
      for (let count = 0; count < 8; count += 1) {
        const result = await serverJobRepository.leaseNext({
          workerId: this.workerId,
          queueKeys: this.queueKeys,
          leaseMs: LEASE_MS,
          requestId: requestId(),
        })
        if (!result) break
        if (this.active.has(result.job.id)) continue
        this.startEntry(result)
        leased = true
      }
      if (leased) await this.callbacks.onChanged()
    } catch (reason) {
      this.callbacks.onError(reason)
    } finally {
      this.polling = false
    }
  }

  private startEntry(result: LeasedJob) {
    const entry: WorkerEntry = { lease: result.lease, job: result.job, executing: false }
    this.active.set(result.job.id, entry)
    entry.heartbeatTimer = window.setInterval(() => { void this.heartbeat(entry) }, HEARTBEAT_MS)
    this.scheduleStep(entry)
  }

  private scheduleStep(entry: WorkerEntry) {
    if (!this.started || !this.active.has(entry.job.id)) return
    const step = entry.job.manifestSnapshot.workflow[entry.job.currentStepIndex]
    entry.stepTimer = window.setTimeout(() => { void this.executeStep(entry) }, step?.duration_ms ?? 0)
  }

  private async heartbeat(entry: WorkerEntry) {
    if (!this.started || !this.active.has(entry.job.id)) return
    try {
      entry.lease = await serverJobRepository.heartbeat({
        jobId: entry.job.id,
        leaseId: entry.lease.leaseId,
        workerId: this.workerId,
        extendMs: LEASE_MS,
      })
    } catch (reason) {
      this.stopEntry(entry.job.id)
      await this.handleError(reason)
    }
  }

  private async executeStep(entry: WorkerEntry) {
    if (entry.executing || !this.started || !this.active.has(entry.job.id)) return
    entry.executing = true
    try {
      const result = await serverJobRepository.progress({
        jobId: entry.job.id,
        leaseId: entry.lease.leaseId,
        workerId: this.workerId,
        attempt: entry.job.attempt,
        stepIndex: entry.job.currentStepIndex,
      })
      if (result.next === 'waiting') {
        this.stopEntry(entry.job.id)
        await this.callbacks.onChanged()
        return
      }
      if (result.next === 'complete') {
        const completed = await serverJobRepository.complete({
          jobId: entry.job.id,
          leaseId: entry.lease.leaseId,
          workerId: this.workerId,
          idempotencyKey: `${entry.lease.leaseId}:complete`,
        })
        this.stopEntry(entry.job.id)
        await this.callbacks.onCompleted(completed)
        await this.callbacks.onChanged()
        return
      }
      entry.job = result.job
      entry.executing = false
      await this.callbacks.onChanged()
      this.scheduleStep(entry)
    } catch (reason) {
      this.stopEntry(entry.job.id)
      await this.handleError(reason)
    }
  }

  private async handleError(reason: unknown) {
    if (!(reason instanceof ApiError && reason.status === 409)) this.callbacks.onError(reason)
    await this.callbacks.onChanged()
  }

  private stopEntry(jobId: string) {
    const entry = this.active.get(jobId)
    if (!entry) return
    if (entry.stepTimer !== undefined) window.clearTimeout(entry.stepTimer)
    if (entry.heartbeatTimer !== undefined) window.clearInterval(entry.heartbeatTimer)
    this.active.delete(jobId)
  }
}
