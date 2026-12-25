import type { Member } from '../../src/features/members/types.ts'
import type { SkillAdaptationReport, SkillManifest, SkillReviewStatus, SkillSourceMetadata, SkillStatus, SkillSummary, SkillTestStatus, SkillVersion } from '../../src/registry/types.ts'
import type { AppDatabase } from '../db/index.ts'
import { HttpError } from '../http.ts'
import { builtInManifests } from '../local-registry.ts'
import { findServerExecutionRoute } from '../workers/routes.ts'
import { buildManifestReport, buildSourceImport } from './adaptation.ts'
import { parseSkillManifest } from './manifest.ts'

interface SkillRow {
  id: string
  display_name: string
  short_name: string
  category: string
  description: string
  icon: SkillManifest['icon']
  status: SkillStatus
  current_published_version_id: string | null
  manifest_status: 'valid' | 'invalid'
  adapter_status: 'ready' | 'missing'
  test_status: SkillTestStatus
  source_json: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

interface VersionRow {
  id: string
  skill_id: string
  version: string
  status: SkillStatus
  manifest_json: string
  source_json: string | null
  created_by: string | null
  created_at: string
  published_at: string | null
  review_status: SkillReviewStatus
  review_note: string | null
  reviewed_by: string | null
  reviewed_at: string | null
  adaptation_report_json: string | null
}

function json(value: unknown) {
  return value === undefined ? null : JSON.stringify(value)
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function testStatus(manifest: SkillManifest): SkillTestStatus {
  return manifest.adaptation?.status === 'tested' ? 'passed' : 'untested'
}

function requireAdmin(actor: Member) {
  if (actor.accessRole !== 'admin') throw new HttpError(403, '当前账号没有管理员权限。')
}

export class SkillRegistryService {
  private readonly database: AppDatabase

  constructor(database: AppDatabase) {
    this.database = database
    this.seedBuiltIns()
  }

  private seedBuiltIns() {
    this.database.transaction((connection) => {
      const exists = connection.prepare('SELECT 1 FROM skills WHERE id = ?')
      const removed = connection.prepare('SELECT 1 FROM skill_removals WHERE skill_id = ?')
      const insertSkill = connection.prepare(`INSERT INTO skills (
        id, display_name, short_name, category, description, icon, status,
        current_published_version_id, manifest_status, adapter_status, test_status,
        source_json, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'valid', ?, ?, ?, NULL, ?, ?)`)
      const insertVersion = connection.prepare(`INSERT INTO skill_versions (
        id, skill_id, version, status, manifest_json, source_json, created_by, created_at, published_at,
        review_status, reviewed_at
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, 'approved', ?)`)
      for (const source of builtInManifests) {
        const manifest = parseSkillManifest(source)
        if (exists.get(manifest.name) || removed.get(manifest.name)) continue
        const now = new Date().toISOString()
        const versionId = `${manifest.name}@${manifest.version}`
        const publishedAt = manifest.status === 'published' ? manifest.adaptation?.testedAt ?? manifest.source?.importedAt ?? now : null
        const route = findServerExecutionRoute(manifest)
        insertSkill.run(
          manifest.name, manifest.display_name, manifest.short_name, manifest.category,
          manifest.description, manifest.icon, manifest.status,
          manifest.status === 'published' ? versionId : null,
          route ? 'ready' : 'missing', testStatus(manifest), json(manifest.source), now, now,
        )
        insertVersion.run(versionId, manifest.name, manifest.version, manifest.status, JSON.stringify(manifest), json(manifest.source), now, publishedAt, publishedAt)
      }
    })
  }

  private skillRow(skillId: string) {
    const row = this.database.connection.prepare('SELECT * FROM skills WHERE id = ?').get(skillId) as SkillRow | undefined
    if (!row) throw new HttpError(404, 'Skill 不存在。')
    return row
  }

  private versionRows(skillId: string) {
    return this.database.connection.prepare('SELECT * FROM skill_versions WHERE skill_id = ? ORDER BY created_at DESC, rowid DESC').all(skillId) as unknown as VersionRow[]
  }

  private toVersion(row: VersionRow): SkillVersion {
    return {
      id: row.id,
      skillId: row.skill_id,
      version: row.version,
      status: row.status,
      publishedAt: row.published_at,
      manifest: JSON.parse(row.manifest_json) as SkillManifest,
      reviewStatus: row.review_status,
      reviewNote: row.review_note ?? undefined,
      reviewedBy: row.reviewed_by ?? undefined,
      reviewedAt: row.reviewed_at ?? undefined,
      adaptationReport: row.adaptation_report_json ? JSON.parse(row.adaptation_report_json) as SkillAdaptationReport : undefined,
    }
  }

  private toSummary(row: SkillRow, includeDisabled = true): SkillSummary {
    const versions = this.versionRows(row.id).map((version) => this.toVersion(version))
    const latestVersion = versions.find((version) => version.id === row.current_published_version_id) ?? versions[0]
    if (!latestVersion) throw new HttpError(500, `Skill ${row.id} 缺少版本记录。`)
    const adapterStatus = findServerExecutionRoute(latestVersion.manifest) ? 'ready' : 'missing'
    return {
      id: row.id,
      name: row.id,
      displayName: row.display_name,
      shortName: row.short_name,
      category: row.category,
      description: row.description,
      icon: row.icon,
      latestVersion: clone(latestVersion),
      versions: includeDisabled ? clone(versions) : clone(versions.filter((version) => version.status === 'published')),
      registryStatus: row.status,
      currentPublishedVersionId: row.current_published_version_id,
      manifestStatus: row.manifest_status,
      adapterStatus,
      testStatus: row.test_status,
      source: row.source_json ? JSON.parse(row.source_json) as SkillSourceMetadata : undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  list(actor: Member) {
    const admin = actor.accessRole === 'admin'
    const rows = (admin
      ? this.database.connection.prepare('SELECT * FROM skills ORDER BY created_at, id').all()
      : this.database.connection.prepare("SELECT * FROM skills WHERE status = 'published' ORDER BY created_at, id").all()) as unknown as SkillRow[]
    return rows.map((row) => this.toSummary(row, admin))
  }

  get(actor: Member, skillId: string) {
    requireAdmin(actor)
    return this.toSummary(this.skillRow(skillId))
  }

  listVersions(actor: Member, skillId: string) {
    requireAdmin(actor)
    this.skillRow(skillId)
    return this.versionRows(skillId).map((row) => this.toVersion(row))
  }

  create(actor: Member, value: unknown, source?: unknown) {
    requireAdmin(actor)
    const { manifest: draft, report } = source === undefined ? buildManifestReport(value) : buildSourceImport(value, source)
    const now = new Date().toISOString()
    const versionId = `${draft.name}@${draft.version}`
    this.database.transaction((connection) => {
      if (connection.prepare('SELECT 1 FROM skills WHERE id = ?').get(draft.name)) throw new HttpError(409, '这个 Skill ID 已存在。')
      if (connection.prepare('SELECT 1 FROM skills WHERE display_name = ? COLLATE NOCASE').get(draft.display_name)) throw new HttpError(409, '这个 Skill 名称已被使用。')
      connection.prepare(`INSERT INTO skills (
        id, display_name, short_name, category, description, icon, status,
        current_published_version_id, manifest_status, adapter_status, test_status,
        source_json, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'draft', NULL, 'valid', ?, ?, ?, ?, ?, ?)`).run(
        draft.name, draft.display_name, draft.short_name, draft.category, draft.description, draft.icon,
        findServerExecutionRoute(draft) ? 'ready' : 'missing', report.status, json(draft.source), actor.id, now, now,
      )
      connection.prepare(`INSERT INTO skill_versions (
        id, skill_id, version, status, manifest_json, source_json, created_by, created_at, published_at,
        review_status, adaptation_report_json
      ) VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, NULL, 'pending', ?)`).run(versionId, draft.name, draft.version, JSON.stringify(draft), json(draft.source), actor.id, now, JSON.stringify(report))
      connection.prepare('DELETE FROM skill_removals WHERE skill_id = ?').run(draft.name)
    })
    return this.toSummary(this.skillRow(draft.name))
  }

  addVersion(actor: Member, skillId: string, value: unknown, source?: unknown) {
    requireAdmin(actor)
    this.skillRow(skillId)
    const { manifest, report } = source === undefined ? buildManifestReport(value) : buildSourceImport(value, source)
    if (manifest.name !== skillId) throw new HttpError(400, '新版本 Manifest 的 Skill ID 必须保持不变。')
    const now = new Date().toISOString()
    const versionId = `${skillId}@${manifest.version}`
    this.database.transaction((connection) => {
      if (connection.prepare('SELECT 1 FROM skill_versions WHERE id = ?').get(versionId)) throw new HttpError(409, '这个 Skill 版本已存在；已发布版本不可覆盖。')
      connection.prepare(`INSERT INTO skill_versions (
        id, skill_id, version, status, manifest_json, source_json, created_by, created_at, published_at,
        review_status, adaptation_report_json
      ) VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, NULL, 'pending', ?)`).run(versionId, skillId, manifest.version, JSON.stringify(manifest), json(manifest.source), actor.id, now, JSON.stringify(report))
      connection.prepare('UPDATE skills SET updated_at = ? WHERE id = ?').run(now, skillId)
    })
    return this.toVersion(this.database.connection.prepare('SELECT * FROM skill_versions WHERE id = ?').get(versionId) as unknown as VersionRow)
  }

  rename(actor: Member, skillId: string, value: unknown) {
    requireAdmin(actor)
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 40) throw new HttpError(400, 'Skill 名称需为 1–40 个字符。')
    const displayName = value.trim()
    this.skillRow(skillId)
    if (this.database.connection.prepare('SELECT 1 FROM skills WHERE display_name = ? COLLATE NOCASE AND id <> ?').get(displayName, skillId)) throw new HttpError(409, '这个 Skill 名称已被使用。')
    this.database.connection.prepare('UPDATE skills SET display_name = ?, updated_at = ? WHERE id = ?').run(displayName, new Date().toISOString(), skillId)
    return this.toSummary(this.skillRow(skillId))
  }

  review(actor: Member, skillId: string, versionId: unknown, decision: unknown, note: unknown) {
    requireAdmin(actor)
    this.skillRow(skillId)
    if (typeof versionId !== 'string') throw new HttpError(400, '请选择要审核的版本。')
    if (!['approved', 'changes_requested'].includes(String(decision))) throw new HttpError(400, '审核决定无效。')
    if (note !== undefined && typeof note !== 'string') throw new HttpError(400, '审核意见格式无效。')
    const reviewNote = typeof note === 'string' ? note.trim() : ''
    if (reviewNote.length > 1000) throw new HttpError(400, '审核意见不能超过 1000 个字符。')
    if (decision === 'changes_requested' && !reviewNote) throw new HttpError(400, '退回修改时必须填写审核意见。')
    const row = this.database.connection.prepare('SELECT * FROM skill_versions WHERE id = ? AND skill_id = ?').get(versionId, skillId) as VersionRow | undefined
    if (!row) throw new HttpError(404, '要审核的 Skill 版本不存在。')
    if (row.status !== 'draft') throw new HttpError(409, '已发布版本的审核记录不可修改。')
    const report = row.adaptation_report_json
      ? JSON.parse(row.adaptation_report_json) as SkillAdaptationReport
      : buildManifestReport(JSON.parse(row.manifest_json)).report
    if (decision === 'approved' && report.status !== 'passed') throw new HttpError(409, '结构适配检查未通过，不能审核通过。')
    const now = new Date().toISOString()
    this.database.transaction((connection) => {
      connection.prepare(`UPDATE skill_versions SET review_status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?,
        adaptation_report_json = ? WHERE id = ?`)
        .run(String(decision), reviewNote || null, actor.id, now, JSON.stringify(report), versionId)
      connection.prepare('UPDATE skills SET updated_at = ? WHERE id = ?').run(now, skillId)
    })
    return this.toSummary(this.skillRow(skillId))
  }

  publish(actor: Member, skillId: string, versionId: unknown) {
    requireAdmin(actor)
    const skill = this.skillRow(skillId)
    if (skill.status === 'disabled') throw new HttpError(409, '这个 Skill 已卸载，请通过重新加载受控恢复，不能直接发布版本。')
    if (typeof versionId !== 'string') throw new HttpError(400, '请选择要发布的版本。')
    const row = this.database.connection.prepare('SELECT * FROM skill_versions WHERE id = ? AND skill_id = ?').get(versionId, skillId) as VersionRow | undefined
    if (!row) throw new HttpError(404, '要发布的 Skill 版本不存在。')
    if (row.review_status !== 'approved') throw new HttpError(409, '这个版本尚未通过人工审核，不能发布。')
    const report = row.adaptation_report_json ? JSON.parse(row.adaptation_report_json) as SkillAdaptationReport : undefined
    if (report ? report.status !== 'passed' : row.status !== 'published') {
      throw new HttpError(409, '这个版本缺少通过的服务端结构适配报告，不能发布。')
    }
    const manifest = parseSkillManifest(JSON.parse(row.manifest_json))
    const now = new Date().toISOString()
    this.database.transaction((connection) => {
      connection.prepare("UPDATE skill_versions SET status = 'published', published_at = COALESCE(published_at, ?) WHERE id = ?").run(now, versionId)
      connection.prepare(`UPDATE skills SET
        status = 'published', current_published_version_id = ?, manifest_status = 'valid',
        adapter_status = ?, test_status = ?, source_json = ?, updated_at = ? WHERE id = ?`)
        .run(versionId, findServerExecutionRoute(manifest) ? 'ready' : 'missing', report?.status ?? testStatus(manifest), json(manifest.source), now, skillId)
    })
    return this.toSummary(this.skillRow(skillId))
  }

  disable(actor: Member, skillId: string) {
    requireAdmin(actor)
    this.skillRow(skillId)
    this.database.connection.prepare("UPDATE skills SET status = 'disabled', updated_at = ? WHERE id = ?").run(new Date().toISOString(), skillId)
    return this.toSummary(this.skillRow(skillId))
  }

  enable(actor: Member, skillId: string) {
    requireAdmin(actor)
    const row = this.skillRow(skillId)
    if (row.status !== 'disabled') throw new HttpError(409, '只有已卸载的 Skill 可以重新加载。')
    const published = this.database.connection.prepare("SELECT 1 FROM skill_versions WHERE id = ? AND skill_id = ? AND status = 'published'").get(row.current_published_version_id, skillId)
    if (!row.current_published_version_id || !published) throw new HttpError(409, '没有可恢复的已发布版本，请先完成审核与发布。')
    this.database.connection.prepare("UPDATE skills SET status = 'published', updated_at = ? WHERE id = ?").run(new Date().toISOString(), skillId)
    return this.toSummary(this.skillRow(skillId))
  }

  remove(actor: Member, skillId: string, confirmation: unknown) {
    requireAdmin(actor)
    this.skillRow(skillId)
    if (confirmation !== skillId) throw new HttpError(400, '永久删除需要确认完整的 Skill ID。')
    this.database.transaction((connection) => {
      const references = connection.prepare(`SELECT
        (SELECT COUNT(*) FROM queue_jobs WHERE skill_id = ?) +
        (SELECT COUNT(*) FROM artifacts WHERE json_extract(artifact_json, '$.skillId') = ?) AS count`).get(skillId, skillId) as { count: number }
      if (Number(references.count) > 0) {
        throw new HttpError(409, `这个 Skill 已被 ${references.count} 条历史任务或成果引用，只能卸载，不能永久删除。`)
      }
      const now = new Date().toISOString()
      connection.prepare('INSERT INTO skill_removals (skill_id, deleted_by, deleted_at) VALUES (?, ?, ?)').run(skillId, actor.id, now)
      connection.prepare('DELETE FROM skill_integrations WHERE skill_id = ?').run(skillId)
      connection.prepare('DELETE FROM skill_provider_routes WHERE skill_id = ?').run(skillId)
      connection.prepare('DELETE FROM queue_integrations WHERE skill_id = ?').run(skillId)
      connection.prepare('DELETE FROM skill_versions WHERE skill_id = ?').run(skillId)
      connection.prepare('DELETE FROM skills WHERE id = ?').run(skillId)
    })
    return { id: skillId, deleted: true as const }
  }

  /** Internal task-submission boundary; only the current published version is runnable. */
  manifestForNewTask(skillVersionId: string) {
    const row = this.database.connection.prepare(`SELECT v.*, s.status AS skill_status, s.current_published_version_id
      FROM skill_versions v JOIN skills s ON s.id = v.skill_id WHERE v.id = ?`).get(skillVersionId) as (VersionRow & { skill_status: SkillStatus; current_published_version_id: string | null }) | undefined
    if (!row) throw new HttpError(404, 'Skill 版本不存在，请从服务端 Registry 选择有效版本。')
    if (row.skill_status === 'disabled') throw new HttpError(409, '这个 Skill 已卸载，不能新建任务；历史任务与成果不受影响。')
    if (row.skill_status !== 'published' || row.status !== 'published' || row.current_published_version_id !== skillVersionId) {
      throw new HttpError(409, '这个 Skill 版本尚未发布或已有新版本，请使用当前发布版本。')
    }
    return parseSkillManifest(JSON.parse(row.manifest_json))
  }
}
