import type { NoteChunk } from '../api/notes';
import type { ChatCitationChunk } from '../api/chat';

export interface MarkdownChunkPart {
  content: string;
  anchorId?: string;
  chunkIndex?: number;
}

export function findNoteChunk(chunks: NoteChunk[], target: Pick<ChatCitationChunk, 'anchorId' | 'chunkIndex'> | null | undefined): NoteChunk | undefined {
  if (!target) return undefined;

  if (target.anchorId) {
    const byAnchor = chunks.find((chunk) => chunk.anchorId === target.anchorId);
    if (byAnchor) return byAnchor;
  }

  if (target.chunkIndex !== undefined) {
    return chunks.find((chunk) => chunk.chunkIndex === target.chunkIndex);
  }

  return undefined;
}

export function isSameChunk(part: Pick<MarkdownChunkPart, 'anchorId' | 'chunkIndex'>, target: Pick<NoteChunk, 'anchorId' | 'chunkIndex'>): boolean {
  if (part.anchorId && target.anchorId) {
    return part.anchorId === target.anchorId;
  }

  return part.chunkIndex !== undefined && part.chunkIndex === target.chunkIndex;
}

export function splitMarkdownByChunks(source: string, chunks: NoteChunk[]): MarkdownChunkPart[] {
  const positioned = chunks
    .filter((chunk) => isValidChunkRange(source, chunk))
    .sort((a, b) => (a.startOffset ?? 0) - (b.startOffset ?? 0));
  const unpositioned = chunks.filter((chunk) => !isValidChunkRange(source, chunk));

  const parts: MarkdownChunkPart[] = [];
  let cursor = 0;
  for (const chunk of positioned) {
    const start = Math.max(cursor, chunk.startOffset ?? cursor);
    const end = Math.min(source.length, Math.max(start, chunk.endOffset ?? start));
    if (start > cursor) {
      parts.push({ content: source.slice(cursor, start) });
    }
    if (end > start) {
      parts.push({ content: source.slice(start, end), anchorId: chunk.anchorId, chunkIndex: chunk.chunkIndex });
    }
    cursor = end;
  }

  if (cursor < source.length) {
    parts.push({ content: source.slice(cursor) });
  }

  for (const chunk of unpositioned) {
    if (chunk.content.trim()) {
      parts.push({ content: chunk.content, anchorId: chunk.anchorId, chunkIndex: chunk.chunkIndex });
    }
  }

  const filtered = parts.filter((part) => part.content.trim());
  return filtered.length > 0 ? filtered : [{ content: source }];
}

function isValidChunkRange(source: string, chunk: NoteChunk): boolean {
  return (
    chunk.startOffset !== null &&
    chunk.endOffset !== null &&
    chunk.startOffset >= 0 &&
    chunk.endOffset > chunk.startOffset &&
    chunk.startOffset < source.length
  );
}
