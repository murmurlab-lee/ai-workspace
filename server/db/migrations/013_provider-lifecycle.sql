ALTER TABLE api_providers ADD COLUMN disabled_at TEXT;

CREATE INDEX api_providers_disabled_at ON api_providers(disabled_at) WHERE disabled_at IS NOT NULL;
