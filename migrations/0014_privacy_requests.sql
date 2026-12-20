-- 개인정보 권리 요구·처리정지 (댓글 D1: metaspec-comments)
-- API도 CREATE TABLE IF NOT EXISTS로 보장하므로 수동 적용은 선택이다.
-- 요구 본문은 본인과 관리자만 조회한다. 이메일 원문은 복사하지 않는다.
CREATE TABLE IF NOT EXISTS privacy_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  nickname TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL CHECK (type IN ('access','correction','deletion','restriction','restriction_release')),
  detail TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','in_progress','completed','rejected')),
  admin_note TEXT NOT NULL DEFAULT '',
  due_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_privacy_requests_user ON privacy_requests(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_privacy_requests_open ON privacy_requests(status, due_at, id);

CREATE TABLE IF NOT EXISTS member_privacy_controls (
  user_id TEXT PRIMARY KEY,
  processing_restricted INTEGER NOT NULL DEFAULT 0 CHECK (processing_restricted IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_privacy_requests_open_unique
  ON privacy_requests(user_id, type)
  WHERE status IN ('received','in_progress');
