CREATE TABLE queue_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  initialized INTEGER NOT NULL DEFAULT 0 CHECK (initialized IN (0, 1)),
  legacy_source TEXT,
  imported_at TEXT
) STRICT;

CREATE TABLE queue_jobs (
  id TEXT PRIMARY KEY,
  skill_id TEXT NOT NULL,
  skill_version_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  project_id TEXT,
  project_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'completed', 'running', 'waiting_confirmation', 'failed')),
  progress INTEGER NOT NULL CHECK (progress BETWEEN 0 AND 100),
  cost INTEGER NOT NULL DEFAULT 0 CHECK (cost >= 0),
  current_step TEXT NOT NULL,
  current_step_index INTEGER NOT NULL CHECK (current_step_index >= 0),
  attempt INTEGER NOT NULL CHECK (attempt >= 0),
  queue_key TEXT,
  queue_provider_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  queued_at TEXT,
  available_at TEXT,
  started_at TEXT,
  payload_json TEXT NOT NULL
) STRICT;

CREATE INDEX queue_jobs_scheduling ON queue_jobs(status, queue_key, available_at, queued_at, created_at, id);
CREATE INDEX queue_jobs_project ON queue_jobs(project_id, created_at);
CREATE INDEX queue_jobs_owner ON queue_jobs(owner_id, created_at);

CREATE TABLE queue_leases (
  job_id TEXT PRIMARY KEY REFERENCES queue_jobs(id) ON DELETE CASCADE,
  queue_key TEXT NOT NULL,
  attempt INTEGER NOT NULL CHECK (attempt >= 0),
  lease_id TEXT NOT NULL UNIQUE,
  worker_id TEXT NOT NULL,
  request_id TEXT NOT NULL UNIQUE,
  leased_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
) STRICT;

CREATE INDEX queue_leases_expiry ON queue_leases(expires_at);
CREATE INDEX queue_leases_worker ON queue_leases(worker_id, lease_id);

CREATE TABLE queue_lease_requests (
  request_id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL,
  lease_id TEXT NOT NULL
) STRICT;

CREATE TABLE queue_starts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  queue_key TEXT NOT NULL,
  started_at TEXT NOT NULL
) STRICT;

CREATE INDEX queue_starts_rate_limit ON queue_starts(queue_key, started_at);

CREATE TABLE queue_operations (
  key TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  response_json TEXT NOT NULL
) STRICT;

CREATE TABLE queue_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  max_concurrent INTEGER NOT NULL CHECK (max_concurrent >= 1),
  requests_per_minute INTEGER NOT NULL CHECK (requests_per_minute >= 1),
  payload_json TEXT NOT NULL
) STRICT;

CREATE TABLE queue_integrations (
  id TEXT PRIMARY KEY,
  skill_id TEXT NOT NULL UNIQUE,
  provider_id TEXT,
  payload_json TEXT NOT NULL
) STRICT;

CREATE INDEX queue_integrations_provider ON queue_integrations(provider_id);
