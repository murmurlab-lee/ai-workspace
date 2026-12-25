import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { Job } from '../../src/features/jobs/types.ts'
import type { SkillManifest } from '../../src/registry/types.ts'
import { AuthService } from '../auth/service.ts'
import { AppDatabase } from '../db/index.ts'
import { JobQueueStore } from '../job-store.ts'
import { WorkspaceService } from './service.ts'

function completedJob(ownerId: string, projectId: string): Job {
  const now = new Date().toISOString()
  return {
    id: 'job-workspace-test',
    title: '项目测试任务',
    skillId: 'test-skill',
    skillVersionId: 'test-skill@1.0.0',
    manifestSnapshot: {
      outputs: [{ id: 'report', title: '测试成果', name_template: '测试成果', extension: 'html', type: 'html', size: '1 KB', description: '测试成果', preview: 'html' }],
    } as unknown as Job['manifestSnapshot'],
    ownerId,
    owner: '陈墨',
    projectId,
    project: '授权项目',
    createdAt: now,
    updatedAt: now,
    status: 'completed',
    progress: 100,
    cost: 8,
    currentStep: '已完成',
    currentStepIndex: 0,
    attempt: 0,
    summary: '测试',
    inputSnapshot: {},
    events: [],
  }
}

const queueManifest: SkillManifest = {
  name: 'workspace-test', display_name: '工作区测试', short_name: '测试', version: '1.0.0',
  category: '测试', description: '工作区权限测试', icon: 'box', status: 'published',
  job_title_template: '{project} · 权威任务标题', input_schema: { type: 'object', properties: { project: { type: 'string', title: '项目' } } },
  workflow: [{ id: 'generate', type: 'script', title: '生成', progress: 100, duration_ms: 1 }],
  outputs: [{ name: 'result', title: '成果', type: 'file', extension: 'txt', name_template: '成果', description: '成果', size: '1 KB', required: true }],
  resources: { estimated_quota: 1 },
}

test('成员只能看到授权项目，成果登记与扣点幂等且可跨重启恢复', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-workspace-'))
  const path = join(directory, 'workspace.sqlite')
  let database = new AppDatabase(path)
  try {
    let auth = new AuthService(database)
    let workspace = new WorkspaceService(database, auth)
    const owner = (await auth.setup({ username: 'linran', displayName: '林然', password: 'atelier-pass' })).user
    const chen = await workspace.createMember(owner, { username: 'chenmo', displayName: '陈墨', password: 'chenmo-pass', accessRole: 'member' })
    const xu = await workspace.createMember(owner, { username: 'xuchuan', displayName: '许川', password: 'xuchuan-pass', accessRole: 'member' })
    assert.equal(workspace.snapshot(owner).members.length, 3, '管理员必须看到尚未分配项目的成员')
    const first = workspace.createProject(owner, { name: '授权项目', description: '', memberIds: [chen.id] })
    const second = workspace.createProject(owner, { name: '其他项目', description: '', memberIds: [xu.id] })
    assert.equal(second.name, '其他项目')

    const chenSnapshot = workspace.snapshot(chen)
    assert.deepEqual(chenSnapshot.projects.map((project) => project.id), [first.id])
    assert.equal(chenSnapshot.projects.some((project) => project.id === second.id), false)
    assert.equal(chenSnapshot.members.some((member) => member.id === xu.id), false)
    assert.throws(() => workspace.createProject(chen, { name: '越权项目', memberIds: [] }), /没有管理员权限/)
    assert.equal(workspace.canAccessProject(chen, second.id), false)

    const admin = await workspace.createMember(owner, { username: 'zhouyu', displayName: '周屿', password: 'zhouyu-pass', accessRole: 'admin' })
    assert.throws(() => workspace.changeMemberRole(admin, chen.id, 'admin'), /只有超级管理员/)
    assert.doesNotThrow(() => workspace.changeMemberRole(owner, chen.id, 'member'))

    const job = completedJob(chen.id, first.id)
    workspace.registerCompletion(job)
    workspace.registerCompletion(job)
    assert.throws(() => workspace.registerCompletion({ ...job, cost: 9 }), /额度账冲突/)
    assert.throws(() => workspace.registerCompletion({ ...job, ownerId: owner.id }), /额度账冲突/)
    const completedSnapshot = workspace.snapshot(auth.getUser(chen.id)!)
    assert.equal(completedSnapshot.artifacts.length, 1)
    assert.equal(completedSnapshot.currentMember.used, 8)
    assert.throws(() => workspace.getArtifact(xu, completedSnapshot.artifacts[0].id), /没有访问权限/)

    database.close()
    database = new AppDatabase(path)
    auth = new AuthService(database)
    workspace = new WorkspaceService(database, auth)
    const restored = workspace.snapshot(auth.getUser(chen.id)!)
    assert.equal(restored.projects.length, 1)
    assert.equal(restored.artifacts.length, 1)
    assert.equal(restored.currentMember.used, 8)
  } finally {
    database.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('P2-12 可见项目过滤先于数量限制，密集无权数据不能挤掉有权记录', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-workspace-visibility-'))
  const database = new AppDatabase(join(directory, 'workspace.sqlite'))
  t.after(() => {
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const owner = (await auth.setup({ username: 'linran', displayName: '林然', password: 'atelier-pass' })).user
  const member = await workspace.createMember(owner, { username: 'member', displayName: '成员', password: 'member-pass' })
  const visible = workspace.createProject(owner, { name: '有权项目', memberIds: [member.id] })
  const hidden = workspace.createProject(owner, { name: '无权项目', memberIds: [] })
  const insertArtifact = database.connection.prepare(`INSERT INTO artifacts (
    id, job_id, project_id, owner_id, file_name, artifact_json, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?)`)
  const insertActivity = database.connection.prepare(`INSERT INTO activities (
    id, actor_id, project_id, job_id, action, payload_json, created_at
  ) VALUES (?, ?, ?, NULL, 'job.mentioned', ?, ?)`)
  const insertNotification = database.connection.prepare(`INSERT INTO notifications (
    id, recipient_id, sender_id, job_id, project_id, payload_json, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?)`)
  database.transaction(() => {
    insertArtifact.run('visible-artifact', 'visible-job', visible.id, owner.id, 'visible.txt', JSON.stringify({ id: 'visible-artifact', projectId: visible.id }), '2020-01-01T00:00:00.000Z')
    insertActivity.run('visible-activity', owner.id, visible.id, JSON.stringify({ id: 'visible-activity', action: 'job.mentioned', projectId: visible.id, actorId: owner.id, actorName: owner.name, message: '有权活动', createdAt: '2020-01-01T00:00:00.000Z' }), '2020-01-01T00:00:00.000Z')
    insertNotification.run('visible-notification', member.id, owner.id, 'visible-job', visible.id, JSON.stringify({ id: 'visible-notification', jobId: 'visible-job', projectId: visible.id, recipientId: member.id }), '2020-01-01T00:00:00.000Z')
    for (let index = 0; index < 1001; index += 1) {
      const createdAt = new Date(Date.UTC(2021, 0, 1, 0, 0, index)).toISOString()
      insertArtifact.run(`hidden-artifact-${index}`, `hidden-job-${index}`, hidden.id, owner.id, 'hidden.txt', JSON.stringify({ id: `hidden-artifact-${index}`, projectId: hidden.id }), createdAt)
    }
    for (let index = 0; index < 501; index += 1) {
      const createdAt = new Date(Date.UTC(2022, 0, 1, 0, 0, index)).toISOString()
      insertActivity.run(`hidden-activity-${index}`, owner.id, hidden.id, JSON.stringify({ id: `hidden-activity-${index}`, action: 'job.mentioned', projectId: hidden.id, actorId: owner.id, actorName: owner.name, message: '无权活动', createdAt }), createdAt)
      insertNotification.run(`hidden-notification-${index}`, member.id, owner.id, `hidden-job-${index}`, hidden.id, JSON.stringify({ id: `hidden-notification-${index}`, jobId: `hidden-job-${index}`, projectId: hidden.id, recipientId: member.id }), createdAt)
    }
  })
  const snapshot = workspace.snapshot(member)
  assert.deepEqual(snapshot.artifacts.map((artifact) => artifact.id), ['visible-artifact'])
  assert.ok(snapshot.activities.some((activity) => activity.id === 'visible-activity'))
  assert.equal(snapshot.activities.some((activity) => activity.id.startsWith('hidden-')), false)
  assert.deepEqual(snapshot.notifications.map((notification) => notification.id), ['visible-notification'])
})

test('P2-12 活动 action 使用运行时白名单并核对任务项目归属', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-workspace-activity-'))
  const database = new AppDatabase(join(directory, 'workspace.sqlite'))
  t.after(() => {
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const owner = (await auth.setup({ username: 'linran', displayName: '林然', password: 'atelier-pass' })).user
  const member = await workspace.createMember(owner, { username: 'member', displayName: '成员', password: 'member-pass' })
  const project = workspace.createProject(owner, { name: '项目', memberIds: [member.id] })
  const otherProject = workspace.createProject(owner, { name: '其他项目', memberIds: [] })
  const store = new JobQueueStore(database, join(directory, 'legacy.json'))
  await store.bootstrap({ jobs: [], providers: [], integrations: [] })
  const job = await store.createJob({ skillVersionId: 'workspace-test@1.0.0', manifest: queueManifest, input: { project: project.name }, projectId: project.id, owner: { id: owner.id, name: owner.name }, idempotencyKey: 'activity-job' })
  assert.throws(() => workspace.recordActivity(member, { action: 'job.completed' as never, message: '伪造完成', projectId: project.id, jobId: job.id }), /活动类型无效/)
  assert.throws(() => workspace.recordActivity(member, { action: 'job.mentioned', message: '跨项目任务', projectId: otherProject.id, jobId: job.id }), /项目不存在|没有访问权限/)
  assert.throws(() => workspace.recordActivity(member, { action: 'job.mentioned', message: '伪造任务', projectId: project.id, jobId: 'missing-job' }), /任务不存在/)
  assert.equal(workspace.recordActivity(member, { action: 'job.mentioned', message: '合法提醒', projectId: project.id, jobId: job.id }).action, 'job.mentioned')
})

test('P2-12 提醒只使用服务端权威任务，伪造字段和越权任务均无效', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-workspace-notification-'))
  const database = new AppDatabase(join(directory, 'workspace.sqlite'))
  t.after(() => {
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const owner = (await auth.setup({ username: 'linran', displayName: '林然', password: 'atelier-pass' })).user
  const sender = await workspace.createMember(owner, { username: 'sender', displayName: '发送成员', password: 'sender-pass' })
  const recipient = await workspace.createMember(owner, { username: 'recipient', displayName: '接收成员', password: 'recipient-pass' })
  const outsider = await workspace.createMember(owner, { username: 'outsider', displayName: '非项目成员', password: 'outsider-pass' })
  const project = workspace.createProject(owner, { name: '授权项目', memberIds: [sender.id, recipient.id] })
  const hiddenProject = workspace.createProject(owner, { name: '无权项目', memberIds: [outsider.id] })
  const store = new JobQueueStore(database, join(directory, 'legacy.json'))
  await store.bootstrap({ jobs: [], providers: [], integrations: [] })
  const createJob = (targetProject: typeof project, key: string) => store.createJob({ skillVersionId: 'workspace-test@1.0.0', manifest: queueManifest, input: { project: targetProject.name }, projectId: targetProject.id, owner: { id: owner.id, name: owner.name }, idempotencyKey: key })
  const job = await createJob(project, 'notification-job')
  const hiddenJob = await createJob(hiddenProject, 'hidden-notification-job')
  workspace.sendMentions(sender, {
    jobId: job.id, recipientIds: [recipient.id, outsider.id], trigger: 'manual',
    job: { ...job, title: '伪造完成标题', projectId: hiddenProject.id, ownerId: outsider.id },
  } as never)
  const notifications = workspace.snapshot(recipient).notifications
  assert.equal(notifications.length, 1)
  assert.equal(notifications[0].jobId, job.id)
  assert.equal(notifications[0].jobTitle, job.title)
  assert.equal(notifications[0].projectId, project.id)
  assert.equal(notifications[0].senderId, sender.id)
  assert.equal(notifications[0].trigger, 'manual')
  assert.equal(workspace.snapshot(outsider).notifications.length, 0)
  assert.throws(() => workspace.sendMentions(sender, { jobId: hiddenJob.id, recipientIds: [recipient.id], trigger: 'manual' } as never), /任务不存在|没有访问权限/)
  assert.throws(() => workspace.sendMentions(sender, { jobId: 'missing-job', recipientIds: [recipient.id], trigger: 'manual' } as never), /任务不存在/)
  assert.throws(() => workspace.sendMentions(sender, { jobId: job.id, recipientIds: [recipient.id], trigger: 'completion' } as never), /提醒类型无效/)
})


test('成员永久删除仅限超级管理员，并保护业务历史', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-member-lifecycle-'))
  const database = new AppDatabase(join(directory, 'workspace.sqlite'))
  t.after(() => {
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const owner = (await auth.setup({ username: 'linran', displayName: '林然', password: 'atelier-pass' })).user
  const admin = await workspace.createMember(owner, { username: 'admin', displayName: '管理员', password: 'admin-pass', accessRole: 'admin' })
  const fresh = await workspace.createMember(owner, { username: 'fresh', displayName: '新成员', password: 'fresh-pass' })
  const historical = await workspace.createMember(owner, { username: 'historical', displayName: '历史成员', password: 'historical-pass' })
  const project = workspace.createProject(owner, { name: '历史项目', memberIds: [fresh.id, historical.id] })
  workspace.registerCompletion(completedJob(historical.id, project.id))

  assert.throws(() => workspace.deleteMember(admin, fresh.id), /只有超级管理员/)
  assert.throws(() => workspace.deleteMember(owner, owner.id), /超级管理员不能被删除/)
  assert.throws(() => workspace.deleteMember(owner, historical.id), /仍关联项目、任务、成果、文件或操作记录/)
  workspace.deleteMember(owner, fresh.id)
  assert.equal(auth.getUserIncludingDisabled(fresh.id), null)
  assert.equal((database.connection.prepare('SELECT COUNT(*) AS count FROM project_members WHERE user_id = ?').get(fresh.id) as { count: number }).count, 0)
  assert.ok(workspace.snapshot(owner).activities.some((activity) => activity.action === 'member.deleted'))
})


test('项目永久删除允许管理员操作，保护活动任务并保留额度账', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-project-lifecycle-'))
  const database = new AppDatabase(join(directory, 'workspace.sqlite'))
  t.after(() => {
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const owner = (await auth.setup({ username: 'linran', displayName: '林然', password: 'atelier-pass' })).user
  const admin = await workspace.createMember(owner, { username: 'admin', displayName: '管理员', password: 'admin-pass', accessRole: 'admin' })
  const member = await workspace.createMember(owner, { username: 'member', displayName: '成员', password: 'member-pass' })
  const project = workspace.createProject(owner, { name: '待删除项目', memberIds: [member.id] })
  const store = new JobQueueStore(database, join(directory, 'legacy.json'))
  await store.bootstrap({ jobs: [], providers: [], integrations: [] })
  const job = await store.createJob({
    skillVersionId: 'workspace-test@1.0.0', manifest: queueManifest, input: { project: project.name },
    projectId: project.id, owner: { id: owner.id, name: owner.name }, idempotencyKey: 'project-lifecycle-job',
  })

  assert.throws(() => workspace.deleteProject(member, project.id), /没有管理员权限/)
  assert.throws(() => workspace.deleteProject(admin, project.id), /仍有排队、运行或待确认任务/)
  const payload = JSON.parse((database.connection.prepare('SELECT payload_json FROM queue_jobs WHERE id = ?').get(job.id) as { payload_json: string }).payload_json) as { status: string }
  payload.status = 'completed'
  database.transaction((connection) => {
    connection.prepare('UPDATE queue_jobs SET status = ?, payload_json = ? WHERE id = ?').run('completed', JSON.stringify(payload), job.id)
    connection.prepare(`INSERT INTO artifacts (
      id, job_id, project_id, owner_id, file_name, artifact_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`).run('project-artifact', job.id, project.id, owner.id, 'result.txt', JSON.stringify({ id: 'project-artifact', projectId: project.id }), new Date().toISOString())
    connection.prepare(`INSERT INTO stored_files (
      id, project_id, owner_id, job_id, file_name, mime_type, size, storage_key, status, created_at, updated_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?, ?)`).run('project-file', project.id, owner.id, job.id, 'result.txt', 'text/plain', 1, 'project-file.blob', new Date().toISOString(), new Date().toISOString(), new Date(Date.now() + 10000).toISOString())
    connection.prepare('INSERT INTO usage_ledger (id, user_id, job_id, attempt, points, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('project-ledger', owner.id, job.id, 0, 1, new Date().toISOString())
  })
  workspace.deleteProject(admin, project.id)
  assert.equal(workspace.getProject(project.id), null)
  assert.equal((database.connection.prepare('SELECT COUNT(*) AS count FROM queue_jobs WHERE project_id = ?').get(project.id) as { count: number }).count, 0)
  assert.equal((database.connection.prepare('SELECT COUNT(*) AS count FROM artifacts WHERE project_id = ?').get(project.id) as { count: number }).count, 0)
  assert.equal((database.connection.prepare('SELECT COUNT(*) AS count FROM stored_files WHERE project_id = ?').get(project.id) as { count: number }).count, 0)
  assert.equal((database.connection.prepare("SELECT COUNT(*) AS count FROM usage_ledger WHERE id = 'project-ledger'").get() as { count: number }).count, 1)
  assert.ok(workspace.snapshot(owner).activities.some((activity) => activity.action === 'project.deleted'))
})


test('超级管理员可重置成员密码并撤销全部旧会话', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-member-password-reset-'))
  const database = new AppDatabase(join(directory, 'workspace.sqlite'))
  t.after(() => {
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const owner = (await auth.setup({ username: 'linran', displayName: '林然', password: 'atelier-pass' })).user
  const admin = await workspace.createMember(owner, { username: 'admin', displayName: '管理员', password: 'admin-pass', accessRole: 'admin' })
  const member = await workspace.createMember(owner, { username: 'member', displayName: '成员', password: 'member-pass', accessRole: 'member' })
  const project = workspace.createProject(owner, { name: '保留项目权限', memberIds: [member.id] })
  const firstSession = auth.createSession(member.id)
  const secondSession = auth.createSession(member.id)
  assert.ok(auth.resolveToken(firstSession.token))
  assert.ok(auth.resolveToken(secondSession.token))

  await assert.rejects(workspace.resetMemberPassword(admin, member.id, 'next-member-pass'), /只有超级管理员/)
  await assert.rejects(workspace.resetMemberPassword(owner, owner.id, 'next-owner-pass'), /个人工作站/)
  await assert.rejects(workspace.resetMemberPassword(owner, member.id, 'short'), /8–128/)
  await workspace.resetMemberPassword(owner, member.id, 'next-member-pass')

  assert.equal(auth.resolveToken(firstSession.token), null)
  assert.equal(auth.resolveToken(secondSession.token), null)
  await assert.rejects(auth.login('member', 'member-pass'), /用户名或密码错误/)
  const login = await auth.login('member', 'next-member-pass')
  assert.equal(login.user.id, member.id)
  assert.equal(login.user.accessRole, 'member')
  assert.deepEqual(workspace.snapshot(login.user).projects.map((item) => item.id), [project.id])
  assert.ok(workspace.snapshot(owner).activities.some((activity) => activity.action === 'member.password_reset'))
})
