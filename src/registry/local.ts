import type { RegistryRepository } from './repository'
import type { SkillManifest, SkillSummary, SkillVersion } from './types'

const manifestModules = import.meta.glob('./manifests/*.json', {
  eager: true,
  import: 'default',
}) as Record<string, SkillManifest>

export const localManifests = Object.values(manifestModules)

const toVersion = (manifest: SkillManifest): SkillVersion => ({
  id: `${manifest.name}@${manifest.version}`,
  skillId: manifest.name,
  version: manifest.version,
  status: manifest.status,
  publishedAt: '2026-11-03T00:00:00.000Z',
  manifest,
  reviewStatus: manifest.status === 'published' ? 'approved' : 'pending',
  reviewedAt: manifest.status === 'published' ? '2026-11-03T00:00:00.000Z' : undefined,
})

export const localVersions = localManifests.map(toVersion)

export const manifestToSummary = (manifest: SkillManifest): SkillSummary => {
  const latestVersion = toVersion(manifest)
  return {
    id: manifest.name,
    name: manifest.name,
    displayName: manifest.display_name,
    shortName: manifest.short_name,
    category: manifest.category,
    description: manifest.description,
    icon: manifest.icon,
    latestVersion,
    versions: [latestVersion],
    registryStatus: manifest.status,
    currentPublishedVersionId: manifest.status === 'published' ? latestVersion.id : null,
    manifestStatus: 'valid',
    adapterStatus: manifest.extensions?.execution?.adapter ? 'ready' : 'missing',
    testStatus: manifest.adaptation?.status === 'tested' ? 'passed' : 'untested',
    source: manifest.source,
    createdAt: latestVersion.publishedAt ?? '2026-11-03T00:00:00.000Z',
    updatedAt: latestVersion.publishedAt ?? '2026-11-03T00:00:00.000Z',
  }
}

const summaries: SkillSummary[] = localManifests.map(manifestToSummary).filter((skill) => skill.latestVersion.status === 'published')

const findVersion = (versionId: string) => {
  const version = localVersions.find((item) => item.id === versionId)
  if (!version) throw new Error(`未找到 Skill 版本：${versionId}`)
  return version
}

export class LocalRegistryRepository implements RegistryRepository {
  async listSkills(): Promise<SkillSummary[]> {
    return summaries
  }

  async getSkill(skillId: string): Promise<SkillSummary> {
    const skill = summaries.find((item) => item.id === skillId)
    if (!skill) throw new Error(`未找到 Skill：${skillId}`)
    return skill
  }

  async listVersions(skillId: string): Promise<SkillVersion[]> {
    return (await this.getSkill(skillId)).versions
  }

  async getVersion(versionId: string): Promise<SkillVersion> {
    return findVersion(versionId)
  }

  async getPublishedManifest(skillId: string): Promise<SkillManifest> {
    return (await this.getSkill(skillId)).latestVersion.manifest
  }
}

export const localRegistry = new LocalRegistryRepository()

export function getLocalManifest(skillId: string): SkillManifest {
  const manifest = localManifests.find((item) => item.name === skillId)
  if (!manifest) throw new Error(`本地 manifest 不存在：${skillId}`)
  return manifest
}
