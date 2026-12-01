import { Body, Controller, Get, Inject, Put } from '@nestjs/common';
import { SystemConfigService } from '../config/system-config.service';

@Controller('system-config')
export class SystemConfigController {
  constructor(
    @Inject(SystemConfigService)
    private readonly systemConfig: SystemConfigService,
  ) {}

  @Get()
  getConfig() {
    return this.systemConfig.getConfig();
  }

  @Put()
  updateConfig(@Body() body: unknown) {
    return this.systemConfig.updateConfig(body);
  }
}
