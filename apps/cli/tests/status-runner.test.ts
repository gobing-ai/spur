import { describe, expect, test } from 'bun:test';
import { nounStatusSchema } from '@gobing-ai/spur-contracts';
import { renderNounStatusHuman } from '../src/status-runner';

const CARD = nounStatusSchema.parse({
    schemaVersion: 1,
    noun: 'builder',
    title: 'Builder',
    command: 'spur builder status --json',
    scope: 'project',
    state: 'degraded',
    summary: 'branch main · dirty',
    metrics: [{ label: 'branch', value: 'main', tone: 'neutral' }],
    details: {
        kind: 'builder',
        branch: 'main',
        dirty: true,
        packageName: 'demo',
        version: '1.0.0',
        taggedAtHead: false,
        ahead: 1,
        behind: 0,
        releaseReadiness: 'degraded',
    },
    remedy: null,
    link: '/board/settings/general',
    source: 'services/git-context.ts',
    durationMs: 3,
});

describe('status-runner human rendering', () => {
    test('renders the heading, summary and typed builder details', () => {
        const text = renderNounStatusHuman(CARD);
        expect(text).toContain('Builder (builder) — degraded');
        expect(text).toContain('branch=main');
        expect(text).toContain('releaseReadiness=degraded');
    });
});
