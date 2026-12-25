import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { basename, resolve, sep } from 'node:path'
import type { Member } from '../../src/features/members/types.ts'
import type { Job } from '../../src/features/jobs/types.ts'
import type { FileRef, PrepareUploadInput, UploadSession } from '../../src/storage/types.ts'
import type { AppDatabase } from '../db/index.ts'
import { hasActiveBackupProtection } from '../backup-protection.ts'
import { HttpError } from '../http.ts'
import type { WorkspaceService } from '../workspace/service.ts'

export const MAX_LOCAL_FILE_BYTES = 100 * 1024 * 1024
export const MAX_LOCAL_STORAGE_BYTES = 2 * 1024 * 1024 * 1024
const ORPHAN_FILE_GRACE_MS = 24 * 60 * 60 * 1000
const UPLOAD_SESSION_MS = 15 * 60 * 1000
const MAX_PENDING_UPLOADS_PER_USER = 8
const MAX_PENDING_UPLOAD_BYTES_PER_USER = 200 * 1024 * 1024
const MAX_ACTIVE_UPLOADS_PER_USER = 2

interface StoredFileRow {
  id: string
  project_id: string
  owner_id: string
  job_id: string | null
  file_name: string
  mime_type: string
  size: number
  storage_key: string
  status: 'pending' | 'ready'
  created_at: string
  updated_at: string
  expires_at: string
}

export interface LocalStorageLimits {
  maxFileBytes?: number
  maxTotalBytes?: number
  maxPendingUploadsPerUser?: number
  maxPendingUploadBytesPerUser?: number
  maxActiveUploadsPerUser?: number
}

function cleanFileName(value: unknown) {
  if (typeof value !== 'string') throw new HttpError(400, '文件名无效。')
  // 明确移除文件名中的 ASCII 控制字符，避免路径与日志注入。
  // eslint-disable-next-line no-control-regex
  const normalized = basename(value.replaceAll('\\', '/')).replace(/[\x00-\x1F\x7F]/g, '').trim()
  if (!normalized || normalized === '.' || normalized === '..') throw new HttpError(400, '文件名无效。')
  if (normalized.length > 255) throw new HttpError(400, '文件名不能超过 255 个字符。')
  return normalized
}

function cleanMimeType(value: unknown) {
  const mimeType = typeof value === 'string' && value.trim() ? value.trim() : 'application/octet-stream'
  if (mimeType.length > 200 || /[\r\n]/.test(mimeType)) throw new HttpError(400, '文件类型无效。')
  return mimeType
}

export class LocalFileStorageService {
  private readonly database: AppDatabase
  private readonly workspace: WorkspaceService
  private readonly storageDir: string
  private readonly maxFileBytes: number
  private readonly maxTotalBytes: number
  private readonly maxPendingUploadsPerUser: number
  private readonly maxPendingUploadBytesPerUser: number
  private readonly maxActiveUploadsPerUser: number
  private readonly activeUploads = new Map<string, string>()

  constructor(database: AppDatabase, workspace: WorkspaceService, storageDir: string, limits: LocalStorageLimits = {}) {
    this.database = database
    this.workspace = workspace
    this.storageDir = storageDir
    this.maxFileBytes = limits.maxFileBytes ?? MAX_LOCAL_FILE_BYTES
    this.maxTotalBytes = limits.maxTotalBytes ?? MAX_LOCAL_STORAGE_BYTES
    this.maxPendingUploadsPerUser = limits.maxPendingUploadsPerUser ?? MAX_PENDING_UPLOADS_PER_USER
    this.maxPendingUploadBytesPerUser = limits.maxPendingUploadBytesPerUser ?? MAX_PENDING_UPLOAD_BYTES_PER_USER
    this.maxActiveUploadsPerUser = limits.maxActiveUploadsPerUser ?? MAX_ACTIVE_UPLOADS_PER_USER
  }

  private row(id: string) {
    return this.database.connection.prepare('SELECT * FROM stored_files WHERE id = ?').get(id) as unknown as StoredFileRow | undefined
  }

  private requireRow(actor: Member, id: string, ownerOnly = false) {
    const row = this.row(id)
    if (!row || !this.workspace.canAccessProject(actor, row.project_id) || (ownerOnly && row.owner_id !== actor.id)) {
      throw new HttpError(404, '文件不存在，或你没有访问权限。')
    }
    return row
  }

  private fileRef(row: StoredFileRow): FileRef {
    return { id: row.id, fileName: row.file_name, mimeType: row.mime_type, size: row.size, storage: 'local' }
  }

  private containedPath(key: string) {
    const root = resolve(this.storageDir)
    const path = resolve(root, key)
    if (path === root || !path.startsWith(`${root}${sep}`)) throw new HttpError(409, '文件存储路径无效，不能越出成果存储目录。')
    return path
  }

  private temporaryPath(id: string) {
    return this.containedPath(`.${id}.upload`)
  }

  private destinationPath(row: StoredFileRow) {
    return this.containedPath(row.storage_key)
  }

  private removeOwnedFile(storageKey: string) {
    const owned = this.database.connection.prepare('SELECT 1 AS present FROM storage_object_ownership WHERE storage_key = ?').get(storageKey)
    if (!owned) return false
    rmSync(this.containedPath(storageKey), { force: true })
    this.database.connection.prepare('DELETE FROM storage_object_ownership WHERE storage_key = ?').run(storageKey)
    return true
  }

  private assertTotalCapacity(database: AppDatabase['connection'], additionalBytes: number, includePending: boolean) {
    const bytes = database.prepare(`SELECT
      COALESCE(SUM(CASE WHEN status = 'ready' THEN size ELSE 0 END), 0) AS ready_bytes,
      COALESCE(SUM(CASE WHEN status = 'pending' THEN size ELSE 0 END), 0) AS pending_bytes
      FROM stored_files`).get() as unknown as { ready_bytes: number; pending_bytes: number }
    const reservedBytes = bytes.ready_bytes + (includePending ? bytes.pending_bytes : 0) + additionalBytes
    if (reservedBytes > this.maxTotalBytes) {
      throw new HttpError(507, '本地存储总容量不足，请清理成果或联系管理员调整 ATELIER_STORAGE_MAX_BYTES。')
    }
  }

  private removeUpload(row: StoredFileRow) {
    const removed = this.database.connection.prepare("DELETE FROM stored_files WHERE id = ? AND status = 'pending'").run(row.id)
    if (!removed.changes) return
    this.removeOwnedFile(row.storage_key)
    this.removeOwnedFile(`.${row.id}.upload`)
  }

  private rollbackWrittenContent(row: StoredFileRow) {
    // 项目删除会级联移除数据库行与 ownership；这里按本次会话的固定 UUID 路径回滚，
    // 不依赖仍然存在的数据库引用，也不按后缀猜测或删除陌生文件。
    rmSync(this.temporaryPath(row.id), { force: true })
    rmSync(this.destinationPath(row), { force: true })
    this.database.connection.prepare('DELETE FROM storage_object_ownership WHERE storage_key IN (?, ?)')
      .run(row.storage_key, `.${row.id}.upload`)
  }

  private commitWrittenContent(row: StoredFileRow) {
    const updated = this.database.connection.prepare("UPDATE stored_files SET updated_at = ? WHERE id = ? AND status = 'pending'")
      .run(new Date().toISOString(), row.id)
    if (updated.changes) return
    this.rollbackWrittenContent(row)
    throw new HttpError(409, '项目或上传会话已删除，本次文件内容已回滚。')
  }

  cleanupExpired() {
    const rows = this.database.connection.prepare("SELECT * FROM stored_files WHERE status = 'pending' AND expires_at <= ?").all(new Date().toISOString()) as unknown as StoredFileRow[]
    let removed = 0
    for (const row of rows) {
      if (!this.activeUploads.has(row.id)) {
        this.removeUpload(row)
        removed += 1
      }
    }
    return removed + this.cleanupOrphanFiles()
  }

  cleanupOrphanFiles(graceMs = ORPHAN_FILE_GRACE_MS) {
    // 在线备份先固定数据库快照，再复制对应实体。整个窗口内延迟物理回收，
    // 项目仍可删除逻辑记录，但不能抽走快照已经引用的唯一文件副本。
    if (hasActiveBackupProtection(this.database.connection, this.storageDir)) return 0
    const rows = this.database.connection.prepare('SELECT id, storage_key, status FROM stored_files').all() as unknown as Pick<StoredFileRow, 'id' | 'storage_key' | 'status'>[]
    const referencedNames = new Set(rows.map((row) => row.storage_key))
    for (const row of rows) {
      if (row.status === 'pending') referencedNames.add(`.${row.id}.upload`)
    }
    const activeUploadNames = new Set([...this.activeUploads.keys()].flatMap((id) => [`.${id}.upload`, `${id}.blob`]))
    const owned = this.database.connection.prepare('SELECT storage_key FROM storage_object_ownership').all() as unknown as Array<{ storage_key: string }>
    const oldestAllowedMtime = Date.now() - graceMs
    let removed = 0
    for (const object of owned) {
      const key = object.storage_key
      if (referencedNames.has(key) || activeUploadNames.has(key)) continue
      let path: string
      try { path = this.containedPath(key) } catch { continue }
      if (!existsSync(path)) {
        this.database.connection.prepare('DELETE FROM storage_object_ownership WHERE storage_key = ?').run(key)
        continue
      }
      const stat = statSync(path)
      if (!stat.isFile() || stat.mtimeMs > oldestAllowedMtime) continue
      rmSync(path, { force: true })
      this.database.connection.prepare('DELETE FROM storage_object_ownership WHERE storage_key = ?').run(key)
      removed += 1
    }
    return removed
  }

  stats() {
    const row = this.database.connection.prepare(`SELECT
      COUNT(CASE WHEN status = 'ready' THEN 1 END) AS file_count,
      COALESCE(SUM(CASE WHEN status = 'ready' THEN size ELSE 0 END), 0) AS used_bytes,
      COUNT(CASE WHEN status = 'pending' THEN 1 END) AS pending_uploads
      FROM stored_files`).get() as unknown as { file_count: number; used_bytes: number; pending_uploads: number }
    return {
      fileCount: Number(row.file_count),
      usedBytes: Number(row.used_bytes),
      pendingUploads: Number(row.pending_uploads),
    }
  }

  prepare(actor: Member, input: PrepareUploadInput): UploadSession {
    const projectId = input.projectId
    if (!projectId || !this.workspace.canAccessProject(actor, projectId)) throw new HttpError(404, '项目不存在，或你没有访问权限。')
    const fileName = cleanFileName(input.fileName)
    const mimeType = cleanMimeType(input.mimeType)
    const size = Number(input.size)
    if (!Number.isSafeInteger(size) || size < 0 || size > this.maxFileBytes) throw new HttpError(413, `单个文件不能超过 ${Math.floor(this.maxFileBytes / 1024 / 1024)} MB。`)
    this.cleanupExpired()
    const id = randomUUID()
    const now = new Date()
    const createdAt = now.toISOString()
    const expiresAt = new Date(now.getTime() + UPLOAD_SESSION_MS).toISOString()
    this.database.transaction((database) => {
      this.assertTotalCapacity(database, size, true)
      const pending = database.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(size), 0) AS bytes FROM stored_files WHERE owner_id = ? AND status = 'pending'").get(actor.id) as unknown as { count: number; bytes: number }
      if (pending.count >= this.maxPendingUploadsPerUser) throw new HttpError(429, '待上传文件过多，请完成或等待旧上传会话过期。')
      if (pending.bytes + size > this.maxPendingUploadBytesPerUser) throw new HttpError(429, '待上传文件总容量超限，请完成或等待旧上传会话过期。')
      database.prepare(`INSERT INTO stored_files (
        id, project_id, owner_id, job_id, file_name, mime_type, size, storage_key, status, created_at, updated_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`)
        .run(id, projectId, actor.id, input.jobId ?? null, fileName, mimeType, size, `${id}.blob`, createdAt, createdAt, expiresAt)
      const ownership = database.prepare('INSERT INTO storage_object_ownership (storage_key, created_at) VALUES (?, ?)')
      ownership.run(`${id}.blob`, createdAt)
      ownership.run(`.${id}.upload`, createdAt)
    })
    const row = this.requireRow(actor, id)
    return {
      uploadId: id,
      mode: 'local-upload',
      uploadUrl: `/api/storage/uploads/${encodeURIComponent(id)}/content`,
      uploadMethod: 'PUT',
      uploadHeaders: { 'Content-Type': mimeType },
      expiresAt,
      fileRef: this.fileRef(row),
    }
  }

  authorizeUpload(actor: Member, id: string) {
    const row = this.requireRow(actor, id, true)
    if (row.status !== 'pending') throw new HttpError(409, '这个上传会话已经完成。')
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      if (!this.activeUploads.has(id)) this.removeUpload(row)
      throw new HttpError(410, '上传会话已过期，请重新选择文件。')
    }
    return { size: row.size }
  }

  writeContent(actor: Member, id: string, content: Buffer) {
    const row = this.requireRow(actor, id, true)
    this.authorizeUpload(actor, id)
    if (content.byteLength !== row.size) throw new HttpError(400, `文件大小不一致，应为 ${row.size} 字节。`)
    mkdirSync(this.storageDir, { recursive: true })
    const destination = this.destinationPath(row)
    const temporary = this.temporaryPath(id)
    let renamed = false
    try {
      writeFileSync(temporary, content, { flag: 'wx' })
      renameSync(temporary, destination)
      renamed = true
      this.commitWrittenContent(row)
    } catch (reason) {
      rmSync(temporary, { force: true })
      if (renamed) this.rollbackWrittenContent(row)
      throw reason
    }
  }

  async writeContentStream(actor: Member, id: string, source: AsyncIterable<Uint8Array>) {
    const row = this.requireRow(actor, id, true)
    this.authorizeUpload(actor, id)
    if (this.activeUploads.has(id)) throw new HttpError(409, '这个文件正在上传，请勿重复提交。')
    const activeForOwner = [...this.activeUploads.values()].filter((ownerId) => ownerId === actor.id).length
    if (activeForOwner >= this.maxActiveUploadsPerUser) throw new HttpError(429, '同时进行的上传过多，请等待当前上传完成。')
    this.activeUploads.set(id, actor.id)
    mkdirSync(this.storageDir, { recursive: true })
    const temporary = this.temporaryPath(id)
    let handle: Awaited<ReturnType<typeof open>> | undefined
    let size = 0
    let failure: HttpError | undefined
    let renamed = false
    try {
      handle = await open(temporary, 'wx')
      for await (const chunk of source) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        size += buffer.byteLength
        if (!failure && size > this.maxFileBytes) failure = new HttpError(413, '单个文件超过服务端字节上限。')
        else if (!failure && size > row.size) failure = new HttpError(400, `文件大小不一致，应为 ${row.size} 字节。`)
        if (failure) continue
        let offset = 0
        while (offset < buffer.byteLength) {
          const written = await handle.write(buffer, offset, buffer.byteLength - offset)
          offset += written.bytesWritten
        }
      }
      if (!failure && size !== row.size) failure = new HttpError(400, `文件大小不一致，应为 ${row.size} 字节。`)
      if (failure) throw failure
      await handle.close()
      handle = undefined
      renameSync(temporary, this.destinationPath(row))
      renamed = true
      this.commitWrittenContent(row)
    } catch (reason) {
      await handle?.close().catch(() => undefined)
      rmSync(temporary, { force: true })
      if (renamed) this.rollbackWrittenContent(row)
      throw reason
    } finally {
      this.activeUploads.delete(id)
    }
  }

  complete(actor: Member, id: string): FileRef {
    const row = this.requireRow(actor, id, true)
    if (row.status === 'ready') return this.fileRef(row)
    this.authorizeUpload(actor, id)
    const path = this.destinationPath(row)
    if (this.activeUploads.has(id) || !existsSync(path) || statSync(path).size !== row.size) throw new HttpError(409, '文件内容尚未上传完成。')
    this.database.transaction((database) => {
      const current = database.prepare("SELECT * FROM stored_files WHERE id = ? AND status = 'pending'").get(id) as unknown as StoredFileRow | undefined
      if (!current) throw new HttpError(409, '上传会话状态已经变化，请重新读取文件。')
      this.assertTotalCapacity(database, current.size, false)
      database.prepare("UPDATE stored_files SET status = 'ready', updated_at = ? WHERE id = ? AND status = 'pending'").run(new Date().toISOString(), id)
    })
    return this.fileRef(this.requireRow(actor, id))
  }

  authorizeJobUpload(actor: Member, jobId: string, id: string) {
    const row = this.requireRow(actor, id, true)
    if (row.job_id !== jobId) throw new HttpError(404, '上传会话不属于当前 Worker 任务。')
    return this.authorizeUpload(actor, id)
  }

  completeJobUpload(actor: Member, jobId: string, id: string) {
    const row = this.requireRow(actor, id, true)
    if (row.job_id !== jobId) throw new HttpError(404, '上传会话不属于当前 Worker 任务。')
    return this.complete(actor, id)
  }

  validateGeneratedFiles(actor: Member, job: Job, files: Readonly<Record<string, FileRef>>) {
    if (!files || typeof files !== 'object' || Array.isArray(files)) throw new HttpError(400, 'Worker 成果文件索引无效。')
    const definitions = new Map(job.manifestSnapshot.outputs.map((output) => [output.name, output]))
    for (const output of job.manifestSnapshot.outputs) {
      if (output.required && !files[output.name]) throw new HttpError(400, `Worker 缺少必需成果：${output.title}。`)
    }
    for (const [name, reference] of Object.entries(files)) {
      if (!definitions.has(name)) throw new HttpError(400, `Worker 成果 ${name} 不在 manifest 输出清单中。`)
      if (!reference || typeof reference !== 'object' || reference.storage !== 'local' || typeof reference.id !== 'string') {
        throw new HttpError(400, `Worker 成果 ${name} 的文件引用无效。`)
      }
      const row = this.requireRow(actor, reference.id, true)
      if (row.job_id !== job.id || row.project_id !== job.projectId || row.status !== 'ready') {
        throw new HttpError(400, `Worker 成果 ${name} 不属于当前任务，或上传尚未完成。`)
      }
      if (reference.fileName !== row.file_name || reference.mimeType !== row.mime_type || reference.size !== row.size) {
        throw new HttpError(400, `Worker 成果 ${name} 的文件元数据与服务端记录不一致。`)
      }
    }
  }

  download(actor: Member, id: string) {
    const row = this.requireRow(actor, id)
    if (row.status !== 'ready') throw new HttpError(404, '文件尚未完成上传。')
    const path = this.destinationPath(row)
    if (!existsSync(path) || !statSync(path).isFile()) throw new HttpError(404, '文件内容不存在。')
    return { path, fileName: row.file_name, mimeType: row.mime_type, size: row.size }
  }
}
