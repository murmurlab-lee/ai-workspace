import { ArrowRight, ArrowUpRight, ChevronRight } from 'lucide-react'
import type { View } from '../app/types'
import { SkillGlyph } from '../components/common/SkillGlyph'
import { ProgressBar } from '../components/common/ProgressBar'
import { NodeDrawing } from '../features/artifacts/ArtifactVisual'
import { drawingKindFor, visualToneFor } from '../features/artifacts/visual'
import type { AtlasNode } from '../features/artifacts/types'
import type { Job } from '../features/jobs/types'
import { TaskTable } from '../features/jobs/TaskTable'
import type { Member } from '../features/members/types'
import { formatFullDate } from '../lib/date'
import { totalTaskCount, totalQuota } from '../lib/usage'
import type { SkillSummary } from '../registry/types'

export function HomePage({ skills, jobs, members, currentMember, isAdmin, atlasNodes, navigate, onSkill, onJob, onNode }: {
  skills: SkillSummary[]
  jobs: Job[]
  members: Member[]
  currentMember: Member
  isAdmin: boolean
  atlasNodes: AtlasNode[]
  navigate: (view: View) => void
  onSkill: (skillId: string) => void
  onJob: (job: Job) => void
  onNode: (node: AtlasNode) => void
}) {
  const member = currentMember
  const quota = isAdmin ? totalQuota(members) : { used: member.used, limit: member.limit }
  const running = jobs.filter((job) => job.status === 'running' || job.status === 'waiting_confirmation').length
  const completed = jobs.filter((job) => job.status === 'completed').length
  return <section>
    <div className="page-heading home-heading"><div><p className="date-line">{formatFullDate()}</p><h1>你好，{member.name}</h1><p>从一个 Skill 开始，或查看团队今天留下的成果。</p></div><button className="button secondary desktop-heading-action" onClick={() => navigate('tasks')}>查看全部任务<ArrowUpRight size={16} /></button></div>
    <div className="metric-strip"><div><span>累计任务</span><strong>{totalTaskCount(isAdmin ? members : [member], jobs)}</strong><small>统一任务记录</small></div><div><span>进行与待确认</span><strong>{running}</strong><small>{running ? '有任务需要关注' : '队列已清空'}</small></div><div><span>已完成任务</span><strong>{completed}</strong><small>当前列表中的成果</small></div><div><span>{isAdmin ? '团队额度使用' : '我的额度使用'}</span><strong>{Math.round(quota.used / quota.limit * 100)}<em>%</em></strong><small>{quota.used} / {quota.limit} AI 点</small></div></div>
    <div className="section-block"><div className="section-title"><div><h2>快速开始</h2><p>由本地 Skill Registry 提供的已发布能力</p></div><button className="text-button" onClick={() => navigate(isAdmin ? 'skills' : 'projects')}>{isAdmin ? '管理 Skill' : '我的项目'}<ArrowRight size={14} /></button></div>
      <div className="skill-launch-list">{skills.map((skill) => <button key={skill.id} className="skill-launch" onClick={() => onSkill(skill.id)}><span className="launch-icon"><SkillGlyph icon={skill.icon} size={22} /></span><span className="launch-copy"><strong>{skill.displayName}</strong><small>{skill.description}</small></span><span className="launch-meta"><b>{skill.latestVersion.manifest.resources.estimated_quota} 点 / 次</b><small>v{skill.latestVersion.version}</small></span><span className="launch-action">打开<ArrowUpRight size={15} /></span></button>)}</div>
    </div>
    <div className="home-columns"><div className="section-block recent-block"><div className="section-title"><div><h2>最近任务</h2><p>所有成员的统一提交记录</p></div><button className="text-button" onClick={() => navigate('tasks')}>全部任务<ArrowRight size={14} /></button></div><TaskTable jobs={jobs.slice(0, 5)} onSelect={onJob} /></div>
      <aside className="home-aside"><div className="quota-panel"><div className="section-title"><div><h2>我的额度</h2><p>累计静态点数</p></div>{isAdmin && <button className="icon-button" onClick={() => navigate('usage')} aria-label="查看团队额度"><ArrowUpRight size={17} /></button>}</div><div className="quota-number"><strong>{member.used}</strong><span>/ {member.limit} AI 点</span></div><ProgressBar value={member.used / member.limit * 100} /><div className="quota-foot"><span>累计剩余 {member.limit - member.used} 点</span><span>不自动按月重置</span></div></div>
        <div className="atlas-mini"><div className="section-title"><div><h2>最近入库</h2><p>Detail Atlas</p></div><button className="icon-button" onClick={() => navigate('atlas')} aria-label="打开构造库"><ArrowUpRight size={17} /></button></div>{atlasNodes.slice(0, 3).map((node) => <button key={node.id} onClick={() => onNode(node)} className="atlas-mini-row"><span className="atlas-mini-thumb" data-tone={visualToneFor(node.id)}><NodeDrawing variant={node.variant} kind={drawingKindFor(node.id)} tone={visualToneFor(node.id)} /></span><span><strong>{node.name}</strong><small>{node.category} · {node.owner}</small></span><ChevronRight size={15} /></button>)}</div>
      </aside>
    </div>
  </section>
}
