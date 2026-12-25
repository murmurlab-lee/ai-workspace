import assert from 'node:assert/strict'
import test from 'node:test'
import type { SkillProviderContext } from '../../packages/skill-sdk/index.ts'
import { HttpLightingProviderGateway } from './lighting-provider-gateway.ts'

const provider: SkillProviderContext = {
  id: 'api-test', service: '测试 Provider', model: 'vision-test', baseUrl: 'https://provider.test/v1',
  resolveSecret: async () => 'server-only-secret',
}

const network = { lookup: async () => [{ address: '93.184.216.34', family: 4 }] }

const prefill = {
  plan_model: { poly: [[0, 0], [5, 0], [5, 4], [0, 4]], furniture: {}, interior_walls: [] },
  camera: { cx: 2, cy: -2, cz: 1.6, yaw_deg: 0, pitch_deg: 5, f: 1000, v0p: 200 },
  boundary: { closed: true, nodes: [[10, 10], [100, 10], [100, 100]] },
  points: [{ code: 'L1', x: 50, y: 40 }], area_sources: [],
}

test('视觉与夜景 Gateway 使用真实路由和服务端密钥，不发出测试外请求', async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input)
    calls.push({ url, init })
    assert.equal(init?.headers && (init.headers as Record<string, string>).Authorization, 'Bearer server-only-secret')
    if (url.endsWith('/chat/completions')) {
      const body = JSON.parse(String(init?.body)) as { model: string; messages: Array<{ content: unknown[] }> }
      assert.equal(body.model, 'vision-test')
      assert.equal(body.messages[0].content.length, 3)
      return Response.json({ choices: [{ message: { content: JSON.stringify(prefill) } }] })
    }
    if (url.endsWith('/images/edits')) {
      assert.ok(init?.body instanceof FormData)
      assert.equal((init.body as FormData).get('model'), 'vision-test')
      return Response.json({ data: [{ b64_json: Buffer.from([137, 80, 78, 71]).toString('base64') }] })
    }
    assert.fail(`测试不允许请求 ${url}`)
  }
  const gateway = new HttpLightingProviderGateway(fetcher, network)
  const signal = new AbortController().signal
  const visual = await gateway.prefill({
    provider, project: '合成项目', spaceType: '商店', areaM2: 20, cct: 3000, heightM: 3,
    daylight: Uint8Array.from([1]), plan: Uint8Array.from([2]), signal,
  })
  assert.deepEqual(visual.boundary.nodes, prefill.boundary.nodes)
  const night = await gateway.generateNight({ provider, daylight: Uint8Array.from([1]), prompt: '测试提示词', signal })
  assert.deepEqual([...night], [137, 80, 78, 71])
  assert.deepEqual(calls.map((call) => call.url), [
    'https://provider.test/v1/chat/completions',
    'https://provider.test/v1/images/edits',
  ])
})

test('Provider 图像 URL 独立校验且下载不携带 API Key', async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input)
    calls.push({ url, init })
    if (url.endsWith('/images/edits')) return Response.json({ data: [{ url: 'https://cdn.provider.test/result.png' }] })
    if (url === 'https://cdn.provider.test/result.png') return new Response(Uint8Array.from([7, 8, 9]))
    assert.fail(`测试不允许请求 ${url}`)
  }
  const gateway = new HttpLightingProviderGateway(fetcher, network)
  const result = await gateway.generateNight({ provider, daylight: Uint8Array.from([1]), prompt: '测试', signal: new AbortController().signal })
  assert.deepEqual([...result], [7, 8, 9])
  const download = calls.find((call) => call.url.includes('cdn.provider.test'))!
  assert.equal((download.init?.headers as Record<string, string>).Authorization, undefined)
  assert.deepEqual(download.init?.headers, { Accept: 'image/*' })
})

test('私网 Provider 与私网图像地址在发出请求前失败', async () => {
  let called = false
  const gateway = new HttpLightingProviderGateway(async () => { called = true; return new Response() }, network)
  await assert.rejects(() => gateway.generateNight({
    provider: { ...provider, baseUrl: 'http://127.0.0.1:8080/v1' },
    daylight: Uint8Array.from([1]), prompt: '测试', signal: new AbortController().signal,
  }), /本机/)
  assert.equal(called, false)
  const privateImageGateway = new HttpLightingProviderGateway(async () => Response.json({
    data: [{ url: 'http://169.254.169.254/stolen.png' }],
  }), network)
  await assert.rejects(() => privateImageGateway.generateNight({
    provider, daylight: Uint8Array.from([1]), prompt: '测试', signal: new AbortController().signal,
  }), /内网/)
})

test('Provider 空图像响应明确失败，不生成替代成果', async () => {
  const gateway = new HttpLightingProviderGateway(async () => Response.json({ data: [] }), network)
  await assert.rejects(() => gateway.generateNight({
    provider, daylight: Uint8Array.from([1]), prompt: '测试', signal: new AbortController().signal,
  }), /未返回图像/)
})


test('Provider 错误体中的服务端密钥会被脱敏', async () => {
  const gateway = new HttpLightingProviderGateway(async () => new Response(
    '{"message":"invalid server-only-secret","Authorization":"Bearer server-only-secret"}',
    { status: 401 },
  ), network)
  await assert.rejects(() => gateway.generateNight({
    provider, daylight: Uint8Array.from([1]), prompt: '测试', signal: new AbortController().signal,
  }), (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.doesNotMatch(error.message, /server-only-secret/)
    assert.match(error.message, /REDACTED/)
    return true
  })
})
