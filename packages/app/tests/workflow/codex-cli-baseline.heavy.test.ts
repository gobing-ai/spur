/**
 * 1558 live proof: the installed CLI must create artifacts, expose its real thread id, and
 * resume that exact thread. No App Server, fake version, permission override or warm session.
 * A failed tool call, lost identity or malformed artifact fails with a receipt.
 *
 * Operator-only: the proof needs an installed, authenticated Codex CLI, which hosted CI ships
 * neither of. The test skips visibly without one instead of failing the shared `bun run check`.
 */
import { expect, test } from 'bun:test';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { getEnvVar } from '@gobing-ai/spur-config';
import { type AgentRunResult, AiRunner } from '@gobing-ai/ts-ai-runner';

// State the skip reason in the run output: a silent skip reads as a pass.
const codexBinary = Bun.which('codex');
if (codexBinary === null) console.warn('1558 codex CLI baseline skipped: `codex` is not on PATH');

const codexBaselineProof = async () => {
    const root = resolve(import.meta.dir, '../../../..');
    const runDir = join(root, '.spur', 'run');
    mkdirSync(runDir, { recursive: true });
    const cwd = mkdtempSync(join(runDir, '1558-codex-baseline-'));
    const token = randomUUID();
    const binary = codexBinary;
    const settingsPaths = [
        join(getEnvVar('CODEX_HOME') ?? join(homedir(), '.codex'), 'config.toml'),
        join(root, '.codex', 'config.toml'),
    ];
    const settingsDigest = createHash('sha256');
    for (const path of settingsPaths) {
        if (existsSync(path)) settingsDigest.update(readFileSync(path));
    }
    const runner = new AiRunner({ defaultCwd: cwd, defaultTimeout: 90_000 });
    const turns: Array<{ command: string[]; exitCode: number | null; durationMs: number; threadIds: string[] }> = [];
    const models = new Set<string>();
    let status = 'FAIL';
    let failure: string | null = null;
    try {
        expect(binary).not.toBeNull();
        // Keep the isolated fixture inside the configured project. A nested git init
        // changes the project root for every run and loses project-scoped policy.
        expect(Bun.spawnSync(['git', 'rev-parse', '--show-toplevel'], { cwd }).stdout.toString().trim()).toBe(root);
        const version = await runner.runVersionCommand('codex');
        expect(version.exitCode).toBe(0);
        writeFileSync(join(cwd, 'version.txt'), version.stdout);
        const ask = async (input: string, sessionId?: string): Promise<string[]> => {
            const options = { input, mode: 'json' as const, ...(sessionId === undefined ? {} : { sessionId }) };
            const command = runner.buildPromptCommand('codex', options);
            expect(command.args).not.toContain('app-server');
            const result: AgentRunResult = await runner.runPromptCommand('codex', options);
            const threadIds: string[] = [];
            turns.push({
                command: [command.command, ...(command.args ?? [])],
                exitCode: result.exitCode,
                durationMs: result.durationMs,
                threadIds,
            });
            for (const line of result.stdout.split('\n')) {
                if (!line.trim()) continue;
                const event = JSON.parse(line) as { type?: string; thread_id?: string };
                if (event.type === 'thread.started' && typeof event.thread_id === 'string') {
                    threadIds.push(event.thread_id);
                }
            }
            expect(result.exitCode).toBe(0);
            expect(threadIds).toHaveLength(1);
            return threadIds;
        };
        const first = await ask(
            `Bounded verification fixture. Work only in this directory. Remember token ${token}. ` +
                'Write initial.json containing exactly {"token":"' +
                token +
                '"}. Use your normal file tool. ' +
                'Do not inspect parent directories, delegate work, or alter configuration. Reply briefly.',
        );
        expect(JSON.parse(readFileSync(join(cwd, 'initial.json'), 'utf8'))).toEqual({ token });
        const sessionId = first[0];
        expect(sessionId).toBeDefined();
        const resumed = await ask(
            'Continue the verification fixture. From this conversation, recall the token previously supplied. ' +
                'Write resumed.json containing exactly {"token":"<that token>"}. Do not read initial.json, ' +
                'inspect parent directories, delegate work, or alter configuration. Reply briefly.',
            sessionId,
        );
        expect(resumed).toEqual(first);
        expect(turns[1]?.command.slice(1, 4)).toEqual(['exec', 'resume', sessionId as string]);
        expect(JSON.parse(readFileSync(join(cwd, 'resumed.json'), 'utf8'))).toEqual({ token });
        const sessionRoot = join(getEnvVar('CODEX_HOME') ?? join(homedir(), '.codex'), 'sessions');
        for await (const path of new Bun.Glob(`**/*${sessionId}.jsonl`).scan({ cwd: sessionRoot, absolute: true })) {
            for (const line of readFileSync(path, 'utf8').split('\n')) {
                if (!line.trim()) continue;
                const event = JSON.parse(line) as { type?: string; payload?: { model?: string } };
                if (event.type === 'turn_context' && typeof event.payload?.model === 'string') {
                    models.add(event.payload.model);
                }
            }
        }
        expect(models.size).toBeGreaterThan(0);
        status = 'PASS';
    } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
        throw error;
    } finally {
        writeFileSync(
            join(runDir, '1558-codex-cli-baseline-receipt.json'),
            `${JSON.stringify(
                {
                    task: '1558',
                    status,
                    generatedAt: new Date().toISOString(),
                    binary,
                    binaryDigest:
                        binary === null ? null : createHash('sha256').update(readFileSync(binary)).digest('hex'),
                    version: existsSync(join(cwd, 'version.txt'))
                        ? readFileSync(join(cwd, 'version.txt'), 'utf8').trim()
                        : null,
                    settingsDigest: settingsDigest.digest('hex'),
                    models: [...models],
                    policy: 'inherited; no permission or hook override',
                    cwd,
                    turns,
                    failure,
                    repeatCommand: '(cd packages/app && bun test tests/workflow/codex-cli-baseline.heavy.test.ts)',
                },
                null,
                2,
            )}\n`,
        );
    }
};

test.skipIf(codexBinary === null)(
    '1558 installed Codex CLI creates and resumes one native thread under configured policy',
    codexBaselineProof,
    240_000,
);
