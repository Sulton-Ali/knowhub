import { RequestMethod } from '@nestjs/common';

/** Routes served outside the Nest `v1` global prefix (see `docs/05-API.md`). */
export const routesOutsideV1Prefix = [{ path: 'auth/*path', method: RequestMethod.ALL }] as const;
