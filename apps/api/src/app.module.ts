import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AssetsController } from './assets/assets.controller';
import { ChannelsController } from './channels/channels.controller';
import { AuthController } from './auth/auth.controller';
import { UsersController } from './auth/users.controller';
import { AuthGuard, CoreModule } from './common/common';
import { ContentController } from './content/content.controller';
import { LibraryController } from './content/library.controller';
import { DashboardController } from './dashboard/dashboard.controller';
import { JobsController } from './jobs/jobs.controller';
import { MetricsController } from './ops/metrics.controller';
import { ProjectsController } from './projects/projects.controller';
import { PlatformAppsController } from './publishing/platform-apps';
import { PublishingController } from './publishing/publishing.controller';
import { ResearchController } from './research/research.controller';
import { ScriptsController } from './scripts/scripts.controller';
import { SettingsController } from './settings/settings.controller';
import { StockController } from './stock/stock.controller';
import { GateService } from './verification/gate.service';
import { ExportController } from './videos/export.controller';
import { VideosController } from './videos/videos.controller';
import { VoicesController } from './voices/voices.controller';

@Module({
  imports: [CoreModule],
  controllers: [
    AuthController, // Phase 1
    UsersController,
    ProjectsController, // Phase 2–3
    SettingsController, // Phase 3
    ContentController, // Phase 4
    LibraryController, // Phase 2 library + re-create
    ResearchController, // Phase 5–6
    ScriptsController, // Phase 7
    AssetsController, // Phase 8
    VoicesController,
    StockController,
    VideosController, // Phase 9–10
    ExportController, // Phase 12 export + hashtags
    PublishingController, // Phase 11–12
    ChannelsController,
    PlatformAppsController,
    JobsController, // Phase 13
    DashboardController,
    MetricsController,
  ],
  providers: [GateService, { provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
