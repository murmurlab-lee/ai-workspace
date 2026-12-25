import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { defineSkillAdapter, type SkillArtifactOutput, type SkillExecutionContext, type SkillExecutionRequest, type SkillExecutionResult, type WorkerAdapter } from '../../packages/skill-sdk/index.ts'
import type { PythonRunner } from './python-runner.ts'
import { rebuildPdfHtmlConfirmation } from './pdf-html-confirmation.ts'

export const PDF_HTML_SKILL_ID = 'pdf-to-html-slides-v3'
export const PDF_HTML_QUEUE_KEY = 'worker:pdf-to-html-slides-v3'

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function projectName(request: SkillExecutionRequest) {
  const value = request.input.project
  if (typeof value !== 'string' || !value.trim()) throw new Error('项目名称不能为空。')
  return value.trim()
}

function safeFileName(value: string) {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim().slice(0, 80) || '设计汇报'
}

async function readJson(path: string): Promise<Record<string, unknown>> {
  const value = JSON.parse(await readFile(path, 'utf8')) as unknown
  if (!record(value)) throw new Error(`Worker 输出 ${path} 不是有效 JSON 对象。`)
  return value
}

export interface PdfHtmlAdapterDependencies {
  skillRoot: string
  workRoot: string
  python: PythonRunner
}

export class PdfHtmlSlidesAdapter implements WorkerAdapter {
  readonly id = 'pdf-to-html-slides-worker'
  private readonly dependencies: PdfHtmlAdapterDependencies

  constructor(dependencies: PdfHtmlAdapterDependencies) {
    this.dependencies = dependencies
  }

  supports(manifest: SkillExecutionRequest['manifest']) {
    return manifest.name === PDF_HTML_SKILL_ID && manifest.extensions?.execution?.runtime === 'python'
  }

  private workDir(request: SkillExecutionRequest) {
    return resolve(this.dependencies.workRoot, request.jobId.replace(/[^a-zA-Z0-9_-]/g, '_'))
  }

  private cancellation(context: SkillExecutionContext, timeoutMs: number) {
    return AbortSignal.any([context.signal, AbortSignal.timeout(timeoutMs)])
  }

  private async run(request: SkillExecutionRequest, context: SkillExecutionContext, command: 'doctor' | 'prepare' | 'build', timeoutMs = 180_000) {
    const workDir = this.workDir(request)
    const args = [resolve(this.dependencies.skillRoot, 'scripts', 'atelier_worker.py'), command]
    if (command !== 'doctor') args.push('--job', resolve(workDir, 'atelier-job.json'))
    return this.dependencies.python.run({ args, cwd: workDir, signal: this.cancellation(context, timeoutMs), timeoutMs })
  }

  private async prepare(request: SkillExecutionRequest, context: SkillExecutionContext): Promise<SkillExecutionResult> {
    const pdf = request.files.find((file) => file.field === 'source_pdf')
    if (!pdf) throw new Error('缺少已上传的汇报 PDF。')
    if (extname(pdf.fileName).toLowerCase() !== '.pdf') throw new Error('汇报输入必须是 PDF 文件。')
    const workDir = this.workDir(request)
    await mkdir(workDir, { recursive: true })
    const pdfPath = resolve(workDir, 'source.pdf')
    await writeFile(pdfPath, await pdf.read())
    const job = {
      jobId: request.jobId,
      workDir,
      pdfPath,
      project: projectName(request),
      templateStrategy: typeof request.input.template === 'string' ? request.input.template : '自动匹配 8 类模板',
      bilingual: request.input.bilingual !== false,
    }
    await writeFile(resolve(workDir, 'atelier-job.json'), JSON.stringify(job, null, 2), 'utf8')
    await this.run(request, context, 'doctor', 30_000)
    await this.run(request, context, 'prepare', 300_000)
    const prepared = await readJson(resolve(workDir, 'prepare-result.json'))
    if (!record(prepared.config) || !Array.isArray(prepared.config.pages) || !prepared.config.pages.length) throw new Error('PDF 页面配置未生成。')
    return {
      artifacts: [],
      executionData: {
        pageCount: prepared.pageCount,
        imageCount: prepared.imageCount,
        ambiguousCount: prepared.ambiguousCount,
        config: prepared.config,
      },
      advance: { stepId: 'prepare', progress: 68, message: `已提取 ${String(prepared.pageCount)} 页并生成可编辑预览` },
    }
  }

  private async build(request: SkillExecutionRequest, context: SkillExecutionContext): Promise<SkillExecutionResult> {
    const config = rebuildPdfHtmlConfirmation(
      request.executionState?.confirmations.review?.config,
      request.executionState?.data.config,
    )
    const workDir = this.workDir(request)
    await writeFile(resolve(workDir, 'confirmed-config.json'), JSON.stringify(config, null, 2), 'utf8')
    await this.run(request, context, 'build', 300_000)
    const result = await readJson(resolve(workDir, 'build-result.json'))
    if (typeof result.fileName !== 'string' || typeof result.size !== 'number' || result.size <= 0) throw new Error('HTML 构建结果无效。')
    const fileName = `${safeFileName(projectName(request))}_交互汇报.html`
    const content = new Uint8Array(await readFile(resolve(workDir, 'deliverables', result.fileName)))
    if (content.byteLength !== result.size) throw new Error('HTML 成果大小校验失败。')
    const artifact: SkillArtifactOutput = {
      name: 'presentation', fileName, type: 'html', mimeType: 'text/html; charset=utf-8', required: true,
      description: '包含页面数据、脚本、样式与图片的单文件交互汇报。', content,
    }
    return {
      summary: `由原 PDF Skill 实际提取并构建 ${String(result.pageCount)} 页交互汇报；图片、样式与脚本已内嵌，可直接下载打开。`,
      artifacts: [artifact],
      executionData: { deliveredAt: new Date().toISOString(), htmlBytes: result.size, embeddedImageReferences: result.embeddedImageReferences },
      advance: { stepId: 'build', progress: 100, message: '自包含 HTML 已构建并准备入库' },
      usagePoints: request.manifest.resources.estimated_quota,
    }
  }

  execute(request: SkillExecutionRequest, context: SkillExecutionContext) {
    if (request.stepId === 'prepare') return this.prepare(request, context)
    if (request.stepId === 'build') return this.build(request, context)
    throw new Error(`PDF HTML Worker 不能执行阶段 ${request.stepId ?? '未指定'}。`)
  }
}

export function createPdfHtmlSlidesAdapter(dependencies: PdfHtmlAdapterDependencies) {
  return defineSkillAdapter(new PdfHtmlSlidesAdapter(dependencies))
}
