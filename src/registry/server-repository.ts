import { apiClient } from '../api/client'
import type { RegistryRepository } from './repository'
import type { SourceBundle } from './source-adapter'
import type { SkillManifest, SkillReviewStatus, SkillSummary, SkillVersion } from './types'

export class ServerRegistryRepository implements RegistryRepository {
  listSkills() {
    return apiClient.request<SkillSummary[]>('/skills')
  }

  getSkill(skillId: string) {
    return apiClient.request<SkillSummary>(`/skills/${encodeURIComponent(skillId)}`)
  }

  listVersions(skillId: string) {
    return apiClient.request<SkillVersion[]>(`/skills/${encodeURIComponent(skillId)}/versions`)
  }

  async getVersion(versionId: string): Promise<SkillVersion> {
    const separator = versionId.lastIndexOf('@')
    if (separator <= 0) throw new Error('Skill 版本 ID 无效。')
    const skillId = versionId.slice(0, separator)
    const versions = await this.listVersions(skillId)
    const version = versions.find((item) => item.id === versionId)
    if (!version) throw new Error(`未找到 Skill 版本：${versionId}`)
    return version
  }

  async getPublishedManifest(skillId: string): Promise<SkillManifest> {
    const skill = await this.getSkill(skillId)
    if (skill.registryStatus !== 'published' || !skill.currentPublishedVersionId) throw new Error('这个 Skill 尚未发布或已卸载。')
    const version = skill.versions.find((item) => item.id === skill.currentPublishedVersionId)
    if (!version) throw new Error('当前发布版本不存在。')
    return version.manifest
  }

  async create(manifest: SkillManifest, source?: SourceBundle) {
    return apiClient.request<SkillSummary>('/skills', { method: 'POST', body: JSON.stringify({ manifest, source }) })
  }

  async review(skillId: string, versionId: string, decision: Extract<SkillReviewStatus, 'approved' | 'changes_requested'>, note: string) {
    return apiClient.request<SkillSummary>(`/skills/${encodeURIComponent(skillId)}/versions/${encodeURIComponent(versionId)}/review`, { method: 'POST', body: JSON.stringify({ decision, note }) })
  }

  async rename(skillId: string, displayName: string) {
    return apiClient.request<SkillSummary>(`/skills/${encodeURIComponent(skillId)}`, { method: 'PATCH', body: JSON.stringify({ displayName }) })
  }

  async publish(skillId: string, versionId: string) {
    return apiClient.request<SkillSummary>(`/skills/${encodeURIComponent(skillId)}/publish`, { method: 'POST', body: JSON.stringify({ versionId }) })
  }

  async disable(skillId: string) {
    return apiClient.request<SkillSummary>(`/skills/${encodeURIComponent(skillId)}/disable`, { method: 'POST', body: '{}' })
  }

  async enable(skillId: string) {
    return apiClient.request<SkillSummary>(`/skills/${encodeURIComponent(skillId)}/enable`, { method: 'POST', body: '{}' })
  }

  async remove(skillId: string, confirmation: string) {
    return apiClient.request<{ id: string; deleted: boolean }>(`/skills/${encodeURIComponent(skillId)}`, { method: 'DELETE', body: JSON.stringify({ confirmation }) })
  }
}

export const serverRegistry = new ServerRegistryRepository()
