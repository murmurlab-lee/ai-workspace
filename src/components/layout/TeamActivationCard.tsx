import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, LoaderCircle } from 'lucide-react'
import { useNavigate } from 'react-router'
import { activateTeamWorkspace, waitForTeamMode } from '../../app/team-activation'
import { getRuntimeConfig } from '../../app/runtime-config'
import { ConfirmDialog } from '../common/ConfirmDialog'

export function TeamActivationCard() {
  const navigate = useNavigate()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  if (!getRuntimeConfig().teamSwitchAvailable) return null

  const activate = async () => {
    setConfirmOpen(false)
    setPending(true)
    setError('')
    try {
      await activateTeamWorkspace()
      // 仅更新 React 路由，不在进程即将退出时请求新的 HTML 和主脚本。
      navigate('/?workspace-switch=team', { replace: true })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Team 启动失败，请查看终端日志。')
      setPending(false)
    }
  }

  return <div className="team-activation">
    <button type="button" className="team-activation-card" disabled={pending} aria-busy={pending} onClick={() => { setError(''); setConfirmOpen(true) }}>
      <span className="team-activation-icon">{pending ? <LoaderCircle className="spin" size={19} /> : <ArrowUpRight size={20} />}</span>
      <span>
        <strong>{pending ? '正在配置并重启…' : '点击启动工作台'}</strong>
        <small>{pending ? '正在等待 Team 服务恢复，请不要关闭窗口。' : '将进入Team使用模式'}</small>
      </span>
    </button>
    {error && <p className="team-activation-error" role="alert">{error}</p>}
    {confirmOpen && <ConfirmDialog
      title="启动 Team 工作台"
      description="将保存本机 Team 配置并自动重启。Demo 项目、成员、成果和虚拟 API 不会迁入；原 Demo 数据会保留。重启后请创建超级管理员。"
      confirmLabel="启动并重启"
      onCancel={() => setConfirmOpen(false)}
      onConfirm={() => { void activate() }}
    />}
  </div>
}


export function TeamActivationPending() {
  const [error, setError] = useState('')
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    void waitForTeamMode({ reload: () => window.location.replace('/') }).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : 'Team 启动失败，请查看终端日志。')
    })
  }, [])

  return <main className="auth-status">
    <LoaderCircle className={error ? '' : 'spin'} size={28} />
    <h1>正在启动 Team 工作台</h1>
    <p>{error || '配置已保存，服务正在重启。业务页面已暂停，检测到 Team 后会自动进入工作台。'}</p>
    {error && <button className="button primary" onClick={() => window.location.replace('/')}>返回工作台</button>}
  </main>
}
