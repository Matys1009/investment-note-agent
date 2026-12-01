import type {
  AppConfig,
  AiConfig,
  AsrConfig,
  ChatArchiveRetrievalConfig,
  DatabaseConfig,
  EmbeddingConfig,
  LlmConfig,
  LlmModelCatalogConfig,
  LlmPurpose,
  MemoryConfig,
  OfflineLlmQueueConfig,
  PurposeLlmConfig,
  RerankerConfig,
  RetrievalConfig,
  ServerConfig,
  StorageConfig,
  WebConfig,
} from './types';

export function validateConfig(input: unknown): AppConfig {
  if (!input || typeof input !== 'object') {
    throw new Error('etc/config.json must be a JSON object');
  }
  const raw = input as Record<string, unknown>;

  return {
    server: validateServerConfig(raw.server),
    database: validateDatabaseConfig(raw.database),
    storage: validateStorageConfig(raw.storage),
    web: validateWebConfig(raw.web),
    ai: validateAiConfig(raw.ai),
    retrieval: validateRetrievalConfig(raw.retrieval),
    chatArchiveRetrieval: validateChatArchiveRetrievalConfig(raw.chatArchiveRetrieval),
    memory: validateMemoryConfig(raw.memory),
    offlineLlmQueue: validateOfflineLlmQueueConfig(raw.offlineLlmQueue),
  };
}

function validateServerConfig(input: unknown): ServerConfig {
  const raw = asObject(input, 'server');
  return {
    host: stringOr(raw.host, 'server.host', '0.0.0.0'),
    port: numberOr(raw.port, 'server.port', 3000),
    nodeEnv: stringOr(raw.nodeEnv, 'server.nodeEnv', 'development'),
  };
}

function validateDatabaseConfig(input: unknown): DatabaseConfig {
  const raw = asObject(input, 'database');
  return {
    url: stringOr(raw.url, 'database.url', './storage/app.db'),
  };
}

function validateStorageConfig(input: unknown): StorageConfig {
  const raw = asObject(input, 'storage');
  return {
    root: stringOr(raw.root, 'storage.root', './storage'),
  };
}

function validateWebConfig(input: unknown): WebConfig {
  const raw = asObject(input, 'web');
  return {
    apiBaseUrl: stringOr(raw.apiBaseUrl, 'web.apiBaseUrl', 'http://127.0.0.1:3000'),
    devHost: stringOr(raw.devHost, 'web.devHost', '0.0.0.0'),
    devPort: numberOr(raw.devPort, 'web.devPort', 5173),
  };
}

function validateAiConfig(input: unknown): AiConfig {
  const raw = asObject(input, 'ai');
  const llmModelCatalog = validateLlmModelCatalog(raw.llmModelCatalog);
  return {
    llms: validateLlmConfigs(raw.llms).map((config) => {
      const endpoint = getLlmModelEndpoint(config.model, llmModelCatalog);
      return endpoint ? { ...config, ...endpoint } : config;
    }),
    llmModelCatalog,
    embedding: validateEmbeddingConfig(raw.embedding),
    reranker: validateRerankerConfig(raw.reranker),
    asr: validateAsrConfig(raw.asr),
  };
}

function getLlmModelEndpoint(
  modelId: string,
  catalog: LlmModelCatalogConfig,
): LlmModelCatalogConfig['deepseek'] | undefined {
  if (!catalog.modelIds.includes(modelId)) return undefined;
  if (modelId.startsWith('deepseek-')) return catalog.deepseek;
  if (modelId.startsWith('qwen')) return catalog.qwen;
  return undefined;
}

function validateLlmModelCatalog(input: unknown): LlmModelCatalogConfig {
  if (input === undefined || input === null) {
    return {
      modelIds: [],
      deepseek: { baseUrl: '', apiKey: '' },
      qwen: { baseUrl: '', apiKey: '' },
    };
  }

  const raw = asObject(input, 'ai.llmModelCatalog');
  const modelIds = stringList(raw.modelIds, 'ai.llmModelCatalog.modelIds');
  const deepseek = validateLlmModelEndpoint(raw.deepseek, 'ai.llmModelCatalog.deepseek');
  const qwen = validateLlmModelEndpoint(raw.qwen, 'ai.llmModelCatalog.qwen');

  for (const modelId of modelIds) {
    if (!modelId.startsWith('deepseek-') && !modelId.startsWith('qwen')) {
      throw new Error(
        `ai.llmModelCatalog.modelIds contains unsupported model ID: ${modelId}`,
      );
    }
  }
  if (modelIds.some((modelId) => modelId.startsWith('deepseek-'))) {
    requireLlmModelEndpoint(deepseek, 'ai.llmModelCatalog.deepseek');
  }
  if (modelIds.some((modelId) => modelId.startsWith('qwen'))) {
    requireLlmModelEndpoint(qwen, 'ai.llmModelCatalog.qwen');
  }

  return { modelIds, deepseek, qwen };
}

function validateLlmModelEndpoint(
  input: unknown,
  path: string,
): LlmModelCatalogConfig['deepseek'] {
  if (input === undefined || input === null) return { baseUrl: '', apiKey: '' };
  const raw = asObject(input, path);
  return {
    baseUrl: trimTrailingSlash(stringOr(raw.baseUrl, `${path}.baseUrl`, '')),
    apiKey: stringOr(raw.apiKey, `${path}.apiKey`, ''),
  };
}

function requireLlmModelEndpoint(
  endpoint: LlmModelCatalogConfig['deepseek'],
  path: string,
): void {
  if (!endpoint.baseUrl || !endpoint.apiKey) {
    throw new Error(`${path}.baseUrl and ${path}.apiKey are required`);
  }
}

const REQUIRED_LLM_PURPOSES: LlmPurpose[] = [
  'generation',
  'evaluation',
  'query-planning',
];

function validateLlmConfigs(input: unknown): PurposeLlmConfig[] {
  if (!Array.isArray(input)) {
    throw new Error('ai.llms must be an array');
  }

  const configs = input.map((item, index) => {
    const path = `ai.llms[${index}]`;
    const raw = asObject(item, path);
    const purpose = stringOr(raw.purpose, `${path}.purpose`, '') as LlmPurpose;
    if (!REQUIRED_LLM_PURPOSES.includes(purpose)) {
      throw new Error(
        `${path}.purpose must be one of: ${REQUIRED_LLM_PURPOSES.join(', ')}`,
      );
    }
    return {
      purpose,
      ...validateLlmConfig(raw, path),
    };
  });

  for (const purpose of REQUIRED_LLM_PURPOSES) {
    const count = configs.filter((config) => config.purpose === purpose).length;
    if (count !== 1) {
      throw new Error(`ai.llms must contain exactly one ${purpose} config`);
    }
  }

  return configs;
}

function validateLlmConfig(input: unknown, path: string): LlmConfig {
  const raw = asObject(input, path);
  const provider = stringOr(raw.provider, `${path}.provider`, 'llm-gateway');
  const baseUrl = stringOr(raw.baseUrl, `${path}.baseUrl`, '');
  const apiKey = stringOr(raw.apiKey, `${path}.apiKey`, '');

  if (provider !== 'mock' && (!baseUrl || !apiKey)) {
    throw new Error(`${path}.baseUrl and ${path}.apiKey are required when provider is not mock`);
  }

  return {
    provider,
    baseUrl: trimTrailingSlash(baseUrl),
    apiKey,
    model: stringOr(raw.model, `${path}.model`, 'gpt-5.5'),
    timeoutMs: positiveIntegerOr(raw.timeoutMs, `${path}.timeoutMs`, 120_000),
    enableThinkingForward: booleanOr(raw.enableThinkingForward, `${path}.enableThinkingForward`, false),
  };
}

function validateEmbeddingConfig(input: unknown): EmbeddingConfig {
  const raw = asObject(input, 'ai.embedding');
  const provider = stringOr(raw.provider, 'ai.embedding.provider', 'llm-gateway');
  const baseUrl = stringOr(raw.baseUrl, 'ai.embedding.baseUrl', '');
  const apiKey = stringOr(raw.apiKey, 'ai.embedding.apiKey', '');

  if (provider !== 'mock' && (!baseUrl || !apiKey)) {
    throw new Error('ai.embedding.baseUrl and ai.embedding.apiKey are required when provider is not mock');
  }

  const config: EmbeddingConfig = {
    provider,
    baseUrl: trimTrailingSlash(baseUrl),
    apiKey,
    model: stringOr(raw.model, 'ai.embedding.model', 'text-embedding-v4'),
    timeoutMs: positiveIntegerOr(raw.timeoutMs, 'ai.embedding.timeoutMs', 60_000),
    batchSize: positiveIntegerOr(raw.batchSize, 'ai.embedding.batchSize', 10),
  };

  const dimensions = optionalNumber(raw.dimensions, 'ai.embedding.dimensions');
  if (dimensions !== undefined) {
    config.dimensions = positiveInteger(dimensions, 'ai.embedding.dimensions');
  }

  return config;
}

function validateRerankerConfig(input: unknown): RerankerConfig {
  const raw = asObject(input, 'ai.reranker');
  const provider = stringOr(raw.provider, 'ai.reranker.provider', 'llm-gateway');
  const baseUrl = stringOr(raw.baseUrl, 'ai.reranker.baseUrl', '');
  const apiKey = stringOr(raw.apiKey, 'ai.reranker.apiKey', '');

  if (provider !== 'mock' && (!baseUrl || !apiKey)) {
    throw new Error('ai.reranker.baseUrl and ai.reranker.apiKey are required when provider is not mock');
  }

  return {
    provider,
    baseUrl: trimTrailingSlash(baseUrl),
    apiKey,
    model: stringOr(raw.model, 'ai.reranker.model', 'qwen3-rerank'),
    timeoutMs: positiveIntegerOr(raw.timeoutMs, 'ai.reranker.timeoutMs', 60_000),
    topN: positiveIntegerOr(raw.topN, 'ai.reranker.topN', 8),
    minNoteRelevanceScore: nonNegativeNumberOr(
      raw.minNoteRelevanceScore,
      'ai.reranker.minNoteRelevanceScore',
      0.45,
    ),
    minChunkRelevanceScore: nonNegativeNumberOr(
      raw.minChunkRelevanceScore,
      'ai.reranker.minChunkRelevanceScore',
      0.3,
    ),
  };
}

function validateRetrievalConfig(input: unknown): RetrievalConfig {
  if (input === undefined || input === null) {
    return defaultRetrievalConfig();
  }
  const raw = asObject(input, 'retrieval');
  const config = defaultRetrievalConfig();
  const maxVectorDistance = optionalNumber(raw.maxVectorDistance, 'retrieval.maxVectorDistance');
  if (maxVectorDistance !== undefined) {
    config.maxVectorDistance = nonNegativeNumber(maxVectorDistance, 'retrieval.maxVectorDistance');
  }
  config.keywordTopK = positiveIntegerOr(raw.keywordTopK, 'retrieval.keywordTopK', config.keywordTopK);
  config.vectorTopK = positiveIntegerOr(raw.vectorTopK, 'retrieval.vectorTopK', config.vectorTopK);
  config.fusionTopK = positiveIntegerOr(raw.fusionTopK, 'retrieval.fusionTopK', config.fusionTopK);
  config.finalTopK = positiveIntegerOr(raw.finalTopK, 'retrieval.finalTopK', config.finalTopK);
  config.maxChunksPerNote = positiveIntegerOr(
    raw.maxChunksPerNote,
    'retrieval.maxChunksPerNote',
    config.maxChunksPerNote,
  );
  config.rrfK = positiveIntegerOr(raw.rrfK, 'retrieval.rrfK', config.rrfK);
  config.candidateNoteLimit = positiveIntegerOr(
    raw.candidateNoteLimit,
    'retrieval.candidateNoteLimit',
    config.candidateNoteLimit,
  );
  return config;
}

function defaultRetrievalConfig(): RetrievalConfig {
  return {
    keywordTopK: 30,
    vectorTopK: 30,
    fusionTopK: 30,
    finalTopK: 10,
    maxChunksPerNote: 4,
    rrfK: 60,
    candidateNoteLimit: 500,
  };
}

function validateChatArchiveRetrievalConfig(input: unknown): ChatArchiveRetrievalConfig {
  if (input === undefined || input === null) {
    return defaultChatArchiveRetrievalConfig();
  }
  const raw = asObject(input, 'chatArchiveRetrieval');
  const config = defaultChatArchiveRetrievalConfig();
  const maxVectorDistance = optionalNumber(
    raw.maxVectorDistance,
    'chatArchiveRetrieval.maxVectorDistance',
  );
  if (maxVectorDistance !== undefined) {
    config.maxVectorDistance = nonNegativeNumber(
      maxVectorDistance,
      'chatArchiveRetrieval.maxVectorDistance',
    );
  }
  config.rerankEnabled = booleanOr(
    raw.rerankEnabled,
    'chatArchiveRetrieval.rerankEnabled',
    config.rerankEnabled,
  );
  config.minTopicRelevanceScore = nonNegativeNumberOr(
    raw.minTopicRelevanceScore,
    'chatArchiveRetrieval.minTopicRelevanceScore',
    config.minTopicRelevanceScore,
  );
  config.keywordTopK = positiveIntegerOr(
    raw.keywordTopK,
    'chatArchiveRetrieval.keywordTopK',
    config.keywordTopK,
  );
  config.topicVectorTopK = positiveIntegerOr(
    raw.topicVectorTopK,
    'chatArchiveRetrieval.topicVectorTopK',
    config.topicVectorTopK,
  );
  config.summaryVectorTopK = positiveIntegerOr(
    raw.summaryVectorTopK,
    'chatArchiveRetrieval.summaryVectorTopK',
    config.summaryVectorTopK,
  );
  config.fusionTopK = positiveIntegerOr(
    raw.fusionTopK,
    'chatArchiveRetrieval.fusionTopK',
    config.fusionTopK,
  );
  config.finalTopK = positiveIntegerOr(
    raw.finalTopK,
    'chatArchiveRetrieval.finalTopK',
    config.finalTopK,
  );
  config.rrfK = positiveIntegerOr(raw.rrfK, 'chatArchiveRetrieval.rrfK', config.rrfK);
  config.candidateTopicLimit = positiveIntegerOr(
    raw.candidateTopicLimit,
    'chatArchiveRetrieval.candidateTopicLimit',
    config.candidateTopicLimit,
  );
  config.defaultLookbackDays = positiveIntegerOr(
    raw.defaultLookbackDays,
    'chatArchiveRetrieval.defaultLookbackDays',
    config.defaultLookbackDays,
  );
  return config;
}

function defaultChatArchiveRetrievalConfig(): ChatArchiveRetrievalConfig {
  return {
    rerankEnabled: true,
    minTopicRelevanceScore: 0.4,
    keywordTopK: 30,
    topicVectorTopK: 30,
    summaryVectorTopK: 30,
    fusionTopK: 30,
    finalTopK: 10,
    rrfK: 60,
    candidateTopicLimit: 500,
    defaultLookbackDays: 7,
  };
}

function validateMemoryConfig(input: unknown): MemoryConfig {
  if (input === undefined || input === null) return defaultMemoryConfig();
  const raw = asObject(input, 'memory');
  const config = defaultMemoryConfig();
  const summarizationIntervalSessions = positiveIntegerOr(
    raw.summarizationIntervalSessions,
    'memory.summarizationIntervalSessions',
    config.summarizationIntervalSessions,
  );
  if (summarizationIntervalSessions > 200) {
    throw new Error('memory.summarizationIntervalSessions must be less than or equal to 200');
  }
  return { summarizationIntervalSessions };
}

function defaultMemoryConfig(): MemoryConfig {
  return { summarizationIntervalSessions: 20 };
}

function validateOfflineLlmQueueConfig(input: unknown): OfflineLlmQueueConfig {
  if (input === undefined || input === null) return defaultOfflineLlmQueueConfig();
  const raw = asObject(input, 'offlineLlmQueue');
  const config = defaultOfflineLlmQueueConfig();
  return {
    concurrency: positiveIntegerOr(
      raw.concurrency,
      'offlineLlmQueue.concurrency',
      config.concurrency,
    ),
    minIntervalMs: nonNegativeNumberOr(
      raw.minIntervalMs,
      'offlineLlmQueue.minIntervalMs',
      config.minIntervalMs,
    ),
    maxQueueSize: positiveIntegerOr(
      raw.maxQueueSize,
      'offlineLlmQueue.maxQueueSize',
      config.maxQueueSize,
    ),
  };
}

function defaultOfflineLlmQueueConfig(): OfflineLlmQueueConfig {
  return {
    concurrency: 1,
    minIntervalMs: 1_000,
    maxQueueSize: 1_000,
  };
}

function validateAsrConfig(input: unknown): AsrConfig {
  const raw = asObject(input, 'ai.asr');
  const provider = stringOr(raw.provider, 'ai.asr.provider', 'aliyun');
  const baseUrl = stringOr(raw.baseUrl, 'ai.asr.baseUrl', '');
  const apiKey = stringOr(raw.apiKey, 'ai.asr.apiKey', '');

  if (provider !== 'mock' && (!baseUrl || !apiKey)) {
    throw new Error('ai.asr.baseUrl and ai.asr.apiKey are required when provider is not mock');
  }

  return {
    provider,
    baseUrl,
    apiKey,
    model: stringOr(raw.model, 'ai.asr.model', 'fun-asr-realtime'),
    sampleRate: positiveIntegerOr(raw.sampleRate, 'ai.asr.sampleRate', 16_000),
    audioFormat: stringOr(raw.audioFormat, 'ai.asr.audioFormat', 'pcm'),
    maxSessionSeconds: positiveIntegerOr(raw.maxSessionSeconds, 'ai.asr.maxSessionSeconds', 3_600),
  };
}

function asObject(input: unknown, path: string): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error(`${path} must be an object`);
  }
  return input as Record<string, unknown>;
}

function stringOr(input: unknown, path: string, fallback: string): string {
  if (input === undefined || input === null) {
    return fallback;
  }
  if (typeof input !== 'string') {
    throw new Error(`${path} must be a string`);
  }
  return input;
}

function stringList(input: unknown, path: string): string[] {
  const values = typeof input === 'string'
    ? input.split(',')
    : Array.isArray(input)
      ? input
      : null;
  if (!values) {
    throw new Error(`${path} must be a comma-separated string or an array of strings`);
  }

  const normalized = values.map((value, index) => {
    if (typeof value !== 'string') {
      throw new Error(`${path}[${index}] must be a string`);
    }
    return value.trim();
  }).filter(Boolean);

  if (new Set(normalized).size !== normalized.length) {
    throw new Error(`${path} must not contain duplicate model IDs`);
  }
  return normalized;
}

function numberOr(input: unknown, path: string, fallback: number): number {
  if (input === undefined || input === null) {
    return fallback;
  }
  if (typeof input !== 'number' || !Number.isFinite(input)) {
    throw new Error(`${path} must be a number`);
  }
  return input;
}

function nonNegativeNumberOr(input: unknown, path: string, fallback: number): number {
  return nonNegativeNumber(numberOr(input, path, fallback), path);
}

function positiveIntegerOr(input: unknown, path: string, fallback: number): number {
  return positiveInteger(numberOr(input, path, fallback), path);
}

function positiveInteger(value: number, path: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${path} must be a positive integer`);
  }
  return value;
}

function nonNegativeNumber(value: number, path: string): number {
  if (value < 0) {
    throw new Error(`${path} must be greater than or equal to 0`);
  }
  return value;
}

function optionalNumber(input: unknown, path: string): number | undefined {
  if (input === undefined || input === null) {
    return undefined;
  }
  if (typeof input !== 'number' || !Number.isFinite(input)) {
    throw new Error(`${path} must be a number`);
  }
  return input;
}

function booleanOr(input: unknown, path: string, fallback: boolean): boolean {
  if (input === undefined || input === null) {
    return fallback;
  }
  if (typeof input !== 'boolean') {
    throw new Error(`${path} must be a boolean`);
  }
  return input;
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}
