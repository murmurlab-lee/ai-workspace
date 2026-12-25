import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { loadAppConfig, publicRuntimeConfig } from './config.ts'

test('Demo 默认使用本地存储并自动派生数据路径', () => {
  const cwd = process.cwd()
  const config = loadAppConfig({}, cwd)
  assert.equal(config.mode, 'demo')
  assert.equal(config.storageDriver, 'local')
  assert.equal(config.storageConfigured, true)
  assert.equal(config.port, 7100)
  assert.equal(config.databasePath, resolve(cwd, '.data', 'atelier.sqlite'))
  assert.equal(config.jobStorePath, resolve(cwd, '.data', 'atelier-jobs.json'))
  assert.equal(config.storageDir, resolve(cwd, '.data', 'files'))
  assert.equal(config.storageRoot, resolve(cwd, 'storage'))
  assert.equal(config.storageMaxBytes, 2_147_483_648)
  assert.equal(config.jobTimeoutMs, 2_700_000)
  assert.equal(config.apiRateLimitPerMinute, 600)
  assert.equal(config.apiWriteRateLimitPerMinute, 180)
  assert.equal(config.sourceImportRateLimitPerHour, 12)
})

test('Team 默认本地存储，不需要 OSS 或安装配置', () => {
  const config = loadAppConfig({ APP_MODE: 'team' }, '/tmp/atelier')
  assert.equal(config.mode, 'team')
  assert.equal(config.storageDriver, 'local')
  assert.equal(config.storageConfigured, true)
  assert.equal(config.storageDir, resolve('/tmp/atelier', '.data', 'files'))
})

test('公开运行配置不包含旧 OSS 变量或本地文件路径', () => {
  const config = loadAppConfig({
    APP_MODE: 'team',
    OSS_ENDPOINT: 'https://oss-cn-hangzhou.aliyuncs.com',
    OSS_BUCKET: 'design-demo',
    OSS_ACCESS_KEY_ID: 'example-id',
    OSS_ACCESS_KEY_SECRET: 'example-secret',
  })
  const exposed = publicRuntimeConfig(config)
  assert.deepEqual(exposed, { mode: 'team', storageDriver: 'local', storageConfigured: true, teamSwitchAvailable: false, deploymentNetworkAccessible: false })
  assert.doesNotMatch(JSON.stringify(exposed), /example-id|example-secret|design-demo|files/)
  assert.equal('oss' in config, false)
})

test('公开部署状态只暴露网络监听布尔值，不暴露主机和本地路径', () => {
  const local = publicRuntimeConfig(loadAppConfig({ APP_MODE: 'team', ATELIER_HOST: '127.0.0.1' }))
  const network = publicRuntimeConfig(loadAppConfig({ APP_MODE: 'team', ATELIER_HOST: '0.0.0.0' }))
  assert.equal(local.deploymentNetworkAccessible, false)
  assert.equal(network.deploymentNetworkAccessible, true)
  assert.equal('host' in network, false)
  assert.doesNotMatch(JSON.stringify(network), /0\.0\.0\.0|\.data|atelier\.sqlite/)
})

test('无效模式、端口和存储配置会在启动前明确报错', () => {
  assert.throws(() => loadAppConfig({ APP_MODE: 'production' }), /APP_MODE/)
  assert.throws(() => loadAppConfig({ ATELIER_PORT: '0' }), /ATELIER_PORT/)
  assert.throws(() => loadAppConfig({ ATELIER_STORAGE_DRIVER: 's3' }), /ATELIER_STORAGE_DRIVER/)
  assert.throws(() => loadAppConfig({ ATELIER_STORAGE_DRIVER: 'oss' }), /StorageAdapter/)
  assert.throws(() => loadAppConfig({ ATELIER_STORAGE_ROOT: '/' }), /ATELIER_STORAGE_ROOT/)
  assert.throws(() => loadAppConfig({ ATELIER_STORAGE_MAX_BYTES: '0' }), /ATELIER_STORAGE_MAX_BYTES/)
  assert.throws(() => loadAppConfig({ ATELIER_STORAGE_MAX_BYTES: '1.5' }), /ATELIER_STORAGE_MAX_BYTES/)
  assert.equal(loadAppConfig({ ATELIER_STORAGE_MAX_BYTES: '1024' }).storageMaxBytes, 1024)
  assert.throws(() => loadAppConfig({ ATELIER_EMBEDDED_WORKER: 'yes' }), /ATELIER_EMBEDDED_WORKER/)
  assert.throws(() => loadAppConfig({ ATELIER_ENABLE_DEMO_TEAM_SWITCH: 'yes' }), /ATELIER_ENABLE_DEMO_TEAM_SWITCH/)
  assert.throws(() => loadAppConfig({ ATELIER_WORKER_TOKEN: 'too-short' }), /ATELIER_WORKER_TOKEN/)
  assert.throws(() => loadAppConfig({ ATELIER_API_URL: 'http://192.168.1.20:7100/api' }), /HTTPS/)
  assert.throws(() => loadAppConfig({ ATELIER_JOB_TIMEOUT_MS: '0' }), /ATELIER_JOB_TIMEOUT_MS/)
  assert.throws(() => loadAppConfig({ ATELIER_API_RATE_LIMIT: '0' }), /ATELIER_API_RATE_LIMIT/)
  assert.throws(() => loadAppConfig({ ATELIER_API_WRITE_RATE_LIMIT: '1.5' }), /ATELIER_API_WRITE_RATE_LIMIT/)
  assert.throws(() => loadAppConfig({ ATELIER_SOURCE_IMPORT_RATE_LIMIT: '1001' }), /ATELIER_SOURCE_IMPORT_RATE_LIMIT/)
})

test('独立 Worker 配置不公开 Token，并允许回环 HTTP 或远程 HTTPS', () => {
  const local = loadAppConfig({
    APP_MODE: 'team', ATELIER_WORKER_TOKEN: 'a-secure-worker-token-0123456789abcdef',
    ATELIER_EMBEDDED_WORKER: 'false', ATELIER_API_URL: 'http://127.0.0.1:7100/api/',
  })
  assert.equal(local.embeddedWorker, false)
  assert.equal(local.workerApiUrl, 'http://127.0.0.1:7100/api')
  assert.equal('workerToken' in publicRuntimeConfig(local), false)
  assert.doesNotMatch(JSON.stringify(publicRuntimeConfig(local)), /secure-worker-token/)
  const remote = loadAppConfig({ ATELIER_API_URL: 'https://work.example.com/api' })
  assert.equal(remote.workerApiUrl, 'https://work.example.com/api')
})
