import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EmbeddingService } from '../ai/embedding.service';
import { RerankerService } from '../ai/reranker.service';
import {
  LlmGatewayService,
  LlmMessageContent,
} from '../ai/llm-gateway.service';
import { formatBeijingDateTime, parseBeijingDateTime, toLocalIsoString } from '../common/time';
import { stripAssistantReferenceLabels } from '../common/assistant-references';
import { loadPrompt } from '../common/prompt-registry';
import { buildPromptXml } from '../common/prompt-xml';
import { AppConfigService } from '../config/app-config.service';
import {
  ChatArchiveStore,
  ChatSessionTopicRecord,
  ChatSessionTopicSearchResult,
  PersistedChatSessionTopic,
} from '../store/chat-archive.store';
import { ChatRoundRecord, ChatStore } from '../store/chat.store';
import { TokenizationService } from './tokenization.service';
import { OfflineLlmTaskQueueService } from './offline-llm-task-queue.service';

const ARCHIVE_INTENT_PATTERN = /(?:聊过|讨论过|我问过|问过你|你说过|之前聊|以前聊|历史对话|过去的对话|上次那个|上回那个)/;
const MAX_SESSION_TITLE_LENGTH = 100;
const MAX_TOPIC_TITLE_LENGTH = 200;
const MAX_TOPIC_SUMMARY_LENGTH = 2_000;

interface ExtractedTopicInput {
  title?: unknown;
  query_ids?: unknown;
  summary?: unknown;
}

interface TopicExtractionResult {
  sessionTitle: string | null;
  topics: TopicDefinition[];
}

interface TopicDefinition {
  title: string;
  queryIds: string[];
  summary: string | null;
}

export interface ChatArchiveRecall {
  triggered: boolean;
  content: string;
  rounds: ChatRoundRecord[];
  topics: ChatSessionTopicRecord[];
  references: ChatArchiveReference[];
}

export interface ChatArchiveReference {
  label: string;
  topicId: string;
  topicTitle: string;
  topicSummary?: string;
  sessionId: string;
  sessionTitle: string;
  roundIds: string[];
  startedAt: string;
  endedAt: string;
}

export interface ChatArchiveRecallPlan {
  use: boolean;
  created_at_start: string;
  created_at_end: string;
  retrieval_query: string;
}

@Injectable()
export class ChatArchiveService {
  private readonly logger = new Logger(ChatArchiveService.name);
  private readonly pendingSessionTasks = new Map<string, Promise<void>>();
  private readonly rescheduleSessionIds = new Set<string>();
  private readonly topicExtractorPrompt = loadPrompt('chat-session-topic-extractor');

  constructor(
    @Inject(ChatStore)
    private readonly chatStore: ChatStore,
    @Inject(ChatArchiveStore)
    private readonly archiveStore: ChatArchiveStore,
    @Inject(LlmGatewayService)
    private readonly llmGateway: LlmGatewayService,
    @Inject(EmbeddingService)
    private readonly embeddingService: EmbeddingService,
    @Inject(RerankerService)
    private readonly rerankerService: RerankerService,
    @Inject(TokenizationService)
    private readonly tokenizationService: TokenizationService,
    @Inject(AppConfigService)
    private readonly config: AppConfigService,
    @Inject(OfflineLlmTaskQueueService)
    private readonly offlineLlmQueue: OfflineLlmTaskQueueService,
  ) {}

  scheduleSessionIndex(sessionId: string): Promise<void> {
    const pending = this.pendingSessionTasks.get(sessionId);
    if (pending) {
      this.rescheduleSessionIds.add(sessionId);
      return pending.then(() => this.pendingSessionTasks.get(sessionId));
    }
    const task = this.offlineLlmQueue.enqueue(
      `chat-session-topic-index:${sessionId}`,
      () => this.rebuildSessionIndex(sessionId),
    );
    this.pendingSessionTasks.set(sessionId, task);
    const cleanup = () => {
      if (this.pendingSessionTasks.get(sessionId) === task) {
        this.pendingSessionTasks.delete(sessionId);
      }
      if (this.rescheduleSessionIds.delete(sessionId)) {
        void this.scheduleSessionIndex(sessionId).catch((error) => {
          this.logger.warn(JSON.stringify({
            event: 'chat_session_topic_index_reschedule_failed',
            sessionId,
            message: error instanceof Error ? error.message : String(error),
          }));
        });
      }
    };
    void task.then(cleanup, cleanup);
    return task;
  }

  async waitForIndexIdle(): Promise<void> {
    while (this.pendingSessionTasks.size > 0) {
      await Promise.allSettled(Array.from(this.pendingSessionTasks.values()));
    }
  }

  invalidateSessionIndex(sessionId: string): void {
    this.archiveStore.replaceSessionTopics(sessionId, []);
  }

  async rebuildSessionIndex(sessionId: string): Promise<void> {
    const startedAt = Date.now();
    const session = this.chatStore.getSession(sessionId);
    if (!session?.ended_at) {
      this.logger.log(JSON.stringify({
        event: 'chat_session_topic_index_skipped',
        sessionId,
        reason: session ? 'session_active' : 'session_missing',
      }));
      return;
    }
    const rounds = this.chatStore.listCompletedRoundsBySession(sessionId);
    if (rounds.length === 0) {
      this.archiveStore.replaceSessionTopics(sessionId, []);
      return;
    }

    let definitions: TopicDefinition[];
    let generatedTitle: string | null = null;
    let usedFallback = false;
    try {
      const raw = await this.llmGateway.complete({
        system: [{ type: 'text', text: this.topicExtractorPrompt }],
        messages: [{
          role: 'user',
          content: this.buildTopicExtractorInput(rounds),
        }],
        maxTokens: 4_000,
        temperature: 0,
        stream: false,
      }, { purpose: 'chat-topic-extraction' });
      const extraction = this.parseTopicExtraction(raw, rounds);
      generatedTitle = extraction.sessionTitle;
      definitions = extraction.topics;
    } catch (error) {
      usedFallback = true;
      definitions = this.buildDefaultTopicDefinitions(rounds);
      this.logger.warn(JSON.stringify({
        event: 'chat_session_topic_extraction_fallback',
        sessionId,
        roundCount: rounds.length,
        message: error instanceof Error ? error.message : String(error),
      }));
    }

    const topics = await this.buildPersistedTopics(sessionId, rounds, definitions);
    if (!this.chatStore.getSession(sessionId)?.ended_at) {
      this.logger.log(JSON.stringify({
        event: 'chat_session_topic_index_skipped',
        sessionId,
        reason: 'session_reopened',
      }));
      return;
    }
    this.archiveStore.replaceSessionTopics(sessionId, topics, generatedTitle);
    this.logger.log(JSON.stringify({
      event: 'chat_session_topic_index_completed',
      sessionId,
      roundCount: rounds.length,
      topicCount: topics.length,
      generatedTitle: generatedTitle ?? null,
      summaryCount: topics.filter((topic) => topic.summaryText).length,
      usedFallback,
      durationMs: Date.now() - startedAt,
    }));
  }

  async recall(plan: ChatArchiveRecallPlan, currentSessionId?: string): Promise<ChatArchiveRecall>;
  async recall(question: string, currentSessionId?: string): Promise<ChatArchiveRecall>;
  async recall(
    planOrQuestion: ChatArchiveRecallPlan | string,
    currentSessionId?: string,
  ): Promise<ChatArchiveRecall> {
    const plan = typeof planOrQuestion === 'string'
      ? this.legacyPlan(planOrQuestion)
      : planOrQuestion;
    if (!plan.use) {
      return { triggered: false, content: '', rounds: [], topics: [], references: [] };
    }

    const startedAt = Date.now();
    const retrievalConfig = this.config.getChatArchiveRetrievalConfig();
    const now = new Date();
    const defaultStart = new Date(
      now.getTime() - retrievalConfig.defaultLookbackDays * 24 * 60 * 60 * 1_000,
    );
    const plannedStart = plan.created_at_start
      ? parseBeijingDateTime(plan.created_at_start)
      : null;
    const plannedEnd = plan.created_at_end
      ? parseBeijingDateTime(plan.created_at_end)
      : null;
    const startTime = toLocalIsoString(plannedStart ?? defaultStart);
    const endTime = toLocalIsoString(plannedEnd ?? now);
    const topicId = currentSessionId
      ? this.chatStore.getSession(currentSessionId)?.topic_id ?? null
      : null;
    await this.ensureRelevantSessionsIndexed(
      startTime,
      endTime,
      currentSessionId,
      topicId,
      retrievalConfig.candidateTopicLimit,
    );
    const candidateTopicIds = this.archiveStore.listCandidateTopicIds({
      startTime,
      endTime,
      currentSessionId,
      topicId,
      limit: retrievalConfig.candidateTopicLimit,
    });
    const retrievalQuery = plan.retrieval_query.trim();

    let rankedTopics: ChatSessionTopicRecord[];
    let keywordCount = 0;
    let topicVectorCount = 0;
    let summaryVectorCount = 0;
    if (!retrievalQuery) {
      const byId = new Map(
        this.archiveStore.getByIds(candidateTopicIds).map((topic) => [topic.id, topic]),
      );
      rankedTopics = candidateTopicIds
        .map((id) => byId.get(id))
        .filter((topic): topic is ChatSessionTopicRecord => Boolean(topic))
        .slice(0, retrievalConfig.finalTopK);
    } else {
      const ftsQuery = this.tokenizationService.buildFtsOrQuery(retrievalQuery);
      let keywordTopics: ChatSessionTopicSearchResult[] = [];
      try {
        keywordTopics = this.archiveStore.searchFts(
          ftsQuery,
          retrievalConfig.keywordTopK,
          candidateTopicIds,
        );
      } catch (error) {
        this.logger.warn(JSON.stringify({
          event: 'chat_archive_keyword_retrieval_failed',
          message: error instanceof Error ? error.message : String(error),
        }));
      }
      keywordCount = keywordTopics.length;

      let topicVectorTopics: ChatSessionTopicSearchResult[] = [];
      let summaryVectorTopics: ChatSessionTopicSearchResult[] = [];
      try {
        const embedding = await this.embeddingService.embedQuery(retrievalQuery);
        [topicVectorTopics, summaryVectorTopics] = await Promise.all([
          Promise.resolve(this.archiveStore.searchTopicVector(
            embedding,
            retrievalConfig.topicVectorTopK,
            candidateTopicIds,
          )),
          Promise.resolve(this.archiveStore.searchSummaryVector(
            embedding,
            retrievalConfig.summaryVectorTopK,
            candidateTopicIds,
          )),
        ]);
        if (retrievalConfig.maxVectorDistance !== undefined) {
          topicVectorTopics = topicVectorTopics.filter(
            (topic) => topic.score <= retrievalConfig.maxVectorDistance!,
          );
          summaryVectorTopics = summaryVectorTopics.filter(
            (topic) => topic.score <= retrievalConfig.maxVectorDistance!,
          );
        }
      } catch (error) {
        this.logger.warn(JSON.stringify({
          event: 'chat_archive_vector_retrieval_failed',
          message: error instanceof Error ? error.message : String(error),
        }));
      }
      topicVectorCount = topicVectorTopics.length;
      summaryVectorCount = summaryVectorTopics.length;
      const fusedTopics = this.rrf(
        topicVectorTopics,
        keywordTopics,
        summaryVectorTopics,
      )
        .slice(0, retrievalConfig.fusionTopK);
      rankedTopics = await this.rerankTopics(retrievalQuery, fusedTopics);
    }

    const rounds = this.resolveTopicRounds(rankedTopics);
    this.logger.log(JSON.stringify({
      event: 'chat_archive_recall_completed',
      sessionId: currentSessionId ?? null,
      topicId,
      retrievalQueryLength: retrievalQuery.length,
      usedDefaultLookback: plannedStart === null && plannedEnd === null,
      candidateTopicCount: candidateTopicIds.length,
      keywordTopicCount: keywordCount,
      topicVectorCount,
      summaryVectorCount,
      resultTopicCount: rankedTopics.length,
      resultRoundCount: rounds.length,
      durationMs: Date.now() - startedAt,
    }));

    if (rankedTopics.length === 0) {
      return {
        triggered: true,
        content: buildPromptXml('chat_archive', '无'),
        rounds: [],
        topics: [],
        references: [],
      };
    }
    return {
      triggered: true,
      content: this.formatArchive(rankedTopics),
      rounds,
      topics: rankedTopics,
      references: rankedTopics.map((topic, index) => ({
        label: `[C${index + 1}]`,
        topicId: topic.id,
        topicTitle: topic.title,
        ...(topic.summary_text ? { topicSummary: topic.summary_text } : {}),
        sessionId: topic.session_id,
        sessionTitle: this.chatStore.getSession(topic.session_id)?.title ?? '历史会话',
        roundIds: this.parseRoundIds(topic.round_ids_json),
        startedAt: topic.started_at,
        endedAt: topic.ended_at,
      })),
    };
  }

  private buildTopicExtractorInput(rounds: ChatRoundRecord[]): LlmMessageContent[] {
    const input = rounds.map((round) => ({
      query_id: round.query_id,
      user: round.query_content,
      assistant: stripAssistantReferenceLabels(round.assistant_content),
      created_at: round.query_created_at,
    }));
    return [{
      type: 'text',
      text: buildPromptXml('conversation_rounds', JSON.stringify(input, null, 2)),
    }];
  }

  private async ensureRelevantSessionsIndexed(
    startTime: string,
    endTime: string,
    currentSessionId: string | undefined,
    topicId: string | null,
    limit: number,
  ): Promise<void> {
    const sessionIds = this.chatStore.listCompletedSessionIds({
      startTime,
      endTime,
      currentSessionId,
      topicId,
      limit,
    });
    const indexed = new Set(this.archiveStore.listIndexedSessionIds(sessionIds));
    for (const sessionId of sessionIds) {
      if (!indexed.has(sessionId)) {
        void this.scheduleSessionIndex(sessionId).catch((error) => {
          this.logger.warn(JSON.stringify({
            event: 'chat_session_topic_index_dispatch_failed',
            sessionId,
            message: error instanceof Error ? error.message : String(error),
          }));
        });
      }
    }
  }

  private parseTopicExtraction(raw: string, rounds: ChatRoundRecord[]): TopicExtractionResult {
    const parsed = JSON.parse(this.extractJson(raw)) as {
      session_title?: unknown;
      topics?: unknown;
    };
    const candidateSessionTitle = typeof parsed.session_title === 'string'
      ? parsed.session_title.replace(/\s+/g, ' ').trim()
      : '';
    const sessionTitle = candidateSessionTitle
      && candidateSessionTitle.length <= MAX_SESSION_TITLE_LENGTH
      ? candidateSessionTitle
      : null;
    if (!Array.isArray(parsed.topics) || parsed.topics.length === 0) {
      throw new Error('会话主题拆分结果缺少 topics 数组');
    }
    if (parsed.topics.length > rounds.length) {
      throw new Error('会话主题数量不能超过问答轮数');
    }

    const allowedIds = new Set(rounds.map((round) => round.query_id));
    const usedIds = new Set<string>();
    const topics = (parsed.topics as ExtractedTopicInput[]).map((topic, index) => {
      if (!topic || typeof topic !== 'object') throw new Error('会话主题格式错误');
      const title = typeof topic.title === 'string' ? topic.title.trim() : '';
      const summary = typeof topic.summary === 'string' ? topic.summary.trim() : '';
      if (!title || title.length > MAX_TOPIC_TITLE_LENGTH) {
        throw new Error(`第 ${index + 1} 个主题标题无效`);
      }
      if (!summary || summary.length > MAX_TOPIC_SUMMARY_LENGTH) {
        throw new Error(`第 ${index + 1} 个主题摘要无效`);
      }
      if (!Array.isArray(topic.query_ids) || topic.query_ids.length === 0) {
        throw new Error(`第 ${index + 1} 个主题缺少 query_ids`);
      }
      const queryIds = topic.query_ids.map(String);
      for (const queryId of queryIds) {
        if (!allowedIds.has(queryId)) throw new Error(`主题引用了未知 query_id: ${queryId}`);
        if (usedIds.has(queryId)) throw new Error(`问答轮次被重复分配: ${queryId}`);
        usedIds.add(queryId);
      }
      return { title, queryIds, summary };
    });
    if (usedIds.size !== rounds.length) {
      throw new Error('会话主题拆分未覆盖全部问答轮次');
    }
    return { sessionTitle, topics };
  }

  private buildDefaultTopicDefinitions(rounds: ChatRoundRecord[]): TopicDefinition[] {
    return rounds.map((round) => ({
      title: round.query_content.replace(/\s+/g, ' ').trim().slice(0, MAX_TOPIC_TITLE_LENGTH),
      queryIds: [round.query_id],
      summary: null,
    }));
  }

  private async buildPersistedTopics(
    sessionId: string,
    rounds: ChatRoundRecord[],
    definitions: TopicDefinition[],
  ): Promise<PersistedChatSessionTopic[]> {
    const roundById = new Map(rounds.map((round) => [round.query_id, round]));
    const topics: PersistedChatSessionTopic[] = definitions.map((definition, index) => {
      const topicRounds = definition.queryIds.map((id) => roundById.get(id)!);
      const content = this.formatTopicContent(topicRounds);
      return {
        id: randomUUID(),
        sessionId,
        topicOrder: index,
        title: definition.title,
        content,
        summaryText: definition.summary,
        roundIds: definition.queryIds,
        startedAt: topicRounds
          .map((round) => round.query_created_at)
          .sort()[0],
        endedAt: topicRounds
          .map((round) => round.assistant_created_at)
          .sort()
          .at(-1)!,
        ftsTitle: this.tokenizationService.tokenizeForFts(definition.title),
        ftsContent: this.tokenizationService.tokenizeForFts(content),
      } satisfies PersistedChatSessionTopic;
    });

    try {
      const documents = topics.flatMap((topic) => [
        { id: `topic:${topic.id}`, text: `${topic.title}\n${topic.content}` },
        ...(topic.summaryText
          ? [{ id: `summary:${topic.id}`, text: topic.summaryText }]
          : []),
      ]);
      const embeddings = await this.embeddingService.embedDocuments(documents);
      const byId = new Map(embeddings.map((item) => [item.id, item.embedding]));
      const embeddingConfig = this.config.getEmbeddingConfig();
      for (const topic of topics) {
        topic.topicEmbedding = byId.get(`topic:${topic.id}`);
        topic.summaryEmbedding = byId.get(`summary:${topic.id}`);
        const dimension = topic.topicEmbedding?.length ?? topic.summaryEmbedding?.length;
        if (dimension) {
          topic.embeddingModel = embeddingConfig.model;
          topic.embeddingDim = dimension;
        }
      }
    } catch (error) {
      this.logger.warn(JSON.stringify({
        event: 'chat_session_topic_embedding_failed',
        sessionId,
        topicCount: topics.length,
        message: error instanceof Error ? error.message : String(error),
      }));
    }
    return topics;
  }

  private rrf(...lists: ChatSessionTopicSearchResult[][]): ChatSessionTopicRecord[] {
    const rrfK = this.config.getChatArchiveRetrievalConfig().rrfK;
    const scores = new Map<string, { topic: ChatSessionTopicRecord; score: number }>();
    for (const list of lists) {
      list.forEach((topic, index) => {
        const current = scores.get(topic.id) ?? { topic, score: 0 };
        current.score += 1 / (rrfK + index + 1);
        scores.set(topic.id, current);
      });
    }
    return Array.from(scores.values())
      .sort((left, right) => right.score - left.score)
      .map((item) => item.topic);
  }

  private async rerankTopics(
    retrievalQuery: string,
    topics: ChatSessionTopicRecord[],
  ): Promise<ChatSessionTopicRecord[]> {
    const retrievalConfig = this.config.getChatArchiveRetrievalConfig();
    const fallback = () => topics.slice(0, retrievalConfig.finalTopK);
    if (!retrievalConfig.rerankEnabled || topics.length === 0) {
      return fallback();
    }

    const startedAt = Date.now();
    try {
      const reranked = await this.rerankerService.rerank(
        retrievalQuery,
        topics.map((topic) => ({
          id: topic.id,
          text: this.formatTopicForRerank(topic),
        })),
      );
      if (reranked.length === 0) {
        this.logger.warn(JSON.stringify({
          event: 'chat_archive_rerank_fallback',
          reason: 'empty_result',
          candidateTopicCount: topics.length,
          durationMs: Date.now() - startedAt,
        }));
        return fallback();
      }

      const topicById = new Map(topics.map((topic) => [topic.id, topic]));
      const filtered = reranked
        .filter((result) => result.score >= retrievalConfig.minTopicRelevanceScore)
        .map((result) => topicById.get(result.id))
        .filter((topic): topic is ChatSessionTopicRecord => Boolean(topic))
        .slice(0, retrievalConfig.finalTopK);
      this.logger.log(JSON.stringify({
        event: 'chat_archive_rerank_completed',
        candidateTopicCount: topics.length,
        rerankedTopicCount: reranked.length,
        filteredTopicCount: filtered.length,
        minTopicRelevanceScore: retrievalConfig.minTopicRelevanceScore,
        results: reranked.map((result) => ({ id: result.id, score: result.score })),
        durationMs: Date.now() - startedAt,
      }));
      return filtered;
    } catch (error) {
      this.logger.warn(JSON.stringify({
        event: 'chat_archive_rerank_fallback',
        reason: 'request_failed',
        candidateTopicCount: topics.length,
        message: error instanceof Error ? error.message : String(error),
        durationMs: Date.now() - startedAt,
      }));
      return fallback();
    }
  }

  private formatTopicForRerank(topic: ChatSessionTopicRecord): string {
    return [
      `主题：${topic.title}`,
      ...(topic.summary_text ? [`摘要：${topic.summary_text}`] : []),
      `历史对话：\n${topic.content}`,
    ].join('\n');
  }

  private resolveTopicRounds(topics: ChatSessionTopicRecord[]): ChatRoundRecord[] {
    const rounds: ChatRoundRecord[] = [];
    const seen = new Set<string>();
    for (const topic of topics) {
      const byId = new Map(
        this.chatStore.listCompletedRoundsBySession(topic.session_id)
          .map((round) => [round.query_id, round]),
      );
      for (const queryId of this.parseRoundIds(topic.round_ids_json)) {
        const round = byId.get(queryId);
        if (round && !seen.has(round.query_id)) {
          seen.add(round.query_id);
          rounds.push(round);
        }
      }
    }
    return rounds;
  }

  private formatArchive(topics: ChatSessionTopicRecord[]): string {
    const blocks = topics.map((topic, index) => {
      const rounds = this.resolveTopicRounds([topic]);
      return [
        `### 历史对话 [C${index + 1}]`,
        `主题：${topic.title}`,
        ...(topic.summary_text ? [`主题摘要：${topic.summary_text}`] : []),
        `时间：${formatBeijingDateTime(new Date(topic.started_at))} 至 ${formatBeijingDateTime(new Date(topic.ended_at))}`,
        `会话 ID：${topic.session_id}`,
        ...rounds.flatMap((round, roundIndex) => [
          `对话 ${roundIndex + 1}：`,
          `用户：${round.query_content}`,
          `助手：${stripAssistantReferenceLabels(round.assistant_content)}`,
        ]),
      ].join('\n');
    });
    return buildPromptXml('chat_archive', blocks.join('\n\n'));
  }

  private formatTopicContent(rounds: ChatRoundRecord[]): string {
    return rounds.map((round) => [
      `用户：${round.query_content}`,
      `助手：${stripAssistantReferenceLabels(round.assistant_content)}`,
    ].join('\n')).join('\n\n');
  }

  private parseRoundIds(value: string): string[] {
    try {
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }

  private extractJson(raw: string): string {
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim();
    if (fenced) return fenced;
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start < 0 || end < start) throw new Error('会话主题拆分结果不是 JSON');
    return raw.slice(start, end + 1);
  }

  private legacyPlan(question: string): ChatArchiveRecallPlan {
    const lookbackDays = this.extractLookbackDays(question);
    const now = new Date();
    const start = lookbackDays
      ? new Date(now.getTime() - lookbackDays * 24 * 60 * 60 * 1_000)
      : null;
    return {
      use: ARCHIVE_INTENT_PATTERN.test(question),
      created_at_start: start ? formatBeijingDateTime(start) : '',
      created_at_end: '',
      retrieval_query: question,
    };
  }

  private extractLookbackDays(question: string): number | null {
    const match = question.match(/(?:最近|近|过去)\s*(\d{1,3})\s*(?:个)?\s*天/);
    if (!match) return null;
    const days = Number(match[1]);
    return Number.isInteger(days) && days >= 1 && days <= 365 ? days : null;
  }
}
