-- Stage 6: approved article publishing records (duplicate / overwrite prevention).
CREATE TABLE IF NOT EXISTS publish_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id INTEGER NOT NULL REFERENCES articles(id),
  slug TEXT NOT NULL,
  file_path TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  github_commit_sha TEXT,
  github_commit_url TEXT,
  status TEXT NOT NULL DEFAULT "published",
  published_by TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(article_id, content_hash)
);
CREATE INDEX IF NOT EXISTS idx_publish_records_slug ON publish_records(slug);
