import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { defineSkillAdapter, type SkillExecutionRequest } from '../../packages/skill-sdk/index.ts'
import { sanitizedWorkerEnvironment } from './process-environment.ts'
import { runWorkerProcess } from './process-runner.ts'
import { nodeExecutable } from './node-executable.ts'

export const SWISS_CARD_SKILL_ID = 'guizang-social-card-skill'
export const SWISS_CARD_QUEUE_KEY = 'worker:guizang-social-card-skill'

const THEMES = new Set(['ikb', 'lemon', 'lemon-green', 'safety-orange'])
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

interface SwissCardInput {
  project: string
  title: string
  content: string
  theme: string
}

interface SwissCardAdapterOptions {
  skillRoot: string
  workRoot: string
  runScript?: (scriptPath: string, taskDirectory: string, signal: AbortSignal) => Promise<void>
}

function text(value: unknown, label: string, maximum: number) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label}不能为空。`)
  const normalized = value.trim()
  if (Array.from(normalized).length > maximum) throw new Error(`${label}不能超过 ${maximum} 个字符。`)
  return normalized
}

function readInput(request: SkillExecutionRequest): SwissCardInput {
  const theme = text(request.input.theme, '主题色', 32)
  if (!THEMES.has(theme)) throw new Error('主题色只支持 IKB、Lemon、Lemon Green 或 Safety Orange。')
  return {
    project: text(request.input.project, '项目名称', 60),
    title: text(request.input.title, '卡片标题', 32),
    content: text(request.input.content, '正文', 360),
    theme,
  }
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]!)
}

function safeSegment(value: string) {
  return value.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 100) || 'job'
}

function safeFileName(value: string) {
  return value.replace(/[<>:"/\\|?*]/g, '_').trim().slice(0, 60) || 'Atelier'
}

export function composeSwissCardHtml(template: string, input: SwissCardInput) {
  const titleLength = Array.from(input.title).length
  const titleClass = titleLength <= 8 ? '' : titleLength <= 16 ? ' atelier-title-medium' : titleLength <= 24 ? ' atelier-title-long' : ' atelier-title-xlong'
  const compact = Array.from(input.content).length > 220 ? ' atelier-copy-compact' : ''
  const paragraphs = input.content.split(/\r?\n+/).map((item) => item.trim()).filter(Boolean)
  const copy = paragraphs.map((paragraph) => `<p class="lead">${escapeHtml(paragraph)}</p>`).join('')
  const poster = `<section class="poster xhs card-accent" id="swiss-card">
  <div class="content stack gap-8">
    <div class="chrome-min"><span>SWISS STYLE / CARD</span><span>${escapeHtml(input.project)}</span></div>
    <div class="stack gap-6">
      <p class="t-cat">TEXT → VISUAL / 01</p>
      <h1 class="h-statement atelier-title${titleClass}">${escapeHtml(input.title)}</h1>
    </div>
    <div class="grow"></div>
    <div class="atelier-copy${compact}">${copy}</div>
    <hr class="hr-accent">
    <div class="row gap-6 atelier-footer"><p class="t-meta">1080 × 1440</p><p class="t-meta">GUIZANG / ATELIER</p></div>
  </div>
</section>`
  const taskCss = `<style>
.atelier-title { max-width: 100%; overflow-wrap: anywhere; text-wrap: balance; }
.poster.xhs .atelier-title-medium { font-size: 104px; }
.poster.xhs .atelier-title-long { font-size: 84px; }
.poster.xhs .atelier-title-xlong { font-size: 68px; }
.atelier-copy { display: grid; gap: 18px; }
.atelier-copy .lead { white-space: pre-wrap; overflow-wrap: anywhere; }
.atelier-copy-compact .lead { font-size: 26px; }
.atelier-footer { justify-content: space-between; align-items: center; }
</style>`
  return template
    .replace(/<html lang="zh-CN" data-theme="[^"]+"/, `<html lang="zh-CN" data-theme="${input.theme}"`)
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(input.title)} · Swiss Style 卡片</title>`)
    .replace(/<script src="https:\/\/unpkg\.com\/lucide@latest\/dist\/umd\/lucide\.min\.js"><\/script>/, '')
    .replace(/<main class="sheet">[\s\S]*?<\/main>/, `<main class="sheet">${poster}</main>`)
    .replace('</head>', `${taskCss}</head>`)
}

export function swissCardScriptEnvironment(workRoot: string, source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv & { GUIZANG_FONT_CACHE: string } {
  return sanitizedWorkerEnvironment(source, { GUIZANG_FONT_CACHE: resolve(workRoot, 'font-cache') }) as NodeJS.ProcessEnv & { GUIZANG_FONT_CACHE: string }
}

async function runNodeScript(skillRoot: string, workRoot: string, scriptPath: string, taskDirectory: string, signal: AbortSignal) {
  await runWorkerProcess({
    executable: nodeExecutable(),
    args: [scriptPath, taskDirectory],
    cwd: skillRoot,
    env: swissCardScriptEnvironment(workRoot),
    signal,
    timeoutMs: 120_000,
    outputLimit: 128_000,
    label: '卡片执行脚本',
  })
}

function validatePng(content: Buffer) {
  if (content.byteLength < 1000 || !content.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('Worker 没有生成有效的 PNG 文件。')
  const width = content.readUInt32BE(16)
  const height = content.readUInt32BE(20)
  if (width !== 1080 || height !== 1440) throw new Error(`卡片尺寸为 ${width} × ${height}，应为 1080 × 1440。`)
  return { width, height }
}

export function createSwissCardAdapter(options: SwissCardAdapterOptions) {
  const runScript = options.runScript ?? ((scriptPath: string, taskDirectory: string, signal: AbortSignal) => (
    runNodeScript(options.skillRoot, options.workRoot, scriptPath, taskDirectory, signal)
  ))
  return defineSkillAdapter({
    id: 'swiss-card-worker',
    resumeStrategy: 'restart',
    supports: (manifest) => manifest.name === SWISS_CARD_SKILL_ID && manifest.extensions?.execution?.adapter === SWISS_CARD_SKILL_ID,
    execute: async (request, context) => {
      const input = readInput(request)
      if (context.signal.aborted) throw new Error('任务已取消。')
      const template = await readFile(resolve(options.skillRoot, 'assets', 'template-swiss-card.html'), 'utf8')
      const executionSegment = request.executionId ? safeSegment(request.executionId) : `attempt-${request.attempt}`
      const taskDirectory = resolve(options.workRoot, `${safeSegment(request.jobId)}-${executionSegment}`)
      await rm(taskDirectory, { recursive: true, force: true })
      await mkdir(taskDirectory, { recursive: true })
      await writeFile(resolve(taskDirectory, 'index.html'), composeSwissCardHtml(template, input), 'utf8')
      await context.reportProgress({ stepId: 'compose', progress: 30, message: '文字校验与 Swiss 版式编排完成' })

      await runScript(resolve(options.skillRoot, 'scripts', 'render.mjs'), taskDirectory, context.signal)
      if (context.signal.aborted) throw new Error('任务已取消。')
      await context.reportProgress({ stepId: 'render', progress: 78, message: 'Playwright 已写出真实 PNG' })

      await runScript(resolve(options.skillRoot, 'validate-social-deck.mjs'), taskDirectory, context.signal)
      const content = await readFile(resolve(taskDirectory, 'output', 'swiss-card.png'))
      const dimensions = validatePng(content)
      await context.reportProgress({ stepId: 'validate', progress: 100, message: '排版检查与 1080 × 1440 PNG 校验通过' })
      return {
        summary: `已生成“${input.title}”的 Swiss Style 真实图片卡片。`,
        usagePoints: request.manifest.resources.estimated_quota,
        metadata: {
          engine: 'guizang-social-card-skill / Playwright',
          theme: input.theme,
          ...dimensions,
          validator: 'validate-social-deck.mjs',
        },
        artifacts: [{
          name: 'card',
          fileName: `${safeFileName(input.project)}_Swiss卡片.png`,
          type: 'png',
          mimeType: 'image/png',
          description: '使用上游 Swiss 模板和 Playwright 真实渲染的 1080 × 1440 PNG，已通过排版与尺寸检查。',
          required: true,
          content: new Uint8Array(content.buffer, content.byteOffset, content.byteLength),
        }],
      }
    },
  })
}
