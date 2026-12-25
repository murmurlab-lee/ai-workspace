import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const defaultMigrationsPath = resolve(dirname(fileURLToPath(import.meta.url)), 'migrations')

export class AppDatabase {
  readonly connection: DatabaseSync

  constructor(databasePath: string, migrationsPath = defaultMigrationsPath) {
    mkdirSync(dirname(databasePath), { recursive: true })
    this.connection = new DatabaseSync(databasePath)
    this.connection.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
    this.connection.exec('PRAGMA journal_mode = WAL;')
    this.migrate(migrationsPath)
  }

  transaction<T>(action: (database: DatabaseSync) => T): T {
    this.connection.exec('BEGIN IMMEDIATE')
    try {
      const result = action(this.connection)
      this.connection.exec('COMMIT')
      return result
    } catch (reason) {
      this.connection.exec('ROLLBACK')
      throw reason
    }
  }

  close() {
    this.connection.close()
  }

  private migrate(migrationsPath: string) {
    this.connection.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    ) STRICT`)
    const applied = new Set(this.connection.prepare('SELECT version FROM schema_migrations').all().map((row) => Number(row.version)))
    const migrations = readdirSync(migrationsPath)
      .filter((name) => /^\d+_[a-z0-9-]+\.sql$/.test(name))
      .sort((left, right) => left.localeCompare(right))
    for (const name of migrations) {
      const version = Number(name.split('_')[0])
      if (applied.has(version)) continue
      const sql = readFileSync(join(migrationsPath, name), 'utf8')
      this.transaction((database) => {
        database.exec(sql)
        database.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(version, name, new Date().toISOString())
      })
    }
  }
}
