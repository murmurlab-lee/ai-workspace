import assert from 'node:assert/strict'
import test from 'node:test'
import { clearPendingStorageDirectory, readPendingStorageDirectory, waitForStorageDirectory, writePendingStorageDirectory } from '../src/app/storage-settings.ts'

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
}

test('重启目标跨页面刷新保留，完成或失败后可清理', () => {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
  writePendingStorageDirectory('D:\\new\\files', storage)
  assert.equal(readPendingStorageDirectory(storage), 'D:\\new\\files')
  clearPendingStorageDirectory(storage)
  assert.equal(readPendingStorageDirectory(storage), null)
})

test('会话存储不可用时不阻断目录保存', () => {
  const storage = {
    getItem: () => { throw new Error('denied') },
    setItem: () => { throw new Error('denied') },
    removeItem: () => { throw new Error('denied') },
  }
  assert.doesNotThrow(() => writePendingStorageDirectory('D:\\new\\files', storage))
  assert.equal(readPendingStorageDirectory(storage), null)
  assert.doesNotThrow(() => clearPendingStorageDirectory(storage))
})

test('旧服务仍返回原目录时不刷新页面', async () => {
  let reloads = 0
  await assert.rejects(() => waitForStorageDirectory('D:\\new\\files', {
    fetcher: async () => json({ storagePath: 'D:\\old\\files' }),
    timeoutMs: 0,
    sleep: async () => undefined,
    reload: () => { reloads += 1 },
  }), /超时/)
  assert.equal(reloads, 0)
})

test('重启等待容忍短暂断连和旧目录响应', async () => {
  const responses = ['offline', 'old', 'new']
  let waits = 0
  let reloads = 0
  await waitForStorageDirectory('D:\\new\\files', {
    fetcher: async () => {
      const state = responses.shift()
      if (state === 'offline') throw new Error('连接被拒绝')
      return json({ storagePath: state === 'new' ? 'D:\\new\\files' : 'D:\\old\\files' })
    },
    sleep: async () => { waits += 1 },
    reload: () => { reloads += 1 },
  })
  assert.equal(waits, 2)
  assert.equal(reloads, 1)
})

test('检测到目标目录后立即完成且只刷新一次', async () => {
  let requests = 0
  let reloads = 0
  await waitForStorageDirectory('D:\\new\\files', {
    fetcher: async () => { requests += 1; return json({ storagePath: 'D:\\new\\files' }) },
    reload: () => { reloads += 1 },
  })
  assert.equal(requests, 1)
  assert.equal(reloads, 1)
})

test('重启等待有明确超时，不会无限轮询', async () => {
  await assert.rejects(() => waitForStorageDirectory('D:\\new\\files', {
    fetcher: async () => json({ storagePath: 'D:\\old\\files' }),
    timeoutMs: 0,
    sleep: async () => undefined,
    reload: () => undefined,
  }), /等待存储配置重启超时/)
})
