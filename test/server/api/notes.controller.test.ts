import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTestApp, closeTestApp, TestAppContext } from '../test-utils';
import { sampleTextNote } from '../fixtures/notes';
import { ChatStore } from '../../../server/src/store/chat.store';
import { NoteStore } from '../../../server/src/store/note.store';
import { NoteIndexService } from '../../../server/src/services/note-index.service';
import { NoteIndexStore } from '../../../server/src/store/note-index.store';
import { NoteVersionStore } from '../../../server/src/store/note-version.store';

describe('NotesController', () => {
  let ctx: TestAppContext;

  beforeEach(async () => {
    ctx = await createTestApp();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await closeTestApp(ctx);
  });

  describe('acceptance 3: text note CRUD via HTTP', () => {
    it('creates a text note', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/notes')
        .send(sampleTextNote)
        .expect(201);
      expect(res.body.id).toBeDefined();
      expect(res.body.title).toBe(sampleTextNote.title);
    });

    it('creates a text note from an assistant answer', async () => {
      const answer = '原样保存的 **Markdown** 回答。[1]\n\n补充判断 [1-1] 保持正文。\n';
      const savedAnswer = '原样保存的 **Markdown** 回答。\n\n补充判断 保持正文。\n';
      ctx.mockLlm.onComplete(() => JSON.stringify({
        title: '助手回答笔记',
        tags: ['问答整理'],
      }));
      const chatStore = ctx.app.get(ChatStore);
      const session = chatStore.createSession('保存笔记测试');
      const message = chatStore.createMessage({
        sessionId: session.id,
        role: 'assistant',
        content: answer,
        metadata: { citations: [] },
      });

      const res = await request(ctx.app.getHttpServer())
        .post('/api/notes/from-assistant-answer')
        .send({ messageId: message.id })
        .expect(201);

      expect(res.body).toMatchObject({
        noteType: 'text',
        sourceType: 'user',
        status: 'active',
        title: '助手回答笔记',
        tags: ['问答整理'],
        contentMarkdown: savedAnswer,
      });
      expect(res.body.publishedAt).toBe(res.body.createdAt);
      expect(res.body.publishedAt).toBe(res.body.updatedAt);

      expect(JSON.parse(chatStore.getMessage(message.id)?.metadata_json ?? '{}')).toMatchObject({
        citations: [],
        savedNoteId: res.body.id,
      });

      const noteStore = ctx.app.get(NoteStore);
      noteStore.update(res.body.id, { content_markdown: answer });
      const noteIndexService = ctx.app.get(NoteIndexService);
      const enqueueSpy = vi.spyOn(noteIndexService, 'enqueueNoteIndex');

      const repeated = await request(ctx.app.getHttpServer())
        .post('/api/notes/from-assistant-answer')
        .send({ messageId: message.id })
        .expect(201);

      expect(repeated.body.id).toBe(res.body.id);
      expect(repeated.body.contentMarkdown).toBe(savedAnswer);
      expect(noteStore.getById(res.body.id)?.content_markdown).toBe(savedAnswer);
      expect(enqueueSpy).toHaveBeenCalledWith(res.body.id, 'update');
      expect(ctx.mockLlm.completeCalls).toHaveLength(1);
    });

    it('lists notes with total count', async () => {
      await request(ctx.app.getHttpServer())
        .post('/api/notes')
        .send(sampleTextNote)
        .expect(201);

      const res = await request(ctx.app.getHttpServer())
        .get('/api/notes')
        .expect(200);
      expect(res.body.total).toBe(1);
      expect(res.body.items).toHaveLength(1);
    });

    it('aggregates create, update, and delete activity and preserves deleted-note history', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-07-03T04:00:00.000Z'));

      const first = await request(ctx.app.getHttpServer())
        .post('/api/notes')
        .send({
          ...sampleTextNote,
          title: '会被更新和删除的笔记',
          createdAt: '2026-07-01T09:00:00+08:00',
        })
        .expect(201);

      await request(ctx.app.getHttpServer())
        .post('/api/notes')
        .send({
          ...sampleTextNote,
          title: '保留的笔记',
          createdAt: '2026-07-02T08:00:00+08:00',
        })
        .expect(201);

      await request(ctx.app.getHttpServer())
        .put(`/api/notes/${first.body.id}`)
        .send({ contentMarkdown: '更新后的正文' })
        .expect(200);
      await request(ctx.app.getHttpServer())
        .delete(`/api/notes/${first.body.id}`)
        .expect(200);

      const res = await request(ctx.app.getHttpServer())
        .get('/api/notes/activity')
        .expect(200);

      expect(res.body).toEqual({
        total: 1,
        days: [
          { date: '2026-07-01', count: 1 },
          { date: '2026-07-02', count: 1 },
          { date: '2026-07-03', count: 2 },
        ],
      });
    });

    it('keeps a version chain and exposes create, update, and delete timeline events', async () => {
      const created = await request(ctx.app.getHttpServer())
        .post('/api/notes')
        .send({ ...sampleTextNote, title: '版本控制笔记', contentMarkdown: '第一版' })
        .expect(201);

      await request(ctx.app.getHttpServer())
        .put(`/api/notes/${created.body.id}`)
        .send({ contentMarkdown: '第二版' })
        .expect(200);

      const versionStore = ctx.app.get(NoteVersionStore);
      expect(versionStore.listByNoteId(created.body.id).map((version) => ({
        number: version.version_number,
        lifecycle: version.lifecycle_status,
        operation: version.operation,
        content: version.content_markdown,
      }))).toEqual([
        { number: 1, lifecycle: 'expired', operation: 'create', content: '第一版' },
        { number: 2, lifecycle: 'active', operation: 'update', content: '第二版' },
      ]);

      const noteIndexService = ctx.app.get(NoteIndexService);
      await noteIndexService.waitForIdle();
      const indexedContent = ctx.app.get(NoteIndexStore)
        .listChunksByNoteId(created.body.id)
        .map((chunk) => chunk.content)
        .join('\n');
      expect(indexedContent).toContain('第二版');
      expect(indexedContent).not.toContain('第一版');

      const activeTimeline = await request(ctx.app.getHttpServer())
        .get('/api/notes/timeline')
        .expect(200);
      expect(activeTimeline.body.items.map((item: { action: string; noteDeleted: boolean }) => ({
        action: item.action,
        noteDeleted: item.noteDeleted,
      }))).toEqual([
        { action: 'update', noteDeleted: false },
        { action: 'create', noteDeleted: false },
      ]);

      await request(ctx.app.getHttpServer())
        .delete(`/api/notes/${created.body.id}`)
        .expect(200);

      const timeline = await request(ctx.app.getHttpServer())
        .get('/api/notes/timeline')
        .expect(200);
      expect(timeline.body.items.map((item: { action: string }) => item.action)).toEqual([
        'delete',
        'update',
        'create',
      ]);
      expect(timeline.body.items.map((item: { noteTitle: string }) => item.noteTitle)).toEqual([
        '版本控制笔记',
        '版本控制笔记',
        '版本控制笔记',
      ]);
      expect(timeline.body.items.map((item: { noteDeleted: boolean }) => item.noteDeleted))
        .toEqual([true, true, true]);
      expect(versionStore.listByNoteId(created.body.id).map((version) => version.lifecycle_status))
        .toEqual(['expired', 'expired', 'deleted']);
      expect(versionStore.listByNoteId(created.body.id).map((version) => ({
        title: version.title,
        tags: version.tags,
        content: version.content_markdown,
        transcript: version.transcript,
        audioPath: version.audio_path,
      }))).toEqual(Array.from({ length: 3 }, () => ({
        title: '版本控制笔记',
        tags: '[]',
        content: '',
        transcript: null,
        audioPath: null,
      })));
      expect(versionStore.listByNoteId(created.body.id).filter((version) => version.lifecycle_status === 'active'))
        .toHaveLength(0);
      expect(ctx.app.get(NoteIndexStore).listChunksByNoteId(created.body.id)).toHaveLength(0);
    });

    it('loads timeline events by month and reports whether older events exist', async () => {
      for (const [title, createdAt] of [
        ['五月笔记', '2026-05-20T10:00:00+08:00'],
        ['六月笔记', '2026-06-30T10:00:00+08:00'],
        ['七月笔记', '2026-07-14T10:00:00+08:00'],
      ]) {
        await request(ctx.app.getHttpServer())
          .post('/api/notes')
          .send({ ...sampleTextNote, title, createdAt })
          .expect(201);
      }

      const recentMonth = await request(ctx.app.getHttpServer())
        .get('/api/notes/timeline')
        .query({
          from: '2026-06-24T00:00:00+08:00',
          before: '2026-07-24T00:00:00+08:00',
        })
        .expect(200);

      expect(recentMonth.body).toMatchObject({ total: 2, hasMore: true });
      expect(recentMonth.body.items.map((item: { noteTitle: string }) => item.noteTitle))
        .toEqual(['七月笔记', '六月笔记']);

      const emptyMonthWithOlderEvents = await request(ctx.app.getHttpServer())
        .get('/api/notes/timeline')
        .query({
          from: '2026-05-24T00:00:00+08:00',
          before: '2026-06-24T00:00:00+08:00',
        })
        .expect(200);

      expect(emptyMonthWithOlderEvents.body).toMatchObject({
        total: 0,
        hasMore: true,
        items: [],
      });
    });

    it('returns notes created or updated on the selected calendar date with activity labels', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-07-14T02:00:00.000Z'));

      const createdToday = await request(ctx.app.getHttpServer())
        .post('/api/notes')
        .send({
          ...sampleTextNote,
          title: '日历当天笔记',
          createdAt: '2026-07-14T09:00:00+08:00',
        })
        .expect(201);
      await request(ctx.app.getHttpServer())
        .put(`/api/notes/${createdToday.body.id}`)
        .send({ contentMarkdown: '当天又更新过，但仍标记为新增' })
        .expect(200);

      const updatedToday = await request(ctx.app.getHttpServer())
        .post('/api/notes')
        .send({
          ...sampleTextNote,
          title: '当天更新的旧笔记',
          createdAt: '2026-07-13T09:00:00+08:00',
        })
        .expect(201);
      vi.setSystemTime(new Date('2026-07-14T03:00:00.000Z'));
      await request(ctx.app.getHttpServer())
        .put(`/api/notes/${updatedToday.body.id}`)
        .send({ contentMarkdown: '7 月 14 日更新的正文' })
        .expect(200);

      await request(ctx.app.getHttpServer())
        .post('/api/notes')
        .send({
          ...sampleTextNote,
          title: '另一天笔记',
          createdAt: '2026-07-15T09:00:00+08:00',
        })
        .expect(201);

      const res = await request(ctx.app.getHttpServer())
        .get('/api/notes/by-date?date=2026-07-14')
        .expect(200);

      expect(res.body.total).toBe(2);
      expect(Object.fromEntries(res.body.items.map((note: {
        title: string;
        activityAction: string;
        activityAt: string;
      }) => [note.title, {
        action: note.activityAction,
        at: note.activityAt,
      }]))).toEqual({
        日历当天笔记: {
          action: 'create',
          at: '2026-07-14T09:00:00+08:00',
        },
        当天更新的旧笔记: {
          action: 'update',
          at: '2026-07-14T11:00:00+08:00',
        },
      });
    });

    it('keeps deleted-note activity without exposing the deleted snapshot', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-07-14T04:00:00.000Z'));

      const created = await request(ctx.app.getHttpServer())
        .post('/api/notes')
        .send({
          ...sampleTextNote,
          title: '后来被删除的笔记',
          contentMarkdown: '删除前保留的正文快照',
          createdAt: '2026-07-13T09:00:00+08:00',
        })
        .expect(201);

      await request(ctx.app.getHttpServer())
        .delete(`/api/notes/${created.body.id}`)
        .expect(200);

      const creationDay = await request(ctx.app.getHttpServer())
        .get('/api/notes/by-date?date=2026-07-13')
        .expect(200);
      expect(creationDay.body.items).toEqual([
        expect.objectContaining({
          id: created.body.id,
          title: '后来被删除的笔记',
          tags: [],
          contentMarkdown: '',
          transcript: null,
          audioPath: null,
          activityAction: 'create',
          noteDeleted: true,
        }),
      ]);

      const deletionDay = await request(ctx.app.getHttpServer())
        .get('/api/notes/by-date?date=2026-07-14')
        .expect(200);
      expect(deletionDay.body).toMatchObject({ total: 0, items: [] });
    });

    it('prioritizes user notes before imported notes when no sort is requested', async () => {
      for (let i = 0; i < 3; i += 1) {
        await request(ctx.app.getHttpServer())
          .post('/api/notes')
          .send({
            noteType: 'text',
            sourceType: 'imported',
            title: `导入笔记 ${i}`,
            tags: [],
            contentMarkdown: '导入正文',
            updatedAt: '2026-07-08T12:00:00+08:00',
          })
          .expect(201);
      }

      await request(ctx.app.getHttpServer())
        .post('/api/notes')
        .send({
          ...sampleTextNote,
          updatedAt: '2026-07-07T12:00:00+08:00',
        })
        .expect(201);

      const res = await request(ctx.app.getHttpServer())
        .get('/api/notes?limit=1')
        .expect(200);

      expect(res.body.total).toBe(4);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].sourceType).toBe('user');
      expect(res.body.items[0].title).toBe(sampleTextNote.title);
    });

    it('sorts the complete result set before applying pagination', async () => {
      await request(ctx.app.getHttpServer())
        .post('/api/notes')
        .send({
          noteType: 'text',
          sourceType: 'imported',
          title: '更早的导入笔记',
          tags: [],
          contentMarkdown: '导入正文',
          updatedAt: '2026-07-06T12:00:00+08:00',
        })
        .expect(201);
      await request(ctx.app.getHttpServer())
        .post('/api/notes')
        .send({
          ...sampleTextNote,
          updatedAt: '2026-07-07T12:00:00+08:00',
        })
        .expect(201);

      const res = await request(ctx.app.getHttpServer())
        .get('/api/notes?limit=1&sortBy=updatedAt&sortDirection=asc')
        .expect(200);

      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].title).toBe('更早的导入笔记');
    });

    it('filters by note type before applying pagination', async () => {
      await request(ctx.app.getHttpServer())
        .post('/api/notes')
        .send({ ...sampleTextNote, title: '文字笔记' })
        .expect(201);
      await request(ctx.app.getHttpServer())
        .post('/api/notes')
        .send({
          noteType: 'voice',
          sourceType: 'user',
          title: '最早的录音笔记',
          tags: [],
          contentMarkdown: '',
          transcript: '录音内容',
          createdAt: '2020-01-01T00:00:00+08:00',
          updatedAt: '2020-01-01T00:00:00+08:00',
        })
        .expect(201);

      const res = await request(ctx.app.getHttpServer())
        .get('/api/notes?limit=1&noteType=voice&sortBy=createdAt&sortDirection=asc')
        .expect(200);

      expect(res.body.total).toBe(2);
      expect(res.body.voiceTotal).toBe(1);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].title).toBe('最早的录音笔记');
    });

    it('updates a text note', async () => {
      const createRes = await request(ctx.app.getHttpServer())
        .post('/api/notes')
        .send(sampleTextNote)
        .expect(201);
      const id = createRes.body.id;

      const updateRes = await request(ctx.app.getHttpServer())
        .put(`/api/notes/${id}`)
        .send({ title: 'updated title', contentMarkdown: 'updated content' })
        .expect(200);
      expect(updateRes.body.title).toBe('updated title');
      expect(updateRes.body.contentMarkdown).toBe('updated content');
    });

    it('deletes a text note', async () => {
      const createRes = await request(ctx.app.getHttpServer())
        .post('/api/notes')
        .send(sampleTextNote)
        .expect(201);
      const id = createRes.body.id;

      await request(ctx.app.getHttpServer())
        .delete(`/api/notes/${id}`)
        .expect(200);

      await request(ctx.app.getHttpServer())
        .get(`/api/notes/${id}`)
        .expect(404);
    });
  });

  describe('acceptance 18-19: search via HTTP', () => {
    it('searches notes by keyword', async () => {
      await request(ctx.app.getHttpServer())
        .post('/api/notes')
        .send(sampleTextNote)
        .expect(201);

      const res = await request(ctx.app.getHttpServer())
        .get('/api/notes/search/?q=阿里钉钉')
        .expect(200);
      expect(res.body.total).toBeGreaterThan(0);
    });
  });

  describe('local file import', () => {
    it('imports all txt files under a directory path', async () => {
      const importDir = join(process.cwd(), 'test', 'server', 'tmp-local-import');
      rmSync(importDir, { recursive: true, force: true });
      mkdirSync(importDir, { recursive: true });
      writeFileSync(join(importDir, 'a.txt'), `================================================================================
【报道 1】
================================================================================
标题：目录导入文章一
来源：36氪
发布时间：2026年07月08日
标签：#A股市场 #投资并购
正文：
目录导入文章一36氪的朋友们·2026年07月08日 09:00企业信息卡片36氪报道我要联系

第一篇正文。

免责声明：本文不构成任何投资建议。
`, 'utf-8');
      writeFileSync(join(importDir, 'b.txt'), `================================================================================
【报道 1】
================================================================================
标题：目录导入文章二
来源：36氪
发布时间：2026年07月08日
标签：#港股市场 #IPO上市
正文：
第二篇正文（来源：Wind）。
`, 'utf-8');
      writeFileSync(join(importDir, 'ignore.md'), 'should be ignored', 'utf-8');

      const res = await request(ctx.app.getHttpServer())
        .post('/api/notes/import/local-files')
        .send({ paths: ['test/server/tmp-local-import'] })
        .expect(201);

      expect(res.body.totalFiles).toBe(2);
      expect(res.body.totalParsed).toBe(2);
      expect(res.body.totalImported).toBe(2);
      expect(res.body.files.map((file: { path: string }) => file.path).sort()).toEqual([
        join(process.cwd(), 'test', 'server', 'tmp-local-import', 'a.txt'),
        join(process.cwd(), 'test', 'server', 'tmp-local-import', 'b.txt'),
      ].sort());

      const listRes = await request(ctx.app.getHttpServer())
        .get('/api/notes')
        .expect(200);
      expect(listRes.body.total).toBe(2);
      expect(listRes.body.items.map((item: { title: string }) => item.title).sort()).toEqual([
        '目录导入文章一',
        '目录导入文章二',
      ]);
      const first = listRes.body.items.find((item: { title: string }) => item.title === '目录导入文章一');
      expect(first.contentMarkdown).toBe('第一篇正文。');
      const second = listRes.body.items.find((item: { title: string }) => item.title === '目录导入文章二');
      expect(second.contentMarkdown).toBe('第二篇正文。');
    });


    it('updates an existing imported note with the same title', async () => {
      const importDir = join(process.cwd(), 'test', 'server', 'tmp-local-import-same-title');
      const filePath = join(importDir, 'same-title.txt');
      rmSync(importDir, { recursive: true, force: true });
      mkdirSync(importDir, { recursive: true });
      writeFileSync(filePath, `================================================================================
【报道 1】
================================================================================
标题：重复标题文章
来源：36氪
发布时间：2026年07月08日
标签：#A股市场
正文：
第一次正文。
`, 'utf-8');

      const firstRes = await request(ctx.app.getHttpServer())
        .post('/api/notes/import/local-files')
        .send({ paths: ['test/server/tmp-local-import-same-title/same-title.txt'] })
        .expect(201);
      const firstId = firstRes.body.files[0].notes[0].id;

      writeFileSync(filePath, `================================================================================
【报道 1】
================================================================================
标题：重复标题文章
来源：36氪更新
发布时间：2026年07月09日
标签：#港股市场
正文：
第二次正文。
`, 'utf-8');

      const secondRes = await request(ctx.app.getHttpServer())
        .post('/api/notes/import/local-files')
        .send({ paths: ['test/server/tmp-local-import-same-title/same-title.txt'] })
        .expect(201);

      expect(secondRes.body.totalFiles).toBe(1);
      expect(secondRes.body.totalParsed).toBe(1);
      expect(secondRes.body.totalImported).toBe(1);
      expect(secondRes.body.files[0].notes[0].id).toBe(firstId);

      const listRes = await request(ctx.app.getHttpServer())
        .get('/api/notes')
        .expect(200);
      expect(listRes.body.total).toBe(1);
      expect(listRes.body.items[0].id).toBe(firstId);
      expect(listRes.body.items[0].title).toBe('重复标题文章');
      expect(listRes.body.items[0].sourceName).toBe('36氪更新');
      expect(listRes.body.items[0].tags).toEqual(['港股市场']);
      expect(listRes.body.items[0].contentMarkdown).toBe('第二次正文。');
    });

    it('uses current time when imported report has no publish time', async () => {
      const importDir = join(process.cwd(), 'test', 'server', 'tmp-local-import-empty-time');
      rmSync(importDir, { recursive: true, force: true });
      mkdirSync(importDir, { recursive: true });
      writeFileSync(join(importDir, 'empty-time.txt'), `================================================================================
【报道 1】
================================================================================
标题：无发布时间文章
来源：36氪
发布时间：
标签：#A股市场
正文：
正文内容。
`, 'utf-8');

      const before = Date.now();
      await request(ctx.app.getHttpServer())
        .post('/api/notes/import/local-files')
        .send({ paths: ['test/server/tmp-local-import-empty-time'] })
        .expect(201);
      const after = Date.now();

      const listRes = await request(ctx.app.getHttpServer())
        .get('/api/notes')
        .expect(200);
      const note = listRes.body.items.find((item: { title: string }) => item.title === '无发布时间文章');
      expect(note).toBeDefined();
      const publishedAt = Date.parse(note.publishedAt);
      expect(publishedAt).toBeGreaterThanOrEqual(before - 1000);
      expect(publishedAt).toBeLessThanOrEqual(after);
      expect(Date.parse(note.createdAt)).toBe(publishedAt);
      expect(Date.parse(note.updatedAt)).toBe(publishedAt);
    });

  });

});
