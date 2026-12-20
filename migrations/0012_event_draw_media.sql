-- 이벤트 추첨·당첨자·갤러리 업로드 (댓글 D1: metaspec-comments)
-- API도 CREATE TABLE IF NOT EXISTS로 보장하므로 수동 적용은 선택이다.
-- 당첨자 정보는 AES-GCM 암호문만 저장한다. 키는 WINNER_INFO_KEY 환경 변수에만 둔다.
ALTER TABLE campaigns ADD COLUMN winner_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE campaigns ADD COLUMN reserve_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE campaigns ADD COLUMN prize_value_krw INTEGER NOT NULL DEFAULT 0;
ALTER TABLE campaign_entries ADD COLUMN nickname TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS campaign_draws (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id),
  attempt_no INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'frozen' CHECK (status IN ('frozen','drawn','superseded','cancelled')),
  entrant_count INTEGER NOT NULL,
  entrant_hash TEXT NOT NULL,
  entrant_tokens TEXT NOT NULL DEFAULT '[]',
  seed TEXT NOT NULL,
  seed_hash TEXT NOT NULL,
  winner_count INTEGER NOT NULL,
  reserve_count INTEGER NOT NULL DEFAULT 0,
  redraw_reason TEXT,
  frozen_at TEXT NOT NULL DEFAULT (datetime('now')),
  drawn_at TEXT,
  UNIQUE(campaign_id, attempt_no)
);

CREATE TABLE IF NOT EXISTS campaign_winners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  draw_id INTEGER NOT NULL REFERENCES campaign_draws(id),
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id),
  user_id TEXT NOT NULL,
  nickname TEXT NOT NULL DEFAULT '',
  rank INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('winner','reserve')),
  status TEXT NOT NULL DEFAULT 'selected' CHECK (status IN ('selected','reserve','info_submitted','forfeited','expired','completed')),
  info_deadline_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(draw_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_campaign_winners_campaign ON campaign_winners(campaign_id, draw_id, rank);
CREATE INDEX IF NOT EXISTS idx_campaign_winners_user ON campaign_winners(user_id, id DESC);

CREATE TABLE IF NOT EXISTS winner_info (
  winner_id INTEGER PRIMARY KEY REFERENCES campaign_winners(id),
  ciphertext TEXT,
  iv TEXT,
  key_version INTEGER NOT NULL DEFAULT 1,
  consent_version TEXT NOT NULL DEFAULT '',
  submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
  purge_after TEXT NOT NULL,
  purged_at TEXT
);

CREATE TABLE IF NOT EXISTS portal_media (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id TEXT NOT NULL,
  public_token TEXT NOT NULL UNIQUE,
  r2_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  status TEXT NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded','attached','deleted')),
  post_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_portal_media_owner ON portal_media(owner_id, status, id DESC);
