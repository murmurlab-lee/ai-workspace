import type { ArtifactPreview, ArtifactType } from '../../registry/types'
import type { FileRef } from '../../storage/types'

export interface Artifact {
  id: string
  name: string
  type: ArtifactType
  extension: string
  preview: ArtifactPreview
  skillId: string
  skillVersionId: string
  jobId: string
  ownerId: string
  owner: string
  projectId: string | null
  project: string
  createdAt: string
  size: string
  description: string
  file: FileRef
}

export interface AtlasNode {
  id: string
  jobId: string
  name: string
  category: string
  ownerId: string
  owner: string
  updated: string
  parameters: string[]
  files: string[]
  variant: number
}
