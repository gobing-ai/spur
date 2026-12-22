import { describe, expect, test } from 'bun:test';
import {
    checkInvestigationResume,
    INVESTIGATION_RESUME_SCHEMA_ID,
    type InvestigationResume,
    InvestigationResumeSchema,
    parseInvestigationResumeMarkdown,
} from '../../src/workflow/investigation-resume';

const RESUME: InvestigationResume = {
    schema: INVESTIGATION_RESUME_SCHEMA_ID,
    id: 'conflict-audit:docs',
    kind: 'conflict-audit',
    scope: {
        selector: '--scope docs --pillar authority',
        digest: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        items: ['docs/00_ADR.md', 'docs/99_PROJECT_CONSTITUTION.md'],
    },
    sourceRevision: '34302503e30c7de75e8d2c6ab437f0e04683399b',
    evidence: [
        {
            path: '.spur/run/conflict-report.json',
            digest: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
            status: 'verified',
        },
        {
            path: '.spur/run/conflict-open-question.md',
            status: 'unverified',
        },
    ],
    openQuestions: ['Which authority owns the remaining claim?'],
    nextActions: ['Resolve the authority question before remediation.'],
};

describe('investigation resume contract', () => {
    test('parses the bounded Markdown payload used when no typed handoff twin exists', () => {
        const markdown = `# Resume job\n\n## Investigation Resume\n\n\`\`\`json\n${JSON.stringify(RESUME)}\n\`\`\`\n`;
        expect(parseInvestigationResumeMarkdown(markdown)).toEqual(RESUME);
        expect(() => parseInvestigationResumeMarkdown('## Investigation Resume\n\nnot json')).toThrow(
            /investigation resume payload/i,
        );
    });

    test('requires frozen scope, source revision, evidence identity, and next actions', () => {
        expect(InvestigationResumeSchema.parse(RESUME)).toEqual(RESUME);
        expect(() => InvestigationResumeSchema.parse({ ...RESUME, sourceRevision: '' })).toThrow(/sourceRevision/);
        expect(() =>
            InvestigationResumeSchema.parse({ ...RESUME, evidence: [{ path: '', status: 'verified' }] }),
        ).toThrow(/evidence[\s\S]*path/);
    });

    test('rejects scope or source drift before resume', () => {
        expect(
            checkInvestigationResume(RESUME, {
                sourceRevision: 'deadbeef',
                scopeDigest: RESUME.scope.digest,
                artifactExists: () => true,
            }),
        ).toEqual({ stale: true, reason: 'source-revision-drift: checkpoint@34302503e30c != current' });
        expect(
            checkInvestigationResume(RESUME, {
                sourceRevision: RESUME.sourceRevision,
                scopeDigest: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
                artifactExists: () => true,
            }),
        ).toEqual({
            stale: true,
            reason: 'scope-drift: checkpoint@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa != current',
        });
    });

    test('reports missing artifacts and preserves incomplete evidence as unverified', () => {
        expect(
            checkInvestigationResume(RESUME, {
                sourceRevision: RESUME.sourceRevision,
                scopeDigest: RESUME.scope.digest,
                artifactExists: (path) => path === '.spur/run/conflict-report.json',
                artifactDigest: (path) =>
                    path === '.spur/run/conflict-report.json'
                        ? 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
                        : undefined,
            }),
        ).toEqual({
            stale: true,
            reason: 'missing-artifact: .spur/run/conflict-open-question.md',
            unverified: ['.spur/run/conflict-open-question.md'],
        });

        expect(
            checkInvestigationResume(RESUME, {
                sourceRevision: RESUME.sourceRevision,
                scopeDigest: RESUME.scope.digest,
                artifactExists: () => true,
                artifactDigest: (path) =>
                    path === '.spur/run/conflict-report.json'
                        ? 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
                        : undefined,
            }),
        ).toEqual({ stale: false, unverified: ['.spur/run/conflict-open-question.md'] });

        expect(
            checkInvestigationResume(RESUME, {
                sourceRevision: RESUME.sourceRevision,
                scopeDigest: RESUME.scope.digest,
                artifactExists: () => true,
            }),
        ).toEqual({
            stale: true,
            reason: 'artifact-drift: .spur/run/conflict-report.json (digest unavailable)',
            unverified: ['.spur/run/conflict-open-question.md', '.spur/run/conflict-report.json'],
        });
    });
});
