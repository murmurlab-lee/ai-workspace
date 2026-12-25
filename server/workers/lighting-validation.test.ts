import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import type { Job } from '../../src/features/jobs/types.ts'
import { renderLightingAnnotationData } from './lighting-annotation.ts'
import { lightingAnnotationSchema, lightingPlanModelSchema, parseLightingPrefill, rebuildLightingConfirmation } from './lighting-validation.ts'

const annotation = {
  project: '测试项目', image: 'base.png', width: 100, height: 100, height_m: 2.7,
  camera: { cx: 2, cy: -2, cz: 1.6, yaw_deg: 0, pitch_deg: 0, f: 1000, v0p: 50 },
  correspondences: [],
  boundary: { closed: true, smooth: false, nodes: [[0, 0], [99, 0], [99, 99]] },
  exported: '2026-12-24T00:00:00.000Z',
  points: [{ code: 'L1', type: '射灯', mount: 'ceiling', x: 50, y: 50, cct: 3000, beam: 24, watt: 8 }],
  area_sources: [],
}

function copy<T>(value: T): T {
  return structuredClone(value)
}

test('照明阶段确认只重建当前阶段字段', () => {
  const submitted = copy(annotation)
  submitted.points = []
  submitted.camera.f = 1400
  const rebuilt = rebuildLightingConfirmation('camera', submitted, annotation)
  assert.equal(rebuilt.camera.f, 1400)
  assert.deepEqual(rebuilt.points, annotation.points)
  assert.deepEqual(rebuilt.boundary, annotation.boundary)
  const boundarySubmission = { ...copy(annotation), boundary: { closed: false, smooth: true, nodes: [[1, 1], [80, 1], [80, 80]] }, points: [] }
  const boundary = rebuildLightingConfirmation('boundary', boundarySubmission, rebuilt)
  assert.equal(boundary.boundary.closed, true)
  assert.equal(boundary.boundary.smooth, true)
  assert.equal(boundary.camera.f, 1400)
  assert.deepEqual(boundary.points, annotation.points)
})

test('照明标注拒绝未知字段、命令注入与越界参数', () => {
  for (const mutate of [
    (value: typeof annotation) => { Object.assign(value, { unexpected: true }) },
    (value: typeof annotation) => { value.points[0].code = 'L1\n!calc' },
    (value: typeof annotation) => { Object.assign(value.points[0], { mount: 'floor' }) },
    (value: typeof annotation) => { value.points[0].x = 101 },
    (value: typeof annotation) => { Object.assign(value.points[0], { seg_id: 'S1\n!command' }) },
    (value: typeof annotation) => { value.camera.f = Number.POSITIVE_INFINITY },
  ]) {
    const candidate = copy(annotation)
    mutate(candidate)
    assert.throws(() => lightingAnnotationSchema.parse(candidate))
  }
  assert.throws(() => rebuildLightingConfirmation('fixtures', { ...copy(annotation), points: [] }, annotation), /至少保留一个/)
})

test('Provider 预填拒绝恶意家具名称、材质和墙体索引', () => {
  const plan = { poly: [[0, 0], [5, 0], [5, 4], [0, 4]], furniture: {} }
  assert.equal(lightingPlanModelSchema.parse(plan).poly.length, 4)
  for (const candidate of [
    { ...plan, unexpected: true },
    { ...plan, furniture: { 'sofa\n!command': { box: [[0, 0], [1, 1]], h: 1 } } },
    { ...plan, furniture: { sofa: { box: [[0, 0], [1, 1]], h: 1, mat: 'wall_mat\n!command' } } },
    { ...plan, glass_edges: [4] },
    { ...plan, edge_mats: { 4: 'wall_mat' } },
    { ...plan, furniture: { sofa: { box: [[0, 0], [Number.NaN, 1]], h: 1 } } },
  ]) assert.throws(() => lightingPlanModelSchema.parse(candidate))
  assert.throws(() => parseLightingPrefill({ plan_model: plan, boundary: annotation.boundary, points: [], area_sources: [] }), /未识别灯具/)
})

test('标注台只加载外置资源，动态数据不会闭合脚本', async () => {
  const html = await readFile(new URL('../../skills/lighting-consultant/app/annotation.html', import.meta.url), 'utf8')
  const script = await readFile(new URL('../../skills/lighting-consultant/app/annotation.js', import.meta.url), 'utf8')
  assert.doesNotMatch(html, /\son[a-z]+=/i)
  assert.doesNotMatch(html, /<script>/i)
  assert.match(html, /\.\/annotation\/data\.js/)
  assert.match(html, /\.\/annotation\/annotation\.js/)
  assert.doesNotMatch(script, /\.innerHTML\s*=/)
  const separator = String.fromCharCode(0x2028)
  const job = {
    id: 'A-9000', skillId: 'lighting-consultant', status: 'waiting_confirmation', currentStepIndex: 1,
    project: `</script><script>globalThis.injected=true</script>${separator}`,
    inputSnapshot: { height_m: 2.7, daylight_image: { id: 'daylight', storage: 'local' } },
    manifestSnapshot: { workflow: [{ id: 'prepare' }, { id: 'camera' }] },
    executionState: { data: {
      annotation, planGeo: {}, planModel: {}, presets: [], intermediateFiles: { plan_base: { id: 'plan', storage: 'local' } },
    }, confirmations: {} },
  } as unknown as Job
  const data = renderLightingAnnotationData(job)
  assert.ok(data.includes('\\u003c/script\\u003e'))
  assert.ok(data.includes('\\u2028'))
  assert.ok(!data.includes('</script>'))
  assert.ok(!data.includes(separator))
})
