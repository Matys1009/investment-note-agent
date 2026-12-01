import { Injectable } from '@nestjs/common';
import { resolve } from 'path';
import { loadConfig } from './loader';
import type {
  AppConfig,
  AsrConfig,
  ChatArchiveRetrievalConfig,
  EmbeddingConfig,
  LlmConfig,
  LlmPurpose,
  MemoryConfig,
  OfflineLlmQueueConfig,
  RerankerConfig,
  RetrievalConfig,
} from './types';

@Injectable()
export class AppConfigService {
  private _config: AppConfig;

  constructor() {
    this._config = loadConfig();
  }

  get config(): AppConfig {
    return this._config;
  }

  replaceConfig(config: AppConfig): void {
    this._config = config;
  }

  get port(): number {
    return this._config.server.port;
  }

  get host(): string {
    return this._config.server.host;
  }

  get nodeEnv(): string {
    return this._config.server.nodeEnv;
  }

  get databaseUrl(): string {
    return resolve(this._config.database.url);
  }

  get storageRoot(): string {
    return resolve(this._config.storage.root);
  }

  getLlmConfig(): LlmConfig {
    return this.getPurposeLlmConfig('generation');
  }

  getEvaluationLlmConfig(): LlmConfig {
    return this.getPurposeLlmConfig('evaluation');
  }

  getQueryPlanningLlmConfig(): LlmConfig {
    return this.getPurposeLlmConfig('query-planning');
  }

  getEmbeddingConfig(): EmbeddingConfig {
    return this._config.ai.embedding;
  }

  getRerankerConfig(): RerankerConfig {
    return this._config.ai.reranker;
  }

  getAsrConfig(): AsrConfig {
    return this._config.ai.asr;
  }

  getRetrievalConfig(): RetrievalConfig {
    return this._config.retrieval;
  }

  getChatArchiveRetrievalConfig(): ChatArchiveRetrievalConfig {
    return this._config.chatArchiveRetrieval;
  }

  getMemoryConfig(): MemoryConfig {
    return this._config.memory;
  }

  getOfflineLlmQueueConfig(): OfflineLlmQueueConfig {
    return this._config.offlineLlmQueue;
  }

  private getPurposeLlmConfig(purpose: LlmPurpose): LlmConfig {
    const config = this._config.ai.llms.find((item) => item.purpose === purpose);
    if (!config) {
      throw new Error(`Missing LLM config for purpose: ${purpose}`);
    }
    return config;
  }
}
