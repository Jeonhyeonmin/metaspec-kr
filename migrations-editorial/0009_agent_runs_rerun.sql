DROP INDEX IF EXISTS uq_agent_runs_agent_type_input_hash;
CREATE INDEX IF NOT EXISTS idx_agent_runs_agent_type_input_hash ON agent_runs (agent_name, run_type, input_hash);
