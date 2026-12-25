import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import { createApplication } from '../server/app.ts'
import { loadAppConfig } from '../server/config.ts'
import { nodeExecutable } from '../server/workers/node-executable.ts'
import type { WorkspaceSnapshot } from '../server/workspace/service.ts'
import type { Job } from '../src/features/jobs/types.ts'
import type { Project } from '../src/features/projects/types.ts'
import type { SkillManifest } from '../src/registry/types.ts'

const root = resolve(import.meta.dirname, '..')
const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')
const outputRoot = resolve(process.env.ATELIER_SWISS_CARD_TEST_OUTPUT ?? resolve(root, 'test-outputs/swiss-card-real-regression'), stamp)
const deliverableDir = resolve(outputRoot, 'deliverables')
await mkdir(deliverableDir, { recursive: true })
const manifest = JSON.parse(await readFile(resolve(root, 'src/registry/manifests/guizang-social-card-skill.json'), 'utf8')) as SkillManifest
const workerToken = 'real-swiss-card-worker-token-0123456789abcdef'
const config = loadAppConfig({
  APP_MODE: 'team',
  ATELIER_DATA_DIR: resolve(outputRoot, 'team-data'),
  ATELIER_DIST_DIR: resolve(root, 'dist'),
  ATELIER_EMBEDDED_WORKER: 'false',
  ATELIER_WORKER_TOKEN: workerToken,
}, root)
const application = createApplication(config)
await new Promise<void>((done) => application.server.listen(0, '127.0.0.1', done))
const address = application.server.address() as AddressInfo
const origin = `http://127.0.0.1:${address.port}`
let child: ChildProcess | undefined
const workerOutput: string[] = []

async function request(pathname: string, options: { method?: string; cookie?: string; body?: unknown } = {}) {
  return fetch(`${origin}${pathname}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(options.cookie ? { Cookie: options.cookie } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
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
  return await (await expectStatus(await request(`/api/jobs/${id}`, { cookie }), 200)).json() as Job
}

async function waitForCompletion(id: string, cookie: string) {
  const deadline = Date.now() + 6 * 60 * 1000
  while (Date.now() < deadline) {
    const job = await getJob(id, cookie)
    if (job.status === 'completed') return job
    if (job.status === 'failed') throw new Error(`Swiss Worker 失败：${job.events.at(-1)?.message ?? job.currentStep}\n${workerOutput.join('')}`)
    await new Promise((done) => setTimeout(done, 300))
  }
  throw new Error(`等待 Swiss 卡片完成超时\n${workerOutput.join('')}`)
}

async function stopWorker() {
  if (!child || child.exitCode !== null || child.signalCode) return
  const exited = new Promise<void>((done) => child.once('exit', () => done()))
  child.kill('SIGTERM')
  const killer = setTimeout(() => child?.kill('SIGKILL'), 3000)
  killer.unref()
  await exited
  clearTimeout(killer)
}

try {
  console.log(`[real-swiss-card] 独立测试数据：${outputRoot}`)
  const setup = await expectStatus(await request('/api/auth/setup', {
    method: 'POST', body: { username: 'swiss-admin', displayName: '卡片验收管理员', password: 'local-regression-only' },
  }), 201)
  const cookie = cookieFrom(setup)
  await expectStatus(await request('/api/jobs/bootstrap', { method: 'POST', cookie, body: { jobs: [], providers: [], integrations: [] } }), 200)
  await expectStatus(await request('/api/members', {
    method: 'POST', cookie,
    body: { username: 'swiss-outsider', displayName: '无权限成员', password: 'local-outsider-only', accessRole: 'member', jobTitle: '设计师' },
  }), 201)
  const outsiderCookie = cookieFrom(await expectStatus(await request('/api/auth/login', {
    method: 'POST', body: { username: 'swiss-outsider', password: 'local-outsider-only' },
  }), 200))
  const project = await (await expectStatus(await request('/api/projects', {
    method: 'POST', cookie, body: { name: 'Swiss 开源 Skill 验收', description: '真实文字到图片链路', memberIds: [] },
  }), 201)).json() as Project

  child = spawn(nodeExecutable(), ['server/workers/index.ts'], {
    cwd: root,
    env: {
      ...process.env,
      APP_MODE: 'team',
      ATELIER_DATA_DIR: resolve(outputRoot, 'worker-data'),
      ATELIER_API_URL: `${origin}/api`,
      ATELIER_WORKER_TOKEN: workerToken,
      ATELIER_EMBEDDED_WORKER: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  child.stdout.on('data', (chunk) => workerOutput.push(String(chunk)))
  child.stderr.on('data', (chunk) => workerOutput.push(String(chunk)))

  const created = await (await expectStatus(await request('/api/jobs', {
    method: 'POST', cookie,
    body: {
      skillVersionId: `${manifest.name}@${manifest.version}`, projectId: project.id,
      input: {
        project: project.name,
        title: '开源 Skill 真实链路',
        content: '文字经过 Swiss 网格排版，由独立 Worker 调用 Playwright 渲染。\n这张 PNG 来自真实任务成果库，并通过鉴权接口下载到本地。',
        theme: 'safety-orange',
      },
      owner: { id: 'forged', name: 'forged' }, queueKey: 'forged-route', idempotencyKey: 'real-swiss-card-acceptance',
    },
  }), 201)).json() as Job
  assert.equal(created.queueKey, 'worker:guizang-social-card-skill')
  assert.equal(created.manifestSnapshot.workflow.some((step) => step.type === 'confirmation'), false)

  const completed = await waitForCompletion(created.id, cookie)
  assert.equal(completed.progress, 100)
  assert.equal(completed.currentStepIndex, 2)
  assert.equal(completed.cost, 1)
  assert.deepEqual(completed.events.filter((event) => event.event === 'step.progress').map((event) => event.stepId), ['compose', 'render'])
  assert.equal(completed.currentStep, completed.manifestSnapshot.workflow[2]?.title)
  assert.equal(completed.events.filter((event) => event.event === 'job.completed').length, 1)

  const workspace = await (await expectStatus(await request('/api/workspace', { cookie }), 200)).json() as WorkspaceSnapshot
  const artifacts = workspace.artifacts.filter((artifact) => artifact.jobId === created.id)
  assert.equal(artifacts.length, 1)
  const artifact = artifacts[0]
  assert.equal(artifact.type, 'png')
  assert.equal(artifact.preview, 'image')
  assert.equal(artifact.file.storage, 'local')
  assert.equal(workspace.currentMember.used, 1)
  const downloadPath = `/api/storage/files/${artifact.file.id}/content`
  assert.equal((await request(downloadPath, { cookie: outsiderCookie })).status, 404)
  const downloaded = await expectStatus(await request(downloadPath, { cookie }), 200)
  assert.match(downloaded.headers.get('content-type') ?? '', /image\/png/)
  const bytes = Buffer.from(await downloaded.arrayBuffer())
  assert.equal(bytes.byteLength, artifact.file.size)
  assert.ok(bytes.byteLength > 10_000)
  assert.ok(bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
  assert.equal(bytes.readUInt32BE(16), 1080)
  assert.equal(bytes.readUInt32BE(20), 1440)
  const deliverable = resolve(deliverableDir, artifact.file.fileName)
  await writeFile(deliverable, bytes)
  await writeFile(resolve(outputRoot, 'worker-output.txt'), workerOutput.join(''), 'utf8')

  const report = {
    ok: true,
    jobId: created.id,
    skill: manifest.name,
    displayName: manifest.display_name,
    workerTransport: 'remote-http',
    workerProcess: 'spawned-node-child',
    confirmationRequired: false,
    externalModelCalls: 0,
    width: 1080,
    height: 1440,
    bytes: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    deliverable,
    checks: [
      '独立 Node Worker 通过 Bearer Token 领取真实卡片任务',
      '上游 Swiss 模板、Playwright 渲染和自动排版检查执行成功',
      '任务无人工确认门，三个阶段依次完成，结算 1 AI 点',
      'PNG 真实入库，无权限成员下载返回 404',
      '鉴权下载保存到本地，PNG 签名、文件大小和 1080 × 1440 尺寸一致',
    ],
  }
  await writeFile(resolve(outputRoot, 'acceptance-report.json'), JSON.stringify(report, null, 2), 'utf8')
  console.log(`[real-swiss-card] 通过：${deliverable}`)
  console.log(`[real-swiss-card] PNG：${bytes.byteLength} bytes，1080 × 1440；外部模型调用 0 次`)
} finally {
  await stopWorker()
  if (application.server.listening) await application.close()
}
