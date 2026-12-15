import { describe, expect, test } from 'bun:test';
import { AgentFleetSchema, FleetMemberSchema } from '../src';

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

    test('headersEnv maps edge-gateway header names to variable NAMES (e.g. Cloudflare Access)', () => {
        const member = FleetMemberSchema.parse({
            a2a: 'https://spur.example.test',
            authEnv: 'REMOTE_A2A_TOKEN',
            headersEnv: { 'CF-Access-Client-Id': 'CF_ACCESS_CLIENT_ID', 'CF-Access-Client-Secret': 'CF_ACCESS_SECRET' },
        });
        expect(member.headersEnv).toEqual({
            'CF-Access-Client-Id': 'CF_ACCESS_CLIENT_ID',
            'CF-Access-Client-Secret': 'CF_ACCESS_SECRET',
        });
        // A value is a variable name, never the credential itself.
        expect(() => FleetMemberSchema.parse({ a2a: './card.json', headersEnv: { 'X-Edge': 'abc=def' } })).toThrow();
        // Not an HTTP header name.
        expect(() => FleetMemberSchema.parse({ a2a: './card.json', headersEnv: { 'X Edge': 'EDGE' } })).toThrow();
        // Headers the transport owns cannot be overridden: Authorization stays authEnv/tokenCommand's.
        for (const reserved of ['Authorization', 'content-type', 'Accept']) {
            expect(() => FleetMemberSchema.parse({ a2a: './card.json', headersEnv: { [reserved]: 'EDGE' } })).toThrow();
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
