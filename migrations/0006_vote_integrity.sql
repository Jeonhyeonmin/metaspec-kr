-- 투표·반응 중복 방지. 새 DB에서는 ip_hash 열까지 만든다.
-- 이미 있는 운영 DB에는 SQLite가 열을 조건부로 붙일 수 없어, 각 API의 ensure가
-- ALTER TABLE과 부분 유니크 인덱스 생성을 멱등하게 적용한다. 그래서 이 파일은
-- 기존 테이블에 인덱스를 만들려 하지 않는다(ip_hash가 아직 없으면 실패하기 때문).
-- 기존 행은 삭제하지 않는다. ip_hash가 없는 과거 표는 집계에 남고 새 표부터 1인 1표다.
CREATE TABLE IF NOT EXISTS engage_votes (
  kind TEXT NOT NULL, target TEXT NOT NULL, choice INTEGER NOT NULL,
  ip_hash TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS reactions (
  slug TEXT NOT NULL, choice INTEGER NOT NULL,
  ip_hash TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- clash_votes는 0004에서 만들며 ip_hash와 유니크 인덱스는 API ensure가 붙인다.
