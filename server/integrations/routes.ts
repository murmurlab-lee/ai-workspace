import type { IncomingMessage, ServerResponse } from 'node:http'
import { logServerError } from '../log.ts'
import type { ApiProviderInput } from '../../src/features/integrations/types.ts'
import { requestUser } from '../auth/middleware.ts'
import type { AppConfig } from '../config.ts'
import { HttpError, readJson, requestPath, sendJson, type Next } from '../http.ts'
import type { ProviderService } from './service.ts'

function decode(value: string) {
  try { return decodeURIComponent(value) } catch { throw new HttpError(400, '资源 ID 编码无效。') }
}

export function createIntegrationMiddleware(config: AppConfig, integrations: ProviderService) {
  return async function middleware(request: IncomingMessage, response: ServerResponse, next: Next) {
    const pathname = requestPath(request)
    if (pathname !== '/api/integrations' && !pathname.startsWith('/api/integrations/')) { next(); return }
    if (config.mode === 'demo') { next(); return }
    try {
      const actor = requestUser(request)
      if (!actor) throw new HttpError(401, '请先登录。')
      if (actor.accessRole !== 'admin') throw new HttpError(403, '当前账号没有管理员权限。')
      if (pathname === '/api/integrations' && request.method === 'GET') { sendJson(response, 200, integrations.list()); return }
      if (pathname === '/api/integrations/providers' && request.method === 'POST') {
        sendJson(response, 201, integrations.save(actor, await readJson<ApiProviderInput>(request)))
        return
      }
      const providerMatch = pathname.match(/^\/api\/integrations\/providers\/([^/]+)$/)
      if (providerMatch && request.method === 'PATCH') {
        sendJson(response, 200, integrations.save(actor, await readJson<ApiProviderInput>(request), decode(providerMatch[1])))
        return
      }
      if (providerMatch && request.method === 'DELETE') {
        integrations.deleteProvider(actor, decode(providerMatch[1]))
        sendJson(response, 200, { ok: true })
        return
      }
      const statusMatch = pathname.match(/^\/api\/integrations\/providers\/([^/]+)\/status$/)
      if (statusMatch && request.method === 'PATCH') {
        const input = await readJson<{ disabled?: unknown }>(request)
        if (typeof input.disabled !== 'boolean') throw new HttpError(400, 'API 停用状态必须是布尔值。')
        sendJson(response, 200, integrations.setDisabled(actor, decode(statusMatch[1]), input.disabled))
        return
      }
      const testMatch = pathname.match(/^\/api\/integrations\/providers\/([^/]+)\/test$/)
      if (testMatch && request.method === 'POST') {
        sendJson(response, 200, await integrations.test(actor, decode(testMatch[1])))
        return
      }
      const skillMatch = pathname.match(/^\/api\/integrations\/skills\/([^/]+)$/)
      if (skillMatch && request.method === 'PUT') {
        const input = await readJson<{ providerId?: unknown; fallbackSkillName?: unknown; capability?: unknown; role?: unknown }>(request)
        sendJson(response, 200, integrations.bindSkill(actor, {
          skillId: decode(skillMatch[1]),
          providerId: input.providerId ?? null,
          fallbackSkillName: input.fallbackSkillName,
          capability: input.capability,
          role: input.role,
        }))
        return
      }
      throw new HttpError(404, 'Provider 管理接口不存在。')
    } catch (reason) {
      const status = reason instanceof HttpError ? reason.status : 500
      if (status === 500) logServerError('[atelier-integrations]', reason)
      sendJson(response, status, { error: reason instanceof Error ? reason.message : 'Provider 请求处理失败。' })
    }
  }
}
