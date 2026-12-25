import type { IncomingMessage, ServerResponse } from 'node:http'
import { logServerError } from '../log.ts'
import type { ActivityAction } from '../../src/features/activity/types.ts'
import type { TeamQuotaSettings } from '../../src/features/usage/types.ts'
import { requestUser } from '../auth/middleware.ts'
import type { AppConfig } from '../config.ts'
import { HttpError, readJson, requestPath, sendJson, type Next } from '../http.ts'
import { WorkspaceService } from './service.ts'

function decode(value: string) {
  try { return decodeURIComponent(value) } catch { throw new HttpError(400, '资源 ID 编码无效。') }
}

export function createWorkspaceMiddleware(config: AppConfig, workspace: WorkspaceService, onProjectDeleted?: () => void) {
  return async function middleware(request: IncomingMessage, response: ServerResponse, next: Next) {
    const pathname = requestPath(request)
    const relevant = pathname === '/api/workspace' || pathname === '/api/usage/team' || pathname === '/api/activities'
      || pathname === '/api/artifacts' || pathname.startsWith('/api/artifacts/')
      || pathname === '/api/projects' || pathname.startsWith('/api/projects/')
      || pathname === '/api/members' || pathname.startsWith('/api/members/')
      || pathname === '/api/notifications' || pathname.startsWith('/api/notifications/')
    if (!relevant) { next(); return }
    if (config.mode === 'demo') { next(); return }
    try {
      const actor = requestUser(request)
      if (!actor) throw new HttpError(401, '请先登录。')

      if (pathname === '/api/workspace' && request.method === 'GET') { sendJson(response, 200, workspace.snapshot(actor)); return }
      if (pathname === '/api/artifacts' && request.method === 'GET') { sendJson(response, 200, workspace.snapshot(actor).artifacts); return }
      const artifactMatch = pathname.match(/^\/api\/artifacts\/([^/]+)$/)
      if (artifactMatch && request.method === 'GET') { sendJson(response, 200, workspace.getArtifact(actor, decode(artifactMatch[1]))); return }

      if (pathname === '/api/projects' && request.method === 'POST') {
        sendJson(response, 201, workspace.createProject(actor, await readJson(request)))
        return
      }
      const projectMatch = pathname.match(/^\/api\/projects\/([^/]+)$/)
      if (projectMatch && request.method === 'PATCH') {
        workspace.updateProject(actor, decode(projectMatch[1]), await readJson(request))
        sendJson(response, 200, { ok: true })
        return
      }
      if (projectMatch && request.method === 'DELETE') {
        workspace.deleteProject(actor, decode(projectMatch[1]))
        try { onProjectDeleted?.() } catch (reason) { logServerError('[atelier-project-file-cleanup]', reason) }
        sendJson(response, 200, { ok: true })
        return
      }
      const archiveMatch = pathname.match(/^\/api\/projects\/([^/]+)\/archive$/)
      if (archiveMatch && request.method === 'PUT') {
        const input = await readJson<{ archived?: unknown }>(request)
        workspace.setProjectArchived(actor, decode(archiveMatch[1]), input.archived !== false)
        sendJson(response, 200, { ok: true })
        return
      }
      const projectMembersMatch = pathname.match(/^\/api\/projects\/([^/]+)\/members$/)
      if (projectMembersMatch && request.method === 'PUT') {
        const input = await readJson<{ memberIds?: unknown }>(request)
        workspace.updateProjectMembers(actor, decode(projectMembersMatch[1]), input.memberIds)
        sendJson(response, 200, { ok: true })
        return
      }

      if (pathname === '/api/members' && request.method === 'POST') {
        sendJson(response, 201, await workspace.createMember(actor, await readJson(request)))
        return
      }
      const memberMatch = pathname.match(/^\/api\/members\/([^/]+)$/)
      if (memberMatch && request.method === 'DELETE') {
        workspace.deleteMember(actor, decode(memberMatch[1]))
        sendJson(response, 200, { ok: true })
        return
      }
      const passwordResetMatch = pathname.match(/^\/api\/members\/([^/]+)\/password$/)
      if (passwordResetMatch && request.method === 'PUT') {
        const input = await readJson<{ password?: unknown }>(request)
        await workspace.resetMemberPassword(actor, decode(passwordResetMatch[1]), input.password)
        sendJson(response, 200, { ok: true })
        return
      }
      const statusMatch = pathname.match(/^\/api\/members\/([^/]+)\/status$/)
      if (statusMatch && request.method === 'PATCH') {
        const input = await readJson<{ disabled?: unknown }>(request)
        if (typeof input.disabled !== 'boolean') throw new HttpError(400, '成员禁用状态必须是布尔值。')
        workspace.setMemberDisabled(actor, decode(statusMatch[1]), input.disabled)
        sendJson(response, 200, { ok: true })
        return
      }
      const roleMatch = pathname.match(/^\/api\/members\/([^/]+)\/role$/)
      if (roleMatch && request.method === 'PATCH') {
        const input = await readJson<{ accessRole?: 'admin' | 'member' }>(request)
        if (!['admin', 'member'].includes(String(input.accessRole))) throw new HttpError(400, '成员角色无效。')
        workspace.changeMemberRole(actor, decode(roleMatch[1]), input.accessRole as 'admin' | 'member')
        sendJson(response, 200, { ok: true })
        return
      }
      const memberProjectsMatch = pathname.match(/^\/api\/members\/([^/]+)\/projects$/)
      if (memberProjectsMatch && request.method === 'PUT') {
        const input = await readJson<{ projectIds?: unknown }>(request)
        workspace.updateMemberProjects(actor, decode(memberProjectsMatch[1]), input.projectIds)
        sendJson(response, 200, { ok: true })
        return
      }
      const quotaMatch = pathname.match(/^\/api\/members\/([^/]+)\/quota$/)
      if (quotaMatch && request.method === 'PUT') {
        const input = await readJson<{ limit?: number }>(request)
        workspace.updateMemberQuota(actor, decode(quotaMatch[1]), Number(input.limit))
        sendJson(response, 200, { ok: true })
        return
      }
      if (pathname === '/api/usage/team' && request.method === 'PUT') {
        sendJson(response, 200, workspace.updateTeamQuota(actor, await readJson<TeamQuotaSettings>(request)))
        return
      }

      if (pathname === '/api/activities' && request.method === 'POST') {
        const input = await readJson<{ action: ActivityAction; message: string; projectId?: string | null; jobId?: string }>(request)
        sendJson(response, 201, workspace.recordActivity(actor, input))
        return
      }
      if (pathname === '/api/notifications' && request.method === 'POST') {
        const input = await readJson<{ jobId: unknown; recipientIds: unknown; trigger: unknown }>(request)
        workspace.sendMentions(actor, input)
        sendJson(response, 201, { ok: true })
        return
      }
      if (pathname === '/api/notifications/read-all' && request.method === 'PUT') {
        workspace.markAllNotificationsRead(actor)
        sendJson(response, 200, { ok: true })
        return
      }
      const notificationMatch = pathname.match(/^\/api\/notifications\/([^/]+)\/read$/)
      if (notificationMatch && request.method === 'PUT') {
        workspace.markNotificationRead(actor, decode(notificationMatch[1]))
        sendJson(response, 200, { ok: true })
        return
      }
      throw new HttpError(404, '工作区接口不存在。')
    } catch (reason) {
      const status = reason instanceof HttpError ? reason.status : reason instanceof Error ? 400 : 500
      if (status === 500) logServerError('[atelier-workspace]', reason)
      sendJson(response, status, { error: reason instanceof Error ? reason.message : '工作区请求处理失败。' })
    }
  }
}
