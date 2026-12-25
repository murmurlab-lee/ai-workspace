import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { strFromU8, unzipSync } from 'fflate'
import type { SkillExecutionRequest, SkillManifest } from '../../packages/skill-sdk/index.ts'
import { designTimetableAdapter } from './design-timetable-adapter.ts'

const manifest = JSON.parse(readFileSync(new URL('../../src/registry/manifests/design-timetable.json', import.meta.url), 'utf8')) as SkillManifest

function request(input: Record<string, unknown> = {}): SkillExecutionRequest {
  return {
    jobId: 'A-2001', attempt: 0, projectId: 'project-worker-test', skillVersionId: manifest.name + '@' + manifest.version,
    manifest, input: { project: 'Worker 验证项目', start_date: '2026-01-05', duration: 20, ...input }, files: [],
  }
}

test('排期 Worker 生成带三张工作表、13 个里程碑和公式的真实 XLSX', async () => {
  const updates: string[] = []
  const result = await designTimetableAdapter.execute(request(), {
    signal: new AbortController().signal,
    reportProgress: async (update) => { if (update.stepId) updates.push(update.stepId) },
  })
  assert.deepEqual(updates, ['read', 'holidays', 'calendar', 'validate'])
  assert.equal(result.usagePoints, 1)
  assert.equal(result.metadata?.milestones, 13)
  assert.equal(result.artifacts.length, 1)
  const artifact = result.artifacts[0]
  assert.equal(artifact.type, 'excel')
  assert.ok(artifact.content instanceof Uint8Array)
  assert.ok(artifact.content.byteLength > 1000)
  const files = unzipSync(artifact.content)
  const workbook = strFromU8(files['xl/workbook.xml'])
  assert.match(workbook, /排期总览/)
  assert.match(workbook, /日历/)
  assert.match(workbook, /节假日/)
  const sharedStrings = strFromU8(files['xl/sharedStrings.xml'])
  assert.match(sharedStrings, /项目启动/)
  assert.match(sharedStrings, /最终交付/)
  assert.match(strFromU8(files['xl/worksheets/sheet1.xml']), /NETWORKDAYS\(C6,D6,'节假日'!\$A\$2:\$A\$20\)/)
  assert.match(strFromU8(files['xl/worksheets/sheet2.xml']), /WEEKDAY\(A2,2\)/)
})

test('排期 Worker 在执行前拒绝无效日期和周期', async () => {
  await assert.rejects(() => designTimetableAdapter.execute(request({ start_date: '2026-02-30' }), {
    signal: new AbortController().signal, reportProgress: async () => undefined,
  }), /有效日期/)
  await assert.rejects(() => designTimetableAdapter.execute(request({ duration: 0 }), {
    signal: new AbortController().signal, reportProgress: async () => undefined,
  }), /1–365/)
})
