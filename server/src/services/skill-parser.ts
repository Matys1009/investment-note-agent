import { readFileSync } from 'fs';

export interface ParsedSkill {
  name: string;
  description: string;
  prompt: string;
}

export function parseSkillFile(filePath: string): ParsedSkill {
  const content = readFileSync(filePath, 'utf-8');
  return parseSkillContent(content);
}

export function parseSkillContent(content: string): ParsedSkill {
  const trimmed = content.trim();
  const match = trimmed.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);

  if (!match) {
    return {
      name: '',
      description: '',
      prompt: trimmed,
    };
  }

  const frontmatter = match[1];
  const body = match[2].trim();
  const meta: Record<string, string> = {};

  for (const line of frontmatter.split('\n')) {
    const separatorIndex = line.indexOf(':');
    if (separatorIndex > 0) {
      const key = line.slice(0, separatorIndex).trim();
      const value = line.slice(separatorIndex + 1).trim();
      meta[key] = value;
    }
  }

  return {
    name: meta.name ?? '',
    description: meta.description ?? '',
    prompt: body,
  };
}
