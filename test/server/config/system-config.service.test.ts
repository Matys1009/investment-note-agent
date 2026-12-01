import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppConfigService } from '../../../server/src/config/app-config.service';
import { SystemConfigService } from '../../../server/src/config/system-config.service';
import type { AppConfig } from '../../../server/src/config/types';
import { validateConfig } from '../../../server/src/config/validate-config';

class MutableConfigService {
  constructor(public config: AppConfig) {}

  replaceConfig(config: AppConfig) {
    this.config = config;
  }
}

describe('SystemConfigService', () => {
  let tempDir: string;
  let configPath: string;
  let previousConfigPath: string | undefined;
  let mutableConfig: MutableConfigService;
  let service: SystemConfigService;

  beforeEach(() => {
    previousConfigPath = process.env.CONFIG_PATH;
    tempDir = mkdtempSync(join(tmpdir(), 'system-config-test-'));
    configPath = join(tempDir, 'config.json');
    const raw = JSON.parse(readFileSync(join(process.cwd(), 'etc', 'config.test.json'), 'utf-8'));
    raw.web.https = false;
    raw.ai.llms.forEach((item: { purpose: string; apiKey: string }) => {
      item.apiKey = `${item.purpose}-existing-key`;
    });
    raw.ai.llmModelCatalog = {
      modelIds: [
        'deepseek-v4-pro',
        'deepseek-v4-flash',
        'qwen3.6-35b-a3b',
        'qwen3.6-27b',
        'qwen3-30b-a3b',
      ],
      deepseek: {
        baseUrl: 'https://deepseek.example/v1',
        apiKey: 'deepseek-environment-key',
      },
      qwen: {
        baseUrl: 'https://qwen.example/v1',
        apiKey: 'qwen-environment-key',
      },
    };
    raw.ai.embedding.apiKey = 'embedding-existing-key';
    raw.ai.reranker.apiKey = 'reranker-existing-key';
    raw.ai.asr.apiKey = 'asr-existing-key';
    writeFileSync(configPath, `${JSON.stringify(raw, null, 2)}\n`, 'utf-8');
    process.env.CONFIG_PATH = configPath;
    mutableConfig = new MutableConfigService(validateConfig(raw));
    service = new SystemConfigService(mutableConfig as unknown as AppConfigService);
  });

  afterEach(() => {
    if (previousConfigPath === undefined) delete process.env.CONFIG_PATH;
    else process.env.CONFIG_PATH = previousConfigPath;
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('never returns API keys and preserves blank secret fields on update', () => {
    const view = service.getConfig();

    expect(view.ai.llms.every((item) => item.apiKey === '' && item.apiKeyConfigured)).toBe(true);
    expect(view.ai.embedding.apiKey).toBe('');
    expect(view.ai.embedding.apiKeyConfigured).toBe(true);

    const generation = view.ai.llms.find((item) => item.purpose === 'generation')!;
    generation.model = 'updated-generation-model';
    view.retrieval.finalTopK = 7;
    view.retrieval.maxChunksPerNote = 3;
    view.ai.reranker.minNoteRelevanceScore = 0.5;
    view.ai.reranker.minChunkRelevanceScore = 0.25;
    view.chatArchiveRetrieval.finalTopK = 6;
    view.chatArchiveRetrieval.defaultLookbackDays = 14;
    view.chatArchiveRetrieval.rerankEnabled = false;
    view.chatArchiveRetrieval.minTopicRelevanceScore = 0.55;
    view.memory.summarizationIntervalSessions = 12;
    const saved = service.updateConfig(view);

    const persisted = JSON.parse(readFileSync(configPath, 'utf-8'));
    expect(persisted.ai.llms.find((item: { purpose: string }) => item.purpose === 'generation')).toMatchObject({
      model: 'updated-generation-model',
      apiKey: 'generation-existing-key',
    });
    expect(persisted.ai.embedding.apiKey).toBe('embedding-existing-key');
    expect(persisted.ai.reranker.apiKey).toBe('reranker-existing-key');
    expect(persisted.ai.reranker.minNoteRelevanceScore).toBe(0.5);
    expect(persisted.ai.reranker.minChunkRelevanceScore).toBe(0.25);
    expect(persisted.ai.asr.apiKey).toBe('asr-existing-key');
    expect(persisted.retrieval.finalTopK).toBe(7);
    expect(persisted.retrieval.maxChunksPerNote).toBe(3);
    expect(persisted.chatArchiveRetrieval.finalTopK).toBe(6);
    expect(persisted.chatArchiveRetrieval.defaultLookbackDays).toBe(14);
    expect(persisted.chatArchiveRetrieval.rerankEnabled).toBe(false);
    expect(persisted.chatArchiveRetrieval.minTopicRelevanceScore).toBe(0.55);
    expect(persisted.memory.summarizationIntervalSessions).toBe(12);
    expect(persisted.web.https).toBe(false);
    expect(saved.ai.llms.find((item) => item.purpose === 'generation')?.apiKey).toBe('');
    expect(mutableConfig.config.ai.llms.find((item) => item.purpose === 'generation')?.model)
      .toBe('updated-generation-model');
  });

  it('replaces only a secret that receives a new value', () => {
    const view = service.getConfig();
    view.ai.llms.find((item) => item.purpose === 'query-planning')!.apiKey = 'new-planning-key';

    service.updateConfig(view);

    const persisted = JSON.parse(readFileSync(configPath, 'utf-8'));
    expect(persisted.ai.llms.find((item: { purpose: string }) => item.purpose === 'query-planning').apiKey)
      .toBe('new-planning-key');
    expect(persisted.ai.llms.find((item: { purpose: string }) => item.purpose === 'generation').apiKey)
      .toBe('generation-existing-key');
  });

  it('switches managed model URL and API key from the environment-backed catalog', () => {
    const view = service.getConfig();
    const generation = view.ai.llms.find((item) => item.purpose === 'generation')!;
    generation.model = 'qwen3.6-27b';
    generation.baseUrl = 'https://untrusted.example/v1';
    generation.apiKey = 'untrusted-key';

    const saved = service.updateConfig(view);

    const persisted = JSON.parse(readFileSync(configPath, 'utf-8'));
    expect(persisted.ai.llms.find((item: { purpose: string }) => item.purpose === 'generation'))
      .toMatchObject({
        model: 'qwen3.6-27b',
        baseUrl: 'https://qwen.example/v1',
        apiKey: 'qwen-environment-key',
      });
    expect(saved.ai.llmModelOptions).toEqual(expect.arrayContaining([
      {
        id: 'deepseek-v4-pro',
        baseUrl: 'https://deepseek.example/v1',
        apiKeyConfigured: true,
      },
      {
        id: 'qwen3.6-27b',
        baseUrl: 'https://qwen.example/v1',
        apiKeyConfigured: true,
      },
    ]));
    expect(JSON.stringify(saved)).not.toContain('environment-key');
  });

  it('captures and restores the complete editable runtime configuration including secrets', () => {
    const snapshot = service.captureSnapshot();
    const view = service.getConfig();
    view.ai.llms.find((item) => item.purpose === 'generation')!.model = 'temporary-model';
    view.retrieval.finalTopK = 3;
    service.updateConfig(view);

    service.restoreSnapshot(snapshot);

    const persisted = JSON.parse(readFileSync(configPath, 'utf-8'));
    expect(persisted.ai.llms.find((item: { purpose: string }) => item.purpose === 'generation')).toMatchObject({
      model: snapshot.ai.llms.find((item) => item.purpose === 'generation')!.model,
      apiKey: 'generation-existing-key',
    });
    expect(persisted.retrieval.finalTopK).toBe(snapshot.retrieval.finalTopK);
    expect(service.captureSnapshot()).toEqual(snapshot);
  });

  it('rejects invalid strategy values without changing the file', () => {
    const before = readFileSync(configPath, 'utf-8');
    const view = service.getConfig();
    view.retrieval.finalTopK = 0;

    expect(() => service.updateConfig(view)).toThrow('retrieval.finalTopK must be a positive integer');
    expect(readFileSync(configPath, 'utf-8')).toBe(before);
  });

  it('rejects a negative reranker relevance threshold', () => {
    const before = readFileSync(configPath, 'utf-8');
    const view = service.getConfig();
    view.ai.reranker.minNoteRelevanceScore = -0.01;

    expect(() => service.updateConfig(view)).toThrow(
      'ai.reranker.minNoteRelevanceScore must be greater than or equal to 0',
    );
    expect(readFileSync(configPath, 'utf-8')).toBe(before);
  });

  it('rejects a negative history topic relevance threshold', () => {
    const before = readFileSync(configPath, 'utf-8');
    const view = service.getConfig();
    view.chatArchiveRetrieval.minTopicRelevanceScore = -0.01;

    expect(() => service.updateConfig(view)).toThrow(
      'chatArchiveRetrieval.minTopicRelevanceScore must be greater than or equal to 0',
    );
    expect(readFileSync(configPath, 'utf-8')).toBe(before);
  });

  it('rejects a non-positive per-note chunk limit', () => {
    const before = readFileSync(configPath, 'utf-8');
    const view = service.getConfig();
    view.retrieval.maxChunksPerNote = 0;

    expect(() => service.updateConfig(view)).toThrow(
      'retrieval.maxChunksPerNote must be a positive integer',
    );
    expect(readFileSync(configPath, 'utf-8')).toBe(before);
  });

  it('rejects an invalid memory summarization interval', () => {
    const before = readFileSync(configPath, 'utf-8');
    const view = service.getConfig();
    view.memory.summarizationIntervalSessions = 0;

    expect(() => service.updateConfig(view)).toThrow(
      'memory.summarizationIntervalSessions must be a positive integer',
    );
    expect(readFileSync(configPath, 'utf-8')).toBe(before);
  });

  it('persists embedding dimensions but keeps the runtime value until restart', () => {
    const originalDimensions = mutableConfig.config.ai.embedding.dimensions!;
    const view = service.getConfig();
    view.ai.embedding.dimensions = originalDimensions + 64;

    service.updateConfig(view);

    const persisted = JSON.parse(readFileSync(configPath, 'utf-8'));
    expect(persisted.ai.embedding.dimensions).toBe(originalDimensions + 64);
    expect(mutableConfig.config.ai.embedding.dimensions).toBe(originalDimensions);
    expect(service.getConfig().ai.embedding.dimensions).toBe(originalDimensions + 64);
  });
});
