import { useState } from 'react'
import { AlertCircle, FolderKanban, KeyRound, ShieldCheck, Trash2, UserPlus, UserRound, Users } from 'lucide-react'
import { Avatar } from '../components/common/Avatar'
import type { AccessRole, Member } from '../features/members/types'
import { accessRoleLabel } from '../features/members/utils'
import type { Project } from '../features/projects/types'

export function MembersPage({ members, projects, currentMember, onRoleChange, onManageAccess, onCreateMember, onResetPassword, onDeleteMember }: {
  members: Member[]
  projects: Project[]
  currentMember: Member
  onRoleChange: (memberId: string, role: AccessRole) => void | Promise<void>
  onManageAccess: (member: Member) => void
  onCreateMember?: () => void
  onResetPassword?: (member: Member) => void
  onDeleteMember: (member: Member) => void
}) {
  const [error, setError] = useState('')
  const ownerName = members.find((member) => member.isOwner)?.name ?? '超级管理员'
  const changeRole = async (memberId: string, role: AccessRole) => {
    setError('')
    try { await onRoleChange(memberId, role) } catch (reason) { setError(reason instanceof Error ? reason.message : '角色调整失败。') }
  }
  return <section>
    <div className="page-heading"><div><h1>成员与权限</h1><p>只有管理员和成员两种角色；项目访问权限在项目空间内单独授权。</p></div><div className="usage-heading-actions"><span className="soft-badge"><Users size={14} />{members.length} 名成员</span>{onCreateMember && <button className="button primary" onClick={onCreateMember}><UserPlus size={15} />新增成员</button>}</div></div>
    <div className="permission-note"><ShieldCheck size={19} /><div><strong>管理员人选仅由{ownerName}调整</strong><p>{ownerName}是超级管理员。其他管理员可以管理项目和授权普通成员，但不能任命或罢免管理员。</p></div></div>
    {error && <div className="form-error" role="alert"><AlertCircle size={15} />{error}</div>}
    <div className="member-admin-list">{members.map((member) => <div className="member-admin-row" key={member.id}>
      <Avatar member={member} /><div className="member-admin-copy"><strong>{member.name}{member.isOwner && <span>超级管理员</span>}</strong><small>{member.role} · {accessRoleLabel(member)}</small></div>
      <div className="member-project-count"><span>项目权限</span><strong>{member.accessRole === 'admin' ? '全部项目' : `${projects.filter((project) => project.memberIds.includes(member.id)).length} 个项目`}</strong></div>
      <button className="button secondary member-access-button" disabled={member.accessRole === 'admin'} onClick={() => onManageAccess(member)}><FolderKanban size={14} />{member.accessRole === 'admin' ? '全部项目' : '管理项目权限'}</button>
      <div className="role-control" aria-label={`${member.name}的角色`}><button className={member.accessRole === 'admin' ? 'active' : ''} disabled={!currentMember.isOwner || member.isOwner} onClick={() => { void changeRole(member.id, 'admin') }}><ShieldCheck size={14} />管理员</button><button className={member.accessRole === 'member' ? 'active' : ''} disabled={!currentMember.isOwner || member.isOwner} onClick={() => { void changeRole(member.id, 'member') }}><UserRound size={14} />成员</button></div>
      {currentMember.isOwner && !member.isOwner && <div className="member-admin-actions">
        {onResetPassword && <button className="button secondary member-reset-password-button" onClick={() => onResetPassword(member)}><KeyRound size={14} />重置密码</button>}
        <button className="button secondary danger member-delete-button" onClick={() => onDeleteMember(member)}><Trash2 size={14} />删除</button>
      </div>}
    </div>)}</div>
    {!currentMember.isOwner && <p className="page-footnote">当前以管理员身份查看。角色切换仅对{ownerName}开放。</p>}
  </section>
}
