import { Module } from '@nestjs/common';
import { ContentItemsModule } from '../content-items/content-items.module.js';
import { MediaModule } from '../media/media.module.js';
import { ResearchModule } from '../research/research.module.js';
import { ScriptsModule } from '../scripts/scripts.module.js';
import { VerificationModule } from '../verification/verification.module.js';
import { VideosModule } from '../videos/videos.module.js';
import { AutopilotController } from './autopilot.controller.js';
import { AutopilotService } from './autopilot.service.js';
import { ProgressController } from './progress.controller.js';
import { ProgressService } from './progress.service.js';

@Module({
  imports: [
    ContentItemsModule,
    ResearchModule,
    VerificationModule,
    ScriptsModule,
    MediaModule,
    VideosModule,
  ],
  controllers: [AutopilotController, ProgressController],
  providers: [AutopilotService, ProgressService],
  exports: [AutopilotService],
})
export class AutopilotModule {}
