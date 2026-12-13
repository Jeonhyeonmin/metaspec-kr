-- MetaSpec Editorial Database (Stage 2)
-- Target D1 database: metaspec-editorial
-- IMPORTANT: Apply this file only to metaspec-editorial.
-- Do NOT apply it to the existing metaspec-comments database.
-- Example:
--   npx wrangler d1 execute metaspec-editorial --remote --file=migrations-editorial/0001_create_editorial_database.sql
--
-- This migration is intentionally kept in migrations-editorial/ so that
-- the existing migrations/ directory used by metaspec-comments is unchanged.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- sources: publishers / feeds / sites that editorial material comes from
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  publisher TEXT,
  base_url TEXT,
  canonical_url TEXT NOT NULL UNIQUE,
  source_type TEXT NOT NULL DEFAULT 'website'
    CHECK (source_type IN ('website', 'rss', 'api', 'press_release', 'social', 'other')),
  language TEXT NOT NULL DEFAULT 'ko',
  reliability_score REAL CHECK (reliability_score IS NULL OR (reliability_score >= 0 AND reliability_score <= 1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sources_active_type
  ON sources (is_active, source_type);
CREATE INDEX IF NOT EXISTS idx_sources_name
  ON sources (name);

-- ---------------------------------------------------------------------------
-- agent_runs: one row per automated collection / drafting / review run
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS agent_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_name TEXT NOT NULL,
  run_type TEXT NOT NULL
    CHECK (run_type IN ('discovery', 'collection', 'drafting', 'fact_check', 'review', 'publishing', 'other')),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  model TEXT,
  prompt_version TEXT,
  input_hash TEXT,
  output_hash TEXT,
  metadata_json TEXT CHECK (metadata_json IS NULL OR json_valid(metadata_json)),
  error_message TEXT,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (started_at IS NULL OR finished_at IS NULL OR finished_at >= started_at)
);

-- Prevent the same agent from re-running identical input for the same task.
CREATE UNIQUE INDEX IF NOT EXISTS uq_agent_runs_agent_type_input_hash
  ON agent_runs (agent_name, run_type, input_hash)
  WHERE input_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_agent_runs_status_created
  ON agent_runs (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_runs_agent_type_created
  ON agent_runs (agent_name, run_type, created_at DESC);

-- ---------------------------------------------------------------------------
-- article_candidates: discovered topics/articles awaiting editorial triage
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS article_candidates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id INTEGER REFERENCES sources (id) ON DELETE SET NULL,
  discovered_by_run_id INTEGER REFERENCES agent_runs (id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  canonical_url TEXT NOT NULL UNIQUE,
  content_hash TEXT UNIQUE,
  summary TEXT,
  topic TEXT,
  category TEXT,
  language TEXT NOT NULL DEFAULT 'ko',
  status TEXT NOT NULL DEFAULT 'discovered'
    CHECK (status IN ('discovered', 'reviewing', 'approved', 'rejected', 'drafted', 'published', 'archived')),
  priority INTEGER NOT NULL DEFAULT 50 CHECK (priority >= 0 AND priority <= 100),
  source_published_at TEXT,
  discovered_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_article_candidates_status_priority
  ON article_candidates (status, priority DESC, discovered_at DESC);
CREATE INDEX IF NOT EXISTS idx_article_candidates_source_status
  ON article_candidates (source_id, status);
CREATE INDEX IF NOT EXISTS idx_article_candidates_topic_status
  ON article_candidates (topic, status);
CREATE INDEX IF NOT EXISTS idx_article_candidates_run
  ON article_candidates (discovered_by_run_id);

-- ---------------------------------------------------------------------------
-- articles: drafted / reviewed / published editorial articles
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  candidate_id INTEGER UNIQUE REFERENCES article_candidates (id) ON DELETE SET NULL,
  created_by_run_id INTEGER REFERENCES agent_runs (id) ON DELETE SET NULL,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT,
  summary TEXT,
  body_markdown TEXT,
  category TEXT,
  tags_json TEXT CHECK (tags_json IS NULL OR json_valid(tags_json)),
  author_name TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'in_review', 'approved', 'scheduled', 'published', 'archived', 'rejected')),
  scheduled_at TEXT,
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_articles_status_published
  ON articles (status, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_articles_category_status
  ON articles (category, status, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_articles_created_by_run
  ON articles (created_by_run_id);

-- ---------------------------------------------------------------------------
-- article_sources: citations attached to an article (many-to-many)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS article_sources (
  article_id INTEGER NOT NULL REFERENCES articles (id) ON DELETE CASCADE,
  source_id INTEGER NOT NULL REFERENCES sources (id) ON DELETE RESTRICT,
  relation_type TEXT NOT NULL DEFAULT 'supporting'
    CHECK (relation_type IN ('primary', 'supporting', 'background', 'contradicting')),
  source_url TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  citation_title TEXT,
  accessed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (article_id, canonical_url),
  UNIQUE (article_id, source_id, canonical_url)
);

CREATE INDEX IF NOT EXISTS idx_article_sources_source
  ON article_sources (source_id, article_id);
CREATE INDEX IF NOT EXISTS idx_article_sources_relation
  ON article_sources (article_id, relation_type);

-- ---------------------------------------------------------------------------
-- claims: factual claims made in an article, tracked for verification
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id INTEGER NOT NULL REFERENCES articles (id) ON DELETE CASCADE,
  created_by_run_id INTEGER REFERENCES agent_runs (id) ON DELETE SET NULL,
  claim_text TEXT NOT NULL,
  normalized_claim_hash TEXT NOT NULL,
  claim_type TEXT NOT NULL DEFAULT 'fact'
    CHECK (claim_type IN ('fact', 'statistic', 'quote', 'opinion', 'prediction', 'other')),
  verification_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'supported', 'partially_true', 'disputed', 'false')),
  confidence REAL CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (article_id, normalized_claim_hash)
);

CREATE INDEX IF NOT EXISTS idx_claims_article_status
  ON claims (article_id, verification_status);
CREATE INDEX IF NOT EXISTS idx_claims_status_created
  ON claims (verification_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_claims_created_by_run
  ON claims (created_by_run_id);

-- ---------------------------------------------------------------------------
-- claim_evidence: evidence for / against a claim, tied to a source
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS claim_evidence (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  claim_id INTEGER NOT NULL REFERENCES claims (id) ON DELETE CASCADE,
  source_id INTEGER REFERENCES sources (id) ON DELETE SET NULL,
  evidence_url TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  excerpt TEXT,
  excerpt_hash TEXT NOT NULL,
  stance TEXT NOT NULL DEFAULT 'supports'
    CHECK (stance IN ('supports', 'contradicts', 'neutral', 'context')),
  reliability_score REAL CHECK (reliability_score IS NULL OR (reliability_score >= 0 AND reliability_score <= 1)),
  retrieved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (claim_id, canonical_url, excerpt_hash)
);

CREATE INDEX IF NOT EXISTS idx_claim_evidence_claim_stance
  ON claim_evidence (claim_id, stance);
CREATE INDEX IF NOT EXISTS idx_claim_evidence_source
  ON claim_evidence (source_id, claim_id);

-- ---------------------------------------------------------------------------
-- editorial_reviews: human or agent review decisions for candidates/articles
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS editorial_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id INTEGER REFERENCES articles (id) ON DELETE CASCADE,
  candidate_id INTEGER REFERENCES article_candidates (id) ON DELETE CASCADE,
  agent_run_id INTEGER REFERENCES agent_runs (id) ON DELETE SET NULL,
  reviewer_type TEXT NOT NULL DEFAULT 'human'
    CHECK (reviewer_type IN ('human', 'agent')),
  reviewer_name TEXT,
  decision TEXT NOT NULL DEFAULT 'pending'
    CHECK (decision IN ('pending', 'approved', 'changes_requested', 'rejected')),
  score INTEGER CHECK (score IS NULL OR (score >= 0 AND score <= 100)),
  notes TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (article_id IS NOT NULL OR candidate_id IS NOT NULL)
);

-- One review record per agent run per article (human re-reviews stay allowed).
CREATE UNIQUE INDEX IF NOT EXISTS uq_editorial_reviews_article_run
  ON editorial_reviews (article_id, agent_run_id)
  WHERE article_id IS NOT NULL AND agent_run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_editorial_reviews_article_decision
  ON editorial_reviews (article_id, decision, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_editorial_reviews_candidate_decision
  ON editorial_reviews (candidate_id, decision, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_editorial_reviews_run
  ON editorial_reviews (agent_run_id);

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------
CREATE TRIGGER IF NOT EXISTS trg_sources_updated_at
AFTER UPDATE ON sources
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE sources SET updated_at = datetime('now') WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_article_candidates_updated_at
AFTER UPDATE ON article_candidates
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE article_candidates SET updated_at = datetime('now') WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_articles_updated_at
AFTER UPDATE ON articles
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE articles SET updated_at = datetime('now') WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_claims_updated_at
AFTER UPDATE ON claims
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE claims SET updated_at = datetime('now') WHERE id = NEW.id;
END;
