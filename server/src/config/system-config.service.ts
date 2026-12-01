import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { AppConfigService } from './app-config.service';
import { getConfigPath, replaceCachedConfig } from './loader';
import type {
  AppConfig,
  LlmModelCatalogConfig,
  LlmModelEndpointConfig,
  LlmPurpose,
} from './types';
import { validateConfig } from './validate-config';

type JsonObject = Record<string, unknown>;

export interface SystemConfigView {
  ai: {
    llmModelOptions: Array<{
      id: string;
      baseUrl: string;
      apiKeyConfigured: boolean;
    }>;
    llms: Array<{
      purpose: LlmPurpose;
      provider: string;
      baseUrl: string;
      apiKey: '';
      apiKeyConfigured: boolean;
      model: string;
      timeoutMs: number;
      enableThinkingForward: boolean;
    }>;
    embedding: {
      provider: string;
      baseUrl: string;
      apiKey: '';
      apiKeyConfigured: boolean;
      model: string;
      timeoutMs: number;
      batchSize: number;
      dimensions: number | null;
    };
    reranker: {
      provider: string;
      baseUrl: string;
      apiKey: '';
      apiKeyConfigured: boolean;
      model: string;
      timeoutMs: number;
      topN: number;
      minNoteRelevanceScore: number;
      minChunkRelevanceScore: number;
    };
    asr: {
      provider: string;
      baseUrl: string;
      apiKey: '';
      apiKeyConfigured: boolean;
      model: string;
      sampleRate: number;
      audioFormat: string;
      maxSessionSeconds: number;
    };
  };
  retrieval: {
    maxVectorDistance: number | null;
    keywordTopK: number;
    vectorTopK: number;
    fusionTopK: number;
    finalTopK: number;
    maxChunksPerNote: number;
    rrfK: number;
    candidateNoteLimit: number;
  };
  chatArchiveRetrieval: {
    maxVectorDistance: number | null;
    rerankEnabled: boolean;
    minTopicRelevanceScore: number;
    keywordTopK: number;
    topicVectorTopK: number;
    summaryVectorTopK: number;
    fusionTopK: number;
    finalTopK: number;
    rrfK: number;
    candidateTopicLimit: number;
    defaultLookbackDays: number;
  };
  memory: {
    summarizationIntervalSessions: number;
  };
  restartRequiredFields: string[];
}

export type SystemConfigSnapshot = Pick<
  AppConfig,
  'ai' | 'retrieval' | 'chatArchiveRetrieval' | 'memory' | 'offlineLlmQueue'
>;

@Injectable()
export class SystemConfigService {
  private readonly logger = new Logger(SystemConfigService.name);

  constructor(
    @Inject(AppConfigService)
    private readonly appConfig: AppConfigService,
  ) {}

  getConfig(): SystemConfigView {
    const path = getConfigPath();
    try {
      return this.toView(validateConfig(JSON.parse(readFileSync(path, 'utf-8'))));
    } catch (error) {
      this.logger.warn(JSON.stringify({
        event: 'system_config_read_persisted_failed',
        path,
        message: this.errorMessage(error),
      }));
      return this.toView(this.appConfig.config);
    }
  }

  captureSnapshot(): SystemConfigSnapshot {
    let source = this.appConfig.config;
    try {
      source = validateConfig(JSON.parse(readFileSync(getConfigPath(), 'utf-8')));
    } catch {
      // Keep the effective runtime config when the persisted file is temporarily unavailable.
    }
    return this.normalizeSnapshot({
      ai: source.ai,
      retrieval: source.retrieval,
      chatArchiveRetrieval: source.chatArchiveRetrieval,
      memory: source.memory,
      offlineLlmQueue: source.offlineLlmQueue,
    });
  }

  normalizeSnapshot(input: unknown): SystemConfigSnapshot {
    const body = this.asObject(input, 'snapshot');
    const ai = this.asObject(body.ai, 'snapshot.ai');
    const validated = validateConfig({
      ...this.appConfig.config,
      ai: {
        ...ai,
        llmModelCatalog: this.appConfig.config.ai.llmModelCatalog,
      },
      retrieval: body.retrieval,
      chatArchiveRetrieval: body.chatArchiveRetrieval,
      memory: body.memory,
      offlineLlmQueue: body.offlineLlmQueue,
    });
    return {
      ai: validated.ai,
      retrieval: validated.retrieval,
      chatArchiveRetrieval: validated.chatArchiveRetrieval,
      memory: validated.memory,
      offlineLlmQueue: validated.offlineLlmQueue,
    };
  }

  restoreSnapshot(input: unknown): SystemConfigView {
    const snapshot = this.normalizeSnapshot(input);
    const validated = validateConfig({
      ...this.appConfig.config,
      ...snapshot,
    });
    const path = getConfigPath();
    const temporaryPath = `${path}.${process.pid}.${Date.now()}.restore.tmp`;
    try {
      const persisted = this.buildPersistedConfig(path, validated);
      writeFileSync(temporaryPath, `${JSON.stringify(persisted, null, 2)}\n`, 'utf-8');
      renameSync(temporaryPath, path);
      const runtimeConfig = this.withRestartRequiredValuesPreserved(validated, this.appConfig.config);
      this.appConfig.replaceConfig(runtimeConfig);
      replaceCachedConfig(path, runtimeConfig);
      this.logger.log(JSON.stringify({
        event: 'system_config_snapshot_restored',
        path,
      }));
      return this.toView(validated);
    } catch (error) {
      if (existsSync(temporaryPath)) unlinkSync(temporaryPath);
      throw error;
    }
  }

  updateConfig(input: unknown): SystemConfigView {
    const current = this.appConfig.config;
    let candidate: JsonObject;
    try {
      candidate = this.buildCandidate(input, current);
    } catch (error) {
      throw new BadRequestException(this.errorMessage(error));
    }

    let validated: AppConfig;
    try {
      validated = validateConfig(candidate);
    } catch (error) {
      throw new BadRequestException(this.errorMessage(error));
    }

    const path = getConfigPath();
    const temporaryPath = `${path}.${process.pid}.${Date.now()}.tmp`;
    try {
      const persisted = this.buildPersistedConfig(path, validated);
      writeFileSync(temporaryPath, `${JSON.stringify(persisted, null, 2)}\n`, 'utf-8');
      renameSync(temporaryPath, path);
      const runtimeConfig = this.withRestartRequiredValuesPreserved(validated, current);
      this.appConfig.replaceConfig(runtimeConfig);
      replaceCachedConfig(path, runtimeConfig);
      this.logger.log(JSON.stringify({
        event: 'system_config_updated',
        path,
        llmPurposes: validated.ai.llms.map((item) => item.purpose),
      }));
      return this.toView(validated);
    } catch (error) {
      if (existsSync(temporaryPath)) {
        unlinkSync(temporaryPath);
      }
      this.logger.error(JSON.stringify({
        event: 'system_config_update_failed',
        path,
        message: this.errorMessage(error),
      }));
      throw new InternalServerErrorException(`配置保存失败：${this.errorMessage(error)}`);
    }
  }

  private buildCandidate(input: unknown, current: AppConfig): JsonObject {
    const body = this.asObject(input, 'body');
    const ai = this.asObject(body.ai, 'ai');
    const retrieval = this.asObject(body.retrieval, 'retrieval');
    const chatArchiveRetrieval = this.asObject(
      body.chatArchiveRetrieval,
      'chatArchiveRetrieval',
    );
    const memory = body.memory === undefined
      ? current.memory
      : this.asObject(body.memory, 'memory');
    const llms = this.asArray(ai.llms, 'ai.llms').map((item, index) => {
      const raw = this.asObject(item, `ai.llms[${index}]`);
      const purpose = raw.purpose as LlmPurpose;
      const existing = current.ai.llms.find((config) => config.purpose === purpose);
      const managedEndpoint = typeof raw.model === 'string'
        ? this.getManagedLlmEndpoint(raw.model, current.ai.llmModelCatalog)
        : undefined;
      return {
        purpose: raw.purpose,
        provider: raw.provider,
        baseUrl: managedEndpoint?.baseUrl ?? raw.baseUrl,
        apiKey: managedEndpoint?.apiKey ?? this.resolveApiKey(
          raw.apiKey,
          existing?.apiKey ?? '',
          `ai.llms[${index}].apiKey`,
        ),
        model: raw.model,
        timeoutMs: raw.timeoutMs,
        enableThinkingForward: raw.enableThinkingForward,
      };
    });

    const embedding = this.asObject(ai.embedding, 'ai.embedding');
    const reranker = this.asObject(ai.reranker, 'ai.reranker');
    const asr = this.asObject(ai.asr, 'ai.asr');
    const embeddingConfig: JsonObject = {
      provider: embedding.provider,
      baseUrl: embedding.baseUrl,
      apiKey: this.resolveApiKey(embedding.apiKey, current.ai.embedding.apiKey, 'ai.embedding.apiKey'),
      model: embedding.model,
      timeoutMs: embedding.timeoutMs,
      batchSize: embedding.batchSize,
    };
    if (embedding.dimensions !== null && embedding.dimensions !== '' && embedding.dimensions !== undefined) {
      embeddingConfig.dimensions = embedding.dimensions;
    }

    const retrievalConfig: JsonObject = {
      keywordTopK: retrieval.keywordTopK,
      vectorTopK: retrieval.vectorTopK,
      fusionTopK: retrieval.fusionTopK,
      finalTopK: retrieval.finalTopK,
      maxChunksPerNote: retrieval.maxChunksPerNote,
      rrfK: retrieval.rrfK,
      candidateNoteLimit: retrieval.candidateNoteLimit,
    };
    if (
      retrieval.maxVectorDistance !== null
      && retrieval.maxVectorDistance !== ''
      && retrieval.maxVectorDistance !== undefined
    ) {
      retrievalConfig.maxVectorDistance = retrieval.maxVectorDistance;
    }

    const chatArchiveRetrievalConfig: JsonObject = {
      rerankEnabled: chatArchiveRetrieval.rerankEnabled,
      minTopicRelevanceScore: chatArchiveRetrieval.minTopicRelevanceScore,
      keywordTopK: chatArchiveRetrieval.keywordTopK,
      topicVectorTopK: chatArchiveRetrieval.topicVectorTopK,
      summaryVectorTopK: chatArchiveRetrieval.summaryVectorTopK,
      fusionTopK: chatArchiveRetrieval.fusionTopK,
      finalTopK: chatArchiveRetrieval.finalTopK,
      rrfK: chatArchiveRetrieval.rrfK,
      candidateTopicLimit: chatArchiveRetrieval.candidateTopicLimit,
      defaultLookbackDays: chatArchiveRetrieval.defaultLookbackDays,
    };
    if (
      chatArchiveRetrieval.maxVectorDistance !== null
      && chatArchiveRetrieval.maxVectorDistance !== ''
      && chatArchiveRetrieval.maxVectorDistance !== undefined
    ) {
      chatArchiveRetrievalConfig.maxVectorDistance = chatArchiveRetrieval.maxVectorDistance;
    }

    return {
      ...current,
      ai: {
        llms,
        llmModelCatalog: current.ai.llmModelCatalog,
        embedding: embeddingConfig,
        reranker: {
          provider: reranker.provider,
          baseUrl: reranker.baseUrl,
          apiKey: this.resolveApiKey(reranker.apiKey, current.ai.reranker.apiKey, 'ai.reranker.apiKey'),
          model: reranker.model,
          timeoutMs: reranker.timeoutMs,
          topN: reranker.topN,
          minNoteRelevanceScore: reranker.minNoteRelevanceScore,
          minChunkRelevanceScore: reranker.minChunkRelevanceScore,
        },
        asr: {
          provider: asr.provider,
          baseUrl: asr.baseUrl,
          apiKey: this.resolveApiKey(asr.apiKey, current.ai.asr.apiKey, 'ai.asr.apiKey'),
          model: asr.model,
          sampleRate: asr.sampleRate,
          audioFormat: asr.audioFormat,
          maxSessionSeconds: asr.maxSessionSeconds,
        },
      },
      retrieval: retrievalConfig,
      chatArchiveRetrieval: chatArchiveRetrievalConfig,
      memory: {
        summarizationIntervalSessions: memory.summarizationIntervalSessions,
      },
    };
  }

  private buildPersistedConfig(path: string, validated: AppConfig): JsonObject {
    const raw = JSON.parse(readFileSync(path, 'utf-8')) as JsonObject;
    const rawAi = this.asObject(raw.ai, 'ai');
    return {
      ...raw,
      ai: {
        ...rawAi,
        ...validated.ai,
      },
      retrieval: validated.retrieval,
      chatArchiveRetrieval: validated.chatArchiveRetrieval,
      memory: validated.memory,
      offlineLlmQueue: validated.offlineLlmQueue,
    };
  }

  private withRestartRequiredValuesPreserved(next: AppConfig, current: AppConfig): AppConfig {
    return {
      ...next,
      ai: {
        ...next.ai,
        embedding: {
          ...next.ai.embedding,
          dimensions: current.ai.embedding.dimensions,
        },
      },
    };
  }

  private toView(config: AppConfig): SystemConfigView {
    return {
      ai: {
        llmModelOptions: config.ai.llmModelCatalog.modelIds.map((id) => {
          const endpoint = this.getManagedLlmEndpoint(id, config.ai.llmModelCatalog)!;
          return {
            id,
            baseUrl: endpoint.baseUrl,
            apiKeyConfigured: Boolean(endpoint.apiKey),
          };
        }),
        llms: config.ai.llms.map(({ apiKey, ...item }) => ({
          ...item,
          apiKey: '',
          apiKeyConfigured: Boolean(apiKey),
        })),
        embedding: {
          provider: config.ai.embedding.provider,
          baseUrl: config.ai.embedding.baseUrl,
          apiKey: '',
          apiKeyConfigured: Boolean(config.ai.embedding.apiKey),
          model: config.ai.embedding.model,
          timeoutMs: config.ai.embedding.timeoutMs,
          batchSize: config.ai.embedding.batchSize,
          dimensions: config.ai.embedding.dimensions ?? null,
        },
        reranker: {
          provider: config.ai.reranker.provider,
          baseUrl: config.ai.reranker.baseUrl,
          apiKey: '',
          apiKeyConfigured: Boolean(config.ai.reranker.apiKey),
          model: config.ai.reranker.model,
          timeoutMs: config.ai.reranker.timeoutMs,
          topN: config.ai.reranker.topN,
          minNoteRelevanceScore: config.ai.reranker.minNoteRelevanceScore,
          minChunkRelevanceScore: config.ai.reranker.minChunkRelevanceScore,
        },
        asr: {
          provider: config.ai.asr.provider,
          baseUrl: config.ai.asr.baseUrl,
          apiKey: '',
          apiKeyConfigured: Boolean(config.ai.asr.apiKey),
          model: config.ai.asr.model,
          sampleRate: config.ai.asr.sampleRate,
          audioFormat: config.ai.asr.audioFormat,
          maxSessionSeconds: config.ai.asr.maxSessionSeconds,
        },
      },
      retrieval: {
        maxVectorDistance: config.retrieval.maxVectorDistance ?? null,
        keywordTopK: config.retrieval.keywordTopK,
        vectorTopK: config.retrieval.vectorTopK,
        fusionTopK: config.retrieval.fusionTopK,
        finalTopK: config.retrieval.finalTopK,
        maxChunksPerNote: config.retrieval.maxChunksPerNote,
        rrfK: config.retrieval.rrfK,
        candidateNoteLimit: config.retrieval.candidateNoteLimit,
      },
      chatArchiveRetrieval: {
        maxVectorDistance: config.chatArchiveRetrieval.maxVectorDistance ?? null,
        rerankEnabled: config.chatArchiveRetrieval.rerankEnabled,
        minTopicRelevanceScore: config.chatArchiveRetrieval.minTopicRelevanceScore,
        keywordTopK: config.chatArchiveRetrieval.keywordTopK,
        topicVectorTopK: config.chatArchiveRetrieval.topicVectorTopK,
        summaryVectorTopK: config.chatArchiveRetrieval.summaryVectorTopK,
        fusionTopK: config.chatArchiveRetrieval.fusionTopK,
        finalTopK: config.chatArchiveRetrieval.finalTopK,
        rrfK: config.chatArchiveRetrieval.rrfK,
        candidateTopicLimit: config.chatArchiveRetrieval.candidateTopicLimit,
        defaultLookbackDays: config.chatArchiveRetrieval.defaultLookbackDays,
      },
      memory: {
        summarizationIntervalSessions: config.memory.summarizationIntervalSessions,
      },
      restartRequiredFields: ['ai.embedding.dimensions'],
    };
  }

  private resolveApiKey(input: unknown, current: string, path: string): string {
    if (input === undefined || input === null || input === '') {
      return current;
    }
    if (typeof input !== 'string') {
      throw new Error(`${path} must be a string`);
    }
    const value = input.trim();
    return value || current;
  }

  private getManagedLlmEndpoint(
    modelId: string,
    catalog: LlmModelCatalogConfig,
  ): LlmModelEndpointConfig | undefined {
    if (!catalog.modelIds.includes(modelId)) return undefined;
    if (modelId.startsWith('deepseek-')) return catalog.deepseek;
    if (modelId.startsWith('qwen')) return catalog.qwen;
    return undefined;
  }

  private asObject(input: unknown, path: string): JsonObject {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new Error(`${path} must be an object`);
    }
    return input as JsonObject;
  }

  private asArray(input: unknown, path: string): unknown[] {
    if (!Array.isArray(input)) {
      throw new Error(`${path} must be an array`);
    }
    return input;
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
