import { existsSync } from 'node:fs'
import { parse, resolve } from 'node:path'
import { isLoopbackHostname } from '../src/app/deployment.ts'

export type AppMode = 'demo' | 'team'
export type StorageDriver = 'local'

const STORAGE_DIRECTORY_BASE64URL_PREFIX = 'base64url:'

export function encodeStorageDirectory(directory: string) {
  return `${STORAGE_DIRECTORY_BASE64URL_PREFIX}${Buffer.from(directory, 'utf8').toString('base64url')}`
}

function decodeStorageDirectory(value: string | undefined) {
  if (!value?.startsWith(STORAGE_DIRECTORY_BASE64URL_PREFIX)) return value
  const encoded = value.slice(STORAGE_DIRECTORY_BASE64URL_PREFIX.length)
  if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) throw new Error('ATELIER_STORAGE_DIR 的 base64url 编码无效。')
  const decoded = Buffer.from(encoded, 'base64url').toString('utf8')
  if (encodeStorageDirectory(decoded) !== value) throw new Error('ATELIER_STORAGE_DIR 的 base64url 编码无效。')
  return decoded
}

export interface AppConfig {
  mode: AppMode
  host: string
  port: number
  dataDir: string
  databasePath: string
  jobStorePath: string
  storageDir: string
  storageRoot: string
  distDir: string
  storageMaxBytes: number
  storageDriver: StorageDriver
  storageConfigured: boolean
  cookieSecure: boolean
  allowPrivateNetwork: boolean
  embeddedWorker: boolean
  workerToken?: string
  workerApiUrl: string
  jobTimeoutMs: number
  apiRateLimitPerMinute: number
  apiWriteRateLimitPerMinute: number
  sourceImportRateLimitPerHour: number
  demoTeamSwitch: boolean
}

export interface PublicRuntimeConfig {
  mode: AppMode
  storageDriver: StorageDriver
  storageConfigured: boolean
  teamSwitchAvailable: boolean
  deploymentNetworkAccessible: boolean
}

function optional(value: string | undefined) {
  const trimmed = value?.trim()
  return trimmed || undefined
}

function parsePort(value: string | undefined) {
  const port = Number(value ?? 7100)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('ATELIER_PORT 必须是 1–65535 的整数。')
  return port
}

function parseMode(value: string | undefined): AppMode {
  const mode = value ?? 'demo'
  if (mode !== 'demo' && mode !== 'team') throw new Error('APP_MODE 只支持 demo 或 team。')
  return mode
}

function parseStorageDriver(value: string | undefined): StorageDriver {
  const driver = value ?? 'local'
  if (driver !== 'local') throw new Error('开源版内置 local 存储；ATELIER_STORAGE_DRIVER 请使用 local，其他对象存储可通过 StorageAdapter 扩展。')
  return driver
}

function parseBoolean(value: string | undefined, name: string, fallback: boolean) {
  if (value === undefined) return fallback
  if (value !== 'true' && value !== 'false') throw new Error(`${name} 只支持 true 或 false。`)
  return value === 'true'
}

function parseEmbeddedWorker(value: string | undefined) {
  return parseBoolean(value, 'ATELIER_EMBEDDED_WORKER', true)
}

function parseWorkerToken(value: string | undefined) {
  if (value === undefined) return undefined
  if (value.length < 32 || value.length > 512) throw new Error('ATELIER_WORKER_TOKEN 必须是 32–512 字符的高强度随机凭据。')
  return value
}

function parseBoundedInteger(value: string | undefined, name: string, fallback: number, minimum: number, maximum: number) {
  const parsed = Number(value ?? fallback)
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`${name} 必须是 ${minimum}–${maximum} 的整数。`)
  }
  return parsed
}

function parseWorkerApiUrl(value: string | undefined, port: number) {
  const url = new URL(value ?? `http://127.0.0.1:${port}/api`)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('ATELIER_API_URL 必须是无凭据、查询参数或锚点的 HTTP(S) API 基地址。')
  }
  if (url.protocol === 'http:' && !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)) {
    throw new Error('远程 Worker 必须使用 HTTPS；HTTP 仅允许显式回环地址。')
  }
  return url.toString().replace(/\/$/, '')
}

export function loadDotEnv(cwd = process.cwd()) {
  const path = resolve(cwd, '.env')
  if (existsSync(path)) process.loadEnvFile(path)
}

export function loadAppConfig(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): AppConfig {
  const mode = parseMode(optional(env.APP_MODE))
  const storageDriver = parseStorageDriver(optional(env.ATELIER_STORAGE_DRIVER))
  const dataDir = resolve(cwd, optional(env.ATELIER_DATA_DIR) ?? '.data')
  const storageRoot = resolve(cwd, optional(env.ATELIER_STORAGE_ROOT) ?? 'storage')
  if (storageRoot === parse(storageRoot).root) throw new Error('ATELIER_STORAGE_ROOT 必须是独立的专用目录，不能使用文件系统根目录。')
  const port = parsePort(optional(env.ATELIER_PORT))
  return {
    mode,
    host: optional(env.ATELIER_HOST) ?? '127.0.0.1',
    port,
    dataDir,
    databasePath: resolve(cwd, optional(env.ATELIER_DATABASE_PATH) ?? resolve(dataDir, 'atelier.sqlite')),
    jobStorePath: resolve(cwd, optional(env.ATELIER_JOB_STORE_PATH) ?? resolve(dataDir, 'atelier-jobs.json')),
    storageDir: resolve(cwd, decodeStorageDirectory(optional(env.ATELIER_STORAGE_DIR)) ?? resolve(dataDir, 'files')),
    storageRoot,
    distDir: resolve(cwd, optional(env.ATELIER_DIST_DIR) ?? 'dist'),
    storageMaxBytes: parseBoundedInteger(optional(env.ATELIER_STORAGE_MAX_BYTES), 'ATELIER_STORAGE_MAX_BYTES', 2_147_483_648, 1, Number.MAX_SAFE_INTEGER),
    storageDriver,
    storageConfigured: true,
    cookieSecure: optional(env.ATELIER_COOKIE_SECURE) === 'true',
    allowPrivateNetwork: optional(env.ATELIER_ALLOW_PRIVATE_NETWORK) === 'true',
    embeddedWorker: parseEmbeddedWorker(optional(env.ATELIER_EMBEDDED_WORKER)),
    workerToken: parseWorkerToken(optional(env.ATELIER_WORKER_TOKEN)),
    workerApiUrl: parseWorkerApiUrl(optional(env.ATELIER_API_URL), port),
    jobTimeoutMs: parseBoundedInteger(optional(env.ATELIER_JOB_TIMEOUT_MS), 'ATELIER_JOB_TIMEOUT_MS', 2_700_000, 1_000, 86_400_000),
    apiRateLimitPerMinute: parseBoundedInteger(optional(env.ATELIER_API_RATE_LIMIT), 'ATELIER_API_RATE_LIMIT', 600, 1, 100_000),
    apiWriteRateLimitPerMinute: parseBoundedInteger(optional(env.ATELIER_API_WRITE_RATE_LIMIT), 'ATELIER_API_WRITE_RATE_LIMIT', 180, 1, 100_000),
    sourceImportRateLimitPerHour: parseBoundedInteger(optional(env.ATELIER_SOURCE_IMPORT_RATE_LIMIT), 'ATELIER_SOURCE_IMPORT_RATE_LIMIT', 12, 1, 1_000),
    demoTeamSwitch: parseBoolean(optional(env.ATELIER_ENABLE_DEMO_TEAM_SWITCH), 'ATELIER_ENABLE_DEMO_TEAM_SWITCH', true),
  }
}

export function publicRuntimeConfig(config: AppConfig): PublicRuntimeConfig {
  return {
    mode: config.mode,
    storageDriver: config.storageDriver,
    storageConfigured: config.storageConfigured,
    teamSwitchAvailable: config.demoTeamSwitch &&
      ['127.0.0.1', 'localhost', '::1'].includes(config.host) && typeof process.send === 'function',
    deploymentNetworkAccessible: !isLoopbackHostname(config.host),
  }
}
