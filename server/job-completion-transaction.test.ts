import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { FileRef } from '../src/storage/types.ts'
import type { Job } from '../src/features/jobs/types.ts'
import type { SkillManifest } from '../src/registry/types.ts'
import { AuthService } from './auth/service.ts'
import { AppDatabase } from './db/index.ts'
import { JobQueueStore } from './job-store.ts'
import { WorkspaceService } from './workspace/service.ts'

const manifest: SkillManifest = {
  name: 'completion-transaction-test', display_name: '原子结算测试', short_name: '测试', version: '1.0.0',
  category: '测试', description: '验证队列完成与成果结算同时提交', icon: 'box', status: 'published',
  job_title_template: '{project} · 原子结算', input_schema: { type: 'object', properties: { project: { type: 'string', title: '项目' } } },
  workflow: [{ id: 'generate', type: 'script', title: '生成', progress: 100, duration_ms: 1 }],
  outputs: [{ name: 'result', title: '测试结果', type: 'file', extension: 'txt', name_template: '测试结果', description: '测试', size: '1 KB', required: true }],
  resources: { estimated_quota: 3 },
}

class RollbackProbeWorkspace extends WorkspaceService {
  override registerCompletionInTransaction(job: Job, generatedFiles: Readonly<Record<string, FileRef>> = {}) {
    super.registerCompletionInTransaction(job, generatedFiles)
    throw new Error('模拟成果登记后的数据库异常')
  }
}

test('任务完成、成果和额度共享事务，异常整体回滚且完成保持幂等', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-completion-transaction-'))
  const database = new AppDatabase(join(directory, 'atelier.sqlite'))
  t.after(() => {
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const owner = (await auth.setup({ username: 'linran', displayName: '林然', password: 'atelier-pass' })).user
  const recipient = await workspace.createMember(owner, { username: 'recipient', displayName: '接收成员', password: 'recipient-pass' })
  const project = workspace.createProject(owner, { name: '原子结算项目', memberIds: [recipient.id] })
  const store = new JobQueueStore(database, join(directory, 'legacy.json'), () => new Date('2026-12-24T08:00:00.000Z'))
  await store.bootstrap({ jobs: [], providers: [], integrations: [] })
  const created = await store.createJob({
    skillVersionId: `${manifest.name}@${manifest.version}`, manifest,
    input: { project: project.name }, projectId: project.id,
    owner: { id: owner.id, name: owner.name }, idempotencyKey: 'transaction-create',
  })
  await store.updateDetails(created.id, { completionNotifyIds: [recipient.id, recipient.id] })
  const leased = await store.leaseNext({ workerId: 'worker-a', requestId: 'transaction-lease', queueKeys: ['local'], leaseMs: 60_000 })
  assert.ok(leased)
  const input = { jobId: created.id, leaseId: leased.lease.leaseId, workerId: 'worker-a', idempotencyKey: 'transaction-complete' }
  const failingWorkspace = new RollbackProbeWorkspace(database, auth)

  await assert.rejects(store.complete(input, { workspace: failingWorkspace }), /模拟成果登记后的数据库异常/)
  assert.equal((await store.getJob(created.id)).status, 'running', '登记失败不能把任务单独提交为已完成')
  assert.equal((await store.snapshot()).activeLeases, 1)
  assert.equal(auth.getUser(owner.id)?.used, 0, '额度必须随异常回滚')
  assert.equal(workspace.snapshot(owner).artifacts.length, 0, '成果必须随异常回滚')
  assert.equal(workspace.snapshot(recipient).notifications.length, 0, '完成提醒必须随异常回滚')

  const completed = await store.complete(input, { workspace })
  assert.equal(completed.status, 'completed')
  const notificationsWithoutBrowser = workspace.snapshot(recipient).notifications
  assert.equal(notificationsWithoutBrowser.length, 1, '没有浏览器回调时，服务端完成事务也必须生成提醒')
  assert.equal(notificationsWithoutBrowser[0].trigger, 'completion')
  assert.equal(notificationsWithoutBrowser[0].senderId, owner.id)
  assert.equal(notificationsWithoutBrowser[0].jobTitle, completed.title)
  await store.complete(input, { workspace })
  assert.equal(workspace.snapshot(recipient).notifications.length, 1, '幂等重试和重新打开页面都不能重复生成提醒')
  assert.equal(auth.getUser(owner.id)?.used, 3)
  assert.equal(workspace.snapshot(owner).artifacts.length, 1)
  assert.equal((await store.getJob(created.id)).events.filter((event) => event.event === 'job.completed').length, 1)
})


test('删除已结算项目后任务编号不复用，新任务与重复完成均正确结算', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-job-number-ledger-'))
  const database = new AppDatabase(join(directory, 'atelier.sqlite'))
  t.after(() => {
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const owner = (await auth.setup({ username: 'linran', displayName: '林然', password: 'atelier-pass' })).user
  const store = new JobQueueStore(database, join(directory, 'legacy.json'))
  await store.bootstrap({ jobs: [], providers: [], integrations: [] })

  const createAndComplete = async (projectId: string, projectName: string, key: string) => {
    const created = await store.createJob({
      skillVersionId: `${manifest.name}@${manifest.version}`, manifest,
      input: { project: projectName }, projectId,
      owner: { id: owner.id, name: owner.name }, idempotencyKey: `${key}-create`,
    })
    const leased = await store.leaseNext({ workerId: 'worker-a', requestId: `${key}-lease`, queueKeys: ['local'], leaseMs: 60_000 })
    assert.ok(leased)
    const completion = { jobId: created.id, leaseId: leased.lease.leaseId, workerId: 'worker-a', idempotencyKey: `${key}-complete` }
    const completed = await store.complete(completion, { workspace })
    assert.equal(completed.status, 'completed')
    return { created, completion }
  }

  const firstProject = workspace.createProject(owner, { name: '待删除项目', memberIds: [] })
  const first = await createAndComplete(firstProject.id, firstProject.name, 'first-project')
  assert.equal(auth.getUser(owner.id)?.used, 3)
  workspace.deleteProject(owner, firstProject.id)
  assert.equal((database.connection.prepare('SELECT COUNT(*) AS count FROM usage_ledger WHERE job_id = ?').get(first.created.id) as { count: number }).count, 1)

  const secondProject = workspace.createProject(owner, { name: '后续项目', memberIds: [] })
  const second = await createAndComplete(secondProject.id, secondProject.name, 'second-project')
  assert.notEqual(second.created.id, first.created.id, '删除项目不能回退任务编号序列')
  assert.ok(Number(second.created.id.slice(2)) > Number(first.created.id.slice(2)))
  assert.equal(auth.getUser(owner.id)?.used, 6, '新任务不能因为历史账本冲突而免费交付')
  assert.equal((database.connection.prepare('SELECT COUNT(*) AS count FROM usage_ledger').get() as { count: number }).count, 2)

  await store.complete(second.completion, { workspace })
  assert.equal(auth.getUser(owner.id)?.used, 6, '同一任务同一尝试重复完成仍只能扣点一次')
  assert.equal((database.connection.prepare('SELECT COUNT(*) AS count FROM usage_ledger').get() as { count: number }).count, 2)
})
