import type { IncomingMessage, ServerResponse } from 'node:http'

export type Next = (error?: unknown) => void

export class HttpError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
  }
}

export function sendJson(response: ServerResponse, status: number, value: unknown) {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.end(JSON.stringify(value))
}

export async function readJson<T>(request: IncomingMessage, maxBytes = 200_000): Promise<T> {
  let body = ''
  for await (const chunk of request) {
    body += String(chunk)
    if (body.length > maxBytes) throw new HttpError(413, '请求内容过大。')
  }
  if (!body) return {} as T
  try {
    const value = JSON.parse(body) as unknown
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('请求必须是 JSON 对象。')
    return value as T
  } catch (reason) {
    throw new HttpError(400, reason instanceof Error ? reason.message : 'JSON 请求格式无效。')
  }
}

export function requestPath(request: IncomingMessage) {
  return (request.url ?? '').split('?')[0]
}

export function checkSameOrigin(request: IncomingMessage) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method ?? '')) return
  const origin = request.headers.origin
  if (!origin) return
  try {
    if (new URL(origin).host !== request.headers.host) throw new Error()
  } catch {
    throw new HttpError(403, '拒绝跨站写入请求。')
  }
}
