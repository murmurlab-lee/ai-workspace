import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, IncomingMessage, type ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import type { SkillManifest } from '../src/registry/types.ts'
import { AuthService } from './auth/service.ts'
import { loadAppConfig } from './config.ts'
import { AppDatabase } from './db/index.ts'
import { JobQueueStore } from './job-store.ts'
import { SkillRegistryService } from './registry/service.ts'
import { WorkspaceService } from './workspace/service.ts'
import { activateTeamConfiguration, activateWorkspaceConfiguration, createTeamActivationMiddleware, updateEnvForMode, updateEnvForTeam } from './team-activation.ts'

function temporaryDirectory(t: test.TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-team-activation-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

test('Team 环境更新保留注释、其他配置和密钥，并显式隔离数据库路径', () => {
  const source = '# 保留这条注释\nAPP_MODE=demo\nATELIER_PORT=7100\nKIMI_API_KEY=keep-this-secret\nATELIER_DATABASE_PATH=.data/old.sqlite\n'
  const updated = updateEnvForTeam(source)
  assert.match(updated, /# 保留这条注释/)
  assert.match(updated, /ATELIER_PORT=7100/)
  assert.match(updated, /KIMI_API_KEY=keep-this-secret/)
  assert.match(updated, /^APP_MODE=team$/m)
  assert.match(updated, /^ATELIER_DATA_DIR=\.data\/team$/m)
  assert.match(updated, /^ATELIER_DATABASE_PATH=\.data\/team\/atelier\.sqlite$/m)
  assert.match(updated, /^ATELIER_JOB_STORE_PATH=\.data\/team\/atelier-jobs\.json$/m)
  assert.doesNotMatch(updated, /\.data\/old\.sqlite/)
  const restored = updateEnvForMode(updated, 'demo')
  assert.match(restored, /^APP_MODE=demo$/m)
  assert.match(restored, /^ATELIER_DATA_DIR=\.data$/m)
  assert.match(restored, /^ATELIER_DATABASE_PATH=\.data\/atelier\.sqlite$/m)
  assert.match(restored, /^ATELIER_JOB_STORE_PATH=\.data\/atelier-jobs\.json$/m)
  assert.match(restored, /KIMI_API_KEY=keep-this-secret/)
})

test('首次 Team 只播种五个内置 Skill，Demo 数据保持原样', (t) => {
  const directory = temporaryDirectory(t)
  writeFileSync(join(directory, '.env'), 'APP_MODE=demo\nATELIER_DATA_DIR=.data\n')
  const demoConfig = loadAppConfig({ APP_MODE: 'demo', ATELIER_DATA_DIR: '.data' }, directory)
  const demo = new AppDatabase(demoConfig.databasePath)
  const now = new Date().toISOString()
  demo.connection.prepare(`INSERT INTO users (
    id, username_normalized, display_name, initials, password_hash, access_role, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run('demo-user', 'demo', '演示成员', '演', 'not-a-real-hash', 'admin', now, now)
  demo.connection.prepare(`INSERT INTO projects (
    id, workspace_id, name, created_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?)`).run('demo-project', 'demo', '演示项目', 'demo-user', now, now)
  demo.connection.prepare(`INSERT INTO api_providers (
    id, name, service, health_url, endpoint, max_concurrent, requests_per_minute, status, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('demo-provider', '虚拟 API', 'demo', 'https://example.com', 'https://example.com/api', 1, 60, 'reserved', now, now)
  demo.close()
  mkdirSync(demoConfig.storageDir, { recursive: true })
  writeFileSync(join(demoConfig.storageDir, 'demo-marker.txt'), 'demo', { encoding: 'utf8', flag: 'w' })

  activateTeamConfiguration(directory)
  const environment = parseEnv(readFileSync(join(directory, '.env'), 'utf8'))
  const teamConfig = loadAppConfig(environment, directory)
  assert.equal(teamConfig.mode, 'team')
  assert.equal(teamConfig.dataDir, join(directory, '.data', 'team'))
  assert.equal(teamConfig.databasePath, join(directory, '.data', 'team', 'atelier.sqlite'))
  assert.notEqual(teamConfig.databasePath, demoConfig.databasePath)

  const team = new AppDatabase(teamConfig.databasePath)
  new SkillRegistryService(team)
  const emptyTables = [
    'users', 'projects', 'artifacts', 'queue_jobs', 'notifications', 'activities',
    'api_providers', 'skill_provider_routes', 'skill_integrations', 'queue_integrations',
  ]
  for (const table of emptyTables) {
    assert.equal(Number(team.connection.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count), 0, table)
  }
  assert.equal(Number(team.connection.prepare('SELECT COUNT(*) AS count FROM skills').get()?.count), 5)
  team.close()

  assert.equal(existsSync(demoConfig.databasePath), true)
  assert.equal(readFileSync(join(demoConfig.storageDir, 'demo-marker.txt'), 'utf8'), 'demo')
  const preservedDemo = new AppDatabase(demoConfig.databasePath)
  assert.equal(Number(preservedDemo.connection.prepare('SELECT COUNT(*) AS count FROM users').get()?.count), 1)
  assert.equal(Number(preservedDemo.connection.prepare('SELECT COUNT(*) AS count FROM projects').get()?.count), 1)
  assert.equal(Number(preservedDemo.connection.prepare('SELECT COUNT(*) AS count FROM api_providers').get()?.count), 1)
  preservedDemo.close()

  rmSync(join(directory, '.data', 'workspace-activation'), { recursive: true, force: true })
  activateWorkspaceConfiguration('demo', directory)
  const restoredEnvironment = parseEnv(readFileSync(join(directory, '.env'), 'utf8'))
  assert.equal(restoredEnvironment.APP_MODE, 'demo')
  assert.equal(restoredEnvironment.ATELIER_DATABASE_PATH, '.data/atelier.sqlite')
  assert.equal(existsSync(teamConfig.databasePath), true)
})

test('非本机请求被拒绝，未受控启动器返回 503 且不写配置', async (t) => {
  const directory = temporaryDirectory(t)
  const config = loadAppConfig({ APP_MODE: 'demo' }, directory)
  const middleware = createTeamActivationMiddleware(config, { cwd: directory, controlled: false })
  const request = new IncomingMessage(new Socket())
  request.method = 'POST'
  request.url = '/api/server/activate-team'
  request.headers = { host: 'localhost:7100', origin: 'http://localhost:7100' }
  Object.defineProperty(request, 'socket', { value: { remoteAddress: '203.0.113.10' } })
  let status = 0
  let body = ''
  const response = {
    setHeader() { return this },
    end(value: string) { body = value; return this },
  } as unknown as ServerResponse
  await middleware(request, response, () => assert.fail('不应进入后续中间件'))
  status = response.statusCode
  assert.equal(status, 403)
  assert.match(body, /本机/)

  Object.defineProperty(request, 'socket', { value: { remoteAddress: '127.0.0.1' } })
  await middleware(request, response, () => assert.fail('不应进入后续中间件'))
  assert.equal(response.statusCode, 503)
  assert.equal(existsSync(join(directory, '.env')), false)
})

test('成功切换返回 202 并请求重启，重复点击返回 409', async (t) => {
  const directory = temporaryDirectory(t)
  const config = loadAppConfig({ APP_MODE: 'demo' }, directory)
  let restarts = 0
  const middleware = createTeamActivationMiddleware(config, {
    cwd: directory,
    controlled: true,
    restart: () => { restarts += 1 },
  })
  const request = () => {
    const value = new IncomingMessage(new Socket())
    value.method = 'POST'
    value.url = '/api/server/activate-team'
    value.headers = { host: 'localhost:7100', origin: 'http://localhost:7100' }
    Object.defineProperty(value, 'socket', { value: { remoteAddress: '::ffff:127.0.0.1' } })
    return value
  }
  const respond = () => {
    const listeners = new Map<string, () => void>()
    const response = {
      setHeader() { return this },
      once(event: string, listener: () => void) { listeners.set(event, listener); return this },
      end() { listeners.get('finish')?.(); return this },
    } as unknown as ServerResponse
    return response
  }
  const first = respond()
  await middleware(request(), first, () => assert.fail('不应进入后续中间件'))
  assert.equal(first.statusCode, 202)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(restarts, 1)
  assert.match(readFileSync(join(directory, '.env'), 'utf8'), /^APP_MODE=team$/m)

  const second = respond()
  await middleware(request(), second, () => assert.fail('不应进入后续中间件'))
  assert.equal(second.statusCode, 409)
  assert.equal(restarts, 1)
})

test('P2 排队或运行任务阻止 Team 切换，待确认任务不阻止', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-team-restart-guard-'))
  const config = loadAppConfig({ APP_MODE: 'demo' }, directory)
  const database = new AppDatabase(config.databasePath)
  t.after(() => {
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  })
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const owner = (await auth.setup({ username: 'linran', displayName: '林然', password: 'atelier-pass' })).user
  const project = workspace.createProject(owner, { name: '切换保护项目', memberIds: [] })
  const store = new JobQueueStore(database, config.jobStorePath)
  await store.bootstrap({ jobs: [], providers: [], integrations: [] })
  const activeManifest: SkillManifest = {
    name: 'restart-guard-test', display_name: '重启保护测试', short_name: '保护', version: '1.0.0',
    category: '测试', description: '测试活动任务屏障', icon: 'box', status: 'published',
    job_title_template: '{project} · 重启保护', input_schema: { type: 'object', properties: { project: { type: 'string', title: '项目' } } },
    workflow: [{ id: 'generate', type: 'script', title: '生成', progress: 100 }],
    outputs: [], resources: { estimated_quota: 1 },
  }
  const created = await store.createJob({
    skillVersionId: `${activeManifest.name}@${activeManifest.version}`, manifest: activeManifest,
    input: { project: project.name }, projectId: project.id,
    owner: { id: owner.id, name: owner.name }, idempotencyKey: 'restart-guard-create',
  })
  let restarts = 0
  const middleware = createTeamActivationMiddleware(config, {
    cwd: directory, controlled: true, restart: () => { restarts += 1 },
  })
  const request = () => {
    const value = new IncomingMessage(new Socket())
    value.method = 'POST'
    value.url = '/api/server/activate-team'
    value.headers = { host: 'localhost:7100', origin: 'http://localhost:7100' }
    Object.defineProperty(value, 'socket', { value: { remoteAddress: '127.0.0.1' } })
    return value
  }
  const respond = () => {
    const listeners = new Map<string, () => void>()
    return {
      setHeader() { return this },
      once(event: string, listener: () => void) { listeners.set(event, listener); return this },
      end() { listeners.get('finish')?.(); return this },
    } as unknown as ServerResponse
  }

  const queued = respond()
  await middleware(request(), queued, () => assert.fail('不应进入后续中间件'))
  assert.equal(queued.statusCode, 409)
  assert.equal(existsSync(join(directory, '.env')), false)

  const leased = await store.leaseNext({ workerId: 'guard-worker', requestId: 'guard-lease', queueKeys: ['local'], leaseMs: 60_000 })
  assert.ok(leased)
  const running = respond()
  await middleware(request(), running, () => assert.fail('不应进入后续中间件'))
  assert.equal(running.statusCode, 409)
  assert.equal(restarts, 0)
  assert.equal(existsSync(join(directory, '.env')), false)

  database.connection.prepare("UPDATE queue_jobs SET status = 'waiting_confirmation' WHERE id = ?").run(created.id)
  database.connection.prepare('DELETE FROM queue_leases WHERE job_id = ?').run(created.id)
  const waiting = respond()
  await middleware(request(), waiting, () => assert.fail('不应进入后续中间件'))
  assert.equal(waiting.statusCode, 202)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(restarts, 1)
  assert.match(readFileSync(join(directory, '.env'), 'utf8'), /^APP_MODE=team$/m)
})

test('受控启动器在子进程以 78 退出后重新拉起', async (t) => {
  const directory = temporaryDirectory(t)
  const launcher = fileURLToPath(new URL('../scripts/launch.mjs', import.meta.url))
  const fixture = fileURLToPath(new URL('../tests/fixtures/controlled-child.mjs', import.meta.url))
  const marker = join(directory, 'first-run')
  const restarted = join(directory, 'second-run')
  const child = spawn(process.execPath, [launcher, fixture, marker, restarted], { stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', (chunk) => { output += String(chunk) })
  child.stderr.on('data', (chunk) => { output += String(chunk) })
  const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`启动器测试超时：${output}`)) }, 10_000)
    child.once('error', reject)
    child.once('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal }) })
  })
  assert.deepEqual(result, { code: 0, signal: null }, output)
  assert.equal(existsSync(marker), true)
  assert.equal(existsSync(restarted), true)
  assert.match(output, /controlled-child:first/)
  assert.match(output, /controlled-child:second/)
})


test('真实应用双向重启，管理员权限、事务所名称和双方数据均保留', { timeout: 35_000 }, async (t) => {
  const directory = temporaryDirectory(t)
  const dist = join(directory, 'dist')
  mkdirSync(dist, { recursive: true })
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Atelier activation test</title>')
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', () => resolve()))
  const address = probe.address()
  assert(address && typeof address === 'object')
  const port = address.port
  await new Promise<void>((resolve, reject) => probe.close((error) => { if (error) reject(error); else resolve() }))

  const launcher = fileURLToPath(new URL('../scripts/launch.mjs', import.meta.url))
  const serverEntry = fileURLToPath(new URL('./index.ts', import.meta.url))
  const child = spawn(process.execPath, [launcher, serverEntry], {
    cwd: directory,
    env: {
      ...process.env,
      APP_MODE: 'demo',
      ATELIER_HOST: '127.0.0.1',
      ATELIER_PORT: String(port),
      ATELIER_DATA_DIR: '.data',
      ATELIER_DIST_DIR: dist,
      ATELIER_EMBEDDED_WORKER: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  let output = ''
  assert(child.stdout && child.stderr)
  child.stdout.on('data', (chunk) => { output += String(chunk) })
  child.stderr.on('data', (chunk) => { output += String(chunk) })
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })))
  const origin = `http://127.0.0.1:${port}`
  const waitForMode = async (mode: 'demo' | 'team') => {
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      try {
        const response = await fetch(`${origin}/api/server/status`)
        if (response.ok) {
          const value = await response.json() as { mode?: string; teamSwitchAvailable?: boolean }
          if (value.mode === mode) return value
        }
      } catch {
        // 等待首次监听或切换重启。
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error(`未等到 ${mode} 模式：${output}`)
  }
  const waitForStableSwitch = async () => {
    const deadline = Date.now() + 12_000
    while (existsSync(join(directory, '.data', 'workspace-activation', 'state.json'))) {
      if (Date.now() >= deadline) throw new Error(`回滚保护期未按时结束：${output}`)
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }

  try {
    const demoStatus = await waitForMode('demo')
    assert.equal(demoStatus.teamSwitchAvailable, true)
    writeFileSync(join(directory, '.data', 'demo-marker.txt'), 'preserved')
    const activation = await fetch(`${origin}/api/server/activate-team`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: '{}',
    })
    assert.equal(activation.status, 202, await activation.text())
    const teamStatus = await waitForMode('team')
    await waitForStableSwitch()
    assert.equal(teamStatus.teamSwitchAvailable, true)
    const auth = await fetch(`${origin}/api/auth/status`).then((response) => response.json()) as { needsSetup?: boolean; workspaceName?: string }
    assert.equal(auth.needsSetup, true)
    assert.equal(auth.workspaceName, 'Atelier AI')
    assert.match(readFileSync(join(directory, '.env'), 'utf8'), /^APP_MODE=team$/m)
    assert.equal(readFileSync(join(directory, '.data', 'demo-marker.txt'), 'utf8'), 'preserved')
    assert.equal(existsSync(join(directory, '.data', 'atelier.sqlite')), true)

    const emptyTeam = new AppDatabase(join(directory, '.data', 'team', 'atelier.sqlite'))
    for (const table of ['users', 'projects', 'artifacts', 'queue_jobs', 'notifications', 'activities', 'api_providers', 'skill_provider_routes']) {
      assert.equal(Number(emptyTeam.connection.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count), 0, table)
    }
    assert.equal(Number(emptyTeam.connection.prepare('SELECT COUNT(*) AS count FROM skills').get()?.count), 5)
    emptyTeam.close()

    const post = (path: string, body: unknown, session?: string) => fetch(`${origin}${path}`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', ...(session ? { Cookie: session } : {}) },
      body: JSON.stringify(body),
    })
    const setup = await post('/api/auth/setup', {
      username: 'linran', displayName: '林然', password: 'atelier-pass', workspaceName: '测试设计事务所',
    })
    assert.equal(setup.status, 201, await setup.text())
    const ownerCookie = setup.headers.get('set-cookie')?.split(';')[0]
    assert.ok(ownerCookie)
    const createMember = await post('/api/members', {
      username: 'member', displayName: '普通成员', password: 'member-pass', accessRole: 'member',
    }, ownerCookie)
    assert.equal(createMember.status, 201, await createMember.text())
    const memberLogin = await post('/api/auth/login', { username: 'member', password: 'member-pass' })
    const memberCookie = memberLogin.headers.get('set-cookie')?.split(';')[0]
    assert.ok(memberCookie)

    assert.equal((await post('/api/server/activate-demo', {})).status, 401, '未登录不能返回 Demo')
    assert.equal((await post('/api/server/activate-demo', {}, memberCookie)).status, 403, '普通成员不能返回 Demo')
    const demoActivation = await post('/api/server/activate-demo', {}, ownerCookie)
    assert.equal(demoActivation.status, 202, await demoActivation.text())
    await waitForMode('demo')
    await waitForStableSwitch()
    assert.match(readFileSync(join(directory, '.env'), 'utf8'), /^APP_MODE=demo$/m)
    assert.equal(readFileSync(join(directory, '.data', 'demo-marker.txt'), 'utf8'), 'preserved')

    const preservedTeam = new AppDatabase(join(directory, '.data', 'team', 'atelier.sqlite'))
    assert.equal(Number(preservedTeam.connection.prepare('SELECT COUNT(*) AS count FROM users').get()?.count), 2)
    assert.equal(preservedTeam.connection.prepare("SELECT value FROM app_metadata WHERE key = 'workspace_name'").get()?.value, '测试设计事务所')
    preservedTeam.close()

    const reactivation = await post('/api/server/activate-team', {})
    assert.equal(reactivation.status, 202, await reactivation.text())
    await waitForMode('team')
    const restoredAuth = await fetch(`${origin}/api/auth/status`).then((response) => response.json()) as { needsSetup?: boolean; workspaceName?: string }
    assert.equal(restoredAuth.needsSetup, false)
    assert.equal(restoredAuth.workspaceName, '测试设计事务所')
    assert.equal((await post('/api/auth/login', { username: 'linran', password: 'atelier-pass' })).status, 200)
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.send({ type: 'atelier-shutdown' })
    let timeout: NodeJS.Timeout | undefined
    try {
      const result = await Promise.race([
        exited,
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`关闭测试启动器超时：${output}`)) }, 5_000)
        }),
      ])
      assert.equal(result.code, 0, output)
    } finally {
      clearTimeout(timeout)
    }
  }
})
