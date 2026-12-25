import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { getSkillExecutionStatus } from '../src/registry/execution.ts'
import type { SkillManifest } from '../packages/skill-sdk/index.ts'

const directory = new URL('../src/registry/manifests/', import.meta.url)
const manifests = readdirSync(directory).filter((name) => name.endsWith('.json')).map((name) => (
  JSON.parse(readFileSync(new URL(name, directory), 'utf8')) as SkillManifest
))

test('真实 Worker 与 Demo 运行条件由 manifest 统一提供', () => {
  assert.equal(manifests.length, 5)
  for (const manifest of manifests) {
    const execution = manifest.extensions?.execution
    assert.ok(execution?.adapter, `${manifest.name} 缺少 adapter`)
    assert.ok(execution.queueKey.startsWith('worker:'))
  }

  const lighting = manifests.find((manifest) => manifest.name === 'lighting-consultant')!
  const demo = getSkillExecutionStatus(lighting, 'demo')
  assert.equal(demo.demoBlocked, true)
  assert.equal(demo.requiresExternalApi, true)
  assert.deepEqual(demo.badges, ['需接入真实 API', 'Demo 模式仅支持示例项目'])
  assert.match(demo.notice, /视觉理解与夜景生图 Provider/)

  const team = getSkillExecutionStatus(lighting, 'team')
  assert.equal(team.demoBlocked, false)
  assert.deepEqual(team.badges, ['真实 Worker', '需接入真实 API'])
})

test('节点建模提前标明示例边界，但不要求外部模型 API', () => {
  const cad = manifests.find((manifest) => manifest.name === 'cad-detail-to-rhino-gh')!
  const status = getSkillExecutionStatus(cad, 'demo')
  assert.equal(status.demoBlocked, true)
  assert.equal(status.requiresExternalApi, false)
  assert.ok(status.badges.includes('Demo 模式仅支持示例项目'))
  assert.match(status.notice, /隐形铺装井盖示例/)
  assert.match(status.notice, /不强制外部模型 API/)
})

test('PDF 的“真实 API”明确指工作台服务端接口', () => {
  const pdf = manifests.find((manifest) => manifest.name === 'pdf-to-html-slides-v3')!
  const status = getSkillExecutionStatus(pdf, 'demo')
  assert.equal(status.requiresExternalApi, false)
  assert.match(status.notice, /工作台服务端 API/)
  assert.match(status.notice, /不强制外部模型 API/)
})
