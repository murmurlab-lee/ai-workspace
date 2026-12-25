import { useCallback, useMemo } from 'react'
import { initialMembers, initialProjects } from '../../data/demo'
import { useLocalState } from '../../lib/local-state'
import { useRepositoryState } from '../../lib/repository-state'
import type { ActivityRecord } from '../activity/types'
import { localActivityRepository } from '../activity/repository'
import type { MentionNotification } from '../collaboration/types'
import { localNotificationRepository } from '../collaboration/repository'
import type { Job } from '../jobs/types'
import type { AccessRole, Member } from '../members/types'
import { localMemberRepository } from '../members/repository'
import { buildDemoMember } from '../members/demo'
import { normalizeMembers } from '../members/utils'
import { localProjectRepository } from './repository'
import { allocatedQuota, DEFAULT_TOKENS_PER_POINT, validateMemberQuotaLimit, validateTeamQuotaSettings } from '../usage/quota'
import { localTeamQuotaRepository } from '../usage/repository'
import type { TeamQuotaSettings } from '../usage/types'
import type { Project } from './types'
import { getRuntimeConfig } from '../../app/runtime-config'
import { useServerWorkspace } from './useServerWorkspace'
import type { CreateServerMemberInput } from './server-repository'

type ActivityInput = Pick<ActivityRecord, 'action' | 'message' | 'projectId' | 'jobId'>

const demoTeamQuota = (): TeamQuotaSettings => ({ totalLimit: allocatedQuota(initialMembers), tokensPerPoint: DEFAULT_TOKENS_PER_POINT })

function useDemoWorkspace(toast: (message: string) => void) {
  const [members, setMembers] = useRepositoryState(localMemberRepository, () => normalizeMembers(initialMembers))
  const [projects, setProjects] = useRepositoryState(localProjectRepository, () => initialProjects.map((project) => ({ ...project, memberIds: [...project.memberIds] })))
  const [notifications, setNotifications] = useRepositoryState(localNotificationRepository, () => [])
  const [activities, setActivities] = useRepositoryState(localActivityRepository, () => [])
  const [teamQuota, setTeamQuota] = useRepositoryState(localTeamQuotaRepository, demoTeamQuota)
  const [currentMemberId, setCurrentMemberId] = useLocalState<string>('atelier-demo-current-member-v1', () => 'member-linran')
  const currentMember = members.find((member) => member.id === currentMemberId) ?? members[0]
  const isAdmin = currentMember.accessRole === 'admin'
  const visibleProjects = useMemo(() => projects.filter((project) => !project.archivedAt && (isAdmin || project.memberIds.includes(currentMember.id))), [projects, isAdmin, currentMember.id])
  const accessibleProjects = useMemo(() => projects.filter((project) => isAdmin || (!project.archivedAt && project.memberIds.includes(currentMember.id))), [projects, isAdmin, currentMember.id])
  const archivedProjects = useMemo(() => isAdmin ? projects.filter((project) => project.archivedAt) : [], [projects, isAdmin])

  const recordActivity = useCallback((input: ActivityInput) => {
    const record: ActivityRecord = {
      ...input,
      id: `activity-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      actorId: currentMember.id,
      actorName: currentMember.name,
      createdAt: new Date().toISOString(),
    }
    setActivities((current) => [record, ...current].slice(0, 500))
  }, [currentMember, setActivities])

  const canAccessProject = useCallback((projectId: string | null) => {
    if (isAdmin) return true
    if (!projectId) return false
    return projects.some((project) => project.id === projectId && !project.archivedAt && project.memberIds.includes(currentMember.id))
  }, [isAdmin, projects, currentMember.id])

  const switchMember = useCallback((memberId: string) => {
    const member = members.find((item) => item.id === memberId)
    if (!member) return
    setCurrentMemberId(memberId)
    toast(`已切换为${member.name}`)
  }, [members, setCurrentMemberId, toast])

  const createProject = useCallback((input: { name: string; description: string; memberIds: string[] }) => {
    if (!isAdmin) throw new Error('只有管理员可以新建项目。')
    const name = input.name.trim()
    if (!name) throw new Error('请输入项目名称。')
    if (projects.some((project) => project.name === name && !project.archivedAt)) throw new Error('同名项目已存在。')
    const project: Project = {
      id: `project-${Date.now()}`,
      workspaceId: 'atelier-20',
      name,
      description: input.description.trim(),
      memberIds: input.memberIds.filter((memberId) => members.find((member) => member.id === memberId)?.accessRole === 'member'),
      createdBy: currentMember.id,
      createdAt: new Date().toISOString(),
    }
    setProjects((current) => [project, ...current])
    recordActivity({ action: 'project.created', message: `创建项目“${name}”`, projectId: project.id })
    toast(`项目“${name}”已创建`)
    return project
  }, [isAdmin, projects, members, currentMember.id, setProjects, recordActivity, toast])

  const updateProject = useCallback((projectId: string, input: { name: string; description: string }) => {
    if (!isAdmin) throw new Error('只有管理员可以编辑项目。')
    const name = input.name.trim()
    if (!name) throw new Error('请输入项目名称。')
    if (projects.some((project) => project.id !== projectId && project.name === name && !project.archivedAt)) throw new Error('同名项目已存在。')
    setProjects((current) => current.map((project) => project.id === projectId ? { ...project, name, description: input.description.trim() } : project))
    recordActivity({ action: 'project.updated', message: `更新项目资料“${name}”`, projectId })
    toast('项目资料已更新')
  }, [isAdmin, projects, setProjects, recordActivity, toast])

  const setProjectArchived = useCallback((projectId: string, archived: boolean) => {
    if (!isAdmin) throw new Error('只有管理员可以归档或恢复项目。')
    const project = projects.find((item) => item.id === projectId)
    if (!project) return
    setProjects((current) => current.map((item) => item.id === projectId ? { ...item, archivedAt: archived ? new Date().toISOString() : undefined } : item))
    recordActivity({ action: archived ? 'project.archived' : 'project.restored', message: `${archived ? '归档' : '恢复'}项目“${project.name}”`, projectId })
    toast(archived ? '项目已归档，任务与成果仍保留' : '项目已恢复')
  }, [isAdmin, projects, setProjects, recordActivity, toast])

  const deleteProject = useCallback((projectId: string) => {
    if (!isAdmin) throw new Error('只有管理员可以删除项目。')
    const project = projects.find((item) => item.id === projectId)
    if (!project) throw new Error('项目不存在。')
    setProjects((current) => current.filter((item) => item.id !== projectId))
    setNotifications((current) => current.filter((notification) => notification.projectId !== projectId))
    setActivities((current) => current.filter((activity) => activity.projectId !== projectId))
    recordActivity({ action: 'project.deleted', message: `永久删除项目“${project.name}”及其演示任务和成果；额度记录保留` })
    toast('项目及其演示任务、成果已永久删除，额度记录已保留')
  }, [isAdmin, projects, setProjects, setNotifications, setActivities, recordActivity, toast])

  const updateProjectMembers = useCallback((projectId: string, memberIds: string[]) => {
    if (!isAdmin) throw new Error('只有管理员可以调整项目成员。')
    setProjects((current) => current.map((project) => project.id === projectId ? { ...project, memberIds: memberIds.filter((id) => members.find((member) => member.id === id)?.accessRole === 'member') } : project))
    recordActivity({ action: 'project.members_updated', message: `更新项目成员授权（${memberIds.length} 名普通成员）`, projectId })
    toast('项目成员权限已更新')
  }, [isAdmin, members, setProjects, recordActivity, toast])

  const updateMemberProjects = useCallback((memberId: string, projectIds: string[]) => {
    if (!isAdmin) throw new Error('只有管理员可以调整项目权限。')
    const member = members.find((item) => item.id === memberId)
    if (!member || member.accessRole === 'admin') return
    const selected = new Set(projectIds)
    setProjects((current) => current.map((project) => ({
      ...project,
      memberIds: selected.has(project.id) ? Array.from(new Set([...project.memberIds, memberId])) : project.memberIds.filter((id) => id !== memberId),
    })))
    recordActivity({ action: 'member.projects_updated', message: `批量更新 ${member.name} 的项目权限（${projectIds.length} 个项目）` })
    toast(`${member.name}的项目权限已更新`)
  }, [isAdmin, members, setProjects, recordActivity, toast])

  const changeMemberRole = useCallback((memberId: string, role: AccessRole) => {
    if (!currentMember.isOwner) throw new Error('只有林然可以调整管理员人选。')
    const target = members.find((member) => member.id === memberId)
    if (!target || target.isOwner) return
    setMembers((current) => current.map((member) => member.id === memberId ? { ...member, accessRole: role } : member))
    setProjects((current) => current.map((project) => role === 'admin' ? { ...project, memberIds: project.memberIds.filter((id) => id !== memberId) } : project))
    recordActivity({ action: 'member.role_changed', message: `将 ${target.name} 调整为${role === 'admin' ? '管理员' : '成员'}` })
    toast(`${target.name}已调整为${role === 'admin' ? '管理员' : '成员'}`)
  }, [currentMember.isOwner, members, setMembers, setProjects, recordActivity, toast])

  const deleteMember = useCallback((memberId: string) => {
    if (!currentMember.isOwner) throw new Error('只有超级管理员可以删除成员。')
    const target = members.find((member) => member.id === memberId)
    if (!target) throw new Error('成员不存在。')
    if (target.isOwner || target.id === currentMember.id) throw new Error('超级管理员或当前登录账号不能被删除。')
    const hasHistory = projects.some((project) => project.createdBy === memberId)
      || activities.some((activity) => activity.actorId === memberId)
      || notifications.some((notification) => notification.senderId === memberId)
    if (hasHistory) throw new Error('该成员仍关联项目或操作记录，不能永久删除，以免破坏演示历史。')
    recordActivity({ action: 'member.deleted', message: `永久删除演示成员 ${target.name}` })
    setMembers((current) => current.filter((member) => member.id !== memberId))
    setProjects((current) => current.map((project) => ({ ...project, memberIds: project.memberIds.filter((id) => id !== memberId) })))
    setNotifications((current) => current.filter((notification) => notification.recipientId !== memberId))
    toast('演示成员及其项目授权已永久删除')
  }, [currentMember, members, projects, activities, notifications, recordActivity, setMembers, setProjects, setNotifications, toast])

  const sendMentions = useCallback((job: Job, recipientIds: string[], senderId: string, trigger: 'manual' | 'completion' = 'manual') => {
    const project = projects.find((item) => item.id === job.projectId)
    const allowedIds = new Set([...members.filter((member) => member.accessRole === 'admin').map((member) => member.id), ...(project?.memberIds ?? [])])
    const sender = members.find((member) => member.id === senderId)
    if (!sender) return
    const now = new Date().toISOString()
    setNotifications((current) => {
      const additions = Array.from(new Set(recipientIds))
        .filter((recipientId) => recipientId !== senderId && allowedIds.has(recipientId))
        .filter((recipientId) => !current.some((notification) => notification.jobId === job.id && notification.recipientId === recipientId && !notification.readAt))
        .map((recipientId, index): MentionNotification => ({
          id: `mention-${job.id}-${recipientId}-${Date.now()}-${index}`,
          jobId: job.id,
          jobTitle: job.title,
          projectId: job.projectId,
          projectName: job.project,
          senderId,
          senderName: sender.name,
          recipientId,
          trigger,
          createdAt: now,
        }))
      return [...additions, ...current]
    })
  }, [projects, members, setNotifications])

  const markNotificationRead = useCallback((notificationId: string) => {
    setNotifications((current) => current.map((notification) => notification.id === notificationId ? { ...notification, readAt: notification.readAt ?? new Date().toISOString() } : notification))
  }, [setNotifications])

  const markAllNotificationsRead = useCallback(() => {
    const now = new Date().toISOString()
    setNotifications((current) => current.map((notification) => notification.recipientId === currentMember.id ? { ...notification, readAt: notification.readAt ?? now } : notification))
    toast('所有 @ 提醒已标记为已读')
  }, [currentMember.id, setNotifications, toast])

  const updateTeamQuota = useCallback((settings: TeamQuotaSettings) => {
    if (!isAdmin) throw new Error('只有管理员可以调整团队额度。')
    const next = validateTeamQuotaSettings(settings, members)
    setTeamQuota(next)
    recordActivity({ action: 'quota.team_updated', message: `团队总额度调整为 ${next.totalLimit} AI 点，Token 参考值调整为 ${next.tokensPerPoint}` })
    toast('团队额度与 Token 参考换算已更新')
  }, [isAdmin, members, setTeamQuota, recordActivity, toast])

  const updateMemberQuota = useCallback((memberId: string, limit: number) => {
    if (!isAdmin) throw new Error('只有管理员可以调整成员额度。')
    const nextLimit = validateMemberQuotaLimit(memberId, limit, members, teamQuota.totalLimit)
    const member = members.find((item) => item.id === memberId)
    if (!member) return
    setMembers((current) => current.map((item) => item.id === memberId ? { ...item, limit: nextLimit } : item))
    recordActivity({ action: 'quota.member_updated', message: `将 ${member.name} 的额度调整为 ${nextLimit} AI 点` })
    toast(`${member.name} 的额度已调整为 ${nextLimit} AI 点`)
  }, [isAdmin, members, teamQuota.totalLimit, setMembers, recordActivity, toast])

  const resetWorkspace = useCallback(() => {
    setMembers(normalizeMembers(initialMembers))
    setProjects(initialProjects.map((project) => ({ ...project, memberIds: [...project.memberIds] })))
    setCurrentMemberId('member-linran')
    setNotifications([])
    setActivities([])
    setTeamQuota(demoTeamQuota())
  }, [setMembers, setProjects, setCurrentMemberId, setNotifications, setActivities, setTeamQuota])

  const createMember = useCallback((input: CreateServerMemberInput) => {
    if (!isAdmin) throw new Error('只有管理员可以新增成员。')
    const member = buildDemoMember(input, members, Boolean(currentMember.isOwner))
    setMembers((current) => [...current, member])
    setTeamQuota((current) => ({ ...current, totalLimit: current.totalLimit + member.limit }))
    recordActivity({ action: 'member.created', message: `新增演示成员 ${member.name}（${member.accessRole === 'admin' ? '管理员' : '成员'}）` })
    toast(`演示成员 ${member.name} 已创建，仅保存在当前浏览器`)
    return member
  }, [isAdmin, members, currentMember.isOwner, setMembers, setTeamQuota, recordActivity, toast])
  const resetMemberPassword = useCallback(async (memberId: string, password: string) => {
    void memberId
    void password
    throw new Error('Demo 模式没有真实登录密码；密码重置仅在 Team 模式开放。')
  }, [])
  const refreshWorkspace = useCallback(async () => undefined, [])

  return {
    members, setMembers, projects, artifacts: [], visibleProjects, accessibleProjects, archivedProjects, currentMember, isAdmin, canAccessProject,
    notifications, activities, teamQuota, switchMember, createProject, updateProject, setProjectArchived, deleteProject, updateProjectMembers, updateMemberProjects,
    changeMemberRole, createMember, resetMemberPassword, deleteMember, sendMentions, markNotificationRead, markAllNotificationsRead, recordActivity, updateTeamQuota, updateMemberQuota, resetWorkspace,
    refreshWorkspace, workspaceLoading: false, workspaceError: '', isServer: false,
  }
}

export function useWorkspace(toast: (message: string) => void, initialMember?: Member | null) {
  const teamMode = getRuntimeConfig().mode === 'team'
  const demo = useDemoWorkspace(toast)
  const server = useServerWorkspace(toast, teamMode, initialMember)
  return teamMode ? server : demo
}
