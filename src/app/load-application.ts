import type { RuntimeConfig } from './runtime-config.ts'

export interface ApplicationStartupRetry {
  attempts?: number
  intervalMs?: number
  sleep?: (milliseconds: number) => Promise<void>
}

export async function loadConfirmedApplication<T>(
  initialize: () => Promise<RuntimeConfig>,
  loadApplication: () => Promise<T>,
  retry: ApplicationStartupRetry = {},
): Promise<T> {
  const attempts = retry.attempts ?? 1
  const intervalMs = retry.intervalMs ?? 500
  const sleep = retry.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)))
  let applicationError: unknown
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const runtime = await initialize()
    if (runtime.mode === 'demo' || runtime.mode === 'team') {
      try {
        return await loadApplication()
      } catch (reason) {
        // 服务刚恢复时，配置接口可能已可用，但动态业务模块仍未可读取。
        applicationError = reason
      }
    }
    if (attempt < attempts) await sleep(intervalMs)
  }
  if (applicationError) throw applicationError
  throw new Error('无法确认工作台运行模式，业务应用已停止启动。')
}
