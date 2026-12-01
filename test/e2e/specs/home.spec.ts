import { test, expect } from '@playwright/test';
import { createNote, resetE2e } from '../fixtures';

test.beforeEach(async ({ request, page }) => {
  await resetE2e(request);
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
});

test('AC-01 入口、空库首页和四个核心入口可用', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('投资助手笔记')).toBeVisible();
  await page.getByRole('link', { name: '进入笔记管理' }).click();

  await expect(page).toHaveURL(/\/notes$/);
  await expect(page.getByText('暂无笔记')).toBeVisible();
  await expect(page.getByText('笔记总数').locator('..').getByText('0')).toBeVisible();
  await expect(page.getByRole('button', { name: '投资助手' })).toBeVisible();
  await expect(page.getByRole('button', { name: '录音' })).toBeVisible();
  await expect(page.getByRole('button', { name: '文字', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '搜索笔记' })).toBeVisible();
});

test('AC-01/SELF-020/SELF-021 首页统计只包含正式笔记并通过筛选切换类型', async ({ page, request }) => {
  await createNote(request, { title: '文字正式笔记', contentMarkdown: '文字正文' });
  await createNote(request, {
    title: '语音正式笔记',
    noteType: 'voice',
    contentMarkdown: '语音润色正文',
    transcript: '原始转写',
    audioPath: '/audio/test.wav',
    audioLength: 12,
  });
  await createNote(request, {
    title: '处理中笔记',
    status: 'draft',
    contentMarkdown: '不应展示',
  });

  await page.goto('/notes');
  await expect(page.locator('.stat-card').filter({ hasText: '笔记总数' }).locator('.stat-number')).toHaveText('2');
  await expect(page.getByRole('button', { name: '专题研究：0' })).toContainText('0');
  await expect(page.getByText('处理中笔记')).not.toBeVisible();

  await page.getByRole('button', { name: '筛选' }).click();
  await page.getByRole('button', { name: '录音笔记', exact: true }).click();
  await page.getByRole('button', { name: '完成' }).click();
  await expect(page.getByText('语音正式笔记')).toBeVisible();
  await expect(page.getByText('文字正式笔记')).not.toBeVisible();

  await page.getByRole('button', { name: '筛选' }).click();
  await page.getByRole('button', { name: '文字笔记', exact: true }).click();
  await page.getByRole('button', { name: '完成' }).click();
  await expect(page.getByText('文字正式笔记')).toBeVisible();
  await expect(page.getByText('语音正式笔记')).not.toBeVisible();
});
