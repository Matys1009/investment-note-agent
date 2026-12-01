import { Body, Controller, Delete, Get, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { MemoryService } from '../services/memory.service';
import {
  ApplyMemoryItemMutationsDto,
  CreateMemoryItemDto,
  MemoryExpectedVersionDto,
  SetUserProfileEnabledDto,
  toMemoryOperationsResponseDto,
  toUserProfileResponseDto,
  UpdateMemoryItemDto,
} from './dto/user-profile.dto';

@Controller('user-profile')
export class UserProfileController {
  constructor(
    @Inject(MemoryService)
    private readonly memoryService: MemoryService,
  ) {}

  @Get()
  getProfile() {
    return toUserProfileResponseDto(this.memoryService.getProfile());
  }

  @Get('operations')
  getOperations(@Query('limit') limitInput?: string, @Query('offset') offsetInput?: string) {
    const limit = normalizeInteger(limitInput, 20, 1, 50);
    const offset = normalizeInteger(offsetInput, 0, 0, 100_000);
    return toMemoryOperationsResponseDto(this.memoryService.getOperations({ limit, offset }));
  }

  @Post('items')
  async createItem(@Body() body: CreateMemoryItemDto) {
    return toUserProfileResponseDto(await this.memoryService.createItem(body));
  }

  @Post('mutations')
  async applyItemMutations(@Body() body: ApplyMemoryItemMutationsDto) {
    return toUserProfileResponseDto(await this.memoryService.applyItemMutations(body));
  }

  @Put('items/:memoryId')
  async updateItem(@Param('memoryId') memoryId: string, @Body() body: UpdateMemoryItemDto) {
    return toUserProfileResponseDto(await this.memoryService.updateItem(memoryId, body));
  }

  @Delete('items/:memoryId')
  async deleteItem(
    @Param('memoryId') memoryId: string,
    @Body() body: MemoryExpectedVersionDto = {},
  ) {
    return toUserProfileResponseDto(
      await this.memoryService.deleteItem(memoryId, body?.expectedVersion),
    );
  }

  @Delete('items')
  async clearItems(@Body() body: MemoryExpectedVersionDto = {}) {
    return toUserProfileResponseDto(await this.memoryService.clearItems(body?.expectedVersion));
  }

  @Put('enabled')
  async setEnabled(@Body() body: SetUserProfileEnabledDto) {
    return toUserProfileResponseDto(
      await this.memoryService.setEnabled(body.enabled, body.expectedVersion),
    );
  }
}

function normalizeInteger(
  input: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  if (input === undefined || input.trim() === '') return fallback;
  const value = Number(input);
  if (!Number.isInteger(value)) return fallback;
  return Math.min(maximum, Math.max(minimum, value));
}
