import assert from 'node:assert/strict'
import test from 'node:test'
import { detectDeploymentStatus, evaluateDeploymentStatus, isLoopbackHostname } from '../src/app/deployment.ts'

test('localhost 与回环地址无论监听配置如何都不算团队部署', () => {
  for (const hostname of ['localhost', 'LOCALHOST.', '127.0.0.1', '127.0.0.2', '::1', '[::1]']) {
    assert.equal(isLoopbackHostname(hostname), true)
    assert.equal(evaluateDeploymentStatus({ protocol: 'http:', hostname }, true).deployed, false)
    assert.equal(evaluateDeploymentStatus({ protocol: 'https:', hostname }, true).deployed, false)
  }
})

test('局域网 HTTP 只有服务端开放网络监听时才通过', () => {
  const location = { protocol: 'http:', hostname: '192.168.1.20' }
  assert.equal(evaluateDeploymentStatus(location, false).deployed, false)
  const deployed = evaluateDeploymentStatus(location, true)
  assert.equal(deployed.deployed, true)
  assert.match(deployed.description, /局域网/)
})

test('非本机 HTTPS 允许反向代理到回环后端', () => {
  for (const networkAccessible of [false, true]) {
    const status = evaluateDeploymentStatus({ protocol: 'https:', hostname: 'atelier.example.com' }, networkAccessible)
    assert.equal(status.deployed, true)
    assert.match(status.description, /反向代理/)
  }
})

test('其他协议不能误判为部署成功', () => {
  assert.equal(evaluateDeploymentStatus({ protocol: 'file:', hostname: 'atelier.example.com' }, true).deployed, false)
})

test('重新检测绕过缓存并读取服务端最新公开布尔状态', async () => {
  let requestedUrl = ''
  let cache = ''
  const status = await detectDeploymentStatus(
    { protocol: 'http:', hostname: '192.168.1.20' },
    async (input, init) => {
      requestedUrl = String(input)
      cache = String(init?.cache)
      return new Response(JSON.stringify({
        mode: 'team', storageDriver: 'local', storageConfigured: true,
        teamSwitchAvailable: false, deploymentNetworkAccessible: true,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    },
  )
  assert.match(requestedUrl, /^\/api\/server\/status\?deploymentCheck=\d+$/)
  assert.equal(cache, 'no-store')
  assert.equal(status.deployed, true)
})
