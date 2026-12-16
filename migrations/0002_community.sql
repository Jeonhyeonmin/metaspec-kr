-- 실시간 서버 체감 레이더 + 디스코드 웹훅 구독 (댓글 D1: metaspec-comments)
-- API가 CREATE TABLE IF NOT EXISTS로도 보장하므로 수동 적용은 선택이다.
CREATE TABLE IF NOT EXISTS server_pulse (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok','lag','down')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_server_pulse_game_created ON server_pulse(game_id, created_at DESC);
CREATE TABLE IF NOT EXISTS discord_webhooks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  webhook_url TEXT NOT NULL UNIQUE,
  categories TEXT NOT NULL DEFAULT '["전체"]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
