import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  LlmGatewayService,
  LlmMessage,
  LlmMessageContent,
  LlmStreamEvent,
} from "../ai/llm-gateway.service";
import { EmbeddingService } from "../ai/embedding.service";
import { RerankerService } from "../ai/reranker.service";
import { AppConfigService } from "../config/app-config.service";
import { TokenizationService } from "./tokenization.service";
import { formatBeijingDateTime, parseBeijingDateTime, parseDateInput } from "../common/time";
import { stripAssistantReferenceLabels } from "../common/assistant-references";
import { loadPrompt } from "../common/prompt-registry";
import { buildPromptXml } from "../common/prompt-xml";
import { ChatMessageRecord } from "../store/chat.store";
import { NoteRecord, NoteStore } from "../store/note.store";
import {
  IndexedChunkSearchResult,
  NoteChunkRecord,
  NoteIndexStore,
} from "../store/note-index.store";
import { SkillService } from "./skill.service";
import { ChatCitationDto, ChatScopeDto } from "../api/dto/chat.dto";
import { buildSummary, safeParseTags } from "../api/dto/note.dto";
import { NoteMutationCoordinatorService } from "./note-mutation-coordinator.service";
import { MemoryService } from "./memory.service";
import { ChatArchiveReference, ChatArchiveService } from "./chat-archive.service";
import {
  NoteEventRecallItem,
  NoteVersionOperation,
  NoteVersionStore,
} from "../store/note-version.store";

interface QueryPlan {
  knowledge_base: {
    use: boolean;
    structured_filters: {
      title: string;
      updated_at_start: string;
      updated_at_end: string;
      tags: string[];
      event_types: NoteVersionOperation[];
      event_time_start: string;
      event_time_end: string;
    };
    retrieval_query: string;
  };
  chat_archive: {
    use: boolean;
    created_at_start: string;
    created_at_end: string;
    retrieval_query: string;
  };
  usedFallback?: boolean;
}

interface BeijingTimeRange {
  start: string;
  end: string;
}

interface DeterministicTimeRange extends BeijingTimeRange {
  expression: string;
}

const MAX_RELATIVE_DAYS = 3_650;
const CHINESE_DIGITS: Record<string, number> = {
  "零": 0,
  "〇": 0,
  "一": 1,
  "二": 2,
  "两": 2,
  "三": 3,
  "四": 4,
  "五": 5,
  "六": 6,
  "七": 7,
  "八": 8,
  "九": 9,
};
const CHINESE_UNITS: Record<string, number> = {
  "十": 10,
  "百": 100,
  "千": 1_000,
};

function parsePositiveInteger(input: string): number | null {
  const normalized = input
    .replace(/[０-９]/g, (character) => String(character.charCodeAt(0) - 0xfee0))
    .trim();
  if (/^\d+$/.test(normalized)) {
    const value = Number(normalized);
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }

  let total = 0;
  let currentDigit: number | null = null;
  for (const character of normalized) {
    if (character in CHINESE_DIGITS) {
      currentDigit = CHINESE_DIGITS[character];
      continue;
    }
    const unit = CHINESE_UNITS[character];
    if (!unit) return null;
    total += (currentDigit ?? 1) * unit;
    currentDigit = null;
  }
  const value = total + (currentDigit ?? 0);
  return value > 0 ? value : null;
}

function buildRecentRollingDaysRange(now: Date, days: number): BeijingTimeRange | null {
  if (!Number.isSafeInteger(days) || days < 1 || days > MAX_RELATIVE_DAYS) return null;
  const start = new Date(now.getTime() - days * 24 * 60 * 60 * 1_000);

  return {
    start: formatBeijingDateTime(start),
    end: formatBeijingDateTime(now),
  };
}

function extractDeterministicTimeRange(question: string, now: Date): DeterministicTimeRange | null {
  const pattern = /(?:最近|近|过去)\s*([0-9０-９零〇一二两三四五六七八九十百千]+)\s*(?:个)?\s*(?:自然)?\s*(天|日|周|星期)/g;
  const matches = Array.from(question.matchAll(pattern));
  if (matches.length !== 1) return null;

  const value = parsePositiveInteger(matches[0][1]);
  if (!value) return null;
  const days = matches[0][2] === "周" || matches[0][2] === "星期" ? value * 7 : value;
  const range = buildRecentRollingDaysRange(now, days);
  if (!range) return null;

  return {
    expression: matches[0][0],
    ...range,
  };
}

interface RagRequest {
  question: string;
  skillId?: string;
  scope?: ChatScopeDto;
  noteIds?: string[];
  history: ChatMessageRecord[];
  deepThink?: boolean;
  userProfile?: string | Promise<string>;
  sessionId?: string;
  searchWithinScope?: boolean;
  availableTopics?: AvailableTopic[];
}

export interface AvailableTopic {
  id: string;
  name: string;
  tags: string[];
}

interface RagContext {
  system: LlmMessageContent[];
  messages: LlmMessage[];
  citations: ChatCitationDto[];
  contextNoteCount: number;
  skillId?: string;
  shared: {
    userProfile: string;
    knowledge: string;
    chatArchive: string;
    chatArchiveTopicCount: number;
    chatArchiveReferences: ChatArchiveReference[];
  };
}

export interface TopicRagRequest {
  question: string;
  topicNoteIds: string[];
  scope?: ChatScopeDto;
  history: ChatMessageRecord[];
  userProfile?: string | Promise<string>;
  sessionId?: string;
}

export interface TopicRagContext {
  citations: ChatCitationDto[];
  contextNoteCount: number;
  userProfile: string;
  knowledge: string;
  chatArchive: string;
  chatArchiveTopicCount: number;
  chatArchiveReferences: ChatArchiveReference[];
}

export interface RagStreamRetrieval {
  type: "retrieval";
  citations: ChatCitationDto[];
  contextNoteCount: number;
}

export interface RagStreamProgress {
  type: "progress";
  stage: "planning" | "searching" | "chat_archive_searching" | "chat_archive_done" | "reading";
  chatArchiveTopicCount?: number;
  chatArchiveReferences?: ChatArchiveReference[];
}

export type RagStreamEvent = LlmStreamEvent | RagStreamRetrieval | RagStreamProgress;

interface RetrievedChunks {
  chunks: NoteChunkRecord[];
  hadRerankedResults: boolean;
}

const KNOWLEDGE_INTENT_PATTERN = /笔记|(?:我的|我保存|我导入|个人)(?:记录|研报|资料)|(?:记录|研报|资料)(?:里|中|内容)/;
const ARCHIVE_INTENT_PATTERN = /(?:聊过|讨论过|我问过|问过你|你说过|之前聊|以前聊|历史对话|过去的对话|上次那个|上回那个)/;

@Injectable()
export class RagService {
  private readonly logger = new Logger(RagService.name);

  constructor(
    @Inject(NoteStore)
    private readonly noteStore: NoteStore,
    @Inject(NoteIndexStore)
    private readonly noteIndexStore: NoteIndexStore,
    @Inject(EmbeddingService)
    private readonly embeddingService: EmbeddingService,
    @Inject(RerankerService)
    private readonly rerankerService: RerankerService,
    @Inject(LlmGatewayService)
    private readonly llmGateway: LlmGatewayService,
    @Inject(SkillService)
    private readonly skillService: SkillService,
    @Inject(AppConfigService)
    private readonly config: AppConfigService,
    @Inject(TokenizationService)
    private readonly tokenizationService: TokenizationService,
    @Inject(NoteMutationCoordinatorService)
    private readonly mutationCoordinator: NoteMutationCoordinatorService,
    @Inject(MemoryService)
    private readonly memoryService: MemoryService,
    @Inject(ChatArchiveService)
    private readonly chatArchiveService: ChatArchiveService,
    @Inject(NoteVersionStore)
    private readonly noteVersionStore: NoteVersionStore,
  ) {}

  async *answer(
    request: RagRequest,
  ): AsyncGenerator<RagStreamEvent, ChatCitationDto[], unknown> {
    const startedAt = Date.now();
    this.logger.log(JSON.stringify({
      event: "rag_answer_started",
      questionLength: request.question.length,
      questionSummary: this.summarize(request.question),
      skillId: request.skillId ?? null,
      directNoteIdsCount: request.noteIds?.length ?? request.scope?.noteIds?.length ?? 0,
      historyCount: request.history.length,
      deepThink: request.deepThink ?? false,
    }));

    try {
      const releaseDatasetRead = await this.mutationCoordinator.acquireRead();
      let context: RagContext | undefined;
      try {
        const contextGenerator = this.buildContext(request);
        while (true) {
          const next = await contextGenerator.next();
          if (next.done) {
            context = next.value;
            break;
          }
          yield next.value;
        }
      } finally {
        releaseDatasetRead();
      }
      if (!context) {
        throw new Error("RAG 上下文构建失败");
      }
      this.logger.log(JSON.stringify({
        event: "rag_answer_context_ready",
        messageCount: context.messages.length,
        inputTextLength: this.totalMessageLength(context.messages),
        citationCount: context.citations.length,
        durationMs: Date.now() - startedAt,
      }));
      yield {
        type: "retrieval",
        citations: context.citations,
        contextNoteCount: context.contextNoteCount,
      };
      yield { type: "delta", delta: "", index: -1, contentType: "text" };
      const llmStartedAt = Date.now();
      let llmFirstTokenLatencyMs: number | null = null;
      for await (const event of this.llmGateway.stream({
        purpose: "rag-answer",
        system: context.system,
        messages: context.messages,
        maxTokens: request.deepThink ? 64_000 : 8_000,
        temperature: 0.7,
        stream: true,
        deepThink: request.deepThink ?? false,
      })) {
        if (
          llmFirstTokenLatencyMs === null &&
          event.type === "delta" &&
          event.index !== -1 &&
          event.contentType === "text" &&
          event.delta.length > 0
        ) {
          llmFirstTokenLatencyMs = Date.now() - llmStartedAt;
        }
        yield event;
      }
      this.logger.log(JSON.stringify({
        event: "rag_answer_completed",
        citationCount: context.citations.length,
        llmFirstTokenLatencyMs,
        durationMs: Date.now() - startedAt,
      }));
      return context.citations;
    } catch (error) {
      this.logger.error(JSON.stringify({
        event: "rag_answer_failed",
        questionLength: request.question.length,
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : null,
        durationMs: Date.now() - startedAt,
      }));
      throw error;
    }
  }

  async *prepareTopicContext(
    request: TopicRagRequest,
  ): AsyncGenerator<RagStreamProgress | RagStreamRetrieval, TopicRagContext, unknown> {
    const releaseDatasetRead = await this.mutationCoordinator.acquireRead();
    let context: RagContext | undefined;
    try {
      const requestedNoteIds = request.scope?.noteIds?.filter(Boolean);
      const requestedNoteIdSet = requestedNoteIds?.length ? new Set(requestedNoteIds) : null;
      const boundedTopicNoteIds = request.topicNoteIds.filter((noteId) => (
        !requestedNoteIdSet || requestedNoteIdSet.has(noteId)
      ));
      const hasExplicitEmptyTags = Array.isArray(request.scope?.tags) && request.scope.tags.length === 0;
      const contextGenerator = this.buildContext({
        question: request.question,
        scope: {
          ...request.scope,
          noteIds: !hasExplicitEmptyTags && boundedTopicNoteIds.length > 0
            ? boundedTopicNoteIds
            : ['__empty_topic_scope__'],
        },
        history: request.history,
        userProfile: request.userProfile,
        sessionId: request.sessionId,
        searchWithinScope: true,
      });
      while (true) {
        const next = await contextGenerator.next();
        if (next.done) {
          context = next.value;
          break;
        }
        yield next.value;
      }
    } finally {
      releaseDatasetRead();
    }
    if (!context) throw new Error('专题问答上下文构建失败');
    yield {
      type: 'retrieval',
      citations: context.citations,
      contextNoteCount: context.contextNoteCount,
    };
    return {
      citations: context.citations,
      contextNoteCount: context.contextNoteCount,
      ...context.shared,
    };
  }

  private async *buildContext(request: RagRequest): AsyncGenerator<RagStreamProgress, RagContext, unknown> {
    const skill = request.skillId
      ? this.skillService.getById(request.skillId)
      : undefined;
    const effectiveScope = this.normalizeScope(request.scope, request.noteIds);
    const directNoteIds = effectiveScope?.noteIds;
    const hasDirectNoteIds = Boolean(directNoteIds?.length);

    yield { type: "progress", stage: "planning" };
    const plan = await this.planQuery(
      request.question,
      effectiveScope ? "frontend_scope" : "no_frontend_scope",
    );
    const chatArchivePromise = this.chatArchiveService.recall(
      plan.chat_archive,
      request.sessionId,
    );
    if (plan.chat_archive.use) {
      yield { type: "progress", stage: "chat_archive_searching" };
    }

    if (hasDirectNoteIds && !request.searchWithinScope) {
      yield { type: "progress", stage: "reading" };
      const directNotes = this.loadDirectNotes(directNoteIds!);
      const knowledge = this.formatWholeNotes(directNotes);
      const directChunks = this.loadChunksForNotes(directNotes);
      const finalCitations = directChunks.length
        ? this.citationsFromChunks(directChunks, directNotes)
        : this.citationsFromNotes(directNotes);
      this.logger.log(JSON.stringify({
        event: "rag_context_built",
        directNoteCount: directNotes.length,
        requestedNoteCount: directNoteIds!.length,
        knowledgeLength: knowledge.length,
        citationCount: finalCitations.length,
        usedChunks: directChunks.length > 0,
        usedDirectNotes: true,
        skillId: skill?.id ?? null,
      }));

      const chatArchiveRecall = await chatArchivePromise;
      if (chatArchiveRecall.triggered) {
        yield {
          type: "progress",
          stage: "chat_archive_done",
          chatArchiveTopicCount: chatArchiveRecall.topics.length,
          chatArchiveReferences: chatArchiveRecall.references,
        };
      }
      const userProfile = await this.resolveUserProfile(request.userProfile);
      const qaRequest = this.buildQaRequest(
        request.question,
        request.history,
        userProfile,
        chatArchiveRecall.content,
        skill?.prompt ?? "",
        knowledge,
        request.availableTopics,
      );
      return {
        ...qaRequest,
        citations: finalCitations,
        contextNoteCount: directNotes.length,
        skillId: skill?.id,
        shared: {
          userProfile,
          knowledge,
          chatArchive: chatArchiveRecall.content,
          chatArchiveTopicCount: chatArchiveRecall.topics.length,
          chatArchiveReferences: chatArchiveRecall.references,
        },
      };
    }

    yield { type: "progress", stage: "searching" };
    const knowledgePlan = this.mergeScopeWithPlan(effectiveScope, plan.knowledge_base);
    const noteEvents = knowledgePlan.use
      ? this.loadNoteEvents(knowledgePlan, effectiveScope?.noteIds)
      : [];
    const eventNoteIds = knowledgePlan.structured_filters.event_types.length > 0
      ? Array.from(new Set(noteEvents.map((event) => event.noteId)))
      : undefined;
    const shouldQueryNotes = knowledgePlan.use && (
      knowledgePlan.structured_filters.event_types.length === 0
      || knowledgePlan.retrieval_query.trim().length > 0
    );
    const candidateNotes = shouldQueryNotes
      ? this.filterCandidateNotes(knowledgePlan, effectiveScope, eventNoteIds)
      : [];
    const retrievalQuery = (plan.usedFallback && knowledgePlan.use
      ? request.question
      : knowledgePlan.retrieval_query
    ).trim();

    this.logger.log(JSON.stringify({
      event: "rag_candidate_notes_filtered",
      candidateNoteCount: candidateNotes.length,
      retrievalQueryLength: retrievalQuery.length,
      retrievalQuerySummary: this.summarize(retrievalQuery),
      usedFallback: plan.usedFallback ?? false,
      hasRetrievalQuery: retrievalQuery.length > 0,
      directNoteIdsCount: 0,
      knowledgeBaseUse: knowledgePlan.use,
      noteEventCount: noteEvents.length,
      filters: {
        hasTitle: Boolean(knowledgePlan.structured_filters.title),
        hasUpdatedAtStart: Boolean(knowledgePlan.structured_filters.updated_at_start),
        hasUpdatedAtEnd: Boolean(knowledgePlan.structured_filters.updated_at_end),
        tagsCount: knowledgePlan.structured_filters.tags.length,
        eventTypesCount: knowledgePlan.structured_filters.event_types.length,
        sourceTypesCount: effectiveScope?.sourceTypes?.length ?? 0,
      },
    }));

    const candidateIds = candidateNotes.map((note) => note.id);
    const retrieved = knowledgePlan.use && retrievalQuery.length
      ? await this.retrieveChunks(retrievalQuery, candidateIds)
      : { chunks: [], hadRerankedResults: false };
    const chunks = retrieved.chunks;
    const citations = this.citationsFromChunks(chunks, candidateNotes);
    const fallbackNotes = candidateNotes;
    const hasFilter = knowledgePlan.structured_filters.title
      || knowledgePlan.structured_filters.updated_at_start
      || knowledgePlan.structured_filters.updated_at_end
      || knowledgePlan.structured_filters.tags.length > 0
      || effectiveScope?.noteIds?.length
      || effectiveScope?.sourceTypes?.length;
    const injectNotes = knowledgePlan.use && (
      chunks.length > 0
      || (hasFilter && !retrieved.hadRerankedResults)
    );
    const knowledge = chunks.length
      ? this.formatChunkNotes(chunks, candidateNotes)
      : injectNotes
        ? this.formatWholeNotes(fallbackNotes)
        : "无";

    const finalCitations = chunks.length
      ? citations
      : injectNotes
        ? this.citationsFromNotes(fallbackNotes)
        : [];
    const contextNoteCount = chunks.length
      ? this.countUniqueNotes(chunks)
      : injectNotes
        ? fallbackNotes.length
        : 0;
    yield { type: "progress", stage: "reading" };
    const chatArchiveRecall = await chatArchivePromise;
    if (chatArchiveRecall.triggered) {
      yield {
        type: "progress",
        stage: "chat_archive_done",
        chatArchiveTopicCount: chatArchiveRecall.topics.length,
        chatArchiveReferences: chatArchiveRecall.references,
      };
    }
    this.logger.log(JSON.stringify({
      event: "rag_context_built",
      chunkCount: chunks.length,
      candidateNoteCount: candidateNotes.length,
      knowledgeLength: knowledge.length,
      citationCount: finalCitations.length,
      usedChunks: chunks.length > 0,
      usedFallbackWholeNotes: !chunks.length && fallbackNotes.length > 0,
      skillId: skill?.id ?? null,
    }));

    const userProfile = await this.resolveUserProfile(request.userProfile);
    const qaRequest = this.buildQaRequest(
      request.question,
      request.history,
      userProfile,
      chatArchiveRecall.content,
      skill?.prompt ?? "",
      knowledge,
      request.availableTopics,
    );
    return {
      ...qaRequest,
      citations: finalCitations,
      contextNoteCount,
      skillId: skill?.id,
      shared: {
        userProfile,
        knowledge,
        chatArchive: chatArchiveRecall.content,
        chatArchiveTopicCount: chatArchiveRecall.topics.length,
        chatArchiveReferences: chatArchiveRecall.references,
      },
    };
  }

  private async planQuery(
    question: string,
    scopeSource: "frontend_scope" | "no_frontend_scope",
  ): Promise<QueryPlan> {
    const startedAt = Date.now();
    const now = new Date();
    const beijingNowStr = formatBeijingDateTime(now);
    const recentOneDay = buildRecentRollingDaysRange(now, 1)!;
    const recentThreeDays = buildRecentRollingDaysRange(now, 3)!;
    const recentSevenDays = buildRecentRollingDaysRange(now, 7)!;
    const systemPrompt = loadPrompt("query-planning");
    const userContent: LlmMessageContent[] = [
      {
        type: "text",
        text: buildPromptXml("current_datetime", beijingNowStr, {
          attributes: { timezone: "Asia/Shanghai" },
        }),
      },
      {
        type: "text",
        text: buildPromptXml("scope_source", scopeSource),
      },
      {
        type: "text",
        text: buildPromptXml("recent_time_ranges", [
          `  <one_day start="${recentOneDay.start}" end="${recentOneDay.end}" />`,
          `  <three_days start="${recentThreeDays.start}" end="${recentThreeDays.end}" />`,
          `  <seven_days start="${recentSevenDays.start}" end="${recentSevenDays.end}" />`,
        ].join("\n")),
      },
      {
        type: "text",
        text: buildPromptXml("user_query", question),
      },
    ];
    this.logger.log(JSON.stringify({
      event: "rag_query_planning_started",
      questionLength: question.length,
      questionSummary: this.summarize(question),
      promptLength: systemPrompt.length + userContent.reduce((sum, block) => sum + block.text.length, 0),
    }));
    try {
      const rawText = await this.llmGateway.complete({
        system: [{ type: "text", text: systemPrompt }],
        messages: [{ role: "user", content: userContent }],
        maxTokens: 1_000,
        temperature: 0.1,
      }, {
        config: this.config.getQueryPlanningLlmConfig(),
        purpose: "query-planning",
      });
      const text = this.stripJsonCodeFence(rawText);
      const parsedPlan = this.parseQueryPlan(text, question);
      const plan = this.applyDeterministicTimeRange(question, now, parsedPlan);
      this.logger.log(JSON.stringify({
        event: "rag_query_planning_completed",
        outputLength: text.length,
        output: text,
        scopeSource,
        knowledgeBaseUse: plan.knowledge_base.use,
        chatArchiveUse: plan.chat_archive.use,
        knowledgeRetrievalQueryLength: plan.knowledge_base.retrieval_query.length,
        chatArchiveRetrievalQueryLength: plan.chat_archive.retrieval_query.length,
        durationMs: Date.now() - startedAt,
      }));
      return plan;
    } catch (error) {
      this.logger.warn(JSON.stringify({
        event: "rag_query_planning_failed",
        questionLength: question.length,
        message: error instanceof Error ? error.message : String(error),
        durationMs: Date.now() - startedAt,
      }));
      return this.applyDeterministicTimeRange(
        question,
        now,
        scopeSource === "frontend_scope"
          ? this.emptyPlan(question, true)
          : this.emptyPlan(question),
      );
    }
  }

  private applyDeterministicTimeRange(question: string, now: Date, plan: QueryPlan): QueryPlan {
    const range = extractDeterministicTimeRange(question, now);
    if (!range) return plan;

    const knowledgeFilters = plan.knowledge_base.structured_filters;
    const useEventTime = knowledgeFilters.event_types.length > 0;
    const nextPlan: QueryPlan = {
      ...plan,
      knowledge_base: {
        ...plan.knowledge_base,
        structured_filters: {
          ...knowledgeFilters,
          ...(plan.knowledge_base.use && useEventTime ? {
            event_time_start: range.start,
            event_time_end: range.end,
          } : {}),
          ...(plan.knowledge_base.use && !useEventTime ? {
            updated_at_start: range.start,
            updated_at_end: range.end,
          } : {}),
        },
      },
      chat_archive: plan.chat_archive.use ? {
        ...plan.chat_archive,
        created_at_start: range.start,
        created_at_end: range.end,
      } : plan.chat_archive,
    };
    this.logger.log(JSON.stringify({
      event: "rag_query_plan_time_normalized",
      expression: range.expression,
      start: range.start,
      end: range.end,
      knowledgeBaseUse: plan.knowledge_base.use,
      chatArchiveUse: plan.chat_archive.use,
    }));
    return nextPlan;
  }

  private parseQueryPlan(text: string, fallbackQuery: string): QueryPlan {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return this.emptyPlan(fallbackQuery);
    try {
      const parsed = JSON.parse(match[0]) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object") return this.emptyPlan(fallbackQuery);

      if ("structured_filters" in parsed || "retrieval_query" in parsed) {
        const legacyFilters = this.asRecord(parsed.structured_filters);
        return {
          knowledge_base: {
            use: true,
            structured_filters: {
              title: this.asString(legacyFilters.title) || this.asString(legacyFilters.similar_title),
              updated_at_start: this.sanitizeDateTime(
                this.asString(legacyFilters.created_at_start) || this.asString(legacyFilters.updated_at_start),
              ),
              updated_at_end: this.sanitizeDateTime(
                this.asString(legacyFilters.created_at_end) || this.asString(legacyFilters.updated_at_end),
              ),
              tags: this.asStringArray(legacyFilters.tags),
              event_types: [],
              event_time_start: "",
              event_time_end: "",
            },
            retrieval_query: this.asString(parsed.retrieval_query),
          },
          chat_archive: this.emptyChatArchivePlan(),
          usedFallback: false,
        };
      }

      const knowledgeBase = this.asRecord(parsed.knowledge_base);
      const knowledgeFilters = this.asRecord(knowledgeBase.structured_filters);
      const chatArchive = this.asRecord(parsed.chat_archive);
      if (!("knowledge_base" in parsed) || !("chat_archive" in parsed)) {
        return this.emptyPlan(fallbackQuery);
      }
      return {
        knowledge_base: {
          use: knowledgeBase.use === true,
          structured_filters: {
            title: this.asString(knowledgeFilters.title),
            updated_at_start: this.sanitizeDateTime(this.asString(knowledgeFilters.updated_at_start)),
            updated_at_end: this.sanitizeDateTime(this.asString(knowledgeFilters.updated_at_end)),
            tags: this.asStringArray(knowledgeFilters.tags),
            event_types: this.asEventTypes(knowledgeFilters.event_types),
            event_time_start: this.sanitizeDateTime(this.asString(knowledgeFilters.event_time_start)),
            event_time_end: this.sanitizeDateTime(this.asString(knowledgeFilters.event_time_end)),
          },
          retrieval_query: this.asString(knowledgeBase.retrieval_query),
        },
        chat_archive: {
          use: chatArchive.use === true,
          created_at_start: this.sanitizeDateTime(this.asString(chatArchive.created_at_start)),
          created_at_end: this.sanitizeDateTime(this.asString(chatArchive.created_at_end)),
          retrieval_query: this.asString(chatArchive.retrieval_query),
        },
        usedFallback: false,
      };
    } catch {
      return this.emptyPlan(fallbackQuery);
    }
  }

  private stripJsonCodeFence(text: string): string {
    const trimmed = text.trim();
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    return (fenced?.[1] ?? trimmed).trim();
  }

  private asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, unknown>
      : {};
  }

  private asString(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
  }

  private asStringArray(value: unknown): string[] {
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean)
      : [];
  }

  private asEventTypes(value: unknown): NoteVersionOperation[] {
    const allowed = new Set<NoteVersionOperation>(["create", "update", "delete"]);
    return this.asStringArray(value).filter((item): item is NoteVersionOperation => (
      allowed.has(item as NoteVersionOperation)
    ));
  }

  private sanitizeDateTime(input: string | undefined | null): string {
    if (!input) return "";
    const s = String(input).trim();
    if (s === "") return "";
    if (/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}:\d{2})?$/.test(s)) return s;
    const m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/);
    if (m) return `${m[1]} ${m[2]}`;
    this.logger.warn(JSON.stringify({
      event: "rag_query_plan_field_invalid",
      raw: s,
    }));
    return "";
  }

  private emptyPlan(query: string, knowledgeUse = KNOWLEDGE_INTENT_PATTERN.test(query)): QueryPlan {
    return {
      knowledge_base: {
        use: knowledgeUse,
        structured_filters: {
          title: "",
          updated_at_start: "",
          updated_at_end: "",
          tags: [],
          event_types: [],
          event_time_start: "",
          event_time_end: "",
        },
        retrieval_query: query,
      },
      chat_archive: {
        use: ARCHIVE_INTENT_PATTERN.test(query),
        created_at_start: "",
        created_at_end: "",
        retrieval_query: query,
      },
      usedFallback: true,
    };
  }

  private emptyChatArchivePlan(): QueryPlan["chat_archive"] {
    return {
      use: false,
      created_at_start: "",
      created_at_end: "",
      retrieval_query: "",
    };
  }

  private loadDirectNotes(noteIds: string[]): NoteRecord[] {
    const notes: NoteRecord[] = [];
    for (const id of noteIds) {
      const note = this.noteStore.getById(id);
      if (note) {
        notes.push(note);
      } else {
        this.logger.warn(JSON.stringify({
          event: "rag_direct_note_missing",
          noteId: id,
        }));
      }
    }
    return notes;
  }

  private loadChunksForNotes(notes: NoteRecord[]): NoteChunkRecord[] {
    const chunks: NoteChunkRecord[] = [];
    for (const note of notes) {
      chunks.push(...this.noteIndexStore.listChunksByNoteId(note.id));
    }
    return chunks;
  }

  private mergeScopeWithPlan(
    scope: ChatScopeDto | undefined,
    plan: QueryPlan["knowledge_base"],
  ): QueryPlan["knowledge_base"] {
    return {
      use: Boolean(scope) || plan.use,
      structured_filters: {
        title: scope
          ? scope.title?.trim() ?? ""
          : plan.structured_filters.title,
        updated_at_start: scope
          ? scope.updatedAtStart ?? ""
          : plan.structured_filters.updated_at_start,
        updated_at_end: scope
          ? scope.updatedAtEnd ?? ""
          : plan.structured_filters.updated_at_end,
        tags: scope
          ? scope.tags ?? []
          : plan.structured_filters.tags,
        event_types: plan.structured_filters.event_types,
        event_time_start: plan.structured_filters.event_time_start,
        event_time_end: plan.structured_filters.event_time_end,
      },
      retrieval_query: plan.retrieval_query,
    };
  }

  private filterCandidateNotes(
    plan: QueryPlan["knowledge_base"],
    scope?: ChatScopeDto,
    allowedNoteIds?: string[],
  ): NoteRecord[] {
    const filters = plan.structured_filters;
    const scopeIds = new Set((scope?.noteIds ?? []).filter(Boolean));
    const allowedIds = allowedNoteIds ? new Set(allowedNoteIds) : null;
    const sourceTypes = new Set((scope?.sourceTypes ?? []).filter(Boolean));

    const updatedStartBoundary = filters.updated_at_start
      ? parseBeijingDateTime(filters.updated_at_start)
      : null;
    const updatedEndInput = filters.updated_at_end.trim().length <= 10
      ? `${filters.updated_at_end.trim()} 23:59:59`
      : filters.updated_at_end;
    const updatedEndBoundary = filters.updated_at_end
      ? parseBeijingDateTime(updatedEndInput)
      : null;
    if (updatedEndBoundary && filters.updated_at_end.trim().length <= 10) {
      updatedEndBoundary.setMilliseconds(999);
    }

    return this.noteStore
      .listActive({
        limit: this.config.getRetrievalConfig().candidateNoteLimit,
        offset: 0,
      })
      .filter((note) => {
        if (allowedIds && !allowedIds.has(note.id)) return false;
        if (scopeIds.size > 0 && !scopeIds.has(note.id)) return false;
        if (sourceTypes.size > 0 && !sourceTypes.has(note.source_type)) return false;
        if (updatedStartBoundary || updatedEndBoundary) {
          const noteDate = parseDateInput(note.updated_at);
          if (!noteDate) return false;
          if (updatedStartBoundary && noteDate.getTime() < updatedStartBoundary.getTime()) return false;
          if (updatedEndBoundary && noteDate.getTime() > updatedEndBoundary.getTime()) return false;
        }
        if (filters.title && !this.matchesTitle(note.title, filters.title)) return false;
        const tags = safeParseTags(note.tags);
        if (
          filters.tags.length > 0 &&
          !filters.tags.some((tag) => tags.includes(tag))
        )
          return false;
        return true;
      });
  }

  private loadNoteEvents(
    plan: QueryPlan["knowledge_base"],
    allowedNoteIds?: string[],
  ): NoteEventRecallItem[] {
    const filters = plan.structured_filters;
    if (filters.event_types.length === 0) return [];
    const events = this.noteVersionStore.listForRecall({
      actions: filters.event_types,
      occurredFrom: filters.event_time_start || undefined,
      occurredThrough: filters.event_time_end || undefined,
      limit: 200,
    });
    const allowedIds = allowedNoteIds?.length ? new Set(allowedNoteIds) : null;
    return events.filter((event) => {
      if (allowedIds && !allowedIds.has(event.noteId)) return false;
      if (filters.title && !this.matchesTitle(event.noteTitle, filters.title)) return false;
      if (filters.tags.length > 0) {
        const tags = safeParseTags(event.tags);
        if (!filters.tags.some((tag) => tags.includes(tag))) return false;
      }
      return true;
    });
  }

  private normalizeScope(
    scope?: ChatScopeDto,
    noteIds?: string[],
  ): ChatScopeDto | undefined {
    const normalizedNoteIds = (noteIds?.length ? noteIds : scope?.noteIds)
      ?.map((id) => id.trim())
      .filter(Boolean);
    const title = scope?.title?.trim();
    const tags = scope?.tags
      ?.map((tag) => tag.trim())
      .filter(Boolean);
    const sourceTypes = scope?.sourceTypes?.filter(Boolean);
    const updatedAtStart = scope?.updatedAtStart?.trim();
    const updatedAtEnd = scope?.updatedAtEnd?.trim();

    if (
      !normalizedNoteIds?.length &&
      !title &&
      !tags?.length &&
      !updatedAtStart &&
      !updatedAtEnd &&
      !sourceTypes?.length
    ) {
      return undefined;
    }

    return {
      noteIds: normalizedNoteIds?.length ? normalizedNoteIds : undefined,
      title: title || undefined,
      tags: tags?.length ? tags : undefined,
      updatedAtStart: updatedAtStart || undefined,
      updatedAtEnd: updatedAtEnd || undefined,
      sourceTypes: sourceTypes?.length ? sourceTypes : undefined,
    };
  }

  private matchesTitle(noteTitle: string, filterTitle: string): boolean {
    const phrase = filterTitle.trim().toLowerCase();
    const normalizedTitle = noteTitle.toLowerCase();
    return !phrase || normalizedTitle.includes(phrase);
  }

  private async retrieveChunks(
    retrievalQuery: string,
    candidateIds: string[],
  ): Promise<RetrievedChunks> {
    const startedAt = Date.now();
    const retrievalConfig = this.config.getRetrievalConfig();
    if (candidateIds.length === 0) {
      this.logger.log(JSON.stringify({
        event: "rag_retrieval_skipped",
        reason: "no_candidate_notes",
        retrievalQueryLength: retrievalQuery.length,
      }));
      return { chunks: [], hadRerankedResults: false };
    }
    this.logger.log(JSON.stringify({
      event: "rag_retrieval_started",
      retrievalQueryLength: retrievalQuery.length,
      retrievalQuerySummary: this.summarize(retrievalQuery),
      candidateNoteCount: candidateIds.length,
    }));
    const tokenizedRetrievalQuery = this.tokenizationService.tokenizeForFts(retrievalQuery);
    const ftsQuery = this.tokenizationService.buildFtsOrQuery(retrievalQuery);
    const keywordChunks = this.noteIndexStore.searchFts(
      ftsQuery,
      retrievalConfig.keywordTopK,
      candidateIds,
    );
    this.logger.log(JSON.stringify({
      event: "rag_bm25_retrieved",
      rawRetrievalQuery: retrievalQuery,
      tokenizedRetrievalQuery,
      ftsQuery,
      chunkCount: keywordChunks.length,
      noteCount: this.countUniqueNotes(keywordChunks),
      chunks: this.summarizeRetrievedChunks(keywordChunks),
    }));
    let vectorChunks: IndexedChunkSearchResult[] = [];
    let vectorChunkCountBeforeFilter = 0;
    try {
      const embedding = await this.embeddingService.embedQuery(retrievalQuery);
      vectorChunks = this.noteIndexStore.searchVector(
        embedding,
        retrievalConfig.vectorTopK,
        candidateIds,
      );
      vectorChunkCountBeforeFilter = vectorChunks.length;
      const maxVectorDistance = retrievalConfig.maxVectorDistance;
      if (maxVectorDistance !== undefined) {
        vectorChunks = vectorChunks.filter((chunk) => chunk.score <= maxVectorDistance);
      }
    } catch (error) {
      this.logger.warn(
        `Vector retrieval failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const fusedBeforePerNoteLimit = this.rrf(vectorChunks, keywordChunks);
    const fused = this.limitChunksPerNote(
      fusedBeforePerNoteLimit,
      retrievalConfig.maxChunksPerNote,
    ).slice(0, retrievalConfig.fusionTopK);
    const expandedBeforePerNoteLimit = this.expandNeighborChunks(fused);
    const expanded = this.limitChunksPerNote(
      expandedBeforePerNoteLimit,
      retrievalConfig.maxChunksPerNote,
    );
    let reranked;
    try {
      reranked = await this.rerankerService.rerank(
        retrievalQuery,
        expanded.map((chunk) => ({ id: chunk.id, text: chunk.content })),
      );
    } catch (error) {
      this.logger.error(JSON.stringify({
        event: "rag_rerank_failed",
        keywordChunkCount: keywordChunks.length,
        vectorChunkCount: vectorChunks.length,
        fusedChunkCountBeforePerNoteLimit: fusedBeforePerNoteLimit.length,
        fusedChunkCount: fused.length,
        expandedChunkCountBeforePerNoteLimit: expandedBeforePerNoteLimit.length,
        expandedChunkCount: expanded.length,
        maxChunksPerNote: retrievalConfig.maxChunksPerNote,
        message: error instanceof Error ? error.message : String(error),
        durationMs: Date.now() - startedAt,
      }));
      throw error;
    }
    this.logger.log(JSON.stringify({
      event: "rag_retrieval_completed",
      keywordChunkCount: keywordChunks.length,
      keywordNoteCount: this.countUniqueNotes(keywordChunks),
      vectorChunkCountBeforeFilter,
      vectorChunkCount: vectorChunks.length,
      vectorNoteCount: this.countUniqueNotes(vectorChunks),
      maxVectorDistance: retrievalConfig.maxVectorDistance ?? null,
      vectorChunks: this.summarizeRetrievedChunks(vectorChunks),
      fusedChunkCountBeforePerNoteLimit: fusedBeforePerNoteLimit.length,
      fusedChunkCount: fused.length,
      fusedNoteCount: this.countUniqueNotes(fused),
      expandedChunkCountBeforePerNoteLimit: expandedBeforePerNoteLimit.length,
      expandedChunkCount: expanded.length,
      expandedNoteCount: this.countUniqueNotes(expanded),
      maxChunksPerNote: retrievalConfig.maxChunksPerNote,
      rerankedCount: reranked.length,
      durationMs: Date.now() - startedAt,
    }));
    const byId = new Map(expanded.map((chunk) => [chunk.id, chunk]));
    const rerankerConfig = this.config.getRerankerConfig();
    const maxScoreByNote = new Map<string, number>();
    for (const result of reranked) {
      const chunk = byId.get(result.id);
      if (!chunk) continue;
      maxScoreByNote.set(
        chunk.note_id,
        Math.max(maxScoreByNote.get(chunk.note_id) ?? Number.NEGATIVE_INFINITY, result.score),
      );
    }
    const eligibleNoteIds = new Set(
      Array.from(maxScoreByNote.entries())
        .filter(([, score]) => score >= rerankerConfig.minNoteRelevanceScore)
        .map(([noteId]) => noteId),
    );
    const filteredReranked = reranked.filter((result) => {
      const chunk = byId.get(result.id);
      return Boolean(
        chunk
        && eligibleNoteIds.has(chunk.note_id)
        && result.score >= rerankerConfig.minChunkRelevanceScore,
      );
    });
    this.logger.log(JSON.stringify({
      event: "rag_rerank_filtered",
      rerankedCount: reranked.length,
      rerankedNoteCount: maxScoreByNote.size,
      eligibleNoteCount: eligibleNoteIds.size,
      filteredChunkCount: filteredReranked.length,
      minNoteRelevanceScore: rerankerConfig.minNoteRelevanceScore,
      minChunkRelevanceScore: rerankerConfig.minChunkRelevanceScore,
    }));
    const ids = reranked.length
      ? filteredReranked.map((item) => item.id)
      : expanded.slice(0, retrievalConfig.finalTopK).map((chunk) => chunk.id);
    const chunks = ids
      .map((id) => byId.get(id))
      .filter((chunk): chunk is NoteChunkRecord => Boolean(chunk))
      .slice(0, retrievalConfig.finalTopK);
    return {
      chunks,
      hadRerankedResults: reranked.length > 0,
    };
  }

  private rrf(...lists: IndexedChunkSearchResult[][]): NoteChunkRecord[] {
    const scores = new Map<string, { chunk: NoteChunkRecord; score: number }>();
    for (const list of lists) {
      list.forEach((chunk, index) => {
        const current = scores.get(chunk.id) ?? { chunk, score: 0 };
        current.score += 1 / (this.config.getRetrievalConfig().rrfK + index + 1);
        scores.set(chunk.id, current);
      });
    }
    return Array.from(scores.values())
      .sort((a, b) => b.score - a.score)
      .map((item) => item.chunk);
  }

  private expandNeighborChunks(chunks: NoteChunkRecord[]): NoteChunkRecord[] {
    const byId = new Map<string, NoteChunkRecord>();
    for (const chunk of chunks) {
      for (const neighbor of this.noteIndexStore.listNeighborChunks(
        chunk.note_id,
        chunk.chunk_index,
      )) {
        byId.set(neighbor.id, neighbor);
      }
    }
    return Array.from(byId.values());
  }

  private limitChunksPerNote(
    chunks: NoteChunkRecord[],
    limit: number,
  ): NoteChunkRecord[] {
    const counts = new Map<string, number>();
    return chunks.filter((chunk) => {
      const count = counts.get(chunk.note_id) ?? 0;
      if (count >= limit) return false;
      counts.set(chunk.note_id, count + 1);
      return true;
    });
  }

  private buildQaRequest(
    question: string,
    history: ChatMessageRecord[],
    userProfile: string,
    chatArchive: string,
    skillPrompt: string,
    knowledge: string,
    availableTopics: AvailableTopic[] = [],
  ): Pick<RagContext, "system" | "messages"> {
    const systemPrompt = loadPrompt("knowledge-base-qa");

    const messages: LlmMessage[] = [{
      role: "user",
      content: [
        {
          type: "text",
          text: userProfile || buildPromptXml("user_profile", "无"),
        },
        {
          type: "text",
          text: buildPromptXml("financial_skill", skillPrompt || "无"),
        },
      ],
    }, ...history.slice(-8).map((message) => ({
      role: message.role,
      content: message.role === "assistant"
        ? stripAssistantReferenceLabels(message.content)
        : message.content,
    }))];
    messages.push({
      role: "user",
      content: [
        {
          type: "text",
          text: buildPromptXml("knowledge_base_notes", knowledge || "无"),
        },
        {
          type: "text",
          text: chatArchive || buildPromptXml("chat_archive", "无"),
        },
        {
          type: "text",
          text: buildPromptXml("available_topics", JSON.stringify(
            availableTopics.map((topic) => ({
              topic_id: topic.id,
              name: topic.name,
              tags: topic.tags,
            })),
            null,
            2,
          ), { escapeContent: true }),
        },
        {
          type: "text",
          text: buildPromptXml("current_datetime", formatBeijingDateTime(new Date()), {
            attributes: { timezone: "Asia/Shanghai" },
          }),
        },
        {
          type: "text",
          text: buildPromptXml("user_query", question),
        },
      ],
    });

    return {
      system: [{ type: "text", text: systemPrompt }],
      messages,
    };
  }

  private async resolveUserProfile(userProfile: string | Promise<string> | undefined): Promise<string> {
    if (userProfile === undefined) {
      return this.memoryService.formatActiveProfile();
    }
    return Promise.resolve(userProfile);
  }

  private formatWholeNotes(notes: NoteRecord[]): string {
    return notes
      .map(
        (note, index) => {
          const tags = safeParseTags(note.tags).join("、") || "无";
          return `### 笔记 [${index + 1}]\n标题：${note.title}\n标签：${tags}\n时间：${note.updated_at}\n内容：${note.content_markdown}\n来源：${this.noteSource(note)}\n发布时间：${note.published_at ?? "无"}`;
        },
      )
      .join("\n\n");
  }

  private formatChunkNotes(
    chunks: NoteChunkRecord[],
    notes: NoteRecord[],
  ): string {
    const noteById = new Map(notes.map((note) => [note.id, note]));
    const noteLabels = new Map<string, number>();
    const grouped = new Map<string, NoteChunkRecord[]>();
    for (const chunk of chunks) {
      if (!grouped.has(chunk.note_id)) {
        noteLabels.set(chunk.note_id, noteLabels.size + 1);
        grouped.set(chunk.note_id, []);
      }
      grouped.get(chunk.note_id)?.push(chunk);
    }
    return Array.from(grouped.entries())
      .map(([noteId, noteChunks]) => {
        const note = noteById.get(noteId);
        const noteLabel = noteLabels.get(noteId) ?? 1;
        const tags = note ? safeParseTags(note.tags).join("、") || "无" : "无";
        const chunkText = noteChunks
          .map(
            (chunk, index) =>
              `#### 片段 [${noteLabel}-${index + 1}]\n位置：chunk ${chunk.chunk_index}\n内容：${chunk.content}`,
          )
          .join("\n\n");
        return `### 笔记 [${noteLabel}]\n标题：${note?.title ?? noteId}\n标签：${tags}\n时间：${note?.updated_at ?? "无"}\n来源：${note ? this.noteSource(note) : "无"}\n发布时间：${note?.published_at ?? "无"}\n\n${chunkText}`;
      })
      .join("\n\n");
  }

  private noteSource(note: NoteRecord): string {
    return note.source_name?.trim()
      || (note.source_type === "imported" ? "导入资料" : "用户笔记");
  }

  private citationsFromNotes(notes: NoteRecord[]): ChatCitationDto[] {
    return notes.map((note, index) => ({
      noteId: note.id,
      title: note.title,
      updatedAt: note.updated_at,
      label: `[${index + 1}]`,
      preview: this.notePreview(note.content_markdown),
      chunks: [],
    }));
  }

  private citationsFromChunks(
    chunks: NoteChunkRecord[],
    notes: NoteRecord[],
  ): ChatCitationDto[] {
    const noteById = new Map(notes.map((note) => [note.id, note]));
    const citations: ChatCitationDto[] = [];
    const byNote = new Map<string, ChatCitationDto>();
    for (const chunk of chunks) {
      let citation = byNote.get(chunk.note_id);
      if (!citation) {
        const note = noteById.get(chunk.note_id);
        citation = {
          noteId: chunk.note_id,
          title: note?.title ?? chunk.note_id,
          updatedAt: note?.updated_at ?? '',
          label: `[${citations.length + 1}]`,
          preview: note ? this.notePreview(note.content_markdown) : undefined,
          chunks: [],
        };
        citations.push(citation);
        byNote.set(chunk.note_id, citation);
      }
      citation.chunks.push({
        chunkId: chunk.id,
        chunkIndex: chunk.chunk_index,
        anchorId: chunk.anchor_id,
        label: `${citation.label.slice(0, -1)}-${citation.chunks.length + 1}]`,
        content: chunk.content,
      });
    }
    return citations;
  }

  private totalMessageLength(messages: LlmMessage[]): number {
    return messages.reduce(
      (sum, message) =>
        sum +
        (typeof message.content === "string"
          ? message.content.length
          : message.content.reduce(
              (contentSum, block) => contentSum + block.text.length,
              0,
            )),
      0,
    );
  }

  private summarize(value: string, limit = 80): string {
    return value.replace(/\s+/g, " ").trim().slice(0, limit);
  }

  private notePreview(content: string, limit = 120): string {
    return buildSummary(content, limit);
  }

  private countUniqueNotes(chunks: Pick<NoteChunkRecord, "note_id">[]): number {
    return new Set(chunks.map((chunk) => chunk.note_id)).size;
  }

  private summarizeRetrievedChunks(chunks: IndexedChunkSearchResult[]): Array<{
    chunkId: string;
    noteId: string;
    chunkIndex: number;
    score: number;
    distance: number | null;
  }> {
    return chunks.map((chunk) => ({
      chunkId: chunk.id,
      noteId: chunk.note_id,
      chunkIndex: chunk.chunk_index,
      score: chunk.score,
      distance: chunk.distance ?? null,
    }));
  }

}
