export interface ProjectRef {
  id: string | null
  name: string
}

export interface Project {
  id: string
  workspaceId: string
  name: string
  description?: string
  memberIds: string[]
  createdBy: string
  createdAt: string
  archivedAt?: string
}
