export interface ServerConfig {
  host: string;
  port: number;
  nodeEnv: string;
}

export interface DatabaseConfig {
  url: string;
}

export interface StorageConfig {
  root: string;
}

export interface WebConfig {
  apiBaseUrl: string;
  devHost: string;
  devPort: number;
}

export interface LlmConfig {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  enableThinkingForward: boolean;
}

export type LlmPurpose = 'generation' | 'evaluation' | 'query-planning';

export interface PurposeLlmConfig extends LlmConfig {
  purpose: LlmPurpose;
}

export interface LlmModelEndpointConfig {
  baseUrl: string;
  apiKey: string;
}

export interface LlmModelCatalogConfig {
  modelIds: string[];
  deepseek: LlmModelEndpointConfig;
  qwen: LlmModelEndpointConfig;
}

export interface EmbeddingConfig {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  batchSize: number;
  dimensions?: number;
}

export interface RerankerConfig {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  topN: number;
  minNoteRelevanceScore: number;
  minChunkRelevanceScore: number;
}

export interface RetrievalConfig {
  maxVectorDistance?: number;
  keywordTopK: number;
  vectorTopK: number;
  fusionTopK: number;
  finalTopK: number;
  maxChunksPerNote: number;
  rrfK: number;
  candidateNoteLimit: number;
}

export interface ChatArchiveRetrievalConfig {
  maxVectorDistance?: number;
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
}

export interface OfflineLlmQueueConfig {
  concurrency: number;
  minIntervalMs: number;
  maxQueueSize: number;
}

export interface MemoryConfig {
  summarizationIntervalSessions: number;
}

export interface AsrConfig {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  sampleRate: number;
  audioFormat: string;
  maxSessionSeconds: number;
}

export interface AiConfig {
  llms: PurposeLlmConfig[];
  llmModelCatalog: LlmModelCatalogConfig;
  embedding: EmbeddingConfig;
  reranker: RerankerConfig;
  asr: AsrConfig;
}

export interface AppConfig {
  server: ServerConfig;
  database: DatabaseConfig;
  storage: StorageConfig;
  web: WebConfig;
  ai: AiConfig;
  retrieval: RetrievalConfig;
  chatArchiveRetrieval: ChatArchiveRetrievalConfig;
  memory: MemoryConfig;
  offlineLlmQueue: OfflineLlmQueueConfig;
}
