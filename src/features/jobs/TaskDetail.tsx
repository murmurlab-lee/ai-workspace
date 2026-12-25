import { useState } from 'react'
import { AlertCircle, ArrowRight, AtSign, Box, Boxes, CheckCircle2, Circle, Clock3, FileSpreadsheet, LoaderCircle, Presentation, RotateCcw, Send } from 'lucide-react'
import { ProgressBar } from '../../components/common/ProgressBar'
import { StatusBadge } from '../../components/common/StatusBadge'
import { formatDateTime } from '../../lib/date'
import type { Artifact } from '../artifacts/types'
import type { ActivityRecord } from '../activity/types'
import type { MentionNotification } from '../collaboration/types'
import type { Member } from '../members/types'
import type { Project } from '../projects/types'
import type { Job } from './types'

export function TaskDetail({ job, artifacts, projectMembers, allMembers, notifications, activities, projects, canMove, queuePosition, queueLimit, onRetry, onConfirm, onArtifact, onAtlas, onMention, onSetCompletionNotifications, onMoveProject, hideExecution = false }: {
  job: Job
  artifacts: Artifact[]
  projectMembers: Member[]
  allMembers: Member[]
  notifications: MentionNotification[]
  activities: ActivityRecord[]
  projects: Project[]
  canMove: boolean
  queuePosition: number | null
  queueLimit: number
  onRetry: () => void
  onConfirm: () => void
  onArtifact: (artifact: Artifact) => void
  onAtlas: () => void
  onMention: (memberIds: string[]) => void
  onSetCompletionNotifications: (memberIds: string[]) => void
  onMoveProject: (projectId: string) => void
  hideExecution?: boolean
}) {
  const manifest = job.manifestSnapshot
  const gate = job.pendingGate
  const [selectedMembers, setSelectedMembers] = useState<string[]>(job.completionNotifyIds ?? [])
  const completed = job.status === 'completed'
  const notifiedNames = Array.from(new Set(notifications.map((notification) => notification.recipientId))).map((id) => allMembers.find((member) => member.id === id)?.name ?? id)
  const timeline = [
    ...job.events.map((event) => ({ id: event.id, message: event.message, actor: '系统', time: event.time })),
    ...activities.map((activity) => ({ id: activity.id, message: activity.message, actor: activity.actorName, time: activity.createdAt })),
  ].sort((a, b) => b.time.localeCompare(a.time)).slice(0, 10)
  return <div className="task-detail">
    {!hideExecution && <>
      <div className="task-detail-status"><StatusBadge status={job.status} /><span>{formatDateTime(job.createdAt)}</span></div>
      {job.status === 'queued' && <div className="queued-panel"><Clock3 size={19} /><div><strong>等待 {job.queueProviderName ?? 'API'} 执行名额</strong><p>当前排在第 {queuePosition ?? '—'} 位 · 此队列最大并发 {queueLimit}。前面的任务完成后会自动启动，无需重复提交。</p></div></div>}
      {job.status === 'running' && <div className="running-panel"><div><span>{job.currentStep}</span><strong>{job.progress}%</strong></div><ProgressBar value={job.progress} /><small>{job.queueProviderName ?? '本地 Registry'} · 测试任务会自动推进；刷新后会从已保存阶段继续。</small></div>}
      {job.status === 'waiting_confirmation' && gate && <div className="confirm-panel"><AlertCircle size={19} /><div><strong>{gate.title}</strong><p>{gate.description}</p><button className="button primary" onClick={onConfirm}>{gate.confirm_label}<ArrowRight size={15} /></button></div></div>}
      {job.status === 'failed' && <div className="failed-panel"><AlertCircle size={18} /><div><strong>{job.currentStep}</strong><p>正式环境会在此展示完整错误日志与失败阶段。测试环境可直接模拟重试。</p><button className="button secondary" onClick={onRetry}><RotateCcw size={15} />重新运行</button></div></div>}
    </>}
    <dl className="task-meta"><div><dt>提交成员</dt><dd>{job.owner}</dd></div><div><dt>所属项目</dt><dd>{job.project}</dd></div><div><dt>Skill 版本</dt><dd>v{manifest.version}</dd></div><div><dt>执行资源</dt><dd>{job.queueProviderName ?? '按当前路由分配'}</dd></div><div><dt>额度</dt><dd>{job.cost ? `${job.cost} AI 点` : ['queued', 'running', 'waiting_confirmation'].includes(job.status) ? `预占 ${manifest.resources.estimated_quota} AI 点` : '尚未结算'}</dd></div></dl>
    {canMove && <div className="detail-section"><label className="field"><span>任务归属项目</span><select value={job.projectId ?? ''} onChange={(event) => { if (event.target.value) onMoveProject(event.target.value) }}><option value="" disabled>选择项目空间</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label></div>}
    {!hideExecution && <div className="detail-section"><h3>输入摘要</h3><p className="input-summary">{job.summary}</p></div>}
    <div className="detail-section mention-section"><div className="detail-section-head"><h3><AtSign size={15} />{completed ? '@ 项目成员' : '完成后 @ 项目成员'}</h3><span>无需留言</span></div>
      {notifiedNames.length > 0 && <p className="mention-receipt">已 @：{notifiedNames.join('、')} · {notifications.some((notification) => notification.trigger === 'completion') ? '包含完成后自动提醒' : '手动提醒'} · {notifications.every((notification) => notification.readAt) ? '全部已读' : '有待读提醒'}</p>}
      {!completed && job.completionNotifyIds?.length ? <p className="mention-receipt">已保存完成后自动 @ 设置，任务完成时将发送提醒。</p> : null}
      {projectMembers.length ? <><div className="mention-member-grid">{projectMembers.map((member) => <label className="check-row" key={member.id}><input type="checkbox" checked={selectedMembers.includes(member.id)} onChange={(event) => setSelectedMembers((current) => event.target.checked ? [...current, member.id] : current.filter((id) => id !== member.id))} /><span><strong>{member.name}</strong><small>{member.role}</small></span></label>)}</div><button className="button secondary full-button" disabled={!selectedMembers.length} onClick={() => completed ? onMention(selectedMembers) : onSetCompletionNotifications(selectedMembers)}><Send size={15} />{completed ? '发送 @ 提醒' : '保存完成后提醒'}</button></> : <p className="field-help">当前项目没有其他可提醒的成员。</p>}
    </div>
    {!hideExecution && <div className="detail-section"><h3>执行阶段</h3><ol className="step-list">{manifest.workflow.map((step, index) => {
      const done = job.status === 'completed' || index < job.currentStepIndex
      const active = job.status === 'running' && index === job.currentStepIndex
      const waiting = job.status === 'waiting_confirmation' && index === job.currentStepIndex
      return <li key={step.id} className={done ? 'done' : active || waiting ? 'active' : ''}>{done ? <CheckCircle2 size={17} /> : active ? <LoaderCircle size={17} className="spin" /> : waiting ? <Clock3 size={17} /> : <Circle size={17} />}<span>{step.title}</span>{done && <small>完成</small>}</li>
    })}</ol></div>}
    <div className="detail-section"><div className="detail-section-head"><h3>操作记录</h3><span>系统与成员操作</span></div><div className="activity-list compact">{timeline.map((item) => <div className="activity-row" key={item.id}><span>{item.actor}</span><p>{item.message}</p><small>{formatDateTime(item.time)}</small></div>)}</div></div>
    {!hideExecution && <div className="detail-section"><div className="detail-section-head"><h3>成果</h3><span>{artifacts.length} 个已登记文件</span></div>{artifacts.length ? <div className="output-list">{artifacts.map((artifact) => <button key={artifact.id} onClick={() => onArtifact(artifact)}><span className="output-icon">{artifact.type === 'excel' ? <FileSpreadsheet size={18} /> : artifact.type === 'html' ? <Presentation size={18} /> : <Box size={18} />}</span><span><strong>{artifact.file.fileName}</strong><small>{artifact.type.toUpperCase()} · {artifact.size}</small></span><ArrowRight size={15} /></button>)}</div> : <div className="no-output"><Clock3 size={17} />任务完成后，成果会自动出现在这里。</div>}{manifest.extensions?.atlas?.enabled && job.status === 'completed' && <button className="button secondary full-button" onClick={onAtlas}><Boxes size={16} />在 Detail Atlas 中查看</button>}</div>}
  </div>
}
