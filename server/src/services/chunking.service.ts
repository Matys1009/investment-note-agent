import { createHash } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { NoteRecord } from '../store/note.store';

export interface NoteChunkDraft {
  id: string;
  noteId: string;
  chunkIndex: number;
  anchorId: string;
  startOffset: number | null;
  endOffset: number | null;
  content: string;
  metadataJson: string;
  contentHash: string;
  title: string;
  tags: string[];
}

interface SplitResult {
  chunks: string[];
  splitter: string;
  chunkSize: number;
  chunkOverlap: number;
}

interface TextSection {
  title?: string;
  content: string;
}

interface ChunkOptions {
  chunkSize: number;
  chunkOverlap: number;
  includeSectionTitle: boolean;
  noteTitle?: string;
}

const USER_CHUNK_SIZE = 500;
const USER_CHUNK_OVERLAP = 50;
const IMPORTED_CHUNK_SIZE = 1000;
const IMPORTED_CHUNK_OVERLAP = 100;

@Injectable()
export class ChunkingService {
  private readonly logger = new Logger(ChunkingService.name);

  async chunkNote(note: NoteRecord): Promise<NoteChunkDraft[]> {
    const startedAt = Date.now();
    const rawContent = note.content_markdown;
    const content = rawContent.trim();
    if (!content) {
      return [];
    }
    const leadingOffset = rawContent.indexOf(content);

    const result = this.splitNoteText(note, content);
    const tags = this.parseTags(note.tags);

    this.logger.log(JSON.stringify({
      event: 'note_chunking_completed',
      noteId: note.id,
      noteType: note.note_type,
      sourceType: note.source_type,
      splitter: result.splitter,
      chunkSize: result.chunkSize,
      chunkOverlap: result.chunkOverlap,
      chunkCount: result.chunks.length,
      contentLength: content.length,
      durationMs: Date.now() - startedAt,
    }));

    let searchFrom = 0;
    return result.chunks
      .map((text) => {
        const trimmed = text.trim();
        const offsets = this.findChunkOffsets(content, trimmed, searchFrom);
        if (offsets) {
          searchFrom = offsets.start + 1;
        }
        return {
          text: trimmed,
          offsets: offsets
            ? { start: offsets.start + leadingOffset, end: offsets.end + leadingOffset }
            : null,
        };
      })
      .filter((item) => Boolean(item.text))
      .map(({ text, offsets }, index) => {
        const contentHash = createHash('sha256').update(text).digest('hex');
        const anchorId = `${note.id}:${index}:${contentHash.slice(0, 12)}`;
        return {
          id: anchorId,
          noteId: note.id,
          chunkIndex: index,
          anchorId,
          startOffset: offsets?.start ?? null,
          endOffset: offsets?.end ?? null,
          content: text,
          metadataJson: JSON.stringify({
            noteId: note.id,
            noteType: note.note_type,
            sourceType: note.source_type,
            sourceName: note.source_name,
            title: note.title,
            tags,
            publishedAt: note.published_at,
            chunkIndex: index,
            anchorId,
            startOffset: offsets?.start ?? null,
            endOffset: offsets?.end ?? null,
          }),
          contentHash,
          title: note.title,
          tags,
        };
      });
  }

  private findChunkOffsets(source: string, chunk: string, fromIndex: number): { start: number; end: number } | null {
    if (!chunk) return null;
    const direct = source.indexOf(chunk, fromIndex);
    if (direct >= 0) {
      return { start: direct, end: direct + chunk.length };
    }

    const probe = chunk.slice(0, Math.min(120, chunk.length));
    const fallback = source.indexOf(probe, fromIndex);
    if (fallback >= 0) {
      return { start: fallback, end: Math.min(fallback + chunk.length, source.length) };
    }

    return null;
  }

  private splitNoteText(note: NoteRecord, content: string): SplitResult {
    if (note.source_type === 'imported') {
      return {
        chunks: this.splitImportedFinanceText(note, content),
        splitter: 'imported_finance',
        chunkSize: IMPORTED_CHUNK_SIZE,
        chunkOverlap: IMPORTED_CHUNK_OVERLAP,
      };
    }

    return {
      chunks: this.splitUserMarkdownText(content),
      splitter: 'user_markdown',
      chunkSize: USER_CHUNK_SIZE,
      chunkOverlap: USER_CHUNK_OVERLAP,
    };
  }

  private splitUserMarkdownText(text: string): string[] {
    if (text.length <= USER_CHUNK_SIZE) {
      return [text];
    }

    const sections = this.splitMarkdownSections(text);
    return this.packSectionsIntoChunks(sections, {
      chunkSize: USER_CHUNK_SIZE,
      chunkOverlap: USER_CHUNK_OVERLAP,
      includeSectionTitle: true,
    });
  }

  private splitImportedFinanceText(note: NoteRecord, text: string): string[] {
    const sections = this.splitFinanceSections(text);
    return this.packSectionsIntoChunks(sections, {
      chunkSize: IMPORTED_CHUNK_SIZE,
      chunkOverlap: IMPORTED_CHUNK_OVERLAP,
      includeSectionTitle: true,
    });
  }

  private splitMarkdownSections(text: string): TextSection[] {
    const lines = text.split(/\r?\n/);
    const sections: TextSection[] = [];
    let currentTitle: string | undefined;
    let currentLines: string[] = [];

    const flush = () => {
      const content = currentLines.join('\n').trim();
      if (currentTitle || content) {
        sections.push({ title: currentTitle, content });
      }
      currentLines = [];
    };

    for (const line of lines) {
      const heading = line.match(/^(#{1,6})\s+(.+)$/);
      if (heading) {
        flush();
        currentTitle = `${heading[1]} ${heading[2].trim()}`;
      } else {
        currentLines.push(line);
      }
    }

    flush();
    return sections.length > 0 ? sections : [{ content: text }];
  }

  private splitFinanceSections(text: string): TextSection[] {
    const lines = text.split(/\r?\n/);
    const sections: TextSection[] = [];
    let currentTitle: string | undefined;
    let currentLines: string[] = [];

    const flush = () => {
      const content = currentLines.join('\n').trim();
      if (currentTitle || content) {
        sections.push({ title: currentTitle, content });
      }
      currentLines = [];
    };

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed && this.isFinanceSectionTitle(trimmed)) {
        flush();
        currentTitle = trimmed;
      } else {
        currentLines.push(line);
      }
    }

    flush();
    return sections.length > 0 ? sections : [{ content: text }];
  }

  private isFinanceSectionTitle(line: string): boolean {
    return /^(?:\d{1,2}\s+.+|[一二三四五六七八九十]+[、.．]\s*.+|（[一二三四五六七八九十]+）\s*.+|(?:总结|结语|小结)[:：].*)$/.test(line);
  }

  private packSectionsIntoChunks(sections: TextSection[], options: ChunkOptions): string[] {
    const chunks: string[] = [];
    let current = '';

    for (const section of sections) {
      const sectionChunks = this.splitSection(section, options);
      for (const chunk of sectionChunks) {
        if (!current) {
          current = chunk;
          continue;
        }

        if (current.length + chunk.length + 2 <= options.chunkSize) {
          current = `${current}\n\n${chunk}`;
        } else {
          chunks.push(current);
          current = `${this.overlapPrefix(current, options.chunkOverlap)}${chunk}`;
        }
      }
    }

    if (current) {
      chunks.push(current);
    }

    return chunks.flatMap((chunk) => this.splitOversizedChunk(chunk, options.chunkSize, options.chunkOverlap));
  }

  private splitSection(section: TextSection, options: ChunkOptions): string[] {
    const prefix = this.buildSectionPrefix(section, options);
    const paragraphs = this.splitParagraphs(section.content);
    if (paragraphs.length === 0) {
      return prefix ? [prefix] : [];
    }

    const chunks: string[] = [];
    let current = prefix;

    for (const paragraph of paragraphs) {
      const candidate = current ? `${current}\n\n${paragraph}` : paragraph;
      if (candidate.length <= options.chunkSize) {
        current = candidate;
        continue;
      }

      if (current && current !== prefix) {
        chunks.push(current);
        current = prefix ? `${prefix}\n\n${this.overlapPrefix(current, options.chunkOverlap)}${paragraph}` : `${this.overlapPrefix(current, options.chunkOverlap)}${paragraph}`;
      } else if (paragraph.length > options.chunkSize) {
        chunks.push(...this.splitLongParagraph(paragraph, prefix, options));
        current = prefix;
      } else {
        current = candidate;
      }
    }

    if (current && current !== prefix) {
      chunks.push(current);
    }

    return chunks.length > 0 ? chunks : (prefix ? [prefix] : []);
  }

  private buildSectionPrefix(section: TextSection, options: ChunkOptions): string {
    const lines: string[] = [];
    if (options.noteTitle) {
      lines.push(`# ${options.noteTitle}`);
    }
    if (options.includeSectionTitle && section.title) {
      const title = section.title.startsWith('#') ? section.title : `## ${section.title}`;
      lines.push(title);
    }
    return lines.join('\n\n');
  }

  private splitParagraphs(text: string): string[] {
    return text.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  }

  private splitLongParagraph(paragraph: string, prefix: string, options: ChunkOptions): string[] {
    const sentences = this.splitSentences(paragraph);
    if (sentences.length <= 1) {
      const text = prefix ? `${prefix}\n\n${paragraph}` : paragraph;
      return this.splitOversizedChunk(text, options.chunkSize, options.chunkOverlap);
    }

    const chunks: string[] = [];
    let current = prefix;

    for (const sentence of sentences) {
      const candidate = current ? `${current}${current.endsWith('\n\n') ? '' : '\n\n'}${sentence}` : sentence;
      if (candidate.length <= options.chunkSize) {
        current = candidate;
        continue;
      }

      if (current && current !== prefix) {
        chunks.push(current);
        current = prefix ? `${prefix}\n\n${this.overlapPrefix(current, options.chunkOverlap)}${sentence}` : `${this.overlapPrefix(current, options.chunkOverlap)}${sentence}`;
      } else {
        chunks.push(...this.splitOversizedChunk(candidate, options.chunkSize, options.chunkOverlap));
        current = prefix;
      }
    }

    if (current && current !== prefix) {
      chunks.push(current);
    }

    return chunks;
  }

  private splitSentences(text: string): string[] {
    return text
      .split(/(?<=[。！？；.!?;])\s*/)
      .map((part) => part.trim())
      .filter(Boolean);
  }

  private splitOversizedChunk(text: string, chunkSize: number, chunkOverlap: number): string[] {
    if (text.length <= chunkSize) {
      return [text];
    }

    const chunks: string[] = [];
    let start = 0;
    while (start < text.length) {
      const end = Math.min(start + chunkSize, text.length);
      chunks.push(text.slice(start, end));
      if (end === text.length) break;
      start = Math.max(end - chunkOverlap, start + 1);
    }
    return chunks;
  }

  private overlapPrefix(text: string, chunkOverlap: number): string {
    if (!text || chunkOverlap <= 0) {
      return '';
    }
    return `${text.slice(-chunkOverlap)}\n\n`;
  }

  private parseTags(tags: string): string[] {
    try {
      const parsed = JSON.parse(tags);
      return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === 'string') : [];
    } catch {
      return [];
    }
  }
}
