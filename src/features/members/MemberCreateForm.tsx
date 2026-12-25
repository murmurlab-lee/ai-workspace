import { useState, type FormEvent } from 'react'
import { Check, Copy, UserPlus } from 'lucide-react'
import type { CreateServerMemberInput } from '../projects/server-repository'
import { formatMemberShare } from './share'

export function MemberCreateForm({ demoMode = false, canCreateAdmin, onCancel, onSubmit }: {
  demoMode?: boolean
  canCreateAdmin: boolean
  onCancel: () => void
  onSubmit: (input: CreateServerMemberInput) => Promise<void>
}) {
  const [displayName, setDisplayName] = useState('')
  const [username, setUsername] = useState('')
  const [jobTitle, setJobTitle] = useState('设计成员')
  const [password, setPassword] = useState('')
  const [accessRole, setAccessRole] = useState<'admin' | 'member'>('member')
  const [pending, setPending] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')

  const copyShare = async () => {
    if (!username.trim() || !password) {
      setError('请先填写登录用户名和初始密码，再复制分享。')
      return
    }
    try {
      await navigator.clipboard.writeText(formatMemberShare(username, password))
      setCopied(true)
      setError('')
    } catch {
      setError('浏览器未允许复制，请检查剪贴板权限后重试。')
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setPending(true)
    setError('')
    try {
      await onSubmit({ displayName, username, jobTitle, password, accessRole })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '成员创建失败。')
    } finally {
      setPending(false)
    }
  }

  return <form className="task-form" onSubmit={submit}>
    <div className="form-note"><UserPlus size={16} /><span>{demoMode ? 'Demo 将创建仅保存在当前浏览器的虚拟成员；登录名和初始密码只用于体验，不会创建真实登录账号。' : '创建账号后，把用户名和初始密码安全地交给成员。成员可以通过分配的项目空间开始工作。'}</span></div>
    <label className="field"><span>姓名</span><input autoFocus required maxLength={40} value={displayName} onChange={(event) => setDisplayName(event.target.value)} /></label>
    <label className="field"><span>登录用户名</span><input required minLength={3} maxLength={32} value={username} onChange={(event) => { setUsername(event.target.value); setCopied(false) }} autoComplete="off" /><small className="field-help">3–32 位字母、数字、点、下划线或连字符。</small></label>
    <label className="field"><span>职位</span><input required maxLength={40} value={jobTitle} onChange={(event) => setJobTitle(event.target.value)} /></label>
    <label className="field"><span>初始密码</span><input required minLength={8} maxLength={128} type="password" value={password} onChange={(event) => { setPassword(event.target.value); setCopied(false) }} autoComplete="new-password" /></label>
    <label className="field"><span>账号角色</span><select value={accessRole} disabled={!canCreateAdmin} onChange={(event) => setAccessRole(event.target.value as 'admin' | 'member')}><option value="member">成员</option><option value="admin">管理员</option></select><small className="field-help">{canCreateAdmin ? '超级管理员可以创建管理员或普通成员。' : '普通管理员只能创建普通成员。'}</small></label>
    {error && <div className="form-error" role="alert">{error}</div>}
    <div className="modal-actions member-create-actions"><button type="button" className="button secondary" onClick={() => { void copyShare() }}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? '已复制' : '复制分享'}</button><div><button type="button" className="button secondary" onClick={onCancel}>取消</button><button className="button primary" disabled={pending} type="submit">{pending ? '正在创建…' : demoMode ? '创建演示成员' : '创建账号'}</button></div></div>
  </form>
}
