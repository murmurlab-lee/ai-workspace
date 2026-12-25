import assert from 'node:assert/strict'
import test from 'node:test'
import { activateTeamWorkspace, waitForTeamMode } from '../src/app/team-activation.ts'

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
}

test('一键启动调用固定服务端接口并返回可读错误', async () => {
  let input = ''
  let init: RequestInit | undefined
  await activateTeamWorkspace(async (url, options) => {
    input = String(url)
    init = options
    return json({ ok: true, restarting: true }, 202)
  })
  assert.equal(input, '/api/server/activate-team')
  assert.equal(init?.method, 'POST')
  assert.equal(init?.credentials, 'include')
  await assert.rejects(() => activateTeamWorkspace(async () => json({ error: '当前入口不支持自动重启。' }, 503)), /不支持自动重启/)
})

test('重启等待容忍连接失败和旧 Demo 响应，检测到 Team 后刷新', async () => {
  const modes = ['error', 'demo', 'team']
  let reloads = 0
  let waits = 0
  await waitForTeamMode({
    fetcher: async () => {
      const mode = modes.shift()
      if (mode === 'error') throw new Error('连接被拒绝')
      return json({ mode })
    },
    sleep: async () => { waits += 1 },
    reload: () => { reloads += 1 },
  })
  assert.equal(reloads, 1)
  assert.equal(waits, 2)
})

test('重启等待有明确超时，不会无限轮询', async () => {
  await assert.rejects(() => waitForTeamMode({
    fetcher: async () => json({ mode: 'demo' }),
    timeoutMs: 0,
    sleep: async () => undefined,
    reload: () => undefined,
  }), /超时/)
})

