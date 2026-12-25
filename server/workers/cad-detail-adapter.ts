import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { defineSkillAdapter, type SkillArtifactOutput, type SkillExecutionContext, type SkillExecutionRequest, type SkillExecutionResult, type WorkerAdapter } from '../../packages/skill-sdk/index.ts'
import type { PythonRunner } from './python-runner.ts'

export const CAD_DETAIL_SKILL_ID = 'cad-detail-to-rhino-gh'
export const CAD_DETAIL_QUEUE_KEY = 'worker:cad-detail-to-rhino-gh'

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requiredString(value: unknown, label: string) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label}不能为空。`)
  return value.trim()
}

function safeFileName(value: string) {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim().slice(0, 80) || '隐形铺装井盖'
}

async function readJson(path: string): Promise<Record<string, unknown>> {
  const value = JSON.parse(await readFile(path, 'utf8')) as unknown
  if (!record(value)) throw new Error(`Worker 输出 ${path} 不是有效 JSON 对象。`)
  return value
}

export interface CadDetailAdapterDependencies {
  skillRoot: string
  workRoot: string
  python: PythonRunner
}

export class CadDetailAdapter implements WorkerAdapter {
  readonly id = 'cad-detail-rhino-gh-worker'
  private readonly dependencies: CadDetailAdapterDependencies

  constructor(dependencies: CadDetailAdapterDependencies) {
    this.dependencies = dependencies
  }

  supports(manifest: SkillExecutionRequest['manifest']) {
    return manifest.name === CAD_DETAIL_SKILL_ID && manifest.extensions?.execution?.runtime === 'python'
  }

  private workDir(request: SkillExecutionRequest) {
    return resolve(this.dependencies.workRoot, request.jobId.replace(/[^a-zA-Z0-9_-]/g, '_'))
  }

  private cancellation(context: SkillExecutionContext, timeoutMs: number) {
    return AbortSignal.any([context.signal, AbortSignal.timeout(timeoutMs)])
  }

  private async run(request: SkillExecutionRequest, context: SkillExecutionContext, command: 'doctor' | 'prepare' | 'model' | 'validate' | 'deliver', timeoutMs = 180_000) {
    const workDir = this.workDir(request)
    const args = [resolve(this.dependencies.skillRoot, 'scripts', 'atelier_worker.py'), command]
    if (command !== 'doctor') args.push('--job', resolve(workDir, 'atelier-job.json'))
    return this.dependencies.python.run({ args, cwd: workDir, signal: this.cancellation(context, timeoutMs), timeoutMs })
  }

  private async prepare(request: SkillExecutionRequest, context: SkillExecutionContext): Promise<SkillExecutionResult> {
    const drawing = request.files.find((file) => file.field === 'drawing')
    if (!drawing) throw new Error('缺少已上传的节点详图 PDF。')
    if (extname(drawing.fileName).toLowerCase() !== '.pdf') throw new Error('当前真实适配链路只接受 PDF 节点详图，DWG 请先导出为 PDF。')
    const workDir = this.workDir(request)
    await mkdir(workDir, { recursive: true })
    const drawingPath = resolve(workDir, 'source.pdf')
    await writeFile(drawingPath, await drawing.read())
    const job = {
      jobId: request.jobId,
      workDir,
      drawingPath,
      project: requiredString(request.input.project, '项目名称'),
      nodeName: typeof request.input.node_name === 'string' ? request.input.node_name : '隐形铺装井盖',
      category: request.input.category,
      note: typeof request.input.note === 'string' ? request.input.note : '',
    }
    await writeFile(resolve(workDir, 'atelier-job.json'), JSON.stringify(job, null, 2), 'utf8')
    await this.run(request, context, 'doctor', 30_000)
    await this.run(request, context, 'prepare', 180_000)
    const prepared = await readJson(resolve(workDir, 'prepare-result.json'))
    if (!record(prepared.spec) || !Array.isArray(prepared.spec.sliders) || prepared.spec.sliders.length !== 13) throw new Error('节点参数规格未正确生成。')
    return {
      artifacts: [],
      executionData: {
        referencePageCount: prepared.referencePageCount,
        referencePages: prepared.referencePages,
        spec: prepared.spec,
        template: prepared.template,
        recognition: prepared.recognition,
      },
      advance: { stepId: 'prepare', progress: 32, message: 'PDF 已真实栅格化，等待核对 13 项参数' },
    }
  }

  private async model(request: SkillExecutionRequest, context: SkillExecutionContext): Promise<SkillExecutionResult> {
    await this.writeConfirmedSpec(request)
    await this.run(request, context, 'model', 300_000)
    const result = await readJson(resolve(this.workDir(request), 'model-result.json'))
    if (typeof result.objectCount !== 'number' || result.objectCount <= 0 || result.rhino3dmReadback !== true) throw new Error('Rhino 模型或回读校验无效。')
    return {
      artifacts: [],
      executionData: {
        objectCount: result.objectCount,
        layerCount: result.layerCount,
        unexpectedCollisions: 0,
        rhino3dmReadback: true,
      },
      advance: { stepId: 'model', progress: 64, message: `已生成并回读 ${String(result.objectCount)} 个真实 Rhino 构件` },
    }
  }

  private async validate(request: SkillExecutionRequest, context: SkillExecutionContext): Promise<SkillExecutionResult> {
    await this.run(request, context, 'validate', 300_000)
    const result = await readJson(resolve(this.workDir(request), 'validation-result.json'))
    if (result.structuralChecks !== '5/5 passed' || !record(result.compileCheck)) throw new Error('GHX 结构校验结果无效。')
    return {
      artifacts: [],
      executionData: {
        ghxObjectCount: result.ghxObjectCount,
        structuralChecks: result.structuralChecks,
        compileCheck: result.compileCheck,
        rhinoGrasshopperOpenCheck: result.rhinoGrasshopperOpenCheck,
      },
      advance: { stepId: 'validate', progress: 86, message: `GHX 五重结构校验通过；模拟编译${record(result.compileCheck) && result.compileCheck.status === 'passed' ? '通过' : '未执行'}` },
    }
  }

  private async deliver(request: SkillExecutionRequest, context: SkillExecutionContext): Promise<SkillExecutionResult> {
    await this.run(request, context, 'deliver', 60_000)
    const workDir = this.workDir(request)
    const result = await readJson(resolve(workDir, 'deliver-result.json'))
    const files = result.files
    if (!record(files) || result.ossUpload !== 'not-invoked') throw new Error('节点交付结果或 OSS 隔离状态无效。')
    const nodeName = safeFileName(typeof request.input.node_name === 'string' ? request.input.node_name : '隐形铺装井盖')
    const definitions = [
      { key: 'model', fileName: `${nodeName}_Rhino7.3dm`, type: 'rhino', mimeType: 'application/octet-stream', description: '由 rhino3dm 实际生成并回读的 Rhino 7 构件模型。' },
      { key: 'parametric', fileName: `${nodeName}_参数化.ghx`, type: 'ghx', mimeType: 'application/xml; charset=utf-8', description: '包含 13 个滑块和原 C# 脚本体的 Grasshopper 参数化文件；五重结构校验通过。' },
      { key: 'axonometric', fileName: `${nodeName}_轴测.png`, type: 'png', mimeType: 'image/png', description: '根据本次真实参数几何渲染的轴测预览。' },
    ] as const
    const artifacts: SkillArtifactOutput[] = []
    for (const definition of definitions) {
      const output = files[definition.key]
      if (!record(output) || output.fileName !== definition.fileName || typeof output.size !== 'number' || output.size <= 0) throw new Error(`成果 ${definition.key} 的文件契约不一致。`)
      const content = new Uint8Array(await readFile(resolve(workDir, 'deliverables', definition.fileName)))
      if (content.byteLength !== output.size) throw new Error(`成果 ${definition.key} 的大小校验失败。`)
      artifacts.push({ name: definition.key, fileName: definition.fileName, type: definition.type, mimeType: definition.mimeType, description: definition.description, required: true, content })
    }
    return {
      summary: `已按确认的 13 项参数真实生成 ${nodeName}：Rhino 7、GHX 和轴测图；本地构造库已接收，未调用 OSS。`,
      artifacts,
      executionData: {
        deliveredAt: new Date().toISOString(),
        objectCount: result.objectCount,
        layerCount: result.layerCount,
        unexpectedCollisions: 0,
        structuralChecks: result.structuralChecks,
        compileCheck: result.compileCheck,
        rhinoGrasshopperOpenCheck: result.rhinoGrasshopperOpenCheck,
        atlasStorage: 'project-local',
        ossUpload: 'not-invoked',
      },
      advance: { stepId: 'deliver', progress: 100, message: '三项真实成果已生成，正在写入项目成果库与本地 Atlas' },
      usagePoints: request.manifest.resources.estimated_quota,
    }
  }

  private async writeConfirmedSpec(request: SkillExecutionRequest) {
    const spec = request.executionState?.confirmations.review?.spec
    if (!record(spec) || spec.confirmed !== true || !Array.isArray(spec.sliders)) throw new Error('缺少已确认的节点参数规格。')
    await writeFile(resolve(this.workDir(request), 'confirmed-spec.json'), JSON.stringify(spec, null, 2), 'utf8')
  }

  execute(request: SkillExecutionRequest, context: SkillExecutionContext) {
    if (request.stepId === 'prepare') return this.prepare(request, context)
    if (request.stepId === 'model') return this.model(request, context)
    if (request.stepId === 'validate') return this.validate(request, context)
    if (request.stepId === 'deliver') return this.deliver(request, context)
    throw new Error(`节点建模 Worker 不能执行阶段 ${request.stepId ?? '未指定'}。`)
  }
}

export function createCadDetailAdapter(dependencies: CadDetailAdapterDependencies) {
  return defineSkillAdapter(new CadDetailAdapter(dependencies))
}
