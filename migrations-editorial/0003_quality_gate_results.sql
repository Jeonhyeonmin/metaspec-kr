-- Stage 5: Editorial Quality Gate results (35-point system).
CREATE TABLE IF NOT EXISTS quality_gate_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id INTEGER NOT NULL REFERENCES articles(id),
  fact_score INTEGER NOT NULL CHECK (fact_score BETWEEN 0 AND 15),
  logic_score INTEGER NOT NULL CHECK (logic_score BETWEEN 0 AND 10),
  editing_score INTEGER NOT NULL CHECK (editing_score BETWEEN 0 AND 10),
  total_score INTEGER NOT NULL CHECK (total_score BETWEEN 0 AND 35),
  outcome TEXT NOT NULL CHECK (outcome IN ("publish_candidate", "needs_revision", "hold", "rejected")),
  blockers_json TEXT NOT NULL DEFAULT "[]",
  breakdown_json TEXT NOT NULL DEFAULT "{}",
  content_hash TEXT NOT NULL,
  evaluated_by TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_quality_gate_article ON quality_gate_results(article_id, id DESC);
