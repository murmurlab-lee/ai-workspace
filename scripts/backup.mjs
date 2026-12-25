import { createBackup } from '../server/backup.ts'
import { loadAppConfig, loadDotEnv } from '../server/config.ts'

const args = process.argv.slice(2)
if (!(args.length === 0 || (args.length === 2 && args[0] === '--output' && args[1]))) {
  throw new Error('用法：npm run backup -- [--output 备份目录]')
}
loadDotEnv()
const result = await createBackup(loadAppConfig(), args.length === 2 ? args[1] : undefined)
console.log(`备份完成：${result.directory}`)
console.log(`数据库、${result.manifest.providerSecret ? 'Provider 主密钥、' : ''}${result.manifest.files.length} 个成果文件已通过完整性校验。`)
console.log('请将整个备份目录保存在访问受控的位置；.env 中的环境变量密钥不在备份内，需要另行安全保管。')
