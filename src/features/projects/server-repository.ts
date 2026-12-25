import { apiClient } from '../../api/client'
import type { ActivityAction, ActivityRecord } from '../activity/types'
import type { Artifact } from '../artifacts/types'
import type { MentionNotification } from '../collaboration/types'
import type { Job } from '../jobs/types'
import type { AccessRole, Member } from '../members/types'
import type { TeamQuotaSettings } from '../usage/types'
import type { Project } from './types'

export interface ServerWorkspaceSnapshot {
  currentMember: Member
  members: Member[]
  projects: Project[]
  artifacts: Artifact[]
  notifications: MentionNotification[]
  activities: ActivityRecord[]
  teamQuota: TeamQuotaSettings
}

export interface CreateServerMemberInput {
  username: string
  displayName: string
  jobTitle: string
  password: string
  accessRole: AccessRole
}

export class ServerWorkspaceRepository {
  getSnapshot() {
    return apiClient.request<ServerWorkspaceSnapshot>('/workspace')
  }

  createProject(input: { name: string; description: string; memberIds: string[] }) {
    return apiClient.request<Project>('/projects', { method: 'POST', body: JSON.stringify(input) })
  }

  updateProject(projectId: string, input: { name: string; description: string }) {
    return apiClient.request(`/projects/${encodeURIComponent(projectId)}`, { method: 'PATCH', body: JSON.stringify(input) })
  }

  setProjectArchived(projectId: string, archived: boolean) {
    return apiClient.request(`/projects/${encodeURIComponent(projectId)}/archive`, { method: 'PUT', body: JSON.stringify({ archived }) })
  }

  deleteProject(projectId: string) {
    return apiClient.request(`/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' })
  }

  updateProjectMembers(projectId: string, memberIds: string[]) {
    return apiClient.request(`/projects/${encodeURIComponent(projectId)}/members`, { method: 'PUT', body: JSON.stringify({ memberIds }) })
  }

  updateMemberProjects(memberId: string, projectIds: string[]) {
    return apiClient.request(`/members/${encodeURIComponent(memberId)}/projects`, { method: 'PUT', body: JSON.stringify({ projectIds }) })
  }

  createMember(input: CreateServerMemberInput) {
    return apiClient.request<Member>('/members', { method: 'POST', body: JSON.stringify(input) })
  }

  changeMemberRole(memberId: string, accessRole: AccessRole) {
    return apiClient.request(`/members/${encodeURIComponent(memberId)}/role`, { method: 'PATCH', body: JSON.stringify({ accessRole }) })
  }

  resetMemberPassword(memberId: string, password: string) {
    return apiClient.request(`/members/${encodeURIComponent(memberId)}/password`, { method: 'PUT', body: JSON.stringify({ password }) })
  }

  deleteMember(memberId: string) {
    return apiClient.request(`/members/${encodeURIComponent(memberId)}`, { method: 'DELETE' })
  }

  updateTeamQuota(settings: TeamQuotaSettings) {
    return apiClient.request('/usage/team', { method: 'PUT', body: JSON.stringify(settings) })
  }

  updateMemberQuota(memberId: string, limit: number) {
    return apiClient.request(`/members/${encodeURIComponent(memberId)}/quota`, { method: 'PUT', body: JSON.stringify({ limit }) })
  }

  recordActivity(input: { action: ActivityAction; message: string; projectId?: string | null; jobId?: string }) {
    return apiClient.request('/activities', { method: 'POST', body: JSON.stringify(input) })
  }

  sendMentions(job: Job, recipientIds: string[], trigger: 'manual' | 'completion') {
    return apiClient.request('/notifications', { method: 'POST', body: JSON.stringify({ jobId: job.id, recipientIds, trigger }) })
  }

  markNotificationRead(notificationId: string) {
    return apiClient.request(`/notifications/${encodeURIComponent(notificationId)}/read`, { method: 'PUT', body: '{}' })
  }

  markAllNotificationsRead() {
    return apiClient.request('/notifications/read-all', { method: 'PUT', body: '{}' })
  }
}

export const serverWorkspaceRepository = new ServerWorkspaceRepository()
