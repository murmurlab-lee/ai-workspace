import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'

const root = resolve(import.meta.dirname, '..')
const bundledPython = resolve(root, process.platform === 'win32' ? '.venv-lighting/Scripts/python.exe' : '.venv-lighting/bin/python')
const python = process.env.ATELIER_PYTHON ?? (existsSync(bundledPython) ? bundledPython : 'python')
const pythonAvailable = spawnSync(python, ['--version'], { encoding: 'utf8' }).status === 0
const attack = {
  script: '</script><script>globalThis.__ATELIER_PDF_XSS=1</script>',
  image: '<img src=x onerror="globalThis.__ATELIER_PDF_XSS=1">',
}

test('PDF 预览与站点生成会安全序列化不可信文本', { skip: pythonAvailable ? false : '未找到 Python；未执行生成安全测试' }, async (context) => {
  const temporary = await mkdtemp(resolve(tmpdir(), 'atelier-pdf-security-'))
  context.after(() => rm(temporary, { recursive: true, force: true }))
  const config = {
    meta: {
      projectName: `项目 ${attack.script}`,
      themeColor: '#ff914d";globalThis.__ATELIER_PDF_XSS=1;//',
      bilingual: false,
    },
    pages: [{
      page: 1,
      text: `${attack.image}\u2028\u2029 **保留粗体**`,
      summary: attack.script,
      images: [],
      thumbnail: 'thumbnails/page_1.png',
      user_template: 'text-center',
      ai_template: 'text-center',
    }],
  }
  const configPath = resolve(temporary, 'pages_config.json')
  await writeFile(configPath, JSON.stringify(config), 'utf8')
  const pythonCode = `
import sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from build_preview import build_preview
from build_site import build_site
build_preview(Path(sys.argv[2]), Path(sys.argv[3]))
build_site(Path(sys.argv[2]), Path(sys.argv[4]))
`
  const scripts = resolve(root, 'skills/pdf-to-html-slides-v3/scripts')
  const previewDir = resolve(temporary, 'preview')
  const siteDir = resolve(temporary, 'site')
  const generated = spawnSync(python, ['-c', pythonCode, scripts, configPath, previewDir, siteDir], {
    encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' },
  })
  assert.equal(generated.status, 0, `${generated.stdout}\n${generated.stderr}`)

  for (const directory of [previewDir, siteDir]) {
    const html = await readFile(resolve(directory, directory === previewDir ? 'preview.html' : 'index.html'), 'utf8')
    const data = await readFile(resolve(directory, 'data.js'), 'utf8')
    assert.doesNotMatch(html, /on(?:click|change|error)\s*=|<script(?![^>]*\bsrc=)[^>]*>/i)
    assert.doesNotMatch(html, /__PAGES_JSON__|__SLIDES_JSON__/)
    assert.doesNotMatch(data, /<\/script><script>|<img src=x onerror=|\u2028|\u2029/)
    assert.match(data, /\\u003c/)
    if (directory === previewDir) {
      assert.match(data, /\\u2028/)
      assert.match(data, /\\u2029/)
    }
  }
  const previewJs = await readFile(resolve(previewDir, 'preview.js'), 'utf8')
  assert.doesNotMatch(previewJs, /innerHTML/)
  assert.match(previewJs, /textContent/)
  assert.ok(existsSync(resolve(previewDir, 'preview-slide.js')))
})

test('幻灯片富文本只允许受控粗体并转义 HTML', async () => {
  const bundle = await readFile(resolve(root, 'skills/pdf-to-html-slides-v3/assets/frontend/index.js'), 'utf8')
  const match = bundle.match(/function Wa\(c\)\{.*?\}(?=function pS)/)
  assert.ok(match, '未找到幻灯片富文本转义函数')
  const render = vm.runInNewContext(`(${match[0]})`) as (value: unknown) => string
  const output = render(`**安全粗体** ${attack.image} ${attack.script}`)
  assert.match(output, /^<strong class="font-bold text-base md:text-lg">安全粗体<\/strong>/)
  assert.match(output, /&lt;img src=x onerror=&quot;/)
  assert.match(output, /&lt;\/script&gt;&lt;script&gt;/)
  assert.doesNotMatch(output, /<img|<script|onerror="/)
  assert.equal(render(null), '')
})
