/**
 * The embedded MCP server's built-in tool names, in their final `sp` namespace form
 * (task 1379 R1).
 *
 * They live here rather than in `apps/server` because `workflow validate` must refuse an
 * exposed workflow whose tool name collides with one (task 1381 R4), and apps are thin
 * transports. A server-side test asserts this list matches the advertised descriptors.
 */
export const MCP_BUILTIN_TOOL_NAMES: readonly string[] = [
    'sp_task_show',
    'sp_task_list',
    'sp_workflow_status',
    'sp_workflow_run',
    'sp_workflow_continue',
    // Corpus write tools (task 1392). They are reserved for the same reason as the read tools:
    // `workflow validate` must refuse an exposed workflow whose derived name collides.
    'sp_task_create',
    'sp_task_update',
    'sp_task_transition',
    // Task tools wave A of 1445: check, sections, deps, preflight and the inline batch plan.
    'sp_task_check',
    'sp_task_sections',
    'sp_task_deps',
    'sp_task_preflight',
    'sp_task_batch_plan',
    'sp_feature_check',
    // Feature, workflow and rule tools, wave B of 1445.
    'sp_feature_show',
    'sp_feature_list',
    'sp_feature_create',
    'sp_feature_update',
    'sp_feature_transition',
    'sp_feature_sync',
    'sp_feature_refresh',
    'sp_workflow_list',
    'sp_workflow_show',
    'sp_workflow_validate',
    'sp_workflow_cancel',
    'sp_rule_list',
    'sp_rule_validate',
    'sp_rule_run',
    // Decision, coordination, builder and self tools, wave C of 1445.
    'sp_decision_list',
    'sp_decision_show',
    'sp_decision_status',
    'sp_decision_run',
    'sp_agent_status',
    'sp_builder_check_deps',
    'sp_builder_show_branches',
    'sp_self_status',
    'sp_self_search',
    'sp_self_actions',
    // Claim, pull-lane worker and hub-status tools (task 1656 R2/R3/R4).
    'sp_task_claim',
    'sp_task_heartbeat',
    'sp_task_release',
    'sp_worker_claim',
    'sp_worker_heartbeat',
    'sp_worker_complete',
    'sp_hub_status',
];

/**
 * CLI `<noun> <verb>` equivalent for each built-in `sp_*` tool, or `null` when the tool
 * has no CLI verb equivalent (A37 task 1518 R1). Keys must equal {@link MCP_BUILTIN_TOOL_NAMES}.
 */
export const MCP_BUILTIN_TOOL_VERBS: Readonly<Record<string, string | null>> = {
    sp_task_show: 'task show',
    sp_task_list: 'task list',
    sp_workflow_status: 'workflow trace',
    sp_workflow_run: 'workflow run',
    sp_workflow_continue: 'workflow continue',
    sp_task_create: 'task create',
    sp_task_update: 'task update',
    sp_task_transition: 'task update',
    sp_task_check: 'task check',
    sp_task_sections: 'task sections',
    sp_task_deps: 'task deps',
    sp_task_preflight: 'task preflight',
    sp_task_batch_plan: 'task batch-plan',
    sp_feature_check: 'feature check',
    sp_feature_show: 'feature show',
    sp_feature_list: 'feature list',
    sp_feature_create: 'feature create',
    sp_feature_update: 'feature update',
    sp_feature_transition: 'feature update',
    sp_feature_sync: 'feature sync',
    sp_feature_refresh: 'feature refresh',
    sp_workflow_list: 'workflow list',
    sp_workflow_show: 'workflow show',
    sp_workflow_validate: 'workflow validate',
    sp_workflow_cancel: 'workflow cancel',
    sp_rule_list: 'rule list',
    sp_rule_validate: 'rule validate',
    sp_rule_run: 'rule run',
    sp_decision_list: 'decision list',
    sp_decision_show: 'decision show',
    sp_decision_status: 'decision status',
    sp_decision_run: 'decision run',
    sp_agent_status: 'agent status',
    sp_builder_check_deps: 'builder check-deps',
    sp_builder_show_branches: 'builder show-branches',
    sp_self_status: 'self status',
    sp_self_search: 'self search',
    sp_self_actions: null,
    sp_task_claim: 'task claim',
    sp_task_heartbeat: 'task heartbeat',
    sp_task_release: 'task release',
    sp_worker_claim: null,
    sp_worker_heartbeat: null,
    sp_worker_complete: null,
    sp_hub_status: 'agent doctor',
};
