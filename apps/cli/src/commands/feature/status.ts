import type { Command } from '@commander-js/extra-typings';
import { bootFree } from '../../boot-free-route';
import type { CliContext } from '../../context';
import { toEnvelopeJson, writeJsonError } from '../../output';
import { collectCliNounStatus, renderNounStatusHuman } from '../../status-runner';
import { SHARED_OPTIONS } from '../shared-options';

/** Register `spur feature status` — read-only, boot-free, shared JSON flags (feature A861). */
export function registerFeatureStatusCommand(noun: Command, context: CliContext): void {
    bootFree(noun.command('status'), 'status')
        .summary('Read-only feature catalog readiness')
        .description('Read-only feature catalog readiness (read-only; never creates or migrates the project database).')
        .option(...SHARED_OPTIONS.json)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (options) => {
            try {
                const card = await collectCliNounStatus(context, 'feature');
                if (options.json === true) {
                    context.output.write(
                        toEnvelopeJson({ nounStatus: card }, { enveloped: options.jsonEnvelope === true }),
                    );
                } else {
                    context.output.write(renderNounStatusHuman(card));
                }
                context.setExitCode(card.state === 'unavailable' || card.state === 'error' ? 1 : 0);
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                if (options.json === true) writeJsonError(context.output, options, message);
                else context.output.error(message);
                context.setExitCode(1);
            }
        });
}
