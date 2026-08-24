import { z } from 'zod';

export const attemptsSweepJobPayloadSchema = z.object({}).strict();

export type AttemptsSweepJobPayload = z.infer<typeof attemptsSweepJobPayloadSchema>;
