import { expect, test } from '@playwright/test';
import { API_URL, createNote, resetE2e } from '../fixtures';

test.beforeEach(async ({ request, page }) => {
  await resetE2e(request);
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
});

test('AC-09/SELF-034/SELF-035 关键词覆盖标题正文标签，主动提交扩大到语义搜索', async ({ page, request }) => {
  await createNote(request, {
    title: '标题词阿尔法',
    tags: ['标签词贝塔'],
    contentMarkdown: '正文词伽马，以及互联网公司管理层调整。',
  });
  await createNote(request, {
    title: '语义相关笔记',
    contentMarkdown: '某头部科技企业更换了业务负责人。',
  });

  await page.goto('/notes/search');
  const input = page.getByPlaceholder('请输入笔记名称');

  for (const keyword of ['标题词阿尔法', '标签词贝塔', '正文词伽马']) {
    await input.fill(keyword);
    await expect(page.locator('.note-title').filter({ hasText: '标题词阿尔法' })).toBeVisible({ timeout: 3_000 });
  }

  await input.fill('互联网大厂业务负责人更换');
  await page.getByRole('button', { name: '搜索笔记' }).click();
  await expect(page.locator('.note-title').filter({ hasText: '语义相关笔记' })).toBeVisible();
  await expect(page.locator('.note-title').filter({ hasText: '语义相关笔记' })).toHaveCount(1);
});

test('AC-09/SELF-019 语音转写独有词不参与关键词和语义搜索', async ({ request }) => {
  const note = await createNote(request, {
    title: '语音市场观察',
    noteType: 'voice',
    tags: ['语音'],
    contentMarkdown: '润色正文只讨论市场波动。',
    transcript: '转写独有禁搜词量子香蕉',
    audioPath: '/audio/voice.wav',
    audioLength: 18,
  });

  const transcriptOnly = await request.get(
    `${API_URL}/notes/search/?q=${encodeURIComponent('量子香蕉')}&searchType=keyword`,
  );
  expect(((await transcriptOnly.json()) as { items: Array<{ id: string }> }).items.map((item) => item.id)).not.toContain(note.id);

  const polished = await request.get(
    `${API_URL}/notes/search/?q=${encodeURIComponent('市场波动')}&searchType=keyword`,
  );
  expect(((await polished.json()) as { items: Array<{ id: string }> }).items.map((item) => item.id)).toContain(note.id);
});

test('AC-10/SELF-036/SELF-037 搜索历史最多20条、去重置顶、刷新保留、单删和清空', async ({ page }) => {
  await page.goto('/notes/search');
  const input = page.getByPlaceholder('请输入笔记名称');

  for (let index = 1; index <= 22; index += 1) {
    await input.fill(`历史词${index}`);
    await input.press('Enter');
  }
  await input.fill('历史词10');
  await input.press('Enter');
  await input.fill('');

  const history = await page.evaluate(() => JSON.parse(
    localStorage.getItem('investment-note-search-history') ?? '[]',
  ) as string[]);
  expect(history).toHaveLength(20);
  expect(history[0]).toBe('历史词10');
  expect(new Set(history).size).toBe(20);

  await expect(input).toHaveValue('');
  await page.getByRole('link', { name: '返回' }).click();
  await expect(page).toHaveURL(/\/notes$/);
  await page.getByRole('link', { name: '搜索笔记' }).click();
  await page.reload();
  await expect(page.getByText('历史搜索')).toBeVisible();
  await page.getByRole('button', { name: '删除历史搜索“历史词10”' }).click();
  await expect(page.getByRole('button', { name: '历史词10', exact: true })).not.toBeVisible();
  await page.getByRole('button', { name: '清除全部' }).click();
  await expect(page.getByText('历史搜索')).not.toBeVisible();

  await input.fill('仅自动防抖');
  await expect(page.getByText(/仅自动防抖相关/)).toBeVisible({ timeout: 3_000 });
  await input.fill('');
  const afterDebounce = await page.evaluate(() => JSON.parse(
    localStorage.getItem('investment-note-search-history') ?? '[]',
  ) as string[]);
  expect(afterDebounce).toEqual([]);
});

test('AC-05/SELF-029～SELF-033 外部内容导入安全、幂等并纳入统一笔记库', async ({ page, request }) => {
  const importOnce = await request.post(`${API_URL}/notes/import/local-files`, {
    data: { paths: ['test/server/tmp-local-import/a.txt'] },
  });
  expect(importOnce.ok(), await importOnce.text()).toBeTruthy();
  const first = await importOnce.json() as { totalImported: number; files: Array<{ errors: string[] }> };
  expect(first.totalImported).toBe(1);
  expect(first.files[0].errors).toEqual([]);

  const importAgain = await request.post(`${API_URL}/notes/import/local-files`, {
    data: { paths: ['test/server/tmp-local-import/a.txt'] },
  });
  expect(importAgain.ok()).toBeTruthy();
  const list = await request.get(`${API_URL}/notes?limit=50&offset=0`);
  const imported = (await list.json()) as { total: number; items: Array<{ title: string; sourceType: string }> };
  expect(imported.total).toBe(1);
  expect(imported.items[0]).toMatchObject({ title: '目录导入文章一', sourceType: 'imported' });

  const unsafe = await request.post(`${API_URL}/notes/import/local-files`, {
    data: { paths: ['/etc/passwd'] },
  });
  expect(unsafe.ok()).toBeTruthy();
  expect(JSON.stringify(await unsafe.json())).toContain('outside the project root');

  await page.goto('/notes');
  await expect(page.getByText('目录导入文章一')).toBeVisible();
  await page.getByRole('link', { name: '搜索笔记' }).click();
  await page.getByPlaceholder('请输入笔记名称').fill('第一篇正文');
  await expect(page.getByText('目录导入文章一')).toBeVisible({ timeout: 3_000 });
});
