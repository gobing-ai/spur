import type { CatalogFile, DecisionReliabilityResponse, DecisionsResponse } from '@gobing-ai/spur-contracts';
import type { DecisionCriteria, DecisionDefinition } from '@gobing-ai/ts-ai-decision';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { type DecisionResolveOptions, resolveDecisionCatalogs } from '../decision/decision-catalog-resolver';
import type { DecisionReliabilityReport } from '../decision/decision-reliability';

function renderDesc(desc: unknown): string | null {
    if (desc === null || desc === undefined) return null;
    if (typeof desc === 'string') return desc;
    return JSON.stringify(desc);
}

function catalogAnswers(definition: DecisionDefinition): CatalogFile['decisions'][number]['answers'] {
    const fallback = String(definition.fallback);
    switch (definition.type) {
        case 'choice': {
            const labels = (definition.criteria as Extract<DecisionCriteria, { kind: 'choice' }>).labels;
            return Object.entries(labels).map(([value, criteria]) => ({
                value,
                criteria: renderDesc(criteria),
                fallback: fallback === value,
            }));
        }
        case 'score': {
            const levels = (definition.criteria as Extract<DecisionCriteria, { kind: 'score' }>).levels;
            return levels.map((criteria, index) => ({
                value: String(index),
                criteria: renderDesc(criteria),
                fallback: fallback === String(index),
            }));
        }
        default: {
            const outcomes = (definition.criteria as Extract<DecisionCriteria, { kind: 'noul' }>).outcomes;
            return [
                { value: 'true', criteria: renderDesc(outcomes?.true), fallback: fallback === 'true' },
                { value: 'false', criteria: renderDesc(outcomes?.false), fallback: fallback === 'false' },
            ];
        }
    }
}

function toCatalogDecision(
    definition: DecisionDefinition,
    defaultsMinConfidence: number | undefined,
): CatalogFile['decisions'][number] {
    return {
        id: definition.id,
        type: definition.type,
        question: definition.description ?? definition.id,
        answers: catalogAnswers(definition),
        parameters: definition.parameters as Record<string, unknown>,
        makerInstructions: renderDesc(definition.instructions),
        minConfidence: definition.minConfidence ?? defaultsMinConfidence ?? null,
    };
}

/**
 * Map the resolved decision catalog (layer precedence already applied by the resolver) into the
 * read-only Board DTO. Each winning file carries its raw YAML so the Board shows the same source
 * the CLI reads; load errors and duplicate ids are reported, never thrown.
 */
export async function collectDecisionCatalog(opts: DecisionResolveOptions): Promise<DecisionsResponse> {
    const resolution = await resolveDecisionCatalogs(opts);
    const fs = createNodeFileSystem(opts.cwd);
    const files: CatalogFile[] = [];
    for (const loaded of resolution.files) {
        let rawYaml = '';
        try {
            const text = fs.readFile(loaded.path);
            rawYaml = typeof text === 'string' ? text : '';
        } catch {
            rawYaml = '';
        }
        files.push({
            file: loaded.basename,
            path: loaded.path,
            layer: loaded.layer,
            defaults: loaded.catalog.defaults as Record<string, unknown>,
            rawYaml,
            decisions: Object.values(loaded.catalog.decisions).map((definition) =>
                toCatalogDecision(definition, loaded.catalog.defaults.minConfidence),
            ),
        });
    }
    return {
        files,
        loadErrors: resolution.loadErrors.map((error) => ({
            layer: error.layer,
            path: error.path,
            message: error.message,
        })),
        duplicateIds: resolution.duplicateIds.map((duplicate) => ({
            id: duplicate.id,
            sources: [...duplicate.sources],
        })),
    };
}

/**
 * Reduce the reliability report filtered to one decision into the Settings KPI summary.
 * `{ samples: 0 }` when the ledger holds no rows for the decision (or the id is unknown).
 */
export function reduceDecisionReliability(
    report: DecisionReliabilityReport,
    decisionId: string,
): DecisionReliabilityResponse {
    const groups = report.groups.filter((group) => group.decisionId === decisionId && group.samples > 0);
    const samples = groups.reduce((sum, group) => sum + group.samples, 0);
    if (samples === 0) return { samples: 0 };
    const accepted = groups.reduce((sum, group) => sum + group.accepted, 0);
    const fallbacks = groups.reduce(
        (sum, group) => sum + Object.values(group.fallbacks).reduce((inner, count) => inner + count, 0),
        0,
    );
    let primary = groups[0];
    for (const group of groups) {
        if (primary === undefined || group.samples > primary.samples) primary = group;
    }
    return {
        samples,
        acceptedRate: accepted / samples,
        fallbackRate: fallbacks / samples,
        p50Ms: primary?.p50DurationMs ?? null,
    };
}
