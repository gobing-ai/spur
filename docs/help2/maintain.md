# spur self maintain

Database maintenance for `.spur/spur.db`: routine optimization and optional compaction.

> **Canonical path:** `spur self maintain`. The legacy `spur self maintain` top-level form remains a hidden alias.

## Usage

```bash
spur self maintain [options]
```

## Options

| Flag | Description |
| --- | --- |
| `--vacuum` | Run VACUUM defragmentation and page compaction |
| `--reset-history` | Destructively wipe every `history_*` table (requires `--yes`; not with `--vacuum`/`--retention`) |
| `--yes` | Confirm `--reset-history` |
| `--retention` | Purge expired rows and backup files (data-plane retention) |
| `--json` | Output machine-readable JSON where supported |
| `--json-envelope` | With `--json`, wrap output in the standard `{ok, data\|error}` envelope |

## Behavior

A bare `spur self maintain` runs the safe, always-applicable upkeep: `PRAGMA optimize` and a WAL
checkpoint with truncation. Add `--vacuum` to also rewrite the database file for compaction.

> **When:** run the bare form occasionally (it is cheap and safe); reach for `--vacuum` after
> large deletions or when the database file has grown well beyond its live content. VACUUM
> rewrites the file — run it when no other spur process is writing.

## See also

- [Getting started](./getting-started.md)
- [migrate](./migrate.md) — schema migrations

<!-- Provenance (invisible)
Generated: 2026-09-11 via the kk-itc-generating three-reference merge.
References: live spur CLI --help output (authoritative; snapshots: maintain.txt) >
docs/help carry-over (accuracy) > DeepWiki TOC (structure signal only).
Verified: every command, verb, and flag above matches the live snapshots.
-->

## Gateway daemon

`spur self install --daemon` installs the macOS user LaunchAgent that keeps the one-port project
gateway (`spur self serve --gateway`) always on; `spur self uninstall [--daemon]` removes it and
`spur self status` reports its state. Non-macOS, or a gateway port held by another process, exits 1
and writes nothing; re-installing identical bytes reports `unchanged`. The deprecated `spur self
daemon <action>` form still works but is hidden. See [serve](./serve.md) for gateway mode.
