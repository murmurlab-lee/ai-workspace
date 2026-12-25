import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { Job } from '../../src/features/jobs/types.ts'
import type { LeasedJob } from '../../src/features/jobs/queue-service.ts'
import type { FailLeasedJobInput } from '../../src/features/jobs/queue-service.ts'
import type { SkillManifest } from '../../src/registry/types.ts'
import type { WorkerAdapter } from '../../packages/skill-sdk/index.ts'
import type { SkillWorkerGateway } from './gateway.ts'
import { AuthService } from '../auth/service.ts'
import { AppDatabase } from '../db/index.ts'
import { JobQueueStore } from '../job-store.ts'
import { LocalFileStorageService } from '../storage/service.ts'
import { WorkspaceService } from '../workspace/service.ts'
import { LocalSkillWorkerGateway } from './local-gateway.ts'
import { SkillWorkerRuntime } from './runtime.ts'
import { createSwissCardAdapter } from './swiss-card-adapter.ts'
import { RemoteSkillWorkerGateway } from './remote-gateway.ts'

const manifest = JSON.parse(readFileSync(new URL('../../src/registry/manifests/design-timetable.json', import.meta.url), 'utf8')) as SkillManifest

test('S5 整个 Adapter 执行受总超时约束，失败信息会脱敏', async () => {
  const now = new Date().toISOString()
  const job = {
    id: 'A-TIMEOUT', skillId: manifest.name, skillVersionId: `${manifest.name}@${manifest.version}`,
    projectId: 'project-timeout', manifestSnapshot: manifest, inputSnapshot: {}, executionState: undefined,
    attempt: 0, currentStepIndex: 0, status: 'running', createdAt: now, updatedAt: now,
  } as Job
  const leased: LeasedJob = {
    job,
    lease: { jobId: job.id, queueKey: 'worker:test', attempt: 0, leaseId: 'lease-timeout', workerId: 'worker-test', leasedAt: now, expiresAt: new Date(Date.now() + 60_000).toISOString() },
  }
  let leasedOnce = false
  let failure: FailLeasedJobInput | undefined
  let resolveFailure: (() => void) | undefined
  const failed = new Promise<void>((resolve) => { resolveFailure = resolve })
  const gateway: SkillWorkerGateway = {
    leaseNext: async () => {
      if (leasedOnce) return null
      leasedOnce = true
      return leased
    },
    heartbeat: async () => { throw new Error('本测试不会进入心跳。') },
    progress: async () => { throw new Error('本测试不应推进任务。') },
    saveExecution: async () => { throw new Error('本测试不应保存状态。') },
    complete: async () => { throw new Error('本测试不应完成任务。') },
    fail: async (input) => {
      failure = input
      resolveFailure?.()
      return { job, outcome: 'failed' }
    },
    inputFiles: async () => [],
    providerContexts: async () => undefined,
    uploadArtifacts: async () => ({}),
  }
  const adapter: WorkerAdapter = {
    id: 'timeout-test-worker',
    supports: () => true,
    execute: () => new Promise(() => undefined),
  }
  const runtime = new SkillWorkerRuntime({ gateway, adapters: [adapter], queueKeys: ['worker:test'], executionTimeoutMs: 30 })
  runtime.start()
  await failed
  await runtime.stop()
  assert.equal(failure?.error.code, 'WORKER_TIMEOUT')
  assert.equal(failure?.error.retryable, false)
  assert.match(failure?.error.message ?? '', /任务执行超过/)
})

function singleStepJob(id: string) {
  const singleManifest = { ...manifest, workflow: [manifest.workflow.at(-1)!] }
  const now = new Date().toISOString()
  const job = {
    id, skillId: manifest.name, skillVersionId: `${manifest.name}@${manifest.version}`,
    projectId: 'project-runtime', manifestSnapshot: singleManifest, inputSnapshot: {}, executionState: undefined,
    attempt: 0, currentStepIndex: 0, status: 'running', createdAt: now, updatedAt: now,
  } as Job
  const leased: LeasedJob = {
    job,
    lease: { jobId: id, queueKey: 'worker:test', attempt: 0, leaseId: `${id}-lease`, workerId: 'worker-test', leasedAt: now, expiresAt: new Date(Date.now() + 60_000).toISOString() },
  }
  return { job, leased }
}

test('P2 总截止覆盖慢成果上传，超时后不能保存或完成任务', async () => {
  const { job, leased } = singleStepJob('A-UPLOAD-TIMEOUT')
  let leasedOnce = false
  let completeCalls = 0
  let saveCalls = 0
  let failure: FailLeasedJobInput | undefined
  let resolveFailure: (() => void) | undefined
  let resolveCompleted: (() => void) | undefined
  const failed = new Promise<void>((resolve) => { resolveFailure = resolve })
  const completed = new Promise<void>((resolve) => { resolveCompleted = resolve })
  const gateway: SkillWorkerGateway = {
    leaseNext: async () => {
      if (leasedOnce) return null
      leasedOnce = true
      return leased
    },
    heartbeat: async () => { throw new Error('本测试不会进入心跳。') },
    progress: async () => { throw new Error('本测试不应推进任务。') },
    saveExecution: async () => { saveCalls += 1; return job },
    complete: async () => { completeCalls += 1; resolveCompleted?.(); return job },
    fail: async (input) => { failure = input; resolveFailure?.(); return { job, outcome: 'failed' } },
    inputFiles: async () => [],
    providerContexts: async () => undefined,
    uploadArtifacts: async () => {
      await delay(100)
      return { timetable: { id: 'slow-file', fileName: 'slow.xlsx', mimeType: 'application/vnd.ms-excel', size: 1, storage: 'local' } }
    },
  }
  const adapter: WorkerAdapter = {
    id: 'slow-upload-worker',
    supports: () => true,
    execute: async () => ({
      artifacts: [{ name: 'timetable', fileName: 'slow.xlsx', type: 'excel', mimeType: 'application/vnd.ms-excel', required: true, content: 'x' }],
    }),
  }
  const runtime = new SkillWorkerRuntime({ gateway, adapters: [adapter], queueKeys: ['worker:test'], executionTimeoutMs: 30 })
  runtime.start()
  await Promise.race([failed, completed])
  await runtime.stop()
  await delay(100)
  assert.equal(failure?.error.code, 'WORKER_TIMEOUT')
  assert.equal(completeCalls, 0)
  assert.equal(saveCalls, 0)
})

test('P2 stop 会中止正在执行的 Adapter、等待收尾并回写可重试状态', async () => {
  const { job, leased } = singleStepJob('A-STOP')
  let leasedOnce = false
  let resolveStarted: (() => void) | undefined
  let failure: FailLeasedJobInput | undefined
  const started = new Promise<void>((resolve) => { resolveStarted = resolve })
  const gateway: SkillWorkerGateway = {
    leaseNext: async () => {
      if (leasedOnce) return null
      leasedOnce = true
      return leased
    },
    heartbeat: async () => { throw new Error('本测试不会进入心跳。') },
    progress: async () => { throw new Error('本测试不应推进任务。') },
    saveExecution: async () => job,
    complete: async () => { throw new Error('停止后不应完成任务。') },
    fail: async (input) => { failure = input; return { job, outcome: 'retry-scheduled' } },
    inputFiles: async () => [],
    providerContexts: async () => undefined,
    uploadArtifacts: async () => ({}),
  }
  const adapter: WorkerAdapter = {
    id: 'stop-worker',
    supports: () => true,
    execute: (_request, context) => {
      resolveStarted?.()
      return new Promise((_resolve, reject) => {
        context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true })
      })
    },
  }
  const runtime = new SkillWorkerRuntime({ gateway, adapters: [adapter], queueKeys: ['worker:test'], executionTimeoutMs: 60_000 })
  runtime.start()
  await started
  const outcome = await Promise.race([
    runtime.stop().then(() => 'stopped' as const),
    delay(1_000).then(() => 'timeout' as const),
  ])
  assert.equal(outcome, 'stopped')
  assert.equal(failure?.error.code, 'WORKER_STOPPED')
  assert.equal(failure?.error.retryable, true)
  assert.equal(failure?.retryAfterMs, 0)
  assert.match(failure?.error.message ?? '', /重新排队/)
})

test('P2 真实运行中停止会重新排队，新 Worker 接管后只交付和扣点一次', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-runtime-restart-'))
  const database = new AppDatabase(join(directory, 'atelier.sqlite'))
  const runtimes: SkillWorkerRuntime[] = []
  t.after(async () => {
    for (const runtime of runtimes) await runtime.stop()
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const restartManifest: SkillManifest = {
    name: 'runtime-restart-test', display_name: '安全重启接管测试', short_name: '接管', version: '1.0.0',
    category: '测试', description: '验证停止重排和成果结算幂等', icon: 'box', status: 'published',
    job_title_template: '{project} · 安全重启', input_schema: { type: 'object', properties: { project: { type: 'string', title: '项目' } } },
    workflow: [{ id: 'generate', type: 'script', title: '生成', progress: 100, duration_ms: 1 }],
    outputs: [{ name: 'result', title: '接管成果', type: 'text', extension: 'txt', name_template: '接管成果', description: '测试', size: '1 KB', required: true }],
    resources: { estimated_quota: 3 },
  }
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const storage = new LocalFileStorageService(database, workspace, join(directory, 'files'))
  const owner = (await auth.setup({ username: 'linran', displayName: '林然', password: 'atelier-pass' })).user
  const project = workspace.createProject(owner, { name: '安全重启项目', memberIds: [] })
  const store = new JobQueueStore(database, join(directory, 'legacy.json'))
  await store.bootstrap({ jobs: [], providers: [], integrations: [] })
  const created = await store.createJob({
    skillVersionId: `${restartManifest.name}@${restartManifest.version}`, manifest: restartManifest,
    input: { project: project.name }, projectId: project.id,
    owner: { id: owner.id, name: owner.name }, idempotencyKey: 'runtime-restart-create',
  })
  const gateway = new LocalSkillWorkerGateway({ store, auth, workspace, storage })
  let resolveStarted: (() => void) | undefined
  const started = new Promise<void>((resolve) => { resolveStarted = resolve })
  let firstExecutions = 0
  const blockingAdapter: WorkerAdapter = {
    id: 'blocking-restart-worker', supports: () => true,
    execute: (_request, context) => {
      firstExecutions += 1
      resolveStarted?.()
      return new Promise((_resolve, reject) => {
        context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true })
      })
    },
  }
  const first = new SkillWorkerRuntime({ gateway, adapters: [blockingAdapter], queueKeys: ['local'], workerId: 'worker-before-restart' })
  runtimes.push(first)
  first.start()
  await started
  await first.stop()

  const requeued = await store.getJob(created.id)
  assert.equal(requeued.status, 'queued')
  assert.equal(requeued.events.filter((event) => event.event === 'job.failed').length, 0)
  assert.equal((await store.snapshot()).activeLeases, 0)
  assert.equal(auth.getUser(owner.id)?.used, 0)
  assert.equal(Number((database.connection.prepare('SELECT points FROM quota_reservations WHERE job_id = ?').get(created.id) as { points: number }).points), 3)

  let secondExecutions = 0
  const completingAdapter: WorkerAdapter = {
    id: 'completing-restart-worker', supports: () => true,
    execute: async () => {
      secondExecutions += 1
      return {
        usagePoints: 3,
        artifacts: [{ name: 'result', fileName: '接管成果.txt', type: 'text', mimeType: 'text/plain', required: true, content: 'delivered once' }],
      }
    },
  }
  const second = new SkillWorkerRuntime({ gateway, adapters: [completingAdapter], queueKeys: ['local'], workerId: 'worker-after-restart' })
  runtimes.push(second)
  second.start()
  let completed = await store.getJob(created.id)
  for (let count = 0; count < 100 && completed.status !== 'completed'; count += 1) {
    if (completed.status === 'failed') assert.fail(`接管任务被永久判失败：${completed.currentStep}`)
    await delay(50)
    completed = await store.getJob(created.id)
  }
  await second.stop()
  assert.equal(completed.status, 'completed')
  assert.equal(firstExecutions, 1)
  assert.equal(secondExecutions, 1)
  assert.equal(workspace.snapshot(owner).artifacts.length, 1)
  assert.equal(auth.getUser(owner.id)?.used, 3)
  assert.equal((await store.snapshot()).activeLeases, 0)
  assert.equal(Number((database.connection.prepare('SELECT COUNT(*) AS count FROM usage_ledger WHERE job_id = ?').get(created.id) as { count: number }).count), 1)
  assert.equal(Number((database.connection.prepare('SELECT COUNT(*) AS count FROM quota_reservations WHERE job_id = ?').get(created.id) as { count: number }).count), 0)
  assert.equal(completed.events.filter((event) => event.event === 'job.completed').length, 1)
})


test('P1 延迟租约响应期间停止不会启动 Adapter、完成任务或等待网络', async () => {
  const { leased } = singleStepJob('A-STOP-PENDING-LEASE')
  let leaseCalls = 0
  let adapterCalls = 0
  let completeCalls = 0
  let failCalls = 0
  let requestLease: ((value: LeasedJob) => void) | undefined
  const gateway: SkillWorkerGateway = {
    leaseNext: () => {
      leaseCalls += 1
      return new Promise<LeasedJob>((resolve) => { requestLease = resolve })
    },
    heartbeat: async () => leased.lease,
    progress: async () => { throw new Error('不应推进任务。') },
    saveExecution: async () => leased.job,
    complete: async () => { completeCalls += 1; return leased.job },
    fail: async () => { failCalls += 1; return { job: leased.job, outcome: 'retry-scheduled' } },
    inputFiles: async () => [],
    providerContexts: async () => undefined,
    uploadArtifacts: async () => ({}),
  }
  const adapter: WorkerAdapter = {
    id: 'must-not-start', supports: () => true,
    execute: async () => { adapterCalls += 1; return { artifacts: [] } },
  }
  const runtime = new SkillWorkerRuntime({ gateway, adapters: [adapter], queueKeys: ['worker:test'], stopGraceMs: 100 })
  runtime.start()
  for (let count = 0; count < 100 && !requestLease; count += 1) await delay(2)
  assert.ok(requestLease)
  const outcome = await Promise.race([runtime.stop().then(() => 'stopped'), delay(300).then(() => 'timeout')])
  assert.equal(outcome, 'stopped')
  requestLease?.(leased)
  await delay(30)
  assert.equal(leaseCalls, 1)
  assert.equal(adapterCalls, 0)
  assert.equal(completeCalls, 0)
  assert.equal(failCalls, 0, '响应未交付时无法得知 leaseId，应由服务端租约过期收尾')
})

test('P1 单次心跳失败后成功续租，Adapter 不被中止且只完成一次', async () => {
  const { job, leased } = singleStepJob('A-HEARTBEAT-RECOVER')
  let leasedOnce = false
  let heartbeats = 0
  let completeCalls = 0
  let failCalls = 0
  let adapterAborted = false
  let recovered: (() => void) | undefined
  let completed: (() => void) | undefined
  const heartbeatRecovered = new Promise<void>((resolve) => { recovered = resolve })
  const completeObserved = new Promise<void>((resolve) => { completed = resolve })
  const gateway: SkillWorkerGateway = {
    leaseNext: async () => {
      if (leasedOnce) return null
      leasedOnce = true
      return leased
    },
    heartbeat: async () => {
      heartbeats += 1
      if (heartbeats === 1) throw new Error('一次瞬断')
      recovered?.()
      return { ...leased.lease, expiresAt: new Date(Date.now() + 60_000).toISOString() }
    },
    progress: async () => { throw new Error('单阶段任务不应推进。') },
    saveExecution: async () => job,
    complete: async () => { completeCalls += 1; completed?.(); return job },
    fail: async () => { failCalls += 1; return { job, outcome: 'failed' } },
    inputFiles: async () => [],
    providerContexts: async () => undefined,
    uploadArtifacts: async () => ({}),
  }
  const adapter: WorkerAdapter = {
    id: 'heartbeat-recovery-worker', supports: () => true,
    execute: async (_request, context) => {
      const onAbort = () => { adapterAborted = true }
      context.signal.addEventListener('abort', onAbort, { once: true })
      await heartbeatRecovered
      context.signal.removeEventListener('abort', onAbort)
      return { artifacts: [] }
    },
  }
  const runtime = new SkillWorkerRuntime({ gateway, adapters: [adapter], queueKeys: ['worker:test'], heartbeatIntervalMs: 5, heartbeatSafetyMs: 20 })
  runtime.start()
  await Promise.race([completeObserved, delay(1_000).then(() => assert.fail('等待心跳恢复完成超时'))])
  await runtime.stop()
  assert.ok(heartbeats >= 2)
  assert.equal(adapterAborted, false)
  assert.equal(completeCalls, 1)
  assert.equal(failCalls, 0)
})

test('P1 持续心跳失败直到租约安全边界才按可重试丢失重排', async () => {
  const { job, leased: original } = singleStepJob('A-HEARTBEAT-LOST')
  const leased = { ...original, lease: { ...original.lease, expiresAt: new Date(Date.now() + 90).toISOString() } }
  let leasedOnce = false
  let failure: FailLeasedJobInput | undefined
  let failed: (() => void) | undefined
  const failureObserved = new Promise<void>((resolve) => { failed = resolve })
  const gateway: SkillWorkerGateway = {
    leaseNext: async () => {
      if (leasedOnce) return null
      leasedOnce = true
      return leased
    },
    heartbeat: async () => { throw new Error('持续断网') },
    progress: async () => { throw new Error('不应推进任务。') },
    saveExecution: async () => job,
    complete: async () => { throw new Error('失去租约后不应完成。') },
    fail: async (input) => { failure = input; failed?.(); return { job, outcome: 'retry-scheduled' } },
    inputFiles: async () => [],
    providerContexts: async () => undefined,
    uploadArtifacts: async () => ({}),
  }
  const adapter: WorkerAdapter = {
    id: 'lease-loss-worker', supports: () => true, resumeStrategy: 'restart',
    execute: (_request, context) => new Promise((_resolve, reject) => {
      context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true })
    }),
  }
  const runtime = new SkillWorkerRuntime({ gateway, adapters: [adapter], queueKeys: ['worker:test'], heartbeatIntervalMs: 5, heartbeatSafetyMs: 20, executionTimeoutMs: 1_000 })
  runtime.start()
  await Promise.race([failureObserved, delay(1_000).then(() => assert.fail('等待租约丢失重排超时'))])
  await runtime.stop()
  assert.equal(failure?.error.code, 'WORKER_LEASE_LOST')
  assert.equal(failure?.error.retryable, true)
  assert.equal(failure?.retryAfterMs, 1_000)
  assert.equal(failure?.resumeStrategy, 'restart')
})

test('P1 Swiss 在 compose 后停止会归零阶段，接管 Worker 从头执行且只交付扣点一次', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-swiss-restart-'))
  const database = new AppDatabase(join(directory, 'atelier.sqlite'))
  const runtimes: SkillWorkerRuntime[] = []
  t.after(async () => {
    for (const runtime of runtimes) await runtime.stop()
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const swissManifest = JSON.parse(readFileSync(new URL('../../src/registry/manifests/guizang-social-card-skill.json', import.meta.url), 'utf8')) as SkillManifest
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const storage = new LocalFileStorageService(database, workspace, join(directory, 'files'))
  const owner = (await auth.setup({ username: 'linran', displayName: '林然', password: 'atelier-pass' })).user
  const project = workspace.createProject(owner, { name: 'Swiss 安全重启', memberIds: [] })
  const store = new JobQueueStore(database, join(directory, 'legacy.json'))
  await store.bootstrap({ jobs: [], providers: [], integrations: [] })
  const created = await store.createJob({
    skillVersionId: `${swissManifest.name}@${swissManifest.version}`, manifest: swissManifest,
    input: { project: project.name, title: '安全重启回归', content: '第一段真实排版。\n第二段真实排版。', theme: 'ikb' },
    projectId: project.id, owner: { id: owner.id, name: owner.name }, idempotencyKey: 'swiss-stop-restart-create',
  })
  const gateway = new LocalSkillWorkerGateway({ store, auth, workspace, storage })
  let renderCalls = 0
  const executionIds: string[] = []
  let firstRender: (() => void) | undefined
  const firstRenderObserved = new Promise<void>((resolve) => { firstRender = resolve })
  const adapter = createSwissCardAdapter({
    skillRoot: resolve(process.cwd(), 'skills', 'guizang-social-card-skill'),
    workRoot: join(directory, 'work'),
    runScript: async (scriptPath, taskDirectory, signal) => {
      const name = basename(scriptPath)
      if (name === 'render.mjs') {
        renderCalls += 1
        if (renderCalls === 1) {
          const beforeStop = await store.getJob(created.id)
          assert.equal(beforeStop.currentStepIndex, 1)
          assert.equal(beforeStop.progress, 30)
          firstRender?.()
          return await new Promise<void>((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          })
        }
        const content = Buffer.alloc(2048)
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(content)
        content.writeUInt32BE(1080, 16)
        content.writeUInt32BE(1440, 20)
        mkdirSync(resolve(taskDirectory, 'output'), { recursive: true })
        writeFileSync(resolve(taskDirectory, 'output', 'swiss-card.png'), content)
      }
    },
  })
  const originalExecute = adapter.execute
  adapter.execute = (request, context) => {
    executionIds.push(request.executionId ?? '')
    return originalExecute(request, context)
  }
  const first = new SkillWorkerRuntime({ gateway, adapters: [adapter], queueKeys: ['local'], workerId: 'swiss-before-stop' })
  runtimes.push(first)
  first.start()
  await firstRenderObserved
  await first.stop()
  const requeued = await store.getJob(created.id)
  assert.equal(requeued.status, 'queued')
  assert.equal(requeued.currentStepIndex, 0)
  assert.equal(requeued.progress, 0)
  assert.equal(requeued.cost, 0)

  const second = new SkillWorkerRuntime({ gateway, adapters: [adapter], queueKeys: ['local'], workerId: 'swiss-after-stop' })
  runtimes.push(second)
  second.start()
  let completed = await store.getJob(created.id)
  for (let count = 0; count < 100 && completed.status !== 'completed'; count += 1) {
    if (completed.status === 'failed') assert.fail(`Swiss 接管失败：${completed.currentStep}`)
    await delay(30)
    completed = await store.getJob(created.id)
  }
  await second.stop()
  assert.equal(completed.status, 'completed')
  assert.equal(renderCalls, 2)
  assert.equal(executionIds.length, 2)
  assert.notEqual(executionIds[0], executionIds[1])
  assert.ok(executionIds.every(Boolean))
  assert.equal(workspace.snapshot(owner).artifacts.length, 1)
  assert.equal(auth.getUser(owner.id)?.used, swissManifest.resources.estimated_quota)
  assert.equal(completed.events.filter((event) => event.event === 'job.failed').length, 0)
  assert.equal(completed.events.some((event) => /收到 compose|应为 render/.test(event.message ?? '')), false)
  assert.equal(Number((database.connection.prepare('SELECT COUNT(*) AS count FROM usage_ledger WHERE job_id = ?').get(created.id) as { count: number }).count), 1)
})


test('P1 真实远程 Gateway 的租约请求接收停止 AbortSignal', async () => {
  let requestSignal: AbortSignal | null | undefined
  let requested: (() => void) | undefined
  const requestObserved = new Promise<void>((resolve) => { requested = resolve })
  let adapterCalls = 0
  const fetcher: typeof fetch = (_input, init) => new Promise<Response>((_resolve, reject) => {
    requestSignal = init?.signal
    requested?.()
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
  })
  const gateway = new RemoteSkillWorkerGateway({ apiUrl: 'http://worker.test/api', token: 'x'.repeat(32), fetcher })
  const adapter: WorkerAdapter = {
    id: 'remote-must-not-start', supports: () => true,
    execute: async () => { adapterCalls += 1; return { artifacts: [] } },
  }
  const runtime = new SkillWorkerRuntime({ gateway, adapters: [adapter], queueKeys: ['worker:test'], stopGraceMs: 100 })
  runtime.start()
  await requestObserved
  await runtime.stop()
  assert.equal(requestSignal?.aborted, true)
  assert.equal(adapterCalls, 0)
})
