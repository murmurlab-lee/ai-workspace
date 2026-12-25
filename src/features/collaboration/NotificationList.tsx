import { useState } from 'react'
import { ArrowRight, AtSign, Bell, CheckCheck } from 'lucide-react'
import { formatDateTime } from '../../lib/date'
import type { MentionNotification } from './types'

export function NotificationList({ notifications, onOpen, onMarkAllRead }: {
  notifications: MentionNotification[]
  onOpen: (notification: MentionNotification) => void
  onMarkAllRead: () => void
}) {
  const [filter, setFilter] = useState<'all' | 'unread'>('all')
  const filtered = notifications.filter((notification) => filter === 'all' || !notification.readAt)
  const groups = Array.from(filtered.reduce((map, notification) => {
    const key = `${notification.jobId}:${notification.senderId}`
    const group = map.get(key) ?? { latest: notification, count: 0, unread: 0 }
    group.count += 1
    group.unread += notification.readAt ? 0 : 1
    if (notification.createdAt > group.latest.createdAt) group.latest = notification
    map.set(key, group)
    return map
  }, new Map<string, { latest: MentionNotification; count: number; unread: number }>()).values())
  return <div>
    <div className="notification-tools"><div className="tab-row"><button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>全部 {notifications.length}</button><button className={filter === 'unread' ? 'active' : ''} onClick={() => setFilter('unread')}>未读 {notifications.filter((notification) => !notification.readAt).length}</button></div><button className="text-button" disabled={!notifications.some((notification) => !notification.readAt)} onClick={onMarkAllRead}><CheckCheck size={15} />全部已读</button></div>
    {!groups.length ? <div className="empty-state notification-empty"><Bell size={25} /><h3>{filter === 'unread' ? '没有未读提醒' : '暂无 @ 提醒'}</h3><p>任务成员 @ 你后，提醒会出现在这里。</p></div> : <div className="notification-list">{groups.map(({ latest, count, unread }) => <button key={`${latest.jobId}:${latest.senderId}`} className={`notification-row ${unread ? '' : 'read'}`} onClick={() => onOpen(latest)}>
      <span className="notification-icon"><AtSign size={18} /></span><span><strong>{latest.trigger === 'completion' ? `${latest.senderName} 的任务完成后自动 @ 了你` : `${latest.senderName} 在任务中 @ 了你`}</strong><b>{latest.jobTitle}</b><small>{latest.projectName} · {formatDateTime(latest.createdAt)}{count > 1 ? ` · ${count} 条相似提醒已折叠` : ''}</small></span>{unread > 0 && <i aria-label={`${unread} 条未读`} />}<ArrowRight size={16} />
    </button>)}</div>}
  </div>
}
