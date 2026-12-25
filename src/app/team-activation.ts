async function responseError(response: Response) {
  try {
    const value = await response.json() as { error?: unknown }
    if (typeof value.error === 'string' && value.error) return value.error
  } catch {
    // 重启窗口中的非 JSON 响应统一使用下面的 HTTP 状态说明。
  }
  return `Team 启动请求失败：HTTP ${response.status}`
}

export async function activateTeamWorkspace(fetcher: typeof fetch = fetch) {
  const response = await fetcher('/api/server/activate-team', {
    method: 'POST',
    credentials: 'include',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: '{}',
  })
  if (!response.ok) throw new Error(await responseError(response))
}

export interface TeamWaitOptions {
  fetcher?: typeof fetch
  timeoutMs?: number
  intervalMs?: number
  sleep?: (milliseconds: number) => Promise<void>
  reload: () => void
}

export async function waitForTeamMode(options: TeamWaitOptions) {
  const fetcher = options.fetcher ?? fetch
  const timeoutMs = options.timeoutMs ?? 60_000
  const intervalMs = options.intervalMs ?? 1_000
  const sleep = options.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)))
  const reload = options.reload
  const deadline = Date.now() + timeoutMs
  while (Date.now() <= deadline) {
    try {
      const response = await fetcher('/api/server/status', {
        credentials: 'include',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      })
      if (response.ok) {
        const status = await response.json() as { mode?: unknown }
        if (status.mode === 'team') {
          reload()
          return
        }
      }
    } catch {
      // 进程重启期间连接被拒绝是正常状态，继续等待新服务。
    }
    if (Date.now() >= deadline) break
    await sleep(intervalMs)
  }
  throw new Error('等待 Team 服务重启超时。请查看终端日志；若启动失败，启动器会尝试恢复原 Demo 配置。')
}
