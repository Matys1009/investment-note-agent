import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { NoteStore, type NoteRecord } from '../store/note.store';
import { ResearchTopicStore } from '../store/research-topic.store';
import { safeParseTags } from '../api/dto/note.dto';
import {
  parseResearchTopicTags,
  type ResearchTopicTagDto,
  toResearchTopicResponseDto,
} from '../api/dto/research-topic.dto';

const MAX_TOPICS = 20;
const MAX_TOPIC_TAGS = 5;

@Injectable()
export class ResearchTopicService {
  constructor(
    @Inject(ResearchTopicStore) private readonly topicStore: ResearchTopicStore,
    @Inject(NoteStore) private readonly noteStore: NoteStore,
  ) {}

  list() {
    return this.topicStore.list().map(toResearchTopicResponseDto);
  }

  get(topicId: string) {
    const topic = this.topicStore.getById(topicId);
    if (!topic) throw new NotFoundException(`Research topic not found: ${topicId}`);
    return toResearchTopicResponseDto(topic);
  }

  create(name: string, tags: string[]) {
    if (this.topicStore.count() >= MAX_TOPICS) {
      throw new BadRequestException(`最多只能创建 ${MAX_TOPICS} 个专题`);
    }
    const input = this.validate(name, tags);
    return toResearchTopicResponseDto(this.topicStore.create(input.name, input.tags));
  }

  update(topicId: string, name: string, tags: string[]) {
    this.get(topicId);
    const input = this.validate(name, tags);
    const updated = this.topicStore.update(topicId, input.name, input.tags);
    if (!updated) throw new NotFoundException(`Research topic not found: ${topicId}`);
    return toResearchTopicResponseDto(updated);
  }

  delete(topicId: string): void {
    if (!this.topicStore.delete(topicId)) {
      throw new NotFoundException(`Research topic not found: ${topicId}`);
    }
  }

  listAvailableTags(): ResearchTopicTagDto[] {
    const counts = new Map<string, number>();
    for (const note of this.noteStore.listActive({ limit: 100_000, offset: 0 })) {
      for (const tag of new Set(safeParseTags(note.tags).map((item) => item.trim()).filter(Boolean))) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0], 'zh-CN'))
      .map(([name, noteCount]) => ({ id: this.tagId(name), name, noteCount }));
  }

  listMatchingNotes(topicId: string): NoteRecord[] {
    const topic = this.topicStore.getById(topicId);
    if (!topic) throw new NotFoundException(`Research topic not found: ${topicId}`);
    const tags = new Set(parseResearchTopicTags(topic.tags_json));
    if (tags.size === 0) return [];
    return this.noteStore.listActive({ limit: 100_000, offset: 0 }).filter((note) => (
      safeParseTags(note.tags).some((tag) => tags.has(tag))
    ));
  }

  private validate(name: string, tags: string[]): { name: string; tags: string[] } {
    const normalizedName = name?.trim() ?? '';
    if (normalizedName.length < 1 || normalizedName.length > 30) {
      throw new BadRequestException('专题名称需为 1～30 个字符');
    }
    const normalizedTags = Array.from(new Set((tags ?? []).map((tag) => tag.trim()).filter(Boolean)));
    if (normalizedTags.length < 1 || normalizedTags.length > MAX_TOPIC_TAGS) {
      throw new BadRequestException(`专题需选择 1～${MAX_TOPIC_TAGS} 个标签`);
    }
    const available = new Set(this.listAvailableTags().map((tag) => tag.name));
    const invalid = normalizedTags.filter((tag) => !available.has(tag));
    if (invalid.length > 0) {
      throw new BadRequestException(`标签不存在或已失效：${invalid.join('、')}`);
    }
    return { name: normalizedName, tags: normalizedTags };
  }

  private tagId(name: string): string {
    return createHash('sha1').update(name).digest('hex').slice(0, 16);
  }
}
