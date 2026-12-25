import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Member } from '../../src/features/members/types.ts'
import type { AppConfig } from '../config.ts'
import { checkSameOrigin, HttpError, readJson, requestPath, sendJson, type Next } from '../http.ts'
import { AuthService } from './service.ts'
import { authenticateWorker } from '../workers/auth.ts'
import { RateLimitError, RequestRateLimiter } from '../rate-limit.ts'
import { logServerError } from '../log.ts'

const COOKIE_NAME = 'atelier_session'
const requestUsers = new WeakMap<IncomingMessage, Member>()

interface LoginAttempt {
  failures: number
  resetAt: number
}

const loginAttempts = new Map<string, LoginAttempt>()

export function requestUser(request: IncomingMessage) {
  return requestUsers.get(request) ?? null
}

export function sessionToken(request: IncomingMessage) {
  const cookies = request.headers.cookie?.split(';') ?? []
  for (const cookie of cookies) {
    const [name, ...value] = cookie.trim().split('=')
    if (name === COOKIE_NAME) return decodeURIComponent(value.join('='))
  }
  return undefined
}

function sessionCookie(token: string, expiresAt: string, secure: boolean) {
  const maxAge = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000))
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`
}

function clearCookie(secure: boolean) {
  return `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? '; Secure' : ''}`
}

function requireAdmin(request: IncomingMessage) {
  const user = requestUser(request)
  if (!user) throw new HttpError(401, '请先登录。')
  if (user.accessRole !== 'admin') throw new HttpError(403, '当前账号没有管理员权限。')
  return user
}

function reserveLoginAttempt(request: IncomingMessage, username: unknown) {
  const key = `${request.socket.remoteAddress ?? 'unknown'}:${String(username).trim().toLowerCase()}`
  const now = Date.now()
  let attempt = loginAttempts.get(key)
  if (attempt && attempt.resetAt <= now) {
    loginAttempts.delete(key)
    attempt = undefined
  }
  if (attempt && attempt.failures >= 5) throw new HttpError(429, '登录尝试过多，请稍后再试。')
  // 在任何密码哈希 await 之前同步预占，其他并发请求会立即看到这次尝试。
  if (attempt) attempt.failures += 1
  else loginAttempts.set(key, { failures: 1, resetAt: now + 15 * 60 * 1000 })
  return key
}

function releaseLoginAttempt(key: string) {
  const attempt = loginAttempts.get(key)
  if (!attempt) return
  attempt.failures = Math.max(0, attempt.failures - 1)
  if (!attempt.failures) loginAttempts.delete(key)
}

export function createAuthMiddleware(config: AppConfig, auth: AuthService) {
  const rateLimiter = new RequestRateLimiter(config)
  return async function middleware(request: IncomingMessage, response: ServerResponse, next: Next) {
    const pathname = requestPath(request)
    if (!pathname.startsWith('/api/')) { next(); return }
    try {
      checkSameOrigin(request)
      rateLimiter.check(request, pathname)
      if (pathname.startsWith('/api/worker/')) {
        authenticateWorker(request, config)
        next()
        return
      }
      const token = sessionToken(request)
      const user = config.mode === 'team' ? auth.resolveToken(token) : null
      if (user) requestUsers.set(request, user)

      if (pathname === '/api/auth/status' && request.method === 'GET') {
        sendJson(response, 200, {
          mode: config.mode,
          needsSetup: config.mode === 'team' ? auth.needsSetup() : false,
          authenticated: config.mode === 'demo' || Boolean(user),
          user,
          profileSetupRequired: user ? auth.requiresProfileSetup(user.id) : false,
          workspaceName: auth.getWorkspaceName(),
        })
        return
      }
      if (pathname === '/api/server/status') { next(); return }

      if (pathname.startsWith('/api/auth/')) {
        if (config.mode === 'demo') throw new HttpError(400, 'Demo 模式使用成员切换，不需要账号登录。')
        if (pathname === '/api/auth/setup' && request.method === 'POST') {
          const result = await auth.setup(await readJson(request))
          response.setHeader('Set-Cookie', sessionCookie(result.session.token, result.session.expiresAt, config.cookieSecure))
          sendJson(response, 201, { user: result.user, workspaceName: result.workspaceName })
          return
        }
        if (pathname === '/api/auth/login' && request.method === 'POST') {
          const input = await readJson<{ username?: unknown; password?: unknown }>(request)
          const key = reserveLoginAttempt(request, input.username)
          try {
            const result = await auth.login(input.username, input.password)
            loginAttempts.delete(key)
            response.setHeader('Set-Cookie', sessionCookie(result.session.token, result.session.expiresAt, config.cookieSecure))
            sendJson(response, 200, { user: result.user, profileSetupRequired: result.profileSetupRequired })
          } catch (reason) {
            if (!(reason instanceof HttpError && reason.status === 401)) releaseLoginAttempt(key)
            throw reason
          }
          return
        }
        if (!user) throw new HttpError(401, '请先登录。')
        if (pathname === '/api/auth/me' && request.method === 'GET') { sendJson(response, 200, { user }); return }
        if (pathname === '/api/auth/logout' && request.method === 'POST') {
          auth.logout(token)
          response.setHeader('Set-Cookie', clearCookie(config.cookieSecure))
          sendJson(response, 200, { ok: true })
          return
        }
        if (pathname === '/api/auth/complete-profile' && request.method === 'POST') {
          const input = await readJson<{ username?: unknown; displayName?: unknown; password?: unknown }>(request)
          const result = await auth.completeProfileSetup(user.id, token, input)
          sendJson(response, 200, result)
          return
        }
        if (pathname === '/api/auth/change-password' && request.method === 'POST') {
          const input = await readJson<{ currentPassword?: unknown; nextPassword?: unknown }>(request)
          await auth.changePassword(user.id, token, input.currentPassword, input.nextPassword)
          sendJson(response, 200, { ok: true })
          return
        }
        throw new HttpError(404, '认证接口不存在。')
      }

      if (config.mode === 'demo') { next(); return }
      if (!user) throw new HttpError(401, '请先登录。')
      if (pathname === '/api/integrations' || pathname.startsWith('/api/integrations/') || pathname === '/api/skills/import-github' || pathname.startsWith('/api/queue/') || pathname === '/api/server/activate-demo') {
        requireAdmin(request)
      }
      if (['/api/jobs/bootstrap', '/api/jobs/routing', '/api/jobs/reset', '/api/jobs/rename-project'].includes(pathname)) {
        requireAdmin(request)
      }
      next()
    } catch (reason) {
      const status = reason instanceof HttpError ? reason.status : 500
      if (reason instanceof RateLimitError) response.setHeader('Retry-After', String(reason.retryAfterSeconds))
      if (status === 500) logServerError('[atelier-auth]', reason)
      sendJson(response, status, { error: reason instanceof Error ? reason.message : '认证请求处理失败。' })
    }
  }
}
