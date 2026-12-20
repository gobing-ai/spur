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

    test('renders decision static readiness, active count, and serves count', () => {
        const decisionCard = nounStatusSchema.parse({
            schemaVersion: 1,
            noun: 'decision',
            title: 'Decisions',
            command: 'spur decision status --json',
            scope: 'project',
            state: 'ready',
            summary: '2 decision(s) · 2 maker(s) · 2 configured · 1 active · evidence unavailable',
            metrics: [],
            details: {
                kind: 'decision',
                decisions: 2,
                makers: 2,
                configuredMakers: 2,
                assignedMakers: 1,
                evidenceState: 'unavailable',
                evidenceWindow: null,
                makerRows: [
                    {
                        name: 'kev-local',
                        registered: true,
                        configured: true,
                        configuredBy: ['decisions.maker'],
                        serves: ['d1', 'd2'],
                        samples: null,
                        acceptedRate: null,
                        fallbackRate: null,
                        lastSeen: null,
                    },
                    {
                        name: 'fm-local',
                        registered: true,
                        configured: true,
                        configuredBy: [],
                        serves: [],
                        samples: null,
                        acceptedRate: null,
                        fallbackRate: null,
                        lastSeen: null,
                    },
                ],
                decisionRows: [],
                catalogLayers: { project: 0, registered: 0, shared: 2 },
            },
            remedy: null,
            link: '/board/settings/decisions',
            source: 'decision/decision-status-readiness.ts',
            durationMs: 1,
        });
        const text = renderNounStatusHuman(decisionCard);
        expect(text).toContain('configured=2 active=1');
        expect(text).toContain('maker kev-local registered=true configured=true serves=2');
        expect(text).toContain('maker fm-local registered=true configured=true samples=—');
    });
});
