import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { nowLocalIsoString } from '../common/time';
import { getDatabase } from './database';

export interface ResearchTopicRecord {
  id: string;
  name: string;
  tags_json: string;
  created_at: string;
  updated_at: string;
}

@Injectable()
export class ResearchTopicStore {
  private db() {
    return getDatabase();
  }

  list(): ResearchTopicRecord[] {
    return this.db().prepare<[], ResearchTopicRecord>(`
      SELECT * FROM research_topics
      ORDER BY updated_at DESC, created_at DESC
    `).all();
  }

  count(): number {
    return this.db().prepare<[], { count: number }>(`
      SELECT COUNT(*) AS count FROM research_topics
    `).get()?.count ?? 0;
  }

  getById(id: string): ResearchTopicRecord | undefined {
    return this.db().prepare<[string], ResearchTopicRecord>(`
      SELECT * FROM research_topics WHERE id = ?
    `).get(id);
  }

  create(name: string, tags: string[]): ResearchTopicRecord {
    const now = nowLocalIsoString();
    const record: ResearchTopicRecord = {
      id: randomUUID(),
      name,
      tags_json: JSON.stringify(tags),
      created_at: now,
      updated_at: now,
    };
    this.db().prepare(`
      INSERT INTO research_topics (id, name, tags_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(record.id, record.name, record.tags_json, record.created_at, record.updated_at);
    return record;
  }

  update(id: string, name: string, tags: string[]): ResearchTopicRecord | undefined {
    const now = nowLocalIsoString();
    this.db().prepare(`
      UPDATE research_topics
      SET name = ?, tags_json = ?, updated_at = ?
      WHERE id = ?
    `).run(name, JSON.stringify(tags), now, id);
    return this.getById(id);
  }

  delete(id: string): boolean {
    return this.db().prepare(`DELETE FROM research_topics WHERE id = ?`).run(id).changes > 0;
  }
}
