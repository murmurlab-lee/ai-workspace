CREATE TABLE skills (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  icon TEXT NOT NULL CHECK (icon IN ('calendar', 'presentation', 'box', 'file', 'sparkles')),
  status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'disabled')),
  current_published_version_id TEXT,
  manifest_status TEXT NOT NULL CHECK (manifest_status IN ('valid', 'invalid')),
  adapter_status TEXT NOT NULL CHECK (adapter_status IN ('ready', 'missing')),
  test_status TEXT NOT NULL CHECK (test_status IN ('untested', 'passed', 'failed')),
  source_json TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE skill_versions (
  id TEXT PRIMARY KEY,
  skill_id TEXT NOT NULL REFERENCES skills(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'disabled')),
  manifest_json TEXT NOT NULL,
  source_json TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  published_at TEXT,
  UNIQUE (skill_id, version)
) STRICT;

CREATE INDEX skill_versions_skill_created ON skill_versions(skill_id, created_at DESC);
CREATE INDEX skills_status ON skills(status);

CREATE TRIGGER skill_versions_immutable_update
BEFORE UPDATE OF id, skill_id, version, manifest_json, source_json, created_by, created_at ON skill_versions
BEGIN
  SELECT RAISE(ABORT, 'Skill versions are immutable');
END;

CREATE TRIGGER skill_versions_immutable_delete
BEFORE DELETE ON skill_versions
BEGIN
  SELECT RAISE(ABORT, 'Skill versions are immutable');
END;
