import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { HttpError } from './http.ts'

export interface NetworkAddress {
  address: string
  family: number
}

export interface NetworkSafetyOptions {
  allowPrivateNetwork?: boolean
  lookup?: (hostname: string) => Promise<readonly NetworkAddress[]>
}

const defaultLookup = async (hostname: string) => lookup(hostname, { all: true, verbatim: true })

function ipv4Bytes(address: string) {
  const parts = address.split('.').map(Number)
  return parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) ? parts : null
}

function blockedIpv4(address: string) {
  const bytes = ipv4Bytes(address)
  if (!bytes) return false
  const [a, b] = bytes
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && (bytes[2] === 0 || bytes[2] === 2))
    || (a === 198 && (b === 18 || b === 19 || (b === 51 && bytes[2] === 100)))
    || (a === 203 && b === 0 && bytes[2] === 113)
}

function expandedIpv6(address: string) {
  const value = address.toLowerCase().split('%')[0]
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value)
  if (mapped) return { mapped: mapped[1], groups: [] as number[] }
  const halves = value.split('::')
  if (halves.length > 2) return { groups: [] as number[] }
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves[1] ? halves[1].split(':') : []
  const groups = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return { groups: [] as number[] }
  return { groups: groups.map((group) => Number.parseInt(group, 16)) }
}

export function isPrivateNetworkAddress(address: string) {
  if (isIP(address) === 4) return blockedIpv4(address)
  if (isIP(address) !== 6) return true
  const expanded = expandedIpv6(address)
  if (expanded.mapped) return blockedIpv4(expanded.mapped)
  const groups = expanded.groups
  if (groups.length !== 8) return true
  if (groups.every((group) => group === 0)) return true
  if (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) return true
  if (groups.slice(0, 5).every((group) => group === 0) && (groups[5] === 0 || groups[5] === 0xffff)) {
    return blockedIpv4(`${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`)
  }
  return (groups[0] & 0xfe00) === 0xfc00 || (groups[0] & 0xffc0) === 0xfe80 || (groups[0] & 0xff00) === 0xff00
}

export function parseProviderUrl(value: string, label: string, options: NetworkSafetyOptions = {}) {
  let url: URL
  try { url = new URL(value) } catch { throw new HttpError(400, `${label}无效。`) }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new HttpError(400, `${label}仅支持不带内嵌凭据的 HTTP／HTTPS 地址。`)
  const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (!hostname) throw new HttpError(400, `${label}缺少主机名。`)
  if (!options.allowPrivateNetwork) {
    if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
      throw new HttpError(400, `${label}不能指向本机或内部网络。`)
    }
    if (isIP(hostname) && isPrivateNetworkAddress(hostname)) throw new HttpError(400, `${label}不能指向本机、内网、保留或组播地址。`)
  }
  return url
}

export interface ResolvedProviderTarget {
  url: URL
  address: NetworkAddress
}

export async function resolveProviderTarget(value: string, label: string, options: NetworkSafetyOptions = {}): Promise<ResolvedProviderTarget> {
  const url = parseProviderUrl(value, label, options)
  const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  const family = isIP(hostname)
  if (family) return { url, address: { address: hostname, family } }
  let addresses: readonly NetworkAddress[]
  try { addresses = await (options.lookup ?? defaultLookup)(hostname) } catch {
    throw new HttpError(400, `${label}的主机名无法解析。`)
  }
  if (!addresses.length || (!options.allowPrivateNetwork && addresses.some((item) => isPrivateNetworkAddress(item.address)))) {
    throw new HttpError(400, `${label}解析到了本机、内网、保留或无效地址。`)
  }
  return { url, address: addresses[0] }
}

export async function assertPublicProviderUrl(value: string, label: string, options: NetworkSafetyOptions = {}) {
  return (await resolveProviderTarget(value, label, options)).url
}
