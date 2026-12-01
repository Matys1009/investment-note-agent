import type Database from 'better-sqlite3';
import { load } from 'sqlite-vec';

export interface SqliteVecStatus {
  available: boolean;
  version?: string;
  error?: string;
}

let status: SqliteVecStatus | null = null;

export function resetSqliteVecStatus(): void {
  status = null;
}


export function tryLoadSqliteVec(db: Database.Database): SqliteVecStatus {
  if (status) {
    return status;
  }

  try {
    load(db);
    const row = db.prepare<unknown[], { version: string }>(
      'SELECT vec_version() AS version',
    ).get();
    status = { available: true, version: row?.version };
  } catch (error) {
    status = {
      available: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  return status;
}

export function getSqliteVecStatus(): SqliteVecStatus {
  return status ?? { available: false, error: 'sqlite-vec has not been initialized' };
}

export function vectorToBuffer(vector: number[]): Buffer {
  return Buffer.from(new Float32Array(vector).buffer);
}
