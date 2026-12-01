import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../server/src/app.module';
import { getDatabase, initializeDatabase, resetDatabaseForTesting } from '../../server/src/store/database';
import { resetSqliteVecStatus } from '../../server/src/store/sqlite-vec';
import { AppConfigService } from '../../server/src/config/app-config.service';
import {
  LlmCompleteOptions,
  LlmGatewayService,
  LlmStreamRequest,
} from '../../server/src/ai/llm-gateway.service';
import { EmbeddingService } from '../../server/src/ai/embedding.service';
import { RerankerService } from '../../server/src/ai/reranker.service';
import { SkillLoader } from '../../server/src/services/skill-loader.service';
import { NoteIndexService } from '../../server/src/services/note-index.service';
import { NoteMutationCoordinatorService } from '../../server/src/services/note-mutation-coordinator.service';
import { ChatArchiveService } from '../../server/src/services/chat-archive.service';
import { MemoryService } from '../../server/src/services/memory.service';
import * as express from 'express';
import * as path from 'node:path';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { loadConfig } from '../../server/src/config/loader';

type MockCall = {
  kind: 'complete' | 'stream' | 'embed' | 'embedQuery' | 'rerank';
  purpose?: string;
  payload: unknown;
};

const mockCalls: MockCall[] = [];
const mockControl = {
  failMemoryExtraction: false,
  failGeneration: false,
};

function requestText(request: LlmStreamRequest): string {
  return request.messages.map((item) => stringifyMessageContent(item.content)).join('\n');
}

function xmlValue(text: string, tag: string): string {
  return text.match(new RegExp(`<${tag}(?:\\s[^>]*)?>\\s*[\\s\\S]*?：\\s*\\n([\\s\\S]*?)\\n</${tag}>`))?.[1]?.trim() ?? '';
}

function memoryExtractionResult(request: LlmStreamRequest): string {
  if (mockControl.failMemoryExtraction) throw new Error('E2E injected memory extraction failure');
  const text = requestText(request);
  const query = xmlValue(text, 'user_query');
  const rawItems = xmlValue(text, 'current_memory_items');
  const items = JSON.parse(rawItems || '[]') as Array<{
    memory_id: string;
    category: string;
    content: string;
  }>;
  const riskPreference = items.find((item) => item.content.includes('先讲风险'));

  if (/忘记.*先讲风险/.test(query) && riskPreference) {
    return JSON.stringify({ operations: [{ operation: 'delete', memory_id: riskPreference.memory_id }] });
  }
  if (/把那个改成先讲结论/.test(query) && items.length === 1) {
    return JSON.stringify({
      operations: [{
        operation: 'update',
        memory_id: items[0].memory_id,
        category: items[0].category,
        content: '分析股票时先讲结论',
      }],
    });
  }
  if (/以后.*先讲风险/.test(query) && !riskPreference) {
    return JSON.stringify({
      operations: [{
        operation: 'add',
        category: 'analysis_preference',
        content: '分析股票时先讲风险',
      }],
    });
  }
  if (/长期关注创新药/.test(query)) {
    return JSON.stringify({
      operations: [{
        operation: 'add',
        category: 'long_term_interest',
        content: '长期关注创新药出海',
      }],
    });
  }
  return JSON.stringify({ operations: [] });
}

function chatTopicExtractionResult(request: LlmStreamRequest): string {
  const rounds = JSON.parse(xmlValue(requestText(request), 'conversation_rounds') || '[]') as Array<{
    query_id: string;
    user: string;
    assistant: string;
  }>;
  return JSON.stringify({
    session_title: rounds[0]?.user?.slice(0, 40) || '历史会话',
    topics: rounds.map((round, index) => ({
      title: round.user.slice(0, 60) || `历史话题 ${index + 1}`,
      query_ids: [round.query_id],
      summary: `用户曾经说：${round.user}；助手当时回复：${round.assistant}`,
    })),
  });
}

function mockEmbeddingFor(text: string): number[] {
  void text;
  return new Array(128).fill(0.1);
}

function stringifyMessageContent(content: LlmStreamRequest['messages'][number]['content']): string {
  return typeof content === 'string'
    ? content
    : content.map((item) => item.text).join('\n');
}

class MockLlmGateway {
  async complete(request: LlmStreamRequest, options?: LlmCompleteOptions): Promise<string> {
    mockCalls.push({ kind: 'complete', purpose: options?.purpose, payload: request });
    if (options?.purpose === 'memory-extraction') return memoryExtractionResult(request);
    if (options?.purpose === 'chat-topic-extraction') return chatTopicExtractionResult(request);
    if (options?.purpose === 'query-planning') {
      const prompt = request.messages.map((item) => stringifyMessageContent(item.content)).join('\n');
      const legacyQuestion = prompt.match(
        /## 用户 Query\s*\n([\s\S]*?)\n\n## 前端笔记范围状态/,
      )?.[1]?.trim();
      const question = xmlValue(prompt, 'user_query')
        || legacyQuestion
        || prompt.split('\n').at(-1)?.trim()
        || '';
      const hasFrontendScope = /<scope_source>[\s\S]*\nfrontend_scope\n<\/scope_source>/.test(prompt)
        || /## 前端笔记范围状态\s*\nfrontend_scope/.test(prompt);
      const knowledgeUse = hasFrontendScope
        || /笔记|(?:我的|我保存|我导入|个人)(?:记录|研报|资料)|(?:记录|研报|资料)(?:里|中|内容)/.test(question);
      const chatArchiveUse = /(?:聊过|讨论过|我问过|问过你|你说过|之前聊|以前聊|历史对话|过去的对话|上次那个|上回那个)/.test(question);
      const onlyStructuredTime = /(?:最近|近|过去)\s*(?:一|1|七|7)\s*(?:个)?\s*(?:天|日|周|星期)/.test(question)
        && /(?:整理|汇总|总结)/.test(question);
      const dateRange = question.match(/(20\d{2}-\d{2}-\d{2})\s*(?:到|至|~|～)\s*(20\d{2}-\d{2}-\d{2})/);
      const eventTypes = /编辑过|更新过/.test(question) ? ['update'] : [];
      return JSON.stringify({
        knowledge_base: {
          use: knowledgeUse,
          structured_filters: {
            title: '',
            created_at_start: '',
            created_at_end: '',
            tags: [],
            event_types: eventTypes,
            event_time_start: dateRange?.[1] ?? '',
            event_time_end: dateRange?.[2] ?? '',
          },
          retrieval_query: onlyStructuredTime ? '' : question,
        },
        chat_archive: {
          use: chatArchiveUse,
          created_at_start: dateRange?.[1] ?? '',
          created_at_end: dateRange?.[2] ?? '',
          retrieval_query: chatArchiveUse ? question : '',
        },
      });
    }
    if (options?.purpose === 'assistant-answer-note-metadata') {
      return JSON.stringify({ title: '投资助手回答摘录', tags: ['AI问答', '投资笔记'] });
    }
    if (options?.purpose?.startsWith('evaluation-judge-batch')) {
      const prompt = request.messages.map((item) => stringifyMessageContent(item.content)).join('\n');
      const metricNames = [
        'faithfulness',
        'responseRelevancy',
        'contextPrecision',
        'contextRecall',
        'answerAccuracy',
        'semanticSimilarity',
        'noiseSensitivity',
      ].filter((metric) => prompt.includes(metric));
      return JSON.stringify({
        scores: Object.fromEntries(metricNames.map((metric) => [metric, {
          score: 0.9,
          reason: `${metric} mock score`,
          details: {},
        }])),
      });
    }
    if (options?.purpose?.startsWith('evaluation-judge')) {
      return JSON.stringify({ score: 0.9, reason: 'mock score', details: {} });
    }
    return JSON.stringify({
      title: '语音投资笔记',
      tags: ['语音', '投资'],
      contentMarkdown: '这是经过 AI 润色后的语音投资笔记正文。',
    });
  }

  async *stream(request: LlmStreamRequest): AsyncGenerator<unknown, void, unknown> {
    mockCalls.push({ kind: 'stream', payload: request });
    if (mockControl.failGeneration) {
      yield { type: 'error', error: 'E2E injected generation failure' };
      return;
    }
    const allText = [
      ...(request.system ?? []).map((item) => item.text),
      ...request.messages.map((item) => stringifyMessageContent(item.content)),
    ].join('\n');
    const hasKnowledge = !/<knowledge_base_notes>\s*\n这是系统为本轮召回的个人知识库笔记：\s*\n无\s*\n<\/knowledge_base_notes>/.test(allText);
    const hasChunks = /#### 片段 \[\d+-\d+\]/.test(allText);
    const hasValueSkill = /巴菲特|芒格|安全边际|长期价值/.test(allText);
    const answer = hasKnowledge
      ? `${hasValueSkill ? '从长期价值、商业质量和安全边际看，' : ''}模拟回答${hasChunks ? '[1-1]' : '[1]'}`
      : '知识库中没有找到可支持该问题的资料。';
    yield { type: 'delta', delta: answer, index: 0, contentType: 'text' };
    yield { type: 'done' };
  }
}

class MockEmbeddingService {
  async embed(texts: string[]): Promise<number[][]> {
    mockCalls.push({ kind: 'embed', payload: texts });
    return texts.map(mockEmbeddingFor);
  }
  async embedDocuments(documents: Array<{ id: string; text: string }>): Promise<Array<{ id: string; embedding: number[] }>> {
    const embeddings = await this.embed(documents.map((item) => item.text));
    return documents.map((item, index) => ({ id: item.id, embedding: embeddings[index] }));
  }
  async embedQuery(text: string): Promise<number[]> {
    mockCalls.push({ kind: 'embedQuery', payload: text });
    return new Array(128).fill(0.1);
  }
}

class MockRerankerService {
  async rerank(query: string, documents: { id: string; text: string }[]): Promise<{ id: string; index: number; score: number; text: string }[]> {
    mockCalls.push({ kind: 'rerank', payload: { query, documents } });
    return documents.map((doc, index) => ({ id: doc.id, index, score: 1, text: doc.text }));
  }
}

function resetE2eDatabase(): void {
  const database = getDatabase();
  database.pragma('foreign_keys = OFF');
  database.transaction(() => {
    for (const table of [
      'evaluation_results',
      'evaluation_runs',
      'evaluation_case_executions',
      'evaluation_cases',
      'memory_summarization_runs',
      'memory_extraction_runs',
      'memory_operations',
      'memory_items',
      'user_profiles',
      'chat_session_topic_fts',
      'vec_chat_session_topic_summaries',
      'vec_chat_session_topics',
      'chat_session_topics',
      'chat_messages',
      'chat_sessions',
      'research_topics',
      'dataset_version_switches',
      'dataset_versions',
      'note_versions',
      'note_fts',
      'note_index_status',
      'note_chunks',
      'vec_chunks',
      'notes',
    ]) {
      try {
        database.prepare(`DELETE FROM ${table}`).run();
      } catch {
        // sqlite-vec can be unavailable in some local environments.
      }
    }
  })();
  database.pragma('foreign_keys = ON');
  mockCalls.length = 0;
  mockControl.failMemoryExtraction = false;
  mockControl.failGeneration = false;
}

async function bootstrap() {
  const tempDir = mkdtempSync(path.join(tmpdir(), 'inv-note-e2e-'));
  mkdirSync(path.join(tempDir, 'audio'), { recursive: true });
  const tempConfigPath = path.join(tempDir, 'config.test.json');
  copyFileSync(path.resolve('etc/config.test.json'), tempConfigPath);
  process.env.CONFIG_PATH = tempConfigPath;
  const dbPath = path.join(tempDir, 'app.db');
  let testConfig = loadConfig(process.env.CONFIG_PATH);

  resetDatabaseForTesting();
  resetSqliteVecStatus();
  initializeDatabase(dbPath, 128);

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(AppConfigService)
    .useValue({
      get config() { return testConfig; },
      port: 3000,
      host: '0.0.0.0',
      nodeEnv: 'test',
      databaseUrl: dbPath,
      storageRoot: tempDir,
      getLlmConfig: () => testConfig.ai.llms.find((item) => item.purpose === 'generation')!,
      getEvaluationLlmConfig: () => testConfig.ai.llms.find((item) => item.purpose === 'evaluation')!,
      getQueryPlanningLlmConfig: () => testConfig.ai.llms.find((item) => item.purpose === 'query-planning')!,
      getEmbeddingConfig: () => testConfig.ai.embedding,
      getRerankerConfig: () => testConfig.ai.reranker,
      getAsrConfig: () => testConfig.ai.asr,
      getRetrievalConfig: () => testConfig.retrieval,
      getChatArchiveRetrievalConfig: () => testConfig.chatArchiveRetrieval,
      getOfflineLlmQueueConfig: () => testConfig.offlineLlmQueue,
      replaceConfig: (nextConfig: typeof testConfig) => {
        testConfig = nextConfig;
      },
    } as unknown as AppConfigService)
    .overrideProvider(LlmGatewayService)
    .useValue(new MockLlmGateway() as unknown as LlmGatewayService)
    .overrideProvider(EmbeddingService)
    .useValue(new MockEmbeddingService() as unknown as EmbeddingService)
    .overrideProvider(RerankerService)
    .useValue(new MockRerankerService() as unknown as RerankerService)
    .compile();

  const app = moduleRef.createNestApplication();
  app.enableCors();
  app.setGlobalPrefix('api');
  app.use('/audio', express.static(path.resolve(tempDir, 'audio')));
  app.use('/api/audio', express.static(path.resolve(tempDir, 'audio')));
  const expressApp = app.getHttpAdapter().getInstance() as express.Express;
  const noteIndexService = app.get(NoteIndexService);
  const mutationCoordinator = app.get(NoteMutationCoordinatorService);
  const chatArchiveService = app.get(ChatArchiveService);
  const memoryService = app.get(MemoryService);
  expressApp.post('/__e2e/reset', async (_request, response, next) => {
    try {
      await noteIndexService.waitForIdle();
      await mutationCoordinator.runExclusive(() => resetE2eDatabase());
      response.json({ success: true });
    } catch (error) {
      next(error);
    }
  });
  expressApp.get('/__e2e/state', (_request, response) => {
    response.json({ calls: mockCalls });
  });
  expressApp.post('/__e2e/control', (request, response) => {
    const body = (request.body ?? {}) as Partial<typeof mockControl>;
    const failMemoryExtraction = typeof body.failMemoryExtraction === 'boolean'
      ? body.failMemoryExtraction
      : request.query.failMemoryExtraction === 'true'
        ? true
        : request.query.failMemoryExtraction === 'false'
          ? false
          : undefined;
    const failGeneration = typeof body.failGeneration === 'boolean'
      ? body.failGeneration
      : request.query.failGeneration === 'true'
        ? true
        : request.query.failGeneration === 'false'
          ? false
          : undefined;
    if (typeof failMemoryExtraction === 'boolean') {
      mockControl.failMemoryExtraction = failMemoryExtraction;
    }
    if (typeof failGeneration === 'boolean') {
      mockControl.failGeneration = failGeneration;
    }
    response.json({ ...mockControl });
  });
  expressApp.post('/__e2e/wait', async (_request, response, next) => {
    try {
      await noteIndexService.waitForIdle();
      await memoryService.waitForRealtimeIdle();
      await chatArchiveService.waitForIndexIdle();
      response.json({ success: true });
    } catch (error) {
      next(error);
    }
  });
  await app.listen(3000, '0.0.0.0');

  const skillLoader = app.get(SkillLoader);
  skillLoader.load();

  const shutdown = async () => {
    await app.close();
    resetDatabaseForTesting();
    rmSync(tempDir, { recursive: true, force: true });
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());

  console.log('E2E test server listening on http://0.0.0.0:3000');
}

void bootstrap();
