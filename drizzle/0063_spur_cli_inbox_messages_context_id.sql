-- 1555 R10: the A2A conversation id on inbox_messages, separate from the planning-task linkage in
-- task_id. A Board thread is a conversation that outlives individual protocol tasks; storing the
-- context in task_id conflated the two, so a context-only follow-up lost either its conversation or
-- its task linkage. addColumnIfMissing guards fresh and legacy DBs.
-- Byte-compatible with INBOX_MESSAGES_CONTEXT_ID_SCHEMA_SQL in packages/domain/src/migrations.ts.
ALTER TABLE inbox_messages ADD COLUMN context_id TEXT;
