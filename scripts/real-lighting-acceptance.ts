import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createApplication } from '../server/app.ts'
import { loadAppConfig } from '../server/config.ts'
import { LightingConsultantAdapter } from '../server/workers/lighting-consultant-adapter.ts'
import type { LightingProviderGateway } from '../server/workers/lighting-provider-gateway.ts'
import { ProcessPythonRunner } from '../server/workers/python-runner.ts'
import { RemoteSkillWorkerGateway } from '../server/workers/remote-gateway.ts'
import { SkillWorkerRuntime } from '../server/workers/runtime.ts'
import type { Job } from '../src/features/jobs/types.ts'
import type { SkillManifest } from '../src/registry/types.ts'

/**
 * 真实 Python / Radiance 回归：使用已确认的过程数据与已验收夜景，不调用外部模型。
 * 私有素材通过 ATELIER_LIGHTING_FIXTURE_DIR 注入，不进入开源仓库。
 */
const root = resolve(import.meta.dirname, '..')
const fixtureRoot = resolve(process.env.ATELIER_LIGHTING_FIXTURE_DIR ?? resolve(root, 'test-inputs/home-living-room'))
const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')
const outputRoot = resolve(process.env.ATELIER_LIGHTING_TEST_OUTPUT ?? resolve(root, 'test-outputs/lighting-real-regression'), stamp)
const dataDir = resolve(outputRoot, 'team-data')
const deliverableDir = resolve(outputRoot, 'deliverables')
const requiredFixtures = ['home.jpg', '平面图-home.pdf', '灯光标注_home客厅_2.7m.json', 'plan_model_home.json', 'kimi-night.png']
for (const fileName of requiredFixtures) {
  assert.ok(existsSync(resolve(fixtureRoot, fileName)), `缺少回归素材：${resolve(fixtureRoot, fileName)}`)
}
await mkdir(deliverableDir, { recursive: true })

const manifest = JSON.parse(readFileSync(resolve(root, 'src/registry/manifests/lighting-consultant.json'), 'utf8')) as SkillManifest
const processData = JSON.parse(readFileSync(resolve(fixtureRoot, '灯光标注_home客厅_2.7m.json'), 'utf8')) as Record<string, unknown>
const planModel = JSON.parse(readFileSync(resolve(fixtureRoot, 'plan_model_home.json'), 'utf8')) as Record<string, unknown>
const bridge: LightingProviderGateway = {
  prefill: async () => ({
    plan_model: planModel,
    camera: processData.camera as Record<string, unknown>,
    boundary: processData.boundary as { closed?: boolean; smooth?: boolean; nodes: unknown[] },
    points: processData.points as Array<Record<string, unknown>>,
    area_sources: processData.area_sources as Array<Record<string, unknown>>,
  }),
  generateNight: async () => new Uint8Array(await readFile(resolve(fixtureRoot, 'kimi-night.png'))),
}
const bundledPython = resolve(root, process.platform === 'win32' ? '.venv-lighting/Scripts/python.exe' : '.venv-lighting/bin/python')
const pythonPath = process.env.ATELIER_PYTHON ?? (existsSync(bundledPython) ? bundledPython : 'python')
const adapter = new LightingConsultantAdapter({
  skillRoot: resolve(root, 'skills/lighting-consultant'),
  workRoot: resolve(dataDir, 'worker/lighting-consultant'),
  python: new ProcessPythonRunner(pythonPath, {
    ...process.env,
    PYTHONUTF8: '1',
    ATELIER_CJK_FONT: process.env.ATELIER_CJK_FONT ?? (process.platform === 'win32' ? 'C:\\Windows\\Fonts\\msyh.ttc' : ''),
    ATELIER_CJK_FONT_BOLD: process.env.ATELIER_CJK_FONT_BOLD ?? (process.platform === 'win32' ? 'C:\\Windows\\Fonts\\msyhbd.ttc' : ''),
  }),
  providers: bridge,
})
const workerToken = 'real-lighting-remote-worker-token-0123456789'
const config = loadAppConfig({ APP_MODE: 'team', ATELIER_DATA_DIR: dataDir, ATELIER_DIST_DIR: resolve(root, 'dist'), ATELIER_EMBEDDED_WORKER: 'false', ATELIER_WORKER_TOKEN: workerToken }, root)
const application = createApplication(config)
await new Promise<void>((done) => application.server.listen(0, '127.0.0.1', done))
const address = application.server.address()
assert.ok(address && typeof address === 'object')
const origin = `http://127.0.0.1:${address.port}`
const worker = new SkillWorkerRuntime({
  gateway: new RemoteSkillWorkerGateway({ apiUrl: `${origin}/api`, token: workerToken }),
  adapters: [adapter], queueKeys: [manifest.extensions!.execution!.queueKey],
})
worker.start()

async function request(pathname: string, options: { method?: string; cookie?: string; body?: unknown; rawBody?: Uint8Array; contentType?: string } = {}) {
  return fetch(`${origin}${pathname}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body === undefined && options.rawBody === undefined ? {} : { 'Content-Type': options.contentType ?? 'application/json' }),
      ...(options.cookie ? { Cookie: options.cookie } : {}),
    },
    body: options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  })
}
async function expectStatus(response: Response, status: number) {
  if (response.status !== status) throw new Error(`${response.url} 返回 ${response.status}：${await response.text()}`)
  return response
}
function cookieFrom(response: Response) {
  const value = response.headers.get('set-cookie')
  assert.ok(value)
  return value.split(';')[0]
}
async function upload(cookie: string, projectId: string, fileName: string, mimeType: string) {
  const bytes = new Uint8Array(await readFile(resolve(fixtureRoot, fileName)))
  const prepared = await expectStatus(await request('/api/storage/uploads', {
    method: 'POST', cookie, body: { projectId, fileName, mimeType, size: bytes.byteLength },
  }), 201)
  const session = await prepared.json() as { uploadId: string; uploadUrl: string }
  await expectStatus(await request(session.uploadUrl, { method: 'PUT', cookie, rawBody: bytes, contentType: mimeType }), 200)
  const completed = await expectStatus(await request(`/api/storage/uploads/${session.uploadId}/complete`, { method: 'POST', cookie, body: {} }), 200)
  return completed.json()
}
async function getJob(id: string, cookie: string) {
  const response = await expectStatus(await request(`/api/jobs/${id}`, { cookie }), 200)
  return response.json() as Promise<Job>
}
async function waitFor(id: string, cookie: string, status: Job['status'], stepId: string) {
  const deadline = Date.now() + 10 * 60 * 1000
  while (Date.now() < deadline) {
    const job = await getJob(id, cookie)
    if (job.status === 'failed') throw new Error(`真实 Worker 失败：${job.events.at(-1)?.message ?? job.currentStep}`)
    if (job.status === status && job.manifestSnapshot.workflow[job.currentStepIndex]?.id === stepId) return job
    await new Promise((done) => setTimeout(done, 300))
  }
  throw new Error(`等待 ${status}/${stepId} 超时`)
}
async function confirm(id: string, cookie: string, annotation?: Record<string, unknown>) {
  const response = await expectStatus(await request(`/api/jobs/${id}/confirm`, {
    method: 'POST', cookie,
    body: { decision: 'confirm', ...(annotation ? { data: { annotation } } : {}) },
  }), 200)
  return response.json() as Promise<Job>
}

const checks: string[] = []
try {
  console.log(`[real-lighting] Python：${pythonPath}`)
  console.log(`[real-lighting] 独立测试数据：${outputRoot}`)
  const setup = await expectStatus(await request('/api/auth/setup', {
    method: 'POST', body: { username: 'regression-admin', displayName: '真实链路回归', password: 'local-regression-only' },
  }), 201)
  const cookie = cookieFrom(setup)
  await expectStatus(await request('/api/jobs/bootstrap', { method: 'POST', cookie, body: { jobs: [], providers: [], integrations: [] } }), 200)
  for (const provider of [
    { role: 'vision', name: '已确认过程 JSON', model: 'provided-process-data-v1' },
    { role: 'image', name: '已验收 Kimi 夜景', model: 'accepted-kimi-night-v1' },
  ]) {
    const response = await expectStatus(await request('/api/integrations/providers', {
      method: 'POST', cookie,
      body: {
        name: provider.name, service: '真实 Worker 回归桥接', model: provider.model,
        healthUrl: 'https://provider.invalid/health', baseUrl: 'https://provider.invalid/v1',
        endpoint: `/api/providers/regression-${provider.role}`, credentialEnv: '',
        apiKey: `local-regression-not-sent-${provider.role}`, maxConcurrent: 1,
        requestsPerMinute: 60, description: '固定本地输入，不发出外部模型请求。',
      },
    }), 201)
    const saved = await response.json() as { id: string }
    await expectStatus(await request(`/api/integrations/skills/${manifest.name}`, {
      method: 'PUT', cookie,
      body: { providerId: saved.id, fallbackSkillName: manifest.display_name, role: provider.role === 'vision' ? 'vision' : 'image_generation' },
    }), 200)
  }
  const projectResponse = await expectStatus(await request('/api/projects', {
    method: 'POST', cookie,
    body: { name: 'home客厅真实链路回归', description: '93㎡住宅客厅；2.7m；3000K；真实 Python / Radiance。', memberIds: [] },
  }), 201)
  const project = await projectResponse.json() as { id: string }
  const daylight = await upload(cookie, project.id, 'home.jpg', 'image/jpeg')
  const plan = await upload(cookie, project.id, '平面图-home.pdf', 'application/pdf')
  const createdResponse = await expectStatus(await request('/api/jobs', {
    method: 'POST', cookie,
    body: {
      skillVersionId: `${manifest.name}@${manifest.version}`, manifest, projectId: project.id,
      input: { project: 'home客厅', daylight_image: daylight, plan_file: plan, area_m2: 93, cct: 3000, height_m: 2.7, space_type: '住宅' },
      queueKey: 'forged', idempotencyKey: `home-living-room-real-regression-${stamp}`,
    },
  }), 201)
  const created = await createdResponse.json() as Job
  console.log(`[real-lighting] 任务 ${created.id} 已进入真实服务端队列`)

  const camera = await waitFor(created.id, cookie, 'waiting_confirmation', 'camera')
  const cameraAnnotation = camera.executionState?.data.annotation as Record<string, unknown>
  assert.ok(cameraAnnotation)
  assert.equal((cameraAnnotation.points as unknown[]).length, 10)
  assert.equal(((cameraAnnotation.boundary as { nodes: unknown[] }).nodes).length, 4)
  await expectStatus(await request(`/api/jobs/${created.id}/annotation`), 401)
  for (const resource of ['', '/data.js', '/annotation.js']) {
    const response = await expectStatus(await request(`/api/jobs/${created.id}/annotation${resource}`, { cookie }), 200)
    const csp = response.headers.get('content-security-policy') ?? ''
    assert.ok(csp.includes("default-src 'none'"))
    assert.ok(csp.includes("script-src 'self'"))
    assert.ok(csp.includes("connect-src 'none'"))
    assert.ok(!csp.includes("script-src 'unsafe-inline'"))
    const content = await response.text()
    if (!resource) {
      assert.doesNotMatch(content, /\son[a-z]+=/i)
      assert.doesNotMatch(content, /<script>/i)
    }
    if (resource === '/annotation.js') assert.doesNotMatch(content, /\.innerHTML\s*=/)
    if (resource === '/data.js') assert.ok(content.includes('globalThis.ATELIER_LIGHTING='))
  }
  checks.push('标注台：HTML、数据和脚本均鉴权；严格 CSP 与外置资源生效')
  const maliciousCamera = structuredClone(cameraAnnotation)
  ;(maliciousCamera.points as Array<{ code: string }>)[0].code = 'L1\n!command-injection'
  await expectStatus(await request(`/api/jobs/${created.id}/confirm`, {
    method: 'POST', cookie, body: { decision: 'confirm', data: { annotation: maliciousCamera } },
  }), 400)
  const cameraSubmission = structuredClone(cameraAnnotation)
  cameraSubmission.points = []
  const cameraConfirmed = await confirm(created.id, cookie, cameraSubmission)
  const savedCamera = cameraConfirmed.executionState?.confirmations.camera?.annotation as { points: unknown[] }
  assert.equal(savedCamera.points.length, 10)
  checks.push('相机确认：恶意灯具编号返回 400；非当前阶段字段由服务端重建')

  const boundary = await waitFor(created.id, cookie, 'waiting_confirmation', 'boundary')
  await confirm(created.id, cookie, boundary.executionState?.data.annotation as Record<string, unknown>)
  checks.push('空间边界确认：服务端已从 camera_fit 继续')

  const fixtures = await waitFor(created.id, cookie, 'waiting_confirmation', 'fixtures')
  const fixtureAnnotation = fixtures.executionState?.data.annotation as Record<string, unknown>
  assert.equal(fixtureAnnotation.height_m, 2.7)
  const points = fixtureAnnotation.points as Array<{ cct: number; seg?: boolean; z?: number }>
  assert.ok(points.every((point) => point.cct === 3000))
  assert.ok(points.filter((point) => point.seg).every((point) => point.z === 2.7))
  const maliciousFixtures = structuredClone(fixtureAnnotation)
  ;(maliciousFixtures.points as Array<{ code: string }>)[0].code = 'L1-01\n!command-injection'
  await expectStatus(await request(`/api/jobs/${created.id}/confirm`, {
    method: 'POST', cookie, body: { decision: 'confirm', data: { annotation: maliciousFixtures } },
  }), 400)
  await confirm(created.id, cookie, fixtureAnnotation)
  checks.push('灯具确认：3000K、层高与灯带安装高度 2.7m；恶意编号返回 400')

  const night = await waitFor(created.id, cookie, 'waiting_confirmation', 'night_review')
  assert.ok(night.executionState?.data.intermediateFiles)
  await confirm(created.id, cookie)
  checks.push('夜景验收：固定夜景已写入真实任务中间文件')

  const completed = await waitFor(created.id, cookie, 'completed', 'deliver')
  assert.equal(completed.progress, 100)
  checks.push('Radiance：真实计算完成，任务进度 100%')

  const workspaceResponse = await expectStatus(await request('/api/workspace', { cookie }), 200)
  const workspace = await workspaceResponse.json() as {
    artifacts: Array<{ jobId: string; name: string; file: { id: string; fileName: string; size: number } }>
  }
  const artifacts = workspace.artifacts.filter((item) => item.jobId === created.id)
  assert.equal(artifacts.length, 4)
  const downloads: Array<{ name: string; fileName: string; bytes: number; sha256: string; path: string }> = []
  for (const artifact of artifacts) {
    const response = await request(`/api/storage/files/${encodeURIComponent(artifact.file.id)}/content`, { cookie })
    await expectStatus(response, 200)
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.ok(bytes.length > 0)
    assert.equal(bytes.length, artifact.file.size)
    if (artifact.file.fileName.endsWith('.png')) {
      assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
      assert.ok(bytes.length > 50_000)
    }
    if (artifact.file.fileName.endsWith('.md')) {
      const markdown = bytes.toString('utf8')
      assert.match(markdown, /Radiance，ab=2/)
      assert.match(markdown, /免责声明/)
    }
    const destination = resolve(deliverableDir, artifact.file.fileName)
    await writeFile(destination, bytes)
    downloads.push({
      name: artifact.name, fileName: artifact.file.fileName, bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'), path: destination,
    })
  }
  checks.push('成果下载：四项真实文件已鉴权下载，PNG 与灯具表内容有效')
  const report = {
    ok: true,
    jobId: created.id,
    python: pythonPath,
    externalProviderCalled: false,
    workerTransport: 'remote-http',
    nightSource: '已验收的 Kimi 内置生图；本次回归未重新生成',
    checks,
    downloads,
  }
  await writeFile(resolve(outputRoot, 'acceptance-report.json'), JSON.stringify(report, null, 2), 'utf8')
  console.log(JSON.stringify(report, null, 2))
} finally {
  await worker.stop()
  await application.close()
}
