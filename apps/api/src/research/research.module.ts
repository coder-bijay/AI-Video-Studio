import { Module } from '@nestjs/common';
import { ContentItemsModule } from '../content-items/content-items.module.js';
import { ContextModule } from '../context/context.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { ResearchController } from './research.controller.js';
import { ResearchService } from './research.service.js';

@Module({
  imports: [ProjectsModule, ContentItemsModule, ContextModule],
  controllers: [ResearchController],
  providers: [ResearchService],
  exports: [ResearchService],
})
export class ResearchModule {}
