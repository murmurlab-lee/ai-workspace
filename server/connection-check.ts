import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import type { PublicRuntimeConfig } from './config'
import { loadAppConfig, publicRuntimeConfig } from './config.ts'

type Next = (error?: unknown) => void

function sendJson(response: ServerResponse, status: number, value: unknown) {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.end(JSON.stringify(value))
}

export function createConnectionCheckMiddleware(runtimeConfig?: PublicRuntimeConfig) {
  const runtime = runtimeConfig ?? publicRuntimeConfig(loadAppConfig())
  return async function middleware(request: IncomingMessage, response: ServerResponse, next: Next) {
    const pathname = (request.url ?? '').split('?')[0]
    if (pathname === '/api/server/status' && request.method === 'GET') {
      sendJson(response, 200, { ok: true, service: 'Atelier application server', checkedAt: new Date().toISOString(), ...runtime })
      return
    }
    if (pathname !== '/api/integrations/test') { next(); return }
    if (request.method !== 'POST') { sendJson(response, 405, { error: '仅支持 POST 检测请求。' }); return }
    // 旧接口允许浏览器自选 URL 和环境变量，已关闭。Team 使用服务端保存的 Provider ID，
    // 由 integrations/routes.ts 强制管理员鉴权；Demo 不允许任何外联检测。
    sendJson(response, 403, {
      error: runtime.mode === 'demo'
        ? 'Demo 模式不提供外部连接检测。请在 Team 模式由管理员保存 Provider 后检测。'
        : '请使用已保存 Provider 的管理员检测接口，不能从浏览器指定 URL 或环境变量。',
    })
  }
}

export function connectionCheckPlugin(): Plugin {
  const config = loadAppConfig()
  const developmentRuntime: PublicRuntimeConfig = {
    ...publicRuntimeConfig(config),
    teamSwitchAvailable: config.demoTeamSwitch &&
      ['127.0.0.1', 'localhost', '::1'].includes(config.host),
  }
  const developmentMiddleware = createConnectionCheckMiddleware(developmentRuntime)
  const previewMiddleware = createConnectionCheckMiddleware()
  return {
    name: 'atelier-connection-check-api',
    configureServer(server) { server.middlewares.use((request, response, next) => { void developmentMiddleware(request, response, next) }) },
    configurePreviewServer(server) { server.middlewares.use((request, response, next) => { void previewMiddleware(request, response, next) }) },
  }
}
