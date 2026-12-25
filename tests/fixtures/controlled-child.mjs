import { existsSync, writeFileSync } from 'node:fs'

const [marker, restarted] = process.argv.slice(2)
if (!marker || !restarted) throw new Error('缺少测试标记路径。')
if (!existsSync(marker)) {
  writeFileSync(marker, 'first')
  console.log('controlled-child:first')
  process.exit(78)
}
writeFileSync(restarted, 'second')
console.log('controlled-child:second')
