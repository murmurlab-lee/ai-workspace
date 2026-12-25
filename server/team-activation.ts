import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { parseEnv } from 'node:util'
import type { Plugin } from 'vite'
import type { AppConfig, AppMode } from './config.ts'
import { encodeStorageDirectory, loadAppConfig } from './config.ts'
import { checkSameOrigin, HttpError, requestPath, sendJson, type Next } from './http.ts'
import { logServerError } from './log.ts'
import { assertNoActiveJobsForRestart } from './restart-guard.ts'

export const TEAM_RESTART_EXIT_CODE = 78
export const TEAM_DATA_DIR = '.data/team'
export const DEMO_DATA_DIR = '.data'

const workspaceEnvironments: Record<AppMode, Readonly<Record<string, string>>> = {
  team: {
    APP_MODE: 'team',
    ATELIER_DATA_DIR: TEAM_DATA_DIR,
    ATELIER_DATABASE_PATH: `${TEAM_DATA_DIR}/atelier.sqlite`,
    ATELIER_JOB_STORE_PATH: `${TEAM_DATA_DIR}/atelier-jobs.json`,
  },
  demo: {
    APP_MODE: 'demo',
    ATELIER_DATA_DIR: DEMO_DATA_DIR,
    ATELIER_DATABASE_PATH: `${DEMO_DATA_DIR}/atelier.sqlite`,
    ATELIER_JOB_STORE_PATH: `${DEMO_DATA_DIR}/atelier-jobs.json`,
  },
}

function atomicWrite(path: string, content: string) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporary, content, { encoding: 'utf8', mode: 0o600 })
    renameSync(temporary, path)
  } finally {
    rmSync(temporary, { force: true })
  }
}

function updateEnvValues(source: string, environment: Readonly<Record<string, string>>) {
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const lines = source.split(/\r?\n/)
  const remaining = new Set(Object.keys(environment))
  const updated = lines.map((line) => {
    const match = /^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)(\s*=)/.exec(line)
    const key = match?.[2]
    if (!match || !key || !(key in environment)) return line
    remaining.delete(key)
    return `${match[1]}${key}${match[3]}${environment[key]}`
  })
  while (updated.at(-1) === '') updated.pop()
  for (const key of Object.keys(environment)) {
    if (remaining.has(key)) updated.push(`${key}=${environment[key]}`)
  }
  return `${updated.join(newline)}${newline}`
}

export function updateEnvForMode(source: string, mode: AppMode) {
  return updateEnvValues(source, workspaceEnvironments[mode])
}

export function updateEnvForStorageDirectory(source: string, directory: string) {
  if (/[\0\r\n]/.test(directory)) throw new HttpError(400, '存储目录包含不能写入环境文件的字符。')
  // 界面写入只使用环境文件安全的 base64url 字符；手工部署仍可继续使用普通路径。
  const updated = updateEnvValues(source, { ATELIER_STORAGE_DIR: encodeStorageDirectory(directory) })
  try {
    const environment = parseEnv(updated)
    const roundtrip = loadAppConfig({ ATELIER_STORAGE_DIR: environment.ATELIER_STORAGE_DIR }).storageDir
    if (roundtrip !== resolve(directory)) throw new Error('存储目录读回值与目标不一致。')
  } catch (reason) {
    throw new HttpError(400, `存储目录未通过运行配置往返校验，原配置未修改：${reason instanceof Error ? reason.message : '未知错误'}`)
  }
  return updated
}

export function updateEnvForTeam(source: string) {
  return updateEnvForMode(source, 'team')
}

function activationPaths(cwd: string) {
  const directory = join(resolve(cwd), '.data', 'workspace-activation')
  return {
    env: join(resolve(cwd), '.env'),
    directory,
    backup: join(directory, 'before.env'),
    state: join(directory, 'state.json'),
  }
}

function rollbackActivation(cwd: string) {
  const paths = activationPaths(cwd)
  if (!existsSync(paths.state)) return
  const state = JSON.parse(readFileSync(paths.state, 'utf8')) as { envExisted?: unknown }
  if (state.envExisted === true) {
    const content = readFileSync(paths.backup, 'utf8')
    atomicWrite(paths.env, content)
  } else if (state.envExisted === false) {
    rmSync(paths.env, { force: true })
  } else {
    throw new Error('Team 启动回滚状态无效，未修改当前环境文件。')
  }
  rmSync(paths.directory, { recursive: true, force: true })
}

function activateConfiguration(kind: AppMode | 'storage', update: (source: string) => string, cwd: string, targetPath?: string) {
  const paths = activationPaths(cwd)
  if (existsSync(paths.state)) throw new HttpError(409, '工作台配置已经提交，请等待重启完成。')
  const envExisted = existsSync(paths.env)
  // Windows 的目录 ACL 不应通过 POSIX mode 推断；继承工作区父目录权限，避免重启进程无法清理状态。
  mkdirSync(paths.directory, { recursive: true })
  try {
    if (envExisted) copyFileSync(paths.env, paths.backup)
    atomicWrite(paths.state, `${JSON.stringify({ version: 1, mode: kind, targetPath, envExisted, createdAt: new Date().toISOString() }, null, 2)}\n`)
    const source = envExisted ? readFileSync(paths.env, 'utf8') : '# Atelier AI 工作台本地配置\n'
    atomicWrite(paths.env, update(source))
    return { envPath: paths.env }
  } catch (reason) {
    try { rollbackActivation(cwd) } catch (rollbackReason) { logServerError('[atelier-team-activation:rollback]', rollbackReason) }
    throw reason
  }
}

export function activateWorkspaceConfiguration(mode: AppMode, cwd = process.cwd()) {
  activateConfiguration(mode, (source) => updateEnvForMode(source, mode), cwd)
  return { envPath: activationPaths(cwd).env, dataDir: join(resolve(cwd), workspaceEnvironments[mode].ATELIER_DATA_DIR) }
}

function activationState(cwd: string) {
  const paths = activationPaths(cwd)
  if (!existsSync(paths.state)) return null
  try {
    return JSON.parse(readFileSync(paths.state, 'utf8')) as { mode?: string; targetPath?: string }
  } catch {
    return null
  }
}

export function retireCompletedWorkspaceActivation(mode: AppMode, cwd = process.cwd()) {
  // 能收到当前模式的存储管理请求，说明此前的模式切换已经在运行；直接 Vite 预览没有父启动器清理备份。
  // Windows 上刚递归删除的目录可能仍处于删除等待状态，立即重建会 EPERM；只清文件并复用空目录。
  if (activationState(cwd)?.mode === mode) {
    const paths = activationPaths(cwd)
    rmSync(paths.state, { force: true })
    rmSync(paths.backup, { force: true })
  }
}

export function completeStorageDirectoryConfiguration(directory: string, cwd = process.cwd()) {
  const state = activationState(cwd)
  if (state?.mode === 'storage' && state.targetPath === directory) {
    rmSync(activationPaths(cwd).directory, { recursive: true, force: true })
  }
}

export function rollbackStorageDirectoryConfiguration(cwd = process.cwd()) {
  if (activationState(cwd)?.mode === 'storage') rollbackActivation(cwd)
}

export function activateStorageDirectoryConfiguration(directory: string, mode: AppMode, cwd = process.cwd()) {
  retireCompletedWorkspaceActivation(mode, cwd)
  return activateConfiguration('storage', (source) => updateEnvForStorageDirectory(updateEnvForMode(source, mode), directory), cwd, directory)
}

export function activateTeamConfiguration(cwd = process.cwd()) {
  return activateWorkspaceConfiguration('team', cwd)
}

function loopbackAddress(address: string | undefined) {
  const normalized = address?.trim().toLowerCase()
  return normalized === '127.0.0.1' || normalized === '::1' || normalized === '::ffff:127.0.0.1'
}

export interface TeamActivationOptions {
  cwd?: string
  controlled?: boolean
  restart?: (mode: AppMode) => void
}

export function createTeamActivationMiddleware(config: AppConfig, options: TeamActivationOptions = {}) {
  const cwd = options.cwd ?? process.cwd()
  let activationStarted = false
  const restart = options.restart ?? (() => {
    setTimeout(() => process.exit(TEAM_RESTART_EXIT_CODE), 150)
  })
  return async function middleware(request: IncomingMessage, response: ServerResponse, next: Next) {
    const pathname = requestPath(request)
    const targetMode: AppMode | null = pathname === '/api/server/activate-team' ? 'team' : pathname === '/api/server/activate-demo' ? 'demo' : null
    if (!targetMode) { next(); return }
    const targetLabel = targetMode === 'team' ? 'Team' : 'Demo'
    try {
      checkSameOrigin(request)
      if (request.method !== 'POST') throw new HttpError(405, '仅支持 POST 切换请求。')
      if (!loopbackAddress(request.socket.remoteAddress)) throw new HttpError(403, '只能从本机切换工作台模式。')
      if (config.mode === targetMode || activationStarted) throw new HttpError(409, '工作台切换已经提交，请等待重启完成。')
      if (!config.demoTeamSwitch) throw new HttpError(403, '此部署已关闭本机模式切换功能。')
      const controlled = options.controlled ?? typeof process.send === 'function'
      if (!controlled) {
        throw new HttpError(503, '当前入口不支持自动重启。请通过 npm run dev 或 npm start 启动工作台。')
      }
      assertNoActiveJobsForRestart(config.databasePath)
      activationStarted = true
      try {
        activateWorkspaceConfiguration(targetMode, cwd)
      } catch (reason) {
        activationStarted = false
        throw reason
      }
      response.once('finish', () => { setImmediate(() => restart(targetMode)) })
      sendJson(response, 202, {
        ok: true,
        restarting: true,
        mode: targetMode,
        message: `${targetLabel} 配置已保存，工作台正在重启。另一模式的数据保留在独立目录，不会被删除。`,
      })
    } catch (reason) {
      const status = reason instanceof HttpError ? reason.status : 500
      if (status === 500) logServerError('[atelier-team-activation]', reason)
      sendJson(response, status, { error: reason instanceof Error ? reason.message : `${targetLabel} 切换失败，原配置已恢复。` })
    }
  }
}

export function teamActivationPlugin(): Plugin {
  const config = loadAppConfig()
  const previewMiddleware = createTeamActivationMiddleware(config, { controlled: false })
  return {
    name: 'atelier-team-activation-api',
    configureServer(server) {
      // 与生产模式共用受控启动器的完整进程重启，避免 Vite 进程内重启继续复用旧环境和数据库连接。
      const middleware = createTeamActivationMiddleware(config, { controlled: true })
      server.middlewares.use((request, response, next) => { void middleware(request, response, next) })
    },
    configurePreviewServer(server) { server.middlewares.use((request, response, next) => { void previewMiddleware(request, response, next) }) },
  }
}
