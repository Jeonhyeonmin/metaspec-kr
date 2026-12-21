-- 팔로우·팔로워. API도 CREATE TABLE IF NOT EXISTS로 보장하므로 수동 적용은 선택이다.
CREATE TABLE IF NOT EXISTS member_follows (
  follower_id TEXT NOT NULL, following_id TEXT NOT NULL,
  follower_nickname TEXT NOT NULL DEFAULT '', following_nickname TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (follower_id, following_id),
  CHECK (follower_id <> following_id)
);
CREATE INDEX IF NOT EXISTS idx_member_follows_following ON member_follows(following_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_member_follows_follower ON member_follows(follower_id, created_at DESC);
