-- 1580 R3: the typed `spur.op/v1` envelope stored beside the rendered body, so a replayed request
-- key can prove the same operation and the A2A projection can echo the op it accepted. Text-only
-- (legacy) sends keep NULL. addColumnIfMissing guards fresh and legacy DBs.
-- Byte-compatible with INBOX_MESSAGES_OP_SCHEMA_SQL in packages/domain/src/migrations.ts.
ALTER TABLE inbox_messages ADD COLUMN op TEXT;
