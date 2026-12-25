import type { ApiIntegration, ApiProvider } from '../integrations/types'
import type { Job } from './types'

export const LOCAL_QUEUE_KEY = 'local'
const LOCAL_CONCURRENCY = 2
const LOCAL_REQUESTS_PER_MINUTE = 120

export function queueKeyForJob(job: Job, integrations: ApiIntegration[]) {
  return job.queueKey ?? integrations.find((integration) => integration.skillId === job.skillId)?.providerId ?? LOCAL_QUEUE_KEY
}

export function queueProviderName(job: Job, integrations: ApiIntegration[], providers: ApiProvider[]) {
  const key = queueKeyForJob(job, integrations)
  return job.queueProviderName ?? providers.find((provider) => provider.id === key)?.name ?? '本地 Registry'
}

export function queueLimitForKey(queueKey: string, providers: ApiProvider[]) {
  return queueKey === LOCAL_QUEUE_KEY ? LOCAL_CONCURRENCY : Math.max(1, providers.find((provider) => provider.id === queueKey)?.maxConcurrent ?? 1)
}

export function queueRateForKey(queueKey: string, providers: ApiProvider[]) {
  return queueKey === LOCAL_QUEUE_KEY ? LOCAL_REQUESTS_PER_MINUTE : Math.max(1, providers.find((provider) => provider.id === queueKey)?.requestsPerMinute ?? 60)
}

export function queuePositionFor(job: Job, jobs: Job[], integrations: ApiIntegration[]) {
  if (job.status !== 'queued') return null
  const key = queueKeyForJob(job, integrations)
  const queue = jobs.filter((item) => item.status === 'queued' && queueKeyForJob(item, integrations) === key).sort(queuedOrder)
  const index = queue.findIndex((item) => item.id === job.id)
  return index >= 0 ? index + 1 : null
}

export function queueStatsForKey(queueKey: string, jobs: Job[], integrations: ApiIntegration[], providers: ApiProvider[]) {
  const routed = jobs.filter((job) => queueKeyForJob(job, integrations) === queueKey)
  return {
    running: routed.filter((job) => job.status === 'running').length,
    queued: routed.filter((job) => job.status === 'queued').length,
    limit: queueLimitForKey(queueKey, providers),
    rpm: queueRateForKey(queueKey, providers),
  }
}

function queuedOrder(a: Job, b: Job) {
  return (a.queuedAt ?? a.createdAt).localeCompare(b.queuedAt ?? b.createdAt) || a.id.localeCompare(b.id)
}

export interface QueueDispatch {
  job: Job
  queueKey: string
  providerName: string
}

export function createDispatchPlan(jobs: Job[], integrations: ApiIntegration[], providers: ApiProvider[], now = new Date()): QueueDispatch[] {
  const running = new Map<string, number>()
  const recentStarts = new Map<string, number>()
  const cutoff = now.getTime() - 60_000
  for (const job of jobs) {
    const key = queueKeyForJob(job, integrations)
    if (job.status === 'running') running.set(key, (running.get(key) ?? 0) + 1)
    if (job.startedAt && new Date(job.startedAt).getTime() >= cutoff) recentStarts.set(key, (recentStarts.get(key) ?? 0) + 1)
  }

  const dispatches: QueueDispatch[] = []
  const queued = jobs.filter((job) => job.status === 'queued').sort(queuedOrder)
  for (const job of queued) {
    const queueKey = queueKeyForJob(job, integrations)
    const active = running.get(queueKey) ?? 0
    const recent = recentStarts.get(queueKey) ?? 0
    if (active >= queueLimitForKey(queueKey, providers) || recent >= queueRateForKey(queueKey, providers)) continue
    running.set(queueKey, active + 1)
    recentStarts.set(queueKey, recent + 1)
    dispatches.push({ job, queueKey, providerName: queueProviderName(job, integrations, providers) })
  }
  return dispatches
}
