import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module.js';
import { VideosController } from './videos.controller.js';
import { ShortsService } from './shorts.service.js';
import { VideosService } from './videos.service.js';

@Module({
  imports: [MediaModule],
  controllers: [VideosController],
  providers: [VideosService, ShortsService],
  exports: [VideosService],
})
export class VideosModule {}
