import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createTestApp, closeTestApp, TestAppContext, seedNotes } from '../test-utils';
import { createTextNoteDto } from '../fixtures/notes';
import { ChatArchiveService } from '../../../server/src/services/chat-archive.service';
import { ChatArchiveStore } from '../../../server/src/store/chat-archive.store';
import { ChatStore } from '../../../server/src/store/chat.store';
import { ResearchTopicStore } from '../../../server/src/store/research-topic.store';
import { MemoryService } from '../../../server/src/services/memory.service';

describe('ChatController', () => {
  let ctx: TestAppContext;

  beforeEach(async () => {
    ctx = await createTestApp();
  });

  afterEach(async () => {
    await closeTestApp(ctx);
  });

  describe('session retention', () => {
    it('keeps all persisted sessions without pruning the oldest session', async () => {
      const sessionIds: string[] = [];

      for (let i = 0; i < 21; i += 1) {
        const sessionRes = await request(ctx.app.getHttpServer())
          .post('/api/chat/sessions')
          .send({ title: `session ${i}` })
          .expect(201);
        sessionIds.push(sessionRes.body.id);
      }

      const sessionsRes = await request(ctx.app.getHttpServer())
        .get('/api/chat/sessions')
        .expect(200);

      expect(sessionsRes.body.items).toHaveLength(21);
      expect(sessionsRes.body.items.map((item: { id: string }) => item.id)).toContain(sessionIds[0]);

      await request(ctx.app.getHttpServer())
        .get(`/api/chat/sessions/${sessionIds[0]}/messages`)
        .expect(200);
    });
  });

  describe('acceptance 27: multi-turn chat', () => {
    it('creates a session and streams an answer', async () => {
      await seedNotes(ctx, [createTextNoteDto('test note', 'answer content')]);

      const sessionRes = await request(ctx.app.getHttpServer())
        .post('/api/chat/sessions')
        .send({ title: 'test session' })
        .expect(201);
      expect(sessionRes.body.id).toBeDefined();

      const streamRes = await request(ctx.app.getHttpServer())
        .post('/api/chat/messages/stream')
        .send({ sessionId: sessionRes.body.id, question: 'hello' })
        .expect(200)
        .expect('Content-Type', 'text/event-stream');

      expect(streamRes.text).toContain('event: done');
    });

    it('lists messages after streaming', async () => {
      await seedNotes(ctx, [createTextNoteDto('test note', 'answer content')]);

      const sessionRes = await request(ctx.app.getHttpServer())
        .post('/api/chat/sessions')
        .send({ title: 'test session' })
        .expect(201);
      const sessionId = sessionRes.body.id;

      await request(ctx.app.getHttpServer())
        .post('/api/chat/messages/stream')
        .send({ sessionId, question: 'hello' })
        .expect(200);

      const messagesRes = await request(ctx.app.getHttpServer())
        .get(`/api/chat/sessions/${sessionId}/messages`)
        .expect(200);
      expect(messagesRes.body.items.length).toBeGreaterThanOrEqual(2);
    });

    it('queues topic extraction only after the session-end endpoint is called', async () => {
      const sessionRes = await request(ctx.app.getHttpServer())
        .post('/api/chat/sessions')
        .send({ title: '待结束会话' })
        .expect(201);
      const sessionId = sessionRes.body.id;

      await request(ctx.app.getHttpServer())
        .post('/api/chat/messages/stream')
        .send({ sessionId, question: '机器人行业怎么看？' })
        .expect(200);
      expect(ctx.app.get(ChatArchiveStore).listBySession(sessionId)).toEqual([]);

      const archiveService = ctx.app.get(ChatArchiveService);
      const scheduleSpy = vi.spyOn(archiveService, 'scheduleSessionIndex');
      const memorySummarizationSpy = vi.spyOn(ctx.app.get(MemoryService), 'maybeSummarize');

      const firstEnd = await request(ctx.app.getHttpServer())
        .post(`/api/chat/sessions/${sessionId}/end`)
        .expect(202);
      expect(firstEnd.body.endedNow).toBe(true);
      await archiveService.waitForIndexIdle();

      expect(ctx.app.get(ChatArchiveStore).listBySession(sessionId)).toHaveLength(1);
      expect(ctx.app.get(ChatArchiveStore).listBySession(sessionId)[0].content)
        .toContain('机器人行业怎么看？');
      expect(memorySummarizationSpy).toHaveBeenCalledTimes(1);

      const repeatedEnd = await request(ctx.app.getHttpServer())
        .post(`/api/chat/sessions/${sessionId}/end`)
        .expect(202);
      expect(repeatedEnd.body.endedNow).toBe(false);
      expect(scheduleSpy).toHaveBeenCalledTimes(1);
      expect(memorySummarizationSpy).toHaveBeenCalledTimes(1);
    });

    it('ends and indexes the previous session as soon as a new session is created', async () => {
      const firstSessionRes = await request(ctx.app.getHttpServer())
        .post('/api/chat/sessions')
        .send({ title: '第一个会话' })
        .expect(201);
      await request(ctx.app.getHttpServer())
        .post('/api/chat/messages/stream')
        .send({ sessionId: firstSessionRes.body.id, question: '机器人产业链怎么看？' })
        .expect(200);

      const secondSessionRes = await request(ctx.app.getHttpServer())
        .post('/api/chat/sessions')
        .send({ title: '第二个会话' })
        .expect(201);
      await ctx.app.get(ChatArchiveService).waitForIndexIdle();

      const sessionsRes = await request(ctx.app.getHttpServer())
        .get('/api/chat/sessions')
        .expect(200);
      const firstSession = sessionsRes.body.items.find(
        (item: { id: string }) => item.id === firstSessionRes.body.id,
      );
      const secondSession = sessionsRes.body.items.find(
        (item: { id: string }) => item.id === secondSessionRes.body.id,
      );

      expect(firstSession.endedAt).toEqual(expect.any(String));
      expect(secondSession.endedAt).toBeNull();
      expect(ctx.app.get(ChatArchiveStore).listBySession(firstSessionRes.body.id)).toHaveLength(1);
    });

    it('ends and summarizes the previous topic session when a new topic session is created', async () => {
      const topic = ctx.app.get(ResearchTopicStore).create('机器人专题', ['机器人']);
      const firstSessionRes = await request(ctx.app.getHttpServer())
        .post('/api/chat/sessions')
        .send({ title: '投资专题对话', topicId: topic.id })
        .expect(201);
      const chatStore = ctx.app.get(ChatStore);
      const query = chatStore.createMessage({
        sessionId: firstSessionRes.body.id,
        role: 'user',
        content: '机器人产业链的核心变量是什么？',
      });
      chatStore.createMessage({
        sessionId: firstSessionRes.body.id,
        role: 'assistant',
        content: '关注量产节奏、成本下降和供应链验证。',
      });
      ctx.mockLlm.onComplete((_request, options) => {
        if (options.purpose !== 'chat-topic-extraction') return undefined;
        return JSON.stringify({
          session_title: '机器人产业链核心变量',
          topics: [{
            title: '机器人产业链核心变量',
            query_ids: [query.id],
            summary: '讨论机器人量产、成本和供应链验证。',
          }],
        });
      });

      const secondSessionRes = await request(ctx.app.getHttpServer())
        .post('/api/chat/sessions')
        .send({ title: '投资专题对话', topicId: topic.id })
        .expect(201);
      await ctx.app.get(ChatArchiveService).waitForIndexIdle();

      const sessionsRes = await request(ctx.app.getHttpServer())
        .get(`/api/chat/sessions?topicId=${encodeURIComponent(topic.id)}`)
        .expect(200);
      const firstSession = sessionsRes.body.items.find(
        (item: { id: string }) => item.id === firstSessionRes.body.id,
      );
      const secondSession = sessionsRes.body.items.find(
        (item: { id: string }) => item.id === secondSessionRes.body.id,
      );

      expect(firstSession.endedAt).toEqual(expect.any(String));
      expect(firstSession.title).toBe('机器人产业链核心变量');
      expect(secondSession.endedAt).toBeNull();
      expect(ctx.app.get(ChatArchiveStore).listBySession(firstSessionRes.body.id)).toHaveLength(1);
    });

    it('ends every stale active session when refresh creates a replacement id', async () => {
      const chatStore = ctx.app.get(ChatStore);
      const staleSessionA = chatStore.createSession('刷新前会话 A');
      chatStore.createMessage({
        sessionId: staleSessionA.id,
        role: 'user',
        content: '机器人产业链有哪些风险？',
      });
      chatStore.createMessage({
        sessionId: staleSessionA.id,
        role: 'assistant',
        content: '重点关注量产节奏。',
      });
      const staleSessionB = chatStore.createSession('刷新前会话 B');
      chatStore.createMessage({
        sessionId: staleSessionB.id,
        role: 'user',
        content: '创新药出海怎么看？',
      });
      chatStore.createMessage({
        sessionId: staleSessionB.id,
        role: 'assistant',
        content: '关注商业化兑现。',
      });

      const replacementRes = await request(ctx.app.getHttpServer())
        .post('/api/chat/sessions')
        .send({ title: '刷新后的新会话' })
        .expect(201);
      await ctx.app.get(ChatArchiveService).waitForIndexIdle();

      expect(chatStore.getSession(staleSessionA.id)?.ended_at).toEqual(expect.any(String));
      expect(chatStore.getSession(staleSessionB.id)?.ended_at).toEqual(expect.any(String));
      expect(chatStore.getSession(replacementRes.body.id)?.ended_at).toBeNull();
      expect(ctx.app.get(ChatArchiveStore).listBySession(staleSessionA.id)).toHaveLength(1);
      expect(ctx.app.get(ChatArchiveStore).listBySession(staleSessionB.id)).toHaveLength(1);
    });

    it('persists thinking content for history recovery', async () => {
      await seedNotes(ctx, [createTextNoteDto('test note', 'answer content')]);
      ctx.mockLlm.onStream(() => [
        { type: 'delta', delta: '先分析基本面。', index: 0, contentType: 'thinking' },
        { type: 'delta', delta: '再检查风险。', index: 0, contentType: 'thinking' },
        { type: 'delta', delta: '这是最终回答。', index: 0, contentType: 'text' },
        { type: 'done' },
      ]);

      const sessionRes = await request(ctx.app.getHttpServer())
        .post('/api/chat/sessions')
        .send({ title: 'test session' })
        .expect(201);

      await request(ctx.app.getHttpServer())
        .post('/api/chat/messages/stream')
        .send({ sessionId: sessionRes.body.id, question: 'hello', deepThink: true })
        .expect(200);

      const messagesRes = await request(ctx.app.getHttpServer())
        .get(`/api/chat/sessions/${sessionRes.body.id}/messages`)
        .expect(200);
      const assistantMessage = messagesRes.body.items.find((item: { role: string }) => item.role === 'assistant');

      expect(assistantMessage.content).toBe('这是最终回答。');
      expect(assistantMessage.metadata.thinkingContent).toBe('先分析基本面。再检查风险。');
      expect(assistantMessage.metadata.thinkingDurationMs).toEqual(expect.any(Number));
      expect(assistantMessage.metadata.deepThink).toBe(true);
    });

    it('hides streamed topic suggestion controls and persists validated topic metadata', async () => {
      const topicStore = ctx.app.get(ResearchTopicStore);
      const robotTopic = topicStore.create('机器人专题', ['机器人']);
      topicStore.create('创新药专题', ['创新药']);
      ctx.mockLlm.onStream(() => [
        { type: 'delta', delta: '## 核心结论\n机器人产业值得跟踪。\n\n<topic_sug', index: 0, contentType: 'text' },
        { type: 'delta', delta: `gestions>\n{"topic_ids":["missing-1","missing-2","missing-3","${robotTopic.id}"]}\n</topic_`, index: 0, contentType: 'text' },
        { type: 'delta', delta: 'suggestions>', index: 0, contentType: 'text' },
        { type: 'done' },
      ]);

      const sessionRes = await request(ctx.app.getHttpServer())
        .post('/api/chat/sessions')
        .send({ title: 'test session' })
        .expect(201);

      const streamRes = await request(ctx.app.getHttpServer())
        .post('/api/chat/messages/stream')
        .send({ sessionId: sessionRes.body.id, question: '机器人产业怎么看？' })
        .expect(200);

      expect(streamRes.text).toContain('event: topic_suggestions');
      expect(streamRes.text).toContain(robotTopic.id);
      expect(streamRes.text).not.toContain('<topic_suggestions>');
      expect(streamRes.text).not.toContain('missing-1');

      const messagesRes = await request(ctx.app.getHttpServer())
        .get(`/api/chat/sessions/${sessionRes.body.id}/messages`)
        .expect(200);
      const assistantMessage = messagesRes.body.items.find((item: { role: string }) => item.role === 'assistant');

      expect(assistantMessage.content).toBe('## 核心结论\n机器人产业值得跟踪。');
      expect(assistantMessage.metadata.topicSuggestions).toEqual([{
        topicId: robotTopic.id,
        name: '机器人专题',
        tags: ['机器人'],
      }]);
    });

    it('uses the first user message as the default session title', async () => {
      await seedNotes(ctx, [createTextNoteDto('test note', 'answer content')]);

      const sessionRes = await request(ctx.app.getHttpServer())
        .post('/api/chat/sessions')
        .send({ title: '投资助手对话' })
        .expect(201);

      await request(ctx.app.getHttpServer())
        .post('/api/chat/messages/stream')
        .send({ sessionId: sessionRes.body.id, question: '  最近一周 AI 行情怎么样？  ' })
        .expect(200);

      const sessionsRes = await request(ctx.app.getHttpServer())
        .get('/api/chat/sessions')
        .expect(200);
      const session = sessionsRes.body.items.find(
        (item: { id: string }) => item.id === sessionRes.body.id,
      );

      expect(session.title).toBe('最近一周 AI 行情怎么样？');
    });

    it('shows the generated session topic as the history title after async indexing', async () => {
      const sessionRes = await request(ctx.app.getHttpServer())
        .post('/api/chat/sessions')
        .send({ title: '投资助手对话' })
        .expect(201);
      const sessionId = sessionRes.body.id as string;

      await request(ctx.app.getHttpServer())
        .post('/api/chat/messages/stream')
        .send({ sessionId, question: '帮我整理最近一周的笔记' })
        .expect(200);
      const [query] = ctx.app.get(ChatStore).listMessages(sessionId)
        .filter((message) => message.role === 'user');
      ctx.mockLlm.onComplete((_request, options) => {
        if (options.purpose !== 'chat-topic-extraction') return undefined;
        return JSON.stringify({
          session_title: '最近一周笔记整理',
          topics: [{
            title: '最近一周笔记整理',
            query_ids: [query.id],
            summary: '整理最近一周的笔记内容。',
          }],
        });
      });

      await request(ctx.app.getHttpServer())
        .post(`/api/chat/sessions/${sessionId}/end`)
        .expect(202);
      await ctx.app.get(ChatArchiveService).waitForIndexIdle();

      const sessionsRes = await request(ctx.app.getHttpServer())
        .get('/api/chat/sessions')
        .expect(200);
      expect(sessionsRes.body.items.find((item: { id: string }) => item.id === sessionId)?.title)
        .toBe('最近一周笔记整理');
    });
  });
});
