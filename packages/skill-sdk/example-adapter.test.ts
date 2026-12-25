import assert from 'node:assert/strict'
import test from 'node:test'
import type { SkillExecutionRequest, SkillManifest } from './index.ts'
import { defineSkillAdapter } from './execution.ts'
import { echoTextAdapter } from './example-adapter.ts'

const manifest: SkillManifest = {
  name: 'sdk-echo-text',
  display_name: 'SDK 示例',
  short_name: '示例',
  version: '1.0.0',
  category: '测试',
  description: '验证执行契约的最小示例。',
  icon: 'file',
  status: 'published',
  job_title_template: '{project}',
  input_schema: { type: 'object', properties: { prompt: { type: 'string', title: '输入' } } },
  workflow: [{ id: 'execute', type: 'script', title: '执行', progress: 100 }],
  outputs: [{ name: 'result', title: '文本', type: 'text', extension: 'txt', name_template: '{project}', description: '', size: '1 KB', required: true }],
  resources: { estimated_quota: 0 },
}

function request(): SkillExecutionRequest {
  return {
    jobId: 'A-0001', attempt: 0, projectId: 'project-demo', skillVersionId: 'sdk-echo-text@1.0.0',
    manifest, input: { prompt: '你好，工作台' }, files: [],
  }
}

test('最小 Adapter 按统一协议回报进度并返回成果', async () => {
  const updates: number[] = []
  const result = await echoTextAdapter.execute(request(), {
    signal: new AbortController().signal,
    reportProgress: async (update) => { updates.push(update.progress) },
  })
  assert.deepEqual(updates, [50])
  assert.equal(result.usagePoints, 0)
  assert.equal(result.artifacts.length, 1)
  assert.match(String(result.artifacts[0].content), /你好，工作台/)
  assert.equal(echoTextAdapter.supports(manifest), true)
})

test('Adapter 注册会拒绝无效标识', () => {
  assert.throws(() => defineSkillAdapter({
    id: 'INVALID',
    supports: () => true,
    execute: async () => ({ artifacts: [] }),
  }), /ID 格式无效/)
})
