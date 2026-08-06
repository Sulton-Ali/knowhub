import { ErrorCode } from '@knowhub/contracts';

import { decodeCursor, encodeCursor } from '../http/cursor-pagination';
import { throwSearchDomainError } from './search-domain.error';

export function decodeSearchOffsetCursor(cursor: string | undefined): number {
  if (cursor === undefined || cursor.trim().length === 0) {
    return 0;
  }

  const payload = decodeCursor(cursor);
  const offsetRaw = payload['o'];
  if (typeof offsetRaw !== 'number' || !Number.isInteger(offsetRaw) || offsetRaw < 0) {
    throwSearchDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
    });
  }
  return offsetRaw;
}

export function encodeSearchOffsetCursor(offset: number): string {
  return encodeCursor({ o: offset });
}
