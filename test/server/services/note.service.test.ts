import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createTestApp, closeTestApp, TestAppContext } from '../test-utils';
import { NoteService } from '../../../server/src/services/note.service';
import { NoteStore } from '../../../server/src/store/note.store';
import { NoteVersionStore } from '../../../server/src/store/note-version.store';
import { NoteIndexService } from '../../../server/src/services/note-index.service';
import { sampleTextNote, createTextNoteDto, createVoiceNoteDto } from '../fixtures/notes';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { DatasetVersionService } from '../../../server/src/services/dataset-version.service';

describe('NoteService', () => {
  let ctx: TestAppContext;
  let noteService: NoteService;
  let noteStore: NoteStore;

  beforeEach(async () => {
    ctx = await createTestApp();
    noteService = ctx.app.get(NoteService);
    noteStore = ctx.app.get(NoteStore);
  });

  afterEach(async () => {
    await closeTestApp(ctx);
  });

  describe('acceptance 3: text note CRUD', () => {
    it('creates a text note and indexes it for search', async () => {
      const note = await noteService.create(sampleTextNote);
      expect(note.id).toBeDefined();
      expect(note.title).toBe('阿里钉钉管理层调整');
      expect(note.status).toBe('active');

      const found = noteStore.getById(note.id);
      expect(found).toBeDefined();
      expect(found?.status).toBe('active');
    });

    it('updates a text note and syncs index', async () => {
      const note = await noteService.create(sampleTextNote);
      const updated = await noteService.update(note.id, {
        title: '新标题',
        contentMarkdown: '新的正文内容。',
      });
      expect(updated.title).toBe('新标题');
      expect(updated.content_markdown).toBe('新的正文内容。');
    });

    it('does not create an update event when the persisted note is unchanged', async () => {
      const note = await noteService.create(sampleTextNote);
      const noteIndexService = ctx.app.get(NoteIndexService);
      await noteIndexService.waitForIdle();
      const enqueueSpy = vi.spyOn(noteIndexService, 'enqueueNoteIndex');
      const metadataSpy = vi.spyOn(noteIndexService, 'updateNoteIndexMetadata');

      const unchanged = await noteService.update(note.id, {
        contentMarkdown: note.content_markdown,
      });

      expect(unchanged).toEqual(note);
      expect(noteStore.getById(note.id)?.updated_at).toBe(note.updated_at);
      expect(ctx.app.get(NoteVersionStore).listByNoteId(note.id).map((version) => (
        version.operation
      ))).toEqual(['create']);
      expect(enqueueSpy).not.toHaveBeenCalled();
      expect(metadataSpy).not.toHaveBeenCalled();
    });

    it('deletes a note, scrubs version payloads, removes its index, and deletes local audio', async () => {
      const audioDir = join(ctx.tempDir, 'audio');
      const audioFile = join(audioDir, 'delete-me.wav');
      mkdirSync(audioDir, { recursive: true });
      writeFileSync(audioFile, Buffer.from('voice-data'));
      const note = await noteService.create({
        ...sampleTextNote,
        noteType: 'voice',
        title: '敏感标题',
        tags: ['敏感标签'],
        contentMarkdown: '敏感正文',
        audioPath: '/audio/delete-me.wav',
        audioLength: 42,
        transcript: '敏感转写',
      });
      await noteService.update(note.id, { contentMarkdown: '更新后的敏感正文' });
      const datasetVersionService = ctx.app.get(DatasetVersionService);
      const datasetVersion = await datasetVersionService.create({ name: '删除清理快照' });

      await noteService.delete(note.id);

      expect(() => noteService.getById(note.id)).toThrow();
      expect(existsSync(audioFile)).toBe(false);
      const snapshot = new Database(join(
        ctx.tempDir,
        'dataset-versions',
        datasetVersion.id,
        'snapshot.db',
      ), { readonly: true });
      expect(snapshot.prepare('SELECT COUNT(*) AS count FROM notes WHERE id = ?')
        .get(note.id)).toEqual({ count: 0 });
      expect(snapshot.prepare(`
        SELECT COUNT(*) AS count FROM note_versions
        WHERE note_id = ?
          AND title = '敏感标题'
          AND tags = '[]'
          AND content_markdown = ''
          AND audio_path IS NULL
          AND transcript IS NULL
      `).get(note.id)).toEqual({ count: 3 });
      expect(snapshot.prepare('SELECT COUNT(*) AS count FROM note_chunks WHERE note_id = ?')
        .get(note.id)).toEqual({ count: 0 });
      snapshot.close();
      expect(datasetVersionService.get(datasetVersion.id).noteCount).toBe(0);
      await noteService.create({ ...sampleTextNote, title: '切换前临时笔记' });
      await datasetVersionService.switchTo(datasetVersion.id);
      expect(noteStore.getById(note.id)).toBeUndefined();
      expect(ctx.app.get(NoteVersionStore).listByNoteId(note.id)).toHaveLength(3);
      expect(ctx.app.get(NoteVersionStore).listByNoteId(note.id)).toEqual([
        expect.objectContaining({
          operation: 'create',
          lifecycle_status: 'expired',
          title: '敏感标题',
          tags: '[]',
          content_markdown: '',
          audio_path: null,
          audio_length: null,
          transcript: null,
          published_at: null,
          source_name: null,
        }),
        expect.objectContaining({
          operation: 'update',
          lifecycle_status: 'expired',
          title: '敏感标题',
          tags: '[]',
          content_markdown: '',
          audio_path: null,
          transcript: null,
        }),
        expect.objectContaining({
          operation: 'delete',
          lifecycle_status: 'deleted',
          title: '敏感标题',
          tags: '[]',
          content_markdown: '',
          audio_path: null,
          transcript: null,
        }),
      ]);
    });
  });

  describe('assistant answer note creation', () => {
    it('extracts metadata and removes citation labels from the saved answer body', async () => {
      const answer = '## 新能源汽车\n\n销量同比增长 **20%**。[1]\n风险仍需观察 [1-1]。历史讨论也提到这一点。[C1][C2]\n';
      const savedAnswer = '## 新能源汽车\n\n销量同比增长 **20%**。\n风险仍需观察。历史讨论也提到这一点。\n';
      ctx.mockLlm.onComplete((request, options) => {
        expect(options.purpose).toBe('assistant-answer-note-metadata');
        expect(request.system).toEqual([
          expect.objectContaining({
            type: 'text',
            text: expect.stringContaining('只需要根据回答内容提取笔记标题和标签'),
          }),
        ]);
        expect(request.messages).toEqual([{
          role: 'user',
          content: [{
            type: 'text',
            text: `<assistant_answer>\n这是系统将原样保存为投资笔记正文的助手回答：\n${savedAnswer}\n</assistant_answer>`,
          }],
        }]);
        return JSON.stringify({
          title: '新能源汽车销量增长',
          tags: ['新能源汽车', '销量'],
          content_markdown: '这个字段必须被忽略',
        });
      });

      const note = await noteService.createFromAssistantAnswer({ contentMarkdown: answer });

      expect(note.note_type).toBe('text');
      expect(note.source_type).toBe('user');
      expect(note.status).toBe('active');
      expect(note.title).toBe('新能源汽车销量增长');
      expect(JSON.parse(note.tags)).toEqual(['新能源汽车', '销量']);
      expect(note.content_markdown).toBe(savedAnswer);
      expect(note.published_at).not.toBeNull();
      expect(note.published_at).toBe(note.created_at);
      expect(note.published_at).toBe(note.updated_at);
    });
  });

  describe('acceptance 26: voice transcript not indexed', () => {
    it('polishes voice note and only indexes title, tags, polished content', async () => {
      ctx.mockLlm.onComplete((request) => {
        expect(request.system).toEqual([
          expect.objectContaining({
            type: 'text',
            text: expect.stringContaining('投资笔记整理助手'),
          }),
        ]);
        expect(request.messages).toHaveLength(1);
        expect(request.messages[0]).toEqual({
          role: 'user',
          content: [{
            type: 'text',
            text: '<asr_transcript>\n这是需要整理为投资笔记的 ASR 语音转写文本：\n新能源汽车行业竞争加剧\n</asr_transcript>',
          }],
        });
        return JSON.stringify({
          title: '新能源汽车竞争加剧',
          tags: ['新能源汽车', '竞争'],
          contentMarkdown: '新能源汽车行业今年竞争会很激烈。',
        });
      });

      const note = await noteService.create({
        ...createVoiceNoteDto('新能源汽车行业竞争加剧'),
        status: 'polishing',
        createdAt: '2000-01-01T00:00:00+08:00',
        updatedAt: '2000-01-01T00:00:00+08:00',
      });

      const polished = noteStore.getById(note.id);
      expect(polished).toBeDefined();
      expect(polished?.title).toBe('新能源汽车竞争加剧');
      expect(polished?.status).toBe('active');
      expect(polished?.content_markdown).toContain('新能源汽车');
      expect(polished?.transcript).toContain('新能源汽车');
      expect(polished?.published_at).not.toBeNull();
      expect(polished?.created_at).not.toBe('2000-01-01T00:00:00+08:00');
      expect(polished?.created_at).toBe(polished?.updated_at);
      expect(polished?.published_at).toBe(polished?.updated_at);
    });
  });
});
