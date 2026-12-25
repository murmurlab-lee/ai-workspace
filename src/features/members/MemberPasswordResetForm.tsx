import { useState, type FormEvent } from 'react'
import { AlertCircle, Check, Copy, KeyRound, LoaderCircle, ShieldCheck } from 'lucide-react'
import type { Member } from './types'
import { formatMemberShare } from './share'

export function MemberPasswordResetForm({ member, onCancel, onSubmit }: {
  member: Member
  onCancel: () => void
  onSubmit: (password: string) => Promise<void>
}) {
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [pending, setPending] = useState(false)
  const [complete, setComplete] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    if (password.length < 8) { setError('新密码至少需要 8 个字符。'); return }
    if (password !== confirmation) { setError('两次输入的新密码不一致。'); return }
    setPending(true)
    try {
      await onSubmit(password)
      setComplete(true)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '密码重置失败，请稍后重试。')
    } finally {
      setPending(false)
    }
  }

  const copyShare = async () => {
    if (!member.username) { setError('该成员没有登录用户名，无法复制登录信息。'); return }
    try {
      await navigator.clipboard.writeText(formatMemberShare(member.username, password, '新密码'))
      setCopied(true)
      setError('')
    } catch {
      setError('浏览器未允许复制，请检查剪贴板权限后重试。')
    }
  }

  if (complete) return <div className="task-form">
    <div className="form-note"><ShieldCheck size={16} /><span>已为 {member.name} 设置新密码，全部旧会话已退出。姓名、角色和项目权限保持不变。</span></div>
    <p className="field-help">请复制登录信息，并通过安全渠道发给成员。关闭此窗口后，新密码不会在工作台中显示或保存为明文。</p>
    {error && <div className="form-error" role="alert"><AlertCircle size={15} />{error}</div>}
    <div className="modal-actions">
      <button type="button" className="button secondary" onClick={onCancel}>完成</button>
      <button type="button" className="button primary" onClick={() => { void copyShare() }}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? '已复制' : '复制登录信息'}</button>
    </div>
  </div>

  return <form className="task-form" onSubmit={submit}>
    <div className="form-note"><KeyRound size={16} /><span>为 {member.name} 设置新密码。重置后，该成员的所有已登录会话将立即退出，原密码同时失效。</span></div>
    <label className="field"><span>新密码</span><input autoFocus required minLength={8} maxLength={128} type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" /><small className="field-help">至少 8 个字符，最多 128 个字符。</small></label>
    <label className="field"><span>确认新密码</span><input required minLength={8} maxLength={128} type="password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="new-password" /></label>
    {error && <div className="form-error" role="alert"><AlertCircle size={15} />{error}</div>}
    <div className="modal-actions">
      <button type="button" className="button secondary" disabled={pending} onClick={onCancel}>取消</button>
      <button type="submit" className="button primary" disabled={pending}>{pending && <LoaderCircle className="spin" size={15} />}{pending ? '正在重置…' : '确认重置密码'}</button>
    </div>
  </form>
}
