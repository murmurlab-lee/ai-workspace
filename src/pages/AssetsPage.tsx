import { useState } from 'react'
import { ArrowUpRight, Database, FolderOpen } from 'lucide-react'
import { ArtifactVisual } from '../features/artifacts/ArtifactVisual'
import type { Artifact } from '../features/artifacts/types'
import { formatDateTime } from '../lib/date'
import type { Project } from '../features/projects/types'

export function AssetsPage({ artifacts, projects, query, onOpen }: { artifacts: Artifact[]; projects: Project[]; query: string; onOpen: (artifact: Artifact) => void }) {
  const [type, setType] = useState('全部')
  const [projectId, setProjectId] = useState('all')
  const filtered = artifacts.filter((artifact) => (projectId === 'all' || artifact.projectId === projectId) && (type === '全部' || (type === '3D 与参数化' ? ['png', 'ghx', 'rhino'].includes(artifact.type) : artifact.type === type)) && (!query || `${artifact.name}${artifact.project}${artifact.owner}`.toLowerCase().includes(query.toLowerCase())))
  return <section><div className="page-heading"><div><h1>成果库</h1><p>所有任务产物统一归档，并保留成员、项目和来源任务。</p></div><span className="soft-badge"><Database size={14} />{artifacts.length} 个成果</span></div>
    <div className="asset-toolbar"><div className="tab-row">{['全部', 'html', 'excel', '3D 与参数化'].map((item) => <button key={item} className={type === item ? 'active' : ''} onClick={() => setType(item)}>{item === 'html' ? 'HTML' : item === 'excel' ? 'Excel' : item}</button>)}</div><select value={projectId} onChange={(event) => setProjectId(event.target.value)} aria-label="按项目筛选成果"><option value="all">全部项目</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></div>
    {filtered.length ? <div className="artifact-grid">{filtered.map((artifact) => <button className="artifact-card" key={artifact.id} onClick={() => onOpen(artifact)}><ArtifactVisual artifact={artifact} /><div className="artifact-card-copy"><span className="artifact-type">{artifact.type.toUpperCase()}</span><h2>{artifact.name}</h2><p>{artifact.project}</p><div><span>{artifact.owner} · {formatDateTime(artifact.createdAt)}</span><ArrowUpRight size={16} /></div></div></button>)}</div> : <div className="empty-state"><FolderOpen size={25} /><h3>没有匹配的成果</h3><p>尝试更换类型或搜索关键词。</p></div>}
  </section>
}
