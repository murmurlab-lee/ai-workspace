const PENDING_STORAGE_DIRECTORY_KEY = 'atelier.pending-storage-directory'

type PendingStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function browserPendingStorage(): PendingStorage | null {
  try { return (globalThis as { sessionStorage?: PendingStorage }).sessionStorage ?? null } catch { return null }
}

export function readPendingStorageDirectory(storage: PendingStorage | null = browserPendingStorage()) {
  try { return storage?.getItem(PENDING_STORAGE_DIRECTORY_KEY) || null } catch { return null }
}

export function writePendingStorageDirectory(targetPath: string, storage: PendingStorage | null = browserPendingStorage()) {
  try { storage?.setItem(PENDING_STORAGE_DIRECTORY_KEY, targetPath) } catch { /* 无会话存储时仍可在当前页面等待重启。 */ }
}

export function clearPendingStorageDirectory(storage: PendingStorage | null = browserPendingStorage()) {
  try { storage?.removeItem(PENDING_STORAGE_DIRECTORY_KEY) } catch { /* 清理失败不影响存储配置本身。 */ }
}

export interface StorageWaitOptions {
  fetcher?: typeof fetch
  timeoutMs?: number
  intervalMs?: number
  sleep?: (milliseconds: number) => Promise<void>
  reload: () => void
}

export async function waitForStorageDirectory(targetPath: string, options: StorageWaitOptions) {
  const fetcher = options.fetcher ?? fetch
  const timeoutMs = options.timeoutMs ?? 60_000
  const intervalMs = options.intervalMs ?? 500
  const sleep = options.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)))
  const deadline = Date.now() + timeoutMs
  while (Date.now() <= deadline) {
    try {
      const response = await fetcher('/api/storage/settings', {
        credentials: 'include', headers: { Accept: 'application/json' }, cache: 'no-store',
      })
      if (response.ok) {
        const settings = await response.json() as { storagePath?: unknown }
        if (settings.storagePath === targetPath) {
          options.reload()
          return
        }
      }
    } catch {
      // 配置重启期间连接失败是正常状态，继续等待新服务。
    }
    if (Date.now() >= deadline) break
    await sleep(intervalMs)
  }
  throw new Error('等待存储配置重启超时。请查看终端日志；若启动失败，启动器会尝试恢复原配置。')
}
