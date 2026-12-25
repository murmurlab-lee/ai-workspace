import { apiClient } from '../../api/client'
import type { ApiIntegration, ApiProvider } from '../integrations/types'
import type {
  CompleteLeasedJobInput,
  FailLeasedJobInput,
  HeartbeatLeaseInput,
  LeasedJob,
  LeaseNextJobInput,
  ProgressLeasedJobInput,
  QueueFailureResult,
  QueueLease,
  QueueProgressResult,
} from './queue-service'
import type { ConfirmationInput, CreateJobRequest, Job } from './types'
import type { JobRepository } from './repository'

export interface JobDetailsInput {
  completionNotifyIds?: string[]
  projectId?: string | null
  project?: string
}

export interface ServerJobSnapshot {
  jobs: Job[]
  initialized: boolean
  activeLeases: number
  serverTime: string
}

export class ServerJobRepository implements JobRepository {
  getSnapshot() {
    return apiClient.request<ServerJobSnapshot>('/jobs')
  }

  async listJobs(): Promise<Job[]> {
    return (await this.getSnapshot()).jobs
  }

  getJob(jobId: string) {
    return apiClient.request<Job>(`/jobs/${encodeURIComponent(jobId)}`)
  }

  createJob(input: CreateJobRequest) {
    return apiClient.request<Job>('/jobs', { method: 'POST', body: JSON.stringify(input) })
  }

  confirmJob(jobId: string, input: ConfirmationInput) {
    return apiClient.request<Job>(`/jobs/${encodeURIComponent(jobId)}/confirm`, { method: 'POST', body: JSON.stringify(input) })
  }

  retryJob(jobId: string) {
    return apiClient.request<Job>(`/jobs/${encodeURIComponent(jobId)}/retry`, { method: 'POST', body: '{}' })
  }

  updateJob(job: Job) {
    return this.updateDetails(job.id, {
      completionNotifyIds: job.completionNotifyIds,
      projectId: job.projectId,
      project: job.project,
    })
  }

  updateDetails(jobId: string, input: JobDetailsInput) {
    return apiClient.request<Job>(`/jobs/${encodeURIComponent(jobId)}`, { method: 'PATCH', body: JSON.stringify(input) })
  }

  bootstrap(jobs: Job[], providers: ApiProvider[], integrations: ApiIntegration[]) {
    return apiClient.request<ServerJobSnapshot>('/jobs/bootstrap', {
      method: 'POST',
      body: JSON.stringify({ jobs, providers, integrations }),
    })
  }

  syncRouting(providers: ApiProvider[], integrations: ApiIntegration[]) {
    return apiClient.request<ServerJobSnapshot>('/jobs/routing', {
      method: 'PUT',
      body: JSON.stringify({ jobs: [], providers, integrations }),
    })
  }

  deleteProject(projectId: string, projectName: string) {
    return apiClient.request('/jobs/delete-project', {
      method: 'POST',
      body: JSON.stringify({ projectId, projectName }),
    })
  }

  renameProject(projectId: string, previousName: string, nextName: string) {
    return apiClient.request<Job[]>('/jobs/rename-project', {
      method: 'POST',
      body: JSON.stringify({ projectId, previousName, nextName }),
    })
  }

  reset(jobs: Job[], providers: ApiProvider[], integrations: ApiIntegration[]) {
    return apiClient.request<ServerJobSnapshot>('/jobs/reset', {
      method: 'POST',
      body: JSON.stringify({ jobs, providers, integrations }),
    })
  }

  leaseNext(input: LeaseNextJobInput) {
    return apiClient.request<LeasedJob | null>('/queue/lease-next', { method: 'POST', body: JSON.stringify(input) })
  }

  heartbeat(input: HeartbeatLeaseInput) {
    return apiClient.request<QueueLease>('/queue/heartbeat', { method: 'POST', body: JSON.stringify(input) })
  }

  progress(input: ProgressLeasedJobInput) {
    return apiClient.request<QueueProgressResult>('/queue/progress', { method: 'POST', body: JSON.stringify(input) })
  }

  complete(input: CompleteLeasedJobInput) {
    return apiClient.request<Job>('/queue/complete', { method: 'POST', body: JSON.stringify(input) })
  }

  fail(input: FailLeasedJobInput) {
    return apiClient.request<QueueFailureResult>('/queue/fail', { method: 'POST', body: JSON.stringify(input) })
  }
}

export const serverJobRepository = new ServerJobRepository()
