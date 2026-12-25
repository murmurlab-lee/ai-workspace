import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import type { SkillExecutionRequest, SkillManifest } from '../../packages/skill-sdk/index.ts'
import { composeSwissCardHtml, createSwissCardAdapter, SWISS_CARD_QUEUE_KEY, swissCardScriptEnvironment } from './swiss-card-adapter.ts'

const manifest = JSON.parse(readFileSync(new URL('../../src/registry/manifests/guizang-social-card-skill.json', import.meta.url), 'utf8')) as SkillManifest

function request(input: Record<string, unknown> = {}): SkillExecutionRequest {
  return {
    jobId: 'A-SWISS-01', attempt: 0, projectId: 'project-swiss-test', skillVersionId: `${manifest.name}@${manifest.version}`,
    manifest,
    input: {
      project: '开源 Skill 验证', title: '让复杂信息一目了然',
      content: '第一行真实文字。\n第二行真实文字。', theme: 'ikb', ...input,
    },
    files: [],
  }
}

function fakePng() {
  const content = Buffer.alloc(2048)
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(content)
  content.writeUInt32BE(1080, 16)
  content.writeUInt32BE(1440, 20)
  return content
}

test('Swiss 卡片 manifest 无确认门、无外部 Provider，并声明真实图片预览', () => {
  assert.equal(manifest.display_name, 'Swiss Style 卡片')
  assert.equal(manifest.extensions?.execution?.queueKey, SWISS_CARD_QUEUE_KEY)
  assert.deepEqual(manifest.extensions?.execution?.providers, [])
  assert.equal(manifest.workflow.some((step) => step.type === 'confirmation'), false)
  assert.equal(manifest.outputs[0]?.preview, 'image')
  assert.equal(manifest.outputs[0]?.type, 'png')
})

test('Swiss Worker 使用上游模板并转义用户文字，输出真实成果协议', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'atelier-swiss-unit-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const scripts: string[] = []
  const adapter = createSwissCardAdapter({
    skillRoot: resolve(process.cwd(), 'skills', 'guizang-social-card-skill'),
    workRoot: directory,
    runScript: async (scriptPath, taskDirectory) => {
      scripts.push(scriptPath)
      if (!scriptPath.endsWith('render.mjs')) return
      const html = await readFile(resolve(taskDirectory, 'index.html'), 'utf8')
      assert.match(html, /data-theme="safety-orange"/)
      assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/)
      assert.doesNotMatch(html, /<img src=x onerror=alert\(1\)>/)
      assert.doesNotMatch(html, /unpkg\.com\/lucide/)
      await mkdir(resolve(taskDirectory, 'output'), { recursive: true })
      await writeFile(resolve(taskDirectory, 'output', 'swiss-card.png'), fakePng())
    },
  })
  const updates: string[] = []
  const result = await adapter.execute(request({ title: '<img src=x onerror=alert(1)>', theme: 'safety-orange' }), {
    signal: new AbortController().signal,
    reportProgress: async (update) => { if (update.stepId) updates.push(update.stepId) },
  })
  assert.deepEqual(updates, ['compose', 'render', 'validate'])
  assert.equal(scripts.length, 2)
  assert.ok(scripts[0]?.endsWith('render.mjs'))
  assert.ok(scripts[1]?.endsWith('validate-social-deck.mjs'))
  assert.equal(result.usagePoints, 1)
  assert.equal(result.metadata?.width, 1080)
  assert.equal(result.metadata?.height, 1440)
  assert.equal(result.artifacts.length, 1)
  assert.equal(result.artifacts[0]?.type, 'png')
  assert.equal(result.artifacts[0]?.mimeType, 'image/png')
  assert.ok(result.artifacts[0]?.content instanceof Uint8Array)
})

test('Swiss Worker 拒绝空正文、超长标题、伪造主题与错误图片尺寸', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'atelier-swiss-validation-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const adapter = createSwissCardAdapter({
    skillRoot: resolve(process.cwd(), 'skills', 'guizang-social-card-skill'), workRoot: directory,
    runScript: async (scriptPath, taskDirectory) => {
      if (!scriptPath.endsWith('render.mjs')) return
      const invalid = fakePng()
      invalid.writeUInt32BE(1000, 16)
      await mkdir(resolve(taskDirectory, 'output'), { recursive: true })
      await writeFile(resolve(taskDirectory, 'output', 'swiss-card.png'), invalid)
    },
  })
  const context = { signal: new AbortController().signal, reportProgress: async () => undefined }
  await assert.rejects(() => adapter.execute(request({ content: '  ' }), context), /正文不能为空/)
  await assert.rejects(() => adapter.execute(request({ title: '超'.repeat(33) }), context), /不能超过 32/)
  await assert.rejects(() => adapter.execute(request({ theme: 'ikb"><script>' }), context), /主题色只支持/)
  await assert.rejects(() => adapter.execute(request(), context), /应为 1080 × 1440/)
})

test('第三方渲染子进程不继承工作台 Token、API Key 或密码', () => {
  const environment = swissCardScriptEnvironment('worker-data', {
    PATH: 'safe-path', ATELIER_WORKER_TOKEN: 'worker-secret', ATELIER_API_URL: 'http://127.0.0.1/api',
    KIMI_API_KEY: 'provider-secret', GITHUB_TOKEN: 'github-secret', TEAM_PASSWORD: 'password',
  })
  assert.equal(environment.PATH, 'safe-path')
  assert.equal(environment.GUIZANG_FONT_CACHE, resolve('worker-data', 'font-cache'))
  assert.equal('ATELIER_WORKER_TOKEN' in environment, false)
  assert.equal('ATELIER_API_URL' in environment, false)
  assert.equal('KIMI_API_KEY' in environment, false)
  assert.equal('GITHUB_TOKEN' in environment, false)
  assert.equal('TEAM_PASSWORD' in environment, false)
})

test('Swiss HTML 保留上游 AGPL 来源注释与种子结构', async () => {
  const template = await readFile(resolve(process.cwd(), 'skills', 'guizang-social-card-skill', 'assets', 'template-swiss-card.html'), 'utf8')
  const html = composeSwissCardHtml(template, {
    project: '项目', title: '标题', content: '正文', theme: 'lemon',
  })
  assert.match(html, /Swiss International — Social Card Seed Template/)
  assert.match(html, /GZ:TOKENS:START/)
  assert.match(html, /data-theme="lemon"/)
  assert.match(html, /id="swiss-card"/)
  assert.equal((html.match(/class="poster xhs/g) ?? []).length, 1)
  const validator = await readFile(resolve(process.cwd(), 'skills', 'guizang-social-card-skill', 'validate-social-deck.mjs'), 'utf8')
  assert.match(validator, /process\.env\.GUIZANG_CHROMIUM_EXECUTABLE/)
  assert.equal(manifest.adaptation?.runtime, 'team-worker')
})
