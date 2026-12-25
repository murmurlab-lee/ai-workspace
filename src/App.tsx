import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, CheckCircle2, Database, X } from 'lucide-react'
import { Navigate, useLocation, useNavigate } from 'react-router'
import { viewFromPath, viewPaths } from './app/routes'
import { adminViews } from './app/navigation'
import './App.css'
import type { View } from './app/types'
import { Sidebar } from './components/layout/Sidebar'
import { AboutWorkspaceContent } from './components/layout/AboutWorkspaceContent'
import { Topbar } from './components/layout/Topbar'
import { Modal } from './components/common/Modal'
import { ConfirmDialog } from './components/common/ConfirmDialog'
import { SkillGlyph } from './components/common/SkillGlyph'
import { SchemaForm } from './features/jobs/SchemaForm'
import { TaskDetail } from './features/jobs/TaskDetail'
import { LightingTaskDetail } from './features/jobs/LightingTaskDetail'
import { PdfHtmlTaskDetail } from './features/jobs/PdfHtmlTaskDetail'
import { CadDetailTaskDetail } from './features/jobs/CadDetailTaskDetail'
import { useJobCenter } from './features/jobs/useJobCenter'
import { queueKeyForJob, queueLimitForKey, queuePositionFor } from './features/jobs/queue'
import type { Job } from './features/jobs/types'
import { ArtifactDetail } from './features/artifacts/ArtifactDetail'
import { AtlasNodeDetail } from './features/artifacts/AtlasNodeDetail'
import type { Artifact, AtlasNode } from './features/artifacts/types'
import type { MentionNotification } from './features/collaboration/types'
import { NotificationList } from './features/collaboration/NotificationList'
import { useWorkspace } from './features/projects/useWorkspace'
import { MemberAccessForm, ProjectCreateForm, ProjectEditForm, ProjectMembersForm } from './features/projects/ProjectForms'
import type { Project } from './features/projects/types'
import { HomePage } from './pages/HomePage'
import { ProjectsPage } from './pages/ProjectsPage'
import { ProjectDetailPage } from './pages/ProjectDetailPage'
import { TasksPage } from './pages/TasksPage'
import { AssetsPage } from './pages/AssetsPage'
import { AtlasPage } from './pages/AtlasPage'
import { SkillsPage } from './pages/SkillsPage'
import { UsagePage } from './pages/UsagePage'
import { MembersPage } from './pages/MembersPage'
import { SearchPage } from './pages/SearchPage'
import { PersonalPage } from './pages/PersonalPage'
import { ApiIntegrationsPage } from './pages/ApiIntegrationsPage'
import { StorageManagementPage } from './pages/StorageManagementPage'
import { ApiProviderForm } from './features/integrations/ApiProviderForm'
import { useIntegrations } from './features/integrations/useIntegrations'
import type { ApiProvider, ApiProviderInput } from './features/integrations/types'
import { SkillCreateForm } from './registry/SkillCreateForm'
import type { SourceBundle } from './registry/source-analysis'
import type { CreateSkillInput, SkillManifest, SkillReviewStatus, SkillSummary } from './registry/types'
import { useRegistry } from './registry/useRegistry'
import { getSkillExecutionStatus } from './registry/execution'
import { canRunSkill, getNewTaskSkills } from './registry/task-options'
import { downloadCsv } from './lib/csv'
import { monthFileSuffix } from './lib/date'
import { memberTaskCount } from './lib/usage'
import { getRuntimeConfig } from './app/runtime-config'
import { useAuth } from './features/auth/useAuth'
import { AuthPage } from './features/auth/AuthPage'
import { TeamActivationPending } from './components/layout/TeamActivationCard'
import type { Member } from './features/members/types'
import { MemberCreateForm } from './features/members/MemberCreateForm'
import { MemberPasswordResetForm } from './features/members/MemberPasswordResetForm'
import type { CreateServerMemberInput } from './features/projects/server-repository'

function WorkspaceApp({ initialMember, workspaceName, onLogout }: { initialMember: Member | null; workspaceName: string; onLogout: () => Promise<void> }) {
  const teamMode = getRuntimeConfig().mode === 'team'
  const location = useLocation()
  const routerNavigate = useNavigate()
  const view = viewFromPath(location.pathname)
  const pathParts = location.pathname.split('/').filter(Boolean)
  const activeProjectId = view === 'projects' ? pathParts[1] ?? null : null
  const selectedJobId = view === 'tasks' ? pathParts[1] ?? null : null
  const selectedArtifactId = view === 'assets' ? pathParts[1] ?? null : null
  const [toast, setToast] = useState('')
  const [query, setQuery] = useState(() => new URLSearchParams(location.search).get('q') ?? '')
  const searchQuery = view === 'search' ? new URLSearchParams(location.search).get('q') ?? '' : query
  const [mobileNav, setMobileNav] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [confirmation, setConfirmation] = useState<{ title: string; description: string; confirmLabel: string; danger?: boolean; onConfirm: () => void | Promise<void> } | null>(null)
  const [skillChooser, setSkillChooser] = useState(false)
  const [activeSkillId, setActiveSkillId] = useState<string | null>(null)
  const [projectCreateOpen, setProjectCreateOpen] = useState(false)
  const [projectEditOpen, setProjectEditOpen] = useState(false)
  const [projectMembersOpen, setProjectMembersOpen] = useState(false)
  const [memberAccessMemberId, setMemberAccessMemberId] = useState<string | null>(null)
  const [memberCreateOpen, setMemberCreateOpen] = useState(false)
  const [passwordResetMemberId, setPasswordResetMemberId] = useState<string | null>(null)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [selectedNode, setSelectedNode] = useState<AtlasNode | null>(null)
  const [taskOwner, setTaskOwner] = useState('all')
  const [apiEditor, setApiEditor] = useState<ApiProvider | 'new' | null>(null)
  const [skillCreateOpen, setSkillCreateOpen] = useState(false)
  const { skills, loading: registryLoading, error: registryError, createSkill, renameSkill, reviewSkill, publishSkill, disableSkill, restoreSkill, deleteSkill, refresh: refreshRegistry } = useRegistry(teamMode)
  const {
    members, setMembers, projects, artifacts: workspaceArtifacts, visibleProjects, accessibleProjects, archivedProjects, currentMember, isAdmin, canAccessProject, notifications, activities, teamQuota,
    switchMember, createProject, updateProject, setProjectArchived, deleteProject, updateProjectMembers, updateMemberProjects, changeMemberRole, createMember, resetMemberPassword, deleteMember,
    sendMentions, markNotificationRead, markAllNotificationsRead, recordActivity, updateTeamQuota, updateMemberQuota, resetWorkspace,
    refreshWorkspace, workspaceLoading, workspaceError,
  } = useWorkspace(setToast, initialMember)
  const {
    integrations, providers: apiProviders, routes: providerRoutes, saveProvider, setProviderDisabled, deleteProvider: deleteApiProvider, testProvider, bindSkill,
    loading: integrationsLoading, error: integrationsError,
  } = useIntegrations(teamMode, isAdmin, skills)
  const loading = registryLoading || workspaceLoading || integrationsLoading
  const error = workspaceError || registryError || integrationsError
  const onCompleted = useCallback(async (job: Job) => {
    // Team 完成提醒由服务端完成事务生成；浏览器仅刷新读取结果。
    if (teamMode) {
      await refreshWorkspace()
      return
    }
    if (job.completionNotifyIds?.length) await sendMentions(job, job.completionNotifyIds, job.ownerId, 'completion')
  }, [sendMentions, refreshWorkspace, teamMode])
  const {
    jobs, artifacts: localArtifacts, atlasNodes, queueMode, submitJob, confirmJob, retryJob, setCompletionNotifications, moveJob, renameProject, removeProjectData, resetDemo,
  } = useJobCenter(setToast, { setMembers, currentMember, onCompleted, integrations, providers: apiProviders, canRunWorker: !teamMode || (isAdmin && !integrationsLoading && !integrationsError) })
  const artifacts = teamMode ? workspaceArtifacts : localArtifacts

  const visibleJobs = jobs.filter((job) => canAccessProject(job.projectId) || (!job.projectId && visibleProjects.some((project) => project.name === job.project)))
  const visibleArtifacts = artifacts.filter((artifact) => canAccessProject(artifact.projectId) || (!artifact.projectId && visibleProjects.some((project) => project.name === artifact.project)))
  const visibleJobIds = new Set(visibleJobs.map((job) => job.id))
  const visibleAtlasNodes = atlasNodes.filter((node) => isAdmin || visibleJobIds.has(node.jobId))
  const activeProject = accessibleProjects.find((project) => project.id === activeProjectId) ?? null
  const memberAccessMember = members.find((member) => member.id === memberAccessMemberId) ?? null
  const passwordResetMember = members.find((member) => member.id === passwordResetMemberId) ?? null
  const selectedJob = visibleJobs.find((job) => job.id === selectedJobId) ?? null
  const selectedArtifact = visibleArtifacts.find((artifact) => artifact.id === selectedArtifactId) ?? null
  const activeSkill = skills.find((skill) => skill.id === activeSkillId) ?? null
  const activeVersion = activeSkill && canRunSkill(activeSkill, teamMode) ? activeSkill.latestVersion : null
  const newTaskSkills = getNewTaskSkills(skills)
  const runnableSkills = newTaskSkills.filter((skill) => canRunSkill(skill, teamMode))
  const runningJobs = visibleJobs.filter((job) => job.status === 'queued' || job.status === 'running' || job.status === 'waiting_confirmation').length
  const currentNotifications = notifications.filter((notification) => notification.recipientId === currentMember.id && canAccessProject(notification.projectId))
  const unreadCount = currentNotifications.filter((notification) => !notification.readAt).length
  const selectedProject = projects.find((project) => project.id === selectedJob?.projectId) ?? projects.find((project) => project.name === selectedJob?.project) ?? null
  const selectedProjectMembers = members.filter((member) => member.id !== currentMember.id && (member.accessRole === 'admin' || selectedProject?.memberIds.includes(member.id)))
  const projectJobs = activeProject ? visibleJobs.filter((job) => job.projectId === activeProject.id || (!job.projectId && job.project === activeProject.name)) : []
  const projectArtifacts = activeProject ? visibleArtifacts.filter((artifact) => artifact.projectId === activeProject.id || (!artifact.projectId && artifact.project === activeProject.name)) : []
  const personalJobs = visibleJobs.filter((job) => job.ownerId === currentMember.id)
  const personalArtifacts = visibleArtifacts.filter((artifact) => artifact.ownerId === currentMember.id)

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 2600)
    return () => window.clearTimeout(timer)
  }, [toast])

  const navigate = (next: View) => {
    if (!isAdmin && adminViews.includes(next)) { setToast('当前成员没有管理权限'); return }
    routerNavigate(viewPaths[next])
    setMobileNav(false)
    setQuery('')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const openProject = (project: Project) => {
    routerNavigate(`/projects/${project.id}`)
    setQuery('')
  }

  const openJob = (job: Job) => routerNavigate(`/tasks/${encodeURIComponent(job.id)}`)
  const openArtifact = (artifact: Artifact) => routerNavigate(`/artifacts/${encodeURIComponent(artifact.id)}`)

  const emptyProjectMessage = isAdmin ? '请先创建项目空间。' : '请先由管理员为你开通项目权限'

  const openSkill = (skillId: string) => {
    if (!visibleProjects.length) { setToast(emptyProjectMessage); return }
    const skill = skills.find((item) => item.id === skillId)
    if (!skill || skill.registryStatus !== 'published') { setToast('这个 Skill 不存在、尚未发布或已卸载，不能新建任务'); return }
    if (teamMode && skill?.adapterStatus !== 'ready') { setToast('这个 Skill 尚未接入真实服务端 Worker，不能新建任务'); return }
    setSkillChooser(false)
    setActiveSkillId(skillId)
  }

  const openSkillChooser = async () => {
    if (!visibleProjects.length) { setToast(emptyProjectMessage); return }
    if (teamMode) {
      try { await refreshRegistry() } catch { setToast('Skill 列表刷新失败，请稍后重试。'); return }
    }
    setSkillChooser(true)
  }

  const openAtlasSkill = () => {
    const skill = runnableSkills.find((item) => item.latestVersion.manifest.extensions?.atlas?.enabled)
    if (skill) openSkill(skill.id)
  }

  const handleSubmit = async (input: Record<string, unknown>, projectId: string) => {
    if (!activeSkill || !activeVersion || !canRunSkill(activeSkill, teamMode)) throw new Error('这个 Skill 已卸载、删除或尚未就绪，请重新选择。')
    if (!visibleProjects.some((project) => project.id === projectId)) throw new Error('你无权在该项目中提交任务。')
    const job = await submitJob(activeVersion, input, projectId)
    setActiveSkillId(null)
    routerNavigate(`/tasks/${encodeURIComponent(job.id)}`)
    setToast(`${job.id} 已进入 ${job.queueProviderName ?? '执行'} 队列，预占 ${activeVersion.manifest.resources.estimated_quota} AI 点`)
  }

  const handleSwitchMember = (memberId: string) => {
    switchMember(memberId)
    setSelectedNode(null)
    setNotificationsOpen(false)
    setTaskOwner('all')
    setApiEditor(null)
    setSkillCreateOpen(false)
    routerNavigate('/')
    setQuery('')
  }

  const handleReset = () => {
    setConfirmation({
      title: '重置演示数据',
      description: queueMode === 'server' ? '所有演示数据将恢复初始状态，服务端任务队列也会重置。此操作无法撤销。' : '当前浏览器中的本地测试数据将恢复初始状态。此操作无法撤销。',
      confirmLabel: '确认重置',
      danger: true,
      onConfirm: async () => {
        await resetDemo()
        resetWorkspace()
        setSelectedNode(null)
        setTaskOwner('all')
        navigate('home')
        setToast('演示数据已重置')
      },
    })
  }

  const handleMention = async (memberIds: string[]) => {
    if (!selectedJob) return
    await sendMentions(selectedJob, memberIds, currentMember.id)
    await recordActivity({ action: 'job.mentioned', message: `@ ${memberIds.length} 名项目成员`, projectId: selectedJob.projectId, jobId: selectedJob.id })
    setToast(`已 @ ${memberIds.length} 名项目成员`)
  }

  const handleMoveJob = async (projectId: string) => {
    const project = projects.find((item) => item.id === projectId)
    if (!selectedJob || !project || !isAdmin) return
    await moveJob(selectedJob.id, project.id, project.name)
    await recordActivity({ action: 'job.moved', message: `将任务移入“${project.name}”`, projectId, jobId: selectedJob.id })
  }

  const handleCompletionSetting = async (memberIds: string[]) => {
    if (!selectedJob) return
    await setCompletionNotifications(selectedJob.id, memberIds)
    await recordActivity({ action: 'job.completion_mentions_set', message: `设置完成后 @ ${memberIds.length} 名成员`, projectId: selectedJob.projectId, jobId: selectedJob.id })
  }

  const handleEditProject = async (input: { name: string; description: string }) => {
    if (!activeProject) return
    const previousName = activeProject.name
    await updateProject(activeProject.id, input)
    if (previousName !== input.name.trim()) await renameProject(activeProject.id, previousName, input.name.trim())
    setProjectEditOpen(false)
  }

  const handleArchiveProject = () => {
    if (!activeProject) return
    const project = activeProject
    setConfirmation({
      title: `归档“${project.name}”`,
      description: '归档后，普通成员将暂时无法进入这个项目。历史任务与成果都会保留，管理员之后可以恢复项目。',
      confirmLabel: '确认归档',
      onConfirm: async () => {
        await setProjectArchived(project.id, true)
        routerNavigate('/projects')
      },
    })
  }

  const handleDeleteProject = (project: Project) => {
    if (!isAdmin) { setToast('当前成员没有项目管理权限'); return }
    setConfirmation({
      title: `永久删除“${project.name}”`,
      description: '项目中的任务、成果、通知和文件将永久删除，额度账与已用额度保留。此操作不可撤销；有排队、运行或待确认任务时不能删除。',
      confirmLabel: '永久删除项目',
      danger: true,
      onConfirm: async () => {
        const active = jobs.some((job) => (job.projectId === project.id || (!job.projectId && job.project === project.name)) && ['queued', 'running', 'waiting_confirmation'].includes(job.status))
        if (active) throw new Error('项目仍有排队、运行或待确认任务，请先等待任务结束，再删除项目。')
        await deleteProject(project.id)
        await removeProjectData(project.id, project.name)
        setProjectEditOpen(false)
        setProjectMembersOpen(false)
        routerNavigate('/projects')
      },
    })
  }

  const handleDeleteMember = (member: Member) => {
    if (!currentMember.isOwner) { setToast('只有超级管理员可以删除成员'); return }
    setConfirmation({
      title: `永久删除成员“${member.name}”`,
      description: '将删除该成员的登录账号、全部会话和项目授权。若成员仍关联项目、任务、成果、文件或操作记录，系统会拒绝删除，以保护团队历史。',
      confirmLabel: '永久删除成员',
      danger: true,
      onConfirm: async () => {
        if (!teamMode && (jobs.some((job) => job.ownerId === member.id) || artifacts.some((artifact) => artifact.ownerId === member.id))) {
          throw new Error('该成员仍关联演示任务或成果，不能永久删除。')
        }
        await deleteMember(member.id)
        if (memberAccessMemberId === member.id) setMemberAccessMemberId(null)
      },
    })
  }

  const openNotification = async (notification: MentionNotification) => {
    const related = currentNotifications.filter((item) => item.jobId === notification.jobId && item.senderId === notification.senderId)
    for (const item of related) await markNotificationRead(item.id)
    const job = visibleJobs.find((item) => item.id === notification.jobId)
    setNotificationsOpen(false)
    if (job) routerNavigate(`/tasks/${encodeURIComponent(job.id)}`)
    else setToast('任务不存在，或你已失去该项目的访问权限')
  }

  const handleSaveProvider = async (input: ApiProviderInput, providerId?: string) => {
    if (!isAdmin) throw new Error('当前成员没有 API 管理权限。')
    const provider = await saveProvider(input, providerId)
    setApiEditor(null)
    setToast(providerId ? `已保存 ${provider.name} 配置` : `已新增 ${provider.name}`)
  }

  const handleTestProvider = async (provider: ApiProvider) => {
    if (!isAdmin) throw new Error('当前成员没有 API 管理权限。')
    try {
      const result = await testProvider(provider)
      setToast(result.connected ? `${provider.name} 连接正常 · ${result.latencyMs} ms` : `${provider.name} 检测失败：${result.message}`)
    } catch (reason) {
      setToast(reason instanceof Error ? reason.message : '连接检测失败')
      throw reason
    }
  }

  const handleToggleProvider = (provider: ApiProvider) => {
    if (!currentMember.isOwner) { setToast('只有超级管理员可以停用或启用 API'); return }
    void setProviderDisabled(provider, !provider.disabledAt).then(() => {
      setToast(provider.disabledAt ? `${provider.name} 已重新启用` : `${provider.name} 已停用；配置与密钥仍保留`)
    }).catch((reason: unknown) => setToast(reason instanceof Error ? reason.message : 'API 状态更新失败'))
  }

  const handleDeleteProvider = (provider: ApiProvider) => {
    if (!currentMember.isOwner) { setToast('只有超级管理员可以删除 API'); return }
    setConfirmation({
      title: `永久删除 API“${provider.name}”`,
      description: 'Provider 配置和加密密钥将永久删除，相关 Skill 绑定与当前队列路由会解除；历史任务保留。若仍有排队、运行或待确认任务使用该 API，系统会拒绝删除。',
      confirmLabel: '永久删除 API',
      danger: true,
      onConfirm: async () => {
        const active = jobs.some((job) => ['queued', 'running', 'waiting_confirmation'].includes(job.status) && (
          job.queueKey === provider.id
          || integrations.some((integration) => integration.providerId === provider.id && integration.skillId === job.skillId)
          || providerRoutes.some((route) => route.providerId === provider.id && route.skillId === job.skillId)
        ))
        if (active) throw new Error('这个 API 仍被排队、运行或待确认任务使用，请先等待任务结束，再删除配置。')
        await deleteApiProvider(provider)
        if (apiEditor !== 'new' && apiEditor?.id === provider.id) setApiEditor(null)
        setToast(`${provider.name} 已永久删除，相关 Skill 绑定已解除`)
      },
    })
  }

  const handleCreateSkill = async (input: CreateSkillInput, providerId: string | null, manifest: SkillManifest, source: SourceBundle) => {
    if (!isAdmin) throw new Error('当前成员没有 Skill 管理权限。')
    const skill = await createSkill(input, manifest, source)
    await bindSkill(skill, providerId)
    setSkillCreateOpen(false)
    setToast(teamMode ? `已保存 ${skill.displayName} v1.0.0 草稿，请完成人工审核后发布` : `已创建 ${skill.displayName} v1.0.0`)
  }

  const handleRenameSkill = async (skill: SkillSummary, displayName: string) => {
    if (!isAdmin) throw new Error('当前成员没有 Skill 管理权限。')
    try {
      await renameSkill(skill.id, displayName)
      setToast(`已将 Skill 名称修改为“${displayName.trim()}”`)
    } catch (reason) {
      setToast(reason instanceof Error ? reason.message : 'Skill 名称保存失败')
      throw reason
    }
  }

  const handleReviewSkill = async (skill: SkillSummary, versionId: string, decision: Extract<SkillReviewStatus, 'approved' | 'changes_requested'>, note: string) => {
    if (!isAdmin) throw new Error('当前成员没有 Skill 审核权限。')
    try {
      await reviewSkill(skill.id, versionId, decision, note)
      setToast(decision === 'approved' ? `已通过 ${skill.displayName} · ${versionId} 的人工审核` : `已退回 ${skill.displayName} · ${versionId}，等待修改`)
    } catch (reason) {
      setToast(reason instanceof Error ? reason.message : 'Skill 审核失败')
      throw reason
    }
  }

  const handlePublishSkill = async (skill: SkillSummary, versionId: string) => {
    if (!isAdmin) throw new Error('当前成员没有 Skill 管理权限。')
    try {
      await publishSkill(skill.id, versionId)
      setToast(`已发布 ${skill.displayName} · ${versionId}`)
    } catch (reason) {
      setToast(reason instanceof Error ? reason.message : 'Skill 发布失败')
      throw reason
    }
  }

  const handleDisableSkill = async (skill: SkillSummary) => {
    if (!isAdmin) throw new Error('当前成员没有 Skill 管理权限。')
    setConfirmation({
      title: `卸载“${skill.displayName}”`,
      description: teamMode ? '卸载后，同事不能再使用它新建任务，历史任务与成果仍可读取。之后可以通过“重新加载”恢复。' : '卸载后，当前浏览器不能再使用它新建演示任务，已有任务与成果仍可读取。之后可以通过“重新加载”恢复。',
      confirmLabel: '确认卸载',
      onConfirm: async () => {
        try {
          await disableSkill(skill.id)
          if (activeSkillId === skill.id) setActiveSkillId(null)
          setToast(`已从${teamMode ? '团队工作区' : '当前浏览器'}卸载 ${skill.displayName}；历史任务与成果保持不变`)
        } catch (reason) {
          setToast(reason instanceof Error ? reason.message : 'Skill 卸载失败')
        }
      },
    })
  }

  const handleRestoreSkill = async (skill: SkillSummary) => {
    if (!isAdmin) throw new Error('当前成员没有 Skill 管理权限。')
    try {
      await restoreSkill(skill.id)
      setToast(`已重新加载 ${skill.displayName}，可以继续新建任务`)
    } catch (reason) {
      setToast(reason instanceof Error ? reason.message : 'Skill 重新加载失败')
      throw reason
    }
  }

  const handleDeleteSkill = async (skill: SkillSummary, confirmation: string) => {
    if (!isAdmin) throw new Error('当前成员没有 Skill 管理权限。')
    try {
      await deleteSkill(skill.id, confirmation)
      if (activeSkillId === skill.id) setActiveSkillId(null)
      setToast(teamMode ? `已永久删除 ${skill.displayName} 及其 Registry 版本和 API 绑定` : `已从当前浏览器永久删除 ${skill.displayName}`)
    } catch (reason) {
      setToast(reason instanceof Error ? reason.message : 'Skill 删除失败')
      throw reason
    }
  }

  const handleBindSkill = async (skill: SkillSummary, providerId: string | null, role?: string) => {
    if (!isAdmin) { setToast('当前成员没有 Skill 管理权限'); return }
    try {
      await bindSkill(skill, providerId, role)
      const provider = apiProviders.find((item) => item.id === providerId)
      setToast(`${skill.displayName}${role ? ` · ${role === 'vision' ? '视觉理解' : '夜景生图'}` : ''} 已切换为${provider ? ` ${provider.name}` : '本地执行'}`)
    } catch (reason) {
      setToast(reason instanceof Error ? reason.message : 'Skill 绑定保存失败')
    }
  }

  const exportUsage = () => {
    const rows = [
      ['成员', '角色', '已用 AI 点', '额度', '任务数'],
      ...members.map((member) => [member.name, member.role, String(member.used), String(member.limit), String(memberTaskCount(member, jobs))]),
    ]
    downloadCsv(`团队AI额度_${monthFileSuffix()}.csv`, rows)
    setToast('团队用量表已导出')
  }

  const copyArtifact = async (artifact: Artifact) => {
    try {
      await navigator.clipboard.writeText(`${artifact.name}\n项目：${artifact.project}\n来源任务：${artifact.jobId}\n成果编号：${artifact.id}\nSkill 版本：${artifact.skillVersionId}`)
      setToast('成果信息已复制')
    } catch {
      setToast('浏览器未允许复制，请稍后重试。')
    }
  }

  const handleSearch = (value: string) => {
    const keyword = value.trim()
    if (!keyword) { setToast('请输入搜索关键词'); return }
    setQuery(keyword)
    routerNavigate(`/search?q=${encodeURIComponent(keyword)}`)
    setToast(`已搜索“${keyword}”`)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const taskDetail = (job: Job, hideExecution = false) => <TaskDetail key={`${job.id}:${hideExecution ? 'embedded' : 'full'}`} job={job} artifacts={visibleArtifacts.filter((artifact) => artifact.jobId === job.id)} projectMembers={selectedProjectMembers} allMembers={members} notifications={notifications.filter((notification) => notification.jobId === job.id)} activities={activities.filter((activity) => activity.jobId === job.id)} projects={visibleProjects} canMove={isAdmin} queuePosition={queuePositionFor(job, jobs, integrations)} queueLimit={queueLimitForKey(queueKeyForJob(job, integrations), apiProviders)} onRetry={() => { void retryJob(job.id) }} onConfirm={() => { void confirmJob(job.id) }} onArtifact={openArtifact} onAtlas={() => navigate('atlas')} onMention={handleMention} onSetCompletionNotifications={handleCompletionSetting} onMoveProject={handleMoveJob} hideExecution={hideExecution} />

  return <div className="app-shell">
    <Sidebar view={view} mobileOpen={mobileNav} runningJobs={runningJobs} members={members} currentMember={currentMember} isAdmin={isAdmin} teamMode={teamMode} workspaceName={workspaceName} onLogout={onLogout} navigate={navigate} onSwitchMember={handleSwitchMember} onClose={() => setMobileNav(false)} onAbout={() => setAboutOpen(true)} onReset={() => { void handleReset() }} />
    {mobileNav && <button className="nav-scrim" onClick={() => setMobileNav(false)} aria-label="关闭导航遮罩" />}
    <main className="main-shell">
      <Topbar view={view} query={searchQuery} unreadCount={unreadCount} onQuery={setQuery} onSearch={handleSearch} onMenu={() => setMobileNav(true)} onNew={() => { void openSkillChooser() }} onNotifications={() => setNotificationsOpen(true)} />
      <div className="page-content" key={`${view}:${activeProjectId ?? ''}`}>
        {loading && <div className="empty-state"><Database size={25} /><h3>正在读取 Skill Registry</h3><p>加载本地版本仓库与 manifest。</p></div>}
        {!loading && error && <div className="form-error" role="alert">{error}</div>}
        {!loading && !error && view === 'home' && <HomePage skills={runnableSkills} jobs={visibleJobs} members={members} currentMember={currentMember} isAdmin={isAdmin} atlasNodes={visibleAtlasNodes} navigate={navigate} onSkill={openSkill} onJob={openJob} onNode={setSelectedNode} />}
        {!loading && !error && view === 'projects' && (activeProject ? <ProjectDetailPage project={activeProject} jobs={projectJobs} artifacts={projectArtifacts} members={members} activities={activities.filter((activity) => activity.projectId === activeProject.id)} isAdmin={isAdmin} onBack={() => routerNavigate('/projects')} onNew={() => { void openSkillChooser() }} onJob={openJob} onArtifact={openArtifact} onManageMembers={() => setProjectMembersOpen(true)} onEdit={() => setProjectEditOpen(true)} onArchive={handleArchiveProject} onDelete={() => handleDeleteProject(activeProject)} /> : <ProjectsPage projects={visibleProjects} archivedProjects={archivedProjects} jobs={visibleJobs} members={members} isAdmin={isAdmin} onOpen={openProject} onCreate={() => setProjectCreateOpen(true)} onRestore={(project) => setProjectArchived(project.id, false)} onDelete={handleDeleteProject} />)}
        {!loading && !error && view === 'tasks' && <TasksPage jobs={visibleJobs} projects={accessibleProjects} members={isAdmin ? members : members.filter((member) => visibleJobs.some((job) => job.ownerId === member.id))} skills={skills} query={query} owner={taskOwner} onOwnerChange={setTaskOwner} onNew={() => { void openSkillChooser() }} onJob={openJob} />}
        {!loading && !error && view === 'assets' && <AssetsPage artifacts={visibleArtifacts} projects={accessibleProjects} query={query} onOpen={openArtifact} />}
        {!loading && !error && view === 'atlas' && <AtlasPage nodes={visibleAtlasNodes} query={query} onOpen={setSelectedNode} onNew={openAtlasSkill} />}
        {!loading && !error && view === 'personal' && <PersonalPage member={currentMember} jobs={personalJobs} artifacts={personalArtifacts} onJob={openJob} onArtifact={openArtifact} />}
        {!loading && !error && view === 'skills' && isAdmin && <SkillsPage skills={skills} integrations={integrations} providers={apiProviders} providerRoutes={providerRoutes} demoMode={!teamMode} onRun={openSkill} onNew={() => setSkillCreateOpen(true)} onApiChange={handleBindSkill} onRename={handleRenameSkill} onReview={handleReviewSkill} onPublish={handlePublishSkill} onDisable={handleDisableSkill} onRestore={handleRestoreSkill} onDelete={handleDeleteSkill} />}
        {!loading && !error && view === 'integrations' && isAdmin && <ApiIntegrationsPage integrations={integrations} providers={apiProviders} skills={skills} jobs={jobs} queueMode={queueMode} canManageLifecycle={Boolean(currentMember.isOwner)} onAdd={() => setApiEditor('new')} onEdit={setApiEditor} onTest={handleTestProvider} onToggleDisabled={handleToggleProvider} onDelete={handleDeleteProvider} />}
        {!loading && !error && view === 'storage' && isAdmin && <StorageManagementPage teamMode={teamMode} />}
        {!loading && !error && view === 'usage' && isAdmin && <UsagePage members={members} jobs={jobs} skills={skills} teamQuota={teamQuota} onExport={exportUsage} onMember={(memberId) => { setTaskOwner(memberId); navigate('tasks') }} onUpdateTeamQuota={updateTeamQuota} onUpdateMemberQuota={updateMemberQuota} />}
        {!loading && !error && view === 'members' && isAdmin && <MembersPage members={members} projects={projects} currentMember={currentMember} onRoleChange={changeMemberRole} onManageAccess={(member) => setMemberAccessMemberId(member.id)} onCreateMember={() => setMemberCreateOpen(true)} onResetPassword={teamMode && currentMember.isOwner ? (member) => setPasswordResetMemberId(member.id) : undefined} onDeleteMember={handleDeleteMember} />}
        {!loading && !error && view === 'search' && <SearchPage query={searchQuery} projects={accessibleProjects} jobs={visibleJobs} artifacts={visibleArtifacts} onProject={openProject} onJob={openJob} onArtifact={openArtifact} />}
        {!isAdmin && adminViews.includes(view) && <Navigate to="/" replace />}
      </div>
    </main>

    {isAdmin && apiEditor && <Modal title={apiEditor === 'new' ? '新增 API' : `编辑 API · ${apiEditor.name}`} eyebrow="服务端连接与路由" onClose={() => setApiEditor(null)}><ApiProviderForm provider={apiEditor === 'new' ? undefined : apiEditor} teamMode={teamMode} onCancel={() => setApiEditor(null)} onSubmit={(input) => handleSaveProvider(input, apiEditor === 'new' ? undefined : apiEditor.id)} /></Modal>}
    {isAdmin && skillCreateOpen && <Modal title="新增 Skill" eyebrow="Skill Registry · 源码导入与适配" onClose={() => setSkillCreateOpen(false)} wide><SkillCreateForm providers={apiProviders} onCancel={() => setSkillCreateOpen(false)} onSubmit={handleCreateSkill} /></Modal>}
    {projectCreateOpen && <Modal title="新建项目空间" eyebrow="Atelier / Projects" onClose={() => setProjectCreateOpen(false)}><ProjectCreateForm members={members} onCancel={() => setProjectCreateOpen(false)} onSubmit={async (input) => { const project = await createProject(input); setProjectCreateOpen(false); openProject(project) }} /></Modal>}
    {projectEditOpen && activeProject && <Modal title={`编辑 · ${activeProject.name}`} eyebrow="项目资料" onClose={() => setProjectEditOpen(false)}><ProjectEditForm project={activeProject} onCancel={() => setProjectEditOpen(false)} onSubmit={handleEditProject} /></Modal>}
    {projectMembersOpen && activeProject && <Modal title={`管理成员 · ${activeProject.name}`} eyebrow="项目访问权限" onClose={() => setProjectMembersOpen(false)}><ProjectMembersForm project={activeProject} members={members} onCancel={() => setProjectMembersOpen(false)} onSubmit={async (memberIds) => { await updateProjectMembers(activeProject.id, memberIds); setProjectMembersOpen(false) }} /></Modal>}
    {memberCreateOpen && <Modal title="新增成员" eyebrow={teamMode ? '账号与角色' : 'Demo · 虚拟成员'} onClose={() => setMemberCreateOpen(false)}><MemberCreateForm demoMode={!teamMode} canCreateAdmin={Boolean(currentMember.isOwner)} onCancel={() => setMemberCreateOpen(false)} onSubmit={async (input: CreateServerMemberInput) => { await createMember(input); setMemberCreateOpen(false) }} /></Modal>}
    {teamMode && currentMember.isOwner && passwordResetMember && <Modal title={`重置密码 · ${passwordResetMember.name}`} eyebrow="账号安全" onClose={() => setPasswordResetMemberId(null)}><MemberPasswordResetForm member={passwordResetMember} onCancel={() => setPasswordResetMemberId(null)} onSubmit={(password) => resetMemberPassword(passwordResetMember.id, password)} /></Modal>}
    {memberAccessMember && <Modal title={`项目权限 · ${memberAccessMember.name}`} eyebrow="批量授权" onClose={() => setMemberAccessMemberId(null)}><MemberAccessForm member={memberAccessMember} projects={projects} onCancel={() => setMemberAccessMemberId(null)} onSubmit={async (projectIds) => { await updateMemberProjects(memberAccessMember.id, projectIds); setMemberAccessMemberId(null) }} /></Modal>}
    {notificationsOpen && <Modal title="@ 我的提醒" eyebrow={unreadCount ? `${unreadCount} 条未读` : '全部已读'} onClose={() => setNotificationsOpen(false)}><NotificationList notifications={currentNotifications} onOpen={openNotification} onMarkAllRead={markAllNotificationsRead} /></Modal>}
    {skillChooser && <Modal title="选择要运行的 Skill" eyebrow={`Registry · ${activeProject?.name ?? '新建测试任务'}`} onClose={() => setSkillChooser(false)} wide><div className="skill-chooser">{newTaskSkills.map((skill) => {
      const workerReady = skill.adapterStatus === 'ready'
      const workerPending = teamMode && !workerReady
      const executionStatus = getSkillExecutionStatus(skill.latestVersion.manifest, teamMode ? 'team' : 'demo', workerReady)
      return <button key={skill.id} disabled={workerPending} title={workerPending ? 'Skill 已发布，但真实服务端 Worker 尚未就绪' : undefined} onClick={() => openSkill(skill.id)}><span className="launch-icon"><SkillGlyph icon={skill.icon} size={24} /></span><span><strong>{skill.displayName}</strong><small>{skill.description}</small><b>{Object.values(skill.latestVersion.manifest.input_schema.properties).map((field) => field.title).join(' · ')}</b><span className="execution-badges">{workerPending && <span className="execution-badge">Worker 未就绪</span>}{executionStatus.badges.map((badge) => <span className="execution-badge" key={badge}>{badge}</span>)}</span></span><span className="chooser-cost">{skill.latestVersion.manifest.resources.estimated_quota} 点<ArrowRight size={16} /></span></button>
    })}</div></Modal>}
    {activeVersion && activeSkill && <Modal title={`运行 ${activeSkill.displayName}`} eyebrow={`Registry · ${activeVersion.id}`} onClose={() => setActiveSkillId(null)}><SchemaForm key={`${activeVersion.id}:${activeProjectId ?? ''}`} version={activeVersion} adapterReady={activeSkill.adapterStatus === 'ready'} projects={visibleProjects} initialProjectId={activeProjectId} demoMode={!teamMode} onCancel={() => setActiveSkillId(null)} onSubmit={handleSubmit} /></Modal>}
    {selectedJob?.skillId === 'lighting-consultant' && <Modal title={selectedJob.title} eyebrow={`${selectedJob.id} · ${selectedJob.skillVersionId}`} onClose={() => routerNavigate('/tasks')} workspace><LightingTaskDetail job={selectedJob} artifacts={visibleArtifacts.filter((artifact) => artifact.jobId === selectedJob.id)} onConfirm={(input) => confirmJob(selectedJob.id, input)} onRetry={() => { void retryJob(selectedJob.id) }} onArtifact={openArtifact} /><div className="lighting-collaboration">{taskDetail(selectedJob, true)}</div></Modal>}
    {selectedJob?.skillId === 'pdf-to-html-slides-v3' && <Modal title={selectedJob.title} eyebrow={`${selectedJob.id} · ${selectedJob.skillVersionId}`} onClose={() => routerNavigate('/tasks')} workspace><PdfHtmlTaskDetail job={selectedJob} artifacts={visibleArtifacts.filter((artifact) => artifact.jobId === selectedJob.id)} onConfirm={(input) => confirmJob(selectedJob.id, input)} onRetry={() => { void retryJob(selectedJob.id) }} onArtifact={openArtifact} /><div className="lighting-collaboration">{taskDetail(selectedJob, true)}</div></Modal>}
    {selectedJob?.skillId === 'cad-detail-to-rhino-gh' && <Modal title={selectedJob.title} eyebrow={`${selectedJob.id} · ${selectedJob.skillVersionId}`} onClose={() => routerNavigate('/tasks')} workspace><CadDetailTaskDetail key={`${selectedJob.id}:${selectedJob.currentStepIndex}:${selectedJob.attempt}`} job={selectedJob} artifacts={visibleArtifacts.filter((artifact) => artifact.jobId === selectedJob.id)} onConfirm={(input) => confirmJob(selectedJob.id, input)} onRetry={() => { void retryJob(selectedJob.id) }} onArtifact={openArtifact} /><div className="lighting-collaboration">{taskDetail(selectedJob, true)}</div></Modal>}
    {selectedJob && !['lighting-consultant', 'pdf-to-html-slides-v3', 'cad-detail-to-rhino-gh'].includes(selectedJob.skillId) && <Modal title={selectedJob.title} eyebrow={`${selectedJob.id} · ${selectedJob.skillVersionId}`} onClose={() => routerNavigate('/tasks')} drawer>{taskDetail(selectedJob)}</Modal>}
    {selectedArtifact && <Modal title={selectedArtifact.name} eyebrow={`${selectedArtifact.id} · ${selectedArtifact.type.toUpperCase()}`} onClose={() => routerNavigate('/artifacts')} wide><ArtifactDetail artifact={selectedArtifact} onCopy={() => { void copyArtifact(selectedArtifact) }} onJob={() => routerNavigate(`/tasks/${encodeURIComponent(selectedArtifact.jobId)}`)} /></Modal>}
    {selectedNode && <Modal title={selectedNode.name} eyebrow={`${selectedNode.id} · Detail Atlas`} onClose={() => setSelectedNode(null)} wide><AtlasNodeDetail node={selectedNode} onSimilar={() => { setSelectedNode(null); openAtlasSkill() }} /></Modal>}
    {aboutOpen && <Modal title="关于工作台" eyebrow={teamMode ? 'Team · 功能与版本说明' : 'Demo · 功能与版本说明'} onClose={() => setAboutOpen(false)}><AboutWorkspaceContent teamMode={teamMode} onClose={() => setAboutOpen(false)} /></Modal>}
    {confirmation && <ConfirmDialog title={confirmation.title} description={confirmation.description} confirmLabel={confirmation.confirmLabel} danger={confirmation.danger} onCancel={() => setConfirmation(null)} onConfirm={async () => {
      const run = confirmation.onConfirm
      setConfirmation(null)
      try { await run() } catch (reason) { setToast(reason instanceof Error ? reason.message : '操作未完成，请稍后重试。') }
    }} />}
    {toast && <div className="toast" role="status"><CheckCircle2 size={17} /><span>{toast}</span><button onClick={() => setToast('')} aria-label="关闭提示"><X size={15} /></button></div>}
  </div>
}

export default function App() {
  const auth = useAuth()
  const location = useLocation()
  const teamStarting = new URLSearchParams(location.search).get('workspace-switch') === 'team'

  if (teamStarting) return <TeamActivationPending />
  if (auth.loading) return <main className="auth-status"><Database size={26} /><h1>正在连接团队工作区</h1><p>读取账号会话与服务端项目数据…</p></main>
  if (auth.error && !auth.authenticated) return <main className="auth-status"><Database size={26} /><h1>暂时无法连接登录服务</h1><p>{auth.error}</p><button className="button primary" onClick={() => { void auth.refresh() }}>重新连接<ArrowRight size={16} /></button></main>
  if (auth.mode === 'demo') return <WorkspaceApp initialMember={null} workspaceName={auth.workspaceName} onLogout={async () => undefined} />
  if (auth.needsSetup) return <AuthPage setupRequired workspaceName={auth.workspaceName} onLogin={auth.login} onSetup={auth.setup} onProfileSetup={auth.completeProfileSetup} />
  if (auth.profileSetupRequired && auth.user) return <AuthPage profileSetupRequired currentUser={auth.user} workspaceName={auth.workspaceName} onLogin={auth.login} onSetup={auth.setup} onProfileSetup={auth.completeProfileSetup} />
  if (!auth.authenticated || !auth.user) return <AuthPage workspaceName={auth.workspaceName} onLogin={auth.login} onSetup={auth.setup} onProfileSetup={auth.completeProfileSetup} />
  return <WorkspaceApp initialMember={auth.user} workspaceName={auth.workspaceName} onLogout={auth.logout} />
}
