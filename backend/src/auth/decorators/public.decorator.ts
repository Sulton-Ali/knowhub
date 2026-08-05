import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'knowhub:isPublic';

/** Anonymous access allowed (`docs/05-API.md` § Authorization). */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
