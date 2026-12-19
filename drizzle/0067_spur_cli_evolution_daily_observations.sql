-- 1621 R3: prospective daily observation ledger for the 7-day recurrence attribution (I628).
-- One row per validated daily history-anatomy publication: an empty finding_keys_json array is a
-- real observed day, a missing row is unknown (never a fabricated zero day).
CREATE TABLE IF NOT EXISTS `evolution_daily_observations` (
	`day` TEXT PRIMARY KEY,
	`time_zone` TEXT NOT NULL,
	`since` TEXT NOT NULL,
	`until` TEXT NOT NULL,
	`report_digest` TEXT NOT NULL,
	`run_id` TEXT NOT NULL,
	`finding_keys_json` TEXT NOT NULL,
	`recorded_at` TEXT NOT NULL
);
