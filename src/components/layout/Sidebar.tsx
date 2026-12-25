import { useState } from 'react'
import { Check, ChevronDown, ChevronRight, CircleHelp, Database, LogOut, RotateCcw, X } from 'lucide-react'
import { adminViews, navGroups } from '../../app/navigation'
import type { View } from '../../app/types'
import type { Member } from '../../features/members/types'
import { accessRoleLabel } from '../../features/members/utils'
import { Avatar } from '../common/Avatar'
import { TeamActivationCard } from './TeamActivationCard'
import { DeploymentStatusCard } from './DeploymentStatusCard'

export function Sidebar({ view, mobileOpen, runningJobs, members, currentMember, isAdmin, teamMode, workspaceName, navigate, onSwitchMember, onClose, onAbout, onReset, onLogout }: {
  view: View
  mobileOpen: boolean
  runningJobs: number
  members: Member[]
  currentMember: Member
  isAdmin: boolean
  teamMode: boolean
  workspaceName: string
  navigate: (view: View) => void
  onSwitchMember: (memberId: string) => void
  onClose: () => void
  onAbout: () => void
  onReset: () => void
  onLogout: () => Promise<void>
}) {
  const [profileOpen, setProfileOpen] = useState(false)
  const labels: Partial<Record<View, string>> = { atlas: 'Detail Atlas', personal: '个人工作站', skills: 'Skill 管理', integrations: 'API 接入', storage: '存储管理', usage: '团队额度', home: '工作台', projects: '项目空间', tasks: '任务中心', assets: '成果库', members: '成员与权限' }
  return <aside className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`}>
    <div className="brand"><span className="brand-mark"><i /><i /><i /><i /></span><div><strong>{workspaceName}</strong><small>设计事务所工作台</small></div><button className="icon-button mobile-close" onClick={onClose} aria-label="关闭导航"><X size={18} /></button></div>
    <div className="workspace-label"><span>AI Workspace</span><small>内部工作区</small></div>
    <nav>{navGroups.map((group) => {
      const items = isAdmin ? group.items : group.items.filter((item) => !adminViews.includes(item.id))
      if (!items.length) return null
      return <div className="nav-group" key={group.label}><div className="nav-label">{group.label}</div>{items.map((item) => { const Icon = item.icon; return <button key={item.id} className={`nav-item ${view === item.id ? 'active' : ''}`} onClick={() => { navigate(item.id); setProfileOpen(false) }}><Icon size={17} /><span>{labels[item.id]}</span>{item.id === 'tasks' && runningJobs > 0 && <b>{runningJobs}</b>}</button> })}</div>
    })}</nav>
    <div className="sidebar-bottom">{!teamMode && <TeamActivationCard />}{currentMember.isOwner && <DeploymentStatusCard teamMode={teamMode} />}<button className="demo-note" onClick={onAbout}><Database size={15} /><span><strong>关于工作台</strong><small>功能与版本说明</small></span><ChevronRight size={14} /></button>
      <div className="profile-wrap"><button className="profile-button" onClick={() => setProfileOpen(!profileOpen)} aria-expanded={profileOpen}><Avatar member={currentMember} /><span><strong>{currentMember.name}</strong><small>{accessRoleLabel(currentMember)}</small></span><ChevronDown size={14} /></button>
        {profileOpen && <div className="profile-menu">{teamMode ? <><div className="profile-menu-label">当前登录账号 · {currentMember.username ?? currentMember.name}</div><div className="profile-menu-actions"><button onClick={() => { onAbout(); setProfileOpen(false) }}><CircleHelp size={15} />关于团队工作区</button><button onClick={() => { void onLogout(); setProfileOpen(false) }}><LogOut size={15} />退出登录</button></div></> : <><div className="profile-menu-label">切换成员 · 演示</div><div className="member-switch-list">{members.map((member) => <button key={member.id} onClick={() => { onSwitchMember(member.id); setProfileOpen(false) }}><Avatar member={member} small /><span><strong>{member.name}</strong><small>{accessRoleLabel(member)}</small></span>{currentMember.id === member.id && <Check size={14} />}</button>)}</div><div className="profile-menu-actions"><button onClick={() => { onAbout(); setProfileOpen(false) }}><CircleHelp size={15} />关于这个 Demo</button><button onClick={() => { onReset(); setProfileOpen(false) }}><RotateCcw size={15} />重置演示数据</button></div></>}</div>}
      </div>
    </div>
  </aside>
}
