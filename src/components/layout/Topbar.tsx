import { useEffect, useRef } from 'react'
import { Bell, ChevronRight, Menu, Plus, Search } from 'lucide-react'
import { viewLabels } from '../../app/navigation'
import type { View } from '../../app/types'

export function Topbar({ view, query, unreadCount, onQuery, onSearch, onMenu, onNew, onNotifications }: {
  view: View
  query: string
  unreadCount: number
  onQuery: (query: string) => void
  onSearch: (query: string) => void
  onMenu: () => void
  onNew: () => void
  onNotifications: () => void
}) {
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); searchRef.current?.focus() }
    }
    document.addEventListener('keydown', focusSearch)
    return () => document.removeEventListener('keydown', focusSearch)
  }, [])
  return <header className="topbar"><div className="topbar-left"><button className="icon-button mobile-menu" onClick={onMenu} aria-label="打开导航"><Menu size={20} /></button><span className="breadcrumb">AI Workspace</span><ChevronRight size={13} /><strong>{viewLabels[view]}</strong><span className="topbar-route-code">/{view}</span></div>
    <div className="topbar-actions"><form role="search" className="global-search" onSubmit={(event) => { event.preventDefault(); onSearch(query) }}><button type="submit" className="global-search-submit" aria-label="提交搜索"><Search size={16} /></button><input ref={searchRef} value={query} onChange={(event) => onQuery(event.target.value)} placeholder="搜索当前任务、成果或节点" aria-label="搜索任务、成果或节点" /><kbd>⌘ K</kbd></form><button className="icon-button notification-button" onClick={onNotifications} aria-label={`通知${unreadCount ? `，${unreadCount} 条未读` : ''}`}><Bell size={18} />{unreadCount > 0 && <b>{unreadCount}</b>}</button><button className="button primary new-task-button" onClick={onNew}><Plus size={17} />新建任务</button></div>
  </header>
}
