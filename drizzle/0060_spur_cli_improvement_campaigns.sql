-- I67 (task 1539): durable improvement-campaign lifetime + aggregate admission (ADR-158).
-- Limits are frozen onto the campaign row at activation so the admission guard is pure SQL: the
-- INSERT..SELECT and the guarded counter update cannot disagree with a re-read definition. The
-- status/state vocabularies stay in TypeScript unions (SQLite cannot alter a CHECK).
CREATE TABLE IF NOT EXISTS `improvement_campaigns` (
	`id` TEXT PRIMARY KEY,
	`campaign_key` TEXT NOT NULL,
	`definition_json` TEXT NOT NULL,
	`definition_hash` TEXT NOT NULL,
	`asset_hashes_json` TEXT NOT NULL,
	`status` TEXT NOT NULL,
	`revision` INTEGER NOT NULL,
	`activated_at` INTEGER NOT NULL,
	`expires_at` INTEGER NOT NULL,
	`updated_at` INTEGER NOT NULL,
	`max_experiments` INTEGER NOT NULL,
	`max_candidate_attempts` INTEGER NOT NULL,
	`max_reserved_wall_ms` INTEGER NOT NULL,
	`reserved_experiments` INTEGER NOT NULL DEFAULT 0,
	`reserved_attempts` INTEGER NOT NULL DEFAULT 0,
	`reserved_wall_ms` INTEGER NOT NULL DEFAULT 0,
	CHECK (`revision` >= 1),
	CHECK (`reserved_experiments` >= 0),
	CHECK (`reserved_attempts` >= 0),
	CHECK (`reserved_wall_ms` >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS `improvement_campaigns_open_key_idx` ON `improvement_campaigns` (`campaign_key`) WHERE `status` <> 'closed';
CREATE INDEX IF NOT EXISTS `improvement_campaigns_status_idx` ON `improvement_campaigns` (`status`, `expires_at`);
CREATE TABLE IF NOT EXISTS `improvement_campaign_experiments` (
	`id` TEXT PRIMARY KEY,
	`activation_id` TEXT NOT NULL REFERENCES `improvement_campaigns`(`id`) ON DELETE CASCADE,
	`proposal_id` TEXT NOT NULL,
	`child_run_id` TEXT NOT NULL,
	`ordinal` INTEGER NOT NULL,
	`admission_revision` INTEGER NOT NULL,
	`state` TEXT NOT NULL,
	`reserved_attempts` INTEGER NOT NULL,
	`reserved_wall_ms` INTEGER NOT NULL,
	`launch_spec_json` TEXT NOT NULL,
	`launch_spec_hash` TEXT NOT NULL,
	`reconciliation_json` TEXT,
	`created_at` INTEGER NOT NULL,
	`updated_at` INTEGER NOT NULL,
	CHECK (`ordinal` >= 1),
	CHECK (`reserved_attempts` >= 0),
	CHECK (`reserved_wall_ms` >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS `improvement_campaign_experiments_activation_proposal_idx` ON `improvement_campaign_experiments` (`activation_id`, `proposal_id`);
CREATE UNIQUE INDEX IF NOT EXISTS `improvement_campaign_experiments_activation_ordinal_idx` ON `improvement_campaign_experiments` (`activation_id`, `ordinal`);
CREATE UNIQUE INDEX IF NOT EXISTS `improvement_campaign_experiments_child_run_idx` ON `improvement_campaign_experiments` (`child_run_id`);
CREATE UNIQUE INDEX IF NOT EXISTS `improvement_campaign_experiments_open_proposal_idx` ON `improvement_campaign_experiments` (`proposal_id`) WHERE `state` <> 'closed';
CREATE UNIQUE INDEX IF NOT EXISTS `improvement_campaign_experiments_open_activation_idx` ON `improvement_campaign_experiments` (`activation_id`) WHERE `state` <> 'closed';
CREATE INDEX IF NOT EXISTS `improvement_campaign_experiments_state_idx` ON `improvement_campaign_experiments` (`state`, `updated_at`);
