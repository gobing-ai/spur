-- I622 R1/R5 (task 1490): the RSI typed proposal queue and Self-Improvement Memory ledger.
-- The DB enforces only the tier bound, the FK cascade and the active-key dedupe index. The
-- source / target_surface / status / outcome vocabularies stay in TypeScript unions (1491 Zod) so
-- a later phase can add values without a table rebuild — SQLite cannot alter a CHECK.
CREATE TABLE IF NOT EXISTS `evolution_proposals` (
	`id` TEXT PRIMARY KEY,
	`source` TEXT NOT NULL,
	`finding_key` TEXT NOT NULL,
	`target_surface` TEXT NOT NULL,
	`target_path` TEXT NOT NULL,
	`autonomy_tier` INTEGER NOT NULL CHECK (`autonomy_tier` BETWEEN 0 AND 3),
	`hypothesis` TEXT NOT NULL,
	`expected_delta_json` TEXT NOT NULL,
	`status` TEXT NOT NULL,
	`cooldown_until` TEXT,
	`evidence_ref` TEXT,
	`created_at` TEXT NOT NULL,
	`updated_at` TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS `evolution_proposals_active_key_idx` ON `evolution_proposals` (`finding_key`, `target_path`) WHERE `status` IN ('queued', 'evaluating');
CREATE INDEX IF NOT EXISTS `evolution_proposals_cooldown_idx` ON `evolution_proposals` (`target_path`, `cooldown_until`);
CREATE INDEX IF NOT EXISTS `evolution_proposals_status_idx` ON `evolution_proposals` (`status`, `updated_at`);
CREATE TABLE IF NOT EXISTS `evolution_trials` (
	`id` TEXT PRIMARY KEY,
	`proposal_id` TEXT NOT NULL REFERENCES `evolution_proposals`(`id`) ON DELETE CASCADE,
	`run_id` TEXT,
	`measured_delta_json` TEXT NOT NULL,
	`outcome` TEXT NOT NULL,
	`negative_root_cause` TEXT,
	`created_at` TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS `evolution_trials_proposal_idx` ON `evolution_trials` (`proposal_id`, `created_at` DESC);
CREATE INDEX IF NOT EXISTS `evolution_trials_outcome_idx` ON `evolution_trials` (`outcome`, `created_at`);
