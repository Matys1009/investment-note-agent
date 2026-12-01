import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadPrompt, type PromptDefinition } from '../../../server/src/common/prompt-registry';

describe('prompt registry', () => {
  it('indexes every prompt markdown file and loads each one by id', () => {
    const promptsDir = join(process.cwd(), 'etc', 'prompts');
    const index = JSON.parse(readFileSync(join(promptsDir, 'index.json'), 'utf-8')) as {
      prompts: PromptDefinition[];
    };
    const indexedFiles = index.prompts.map((prompt) => prompt.path).sort();
    const promptFiles = readdirSync(promptsDir)
      .filter((fileName) => fileName.endsWith('.md'))
      .map((fileName) => `etc/prompts/${fileName}`)
      .sort();

    expect(new Set(index.prompts.map((prompt) => prompt.id)).size).toBe(index.prompts.length);
    expect(indexedFiles).toEqual(promptFiles);
    for (const prompt of index.prompts) {
      expect(prompt.description.trim()).not.toBe('');
      expect(loadPrompt(prompt.id).trim()).not.toBe('');
    }
  });

  it('keeps topic system prompts free of runtime placeholders', () => {
    const runtimePlaceholders = [
      'user_query',
      'session_context',
      'topic_metadata',
      'user_profile',
      'financial_skill',
      'knowledge_base_notes',
      'chat_archive',
      'available_roles',
      'role_outputs',
    ];
    const topicPromptIds = [
      'topic-direct-answer',
      'topic-financial-skill-card',
      'topic-role-contrarian-investor',
      'topic-role-financial-report-analyst',
      'topic-role-industry-strategist',
      'topic-role-short-term-trader',
      'topic-role-signal-chief',
      'topic-role-valuation-analyst',
      'topic-synthesis',
      'topic-role-router',
    ];

    for (const promptId of topicPromptIds) {
      const content = loadPrompt(promptId);
      for (const placeholder of runtimePlaceholders) {
        expect(content).not.toContain(`{${placeholder}}`);
      }
    }
  });

  it('keeps runtime input descriptions out of system prompts', () => {
    const promptsDir = join(process.cwd(), 'etc', 'prompts');
    for (const fileName of readdirSync(promptsDir).filter((name) => name.endsWith('.md'))) {
      const content = readFileSync(join(promptsDir, fileName), 'utf-8');
      expect(content).not.toMatch(/^# 输入$/m);
    }
  });

  it('registers exactly the six built-in topic research role prompts', () => {
    const promptsDir = join(process.cwd(), 'etc', 'prompts');
    const index = JSON.parse(readFileSync(join(promptsDir, 'index.json'), 'utf-8')) as {
      prompts: PromptDefinition[];
    };
    expect(index.prompts
      .map((prompt) => prompt.id)
      .filter((promptId) => promptId.startsWith('topic-role-') && promptId !== 'topic-role-router')
      .sort()).toEqual([
      'topic-role-contrarian-investor',
      'topic-role-financial-report-analyst',
      'topic-role-industry-strategist',
      'topic-role-short-term-trader',
      'topic-role-signal-chief',
      'topic-role-valuation-analyst',
    ]);
  });
});
