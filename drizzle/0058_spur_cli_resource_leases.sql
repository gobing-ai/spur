-- D95 R2 (task 1484): mirror of @gobing-ai/ts-db's `0015_resource_leases` (released 0.8.9),
-- byte-identical except for IF NOT EXISTS so a DB where ts-db already created the table converges.
-- The table is ts-db's (`ResourceLeaseDao` owns the reads/writes); Spur mirrors the DDL because the
-- CLI owns the project database and its migration journal.
CREATE TABLE IF NOT EXISTS `resource_leases` (
	`resource` text NOT NULL,
	`holder` text NOT NULL,
	`owner_ref` text,
	`acquired_at` integer NOT NULL,
	`renewed_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	PRIMARY KEY(`resource`, `holder`)
);
CREATE INDEX IF NOT EXISTS `resource_leases_liveness_idx` ON `resource_leases` (`resource`,`expires_at`);
