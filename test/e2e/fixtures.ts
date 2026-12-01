import { expect, type APIRequestContext } from '@playwright/test';

export const SERVER_URL = 'http://127.0.0.1:3000';
export const API_URL = `${SERVER_URL}/api`;

export interface TestNoteInput {
  noteType?: 'text' | 'voice';
  sourceType?: 'user' | 'imported';
  sourceName?: string | null;
  title: string;
  tags?: string[];
  contentMarkdown?: string;
  transcript?: string | null;
  audioPath?: string | null;
  audioLength?: number | null;
  status?: 'draft' | 'polishing' | 'active' | 'failed';
  publishedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface TestNote {
  id: string;
  title: string;
  tags: string[];
  contentMarkdown: string;
  noteType: 'text' | 'voice';
  sourceType: 'user' | 'imported';
  status: string;
  chunks?: Array<{
    id: string;
    chunkIndex: number;
    anchorId: string;
    content: string;
  }>;
}

export async function resetE2e(request: APIRequestContext): Promise<void> {
  const response = await request.post(`${SERVER_URL}/__e2e/reset`);
  expect(response.ok(), await response.text()).toBeTruthy();
}

export async function waitForE2eIdle(request: APIRequestContext): Promise<void> {
  const response = await request.post(`${SERVER_URL}/__e2e/wait`);
  expect(response.ok(), await response.text()).toBeTruthy();
}

export async function setE2eControl(
  request: APIRequestContext,
  control: { failMemoryExtraction?: boolean; failGeneration?: boolean },
): Promise<void> {
  const query = new URLSearchParams();
  if (control.failMemoryExtraction !== undefined) {
    query.set('failMemoryExtraction', String(control.failMemoryExtraction));
  }
  if (control.failGeneration !== undefined) {
    query.set('failGeneration', String(control.failGeneration));
  }
  const response = await request.post(`${SERVER_URL}/__e2e/control?${query.toString()}`);
  expect(response.ok(), await response.text()).toBeTruthy();
}

export async function createNote(
  request: APIRequestContext,
  input: TestNoteInput,
): Promise<TestNote> {
  const response = await request.post(`${API_URL}/notes`, {
    data: {
      noteType: input.noteType ?? 'text',
      sourceType: input.sourceType ?? 'user',
      sourceName: input.sourceName ?? null,
      title: input.title,
      tags: input.tags ?? [],
      contentMarkdown: input.contentMarkdown ?? '',
      transcript: input.transcript ?? null,
      audioPath: input.audioPath ?? null,
      audioLength: input.audioLength ?? null,
      status: input.status ?? 'active',
      publishedAt: input.publishedAt ?? null,
      createdAt: input.createdAt ?? null,
      updatedAt: input.updatedAt ?? null,
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json() as Promise<TestNote>;
}

export async function getNote(request: APIRequestContext, id: string): Promise<TestNote> {
  const response = await request.get(`${API_URL}/notes/${id}`);
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json() as Promise<TestNote>;
}

export type SseEvent = { event: string; data: Record<string, any> };

export function parseSse(text: string): SseEvent[] {
  return text
    .trim()
    .split(/\n\n+/)
    .map((block) => {
      const lines = block.split('\n');
      const event = lines.find((line) => line.startsWith('event: '))?.slice(7) ?? '';
      const rawData = lines.find((line) => line.startsWith('data: '))?.slice(6) ?? '{}';
      return { event, data: JSON.parse(rawData) as Record<string, any> };
    })
    .filter((item) => item.event);
}

export async function sendChat(
  request: APIRequestContext,
  input: Record<string, unknown>,
): Promise<SseEvent[]> {
  const response = await request.post(`${API_URL}/chat/messages/stream`, { data: input });
  expect(response.ok(), await response.text()).toBeTruthy();
  return parseSse(await response.text());
}

export async function mockCalls(request: APIRequestContext): Promise<any[]> {
  const response = await request.get(`${SERVER_URL}/__e2e/state`);
  expect(response.ok(), await response.text()).toBeTruthy();
  return ((await response.json()) as { calls: any[] }).calls;
}
