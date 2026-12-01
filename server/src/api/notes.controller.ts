import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { AppConfigService } from "../config/app-config.service";
import { NoteService } from "../services/note.service";
import { VoiceService } from "../services/voice.service";
import { NoteIndexService } from "../services/note-index.service";
import { NoteSearchService } from "../services/note-search.service";
import { LocalFileImportService } from "../services/local-file-import.service";
import { NoteIndexStore } from "../store/note-index.store";
import { ChatStore } from "../store/chat.store";
import {
  NoteStore,
  NoteRecord,
  NoteSortBy,
  NoteSortDirection,
  NoteType,
} from "../store/note.store";
import { NoteVersionStore, type NoteVersionOperation } from "../store/note-version.store";
import { getWavDurationSeconds } from "../common/audio-utils";
import {
  CreateNoteDto,
  CreateNoteFromAssistantAnswerDto,
  ImportLocalFilesDto,
  ImportLocalFilesResponseDto,
  NoteActivityResponseDto,
  NoteCalendarResponseDto,
  NoteIndexStatusResponseDto,
  NoteListResponseDto,
  NoteTimelineResponseDto,
  NoteResponseDto,
  NoteSearchResponseDto,
  PolishNoteDto,
  toNoteIndexStatusResponseDto,
  toNoteResponseDto,
  UpdateNoteDto,
} from "./dto/note.dto";
import { setLogSessionId } from "../common/logging/log-context";

interface UploadedAudioFile {
  fieldname: string;
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

@Controller("notes")
export class NotesController {
  constructor(
    @Inject(NoteStore)
    private readonly noteStore: NoteStore,
    @Inject(NoteVersionStore)
    private readonly noteVersionStore: NoteVersionStore,
    @Inject(ChatStore)
    private readonly chatStore: ChatStore,
    @Inject(NoteService)
    private readonly noteService: NoteService,
    @Inject(VoiceService)
    private readonly voiceService: VoiceService,
    @Inject(NoteIndexService)
    private readonly noteIndexService: NoteIndexService,
    @Inject(NoteIndexStore)
    private readonly noteIndexStore: NoteIndexStore,
    @Inject(NoteSearchService)
    private readonly noteSearchService: NoteSearchService,
    @Inject(LocalFileImportService)
    private readonly localFileImportService: LocalFileImportService,
    @Inject(AppConfigService)
    private readonly configService: AppConfigService,
  ) {}

  @Get()
  getNotes(
    @Query("limit") limit = "50",
    @Query("offset") offset = "0",
    @Query("noteType") noteType = "all",
    @Query("sortBy") sortBy?: string,
    @Query("sortDirection") sortDirection?: string,
  ): NoteListResponseDto {
    const total = this.noteStore.countAll();
    const typeCounts = this.noteStore.countByType();
    const records = this.noteStore.listAll({
      limit: parseInt(limit, 10) || 50,
      offset: parseInt(offset, 10) || 0,
      noteType: noteType === 'text' || noteType === 'voice' ? noteType as NoteType : undefined,
      sortBy: sortBy === 'createdAt' || sortBy === 'updatedAt' ? sortBy as NoteSortBy : undefined,
      sortDirection: sortDirection === 'asc' || sortDirection === 'desc'
        ? sortDirection as NoteSortDirection
        : undefined,
    });

    return {
      total,
      voiceTotal: typeCounts.voice,
      textTotal: typeCounts.text,
      items: records.map((r: NoteRecord) => toNoteResponseDto(this.fillAudioLength(r))),
    };
  }

  @Get("activity")
  getNoteActivity(): NoteActivityResponseDto {
    return {
      total: this.noteStore.countAll(),
      days: this.noteVersionStore.listActivity(),
    };
  }

  @Get("timeline")
  getNoteTimeline(
    @Query("limit") limit = "100",
    @Query("offset") offset = "0",
    @Query("action") action = "all",
    @Query("from") from = "",
    @Query("before") before = "",
  ): NoteTimelineResponseDto {
    if ((from && Number.isNaN(Date.parse(from))) || (before && Number.isNaN(Date.parse(before)))) {
      throw new BadRequestException("from and before must be valid ISO dates");
    }
    if (from && before && Date.parse(from) >= Date.parse(before)) {
      throw new BadRequestException("from must be earlier than before");
    }
    const normalizedAction: NoteVersionOperation | undefined =
      action === 'create' || action === 'update' || action === 'delete'
        ? action
        : undefined;
    return this.noteVersionStore.listTimeline({
      limit: parseInt(limit, 10) || 100,
      offset: parseInt(offset, 10) || 0,
      action: normalizedAction,
      occurredFrom: from || undefined,
      occurredBefore: before || undefined,
    });
  }

  @Get("by-date")
  getNotesByDate(@Query("date") date = ""): NoteCalendarResponseDto {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException("date must use YYYY-MM-DD format");
    }

    const records = this.noteVersionStore.listNotesByActivityDate(date);
    const typeCounts = records.reduce(
      (counts, record) => {
        counts[record.note_type] += 1;
        return counts;
      },
      { text: 0, voice: 0 },
    );

    return {
      total: records.length,
      voiceTotal: typeCounts.voice,
      textTotal: typeCounts.text,
      items: records.map((record) => ({
        ...toNoteResponseDto(this.fillAudioLength(record)),
        activityAction: record.activity_action,
        activityAt: record.activity_at,
        noteDeleted: record.note_deleted === 1,
      })),
    };
  }

  @Get("search/")
  async searchNotes(
    @Query("q") q = "",
    @Query("limit") limit = "20",
    @Query("offset") offset = "0",
    @Query("searchType") searchType: 'keyword' | 'semantic' | 'all' = 'keyword',
  ): Promise<NoteSearchResponseDto> {
    return this.noteSearchService.search(q, {
      limit: parseInt(limit, 10) || 20,
      offset: parseInt(offset, 10) || 0,
      searchType,
    });
  }

  @Get(":id/index-status")
  async getNoteIndexStatus(
    @Param("id") id: string,
  ): Promise<NoteIndexStatusResponseDto> {
    const record = this.noteStore.getById(id);
    if (!record) {
      throw new NotFoundException(`Note not found: ${id}`);
    }
    return toNoteIndexStatusResponseDto(
      this.noteIndexService.getIndexStatus(id),
    );
  }

  @Post(":id/reindex")
  async reindexNote(
    @Param("id") id: string,
  ): Promise<NoteIndexStatusResponseDto> {
    return toNoteIndexStatusResponseDto(this.noteIndexService.reindexNote(id));
  }

  @Get(":id")
  async getNote(@Param("id") id: string): Promise<NoteResponseDto> {
    const record = this.noteStore.getById(id);
    if (!record) {
      throw new NotFoundException(`Note not found: ${id}`);
    }
    return toNoteResponseDto({
      ...this.fillAudioLength(record),
      chunks: this.noteIndexStore.listChunksByNoteId(id),
    });
  }

  @Post()
  async createNote(@Body() body: CreateNoteDto): Promise<NoteResponseDto> {
    const record = await this.noteService.create(body);
    return toNoteResponseDto(this.fillAudioLength(record));
  }

  @Post("from-assistant-answer")
  async createNoteFromAssistantAnswer(
    @Body() body: CreateNoteFromAssistantAnswerDto,
  ): Promise<NoteResponseDto> {
    const message = this.chatStore.getMessage(body.messageId);
    if (!message) {
      throw new NotFoundException(`Chat message not found: ${body.messageId}`);
    }
    if (message.role !== 'assistant') {
      throw new BadRequestException('只能将助手回答保存为笔记');
    }

    const metadata = this.parseMessageMetadata(message.metadata_json);
    const savedNoteId = typeof metadata.savedNoteId === 'string'
      ? metadata.savedNoteId
      : undefined;
    const existingNote = savedNoteId ? this.noteStore.getById(savedNoteId) : undefined;
    if (existingNote) {
      const sanitizedNote = await this.noteService.sanitizeAssistantAnswerNote(existingNote.id);
      return toNoteResponseDto(sanitizedNote);
    }

    const record = await this.noteService.createFromAssistantAnswer({
      contentMarkdown: message.content,
    });
    this.chatStore.mergeMessageMetadata(message.id, { savedNoteId: record.id });
    return toNoteResponseDto(record);
  }

  @Post("import/local-files")
  async importLocalFiles(
    @Body() body: ImportLocalFilesDto,
  ): Promise<ImportLocalFilesResponseDto> {
    return this.localFileImportService.importLocalFiles(body);
  }

  @Get("voice/config")
  getVoiceConfig(): { maxSessionSeconds: number } {
    const asrConfig = this.configService.getAsrConfig();
    return { maxSessionSeconds: asrConfig.maxSessionSeconds };
  }

  @Post("voice/session")
  createVoiceSession(): { sessionId: string } {
    const sessionId = this.voiceService.createAsrSession();
    setLogSessionId(sessionId);
    return { sessionId };
  }

  @Post("voice/upload-audio")
  @UseInterceptors(FileInterceptor("audio"))
  async uploadVoiceAudio(
    @UploadedFile() file: UploadedAudioFile,
  ): Promise<{ audioPath: string }> {
    return this.voiceService.uploadAudio({
      fieldname: file.fieldname,
      originalname: file.originalname,
      mimetype: file.mimetype,
      size: file.size,
      buffer: file.buffer,
    });
  }

  @Put(":id")
  async updateNote(
    @Param("id") id: string,
    @Body() body: UpdateNoteDto,
  ): Promise<NoteResponseDto> {
    const record = await this.noteService.update(id, body);
    return toNoteResponseDto(this.fillAudioLength(record));
  }

  @Delete(":id")
  async deleteNote(@Param("id") id: string): Promise<{ success: boolean }> {
    await this.noteService.delete(id);
    return { success: true };
  }

  @Post(":id/polish")
  async polishNote(
    @Param("id") id: string,
    @Body() body: PolishNoteDto,
  ): Promise<NoteResponseDto> {
    const record = await this.noteService.polish(id, body);
    return toNoteResponseDto(record);
  }

  private fillAudioLength(record: NoteRecord): NoteRecord {
    if (record.audio_path && record.audio_length == null) {
      record.audio_length = getWavDurationSeconds(record.audio_path, this.configService.storageRoot);
    }
    return record;
  }

  private parseMessageMetadata(value: string): Record<string, unknown> {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : {};
    } catch {
      return {};
    }
  }
}
