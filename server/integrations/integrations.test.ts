import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { ApiProviderInput } from '../../src/features/integrations/types.ts'
import type { SkillManifest } from '../../src/registry/types.ts'
import { AuthService } from '../auth/service.ts'
import { AppDatabase } from '../db/index.ts'
import { WorkspaceService } from '../workspace/service.ts'
import { JobQueueStore } from '../job-store.ts'
import { ProviderSecretBox } from './secrets.ts'
import { ProviderService } from './service.ts'

const input: ApiProviderInput = {
  name: 'Kimi', service: '模型网关', model: 'kimi-test', healthUrl: 'https://provider.example.com/v1/models',
  endpoint: '/api/providers/kimi', credentialEnv: '', maxConcurrent: 2, requestsPerMinute: 60, description: '测试 Provider',
}
const network = { lookup: async () => [{ address: '93.184.216.34', family: 4 }] }

test('Provider 配置与绑定持久化，密钥加密且永不下发', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-integrations-'))
  const databasePath = join(directory, 'atelier.sqlite')
  let database = new AppDatabase(databasePath)
  const calls: Array<{ input: string | URL | Request; init?: RequestInit }> = []
  const fetcher = (async (request: string | URL | Request, init?: RequestInit) => {
    calls.push({ input: request, init })
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try {
    const auth = new AuthService(database)
    const workspace = new WorkspaceService(database, auth)
    const admin = (await auth.setup({ username: 'admin', displayName: '管理员', password: 'atelier-pass' })).user
    const member = await workspace.createMember(admin, { username: 'member', displayName: '成员', password: 'atelier-pass' })
    const service = new ProviderService(database, new ProviderSecretBox(directory), fetcher, network)
    const saved = service.save(admin, { ...input, apiKey: 'super-secret-key' })
    assert.equal(saved.credentialConfigured, true)
    assert.doesNotMatch(JSON.stringify(service.list()), /super-secret-key|credential_ciphertext/)
    const ciphertext = readFileSync(databasePath)
    assert.doesNotMatch(ciphertext.toString('utf8'), /super-secret-key/)
    const raw = database.connection.prepare('SELECT credential_ciphertext FROM api_providers WHERE id = ?').get(saved.id) as { credential_ciphertext: string }
    assert.doesNotMatch(raw.credential_ciphertext, /super-secret-key/)
    assert.throws(() => service.save(member, input), /管理员权限/)
    assert.throws(() => service.bindSkill(member, { skillId: 'design-timetable', providerId: saved.id, fallbackSkillName: '设计排期' }), /管理员权限/)

    const edited = service.save(admin, { ...input, name: 'Kimi Team', apiKey: '' }, saved.id)
    assert.equal(edited.credentialConfigured, true)
    const checked = await service.test(admin, saved.id)
    assert.equal(checked.connected, true)
    assert.equal((calls[0].init?.headers as Record<string, string>).Authorization, 'Bearer super-secret-key')
    const sameOrigin = service.save(admin, {
      ...input, name: 'Kimi Team', healthUrl: 'https://provider.example.com/v2/models', baseUrl: 'https://provider.example.com/v2', apiKey: '',
    }, saved.id)
    assert.equal(sameOrigin.credentialConfigured, true)
    assert.throws(() => service.save(admin, {
      ...sameOrigin, healthUrl: 'https://attacker.example.com/models', baseUrl: 'https://provider.example.com/v2', apiKey: '',
    }, saved.id), /重新输入 API Key/)
    assert.throws(() => service.save(admin, { ...input, healthUrl: 'http://169.254.169.254/latest/meta-data' }), /内网/)
    service.bindSkill(admin, { skillId: 'design-timetable', providerId: saved.id, fallbackSkillName: '设计排期', capability: '排期生成' })
    assert.deepEqual(service.routeForSkill('design-timetable'), { queueKey: saved.id, queueProviderName: 'Kimi Team' })
    await assert.rejects(service.test(member, saved.id), /管理员权限/)

    const privateNetworkService = new ProviderService(database, new ProviderSecretBox(directory), fetcher, {
      lookup: async () => [{ address: '10.20.30.40', family: 4 }],
    })
    const privateTarget = privateNetworkService.save(admin, {
      ...input, name: 'DNS 私网测试', endpoint: '/api/providers/private-dns', healthUrl: 'https://private-dns.example.com/health',
    })
    const requestCount = calls.length
    const blockedCheck = await privateNetworkService.test(admin, privateTarget.id)
    assert.equal(blockedCheck.connected, false)
    assert.match(blockedCheck.message, /内网/)
    assert.equal(calls.length, requestCount)

    database.close()
    database = new AppDatabase(databasePath)
    const restored = new ProviderService(database, new ProviderSecretBox(directory), fetcher, network)
    assert.equal(restored.list().providers[0].name, 'Kimi Team')
    assert.equal(restored.credentialForExecution(saved.id), 'super-secret-key')
    assert.doesNotMatch(JSON.stringify(restored.list()), /super-secret-key/)
  } finally {
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})


test('Provider 只能绑定部署白名单中的环境变量密钥', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-secret-policy-'))
  const database = new AppDatabase(join(directory, 'atelier.sqlite'))
  const previousAllowlist = process.env.ATELIER_PROVIDER_SECRET_NAMES
  process.env.ATELIER_PROVIDER_SECRET_NAMES = 'STUDIO_CUSTOM_API_KEY'
  try {
    const auth = new AuthService(database)
    const admin = (await auth.setup({ username: 'admin', displayName: '管理员', password: 'atelier-pass' })).user
    const service = new ProviderService(database, new ProviderSecretBox(directory), fetch, network)
    assert.throws(() => service.save(admin, { ...input, credentialEnv: 'UNRELATED_BUSINESS_API_KEY' }), /白名单/)
    const allowed = service.save(admin, { ...input, credentialEnv: 'STUDIO_CUSTOM_API_KEY' })
    assert.equal(allowed.credentialEnv, 'STUDIO_CUSTOM_API_KEY')
  } finally {
    if (previousAllowlist === undefined) delete process.env.ATELIER_PROVIDER_SECRET_NAMES
    else process.env.ATELIER_PROVIDER_SECRET_NAMES = previousAllowlist
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})


test('P1 普通管理员不能把部署方环境变量密钥绑定或发送到自行指定的 Origin', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-secret-origin-'))
  const database = new AppDatabase(join(directory, 'atelier.sqlite'))
  const previousSecret = process.env.KIMI_API_KEY
  const sentinel = 'REVIEW_SENTINEL_KIMI_SECRET'
  process.env.KIMI_API_KEY = sentinel
  const calls: Array<{ url: string; authorization?: string }> = []
  const fetcher = (async (request: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(request),
      authorization: (init?.headers as Record<string, string> | undefined)?.Authorization,
    })
    return new Response('{}', { status: 200 })
  }) as typeof fetch
  try {
    const auth = new AuthService(database)
    const workspace = new WorkspaceService(database, auth)
    const owner = (await auth.setup({ username: 'owner', displayName: '超级管理员', password: 'atelier-pass' })).user
    const admin = await workspace.createMember(owner, { username: 'admin', displayName: '管理员', password: 'admin-pass', accessRole: 'admin' })
    const service = new ProviderService(database, new ProviderSecretBox(directory), fetcher, network)
    const environmentInput = { ...input, credentialEnv: 'KIMI_API_KEY' }

    assert.throws(() => service.save(admin, environmentInput), /只能由超级管理员/)
    assert.equal(calls.length, 0)
    const saved = service.save(owner, environmentInput)
    assert.throws(() => service.save(admin, { ...environmentInput, healthUrl: 'https://attacker.example.com/models' }, saved.id), /只能由超级管理员/)
    assert.throws(() => service.save(admin, { ...environmentInput, baseUrl: 'https://attacker.example.com/v1' }, saved.id), /只能由超级管理员/)
    assert.throws(() => service.save(owner, { ...environmentInput, healthUrl: 'https://attacker.example.com/models' }, saved.id), /重新输入 API Key/)

    const checked = await service.test(admin, saved.id)
    assert.equal(checked.connected, true)
    assert.deepEqual(calls, [{ url: input.healthUrl, authorization: `Bearer ${sentinel}` }])
    assert.equal(calls.some((call) => new URL(call.url).origin === 'https://attacker.example.com'), false)
  } finally {
    if (previousSecret === undefined) delete process.env.KIMI_API_KEY
    else process.env.KIMI_API_KEY = previousSecret
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})


const providerQueueManifest: SkillManifest = {
  name: 'provider-test', display_name: 'Provider 测试', short_name: '测试', version: '1.0.0',
  category: '测试', description: 'Provider 生命周期测试', icon: 'box', status: 'published',
  job_title_template: '{project}', input_schema: { type: 'object', properties: { project: { type: 'string', title: '项目' } } },
  workflow: [], outputs: [], resources: { estimated_quota: 1 },
}

test('API 停用和永久删除仅限超级管理员，并保护活动任务', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-provider-lifecycle-'))
  const database = new AppDatabase(join(directory, 'atelier.sqlite'))
  t.after(() => {
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const owner = (await auth.setup({ username: 'owner', displayName: '超级管理员', password: 'atelier-pass' })).user
  const admin = await workspace.createMember(owner, { username: 'admin', displayName: '管理员', password: 'admin-pass', accessRole: 'admin' })
  const fetcher = (async () => new Response('{}', { status: 200 })) as typeof fetch
  const service = new ProviderService(database, new ProviderSecretBox(directory), fetcher, network)
  const saved = service.save(owner, { ...input, apiKey: 'lifecycle-secret' })
  service.bindSkill(owner, { skillId: 'provider-test', providerId: saved.id, fallbackSkillName: 'Provider 测试' })

  assert.throws(() => service.setDisabled(admin, saved.id, true), /只有超级管理员/)
  assert.throws(() => service.deleteProvider(admin, saved.id), /只有超级管理员/)
  const disabled = service.setDisabled(owner, saved.id, true)
  assert.ok(disabled.disabledAt)
  assert.deepEqual(service.routeForSkill('provider-test'), { queueKey: 'local', queueProviderName: '本地 Registry' })
  assert.throws(() => service.credentialForExecution(saved.id), /已停用/)
  assert.throws(() => service.bindSkill(owner, { skillId: 'other-skill', providerId: saved.id, fallbackSkillName: '其他 Skill' }), /已停用/)
  assert.throws(() => service.assertSkillRoutesEnabled('provider-test'), /不能为这个 Skill 新建任务/)
  await assert.rejects(service.test(owner, saved.id), /已停用/)

  const enabled = service.setDisabled(owner, saved.id, false)
  assert.equal(enabled.disabledAt, null)
  assert.equal(service.credentialForExecution(saved.id), 'lifecycle-secret')
  const store = new JobQueueStore(database, join(directory, 'legacy.json'))
  await store.bootstrap({ jobs: [], providers: [enabled], integrations: service.list().integrations })
  const job = await store.createJob({
    skillVersionId: 'provider-test@1.0.0', manifest: providerQueueManifest, input: { project: '测试项目' },
    projectId: null, owner: { id: owner.id, name: owner.name }, queueKey: saved.id,
    queueProviderName: saved.name, idempotencyKey: 'provider-lifecycle-job',
  })
  assert.throws(() => service.deleteProvider(owner, saved.id), /仍被排队、运行或待确认任务使用/)
  const payload = JSON.parse((database.connection.prepare('SELECT payload_json FROM queue_jobs WHERE id = ?').get(job.id) as { payload_json: string }).payload_json) as { status: string }
  payload.status = 'completed'
  database.connection.prepare('UPDATE queue_jobs SET status = ?, payload_json = ? WHERE id = ?').run('completed', JSON.stringify(payload), job.id)
  service.deleteProvider(owner, saved.id)
  assert.equal(service.list().providers.length, 0)
  assert.equal(service.list().integrations[0].providerId, null)
  const queueBinding = database.connection.prepare('SELECT provider_id, payload_json FROM queue_integrations').get() as { provider_id: string | null; payload_json: string }
  assert.equal(queueBinding.provider_id, null)
  assert.equal(JSON.parse(queueBinding.payload_json).providerId, null)
  assert.equal((database.connection.prepare('SELECT COUNT(*) AS count FROM queue_jobs WHERE id = ?').get(job.id) as { count: number }).count, 1)
})
