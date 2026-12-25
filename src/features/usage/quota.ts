import type { Member } from '../members/types'
import type { TeamQuotaSettings } from './types'

export const DEFAULT_TOKENS_PER_POINT = 10_000

export function allocatedQuota(members: Member[]) {
  return members.reduce((sum, member) => sum + member.limit, 0)
}

function positiveInteger(value: number, label: string) {
  if (!Number.isInteger(value) || value < 1) throw new Error(`${label}必须是大于 0 的整数。`)
  return value
}

export function validateTeamQuotaSettings(settings: TeamQuotaSettings, members: Member[]) {
  const totalLimit = positiveInteger(settings.totalLimit, '团队总额度')
  const tokensPerPoint = positiveInteger(settings.tokensPerPoint, 'Token 参考换算')
  const allocated = allocatedQuota(members)
  if (totalLimit < allocated) throw new Error(`团队总额度不能低于成员已分配的 ${allocated} AI 点，请先调整成员额度。`)
  return { totalLimit, tokensPerPoint }
}

export function validateMemberQuotaLimit(memberId: string, limit: number, members: Member[], totalLimit: number) {
  const nextLimit = positiveInteger(limit, '成员额度')
  const member = members.find((item) => item.id === memberId)
  if (!member) throw new Error('没有找到这个成员。')
  if (nextLimit < member.used) throw new Error(`${member.name} 已使用 ${member.used} AI 点，新额度不能低于已用量。`)
  const allocated = allocatedQuota(members) - member.limit + nextLimit
  if (allocated > totalLimit) throw new Error(`成员额度合计将达到 ${allocated} 点，超过团队总额度 ${totalLimit} 点。`)
  return nextLimit
}

export function formatTokenEstimate(points: number, tokensPerPoint: number) {
  const tokens = points * tokensPerPoint
  if (tokens >= 100_000_000) return `${(tokens / 100_000_000).toFixed(tokens % 100_000_000 === 0 ? 0 : 1)} 亿 tokens`
  if (tokens >= 10_000) return `${(tokens / 10_000).toFixed(tokens % 10_000 === 0 ? 0 : 1)} 万 tokens`
  return `${tokens.toLocaleString('zh-CN')} tokens`
}
