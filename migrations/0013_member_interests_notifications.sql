-- 관심 게임 회원 동기화·사이트 안 알림·관리자 2단계 인증 기록 (댓글 D1)
-- API도 CREATE TABLE IF NOT EXISTS로 보장하므로 수동 적용은 선택이다.
CREATE TABLE IF NOT EXISTS member_interest_games (
  user_id TEXT NOT NULL,
  game_slug TEXT NOT NULL,
  game_name TEXT NOT NULL DEFAULT '',
  release_alert INTEGER NOT NULL DEFAULT 0 CHECK (release_alert IN (0,1)),
  alert_enabled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, game_slug)
);
CREATE INDEX IF NOT EXISTS idx_member_interest_user ON member_interest_games(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS member_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('comment','reply','release')),
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  href TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_member_notifications_user ON member_notifications(user_id, read_at, id DESC);

CREATE TABLE IF NOT EXISTS admin_login_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_totp_used (
  counter INTEGER PRIMARY KEY,
  used_at INTEGER NOT NULL
);
