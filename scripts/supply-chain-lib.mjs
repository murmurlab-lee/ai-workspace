import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const lockfiles = [
  { path: 'package-lock.json', source: '工作台根项目' },
  { path: 'skills/guizang-social-card-skill/package-lock.json', source: 'Swiss 卡片 Worker' },
]

const npmLicenseOverrides = new Map([
  ['playwright@1.60.0', 'Apache-2.0'],
  ['playwright-core@1.60.0', 'Apache-2.0'],
  ['fsevents@2.3.2', 'MIT'],
])

function readJson(root, path) {
  return JSON.parse(readFileSync(resolve(root, path), 'utf8'))
}

function npmNameFromPath(path) {
  const marker = 'node_modules/'
  const index = path.lastIndexOf(marker)
  if (index < 0) throw new Error(`无法从锁文件路径识别包名：${path}`)
  return path.slice(index + marker.length)
}

function purl(ecosystem, name, version) {
  const encodedName = encodeURIComponent(name).replaceAll('%2F', '/')
  return `pkg:${ecosystem}/${encodedName}@${encodeURIComponent(version)}`
}

function normalizeRequirementName(name) {
  return name.toLowerCase().replaceAll(/[-_.]+/g, '-')
}

export function parseRequirementPins(content) {
  const packages = []
  for (const [index, rawLine] of content.split(/\r?\n/).entries()) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const match = /^([A-Za-z0-9_.-]+)==([^\s#]+)$/.exec(line)
    if (!match) throw new Error(`requirements-lock.txt 第 ${index + 1} 行不是精确的 name==version 锁定项`)
    packages.push({ name: match[1], version: match[2] })
  }
  return packages
}

export function collectRequirementNames(contents) {
  const names = new Set()
  for (const content of contents) {
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#') || line.startsWith('-r ')) continue
      const match = /^([A-Za-z0-9_.-]+)/.exec(line)
      if (!match) throw new Error(`无法解析 Python 依赖声明：${line}`)
      names.add(normalizeRequirementName(match[1]))
    }
  }
  return names
}

function licenseEntry(expression) {
  if (expression.includes('LicenseRef-')) return { license: { name: expression } }
  return { expression }
}

function componentProperties(properties) {
  return Object.entries(properties).map(([name, value]) => ({ name, value: String(value) }))
}

function npmComponents(root) {
  const components = new Map()
  let lockEntries = 0
  for (const lockfile of lockfiles) {
    const lock = readJson(root, lockfile.path)
    if (lock.lockfileVersion !== 3) throw new Error(`${lockfile.path} 必须使用 lockfileVersion 3`)
    for (const [path, entry] of Object.entries(lock.packages)) {
      if (!path) continue
      lockEntries += 1
      if (!entry.version || (!entry.link && (!entry.resolved || !entry.integrity))) {
        throw new Error(`${lockfile.path} 的 ${path} 缺少版本、下载地址或完整性摘要`)
      }
      const name = npmNameFromPath(path)
      const reference = purl('npm', name, entry.version)
      const license = entry.license || npmLicenseOverrides.get(`${name}@${entry.version}`)
      if (!license) throw new Error(`${name}@${entry.version} 缺少许可证元数据，且没有经核对的补充记录`)
      const existing = components.get(reference)
      if (existing) {
        if (existing.license !== license) throw new Error(`${reference} 在不同锁文件中的许可证不一致`)
        existing.sources.add(lockfile.source)
        existing.development = existing.development && Boolean(entry.dev)
        existing.optional = existing.optional || Boolean(entry.optional)
        continue
      }
      components.set(reference, {
        reference,
        ecosystem: 'npm',
        name,
        version: entry.version,
        license,
        resolved: entry.resolved,
        integrity: entry.integrity,
        development: Boolean(entry.dev),
        optional: Boolean(entry.optional),
        sources: new Set([lockfile.source]),
      })
    }
  }
  return { components, lockEntries }
}

function pythonComponents(root) {
  const metadata = readJson(root, 'scripts/python-packages.json')
  const pins = parseRequirementPins(readFileSync(resolve(root, 'requirements-lock.txt'), 'utf8'))
  const requirements = [
    'skills/lighting-consultant/requirements.txt',
    'skills/pdf-to-html-slides-v3/requirements.txt',
    'skills/cad-detail-to-rhino-gh/requirements.txt',
    'skills/cad-detail-to-rhino-gh/requirements-optional.txt',
  ].map((path) => readFileSync(resolve(root, path), 'utf8'))
  const requiredNames = collectRequirementNames(requirements)
  const pinNames = new Set()
  const components = new Map()
  for (const pin of pins) {
    const normalized = normalizeRequirementName(pin.name)
    if (pinNames.has(normalized)) throw new Error(`Python 锁文件包含重复包：${pin.name}`)
    pinNames.add(normalized)
  }
  for (const name of requiredNames) {
    if (!pinNames.has(name)) throw new Error(`Python 锁文件缺少直接依赖：${name}`)
  }
  const metadataNames = new Set()
  for (const item of metadata.packages) {
    const normalized = normalizeRequirementName(item.name)
    if (metadataNames.has(normalized)) throw new Error(`Python 许可证元数据重复：${item.name}`)
    metadataNames.add(normalized)
    const pin = pins.find((candidate) => normalizeRequirementName(candidate.name) === normalized)
    if (!pin || pin.version !== item.version) {
      throw new Error(`${item.name} 的 requirements-lock.txt 与许可证元数据版本不一致`)
    }
    if (!item.license || !item.url) throw new Error(`${item.name} 缺少许可证或项目地址`)
    const reference = purl('pypi', normalized, item.version)
    components.set(reference, {
      reference,
      ecosystem: 'PyPI',
      name: normalized,
      version: item.version,
      license: item.license,
      url: item.url,
      development: false,
      optional: false,
      sources: new Set(['Python Worker 锁文件']),
    })
  }
  for (const name of pinNames) {
    if (!metadataNames.has(name)) throw new Error(`Python 锁文件中的 ${name} 没有许可证元数据`)
  }
  return { components, lockEntries: pins.length }
}

function vendoredComponents(root, applicationLicense) {
  const swissManifest = readJson(root, 'src/registry/manifests/guizang-social-card-skill.json')
  const sources = [
    {
      directory: 'skills/lighting-consultant',
      name: 'lighting-consultant',
      version: '1.0.0',
      license: applicationLicense,
      url: 'https://github.com/murmurlab-lee/lighting-consultant',
      origin: '维护者自有源码；本整合发布按根目录许可证授权',
    },
    {
      directory: 'skills/pdf-to-html-slides-v3',
      name: 'pdf-to-html-slides-v3',
      version: '3.1.0',
      license: applicationLicense,
      url: 'https://github.com/murmurlab-lee/pdf-to-html-slides-v3',
      origin: '维护者自有源码；本整合发布按根目录许可证授权',
    },
    {
      directory: 'skills/cad-detail-to-rhino-gh',
      name: 'cad-detail-to-rhino-gh',
      version: '1.4.0',
      license: applicationLicense,
      url: 'https://github.com/murmurlab-lee/cad-detail-to-rhino-gh',
      origin: '维护者自有源码；本整合发布按根目录许可证授权',
    },
    {
      directory: 'skills/guizang-social-card-skill',
      name: 'guizang-social-card-skill',
      version: swissManifest.source.commit,
      license: 'LicenseRef-Guizang-AGPL-3.0',
      url: swissManifest.source.repositoryUrl,
      origin: '第三方上游源码；保留 LICENSE、署名、来源与接入 commit',
    },
  ]
  return sources.map((source) => ({
    'bom-ref': `source:${source.directory}`,
    type: 'library',
    name: source.name,
    version: source.version,
    licenses: [licenseEntry(source.license)],
    externalReferences: [{ type: 'vcs', url: source.url }],
    properties: componentProperties({
      'atelier:source-directory': source.directory,
      'atelier:origin': source.origin,
    }),
  }))
}

export function buildSupplyChain(root) {
  const packageJson = readJson(root, 'package.json')
  const npm = npmComponents(root)
  const python = pythonComponents(root)
  const all = [...npm.components.values(), ...python.components.values()]
    .sort((left, right) => left.reference.localeCompare(right.reference))
  const vendored = vendoredComponents(root, packageJson.license)
  const components = all.map((item) => ({
    'bom-ref': item.reference,
    type: 'library',
    name: item.name,
    version: item.version,
    purl: item.reference,
    licenses: [licenseEntry(item.license)],
    ...(item.url ? { externalReferences: [{ type: 'website', url: item.url }] } : {}),
    properties: componentProperties({
      'atelier:source': [...item.sources].sort().join('、'),
      'atelier:development': item.development,
      'atelier:optional': item.optional,
      ...(item.integrity ? { 'npm:integrity': item.integrity } : {}),
    }),
  }))
  const sbom = {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    version: 1,
    metadata: {
      component: {
        'bom-ref': 'atelier-ai-workbench',
        type: 'application',
        name: 'Atelier AI Workbench',
        version: packageJson.version,
        licenses: [{ license: { id: packageJson.license } }],
      },
    },
    components: [...components, ...vendored],
  }
  const report = renderLicenseReport(all, {
    npmLockEntries: npm.lockEntries,
    npmUnique: npm.components.size,
    pythonPackages: python.lockEntries,
    sbomComponents: components.length + vendored.length,
  }, vendored)
  return { sbom, report, components: all, vendoredComponents: vendored }
}

function markdownCell(value) {
  return String(value).replaceAll('|', '\\|').replaceAll('\n', ' ')
}

function renderLicenseReport(components, summary, vendored) {
  const licenseCounts = new Map()
  for (const component of components) {
    licenseCounts.set(component.license, (licenseCounts.get(component.license) || 0) + 1)
  }
  const lines = [
    '# 第三方依赖许可证清单',
    '',
    '> 本文件由 `npm run supply-chain` 根据两份 npm 锁文件、`requirements-lock.txt` 和经核对的 Python 许可证元数据生成。请勿手工编辑。',
    '> 许可证标识来自上游包元数据或对上游许可文件的核对；本清单不构成法律意见，也不替代依赖包内的完整许可证正文。',
    '',
    '## 汇总',
    '',
    `- npm 锁文件记录：${summary.npmLockEntries} 项；按名称与版本去重后：${summary.npmUnique} 个组件。`,
    `- Python 锁定组件：${summary.pythonPackages} 个。`,
    `- SBOM：根目录 \`sbom.cdx.json\`，CycloneDX 1.6，共 ${summary.sbomComponents} 个组件（含 4 个随包 Skill 源码组件）。`,
    '- `development` 表示 npm 锁文件中的开发依赖；`optional` 表示可选平台依赖。',
    '',
    '## 随包 Skill 源码',
    '',
    '| 目录 | 版本／commit | 许可证／许可名称 | 来源说明 |',
    '| --- | --- | --- | --- |',
    ...vendored.map((component) => {
      const directory = component.properties.find((property) => property.name === 'atelier:source-directory').value
      const origin = component.properties.find((property) => property.name === 'atelier:origin').value
      const license = component.licenses[0].expression || component.licenses[0].license.name
      return `| \`${directory}\` | ${component.version} | ${license} | ${origin} |`
    }),
    '',
    '## 许可证分布',
    '',
    '| 许可证／许可名称 | 组件数 |',
    '| --- | ---: |',
    ...[...licenseCounts.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([license, count]) => `| ${markdownCell(license)} | ${count} |`),
    '',
    '## 全部组件',
    '',
    '| 生态 | 包名 | 版本 | 许可证／许可名称 | 来源 | 开发依赖 | 可选依赖 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...components.map((component) => [
      component.ecosystem,
      `\`${markdownCell(component.name)}\``,
      markdownCell(component.version),
      markdownCell(component.license),
      [...component.sources].sort().join('、'),
      component.development ? '是' : '否',
      component.optional ? '是' : '否',
    ].join(' | ').replace(/^/, '| ').replace(/$/, ' |')),
    '',
    '## 特殊许可说明',
    '',
    '- `LicenseRef-Matplotlib`：Matplotlib 自有许可协议，安装包中的 `LICENSE` 包含完整正文及 bundled 组件说明。',
    '- `LicenseRef-Radiance-2.0`：PyRadiance 随包提供的 Radiance Software License 2.0。',
    '- `AGPL-3.0-only OR LicenseRef-Artifex-Commercial`：PyMuPDF 元数据声明的 GNU AGPL 3.0 或 Artifex 商业许可双路径。',
    '- `LicenseRef-Guizang-AGPL-3.0`：Swiss 上游根目录 LICENSE／README 标注 AGPL-3.0；上游 package.json 仍写 ISC，冲突与处理边界见 THIRD_PARTY_NOTICES.md。',
    '- NumPy、OpenCV、SciPy、Matplotlib 等二进制 wheel 可能包含其他 bundled 组件；发布二进制环境时还需保留各 wheel 内的全部许可正文。',
    '- Playwright、Playwright Core 与 fsevents 的许可证由上游包或许可证文件补充核对；对应锁文件条目本身可能未写 `license` 字段。',
    '',
  ]
  return `${lines.join('\n')}\n`
}

export function serializeSupplyChain(result) {
  return new Map([
    ['THIRD_PARTY_LICENSES.md', result.report],
    ['sbom.cdx.json', `${JSON.stringify(result.sbom, null, 2)}\n`],
  ])
}
