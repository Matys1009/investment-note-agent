import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  getDatabase,
  initializeDatabase,
  resetDatabaseForTesting,
} from '../../../server/src/store/database';
import { resetSqliteVecStatus } from '../../../server/src/store/sqlite-vec';

describe('database migrations', () => {
  let tempDir: string | null = null;

  afterEach(() => {
    resetDatabaseForTesting();
    resetSqliteVecStatus();
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  });

  it('adds and backfills ended_at before creating its index for legacy chat sessions', () => {
    tempDir = mkdtempSync(join(tmpdir(), 'database-migration-'));
    const databasePath = join(tempDir, 'legacy.db');
    const legacy = new Database(databasePath);
    legacy.exec(`
      CREATE TABLE chat_sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO chat_sessions (id, title, pinned, created_at, updated_at)
      VALUES (
        'legacy-session', '历史会话', 0,
        '2026-07-01T09:00:00+08:00', '2026-07-01T10:00:00+08:00'
      );
    `);
    legacy.close();

    initializeDatabase(databasePath, 128);
    const database = getDatabase();
    const session = database.prepare<[], {
      ended_at: string | null;
      generated_title: string | null;
      title_manually_edited: number;
    }>(`
      SELECT ended_at, generated_title, title_manually_edited
      FROM chat_sessions WHERE id = 'legacy-session'
    `).get();
    const endedIndex = database.prepare<unknown[], { name: string }>(`
      SELECT name FROM sqlite_master
      WHERE type = 'index' AND name = 'idx_chat_sessions_ended'
    `).get();

    expect(session?.ended_at).toBe('2026-07-01T10:00:00+08:00');
    expect(session?.generated_title).toBeNull();
    expect(session?.title_manually_edited).toBe(1);
    expect(endedIndex?.name).toBe('idx_chat_sessions_ended');
  });

  it('repairs legacy automatic topic titles so generated summaries can replace them', () => {
    tempDir = mkdtempSync(join(tmpdir(), 'database-topic-title-migration-'));
    const databasePath = join(tempDir, 'topic-title.db');
    initializeDatabase(databasePath, 128);
    const database = getDatabase();
    database.prepare(`
      INSERT INTO research_topics (id, name, tags_json, created_at, updated_at)
      VALUES ('topic-1', '机器人专题', '["机器人"]', '2026-07-01T09:00:00+08:00', '2026-07-01T09:00:00+08:00')
    `).run();
    database.prepare(`
      INSERT INTO chat_sessions (
        id, title, generated_title, title_manually_edited, pinned, topic_id, created_at, updated_at, ended_at
      ) VALUES (
        'topic-session', '机器人产业链怎么看？', NULL, 1, 0, 'topic-1',
        '2026-07-01T09:00:00+08:00', '2026-07-01T09:05:00+08:00', NULL
      )
    `).run();
    database.prepare(`
      INSERT INTO chat_messages (id, session_id, role, content, metadata_json, created_at)
      VALUES (
        'topic-question', 'topic-session', 'user', '机器人产业链怎么看？', '{}',
        '2026-07-01T09:01:00+08:00'
      )
    `).run();

    resetDatabaseForTesting();
    initializeDatabase(databasePath, 128);
    const repaired = getDatabase().prepare<[], { title_manually_edited: number }>(`
      SELECT title_manually_edited FROM chat_sessions WHERE id = 'topic-session'
    `).get();

    expect(repaired?.title_manually_edited).toBe(0);
  });
});
