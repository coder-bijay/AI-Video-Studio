import { Module } from '@nestjs/common';
import { VerificationController } from './verification.controller.js';
import { VerificationGateService } from './verification-gate.service.js';
import { VerificationService } from './verification.service.js';

@Module({
  controllers: [VerificationController],
  providers: [VerificationService, VerificationGateService],
  exports: [VerificationGateService, VerificationService],
})
export class VerificationModule {}
