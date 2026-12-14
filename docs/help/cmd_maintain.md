# spur self maintain

> Run database maintenance: PRAGMA optimize, WAL checkpoint truncation, optional VACUUM compaction and
> row retention.
>
> **Canonical path:** `spur self maintain`. The legacy `spur self maintain` top-level form remains a hidden alias.

## Usage

```
spur self maintain [options]
```

## Options

| Flag | Description |
|---|---|
| `--vacuum` | Run VACUUM defragmentation and page compaction |
| `--reset-history` | Destructively wipe every `history_*` table instead (requires `--yes`; cannot be combined with `--vacuum` or `--retention`; moved here from `spur history reset`, which stays a hidden alias) |
| `--yes` | Confirm `--reset-history` |
| `--retention` | Purge expired rows and backup files (data-plane retention) |
| `--json` | Output machine-readable JSON |

Runs PRAGMA optimize and a WAL checkpoint truncation against the active database, and reports
per-step ok/failed. `--vacuum` adds page compaction and reports reclaimed bytes. Exits 1 when
optimize or the checkpoint fails.

`--reset-history` is the destructive history wipe that used to live on `spur history reset`
(hidden alias since A372 1594): same refusal without `--yes`, same output, same `--json` shape.
Combining it with `--vacuum` or `--retention` exits 2.

`--retention` first purges the rows and files past their retention windows — terminal `queue_jobs`
(30 d), `rule_eval_runs` (90 d), `history_import_ledger` (180 d) and `.spur/backups/*` (30 d) — and
reports what each store removed. It runs before the maintenance steps so their checkpoint (and
`--vacuum`) reclaims the freed pages in the same invocation, and it removes up to 250,000 rows per
store, which drains a backlog in one run while every write transaction stays at 1,000 rows. This is
the scheduled entry point (`database-daily-maintenance`); the daily history pipeline keeps its own
bounded single-batch retention.

## See Also

- [Command index](./index.md)
- [cmd_status.md](./cmd_status.md) — inspect the installation before and after maintenance

## Gateway daemon (feature K4)

The daemon lifecycle is flat — no `daemon` sub-noun:

```
spur self install --daemon [--port <n>] [--json]     # also install the LaunchAgent
spur self uninstall [--daemon] [--port <n>] [--json] # boot it out and remove the plist
spur self status                                     # reports the LaunchAgent beside readiness
```

It keeps the one-port project gateway always on as a macOS user LaunchAgent
(`~/Library/LaunchAgents/ai.gobing.spur.gateway.plist`, logs under `~/Library/Logs/spur/`).
`install --daemon` refuses a non-macOS platform and a port held by another process without writing
anything; `spur self status` reports loaded/pid/last exit plus `GET /api/health`; `spur self
uninstall` boots it out and removes the plist (absent = success). The agent runs `spur self serve
--gateway`. The `spur self daemon <action>` form was removed (task 1387): use `install --daemon`, `uninstall` or `status`. See
[cmd_serve](./cmd_serve.md) for gateway mode itself.
