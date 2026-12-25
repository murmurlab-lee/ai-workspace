import { useState } from 'react'
import { Clock3, ListTodo, Plus } from 'lucide-react'
import type { Job, JobStatus } from '../features/jobs/types'
import { TaskTable } from '../features/jobs/TaskTable'
import type { Member } from '../features/members/types'
import type { SkillSummary } from '../registry/types'
import type { Project } from '../features/projects/types'

export function TasksPage({ jobs, members, skills, projects, query, owner, onOwnerChange, onNew, onJob }: {
  jobs: Job[]
  projects: Project[]
  members: Member[]
  skills: SkillSummary[]
  query: string
  owner: string
  onOwnerChange: (ownerId: string) => void
  onNew: () => void
  onJob: (job: Job) => void
}) {
  const [status, setStatus] = useState<'all' | JobStatus>('all')
  const [skill, setSkill] = useState('all')
  const [projectId, setProjectId] = useState('all')
  const filtered = jobs.filter((job) => (projectId === 'all' || job.projectId === projectId) && (status === 'all' || job.status === status) && (skill === 'all' || job.skillId === skill) && (owner === 'all' || job.ownerId === owner) && (!query || `${job.title}${job.id}${job.project}${job.owner}`.toLowerCase().includes(query.toLowerCase())))
  const queuedCount = jobs.filter((job) => job.status === 'queued').length
  return <section>
    <div className="page-heading"><div><h1>任务中心</h1><p>任务先进入 API 队列，再按每个服务商的并发与频率限制有序执行。</p></div><button className="button primary" onClick={onNew}><Plus size={16} />新建任务</button></div>
    {queuedCount > 0 && <div className="queue-notice"><Clock3 size={17} /><div><strong>{queuedCount} 个任务正在排队</strong><p>任务会按各 API 的可用名额自动启动，无需重复提交。</p></div></div>}
    <div className="filter-bar"><div className="filter-count"><ListTodo size={17} /><strong>{filtered.length}</strong><span>条匹配记录</span></div><div className="filters">
      <select value={projectId} onChange={(event) => setProjectId(event.target.value)} aria-label="按项目筛选"><option value="all">全部项目</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select>
      <select value={status} onChange={(event) => setStatus(event.target.value as 'all' | JobStatus)} aria-label="按状态筛选"><option value="all">全部状态</option><option value="queued">排队中</option><option value="completed">已完成</option><option value="running">运行中</option><option value="waiting_confirmation">待确认</option><option value="failed">失败</option></select>
      <select value={skill} onChange={(event) => setSkill(event.target.value)} aria-label="按 Skill 筛选"><option value="all">全部 Skill</option>{skills.map((item) => <option key={item.id} value={item.id}>{item.shortName}</option>)}</select>
      <select value={owner} onChange={(event) => onOwnerChange(event.target.value)} aria-label="按成员筛选"><option value="all">全部成员</option>{members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}</select>
    </div></div>
    <TaskTable jobs={filtered} onSelect={onJob} />
  </section>
}
