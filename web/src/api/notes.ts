declare const __API_BASE_URL__: string;
const API_BASE = __API_BASE_URL__;

export type NoteType = 'text' | 'voice';
export type SourceType = 'user' | 'imported';
export type NoteStatus = 'draft' | 'polishing' | 'active' | 'failed';

export interface NoteChunk {
  id: string;
  chunkIndex: number;
  anchorId: string;
  startOffset: number | null;
  endOffset: number | null;
  content: string;
}

export interface Note {
  id: string;
  noteType: NoteType;
  sourceType: SourceType;
  sourceName: string | null;
  status: NoteStatus;
  title: string;
  tags: string[];
  contentMarkdown: string;
  audioPath: string | null;
  transcript: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  summary: string;
  audioLength: string | null;
  chunks?: NoteChunk[];
}

export interface NoteListResponse {
  total: number;
  voiceTotal: number;
  textTotal: number;
  items: Note[];
}

export interface NoteActivityResponse {
  total: number;
  days: Array<{
    date: string;
    count: number;
  }>;
}

export interface CalendarNote extends Note {
  activityAction: 'create' | 'update';
  activityAt: string;
  noteDeleted: boolean;
}

export interface NoteCalendarResponse {
  total: number;
  voiceTotal: number;
  textTotal: number;
  items: CalendarNote[];
}

export type NoteTimelineAction = 'create' | 'update' | 'delete';

export interface NoteTimelineItem {
  id: string;
  noteId: string;
  versionNumber: number;
  action: NoteTimelineAction;
  lifecycleStatus: 'active' | 'expired' | 'deleted';
  noteDeleted: boolean;
  noteTitle: string;
  occurredAt: string;
}

export interface NoteTimelineResponse {
  total: number;
  hasMore: boolean;
  items: NoteTimelineItem[];
}

export interface FetchNoteTimelineOptions {
  from?: string;
  before?: string;
  limit?: number;
}

export interface FetchNotesOptions {
  noteType?: 'all' | NoteType;
  sortBy?: 'createdAt' | 'updatedAt';
  sortDirection?: 'asc' | 'desc';
}

export type NoteSearchMatchType = 'keyword' | 'semantic';

export interface NoteSearchItem extends Note {
  matchType: NoteSearchMatchType;
  score: number;
  matchedChunkCount: number;
}

export interface NoteSearchResponse {
  total: number;
  items: NoteSearchItem[];
}

export interface CreateNoteInput {
  noteType: NoteType;
  sourceType: SourceType;
  sourceName?: string | null;
  title: string;
  tags?: string[];
  contentMarkdown: string;
  audioPath?: string | null;
  audioLength?: number | null;
  transcript?: string | null;
  publishedAt?: string | null;
  status?: NoteStatus;
}

export interface UpdateNoteInput {
  title?: string;
  tags?: string[];
  contentMarkdown?: string;
  status?: NoteStatus;
  sourceName?: string | null;
  publishedAt?: string | null;
  audioPath?: string | null;
  transcript?: string | null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
    },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '请求失败');
    throw new Error(`${res.status}: ${text}`);
  }
  return res.json() as Promise<T>;
}

export function fetchNotes(
  limit = 50,
  offset = 0,
  options: FetchNotesOptions = {},
): Promise<NoteListResponse> {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  if (options.noteType && options.noteType !== 'all') params.set('noteType', options.noteType);
  if (options.sortBy) params.set('sortBy', options.sortBy);
  if (options.sortDirection) params.set('sortDirection', options.sortDirection);
  return request<NoteListResponse>(`/notes?${params.toString()}`);
}

export function fetchNoteActivity(): Promise<NoteActivityResponse> {
  return request<NoteActivityResponse>('/notes/activity');
}

export function fetchNoteTimeline(
  action: 'all' | NoteTimelineAction = 'all',
  options: FetchNoteTimelineOptions = {},
): Promise<NoteTimelineResponse> {
  const params = new URLSearchParams();
  if (action !== 'all') params.set('action', action);
  if (options.from) params.set('from', options.from);
  if (options.before) params.set('before', options.before);
  if (options.limit) params.set('limit', String(options.limit));
  const query = params.size > 0 ? `?${params.toString()}` : '';
  return request<NoteTimelineResponse>(`/notes/timeline${query}`);
}

export function fetchNotesByDate(date: string): Promise<NoteCalendarResponse> {
  return request<NoteCalendarResponse>(`/notes/by-date?date=${encodeURIComponent(date)}`);
}

export function searchNotes(
  keyword: string,
  limit = 20,
  offset = 0,
  searchType: 'keyword' | 'semantic' | 'all' = 'keyword',
): Promise<NoteSearchResponse> {
  const q = encodeURIComponent(keyword);
  return request<NoteSearchResponse>(
    `/notes/search?q=${q}&limit=${limit}&offset=${offset}&searchType=${searchType}`,
  );
}

export function fetchNote(id: string): Promise<Note> {
  return request<Note>(`/notes/${id}`);
}

export function createNote(input: CreateNoteInput): Promise<Note> {
  return request<Note>('/notes', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function createNoteFromAssistantAnswer(messageId: string): Promise<Note> {
  return request<Note>('/notes/from-assistant-answer', {
    method: 'POST',
    body: JSON.stringify({ messageId }),
  });
}

export function updateNote(id: string, input: UpdateNoteInput): Promise<Note> {
  return request<Note>(`/notes/${id}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export function deleteNote(id: string): Promise<{ success: boolean }> {
  return request<{ success: boolean }>(`/notes/${id}`, {
    method: 'DELETE',
  });
}

export function parseTags(input: string): string[] {
  return input
    .split(/[,，]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

export function formatTags(tags: string[]): string {
  return tags.join(', ');
}

export interface VoiceConfigResponse {
  maxSessionSeconds: number;
}

export function getVoiceConfig(): Promise<VoiceConfigResponse> {
  return request<VoiceConfigResponse>('/notes/voice/config');
}

export function createAsrSession(): Promise<{ sessionId: string }> {
  return request<{ sessionId: string }>('/notes/voice/session', { method: 'POST' });
}

export function uploadAudio(blob: Blob, filename = 'recording.wav'): Promise<{ audioPath: string }> {
  const formData = new FormData();
  formData.append('audio', blob, filename);
  return fetch(`${API_BASE}/notes/voice/upload-audio`, {
    method: 'POST',
    body: formData,
  }).then(async (res) => {
    if (!res.ok) {
      const text = await res.text().catch(() => '上传失败');
      throw new Error(`${res.status}: ${text}`);
    }
    return res.json() as Promise<{ audioPath: string }>;
  });
}

export function resolveAudioUrl(audioPath: string | null): string | null {
  if (!audioPath) return null;
  if (/^https?:\/\//.test(audioPath)) return audioPath;
  return `${API_BASE}${audioPath}`;
}
