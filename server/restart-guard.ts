import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { HttpError } from './http.ts'

/** 配置切换不排空任务；排队或运行中的任务必须由操作者先完成、失败处理或取消。 */
export function assertNoActiveJobsForRestart(databasePath: string) {
  if (!existsSync(databasePath)) return
  const database = new DatabaseSync(databasePath, { readOnly: true })
  try {
    const row = database.prepare("SELECT COUNT(*) AS count FROM queue_jobs WHERE status IN ('queued', 'running')").get() as { count: number }
    if (Number(row.count) > 0) {
      throw new HttpError(409, `当前仍有 ${Number(row.count)} 个排队或运行中的任务。请等待任务结束后再切换配置，避免 Worker 或文件目录交叠。`)
    }
  } finally {
    database.close()
  }
}
