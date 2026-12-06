
CREATE INDEX IF NOT EXISTS idx_history_message_session_model
    ON history_message (source, session_id)
    WHERE model IS NOT NULL AND model != '' AND model != 'unknown';
