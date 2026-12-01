import { Inject, Injectable, Logger } from '@nestjs/common';
import { EmbeddingService } from '../ai/embedding.service';
import { getWavDurationSeconds } from '../common/audio-utils';
import {
  NoteSearchItemDto,
  NoteSearchMatchType,
  NoteSearchResponseDto,
  toNoteResponseDto,
} from '../api/dto/note.dto';
import { NoteIndexStore, IndexedChunkSearchResult } from '../store/note-index.store';
import { NoteRecord, NoteStore } from '../store/note.store';
import { AppConfigService } from '../config/app-config.service';
import { NoteMutationCoordinatorService } from './note-mutation-coordinator.service';

interface AggregatedNoteMatch {
  noteId: string;
  matchType: NoteSearchMatchType;
  score: number;
  matchedChunkCount: number;
}

export interface NoteSearchOptions {
  limit?: number;
  offset?: number;
  searchType?: 'keyword' | 'semantic' | 'all';
  noteIds?: string[];
}

@Injectable()
export class NoteSearchService {
  private readonly logger = new Logger(NoteSearchService.name);

  constructor(
    @Inject(NoteStore)
    private readonly noteStore: NoteStore,
    @Inject(NoteIndexStore)
    private readonly noteIndexStore: NoteIndexStore,
    @Inject(EmbeddingService)
    private readonly embeddingService: EmbeddingService,
    @Inject(AppConfigService)
    private readonly config: AppConfigService,
    @Inject(NoteMutationCoordinatorService)
    private readonly mutationCoordinator: NoteMutationCoordinatorService,
  ) {}

  async search(
    query: string,
    opts: NoteSearchOptions = {},
  ): Promise<NoteSearchResponseDto> {
    return this.mutationCoordinator.runRead(() => this.searchInternal(query, opts));
  }

  private async searchInternal(
    query: string,
    opts: NoteSearchOptions = {},
  ): Promise<NoteSearchResponseDto> {
    const normalizedQuery = query.trim();
    if (!normalizedQuery || (opts.noteIds && opts.noteIds.length === 0)) {
      return { total: 0, items: [] };
    }

    const limit = Math.max(1, opts.limit ?? 20);
    const offset = Math.max(0, opts.offset ?? 0);
    const chunkLimit = Math.max(limit * 5, 50);
    const searchType = opts.searchType ?? 'keyword';

    let keywordMatches: AggregatedNoteMatch[] = [];
    let semanticMatches: AggregatedNoteMatch[] = [];

    if (searchType === 'keyword' || searchType === 'all') {
      keywordMatches = this.searchKeywordNotes(normalizedQuery, chunkLimit, opts.noteIds);
    }

    if (searchType === 'semantic' || searchType === 'all') {
      const keywordIds = new Set(keywordMatches.map((item) => item.noteId));
      semanticMatches = await this.searchSemanticNotes(normalizedQuery, chunkLimit, keywordIds, opts.noteIds);
    }

    const merged = [...keywordMatches, ...semanticMatches];
    const items = merged
      .slice(offset, offset + limit)
      .map((match) => this.toSearchItem(match))
      .filter((item): item is NoteSearchItemDto => item !== null);

    return {
      total: merged.length,
      items,
    };
  }

  private searchKeywordNotes(query: string, limit: number, noteIds?: string[]): AggregatedNoteMatch[] {
    const matches = new Map<string, AggregatedNoteMatch>();
    const allowedIds = noteIds ? new Set(noteIds) : null;
    const normalizedQuery = query.toLocaleLowerCase();

    try {
      const chunks = noteIds
        ? this.noteIndexStore.searchFts(this.toFtsPhrase(query), limit, noteIds)
        : this.noteIndexStore.searchFts(this.toFtsPhrase(query), limit);
      for (const match of this.aggregateChunks(chunks, 'keyword')) {
        matches.set(match.noteId, match);
      }
    } catch (error) {
      this.logger.warn(`FTS note search failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    const fallbackScoreBase = matches.size;
    const fallbackNotes = allowedIds
      ? noteIds!
          .map((noteId) => this.noteStore.getById(noteId))
          .filter((note): note is NoteRecord => Boolean(
            note
            && note.status === 'active'
            && [note.title, note.tags, note.content_markdown].some((value) => (
              value.toLocaleLowerCase().includes(normalizedQuery)
            )),
          ))
          .slice(0, limit)
      : this.noteStore.searchActive(query, { limit });
    for (const [index, note] of fallbackNotes.entries()) {
      if (matches.has(note.id)) {
        continue;
      }

      matches.set(note.id, {
        noteId: note.id,
        matchType: 'keyword',
        score: fallbackScoreBase + index,
        matchedChunkCount: 0,
      });
    }

    return Array.from(matches.values()).sort((a, b) => a.score - b.score).slice(0, limit);
  }

  private async searchSemanticNotes(
    query: string,
    limit: number,
    excludedNoteIds: Set<string>,
    noteIds?: string[],
  ): Promise<AggregatedNoteMatch[]> {
    try {
      const embedding = await this.embeddingService.embedQuery(query);
      const chunks = noteIds
        ? this.noteIndexStore.searchVector(
            embedding,
            limit,
            noteIds,
            this.config.getRetrievalConfig().maxVectorDistance,
          )
        : this.noteIndexStore.searchVector(
            embedding,
            limit,
            undefined,
            this.config.getRetrievalConfig().maxVectorDistance,
          );
      return this.aggregateChunks(chunks, 'semantic').filter((item) => !excludedNoteIds.has(item.noteId));
    } catch (error) {
      this.logger.warn(`Vector note search failed: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  }

  private aggregateChunks(
    chunks: IndexedChunkSearchResult[],
    matchType: NoteSearchMatchType,
  ): AggregatedNoteMatch[] {
    const byNoteId = new Map<string, AggregatedNoteMatch>();
    for (const chunk of chunks) {
      const current = byNoteId.get(chunk.note_id);
      if (!current) {
        byNoteId.set(chunk.note_id, {
          noteId: chunk.note_id,
          matchType,
          score: chunk.score,
          matchedChunkCount: 1,
        });
        continue;
      }
      current.score = Math.min(current.score, chunk.score);
      current.matchedChunkCount += 1;
    }
    return Array.from(byNoteId.values()).sort((a, b) => a.score - b.score);
  }

  private toSearchItem(match: AggregatedNoteMatch): NoteSearchItemDto | null {
    const note = this.noteStore.getById(match.noteId);
    if (!note || note.status !== 'active') {
      return null;
    }

    return {
      ...toNoteResponseDto(this.fillAudioLength(note)),
      matchType: match.matchType,
      score: match.score,
      matchedChunkCount: match.matchedChunkCount,
    };
  }

  private fillAudioLength(record: NoteRecord): NoteRecord {
    if (record.audio_path && record.audio_length == null) {
      record.audio_length = getWavDurationSeconds(record.audio_path, this.config.storageRoot);
    }
    return record;
  }

  private toFtsPhrase(query: string): string {
    return `"${query.replace(/"/g, '""')}"`;
  }
}
