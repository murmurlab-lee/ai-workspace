import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, KeyRound, ShieldCheck } from 'lucide-react'
import type { Member } from '../members/types'

export function AuthPage({ setupRequired = false, profileSetupRequired = false, currentUser = null, workspaceName, onLogin, onSetup, onProfileSetup }: {
  setupRequired?: boolean
  profileSetupRequired?: boolean
  currentUser?: Member | null
  workspaceName: string
  onLogin: (username: string, password: string) => Promise<void>
  onSetup: (input: { username: string; displayName: string; jobTitle: string; password: string; workspaceName: string }) => Promise<void>
  onProfileSetup: (input: { username: string; displayName: string; password: string }) => Promise<void>
}) {
  const memberSetup = profileSetupRequired && Boolean(currentUser)
  const [companyName, setCompanyName] = useState('')
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [jobTitle, setJobTitle] = useState('设计总监')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  useEffect(() => {
    if (!memberSetup) return
    setUsername('')
    setDisplayName('')
    setPassword('')
    setError('')
  }, [memberSetup])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    setPending(true)
    try {
      if (setupRequired) await onSetup({ username, displayName, jobTitle, password, workspaceName: companyName })
      else if (memberSetup) await onProfileSetup({ username, displayName, password })
      else await onLogin(username, password)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '登录失败，请重试。')
    } finally {
      setPending(false)
    }
  }

  const kicker = setupRequired ? 'INITIAL SETUP' : memberSetup ? 'WELCOME TO TEAM' : 'WELCOME BACK'
  const heading = setupRequired ? '创建超级管理员' : memberSetup ? '完成首次登录设置' : '登录团队工作区'
  const description = setupRequired
    ? '首次启动只需要创建一个管理员账号。完成后，安装入口会立即关闭。'
    : memberSetup
      ? '请填写姓名、登录用户名和新的登录密码。完成后即可进入工作区。'
      : '使用管理员分配的账号和密码登录。'

  return <main className="auth-shell">
    <section className="auth-intro">
      <div className="brand auth-brand"><span className="brand-mark"><i /><i /><i /><i /></span><div><strong>{setupRequired ? companyName.trim() || workspaceName : workspaceName}</strong><small>设计事务所工作台</small></div></div>
      <div className="auth-intro-copy"><span className="auth-kicker">ATELIER / TEAM WORKSPACE</span><h1>轻量化AI工作台</h1><p>由Mur Mur Lab设计事务所独立开发，开源共享，请勿商用。</p></div>
      <div className="auth-security"><ShieldCheck size={18} /><span>SQLite 持久化 · 项目级权限 · 私有会话</span></div>
    </section>
    <section className="auth-panel">
      <form className="auth-form" onSubmit={submit}>
        <div className="auth-form-icon"><KeyRound size={22} /></div>
        <span className="auth-kicker">{kicker}</span>
        <h2>{heading}</h2>
        <p>{description}</p>
        {setupRequired && <label className="field"><span>设计公司名称</span><input autoFocus required maxLength={60} value={companyName} onChange={(event) => setCompanyName(event.target.value)} placeholder="例如：Mur Mur Lab 设计事务所" autoComplete="organization" /></label>}
        {(setupRequired || memberSetup) && <label className="field"><span>姓名</span><input autoFocus={memberSetup} required maxLength={40} value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="例如：林然" autoComplete="name" /></label>}
        {setupRequired && <label className="field"><span>职位</span><input required maxLength={40} value={jobTitle} onChange={(event) => setJobTitle(event.target.value)} /></label>}
        <label className="field"><span>登录用户名</span><input autoFocus={!setupRequired && !memberSetup} required minLength={3} maxLength={32} value={username} onChange={(event) => setUsername(event.target.value)} placeholder="字母、数字或 _ . -" autoComplete="username" /></label>
        <label className="field"><span>{setupRequired || memberSetup ? '设置新密码' : '密码'}</span><input required minLength={8} maxLength={128} type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="至少 8 个字符" autoComplete={setupRequired || memberSetup ? 'new-password' : 'current-password'} /></label>
        {error && <div className="form-error" role="alert">{error}</div>}
        <button className="button primary auth-submit" disabled={pending} type="submit">{pending ? memberSetup ? '正在保存…' : '正在验证…' : setupRequired ? '创建并进入工作区' : memberSetup ? '保存并进入工作区' : '登录'}<ArrowRight size={16} /></button>
        <small className="auth-footnote">密码仅以带随机盐的 scrypt 哈希保存，登录 Cookie 不可被页面脚本读取。</small>
      </form>
    </section>
  </main>
}
