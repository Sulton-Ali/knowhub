import { Module } from '@nestjs/common';

import { AppConfigModule } from './config/app-config.module';
import { AuthModule } from './auth/auth.module';
import { DbModule } from './db/db.module';
import { HealthModule } from './health/health.module';
import { HttpModule } from './http/http.module';
import { RateLimitModule } from './rate-limit/rate-limit.module';

@Module({
  imports: [AppConfigModule, DbModule, HealthModule, HttpModule, RateLimitModule, AuthModule],
})
export class AppModule {}
