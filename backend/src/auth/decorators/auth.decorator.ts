import { SetMetadata } from '@nestjs/common';

export const AUTH_ROLES_KEY = 'knowhub:authRoles';

/** Role requirements beyond a valid session (`docs/05-API.md` § Authorization). */
export type AuthRoleRequirement = 'teacher' | 'moderator' | 'super_admin';

/**
 * Requires a valid session. With roles, enforces `@Auth('teacher'|'moderator'|'super_admin')`.
 * Routes without `@Public()` require a session by default even when `@Auth()` is omitted.
 */
export const Auth = (...roles: AuthRoleRequirement[]) => SetMetadata(AUTH_ROLES_KEY, roles);
