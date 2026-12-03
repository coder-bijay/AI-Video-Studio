import { Module } from '@nestjs/common';
import { ContentItemsModule } from '../content-items/content-items.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { MotorcyclesController } from './motorcycles.controller.js';
import { MotorcyclesService } from './motorcycles.service.js';

@Module({
  imports: [ProjectsModule, ContentItemsModule],
  controllers: [MotorcyclesController],
  providers: [MotorcyclesService],
})
export class MotorcyclesModule {}
