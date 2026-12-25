import { useState, type FormEvent } from 'react'
import { ArrowUpRight, Download, Settings2, SlidersHorizontal } from 'lucide-react'
import { Avatar } from '../components/common/Avatar'
import { Modal } from '../components/common/Modal'
import { ProgressBar } from '../components/common/ProgressBar'
import { SkillGlyph } from '../components/common/SkillGlyph'
import type { Job } from '../features/jobs/types'
import type { Member } from '../features/members/types'
import { formatTokenEstimate } from '../features/usage/quota'
import type { TeamQuotaSettings } from '../features/usage/types'
import { memberTaskCount, totalTaskCount, skillCost, totalQuota } from '../lib/usage'
import type { SkillSummary } from '../registry/types'

export function UsagePage({ members, jobs, skills, teamQuota, onExport, onMember, onUpdateTeamQuota, onUpdateMemberQuota }: {
  members: Member[]
  jobs: Job[]
  skills: SkillSummary[]
  teamQuota: TeamQuotaSettings
  onExport: () => void
  onMember: (memberId: string) => void
  onUpdateTeamQuota: (settings: TeamQuotaSettings) => void | Promise<void>
  onUpdateMemberQuota: (memberId: string, limit: number) => void | Promise<void>
}) {
  const [teamEditorOpen, setTeamEditorOpen] = useState(false)
  const [memberEditorId, setMemberEditorId] = useState<string | null>(null)
  const [totalLimit, setTotalLimit] = useState('')
  const [tokensPerPoint, setTokensPerPoint] = useState('')
  const [memberLimit, setMemberLimit] = useState('')
  const [formError, setFormError] = useState('')
  const quota = totalQuota(members, teamQuota.totalLimit)
  const taskCount = totalTaskCount(members, jobs)
  const editingMember = members.find((member) => member.id === memberEditorId) ?? null

  const openTeamEditor = () => {
    setTotalLimit(String(teamQuota.totalLimit))
    setTokensPerPoint(String(teamQuota.tokensPerPoint))
    setFormError('')
    setTeamEditorOpen(true)
  }

  const openMemberEditor = (member: Member) => {
    setMemberLimit(String(member.limit))
    setFormError('')
    setMemberEditorId(member.id)
  }

  const saveTeamQuota = async (event: FormEvent) => {
    event.preventDefault()
    try {
      await onUpdateTeamQuota({ totalLimit: Number(totalLimit), tokensPerPoint: Number(tokensPerPoint) })
      setTeamEditorOpen(false)
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : '团队额度保存失败。')
    }
  }

  const saveMemberQuota = async (event: FormEvent) => {
    event.preventDefault()
    if (!editingMember) return
    try {
      await onUpdateMemberQuota(editingMember.id, Number(memberLimit))
      setMemberEditorId(null)
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : '成员额度保存失败。')
    }
  }

  return <section>
    <div className="page-heading"><div><h1>团队额度</h1><p>累计口径 · 团队总池、成员分配与静态点数统一汇总。</p></div><div className="usage-heading-actions"><button className="button secondary" onClick={openTeamEditor}><Settings2 size={16} />额度设置</button><button className="button secondary" onClick={onExport}><Download size={16} />导出用量表</button></div></div>
    <div className="usage-overview">
      <div className="usage-total"><span>团队总额度</span><div><strong>{quota.used}</strong><span>/ {quota.limit} AI 点</span></div><ProgressBar value={quota.used / quota.limit * 100} tone="dark" /><small>团队剩余 {quota.limit - quota.used} 点 · 不自动按月重置</small><small>成员已分配 {quota.allocated} 点 · 尚可分配 {quota.limit - quota.allocated} 点</small><small>参考规模：{formatTokenEstimate(quota.limit, teamQuota.tokensPerPoint)}</small></div>
      <div className="usage-split"><div><span>累计任务</span><strong>{taskCount}</strong></div><div><span>活跃成员</span><strong>{members.length}<small> / 20</small></strong></div><div><span>平均每任务</span><strong>{(quota.used / (taskCount || 1)).toFixed(1)}<small> 点</small></strong></div></div>
    </div>
    <div className="usage-layout">
      <div><div className="section-title"><div><h2>成员用量</h2><p>点击任务数查看记录，点击调整修改成员 AI 点上限</p></div></div><div className="table-wrap"><table className="data-table member-table"><thead><tr><th>成员</th><th>累计用量</th><th>额度占比</th><th>任务</th><th>最近活跃</th><th>额度调整</th></tr></thead><tbody>{members.map((member) => <tr key={member.id}><td><div className="member-cell"><Avatar member={member} small /><span><strong>{member.name}</strong><small>{member.role}</small></span></div></td><td><strong>{member.used}</strong><span className="muted-cell"> / {member.limit}</span></td><td><div className="member-progress"><ProgressBar value={member.used / member.limit * 100} /><span>{Math.round(member.used / member.limit * 100)}%</span></div></td><td><button className="table-link" onClick={() => onMember(member.id)}>{memberTaskCount(member, jobs)} 个<ArrowUpRight size={13} /></button></td><td className="muted-cell">{member.lastActive}</td><td><button className="table-link quota-edit-button" onClick={() => openMemberEditor(member)} aria-label={`调整${member.name}额度`}><Settings2 size={13} />调整</button></td></tr>)}</tbody></table></div></div>
      <aside className="skill-usage"><div className="section-title"><div><h2>按 Skill 统计</h2><p>已完成任务的静态点数结算</p></div></div>{skills.map((skill) => {
        const cost = skillCost(jobs, skill.id)
        const max = Math.max(...skills.map((item) => skillCost(jobs, item.id)), 1)
        return <div className="skill-usage-row" key={skill.id}><div><span><SkillGlyph icon={skill.icon} size={16} />{skill.shortName}</span><strong>{cost} 点</strong></div><div className="usage-bar"><i style={{ width: `${cost / max * 100}%` }} /></div><small>{jobs.filter((job) => job.skillId === skill.id && job.status === 'completed').length} 个已完成任务</small></div>
      })}<div className="usage-note"><SlidersHorizontal size={16} /><p><strong>AI 点不是 Token。</strong>当前参考换算为 1 AI 点 ≈ {teamQuota.tokensPerPoint.toLocaleString('zh-CN')} tokens，仅用于预算展示。不同模型的输入、输出、图片和视频计费不同，实际消耗以 Provider 返回用量与价格为准。</p></div><div className="usage-note"><SlidersHorizontal size={16} /><p>当前为累计静态点数：提交时检查成员额度，完成后按 manifest 估值结算，失败任务不扣点，不自动按月清零。</p></div></aside>
    </div>

    {teamEditorOpen && <Modal title="团队额度设置" eyebrow="团队总池与 Token 参考" onClose={() => setTeamEditorOpen(false)}><form className="task-form" onSubmit={saveTeamQuota}><label className="field"><span>团队总额度（AI 点）</span><input aria-label="团队总额度" type="number" min={quota.allocated} step="1" required value={totalLimit} onChange={(event) => setTotalLimit(event.target.value)} /><small className="field-help">当前成员已分配 {quota.allocated} 点，总额度不能低于这个数值。</small></label><label className="field"><span>1 AI 点参考对应 Token 数</span><input aria-label="每 AI 点 Token 数" type="number" min="1" step="1" required value={tokensPerPoint} onChange={(event) => setTokensPerPoint(event.target.value)} /><small className="field-help">仅改变参考换算与展示，不会改变任务扣点或 Provider 实际账单。</small></label><div className="form-note"><SlidersHorizontal size={16} /><span>建议先增加团队总池，再调整成员分配。Token 参考值可由管理员按内部预算口径修改。</span></div>{formError && <div className="form-error" role="alert">{formError}</div>}<div className="modal-actions"><button type="button" className="button secondary" onClick={() => setTeamEditorOpen(false)}>取消</button><button type="submit" className="button primary">保存设置</button></div></form></Modal>}

    {editingMember && <Modal title={`调整额度 · ${editingMember.name}`} eyebrow="成员 AI 点上限" onClose={() => setMemberEditorId(null)}><form className="task-form" onSubmit={saveMemberQuota}><label className="field"><span>成员额度（AI 点）</span><input aria-label={`${editingMember.name}新额度`} type="number" min={Math.max(1, editingMember.used)} max={teamQuota.totalLimit - quota.allocated + editingMember.limit} step="1" required value={memberLimit} onChange={(event) => setMemberLimit(event.target.value)} /><small className="field-help">累计已使用 {editingMember.used} 点，新额度不能低于已用量。</small></label><div className="form-note"><SlidersHorizontal size={16} /><span>团队总额度 {teamQuota.totalLimit} 点，当前成员合计 {quota.allocated} 点。本次最多可设为 {teamQuota.totalLimit - quota.allocated + editingMember.limit} 点。</span></div>{formError && <div className="form-error" role="alert">{formError}</div>}<div className="modal-actions"><button type="button" className="button secondary" onClick={() => setMemberEditorId(null)}>取消</button><button type="submit" className="button primary">保存额度</button></div></form></Modal>}
  </section>
}
