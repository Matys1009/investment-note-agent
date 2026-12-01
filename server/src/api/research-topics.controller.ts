import { Body, Controller, Delete, Get, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { ResearchTopicService } from '../services/research-topic.service';
import { NoteSearchService } from '../services/note-search.service';
import { toNoteResponseDto } from './dto/note.dto';
import type { SaveResearchTopicDto } from './dto/research-topic.dto';

@Controller('topic-research')
export class ResearchTopicsController {
  constructor(
    @Inject(ResearchTopicService) private readonly researchTopicService: ResearchTopicService,
    @Inject(NoteSearchService) private readonly noteSearchService: NoteSearchService,
  ) {}

  @Get()
  list() {
    return { items: this.researchTopicService.list() };
  }

  @Get('tags')
  listTags() {
    const items = this.researchTopicService.listAvailableTags();
    return { total: items.length, items };
  }

  @Post()
  create(@Body() body: SaveResearchTopicDto) {
    return this.researchTopicService.create(body.name, body.tags);
  }

  @Get(':topicId')
  get(@Param('topicId') topicId: string) {
    return this.researchTopicService.get(topicId);
  }

  @Put(':topicId')
  update(@Param('topicId') topicId: string, @Body() body: SaveResearchTopicDto) {
    return this.researchTopicService.update(topicId, body.name, body.tags);
  }

  @Delete(':topicId')
  delete(@Param('topicId') topicId: string) {
    this.researchTopicService.delete(topicId);
    return { success: true };
  }

  @Get(':topicId/notes')
  async listNotes(
    @Param('topicId') topicId: string,
    @Query('q') query = '',
    @Query('limit') limit = '50',
    @Query('offset') offset = '0',
    @Query('searchType') searchType: 'keyword' | 'semantic' | 'all' = 'keyword',
  ) {
    const notes = this.researchTopicService.listMatchingNotes(topicId);
    const normalizedQuery = query.trim();
    if (normalizedQuery) {
      return this.noteSearchService.search(normalizedQuery, {
        limit: parseInt(limit, 10) || 50,
        offset: parseInt(offset, 10) || 0,
        searchType,
        noteIds: notes.map((note) => note.id),
      });
    }
    const normalizedOffset = Math.max(0, parseInt(offset, 10) || 0);
    const normalizedLimit = Math.max(1, parseInt(limit, 10) || 50);
    return {
      total: notes.length,
      items: notes.slice(normalizedOffset, normalizedOffset + normalizedLimit).map(toNoteResponseDto),
    };
  }
}
