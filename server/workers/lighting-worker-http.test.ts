import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import type { ApiProvider } from '../../src/features/integrations/types.ts'
import type { Job, JobStatus } from '../../src/features/jobs/types.ts'
import type { Member } from '../../src/features/members/types.ts'
import type { Project } from '../../src/features/projects/types.ts'
import type { SkillManifest } from '../../src/registry/types.ts'
import type { FileRef, UploadSession } from '../../src/storage/types.ts'
import { createApplication, type AtelierApplication } from '../app.ts'
import { loadAppConfig } from '../config.ts'
import type { WorkspaceSnapshot } from '../workspace/service.ts'
import { designTimetableAdapter } from './design-timetable-adapter.ts'
import { LightingConsultantAdapter, LIGHTING_QUEUE_KEY } from './lighting-consultant-adapter.ts'
import type { LightingProviderGateway } from './lighting-provider-gateway.ts'
import type { PythonRunner, PythonRunRequest } from './python-runner.ts'
import { RemoteSkillWorkerGateway } from './remote-gateway.ts'
import { SkillWorkerRuntime } from './runtime.ts'

const manifest = JSON.parse(readFileSync(new URL('../../src/registry/manifests/lighting-consultant.json', import.meta.url), 'utf8')) as SkillManifest
const pixel = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])

interface RequestOptions { method?: string; cookie?: string; body?: unknown; rawBody?: Uint8Array; contentType?: string }
async function request(origin: string, pathname: string, options: RequestOptions = {}) {
  return fetch(`${origin}${pathname}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body === undefined && options.rawBody === undefined ? {} : { 'Content-Type': options.contentType ?? 'application/json' }),
      ...(options.cookie ? { Cookie: options.cookie } : {}),
    },
    body: options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  })
}
function cookieFrom(response: Response) {
  const value = response.headers.get('set-cookie')
  assert.ok(value)
  return value.split(';')[0]
}
async function login(origin: string, username: string, password: string) {
  const response = await request(origin, '/api/auth/login', { method: 'POST', body: { username, password } })
  assert.equal(response.status, 200)
  return cookieFrom(response)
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
async function waitFor(origin: string, id: string, cookie: string, status: JobStatus, stepId?: string) {
  for (let count = 0; count < 150; count += 1) {
    const job = await getJob(origin, id, cookie)
    if (job.status === 'failed') assert.fail(`照明 Worker 执行失败：${job.currentStep}\n${job.events.slice(-6).map((event) => `${event.event}:${event.stepId ?? '-'}:${event.message}`).join('\n')}`)
    if (job.status === status && (!stepId || job.manifestSnapshot.workflow[job.currentStepIndex]?.id === stepId)) return job
    await new Promise((resolveWait) => setTimeout(resolveWait, 50))
  }
  assert.fail(`等待 ${status}/${stepId ?? '*'} 超时`)
}
async function upload(origin: string, cookie: string, projectId: string, fileName: string) {
  const prepared = await request(origin, '/api/storage/uploads', {
    method: 'POST', cookie, body: { projectId, fileName, mimeType: 'image/png', size: pixel.byteLength },
  })
  assert.equal(prepared.status, 201)
  const session = await prepared.json() as UploadSession
  assert.equal((await request(origin, session.uploadUrl!, { method: 'PUT', cookie, rawBody: pixel, contentType: 'image/png' })).status, 200)
  const completed = await request(origin, `/api/storage/uploads/${session.uploadId}/complete`, { method: 'POST', cookie, body: {} })
  assert.equal(completed.status, 200)
  return await completed.json() as FileRef
}

class SyntheticPython implements PythonRunner {
  async run(request: PythonRunRequest) {
    const workDir = request.cwd
    if (request.args[0] === '-c') return { stdout: JSON.stringify({ width: 1, height: 1 }), stderr: '' }
    if (request.args[0].endsWith('run_pipeline.py')) {
      await mkdir(resolve(workDir, 'out'), { recursive: true })
      await writeFile(resolve(workDir, 'out', '照度计算图_合成照明项目_视角1.png'), pixel)
      await writeFile(resolve(workDir, 'out', '灯具分析图_合成照明项目_视角1.png'), pixel)
      await writeFile(resolve(workDir, 'out', '灯具表_合成照明项目_视角1.md'), '# 合成测试灯具表\n\n未调用真实 Radiance。')
      return { stdout: '', stderr: '' }
    }
    if (request.args[0].endsWith('stats_check.py')) return { stdout: '{"ok":true}', stderr: '' }
    const command = request.args[1]
    if (command === 'prepare') {
      await writeFile(resolve(workDir, 'prepare-result.json'), JSON.stringify({ autoPlan: false }))
      await writeFile(resolve(workDir, 'base.png'), pixel)
      await writeFile(resolve(workDir, 'base_2048.png'), pixel)
      await writeFile(resolve(workDir, 'plan_source.png'), pixel)
    }
    if (command === 'render_plan') {
      await writeFile(resolve(workDir, 'plan_base.png'), pixel)
      await writeFile(resolve(workDir, 'plan_geo.json'), JSON.stringify({ px_per_m: 150, margin: 0, img_w: 1, img_h: 1, world_w: 5, world_h: 4 }))
    }
    if (command === 'resize_night') await writeFile(resolve(workDir, 'night_2048.png'), pixel)
    return { stdout: '', stderr: '' }
  }
}

const prefill = {
  plan_model: { poly: [[0, 0], [5, 0], [5, 4], [0, 4]], furniture: {}, interior_walls: [] },
  camera: { cx: 2, cy: -2, cz: 1.6, yaw_deg: 0, pitch_deg: 5, f: 1000, v0p: 0 },
  boundary: { nodes: [[0, 0], [1, 0], [0, 1]], closed: true },
  points: [{ code: 'L1', type: '嵌装防眩射灯', mount: 'ceiling', x: 0, y: 0, watt: 8, cct: 3000, beam: 24 }], area_sources: [],
}

test('照明独立远程 Worker 全链路使用合成输入、三次确认、夜景复核、权限与重启恢复', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-lighting-http-'))
  const workerToken = 'lighting-remote-worker-token-0123456789'
  const config = loadAppConfig({ APP_MODE: 'team', ATELIER_DATA_DIR: directory, ATELIER_EMBEDDED_WORKER: 'false', ATELIER_WORKER_TOKEN: workerToken }, directory)
  let nightCalls = 0
  const gateway: LightingProviderGateway = {
    prefill: async () => structuredClone(prefill),
    generateNight: async () => { nightCalls += 1; return pixel },
  }
  const adapter = new LightingConsultantAdapter({
    skillRoot: resolve('skills/lighting-consultant'), workRoot: resolve(directory, 'work'), python: new SyntheticPython(), providers: gateway,
  })
  let application = createApplication(config)
  let origin = await listen(application)
  const worker = new SkillWorkerRuntime({
    gateway: new RemoteSkillWorkerGateway({ apiUrl: `${origin}/api`, token: workerToken }),
    adapters: [designTimetableAdapter, adapter], queueKeys: [LIGHTING_QUEUE_KEY],
  })
  worker.start()
  t.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  try {
    const setup = await request(origin, '/api/auth/setup', { method: 'POST', body: { username: 'linran', displayName: '林然', password: 'atelier-pass' } })
    assert.equal(setup.status, 201)
    const ownerCookie = cookieFrom(setup)
    const createMember = async (username: string, displayName: string) => {
      const response = await request(origin, '/api/members', { method: 'POST', cookie: ownerCookie, body: { username, displayName, password: `${username}-pass`, accessRole: 'member', jobTitle: '设计师' } })
      assert.equal(response.status, 201)
      return await response.json() as Member
    }
    const chen = await createMember('chenmo', '陈墨')
    const xu = await createMember('xuchuan', '许川')
    const chenCookie = await login(origin, 'chenmo', 'chenmo-pass')
    const xuCookie = await login(origin, 'xuchuan', 'xuchuan-pass')
    assert.equal((await request(origin, '/api/jobs/bootstrap', { method: 'POST', cookie: ownerCookie, body: { jobs: [], providers: [], integrations: [] } })).status, 200)
    const providerIds: string[] = []
    for (const role of ['vision', 'image']) {
      const response = await request(origin, '/api/integrations/providers', {
        method: 'POST', cookie: ownerCookie,
        body: {
          name: `合成 ${role}`, service: '测试替身', model: `${role}-test`, healthUrl: 'https://provider.invalid/health', baseUrl: 'https://provider.invalid/v1',
          endpoint: `/api/providers/synthetic-${role}`, credentialEnv: '', apiKey: `not-sent-${role}`, maxConcurrent: 1, requestsPerMinute: 60, description: '仅用于测试上下文',
        },
      })
      assert.equal(response.status, 201)
      const provider = await response.json() as ApiProvider
      providerIds.push(provider.id)
      const bound = await request(origin, `/api/integrations/skills/${manifest.name}`, {
        method: 'PUT', cookie: ownerCookie,
        body: { providerId: provider.id, fallbackSkillName: manifest.display_name, role: role === 'vision' ? 'vision' : 'image_generation' },
      })
      assert.equal(bound.status, 200)
    }
    const projectResponse = await request(origin, '/api/projects', { method: 'POST', cookie: ownerCookie, body: { name: '合成照明项目', description: '无外部请求', memberIds: [chen.id] } })
    assert.equal(projectResponse.status, 201)
    const project = await projectResponse.json() as Project
    const daylight = await upload(origin, chenCookie, project.id, 'daylight.png')
    const plan = await upload(origin, chenCookie, project.id, 'plan.png')
    const createdResponse = await request(origin, '/api/jobs', {
      method: 'POST', cookie: chenCookie,
      body: {
        skillVersionId: `${manifest.name}@${manifest.version}`, manifest, projectId: project.id,
        input: { project: '伪造名', daylight_image: daylight, plan_file: plan, area_m2: 20, cct: 3000, height_m: 3, space_type: '商店' },
        owner: { id: xu.id, name: xu.name }, queueKey: 'forged', idempotencyKey: 'synthetic-lighting-full-flow',
      },
    })
    assert.equal(createdResponse.status, 201)
    const created = await createdResponse.json() as Job
    assert.equal(created.ownerId, chen.id)
    assert.equal(created.queueKey, LIGHTING_QUEUE_KEY)
    assert.equal((await request(origin, `/api/jobs/${created.id}`, { cookie: xuCookie })).status, 404)

    const camera = await waitFor(origin, created.id, chenCookie, 'waiting_confirmation', 'camera')
    assert.ok(camera.executionState?.data.annotation)
    const annotationResponse = await request(origin, `/api/jobs/${created.id}/annotation`, { cookie: chenCookie })
    assert.equal(annotationResponse.status, 200)
    const annotationHtml = await annotationResponse.text()
    assert.match(annotationHtml, /annotation\/data\.js/)
    assert.match(annotationHtml, /annotation\/annotation\.js/)
    assert.doesNotMatch(annotationHtml, /parent\.postMessage/)
    const annotationData = await request(origin, `/api/jobs/${created.id}/annotation/data.js`, { cookie: chenCookie })
    assert.equal(annotationData.status, 200)
    assert.match(await annotationData.text(), /合成照明项目/)
    const annotationScript = await request(origin, `/api/jobs/${created.id}/annotation/annotation.js`, { cookie: chenCookie })
    assert.equal(annotationScript.status, 200)
    assert.match(await annotationScript.text(), /parent\.postMessage/)
    assert.doesNotMatch(annotationHtml, /not-sent-vision/)
    assert.equal((await request(origin, `/api/jobs/${created.id}/annotation`, { cookie: xuCookie })).status, 404)
    const baseAnnotation = camera.executionState!.data.annotation as Record<string, unknown>
    assert.equal((await request(origin, `/api/jobs/${created.id}/confirm`, { method: 'POST', cookie: chenCookie, body: { decision: 'confirm' } })).status, 400)
    const cameraConfirmed = await request(origin, `/api/jobs/${created.id}/confirm`, { method: 'POST', cookie: chenCookie, body: { decision: 'confirm', data: { annotation: baseAnnotation } } })
    assert.equal(cameraConfirmed.status, 200)

    const boundary = await waitFor(origin, created.id, chenCookie, 'waiting_confirmation', 'boundary')
    const boundaryAnnotation = boundary.executionState!.data.annotation as Record<string, unknown>
    assert.equal((await request(origin, `/api/jobs/${created.id}/confirm`, {
      method: 'POST', cookie: chenCookie,
      body: { decision: 'confirm', data: { annotation: { ...boundaryAnnotation, boundary: { nodes: [[0, 0], [1, 0], [0, 1]], closed: true, smooth: false } } } },
    })).status, 200)

    const fixtures = await waitFor(origin, created.id, chenCookie, 'waiting_confirmation', 'fixtures')
    const fixtureAnnotation = fixtures.executionState!.data.annotation as Record<string, unknown>
    const fixtureConfirmed = await request(origin, `/api/jobs/${created.id}/confirm`, {
      method: 'POST', cookie: chenCookie,
      body: { decision: 'confirm', data: { annotation: { ...fixtureAnnotation, boundary: { nodes: [[0, 0], [1, 0], [0, 1]], closed: true, smooth: false }, points: prefill.points, area_sources: [] } } },
    })
    assert.equal(fixtureConfirmed.status, 200, await fixtureConfirmed.text())

    const firstNight = await waitFor(origin, created.id, chenCookie, 'waiting_confirmation', 'night_review')
    assert.equal(nightCalls, 1)
    assert.ok(firstNight.executionState?.data.intermediateFiles)
    const firstCandidate = firstNight.executionState?.data.nightCandidate as { sha256: string; attempt: number; generation: number }
    assert.equal(firstCandidate.generation, 1)
    assert.equal((await request(origin, `/api/jobs/${created.id}/confirm`, { method: 'POST', cookie: chenCookie, body: { decision: 'revise', note: '合成测试退回' } })).status, 200)
    const secondNight = await waitFor(origin, created.id, chenCookie, 'waiting_confirmation', 'night_review')
    assert.equal(nightCalls, 2)
    const secondCandidate = secondNight.executionState?.data.nightCandidate as { sha256: string; attempt: number; generation: number }
    assert.equal(secondCandidate.generation, 2)
    assert.ok(secondCandidate.attempt > firstCandidate.attempt)
    const secondFile = secondNight.executionState?.data.intermediateFiles as { night: { id: string } }
    const nightApproval = await request(origin, `/api/jobs/${created.id}/confirm`, {
      method: 'POST', cookie: chenCookie,
      body: { decision: 'confirm', note: '合成测试验收', data: { approvedNight: { fileId: 'forged-file', sha256: '0'.repeat(64), attempt: 0, generation: 0 } } },
    })
    assert.equal(nightApproval.status, 200)
    const approved = (await nightApproval.json() as Job).executionState?.confirmations.night_review.approvedNight
    assert.deepEqual(approved, { fileId: secondFile.night.id, ...secondCandidate })
    const completed = await waitFor(origin, created.id, chenCookie, 'completed', 'deliver')
    assert.equal(completed.cost, 12)
    assert.deepEqual(completed.executionState?.confirmations.night_review.approvedNight, approved)

    const workspaceResponse = await request(origin, '/api/workspace', { cookie: chenCookie })
    assert.equal(workspaceResponse.status, 200)
    const workspace = await workspaceResponse.json() as WorkspaceSnapshot
    const artifacts = workspace.artifacts.filter((item) => item.jobId === created.id)
    assert.deepEqual(new Set(artifacts.map((item) => item.name)), new Set(['合成照明项目_夜景效果图', '合成照明项目_照度计算图', '合成照明项目_灯具分析图', '合成照明项目_灯具表']))
    assert.equal(workspace.members.find((member) => member.id === chen.id)?.used, 12)
    assert.ok(artifacts.every((item) => item.file.size > 0))
    const downloadPath = `/api/storage/files/${artifacts[0].file.id}/content`
    assert.equal((await request(origin, downloadPath, { cookie: xuCookie })).status, 404)
    assert.equal((await request(origin, downloadPath, { cookie: chenCookie })).status, 200)

    await worker.stop()
    await application.close()
    application = createApplication(config)
    origin = await listen(application)
    const restored = await getJob(origin, created.id, chenCookie)
    assert.equal(restored.status, 'completed')
    assert.equal(restored.currentStepIndex, 8)
    assert.equal((await request(origin, downloadPath, { cookie: chenCookie })).status, 200)
    const restoredWorkspace = await (await request(origin, '/api/workspace', { cookie: chenCookie })).json() as WorkspaceSnapshot
    assert.equal(restoredWorkspace.artifacts.filter((item) => item.jobId === created.id).length, 4)
    assert.equal(restoredWorkspace.members.find((member) => member.id === chen.id)?.used, 12)
  } finally {
    await worker.stop()
    if (application.server.listening) await application.close()
  }
})
