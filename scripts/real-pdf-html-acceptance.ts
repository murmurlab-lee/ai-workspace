import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createApplication } from '../server/app.ts'
import { loadAppConfig } from '../server/config.ts'
import { PdfHtmlSlidesAdapter } from '../server/workers/pdf-html-adapter.ts'
import { ProcessPythonRunner } from '../server/workers/python-runner.ts'
import { RemoteSkillWorkerGateway } from '../server/workers/remote-gateway.ts'
import { SkillWorkerRuntime } from '../server/workers/runtime.ts'
import type { Job } from '../src/features/jobs/types.ts'
import type { SkillManifest } from '../src/registry/types.ts'
import type { FileRef, UploadSession } from '../src/storage/types.ts'
import type { WorkspaceSnapshot } from '../server/workspace/service.ts'

const root = resolve(import.meta.dirname, '..')
const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')
const outputRoot = resolve(process.env.ATELIER_PDF_HTML_TEST_OUTPUT ?? resolve(root, 'test-outputs/pdf-html-real-regression'), stamp)
const dataDir = resolve(outputRoot, 'team-data')
const deliverableDir = resolve(outputRoot, 'deliverables')
await mkdir(deliverableDir, { recursive: true })
const bundledPython = resolve(root, process.platform === 'win32' ? '.venv-lighting/Scripts/python.exe' : '.venv-lighting/bin/python')
const pythonPath = process.env.ATELIER_PYTHON ?? (existsSync(bundledPython) ? bundledPython : 'python')
const pdfPath = resolve(outputRoot, 'acceptance-input.pdf')

const fixtureCode = String.raw`
import fitz
import sys
from pathlib import Path
from PIL import Image, ImageDraw
out = Path(sys.argv[1])
out.parent.mkdir(parents=True, exist_ok=True)
images = []
for index, colors in enumerate([((28, 31, 35), (255, 145, 77)), ((34, 49, 60), (151, 205, 229))], start=1):
    image = Image.new('RGB', (1000, 600), colors[0])
    draw = ImageDraw.Draw(image)
    draw.rectangle((90, 90, 890, 510), outline=colors[1], width=12)
    draw.ellipse((310, 130, 690, 510), fill=colors[1])
    draw.rectangle((150, 360, 850, 440), fill=colors[0])
    path = out.parent / ('fixture-%d.png' % index)
    image.save(path)
    images.append(str(path))
doc = fitz.open()
page = doc.new_page(width=1280, height=720)
page.insert_text((70, 85), 'ATELIER / A SET OF STILL LIFE', fontsize=34)
page.insert_image(fitz.Rect(0, 145, 1280, 720), filename=images[0])
page = doc.new_page(width=1280, height=720)
page.insert_text((70, 70), 'COURTYARD HOUSE', fontsize=30)
page.insert_text((70, 112), 'A real acceptance document for extraction, template review, packaging and authenticated download.', fontsize=16)
page.insert_image(fitz.Rect(70, 165, 1210, 690), filename=images[1])
page = doc.new_page(width=1280, height=720)
page.insert_text((70, 70), 'MATERIAL STUDY', fontsize=30)
page.insert_text((70, 105), '</script><script>globalThis.__ATELIER_PDF_XSS=1</script>', fontsize=11)
page.insert_text((70, 130), '<img src=x onerror="globalThis.__ATELIER_PDF_XSS=1"> **safe bold**', fontsize=11)
page.insert_image(fitz.Rect(70, 130, 625, 690), filename=images[0])
page.insert_image(fitz.Rect(655, 130, 1210, 690), filename=images[1])
doc.save(out)
doc.close()
`
const fixture = spawnSync(pythonPath, ['-c', fixtureCode, pdfPath], { encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' } })
assert.equal(fixture.status, 0, `${fixture.stdout}\n${fixture.stderr}`)

const manifest = JSON.parse(readFileSync(resolve(root, 'src/registry/manifests/pdf-to-html-slides-v3.json'), 'utf8')) as SkillManifest
const adapter = new PdfHtmlSlidesAdapter({
  skillRoot: resolve(root, 'skills/pdf-to-html-slides-v3'),
  workRoot: resolve(dataDir, 'worker/pdf-to-html-slides-v3'),
  python: new ProcessPythonRunner(pythonPath, { ...process.env, PYTHONUTF8: '1' }),
})
const workerToken = 'real-pdf-remote-worker-token-0123456789abcd'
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
    if (job.status === 'failed') throw new Error(`PDF Worker 失败：${job.events.at(-1)?.message ?? job.currentStep}`)
    if (job.status === status && job.manifestSnapshot.workflow[job.currentStepIndex]?.id === stepId) return job
    await new Promise((done) => setTimeout(done, 200))
  }
  throw new Error(`等待 ${status}/${stepId} 超时`)
}
async function login(username: string, password: string) {
  return cookieFrom(await expectStatus(await request('/api/auth/login', { method: 'POST', body: { username, password } }), 200))
}

const checks: string[] = []
try {
  console.log(`[real-pdf-html] Python：${pythonPath}`)
  console.log(`[real-pdf-html] 独立测试数据：${outputRoot}`)
  const setup = await expectStatus(await request('/api/auth/setup', {
    method: 'POST', body: { username: 'pdf-admin', displayName: 'HTML 验收管理员', password: 'local-regression-only' },
  }), 201)
  const cookie = cookieFrom(setup)
  await expectStatus(await request('/api/jobs/bootstrap', { method: 'POST', cookie, body: { jobs: [], providers: [], integrations: [] } }), 200)
  const memberResponse = await expectStatus(await request('/api/members', {
    method: 'POST', cookie, body: { username: 'pdf-outsider', displayName: '无权限成员', password: 'local-outsider-only', accessRole: 'member', jobTitle: '设计师' },
  }), 201)
  const member = await memberResponse.json() as { id: string }
  assert.ok(member.id)
  const outsiderCookie = await login('pdf-outsider', 'local-outsider-only')
  const projectResponse = await expectStatus(await request('/api/projects', {
    method: 'POST', cookie, body: { name: 'HTML 真实链路验收', description: '无外部模型调用', memberIds: [] },
  }), 201)
  const project = await projectResponse.json() as { id: string }
  const bytes = new Uint8Array(await readFile(pdfPath))
  const prepared = await expectStatus(await request('/api/storage/uploads', {
    method: 'POST', cookie, body: { projectId: project.id, fileName: 'acceptance-input.pdf', mimeType: 'application/pdf', size: bytes.byteLength },
  }), 201)
  const session = await prepared.json() as UploadSession
  await expectStatus(await request(session.uploadUrl!, { method: 'PUT', cookie, rawBody: bytes, contentType: 'application/pdf' }), 200)
  const uploaded = await expectStatus(await request(`/api/storage/uploads/${session.uploadId}/complete`, { method: 'POST', cookie, body: {} }), 200)
  const fileRef = await uploaded.json() as FileRef
  checks.push('真实 PDF 已上传到独立 Team 工作区')

  const createdResponse = await expectStatus(await request('/api/jobs', {
    method: 'POST', cookie,
    body: {
      skillVersionId: `${manifest.name}@${manifest.version}`, manifest, projectId: project.id,
      input: { project: project.id, source_pdf: fileRef, template: '自动匹配 8 类模板', bilingual: false },
      owner: { id: 'forged', name: 'forged' }, queueKey: 'forged', idempotencyKey: 'real-pdf-html-acceptance',
    },
  }), 201)
  const created = await createdResponse.json() as Job
  assert.equal(created.queueKey, 'worker:pdf-to-html-slides-v3')
  const waiting = await waitFor(created.id, cookie, 'waiting_confirmation', 'review')
  assert.equal(waiting.executionState?.data.pageCount, 3)
  assert.ok((waiting.executionState?.data.imageCount as number) >= 3)
  checks.push('原 Python Skill 实际提取 3 页及图片并进入人工确认')

  const previewPath = `/api/jobs/${created.id}/html-preview/`
  const preview = await expectStatus(await request(previewPath, { cookie }), 200)
  const previewHtml = await preview.text()
  const csp = preview.headers.get('content-security-policy') ?? ''
  assert.match(csp, /default-src 'none'/)
  assert.match(csp, /script-src 'self'/)
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/)
  assert.doesNotMatch(previewHtml, /on(?:click|change|error)\s*=|<script(?![^>]*\bsrc=)[^>]*>/i)
  assert.doesNotMatch(previewHtml, /请将此文件上传给 AI Agent/)
  assert.equal((await request(previewPath, { cookie: outsiderCookie })).status, 404)
  for (const asset of ['preview-slide.html', 'index.js', 'index.css', 'data.js', 'preview.js', 'preview-slide.js', 'thumbnails/page_1.png']) {
    await expectStatus(await request(`${previewPath}${asset}`, { cookie }), 200)
  }
  const previewJs = await (await expectStatus(await request(`${previewPath}preview.js`, { cookie }), 200)).text()
  const dataJs = await (await expectStatus(await request(`${previewPath}data.js`, { cookie }), 200)).text()
  assert.match(previewJs, /atelier:pdf-html:confirm/)
  assert.match(previewJs, /parent\.postMessage/)
  assert.doesNotMatch(previewJs, /innerHTML/)
  assert.match(dataJs, /HTML 真实链路验收/)
  assert.match(dataJs, /window\.ATELIER_PDF_JOB_ID/)
  assert.match(dataJs, /\\u003c/)
  assert.doesNotMatch(dataJs, /<\/script><script>|<img src=x onerror=/)
  assert.equal((await request(`${previewPath}..%2F..%2Fatelier-job.json`, { cookie })).status, 400)
  checks.push('预览与真实缩略图可访问；恶意 PDF 文本已转义，CSP 禁止内联脚本，越权与目录穿越被拒绝')

  const pageConfig = waiting.executionState?.data.config as { confirmed: boolean; pages: Array<Record<string, unknown>> }
  assert.ok(pageConfig?.pages?.length)
  const invalid = await request(`/api/jobs/${created.id}/confirm`, {
    method: 'POST', cookie,
    body: { decision: 'confirm', data: { config: { ...pageConfig, confirmed: true, pages: pageConfig.pages.map((page, index) => index === 1 ? { ...page, user_template: 'not-a-template' } : page) } } },
  })
  assert.equal(invalid.status, 400)
  const confirmedPages = pageConfig.pages.map((page, index) => index === 1 ? { ...page, user_template: 'image-full' } : page)
  await expectStatus(await request(`/api/jobs/${created.id}/confirm`, {
    method: 'POST', cookie,
    body: { decision: 'confirm', data: { config: { ...pageConfig, confirmed: true, pages: confirmedPages } } },
  }), 200)
  const completed = await waitFor(created.id, cookie, 'completed', 'build')
  assert.equal(completed.cost, 8)
  assert.ok(completed.executionState?.confirmations.review)
  checks.push('非法模板被服务端拒绝；逐页修改已保存并真实构建')

  const workspace = await (await expectStatus(await request('/api/workspace', { cookie }), 200)).json() as WorkspaceSnapshot
  const artifacts = workspace.artifacts.filter((item) => item.jobId === created.id)
  assert.equal(artifacts.length, 1)
  assert.equal(artifacts[0].type, 'html')
  const downloadPath = `/api/storage/files/${artifacts[0].file.id}/content`
  assert.equal((await request(downloadPath, { cookie: outsiderCookie })).status, 404)
  const downloaded = await expectStatus(await request(downloadPath, { cookie }), 200)
  const htmlBytes = new Uint8Array(await downloaded.arrayBuffer())
  assert.equal(htmlBytes.byteLength, artifacts[0].file.size)
  const html = new TextDecoder().decode(htmlBytes)
  assert.match(html, /window\.SLIDES_DATA/)
  assert.match(html, /data:image\/png;base64/)
  assert.match(html, /HTML 真实链路验收/)
  assert.match(html, /"type":\s*"image-full"/)
  assert.doesNotMatch(html, /<script src="\.\/data\.js"><\/script>/)
  assert.doesNotMatch(html, /src="\.\/index\.js"/)
  assert.doesNotMatch(html, /href="\.\/index\.css"/)
  assert.doesNotMatch(html, /fonts\.googleapis\.com|@import\s+url\(['"]?https?:\/\//)
  assert.doesNotMatch(html, /<\/script><script>globalThis\.__ATELIER_PDF_XSS|<img src=x onerror=/)
  assert.match(html, /\\u003c/)
  const deliverable = resolve(deliverableDir, artifacts[0].file.fileName)
  await writeFile(deliverable, htmlBytes)
  checks.push('单文件 HTML 已真实入库、鉴权下载并保存；图片和本地资源已内嵌')

  const report = {
    ok: true,
    python: pythonPath,
    inputPdf: pdfPath,
    deliverable,
    htmlBytes: htmlBytes.byteLength,
    pageCount: 3,
    bilingual: false,
    externalModelCalls: 0,
    workerTransport: 'remote-http',
    checks,
  }
  await writeFile(resolve(outputRoot, 'acceptance-report.json'), JSON.stringify(report, null, 2), 'utf8')
  console.log(`[real-pdf-html] 通过：${deliverable}`)
  console.log(`[real-pdf-html] HTML：${htmlBytes.byteLength} bytes；外部模型调用 0 次`)
} finally {
  await worker.stop()
  if (application.server.listening) await application.close()
}
