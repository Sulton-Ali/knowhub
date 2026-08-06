import { z } from 'zod';

/** Empty payload — job recomputes all tags from published content membership. */
export const taxonomyTagCountRebuildJobPayloadSchema = z.object({});

export type TaxonomyTagCountRebuildJobPayload = z.infer<
  typeof taxonomyTagCountRebuildJobPayloadSchema
>;
