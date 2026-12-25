import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { AppDatabase } from './index.ts'

const migrationsPath = resolve(import.meta.dirname, 'migrations')
const migrationVersions = readdirSync(migrationsPath).filter((name) => /^\d+_[a-z0-9-]+\.sql$/.test(name)).map((name) => Number(name.split('_')[0])).sort((a, b) => a - b)

function temporaryDirectory() {
  return mkdtempSync(join(tmpdir(), 'atelier-db-'))
}

test('数据库目录、迁移与 WAL 自动初始化', () => {
  const directory = temporaryDirectory()
  const databasePath = join(directory, 'nested', 'atelier.sqlite')
  let database: AppDatabase | undefined
  try {
    database = new AppDatabase(databasePath, migrationsPath)
    const foreignKeys = database.connection.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }
    const journalMode = database.connection.prepare('PRAGMA journal_mode').get() as { journal_mode: string }
    const migrations = database.connection.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>
    const metadata = database.connection.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'app_metadata'").get()
    assert.equal(foreignKeys.foreign_keys, 1)
    assert.equal(journalMode.journal_mode, 'wal')
    assert.deepEqual(migrations.map((row) => row.version), migrationVersions)
    assert.ok(metadata)
    database.close()
    database = undefined
    database = new AppDatabase(databasePath, migrationsPath)
    const count = database.connection.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get() as { count: number }
    assert.equal(count.count, migrationVersions.length)
  } finally {
    database?.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})

test('事务提交与回滚均可用', () => {
  const directory = temporaryDirectory()
  let database: AppDatabase | undefined
  try {
    database = new AppDatabase(join(directory, 'atelier.sqlite'), migrationsPath)
    const connection = database
    const statement = connection.connection.prepare('INSERT INTO app_metadata (key, value, updated_at) VALUES (?, ?, ?)')
    const insert = (key: string) => { statement.run(key, 'test', new Date().toISOString()) }
    connection.transaction(() => insert('committed'))
    assert.throws(() => connection.transaction(() => {
      insert('rolled-back')
      throw new Error('测试回滚')
    }), /测试回滚/)
    const rows = connection.connection.prepare('SELECT key FROM app_metadata ORDER BY key').all() as Array<{ key: string }>
    assert.deepEqual(rows.map((row) => row.key), ['committed'])
  } finally {
    database?.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})
