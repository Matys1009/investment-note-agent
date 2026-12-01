import {
  ChatMessageRecord,
  ChatSessionRecord,
  ChatSessionSummaryRecord,
  ChatRole,
} from "../../store/chat.store";
import { SourceType } from "../../store/note.store";

export interface ChatScopeDto {
  noteIds?: string[];
  title?: string;
  tags?: string[];
  updatedAtStart?: string;
  updatedAtEnd?: string;
  sourceTypes?: SourceType[];
}

export interface CreateChatSessionDto {
  title?: string;
  topicId?: string;
}

export interface ChatMessageStreamDto {
  sessionId?: string;
  topicId?: string;
  question: string;
  skillId?: string;
  skillIds?: string[];
  topicRoleSelectionMode?: 'auto' | 'manual';
  roleIds?: string[];
  scope?: ChatScopeDto;
  noteIds?: string[];
  deepThink?: boolean;
}

export interface ChatSessionResponseDto {
  id: string;
  title: string;
  topicId: string | null;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  endedAt: string | null;
}

export interface UpdateChatSessionDto {
  title?: string;
  pinned?: boolean;
}

export interface ChatSessionSummaryResponseDto extends ChatSessionResponseDto {
  topicName: string | null;
  lastMessage: string | null;
  lastMessageAt: string | null;
  messageCount: number;
}

export interface ChatCitationChunkDto {
  chunkId?: string;
  chunkIndex?: number;
  anchorId?: string;
  label: string;
  content?: string;
}

export interface ChatCitationDto {
  noteId: string;
  title: string;
  updatedAt: string;
  label: string;
  preview?: string;
  chunks: ChatCitationChunkDto[];
}

export interface TopicSuggestionDto {
  topicId: string;
  name: string;
  tags: string[];
}

export interface ChatMessageResponseDto {
  id: string;
  sessionId: string;
  role: ChatRole;
  content: string;
  metadata: unknown;
  createdAt: string;
}

export function toChatSessionResponseDto(
  record: ChatSessionRecord,
): ChatSessionResponseDto {
  return {
    id: record.id,
    title: record.title,
    topicId: record.topic_id,
    pinned: Boolean(record.pinned),
    createdAt: record.created_at,
    updatedAt: record.updated_at,
    endedAt: record.ended_at,
  };
}

export function toChatSessionSummaryResponseDto(
  record: ChatSessionSummaryRecord,
): ChatSessionSummaryResponseDto {
  return {
    ...toChatSessionResponseDto(record),
    topicName: record.topic_name,
    lastMessage: record.last_message,
    lastMessageAt: record.last_message_at,
    messageCount: record.message_count,
  };
}

export function toChatMessageResponseDto(
  record: ChatMessageRecord,
): ChatMessageResponseDto {
  return {
    id: record.id,
    sessionId: record.session_id,
    role: record.role,
    content: record.content,
    metadata: parseMetadata(record.metadata_json),
    createdAt: record.created_at,
  };
}

function parseMetadata(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}
