import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { AppConfig } from './config.ts'

const BACKUP_PROTECTION_MS = 60_000
const BACKUP_RENEWAL_MS = 15_000

/**
 * 在线备份 CLI 与应用通常位于不同进程。数据库中的短租约让项目删除后的
 * 实体回收在完整备份窗口内延期；进程崩溃后租约自动过期，不会永久关闭 GC。
 */
export function acquireBackupProtection(config: AppConfig) {
  const database = new DatabaseSync(config.databasePath)
  database.exec('PRAGMA busy_timeout = 5000;')
  const id = randomUUID()
  const storageDir = resolve(config.storageDir)
  const now = new Date()
  const renew = () => {
    const expiresAt = new Date(Date.now() + BACKUP_PROTECTION_MS).toISOString()
    const updated = database.prepare('UPDATE backup_protection_leases SET expires_at = ? WHERE id = ?').run(expiresAt, id)
    if (!updated.changes) throw new Error('在线备份保护租约已失效，请重新执行备份。')
  }
  try {
    database.exec('BEGIN IMMEDIATE')
    try {
      database.prepare('DELETE FROM backup_protection_leases WHERE expires_at <= ?').run(now.toISOString())
      database.prepare('INSERT INTO backup_protection_leases (id, storage_dir, created_at, expires_at) VALUES (?, ?, ?, ?)')
        .run(id, storageDir, now.toISOString(), new Date(now.getTime() + BACKUP_PROTECTION_MS).toISOString())
      database.exec('COMMIT')
    } catch (reason) {
      database.exec('ROLLBACK')
      throw reason
    }
  } catch (reason) {
    database.close()
    throw reason
  }

  let renewalFailure: unknown
  const timer = setInterval(() => {
    try { renew() } catch (reason) { renewalFailure = reason }
  }, BACKUP_RENEWAL_MS)
  timer.unref()
  let closed = false
  return {
    assertActive() {
      if (renewalFailure) throw renewalFailure
      renew()
    },
    close() {
      if (closed) return
      closed = true
      clearInterval(timer)
      try { database.prepare('DELETE FROM backup_protection_leases WHERE id = ?').run(id) } catch { /* 失败时由短租约自动过期。 */ }
      database.close()
    },
  }
}

export function hasActiveBackupProtection(database: DatabaseSync, storageDir: string) {
  const row = database.prepare('SELECT COUNT(*) AS count FROM backup_protection_leases WHERE storage_dir = ? AND expires_at > ?')
    .get(resolve(storageDir), new Date().toISOString()) as { count: number }
  return Number(row.count) > 0
}
