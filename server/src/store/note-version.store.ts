import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { nowLocalIsoString, toLocalIsoString } from '../common/time';
import { getNoteDatabase } from './database';
import type { NoteRecord } from './note.store';

export type NoteVersionLifecycleStatus = 'active' | 'expired' | 'deleted';
export type NoteVersionOperation = 'create' | 'update' | 'delete';

export interface NoteVersionRecord {
  id: string;
  note_id: string;
  version_number: number;
  lifecycle_status: NoteVersionLifecycleStatus;
  operation: NoteVersionOperation;
  note_type: NoteRecord['note_type'];
  source_type: NoteRecord['source_type'];
  source_name: string | null;
  note_status: NoteRecord['status'];
  title: string;
  tags: string;
  content_markdown: string;
  audio_path: string | null;
  audio_length: number | null;
  transcript: string | null;
  published_at: string | null;
  note_created_at: string;
  note_updated_at: string;
  created_at: string;
}

export interface NoteTimelineItem {
  id: string;
  noteId: string;
  versionNumber: number;
  action: NoteVersionOperation;
  lifecycleStatus: NoteVersionLifecycleStatus;
  noteDeleted: boolean;
  noteTitle: string;
  occurredAt: string;
}

export interface NoteEventRecallItem extends NoteTimelineItem {
  tags: string;
}

export interface NoteActivityDay {
  date: string;
  count: number;
}

export interface NoteCalendarActivityRecord extends NoteRecord {
  activity_action: 'create' | 'update';
  activity_at: string;
  note_deleted: number;
}

interface NoteTimelineRecord extends NoteVersionRecord {
  note_deleted: number;
}

function normalizeOccurredBoundary(value: string | undefined, endOfDay: boolean): string | undefined {
  if (!value) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return toLocalIsoString(`${value} ${endOfDay ? '23:59:59' : '00:00:00'}`);
  }
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(value)) {
    return toLocalIsoString(value);
  }
  return value;
}

@Injectable()
export class NoteVersionStore {
  private db() {
    return getNoteDatabase();
  }

  recordCreate(note: NoteRecord): NoteVersionRecord {
    return this.record(note, 'create', note.created_at);
  }

  recordUpdate(note: NoteRecord): NoteVersionRecord {
    return this.record(note, 'update', note.updated_at);
  }

  recordDelete(note: NoteRecord): NoteVersionRecord {
    const occurredAt = nowLocalIsoString();
    const database = this.db();
    return database.transaction(() => {
      const last = database.prepare<[string], { version_number: number }>(`
        SELECT version_number FROM note_versions
        WHERE note_id = ?
        ORDER BY version_number DESC
        LIMIT 1
      `).get(note.id);
      const versionNumber = (last?.version_number ?? 0) + 1;

      this.scrubHistory(note.id);

      const record: NoteVersionRecord = {
        id: randomUUID(),
        note_id: note.id,
        version_number: versionNumber,
        lifecycle_status: 'deleted',
        operation: 'delete',
        note_type: note.note_type,
        source_type: note.source_type,
        source_name: null,
        note_status: note.status,
        title: note.title,
        tags: '[]',
        content_markdown: '',
        audio_path: null,
        audio_length: null,
        transcript: null,
        published_at: null,
        note_created_at: occurredAt,
        note_updated_at: occurredAt,
        created_at: occurredAt,
      };
      this.insert(record);
      return record;
    })();
  }

  getById(id: string): NoteVersionRecord | undefined {
    return this.db().prepare<[string], NoteVersionRecord>(`
      SELECT * FROM note_versions WHERE id = ?
    `).get(id);
  }

  listByNoteId(noteId: string): NoteVersionRecord[] {
    return this.db().prepare<[string], NoteVersionRecord>(`
      SELECT * FROM note_versions
      WHERE note_id = ?
      ORDER BY version_number ASC
    `).all(noteId);
  }

  listActivity(): NoteActivityDay[] {
    return this.db().prepare<unknown[], NoteActivityDay>(`
      SELECT substr(created_at, 1, 10) AS date, COUNT(*) AS count
      FROM note_versions
      WHERE length(created_at) >= 10
      GROUP BY substr(created_at, 1, 10)
      ORDER BY date ASC
    `).all();
  }

  listNotesByActivityDate(date: string): NoteCalendarActivityRecord[] {
    return this.db().prepare<[string], NoteCalendarActivityRecord>(`
      WITH day_activity AS (
        SELECT
          note_id,
          CASE
            WHEN SUM(CASE WHEN operation = 'create' THEN 1 ELSE 0 END) > 0
              THEN 'create'
            ELSE 'update'
          END AS activity_action,
          COALESCE(
            MIN(CASE WHEN operation = 'create' THEN created_at END),
            MAX(CASE WHEN operation = 'update' THEN created_at END)
          ) AS activity_at,
          MAX(created_at) AS last_activity_at
        FROM note_versions
        WHERE substr(created_at, 1, 10) = ?
          AND operation IN ('create', 'update')
        GROUP BY note_id
      ),
      latest_snapshot AS (
        SELECT
          note_versions.*,
          ROW_NUMBER() OVER (
            PARTITION BY note_versions.note_id
            ORDER BY note_versions.version_number DESC, note_versions.id DESC
          ) AS snapshot_rank
        FROM note_versions
        INNER JOIN day_activity ON day_activity.note_id = note_versions.note_id
      )
      SELECT
        CASE WHEN notes.id IS NULL THEN latest_snapshot.note_id ELSE notes.id END AS id,
        CASE WHEN notes.id IS NULL THEN latest_snapshot.note_type ELSE notes.note_type END AS note_type,
        CASE WHEN notes.id IS NULL THEN latest_snapshot.source_type ELSE notes.source_type END AS source_type,
        CASE WHEN notes.id IS NULL THEN latest_snapshot.source_name ELSE notes.source_name END AS source_name,
        CASE WHEN notes.id IS NULL THEN latest_snapshot.note_status ELSE notes.status END AS status,
        CASE WHEN notes.id IS NULL THEN latest_snapshot.title ELSE notes.title END AS title,
        CASE WHEN notes.id IS NULL THEN latest_snapshot.tags ELSE notes.tags END AS tags,
        CASE WHEN notes.id IS NULL THEN latest_snapshot.content_markdown ELSE notes.content_markdown END AS content_markdown,
        CASE WHEN notes.id IS NULL THEN latest_snapshot.audio_path ELSE notes.audio_path END AS audio_path,
        CASE WHEN notes.id IS NULL THEN latest_snapshot.audio_length ELSE notes.audio_length END AS audio_length,
        CASE WHEN notes.id IS NULL THEN latest_snapshot.transcript ELSE notes.transcript END AS transcript,
        CASE WHEN notes.id IS NULL THEN latest_snapshot.published_at ELSE notes.published_at END AS published_at,
        CASE WHEN notes.id IS NULL THEN latest_snapshot.note_created_at ELSE notes.created_at END AS created_at,
        CASE WHEN notes.id IS NULL THEN latest_snapshot.note_updated_at ELSE notes.updated_at END AS updated_at,
        day_activity.activity_action,
        day_activity.activity_at,
        CASE WHEN notes.id IS NULL THEN 1 ELSE 0 END AS note_deleted
      FROM day_activity
      INNER JOIN latest_snapshot
        ON latest_snapshot.note_id = day_activity.note_id
        AND latest_snapshot.snapshot_rank = 1
      LEFT JOIN notes ON notes.id = day_activity.note_id
      WHERE notes.id IS NULL OR notes.status = 'active'
      ORDER BY day_activity.last_activity_at DESC, id DESC
    `).all(date);
  }

  listTimeline(options: {
    limit?: number;
    offset?: number;
    action?: NoteVersionOperation;
    occurredFrom?: string;
    occurredBefore?: string;
  } = {}): { total: number; hasMore: boolean; items: NoteTimelineItem[] } {
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
    const offset = Math.max(options.offset ?? 0, 0);
    const occurredFrom = normalizeOccurredBoundary(options.occurredFrom, false);
    const occurredBefore = normalizeOccurredBoundary(options.occurredBefore, false);
    const clauses: string[] = [];
    const filterParams: string[] = [];
    if (options.action) {
      clauses.push('note_versions.operation = ?');
      filterParams.push(options.action);
    }
    if (occurredFrom) {
      clauses.push('unixepoch(note_versions.created_at) >= unixepoch(?)');
      filterParams.push(occurredFrom);
    }
    if (occurredBefore) {
      clauses.push('unixepoch(note_versions.created_at) < unixepoch(?)');
      filterParams.push(occurredBefore);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const count = this.db().prepare<unknown[], { count: number }>(`
      SELECT COUNT(*) AS count FROM note_versions ${where}
    `);
    const list = this.db().prepare<unknown[], NoteTimelineRecord>(`
      SELECT
        note_versions.*,
        CASE WHEN notes.id IS NULL THEN 1 ELSE 0 END AS note_deleted
      FROM note_versions
      LEFT JOIN notes ON notes.id = note_versions.note_id
      ${where}
      ORDER BY note_versions.created_at DESC, note_versions.version_number DESC, note_versions.id DESC
      LIMIT ? OFFSET ?
    `);
    const total = count.get(...filterParams)?.count ?? 0;
    const records = list.all(...filterParams, limit, offset);
    let hasMore = offset + records.length < total;

    if (occurredFrom) {
      const olderClauses = options.action ? ['note_versions.operation = ?'] : [];
      const olderParams: string[] = options.action ? [options.action] : [];
      olderClauses.push('unixepoch(note_versions.created_at) < unixepoch(?)');
      olderParams.push(occurredFrom);
      const older = this.db().prepare<unknown[], { has_more: number }>(`
        SELECT EXISTS(
          SELECT 1 FROM note_versions
          WHERE ${olderClauses.join(' AND ')}
        ) AS has_more
      `).get(...olderParams);
      hasMore = older?.has_more === 1;
    }

    return {
      total,
      hasMore,
      items: records.map((record) => ({
        id: record.id,
        noteId: record.note_id,
        versionNumber: record.version_number,
        action: record.operation,
        lifecycleStatus: record.lifecycle_status,
        noteDeleted: record.note_deleted === 1,
        noteTitle: record.title,
        occurredAt: record.created_at,
      })),
    };
  }

  listForRecall(options: {
    actions: NoteVersionOperation[];
    occurredFrom?: string;
    occurredThrough?: string;
    limit?: number;
  }): NoteEventRecallItem[] {
    const actions = Array.from(new Set(options.actions));
    if (actions.length === 0) return [];

    const limit = Math.min(Math.max(options.limit ?? 200, 1), 500);
    const occurredFrom = normalizeOccurredBoundary(options.occurredFrom, false);
    const occurredThrough = normalizeOccurredBoundary(options.occurredThrough, true);
    const clauses = [`note_versions.operation IN (${actions.map(() => '?').join(', ')})`];
    const params: Array<string | number> = [...actions];
    if (occurredFrom) {
      clauses.push('unixepoch(note_versions.created_at) >= unixepoch(?)');
      params.push(occurredFrom);
    }
    if (occurredThrough) {
      clauses.push('unixepoch(note_versions.created_at) <= unixepoch(?)');
      params.push(occurredThrough);
    }

    const records = this.db().prepare<unknown[], NoteTimelineRecord>(`
      SELECT
        note_versions.*,
        CASE WHEN notes.id IS NULL THEN 1 ELSE 0 END AS note_deleted
      FROM note_versions
      LEFT JOIN notes ON notes.id = note_versions.note_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY note_versions.created_at DESC, note_versions.version_number DESC, note_versions.id DESC
      LIMIT ?
    `).all(...params, limit);

    return records.map((record) => ({
      id: record.id,
      noteId: record.note_id,
      versionNumber: record.version_number,
      action: record.operation,
      lifecycleStatus: record.lifecycle_status,
      noteDeleted: record.note_deleted === 1,
      noteTitle: record.title,
      occurredAt: record.created_at,
      tags: record.tags,
    }));
  }

  private record(
    note: NoteRecord,
    operation: NoteVersionOperation,
    occurredAt: string,
  ): NoteVersionRecord {
    const database = this.db();
    const transaction = database.transaction(() => {
      const last = database.prepare<[string], { version_number: number }>(`
        SELECT version_number FROM note_versions
        WHERE note_id = ?
        ORDER BY version_number DESC
        LIMIT 1
      `).get(note.id);
      const versionNumber = (last?.version_number ?? 0) + 1;
      const lifecycleStatus: NoteVersionLifecycleStatus = operation === 'delete'
        ? 'deleted'
        : 'active';

      database.prepare(`
        UPDATE note_versions
        SET lifecycle_status = 'expired'
        WHERE note_id = ? AND lifecycle_status = 'active'
      `).run(note.id);

      const record: NoteVersionRecord = {
        id: randomUUID(),
        note_id: note.id,
        version_number: versionNumber,
        lifecycle_status: lifecycleStatus,
        operation,
        note_type: note.note_type,
        source_type: note.source_type,
        source_name: note.source_name,
        note_status: note.status,
        title: note.title,
        tags: note.tags,
        content_markdown: note.content_markdown,
        audio_path: note.audio_path,
        audio_length: note.audio_length,
        transcript: note.transcript,
        published_at: note.published_at,
        note_created_at: note.created_at,
        note_updated_at: note.updated_at,
        created_at: occurredAt,
      };

      this.insert(record);
      return record;
    });

    return transaction();
  }

  private scrubHistory(noteId: string): void {
    this.db().prepare(`
      UPDATE note_versions
      SET
        lifecycle_status = 'expired',
        source_name = NULL,
        tags = '[]',
        content_markdown = '',
        audio_path = NULL,
        audio_length = NULL,
        transcript = NULL,
        published_at = NULL,
        note_created_at = created_at,
        note_updated_at = created_at
      WHERE note_id = ?
    `).run(noteId);
  }

  private insert(record: NoteVersionRecord): void {
    this.db().prepare(`
      INSERT INTO note_versions (
        id, note_id, version_number, lifecycle_status, operation,
        note_type, source_type, source_name, note_status, title, tags,
        content_markdown, audio_path, audio_length, transcript, published_at,
        note_created_at, note_updated_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.id,
      record.note_id,
      record.version_number,
      record.lifecycle_status,
      record.operation,
      record.note_type,
      record.source_type,
      record.source_name,
      record.note_status,
      record.title,
      record.tags,
      record.content_markdown,
      record.audio_path,
      record.audio_length,
      record.transcript,
      record.published_at,
      record.note_created_at,
      record.note_updated_at,
      record.created_at,
    );
  }
}
