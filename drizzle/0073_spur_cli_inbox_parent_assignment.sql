-- G95 1749: parent assignment link on inbox_messages (an inbox message id) — separate from the
-- planning-task link (task_id) and the coordination-run link (parent_run_id).
ALTER TABLE inbox_messages ADD COLUMN parent_assignment_id TEXT;
