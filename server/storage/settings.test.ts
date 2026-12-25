import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, parse, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import test from 'node:test'
import type { SkillManifest } from '../../src/registry/types.ts'
import { createAuthMiddleware } from '../auth/middleware.ts'
import { AuthService } from '../auth/service.ts'
import { loadAppConfig } from '../config.ts'
import { AppDatabase } from '../db/index.ts'
import { JobQueueStore } from '../job-store.ts'
import { activateStorageDirectoryConfiguration, activateWorkspaceConfiguration, completeStorageDirectoryConfiguration, updateEnvForMode, updateEnvForStorageDirectory } from '../team-activation.ts'
import { WorkspaceService } from '../workspace/service.ts'
import { createStorageMiddleware } from './routes.ts'
import { LocalFileStorageService } from './service.ts'
import { normalizeStorageDirectory, verifyStorageDirectory } from './settings.ts'

function temporaryDirectory(t: test.TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-storage-settings-'))
  t.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  return directory
}

test('存储路径要求专用根目录内的绝对路径，检测会创建目录并验证真实写入', (t) => {
  const directory = temporaryDirectory(t)
  const root = join(directory, 'storage-root')
  assert.throws(() => normalizeStorageDirectory('relative/files', directory, root), /绝对路径/)
  assert.throws(() => normalizeStorageDirectory(parse(directory).root, directory, root), /根目录/)
  assert.throws(() => normalizeStorageDirectory(directory, directory, root), /专用存储根目录/)
  assert.throws(() => normalizeStorageDirectory(root, directory, root), /专用存储根目录/)
  const target = join(root, 'new', 'files')
  const result = verifyStorageDirectory(target, directory, root)
  assert.equal(result.path, target)
  assert.equal(result.created, true)
  assert.deepEqual(readdirSync(target), [])
  assert.equal(verifyStorageDirectory(target, directory, root).created, false)
})

test('P2-2 符号链接不能把目录检测或创建重定向到专用根之外', (t) => {
  const directory = temporaryDirectory(t)
  const root = join(directory, 'storage-root')
  const outside = join(directory, 'outside')
  mkdirSync(root, { recursive: true })
  mkdirSync(outside, { recursive: true })
  symlinkSync(outside, join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => verifyStorageDirectory(join(root, 'linked', 'files'), directory, root), /符号链接|真实位置/)
  assert.deepEqual(readdirSync(outside), [], '拒绝后不能在根目录之外创建目标文件夹')
})

test('独立存储配置保留密钥和 Team 数据路径，并能跨模式切换保留', (t) => {
  const directory = temporaryDirectory(t)
  const target = join(directory, '自定义目录 #1', 'files')
  const source = '# 保留注释\nAPP_MODE=team\nATELIER_DATA_DIR=.data/team\nATELIER_DATABASE_PATH=.data/team/atelier.sqlite\nKIMI_API_KEY=keep-secret\n'
  const updated = updateEnvForStorageDirectory(source, target)
  assert.match(updated, /# 保留注释/)
  assert.match(updated, /KIMI_API_KEY=keep-secret/)
  const environment = parseEnv(updated)
  const config = loadAppConfig(environment, directory)
  assert.equal(config.storageDir, target)
  assert.equal(config.databasePath, join(directory, '.data', 'team', 'atelier.sqlite'))
  const demo = parseEnv(updateEnvForMode(updated, 'demo'))
  assert.equal(loadAppConfig(demo, directory).storageDir, target)
  assert.equal(demo.ATELIER_DATABASE_PATH, '.data/atelier.sqlite')
})

test('P1-5 Windows 特殊路径经 Node 真实环境加载后无损还原', (t) => {
  const directory = temporaryDirectory(t)
  const environmentPath = join(directory, '.env')
  const targets = [
    String.raw`F:\newstore\team`,
    String.raw`F:\node\files`,
    String.raw`F:\temp\files`,
    String.raw`F:\design space\中文\files`,
    String.raw`F:\single'quote\files`,
    String.raw`F:\double"quote\files`,
    String.raw`F:\#hash\%percent\files`,
  ]
  const loadScript = "process.loadEnvFile(process.argv[1]); process.stdout.write(process.env.ATELIER_STORAGE_DIR ?? '')"
  for (const target of targets) {
    const updated = updateEnvForStorageDirectory('APP_MODE=team\nATELIER_DATA_DIR=.data/team\n', target)
    assert.match(updated, /^ATELIER_STORAGE_DIR=base64url:[A-Za-z0-9_-]+$/m)
    assert.equal(loadAppConfig(parseEnv(updated), directory).storageDir, resolve(directory, target))
    writeFileSync(environmentPath, updated)
    const loaded = spawnSync(process.execPath, ['--input-type=module', '--eval', loadScript, environmentPath], { encoding: 'utf8' })
    assert.equal(loaded.status, 0, loaded.stderr)
    const restored = loadAppConfig({ ATELIER_STORAGE_DIR: loaded.stdout }, directory)
    assert.equal(restored.storageDir, resolve(directory, target), 'process.loadEnvFile 与 loadAppConfig 的真实读回路径必须一致')
    assert.equal(restored.storageDir.includes('\n'), false)
  }
  const plain = String.raw`F:\legacy\files`
  assert.equal(loadAppConfig({ ATELIER_STORAGE_DIR: plain }, directory).storageDir, resolve(directory, plain), '手工普通路径配置保持兼容')
})

test('P1-5 配置序列化失败时保留旧环境文件且不留下激活状态', (t) => {
  const directory = temporaryDirectory(t)
  const environmentPath = join(directory, '.env')
  const original = 'APP_MODE=team\nATELIER_STORAGE_DIR=.data/original-files\n'
  writeFileSync(environmentPath, original)
  assert.throws(() => activateStorageDirectoryConfiguration(`${join(directory, 'files')}\ninvalid`, 'team', directory), /不能写入环境文件/)
  assert.equal(readFileSync(environmentPath, 'utf8'), original)
  assert.equal(existsSync(join(directory, '.data', 'workspace-activation', 'state.json')), false)
})

test('已完成的 Team 切换状态不阻塞存储配置，完成清理必须匹配目标目录', (t) => {
  const directory = temporaryDirectory(t)
  const state = join(directory, '.data', 'workspace-activation', 'state.json')
  activateWorkspaceConfiguration('team', directory)
  assert.equal(existsSync(state), true)
  const target = join(directory, '新存储', 'files')
  activateStorageDirectoryConfiguration(target, 'team', directory)
  const environment = parseEnv(readFileSync(join(directory, '.env'), 'utf8'))
  assert.equal(environment.APP_MODE, 'team')
  assert.equal(loadAppConfig(environment, directory).storageDir, target)
  completeStorageDirectoryConfiguration(join(directory, '其他目录'), directory)
  assert.equal(existsSync(state), true)
  completeStorageDirectoryConfiguration(target, directory)
  assert.equal(existsSync(state), false)
})

test('存储管理仅管理员可用，已有文件禁止换目录，空存储保存后受控重启', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-storage-settings-'))
  const config = loadAppConfig({ APP_MODE: 'team', ATELIER_HOST: '127.0.0.1', ATELIER_STORAGE_ROOT: join(directory, 'allowed-storage') }, directory)
  const consoleKey = 'settings-test-console-key'
  const database = new AppDatabase(config.databasePath)
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const storage = new LocalFileStorageService(database, workspace, config.storageDir)
  let restarts = 0
  const authentication = createAuthMiddleware(config, auth)
  const management = createStorageMiddleware(config, storage, {
    cwd: directory,
    controlled: true,
    consoleKey,
    restart: () => { restarts += 1 },
  })
  const server = createServer((request, response) => {
    void authentication(request, response, () => {
      void management(request, response, () => {
        response.statusCode = 404
        response.end()
      })
    })
  })
  t.after(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
    database.close()
  })
  t.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  assert(address && typeof address === 'object')
  const origin = `http://127.0.0.1:${address.port}`
  const admin = (await auth.setup({ username: 'admin', displayName: '管理员', password: 'atelier-pass' })).user
  const member = await workspace.createMember(admin, { username: 'member', displayName: '成员', password: 'atelier-pass' })
  const adminSession = auth.createSession(admin.id).token
  const memberSession = auth.createSession(member.id).token
  const request = (path: string, token: string, method = 'GET', body?: unknown, consoleAuthorization: string | null = consoleKey) => fetch(`${origin}/api/storage/${path}`, {
    method,
    headers: {
      Accept: 'application/json', 'Content-Type': 'application/json', Origin: origin,
      Cookie: `atelier_session=${encodeURIComponent(token)}`,
      'X-Forwarded-For': '203.0.113.10',
      ...(consoleAuthorization === null ? {} : { 'X-Atelier-Console-Key': consoleAuthorization }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  const initial = await request('settings', adminSession)
  assert.equal(initial.status, 200)
  const initialSettings = await initial.json() as { storagePath: string; fileCount: number; configurationAvailable: boolean }
  assert.equal(initialSettings.storagePath, config.storageDir)
  assert.equal(initialSettings.fileCount, 0)
  assert.equal(initialSettings.configurationAvailable, true)
  assert.equal((await request('settings', memberSession)).status, 403)
  assert.equal((await fetch(`${origin}/api/storage/settings`)).status, 401)

  const target = join(config.storageRoot, '自定义目录 #1', 'files')
  const missingKey = await request('settings/test', adminSession, 'POST', { path: target }, null)
  assert.equal(missingKey.status, 403, '同机代理的回环 TCP 来源不能代替控制台授权')
  assert.match((await missingKey.json() as { error: string }).error, /本机控制台授权码/)
  const wrongKey = await request('settings/test', adminSession, 'POST', { path: target }, 'wrong-console-key')
  assert.equal(wrongKey.status, 403)
  const missingKeySave = await request('settings', adminSession, 'PUT', { path: target }, null)
  assert.equal(missingKeySave.status, 403, '远程管理员 Cookie 不能保存目录或触发重启')
  assert.equal(restarts, 0)
  assert.equal(existsSync(join(directory, '.env')), false)
  assert.equal(existsSync(target), false)
  const outside = join(directory, 'outside-root', 'files')
  const outsideRoot = await request('settings/test', adminSession, 'POST', { path: outside })
  assert.equal(outsideRoot.status, 400)
  assert.equal(existsSync(outside), false)
  const check = await request('settings/test', adminSession, 'POST', { path: target })
  assert.equal(check.status, 200)
  assert.equal((await check.json() as { path: string }).path, target)
  assert.equal(existsSync(target), true)

  const project = workspace.createProject(admin, { name: '存储保护', memberIds: [] })
  const upload = storage.prepare(admin, { fileName: 'keep.txt', mimeType: 'text/plain', size: 4, projectId: project.id })
  storage.writeContent(admin, upload.uploadId, Buffer.from('keep'))
  storage.complete(admin, upload.uploadId)
  const blocked = await request('settings', adminSession, 'PUT', { path: target })
  assert.equal(blocked.status, 409)
  assert.match((await blocked.json() as { error: string }).error, /已有 1 个成果文件/)
  assert.equal(restarts, 0)
  assert.equal(existsSync(join(directory, '.env')), false)

  database.connection.prepare('DELETE FROM stored_files').run()
  rmSync(config.storageDir, { recursive: true, force: true })
  const saved = await request('settings', adminSession, 'PUT', { path: target })
  assert.equal(saved.status, 202)
  assert.equal((await saved.json() as { targetPath: string }).targetPath, target)
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(restarts, 1)
  const environment = parseEnv(readFileSync(join(directory, '.env'), 'utf8'))
  assert.equal(loadAppConfig(environment, directory).storageDir, target)
  assert.equal(environment.APP_MODE, 'team')
  assert.equal(loadAppConfig(environment, directory).storageDir, target)
})

test('P2 存储切换在活动任务前返回 409，且不创建目标目录或写配置', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-storage-restart-guard-'))
  const config = loadAppConfig({ APP_MODE: 'team', ATELIER_HOST: '127.0.0.1', ATELIER_STORAGE_ROOT: directory }, directory)
  const consoleKey = 'restart-guard-console-key'
  const database = new AppDatabase(config.databasePath)
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const storage = new LocalFileStorageService(database, workspace, config.storageDir)
  const owner = (await auth.setup({ username: 'admin', displayName: '管理员', password: 'atelier-pass' })).user
  const project = workspace.createProject(owner, { name: '活动任务保护', memberIds: [] })
  const store = new JobQueueStore(database, config.jobStorePath)
  await store.bootstrap({ jobs: [], providers: [], integrations: [] })
  const activeManifest: SkillManifest = {
    name: 'storage-restart-guard-test', display_name: '存储重启保护', short_name: '保护', version: '1.0.0',
    category: '测试', description: '测试活动任务屏障', icon: 'box', status: 'published',
    job_title_template: '{project} · 存储保护', input_schema: { type: 'object', properties: { project: { type: 'string', title: '项目' } } },
    workflow: [{ id: 'generate', type: 'script', title: '生成', progress: 100 }],
    outputs: [], resources: { estimated_quota: 1 },
  }
  const created = await store.createJob({
    skillVersionId: `${activeManifest.name}@${activeManifest.version}`, manifest: activeManifest,
    input: { project: project.name }, projectId: project.id,
    owner: { id: owner.id, name: owner.name }, idempotencyKey: 'storage-restart-guard-create',
  })
  let restarts = 0
  const authentication = createAuthMiddleware(config, auth)
  const management = createStorageMiddleware(config, storage, { cwd: directory, controlled: true, consoleKey, restart: () => { restarts += 1 } })
  const server = createServer((request, response) => {
    void authentication(request, response, () => {
      void management(request, response, () => { response.statusCode = 404; response.end() })
    })
  })
  t.after(async () => {
    await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections() })
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  assert(address && typeof address === 'object')
  const origin = `http://127.0.0.1:${address.port}`
  const session = auth.createSession(owner.id).token
  const update = (path: string) => fetch(`${origin}/api/storage/settings`, {
    method: 'PUT',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Origin: origin, Cookie: `atelier_session=${encodeURIComponent(session)}`, 'X-Atelier-Console-Key': consoleKey },
    body: JSON.stringify({ path }),
  })
  const target = join(directory, 'active-guard', 'files')
  const queued = await update(target)
  assert.equal(queued.status, 409)
  assert.match((await queued.json() as { error: string }).error, /排队或运行中/)
  assert.equal(existsSync(target), false)
  assert.equal(existsSync(join(directory, '.env')), false)

  const leased = await store.leaseNext({ workerId: 'storage-guard-worker', requestId: 'storage-guard-lease', queueKeys: ['local'], leaseMs: 60_000 })
  assert.ok(leased)
  const running = await update(target)
  assert.equal(running.status, 409)
  assert.equal(restarts, 0)
  assert.equal(existsSync(target), false)

  database.connection.prepare("UPDATE queue_jobs SET status = 'waiting_confirmation' WHERE id = ?").run(created.id)
  database.connection.prepare('DELETE FROM queue_leases WHERE job_id = ?').run(created.id)
  const waiting = await update(target)
  assert.equal(waiting.status, 202)
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(restarts, 1)
  assert.equal(loadAppConfig(parseEnv(readFileSync(join(directory, '.env'), 'utf8')), directory).storageDir, target)
})
