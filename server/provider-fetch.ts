import { Agent, fetch as undiciFetch } from 'undici'
import { HttpError } from './http.ts'
import { redactSensitiveText, sensitiveEnvironmentValues } from './log.ts'
import { resolveProviderTarget, type NetworkAddress, type NetworkSafetyOptions } from './network-safety.ts'

export const DEFAULT_PROVIDER_RESPONSE_BYTES = 10 * 1024 * 1024
export const PROVIDER_IMAGE_RESPONSE_BYTES = 50 * 1024 * 1024

export interface SafeProviderFetchOptions extends NetworkSafetyOptions {
  label: string
  maxBytes?: number
  maxRedirects?: number
  secrets?: readonly string[]
  fetcher?: typeof fetch
  /** 测试可记录连接级固定地址；生产始终创建 Undici Agent。 */
  dispatcherFactory?: (address: NetworkAddress) => Agent
}

function pinnedDispatcher(address: NetworkAddress) {
  return new Agent({
    connect: {
      lookup: (_hostname, options, callback) => {
        if (typeof options === 'object' && options.all) {
          const allCallback = callback as unknown as (error: Error | null, addresses: NetworkAddress[]) => void
          allCallback(null, [address])
          return
        }
        callback(null, address.address, address.family)
      },
    },
  })
}

function redirectLocation(response: Response) {
  if (![301, 302, 303, 307, 308].includes(response.status)) return null
  return response.headers.get('location')
}

async function cancelResponse(response: Response) {
  try { await response.body?.cancel() } catch { /* 已失败的响应体无需继续传播。 */ }
}

function limitedResponse(response: Response, maxBytes: number, label: string, settle: () => Promise<void>) {
  const declared = Number(response.headers.get('content-length') ?? 0)
  if (Number.isFinite(declared) && declared > maxBytes) {
    void cancelResponse(response).finally(settle)
    throw new HttpError(413, `${label}响应超过 ${maxBytes} 字节上限。`)
  }
  if (!response.body) {
    void settle()
    return response
  }
  const reader = response.body.getReader()
  let received = 0
  let settled = false
  const finish = async () => {
    if (settled) return
    settled = true
    await settle()
  }
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          await finish()
          controller.close()
          return
        }
        received += value.byteLength
        if (received > maxBytes) {
          await reader.cancel('Provider response too large').catch(() => undefined)
          await finish()
          controller.error(new HttpError(413, `${label}响应超过 ${maxBytes} 字节上限。`))
          return
        }
        controller.enqueue(value)
      } catch (reason) {
        await finish()
        controller.error(reason)
      }
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => undefined)
      await finish()
    },
  })
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
}

/**
 * 所有 Provider 外联的统一入口：校验并固定 DNS、逐跳复核重定向、限制响应体并脱敏错误。
 * 自定义 fetcher 仅用于测试；生产默认使用支持连接级 lookup 的 Undici。
 */
export async function safeProviderFetch(value: string | URL, init: RequestInit = {}, options: SafeProviderFetchOptions) {
  const fetcher = options.fetcher ?? (undiciFetch as unknown as typeof fetch)
  const makeDispatcher = options.dispatcherFactory ?? pinnedDispatcher
  const maxBytes = options.maxBytes ?? DEFAULT_PROVIDER_RESPONSE_BYTES
  const maxRedirects = options.maxRedirects ?? 3
  const secrets = [...options.secrets ?? [], ...sensitiveEnvironmentValues()]
  let current = String(value)
  let method = init.method
  let body = init.body
  let headers: RequestInit['headers'] = init.headers

  for (let redirects = 0; redirects <= maxRedirects; redirects += 1) {
    let dispatcher: Agent | undefined
    try {
      const target = await resolveProviderTarget(current, options.label, options)
      dispatcher = makeDispatcher(target.address)
      const response = await fetcher(target.url, {
        ...init, method, body, headers, redirect: 'manual',
        dispatcher,
      } as unknown as RequestInit)
      const location = redirectLocation(response)
      if (!location) return limitedResponse(response, maxBytes, options.label, () => dispatcher!.close().catch(() => undefined))
      await cancelResponse(response)
      await dispatcher.close().catch(() => undefined)
      dispatcher = undefined
      if (redirects >= maxRedirects) throw new HttpError(400, `${options.label}重定向次数过多。`)
      const next = new URL(location, target.url)
      if (next.origin !== target.url.origin) {
        const redirectHeaders = new Headers(headers)
        redirectHeaders.delete('authorization')
        redirectHeaders.delete('cookie')
        redirectHeaders.delete('proxy-authorization')
        headers = redirectHeaders
      }
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && method?.toUpperCase() === 'POST')) {
        method = 'GET'
        body = undefined
        const redirectHeaders = new Headers(headers)
        redirectHeaders.delete('content-type')
        redirectHeaders.delete('content-length')
        headers = redirectHeaders
      }
      current = next.href
    } catch (reason) {
      if (dispatcher) await dispatcher.close().catch(() => undefined)
      const status = reason instanceof HttpError ? reason.status : 400
      const message = redactSensitiveText(reason instanceof Error ? reason.message : `${options.label}请求失败。`, secrets)
      throw new HttpError(status, message)
    }
  }
  throw new HttpError(400, `${options.label}重定向次数过多。`)
}
