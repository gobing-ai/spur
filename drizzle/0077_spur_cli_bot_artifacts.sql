-- G95 1753: metadata ledger for task-bound artifacts exchanged through the scoped bot tools —
-- opaque reference, creator, task, recipient, size, digest, media type, expiry and revocation.
CREATE TABLE IF NOT EXISTS bot_artifacts (
    reference TEXT NOT NULL,
    project_path TEXT NOT NULL,
    task_id TEXT NOT NULL,
    creator TEXT NOT NULL,
    recipient TEXT,
    size INTEGER NOT NULL,
    digest TEXT NOT NULL,
    media_type TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (project_path, reference)
);
