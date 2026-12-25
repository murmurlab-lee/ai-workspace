const STARTUP_RETRY_KEY = 'atelier:startup-retry:v1'

export interface StartupRetryStorage {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

export function clearStartupRetry(storage: StartupRetryStorage) {
  try { storage.removeItem(STARTUP_RETRY_KEY) } catch { /* 存储不可用时仍允许正常启动。 */ }
}

export async function retryStartup(options: {
  storage: StartupRetryStorage
  maxAttempts?: number
  intervalMs?: number
  sleep?: (milliseconds: number) => Promise<void>
  beforeReload?: () => Promise<boolean>
  reload: () => void
}) {
  const storage = options.storage
  const maxAttempts = options.maxAttempts ?? 30
  const intervalMs = options.intervalMs ?? 500
  const sleep = options.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)))
  try {
    const stored = Number(storage.getItem(STARTUP_RETRY_KEY))
    const attempts = Number.isSafeInteger(stored) && stored >= 0 ? stored : 0
    if (attempts >= maxAttempts) return false
    storage.setItem(STARTUP_RETRY_KEY, String(attempts + 1))
  } catch {
    return false
  }
  await sleep(intervalMs)
  try {
    // 服务未恢复时刷新会进入浏览器 chrome-error 页面，失去后续自动恢复能力。
    if (options.beforeReload && !await options.beforeReload()) return false
  } catch {
    return false
  }
  options.reload()
  return true
}
