import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import fsPromises, { appendFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import type { AddressInfo } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { createApplication, type AtelierApplication } from './app.ts'
import { AuthService } from './auth/service.ts'
import { createBackup, restoreBackup } from './backup.ts'
import { loadAppConfig } from './config.ts'
import { AppDatabase } from './db/index.ts'
import { LocalFileStorageService } from './storage/service.ts'
import { WorkspaceService } from './workspace/service.ts'

async function listen(application: AtelierApplication) {
  await new Promise<void>((resolveListen) => application.server.listen(0, '127.0.0.1', resolveListen))
  return `http://127.0.0.1:${(application.server.address() as AddressInfo).port}`
}

async function login(origin: string) {
  return fetch(`${origin}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'linran', password: 'atelier-backup-pass' }),
  })
}

async function readyFileBackup(root: string) {
  const config = loadAppConfig({ APP_MODE: 'team', ATELIER_DATA_DIR: join(root, 'source') }, root)
  const database = new AppDatabase(config.databasePath)
  let fileId = ''
  try {
    const auth = new AuthService(database)
    const workspace = new WorkspaceService(database, auth)
    const admin = (await auth.setup({ username: 'linran', displayName: '林然', password: 'atelier-backup-pass' })).user
    const project = workspace.createProject(admin, { name: '备份引用项目' })
    const storage = new LocalFileStorageService(database, workspace, config.storageDir)
    const session = storage.prepare(admin, { fileName: 'ready.txt', mimeType: 'text/plain', size: 5, projectId: project.id })
    fileId = session.uploadId
    storage.writeContent(admin, fileId, Buffer.from('ready'))
    storage.complete(admin, fileId)
  } finally {
    database.close()
  }
  const directory = join(root, 'backup')
  await createBackup(config, directory)
  return { directory, fileId }
}

async function refreshDatabaseRecord(directory: string) {
  const manifestPath = resolve(directory, 'manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
    database: { bytes: number; sha256: string }
  }
  const content = await readFile(resolve(directory, 'atelier.sqlite'))
  manifest.database.bytes = (await stat(resolve(directory, 'atelier.sqlite'))).size
  manifest.database.sha256 = createHash('sha256').update(content).digest('hex')
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
}

test('S5 在线备份可在干净目录恢复，应用启动登录、主密钥和文件均完整', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'atelier-backup-recovery-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  const sourceConfig = loadAppConfig({ APP_MODE: 'team', ATELIER_DATA_DIR: join(root, 'source'), ATELIER_EMBEDDED_WORKER: 'false' }, root)
  const sourceApp = createApplication(sourceConfig)
  const sourceOrigin = await listen(sourceApp)
  const setup = await fetch(`${sourceOrigin}/api/auth/setup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'linran', displayName: '林然', password: 'atelier-backup-pass' }),
  })
  assert.equal(setup.status, 201)
  await sourceApp.close()

  const secret = randomBytes(32)
  await writeFile(resolve(sourceConfig.dataDir, 'provider-secret.key'), secret)
  await mkdir(resolve(sourceConfig.storageDir, 'project-a'), { recursive: true })
  await writeFile(resolve(sourceConfig.storageDir, 'project-a', 'artifact.txt'), 'restored-artifact-content', 'utf8')
  await writeFile(resolve(sourceConfig.storageDir, 'unrelated-existing.blob'), 'unknown-blob', 'utf8')
  await writeFile(resolve(sourceConfig.storageDir, '.unrelated-existing.upload'), 'unknown-upload', 'utf8')
  const backupDirectory = join(root, 'backup')
  const backup = await createBackup(sourceConfig, backupDirectory)
  assert.equal(backup.manifest.files.length, 3)
  assert.equal(backup.manifest.providerSecret?.bytes, 32)

  const targetConfig = loadAppConfig({ APP_MODE: 'team', ATELIER_DATA_DIR: join(root, 'clean-target'), ATELIER_EMBEDDED_WORKER: 'false' }, root)
  const restored = await restoreBackup(targetConfig, backupDirectory, { confirmed: true })
  assert.equal(restored.previousDirectory, undefined)
  assert.deepEqual(await readFile(resolve(targetConfig.dataDir, 'provider-secret.key')), secret)
  assert.equal(await readFile(resolve(targetConfig.storageDir, 'project-a', 'artifact.txt'), 'utf8'), 'restored-artifact-content')
  assert.equal(await readFile(resolve(targetConfig.storageDir, 'unrelated-existing.blob'), 'utf8'), 'unknown-blob')
  assert.equal(await readFile(resolve(targetConfig.storageDir, '.unrelated-existing.upload'), 'utf8'), 'unknown-upload')
  const restoredDatabase = new AppDatabase(targetConfig.databasePath)
  try {
    const restoredAuth = new AuthService(restoredDatabase)
    const restoredWorkspace = new WorkspaceService(restoredDatabase, restoredAuth)
    const restoredStorage = new LocalFileStorageService(restoredDatabase, restoredWorkspace, targetConfig.storageDir)
    assert.equal(restoredStorage.cleanupOrphanFiles(0), 0, '恢复后的陌生文件不属于当前实例，清理不能删除')
    assert.equal(await readFile(resolve(targetConfig.storageDir, 'unrelated-existing.blob'), 'utf8'), 'unknown-blob')
    assert.equal(await readFile(resolve(targetConfig.storageDir, '.unrelated-existing.upload'), 'utf8'), 'unknown-upload')
  } finally {
    restoredDatabase.close()
  }

  const targetApp = createApplication(targetConfig)
  const targetOrigin = await listen(targetApp)
  try {
    const response = await login(targetOrigin)
    assert.equal(response.status, 200)
    const body = await response.json() as { user: { username: string; isOwner: boolean } }
    assert.equal(body.user.username, 'linran')
    assert.equal(body.user.isOwner, true)
  } finally {
    await targetApp.close()
  }
})

test('S5 篡改备份在写入目标前被拒绝，未确认恢复不会修改数据', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'atelier-backup-tamper-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  const sourceConfig = loadAppConfig({ ATELIER_DATA_DIR: join(root, 'source') }, root)
  const database = new AppDatabase(sourceConfig.databasePath)
  database.close()
  await mkdir(sourceConfig.storageDir, { recursive: true })
  await writeFile(resolve(sourceConfig.storageDir, 'artifact.txt'), 'original', 'utf8')
  const backupDirectory = join(root, 'backup')
  await createBackup(sourceConfig, backupDirectory)
  await appendFile(resolve(backupDirectory, 'files', 'artifact.txt'), '-tampered', 'utf8')

  const targetConfig = loadAppConfig({ ATELIER_DATA_DIR: join(root, 'target') }, root)
  await mkdir(targetConfig.dataDir, { recursive: true })
  await writeFile(resolve(targetConfig.dataDir, 'marker.txt'), 'unchanged', 'utf8')
  await assert.rejects(restoreBackup(targetConfig, backupDirectory, { confirmed: false }), /--yes/)
  await assert.rejects(restoreBackup(targetConfig, backupDirectory, { confirmed: true }), /SHA-256/)
  assert.equal(await readFile(resolve(targetConfig.dataDir, 'marker.txt'), 'utf8'), 'unchanged')
})

test('P2 恢复拒绝指向存储目录外的数据库文件引用', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'atelier-backup-key-containment-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  const backup = await readyFileBackup(root)
  const database = new DatabaseSync(resolve(backup.directory, 'atelier.sqlite'))
  try {
    database.prepare('UPDATE stored_files SET storage_key = ? WHERE id = ?').run('../outside-secret.txt', backup.fileId)
  } finally {
    database.close()
  }
  await refreshDatabaseRecord(backup.directory)
  const target = loadAppConfig({ ATELIER_DATA_DIR: join(root, 'target') }, root)
  await mkdir(target.dataDir, { recursive: true })
  await writeFile(resolve(target.dataDir, 'marker.txt'), 'unchanged', 'utf8')
  await assert.rejects(restoreBackup(target, backup.directory, { confirmed: true }), /存储路径|越出/)
  assert.equal(await readFile(resolve(target.dataDir, 'marker.txt'), 'utf8'), 'unchanged')
})

test('P2 恢复拒绝缺失或大小不符的 ready 文件实体', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'atelier-backup-file-reference-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  const backup = await readyFileBackup(root)
  const manifestPath = resolve(backup.directory, 'manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { files: Array<{ path: string }> }
  const [file] = manifest.files
  assert.ok(file)
  manifest.files = []
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
  await rm(resolve(backup.directory, 'files', file.path))
  const target = loadAppConfig({ ATELIER_DATA_DIR: join(root, 'target') }, root)
  await mkdir(target.dataDir, { recursive: true })
  await writeFile(resolve(target.dataDir, 'marker.txt'), 'unchanged', 'utf8')
  await assert.rejects(restoreBackup(target, backup.directory, { confirmed: true }), /文件引用|缺少/)
  assert.equal(await readFile(resolve(target.dataDir, 'marker.txt'), 'utf8'), 'unchanged')
})


test('P2-1 自定义文件目录完整恢复并通过真实 HTTP 下载', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'atelier-backup-custom-storage-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  const sourceConfig = loadAppConfig({
    APP_MODE: 'team', ATELIER_DATA_DIR: join(root, 'source-data'),
    ATELIER_STORAGE_DIR: join(root, 'source-files'), ATELIER_EMBEDDED_WORKER: 'false',
  }, root)
  const sourceDatabase = new AppDatabase(sourceConfig.databasePath)
  let fileId = ''
  try {
    const auth = new AuthService(sourceDatabase)
    const workspace = new WorkspaceService(sourceDatabase, auth)
    const admin = (await auth.setup({ username: 'linran', displayName: '林然', password: 'atelier-backup-pass' })).user
    const project = workspace.createProject(admin, { name: '自定义目录恢复' })
    const storage = new LocalFileStorageService(sourceDatabase, workspace, sourceConfig.storageDir)
    const session = storage.prepare(admin, { fileName: 'custom.txt', mimeType: 'text/plain', size: 15, projectId: project.id })
    fileId = session.uploadId
    storage.writeContent(admin, fileId, Buffer.from('custom-restored'))
    storage.complete(admin, fileId)
  } finally {
    sourceDatabase.close()
  }
  const backupDirectory = join(root, 'backup')
  const backup = await createBackup(sourceConfig, backupDirectory)
  assert.equal(backup.manifest.storage?.directory, sourceConfig.storageDir)
  assert.equal(backup.manifest.storage?.relativeToDataDirectory, null)

  const targetConfig = loadAppConfig({
    APP_MODE: 'team', ATELIER_DATA_DIR: join(root, 'target-data'),
    ATELIER_STORAGE_DIR: join(root, 'target-files'), ATELIER_EMBEDDED_WORKER: 'false',
  }, root)
  await mkdir(targetConfig.dataDir, { recursive: true })
  await mkdir(targetConfig.storageDir, { recursive: true })
  await writeFile(resolve(targetConfig.dataDir, 'old-data.txt'), 'old-data')
  await writeFile(resolve(targetConfig.storageDir, 'old-file.txt'), 'old-file')
  const restored = await restoreBackup(targetConfig, backupDirectory, { confirmed: true })
  assert.equal(restored.storageDirectory, targetConfig.storageDir)
  assert.equal(restored.restoredFiles, 1)
  assert.equal(await readFile(resolve(targetConfig.storageDir, `${fileId}.blob`), 'utf8'), 'custom-restored')
  await assert.rejects(readFile(resolve(targetConfig.dataDir, 'files', `${fileId}.blob`)), '文件不能静默放入默认目录')
  assert.ok(restored.previousDirectory)
  assert.ok(restored.previousStorageDirectory)
  assert.equal(await readFile(resolve(restored.previousDirectory, 'old-data.txt'), 'utf8'), 'old-data')
  assert.equal(await readFile(resolve(restored.previousStorageDirectory, 'old-file.txt'), 'utf8'), 'old-file')

  const application = createApplication(targetConfig)
  const origin = await listen(application)
  try {
    const loginResponse = await login(origin)
    assert.equal(loginResponse.status, 200)
    const cookie = loginResponse.headers.get('set-cookie')?.split(';', 1)[0]
    assert.ok(cookie)
    const download = await fetch(`${origin}/api/storage/files/${fileId}/content`, { headers: { Cookie: cookie } })
    assert.equal(download.status, 200)
    assert.equal(await download.text(), 'custom-restored')
  } finally {
    await application.close()
  }
})


test('P1 在线备份与项目删除交错时仍保留快照文件并可完整恢复', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'atelier-online-backup-delete-'))
  const sourceConfig = loadAppConfig({
    APP_MODE: 'team', ATELIER_DATA_DIR: join(root, 'source-data'), ATELIER_EMBEDDED_WORKER: 'false',
  }, root)
  const database = new AppDatabase(sourceConfig.databasePath)
  const originalLstat = fsPromises.lstat
  t.after(async () => {
    fsPromises.lstat = originalLstat
    syncBuiltinESMExports()
    database.close()
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const auth = new AuthService(database)
  const workspace = new WorkspaceService(database, auth)
  const admin = (await auth.setup({ username: 'linran', displayName: '林然', password: 'atelier-backup-pass' })).user
  const project = workspace.createProject(admin, { name: '备份期间删除项目' })
  const storage = new LocalFileStorageService(database, workspace, sourceConfig.storageDir)
  const content = Buffer.from('only copy of ready user artifact')
  const session = storage.prepare(admin, { fileName: 'ready.txt', mimeType: 'text/plain', size: content.byteLength, projectId: project.id })
  storage.writeContent(admin, session.uploadId, content)
  storage.complete(admin, session.uploadId)
  const sourceFile = resolve(sourceConfig.storageDir, `${session.uploadId}.blob`)
  const backupDirectory = join(root, 'online-backup')
  let interleaved = false
  fsPromises.lstat = (async function(path: Parameters<typeof originalLstat>[0], options?: Parameters<typeof originalLstat>[1]) {
    const result = await originalLstat(path, options)
    if (!interleaved && resolve(String(path)) === resolve(backupDirectory, 'atelier.sqlite')) {
      interleaved = true
      workspace.deleteProject(admin, project.id)
      assert.equal(storage.cleanupOrphanFiles(0), 0, '备份保护期间必须延迟实体回收')
      assert.equal(existsSync(sourceFile), true)
    }
    return result
  }) as typeof fsPromises.lstat
  syncBuiltinESMExports()

  const backup = await createBackup(sourceConfig, backupDirectory)
  assert.equal(interleaved, true)
  assert.equal(backup.manifest.files.length, 1)
  assert.equal(backup.manifest.files[0]?.path, `${session.uploadId}.blob`)
  assert.equal(await readFile(resolve(backupDirectory, 'files', `${session.uploadId}.blob`), 'utf8'), content.toString())

  const targetConfig = loadAppConfig({
    APP_MODE: 'team', ATELIER_DATA_DIR: join(root, 'target-data'), ATELIER_EMBEDDED_WORKER: 'false',
  }, root)
  const restored = await restoreBackup(targetConfig, backupDirectory, { confirmed: true })
  assert.equal(restored.restoredFiles, 1)
  assert.equal(await readFile(resolve(targetConfig.storageDir, `${session.uploadId}.blob`), 'utf8'), content.toString())
  const restoredDatabase = new AppDatabase(targetConfig.databasePath)
  try {
    const row = restoredDatabase.connection.prepare("SELECT status FROM stored_files WHERE id = ?").get(session.uploadId) as { status: string }
    assert.equal(row.status, 'ready', '恢复后的数据库必须对应删除前快照')
  } finally {
    restoredDatabase.close()
  }

  assert.equal(storage.cleanupOrphanFiles(0), 1, '保护释放后，源目录中的已删除对象可正常回收')
  assert.equal(existsSync(sourceFile), false)
})
