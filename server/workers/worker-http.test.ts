import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { strFromU8, unzipSync } from 'fflate'
import type { Artifact } from '../../src/features/artifacts/types.ts'
import type { Job } from '../../src/features/jobs/types.ts'
import type { Member } from '../../src/features/members/types.ts'
import type { Project } from '../../src/features/projects/types.ts'
import type { SkillManifest } from '../../src/registry/types.ts'
import { createApplication, type AtelierApplication } from '../app.ts'
import { loadAppConfig } from '../config.ts'
import type { WorkspaceSnapshot } from '../workspace/service.ts'
import { DESIGN_TIMETABLE_QUEUE_KEY } from './design-timetable-adapter.ts'

const manifest = JSON.parse(readFileSync(new URL('../../src/registry/manifests/design-timetable.json', import.meta.url), 'utf8')) as SkillManifest

interface RequestOptions {
  method?: string
  cookie?: string
  body?: unknown
}

async function request(origin: string, pathname: string, options: RequestOptions = {}) {
  return fetch(`${origin}${pathname}`, {
    method: options.method ?? 'GET',
    headers: { ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(options.cookie ? { Cookie: options.cookie } : {}) },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
}

function cookieFrom(response: Response) {
  const value = response.headers.get('set-cookie')
  assert.ok(value)
  return value.split(';')[0]
}

async function login(origin: string, username: string, password: string) {
  const response = await request(origin, '/api/auth/login', { method: 'POST', body: { username, password } })
  assert.equal(response.status, 200)
  return cookieFrom(response)
}

async function listen(application: AtelierApplication) {
  await new Promise<void>((resolve) => application.server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(application.server.address() as AddressInfo).port}`
}

async function waitForCompletion(origin: string, jobId: string, cookie: string) {
  for (let count = 0; count < 100; count += 1) {
    const response = await request(origin, `/api/jobs/${jobId}`, { cookie })
    assert.equal(response.status, 200)
    const job = await response.json() as Job
    if (job.status === 'completed') return job
    if (job.status === 'failed') assert.fail(`Worker 执行失败：${job.currentStep}`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.fail('等待真实 Worker 完成超时')
}

test('真实排期 Worker 完成队列、Excel 入库、额度、下载权限与重启恢复', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-worker-http-'))
  const config = loadAppConfig({ APP_MODE: 'team', ATELIER_DATA_DIR: directory }, directory)
  let application = createApplication(config)
  let origin = await listen(application)
  try {
    const setup = await request(origin, '/api/auth/setup', { method: 'POST', body: { username: 'linran', displayName: '林然', password: 'atelier-pass' } })
    assert.equal(setup.status, 201)
    const ownerCookie = cookieFrom(setup)
    const createMember = async (username: string, displayName: string) => {
      const response = await request(origin, '/api/members', {
        method: 'POST', cookie: ownerCookie,
        body: { username, displayName, password: `${username}-pass`, accessRole: 'member', jobTitle: '设计师' },
      })
      assert.equal(response.status, 201)
      return await response.json() as Member
    }
    const chen = await createMember('chenmo', '陈墨')
    const xu = await createMember('xuchuan', '许川')
    const chenCookie = await login(origin, 'chenmo', 'chenmo-pass')
    const xuCookie = await login(origin, 'xuchuan', 'xuchuan-pass')
    assert.equal((await request(origin, '/api/jobs/bootstrap', {
      method: 'POST', cookie: ownerCookie, body: { jobs: [], providers: [], integrations: [] },
    })).status, 200)
    const projectResponse = await request(origin, '/api/projects', {
      method: 'POST', cookie: ownerCookie,
      body: { name: '真实 Worker 验证项目', description: '验证端到端排期执行', memberIds: [chen.id] },
    })
    assert.equal(projectResponse.status, 201)
    const project = await projectResponse.json() as Project
    const createdResponse = await request(origin, '/api/jobs', {
      method: 'POST', cookie: chenCookie,
      body: {
        skillVersionId: `${manifest.name}@${manifest.version}`, manifest,
        input: { project: '伪造项目名', start_date: '2026-01-05', duration: 20 },
        projectId: project.id, owner: { id: xu.id, name: xu.name },
        queueKey: 'forged-route', queueProviderName: '伪造路由', idempotencyKey: 'real-worker-http-test',
      },
    })
    assert.equal(createdResponse.status, 201)
    const created = await createdResponse.json() as Job
    assert.equal(created.ownerId, chen.id)
    assert.equal(created.project, project.name)
    assert.equal(created.queueKey, DESIGN_TIMETABLE_QUEUE_KEY)
    const completed = await waitForCompletion(origin, created.id, chenCookie)
    assert.equal(completed.progress, 100)
    assert.equal(completed.cost, 1)
    assert.equal(completed.currentStepIndex, 3)

    const workspaceResponse = await request(origin, '/api/workspace', { cookie: chenCookie })
    assert.equal(workspaceResponse.status, 200)
    const workspace = await workspaceResponse.json() as WorkspaceSnapshot
    const artifact = workspace.artifacts.find((item) => item.jobId === created.id)
    assert.ok(artifact, '成果库必须包含真实排期成果')
    assert.equal(artifact.file.storage, 'local')
    assert.match(artifact.file.fileName, /\.xlsx$/)
    assert.ok(artifact.file.size > 1000)
    assert.equal(workspace.members.find((member) => member.id === chen.id)?.used, 1)
    assert.equal(workspace.members.find((member) => member.id === xu.id)?.used ?? 0, 0)
    const artifactResponse = await request(origin, `/api/artifacts/${artifact.id}`, { cookie: xuCookie })
    assert.equal(artifactResponse.status, 404)

    const downloadPath = `/api/storage/files/${artifact.file.id}/content`
    assert.equal((await request(origin, downloadPath, { cookie: xuCookie })).status, 404)
    const downloaded = await request(origin, downloadPath, { cookie: chenCookie })
    assert.equal(downloaded.status, 200)
    const content = new Uint8Array(await downloaded.arrayBuffer())
    assert.equal(content.byteLength, artifact.file.size)
    const files = unzipSync(content)
    assert.match(strFromU8(files['xl/workbook.xml']), /排期总览/)
    assert.match(strFromU8(files['xl/sharedStrings.xml']), /真实 Worker 验证项目/)

    await application.close()
    application = createApplication(config)
    origin = await listen(application)
    const restored = await request(origin, downloadPath, { cookie: chenCookie })
    assert.equal(restored.status, 200)
    assert.equal((await restored.arrayBuffer()).byteLength, artifact.file.size)
    const restoredWorkspace = await (await request(origin, '/api/workspace', { cookie: chenCookie })).json() as WorkspaceSnapshot
    const restoredArtifact = restoredWorkspace.artifacts.find((item: Artifact) => item.id === artifact.id)
    assert.equal(restoredArtifact?.file.storage, 'local')
    assert.equal(restoredWorkspace.members.find((member) => member.id === chen.id)?.used, 1)
  } finally {
    if (application.server.listening) await application.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
