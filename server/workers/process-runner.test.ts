import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { sanitizedWorkerEnvironment } from './process-environment.ts'
import { runWorkerProcess, WorkerProcessError } from './process-runner.ts'
import { nodeExecutable } from './node-executable.ts'

function request(script: string, timeoutMs = 5_000) {
  return {
    executable: nodeExecutable(),
    args: ['-e', script],
    cwd: process.cwd(),
    env: sanitizedWorkerEnvironment(process.env),
    signal: new AbortController().signal,
    timeoutMs,
    label: '测试 Worker',
  }
}

test('S5 子进程超时返回明确错误并终止进程树', async () => {
  await assert.rejects(
    runWorkerProcess(request('setTimeout(() => console.log("finished"), 5000)', 40)),
    (reason: unknown) => reason instanceof WorkerProcessError && reason.code === 'WORKER_PROCESS_TIMEOUT' && /已停止进程树/.test(reason.message),
  )
})

test('S5 子进程非零退出会截断并脱敏输出', async () => {
  await assert.rejects(
    runWorkerProcess(request('console.error("api_key=child-secret-value"); process.exit(2)')),
    (reason: unknown) => {
      assert.ok(reason instanceof WorkerProcessError)
      assert.equal(reason.code, 'WORKER_PROCESS_FAILED')
      assert.match(reason.message, /退出码 2/)
      assert.doesNotMatch(reason.message, /child-secret-value/)
      return true
    },
  )
})

test('S5 正常子进程仍返回标准输出', async () => {
  const result = await runWorkerProcess(request('console.log(JSON.stringify({ ok: true }))'))
  assert.deepEqual(JSON.parse(result.stdout), { ok: true })
})

test('P2 超时会强杀忽略 SIGTERM 的子孙进程，并在退出后才返回', async () => {
  const pidFile = join(tmpdir(), `atelier-worker-tree-${process.pid}-${Date.now()}.json`)
  const grandchild = 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)'
  const parent = `
    const { spawn } = require('node:child_process')
    const { writeFileSync } = require('node:fs')
    const child = spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'ignore' })
    process.on('SIGTERM', () => {})
    writeFileSync(${JSON.stringify(pidFile)}, JSON.stringify({ parent: process.pid, child: child.pid }))
    setInterval(() => {}, 1000)
  `
  let pids: { parent: number; child: number } | undefined
  const alive = (pid: number) => {
    try { process.kill(pid, 0); return true } catch { return false }
  }
  try {
    await assert.rejects(
      runWorkerProcess(request(parent, 1_000)),
      (reason: unknown) => reason instanceof WorkerProcessError && reason.code === 'WORKER_PROCESS_TIMEOUT',
    )
    pids = JSON.parse(readFileSync(pidFile, 'utf8')) as { parent: number; child: number }
    assert.equal(alive(pids.parent), false, '父进程应在超时 Promise 返回前退出')
    assert.equal(alive(pids.child), false, '忽略 SIGTERM 的子孙进程应被强制终止')
  } finally {
    if (pids) {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(pids.parent), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
      } else {
        try { process.kill(-pids.parent, 'SIGKILL') } catch { /* 进程组已退出 */ }
      }
      for (const pid of [pids.child, pids.parent]) {
        try { process.kill(pid, 'SIGKILL') } catch { /* 进程已退出 */ }
      }
    }
    rmSync(pidFile, { force: true })
  }
})
