import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  getDatabase,
  initializeDatabase,
  resetDatabaseForTesting,
} from '../../../server/src/store/database';
import { resetSqliteVecStatus } from '../../../server/src/store/sqlite-vec';

describe('note version migration', () => {
  let tempDir: string | null = null;

  afterEach(() => {
    resetDatabaseForTesting();
    resetSqliteVecStatus();
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  });

  it('backfills legacy creation and update events while keeping the latest version active', () => {
    tempDir = mkdtempSync(join(tmpdir(), 'note-version-migration-'));
    const databasePath = join(tempDir, 'legacy.db');
    const legacy = new Database(databasePath);
    legacy.exec(`
      CREATE TABLE notes (
        id TEXT PRIMARY KEY,
        note_type TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_name TEXT,
        status TEXT NOT NULL,
        title TEXT NOT NULL,
        tags TEXT NOT NULL,
        content_markdown TEXT NOT NULL,
        audio_path TEXT,
        transcript TEXT,
        published_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO notes (
        id, note_type, source_type, source_name, status, title, tags,
        content_markdown, audio_path, transcript, published_at, created_at, updated_at
      ) VALUES (
        'legacy-note', 'text', 'user', NULL, 'active', '已有笔记', '[]',
        '这是已有的最新正文', NULL, NULL, NULL,
        '2026-07-01T10:00:00+08:00', '2026-07-02T10:00:00+08:00'
      );
    `);
    legacy.close();

    resetDatabaseForTesting();
    resetSqliteVecStatus();
    initializeDatabase(databasePath, 128);
    const migrated = getDatabase().prepare<unknown[], {
      note_id: string;
      version_number: number;
      lifecycle_status: string;
      operation: string;
      content_markdown: string;
      created_at: string;
    }>(`
      SELECT * FROM note_versions
      WHERE note_id = ?
      ORDER BY version_number ASC
    `).all('legacy-note');

    expect(migrated).toEqual([
      expect.objectContaining({
        note_id: 'legacy-note',
        version_number: 1,
        lifecycle_status: 'expired',
        operation: 'create',
        content_markdown: '这是已有的最新正文',
        created_at: '2026-07-01T10:00:00+08:00',
      }),
      expect.objectContaining({
        note_id: 'legacy-note',
        version_number: 2,
        lifecycle_status: 'active',
        operation: 'update',
        content_markdown: '这是已有的最新正文',
        created_at: '2026-07-02T10:00:00+08:00',
      }),
    ]);
  });

  it('scrubs payloads from version rows whose note was already deleted', () => {
    tempDir = mkdtempSync(join(tmpdir(), 'note-version-scrub-migration-'));
    const databasePath = join(tempDir, 'app.db');
    initializeDatabase(databasePath, 128);
    const database = getDatabase();
    database.prepare(`
      INSERT INTO notes (
        id, note_type, source_type, source_name, status, title, tags,
        content_markdown, audio_path, audio_length, transcript, published_at,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'deleted-note', 'voice', 'user', '敏感来源', 'active', '敏感标题',
      '["敏感标签"]', '敏感正文', '/audio/sensitive.wav', 12, '敏感转写',
      '2026-07-01T09:00:00+08:00', '2026-07-01T09:00:00+08:00',
      '2026-07-02T09:00:00+08:00',
    );
    database.prepare(`
      INSERT INTO note_versions (
        id, note_id, version_number, lifecycle_status, operation,
        note_type, source_type, source_name, note_status, title, tags,
        content_markdown, audio_path, audio_length, transcript, published_at,
        note_created_at, note_updated_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'deleted-note-version', 'deleted-note', 1, 'deleted', 'delete',
      'voice', 'user', '敏感来源', 'active', '敏感标题', '["敏感标签"]',
      '敏感正文', '/audio/sensitive.wav', 12, '敏感转写',
      '2026-07-01T09:00:00+08:00', '2026-07-01T09:00:00+08:00',
      '2026-07-02T09:00:00+08:00', '2026-07-03T09:00:00+08:00',
    );
    database.prepare('DELETE FROM notes WHERE id = ?').run('deleted-note');
    database.prepare('DELETE FROM schema_migrations WHERE name = ?')
      .run('scrub_deleted_note_version_payloads_v1');

    resetDatabaseForTesting();
    resetSqliteVecStatus();
    initializeDatabase(databasePath, 128);
    const scrubbed = getDatabase().prepare<unknown[], {
      source_name: string | null;
      title: string;
      tags: string;
      content_markdown: string;
      audio_path: string | null;
      audio_length: number | null;
      transcript: string | null;
      published_at: string | null;
    }>('SELECT * FROM note_versions WHERE id = ?').get('deleted-note-version');

    expect(scrubbed).toEqual(expect.objectContaining({
      source_name: null,
      title: '敏感标题',
      tags: '[]',
      content_markdown: '',
      audio_path: null,
      audio_length: null,
      transcript: null,
      published_at: null,
    }));
  });
});
