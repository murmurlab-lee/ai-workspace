import { useEffect, useState, type FormEvent } from 'react'
import { AlertCircle, Check, CheckCircle2, Cloud, Copy, Database, FolderCheck, HardDrive, Info, LoaderCircle, RefreshCw, Save, ShieldCheck } from 'lucide-react'
import { apiClient } from '../api/client'
import { clearPendingStorageDirectory, readPendingStorageDirectory, waitForStorageDirectory, writePendingStorageDirectory } from '../app/storage-settings'
import { ConfirmDialog } from '../components/common/ConfirmDialog'
import { Modal } from '../components/common/Modal'

type DirectoryStatus = 'ready' | 'not_created' | 'unavailable'

interface StorageSettings {
  driver: 'local'
  storagePath: string
  storageRoot: string
  databasePath: string
  maxTotalBytes: number
  directoryStatus: DirectoryStatus
  configurationAvailable: boolean
  fileCount: number
  usedBytes: number
  pendingUploads: number
}

interface SaveSettingsResponse {
  restarting: boolean
  targetPath?: string
  settings?: StorageSettings
  message: string
}

const demoSettings: StorageSettings = {
  driver: 'local',
  storagePath: 'D:\\AtelierDemo\\storage\\files',
  storageRoot: 'D:\\AtelierDemo\\storage',
  databasePath: 'D:\\AtelierDemo\\storage\\atelier-demo.sqlite',
  maxTotalBytes: 2 * 1024 ** 3,
  directoryStatus: 'ready',
  configurationAvailable: true,
  fileCount: 6,
  usedBytes: 18.4 * 1024 ** 2,
  pendingUploads: 0,
}

const statusLabels: Record<DirectoryStatus, string> = {
  ready: '可读写',
  not_created: '尚未创建',
  unavailable: '不可用',
}

function formatBytes(value: number) {
  if (value < 1024) return `${Math.round(value)} B`
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MB`
  return `${(value / 1024 ** 3).toFixed(2)} GB`
}

function looksAbsolute(path: string) {
  return /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith('\\\\') || path.startsWith('/')
}

export function StorageManagementPage({ teamMode }: { teamMode: boolean }) {
  const [settings, setSettings] = useState<StorageSettings | null>(teamMode ? null : demoSettings)
  const [path, setPath] = useState(teamMode ? '' : demoSettings.storagePath)
  const [consoleKey, setConsoleKey] = useState('')
  const [loading, setLoading] = useState(teamMode)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [ossOpen, setOssOpen] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [copied, setCopied] = useState('')

  useEffect(() => {
    if (!teamMode) return
    let active = true
    const pendingTarget = readPendingStorageDirectory()
    void apiClient.request<StorageSettings>('/storage/settings').then(async (result) => {
      if (!active) return
      setSettings(result)
      setPath(result.storagePath)
      setLoading(false)
      if (!pendingTarget) return
      if (result.storagePath === pendingTarget) {
        clearPendingStorageDirectory()
        setError('')
        setNotice('存储目录已更新，工作台重启完成。')
        return
      }
      // Vite 重启会自动刷新页面；从会话状态恢复等待，避免反馈凭空消失。
      setSaving(true)
      setError('')
      setNotice('工作台正在应用新目录，请稍候…')
      try {
        await waitForStorageDirectory(pendingTarget, {
          reload: () => window.location.replace('/storage'),
        })
      } catch (reason) {
        clearPendingStorageDirectory()
        if (active) setError(reason instanceof Error ? reason.message : '存储目录重启失败，请重试。')
      } finally {
        if (active) setSaving(false)
      }
    }).catch((reason: unknown) => {
      if (!active) return
      clearPendingStorageDirectory()
      setSaving(false)
      setError(reason instanceof Error ? reason.message : '无法读取存储配置。')
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [teamMode])

  const updateNotice = (message: string) => {
    setError('')
    setNotice(message)
  }

  const copyPath = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(label)
      window.setTimeout(() => setCopied(''), 1800)
    } catch {
      setError('浏览器未允许复制，请选中路径后手动复制。')
    }
  }

  const testPath = async () => {
    const target = path.trim()
    setError('')
    setNotice('')
    if (!looksAbsolute(target)) {
      setError('请输入绝对路径，例如 D:\\AtelierData\\files。')
      return
    }
    if (!teamMode) {
      updateNotice('模拟检测通过。Demo 不会创建目录，也不会执行真实写入。')
      return
    }
    if (!consoleKey.trim()) {
      setError('请输入启动终端中显示的本机控制台授权码。')
      return
    }
    setTesting(true)
    try {
      const result = await apiClient.request<{ message: string }>('/storage/settings/test', {
        method: 'POST', headers: { 'X-Atelier-Console-Key': consoleKey.trim() }, body: JSON.stringify({ path: target }),
      })
      setPath(target)
      updateNotice(result.message)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '路径检测失败。')
    } finally {
      setTesting(false)
    }
  }

  const saveDirectory = async () => {
    if (!settings) return
    const target = path.trim()
    setConfirmOpen(false)
    setError('')
    setNotice('')
    if (!teamMode) {
      setSettings({ ...settings, storagePath: target, directoryStatus: 'ready' })
      setPath(target)
      updateNotice('模拟目录已保存到当前页面。Demo 不会创建目录、写入配置或重启服务。')
      return
    }
    if (!consoleKey.trim()) {
      setError('请输入启动终端中显示的本机控制台授权码。')
      return
    }
    setSaving(true)
    try {
      const result = await apiClient.request<SaveSettingsResponse>('/storage/settings', {
        method: 'PUT', headers: { 'X-Atelier-Console-Key': consoleKey.trim() }, body: JSON.stringify({ path: target }),
      })
      if (result.restarting && result.targetPath) {
        writePendingStorageDirectory(result.targetPath)
        setNotice('配置已保存，正在等待工作台重启…')
        try {
          await waitForStorageDirectory(result.targetPath, {
            reload: () => window.location.replace('/storage'),
          })
        } catch (reason) {
          clearPendingStorageDirectory()
          throw reason
        }
        return
      }
      if (result.settings) {
        setSettings(result.settings)
        setPath(result.settings.storagePath)
      }
      updateNotice(result.message)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '存储目录保存失败。')
    } finally {
      setSaving(false)
    }
  }

  const requestSave = (event: FormEvent) => {
    event.preventDefault()
    if (!settings || saving || testing) return
    const target = path.trim()
    setError('')
    setNotice('')
    if (!looksAbsolute(target)) {
      setError('请输入绝对路径，例如 D:\\AtelierData\\files。')
      return
    }
    if (teamMode && target !== settings.storagePath && (settings.fileCount > 0 || settings.pendingUploads > 0)) {
      setError(`当前已有 ${settings.fileCount} 个成果文件和 ${settings.pendingUploads} 个待完成上传，不能直接换目录。请先备份并迁移文件。`)
      return
    }
    if (teamMode && target !== settings.storagePath) {
      setConfirmOpen(true)
      return
    }
    void saveDirectory()
  }

  if (loading) return <div className="empty-state"><HardDrive size={25} /><h3>正在读取存储管理</h3><p>获取本机目录、文件统计与写入状态…</p></div>
  if (!settings) return <div className="storage-load-error"><AlertCircle size={22} /><h2>无法读取存储配置</h2><p>{error || '请确认当前账号是管理员，并重新打开页面。'}</p></div>

  const changed = path.trim() !== settings.storagePath
  const migrationBlocked = teamMode && changed && (settings.fileCount > 0 || settings.pendingUploads > 0)
  const busy = testing || saving

  return <section className="storage-management-page">
    <div className="page-heading"><div><h1>存储管理</h1><p>查看文件与数据库的位置，管理工作台的本地存储目录。</p></div><span className="storage-driver-badge"><HardDrive size={16} />本地存储</span></div>

    <div className="integration-disclaimer"><ShieldCheck size={19} /><div><strong>{teamMode ? '当前显示服务端真实配置' : '当前为 Demo 模拟存储信息'}</strong><p>{teamMode ? '路径检测会在服务端真实创建目录并验证读写权限。完整服务器路径仅管理员可见；修改文件目录不会移动 SQLite 数据库。' : '以下地址、文件数和用量仅用于演示。检测与保存不会创建目录、修改配置或重启服务。'}</p></div></div>

    <div className="integration-summary storage-summary"><div><span>成果文件</span><strong>{settings.fileCount}</strong><small>{settings.pendingUploads} 个待完成上传</small></div><div><span>已用空间</span><strong>{formatBytes(settings.usedBytes)}</strong><small>按已归档文件统计</small></div><div><span>容量上限</span><strong>{formatBytes(settings.maxTotalBytes)}</strong><small>本地存储总容量限制</small></div><div><span>目录状态</span><strong className={`storage-status-${settings.directoryStatus}`}>{statusLabels[settings.directoryStatus]}</strong><small>{teamMode ? '服务端实时检查' : '模拟状态'}</small></div></div>

    <section className="storage-paths" aria-labelledby="storage-paths-title">
      <div className="section-title"><div><h2 id="storage-paths-title">当前存储位置</h2><p>文件与数据库分别存放；复制路径后可在本机文件管理器中打开。</p></div></div>
      <div className="storage-path-row"><span className="storage-path-icon"><HardDrive size={18} /></span><div><span>成果与任务文件目录</span><code>{settings.storagePath}</code></div><button className="button secondary" onClick={() => { void copyPath('files', settings.storagePath) }}>{copied === 'files' ? <Check size={14} /> : <Copy size={14} />}{copied === 'files' ? '已复制' : '复制路径'}</button></div>
      <div className="storage-path-row"><span className="storage-path-icon"><Database size={18} /></span><div><span>SQLite 数据库</span><code>{settings.databasePath}</code></div><button className="button secondary" onClick={() => { void copyPath('database', settings.databasePath) }}>{copied === 'database' ? <Check size={14} /> : <Copy size={14} />}{copied === 'database' ? '已复制' : '复制路径'}</button></div>
    </section>

    <div className="storage-settings-grid">
      <section className="storage-local-settings" aria-labelledby="local-storage-title">
        <div className="section-title"><div><h2 id="local-storage-title">本地目录设置</h2><p>{teamMode ? '保存新目录后，由本机启动器自动重启生效。' : '体验目录检测与保存流程，不影响真实环境。'}</p></div><FolderCheck size={19} /></div>
        <form className="task-form" onSubmit={requestSave}>
          <label className="field"><span>文件存储绝对路径</span><input value={path} disabled={busy} onChange={(event) => { setPath(event.target.value); setNotice(''); setError('') }} placeholder="D:\AtelierData\files" spellCheck={false} /><small className="field-help">必须位于专用存储根目录内：<code>{settings.storageRoot}</code>。重定向或符号链接不能指向该根目录之外。</small></label>
          {teamMode && <label className="field"><span>本机控制台授权码</span><input type="password" value={consoleKey} disabled={busy} onChange={(event) => { setConsoleKey(event.target.value); setError('') }} placeholder="从启动工作台的终端复制" autoComplete="off" spellCheck={false} /><small className="field-help">每次启动都会更换，只保留在当前页面内存中。远程管理员仅凭登录 Cookie 不能检测或修改目录。</small></label>}
          {migrationBlocked && <div className="storage-protection"><Info size={16} /><span>已有文件或待完成上传时不能直接切换目录。自动迁移不在当前版本范围内，原目录和数据库记录保持不变。</span></div>}
          {!teamMode || settings.configurationAvailable ? null : <div className="storage-protection"><Info size={16} /><span>当前启动入口不支持受控重启。请通过 npm run dev 或 npm start 启动后再保存。</span></div>}
          <div className="storage-form-actions"><button type="button" className="button secondary" disabled={busy} onClick={() => { void testPath() }}>{testing ? <LoaderCircle className="spin" size={15} /> : <FolderCheck size={15} />}{testing ? '正在检测…' : '检测路径'}</button><button type="submit" className="button primary" disabled={busy || migrationBlocked || (teamMode && !settings.configurationAvailable)}>{saving ? <LoaderCircle className="spin" size={15} /> : changed ? <Save size={15} /> : <RefreshCw size={15} />}{saving ? '正在保存并等待重启…' : changed ? '保存并重启' : '保存当前路径'}</button></div>
        </form>
      </section>

      <section className="storage-oss-settings" aria-labelledby="oss-storage-title">
        <div className="section-title"><div><h2 id="oss-storage-title">OSS 线上存储</h2><p>预留接入说明，当前版本不提供实际上传或切换。</p></div><Cloud size={19} /></div>
        <div className="storage-oss-description"><span className="storage-reserved-badge">预留能力</span><p>对象存储适合多人部署、集中备份与跨设备访问。接入需要修改服务端存储实现，不只是填写 Bucket 和密钥。</p><button className="button secondary" onClick={() => setOssOpen(true)}><Cloud size={15} />查看 OSS 接入说明</button></div>
      </section>
    </div>

    {(notice || error) && <div className={error ? 'form-error storage-feedback' : 'storage-feedback storage-feedback-success'} role={error ? 'alert' : 'status'}>{error ? <AlertCircle size={17} /> : <CheckCircle2 size={17} />}<span>{error || notice}</span></div>}

    {confirmOpen && <ConfirmDialog title="更改本地存储目录" description={`将文件目录从“${settings.storagePath}”改为“${path.trim()}”。工作台会自动重启；SQLite 数据库仍保留在原位置。已有文件不会自动迁移。`} confirmLabel="保存并重启" onCancel={() => setConfirmOpen(false)} onConfirm={saveDirectory} />}

    {ossOpen && <Modal title="OSS 线上存储接入说明" eyebrow="预留能力 · 当前不会修改配置" onClose={() => setOssOpen(false)} wide><div className="storage-oss-modal"><div className="form-note"><Info size={17} /><span>这里只说明后续改造范围。点击或关闭本弹窗都不会连接 OSS、修改配置或上传文件。</span></div><h3>需要回到代码完成的改造</h3><ol><li><strong>存储适配器</strong><span>在现有本地文件服务之外实现 OSS Adapter，统一准备上传、完成校验和授权下载接口。</span></li><li><strong>Bucket 与凭据</strong><span>配置服务商、Bucket、地域和访问凭据；密钥只能保存在服务端环境或加密配置中，不能进入前端。</span></li><li><strong>受控上传</strong><span>实现短时签名上传、大小与类型限制、对象归属校验，以及上传完成后的真实对象存在性检查。</span></li><li><strong>授权下载</strong><span>保留项目与成员权限校验，使用短时签名 URL 或服务端代理下载，不能公开永久对象地址。</span></li><li><strong>Worker 与任务成果</strong><span>让 Worker 能读取输入对象、上传成果并回写文件元数据，失败任务需要清理未完成对象。</span></li><li><strong>迁移与运维</strong><span>提供本地到 OSS 的事务化迁移、校验和回滚方案，并补充备份、生命周期、容量监控与故障恢复。</span></li></ol><p className="storage-oss-warning">不要只把本地路径替换成 OSS 地址。数据库中的文件记录、对象键和实际对象必须保持一致，已有文件应先备份再迁移。</p><div className="modal-actions"><button className="button primary" onClick={() => setOssOpen(false)}>知道了<Check size={15} /></button></div></div></Modal>}
  </section>
}
