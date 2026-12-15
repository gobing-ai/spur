import { describe, expect, test } from 'bun:test';
import { AgentFleetSchema, FleetMemberSchema, getEnvVar, removeEnvVar, setEnvVar } from '../src';

describe('1334 R1: A2A fleet member declaration', () => {
    test('an A2A member needs no local executor and keeps only the credential variable NAME', () => {
        const member = FleetMemberSchema.parse({
            id: 'remote',
            a2a: 'https://a2a.example.test',
            authEnv: 'REMOTE_TOKEN',
        });
        expect(member.a2a).toBe('https://a2a.example.test');
        expect(member.authEnv).toBe('REMOTE_TOKEN');
        expect(AgentFleetSchema.parse({ members: [member] }).members[0]?.a2a).toBe('https://a2a.example.test');
    });

    test('a2a and executor are mutually exclusive', () => {
        expect(() =>
            AgentFleetSchema.parse({ members: [{ id: 'remote', a2a: './card.json', executor: 'codex' }] }),
        ).toThrow(/a2a.*executor|executor.*a2a/);
    });

    test('a member still needs one of role, executor or a2a', () => {
        expect(() => AgentFleetSchema.parse({ members: [{ id: 'empty' }] })).toThrow(
            /role.*executor.*a2a|a2a.*role.*executor/,
        );
    });

    test('authEnv is a variable name, never a credential value or inline assignment', () => {
        for (const authEnv of ['token=value', 'Bearer abc', '1TOKEN', '']) {
            expect(() => FleetMemberSchema.parse({ a2a: './card.json', authEnv })).toThrow();
        }
    });

    test('1546 R1: tokenCommand is an argv array, never a shell string', () => {
        const member = FleetMemberSchema.parse({
            id: 'remote',
            a2a: 'https://a2a.example.test',
            tokenCommand: ['gcloud', 'auth', 'print-identity-token'],
        });
        expect(member.tokenCommand).toEqual(['gcloud', 'auth', 'print-identity-token']);
        // An empty argv names no credential.
        expect(() => FleetMemberSchema.parse({ a2a: './card.json', tokenCommand: [] })).toThrow();
        // A blank element is not an argument.
        expect(() => FleetMemberSchema.parse({ a2a: './card.json', tokenCommand: [''] })).toThrow();
        // A single string is not an argv array (no shell parsing anywhere in the path).
        expect(() =>
            FleetMemberSchema.parse({ a2a: './card.json', tokenCommand: 'gcloud auth print-identity-token' }),
        ).toThrow();
    });

    test('1546 R1: authEnv and tokenCommand are mutually exclusive', () => {
        expect(() =>
            AgentFleetSchema.parse({
                members: [
                    {
                        id: 'remote',
                        a2a: './card.json',
                        authEnv: 'REMOTE_TOKEN',
                        tokenCommand: ['mint'],
                    },
                ],
            }),
        ).toThrow(/mutually exclusive/);
    });

    describe('a2aEnv: the card address is a machine fact read from the environment', () => {
        const VAR = 'SPUR_TEST_PEER_A2A_URL';
        const withEnv = <T>(value: string | undefined, fn: () => T): T => {
            const prev = getEnvVar(VAR);
            if (value === undefined) removeEnvVar(VAR);
            else setEnvVar(VAR, value);
            try {
                return fn();
            } finally {
                if (prev === undefined) removeEnvVar(VAR);
                else setEnvVar(VAR, prev);
            }
        };
        const parse = (member: Record<string, unknown>) =>
            AgentFleetSchema.parse({ members: [{ id: 'peer', authEnv: 'PEER_TOKEN', ...member }] }).members[0];

        test('a set variable becomes the member card address', () => {
            const m = withEnv('http://peer.lan:3070/p/a2a/members/p-coder-1', () => parse({ a2aEnv: VAR }));
            expect(m?.a2a).toBe('http://peer.lan:3070/p/a2a/members/p-coder-1');
            expect(m?.enabled).not.toBe(false);
            expect(m?.a2aEnv).toBe(VAR);
        });

        test('an unset or blank variable disables the member on this host instead of failing the load', () => {
            for (const value of [undefined, '', '   ']) {
                const m = withEnv(value, () => parse({ a2aEnv: VAR }));
                expect(m?.a2a).toBeUndefined();
                expect(m?.enabled).toBe(false);
                expect(m?.a2aEnv).toBe(VAR);
            }
        });

        test('an explicit enabled: false stays disabled even when the variable is set', () => {
            const m = withEnv('http://peer.lan:3070', () => parse({ a2aEnv: VAR, enabled: false }));
            expect(m?.enabled).toBe(false);
        });

        test('a2aEnv satisfies the "declare a target" rule and excludes the other targets', () => {
            withEnv('http://peer.lan:3070', () => {
                expect(() => parse({ a2aEnv: VAR, a2a: 'http://x' })).toThrow(/a2aEnv.*a2a|mutually exclusive/);
                expect(() => parse({ a2aEnv: VAR, executor: 'codex' })).toThrow(/mutually exclusive/);
                expect(() => parse({ a2aEnv: VAR, project: 'p', member: 'coder-1' })).toThrow(/mutually exclusive/);
            });
        });

        test('a2aEnv is a variable name, never a URL', () => {
            expect(() => parse({ a2aEnv: 'http://peer.lan:3070' })).toThrow();
        });
    });

    test('1546 R1: a project member authenticates by authEnv OR tokenCommand', () => {
        expect(() => AgentFleetSchema.parse({ members: [{ id: 'peer', project: 'peer', member: 'coder-1' }] })).toThrow(
            /authEnv or tokenCommand/,
        );
        const byCommand = AgentFleetSchema.parse({
            members: [{ id: 'peer', project: 'peer', member: 'coder-1', tokenCommand: ['gcloud', 'auth'] }],
        });
        expect(byCommand.members[0]?.tokenCommand).toEqual(['gcloud', 'auth']);
        const byEnv = AgentFleetSchema.parse({
            members: [{ id: 'peer', project: 'peer', member: 'coder-1', authEnv: 'PEER_TOKEN' }],
        });
        expect(byEnv.members[0]?.authEnv).toBe('PEER_TOKEN');
    });
});
