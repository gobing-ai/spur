import { expect, test } from 'bun:test';
import { FixghaPipelineActionRunner } from '../../../src/workflow/actions/fixgha-pipeline';

test('CI workflow action rejects unknown operation without command dispatch', async () => {
    const runner = new FixghaPipelineActionRunner();
    expect(runner.kind).toBe('fixgha-pipeline');
    const result = await runner.execute(
        { operation: 'unknown' },
        { runId: 'fixture', stateOrNodeId: 'fixture', env: {}, vars: {} },
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain('unknown');
});
