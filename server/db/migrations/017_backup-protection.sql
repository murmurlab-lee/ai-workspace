CREATE TABLE backup_protection_leases (
  id TEXT PRIMARY KEY,
  storage_dir TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
) STRICT;

CREATE INDEX backup_protection_leases_expiry ON backup_protection_leases(expires_at);
CREATE INDEX backup_protection_leases_storage ON backup_protection_leases(storage_dir, expires_at);
