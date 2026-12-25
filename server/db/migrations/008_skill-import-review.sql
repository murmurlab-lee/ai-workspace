ALTER TABLE skill_versions ADD COLUMN review_status TEXT NOT NULL DEFAULT 'pending'
  CHECK (review_status IN ('pending', 'approved', 'changes_requested'));
ALTER TABLE skill_versions ADD COLUMN review_note TEXT;
ALTER TABLE skill_versions ADD COLUMN reviewed_by TEXT;
ALTER TABLE skill_versions ADD COLUMN reviewed_at TEXT;
ALTER TABLE skill_versions ADD COLUMN adaptation_report_json TEXT;

UPDATE skill_versions
SET review_status = 'approved', reviewed_at = published_at
WHERE status = 'published';

CREATE INDEX skill_versions_review_status ON skill_versions(skill_id, review_status);

CREATE TRIGGER skill_versions_published_review_immutable
BEFORE UPDATE OF review_status, review_note, reviewed_by, reviewed_at, adaptation_report_json ON skill_versions
WHEN OLD.status = 'published'
BEGIN
  SELECT RAISE(ABORT, 'Published Skill review records are immutable');
END;
