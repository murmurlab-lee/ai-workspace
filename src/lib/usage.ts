import type { Member } from '../features/members/types'
import type { Job } from '../features/jobs/types'

export function memberTaskCount(member: Member, jobs: Job[]): number {
  return member.baseTasks + jobs.filter((job) => job.isNew && job.ownerId === member.id).length
}

export function totalTaskCount(members: Member[], jobs: Job[]): number {
  return members.reduce((sum, member) => sum + memberTaskCount(member, jobs), 0)
}

export function totalQuota(members: Member[], teamLimit?: number) {
  const allocated = members.reduce((sum, member) => sum + member.limit, 0)
  return {
    used: members.reduce((sum, member) => sum + member.used, 0),
    limit: teamLimit ?? allocated,
    allocated,
  }
}

export function skillCost(jobs: Job[], skillId: string): number {
  return jobs
    .filter((job) => job.skillId === skillId && job.status === 'completed')
    .reduce((sum, job) => sum + job.cost, 0)
}
