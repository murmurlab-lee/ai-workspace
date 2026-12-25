import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'

const RESTART_EXIT_CODE = 78
const STABLE_AFTER_MS = 10_000
const cwd = process.cwd()
const [script, ...args] = process.argv.slice(2)
if (!script) throw new Error('缺少受控启动脚本路径。')

const activationDirectory = join(cwd, '.data', 'workspace-activation')
const activationState = join(activationDirectory, 'state.json')
const environmentPath = join(cwd, '.env')
const backupPath = join(activationDirectory, 'before.env')

function restoreEnvironment() {
  const state = JSON.parse(readFileSync(activationState, 'utf8'))
  if (state.envExisted === true) {
    const temporary = `${environmentPath}.${process.pid}.${randomUUID()}.tmp`
    try {
      copyFileSync(backupPath, temporary)
      renameSync(temporary, environmentPath)
    } finally {
      rmSync(temporary, { force: true })
    }
  } else if (state.envExisted === false) {
    rmSync(environmentPath, { force: true })
  } else {
    throw new Error('Team 启动回滚状态无效，未修改当前环境文件。')
  }
  rmSync(activationDirectory, { recursive: true, force: true })
}

let preferActivationFile = false

function runChild() {
  return new Promise((resolveChild, rejectChild) => {
    const childEnvironment = { ...process.env, ATELIER_CONTROLLED_LAUNCHER: '1' }
    if (preferActivationFile) {
      for (const key of ['APP_MODE', 'ATELIER_DATA_DIR', 'ATELIER_DATABASE_PATH', 'ATELIER_JOB_STORE_PATH', 'ATELIER_STORAGE_DIR']) delete childEnvironment[key]
    }
    const child = spawn(process.execPath, [resolve(cwd, script), ...args], {
      cwd,
      env: childEnvironment,
      stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
    })
    let shuttingDown = false
    let rolledBack = false
    const stableTimer = existsSync(activationState) ? setTimeout(() => {
      rmSync(activationDirectory, { recursive: true, force: true })
      console.log('[atelier-launcher] 工作台配置已稳定，已清理本次回滚备份。')
    }, STABLE_AFTER_MS) : null

    const forward = (signal) => {
      shuttingDown = true
      if (!child.kill(signal)) console.error(`[atelier-launcher] 无法向子进程转发 ${signal}。`)
    }
    const onInterrupt = () => forward('SIGINT')
    const onTerminate = () => forward('SIGTERM')
    const onMessage = (message) => {
      if (message && message.type === 'atelier-shutdown') forward('SIGTERM')
    }
    process.once('SIGINT', onInterrupt)
    process.once('SIGTERM', onTerminate)
    process.on('message', onMessage)

    child.once('error', (error) => {
      clearTimeout(stableTimer)
      process.off('SIGINT', onInterrupt)
      process.off('SIGTERM', onTerminate)
      process.off('message', onMessage)
      rejectChild(error)
    })
    child.once('exit', (code, signal) => {
      clearTimeout(stableTimer)
      process.off('SIGINT', onInterrupt)
      process.off('SIGTERM', onTerminate)
      process.off('message', onMessage)
      if (!shuttingDown && code !== 0 && code !== RESTART_EXIT_CODE && existsSync(activationState)) {
        try {
          restoreEnvironment()
          rolledBack = true
          console.error('[atelier-launcher] Team 启动失败，已恢复切换前配置；正在重新启动原工作区。')
        } catch (error) {
          rejectChild(error)
          return
        }
      }
      resolveChild({ code, signal, shuttingDown, rolledBack })
    })
  })
}

let allowRollbackRestart = true
while (true) {
  const result = await runChild()
  if (result.shuttingDown || result.signal) {
    process.exitCode = result.code ?? 0
    break
  }
  if (result.code === RESTART_EXIT_CODE) {
    allowRollbackRestart = true
    preferActivationFile = true
    console.log('[atelier-launcher] 收到工作台重启请求，正在加载新配置…')
    await new Promise((resolveWait) => setTimeout(resolveWait, 200))
    continue
  }
  if (result.rolledBack && allowRollbackRestart) {
    allowRollbackRestart = false
    preferActivationFile = false
    await new Promise((resolveWait) => setTimeout(resolveWait, 200))
    continue
  }
  process.exitCode = result.code ?? 1
  break
}
