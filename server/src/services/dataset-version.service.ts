import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { load as loadSqliteVec } from 'sqlite-vec';
import { AppConfigService } from '../config/app-config.service';
import { SystemConfigService, SystemConfigSnapshot } from '../config/system-config.service';
import { nowLocalIsoString } from '../common/time';
import { getDatabase, runWithNoteDatabase } from '../store/database';
import {
  DatasetVersionRecord,
  DatasetVersionStore,
  DatasetVersionSwitchRecord,
  DatasetVersionType,
} from '../store/dataset-version.store';
import { NoteIndexService } from './note-index.service';
import { NoteMutationCoordinatorService } from './note-mutation-coordinator.service';
import { SkillService } from './skill.service';

const SNAPSHOT_SCHEMA_VERSION = 2;
const LEGACY_SNAPSHOT_SCHEMA_VERSION = 1;

const FULL_STATE_TABLES = [
  'notes',
  'note_versions',
  'skills',
  'research_topics',
  'chat_sessions',
  'chat_messages',
  'chat_session_topics',
  'user_profiles',
  'memory_items',
  'memory_operations',
  'memory_extraction_runs',
  'memory_summarization_runs',
  'evaluation_cases',
  'evaluation_case_executions',
  'evaluation_runs',
  'evaluation_results',
] as const;

interface NoteHashRecord {
  id: string;
  note_type: string;
  source_type: string;
  source_name: string | null;
  status: string;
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

interface SnapshotInspection {
  noteCount: number;
  activeNoteCount: number;
  contentHash: string;
  chunkCount: number;
  vectorCount: number;
  hasVectorTable: boolean;
  vectorSchema: string | null;
}

export interface DatasetVersionView {
  id: string;
  name: string;
  description: string | null;
  versionType: DatasetVersionType;
  status: string;
  noteCount: number;
  activeNoteCount: number;
  contentHash: string | null;
  stateHash: string | null;
  snapshotScope: 'notes' | 'full';
  fileSizeBytes: number | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
  isCurrent: boolean;
}

export interface DatasetVersionSwitchView {
  id: string;
  versionId: string;
  safetyVersionId: string | null;
  status: string;
  stage: string;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface CurrentDatasetVersionView {
  contentHash: string;
  stateHash: string;
  noteCount: number;
  activeNoteCount: number;
  matchedVersionIds: string[];
}

@Injectable()
export class DatasetVersionService implements OnModuleInit {
  private readonly logger = new Logger(DatasetVersionService.name);
  private readonly versionsRoot: string;

  constructor(
    @Inject(DatasetVersionStore)
    private readonly store: DatasetVersionStore,
    @Inject(NoteIndexService)
    private readonly noteIndexService: NoteIndexService,
    @Inject(NoteMutationCoordinatorService)
    private readonly mutationCoordinator: NoteMutationCoordinatorService,
    @Inject(AppConfigService)
    private readonly config: AppConfigService,
    @Inject(SystemConfigService)
    private readonly systemConfig: SystemConfigService,
    @Inject(SkillService)
    private readonly skillService: SkillService,
  ) {
    this.versionsRoot = resolve(this.config.storageRoot, 'dataset-versions');
  }

  onModuleInit(): void {
    const deletedNoteIds = getDatabase().prepare<unknown[], { note_id: string }>(`
      SELECT DISTINCT note_versions.note_id
      FROM note_versions
      LEFT JOIN notes ON notes.id = note_versions.note_id
      WHERE notes.id IS NULL
    `).all();
    for (const row of deletedNoteIds) this.purgeNoteFromSnapshots(row.note_id);
  }

  async create(input: { name: string; description?: string }): Promise<DatasetVersionView> {
    const name = input?.name?.trim();
    if (!name) throw new BadRequestException('版本名称不能为空');
    if (name.length > 100) throw new BadRequestException('版本名称不能超过 100 个字符');
    const description = input.description?.trim() || null;
    if (description && description.length > 1000) {
      throw new BadRequestException('版本描述不能超过 1000 个字符');
    }

    const record = await this.mutationCoordinator.runExclusive(async () => {
      await this.noteIndexService.waitForIdle();
      return this.createSnapshot(name, description, 'manual');
    });
    return this.versionView(record, {
      contentHash: record.content_hash ?? '',
      stateHash: record.state_hash ?? '',
    });
  }

  purgeNoteFromSnapshots(noteId: string): void {
    const scrubbedVersions = getDatabase().prepare<[string], Record<string, unknown>>(`
      SELECT * FROM note_versions
      WHERE note_id = ?
      ORDER BY version_number ASC
    `).all(noteId);
    const versions = this.store.listVersions(10_000)
      .filter((version) => version.status === 'ready');
    for (const version of versions) {
      const snapshotPath = this.resolveSnapshotPath(version);
      if (!existsSync(snapshotPath)) continue;

      const snapshot = new Database(snapshotPath);
      let changed = false;
      try {
        snapshot.pragma('secure_delete = ON');
        const hasVectors = tableExists(snapshot, 'vec_chunks', 'main');
        if (hasVectors) loadSqliteVec(snapshot);
        const hasNoteVersions = tableExists(snapshot, 'note_versions', 'main');
        const audioPaths = new Set<string>();
        const noteAudio = snapshot.prepare<[string], { audio_path: string | null }>(`
          SELECT audio_path FROM notes WHERE id = ?
        `).get(noteId)?.audio_path;
        if (noteAudio) audioPaths.add(noteAudio);
        if (hasNoteVersions) {
          for (const row of snapshot.prepare<[string], { audio_path: string | null }>(`
            SELECT DISTINCT audio_path FROM note_versions
            WHERE note_id = ? AND audio_path IS NOT NULL
          `).all(noteId)) {
            if (row.audio_path) audioPaths.add(row.audio_path);
          }
        }
        const noteExists = snapshot.prepare<[string], { found: number }>(`
          SELECT 1 AS found FROM notes WHERE id = ?
        `).get(noteId)?.found === 1;
        const versionExists = hasNoteVersions && snapshot.prepare<[string], { found: number }>(`
          SELECT 1 AS found FROM note_versions WHERE note_id = ? LIMIT 1
        `).get(noteId)?.found === 1;
        if (!noteExists && !versionExists) continue;

        snapshot.transaction(() => {
          if (tableExists(snapshot, 'note_chunks', 'main')) {
            if (hasVectors) {
              const vectorRows = snapshot.prepare<[string], { vector_rowid: number }>(`
                SELECT vector_rowid FROM note_chunks
                WHERE note_id = ? AND vector_rowid IS NOT NULL
              `).all(noteId);
              const deleteVector = snapshot.prepare('DELETE FROM vec_chunks WHERE rowid = ?');
              for (const row of vectorRows) deleteVector.run(row.vector_rowid);
            }
            if (tableExists(snapshot, 'note_fts', 'main')) {
              snapshot.prepare('DELETE FROM note_fts WHERE note_id = ?').run(noteId);
            }
            snapshot.prepare('DELETE FROM note_chunks WHERE note_id = ?').run(noteId);
          }
          if (tableExists(snapshot, 'note_index_status', 'main')) {
            snapshot.prepare('DELETE FROM note_index_status WHERE note_id = ?').run(noteId);
          }
          if (hasNoteVersions) {
            snapshot.prepare('DELETE FROM note_versions WHERE note_id = ?').run(noteId);
            const insertVersion = snapshot.prepare(`
              INSERT INTO note_versions (
                id, note_id, version_number, lifecycle_status, operation,
                note_type, source_type, source_name, note_status, title, tags,
                content_markdown, audio_path, audio_length, transcript, published_at,
                note_created_at, note_updated_at, created_at
              ) VALUES (
                @id, @note_id, @version_number, @lifecycle_status, @operation,
                @note_type, @source_type, @source_name, @note_status, @title, @tags,
                @content_markdown, @audio_path, @audio_length, @transcript, @published_at,
                @note_created_at, @note_updated_at, @created_at
              )
            `);
            for (const versionRow of scrubbedVersions) insertVersion.run(versionRow);
          }
          snapshot.prepare('DELETE FROM notes WHERE id = ?').run(noteId);
        })();
        snapshot.exec('VACUUM');
        const snapshotAudioDir = resolve(dirname(snapshotPath), 'audio');
        for (const audioPath of audioPaths) {
          if (!/^\/audio\/[^/]+$/.test(audioPath)) continue;
          const stillReferenced = hasNoteVersions
            ? snapshot.prepare<[string, string], { found: number }>(`
              SELECT 1 AS found FROM notes WHERE audio_path = ?
              UNION ALL
              SELECT 1 AS found FROM note_versions WHERE audio_path = ?
              LIMIT 1
            `).get(audioPath, audioPath)?.found === 1
            : snapshot.prepare<[string], { found: number }>(`
              SELECT 1 AS found FROM notes WHERE audio_path = ? LIMIT 1
            `).get(audioPath)?.found === 1;
          if (!stillReferenced) rmSync(resolve(snapshotAudioDir, audioPath.slice('/audio/'.length)), { force: true });
        }
        changed = true;
      } finally {
        snapshot.close();
      }

      if (changed) this.refreshSnapshotMetadata(version, snapshotPath);
    }
  }

  list(limit = 100): DatasetVersionView[] {
    const normalizedLimit = Math.min(Math.max(1, limit), 500);
    const hashes = this.currentHashes();
    return this.store.listVersions(normalizedLimit).map((record) => this.versionView(record, hashes));
  }

  get(id: string): DatasetVersionView {
    const record = this.requireVersion(id);
    return this.versionView(record, this.currentHashes());
  }

  current(): CurrentDatasetVersionView {
    const database = getDatabase();
    const contentHash = hashNotes(database);
    const stateHash = hashFullState(
      database,
      this.systemConfig.captureSnapshot(),
      resolve(this.config.storageRoot, 'audio'),
    );
    const counts = countNotes(database);
    return {
      contentHash,
      stateHash,
      noteCount: counts.noteCount,
      activeNoteCount: counts.activeNoteCount,
      matchedVersionIds: this.store.listVersions(500)
        .filter((record) => record.status === 'ready' && (
          record.snapshot_scope === 'full'
            ? Boolean(record.state_hash) && record.state_hash === stateHash
            : record.content_hash === contentHash
        ))
        .map((record) => record.id),
    };
  }

  listSwitches(limit = 50): DatasetVersionSwitchView[] {
    const normalizedLimit = Math.min(Math.max(1, limit), 200);
    return this.store.listSwitches(normalizedLimit).map((record) => this.switchView(record));
  }

  getSwitch(id: string): DatasetVersionSwitchView {
    const record = this.store.getSwitch(id);
    if (!record) throw new NotFoundException(`版本切换记录不存在：${id}`);
    return this.switchView(record);
  }

  async delete(id: string): Promise<{ id: string; name: string }> {
    return this.mutationCoordinator.runExclusive(async () => {
      const version = this.requireVersion(id);
      if (version.status === 'creating') {
        throw new ConflictException('数据版本正在创建，暂时无法删除');
      }
      if (version.status === 'ready' && this.isCurrent(version, this.currentHashes())) {
        throw new ConflictException('当前数据版本不能删除，请先重置到其他版本或修改当前数据');
      }
      if (this.store.hasActiveSwitchForVersion(id)) {
        throw new ConflictException('数据版本正在切换任务中使用，暂时无法删除');
      }

      const versionDir = this.resolveVersionDirectory(version);
      rmSync(versionDir, { recursive: true, force: true });
      if (!this.store.deleteVersion(id)) {
        throw new NotFoundException(`数据版本不存在：${id}`);
      }

      this.logger.log(JSON.stringify({
        event: 'dataset_version_deleted',
        versionId: id,
        versionType: version.version_type,
      }));
      return { id, name: version.name };
    });
  }

  async switchTo(id: string): Promise<DatasetVersionSwitchView> {
    const version = this.requireReadyVersion(id);
    const now = nowLocalIsoString();
    const switchRecord: DatasetVersionSwitchRecord = {
      id: randomUUID(),
      version_id: version.id,
      safety_version_id: null,
      status: 'pending',
      stage: 'queued',
      error: null,
      created_at: now,
      completed_at: null,
    };
    this.store.createSwitch(switchRecord);

    try {
      await this.mutationCoordinator.runExclusive(async () => {
        this.store.updateSwitch(switchRecord.id, {
          status: 'running',
          stage: 'waiting_for_writes',
        });
        await this.noteIndexService.waitForIdle();

        const target = this.requireReadyVersion(id);
        const hashes = this.currentHashes();
        if (this.isCurrent(target, hashes)) {
          this.store.updateSwitch(switchRecord.id, {
            status: 'completed',
            stage: 'completed',
            completedAt: nowLocalIsoString(),
          });
          return;
        }

        this.store.updateSwitch(switchRecord.id, {
          status: 'running',
          stage: 'switching',
        });

        if (target.snapshot_scope === 'full' && target.schema_version >= SNAPSHOT_SCHEMA_VERSION) {
          this.restoreFullState(target);
        } else {
          this.switchNoteDomain(target);
        }
        this.store.updateSwitch(switchRecord.id, {
          status: 'completed',
          stage: 'completed',
          completedAt: nowLocalIsoString(),
        });
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const failedStage = this.store.getSwitch(switchRecord.id)?.stage ?? 'switching';
      this.store.updateSwitch(switchRecord.id, {
        status: 'failed',
        stage: failedStage,
        error: message,
        completedAt: nowLocalIsoString(),
      });
      this.logger.error(JSON.stringify({
        event: 'dataset_version_switch_failed',
        switchId: switchRecord.id,
        versionId: id,
        message,
      }));
      throw error;
    }

    return this.getSwitch(switchRecord.id);
  }

  async runWithVersion<T>(id: string, operation: () => Promise<T>): Promise<T> {
    const version = this.requireReadyVersion(id);
    const snapshotPath = this.resolveSnapshotPath(version);
    const inspection = inspectSnapshot(snapshotPath);
    if (inspection.contentHash !== version.content_hash) {
      throw new ConflictException('版本快照校验失败，内容哈希与版本记录不一致');
    }
    this.assertVectorCompatibility(inspection);

    const snapshot = new Database(snapshotPath, { readonly: true, fileMustExist: true });
    try {
      try {
        loadSqliteVec(snapshot);
      } catch {
        if (inspection.hasVectorTable) {
          throw new ConflictException('无法加载历史版本的向量索引');
        }
      }
      return await runWithNoteDatabase(snapshot, operation);
    } finally {
      snapshot.close();
    }
  }

  private async createSnapshot(
    name: string,
    description: string | null,
    versionType: DatasetVersionType,
  ): Promise<DatasetVersionRecord> {
    const id = randomUUID();
    const versionDir = resolve(this.versionsRoot, id);
    const relativeSnapshotPath = relative(this.config.storageRoot, resolve(versionDir, 'snapshot.db'));
    const temporarySnapshotPath = resolve(versionDir, 'snapshot.tmp.db');
    const snapshotPath = resolve(versionDir, 'snapshot.db');
    const temporaryConfigPath = resolve(versionDir, 'config.tmp.json');
    const configPath = resolve(versionDir, 'config.json');
    const temporaryAudioPath = resolve(versionDir, 'audio.tmp');
    const audioPath = resolve(versionDir, 'audio');
    const temporaryManifestPath = resolve(versionDir, 'manifest.tmp.json');
    const manifestPath = resolve(versionDir, 'manifest.json');
    const createdAt = nowLocalIsoString();
    const record: DatasetVersionRecord = {
      id,
      name,
      description,
      version_type: versionType,
      status: 'creating',
      snapshot_path: relativeSnapshotPath,
      schema_version: SNAPSHOT_SCHEMA_VERSION,
      note_count: 0,
      active_note_count: 0,
      content_hash: null,
      state_hash: null,
      snapshot_scope: 'full',
      file_size_bytes: null,
      error: null,
      created_at: createdAt,
      completed_at: null,
    };

    mkdirSync(versionDir, { recursive: true });
    this.store.createVersion(record);
    try {
      await getDatabase().backup(temporarySnapshotPath);
      const configSnapshot = this.systemConfig.captureSnapshot();
      writeFileSync(temporaryConfigPath, `${JSON.stringify(configSnapshot, null, 2)}\n`, 'utf-8');
      copyDirectory(resolve(this.config.storageRoot, 'audio'), temporaryAudioPath);
      const inspection = inspectSnapshot(temporarySnapshotPath);
      const stateHash = hashSnapshotState(temporarySnapshotPath, configSnapshot, temporaryAudioPath);
      const fileSizeBytes = statSync(temporarySnapshotPath).size
        + statSync(temporaryConfigPath).size
        + directorySize(temporaryAudioPath);
      const completedAt = nowLocalIsoString();
      writeFileSync(temporaryManifestPath, JSON.stringify({
        id,
        name,
        description,
        versionType,
        schemaVersion: SNAPSHOT_SCHEMA_VERSION,
        noteCount: inspection.noteCount,
        activeNoteCount: inspection.activeNoteCount,
        chunkCount: inspection.chunkCount,
        vectorCount: inspection.vectorCount,
        contentHash: inspection.contentHash,
        stateHash,
        snapshotScope: 'full',
        includes: ['database', 'runtimeConfig', 'audio', 'skills'],
        createdAt,
        completedAt,
      }, null, 2), 'utf-8');
      renameSync(temporarySnapshotPath, snapshotPath);
      renameSync(temporaryConfigPath, configPath);
      renameSync(temporaryAudioPath, audioPath);
      renameSync(temporaryManifestPath, manifestPath);
      this.store.updateVersionReady(id, {
        noteCount: inspection.noteCount,
        activeNoteCount: inspection.activeNoteCount,
        contentHash: inspection.contentHash,
        stateHash,
        fileSizeBytes,
        completedAt,
      });
      const ready = this.requireVersion(id);
      this.logger.log(JSON.stringify({
        event: 'dataset_version_created',
        versionId: id,
        versionType,
        noteCount: inspection.noteCount,
        activeNoteCount: inspection.activeNoteCount,
        contentHash: inspection.contentHash,
        fileSizeBytes,
      }));
      return ready;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.store.updateVersionFailed(id, message, nowLocalIsoString());
      rmSync(versionDir, { recursive: true, force: true });
      this.logger.error(JSON.stringify({
        event: 'dataset_version_create_failed',
        versionId: id,
        versionType,
        message,
      }));
      throw error;
    }
  }

  private refreshSnapshotMetadata(version: DatasetVersionRecord, snapshotPath: string): void {
    const inspection = inspectSnapshot(snapshotPath);
    const versionDir = dirname(snapshotPath);
    const configPath = resolve(versionDir, 'config.json');
    const audioPath = resolve(versionDir, 'audio');
    const configSnapshot = version.snapshot_scope === 'full' && existsSync(configPath)
      ? this.systemConfig.normalizeSnapshot(JSON.parse(readFileSync(configPath, 'utf-8')))
      : null;
    const stateHash = configSnapshot
      ? hashSnapshotState(snapshotPath, configSnapshot, audioPath)
      : null;
    const fileSizeBytes = statSync(snapshotPath).size
      + (existsSync(configPath) ? statSync(configPath).size : 0)
      + directorySize(audioPath);
    this.store.updateVersionReady(version.id, {
      noteCount: inspection.noteCount,
      activeNoteCount: inspection.activeNoteCount,
      contentHash: inspection.contentHash,
      stateHash,
      fileSizeBytes,
      completedAt: version.completed_at ?? nowLocalIsoString(),
    });
    const manifestPath = resolve(dirname(snapshotPath), 'manifest.json');
    writeFileSync(manifestPath, JSON.stringify({
      id: version.id,
      name: version.name,
      description: version.description,
      versionType: version.version_type,
      schemaVersion: version.schema_version,
      noteCount: inspection.noteCount,
      activeNoteCount: inspection.activeNoteCount,
      chunkCount: inspection.chunkCount,
      vectorCount: inspection.vectorCount,
      contentHash: inspection.contentHash,
      stateHash,
      snapshotScope: version.snapshot_scope,
      createdAt: version.created_at,
      completedAt: version.completed_at,
    }, null, 2), 'utf-8');
  }

  private restoreFullState(version: DatasetVersionRecord): void {
    const snapshotPath = this.resolveSnapshotPath(version);
    const versionDir = dirname(snapshotPath);
    const snapshotConfigPath = resolve(versionDir, 'config.json');
    const snapshotAudioPath = resolve(versionDir, 'audio');
    if (!existsSync(snapshotConfigPath)) {
      throw new ConflictException('完整版本缺少运行配置快照');
    }
    const snapshotConfig = this.systemConfig.normalizeSnapshot(
      JSON.parse(readFileSync(snapshotConfigPath, 'utf-8')),
    );
    const stateHash = hashSnapshotState(snapshotPath, snapshotConfig, snapshotAudioPath);
    if (!version.state_hash || stateHash !== version.state_hash) {
      throw new ConflictException('完整版本校验失败，应用状态指纹与版本记录不一致');
    }

    const database = getDatabase();
    this.assertFullVectorCompatibility(snapshotPath);
    const previousConfig = this.systemConfig.captureSnapshot();
    const previousSkillIds = database.prepare<unknown[], { id: string }>('SELECT id FROM skills').all()
      .map((row) => row.id);
    const snapshotSkillIds = new Database(snapshotPath, { readonly: true, fileMustExist: true });
    let nextSkillIds: string[] = [];
    try {
      nextSkillIds = snapshotSkillIds.prepare<unknown[], { id: string }>('SELECT id FROM skills').all()
        .map((row) => row.id);
    } finally {
      snapshotSkillIds.close();
    }

    const restoreRoot = resolve(this.config.storageRoot, '.restore', version.id);
    const preparedAudioPath = resolve(restoreRoot, 'next-audio');
    const previousAudioPath = resolve(restoreRoot, 'previous-audio');
    const liveAudioPath = resolve(this.config.storageRoot, 'audio');
    rmSync(restoreRoot, { recursive: true, force: true });
    copyDirectory(snapshotAudioPath, preparedAudioPath);
    copyDirectory(liveAudioPath, previousAudioPath);

    const alias = `full_version_${version.id.replace(/[^a-zA-Z0-9]/g, '')}`;
    database.prepare(`ATTACH DATABASE ? AS ${alias}`).run(snapshotPath);
    try {
      database.transaction(() => {
        this.restoreApplicationTables(database, alias);
        this.systemConfig.restoreSnapshot(snapshotConfig);
        replaceDirectory(preparedAudioPath, liveAudioPath);
        this.skillService.syncFilesystem(previousSkillIds);

        const restoredHash = hashFullState(database, snapshotConfig, liveAudioPath);
        if (restoredHash !== version.state_hash) {
          throw new Error('完整版本恢复后的应用状态指纹校验失败');
        }
        const quickCheck = database.prepare<unknown[], { quick_check: string }>('PRAGMA quick_check').get();
        if (quickCheck?.quick_check !== 'ok') {
          throw new Error(`完整版本恢复后的数据库检查失败：${quickCheck?.quick_check ?? 'unknown'}`);
        }
      })();
    } catch (error) {
      try {
        this.systemConfig.restoreSnapshot(previousConfig);
      } catch (restoreError) {
        this.logger.error(JSON.stringify({
          event: 'dataset_version_config_rollback_failed',
          versionId: version.id,
          message: restoreError instanceof Error ? restoreError.message : String(restoreError),
        }));
      }
      replaceDirectory(previousAudioPath, liveAudioPath);
      this.skillService.syncFilesystem([...previousSkillIds, ...nextSkillIds]);
      throw error;
    } finally {
      database.exec(`DETACH DATABASE ${alias}`);
      rmSync(restoreRoot, { recursive: true, force: true });
    }

    this.logger.log(JSON.stringify({
      event: 'dataset_version_full_state_restored',
      versionId: version.id,
      stateHash: version.state_hash,
    }));
  }

  private restoreApplicationTables(database: Database.Database, alias: string): void {
    for (const table of FULL_STATE_TABLES) {
      if (!tableExists(database, table, alias)) {
        throw new ConflictException(`完整版本缺少数据表：${table}`);
      }
    }

    database.exec(`
      DELETE FROM note_fts;
      DELETE FROM chat_session_topic_fts;

      DELETE FROM evaluation_results;
      DELETE FROM evaluation_case_executions;
      DELETE FROM evaluation_runs;
      DELETE FROM evaluation_cases;
      DELETE FROM memory_summarization_runs;
      DELETE FROM memory_extraction_runs;
      DELETE FROM memory_operations;
      DELETE FROM memory_items;
      DELETE FROM user_profiles;
      DELETE FROM chat_session_topics;
      DELETE FROM chat_messages;
      DELETE FROM chat_sessions;
      DELETE FROM research_topics;
      DELETE FROM note_index_status;
      DELETE FROM note_chunks;
      DELETE FROM note_versions;
      DELETE FROM notes;
      DELETE FROM skills;

      INSERT INTO skills SELECT * FROM ${alias}.skills;
      INSERT INTO notes SELECT * FROM ${alias}.notes;
      INSERT INTO note_versions SELECT * FROM ${alias}.note_versions;
      INSERT INTO research_topics SELECT * FROM ${alias}.research_topics;
      INSERT INTO chat_sessions SELECT * FROM ${alias}.chat_sessions;
      INSERT INTO chat_messages SELECT * FROM ${alias}.chat_messages;
      INSERT INTO chat_session_topics SELECT * FROM ${alias}.chat_session_topics;
      INSERT INTO user_profiles SELECT * FROM ${alias}.user_profiles;
      INSERT INTO memory_items SELECT * FROM ${alias}.memory_items;
      INSERT INTO memory_operations SELECT * FROM ${alias}.memory_operations;
      INSERT INTO memory_extraction_runs SELECT * FROM ${alias}.memory_extraction_runs;
      INSERT INTO memory_summarization_runs SELECT * FROM ${alias}.memory_summarization_runs;
      INSERT INTO evaluation_cases SELECT * FROM ${alias}.evaluation_cases;
      INSERT INTO evaluation_case_executions SELECT * FROM ${alias}.evaluation_case_executions;
      INSERT INTO evaluation_runs SELECT * FROM ${alias}.evaluation_runs;
      INSERT INTO evaluation_results SELECT * FROM ${alias}.evaluation_results;
      INSERT INTO note_chunks SELECT * FROM ${alias}.note_chunks;
      INSERT INTO note_index_status SELECT * FROM ${alias}.note_index_status;

      INSERT INTO note_fts(rowid, chunk_id, note_id, title, tags, content)
      SELECT rowid, chunk_id, note_id, title, tags, content FROM ${alias}.note_fts;
      INSERT INTO chat_session_topic_fts(rowid, topic_id, session_id, title, content)
      SELECT rowid, topic_id, session_id, title, content FROM ${alias}.chat_session_topic_fts;
    `);
    for (const table of [
      'vec_chunks',
      'vec_chat_session_topics',
      'vec_chat_session_topic_summaries',
    ]) {
      if (!tableExists(database, table, 'main')) continue;
      database.exec(`
        DELETE FROM ${table};
        INSERT INTO ${table}(rowid, embedding)
        SELECT rowid, embedding FROM ${alias}.${table};
      `);
    }
  }

  private switchNoteDomain(version: DatasetVersionRecord): void {
    const snapshotPath = this.resolveSnapshotPath(version);
    const inspection = inspectSnapshot(snapshotPath);
    if (inspection.contentHash !== version.content_hash) {
      throw new ConflictException('版本快照校验失败，内容哈希与版本记录不一致');
    }
    if (inspection.noteCount !== version.note_count) {
      throw new ConflictException('版本快照校验失败，笔记数量与版本记录不一致');
    }

    const database = getDatabase();
    this.assertVectorCompatibility(inspection);
    const alias = `version_${version.id.replace(/[^a-zA-Z0-9]/g, '')}`;
    database.prepare(`ATTACH DATABASE ? AS ${alias}`).run(snapshotPath);
    try {
      const sourceHasVectors = tableExists(database, 'vec_chunks', alias);
      const targetHasVectors = tableExists(database, 'vec_chunks', 'main');
      const copyVectors = sourceHasVectors && targetHasVectors;
      const sourceHasNoteVersions = tableExists(database, 'note_versions', alias);

      database.transaction(() => {
        if (targetHasVectors) database.exec('DELETE FROM vec_chunks');
        database.exec(`
          DELETE FROM note_fts;
          DELETE FROM note_chunks;
          DELETE FROM note_index_status;
          DELETE FROM note_versions;
          DELETE FROM notes;

          INSERT INTO notes (
            id, note_type, source_type, source_name, status, title, tags,
            content_markdown, audio_path, audio_length, transcript, published_at,
            created_at, updated_at
          )
          SELECT
            id, note_type, source_type, source_name, status, title, tags,
            content_markdown, audio_path, audio_length, transcript, published_at,
            created_at, updated_at
          FROM ${alias}.notes;
        `);

        if (sourceHasNoteVersions) {
          database.exec(`
            INSERT INTO note_versions (
              id, note_id, version_number, lifecycle_status, operation,
              note_type, source_type, source_name, note_status, title, tags,
              content_markdown, audio_path, audio_length, transcript, published_at,
              note_created_at, note_updated_at, created_at
            )
            SELECT
              id, note_id, version_number, lifecycle_status, operation,
              note_type, source_type, source_name, note_status, title, tags,
              content_markdown, audio_path, audio_length, transcript, published_at,
              note_created_at, note_updated_at, created_at
            FROM ${alias}.note_versions;
          `);
        } else {
          database.exec(`
            INSERT INTO note_versions (
              id, note_id, version_number, lifecycle_status, operation,
              note_type, source_type, source_name, note_status, title, tags,
              content_markdown, audio_path, audio_length, transcript, published_at,
              note_created_at, note_updated_at, created_at
            )
            SELECT
              lower(hex(randomblob(16))), id, 1,
              CASE WHEN updated_at <> created_at THEN 'expired' ELSE 'active' END,
              'create',
              note_type, source_type, source_name, status, title, tags,
              content_markdown, audio_path, audio_length, transcript, published_at,
              created_at, updated_at, created_at
            FROM notes;

            INSERT INTO note_versions (
              id, note_id, version_number, lifecycle_status, operation,
              note_type, source_type, source_name, note_status, title, tags,
              content_markdown, audio_path, audio_length, transcript, published_at,
              note_created_at, note_updated_at, created_at
            )
            SELECT
              lower(hex(randomblob(16))), id, 2, 'active', 'update',
              note_type, source_type, source_name, status, title, tags,
              content_markdown, audio_path, audio_length, transcript, published_at,
              created_at, updated_at, updated_at
            FROM notes
            WHERE updated_at <> created_at;
          `);
        }

        if (copyVectors) {
          database.exec(`
            INSERT INTO note_chunks (
              id, note_id, chunk_index, anchor_id, start_offset, end_offset,
              content, metadata_json, content_hash, embedding_model, embedding_dim,
              vector_rowid, created_at, updated_at
            )
            SELECT
              id, note_id, chunk_index, anchor_id, start_offset, end_offset,
              content, metadata_json, content_hash, embedding_model, embedding_dim,
              vector_rowid, created_at, updated_at
            FROM ${alias}.note_chunks;

            INSERT INTO vec_chunks(rowid, embedding)
            SELECT rowid, embedding FROM ${alias}.vec_chunks;
          `);
        } else {
          database.exec(`
            INSERT INTO note_chunks (
              id, note_id, chunk_index, anchor_id, start_offset, end_offset,
              content, metadata_json, content_hash, embedding_model, embedding_dim,
              vector_rowid, created_at, updated_at
            )
            SELECT
              id, note_id, chunk_index, anchor_id, start_offset, end_offset,
              content, metadata_json, content_hash, NULL, NULL, NULL, created_at, updated_at
            FROM ${alias}.note_chunks;
          `);
        }

        database.exec(`
          INSERT INTO note_fts(rowid, chunk_id, note_id, title, tags, content)
          SELECT rowid, chunk_id, note_id, title, tags, content
          FROM ${alias}.note_fts;

          INSERT INTO note_index_status (
            note_id, status, error, chunk_count, embedding_model, embedding_dim,
            indexed_at, updated_at
          )
          SELECT
            note_id,
            ${copyVectors ? 'status' : "CASE WHEN status = 'ready' THEN 'ready_without_vector' ELSE status END"},
            error,
            chunk_count,
            ${copyVectors ? 'embedding_model' : 'NULL'},
            ${copyVectors ? 'embedding_dim' : 'NULL'},
            indexed_at,
            updated_at
          FROM ${alias}.note_index_status;
        `);

        const switchedHash = hashNotes(database);
        if (switchedHash !== version.content_hash) {
          throw new Error('版本切换后的笔记内容哈希校验失败');
        }
        const counts = countNotes(database);
        if (counts.noteCount !== version.note_count || counts.activeNoteCount !== version.active_note_count) {
          throw new Error('版本切换后的笔记数量校验失败');
        }
        const targetChunkCount = countTable(database, 'note_chunks');
        if (targetChunkCount !== inspection.chunkCount) {
          throw new Error('版本切换后的分块数量校验失败');
        }
        if (copyVectors && countTable(database, 'vec_chunks') !== inspection.vectorCount) {
          throw new Error('版本切换后的向量数量校验失败');
        }
        const quickCheck = database.prepare<unknown[], { quick_check: string }>('PRAGMA quick_check').get();
        if (quickCheck?.quick_check !== 'ok') {
          throw new Error(`版本切换后的数据库检查失败：${quickCheck?.quick_check ?? 'unknown'}`);
        }
      })();
    } finally {
      database.exec(`DETACH DATABASE ${alias}`);
    }

    this.logger.log(JSON.stringify({
      event: 'dataset_version_switched',
      versionId: version.id,
      noteCount: version.note_count,
      activeNoteCount: version.active_note_count,
      contentHash: version.content_hash,
    }));
  }

  private resolveSnapshotPath(version: DatasetVersionRecord): string {
    const snapshotPath = resolve(this.config.storageRoot, version.snapshot_path);
    this.resolveVersionDirectory(version);
    if (!existsSync(snapshotPath)) {
      throw new ConflictException('版本快照文件不存在');
    }
    return snapshotPath;
  }

  private resolveVersionDirectory(version: DatasetVersionRecord): string {
    const snapshotPath = resolve(this.config.storageRoot, version.snapshot_path);
    const versionDir = dirname(snapshotPath);
    const rootWithSeparator = this.versionsRoot.endsWith(sep) ? this.versionsRoot : `${this.versionsRoot}${sep}`;
    if (!snapshotPath.startsWith(rootWithSeparator) || dirname(versionDir) !== this.versionsRoot) {
      throw new ConflictException('版本快照路径非法');
    }
    return versionDir;
  }

  private assertVectorCompatibility(inspection: SnapshotInspection): void {
    const targetVectorSchema = tableSql(getDatabase(), 'vec_chunks', 'main');
    if (Boolean(inspection.vectorSchema) !== Boolean(targetVectorSchema)) {
      throw new ConflictException('版本快照与当前服务的向量索引能力不兼容');
    }
    if (inspection.vectorSchema && targetVectorSchema && inspection.vectorSchema !== targetVectorSchema) {
      throw new ConflictException('版本快照与当前服务的向量维度不兼容');
    }
  }

  private assertFullVectorCompatibility(snapshotPath: string): void {
    const snapshot = new Database(snapshotPath, { readonly: true, fileMustExist: true });
    try {
      const database = getDatabase();
      for (const table of [
        'vec_chunks',
        'vec_chat_session_topics',
        'vec_chat_session_topic_summaries',
      ]) {
        const sourceSchema = tableSql(snapshot, table, 'main');
        const targetSchema = tableSql(database, table, 'main');
        if (Boolean(sourceSchema) !== Boolean(targetSchema)) {
          throw new ConflictException(`完整版本与当前服务的向量索引能力不兼容：${table}`);
        }
        if (sourceSchema && targetSchema && sourceSchema !== targetSchema) {
          throw new ConflictException(`完整版本与当前服务的向量维度不兼容：${table}`);
        }
      }
    } finally {
      snapshot.close();
    }
  }

  private requireVersion(id: string): DatasetVersionRecord {
    const record = this.store.getVersion(id);
    if (!record) throw new NotFoundException(`数据版本不存在：${id}`);
    return record;
  }

  private requireReadyVersion(id: string): DatasetVersionRecord {
    const record = this.requireVersion(id);
    if (record.status !== 'ready') {
      throw new ConflictException(`数据版本当前不可用：${record.status}`);
    }
    if (!record.content_hash) throw new ConflictException('数据版本缺少内容哈希');
    if (![LEGACY_SNAPSHOT_SCHEMA_VERSION, SNAPSHOT_SCHEMA_VERSION].includes(record.schema_version)) {
      throw new ConflictException(`数据版本结构不兼容：${record.schema_version}`);
    }
    this.resolveSnapshotPath(record);
    return record;
  }

  private currentHashes(): { contentHash: string; stateHash: string } {
    const database = getDatabase();
    return {
      contentHash: hashNotes(database),
      stateHash: hashFullState(
        database,
        this.systemConfig.captureSnapshot(),
        resolve(this.config.storageRoot, 'audio'),
      ),
    };
  }

  private isCurrent(
    record: DatasetVersionRecord,
    current: { contentHash: string; stateHash: string },
  ): boolean {
    if (record.status !== 'ready') return false;
    if (record.snapshot_scope === 'full') {
      return Boolean(record.state_hash) && record.state_hash === current.stateHash;
    }
    return Boolean(record.content_hash) && record.content_hash === current.contentHash;
  }

  private versionView(
    record: DatasetVersionRecord,
    current: { contentHash: string; stateHash: string },
  ): DatasetVersionView {
    return {
      id: record.id,
      name: record.name,
      description: record.description,
      versionType: record.version_type,
      status: record.status,
      noteCount: record.note_count,
      activeNoteCount: record.active_note_count,
      contentHash: record.content_hash,
      stateHash: record.state_hash,
      snapshotScope: record.snapshot_scope,
      fileSizeBytes: record.file_size_bytes,
      error: record.error,
      createdAt: record.created_at,
      completedAt: record.completed_at,
      isCurrent: this.isCurrent(record, current),
    };
  }

  private switchView(record: DatasetVersionSwitchRecord): DatasetVersionSwitchView {
    return {
      id: record.id,
      versionId: record.version_id,
      safetyVersionId: record.safety_version_id,
      status: record.status,
      stage: record.stage,
      error: record.error,
      createdAt: record.created_at,
      completedAt: record.completed_at,
    };
  }
}

function inspectSnapshot(path: string): SnapshotInspection {
  const database = new Database(path, { readonly: true, fileMustExist: true });
  try {
    try {
      loadSqliteVec(database);
    } catch {
      // sqlite-vec is optional; snapshots without vec_chunks remain valid.
    }
    const integrityRows = database.prepare<unknown[], { integrity_check: string }>('PRAGMA integrity_check').all();
    const integrityError = integrityRows.find((row) => row.integrity_check !== 'ok');
    if (integrityError) {
      throw new Error(`版本快照完整性检查失败：${integrityError.integrity_check}`);
    }
    const counts = countNotes(database);
    const hasVectorTable = tableExists(database, 'vec_chunks', 'main');
    return {
      ...counts,
      contentHash: hashNotes(database),
      chunkCount: countTable(database, 'note_chunks'),
      vectorCount: hasVectorTable ? countTable(database, 'vec_chunks') : 0,
      hasVectorTable,
      vectorSchema: tableSql(database, 'vec_chunks', 'main'),
    };
  } finally {
    database.close();
  }
}

function hashNotes(database: Database.Database): string {
  const hash = createHash('sha256');
  const rows = database.prepare<unknown[], NoteHashRecord>(`
    SELECT
      id, note_type, source_type, source_name, status, title, tags,
      content_markdown, audio_path, audio_length, transcript, published_at,
      created_at, updated_at
    FROM notes
    ORDER BY id ASC
  `).iterate();
  for (const row of rows) {
    hash.update(JSON.stringify([
      row.id,
      row.note_type,
      row.source_type,
      row.source_name,
      row.status,
      row.title,
      row.tags,
      row.content_markdown,
      row.audio_path,
      row.audio_length,
      row.transcript,
      row.published_at,
      row.created_at,
      row.updated_at,
    ]));
    hash.update('\n');
  }
  return hash.digest('hex');
}

function countNotes(database: Database.Database): { noteCount: number; activeNoteCount: number } {
  const row = database.prepare<unknown[], { note_count: number; active_note_count: number }>(`
    SELECT
      COUNT(*) AS note_count,
      SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_note_count
    FROM notes
  `).get();
  return {
    noteCount: row?.note_count ?? 0,
    activeNoteCount: row?.active_note_count ?? 0,
  };
}

function countTable(database: Database.Database, tableName: string): number {
  const row = database.prepare<unknown[], { count: number }>(`SELECT COUNT(*) AS count FROM ${tableName}`).get();
  return row?.count ?? 0;
}

function tableExists(database: Database.Database, tableName: string, schema: string): boolean {
  const row = database.prepare<[string], { name: string }>(`
    SELECT name FROM ${schema}.sqlite_master WHERE name = ?
  `).get(tableName);
  return Boolean(row);
}

function tableSql(database: Database.Database, tableName: string, schema: string): string | null {
  const row = database.prepare<[string], { sql: string | null }>(`
    SELECT sql FROM ${schema}.sqlite_master WHERE name = ?
  `).get(tableName);
  return row?.sql ?? null;
}

function hashSnapshotState(
  snapshotPath: string,
  config: SystemConfigSnapshot,
  audioPath: string,
): string {
  const snapshot = new Database(snapshotPath, { readonly: true, fileMustExist: true });
  try {
    return hashFullState(snapshot, config, audioPath);
  } finally {
    snapshot.close();
  }
}

function hashFullState(
  database: Database.Database,
  config: SystemConfigSnapshot,
  audioPath: string,
): string {
  const hash = createHash('sha256');
  for (const table of FULL_STATE_TABLES) {
    hash.update(`table:${table}\n`);
    const columns = database.prepare<unknown[], { name: string; pk: number }>(
      `PRAGMA table_info(${table})`,
    ).all();
    if (!columns.length) throw new Error(`应用状态缺少数据表：${table}`);
    const primaryKeys = columns.filter((column) => column.pk > 0)
      .sort((left, right) => left.pk - right.pk)
      .map((column) => `"${column.name.replaceAll('"', '""')}"`);
    const fallbackOrder = columns.map((column) => `"${column.name.replaceAll('"', '""')}"`);
    const orderBy = primaryKeys.length ? primaryKeys : fallbackOrder;
    const rows = database.prepare(`SELECT * FROM ${table} ORDER BY ${orderBy.join(', ')}`).iterate();
    for (const row of rows) {
      hash.update(stableStringify(row));
      hash.update('\n');
    }
  }
  hash.update('runtime-config\n');
  hash.update(stableStringify(config));
  hash.update('\naudio\n');
  for (const file of listFiles(audioPath)) {
    hash.update(file.relativePath);
    hash.update('\0');
    hash.update(readFileSync(file.absolutePath));
    hash.update('\n');
  }
  return hash.digest('hex');
}

function stableStringify(value: unknown): string {
  if (Buffer.isBuffer(value)) return JSON.stringify({ $buffer: value.toString('base64') });
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map((key) => (
      `${JSON.stringify(key)}:${stableStringify(object[key])}`
    )).join(',')}}`;
  }
  return JSON.stringify(value);
}

function copyDirectory(source: string, destination: string): void {
  rmSync(destination, { recursive: true, force: true });
  mkdirSync(destination, { recursive: true });
  if (!existsSync(source)) return;
  cpSync(source, destination, { recursive: true, force: true });
}

function replaceDirectory(source: string, destination: string): void {
  copyDirectory(source, destination);
}

function directorySize(path: string): number {
  return listFiles(path).reduce((total, file) => total + statSync(file.absolutePath).size, 0);
}

function listFiles(root: string): Array<{ relativePath: string; absolutePath: string }> {
  if (!existsSync(root)) return [];
  const files: Array<{ relativePath: string; absolutePath: string }> = [];
  const visit = (directory: string, prefix: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const absolutePath = resolve(directory, entry.name);
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) visit(absolutePath, relativePath);
      else if (entry.isFile()) files.push({ relativePath, absolutePath });
    }
  };
  visit(root, '');
  return files;
}
