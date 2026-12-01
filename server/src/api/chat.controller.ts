import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import {
  ChatStore,
  ChatSessionRecord,
  isDefaultChatSessionTitle,
} from "../store/chat.store";
import { RagService } from "../services/rag.service";
import {
  ChatCitationDto,
  ChatMessageStreamDto,
  CreateChatSessionDto,
  TopicSuggestionDto,
  UpdateChatSessionDto,
  toChatMessageResponseDto,
  toChatSessionResponseDto,
  toChatSessionSummaryResponseDto,
} from "./dto/chat.dto";
import { LlmStreamEvent } from "../ai/llm-gateway.service";
import { RagStreamEvent } from "../services/rag.service";
import { setLogSessionId } from "../common/logging/log-context";
import {
  MemoryChange,
  MemoryService,
  RealtimeMemoryProgressEvent,
  RealtimeMemorySnapshot,
} from "../services/memory.service";
import { ChatArchiveService } from "../services/chat-archive.service";
import type { ChatArchiveReference } from "../services/chat-archive.service";
import { ResearchTopicService } from "../services/research-topic.service";
import { TopicAnswerResult, TopicResearchService, TopicResearchStreamEvent } from "../services/topic-research.service";
import {
  TopicSuggestionParseResult,
  TopicSuggestionsStreamParser,
} from "../common/topic-suggestions";

@Controller("chat")
export class ChatController {
  private readonly logger = new Logger(ChatController.name);

  constructor(
    @Inject(ChatStore)
    private readonly chatStore: ChatStore,
    @Inject(RagService)
    private readonly ragService: RagService,
    @Inject(MemoryService)
    private readonly memoryService: MemoryService,
    @Inject(ChatArchiveService)
    private readonly chatArchiveService: ChatArchiveService,
    @Inject(ResearchTopicService)
    private readonly researchTopicService: ResearchTopicService,
    @Inject(TopicResearchService)
    private readonly topicResearchService: TopicResearchService,
  ) {}

  @Post("sessions")
  createSession(@Body() body: CreateChatSessionDto) {
    const { session, endedSessions } = this.chatStore.createActiveSession(body.title, body.topicId);
    setLogSessionId(session.id);
    this.scheduleEndedSessionIndexes(endedSessions, session.id, "session_created");
    return toChatSessionResponseDto(session);
  }

  @Get("sessions")
  listSessions(
    @Query("topicId") topicId?: string,
    @Query("scope") scope?: string,
  ) {
    const normalizedTopicId = topicId?.trim() || undefined;
    return {
      items: this.chatStore
        .listSessions(normalizedTopicId, !normalizedTopicId && scope === "all")
        .map(toChatSessionSummaryResponseDto),
    };
  }


  @Patch("sessions/:id")
  updateSession(@Param("id") id: string, @Body() body: UpdateChatSessionDto) {
    let session = this.chatStore.getSession(id);
    if (!session) {
      throw new NotFoundException(`Chat session not found: ${id}`);
    }

    const title = body.title?.trim();
    if (title) {
      session = this.chatStore.renameSession(id, title);
    }
    if (typeof body.pinned === "boolean") {
      session = this.chatStore.setSessionPinned(id, body.pinned);
    }
    if (!session) {
      throw new NotFoundException(`Chat session not found: ${id}`);
    }
    return toChatSessionResponseDto(session);
  }

  @Delete("sessions/:id")
  deleteSession(@Param("id") id: string) {
    const deleted = this.chatStore.deleteSession(id);
    if (!deleted) {
      throw new NotFoundException(`Chat session not found: ${id}`);
    }
    return { success: true };
  }

  @Post("sessions/:id/end")
  @HttpCode(202)
  endSession(@Param("id") id: string) {
    const result = this.chatStore.endSessionIfActive(id);
    if (!result) {
      throw new NotFoundException(`Chat session not found: ${id}`);
    }
    if (result.endedNow) {
      void this.chatArchiveService.scheduleSessionIndex(id).catch((error) => {
        this.logger.warn(JSON.stringify({
          event: "chat_session_topic_index_dispatch_failed",
          sessionId: id,
          message: error instanceof Error ? error.message : String(error),
        }));
      });
      this.scheduleMemorySummarization(id, "session_end_endpoint");
    }
    return {
      success: true,
      endedNow: result.endedNow,
      session: toChatSessionResponseDto(result.session),
    };
  }

  @Get("sessions/:id/messages")
  getMessages(@Param("id") id: string, @Query("limit") rawLimit?: string) {
    const session = this.chatStore.getSession(id);
    if (!session) {
      throw new NotFoundException(`Chat session not found: ${id}`);
    }
    const parsedLimit = Number.parseInt(rawLimit ?? '', 10);
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(parsedLimit, 1), 10_000)
      : 50;
    return {
      session: toChatSessionResponseDto(session),
      items: this.chatStore.listMessages(id, limit).map(toChatMessageResponseDto),
    };
  }

  @Post("messages/stream")
  async streamMessage(
    @Body() body: ChatMessageStreamDto,
    @Res() response: Response,
  ): Promise<void> {
    response.setHeader("Content-Type", "text/event-stream");
    response.setHeader("Cache-Control", "no-cache");
    response.setHeader("Connection", "keep-alive");
    response.setHeader("X-Accel-Buffering", "no");
    response.status(200);
    response.flushHeaders();

    const startedAt = Date.now();
    let assistantText = "";
    let thinkingContent = "";
    let thinkingStartedAt: number | undefined;
    let thinkingDurationMs: number | undefined;
    let citations: ChatCitationDto[] = [];
    let contextNoteCount: number | undefined;
    let chatArchiveTopicCount: number | undefined;
    let chatArchiveTriggered = false;
    let chatArchiveReferences: ChatArchiveReference[] = [];
    let topicSuggestions: TopicSuggestionDto[] = [];
    let activeSessionId = body.sessionId ?? null;
    let topicAnswerResult: TopicAnswerResult | null = null;
    let memoryExtractionMetadata: {
      status: "retrieving" | "extracting" | "updating" | "updated" | "not_recognized" | "failed";
      fetchedProfile?: RealtimeMemorySnapshot;
      updatedProfile?: RealtimeMemorySnapshot;
      changes?: MemoryChange[];
    } | null = null;
    const question = body.question?.trim();

    try {
      this.logger.log(
        JSON.stringify({
          event: "chat_stream_started",
          sessionId: body.sessionId ?? null,
          question,
          skillId: body.skillId ?? null,
          skillIds: body.skillIds ?? null,
          noteIdsCount:
            body.noteIds?.length ?? body.scope?.noteIds?.length ?? 0,
          scope: this.summarizeScope(body.scope),
          deepThink: body.deepThink ?? false,
          topicId: body.topicId ?? null,
        }),
      );
      if (!question) {
        throw new Error("问题不能为空");
      }

      let session: ChatSessionRecord | undefined;
      if (body.sessionId) {
        session = this.chatStore.getSession(body.sessionId);
      } else {
        const defaultTitle = body.topicId?.trim() ? "投资专题对话" : "投资助手对话";
        const created = this.chatStore.createActiveSession(defaultTitle, body.topicId);
        session = this.chatStore.setInitialSessionTitle(
          created.session.id,
          question.replace(/\s+/g, " "),
        ) ?? created.session;
        this.scheduleEndedSessionIndexes(
          created.endedSessions,
          session.id,
          "implicit_session_created",
        );
      }
      if (!session) {
        throw new NotFoundException(
          `Chat session not found: ${body.sessionId}`,
        );
      }
      if ((session.topic_id ?? undefined) !== (body.topicId?.trim() || undefined)) {
        throw new Error(body.topicId ? "该会话不属于当前投资专题" : "专题会话不能作为通用投资助手会话继续");
      }
      if (session.ended_at) {
        session = this.chatStore.reopenSession(session.id) ?? session;
        this.chatArchiveService.invalidateSessionIndex(session.id);
      }
      const endedSessions = this.chatStore.endActiveSessionsExcept(session.id);
      this.scheduleEndedSessionIndexes(endedSessions, session.id, "message_session_switched");
      activeSessionId = session.id;
      setLogSessionId(session.id);

      const history = this.chatStore.listMessages(session.id, 20);
      const isFirstUserMessage = !history.some(
        (message) => message.role === "user",
      );
      if (isFirstUserMessage && isDefaultChatSessionTitle(session.title)) {
        session =
          this.chatStore.setInitialSessionTitle(
            session.id,
            question.replace(/\s+/g, " "),
          ) ?? session;
      }

      this.writeSseEvent(response, "session", {
        session: toChatSessionResponseDto(session),
      });
      const userMessage = this.chatStore.createMessage({
        sessionId: session.id,
        role: "user",
        content: question,
        metadata: {
          skillId: body.skillId ?? null,
          skillIds: body.skillIds ?? null,
          scope: body.scope ?? null,
          noteIds: body.noteIds ?? null,
          deepThink: body.deepThink ?? false,
          topicId: body.topicId ?? null,
        },
      });
      this.writeSseEvent(response, "message", {
        message: toChatMessageResponseDto(userMessage),
      });

      const memoryExtraction = this.memoryService.startRealtimeExtraction({
        queryId: userMessage.id,
        sessionId: session.id,
        query: question,
        history,
        onProgress: (event: RealtimeMemoryProgressEvent) => {
          if (!response.writableEnded) {
            this.writeSseEvent(response, "memory_progress", event);
          }
          if (event.stage === "retrieved") {
            memoryExtractionMetadata = {
              status: "extracting",
              fetchedProfile: event.profile,
            };
          } else if (event.stage === "extracting") {
            memoryExtractionMetadata = {
              ...memoryExtractionMetadata,
              status: "extracting",
            };
          } else if (event.stage === "extracted") {
            memoryExtractionMetadata = {
              ...memoryExtractionMetadata,
              status: event.recognized ? "updating" : "not_recognized",
            };
          } else if (event.stage === "updating") {
            memoryExtractionMetadata = {
              ...memoryExtractionMetadata,
              status: "updating",
            };
          } else if (event.stage === "updated") {
            memoryExtractionMetadata = {
              ...memoryExtractionMetadata,
              status: "updated",
              updatedProfile: event.profile,
              changes: event.changes,
            };
          } else if (event.stage === "failed") {
            memoryExtractionMetadata = {
              ...memoryExtractionMetadata,
              status: "failed",
            };
          }
        },
      });
      const memoryPersistencePromise = memoryExtraction.persistence;
      void memoryPersistencePromise.then((memoryResult) => {
        if (memoryResult.changed && !response.writableEnded) {
          this.writeSseEvent(response, "memory", {
            changes: memoryResult.changes,
            profileVersion: memoryResult.version,
          });
        }
        if (memoryResult.changed) {
          this.logger.log(JSON.stringify({
            event: "user_profile_updated",
            sessionId: session.id,
            queryId: userMessage.id,
            profileVersion: memoryResult.version,
            changesCount: memoryResult.changes.length,
          }));
        }
      }).catch((error) => {
        this.logger.warn(JSON.stringify({
          event: "memory_persistence_failed",
          sessionId: session.id,
          queryId: userMessage.id,
          message: error instanceof Error ? error.message : String(error),
        }));
      });
      const userProfilePromise = memoryExtraction.userProfile.then((userProfile) => {
        const profileSnapshot = this.memoryService.getProfile();
        this.logger.log(JSON.stringify({
          event: "user_profile_context_snapshot",
          sessionId: session.id,
          profileEnabled: profileSnapshot.enabled,
          profileVersion: profileSnapshot.version,
          profileItemCount: profileSnapshot.items.length,
          injected: Boolean(userProfile),
        }));
        return userProfile;
      });

      const topic = body.topicId ? this.researchTopicService.get(body.topicId) : null;
      const availableTopics = topic ? [] : this.researchTopicService.list();
      const availableTopicById = new Map(availableTopics.map((item) => [item.id, item]));
      const topicSuggestionsParser = topic ? null : new TopicSuggestionsStreamParser();
      const applyTopicSuggestionResult = (
        result: TopicSuggestionParseResult,
        sourceEvent?: Extract<LlmStreamEvent, { type: "delta" }>,
      ) => {
        if (result.visibleText) {
          assistantText += result.visibleText;
          this.writeSseEvent(response, "delta", sourceEvent
            ? { ...sourceEvent, delta: result.visibleText }
            : { type: "delta", delta: result.visibleText, index: 0, contentType: "text" });
        }
        if (!result.topicIds) return;

        topicSuggestions = result.topicIds.flatMap((topicId) => {
          const item = availableTopicById.get(topicId);
          return item ? [{ topicId: item.id, name: item.name, tags: item.tags }] : [];
        }).slice(0, 3);
        if (topicSuggestions.length > 0) {
          this.writeSseEvent(response, "topic_suggestions", { topics: topicSuggestions });
        }
      };
      const topicScope = topic && (body.scope || body.noteIds?.length)
        ? {
            ...body.scope,
            noteIds: body.noteIds?.length ? body.noteIds : body.scope?.noteIds,
            tags: Array.isArray(body.scope?.tags)
              ? body.scope.tags.filter((tag) => topic.tags.includes(tag))
              : undefined,
          }
        : undefined;
      const generator = topic
        ? this.topicResearchService.answer({
            question,
            topic,
            topicNoteIds: this.researchTopicService.listMatchingNotes(topic.id).map((note) => note.id),
            history,
            userProfile: userProfilePromise,
            sessionId: session.id,
            skillId: body.skillId,
            skillIds: body.skillIds,
            topicRoleSelectionMode: body.topicRoleSelectionMode,
            roleIds: body.roleIds,
            scope: topicScope,
            deepThink: body.deepThink,
          })
        : this.ragService.answer({
            question,
            skillId: body.skillId,
            scope: body.scope,
            noteIds: body.noteIds,
            history,
            deepThink: body.deepThink,
            userProfile: userProfilePromise,
            sessionId: session.id,
            availableTopics,
          });

      while (true) {
        const next = await generator.next();
        if (next.done) {
          if (Array.isArray(next.value)) {
            citations = next.value;
          } else {
            topicAnswerResult = next.value;
            citations = topicAnswerResult.citations;
            contextNoteCount = topicAnswerResult.contextNoteCount;
            chatArchiveTopicCount = topicAnswerResult.chatArchiveTopicCount;
            chatArchiveTriggered = topicAnswerResult.chatArchiveTopicCount > 0;
            chatArchiveReferences = topicAnswerResult.chatArchiveReferences;
            assistantText = topicAnswerResult.answer;
          }
          break;
        }
        const event = next.value as RagStreamEvent | TopicResearchStreamEvent;
        if (event.type === "delta") {
          if (event.index === -1) continue;
          if (event.contentType === "thinking") {
            thinkingStartedAt ??= Date.now();
            thinkingContent += event.delta;
          } else {
            if (thinkingStartedAt && thinkingDurationMs === undefined) {
              thinkingDurationMs = Date.now() - thinkingStartedAt;
            }
            if (topicSuggestionsParser) {
              applyTopicSuggestionResult(topicSuggestionsParser.push(event.delta), event);
              continue;
            }
            assistantText += event.delta;
          }
          this.writeSseEvent(response, "delta", event);
        } else if (event.type === "retrieval") {
          contextNoteCount = event.contextNoteCount;
          this.writeSseEvent(response, "retrieval", {
            citations: event.citations,
            contextNoteCount: event.contextNoteCount,
          });
        } else if (event.type === "progress") {
          if (event.stage === "chat_archive_searching") {
            chatArchiveTriggered = true;
          }
          if (event.stage === "chat_archive_done") {
            chatArchiveTriggered = true;
            chatArchiveTopicCount = event.chatArchiveTopicCount ?? 0;
            chatArchiveReferences = event.chatArchiveReferences ?? [];
          }
          this.writeSseEvent(response, "progress", {
            stage: event.stage,
            chatArchiveTopicCount: event.chatArchiveTopicCount,
            chatArchiveReferences: event.chatArchiveReferences,
          });
        } else if (event.type === "role_plan") {
          this.writeSseEvent(response, "role_plan", {
            mode: event.mode,
            selectedRoles: event.selectedRoles,
            selectedFinancialSkills: event.selectedFinancialSkills,
          });
        } else if (event.type === "role_start" || event.type === "role_reset") {
          this.writeSseEvent(response, event.type, { roleId: event.roleId });
        } else if (event.type === "role_thinking_delta") {
          this.writeSseEvent(response, "role_thinking_delta", { roleId: event.roleId, content: event.content });
        } else if (event.type === "role_delta") {
          this.writeSseEvent(response, "role_delta", { roleId: event.roleId, content: event.content });
        } else if (event.type === "role_done") {
          this.writeSseEvent(response, "role_done", { roleId: event.roleId, outputTokens: event.outputTokens });
        } else if (event.type === "role_error") {
          this.writeSseEvent(response, "role_error", { roleId: event.roleId, error: event.error });
        } else if (event.type === "synthesis_start") {
          this.writeSseEvent(response, event.type, { roleDurationMs: event.roleDurationMs });
        } else if (event.type === "synthesis_done") {
          this.writeSseEvent(response, event.type, {});
        } else if (event.type === "synthesis_delta") {
          assistantText += event.content;
          this.writeSseEvent(response, "synthesis_delta", { content: event.content });
        } else if (event.type === "error") {
          throw new Error(event.error);
        } else if (event.type === "usage" || event.type === "done") {
          // AI 层内部事件，不对外透传；业务完成事件由后续统一发送
        }
      }

      if (topicSuggestionsParser) {
        applyTopicSuggestionResult(topicSuggestionsParser.finish());
        if (topicSuggestionsParser.hasControlBlock) assistantText = assistantText.trimEnd();
      }

      if (thinkingStartedAt && thinkingDurationMs === undefined) {
        thinkingDurationMs = Date.now() - thinkingStartedAt;
      }

      const answerDurationMs = Date.now() - startedAt;
      const assistantMessage = this.chatStore.createMessage({
        sessionId: session.id,
        role: "assistant",
        content: assistantText,
        metadata: {
          citations,
          contextNoteCount,
          chatArchiveTriggered,
          chatArchiveTopicCount,
          chatArchiveReferences,
          skillId: body.skillId ?? null,
          skillIds: body.skillIds ?? null,
          topicRoleSelectionMode: body.topicRoleSelectionMode ?? null,
          roleIds: body.roleIds ?? null,
          durationMs: answerDurationMs,
          deepThink: body.deepThink ?? false,
          thinkingContent: thinkingContent || undefined,
          thinkingDurationMs,
          memoryExtraction: memoryExtractionMetadata ?? undefined,
          topicId: body.topicId ?? undefined,
          topicSuggestions: topicSuggestions.length > 0 ? topicSuggestions : undefined,
          topicAnalysis: topicAnswerResult ? {
            mode: topicAnswerResult.mode,
            roles: topicAnswerResult.roles,
            roleDurationMs: topicAnswerResult.roleDurationMs,
            selectedSkillIds: topicAnswerResult.selectedSkillIds,
          } : undefined,
        },
      });
      if (this.chatStore.getSession(session.id)?.ended_at) {
        void this.chatArchiveService.scheduleSessionIndex(session.id).catch((error) => {
          this.logger.warn(JSON.stringify({
            event: "chat_session_topic_index_dispatch_failed",
            sessionId: session.id,
            message: error instanceof Error ? error.message : String(error),
          }));
        });
        this.scheduleMemorySummarization(session.id, "message_completed_for_ended_session");
      }
      this.writeSseEvent(response, "citations", { citations });
      this.writeSseEvent(response, "done", {
        message: toChatMessageResponseDto(assistantMessage),
        durationMs: Date.now() - startedAt,
      });
      this.logger.log(
        JSON.stringify({
          event: "chat_stream_completed",
          sessionId: session.id,
          question,
          answerLength: assistantText.length,
          citationCount: citations.length,
          topicSuggestionCount: topicSuggestions.length,
          durationMs: Date.now() - startedAt,
        }),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        JSON.stringify({
          event: "chat_stream_failed",
          sessionId: activeSessionId,
          question,
          skillId: body.skillId ?? null,
          skillIds: body.skillIds ?? null,
          topicRoleSelectionMode: body.topicRoleSelectionMode ?? null,
          roleIds: body.roleIds ?? null,
          noteIdsCount:
            body.noteIds?.length ?? body.scope?.noteIds?.length ?? 0,
          deepThink: body.deepThink ?? false,
          message,
          stack: error instanceof Error ? error.stack : null,
          durationMs: Date.now() - startedAt,
        }),
      );
      this.writeSseEvent(response, "error", {
        type: "error",
        error: message,
      } satisfies LlmStreamEvent);
    } finally {
      response.end();
    }
  }

  private scheduleEndedSessionIndexes(
    endedSessions: ChatSessionRecord[],
    currentSessionId: string,
    reason: string,
  ): void {
    for (const endedSession of endedSessions) {
      void this.chatArchiveService.scheduleSessionIndex(endedSession.id).catch((error) => {
        this.logger.warn(JSON.stringify({
          event: "chat_session_topic_index_dispatch_failed",
          sessionId: endedSession.id,
          currentSessionId,
          reason,
          message: error instanceof Error ? error.message : String(error),
        }));
      });
    }
    if (endedSessions.length === 0) return;

    this.scheduleMemorySummarization(endedSessions.at(-1)!.id, reason);

    this.logger.log(JSON.stringify({
      event: "chat_sessions_ended_on_switch",
      currentSessionId,
      endedSessionIds: endedSessions.map((item) => item.id),
      reason,
    }));
  }

  private scheduleMemorySummarization(sessionId: string, reason: string): void {
    void this.memoryService.maybeSummarize().catch((error) => {
      this.logger.warn(JSON.stringify({
        event: "memory_summarization_dispatch_failed",
        sessionId,
        reason,
        message: error instanceof Error ? error.message : String(error),
      }));
    });
  }

  private writeSseEvent(
    response: Response,
    event: string,
    data: unknown,
  ): void {
    response.write(`event: ${event}\n`);
    response.write(`data: ${JSON.stringify(data)}\n\n`);
  }

  private summarizeScope(scope: ChatMessageStreamDto["scope"]): unknown {
    if (!scope) return null;
    return {
      noteIdsCount: scope.noteIds?.length ?? 0,
      title: scope.title ?? null,
      tags: scope.tags ?? null,
      sourceTypesCount: scope.sourceTypes?.length ?? 0,
      updatedAtStart: scope.updatedAtStart ?? null,
      updatedAtEnd: scope.updatedAtEnd ?? null,
    };
  }
}
