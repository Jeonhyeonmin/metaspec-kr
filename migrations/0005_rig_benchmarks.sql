-- 독자 실측 프레임 제보판 (API가 자동 생성도 보장)
CREATE TABLE IF NOT EXISTS rig_benchmarks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_slug TEXT NOT NULL,
  steam_app_id INTEGER,
  gpu TEXT NOT NULL,
  resolution TEXT NOT NULL CHECK (resolution IN ('FHD','QHD','4K')),
  preset TEXT NOT NULL CHECK (preset IN ('낮음','보통','높음','울트라')),
  avg_fps INTEGER NOT NULL CHECK (avg_fps BETWEEN 10 AND 600),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rig_benchmarks_slug ON rig_benchmarks(post_slug, gpu, resolution);
