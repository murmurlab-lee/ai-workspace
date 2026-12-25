import { ArchiveRestore, ArrowUpRight, FolderKanban, ListTodo, Plus, Trash2, Users } from 'lucide-react'
import type { Job } from '../features/jobs/types'
import type { Member } from '../features/members/types'
import type { Project } from '../features/projects/types'

export function ProjectsPage({ projects, archivedProjects, jobs, members, isAdmin, onOpen, onCreate, onRestore, onDelete }: {
  projects: Project[]
  archivedProjects: Project[]
  jobs: Job[]
  members: Member[]
  isAdmin: boolean
  onOpen: (project: Project) => void
  onCreate: () => void
  onRestore: (project: Project) => void
  onDelete: (project: Project) => void
}) {
  const adminCount = members.filter((member) => member.accessRole === 'admin').length
  return <section>
    <div className="page-heading"><div><h1>项目空间</h1><p>{isAdmin ? '管理全部项目、任务归属与成员权限。' : '这里只显示你已获得访问权限的项目。'}</p></div>{isAdmin && <button className="button primary" onClick={onCreate}><Plus size={16} />新建项目</button>}</div>
    {projects.length ? <div className="project-grid">{projects.map((project) => {
      const projectJobs = jobs.filter((job) => job.projectId === project.id || (!job.projectId && job.project === project.name))
      const completed = projectJobs.filter((job) => job.status === 'completed').length
      return <button className="project-card" key={project.id} onClick={() => onOpen(project)}>
        <div className="project-card-top"><span className="project-mark"><FolderKanban size={21} /></span><ArrowUpRight size={17} /></div>
        <div className="project-card-copy"><small>ATELIER / PROJECT</small><h2>{project.name}</h2><p>{project.description || '项目任务、成果与成员统一归档。'}</p></div>
        <div className="project-card-stats"><span><ListTodo size={14} />{projectJobs.length} 个任务</span><span><Users size={14} />{project.memberIds.length + adminCount} 名成员</span><span>{completed} 已完成</span></div>
      </button>
    })}</div> : <div className="empty-state"><FolderKanban size={26} /><h3>还没有可访问的项目</h3><p>{isAdmin ? '新建一个项目空间开始协作。' : '请联系管理员为你开通项目权限。'}</p></div>}
    {isAdmin && archivedProjects.length > 0 && <div className="archived-projects"><div className="section-title"><div><h2>已归档项目</h2><p>任务与成果仍保留，恢复后重新开放项目入口。</p></div></div>{archivedProjects.map((project) => <div className="archived-project-row" key={project.id}><button onClick={() => onOpen(project)}><FolderKanban size={16} /><span><strong>{project.name}</strong><small>{project.description || '已归档项目'}</small></span></button><div className="archived-project-actions"><button className="button secondary" onClick={() => onRestore(project)}><ArchiveRestore size={15} />恢复项目</button><button className="button secondary danger" onClick={() => onDelete(project)}><Trash2 size={15} />删除项目</button></div></div>)}</div>}
  </section>
}
