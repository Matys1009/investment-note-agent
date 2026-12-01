import { describe, expect, it } from 'vitest';
import { validateConfig } from '../../../server/src/config/validate-config';

function validConfig() {
  const llm = {
    provider: 'mock',
    baseUrl: '',
    apiKey: '',
    timeoutMs: 1_000,
    enableThinkingForward: false,
  };

  return {
    server: {},
    database: {},
    storage: {},
    web: {},
    ai: {
      llms: [
        { ...llm, purpose: 'generation', model: 'generation-model' },
        { ...llm, purpose: 'evaluation', model: 'evaluation-model' },
        { ...llm, purpose: 'query-planning', model: 'planning-model' },
      ],
      embedding: { provider: 'mock' },
      reranker: { provider: 'mock' },
      asr: { provider: 'mock' },
    },
  };
}

describe('validateConfig LLM purposes', () => {
  it('accepts exactly one config for each LLM purpose', () => {
    const config = validateConfig(validConfig());

    expect(config.ai.llms.map((item) => [item.purpose, item.model])).toEqual([
      ['generation', 'generation-model'],
      ['evaluation', 'evaluation-model'],
      ['query-planning', 'planning-model'],
    ]);
    expect(config.ai.reranker.minNoteRelevanceScore).toBe(0.45);
    expect(config.ai.reranker.minChunkRelevanceScore).toBe(0.3);
    expect(config.chatArchiveRetrieval.rerankEnabled).toBe(true);
    expect(config.chatArchiveRetrieval.minTopicRelevanceScore).toBe(0.4);
    expect(config.memory.summarizationIntervalSessions).toBe(20);
  });

  it('rejects a missing LLM purpose', () => {
    const input = validConfig();
    input.ai.llms = input.ai.llms.filter((item) => item.purpose !== 'query-planning');

    expect(() => validateConfig(input)).toThrow(
      'ai.llms must contain exactly one query-planning config',
    );
  });

  it('rejects duplicate LLM purposes', () => {
    const input = validConfig();
    input.ai.llms.push({ ...input.ai.llms[0], model: 'duplicate-generation-model' });

    expect(() => validateConfig(input)).toThrow(
      'ai.llms must contain exactly one generation config',
    );
  });

  it('parses the environment-backed LLM model catalog', () => {
    const input = validConfig();
    input.ai.llms[0].model = 'deepseek-v4-pro';
    Object.assign(input.ai, {
      llmModelCatalog: {
        modelIds: 'deepseek-v4-pro, deepseek-v4-flash, qwen3.6-27b',
        deepseek: {
          baseUrl: 'https://deepseek.example/v1/',
          apiKey: 'deepseek-key',
        },
        qwen: {
          baseUrl: 'https://qwen.example/v1/',
          apiKey: 'qwen-key',
        },
      },
    });

    const config = validateConfig(input);
    expect(config.ai.llmModelCatalog).toEqual({
      modelIds: ['deepseek-v4-pro', 'deepseek-v4-flash', 'qwen3.6-27b'],
      deepseek: {
        baseUrl: 'https://deepseek.example/v1',
        apiKey: 'deepseek-key',
      },
      qwen: {
        baseUrl: 'https://qwen.example/v1',
        apiKey: 'qwen-key',
      },
    });
    expect(config.ai.llms[0]).toMatchObject({
      model: 'deepseek-v4-pro',
      baseUrl: 'https://deepseek.example/v1',
      apiKey: 'deepseek-key',
    });
  });

  it('rejects duplicate or unsupported managed model IDs', () => {
    const input = validConfig();
    Object.assign(input.ai, {
      llmModelCatalog: {
        modelIds: 'deepseek-v4-pro,deepseek-v4-pro',
        deepseek: { baseUrl: 'https://deepseek.example', apiKey: 'key' },
        qwen: { baseUrl: 'https://qwen.example', apiKey: 'key' },
      },
    });
    expect(() => validateConfig(input)).toThrow(
      'ai.llmModelCatalog.modelIds must not contain duplicate model IDs',
    );

    (input.ai as Record<string, any>).llmModelCatalog.modelIds = 'existing-other-model';
    expect(() => validateConfig(input)).toThrow(
      'ai.llmModelCatalog.modelIds contains unsupported model ID: existing-other-model',
    );
  });

  it('validates the memory summarization interval', () => {
    const input = validConfig();
    Object.assign(input, { memory: { summarizationIntervalSessions: 12 } });
    expect(validateConfig(input).memory.summarizationIntervalSessions).toBe(12);

    Object.assign(input, { memory: { summarizationIntervalSessions: 0 } });
    expect(() => validateConfig(input)).toThrow(
      'memory.summarizationIntervalSessions must be a positive integer',
    );

    Object.assign(input, { memory: { summarizationIntervalSessions: 201 } });
    expect(() => validateConfig(input)).toThrow(
      'memory.summarizationIntervalSessions must be less than or equal to 200',
    );
  });
});
