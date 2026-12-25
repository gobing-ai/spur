import { afterAll, afterEach, expect, test } from 'bun:test';
import type { IntegrationsStatus } from '@gobing-ai/spur-contracts';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { resetBasePathForTesting } from '../../../src/components/base-path';
import { A2aMembers } from '../../../src/modules/projects/A2aMembers';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

registerHappyDom();
afterAll(teardownHappyDom);
afterEach(cleanup);

const status: IntegrationsStatus = {
    generatedAt: '2026-11-22T00:00:00.000Z',
    gateway: { served: false },
    mcp: {
        enabled: false,
        path: '/mcp',
        url: null,
        auth: { envName: '', tokenPresent: false },
        protocolVersion: '2026-07-28',
        tools: [],
        resources: [],
    },
    a2a: {
        enabled: true,
        basePath: '/a2a',
        auth: { envName: 'A2A_TOKEN', tokenPresent: true },
        members: [
            {
                member: 'proj-coder',
                direction: 'inbound',
                role: 'coder',
                cardUrl: 'http://localhost:3007/a2a/members/proj-coder/.well-known/agent-card.json',
                writeFenced: true,
            },
            {
                member: 'proj-peer',
                direction: 'outbound',
                kind: 'a2a',
                target: 'https://peer.example',
                auth: { envName: 'PEER_TOKEN', tokenPresent: false },
            },
        ],
    },
};

test('card inspector uses the Board mount, handles a failed read and retries only on demand', async () => {
    const base = document.createElement('meta');
    base.name = 'spur-base';
    base.content = '/mounted/';
    document.head.append(base);
    resetBasePathForTesting();
    const reads: string[] = [];
    try {
        const view = render(
            <A2aMembers
                status={status}
                receipts={[]}
                fetchCard={async (url) => {
                    reads.push(url);
                    return reads.length === 1
                        ? new Response('nope', { status: 500 })
                        : Response.json({ name: 'proj-coder', skills: [] });
                }}
            />,
        );
        expect(reads).toEqual([]);
        fireEvent.click(view.getByTestId('integrations-a2a-card-load'));
        await waitFor(() => expect(view.getByTestId('integrations-a2a-card-error').textContent).toContain('500'));
        expect(view.getByTestId('integrations-a2a-members')).toBeTruthy();
        fireEvent.click(view.getByRole('button', { name: 'Retry' }));
        await waitFor(() => expect(view.getByTestId('integrations-a2a-card-json').textContent).toContain('"skills"'));
        expect(reads).toEqual(Array(2).fill('/mounted/a2a/members/proj-coder/.well-known/agent-card.json'));
        const examples = view.getByTestId('integrations-a2a-examples-proj-coder').textContent;
        expect(examples).toContain('a2a card get -o json');
        expect(examples).toContain('a2a send -o json --request-payload');
        expect(examples).toContain('--credential-helper');
        expect(examples).toContain('http://localhost:3007/a2a/members/proj-coder/.well-known/agent-card.json');
    } finally {
        base.remove();
        resetBasePathForTesting();
    }
});

test('disabled listener offers neither clickable card nor inspector nor request examples', () => {
    const view = render(
        <A2aMembers status={{ ...status, a2a: { ...status.a2a, enabled: false, url: null } }} receipts={[]} />,
    );
    expect(view.queryByTestId('integrations-a2a-card-load')).toBeNull();
    expect(view.queryByTestId('integrations-a2a-examples-proj-coder')).toBeNull();
    expect(view.getByTestId('integrations-a2a-member-proj-coder').querySelector('a')).toBeNull();
    expect(view.getByTestId('integrations-a2a-member-proj-coder').textContent).toContain('A2A listener off');
});

test('outbound credential presence and remote refs belong to each receipt', () => {
    const row = { requestKey: 'a2a:peer', status: 'claimed', runId: null, taskId: null, outcome: null };
    const view = render(
        <A2aMembers
            status={status}
            receipts={[
                {
                    member: 'proj-peer',
                    rows: [
                        {
                            ...row,
                            messageId: 'm-a2a',
                            remoteTaskId: 'remote-t1',
                            remoteContextId: 'ctx-1',
                            remoteBranch: 'lane/one',
                        },
                        { ...row, messageId: 'm-fleet' },
                    ],
                },
            ]}
        />,
    );
    const peer = view.getByTestId('integrations-a2a-member-proj-peer');
    expect(view.getByTestId('integrations-a2a-auth-proj-peer').textContent).toContain('PEER_TOKEN');
    expect(view.getByTestId('integrations-a2a-auth-proj-peer').textContent).toContain('unset');
    const rows = Array.from(peer.querySelectorAll('li'), (li) => li.textContent);
    expect(rows[0]).toContain('remote-t1');
    expect(rows[0]).toContain('ctx-1');
    expect(rows[0]).toContain('lane/one');
    expect(rows[1]).toContain('no remote refs');
    expect(rows[1]).not.toContain('remote-t1');
});
