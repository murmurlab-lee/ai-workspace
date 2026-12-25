import { AlertCircle, Check, Clock3, LoaderCircle } from 'lucide-react'
import type { JobStatus } from '../../features/jobs/types'

const labels: Record<JobStatus, string> = {
  queued: '排队中',
  completed: '已完成',
  running: '运行中',
  waiting_confirmation: '待确认',
  failed: '失败',
}

export function StatusBadge({ status }: { status: JobStatus }) {
  const icon = status === 'completed'
    ? <Check size={12} />
    : status === 'queued'
      ? <Clock3 size={12} />
      : status === 'running'
        ? <LoaderCircle size={12} className="spin" />
        : status === 'waiting_confirmation'
          ? <Clock3 size={12} />
          : <AlertCircle size={12} />
  return <span className={`status status-${labels[status]}`}>{icon}{labels[status]}</span>
}
