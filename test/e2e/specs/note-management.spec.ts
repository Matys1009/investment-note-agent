import { expect, test } from '@playwright/test';
import { API_URL, createNote, getNote, resetE2e } from '../fixtures';

test.beforeEach(async ({ request }) => {
  await resetE2e(request);
});

test('AC-02/SELF-022 从首页新建文本笔记、校验标题且不会重复创建', async ({ page, request }) => {
  await page.goto('/notes');
  await page.getByRole('button', { name: '文字', exact: true }).click();
  await page.getByRole('button', { name: '完成' }).click();
  await expect(page.getByText('请输入标题')).toBeVisible();

  await page.getByPlaceholder('标题').fill('E2E 新建投资笔记');
  await page.getByRole('button', { name: '源格式' }).click();
  await page.getByRole('textbox', { name: 'Markdown 源码' }).fill('# 核心观点\n\n独有词新建验证');
  await page.getByRole('button', { name: '完成' }).dblclick();

  await expect(page.getByText('E2E 新建投资笔记')).toBeVisible();
  const list = await request.get(`${API_URL}/notes?limit=50&offset=0`);
  expect(list.ok()).toBeTruthy();
  const body = await list.json() as { total: number; items: Array<{ title: string }> };
  expect(body.total).toBe(1);
  expect(body.items.filter((item) => item.title === 'E2E 新建投资笔记')).toHaveLength(1);

  await page.getByText('E2E 新建投资笔记').click();
  await expect(page.getByRole('heading', { name: '核心观点' })).toBeVisible();
  await expect(page.getByText('独有词新建验证')).toBeVisible();
});

test('AC-03/SELF-013/SELF-026 编辑正文后只召回新内容，取消编辑不落库', async ({ page, request }) => {
  const note = await createNote(request, {
    title: '索引更新笔记',
    tags: ['索引'],
    contentMarkdown: '旧关键词甲，仅用于编辑前。',
  });

  await page.goto(`/notes/${note.id}/edit`);
  await page.getByRole('button', { name: '源格式' }).click();
  await page.getByRole('textbox', { name: 'Markdown 源码' }).fill('新关键词乙，仅用于编辑后。');
  await page.getByRole('button', { name: '返回笔记详情' }).click();
  await expect(page.getByText('旧关键词甲，仅用于编辑前。')).toBeVisible();

  await page.goto(`/notes/${note.id}/edit`);
  await page.getByRole('button', { name: '源格式' }).click();
  await page.getByRole('textbox', { name: 'Markdown 源码' }).fill('新关键词乙，仅用于编辑后。');
  await page.getByRole('button', { name: '完成' }).click();
  await expect(page.getByText('新关键词乙，仅用于编辑后。')).toBeVisible();

  const oldSearch = await request.get(`${API_URL}/notes/search/?q=${encodeURIComponent('旧关键词甲')}&searchType=keyword`);
  const newSearch = await request.get(`${API_URL}/notes/search/?q=${encodeURIComponent('新关键词乙')}&searchType=keyword`);
  expect(((await oldSearch.json()) as { total: number }).total).toBe(0);
  expect(((await newSearch.json()) as { items: Array<{ id: string }> }).items.map((item) => item.id)).toContain(note.id);

  const stored = await getNote(request, note.id);
  expect(stored.contentMarkdown).toBe('新关键词乙，仅用于编辑后。');
});

test('AC-04/SELF-028 删除具有二次确认并从详情、列表和搜索消失', async ({ page, request }) => {
  const note = await createNote(request, {
    title: '待删除笔记',
    contentMarkdown: '删除链路独有词',
  });

  await page.goto(`/notes/${note.id}`);
  await page.getByRole('button', { name: '更多操作' }).click();
  await page.getByText('删除', { exact: true }).click();
  await expect(page.getByText(/确定要删除笔记/)).toBeVisible();
  await page.getByRole('button', { name: '取消' }).click();
  await expect(page.getByText('待删除笔记')).toBeVisible();

  await page.getByRole('button', { name: '更多操作' }).click();
  await page.getByText('删除', { exact: true }).click();
  await page.getByRole('button', { name: '删除' }).click();
  await expect(page).toHaveURL(/\/notes$/);
  await expect(page.getByText('待删除笔记')).not.toBeVisible();

  const detail = await request.get(`${API_URL}/notes/${note.id}`);
  expect(detail.status()).toBe(404);
  const search = await request.get(`${API_URL}/notes/search/?q=${encodeURIComponent('删除链路独有词')}&searchType=all`);
  expect(((await search.json()) as { total: number }).total).toBe(0);
});

test('AC-08/SELF-023/SELF-024/SELF-025 Markdown 往返不丢失且危险内容不执行', async ({ page, request }) => {
  const content = [
    '# 一级标题',
    '',
    '- 列表项',
    '- **加粗内容**',
    '',
    '> 引用内容',
    '',
    '[安全链接](https://example.com)',
    '',
    '[危险链接](javascript:window.__e2eXss=1)',
    '',
    '<script>window.__e2eXss=2</script>',
    '',
    '|列A|列B|',
    '|---|---|',
    '|值A|值B|',
    '',
    '```ts',
    'const safe = true;',
    '```',
  ].join('\n');
  const note = await createNote(request, { title: 'Markdown 安全验收', contentMarkdown: content });

  await page.addInitScript(() => { (window as any).__e2eXss = 0; });
  await page.goto(`/notes/${note.id}`);
  await expect(page.getByRole('heading', { name: '一级标题' })).toBeVisible();
  await expect(page.getByText('列表项')).toBeVisible();
  await expect(page.getByText('加粗内容')).toBeVisible();
  await expect(page.getByText('引用内容')).toBeVisible();
  await expect(page.getByRole('link', { name: '安全链接' })).toHaveAttribute('href', 'https://example.com');
  await expect(page.getByText('值A')).toBeVisible();
  await expect(page.getByText('const safe = true;')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__e2eXss)).toBe(0);
  await expect(page.locator('script').filter({ hasText: '__e2eXss' })).toHaveCount(0);

  await page.goto(`/notes/${note.id}/edit`);
  await page.getByRole('button', { name: '源格式' }).click();
  await expect(page.getByRole('textbox', { name: 'Markdown 源码' })).toContainText('# 一级标题');
  await expect(page.getByRole('textbox', { name: 'Markdown 源码' })).toContainText('javascript:window.__e2eXss=1');
  await expect(page.getByRole('textbox', { name: 'Markdown 源码' })).toContainText('const safe = true;');
  await page.getByRole('button', { name: '可视化' }).click();
  await page.getByRole('button', { name: '源格式' }).click();
  await expect(page.getByRole('textbox', { name: 'Markdown 源码' })).toContainText('一级标题');
});

test('SELF-027 详情页快捷编辑标题和标签后刷新仍保留', async ({ page, request }) => {
  const note = await createNote(request, {
    title: '原始标题',
    tags: ['原标签'],
    contentMarkdown: '正文',
  });
  await page.goto(`/notes/${note.id}`);
  await page.getByRole('heading', { name: '原始标题' }).click();
  const titleInput = page.locator('.note-detail-heading-input');
  await titleInput.fill('更新后的标题');
  await titleInput.press('Enter');
  await expect(page.getByRole('heading', { name: '更新后的标题' })).toBeVisible();

  await page.getByRole('button', { name: '管理标签' }).click();
  await page.getByRole('button', { name: '新增...' }).click();
  await page.getByPlaceholder('输入新标签').fill('新增标签');
  await page.getByPlaceholder('输入新标签').press('Enter');
  await page.getByRole('button', { name: '关闭' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: '更新后的标题' })).toBeVisible();
  await expect(page.getByText('新增标签')).toBeVisible();
});
