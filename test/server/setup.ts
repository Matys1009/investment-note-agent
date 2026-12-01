import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initializeDatabase, resetDatabaseForTesting } from '../../server/src/store/database';

process.env.CONFIG_PATH = process.env.CONFIG_PATH ?? 'etc/config.test.json';

export function createTempDir(prefix = 'inv-note-test-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function resetTestDatabase(dbDir: string, embeddingDim = 128): void {
  resetDatabaseForTesting();
  initializeDatabase(join(dbDir, 'test.db'), embeddingDim);
}

export function cleanupTempDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
}
