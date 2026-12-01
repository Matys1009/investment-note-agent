import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { nowLocalIsoString } from '../common/time';
import { getDatabase } from './database';

const DEFAULT_CHAT_SESSION_TITLES = ['新的对话', '投资助手对话', '投资专题对话'] as const;

export function isDefaultChatSessionTitle(title: string): boolean {
  return DEFAULT_CHAT_SESSION_TITLES.some((defaultTitle) => defaultTitle === title);
}

export type ChatRole = 'user' | 'assistant';

export interface ChatSessionRecord {
  id: string;
  title: string;
  topic_id: string | null;
  created_at: string;
  pinned: number;
  updated_at: string;
  ended_at: string | null;
}

export interface ChatSessionSummaryRecord extends ChatSessionRecord {
  topic_name: string | null;
  last_message: string | null;
  last_message_at: string | null;
  message_count: number;
}

export interface ChatMessageRecord {
  id: string;
  session_id: string;
  role: ChatRole;
  content: string;
  metadata_json: string;
  created_at: string;
}

export interface CreateChatMessageInput {
  sessionId: string;
  role: ChatRole;
  content: string;
  metadata?: unknown;
}

export interface ChatRoundRecord {
  query_id: string;
  session_id: string;
  query_content: string;
  query_created_at: string;
  assistant_content: string;
  assistant_created_at: string;
}

export interface CreateActiveChatSessionResult {
  session: ChatSessionRecord;
  endedSessions: ChatSessionRecord[];
}

export interface EndChatSessionResult {
  session: ChatSessionRecord;
  endedNow: boolean;
}

@Injectable()
export class ChatStore {
  private db() {
    return getDatabase();
  }

  createSession(title = '新的对话', topicId?: string): ChatSessionRecord {
    const now = nowLocalIsoString();
    const record: ChatSessionRecord = {
      id: randomUUID(),
      title,
      topic_id: topicId ?? null,
      created_at: now,
      pinned: 0,
      updated_at: now,
      ended_at: null,
    };
    this.db().prepare(`
      INSERT INTO chat_sessions (
        id, title, title_manually_edited, pinned, topic_id, created_at, updated_at, ended_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.id,
      record.title,
      isDefaultChatSessionTitle(title) ? 0 : 1,
      record.pinned,
      record.topic_id,
      record.created_at,
      record.updated_at,
      record.ended_at,
    );
    return record;
  }

  createActiveSession(title = '新的对话', topicId?: string): CreateActiveChatSessionResult {
    const database = this.db();
    return database.transaction(() => {
      const activeSessions = database.prepare<[], ChatSessionRecord>(`
        SELECT *
        FROM chat_sessions
        WHERE ended_at IS NULL
        ORDER BY updated_at ASC, id ASC
      `).all();
      const now = nowLocalIsoString();

      if (activeSessions.length > 0) {
        database.prepare(`
          UPDATE chat_sessions
          SET ended_at = ?, updated_at = ?
          WHERE ended_at IS NULL
        `).run(now, now);
      }

      const session: ChatSessionRecord = {
        id: randomUUID(),
        title,
        topic_id: topicId ?? null,
        created_at: now,
        pinned: 0,
        updated_at: now,
        ended_at: null,
      };
      database.prepare(`
        INSERT INTO chat_sessions (
          id, title, title_manually_edited, pinned, topic_id, created_at, updated_at, ended_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        session.id,
        session.title,
        isDefaultChatSessionTitle(title) ? 0 : 1,
        session.pinned,
        session.topic_id,
        session.created_at,
        session.updated_at,
        session.ended_at,
      );

      return {
        session,
        endedSessions: activeSessions.map((activeSession) => ({
          ...activeSession,
          updated_at: now,
          ended_at: now,
        })),
      };
    })();
  }

  getSession(id: string): ChatSessionRecord | undefined {
    return this.db().prepare<string[], ChatSessionRecord>(`
      SELECT * FROM chat_sessions WHERE id = ?
    `).get(id);
  }

  listSessions(topicId?: string, includeAll = false): ChatSessionSummaryRecord[] {
    const whereClause = topicId
      ? 'WHERE s.topic_id = ?'
      : includeAll
        ? ''
        : 'WHERE s.topic_id IS NULL';
    return this.db().prepare<unknown[], ChatSessionSummaryRecord>(`
      SELECT
        s.id,
        CASE
          WHEN s.title_manually_edited = 0
            AND NULLIF(TRIM(s.generated_title), '') IS NOT NULL
            THEN s.generated_title
          WHEN s.title IN ('新的对话', '投资助手对话', '投资专题对话') THEN COALESCE(
            (
              SELECT first_user_message.content
              FROM chat_messages first_user_message
              WHERE first_user_message.session_id = s.id
                AND first_user_message.role = 'user'
              ORDER BY first_user_message.created_at ASC
              LIMIT 1
            ),
            s.title
          )
          ELSE s.title
        END AS title,
        s.topic_id,
        research_topic.name AS topic_name,
        s.generated_title,
        s.title_manually_edited,
        s.pinned,
        s.created_at,
        s.updated_at,
        s.ended_at,
        (
          SELECT m.content
          FROM chat_messages m
          WHERE m.session_id = s.id
          ORDER BY m.created_at DESC
          LIMIT 1
        ) AS last_message,
        (
          SELECT m.created_at
          FROM chat_messages m
          WHERE m.session_id = s.id
          ORDER BY m.created_at DESC
          LIMIT 1
        ) AS last_message_at,
        (
          SELECT COUNT(*)
          FROM chat_messages m
          WHERE m.session_id = s.id
        ) AS message_count
      FROM chat_sessions s
      LEFT JOIN research_topics research_topic ON research_topic.id = s.topic_id
      ${whereClause}
      ORDER BY s.pinned DESC, s.created_at DESC
    `).all(...(topicId ? [topicId] : []));
  }


  renameSession(id: string, title: string): ChatSessionRecord | undefined {
    const now = nowLocalIsoString();
    this.db().prepare(`
      UPDATE chat_sessions
      SET title = ?, generated_title = NULL, title_manually_edited = 1, updated_at = ?
      WHERE id = ?
    `).run(title, now, id);
    return this.getSession(id);
  }

  setInitialSessionTitle(id: string, title: string): ChatSessionRecord | undefined {
    const now = nowLocalIsoString();
    this.db().prepare(`
      UPDATE chat_sessions
      SET title = ?, updated_at = ?
      WHERE id = ? AND title_manually_edited = 0
    `).run(title, now, id);
    return this.getSession(id);
  }

  setSessionPinned(id: string, pinned: boolean): ChatSessionRecord | undefined {
    const now = nowLocalIsoString();
    this.db().prepare(`
      UPDATE chat_sessions SET pinned = ?, updated_at = ? WHERE id = ?
    `).run(pinned ? 1 : 0, now, id);
    return this.getSession(id);
  }

  deleteSession(id: string): boolean {
    const db = this.db();
    const deleteSessionWithMessages = db.transaction((sessionId: string) => {
      db.prepare(`DELETE FROM chat_messages WHERE session_id = ?`).run(sessionId);
      return db.prepare(`DELETE FROM chat_sessions WHERE id = ?`).run(sessionId);
    });
    return deleteSessionWithMessages(id).changes > 0;
  }

  touchSession(id: string, title?: string): void {
    const now = nowLocalIsoString();
    if (title) {
      this.db().prepare(`
        UPDATE chat_sessions SET title = ?, updated_at = ? WHERE id = ?
      `).run(title, now, id);
      return;
    }
    this.db().prepare(`
      UPDATE chat_sessions SET updated_at = ? WHERE id = ?
    `).run(now, id);
  }

  endSession(id: string): ChatSessionRecord | undefined {
    return this.endSessionIfActive(id)?.session;
  }

  endSessionIfActive(id: string): EndChatSessionResult | undefined {
    const database = this.db();
    return database.transaction(() => {
      const session = database.prepare<[string], ChatSessionRecord>(`
        SELECT * FROM chat_sessions WHERE id = ?
      `).get(id);
      if (!session) return undefined;
      if (session.ended_at) {
        return { session, endedNow: false };
      }

      const now = nowLocalIsoString();
      const result = database.prepare(`
        UPDATE chat_sessions
        SET ended_at = ?, updated_at = ?
        WHERE id = ? AND ended_at IS NULL
      `).run(now, now, id);
      const endedSession = database.prepare<[string], ChatSessionRecord>(`
        SELECT * FROM chat_sessions WHERE id = ?
      `).get(id);
      if (!endedSession) return undefined;
      return {
        session: endedSession,
        endedNow: result.changes > 0,
      };
    })();
  }

  endActiveSessionsExcept(currentSessionId: string): ChatSessionRecord[] {
    const database = this.db();
    return database.transaction(() => {
      const sessions = database.prepare<[string], ChatSessionRecord>(`
        SELECT *
        FROM chat_sessions
        WHERE ended_at IS NULL AND id != ?
        ORDER BY updated_at ASC, id ASC
      `).all(currentSessionId);
      if (sessions.length === 0) return [];

      const now = nowLocalIsoString();
      const update = database.prepare(`
        UPDATE chat_sessions
        SET ended_at = ?, updated_at = ?
        WHERE id = ? AND ended_at IS NULL
      `);
      for (const session of sessions) {
        update.run(now, now, session.id);
      }
      return sessions.map((session) => ({
        ...session,
        ended_at: now,
        updated_at: now,
      }));
    })();
  }

  reopenSession(id: string): ChatSessionRecord | undefined {
    const session = this.getSession(id);
    if (!session) return undefined;
    if (!session.ended_at) return session;
    const now = nowLocalIsoString();
    this.db().prepare(`
      UPDATE chat_sessions
      SET ended_at = NULL, generated_title = NULL, updated_at = ?
      WHERE id = ?
    `).run(now, id);
    return this.getSession(id);
  }

  createMessage(input: CreateChatMessageInput): ChatMessageRecord {
    const now = nowLocalIsoString();
    const record: ChatMessageRecord = {
      id: randomUUID(),
      session_id: input.sessionId,
      role: input.role,
      content: input.content,
      metadata_json: JSON.stringify(input.metadata ?? {}),
      created_at: now,
    };
    this.db().prepare(`
      INSERT INTO chat_messages (id, session_id, role, content, metadata_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      record.id,
      record.session_id,
      record.role,
      record.content,
      record.metadata_json,
      record.created_at,
    );
    this.touchSession(input.sessionId);
    return record;
  }

  getMessage(id: string): ChatMessageRecord | undefined {
    return this.db().prepare<string[], ChatMessageRecord>(`
      SELECT * FROM chat_messages WHERE id = ?
    `).get(id);
  }

  mergeMessageMetadata(
    id: string,
    patch: Record<string, unknown>,
  ): ChatMessageRecord | undefined {
    const existing = this.getMessage(id);
    if (!existing) return undefined;

    let metadata: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(existing.metadata_json) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        metadata = parsed as Record<string, unknown>;
      }
    } catch {
      metadata = {};
    }

    this.db().prepare(`
      UPDATE chat_messages SET metadata_json = ? WHERE id = ?
    `).run(JSON.stringify({ ...metadata, ...patch }), id);
    return this.getMessage(id);
  }

  listMessages(sessionId: string, limit = 50): ChatMessageRecord[] {
    return this.db().prepare<[string, number], ChatMessageRecord>(`
      SELECT * FROM chat_messages
      WHERE session_id = ?
      ORDER BY created_at DESC
      LIMIT ?
    `).all(sessionId, limit).reverse();
  }

  countCompletedRounds(): number {
    return this.db().prepare<[], { count: number }>(`
      SELECT COUNT(*) AS count
      FROM chat_messages user_message
      WHERE user_message.role = 'user'
        AND EXISTS (
          SELECT 1
          FROM chat_messages assistant_message
          WHERE assistant_message.session_id = user_message.session_id
            AND assistant_message.role = 'assistant'
            AND assistant_message.rowid > user_message.rowid
        )
    `).get()?.count ?? 0;
  }

  listRecentCompletedRounds(limit = 20): ChatRoundRecord[] {
    return this.db().prepare<[number], ChatRoundRecord>(`
      SELECT
        user_message.id AS query_id,
        user_message.session_id,
        user_message.content AS query_content,
        user_message.created_at AS query_created_at,
        (
          SELECT assistant_message.content
          FROM chat_messages assistant_message
          WHERE assistant_message.session_id = user_message.session_id
            AND assistant_message.role = 'assistant'
            AND assistant_message.rowid > user_message.rowid
          ORDER BY assistant_message.rowid ASC
          LIMIT 1
        ) AS assistant_content,
        (
          SELECT assistant_message.created_at
          FROM chat_messages assistant_message
          WHERE assistant_message.session_id = user_message.session_id
            AND assistant_message.role = 'assistant'
            AND assistant_message.rowid > user_message.rowid
          ORDER BY assistant_message.rowid ASC
          LIMIT 1
        ) AS assistant_created_at
      FROM chat_messages user_message
      WHERE user_message.role = 'user'
        AND EXISTS (
          SELECT 1
          FROM chat_messages assistant_message
          WHERE assistant_message.session_id = user_message.session_id
            AND assistant_message.role = 'assistant'
            AND assistant_message.rowid > user_message.rowid
        )
      ORDER BY user_message.rowid DESC
      LIMIT ?
    `).all(limit).reverse();
  }

  listCompletedRoundsInRange(startTime: string, endTime: string): ChatRoundRecord[] {
    return this.db().prepare<[string, string], ChatRoundRecord>(`
      SELECT
        user_message.id AS query_id,
        user_message.session_id,
        user_message.content AS query_content,
        user_message.created_at AS query_created_at,
        (
          SELECT assistant_message.content
          FROM chat_messages assistant_message
          WHERE assistant_message.session_id = user_message.session_id
            AND assistant_message.role = 'assistant'
            AND assistant_message.rowid > user_message.rowid
          ORDER BY assistant_message.rowid ASC
          LIMIT 1
        ) AS assistant_content,
        (
          SELECT assistant_message.created_at
          FROM chat_messages assistant_message
          WHERE assistant_message.session_id = user_message.session_id
            AND assistant_message.role = 'assistant'
            AND assistant_message.rowid > user_message.rowid
          ORDER BY assistant_message.rowid ASC
          LIMIT 1
        ) AS assistant_created_at
      FROM chat_messages user_message
      WHERE user_message.role = 'user'
        AND user_message.created_at >= ?
        AND user_message.created_at <= ?
        AND EXISTS (
          SELECT 1
          FROM chat_messages assistant_message
          WHERE assistant_message.session_id = user_message.session_id
            AND assistant_message.role = 'assistant'
            AND assistant_message.rowid > user_message.rowid
        )
      ORDER BY user_message.rowid ASC
    `).all(startTime, endTime);
  }

  listCompletedRoundsBySession(sessionId: string): ChatRoundRecord[] {
    return this.db().prepare<[string], ChatRoundRecord>(`
      SELECT
        user_message.id AS query_id,
        user_message.session_id,
        user_message.content AS query_content,
        user_message.created_at AS query_created_at,
        (
          SELECT assistant_message.content
          FROM chat_messages assistant_message
          WHERE assistant_message.session_id = user_message.session_id
            AND assistant_message.role = 'assistant'
            AND assistant_message.rowid > user_message.rowid
          ORDER BY assistant_message.rowid ASC
          LIMIT 1
        ) AS assistant_content,
        (
          SELECT assistant_message.created_at
          FROM chat_messages assistant_message
          WHERE assistant_message.session_id = user_message.session_id
            AND assistant_message.role = 'assistant'
            AND assistant_message.rowid > user_message.rowid
          ORDER BY assistant_message.rowid ASC
          LIMIT 1
        ) AS assistant_created_at
      FROM chat_messages user_message
      WHERE user_message.session_id = ?
        AND user_message.role = 'user'
        AND EXISTS (
          SELECT 1
          FROM chat_messages assistant_message
          WHERE assistant_message.session_id = user_message.session_id
            AND assistant_message.role = 'assistant'
            AND assistant_message.rowid > user_message.rowid
        )
      ORDER BY user_message.rowid ASC
    `).all(sessionId);
  }

  countSummarizableEndedSessions(): number {
    return this.db().prepare<[], { count: number }>(`
      SELECT COUNT(*) AS count
      FROM chat_sessions session
      WHERE session.ended_at IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM chat_messages user_message
          WHERE user_message.session_id = session.id
            AND user_message.role = 'user'
            AND EXISTS (
              SELECT 1
              FROM chat_messages assistant_message
              WHERE assistant_message.session_id = user_message.session_id
                AND assistant_message.role = 'assistant'
                AND assistant_message.rowid > user_message.rowid
            )
        )
    `).get()?.count ?? 0;
  }

  listRecentSummarizableEndedSessions(limit: number): ChatSessionRecord[] {
    return this.db().prepare<[number], ChatSessionRecord>(`
      SELECT session.*
      FROM chat_sessions session
      WHERE session.ended_at IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM chat_messages user_message
          WHERE user_message.session_id = session.id
            AND user_message.role = 'user'
            AND EXISTS (
              SELECT 1
              FROM chat_messages assistant_message
              WHERE assistant_message.session_id = user_message.session_id
                AND assistant_message.role = 'assistant'
                AND assistant_message.rowid > user_message.rowid
            )
        )
      ORDER BY session.ended_at DESC, session.rowid DESC
      LIMIT ?
    `).all(limit).reverse();
  }

  areSessionsEnded(sessionIds: string[]): boolean {
    if (sessionIds.length === 0) return true;
    const placeholders = sessionIds.map(() => '?').join(', ');
    const count = this.db().prepare<unknown[], { count: number }>(`
      SELECT COUNT(*) AS count
      FROM chat_sessions
      WHERE ended_at IS NOT NULL
        AND id IN (${placeholders})
    `).get(...sessionIds)?.count ?? 0;
    return count === sessionIds.length;
  }

  listCompletedSessionIds(options: {
    startTime: string;
    endTime: string;
    currentSessionId?: string;
    topicId: string | null;
    limit: number;
  }): string[] {
    return this.db().prepare<unknown[], { session_id: string }>(`
      SELECT DISTINCT user_message.session_id
      FROM chat_messages user_message
      JOIN chat_sessions session ON session.id = user_message.session_id
      WHERE user_message.role = 'user'
        AND session.ended_at IS NOT NULL
        AND user_message.created_at >= ?
        AND user_message.created_at <= ?
        AND user_message.session_id != ?
        AND (
          (? IS NULL AND session.topic_id IS NULL)
          OR session.topic_id = ?
        )
        AND EXISTS (
          SELECT 1
          FROM chat_messages assistant_message
          WHERE assistant_message.session_id = user_message.session_id
            AND assistant_message.role = 'assistant'
            AND assistant_message.rowid > user_message.rowid
        )
      ORDER BY user_message.created_at DESC
      LIMIT ?
    `).all(
      options.startTime,
      options.endTime,
      options.currentSessionId ?? '',
      options.topicId,
      options.topicId,
      options.limit,
    ).map((row) => row.session_id);
  }
}
