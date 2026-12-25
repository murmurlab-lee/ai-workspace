import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { buildSupplyChain, serializeSupplyChain } from './supply-chain-lib.mjs'

const root = process.cwd()
const check = process.argv.includes('--check')
const unknown = process.argv.slice(2).filter((argument) => argument !== '--check')
if (unknown.length) throw new Error(`未知参数：${unknown.join('、')}；仅支持 --check`)

const result = buildSupplyChain(root)
const files = serializeSupplyChain(result)
const errors = []
for (const [name, expected] of files) {
  const path = resolve(root, name)
  if (check) {
    let actual
    try {
      actual = readFileSync(path, 'utf8')
    } catch {
      errors.push(`缺少生成文件：${name}`)
      continue
    }
    if (actual !== expected) errors.push(`${name} 与锁文件不一致，请运行 npm run supply-chain`)
  } else {
    writeFileSync(path, expected)
  }
}

if (errors.length) {
  for (const error of errors) console.error(error)
  process.exitCode = 1
} else {
  console.log(`${check ? '供应链清单检查通过' : '供应链清单已生成'}：${result.sbom.components.length} 个唯一组件。`)
}
