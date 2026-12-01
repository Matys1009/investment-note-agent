import { Module } from '@nestjs/common';
import { AppConfigService } from './app-config.service';
import { SystemConfigService } from './system-config.service';

@Module({
  providers: [AppConfigService, SystemConfigService],
  exports: [AppConfigService, SystemConfigService],
})
export class ConfigModule {}
