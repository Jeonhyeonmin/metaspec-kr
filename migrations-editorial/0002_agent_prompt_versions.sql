-- Stage 4: prompt version registry for AI Editorial Agents.
-- The API also creates this table IF NOT EXISTS, so applying this migration is idempotent.
CREATE TABLE IF NOT EXISTS agent_prompt_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_name TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  schema_version TEXT NOT NULL,
  prompt_hash TEXT NOT NULL,
  system_prompt TEXT NOT NULL,
  input_schema_json TEXT NOT NULL,
  output_schema_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(agent_name, prompt_version)
);
CREATE INDEX IF NOT EXISTS idx_agent_prompt_versions_agent ON agent_prompt_versions(agent_name);
