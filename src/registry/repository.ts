import type { SkillManifest, SkillSummary, SkillVersion } from './types'

export interface RegistryRepository {
  listSkills(): Promise<SkillSummary[]>
  getSkill(skillId: string): Promise<SkillSummary>
  listVersions(skillId: string): Promise<SkillVersion[]>
  getVersion(versionId: string): Promise<SkillVersion>
  getPublishedManifest(skillId: string): Promise<SkillManifest>
}
