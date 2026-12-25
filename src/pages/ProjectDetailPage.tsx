import { useState } from 'react'
import { Archive, ArrowLeft, ArrowRight, FolderKanban, FolderOpen, ListTodo, Pencil, Plus, Trash2, Users } from 'lucide-react'
import { formatDateTime } from '../lib/date'
import type { ActivityRecord } from '../features/activity/types'
import { ArtifactVisual } from '../features/artifacts/ArtifactVisual'
import type { Artifact } from '../features/artifacts/types'
import type { Job } from '../features/jobs/types'
import { TaskTable } from '../features/jobs/TaskTable'
import type { Member } from '../features/members/types'
import { accessRoleLabel } from '../features/members/utils'
import type { Project } from '../features/projects/types'
import { Avatar } from '../components/common/Avatar'

export function ProjectDetailPage({ project, jobs, artifacts, members, activities, isAdmin, onBack, onNew, onJob, onArtifact, onManageMembers, onEdit, onArchive, onDelete }: {
  project: Project
  jobs: Job[]
  activities: ActivityRecord[]
  artifacts: Artifact[]
  members: Member[]
  isAdmin: boolean
  onBack: () => void
  onNew: () => void
  onJob: (job: Job) => void
  onArtifact: (artifact: Artifact) => void
  onManageMembers: () => void
  onEdit: () => void
  onArchive: () => void
  onDelete: () => void
}) {
  const [tab, setTab] = useState<'overview' | 'tasks' | 'artifacts' | 'members'>('overview')
  const projectMembers = members.filter((member) => member.accessRole === 'admin' || project.memberIds.includes(member.id))
  const completed = jobs.filter((job) => job.status === 'completed').length
  const running = jobs.filter((job) => job.status === 'running' || job.status === 'waiting_confirmation').length
  return <section>
    <button className="text-button project-back" onClick={onBack}><ArrowLeft size={15} />全部项目</button>
    <div className="project-hero"><div><span className="project-mark"><FolderKanban size={23} /></span><div><p>{project.archivedAt ? 'ARCHIVED PROJECT' : 'PROJECT SPACE'}</p><h1>{project.name}</h1><span>{project.description || '项目任务、成果与成员统一归档。'}</span></div></div><div className="project-actions">{isAdmin && <><button className="button secondary" onClick={onEdit}><Pencil size={15} />编辑</button><button className="button secondary" onClick={onManageMembers}><Users size={16} />管理成员</button>{!project.archivedAt && <button className="button secondary" onClick={onArchive}><Archive size={15} />归档</button>}<button className="button secondary danger" onClick={onDelete}><Trash2 size={15} />删除项目</button></>}{!project.archivedAt && <button className="button primary" onClick={onNew}><Plus size={16} />新建任务</button>}</div></div>
    <div className="tab-row project-tabs">{([['overview', '概览'], ['tasks', `任务 ${jobs.length}`], ['artifacts', `成果 ${artifacts.length}`], ['members', `成员 ${projectMembers.length}`]] as const).map(([id, label]) => <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>{label}</button>)}</div>
    {tab === 'overview' && <>
      <div className="project-metrics"><div><ListTodo size={18} /><span>全部任务</span><strong>{jobs.length}</strong></div><div><FolderOpen size={18} /><span>项目成果</span><strong>{artifacts.length}</strong></div><div><Users size={18} /><span>项目成员</span><strong>{projectMembers.length}</strong></div><div><span>运行与待确认</span><strong>{running}</strong><small>{completed} 个任务已完成</small></div></div>
      <div className="section-block"><div className="section-title"><div><h2>最近任务</h2><p>当前项目空间的统一任务记录</p></div><button className="text-button" onClick={() => setTab('tasks')}>全部任务<ArrowRight size={14} /></button></div><TaskTable jobs={jobs.slice(0, 5)} onSelect={onJob} /></div>
      {activities.length > 0 && <div className="section-block"><div className="section-title"><div><h2>项目操作记录</h2><p>项目资料、权限与任务归属的系统记录</p></div></div><div className="activity-list">{activities.slice(0, 6).map((activity) => <div className="activity-row" key={activity.id}><span>{activity.actorName}</span><p>{activity.message}</p><small>{formatDateTime(activity.createdAt)}</small></div>)}</div></div>}
    </>}
    {tab === 'tasks' && (jobs.length ? <TaskTable jobs={jobs} onSelect={onJob} /> : <div className="empty-state"><ListTodo size={25} /><h3>项目还没有任务</h3><p>从当前项目新建任务，任务与成果会自动归入这里。</p></div>)}
    {tab === 'artifacts' && (artifacts.length ? <div className="artifact-grid">{artifacts.map((artifact) => <button className="artifact-card" key={artifact.id} onClick={() => onArtifact(artifact)}><ArtifactVisual artifact={artifact} /><div className="artifact-card-copy"><span className="artifact-type">{artifact.type.toUpperCase()}</span><h2>{artifact.name}</h2><p>{artifact.owner}</p></div></button>)}</div> : <div className="empty-state"><FolderOpen size={25} /><h3>项目还没有成果</h3><p>任务完成后，成果会自动归档到当前项目。</p></div>)}
    {tab === 'members' && <div className="project-member-list">{projectMembers.map((member) => <div className="project-member-row" key={member.id}><Avatar member={member} /><span><strong>{member.name}</strong><small>{member.role}</small></span><b>{accessRoleLabel(member)}</b><small>{member.accessRole === 'admin' ? '可访问全部项目' : '已授权当前项目'}</small></div>)}</div>}
  </section>
}
