import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createTestApp, closeTestApp, TestAppContext, seedNotes } from '../test-utils';
import { NoteSearchService } from '../../../server/src/services/note-search.service';
import { NoteService } from '../../../server/src/services/note.service';
import { NoteIndexService } from '../../../server/src/services/note-index.service';
import { NoteIndexStore } from '../../../server/src/store/note-index.store';
import { createTextNoteDto, createVoiceNoteDto } from '../fixtures/notes';

describe('NoteSearchService', () => {
  let ctx: TestAppContext;
  let searchService: NoteSearchService;

  beforeEach(async () => {
    ctx = await createTestApp();
    searchService = ctx.app.get(NoteSearchService);
  });

  afterEach(async () => {
    await closeTestApp(ctx);
  });

  describe('acceptance 18: keyword search by title/content/tags', () => {
    it('does not widen an explicitly empty note boundary to all notes', async () => {
      await seedNotes(ctx, [createTextNoteDto('范围外笔记', '不应被检索到')]);

      const result = await searchService.search('范围外', {
        searchType: 'keyword',
        noteIds: [],
      });

      expect(result).toEqual({ total: 0, items: [] });
    });

    it('uses the whole query as one FTS phrase by default', async () => {
      const noteIndexStore = ctx.app.get(NoteIndexStore);
      const searchFts = vi.spyOn(noteIndexStore, 'searchFts');
      ctx.mockEmbedding.embedQuery = vi.fn(() => {
        throw new Error('default note search should not run semantic retrieval');
      });

      await searchService.search('新能源 竞争');

      expect(searchFts).toHaveBeenCalledWith('"新能源 竞争"', expect.any(Number));
      expect(ctx.mockEmbedding.embedQuery).not.toHaveBeenCalled();
    });

    it('finds text notes by keyword in title', async () => {
      await seedNotes(ctx, [
        createTextNoteDto('阿里钉钉管理层调整', '阿里巴巴集团宣布钉钉业务负责人调整。'),
        createTextNoteDto('新能源汽车销量', '比亚迪新能源汽车销量创新高。'),
      ]);

      const result = await searchService.search('阿里钉钉', { searchType: 'keyword' });
      expect(result.total).toBeGreaterThan(0);
      expect(result.items.some((item) => item.title.includes('阿里钉钉'))).toBe(true);
    });

    it('finds text notes by keyword in content', async () => {
      await seedNotes(ctx, [
        createTextNoteDto('互联网大厂', '互联网大厂业务负责人更换频繁。'),
        createTextNoteDto(' unrelated', 'nothing relevant'),
      ]);

      const result = await searchService.search('负责人更换', { searchType: 'keyword' });
      expect(result.items.some((item) => item.title.includes('互联网大厂'))).toBe(true);
    });

    it('finds text notes by tag', async () => {
      await seedNotes(ctx, [
        createTextNoteDto(' tagged note', 'content', ['人事变动']),
        createTextNoteDto('plain note', 'content'),
      ]);

      const result = await searchService.search('人事变动', { searchType: 'keyword' });
      expect(result.items.some((item) => item.title === ' tagged note')).toBe(true);
    });
  });

  describe('acceptance 18: voice transcript not searchable', () => {
    it('does not search voice note transcript', async () => {
      await seedNotes(ctx, [
        createTextNoteDto('可见标题', '可见正文'),
      ]);

      ctx.mockLlm.onComplete(() => {
        return JSON.stringify({
          title: '语音笔记标题',
          tags: ['语音'],
          contentMarkdown: 'AI 润色后的正文。',
        });
      });

      const voiceDto = createVoiceNoteDto('这是隐藏的原始转写内容');
      const noteService = ctx.app.get(NoteService);
      const voice = await noteService.create(voiceDto);
      await noteService.polish(voice.id);
      await ctx.app.get(NoteIndexService).waitForIdle();

      const result = await searchService.search('隐藏的原始转写', { searchType: 'keyword' });
      expect(result.items).toHaveLength(0);
    });
  });

  describe('acceptance 19: semantic search when no keyword results', () => {
    it('returns semantic search results for natural language query', async () => {
      await seedNotes(ctx, [
        createTextNoteDto('阿里钉钉管理层重大调整', '阿里巴巴宣布钉钉负责人更换。'),
      ]);
      ctx.mockEmbedding.embedQuery = async () => {
        const [embedding] = await ctx.mockEmbedding.embed(['matching query']);
        return embedding;
      };

      const result = await searchService.search('互联网大厂业务负责人更换', { searchType: 'semantic' });
      expect(result.total).toBeGreaterThan(0);
    });
  });
});
