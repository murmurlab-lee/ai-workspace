import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { defineSkillAdapter, type SkillArtifactOutput, type SkillExecutionContext, type SkillExecutionRequest, type SkillExecutionResult, type WorkerAdapter } from '../../packages/skill-sdk/index.ts'
import type { LightingProviderGateway } from './lighting-provider-gateway.ts'
import type { PythonRunner } from './python-runner.ts'
import { lightingAnnotationSchema, lightingPlanModelSchema, parseLightingPrefill } from './lighting-validation.ts'
import { isMatchingNightApproval, nextNightGeneration, rebuildNightApproval } from './lighting-night-confirmation.ts'

export const LIGHTING_SKILL_ID = 'lighting-consultant'
export const LIGHTING_QUEUE_KEY = 'worker:lighting-consultant'
const PNG_MIME = 'image/png'

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function numberValue(value: unknown, label: string, minimum: number, maximum: number) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < minimum || parsed > maximum) throw new Error(`${label}需为 ${minimum}–${maximum} 之间的数字。`)
  return parsed
}

function stringValue(value: unknown, label: string) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label}不能为空。`)
  return value.trim()
}

function safeFileName(value: string) {
  // 清理文件名控制字符，避免日志与路径注入。
  // eslint-disable-next-line no-control-regex
  return value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim().slice(0, 80) || '照明项目'
}

function safeExtension(fileName: string, allowed: readonly string[]) {
  const extension = extname(fileName).toLowerCase()
  if (!allowed.includes(extension)) throw new Error(`文件 ${fileName} 的格式不受支持，允许：${allowed.join('、')}。`)
  return extension
}

function requiredFile(request: SkillExecutionRequest, field: string) {
  const file = request.files.find((item) => item.field === field)
  if (!file) throw new Error(`缺少${field === 'daylight_image' ? '白天效果图' : '平面图'}的服务端文件内容。`)
  return file
}

async function readJson(path: string): Promise<Record<string, unknown>> {
  const value = JSON.parse(await readFile(path, 'utf8')) as unknown
  if (!record(value)) throw new Error(`文件 ${path} 不是有效 JSON 对象。`)
  return value
}

async function writeJson(path: string, value: unknown) {
  await writeFile(path, JSON.stringify(value, null, 2), 'utf8')
}

function annotationFrom(request: SkillExecutionRequest, stage: string) {
  const annotation = request.executionState?.confirmations[stage]?.annotation
  if (!record(annotation)) throw new Error(`任务缺少 ${stage} 阶段的已确认标注。`)
  return lightingAnnotationSchema.parse(annotation) as Record<string, unknown>
}

function defaultCamera(planModel: Record<string, unknown>) {
  const poly = planModel.poly as number[][]
  const center = poly.reduce((sum, point) => [sum[0] + point[0], sum[1] + point[1]], [0, 0]).map((value) => value / poly.length)
  return { cx: center[0], cy: center[1] - 3, cz: 1.6, yaw_deg: 0, pitch_deg: 10, f: 1100, v0p: 200 }
}

function artifact(name: string, fileName: string, content: Uint8Array, required = true): SkillArtifactOutput {
  const isText = fileName.endsWith('.md')
  return { name, fileName, type: isText ? 'text' : 'png', mimeType: isText ? 'text/markdown; charset=utf-8' : PNG_MIME, required, content }
}

export interface LightingAdapterDependencies {
  skillRoot: string
  workRoot: string
  python: PythonRunner
  providers: LightingProviderGateway
}

export class LightingConsultantAdapter implements WorkerAdapter {
  readonly id = 'lighting-consultant-worker'
  private readonly dependencies: LightingAdapterDependencies

  constructor(dependencies: LightingAdapterDependencies) {
    this.dependencies = dependencies
  }

  supports(manifest: SkillExecutionRequest['manifest']) {
    return manifest.name === LIGHTING_SKILL_ID && manifest.extensions?.execution?.runtime === 'python'
  }

  private workDir(request: SkillExecutionRequest) {
    return resolve(this.dependencies.workRoot, request.jobId.replace(/[^a-zA-Z0-9_-]/g, '_'))
  }

  private script(name: string) {
    return resolve(this.dependencies.skillRoot, 'scripts', name)
  }

  private cancellation(context: SkillExecutionContext, timeoutMs: number) {
    return AbortSignal.any([context.signal, AbortSignal.timeout(timeoutMs)])
  }

  private async run(request: SkillExecutionRequest, context: SkillExecutionContext, command: string, timeoutMs = 120_000) {
    const workDir = this.workDir(request)
    const jobPath = resolve(workDir, 'atelier-job.json')
    return this.dependencies.python.run({ args: [this.script('atelier_worker.py'), command, '--job', jobPath], cwd: workDir, signal: this.cancellation(context, timeoutMs), timeoutMs })
  }

  private async prepare(request: SkillExecutionRequest, context: SkillExecutionContext) {
    const daylight = requiredFile(request, 'daylight_image')
    const plan = requiredFile(request, 'plan_file')
    const workDir = this.workDir(request)
    await mkdir(workDir, { recursive: true })
    const daylightPath = resolve(workDir, `daylight-input${safeExtension(daylight.fileName, ['.png', '.jpg', '.jpeg', '.webp'])}`)
    const planPath = resolve(workDir, `plan-input${safeExtension(plan.fileName, ['.pdf', '.png', '.jpg', '.jpeg'])}`)
    await writeFile(daylightPath, await daylight.read())
    await writeFile(planPath, await plan.read())
    const project = safeFileName(stringValue(request.input.project, '项目名称'))
    const job = {
      workDir, daylightPath, planPath, project,
      spaceType: typeof request.input.space_type === 'string' ? request.input.space_type : '商店',
      areaM2: numberValue(request.input.area_m2, '面积', 1, 100000),
      cct: numberValue(request.input.cct, '色温', 1000, 20000),
      heightM: numberValue(request.input.height_m, '层高', 0.5, 20),
    }
    await writeJson(resolve(workDir, 'atelier-job.json'), job)
    await this.dependencies.python.run({ args: [this.script('atelier_worker.py'), 'doctor'], cwd: workDir, signal: this.cancellation(context, 30_000), timeoutMs: 30_000 })
    await this.run(request, context, 'prepare', 180_000)
    const prepared = await readJson(resolve(workDir, 'prepare-result.json'))
    const autoPlanModel = prepared.autoPlan ? await readJson(resolve(workDir, 'plan_model.json')) : undefined
    const prefill = parseLightingPrefill(await this.dependencies.providers.prefill({
      provider: request.providers?.vision ?? (() => { throw new Error('未绑定视觉理解 API。') })(),
      project: job.project, spaceType: job.spaceType, areaM2: job.areaM2, cct: job.cct, heightM: job.heightM,
      daylight: new Uint8Array(await readFile(resolve(workDir, 'base.png'))),
      plan: new Uint8Array(await readFile(resolve(workDir, 'plan_source.png'))),
      autoPlanModel,
      signal: this.cancellation(context, 200_000),
    }))
    const planModel = lightingPlanModelSchema.parse(autoPlanModel ? { ...prefill.plan_model, poly: autoPlanModel.poly, scale_m_per_pt: autoPlanModel.scale_m_per_pt, area_net_m2: autoPlanModel.area_net_m2 } : prefill.plan_model)
    await writeJson(resolve(workDir, 'plan_model.json'), planModel)
    const annotation = {
      project: job.project, image: 'base.png',
      width: 0, height: 0, height_m: job.heightM,
      camera: prefill.camera ?? defaultCamera(planModel), correspondences: [],
      boundary: prefill.boundary, exported: new Date().toISOString(),
      points: prefill.points, area_sources: prefill.area_sources,
    }
    const dayImage = await readFile(resolve(workDir, 'base.png'))
    const dimensions = await this.dependencies.python.run({ args: ['-c', 'from PIL import Image; import json,sys; im=Image.open(sys.argv[1]); print(json.dumps({"width":im.width,"height":im.height}))', resolve(workDir, 'base.png')], cwd: workDir, signal: this.cancellation(context, 30_000), timeoutMs: 30_000 })
    const size = JSON.parse(dimensions.stdout) as { width: number; height: number }
    annotation.width = size.width
    annotation.height = size.height
    const validatedAnnotation = lightingAnnotationSchema.parse(annotation)
    await writeJson(resolve(workDir, '灯光标注_视角1.json'), validatedAnnotation)
    await this.run(request, context, 'render_plan', 180_000)
    const planGeo = await readJson(resolve(workDir, 'plan_geo.json'))
    const presets = await readJson(resolve(this.dependencies.skillRoot, 'assets', 'fixture_presets.json'))
    return {
      artifacts: [],
      intermediates: [artifact('plan_base', 'plan_base.png', new Uint8Array(await readFile(resolve(workDir, 'plan_base.png'))), false)],
      executionData: { annotation: validatedAnnotation, planModel, planGeo, presets: presets.presets, autoPlan: Boolean(prepared.autoPlan), daylightBytes: dayImage.byteLength },
      advance: { stepId: 'prepare', progress: 12, message: '平面解析与视觉预填已完成，请确认相机' },
    }
  }

  private async fitCamera(request: SkillExecutionRequest, context: SkillExecutionContext) {
    const workDir = this.workDir(request)
    const annotation = annotationFrom(request, 'camera')
    await writeJson(resolve(workDir, '灯光标注_视角1.json'), annotation)
    await this.run(request, context, 'fit_camera', 180_000)
    const fitted = lightingAnnotationSchema.parse(await readJson(resolve(workDir, '灯光标注_视角1.json')))
    return {
      artifacts: [], executionData: { annotation: fitted },
      advance: { stepId: 'camera_fit', progress: 27, message: '相机参数已校核，请确认空间边界' },
    }
  }

  private nightPrompt(request: SkillExecutionRequest, annotation: Record<string, unknown>) {
    const points = Array.isArray(annotation.points) ? annotation.points.filter(record) : []
    const groups = new Map<string, { type: string; count: number; watt: unknown; cct: unknown }>()
    for (const point of points) {
      const code = String(point.code ?? '灯具')
      const current = groups.get(code) ?? { type: String(point.type ?? code), count: 0, watt: point.watt, cct: point.cct }
      current.count += 1
      groups.set(code, current)
    }
    const fixtureLines = [...groups.entries()].map(([code, group]) => `- ${code} ${group.type} ×${group.count}：${String(group.watt)}W/组，${String(group.cct)}K；严格按已确认灯位与发光形态呈现。`).join('\n')
    return `将这张室内白天效果图转换为夜晚灯光实景照片，保持原图的相机视角、空间结构、家具与材质完全不变。\n这是${String(request.input.space_type ?? '商店')}空间，整体色温 ${String(request.input.cct)}K 暖光。\n灯具效果要求：\n${fixtureLines}\n防眩要求：嵌装射灯只呈现天花上的微弱光点，不出现刺眼大灯斑、不过曝；吊灯呈现温暖自发光质感；灯带有柔和连续光晕。\n整体氛围：低环境光与重点照明的对比，暗部保留细节，金属与玻璃有真实反射。\n不要新增或删除家具、灯具造型，不要改变透视，不要出现文字和水印。`
  }

  private async generateNight(request: SkillExecutionRequest, context: SkillExecutionContext) {
    const workDir = this.workDir(request)
    const confirmed = annotationFrom(request, 'fixtures')
    const previous = request.executionState?.data.annotation
    const annotation = lightingAnnotationSchema.parse(record(previous) ? { ...confirmed, camera: record(previous.camera) ? previous.camera : confirmed.camera } : confirmed)
    await writeJson(resolve(workDir, '灯光标注_视角1.json'), annotation)
    const prompt = this.nightPrompt(request, annotation)
    const night = await this.dependencies.providers.generateNight({
      provider: request.providers?.image_generation ?? (() => { throw new Error('未绑定夜景生图 API。') })(),
      daylight: new Uint8Array(await readFile(resolve(workDir, 'base_2048.png'))), prompt,
      signal: this.cancellation(context, 320_000),
    })
    await writeFile(resolve(workDir, 'night_source.png'), night)
    await this.run(request, context, 'resize_night', 60_000)
    const nightContent = await readFile(resolve(workDir, 'night_2048.png'))
    const nightCandidate = {
      sha256: createHash('sha256').update(nightContent).digest('hex'),
      attempt: request.attempt,
      generation: nextNightGeneration(request.executionState?.data.nightCandidate),
    }
    return {
      artifacts: [],
      intermediates: [artifact('night', 'night_2048.png', new Uint8Array(nightContent), false)],
      executionData: { annotation, nightPrompt: prompt, nightCandidate },
      advance: { stepId: 'night_generate', progress: 62, message: 'AI 夜景已生成，请验收后再进入照度计算' },
    }
  }

  private async verifyApprovedNight(request: SkillExecutionRequest) {
    const files = request.executionState?.data.intermediateFiles
    const expected = rebuildNightApproval(
      request.executionState?.data.nightCandidate,
      record(files) ? files.night : undefined,
    )
    const approved = request.executionState?.confirmations.night_review?.approvedNight
    if (!isMatchingNightApproval(approved, expected)) throw new Error('夜景验收记录与当前候选不一致，请重新验收。')
    const content = await readFile(resolve(this.workDir(request), 'night_2048.png'))
    const digest = createHash('sha256').update(content).digest('hex')
    if (digest !== expected.sha256) throw new Error('当前夜景文件与验收版本不一致，请重新生成并验收。')
  }

  private async radiance(request: SkillExecutionRequest, context: SkillExecutionContext) {
    await this.verifyApprovedNight(request)
    const workDir = this.workDir(request)
    await this.dependencies.python.run({ args: [this.script('run_pipeline.py'), workDir], cwd: workDir, signal: this.cancellation(context, 2_100_000), timeoutMs: 2_100_000 })
    await this.dependencies.python.run({ args: [this.script('stats_check.py'), workDir], cwd: workDir, signal: this.cancellation(context, 180_000), timeoutMs: 180_000 })
    return { artifacts: [], advance: { stepId: 'radiance', progress: 90, message: 'Radiance 计算与灯具表自检已完成' } }
  }

  private async deliver(request: SkillExecutionRequest) {
    await this.verifyApprovedNight(request)
    const workDir = this.workDir(request)
    const project = safeFileName(stringValue(request.input.project, '项目名称'))
    const tag = '视角1'
    const paths = {
      night: resolve(workDir, 'night_2048.png'),
      illuminance: resolve(workDir, 'out', `照度计算图_${project}_${tag}.png`),
      fixture_analysis: resolve(workDir, 'out', `灯具分析图_${project}_${tag}.png`),
      fixture_schedule: resolve(workDir, 'out', `灯具表_${project}_${tag}.md`),
    }
    const artifacts = await Promise.all(Object.entries(paths).map(async ([name, path]) => artifact(name, path.split(/[\\/]/).at(-1)!, new Uint8Array(await readFile(path)))))
    return {
      summary: '夜景已经人工验收；照度图、灯具分析图和灯具表由真实 Python／Radiance 流程生成。',
      artifacts,
      executionData: { deliveredAt: new Date().toISOString() },
      advance: { stepId: 'deliver', progress: 100, message: '四项照明成果已校核并准备入库' },
      usagePoints: request.manifest.resources.estimated_quota,
    }
  }

  async execute(request: SkillExecutionRequest, context: SkillExecutionContext): Promise<SkillExecutionResult> {
    switch (request.stepId) {
      case 'prepare': return this.prepare(request, context)
      case 'camera_fit': return this.fitCamera(request, context)
      case 'night_generate': return this.generateNight(request, context)
      case 'radiance': return this.radiance(request, context)
      case 'deliver': return this.deliver(request)
      default: throw new Error(`照明 Worker 不能执行阶段 ${request.stepId ?? '未指定'}。`)
    }
  }
}

export function createLightingConsultantAdapter(dependencies: LightingAdapterDependencies) {
  return defineSkillAdapter(new LightingConsultantAdapter(dependencies))
}
