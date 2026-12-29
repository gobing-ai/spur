-- 1740 (feature B22): optional `resets_at` on agent_executor_updates — the UTC reset time a
-- quota window recovers at. NULL means unknown. Added with the next free four-digit prefix.
ALTER TABLE agent_executor_updates ADD COLUMN resets_at TEXT;
