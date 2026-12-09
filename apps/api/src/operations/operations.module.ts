import { Module } from '@nestjs/common';
import { OperationsController } from './operations.controller.js';
import { OperationsService } from './operations.service.js';
import { RetentionService } from './retention.service.js';

@Module({
  controllers: [OperationsController],
  providers: [OperationsService, RetentionService],
  exports: [RetentionService],
})
export class OperationsModule {}
