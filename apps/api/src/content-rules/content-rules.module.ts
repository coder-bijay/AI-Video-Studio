import { Module } from '@nestjs/common';
import { ContentRulesController } from './content-rules.controller.js';
import { ContentRulesService } from './content-rules.service.js';

@Module({
  controllers: [ContentRulesController],
  providers: [ContentRulesService],
  exports: [ContentRulesService],
})
export class ContentRulesModule {}
