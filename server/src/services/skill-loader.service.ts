import { Injectable, Inject } from '@nestjs/common';
import { existsSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { findProjectRoot } from '../config/loader';
import { parseSkillFile } from './skill-parser';
import { SkillStore } from '../store/skill.store';

@Injectable()
export class SkillLoader {
  constructor(
    @Inject(SkillStore)
    private readonly skillStore: SkillStore,
  ) {}

  load(): void {
    const skillsDir = join(findProjectRoot(), 'etc', 'skills');
    if (!existsSync(skillsDir)) {
      return;
    }

    const existingSkills = this.skillStore.list();
    const foundIds = new Set<string>();

    const entries = readdirSync(skillsDir);
    for (const entry of entries) {
      const skillPath = join(skillsDir, entry);
      const stat = statSync(skillPath);
      if (!stat.isDirectory()) {
        continue;
      }

      const skillFile = join(skillPath, 'SKILL.md');
      if (!existsSync(skillFile)) {
        continue;
      }

      const parsed = parseSkillFile(skillFile);
      if (!parsed.name) {
        continue;
      }

      foundIds.add(entry);
      this.skillStore.upsert({
        id: entry,
        name: parsed.name,
        description: parsed.description,
        prompt: parsed.prompt,
      });
    }

    for (const skill of existingSkills) {
      if (!foundIds.has(skill.id)) {
        this.skillStore.delete(skill.id);
      }
    }
  }
}
