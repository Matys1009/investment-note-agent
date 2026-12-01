import { existsSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import type { AppConfig } from './types';
import { validateConfig } from './validate-config';

let cachedConfig: AppConfig | null = null;
let cachedPath: string | null = null;

export function findProjectRoot(): string {
  let dir = process.cwd();
  while (dir !== '/') {
    if (existsSync(join(dir, 'package.json'))) {
      return dir;
    }
    const parent = resolve(dir, '..');
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  throw new Error('Could not find project root (package.json)');
}

export function loadConfig(configPath?: string): AppConfig {
  const path = configPath ?? getConfigPath();
  if (cachedConfig && cachedPath === path) {
    return cachedConfig;
  }

  if (!existsSync(path)) {
    throw new Error(`Config file not found: ${path}`);
  }

  const raw = readFileSync(path, 'utf-8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid JSON in config file ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }

  cachedConfig = validateConfig(parsed);
  cachedPath = path;
  return cachedConfig;
}

export function getConfigPath(): string {
  if (process.env.CONFIG_PATH) {
    return resolve(process.env.CONFIG_PATH);
  }
  return join(findProjectRoot(), 'etc', 'config.json');
}

export function replaceCachedConfig(path: string, config: AppConfig): void {
  cachedPath = path;
  cachedConfig = config;
}
