import { existsSync, statSync } from 'node:fs'
import { basename, delimiter, resolve } from 'node:path'

let cached: string | undefined

function isFile(path: string) {
  return existsSync(path) && statSync(path).isFile()
}

/** 普通 Node 部署使用 process.execPath；Electron 等宿主中回退到 PATH 上真实的 Node。 */
export function nodeExecutable() {
  if (cached) return cached
  const explicit = process.env.ATELIER_NODE_EXECUTABLE?.trim()
  if (explicit) {
    const path = resolve(explicit)
    if (!isFile(path)) throw new Error('ATELIER_NODE_EXECUTABLE 不是有效的 Node 可执行文件。')
    cached = path
    return path
  }
  if ((/^node(?:\.exe)?$/i.test(basename(process.execPath)) || process.env.ELECTRON_RUN_AS_NODE === '1') && isFile(process.execPath)) {
    cached = process.execPath
    return process.execPath
  }
  const names = process.platform === 'win32' ? ['node.exe', 'node'] : ['node']
  const directories = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  // Windows 上优先所有目录中的 node.exe，避免选中 Git Bash 的无扩展名包装脚本。
  for (const name of names) {
    for (const directory of directories) {
      const candidate = resolve(directory, name)
      if (isFile(candidate)) {
        cached = candidate
        return candidate
      }
    }
  }
  throw new Error('无法定位真实 Node 可执行文件；请安装 Node.js 24，或设置 ATELIER_NODE_EXECUTABLE。')
}
