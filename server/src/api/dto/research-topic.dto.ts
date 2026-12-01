import type { NoteResponseDto } from './note.dto';
import type { ResearchTopicRecord } from '../../store/research-topic.store';

export interface SaveResearchTopicDto {
  name: string;
  tags: string[];
}

export interface ResearchTopicResponseDto {
  id: string;
  name: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ResearchTopicListResponseDto {
  items: ResearchTopicResponseDto[];
}

export interface ResearchTopicTagDto {
  id: string;
  name: string;
  noteCount: number;
}

export interface ResearchTopicNotesResponseDto {
  total: number;
  items: NoteResponseDto[];
}

export function parseResearchTopicTags(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

export function toResearchTopicResponseDto(record: ResearchTopicRecord): ResearchTopicResponseDto {
  return {
    id: record.id,
    name: record.name,
    tags: parseResearchTopicTags(record.tags_json),
    createdAt: record.created_at,
    updatedAt: record.updated_at,
  };
}
