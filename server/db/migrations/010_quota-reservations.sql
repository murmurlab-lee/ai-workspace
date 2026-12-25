CREATE TABLE quota_reservations (
  job_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  points INTEGER NOT NULL CHECK (points >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX quota_reservations_user ON quota_reservations(user_id, points);
