import Database from 'better-sqlite3';
import { loadConfig } from '../config/loader';
import { resolve } from 'path';
import { tryLoadSqliteVec } from './sqlite-vec';
import { AsyncLocalStorage } from 'node:async_hooks';

let configuredDbPath: string | null = null;
let configuredEmbeddingDim: number | null = null;
let db: Database.Database | null = null;
const noteDatabaseContext = new AsyncLocalStorage<Database.Database>();

export function initializeDatabase(path: string, embeddingDim?: number): void {
  configuredDbPath = resolve(path);
  configuredEmbeddingDim = embeddingDim ?? null;
}

export function getDatabase(): Database.Database {
  if (!db) {
    const dbPath = configuredDbPath ?? resolve(loadConfig().database.url);
    db = new Database(dbPath);
    db.pragma('secure_delete = ON');
    db.pragma('foreign_keys = ON');
    db.pragma('journal_mode = WAL');
    initializeSchema(db, configuredEmbeddingDim ?? loadConfig().ai.embedding.dimensions ?? 1024);
  }
  return db;
}

export function getNoteDatabase(): Database.Database {
  return noteDatabaseContext.getStore() ?? getDatabase();
}

export function runWithNoteDatabase<T>(
  database: Database.Database,
  operation: () => Promise<T> | T,
): Promise<T> | T {
  return noteDatabaseContext.run(database, operation);
}

function initializeSchema(database: Database.Database, embeddingDim: number) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      note_type TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_name TEXT,
      status TEXT NOT NULL,
      title TEXT NOT NULL,
      tags TEXT NOT NULL,
      content_markdown TEXT NOT NULL,
      audio_path TEXT,
      audio_length INTEGER,
      transcript TEXT,
      published_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_notes_status_updated ON notes(status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS note_versions (
      id TEXT PRIMARY KEY,
      note_id TEXT NOT NULL,
      version_number INTEGER NOT NULL CHECK(version_number > 0),
      lifecycle_status TEXT NOT NULL CHECK(lifecycle_status IN ('active', 'expired', 'deleted')),
      operation TEXT NOT NULL CHECK(operation IN ('create', 'update', 'delete')),
      note_type TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_name TEXT,
      note_status TEXT NOT NULL,
      title TEXT NOT NULL,
      tags TEXT NOT NULL,
      content_markdown TEXT NOT NULL,
      audio_path TEXT,
      audio_length INTEGER,
      transcript TEXT,
      published_at TEXT,
      note_created_at TEXT NOT NULL,
      note_updated_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(note_id, version_number)
    );

    CREATE INDEX IF NOT EXISTS idx_note_versions_timeline
      ON note_versions(created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_note_versions_note
      ON note_versions(note_id, version_number DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_note_versions_one_active
      ON note_versions(note_id) WHERE lifecycle_status = 'active';

    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS skills (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      prompt TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS note_chunks (
      id TEXT PRIMARY KEY,
      note_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      anchor_id TEXT NOT NULL,
      start_offset INTEGER,
      end_offset INTEGER,
      content TEXT NOT NULL,
      metadata_json TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      embedding_model TEXT,
      embedding_dim INTEGER,
      vector_rowid INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(note_id) REFERENCES notes(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_note_chunks_note_id ON note_chunks(note_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_note_chunks_anchor_id ON note_chunks(anchor_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_note_chunks_note_index ON note_chunks(note_id, chunk_index);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_note_chunks_vector_rowid ON note_chunks(vector_rowid);

    CREATE VIRTUAL TABLE IF NOT EXISTS note_fts USING fts5(
      chunk_id UNINDEXED,
      note_id UNINDEXED,
      title,
      tags,
      content,
      tokenize = 'unicode61'
    );

    CREATE TABLE IF NOT EXISTS note_index_status (
      note_id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      error TEXT,
      chunk_count INTEGER NOT NULL DEFAULT 0,
      embedding_model TEXT,
      embedding_dim INTEGER,
      indexed_at TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(note_id) REFERENCES notes(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      generated_title TEXT,
      title_manually_edited INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0,
      topic_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      ended_at TEXT,
      FOREIGN KEY(topic_id) REFERENCES research_topics(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chat_sessions_updated ON chat_sessions(updated_at DESC);

    CREATE INDEX IF NOT EXISTS idx_chat_sessions_pinned_created ON chat_sessions(pinned DESC, created_at DESC);

    CREATE TABLE IF NOT EXISTS research_topics (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      tags_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_research_topics_updated ON research_topics(updated_at DESC);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      metadata_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chat_messages_session_created ON chat_messages(session_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS chat_session_topics (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      topic_order INTEGER NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      summary_text TEXT,
      round_ids_json TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT NOT NULL,
      topic_embedding_model TEXT,
      topic_embedding_dim INTEGER,
      topic_vector_rowid INTEGER,
      summary_embedding_model TEXT,
      summary_embedding_dim INTEGER,
      summary_vector_rowid INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE,
      UNIQUE(session_id, topic_order)
    );

    CREATE INDEX IF NOT EXISTS idx_chat_session_topics_session
      ON chat_session_topics(session_id, topic_order);
    CREATE INDEX IF NOT EXISTS idx_chat_session_topics_time
      ON chat_session_topics(ended_at DESC, started_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_session_topics_topic_vector
      ON chat_session_topics(topic_vector_rowid);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_session_topics_summary_vector
      ON chat_session_topics(summary_vector_rowid);

    CREATE VIRTUAL TABLE IF NOT EXISTS chat_session_topic_fts USING fts5(
      topic_id UNINDEXED,
      session_id UNINDEXED,
      title,
      content,
      tokenize = 'unicode61'
    );

    CREATE TRIGGER IF NOT EXISTS trg_chat_session_topics_delete_fts
    AFTER DELETE ON chat_session_topics
    BEGIN
      DELETE FROM chat_session_topic_fts WHERE topic_id = OLD.id;
    END;

    CREATE TABLE IF NOT EXISTS user_profiles (
      user_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
      version INTEGER NOT NULL DEFAULT 0 CHECK(version >= 0),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS memory_items (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN (
        'response_preference',
        'analysis_preference',
        'long_term_interest',
        'current_goal',
        'user_boundary'
      )),
      content TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('active', 'deleted')),
      origin TEXT NOT NULL CHECK(origin IN ('realtime_extractor', 'summarizer', 'user_manual')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES user_profiles(user_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_memory_items_profile_status
      ON memory_items(user_id, status, category, created_at ASC);

    CREATE TABLE IF NOT EXISTS memory_operations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      query_id TEXT,
      session_id TEXT,
      memory_id TEXT,
      operation TEXT NOT NULL CHECK(operation IN ('add', 'update', 'delete', 'clear', 'enable', 'disable')),
      origin TEXT NOT NULL CHECK(origin IN ('realtime_extractor', 'summarizer', 'user_manual')),
      category TEXT,
      content TEXT,
      previous_category TEXT,
      previous_content TEXT,
      task_id TEXT,
      evidence_json TEXT,
      profile_version INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES user_profiles(user_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_memory_operations_profile_created
      ON memory_operations(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_memory_operations_query
      ON memory_operations(query_id);

    CREATE TABLE IF NOT EXISTS memory_extraction_runs (
      query_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      profile_version_at_read INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('running', 'applied', 'failed', 'skipped')),
      operations_count INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES user_profiles(user_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_memory_extraction_runs_profile_created
      ON memory_extraction_runs(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS memory_summarization_runs (
      boundary_query_id TEXT PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      base_profile_version INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('running', 'applied', 'failed', 'skipped')),
      operations_count INTEGER NOT NULL DEFAULT 0,
      evidence_json TEXT,
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES user_profiles(user_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_memory_summarization_runs_profile_created
      ON memory_summarization_runs(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS evaluation_cases (
      id TEXT PRIMARY KEY,
      question TEXT NOT NULL,
      ground_truth TEXT NOT NULL DEFAULT '',
      expected_keywords_json TEXT NOT NULL DEFAULT '[]',
      expected_note_ids_json TEXT NOT NULL DEFAULT '[]',
      expected_note_titles_json TEXT NOT NULL DEFAULT '[]',
      must_mention_json TEXT NOT NULL DEFAULT '[]',
      should_not_mention_json TEXT NOT NULL DEFAULT '[]',
      tags_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_evaluation_cases_updated ON evaluation_cases(updated_at DESC);

    CREATE TABLE IF NOT EXISTS evaluation_case_executions (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      question TEXT NOT NULL,
      answer TEXT NOT NULL DEFAULT '',
      contexts_json TEXT NOT NULL DEFAULT '[]',
      citations_json TEXT NOT NULL DEFAULT '[]',
      scores_json TEXT NOT NULL DEFAULT '{}',
      aggregate_score REAL,
      execution_status TEXT NOT NULL,
      quality_status TEXT NOT NULL,
      error TEXT,
      latency_ms INTEGER,
      created_at TEXT NOT NULL,
      FOREIGN KEY(case_id) REFERENCES evaluation_cases(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_evaluation_case_executions_case_created
      ON evaluation_case_executions(case_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS evaluation_runs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      status TEXT NOT NULL,
      config_json TEXT NOT NULL,
      summary_json TEXT NOT NULL DEFAULT '{}',
      error TEXT,
      created_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_evaluation_runs_created ON evaluation_runs(created_at DESC);

    CREATE TABLE IF NOT EXISTS evaluation_results (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      case_id TEXT NOT NULL,
      question TEXT NOT NULL,
      answer TEXT NOT NULL DEFAULT '',
      contexts_json TEXT NOT NULL DEFAULT '[]',
      citations_json TEXT NOT NULL DEFAULT '[]',
      scores_json TEXT NOT NULL DEFAULT '{}',
      aggregate_score REAL,
      execution_status TEXT NOT NULL,
      quality_status TEXT NOT NULL,
      error TEXT,
      latency_ms INTEGER,
      created_at TEXT NOT NULL,
      FOREIGN KEY(run_id) REFERENCES evaluation_runs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_evaluation_results_run ON evaluation_results(run_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_evaluation_results_case ON evaluation_results(case_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS dataset_versions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      version_type TEXT NOT NULL DEFAULT 'manual',
      status TEXT NOT NULL,
      snapshot_path TEXT NOT NULL,
      schema_version INTEGER NOT NULL DEFAULT 1,
      note_count INTEGER NOT NULL DEFAULT 0,
      active_note_count INTEGER NOT NULL DEFAULT 0,
      content_hash TEXT,
      state_hash TEXT,
      snapshot_scope TEXT NOT NULL DEFAULT 'notes',
      file_size_bytes INTEGER,
      error TEXT,
      created_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_dataset_versions_created
      ON dataset_versions(created_at DESC);

    CREATE TABLE IF NOT EXISTS dataset_version_switches (
      id TEXT PRIMARY KEY,
      version_id TEXT NOT NULL,
      safety_version_id TEXT,
      status TEXT NOT NULL,
      stage TEXT NOT NULL,
      error TEXT,
      created_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_dataset_version_switches_created
      ON dataset_version_switches(created_at DESC);
  `);

  try {
    database.exec(`ALTER TABLE dataset_versions ADD COLUMN state_hash TEXT`);
  } catch {
    // column already exists
  }
  try {
    database.exec(`ALTER TABLE dataset_versions ADD COLUMN snapshot_scope TEXT NOT NULL DEFAULT 'notes'`);
  } catch {
    // column already exists
  }

  // Migration: add pinned column for existing chat session databases
  try {
    database.exec(`ALTER TABLE chat_sessions ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0`);
  } catch {
    // column already exists
  }

  let addedChatSessionEndedAt = false;
  try {
    database.exec(`ALTER TABLE chat_sessions ADD COLUMN ended_at TEXT`);
    addedChatSessionEndedAt = true;
  } catch {
    // column already exists
  }
  if (addedChatSessionEndedAt) {
    database.exec(`UPDATE chat_sessions SET ended_at = updated_at`);
  }
  database.exec(`CREATE INDEX IF NOT EXISTS idx_chat_sessions_ended ON chat_sessions(ended_at DESC)`);

  try {
    database.exec(`ALTER TABLE chat_sessions ADD COLUMN generated_title TEXT`);
  } catch {
    // column already exists
  }
  try {
    database.exec(`ALTER TABLE chat_sessions ADD COLUMN topic_id TEXT REFERENCES research_topics(id) ON DELETE CASCADE`);
  } catch {
    // column already exists
  }
  database.exec(`CREATE INDEX IF NOT EXISTS idx_chat_sessions_topic_updated ON chat_sessions(topic_id, updated_at DESC)`);
  let addedChatSessionManualTitleFlag = false;
  try {
    database.exec(`ALTER TABLE chat_sessions ADD COLUMN title_manually_edited INTEGER NOT NULL DEFAULT 0`);
    addedChatSessionManualTitleFlag = true;
  } catch {
    // column already exists
  }
  if (addedChatSessionManualTitleFlag) {
    database.exec(`
      UPDATE chat_sessions
      SET title_manually_edited = 1
      WHERE title NOT IN ('新的对话', '投资助手对话', '投资专题对话')
        AND title != COALESCE(
          (
            SELECT first_user_message.content
            FROM chat_messages first_user_message
            WHERE first_user_message.session_id = chat_sessions.id
              AND first_user_message.role = 'user'
            ORDER BY first_user_message.created_at ASC
            LIMIT 1
          ),
          ''
      )
    `);
  }
  database.exec(`
    UPDATE chat_sessions
    SET title_manually_edited = 0
    WHERE topic_id IS NOT NULL
      AND title_manually_edited = 1
      AND (
        title = '投资专题对话'
        OR title = COALESCE(
          (
            SELECT first_user_message.content
            FROM chat_messages first_user_message
            WHERE first_user_message.session_id = chat_sessions.id
              AND first_user_message.role = 'user'
            ORDER BY first_user_message.created_at ASC
            LIMIT 1
          ),
          ''
        )
      )
  `);

  // Migration: add audio_length column for existing databases
  try {
    database.exec(`ALTER TABLE notes ADD COLUMN audio_length INTEGER`);
  } catch {
    // column already exists
  }

  try {
    database.exec(`ALTER TABLE note_chunks ADD COLUMN anchor_id TEXT`);
  } catch {
    // column already exists
  }
  try {
    database.exec(`ALTER TABLE note_chunks ADD COLUMN start_offset INTEGER`);
  } catch {
    // column already exists
  }
  try {
    database.exec(`ALTER TABLE note_chunks ADD COLUMN end_offset INTEGER`);
  } catch {
    // column already exists
  }
  try {
    database.exec(`ALTER TABLE evaluation_cases ADD COLUMN expected_note_titles_json TEXT NOT NULL DEFAULT '[]'`);
  } catch {
    // column already exists
  }
  try {
    database.exec(`ALTER TABLE memory_operations ADD COLUMN task_id TEXT`);
  } catch {
    // column already exists
  }
  try {
    database.exec(`ALTER TABLE memory_operations ADD COLUMN evidence_json TEXT`);
  } catch {
    // column already exists
  }
  migrateExpectedNoteTitles(database);
  migrateExistingNoteVersions(database);
  migrateLegacyUpdatedNoteVersions(database);
  scrubDeletedNoteVersionPayloads(database);
  database.exec(`
    UPDATE note_chunks SET anchor_id = id WHERE anchor_id IS NULL OR anchor_id = '';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_note_chunks_anchor_id ON note_chunks(anchor_id);
  `);

  if (tryLoadSqliteVec(database).available) {
    ensureVecChunksSchema(database, embeddingDim);
    ensureChatArchiveVectorSchema(database, embeddingDim);
  }
}

function scrubDeletedNoteVersionPayloads(database: Database.Database): void {
  const migrationName = 'scrub_deleted_note_version_payloads_v1';
  const applied = database.prepare<[string], { name: string }>(`
    SELECT name FROM schema_migrations WHERE name = ?
  `).get(migrationName);
  if (applied) return;

  database.transaction(() => {
    database.exec(`
      UPDATE note_versions
      SET
        lifecycle_status = CASE
          WHEN operation = 'delete' THEN 'deleted'
          ELSE 'expired'
        END,
        source_name = NULL,
        tags = '[]',
        content_markdown = '',
        audio_path = NULL,
        audio_length = NULL,
        transcript = NULL,
        published_at = NULL,
        note_created_at = created_at,
        note_updated_at = created_at
      WHERE NOT EXISTS (
        SELECT 1 FROM notes WHERE notes.id = note_versions.note_id
      );
    `);
    database.prepare(`
      INSERT INTO schema_migrations (name, applied_at) VALUES (?, CURRENT_TIMESTAMP)
    `).run(migrationName);
  })();
}

function migrateExistingNoteVersions(database: Database.Database): void {
  database.exec(`
    INSERT INTO note_versions (
      id, note_id, version_number, lifecycle_status, operation,
      note_type, source_type, source_name, note_status, title, tags,
      content_markdown, audio_path, audio_length, transcript, published_at,
      note_created_at, note_updated_at, created_at
    )
    SELECT
      lower(hex(randomblob(16))), notes.id, 1, 'active', 'create',
      notes.note_type, notes.source_type, notes.source_name, notes.status,
      notes.title, notes.tags, notes.content_markdown, notes.audio_path,
      notes.audio_length, notes.transcript, notes.published_at,
      notes.created_at, notes.updated_at, notes.created_at
    FROM notes
    WHERE NOT EXISTS (
      SELECT 1 FROM note_versions WHERE note_versions.note_id = notes.id
    );
  `);
}

function migrateLegacyUpdatedNoteVersions(database: Database.Database): void {
  const migrationName = 'backfill_updated_note_timeline_v1';
  const applied = database.prepare<[string], { name: string }>(`
    SELECT name FROM schema_migrations WHERE name = ?
  `).get(migrationName);
  if (applied) return;

  database.transaction(() => {
    database.exec(`
      UPDATE note_versions
      SET lifecycle_status = 'expired'
      WHERE lifecycle_status = 'active'
        AND operation = 'create'
        AND version_number = 1
        AND note_id IN (
          SELECT notes.id
          FROM notes
          WHERE notes.updated_at <> notes.created_at
            AND (
              SELECT COUNT(*) FROM note_versions
              WHERE note_versions.note_id = notes.id
            ) = 1
        );

      INSERT INTO note_versions (
        id, note_id, version_number, lifecycle_status, operation,
        note_type, source_type, source_name, note_status, title, tags,
        content_markdown, audio_path, audio_length, transcript, published_at,
        note_created_at, note_updated_at, created_at
      )
      SELECT
        lower(hex(randomblob(16))), notes.id, 2, 'active', 'update',
        notes.note_type, notes.source_type, notes.source_name, notes.status,
        notes.title, notes.tags, notes.content_markdown, notes.audio_path,
        notes.audio_length, notes.transcript, notes.published_at,
        notes.created_at, notes.updated_at, notes.updated_at
      FROM notes
      WHERE notes.updated_at <> notes.created_at
        AND EXISTS (
          SELECT 1 FROM note_versions
          WHERE note_versions.note_id = notes.id
            AND note_versions.version_number = 1
            AND note_versions.operation = 'create'
            AND note_versions.lifecycle_status = 'expired'
        )
        AND (
          SELECT COUNT(*) FROM note_versions
          WHERE note_versions.note_id = notes.id
        ) = 1;
    `);
    database.prepare(`
      INSERT INTO schema_migrations (name, applied_at) VALUES (?, CURRENT_TIMESTAMP)
    `).run(migrationName);
  })();
}

function migrateExpectedNoteTitles(database: Database.Database): void {
  const cases = database.prepare<unknown[], {
    id: string;
    expected_note_ids_json: string;
    expected_note_titles_json: string;
  }>(`
    SELECT id, expected_note_ids_json, expected_note_titles_json
    FROM evaluation_cases
  `).all();
  const findNote = database.prepare<[string], { title: string }>(`SELECT title FROM notes WHERE id = ?`);
  const updateCase = database.prepare(`
    UPDATE evaluation_cases SET expected_note_titles_json = ? WHERE id = ?
  `);

  database.transaction(() => {
    for (const item of cases) {
      if (parseStringArray(item.expected_note_titles_json).length) continue;
      const legacyIds = parseStringArray(item.expected_note_ids_json);
      if (!legacyIds.length) continue;
      const titles = Array.from(new Set(legacyIds.map((id) => findNote.get(id)?.title ?? id)));
      updateCase.run(JSON.stringify(titles), item.id);
    }
  })();
}

function parseStringArray(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.map(String).map((item) => item.trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function ensureVecChunksSchema(database: Database.Database, embeddingDim: number): void {
  const existing = database.prepare<unknown[], { sql: string }>(`
    SELECT sql FROM sqlite_master WHERE name = 'vec_chunks'
  `).get();
  const expectedColumn = `embedding float[${embeddingDim}]`;

  if (existing && !existing.sql.includes(expectedColumn)) {
    database.exec(`
      DROP TABLE vec_chunks;
      UPDATE note_chunks
      SET vector_rowid = NULL, embedding_model = NULL, embedding_dim = NULL;
      UPDATE note_index_status
      SET embedding_model = NULL, embedding_dim = NULL;
    `);
  }

  database.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS vec_chunks USING vec0(
      embedding float[${embeddingDim}]
    );
  `);
}

function ensureChatArchiveVectorSchema(database: Database.Database, embeddingDim: number): void {
  ensureChatArchiveVectorTable(
    database,
    'vec_chat_session_topics',
    'topic_vector_rowid',
    'topic_embedding_model',
    'topic_embedding_dim',
    embeddingDim,
  );
  ensureChatArchiveVectorTable(
    database,
    'vec_chat_session_topic_summaries',
    'summary_vector_rowid',
    'summary_embedding_model',
    'summary_embedding_dim',
    embeddingDim,
  );

  database.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_chat_session_topics_delete_vectors
    AFTER DELETE ON chat_session_topics
    BEGIN
      DELETE FROM vec_chat_session_topics WHERE rowid = OLD.topic_vector_rowid;
      DELETE FROM vec_chat_session_topic_summaries WHERE rowid = OLD.summary_vector_rowid;
    END;
  `);
}

function ensureChatArchiveVectorTable(
  database: Database.Database,
  tableName: string,
  rowIdColumn: string,
  modelColumn: string,
  dimensionColumn: string,
  embeddingDim: number,
): void {
  const existing = database.prepare<unknown[], { sql: string }>(`
    SELECT sql FROM sqlite_master WHERE name = ?
  `).get(tableName);
  const expectedColumn = `embedding float[${embeddingDim}]`;

  if (existing && !existing.sql.includes(expectedColumn)) {
    database.exec(`DROP TABLE ${tableName}`);
    database.exec(`
      UPDATE chat_session_topics
      SET ${rowIdColumn} = NULL, ${modelColumn} = NULL, ${dimensionColumn} = NULL
    `);
  }

  database.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS ${tableName} USING vec0(
      embedding float[${embeddingDim}]
    )
  `);
}

export function resetDatabaseForTesting() {
  if (db) {
    db.close();
    db = null;
  }
}
