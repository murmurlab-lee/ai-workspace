import assert from 'node:assert/strict'
import type { IncomingMessage } from 'node:http'
import test from 'node:test'
import { loadAppConfig } from './config.ts'
import { redactSensitiveText } from './log.ts'
import { RateLimitError, RequestRateLimiter } from './rate-limit.ts'
import { sanitizedWorkerEnvironment } from './workers/process-environment.ts'

function request(method = 'GET', address = '127.0.0.1') {
  return { method, socket: { remoteAddress: address }, headers: { 'x-forwarded-for': '203.0.113.99' } } as unknown as IncomingMessage
}

test('S5 子进程环境使用白名单，任意业务变量与凭据均不下发', () => {
  const environment = sanitizedWorkerEnvironment({
    PATH: 'safe-path', SystemRoot: 'system-root', ATELIER_CJK_FONT: 'font-path',
    ATELIER_WORKER_TOKEN: 'worker-secret', KIMI_API_KEY: 'provider-secret',
    UNRELATED_BUSINESS_VALUE: 'must-not-leak', TEAM_PASSWORD: 'password',
  }, { GUIZANG_FONT_CACHE: 'font-cache' })
  assert.equal(environment.PATH, 'safe-path')
  assert.equal(environment.SystemRoot, 'system-root')
  assert.equal(environment.ATELIER_CJK_FONT, 'font-path')
  assert.equal(environment.GUIZANG_FONT_CACHE, 'font-cache')
  assert.equal(environment.PYTHONUTF8, '1')
  for (const key of ['ATELIER_WORKER_TOKEN', 'KIMI_API_KEY', 'UNRELATED_BUSINESS_VALUE', 'TEAM_PASSWORD']) {
    assert.equal(key in environment, false)
  }
})

test('S5 日志与 Worker 错误会遮蔽 Bearer、环境密钥和键值凭据', () => {
  const output = redactSensitiveText(
    'Bearer bearer-secret https://user:url-secret@example.com api_key=key-secret token=token-secret sk-abcdefghijklmnop',
    ['environment-secret', 'bearer-secret'],
  )
  assert.doesNotMatch(output, /bearer-secret|url-secret|key-secret|token-secret|abcdefghijklmnop/)
  assert.match(redactSensitiveText('Provider 返回 environment-secret', ['environment-secret']), /\[REDACTED\]/)
  assert.equal(redactSensitiveText('普通执行错误'), '普通执行错误')
})

test('S5 固定窗口限流按连接地址隔离，忽略伪造代理头并在窗口后恢复', () => {
  let now = 1_000
  const config = loadAppConfig({ ATELIER_API_RATE_LIMIT: '2', ATELIER_API_WRITE_RATE_LIMIT: '10' })
  const limiter = new RequestRateLimiter(config, () => now)
  limiter.check(request(), '/api/jobs')
  limiter.check(request(), '/api/jobs')
  assert.throws(() => limiter.check(request(), '/api/jobs'), (reason: unknown) => reason instanceof RateLimitError && reason.retryAfterSeconds > 0)
  limiter.check(request('GET', '127.0.0.2'), '/api/jobs')
  now += 60_001
  limiter.check(request(), '/api/jobs')
})

test('S5 限流桶达到容量后会在新请求前清理过期桶', () => {
  let now = 1_000
  const config = loadAppConfig({ ATELIER_API_RATE_LIMIT: '1000' })
  const limiter = new RequestRateLimiter(config, () => now)
  for (let index = 0; index < 10_000; index += 1) {
    limiter.check(request('GET', `192.0.2.${index}`), '/api/jobs')
  }
  now += 60_001
  assert.doesNotThrow(() => limiter.check(request('GET', '198.51.100.1'), '/api/jobs'))
})

test('S5 限流桶全部活跃时淘汰最旧桶，容量不无限增长', () => {
  const config = loadAppConfig({ ATELIER_API_RATE_LIMIT: '1000' })
  const limiter = new RequestRateLimiter(config, () => 1_000)
  for (let index = 0; index < 10_000; index += 1) {
    limiter.check(request('GET', `192.0.2.${index}`), '/api/jobs')
  }
  assert.doesNotThrow(() => limiter.check(request('GET', '198.51.100.1'), '/api/jobs'))
  const buckets = Reflect.get(limiter, 'buckets') as Map<string, unknown>
  assert.equal(buckets.size, 10_000)
  assert.equal(buckets.has('api:192.0.2.0'), false)
  assert.doesNotThrow(() => limiter.check(request('GET', '192.0.2.0'), '/api/jobs'))
  assert.equal(buckets.size, 10_000)
  assert.equal(buckets.has('api:192.0.2.1'), false)
})

test('S5 写入与 GitHub 导入有独立上限', () => {
  const writeConfig = loadAppConfig({ ATELIER_API_RATE_LIMIT: '100', ATELIER_API_WRITE_RATE_LIMIT: '1' })
  const writeLimiter = new RequestRateLimiter(writeConfig, () => 1_000)
  writeLimiter.check(request('POST'), '/api/projects')
  assert.throws(() => writeLimiter.check(request('POST'), '/api/projects'), /写入请求过于频繁/)

  const sourceConfig = loadAppConfig({ ATELIER_API_RATE_LIMIT: '100', ATELIER_API_WRITE_RATE_LIMIT: '100', ATELIER_SOURCE_IMPORT_RATE_LIMIT: '1' })
  const sourceLimiter = new RequestRateLimiter(sourceConfig, () => 1_000)
  sourceLimiter.check(request('POST'), '/api/skills/import-github')
  assert.throws(() => sourceLimiter.check(request('POST'), '/api/skills/import-github'), /GitHub 导入次数已达上限/)
})
