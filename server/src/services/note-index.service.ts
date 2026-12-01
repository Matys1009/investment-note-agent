import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { EmbeddingService } from '../ai/embedding.service';
import { AppConfigService } from '../config/app-config.service';
import { NoteRecord, NoteStore } from '../store/note.store';
import { NoteIndexStore, type NoteIndexStatus, type NoteIndexStatusRecord, type PersistedChunkInput } from '../store/note-index.store';
import { ChunkingService } from './chunking.service';
import { TokenizationService } from './tokenization.service';
import { nowLocalIsoString } from '../common/time';

export type NoteIndexReason = 'create' | 'update' | 'polish' | 'reindex' | 'delete' | 'failed' | 'inactive';

interface NoteIndexJob {
  noteId: string;
  reason: NoteIndexReason;
  version: number;
}

@Injectable()
export class NoteIndexService {
  private readonly logger = new Logger(NoteIndexService.name);
  private readonly queue = new Map<string, NoteIndexJob>();
  private readonly versions = new Map<string, number>();
  private running = false;
  private pendingJobs = 0;

  constructor(
    @Inject(ChunkingService)
    private readonly chunkingService: ChunkingService,
    @Inject(EmbeddingService)
    private readonly embeddingService: EmbeddingService,
    @Inject(NoteIndexStore)
    private readonly noteIndexStore: NoteIndexStore,
    @Inject(AppConfigService)
    private readonly config: AppConfigService,
    @Inject(NoteStore)
    private readonly noteStore: NoteStore,
    @Inject(TokenizationService)
    private readonly tokenizationService: TokenizationService,
  ) {}

  enqueueNoteIndex(noteId: string, reason: NoteIndexReason): void {
    const version = this.bumpVersion(noteId);
    this.noteIndexStore.markPending(noteId, reason);
    this.queue.set(noteId, { noteId, reason, version });
    this.logger.log(JSON.stringify({
      event: 'note_index_enqueued',
      noteId,
      reason,
      version,
      queueSize: this.queue.size,
    }));
    void this.drainQueue();
  }

  reindexNote(noteId: string): NoteIndexStatusRecord {
    this.logger.log(JSON.stringify({
      event: 'note_index_reindex_requested',
      noteId,
    }));
    const note = this.noteStore.getById(noteId);
    if (!note) {
      throw new NotFoundException(`Note not found: ${noteId}`);
    }

    this.enqueueNoteIndex(noteId, 'reindex');
    return this.getIndexStatus(noteId);
  }

  cancelNoteIndex(noteId: string): void {
    const removed = this.queue.delete(noteId);
    const version = this.bumpVersion(noteId);
    this.logger.log(JSON.stringify({
      event: 'note_index_cancelled',
      noteId,
      removed,
      version,
      queueSize: this.queue.size,
    }));
  }

  getIndexStatus(noteId: string): NoteIndexStatusRecord {
    return this.noteIndexStore.getStatus(noteId) ?? {
      note_id: noteId,
      status: 'skipped',
      error: null,
      chunk_count: 0,
      embedding_model: null,
      embedding_dim: null,
      indexed_at: null,
      updated_at: nowLocalIsoString(),
    };
  }

  async syncNoteIndex(note: NoteRecord, reason: NoteIndexReason): Promise<void> {
    const startedAt = Date.now();

    if (note.status !== 'active') {
      this.noteIndexStore.clearNoteIndex(note.id, 'skipped', reason);
      this.logger.log(JSON.stringify({
        event: 'note_index_skipped',
        noteId: note.id,
        reason,
        status: note.status,
        durationMs: Date.now() - startedAt,
      }));
      return;
    }

    if (!note.content_markdown.trim()) {
      this.noteIndexStore.clearNoteIndex(note.id, 'skipped', 'empty content');
      this.logger.log(JSON.stringify({
        event: 'note_index_skipped',
        noteId: note.id,
        reason: 'empty content',
        durationMs: Date.now() - startedAt,
      }));
      return;
    }

    try {
      const drafts = await this.chunkingService.chunkNote(note);
      if (!this.noteStore.getById(note.id)) {
        this.noteIndexStore.deleteNoteIndex(note.id);
        this.logger.log(JSON.stringify({
          event: 'note_index_skipped',
          noteId: note.id,
          reason: 'note_deleted_before_index_persist',
          durationMs: Date.now() - startedAt,
        }));
        return;
      }
      if (drafts.length === 0) {
        this.noteIndexStore.clearNoteIndex(note.id, 'skipped', 'no chunks');
        this.logger.log(JSON.stringify({
          event: 'note_index_skipped',
          noteId: note.id,
          reason: 'no chunks',
          durationMs: Date.now() - startedAt,
        }));
        return;
      }

      const chunks: PersistedChunkInput[] = drafts.map((draft) => ({
        id: draft.id,
        noteId: draft.noteId,
        chunkIndex: draft.chunkIndex,
        anchorId: draft.anchorId,
        startOffset: draft.startOffset,
        endOffset: draft.endOffset,
        content: draft.content,
        metadataJson: draft.metadataJson,
        contentHash: draft.contentHash,
        title: draft.title,
        tags: draft.tags.join(','),
        ftsTitle: this.tokenizationService.tokenizeForFts(draft.title),
        ftsTags: this.tokenizationService.tokenizeForFts(draft.tags.join(' ')),
        ftsContent: this.tokenizationService.tokenizeForFts(draft.content),
      }));

      this.noteIndexStore.replaceNoteTextIndex(note.id, chunks, 'ready_without_vector');

      const embeddingConfig = this.config.getEmbeddingConfig();
      const expectedDim = embeddingConfig.dimensions ?? 1024;
      const vectorAvailable = this.noteIndexStore.isVectorAvailable();
      if (!vectorAvailable) {
        this.logger.log(JSON.stringify({
          event: 'note_index_completed',
          noteId: note.id,
          reason,
          status: 'ready_without_vector',
          chunkCount: chunks.length,
          vectorAvailable,
          durationMs: Date.now() - startedAt,
        }));
        return;
      }

      try {
        const embeddings = await this.embeddingService.embedDocuments(
          drafts.map((chunk) => ({ id: chunk.id, text: chunk.content })),
        );
        const embeddingById = new Map(embeddings.map((item) => [item.id, item.embedding]));
        const vectorChunks: PersistedChunkInput[] = chunks.map((chunk) => {
          const embedding = embeddingById.get(chunk.id);
          if (!embedding) {
            throw new Error(`Embedding result missing for chunk ${chunk.id}`);
          }
          this.assertEmbedding(embedding, expectedDim, chunk.id);
          return {
            ...chunk,
            embedding,
            embeddingModel: embeddingConfig.model,
            embeddingDim: embedding.length,
          };
        });

        this.noteIndexStore.replaceNoteVectors(note.id, vectorChunks, 'ready');
        this.logger.log(JSON.stringify({
          event: 'note_index_completed',
          noteId: note.id,
          reason,
          status: 'ready',
          chunkCount: chunks.length,
          vectorAvailable,
          embeddingModel: embeddingConfig.model,
          embeddingDim: expectedDim,
          durationMs: Date.now() - startedAt,
        }));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.noteIndexStore.markFailed(note.id, message);
        this.logger.error(JSON.stringify({
          event: 'note_vector_index_failed',
          noteId: note.id,
          reason,
          message,
          chunkCount: chunks.length,
          durationMs: Date.now() - startedAt,
        }));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!this.noteStore.getById(note.id)) {
        this.noteIndexStore.deleteNoteIndex(note.id);
        this.logger.log(JSON.stringify({
          event: 'note_index_skipped',
          noteId: note.id,
          reason: 'note_deleted_during_index',
          message,
          durationMs: Date.now() - startedAt,
        }));
        return;
      }

      this.logger.error(JSON.stringify({
        event: 'note_index_failed',
        noteId: note.id,
        reason,
        message,
        durationMs: Date.now() - startedAt,
      }));
      this.noteIndexStore.markFailed(note.id, message);
    }
  }

  updateNoteIndexMetadata(noteId: string): void {
    const note = this.noteStore.getById(noteId);
    if (!note || note.status !== 'active') {
      return;
    }
    this.noteIndexStore.updateNoteIndexMetadata(note);
  }

  clearNoteIndex(noteId: string, reason: NoteIndexReason): void {
    this.cancelNoteIndex(noteId);
    if (reason === 'delete') {
      this.noteIndexStore.deleteNoteIndex(noteId);
      this.logger.log(JSON.stringify({
        event: 'note_index_cleared',
        noteId,
        reason,
      }));
      return;
    }
    this.noteIndexStore.clearNoteIndex(noteId, reason === 'failed' ? 'failed' : 'skipped', reason);
    this.logger.log(JSON.stringify({
      event: 'note_index_cleared',
      noteId,
      reason,
    }));
  }

  async waitForIdle(): Promise<void> {
    while (this.running || this.queue.size > 0 || this.pendingJobs > 0) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  private async drainQueue(): Promise<void> {
    if (this.running) {
      return;
    }

    this.running = true;
    try {
      while (this.queue.size > 0) {
        const job = this.queue.values().next().value as NoteIndexJob;
        this.queue.delete(job.noteId);
        await this.runJob(job);
      }
    } finally {
      this.running = false;
      if (this.queue.size > 0) {
        void this.drainQueue();
      }
    }
  }

  private async runJob(job: NoteIndexJob): Promise<void> {
    this.pendingJobs += 1;
    try {
      const startedAt = Date.now();
      this.logger.log(JSON.stringify({
        event: 'note_index_job_started',
        noteId: job.noteId,
        reason: job.reason,
        version: job.version,
        queueSize: this.queue.size,
      }));

      if (this.getVersion(job.noteId) !== job.version) {
        this.logger.log(JSON.stringify({
          event: 'note_index_job_stale',
          noteId: job.noteId,
          reason: job.reason,
          version: job.version,
          currentVersion: this.getVersion(job.noteId),
        }));
        return;
      }

      const note = this.noteStore.getById(job.noteId);
      if (!note) {
        this.noteIndexStore.deleteNoteIndex(job.noteId);
        this.logger.log(JSON.stringify({
          event: 'note_index_job_note_missing',
          noteId: job.noteId,
          reason: job.reason,
          durationMs: Date.now() - startedAt,
        }));
        return;
      }

      await this.syncNoteIndex(note, job.reason);
      this.logger.log(JSON.stringify({
        event: 'note_index_job_finished',
        noteId: job.noteId,
        reason: job.reason,
        version: job.version,
        durationMs: Date.now() - startedAt,
      }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(JSON.stringify({
        event: 'note_index_job_failed',
        noteId: job.noteId,
        reason: job.reason,
        message,
      }));
    } finally {
      this.pendingJobs -= 1;
    }
  }

  private bumpVersion(noteId: string): number {
    const version = this.getVersion(noteId) + 1;
    this.versions.set(noteId, version);
    return version;
  }

  private getVersion(noteId: string): number {
    return this.versions.get(noteId) ?? 0;
  }

  private assertEmbedding(embedding: number[], expectedDim: number, chunkId: string): void {
    if (embedding.length !== expectedDim) {
      throw new Error(`Embedding dimension mismatch for chunk ${chunkId}: expected ${expectedDim}, got ${embedding.length}`);
    }

    if (!embedding.every((value) => Number.isFinite(value))) {
      throw new Error(`Embedding contains non-finite values for chunk ${chunkId}`);
    }
  }
}
