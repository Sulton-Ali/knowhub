import { Controller, Get } from '@nestjs/common';

import { Auth } from '../auth/decorators/auth.decorator';
import { VerifiedEmail } from '../auth/decorators/verified-email.decorator';

@Controller('users/me')
export class UsersAccountController {
  /** Minimal gate for integration tests and future verified-only actions. */
  @Auth()
  @VerifiedEmail()
  @Get('verified-probe')
  verifiedProbe() {
    return { ok: true };
  }
}
