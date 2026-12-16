-- Additive secondary indexes for high-frequency runtime trace, readiness, rule-run,
-- and incremental skill-rollup lookups (eliminates full-table scans on 8 core tables).
CREATE INDEX IF NOT EXISTS idx_action_runs_run_id ON action_runs (run_id);
CREATE INDEX IF NOT EXISTS idx_workflow_states_run_id ON workflow_states (run_id);
CREATE INDEX IF NOT EXISTS idx_transition_runs_run_id ON transition_runs (run_id);
CREATE INDEX IF NOT EXISTS idx_phase_runs_run_id ON phase_runs (run_id);
CREATE INDEX IF NOT EXISTS idx_artifacts_run_id ON artifacts (run_id);
CREATE INDEX IF NOT EXISTS idx_rule_runs_started_at ON rule_runs (started_at DESC);
CREATE INDEX IF NOT EXISTS idx_task_run_links_wbs_created ON task_run_links (wbs, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_task_run_links_run_id ON task_run_links (run_id);
CREATE INDEX IF NOT EXISTS idx_history_skill_call_started_at ON history_skill_call (started_at);
