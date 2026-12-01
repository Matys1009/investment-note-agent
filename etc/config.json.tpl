{
  "server": {
    "host": "0.0.0.0",
    "port": 3000,
    "nodeEnv": "development"
  },
  "database": {
    "url": "./storage/app.db"
  },
  "storage": {
    "root": "./storage"
  },
  "web": {
    "apiBaseUrl": "/api",
    "devHost": "0.0.0.0",
    "devPort": 5173,
    "https": true
  },
  "ai": {
    "llms": [
      {
        "purpose": "generation",
        "provider": "llm-gateway",
        "baseUrl": "${AI_LLM_GENERATION_BASE_URL}",
        "apiKey": "${AI_LLM_GENERATION_API_KEY}",
        "model": "${AI_LLM_GENERATION_MODEL}",
        "timeoutMs": 600000,
        "enableThinkingForward": false
      },
      {
        "purpose": "evaluation",
        "provider": "llm-gateway",
        "baseUrl": "${AI_LLM_EVALUATION_BASE_URL}",
        "apiKey": "${AI_LLM_EVALUATION_API_KEY}",
        "model": "${AI_LLM_EVALUATION_MODEL}",
        "timeoutMs": 120000,
        "enableThinkingForward": false
      },
      {
        "purpose": "query-planning",
        "provider": "llm-gateway",
        "baseUrl": "${AI_LLM_QUERY_PLANNING_BASE_URL}",
        "apiKey": "${AI_LLM_QUERY_PLANNING_API_KEY}",
        "model": "${AI_LLM_QUERY_PLANNING_MODEL}",
        "timeoutMs": 120000,
        "enableThinkingForward": false
      }
    ],
    "llmModelCatalog": {
      "modelIds": "${AI_LLM_SELECTABLE_MODEL_IDS}",
      "deepseek": {
        "baseUrl": "${AI_LLM_DEEPSEEK_BASE_URL}",
        "apiKey": "${AI_LLM_DEEPSEEK_API_KEY}"
      },
      "qwen": {
        "baseUrl": "${AI_LLM_QWEN_BASE_URL}",
        "apiKey": "${AI_LLM_QWEN_API_KEY}"
      }
    },
    "embedding": {
      "provider": "llm-gateway",
      "baseUrl": "${AI_EMBEDDING_BASE_URL}",
      "apiKey": "${AI_EMBEDDING_API_KEY}",
      "model": "${AI_EMBEDDING_MODEL}",
      "timeoutMs": 60000,
      "batchSize": 10,
      "dimensions": 2048
    },
    "reranker": {
      "provider": "llm-gateway",
      "baseUrl": "${AI_RERANKER_BASE_URL}",
      "apiKey": "${AI_RERANKER_API_KEY}",
      "model": "${AI_RERANKER_MODEL}",
      "timeoutMs": 60000,
      "topN": 10,
      "minNoteRelevanceScore": 0.3,
      "minChunkRelevanceScore": 0.2
    },
    "asr": {
      "provider": "llm-gateway",
      "baseUrl": "${AI_ASR_BASE_URL}",
      "apiKey": "${AI_ASR_API_KEY}",
      "model": "${AI_ASR_MODEL}",
      "sampleRate": 16000,
      "audioFormat": "pcm",
      "maxSessionSeconds": 3600
    }
  },
  "retrieval": {
    "keywordTopK": 30,
    "vectorTopK": 30,
    "fusionTopK": 30,
    "finalTopK": 10,
    "maxChunksPerNote": 3,
    "rrfK": 60,
    "candidateNoteLimit": 500,
    "maxVectorDistance": 1
  },
  "chatArchiveRetrieval": {
    "maxVectorDistance": 1,
    "rerankEnabled": true,
    "minTopicRelevanceScore": 0.35,
    "keywordTopK": 30,
    "topicVectorTopK": 30,
    "summaryVectorTopK": 30,
    "fusionTopK": 30,
    "finalTopK": 10,
    "rrfK": 60,
    "candidateTopicLimit": 500,
    "defaultLookbackDays": 7
  },
  "memory": {
    "summarizationIntervalSessions": 5
  },
  "offlineLlmQueue": {
    "concurrency": 1,
    "minIntervalMs": 1000,
    "maxQueueSize": 1000
  }
}
