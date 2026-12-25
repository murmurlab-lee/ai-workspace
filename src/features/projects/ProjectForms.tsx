import { useState, type FormEvent } from 'react'
import { AlertCircle, ArrowRight, Users } from 'lucide-react'
import { ConfirmDialog } from '../../components/common/ConfirmDialog'
import type { Member } from '../members/types'
import type { Project } from './types'

function MemberCheckboxes({ members, selected, onChange }: { members: Member[]; selected: string[]; onChange: (ids: string[]) => void }) {
  const regularMembers = members.filter((member) => member.accessRole === 'member')
  return <div className="member-check-list">{regularMembers.map((member) => <label className="check-row" key={member.id}><input type="checkbox" checked={selected.includes(member.id)} onChange={(event) => onChange(event.target.checked ? [...selected, member.id] : selected.filter((id) => id !== member.id))} /><span><strong>{member.name}</strong><small>{member.role}</small></span></label>)}</div>
}

export function ProjectCreateForm({ members, onCancel, onSubmit }: {
  members: Member[]
  onCancel: () => void
  onSubmit: (input: { name: string; description: string; memberIds: string[] }) => void | Promise<void>
}) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [memberIds, setMemberIds] = useState<string[]>([])
  const [error, setError] = useState('')
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    try { await onSubmit({ name, description, memberIds }) } catch (reason) { setError(reason instanceof Error ? reason.message : '项目创建失败。') }
  }
  return <form className="task-form" onSubmit={submit}>
    <label className="field"><span>项目名称<b>*</b></span><input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：西海艺术中心" /></label>
    <label className="field"><span>项目简介</span><textarea rows={3} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="说明项目空间用于哪些任务与成果。" /></label>
    <div className="field"><span className="field-label">授权成员</span><p className="field-help">管理员自动拥有全部项目权限，无需重复选择。</p><MemberCheckboxes members={members} selected={memberIds} onChange={setMemberIds} /></div>
    {error && <div className="form-error" role="alert"><AlertCircle size={15} />{error}</div>}
    <div className="modal-actions"><button type="button" className="button secondary" onClick={onCancel}>取消</button><button type="submit" className="button primary">创建项目<ArrowRight size={15} /></button></div>
  </form>
}

export function ProjectMembersForm({ project, members, onCancel, onSubmit }: {
  project: Project
  members: Member[]
  onCancel: () => void
  onSubmit: (memberIds: string[]) => void | Promise<void>
}) {
  const [memberIds, setMemberIds] = useState(project.memberIds)
  const [error, setError] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const removedCount = project.memberIds.filter((id) => !memberIds.includes(id)).length
  const save = async () => {
    try { await onSubmit(memberIds) } catch (reason) { setError(reason instanceof Error ? reason.message : '权限更新失败。') }
  }
  const submit = async () => {
    if (removedCount) { setConfirmOpen(true); return }
    await save()
  }
  return <><div className="task-form">
    <div className="form-note"><Users size={16} /><span>勾选可进入“{project.name}”的成员。取消后，该成员将立即失去项目任务、成果和通知的访问权限，历史数据仍保留。</span></div>
    <MemberCheckboxes members={members} selected={memberIds} onChange={setMemberIds} />
    {error && <div className="form-error" role="alert"><AlertCircle size={15} />{error}</div>}
    <div className="modal-actions"><button type="button" className="button secondary" onClick={onCancel}>取消</button><button type="button" className="button primary" onClick={submit}>保存权限<ArrowRight size={15} /></button></div>
  </div>{confirmOpen && <ConfirmDialog title="移除项目成员" description={`将移除 ${removedCount} 名成员的项目权限，他们将无法继续访问这个项目的任务、成果和通知。历史数据仍会保留。`} confirmLabel="确认移除" danger onCancel={() => setConfirmOpen(false)} onConfirm={async () => { setConfirmOpen(false); await save() }} />}</>
}

export function ProjectEditForm({ project, onCancel, onSubmit }: {
  project: Project
  onCancel: () => void
  onSubmit: (input: { name: string; description: string }) => void | Promise<void>
}) {
  const [name, setName] = useState(project.name)
  const [description, setDescription] = useState(project.description ?? '')
  const [error, setError] = useState('')
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    try { await onSubmit({ name, description }) } catch (reason) { setError(reason instanceof Error ? reason.message : '项目更新失败。') }
  }
  return <form className="task-form" onSubmit={submit}>
    <label className="field"><span>项目名称<b>*</b></span><input autoFocus value={name} onChange={(event) => setName(event.target.value)} /></label>
    <label className="field"><span>项目简介</span><textarea rows={3} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
    {error && <div className="form-error" role="alert"><AlertCircle size={15} />{error}</div>}
    <div className="modal-actions"><button type="button" className="button secondary" onClick={onCancel}>取消</button><button type="submit" className="button primary">保存修改<ArrowRight size={15} /></button></div>
  </form>
}

export function MemberAccessForm({ member, projects, onCancel, onSubmit }: {
  member: Member
  projects: Project[]
  onCancel: () => void
  onSubmit: (projectIds: string[]) => void | Promise<void>
}) {
  const [projectIds, setProjectIds] = useState(projects.filter((project) => project.memberIds.includes(member.id)).map((project) => project.id))
  const [error, setError] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const activeProjects = projects.filter((project) => !project.archivedAt)
  const removedCount = projects.filter((project) => project.memberIds.includes(member.id) && !projectIds.includes(project.id)).length
  const save = async () => {
    try { await onSubmit(projectIds) } catch (reason) { setError(reason instanceof Error ? reason.message : '权限更新失败。') }
  }
  const submit = async () => {
    if (removedCount) { setConfirmOpen(true); return }
    await save()
  }
  return <><div className="task-form">
    <div className="form-note"><Users size={16} /><span>为 {member.name} 批量分配项目。管理员自动拥有全部项目权限，无需单独授权。</span></div>
    <div className="batch-actions"><button className="text-button" onClick={() => setProjectIds(activeProjects.map((project) => project.id))}>选择全部有效项目</button><button className="text-button" onClick={() => setProjectIds([])}>清空权限</button></div>
    <div className="project-check-list">{activeProjects.map((project) => <label className="check-row" key={project.id}><input type="checkbox" checked={projectIds.includes(project.id)} onChange={(event) => setProjectIds((current) => event.target.checked ? [...current, project.id] : current.filter((id) => id !== project.id))} /><span><strong>{project.name}</strong><small>{project.description || '项目空间'}</small></span></label>)}</div>
    {error && <div className="form-error" role="alert"><AlertCircle size={15} />{error}</div>}
    <div className="modal-actions"><button type="button" className="button secondary" onClick={onCancel}>取消</button><button type="button" className="button primary" onClick={submit}>保存项目权限<ArrowRight size={15} /></button></div>
  </div>{confirmOpen && <ConfirmDialog title="调整成员项目权限" description={`将从 ${removedCount} 个项目中移除 ${member.name}。该成员会失去这些项目的访问权限，历史任务与成果不会删除。`} confirmLabel="确认移除" danger onCancel={() => setConfirmOpen(false)} onConfirm={async () => { setConfirmOpen(false); await save() }} />}</>
}
