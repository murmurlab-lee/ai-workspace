import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { Artifact } from '../../src/features/artifacts/types.ts'
import type { Job } from '../../src/features/jobs/types.ts'
import type { Member } from '../../src/features/members/types.ts'
import type { Project } from '../../src/features/projects/types.ts'
import type { SkillManifest, SkillSummary } from '../../src/registry/types.ts'
import { createApplication, type AtelierApplication } from '../app.ts'
import { AuthService } from '../auth/service.ts'
import { loadAppConfig } from '../config.ts'
import { AppDatabase } from '../db/index.ts'
import { WorkspaceService } from '../workspace/service.ts'
import { findServerExecutionRoute } from '../workers/routes.ts'
import { parseSkillManifest } from './manifest.ts'
import { SkillRegistryService } from './service.ts'

interface RequestOptions {
  method?: string
  cookie?: string
  body?: unknown
}

async function request(origin: string, path: string, options: RequestOptions = {}) {
  return fetch(`${origin}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(options.cookie ? { Cookie: options.cookie } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
}

function cookie(response: Response) {
  const value = response.headers.get('set-cookie')
  assert.ok(value)
  return value.split(';')[0]
}

async function listen(application: AtelierApplication) {
  await new Promise<void>((resolve) => application.server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(application.server.address() as AddressInfo).port}`
}

function manifest(name: string): SkillManifest {
  return {
    name,
    display_name: 'Registry 测试 Skill',
    short_name: '测试',
    version: '1.0.0',
    category: '测试',
    description: '验证草稿、发布、停用和版本固定。',
    icon: 'sparkles',
    status: 'published',
    job_title_template: '{project} · 测试',
    input_schema: { type: 'object', required: ['project'], properties: { project: { type: 'string', title: '项目名称' } } },
    workflow: [{ id: 'run', type: 'script', title: '运行', progress: 100 }],
    outputs: [{ name: 'result', title: '结果', type: 'text', extension: 'txt', name_template: '{project}_结果', description: '测试结果', size: '1 KB', required: true }],
    resources: { estimated_quota: 1 },
    extensions: { execution: { adapter: 'untrusted-browser-adapter', queueKey: 'worker:untrusted', runtime: 'node', providers: [] } },
    source: { kind: 'github', label: 'example/registry-test', repositoryUrl: 'https://github.com/example/registry-test', commit: 'abc123', license: 'MIT', fileCount: 2, entryFile: 'SKILL.md', importedAt: '2026-12-24T00:00:00.000Z' },
    adaptation: { status: 'tested', runtime: 'team-worker', testedAt: '2026-12-24T00:00:00.000Z', changes: ['仅验证结构，不授予 Worker 权限'] },
  }
}

test('S3 Registry 服务端权限、不可变版本、重启恢复、卸载与永久删除策略', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-s3-registry-'))
  const config = loadAppConfig({ APP_MODE: 'team', ATELIER_DATA_DIR: directory }, directory)
  let application = createApplication(config, { workerAdapters: [] })
  let origin = await listen(application)
  try {
    assert.equal((await request(origin, '/api/skills')).status, 401)
    const setup = await request(origin, '/api/auth/setup', { method: 'POST', body: { username: 'linran', displayName: '林然', password: 'atelier-pass' } })
    const ownerCookie = cookie(setup)
    const sourceRoute = await request(origin, '/api/skills/import-github', { method: 'POST', cookie: ownerCookie, body: {} })
    assert.equal(sourceRoute.status, 400)
    assert.match(await sourceRoute.text(), /GitHub 仓库地址/, 'Registry 管理路由不能拦截已有源码导入接口')
    const createMember = await request(origin, '/api/members', { method: 'POST', cookie: ownerCookie, body: { username: 'member', displayName: '成员', password: 'member-pass', accessRole: 'member' } })
    const member = await createMember.json() as Member
    const login = await request(origin, '/api/auth/login', { method: 'POST', body: { username: 'member', password: 'member-pass' } })
    const memberCookie = cookie(login)

    const initialResponse = await request(origin, '/api/skills', { cookie: ownerCookie })
    const initial = await initialResponse.json() as SkillSummary[]
    assert.equal(initialResponse.status, 200)
    assert.deepEqual(initial.map((skill) => skill.id).sort(), ['cad-detail-to-rhino-gh', 'design-timetable', 'guizang-social-card-skill', 'lighting-consultant', 'pdf-to-html-slides-v3'].sort())
    assert.ok(initial.every((skill) => skill.registryStatus === 'published' && skill.manifestStatus === 'valid' && skill.adapterStatus === 'ready'))

    assert.equal((await request(origin, '/api/skills', { method: 'POST', cookie: memberCookie, body: { manifest: manifest('member-forbidden') } })).status, 403)
    assert.equal((await request(origin, '/api/skills', { method: 'POST', cookie: ownerCookie, body: { manifest: { name: 'broken' } } })).status, 400)
    const createdResponse = await request(origin, '/api/skills', { method: 'POST', cookie: ownerCookie, body: { manifest: manifest('registry-test') } })
    assert.equal(createdResponse.status, 201)
    const created = await createdResponse.json() as SkillSummary
    assert.equal(created.registryStatus, 'draft')
    assert.equal(created.latestVersion.status, 'draft')
    assert.equal(created.adapterStatus, 'missing', 'Manifest 声明和适配测试不能授予真实 Adapter 权限')
    assert.equal(created.testStatus, 'passed')
    assert.equal(created.latestVersion.reviewStatus, 'pending')
    assert.equal(created.latestVersion.adaptationReport?.scope, 'structure')
    assert.equal(created.source?.license, 'MIT')
    assert.equal((await request(origin, '/api/skills/registry-test/publish', { method: 'POST', cookie: ownerCookie, body: { versionId: 'registry-test@1.0.0' } })).status, 409)
    assert.equal((await request(origin, '/api/skills/registry-test/versions/registry-test@1.0.0/review', { method: 'POST', cookie: memberCookie, body: { decision: 'approved' } })).status, 403)
    assert.equal((await request(origin, '/api/skills/registry-test/versions/registry-test@1.0.0/review', { method: 'POST', cookie: ownerCookie, body: { decision: 'approved', note: 'S3 结构审核通过' } })).status, 200)
    assert.equal((await request(origin, '/api/skills/registry-test/versions', { cookie: memberCookie })).status, 403)
    assert.equal((await request(origin, '/api/skills', { cookie: memberCookie }).then(async (response) => (await response.json() as SkillSummary[]).length)), 5)

    assert.equal((await request(origin, '/api/skills/registry-test/publish', { method: 'POST', cookie: ownerCookie, body: { versionId: 'registry-test@1.0.0' } })).status, 200)
    const renamedResponse = await request(origin, '/api/skills/registry-test', { method: 'PATCH', cookie: ownerCookie, body: { displayName: '服务端新名称' } })
    const renamed = await renamedResponse.json() as SkillSummary
    assert.equal(renamed.displayName, '服务端新名称')
    assert.equal(renamed.latestVersion.manifest.display_name, 'Registry 测试 Skill', '改名不能改写不可变 Manifest')

    assert.equal((await request(origin, '/api/jobs/bootstrap', { method: 'POST', cookie: ownerCookie, body: { jobs: [], providers: [], integrations: [] } })).status, 200)
    const projectResponse = await request(origin, '/api/projects', { method: 'POST', cookie: ownerCookie, body: { name: 'Registry 项目', description: '', memberIds: [member.id] } })
    const project = await projectResponse.json() as Project
    const jobBody = (skillVersionId: string, key: string) => ({ skillVersionId, projectId: project.id, input: { project: project.name, start_date: '2026-01-05', duration: 20 }, owner: { id: member.id, name: member.name }, manifest: manifest('forged-browser-manifest'), idempotencyKey: key })
    const noAdapter = await request(origin, '/api/jobs', { method: 'POST', cookie: memberCookie, body: jobBody('registry-test@1.0.0', 'no-adapter') })
    assert.equal(noAdapter.status, 409)
    assert.match(await noAdapter.text(), /真实服务端 Worker Adapter/)

    const originalResponse = await request(origin, '/api/jobs', { method: 'POST', cookie: memberCookie, body: jobBody('design-timetable@1.0.0', 'version-one') })
    assert.equal(originalResponse.status, 201)
    const originalJob = await originalResponse.json() as Job
    assert.equal(originalJob.manifestSnapshot.version, '1.0.0')

    const seed = new AppDatabase(config.databasePath)
    let artifactId = ''
    try {
      const auth = new AuthService(seed)
      const workspace = new WorkspaceService(seed, auth)
      workspace.registerCompletion({ ...originalJob, status: 'completed', progress: 100, cost: 1 })
      assert.throws(() => seed.connection.prepare('UPDATE skill_versions SET manifest_json = ? WHERE id = ?').run('{}', 'design-timetable@1.0.0'), /immutable/)
    } finally { seed.close() }
    const artifacts = await (await request(origin, '/api/artifacts', { cookie: memberCookie })).json() as Artifact[]
    artifactId = artifacts[0].id
    assert.ok(artifactId)

    const nextManifest = JSON.parse(readFileSync(new URL('../../src/registry/manifests/design-timetable.json', import.meta.url), 'utf8')) as SkillManifest
    nextManifest.version = '1.1.0'
    nextManifest.description = '用于验证历史任务版本固定的后续版本。'
    assert.equal((await request(origin, '/api/skills/design-timetable/versions', { method: 'POST', cookie: ownerCookie, body: { manifest: nextManifest } })).status, 201)
    assert.equal((await request(origin, '/api/skills/design-timetable/versions', { method: 'POST', cookie: ownerCookie, body: { manifest: nextManifest } })).status, 409)
    assert.equal((await request(origin, '/api/skills/design-timetable/versions/design-timetable@1.1.0/review', { method: 'POST', cookie: ownerCookie, body: { decision: 'approved', note: '确认新版本仍使用已注册 Adapter' } })).status, 200)
    assert.equal((await request(origin, '/api/skills/design-timetable/publish', { method: 'POST', cookie: ownerCookie, body: { versionId: 'design-timetable@1.1.0' } })).status, 200)
    assert.equal((await request(origin, '/api/jobs', { method: 'POST', cookie: memberCookie, body: jobBody('design-timetable@1.0.0', 'old-version') })).status, 409)
    assert.equal((await request(origin, '/api/jobs', { method: 'POST', cookie: memberCookie, body: jobBody('design-timetable@1.1.0', 'new-version') })).status, 201)
    const historic = await (await request(origin, `/api/jobs/${originalJob.id}`, { cookie: memberCookie })).json() as Job
    assert.equal(historic.skillVersionId, 'design-timetable@1.0.0')
    assert.equal(historic.manifestSnapshot.version, '1.0.0')

    assert.equal((await request(origin, '/api/skills/design-timetable/disable', { method: 'POST', cookie: memberCookie, body: {} })).status, 403)
    assert.equal((await request(origin, '/api/skills/design-timetable/disable', { method: 'POST', cookie: ownerCookie, body: {} })).status, 200)
    const disabledCreate = await request(origin, '/api/jobs', { method: 'POST', cookie: memberCookie, body: jobBody('design-timetable@1.1.0', 'disabled') })
    assert.equal(disabledCreate.status, 409)
    assert.match(await disabledCreate.text(), /历史任务与成果不受影响/)
    assert.equal((await request(origin, `/api/jobs/${originalJob.id}`, { cookie: memberCookie })).status, 200)
    assert.equal((await request(origin, `/api/artifacts/${artifactId}`, { cookie: memberCookie })).status, 200)
    assert.equal((await request(origin, '/api/skills/design-timetable/enable', { method: 'POST', cookie: memberCookie, body: {} })).status, 403)
    const enabledResponse = await request(origin, '/api/skills/design-timetable/enable', { method: 'POST', cookie: ownerCookie, body: {} })
    assert.equal(enabledResponse.status, 200)
    const enabled = await enabledResponse.json() as SkillSummary
    assert.equal(enabled.registryStatus, 'published')
    assert.equal(enabled.currentPublishedVersionId, 'design-timetable@1.1.0', '重新加载沿用卸载前的发布版本')
    const memberSkillsAfterEnable = await (await request(origin, '/api/skills', { cookie: memberCookie })).json() as SkillSummary[]
    assert.equal(memberSkillsAfterEnable.find((skill) => skill.id === 'design-timetable')?.registryStatus, 'published')
    assert.equal((await request(origin, '/api/jobs', { method: 'POST', cookie: memberCookie, body: jobBody('design-timetable@1.1.0', 'reloaded') })).status, 201)

    assert.equal((await request(origin, '/api/skills/design-timetable', { method: 'DELETE', body: { confirmation: 'design-timetable' } })).status, 401)
    assert.equal((await request(origin, '/api/skills/design-timetable', { method: 'DELETE', cookie: memberCookie, body: { confirmation: 'design-timetable' } })).status, 403)
    assert.equal((await request(origin, '/api/skills/design-timetable', { method: 'DELETE', cookie: ownerCookie, body: { confirmation: 'wrong-id' } })).status, 400)
    const referencedDelete = await request(origin, '/api/skills/design-timetable', { method: 'DELETE', cookie: ownerCookie, body: { confirmation: 'design-timetable' } })
    assert.equal(referencedDelete.status, 409)
    assert.match(await referencedDelete.text(), /只能卸载/)
    const protectedVersions = new AppDatabase(config.databasePath)
    try {
      assert.throws(() => protectedVersions.connection.prepare('DELETE FROM skill_versions WHERE id = ?').run('design-timetable@1.0.0'), /immutable/)
    } finally { protectedVersions.close() }

    assert.equal((await request(origin, '/api/skills', { method: 'POST', cookie: ownerCookie, body: { manifest: manifest('registry-delete-draft') } })).status, 201)
    assert.equal((await request(origin, '/api/skills/registry-delete-draft', { method: 'DELETE', cookie: memberCookie, body: { confirmation: 'registry-delete-draft' } })).status, 403)
    assert.equal((await request(origin, '/api/skills/registry-delete-draft', { method: 'DELETE', cookie: ownerCookie, body: { confirmation: 'registry-delete-draft' } })).status, 200)
    assert.equal((await request(origin, '/api/skills/registry-delete-draft', { cookie: ownerCookie })).status, 404)
    assert.equal((await request(origin, '/api/skills/guizang-social-card-skill', { method: 'DELETE', cookie: ownerCookie, body: { confirmation: 'guizang-social-card-skill' } })).status, 200)
    const afterDeletion = await (await request(origin, '/api/skills', { cookie: ownerCookie })).json() as SkillSummary[]
    assert.equal(afterDeletion.some((skill) => skill.id === 'registry-delete-draft'), false)
    assert.equal(afterDeletion.some((skill) => skill.id === 'guizang-social-card-skill'), false)

    await application.close()
    application = createApplication(config, { workerAdapters: [] })
    origin = await listen(application)
    const restored = await (await request(origin, '/api/skills', { cookie: ownerCookie })).json() as SkillSummary[]
    assert.equal(restored.find((skill) => skill.id === 'design-timetable')?.registryStatus, 'published', '重新加载状态在重启后保持')
    assert.equal(restored.find((skill) => skill.id === 'design-timetable')?.currentPublishedVersionId, 'design-timetable@1.1.0')
    assert.equal(restored.find((skill) => skill.id === 'registry-test')?.displayName, '服务端新名称')
    assert.equal(restored.some((skill) => skill.id === 'registry-delete-draft'), false, '已删除草稿不能因重启恢复')
    assert.equal(restored.some((skill) => skill.id === 'guizang-social-card-skill'), false, '已删除内置 Skill 不能被自动播种恢复')
    assert.equal((await request(origin, `/api/jobs/${originalJob.id}`, { cookie: memberCookie })).status, 200)
    assert.equal((await request(origin, `/api/artifacts/${artifactId}`, { cookie: memberCookie })).status, 200)
  } finally {
    if (application.server.listening) await application.close()
    rmSync(directory, { recursive: true, force: true })
  }
})


test('S4 服务端源码适配、人工审核和发布边界', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-s4-registry-'))
  const config = loadAppConfig({ APP_MODE: 'team', ATELIER_DATA_DIR: directory }, directory)
  let application = createApplication(config, { workerAdapters: [] })
  let origin = await listen(application)
  try {
    assert.equal((await request(origin, '/api/skills/import-github', { method: 'POST', body: {} })).status, 401)
    const setup = await request(origin, '/api/auth/setup', { method: 'POST', body: { username: 'linran', displayName: '林然', password: 'atelier-pass' } })
    const ownerCookie = cookie(setup)
    await request(origin, '/api/members', { method: 'POST', cookie: ownerCookie, body: { username: 'member', displayName: '成员', password: 'member-pass', accessRole: 'member' } })
    const memberCookie = cookie(await request(origin, '/api/auth/login', { method: 'POST', body: { username: 'member', password: 'member-pass' } }))
    assert.equal((await request(origin, '/api/skills/import-github', { method: 'POST', cookie: memberCookie, body: {} })).status, 403)

    const skillContent = '---\nname: ignored-client-name\ndescription: S4 source import\n---\n\nGenerate a text deliverable.'
    const packageContent = JSON.stringify({ name: 's4-source-package', license: 'Apache-2.0' })
    const source = {
      kind: 'github',
      label: 'example/s4-source',
      repositoryUrl: 'https://github.com/example/s4-source',
      branch: 'main',
      commit: 'abc123def456',
      license: 'Apache-2.0',
      files: [
        { path: 'SKILL.md', content: skillContent, size: skillContent.length },
        { path: 'package.json', content: packageContent, size: packageContent.length },
      ],
    }
    const forged = manifest('s4-source-import')
    forged.source = { ...forged.source!, label: 'forged/source', license: 'MIT' }
    const createdResponse = await request(origin, '/api/skills', { method: 'POST', cookie: ownerCookie, body: { manifest: forged, source } })
    assert.equal(createdResponse.status, 201)
    const created = await createdResponse.json() as SkillSummary
    const version = created.latestVersion
    assert.equal(version.reviewStatus, 'pending')
    assert.equal(version.adaptationReport?.status, 'passed')
    assert.equal(version.adaptationReport?.sourceFingerprint?.length, 64)
    assert.equal(version.manifest.extensions?.execution, undefined, '导入时丢弃浏览器伪造的执行声明')
    assert.equal(version.manifest.source?.label, 'example/s4-source')
    assert.equal(version.manifest.source?.commit, 'abc123def456')
    assert.equal(version.manifest.source?.license, 'Apache-2.0')
    assert.equal(created.adapterStatus, 'missing')

    const unsafeSource = { ...source, files: [{ path: '../escape.md', content: 'unsafe', size: 6 }] }
    const unsafeManifest = manifest('s4-unsafe-source')
    assert.equal((await request(origin, '/api/skills', { method: 'POST', cookie: ownerCookie, body: { manifest: unsafeManifest, source: unsafeSource } })).status, 400)
    assert.equal((await request(origin, '/api/skills/s4-source-import/publish', { method: 'POST', cookie: ownerCookie, body: { versionId: version.id } })).status, 409)
    assert.equal((await request(origin, `/api/skills/s4-source-import/versions/${version.id}/review`, { method: 'POST', cookie: ownerCookie, body: { decision: 'changes_requested', note: '' } })).status, 400)
    assert.equal((await request(origin, `/api/skills/s4-source-import/versions/${version.id}/review`, { method: 'POST', cookie: memberCookie, body: { decision: 'approved' } })).status, 403)

    const returned = await request(origin, `/api/skills/s4-source-import/versions/${version.id}/review`, { method: 'POST', cookie: ownerCookie, body: { decision: 'changes_requested', note: '需要补充真实 Worker 输入输出说明。' } })
    assert.equal(returned.status, 200)
    assert.equal((await returned.json() as SkillSummary).latestVersion.reviewStatus, 'changes_requested')
    assert.equal((await request(origin, '/api/skills/s4-source-import/publish', { method: 'POST', cookie: ownerCookie, body: { versionId: version.id } })).status, 409)

    const approved = await request(origin, `/api/skills/s4-source-import/versions/${version.id}/review`, { method: 'POST', cookie: ownerCookie, body: { decision: 'approved', note: '结构草案审核通过；不代表真实执行验收。' } })
    assert.equal(approved.status, 200)
    assert.equal((await request(origin, '/api/skills/s4-source-import/publish', { method: 'POST', cookie: ownerCookie, body: { versionId: version.id } })).status, 200)
    const seed = new AppDatabase(config.databasePath)
    try {
      assert.throws(() => seed.connection.prepare('UPDATE skill_versions SET review_note = ? WHERE id = ?').run('tamper', version.id), /immutable/)
    } finally { seed.close() }

    await application.close()
    application = createApplication(config, { workerAdapters: [] })
    origin = await listen(application)
    const restored = await (await request(origin, '/api/skills', { cookie: ownerCookie })).json() as SkillSummary[]
    const restoredVersion = restored.find((skill) => skill.id === 's4-source-import')?.latestVersion
    assert.equal(restoredVersion?.reviewStatus, 'approved')
    assert.equal(restoredVersion?.reviewNote, '结构草案审核通过；不代表真实执行验收。')
    assert.equal(restoredVersion?.adaptationReport?.sourceFingerprint, version.adaptationReport?.sourceFingerprint)
    assert.equal(restored.find((skill) => skill.id === 's4-source-import')?.adapterStatus, 'missing')
  } finally {
    if (application.server.listening) await application.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('P2 Manifest 拒绝小数 AI 点额度', () => {
  const value = manifest('p2-fraction-quota')
  value.resources.estimated_quota = 0.5
  assert.throws(() => parseSkillManifest(value), /AI 点额度/)
})

test('P2 Manifest 拒绝非整数工作流进度', () => {
  const value = manifest('p2-fraction-progress')
  value.workflow[0].progress = 99.5
  assert.throws(() => parseSkillManifest(value), /工作流进度/)
})

test('P2 Manifest 拒绝未知执行 runtime', () => {
  const value = manifest('p2-invalid-runtime')
  value.extensions!.execution!.runtime = 'ruby' as 'node'
  assert.throws(() => parseSkillManifest(value), /runtime/)
})

test('P2 Registry 与 Worker 使用一致的 Adapter runtime 判定', () => {
  const value = JSON.parse(readFileSync(new URL('../../src/registry/manifests/design-timetable.json', import.meta.url), 'utf8')) as SkillManifest
  value.extensions!.execution!.runtime = 'python'
  assert.equal(findServerExecutionRoute(value), null)
})

test('P2 已卸载 Skill 不能通过重新发布版本绕过受控恢复', () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-p2-registry-'))
  const database = new AppDatabase(join(directory, 'registry.sqlite'))
  try {
    const service = new SkillRegistryService(database)
    const admin = { id: 'admin', accessRole: 'admin' } as Member
    service.disable(admin, 'design-timetable')
    assert.throws(() => service.publish(admin, 'design-timetable', 'design-timetable@1.0.0'), /卸载|重新加载/)
    assert.equal(service.get(admin, 'design-timetable').registryStatus, 'disabled')
  } finally {
    database.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
