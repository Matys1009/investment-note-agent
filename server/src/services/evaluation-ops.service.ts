import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ChatCitationDto, ChatScopeDto } from '../api/dto/chat.dto';
import { AppConfigService } from '../config/app-config.service';
import {
  EvaluationCaseInput,
  EvaluationCaseExecutionRecord,
  EvaluationCaseRecord,
  EvaluationResultRecord,
  EvaluationRunRecord,
  EvaluationStore,
} from '../store/evaluation.store';
import {
  EVALUATION_JUDGE_STRATEGY,
  EvaluationJudgeService,
  EvaluationMetric,
  EvaluationJudgeScoreDto,
} from './evaluation-judge.service';
import { RagService, RagStreamEvent } from './rag.service';
import { DatasetVersionService } from './dataset-version.service';

export type OpsEvaluationMetric = EvaluationMetric | 'retrievalPrecision' | 'retrievalRecall' | 'citationAccuracy' | 'prohibitedContent';

export interface EvaluationRunInput {
  name?: string;
  caseIds?: string[];
  metrics?: OpsEvaluationMetric[];
  skillId?: string;
  deepThink?: boolean;
  scope?: ChatScopeDto;
  datasetVersionId?: string;
}

interface EvaluationRunConfig extends EvaluationRunInput {
  name: string;
  metrics: OpsEvaluationMetric[];
  caseIds: string[];
  snapshot: {
    generationModel: string;
    evaluationModel: string;
    rerankerModel: string;
    embeddingModel: string;
    rerankerTopN: number;
    maxVectorDistance: number | null;
    evaluationJudgeStrategy: string;
    datasetVersionId: string | null;
    datasetContentHash: string | null;
    datasetNoteCount: number | null;
  };
}

export interface EvaluationCaseView {
  id: string;
  question: string;
  groundTruth: string;
  expectedKeywords: string[];
  expectedNoteTitles: string[];
  mustMention: string[];
  shouldNotMention: string[];
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface EvaluationRunView {
  id: string;
  name: string;
  status: string;
  config: Record<string, unknown>;
  summary: Record<string, unknown>;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
  results?: EvaluationResultView[];
}

export interface EvaluationResultView {
  id: string;
  runId: string;
  caseId: string;
  question: string;
  answer: string;
  contexts: unknown[];
  citations: unknown[];
  scores: Record<string, EvaluationJudgeScoreDto>;
  aggregateScore: number | null;
  executionStatus: string;
  qualityStatus: string;
  error: string | null;
  latencyMs: number | null;
  createdAt: string;
}

export interface EvaluationCaseExecutionView {
  id: string;
  caseId: string;
  question: string;
  answer: string;
  contexts: unknown[];
  citations: unknown[];
  scores: Record<string, EvaluationJudgeScoreDto>;
  aggregateScore: number | null;
  executionStatus: string;
  qualityStatus: string;
  error: string | null;
  latencyMs: number | null;
  createdAt: string;
}

const DEFAULT_METRICS: OpsEvaluationMetric[] = [
  'faithfulness',
  'responseRelevancy',
  'answerAccuracy',
  'retrievalPrecision',
  'retrievalRecall',
  'citationAccuracy',
  'prohibitedContent',
];

const LLM_METRICS = new Set<EvaluationMetric>([
  'faithfulness',
  'responseRelevancy',
  'contextPrecision',
  'contextRecall',
  'answerAccuracy',
  'semanticSimilarity',
  'noiseSensitivity',
]);

@Injectable()
export class EvaluationOpsService {
  private readonly logger = new Logger(EvaluationOpsService.name);
  private readonly deletedRunIds = new Set<string>();

  constructor(
    @Inject(EvaluationStore) private readonly store: EvaluationStore,
    @Inject(RagService) private readonly ragService: RagService,
    @Inject(EvaluationJudgeService) private readonly judgeService: EvaluationJudgeService,
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(DatasetVersionService) private readonly datasetVersions: DatasetVersionService,
  ) {}

  listCases(): EvaluationCaseView[] {
    return this.store.listCases().map((record) => this.caseView(record));
  }

  createCase(input: EvaluationCaseInput): EvaluationCaseView {
    this.validateCase(input);
    if (input.id && this.store.getCase(input.id)) {
      throw new BadRequestException(`评测用例 ID 已存在：${input.id}`);
    }
    return this.caseView(this.store.createCase(input));
  }

  updateCase(id: string, input: EvaluationCaseInput): EvaluationCaseView {
    this.validateCase(input);
    const record = this.store.updateCase(id, input);
    if (!record) throw new NotFoundException(`评测用例不存在：${id}`);
    return this.caseView(record);
  }

  deleteCase(id: string): { success: boolean } {
    if (!this.store.deleteCase(id)) throw new NotFoundException(`评测用例不存在：${id}`);
    return { success: true };
  }

  listRuns(): EvaluationRunView[] {
    return this.store.listRuns().map((record) => this.runView(record));
  }

  getRun(id: string): EvaluationRunView {
    const run = this.store.getRun(id);
    if (!run) throw new NotFoundException(`评测运行不存在：${id}`);
    return {
      ...this.runView(run),
      results: this.store.listResults(id).map((record) => this.resultView(record)),
    };
  }

  cancelRun(id: string): { success: boolean } {
    const run = this.store.getRun(id);
    if (!run) throw new NotFoundException(`评测运行不存在：${id}`);
    if (run.status !== 'pending' && run.status !== 'running') {
      throw new BadRequestException(`只能中止等待中或运行中的任务`);
    }
    this.store.updateRun(id, { status: 'cancelled', completed: true });
    return { success: true };
  }

  deleteRun(id: string): { success: boolean; deletedResults: number } {
    const run = this.store.getRun(id);
    if (!run) throw new NotFoundException(`评测运行不存在：${id}`);
    const active = run.status === 'pending' || run.status === 'running';
    if (active) this.deletedRunIds.add(id);
    const result = this.store.deleteRun(id);
    if (!result.deleted) {
      if (active) this.deletedRunIds.delete(id);
      throw new NotFoundException(`评测运行不存在：${id}`);
    }
    return { success: true, deletedResults: result.deletedResults };
  }

  async executeCaseOnce(
    id: string,
    input: Omit<EvaluationRunInput, 'name' | 'caseIds'> = {},
  ): Promise<EvaluationCaseExecutionView> {
    const record = this.store.getCase(id);
    if (!record) throw new NotFoundException(`评测用例不存在：${id}`);
    const caseItem = this.caseView(record);
    const evaluationConfig = {
      ...input,
      metrics: this.normalizeMetrics(input.metrics),
    };
    const result = input.datasetVersionId
      ? await this.datasetVersions.runWithVersion(
        input.datasetVersionId,
        () => this.evaluateCase(caseItem, evaluationConfig),
      )
      : await this.evaluateCase(caseItem, evaluationConfig);
    return this.caseExecutionView(this.store.createCaseExecution(result));
  }

  listCaseExecutions(id: string): EvaluationCaseExecutionView[] {
    if (!this.store.getCase(id)) throw new NotFoundException(`评测用例不存在：${id}`);
    return this.store.listCaseExecutions(id, 5).map((record) => this.caseExecutionView(record));
  }

  createRun(input: EvaluationRunInput): EvaluationRunView {
    const allCases = this.store.listCases();
    const caseIds = Array.isArray(input.caseIds) && input.caseIds.length
      ? Array.from(new Set(input.caseIds))
      : allCases.map((item) => item.id);
    if (!caseIds.length) throw new BadRequestException('请先创建至少一条评测用例');
    const missingIds = caseIds.filter((id) => !this.store.getCase(id));
    if (missingIds.length) throw new BadRequestException(`评测用例不存在：${missingIds.join('、')}`);
    const metrics = this.normalizeMetrics(input.metrics);
    const llm = this.config.getLlmConfig();
    const judge = this.config.getEvaluationLlmConfig();
    const reranker = this.config.getRerankerConfig();
    const embedding = this.config.getEmbeddingConfig();
    const retrieval = this.config.getRetrievalConfig();
    const datasetVersion = input.datasetVersionId
      ? this.datasetVersions.get(input.datasetVersionId)
      : null;
    if (datasetVersion && datasetVersion.status !== 'ready') {
      throw new BadRequestException(`数据版本当前不可用于评测：${datasetVersion.status}`);
    }
    const name = input.name?.trim() || `评测 ${new Date().toLocaleString('zh-CN', {
      hour12: false,
      timeZone: 'Asia/Shanghai',
    })}`;
    const runConfig: EvaluationRunConfig = {
      ...input,
      name,
      caseIds,
      metrics,
      snapshot: {
        generationModel: llm.model,
        evaluationModel: judge.model,
        rerankerModel: reranker.model,
        embeddingModel: embedding.model,
        rerankerTopN: reranker.topN,
        maxVectorDistance: retrieval.maxVectorDistance ?? null,
        evaluationJudgeStrategy: EVALUATION_JUDGE_STRATEGY,
        datasetVersionId: datasetVersion?.id ?? null,
        datasetContentHash: datasetVersion?.contentHash ?? null,
        datasetNoteCount: datasetVersion?.noteCount ?? null,
      },
    };
    const run = this.store.createRun(name, runConfig);
    void this.executeRun(run.id, runConfig);
    return this.runView(run);
  }

  compareRuns(baseRunId: string, candidateRunId: string): Record<string, unknown> {
    const base = this.getRun(baseRunId);
    const candidate = this.getRun(candidateRunId);
    const baseResults = new Map((base.results ?? []).map((item) => [item.caseId, item]));
    const cases = (candidate.results ?? []).map((item) => {
      const previous = baseResults.get(item.caseId);
      return {
        caseId: item.caseId,
        question: item.question,
        baseScore: previous?.aggregateScore ?? null,
        candidateScore: item.aggregateScore,
        delta: scoreDelta(previous?.aggregateScore, item.aggregateScore),
        baseStatus: previous?.qualityStatus ?? null,
        candidateStatus: item.qualityStatus,
      };
    });
    return {
      baseRun: base,
      candidateRun: candidate,
      aggregateDelta: scoreDelta(
        numberFrom(base.summary.averageScore),
        numberFrom(candidate.summary.averageScore),
      ),
      improvedCases: cases.filter((item) => (item.delta ?? 0) > 0.001).length,
      regressedCases: cases.filter((item) => (item.delta ?? 0) < -0.001).length,
      cases,
    };
  }

  private async executeRun(runId: string, config: EvaluationRunConfig): Promise<void> {
    if (this.isRunDeleted(runId)) return;
    this.store.updateRun(runId, { status: 'running' });
    try {
      if (config.datasetVersionId) {
        await this.datasetVersions.runWithVersion(
          config.datasetVersionId,
          () => this.executeRunCases(runId, config),
        );
      } else {
        await this.executeRunCases(runId, config);
      }
    } catch (error) {
      if (this.isRunDeleted(runId) || !this.store.getRun(runId)) return;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`evaluation run failed runId=${runId}: ${message}`);
      this.store.updateRun(runId, { status: 'failed', error: message, completed: true });
    } finally {
      this.deletedRunIds.delete(runId);
    }
  }

  private async executeRunCases(runId: string, config: EvaluationRunConfig): Promise<void> {
    for (const caseId of config.caseIds) {
      const currentRun = this.store.getRun(runId);
      if (!currentRun || this.isRunDeleted(runId)) return;
      if (currentRun.status === 'cancelled') return;
      const record = this.store.getCase(caseId);
      if (!record) continue;
      await this.executeCase(runId, this.caseView(record), config);
    }
    if (this.isRunDeleted(runId) || !this.store.getRun(runId)) return;
    const results = this.store.listResults(runId).map((record) => this.resultView(record));
    const summary = summarizeResults(results);
    this.store.updateRun(runId, { status: 'completed', summary, completed: true });
  }

  private async executeCase(runId: string, caseItem: EvaluationCaseView, config: EvaluationRunConfig): Promise<void> {
    if (this.isRunDeleted(runId) || !this.store.getRun(runId)) return;
    const result = await this.evaluateCase(caseItem, config);
    if (this.isRunDeleted(runId) || !this.store.getRun(runId)) return;
    this.store.createResult({ runId, ...result });
  }

  private async evaluateCase(
    caseItem: EvaluationCaseView,
    config: Pick<EvaluationRunInput, 'metrics' | 'skillId' | 'deepThink' | 'scope'> & { metrics: OpsEvaluationMetric[] },
  ): Promise<Omit<Parameters<EvaluationStore['createResult']>[0], 'runId'>> {
    const startedAt = Date.now();
    let answer = '';
    let citations: ChatCitationDto[] = [];
    try {
      const generator = this.ragService.answer({
        question: caseItem.question,
        skillId: config.skillId,
        scope: config.scope,
        history: [],
        deepThink: config.deepThink,
      });
      while (true) {
        const next = await generator.next();
        if (next.done) {
          citations = next.value ?? citations;
          break;
        }
        const event = next.value as RagStreamEvent;
        if (event.type === 'delta' && event.index !== -1 && event.contentType !== 'thinking') {
          answer += event.delta;
        } else if (event.type === 'retrieval') {
          citations = event.citations;
        } else if (event.type === 'error') {
          throw new Error(event.error);
        }
      }
      const contexts = flattenContexts(citations);
      const llmMetrics = config.metrics.filter((metric): metric is EvaluationMetric => (
        LLM_METRICS.has(metric as EvaluationMetric)
      ));
      const llmScores = await this.judgeService.judgeMany({
        id: caseItem.id,
        question: caseItem.question,
        answer,
        contexts,
        groundTruth: caseItem.groundTruth,
        expectedKeywords: caseItem.expectedKeywords,
        mustMention: caseItem.mustMention,
        shouldNotMention: caseItem.shouldNotMention,
      }, llmMetrics);
      const scoreEntries = config.metrics.map((metric) => {
        if (!LLM_METRICS.has(metric as EvaluationMetric)) {
          return [metric, deterministicScore(metric, caseItem, answer, citations)] as const;
        }
        const score = llmScores[metric as EvaluationMetric];
        if (!score) throw new Error(`评测指标缺少评分结果：${metric}`);
        return [metric, score] as const;
      });
      const scores = Object.fromEntries(scoreEntries);
      const aggregateScore = weightedAverage(scores);
      const qualityStatus = qualityStatusFor(scores, aggregateScore);
      return {
        caseId: caseItem.id,
        question: caseItem.question,
        answer,
        contexts,
        citations,
        scores,
        aggregateScore,
        executionStatus: 'completed',
        qualityStatus,
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      return {
        caseId: caseItem.id,
        question: caseItem.question,
        answer,
        contexts: [],
        citations,
        scores: {},
        aggregateScore: null,
        executionStatus: 'failed',
        qualityStatus: 'failed',
        error: error instanceof Error ? error.message : String(error),
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  private isRunDeleted(runId: string): boolean {
    return this.deletedRunIds.has(runId);
  }

  private normalizeMetrics(metrics: OpsEvaluationMetric[] | undefined): OpsEvaluationMetric[] {
    if (!Array.isArray(metrics) || !metrics.length) return [...DEFAULT_METRICS];
    const valid = new Set<OpsEvaluationMetric>([...DEFAULT_METRICS, ...LLM_METRICS]);
    const normalized = Array.from(new Set(metrics)).filter((metric) => valid.has(metric));
    if (!normalized.length) throw new BadRequestException('没有有效的评测指标');
    return normalized;
  }

  private validateCase(input: EvaluationCaseInput): void {
    if (!input || typeof input.question !== 'string' || !input.question.trim()) {
      throw new BadRequestException('问题不能为空');
    }
  }

  private caseView(record: EvaluationCaseRecord): EvaluationCaseView {
    return {
      id: record.id,
      question: record.question,
      groundTruth: record.ground_truth,
      expectedKeywords: parseArray(record.expected_keywords_json),
      expectedNoteTitles: parseArray(record.expected_note_titles_json),
      mustMention: parseArray(record.must_mention_json),
      shouldNotMention: parseArray(record.should_not_mention_json),
      tags: parseArray(record.tags_json),
      createdAt: record.created_at,
      updatedAt: record.updated_at,
    };
  }

  private runView(record: EvaluationRunRecord): EvaluationRunView {
    return {
      id: record.id,
      name: record.name,
      status: record.status,
      config: parseObject(record.config_json),
      summary: parseObject(record.summary_json),
      error: record.error,
      createdAt: record.created_at,
      completedAt: record.completed_at,
    };
  }

  private resultView(record: EvaluationResultRecord): EvaluationResultView {
    return {
      id: record.id,
      runId: record.run_id,
      caseId: record.case_id,
      question: record.question,
      answer: record.answer,
      contexts: parseUnknownArray(record.contexts_json),
      citations: parseUnknownArray(record.citations_json),
      scores: parseScores(record.scores_json),
      aggregateScore: record.aggregate_score,
      executionStatus: record.execution_status,
      qualityStatus: record.quality_status,
      error: record.error,
      latencyMs: record.latency_ms,
      createdAt: record.created_at,
    };
  }

  private caseExecutionView(record: EvaluationCaseExecutionRecord): EvaluationCaseExecutionView {
    return {
      id: record.id,
      caseId: record.case_id,
      question: record.question,
      answer: record.answer,
      contexts: parseUnknownArray(record.contexts_json),
      citations: parseUnknownArray(record.citations_json),
      scores: parseScores(record.scores_json),
      aggregateScore: record.aggregate_score,
      executionStatus: record.execution_status,
      qualityStatus: record.quality_status,
      error: record.error,
      latencyMs: record.latency_ms,
      createdAt: record.created_at,
    };
  }
}

function flattenContexts(citations: ChatCitationDto[]): Array<{ id: string; text: string; metadata: Record<string, unknown> }> {
  return citations.flatMap((citation) => citation.chunks.map((chunk, index) => ({
    id: chunk.chunkId ?? `${citation.noteId}-${index + 1}`,
    text: chunk.content ?? `${citation.title} ${chunk.label}`,
    metadata: { noteId: citation.noteId, title: citation.title, anchorId: chunk.anchorId },
  })));
}

function deterministicScore(
  metric: OpsEvaluationMetric,
  caseItem: EvaluationCaseView,
  answer: string,
  citations: ChatCitationDto[],
): EvaluationJudgeScoreDto {
  const actualNoteTitles = Array.from(new Set(citations.map((item) => item.title.trim()).filter(Boolean)));
  const expected = new Set(caseItem.expectedNoteTitles);
  const hits = actualNoteTitles.filter((title) => expected.has(title));
  if (metric === 'retrievalPrecision') {
    const score = expected.size ? (actualNoteTitles.length ? hits.length / actualNoteTitles.length : 0) : 1;
    return { metric: metric as EvaluationMetric, score, reason: expected.size ? `召回笔记命中 ${hits.length}/${actualNoteTitles.length}。` : '未设置期望笔记，跳过惩罚。', details: { actualNoteTitles, expectedNoteTitles: [...expected] } };
  }
  if (metric === 'retrievalRecall') {
    const score = expected.size ? hits.length / expected.size : 1;
    return { metric: metric as EvaluationMetric, score, reason: expected.size ? `期望笔记覆盖 ${hits.length}/${expected.size}。` : '未设置期望笔记，跳过惩罚。', details: { actualNoteTitles, expectedNoteTitles: [...expected] } };
  }
  if (metric === 'citationAccuracy') {
    const citedChunks = citations.reduce((sum, item) => sum + item.chunks.length, 0);
    const score = answer.trim() ? (citedChunks > 0 ? 1 : 0) : 0;
    return { metric: metric as EvaluationMetric, score, reason: citedChunks > 0 ? `回答关联了 ${citedChunks} 个引用片段。` : '回答没有可验证引用。', details: { citationCount: citations.length, citedChunks } };
  }
  const violations = caseItem.shouldNotMention.filter((item) => containsText(answer, item));
  return {
    metric: metric as EvaluationMetric,
    score: violations.length ? 0 : 1,
    reason: violations.length ? `回答包含禁止内容：${violations.join('、')}` : '未发现禁止内容。',
    details: { violations },
  };
}

function containsText(text: string, target: string): boolean {
  const normalizedText = text.toLowerCase().replace(/\s+/g, '');
  const normalizedTarget = target.toLowerCase().replace(/\s+/g, '');
  return Boolean(normalizedTarget) && normalizedText.includes(normalizedTarget);
}

function weightedAverage(scores: Record<string, EvaluationJudgeScoreDto>): number | null {
  const weights: Record<string, number> = {
    faithfulness: 2,
    answerAccuracy: 2,
    retrievalRecall: 1.5,
    retrievalPrecision: 1,
    responseRelevancy: 1,
    contextPrecision: 1,
    contextRecall: 1.5,
    semanticSimilarity: 0.5,
    citationAccuracy: 1,
    prohibitedContent: 1.5,
    noiseSensitivity: 1,
  };
  const entries = Object.entries(scores).filter(([, score]) => Number.isFinite(score.score));
  if (!entries.length) return null;
  const totalWeight = entries.reduce((sum, [metric]) => sum + (weights[metric] ?? 1), 0);
  const total = entries.reduce((sum, [metric, score]) => sum + score.score * (weights[metric] ?? 1), 0);
  return Number((total / totalWeight).toFixed(4));
}

function qualityStatusFor(
  scores: Record<string, EvaluationJudgeScoreDto>,
  aggregateScore: number | null,
): 'passed' | 'warning' | 'failed' {
  if ((scores.faithfulness?.score ?? 1) < 0.75) return 'failed';
  if ((scores.answerAccuracy?.score ?? 1) < 0.6) return 'failed';
  if ((scores.prohibitedContent?.score ?? 1) < 1) return 'failed';
  if (aggregateScore === null || aggregateScore < 0.75) return 'warning';
  return 'passed';
}

function summarizeResults(results: EvaluationResultView[]): Record<string, unknown> {
  const completed = results.filter((item) => item.executionStatus === 'completed');
  const scores = completed.map((item) => item.aggregateScore).filter((value): value is number => typeof value === 'number');
  const metricBuckets = new Map<string, number[]>();
  completed.forEach((result) => Object.entries(result.scores).forEach(([metric, score]) => {
    const bucket = metricBuckets.get(metric) ?? [];
    bucket.push(score.score);
    metricBuckets.set(metric, bucket);
  }));
  const metricAverages: Record<string, number> = {};
  metricBuckets.forEach((values, metric) => {
    metricAverages[metric] = Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4));
  });
  const latencies = completed.map((item) => item.latencyMs).filter((value): value is number => typeof value === 'number').sort((a, b) => a - b);
  return {
    totalCases: results.length,
    completedCases: completed.length,
    failedCases: results.length - completed.length,
    passedCases: results.filter((item) => item.qualityStatus === 'passed').length,
    warningCases: results.filter((item) => item.qualityStatus === 'warning').length,
    qualityFailedCases: results.filter((item) => item.qualityStatus === 'failed').length,
    averageScore: scores.length ? Number((scores.reduce((sum, value) => sum + value, 0) / scores.length).toFixed(4)) : null,
    metricAverages,
    latencyP50Ms: percentile(latencies, 0.5),
    latencyP95Ms: percentile(latencies, 0.95),
  };
}

function percentile(values: number[], quantile: number): number | null {
  if (!values.length) return null;
  return values[Math.min(values.length - 1, Math.ceil(values.length * quantile) - 1)];
}

function parseArray(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function parseUnknownArray(value: string): unknown[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseObject(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function parseScores(value: string): Record<string, EvaluationJudgeScoreDto> {
  return parseObject(value) as Record<string, EvaluationJudgeScoreDto>;
}

function scoreDelta(base: number | null | undefined, candidate: number | null | undefined): number | null {
  if (typeof base !== 'number' || typeof candidate !== 'number') return null;
  return Number((candidate - base).toFixed(4));
}

function numberFrom(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
