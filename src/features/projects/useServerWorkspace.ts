import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import type { ActivityRecord } from '../activity/types'
import type { Job } from '../jobs/types'
import type { AccessRole, Member } from '../members/types'
import type { TeamQuotaSettings } from '../usage/types'
import { serverWorkspaceRepository, type CreateServerMemberInput, type ServerWorkspaceSnapshot } from './server-repository'

const fallbackMember: Member = { id: 'loading', name: '正在读取', initials: '…', role: '', accessRole: 'member', used: 0, limit: 1, baseTasks: 0, lastActive: '' }

type ActivityInput = Pick<ActivityRecord, 'action' | 'message' | 'projectId' | 'jobId'>

export function useServerWorkspace(toast: (message: string) => void, enabled: boolean, initialMember?: Member | null) {
  const [snapshot, setSnapshot] = useState<ServerWorkspaceSnapshot>({
    currentMember: initialMember ?? fallbackMember,
    members: initialMember ? [initialMember] : [],
    projects: [],
    artifacts: [],
    notifications: [],
    activities: [],
    teamQuota: { totalLimit: 600, tokensPerPoint: 10000 },
  })
  const [workspaceLoading, setWorkspaceLoading] = useState(enabled)
  const [workspaceError, setWorkspaceError] = useState('')

  const refreshWorkspace = useCallback(async () => {
    if (!enabled) return
    try {
      const next = await serverWorkspaceRepository.getSnapshot()
      setSnapshot(next)
      setWorkspaceError('')
    } finally {
      setWorkspaceLoading(false)
    }
  }, [enabled])

  useEffect(() => {
    if (!enabled) return
    void refreshWorkspace().catch((reason) => {
      const message = reason instanceof Error ? reason.message : '服务端工作区读取失败。'
      setWorkspaceError(message)
      toast(message)
    })
  }, [enabled, refreshWorkspace, toast])

  const execute = useCallback(async <T,>(action: () => Promise<T>, message?: string) => {
    try {
      const result = await action()
      await refreshWorkspace()
      if (message) toast(message)
      return result
    } catch (reason) {
      const error = reason instanceof Error ? reason : new Error('服务端工作区操作失败。')
      toast(error.message)
      throw error
    }
  }, [refreshWorkspace, toast])

  const currentMember = snapshot.currentMember
  const isAdmin = currentMember.accessRole === 'admin'
  const visibleProjects = useMemo(() => snapshot.projects.filter((project) => !project.archivedAt), [snapshot.projects])
  const accessibleProjects = visibleProjects
  const archivedProjects = useMemo(() => isAdmin ? snapshot.projects.filter((project) => project.archivedAt) : [], [isAdmin, snapshot.projects])
  const canAccessProject = useCallback((projectId: string | null) => Boolean(projectId && snapshot.projects.some((project) => project.id === projectId)), [snapshot.projects])

  const createProject = useCallback(async (input: { name: string; description: string; memberIds: string[] }) => {
    const project = await execute(() => serverWorkspaceRepository.createProject(input), `项目“${input.name.trim()}”已创建`)
    return project
  }, [execute])
  const updateProject = useCallback(async (projectId: string, input: { name: string; description: string }) => {
    await execute(() => serverWorkspaceRepository.updateProject(projectId, input), '项目资料已更新')
  }, [execute])
  const setProjectArchived = useCallback(async (projectId: string, archived: boolean) => {
    await execute(() => serverWorkspaceRepository.setProjectArchived(projectId, archived), archived ? '项目已归档，任务与成果仍保留' : '项目已恢复')
  }, [execute])
  const deleteProject = useCallback(async (projectId: string) => {
    await execute(() => serverWorkspaceRepository.deleteProject(projectId), '项目及其任务、成果和文件已永久删除，额度记录已保留')
  }, [execute])
  const updateProjectMembers = useCallback(async (projectId: string, memberIds: string[]) => {
    await execute(() => serverWorkspaceRepository.updateProjectMembers(projectId, memberIds), '项目成员权限已更新')
  }, [execute])
  const updateMemberProjects = useCallback(async (memberId: string, projectIds: string[]) => {
    await execute(() => serverWorkspaceRepository.updateMemberProjects(memberId, projectIds), '成员项目权限已更新')
  }, [execute])
  const changeMemberRole = useCallback(async (memberId: string, role: AccessRole) => {
    await execute(() => serverWorkspaceRepository.changeMemberRole(memberId, role), '成员角色已更新')
  }, [execute])
  const createMember = useCallback(async (input: CreateServerMemberInput) => {
    return execute(() => serverWorkspaceRepository.createMember(input), `成员 ${input.displayName} 已创建`)
  }, [execute])
  const resetMemberPassword = useCallback(async (memberId: string, password: string) => {
    await execute(() => serverWorkspaceRepository.resetMemberPassword(memberId, password), '密码已重置，该成员的全部旧会话已退出')
  }, [execute])
  const deleteMember = useCallback(async (memberId: string) => {
    await execute(() => serverWorkspaceRepository.deleteMember(memberId), '成员及其登录会话、项目授权已永久删除')
  }, [execute])
  const updateTeamQuota = useCallback(async (settings: TeamQuotaSettings) => {
    await execute(() => serverWorkspaceRepository.updateTeamQuota(settings), '团队额度与 Token 参考换算已更新')
  }, [execute])
  const updateMemberQuota = useCallback(async (memberId: string, limit: number) => {
    await execute(() => serverWorkspaceRepository.updateMemberQuota(memberId, limit), `成员额度已调整为 ${limit} AI 点`)
  }, [execute])
  const recordActivity = useCallback(async (input: ActivityInput) => {
    await execute(() => serverWorkspaceRepository.recordActivity(input))
  }, [execute])
  const sendMentions = useCallback(async (job: Job, recipientIds: string[], _senderId: string, trigger: 'manual' | 'completion' = 'manual') => {
    await execute(() => serverWorkspaceRepository.sendMentions(job, recipientIds, trigger))
  }, [execute])
  const markNotificationRead = useCallback(async (notificationId: string) => {
    await execute(() => serverWorkspaceRepository.markNotificationRead(notificationId))
  }, [execute])
  const markAllNotificationsRead = useCallback(async () => {
    await execute(() => serverWorkspaceRepository.markAllNotificationsRead(), '所有 @ 提醒已标记为已读')
  }, [execute])
  const setMembers = useCallback<Dispatch<SetStateAction<Member[]>>>(() => undefined, [])
  const switchMember = useCallback(() => { throw new Error('Team 模式请使用账号登录，不能切换成员。') }, [])
  const resetWorkspace = useCallback(() => { throw new Error('Team 模式不提供演示数据重置。') }, [])

  return {
    ...snapshot,
    setMembers,
    visibleProjects,
    accessibleProjects,
    archivedProjects,
    isAdmin,
    canAccessProject,
    switchMember,
    createProject,
    updateProject,
    setProjectArchived,
    deleteProject,
    updateProjectMembers,
    updateMemberProjects,
    changeMemberRole,
    createMember,
    resetMemberPassword,
    deleteMember,
    sendMentions,
    markNotificationRead,
    markAllNotificationsRead,
    recordActivity,
    updateTeamQuota,
    updateMemberQuota,
    resetWorkspace,
    refreshWorkspace,
    workspaceLoading,
    workspaceError,
    isServer: true,
  }
}
