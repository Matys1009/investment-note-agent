import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SystemConfigPage } from '@/pages/SystemConfigPage';
import type { SystemConfig } from '@/api/system-config';
import { renderWithRouter } from '../test-utils';

function configFixture(): SystemConfig {
  const llmBase = {
    provider: 'llm-gateway',
    baseUrl: 'https://llm.example/anthropic',
    apiKey: '',
    apiKeyConfigured: true,
    model: 'model-a',
    timeoutMs: 120_000,
    enableThinkingForward: false,
  };
  return {
    ai: {
      llmModelOptions: [],
      llms: [
        { ...llmBase, purpose: 'generation' },
        { ...llmBase, purpose: 'evaluation' },
        { ...llmBase, purpose: 'query-planning' },
      ],
      embedding: {
        provider: 'qwen',
        baseUrl: 'https://embedding.example/v1',
        apiKey: '',
        apiKeyConfigured: true,
        model: 'embedding-model',
        timeoutMs: 60_000,
        batchSize: 10,
        dimensions: 2048,
      },
      reranker: {
        provider: 'qwen',
        baseUrl: 'https://reranker.example/v1',
        apiKey: '',
        apiKeyConfigured: true,
        model: 'reranker-model',
        timeoutMs: 60_000,
        topN: 10,
        minNoteRelevanceScore: 0.45,
        minChunkRelevanceScore: 0.3,
      },
      asr: {
        provider: 'aliyun',
        baseUrl: 'wss://asr.example/ws',
        apiKey: '',
        apiKeyConfigured: true,
        model: 'asr-model',
        sampleRate: 16_000,
        audioFormat: 'pcm',
        maxSessionSeconds: 3_600,
      },
    },
    retrieval: {
      maxVectorDistance: 1,
      keywordTopK: 30,
      vectorTopK: 30,
      fusionTopK: 30,
      finalTopK: 10,
      maxChunksPerNote: 4,
      rrfK: 60,
      candidateNoteLimit: 500,
    },
    chatArchiveRetrieval: {
      maxVectorDistance: 1,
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
    },
    memory: {
      summarizationIntervalSessions: 20,
    },
    restartRequiredFields: ['ai.embedding.dimensions'],
  };
}

describe('SystemConfigPage', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('loads redacted configuration and saves edited model settings', async () => {
    const fixture = configFixture();
    globalThis.fetch = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ...fixture,
            ai: body.ai,
            retrieval: body.retrieval,
            chatArchiveRetrieval: body.chatArchiveRetrieval,
            memory: body.memory,
          }),
        } as Response;
      }
      return { ok: true, status: 200, json: async () => fixture } as Response;
    });

    renderWithRouter(<SystemConfigPage />, { route: '/system/config' });

    const generationTitle = await screen.findByText('答案生成');
    const generationCard = generationTitle.closest('.config-card');
    expect(generationCard).not.toBeNull();
    expect(within(generationCard as HTMLElement).getByPlaceholderText('••••••••••••'))
      .toHaveValue('');

    fireEvent.change(within(generationCard as HTMLElement).getByLabelText('模型 ID'), {
      target: { value: 'updated-answer-model' },
    });
    fireEvent.change(screen.getByLabelText(/单篇笔记片段上限/), {
      target: { value: '3' },
    });
    fireEvent.change(screen.getByLabelText(/归纳间隔/), {
      target: { value: '12' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存配置' }));

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));
    const putCall = vi.mocked(globalThis.fetch).mock.calls[1];
    const body = JSON.parse(String((putCall[1] as RequestInit).body));
    expect(body.ai.llms.find((item: { purpose: string }) => item.purpose === 'generation')).toMatchObject({
      model: 'updated-answer-model',
      apiKey: '',
    });
    expect(body.retrieval.maxChunksPerNote).toBe(3);
    expect(body.memory.summarizationIntervalSessions).toBe(12);
    expect(await screen.findByText('配置已保存，后续新请求将使用最新参数。')).toBeInTheDocument();
    expect(within(generationCard as HTMLElement).getByPlaceholderText('••••••••••••')).toHaveValue('');
  });

  it('shows all requested configuration groups', async () => {
    const fixture = configFixture();
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => fixture,
    } as Response);

    renderWithRouter(<SystemConfigPage />, { route: '/system/config' });

    expect(await screen.findByRole('heading', { name: '大模型' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Embedding' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Reranker' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'ASR' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'RAG 检索策略' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '历史会话检索策略' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '记忆归纳' })).toBeInTheDocument();
    expect(screen.getByLabelText(/笔记相关度阈值/)).toHaveValue(0.45);
    expect(screen.getByLabelText(/片段相关度阈值/)).toHaveValue(0.3);
    expect(screen.getByLabelText(/单篇笔记片段上限/)).toHaveValue(4);
    expect(screen.getByLabelText('启用历史主题精排')).toBeChecked();
    expect(screen.getByLabelText(/历史主题相关度阈值/)).toHaveValue(0.4);
    expect(screen.getByLabelText(/归纳间隔/)).toHaveValue(20);
    expect(screen.getByText('修改后需要重启服务并重建向量索引。')).toBeInTheDocument();
    expect(screen.queryByText('API Key 不会明文显示；输入新值才会覆盖，留空保持原值。')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Provider')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('候选笔记上限')).not.toBeInTheDocument();
    expect(screen.queryByText('转发 Thinking 内容')).not.toBeInTheDocument();
  });

  it('switches a managed model together with its environment-backed URL and key state', async () => {
    const fixture = configFixture();
    fixture.ai.llmModelOptions = [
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
    ];
    globalThis.fetch = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        return {
          ok: true,
          status: 200,
          json: async () => ({ ...fixture, ai: body.ai }),
        } as Response;
      }
      return { ok: true, status: 200, json: async () => fixture } as Response;
    });

    renderWithRouter(<SystemConfigPage />, { route: '/system/config' });

    const generationCard = (await screen.findByText('答案生成')).closest('.config-card') as HTMLElement;
    fireEvent.change(within(generationCard).getByLabelText('模型 ID'), {
      target: { value: 'qwen3.6-27b' },
    });

    expect(within(generationCard).getByLabelText('Base URL')).toHaveValue('https://qwen.example/v1');
    expect(within(generationCard).getByLabelText('Base URL')).toBeDisabled();
    expect(within(generationCard).getByPlaceholderText('••••••••••••')).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: '保存配置' }));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));
    const requestBody = JSON.parse(String((vi.mocked(globalThis.fetch).mock.calls[1][1] as RequestInit).body));
    expect(requestBody.ai.llms.find((item: { purpose: string }) => item.purpose === 'generation'))
      .toMatchObject({
        model: 'qwen3.6-27b',
        baseUrl: 'https://qwen.example/v1',
        apiKey: '',
      });
  });

  it('places runtime configuration before dataset versions in the system navigation', async () => {
    const fixture = configFixture();
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => fixture,
    } as Response);

    renderWithRouter(<SystemConfigPage />, { route: '/system/config' });

    const navigation = screen.getByRole('navigation', { name: '系统管理栏目' });
    const links = within(navigation).getAllByRole('link');
    expect(links.map((link) => link.textContent?.trim())).toEqual(['运行配置', '数据版本']);
    expect(links[0]).toHaveClass('active');
  });

  it('replaces a newly saved API key with a mask in the browser', async () => {
    const fixture = configFixture();
    const generation = fixture.ai.llms.find((item) => item.purpose === 'generation')!;
    generation.apiKeyConfigured = false;
    globalThis.fetch = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        const savedGeneration = body.ai.llms.find((item: { purpose: string }) => item.purpose === 'generation');
        savedGeneration.apiKey = '';
        savedGeneration.apiKeyConfigured = true;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ...fixture,
            ai: body.ai,
            retrieval: body.retrieval,
            chatArchiveRetrieval: body.chatArchiveRetrieval,
            memory: body.memory,
          }),
        } as Response;
      }
      return { ok: true, status: 200, json: async () => fixture } as Response;
    });

    renderWithRouter(<SystemConfigPage />, { route: '/system/config' });

    const generationCard = (await screen.findByText('答案生成')).closest('.config-card') as HTMLElement;
    const keyInput = within(generationCard).getByPlaceholderText('请输入 API Key');
    fireEvent.change(keyInput, { target: { value: 'new-secret-key' } });
    fireEvent.click(screen.getByRole('button', { name: '保存配置' }));

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));
    const requestBody = JSON.parse(String((vi.mocked(globalThis.fetch).mock.calls[1][1] as RequestInit).body));
    expect(requestBody.ai.llms.find((item: { purpose: string }) => item.purpose === 'generation').apiKey)
      .toBe('new-secret-key');
    expect(await within(generationCard).findByPlaceholderText('••••••••••••')).toHaveValue('');
    expect(screen.queryByDisplayValue('new-secret-key')).not.toBeInTheDocument();
  });
});
