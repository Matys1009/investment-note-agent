import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
} from "@nestjs/common";
import { SkillService } from "../services/skill.service";
import { SkillStore, SkillRecord } from "../store/skill.store";
import {
  CreateSkillDto,
  SkillListResponseDto,
  SkillResponseDto,
  toSkillResponseDto,
  UpdateSkillDto,
} from "./dto/skill.dto";

@Controller("skills")
export class SkillsController {
  constructor(
    @Inject(SkillStore)
    private readonly skillStore: SkillStore,
    @Inject(SkillService)
    private readonly skillService: SkillService,
  ) {}

  @Get()
  getSkills(): SkillListResponseDto {
    const records = this.skillService.list();
    return {
      total: records.length,
      items: records.map((r: SkillRecord) => toSkillResponseDto(r)),
    };
  }

  @Get(":id")
  getSkill(@Param("id") id: string): SkillResponseDto {
    const record = this.skillService.getById(id);
    if (!record) {
      throw new NotFoundException(`Skill not found: ${id}`);
    }
    return toSkillResponseDto(record);
  }

  @Post()
  createSkill(@Body() body: CreateSkillDto): SkillResponseDto {
    const record = this.skillService.create(body);
    return toSkillResponseDto(record);
  }

  @Put(":id")
  updateSkill(
    @Param("id") id: string,
    @Body() body: UpdateSkillDto,
  ): SkillResponseDto {
    const record = this.skillService.update(id, body);
    if (!record) {
      throw new NotFoundException(`Skill not found: ${id}`);
    }
    return toSkillResponseDto(record);
  }

  @Delete(":id")
  deleteSkill(@Param("id") id: string): { success: boolean } {
    const deleted = this.skillService.delete(id);
    return { success: deleted };
  }
}
