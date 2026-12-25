import assert from 'node:assert/strict'
import test from 'node:test'
import { clearStartupRetry, retryStartup, type StartupRetryStorage } from '../src/app/startup-retry.ts'

function storage(initial = 0) {
  const values = new Map<string, string>([['atelier:startup-retry:v1', String(initial)]])
  return {
    values,
    storage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value) },
      removeItem: (key: string) => { values.delete(key) },
    } satisfies StartupRetryStorage,
  }
}

test('启动失败后自动等待并重载，重试计数跨页面保存', async () => {
  const { values, storage: store } = storage()
  let reloads = 0
  const delays: number[] = []
  const scheduled = await retryStartup({
    storage: store,
    reload: () => { reloads += 1 },
    sleep: async (milliseconds) => { delays.push(milliseconds) },
  })
  assert.equal(scheduled, true)
  assert.equal(reloads, 1)
  assert.deepEqual(delays, [500])
  assert.equal(values.get('atelier:startup-retry:v1'), '1')
})

test('配置或业务模块持续失败达到上限后停止重载并显示错误', async () => {
  const { storage: store } = storage(30)
  let reloads = 0
  const scheduled = await retryStartup({ storage: store, reload: () => { reloads += 1 }, sleep: async () => {} })
  assert.equal(scheduled, false)
  assert.equal(reloads, 0)
})

test('服务尚未恢复时禁止完整重载，避免进入浏览器空白错误页', async () => {
  const { storage: store } = storage()
  let reloads = 0
  const scheduled = await retryStartup({
    storage: store,
    beforeReload: async () => false,
    reload: () => { reloads += 1 },
    sleep: async () => {},
  })
  assert.equal(scheduled, false)
  assert.equal(reloads, 0)
})

test('成功启动后清除重试计数，下次故障获得完整恢复窗口', () => {
  const { values, storage: store } = storage(12)
  clearStartupRetry(store)
  assert.equal(values.has('atelier:startup-retry:v1'), false)
})

test('浏览器存储不可用时安全停止自动重载', async () => {
  const unavailable: StartupRetryStorage = {
    getItem: () => { throw new Error('denied') },
    setItem: () => { throw new Error('denied') },
    removeItem: () => { throw new Error('denied') },
  }
  let reloads = 0
  assert.equal(await retryStartup({ storage: unavailable, reload: () => { reloads += 1 } }), false)
  assert.equal(reloads, 0)
  assert.doesNotThrow(() => clearStartupRetry(unavailable))
})
