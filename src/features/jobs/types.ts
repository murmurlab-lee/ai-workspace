import type { MemberRef } from '../members/types'
import type { ConfirmationGate, SkillManifest, WorkflowStep } from '../../registry/types'

export type JobStatus = 'queued' | 'completed' | 'running' | 'waiting_confirmation' | 'failed'
export type JobEventName = 'job.queued' | 'job.started' | 'step.started' | 'step.progress' | 'confirmation.required' | 'artifact.created' | 'job.completed' | 'job.failed'

export interface JobEvent {
  id: string
  event: JobEventName
  stepId?: string
  progress: number
  message: string
  time: string
}

export interface JobExecutionState {
  version: 1
  confirmations: Record<string, Record<string, unknown>>
  data: Record<string, unknown>
}

export interface Job {
  id: string
  title: string
  skillId: string
  skillVersionId: string
  manifestSnapshot: SkillManifest
  ownerId: string
  owner: string
  projectId: string | null
  project: string
  createdAt: string
  updatedAt: string
  status: JobStatus
  progress: number
  cost: number
  currentStep: string
  currentStepIndex: number
  attempt: number
  summary: string
  inputSnapshot: Record<string, unknown>
  queueKey?: string
  queueProviderName?: string
  queuedAt?: string
  availableAt?: string
  startedAt?: string
  confirmationData?: Record<string, unknown>
  executionState?: JobExecutionState
  pendingGate?: ConfirmationGate
  events: JobEvent[]
  completionNotifyIds?: string[]
  isNew?: boolean
}

export interface CreateJobRequest {
  skillVersionId: string
  input: Record<string, unknown>
  projectId?: string | null
  owner: MemberRef
  queueKey?: string
  queueProviderName?: string
  manifest?: SkillManifest
  idempotencyKey?: string
}

export interface ConfirmationInput {
  decision: 'confirm' | 'revise'
  note?: string
  data?: Record<string, unknown>
}

export interface StepUpdate {
  step: WorkflowStep
  nextIndex: number
}
