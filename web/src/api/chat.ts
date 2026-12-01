declare const __API_BASE_URL__: string;
const API_BASE = typeof __API_BASE_URL__ === 'string' ? __API_BASE_URL__ : '/api';

export interface ChatSession {
  id: string;
  title: string;
  topicId?: string | null;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  endedAt?: string | null;
}

export interface ChatSessionSummary extends ChatSession {
  topicName?: string | null;
  lastMessage: string | null;
  lastMessageAt: string | null;
  messageCount: number;
}

export interface ChatCitationChunk {
  chunkId?: string;
  chunkIndex?: number;
  anchorId?: string;
  label: string;
  content?: string;
}

export interface ChatCitation {
  noteId: string;
  title: string;
  updatedAt?: string;
  label: string;
  preview?: string;
  chunks: ChatCitationChunk[];
}

export interface ChatArchiveReference {
  label: string;
  topicId: string;
  topicTitle: string;
  topicSummary?: string;
  sessionId: string;
  sessionTitle: string;
  roundIds: string[];
  startedAt: string;
  endedAt: string;
}

export interface TopicSuggestion {
  topicId: string;
  name: string;
  tags: string[];
}

export interface ChatMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  metadata: {
    citations?: ChatCitation[];
    [key: string]: unknown;
  };
  createdAt: string;
}

export type ChatScopeSourceType = 'user' | 'imported';

export interface ChatScopeInput {
  noteIds?: string[];
  title?: string;
  tags?: string[];
  updatedAtStart?: string;
  updatedAtEnd?: string;
  sourceTypes?: ChatScopeSourceType[];
}

export interface ChatStreamInput {
  sessionId?: string;
  topicId?: string;
  question: string;
  skillId?: string;
  skillIds?: string[];
  topicRoleSelectionMode?: 'auto' | 'manual';
  roleIds?: string[];
  deepThink?: boolean;
  noteIds?: string[];
  scope?: ChatScopeInput;
}

export interface ChatMemoryChange {
  operation: 'add' | 'update' | 'delete';
  category: string;
  content: string;
  previousContent?: string;
}

export type ChatStreamEvent =
  | { event: 'session'; data: { session: ChatSession } }
  | { event: 'message'; data: { message: ChatMessage } }
  | { event: 'delta'; data: { type: 'delta'; delta: string; index: number; contentType?: 'text' | 'thinking' } }
  | { event: 'retrieval'; data: { citations: ChatCitation[]; contextNoteCount?: number } }
  | { event: 'progress'; data: {
      stage: 'planning' | 'searching' | 'chat_archive_searching' | 'chat_archive_done' | 'reading';
      chatArchiveTopicCount?: number;
      chatArchiveReferences?: ChatArchiveReference[];
    } }
  | { event: 'memory'; data: { changes: ChatMemoryChange[]; profileVersion: number } }
  | { event: 'role_plan'; data: {
      mode: 'direct' | 'multi_role';
      selectedRoles: TopicRoleDefinition[];
      selectedFinancialSkill?: TopicFinancialSkillDefinition;
      selectedFinancialSkills?: TopicFinancialSkillDefinition[];
    } }
  | { event: 'role_start' | 'role_reset'; data: { roleId: string } }
  | { event: 'role_thinking_delta' | 'role_delta'; data: { roleId: string; content: string } }
  | { event: 'role_done'; data: { roleId: string; outputTokens?: number } }
  | { event: 'role_error'; data: { roleId: string; error: string } }
  | { event: 'synthesis_start'; data: { roleDurationMs?: number } }
  | { event: 'synthesis_done'; data: Record<string, never> }
  | { event: 'synthesis_delta'; data: { content: string } }
  | { event: 'citations'; data: { citations: ChatCitation[] } }
  | { event: 'topic_suggestions'; data: { topics: TopicSuggestion[] } }
  | { event: 'done'; data: { message: ChatMessage; durationMs?: number } }
  | { event: 'error'; data: { error: string } };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '请求失败');
    throw new Error(`${res.status}: ${text}`);
  }
  return res.json() as Promise<T>;
}

export interface TopicRoleDefinition {
  roleId: string;
  displayName: string;
  description: string;
  iconKey?: string;
}

export interface TopicFinancialSkillDefinition {
  roleId: string;
  skillId: string;
  displayName: string;
  description: string;
}

export function createChatSession(title?: string, topicId?: string): Promise<ChatSession> {
  return request<ChatSession>('/chat/sessions', {
    method: 'POST',
    body: JSON.stringify({ title, topicId }),
  });
}

export interface ChatSessionsResponse {
  items: ChatSessionSummary[];
}

export function listChatSessions(topicId?: string): Promise<ChatSessionsResponse> {
  const query = topicId ? `?topicId=${encodeURIComponent(topicId)}` : '';
  return request<ChatSessionsResponse>(`/chat/sessions${query}`);
}

export function listAllChatSessions(): Promise<ChatSessionsResponse> {
  return request<ChatSessionsResponse>('/chat/sessions?scope=all');
}

export function updateChatSession(sessionId: string, input: { title?: string; pinned?: boolean }): Promise<ChatSession> {
  return request<ChatSession>(`/chat/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteChatSession(sessionId: string): Promise<{ success: boolean }> {
  return request<{ success: boolean }>(`/chat/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  });
}

export function endChatSession(
  sessionId: string,
): Promise<{ success: boolean; endedNow: boolean; session: ChatSession }> {
  return request<{ success: boolean; endedNow: boolean; session: ChatSession }>(
    `/chat/sessions/${encodeURIComponent(sessionId)}/end`,
    { method: 'POST' },
  );
}

export interface ChatSessionMessagesResponse {
  session: ChatSession;
  items: ChatMessage[];
}

export function getChatMessages(sessionId: string, limit?: number): Promise<ChatSessionMessagesResponse> {
  const query = typeof limit === 'number' ? `?limit=${encodeURIComponent(String(limit))}` : '';
  return request<ChatSessionMessagesResponse>(`/chat/sessions/${encodeURIComponent(sessionId)}/messages${query}`);
}

export async function streamChatMessage(
  input: ChatStreamInput,
  onEvent: (event: ChatStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`${API_BASE}/chat/messages/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  });

  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => '请求失败');
    throw new Error(`${res.status}: ${text}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatchEvent = (raw: string) => {
    const event = parseSseEvent(raw);
    if (!event) return;
    onEvent(event);
    if (event.event === 'error') {
      throw new Error(event.data.error || '问答失败');
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() ?? '';
    for (const part of parts) {
      dispatchEvent(part);
    }
  }

  buffer += decoder.decode();
  if (buffer.trim()) dispatchEvent(buffer);
}

function parseSseEvent(raw: string): ChatStreamEvent | null {
  let eventName = 'message';
  let data = '';
  for (const line of raw.split('\n')) {
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      data += line.slice(5).trim();
    }
  }
  if (!data) return null;
  const KNOWN_EVENTS = new Set([
    'session', 'message', 'delta', 'retrieval', 'progress', 'memory', 'citations', 'topic_suggestions', 'done', 'error',
    'role_plan', 'role_start', 'role_reset', 'role_thinking_delta', 'role_delta', 'role_done', 'role_error',
    'synthesis_start', 'synthesis_delta', 'synthesis_done',
  ]);
  if (!KNOWN_EVENTS.has(eventName)) return null;
  return { event: eventName, data: JSON.parse(data) } as ChatStreamEvent;
}
