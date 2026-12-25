CREATE TABLE storage_object_ownership (
  storage_key TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
) STRICT;

INSERT INTO storage_object_ownership (storage_key, created_at)
SELECT storage_key, created_at FROM stored_files;

INSERT INTO storage_object_ownership (storage_key, created_at)
SELECT '.' || id || '.upload', created_at FROM stored_files
WHERE status = 'pending'
ON CONFLICT(storage_key) DO NOTHING;
