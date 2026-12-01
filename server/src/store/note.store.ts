import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { getNoteDatabase } from '../store/database';
import { normalizeLocalDateTime, nowLocalIsoString } from '../common/time';

export type NoteStatus = 'draft' | 'polishing' | 'active' | 'failed';
export type NoteType = 'text' | 'voice';
export type SourceType = 'user' | 'imported';
export type NoteSortBy = 'createdAt' | 'updatedAt';
export type NoteSortDirection = 'asc' | 'desc';

export interface NoteTypeCounts {
  text: number;
  voice: number;
}

export interface NoteRecord {
  id: string;
  note_type: NoteType;
  source_type: SourceType;
  source_name: string | null;
  status: NoteStatus;
  title: string;
  tags: string;
  content_markdown: string;
  audio_path: string | null;
  audio_length: number | null;
  transcript: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateNoteInput {
  id?: string;
  note_type: NoteType;
  source_type: SourceType;
  source_name?: string | null;
  status: NoteStatus;
  title: string;
  tags: string;
  content_markdown: string;
  audio_path?: string | null;
  audio_length?: number | null;
  transcript?: string | null;
  published_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface UpdateNoteInput {
  note_type?: NoteType;
  source_type?: SourceType;
  source_name?: string | null;
  status?: NoteStatus;
  title?: string;
  tags?: string;
  content_markdown?: string;
  audio_path?: string | null;
  audio_length?: number | null;
  transcript?: string | null;
  published_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

@Injectable()
export class NoteStore {
  private db() {
    return getNoteDatabase();
  }

  listActive(opts: { limit?: number; offset?: number } = {}): NoteRecord[] {
    const limit = opts.limit ?? 50;
    const offset = opts.offset ?? 0;
    const stmt = this.db().prepare<unknown[], NoteRecord>(`
      SELECT * FROM notes
      WHERE status = 'active'
      ORDER BY updated_at DESC
      LIMIT ? OFFSET ?
    `);
    return stmt.all(limit, offset);
  }

  countActive(): number {
    const row = this.db().prepare<unknown[], { count: number }>(`
      SELECT COUNT(*) as count FROM notes WHERE status = 'active'
    `).get();
    return row?.count ?? 0;
  }

  findImportedByTitle(title: string): NoteRecord | undefined {
    const stmt = this.db().prepare<[string], NoteRecord>(`
      SELECT * FROM notes
      WHERE source_type = 'imported' AND title = ?
      ORDER BY updated_at DESC
      LIMIT 1
    `);
    return stmt.get(title);
  }

  searchActive(query: string, opts: { limit?: number; offset?: number } = {}): NoteRecord[] {
    const limit = opts.limit ?? 20;
    const offset = opts.offset ?? 0;
    const pattern = `%${query}%`;
    const stmt = this.db().prepare<unknown[], NoteRecord>(`
      SELECT * FROM notes
      WHERE status = 'active'
        AND (title LIKE ? OR tags LIKE ? OR content_markdown LIKE ?)
      ORDER BY updated_at DESC
      LIMIT ? OFFSET ?
    `);
    return stmt.all(pattern, pattern, pattern, limit, offset);
  }

  countSearchActive(query: string): number {
    const pattern = `%${query}%`;
    const row = this.db().prepare<unknown[], { count: number }>(`
      SELECT COUNT(*) as count FROM notes
      WHERE status = 'active'
        AND (title LIKE ? OR tags LIKE ? OR content_markdown LIKE ?)
    `).get(pattern, pattern, pattern);
    return row?.count ?? 0;
  }

  getById(id: string): NoteRecord | undefined {
    const stmt = this.db().prepare<string[], NoteRecord>(`
      SELECT * FROM notes WHERE id = ?
    `);
    return stmt.get(id);
  }

  create(input: CreateNoteInput): NoteRecord {
    const now = nowLocalIsoString();
    const record: NoteRecord = {
      id: input.id ?? randomUUID(),
      note_type: input.note_type,
      source_type: input.source_type,
      source_name: input.source_name ?? null,
      status: input.status,
      title: input.title,
      tags: input.tags,
      content_markdown: input.content_markdown,
      audio_path: input.audio_path ?? null,
      audio_length: input.audio_length ?? null,
      transcript: input.transcript ?? null,
      published_at: normalizeLocalDateTime(input.published_at),
      created_at: normalizeLocalDateTime(input.created_at) ?? now,
      updated_at: normalizeLocalDateTime(input.updated_at) ?? now,
    };

    const stmt = this.db().prepare(`
      INSERT INTO notes (
        id, note_type, source_type, source_name, status, title, tags,
        content_markdown, audio_path, audio_length, transcript, published_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      record.id,
      record.note_type,
      record.source_type,
      record.source_name,
      record.status,
      record.title,
      record.tags,
      record.content_markdown,
      record.audio_path,
      record.audio_length,
      record.transcript,
      record.published_at,
      record.created_at,
      record.updated_at,
    );
    return record;
  }

  update(id: string, input: UpdateNoteInput): NoteRecord | undefined {
    const existing = this.getById(id);
    if (!existing) return undefined;

    const now = nowLocalIsoString();
    const record: NoteRecord = {
      ...existing,
      ...(input.note_type !== undefined && { note_type: input.note_type }),
      ...(input.source_type !== undefined && { source_type: input.source_type }),
      ...(input.source_name !== undefined && { source_name: input.source_name }),
      ...(input.status !== undefined && { status: input.status }),
      ...(input.title !== undefined && { title: input.title }),
      ...(input.tags !== undefined && { tags: input.tags }),
      ...(input.content_markdown !== undefined && { content_markdown: input.content_markdown }),
      ...(input.audio_path !== undefined && { audio_path: input.audio_path }),
      ...(input.audio_length !== undefined && { audio_length: input.audio_length }),
      ...(input.transcript !== undefined && { transcript: input.transcript }),
      ...(input.published_at !== undefined && {
        published_at: normalizeLocalDateTime(input.published_at),
      }),
      ...(input.created_at !== undefined && {
        created_at:
          normalizeLocalDateTime(input.created_at) ?? existing.created_at,
      }),
      updated_at: normalizeLocalDateTime(input.updated_at) ?? now,
    };

    const stmt = this.db().prepare(`
      UPDATE notes SET
        note_type = ?,
        source_type = ?,
        source_name = ?,
        status = ?,
        title = ?,
        tags = ?,
        content_markdown = ?,
        audio_path = ?,
        audio_length = ?,
        transcript = ?,
        published_at = ?,
        created_at = ?,
        updated_at = ?
      WHERE id = ?
    `);
    stmt.run(
      record.note_type,
      record.source_type,
      record.source_name,
      record.status,
      record.title,
      record.tags,
      record.content_markdown,
      record.audio_path,
      record.audio_length,
      record.transcript,
      record.published_at,
      record.created_at,
      record.updated_at,
      id,
    );
    return record;
  }

  delete(id: string): boolean {
    const stmt = this.db().prepare(`
      DELETE FROM notes WHERE id = ?
    `);
    const result = stmt.run(id);
    return result.changes > 0;
  }

  listAll(opts: {
    limit?: number;
    offset?: number;
    noteType?: NoteType;
    sortBy?: NoteSortBy;
    sortDirection?: NoteSortDirection;
  } = {}): NoteRecord[] {
    const limit = opts.limit ?? 50;
    const offset = opts.offset ?? 0;
    const sortColumn = opts.sortBy === 'createdAt' ? 'created_at' : 'updated_at';
    const sortDirection = opts.sortDirection === 'asc' ? 'ASC' : 'DESC';
    const whereClause = opts.noteType
      ? "WHERE status = 'active' AND note_type = ?"
      : "WHERE status = 'active'";
    const orderClause = opts.sortBy
      ? `${sortColumn} ${sortDirection}, id ${sortDirection}`
      : `CASE WHEN source_type = 'user' THEN 0 ELSE 1 END, updated_at DESC, id DESC`;
    const stmt = this.db().prepare<unknown[], NoteRecord>(`
      SELECT * FROM notes
      ${whereClause}
      ORDER BY ${orderClause}
      LIMIT ? OFFSET ?
    `);
    return opts.noteType
      ? stmt.all(opts.noteType, limit, offset)
      : stmt.all(limit, offset);
  }

  countAll(): number {
    const row = this.db().prepare<unknown[], { count: number }>(`
      SELECT COUNT(*) as count FROM notes WHERE status = 'active'
    `).get();
    return row?.count ?? 0;
  }

  countByType(): NoteTypeCounts {
    const rows = this.db().prepare<unknown[], { note_type: NoteType; count: number }>(`
      SELECT note_type, COUNT(*) as count
      FROM notes
      WHERE status = 'active'
      GROUP BY note_type
    `).all();
    return rows.reduce<NoteTypeCounts>((counts, row) => {
      counts[row.note_type] = row.count;
      return counts;
    }, { text: 0, voice: 0 });
  }

  listCreatedOn(date: string): NoteRecord[] {
    return this.db().prepare<[string], NoteRecord>(`
      SELECT * FROM notes
      WHERE status = 'active' AND substr(created_at, 1, 10) = ?
      ORDER BY created_at DESC, id DESC
    `).all(date);
  }
}
