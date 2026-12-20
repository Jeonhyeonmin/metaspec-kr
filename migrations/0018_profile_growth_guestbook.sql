-- 프로필 개편: 레벨·XP, 활동 뱃지, 게이머 3문 3답, 방명록 (댓글 D1)
-- API도 CREATE TABLE IF NOT EXISTS로 보장하므로 수동 적용은 선택이다.
-- XP는 활동 행에서 파생되는 이벤트를 고유 키로 저장한다. 글·댓글 삭제 시
-- 동기화에서 이벤트가 빠지므로 중복 지급과 삭제 후 잔존이 없다.
ALTER TABLE member_public_profiles ADD COLUMN qa_current_game TEXT NOT NULL DEFAULT '';
ALTER TABLE member_public_profiles ADD COLUMN qa_waiting_game TEXT NOT NULL DEFAULT '';
ALTER TABLE member_public_profiles ADD COLUMN qa_platform TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS member_xp_events (
  event_key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  xp INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_member_xp_user ON member_xp_events(user_id, kind);

CREATE TABLE IF NOT EXISTS member_badges (
  user_id TEXT NOT NULL,
  badge_key TEXT NOT NULL,
  earned_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, badge_key)
);

CREATE TABLE IF NOT EXISTS member_guestbook (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id TEXT NOT NULL,
  author_id TEXT,
  author_nickname TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','deleted')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_member_guestbook_owner ON member_guestbook(owner_id, status, id DESC);
CREATE INDEX IF NOT EXISTS idx_member_guestbook_author ON member_guestbook(author_id, created_at DESC);
