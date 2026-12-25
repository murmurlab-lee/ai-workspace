import type { IncomingMessage } from 'node:http'
import type { AppConfig } from './config.ts'
import { HttpError } from './http.ts'

interface Bucket {
  count: number
  resetAt: number
}

const MAX_BUCKETS = 10_000

export class RateLimitError extends HttpError {
  readonly retryAfterSeconds: number

  constructor(retryAfterSeconds: number, message = '请求过于频繁，请稍后再试。') {
    super(429, message)
    this.name = 'RateLimitError'
    this.retryAfterSeconds = retryAfterSeconds
  }
}

export class RequestRateLimiter {
  private readonly buckets = new Map<string, Bucket>()
  private readonly now: () => number
  private readonly config: AppConfig

  constructor(config: AppConfig, now: () => number = Date.now) {
    this.config = config
    this.now = now
  }

  private consume(key: string, limit: number, windowMs: number, message: string) {
    const now = this.now()
    const current = this.buckets.get(key)
    if (!current && this.buckets.size >= MAX_BUCKETS) {
      for (const [candidate, bucket] of this.buckets) {
        if (bucket.resetAt <= now) this.buckets.delete(candidate)
      }
      while (this.buckets.size >= MAX_BUCKETS) {
        const oldest = this.buckets.keys().next()
        if (oldest.done) break
        this.buckets.delete(oldest.value)
      }
    }
    if (!current || current.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + windowMs })
      return
    }
    if (current.count >= limit) {
      throw new RateLimitError(Math.max(1, Math.ceil((current.resetAt - now) / 1000)), message)
    }
    current.count += 1
  }

  check(request: IncomingMessage, pathname: string) {
    // 不直接信任 X-Forwarded-For，避免客户端伪造地址绕过限制。
    const address = request.socket.remoteAddress ?? 'unknown'
    this.consume(`api:${address}`, this.config.apiRateLimitPerMinute, 60_000, 'API 请求过于频繁，请稍后再试。')
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method ?? '')) {
      this.consume(`write:${address}`, this.config.apiWriteRateLimitPerMinute, 60_000, '写入请求过于频繁，请稍后再试。')
    }
    if (pathname === '/api/skills/import-github') {
      this.consume(`source:${address}`, this.config.sourceImportRateLimitPerHour, 60 * 60 * 1000, 'GitHub 导入次数已达上限，请稍后重试或上传源码。')
    }
  }
}
