export const ACTIVITY_ACTIONS = [
  'project.created', 'project.updated', 'project.archived', 'project.restored', 'project.deleted', 'project.members_updated',
  'member.created', 'member.role_changed', 'member.projects_updated', 'member.password_reset', 'member.deleted',
  'job.moved', 'job.mentioned', 'job.completion_mentions_set',
  'quota.team_updated', 'quota.member_updated',
] as const

export type ActivityAction = typeof ACTIVITY_ACTIONS[number]

export interface ActivityRecord {
  id: string
  action: ActivityAction
  actorId: string
  actorName: string
  message: string
  projectId?: string | null
  jobId?: string
  createdAt: string
}
