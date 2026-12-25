import { parseRuntimeConfig } from './runtime-config.ts'

export interface DeploymentLocation {
  protocol: string
  hostname: string
}

export interface DeploymentStatus {
  deployed: boolean
  title: string
  description: string
}

export function isLoopbackHostname(hostname: string) {
  const normalized = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  return normalized === 'localhost' || normalized === '::1' || /^127(?:\.\d{1,3}){3}$/.test(normalized)
}

export function evaluateDeploymentStatus(
  location: DeploymentLocation,
  deploymentNetworkAccessible: boolean,
): DeploymentStatus {
  if (isLoopbackHostname(location.hostname)) {
    return {
      deployed: false,
      title: '当前仍为本机访问',
      description: 'localhost 和回环地址只用于本机测试。请完成部署后，在成员实际使用的团队地址打开本页再检测。',
    }
  }
  if (location.protocol === 'https:') {
    return {
      deployed: true,
      title: '团队部署检测通过',
      description: '当前已通过非本机 HTTPS 地址访问，可作为团队入口。反向代理后的工作台服务可以继续监听回环地址。',
    }
  }
  if (location.protocol === 'http:' && deploymentNetworkAccessible) {
    return {
      deployed: true,
      title: '团队部署检测通过',
      description: '当前已通过非本机地址访问，且服务端已开放网络监听，可用于受信任的局域网或内部网络。',
    }
  }
  return {
    deployed: false,
    title: '尚未满足团队访问条件',
    description: '当前不是本机地址，但服务端仍只监听回环地址。局域网 HTTP 部署需将 ATELIER_HOST 设置为 0.0.0.0 并重启。',
  }
}

export async function detectDeploymentStatus(
  location: DeploymentLocation,
  fetcher: typeof fetch = fetch,
): Promise<DeploymentStatus> {
  const response = await fetcher(`/api/server/status?deploymentCheck=${Date.now()}`, {
    credentials: 'include',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) throw new Error(`部署检测失败：HTTP ${response.status}`)
  const runtime = parseRuntimeConfig(await response.json())
  return evaluateDeploymentStatus(location, runtime.deploymentNetworkAccessible)
}
