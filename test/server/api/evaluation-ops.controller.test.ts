import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { closeTestApp, createTestApp, seedNote, TestAppContext } from '../test-utils';
import { EvaluationStore } from '../../../server/src/store/evaluation.store';
import { getDatabase } from '../../../server/src/store/database';
import { NoteIndexService } from '../../../server/src/services/note-index.service';

describe('EvaluationOpsController', () => {
  let ctx: TestAppContext;

  beforeEach(async () => {
    ctx = await createTestApp();
  });

  afterEach(async () => {
    await closeTestApp(ctx);
  });

  it('manages cases and completes a persisted real RAG evaluation run', async () => {
    const note = await seedNote(ctx, {
      noteType: 'text',
      title: '机器人产业风险',
      tags: ['机器人', '风险'],
      contentMarkdown: '机器人产业链风险包括零部件价格波动、量产进度不确定和需求验证周期长。',
    });

    let judgeCallCount = 0;
    ctx.mockLlm.onComplete((input) => {
      const system = readSystemText(input);
      if (system.includes('RAG 自动评测专家')) {
        judgeCallCount += 1;
        return buildJudgeResponse(input, 0.88, '回答覆盖关键事实且由上下文支持');
      }
      return undefined;
    });
    ctx.mockLlm.onStream(() => [
      { type: 'delta', delta: '主要风险包括零部件价格波动、量产进度不确定和需求验证周期长。', index: 0, contentType: 'text' },
      { type: 'done' },
    ]);

    const createdCase = await request(ctx.app.getHttpServer())
      .post('/api/evaluation-ops/cases')
      .send({
        id: 'robot-risk',
        question: '机器人产业链有哪些风险？',
        groundTruth: '零部件价格波动、量产进度不确定和需求验证周期长。',
        expectedKeywords: ['零部件', '量产', '需求验证'],
        expectedNoteTitles: [note.title],
        mustMention: ['风险'],
        shouldNotMention: ['确定性高增长'],
        tags: ['风险总结'],
      })
      .expect(201);
    expect(createdCase.body.id).toBe('robot-risk');
    expect(createdCase.body.expectedNoteTitles).toEqual([note.title]);
    expect(createdCase.body.expectedNoteIds).toBeUndefined();

    const runResponse = await request(ctx.app.getHttpServer())
      .post('/api/evaluation-ops/runs')
      .send({
        name: '机器人风险基线',
        caseIds: ['robot-risk'],
        scope: { noteIds: [note.id] },
        metrics: ['faithfulness', 'answerAccuracy', 'retrievalRecall', 'prohibitedContent'],
      })
      .expect(201);

    const runId = runResponse.body.id as string;
    let run: Record<string, any> = {};
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const response = await request(ctx.app.getHttpServer()).get(`/api/evaluation-ops/runs/${runId}`).expect(200);
      run = response.body as Record<string, any>;
      if (run.status === 'completed' || run.status === 'failed') break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    expect(run.status).toBe('completed');
    expect(run.config.snapshot.evaluationJudgeStrategy).toBe('grouped-v1');
    expect(run.summary.totalCases).toBe(1);
    expect(run.results).toHaveLength(1);
    expect(run.results[0].answer).toContain('零部件价格波动');
    expect(run.results[0].scores.retrievalRecall.score).toBe(1);
    expect(run.results[0].scores.retrievalRecall.details).toEqual({
      actualNoteTitles: [note.title],
      expectedNoteTitles: [note.title],
    });
    expect(run.results[0].scores.prohibitedContent.score).toBe(1);
    expect(run.results[0].aggregateScore).toBeGreaterThan(0.8);
    expect(judgeCallCount).toBe(1);

    const deleted = await request(ctx.app.getHttpServer())
      .delete(`/api/evaluation-ops/runs/${runId}`)
      .expect(200);
    expect(deleted.body).toEqual({ success: true, deletedResults: 1 });
    expect(ctx.app.get(EvaluationStore).getRun(runId)).toBeUndefined();
    expect(ctx.app.get(EvaluationStore).listResults(runId)).toEqual([]);
    await request(ctx.app.getHttpServer()).get(`/api/evaluation-ops/runs/${runId}`).expect(404);
  });

  it('deletes a running evaluation without allowing late results to be written back', async () => {
    const note = await seedNote(ctx, {
      noteType: 'text',
      title: '运行中删除测试',
      tags: ['评测'],
      contentMarkdown: '这是一条用于验证运行中删除的笔记。',
    });
    let releaseStream!: () => void;
    const streamGate = new Promise<void>((resolve) => { releaseStream = resolve; });
    ctx.mockLlm.onStream(async function* () {
      yield { type: 'delta', delta: '尚未完成的回答', index: 0, contentType: 'text' };
      await streamGate;
      yield { type: 'done' };
    });

    await request(ctx.app.getHttpServer())
      .post('/api/evaluation-ops/cases')
      .send({ id: 'delete-running-case', question: '这条笔记有什么内容？', expectedNoteTitles: [note.title] })
      .expect(201);
    const created = await request(ctx.app.getHttpServer())
      .post('/api/evaluation-ops/runs')
      .send({
        name: '运行中删除',
        caseIds: ['delete-running-case'],
        scope: { noteIds: [note.id] },
        metrics: ['retrievalRecall'],
      })
      .expect(201);
    const runId = created.body.id as string;

    const deleted = await request(ctx.app.getHttpServer())
      .delete(`/api/evaluation-ops/runs/${runId}`)
      .expect(200);
    expect(deleted.body).toEqual({ success: true, deletedResults: 0 });
    releaseStream();
    await new Promise((resolve) => setTimeout(resolve, 20));

    const store = ctx.app.get(EvaluationStore);
    expect(store.getRun(runId)).toBeUndefined();
    expect(store.listResults(runId)).toEqual([]);
  });

  it('evaluates against a selected historical dataset version without switching live notes', async () => {
    const note = await seedNote(ctx, {
      noteType: 'text',
      title: '历史版本标题',
      tags: ['历史版本'],
      contentMarkdown: '历史版本正文包含旧基线结论。',
    });
    const version = await request(ctx.app.getHttpServer())
      .post('/api/dataset-versions')
      .send({ name: '评测历史版本' })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .put(`/api/notes/${note.id}`)
      .send({
        title: '在线版本标题',
        tags: ['在线版本'],
        contentMarkdown: '在线版本正文已经更新。',
      })
      .expect(200);
    await ctx.app.get(NoteIndexService).waitForIdle();

    ctx.mockLlm.onStream(() => [
      { type: 'delta', delta: '回答基于指定的历史版本。', index: 0, contentType: 'text' },
      { type: 'done' },
    ]);
    await request(ctx.app.getHttpServer())
      .post('/api/evaluation-ops/cases')
      .send({
        id: 'historical-dataset-case',
        question: '历史基线结论是什么？',
        expectedNoteTitles: ['历史版本标题'],
      })
      .expect(201);

    const createdRun = await request(ctx.app.getHttpServer())
      .post('/api/evaluation-ops/runs')
      .send({
        name: '指定历史数据版本评测',
        datasetVersionId: version.body.id,
        caseIds: ['historical-dataset-case'],
        scope: { noteIds: [note.id] },
        metrics: ['retrievalRecall'],
      })
      .expect(201);

    let run: Record<string, any> = {};
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const response = await request(ctx.app.getHttpServer())
        .get(`/api/evaluation-ops/runs/${createdRun.body.id}`)
        .expect(200);
      run = response.body as Record<string, any>;
      if (run.status === 'completed' || run.status === 'failed') break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    expect(run.status).toBe('completed');
    expect(run.config.snapshot.datasetVersionId).toBe(version.body.id);
    expect(run.config.snapshot.datasetContentHash).toBe(version.body.contentHash);
    expect(run.results[0].scores.retrievalRecall.score).toBe(1);
    expect(JSON.stringify(run.results[0].citations)).toContain('历史版本标题');
    expect(JSON.stringify(run.results[0].contexts)).toContain('历史版本正文');

    const liveNote = await request(ctx.app.getHttpServer()).get(`/api/notes/${note.id}`).expect(200);
    expect(liveNote.body.title).toBe('在线版本标题');
    expect(liveNote.body.contentMarkdown).toContain('在线版本正文');
  });

  it('rejects empty evaluation cases', async () => {
    await request(ctx.app.getHttpServer())
      .post('/api/evaluation-ops/cases')
      .send({ question: '' })
      .expect(400);
  });

  it('executes one evaluation case without creating a run and keeps only its latest five history entries', async () => {
    const note = await seedNote(ctx, {
      noteType: 'text',
      title: '单条即时评测',
      tags: ['即时评测'],
      contentMarkdown: '单条即时评测应返回回答、上下文和评分，但不能生成运行任务。',
    });
    ctx.mockLlm.onComplete((input) => {
      const system = readSystemText(input);
      if (system.includes('RAG 自动评测专家')) {
        return buildJudgeResponse(input, 0.9, '回答与笔记一致');
      }
      return undefined;
    });
    ctx.mockLlm.onStream(() => [
      { type: 'delta', delta: '这条笔记说明即时评测不会生成运行任务。', index: 0, contentType: 'text' },
      { type: 'done' },
    ]);
    await request(ctx.app.getHttpServer())
      .post('/api/evaluation-ops/cases')
      .send({
        id: 'single-execution-case',
        question: '我的笔记中，即时评测会生成运行任务吗？',
        groundTruth: '不会生成运行任务。',
        expectedNoteTitles: [note.title],
      })
      .expect(201);

    const store = ctx.app.get(EvaluationStore);
    expect(store.listRuns()).toEqual([]);
    let response: request.Response | undefined;
    for (let index = 0; index < 6; index += 1) {
      response = await request(ctx.app.getHttpServer())
        .post('/api/evaluation-ops/cases/single-execution-case/execute')
        .send({})
        .expect(201);
    }

    expect(response?.body.caseId).toBe('single-execution-case');
    expect(response?.body.answer).toContain('不会生成运行任务');
    expect(response?.body.contexts.length).toBeGreaterThan(0);
    expect(response?.body.scores.faithfulness.reason).toBe('回答与笔记一致');
    expect(store.listRuns()).toEqual([]);
    const resultCount = getDatabase().prepare(`SELECT count(*) AS count FROM evaluation_results`).get() as { count: number };
    expect(resultCount.count).toBe(0);
    const history = await request(ctx.app.getHttpServer())
      .get('/api/evaluation-ops/cases/single-execution-case/executions')
      .expect(200);
    expect(history.body.items).toHaveLength(5);
    const historyCount = getDatabase().prepare(`
      SELECT count(*) AS count FROM evaluation_case_executions WHERE case_id = ?
    `).get('single-execution-case') as { count: number };
    expect(historyCount.count).toBe(5);

    await request(ctx.app.getHttpServer())
      .delete('/api/evaluation-ops/cases/single-execution-case')
      .expect(200);
    const remainingHistory = getDatabase().prepare(`
      SELECT count(*) AS count FROM evaluation_case_executions WHERE case_id = ?
    `).get('single-execution-case') as { count: number };
    expect(remainingHistory.count).toBe(0);
  });
});

function readSystemText(
  input: { system?: Array<{ text: string }>; messages: Array<{ role: string; content: string | Array<{ type: string; text: string }> }> },
): string {
  if (input.system?.length) {
    return input.system.map((item) => item.text).join('');
  }
  const content = input.messages.find((message) => message.role === 'system')?.content ?? '';
  return typeof content === 'string'
    ? content
    : content.map((item) => item.text).join('');
}

function buildJudgeResponse(
  input: { messages: Array<{ role: string; content: string | Array<{ type: string; text: string }> }> },
  score: number,
  reason: string,
): string {
  const rawContent = input.messages.find((message) => message.role === 'user')?.content ?? '';
  const content = typeof rawContent === 'string'
    ? rawContent
    : rawContent.map((item) => item.text).join('');
  const metrics = Array.from(content.matchAll(/^- ([a-zA-Z]+)：/gm), (match) => match[1]);
  if (!metrics.length) return JSON.stringify({ score, reason });
  return JSON.stringify({
    scores: Object.fromEntries(metrics.map((metric) => [metric, { score, reason }])),
  });
}
