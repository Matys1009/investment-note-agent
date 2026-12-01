import { Injectable } from '@nestjs/common';
import { getDatabase } from './database';

export type DatasetVersionType = 'manual' | 'safety';
export type DatasetVersionScope = 'notes' | 'full';
export type DatasetVersionStatus = 'creating' | 'ready' | 'failed';
export type DatasetVersionSwitchStatus = 'pending' | 'running' | 'completed' | 'failed';
export type DatasetVersionSwitchStage =
  | 'queued'
  | 'waiting_for_writes'
  | 'creating_safety_version'
  | 'switching'
  | 'completed';

export interface DatasetVersionRecord {
  id: string;
  name: string;
  description: string | null;
  version_type: DatasetVersionType;
  status: DatasetVersionStatus;
  snapshot_path: string;
  schema_version: number;
  note_count: number;
  active_note_count: number;
  content_hash: string | null;
  state_hash: string | null;
  snapshot_scope: DatasetVersionScope;
  file_size_bytes: number | null;
  error: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface DatasetVersionSwitchRecord {
  id: string;
  version_id: string;
  safety_version_id: string | null;
  status: DatasetVersionSwitchStatus;
  stage: DatasetVersionSwitchStage;
  error: string | null;
  created_at: string;
  completed_at: string | null;
}

@Injectable()
export class DatasetVersionStore {
  private db() {
    return getDatabase();
  }

  createVersion(record: DatasetVersionRecord): void {
    this.db().prepare(`
      INSERT INTO dataset_versions (
        id, name, description, version_type, status, snapshot_path, schema_version,
        note_count, active_note_count, content_hash, state_hash, snapshot_scope,
        file_size_bytes, error, created_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.id,
      record.name,
      record.description,
      record.version_type,
      record.status,
      record.snapshot_path,
      record.schema_version,
      record.note_count,
      record.active_note_count,
      record.content_hash,
      record.state_hash,
      record.snapshot_scope,
      record.file_size_bytes,
      record.error,
      record.created_at,
      record.completed_at,
    );
  }

  updateVersionReady(
    id: string,
    input: {
      noteCount: number;
      activeNoteCount: number;
      contentHash: string;
      stateHash: string | null;
      fileSizeBytes: number;
      completedAt: string;
    },
  ): void {
    this.db().prepare(`
      UPDATE dataset_versions
      SET status = 'ready', note_count = ?, active_note_count = ?, content_hash = ?,
          state_hash = ?, file_size_bytes = ?, error = NULL, completed_at = ?
      WHERE id = ?
    `).run(
      input.noteCount,
      input.activeNoteCount,
      input.contentHash,
      input.stateHash,
      input.fileSizeBytes,
      input.completedAt,
      id,
    );
  }

  updateVersionFailed(id: string, error: string, completedAt: string): void {
    this.db().prepare(`
      UPDATE dataset_versions
      SET status = 'failed', error = ?, completed_at = ?
      WHERE id = ?
    `).run(error, completedAt, id);
  }

  getVersion(id: string): DatasetVersionRecord | undefined {
    return this.db().prepare<[string], DatasetVersionRecord>(`
      SELECT * FROM dataset_versions WHERE id = ?
    `).get(id);
  }

  listVersions(limit = 100): DatasetVersionRecord[] {
    return this.db().prepare<[number], DatasetVersionRecord>(`
      SELECT * FROM dataset_versions
      ORDER BY created_at DESC, rowid DESC
      LIMIT ?
    `).all(limit);
  }

  deleteVersion(id: string): boolean {
    const result = this.db().prepare('DELETE FROM dataset_versions WHERE id = ?').run(id);
    return result.changes > 0;
  }

  hasActiveSwitchForVersion(id: string): boolean {
    const row = this.db().prepare<[string, string], { count: number }>(`
      SELECT COUNT(*) AS count
      FROM dataset_version_switches
      WHERE status IN ('pending', 'running')
        AND (version_id = ? OR safety_version_id = ?)
    `).get(id, id);
    return (row?.count ?? 0) > 0;
  }

  createSwitch(record: DatasetVersionSwitchRecord): void {
    this.db().prepare(`
      INSERT INTO dataset_version_switches (
        id, version_id, safety_version_id, status, stage, error, created_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.id,
      record.version_id,
      record.safety_version_id,
      record.status,
      record.stage,
      record.error,
      record.created_at,
      record.completed_at,
    );
  }

  updateSwitch(
    id: string,
    input: {
      status: DatasetVersionSwitchStatus;
      stage: DatasetVersionSwitchStage;
      safetyVersionId?: string | null;
      error?: string | null;
      completedAt?: string | null;
    },
  ): void {
    this.db().prepare(`
      UPDATE dataset_version_switches
      SET status = ?, stage = ?, safety_version_id = COALESCE(?, safety_version_id),
          error = ?, completed_at = ?
      WHERE id = ?
    `).run(
      input.status,
      input.stage,
      input.safetyVersionId ?? null,
      input.error ?? null,
      input.completedAt ?? null,
      id,
    );
  }

  getSwitch(id: string): DatasetVersionSwitchRecord | undefined {
    return this.db().prepare<[string], DatasetVersionSwitchRecord>(`
      SELECT * FROM dataset_version_switches WHERE id = ?
    `).get(id);
  }

  listSwitches(limit = 50): DatasetVersionSwitchRecord[] {
    return this.db().prepare<[number], DatasetVersionSwitchRecord>(`
      SELECT * FROM dataset_version_switches
      ORDER BY created_at DESC, rowid DESC
      LIMIT ?
    `).all(limit);
  }
}
