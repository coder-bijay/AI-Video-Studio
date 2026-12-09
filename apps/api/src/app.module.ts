import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AuthModule } from './auth/auth.module.js';
import { HttpExceptionFilter } from './common/http-exception.filter.js';
import { RequestIdMiddleware } from './common/request-id.middleware.js';
import { HealthModule } from './health/health.module.js';
import { InfraModule } from './infra/infra.module.js';
import { ContentItemsModule } from './content-items/content-items.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { MotorcyclesModule } from './motorcycles/motorcycles.module.js';
import { ProjectsModule } from './projects/projects.module.js';
import { UsersModule } from './users/users.module.js';
import { AudiencesModule } from './audiences/audiences.module.js';
import { ContentRulesModule } from './content-rules/content-rules.module.js';
import { ContextModule } from './context/context.module.js';
import { ConversationsModule } from './conversations/conversations.module.js';
import { ResearchModule } from './research/research.module.js';
import { AssetsModule } from './assets/assets.module.js';
import { MediaModule } from './media/media.module.js';
import { VideosModule } from './videos/videos.module.js';
import { AutopilotModule } from './autopilot/autopilot.module.js';
import { ApprovalsModule } from './approvals/approvals.module.js';
import { SocialModule } from './social/social.module.js';
import { OperationsModule } from './operations/operations.module.js';
import { PublishingModule } from './publishing/publishing.module.js';
import { ScriptsModule } from './scripts/scripts.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { VerificationModule } from './verification/verification.module.js';

@Module({
  imports: [
    InfraModule,
    AuthModule,
    UsersModule,
    JobsModule,
    ProjectsModule,
    ContentItemsModule,
    MotorcyclesModule,
    SettingsModule,
    ContentRulesModule,
    AudiencesModule,
    ContextModule,
    ConversationsModule,
    ResearchModule,
    VerificationModule,
    ScriptsModule,
    AssetsModule,
    MediaModule,
    VideosModule,
    AutopilotModule,
    ApprovalsModule,
    SocialModule,
    PublishingModule,
    OperationsModule,
    HealthModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: HttpExceptionFilter }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestIdMiddleware).forRoutes('*path');
  }
}
