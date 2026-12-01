import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { Cron } from '@nestjs/schedule';
import {
  LlmGatewayService,
  LlmMessageContent,
} from '../ai/llm-gateway.service';
import { loadPrompt } from '../common/prompt-registry';
import { buildPromptXml } from '../common/prompt-xml';
import { ChatMessageRecord, ChatRoundRecord, ChatStore } from '../store/chat.store';
import { toLocalIsoString } from '../common/time';
import {
  DEFAULT_PROFILE_USER_ID,
  MEMORY_CATEGORIES,
  MemoryCategory,
  MemoryItemRecord,
  MemoryMutation,
  MemoryOperationPage,
  MemoryMutationResult,
  MemoryStore,
  MemoryVersionConflictError,
} from '../store/memory.store';
import { OfflineLlmTaskQueueService } from './offline-llm-task-queue.service';
import { AppConfigService } from '../config/app-config.service';

const MAX_MEMORY_CONTENT_LENGTH = 500;
const CATEGORY_LABELS: Record<MemoryCategory, string> = {
  response_preference: '回答偏好',
  analysis_preference: '分析偏好',
  long_term_interest: '长期关注',
  current_goal: '当前目标',
  user_boundary: '用户边界',
};

interface ExtractorOperation {
  operation?: unknown;
  memory_id?: unknown;
  category?: unknown;
  content?: unknown;
  evidence_query_ids?: unknown;
  evidence_memory_ids?: unknown;
}

interface ManualMemoryOperation {
  operation?: unknown;
  memoryId?: unknown;
  category?: unknown;
  content?: unknown;
}

export interface UserProfileView {
  enabled: boolean;
  version: number;
  items: MemoryItemRecord[];
}

export interface MemoryChange {
  operation: 'add' | 'update' | 'delete';
  category: MemoryCategory;
  content: string;
  previousContent?: string;
}

export interface RealtimeMemorySnapshot {
  enabled: boolean;
  version: number;
  items: Array<{
    category: MemoryCategory;
    content: string;
  }>;
}

export type RealtimeMemoryProgressEvent =
  | { stage: 'retrieved'; profile: RealtimeMemorySnapshot }
  | { stage: 'extracting' }
  | { stage: 'extracted'; recognized: boolean }
  | { stage: 'updating' }
  | { stage: 'updated'; profile: RealtimeMemorySnapshot; changes: MemoryChange[] }
  | { stage: 'failed' };

export interface RealtimeMemoryExtractionHandle {
  userProfile: Promise<string>;
  persistence: Promise<{ changed: boolean; version: number; changes: MemoryChange[] }>;
}

type RealtimeMemoryPersistenceResult = Awaited<RealtimeMemoryExtractionHandle['persistence']>;

interface PreparedRealtimeMemoryExtraction {
  userProfile: string;
  persistence: Promise<RealtimeMemoryPersistenceResult>;
}

@Injectable()
export class MemoryService {
  private readonly logger = new Logger(MemoryService.name);
  private memoryOperationTail: Promise<void> = Promise.resolve();
  private readonly pendingRealtimeExtractions = new Set<Promise<unknown>>();
  private readonly pendingSummarizationKeys = new Set<string>();
  private readonly extractorPrompt = loadPrompt('realtime-memory-extractor');
  private readonly summarizerPrompt = loadPrompt('user-profile-summarizer');

  constructor(
    @Inject(MemoryStore)
    private readonly memoryStore: MemoryStore,
    @Inject(LlmGatewayService)
    private readonly llmGateway: LlmGatewayService,
    @Inject(ChatStore)
    private readonly chatStore: ChatStore,
    @Inject(OfflineLlmTaskQueueService)
    private readonly offlineLlmQueue: OfflineLlmTaskQueueService,
    @Inject(AppConfigService)
    private readonly config: AppConfigService,
  ) {}

  getProfile(): UserProfileView {
    const profile = this.memoryStore.getProfile(DEFAULT_PROFILE_USER_ID);
    return {
      enabled: Boolean(profile.enabled),
      version: profile.version,
      items: this.memoryStore.listActiveItems(DEFAULT_PROFILE_USER_ID),
    };
  }

  getOperations(options: { limit: number; offset: number }): MemoryOperationPage {
    return this.memoryStore.listOperations(options, DEFAULT_PROFILE_USER_ID);
  }

  createItem(input: { category: unknown; content: unknown; expectedVersion?: number }): Promise<UserProfileView> {
    const category = this.validateCategory(input.category);
    const content = this.validateContent(input.content);
    return this.enqueueMemoryOperation(() => {
      const current = this.getProfile();
      if (!current.enabled) throw new BadRequestException('用户画像已关闭，无法新增记忆');
      if (current.items.some((item) => item.category === category && item.content === content)) {
        throw new BadRequestException('相同记忆已存在');
      }
      const result = this.toView(this.applyManual([
        { operation: 'add', category, content },
      ], input.expectedVersion));
      this.logManualMutation('add', current.version, result, { category });
      return result;
    });
  }

  applyItemMutations(input: {
    operations: unknown;
    expectedVersion?: number;
  }): Promise<UserProfileView> {
    if (!Array.isArray(input.operations)) {
      throw new BadRequestException('operations 必须是数组');
    }
    if (input.operations.length > 50) {
      throw new BadRequestException('单次记忆操作不能超过 50 条');
    }
    return this.enqueueMemoryOperation(() => {
      const current = this.getProfile();
      const projected = current.items.map((item) => ({
        id: item.id,
        category: item.category,
        content: item.content,
      }));
      const seenTargets = new Set<string>();
      const mutations: MemoryMutation[] = [];

      for (const value of input.operations as ManualMemoryOperation[]) {
        if (!value || typeof value !== 'object') {
          throw new BadRequestException('记忆操作格式错误');
        }
        if (value.operation === 'add') {
          if (value.memoryId !== undefined) {
            throw new BadRequestException('add 操作不能包含 memoryId');
          }
          if (!current.enabled) {
            throw new BadRequestException('用户画像已关闭，无法新增记忆');
          }
          const category = this.validateCategory(value.category);
          const content = this.validateContent(value.content);
          if (projected.some((item) => item.category === category && item.content === content)) {
            throw new BadRequestException('相同记忆已存在');
          }
          projected.push({ id: `pending-${mutations.length}`, category, content });
          mutations.push({ operation: 'add', category, content });
          continue;
        }

        if (value.operation !== 'update' && value.operation !== 'delete') {
          throw new BadRequestException(`不支持的记忆操作: ${String(value.operation)}`);
        }
        if (typeof value.memoryId !== 'string' || !value.memoryId) {
          throw new BadRequestException(`${value.operation} 操作必须包含 memoryId`);
        }
        if (seenTargets.has(value.memoryId)) {
          throw new BadRequestException(`同一批操作重复修改记忆: ${value.memoryId}`);
        }
        const index = projected.findIndex((item) => item.id === value.memoryId);
        if (index < 0) throw new NotFoundException(`Memory item not found: ${value.memoryId}`);
        seenTargets.add(value.memoryId);

        if (value.operation === 'delete') {
          projected.splice(index, 1);
          mutations.push({ operation: 'delete', memoryId: value.memoryId });
          continue;
        }

        const category = this.validateCategory(value.category);
        const content = this.validateContent(value.content);
        if (projected.some((item, itemIndex) => (
          itemIndex !== index && item.category === category && item.content === content
        ))) {
          throw new BadRequestException('相同记忆已存在');
        }
        projected[index] = { id: value.memoryId, category, content };
        mutations.push({ operation: 'update', memoryId: value.memoryId, category, content });
      }

      if (mutations.length === 0) return current;
      const result = this.toView(this.applyManual(mutations, input.expectedVersion));
      this.logger.log(JSON.stringify({
        event: 'memory_manual_batch_completed',
        baseProfileVersion: current.version,
        profileVersion: result.version,
        operationCount: mutations.length,
        operations: this.summarizeMutations(mutations),
      }));
      return result;
    });
  }

  updateItem(
    memoryId: string,
    input: { category: unknown; content: unknown; expectedVersion?: number },
  ): Promise<UserProfileView> {
    const category = this.validateCategory(input.category);
    const content = this.validateContent(input.content);
    return this.enqueueMemoryOperation(() => {
      if (!this.memoryStore.getActiveItem(memoryId)) {
        throw new NotFoundException(`Memory item not found: ${memoryId}`);
      }
      if (this.getProfile().items.some((item) => (
        item.id !== memoryId && item.category === category && item.content === content
      ))) {
        throw new BadRequestException('相同记忆已存在');
      }
      const beforeVersion = this.getProfile().version;
      const result = this.toView(this.applyManual([
        { operation: 'update', memoryId, category, content },
      ], input.expectedVersion));
      this.logManualMutation('update', beforeVersion, result, { memoryId, category });
      return result;
    });
  }

  deleteItem(memoryId: string, expectedVersion?: number): Promise<UserProfileView> {
    return this.enqueueMemoryOperation(() => {
      if (!this.memoryStore.getActiveItem(memoryId)) {
        throw new NotFoundException(`Memory item not found: ${memoryId}`);
      }
      const beforeVersion = this.getProfile().version;
      const result = this.toView(this.applyManual([
        { operation: 'delete', memoryId },
      ], expectedVersion));
      this.logManualMutation('delete', beforeVersion, result, { memoryId });
      return result;
    });
  }

  clearItems(expectedVersion?: number): Promise<UserProfileView> {
    return this.enqueueMemoryOperation(() => {
      const before = this.getProfile();
      try {
        const result = this.toView(this.memoryStore.clearItems(DEFAULT_PROFILE_USER_ID, expectedVersion));
        this.logManualMutation('clear', before.version, result, { clearedCount: before.items.length });
        return result;
      } catch (error) {
        this.rethrowMutationError(error);
      }
    });
  }

  setEnabled(enabled: unknown, expectedVersion?: number): Promise<UserProfileView> {
    if (typeof enabled !== 'boolean') throw new BadRequestException('enabled 必须是 boolean');
    return this.enqueueMemoryOperation(() => {
      const before = this.getProfile();
      try {
        const result = this.toView(this.memoryStore.setEnabled(
          enabled,
          DEFAULT_PROFILE_USER_ID,
          expectedVersion,
        ));
        this.logManualMutation(enabled ? 'enable' : 'disable', before.version, result);
        return result;
      } catch (error) {
        this.rethrowMutationError(error);
      }
    });
  }

  formatActiveProfile(profile = this.getProfile()): string {
    return this.formatProfile(profile.enabled, profile.version, profile.items);
  }

  private formatProfile(
    enabled: boolean,
    version: number,
    items: Array<Pick<MemoryItemRecord, 'category' | 'content'>>,
  ): string {
    if (!enabled || items.length === 0) return '';
    const content = MEMORY_CATEGORIES
      .map((category) => {
        const categoryItems = items.filter((item) => item.category === category);
        if (categoryItems.length === 0) return '';
        return `### ${CATEGORY_LABELS[category]}\n${categoryItems.map((item) => `- ${item.content}`).join('\n')}`;
      })
      .filter(Boolean)
      .join('\n\n');
    return buildPromptXml('user_profile', content, { attributes: { version } });
  }

  async waitForRealtimeIdle(): Promise<void> {
    while (this.pendingRealtimeExtractions.size > 0) {
      await Promise.allSettled(Array.from(this.pendingRealtimeExtractions));
    }
    await this.memoryOperationTail;
  }

  startRealtimeExtraction(input: {
    queryId: string;
    sessionId: string;
    query: string;
    history: ChatMessageRecord[];
    onProgress?: (event: RealtimeMemoryProgressEvent) => void;
  }): RealtimeMemoryExtractionHandle {
    const extraction = this.prepareRealtimeExtraction(input);
    const persistence = extraction.then((prepared) => prepared.persistence);
    this.pendingRealtimeExtractions.add(persistence);
    void persistence.then(
      () => this.pendingRealtimeExtractions.delete(persistence),
      () => this.pendingRealtimeExtractions.delete(persistence),
    );
    return {
      userProfile: extraction.then((prepared) => prepared.userProfile),
      persistence,
    };
  }

  extractRealtime(input: {
    queryId: string;
    sessionId: string;
    query: string;
    history: ChatMessageRecord[];
  }): Promise<{
    changed: boolean;
    version: number;
    changes: MemoryChange[];
  }> {
    return this.startRealtimeExtraction(input).persistence;
  }

  private async prepareRealtimeExtraction(input: {
    queryId: string;
    sessionId: string;
    query: string;
    history: ChatMessageRecord[];
    onProgress?: (event: RealtimeMemoryProgressEvent) => void;
  }): Promise<PreparedRealtimeMemoryExtraction> {
    const startedAt = Date.now();
    const initial = await this.enqueueMemoryOperation(() => {
      const profile = this.getProfile();
      if (!profile.enabled) return { profile, extractionStarted: false };
      return {
        profile,
        extractionStarted: this.memoryStore.beginExtractionRun({
          queryId: input.queryId,
          sessionId: input.sessionId,
          profileVersion: profile.version,
        }),
      };
    });
    const profile = initial.profile;
    if (!profile.enabled) {
      this.logger.log(JSON.stringify({
        event: 'memory_extraction_skipped',
        queryId: input.queryId,
        sessionId: input.sessionId,
        reason: 'profile_disabled',
        profileVersion: profile.version,
      }));
      return {
        userProfile: this.formatActiveProfile(profile),
        persistence: Promise.resolve({ changed: false, version: profile.version, changes: [] }),
      };
    }
    input.onProgress?.({ stage: 'retrieved', profile: this.toRealtimeSnapshot(profile) });
    input.onProgress?.({ stage: 'extracting' });
    if (!initial.extractionStarted) {
      this.logger.log(JSON.stringify({
        event: 'memory_extraction_skipped',
        queryId: input.queryId,
        sessionId: input.sessionId,
        reason: 'duplicate_query',
        profileVersion: profile.version,
      }));
      input.onProgress?.({ stage: 'extracted', recognized: false });
      return {
        userProfile: this.formatActiveProfile(profile),
        persistence: Promise.resolve({ changed: false, version: profile.version, changes: [] }),
      };
    }

    this.logger.log(JSON.stringify({
      event: 'memory_extraction_started',
      queryId: input.queryId,
      sessionId: input.sessionId,
      baseProfileVersion: profile.version,
      profileItemCount: profile.items.length,
      historyMessageCount: Math.min(input.history.length, 10),
      queryLength: input.query.length,
    }));

    try {
      const userContent = this.buildExtractorInput(input.query, input.history, profile.items);
      const raw = await this.llmGateway.complete({
        system: [{ type: 'text', text: this.extractorPrompt }],
        messages: [{ role: 'user', content: userContent }],
        maxTokens: 2_000,
        temperature: 0,
        stream: false,
      }, { purpose: 'memory-extraction' });
      const mutations = this.parseExtractorMutations(raw, profile.items);
      if (mutations.length === 0) {
        input.onProgress?.({ stage: 'extracted', recognized: false });
        const persistence = this.enqueueMemoryOperation(() => {
          this.memoryStore.finishExtractionRun(input.queryId, 'applied', 0);
          this.logger.log(JSON.stringify({
            event: 'memory_extraction_completed',
            queryId: input.queryId,
            sessionId: input.sessionId,
            baseProfileVersion: profile.version,
            profileVersion: profile.version,
            operationCount: 0,
            changed: false,
            durationMs: Date.now() - startedAt,
          }));
          return { changed: false, version: profile.version, changes: [] };
        });
        return { userProfile: this.formatActiveProfile(profile), persistence };
      }

      input.onProgress?.({ stage: 'extracted', recognized: true });
      input.onProgress?.({ stage: 'updating' });
      const changes = this.describeChanges(mutations, profile.items);
      const persistence = this.enqueueMemoryOperation(() => {
        const latestProfile = this.getProfile();
        if (!latestProfile.enabled) {
          this.memoryStore.finishExtractionRun(input.queryId, 'skipped', 0);
          this.logger.log(JSON.stringify({
            event: 'memory_extraction_skipped',
            queryId: input.queryId,
            sessionId: input.sessionId,
            reason: 'profile_disabled_before_write',
            profileVersion: latestProfile.version,
            durationMs: Date.now() - startedAt,
          }));
          input.onProgress?.({ stage: 'failed' });
          return { changed: false, version: latestProfile.version, changes: [] };
        }

        try {
          const result = this.memoryStore.applyMutations({
            expectedVersion: profile.version,
            origin: 'realtime_extractor',
            queryId: input.queryId,
            sessionId: input.sessionId,
            mutations,
          });
          this.memoryStore.finishExtractionRun(input.queryId, 'applied', mutations.length);
          this.logger.log(JSON.stringify({
            event: 'memory_extraction_completed',
            queryId: input.queryId,
            sessionId: input.sessionId,
            baseProfileVersion: profile.version,
            profileVersion: result.profile.version,
            operationCount: mutations.length,
            operations: this.summarizeMutations(mutations),
            changed: result.changed,
            durationMs: Date.now() - startedAt,
          }));
          input.onProgress?.({
            stage: 'updated',
            profile: this.toRealtimeSnapshot(this.getProfile()),
            changes,
          });
          return { changed: result.changed, version: result.profile.version, changes };
        } catch (error) {
          if (error instanceof MemoryVersionConflictError) {
            this.memoryStore.finishExtractionRun(input.queryId, 'skipped', 0);
            this.logger.warn(JSON.stringify({
              event: 'memory_extraction_version_conflict_skipped',
              queryId: input.queryId,
              sessionId: input.sessionId,
              staleProfileVersion: profile.version,
              currentProfileVersion: error.currentVersion,
              durationMs: Date.now() - startedAt,
            }));
            input.onProgress?.({ stage: 'failed' });
            return { changed: false, version: error.currentVersion, changes: [] };
          }
          throw error;
        }
      }).catch((error) => this.finishFailedRealtimeExtraction(input, profile, startedAt, error));
      return {
        userProfile: this.formatProjectedProfile(profile, mutations),
        persistence,
      };
    } catch (error) {
      input.onProgress?.({ stage: 'failed' });
      const persistence = this.enqueueMemoryOperation(
        () => this.finishFailedRealtimeExtraction(input, profile, startedAt, error),
      );
      return { userProfile: this.formatActiveProfile(profile), persistence };
    }
  }

  private finishFailedRealtimeExtraction(
    input: { queryId: string; sessionId: string },
    profile: UserProfileView,
    startedAt: number,
    error: unknown,
  ): RealtimeMemoryPersistenceResult {
    const message = error instanceof Error ? error.message : String(error);
    this.memoryStore.finishExtractionRun(input.queryId, 'failed', 0, message.slice(0, 1_000));
    this.logger.warn(JSON.stringify({
      event: 'memory_extraction_failed',
      queryId: input.queryId,
      sessionId: input.sessionId,
      message,
      baseProfileVersion: profile.version,
      durationMs: Date.now() - startedAt,
    }));
    const current = this.getProfile();
    return { changed: false, version: current.version, changes: [] };
  }

  private toRealtimeSnapshot(profile: UserProfileView): RealtimeMemorySnapshot {
    return {
      enabled: profile.enabled,
      version: profile.version,
      items: profile.items.map((item) => ({
        category: item.category,
        content: item.content,
      })),
    };
  }

  private formatProjectedProfile(profile: UserProfileView, mutations: MemoryMutation[]): string {
    const projected = profile.items.map((item) => ({
      id: item.id,
      category: item.category,
      content: item.content,
    }));
    for (const mutation of mutations) {
      if (mutation.operation === 'add') {
        projected.push({
          id: `pending-${projected.length + 1}`,
          category: mutation.category!,
          content: mutation.content!,
        });
        continue;
      }
      const index = projected.findIndex((item) => item.id === mutation.memoryId);
      if (index < 0) continue;
      if (mutation.operation === 'delete') {
        projected.splice(index, 1);
      } else {
        projected[index] = {
          ...projected[index],
          category: mutation.category!,
          content: mutation.content!,
        };
      }
    }
    return this.formatProfile(profile.enabled, profile.version + 1, projected);
  }

  async maybeSummarize(): Promise<{ changed: boolean; version: number }> {
    const profile = this.getProfile();
    if (!profile.enabled) return { changed: false, version: profile.version };
    const intervalSessions = this.config.getMemoryConfig().summarizationIntervalSessions;
    const completedSessions = this.chatStore.countSummarizableEndedSessions();
    if (completedSessions < intervalSessions || completedSessions % intervalSessions !== 0) {
      return { changed: false, version: profile.version };
    }
    const sessions = this.chatStore.listRecentSummarizableEndedSessions(intervalSessions);
    if (sessions.length < intervalSessions) return { changed: false, version: profile.version };
    const rounds = sessions.flatMap((session) => (
      this.chatStore.listCompletedRoundsBySession(session.id)
    ));
    if (rounds.length === 0) return { changed: false, version: profile.version };
    const sessionIds = sessions.map((session) => session.id);
    const boundarySession = sessions.at(-1)!;
    const boundaryQueryId = rounds.at(-1)!.query_id;
    const batchSignature = createHash('sha256')
      .update(rounds.map((round) => `${round.session_id}:${round.query_id}`).join('|'))
      .digest('hex')
      .slice(0, 24);
    return this.scheduleSummarization(
      rounds,
      `sessions:${boundarySession.id}:${batchSignature}`,
      {
        trigger: 'ended_sessions',
        boundaryQueryId,
        boundarySessionId: boundarySession.id,
        completedSessions,
        intervalSessions,
        inputSessionCount: sessions.length,
        sessionIds,
      },
      sessionIds,
    );
  }

  @Cron('0 0 * * *', { timeZone: 'Asia/Shanghai', name: 'daily-user-profile-summarization' })
  async handleDailyUserProfileSummarization(): Promise<void> {
    await this.summarizePreviousBeijingDay(new Date());
  }

  async summarizePreviousBeijingDay(
    referenceTime = new Date(),
  ): Promise<{ changed: boolean; version: number }> {
    const profile = this.getProfile();
    if (!profile.enabled) return { changed: false, version: profile.version };
    const range = this.previousBeijingDayRange(referenceTime);
    const rounds = this.chatStore.listCompletedRoundsInRange(range.start, range.end);
    if (rounds.length === 0) return { changed: false, version: profile.version };
    const boundaryQueryId = rounds.at(-1)!.query_id;
    return this.scheduleSummarization(rounds, `daily:${range.date}:${boundaryQueryId}`, {
      trigger: 'daily_cron',
      boundaryQueryId,
      conversationDate: range.date,
    });
  }

  private scheduleSummarization(
    rounds: ChatRoundRecord[],
    triggerKey: string,
    metadata: Record<string, unknown>,
    requiredEndedSessionIds: string[] = [],
  ): Promise<{ changed: boolean; version: number }> {
    if (this.pendingSummarizationKeys.has(triggerKey)) {
      return Promise.resolve({ changed: false, version: this.getProfile().version });
    }
    this.pendingSummarizationKeys.add(triggerKey);

    return this.offlineLlmQueue.enqueue(
      `memory-summarization:${triggerKey}`,
      async () => {
        const profile = await this.enqueueMemoryOperation(() => this.getProfile());
        if (!profile.enabled) return { changed: false, version: profile.version };
        const taskId = randomUUID();
        const boundaryQueryId = rounds.at(-1)!.query_id;
        if (!this.chatStore.areSessionsEnded(requiredEndedSessionIds)) {
          this.logger.log(JSON.stringify({
            event: 'memory_summarization_skipped',
            taskId,
            triggerKey,
            boundaryQueryId,
            reason: 'session_reopened_before_start',
            profileVersion: profile.version,
            ...metadata,
          }));
          return { changed: false, version: profile.version };
        }
        if (!this.memoryStore.beginSummarizationRun({
          id: taskId,
          boundaryQueryId: triggerKey,
          baseProfileVersion: profile.version,
        })) {
          this.logger.log(JSON.stringify({
            event: 'memory_summarization_skipped',
            taskId,
            triggerKey,
            boundaryQueryId,
            reason: 'duplicate_boundary',
            profileVersion: profile.version,
            ...metadata,
          }));
          return { changed: false, version: this.getProfile().version };
        }
        return this.executeSummarization(
          taskId,
          triggerKey,
          boundaryQueryId,
          profile,
          rounds,
          metadata,
          requiredEndedSessionIds,
        );
      },
    ).catch((error) => {
      this.logger.warn(JSON.stringify({
        event: 'memory_summarization_dispatch_failed',
        triggerKey,
        message: error instanceof Error ? error.message : String(error),
        ...metadata,
      }));
      return { changed: false, version: this.getProfile().version };
    }).finally(() => {
      this.pendingSummarizationKeys.delete(triggerKey);
    });
  }

  private async executeSummarization(
    taskId: string,
    triggerKey: string,
    boundaryQueryId: string,
    profile: UserProfileView,
    rounds: ChatRoundRecord[],
    metadata: Record<string, unknown>,
    requiredEndedSessionIds: string[],
  ): Promise<{ changed: boolean; version: number }> {
    const startedAt = Date.now();
    this.logger.log(JSON.stringify({
      event: 'memory_summarization_started',
      taskId,
      triggerKey,
      boundaryQueryId,
      baseProfileVersion: profile.version,
      profileItemCount: profile.items.length,
      inputRoundCount: rounds.length,
      ...metadata,
    }));

    try {
      const raw = await this.llmGateway.complete({
        system: [{ type: 'text', text: this.summarizerPrompt }],
        messages: [{
          role: 'user',
          content: this.buildSummarizerInput(profile.items, rounds),
        }],
        maxTokens: 4_000,
        temperature: 0,
        stream: false,
      }, { purpose: 'memory-summarization' });
      const parsed = this.parseSummarizerMutations(raw, profile.items, rounds);
      if (!this.chatStore.areSessionsEnded(requiredEndedSessionIds)) {
        this.memoryStore.cancelSummarizationRun(taskId);
        this.logger.log(JSON.stringify({
          event: 'memory_summarization_skipped',
          taskId,
          triggerKey,
          boundaryQueryId,
          reason: 'session_reopened_after_extraction',
          durationMs: Date.now() - startedAt,
          ...metadata,
        }));
        return { changed: false, version: this.getProfile().version };
      }
      if (parsed.mutations.length === 0) {
        this.memoryStore.finishSummarizationRun(taskId, 'applied', 0, []);
        this.logger.log(JSON.stringify({
          event: 'memory_summarization_completed',
          taskId,
          triggerKey,
          boundaryQueryId,
          baseProfileVersion: profile.version,
          profileVersion: profile.version,
          operationCount: 0,
          changed: false,
          durationMs: Date.now() - startedAt,
          ...metadata,
        }));
        return { changed: false, version: profile.version };
      }
      const result = await this.enqueueMemoryOperation(() => {
        const current = this.getProfile();
        if (!current.enabled || !this.chatStore.areSessionsEnded(requiredEndedSessionIds)) return null;
        return this.memoryStore.applyMutations({
          expectedVersion: profile.version,
          origin: 'summarizer',
          taskId,
          evidenceByMutation: parsed.evidence,
          mutations: parsed.mutations,
        });
      });
      if (!result) {
        const reason = this.getProfile().enabled
          ? 'session_reopened_before_write'
          : 'profile_disabled_before_write';
        if (reason === 'session_reopened_before_write') {
          this.memoryStore.cancelSummarizationRun(taskId);
        } else {
          this.memoryStore.finishSummarizationRun(taskId, 'skipped', 0);
        }
        this.logger.log(JSON.stringify({
          event: 'memory_summarization_skipped',
          taskId,
          triggerKey,
          boundaryQueryId,
          reason,
          durationMs: Date.now() - startedAt,
          ...metadata,
        }));
        return { changed: false, version: this.getProfile().version };
      }
      this.memoryStore.finishSummarizationRun(
        taskId,
        'applied',
        parsed.mutations.length,
        parsed.evidence,
      );
      this.logger.log(JSON.stringify({
        event: 'memory_summarization_completed',
        taskId,
        triggerKey,
        boundaryQueryId,
        baseProfileVersion: profile.version,
        profileVersion: result.profile.version,
        operationCount: parsed.mutations.length,
        operations: this.summarizeMutations(parsed.mutations),
        changed: result.changed,
        durationMs: Date.now() - startedAt,
        ...metadata,
      }));
      return { changed: result.changed, version: result.profile.version };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const status = error instanceof MemoryVersionConflictError ? 'skipped' : 'failed';
      this.memoryStore.finishSummarizationRun(taskId, status, 0, undefined, message.slice(0, 1_000));
      this.logger.warn(JSON.stringify({
        event: 'memory_summarization_failed',
        taskId,
        triggerKey,
        boundaryQueryId,
        status,
        message,
        baseProfileVersion: profile.version,
        durationMs: Date.now() - startedAt,
        ...metadata,
      }));
      return { changed: false, version: this.getProfile().version };
    }
  }

  private previousBeijingDayRange(referenceTime: Date): {
    date: string;
    start: string;
    end: string;
  } {
    const shifted = new Date(referenceTime.getTime() + 8 * 60 * 60 * 1_000);
    const year = shifted.getUTCFullYear();
    const month = shifted.getUTCMonth();
    const day = shifted.getUTCDate();
    const startDate = new Date(Date.UTC(year, month, day - 1, 0, 0, 0) - 8 * 60 * 60 * 1_000);
    const endDate = new Date(Date.UTC(year, month, day - 1, 23, 59, 59) - 8 * 60 * 60 * 1_000);
    return {
      date: toLocalIsoString(startDate).slice(0, 10),
      start: toLocalIsoString(startDate),
      end: toLocalIsoString(endDate),
    };
  }

  private describeChanges(mutations: MemoryMutation[], items: MemoryItemRecord[]): MemoryChange[] {
    const byId = new Map(items.map((item) => [item.id, item]));
    return mutations.map((mutation) => {
      const previous = byId.get(mutation.memoryId ?? '');
      if (mutation.operation === 'delete') {
        return {
          operation: mutation.operation,
          category: previous!.category,
          content: previous!.content,
        };
      }
      return {
        operation: mutation.operation,
        category: mutation.category!,
        content: mutation.content!,
        previousContent: mutation.operation === 'update' ? previous?.content : undefined,
      };
    });
  }

  private summarizeMutations(mutations: MemoryMutation[]): Array<{
    operation: MemoryMutation['operation'];
    category: MemoryCategory | null;
  }> {
    return mutations.map((mutation) => ({
      operation: mutation.operation,
      category: mutation.category ?? null,
    }));
  }

  private logManualMutation(
    operation: 'add' | 'update' | 'delete' | 'clear' | 'enable' | 'disable',
    baseProfileVersion: number,
    result: UserProfileView,
    extra: Record<string, unknown> = {},
  ): void {
    this.logger.log(JSON.stringify({
      event: 'memory_manual_mutation_completed',
      operation,
      baseProfileVersion,
      profileVersion: result.version,
      profileItemCount: result.items.length,
      changed: result.version !== baseProfileVersion,
      ...extra,
    }));
  }

  private buildSummarizerInput(
    items: MemoryItemRecord[],
    rounds: ChatRoundRecord[],
  ): LlmMessageContent[] {
    const currentItems = items.map((item) => ({
      memory_id: item.id,
      category: item.category,
      content: item.content,
    }));
    const conversations = rounds.map((round) => ({
      query_id: round.query_id,
      session_id: round.session_id,
      user: { content: round.query_content, created_at: round.query_created_at },
      assistant: { content: round.assistant_content, created_at: round.assistant_created_at },
    }));
    return [
      {
        type: 'text',
        text: buildPromptXml('current_memory_items', JSON.stringify(currentItems, null, 2)),
      },
      {
        type: 'text',
        text: buildPromptXml('new_conversation_rounds', JSON.stringify(conversations, null, 2)),
      },
    ];
  }

  private parseSummarizerMutations(
    raw: string,
    items: MemoryItemRecord[],
    rounds: ChatRoundRecord[],
  ): { mutations: MemoryMutation[]; evidence: unknown[] } {
    const parsed = JSON.parse(this.extractJson(raw)) as { operations?: unknown };
    if (!Array.isArray(parsed.operations)) throw new Error('周期整理结果缺少 operations 数组');
    if (parsed.operations.length > 20) throw new Error('单次周期整理操作不能超过 20 条');

    const activeById = new Map(items.map((item) => [item.id, item]));
    const queryIds = new Set(rounds.map((round) => round.query_id));
    const seenTargets = new Set<string>();
    const mutations: MemoryMutation[] = [];
    const evidence: unknown[] = [];
    for (const operation of parsed.operations as ExtractorOperation[]) {
      if (!operation || typeof operation !== 'object') throw new Error('周期整理操作格式错误');
      const evidenceQueryIds = this.validateEvidenceIds(
        operation.evidence_query_ids,
        queryIds,
        'evidence_query_ids',
      );
      const evidenceMemoryIds = this.validateEvidenceIds(
        operation.evidence_memory_ids,
        new Set(activeById.keys()),
        'evidence_memory_ids',
      );
      const evidenceRecord = {
        evidence_query_ids: evidenceQueryIds,
        evidence_memory_ids: evidenceMemoryIds,
      };

      if (operation.operation === 'add') {
        if (evidenceQueryIds.length < 2) throw new Error('周期整理新增记忆至少需要两个 Query 证据');
        const category = this.validateCategory(operation.category, false);
        const content = this.validateContent(operation.content, false);
        const duplicate = items.some((item) => item.category === category && item.content === content)
          || mutations.some((item) => item.operation === 'add' && item.category === category && item.content === content);
        if (!duplicate) {
          mutations.push({ operation: 'add', category, content });
          evidence.push(evidenceRecord);
        }
        continue;
      }

      if (operation.operation !== 'update' && operation.operation !== 'delete') {
        throw new Error(`不支持的周期整理操作: ${String(operation.operation)}`);
      }
      if (typeof operation.memory_id !== 'string' || !activeById.has(operation.memory_id)) {
        throw new Error(`周期整理引用了无效 memory_id: ${String(operation.memory_id)}`);
      }
      if (seenTargets.has(operation.memory_id)) throw new Error(`周期整理重复修改记忆: ${operation.memory_id}`);
      seenTargets.add(operation.memory_id);
      const hasConversationEvidence = evidenceQueryIds.length >= 1;
      const hasMergeEvidence = evidenceMemoryIds.length >= 2
        && evidenceMemoryIds.includes(operation.memory_id);
      if (!hasConversationEvidence && !hasMergeEvidence) {
        throw new Error('周期整理更新或删除缺少有效证据');
      }
      if (operation.operation === 'delete') {
        mutations.push({ operation: 'delete', memoryId: operation.memory_id });
      } else {
        mutations.push({
          operation: 'update',
          memoryId: operation.memory_id,
          category: this.validateCategory(operation.category, false),
          content: this.validateContent(operation.content, false),
        });
      }
      evidence.push(evidenceRecord);
    }
    return { mutations, evidence };
  }

  private validateEvidenceIds(
    value: unknown,
    allowed: Set<string>,
    field: string,
  ): string[] {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
      throw new Error(`${field} 必须是字符串数组`);
    }
    const ids = Array.from(new Set(value as string[]));
    if (ids.some((id) => !allowed.has(id))) throw new Error(`${field} 包含输入范围外的 ID`);
    return ids;
  }

  private buildExtractorInput(
    query: string,
    history: ChatMessageRecord[],
    items: MemoryItemRecord[],
  ): LlmMessageContent[] {
    const recentConversation = history.slice(-10).map((message) => ({
      role: message.role,
      content: message.content,
    }));
    const currentItems = items.map((item) => ({
      memory_id: item.id,
      category: item.category,
      content: item.content,
    }));
    return [
      {
        type: 'text',
        text: buildPromptXml('current_memory_items', JSON.stringify(currentItems, null, 2)),
      },
      {
        type: 'text',
        text: buildPromptXml('recent_conversation_rounds', JSON.stringify(recentConversation, null, 2)),
      },
      {
        type: 'text',
        text: buildPromptXml('user_query', query),
      },
    ];
  }

  private parseExtractorMutations(raw: string, items: MemoryItemRecord[]): MemoryMutation[] {
    const json = this.extractJson(raw);
    const parsed = JSON.parse(json) as { operations?: unknown };
    if (!Array.isArray(parsed.operations)) throw new Error('记忆提取结果缺少 operations 数组');
    if (parsed.operations.length > 20) throw new Error('单次记忆操作不能超过 20 条');

    const activeById = new Map(items.map((item) => [item.id, item]));
    const seenTargets = new Set<string>();
    const mutations: MemoryMutation[] = [];
    for (const value of parsed.operations as ExtractorOperation[]) {
      if (!value || typeof value !== 'object') throw new Error('记忆操作格式错误');
      if (value.operation === 'add') {
        const category = this.validateCategory(value.category, false);
        const content = this.validateContent(value.content, false);
        const duplicate = items.some((item) => item.category === category && item.content === content)
          || mutations.some((item) => item.operation === 'add' && item.category === category && item.content === content);
        if (!duplicate) mutations.push({ operation: 'add', category, content });
        continue;
      }

      if (value.operation !== 'update' && value.operation !== 'delete') {
        throw new Error(`不支持的记忆操作: ${String(value.operation)}`);
      }
      if (typeof value.memory_id !== 'string' || !activeById.has(value.memory_id)) {
        throw new Error(`记忆操作引用了无效 memory_id: ${String(value.memory_id)}`);
      }
      if (seenTargets.has(value.memory_id)) throw new Error(`同一批操作重复修改记忆: ${value.memory_id}`);
      seenTargets.add(value.memory_id);
      if (value.operation === 'delete') {
        mutations.push({ operation: 'delete', memoryId: value.memory_id });
      } else {
        mutations.push({
          operation: 'update',
          memoryId: value.memory_id,
          category: this.validateCategory(value.category, false),
          content: this.validateContent(value.content, false),
        });
      }
    }
    return mutations;
  }

  private extractJson(raw: string): string {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) return trimmed;
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim();
    if (fenced?.startsWith('{') && fenced.endsWith('}')) return fenced;
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) return trimmed.slice(start, end + 1);
    throw new Error('记忆提取结果不是 JSON');
  }

  private applyManual(mutations: MemoryMutation[], expectedVersion?: number): MemoryMutationResult {
    try {
      return this.memoryStore.applyMutations({
        expectedVersion,
        origin: 'user_manual',
        mutations,
      });
    } catch (error) {
      this.rethrowMutationError(error);
    }
  }

  private enqueueMemoryOperation<T>(run: () => T | Promise<T>): Promise<T> {
    const task = this.memoryOperationTail.then(run);
    this.memoryOperationTail = task.then(() => undefined, () => undefined);
    return task;
  }

  private validateCategory(value: unknown, httpError = true): MemoryCategory {
    if (typeof value === 'string' && MEMORY_CATEGORIES.includes(value as MemoryCategory)) {
      return value as MemoryCategory;
    }
    const message = `category 只能是: ${MEMORY_CATEGORIES.join(', ')}`;
    if (httpError) throw new BadRequestException(message);
    throw new Error(message);
  }

  private validateContent(value: unknown, httpError = true): string {
    const content = typeof value === 'string' ? value.trim() : '';
    if (!content || content.length > MAX_MEMORY_CONTENT_LENGTH) {
      const message = `content 长度必须为 1-${MAX_MEMORY_CONTENT_LENGTH} 个字符`;
      if (httpError) throw new BadRequestException(message);
      throw new Error(message);
    }
    return content;
  }

  private toView(result: MemoryMutationResult): UserProfileView {
    return {
      enabled: Boolean(result.profile.enabled),
      version: result.profile.version,
      items: result.items,
    };
  }

  private rethrowMutationError(error: unknown): never {
    if (error instanceof MemoryVersionConflictError) {
      this.logger.warn(JSON.stringify({
        event: 'memory_mutation_version_conflict',
        currentProfileVersion: error.currentVersion,
      }));
      throw new ConflictException({
        message: '用户画像已被更新，请刷新后重试',
        currentVersion: error.currentVersion,
      });
    }
    if (error instanceof Error && error.message.startsWith('Memory item not found:')) {
      throw new NotFoundException(error.message);
    }
    throw error;
  }
}
