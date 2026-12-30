-- G95 1752: durable recovery evidence on a worker pull attempt — dispatch intent committed before
-- external I/O, provider binding (provider/external/follow-up ids), suspended wait record and
-- quarantined late evidence from an expired attempt.
ALTER TABLE worker_pull_claims ADD COLUMN dispatch_intent_json TEXT;
ALTER TABLE worker_pull_claims ADD COLUMN provider_binding_json TEXT;
ALTER TABLE worker_pull_claims ADD COLUMN waiting_json TEXT;
ALTER TABLE worker_pull_claims ADD COLUMN quarantine_json TEXT;
