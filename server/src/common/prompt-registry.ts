import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { findProjectRoot } from '../config/loader';

export interface PromptDefinition {
  id: string;
  description: string;
  path: string;
}

interface PromptIndex {
  prompts: PromptDefinition[];
}

let registryCache: Map<string, PromptDefinition> | undefined;
const promptContentCache = new Map<string, string>();

function loadRegistry(): Map<string, PromptDefinition> {
  if (registryCache) return registryCache;

  const projectRoot = findProjectRoot();
  const indexPath = resolve(projectRoot, 'etc', 'prompts', 'index.json');
  const promptsRoot = resolve(projectRoot, 'etc', 'prompts');
  const parsed = JSON.parse(readFileSync(indexPath, 'utf-8')) as Partial<PromptIndex>;
  if (!Array.isArray(parsed.prompts)) {
    throw new Error(`Invalid prompt index: ${indexPath} must contain a prompts array`);
  }

  const registry = new Map<string, PromptDefinition>();
  for (const entry of parsed.prompts) {
    if (!entry || typeof entry.id !== 'string' || !entry.id.trim()) {
      throw new Error(`Invalid prompt index entry in ${indexPath}: id is required`);
    }
    if (typeof entry.description !== 'string' || !entry.description.trim()) {
      throw new Error(`Invalid prompt index entry "${entry.id}": description is required`);
    }
    if (typeof entry.path !== 'string' || !entry.path.trim()) {
      throw new Error(`Invalid prompt index entry "${entry.id}": path is required`);
    }
    if (registry.has(entry.id)) {
      throw new Error(`Duplicate prompt id in ${indexPath}: ${entry.id}`);
    }

    const resolvedPath = resolve(projectRoot, entry.path);
    const relativePath = relative(promptsRoot, resolvedPath);
    if (relativePath.startsWith('..') || isAbsolute(relativePath)) {
      throw new Error(`Prompt path must stay inside etc/prompts: ${entry.path}`);
    }
    registry.set(entry.id, entry);
  }

  registryCache = registry;
  return registry;
}

export function getPromptDefinition(promptId: string): PromptDefinition {
  const definition = loadRegistry().get(promptId);
  if (!definition) {
    throw new Error(`Prompt id not found in etc/prompts/index.json: ${promptId}`);
  }
  return definition;
}

export function loadPrompt(promptId: string): string {
  const cached = promptContentCache.get(promptId);
  if (cached !== undefined) return cached;

  const definition = getPromptDefinition(promptId);
  const filePath = resolve(findProjectRoot(), definition.path);
  const content = readFileSync(filePath, 'utf-8');
  promptContentCache.set(promptId, content);
  return content;
}
