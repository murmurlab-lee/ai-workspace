import { apiClient } from './client'
import type { ActivityRecord } from '../features/activity/types'
import type { MentionNotification } from '../features/collaboration/types'
import type { AccessRole, Member } from '../features/members/types'
import type { Project } from '../features/projects/types'

export interface ProjectInput {
  name: string
  description: string
  memberIds: string[]
}

export interface WorkspaceSnapshot {
  projects: Project[]
  members: Member[]
  notifications: MentionNotification[]
  activities: ActivityRecord[]
}

/**
 * HTTP contract for the future workspace backend. The demo deliberately keeps
 * using local repositories; no method is called until a remote adapter is enabled.
 * Authorization and project visibility must be enforced again by the server.
 */
export class WorkspaceApi {
  getWorkspace() {
    return apiClient.request<WorkspaceSnapshot>('/workspace')
  }

  listProjects() {
    return apiClient.request<Project[]>('/projects')
  }

  createProject(input: ProjectInput) {
    return apiClient.request<Project>('/projects', { method: 'POST', body: JSON.stringify(input) })
  }

  updateProject(projectId: string, input: Pick<ProjectInput, 'name' | 'description'>) {
    return apiClient.request<Project>(`/projects/${encodeURIComponent(projectId)}`, { method: 'PATCH', body: JSON.stringify(input) })
  }

  setProjectArchived(projectId: string, archived: boolean) {
    return apiClient.request<Project>(`/projects/${encodeURIComponent(projectId)}/archive`, { method: 'PUT', body: JSON.stringify({ archived }) })
  }

  updateProjectMembers(projectId: string, memberIds: string[]) {
    return apiClient.request<Project>(`/projects/${encodeURIComponent(projectId)}/members`, { method: 'PUT', body: JSON.stringify({ memberIds }) })
  }

  listMembers() {
    return apiClient.request<Member[]>('/members')
  }

  updateMemberRole(memberId: string, accessRole: AccessRole) {
    return apiClient.request<Member>(`/members/${encodeURIComponent(memberId)}/role`, { method: 'PUT', body: JSON.stringify({ accessRole }) })
  }

  updateMemberProjects(memberId: string, projectIds: string[]) {
    return apiClient.request<Project[]>(`/members/${encodeURIComponent(memberId)}/projects`, { method: 'PUT', body: JSON.stringify({ projectIds }) })
  }

  listNotifications() {
    return apiClient.request<MentionNotification[]>('/notifications')
  }

  markNotificationRead(notificationId: string) {
    return apiClient.request<MentionNotification>(`/notifications/${encodeURIComponent(notificationId)}/read`, { method: 'PUT' })
  }

  markAllNotificationsRead() {
    return apiClient.request<MentionNotification[]>('/notifications/read-all', { method: 'PUT' })
  }

  listActivities(filters: { projectId?: string; jobId?: string } = {}) {
    const params = new URLSearchParams()
    if (filters.projectId) params.set('projectId', filters.projectId)
    if (filters.jobId) params.set('jobId', filters.jobId)
    const suffix = params.size ? `?${params.toString()}` : ''
    return apiClient.request<ActivityRecord[]>(`/activities${suffix}`)
  }
}

export const workspaceApi = new WorkspaceApi()
