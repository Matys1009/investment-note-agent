import { Body, Controller, Delete, Get, Inject, Param, Post, Query } from '@nestjs/common';
import { DatasetVersionService } from '../services/dataset-version.service';
import type { CreateDatasetVersionDto } from './dto/dataset-version.dto';

@Controller('dataset-versions')
export class DatasetVersionsController {
  constructor(
    @Inject(DatasetVersionService)
    private readonly datasetVersions: DatasetVersionService,
  ) {}

  @Post()
  create(@Body() body: CreateDatasetVersionDto) {
    return this.datasetVersions.create(body ?? ({ name: '' } as CreateDatasetVersionDto));
  }

  @Get()
  list(@Query('limit') limit = '100') {
    return { items: this.datasetVersions.list(parseInt(limit, 10) || 100) };
  }

  @Get('current')
  current() {
    return this.datasetVersions.current();
  }

  @Get('switches')
  listSwitches(@Query('limit') limit = '50') {
    return { items: this.datasetVersions.listSwitches(parseInt(limit, 10) || 50) };
  }

  @Get('switches/:switchId')
  getSwitch(@Param('switchId') switchId: string) {
    return this.datasetVersions.getSwitch(switchId);
  }

  @Post(':id/switch')
  switchVersion(@Param('id') id: string) {
    return this.datasetVersions.switchTo(id);
  }

  @Delete(':id')
  deleteVersion(@Param('id') id: string) {
    return this.datasetVersions.delete(id);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.datasetVersions.get(id);
  }
}
