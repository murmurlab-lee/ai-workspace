ALTER TABLE users ADD COLUMN profile_setup_required INTEGER NOT NULL DEFAULT 0 CHECK (profile_setup_required IN (0, 1));
