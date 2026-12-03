import { type CommandUnknownOpts, Help } from '@commander-js/extra-typings';

/** One registered noun/verb row from the Commander tree (G81/A37 task 1516). */
export interface CommandSurfaceRow {
    noun: string;
    verb: string;
    summary: string;
    flags: string[];
    hidden: boolean;
}

/** Collect every long/short option token registered on a Commander command. */
function commandFlags(cmd: CommandUnknownOpts): string[] {
    const tokens: string[] = [];
    for (const option of cmd.options) {
        if (option.long) tokens.push(option.long);
        if (option.short) tokens.push(option.short);
    }
    return [...new Set(tokens)].sort();
}

/**
 * Walk a built Commander `program` and emit one {@link CommandSurfaceRow} per registered
 * noun/verb, including hidden commands (`cmd.commands` minus `new Help().visibleCommands(parent)`).
 */
export function commandSurface(program: CommandUnknownOpts): CommandSurfaceRow[] {
    const help = new Help();
    const visibleNouns = new Set(help.visibleCommands(program).map((cmd) => cmd.name()));
    const rows: CommandSurfaceRow[] = [];

    for (const nounCmd of program.commands) {
        const noun = nounCmd.name();
        if (noun === 'help') continue;
        const nounHidden = !visibleNouns.has(noun);
        const subcommands = nounCmd.commands.filter((sub) => sub.name() !== 'help');

        if (subcommands.length === 0) {
            rows.push({
                noun,
                verb: '',
                summary: nounCmd.description(),
                flags: commandFlags(nounCmd),
                hidden: nounHidden,
            });
            continue;
        }

        const visibleVerbs = new Set(help.visibleCommands(nounCmd).map((cmd) => cmd.name()));
        for (const verbCmd of subcommands) {
            const verb = verbCmd.name();
            rows.push({
                noun,
                verb,
                summary: verbCmd.description(),
                flags: commandFlags(verbCmd),
                hidden: nounHidden || !visibleVerbs.has(verb),
            });
        }
    }

    return rows;
}
