import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { Member } from '../../src/features/members/types.ts'
import type { AppDatabase } from '../db/index.ts'
import { HttpError } from '../http.ts'
import { hashPassword, validatePassword, verifyPassword } from './password.ts'

const SESSION_DAYS = 7
export const DEFAULT_WORKSPACE_NAME = 'Atelier AI'

interface UserRow {
  id: string
  username_normalized: string
  display_name: string
  initials: string
  job_title: string
  password_hash: string
  access_role: 'admin' | 'member'
  is_super_admin: number
  quota_used: number
  quota_limit: number
  base_tasks: number
  last_active: string
  created_at: string
  updated_at: string
  disabled_at: string | null
  profile_setup_required: number
  auth_version: number
}

interface SessionRow {
  token_hash: string
  expires_at: string
}

export interface AuthSession {
  token: string
  expiresAt: string
}

export function normalizeUsername(value: unknown) {
  if (typeof value !== 'string') throw new HttpError(400, '请输入登录用户名。')
  const username = value.trim().toLowerCase()
  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
    throw new HttpError(400, '用户名需为 3–32 位字母、数字、点、下划线或连字符。')
  }
  return username
}

export function validateDisplayName(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 40) {
    throw new HttpError(400, '姓名需为 1–40 个字符。')
  }
  return value.trim()
}

export function validateWorkspaceName(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 60) {
    throw new HttpError(400, '设计公司名称需为 1–60 个字符。')
  }
  return value.trim()
}

export function memberFromRow(row: UserRow): Member {
  return {
    id: row.id,
    username: row.username_normalized,
    name: row.display_name,
    initials: row.initials,
    role: row.job_title,
    accessRole: row.access_role,
    isOwner: row.is_super_admin === 1,
    used: row.quota_used,
    limit: row.quota_limit,
    baseTasks: row.base_tasks,
    lastActive: row.last_active,
  }
}

function initialsFor(name: string) {
  const parts = name.split(/\s+/).filter(Boolean)
  if (parts.length > 1) return parts.map((part) => part[0]).join('').slice(0, 2).toUpperCase()
  return name.slice(0, 2).toUpperCase()
}

function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export class AuthService {
  readonly database: AppDatabase
  private readonly passwordVerifier: typeof verifyPassword

  constructor(database: AppDatabase, passwordVerifier: typeof verifyPassword = verifyPassword) {
    this.database = database
    this.passwordVerifier = passwordVerifier
  }

  needsSetup() {
    const row = this.database.connection.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number }
    return Number(row.count) === 0
  }

  getWorkspaceName() {
    const row = this.database.connection.prepare("SELECT value FROM app_metadata WHERE key = 'workspace_name'").get() as { value: string } | undefined
    return row?.value.trim() || DEFAULT_WORKSPACE_NAME
  }

  getUser(userId: string) {
    const row = this.database.connection.prepare('SELECT * FROM users WHERE id = ? AND disabled_at IS NULL').get(userId) as UserRow | undefined
    return row ? memberFromRow(row) : null
  }

  requiresProfileSetup(userId: string) {
    const row = this.database.connection.prepare('SELECT profile_setup_required FROM users WHERE id = ? AND disabled_at IS NULL').get(userId) as { profile_setup_required: number } | undefined
    return row?.profile_setup_required === 1
  }

  getUserIncludingDisabled(userId: string) {
    const row = this.database.connection.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow | undefined
    return row ? memberFromRow(row) : null
  }

  listUsers() {
    const rows = this.database.connection.prepare('SELECT * FROM users WHERE disabled_at IS NULL ORDER BY created_at').all() as unknown as UserRow[]
    return rows.map(memberFromRow)
  }

  async setup(input: { username: unknown; displayName: unknown; password: unknown; jobTitle?: unknown; workspaceName?: unknown }) {
    // 已安装时先做前置拒绝，避免为无效重复安装执行密码哈希。
    if (!this.needsSetup()) throw new HttpError(409, '初始超级管理员已创建，请直接登录。')
    const username = normalizeUsername(input.username)
    const displayName = validateDisplayName(input.displayName)
    const workspaceName = input.workspaceName === undefined ? DEFAULT_WORKSPACE_NAME : validateWorkspaceName(input.workspaceName)
    const password = validatePassword(input.password)
    const passwordHash = await hashPassword(password)
    const now = new Date().toISOString()
    const userId = randomUUID()
    const jobTitle = typeof input.jobTitle === 'string' && input.jobTitle.trim() ? input.jobTitle.trim().slice(0, 40) : '设计总监'
    this.database.transaction((database) => {
      const count = database.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number }
      if (Number(count.count) !== 0) throw new HttpError(409, '初始超级管理员已创建，请直接登录。')
      database.prepare(`INSERT INTO users (
        id, username_normalized, display_name, initials, job_title, password_hash,
        access_role, is_super_admin, quota_limit, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'admin', 1, 120, ?, ?)`)
        .run(userId, username, displayName, initialsFor(displayName), jobTitle, passwordHash, now, now)
      database.prepare(`INSERT INTO app_metadata (key, value, updated_at) VALUES ('teamQuota', ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
        .run(JSON.stringify({ totalLimit: 600, tokensPerPoint: 10000 }), now)
      database.prepare(`INSERT INTO app_metadata (key, value, updated_at) VALUES ('workspace_name', ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
        .run(workspaceName, now)
    })
    const user = this.getUser(userId)
    if (!user) throw new HttpError(500, '初始管理员创建失败。')
    return { user, session: this.createSession(userId), workspaceName }
  }

  async login(usernameInput: unknown, passwordInput: unknown) {
    const username = normalizeUsername(usernameInput)
    const password = typeof passwordInput === 'string' ? passwordInput : ''
    const row = this.database.connection.prepare('SELECT * FROM users WHERE username_normalized = ? AND disabled_at IS NULL').get(username) as UserRow | undefined
    if (!row || !await this.passwordVerifier(password, row.password_hash)) throw new HttpError(401, '用户名或密码错误。')
    return this.database.transaction((database) => {
      const latest = database.prepare('SELECT * FROM users WHERE id = ? AND disabled_at IS NULL').get(row.id) as UserRow | undefined
      if (!latest || latest.username_normalized !== username || latest.password_hash !== row.password_hash || latest.auth_version !== row.auth_version) {
        throw new HttpError(401, '用户名或密码错误。')
      }
      database.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString())
      return {
        user: memberFromRow(latest),
        session: this.createSessionUsing(database, row.id),
        profileSetupRequired: latest.profile_setup_required === 1,
      }
    })
  }

  async completeProfileSetup(userId: string, currentToken: string | undefined, input: { username?: unknown; displayName?: unknown; password?: unknown }) {
    const row = this.database.connection.prepare('SELECT * FROM users WHERE id = ? AND disabled_at IS NULL').get(userId) as UserRow | undefined
    if (!row) throw new HttpError(401, '登录状态已失效，请重新登录。')
    if (row.profile_setup_required !== 1) throw new HttpError(409, '首次登录设置已完成，请直接登录。')
    const username = normalizeUsername(input.username)
    const displayName = validateDisplayName(input.displayName)
    const passwordHash = await hashPassword(validatePassword(input.password))
    const now = new Date().toISOString()
    try {
      this.database.transaction((database) => {
        const result = database.prepare(`UPDATE users SET username_normalized = ?, display_name = ?, initials = ?,
          password_hash = ?, profile_setup_required = 0, auth_version = auth_version + 1, updated_at = ?
          WHERE id = ? AND disabled_at IS NULL AND profile_setup_required = 1 AND auth_version = ? AND password_hash = ?`)
          .run(username, displayName, initialsFor(displayName), passwordHash, now, userId, row.auth_version, row.password_hash)
        if (result.changes !== 1) throw new HttpError(409, '账号认证状态已变化，请重新登录后再完成设置。')
        database.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(userId, currentToken ? tokenHash(currentToken) : '')
      })
    } catch (reason) {
      if (reason instanceof Error && reason.message.includes('UNIQUE')) throw new HttpError(409, '登录用户名已存在。')
      throw reason
    }
    const user = this.getUser(userId)
    if (!user) throw new HttpError(500, '首次登录设置保存失败。')
    return { user }
  }

  private createSessionUsing(database: AppDatabase['connection'], userId: string): AuthSession {
    const token = randomBytes(32).toString('base64url')
    const now = new Date()
    const expiresAt = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString()
    database.prepare('INSERT INTO sessions (id, user_id, token_hash, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), userId, tokenHash(token), now.toISOString(), now.toISOString(), expiresAt)
    return { token, expiresAt }
  }

  createSession(userId: string): AuthSession {
    return this.createSessionUsing(this.database.connection, userId)
  }

  resolveToken(token: string | undefined) {
    if (!token) return null
    const hash = tokenHash(token)
    const now = new Date().toISOString()
    const session = this.database.connection.prepare('SELECT user_id, token_hash, expires_at FROM sessions WHERE token_hash = ?').get(hash) as (SessionRow & { user_id: string }) | undefined
    if (!session) return null
    if (session.expires_at <= now) {
      this.database.connection.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash)
      return null
    }
    const user = this.getUser(session.user_id)
    if (!user) {
      this.database.connection.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash)
      return null
    }
    this.database.connection.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(now, hash)
    return user
  }

  logout(token: string | undefined) {
    if (token) this.database.connection.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token))
  }

  async changePassword(userId: string, currentToken: string | undefined, currentPassword: unknown, nextPassword: unknown) {
    const row = this.database.connection.prepare('SELECT * FROM users WHERE id = ? AND disabled_at IS NULL').get(userId) as UserRow | undefined
    if (!row || typeof currentPassword !== 'string' || !await this.passwordVerifier(currentPassword, row.password_hash)) {
      throw new HttpError(400, '当前密码不正确。')
    }
    const passwordHash = await hashPassword(validatePassword(nextPassword))
    this.database.transaction((database) => {
      const updated = database.prepare(`UPDATE users SET password_hash = ?, auth_version = auth_version + 1, updated_at = ?
        WHERE id = ? AND disabled_at IS NULL AND auth_version = ? AND password_hash = ?`)
        .run(passwordHash, new Date().toISOString(), userId, row.auth_version, row.password_hash)
      if (updated.changes !== 1) throw new HttpError(409, '账号认证状态已变化，请重新登录后再修改密码。')
      database.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(userId, currentToken ? tokenHash(currentToken) : '')
    })
  }
}
