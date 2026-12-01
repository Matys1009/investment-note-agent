import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { closeTestApp, createTestApp, TestAppContext } from '../test-utils';
import { getDatabase } from '../../../server/src/store/database';
import { NoteIndexService } from '../../../server/src/services/note-index.service';

describe('DatasetVersionsController', () => {
  let ctx: TestAppContext;

  beforeEach(async () => {
    ctx = await createTestApp();
  });

  afterEach(async () => {
    await closeTestApp(ctx);
  });

  it('creates, queries and atomically resets all application data while preserving version metadata', async () => {
    const audioDir = join(ctx.tempDir, 'audio');
    mkdirSync(audioDir, { recursive: true });
    writeFileSync(join(audioDir, 'baseline.wav'), 'baseline-audio');
    const createdNote = await request(ctx.app.getHttpServer())
      .post('/api/notes')
      .send({
        noteType: 'text',
        title: '版本一标题',
        tags: ['版本一'],
        contentMarkdown: '版本一正文包含历史基线信息。',
        audioPath: '/audio/baseline.wav',
      })
      .expect(201);
    await ctx.app.get(NoteIndexService).waitForIdle();

    const versionOne = await request(ctx.app.getHttpServer())
      .post('/api/dataset-versions')
      .send({ name: '版本一', description: '历史基线' })
      .expect(201);
    expect(versionOne.body.status).toBe('ready');
    expect(versionOne.body.snapshotScope).toBe('full');
    expect(versionOne.body.stateHash).toMatch(/^[a-f0-9]{64}$/);
    expect(versionOne.body.noteCount).toBe(1);
    expect(versionOne.body.isCurrent).toBe(true);
    const versionOneDir = join(ctx.tempDir, 'dataset-versions', versionOne.body.id);
    expect(existsSync(join(versionOneDir, 'config.json'))).toBe(true);
    expect(readFileSync(join(versionOneDir, 'audio', 'baseline.wav'), 'utf-8')).toBe('baseline-audio');

    writeFileSync(join(audioDir, 'baseline.wav'), 'changed-audio');
    writeFileSync(join(audioDir, 'new.wav'), 'new-audio');

    await request(ctx.app.getHttpServer())
      .put(`/api/notes/${createdNote.body.id}`)
      .send({
        title: '版本二标题',
        tags: ['版本二'],
        contentMarkdown: '版本二正文包含当前业务信息。',
      })
      .expect(200);
    await ctx.app.get(NoteIndexService).waitForIdle();

    const versionTwo = await request(ctx.app.getHttpServer())
      .post('/api/dataset-versions')
      .send({ name: '版本二' })
      .expect(201);
    expect(versionTwo.body.isCurrent).toBe(true);

    getDatabase().prepare(`
      INSERT INTO evaluation_runs (
        id, name, status, config_json, summary_json, error, created_at, completed_at
      ) VALUES (?, ?, 'completed', '{}', '{}', NULL, ?, ?)
    `).run('keep-evaluation-run', '必须保留的评测', '2026-07-14 12:00:00', '2026-07-14 12:00:00');

    const switched = await request(ctx.app.getHttpServer())
      .post(`/api/dataset-versions/${versionOne.body.id}/switch`)
      .send({})
      .expect(201);
    expect(switched.body.status).toBe('completed');
    expect(switched.body.stage).toBe('completed');
    expect(switched.body.safetyVersionId).toBeNull();

    const restoredNote = await request(ctx.app.getHttpServer())
      .get(`/api/notes/${createdNote.body.id}`)
      .expect(200);
    expect(restoredNote.body.title).toBe('版本一标题');
    expect(restoredNote.body.contentMarkdown).toBe('版本一正文包含历史基线信息。');
    expect(readFileSync(join(audioDir, 'baseline.wav'), 'utf-8')).toBe('baseline-audio');
    expect(existsSync(join(audioDir, 'new.wav'))).toBe(false);

    const historicalSearch = await request(ctx.app.getHttpServer())
      .get('/api/notes/search/?q=历史基线')
      .expect(200);
    expect(historicalSearch.body.items.map((item: { title: string }) => item.title)).toContain('版本一标题');

    const currentSearch = await request(ctx.app.getHttpServer())
      .get('/api/notes/search/?q=当前业务')
      .expect(200);
    expect(currentSearch.body.items.map((item: { title: string }) => item.title)).not.toContain('版本二标题');

    const operationalRun = getDatabase().prepare<[string], { id: string }>(`
      SELECT id FROM evaluation_runs WHERE id = ?
    `).get('keep-evaluation-run');
    expect(operationalRun).toBeUndefined();

    const versions = await request(ctx.app.getHttpServer())
      .get('/api/dataset-versions')
      .expect(200);
    const first = versions.body.items.find((item: { id: string }) => item.id === versionOne.body.id);
    const second = versions.body.items.find((item: { id: string }) => item.id === versionTwo.body.id);
    expect(first.isCurrent).toBe(true);
    expect(second.isCurrent).toBe(false);
    expect(versions.body.items).toHaveLength(2);

    const current = await request(ctx.app.getHttpServer())
      .get('/api/dataset-versions/current')
      .expect(200);
    expect(current.body.matchedVersionIds).toContain(versionOne.body.id);

    const switchRecord = await request(ctx.app.getHttpServer())
      .get(`/api/dataset-versions/switches/${switched.body.id}`)
      .expect(200);
    expect(switchRecord.body.status).toBe('completed');
  });

  it('keeps existing note APIs backward compatible and rejects invalid version requests', async () => {
    await request(ctx.app.getHttpServer())
      .post('/api/dataset-versions')
      .send({ name: '' })
      .expect(400);

    await request(ctx.app.getHttpServer())
      .post('/api/dataset-versions/not-found/switch')
      .send({})
      .expect(404);

    const note = await request(ctx.app.getHttpServer())
      .post('/api/notes')
      .send({
        noteType: 'text',
        title: '兼容性笔记',
        tags: [],
        contentMarkdown: '原有接口继续正常工作。',
      })
      .expect(201);
    expect(note.body.title).toBe('兼容性笔记');

    const listed = await request(ctx.app.getHttpServer()).get('/api/notes').expect(200);
    expect(listed.body.total).toBe(1);
  });

  it('deletes one dataset version record and its snapshot without changing live notes', async () => {
    const note = await request(ctx.app.getHttpServer())
      .post('/api/notes')
      .send({
        noteType: 'text',
        title: '保留的在线笔记',
        tags: [],
        contentMarkdown: '删除版本不会删除当前在线数据。',
      })
      .expect(201);
    await ctx.app.get(NoteIndexService).waitForIdle();

    const version = await request(ctx.app.getHttpServer())
      .post('/api/dataset-versions')
      .send({ name: '待删除版本' })
      .expect(201);
    const versionDir = join(ctx.tempDir, 'dataset-versions', version.body.id);
    expect(existsSync(versionDir)).toBe(true);

    await request(ctx.app.getHttpServer())
      .delete(`/api/dataset-versions/${version.body.id}`)
      .expect(409);
    expect(existsSync(versionDir)).toBe(true);

    await request(ctx.app.getHttpServer())
      .put(`/api/notes/${note.body.id}`)
      .send({
        title: '保留的在线笔记',
        tags: [],
        contentMarkdown: '在线笔记已变化，因此旧快照不再是当前版本。',
      })
      .expect(200);
    await ctx.app.get(NoteIndexService).waitForIdle();

    const deleted = await request(ctx.app.getHttpServer())
      .delete(`/api/dataset-versions/${version.body.id}`)
      .expect(200);
    expect(deleted.body).toEqual({ id: version.body.id, name: '待删除版本' });
    expect(existsSync(versionDir)).toBe(false);

    await request(ctx.app.getHttpServer())
      .get(`/api/dataset-versions/${version.body.id}`)
      .expect(404);
    await request(ctx.app.getHttpServer())
      .delete('/api/dataset-versions/not-found')
      .expect(404);

    const liveNote = await request(ctx.app.getHttpServer())
      .get(`/api/notes/${note.body.id}`)
      .expect(200);
    expect(liveNote.body.title).toBe('保留的在线笔记');

    const current = await request(ctx.app.getHttpServer())
      .get('/api/dataset-versions/current')
      .expect(200);
    expect(current.body.matchedVersionIds).not.toContain(version.body.id);
  });
});
