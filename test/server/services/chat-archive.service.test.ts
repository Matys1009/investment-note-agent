import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatArchiveService } from '../../../server/src/services/chat-archive.service';
import { ChatArchiveStore } from '../../../server/src/store/chat-archive.store';
import { ChatStore } from '../../../server/src/store/chat.store';
import { ResearchTopicStore } from '../../../server/src/store/research-topic.store';
import { closeTestApp, createTestApp, TestAppContext } from '../test-utils';

describe('ChatArchiveService', () => {
  let ctx: TestAppContext;
  let chatStore: ChatStore;
  let service: ChatArchiveService;

  beforeEach(async () => {
    ctx = await createTestApp();
    chatStore = ctx.app.get(ChatStore);
    service = ctx.app.get(ChatArchiveService);
  });

  afterEach(async () => {
    await closeTestApp(ctx);
  });

  it('only recalls cross-session history for explicit archive intent', async () => {
    const oldSession = chatStore.createSession('历史机器人讨论');
    chatStore.createMessage({
      sessionId: oldSession.id,
      role: 'user',
      content: '机器人行业的核心变量是什么？',
    });
    chatStore.createMessage({
      sessionId: oldSession.id,
      role: 'assistant',
      content: '核心变量包括需求、成本和国产化率。[1][1-2][C9]',
    });
    chatStore.endSession(oldSession.id);
    await service.scheduleSessionIndex(oldSession.id);
    expect(chatStore.listMessages(oldSession.id).find((message) => message.role === 'assistant')?.content)
      .toBe('核心变量包括需求、成本和国产化率。[1][1-2][C9]');
    const currentSession = chatStore.createSession('当前对话');

    await expect(service.recall('机器人行业怎么看', currentSession.id)).resolves.toEqual({
      triggered: false,
      content: '',
      rounds: [],
      topics: [],
      references: [],
    });

    const recalled = await service.recall('我们之前聊过机器人行业什么？', currentSession.id);
    expect(recalled.triggered).toBe(true);
    expect(recalled.rounds).toHaveLength(1);
    expect(recalled.content).toContain('<chat_archive>');
    expect(recalled.content).toContain('### 历史对话 [C1]');
    expect(recalled.content).toContain('用户：机器人行业的核心变量是什么？');
    expect(recalled.content).toContain('助手：核心变量包括需求、成本和国产化率。');
    expect(recalled.content).not.toContain('[1]');
    expect(recalled.content).not.toContain('[1-2]');
    expect(recalled.content).not.toContain('[C9]');
    expect(recalled.references).toEqual([
      expect.objectContaining({
        label: '[C1]',
        sessionId: oldSession.id,
        sessionTitle: '历史机器人讨论',
        topicTitle: '机器人行业的核心变量是什么？',
        roundIds: [recalled.rounds[0].query_id],
      }),
    ]);
  });

  it('does not force an unrelated historical result', async () => {
    const oldSession = chatStore.createSession('历史医药讨论');
    chatStore.createMessage({ sessionId: oldSession.id, role: 'user', content: '创新药出海怎么看？' });
    chatStore.createMessage({ sessionId: oldSession.id, role: 'assistant', content: '关注临床和商业化。' });
    chatStore.endSession(oldSession.id);
    await service.scheduleSessionIndex(oldSession.id);

    const recalled = await service.recall('我们之前聊过机器人吗？');
    expect(recalled.triggered).toBe(true);
    expect(recalled.rounds).toEqual([]);
    expect(recalled.references).toEqual([]);
    expect(recalled.content).toBe('<chat_archive>\n这是系统为本轮召回的跨 Session 历史对话：\n无\n</chat_archive>');
  });

  it('uses the query plan for routing, time filtering, and retrieval text', async () => {
    const oldSession = chatStore.createSession('历史新能源讨论');
    chatStore.createMessage({ sessionId: oldSession.id, role: 'user', content: '储能行业怎么看？' });
    chatStore.createMessage({ sessionId: oldSession.id, role: 'assistant', content: '关注装机和利用率。' });
    chatStore.endSession(oldSession.id);
    await service.scheduleSessionIndex(oldSession.id);

    await expect(service.recall({
      use: false,
      created_at_start: '',
      created_at_end: '',
      retrieval_query: '储能',
    })).resolves.toMatchObject({ triggered: false });

    const recalled = await service.recall({
      use: true,
      created_at_start: '',
      created_at_end: '',
      retrieval_query: '储能',
    });
    expect(recalled.rounds).toHaveLength(1);
  });

  it('isolates general and topic archive recall, including different research topics', async () => {
    const topicStore = ctx.app.get(ResearchTopicStore);
    const firstTopic = topicStore.create('机器人专题', ['机器人']);
    const secondTopic = topicStore.create('医药专题', ['医药']);
    const histories = [
      chatStore.createSession('投资助手问答历史'),
      chatStore.createSession('机器人专题历史', firstTopic.id),
      chatStore.createSession('医药专题历史', secondTopic.id),
    ];
    const contents = ['投资助手讨论', '机器人专题讨论', '医药专题讨论'];

    for (const [index, session] of histories.entries()) {
      chatStore.createMessage({ sessionId: session.id, role: 'user', content: contents[index] });
      chatStore.createMessage({ sessionId: session.id, role: 'assistant', content: `${contents[index]}回答` });
      chatStore.endSession(session.id);
      await service.scheduleSessionIndex(session.id);
    }

    const generalCurrent = chatStore.createSession('当前投资助手问答');
    const firstTopicCurrent = chatStore.createSession('当前机器人专题', firstTopic.id);
    const plan = {
      use: true,
      created_at_start: '',
      created_at_end: '',
      retrieval_query: '',
    };

    const generalRecall = await service.recall(plan, generalCurrent.id);
    expect(generalRecall.references.map((reference) => reference.sessionId)).toEqual([histories[0].id]);

    const topicRecall = await service.recall(plan, firstTopicCurrent.id);
    expect(topicRecall.references.map((reference) => reference.sessionId)).toEqual([histories[1].id]);
  });

  it('splits a completed session into non-contiguous semantic topics with summaries', async () => {
    const session = chatStore.createSession();
    chatStore.setInitialSessionTitle(session.id, '多主题会话');
    const rounds = [
      ['机器人产业链怎么看？', '重点看减速器和执行器。[1][1-2][C3]'],
      ['创新药出海怎么看？', '重点看临床数据和商业化。'],
      ['机器人量产节奏呢？', '关注客户验证和成本下降。'],
    ].map(([question, answer]) => {
      const query = chatStore.createMessage({ sessionId: session.id, role: 'user', content: question });
      chatStore.createMessage({ sessionId: session.id, role: 'assistant', content: answer });
      return query;
    });
    ctx.mockLlm.onComplete((request, options) => {
      if (options.purpose === 'chat-topic-extraction') {
        expect(request.system?.map((block) => block.text).join('\n')).toContain(
          '拆分为 1～N 个语义主题',
        );
        expect(request.messages).toHaveLength(1);
        const content = request.messages[0].content;
        const inputText = typeof content === 'string'
          ? content
          : content.map((block) => block.text).join('\n');
        expect(inputText).toContain('<conversation_rounds>');
        expect(inputText).toContain('机器人产业链怎么看？');
        expect(inputText).toContain('重点看减速器和执行器。');
        expect(inputText).not.toContain('[1]');
        expect(inputText).not.toContain('[1-2]');
        expect(inputText).not.toContain('[C3]');
        expect(inputText).toContain('</conversation_rounds>');
        return JSON.stringify({
          session_title: '机器人产业链与创新药出海',
          topics: [
            {
              title: '机器人产业链与量产',
              query_ids: [rounds[0].id, rounds[2].id],
              summary: '讨论机器人核心零部件、客户验证、量产节奏和成本下降。',
            },
            {
              title: '创新药出海',
              query_ids: [rounds[1].id],
              summary: '讨论创新药出海时的临床数据和商业化。',
            },
          ],
        });
      }
      return undefined;
    });

    chatStore.endSession(session.id);
    await service.scheduleSessionIndex(session.id);

    const topics = ctx.app.get(ChatArchiveStore).listBySession(session.id);
    expect(topics).toHaveLength(2);
    expect(topics[0]).toMatchObject({
      title: '机器人产业链与量产',
      summary_text: '讨论机器人核心零部件、客户验证、量产节奏和成本下降。',
    });
    expect(JSON.parse(topics[0].round_ids_json)).toEqual([rounds[0].id, rounds[2].id]);
    expect(topics[0].content).toContain('机器人产业链怎么看？');
    expect(topics[0].content).toContain('机器人量产节奏呢？');
    expect(topics[0].content).not.toContain('[1]');
    expect(topics[0].content).not.toContain('[1-2]');
    expect(topics[0].content).not.toContain('[C3]');
    expect(chatStore.listSessions().find((item) => item.id === session.id)?.title)
      .toBe('机器人产业链与创新药出海');
  });

  it('uses the existing history title until async session topic extraction finishes', async () => {
    const session = chatStore.createSession();
    const query = chatStore.createMessage({
      sessionId: session.id,
      role: 'user',
      content: '帮我整理最近一周的笔记',
    });
    chatStore.createMessage({
      sessionId: session.id,
      role: 'assistant',
      content: '最近一周共收录 5 篇笔记。',
    });
    let markExtractionStarted!: () => void;
    const extractionStarted = new Promise<void>((resolve) => {
      markExtractionStarted = resolve;
    });
    let finishExtraction!: (value: string) => void;
    ctx.mockLlm.onComplete((_request, options) => {
      if (options.purpose !== 'chat-topic-extraction') return undefined;
      return new Promise<string>((resolve) => {
        finishExtraction = resolve;
        markExtractionStarted();
      });
    });

    chatStore.endSession(session.id);
    const pending = service.scheduleSessionIndex(session.id);
    await extractionStarted;
    expect(chatStore.listSessions().find((item) => item.id === session.id)?.title)
      .toBe('帮我整理最近一周的笔记');

    finishExtraction(JSON.stringify({
      session_title: '最近一周笔记整理',
      topics: [{
        title: '最近一周笔记整理',
        query_ids: [query.id],
        summary: '整理最近一周收录的笔记。',
      }],
    }));
    await pending;

    expect(chatStore.listSessions().find((item) => item.id === session.id)?.title)
      .toBe('最近一周笔记整理');
  });

  it('keeps a manually renamed history title ahead of the generated session topic', async () => {
    const session = chatStore.createSession();
    const query = chatStore.createMessage({ sessionId: session.id, role: 'user', content: '机器人怎么看？' });
    chatStore.createMessage({ sessionId: session.id, role: 'assistant', content: '关注量产和成本。' });
    ctx.mockLlm.onComplete((_request, options) => {
      if (options.purpose !== 'chat-topic-extraction') return undefined;
      return JSON.stringify({
        session_title: '机器人量产与成本',
        topics: [{
          title: '机器人量产',
          query_ids: [query.id],
          summary: '讨论机器人量产和成本。',
        }],
      });
    });

    chatStore.endSession(session.id);
    await service.scheduleSessionIndex(session.id);
    chatStore.renameSession(session.id, '我的机器人研究');

    expect(chatStore.listSessions().find((item) => item.id === session.id)?.title)
      .toBe('我的机器人研究');
  });

  it('falls back to one topic per Q&A without summaries when topic splitting fails', async () => {
    const session = chatStore.createSession('降级会话');
    chatStore.createMessage({ sessionId: session.id, role: 'user', content: '第一个问题' });
    chatStore.createMessage({ sessionId: session.id, role: 'assistant', content: '第一个回答' });
    chatStore.createMessage({ sessionId: session.id, role: 'user', content: '第二个问题' });
    chatStore.createMessage({ sessionId: session.id, role: 'assistant', content: '第二个回答' });
    ctx.mockLlm.onComplete((_request, options) => {
      if (options.purpose === 'chat-topic-extraction') return '{"topics": []}';
      return undefined;
    });

    chatStore.endSession(session.id);
    await service.scheduleSessionIndex(session.id);

    const topics = ctx.app.get(ChatArchiveStore).listBySession(session.id);
    expect(topics).toHaveLength(2);
    expect(topics.map((topic) => topic.summary_text)).toEqual([null, null]);
    expect(topics.map((topic) => JSON.parse(topic.round_ids_json))).toEqual([
      [expect.any(String)],
      [expect.any(String)],
    ]);
  });

  it('runs topic-vector, keyword, and summary-vector recall and fuses them with RRF', async () => {
    const session = chatStore.createSession('三路召回会话');
    const first = chatStore.createMessage({ sessionId: session.id, role: 'user', content: '机器人产业链' });
    chatStore.createMessage({ sessionId: session.id, role: 'assistant', content: '关注核心零部件。' });
    const second = chatStore.createMessage({ sessionId: session.id, role: 'user', content: '创新药出海' });
    chatStore.createMessage({ sessionId: session.id, role: 'assistant', content: '关注临床数据。' });
    ctx.mockLlm.onComplete((_request, options) => {
      if (options.purpose === 'chat-topic-extraction') {
        return JSON.stringify({ topics: [
          { title: '机器人', query_ids: [first.id], summary: '机器人核心零部件。' },
          { title: '创新药', query_ids: [second.id], summary: '创新药临床数据。' },
        ], session_title: '机器人与创新药研究' });
      }
      return undefined;
    });
    chatStore.endSession(session.id);
    await service.scheduleSessionIndex(session.id);
    const archiveStore = ctx.app.get(ChatArchiveStore);
    const [robotTopic, drugTopic] = archiveStore.listBySession(session.id);
    const topicVectorSpy = vi.spyOn(archiveStore, 'searchTopicVector')
      .mockReturnValue([{ ...robotTopic, score: 0.1 }]);
    const keywordSpy = vi.spyOn(archiveStore, 'searchFts')
      .mockReturnValue([{ ...drugTopic, score: -1 }]);
    const summaryVectorSpy = vi.spyOn(archiveStore, 'searchSummaryVector')
      .mockReturnValue([{ ...robotTopic, score: 0.2 }]);

    const recalled = await service.recall({
      use: true,
      created_at_start: '',
      created_at_end: '',
      retrieval_query: '产业链与临床进展',
    });

    expect(topicVectorSpy).toHaveBeenCalledOnce();
    expect(keywordSpy).toHaveBeenCalledOnce();
    expect(summaryVectorSpy).toHaveBeenCalledOnce();
    expect(recalled.topics.map((topic) => topic.id)).toEqual([robotTopic.id, drugTopic.id]);
  });

  it('reranks fused topics and filters keyword-only noise with the history threshold', async () => {
    const session = chatStore.createSession('半导体与金融');
    const semiconductorQuery = chatStore.createMessage({
      sessionId: session.id,
      role: 'user',
      content: '最近一周半导体形势怎么样',
    });
    chatStore.createMessage({
      sessionId: session.id,
      role: 'assistant',
      content: '关注英伟达供应链和 AI 算力。',
    });
    const financeQuery = chatStore.createMessage({
      sessionId: session.id,
      role: 'user',
      content: '最近一周金融行业怎么样',
    });
    chatStore.createMessage({
      sessionId: session.id,
      role: 'assistant',
      content: '金融行业相关的信息如下。',
    });
    ctx.mockLlm.onComplete((_request, options) => {
      if (options.purpose !== 'chat-topic-extraction') return undefined;
      return JSON.stringify({
        session_title: '半导体与金融行业动态',
        topics: [
          {
            title: '半导体行业动态',
            query_ids: [semiconductorQuery.id],
            summary: '讨论英伟达供应链和 AI 算力。',
          },
          {
            title: '金融行业动态',
            query_ids: [financeQuery.id],
            summary: '讨论金融行业个股情况。',
          },
        ],
      });
    });
    chatStore.endSession(session.id);
    await service.scheduleSessionIndex(session.id);

    const archiveStore = ctx.app.get(ChatArchiveStore);
    const [semiconductorTopic, financeTopic] = archiveStore.listBySession(session.id);
    vi.spyOn(archiveStore, 'searchTopicVector').mockReturnValue([]);
    vi.spyOn(archiveStore, 'searchFts').mockReturnValue([
      { ...semiconductorTopic, score: -2 },
      { ...financeTopic, score: -1 },
    ]);
    vi.spyOn(archiveStore, 'searchSummaryVector').mockReturnValue([
      { ...semiconductorTopic, score: 0.2 },
    ]);
    const rerankSpy = vi.spyOn(ctx.mockReranker, 'rerank').mockImplementation((query, documents) => (
      Promise.resolve(documents.map((document, index) => ({
        id: document.id,
        index,
        score: document.id === semiconductorTopic.id ? 0.91 : 0.08,
        text: document.text,
      })))
    ));

    const recalled = await service.recall({
      use: true,
      created_at_start: '',
      created_at_end: '',
      retrieval_query: '半导体信息',
    });

    expect(rerankSpy).toHaveBeenCalledWith(
      '半导体信息',
      expect.arrayContaining([
        expect.objectContaining({ id: semiconductorTopic.id }),
        expect.objectContaining({ id: financeTopic.id }),
      ]),
    );
    expect(rerankSpy.mock.calls[0][1].find((document) => document.id === semiconductorTopic.id)?.text)
      .toContain('主题：半导体行业动态');
    expect(recalled.topics.map((topic) => topic.id)).toEqual([semiconductorTopic.id]);
    expect(recalled.references.map((reference) => reference.topicId)).toEqual([semiconductorTopic.id]);
    expect(recalled.content).not.toContain('金融行业动态');
  });

  it('falls back to RRF topics when history reranking fails', async () => {
    const session = chatStore.createSession('机器人历史');
    chatStore.createMessage({ sessionId: session.id, role: 'user', content: '机器人怎么看？' });
    chatStore.createMessage({ sessionId: session.id, role: 'assistant', content: '关注量产。' });
    chatStore.endSession(session.id);
    await service.scheduleSessionIndex(session.id);
    vi.spyOn(ctx.mockReranker, 'rerank').mockRejectedValue(new Error('reranker unavailable'));

    const recalled = await service.recall('我们之前聊过机器人吗？');

    expect(recalled.topics).toHaveLength(1);
    expect(recalled.topics[0].content).toContain('机器人怎么看？');
  });

  it('does not build topic summaries until the session is explicitly ended', async () => {
    const session = chatStore.createSession('进行中的会话');
    chatStore.createMessage({ sessionId: session.id, role: 'user', content: '机器人怎么看？' });
    chatStore.createMessage({ sessionId: session.id, role: 'assistant', content: '关注产业链。' });

    await service.scheduleSessionIndex(session.id);
    expect(ctx.app.get(ChatArchiveStore).listBySession(session.id)).toEqual([]);

    chatStore.endSession(session.id);
    await service.scheduleSessionIndex(session.id);
    expect(ctx.app.get(ChatArchiveStore).listBySession(session.id)).toHaveLength(1);
  });
});
