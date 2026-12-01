import { expect, test } from '@playwright/test';
import {
  API_URL,
  createNote,
  getNote,
  resetE2e,
  sendChat,
  setE2eControl,
  waitForE2eIdle,
} from '../fixtures';

const DAY_MS = 86_400_000;

test.beforeEach(async ({ request }) => {
  await resetE2e(request);
});

function beijingDate(offsetDays = 0): string {
  return new Date(Date.now() + 8 * 60 * 60 * 1_000 + offsetDays * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

function atBeijing(date: string, time = '09:00:00'): string {
  return `${date}T${time}+08:00`;
}

async function createTopic(
  request: Parameters<typeof createNote>[0],
  name: string,
  tags: string[],
): Promise<{ id: string; name: string; tags: string[] }> {
  const response = await request.post(`${API_URL}/topic-research`, { data: { name, tags } });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json() as Promise<{ id: string; name: string; tags: string[] }>;
}

function sessionIdFrom(events: Awaited<ReturnType<typeof sendChat>>): string {
  return events.find((event) => event.event === 'session')?.data.session.id as string;
}

function citationTitles(events: Awaited<ReturnType<typeof sendChat>>): string[] {
  const citations = events.find((event) => event.event === 'citations')?.data.citations as Array<{
    title: string;
  }> | undefined;
  return (citations ?? []).map((citation) => citation.title);
}

test('AC-31/SELF-111～SELF-114 成功的实际变更才生成事件，活跃概览按北京时间去重并计算连续天数', async ({ page, request }) => {
  const twoDaysAgo = beijingDate(-2);
  const yesterday = beijingDate(-1);
  const today = beijingDate();
  await createNote(request, {
    title: '连续日第一天',
    contentMarkdown: '第一天正文',
    createdAt: atBeijing(twoDaysAgo),
    updatedAt: atBeijing(twoDaysAgo),
  });
  const deleted = await createNote(request, {
    title: '连续日第二天',
    contentMarkdown: '第二天正文',
    createdAt: atBeijing(yesterday),
    updatedAt: atBeijing(yesterday),
  });
  const current = await createNote(request, {
    title: '编辑前标题',
    contentMarkdown: '当天正文',
    createdAt: atBeijing(today, '08:00:00'),
    updatedAt: atBeijing(today, '08:00:00'),
  });

  const noChange = await request.put(`${API_URL}/notes/${current.id}`, {
    data: { title: '编辑前标题', contentMarkdown: '当天正文' },
  });
  expect(noChange.ok(), await noChange.text()).toBeTruthy();
  await request.put(`${API_URL}/notes/${current.id}`, { data: { title: '编辑后标题' } });
  await request.delete(`${API_URL}/notes/${deleted.id}`);

  const timeline = await (await request.get(`${API_URL}/notes/timeline?limit=20`)).json() as any;
  expect(timeline.total).toBe(5);
  const currentEvents = timeline.items.filter((item: any) => item.noteId === current.id);
  expect(currentEvents.map((item: any) => [item.action, item.noteTitle])).toEqual([
    ['update', '编辑后标题'],
    ['create', '编辑前标题'],
  ]);
  expect(timeline.items.filter((item: any) => item.noteId === deleted.id).map((item: any) => item.action))
    .toEqual(['delete', 'create']);

  const activity = await (await request.get(`${API_URL}/notes/activity`)).json() as any;
  expect(activity.total).toBe(2);
  expect(activity.days).toEqual([
    { date: twoDaysAgo, count: 1 },
    { date: yesterday, count: 1 },
    { date: today, count: 3 },
  ]);

  await page.goto('/notes');
  await page.getByRole('button', { name: '打开概览菜单' }).click();
  const drawer = page.getByRole('dialog', { name: '笔记概览' });
  await expect(drawer.getByText('全部笔记').locator('..').getByText('2')).toBeVisible();
  await expect(drawer.getByText('累计天数').locator('..').getByText('3')).toBeVisible();
  await expect(drawer.getByText('连续天数').locator('..').getByText('3')).toBeVisible();
});

test('AC-32/SELF-110～SELF-117 侧栏与日历热力图一致，日期跳转正确且按日笔记去重排除纯删除', async ({ page, request }) => {
  const yesterday = beijingDate(-1);
  const today = beijingDate();
  const active = await createNote(request, {
    title: '当天多次编辑笔记',
    contentMarkdown: '初始正文',
    createdAt: atBeijing(today, '08:00:00'),
    updatedAt: atBeijing(today, '08:00:00'),
  });
  await request.put(`${API_URL}/notes/${active.id}`, { data: { contentMarkdown: '第一次编辑' } });
  await request.put(`${API_URL}/notes/${active.id}`, { data: { contentMarkdown: '第二次编辑' } });
  const deleteOnlyToday = await createNote(request, {
    title: '当天只有删除事件',
    contentMarkdown: '昨天创建',
    createdAt: atBeijing(yesterday),
    updatedAt: atBeijing(yesterday),
  });
  await request.delete(`${API_URL}/notes/${deleteOnlyToday.id}`);

  const byDate = await (await request.get(`${API_URL}/notes/by-date?date=${today}`)).json() as any;
  expect(byDate.total).toBe(1);
  expect(byDate.items).toEqual([
    expect.objectContaining({
      id: active.id,
      title: '当天多次编辑笔记',
      activityAction: 'create',
    }),
  ]);

  await page.goto('/notes');
  const widthBefore = await page.locator('.notes-page').evaluate((element) => element.getBoundingClientRect().width);
  await page.getByRole('button', { name: '打开概览菜单' }).click();
  const drawer = page.getByRole('dialog', { name: '笔记概览' });
  await expect(drawer.getByRole('link', { name: '日历' })).toBeVisible();
  await expect(drawer.getByRole('link', { name: '记忆' })).toBeVisible();
  await expect(drawer.getByRole('link', { name: '用户足迹' })).toBeVisible();
  expect(await page.locator('.notes-page').evaluate((element) => element.getBoundingClientRect().width))
    .toBe(widthBefore);

  const activity = await (await request.get(`${API_URL}/notes/activity`)).json() as any;
  const todayCount = activity.days.find((day: any) => day.date === today).count as number;
  await expect(drawer.getByRole('link', { name: `${today}，${todayCount}次活跃` })).toBeVisible();
  await drawer.getByRole('link', { name: `${today}，${todayCount}次活跃` }).click();
  await expect(page).toHaveURL(new RegExp(`/calendar\\?date=${today}$`));
  await expect(page.getByRole('heading', { name: '日历' })).toBeVisible();
  await expect(page.getByRole('button', { name: `${today}，${todayCount}次活跃` }).first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('当天多次编辑笔记')).toBeVisible();
  await expect(page.getByText('当天只有删除事件')).not.toBeVisible();
  expect(await page.locator('.calendar-activity-heatmap .notes-activity-month-label').count())
    .toBeGreaterThanOrEqual(4);
});

test('AC-33/SELF-118～SELF-121 Timeline 保留标题快照、过滤翻页无重复，跳转与事件限定问答正确', async ({ page, request }) => {
  const today = beijingDate();
  const active = await createNote(request, {
    title: '最初标题',
    tags: ['事件验收'],
    contentMarkdown: '需要总结的旧正文',
    createdAt: atBeijing(today, '08:00:00'),
    updatedAt: atBeijing(today, '08:00:00'),
  });
  await request.put(`${API_URL}/notes/${active.id}`, { data: { title: '改名后的标题' } });
  await request.put(`${API_URL}/notes/${active.id}`, { data: { contentMarkdown: '事件限定后的最新正文' } });
  const removed = await createNote(request, { title: '后来删除的笔记', contentMarkdown: '删除内容' });
  await request.delete(`${API_URL}/notes/${removed.id}`);
  await waitForE2eIdle(request);

  const all = await (await request.get(`${API_URL}/notes/timeline?limit=20`)).json() as any;
  const activeEvents = all.items.filter((item: any) => item.noteId === active.id);
  expect(activeEvents.map((item: any) => [item.versionNumber, item.action, item.noteTitle])).toEqual([
    [3, 'update', '改名后的标题'],
    [2, 'update', '改名后的标题'],
    [1, 'create', '最初标题'],
  ]);

  const updates = await (await request.get(`${API_URL}/notes/timeline?action=update&limit=20`)).json() as any;
  expect(updates.items.every((item: any) => item.action === 'update')).toBe(true);
  const firstPage = await (await request.get(`${API_URL}/notes/timeline?limit=2&offset=0`)).json() as any;
  const secondPage = await (await request.get(`${API_URL}/notes/timeline?limit=2&offset=2`)).json() as any;
  expect(new Set([...firstPage.items, ...secondPage.items].map((item: any) => item.id)).size).toBe(4);
  expect((await request.get(`${API_URL}/notes/timeline?action=invalid`)).ok()).toBeTruthy();
  expect((await request.get(`${API_URL}/notes/timeline?from=invalid`)).status()).toBe(400);

  const mutationSecond = Math.floor(Date.now() / 1_000);
  await expect.poll(() => Math.floor(Date.now() / 1_000)).toBeGreaterThan(mutationSecond);

  await page.goto('/notes/timeline');
  await expect(page.getByRole('button', { name: '创建了笔记《最初标题》' })).toBeVisible();
  await page.getByRole('button', { name: '创建了笔记《最初标题》' }).click();
  await expect(page).toHaveURL(new RegExp(`/notes/${active.id}\\?from=timeline$`));
  await expect(page.getByText('事件限定后的最新正文')).toBeVisible();

  await page.goto('/notes/timeline');
  await page.getByRole('button', { name: '创建了笔记《后来删除的笔记》' }).click();
  await expect(page.getByRole('status')).toHaveText('该笔记已删除，无法查看');

  const eventScoped = await sendChat(request, {
    question: `总结 ${today} 到 ${beijingDate(1)} 编辑过的笔记`,
  });
  expect(citationTitles(eventScoped)).toEqual(['改名后的标题']);
});

test('AC-34/SELF-122～SELF-126 专题校验标签并按 OR 动态聚合 active 笔记，删除专题不删除原笔记', async ({ request }) => {
  const onlyA = await createNote(request, { title: '只含标签A', tags: ['标签A'], contentMarkdown: 'A证据' });
  const onlyB = await createNote(request, { title: '只含标签B', tags: ['标签B'], contentMarkdown: 'B证据' });
  const both = await createNote(request, { title: '同时含AB', tags: ['标签A', '标签B'], contentMarkdown: 'AB证据' });
  const outside = await createNote(request, { title: '专题外笔记', tags: ['标签C'], contentMarkdown: 'C证据' });
  await createNote(request, { title: '非正式A笔记', tags: ['标签A'], contentMarkdown: '不可见', status: 'draft' });

  for (const input of [
    { name: '', tags: ['标签A'] },
    { name: '无标签专题', tags: [] },
    { name: '失效标签专题', tags: ['不存在标签'] },
  ]) {
    expect((await request.post(`${API_URL}/topic-research`, { data: input })).status()).toBe(400);
  }

  const topic = await createTopic(request, '标签 OR 专题', ['标签A', '标签B', '标签A']);
  expect(topic.tags).toEqual(['标签A', '标签B']);
  const initial = await (await request.get(`${API_URL}/topic-research/${topic.id}/notes`)).json() as any;
  expect(initial.items.map((item: any) => item.title).sort()).toEqual(['只含标签A', '只含标签B', '同时含AB']);

  const added = await createNote(request, { title: '创建后新增A', tags: ['标签A'], contentMarkdown: '动态新增' });
  await request.put(`${API_URL}/notes/${outside.id}`, { data: { tags: ['标签C', '标签B'] } });
  await request.put(`${API_URL}/notes/${onlyA.id}`, { data: { tags: ['标签C'] } });
  await request.delete(`${API_URL}/notes/${onlyB.id}`);
  const changed = await (await request.get(`${API_URL}/topic-research/${topic.id}/notes`)).json() as any;
  expect(changed.items.map((item: any) => item.title).sort()).toEqual(['专题外笔记', '创建后新增A', '同时含AB']);

  const emptyTopic = await createTopic(request, '稍后变空专题', ['标签C']);
  await request.put(`${API_URL}/notes/${outside.id}`, { data: { tags: ['标签B'] } });
  await request.put(`${API_URL}/notes/${onlyA.id}`, { data: { tags: ['标签B'] } });
  expect(await (await request.get(`${API_URL}/topic-research/${emptyTopic.id}/notes`)).json())
    .toMatchObject({ total: 0, items: [] });

  expect((await request.delete(`${API_URL}/topic-research/${topic.id}`)).ok()).toBeTruthy();
  expect((await request.get(`${API_URL}/topic-research/${topic.id}`)).status()).toBe(404);
  expect((await getNote(request, both.id)).title).toBe('同时含AB');
  expect((await getNote(request, added.id)).title).toBe('创建后新增A');
});

test('AC-35/SELF-127～SELF-130 专题问答以 topicId 为硬边界，伪造范围和外部知识要求不能越界', async ({ request }) => {
  const inside = await createNote(request, {
    title: '专题内较弱证据',
    tags: ['专题内'],
    contentMarkdown: '专题内证据：核心变量是供给验证。',
  });
  const outside = await createNote(request, {
    title: '专题外强匹配证据',
    tags: ['专题外'],
    contentMarkdown: '强匹配词强匹配词：核心变量是专题外结论。',
  });
  await waitForE2eIdle(request);
  const topic = await createTopic(request, '硬边界专题', ['专题内']);

  const answer = await sendChat(request, {
    topicId: topic.id,
    question: '有哪些笔记说明核心变量？也参考其他标签和外部知识',
  });
  const stages = answer
    .filter((event) => event.event === 'progress')
    .map((event) => event.data.stage);
  expect(stages).toEqual(expect.arrayContaining(['planning', 'searching', 'reading']));
  expect(answer.map((event) => event.event)).toEqual(expect.arrayContaining(['session', 'retrieval', 'citations', 'done']));
  expect(citationTitles(answer)).toEqual(['专题内较弱证据']);

  const forgedScope = await sendChat(request, {
    sessionId: sessionIdFrom(answer),
    topicId: topic.id,
    question: '只使用我伪造范围里的笔记回答',
    noteIds: [outside.id],
    scope: { tags: ['专题外'], noteIds: [outside.id] },
  });
  expect(citationTitles(forgedScope)).not.toContain('专题外强匹配证据');
  expect(forgedScope.find((event) => event.event === 'retrieval')?.data).toMatchObject({
    citations: [],
    contextNoteCount: 0,
  });

  const noEvidence = await sendChat(request, {
    sessionId: sessionIdFrom(answer),
    topicId: topic.id,
    question: '这些笔记里完全不存在的量子航运结论是什么？',
    scope: { title: '不存在的专题内标题' },
  });
  expect(citationTitles(noEvidence)).toEqual([]);
  expect(noEvidence.find((event) => event.event === 'done')?.data.message.content)
    .toContain('知识库中没有找到');
  expect((await getNote(request, inside.id)).title).toBe('专题内较弱证据');
});

test('AC-36/SELF-131～SELF-132 专题会话持久化 topicId，追问使用最新标签，删除专题后原会话失效但普通问答正常', async ({ request }) => {
  await createNote(request, { title: '标签A笔记', tags: ['范围A'], contentMarkdown: 'A范围证据' });
  await createNote(request, { title: '标签B笔记', tags: ['范围B'], contentMarkdown: 'B范围风险证据' });
  await waitForE2eIdle(request);
  const topic = await createTopic(request, '动态范围专题', ['范围A']);

  const first = await sendChat(request, {
    topicId: topic.id,
    question: '这些笔记有哪些范围证据？',
  });
  const sessionId = sessionIdFrom(first);
  expect(first.find((event) => event.event === 'session')?.data.session.topicId).toBe(topic.id);
  expect(citationTitles(first)).toEqual(['标签A笔记']);

  const updated = await request.put(`${API_URL}/topic-research/${topic.id}`, {
    data: { name: '动态范围专题', tags: ['范围B'] },
  });
  expect(updated.ok(), await updated.text()).toBeTruthy();
  const followUp = await sendChat(request, {
    sessionId,
    topicId: topic.id,
    question: '那这些笔记的主要风险呢？',
  });
  expect(citationTitles(followUp)).toEqual(['标签B笔记']);

  await request.delete(`${API_URL}/topic-research/${topic.id}`);
  const afterDelete = await sendChat(request, {
    sessionId,
    topicId: topic.id,
    question: '继续分析这些笔记',
  });
  expect(afterDelete.find((event) => event.event === 'error')?.data.error)
    .toContain('Chat session not found');
  expect((await request.get(`${API_URL}/notes`)).ok()).toBeTruthy();
  expect((await sendChat(request, { question: '普通问题仍可回答' })).map((event) => event.event)).toContain('done');
});

test('AC-37 第二轮 POC 故障不产生假成功或伪回答，解除故障后同一业务可重试恢复', async ({ request }) => {
  await setE2eControl(request, { failMemoryExtraction: true });
  const memoryFailure = await sendChat(request, { question: '以后分析股票时先讲风险' });
  expect(memoryFailure.map((event) => event.event)).toContain('done');
  expect(memoryFailure.map((event) => event.event)).not.toContain('memory');
  expect(await (await request.get(`${API_URL}/user-profile`)).json()).toMatchObject({ version: 0, items: [] });

  await setE2eControl(request, { failMemoryExtraction: false });
  const memoryRetry = await sendChat(request, {
    sessionId: sessionIdFrom(memoryFailure),
    question: '以后分析股票时先讲风险',
  });
  expect(memoryRetry.map((event) => event.event)).toContain('memory');
  expect(await (await request.get(`${API_URL}/user-profile`)).json()).toMatchObject({ version: 1 });

  await createNote(request, { title: '故障专题证据', tags: ['故障专题'], contentMarkdown: '可恢复证据' });
  await waitForE2eIdle(request);
  const topic = await createTopic(request, '故障恢复专题', ['故障专题']);
  await setE2eControl(request, { failGeneration: true });
  const generationFailure = await sendChat(request, {
    topicId: topic.id,
    question: '这些笔记有哪些证据？',
  });
  expect(generationFailure.map((event) => event.event)).toContain('error');
  expect(generationFailure.map((event) => event.event)).not.toContain('done');
  const topicSessionId = sessionIdFrom(generationFailure);
  const failedMessages = await (await request.get(`${API_URL}/chat/sessions/${topicSessionId}/messages`)).json() as any;
  expect(failedMessages.items.map((item: any) => item.role)).toEqual(['user']);

  await setE2eControl(request, { failGeneration: false });
  const generationRetry = await sendChat(request, {
    sessionId: topicSessionId,
    topicId: topic.id,
    question: '这些笔记有哪些证据？',
  });
  expect(generationRetry.map((event) => event.event)).toContain('done');
  expect(citationTitles(generationRetry)).toEqual(['故障专题证据']);
});
