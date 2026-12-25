import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { buildSupplyChain, collectRequirementNames, parseRequirementPins, serializeSupplyChain } from '../scripts/supply-chain-lib.mjs'

const root = resolve(import.meta.dirname, '..')

test('两份 npm 锁文件和 Python 锁文件均生成完整许可证清单', () => {
  const result = buildSupplyChain(root)
  assert.ok(result.components.length > 500)
  assert.equal(result.components.filter((component) => component.ecosystem === 'PyPI').length, 22)
  assert.ok(result.components.every((component) => component.license))
  assert.ok(result.components.every((component) => component.reference.startsWith('pkg:')))
  assert.equal(new Set(result.components.map((component) => component.reference)).size, result.components.length)
})

test('生成文件与锁文件保持同步且没有动态时间戳', () => {
  const result = buildSupplyChain(root)
  for (const [name, expected] of serializeSupplyChain(result)) {
    assert.equal(readFileSync(resolve(root, name), 'utf8'), expected, `${name} 需要重新生成`)
  }
  assert.doesNotMatch(result.report, /Generated at|生成时间：/)
})

test('Python 锁文件精确覆盖所有直接与传递依赖元数据', () => {
  const pins = parseRequirementPins(readFileSync(resolve(root, 'requirements-lock.txt'), 'utf8'))
  const required = collectRequirementNames([
    readFileSync(resolve(root, 'skills/lighting-consultant/requirements.txt'), 'utf8'),
    readFileSync(resolve(root, 'skills/pdf-to-html-slides-v3/requirements.txt'), 'utf8'),
    readFileSync(resolve(root, 'skills/cad-detail-to-rhino-gh/requirements.txt'), 'utf8'),
    readFileSync(resolve(root, 'skills/cad-detail-to-rhino-gh/requirements-optional.txt'), 'utf8'),
  ])
  const lockedNames = new Set(pins.map((item) => item.name.toLowerCase()))
  for (const name of required) assert.ok(lockedNames.has(name), `${name} 未锁定`)
  assert.equal(pins.length, 22)
  assert.throws(() => parseRequirementPins('numpy>=2\n'), /name==version/)
})

test('CycloneDX SBOM 保留应用许可、npm 完整性和自定义许可名称', () => {
  const { sbom } = buildSupplyChain(root)
  assert.equal(sbom.bomFormat, 'CycloneDX')
  assert.equal(sbom.specVersion, '1.6')
  assert.deepEqual(sbom.metadata.component.licenses, [{ license: { id: 'AGPL-3.0-only' } }])
  const playwright = sbom.components.find((component) => component.name === 'playwright')
  assert.deepEqual(playwright.licenses, [{ expression: 'Apache-2.0' }])
  assert.ok(playwright.properties.some((property) => property.name === 'npm:integrity' && property.value.startsWith('sha512-')))
  const pymupdf = sbom.components.find((component) => component.name === 'pymupdf')
  assert.ok(pymupdf.licenses[0].license.name.includes('Artifex-Commercial'))
  const pyradiance = sbom.components.find((component) => component.name === 'pyradiance')
  assert.equal(pyradiance.licenses[0].license.name, 'LicenseRef-Radiance-2.0')
  const vendored = sbom.components.filter((component) => component['bom-ref'].startsWith('source:skills/'))
  assert.equal(vendored.length, 4)
  const swiss = vendored.find((component) => component.name === 'guizang-social-card-skill')
  const manifest = JSON.parse(readFileSync(resolve(root, 'src/registry/manifests/guizang-social-card-skill.json'), 'utf8'))
  assert.equal(swiss.version, manifest.source.commit)
  assert.equal(swiss.licenses[0].license.name, 'LicenseRef-Guizang-AGPL-3.0')
})

test('CI 和发布审计覆盖锁文件、全量测试、构建、漏洞与供应链报告', () => {
  const workflow = readFileSync(resolve(root, '.github/workflows/ci.yml'), 'utf8')
  for (const command of [
    'npm ci',
    'npm ci --prefix skills/guizang-social-card-skill',
    'npm run supply-chain:check',
    'npm run lint',
    'npm run test:all',
    'npm run build',
    'npm run audit:release',
    'npm audit --audit-level=high',
    'python -m pip install --dry-run --ignore-installed -r requirements-lock.txt -r skills/lighting-consultant/requirements.txt -r skills/pdf-to-html-slides-v3/requirements.txt -r skills/cad-detail-to-rhino-gh/requirements.txt -r skills/cad-detail-to-rhino-gh/requirements-optional.txt',
  ]) assert.ok(workflow.includes(command), `CI 缺少 ${command}`)
  const audit = readFileSync(resolve(root, 'scripts/release-audit.mjs'), 'utf8')
  for (const name of ['THIRD_PARTY_LICENSES.md', 'sbom.cdx.json', 'requirements-lock.txt', '.github/workflows/ci.yml']) {
    assert.ok(audit.includes(name), `发布审计缺少 ${name}`)
  }
})
