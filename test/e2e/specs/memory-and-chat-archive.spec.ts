import { expect, test, type APIRequestContext } from '@playwright/test';
import {
  API_URL,
  createNote,
  mockCalls,
  resetE2e,
  sendChat,
  setE2eControl,
  waitForE2eIdle,
} from '../fixtures';

test.beforeEach(async ({ request }) => {
  await resetE2e(request);
});

async function createSession(request: APIRequestContext, title: string): Promise<string> {
  const response = await request.post(`${API_URL}/chat/sessions`, { data: { title } });
  expect(response.ok(), await response.text()).toBeTruthy();
  return ((await response.json()) as { id: string }).id;
}

function sessionIdFrom(events: Awaited<ReturnType<typeof sendChat>>): string {
  return events.find((event) => event.event === 'session')?.data.session.id as string;
}

function progressCount(events: Awaited<ReturnType<typeof sendChat>>, stage: string): number | undefined {
  return events.find((event) => event.event === 'progress' && event.data.stage === stage)
    ?.data.chatArchiveTopicCount as number | undefined;
}

test('AC-26/SELF-086～SELF-094 实时记忆只提取长期偏好、下一轮生效并可明确删除', async ({ request }) => {
  expect(await (await request.get(`${API_URL}/user-profile`)).json()).toEqual({
    enabled: true,
    version: 0,
    items: [],
  });

  const remembered = await sendChat(request, { question: '以后分析股票时先讲风险' });
  expect(remembered.map((event) => event.event)).toContain('memory');
  expect(remembered.find((event) => event.event === 'memory')?.data.profileVersion).toBe(1);

  const afterRemember = await (await request.get(`${API_URL}/user-profile`)).json() as any;
  expect(afterRemember).toMatchObject({ enabled: true, version: 1 });
  expect(afterRemember.items).toEqual([
    expect.objectContaining({
      category: 'analysis_preference',
      content: '分析股票时先讲风险',
      origin: 'realtime_extractor',
    }),
  ]);

  const callsBeforeNextRound = (await mockCalls(request)).length;
  await sendChat(request, {
    sessionId: sessionIdFrom(remembered),
    question: '请分析一下示例公司',
  });
  const nextRoundCalls = (await mockCalls(request)).slice(callsBeforeNextRound);
  expect(JSON.stringify(nextRoundCalls.filter((call) => call.kind === 'stream')))
    .toContain('user_profile version');
  expect(JSON.stringify(nextRoundCalls)).toContain('分析股票时先讲风险');

  await sendChat(request, {
    sessionId: sessionIdFrom(remembered),
    question: '这次简短回答',
  });
  expect((await (await request.get(`${API_URL}/user-profile`)).json() as any).version).toBe(1);

  const forgotten = await sendChat(request, {
    sessionId: sessionIdFrom(remembered),
    question: '请忘记先讲风险这个偏好',
  });
  expect(forgotten.find((event) => event.event === 'memory')?.data.profileVersion).toBe(2);
  expect(await (await request.get(`${API_URL}/user-profile`)).json()).toMatchObject({
    version: 2,
    items: [],
  });

  const operations = await (await request.get(`${API_URL}/user-profile/operations`)).json() as any;
  expect(operations.items.map((item: any) => item.operation)).toEqual(['delete', 'add']);
  expect(operations.items[1]).toMatchObject({
    triggerQuery: '以后分析股票时先讲风险',
    sessionId: sessionIdFrom(remembered),
  });
});

test('AC-27/SELF-090～SELF-096 唯一指代可更新，重复意图幂等，并发冲突与非法批次不产生脏写', async ({ request }) => {
  const created = await request.post(`${API_URL}/user-profile/items`, {
    data: {
      category: 'analysis_preference',
      content: '分析股票时先讲风险',
      expectedVersion: 0,
    },
  });
  const initial = await created.json() as any;
  const memoryId = initial.items[0].memoryId as string;

  const first = await sendChat(request, { question: '把那个改成先讲结论' });
  expect(first.find((event) => event.event === 'memory')?.data.profileVersion).toBe(2);
  const sessionId = sessionIdFrom(first);
  await sendChat(request, { sessionId, question: '把那个改成先讲结论' });
  const afterRetry = await (await request.get(`${API_URL}/user-profile`)).json() as any;
  expect(afterRetry).toMatchObject({ version: 2 });
  expect(afterRetry.items[0]).toMatchObject({ memoryId, content: '分析股票时先讲结论' });

  const [left, right] = await Promise.all([
    request.put(`${API_URL}/user-profile/items/${memoryId}`, {
      data: { category: 'analysis_preference', content: '并发更新 A', expectedVersion: 2 },
    }),
    request.put(`${API_URL}/user-profile/items/${memoryId}`, {
      data: { category: 'analysis_preference', content: '并发更新 B', expectedVersion: 2 },
    }),
  ]);
  expect([left.status(), right.status()].sort((a, b) => a - b)).toEqual([200, 409]);

  const beforeInvalidBatch = await (await request.get(`${API_URL}/user-profile`)).json() as any;
  const invalidBatch = await request.post(`${API_URL}/user-profile/mutations`, {
    data: {
      expectedVersion: beforeInvalidBatch.version,
      operations: [
        { operation: 'add', category: 'current_goal', content: '合法但必须回滚' },
        { operation: 'add', category: 'sixth_category', content: '非法分类' },
      ],
    },
  });
  expect(invalidBatch.status()).toBe(400);
  expect(await (await request.get(`${API_URL}/user-profile`)).json()).toEqual(beforeInvalidBatch);
});

test('AC-28/SELF-092～SELF-100 记忆失败不阻断回答，手动管理有审计且关闭期间停止提取', async ({ page, request }) => {
  const created = await request.post(`${API_URL}/user-profile/items`, {
    data: { category: 'long_term_interest', content: '长期关注创新药出海', expectedVersion: 0 },
  });
  const profile = await created.json() as any;
  expect(profile.version).toBe(1);

  await page.goto('/notes/memory');
  await expect(page.getByRole('heading', { name: '记忆库' })).toBeVisible();
  await expect(page.getByLabel('用户画像', { exact: true }).getByText('长期关注创新药出海'))
    .toBeVisible();
  await expect(page.getByLabel('用户画像', { exact: true }).getByText('手动添加')).toBeVisible();

  const disabled = await request.put(`${API_URL}/user-profile/enabled`, {
    data: { enabled: false, expectedVersion: 1 },
  });
  expect(await disabled.json()).toMatchObject({ enabled: false, version: 2 });
  const disabledRound = await sendChat(request, { question: '以后分析股票时先讲风险' });
  expect(disabledRound.map((event) => event.event)).not.toContain('memory_progress');
  expect(await (await request.get(`${API_URL}/user-profile`)).json()).toMatchObject({
    enabled: false,
    version: 2,
    items: [expect.objectContaining({ content: '长期关注创新药出海' })],
  });

  await request.put(`${API_URL}/user-profile/enabled`, {
    data: { enabled: true, expectedVersion: 2 },
  });
  await setE2eControl(request, { failMemoryExtraction: true });
  const failedExtraction = await sendChat(request, { question: '以后分析股票时先讲风险' });
  expect(failedExtraction.map((event) => event.event)).toContain('done');
  expect(failedExtraction.find((event) => event.event === 'memory_progress' && event.data.stage === 'failed'))
    .toBeDefined();
  expect(failedExtraction.map((event) => event.event)).not.toContain('memory');
  expect(await (await request.get(`${API_URL}/user-profile`)).json()).toMatchObject({
    enabled: true,
    version: 3,
    items: [expect.objectContaining({ content: '长期关注创新药出海' })],
  });

  const operations = await (await request.get(`${API_URL}/user-profile/operations`)).json() as any;
  expect(operations.items.map((item: any) => item.operation)).toEqual(['enable', 'disable', 'add']);
});

test('AC-29/SELF-101～SELF-106 只有回顾意图触发三路历史召回，明确时间范围为硬边界', async ({ request }) => {
  const archivedSession = await createSession(request, '创新药历史讨论');
  await sendChat(request, {
    sessionId: archivedSession,
    question: '创新药出海授权交易的核心变量是什么？',
  });
  await request.post(`${API_URL}/chat/sessions/${archivedSession}/end`);
  await waitForE2eIdle(request);

  const currentSession = await createSession(request, '当前会话');
  const ordinary = await sendChat(request, { sessionId: currentSession, question: '什么是市盈率？' });
  expect(ordinary.some((event) => event.event === 'progress' && event.data.stage === 'chat_archive_searching'))
    .toBe(false);

  const recallCallsStart = (await mockCalls(request)).length;
  const recalled = await sendChat(request, {
    sessionId: currentSession,
    question: '我们上次聊过的创新药出海授权交易是什么？',
  });
  expect(progressCount(recalled, 'chat_archive_done')).toBe(1);
  const recallCalls = (await mockCalls(request)).slice(recallCallsStart);
  expect(recallCalls.some((call) => call.kind === 'embedQuery')).toBe(true);
  expect(recallCalls.some((call) => call.kind === 'rerank')).toBe(true);
  expect(recalled.find((event) => event.event === 'done')?.data.message.metadata.chatArchiveReferences)
    .toEqual([expect.objectContaining({ sessionId: archivedSession })]);

  const outOfRange = await sendChat(request, {
    sessionId: currentSession,
    question: '回顾我们在 2025-01-01 到 2025-01-02 聊过的创新药内容',
  });
  expect(progressCount(outOfRange, 'chat_archive_done')).toBe(0);
  expect(outOfRange.find((event) => event.event === 'done')?.data.message.metadata.chatArchiveReferences)
    .toEqual([]);
});

test('AC-30/SELF-107～SELF-109 笔记与会话按意图组合路由、来源分层且删除会话后不可再召回', async ({ request }) => {
  await createNote(request, {
    title: '创新药作者观点',
    tags: ['创新药'],
    contentMarkdown: '笔记作者观点：授权交易应重点关注首付款与临床里程碑。',
  });
  await waitForE2eIdle(request);

  const archivedSession = await createSession(request, '创新药过往会话');
  await sendChat(request, {
    sessionId: archivedSession,
    question: '我认为创新药出海要看商业化能力',
  });
  await request.post(`${API_URL}/chat/sessions/${archivedSession}/end`);
  await waitForE2eIdle(request);

  const currentSession = await createSession(request, '路由验收');
  const noteOnly = await sendChat(request, {
    sessionId: currentSession,
    question: '只查我的笔记：创新药授权交易怎么看？',
  });
  expect(noteOnly.find((event) => event.event === 'retrieval')?.data.contextNoteCount).toBe(1);
  expect(noteOnly.some((event) => event.event === 'progress' && event.data.stage === 'chat_archive_searching'))
    .toBe(false);

  const archiveOnly = await sendChat(request, {
    sessionId: currentSession,
    question: '只回顾我们聊过的创新药内容',
  });
  expect(progressCount(archiveOnly, 'chat_archive_done')).toBe(1);
  expect(archiveOnly.find((event) => event.event === 'retrieval')?.data.contextNoteCount ?? 0).toBe(0);

  const combinedCallsStart = (await mockCalls(request)).length;
  const combined = await sendChat(request, {
    sessionId: currentSession,
    question: '结合我的笔记与我们聊过的创新药内容回答',
  });
  expect(combined.find((event) => event.event === 'retrieval')?.data.contextNoteCount).toBe(1);
  expect(progressCount(combined, 'chat_archive_done')).toBe(1);
  const combinedPayload = JSON.stringify((await mockCalls(request)).slice(combinedCallsStart));
  expect(combinedPayload).toContain('笔记作者观点');
  expect(combinedPayload).toContain('用户：我认为创新药出海要看商业化能力');
  expect(combinedPayload).toContain('助手：');

  expect((await request.delete(`${API_URL}/chat/sessions/${archivedSession}`)).ok()).toBeTruthy();
  await waitForE2eIdle(request);
  const afterDelete = await sendChat(request, {
    sessionId: currentSession,
    question: '只回顾我们聊过的创新药内容',
  });
  expect(progressCount(afterDelete, 'chat_archive_done')).toBe(0);
  expect(afterDelete.find((event) => event.event === 'done')?.data.message.metadata.chatArchiveReferences)
    .toEqual([]);
});
