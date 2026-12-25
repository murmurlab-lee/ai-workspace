import assert from 'node:assert/strict'
import test from 'node:test'
import { assertPublicProviderUrl, isPrivateNetworkAddress, parseProviderUrl } from './network-safety.ts'
import { loadAppConfig } from './config.ts'

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }]

test('Provider URL 拒绝本机、内网、保留、组播和内嵌凭据地址', async () => {
  const blocked = [
    'http://localhost:8080/health', 'http://service.internal/health', 'http://printer.local/health',
    'http://127.0.0.1/health', 'http://10.0.0.8/health', 'http://169.254.169.254/latest/meta-data',
    'http://172.16.2.3/health', 'http://192.168.1.8/health', 'http://0.0.0.0/health',
    'http://224.0.0.1/health', 'http://[::1]/health', 'http://[::ffff:127.0.0.1]/health',
    'http://[::ffff:7f00:1]/health', 'http://[fd12::8]/health', 'http://[fe80::1]/health',
  ]
  for (const value of blocked) assert.throws(() => parseProviderUrl(value, '测试 URL'), value)
  assert.throws(() => parseProviderUrl('file:///etc/passwd', '测试 URL'), /HTTP/)
  assert.throws(() => parseProviderUrl('https://user:password@example.com/health', '测试 URL'), /内嵌凭据/)
  assert.equal(isPrivateNetworkAddress('8.8.8.8'), false)
  assert.equal(isPrivateNetworkAddress('2001:4860:4860::8888'), false)
})

test('DNS 任一解析为私网即拒绝，且不依赖浏览器传入目标', async () => {
  let hostname = ''
  await assert.rejects(() => assertPublicProviderUrl('https://provider.example.com/health', '测试 URL', {
    lookup: async (value) => {
      hostname = value
      return [{ address: '93.184.216.34', family: 4 }, { address: '10.2.3.4', family: 4 }]
    },
  }), /内网/)
  assert.equal(hostname, 'provider.example.com')
  await assert.rejects(() => assertPublicProviderUrl('https://missing.example.com/health', '测试 URL', {
    lookup: async () => { throw new Error('ENOTFOUND') },
  }), /无法解析/)
  const valid = await assertPublicProviderUrl('https://provider.example.com/health', '测试 URL', { lookup: publicLookup })
  assert.equal(valid.href, 'https://provider.example.com/health')
})

test('仅显式开发开关允许内网，默认监听回环地址', async () => {
  const local = 'http://127.0.0.1:7100/health'
  assert.throws(() => parseProviderUrl(local, '测试 URL'), /本机/)
  assert.equal((await assertPublicProviderUrl(local, '测试 URL', { allowPrivateNetwork: true })).href, local)
  const config = loadAppConfig({}, process.cwd())
  assert.equal(config.host, '127.0.0.1')
  assert.equal(config.allowPrivateNetwork, false)
})
