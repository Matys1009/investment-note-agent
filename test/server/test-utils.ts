import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { AppModule } from '../../server/src/app.module';
import { AppConfigService } from '../../server/src/config/app-config.service';
import { initializeDatabase, resetDatabaseForTesting } from '../../server/src/store/database';
import { resetSqliteVecStatus } from '../../server/src/store/sqlite-vec';
import {
  LlmCompleteOptions,
  LlmGatewayService,
  LlmStreamEvent,
  LlmStreamRequest,
} from '../../server/src/ai/llm-gateway.service';
import type { AppConfig } from '../../server/src/config/types';
import { EmbeddingService } from '../../server/src/ai/embedding.service';
import { RerankerService } from '../../server/src/ai/reranker.service';
import { NoteService } from '../../server/src/services/note.service';
import { NoteIndexService } from '../../server/src/services/note-index.service';
import { CreateNoteDto } from '../../server/src/api/dto/note.dto';
import { NoteRecord } from '../../server/src/store/note.store';
import { ChatArchiveService } from '../../server/src/services/chat-archive.service';
import { MemoryService } from '../../server/src/services/memory.service';
import { OfflineLlmTaskQueueService } from '../../server/src/services/offline-llm-task-queue.service';

export interface TestAppContext {
  app: INestApplication;
  tempDir: string;
  mockLlm: MockLlmGateway;
  mockEmbedding: MockEmbeddingService;
  mockReranker: MockRerankerService;
}

export class MockLlmGateway {
  private completeHandlers: Array<(request: LlmStreamRequest, options: LlmCompleteOptions) => string | Promise<string>> = [];
  private streamHandlers: Array<(request: LlmStreamRequest) => LlmStreamEvent[] | AsyncGenerator<LlmStreamEvent, void, unknown>> = [];
  readonly completeCalls: Array<{ request: LlmStreamRequest; options: LlmCompleteOptions }> = [];

  complete(request: LlmStreamRequest, options: LlmCompleteOptions = {}): Promise<string> {
    this.completeCalls.push({ request, options });
    for (const handler of this.completeHandlers) {
      const result = handler(request, options);
      if (result !== undefined) {
        return Promise.resolve(result);
      }
    }
    return Promise.resolve('Mock LLM reply');
  }

  async *stream(request: LlmStreamRequest): AsyncGenerator<LlmStreamEvent, void, unknown> {
    for (const handler of this.streamHandlers) {
      const result = handler(request);
      if (result !== undefined) {
        if (Symbol.asyncIterator in result) {
          yield* result;
          return;
        }
        for (const event of result as LlmStreamEvent[]) {
          yield event;
        }
        return;
      }
    }
    yield { type: 'delta', delta: 'Mock LLM reply', index: 0, contentType: 'text' };
    yield { type: 'done' };
  }

  onComplete(handler: (request: LlmStreamRequest, options: LlmCompleteOptions) => string | Promise<string> | undefined): void {
    this.completeHandlers.push(handler);
  }

  onStream(handler: (request: LlmStreamRequest) => LlmStreamEvent[] | AsyncGenerator<LlmStreamEvent, void, unknown> | undefined): void {
    this.streamHandlers.push(handler);
  }

  reset(): void {
    this.completeHandlers = [];
    this.streamHandlers = [];
    this.completeCalls.length = 0;
  }
}

export class MockEmbeddingService {
  private dim = 128;

  setDimensions(dim: number): void {
    this.dim = dim;
  }

  embed(texts: string[]): Promise<number[][]> {
    return Promise.resolve(texts.map((_, i) => this.mockEmbedding(i)));
  }

  embedDocuments(documents: { id: string; text: string }[]): Promise<{ id: string; embedding: number[] }[]> {
    return Promise.resolve(documents.map((doc, i) => ({ id: doc.id, embedding: this.mockEmbedding(i) })));
  }

  embedQuery(text: string): Promise<number[]> {
    return Promise.resolve(this.mockEmbedding(text.length));
  }

  private mockEmbedding(seed: number): number[] {
    const vector: number[] = [];
    for (let i = 0; i < this.dim; i++) {
      const x = Math.sin(seed + i * 0.1) * 10000;
      vector.push(x - Math.floor(x));
    }
    return vector;
  }
}

export class MockRerankerService {
  rerank(_query: string, documents: { id: string; text: string }[]): Promise<{ id: string; index: number; score: number; text: string }[]> {
    return Promise.resolve(
      documents.map((doc, index) => ({
        id: doc.id,
        index,
        score: documents.length - index,
        text: doc.text,
      })),
    );
  }
}

export async function createTestApp(): Promise<TestAppContext> {
  process.env.CONFIG_PATH ??= join(process.cwd(), 'etc', 'config.test.json');

  const tempDir = mkdtempSync(join(tmpdir(), 'investment-note-test-'));
  const dbPath = join(tempDir, 'app.db');
  resetDatabaseForTesting();
  resetSqliteVecStatus();
  initializeDatabase(dbPath, 128);

  const mockLlm = new MockLlmGateway();
  const mockEmbedding = new MockEmbeddingService();
  const mockReranker = new MockRerankerService();
  const testConfig = await importTestConfig();
  let runtimeConfig = testConfig;
  const generationLlm = testConfig.ai.llms.find((item) => item.purpose === 'generation')!;
  const evaluationLlm = testConfig.ai.llms.find((item) => item.purpose === 'evaluation')!;
  const queryPlanningLlm = testConfig.ai.llms.find((item) => item.purpose === 'query-planning')!;

  const moduleFixture: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(AppConfigService)
    .useValue({
      get config() { return runtimeConfig; },
      replaceConfig: (config: AppConfig) => { runtimeConfig = config; },
      port: 0,
      host: '127.0.0.1',
      nodeEnv: 'test',
      databaseUrl: dbPath,
      storageRoot: tempDir,
      getLlmConfig: () => generationLlm,
      getEvaluationLlmConfig: () => evaluationLlm,
      getQueryPlanningLlmConfig: () => queryPlanningLlm,
      getEmbeddingConfig: () => runtimeConfig.ai.embedding,
      getRerankerConfig: () => runtimeConfig.ai.reranker,
      getAsrConfig: () => runtimeConfig.ai.asr,
      getRetrievalConfig: () => runtimeConfig.retrieval,
      getChatArchiveRetrievalConfig: () => runtimeConfig.chatArchiveRetrieval,
      getMemoryConfig: () => runtimeConfig.memory,
      getOfflineLlmQueueConfig: () => runtimeConfig.offlineLlmQueue,
    } as unknown as AppConfigService)
    .overrideProvider(LlmGatewayService)
    .useValue(mockLlm as unknown as LlmGatewayService)
    .overrideProvider(EmbeddingService)
    .useValue(mockEmbedding as unknown as EmbeddingService)
    .overrideProvider(RerankerService)
    .useValue(mockReranker as unknown as RerankerService)
    .compile();

  const app = moduleFixture.createNestApplication();
  app.setGlobalPrefix('api');
  await app.init();

  return { app, tempDir, mockLlm, mockEmbedding, mockReranker };
}

export async function seedNote(ctx: TestAppContext, dto: CreateNoteDto): Promise<NoteRecord> {
  const noteService = ctx.app.get(NoteService);
  const note = await noteService.create(dto);
  const noteIndexService = ctx.app.get(NoteIndexService);
  await noteIndexService.waitForIdle();
  return note;
}

export async function seedNotes(ctx: TestAppContext, dtos: CreateNoteDto[]): Promise<NoteRecord[]> {
  const results: NoteRecord[] = [];
  for (const dto of dtos) {
    results.push(await seedNote(ctx, dto));
  }
  return results;
}

export async function closeTestApp(ctx: TestAppContext): Promise<void> {
  const noteIndexService = ctx.app.get(NoteIndexService);
  await noteIndexService.waitForIdle();
  const chatArchiveService = ctx.app.get(ChatArchiveService);
  await chatArchiveService.waitForIndexIdle();
  const offlineLlmQueue = ctx.app.get(OfflineLlmTaskQueueService);
  await offlineLlmQueue.waitForIdle();
  const memoryService = ctx.app.get(MemoryService);
  await memoryService.waitForRealtimeIdle();
  await ctx.app.close();
  resetDatabaseForTesting();
  resetSqliteVecStatus();
  rmSync(ctx.tempDir, { recursive: true, force: true });
}

async function importTestConfig(): Promise<AppConfig> {
  const { loadConfig } = await import('../../server/src/config/loader');
  return loadConfig(process.env.CONFIG_PATH);
}
