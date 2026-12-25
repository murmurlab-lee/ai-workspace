import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { ApiIntegration, ApiProvider } from '../src/features/integrations/types.ts'
import type { Job } from '../src/features/jobs/types.ts'
import type { Member } from '../src/features/members/types.ts'
import type { Project } from '../src/features/projects/types.ts'
import type { FileRef, UploadSession } from '../src/storage/types.ts'
import { createApplication, type AtelierApplication } from './app.ts'
import { loadAppConfig } from './config.ts'

interface RequestOptions {
  method?: string
  cookie?: string
  body?: unknown
  rawBody?: string | Uint8Array
  contentType?: string
}

async function request(origin: string, pathname: string, options: RequestOptions = {}) {
  return fetch(`${origin}${pathname}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body === undefined && options.rawBody === undefined ? {} : { 'Content-Type': options.contentType ?? 'application/json' }),
      ...(options.cookie ? { Cookie: options.cookie } : {}),
    },
    body: options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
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

test('Team Provider 密钥、Skill 路由与本地文件权限通过真实 HTTP 验证并可跨重启恢复', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-p2-http-'))
  const config = loadAppConfig({ APP_MODE: 'team', ATELIER_DATA_DIR: directory, ATELIER_ALLOW_PRIVATE_NETWORK: 'true' }, directory)
  const secret = 'phase-two-super-secret-key'
  let authorization = ''
  const healthServer = createServer((request, response) => {
    authorization = request.headers.authorization ?? ''
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end('{}')
  })
  await new Promise<void>((resolve) => healthServer.listen(0, '127.0.0.1', resolve))
  const healthUrl = `http://127.0.0.1:${(healthServer.address() as AddressInfo).port}/health`
  let application = createApplication(config)
  let origin = await listen(application)
  try {
    const setup = await request(origin, '/api/auth/setup', {
      method: 'POST',
      body: { username: 'linran', displayName: '林然', password: 'atelier-pass' },
    })
    assert.equal(setup.status, 201)
    const ownerCookie = cookieFrom(setup)

    const createMember = async (username: string, displayName: string) => {
      const response = await request(origin, '/api/members', {
        method: 'POST', cookie: ownerCookie,
        body: { username, displayName, jobTitle: '设计师', password: `${username}-pass`, accessRole: 'member' },
      })
      assert.equal(response.status, 201)
      return await response.json() as Member
    }
    const chen = await createMember('chenmo', '陈墨')
    const xu = await createMember('xuchuan', '许川')
    const chenCookie = await login(origin, 'chenmo', 'chenmo-pass')
    const xuCookie = await login(origin, 'xuchuan', 'xuchuan-pass')

    assert.equal((await request(origin, '/api/integrations')).status, 401)
    assert.equal((await request(origin, '/api/integrations', { cookie: chenCookie })).status, 403)
    const legacyCheck = await request(origin, '/api/integrations/test', {
      method: 'POST', body: { healthUrl: healthUrl, credentialEnv: 'ATELIER_TEST_API_KEY' },
    })
    assert.equal(legacyCheck.status, 401)
    const authenticatedLegacyCheck = await request(origin, '/api/integrations/test', {
      method: 'POST', cookie: ownerCookie, body: { healthUrl: healthUrl, credentialEnv: 'ATELIER_TEST_API_KEY' },
    })
    assert.equal(authenticatedLegacyCheck.status, 403)
    assert.equal(authorization, '')
    const empty = await request(origin, '/api/integrations', { cookie: ownerCookie })
    assert.equal(empty.status, 200)
    assert.deepEqual(await empty.json(), { providers: [], integrations: [], routes: [] })

    const providerInput = {
      name: 'Kimi Team', service: '模型网关', model: 'kimi-test', healthUrl,
      endpoint: '/api/providers/kimi-team', credentialEnv: '', apiKey: secret,
      maxConcurrent: 2, requestsPerMinute: 60, description: 'P2 HTTP 测试',
    }
    const createdResponse = await request(origin, '/api/integrations/providers', { method: 'POST', cookie: ownerCookie, body: providerInput })
    assert.equal(createdResponse.status, 201)
    const createdText = await createdResponse.text()
    assert.doesNotMatch(createdText, new RegExp(`${secret}|credential_ciphertext|apiKey`))
    const provider = JSON.parse(createdText) as ApiProvider
    assert.equal(provider.credentialConfigured, true)
    assert.equal((await request(origin, '/api/integrations/providers', { method: 'POST', cookie: chenCookie, body: providerInput })).status, 403)

    const boundResponse = await request(origin, `/api/integrations/skills/${encodeURIComponent('design-timetable')}`, {
      method: 'PUT', cookie: ownerCookie,
      body: { providerId: provider.id, fallbackSkillName: '设计项目排期表', capability: '排期生成' },
    })
    assert.equal(boundResponse.status, 200)
    assert.equal((await request(origin, `/api/integrations/skills/${encodeURIComponent('design-timetable')}`, {
      method: 'PUT', cookie: chenCookie, body: { providerId: null, fallbackSkillName: '设计项目排期表' },
    })).status, 403)

    const checkedResponse = await request(origin, `/api/integrations/providers/${provider.id}/test`, { method: 'POST', cookie: ownerCookie, body: {} })
    assert.equal(checkedResponse.status, 200)
    assert.equal((await checkedResponse.json() as { connected: boolean }).connected, true)
    assert.equal(authorization, `Bearer ${secret}`)
    assert.equal((await request(origin, `/api/integrations/providers/${provider.id}/test`, { method: 'POST', cookie: chenCookie, body: {} })).status, 403)
    const listedResponse = await request(origin, '/api/integrations', { cookie: ownerCookie })
    const listedText = await listedResponse.text()
    assert.doesNotMatch(listedText, new RegExp(`${secret}|credential_ciphertext|apiKey`))
    const listed = JSON.parse(listedText) as { providers: ApiProvider[]; integrations: ApiIntegration[] }
    assert.equal(listed.providers[0].status, 'connected')
    assert.equal(listed.integrations[0].providerId, provider.id)
    assert.doesNotMatch(readFileSync(config.databasePath).toString('utf8'), new RegExp(secret))

    assert.equal((await request(origin, '/api/jobs/bootstrap', {
      method: 'POST', cookie: ownerCookie, body: { jobs: [], providers: [], integrations: [] },
    })).status, 200)
    const createProject = async (name: string, memberIds: string[]) => {
      const response = await request(origin, '/api/projects', { method: 'POST', cookie: ownerCookie, body: { name, description: '', memberIds } })
      assert.equal(response.status, 201)
      return await response.json() as Project
    }
    const authorized = await createProject('授权项目', [chen.id])
    const privateProject = await createProject('其他项目', [xu.id])

    const manifest = {
      name: 'design-timetable', version: '1.0.0', display_name: '设计项目排期表',
      job_title_template: '路由测试任务', input_schema: { properties: { prompt: { title: '任务说明', type: 'string' } } },
      workflow: [], outputs: [], resources: { estimated_quota: 1 },
    } as unknown as Job['manifestSnapshot']
    const jobResponse = await request(origin, '/api/jobs', {
      method: 'POST', cookie: chenCookie,
      body: {
        skillVersionId: 'design-timetable@1.0.0', input: { start_date: '2026-01-05', duration: 20 }, projectId: authorized.id,
        owner: { id: xu.id, name: xu.name }, queueKey: 'forged-provider', queueProviderName: '伪造路由',
        manifest, idempotencyKey: 'phase-two-route-test',
      },
    })
    assert.equal(jobResponse.status, 201)
    const job = await jobResponse.json() as Job
    assert.equal(job.queueKey, 'worker:design-timetable')
    assert.equal(job.queueProviderName, '服务端排期 Worker')
    assert.ok(job.manifestSnapshot.workflow.length > 0, '服务端必须替换浏览器伪造的空工作流')

    const content = Buffer.from('本地文件内容：phase two', 'utf8')
    const prepareResponse = await request(origin, '/api/storage/uploads', {
      method: 'POST', cookie: chenCookie,
      body: { projectId: authorized.id, fileName: '../设计说明.txt', mimeType: 'text/plain', size: content.byteLength },
    })
    assert.equal(prepareResponse.status, 201)
    const session = await prepareResponse.json() as UploadSession
    assert.equal(session.mode, 'local-upload')
    assert.equal(session.fileRef.fileName, '设计说明.txt')
    assert.equal((await request(origin, `/api/storage/uploads/${session.uploadId}/content`, {
      method: 'PUT', rawBody: content, contentType: 'text/plain',
    })).status, 401)
    assert.equal((await request(origin, `/api/storage/uploads/${session.uploadId}/content`, {
      method: 'PUT', cookie: xuCookie, rawBody: content, contentType: 'text/plain',
    })).status, 404)
    assert.equal((await request(origin, `/api/storage/uploads/${session.uploadId}/complete`, {
      method: 'POST', cookie: chenCookie, body: {},
    })).status, 409)
    assert.equal((await request(origin, '/api/storage/uploads', {
      method: 'POST', cookie: chenCookie,
      body: { projectId: privateProject.id, fileName: '越权.txt', mimeType: 'text/plain', size: 1 },
    })).status, 404)
    const uploadResponse = await request(origin, `/api/storage/uploads/${session.uploadId}/content`, {
      method: 'PUT', cookie: chenCookie, rawBody: content, contentType: 'text/plain',
    })
    assert.equal(uploadResponse.status, 200)
    const completeResponse = await request(origin, `/api/storage/uploads/${session.uploadId}/complete`, { method: 'POST', cookie: chenCookie, body: {} })
    assert.equal(completeResponse.status, 200)
    const file = await completeResponse.json() as FileRef
    assert.equal(file.storage, 'local')
    assert.equal((await request(origin, `/api/storage/files/${file.id}/content`, { cookie: xuCookie })).status, 404)
    const downloaded = await request(origin, `/api/storage/files/${file.id}/content`, { cookie: chenCookie })
    assert.equal(downloaded.status, 200)
    assert.equal(await downloaded.text(), content.toString('utf8'))

    await application.close()
    application = createApplication(config)
    origin = await listen(application)
    const restoredResponse = await request(origin, '/api/integrations', { cookie: ownerCookie })
    const restoredText = await restoredResponse.text()
    assert.doesNotMatch(restoredText, new RegExp(`${secret}|credential_ciphertext|apiKey`))
    const restored = JSON.parse(restoredText) as { providers: ApiProvider[]; integrations: ApiIntegration[] }
    assert.equal(restored.providers[0].status, 'connected')
    assert.equal(restored.integrations[0].skillId, 'design-timetable')
    const restoredDownload = await request(origin, `/api/storage/files/${file.id}/content`, { cookie: chenCookie })
    assert.equal(restoredDownload.status, 200)
    assert.equal(await restoredDownload.text(), content.toString('utf8'))
    assert.equal((await request(origin, `/api/storage/files/${file.id}/content`, { cookie: xuCookie })).status, 404)
  } finally {
    if (application.server.listening) await application.close()
    await new Promise<void>((resolve, reject) => healthServer.close((error) => { if (error) reject(error); else resolve() }))
    rmSync(directory, { recursive: true, force: true })
  }
})
