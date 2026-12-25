import { ChevronRight, Search } from 'lucide-react'
import { SkillGlyph } from '../../components/common/SkillGlyph'
import { StatusBadge } from '../../components/common/StatusBadge'
import { formatDateTime } from '../../lib/date'
import type { Job } from './types'

export function TaskTable({ jobs, onSelect }: { jobs: Job[]; onSelect: (job: Job) => void }) {
  if (!jobs.length) return <div className="empty-state"><Search size={24} /><h3>没有匹配的任务</h3><p>调整关键词或筛选条件后再试。</p></div>
  return <div className="table-wrap"><table className="data-table task-table"><thead><tr><th>任务</th><th>提交人</th><th>状态</th><th>提交时间</th><th>用量</th><th><span className="sr-only">查看</span></th></tr></thead>
    <tbody>{jobs.map((job) => <tr key={job.id}>
      <td><button className="task-name" onClick={() => onSelect(job)}><span className="table-skill-icon"><SkillGlyph icon={job.manifestSnapshot.icon} size={17} /></span><span><strong>{job.title}</strong><small>{job.id} · {job.manifestSnapshot.short_name}</small></span></button></td>
      <td>{job.owner}</td><td><StatusBadge status={job.status} /></td><td className="muted-cell">{formatDateTime(job.createdAt)}</td>
      <td className="number-cell">{job.cost ? `${job.cost} 点` : '—'}</td><td><button className="row-action" onClick={() => onSelect(job)} aria-label={`查看 ${job.title}`}><ChevronRight size={17} /></button></td>
    </tr>)}</tbody></table></div>
}
