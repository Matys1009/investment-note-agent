import { ConflictException, Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RagService } from '../../../server/src/services/rag.service';
import { MemoryService } from '../../../server/src/services/memory.service';
import { closeTestApp, createTestApp, seedNotes, TestAppContext } from '../test-utils';
import { createTextNoteDto } from '../fixtures/notes';
import { ChatStore } from '../../../server/src/store/chat.store';
import { AppConfigService } from '../../../server/src/config/app-config.service';

function lastMessageText(request: { messages: Array<{ content: string | Array<{ text: string }> }> }): string {
  const content = request.messages.at(-1)?.content;
  return typeof content === 'string' ? content : content?.map((item) => item.text).join('\n') ?? '';
}

function firstMessageText(request: { messages: Array<{ content: string | Array<{ text: string }> }> }): string {
  const content = request.messages[0]?.content;
  return typeof content === 'string' ? content : content?.map((item) => item.text).join('\n') ?? '';
}

function systemText(request: { system?: Array<{ text: string }> }): string {
  return request.system?.map((item) => item.text).join('\n') ?? '';
}

describe('MemoryService', () => {
  let ctx: TestAppContext;
  let service: MemoryService;

  beforeEach(async () => {
    ctx = await createTestApp();
    service = ctx.app.get(MemoryService);
  });

  afterEach(async () => {
    await closeTestApp(ctx);
    vi.restoreAllMocks();
  });

  it('manages fixed-category memories with profile versions and enable state', async () => {
    expect(service.getProfile()).toMatchObject({ enabled: true, version: 0, items: [] });

    const created = await service.createItem({
      category: 'response_preference',
      content: '以后回答先给结论',
      expectedVersion: 0,
    });
    expect(created.version).toBe(1);
    expect(created.items[0]).toMatchObject({
      category: 'response_preference',
      content: '以后回答先给结论',
      origin: 'user_manual',
    });

    const updated = await service.updateItem(created.items[0].id, {
      category: 'analysis_preference',
      content: '分析公司时先讲风险',
      expectedVersion: 1,
    });
    expect(updated.version).toBe(2);
    expect(updated.items[0]).toMatchObject({
      category: 'analysis_preference',
      content: '分析公司时先讲风险',
    });

    const disabled = await service.setEnabled(false, 2);
    expect(disabled).toMatchObject({ enabled: false, version: 3 });
    expect(disabled.items).toHaveLength(1);
    expect(service.formatActiveProfile()).toBe('');
    await expect(service.updateItem(created.items[0].id, {
      category: 'analysis_preference',
      content: '过期修改',
      expectedVersion: 1,
    })).rejects.toBeInstanceOf(ConflictException);
  });

  it('extracts explicit realtime memory once per query and applies the batch atomically', async () => {
    ctx.mockLlm.onComplete((request, options) => {
      if (options.purpose === 'memory-extraction') {
        expect(systemText(request)).toContain('当前用户 Query 是触发记忆操作的唯一依据');
        expect(request.messages).toHaveLength(1);
        expect(Array.isArray(request.messages[0].content)).toBe(true);
        const content = request.messages[0].content;
        if (!Array.isArray(content)) throw new Error('memory extractor content must be an array');
        expect(content.map((block) => block.text.match(/^<([^>]+)>/)?.[1])).toEqual([
          'current_memory_items',
          'recent_conversation_rounds',
          'user_query',
        ]);
        expect(lastMessageText(request)).toContain(
          '<user_query>\n这是用户本轮需要你处理的原始 Query：\n以后帮我长期关注机器人产业链\n</user_query>',
        );
        expect(lastMessageText(request)).toContain('<recent_conversation_rounds>');
        expect(lastMessageText(request)).toContain('<current_memory_items>');
        return JSON.stringify({
          operations: [{
            operation: 'add',
            category: 'long_term_interest',
            content: '长期关注机器人产业链',
          }],
        });
      }
      return undefined;
    });

    const first = await service.extractRealtime({
      queryId: 'query-1',
      sessionId: 'session-1',
      query: '以后帮我长期关注机器人产业链',
      history: [],
    });
    expect(first).toEqual({
      changed: true,
      version: 1,
      changes: [{
        operation: 'add',
        category: 'long_term_interest',
        content: '长期关注机器人产业链',
      }],
    });
    expect(service.getProfile().items).toEqual([
      expect.objectContaining({
        category: 'long_term_interest',
        content: '长期关注机器人产业链',
        origin: 'realtime_extractor',
      }),
    ]);

    const second = await service.extractRealtime({
      queryId: 'query-1',
      sessionId: 'session-1',
      query: '以后帮我长期关注机器人产业链',
      history: [],
    });
    expect(second).toEqual({ changed: false, version: 1, changes: [] });
    expect(ctx.mockLlm.completeCalls.filter((call) => call.options.purpose === 'memory-extraction'))
      .toHaveLength(1);
  });

  it('silently skips realtime extraction when the profile is disabled', async () => {
    await service.setEnabled(false, 0);
    const progressEvents: string[] = [];

    const extraction = service.startRealtimeExtraction({
      queryId: 'query-disabled',
      sessionId: 'session-1',
      query: '以后帮我长期关注机器人产业链',
      history: [],
      onProgress: (event) => progressEvents.push(event.stage),
    });

    await expect(extraction.userProfile).resolves.toBe('');
    await expect(extraction.persistence).resolves.toEqual({
      changed: false,
      version: 1,
      changes: [],
    });
    expect(progressEvents).toEqual([]);
    expect(ctx.mockLlm.completeCalls.filter((call) => call.options.purpose === 'memory-extraction'))
      .toHaveLength(0);
  });

  it('describes added, updated and deleted memories for the realtime detail view', async () => {
    const first = await service.createItem({
      category: 'response_preference',
      content: '回答简洁',
      expectedVersion: 0,
    });
    const second = await service.createItem({
      category: 'current_goal',
      content: '建立旧估值模板',
      expectedVersion: 1,
    });
    const updatedEvents: Array<{ stage: string; changes?: unknown }> = [];
    ctx.mockLlm.onComplete((_request, options) => {
      if (options.purpose === 'memory-extraction') {
        return JSON.stringify({
          operations: [
            {
              operation: 'update',
              memory_id: first.items[0].id,
              category: 'analysis_preference',
              content: '先讲风险，再给结论',
            },
            {
              operation: 'delete',
              memory_id: second.items.find((item) => item.category === 'current_goal')!.id,
            },
            {
              operation: 'add',
              category: 'long_term_interest',
              content: '长期关注机器人行业',
            },
          ],
        });
      }
      return undefined;
    });

    const extraction = service.startRealtimeExtraction({
      queryId: 'query-change-details',
      sessionId: 'session-1',
      query: '更新回答偏好，删除旧目标，并记住机器人关注方向',
      history: [],
      onProgress: (event) => updatedEvents.push(event),
    });

    await expect(extraction.persistence).resolves.toMatchObject({
      changed: true,
      changes: [
        {
          operation: 'update',
          category: 'analysis_preference',
          content: '先讲风险，再给结论',
          previousContent: '回答简洁',
        },
        {
          operation: 'delete',
          category: 'current_goal',
          content: '建立旧估值模板',
        },
        {
          operation: 'add',
          category: 'long_term_interest',
          content: '长期关注机器人行业',
        },
      ],
    });
    expect(updatedEvents.at(-1)).toMatchObject({
      stage: 'updated',
      changes: [
        { operation: 'update', previousContent: '回答简洁' },
        { operation: 'delete', content: '建立旧估值模板' },
        { operation: 'add', content: '长期关注机器人行业' },
      ],
    });
  });

  it('publishes the projected profile as soon as extraction completes', async () => {
    ctx.mockLlm.onComplete((_request, options) => {
      if (options.purpose === 'memory-extraction') {
        return JSON.stringify({
          operations: [{
            operation: 'add',
            category: 'current_goal',
            content: '持续完善机器人估值框架',
          }],
        });
      }
      return undefined;
    });

    const extraction = service.startRealtimeExtraction({
      queryId: 'query-projected-profile',
      sessionId: 'session-1',
      query: '以后持续帮我完善机器人估值框架',
      history: [],
    });
    const projectedProfile = await extraction.userProfile;

    expect(projectedProfile).toContain('<user_profile version="1">');
    expect(projectedProfile).toContain('这是你长期观察用户行为同时与用户沟通记录下的用户画像：');
    expect(projectedProfile).toContain('持续完善机器人估值框架');

    await extraction.persistence;
    expect(service.getProfile()).toMatchObject({ version: 1 });
  });

  it('rejects an invalid extractor batch without partially writing valid operations', async () => {
    ctx.mockLlm.onComplete((_request, options) => {
      if (options.purpose === 'memory-extraction') {
        return JSON.stringify({
          operations: [
            { operation: 'add', category: 'current_goal', content: '建立估值模板' },
            { operation: 'add', category: 'portfolio', content: '持仓 100 股' },
          ],
        });
      }
      return undefined;
    });

    const result = await service.extractRealtime({
      queryId: 'query-invalid',
      sessionId: 'session-1',
      query: '记录这些内容',
      history: [],
    });

    expect(result).toEqual({ changed: false, version: 0, changes: [] });
    expect(service.getProfile().items).toEqual([]);
  });

  it('injects enabled profile memory into answer context and stops injection when disabled', async () => {
    await service.createItem({
      category: 'response_preference',
      content: '回答时先给结论',
      expectedVersion: 0,
    });
    const [note] = await seedNotes(ctx, [createTextNoteDto('记忆注入', '测试正文')]);
    const prompts: string[] = [];
    ctx.mockLlm.onStream((request) => {
      prompts.push(firstMessageText(request));
      return [{ type: 'done' }];
    });

    for await (const _event of ctx.app.get(RagService).answer({
      question: '请回答',
      noteIds: [note.id],
      history: [],
    })) {
      // consume
    }
    expect(prompts[0]).toContain('<user_profile version="1">');
    expect(prompts[0]).toContain('### 回答偏好\n- 回答时先给结论');

    await service.setEnabled(false, 1);
    for await (const _event of ctx.app.get(RagService).answer({
      question: '再次回答',
      noteIds: [note.id],
      history: [],
    })) {
      // consume
    }
    expect(prompts[1]).toContain('<user_profile>\n这是你长期观察用户行为同时与用户沟通记录下的用户画像：\n无\n</user_profile>');
    expect(prompts[1]).not.toContain('回答时先给结论');
  });

  it('summarizes after the configured number of ended non-empty sessions', async () => {
    const chatStore = ctx.app.get(ChatStore);
    vi.spyOn(ctx.app.get(AppConfigService), 'getMemoryConfig')
      .mockReturnValue({ summarizationIntervalSessions: 4 });
    const emptySession = chatStore.createSession('空会话');
    chatStore.endSession(emptySession.id);

    const queryIds: string[] = [];
    const sessionIds: string[] = [];
    for (let index = 0; index < 4; index += 1) {
      const session = chatStore.createSession(`周期整理 ${index + 1}`);
      sessionIds.push(session.id);
      queryIds.push(chatStore.createMessage({
        sessionId: session.id,
        role: 'user',
        content: index % 2 === 0 ? '我长期关注低空经济' : '继续跟踪低空经济行业',
      }).id);
      chatStore.createMessage({
        sessionId: session.id,
        role: 'assistant',
        content: `第 ${index + 1} 轮回答`,
      });
      if (index < 3) chatStore.endSession(session.id);
    }
    ctx.mockLlm.onComplete((request, options) => {
      if (options.purpose === 'memory-summarization') {
        expect(systemText(request)).toContain('合并重复记忆、修正旧记忆');
        expect(request.messages).toHaveLength(1);
        expect(lastMessageText(request)).toContain('<current_memory_items>');
        expect(lastMessageText(request)).toContain('<new_conversation_rounds>');
        return JSON.stringify({
          operations: [{
            operation: 'add',
            category: 'long_term_interest',
            content: '长期关注低空经济行业',
            evidence_query_ids: [queryIds[0], queryIds[2]],
          }],
        });
      }
      return undefined;
    });

    const beforeLastSessionEnds = await service.maybeSummarize();
    expect(beforeLastSessionEnds).toEqual({ changed: false, version: 0 });
    expect(ctx.mockLlm.completeCalls.filter((call) => call.options.purpose === 'memory-summarization'))
      .toHaveLength(0);

    chatStore.endSession(sessionIds[3]);
    const result = await service.maybeSummarize();
    expect(result).toEqual({ changed: true, version: 1 });
    expect(service.getProfile().items).toEqual([
      expect.objectContaining({
        category: 'long_term_interest',
        content: '长期关注低空经济行业',
        origin: 'summarizer',
      }),
    ]);

    const duplicateRun = await service.maybeSummarize();
    expect(duplicateRun).toEqual({ changed: false, version: 1 });
    expect(ctx.mockLlm.completeCalls.filter((call) => call.options.purpose === 'memory-summarization'))
      .toHaveLength(1);
  });

  it('does not persist a session summary if the session is reopened during extraction', async () => {
    const chatStore = ctx.app.get(ChatStore);
    vi.spyOn(ctx.app.get(AppConfigService), 'getMemoryConfig')
      .mockReturnValue({ summarizationIntervalSessions: 1 });
    const session = chatStore.createSession('可重新打开会话');
    const queryIds = ['我长期关注机器人', '我会持续跟踪机器人行业'].map((content, index) => {
      const query = chatStore.createMessage({
        sessionId: session.id,
        role: 'user',
        content,
      });
      chatStore.createMessage({
        sessionId: session.id,
        role: 'assistant',
        content: `回答 ${index + 1}`,
      });
      return query.id;
    });
    chatStore.endSession(session.id);

    let releaseExtraction!: () => void;
    let markExtractionStarted!: () => void;
    const extractionStarted = new Promise<void>((resolve) => { markExtractionStarted = resolve; });
    const extractionGate = new Promise<void>((resolve) => { releaseExtraction = resolve; });
    ctx.mockLlm.onComplete(async (_request, options) => {
      if (options.purpose !== 'memory-summarization') return undefined;
      markExtractionStarted();
      await extractionGate;
      return JSON.stringify({
        operations: [{
          operation: 'add',
          category: 'long_term_interest',
          content: '长期关注机器人行业',
          evidence_query_ids: queryIds,
        }],
      });
    });

    const pending = service.maybeSummarize();
    await extractionStarted;
    chatStore.reopenSession(session.id);
    releaseExtraction();

    expect(await pending).toEqual({ changed: false, version: 0 });
    expect(service.getProfile().items).toEqual([]);

    chatStore.endSession(session.id);
    expect(await service.maybeSummarize()).toEqual({ changed: true, version: 1 });
  });

  it('does not block manual memory writes while realtime extraction is calling the LLM', async () => {
    let releaseExtraction!: () => void;
    ctx.mockLlm.onComplete(async (_request, options) => {
      if (options.purpose !== 'memory-extraction') return undefined;
      await new Promise<void>((resolve) => { releaseExtraction = resolve; });
      return JSON.stringify({ operations: [] });
    });

    const extraction = service.startRealtimeExtraction({
      queryId: 'queued-query',
      sessionId: 'queued-session',
      query: '这是一条临时问题',
      history: [],
    });
    let manualFinished = false;
    const manual = service.createItem({
      category: 'response_preference',
      content: '回答时先给结论',
      expectedVersion: 0,
    }).then((result) => {
      manualFinished = true;
      return result;
    });

    await vi.waitFor(() => expect(releaseExtraction).toBeTypeOf('function'));
    await vi.waitFor(() => expect(manualFinished).toBe(true));
    releaseExtraction();
    const result = await manual;
    const extractionResult = await extraction.persistence;

    expect(result.items).toEqual([
      expect.objectContaining({ content: '回答时先给结论', origin: 'user_manual' }),
    ]);
    expect(extractionResult.changed).toBe(false);
  });

  it('summarizes all conversations from the previous Beijing calendar day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-07-28T04:00:00.000Z'));
    const chatStore = ctx.app.get(ChatStore);
    const session = chatStore.createSession('每日整理');
    const queryIds = [
      chatStore.createMessage({ sessionId: session.id, role: 'user', content: '我长期关注机器人' }).id,
      chatStore.createMessage({ sessionId: session.id, role: 'assistant', content: '已记录关注方向' }).id,
      chatStore.createMessage({ sessionId: session.id, role: 'user', content: '机器人仍是长期研究重点' }).id,
      chatStore.createMessage({ sessionId: session.id, role: 'assistant', content: '继续跟踪产业链' }).id,
    ];
    const userQueryIds = [queryIds[0], queryIds[2]];
    ctx.mockLlm.onComplete((_request, options) => {
      if (options.purpose === 'memory-summarization') {
        return JSON.stringify({
          operations: [{
            operation: 'add',
            category: 'long_term_interest',
            content: '长期关注机器人产业链',
            evidence_query_ids: userQueryIds,
          }],
        });
      }
      return undefined;
    });

    const result = await service.summarizePreviousBeijingDay(
      new Date('2026-07-28T16:00:00.000Z'),
    );

    expect(result).toEqual({ changed: true, version: 1 });
    expect(service.getProfile().items[0]).toMatchObject({
      content: '长期关注机器人产业链',
      origin: 'summarizer',
    });
    vi.useRealTimers();
  });

  it('logs memory lifecycle metadata without logging query or memory content', async () => {
    const logSpy = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const privateQuery = '以后长期关注绝密机器人计划';
    const privateMemory = '长期关注绝密机器人计划';
    ctx.mockLlm.onComplete((_request, options) => {
      if (options.purpose === 'memory-extraction') {
        return JSON.stringify({
          operations: [{
            operation: 'add',
            category: 'long_term_interest',
            content: privateMemory,
          }],
        });
      }
      return undefined;
    });

    await service.extractRealtime({
      queryId: 'query-log-test',
      sessionId: 'session-log-test',
      query: privateQuery,
      history: [],
    });

    const events = logSpy.mock.calls
      .map(([value]) => typeof value === 'string' ? value : '')
      .filter((value) => value.includes('memory_extraction_'));
    expect(events.some((value) => value.includes('memory_extraction_started'))).toBe(true);
    expect(events.some((value) => value.includes('memory_extraction_completed'))).toBe(true);
    expect(events.join('\n')).not.toContain(privateQuery);
    expect(events.join('\n')).not.toContain(privateMemory);
    expect(events.join('\n')).toContain('"operation":"add"');
    expect(events.join('\n')).toContain('"category":"long_term_interest"');
  });
});
