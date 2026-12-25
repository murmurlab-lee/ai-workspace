import { randomUUID } from 'node:crypto'
import { ACTIVITY_ACTIONS, type ActivityAction, type ActivityRecord } from '../../src/features/activity/types.ts'
import type { Artifact } from '../../src/features/artifacts/types.ts'
import { makeArtifacts } from '../../src/features/artifacts/utils.ts'
import type { MentionNotification } from '../../src/features/collaboration/types.ts'
import type { Job } from '../../src/features/jobs/types.ts'
import type { AccessRole, Member } from '../../src/features/members/types.ts'
import type { Project } from '../../src/features/projects/types.ts'
import { allocatedQuota, DEFAULT_TOKENS_PER_POINT, validateMemberQuotaLimit, validateTeamQuotaSettings } from '../../src/features/usage/quota.ts'
import type { TeamQuotaSettings } from '../../src/features/usage/types.ts'
import type { FileRef } from '../../src/storage/types.ts'
import { hashPassword, validatePassword } from '../auth/password.ts'
import { AuthService, normalizeUsername, validateDisplayName } from '../auth/service.ts'
import type { AppDatabase } from '../db/index.ts'
import { HttpError } from '../http.ts'

interface ProjectRow {
  id: string
  workspace_id: string
  name: string
  description: string
  created_by: string
  created_at: string
  updated_at: string
  archived_at: string | null
}

interface ArtifactRow {
  id: string
  project_id: string
  artifact_json: string
}

interface PayloadRow {
  payload_json: string
  read_at?: string | null
}

interface ArtifactPayloadRow {
  artifact_json: string
}

const ACTIVITY_ACTION_SET = new Set<string>(ACTIVITY_ACTIONS)
const CLIENT_ACTIVITY_ACTIONS = new Set<ActivityAction>(['job.moved', 'job.mentioned', 'job.completion_mentions_set'])
const ARTIFACT_SNAPSHOT_LIMIT = 1000
const ACTIVITY_SNAPSHOT_LIMIT = 500
const NOTIFICATION_SNAPSHOT_LIMIT = 500

function sqlPlaceholders(values: readonly unknown[]) {
  return values.map(() => '?').join(', ')
}

export interface WorkspaceSnapshot {
  currentMember: Member
  members: Member[]
  projects: Project[]
  artifacts: Artifact[]
  notifications: MentionNotification[]
  activities: ActivityRecord[]
  teamQuota: TeamQuotaSettings
}

function requireAdmin(user: Member) {
  if (user.accessRole !== 'admin') throw new HttpError(403, '当前账号没有管理员权限。')
}

function requireSuperAdmin(user: Member) {
  if (!user.isOwner) throw new HttpError(403, '只有超级管理员可以执行这个操作。')
}

function cleanProjectName(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, '请输入项目名称。')
  return value.trim()
}

function collectLocalFileIds(value: unknown, output = new Set<string>()) {
  if (!value || typeof value !== 'object') return output
  if (Array.isArray(value)) {
    for (const item of value) collectLocalFileIds(item, output)
    return output
  }
  const record = value as Record<string, unknown>
  if (record.storage === 'local' && typeof record.id === 'string') output.add(record.id)
  for (const item of Object.values(record)) collectLocalFileIds(item, output)
  return output
}

export class WorkspaceService {
  readonly database: AppDatabase
  readonly auth: AuthService

  constructor(database: AppDatabase, auth: AuthService) {
    this.database = database
    this.auth = auth
  }

  private projectFromRow(row: ProjectRow): Project {
    const memberIds = this.database.connection.prepare('SELECT user_id FROM project_members WHERE project_id = ? ORDER BY created_at').all(row.id)
      .map((member) => String(member.user_id))
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      name: row.name,
      description: row.description,
      memberIds,
      createdBy: row.created_by,
      createdAt: row.created_at,
      archivedAt: row.archived_at ?? undefined,
    }
  }

  private allProjects() {
    const rows = this.database.connection.prepare('SELECT * FROM projects ORDER BY created_at DESC').all() as unknown as ProjectRow[]
    return rows.map((row) => this.projectFromRow(row))
  }

  getProject(projectId: string) {
    const row = this.database.connection.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as ProjectRow | undefined
    return row ? this.projectFromRow(row) : null
  }

  canAccessProject(user: Member, projectId: string | null) {
    if (!projectId) return false
    const project = this.getProject(projectId)
    if (!project) return false
    if (user.accessRole === 'admin') return true
    return !project.archivedAt && project.memberIds.includes(user.id)
  }

  private requireProject(user: Member, projectId: string) {
    if (!this.canAccessProject(user, projectId)) throw new HttpError(404, '项目不存在，或你没有访问权限。')
    const project = this.getProject(projectId)
    if (!project) throw new HttpError(404, '项目不存在。')
    return project
  }

  private visibleProjects(user: Member) {
    const projects = this.allProjects()
    if (user.accessRole === 'admin') return projects
    return projects.filter((project) => !project.archivedAt && project.memberIds.includes(user.id))
  }

  visibleProjectIds(user: Member): string[] {
    if (user.accessRole === 'admin') {
      return this.database.connection.prepare('SELECT id FROM projects ORDER BY created_at DESC, id DESC').all()
        .map((row) => String(row.id))
    }
    return this.database.connection.prepare(`SELECT p.id FROM projects p
      JOIN project_members pm ON pm.project_id = p.id
      WHERE pm.user_id = ? AND p.archived_at IS NULL
      ORDER BY p.created_at DESC, p.id DESC`).all(user.id).map((row) => String(row.id))
  }

  getTeamQuota(): TeamQuotaSettings {
    const row = this.database.connection.prepare("SELECT value FROM app_metadata WHERE key = 'teamQuota'").get() as { value: string } | undefined
    if (!row) return { totalLimit: 600, tokensPerPoint: DEFAULT_TOKENS_PER_POINT }
    try {
      const value = JSON.parse(row.value) as TeamQuotaSettings
      return { totalLimit: Number(value.totalLimit), tokensPerPoint: Number(value.tokensPerPoint) }
    } catch {
      return { totalLimit: 600, tokensPerPoint: DEFAULT_TOKENS_PER_POINT }
    }
  }

  private record(actor: Member, action: ActivityAction, message: string, projectId?: string | null, jobId?: string) {
    const now = new Date().toISOString()
    const activity: ActivityRecord = {
      id: randomUUID(),
      action,
      actorId: actor.id,
      actorName: actor.name,
      message,
      projectId,
      jobId,
      createdAt: now,
    }
    this.database.connection.prepare('INSERT INTO activities (id, actor_id, project_id, job_id, action, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(activity.id, actor.id, projectId ?? null, jobId ?? null, action, JSON.stringify(activity), now)
    return activity
  }

  private authoritativeJob(jobId: string): Job {
    const row = this.database.connection.prepare('SELECT payload_json FROM queue_jobs WHERE id = ?').get(jobId) as PayloadRow | undefined
    if (!row) throw new HttpError(404, '任务不存在，或你没有访问权限。')
    return JSON.parse(row.payload_json) as Job
  }

  recordActivity(actor: Member, input: { action: ActivityAction; message: string; projectId?: string | null; jobId?: string }) {
    if (!ACTIVITY_ACTION_SET.has(String(input.action)) || !CLIENT_ACTIVITY_ACTIONS.has(input.action)) {
      throw new HttpError(400, '活动类型无效或不允许从客户端写入。')
    }
    if (input.action === 'job.moved') requireAdmin(actor)
    if (!input.projectId || !input.jobId) throw new HttpError(400, '协作活动必须关联项目和任务。')
    this.requireProject(actor, input.projectId)
    const job = this.authoritativeJob(input.jobId)
    if (job.projectId !== input.projectId) throw new HttpError(400, '活动任务与项目归属不一致。')
    if (typeof input.message !== 'string' || !input.message.trim() || input.message.length > 300) throw new HttpError(400, '活动说明需为 1–300 个字符。')
    return this.record(actor, input.action, input.message.trim(), input.projectId, input.jobId)
  }

  snapshot(user: Member): WorkspaceSnapshot {
    const projects = this.visibleProjects(user)
    const projectIds = new Set(projects.map((project) => project.id))
    const allMembers = this.auth.listUsers()
    const memberIds = new Set<string>([user.id])
    for (const member of allMembers) {
      if (member.accessRole === 'admin') memberIds.add(member.id)
    }
    for (const project of projects) for (const memberId of project.memberIds) memberIds.add(memberId)
    const members = user.accessRole === 'admin' ? allMembers : allMembers.filter((member) => memberIds.has(member.id))

    const visibleIds = [...projectIds]
    const placeholders = sqlPlaceholders(visibleIds)
    const artifactRows = visibleIds.length ? this.database.connection.prepare(`SELECT artifact_json FROM artifacts
      WHERE project_id IN (${placeholders})
      ORDER BY created_at DESC, id DESC LIMIT ${ARTIFACT_SNAPSHOT_LIMIT}`).all(...visibleIds) as unknown as ArtifactPayloadRow[] : []
    const artifacts = artifactRows.map((row) => JSON.parse(row.artifact_json) as Artifact)

    const notificationRows = visibleIds.length ? this.database.connection.prepare(`SELECT payload_json, read_at FROM notifications
      WHERE recipient_id = ? AND project_id IN (${placeholders})
      ORDER BY created_at DESC, id DESC LIMIT ${NOTIFICATION_SNAPSHOT_LIMIT}`).all(user.id, ...visibleIds) as unknown as PayloadRow[] : []
    const notifications = notificationRows.map((row) => {
      const notification = JSON.parse(row.payload_json) as MentionNotification
      return { ...notification, readAt: row.read_at ?? undefined }
    })

    const activityRows = user.accessRole === 'admin'
      ? this.database.connection.prepare(`SELECT payload_json FROM activities
        ORDER BY created_at DESC, id DESC LIMIT ${ACTIVITY_SNAPSHOT_LIMIT}`).all() as unknown as PayloadRow[]
      : visibleIds.length
        ? this.database.connection.prepare(`SELECT payload_json FROM activities
          WHERE project_id IN (${placeholders})
          ORDER BY created_at DESC, id DESC LIMIT ${ACTIVITY_SNAPSHOT_LIMIT}`).all(...visibleIds) as unknown as PayloadRow[]
        : []
    const activities = activityRows.map((row) => JSON.parse(row.payload_json) as ActivityRecord)

    return { currentMember: user, members, projects, artifacts, notifications, activities, teamQuota: this.getTeamQuota() }
  }

  async createMember(actor: Member, input: { username: unknown; displayName: unknown; password: unknown; jobTitle?: unknown; accessRole?: unknown }) {
    requireAdmin(actor)
    const role: AccessRole = input.accessRole === 'admin' ? 'admin' : 'member'
    if (role === 'admin') requireSuperAdmin(actor)
    const username = normalizeUsername(input.username)
    const displayName = validateDisplayName(input.displayName)
    const passwordHash = await hashPassword(validatePassword(input.password))
    const jobTitle = typeof input.jobTitle === 'string' && input.jobTitle.trim() ? input.jobTitle.trim().slice(0, 40) : '设计成员'
    const now = new Date().toISOString()
    const userId = randomUUID()
    const initials = displayName.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase()
    try {
      this.database.transaction((database) => {
        database.prepare(`INSERT INTO users (
          id, username_normalized, display_name, initials, job_title, password_hash,
          access_role, is_super_admin, quota_limit, profile_setup_required, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 120, 1, ?, ?)`)
          .run(userId, username, displayName, initials, jobTitle, passwordHash, role, now, now)
        this.record(actor, 'member.created', `新增成员 ${displayName}（${role === 'admin' ? '管理员' : '成员'}）`)
      })
    } catch (reason) {
      if (reason instanceof Error && reason.message.includes('UNIQUE')) throw new HttpError(409, '登录用户名已存在。')
      throw reason
    }
    const member = this.auth.getUser(userId)
    if (!member) throw new HttpError(500, '成员创建失败。')
    return member
  }

  changeMemberRole(actor: Member, memberId: string, role: AccessRole) {
    requireSuperAdmin(actor)
    const target = this.auth.getUser(memberId)
    if (!target) throw new HttpError(404, '成员不存在。')
    if (target.isOwner) throw new HttpError(409, '超级管理员身份不能在角色调整中修改。')
    this.database.transaction(() => {
      this.database.connection.prepare('UPDATE users SET access_role = ?, updated_at = ? WHERE id = ?').run(role, new Date().toISOString(), memberId)
      if (role === 'admin') this.database.connection.prepare('DELETE FROM project_members WHERE user_id = ?').run(memberId)
      this.record(actor, 'member.role_changed', `将 ${target.name} 调整为${role === 'admin' ? '管理员' : '成员'}`)
    })
  }

  async resetMemberPassword(actor: Member, memberId: string, nextPassword: unknown) {
    requireSuperAdmin(actor)
    const target = this.auth.getUser(memberId)
    if (!target) throw new HttpError(404, '成员不存在。')
    if (target.isOwner || actor.id === target.id) throw new HttpError(409, '超级管理员请在个人工作站修改自己的密码。')
    const passwordHash = await hashPassword(validatePassword(nextPassword))
    this.database.transaction((database) => {
      const updated = database.prepare('UPDATE users SET password_hash = ?, auth_version = auth_version + 1, updated_at = ? WHERE id = ? AND disabled_at IS NULL')
        .run(passwordHash, new Date().toISOString(), memberId)
      if (updated.changes !== 1) throw new HttpError(404, '成员不存在或账号已禁用。')
      database.prepare('DELETE FROM sessions WHERE user_id = ?').run(memberId)
      this.record(actor, 'member.password_reset', `重置成员 ${target.name} 的登录密码，并撤销其全部会话`)
    })
  }

  deleteMember(actor: Member, memberId: string) {
    requireSuperAdmin(actor)
    const target = this.auth.getUserIncludingDisabled(memberId)
    if (!target) throw new HttpError(404, '成员不存在。')
    if (target.isOwner) throw new HttpError(409, '超级管理员不能被删除。')
    if (actor.id === target.id) throw new HttpError(409, '不能删除当前登录账号。')
    this.database.transaction((database) => {
      const references: ReadonlyArray<readonly [string, string]> = [
        ['projects', 'created_by'],
        ['queue_jobs', 'owner_id'],
        ['artifacts', 'owner_id'],
        ['usage_ledger', 'user_id'],
        ['stored_files', 'owner_id'],
        ['notifications', 'sender_id'],
        ['activities', 'actor_id'],
        ['quota_reservations', 'user_id'],
        ['skill_removals', 'deleted_by'],
        ['skills', 'created_by'],
        ['skill_versions', 'created_by'],
        ['skill_versions', 'reviewed_by'],
      ]
      const hasHistory = references.some(([table, column]) => database.prepare(`SELECT 1 AS present FROM ${table} WHERE ${column} = ? LIMIT 1`).get(memberId))
      if (hasHistory) throw new HttpError(409, '该成员仍关联项目、任务、成果、文件或操作记录，不能永久删除；请保留账号并改为禁用，以免破坏团队历史。')
      this.record(actor, 'member.deleted', `永久删除成员 ${target.name}（${target.username ?? '无登录名'}）`)
      database.prepare('DELETE FROM users WHERE id = ?').run(memberId)
    })
  }

  setMemberDisabled(actor: Member, memberId: string, disabled: boolean) {
    requireAdmin(actor)
    const target = this.auth.getUserIncludingDisabled(memberId)
    if (!target) throw new HttpError(404, '成员不存在。')
    if (target.isOwner) throw new HttpError(409, '超级管理员不能被禁用。')
    if (target.accessRole === 'admin') requireSuperAdmin(actor)
    if (disabled && actor.id === target.id) throw new HttpError(409, '不能禁用当前登录账号。')
    this.database.transaction((database) => {
      database.prepare('UPDATE users SET disabled_at = ?, auth_version = auth_version + 1, updated_at = ? WHERE id = ?')
        .run(disabled ? new Date().toISOString() : null, new Date().toISOString(), memberId)
      if (disabled) database.prepare('DELETE FROM sessions WHERE user_id = ?').run(memberId)
      this.record(actor, 'member.role_changed', `${disabled ? '禁用' : '恢复'}成员 ${target.name}${disabled ? '，并撤销其全部会话' : ''}`)
    })
  }

  createProject(actor: Member, input: { name: unknown; description?: unknown; memberIds?: unknown }) {
    requireAdmin(actor)
    const name = cleanProjectName(input.name)
    if (this.allProjects().some((project) => !project.archivedAt && project.name === name)) throw new HttpError(409, '同名项目已存在。')
    const now = new Date().toISOString()
    const projectId = randomUUID()
    const description = typeof input.description === 'string' ? input.description.trim() : ''
    const requestedIds = Array.isArray(input.memberIds) ? input.memberIds.filter((id): id is string => typeof id === 'string') : []
    const memberIds = this.auth.listUsers().filter((member) => member.accessRole === 'member' && requestedIds.includes(member.id)).map((member) => member.id)
    this.database.transaction((database) => {
      database.prepare('INSERT INTO projects (id, workspace_id, name, description, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(projectId, 'atelier-20', name, description, actor.id, now, now)
      for (const memberId of memberIds) database.prepare('INSERT INTO project_members (project_id, user_id, created_at) VALUES (?, ?, ?)').run(projectId, memberId, now)
      this.record(actor, 'project.created', `创建项目“${name}”`, projectId)
    })
    return this.requireProject(actor, projectId)
  }

  updateProject(actor: Member, projectId: string, input: { name: unknown; description?: unknown }) {
    requireAdmin(actor)
    this.requireProject(actor, projectId)
    const name = cleanProjectName(input.name)
    if (this.allProjects().some((project) => project.id !== projectId && !project.archivedAt && project.name === name)) throw new HttpError(409, '同名项目已存在。')
    const description = typeof input.description === 'string' ? input.description.trim() : ''
    this.database.transaction(() => {
      this.database.connection.prepare('UPDATE projects SET name = ?, description = ?, updated_at = ? WHERE id = ?').run(name, description, new Date().toISOString(), projectId)
      this.renameArtifacts(projectId, name)
      this.record(actor, 'project.updated', `更新项目资料“${name}”`, projectId)
    })
  }

  setProjectArchived(actor: Member, projectId: string, archived: boolean) {
    requireAdmin(actor)
    const project = this.requireProject(actor, projectId)
    this.database.transaction(() => {
      this.database.connection.prepare('UPDATE projects SET archived_at = ?, updated_at = ? WHERE id = ?')
        .run(archived ? new Date().toISOString() : null, new Date().toISOString(), projectId)
      this.record(actor, archived ? 'project.archived' : 'project.restored', `${archived ? '归档' : '恢复'}项目“${project.name}”`, projectId)
    })
  }

  deleteProject(actor: Member, projectId: string) {
    requireAdmin(actor)
    const project = this.requireProject(actor, projectId)
    this.database.transaction((database) => {
      const active = database.prepare("SELECT COUNT(*) AS count FROM queue_jobs WHERE project_id = ? AND status IN ('queued', 'running', 'waiting_confirmation')").get(projectId) as { count: number }
      if (active.count > 0) throw new HttpError(409, '项目仍有排队、运行或待确认任务，请先等待任务结束，再删除项目。')
      const jobIds = database.prepare('SELECT id FROM queue_jobs WHERE project_id = ?').all(projectId).map((row) => String(row.id))
      if (jobIds.length) {
        const placeholders = sqlPlaceholders(jobIds)
        database.prepare(`DELETE FROM queue_starts WHERE job_id IN (${placeholders})`).run(...jobIds)
        database.prepare(`DELETE FROM quota_reservations WHERE job_id IN (${placeholders})`).run(...jobIds)
      }
      database.prepare('DELETE FROM queue_operations WHERE response_json LIKE ?').run(`%"projectId":"${projectId}"%`)
      for (const jobId of jobIds) database.prepare('DELETE FROM queue_operations WHERE response_json LIKE ?').run(`%"id":"${jobId}"%`)
      database.prepare('DELETE FROM stored_files WHERE project_id = ?').run(projectId)
      database.prepare('DELETE FROM artifacts WHERE project_id = ?').run(projectId)
      database.prepare('DELETE FROM notifications WHERE project_id = ?').run(projectId)
      database.prepare('DELETE FROM activities WHERE project_id = ?').run(projectId)
      if (jobIds.length) database.prepare(`DELETE FROM queue_jobs WHERE id IN (${sqlPlaceholders(jobIds)})`).run(...jobIds)
      database.prepare('DELETE FROM projects WHERE id = ?').run(projectId)
      this.record(actor, 'project.deleted', `永久删除项目“${project.name}”及其任务、成果和文件；额度记录保留`)
    })
  }

  updateProjectMembers(actor: Member, projectId: string, input: unknown) {
    requireAdmin(actor)
    this.requireProject(actor, projectId)
    const requested = Array.isArray(input) ? input.filter((id): id is string => typeof id === 'string') : []
    const memberIds = this.auth.listUsers().filter((member) => member.accessRole === 'member' && requested.includes(member.id)).map((member) => member.id)
    this.database.transaction((database) => {
      database.prepare('DELETE FROM project_members WHERE project_id = ?').run(projectId)
      for (const memberId of memberIds) database.prepare('INSERT INTO project_members (project_id, user_id, created_at) VALUES (?, ?, ?)').run(projectId, memberId, new Date().toISOString())
      this.record(actor, 'project.members_updated', `更新项目成员授权（${memberIds.length} 名普通成员）`, projectId)
    })
  }

  updateMemberProjects(actor: Member, memberId: string, input: unknown) {
    requireAdmin(actor)
    const target = this.auth.getUser(memberId)
    if (!target) throw new HttpError(404, '成员不存在。')
    if (target.accessRole === 'admin') throw new HttpError(409, '管理员自动拥有全部项目权限。')
    const requested = new Set(Array.isArray(input) ? input.filter((id): id is string => typeof id === 'string') : [])
    const projectIds = this.allProjects().map((project) => project.id).filter((id) => requested.has(id))
    this.database.transaction((database) => {
      database.prepare('DELETE FROM project_members WHERE user_id = ?').run(memberId)
      for (const projectId of projectIds) database.prepare('INSERT INTO project_members (project_id, user_id, created_at) VALUES (?, ?, ?)').run(projectId, memberId, new Date().toISOString())
      this.record(actor, 'member.projects_updated', `批量更新 ${target.name} 的项目权限（${projectIds.length} 个项目）`)
    })
  }

  updateTeamQuota(actor: Member, input: TeamQuotaSettings) {
    requireAdmin(actor)
    return this.database.transaction(() => {
      const next = validateTeamQuotaSettings(input, this.auth.listUsers())
      const totals = this.database.connection.prepare(`SELECT
        (SELECT COALESCE(SUM(quota_used), 0) FROM users) AS used,
        (SELECT COALESCE(SUM(qr.points), 0) FROM quota_reservations qr JOIN users u ON u.id = qr.user_id) AS reserved`)
        .get() as { used: number; reserved: number }
      if (next.totalLimit < totals.used + totals.reserved) {
        throw new HttpError(409, `团队已用 ${totals.used} 点、任务预占 ${totals.reserved} 点，新总额度不能低于 ${totals.used + totals.reserved} 点。`)
      }
      this.database.connection.prepare(`INSERT INTO app_metadata (key, value, updated_at) VALUES ('teamQuota', ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
        .run(JSON.stringify(next), new Date().toISOString())
      this.record(actor, 'quota.team_updated', `团队总额度调整为 ${next.totalLimit} AI 点，Token 参考值调整为 ${next.tokensPerPoint}`)
      return next
    })
  }

  updateMemberQuota(actor: Member, memberId: string, limit: number) {
    requireAdmin(actor)
    this.database.transaction(() => {
      const members = this.auth.listUsers()
      const target = members.find((member) => member.id === memberId)
      if (!target) throw new HttpError(404, '成员不存在。')
      const next = validateMemberQuotaLimit(memberId, limit, members, this.getTeamQuota().totalLimit)
      const row = this.database.connection.prepare('SELECT COALESCE(SUM(points), 0) AS points FROM quota_reservations WHERE user_id = ?').get(memberId) as { points: number }
      if (next < target.used + row.points) {
        throw new HttpError(409, `${target.name} 已使用 ${target.used} 点、任务预占 ${row.points} 点，新额度不能低于 ${target.used + row.points} 点。`)
      }
      this.database.connection.prepare('UPDATE users SET quota_limit = ?, updated_at = ? WHERE id = ?').run(next, new Date().toISOString(), memberId)
      this.record(actor, 'quota.member_updated', `将 ${target.name} 的额度调整为 ${next} AI 点`)
    })
  }

  registerCompletion(job: Job, generatedFiles: Readonly<Record<string, FileRef>> = {}) {
    this.database.transaction(() => this.registerCompletionInTransaction(job, generatedFiles))
  }

  /** 供 JobQueueStore 在外层队列事务内调用，禁止再次开启嵌套事务。 */
  registerCompletionInTransaction(job: Job, generatedFiles: Readonly<Record<string, FileRef>> = {}) {
    if (!job.projectId || !this.getProject(job.projectId)) throw new HttpError(409, '完成成果登记前必须关联有效项目。')
    const now = new Date().toISOString()
    const artifacts = makeArtifacts(job, `${job.id}-${job.attempt}`, generatedFiles)
    const database = this.database.connection
    if (!Number.isSafeInteger(job.cost) || job.cost < 0) throw new HttpError(409, '任务结算点数必须是非负安全整数。')
    const ledger = database.prepare(`INSERT INTO usage_ledger (id, user_id, job_id, attempt, points, created_at)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(job_id, attempt) DO NOTHING`)
      .run(randomUUID(), job.ownerId, job.id, job.attempt, job.cost, now)
    if (ledger.changes === 0) {
      const existing = database.prepare('SELECT user_id, points FROM usage_ledger WHERE job_id = ? AND attempt = ?')
        .get(job.id, job.attempt) as { user_id: string; points: number } | undefined
      if (!existing || existing.user_id !== job.ownerId || Number(existing.points) !== job.cost) {
        throw new HttpError(409, '任务结算记录与现有额度账冲突，已停止成果登记；请检查任务编号和历史账务。')
      }
    } else {
      const updated = database.prepare(`UPDATE users SET quota_used = quota_used + ?, last_active = '刚刚', updated_at = ?
        WHERE id = ? AND quota_used + ? <= quota_limit`).run(job.cost, now, job.ownerId, job.cost)
      if (!updated.changes) throw new HttpError(409, '成员额度不足，任务不能超额结算；成果与任务状态已回滚。')
      const current = database.prepare('SELECT points FROM quota_reservations WHERE job_id = ?').get(job.id) as { points: number } | undefined
      const totals = database.prepare(`SELECT
        (SELECT COALESCE(SUM(quota_used), 0) FROM users) AS used,
        (SELECT COALESCE(SUM(qr.points), 0) FROM quota_reservations qr JOIN users u ON u.id = qr.user_id) AS reserved`)
        .get() as { used: number; reserved: number }
      // 当前任务的预占正在转为已用，其它任务的预占仍需保留。
      if (totals.used + totals.reserved - (current?.points ?? 0) > this.getTeamQuota().totalLimit) {
        throw new HttpError(409, '团队额度不足，任务不能超额结算；成果与任务状态已回滚。')
      }
    }
    for (const artifact of artifacts) {
      database.prepare(`INSERT OR IGNORE INTO artifacts (
        id, job_id, project_id, owner_id, file_name, artifact_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(artifact.id, job.id, job.projectId, job.ownerId, artifact.file.fileName, JSON.stringify(artifact), artifact.createdAt)
    }

    // 完成提醒与任务、成果和额度同事务提交，浏览器只负责读取，不再是通知事实源。
    const sender = this.auth.getUserIncludingDisabled(job.ownerId)
    const project = this.getProject(job.projectId)
    if (!sender || !project) throw new HttpError(409, '任务负责人或项目不存在，完成提醒无法登记。')
    const allowed = new Set(this.auth.listUsers()
      .filter((member) => member.accessRole === 'admin' || project.memberIds.includes(member.id))
      .map((member) => member.id))
    for (const recipientId of new Set(job.completionNotifyIds ?? [])) {
      if (recipientId === sender.id || !allowed.has(recipientId)) continue
      const notification: MentionNotification = {
        id: `completion-${job.id}-${recipientId}`,
        jobId: job.id,
        jobTitle: job.title,
        projectId: project.id,
        projectName: project.name,
        senderId: sender.id,
        senderName: sender.name,
        recipientId,
        trigger: 'completion',
        createdAt: now,
      }
      database.prepare(`INSERT OR IGNORE INTO notifications (
        id, recipient_id, sender_id, job_id, project_id, payload_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(notification.id, recipientId, sender.id, job.id, project.id, JSON.stringify(notification), now)
    }
  }

  /** 供 JobQueueStore 在任务移动事务内调用，禁止再次开启嵌套事务。 */
  syncJobMoveInTransaction(job: Job, previousProjectId: string | null) {
    if (!job.projectId || !this.getProject(job.projectId)) throw new HttpError(404, '目标项目不存在。')
    const database = this.database.connection
    const now = new Date().toISOString()
    const artifactRows = database.prepare('SELECT id, artifact_json FROM artifacts WHERE job_id = ?').all(job.id) as unknown as { id: string; artifact_json: string }[]
    for (const row of artifactRows) {
      const artifact = { ...JSON.parse(row.artifact_json) as Artifact, projectId: job.projectId, project: job.project }
      database.prepare('UPDATE artifacts SET project_id = ?, artifact_json = ? WHERE id = ?').run(job.projectId, JSON.stringify(artifact), row.id)
    }
    database.prepare('UPDATE stored_files SET project_id = ?, updated_at = ? WHERE job_id = ? AND project_id IS ?')
      .run(job.projectId, now, job.id, previousProjectId)
    for (const fileId of collectLocalFileIds(job.inputSnapshot)) {
      database.prepare('UPDATE stored_files SET project_id = ?, updated_at = ? WHERE id = ? AND project_id IS ?')
        .run(job.projectId, now, fileId, previousProjectId)
    }
    const notificationRows = database.prepare('SELECT id, payload_json FROM notifications WHERE job_id = ?').all(job.id) as unknown as { id: string; payload_json: string }[]
    for (const row of notificationRows) {
      const notification = { ...JSON.parse(row.payload_json) as MentionNotification, projectId: job.projectId, projectName: job.project }
      database.prepare('UPDATE notifications SET project_id = ?, payload_json = ? WHERE id = ?').run(job.projectId, JSON.stringify(notification), row.id)
    }
  }

  private renameArtifacts(projectId: string, nextName: string) {
    const rows = this.database.connection.prepare('SELECT id, artifact_json FROM artifacts WHERE project_id = ?').all(projectId) as unknown as { id: string; artifact_json: string }[]
    for (const row of rows) {
      const artifact = { ...JSON.parse(row.artifact_json) as Artifact, project: nextName }
      this.database.connection.prepare('UPDATE artifacts SET artifact_json = ? WHERE id = ?').run(JSON.stringify(artifact), row.id)
    }
  }

  getArtifact(actor: Member, artifactId: string) {
    const row = this.database.connection.prepare('SELECT * FROM artifacts WHERE id = ?').get(artifactId) as ArtifactRow | undefined
    if (!row || !this.canAccessProject(actor, row.project_id)) throw new HttpError(404, '成果不存在，或你没有访问权限。')
    return JSON.parse(row.artifact_json) as Artifact
  }

  sendMentions(actor: Member, input: { jobId: unknown; recipientIds: unknown; trigger: unknown }) {
    if (typeof input.jobId !== 'string' || !input.jobId.trim() || input.jobId.length > 200) throw new HttpError(400, '提醒任务 ID 无效。')
    if (input.trigger !== 'manual') throw new HttpError(400, '提醒类型无效；完成提醒只能由任务完成事务生成。')
    if (!Array.isArray(input.recipientIds) || input.recipientIds.length > 100
      || input.recipientIds.some((recipientId) => typeof recipientId !== 'string' || !recipientId)) {
      throw new HttpError(400, '@ 提醒收件人无效。')
    }
    const job = this.authoritativeJob(input.jobId)
    const project = this.requireProject(actor, job.projectId ?? '')
    const allowed = new Set(this.auth.listUsers().filter((member) => member.accessRole === 'admin' || project.memberIds.includes(member.id)).map((member) => member.id))
    const now = new Date().toISOString()
    this.database.transaction((database) => {
      for (const recipientId of new Set(input.recipientIds as string[])) {
        if (recipientId === actor.id || !allowed.has(recipientId)) continue
        const existing = database.prepare('SELECT id FROM notifications WHERE job_id = ? AND recipient_id = ? AND read_at IS NULL').get(job.id, recipientId)
        if (existing) continue
        const notification: MentionNotification = {
          id: randomUUID(),
          jobId: job.id,
          jobTitle: job.title,
          projectId: project.id,
          projectName: project.name,
          senderId: actor.id,
          senderName: actor.name,
          recipientId,
          trigger: 'manual',
          createdAt: now,
        }
        database.prepare('INSERT INTO notifications (id, recipient_id, sender_id, job_id, project_id, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(notification.id, recipientId, actor.id, job.id, project.id, JSON.stringify(notification), now)
      }
    })
  }

  markNotificationRead(actor: Member, notificationId: string) {
    const result = this.database.connection.prepare('UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ? AND recipient_id = ?')
      .run(new Date().toISOString(), notificationId, actor.id)
    if (!result.changes) throw new HttpError(404, '提醒不存在。')
  }

  markAllNotificationsRead(actor: Member) {
    this.database.connection.prepare('UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE recipient_id = ?').run(new Date().toISOString(), actor.id)
  }

  quotaAllocated() {
    return allocatedQuota(this.auth.listUsers())
  }
}
