import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import type { SkillExecutionRequest } from '../../packages/skill-sdk/index.ts'
import type { SkillManifest } from '../../src/registry/types.ts'
import { LightingConsultantAdapter } from './lighting-consultant-adapter.ts'
import type { LightingProviderGateway } from './lighting-provider-gateway.ts'
import type { PythonRunner, PythonRunRequest } from './python-runner.ts'

const manifest = JSON.parse(await readFile(new URL('../../src/registry/manifests/lighting-consultant.json', import.meta.url), 'utf8')) as SkillManifest
const pixel = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])

class FakePython implements PythonRunner {
  readonly requests: PythonRunRequest[] = []
  async run(request: PythonRunRequest) {
    this.requests.push(request)
    const workDir = request.cwd
    if (request.args[0] === '-c') return { stdout: JSON.stringify({ width: 1, height: 1 }), stderr: '' }
    const command = request.args[1]
    if (command === 'prepare') {
      await writeFile(resolve(workDir, 'prepare-result.json'), JSON.stringify({ autoPlan: false }))
      await writeFile(resolve(workDir, 'base.png'), pixel)
      await writeFile(resolve(workDir, 'base_2048.png'), pixel)
      await writeFile(resolve(workDir, 'plan_source.png'), pixel)
    }
    if (command === 'render_plan') {
      await writeFile(resolve(workDir, 'plan_base.png'), pixel)
      await writeFile(resolve(workDir, 'plan_geo.json'), JSON.stringify({ width: 1, height: 1, scale: 1 }))
    }
    if (command === 'resize_night') await writeFile(resolve(workDir, 'night_2048.png'), pixel)
    return { stdout: '', stderr: '' }
  }
}

const prefill = {
  plan_model: { poly: [[0, 0], [5, 0], [5, 4], [0, 4]], furniture: {}, interior_walls: [] },
  boundary: { nodes: [[0, 0], [1, 0], [0, 1]], closed: true, smooth: false },
  points: [{ code: 'L1', type: '射灯', mount: 'ceiling', x: 0, y: 0, watt: 8, cct: 3000, beam: 24 }], area_sources: [],
}

test('照明 prepare 使用合成输入与 Provider 替身生成可恢复标注状态', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'atelier-lighting-adapter-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const python = new FakePython()
  let prefillCalled = 0
  const gateway: LightingProviderGateway = {
    prefill: async (request) => {
      prefillCalled += 1
      assert.equal(request.provider.id, 'vision-api')
      assert.deepEqual([...request.daylight], [...pixel])
      return structuredClone(prefill)
    },
    generateNight: async () => { throw new Error('prepare 不应调用生图') },
  }
  const adapter = new LightingConsultantAdapter({ skillRoot: resolve('skills/lighting-consultant'), workRoot: directory, python, providers: gateway })
  const request: SkillExecutionRequest = {
    jobId: 'A-9000', attempt: 0, projectId: 'project-test', skillVersionId: 'lighting-consultant@1.0.0', manifest,
    input: { project: '合成照明项目', area_m2: 20, cct: 3000, height_m: 3, space_type: '商店' },
    files: [
      { field: 'daylight_image', fileName: 'day.png', mimeType: 'image/png', byteSize: pixel.length, read: async () => pixel },
      { field: 'plan_file', fileName: 'plan.png', mimeType: 'image/png', byteSize: pixel.length, read: async () => pixel },
    ],
    stepId: 'prepare',
    executionState: { version: 1, confirmations: {}, data: {} },
    providers: {
      vision: { id: 'vision-api', service: '测试', resolveSecret: async () => '' },
      image_generation: { id: 'image-api', service: '测试', resolveSecret: async () => '' },
    },
  }
  const result = await adapter.execute(request, { signal: new AbortController().signal, reportProgress: async () => {} })
  assert.equal(prefillCalled, 1)
  assert.equal(result.advance?.stepId, 'prepare')
  assert.equal(result.intermediates?.[0].name, 'plan_base')
  assert.equal(result.executionData?.autoPlan, false)
  assert.ok(result.executionData?.annotation)
  assert.ok(python.requests.every((item) => item.signal instanceof AbortSignal))
  const persisted = JSON.parse(await readFile(resolve(directory, 'A-9000', '灯光标注_视角1.json'), 'utf8')) as { width: number; height: number }
  assert.equal(persisted.width, 1)
  assert.equal(persisted.height, 1)
})

test('夜景生成和最终交付只读取 Worker 实际写出的文件', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'atelier-lighting-deliver-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const workDir = resolve(directory, 'A-9001')
  await mkdir(resolve(workDir, 'out'), { recursive: true })
  await writeFile(resolve(workDir, 'base_2048.png'), pixel)
  const python = new FakePython()
  const gateway: LightingProviderGateway = {
    prefill: async () => { throw new Error('夜景阶段不应调用视觉预填') },
    generateNight: async (request) => {
      assert.equal(request.provider.id, 'image-api')
      return pixel
    },
  }
  const adapter = new LightingConsultantAdapter({ skillRoot: resolve('skills/lighting-consultant'), workRoot: directory, python, providers: gateway })
  const base = {
    jobId: 'A-9001', attempt: 1, projectId: 'project-test', skillVersionId: 'lighting-consultant@1.0.0', manifest,
    input: { project: '合成照明项目', area_m2: 20, cct: 3000, height_m: 3, space_type: '商店' }, files: [],
    providers: { image_generation: { id: 'image-api', service: '测试', resolveSecret: async () => '' } },
  } satisfies Partial<SkillExecutionRequest>
  const annotation = {
    project: '合成照明项目', image: 'base.png', width: 1, height: 1, height_m: 3,
    camera: { cx: 1, cy: -2, cz: 1.6, yaw_deg: 0, pitch_deg: 0, f: 1000, v0p: 0 },
    correspondences: [], boundary: prefill.boundary, exported: new Date().toISOString(),
    points: prefill.points, area_sources: prefill.area_sources,
  }
  const night = await adapter.execute({
    ...base, stepId: 'night_generate',
    executionState: { version: 1, confirmations: { fixtures: { annotation } }, data: { annotation } },
  }, { signal: new AbortController().signal, reportProgress: async () => {} })
  assert.equal(night.advance?.stepId, 'night_generate')
  assert.equal(night.intermediates?.[0].name, 'night')
  const candidate = night.executionData?.nightCandidate as { sha256: string; attempt: number; generation: number }
  assert.match(candidate.sha256, /^[a-f0-9]{64}$/)
  assert.equal(candidate.attempt, 1)
  assert.equal(candidate.generation, 1)

  await writeFile(resolve(workDir, 'out', '照度计算图_合成照明项目_视角1.png'), pixel)
  await writeFile(resolve(workDir, 'out', '灯具分析图_合成照明项目_视角1.png'), pixel)
  await writeFile(resolve(workDir, 'out', '灯具表_合成照明项目_视角1.md'), '# 合成测试灯具表')
  await assert.rejects(adapter.execute({
    ...base, stepId: 'deliver',
    executionState: { version: 1, confirmations: {}, data: { ...night.executionData, intermediateFiles: { night: { id: 'night-file-v1', storage: 'local' } } } },
  }, { signal: new AbortController().signal, reportProgress: async () => {} }), /夜景.*验收/)

  const executionState = {
    version: 1 as const,
    confirmations: { night_review: { approvedNight: { fileId: 'night-file-v1', ...candidate } } },
    data: { ...night.executionData, intermediateFiles: { night: { id: 'night-file-v1', storage: 'local' } } },
  }
  const delivered = await adapter.execute({ ...base, stepId: 'deliver', executionState }, { signal: new AbortController().signal, reportProgress: async () => {} })
  assert.deepEqual(delivered.artifacts.map((item) => item.name), ['night', 'illuminance', 'fixture_analysis', 'fixture_schedule'])
  assert.equal(delivered.usagePoints, 12)

  await writeFile(resolve(workDir, 'night_2048.png'), Uint8Array.from([...pixel, 0]))
  await assert.rejects(adapter.execute({ ...base, stepId: 'deliver', executionState }, { signal: new AbortController().signal, reportProgress: async () => {} }), /夜景.*不一致/)
})
