import { createInitialJobs, projectIdForName } from '../../data/demo'
import { localRegistry } from '../../registry/local'
import type { ConfirmationInput, CreateJobRequest, Job } from './types'
import type { JobRepository } from './repository'
import { interpolate, projectFromInput, summarizeInput } from './utils'

const STORAGE_KEY = 'atelier-demo-jobs-v3'

export class LocalJobRepository implements JobRepository {
  readSnapshot(): Job[] {
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (saved) {
        const jobs = (JSON.parse(saved) as Job[]).map((job) => job.projectId ? job : { ...job, projectId: projectIdForName(job.project) })
        this.write(jobs)
        return jobs
      }
    } catch {
      // Fall back to a clean local demo data set.
    }
    const jobs = createInitialJobs()
    this.write(jobs)
    return jobs
  }

  private write(jobs: Job[]) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(jobs))
    } catch {
      // Keep the in-memory workflow usable when browser storage is unavailable.
    }
  }

  async listJobs(): Promise<Job[]> {
    return this.readSnapshot()
  }

  async getJob(jobId: string): Promise<Job> {
    const job = this.readSnapshot().find((item) => item.id === jobId)
    if (!job) throw new Error(`任务 ${jobId} 不存在。`)
    return job
  }

  async createJob(input: CreateJobRequest): Promise<Job> {
    const version = await localRegistry.getVersion(input.skillVersionId)
    const manifest = version.manifest
    const jobs = this.readSnapshot()
    const id = `A-${Math.max(...jobs.map((job) => Number(job.id.slice(2))), 1040) + 1}`
    const now = new Date().toISOString()
    const job: Job = {
      id,
      title: interpolate(manifest.job_title_template, input.input),
      skillId: manifest.name,
      skillVersionId: version.id,
      manifestSnapshot: manifest,
      ownerId: input.owner.id,
      owner: input.owner.name,
      projectId: input.projectId ?? null,
      project: projectFromInput(manifest, input.input),
      createdAt: now,
      updatedAt: now,
      status: 'queued',
      progress: 0,
      cost: 0,
      currentStep: '等待 API 执行名额',
      currentStepIndex: 0,
      attempt: 0,
      summary: summarizeInput(manifest, input.input),
      inputSnapshot: input.input,
      queueKey: input.queueKey ?? 'local',
      queueProviderName: input.queueProviderName ?? '本地 Registry',
      queuedAt: now,
      isNew: true,
      events: [{ id: `${id}-queued`, event: 'job.queued', progress: 0, message: `任务已进入 ${input.queueProviderName ?? '本地 Registry'} 队列`, time: now }],
    }
    this.write([job, ...jobs])
    return job
  }

  async confirmJob(jobId: string, input: ConfirmationInput): Promise<Job> {
    const job = await this.getJob(jobId)
    if (job.status !== 'waiting_confirmation') throw new Error('任务当前不需要确认。')
    const nextIndex = job.currentStepIndex + 1
    const nextStep = job.manifestSnapshot.workflow[nextIndex]
    const now = new Date().toISOString()
    const confirmed: Job = {
      ...job,
      status: 'queued',
      currentStepIndex: nextIndex,
      currentStep: '等待 API 执行名额',
      confirmationData: { ...input, confirmedAt: now },
      pendingGate: undefined,
      queuedAt: now,
      startedAt: undefined,
      attempt: job.attempt + 1,
      updatedAt: now,
      events: [...job.events, { id: `${jobId}-confirmed-${now}`, event: 'job.queued' as const, stepId: nextStep?.id, progress: job.progress, message: '用户已确认，重新进入执行队列', time: now }],
    }
    this.write(this.readSnapshot().map((item) => item.id === jobId ? confirmed : item))
    return confirmed
  }

  async retryJob(jobId: string): Promise<Job> {
    const job = await this.getJob(jobId)
    if (job.status !== 'failed') throw new Error('只有失败任务可以重试。')
    const now = new Date().toISOString()
    const retry: Job = {
      ...job,
      status: 'queued',
      progress: 0,
      cost: 0,
      currentStepIndex: 0,
      currentStep: '等待 API 执行名额',
      pendingGate: undefined,
      queuedAt: now,
      startedAt: undefined,
      attempt: job.attempt + 1,
      updatedAt: now,
      events: [...job.events, { id: `${jobId}-retry-${now}`, event: 'job.queued', progress: 0, message: `第 ${job.attempt + 2} 次运行已进入队列`, time: now }],
    }
    this.write(this.readSnapshot().map((item) => item.id === jobId ? retry : item))
    return retry
  }

  async updateJob(job: Job): Promise<Job> {
    this.write(this.readSnapshot().map((item) => item.id === job.id ? job : item))
    return job
  }

  async deleteProject(projectId: string, projectName: string): Promise<void> {
    const jobs = this.readSnapshot()
    const belongsToProject = (job: Job) => job.projectId === projectId || (!job.projectId && job.project === projectName)
    if (jobs.some((job) => belongsToProject(job) && ['queued', 'running', 'waiting_confirmation'].includes(job.status))) {
      throw new Error('项目仍有排队、运行或待确认任务，请先等待任务结束，再删除项目。')
    }
    this.write(jobs.filter((job) => !belongsToProject(job)))
  }

  async reset(): Promise<void> {
    this.write(createInitialJobs())
  }
}

export const localJobRepository = new LocalJobRepository()
