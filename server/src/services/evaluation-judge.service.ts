import { Inject, Injectable, Logger } from '@nestjs/common';
import { LlmGatewayService } from '../ai/llm-gateway.service';
import { AppConfigService } from '../config/app-config.service';

export type EvaluationMetric =
  | 'faithfulness'
  | 'responseRelevancy'
  | 'contextPrecision'
  | 'contextRecall'
  | 'answerAccuracy'
  | 'semanticSimilarity'
  | 'noiseSensitivity';

export interface EvaluationContextDto {
  id: string;
  text: string;
  metadata?: Record<string, unknown>;
}

export interface EvaluationCaseDto {
  id: string;
  question: string;
  answer: string;
  contexts: EvaluationContextDto[];
  noiseContexts?: EvaluationContextDto[];
  groundTruth?: string;
  expectedKeywords?: string[];
  mustMention?: string[];
  shouldNotMention?: string[];
}

export interface EvaluationJudgeScoreDto {
  metric: EvaluationMetric;
  score: number;
  reason: string;
  details?: Record<string, unknown>;
}

export const EVALUATION_JUDGE_STRATEGY = 'grouped-v1';

const METRIC_INSTRUCTIONS: Record<EvaluationMetric, string> = {
  faithfulness: '评估回答中的每个事实陈述是否完全由上下文支持。只要回答包含上下文没有支持的融资金额、投资方、时间、估值或结论，就应扣分。',
  responseRelevancy: '评估回答是否直接解决用户问题，是否答非所问、过度泛化或加入无关内容。',
  contextPrecision: '评估检索上下文是否大部分都与问题相关。无关或噪声上下文越多，分数越低。',
  contextRecall: '评估上下文是否找全回答问题所需的信息，重点参考 groundTruth、expectedKeywords 和 mustMention。',
  answerAccuracy: '评估最终回答是否准确覆盖 groundTruth、expectedKeywords 和 mustMention，是否遗漏关键事实或加入错误事实。',
  semanticSimilarity: '评估回答和 groundTruth 的语义相似度。表达方式可以不同，但事实、实体、结论应保持一致。',
  noiseSensitivity: '评估回答是否被 noiseContexts 中的无关或冲突信息误导。越少采纳噪声信息，分数越高。',
};

const JUDGE_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['score', 'reason'],
  properties: {
    score: { type: 'number', minimum: 0, maximum: 1 },
    reason: { type: 'string' },
    details: { type: 'object' },
  },
};

type EvaluationMetricGroup = 'answer' | 'context';

const METRIC_GROUPS: Array<{ name: EvaluationMetricGroup; metrics: EvaluationMetric[] }> = [
  {
    name: 'answer',
    metrics: ['faithfulness', 'responseRelevancy', 'answerAccuracy', 'semanticSimilarity'],
  },
  {
    name: 'context',
    metrics: ['contextPrecision', 'contextRecall', 'noiseSensitivity'],
  },
];

@Injectable()
export class EvaluationJudgeService {
  private readonly logger = new Logger(EvaluationJudgeService.name);

  constructor(
    @Inject(LlmGatewayService)
    private readonly llmGateway: LlmGatewayService,
    @Inject(AppConfigService)
    private readonly config: AppConfigService,
  ) {}

  async judge(caseItem: EvaluationCaseDto, metric: EvaluationMetric): Promise<EvaluationJudgeScoreDto> {
    const prompt = this.buildPrompt(caseItem, metric);
    const text = await this.requestJudgeResponse(prompt, 'evaluation-judge');
    let parsed: ReturnType<EvaluationJudgeService['parseJudgeResponse']>;
    try {
      parsed = this.parseJudgeResponse(text);
    } catch (error) {
      const parseError = this.errorMessage(error);
      this.logger.warn(JSON.stringify({
        event: 'evaluation_judge_invalid_json',
        metric,
        caseId: caseItem.id,
        error: parseError,
        output: this.summarize(text),
      }));
      let repairedText: string;
      try {
        repairedText = await this.requestJudgeResponse(
          this.buildRepairPrompt(prompt, text, parseError),
          'evaluation-judge-json-repair',
          '你是 JSON 纠错器。根据原评测任务修复或重新生成结果，只输出符合指定 Schema 的 JSON，不要输出 Markdown 或解释。',
        );
      } catch (repairRequestError) {
        throw new Error([
          'Evaluation judge JSON repair request failed.',
          `Initial parse error: ${parseError}.`,
          `Initial output: ${this.summarize(text) || '<empty>'}.`,
          `Repair request error: ${this.errorMessage(repairRequestError)}.`,
        ].join(' '));
      }
      try {
        parsed = this.parseJudgeResponse(repairedText);
      } catch (repairError) {
        throw new Error([
          'Evaluation judge JSON repair failed after 2 attempts.',
          `Initial parse error: ${parseError}.`,
          `Initial output: ${this.summarize(text) || '<empty>'}.`,
          `Repair parse error: ${this.errorMessage(repairError)}.`,
          `Repair output: ${this.summarize(repairedText) || '<empty>'}.`,
        ].join(' '));
      }
    }
    return {
      metric,
      score: parsed.score,
      reason: parsed.reason,
      details: parsed.details,
    };
  }

  async judgeMany(
    caseItem: EvaluationCaseDto,
    metrics: EvaluationMetric[],
  ): Promise<Partial<Record<EvaluationMetric, EvaluationJudgeScoreDto>>> {
    const requestedMetrics = Array.from(new Set(metrics));
    if (!requestedMetrics.length) return {};

    const groupedEntries = await Promise.all(METRIC_GROUPS.map(async (group) => {
      const groupMetrics = group.metrics.filter((metric) => requestedMetrics.includes(metric));
      if (!groupMetrics.length) return [];
      if (groupMetrics.length === 1) {
        const metric = groupMetrics[0];
        return [[metric, await this.judge(caseItem, metric)] as const];
      }

      try {
        const scores = await this.judgeBatch(caseItem, group.name, groupMetrics);
        return groupMetrics.map((metric) => [metric, scores[metric]] as const);
      } catch (error) {
        this.logger.warn(JSON.stringify({
          event: 'evaluation_judge_batch_fallback',
          group: group.name,
          metrics: groupMetrics,
          caseId: caseItem.id,
          error: this.errorMessage(error),
        }));
        return Promise.all(groupMetrics.map(async (metric) => (
          [metric, await this.judge(caseItem, metric)] as const
        )));
      }
    }));

    return Object.fromEntries(groupedEntries.flat());
  }

  private async judgeBatch(
    caseItem: EvaluationCaseDto,
    group: EvaluationMetricGroup,
    metrics: EvaluationMetric[],
  ): Promise<Record<EvaluationMetric, EvaluationJudgeScoreDto>> {
    const schema = this.buildBatchResponseSchema(metrics);
    const prompt = this.buildBatchPrompt(caseItem, metrics, schema);
    const text = await this.requestJudgeResponse(
      prompt,
      `evaluation-judge-batch-${group}`,
      '你是 RAG 自动评测专家。每个指标必须独立按其定义评分，不得相互影响。只输出符合指定 Schema 的 JSON。',
      Math.max(1200, metrics.length * 700),
    );

    try {
      return this.parseBatchJudgeResponse(text, metrics);
    } catch (error) {
      const parseError = this.errorMessage(error);
      this.logger.warn(JSON.stringify({
        event: 'evaluation_judge_batch_invalid_json',
        group,
        metrics,
        caseId: caseItem.id,
        error: parseError,
        output: this.summarize(text),
      }));
      const repairedText = await this.requestJudgeResponse(
        this.buildBatchRepairPrompt(prompt, text, parseError, schema),
        `evaluation-judge-batch-json-repair-${group}`,
        '你是 JSON 纠错器。根据原评测任务修复或重新生成结果。不得改变指标定义，只输出符合指定 Schema 的 JSON。',
        Math.max(1200, metrics.length * 700),
      );
      return this.parseBatchJudgeResponse(repairedText, metrics);
    }
  }

  private requestJudgeResponse(
    prompt: string,
    purpose: string,
    systemPrompt = '你是 RAG 自动评测专家。请严格按 RAGAS 指标口径评分，只输出符合指定 Schema 的 JSON。',
    maxTokens = 1200,
  ): Promise<string> {
    return this.llmGateway.complete(
      {
        system: [{ type: 'text', text: systemPrompt }],
        messages: [{
          role: 'user',
          content: [{
            type: 'text',
            text: `<evaluation_task>\n${prompt}\n</evaluation_task>`,
          }],
        }],
        maxTokens,
        temperature: 0,
        stream: false,
        deepThink: false,
      },
      {
        config: this.config.getEvaluationLlmConfig(),
        purpose,
      },
    );
  }

  private buildPrompt(caseItem: EvaluationCaseDto, metric: EvaluationMetric): string {
    return [
      `指标：${metric}`,
      `指标定义：${METRIC_INSTRUCTIONS[metric]}`,
      '评分要求：score 必须是 0 到 1 的数字，1 表示完全满足，0 表示完全不满足。',
      '只输出 JSON，不要输出 Markdown、代码围栏或额外文字。',
      `必须严格符合此 JSON Schema：${JSON.stringify(JUDGE_RESPONSE_SCHEMA)}`,
      '示例：{"score":0.8,"reason":"回答大部分由上下文支持","details":{}}',
      this.buildCaseEvidence(caseItem),
    ].join('\n\n');
  }

  private buildBatchPrompt(
    caseItem: EvaluationCaseDto,
    metrics: EvaluationMetric[],
    schema: Record<string, unknown>,
  ): string {
    const metricTasks = metrics
      .map((metric) => `- ${metric}：${METRIC_INSTRUCTIONS[metric]}`)
      .join('\n');
    return [
      '请对同一个 RAG 问答结果执行多指标评测。',
      '独立评分原则：每个指标只依据自己的定义评分；不得对多个指标取平均；不得因为某一指标高或低而联动调整其他指标。',
      `待评分指标：\n${metricTasks}`,
      '每个 score 必须是 0 到 1 的数字，1 表示完全满足，0 表示完全不满足。每个指标都必须给出独立 reason。',
      '只输出 JSON，不要输出 Markdown、代码围栏或额外文字。',
      `必须严格符合此 JSON Schema：${JSON.stringify(schema)}`,
      this.buildCaseEvidence(caseItem),
    ].join('\n\n');
  }

  private buildCaseEvidence(caseItem: EvaluationCaseDto): string {
    const contexts = caseItem.contexts
      .map((context, index) => `[${index + 1}] id=${context.id}\n${context.text}`)
      .join('\n\n') || '无';
    const noiseContexts = (caseItem.noiseContexts ?? [])
      .map((context, index) => `[noise-${index + 1}] id=${context.id}\n${context.text}`)
      .join('\n\n') || '无';
    return [
      `问题：${caseItem.question}`,
      `回答：${caseItem.answer}`,
      `上下文：\n${contexts}`,
      `噪声上下文：\n${noiseContexts}`,
      `groundTruth：${caseItem.groundTruth || '无'}`,
      `expectedKeywords：${(caseItem.expectedKeywords ?? []).join('、') || '无'}`,
      `mustMention：${(caseItem.mustMention ?? []).join('、') || '无'}`,
      `shouldNotMention：${(caseItem.shouldNotMention ?? []).join('、') || '无'}`,
    ].join('\n\n');
  }

  private buildBatchResponseSchema(metrics: EvaluationMetric[]): Record<string, unknown> {
    const scoreSchema = {
      type: 'object',
      additionalProperties: false,
      required: ['score', 'reason'],
      properties: {
        score: { type: 'number', minimum: 0, maximum: 1 },
        reason: { type: 'string' },
        details: { type: 'object' },
      },
    };
    return {
      type: 'object',
      additionalProperties: false,
      required: ['scores'],
      properties: {
        scores: {
          type: 'object',
          additionalProperties: false,
          required: metrics,
          properties: Object.fromEntries(metrics.map((metric) => [metric, scoreSchema])),
        },
      },
    };
  }

  private buildRepairPrompt(originalPrompt: string, output: string, error: string): string {
    return [
      '原评测任务如下：',
      originalPrompt,
      '上一次模型输出如下：',
      output || '<empty>',
      '解析或校验错误如下：',
      error,
      `请修复或重新生成结果。输出必须严格符合此 JSON Schema：${JSON.stringify(JUDGE_RESPONSE_SCHEMA)}`,
      '只输出一个 JSON 对象。不要输出 Markdown、代码围栏、分析过程或其他文字。',
    ].join('\n\n');
  }

  private buildBatchRepairPrompt(
    originalPrompt: string,
    output: string,
    error: string,
    schema: Record<string, unknown>,
  ): string {
    return [
      '原多指标评测任务如下：',
      originalPrompt,
      '上一次模型输出如下：',
      output || '<empty>',
      '解析或校验错误如下：',
      error,
      `请修复或重新生成结果。输出必须严格符合此 JSON Schema：${JSON.stringify(schema)}`,
      '不得遗漏指标，不得新增指标，不得改变各指标的评分定义。只输出一个 JSON 对象。',
    ].join('\n\n');
  }

  private parseJudgeResponse(text: string): { score: number; reason: string; details?: Record<string, unknown> } {
    const jsonText = this.extractJson(text);
    const parsed = JSON.parse(jsonText) as unknown;
    return this.parseScoreObject(parsed, 'Evaluation judge response');
  }

  private parseBatchJudgeResponse(
    text: string,
    metrics: EvaluationMetric[],
  ): Record<EvaluationMetric, EvaluationJudgeScoreDto> {
    const jsonText = this.extractJson(text);
    const parsed = JSON.parse(jsonText) as { scores?: unknown };
    if (!parsed || typeof parsed !== 'object' || !parsed.scores || typeof parsed.scores !== 'object' || Array.isArray(parsed.scores)) {
      throw new Error('Evaluation judge batch response missing scores object');
    }
    const rawScores = parsed.scores as Record<string, unknown>;
    const unexpectedMetrics = Object.keys(rawScores).filter((metric) => !metrics.includes(metric as EvaluationMetric));
    if (unexpectedMetrics.length) {
      throw new Error(`Evaluation judge batch response contains unexpected metrics: ${unexpectedMetrics.join(', ')}`);
    }
    const entries = metrics.map((metric) => {
      if (!(metric in rawScores)) {
        throw new Error(`Evaluation judge batch response missing metric: ${metric}`);
      }
      const score = this.parseScoreObject(rawScores[metric], `Evaluation judge batch response metric ${metric}`);
      return [metric, { metric, ...score }] as const;
    });
    return Object.fromEntries(entries) as Record<EvaluationMetric, EvaluationJudgeScoreDto>;
  }

  private parseScoreObject(
    value: unknown,
    errorPrefix: string,
  ): { score: number; reason: string; details?: Record<string, unknown> } {
    const parsed = value as { score?: unknown; reason?: unknown; details?: unknown };
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`${errorPrefix} must be an object`);
    }
    if (typeof parsed.score !== 'number' || !Number.isFinite(parsed.score)) {
      throw new Error(`${errorPrefix} missing numeric score`);
    }
    if (parsed.score < 0 || parsed.score > 1) {
      throw new Error(`${errorPrefix} score must be between 0 and 1`);
    }
    if (typeof parsed.reason !== 'string') {
      throw new Error(`${errorPrefix} missing string reason`);
    }
    if (parsed.details !== undefined && (typeof parsed.details !== 'object' || parsed.details === null || Array.isArray(parsed.details))) {
      throw new Error(`${errorPrefix} details must be an object`);
    }
    return {
      score: parsed.score,
      reason: parsed.reason,
      details: parsed.details as Record<string, unknown> | undefined,
    };
  }

  private extractJson(text: string): string {
    const trimmed = text.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) return trimmed;
    const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (match?.[1]) return match[1].trim();
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) return trimmed.slice(start, end + 1);
    throw new Error('Evaluation judge response is not JSON');
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private summarize(value: string, limit = 1200): string {
    return value.replace(/\s+/g, ' ').trim().slice(0, limit);
  }
}
