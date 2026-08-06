import { z } from 'zod';

export const libraryLinkcheckJobPayloadSchema = z.object({}).strict();

export type LibraryLinkcheckJobPayload = z.infer<typeof libraryLinkcheckJobPayloadSchema>;
