import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { closeTestApp, createTestApp, seedNotes, TestAppContext } from '../test-utils';
import { createTextNoteDto } from '../fixtures/notes';

describe('UserProfileController', () => {
  let ctx: TestAppContext;

  beforeEach(async () => {
    ctx = await createTestApp();
  });

  afterEach(async () => {
    await closeTestApp(ctx);
  });

  it('supports manual CRUD, fixed categories, optimistic versions, clear and enable state', async () => {
    const initial = await request(ctx.app.getHttpServer())
      .get('/api/user-profile')
      .expect(200);
    expect(initial.body).toEqual({ enabled: true, version: 0, items: [] });

    await request(ctx.app.getHttpServer())
      .post('/api/user-profile/items')
      .send({ category: 'custom', content: '非法分类', expectedVersion: 0 })
      .expect(400);

    const created = await request(ctx.app.getHttpServer())
      .post('/api/user-profile/items')
      .send({
        category: 'response_preference',
        content: '回答简洁',
        expectedVersion: 0,
      })
      .expect(201);
    expect(created.body.version).toBe(1);
    expect(created.body.items[0]).toMatchObject({
      category: 'response_preference',
      content: '回答简洁',
      origin: 'user_manual',
    });

    const memoryId = created.body.items[0].memoryId;
    await request(ctx.app.getHttpServer())
      .put(`/api/user-profile/items/${memoryId}`)
      .send({
        category: 'analysis_preference',
        content: '先分析风险',
        expectedVersion: 0,
      })
      .expect(409);

    const updated = await request(ctx.app.getHttpServer())
      .put(`/api/user-profile/items/${memoryId}`)
      .send({
        category: 'analysis_preference',
        content: '先分析风险',
        expectedVersion: 1,
      })
      .expect(200);
    expect(updated.body).toMatchObject({ version: 2 });
    expect(updated.body.items[0]).toMatchObject({
      memoryId,
      category: 'analysis_preference',
      content: '先分析风险',
    });

    const disabled = await request(ctx.app.getHttpServer())
      .put('/api/user-profile/enabled')
      .send({ enabled: false, expectedVersion: 2 })
      .expect(200);
    expect(disabled.body).toMatchObject({ enabled: false, version: 3 });
    expect(disabled.body.items).toHaveLength(1);

    await request(ctx.app.getHttpServer())
      .post('/api/user-profile/items')
      .send({ category: 'current_goal', content: '不应新增', expectedVersion: 3 })
      .expect(400);

    const cleared = await request(ctx.app.getHttpServer())
      .delete('/api/user-profile/items')
      .send({ expectedVersion: 3 })
      .expect(200);
    expect(cleared.body).toMatchObject({ enabled: false, version: 4, items: [] });

    const operations = await request(ctx.app.getHttpServer())
      .get('/api/user-profile/operations?limit=2&offset=0')
      .expect(200);
    expect(operations.body.total).toBe(4);
    expect(operations.body.items).toHaveLength(2);
    expect(operations.body.items[0]).toMatchObject({
      operation: 'delete',
      origin: 'user_manual',
      previousCategory: 'analysis_preference',
      previousContent: '先分析风险',
      profileVersion: 4,
    });
    expect(operations.body.items[1]).toMatchObject({
      operation: 'disable',
      origin: 'user_manual',
      profileVersion: 3,
    });
  });

  it('stores multiple items in one category and applies id-based mutations atomically', async () => {
    const created = await request(ctx.app.getHttpServer())
      .post('/api/user-profile/items')
      .send({
        category: 'response_preference',
        content: '回答简洁',
        expectedVersion: 0,
      })
      .expect(201);
    const firstMemoryId = created.body.items[0].memoryId;

    const changed = await request(ctx.app.getHttpServer())
      .post('/api/user-profile/mutations')
      .send({
        expectedVersion: 1,
        operations: [
          {
            operation: 'add',
            category: 'response_preference',
            content: '先给结论',
          },
          {
            operation: 'update',
            memoryId: firstMemoryId,
            category: 'response_preference',
            content: '回答简洁，突出重点',
          },
        ],
      })
      .expect(201);

    expect(changed.body.version).toBe(2);
    expect(changed.body.items).toHaveLength(2);
    expect(changed.body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        memoryId: firstMemoryId,
        category: 'response_preference',
        content: '回答简洁，突出重点',
      }),
      expect.objectContaining({
        category: 'response_preference',
        content: '先给结论',
      }),
    ]));

    await request(ctx.app.getHttpServer())
      .post('/api/user-profile/mutations')
      .send({
        expectedVersion: 2,
        operations: [{
          operation: 'add',
          memoryId: firstMemoryId,
          category: 'response_preference',
          content: '非法新增',
        }],
      })
      .expect(400);

    await request(ctx.app.getHttpServer())
      .post('/api/user-profile/mutations')
      .send({
        expectedVersion: 2,
        operations: [{ operation: 'delete' }],
      })
      .expect(400);

    const deleted = await request(ctx.app.getHttpServer())
      .post('/api/user-profile/mutations')
      .send({
        expectedVersion: 2,
        operations: [{ operation: 'delete', memoryId: firstMemoryId }],
      })
      .expect(201);
    expect(deleted.body).toMatchObject({ version: 3 });
    expect(deleted.body.items).toHaveLength(1);
    expect(deleted.body.items[0]).toMatchObject({
      category: 'response_preference',
      content: '先给结论',
    });
  });

  it('extracts memory beside planning and retrieval, then injects it into the current final answer', async () => {
    const [note] = await seedNotes(ctx, [createTextNoteDto('问答笔记', '问答内容')]);
    ctx.mockLlm.onComplete((_request, options) => {
      if (options.purpose === 'memory-extraction') {
        return JSON.stringify({
          operations: [{
            operation: 'add',
            category: 'long_term_interest',
            content: '长期关注机器人行业',
          }],
        });
      }
      return undefined;
    });
    const answerInputs: string[] = [];
    ctx.mockLlm.onStream((llmRequest) => {
      const content = llmRequest.messages[0]?.content;
      answerInputs.push(typeof content === 'string'
        ? content
        : content?.map((item) => item.text).join('\n') ?? '');
      return [
        { type: 'delta', delta: '回答完成', index: 0, contentType: 'text' },
        { type: 'done' },
      ];
    });

    const session = await request(ctx.app.getHttpServer())
      .post('/api/chat/sessions')
      .send({ title: '记忆测试' })
      .expect(201);
    const first = await request(ctx.app.getHttpServer())
      .post('/api/chat/messages/stream')
      .send({
        sessionId: session.body.id,
        question: '以后帮我长期关注机器人行业',
        noteIds: [note.id],
      })
      .expect(200);
    expect(first.text).toContain('event: memory');
    expect(first.text).toContain('event: memory_progress');
    expect(first.text).toContain('"stage":"retrieved"');
    expect(first.text).toContain('"stage":"extracting"');
    expect(first.text).toContain('"stage":"extracted","recognized":true');
    expect(first.text).toContain('"stage":"updating"');
    expect(first.text).toContain('"stage":"updated"');
    expect(first.text).toContain('长期关注机器人行业');
    expect(first.text).toContain('event: done');
    expect(answerInputs[0]).toContain('<user_profile version="1">');
    expect(answerInputs[0]).toContain('长期关注机器人行业');

    const firstRoundMessages = await request(ctx.app.getHttpServer())
      .get(`/api/chat/sessions/${session.body.id}/messages`)
      .expect(200);
    const firstAssistantMessage = firstRoundMessages.body.items.find(
      (message: { role: string }) => message.role === 'assistant',
    );
    expect(firstAssistantMessage.metadata.memoryExtraction.changes).toEqual([{
      operation: 'add',
      category: 'long_term_interest',
      content: '长期关注机器人行业',
    }]);

    await request(ctx.app.getHttpServer())
      .post('/api/chat/messages/stream')
      .send({
        sessionId: session.body.id,
        question: '按我的关注方向继续回答',
        noteIds: [note.id],
      })
      .expect(200);
    expect(answerInputs[1]).toContain('<user_profile version="1">');
    expect(answerInputs[1]).toContain('长期关注机器人行业');

    const profile = await request(ctx.app.getHttpServer())
      .get('/api/user-profile')
      .expect(200);
    expect(profile.body.version).toBe(1);
    expect(profile.body.items).toHaveLength(1);

    const operations = await request(ctx.app.getHttpServer())
      .get('/api/user-profile/operations')
      .expect(200);
    expect(operations.body).toMatchObject({ total: 1 });
    expect(operations.body.items[0]).toMatchObject({
      operation: 'add',
      origin: 'realtime_extractor',
      category: 'long_term_interest',
      content: '长期关注机器人行业',
      triggerQuery: '以后帮我长期关注机器人行业',
      sessionId: session.body.id,
      sessionTitle: '记忆测试',
      profileVersion: 1,
    });
    expect(operations.body.items[0].queryId).toBeTruthy();
  });

  it('does not publish or persist memory extraction state when memory is disabled', async () => {
    await request(ctx.app.getHttpServer())
      .put('/api/user-profile/enabled')
      .send({ enabled: false, expectedVersion: 0 })
      .expect(200);

    const session = await request(ctx.app.getHttpServer())
      .post('/api/chat/sessions')
      .send({ title: '关闭记忆测试' })
      .expect(201);
    const response = await request(ctx.app.getHttpServer())
      .post('/api/chat/messages/stream')
      .send({
        sessionId: session.body.id,
        question: '以后帮我长期关注机器人行业',
      })
      .expect(200);

    expect(response.text).not.toContain('event: memory_progress');
    expect(response.text).not.toContain('event: memory\n');
    expect(ctx.mockLlm.completeCalls.filter((call) => call.options.purpose === 'memory-extraction'))
      .toHaveLength(0);

    const messages = await request(ctx.app.getHttpServer())
      .get(`/api/chat/sessions/${session.body.id}/messages`)
      .expect(200);
    const assistantMessage = messages.body.items.find(
      (message: { role: string }) => message.role === 'assistant',
    );
    expect(assistantMessage).toBeTruthy();
    expect(assistantMessage.metadata).not.toHaveProperty('memoryExtraction');
  });

  it('runs query planning while memory is pending and waits only before the final answer LLM', async () => {
    const [note] = await seedNotes(ctx, [createTextNoteDto('并行测试', '并行测试正文')]);
    let releaseMemory!: () => void;
    let signalMemoryStarted!: () => void;
    let signalPlanningStarted!: () => void;
    let answerStarted = false;
    const memoryStarted = new Promise<void>((resolve) => { signalMemoryStarted = resolve; });
    const planningStarted = new Promise<void>((resolve) => { signalPlanningStarted = resolve; });
    const memoryResult = new Promise<string>((resolve) => {
      releaseMemory = () => resolve(JSON.stringify({ operations: [] }));
    });
    ctx.mockLlm.onComplete((_request, options) => {
      if (options.purpose === 'memory-extraction') {
        signalMemoryStarted();
        return memoryResult;
      }
      if (options.purpose === 'query-planning') {
        signalPlanningStarted();
      }
      return undefined;
    });
    ctx.mockLlm.onStream(() => {
      answerStarted = true;
      return [
        { type: 'delta', delta: '并行回答', index: 0, contentType: 'text' },
        { type: 'done' },
      ];
    });
    const session = await request(ctx.app.getHttpServer())
      .post('/api/chat/sessions')
      .send({ title: '并行测试' })
      .expect(201);

    const responsePromise = request(ctx.app.getHttpServer())
      .post('/api/chat/messages/stream')
      .send({
        sessionId: session.body.id,
        question: '这轮需要并行执行',
        noteIds: [note.id],
      })
      .expect(200)
      .then((response) => response);

    await memoryStarted;
    await planningStarted;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(answerStarted).toBe(false);
    releaseMemory();
    const response = await responsePromise;

    expect(answerStarted).toBe(true);
    expect(response.text).toContain('并行回答');
    expect(response.text).toContain('event: done');
  });
});
