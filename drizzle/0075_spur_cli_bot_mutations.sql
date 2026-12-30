-- G95 1751: project-scoped mutation ledger for the scoped `bot_*` MCP writes — actor, operation,
-- normalized payload digest and the stored receipt, so an identical replay returns one receipt and
-- an altered or foreign reuse is refused without disclosing the earlier result.
CREATE TABLE IF NOT EXISTS bot_mutations (
    project_path TEXT NOT NULL,
    mutation_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    operation TEXT NOT NULL,
    digest TEXT NOT NULL,
    receipt_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (project_path, mutation_id)
);
