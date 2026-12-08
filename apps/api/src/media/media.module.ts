import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module.js';
import { VerificationModule } from '../verification/verification.module.js';
import { MediaController } from './media.controller.js';
import { MediaService } from './media.service.js';

@Module({
  imports: [AssetsModule, VerificationModule],
  controllers: [MediaController],
  providers: [MediaService],
  exports: [MediaService],
})
export class MediaModule {}
