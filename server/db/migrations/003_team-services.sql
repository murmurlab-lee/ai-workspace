CREATE TABLE stored_files (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users(id),
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size >= 0),
  storage_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'ready')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
) STRICT;

CREATE INDEX stored_files_project_id ON stored_files(project_id);
CREATE INDEX stored_files_owner_id ON stored_files(owner_id);

CREATE TABLE api_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  service TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  health_url TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  credential_env TEXT NOT NULL DEFAULT '',
  credential_ciphertext TEXT NOT NULL DEFAULT '',
  max_concurrent INTEGER NOT NULL CHECK (max_concurrent BETWEEN 1 AND 100),
  requests_per_minute INTEGER NOT NULL CHECK (requests_per_minute BETWEEN 1 AND 100000),
  status TEXT NOT NULL CHECK (status IN ('connected', 'pending', 'reserved', 'error')),
  last_checked_at TEXT,
  latency_ms INTEGER,
  http_status INTEGER,
  status_message TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE skill_integrations (
  id TEXT PRIMARY KEY,
  provider_id TEXT REFERENCES api_providers(id) ON DELETE SET NULL,
  skill_id TEXT NOT NULL UNIQUE,
  fallback_skill_name TEXT NOT NULL,
  capability TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX skill_integrations_provider_id ON skill_integrations(provider_id);
