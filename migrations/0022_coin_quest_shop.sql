-- 메타스펙 코인·퀘스트·상점 (런타임 ensurePortalSchema와 동일)
CREATE TABLE IF NOT EXISTS coin_balances (
  user_id TEXT PRIMARY KEY, balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS coin_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL,
  amount INTEGER NOT NULL, balance_after INTEGER NOT NULL,
  kind TEXT NOT NULL, ref_key TEXT NOT NULL UNIQUE, memo TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_coin_ledger_user ON coin_ledger(user_id, id DESC);
CREATE TABLE IF NOT EXISTS quests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  metric TEXT NOT NULL, target INTEGER NOT NULL CHECK (target > 0),
  reward INTEGER NOT NULL CHECK (reward >= 0),
  starts_at TEXT, ends_at TEXT,
  partner_name TEXT NOT NULL DEFAULT '', partner_image TEXT NOT NULL DEFAULT '',
  partner_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('draft','open','closed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS quest_claims (
  quest_id INTEGER NOT NULL, user_id TEXT NOT NULL,
  claimed_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (quest_id, user_id));
CREATE TABLE IF NOT EXISTS member_checkins (
  user_id TEXT NOT NULL, day TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, day));
CREATE TABLE IF NOT EXISTS member_items (
  user_id TEXT NOT NULL, item_key TEXT NOT NULL, slot TEXT NOT NULL,
  equipped INTEGER NOT NULL DEFAULT 0,
  acquired_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, item_key));
CREATE INDEX IF NOT EXISTS idx_member_items_user ON member_items(user_id, equipped);
