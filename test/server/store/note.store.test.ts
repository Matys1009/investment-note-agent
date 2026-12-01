import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NoteStore } from '../../../server/src/store/note.store';
import { closeTestApp, createTestApp, TestAppContext } from '../test-utils';

describe('NoteStore listAll', () => {
  let ctx: TestAppContext;
  let noteStore: NoteStore;

  beforeEach(async () => {
    ctx = await createTestApp();
    noteStore = ctx.app.get(NoteStore);
  });

  afterEach(async () => {
    await closeTestApp(ctx);
  });

  it('filters and sorts before pagination', () => {
    noteStore.create({
      id: 'new-text',
      note_type: 'text',
      source_type: 'user',
      status: 'active',
      title: '较新的文字笔记',
      tags: '[]',
      content_markdown: '',
      created_at: '2026-07-07T12:00:00+08:00',
      updated_at: '2026-07-07T12:00:00+08:00',
    });
    noteStore.create({
      id: 'old-voice',
      note_type: 'voice',
      source_type: 'imported',
      status: 'active',
      title: '最早的录音笔记',
      tags: '[]',
      content_markdown: '',
      created_at: '2020-01-01T00:00:00+08:00',
      updated_at: '2020-01-01T00:00:00+08:00',
    });
    noteStore.create({
      id: 'new-voice',
      note_type: 'voice',
      source_type: 'user',
      status: 'active',
      title: '较新的录音笔记',
      tags: '[]',
      content_markdown: '',
      created_at: '2026-07-06T12:00:00+08:00',
      updated_at: '2026-07-06T12:00:00+08:00',
    });

    const firstPage = noteStore.listAll({
      limit: 1,
      offset: 0,
      noteType: 'voice',
      sortBy: 'createdAt',
      sortDirection: 'asc',
    });

    expect(firstPage.map((note) => note.id)).toEqual(['old-voice']);
  });

  it('only lists and counts active notes', () => {
    noteStore.create({
      id: 'active-text',
      note_type: 'text',
      source_type: 'user',
      status: 'active',
      title: '正式文字笔记',
      tags: '[]',
      content_markdown: '',
    });
    noteStore.create({
      id: 'active-voice',
      note_type: 'voice',
      source_type: 'user',
      status: 'active',
      title: '正式录音笔记',
      tags: '[]',
      content_markdown: '',
    });
    noteStore.create({
      id: 'draft-text',
      note_type: 'text',
      source_type: 'user',
      status: 'draft',
      title: '草稿',
      tags: '[]',
      content_markdown: '',
    });

    expect(noteStore.listAll().map((note) => note.id).sort()).toEqual([
      'active-text',
      'active-voice',
    ]);
    expect(noteStore.listAll({ noteType: 'text' }).map((note) => note.id)).toEqual([
      'active-text',
    ]);
    expect(noteStore.countAll()).toBe(2);
    expect(noteStore.countByType()).toEqual({ text: 1, voice: 1 });
  });

  it('lists active notes created on one local calendar date', () => {
    noteStore.create({
      id: 'same-day-later',
      note_type: 'text',
      source_type: 'user',
      status: 'active',
      title: '同日晚些时候',
      tags: '[]',
      content_markdown: '',
      created_at: '2026-07-14T18:25:00+08:00',
    });
    noteStore.create({
      id: 'same-day-earlier',
      note_type: 'voice',
      source_type: 'user',
      status: 'active',
      title: '同日早些时候',
      tags: '[]',
      content_markdown: '',
      created_at: '2026-07-14T09:00:00+08:00',
    });
    noteStore.create({
      id: 'different-day',
      note_type: 'text',
      source_type: 'user',
      status: 'active',
      title: '另一天',
      tags: '[]',
      content_markdown: '',
      created_at: '2026-07-15T09:00:00+08:00',
    });

    expect(noteStore.listCreatedOn('2026-07-14').map((note) => note.id)).toEqual([
      'same-day-later',
      'same-day-earlier',
    ]);
  });
});
