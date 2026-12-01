import { expect, test } from '@playwright/test';
import {
  API_URL,
  createNote,
  mockCalls,
  resetE2e,
  sendChat,
} from '../fixtures';

test.beforeEach(async ({ request }) => {
  await resetE2e(request);
});

test('AC-11/SELF-047/SELF-048 指定笔记是问答硬边界且无效ID不会扩大范围', async ({ request }) => {
  const selected = await createNote(request, {
    title: '被选择的证据',
    contentMarkdown: '被选择范围内的结论。',
  });
  await createNote(request, {
    title: '未选择的更强证据',
    contentMarkdown: '未选择范围外的内容。',
  });

  const events = await sendChat(request, {
    question: '请回答，也参考其他笔记',
    scope: { noteIds: [selected.id, 'missing-note-id'] },
  });
  const retrieval = events.find((item) => item.event === 'retrieval')?.data;
  expect(retrieval?.contextNoteCount).toBe(1);
  expect(retrieval?.citations.map((item: any) => item.title)).toEqual(['被选择的证据']);
  expect(JSON.stringify(events)).not.toContain('未选择的更强证据');

  const calls = await mockCalls(request);
  expect(calls.filter((call) => call.kind === 'complete' && call.purpose === 'query-planning')).toHaveLength(1);
  expect(calls.filter((call) => call.kind === 'embedQuery')).toHaveLength(0);
  expect(calls.filter((call) => call.kind === 'rerank')).toHaveLength(0);
});

test('AC-12/SELF-049～SELF-051 条件筛选满足标题和时间AND、标签OR且空结果不扩库', async ({ request }) => {
  await createNote(request, {
    title: '新能源策略甲',
    tags: ['光伏'],
    contentMarkdown: '范围内甲。',
    updatedAt: '2026-07-20 10:00:00',
  });
  await createNote(request, {
    title: '新能源策略乙',
    tags: ['储能'],
    contentMarkdown: '范围内乙。',
    updatedAt: '2026-07-21 10:00:00',
  });
  await createNote(request, {
    title: '新能源策略范围外',
    tags: ['煤炭'],
    contentMarkdown: '不得使用。',
    updatedAt: '2026-07-21 10:00:00',
  });

  const events = await sendChat(request, {
    question: '请扩大到其他标签和时间',
    scope: {
      title: '新能源策略',
      tags: ['光伏', '储能'],
      updatedAtStart: '2026-07-19 00:00:00',
      updatedAtEnd: '2026-07-22 23:59:59',
    },
  });
  const titles = events.find((item) => item.event === 'retrieval')?.data.citations.map((item: any) => item.title);
  expect(titles).toEqual(expect.arrayContaining(['新能源策略甲', '新能源策略乙']));
  expect(titles).not.toContain('新能源策略范围外');

  const empty = await sendChat(request, {
    question: '即使没有也不要扩大',
    scope: { title: '完全不存在的标题' },
  });
  expect(empty.find((item) => item.event === 'retrieval')?.data.contextNoteCount).toBe(0);
  expect(JSON.stringify(empty)).toContain('知识库中没有找到可支持该问题的资料');
});

test('AC-13/SELF-052/SELF-053 最近一周纯结构化问题跳过向量召回', async ({ request }) => {
  await createNote(request, { title: '最近笔记', contentMarkdown: '最近内容' });
  const events = await sendChat(request, { question: '帮我整理最近一周的笔记' });
  expect(events.find((item) => item.event === 'done')).toBeTruthy();
  const calls = await mockCalls(request);
  expect(calls.some((call) => call.kind === 'complete' && call.purpose === 'query-planning')).toBeTruthy();
  expect(calls.filter((call) => call.kind === 'embedQuery')).toHaveLength(0);
  expect(calls.filter((call) => call.kind === 'rerank')).toHaveLength(0);
});

test('AC-14/SELF-054 文字、语音和导入内容进入统一混合召回链路', async ({ request }) => {
  await createNote(request, { title: '文字证据', contentMarkdown: '统一主题证据' });
  await createNote(request, {
    title: '语音证据',
    noteType: 'voice',
    contentMarkdown: '统一主题语音润色内容',
    transcript: '不参与检索',
    audioPath: '/audio/mock.wav',
  });
  await createNote(request, {
    title: '导入证据',
    sourceType: 'imported',
    sourceName: '财经来源',
    contentMarkdown: '统一主题外部文章',
  });

  const events = await sendChat(request, { question: '我的笔记里有哪些统一主题证据？' });
  const titles = events.find((item) => item.event === 'retrieval')?.data.citations.map((item: any) => item.title);
  expect(titles).toEqual(expect.arrayContaining(['文字证据', '语音证据', '导入证据']));
  const calls = await mockCalls(request);
  expect(calls.some((call) => call.kind === 'embedQuery')).toBeTruthy();
  expect(calls.some((call) => call.kind === 'rerank')).toBeTruthy();
});

test('AC-15/SELF-055/SELF-056 长文引用按笔记聚合并可跳转到片段', async ({ page, request }) => {
  const longBody = Array.from({ length: 80 }, (_, index) => `## 第${index + 1}节\n片段主题${index + 1}：这是用于长文切分和引用定位的内容。`).join('\n\n');
  const note = await createNote(request, { title: '多片段长文', contentMarkdown: longBody });
  const detail = await request.get(`${API_URL}/notes/${note.id}`);
  const saved = await detail.json() as { chunks: Array<{ anchorId: string }> };
  expect(saved.chunks.length).toBeGreaterThan(1);

  const events = await sendChat(request, { question: '片段主题40', scope: { noteIds: [note.id] } });
  const retrieval = events.find((item) => item.event === 'retrieval')?.data;
  expect(retrieval.citations).toHaveLength(1);
  expect(retrieval.citations[0].chunks.length).toBeGreaterThan(1);

  const chunk = retrieval.citations[0].chunks[0];
  await page.goto(`/notes/${note.id}?chunkAnchor=${encodeURIComponent(chunk.anchorId)}`);
  await expect(page.locator('.chunk-highlight')).toBeVisible({ timeout: 3_000 });
});

test('AC-16/SELF-057/SELF-058 无匹配资料不伪造引用', async ({ request }) => {
  const events = await sendChat(request, {
    question: '火星房地产明年的确定收益是多少？',
    scope: { title: '不存在资料' },
  });
  const retrieval = events.find((item) => item.event === 'retrieval')?.data;
  expect(retrieval.citations).toEqual([]);
  expect(JSON.stringify(events)).not.toMatch(/\[\d+(?:-\d+)?\]/);
  expect(JSON.stringify(events)).toContain('没有找到');
});

test('AC-17/SELF-059/SELF-060 Skill 必须显式选择且前端只暴露安全提示词 Skill', async ({ request }) => {
  const note = await createNote(request, { title: '公司分析', contentMarkdown: '公司具备稳定现金流。' });
  const skillsResponse = await request.get(`${API_URL}/skills`);
  const skills = (await skillsResponse.json()) as { items: Array<{ id: string; name: string }> };
  const valueSkill = skills.items.find((item) => /巴菲特|芒格|价值/.test(item.name));
  expect(valueSkill).toBeTruthy();

  const plain = await sendChat(request, { question: '如何看这家公司？', scope: { noteIds: [note.id] } });
  const skilled = await sendChat(request, {
    question: '如何看这家公司？',
    scope: { noteIds: [note.id] },
    skillId: valueSkill!.id,
  });
  expect(JSON.stringify(plain)).not.toContain('安全边际');
  expect(JSON.stringify(skilled)).toContain('安全边际');

  expect(skills.items.some((item) => /危险|外部工具|命令/.test(item.name))).toBeFalsy();
});

test('AC-18/SELF-061～SELF-064 多轮会话保留历史并支持重命名、置顶和删除', async ({ request }) => {
  const first = await sendChat(request, { question: '第一轮问题' });
  const session = first.find((item) => item.event === 'session')?.data.session;
  expect(session.title).toBe('第一轮问题');
  await sendChat(request, { sessionId: session.id, question: '第二轮追问' });
  await sendChat(request, { sessionId: session.id, question: '第三轮追问' });

  const messages = await request.get(`${API_URL}/chat/sessions/${session.id}/messages`);
  const history = await messages.json() as { items: Array<{ role: string; content: string }> };
  expect(history.items.filter((item) => item.role === 'user')).toHaveLength(3);
  expect(history.items.filter((item) => item.role === 'assistant')).toHaveLength(3);

  const patched = await request.patch(`${API_URL}/chat/sessions/${session.id}`, {
    data: { title: '重命名会话', pinned: true },
  });
  expect(await patched.json()).toMatchObject({ title: '重命名会话', pinned: true });
  const deleted = await request.delete(`${API_URL}/chat/sessions/${session.id}`);
  expect(deleted.ok()).toBeTruthy();
  expect((await request.get(`${API_URL}/chat/sessions/${session.id}/messages`)).status()).toBe(404);
});

test('AC-19/SELF-065 助手回答保存为笔记会去引用且重复保存幂等', async ({ request }) => {
  const note = await createNote(request, { title: '保存来源', contentMarkdown: '回答依据内容。' });
  const events = await sendChat(request, { question: '生成可保存回答', scope: { noteIds: [note.id] } });
  const messageId = events.find((item) => item.event === 'done')?.data.message.id;

  const first = await request.post(`${API_URL}/notes/from-assistant-answer`, { data: { messageId } });
  const second = await request.post(`${API_URL}/notes/from-assistant-answer`, { data: { messageId } });
  const firstNote = await first.json() as { id: string; title: string; tags: string[]; contentMarkdown: string };
  const secondNote = await second.json() as { id: string };
  expect(secondNote.id).toBe(firstNote.id);
  expect(firstNote.title).toBe('投资助手回答摘录');
  expect(firstNote.tags.length).toBeLessThanOrEqual(5);
  expect(firstNote.contentMarkdown).not.toMatch(/\[\d+(?:-\d+)?\]/);
});
