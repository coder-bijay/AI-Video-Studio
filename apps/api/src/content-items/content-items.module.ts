import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module.js';
import { ContentItemsController } from './content-items.controller.js';
import { ContentItemsService } from './content-items.service.js';

@Module({
  imports: [ProjectsModule],
  controllers: [ContentItemsController],
  providers: [ContentItemsService],
  exports: [ContentItemsService],
})
export class ContentItemsModule {}
