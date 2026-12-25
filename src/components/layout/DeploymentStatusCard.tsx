import { useCallback, useState } from 'react'
import { createPortal } from 'react-dom'
import { CircleAlert, LoaderCircle, Rocket, RotateCw, ShieldCheck } from 'lucide-react'
import { detectDeploymentStatus, evaluateDeploymentStatus, type DeploymentStatus } from '../../app/deployment'
import { getRuntimeConfig } from '../../app/runtime-config'
import { Modal } from '../common/Modal'

export function DeploymentStatusCard({ teamMode }: { teamMode: boolean }) {
  const [open, setOpen] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState<DeploymentStatus>(() => evaluateDeploymentStatus(
    window.location,
    getRuntimeConfig().deploymentNetworkAccessible,
  ))

  const detect = useCallback(async () => {
    setChecking(true)
    setError('')
    try {
      const next = await detectDeploymentStatus(window.location)
      setStatus(next)
      if (next.deployed) setOpen(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '部署检测失败，请确认工作台服务可用后重试。')
    } finally {
      setChecking(false)
    }
  }, [])

  if (!teamMode || status.deployed) return null

  return <>
    <button type="button" className="demo-note deployment-note" onClick={() => { setOpen(true); void detect() }}>
      <Rocket size={16} />
      <span><strong>部署工作台</strong><small>团队访问与服务端配置</small></span>
    </button>
    {open && createPortal(<Modal title="部署工作台" eyebrow="Team · 团队访问与运行配置" onClose={() => setOpen(false)} wide>
      <div className="deployment-content">
        <div className="form-note deployment-notice" role="note">
          <ShieldCheck size={18} />
          <p>当前为本机运行，仅供这台电脑使用。若要让其他成员在自己的电脑上登录，请先完成团队部署，不要直接分享 localhost 地址。</p>
        </div>

        <section className="deployment-status" aria-live="polite" aria-busy={checking}>
          {checking ? <LoaderCircle className="spin" size={19} /> : <CircleAlert size={19} />}
          <div>
            <strong>{checking ? '正在重新检测团队访问条件…' : status.title}</strong>
            <p>{checking ? '正在读取最新服务端状态，请稍候。' : status.description}</p>
          </div>
        </section>
        {error && <p className="form-error" role="alert">{error}</p>}

        <ol className="deployment-steps">
          <li>
            <h3>本机测试</h3>
            <p>保持当前配置即可，通过 <code>http://localhost:7100</code> 使用。本机地址不会被视为团队部署，成员无法通过自己的电脑访问这个地址。</p>
          </li>
          <li>
            <h3>局域网或内部服务器</h3>
            <p>将工作台安装在一台持续运行的电脑或内部服务器上，在服务端项目根目录的 <code>.env</code> 中设置团队模式、监听地址、端口和数据目录。局域网通常使用 <code>ATELIER_HOST=0.0.0.0</code>，然后允许系统防火墙放行所选端口。成员通过服务器局域网 IP 与端口访问。</p>
          </li>
          <li>
            <h3>域名与 HTTPS 反向代理</h3>
            <p>需要跨网络或互联网访问时，为工作台配置固定域名、有效 HTTPS 证书和反向代理，将域名请求转发到工作台服务。此时后端可以继续监听 <code>127.0.0.1</code>，并设置 <code>ATELIER_COOKIE_SECURE=true</code>。请同时配置访问控制、备份与安全更新，不要把 SQLite 文件或数据目录直接暴露到公网。</p>
          </li>
        </ol>

        <section className="deployment-config">
          <h3>服务端环境变量示例</h3>
          <p>以下配置写在服务端项目根目录的 <code>.env</code>，不需要修改 React 或业务源代码。数据目录请换成服务器上的持久化绝对路径；如单独配置了数据库或文件路径，也要一并检查。</p>
          <pre><code>{`APP_MODE=team
ATELIER_HOST=0.0.0.0
ATELIER_PORT=7100
ATELIER_DATA_DIR=/srv/atelier/data
# 如已分别指定，则使用持久化绝对路径：
# ATELIER_DATABASE_PATH=/srv/atelier/data/atelier.sqlite
# ATELIER_STORAGE_DIR=/srv/atelier/data/files
# 使用 HTTPS 反向代理时启用：
# ATELIER_COOKIE_SECURE=true`}</code></pre>
          <p>保存后重启服务。生产运行使用：</p>
          <pre><code>{`npm run build
npm start`}</code></pre>
          <p>Worker 默认嵌入工作台服务，无需为基础部署另装一套 Worker。独立 Worker 属于进阶部署。请为团队入口保留固定地址，并同时备份 SQLite 数据库、成果文件目录和 API 密钥配置；不要只备份其中一项。</p>
        </section>

        <div className="modal-actions">
          <button type="button" className="button" onClick={() => setOpen(false)}>关闭</button>
          <button type="button" className="button primary" disabled={checking} onClick={() => { void detect() }}>
            <RotateCw size={16} className={checking ? 'spin' : ''} />{checking ? '正在检测' : '重新检测'}
          </button>
        </div>
      </div>
    </Modal>, document.body)}
  </>
}
