import type { Command } from '@commander-js/extra-typings';
import type { CliContext } from '../../context';
import { registerTaskBatchCreateCommand } from './batch-create';
import { registerTaskBatchPlanCommand } from './batch-plan';
import { registerTaskCheckCommand } from './check';
import { registerTaskClaimCommand } from './claim';
import { registerTaskCreateCommand } from './create';
import { registerTaskDepsCommand } from './deps';
import { registerTaskDiffstatCommand } from './diffstat';
import { registerTaskGateCommand } from './gate';
import { registerTaskListCommand } from './list';
import { registerTaskMigrateCommand } from './migrate';
import { registerTaskPathCommand } from './path';
import { registerTaskPreflightCommand } from './preflight';
import { registerTaskRecordCommand } from './record';
import { registerTaskRefreshCommand } from './refresh';
import { registerTaskRefreshRosterCommand } from './refresh-roster';
import { registerTaskResolveCommand } from './resolve';
import { registerTaskRunLinkCommand } from './run-link';
import { registerTaskScaffoldTestsCommand } from './scaffold-tests';
import { registerTaskSectionsCommand } from './sections';
import { registerTaskShowCommand } from './show';
import { registerTaskStatusCommand } from './status';
import { registerTaskUpdateCommand } from './update';
import { registerTaskVerdictCommand } from './verdict';
import { registerTaskVerifyallAggregateCommand } from './verifyall-aggregate';
import { registerTaskWrapupCommand } from './wrapup';

/** Register the `spur task` command and its subcommands on the CLI program. */
export function registerTaskCommand(program: Command, context: CliContext): void {
    const task = program.command('task').summary('manage tasks');
    registerTaskCreateCommand(task, context);
    registerTaskShowCommand(task, context);
    registerTaskUpdateCommand(task, context);
    registerTaskClaimCommand(task, context);
    registerTaskDepsCommand(task, context);
    registerTaskSectionsCommand(task, context);
    registerTaskListCommand(task, context);
    registerTaskRefreshCommand(task, context);
    registerTaskMigrateCommand(task, context);
    registerTaskRefreshRosterCommand(task, context);
    registerTaskBatchCreateCommand(task, context);
    // Script-absorption PR-5: batch driver + wrapup-pipeline steps.
    registerTaskBatchPlanCommand(task, context);
    registerTaskPreflightCommand(task, context);
    registerTaskWrapupCommand(task, context);
    registerTaskRecordCommand(task, context);
    registerTaskVerdictCommand(task, context);
    registerTaskVerifyallAggregateCommand(task, context);
    registerTaskCheckCommand(task, context);
    registerTaskResolveCommand(task, context);
    registerTaskPathCommand(task, context);
    registerTaskRunLinkCommand(task, context);
    registerTaskScaffoldTestsCommand(task, context);
    registerTaskGateCommand(task, context);
    registerTaskDiffstatCommand(task, context);
    registerTaskStatusCommand(task, context);
}

export { makeCheckService, makeService, makeTaskLocator } from './shared';
