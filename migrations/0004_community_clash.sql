-- 실시간 2파전 밸런스 배틀 투표 + 댓글 스팀 플레이타임 인증 배지
CREATE TABLE IF NOT EXISTS clash_votes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  clash_id TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('A', 'B')),
  best_comment TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_clash_votes_clash ON clash_votes(clash_id, side);
ALTER TABLE comments ADD COLUMN verified_playtime_hours REAL;
