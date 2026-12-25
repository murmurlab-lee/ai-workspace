import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import { join } from 'node:path'
import test from 'node:test'
import { AuthService } from '../auth/service.ts'
import { AppDatabase } from '../db/index.ts'
import { WorkspaceService } from '../workspace/service.ts'
import { LocalFileStorageService } from './service.ts'

test('本地文件真实写入、完成、项目授权下载并可跨重启恢复', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-storage-'))
  const databasePath = join(directory, 'atelier.sqlite')
  let database = new AppDatabase(databasePath)
  try {
    const auth = new AuthService(database)
    const workspace = new WorkspaceService(database, auth)
    const admin = (await auth.setup({ username: 'admin', displayName: '管理员', password: 'atelier-pass' })).user
    const member = await workspace.createMember(admin, { username: 'member', displayName: '项目成员', password: 'atelier-pass' })
    const outsider = await workspace.createMember(admin, { username: 'outsider', displayName: '外部成员', password: 'atelier-pass' })
    const project = workspace.createProject(admin, { name: '南山书院', memberIds: [member.id] })
    const storage = new LocalFileStorageService(database, workspace, join(directory, 'files'))
    const content = Buffer.from('atelier local file', 'utf8')
    const session = storage.prepare(admin, {
      fileName: '../../设计输入.txt', mimeType: 'text/plain', size: content.byteLength, projectId: project.id,
    })
    assert.equal(session.mode, 'local-upload')
    assert.equal(session.fileRef.fileName, '设计输入.txt')
    assert.throws(() => storage.complete(admin, session.uploadId), /尚未上传完成/)
    assert.throws(() => storage.writeContent(outsider, session.uploadId, content), /没有访问权限/)
    storage.writeContent(admin, session.uploadId, content)
    const completed = storage.complete(admin, session.uploadId)
    assert.equal(completed.storage, 'local')
    assert.equal(storage.complete(admin, session.uploadId).id, completed.id)
    assert.equal(readFileSync(storage.download(member, completed.id).path, 'utf8'), content.toString('utf8'))
    assert.throws(() => storage.download(outsider, completed.id), /没有访问权限/)

    writeFileSync(join(directory, 'outside-secret.txt'), '不能读取', 'utf8')
    database.connection.prepare('UPDATE stored_files SET storage_key = ? WHERE id = ?').run('../outside-secret.txt', completed.id)
    assert.throws(() => storage.download(member, completed.id), /存储路径|越出/, '异常 storage key 不能读取存储目录外文件')
    database.connection.prepare('UPDATE stored_files SET storage_key = ? WHERE id = ?').run(`${completed.id}.blob`, completed.id)

    database.close()
    database = new AppDatabase(databasePath)
    const restoredAuth = new AuthService(database)
    const restoredWorkspace = new WorkspaceService(database, restoredAuth)
    const restoredStorage = new LocalFileStorageService(database, restoredWorkspace, join(directory, 'files'))
    const restoredMember = restoredAuth.getUser(member.id)
    assert.ok(restoredMember)
    assert.equal(readFileSync(restoredStorage.download(restoredMember, completed.id).path, 'utf8'), content.toString('utf8'))
  } finally {
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})


test('流式上传执行硬字节上限、配额、并发、过期和重复完成约束', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-storage-limits-'))
  const database = new AppDatabase(join(directory, 'atelier.sqlite'))
  try {
    const auth = new AuthService(database)
    const workspace = new WorkspaceService(database, auth)
    const admin = (await auth.setup({ username: 'admin', displayName: '管理员', password: 'atelier-pass' })).user
    const project = workspace.createProject(admin, { name: '上传限制', memberIds: [] })
    const storage = new LocalFileStorageService(database, workspace, join(directory, 'files'), {
      maxFileBytes: 16, maxPendingUploadsPerUser: 4, maxPendingUploadBytesPerUser: 20, maxActiveUploadsPerUser: 1,
    })
    const prepare = (fileName: string, size: number) => storage.prepare(admin, { fileName, mimeType: 'application/octet-stream', size, projectId: project.id })

    const oversized = prepare('oversized.bin', 16)
    await assert.rejects(() => storage.writeContentStream(admin, oversized.uploadId, Readable.from([Buffer.alloc(17)])), /字节上限/)
    assert.throws(() => storage.complete(admin, oversized.uploadId), /尚未上传完成/)
    assert.equal(existsSync(join(directory, 'files', `${oversized.uploadId}.blob`)), false)

    const mismatched = prepare('mismatched.bin', 1)
    assert.throws(() => prepare('quota.bin', 4), /总容量超限/)
    await assert.rejects(() => storage.writeContentStream(admin, mismatched.uploadId, Readable.from([Buffer.from([1, 2])])), /大小不一致/)
    assert.throws(() => storage.complete(admin, mismatched.uploadId), /尚未上传完成/)

    database.connection.prepare('UPDATE stored_files SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), oversized.uploadId)
    await assert.rejects(() => storage.writeContentStream(admin, oversized.uploadId, Readable.from([Buffer.alloc(16)])), /已过期/)
    assert.equal(database.connection.prepare('SELECT id FROM stored_files WHERE id = ?').get(oversized.uploadId), undefined)

    const valid = prepare('valid.bin', 4)
    await storage.writeContentStream(admin, valid.uploadId, Readable.from([Buffer.from([1, 2]), Buffer.from([3, 4])]))
    const completed = storage.complete(admin, valid.uploadId)
    assert.equal(storage.complete(admin, valid.uploadId).id, completed.id)
    assert.deepEqual(readFileSync(storage.download(admin, valid.uploadId).path), Buffer.from([1, 2, 3, 4]))

    const first = prepare('concurrent-a.bin', 4)
    const second = prepare('concurrent-b.bin', 1)
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    async function* slowContent() {
      yield Buffer.from([1])
      await gate
      yield Buffer.from([2, 3, 4])
    }
    const writing = storage.writeContentStream(admin, first.uploadId, slowContent())
    await assert.rejects(() => storage.writeContentStream(admin, second.uploadId, Readable.from([Buffer.from([9])])), /同时进行的上传过多/)
    release()
    await writing
    assert.equal(storage.complete(admin, first.uploadId).size, 4)
  } finally {
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})


test('ready 成果执行长期总容量硬上限，并在完成事务中重新检查', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-storage-total-'))
  const database = new AppDatabase(join(directory, 'atelier.sqlite'))
  try {
    const auth = new AuthService(database)
    const workspace = new WorkspaceService(database, auth)
    const admin = (await auth.setup({ username: 'admin', displayName: '管理员', password: 'atelier-pass' })).user
    const project = workspace.createProject(admin, { name: '总容量', memberIds: [] })
    const storage = new LocalFileStorageService(database, workspace, join(directory, 'files'), {
      maxFileBytes: 16, maxPendingUploadsPerUser: 8, maxPendingUploadBytesPerUser: 32, maxTotalBytes: 8,
    })
    const prepare = (fileName: string, size: number) => storage.prepare(admin, {
      fileName, mimeType: 'application/octet-stream', size, projectId: project.id,
    })

    const ready = prepare('ready.bin', 4)
    storage.writeContent(admin, ready.uploadId, Buffer.alloc(4, 1))
    storage.complete(admin, ready.uploadId)
    const reserved = prepare('reserved.bin', 4)
    assert.throws(() => prepare('over-reserved.bin', 1), /存储总容量/)

    // 模拟旧数据或另一写入者在预登记后改变待完成记录，完成时仍必须重新检查 ready 总量。
    const changed = prepare('changed.bin', 0)
    database.connection.prepare('UPDATE stored_files SET size = 4 WHERE id = ?').run(changed.uploadId)
    storage.writeContent(admin, changed.uploadId, Buffer.alloc(4, 2))
    storage.complete(admin, changed.uploadId)
    storage.writeContent(admin, reserved.uploadId, Buffer.alloc(4, 3))
    assert.throws(() => storage.complete(admin, reserved.uploadId), /存储总容量/)
    assert.equal(database.connection.prepare('SELECT status FROM stored_files WHERE id = ?').get(reserved.uploadId)?.status, 'pending')
    assert.throws(() => prepare('after-cap.bin', 0), /存储总容量/)
  } finally {
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})

test('孤儿清理只处理有持久所有权的旧残留，并保护有效、近期、陌生或活跃上传文件', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-storage-orphans-'))
  const database = new AppDatabase(join(directory, 'atelier.sqlite'))
  let releaseWriting: () => void = () => undefined
  let writing: Promise<void> | undefined
  try {
    const auth = new AuthService(database)
    const workspace = new WorkspaceService(database, auth)
    const admin = (await auth.setup({ username: 'admin', displayName: '管理员', password: 'atelier-pass' })).user
    const project = workspace.createProject(admin, { name: '孤儿清理', memberIds: [] })
    const filesDir = join(directory, 'files')
    const storage = new LocalFileStorageService(database, workspace, filesDir)
    const ready = storage.prepare(admin, { fileName: 'ready.bin', mimeType: 'application/octet-stream', size: 1, projectId: project.id })
    storage.writeContent(admin, ready.uploadId, Buffer.from([1]))
    storage.complete(admin, ready.uploadId)
    const pending = storage.prepare(admin, { fileName: 'pending.bin', mimeType: 'application/octet-stream', size: 1, projectId: project.id })
    const pendingPath = join(filesDir, `${pending.uploadId}.blob`)
    writeFileSync(pendingPath, Buffer.from([2]))

    const abandoned = storage.prepare(admin, { fileName: 'abandoned.bin', mimeType: 'application/octet-stream', size: 1, projectId: project.id })
    const abandonedPath = join(filesDir, `${abandoned.uploadId}.blob`)
    const abandonedTemporaryPath = join(filesDir, `.${abandoned.uploadId}.upload`)
    database.connection.prepare('DELETE FROM stored_files WHERE id = ?').run(abandoned.uploadId)

    const recentPath = join(filesDir, 'recent.blob')
    const unrelatedBlobPath = join(filesDir, 'unrelated-existing.blob')
    const unrelatedTemporaryPath = join(filesDir, '.unrelated-existing.upload')
    const unrelatedPath = join(filesDir, 'notes.txt')
    for (const path of [abandonedPath, abandonedTemporaryPath, recentPath, unrelatedBlobPath, unrelatedTemporaryPath, unrelatedPath]) {
      writeFileSync(path, 'residue')
    }
    const old = new Date(Date.now() - 60_000)
    for (const path of [pendingPath, abandonedPath, abandonedTemporaryPath, unrelatedBlobPath, unrelatedTemporaryPath]) utimesSync(path, old, old)

    const gate = new Promise<void>((resolve) => { releaseWriting = resolve })
    const active = storage.prepare(admin, { fileName: 'active.bin', mimeType: 'application/octet-stream', size: 2, projectId: project.id })
    async function* content() {
      yield Buffer.from([3])
      await gate
      yield Buffer.from([4])
    }
    writing = storage.writeContentStream(admin, active.uploadId, content())
    const activeTemporaryPath = join(filesDir, `.${active.uploadId}.upload`)
    for (let attempt = 0; attempt < 200 && !existsSync(activeTemporaryPath); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.equal(existsSync(activeTemporaryPath), true)
    utimesSync(activeTemporaryPath, old, old)

    const removed = storage.cleanupOrphanFiles(1_000)
    assert.equal(removed, 2)
    assert.equal(existsSync(abandonedPath), false)
    assert.equal(existsSync(abandonedTemporaryPath), false)
    assert.equal(existsSync(recentPath), true, '未登记文件即使在宽限期外也不能删除')
    assert.equal(existsSync(unrelatedBlobPath), true, '不能凭 .blob 后缀推断文件归属')
    assert.equal(existsSync(unrelatedTemporaryPath), true, '不能凭 .upload 后缀推断文件归属')
    assert.equal(existsSync(unrelatedPath), true, '不删除非工作台管理的文件')
    assert.equal(readFileSync(pendingPath)[0], 2, '有数据库引用的待上传文件不能删除')
    assert.equal(readFileSync(storage.download(admin, ready.uploadId).path)[0], 1)
    assert.equal(existsSync(activeTemporaryPath), true, '活跃上传临时文件不能删除')
    releaseWriting()
    await writing
    storage.complete(admin, active.uploadId)
  } finally {
    releaseWriting()
    await writing?.catch(() => undefined)
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})


test('项目删除后的立即清理只删除本实例登记的文件', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-storage-project-delete-'))
  const database = new AppDatabase(join(directory, 'atelier.sqlite'))
  try {
    const auth = new AuthService(database)
    const workspace = new WorkspaceService(database, auth)
    const admin = (await auth.setup({ username: 'admin', displayName: '管理员', password: 'atelier-pass' })).user
    const project = workspace.createProject(admin, { name: '文件归属', memberIds: [] })
    const filesDir = join(directory, 'files')
    const storage = new LocalFileStorageService(database, workspace, filesDir)
    const upload = storage.prepare(admin, { fileName: 'owned.txt', mimeType: 'text/plain', size: 5, projectId: project.id })
    storage.writeContent(admin, upload.uploadId, Buffer.from('owned'))
    storage.complete(admin, upload.uploadId)
    const ownedPath = join(filesDir, `${upload.uploadId}.blob`)
    const unrelatedBlob = join(filesDir, 'unrelated-existing.blob')
    const unrelatedUpload = join(filesDir, '.unrelated-existing.upload')
    writeFileSync(unrelatedBlob, 'keep-blob')
    writeFileSync(unrelatedUpload, 'keep-upload')

    workspace.deleteProject(admin, project.id)
    assert.equal(storage.cleanupOrphanFiles(0), 1)
    assert.equal(existsSync(ownedPath), false, '项目删除后，本实例拥有且已失去引用的文件可以清理')
    assert.equal(readFileSync(unrelatedBlob, 'utf8'), 'keep-blob')
    assert.equal(readFileSync(unrelatedUpload, 'utf8'), 'keep-upload')
    assert.equal((database.connection.prepare('SELECT COUNT(*) AS count FROM storage_object_ownership').get() as { count: number }).count, 0)
  } finally {
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})


test('P2 上传途中删除项目会回滚最终实体，活动上传与正常上传互不误删', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-storage-active-delete-'))
  const database = new AppDatabase(join(directory, 'atelier.sqlite'))
  let release: () => void = () => undefined
  let writing: Promise<void> | undefined
  try {
    const auth = new AuthService(database)
    const workspace = new WorkspaceService(database, auth)
    const admin = (await auth.setup({ username: 'admin', displayName: '管理员', password: 'atelier-pass' })).user
    const project = workspace.createProject(admin, { name: '上传中删除', memberIds: [] })
    const unrelated = workspace.createProject(admin, { name: '无关项目', memberIds: [] })
    const filesDir = join(directory, 'files')
    const storage = new LocalFileStorageService(database, workspace, filesDir)
    const content = Buffer.from('completed after project deletion')
    const session = storage.prepare(admin, { fileName: 'payload.txt', mimeType: 'text/plain', size: content.byteLength, projectId: project.id })
    const id = session.uploadId
    const blob = join(filesDir, `${id}.blob`)
    const temporary = join(filesDir, `.${id}.upload`)
    const gate = new Promise<void>((resolve) => { release = resolve })
    async function* slowContent() {
      yield content.subarray(0, 5)
      await gate
      yield content.subarray(5)
    }
    writing = storage.writeContentStream(admin, id, slowContent())
    for (let attempt = 0; attempt < 100 && !existsSync(temporary); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    assert.equal(existsSync(temporary), true)

    workspace.deleteProject(admin, unrelated.id)
    assert.equal(existsSync(temporary), true, '删除无关项目不得影响活动上传')
    workspace.deleteProject(admin, project.id)
    assert.equal(storage.cleanupOrphanFiles(0), 0, '活动上传期间不能回收即将更名的最终 blob')
    release()
    await assert.rejects(() => writing!, (reason: unknown) => {
      assert.equal((reason as { status?: number }).status, 409)
      assert.match((reason as Error).message, /已回滚/)
      return true
    })
    writing = undefined
    assert.equal(existsSync(temporary), false)
    assert.equal(existsSync(blob), false)
    assert.equal(database.connection.prepare('SELECT id FROM stored_files WHERE id = ?').get(id), undefined)
    assert.equal(database.connection.prepare('SELECT storage_key FROM storage_object_ownership WHERE storage_key IN (?, ?)').get(`${id}.blob`, `.${id}.upload`), undefined)
    assert.equal(storage.cleanupOrphanFiles(0), 0)
    const restarted = new LocalFileStorageService(database, workspace, filesDir)
    assert.equal(restarted.cleanupOrphanFiles(0), 0, '重启清理也不能再发现无归属实体')

    const retainedProject = workspace.createProject(admin, { name: '正常上传', memberIds: [] })
    const valid = storage.prepare(admin, { fileName: 'valid.txt', mimeType: 'text/plain', size: 4, projectId: retainedProject.id })
    await storage.writeContentStream(admin, valid.uploadId, Readable.from([Buffer.from('safe')]))
    assert.equal(readFileSync(storage.download(admin, storage.complete(admin, valid.uploadId).id).path, 'utf8'), 'safe')
  } finally {
    release()
    await writing?.catch(() => undefined)
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})
