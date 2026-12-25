import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createApplication } from '../server/app.ts'
import { loadAppConfig } from '../server/config.ts'
import { CadDetailAdapter } from '../server/workers/cad-detail-adapter.ts'
import { ProcessPythonRunner } from '../server/workers/python-runner.ts'
import { RemoteSkillWorkerGateway } from '../server/workers/remote-gateway.ts'
import { SkillWorkerRuntime } from '../server/workers/runtime.ts'
import { atlasNodeFromJob } from '../src/features/artifacts/utils.ts'
import type { Job } from '../src/features/jobs/types.ts'
import type { SkillManifest } from '../src/registry/types.ts'
import type { FileRef, UploadSession } from '../src/storage/types.ts'
import type { WorkspaceSnapshot } from '../server/workspace/service.ts'

const root = resolve(import.meta.dirname, '..')
const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')
const outputRoot = resolve(process.env.ATELIER_CAD_TEST_OUTPUT ?? resolve(root, 'test-outputs/cad-detail-real-regression'), stamp)
const dataDir = resolve(outputRoot, 'team-data')
const deliverableDir = resolve(outputRoot, 'deliverables')
await mkdir(deliverableDir, { recursive: true })
const bundledPython = resolve(root, process.platform === 'win32' ? '.venv-lighting/Scripts/python.exe' : '.venv-lighting/bin/python')
const pythonPath = process.env.ATELIER_PYTHON ?? (existsSync(bundledPython) ? bundledPython : 'python')
const pdfPath = resolve(outputRoot, 'manhole-reference.pdf')

const fixtureCode = String.raw`
import fitz
import sys
out = sys.argv[1]
doc = fitz.open()
page = doc.new_page(width=1200, height=850)
page.insert_text((65, 65), 'PARAMETRIC MANHOLE / REFERENCE DRAWING', fontsize=25)
page.insert_text((65, 100), 'The Worker rasterizes this sheet for human review; dimensions are confirmed in the workspace.', fontsize=13)
for rect in [fitz.Rect(100, 170, 560, 630), fitz.Rect(650, 170, 1090, 720)]:
    page.draw_rect(rect, color=(0.1, 0.15, 0.2), width=2)
for inset in [35, 70, 110]:
    page.draw_rect(fitz.Rect(100 + inset, 170 + inset, 560 - inset, 630 - inset), color=(1, 0.45, 0.15), width=1.5)
for y in range(220, 620, 55):
    page.draw_line((135, y), (525, y), color=(0.25, 0.5, 0.65), width=1)
    page.draw_line((135, 170), (525, 630), color=(0.25, 0.5, 0.65), width=0.6)
page.draw_line((650, 510), (1090, 510), color=(0.1, 0.15, 0.2), width=2)
page.draw_line((650, 570), (1090, 570), color=(0.1, 0.15, 0.2), width=2)
page.insert_text((690, 270), 'OPENING: CONFIRM IN UI', fontsize=20)
page.insert_text((690, 320), '13 SLIDERS / UNITS: MM', fontsize=18)
page.insert_text((690, 680), 'SECTION + PLAN / LOCAL ACCEPTANCE', fontsize=14)
doc.save(out)
doc.close()
`
const fixture = spawnSync(pythonPath, ['-c', fixtureCode, pdfPath], { encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' } })
assert.equal(fixture.status, 0, `${fixture.stdout}\n${fixture.stderr}`)

const manifest = JSON.parse(readFileSync(resolve(root, 'src/registry/manifests/cad-detail-to-rhino-gh.json'), 'utf8')) as SkillManifest
const adapter = new CadDetailAdapter({
  skillRoot: resolve(root, 'skills/cad-detail-to-rhino-gh'),
  workRoot: resolve(dataDir, 'worker/cad-detail-to-rhino-gh'),
  python: new ProcessPythonRunner(pythonPath, { ...process.env, PYTHONUTF8: '1' }),
})
const workerToken = 'real-cad-remote-worker-token-0123456789abcdef'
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
async function getJob(id: string, cookie: string) {
  const response = await expectStatus(await request(`/api/jobs/${id}`, { cookie }), 200)
  return response.json() as Promise<Job>
}
async function waitFor(id: string, cookie: string, status: Job['status'], stepId: string) {
  const deadline = Date.now() + 5 * 60 * 1000
  while (Date.now() < deadline) {
    const job = await getJob(id, cookie)
    if (job.status === 'failed') throw new Error(`CAD Worker 失败：${job.events.at(-1)?.message ?? job.currentStep}`)
    if (job.status === status && job.manifestSnapshot.workflow[job.currentStepIndex]?.id === stepId) return job
    await new Promise((done) => setTimeout(done, 250))
  }
  throw new Error(`等待 ${status}/${stepId} 超时`)
}
async function login(username: string, password: string) {
  return cookieFrom(await expectStatus(await request('/api/auth/login', { method: 'POST', body: { username, password } }), 200))
}
function sha256(content: Uint8Array) {
  return createHash('sha256').update(content).digest('hex')
}

const checks: string[] = []
try {
  console.log(`[real-cad] Python：${pythonPath}`)
  console.log(`[real-cad] 独立测试数据：${outputRoot}`)
  const setup = await expectStatus(await request('/api/auth/setup', {
    method: 'POST', body: { username: 'cad-admin', displayName: '节点验收管理员', password: 'local-regression-only' },
  }), 201)
  const cookie = cookieFrom(setup)
  await expectStatus(await request('/api/jobs/bootstrap', { method: 'POST', cookie, body: { jobs: [], providers: [], integrations: [] } }), 200)
  const memberResponse = await expectStatus(await request('/api/members', {
    method: 'POST', cookie, body: { username: 'cad-outsider', displayName: '无权限成员', password: 'local-outsider-only', accessRole: 'member', jobTitle: '设计师' },
  }), 201)
  assert.ok((await memberResponse.json() as { id: string }).id)
  const outsiderCookie = await login('cad-outsider', 'local-outsider-only')
  const projectResponse = await expectStatus(await request('/api/projects', {
    method: 'POST', cookie, body: { name: '节点真实链路验收', description: '真实参数化模板与本地 Atlas', memberIds: [] },
  }), 201)
  const project = await projectResponse.json() as { id: string }
  const bytes = new Uint8Array(await readFile(pdfPath))
  const prepared = await expectStatus(await request('/api/storage/uploads', {
    method: 'POST', cookie, body: { projectId: project.id, fileName: 'manhole-reference.pdf', mimeType: 'application/pdf', size: bytes.byteLength },
  }), 201)
  const session = await prepared.json() as UploadSession
  await expectStatus(await request(session.uploadUrl!, { method: 'PUT', cookie, rawBody: bytes, contentType: 'application/pdf' }), 200)
  const uploaded = await expectStatus(await request(`/api/storage/uploads/${session.uploadId}/complete`, { method: 'POST', cookie, body: {} }), 200)
  const fileRef = await uploaded.json() as FileRef
  checks.push('真实节点 PDF 已上传到独立 Team 工作区')

  const createdResponse = await expectStatus(await request('/api/jobs', {
    method: 'POST', cookie,
    body: {
      skillVersionId: `${manifest.name}@${manifest.version}`, manifest, projectId: project.id,
      input: { project: project.id, node_name: '隐形铺装井盖_720', drawing: fileRef, category: '景观', note: '验证修改参数会进入真实 Rhino 与 GHX。' },
      owner: { id: 'forged', name: 'forged' }, queueKey: 'forged', idempotencyKey: 'real-cad-detail-acceptance',
    },
  }), 201)
  const created = await createdResponse.json() as Job
  assert.equal(created.queueKey, 'worker:cad-detail-to-rhino-gh')
  const waiting = await waitFor(created.id, cookie, 'waiting_confirmation', 'review')
  assert.equal(waiting.executionState?.data.referencePageCount, 1)
  const preparedSpec = waiting.executionState?.data.spec as { sliders: Array<Record<string, unknown>> }
  assert.equal(preparedSpec.sliders.length, 13)
  checks.push('PDF 已由 PyMuPDF 实际栅格化，13 项模板参数进入人工确认')

  const referencePath = `/api/jobs/${created.id}/cad-reference/page-1.png`
  const reference = await expectStatus(await request(referencePath, { cookie }), 200)
  const referenceBytes = new Uint8Array(await reference.arrayBuffer())
  assert.equal(new TextDecoder().decode(referenceBytes.slice(1, 4)), 'PNG')
  assert.ok(referenceBytes.byteLength > 20_000)
  assert.equal((await request(referencePath, { cookie: outsiderCookie })).status, 404)
  checks.push('真实图面 PNG 可读取，越权访问被拒绝')

  const invalidTemplate = await request(`/api/jobs/${created.id}/confirm`, {
    method: 'POST', cookie,
    body: { decision: 'confirm', data: { spec: { ...preparedSpec, confirmed: true, sliders: preparedSpec.sliders.map((slider, index) => index === 0 ? { ...slider, var: 'forged' } : slider) } } },
  })
  assert.equal(invalidTemplate.status, 400)
  const invalidValue = await request(`/api/jobs/${created.id}/confirm`, {
    method: 'POST', cookie,
    body: { decision: 'confirm', data: { spec: { ...preparedSpec, confirmed: true, sliders: preparedSpec.sliders.map((slider, index) => index === 0 ? { ...slider, value: 99999 } : slider) } } },
  })
  assert.equal(invalidValue.status, 400)
  const confirmedSliders = preparedSpec.sliders.map((slider) => slider.var === 'opening' ? { ...slider, value: 720 } : slider.var === 'gap' ? { ...slider, value: 10 } : slider)
  await expectStatus(await request(`/api/jobs/${created.id}/confirm`, {
    method: 'POST', cookie, body: { decision: 'confirm', data: { spec: { ...preparedSpec, sliders: confirmedSliders, confirmed: true } } },
  }), 200)
  checks.push('篡改模板和越界参数被服务端拒绝；720 mm 井口与 10 mm 缝隙已确认')

  const completed = await waitFor(created.id, cookie, 'completed', 'deliver')
  assert.equal(completed.cost, 12)
  assert.equal(completed.executionState?.data.objectCount, 60)
  assert.equal(completed.executionState?.data.layerCount, 10)
  assert.equal(completed.executionState?.data.unexpectedCollisions, 0)
  assert.equal(completed.executionState?.data.rhino3dmReadback, true)
  assert.equal(completed.executionState?.data.structuralChecks, '5/5 passed')
  assert.equal(completed.executionState?.data.ossUpload, 'not-invoked')
  assert.equal(completed.executionState?.data.atlasStorage, 'project-local')
  assert.equal(completed.executionState?.data.rhinoGrasshopperOpenCheck, 'not-run')
  checks.push('60 个构件、10 个图层、非白名单碰撞清零、Rhino 回读与 GHX 五重结构校验通过')

  const workspace = await (await expectStatus(await request('/api/workspace', { cookie }), 200)).json() as WorkspaceSnapshot
  const artifacts = workspace.artifacts.filter((item) => item.jobId === created.id)
  assert.equal(artifacts.length, 3)
  assert.deepEqual(new Set(artifacts.map((artifact) => artifact.type)), new Set(['rhino', 'ghx', 'png']))
  const downloads: Array<{ type: string; fileName: string; bytes: number; sha256: string }> = []
  let ghxText = ''
  for (const artifact of artifacts) {
    const path = `/api/storage/files/${artifact.file.id}/content`
    assert.equal((await request(path, { cookie: outsiderCookie })).status, 404)
    const response = await expectStatus(await request(path, { cookie }), 200)
    const content = new Uint8Array(await response.arrayBuffer())
    assert.equal(content.byteLength, artifact.file.size)
    assert.ok(content.byteLength > 1000)
    if (artifact.type === 'ghx') {
      ghxText = new TextDecoder().decode(content)
      assert.match(ghxText, /<item name="Value" type_name="gh_double" type_code="6">720<\/item>/)
      assert.match(ghxText, /<item name="Value" type_name="gh_double" type_code="6">10<\/item>/)
      assert.match(ghxText, /double OPEN {2}= opening/)
    }
    if (artifact.type === 'png') assert.equal(new TextDecoder().decode(content.slice(1, 4)), 'PNG')
    await writeFile(resolve(deliverableDir, artifact.file.fileName), content)
    downloads.push({ type: artifact.type, fileName: artifact.file.fileName, bytes: content.byteLength, sha256: sha256(content) })
  }
  checks.push('三项成果已真实入库、鉴权下载并保存；修改后的尺寸已进入 GHX')

  const atlas = atlasNodeFromJob(completed, 0)
  assert.ok(atlas)
  assert.equal(atlas.name, '隐形铺装井盖_720')
  assert.equal(atlas.category, '景观')
  assert.equal(atlas.parameters.length, 13)
  assert.ok(atlas.parameters.some((parameter) => parameter.includes('720')))
  assert.ok(atlas.parameters.some((parameter) => parameter.includes('10 mm')))
  assert.equal(atlas.files.length, 3)
  checks.push('项目本地 Atlas 使用节点名称、分类和本次确认的 13 项参数，不读取 OSS')

  const compileCheck = completed.executionState?.data.compileCheck as { status: string; reason: string }
  const report = {
    ok: true,
    python: pythonPath,
    inputPdf: pdfPath,
    deliverableDir,
    objectCount: 60,
    layerCount: 10,
    unexpectedCollisions: 0,
    ghxStructuralChecks: '5/5 passed',
    compileCheck,
    rhinoGrasshopperOpenCheck: 'not-run',
    atlasStorage: 'project-local',
    ossUpload: 'not-invoked',
    externalModelCalls: 0,
    workerTransport: 'remote-http',
    downloads,
    checks,
  }
  await writeFile(resolve(outputRoot, 'acceptance-report.json'), JSON.stringify(report, null, 2), 'utf8')
  console.log(`[real-cad] 通过：${deliverableDir}`)
  console.log(`[real-cad] 三项成果：${downloads.map((item) => `${item.type}=${item.bytes}`).join('；')}；外部模型调用 0 次`)
} finally {
  await worker.stop()
  if (application.server.listening) await application.close()
}
