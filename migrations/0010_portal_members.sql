-- 회원 게시판·댓글·사전예약·이벤트 (댓글 D1: metaspec-comments)
-- 회원 원본은 Supabase다. 여기에는 표시용 닉네임 스냅샷과 활동만 둔다.
-- 이메일·비밀번호·연령·동의 원본은 D1에 복사하지 않는다.
-- API도 CREATE TABLE IF NOT EXISTS로 보장하므로 수동 적용은 선택이다.
CREATE TABLE IF NOT EXISTS portal_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author_id TEXT,
  author_nickname TEXT NOT NULL,
  game_slug TEXT,
  game_name TEXT,
  type TEXT NOT NULL DEFAULT 'board' CHECK (type IN ('board','gallery')),
  category TEXT NOT NULL DEFAULT 'free' CHECK (category IN ('free','question','guide','discussion','info','gallery')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  image_url TEXT,
  image_width INTEGER,
  image_height INTEGER,
  image_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','hidden','deleted')),
  view_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_portal_posts_list ON portal_posts(status, type, category, id DESC);
CREATE INDEX IF NOT EXISTS idx_portal_posts_game ON portal_posts(status, game_slug, id DESC);
CREATE INDEX IF NOT EXISTS idx_portal_posts_author ON portal_posts(author_id, id DESC);

CREATE TABLE IF NOT EXISTS portal_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES portal_posts(id),
  parent_id INTEGER REFERENCES portal_comments(id),
  author_id TEXT,
  author_nickname TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','hidden','deleted')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_portal_comments_post ON portal_comments(post_id, status, id);

CREATE TABLE IF NOT EXISTS portal_reactions (
  post_id INTEGER NOT NULL REFERENCES portal_posts(id),
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS portal_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL CHECK (target_type IN ('post','comment')),
  target_id INTEGER NOT NULL,
  reporter_id TEXT,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','rejected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(target_type, target_id, reporter_id)
);

CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('preregistration','event')),
  title TEXT NOT NULL,
  game_slug TEXT,
  game_name TEXT,
  description TEXT NOT NULL DEFAULT '',
  reward TEXT NOT NULL DEFAULT '',
  official_url TEXT,
  starts_at TEXT,
  ends_at TEXT,
  minimum_age INTEGER NOT NULL DEFAULT 14 CHECK (minimum_age BETWEEN 14 AND 19),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_campaigns_public ON campaigns(status, kind, ends_at);

CREATE TABLE IF NOT EXISTS campaign_entries (
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id),
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'entered' CHECK (status IN ('entered','cancelled','invalid')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (campaign_id, user_id)
);
