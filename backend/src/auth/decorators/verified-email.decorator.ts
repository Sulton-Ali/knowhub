import { SetMetadata } from '@nestjs/common';

export const VERIFIED_EMAIL_KEY = 'knowhub:verifiedEmail';

/** Requires a verified email in addition to a valid session (`docs/05-API.md`). */
export const VerifiedEmail = () => SetMetadata(VERIFIED_EMAIL_KEY, true);
