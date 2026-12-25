import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { chmod, copyFile, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, parse, relative, resolve, sep } from 'node:path'
import { backup as backupSqlite, DatabaseSync } from 'node:sqlite'
import type { AppConfig } from './config.ts'
import { acquireBackupProtection } from './backup-protection.ts'

const FORMAT = 'atelier-workstation-backup'

interface FileRecord {
  path: string
  bytes: number
  sha256: string
}

interface BackupManifest {
  format: typeof FORMAT
  version: 1
  createdAt: string
  database: FileRecord
  providerSecret: FileRecord | null
  storage?: {
    driver: 'local'
    directory: string
    relativeToDataDirectory: string | null
  }
  files: FileRecord[]
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

function assertDefaultLayout(config: AppConfig) {
  if (config.databasePath !== resolve(config.dataDir, 'atelier.sqlite')) {
    throw new Error('备份恢复命令要求数据库位于 ATELIER_DATA_DIR/atelier.sqlite；自定义数据库路径请先按部署文档单独处理。')
  }
}

function safeRelativePath(value: unknown) {
  if (typeof value !== 'string' || !value || value.includes('\\') || value.startsWith('/') || /^[a-z]:/i.test(value)) {
    throw new Error('备份清单包含不安全的文件路径。')
  }
  const segments = value.split('/')
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) throw new Error('备份清单包含不安全的文件路径。')
  return value
}

function localPath(root: string, relative: string) {
  return resolve(root, ...safeRelativePath(relative).split('/'))
}

async function hashFile(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

async function copiedRecord(source: string, destination: string, path: string): Promise<FileRecord> {
  await mkdir(dirname(destination), { recursive: true })
  await copyFile(source, destination)
  const stat = await lstat(destination)
  if (!stat.isFile()) throw new Error(`备份文件无效：${path}`)
  return { path, bytes: stat.size, sha256: await hashFile(destination) }
}

async function storageFiles(root: string, directory = root, prefix = ''): Promise<string[]> {
  if (!existsSync(directory)) return []
  const output: string[] = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name
    const absolute = resolve(directory, entry.name)
    if (entry.isSymbolicLink()) throw new Error(`成果存储目录不能包含符号链接：${relative}`)
    if (entry.isDirectory()) output.push(...await storageFiles(root, absolute, relative))
    else if (entry.isFile()) output.push(relative)
    else throw new Error(`成果存储目录包含不支持的文件类型：${relative}`)
  }
  return output.sort()
}

function checkIntegrity(databasePath: string) {
  const database = new DatabaseSync(databasePath, { readOnly: true })
  try {
    const rows = database.prepare('PRAGMA integrity_check').all() as unknown as { integrity_check: string }[]
    if (rows.length !== 1 || rows[0]?.integrity_check !== 'ok') throw new Error('SQLite 备份完整性检查失败。')
    const foreignKeys = database.prepare('PRAGMA foreign_key_check').all()
    if (foreignKeys.length) throw new Error('SQLite 备份存在无效外键引用。')
    const migration = database.prepare("SELECT COUNT(*) AS count FROM schema_migrations").get() as { count: number }
    if (Number(migration.count) < 1) throw new Error('备份数据库缺少迁移记录。')
  } finally {
    database.close()
  }
}

function checkStoredFileReferences(databasePath: string, files: FileRecord[]) {
  const records = new Map(files.map((file) => [file.path, file]))
  const database = new DatabaseSync(databasePath, { readOnly: true })
  try {
    const rows = database.prepare('SELECT id, size, storage_key, status FROM stored_files').all() as unknown as Array<{
      id: string; size: number; storage_key: string; status: 'pending' | 'ready'
    }>
    for (const row of rows) {
      let path: string
      try {
        path = safeRelativePath(row.storage_key)
      } catch {
        throw new Error(`备份数据库的文件存储路径无效，不能越出成果存储目录：${row.id}`)
      }
      if (row.status !== 'ready') continue
      const record = records.get(path)
      if (!record) throw new Error(`备份缺少 ready 文件引用对应的实体：${row.id}`)
      if (!Number.isSafeInteger(row.size) || row.size !== record.bytes) throw new Error(`备份文件引用的大小不一致：${row.id}`)
    }
  } finally {
    database.close()
  }
}

export async function createBackup(config: AppConfig, outputDirectory?: string) {
  assertDefaultLayout(config)
  if (!existsSync(config.databasePath)) throw new Error('找不到 SQLite 数据库，请先启动并完成一次工作台初始化。')
  // 必须先取得跨进程保护，再固定 SQLite 快照；否则快照与文件复制之间会出现删除窗口。
  const protection = acquireBackupProtection(config)
  const directory = resolve(outputDirectory ?? resolve(config.dataDir, '..', 'atelier-backups', `${timestamp()}-${randomUUID().slice(0, 8)}`))
  try {
    await mkdir(dirname(directory), { recursive: true })
    await mkdir(directory, { recursive: false })
    const source = new DatabaseSync(config.databasePath, { readOnly: true })
    try {
      await backupSqlite(source, resolve(directory, 'atelier.sqlite'))
    } finally {
      source.close()
    }
    protection.assertActive()
    checkIntegrity(resolve(directory, 'atelier.sqlite'))
    const databaseStat = await lstat(resolve(directory, 'atelier.sqlite'))
    const database = {
      path: 'atelier.sqlite', bytes: databaseStat.size, sha256: await hashFile(resolve(directory, 'atelier.sqlite')),
    }
    const secretPath = resolve(config.dataDir, 'provider-secret.key')
    const providerSecret = existsSync(secretPath)
      ? await copiedRecord(secretPath, resolve(directory, 'provider-secret.key'), 'provider-secret.key')
      : null
    if (providerSecret && process.platform !== 'win32') await chmod(resolve(directory, 'provider-secret.key'), 0o600)
    const files: FileRecord[] = []
    for (const relative of await storageFiles(config.storageDir)) {
      protection.assertActive()
      files.push(await copiedRecord(resolve(config.storageDir, ...relative.split('/')), localPath(resolve(directory, 'files'), relative), relative))
      protection.assertActive()
    }
    // 成功契约由快照中的 ready 引用决定，而不是由事后仍存在的文件集合决定。
    // 缺文件、大小不符或复制损坏都会在返回成功前失败并清理整个备份目录。
    checkStoredFileReferences(resolve(directory, 'atelier.sqlite'), files)
    for (const file of files) await verifyRecord(resolve(directory, 'files'), file)
    protection.assertActive()
    const storageRelative = relative(config.dataDir, config.storageDir)
    const storage: NonNullable<BackupManifest['storage']> = {
      driver: 'local',
      directory: config.storageDir,
      relativeToDataDirectory: storageRelative && !isAbsolute(storageRelative) && storageRelative !== '..' && !storageRelative.startsWith(`..${sep}`)
        ? storageRelative
        : null,
    }
    const manifest: BackupManifest = { format: FORMAT, version: 1, createdAt: new Date().toISOString(), database, providerSecret, storage, files }
    await writeFile(resolve(directory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    return { directory, manifest }
  } catch (reason) {
    await rm(directory, { recursive: true, force: true })
    throw reason
  } finally {
    protection.close()
  }
}

function parseManifest(value: unknown): BackupManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('备份清单格式无效。')
  const manifest = value as Partial<BackupManifest>
  if (manifest.format !== FORMAT || manifest.version !== 1 || typeof manifest.createdAt !== 'string' || !Array.isArray(manifest.files)) {
    throw new Error('备份格式或版本不受支持。')
  }
  if (!manifest.database || manifest.database.path !== 'atelier.sqlite') throw new Error('备份缺少数据库记录。')
  if (manifest.providerSecret && manifest.providerSecret.path !== 'provider-secret.key') throw new Error('备份主密钥记录无效。')
  if (manifest.storage && (manifest.storage.driver !== 'local' || typeof manifest.storage.directory !== 'string'
    || (manifest.storage.relativeToDataDirectory !== null && typeof manifest.storage.relativeToDataDirectory !== 'string'))) {
    throw new Error('备份存储布局记录无效。')
  }
  const paths = new Set<string>()
  for (const file of manifest.files) {
    const path = safeRelativePath(file?.path)
    if (paths.has(path)) throw new Error('备份清单包含重复文件路径。')
    paths.add(path)
  }
  return manifest as BackupManifest
}

async function verifyRecord(root: string, record: FileRecord, directory = '') {
  const path = safeRelativePath(record?.path)
  if (!Number.isSafeInteger(record.bytes) || record.bytes < 0 || !/^[a-f0-9]{64}$/.test(record.sha256)) {
    throw new Error(`备份文件记录无效：${path}`)
  }
  const absolute = localPath(directory ? resolve(root, directory) : root, path)
  const stat = await lstat(absolute)
  if (!stat.isFile() || stat.size !== record.bytes || await hashFile(absolute) !== record.sha256) {
    throw new Error(`备份文件大小或 SHA-256 校验失败：${path}`)
  }
}

function containedRelative(parent: string, child: string) {
  const path = relative(parent, child)
  return path && path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path) ? path : null
}

function restoreStorageLayout(config: AppConfig) {
  if (config.storageDir === parse(config.storageDir).root || config.storageDir === config.dataDir) {
    throw new Error('恢复拒绝把文件系统根目录或数据根目录直接作为文件存储目录。')
  }
  const internal = containedRelative(config.dataDir, config.storageDir)
  if (internal) return { external: false, relativePath: internal }
  if (containedRelative(config.storageDir, config.dataDir)) {
    throw new Error('恢复拒绝数据目录位于文件存储目录内部的重叠布局；请先调整为独立目录。')
  }
  return { external: true, relativePath: null }
}

export async function restoreBackup(config: AppConfig, inputDirectory: string, options: { confirmed: boolean }) {
  if (!options.confirmed) throw new Error('恢复会替换当前数据目录和文件目录；确认已停止应用与 Worker 后，请使用 --yes。')
  assertDefaultLayout(config)
  const layout = restoreStorageLayout(config)
  const sourceDirectory = resolve(inputDirectory)
  const manifest = parseManifest(JSON.parse(await readFile(resolve(sourceDirectory, 'manifest.json'), 'utf8')))
  await verifyRecord(sourceDirectory, manifest.database)
  if (manifest.providerSecret) await verifyRecord(sourceDirectory, manifest.providerSecret)
  for (const file of manifest.files) await verifyRecord(sourceDirectory, file, 'files')
  checkIntegrity(localPath(sourceDirectory, manifest.database.path))
  checkStoredFileReferences(localPath(sourceDirectory, manifest.database.path), manifest.files)

  const parent = dirname(config.dataDir)
  const staging = resolve(parent, `${basename(config.dataDir)}-restore-${randomUUID()}`)
  const storageParent = layout.external ? dirname(config.storageDir) : null
  const storageStaging = storageParent ? resolve(storageParent, `${basename(config.storageDir)}-restore-${randomUUID()}`) : null
  await mkdir(parent, { recursive: true })
  await mkdir(staging, { recursive: false })
  if (storageParent && storageStaging) {
    await mkdir(storageParent, { recursive: true })
    await mkdir(storageStaging, { recursive: false })
  }
  const stagedFiles = storageStaging ?? resolve(staging, ...layout.relativePath!.split(sep))
  let previousDirectory: string | undefined
  let previousStorageDirectory: string | undefined
  let dataInstalled = false
  let storageInstalled = false
  try {
    await copyFile(localPath(sourceDirectory, manifest.database.path), resolve(staging, 'atelier.sqlite'))
    if (manifest.providerSecret) {
      await copyFile(localPath(sourceDirectory, manifest.providerSecret.path), resolve(staging, 'provider-secret.key'))
      if (process.platform !== 'win32') await chmod(resolve(staging, 'provider-secret.key'), 0o600)
    }
    for (const file of manifest.files) {
      const destination = localPath(stagedFiles, file.path)
      await mkdir(dirname(destination), { recursive: true })
      await copyFile(localPath(resolve(sourceDirectory, 'files'), file.path), destination)
    }
    checkIntegrity(resolve(staging, 'atelier.sqlite'))
    checkStoredFileReferences(resolve(staging, 'atelier.sqlite'), manifest.files)
    for (const file of manifest.files) await verifyRecord(stagedFiles, file)

    try {
      if (existsSync(config.dataDir)) {
        previousDirectory = resolve(parent, `${basename(config.dataDir)}-before-restore-${timestamp()}-${randomUUID().slice(0, 8)}`)
        await rename(config.dataDir, previousDirectory)
      }
      if (layout.external && existsSync(config.storageDir)) {
        previousStorageDirectory = resolve(storageParent!, `${basename(config.storageDir)}-before-restore-${timestamp()}-${randomUUID().slice(0, 8)}`)
        await rename(config.storageDir, previousStorageDirectory)
      }
      await rename(staging, config.dataDir)
      dataInstalled = true
      if (layout.external && storageStaging) {
        await rename(storageStaging, config.storageDir)
        storageInstalled = true
      }
    } catch (reason) {
      try {
        if (storageInstalled && existsSync(config.storageDir) && storageStaging) await rename(config.storageDir, storageStaging)
        if (dataInstalled && existsSync(config.dataDir)) await rename(config.dataDir, staging)
        if (previousStorageDirectory && existsSync(previousStorageDirectory) && !existsSync(config.storageDir)) {
          await rename(previousStorageDirectory, config.storageDir)
        }
        if (previousDirectory && existsSync(previousDirectory) && !existsSync(config.dataDir)) await rename(previousDirectory, config.dataDir)
      } catch (rollbackReason) {
        throw new AggregateError([reason, rollbackReason], '恢复失败且回滚未完成，请保留现场并检查恢复副本。')
      }
      throw reason
    }
    return {
      directory: config.dataDir,
      storageDirectory: config.storageDir,
      previousDirectory,
      previousStorageDirectory,
      restoredFiles: manifest.files.length,
    }
  } finally {
    if (existsSync(staging)) await rm(staging, { recursive: true, force: true })
    if (storageStaging && existsSync(storageStaging)) await rm(storageStaging, { recursive: true, force: true })
  }
}
