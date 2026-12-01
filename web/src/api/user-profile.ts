declare const __API_BASE_URL__: string;
const API_BASE = typeof __API_BASE_URL__ === 'string' ? __API_BASE_URL__ : '/api';

export type MemoryCategory =
  | 'response_preference'
  | 'analysis_preference'
  | 'long_term_interest'
  | 'current_goal'
  | 'user_boundary';

export type MemoryOrigin = 'realtime_extractor' | 'summarizer' | 'user_manual';

export interface UserMemoryItem {
  memoryId: string;
  category: MemoryCategory;
  content: string;
  origin: MemoryOrigin;
  createdAt: string;
  updatedAt: string;
}

export interface UserProfile {
  enabled: boolean;
  version: number;
  items: UserMemoryItem[];
}

export type UserMemoryMutation =
  | { operation: 'add'; category: MemoryCategory; content: string }
  | { operation: 'update'; memoryId: string; category: MemoryCategory; content: string }
  | { operation: 'delete'; memoryId: string };

export type MemoryAuditOperation = 'add' | 'update' | 'delete' | 'clear' | 'enable' | 'disable';

export interface MemoryOperation {
  operationId: string;
  memoryId: string | null;
  operation: MemoryAuditOperation;
  origin: MemoryOrigin;
  category: MemoryCategory | null;
  content: string | null;
  previousCategory: MemoryCategory | null;
  previousContent: string | null;
  queryId: string | null;
  sessionId: string | null;
  triggerQuery: string | null;
  sessionTitle: string | null;
  taskId: string | null;
  evidence: unknown;
  profileVersion: number;
  createdAt: string;
}

export interface MemoryOperationsPage {
  total: number;
  items: MemoryOperation[];
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '请求失败');
    throw new Error(`${response.status}: ${text}`);
  }
  return response.json() as Promise<T>;
}

export function fetchUserProfile(): Promise<UserProfile> {
  return request<UserProfile>('/user-profile');
}

export function fetchMemoryOperations(limit = 20, offset = 0): Promise<MemoryOperationsPage> {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  return request<MemoryOperationsPage>(`/user-profile/operations?${params.toString()}`);
}

export function createUserMemory(
  input: { category: MemoryCategory; content: string; expectedVersion: number },
): Promise<UserProfile> {
  return request<UserProfile>('/user-profile/items', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function applyUserMemoryMutations(
  operations: UserMemoryMutation[],
  expectedVersion: number,
): Promise<UserProfile> {
  return request<UserProfile>('/user-profile/mutations', {
    method: 'POST',
    body: JSON.stringify({ operations, expectedVersion }),
  });
}

export function updateUserMemory(
  memoryId: string,
  input: { category: MemoryCategory; content: string; expectedVersion: number },
): Promise<UserProfile> {
  return request<UserProfile>(`/user-profile/items/${encodeURIComponent(memoryId)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export function deleteUserMemory(memoryId: string, expectedVersion: number): Promise<UserProfile> {
  return request<UserProfile>(`/user-profile/items/${encodeURIComponent(memoryId)}`, {
    method: 'DELETE',
    body: JSON.stringify({ expectedVersion }),
  });
}

export function clearUserMemories(expectedVersion: number): Promise<UserProfile> {
  return request<UserProfile>('/user-profile/items', {
    method: 'DELETE',
    body: JSON.stringify({ expectedVersion }),
  });
}

export function setUserProfileEnabled(enabled: boolean, expectedVersion: number): Promise<UserProfile> {
  return request<UserProfile>('/user-profile/enabled', {
    method: 'PUT',
    body: JSON.stringify({ enabled, expectedVersion }),
  });
}
