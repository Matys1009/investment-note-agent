import { AsyncLocalStorage } from 'node:async_hooks';

interface LogContextStore {
  sessionId: string | null;
}

const storage = new AsyncLocalStorage<LogContextStore>();

export function runWithLogContext<T>(
  sessionId: string | null,
  callback: () => T,
): T {
  return storage.run({ sessionId }, callback);
}

export function bindLogContext<TArgs extends unknown[], TResult>(
  callback: (...args: TArgs) => TResult,
): (...args: TArgs) => TResult {
  const store = storage.getStore();
  if (!store) return callback;
  return (...args) => storage.run(store, () => callback(...args));
}

export function setLogSessionId(sessionId: string): void {
  const normalized = sessionId.trim();
  if (!normalized) return;
  const store = storage.getStore();
  if (store) store.sessionId = normalized;
}

export function getLogSessionId(): string | null {
  return storage.getStore()?.sessionId ?? null;
}
