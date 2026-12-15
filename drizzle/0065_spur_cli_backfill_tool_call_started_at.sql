-- Completion-only calls carry no known start time. Backfill calls with neither bound.
UPDATE history_tool_call
   SET started_at = (SELECT m.ts FROM history_message m WHERE m.record_hash = history_tool_call.message_hash)
 WHERE started_at IS NULL AND completed_at IS NULL
   AND EXISTS (SELECT 1 FROM history_message m WHERE m.record_hash = history_tool_call.message_hash AND m.ts IS NOT NULL);
