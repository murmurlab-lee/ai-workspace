import type { SkillManifest, SkillSourceMetadata, SkillStatus } from '../../packages/skill-sdk/index.ts'

export type {
  ArtifactPreview,
  ArtifactType,
  AtlasExtension,
  ConfirmationGate,
  InputFieldSchema,
  InputSchema,
  OutputDefinition,
  SkillAdaptationMetadata,
  SkillIcon,
  SkillManifest,
  SkillSourceMetadata,
  SkillStatus,
  WorkflowStep,
} from '../../packages/skill-sdk/index.ts'

export type SkillReviewStatus = 'pending' | 'approved' | 'changes_requested'

export interface SkillAdaptationCheck {
  id: string
  label: string
  detail: string
  passed: boolean
}

export interface SkillAdaptationReport {
  scope: 'structure'
  status: 'passed' | 'failed'
  generatedAt: string
  sourceFingerprint?: string
  summary: string
  warnings: string[]
  checks: SkillAdaptationCheck[]
}

export interface SkillVersion {
  id: string
  skillId: string
  version: string
  status: SkillStatus
  publishedAt: string | null
  manifest: SkillManifest
  reviewStatus: SkillReviewStatus
  reviewNote?: string
  reviewedBy?: string
  reviewedAt?: string
  adaptationReport?: SkillAdaptationReport
}

export type SkillManifestStatus = 'valid' | 'invalid'
export type SkillAdapterStatus = 'ready' | 'missing'
export type SkillTestStatus = 'untested' | 'passed' | 'failed'

export interface CreateSkillInput {
  name: string
  displayName: string
  shortName: string
  category: string
  description: string
  icon: SkillManifest['icon']
  estimatedQuota: number
}

export interface SkillSummary {
  id: string
  name: string
  displayName: string
  shortName: string
  category: string
  description: string
  icon: SkillManifest['icon']
  latestVersion: SkillVersion
  versions: SkillVersion[]
  registryStatus: SkillStatus
  currentPublishedVersionId: string | null
  manifestStatus: SkillManifestStatus
  adapterStatus: SkillAdapterStatus
  testStatus: SkillTestStatus
  source?: SkillSourceMetadata
  createdAt: string
  updatedAt: string
}
