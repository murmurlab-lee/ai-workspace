import { spawnSync } from 'node:child_process'
import { copyFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { nodeExecutable } from '../server/workers/node-executable.ts'

function run(script, args) {
  const result = spawnSync(nodeExecutable(), [script, ...args], { stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

run('./scripts/supply-chain.mjs', ['--check'])
run('./node_modules/typescript/bin/tsc', ['-b'])
run('./node_modules/vite/bin/vite.js', ['build'])

for (const name of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_LICENSES.md', 'sbom.cdx.json']) {
  copyFileSync(resolve(name), resolve('dist', name))
}
console.log('许可证、第三方声明与 SBOM 已复制到 dist/。')
