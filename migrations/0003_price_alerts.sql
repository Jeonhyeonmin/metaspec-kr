CREATE TABLE IF NOT EXISTS price_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL,
  game_name TEXT NOT NULL,
  app_id INTEGER,
  target_percent INTEGER NOT NULL,
  webhook_url TEXT,
  notified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(slug, webhook_url, target_percent)
);
CREATE INDEX IF NOT EXISTS idx_price_alerts_app ON price_alerts(app_id, notified_at);
