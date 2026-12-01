declare const __API_BASE_URL__: string;
const API_BASE = __API_BASE_URL__;

export type LlmPurpose = 'generation' | 'evaluation' | 'query-planning';

export interface EditableLlmConfig {
  purpose: LlmPurpose;
  provider: string;
  baseUrl: string;
  apiKey: string;
  apiKeyConfigured: boolean;
  model: string;
  timeoutMs: number;
  enableThinkingForward: boolean;
}

export interface SystemConfig {
  ai: {
    llmModelOptions: Array<{
      id: string;
      baseUrl: string;
      apiKeyConfigured: boolean;
    }>;
    llms: EditableLlmConfig[];
    embedding: {
      provider: string;
      baseUrl: string;
      apiKey: string;
      apiKeyConfigured: boolean;
      model: string;
      timeoutMs: number;
      batchSize: number;
      dimensions: number | null;
    };
    reranker: {
      provider: string;
      baseUrl: string;
      apiKey: string;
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
      apiKey: string;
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

async function request<T>(init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}/system-config`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { message?: string } | null;
    throw new Error(body?.message || `配置请求失败（${response.status}）`);
  }
  return response.json() as Promise<T>;
}

export function fetchSystemConfig(): Promise<SystemConfig> {
  return request<SystemConfig>();
}

export function updateSystemConfig(config: SystemConfig): Promise<SystemConfig> {
  return request<SystemConfig>({
    method: 'PUT',
    body: JSON.stringify({
      ai: config.ai,
      retrieval: config.retrieval,
      chatArchiveRetrieval: config.chatArchiveRetrieval,
      memory: config.memory,
    }),
  });
}
