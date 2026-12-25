import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import type { CreateJobRequest, Job } from '../src/features/jobs/types.ts'
import type { SkillManifest } from '../src/registry/types.ts'
import { AuthService } from './auth/service.ts'
import { AppDatabase } from './db/index.ts'
import { JobQueueStore, JobStoreError } from './job-store.ts'
import { WorkspaceService } from './workspace/service.ts'

const manifest: SkillManifest = {
  name: 'quota-reservation-test', display_name: '额度预占测试', short_name: '测试', version: '1.0.0',
  category: '测试', description: '验证额度预占、释放和结算', icon: 'box', status: 'published',
  job_title_template: '{project} · 额度预占', input_schema: { type: 'object', properties: { project: { type: 'string', title: '项目' } } },
  workflow: [{ id: 'generate', type: 'script', title: '生成', progress: 100, duration_ms: 1 }],
  outputs: [{ name: 'result', title: '测试结果', type: 'file', extension: 'txt', name_template: '测试结果', description: '测试', size: '1 KB', required: true }],
  resources: { estimated_quota: 1 },
}

async function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-quota-reservation-'))
  const database = new AppDatabase(join(directory, 'atelier.sqlite'))
  t.after(() => {
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const owner = (await auth.setup({ username: 'linran', displayName: '林然', password: 'atelier-pass' })).user
  workspace.updateMemberQuota(owner, owner.id, 1)
  const project = workspace.createProject(owner, { name: '额度测试项目' })
  const store = new JobQueueStore(database, join(directory, 'legacy.json'), () => new Date('2026-12-25T08:00:00.000Z'))
  await store.bootstrap({ jobs: [], providers: [], integrations: [] })
  const createInput = (key: string): CreateJobRequest => ({
    skillVersionId: `${manifest.name}@${manifest.version}`, manifest,
    input: { project: project.name }, projectId: project.id,
    owner: { id: owner.id, name: owner.name }, idempotencyKey: key,
  })
  const newStore = () => new JobQueueStore(database, join(directory, 'legacy.json'), () => new Date('2026-12-25T08:00:00.000Z'))
  return { database, auth, workspace, owner, project, store, newStore, createInput }
}

async function failPermanently(store: JobQueueStore, job: Job, key: string) {
  const leased = await store.leaseNext({ workerId: 'worker-a', requestId: `${key}-lease`, queueKeys: ['local'], leaseMs: 60_000 })
  assert.ok(leased)
  await store.fail({
    jobId: job.id, leaseId: leased.lease.leaseId, workerId: 'worker-a', idempotencyKey: `${key}-fail`,
    error: { code: 'TEST_FAILURE', message: '测试失败', retryable: false },
  })
}

function reservedPoints(database: AppDatabase) {
  const row = database.connection.prepare('SELECT COALESCE(SUM(points), 0) AS points FROM quota_reservations').get() as { points: number }
  return row.points
}

test('成员额度为 1 时第二个串行任务返回 409，重启后预占仍有效', async (t) => {
  const { store, newStore, createInput } = await fixture(t)
  await store.createJob(createInput('serial-first'))
  await assert.rejects(store.createJob(createInput('serial-second')), (error: unknown) => error instanceof JobStoreError && error.status === 409)
  const restarted = newStore()
  await assert.rejects(restarted.createJob(createInput('serial-after-restart')), (error: unknown) => error instanceof JobStoreError && error.status === 409)
})

test('两个 Store 并发创建时只有一个任务能预占最后 1 点额度', async (t) => {
  const { database, store, newStore, createInput } = await fixture(t)
  const results = await Promise.allSettled([
    store.createJob(createInput('concurrent-first')),
    newStore().createJob(createInput('concurrent-second')),
  ])
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
  const rejected = results.find((result) => result.status === 'rejected')
  assert.ok(rejected && rejected.reason instanceof JobStoreError && rejected.reason.status === 409)
  assert.equal(reservedPoints(database), 1)
})

test('不可重试失败释放预占，手动重试重新预占且不会重复计数', async (t) => {
  const { database, store, createInput } = await fixture(t)
  const first = await store.createJob(createInput('failure-first'))
  assert.equal(reservedPoints(database), 1)
  await failPermanently(store, first, 'failure-first')
  assert.equal(reservedPoints(database), 0)

  const second = await store.createJob(createInput('failure-second'))
  await failPermanently(store, second, 'failure-second')
  await store.retryJob(second.id)
  assert.equal(reservedPoints(database), 1)
  await assert.rejects(store.createJob(createInput('failure-third')), (error: unknown) => error instanceof JobStoreError && error.status === 409)
})

test('完成只结算一次并释放预占，后续任务和直接登记都不能超额入账', async (t) => {
  const { auth, workspace, store, project, owner, createInput } = await fixture(t)
  const job = await store.createJob(createInput('completion-first'))
  const leased = await store.leaseNext({ workerId: 'worker-a', requestId: 'completion-lease', queueKeys: ['local'], leaseMs: 60_000 })
  assert.ok(leased)
  const input = { jobId: job.id, leaseId: leased.lease.leaseId, workerId: 'worker-a', idempotencyKey: 'completion-once' }
  await store.complete(input, { workspace })
  await store.complete(input, { workspace })
  assert.equal(auth.getUser(owner.id)?.used, 1)
  await assert.rejects(store.createJob(createInput('completion-second')), (error: unknown) => error instanceof JobStoreError && error.status === 409)

  const completed = await store.getJob(job.id)
  assert.throws(() => workspace.registerCompletion({
    ...completed, id: 'direct-overdraw', projectId: project.id, project: project.name, attempt: 1, cost: 1,
  }), /额度/)
  assert.equal(auth.getUser(owner.id)?.used, 1)
})

test('管理员不能把成员或团队额度调到已用与预占之下', async (t) => {
  const { workspace, store, owner, createInput } = await fixture(t)
  const completed = await store.createJob(createInput('settings-completed'))
  const leased = await store.leaseNext({ workerId: 'worker-a', requestId: 'settings-lease', queueKeys: ['local'], leaseMs: 60_000 })
  assert.ok(leased)
  await store.complete({ jobId: completed.id, leaseId: leased.lease.leaseId, workerId: 'worker-a', idempotencyKey: 'settings-complete' }, { workspace })
  workspace.updateMemberQuota(owner, owner.id, 2)
  await store.createJob(createInput('settings-reserved'))
  assert.throws(() => workspace.updateMemberQuota(owner, owner.id, 1), /预占/)
  assert.equal(workspace.updateTeamQuota(owner, { totalLimit: 2, tokensPerPoint: 10_000 }).totalLimit, 2)
  assert.throws(() => workspace.updateTeamQuota(owner, { totalLimit: 1, tokensPerPoint: 10_000 }), /团队总额度|预占/)
})
