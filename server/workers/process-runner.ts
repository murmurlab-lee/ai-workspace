import { spawn, type ChildProcess } from 'node:child_process'
import { redactSensitiveText, sensitiveEnvironmentValues } from '../log.ts'

export interface WorkerProcessRequest {
  executable: string
  args: readonly string[]
  cwd: string
  env: NodeJS.ProcessEnv
  signal: AbortSignal
  timeoutMs: number
  label: string
  outputLimit?: number
}

export interface WorkerProcessResult {
  stdout: string
  stderr: string
}

function appendLimited(current: string, chunk: unknown, limit: number) {
  return `${current}${String(chunk)}`.slice(-limit)
}

function terminateProcessTree(child: ChildProcess, force: boolean) {
  if (!child.pid) return
  if (process.platform === 'win32') {
    if (child.exitCode !== null || child.signalCode) return
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      shell: false, windowsHide: true, stdio: 'ignore',
    })
    killer.on('error', () => child.kill('SIGKILL'))
    return
  }
  // 即使父进程已先退出，也继续按进程组强杀仍在运行的子孙进程。
  try {
    process.kill(-child.pid, force ? 'SIGKILL' : 'SIGTERM')
  } catch {
    child.kill(force ? 'SIGKILL' : 'SIGTERM')
  }
}

export class WorkerProcessError extends Error {
  readonly code: 'WORKER_PROCESS_TIMEOUT' | 'WORKER_PROCESS_CANCELLED' | 'WORKER_PROCESS_FAILED'

  constructor(code: WorkerProcessError['code'], message: string) {
    super(message)
    this.name = 'WorkerProcessError'
    this.code = code
  }
}

/** 启动无 shell、无交互输入的受限子进程，并在超时／取消时终止整个进程树。 */
export function runWorkerProcess(request: WorkerProcessRequest): Promise<WorkerProcessResult> {
  return new Promise((resolve, reject) => {
    if (request.signal.aborted) {
      reject(new WorkerProcessError('WORKER_PROCESS_CANCELLED', 'Worker 已取消。'))
      return
    }
    const outputLimit = request.outputLimit ?? 1_000_000
    const child = spawn(request.executable, [...request.args], {
      cwd: request.cwd,
      env: request.env,
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    let terminationStarted = false
    let terminationError: WorkerProcessError | undefined
    let forceTimer: NodeJS.Timeout | undefined
    const stop = (error: WorkerProcessError) => {
      terminationError ??= error
      if (terminationStarted) return
      terminationStarted = true
      terminateProcessTree(child, false)
      forceTimer = setTimeout(() => terminateProcessTree(child, true), 1_000)
      forceTimer.unref()
    }
    const finish = (action: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      if (forceTimer) clearTimeout(forceTimer)
      request.signal.removeEventListener('abort', abort)
      action()
    }
    const abort = () => stop(new WorkerProcessError('WORKER_PROCESS_CANCELLED', 'Worker 已取消，子进程已停止。'))
    const timeout = setTimeout(() => stop(new WorkerProcessError(
      'WORKER_PROCESS_TIMEOUT',
      `${request.label}超过 ${Math.round(request.timeoutMs / 1000)} 秒，已停止进程树。`,
    )), request.timeoutMs)
    timeout.unref()
    child.stdout.on('data', (chunk) => { stdout = appendLimited(stdout, chunk, outputLimit) })
    child.stderr.on('data', (chunk) => { stderr = appendLimited(stderr, chunk, outputLimit) })
    child.on('error', (reason) => finish(() => reject(terminationError ?? new WorkerProcessError(
      'WORKER_PROCESS_FAILED', `无法启动 ${request.label}：${redactSensitiveText(reason.message, sensitiveEnvironmentValues())}`,
    ))))
    child.on('close', (code) => {
      if (terminationStarted) terminateProcessTree(child, true)
      finish(() => {
        if (terminationError) { reject(terminationError); return }
        if (code === 0) { resolve({ stdout, stderr }); return }
        const detail = redactSensitiveText((stderr || stdout).trim().split('\n').slice(-12).join('\n'), sensitiveEnvironmentValues())
        reject(new WorkerProcessError(
          'WORKER_PROCESS_FAILED',
          `${request.label}返回退出码 ${code ?? '未知'}。${detail ? `\n${detail}` : ''}`,
        ))
      })
    })
    request.signal.addEventListener('abort', abort, { once: true })
  })
}
