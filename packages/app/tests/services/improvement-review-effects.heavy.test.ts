import { expect, setDefaultTimeout, test } from 'bun:test';
import { approveAndClaim, effectProofs, preparePlan, setup } from './helpers/improvement-review-fixture';

setDefaultTimeout(60_000);

test('skill Markdown runs the real Superskill validation owner before certification', async () => {
    const f = await setup(
        'skills/example/SKILL.md',
        '---\nname: example\ndescription: Explain a bounded example task.\n---\n# Example\n\nOld wording.\n',
    );
    const content =
        '---\nname: example\ndescription: Explain a bounded example task.\n---\n# Example\n\nNew wording.\n';
    const review = await preparePlan(f, content, { kind: 'superskill-skill', path: f.target });
    await approveAndClaim(f, review);
    const applied = await f.service.applyDirect({ workdir: f.root, reviewId: review.reviewId, runId: 'effect-owner' });
    expect(
        applied.actions[0]?.result?.checks.some(
            (check) => check.command === 'superskill' && check.args[0] === 'skill' && check.exitCode === 0,
        ),
    ).toBe(true);
    effectProofs.push({ case: 'native-superskill-skill-owner', receipt: applied });
});
