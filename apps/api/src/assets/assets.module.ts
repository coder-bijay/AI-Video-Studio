import { Module } from '@nestjs/common';
import { ContentItemsModule } from '../content-items/content-items.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { AssetsController } from './assets.controller.js';
import { AssetsService } from './assets.service.js';

@Module({
  imports: [ProjectsModule, ContentItemsModule],
  controllers: [AssetsController],
  providers: [AssetsService],
  exports: [AssetsService],
})
export class AssetsModule {}
