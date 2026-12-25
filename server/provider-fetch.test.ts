import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { Agent } from 'undici'
import { safeProviderFetch } from './provider-fetch.ts'

const publicAddress = { address: '93.184.216.34', family: 4 }

test('连接固定首次校验的公网地址，后续 DNS 改成私网也不能重绑定', async () => {
  let lookups = 0
  let pinned = ''
  const response = await safeProviderFetch('https://provider.example.com/v1/models', {}, {
    label: '测试 Provider',
    lookup: async () => {
      lookups += 1
      return lookups === 1 ? [publicAddress] : [{ address: '127.0.0.1', family: 4 }]
    },
    dispatcherFactory: (address) => {
      pinned = address.address
      return new Agent()
    },
    fetcher: async () => new Response('ok'),
  })
  assert.equal(await response.text(), 'ok')
  assert.equal(lookups, 1, '实际连接不能再次执行不受控 DNS 解析')
  assert.equal(pinned, publicAddress.address)
})

test('重定向目标重新校验，私网目标和内嵌凭据不会收到原密钥', async () => {
  let calls = 0
  await assert.rejects(() => safeProviderFetch('https://provider.example.com/start', {
    headers: { Authorization: 'Bearer server-only-secret' },
  }, {
    label: '重定向测试', lookup: async () => [publicAddress], dispatcherFactory: () => new Agent(),
    fetcher: async () => {
      calls += 1
      return new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1:8080/steal' } })
    },
  }), /本机|内网/)
  assert.equal(calls, 1)
})

test('Provider 响应执行硬字节上限，超限读取失败而不是无限占用内存', async () => {
  const response = await safeProviderFetch('https://provider.example.com/large', {}, {
    label: '大响应测试', maxBytes: 16, lookup: async () => [publicAddress], dispatcherFactory: () => new Agent(),
    fetcher: async () => new Response(Uint8Array.from({ length: 64 }, () => 65)),
  })
  await assert.rejects(() => response.text(), /响应超过 16 字节上限/)
})


test('真实 Undici 连接通过固定 lookup 到达已校验地址并保留原 Host', async (t) => {
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/plain')
    response.end(`host=${request.headers.host}`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())))
  const port = (server.address() as AddressInfo).port
  let lookups = 0
  const response = await safeProviderFetch(`http://provider.test:${port}/health`, {}, {
    label: '真实固定 DNS 测试', allowPrivateNetwork: true, fetcher: fetch,
    lookup: async () => {
      lookups += 1
      return [{ address: '127.0.0.1', family: 4 }]
    },
  })
  assert.equal(await response.text(), `host=provider.test:${port}`)
  assert.equal(lookups, 1)
})
