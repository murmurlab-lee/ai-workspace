import { ArrowRight, FolderKanban, FolderOpen, ListTodo, Search } from 'lucide-react'
import { ArtifactVisual } from '../features/artifacts/ArtifactVisual'
import type { Artifact } from '../features/artifacts/types'
import type { Job } from '../features/jobs/types'
import { TaskTable } from '../features/jobs/TaskTable'
import type { Project } from '../features/projects/types'

export function SearchPage({ query, projects, jobs, artifacts, onProject, onJob, onArtifact }: {
  query: string
  projects: Project[]
  jobs: Job[]
  artifacts: Artifact[]
  onProject: (project: Project) => void
  onJob: (job: Job) => void
  onArtifact: (artifact: Artifact) => void
}) {
  const keyword = query.trim().toLowerCase()
  const matchedProjects = projects.filter((project) => `${project.name}${project.description ?? ''}`.toLowerCase().includes(keyword))
  const matchedJobs = jobs.filter((job) => `${job.title}${job.id}${job.project}${job.owner}`.toLowerCase().includes(keyword))
  const matchedArtifacts = artifacts.filter((artifact) => `${artifact.name}${artifact.project}${artifact.owner}${artifact.type}`.toLowerCase().includes(keyword))
  const total = matchedProjects.length + matchedJobs.length + matchedArtifacts.length
  return <section>
    <div className="page-heading"><div><h1>搜索</h1><p>仅在当前成员有权访问的项目、任务与成果中搜索。</p></div><span className="soft-badge"><Search size={14} />{total} 项结果</span></div>
    <div className="search-query">“{query}”</div>
    {!total && <div className="empty-state"><Search size={26} /><h3>没有找到匹配内容</h3><p>尝试更换关键词；未授权项目不会出现在搜索结果中。</p></div>}
    {matchedProjects.length > 0 && <div className="section-block"><div className="section-title"><div><h2><FolderKanban size={17} />项目</h2><p>{matchedProjects.length} 个匹配项目</p></div></div><div className="search-project-list">{matchedProjects.map((project) => <button key={project.id} onClick={() => onProject(project)}><span><strong>{project.name}</strong><small>{project.description || '项目空间'}</small></span><ArrowRight size={16} /></button>)}</div></div>}
    {matchedJobs.length > 0 && <div className="section-block"><div className="section-title"><div><h2><ListTodo size={17} />任务</h2><p>{matchedJobs.length} 条匹配任务</p></div></div><TaskTable jobs={matchedJobs} onSelect={onJob} /></div>}
    {matchedArtifacts.length > 0 && <div className="section-block"><div className="section-title"><div><h2><FolderOpen size={17} />成果</h2><p>{matchedArtifacts.length} 个匹配成果</p></div></div><div className="artifact-grid">{matchedArtifacts.map((artifact) => <button className="artifact-card" key={artifact.id} onClick={() => onArtifact(artifact)}><ArtifactVisual artifact={artifact} /><div className="artifact-card-copy"><span className="artifact-type">{artifact.type.toUpperCase()}</span><h2>{artifact.name}</h2><p>{artifact.project}</p></div></button>)}</div></div>}
  </section>
}
