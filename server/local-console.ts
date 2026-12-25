import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { HttpError } from './http.ts'

export const LOCAL_CONSOLE_HEADER = 'x-atelier-console-key'

export function createLocalConsoleKey() {
  return randomBytes(32).toString('base64url')
}

/** 独立证明操作者能看到服务器终端；TCP 回环来源和管理员 Cookie 都不能代替。 */
export function assertLocalConsoleAuthorization(request: IncomingMessage, consoleKey: string) {
  const supplied = request.headers[LOCAL_CONSOLE_HEADER]
  const expected = Buffer.from(consoleKey)
  const actual = Buffer.from(typeof supplied === 'string' ? supplied : '')
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new HttpError(403, '需要有效的本机控制台授权码。请从启动工作台的终端复制；远程代理会话不能代替该授权。')
  }
}
