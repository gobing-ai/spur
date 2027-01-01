import { z } from 'zod';
import { featureSummarySchema } from './feature';
import { apiSuccessSchema } from './shared';

/** Only identifiers, display names and lifecycle state may leave the feature list. */
export const featureReaderResponseSchema = apiSuccessSchema(
    z.array(featureSummarySchema.pick({ id: true, name: true, status: true }).strict()).max(500),
);
/** Aggregate run status never includes a caller, agent or run identifier. */
export const agentReaderResponseSchema = apiSuccessSchema(
    z.strictObject({ running: z.int().nonnegative(), exited: z.int().nonnegative(), errored: z.int().nonnegative() }),
);
