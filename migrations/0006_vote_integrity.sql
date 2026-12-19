-- 투표·반응 중복 방지. 운영 DB에서는 각 API의 ensure가 같은 변경을 멱등하게 적용한다.
-- 기존 행은 삭제하지 않는다. ip_hash가 없는 과거 표는 집계에 남고 새 표부터 1인 1표다.
CREATE TABLE IF NOT EXISTS engage_votes (
  kind TEXT NOT NULL, target TEXT NOT NULL, choice INTEGER NOT NULL,
  ip_hash TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS reactions (
  slug TEXT NOT NULL, choice INTEGER NOT NULL,
  ip_hash TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- clash_votes는 0004에서 만들며 ip_hash는 API ensure가 ALTER로 붙인다.
CREATE UNIQUE INDEX IF NOT EXISTS idx_engage_votes_voter
  ON engage_votes (kind, target, ip_hash) WHERE ip_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_reactions_voter
  ON reactions (slug, ip_hash) WHERE ip_hash IS NOT NULL;
