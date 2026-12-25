ALTER TABLE api_providers ADD COLUMN base_url TEXT NOT NULL DEFAULT '';

CREATE TABLE skill_provider_routes (
  id TEXT PRIMARY KEY,
  skill_id TEXT NOT NULL,
  role TEXT NOT NULL,
  provider_id TEXT NOT NULL REFERENCES api_providers(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(skill_id, role)
) STRICT;

CREATE INDEX skill_provider_routes_provider_id ON skill_provider_routes(provider_id);
