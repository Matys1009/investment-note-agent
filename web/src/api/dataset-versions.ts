declare const __API_BASE_URL__: string;
const API_BASE = __API_BASE_URL__;

export type DatasetVersionType = 'manual' | 'safety';

export interface DatasetVersion {
  id: string;
  name: string;
  description: string | null;
  versionType: DatasetVersionType;
  status: string;
  noteCount: number;
  activeNoteCount: number;
  contentHash: string | null;
  stateHash: string | null;
  snapshotScope: 'notes' | 'full';
  fileSizeBytes: number | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
  isCurrent: boolean;
}

export interface CurrentDatasetVersion {
  contentHash: string;
  stateHash: string;
  noteCount: number;
  activeNoteCount: number;
  matchedVersionIds: string[];
}

export interface DatasetVersionSwitch {
  id: string;
  versionId: string;
  safetyVersionId: string | null;
  status: string;
  stage: string;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}

async function request<T>(path = '', init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}/dataset-versions${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { message?: string | string[] } | null;
    const message = Array.isArray(body?.message) ? body.message.join('；') : body?.message;
    throw new Error(message || `数据版本请求失败（${response.status}）`);
  }
  return response.json() as Promise<T>;
}

export async function fetchDatasetVersions(limit = 100): Promise<DatasetVersion[]> {
  const result = await request<{ items: DatasetVersion[] }>(`?limit=${limit}`);
  return result.items;
}

export function fetchCurrentDatasetVersion(): Promise<CurrentDatasetVersion> {
  return request<CurrentDatasetVersion>('/current');
}

export function createDatasetVersion(input: { name: string; description?: string }): Promise<DatasetVersion> {
  return request<DatasetVersion>('', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function switchDatasetVersion(id: string): Promise<DatasetVersionSwitch> {
  return request<DatasetVersionSwitch>(`/${encodeURIComponent(id)}/switch`, {
    method: 'POST',
  });
}

export function deleteDatasetVersion(id: string): Promise<{ id: string; name: string }> {
  return request<{ id: string; name: string }>(`/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
