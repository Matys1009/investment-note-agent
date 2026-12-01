import { expect, test } from '@playwright/test';
import { API_URL, createNote, resetE2e } from '../fixtures';

test.beforeEach(async ({ request }) => {
  await resetE2e(request);
});

test('AC-06/SELF-045 语音笔记保留音频、转写和润色正文并可继续编辑', async ({ page, request }) => {
  const note = await createNote(request, {
    title: '语音投资观察',
    noteType: 'voice',
    tags: ['金融术语', '语音'],
    contentMarkdown: 'AI 润色正文包含现金流和安全边际。',
    transcript: '原始录音转写包含市盈率与自由现金流。',
    audioPath: '/audio/mock-voice.wav',
    audioLength: 65,
  });

  await page.goto(`/notes/${note.id}`);
  await expect(page.getByRole('button', { name: '播放', exact: true })).toBeVisible();
  await expect(page.getByText('原始录音转写包含市盈率与自由现金流。')).toBeVisible();
  await page.getByRole('button', { name: '笔记内容' }).click();
  await expect(page.getByText('AI 润色正文包含现金流和安全边际。')).toBeVisible();

  await page.goto(`/notes/${note.id}/edit`);
  await page.getByRole('button', { name: '源格式' }).click();
  await page.getByRole('textbox', { name: 'Markdown 源码' }).fill('编辑后的语音润色正文。');
  await page.getByRole('button', { name: '完成' }).click();
  await expect(page.getByText('编辑后的语音润色正文。')).toBeVisible();
});

test('AC-07/SELF-039/SELF-040 麦克风拒绝不会产生正式笔记且错误可理解', async ({ page, request }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')),
      },
    });
  });
  await page.goto('/notes');
  await page.getByRole('button', { name: '录音', exact: true }).click();
  await page.getByRole('button', { name: '开始录音' }).click();
  await expect(page.locator('.record-sheet-error')).toContainText(/麦克风|录音|Permission|权限/);

  const notes = await request.get(`${API_URL}/notes?limit=50&offset=0`);
  expect(((await notes.json()) as { total: number }).total).toBe(0);
  const config = await request.get(`${API_URL}/notes/voice/config`);
  expect(await config.json()).toMatchObject({ maxSessionSeconds: 3600 });
});

test('AC-24/SELF-078/SELF-080 375px核心页面无横向溢出且弹层锁定背景滚动', async ({ page, request }) => {
  await createNote(request, { title: '移动端验收笔记', contentMarkdown: '移动端正文' });
  await page.setViewportSize({ width: 375, height: 667 });

  for (const path of ['/', '/notes', '/notes/search', '/assistant', '/system/config']) {
    await page.goto(path);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
  }

  await page.goto('/notes');
  await page.getByRole('button', { name: '文字', exact: true }).click();
  await expect(page.locator('body')).toHaveCSS('overflow', 'hidden');
  await page.getByRole('button', { name: '关闭' }).click();
  await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden');

  await page.getByRole('button', { name: '投资助手' }).click();
  await expect(page.getByPlaceholder('投资问题尽管问我')).toBeVisible();
  await page.getByRole('button', { name: '关闭' }).click();
});

test('SELF-079/SELF-081 移动键盘等效视口下保存和发送按钮保持可见', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 430 });
  await page.goto('/notes');
  await page.getByRole('button', { name: '文字', exact: true }).click();
  await page.getByPlaceholder('标题').fill('键盘验收');
  await page.getByRole('textbox', { name: '笔记正文' }).fill('正文');
  await expect(page.getByRole('button', { name: '完成' })).toBeInViewport();
  await page.getByRole('button', { name: '关闭' }).click();

  await page.getByRole('button', { name: '投资助手' }).click();
  const input = page.getByPlaceholder('投资问题尽管问我');
  await input.fill('键盘下的提问');
  await expect(page.getByRole('button', { name: '发送问题' })).toBeInViewport();
});

test('AC-25/SELF-006 本地部署契约具备健康检查、API代理和页面刷新持久化', async ({ page, request }) => {
  const health = await request.get(`${API_URL}/health`);
  expect(health.ok()).toBeTruthy();
  const note = await createNote(request, { title: '持久化契约笔记', contentMarkdown: '刷新后仍存在' });

  await page.goto(`/notes/${note.id}`);
  await page.reload();
  await expect(page.getByText('持久化契约笔记')).toBeVisible();
  await expect(page.getByText('刷新后仍存在')).toBeVisible();

  const proxied = await page.request.get('/api/notes?limit=50&offset=0');
  expect(proxied.ok()).toBeTruthy();
});
