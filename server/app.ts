import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { logServerError } from './log.ts'
import { extname, resolve, sep } from 'node:path'
import { createAuthMiddleware } from './auth/middleware.ts'
import { AuthService } from './auth/service.ts'
import type { AppConfig } from './config.ts'
import { publicRuntimeConfig } from './config.ts'
import { createConnectionCheckMiddleware } from './connection-check.ts'
import { AppDatabase } from './db/index.ts'
import { createIntegrationMiddleware } from './integrations/routes.ts'
import { ProviderSecretBox } from './integrations/secrets.ts'
import { ProviderService } from './integrations/service.ts'
import { createJobQueueMiddleware } from './job-queue.ts'
import { JobQueueStore } from './job-store.ts'
import { createRegistryMiddleware } from './registry/routes.ts'
import { SkillRegistryService } from './registry/service.ts'
import { createSkillSourceMiddleware } from './skill-source.ts'
import { createStorageMiddleware } from './storage/routes.ts'
import { LocalFileStorageService } from './storage/service.ts'
import { createWorkspaceMiddleware } from './workspace/routes.ts'
import { WorkspaceService } from './workspace/service.ts'
import { SkillWorkerRuntime } from './workers/runtime.ts'
import { LocalSkillWorkerGateway } from './workers/local-gateway.ts'
import { createWorkerApiMiddleware } from './workers/http-api.ts'
import { createDefaultWorkerAdapters } from './workers/default-adapters.ts'
import type { WorkerAdapter } from '../packages/skill-sdk/index.ts'
import { SERVER_WORKER_QUEUE_KEYS } from './workers/routes.ts'
import { createTeamActivationMiddleware } from './team-activation.ts'

type Next = (error?: unknown) => void
type ApiMiddleware = (request: IncomingMessage, response: ServerResponse, next: Next) => Promise<void>

const contentTypes: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

function sendJson(response: ServerResponse, status: number, value: unknown) {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.end(JSON.stringify(value))
}

function staticPath(distDir: string, requestUrl: string) {
  const pathname = decodeURIComponent(new URL(requestUrl, 'http://localhost').pathname)
  const root = resolve(distDir)
  const candidate = resolve(root, `.${pathname}`)
  if (candidate !== root && !candidate.startsWith(`${root}${sep}`)) return null
  if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  if (extname(pathname)) return null
  const index = resolve(root, 'index.html')
  return existsSync(index) ? index : null
}

function serveStatic(config: AppConfig, request: IncomingMessage, response: ServerResponse) {
  if (!['GET', 'HEAD'].includes(request.method ?? '')) {
    sendJson(response, 405, { error: '仅支持 GET 或 HEAD 请求。' })
    return
  }
  let filePath: string | null
  try {
    filePath = staticPath(config.distDir, request.url ?? '/')
  } catch {
    sendJson(response, 400, { error: '请求路径无效。' })
    return
  }
  if (!filePath) {
    if (!existsSync(resolve(config.distDir, 'index.html'))) {
      sendJson(response, 503, { error: '前端尚未构建，请先运行 npm run build。' })
    } else sendJson(response, 404, { error: '文件不存在。' })
    return
  }
  const stat = statSync(filePath)
  response.statusCode = 200
  response.setHeader('Content-Type', contentTypes[extname(filePath).toLowerCase()] ?? 'application/octet-stream')
  response.setHeader('Content-Length', stat.size)
  response.setHeader('Cache-Control', filePath.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache')
  if (request.method === 'HEAD') { response.end(); return }
  const stream = createReadStream(filePath)
  stream.on('error', () => response.destroy())
  stream.pipe(response)
}

export interface AtelierApplication {
  server: Server
  close(): Promise<void>
}

export interface AtelierApplicationDependencies {
  workerAdapters?: readonly WorkerAdapter[]
  localConsoleKey?: string
}

export function createApplication(config: AppConfig, dependencies: AtelierApplicationDependencies = {}): AtelierApplication {
  const database = new AppDatabase(config.databasePath)
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const storage = new LocalFileStorageService(database, workspace, config.storageDir, { maxTotalBytes: config.storageMaxBytes })
  const providers = new ProviderService(database, new ProviderSecretBox(config.dataDir), fetch, { allowPrivateNetwork: config.allowPrivateNetwork })
  const registry = new SkillRegistryService(database)
  const store = new JobQueueStore(database, config.jobStorePath)
  const gateway = new LocalSkillWorkerGateway({ store, auth, workspace, storage, providers })
  const worker = config.mode === 'team' && config.embeddedWorker ? new SkillWorkerRuntime({
    gateway,
    adapters: dependencies.workerAdapters ?? createDefaultWorkerAdapters(config),
    queueKeys: dependencies.workerAdapters ? undefined : SERVER_WORKER_QUEUE_KEYS,
    executionTimeoutMs: config.jobTimeoutMs,
  }) : null
  worker?.start()
  let application: AtelierApplication | undefined
  const restart = () => {
    setTimeout(() => {
      if (!application) {
        logServerError('[atelier-server:restart]', new Error('应用尚未完成初始化，无法安全重启。'))
        process.exit(1)
      }
      void application.close().then(
        () => process.exit(78),
        (reason) => {
          logServerError('[atelier-server:restart]', reason)
          process.exit(1)
        },
      )
    }, 150)
  }
  const middlewares: ApiMiddleware[] = [
    createAuthMiddleware(config, auth),
    createTeamActivationMiddleware(config, { restart }),
    createWorkspaceMiddleware(config, workspace, () => storage.cleanupOrphanFiles(0)),
    createConnectionCheckMiddleware(publicRuntimeConfig(config)),
    createIntegrationMiddleware(config, providers),
    createRegistryMiddleware(config, registry),
    createWorkerApiMiddleware({ store, auth, storage, providers, workspace }),
    createStorageMiddleware(config, storage, { restart, consoleKey: dependencies.localConsoleKey }),
    createSkillSourceMiddleware(config),
    createJobQueueMiddleware(store, { config, workspace, providers, registry }),
  ]
  const server = createServer((request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('X-Frame-Options', 'SAMEORIGIN')
    response.setHeader('Referrer-Policy', 'same-origin')
    let index = 0
    const next: Next = (error) => {
      if (response.writableEnded) return
      if (error) {
        logServerError('[atelier-server]', error)
        sendJson(response, 500, { error: '服务端请求处理失败。' })
        return
      }
      const middleware = middlewares[index++]
      if (middleware) { void middleware(request, response, next).catch(next); return }
      if ((request.url ?? '').startsWith('/api/')) { sendJson(response, 404, { error: 'API 接口不存在。' }); return }
      serveStatic(config, request, response)
    }
    next()
  })
  let closePromise: Promise<void> | undefined
  application = {
    server,
    close: () => {
      if (!closePromise) {
        closePromise = (async () => {
          await worker?.stop()
          await new Promise<void>((resolveClose, rejectClose) => {
            server.close((error) => { if (error) rejectClose(error); else resolveClose() })
          })
          database.close()
        })()
      }
      return closePromise
    },
  }
  return application
}
