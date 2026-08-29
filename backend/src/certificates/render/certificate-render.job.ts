import { z } from 'zod';

export const certificateRenderJobPayloadSchema = z.object({
  certificateId: z.uuid(),
});

export type CertificateRenderJobPayload = z.infer<typeof certificateRenderJobPayloadSchema>;

export const certificateRenderSweepJobPayloadSchema = z.object({});

export type CertificateRenderSweepJobPayload = z.infer<
  typeof certificateRenderSweepJobPayloadSchema
>;
