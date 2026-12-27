/**
 * History diagnostics contract coverage for task 1675.
 *
 * These checks pin the boundary between the typed `spur history` artifact plane and the
 * deliberately narrow raw-session fallback. The live CLI capture is source-local evidence;
 * prose assertions cover the portable installed-binary recipes shipped to downstream projects.
 */
import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { captureCliSurface } from './helpers/cli-surface';

const ROOT = join(import.meta.dir, '..', '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const issueFinding = read('plugins/sp/skills/issue-finding/SKILL.md');
const sessionFormats = read('plugins/sp/skills/issue-finding/references/session-formats.md');
const historyCliReference = read('plugins/sp/skills/spur-cli/references/history.md');
const historyAnatomy = read('plugins/sp/skills/history-anatomy/SKILL.md');
const historyReportContract = read('plugins/sp/skills/history-anatomy/references/report-contract.md');
const historyWorkflow = read(join('config', 'workflows', 'history-anatomy.yaml'));
const dailySummary = read('plugins/sp/skills/daily-summary/SKILL.md');
const sessionReview = read('plugins/sp/skills/session-review/SKILL.md');
const devFind = read('plugins/sp/commands/dev-find.md');
const devDaily = read('plugins/sp/commands/dev-daily.md');
const devReviewSession = read('plugins/sp/commands/dev-review-session.md');
const improvementReview = read('plugins/sp/skills/improvement-review/SKILL.md');
const spurDoctor = read('plugins/sp/skills/spur-doctor/SKILL.md');
const devRsi = read('plugins/sp/commands/dev-rsi.md');

describe('history diagnostics — live facade and provenance contract (1675)', () => {
    test('typed analyze/report surfaces expose the selectors and renderer used by recipes', () => {
        const analyze = captureCliSurface(['history', 'analyze']);
        const report = captureCliSurface(['history', 'report']);

        for (const flag of ['--source', '--session', '--out']) {
            expect(analyze.flags, `history analyze must expose ${flag}`).toContain(flag);
        }
        expect(report.flags).toContain('--mode');
        expect(issueFinding).toContain('history analyze --session <id> --source <src> --out <artifact> --json');
        expect(issueFinding).toContain('history report <artifact> --mode forensics');
        expect(issueFinding).toContain('SPUR_BIN');
        expect(issueFinding).toContain('sp:spur-cli § Resolve the CLI');
        const facade = read('plugins/sp/skills/spur-cli/SKILL.md');
        const resolver = facade.split('## Resolve the CLI')[1]?.split('```bash')[1]?.split('```')[0];
        expect(resolver).toBeDefined();
        for (const [cwd, override, expected] of [
            [ROOT, '', 'spur_source'],
            [join(ROOT, 'plugins', 'sp'), '', 'spur'],
            [ROOT, '/custom path/spur', '/custom path/spur'],
        ] as const) {
            const result = Bun.spawnSync(['bash', '-c', `${resolver}\necho "$SPUR_BIN"`], {
                cwd,
                env: { SPUR_BIN: override, PATH: `${dirname(process.execPath)}:/bin:/usr/bin` },
            });
            expect(result.exitCode).toBe(0);
            expect(result.stdout.toString().trim()).toBe(expected);
        }
        const downstream = mkdtempSync(join(tmpdir(), 'spur-cli-resolution-'));
        try {
            const cli = join(downstream, 'apps/cli');
            mkdirSync(join(cli, 'src'), { recursive: true });
            writeFileSync(join(cli, 'src/index.ts'), 'throw new Error("foreign CLI")');
            const { name } = JSON.parse(read('apps/cli/package.json'));
            writeFileSync(join(cli, 'package.json'), JSON.stringify({ name: 'other', metadata: { name } }));
            const result = Bun.spawnSync(['bash', '-c', `${resolver}\necho "$SPUR_BIN"`], {
                cwd: downstream,
                env: { SPUR_BIN: '', PATH: `${dirname(process.execPath)}:/bin:/usr/bin` },
            });
            expect(result.exitCode).toBe(0);
            expect(result.stdout.toString().trim()).toBe('spur');
        } finally {
            rmSync(downstream, { recursive: true, force: true });
        }
        expect(issueFinding).toContain('source provenance');
    });

    test('raw fallback remains explicit and selected-file ETL keeps source and session identity', () => {
        expect(issueFinding).toContain('Raw JSONL fallback — exactly three conditions');
        expect(issueFinding).toContain('A source with a typed mapper must **not** trigger wholesale raw parsing');
        expect(issueFinding).toContain('explicit `--sessions`');
        expect(sessionFormats).toContain(
            '$SPUR_BIN history import --source omp --file <absolute-file> --mode force-file --json',
        );
        expect(sessionFormats).toContain(
            '$SPUR_BIN history analyze --session <filename-stem> --source omp --out <artifact> --json',
        );
        expect(sessionFormats).toContain('history report <artifact> --mode forensics');
        expect(sessionFormats).toContain('never the latest.json pointer');
        expect(sessionFormats).toContain('| `omp` |');
        expect(sessionFormats).not.toContain('*(not a history source name)*');
    });

    test('history-anatomy publishes exact run-scoped artifacts and provenance', () => {
        expect(historyAnatomy).toContain('explicit run-scoped artifact');
        expect(historyAnatomy).toContain('source, selector, and artifact provenance');
        expect(historyAnatomy).toContain('never use `latest.json`');
        expect(historyReportContract).toContain('exact current and baseline artifact paths');
        expect(historyReportContract).toContain('normalized mode/window and source selector');
        expect(historyWorkflow).toContain(
            'history report .spur/run/$__runId-history-anatomy-current.json --mode forensics',
        );
        expect(historyWorkflow).toContain(
            'history report .spur/run/$__runId-history-anatomy-baseline.json --mode forensics',
        );
        expect(historyCliReference).toContain('unique run-scoped `--out` path');
        expect(historyCliReference).toContain('pointer is a convenience resolver, not evidence identity');
    });

    test('daily and active-session consumers identify evidence without widening it', () => {
        const summary = captureCliSurface(['history', 'summary']);
        expect(summary.flags).toContain('--all-projects');
        expect(dailySummary).toContain('resolved source artifact path');
        expect(dailySummary).toMatch(/latest\.json`? is only a resolver/);
        expect(dailySummary).toContain('not available');

        expect(sessionReview).toContain('history analyze --source pi --session <file-stem> --out <artifact> --json');
        expect(sessionReview).toContain('history report <artifact> --mode forensics');
        expect(sessionReview).toMatch(/active-session evidence remains the\s+primary plane/);
        expect(sessionReview).toMatch(/does not launch history import or parse raw history files/);
    });

    test('thin command and downstream consumers retain the ownership boundary', () => {
        expect(devFind).toMatch(/argument-hint:.*--mode <daily\|ad-hoc>/);
        expect(devFind).toContain('Skill(skill="sp:history-anatomy", args="$ARGS_WITHOUT_LENS")');
        expect(devDaily).toMatch(/argument-hint:.*--all-projects/);
        expect(devReviewSession).toContain('no workflow launch, history import, task creation');
        expect(devReviewSession).toContain('CODEX_SESSION_ID');
        expect(devRsi).toContain('Use the installed CLI');
        expect(improvementReview).toContain('The history producer remains sp:history-anatomy');
        expect(spurDoctor).toMatch(/Raw history records stay out\s+of scope/);
    });
});
