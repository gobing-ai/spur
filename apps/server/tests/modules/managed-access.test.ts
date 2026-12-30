import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spurConfigSchema } from '@gobing-ai/spur-config';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import type { ServerContext } from '../../src/context';
import { managedAudit, managedPolicyResolver, managedWorkerAuthorize } from '../../src/modules/managed-access';

describe('G95 1750 server managed-access wiring', () => {
    test('a failed roster read cannot authorize a worker as unmanaged', async () => {
        const authorize = managedWorkerAuthorize({
            fs: createNodeFileSystem(),
            cwd: tmpdir(),
            logger: {},
            reloadAgentConfig: async () => {
                throw new Error('roster unavailable');
            },
        } as unknown as ServerContext);
        await expect(authorize({ memberId: 'coder', callerId: 'worker', intent: 'claim' })).rejects.toThrow(
            'roster unavailable',
        );
    });

    test('resolves policyRef from the declaration, audits denials, and allows unmanaged members', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-managed-access-'));
        const logs: string[] = [];
        try {
            const ctx = {
                cwd: dir,
                fs: createNodeFileSystem(),
                logger: { info: (message: string) => logs.push(String(message)), debug: () => {} },
                reloadAgentConfig: async () =>
                    spurConfigSchema.parse({
                        agent: {
                            fleet: {
                                enabled: true,
                                members: [
                                    {
                                        id: 'coder',
                                        remote: 'pull',
                                        managed: { sourceOwner: 'src', logicalBotId: 'chief', policyRef: 'p1' },
                                    },
                                ],
                                policies: {
                                    p1: {
                                        callers: [],
                                        destinations: ['*'],
                                        intents: ['claim'],
                                        operations: [],
                                        approvedOperations: [],
                                        artifacts: [],
                                        maxDepth: 0,
                                    },
                                },
                            },
                        },
                    }),
            } as unknown as ServerContext;

            expect(await managedPolicyResolver(ctx)('p1')).toMatchObject({ intents: ['claim'], maxDepth: 0 });
            expect(await managedPolicyResolver(ctx)('missing')).toBeNull();

            managedAudit(ctx)({
                actor: 'caller-1',
                destination: 'chief-coder',
                intent: 'claim',
                reason: 'destination-denied',
            });
            expect(logs[0]).toContain('reason=destination-denied');
            expect(logs[0]).not.toContain('token');

            const authorize = managedWorkerAuthorize(ctx);
            // Unmanaged member instance → null (legacy path unchanged).
            expect(await authorize({ memberId: 'unknown-member', callerId: 'caller-1', intent: 'claim' })).toBeNull();
            // Managed member instance but no caller granted → deny.
            const slug = await (async () => {
                const addresses = await (
                    await import('@gobing-ai/spur-app')
                ).FleetService.prototype.memberAddresses.call(
                    new (await import('@gobing-ai/spur-app')).FleetService({
                        fs: ctx.fs,
                        reloadAgentConfig: ctx.reloadAgentConfig,
                    }),
                    dir,
                );
                return addresses[0]?.instanceId;
            })();
            if (slug === undefined) throw new Error('managed member not resolved');
            expect(await authorize({ memberId: slug, callerId: 'caller-1', intent: 'claim' })).toMatchObject({
                allowed: false,
            });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
