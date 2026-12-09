import { Module } from '@nestjs/common';
import { AudiencesModule } from '../audiences/audiences.module.js';
import { ContentRulesModule } from '../content-rules/content-rules.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { ProjectRulesController } from './project-rules.controller.js';
import { ProjectRulesService } from './project-rules.service.js';

@Module({
  imports: [ProjectsModule, ContentRulesModule, AudiencesModule, SettingsModule],
  controllers: [ProjectRulesController],
  providers: [ProjectRulesService],
  exports: [ProjectRulesService],
})
export class ContextModule {}
