import { Injectable, Logger } from '@nestjs/common';
import { getNoteDatabase } from './database';
import { nowLocalIsoString } from '../common/time';
import { getSqliteVecStatus, vectorToBuffer } from './sqlite-vec';
import { NoteRecord } from './note.store';

export type NoteIndexStatus = 'pending' | 'ready' | 'ready_without_vector' | 'skipped' | 'failed';

export interface PersistedChunkInput {
  id: string;
  noteId: string;
  chunkIndex: number;
  anchorId: string;
  startOffset: number | null;
  endOffset: number | null;
  content: string;
  metadataJson: string;
  contentHash: string;
  title: string;
  tags: string;
  ftsTitle: string;
  ftsTags: string;
  ftsContent: string;
  embedding?: number[];
  embeddingModel?: string;
  embeddingDim?: number;
}

export interface NoteChunkRecord {
  id: string;
  note_id: string;
  chunk_index: number;
  anchor_id: string;
  start_offset: number | null;
  end_offset: number | null;
  content: string;
  metadata_json: string;
  content_hash: string;
  embedding_model: string | null;
  embedding_dim: number | null;
  vector_rowid: number | null;
  created_at: string;
  updated_at: string;
}

export interface NoteIndexStatusRecord {
  note_id: string;
  status: NoteIndexStatus;
  error: string | null;
  chunk_count: number;
  embedding_model: string | null;
  embedding_dim: number | null;
  indexed_at: string | null;
  updated_at: string;
}

export interface IndexedChunkSearchResult extends NoteChunkRecord {
  score: number;
  distance?: number;
}

@Injectable()
export class NoteIndexStore {
  private readonly logger = new Logger(NoteIndexStore.name);

  private db() {
    return getNoteDatabase();
  }

  isVectorAvailable(): boolean {
    return getSqliteVecStatus().available && this.hasVecChunksTable();
  }

  replaceNoteIndex(noteId: string, chunks: PersistedChunkInput[], status: NoteIndexStatus): void {
    this.replaceNoteTextIndex(noteId, chunks, status);
    if (chunks.some((chunk) => chunk.embedding)) {
      this.replaceNoteVectors(noteId, chunks, status);
    }
  }

  replaceNoteTextIndex(
    noteId: string,
    chunks: PersistedChunkInput[],
    status: NoteIndexStatus,
    error: string | null = null,
  ): void {
    const now = nowLocalIsoString();
    const db = this.db();

    const transaction = db.transaction(() => {
      this.clearNoteIndexRows(noteId);

      const insertChunk = db.prepare(`
        INSERT INTO note_chunks (
          id, note_id, chunk_index, anchor_id, start_offset, end_offset,
          content, metadata_json, content_hash,
          embedding_model, embedding_dim, vector_rowid, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertFts = db.prepare(`
        INSERT INTO note_fts (chunk_id, note_id, title, tags, content)
        VALUES (?, ?, ?, ?, ?)
      `);

      for (const chunk of chunks) {
        insertChunk.run(
          chunk.id,
          noteId,
          chunk.chunkIndex,
          chunk.anchorId,
          chunk.startOffset,
          chunk.endOffset,
          chunk.content,
          chunk.metadataJson,
          chunk.contentHash,
          null,
          null,
          null,
          now,
          now,
        );
        insertFts.run(chunk.id, noteId, chunk.ftsTitle, chunk.ftsTags, chunk.ftsContent);
      }

      this.upsertStatusRows({
        noteId,
        status,
        error,
        chunkCount: chunks.length,
        embeddingModel: null,
        embeddingDim: null,
        indexedAt: now,
        updatedAt: now,
      });
    });

    transaction();
    this.logger.log(JSON.stringify({
      event: 'note_text_index_persisted',
      noteId,
      status,
      chunkCount: chunks.length,
    }));
  }

  replaceNoteVectors(noteId: string, chunks: PersistedChunkInput[], status: NoteIndexStatus): void {
    if (!this.isVectorAvailable()) {
      return;
    }

    const now = nowLocalIsoString();
    const db = this.db();
    const vectorChunks = chunks.filter((chunk) => chunk.embedding);

    const transaction = db.transaction(() => {
      this.clearNoteVectorRows(noteId);

      const insertVec = db.prepare('INSERT INTO vec_chunks(embedding) VALUES (?)');
      const updateChunk = db.prepare(`
        UPDATE note_chunks
        SET vector_rowid = ?, embedding_model = ?, embedding_dim = ?, updated_at = ?
        WHERE id = ? AND note_id = ?
      `);

      for (const chunk of vectorChunks) {
        const result = insertVec.run(vectorToBuffer(chunk.embedding ?? []));
        updateChunk.run(
          Number(result.lastInsertRowid),
          chunk.embeddingModel ?? null,
          chunk.embeddingDim ?? null,
          now,
          chunk.id,
          noteId,
        );
      }

      this.upsertStatusRows({
        noteId,
        status,
        error: null,
        chunkCount: this.countChunksByNoteId(noteId),
        embeddingModel: vectorChunks[0]?.embeddingModel ?? null,
        embeddingDim: vectorChunks[0]?.embeddingDim ?? null,
        indexedAt: now,
        updatedAt: now,
      });
    });

    transaction();
    this.logger.log(JSON.stringify({
      event: 'note_vector_index_persisted',
      noteId,
      status,
      vectorCount: vectorChunks.length,
      vectorAvailable: this.isVectorAvailable(),
    }));
  }


  updateNoteIndexMetadata(note: NoteRecord): void {
    const now = nowLocalIsoString();
    const tags = JSON.parse(note.tags || '[]') as string[];
    const db = this.db();
    const chunks = this.listChunksByNoteId(note.id);
    if (chunks.length === 0) {
      return;
    }

    const transaction = db.transaction(() => {
      const updateChunk = db.prepare(`
        UPDATE note_chunks
        SET metadata_json = ?, updated_at = ?
        WHERE id = ? AND note_id = ?
      `);
      const updateFts = db.prepare(`
        UPDATE note_fts
        SET title = ?, tags = ?
        WHERE chunk_id = ? AND note_id = ?
      `);

      for (const chunk of chunks) {
        const metadata = JSON.parse(chunk.metadata_json) as Record<string, unknown>;
        metadata.title = note.title;
        metadata.tags = tags;
        metadata.publishedAt = note.published_at;
        updateChunk.run(JSON.stringify(metadata), now, chunk.id, note.id);
        updateFts.run(note.title, note.tags, chunk.id, note.id);
      }

      const existing = this.getStatus(note.id);
      if (existing) {
        this.upsertStatusRows({
          noteId: note.id,
          status: existing.status,
          error: existing.error,
          chunkCount: existing.chunk_count,
          embeddingModel: existing.embedding_model,
          embeddingDim: existing.embedding_dim,
          indexedAt: existing.indexed_at,
          updatedAt: now,
        });
      }
    });

    transaction();
    this.logger.log(JSON.stringify({
      event: 'note_index_metadata_updated',
      noteId: note.id,
      chunkCount: chunks.length,
    }));
  }

  clearNoteIndex(noteId: string, status: NoteIndexStatus = 'skipped', error: string | null = null): void {
    const now = nowLocalIsoString();
    const db = this.db();
    const transaction = db.transaction(() => {
      this.clearNoteIndexRows(noteId);
      this.upsertStatusRows({
        noteId,
        status,
        error,
        chunkCount: 0,
        embeddingModel: null,
        embeddingDim: null,
        indexedAt: status === 'skipped' ? now : null,
        updatedAt: now,
      });
    });
    transaction();
    this.logger.log(JSON.stringify({
      event: 'note_index_rows_cleared',
      noteId,
      status,
      error,
    }));
  }

  deleteNoteIndex(noteId: string): void {
    const db = this.db();
    const transaction = db.transaction(() => {
      this.clearNoteIndexRows(noteId);
      db.prepare('DELETE FROM note_index_status WHERE note_id = ?').run(noteId);
    });
    transaction();
    this.logger.log(JSON.stringify({
      event: 'note_index_deleted',
      noteId,
    }));
  }

  markPending(noteId: string, reason: string): void {
    const now = nowLocalIsoString();
    const existing = this.getStatus(noteId);
    this.upsertStatusRows({
      noteId,
      status: 'pending',
      error: reason,
      chunkCount: existing?.chunk_count ?? 0,
      embeddingModel: existing?.embedding_model ?? null,
      embeddingDim: existing?.embedding_dim ?? null,
      indexedAt: existing?.indexed_at ?? null,
      updatedAt: now,
    });
    this.logger.log(JSON.stringify({
      event: 'note_index_status_pending',
      noteId,
      reason,
      previousStatus: existing?.status ?? null,
      previousChunkCount: existing?.chunk_count ?? 0,
    }));
  }

  markFailed(noteId: string, error: string): void {
    const now = nowLocalIsoString();
    const existing = this.getStatus(noteId);
    this.upsertStatusRows({
      noteId,
      status: 'failed',
      error,
      chunkCount: existing?.chunk_count ?? 0,
      embeddingModel: existing?.embedding_model ?? null,
      embeddingDim: existing?.embedding_dim ?? null,
      indexedAt: existing?.indexed_at ?? null,
      updatedAt: now,
    });
    this.logger.warn(JSON.stringify({
      event: 'note_index_status_failed',
      noteId,
      error,
      previousStatus: existing?.status ?? null,
    }));
  }

  listChunksByNoteId(noteId: string): NoteChunkRecord[] {
    return this.db().prepare<string[], NoteChunkRecord>(`
      SELECT * FROM note_chunks WHERE note_id = ? ORDER BY chunk_index ASC
    `).all(noteId);
  }

  countChunksByNoteId(noteId: string): number {
    const row = this.db().prepare<string[], { count: number }>(`
      SELECT COUNT(*) AS count FROM note_chunks WHERE note_id = ?
    `).get(noteId);
    return row?.count ?? 0;
  }

  getStatus(noteId: string): NoteIndexStatusRecord | undefined {
    return this.db().prepare<string[], NoteIndexStatusRecord>(`
      SELECT * FROM note_index_status WHERE note_id = ?
    `).get(noteId);
  }

  searchFts(query: string, limit = 10, noteIds?: string[]): IndexedChunkSearchResult[] {
    const filter = this.buildNoteIdFilter(noteIds, 'c.note_id');
    return this.db().prepare<unknown[], IndexedChunkSearchResult>(`
      SELECT c.*, bm25(note_fts) AS score
      FROM note_fts
      JOIN note_chunks c ON c.id = note_fts.chunk_id
      WHERE note_fts MATCH ?${filter.sql}
      ORDER BY score ASC
      LIMIT ?
    `).all(query, ...filter.params, limit);
  }

  searchVector(
    embedding: number[],
    limit = 10,
    noteIds?: string[],
    maxDistance?: number,
  ): IndexedChunkSearchResult[] {
    if (!this.isVectorAvailable()) {
      return [];
    }

    const filter = this.buildNoteIdFilter(noteIds, 'c.note_id');
    const chunks = this.db().prepare<unknown[], IndexedChunkSearchResult>(`
      SELECT c.*, v.distance AS score, v.distance AS distance
      FROM vec_chunks v
      JOIN note_chunks c ON c.vector_rowid = v.rowid
      WHERE v.embedding MATCH ? AND k = ?${filter.sql}
      ORDER BY v.distance ASC
    `).all(vectorToBuffer(embedding), limit, ...filter.params);

    if (maxDistance === undefined) {
      return chunks;
    }

    return chunks.filter((chunk) => chunk.score <= maxDistance);
  }

  getChunksByIds(chunkIds: string[]): NoteChunkRecord[] {
    if (chunkIds.length === 0) return [];
    const placeholders = chunkIds.map(() => '?').join(',');
    return this.db().prepare<string[], NoteChunkRecord>(`
      SELECT * FROM note_chunks WHERE id IN (${placeholders})
    `).all(...chunkIds);
  }

  listNeighborChunks(noteId: string, chunkIndex: number): NoteChunkRecord[] {
    return this.db().prepare<[string, number, number], NoteChunkRecord>(`
      SELECT * FROM note_chunks
      WHERE note_id = ? AND chunk_index BETWEEN ? AND ?
      ORDER BY chunk_index ASC
    `).all(noteId, Math.max(0, chunkIndex - 1), chunkIndex + 1);
  }

  private buildNoteIdFilter(noteIds: string[] | undefined, column: string): { sql: string; params: string[] } {
    const ids = (noteIds ?? []).filter(Boolean);
    if (ids.length === 0) {
      return { sql: '', params: [] };
    }
    return {
      sql: ` AND ${column} IN (${ids.map(() => '?').join(',')})`,
      params: ids,
    };
  }

  private clearNoteVectorRows(noteId: string): void {
    const db = this.db();
    const rows = db.prepare<string[], { vector_rowid: number | null }>(`
      SELECT vector_rowid FROM note_chunks WHERE note_id = ? AND vector_rowid IS NOT NULL
    `).all(noteId);

    if (this.isVectorAvailable()) {
      const deleteVec = db.prepare('DELETE FROM vec_chunks WHERE rowid = ?');
      for (const row of rows) {
        if (row.vector_rowid !== null) {
          deleteVec.run(row.vector_rowid);
        }
      }
    }

    db.prepare(`
      UPDATE note_chunks
      SET vector_rowid = NULL, embedding_model = NULL, embedding_dim = NULL
      WHERE note_id = ?
    `).run(noteId);
  }

  private clearNoteIndexRows(noteId: string): void {
    const db = this.db();
    this.clearNoteVectorRows(noteId);
    db.prepare('DELETE FROM note_fts WHERE note_id = ?').run(noteId);
    db.prepare('DELETE FROM note_chunks WHERE note_id = ?').run(noteId);
  }

  private upsertStatusRows(input: {
    noteId: string;
    status: NoteIndexStatus;
    error: string | null;
    chunkCount: number;
    embeddingModel: string | null;
    embeddingDim: number | null;
    indexedAt: string | null;
    updatedAt: string;
  }): void {
    this.db().prepare(`
      INSERT INTO note_index_status (
        note_id, status, error, chunk_count, embedding_model, embedding_dim, indexed_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(note_id) DO UPDATE SET
        status = excluded.status,
        error = excluded.error,
        chunk_count = excluded.chunk_count,
        embedding_model = excluded.embedding_model,
        embedding_dim = excluded.embedding_dim,
        indexed_at = excluded.indexed_at,
        updated_at = excluded.updated_at
    `).run(
      input.noteId,
      input.status,
      input.error,
      input.chunkCount,
      input.embeddingModel,
      input.embeddingDim,
      input.indexedAt,
      input.updatedAt,
    );
  }

  private hasVecChunksTable(): boolean {
    const row = this.db().prepare<unknown[], { name: string }>(`
      SELECT name FROM sqlite_master WHERE name = 'vec_chunks'
    `).get();
    return Boolean(row);
  }
}
