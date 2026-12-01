import { SkillRecord } from "../../store/skill.store";

export interface CreateSkillDto {
  name: string;
  description: string;
  prompt: string;
}

export interface UpdateSkillDto {
  name?: string;
  description?: string;
  prompt?: string;
}

export interface SkillResponseDto {
  id: string;
  name: string;
  description: string;
  prompt: string;
  createdAt: string;
}

export interface SkillListResponseDto {
  total: number;
  items: SkillResponseDto[];
}

export function toSkillResponseDto(record: SkillRecord): SkillResponseDto {
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    prompt: record.prompt,
    createdAt: record.created_at,
  };
}
