import { Module } from '@nestjs/common';

import { AppConfigModule } from './config/app-config.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { DbModule } from './db/db.module';
import { HealthModule } from './health/health.module';
import { HttpModule } from './http/http.module';
import { RateLimitModule } from './rate-limit/rate-limit.module';
import { UsersModule } from './users/users.module';
import { ContentModule } from './content/content.module';
import { LibraryModule } from './library/library.module';
import { MediaModule } from './media/media.module';
import { NotificationsModule } from './notifications/notifications.module';
import { NotificationsInboxModule } from './notifications/notifications-inbox.module';
import { TaxonomyModule } from './taxonomy/taxonomy.module';
import { SearchModule } from './search/search.module';
import { AssessmentModule } from './assessment/assessment.module';
import { AttemptsModule } from './attempts/attempts.module';
import { ScoringModule } from './scoring/scoring.module';
import { CertificatesModule } from './certificates/certificates.module';
import { BadgesModule } from './badges/badges.module';
import { ReportsModule } from './reports/reports.module';
import { AdminModule } from './admin/admin.module';
import { TeacherApplicationsModule } from './teacher-applications/teacher-applications.module';
import { ModerationModule } from './moderation/moderation.module';
import { PathsModule } from './paths/paths.module';

@Module({
  imports: [
    AppConfigModule,
    DbModule,
    HealthModule,
    HttpModule,
    AuthModule,
    AuditModule,
    UsersModule,
    RateLimitModule,
    NotificationsModule,
    NotificationsInboxModule,
    MediaModule,
    ContentModule,
    TaxonomyModule,
    LibraryModule,
    SearchModule,
    AssessmentModule,
    AttemptsModule,
    ScoringModule,
    CertificatesModule,
    BadgesModule,
    ReportsModule,
    AdminModule,
    TeacherApplicationsModule,
    ModerationModule,
    PathsModule,
  ],
})
export class AppModule {}
