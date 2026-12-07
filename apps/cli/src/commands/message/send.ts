import type { Command } from '@commander-js/extra-typings';
import { FleetService, resolveAgentSelector } from '@gobing-ai/spur-app';
import { validateAgentId } from '@gobing-ai/ts-ai-runner';
import type { CliContext } from '../../context';
import { toEnvelopeJson, writeJsonError } from '../../output';
import { SHARED_OPTIONS } from '../shared-options';
import { DEFAULT_FROM, inboxOf, resolveOrchestratorAddress } from './shared';

/** Register `spur message send`. */
export function registerMessageSendCommand(noun: Command, context: CliContext): void {
    noun.command('send')
        .description('Enqueue a message for an agent.')
        .argument('<body>', 'Message body')
        .option('--to <id>', 'Recipient agent id (mutually exclusive with --role)')
        .option(
            '--role <name>',
            'Address by Layer-1 role or executor name; must resolve to exactly one materialized instance',
        )
        .option('--from <id>', 'Sender id', DEFAULT_FROM)
        .option(
            '--request-key <key>',
            'Caller-minted idempotency key: the same key + payload replays the original receipt instead of enqueuing twice (0832)',
        )
        .option(...SHARED_OPTIONS.json)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (body, options) => {
            const fleet = new FleetService({ ...context, openDb: () => context.getDb() });
            // 0685 R6: resolve --role to exactly one materialized instance spec id
            // before anything else; the rest of the flow stays identity-pinned.
            let toId = options.to;
            if (options.role !== undefined && options.to !== undefined) {
                const message = 'message send accepts --to or --role, not both';
                if (options.json) {
                    context.output.write(
                        toEnvelopeJson(
                            { error: { code: 'usage', message } },
                            {
                                enveloped: options.jsonEnvelope,
                                error: { code: 'INTERNAL_ERROR', message: message, details: { cliCode: 'usage' } },
                            },
                        ),
                    );
                } else {
                    context.output.error(message);
                }
                context.setExitCode(2);
                return;
            }
            if (options.role !== undefined) {
                const resolution = await resolveAgentSelector(
                    () => fleet.listFleetMembers(),
                    context.agentConfig,
                    options.role,
                );
                if (!resolution.ok) {
                    if (options.json) {
                        context.output.write(
                            toEnvelopeJson(
                                { error: { code: resolution.code, message: resolution.message } },
                                {
                                    enveloped: options.jsonEnvelope,
                                    error: {
                                        code: 'INTERNAL_ERROR',
                                        message: resolution.message,
                                        details: { cliCode: resolution.code },
                                    },
                                },
                            ),
                        );
                    } else {
                        context.output.error(resolution.message);
                    }
                    context.setExitCode(resolution.code === 'unknown_selector' ? 2 : 1);
                    return;
                }
                toId = resolution.specId;
            }
            const code = await runMessageSend(context, body, {
                ...options,
                to: toId ?? '',
                requestKey:
                    typeof options.requestKey === 'string' && options.requestKey.length > 0
                        ? options.requestKey.trim()
                        : undefined,
            });
            context.setExitCode(code);
        });
}

async function runMessageSend(
    context: CliContext,
    body: string,
    options: {
        to: string;
        from: string;
        json?: boolean;
        jsonEnvelope?: boolean;
        requestKey?: string;
    },
): Promise<number> {
    const trimmed = body.trim();
    if (trimmed === '') {
        if (options.json) {
            context.output.write(
                toEnvelopeJson(
                    { error: { code: 'usage', message: 'message send requires a non-empty body' } },
                    {
                        enveloped: options.jsonEnvelope,
                        error: {
                            code: 'INTERNAL_ERROR',
                            message: 'message send requires a non-empty body',
                            details: { cliCode: 'usage' },
                        },
                    },
                ),
            );
        } else {
            context.output.error('message send requires a non-empty body');
        }
        return 2;
    }
    if (options.requestKey !== undefined && options.requestKey.trim() === '') {
        // An idempotency key that is blank expresses no identity: it would make every send replay
        // the same row, so it is a usage error rather than a silent collapse.
        writeJsonError(context.output, options, 'message send requires a non-empty --request-key', 'VALIDATION_FAILED');
        return 2;
    }
    if (options.to === '') {
        // G11 R1: the operator's default recipient is the project's orchestrator member. A project
        // with none has no inbox to deliver to, so this is a usage error and writes no row.
        const resolved = await resolveOrchestratorAddress(context);
        if (resolved === null) {
            const message =
                'message send found no orchestrator member — pass --to <id> or --role <name>, or bind agent.fleet';
            if (options.json) {
                context.output.write(
                    toEnvelopeJson(
                        { error: { code: 'usage', message } },
                        {
                            enveloped: options.jsonEnvelope,
                            error: { code: 'INTERNAL_ERROR', message, details: { cliCode: 'usage' } },
                        },
                    ),
                );
            } else {
                context.output.error(message);
            }
            return 2;
        }
        options.to = resolved;
    }
    const from = options.from || DEFAULT_FROM;
    // Both endpoints are addresses, so both are syntax-checked before a row exists: a typo'd id
    // must surface here, not become an undeliverable message. Existence is not required — a spec
    // may be authored later — but a malformed id can never be one.
    for (const id of [from, options.to]) {
        try {
            validateAgentId(id);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            writeJsonError(context.output, options, message, 'VALIDATION_FAILED');
            return 1;
        }
    }

    const sent = await inboxOf(context).send({
        from,
        to: options.to,
        body: trimmed,
        ...(options.requestKey !== undefined ? { requestKey: options.requestKey } : {}),
    });
    const result = {
        msgId: sent.message.id,
        toId: sent.message.toId,
        status: sent.message.status,
        injected: false,
        ...(options.requestKey !== undefined ? { replayed: sent.replayed, requestKey: options.requestKey } : {}),
    };

    if (options.json) {
        context.output.write(toEnvelopeJson(result, { enveloped: options.jsonEnvelope }));
    } else {
        context.output.write(
            result.replayed === true
                ? `replayed ${result.msgId} → ${result.toId} (already accepted)`
                : `queued ${result.msgId} → ${result.toId}`,
        );
    }
    return 0;
}
