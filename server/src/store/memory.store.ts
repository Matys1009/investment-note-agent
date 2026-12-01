import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { nowLocalIsoString } from '../common/time';
import { getDatabase } from './database';

export const DEFAULT_PROFILE_USER_ID = 'default';

export const MEMORY_CATEGORIES = [
  'response_preference',
  'analysis_preference',
  'long_term_interest',
  'current_goal',
  'user_boundary',
] as const;

export type MemoryCategory = typeof MEMORY_CATEGORIES[number];
export type MemoryOrigin = 'realtime_extractor' | 'summarizer' | 'user_manual';
export type MemoryOperationType = 'add' | 'update' | 'delete';
export type MemoryAuditOperationType = MemoryOperationType | 'clear' | 'enable' | 'disable';

export interface UserProfileRecord {
  user_id: string;
  enabled: number;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface MemoryItemRecord {
  id: string;
  user_id: string;
  category: MemoryCategory;
  content: string;
  status: 'active' | 'deleted';
  origin: MemoryOrigin;
  created_at: string;
  updated_at: string;
}

export interface MemoryOperationRecord {
  id: string;
  user_id: string;
  query_id: string | null;
  session_id: string | null;
  memory_id: string | null;
  operation: MemoryAuditOperationType;
  origin: MemoryOrigin;
  category: MemoryCategory | null;
  content: string | null;
  previous_category: MemoryCategory | null;
  previous_content: string | null;
  task_id: string | null;
  evidence_json: string | null;
  profile_version: number;
  created_at: string;
  trigger_query: string | null;
  session_title: string | null;
}

export interface MemoryOperationPage {
  total: number;
  items: MemoryOperationRecord[];
}

export interface MemoryMutation {
  operation: MemoryOperationType;
  memoryId?: string;
  category?: MemoryCategory;
  content?: string;
}

export interface ApplyMemoryMutationsInput {
  userId?: string;
  expectedVersion?: number;
  origin: MemoryOrigin;
  queryId?: string;
  sessionId?: string;
  taskId?: string;
  evidenceByMutation?: unknown[];
  mutations: MemoryMutation[];
}

export interface MemoryMutationResult {
  profile: UserProfileRecord;
  items: MemoryItemRecord[];
  changed: boolean;
}

export class MemoryVersionConflictError extends Error {
  constructor(readonly currentVersion: number) {
    super(`User Profile version conflict: current version is ${currentVersion}`);
  }
}

@Injectable()
export class MemoryStore {
  private db() {
    return getDatabase();
  }

  getProfile(userId = DEFAULT_PROFILE_USER_ID): UserProfileRecord {
    this.ensureProfile(userId);
    return this.db().prepare<[string], UserProfileRecord>(`
      SELECT * FROM user_profiles WHERE user_id = ?
    `).get(userId)!;
  }

  listActiveItems(userId = DEFAULT_PROFILE_USER_ID): MemoryItemRecord[] {
    this.ensureProfile(userId);
    return this.db().prepare<[string], MemoryItemRecord>(`
      SELECT *
      FROM memory_items
      WHERE user_id = ? AND status = 'active'
      ORDER BY
        CASE category
          WHEN 'response_preference' THEN 1
          WHEN 'analysis_preference' THEN 2
          WHEN 'long_term_interest' THEN 3
          WHEN 'current_goal' THEN 4
          WHEN 'user_boundary' THEN 5
        END,
        created_at ASC,
        id ASC
    `).all(userId);
  }

  getActiveItem(id: string, userId = DEFAULT_PROFILE_USER_ID): MemoryItemRecord | undefined {
    return this.db().prepare<[string, string], MemoryItemRecord>(`
      SELECT * FROM memory_items
      WHERE id = ? AND user_id = ? AND status = 'active'
    `).get(id, userId);
  }

  listOperations(
    options: { limit: number; offset: number },
    userId = DEFAULT_PROFILE_USER_ID,
  ): MemoryOperationPage {
    this.ensureProfile(userId);
    const total = this.db().prepare<[string], { count: number }>(`
      SELECT COUNT(*) AS count
      FROM memory_operations
      WHERE user_id = ?
    `).get(userId)?.count ?? 0;
    const items = this.db().prepare<[string, number, number], MemoryOperationRecord>(`
      SELECT
        operation_log.*,
        trigger_message.content AS trigger_query,
        chat_sessions.title AS session_title
      FROM memory_operations operation_log
      LEFT JOIN chat_messages trigger_message
        ON trigger_message.id = operation_log.query_id
        AND trigger_message.role = 'user'
      LEFT JOIN chat_sessions
        ON chat_sessions.id = operation_log.session_id
      WHERE operation_log.user_id = ?
      ORDER BY operation_log.profile_version DESC, operation_log.created_at DESC, operation_log.id DESC
      LIMIT ? OFFSET ?
    `).all(userId, options.limit, options.offset);
    return { total, items };
  }

  applyMutations(input: ApplyMemoryMutationsInput): MemoryMutationResult {
    const userId = input.userId ?? DEFAULT_PROFILE_USER_ID;
    this.ensureProfile(userId);
    const database = this.db();

    return database.transaction(() => {
      const profile = database.prepare<[string], UserProfileRecord>(`
        SELECT * FROM user_profiles WHERE user_id = ?
      `).get(userId)!;
      if (input.expectedVersion !== undefined && profile.version !== input.expectedVersion) {
        throw new MemoryVersionConflictError(profile.version);
      }

      const resolved = input.mutations.map((mutation) => ({
        mutation,
        existing: mutation.memoryId
          ? database.prepare<[string, string], MemoryItemRecord>(`
              SELECT * FROM memory_items
              WHERE id = ? AND user_id = ? AND status = 'active'
            `).get(mutation.memoryId, userId)
          : undefined,
      }));
      const changedMutations = resolved.filter(({ mutation, existing }) => {
        if (mutation.operation === 'add') return true;
        if (!existing) throw new Error(`Memory item not found: ${mutation.memoryId}`);
        if (mutation.operation === 'delete') return true;
        return existing.category !== mutation.category || existing.content !== mutation.content;
      });

      if (changedMutations.length === 0) {
        return {
          profile,
          items: this.listActiveItems(userId),
          changed: false,
        };
      }

      const now = nowLocalIsoString();
      const nextVersion = profile.version + 1;
      for (const { mutation, existing } of changedMutations) {
        const mutationIndex = input.mutations.indexOf(mutation);
        let memoryId = mutation.memoryId;
        if (mutation.operation === 'add') {
          memoryId = randomUUID();
          database.prepare(`
            INSERT INTO memory_items (
              id, user_id, category, content, status, origin, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?)
          `).run(memoryId, userId, mutation.category, mutation.content, input.origin, now, now);
        } else if (mutation.operation === 'update') {
          database.prepare(`
            UPDATE memory_items
            SET category = ?, content = ?, origin = ?, updated_at = ?
            WHERE id = ? AND user_id = ? AND status = 'active'
          `).run(mutation.category, mutation.content, input.origin, now, memoryId, userId);
        } else {
          database.prepare(`
            UPDATE memory_items
            SET status = 'deleted', updated_at = ?
            WHERE id = ? AND user_id = ? AND status = 'active'
          `).run(now, memoryId, userId);
        }

        database.prepare(`
          INSERT INTO memory_operations (
            id, user_id, query_id, session_id, memory_id, operation, origin,
            category, content, previous_category, previous_content,
            task_id, evidence_json, profile_version, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          randomUUID(),
          userId,
          input.queryId ?? null,
          input.sessionId ?? null,
          memoryId ?? null,
          mutation.operation,
          input.origin,
          mutation.operation === 'delete' ? existing?.category ?? null : mutation.category ?? null,
          mutation.operation === 'delete' ? existing?.content ?? null : mutation.content ?? null,
          existing?.category ?? null,
          existing?.content ?? null,
          input.taskId ?? null,
          input.evidenceByMutation?.[mutationIndex] === undefined
            ? null
            : JSON.stringify(input.evidenceByMutation[mutationIndex]),
          nextVersion,
          now,
        );
      }

      database.prepare(`
        UPDATE user_profiles SET version = ?, updated_at = ? WHERE user_id = ?
      `).run(nextVersion, now, userId);

      return {
        profile: database.prepare<[string], UserProfileRecord>(`
          SELECT * FROM user_profiles WHERE user_id = ?
        `).get(userId)!,
        items: this.listActiveItems(userId),
        changed: true,
      };
    })();
  }

  clearItems(userId = DEFAULT_PROFILE_USER_ID, expectedVersion?: number): MemoryMutationResult {
    const mutations = this.listActiveItems(userId).map((item) => ({
      operation: 'delete' as const,
      memoryId: item.id,
    }));
    return this.applyMutations({
      userId,
      expectedVersion,
      origin: 'user_manual',
      mutations,
    });
  }

  setEnabled(enabled: boolean, userId = DEFAULT_PROFILE_USER_ID, expectedVersion?: number): MemoryMutationResult {
    this.ensureProfile(userId);
    const database = this.db();
    return database.transaction(() => {
      const profile = database.prepare<[string], UserProfileRecord>(`
        SELECT * FROM user_profiles WHERE user_id = ?
      `).get(userId)!;
      if (expectedVersion !== undefined && profile.version !== expectedVersion) {
        throw new MemoryVersionConflictError(profile.version);
      }
      if (Boolean(profile.enabled) === enabled) {
        return { profile, items: this.listActiveItems(userId), changed: false };
      }

      const now = nowLocalIsoString();
      const nextVersion = profile.version + 1;
      database.prepare(`
        UPDATE user_profiles SET enabled = ?, version = ?, updated_at = ? WHERE user_id = ?
      `).run(enabled ? 1 : 0, nextVersion, now, userId);
      database.prepare(`
        INSERT INTO memory_operations (
          id, user_id, operation, origin, profile_version, created_at
        ) VALUES (?, ?, ?, 'user_manual', ?, ?)
      `).run(randomUUID(), userId, enabled ? 'enable' : 'disable', nextVersion, now);

      return {
        profile: database.prepare<[string], UserProfileRecord>(`
          SELECT * FROM user_profiles WHERE user_id = ?
        `).get(userId)!,
        items: this.listActiveItems(userId),
        changed: true,
      };
    })();
  }

  beginExtractionRun(input: {
    queryId: string;
    sessionId: string;
    profileVersion: number;
    userId?: string;
  }): boolean {
    const userId = input.userId ?? DEFAULT_PROFILE_USER_ID;
    this.ensureProfile(userId);
    const now = nowLocalIsoString();
    return this.db().prepare(`
      INSERT OR IGNORE INTO memory_extraction_runs (
        query_id, user_id, session_id, profile_version_at_read,
        status, operations_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'running', 0, ?, ?)
    `).run(input.queryId, userId, input.sessionId, input.profileVersion, now, now).changes > 0;
  }

  finishExtractionRun(
    queryId: string,
    status: 'applied' | 'failed' | 'skipped',
    operationsCount: number,
    error?: string,
  ): void {
    this.db().prepare(`
      UPDATE memory_extraction_runs
      SET status = ?, operations_count = ?, error = ?, updated_at = ?
      WHERE query_id = ?
    `).run(status, operationsCount, error ?? null, nowLocalIsoString(), queryId);
  }

  beginSummarizationRun(input: {
    id: string;
    boundaryQueryId: string;
    baseProfileVersion: number;
    userId?: string;
  }): boolean {
    const userId = input.userId ?? DEFAULT_PROFILE_USER_ID;
    this.ensureProfile(userId);
    const now = nowLocalIsoString();
    return this.db().prepare(`
      INSERT OR IGNORE INTO memory_summarization_runs (
        boundary_query_id, id, user_id, base_profile_version,
        status, operations_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'running', 0, ?, ?)
    `).run(
      input.boundaryQueryId,
      input.id,
      userId,
      input.baseProfileVersion,
      now,
      now,
    ).changes > 0;
  }

  finishSummarizationRun(
    id: string,
    status: 'applied' | 'failed' | 'skipped',
    operationsCount: number,
    evidence?: unknown,
    error?: string,
  ): void {
    this.db().prepare(`
      UPDATE memory_summarization_runs
      SET status = ?, operations_count = ?, evidence_json = ?, error = ?, updated_at = ?
      WHERE id = ?
    `).run(
      status,
      operationsCount,
      evidence === undefined ? null : JSON.stringify(evidence),
      error ?? null,
      nowLocalIsoString(),
      id,
    );
  }

  cancelSummarizationRun(id: string): void {
    this.db().prepare(`
      DELETE FROM memory_summarization_runs
      WHERE id = ? AND status = 'running'
    `).run(id);
  }

  private ensureProfile(userId: string): void {
    const now = nowLocalIsoString();
    this.db().prepare(`
      INSERT OR IGNORE INTO user_profiles (user_id, enabled, version, created_at, updated_at)
      VALUES (?, 1, 0, ?, ?)
    `).run(userId, now, now);
  }
}
