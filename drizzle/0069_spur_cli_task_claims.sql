CREATE TABLE IF NOT EXISTS `task_claims` (
	`project_path` TEXT NOT NULL,
	`wbs` TEXT NOT NULL,
	`owner_caller_id` TEXT NOT NULL,
	`attempt_token` TEXT NOT NULL,
	`generation` INTEGER NOT NULL DEFAULT 1,
	`state` TEXT NOT NULL,
	`prior_status` TEXT,
	`expires_at` INTEGER NOT NULL,
	`created_at` INTEGER NOT NULL,
	`updated_at` INTEGER NOT NULL,
	PRIMARY KEY(`project_path`, `wbs`)
);
CREATE INDEX IF NOT EXISTS `task_claims_owner_state_idx` ON `task_claims` (`owner_caller_id`, `state`, `expires_at`);
