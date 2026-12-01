import { Injectable, Inject } from '@nestjs/common';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { findProjectRoot } from '../config/loader';
import {
  CreateSkillInput,
  SkillRecord,
  SkillStore,
  UpdateSkillInput,
} from '../store/skill.store';

function skillsDirectory(): string {
  return join(findProjectRoot(), 'etc', 'skills');
}

function skillFilePath(id: string): string {
  return join(skillsDirectory(), id, 'SKILL.md');
}

function toFrontmatter(input: { name: string; description: string }): string {
  return `---\nname: ${input.name}\ndescription: ${input.description}\n---\n`;
}

function ensureSkillsDirectory(): void {
  const dir = skillsDirectory();
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

@Injectable()
export class SkillService {
  constructor(
    @Inject(SkillStore)
    private readonly skillStore: SkillStore,
  ) {}

  list(): SkillRecord[] {
    return this.skillStore.list();
  }

  getById(id: string): SkillRecord | undefined {
    return this.skillStore.getById(id);
  }

  create(input: CreateSkillInput): SkillRecord {
    const id = input.id ?? this.generateSkillId(input.name);
    ensureSkillsDirectory();
    const dir = join(skillsDirectory(), id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'SKILL.md'),
      `${toFrontmatter({ name: input.name, description: input.description })}\n${input.prompt.trim()}\n`,
    );
    return this.skillStore.create({ ...input, id });
  }

  update(id: string, input: UpdateSkillInput): SkillRecord | undefined {
    const existing = this.skillStore.getById(id);
    if (!existing) {
      return undefined;
    }

    const record = this.skillStore.update(id, input);
    if (!record) {
      return undefined;
    }

    const filePath = skillFilePath(id);
    if (existsSync(filePath)) {
      writeFileSync(
        filePath,
        `${toFrontmatter({ name: record.name, description: record.description })}\n${record.prompt.trim()}\n`,
      );
    }
    return record;
  }

  delete(id: string): boolean {
    const filePath = skillFilePath(id);
    if (existsSync(filePath)) {
      const dir = join(skillsDirectory(), id);
      rmSync(dir, { recursive: true, force: true });
    }
    return this.skillStore.delete(id);
  }

  syncFilesystem(previousIds: string[]): void {
    const records = this.skillStore.list();
    const nextIds = new Set(records.map((record) => record.id));
    for (const id of previousIds) {
      if (nextIds.has(id)) continue;
      rmSync(join(skillsDirectory(), id), { recursive: true, force: true });
    }
    ensureSkillsDirectory();
    for (const record of records) {
      const dir = join(skillsDirectory(), record.id);
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, 'SKILL.md'),
        `${toFrontmatter(record)}\n${record.prompt.trim()}\n`,
      );
    }
  }

  private generateSkillId(name: string): string {
    const base = name
      .toLowerCase()
      .replace(/[^\w一-龥]+/g, '-')
      .replace(/^-|-$/g, '');
    const id = `${base || 'skill'}-${Date.now()}`;
    return id;
  }
}
