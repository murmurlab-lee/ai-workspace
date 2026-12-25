import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const executable = process.env.ATELIER_PYTHON || 'python'
const checks = [
  {
    name: 'PDF 转 HTML',
    requirements: 'skills/pdf-to-html-slides-v3/requirements.txt',
    modules: { fitz: 'PyMuPDF' },
  },
  {
    name: '节点详图转 Rhino / GH',
    requirements: 'skills/cad-detail-to-rhino-gh/requirements.txt',
    modules: { fitz: 'PyMuPDF', numpy: 'numpy', PIL: 'Pillow', matplotlib: 'matplotlib', rhino3dm: 'rhino3dm' },
  },
  {
    name: '照明顾问',
    requirements: 'skills/lighting-consultant/requirements.txt',
    modules: { numpy: 'numpy', cv2: 'opencv-python', matplotlib: 'matplotlib', fitz: 'PyMuPDF', shapely: 'shapely', PIL: 'Pillow', pyradiance: 'pyradiance', scipy: 'scipy' },
  },
]

let failed = false
const nodeMajor = Number(process.versions.node.split('.')[0])
if (nodeMajor >= 24) console.log(`[OK] Node.js ${process.version}`)
else {
  failed = true
  console.error(`[FAIL] Node.js ${process.version}；请安装 Node.js 24 或更高版本。`)
}

const pythonProbe = String.raw`
import importlib
import json
import sys
from importlib.metadata import version
modules = json.loads(sys.argv[1])
installed = {}
missing = []
for module, distribution in modules.items():
    try:
        importlib.import_module(module)
        installed[distribution] = version(distribution)
    except Exception as exc:
        missing.append(f"{module}: {exc}")
print("ATELIER_DOCTOR=" + json.dumps({"python": sys.version.split()[0], "installed": installed, "missing": missing}, ensure_ascii=False))
`

console.log(`[INFO] Python 解释器：${executable}（可用 ATELIER_PYTHON 修改）`)
for (const check of checks) {
  if (!existsSync(check.requirements)) {
    failed = true
    console.error(`[FAIL] ${check.name} 缺少依赖清单：${check.requirements}`)
    continue
  }
  const result = spawnSync(executable, ['-c', pythonProbe, JSON.stringify(check.modules)], {
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
  })
  if (result.error) {
    failed = true
    console.error(`[FAIL] ${check.name} 无法启动 Python：${result.error.message}`)
    console.error('       请安装 64 位 Python 3.11／3.12，或在 .env 设置 ATELIER_PYTHON。')
    break
  }
  const marker = (result.stdout || '').split(/\r?\n/).find((line) => line.startsWith('ATELIER_DOCTOR='))
  if (result.status !== 0 || !marker) {
    failed = true
    console.error(`[FAIL] ${check.name} 环境检查异常：${(result.stderr || result.stdout || '未知错误').trim().slice(-1200)}`)
    continue
  }
  const report = JSON.parse(marker.slice('ATELIER_DOCTOR='.length))
  if (report.missing.length) {
    failed = true
    console.error(`[FAIL] ${check.name}（Python ${report.python}）缺少依赖：`)
    for (const item of report.missing) console.error(`       - ${item}`)
    console.error(`       修复："${executable}" -m pip install -r "${check.requirements}"`)
  } else {
    const versions = Object.entries(report.installed).map(([name, version]) => `${name} ${version}`).join('，')
    console.log(`[OK] ${check.name}（Python ${report.python}）：${versions}`)
  }
}

const cardRoot = 'skills/guizang-social-card-skill'
const cardPlaywright = resolve(cardRoot, 'node_modules/playwright/index.mjs')
if (!existsSync(resolve(cardRoot, 'package.json')) || !existsSync(cardPlaywright)) {
  failed = true
  console.error('[FAIL] Swiss Style 卡片缺少 Node 渲染依赖。')
  console.error(`       修复：npm ci --prefix "${cardRoot}"`)
} else {
  try {
    const { chromium } = await import(pathToFileURL(cardPlaywright).href)
    const customBrowser = process.env.GUIZANG_CHROMIUM_EXECUTABLE
    const browserPath = customBrowser ? resolve(customBrowser) : chromium.executablePath()
    if (!existsSync(browserPath)) {
      failed = true
      console.error(`[FAIL] Swiss Style 卡片缺少浏览器：${customBrowser ? 'GUIZANG_CHROMIUM_EXECUTABLE 指向的文件不存在' : 'Playwright Chromium 未安装'}。`)
      console.error(`       修复：node "${cardRoot}/node_modules/playwright/cli.js" install chromium，或设置有效的 GUIZANG_CHROMIUM_EXECUTABLE。`)
    } else {
      console.log(`[OK] Swiss Style 卡片：Playwright 与${customBrowser ? '自定义 Chrome／Chromium' : ' Chromium '}可用`)
    }
  } catch (reason) {
    failed = true
    console.error(`[FAIL] Swiss Style 卡片环境检查异常：${reason instanceof Error ? reason.message : String(reason)}`)
  }
}

const dotnet = spawnSync('dotnet', ['--version'], { encoding: 'utf8', shell: false, windowsHide: true })
if (dotnet.error) console.log('[SKIP] 未检测到 dotnet SDK；节点 GH 模拟编译检查将跳过，不影响三项成果生成。')
else console.log(`[OK] 可选 dotnet SDK ${String(dotnet.stdout).trim()}`)

if (failed) {
  console.error('\n环境检查未通过。Demo 页面不要求 Python；运行对应真实 Worker 前，请按上方命令补齐依赖。')
  process.exitCode = 1
} else {
  console.log('\n全部真实 Worker 的必需运行环境检查通过。外部 Provider 的兼容性与成果质量仍需单独验收。')
}
