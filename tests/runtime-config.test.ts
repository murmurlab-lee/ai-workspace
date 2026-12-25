import assert from 'node:assert/strict'
import test from 'node:test'
import { canUseBrowserQueue, getRuntimeConfig, initializeRuntimeConfig, parseRuntimeConfig } from '../src/app/runtime-config.ts'
import { loadConfirmedApplication } from '../src/app/load-application.ts'

function response(config: unknown) {
  return new Response(JSON.stringify(config), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

test('未确认运行模式时禁止浏览器队列回退', () => {
  assert.equal(getRuntimeConfig().mode, 'unknown')
  assert.equal(canUseBrowserQueue(), false)
})

test('运行配置失败时阻塞业务 App，不允许按 Demo 混合启动', async () => {
  let applicationLoaded = false
  await assert.rejects(() => loadConfirmedApplication(
    () => initializeRuntimeConfig(async () => { throw new Error('服务不可达') }),
    async () => { applicationLoaded = true; return {} },
  ), /无法确认工作台运行模式/)
  assert.equal(applicationLoaded, false)
  assert.equal(getRuntimeConfig().mode, 'unknown')
  assert.equal(canUseBrowserQueue(), false)
})

test('只有已确认的 Demo 模式允许浏览器队列', async () => {
  await initializeRuntimeConfig(async () => response({ mode: 'team', storageDriver: 'local', storageConfigured: true }))
  assert.equal(canUseBrowserQueue(), false)
  await initializeRuntimeConfig(async () => { throw new Error('网络中断') })
  assert.equal(getRuntimeConfig().mode, 'team')
  assert.equal(canUseBrowserQueue(), false)
  await initializeRuntimeConfig(async () => response({ mode: 'demo', storageDriver: 'local', storageConfigured: true }))
  assert.equal(canUseBrowserQueue(), true)
})

test('拒绝无效的运行配置', () => {
  assert.throws(() => parseRuntimeConfig(null), /格式无效/)
  assert.throws(() => parseRuntimeConfig({ mode: 'production', storageDriver: 'local' }), /运行模式/)
  assert.throws(() => parseRuntimeConfig({ mode: 'team', storageDriver: 'oss' }), /存储模式/)
})


test('只有明确确认 Demo 或 Team 后才加载业务 App', async () => {
  for (const mode of ['demo', 'team'] as const) {
    let applicationLoaded = false
    const application = await loadConfirmedApplication(
      () => initializeRuntimeConfig(async () => response({ mode, storageDriver: 'local', storageConfigured: true })),
      async () => { applicationLoaded = true; return { mode } },
    )
    assert.equal(applicationLoaded, true)
    assert.deepEqual(application, { mode })
  }
})

test('重启窗口的短暂连接失败会自动重试，确认 Team 后才加载应用', async () => {
  let attempts = 0
  let applicationLoaded = false
  const delays: number[] = []
  const application = await loadConfirmedApplication(
    async () => {
      attempts += 1
      return attempts < 3
        ? { mode: 'unknown', storageDriver: 'local', storageConfigured: false, teamSwitchAvailable: false, deploymentNetworkAccessible: false }
        : { mode: 'team', storageDriver: 'local', storageConfigured: true, teamSwitchAvailable: true, deploymentNetworkAccessible: true }
    },
    async () => { applicationLoaded = true; return { mode: 'team' } },
    { attempts: 5, intervalMs: 250, sleep: async (milliseconds) => { delays.push(milliseconds) } },
  )
  assert.equal(attempts, 3)
  assert.deepEqual(delays, [250, 250])
  assert.equal(applicationLoaded, true)
  assert.deepEqual(application, { mode: 'team' })
})

test('配置已恢复但业务模块暂时加载失败时，重新确认配置并重试模块', async () => {
  let initializations = 0
  let moduleLoads = 0
  const application = await loadConfirmedApplication(
    async () => {
      initializations += 1
      return { mode: 'team', storageDriver: 'local', storageConfigured: true, teamSwitchAvailable: true, deploymentNetworkAccessible: true }
    },
    async () => {
      moduleLoads += 1
      if (moduleLoads === 1) throw new Error('模块连接中断')
      return { mode: 'team' }
    },
    { attempts: 3, sleep: async () => {} },
  )
  assert.equal(initializations, 2)
  assert.equal(moduleLoads, 2)
  assert.deepEqual(application, { mode: 'team' })
})

test('启动重试耗尽后仍保持失败关闭，不加载业务应用', async () => {
  let attempts = 0
  let applicationLoaded = false
  await assert.rejects(() => loadConfirmedApplication(
    async () => {
      attempts += 1
      return { mode: 'unknown', storageDriver: 'local', storageConfigured: false, teamSwitchAvailable: false, deploymentNetworkAccessible: false }
    },
    async () => { applicationLoaded = true },
    { attempts: 3, sleep: async () => {} },
  ), /无法确认工作台运行模式/)
  assert.equal(attempts, 3)
  assert.equal(applicationLoaded, false)
})
