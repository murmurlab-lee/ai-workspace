import { spawnSync } from 'node:child_process'
import { nodeExecutable } from '../server/workers/node-executable.ts'

const [script, ...args] = process.argv.slice(2)
if (!script) throw new Error('Missing tool script path.')
const result = spawnSync(nodeExecutable(), [script, ...args], { stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
