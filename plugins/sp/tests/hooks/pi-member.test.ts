import { expect, test } from 'bun:test';
import {
    existsSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmdirSync,
    rmSync,
    symlinkSync,
    unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar } from '../../lib/env';
import guardMember from '../../lib/pi-member';

test('unattended Pi blocks before any shell effect and retains redirected scratch across retries', () => {
    type Call = (
        event: { toolName: string; input: { command: string } },
        ctx: { cwd: string; sessionManager: { getSessionId(): string } },
    ) => unknown;
    const cwd = mkdtempSync(join(tmpdir(), 'pi-log-'));
    const handlers = new Map<string, Call>();
    const outcomes: string[] = [];
    const previous = getEnvVar('TMPDIR');
    function start() {
        guardMember({
            on: (name, handler) => handlers.set(name, handler),
            appendEntry: (_, data) => outcomes.push(String(data.outcome)),
            getActiveTools: () => ['read'],
            setActiveTools: (tools) => {
                expect(handlers.has('tool_call')).toBe(true);
                expect(tools).toEqual(['read', 'bash']);
            },
        });
        call('session_start');
        return String(getEnvVar('TMPDIR'));
    }
    function call(name: string, command = '') {
        return handlers.get(name)?.(
            { toolName: 'bash', input: { command } },
            { cwd, sessionManager: { getSessionId: () => 'session-7' } },
        );
    }
    const first = start();
    expect(call('tool_call', 'printf ok')).toBeUndefined();
    expect(call('tool_call', ['printf unsafe && rm', '-rf', '/tmp/kkrenametest'].join(' '))).toMatchObject({
        block: true,
    });
    const moved = `${first}-moved`;
    renameSync(first, moved);
    symlinkSync(moved, first);
    try {
        call('session_shutdown');
        expect(existsSync(moved)).toBe(true);
        const second = start();
        expect(second).not.toBe(first);
        call('session_shutdown');
        expect(existsSync(second)).toBe(false);
        expect(getEnvVar('TMPDIR')).toBe(previous);
        expect(outcomes).toEqual(['blocked', 'retained', 'removed']);
        const logs = join(cwd, '.spur', 'logs');
        const files = readdirSync(logs);
        expect(files).toHaveLength(2);
        const audit = files.map((file) => readFileSync(join(logs, file), 'utf8')).join('');
        expect(audit).toContain('session-7');
        expect(audit).not.toContain('kkrenametest');
        expect(
            audit
                .trim()
                .split('\n')
                .map((line) => JSON.parse(line).outcome)
                .sort(),
        ).toEqual(['blocked', 'removed', 'retained']);
    } finally {
        rmSync(cwd, { recursive: true, force: true });
        unlinkSync(first);
        rmdirSync(moved);
    }
});
