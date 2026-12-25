import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { Artifact } from '../src/features/artifacts/types.ts'
import type { Job } from '../src/features/jobs/types.ts'
import type { Member } from '../src/features/members/types.ts'
import type { Project } from '../src/features/projects/types.ts'
import { createApplication, type AtelierApplication } from './app.ts'
import { AuthService } from './auth/service.ts'
import { loadAppConfig } from './config.ts'
import { AppDatabase } from './db/index.ts'
import { WorkspaceService } from './workspace/service.ts'

interface RequestOptions {
  method?: string
  cookie?: string
  body?: unknown
}

async function request(origin: string, pathname: string, options: RequestOptions = {}) {
  return fetch(`${origin}${pathname}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(options.cookie ? { Cookie: options.cookie } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
}

function cookieFrom(response: Response) {
  const value = response.headers.get('set-cookie')
  assert.ok(value, '登录响应必须设置会话 Cookie')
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

test('Team HTTP 接口执行角色、项目归属和成果权限，并在重启后保留数据', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-p1-http-'))
  const config = loadAppConfig({ APP_MODE: 'team', ATELIER_DATA_DIR: directory }, directory)
  let application = createApplication(config, { workerAdapters: [] })
  let origin = await listen(application)
  try {
    const setup = await request(origin, '/api/auth/setup', {
      method: 'POST',
      body: { username: 'linran', displayName: '林然', jobTitle: '设计总监', password: 'atelier-pass' },
    })
    assert.equal(setup.status, 201)
    const ownerCookie = cookieFrom(setup)

    const createMember = async (username: string, displayName: string, accessRole: 'admin' | 'member') => {
      const response = await request(origin, '/api/members', {
        method: 'POST', cookie: ownerCookie,
        body: { username, displayName, jobTitle: '设计师', password: `${username}-pass`, accessRole },
      })
      assert.equal(response.status, 201)
      return await response.json() as Member
    }
    const chen = await createMember('chenmo', '陈墨', 'member')
    const xu = await createMember('xuchuan', '许川', 'member')
    const zhou = await createMember('zhouyu', '周屿', 'admin')
    const chenCookie = await login(origin, 'chenmo', 'chenmo-pass')
    const xuCookie = await login(origin, 'xuchuan', 'xuchuan-pass')
    const zhouCookie = await login(origin, 'zhouyu', 'zhouyu-pass')

    assert.equal((await request(origin, '/api/jobs/bootstrap', {
      method: 'POST', cookie: ownerCookie, body: { jobs: [], providers: [], integrations: [] },
    })).status, 200)
    assert.equal((await request(origin, '/api/projects', {
      method: 'POST', cookie: chenCookie, body: { name: '越权项目', description: '', memberIds: [] },
    })).status, 403)
    assert.equal((await request(origin, '/api/usage/team', {
      method: 'PUT', cookie: chenCookie, body: { totalLimit: 600, tokensPerPoint: 10000 },
    })).status, 403)
    assert.equal((await request(origin, '/api/queue/lease-next', {
      method: 'POST', cookie: chenCookie, body: { queueKey: 'local', workerId: 'unauthorized-worker' },
    })).status, 403)
    assert.equal((await request(origin, `/api/members/${chen.id}/role`, {
      method: 'PATCH', cookie: zhouCookie, body: { accessRole: 'admin' },
    })).status, 403)
    assert.equal((await request(origin, `/api/members/${zhou.id}/role`, {
      method: 'PATCH', cookie: ownerCookie, body: { accessRole: 'member' },
    })).status, 200)
    assert.equal((await request(origin, `/api/members/${zhou.id}/role`, {
      method: 'PATCH', cookie: ownerCookie, body: { accessRole: 'admin' },
    })).status, 200)

    const createProject = async (name: string, memberIds: string[]) => {
      const response = await request(origin, '/api/projects', { method: 'POST', cookie: ownerCookie, body: { name, description: '', memberIds } })
      assert.equal(response.status, 201)
      return await response.json() as Project
    }
    const authorized = await createProject('授权项目', [chen.id])
    const privateProject = await createProject('其他项目', [xu.id])
    const chenWorkspace = await request(origin, '/api/workspace', { cookie: chenCookie })
    assert.equal(chenWorkspace.status, 200)
    const chenSnapshot = await chenWorkspace.json() as { projects: Project[]; members: Member[] }
    assert.deepEqual(chenSnapshot.projects.map((project) => project.id), [authorized.id])
    assert.equal(chenSnapshot.members.some((member) => member.id === xu.id), false)

    const manifest = JSON.parse(readFileSync(new URL('../src/registry/manifests/design-timetable.json', import.meta.url), 'utf8')) as Job['manifestSnapshot']
    const jobInput = (projectId: string, idempotencyKey: string) => ({
      skillVersionId: `${manifest.name}@${manifest.version}`,
      input: { start_date: '2026-01-05', duration: 20, project: '浏览器伪造项目名' },
      projectId,
      owner: { id: xu.id, name: xu.name },
      manifest: { ...manifest, workflow: [], resources: { estimated_quota: 999 } },
      idempotencyKey,
    })
    const chenJobResponse = await request(origin, '/api/jobs', { method: 'POST', cookie: chenCookie, body: jobInput(authorized.id, 'chen-job') })
    assert.equal(chenJobResponse.status, 201)
    const chenJob = await chenJobResponse.json() as Job
    assert.equal(chenJob.ownerId, chen.id)
    assert.equal(chenJob.owner, chen.name)
    assert.equal(chenJob.project, authorized.name)
    assert.equal(chenJob.inputSnapshot.project, authorized.name)
    assert.equal(chenJob.manifestSnapshot.name, manifest.name, '必须忽略浏览器伪造的 manifest')
    assert.ok(chenJob.manifestSnapshot.workflow.length > 0)
    assert.equal(chenJob.manifestSnapshot.resources.estimated_quota, manifest.resources.estimated_quota)
    assert.equal((await request(origin, `/api/jobs/${chenJob.id}`, {
      method: 'PATCH', cookie: chenCookie, body: { project: '成员伪造项目名' },
    })).status, 403, '普通成员不能修改项目展示字段')
    assert.equal((await (await request(origin, `/api/jobs/${chenJob.id}`, { cookie: chenCookie })).json() as Job).project, authorized.name)
    const unknownVersion = await request(origin, '/api/jobs', {
      method: 'POST', cookie: chenCookie,
      body: { ...jobInput(authorized.id, 'unknown-version'), skillVersionId: 'not-registered@9.9.9' },
    })
    assert.equal(unknownVersion.status, 404)
    assert.equal((await request(origin, '/api/jobs', {
      method: 'POST', cookie: chenCookie, body: jobInput(privateProject.id, 'cross-project-job'),
    })).status, 404)

    const crossActorResponse = await request(origin, '/api/jobs', {
      method: 'POST', cookie: xuCookie, body: jobInput(privateProject.id, 'chen-job'),
    })
    assert.equal(crossActorResponse.status, 201)
    const crossActorJob = await crossActorResponse.json() as Job
    assert.notEqual(crossActorJob.id, chenJob.id, '同一幂等键不能被不同成员共享')
    assert.equal(crossActorJob.ownerId, xu.id)
    assert.equal((await request(origin, '/api/jobs', {
      method: 'POST', cookie: chenCookie, body: jobInput(authorized.id, '   '),
    })).status, 400, '空白幂等键必须拒绝')

    const otherJobResponse = await request(origin, '/api/jobs', { method: 'POST', cookie: ownerCookie, body: jobInput(privateProject.id, 'other-job') })
    assert.equal(otherJobResponse.status, 201)
    const otherJob = await otherJobResponse.json() as Job
    assert.equal((await request(origin, `/api/jobs/${otherJob.id}`, { cookie: chenCookie })).status, 404)
    assert.equal((await request(origin, `/api/jobs/${chenJob.id}`, { cookie: xuCookie })).status, 404)
    const visibleJobsResponse = await request(origin, '/api/jobs', { cookie: chenCookie })
    const visibleJobs = await visibleJobsResponse.json() as { jobs: Job[] }
    assert.deepEqual(visibleJobs.jobs.map((job) => job.id), [chenJob.id])

    const seedDatabase = new AppDatabase(config.databasePath)
    try {
      const seedAuth = new AuthService(seedDatabase)
      const seedWorkspace = new WorkspaceService(seedDatabase, seedAuth)
      const completed: Job = {
        ...chenJob,
        id: 'job-p1-http-artifact',
        ownerId: chen.id,
        owner: chen.name,
        projectId: authorized.id,
        project: authorized.name,
        status: 'completed',
        progress: 100,
        cost: 8,
        attempt: 0,
      }
      seedWorkspace.registerCompletion(completed)
    } finally {
      seedDatabase.close()
    }
    const artifactWorkspace = await request(origin, '/api/workspace', { cookie: chenCookie })
    const artifactSnapshot = await artifactWorkspace.json() as { artifacts: Artifact[]; currentMember: Member }
    assert.equal(artifactSnapshot.artifacts.length, 1)
    assert.equal(artifactSnapshot.currentMember.used, 8)
    const artifact = artifactSnapshot.artifacts[0]
    assert.equal((await request(origin, `/api/artifacts/${artifact.id}`, { cookie: xuCookie })).status, 404)
    assert.equal((await request(origin, `/api/artifacts/${artifact.id}`, { cookie: chenCookie })).status, 200)

    assert.equal((await request(origin, `/api/projects/${authorized.id}/members`, {
      method: 'PUT', cookie: ownerCookie, body: { memberIds: [] },
    })).status, 200)
    assert.equal((await request(origin, '/api/jobs', {
      method: 'POST', cookie: chenCookie, body: jobInput(authorized.id, 'chen-job'),
    })).status, 404, '撤权后即使命中幂等缓存也必须重新拒绝')
    assert.equal((await request(origin, `/api/projects/${authorized.id}/members`, {
      method: 'PUT', cookie: ownerCookie, body: { memberIds: [chen.id] },
    })).status, 200)

    await application.close()
    application = createApplication(config, { workerAdapters: [] })
    origin = await listen(application)
    const restoredStatus = await request(origin, '/api/auth/status', { cookie: chenCookie })
    assert.equal(restoredStatus.status, 200)
    assert.equal((await restoredStatus.json() as { authenticated: boolean }).authenticated, true)
    const restoredWorkspace = await request(origin, '/api/workspace', { cookie: chenCookie })
    const restored = await restoredWorkspace.json() as { projects: Project[]; artifacts: Artifact[]; currentMember: Member }
    assert.deepEqual(restored.projects.map((project) => project.id), [authorized.id])
    assert.equal(restored.artifacts.length, 1)
    assert.equal(restored.currentMember.used, 8)
  } finally {
    if (application.server.listening) await application.close()
    rmSync(directory, { recursive: true, force: true })
  }
})


test('Team HTTP 创建任务在额度预占耗尽时返回 409', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-p1-quota-http-'))
  // 空 Adapter 的 Worker 仍可能领取并使首个任务失败、释放预占；本测试只验证 HTTP 额度边界。
  const config = loadAppConfig({ APP_MODE: 'team', ATELIER_DATA_DIR: directory, ATELIER_EMBEDDED_WORKER: 'false' }, directory)
  const application = createApplication(config, { workerAdapters: [] })
  const origin = await listen(application)
  try {
    const setup = await request(origin, '/api/auth/setup', {
      method: 'POST', body: { username: 'linran', displayName: '林然', password: 'atelier-pass' },
    })
    const owner = (await setup.json() as { user: Member }).user
    const ownerCookie = cookieFrom(setup)
    assert.equal((await request(origin, '/api/jobs/bootstrap', {
      method: 'POST', cookie: ownerCookie, body: { jobs: [], providers: [], integrations: [] },
    })).status, 200)
    const manifest = JSON.parse(readFileSync(new URL('../src/registry/manifests/design-timetable.json', import.meta.url), 'utf8')) as Job['manifestSnapshot']
    assert.equal((await request(origin, `/api/members/${owner.id}/quota`, {
      method: 'PUT', cookie: ownerCookie, body: { limit: manifest.resources.estimated_quota },
    })).status, 200)
    const projectResponse = await request(origin, '/api/projects', {
      method: 'POST', cookie: ownerCookie, body: { name: '额度 HTTP 测试', description: '', memberIds: [] },
    })
    const project = await projectResponse.json() as Project
    const body = (key: string) => ({
      skillVersionId: `${manifest.name}@${manifest.version}`, projectId: project.id,
      input: { start_date: '2026-01-05', duration: 20 }, idempotencyKey: key,
    })
    assert.equal((await request(origin, '/api/jobs', { method: 'POST', cookie: ownerCookie, body: body('quota-http-first') })).status, 201)
    const rejected = await request(origin, '/api/jobs', { method: 'POST', cookie: ownerCookie, body: body('quota-http-second') })
    assert.equal(rejected.status, 409)
    assert.match((await rejected.json() as { error: string }).error, /额度不足/)
  } finally {
    if (application.server.listening) await application.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('P2 Team 旧管理员完成入口不能绕过必交成果，失败后租约仍有效', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-p2-legacy-complete-'))
  const config = loadAppConfig({ APP_MODE: 'team', ATELIER_DATA_DIR: directory }, directory)
  const application = createApplication(config, { workerAdapters: [] })
  const origin = await listen(application)
  try {
    const setup = await request(origin, '/api/auth/setup', {
      method: 'POST', body: { username: 'linran', displayName: '林然', password: 'atelier-pass' },
    })
    const ownerCookie = cookieFrom(setup)
    await request(origin, '/api/jobs/bootstrap', {
      method: 'POST', cookie: ownerCookie, body: { jobs: [], providers: [], integrations: [] },
    })
    const project = await (await request(origin, '/api/projects', {
      method: 'POST', cookie: ownerCookie, body: { name: '旧入口校验项目', description: '', memberIds: [] },
    })).json() as Project
    const created = await (await request(origin, '/api/jobs', {
      method: 'POST', cookie: ownerCookie,
      body: { skillVersionId: 'design-timetable@1.0.0', projectId: project.id, input: { start_date: '2026-01-05', duration: 20 }, idempotencyKey: 'legacy-complete-job' },
    })).json() as Job
    const leased = await (await request(origin, '/api/queue/lease-next', {
      method: 'POST', cookie: ownerCookie,
      body: { workerId: 'legacy-admin-worker', queueKeys: ['worker:design-timetable'], leaseMs: 60_000, requestId: 'legacy-complete-lease' },
    })).json() as { lease: { leaseId: string; workerId: string } }
    const completed = await request(origin, '/api/queue/complete', {
      method: 'POST', cookie: ownerCookie,
      body: { jobId: created.id, leaseId: leased.lease.leaseId, workerId: leased.lease.workerId, idempotencyKey: 'legacy-complete-without-artifacts' },
    })
    assert.equal(completed.status, 400)
    assert.match(await completed.text(), /Worker|成果|旧管理员/)
    assert.equal((await (await request(origin, `/api/jobs/${created.id}`, { cookie: ownerCookie })).json() as Job).status, 'running')
    assert.equal((await request(origin, '/api/queue/heartbeat', {
      method: 'POST', cookie: ownerCookie,
      body: { jobId: created.id, leaseId: leased.lease.leaseId, workerId: leased.lease.workerId, extendMs: 60_000 },
    })).status, 200)
  } finally {
    if (application.server.listening) await application.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
