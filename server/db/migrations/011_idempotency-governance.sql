ALTER TABLE queue_operations ADD COLUMN fingerprint TEXT;

ALTER TABLE queue_lease_requests ADD COLUMN created_at TEXT NOT NULL DEFAULT '';
