-- G95 1749: project-qualified WBS link (`<project>:<wbs>`) on inbox_messages; operational work
-- only, never a corpus completion claim.
ALTER TABLE inbox_messages ADD COLUMN wbs TEXT;
