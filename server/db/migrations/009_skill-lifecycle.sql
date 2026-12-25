CREATE TABLE skill_removals (
  skill_id TEXT PRIMARY KEY,
  deleted_by TEXT NOT NULL REFERENCES users(id),
  deleted_at TEXT NOT NULL
) STRICT;

DROP TRIGGER skill_versions_immutable_delete;

CREATE TRIGGER skill_versions_immutable_delete
BEFORE DELETE ON skill_versions
WHEN NOT EXISTS (SELECT 1 FROM skill_removals WHERE skill_id = OLD.skill_id)
BEGIN
  SELECT RAISE(ABORT, 'Skill versions are immutable');
END;

CREATE INDEX skill_removals_deleted_at ON skill_removals(deleted_at);
