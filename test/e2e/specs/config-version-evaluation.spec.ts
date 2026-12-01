import { expect, test } from '@playwright/test';
import { API_URL, createNote, resetE2e } from '../fixtures';

test.beforeEach(async ({ request }) => {
  await resetE2e(request);
});

test('AC-20/SELF-004/SELF-066 系统配置密钥脱敏、空值保留且非法配置不覆盖', async ({ page, request }) => {
  const originalResponse = await request.get(`${API_URL}/system-config`);
  expect(originalResponse.ok()).toBeTruthy();
  const original = await originalResponse.json() as any;
  for (const llm of original.ai.llms) expect(llm.apiKey).toBe('');
  expect(original.ai.embedding.apiKey).toBe('');
  expect(original.ai.reranker.apiKey).toBe('');
  expect(original.ai.asr.apiKey).toBe('');

  const changedModel = `${original.ai.llms[0].model}-e2e`;
  original.ai.llms[0].model = changedModel;
  original.ai.llms.forEach((item: any) => { item.apiKey = ''; });
  original.ai.embedding.apiKey = '';
  original.ai.reranker.apiKey = '';
  original.ai.asr.apiKey = '';
  const saved = await request.put(`${API_URL}/system-config`, { data: original });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const savedBody = await saved.json() as any;
  expect(savedBody.ai.llms[0].model).toBe(changedModel);
  expect(savedBody.ai.llms[0].apiKey).toBe('');

  const invalid = structuredClone(savedBody);
  invalid.retrieval.finalTopK = 0;
  const rejected = await request.put(`${API_URL}/system-config`, { data: invalid });
  expect(rejected.status()).toBeGreaterThanOrEqual(400);
  const afterReject = await request.get(`${API_URL}/system-config`);
  expect(((await afterReject.json()) as any).retrieval.finalTopK).toBe(savedBody.retrieval.finalTopK);

  await page.goto('/system/config');
  await expect(page.getByRole('heading', { name: '系统管理' })).toBeVisible();
  await expect(page.locator('input[type="password"]').first()).toHaveValue('');
});

test('AC-21/SELF-067～SELF-071 数据版本创建、切换、搜索恢复及当前版本删除保护', async ({ page, request }) => {
  const note = await createNote(request, { title: '版本A标题', contentMarkdown: '版本A独有词' });
  const versionAResponse = await request.post(`${API_URL}/dataset-versions`, {
    data: { name: '版本A', description: 'E2E基线' },
  });
  expect(versionAResponse.ok(), await versionAResponse.text()).toBeTruthy();
  const versionA = await versionAResponse.json() as { id: string };

  await request.put(`${API_URL}/notes/${note.id}`, {
    data: { title: '版本B标题', contentMarkdown: '版本B独有词' },
  });
  const versionBResponse = await request.post(`${API_URL}/dataset-versions`, {
    data: { name: '版本B', description: 'E2E候选' },
  });
  const versionB = await versionBResponse.json() as { id: string };

  const switchA = await request.post(`${API_URL}/dataset-versions/${versionA.id}/switch`, { data: {} });
  expect(switchA.ok(), await switchA.text()).toBeTruthy();
  const restoredA = await request.get(`${API_URL}/notes/${note.id}`);
  expect(await restoredA.json()).toMatchObject({ title: '版本A标题', contentMarkdown: '版本A独有词' });
  const searchA = await request.get(`${API_URL}/notes/search/?q=${encodeURIComponent('版本A独有词')}&searchType=keyword`);
  expect(((await searchA.json()) as { total: number }).total).toBe(1);

  const deleteCurrent = await request.delete(`${API_URL}/dataset-versions/${versionA.id}`);
  expect(deleteCurrent.status()).toBeGreaterThanOrEqual(400);
  const switchB = await request.post(`${API_URL}/dataset-versions/${versionB.id}/switch`, { data: {} });
  expect(switchB.ok(), await switchB.text()).toBeTruthy();
  expect(await (await request.get(`${API_URL}/notes/${note.id}`)).json()).toMatchObject({ title: '版本B标题' });

  await page.goto('/system/versions');
  await expect(page.getByText('版本A')).toBeVisible();
  await expect(page.getByText('版本B')).toBeVisible();
});

test('AC-22/SELF-075 历史版本评测使用快照且不切换在线笔记', async ({ request }) => {
  const note = await createNote(request, { title: '历史评测A', contentMarkdown: '历史版本答案A' });
  const versionA = await (await request.post(`${API_URL}/dataset-versions`, {
    data: { name: '历史评测版本A' },
  })).json() as { id: string };
  await request.put(`${API_URL}/notes/${note.id}`, {
    data: { title: '在线版本B', contentMarkdown: '在线版本答案B' },
  });

  const caseResponse = await request.post(`${API_URL}/evaluation-ops/cases`, {
    data: {
      id: 'AC-22-EVAL',
      question: '历史版本答案是什么？',
      groundTruth: '历史版本答案A',
      expectedKeywords: ['历史版本答案A'],
      expectedNoteTitles: ['历史评测A'],
      mustMention: [],
      shouldNotMention: ['在线版本答案B'],
      tags: ['版本隔离'],
    },
  });
  expect(caseResponse.ok(), await caseResponse.text()).toBeTruthy();
  const execution = await request.post(`${API_URL}/evaluation-ops/cases/AC-22-EVAL/execute`, {
    data: {
      datasetVersionId: versionA.id,
      metrics: ['retrievalRecall', 'citationAccuracy'],
      scope: { title: '历史评测A' },
    },
  });
  expect(execution.ok(), await execution.text()).toBeTruthy();
  const result = await execution.json() as any;
  expect(JSON.stringify(result.citations)).toContain('历史评测A');
  expect(result.executionStatus).toBe('completed');

  const online = await request.get(`${API_URL}/notes/${note.id}`);
  expect(await online.json()).toMatchObject({ title: '在线版本B', contentMarkdown: '在线版本答案B' });
});

test('AC-23/SELF-072～SELF-077 评测用例CRUD、即时执行、批量运行与版本对比闭环', async ({ request }) => {
  await createNote(request, { title: '评测证据', contentMarkdown: '评测答案关键词' });
  const caseInput = {
    id: 'EVAL-E2E-001',
    question: '评测答案是什么？',
    groundTruth: '评测答案关键词',
    expectedKeywords: ['评测答案关键词'],
    expectedNoteTitles: ['评测证据'],
    mustMention: [],
    shouldNotMention: ['禁止词'],
    tags: ['E2E'],
  };
  const created = await request.post(`${API_URL}/evaluation-ops/cases`, { data: caseInput });
  expect(created.ok(), await created.text()).toBeTruthy();
  const updated = await request.put(`${API_URL}/evaluation-ops/cases/${caseInput.id}`, {
    data: { ...caseInput, groundTruth: '更新后的参考答案' },
  });
  expect(await updated.json()).toMatchObject({ groundTruth: '更新后的参考答案' });

  for (let index = 0; index < 6; index += 1) {
    const immediate = await request.post(`${API_URL}/evaluation-ops/cases/${caseInput.id}/execute`, {
      data: { metrics: ['retrievalRecall', 'citationAccuracy'] },
    });
    expect(immediate.ok(), await immediate.text()).toBeTruthy();
  }
  const executions = await request.get(`${API_URL}/evaluation-ops/cases/${caseInput.id}/executions`);
  expect(((await executions.json()) as { items: unknown[] }).items).toHaveLength(5);

  async function createAndWait(name: string): Promise<any> {
    const response = await request.post(`${API_URL}/evaluation-ops/runs`, {
      data: {
        name,
        caseIds: [caseInput.id],
        metrics: ['retrievalRecall', 'citationAccuracy'],
        scope: { title: '评测证据' },
      },
    });
    const run = await response.json() as { id: string };
    await expect.poll(async () => {
      const current = await request.get(`${API_URL}/evaluation-ops/runs/${run.id}`);
      return ((await current.json()) as { status: string }).status;
    }, { timeout: 10_000 }).toBe('completed');
    return (await (await request.get(`${API_URL}/evaluation-ops/runs/${run.id}`)).json()) as any;
  }

  const baseline = await createAndWait('E2E基线');
  const candidate = await createAndWait('E2E候选');
  expect(baseline.results[0]).toMatchObject({ executionStatus: 'completed' });
  expect(baseline.results[0].contexts).toBeDefined();
  expect(baseline.results[0].scores).toBeDefined();
  expect(baseline.results[0].latencyMs).not.toBeNull();

  const compare = await request.get(
    `${API_URL}/evaluation-ops/compare?baseRunId=${baseline.id}&candidateRunId=${candidate.id}`,
  );
  const comparison = await compare.json() as { cases: Array<{ caseId: string }> };
  expect(comparison.cases.map((item) => item.caseId)).toEqual([caseInput.id]);

  expect((await request.delete(`${API_URL}/evaluation-ops/runs/${candidate.id}`)).ok()).toBeTruthy();
  expect((await request.delete(`${API_URL}/evaluation-ops/cases/${caseInput.id}`)).ok()).toBeTruthy();
});
