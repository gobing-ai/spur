import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DecisionStatusReadiness } from '../../src/decision/decision-status-readiness';
import type { SelfStatusAggregate, SelfStatusSection } from '../../src/services/self-status';
import { collectNounStatuses } from '../../src/settings/noun-status';

function section(state: SelfStatusSection['state'], message = ''): SelfStatusSection {
    return {
        state,
        scope: 'project',
        source: 'test-source',
        message,
        data: { count: 3, enabled: true, nested: { ignored: 1 } },
    };
}

function aggregate(): SelfStatusAggregate {
    return {
        ok: true,
        packageJson: true,
        spurConfig: true,
        git: { root: null, branch: null, dirty: false },
        agentSpecs: [],
        decisionMaker: {
            enabled: true,
            provider: 'typesafe',
            credentialPresent: false,
            state: 'configured-not-probed',
        },
        schemaVersion: 1,
        overallState: 'ready',
        sections: {
            installation: section('ready'),
            configuration: section('ready'),
            schema: section('missing', 'no project database yet'),
            dependencies: section('ready'),
            projects: section('ready'),
            agents: section('ready'),
            decisions: section('ready'),
            corpus: section('ready'),
            workflows: section('unavailable', 'not readable'),
            gateway: section('ready'),
        },
    };
}

const READINESS: DecisionStatusReadiness = {
    makers: [
        {
            name: 'typesafe',
            registered: true,
            configuredBy: ['decisions.maker'],
            serves: ['d1'],
            evidence: { recorded: 0, accepted: 0, lastSeen: null },
        },
    ],
    perDecision: [
        {
            id: 'd1',
            type: 'test',
            effectiveMaker: 'typesafe',
            ok: true,
            evidence: { recorded: 0, accepted: 0, lastSeen: null },
        } as unknown as DecisionStatusReadiness['perDecision'][number],
    ],
    evidenceWindow: { since: null, basis: 'retained-ledger' },
};

function never<T>(): Promise<T> {
    return new Promise<T>(() => {});
}

describe('collectNounStatuses', () => {
    test('maps one card per self section, replacing agents/decisions with the richer sources', async () => {
        const response = await collectNounStatuses({
            cwd: '/tmp/project',
            env: {},
            selfStatus: async () => aggregate(),
            agentSpecs: async () => [{ id: 'coder-1', name: 'Coder', type: 'claude' }],
            decisionReadiness: async () => READINESS,
        });
        expect(response.partial).toBe(false);
        const nouns = response.cards.map((card) => card.noun);
        expect(nouns).toEqual([
            'self.installation',
            'self.configuration',
            'self.schema',
            'self.dependencies',
            'self.projects',
            'self.corpus',
            'self.workflows',
            'self.gateway',
            'agent',
            'decision',
        ]);
        for (const card of response.cards) {
            expect(card.schemaVersion).toBe(1);
            expect(card.durationMs).not.toBeNull();
        }
        const agent = response.cards.find((card) => card.noun === 'agent');
        expect(agent?.state).toBe('ready');
        expect(agent?.link).toBe('/board/settings/agents');
        const decision = response.cards.find((card) => card.noun === 'decision');
        expect(decision?.state).toBe('ready');
        expect(decision?.link).toBe('/board/settings/decisions');
        const schema = response.cards.find((card) => card.noun === 'self.schema');
        expect(schema?.metrics).toEqual([
            { label: 'count', value: '3', tone: 'neutral' },
            { label: 'enabled', value: 'true', tone: 'neutral' },
        ]);
        expect(response.generatedAt.length).toBeGreaterThan(0);
    });

    test('a never-resolving source yields an unavailable card and partial: true within the deadline', async () => {
        const started = Date.now();
        const response = await collectNounStatuses(
            {
                cwd: '/tmp/project',
                env: {},
                selfStatus: async () => aggregate(),
                agentSpecs: () => never(),
                decisionReadiness: async () => READINESS,
            },
            { deadlineMs: 25 },
        );
        expect(Date.now() - started).toBeLessThan(2000);
        expect(response.partial).toBe(true);
        const agent = response.cards.find((card) => card.noun === 'agent');
        expect(agent?.state).toBe('unavailable');
        expect(agent?.summary).toContain('timed out after 25ms');
        expect(response.cards).toHaveLength(10);
    });

    test('a failing source also reports unavailable instead of dropping the card', async () => {
        const response = await collectNounStatuses({
            cwd: '/tmp/project',
            env: {},
            selfStatus: async () => aggregate(),
            agentSpecs: async () => [],
            decisionReadiness: async () => {
                throw new Error('ledger locked');
            },
        });
        expect(response.partial).toBe(true);
        const decision = response.cards.find((card) => card.noun === 'decision');
        expect(decision?.state).toBe('unavailable');
        expect(decision?.summary).toBe('ledger locked');
        const agent = response.cards.find((card) => card.noun === 'agent');
        expect(agent?.state).toBe('missing');
        expect(agent?.remedy).toEqual({ command: 'spur agent list --specs' });
    });

    test('default readers run when no source is injected', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-noun-default-'));
        try {
            const response = await collectNounStatuses({ cwd, env: { PATH: '/usr/bin:/bin' } });
            expect(response.cards).toHaveLength(10);
            expect(response.cards.map((card) => card.noun)).toContain('self.installation');
            const agent = response.cards.find((card) => card.noun === 'agent');
            expect(agent?.state).toBe('missing');
            const decision = response.cards.find((card) => card.noun === 'decision');
            expect(decision?.state).toBe('missing');
        } finally {
            rmSync(cwd, { recursive: true, force: true });
        }
    });
});
