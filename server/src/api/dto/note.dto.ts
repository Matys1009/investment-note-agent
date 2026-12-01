import { NoteStatus, NoteType, SourceType } from "../../store/note.store";
import {
  NoteChunkRecord,
  NoteIndexStatus,
  NoteIndexStatusRecord,
} from "../../store/note-index.store";

export interface CreateNoteDto {
  noteType: NoteType;
  sourceType?: SourceType;
  sourceName?: string | null;
  title: string;
  tags?: string[];
  contentMarkdown: string;
  audioPath?: string | null;
  audioLength?: number | null;
  transcript?: string | null;
  publishedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  status?: NoteStatus;
}

export interface CreateNoteFromAssistantAnswerDto {
  messageId: string;
}

export interface UpdateNoteDto {
  title?: string;
  tags?: string[];
  contentMarkdown?: string;
  status?: NoteStatus;
  sourceName?: string | null;
  publishedAt?: string | null;
  audioPath?: string | null;
  audioLength?: number | null;
  transcript?: string | null;
}

export interface NoteChunkResponseDto {
  id: string;
  chunkIndex: number;
  anchorId: string;
  startOffset: number | null;
  endOffset: number | null;
  content: string;
}

export interface NoteResponseDto {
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
  chunks?: NoteChunkResponseDto[];
}

export interface NoteIndexStatusResponseDto {
  noteId: string;
  status: NoteIndexStatus;
  error: string | null;
  chunkCount: number;
  embeddingModel: string | null;
  embeddingDim: number | null;
  indexedAt: string | null;
  updatedAt: string;
}

export interface PolishNoteDto {
  contentMarkdown?: string;
  title?: string;
  tags?: string[];
}

export interface NoteListResponseDto {
  total: number;
  voiceTotal: number;
  textTotal: number;
  items: NoteResponseDto[];
}

export interface NoteActivityResponseDto {
  total: number;
  days: Array<{
    date: string;
    count: number;
  }>;
}

export interface NoteCalendarItemDto extends NoteResponseDto {
  activityAction: 'create' | 'update';
  activityAt: string;
  noteDeleted: boolean;
}

export interface NoteCalendarResponseDto {
  total: number;
  voiceTotal: number;
  textTotal: number;
  items: NoteCalendarItemDto[];
}

export type NoteTimelineActionDto = 'create' | 'update' | 'delete';

export interface NoteTimelineItemDto {
  id: string;
  noteId: string;
  versionNumber: number;
  action: NoteTimelineActionDto;
  lifecycleStatus: 'active' | 'expired' | 'deleted';
  noteDeleted: boolean;
  noteTitle: string;
  occurredAt: string;
}

export interface NoteTimelineResponseDto {
  total: number;
  hasMore: boolean;
  items: NoteTimelineItemDto[];
}

export type NoteSearchMatchType = 'keyword' | 'semantic';

export interface NoteSearchItemDto extends NoteResponseDto {
  matchType: NoteSearchMatchType;
  score: number;
  matchedChunkCount: number;
}

export interface NoteSearchResponseDto {
  total: number;
  items: NoteSearchItemDto[];
}

export interface ImportLocalFilesDto {
  paths: string[];
}

export interface ImportLocalFileNoteDto {
  id: string;
  title: string;
}

export interface ImportLocalFileResultDto {
  path: string;
  parsed: number;
  imported: number;
  notes: ImportLocalFileNoteDto[];
  errors: string[];
}

export interface ImportLocalFilesResponseDto {
  totalFiles: number;
  totalParsed: number;
  totalImported: number;
  files: ImportLocalFileResultDto[];
  errors: string[];
}

export function toNoteResponseDto(record: {
  id: string;
  note_type: NoteType;
  source_type: SourceType;
  source_name: string | null;
  status: NoteStatus;
  title: string;
  tags: string;
  content_markdown: string;
  audio_path: string | null;
  audio_length: number | null;
  transcript: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  chunks?: NoteChunkRecord[];
}): NoteResponseDto {
  const tags = safeParseTags(record.tags);
  const summary = buildSummary(record.content_markdown);
  return {
    id: record.id,
    noteType: record.note_type,
    sourceType: record.source_type,
    sourceName: record.source_name,
    status: record.status,
    title: record.title,
    tags,
    contentMarkdown: record.content_markdown,
    audioPath: record.audio_path,
    transcript: record.transcript,
    publishedAt: record.published_at,
    createdAt: record.created_at,
    updatedAt: record.updated_at,
    summary,
    audioLength: formatAudioLength(record.audio_length),
    chunks: record.chunks?.map(toNoteChunkResponseDto),
  };
}

function toNoteChunkResponseDto(chunk: NoteChunkRecord): NoteChunkResponseDto {
  return {
    id: chunk.id,
    chunkIndex: chunk.chunk_index,
    anchorId: chunk.anchor_id,
    startOffset: chunk.start_offset,
    endOffset: chunk.end_offset,
    content: chunk.content,
  };
}

function formatAudioLength(seconds: number | null): string | null {
  if (seconds === null || seconds === undefined) return null;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m > 0) {
    return `${m}分${s}秒`;
  }
  return `${s}秒`;
}

export function safeParseTags(tags: string): string[] {
  try {
    const parsed = JSON.parse(tags);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function buildSummary(content: string, maxLength = 140): string {
  const plainText = content
    .replace(/\r\n?/g, "\n")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<((?:https?:\/\/|mailto:)[^>]+)>/gi, "$1")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      if (/^(```|~~~)/.test(line)) return false;
      if (/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) return false;

      const tableCells = line.replace(/^\||\|$/g, "").split("|");
      return !(
        tableCells.length > 1
        && tableCells.every((cell) => /^\s*:?-{3,}:?\s*$/.test(cell))
      );
    })
    .map((line) => line
      .replace(/^#{1,6}\s+/, "")
      .replace(/^>+\s?/, "")
      .replace(/^[-+*]\s+(?:\[[ xX]\]\s+)?/, "")
      .replace(/^\d+[.)]\s+/, "")
      .replace(/^\||\|$/g, "")
      .replace(/\s*\|\s*/g, " · ")
      .replace(/[`*_~]/g, "")
      .replace(/\\([\\`*_{}\[\]()#+\-.!|>])/g, "$1")
      .trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  return plainText.length > maxLength
    ? `${plainText.slice(0, maxLength).trimEnd()}...`
    : plainText;
}

export function serializeTags(tags: string[] | undefined): string {
  return JSON.stringify(tags ?? []);
}

export function toNoteIndexStatusResponseDto(
  record: NoteIndexStatusRecord,
): NoteIndexStatusResponseDto {
  return {
    noteId: record.note_id,
    status: record.status,
    error: record.error,
    chunkCount: record.chunk_count,
    embeddingModel: record.embedding_model,
    embeddingDim: record.embedding_dim,
    indexedAt: record.indexed_at,
    updatedAt: record.updated_at,
  };
}
