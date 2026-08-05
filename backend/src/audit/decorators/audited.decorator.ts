import { SetMetadata } from '@nestjs/common';

export const AUDITED_METADATA_KEY = 'knowhub:audited';

export type AuditedMetadata = {
  action: string;
  targetType: string;
  /** Request param name whose value becomes `target_id` (e.g. `userId`). */
  targetIdParam?: string;
};

export const Audited = (metadata: AuditedMetadata) => SetMetadata(AUDITED_METADATA_KEY, metadata);
