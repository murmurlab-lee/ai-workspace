import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { Job, JobStatus } from '../src/features/jobs/types.ts'
import type { SkillManifest } from '../src/registry/types.ts'
import { createApplication } from './app.ts'
import { loadAppConfig } from './config.ts'

function manifest(name: string) {
  return JSON.parse(readFileSync(new URL(`../src/registry/manifests/${name}.json`, import.meta.url), 'utf8')) as SkillManifest
}

function job(id: string, skill: SkillManifest, status: JobStatus, currentStepIndex = 0): Job {
  const now = new Date().toISOString()
  return {
    id, title: `${skill.display_name}测试`, skillId: skill.name, skillVersionId: `${skill.name}@${skill.version}`,
    manifestSnapshot: skill, ownerId: 'member-linran', owner: '林然', projectId: 'project-demo', project: '示例项目',
    createdAt: now, updatedAt: now, status, progress: status === 'completed' ? 100 : 0, cost: 0,
    currentStep: skill.workflow[currentStepIndex]?.title ?? '示例', currentStepIndex, attempt: 0, summary: '示例', inputSnapshot: {},
    queueKey: skill.extensions?.execution?.queueKey ?? 'local', pendingGate: status === 'waiting_confirmation' ? skill.workflow[currentStepIndex]?.gate : undefined,
    events: [],
  }
}

async function request(origin: string, path: string, method = 'GET', body?: unknown) {
  return fetch(`${origin}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

test('Demo 示例状态一致，manifest 禁止规则覆盖创建、确认、重试、入队和领取', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-demo-execution-'))
  const config = loadAppConfig({ APP_MODE: 'demo', ATELIER_DATA_DIR: directory }, directory)
  const application = createApplication(config)
  await new Promise<void>((resolve) => application.server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${(application.server.address() as AddressInfo).port}`
  try {
    const pdf = manifest('pdf-to-html-slides-v3')
    const cad = manifest('cad-detail-to-rhino-gh')
    const timetable = manifest('design-timetable')
    const blockedPdf = job('A-1032', pdf, 'failed', 1)
    blockedPdf.manifestSnapshot.extensions!.execution!.demo!.allow_new_tasks = true
    const confirmationIndex = cad.workflow.findIndex((step) => step.gate)
    const queuedBlocked = job('A-1099', pdf, 'queued')
    queuedBlocked.manifestSnapshot.extensions!.execution!.demo!.allow_new_tasks = true
    const queuedAllowed = job('A-1037', timetable, 'queued')
    queuedAllowed.queueKey = 'local'
    const jobs = [
      job('A-1035', pdf, 'completed', 4), blockedPdf, queuedBlocked, queuedAllowed,
      job('A-1033', cad, 'waiting_confirmation', confirmationIndex),
    ]
    const bootstrapped = await request(origin, '/api/jobs/bootstrap', 'POST', { jobs, providers: [], integrations: [] })
    assert.equal(bootstrapped.status, 200)
    const demoSource = readFileSync(new URL('../src/data/demo.ts', import.meta.url), 'utf8')
    assert.match(demoSource, /id: 'A-1035'[^\n]+status: 'completed'/)

    const create = await request(origin, '/api/jobs', 'POST', {
      skillVersionId: blockedPdf.skillVersionId, manifest: blockedPdf.manifestSnapshot,
      input: blockedPdf.inputSnapshot, owner: { id: blockedPdf.ownerId, name: blockedPdf.owner }, idempotencyKey: 'demo-blocked-create',
    })
    assert.equal(create.status, 403)
    assert.equal((await request(origin, '/api/jobs/A-1033/confirm', 'POST', { decision: 'confirm' })).status, 403)
    assert.equal((await request(origin, '/api/jobs/A-1032/retry', 'POST', {})).status, 403)
    assert.equal((await request(origin, '/api/queue/enqueue', 'POST', {
      jobId: queuedBlocked.id, queueKey: queuedBlocked.queueKey, attempt: 0, idempotencyKey: 'demo-blocked-enqueue',
    })).status, 403)

    const leased = await request(origin, '/api/queue/lease-next', 'POST', {
      workerId: 'demo-test-worker', requestId: 'demo-lease-filter', queueKeys: ['worker:pdf-to-html-slides-v3', 'local'], leaseMs: 30_000,
    })
    assert.equal(leased.status, 200)
    const lease = await leased.json() as { job: Job } | null
    assert.equal(lease?.job.id, queuedAllowed.id)
    assert.equal(((await (await request(origin, `/api/jobs/${queuedBlocked.id}`)).json()) as Job).status, 'queued')
  } finally {
    await application.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
