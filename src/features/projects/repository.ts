import { initialProjects } from '../../data/demo'
import type { Repository } from '../../lib/repository-state'
import type { Project } from './types'

const STORAGE_KEY = 'atelier-demo-projects-v2'
const LEGACY_KEY = 'atelier-demo-projects-v1'

export class LocalProjectRepository implements Repository<Project[]> {
  read(fallback: Project[]): Project[] {
    try {
      const saved = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_KEY)
      if (!saved) return fallback
      const projects = JSON.parse(saved) as Project[]
      const existing = new Set(projects.map((project) => project.id))
      return [...projects, ...initialProjects.filter((project) => !existing.has(project.id))]
    } catch {
      return fallback
    }
  }

  write(projects: Project[]) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(projects)) } catch { /* Keep in-memory state available. */ }
  }
}

export const localProjectRepository = new LocalProjectRepository()
