import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { Job } from '../../src/features/jobs/types.ts'
import type { LeasedJob, QueueLease } from '../../src/features/jobs/queue-service.ts'
import type { Project } from '../../src/features/projects/types.ts'
import type { SkillManifest } from '../../src/registry/types.ts'
import type { FileRef } from '../../src/storage/types.ts'
import { createApplication, type AtelierApplication } from '../app.ts'
import { loadAppConfig } from '../config.ts'
import { AppDatabase } from '../db/index.ts'
import type { WorkspaceSnapshot } from '../workspace/service.ts'
import { DESIGN_TIMETABLE_QUEUE_KEY } from './design-timetable-adapter.ts'
import { nodeExecutable } from './node-executable.ts'

const manifest = JSON.parse(readFileSync(new URL('../../src/registry/manifests/design-timetable.json', import.meta.url), 'utf8')) as SkillManifest
const token = 's2-remote-worker-token-0123456789abcdef'
const rotatedToken = 's2-rotated-worker-token-abcdef0123456789'

interface RequestOptions {
  method?: string
  cookie?: string
  token?: string
  body?: unknown
}

async function request(origin: string, pathname: string, options: RequestOptions = {}) {
  return fetch(`${origin}${pathname}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(options.cookie ? { Cookie: options.cookie } : {}),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
}

function cookieFrom(response: Response) {
  const value = response.headers.get('set-cookie')
  assert.ok(value)
  return value.split(';')[0]
}

async function listen(application: AtelierApplication) {
  await new Promise<void>((resolveListen) => application.server.listen(0, '127.0.0.1', resolveListen))
  return `http://127.0.0.1:${(application.server.address() as AddressInfo).port}`
}

async function getJob(origin: string, id: string, cookie: string) {
  const response = await request(origin, `/api/jobs/${id}`, { cookie })
  assert.equal(response.status, 200)
  return await response.json() as Job
}

async function startWorker(directory: string, origin: string, workerToken: string) {
  const output: string[] = []
  const child = spawn(nodeExecutable(), ['server/workers/index.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      APP_MODE: 'team', ATELIER_DATA_DIR: directory, ATELIER_API_URL: `${origin}/api`,
      ATELIER_WORKER_TOKEN: workerToken, ATELIER_EMBEDDED_WORKER: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', (chunk) => output.push(String(chunk)))
  child.stderr.on('data', (chunk) => output.push(String(chunk)))
  return { child, output }
}

async function stopWorker(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode) return
  const exited = new Promise<void>((resolveExit) => child.once('exit', () => resolveExit()))
  child.kill('SIGTERM')
  const killer = setTimeout(() => child.kill('SIGKILL'), 3000)
  killer.unref()
  await exited
  clearTimeout(killer)
}

async function waitFor(origin: string, id: string, cookie: string, status: Job['status'], output: string[]) {
  for (let count = 0; count < 200; count += 1) {
    const job = await getJob(origin, id, cookie)
    if (job.status === status) return job
    if (job.status === 'failed') assert.fail(`独立 Worker 执行失败：${job.currentStep}\n${output.join('')}`)
    await new Promise((resolveWait) => setTimeout(resolveWait, 50))
  }
  assert.fail(`等待 ${status} 超时\n${output.join('')}`)
}

async function lease(origin: string, jobId: string, requestId: string, leaseMs = 60_000) {
  const response = await request(origin, '/api/worker/queue/lease-next', {
    method: 'POST', token,
    body: { jobId, workerId: 'browser-spoofed-worker', queueKeys: [DESIGN_TIMETABLE_QUEUE_KEY], leaseMs, requestId },
  })
  if (response.status !== 200) assert.fail(await response.text())
  const leased = await response.json() as LeasedJob | null
  assert.ok(leased)
  assert.equal(leased.job.id, jobId)
  assert.match(leased.lease.workerId, /^worker-[a-f0-9]{16}$/)
  return leased
}

test('独立 Worker 进程使用专用凭据，拒绝越权文件并完成崩溃接管、幂等与轮换验证', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-remote-worker-'))
  const config = loadAppConfig({
    APP_MODE: 'team', ATELIER_DATA_DIR: directory, ATELIER_EMBEDDED_WORKER: 'false', ATELIER_WORKER_TOKEN: token,
  }, directory)
  let application = createApplication(config)
  let origin = await listen(application)
  let child: ChildProcess | undefined
  const database = new AppDatabase(config.databasePath)
  t.after(async () => {
    if (child) await stopWorker(child)
    if (application.server.listening) await application.close()
    database.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  const setup = await request(origin, '/api/auth/setup', { method: 'POST', body: { username: 'linran', displayName: '林然', password: 'atelier-pass' } })
  assert.equal(setup.status, 201)
  const ownerCookie = cookieFrom(setup)
  assert.equal((await request(origin, '/api/jobs/bootstrap', { method: 'POST', cookie: ownerCookie, body: { jobs: [], providers: [], integrations: [] } })).status, 200)
  const projectResponse = await request(origin, '/api/projects', { method: 'POST', cookie: ownerCookie, body: { name: '独立 Worker 验证', description: '', memberIds: [] } })
  const project = await projectResponse.json() as Project

  async function createJob(key: string) {
    const response = await request(origin, '/api/jobs', {
      method: 'POST', cookie: ownerCookie,
      body: {
        skillVersionId: `${manifest.name}@${manifest.version}`, projectId: project.id,
        input: { start_date: '2026-01-05', duration: 20 }, owner: { id: 'forged', name: '伪造' }, idempotencyKey: key,
      },
    })
    assert.equal(response.status, 201)
    return await response.json() as Job
  }

  const first = await createJob('remote-first')
  const leaseBody = { workerId: 'untrusted', queueKeys: [DESIGN_TIMETABLE_QUEUE_KEY], leaseMs: 60_000, requestId: 'auth-check' }
  assert.equal((await request(origin, '/api/worker/queue/lease-next', { method: 'POST', body: leaseBody })).status, 401)
  assert.equal((await request(origin, '/api/worker/queue/lease-next', { method: 'POST', token: 'wrong-worker-token', body: leaseBody })).status, 401)
  assert.equal((await request(origin, '/api/worker/queue/lease-next', { method: 'POST', cookie: ownerCookie, body: leaseBody })).status, 401)
  assert.equal((await request(origin, '/api/queue/lease-next', { method: 'POST', token, body: leaseBody })).status, 401)
  assert.equal((await request(origin, '/api/integrations', { token })).status, 401)

  let running = await startWorker(directory, origin, token)
  child = running.child
  await waitFor(origin, first.id, ownerCookie, 'completed', running.output)
  await stopWorker(child)
  child = undefined
  const firstWorkspace = await (await request(origin, '/api/workspace', { cookie: ownerCookie })).json() as WorkspaceSnapshot
  const firstArtifact = firstWorkspace.artifacts.find((item) => item.jobId === first.id)
  assert.ok(firstArtifact)
  assert.equal(firstWorkspace.currentMember.used, 1)

  const second = await createJob('remote-cross-file')
  const secondLease = await lease(origin, second.id, 'remote-second-lease')
  const crossComplete = await request(origin, '/api/worker/queue/complete', {
    method: 'POST', token,
    body: {
      jobId: second.id, leaseId: secondLease.lease.leaseId, workerId: secondLease.lease.workerId,
      idempotencyKey: `${secondLease.lease.leaseId}:complete`, generatedFiles: { timetable: firstArtifact.file },
    },
  })
  assert.equal(crossComplete.status, 400)
  assert.match(await crossComplete.text(), /不属于当前任务/)
  assert.equal((await getJob(origin, second.id, ownerCookie)).status, 'running')
  assert.equal((await request(origin, '/api/worker/queue/fail', {
    method: 'POST', token,
    body: {
      jobId: second.id, leaseId: secondLease.lease.leaseId, workerId: 'spoofed-again', idempotencyKey: `${secondLease.lease.leaseId}:fail`,
      error: { code: 'TEST_CLEANUP', message: '跨任务文件校验完成', retryable: false },
    },
  })).status, 200)

  const third = await createJob('remote-crash-recovery')
  const expired = await lease(origin, third.id, 'remote-expired-lease', 1000)
  await new Promise((resolveWait) => setTimeout(resolveWait, 1150))
  running = await startWorker(directory, origin, token)
  child = running.child
  let replacement: QueueLease | undefined
  for (let count = 0; count < 100; count += 1) {
    const row = database.connection.prepare('SELECT lease_id, worker_id, expires_at FROM queue_leases WHERE job_id = ?').get(third.id) as { lease_id: string; worker_id: string; expires_at: string } | undefined
    if (row && row.lease_id !== expired.lease.leaseId) {
      replacement = { jobId: third.id, queueKey: DESIGN_TIMETABLE_QUEUE_KEY, attempt: 0, leaseId: row.lease_id, workerId: row.worker_id, leasedAt: '', expiresAt: row.expires_at }
      break
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 30))
  }
  assert.ok(replacement, '过期任务必须由重启后的独立 Worker 接管')
  assert.equal((await request(origin, '/api/worker/queue/heartbeat', {
    method: 'POST', token,
    body: { jobId: third.id, leaseId: expired.lease.leaseId, workerId: expired.lease.workerId, extendMs: 60_000 },
  })).status, 409)
  await waitFor(origin, third.id, ownerCookie, 'completed', running.output)
  await stopWorker(child)
  child = undefined

  const operationRows = database.connection.prepare('SELECT key, response_json FROM queue_operations').all() as unknown as Array<{ key: string; response_json: string }>
  const firstOperation = operationRows.find((row) => row.key.startsWith('["complete-v2"') && (JSON.parse(row.response_json) as Job).id === first.id)
  assert.ok(firstOperation)
  const operationKey = JSON.parse(firstOperation.key) as ['complete-v2', string, string]
  const firstLeaseId = operationKey[2].slice(0, -':complete'.length)
  const duplicate = await request(origin, '/api/worker/queue/complete', {
    method: 'POST', token,
    body: {
      jobId: first.id, leaseId: firstLeaseId, workerId: 'duplicate-worker', idempotencyKey: `${firstLeaseId}:complete`,
      generatedFiles: { timetable: firstArtifact.file as FileRef },
    },
  })
  if (duplicate.status !== 200) assert.fail(await duplicate.text())
  const afterDuplicate = await (await request(origin, '/api/workspace', { cookie: ownerCookie })).json() as WorkspaceSnapshot
  assert.equal(afterDuplicate.artifacts.filter((item) => item.jobId === first.id).length, 1)
  assert.equal(afterDuplicate.currentMember.used, 2)

  await application.close()
  const rotatedConfig = loadAppConfig({
    APP_MODE: 'team', ATELIER_DATA_DIR: directory, ATELIER_EMBEDDED_WORKER: 'false', ATELIER_WORKER_TOKEN: rotatedToken,
  }, directory)
  application = createApplication(rotatedConfig)
  origin = await listen(application)
  assert.equal((await request(origin, '/api/worker/queue/lease-next', { method: 'POST', token, body: { ...leaseBody, requestId: 'old-token' } })).status, 401)
  const accepted = await request(origin, '/api/worker/queue/lease-next', { method: 'POST', token: rotatedToken, body: { ...leaseBody, requestId: 'new-token' } })
  assert.equal(accepted.status, 200)
  assert.equal(await accepted.json(), null)
})
