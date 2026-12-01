import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FileJsonLogger } from '../../../../server/src/common/logging/file-json-logger';
import { runWithLogContext } from '../../../../server/src/common/logging/log-context';
import { cleanupTempDir, createTempDir } from '../../setup';

describe('FileJsonLogger', () => {
  let tempDir: string | undefined;

  afterEach(() => {
    vi.restoreAllMocks();
    if (tempDir) cleanupTempDir(tempDir);
    tempDir = undefined;
  });

  it('writes the current sessionId on every log entry', () => {
    tempDir = createTempDir('file-json-logger-');
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const logger = new FileJsonLogger(tempDir);

    runWithLogContext('session-123', () => logger.log('with session'));
    logger.log('without session');

    const entries = readFileSync(join(tempDir, 'app.log'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { time: string; sessionId: string | null });

    expect(entries.map((entry) => entry.sessionId)).toEqual([
      'session-123',
      null,
    ]);
    expect(entries.every((entry) => entry.time.endsWith('+08:00'))).toBe(true);
  });
});
