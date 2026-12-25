import type { IncomingMessage, ServerResponse } from 'node:http'
import { logServerError } from './log.ts'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import type { Plugin } from 'vite'
import type { BootstrapJobStoreInput, JobDetailsInput } from './job-store'
import { JobQueueStore, JobStoreError } from './job-store.ts'
import { loadAppConfig } from './config.ts'
import type {
  CompleteLeasedJobInput,
  EnqueueJobInput,
  FailLeasedJobInput,
  HeartbeatLeaseInput,
  LeaseNextJobInput,
  ProgressLeasedJobInput,
} from '../src/features/jobs/queue-service'
import type { ConfirmationInput, CreateJobRequest, Job } from '../src/features/jobs/types'
import type { SkillManifest } from '../src/registry/types.ts'
import { requestUser } from './auth/middleware.ts'
import { AuthService } from './auth/service.ts'
import type { AppConfig } from './config.ts'
import { AppDatabase } from './db/index.ts'
import { HttpError } from './http.ts'
import { WorkspaceService } from './workspace/service.ts'
import { ProviderSecretBox } from './integrations/secrets.ts'
import { ProviderService } from './integrations/service.ts'
import { LocalFileStorageService } from './storage/service.ts'
import { SkillWorkerRuntime } from './workers/runtime.ts'
import { LocalSkillWorkerGateway } from './workers/local-gateway.ts'
import { createWorkerApiMiddleware } from './workers/http-api.ts'
import { createDefaultWorkerAdapters } from './workers/default-adapters.ts'
import { LIGHTING_SKILL_ID } from './workers/lighting-consultant-adapter.ts'
import { renderLightingAnnotation, renderLightingAnnotationData } from './workers/lighting-annotation.ts'
import { PDF_HTML_SKILL_ID } from './workers/pdf-html-adapter.ts'
import { CAD_DETAIL_SKILL_ID } from './workers/cad-detail-adapter.ts'
import { getServerManifest } from './local-registry.ts'
import { SkillRegistryService } from './registry/service.ts'
import { findServerExecutionRoute, SERVER_WORKER_QUEUE_KEYS } from './workers/routes.ts'

const MAX_BODY_BYTES = 2_000_000

type Next = (error?: unknown) => void

function sendJson(response: ServerResponse, status: number, value: unknown) {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.end(JSON.stringify(value))
}

async function readJson<T>(request: IncomingMessage): Promise<T> {
  let body = ''
  for await (const chunk of request) {
    body += String(chunk)
    if (body.length > MAX_BODY_BYTES) throw new JobStoreError(413, '请求内容过大。')
  }
  if (!body) return {} as T
  try {
    const value = JSON.parse(body) as unknown
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('请求必须是 JSON 对象。')
    return value as T
  } catch (reason) {
    throw new JobStoreError(400, reason instanceof Error ? reason.message : 'JSON 请求格式无效。')
  }
}

function bootstrapInput(value: BootstrapJobStoreInput): BootstrapJobStoreInput {
  if (!Array.isArray(value.jobs) || !Array.isArray(value.providers) || !Array.isArray(value.integrations)) {
    throw new JobStoreError(400, '初始化数据需要 jobs、providers 和 integrations 数组。')
  }
  return value
}

function decodeJobId(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    throw new JobStoreError(400, '任务 ID 编码无效。')
  }
}

function serverExecutionRoute(manifest: SkillManifest) {
  const route = findServerExecutionRoute(manifest)
  if (!route) throw new JobStoreError(409, '这个 Skill 尚未配置真实服务端 Worker Adapter，不能作为真实任务提交。')
  return route
}

interface JobQueueSecurity {
  config: AppConfig
  workspace: WorkspaceService
  providers?: ProviderService
  registry?: SkillRegistryService
}

function createMiddleware(store: JobQueueStore, security?: JobQueueSecurity) {
  const demoMode = !security || security.config.mode === 'demo'
  const executionBlocked = (job: Job) => {
    const manifest = getServerManifest(job.skillId) ?? job.manifestSnapshot
    return demoMode && manifest.extensions?.execution?.demo?.allow_new_tasks === false
  }
  const requireExecutionAllowed = (job: Job) => {
    if (executionBlocked(job)) throw new JobStoreError(403, 'Demo 模式仅支持查看这个 Skill 的示例；请在 Team 模式接入真实 Worker 后执行。')
  }
  const authorize = (request: IncomingMessage, job: Job) => {
    if (!security || security.config.mode === 'demo') return
    const actor = requestUser(request)
    if (!actor) throw new JobStoreError(401, '请先登录。')
    if (!security.workspace.canAccessProject(actor, job.projectId)) throw new JobStoreError(404, '任务不存在，或你没有项目访问权限。')
  }
  const requireAdmin = (request: IncomingMessage) => {
    if (!security || security.config.mode === 'demo') return
    const actor = requestUser(request)
    if (!actor) throw new JobStoreError(401, '请先登录。')
    if (actor.accessRole !== 'admin') throw new JobStoreError(403, '当前账号没有管理员权限。')
  }
  return async (request: IncomingMessage, response: ServerResponse, next: Next) => {
    const pathname = (request.url ?? '').split('?')[0]
    const isJobs = pathname === '/api/jobs'
    const isJobPath = pathname.startsWith('/api/jobs/')
    const isQueue = pathname.startsWith('/api/queue/')
    if (!isJobs && !isJobPath && !isQueue) { next(); return }

    try {
      if (isJobs && request.method === 'GET') {
        let snapshot
        if (security?.config.mode === 'team') {
          const actor = requestUser(request)
          if (!actor) throw new JobStoreError(401, '请先登录。')
          snapshot = await store.snapshotForProjects(security.workspace.visibleProjectIds(actor))
        } else {
          snapshot = await store.snapshot()
        }
        sendJson(response, 200, snapshot)
        return
      }
      if (isJobs && request.method === 'POST') {
        const input = await readJson<CreateJobRequest>(request)
        let actorId: string | undefined
        if (security?.config.mode === 'team') {
          const actor = requestUser(request)
          if (!actor) throw new JobStoreError(401, '请先登录。')
          actorId = actor.id
          if (!input.projectId || !security.workspace.canAccessProject(actor, input.projectId)) throw new JobStoreError(404, '项目不存在，或你没有访问权限。')
          const project = security.workspace.getProject(input.projectId)
          input.owner = { id: actor.id, name: actor.name }
          input.input = { ...input.input, project: project?.name ?? '' }
          if (!security.registry) throw new JobStoreError(503, '服务端 Skill Registry 尚未就绪。')
          const authoritative = security.registry.manifestForNewTask(input.skillVersionId)
          input.manifest = authoritative
          security.providers?.assertSkillRoutesEnabled(authoritative.name)
          const route = serverExecutionRoute(authoritative)
          input.queueKey = route.queueKey
          input.queueProviderName = route.queueProviderName
        } else {
          const authoritative = getServerManifest(input.skillVersionId)
          if (authoritative) input.manifest = authoritative
          if (input.manifest?.extensions?.execution?.demo?.allow_new_tasks === false) {
            throw new JobStoreError(403, 'Demo 模式仅支持查看这个 Skill 的示例；请在 Team 模式接入真实 Worker 后执行。')
          }
        }
        const created = await store.createJob(input, actorId)
        // 即使命中缓存，也按缓存中实际任务的归属重新授权，不能相信重放请求的项目字段。
        authorize(request, created)
        sendJson(response, 201, created)
        return
      }
      if (pathname === '/api/jobs/bootstrap' && request.method === 'POST') {
        requireAdmin(request)
        const input = bootstrapInput(await readJson<BootstrapJobStoreInput>(request))
        if (security?.config.mode === 'team') input.jobs = []
        else input.jobs = input.jobs.map((job) => {
          const manifest = getServerManifest(job.skillId)
          return manifest ? { ...job, manifestSnapshot: manifest } : job
        })
        sendJson(response, 200, await store.bootstrap(input))
        return
      }
      if (pathname === '/api/jobs/routing' && request.method === 'PUT') {
        requireAdmin(request)
        const input = bootstrapInput(await readJson<BootstrapJobStoreInput>(request))
        sendJson(response, 200, await store.syncRouting(input.providers, input.integrations))
        return
      }
      if (pathname === '/api/jobs/reset' && request.method === 'POST') {
        requireAdmin(request)
        if (security?.config.mode === 'team') throw new JobStoreError(403, 'Team 模式不提供演示数据重置。')
        sendJson(response, 200, await store.reset(bootstrapInput(await readJson<BootstrapJobStoreInput>(request))))
        return
      }
      if (pathname === '/api/jobs/delete-project' && request.method === 'POST') {
        requireAdmin(request)
        if (security?.config.mode === 'team') throw new JobStoreError(403, 'Team 模式请通过项目删除接口清理任务与成果。')
        const input = await readJson<{ projectId: string; projectName: string }>(request)
        await store.deleteProject(input.projectId, input.projectName)
        sendJson(response, 200, { ok: true })
        return
      }
      if (pathname === '/api/jobs/rename-project' && request.method === 'POST') {
        requireAdmin(request)
        const input = await readJson<{ projectId: string; previousName: string; nextName: string }>(request)
        sendJson(response, 200, await store.renameProject(input.projectId, input.previousName, input.nextName))
        return
      }

      const htmlPreviewMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/html-preview(?:\/(.*))?$/)
      if (htmlPreviewMatch && request.method === 'GET') {
        const jobId = decodeJobId(htmlPreviewMatch[1])
        const job = await store.getJob(jobId)
        authorize(request, job)
        if (job.skillId !== PDF_HTML_SKILL_ID) throw new JobStoreError(404, '这个任务没有 HTML 版式预览。')
        const root = resolve(security?.config.dataDir ?? resolve(process.cwd(), '.data'), 'worker', 'pdf-to-html-slides-v3', jobId.replace(/[^a-zA-Z0-9_-]/g, '_'), 'preview')
        let relative = htmlPreviewMatch[2] || 'index.html'
        try { relative = decodeURIComponent(relative) } catch { throw new JobStoreError(400, '预览资源路径编码无效。') }
        if (relative.includes('\0') || relative.includes('\\')) throw new JobStoreError(400, '预览资源路径无效。')
        const filePath = resolve(root, ...relative.split('/'))
        if (filePath !== root && !filePath.startsWith(`${root}${sep}`)) throw new JobStoreError(400, '预览资源不能越出任务目录。')
        let content: Buffer
        try { content = await readFile(filePath) } catch { throw new JobStoreError(404, '预览资源不存在或尚未生成。') }
        const contentTypes: Record<string, string> = {
          '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
          '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
        }
        response.statusCode = 200
        response.setHeader('Content-Type', contentTypes[extname(filePath).toLowerCase()] ?? 'application/octet-stream')
        response.setHeader('Cache-Control', 'private, no-store')
        if (extname(filePath).toLowerCase() === '.html') response.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'none'; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'")
        response.end(content)
        return
      }

      const cadReferenceMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/cad-reference\/(page-\d+\.png)$/)
      if (cadReferenceMatch && request.method === 'GET') {
        const jobId = decodeJobId(cadReferenceMatch[1])
        const job = await store.getJob(jobId)
        authorize(request, job)
        if (job.skillId !== CAD_DETAIL_SKILL_ID) throw new JobStoreError(404, '这个任务没有节点图面参照。')
        const root = resolve(security?.config.dataDir ?? resolve(process.cwd(), '.data'), 'worker', 'cad-detail-to-rhino-gh', jobId.replace(/[^a-zA-Z0-9_-]/g, '_'), 'reference')
        let content: Buffer
        try { content = await readFile(resolve(root, cadReferenceMatch[2])) } catch { throw new JobStoreError(404, '图面参照不存在或尚未生成。') }
        response.statusCode = 200
        response.setHeader('Content-Type', 'image/png')
        response.setHeader('Cache-Control', 'private, no-store')
        response.end(content)
        return
      }

      const annotationMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/annotation(?:\/(data\.js|annotation\.js))?$/)
      if (annotationMatch && request.method === 'GET') {
        const job = await store.getJob(decodeJobId(annotationMatch[1]))
        authorize(request, job)
        if (job.skillId !== LIGHTING_SKILL_ID) throw new JobStoreError(404, '这个任务没有照明标注台。')
        const asset = annotationMatch[2]
        let content: string
        try {
          if (asset === 'data.js') content = renderLightingAnnotationData(job)
          else {
            const fileName = asset ?? 'annotation.html'
            const source = await readFile(resolve(process.cwd(), 'skills', 'lighting-consultant', 'app', fileName), 'utf8')
            content = asset ? source : renderLightingAnnotation(source, job)
          }
        } catch (reason) {
          throw new JobStoreError(409, reason instanceof Error ? reason.message : '标注台尚未准备完成。')
        }
        response.statusCode = 200
        response.setHeader('Content-Type', asset ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8')
        response.setHeader('Cache-Control', 'private, no-store')
        response.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'; script-src 'self'; connect-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'")
        response.end(content)
        return
      }

      const actionMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/(confirm|retry)$/)
      if (actionMatch && request.method === 'POST') {
        const jobId = decodeJobId(actionMatch[1])
        const job = await store.getJob(jobId)
        authorize(request, job)
        requireExecutionAllowed(job)
        const result = actionMatch[2] === 'confirm'
          ? await store.confirmJob(jobId, await readJson<ConfirmationInput>(request))
          : await store.retryJob(jobId)
        sendJson(response, 200, result)
        return
      }
      const detailsMatch = pathname.match(/^\/api\/jobs\/([^/]+)$/)
      if (detailsMatch && request.method === 'GET') {
        const job = await store.getJob(decodeJobId(detailsMatch[1]))
        authorize(request, job)
        sendJson(response, 200, job)
        return
      }
      if (detailsMatch && request.method === 'PATCH') {
        const jobId = decodeJobId(detailsMatch[1])
        authorize(request, await store.getJob(jobId))
        const input = await readJson<JobDetailsInput>(request)
        if (security?.config.mode === 'team') {
          const hasProjectId = Object.hasOwn(input, 'projectId')
          const hasProjectName = Object.hasOwn(input, 'project')
          if (hasProjectId || hasProjectName) requireAdmin(request)
          if (hasProjectName && !hasProjectId) throw new JobStoreError(400, '项目显示名由项目记录统一维护，不能单独修改。')
          if (hasProjectId) {
            const actor = requestUser(request)
            if (!input.projectId || !actor || !security.workspace.canAccessProject(actor, input.projectId)) throw new JobStoreError(404, '目标项目不存在。')
            const project = security.workspace.getProject(input.projectId)
            input.project = project?.name ?? ''
          }
        }
        const updated = await store.updateDetails(jobId, input, security?.config.mode === 'team' ? { workspace: security.workspace } : undefined)
        sendJson(response, 200, updated)
        return
      }

      if (isQueue) requireAdmin(request)
      if (pathname === '/api/queue/enqueue' && request.method === 'POST') {
        const input = await readJson<EnqueueJobInput>(request)
        if (demoMode) requireExecutionAllowed(await store.getJob(input.jobId))
        sendJson(response, 200, await store.enqueue(input, requestUser(request)?.id))
        return
      }
      if (pathname === '/api/queue/lease-next' && request.method === 'POST') {
        const input = await readJson<LeaseNextJobInput>(request)
        sendJson(response, 200, await store.leaseNext(input, demoMode ? (job) => !executionBlocked(job) : undefined))
        return
      }
      if (pathname === '/api/queue/heartbeat' && request.method === 'POST') {
        sendJson(response, 200, await store.heartbeat(await readJson<HeartbeatLeaseInput>(request)))
        return
      }
      if (pathname === '/api/queue/progress' && request.method === 'POST') {
        sendJson(response, 200, await store.progress(await readJson<ProgressLeasedJobInput>(request)))
        return
      }
      if (pathname === '/api/queue/complete' && request.method === 'POST') {
        const input = await readJson<CompleteLeasedJobInput>(request)
        if (security?.config.mode === 'team') {
          throw new JobStoreError(400, 'Team 旧管理员完成入口已关闭；真实 Worker 必须上传并校验全部必交成果后完成任务。')
        }
        const completed = await store.complete(input)
        sendJson(response, 200, completed)
        return
      }
      if (pathname === '/api/queue/fail' && request.method === 'POST') {
        sendJson(response, 200, await store.fail(await readJson<FailLeasedJobInput>(request)))
        return
      }
      sendJson(response, 405, { error: '不支持这个任务或队列请求方法。' })
    } catch (reason) {
      const status = reason instanceof JobStoreError || reason instanceof HttpError ? reason.status : 500
      const message = reason instanceof Error ? reason.message : '服务端队列处理失败。'
      if (status === 500) logServerError('[atelier-job-queue]', reason)
      sendJson(response, status, { error: message })
    }
  }
}

export function createJobQueueMiddleware(store: JobQueueStore, security?: JobQueueSecurity) {
  return createMiddleware(store, security)
}

export function jobQueuePlugin(): Plugin {
  const config = loadAppConfig()
  const database = new AppDatabase(config.databasePath)
  const store = new JobQueueStore(database, config.jobStorePath)
  const registry = new SkillRegistryService(database)
  const auth = config.mode === 'team' ? new AuthService(database) : null
  const workspace = auth ? new WorkspaceService(database, auth) : null
  const providers = workspace ? new ProviderService(database, new ProviderSecretBox(config.dataDir), fetch, { allowPrivateNetwork: config.allowPrivateNetwork }) : undefined
  const storage = workspace ? new LocalFileStorageService(database, workspace, config.storageDir, { maxTotalBytes: config.storageMaxBytes }) : null
  const gateway = auth && workspace && storage ? new LocalSkillWorkerGateway({ store, auth, workspace, storage, providers }) : null
  const worker = gateway && config.embeddedWorker ? new SkillWorkerRuntime({
    gateway,
    adapters: createDefaultWorkerAdapters(config),
    queueKeys: SERVER_WORKER_QUEUE_KEYS,
    executionTimeoutMs: config.jobTimeoutMs,
  }) : null
  worker?.start()
  const middleware = createJobQueueMiddleware(store, workspace ? { config, workspace, providers, registry } : undefined)
  const workerApi = auth && workspace && storage && providers ? createWorkerApiMiddleware({ store, auth, storage, providers, workspace }) : null
  const useMiddleware = (server: {
    middlewares: { use: (handler: (request: IncomingMessage, response: ServerResponse, next: Next) => void) => void }
    httpServer?: { once: (event: string, listener: () => void) => void } | null
  }) => {
    if (workerApi) server.middlewares.use((request, response, next) => { void workerApi(request, response, next) })
    server.middlewares.use((request, response, next) => { void middleware(request, response, next) })
    server.httpServer?.once('close', () => {
      if (worker) void worker.stop().finally(() => database?.close())
      else database?.close()
    })
  }
  return {
    name: 'atelier-persistent-job-queue-api',
    configureServer: useMiddleware,
    configurePreviewServer: useMiddleware,
  }
}
