import { restoreBackup } from '../server/backup.ts'
import { loadAppConfig, loadDotEnv } from '../server/config.ts'

const args = process.argv.slice(2)
const inputIndex = args.indexOf('--input')
const input = inputIndex >= 0 ? args[inputIndex + 1] : undefined
const confirmed = args.includes('--yes')
const allowed = new Set(['--input', input, '--yes'])
if (!input || args.some((arg) => !allowed.has(arg)) || args.filter((arg) => arg === '--input').length !== 1) {
  throw new Error('用法：npm run restore -- --input 备份目录 --yes')
}
loadDotEnv()
const result = await restoreBackup(loadAppConfig(), input, { confirmed })
console.log(`恢复完成：${result.directory}；文件目录 ${result.storageDirectory}；成果文件 ${result.restoredFiles} 个。`)
if (result.previousDirectory) console.log(`恢复前数据已保留：${result.previousDirectory}`)
if (result.previousStorageDirectory) console.log(`恢复前文件目录已保留：${result.previousStorageDirectory}`)
console.log('请核对成员登录、项目和成果下载后再启动 Worker；确认无误后可自行删除恢复前目录。')
