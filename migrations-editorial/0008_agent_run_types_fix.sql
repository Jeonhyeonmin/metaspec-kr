CREATE TABLE IF NOT EXISTS agent_runs_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_name TEXT NOT NULL,
  run_type TEXT NOT NULL
    CHECK (run_type IN ('discovery', 'collection', 'drafting', 'fact_check', 'review', 'publishing', 'other', 'manual', 'dry_run', 'test')),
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
INSERT INTO agent_runs_new SELECT * FROM agent_runs;
DROP TABLE agent_runs;
ALTER TABLE agent_runs_new RENAME TO agent_runs;
CREATE UNIQUE INDEX IF NOT EXISTS uq_agent_runs_agent_type_input_hash
  ON agent_runs (agent_name, run_type, input_hash)
  WHERE input_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_agent_runs_status_created
  ON agent_runs (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_runs_agent_type_created
  ON agent_runs (agent_name, run_type, created_at DESC);

