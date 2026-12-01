import type { Note, NoteSearchResponse } from './notes';

declare const __API_BASE_URL__: string;
const API_BASE = typeof __API_BASE_URL__ === 'string' ? __API_BASE_URL__ : '/api';

export interface ResearchTopic {
  id: string;
  name: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ResearchTopicTag {
  id: string;
  name: string;
  noteCount: number;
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

export function listResearchTopics(): Promise<{ items: ResearchTopic[] }> {
  return request('/topic-research', { cache: 'no-store' });
}

export function fetchResearchTopic(topicId: string): Promise<ResearchTopic> {
  return request(`/topic-research/${encodeURIComponent(topicId)}`);
}

export function listResearchTopicTags(): Promise<{ total: number; items: ResearchTopicTag[] }> {
  return request('/topic-research/tags');
}

export function createResearchTopic(input: { name: string; tags: string[] }): Promise<ResearchTopic> {
  return request('/topic-research', { method: 'POST', body: JSON.stringify(input) });
}

export function updateResearchTopic(topicId: string, input: { name: string; tags: string[] }): Promise<ResearchTopic> {
  return request(`/topic-research/${encodeURIComponent(topicId)}`, { method: 'PUT', body: JSON.stringify(input) });
}

export function deleteResearchTopic(topicId: string): Promise<{ success: boolean }> {
  return request(`/topic-research/${encodeURIComponent(topicId)}`, { method: 'DELETE' });
}

export function listResearchTopicNotes(
  topicId: string,
  limit = 50,
  offset = 0,
): Promise<{ total: number; items: Note[] }> {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  return request(`/topic-research/${encodeURIComponent(topicId)}/notes?${params.toString()}`);
}

export function searchResearchTopicNotes(
  topicId: string,
  keyword: string,
  limit = 20,
  offset = 0,
  searchType: 'keyword' | 'semantic' | 'all' = 'keyword',
): Promise<NoteSearchResponse> {
  const params = new URLSearchParams({
    q: keyword,
    limit: String(limit),
    offset: String(offset),
    searchType,
  });
  return request(`/topic-research/${encodeURIComponent(topicId)}/notes?${params.toString()}`);
}
