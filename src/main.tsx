import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import './index.css'
import { initializeRuntimeConfig } from './app/runtime-config.ts'
import { loadConfirmedApplication } from './app/load-application.ts'
import { clearStartupRetry, retryStartup } from './app/startup-retry.ts'

function startupStorage() {
  try { return window.sessionStorage } catch { return null }
}

function renderStartupError(reason: unknown) {
  console.error('[atelier-startup]', reason)
  const root = document.getElementById('root')
  if (!root) return
  const main = document.createElement('main')
  main.style.cssText = 'min-height:100vh;display:grid;place-items:center;padding:24px;box-sizing:border-box;background:#080a0f;color:#f5f7fb;font-family:Inter,"Microsoft YaHei",sans-serif'
  const panel = document.createElement('section')
  panel.style.cssText = 'width:min(520px,100%);padding:32px;border:1px solid #292e38;border-radius:16px;background:#11141b;box-shadow:0 24px 80px #0008'
  const label = document.createElement('p')
  label.textContent = 'STARTUP BLOCKED'
  label.style.cssText = 'margin:0 0 12px;color:#ff8a3d;font-size:12px;font-weight:700;letter-spacing:.16em'
  const title = document.createElement('h1')
  title.textContent = '无法确认工作台运行模式'
  title.style.cssText = 'margin:0 0 16px;font-size:24px;line-height:1.35'
  const description = document.createElement('p')
  description.textContent = '服务端连接失败或运行配置无效。为避免把 Team 工作区误当作 Demo，业务页面尚未加载。请检查服务端日志、运行配置和网络连接后重试。'
  description.style.cssText = 'margin:0 0 24px;color:#b7bdc9;font-size:15px;line-height:1.8'
  const retry = document.createElement('button')
  retry.type = 'button'
  retry.textContent = '重新连接'
  retry.style.cssText = 'min-height:42px;padding:0 18px;border:0;border-radius:9px;background:#ff8a3d;color:#17100a;font-size:14px;font-weight:700;cursor:pointer'
  retry.addEventListener('click', () => {
    const storage = startupStorage()
    if (storage) clearStartupRetry(storage)
    window.location.reload()
  })
  panel.append(label, title, description, retry)
  main.append(panel)
  root.replaceChildren(main)
}

async function bootstrap() {
  try {
    // 配置未知时不得加载 App，避免模块级状态把 Team 深链当成 Demo。
    const App = await loadConfirmedApplication(
      initializeRuntimeConfig,
      async () => (await import('./App.tsx')).default,
      { attempts: 30, intervalMs: 500 },
    )
    const root = document.getElementById('root')
    if (!root) throw new Error('工作台挂载节点不存在。')
    createRoot(root).render(
      <StrictMode>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </StrictMode>,
    )
    const storage = startupStorage()
    if (storage) clearStartupRetry(storage)
  } catch (reason) {
    // 配置确认和动态模块加载都可能遇到进程重启；完整重载可清除失败的模块缓存。
    const storage = startupStorage()
    if (storage && await retryStartup({
      storage,
      beforeReload: async () => {
        const runtime = await initializeRuntimeConfig()
        return runtime.mode === 'demo' || runtime.mode === 'team'
      },
      reload: () => window.location.reload(),
    })) return
    renderStartupError(reason)
  }
}

void bootstrap()
