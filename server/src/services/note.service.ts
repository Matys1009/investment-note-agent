import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync } from 'fs';
import { basename, resolve } from 'path';
import { LlmGatewayService } from '../ai/llm-gateway.service';
import { AppConfigService } from '../config/app-config.service';
import { loadPrompt } from '../common/prompt-registry';
import { buildPromptXml } from '../common/prompt-xml';
import {
  NoteRecord,
  NoteStatus,
  NoteStore,
  UpdateNoteInput,
} from '../store/note.store';
import { NoteVersionStore } from '../store/note-version.store';
import { getNoteDatabase } from '../store/database';
import {
  CreateNoteDto,
  PolishNoteDto,
  UpdateNoteDto,
} from '../api/dto/note.dto';
import { serializeTags } from '../api/dto/note.dto';
import { stripAssistantReferenceLabels } from '../common/assistant-references';
import { normalizeLocalDateTime, nowLocalIsoString } from '../common/time';
import { NoteIndexService } from './note-index.service';
import { NoteMutationCoordinatorService } from './note-mutation-coordinator.service';
import { DatasetVersionService } from './dataset-version.service';

export interface PolishResult {
  title?: string;
  tags?: string[];
  contentMarkdown?: string;
}

interface StagedAudioDeletion {
  originalPath: string;
  stagedPath: string;
}

export function stripAssistantCitationLabels(content: string): string {
  return stripAssistantReferenceLabels(content);
}

function parsePolishJson(text: string): Partial<PolishResult> {
  const normalized = text.trim();
  if (normalized.startsWith('{')) {
    try {
      const parsed = JSON.parse(normalized);
      return {
        title: typeof parsed.title === 'string' ? parsed.title : undefined,
        tags: Array.isArray(parsed.tags) ? parsed.tags : undefined,
        contentMarkdown:
          typeof parsed.contentMarkdown === 'string'
            ? parsed.contentMarkdown
            : typeof parsed.content_markdown === 'string'
              ? parsed.content_markdown
              : typeof parsed.content === 'string'
                ? parsed.content
                : undefined,
      };
    } catch {
      return {};
    }
  }

  const jsonMatch = normalized.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    return parsePolishJson(jsonMatch[0]);
  }

  return {};
}

@Injectable()
export class NoteService {
  private readonly logger = new Logger(NoteService.name);

  constructor(
    @Inject(NoteStore)
    private readonly noteStore: NoteStore,
    @Inject(NoteVersionStore)
    private readonly noteVersionStore: NoteVersionStore,
    @Inject(LlmGatewayService)
    private readonly llmGateway: LlmGatewayService,
    @Inject(NoteIndexService)
    private readonly noteIndexService: NoteIndexService,
    @Inject(NoteMutationCoordinatorService)
    private readonly mutationCoordinator: NoteMutationCoordinatorService,
    @Inject(AppConfigService)
    private readonly config: AppConfigService,
    @Inject(DatasetVersionService)
    private readonly datasetVersionService: DatasetVersionService,
  ) {}

  async create(dto: CreateNoteDto): Promise<NoteRecord> {
    return this.mutationCoordinator.runMutation(() => this.createInternal(dto));
  }

  async createFromAssistantAnswer(
    dto: { contentMarkdown: string },
  ): Promise<NoteRecord> {
    const contentMarkdown = typeof dto.contentMarkdown === 'string'
      ? stripAssistantCitationLabels(dto.contentMarkdown)
      : dto.contentMarkdown;
    if (typeof contentMarkdown !== 'string' || !contentMarkdown.trim()) {
      throw new Error('助手回答不能为空');
    }

    const prompt = loadPrompt('assistant-answer-note-metadata');
    const metadataText = await this.llmGateway.complete(
      {
        system: [{ type: 'text', text: prompt }],
        messages: [{
          role: 'user',
          content: [{
            type: 'text',
            text: buildPromptXml('assistant_answer', contentMarkdown),
          }],
        }],
        maxTokens: 500,
        temperature: 0.2,
      },
      { purpose: 'assistant-answer-note-metadata' },
    );
    const metadata = parsePolishJson(metadataText);
    const title = metadata.title?.replace(/\s+/g, ' ').trim();
    if (!title) {
      throw new Error('未能从助手回答中提取笔记标题');
    }
    const tags = (metadata.tags ?? [])
      .filter((tag): tag is string => typeof tag === 'string')
      .map((tag) => tag.trim())
      .filter(Boolean)
      .slice(0, 5);
    const savedAt = nowLocalIsoString();

    return this.create({
      noteType: 'text',
      sourceType: 'user',
      status: 'active',
      title,
      tags,
      contentMarkdown,
      publishedAt: savedAt,
      createdAt: savedAt,
      updatedAt: savedAt,
    });
  }

  async sanitizeAssistantAnswerNote(id: string): Promise<NoteRecord> {
    const existing = this.noteStore.getById(id);
    if (!existing) {
      throw new NotFoundException(`Note not found: ${id}`);
    }

    const contentMarkdown = stripAssistantCitationLabels(existing.content_markdown);
    if (contentMarkdown === existing.content_markdown) {
      return existing;
    }

    return this.update(id, { contentMarkdown });
  }

  private async createInternal(dto: CreateNoteDto): Promise<NoteRecord> {
    const status = dto.status ?? 'active';
    const record = this.noteStore.create({
      note_type: dto.noteType,
      source_type: dto.sourceType ?? 'user',
      source_name: dto.sourceName ?? null,
      status,
      title: dto.title,
      tags: serializeTags(dto.tags),
      content_markdown: dto.contentMarkdown,
      audio_path: dto.audioPath ?? null,
      audio_length: dto.audioLength ?? null,
      transcript: dto.transcript ?? null,
      published_at: dto.publishedAt ?? null,
      created_at: dto.createdAt ?? null,
      updated_at: dto.updatedAt ?? null,
    });

    this.logger.log(JSON.stringify({
      event: 'note_created',
      noteId: record.id,
      noteType: record.note_type,
      sourceType: record.source_type,
      status: record.status,
    }));

    if (status === 'polishing' && record.note_type === 'voice') {
      const polished = await this.runPolish(record.id, undefined, {
        finalizeCreation: true,
      });
      if (polished.status === 'failed') {
        this.noteIndexService.clearNoteIndex(record.id, 'failed');
        this.noteStore.delete(record.id);
        this.deleteLocalAudio(record.audio_path);
        throw new Error('生成语音笔记失败，请重试');
      }
      this.noteVersionStore.recordCreate(polished);
      return polished;
    }

    if (status === 'polishing') {
      const polished = await this.finishPolish(record, undefined, 'active');
      this.noteVersionStore.recordCreate(polished);
      return polished;
    }

    this.noteVersionStore.recordCreate(record);
    this.noteIndexService.enqueueNoteIndex(record.id, 'create');
    return record;
  }

  async update(id: string, dto: UpdateNoteDto): Promise<NoteRecord> {
    return this.mutationCoordinator.runMutation(() => this.updateInternal(id, dto));
  }

  private async updateInternal(id: string, dto: UpdateNoteDto): Promise<NoteRecord> {
    const existing = this.noteStore.getById(id);
    if (!existing) {
      throw new NotFoundException(`Note not found: ${id}`);
    }

    const updateInput: UpdateNoteInput = {
      ...(dto.title !== undefined && { title: dto.title }),
      ...(dto.tags !== undefined && { tags: serializeTags(dto.tags) }),
      ...(dto.contentMarkdown !== undefined && {
        content_markdown: dto.contentMarkdown,
      }),
      ...(dto.status !== undefined && { status: dto.status }),
      ...(dto.sourceName !== undefined && { source_name: dto.sourceName }),
      ...(dto.publishedAt !== undefined && {
        published_at: normalizeLocalDateTime(dto.publishedAt),
      }),
      ...(dto.audioPath !== undefined && { audio_path: dto.audioPath }),
      ...(dto.audioLength !== undefined && { audio_length: dto.audioLength }),
      ...(dto.transcript !== undefined && { transcript: dto.transcript }),
    };

    const hasChanges = Object.entries(updateInput).some(([field, value]) => (
      existing[field as keyof NoteRecord] !== value
    ));
    if (!hasChanges) {
      return existing;
    }

    const record = this.noteStore.update(id, updateInput);

    if (!record) {
      throw new NotFoundException(`Note not found: ${id}`);
    }

    this.noteVersionStore.recordUpdate(record);

    const indexAction = this.syncIndexAfterChange(existing, record, 'update');

    this.logger.log(JSON.stringify({
      event: 'note_updated',
      noteId: record.id,
      noteType: record.note_type,
      sourceType: record.source_type,
      status: record.status,
      reindex: indexAction === 'reindex',
      metadataIndexUpdated: indexAction === 'metadata',
    }));

    return record;
  }

  async delete(id: string): Promise<void> {
    return this.mutationCoordinator.runMutation(() => this.deleteInternal(id));
  }

  private async deleteInternal(id: string): Promise<void> {
    const record = this.noteStore.getById(id);
    if (!record) {
      throw new NotFoundException(`Note not found: ${id}`);
    }
    const stagedAudio = this.stageLocalAudioForDeletion(record.audio_path);
    try {
      getNoteDatabase().transaction(() => {
        this.noteIndexService.clearNoteIndex(id, 'delete');
        this.noteVersionStore.recordDelete(record);
        if (!this.noteStore.delete(id)) {
          throw new Error(`Failed to delete note: ${id}`);
        }
      })();
    } catch (error) {
      this.restoreStagedAudio(stagedAudio);
      throw error;
    }

    try {
      this.datasetVersionService.purgeNoteFromSnapshots(id);
    } finally {
      try {
        this.removeStagedAudio(stagedAudio);
      } finally {
        this.truncateDatabaseWal();
      }
    }
    this.logger.log(JSON.stringify({
      event: 'note_deleted',
      noteId: id,
      noteType: record.note_type,
      sourceType: record.source_type,
    }));
  }

  getById(id: string): NoteRecord {
    const record = this.noteStore.getById(id);
    if (!record) {
      throw new NotFoundException(`Note not found: ${id}`);
    }
    return record;
  }

  findImportedByTitle(title: string): NoteRecord | undefined {
    return this.noteStore.findImportedByTitle(title);
  }

  async polish(id: string, dto?: PolishNoteDto): Promise<NoteRecord> {
    return this.mutationCoordinator.runMutation(async () => {
      const before = this.noteStore.getById(id);
      if (!before) {
        throw new NotFoundException(`Note not found: ${id}`);
      }
      const polished = await this.polishInternal(id, dto);
      this.noteVersionStore.recordUpdate(polished);
      return polished;
    });
  }

  private async polishInternal(id: string, dto?: PolishNoteDto): Promise<NoteRecord> {
    const record = this.noteStore.getById(id);
    if (!record) {
      throw new NotFoundException(`Note not found: ${id}`);
    }

    if (record.note_type !== 'voice') {
      return this.finishPolish(record, dto, 'active');
    }

    this.noteStore.update(id, { status: 'polishing' });

    return this.runPolish(id, dto);
  }

  private async runPolish(
    id: string,
    dto?: PolishNoteDto,
    options: { finalizeCreation?: boolean } = {},
  ): Promise<NoteRecord> {
    const record = this.noteStore.getById(id);
    if (!record) {
      throw new NotFoundException(`Note not found: ${id}`);
    }

    try {
      const sourceText = record.transcript || record.content_markdown || '';

      if (!sourceText.trim()) {
        return this.finishPolish(
          record,
          dto,
          'active',
          options.finalizeCreation ? nowLocalIsoString() : undefined,
        );
      }

      const prompt = loadPrompt('voice-note-polish');
      const userText = buildPromptXml('asr_transcript', sourceText);

      const startedAt = Date.now();
      this.logger.log(JSON.stringify({
        event: 'note_polish_started',
        noteId: id,
        noteType: record.note_type,
      }));

      const polished = await this.llmGateway.complete({
        system: [{ type: 'text', text: prompt }],
        messages: [{
          role: 'user',
          content: [{ type: 'text', text: userText }],
        }],
        maxTokens: 4_000,
        temperature: 0.7,
      });

      const parsed = parsePolishJson(polished);
      const polishedAt = nowLocalIsoString();

      const updateInput: {
        status: NoteStatus;
        title?: string;
        tags?: string;
        content_markdown?: string;
        published_at?: string;
        created_at?: string;
        updated_at?: string;
      } = {
        status: 'active',
        published_at: polishedAt,
        ...(options.finalizeCreation && { created_at: polishedAt }),
        updated_at: polishedAt,
      };

      if (parsed.title) updateInput.title = parsed.title;
      if (parsed.contentMarkdown) {
        updateInput.content_markdown = parsed.contentMarkdown;
      } else if (polished.trim()) {
        updateInput.content_markdown = polished.trim();
      }
      if (parsed.tags) updateInput.tags = serializeTags(parsed.tags);

      const updated = this.noteStore.update(id, updateInput);
      if (!updated) {
        throw new NotFoundException(`Note not found: ${id}`);
      }
      const indexAction = this.syncIndexAfterChange(record, updated, 'polish');
      this.logger.log(JSON.stringify({
        event: 'note_polish_completed',
        noteId: updated.id,
        noteType: updated.note_type,
        reindex: indexAction === 'reindex',
        metadataIndexUpdated: indexAction === 'metadata',
        durationMs: Date.now() - startedAt,
      }));
      return updated;
    } catch (error) {
      this.logger.error(JSON.stringify({
        event: 'note_polish_failed',
        noteId: id,
        message: error instanceof Error ? error.message : String(error),
      }));
      const failed = this.noteStore.update(id, { status: 'failed' });
      if (!failed) {
        throw new NotFoundException(`Note not found: ${id}`);
      }
      this.noteIndexService.clearNoteIndex(id, 'failed');
      return failed;
    }
  }

  private async finishPolish(
    record: NoteRecord,
    dto: PolishNoteDto | undefined,
    status: NoteStatus,
    finalizedAt?: string,
  ): Promise<NoteRecord> {
    const updated = this.noteStore.update(record.id, {
      status,
      ...(finalizedAt !== undefined && {
        published_at: finalizedAt,
        created_at: finalizedAt,
        updated_at: finalizedAt,
      }),
      ...(dto?.title !== undefined && { title: dto.title }),
      ...(dto?.tags !== undefined && { tags: serializeTags(dto.tags) }),
      ...(dto?.contentMarkdown !== undefined && {
        content_markdown: dto.contentMarkdown,
      }),
    });
    if (!updated) {
      throw new NotFoundException(`Note not found: ${record.id}`);
    }
    this.syncIndexAfterChange(record, updated, 'polish');
    return updated;
  }

  private deleteLocalAudio(audioPath: string | null): void {
    const staged = this.stageLocalAudioForDeletion(audioPath);
    this.removeStagedAudio(staged);
  }

  private stageLocalAudioForDeletion(audioPath: string | null): StagedAudioDeletion | null {
    if (!audioPath || !/^\/audio\/[^/]+$/.test(audioPath)) return null;
    const audioDir = resolve(this.config.storageRoot, 'audio');
    const originalPath = resolve(audioDir, basename(audioPath));
    if (!existsSync(originalPath)) return null;

    const trashDir = resolve(this.config.storageRoot, '.trash', 'audio');
    mkdirSync(trashDir, { recursive: true });
    const stagedPath = resolve(trashDir, `${randomUUID()}-${basename(audioPath)}`);
    renameSync(originalPath, stagedPath);
    return { originalPath, stagedPath };
  }

  private restoreStagedAudio(staged: StagedAudioDeletion | null): void {
    if (!staged || !existsSync(staged.stagedPath)) return;
    renameSync(staged.stagedPath, staged.originalPath);
  }

  private removeStagedAudio(staged: StagedAudioDeletion | null): void {
    if (!staged) return;
    rmSync(staged.stagedPath, { force: true });
  }

  private truncateDatabaseWal(): void {
    try {
      getNoteDatabase().pragma('wal_checkpoint(TRUNCATE)');
    } catch (error) {
      this.logger.warn(JSON.stringify({
        event: 'note_delete_wal_checkpoint_failed',
        message: error instanceof Error ? error.message : String(error),
      }));
    }
  }

  private syncIndexAfterChange(
    before: NoteRecord,
    after: NoteRecord,
    reason: 'update' | 'polish',
  ): 'none' | 'metadata' | 'reindex' {
    if (this.shouldRebuildContentIndex(before, after)) {
      this.noteIndexService.enqueueNoteIndex(after.id, reason);
      return 'reindex';
    }

    if (after.status === 'active' && this.shouldSyncIndexMetadata(before, after)) {
      this.noteIndexService.updateNoteIndexMetadata(after.id);
      return 'metadata';
    }

    return 'none';
  }

  private shouldRebuildContentIndex(before: NoteRecord, after: NoteRecord): boolean {
    return (
      before.content_markdown !== after.content_markdown ||
      (before.status === 'active') !== (after.status === 'active')
    );
  }

  private shouldSyncIndexMetadata(before: NoteRecord, after: NoteRecord): boolean {
    return (
      before.title !== after.title ||
      before.tags !== after.tags ||
      before.published_at !== after.published_at
    );
  }
}
