import type { ConfirmationInput, CreateJobRequest, Job } from './types'

export interface JobRepository {
  listJobs(): Promise<Job[]>
  getJob(jobId: string): Promise<Job>
  createJob(input: CreateJobRequest): Promise<Job>
  confirmJob(jobId: string, input: ConfirmationInput): Promise<Job>
  retryJob(jobId: string): Promise<Job>
  updateJob(job: Job): Promise<Job>
}
