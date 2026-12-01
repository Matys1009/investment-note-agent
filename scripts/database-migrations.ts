import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { getDatabase, initializeDatabase, resetDatabaseForTesting } from '../server/src/store/database';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function tableExists(name: string): boolean {
  const row = getDatabase().prepare<[string], { name: string }>(`
    SELECT name FROM sqlite_master WHERE name = ?
  `).get(name);
  return Boolean(row);
}

function columnsFor(tableName: string): string[] {
  return getDatabase()
    .prepare<unknown[], { name: string }>(`PRAGMA table_info(${tableName})`)
    .all()
    .map((row) => row.name);
}

function assertColumns(tableName: string, expectedColumns: string[]): void {
  const columns = columnsFor(tableName);
  for (const column of expectedColumns) {
    assert(columns.includes(column), `${tableName}.${column} should exist`);
  }
}

function assertIndexExists(name: string): void {
  const row = getDatabase().prepare<[string], { name: string }>(`
    SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?
  `).get(name);
  assert(row, `${name} index should exist`);
}

function main() {
  const dir = mkdtempSync(join(tmpdir(), 'db-check-'));
  const dbPath = join(dir, 'app.db');

  try {
    initializeDatabase(dbPath);
    getDatabase();

    for (const table of [
      'notes',
      'skills',
      'note_chunks',
      'note_fts',
      'note_index_status',
      'evaluation_case_executions',
      'dataset_versions',
      'dataset_version_switches',
    ]) {
      assert(tableExists(table), `${table} table should exist`);
    }

    assertColumns('notes', [
      'id',
      'note_type',
      'source_type',
      'source_name',
      'status',
      'title',
      'tags',
      'content_markdown',
      'audio_path',
      'transcript',
      'published_at',
      'created_at',
      'updated_at',
    ]);
    assertColumns('skills', ['id', 'name', 'description', 'prompt', 'created_at']);
    assertColumns('note_chunks', [
      'id',
      'note_id',
      'chunk_index',
      'anchor_id',
      'start_offset',
      'end_offset',
      'content',
      'metadata_json',
      'content_hash',
      'embedding_model',
      'embedding_dim',
      'vector_rowid',
      'created_at',
      'updated_at',
    ]);
    assertColumns('note_index_status', [
      'note_id',
      'status',
      'error',
      'chunk_count',
      'embedding_model',
      'embedding_dim',
      'indexed_at',
      'updated_at',
    ]);
    assertColumns('evaluation_case_executions', [
      'id', 'case_id', 'question', 'answer', 'contexts_json', 'citations_json', 'scores_json',
      'aggregate_score', 'execution_status', 'quality_status', 'error', 'latency_ms', 'created_at',
    ]);
    assertColumns('evaluation_cases', [
      'id', 'question', 'ground_truth', 'expected_keywords_json', 'expected_note_ids_json',
      'expected_note_titles_json', 'must_mention_json', 'should_not_mention_json', 'tags_json',
      'created_at', 'updated_at',
    ]);
    assertColumns('dataset_versions', [
      'id', 'name', 'description', 'version_type', 'status', 'snapshot_path', 'schema_version',
      'note_count', 'active_note_count', 'content_hash', 'state_hash', 'snapshot_scope',
      'file_size_bytes', 'error',
      'created_at', 'completed_at',
    ]);
    assertColumns('dataset_version_switches', [
      'id', 'version_id', 'safety_version_id', 'status', 'stage', 'error',
      'created_at', 'completed_at',
    ]);

    assertIndexExists('idx_notes_status_updated');
    assertIndexExists('idx_note_chunks_note_id');
    assertIndexExists('idx_note_chunks_anchor_id');
    assertIndexExists('idx_note_chunks_note_index');
    assertIndexExists('idx_note_chunks_vector_rowid');
    assertIndexExists('idx_evaluation_case_executions_case_created');
    assertIndexExists('idx_dataset_versions_created');
    assertIndexExists('idx_dataset_version_switches_created');

    const vecTable = tableExists('vec_chunks');
    if (vecTable) {
      assertColumns('vec_chunks', ['embedding']);
    }

    getDatabase().prepare(`
      INSERT INTO notes (
        id, note_type, source_type, status, title, tags, content_markdown, created_at, updated_at
      ) VALUES (?, 'text', 'user', 'active', ?, '[]', '', ?, ?)
    `).run('legacy-note-id', '旧评测笔记标题', '2026-07-11 00:00:00', '2026-07-11 00:00:00');
    getDatabase().prepare(`
      INSERT INTO evaluation_cases (
        id, question, expected_note_ids_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?)
    `).run(
      'legacy-evaluation-case',
      '旧评测用例能否迁移？',
      JSON.stringify(['legacy-note-id']),
      '2026-07-11 00:00:00',
      '2026-07-11 00:00:00',
    );

    resetDatabaseForTesting();
    initializeDatabase(dbPath);
    getDatabase();
    assert(tableExists('notes'), 'schema initialization should be idempotent');
    const migrated = getDatabase().prepare<unknown[], { expected_note_titles_json: string }>(`
      SELECT expected_note_titles_json FROM evaluation_cases WHERE id = 'legacy-evaluation-case'
    `).get();
    assert(
      migrated?.expected_note_titles_json === JSON.stringify(['旧评测笔记标题']),
      'legacy expected note ids should migrate to note titles',
    );

    console.log(`database schema check passed${vecTable ? ' with sqlite-vec' : ' without sqlite-vec'}`);
  } finally {
    resetDatabaseForTesting();
    rmSync(dir, { recursive: true, force: true });
  }
}

main();
