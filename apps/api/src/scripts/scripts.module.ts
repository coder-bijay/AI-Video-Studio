import { Module } from '@nestjs/common';
import { ContentItemsModule } from '../content-items/content-items.module.js';
import { ContextModule } from '../context/context.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { VerificationModule } from '../verification/verification.module.js';
import { ScriptsController } from './scripts.controller.js';
import { ScriptsService } from './scripts.service.js';

@Module({
  imports: [ProjectsModule, ContentItemsModule, ContextModule, VerificationModule],
  controllers: [ScriptsController],
  providers: [ScriptsService],
  exports: [ScriptsService],
})
export class ScriptsModule {}
