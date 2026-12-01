import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { getDatabase } from './database';
import { normalizeLocalDateTime, nowLocalIsoString } from '../common/time';

export interface SkillRecord {
  id: string;
  name: string;
  description: string;
  prompt: string;
  created_at: string;
}

export interface CreateSkillInput {
  id?: string;
  name: string;
  description: string;
  prompt: string;
  created_at?: string;
}

export interface UpdateSkillInput {
  name?: string;
  description?: string;
  prompt?: string;
}

@Injectable()
export class SkillStore {
  private db() {
    return getDatabase();
  }

  list(): SkillRecord[] {
    const stmt = this.db().prepare<unknown[], SkillRecord>(`
      SELECT * FROM skills ORDER BY created_at DESC
    `);
    return stmt.all();
  }

  getById(id: string): SkillRecord | undefined {
    const stmt = this.db().prepare<string[], SkillRecord>(`
      SELECT * FROM skills WHERE id = ?
    `);
    return stmt.get(id);
  }

  create(input: CreateSkillInput): SkillRecord {
    const now = nowLocalIsoString();
    const record: SkillRecord = {
      id: input.id ?? randomUUID(),
      name: input.name,
      description: input.description,
      prompt: input.prompt,
      created_at: normalizeLocalDateTime(input.created_at) ?? now,
    };

    const stmt = this.db().prepare(`
      INSERT INTO skills (id, name, description, prompt, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    stmt.run(record.id, record.name, record.description, record.prompt, record.created_at);
    return record;
  }

  update(id: string, input: UpdateSkillInput): SkillRecord | undefined {
    const existing = this.getById(id);
    if (!existing) return undefined;

    const record: SkillRecord = {
      ...existing,
      ...(input.name !== undefined && { name: input.name }),
      ...(input.description !== undefined && { description: input.description }),
      ...(input.prompt !== undefined && { prompt: input.prompt }),
    };

    const stmt = this.db().prepare(`
      UPDATE skills SET
        name = ?,
        description = ?,
        prompt = ?
      WHERE id = ?
    `);
    stmt.run(record.name, record.description, record.prompt, id);
    return record;
  }

  delete(id: string): boolean {
    const stmt = this.db().prepare(`
      DELETE FROM skills WHERE id = ?
    `);
    const result = stmt.run(id);
    return result.changes > 0;
  }

  upsert(input: CreateSkillInput): SkillRecord {
    const existing = this.getById(input.id ?? '');
    if (existing) {
      return this.update(existing.id, {
        name: input.name,
        description: input.description,
        prompt: input.prompt,
      })!;
    }
    return this.create(input);
  }
}
