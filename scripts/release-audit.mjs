import { readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, relative, resolve, sep } from 'node:path'
import process from 'node:process'

const root = resolve(process.argv.find((arg) => arg.startsWith('--root='))?.slice(7) || process.cwd())
const packed = process.argv.includes('--packed')
const list = process.argv.includes('--list')
const ignoredDirectories = new Set([
  'node_modules', 'dist', 'dist-ssr', '.git', '.venv', 'test-inputs', 'test-outputs',
  'review-verification', '__pycache__', '.pytest_cache', 'coverage', 'atelier-backups',
])
const requiredFiles = [
  'README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_LICENSES.md', 'OPEN_SOURCE_REVIEW.md', 'REVIEW_V1_TO_V2.md', 'REVIEW_V2_TO_V3.md', 'REVIEW_V3_TO_RC1.md', 'REVIEW_RC1_TO_V3.md', 'RELEASE_V3.md',
  'package.json', 'package-lock.json', 'requirements-lock.txt', 'sbom.cdx.json', '.env.example', '.gitignore',
  '.github/workflows/ci.yml', '.github/dependabot.yml', 'scripts/python-packages.json', 'scripts/supply-chain-lib.mjs', 'scripts/supply-chain.mjs',
  'scripts/skill-doctor.mjs', 'scripts/release-audit.mjs', 'scripts/backup.mjs', 'scripts/restore.mjs',
  'src/registry/manifests/design-timetable.json',
  'src/registry/manifests/lighting-consultant.json',
  'src/registry/manifests/pdf-to-html-slides-v3.json',
  'src/registry/manifests/cad-detail-to-rhino-gh.json',
  'src/registry/manifests/guizang-social-card-skill.json',
  'skills/guizang-social-card-skill/LICENSE',
  'skills/guizang-social-card-skill/package.json',
  'skills/guizang-social-card-skill/package-lock.json',
  'skills/guizang-social-card-skill/assets/template-swiss-card.html',
  'skills/guizang-social-card-skill/scripts/render.mjs',
  'skills/guizang-social-card-skill/validate-social-deck.mjs',
  'skills/lighting-consultant/requirements.txt',
  'skills/pdf-to-html-slides-v3/requirements.txt',
  'skills/cad-detail-to-rhino-gh/requirements.txt',
]
const textExtensions = new Set([
  '', '.cjs', '.cs', '.css', '.csv', '.example', '.ghx', '.gitignore', '.html', '.js', '.json',
  '.md', '.mjs', '.py', '.rad', '.ts', '.tsx', '.txt', '.xml', '.yaml', '.yml',
])
const secretPatterns = [
  ['阿里云 AccessKey ID', /\bLTAI[0-9A-Za-z]{12,}\b/],
  ['AWS AccessKey ID', /\bAKIA[0-9A-Z]{16}\b/],
  ['疑似 API 密钥', /\bsk-[A-Za-z0-9_-]{20,}\b/],
  ['GitHub 令牌', /\bgh[pousr]_[A-Za-z0-9]{20,}\b/],
  ['私钥', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['Kimi 本机路径', /D:[/\\]KimiData/i],
  ['Windows 用户路径', /C:[/\\]Users[/\\][^/\s]+/i],
  ['遗留沙箱路径', /\/mnt\/agents\//],
]
const errors = []
const files = []

function isIgnoredDirectory(name) {
  return ignoredDirectories.has(name)
    || name.startsWith('.venv-')
    || name.startsWith('.data')
    || name.startsWith('.tmp-')
}

function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = resolve(directory, entry.name)
    const name = relative(root, absolute).split(sep).join('/')
    if (entry.isDirectory()) {
      if (packed && isIgnoredDirectory(entry.name)) errors.push(`发布包含禁止目录：${name}/`)
      if (!isIgnoredDirectory(entry.name)) walk(absolute)
      continue
    }
    if (!entry.isFile()) continue
    files.push(name)
    if (/^\.env(?:\..+)?$/.test(entry.name) && entry.name !== '.env.example') errors.push(`禁止本地环境文件：${name}`)
    if (['.npmrc', 'info.md', 'library_oss.json', 'provider-secret.key'].includes(entry.name)) errors.push(`禁止本机或密钥文件：${name}`)
    if (/\.(?:zip|pyc|pyo|db|sqlite|sqlite3|log)$/i.test(entry.name)) errors.push(`禁止产物或运行文件：${name}`)
  }
}

for (const name of requiredFiles) {
  try {
    if (!statSync(resolve(root, name)).isFile()) errors.push(`必需路径不是文件：${name}`)
  } catch {
    errors.push(`缺少必需文件：${name}`)
  }
}

walk(root)
for (const name of files.sort()) {
  if (list) console.log(name)
  if (!textExtensions.has(extname(name).toLowerCase()) && !['.gitignore', '.env.example'].includes(name)) continue
  const absolute = resolve(root, name)
  if (statSync(absolute).size > 2 * 1024 * 1024) {
    errors.push(`文本扫描跳过上限，需人工检查：${name}`)
    continue
  }
  const buffer = readFileSync(absolute)
  if (buffer.includes(0)) continue
  const content = buffer.toString('utf8')
  const lines = content.split(/\r?\n/)
  for (const [label, pattern] of secretPatterns) {
    lines.forEach((line, index) => {
      if (pattern.test(line)) errors.push(`${label}：${name}:${index + 1}`)
    })
  }
}

if (errors.length) {
  console.error(`发布审计失败，共 ${errors.length} 项：`)
  for (const error of errors) console.error(`- ${error}`)
  process.exitCode = 1
} else {
  const bytes = files.reduce((sum, name) => sum + statSync(resolve(root, name)).size, 0)
  console.log(`发布审计通过：${files.length} 个源码文件，${(bytes / 1024 / 1024).toFixed(2)} MiB。`)
  console.log('未发现常见密钥、本机绝对路径、私有测试素材或运行数据库；许可证与外部模型质量仍需人工审查。')
}
