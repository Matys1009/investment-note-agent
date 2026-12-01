import { Injectable, Logger } from '@nestjs/common';
import { nowLocalIsoString } from '../common/time';
import { getDatabase } from './database';
import { getSqliteVecStatus, vectorToBuffer } from './sqlite-vec';

export interface PersistedChatSessionTopic {
  id: string;
  sessionId: string;
  topicOrder: number;
  title: string;
  content: string;
  summaryText: string | null;
  roundIds: string[];
  startedAt: string;
  endedAt: string;
  ftsTitle: string;
  ftsContent: string;
  topicEmbedding?: number[];
  summaryEmbedding?: number[];
  embeddingModel?: string;
  embeddingDim?: number;
}

export interface ChatSessionTopicRecord {
  id: string;
  session_id: string;
  topic_order: number;
  title: string;
  content: string;
  summary_text: string | null;
  round_ids_json: string;
  started_at: string;
  ended_at: string;
  topic_embedding_model: string | null;
  topic_embedding_dim: number | null;
  topic_vector_rowid: number | null;
  summary_embedding_model: string | null;
  summary_embedding_dim: number | null;
  summary_vector_rowid: number | null;
  created_at: string;
  updated_at: string;
}

export interface ChatSessionTopicSearchResult extends ChatSessionTopicRecord {
  score: number;
  distance?: number;
}

@Injectable()
export class ChatArchiveStore {
  private readonly logger = new Logger(ChatArchiveStore.name);

  private db() {
    return getDatabase();
  }

  isVectorAvailable(): boolean {
    if (!getSqliteVecStatus().available) return false;
    const rows = this.db().prepare<unknown[], { name: string }>(`
      SELECT name FROM sqlite_master
      WHERE type = 'table' AND name IN (
        'vec_chat_session_topics',
        'vec_chat_session_topic_summaries'
      )
    `).all();
    return rows.length === 2;
  }

  replaceSessionTopics(
    sessionId: string,
    topics: PersistedChatSessionTopic[],
    generatedTitle: string | null = null,
  ): void {
    const db = this.db();
    const now = nowLocalIsoString();
    const vectorAvailable = this.isVectorAvailable();
    const transaction = db.transaction(() => {
      db.prepare('DELETE FROM chat_session_topics WHERE session_id = ?').run(sessionId);
      db.prepare(`
        UPDATE chat_sessions SET generated_title = ? WHERE id = ?
      `).run(generatedTitle, sessionId);

      const insertTopicVector = vectorAvailable
        ? db.prepare('INSERT INTO vec_chat_session_topics(embedding) VALUES (?)')
        : null;
      const insertSummaryVector = vectorAvailable
        ? db.prepare('INSERT INTO vec_chat_session_topic_summaries(embedding) VALUES (?)')
        : null;
      const insertTopic = db.prepare(`
        INSERT INTO chat_session_topics (
          id, session_id, topic_order, title, content, summary_text,
          round_ids_json, started_at, ended_at,
          topic_embedding_model, topic_embedding_dim, topic_vector_rowid,
          summary_embedding_model, summary_embedding_dim, summary_vector_rowid,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertFts = db.prepare(`
        INSERT INTO chat_session_topic_fts (topic_id, session_id, title, content)
        VALUES (?, ?, ?, ?)
      `);

      for (const topic of topics) {
        const topicVectorRowId = insertTopicVector && topic.topicEmbedding
          ? Number(insertTopicVector.run(vectorToBuffer(topic.topicEmbedding)).lastInsertRowid)
          : null;
        const summaryVectorRowId = insertSummaryVector && topic.summaryEmbedding
          ? Number(insertSummaryVector.run(vectorToBuffer(topic.summaryEmbedding)).lastInsertRowid)
          : null;
        insertTopic.run(
          topic.id,
          topic.sessionId,
          topic.topicOrder,
          topic.title,
          topic.content,
          topic.summaryText,
          JSON.stringify(topic.roundIds),
          topic.startedAt,
          topic.endedAt,
          topicVectorRowId === null ? null : topic.embeddingModel ?? null,
          topicVectorRowId === null ? null : topic.embeddingDim ?? null,
          topicVectorRowId,
          summaryVectorRowId === null ? null : topic.embeddingModel ?? null,
          summaryVectorRowId === null ? null : topic.embeddingDim ?? null,
          summaryVectorRowId,
          now,
          now,
        );
        insertFts.run(topic.id, topic.sessionId, topic.ftsTitle, topic.ftsContent);
      }
    });

    transaction();
    this.logger.log(JSON.stringify({
      event: 'chat_session_topics_persisted',
      sessionId,
      topicCount: topics.length,
      topicVectorCount: topics.filter((topic) => topic.topicEmbedding).length,
      summaryVectorCount: topics.filter((topic) => topic.summaryEmbedding).length,
      vectorAvailable,
    }));
  }

  listBySession(sessionId: string): ChatSessionTopicRecord[] {
    return this.db().prepare<string[], ChatSessionTopicRecord>(`
      SELECT * FROM chat_session_topics
      WHERE session_id = ?
      ORDER BY topic_order ASC
    `).all(sessionId);
  }

  listIndexedSessionIds(sessionIds: string[]): string[] {
    if (sessionIds.length === 0) return [];
    const placeholders = sessionIds.map(() => '?').join(',');
    return this.db().prepare<string[], { session_id: string }>(`
      SELECT DISTINCT session_id
      FROM chat_session_topics
      WHERE session_id IN (${placeholders})
    `).all(...sessionIds).map((row) => row.session_id);
  }

  listCandidateTopicIds(options: {
    startTime: string;
    endTime: string;
    currentSessionId?: string;
    topicId: string | null;
    limit: number;
  }): string[] {
    const currentSessionId = options.currentSessionId ?? '';
    return this.db().prepare<unknown[], { id: string }>(`
      SELECT topic.id AS id
      FROM chat_session_topics topic
      JOIN chat_sessions session ON session.id = topic.session_id
      WHERE topic.ended_at >= ?
        AND topic.started_at <= ?
        AND topic.session_id != ?
        AND session.ended_at IS NOT NULL
        AND (
          (? IS NULL AND session.topic_id IS NULL)
          OR session.topic_id = ?
        )
      ORDER BY topic.ended_at DESC, topic.topic_order ASC
      LIMIT ?
    `).all(
      options.startTime,
      options.endTime,
      currentSessionId,
      options.topicId,
      options.topicId,
      options.limit,
    )
      .map((row) => row.id);
  }

  getByIds(topicIds: string[]): ChatSessionTopicRecord[] {
    if (topicIds.length === 0) return [];
    const placeholders = topicIds.map(() => '?').join(',');
    return this.db().prepare<string[], ChatSessionTopicRecord>(`
      SELECT * FROM chat_session_topics WHERE id IN (${placeholders})
    `).all(...topicIds);
  }

  searchFts(query: string, limit: number, topicIds: string[]): ChatSessionTopicSearchResult[] {
    if (!query || topicIds.length === 0) return [];
    const placeholders = topicIds.map(() => '?').join(',');
    return this.db().prepare<unknown[], ChatSessionTopicSearchResult>(`
      SELECT t.*, bm25(chat_session_topic_fts) AS score
      FROM chat_session_topic_fts
      JOIN chat_session_topics t ON t.id = chat_session_topic_fts.topic_id
      WHERE chat_session_topic_fts MATCH ?
        AND t.id IN (${placeholders})
      ORDER BY score ASC
      LIMIT ?
    `).all(query, ...topicIds, limit);
  }

  searchTopicVector(
    embedding: number[],
    limit: number,
    topicIds: string[],
  ): ChatSessionTopicSearchResult[] {
    return this.searchVector(
      'vec_chat_session_topics',
      'topic_vector_rowid',
      embedding,
      limit,
      topicIds,
    );
  }

  searchSummaryVector(
    embedding: number[],
    limit: number,
    topicIds: string[],
  ): ChatSessionTopicSearchResult[] {
    return this.searchVector(
      'vec_chat_session_topic_summaries',
      'summary_vector_rowid',
      embedding,
      limit,
      topicIds,
    );
  }

  private searchVector(
    tableName: string,
    rowIdColumn: string,
    embedding: number[],
    limit: number,
    topicIds: string[],
  ): ChatSessionTopicSearchResult[] {
    if (!this.isVectorAvailable() || topicIds.length === 0) return [];
    const placeholders = topicIds.map(() => '?').join(',');
    return this.db().prepare<unknown[], ChatSessionTopicSearchResult>(`
      SELECT t.*, v.distance AS score, v.distance AS distance
      FROM ${tableName} v
      JOIN chat_session_topics t ON t.${rowIdColumn} = v.rowid
      WHERE v.embedding MATCH ? AND k = ?
        AND t.id IN (${placeholders})
      ORDER BY v.distance ASC
    `).all(vectorToBuffer(embedding), limit, ...topicIds);
  }
}
