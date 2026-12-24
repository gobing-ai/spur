/**
 * GTD sweep and closeout contract tests (feature G68 / task 1566).
 *
 * Verifies the repurposed `/sp:dev-gtd` command surface, its `gtd-sweep.md`
 * controller contract, canonical status vocabulary, selector coverage, and
 * removal of stale git-push `/sp:dev-gtd --no-push` cross-references.
 *
 * Plugin standalone contract: only bun:* and node:* builtins here.
 */

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const PLUGIN_ROOT = resolve(import.meta.dir, '..');
const REPO_ROOT = resolve(PLUGIN_ROOT, '..', '..');

const DEV_GTD = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-gtd.md'), 'utf-8');
const GTD_SWEEP = readFileSync(join(PLUGIN_ROOT, 'skills', 'spur-dev', 'references', 'gtd-sweep.md'), 'utf-8');
const DAILY_DELIVERY = readFileSync(
    join(PLUGIN_ROOT, 'skills', 'spur-dev', 'references', 'daily-delivery.md'),
    'utf-8',
);
const ROLES_MD = readFileSync(join(PLUGIN_ROOT, 'references', 'roles.md'), 'utf-8');
const FLAG_GLOSSARY = readFileSync(join(PLUGIN_ROOT, 'skills', 'spur-dev', 'references', 'flag-glossary.md'), 'utf-8');

/** Collapse prose line wraps so reflowing a paragraph cannot break a contract check. */
const unwrap = (text: string) => text.replace(/\s+/g, ' ');

describe('dev-gtd sweep and closeout contract (G68 / 1566)', () => {
    test('dev-gtd.md declares planner role, cli:spur requires, and all sweep selectors', () => {
        expect(DEV_GTD).toContain('role: planner');
        expect(DEV_GTD).toContain('requires: [cli:spur, local-fs]');
        expect(DEV_GTD).not.toContain('cli:gh');

        for (const flag of [
            '--all',
            '--feature',
            '--tasks',
            '--status',
            '--dry-run',
            '--auto',
            '--agent',
            '--max-items',
        ]) {
            expect(DEV_GTD).toContain(flag);
        }
        expect(DEV_GTD).toContain('../skills/spur-dev/references/gtd-sweep.md');
    });

    test('roles.md assigns dev-gtd to planner and not coder', () => {
        const coderLine = ROLES_MD.split('\n').find((line) => line.includes('dev-run, dev-unit'));
        const plannerLine = ROLES_MD.split('\n').find((line) => line.includes('dev-plan, dev-refine'));
        expect(coderLine).toBeDefined();
        expect(plannerLine).toBeDefined();
        expect(coderLine).not.toContain('dev-gtd');
        expect(plannerLine).toContain('dev-gtd');
    });

    test('gtd-sweep.md covers default kicked-off domain, --all widening, canonical statuses, and safety guards', () => {
        // Canonical feature and task statuses
        for (const status of ['backlog', 'active', 'verifying', 'todo', 'wip', 'testing', 'blocked', 'done']) {
            expect(GTD_SWEEP).toContain(`\`${status}\``);
        }
        // Domain widening and subset selectors
        expect(GTD_SWEEP).toContain('`--all` (domain widening)');
        expect(GTD_SWEEP).toContain('--feature <id>[,<id>]');
        expect(GTD_SWEEP).toContain('--tasks <selector>');
        expect(GTD_SWEEP).toContain('--status <s>[,<s>]');
        expect(GTD_SWEEP).toContain('--max-items <n>');

        // Closest-to-done drain order, durable handoff, single-owner GTD dispatch, and holds
        expect(GTD_SWEEP).toContain('closest-to-done');
        expect(GTD_SWEEP).toContain('.spur/run/gtd-sweep-');
        expect(GTD_SWEEP).toContain('/sp:dev-job-continue');
        expect(GTD_SWEEP).toContain('fleet:auto');
        expect(GTD_SWEEP).toContain('spur feature check <id> --verify --json');
        expect(GTD_SWEEP).toContain('spur task record');
        expect(GTD_SWEEP).toContain('outcome-unknown');
        expect(GTD_SWEEP).toContain('--dry-run');
    });

    test('a feature closes in the same sweep once its last linked task is terminal', () => {
        const sweep = unwrap(GTD_SWEEP);
        const closeout = sweep.slice(sweep.indexOf('6. **Feature closeout re-entry'));
        expect(closeout).toStartWith('6. **Feature closeout re-entry');
        expect(closeout.indexOf('run step 2')).toBeGreaterThan(-1);
        // Re-entry must precede the final gate, or the sweep reports before closing the feature.
        expect(closeout.indexOf('run step 2')).toBeLessThan(closeout.indexOf('7. **Final gate and report'));
        expect(closeout).toContain('does not consume `--max-items`');
        expect(closeout).toContain('**Closure blockers**');
        expect(DEV_GTD).toContain('Closure blockers');
        // An enrolled fleet task is not done; the sweep must carry it through verification.
        expect(unwrap(GTD_SWEEP)).toContain('Enrollment is not completion');
        // A second verifier or writer would invalidate a running receipt.
        expect(unwrap(GTD_SWEEP)).toContain('L4.feature-receipt-run');
    });

    test('--feature drives every linked task by default, with one budget stated everywhere', () => {
        expect(unwrap(GTD_SWEEP)).toContain('all linked non-terminal tasks under `--feature`');
        expect(unwrap(GTD_SWEEP)).toContain('**Under `--all` or explicit `--feature`:**');
        expect(DEV_GTD).toContain('all linked tasks with `--feature`');
        expect(unwrap(FLAG_GLOSSARY)).toContain('all linked non-terminal tasks under `--feature`');
    });

    test('flag-glossary.md documents --max-items and dev-gtd domain widening', () => {
        expect(FLAG_GLOSSARY).toContain('### `--max-items <n>`');
        expect(FLAG_GLOSSARY).toContain('**Domain widening** (`dev-gitmsg`, `dev-gtd`, `dev-refresh`)');
    });

    test('both controllers share fleet admission with separate registry and declaration fields', () => {
        expect(DAILY_DELIVERY).toContain('`projects[].path`');
        expect(DAILY_DELIVERY).toContain('`strategy.strategy`');
        expect(DAILY_DELIVERY).toContain('`orchestrator.state`');
        expect(DAILY_DELIVERY).toContain('`.spur/config.yaml`');
        expect(DAILY_DELIVERY).toContain('`agent.fleet.maxWriters`');
        expect(GTD_SWEEP).toContain('[managed GTD admission](daily-delivery.md#managed-gtd-admission)');
    });

    test('idea delivery preflights the actual dispatch checkout and certifies integrated acceptance before reporting', () => {
        const preflight = DAILY_DELIVERY.indexOf('## Delivery preflight');
        expect(preflight).toBeGreaterThan(-1);
        const contract = DAILY_DELIVERY.slice(preflight);
        for (const evidence of [
            'git status --porcelain',
            'git worktree list --porcelain',
            'spur task preflight',
            'frozen scope',
        ]) {
            expect(contract).toContain(evidence);
        }
        expect(DAILY_DELIVERY).toContain('integrated acceptance proof');
        expect(DAILY_DELIVERY).toContain('delivery-report.json');
        expect(DAILY_DELIVERY).toContain('reusedFrom');
        expect(DAILY_DELIVERY).toContain('shippable');
    });

    test('no active command or guide retains stale /sp:dev-gtd --no-push references', () => {
        const checkedPaths = [
            join(PLUGIN_ROOT, 'commands', 'dev-gitmsg.md'),
            join(PLUGIN_ROOT, 'skills', 'spur-dev', 'references', 'dev-operations.md'),
            join(REPO_ROOT, 'AGENTS.md'),
            join(REPO_ROOT, 'config', 'templates', 'AGENTS.md'),
        ];
        for (const filePath of checkedPaths) {
            const text = readFileSync(filePath, 'utf-8');
            expect(text).not.toContain('dev-gtd --no-push');
            expect(text).not.toContain('dev-gtd [--no-push]');
        }
    });
});
