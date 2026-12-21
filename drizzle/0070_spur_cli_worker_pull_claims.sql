CREATE TABLE IF NOT EXISTS `worker_pull_claims` (
	`project_path` TEXT NOT NULL,
	`task_id` TEXT NOT NULL,
	`member_id` TEXT NOT NULL,
	`owner_caller_id` TEXT NOT NULL,
	`attempt_token` TEXT NOT NULL,
	`attempts` INTEGER NOT NULL,
	`state` TEXT NOT NULL,
	`outcome` TEXT,
	`artifacts_json` TEXT,
	`message_json` TEXT NOT NULL,
	`expires_at` INTEGER NOT NULL,
	`created_at` INTEGER NOT NULL,
	`updated_at` INTEGER NOT NULL,
	PRIMARY KEY(`project_path`, `task_id`)
);
CREATE INDEX IF NOT EXISTS `worker_pull_claims_member_state_idx` ON `worker_pull_claims` (`project_path`, `member_id`, `state`, `expires_at`);
