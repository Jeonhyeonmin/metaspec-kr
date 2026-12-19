-- 스팀 전체 카탈로그 검색 색인. 인기 게임 정적 허브(games-db.json 3,000개)와 별개로,
-- 전체 목록은 여기에만 저장하고 검색·SSR 허브로 연다. 빈 허브를 정적 파일로 만들지 않는다.
-- 적재: scripts/sync_steam_catalog.py (전체 목록은 STEAM_API_KEY 필요)
CREATE TABLE IF NOT EXISTS steam_catalog (
  app_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  name_ko TEXT,
  aliases TEXT,
  search_key TEXT NOT NULL,
  type TEXT,
  detail_json TEXT,
  enriched_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_steam_catalog_slug ON steam_catalog(slug);
CREATE INDEX IF NOT EXISTS idx_steam_catalog_search ON steam_catalog(search_key);
