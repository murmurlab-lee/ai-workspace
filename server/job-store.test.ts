import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { JobQueueStore, JobStoreError } from './job-store.ts'
import type { ApiProvider } from '../src/features/integrations/types.ts'
import type { CreateJobRequest, Job } from '../src/features/jobs/types.ts'
import { AppDatabase } from './db/index.ts'
import type { SkillManifest } from '../src/registry/types.ts'

const manifest: SkillManifest = {
  name: 'queue-test-skill',
  display_name: '队列测试',
  short_name: '测试',
  version: '1.0.0',
  category: '测试',
  description: '服务端队列测试',
  icon: 'box',
  status: 'published',
  job_title_template: '{project} · 队列测试',
  input_schema: { type: 'object', properties: { project: { type: 'string', title: '项目' } } },
  workflow: [
    { id: 'step-1', type: 'script', title: '第一步', progress: 50, duration_ms: 1 },
    { id: 'step-2', type: 'script', title: '第二步', progress: 100, duration_ms: 1 },
  ],
  outputs: [{ name: 'result', title: '测试结果', type: 'file', extension: 'txt', name_template: '测试结果', description: '测试', size: '1 KB', required: true }],
  resources: { estimated_quota: 3 },
}

function provider(maxConcurrent = 1, requestsPerMinute = 60): ApiProvider {
  return {
    id: 'api-test',
    name: 'Test API',
    service: 'Queue test',
    model: 'test-model',
    healthUrl: 'https://example.com/health',
    baseUrl: 'https://example.com/v1',
    endpoint: '/api/test',
    credentialEnv: '',
    credential: '无需密钥',
    credentialConfigured: false,
    maxConcurrent,
    requestsPerMinute,
    description: '测试',
    status: 'connected',
    lastCheckedAt: null,
    latencyMs: null,
    httpStatus: null,
    statusMessage: '正常',
    disabledAt: null,
  }
}

async function fixture(t: TestContext, limits = { concurrent: 1, rpm: 60 }) {
  const directory = await mkdtemp(join(tmpdir(), 'atelier-job-queue-'))
  const stores: JobQueueStore[] = []
  t.after(async () => {
    for (const store of stores.reverse()) store.close()
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  let now = new Date('2026-12-22T08:00:00.000Z')
  const filePath = join(directory, 'jobs.json')
  const makeStore = () => {
    const store = new JobQueueStore(filePath, () => now)
    stores.push(store)
    return store
  }
  const store = makeStore()
  await store.bootstrap({ jobs: [], providers: [provider(limits.concurrent, limits.rpm)], integrations: [] })
  return {
    store,
    filePath,
    clock: () => now,
    advance: (ms: number) => { now = new Date(now.getTime() + ms) },
    newStore: makeStore,
  }
}

function createInput(key: string): CreateJobRequest {
  return {
    skillVersionId: 'queue-test-skill@1.0.0',
    input: { project: '测试项目' },
    projectId: 'project-test',
    owner: { id: 'member-test', name: '测试成员' },
    queueKey: 'api-test',
    queueProviderName: 'Test API',
    manifest,
    idempotencyKey: key,
  }
}

function leaseInput(workerId: string, requestId: string, leaseMs = 5_000) {
  return { workerId, requestId, queueKeys: ['api-test'], leaseMs }
}

test('并发领取只有一个 Worker 能获得同一任务，重复请求返回原租约', async (t) => {
  const { store, newStore } = await fixture(t)
  const otherProcessInstance = newStore()
  const job = await store.createJob(createInput('concurrent-create'))
  const firstInput = leaseInput('worker-a', 'request-a')
  const results = await Promise.all([
    store.leaseNext(firstInput),
    otherProcessInstance.leaseNext(leaseInput('worker-b', 'request-b')),
    store.leaseNext(leaseInput('worker-c', 'request-c')),
  ])
  assert.equal(results.filter(Boolean).length, 1)
  assert.equal(results[0]?.job.id, job.id)
  const duplicate = await store.leaseNext(firstInput)
  assert.equal(duplicate?.lease.leaseId, results[0]?.lease.leaseId)
  assert.equal((await store.getJob(job.id)).status, 'running')
})

test('P2-12 项目快照只返回可见任务并只统计这些任务的活动租约', async (t) => {
  const { store } = await fixture(t, { concurrent: 2, rpm: 60 })
  const hidden = await store.createJob({ ...createInput('visibility-hidden'), projectId: 'project-hidden' })
  const visible = await store.createJob({ ...createInput('visibility-visible'), projectId: 'project-visible' })
  await store.leaseNext(leaseInput('worker-a', 'visibility-request-a'))
  await store.leaseNext(leaseInput('worker-b', 'visibility-request-b'))
  const visibleSnapshot = await store.snapshotForProjects(['project-visible'])
  assert.deepEqual(visibleSnapshot.jobs.map((job) => job.id), [visible.id])
  assert.equal(visibleSnapshot.activeLeases, 1)
  const hiddenSnapshot = await store.snapshotForProjects(['project-hidden'])
  assert.deepEqual(hiddenSnapshot.jobs.map((job) => job.id), [hidden.id])
  assert.equal(hiddenSnapshot.activeLeases, 1)
  const emptySnapshot = await store.snapshotForProjects([])
  assert.deepEqual(emptySnapshot.jobs, [])
  assert.equal(emptySnapshot.activeLeases, 0)
  assert.equal((await store.snapshot()).activeLeases, 2)
})

test('心跳延长租约，过期后回收并拒绝旧 Worker 写入', async (t) => {
  const { store, advance } = await fixture(t)
  const job = await store.createJob(createInput('heartbeat-create'))
  const leased = await store.leaseNext(leaseInput('worker-a', 'heartbeat-request', 1_000))
  assert.ok(leased)
  advance(500)
  await store.heartbeat({ jobId: job.id, leaseId: leased.lease.leaseId, workerId: 'worker-a', extendMs: 2_000 })
  advance(1_000)
  assert.equal((await store.getJob(job.id)).status, 'running')
  advance(1_501)
  assert.equal((await store.getJob(job.id)).status, 'queued')
  const replacement = await store.leaseNext(leaseInput('worker-b', 'replacement-request'))
  assert.ok(replacement)
  await assert.rejects(
    store.progress({ jobId: job.id, leaseId: leased.lease.leaseId, workerId: 'worker-a', attempt: 0, stepIndex: 0 }),
    (reason: unknown) => reason instanceof JobStoreError && reason.status === 409,
  )
  assert.equal((await store.getJob(job.id)).status, 'running')
})

test('完成接口幂等，不重复追加成果事件或结算', async (t) => {
  const { store } = await fixture(t)
  const job = await store.createJob(createInput('complete-create'))
  const leased = await store.leaseNext(leaseInput('worker-a', 'complete-request'))
  assert.ok(leased)
  const input = { jobId: job.id, leaseId: leased.lease.leaseId, workerId: 'worker-a', idempotencyKey: 'complete-once' }
  const completed = await store.complete(input)
  const repeated = await store.complete(input)
  assert.equal(completed.status, 'completed')
  assert.equal(repeated.cost, 3)
  assert.equal(repeated.events.filter((event) => event.event === 'job.completed').length, 1)
  assert.equal(repeated.events.filter((event) => event.event === 'artifact.created').length, 1)
})

test('任务和租约写入磁盘，新 Store 实例可恢复并继续心跳', async (t) => {
  const { store, newStore, advance } = await fixture(t)
  const job = await store.createJob(createInput('persistent-create'))
  const leased = await store.leaseNext(leaseInput('worker-a', 'persistent-request'))
  assert.ok(leased)
  const reloaded = newStore()
  const snapshot = await reloaded.snapshot()
  assert.equal(snapshot.jobs[0]?.status, 'running')
  assert.equal(snapshot.activeLeases, 1)
  advance(1_000)
  const renewed = await reloaded.heartbeat({ jobId: job.id, leaseId: leased.lease.leaseId, workerId: 'worker-a', extendMs: 5_000 })
  assert.ok(new Date(renewed.expiresAt).getTime() > new Date(leased.lease.expiresAt).getTime())
  await reloaded.complete({ jobId: job.id, leaseId: leased.lease.leaseId, workerId: 'worker-a', idempotencyKey: 'persistent-complete' })
  assert.equal((await newStore().getJob(job.id)).status, 'completed')
})

test('失败任务延迟重试不阻塞后续任务，RPM 限制跨完成生效', async (t) => {
  const { store, advance } = await fixture(t, { concurrent: 1, rpm: 2 })
  const first = await store.createJob(createInput('retry-first'))
  const second = await store.createJob(createInput('retry-second'))
  const firstLease = await store.leaseNext(leaseInput('worker-a', 'retry-request'))
  assert.equal(firstLease?.job.id, first.id)
  const failed = await store.fail({
    jobId: first.id,
    leaseId: firstLease.lease.leaseId,
    workerId: 'worker-a',
    idempotencyKey: 'retry-failure',
    error: { code: 'RATE_LIMIT', message: '临时限流', retryable: true },
    retryAfterMs: 5_000,
  })
  assert.equal(failed.outcome, 'retry-scheduled')
  const secondLease = await store.leaseNext(leaseInput('worker-b', 'second-request'))
  assert.equal(secondLease?.job.id, second.id)
  await store.complete({ jobId: second.id, leaseId: secondLease.lease.leaseId, workerId: 'worker-b', idempotencyKey: 'second-complete' })
  advance(5_000)
  assert.equal(await store.leaseNext(leaseInput('worker-c', 'rpm-blocked-request')), null)
  advance(60_001)
  const retried = await store.leaseNext(leaseInput('worker-c', 'retry-after-window'))
  assert.equal(retried?.job.id, first.id)
})


test('旧 JSON 队列原子导入 SQLite，保留备份且不会重复导入', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'atelier-job-migration-'))
  const filePath = join(directory, 'jobs.json')
  const stores: JobQueueStore[] = []
  t.after(async () => {
    for (const store of stores.reverse()) store.close()
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const now = '2026-12-22T08:00:00.000Z'
  const legacyJob: Job = {
    id: 'A-2000', title: '旧版任务', skillId: manifest.name, skillVersionId: `${manifest.name}@${manifest.version}`,
    manifestSnapshot: manifest, ownerId: 'member-test', owner: '测试成员', projectId: 'project-test', project: '测试项目',
    createdAt: now, updatedAt: now, status: 'queued', progress: 0, cost: 0, currentStep: '等待 API 执行名额',
    currentStepIndex: 0, attempt: 0, summary: '旧版导入', inputSnapshot: { project: '测试项目' },
    queueKey: 'api-test', queueProviderName: 'Test API', queuedAt: now, availableAt: now, events: [],
  }
  const legacy = {
    version: 1, initialized: true, jobs: [legacyJob], providers: [provider()],
    integrations: [{ id: 'legacy-invalid', providerId: null }],
    leases: {}, starts: [], leaseRequests: {}, operations: {},
  }
  await writeFile(filePath, JSON.stringify(legacy), 'utf8')
  const makeStore = () => {
    const store = new JobQueueStore(filePath, () => new Date(now))
    stores.push(store)
    return store
  }
  const migrated = makeStore()
  const snapshot = await migrated.snapshot()
  assert.equal(snapshot.initialized, true)
  assert.equal(snapshot.jobs[0]?.id, legacyJob.id)
  assert.deepEqual(JSON.parse(await readFile(`${filePath}.migrated`, 'utf8')), legacy)
  await assert.rejects(readFile(filePath, 'utf8'), (reason: NodeJS.ErrnoException) => reason.code === 'ENOENT')

  await writeFile(filePath, JSON.stringify({ ...legacy, jobs: [], initialized: false }), 'utf8')
  const restarted = makeStore()
  const restored = await restarted.snapshot()
  assert.equal(restored.initialized, true)
  assert.equal(restored.jobs[0]?.id, legacyJob.id, '重新出现的旧 JSON 不得覆盖 SQLite')

  const database = new AppDatabase(`${filePath}.sqlite`)
  try {
    const row = database.connection.prepare('SELECT id, status, queue_key, skill_version_id FROM queue_jobs WHERE id = ?').get(legacyJob.id)
    assert.deepEqual({ ...row }, { id: legacyJob.id, status: 'queued', queue_key: 'api-test', skill_version_id: legacyJob.skillVersionId })
    assert.equal(database.connection.prepare('SELECT COUNT(*) AS count FROM queue_providers').get()?.count, 1)
    assert.equal(database.connection.prepare('SELECT COUNT(*) AS count FROM queue_integrations').get()?.count, 0, '缺少 Skill 绑定的旧路由应跳过')
  } finally {
    database.close()
  }
})

test('P2 相同完成键不能跨任务或租约重放，空白入队键必须拒绝', async (t) => {
  const { store } = await fixture(t)
  const first = await store.createJob(createInput('binding-first-create'))
  const second = await store.createJob(createInput('binding-second-create'))
  await assert.rejects(store.enqueue({
    jobId: first.id, queueKey: 'api-test', attempt: 0, reason: 'created', idempotencyKey: '   ',
  }), (reason: unknown) => reason instanceof JobStoreError && reason.status === 400)
  const firstLease = await store.leaseNext(leaseInput('worker-a', 'binding-first-request'))
  assert.ok(firstLease)
  await store.complete({
    jobId: first.id, leaseId: firstLease.lease.leaseId, workerId: 'worker-a', idempotencyKey: 'shared-completion-key',
  })
  const secondLease = await store.leaseNext(leaseInput('worker-a', 'binding-second-request'))
  assert.ok(secondLease)
  await assert.rejects(store.complete({
    jobId: second.id, leaseId: secondLease.lease.leaseId, workerId: 'worker-a', idempotencyKey: 'shared-completion-key',
  }), (reason: unknown) => reason instanceof JobStoreError && reason.status === 409)
  assert.equal((await store.getJob(second.id)).status, 'running')
})

test('P2 不同 Worker 可以安全使用相同租约请求键', async (t) => {
  const { store } = await fixture(t, { concurrent: 2, rpm: 60 })
  const first = await store.createJob(createInput('lease-scope-first'))
  const second = await store.createJob(createInput('lease-scope-second'))
  const firstLease = await store.leaseNext(leaseInput('worker-a', 'shared-request-id'))
  const secondLease = await store.leaseNext(leaseInput('worker-b', 'shared-request-id'))
  assert.equal(firstLease?.job.id, first.id)
  assert.equal(secondLease?.job.id, second.id)
  assert.notEqual(firstLease?.lease.leaseId, secondLease?.lease.leaseId)
})

test('P2 幂等记录过期后不再返回旧响应', async (t) => {
  const { store, advance } = await fixture(t)
  const first = await store.createJob(createInput('expiring-create'))
  advance(24 * 60 * 60 * 1000 + 1)
  const second = await store.createJob(createInput('expiring-create'))
  assert.notEqual(second.id, first.id)
})

test('P2 幂等记录达到数量上限时淘汰最旧记录', async (t) => {
  const { store, filePath, clock } = await fixture(t)
  const database = new AppDatabase(`${filePath}.sqlite`)
  try {
    database.transaction((connection) => {
      const insert = connection.prepare('INSERT INTO queue_operations (key, created_at, response_json) VALUES (?, ?, ?)')
      for (let index = 0; index < 1_001; index += 1) insert.run(`seed:${index}`, clock().toISOString(), '{}')
    })
    await store.createJob(createInput('bounded-create'))
    const count = database.connection.prepare('SELECT COUNT(*) AS count FROM queue_operations').get()?.count
    assert.equal(count, 1_000)
  } finally {
    database.close()
  }
})

test('P2-8 PDF 确认记录由服务端提取结果重建，不保存伪造正文和图片', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'atelier-pdf-confirmation-'))
  const store = new JobQueueStore(join(directory, 'jobs.json'))
  t.after(async () => {
    store.close()
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const pdfManifest = {
    ...manifest,
    name: 'pdf-to-html-slides-v3',
    workflow: [
      { id: 'prepare', type: 'script', title: '提取', progress: 68, duration_ms: 1 },
      { id: 'review', type: 'confirmation', title: '版式确认', progress: 70, duration_ms: 1, gate: { title: '版式确认', description: '仅选择模板' } },
      { id: 'build', type: 'script', title: '构建', progress: 100, duration_ms: 1 },
    ],
  } as SkillManifest
  const config = {
    meta: { projectName: '真实项目' },
    pages: [{ page: 1, text: '真实正文', summary: '真实摘要', images: ['real.png'], user_template: 'text-center' }],
  }
  const now = new Date().toISOString()
  const pending: Job = {
    id: 'A-PDF8', title: 'PDF 确认测试', skillId: pdfManifest.name, skillVersionId: `${pdfManifest.name}@1.0.0`,
    manifestSnapshot: pdfManifest, ownerId: 'member-test', owner: '测试成员', projectId: 'project-test', project: '真实项目',
    createdAt: now, updatedAt: now, status: 'waiting_confirmation', progress: 68, cost: 0, currentStep: '版式确认',
    currentStepIndex: 1, attempt: 1, summary: '测试', inputSnapshot: { project: '真实项目' }, queueKey: 'api-test',
    executionState: { version: 1, confirmations: {}, data: { pageCount: 1, config } }, events: [],
  }
  await store.bootstrap({ jobs: [pending], providers: [provider()], integrations: [] })
  const confirmed = await store.confirmJob(pending.id, {
    decision: 'confirm',
    data: { config: { ...config, meta: { projectName: '伪造项目' }, pages: [{ ...config.pages[0], text: '伪造正文', images: ['fake.png'], user_template: 'image-full' }], confirmed: true } },
  })
  const saved = confirmed.executionState?.confirmations.review.config as typeof config
  assert.equal(saved.meta.projectName, '真实项目')
  assert.equal(saved.pages[0].text, '真实正文')
  assert.deepEqual(saved.pages[0].images, ['real.png'])
  assert.equal(saved.pages[0].user_template, 'image-full')
})
