import { useState } from 'react'
import { ArrowRight, FileClock, FolderLock, ListTodo } from 'lucide-react'
import { Avatar } from '../components/common/Avatar'
import { StatusBadge } from '../components/common/StatusBadge'
import { ArtifactVisual } from '../features/artifacts/ArtifactVisual'
import type { Artifact } from '../features/artifacts/types'
import type { Job } from '../features/jobs/types'
import type { Member } from '../features/members/types'
import { formatDateTime } from '../lib/date'

export function PersonalPage({ member, jobs, artifacts, onJob, onArtifact }: {
  member: Member
  jobs: Job[]
  artifacts: Artifact[]
  onJob: (job: Job) => void
  onArtifact: (artifact: Artifact) => void
}) {
  const [tab, setTab] = useState<'tasks' | 'files'>('tasks')
  const running = jobs.filter((job) => job.status === 'running' || job.status === 'waiting_confirmation').length
  return <section className="personal-page">
    <div className="page-heading"><div><h1>个人工作站</h1><p>集中查看你提交的项目任务与过程文件，任务和权限都归属项目空间。</p></div><span className="private-badge"><ListTodo size={14} />我的任务视图</span></div>
    <div className="personal-identity">
      <div className="personal-profile"><Avatar member={member} /><div><span>PERSONAL / {member.id.toUpperCase()}</span><h2>{member.name}的工作站</h2><p>{member.role} · 当前成员：{member.name}</p></div></div>
      <div className="personal-metrics"><div><strong>{jobs.length}</strong><span>我的项目任务</span></div><div><strong>{running}</strong><span>运行与待确认</span></div><div><strong>{artifacts.length}</strong><span>过程与成果文件</span></div></div>
    </div>
    <div className="personal-privacy"><FolderLock size={18} /><div><strong>统一项目任务，不另建私人任务</strong><p>这里只是你的个人筛选视图。所有任务都保留在项目空间中，其他成员仍按项目权限查看对应任务与成果。</p></div></div>
    <div className="tab-row personal-tabs"><button className={tab === 'tasks' ? 'active' : ''} onClick={() => setTab('tasks')}><ListTodo size={15} />项目任务 {jobs.length}</button><button className={tab === 'files' ? 'active' : ''} onClick={() => setTab('files')}><FileClock size={15} />过程文件 {artifacts.length}</button></div>
    {tab === 'tasks' && (jobs.length ? <div className="personal-job-list">{jobs.map((job) => <button key={job.id} className="personal-job-row" onClick={() => onJob(job)}>
      <span className="personal-job-main"><strong>{job.title}</strong><small>{job.id} · {job.manifestSnapshot.short_name} · {job.project}</small></span>
      <span className="personal-job-progress"><small>{job.currentStep}</small><b>{job.progress}%</b></span>
      <StatusBadge status={job.status} /><span className="personal-job-time">{formatDateTime(job.updatedAt)}</span><ArrowRight size={16} />
    </button>)}</div> : <div className="empty-state"><ListTodo size={25} /><h3>还没有项目任务</h3><p>你提交且有访问权限的项目任务会在这里集中出现。</p></div>)}
    {tab === 'files' && (artifacts.length ? <><p className="personal-files-note">这里汇集你提交且仍有权访问的项目任务过程与成果文件。</p><div className="artifact-grid">{artifacts.map((artifact) => <button className="artifact-card" key={artifact.id} onClick={() => onArtifact(artifact)}><ArtifactVisual artifact={artifact} /><div className="artifact-card-copy"><span className="artifact-type">{artifact.type.toUpperCase()}</span><h2>{artifact.name}</h2><p>{artifact.project}</p><div><span>{artifact.jobId} · {formatDateTime(artifact.createdAt)}</span><ArrowRight size={15} /></div></div></button>)}</div></> : <div className="empty-state"><FileClock size={25} /><h3>还没有项目文件</h3><p>项目任务登记的过程与成果文件会出现在这里。</p></div>)}
  </section>
}
