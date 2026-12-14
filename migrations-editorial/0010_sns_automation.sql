-- MetaSpec SNS 자동화 (Phase 2)
-- 기존 EDITORIAL_DB(D1)를 재사용한다. 승인 전 게시 금지, 중복 방지 unique 제약.
CREATE TABLE IF NOT EXISTS sns_jobs (
  id TEXT PRIMARY KEY,
  article_slug TEXT NOT NULL,
  article_title TEXT NOT NULL,
  article_url TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('x','instagram')),
  content TEXT NOT NULL,
  image_url TEXT,
  content_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval','approved','scheduled','publishing','published','failed','rejected')),
  quality_score INTEGER NOT NULL DEFAULT 0,
  quality_issues TEXT NOT NULL DEFAULT '[]',
  scheduled_at TEXT,
  approved_at TEXT,
  published_at TEXT,
  external_id TEXT,
  external_url TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (article_slug, platform, content_hash)
);
CREATE INDEX IF NOT EXISTS idx_sns_jobs_status_schedule ON sns_jobs(status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_sns_jobs_article ON sns_jobs(article_slug, platform);
CREATE TABLE IF NOT EXISTS sns_attempts (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES sns_jobs(id),
  attempt_no INTEGER NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('success','failed','config_missing')),
  external_id TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sns_attempts_job ON sns_attempts(job_id, created_at);
