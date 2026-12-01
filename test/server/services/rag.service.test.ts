import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTestApp, closeTestApp, TestAppContext, seedNotes } from '../test-utils';
import { RagService } from '../../../server/src/services/rag.service';
import { NoteService } from '../../../server/src/services/note.service';
import { NoteIndexService } from '../../../server/src/services/note-index.service';
import { SkillService } from '../../../server/src/services/skill.service';
import { createTextNoteDto, createVoiceNoteDto } from '../fixtures/notes';
import { LlmStreamRequest } from '../../../server/src/ai/llm-gateway.service';
import { IndexedChunkSearchResult, NoteIndexStore } from '../../../server/src/store/note-index.store';
import { ChatStore } from '../../../server/src/store/chat.store';
import { ChatArchiveService } from '../../../server/src/services/chat-archive.service';

function getLastMessageText(request: LlmStreamRequest): string {
  const last = request.messages[request.messages.length - 1];
  if (!last) return '';
  return typeof last.content === 'string'
    ? last.content
    : last.content.map((block) => block.text).join('\n\n');
}

function getSystemText(request: LlmStreamRequest): string {
  return request.system?.map((block) => block.text).join('\n\n') ?? '';
}

function isPlanningRequest(request: LlmStreamRequest): boolean {
  const text = getSystemText(request);
  return text.includes('查询规划') || text.includes('structured_filters');
}

function planningResponse(retrievalQuery: string, filters?: Partial<{
  title: string;
  updated_at_start: string;
  updated_at_end: string;
  tags: string[];
}>): string {
  return JSON.stringify({
    structured_filters: {
      title: '',
      updated_at_start: '',
      updated_at_end: '',
      tags: [],
      ...filters,
    },
    retrieval_query: retrievalQuery,
  });
}

function planningResponseV2(input: {
  knowledgeUse?: boolean;
  knowledgeQuery?: string;
  title?: string;
  updatedAtStart?: string;
  updatedAtEnd?: string;
  eventTypes?: Array<'create' | 'update' | 'delete'>;
  eventTimeStart?: string;
  eventTimeEnd?: string;
  chatArchiveUse?: boolean;
  chatArchiveQuery?: string;
} = {}): string {
  return JSON.stringify({
    knowledge_base: {
      use: input.knowledgeUse ?? false,
      structured_filters: {
        title: input.title ?? '',
        updated_at_start: input.updatedAtStart ?? '',
        updated_at_end: input.updatedAtEnd ?? '',
        tags: [],
        event_types: input.eventTypes ?? [],
        event_time_start: input.eventTimeStart ?? '',
        event_time_end: input.eventTimeEnd ?? '',
      },
      retrieval_query: input.knowledgeQuery ?? '',
    },
    chat_archive: {
      use: input.chatArchiveUse ?? false,
      created_at_start: '',
      created_at_end: '',
      retrieval_query: input.chatArchiveQuery ?? '',
    },
  });
}

function installPlanningMock(ctx: TestAppContext, retrievalQuery: string, filters?: Parameters<typeof planningResponse>[1]): void {
  ctx.mockLlm.onComplete((request) => {
    if (isPlanningRequest(request)) {
      return planningResponse(retrievalQuery, filters);
    }
    return '回答 based on notes';
  });
}

describe('RagService', () => {
  let ctx: TestAppContext;
  let ragService: RagService;
  let noteService: NoteService;

  beforeEach(async () => {
    ctx = await createTestApp();
    ragService = ctx.app.get(RagService);
    noteService = ctx.app.get(NoteService);
  });

  afterEach(async () => {
    await closeTestApp(ctx);
  });

  describe('Anthropic answer request mapping', () => {
    it('preserves the prompt and current inputs while stripping old citations from assistant history', async () => {
      const [note] = await seedNotes(ctx, [
        createTextNoteDto('request mapping note', 'request mapping recalled content', ['映射测试']),
      ]);
      vi.spyOn(ctx.app.get(SkillService), 'getById').mockReturnValue({
        id: 'request-mapping-skill',
        name: '请求映射 Skill',
        description: '测试答案请求中的 Skill',
        prompt: '使用测试 Skill 的分析框架，并保留引用。',
        created_at: '2026-07-15 10:00:00',
      });

      let answerRequest: LlmStreamRequest | undefined;
      ctx.mockLlm.onStream((request) => {
        answerRequest = request;
        return [{ type: 'done' }];
      });

      const history = [
        {
          id: 'history-user',
          session_id: 'request-mapping-session',
          role: 'user' as const,
          content: '上一轮用户问题 [4]',
          metadata_json: '{}',
          created_at: '2026-07-15 09:58:00',
        },
        {
          id: 'history-assistant',
          session_id: 'request-mapping-session',
          role: 'assistant' as const,
          content: '上一轮助手回答[1]，补充内容 [4-2]，历史依据 [C1]。',
          metadata_json: '{}',
          created_at: '2026-07-15 09:59:00',
        },
      ];
      const generator = ragService.answer({
        question: '本轮用户问题',
        skillId: 'request-mapping-skill',
        noteIds: [note.id],
        history,
        availableTopics: [{
          id: 'topic-robot',
          name: '机器人专题',
          tags: ['机器人', '人形机器人'],
        }],
      });
      for await (const _event of generator) {
        // Consume the stream so the final answer request is assembled.
      }

      expect(answerRequest).toBeDefined();
      const originalPrompt = readFileSync(
        join(process.cwd(), 'etc', 'prompts', 'knowledge-base-qa-prompt.md'),
        'utf-8',
      );
      expect(getSystemText(answerRequest!)).toBe(originalPrompt);
      expect(answerRequest!.messages.slice(1, -1)).toEqual([
        { role: 'user', content: '上一轮用户问题 [4]' },
        { role: 'assistant', content: '上一轮助手回答，补充内容，历史依据。' },
      ]);

      const stableContext = answerRequest!.messages[0];
      expect(stableContext.role).toBe('user');
      const stableContextText = typeof stableContext.content === 'string'
        ? stableContext.content
        : stableContext.content.map((block) => block.text).join('\n\n');
      expect(stableContextText).toContain('<user_profile>');
      expect(stableContextText).toContain(
        '<financial_skill>\n这是用户本轮显式选择并允许你采用的金融 Skill 分析框架：\n使用测试 Skill 的分析框架，并保留引用。\n</financial_skill>',
      );

      const currentInput = getLastMessageText(answerRequest!);
      expect(currentInput).toContain('<knowledge_base_notes>');
      expect(currentInput).toContain('标题：request mapping note');
      expect(currentInput).toContain('标签：映射测试');
      expect(currentInput).toContain('内容：request mapping recalled content');
      expect(currentInput).toContain('<chat_archive>\n这是系统为本轮召回的跨 Session 历史对话：\n无\n</chat_archive>');
      expect(currentInput).toMatch(
        /<current_datetime timezone="Asia\/Shanghai">\n这是当前北京时间：\n\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\n<\/current_datetime>/,
      );
      expect(currentInput).toContain('<user_query>\n这是用户本轮需要你处理的原始 Query：\n本轮用户问题\n</user_query>');
      expect(currentInput).not.toContain('上一轮用户问题 [4]');
      expect(currentInput).not.toContain('<note_events>');
      expect(currentInput).toContain('<available_topics>');
      expect(currentInput).toContain('"topic_id"');
      expect(currentInput).toContain('topic-robot');
      expect(currentInput).toContain('机器人专题');
      expect(currentInput.indexOf('<knowledge_base_notes>')).toBeLessThan(
        currentInput.indexOf('<chat_archive>'),
      );
      expect(currentInput.indexOf('<chat_archive>')).toBeLessThan(
        currentInput.indexOf('<available_topics>'),
      );
      expect(currentInput.indexOf('<available_topics>')).toBeLessThan(
        currentInput.indexOf('<current_datetime'),
      );
      expect(currentInput.indexOf('<current_datetime')).toBeLessThan(
        currentInput.lastIndexOf('本轮用户问题'),
      );
    });
  });

  describe('direct note ids bypass retrieval', () => {
    it('assembles note metadata for whole notes', async () => {
      const [note] = await seedNotes(ctx, [
        {
          ...createTextNoteDto('tagged note', 'tagged content', ['新能源', '竞争']),
          updatedAt: '2026-07-08 09:10:11',
        },
      ]);

      let answerPrompt = '';
      ctx.mockLlm.onStream((request) => {
        answerPrompt = getLastMessageText(request);
        return [{ type: 'done' }];
      });

      const generator = ragService.answer({
        question: '整理这篇笔记',
        noteIds: [note.id],
        history: [],
      });
      for await (const _event of generator) {
        // Consume the stream so the answer prompt is assembled.
      }

      expect(answerPrompt).toContain(
        `### 笔记 [1]\n标题：tagged note\n标签：新能源、竞争\n时间：${note.updated_at}\n内容：tagged content`,
      );
      expect(answerPrompt).toContain('来源：用户笔记');
      expect(answerPrompt).toContain('发布时间：无');
    });

    it('uses 无 when a whole note has no tags', async () => {
      const [note] = await seedNotes(ctx, [
        createTextNoteDto('untagged note', 'untagged content'),
      ]);

      let answerPrompt = '';
      ctx.mockLlm.onStream((request) => {
        answerPrompt = getLastMessageText(request);
        return [{ type: 'done' }];
      });

      const generator = ragService.answer({
        question: '整理这篇笔记',
        noteIds: [note.id],
        history: [],
      });
      for await (const _event of generator) {
        // Consume the stream so the answer prompt is assembled.
      }

      expect(answerPrompt).toContain(`标题：untagged note\n标签：无\n时间：${note.updated_at}\n内容：untagged content`);
    });

    it('feeds full note content to LLM, always plans, and skips BM25/vector/rerank', async () => {
      const notes = await seedNotes(ctx, [
        createTextNoteDto('target note', 'target content about Alibaba'),
        createTextNoteDto('other note', 'other content about Tencent'),
      ]);

      let planningCalled = false;
      ctx.mockLlm.onComplete((request) => {
        if (isPlanningRequest(request)) {
          planningCalled = true;
          return planningResponse('');
        }
        const text = getLastMessageText(request);
        expect(text).toContain('target content about Alibaba');
        expect(text).not.toContain('other content about Tencent');
        return '回答 based on the selected note';
      });

      ctx.mockEmbedding.embedQuery = vi.fn(() => {
        throw new Error('embedQuery should not be called when noteIds are provided');
      });
      ctx.mockReranker.rerank = vi.fn(() => {
        throw new Error('rerank should not be called when noteIds are provided');
      });

      const events: unknown[] = [];
      const generator = ragService.answer({
        question: '帮我整理这篇笔记内容',
        noteIds: [notes[0].id],
        history: [],
      });
      for await (const event of generator) {
        events.push(event);
      }
      expect(events.length).toBeGreaterThan(0);
      expect(planningCalled).toBe(true);
    });

    it('skips missing note ids and cites existing ones', async () => {
      const [note] = await seedNotes(ctx, [
        createTextNoteDto('existing note', '### existing *content*'),
      ]);

      ctx.mockLlm.onComplete((request) => {
        if (isPlanningRequest(request)) {
          return planningResponse('');
        }
        return '回答';
      });

      const generator = ragService.answer({
        question: '整理',
        noteIds: [note.id, 'non-existent-id'],
        history: [],
      });
      const planning = await generator.next();
      expect(planning.value).toEqual({ type: 'progress', stage: 'planning' });
      const progress = await generator.next();
      expect(progress.value).toEqual({ type: 'progress', stage: 'reading' });
      const result = await generator.next();
      const retrievalEvent = result.value as { type: string; citations: { noteId: string; updatedAt: string; label: string; preview?: string; chunks: unknown[] }[] };
      expect(retrievalEvent.type).toBe('retrieval');
      expect(retrievalEvent.citations).toHaveLength(1);
      expect(retrievalEvent.citations[0].noteId).toBe(note.id);
      expect(retrievalEvent.citations[0].updatedAt).toBe(note.updated_at);
      expect(retrievalEvent.citations[0].label).toBe('[1]');
      expect(retrievalEvent.citations[0].preview).toBe('existing content');
      expect(retrievalEvent.citations[0].chunks.length).toBeGreaterThanOrEqual(0);
    });
  });

  describe('query planning always runs', () => {
    it('removes Markdown JSON fences before parsing model output', () => {
      const stripJsonCodeFence = (ragService as unknown as {
        stripJsonCodeFence(text: string): string;
      }).stripJsonCodeFence.bind(ragService);

      expect(stripJsonCodeFence('```json\n{"knowledge_base":{}}\n```')).toBe(
        '{"knowledge_base":{}}',
      );
      expect(stripJsonCodeFence('```\n{"chat_archive":{}}\n```')).toBe(
        '{"chat_archive":{}}',
      );
    });

    it('keeps selected note ids as the hard knowledge boundary while still planning', async () => {
      const notes = await seedNotes(ctx, [
        createTextNoteDto('selected note', 'selected-only evidence'),
        createTextNoteDto('other note', 'outside evidence'),
      ]);
      let planningPrompt = '';
      let answerPrompt = '';
      ctx.mockLlm.onComplete((request) => {
        if (isPlanningRequest(request)) {
          planningPrompt = getLastMessageText(request);
          return planningResponseV2({
            knowledgeUse: true,
            knowledgeQuery: 'outside evidence',
            title: 'other note',
          });
        }
        return '回答';
      });
      ctx.mockLlm.onStream((request) => {
        answerPrompt = getLastMessageText(request);
        return [{ type: 'done' }];
      });

      for await (const _event of ragService.answer({
        question: '只看选中的笔记',
        noteIds: [notes[0].id],
        history: [],
      })) {
        // consume
      }

      expect(planningPrompt).toContain('frontend_scope');
      expect(answerPrompt).toContain('selected-only evidence');
      expect(answerPrompt).not.toContain('outside evidence');
    });

    it('uses the new plan to skip all personal-data recall for a normal question', async () => {
      await seedNotes(ctx, [createTextNoteDto('private note', 'private evidence')]);
      ctx.mockLlm.onComplete((request) => {
        if (isPlanningRequest(request)) return planningResponseV2();
        return '回答';
      });
      const embedSpy = vi.spyOn(ctx.mockEmbedding, 'embedQuery');
      let answerPrompt = '';
      ctx.mockLlm.onStream((request) => {
        answerPrompt = getLastMessageText(request);
        return [{ type: 'done' }];
      });

      for await (const _event of ragService.answer({
        question: '解释复利是什么',
        history: [],
      })) {
        // consume
      }

      expect(embedSpy).not.toHaveBeenCalled();
      expect(answerPrompt).toContain('<knowledge_base_notes>\n这是系统为本轮召回的个人知识库笔记：\n无\n</knowledge_base_notes>');
      expect(answerPrompt).not.toContain('private evidence');
    });

    it('does not inject planned note operation events into the normal answer request', async () => {
      await seedNotes(ctx, [createTextNoteDto('created event note', 'event note body')]);
      ctx.mockLlm.onComplete((request) => {
        if (isPlanningRequest(request)) {
          return planningResponseV2({
            knowledgeUse: true,
            eventTypes: ['create'],
          });
        }
        return '回答';
      });
      const embedSpy = vi.spyOn(ctx.mockEmbedding, 'embedQuery');
      let answerPrompt = '';
      ctx.mockLlm.onStream((request) => {
        answerPrompt = getLastMessageText(request);
        return [{ type: 'done' }];
      });

      for await (const _event of ragService.answer({
        question: '我创建过哪些笔记？',
        history: [],
      })) {
        // consume
      }

      expect(embedSpy).not.toHaveBeenCalled();
      expect(answerPrompt).not.toContain('<note_events>');
      expect(answerPrompt).not.toContain('### 事件 [E1]');
      expect(answerPrompt).not.toContain('操作：create');
      expect(answerPrompt).not.toContain('event note body');
    });

    it('injects cross-session history only when the new plan enables chat archive', async () => {
      const chatStore = ctx.app.get(ChatStore);
      const oldSession = chatStore.createSession('旧会话');
      chatStore.createMessage({ sessionId: oldSession.id, role: 'user', content: '机器人行业怎么看？' });
      chatStore.createMessage({ sessionId: oldSession.id, role: 'assistant', content: '重点看国产化率。' });
      chatStore.endSession(oldSession.id);
      await ctx.app.get(ChatArchiveService).scheduleSessionIndex(oldSession.id);
      const currentSession = chatStore.createSession('当前会话');
      ctx.mockLlm.onComplete((request) => {
        if (isPlanningRequest(request)) {
          return planningResponseV2({
            chatArchiveUse: true,
            chatArchiveQuery: '机器人行业',
          });
        }
        return '回答';
      });
      let answerPrompt = '';
      ctx.mockLlm.onStream((request) => {
        answerPrompt = getLastMessageText(request);
        return [{ type: 'done' }];
      });

      const progressEvents: Array<{ stage: string; chatArchiveTopicCount?: number }> = [];
      for await (const event of ragService.answer({
        question: '我们之前聊过机器人行业什么？',
        sessionId: currentSession.id,
        history: [],
      })) {
        if (event.type === 'progress') progressEvents.push(event);
      }

      expect(progressEvents).toContainEqual({ type: 'progress', stage: 'chat_archive_searching' });
      expect(progressEvents).toContainEqual(expect.objectContaining({
        type: 'progress',
        stage: 'chat_archive_done',
        chatArchiveTopicCount: 1,
      }));
      expect(answerPrompt).toContain('### 历史对话 [C1]');
      expect(answerPrompt).toContain('用户：机器人行业怎么看？');
      expect(answerPrompt).toContain('助手：重点看国产化率。');
    });

    it('uses Beijing time, frontend scope state, and natural-day calculation rules', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-07-13T03:34:23.000Z'));

      try {
        let planningSystemPrompt = '';
        let planningInput = '';
        ctx.mockLlm.onComplete((request) => {
          if (isPlanningRequest(request)) {
            planningSystemPrompt = getSystemText(request);
            planningInput = getLastMessageText(request);
            return planningResponse('');
          }
          return '回答';
        });

        const generator = ragService.answer({
          question: '帮我整理最近一周的笔记',
          history: [],
        });
        for await (const _event of generator) {
          // Consume the stream so query planning runs.
        }

        expect(planningSystemPrompt).toContain('按当前时间向前回溯 `N×24` 小时');
        expect(planningSystemPrompt).toContain('<recent_time_ranges>');
        expect(planningInput).toContain(
          '<current_datetime timezone="Asia/Shanghai">\n这是当前北京时间：\n2026-07-13 11:34:23\n</current_datetime>',
        );
        expect(planningInput).toContain('<scope_source>\n这是前端提供的笔记范围状态：\nno_frontend_scope\n</scope_source>');
        expect(planningInput).toContain(
          '<seven_days start="2026-07-06 11:34:23" end="2026-07-13 11:34:23" />',
        );
        expect(planningInput).toContain(
          '<user_query>\n这是用户本轮需要你处理的原始 Query：\n帮我整理最近一周的笔记\n</user_query>',
        );
        const planningCall = ctx.mockLlm.completeCalls.find((call) => isPlanningRequest(call.request));
        expect(planningCall?.options).toMatchObject({
          purpose: 'query-planning',
          config: expect.objectContaining({
            purpose: 'query-planning',
            model: 'mock-llm',
          }),
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it('runs query planning even when scope filters are provided', async () => {
      await seedNotes(ctx, [
        createTextNoteDto('阿里巴巴钉钉调整', 'content', ['互联网']),
        createTextNoteDto('腾讯财报', 'content', ['互联网']),
      ]);

      let planningCalled = false;
      let planningInput = '';
      ctx.mockLlm.onComplete((request) => {
        if (isPlanningRequest(request)) {
          planningCalled = true;
          planningInput = getLastMessageText(request);
          return planningResponse('');
        }
        return '回答';
      });

      const generator = ragService.answer({
        question: '有什么消息',
        scope: { title: '阿里巴巴', tags: ['互联网'] },
        history: [],
      });
      const events: unknown[] = [];
      for await (const event of generator) {
        events.push(event);
      }
      expect(events.length).toBeGreaterThan(0);
      expect(planningCalled).toBe(true);
      expect(planningInput).toContain('<scope_source>\n这是前端提供的笔记范围状态：\nfrontend_scope\n</scope_source>');
    });

    it('treats an empty frontend payload as no_frontend_scope and preserves planned filters', async () => {
      await seedNotes(ctx, [
        {
          ...createTextNoteDto('outside note', 'outside content'),
          updatedAt: '2026-07-24 15:51:41',
        },
        {
          ...createTextNoteDto('recent note', 'recent content'),
          updatedAt: '2026-07-26 15:51:41',
        },
      ]);

      let planningInput = '';
      ctx.mockLlm.onComplete((request) => {
        if (isPlanningRequest(request)) {
          planningInput = getLastMessageText(request);
          return planningResponseV2({
            knowledgeUse: true,
            updatedAtStart: '2026-07-25 15:51:41',
            updatedAtEnd: '2026-07-28 15:51:41',
          });
        }
        return '回答';
      });

      const events: unknown[] = [];
      for await (const event of ragService.answer({
        question: '总结这段时间的笔记',
        scope: {},
        history: [],
      })) {
        events.push(event);
      }

      expect(planningInput).toContain('<scope_source>\n这是前端提供的笔记范围状态：\nno_frontend_scope\n</scope_source>');
      const retrievalEvent = events.find((event) =>
        (event as { type: string }).type === 'retrieval'
      ) as { citations: { title: string }[] };
      expect(retrievalEvent.citations.map((citation) => citation.title)).toEqual([
        'recent note',
      ]);
    });

    it('normalizes Chinese 最近 N 天 expressions to rolling 24-hour ranges', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-07-13T16:14:57.000Z'));

      try {
        await seedNotes(ctx, [
          {
            ...createTextNoteDto('outside note', 'outside content'),
            updatedAt: '2026-07-11 00:14:56',
          },
          {
            ...createTextNoteDto('first included note', 'first included content'),
            updatedAt: '2026-07-11 00:14:57',
          },
          {
            ...createTextNoteDto('second included note', 'second included content'),
            updatedAt: '2026-07-14 00:14:57',
          },
        ]);

        ctx.mockLlm.onComplete((request) => {
          if (isPlanningRequest(request)) {
            return planningResponse('', {
              updated_at_start: '2026-07-11 00:00:00',
              updated_at_end: '2026-07-14 23:59:59',
            });
          }
          return '回答';
        });

        const events: unknown[] = [];
        const generator = ragService.answer({
          question: '最近三天的笔记内容中有哪些重点值得回顾',
          history: [],
        });
        for await (const event of generator) {
          events.push(event);
        }

        const retrievalEvent = events.find((event) =>
          (event as { type: string }).type === 'retrieval'
        ) as { citations: { title: string }[] };
        expect(retrievalEvent.citations.map((citation) => citation.title).sort()).toEqual([
          'first included note',
          'second included note',
        ]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('applies deterministic relative dates when query planning fails', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-03-01T04:00:00.000Z'));

      try {
        await seedNotes(ctx, [
          {
            ...createTextNoteDto('outside leap boundary', 'outside content'),
            updatedAt: '2026-02-26 11:59:59',
          },
          {
            ...createTextNoteDto('inside leap boundary', 'inside content'),
            updatedAt: '2026-02-26 12:00:00',
          },
        ]);
        ctx.mockLlm.onComplete((request) => {
          if (isPlanningRequest(request)) return 'invalid planning response';
          return '回答';
        });

        const events: unknown[] = [];
        const generator = ragService.answer({
          question: '过去3天的笔记',
          history: [],
        });
        for await (const event of generator) {
          events.push(event);
        }

        const retrievalEvent = events.find((event) =>
          (event as { type: string }).type === 'retrieval'
        ) as { citations: { title: string }[] };
        expect(retrievalEvent.citations.map((citation) => citation.title)).toEqual([
          'inside leap boundary',
        ]);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('scope filters merge with LLM-extracted filters', () => {
    it('matches the title filter as one whole phrase instead of separate words', async () => {
      await seedNotes(ctx, [
        createTextNoteDto('alpha middle beta', 'first content'),
        createTextNoteDto('alpha beta exact phrase', 'second content'),
      ]);
      installPlanningMock(ctx, '');

      const events: unknown[] = [];
      const generator = ragService.answer({
        question: '整理标题匹配的笔记',
        scope: { title: 'alpha beta' },
        history: [],
      });
      for await (const event of generator) {
        events.push(event);
      }

      const retrievalEvent = events.find((event) =>
        (event as { type: string }).type === 'retrieval'
      ) as { citations: { title: string }[] };
      expect(retrievalEvent.citations.map((citation) => citation.title)).toEqual([
        'alpha beta exact phrase',
      ]);
    });

    it('matches tag filters by the complete tag value', async () => {
      await seedNotes(ctx, [
        createTextNoteDto('partial tag note', 'first content', ['新能源行业']),
        createTextNoteDto('exact tag note', 'second content', ['新能源']),
      ]);
      installPlanningMock(ctx, '');

      const events: unknown[] = [];
      const generator = ragService.answer({
        question: '整理标签匹配的笔记',
        scope: { tags: ['新能源'] },
        history: [],
      });
      for await (const event of generator) {
        events.push(event);
      }

      const retrievalEvent = events.find((event) =>
        (event as { type: string }).type === 'retrieval'
      ) as { citations: { title: string }[] };
      expect(retrievalEvent.citations.map((citation) => citation.title)).toEqual([
        'exact tag note',
      ]);
    });

    it('uses user title over LLM title', async () => {
      await seedNotes(ctx, [
        createTextNoteDto('target note', 'target content'),
        createTextNoteDto('other note', 'other content'),
      ]);

      let rerankQuery = '';
      ctx.mockLlm.onComplete((request) => {
        if (isPlanningRequest(request)) {
          return planningResponse('content', { title: 'other' });
        }
        return '回答';
      });
      ctx.mockReranker.rerank = vi.fn((query: string, documents: { id: string; text: string }[]) => {
        rerankQuery = query;
        return Promise.resolve(documents.map((doc, index) => ({
          id: doc.id,
          index,
          score: documents.length - index,
          text: doc.text,
        })));
      });

      const generator = ragService.answer({
        question: 'content',
        scope: { title: 'target' },
        history: [],
      });
      const events: unknown[] = [];
      for await (const event of generator) {
        events.push(event);
      }
      expect(events.length).toBeGreaterThan(0);
      expect(rerankQuery).toBe('content');
      // target note is included, other note is filtered out by user title.
      // We verify by checking that the final citation only contains target content.
      // Since mockReranker returns all documents, if other note were not filtered it would be reranked too.
      // The cleanest verification is that the retrieval event contains only one citation.
      const retrievalEvent = events.find((e) => (e as { type: string }).type === 'retrieval') as { citations: { title: string }[] };
      expect(retrievalEvent.citations).toHaveLength(1);
      expect(retrievalEvent.citations[0].title).toBe('target note');
    });

    it('uses user tags over LLM tags', async () => {
      await seedNotes(ctx, [
        createTextNoteDto('target note', 'content', ['target-tag']),
        createTextNoteDto('other note', 'content', ['other-tag']),
      ]);

      ctx.mockLlm.onComplete((request) => {
        if (isPlanningRequest(request)) {
          return planningResponse('content', { tags: ['other-tag'] });
        }
        return '回答';
      });

      const generator = ragService.answer({
        question: 'content',
        scope: { tags: ['target-tag'] },
        history: [],
      });
      const events: unknown[] = [];
      for await (const event of generator) {
        events.push(event);
      }
      const retrievalEvent = events.find((e) => (e as { type: string }).type === 'retrieval') as { citations: { title: string }[] };
      expect(retrievalEvent.citations).toHaveLength(1);
      expect(retrievalEvent.citations[0].title).toBe('target note');
    });

    it('matches any selected tag instead of requiring all tags', async () => {
      await seedNotes(ctx, [
        createTextNoteDto('first matching note', 'shared content', ['tag-a']),
        createTextNoteDto('second matching note', 'shared content', ['tag-b']),
        createTextNoteDto('non-matching note', 'shared content', ['tag-c']),
      ]);

      installPlanningMock(ctx, 'shared content');

      const generator = ragService.answer({
        question: 'shared content',
        scope: { tags: ['tag-a', 'tag-b'] },
        history: [],
      });
      const events: unknown[] = [];
      for await (const event of generator) {
        events.push(event);
      }

      const retrievalEvent = events.find((e) => (e as { type: string }).type === 'retrieval') as { citations: { title: string }[] };
      expect(retrievalEvent.citations.map((citation) => citation.title).sort()).toEqual([
        'first matching note',
        'second matching note',
      ]);
    });

    it('filters by updated_at and uses user date range over LLM date range', async () => {
      await seedNotes(ctx, [
        {
          ...createTextNoteDto('target note', 'content'),
          createdAt: '2026-06-30 00:00:00',
          updatedAt: '2026-07-07 00:00:00',
        },
        {
          ...createTextNoteDto('before boundary note', 'content'),
          createdAt: '2026-07-10 00:00:00',
          updatedAt: '2026-07-06 23:59:59',
        },
      ]);

      ctx.mockLlm.onComplete((request) => {
        if (isPlanningRequest(request)) {
          return planningResponse('content', {
            updated_at_start: '2026-06-01 00:00:00',
            updated_at_end: '2026-06-30 23:59:59',
          });
        }
        return '回答';
      });

      const generator = ragService.answer({
        question: 'content',
        scope: { updatedAtStart: '2026-07-07 00:00:00', updatedAtEnd: '2026-07-13 23:59:59' },
        history: [],
      });
      const events: unknown[] = [];
      for await (const event of generator) {
        events.push(event);
      }
      const retrievalEvent = events.find((e) => (e as { type: string }).type === 'retrieval') as { citations: { title: string }[] };
      expect(retrievalEvent.citations).toHaveLength(1);
      expect(retrievalEvent.citations[0].title).toBe('target note');
    });
  });

  describe('unified retrieval_query usage', () => {
    it('keeps tokenized OR matching for RAG BM25 retrieval', async () => {
      const [note] = await seedNotes(ctx, [
        createTextNoteDto('新能源竞争', '新能源汽车行业竞争加剧'),
      ]);
      installPlanningMock(ctx, '新能源 竞争');
      const searchFts = vi.spyOn(ctx.app.get(NoteIndexStore), 'searchFts');

      const generator = ragService.answer({
        question: '分析新能源竞争',
        history: [],
      });
      for await (const _event of generator) {
        // Consume the stream so BM25 retrieval runs.
      }

      expect(searchFts).toHaveBeenCalledWith(
        expect.stringContaining(' OR '),
        expect.any(Number),
        [note.id],
      );
    });

    it('uses LLM retrieval_query for recall and rerank', async () => {
      await seedNotes(ctx, [
        createTextNoteDto('新能源车', '新能源汽车行业竞争加剧'),
      ]);

      let rerankQuery = '';
      ctx.mockLlm.onComplete((request) => {
        if (isPlanningRequest(request)) {
          return planningResponse('新能源汽车竞争');
        }
        return '新能源汽车行业竞争激烈。';
      });
      ctx.mockReranker.rerank = vi.fn((query: string, documents: { id: string; text: string }[]) => {
        rerankQuery = query;
        return Promise.resolve(documents.map((doc, index) => ({
          id: doc.id,
          index,
          score: documents.length - index,
          text: doc.text,
        })));
      });

      const generator = ragService.answer({
        question: '帮我总结我的笔记里新能源汽车竞争怎么样',
        history: [],
      });
      const events: unknown[] = [];
      for await (const event of generator) {
        events.push(event);
      }
      expect(events.some((e) => (e as { type: string }).type === 'done')).toBe(true);
      expect(rerankQuery).toBe('新能源汽车竞争');
    });

    it('falls back to raw question when planning fails', async () => {
      await seedNotes(ctx, [
        createTextNoteDto('新能源车', '新能源汽车行业竞争加剧'),
      ]);

      const embedQuerySpy = vi.spyOn(ctx.mockEmbedding, 'embedQuery');
      ctx.mockLlm.onComplete((request) => {
        if (isPlanningRequest(request)) {
          return 'invalid json { missing closing';
        }
        return '回答';
      });

      const generator = ragService.answer({
        question: '帮我总结我的笔记里新能源汽车竞争怎么样',
        history: [],
      });
      const events: unknown[] = [];
      for await (const event of generator) {
        events.push(event);
      }
      expect(embedQuerySpy).toHaveBeenCalledWith('帮我总结我的笔记里新能源汽车竞争怎么样');
    });

    it('skips retrieval when retrieval_query is empty', async () => {
      await seedNotes(ctx, [
        createTextNoteDto('recent note', 'recent content'),
      ]);

      ctx.mockLlm.onComplete((request) => {
        if (isPlanningRequest(request)) {
          return planningResponse('');
        }
        return '回答';
      });
      ctx.mockEmbedding.embedQuery = vi.fn(() => {
        throw new Error('embedQuery should not be called with empty retrieval_query');
      });

      const generator = ragService.answer({
        question: '帮我整理最近一周的笔记',
        history: [],
      });
      const events: unknown[] = [];
      for await (const event of generator) {
        events.push(event);
      }
      expect(events.some((e) => (e as { type: string }).type === 'done')).toBe(true);
    });
  });

  describe('hybrid retrieval fusion', () => {
    it('keeps a top BM25-only candidate while limiting each note to four rerank documents', async () => {
      const [note] = await seedNotes(ctx, [
        createTextNoteDto('fusion note', 'seed content'),
      ]);
      installPlanningMock(ctx, 'fusion query');

      const noteIndexStore = ctx.app.get(NoteIndexStore);
      const baseChunk = noteIndexStore.listChunksByNoteId(note.id)[0];
      expect(baseChunk).toBeDefined();

      const vectorChunks: IndexedChunkSearchResult[] = Array.from({ length: 30 }, (_, index) => ({
        ...baseChunk,
        id: `vector-${index}`,
        chunk_index: index,
        content: `vector content ${index}`,
        score: 0.1 + index * 0.001,
      }));
      const keywordChunk: IndexedChunkSearchResult = {
        ...baseChunk,
        id: 'keyword-only',
        chunk_index: 30,
        content: 'exact keyword match',
        score: -100,
      };
      const chunksByIndex = new Map(
        [...vectorChunks, keywordChunk].map((chunk) => [chunk.chunk_index, chunk]),
      );

      vi.spyOn(noteIndexStore, 'searchVector').mockReturnValue(vectorChunks);
      vi.spyOn(noteIndexStore, 'searchFts').mockReturnValue([keywordChunk]);
      vi.spyOn(noteIndexStore, 'listNeighborChunks').mockImplementation((_noteId, chunkIndex) => {
        const chunk = chunksByIndex.get(chunkIndex);
        return chunk ? [chunk] : [];
      });

      let rerankedDocumentIds: string[] = [];
      ctx.mockReranker.rerank = vi.fn((_query: string, documents: { id: string; text: string }[]) => {
        rerankedDocumentIds = documents.map((document) => document.id);
        return Promise.resolve(documents.slice(0, 10).map((document, index) => ({
          id: document.id,
          index,
          score: documents.length - index,
          text: document.text,
        })));
      });

      const generator = ragService.answer({
        question: 'fusion query',
        history: [],
      });
      for await (const _event of generator) {
        // Consume the stream so retrieval and reranking complete.
      }

      expect(rerankedDocumentIds).toHaveLength(4);
      expect(rerankedDocumentIds).toContain(keywordChunk.id);
    });

    it('filters reranked results by note-level and chunk-level relevance thresholds', async () => {
      const [relevantNote, noiseNote] = await seedNotes(ctx, [
        createTextNoteDto('relevant note', 'relevant seed content'),
        createTextNoteDto('noise note', 'noise seed content'),
      ]);
      installPlanningMock(ctx, 'semiconductor weekly outlook');

      const noteIndexStore = ctx.app.get(NoteIndexStore);
      const relevantBase = noteIndexStore.listChunksByNoteId(relevantNote.id)[0];
      const noiseBase = noteIndexStore.listChunksByNoteId(noiseNote.id)[0];
      expect(relevantBase).toBeDefined();
      expect(noiseBase).toBeDefined();

      const chunks: IndexedChunkSearchResult[] = [
        {
          ...relevantBase,
          id: 'relevant-high',
          chunk_index: 0,
          content: 'relevant high-score content',
          score: 0.1,
        },
        {
          ...relevantBase,
          id: 'relevant-supporting',
          chunk_index: 1,
          content: 'relevant supporting content',
          score: 0.2,
        },
        {
          ...relevantBase,
          id: 'relevant-too-low',
          chunk_index: 2,
          content: 'relevant below chunk threshold',
          score: 0.3,
        },
        {
          ...noiseBase,
          id: 'noise-high-chunk',
          chunk_index: 0,
          content: 'noise content with a moderately high chunk score',
          score: 0.4,
        },
      ];
      const chunksByIndex = new Map(
        chunks.map((chunk) => [`${chunk.note_id}:${chunk.chunk_index}`, chunk]),
      );

      vi.spyOn(noteIndexStore, 'searchVector').mockReturnValue(chunks);
      vi.spyOn(noteIndexStore, 'searchFts').mockReturnValue([]);
      vi.spyOn(noteIndexStore, 'listNeighborChunks').mockImplementation((noteId, chunkIndex) => {
        const chunk = chunksByIndex.get(`${noteId}:${chunkIndex}`);
        return chunk ? [chunk] : [];
      });

      const rerankScores = new Map([
        ['relevant-high', 0.52],
        ['relevant-supporting', 0.33],
        ['relevant-too-low', 0.2],
        ['noise-high-chunk', 0.42],
      ]);
      ctx.mockReranker.rerank = vi.fn((_query: string, documents: { id: string; text: string }[]) => (
        Promise.resolve(documents.map((document, index) => ({
          id: document.id,
          index,
          score: rerankScores.get(document.id) ?? 0,
          text: document.text,
        })))
      ));

      let answerPrompt = '';
      ctx.mockLlm.onStream((request) => {
        answerPrompt = getLastMessageText(request);
        return [{ type: 'done' }];
      });

      const generator = ragService.answer({
        question: 'semiconductor weekly outlook',
        history: [],
      });
      for await (const _event of generator) {
        // Consume the stream so filtering and prompt assembly complete.
      }

      expect(answerPrompt).toContain('relevant high-score content');
      expect(answerPrompt).toContain('relevant supporting content');
      expect(answerPrompt).not.toContain('relevant below chunk threshold');
      expect(answerPrompt).not.toContain('noise content with a moderately high chunk score');
    });

    it('does not fall back to whole filtered notes when every reranked chunk is below threshold', async () => {
      const [note] = await seedNotes(ctx, [
        {
          ...createTextNoteDto('filtered low-score note', 'whole note fallback must stay hidden'),
          updatedAt: '2026-07-27 12:00:00',
        },
      ]);
      installPlanningMock(ctx, 'semiconductor weekly outlook', {
        updated_at_start: '2026-07-23 00:00:00',
        updated_at_end: '2026-07-29 23:59:59',
      });

      const noteIndexStore = ctx.app.get(NoteIndexStore);
      const baseChunk = noteIndexStore.listChunksByNoteId(note.id)[0];
      expect(baseChunk).toBeDefined();
      vi.spyOn(noteIndexStore, 'searchVector').mockReturnValue([{
        ...baseChunk,
        score: 0.1,
      }]);
      vi.spyOn(noteIndexStore, 'searchFts').mockReturnValue([]);
      vi.spyOn(noteIndexStore, 'listNeighborChunks').mockReturnValue([baseChunk]);
      ctx.mockReranker.rerank = vi.fn((_query: string, documents: { id: string; text: string }[]) => (
        Promise.resolve(documents.map((document, index) => ({
          id: document.id,
          index,
          score: 0.2,
          text: document.text,
        })))
      ));

      let answerPrompt = '';
      ctx.mockLlm.onStream((request) => {
        answerPrompt = getLastMessageText(request);
        return [{ type: 'done' }];
      });

      const generator = ragService.answer({
        question: 'semiconductor weekly outlook',
        history: [],
      });
      for await (const _event of generator) {
        // Consume the stream so filtering and prompt assembly complete.
      }

      expect(answerPrompt).toContain('<knowledge_base_notes>\n这是系统为本轮召回的个人知识库笔记：\n无\n</knowledge_base_notes>');
      expect(answerPrompt).not.toContain('whole note fallback must stay hidden');
    });
  });

  describe('acceptance 10: citation labels and chunk numbering', () => {
    it('assembles note metadata for note chunks', async () => {
      installPlanningMock(ctx, 'chunk topic');
      const [note] = await seedNotes(ctx, [
        {
          ...createTextNoteDto('chunk note', 'chunk topic content', ['行业', '跟踪']),
          updatedAt: '2026-07-09 10:11:12',
        },
      ]);

      let answerPrompt = '';
      ctx.mockLlm.onStream((request) => {
        answerPrompt = getLastMessageText(request);
        return [{ type: 'done' }];
      });

      const generator = ragService.answer({
        question: 'chunk topic',
        history: [],
      });
      for await (const _event of generator) {
        // Consume the stream so retrieval and prompt assembly complete.
      }

      expect(answerPrompt).toContain(
        `### 笔记 [1]\n标题：chunk note\n标签：行业、跟踪\n时间：${note.updated_at}`,
      );
      expect(answerPrompt).toContain('#### 片段 [1-1]');
      expect(answerPrompt).toContain('来源：用户笔记');
      expect(answerPrompt).toContain('发布时间：无');
    });

    it('produces citation labels with chunk indexes for long notes', async () => {
      installPlanningMock(ctx, 'content');

      const longContent = 'A'.repeat(5000);
      const [note] = await seedNotes(ctx, [
        createTextNoteDto('long note', longContent),
      ]);

      const generator = ragService.answer({
        question: 'content',
        history: [],
      });
      const events: unknown[] = [];
      let result = await generator.next();
      while (!result.done) {
        events.push(result.value);
        result = await generator.next();
      }
      const citations = result.value;
      expect(citations.length).toBeGreaterThan(0);
      expect(citations[0].noteId).toBe(note.id);
      expect(citations[0].updatedAt).toBe(note.updated_at);
      expect(citations[0].label).toBe('[1]');
      expect(citations[0].preview).toBe(`${'A'.repeat(120)}...`);
      expect(citations[0].chunks.length).toBeGreaterThan(0);
      expect(citations[0].chunks[0].label).toMatch(/^\[1-\d+\]$/);
    });
  });

  describe('acceptance 8: text and voice share retrieval system', () => {
    it('retrieves both text and polished voice notes', async () => {
      installPlanningMock(ctx, '新能源');
      ctx.mockLlm.onComplete((request) => {
        const text = getLastMessageText(request);
        if (isPlanningRequest(request)) {
          return planningResponse('新能源');
        }
        if (text.includes('润色')) {
          return JSON.stringify({
            title: '新能源车竞争',
            tags: ['新能源'],
            contentMarkdown: '新能源汽车行业竞争加剧。',
          });
        }
        return '回答';
      });

      await seedNotes(ctx, [createTextNoteDto('text note', '新能源汽车销量创新高')]);
      const voice = await noteService.create(createVoiceNoteDto('新能源竞争'));
      await noteService.polish(voice.id);
      await ctx.app.get(NoteIndexService).waitForIdle();

      const generator = ragService.answer({
        question: '新能源',
        history: [],
      });
      const events: unknown[] = [];
      for await (const event of generator) {
        events.push(event);
      }
      expect(events.some((e) => (e as { type: string }).type === 'done')).toBe(true);
    });
  });
});
