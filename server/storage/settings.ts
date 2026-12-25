import { accessSync, constants, existsSync, mkdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { HttpError } from '../http.ts'

function insideDirectory(root: string, target: string, allowRoot = false) {
  const path = relative(root, target)
  return (allowRoot || path !== '') && path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)
}

export function normalizeStorageDirectory(value: unknown, cwd = process.cwd(), storageRoot = resolve(cwd, 'storage')) {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, '请输入本地存储目录的绝对路径。')
  const input = value.trim()
  if (input.length > 512 || /[\0\r\n]/.test(input)) throw new HttpError(400, '存储目录路径过长或包含无效字符。')
  if (!isAbsolute(input)) throw new HttpError(400, '存储目录必须使用绝对路径，例如 D:\\AtelierData\\files。')
  const directory = resolve(input)
  const root = resolve(storageRoot)
  if (root === parse(root).root) throw new HttpError(400, '专用存储根目录不能是磁盘或文件系统根目录。')
  if (directory === parse(directory).root) throw new HttpError(400, '不能把磁盘或文件系统根目录直接作为存储目录。')
  if (!insideDirectory(root, directory)) {
    throw new HttpError(400, `存储目录必须位于专用存储根目录内：${root}`)
  }
  if (directory === resolve(cwd) || directory === resolve(cwd, '.data')) {
    throw new HttpError(400, '请选择独立存储文件夹，不能直接使用项目根目录或数据根目录。')
  }
  return directory
}

export function verifyStorageDirectory(value: unknown, cwd = process.cwd(), storageRoot = resolve(cwd, 'storage')) {
  const directory = normalizeStorageDirectory(value, cwd, storageRoot)
  const root = resolve(storageRoot)
  const existed = existsSync(directory)
  try {
    mkdirSync(root, { recursive: true })
    const canonicalRoot = realpathSync(root)
    if (!statSync(canonicalRoot).isDirectory()) throw new HttpError(409, '专用存储根路径不是文件夹。')

    // 在创建任何新目录之前，先校验最近的已存在祖先，避免符号链接把 mkdir 引向根目录之外。
    let ancestor = directory
    while (!existsSync(ancestor)) {
      const parent = dirname(ancestor)
      if (parent === ancestor) throw new HttpError(400, '无法确认目标目录的真实位置。')
      ancestor = parent
    }
    const canonicalAncestor = realpathSync(ancestor)
    if (!insideDirectory(canonicalRoot, canonicalAncestor, true)) {
      throw new HttpError(400, '目标路径包含指向专用存储根目录之外的重定向或符号链接。')
    }
    if (existed && !statSync(directory).isDirectory()) throw new HttpError(409, '目标路径已经存在，但它不是文件夹。')
    mkdirSync(directory, { recursive: true })
    const canonicalDirectory = realpathSync(directory)
    if (!insideDirectory(canonicalRoot, canonicalDirectory)) {
      throw new HttpError(400, '目标目录的真实位置超出专用存储根目录，已拒绝使用。')
    }
    accessSync(canonicalDirectory, constants.R_OK | constants.W_OK)
    const probe = join(canonicalDirectory, `.atelier-write-test-${randomUUID()}.tmp`)
    try {
      writeFileSync(probe, '', { flag: 'wx', mode: 0o600 })
    } finally {
      rmSync(probe, { force: true })
    }
    return { path: canonicalDirectory, created: !existed }
  } catch (reason) {
    if (reason instanceof HttpError) throw reason
    throw new HttpError(400, '目标目录不可读或不可写，请检查路径和文件夹权限。')
  }
}

export function currentDirectoryStatus(directory: string): 'ready' | 'not_created' | 'unavailable' {
  try {
    if (!existsSync(directory)) return 'not_created'
    if (!statSync(directory).isDirectory()) return 'unavailable'
    accessSync(directory, constants.R_OK | constants.W_OK)
    return 'ready'
  } catch {
    return 'unavailable'
  }
}
