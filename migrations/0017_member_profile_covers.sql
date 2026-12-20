CREATE TABLE IF NOT EXISTS member_profile_covers (
  user_id TEXT PRIMARY KEY,
  public_token TEXT NOT NULL UNIQUE,
  r2_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
