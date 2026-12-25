import type { IncomingMessage, ServerResponse } from 'node:http'
import { logServerError } from '../log.ts'
import { requestUser } from '../auth/middleware.ts'
import type { AppConfig } from '../config.ts'
import { HttpError, readJson, requestPath, sendJson, type Next } from '../http.ts'
import type { SkillRegistryService } from './service.ts'

function decode(value: string) {
  try { return decodeURIComponent(value) } catch { throw new HttpError(400, 'Skill ID 编码无效。') }
}

export function createRegistryMiddleware(config: AppConfig, registry: SkillRegistryService) {
  return async function middleware(request: IncomingMessage, response: ServerResponse, next: Next) {
    const pathname = requestPath(request)
    if (pathname !== '/api/skills' && !pathname.startsWith('/api/skills/')) { next(); return }
    if (pathname === '/api/skills/import-github') { next(); return }
    if (config.mode === 'demo') { next(); return }
    try {
      const actor = requestUser(request)
      if (!actor) throw new HttpError(401, '请先登录。')
      if (pathname === '/api/skills' && request.method === 'GET') { sendJson(response, 200, registry.list(actor)); return }
      if (pathname === '/api/skills' && request.method === 'POST') {
        const input = await readJson<{ manifest?: unknown; source?: unknown }>(request, 6_000_000)
        sendJson(response, 201, registry.create(actor, input.manifest, input.source))
        return
      }
      const reviewMatch = pathname.match(/^\/api\/skills\/([^/]+)\/versions\/([^/]+)\/review$/)
      if (reviewMatch && request.method === 'POST') {
        const input = await readJson<{ decision?: unknown; note?: unknown }>(request, 10_000)
        sendJson(response, 200, registry.review(actor, decode(reviewMatch[1]), decode(reviewMatch[2]), input.decision, input.note))
        return
      }
      const versionsMatch = pathname.match(/^\/api\/skills\/([^/]+)\/versions$/)
      if (versionsMatch && request.method === 'GET') { sendJson(response, 200, registry.listVersions(actor, decode(versionsMatch[1]))); return }
      if (versionsMatch && request.method === 'POST') {
        const input = await readJson<{ manifest?: unknown; source?: unknown }>(request, 6_000_000)
        sendJson(response, 201, registry.addVersion(actor, decode(versionsMatch[1]), input.manifest, input.source))
        return
      }
      const publishMatch = pathname.match(/^\/api\/skills\/([^/]+)\/publish$/)
      if (publishMatch && request.method === 'POST') {
        const input = await readJson<{ versionId?: unknown }>(request)
        sendJson(response, 200, registry.publish(actor, decode(publishMatch[1]), input.versionId))
        return
      }
      const disableMatch = pathname.match(/^\/api\/skills\/([^/]+)\/disable$/)
      if (disableMatch && request.method === 'POST') { sendJson(response, 200, registry.disable(actor, decode(disableMatch[1]))); return }
      const enableMatch = pathname.match(/^\/api\/skills\/([^/]+)\/enable$/)
      if (enableMatch && request.method === 'POST') { sendJson(response, 200, registry.enable(actor, decode(enableMatch[1]))); return }
      const skillMatch = pathname.match(/^\/api\/skills\/([^/]+)$/)
      if (skillMatch && request.method === 'GET') { sendJson(response, 200, registry.get(actor, decode(skillMatch[1]))); return }
      if (skillMatch && request.method === 'DELETE') {
        const input = await readJson<{ confirmation?: unknown }>(request)
        sendJson(response, 200, registry.remove(actor, decode(skillMatch[1]), input.confirmation))
        return
      }
      if (skillMatch && request.method === 'PATCH') {
        const input = await readJson<{ displayName?: unknown }>(request)
        sendJson(response, 200, registry.rename(actor, decode(skillMatch[1]), input.displayName))
        return
      }
      throw new HttpError(404, 'Skill Registry 接口不存在。')
    } catch (reason) {
      const status = reason instanceof HttpError ? reason.status : 500
      if (status === 500) logServerError('[atelier-registry]', reason)
      sendJson(response, status, { error: reason instanceof Error ? reason.message : 'Skill Registry 请求处理失败。' })
    }
  }
}
