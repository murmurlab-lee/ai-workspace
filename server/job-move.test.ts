import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { SkillManifest } from '../src/registry/types.ts'
import { AuthService } from './auth/service.ts'
import { AppDatabase } from './db/index.ts'
import { JobQueueStore } from './job-store.ts'
import { LocalFileStorageService } from './storage/service.ts'
import { WorkspaceService } from './workspace/service.ts'

const manifest: SkillManifest = {
  name: 'job-move-test', display_name: '任务移动测试', short_name: '测试', version: '1.0.0',
  category: '测试', description: '验证任务、成果和文件原子移动', icon: 'box', status: 'published',
  job_title_template: '{project} · 移动测试',
  input_schema: { type: 'object', properties: { project: { type: 'string', title: '项目' }, source: { type: 'file', title: '输入文件' } } },
  workflow: [{ id: 'generate', type: 'script', title: '生成', progress: 100, duration_ms: 1 }],
  outputs: [{ name: 'result', title: '测试结果', type: 'file', extension: 'txt', name_template: '测试结果', description: '测试', size: '1 KB', required: true }],
  resources: { estimated_quota: 0 },
}

test('P2 任务移动原子同步成果和输入文件归属，旧项目成员立即失去权限', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-job-move-'))
  const database = new AppDatabase(join(directory, 'atelier.sqlite'))
  t.after(() => {
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const owner = (await auth.setup({ username: 'linran', displayName: '林然', password: 'atelier-pass' })).user
  const oldMember = await workspace.createMember(owner, { username: 'old-member', displayName: '旧项目成员', password: 'old-member-pass' })
  const newMember = await workspace.createMember(owner, { username: 'new-member', displayName: '新项目成员', password: 'new-member-pass' })
  const oldProject = workspace.createProject(owner, { name: '旧项目', memberIds: [oldMember.id] })
  const newProject = workspace.createProject(owner, { name: '新项目', memberIds: [newMember.id] })
  const storage = new LocalFileStorageService(database, workspace, join(directory, 'files'))
  const upload = storage.prepare(owner, { fileName: 'source.txt', mimeType: 'text/plain', size: 6, projectId: oldProject.id })
  storage.writeContent(owner, upload.uploadId, Buffer.from('secret'))
  const source = storage.complete(owner, upload.uploadId)
  const store = new JobQueueStore(database, join(directory, 'legacy.json'))
  await store.bootstrap({ jobs: [], providers: [], integrations: [] })
  const job = await store.createJob({
    skillVersionId: `${manifest.name}@${manifest.version}`, manifest,
    input: { project: oldProject.name, source }, projectId: oldProject.id,
    owner: { id: owner.id, name: owner.name }, idempotencyKey: 'move-create',
  })
  const leased = await store.leaseNext({ workerId: 'worker-a', requestId: 'move-lease', queueKeys: ['local'], leaseMs: 60_000 })
  assert.ok(leased)
  await store.complete({ jobId: job.id, leaseId: leased.lease.leaseId, workerId: 'worker-a', idempotencyKey: 'move-complete' }, { workspace })
  const artifact = workspace.snapshot(owner).artifacts[0]
  assert.ok(artifact)
  assert.equal(readFileSync(storage.download(oldMember, source.id).path, 'utf8'), 'secret')
  assert.equal(workspace.getArtifact(oldMember, artifact.id).id, artifact.id)

  const moved = await store.updateDetails(job.id, { projectId: newProject.id, project: newProject.name }, { workspace })
  assert.equal(moved.projectId, newProject.id)
  assert.throws(() => storage.download(oldMember, source.id), /没有访问权限/)
  assert.throws(() => workspace.getArtifact(oldMember, artifact.id), /没有访问权限/)
  assert.equal(readFileSync(storage.download(newMember, source.id).path, 'utf8'), 'secret')
  assert.equal(workspace.getArtifact(newMember, artifact.id).projectId, newProject.id)
  assert.equal(database.connection.prepare('SELECT project_id FROM stored_files WHERE id = ?').get(source.id)?.project_id, newProject.id)

  await assert.rejects(store.updateDetails(job.id, { projectId: 'missing-project', project: '不存在' }, { workspace }))
  assert.equal((await store.getJob(job.id)).projectId, newProject.id, '移动失败必须回滚任务归属')
  assert.equal(database.connection.prepare('SELECT project_id FROM stored_files WHERE id = ?').get(source.id)?.project_id, newProject.id)
})
