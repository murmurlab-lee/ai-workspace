export type RuntimeMode = 'demo' | 'team' | 'unknown'
export type RuntimeStorageDriver = 'local'

export interface RuntimeConfig {
  mode: RuntimeMode
  storageDriver: RuntimeStorageDriver
  storageConfigured: boolean
  teamSwitchAvailable: boolean
  deploymentNetworkAccessible: boolean
}

let current: RuntimeConfig = { mode: 'unknown', storageDriver: 'local', storageConfigured: false, teamSwitchAvailable: false, deploymentNetworkAccessible: false }

export function parseRuntimeConfig(value: unknown): RuntimeConfig {
  if (!value || typeof value !== 'object') throw new Error('服务端运行配置格式无效。')
  const input = value as Record<string, unknown>
  if (!['demo', 'team'].includes(String(input.mode))) throw new Error('服务端运行模式无效。')
  if (input.storageDriver !== 'local') throw new Error('服务端存储模式无效。')
  return {
    mode: input.mode as RuntimeMode,
    storageDriver: input.storageDriver as RuntimeStorageDriver,
    storageConfigured: input.storageConfigured === true,
    teamSwitchAvailable: input.teamSwitchAvailable === true,
    deploymentNetworkAccessible: input.deploymentNetworkAccessible === true,
  }
}

export async function initializeRuntimeConfig(fetcher: typeof fetch = fetch) {
  try {
    const response = await fetcher('/api/server/status', {
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) throw new Error(`运行配置请求失败：HTTP ${response.status}`)
    current = parseRuntimeConfig(await response.json())
  } catch {
    // 保留最后一次已确认的模式；unknown 与 team 都不允许浏览器回退。
  }
  return current
}

export function getRuntimeConfig() {
  return current
}

export function canUseBrowserQueue() {
  return current.mode === 'demo'
}
