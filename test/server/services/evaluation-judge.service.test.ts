import { describe, expect, it } from 'vitest';
import { EvaluationJudgeService } from '../../../server/src/services/evaluation-judge.service';

interface LlmRequestShape {
  system?: Array<{ type: string; text: string }>;
  messages: Array<{
    role: string;
    content: string | Array<{ type: string; text: string }>;
  }>;
}

function userText(request: unknown): string {
  const content = (request as LlmRequestShape).messages[0]?.content;
  return typeof content === 'string'
    ? content
    : content?.map((block) => block.text).join('\n') ?? '';
}

class MockLlmGateway {
  requests: Array<{ request: unknown; options: unknown }> = [];
  responses: string[] = [JSON.stringify({ score: 0.75, reason: '回答由上下文支持', details: { supportedClaims: 3 } })];

  complete(request: unknown, options: unknown): Promise<string> {
    this.requests.push({ request, options });
    return Promise.resolve(this.responses.shift() ?? '');
  }
}

class MockConfigService {
  generationConfig = { provider: 'generation', baseUrl: 'https://generation.example', apiKey: 'generation-key', model: 'answer-model', timeoutMs: 1000, enableThinkingForward: false };
  evaluationConfig = { provider: 'evaluation', baseUrl: 'https://evaluation.example', apiKey: 'evaluation-key', model: 'judge-model', timeoutMs: 1000, enableThinkingForward: false };

  getLlmConfig() {
    return this.generationConfig;
  }

  getEvaluationLlmConfig() {
    return this.evaluationConfig;
  }
}

describe('EvaluationJudgeService', () => {
  it('batches requested metrics into at most two independent groups', async () => {
    const llmGateway = new MockLlmGateway();
    llmGateway.responses = [
      JSON.stringify({
        scores: {
          faithfulness: { score: 0.91, reason: '事实均有上下文支持' },
          responseRelevancy: { score: 0.87, reason: '回答直接回应问题' },
          answerAccuracy: { score: 0.89, reason: '覆盖参考答案要点' },
          semanticSimilarity: { score: 0.86, reason: '与参考答案语义一致' },
        },
      }),
      JSON.stringify({
        scores: {
          contextPrecision: { score: 0.82, reason: '大部分上下文相关' },
          contextRecall: { score: 0.84, reason: '覆盖回答所需信息' },
          noiseSensitivity: { score: 0.93, reason: '未被噪声误导' },
        },
      }),
    ];
    const config = new MockConfigService();
    const service = new EvaluationJudgeService(llmGateway as never, config as never);

    const result = await service.judgeMany({
      id: 'case-batch',
      question: '问题',
      answer: '回答',
      contexts: [{ id: 'chunk-1', text: '上下文' }],
      noiseContexts: [{ id: 'noise-1', text: '噪声' }],
      groundTruth: '参考答案',
    }, [
      'faithfulness',
      'responseRelevancy',
      'contextPrecision',
      'contextRecall',
      'answerAccuracy',
      'semanticSimilarity',
      'noiseSensitivity',
    ]);

    expect(llmGateway.requests).toHaveLength(2);
    expect(llmGateway.requests.map((item) => item.options)).toEqual([
      expect.objectContaining({ config: config.evaluationConfig, purpose: 'evaluation-judge-batch-answer' }),
      expect.objectContaining({ config: config.evaluationConfig, purpose: 'evaluation-judge-batch-context' }),
    ]);
    expect(result.faithfulness).toMatchObject({ metric: 'faithfulness', score: 0.91 });
    expect(result.contextRecall).toMatchObject({ metric: 'contextRecall', score: 0.84 });
    const prompts = llmGateway.requests.map((item) => userText(item.request));
    expect(prompts[0]).toContain('每个指标只依据自己的定义评分');
    expect(prompts[0]).toContain('faithfulness：');
    expect(prompts[0]).not.toContain('contextPrecision：');
    expect(prompts[1]).toContain('contextPrecision：');
    expect(prompts[1]).not.toContain('answerAccuracy：');
  });

  it('keeps the original single-metric judging path when a group contains one metric', async () => {
    const llmGateway = new MockLlmGateway();
    const config = new MockConfigService();
    const service = new EvaluationJudgeService(llmGateway as never, config as never);

    const result = await service.judgeMany({
      id: 'case-single-group',
      question: '问题',
      answer: '回答',
      contexts: [{ id: 'chunk-1', text: '上下文' }],
    }, ['faithfulness']);

    expect(result.faithfulness?.score).toBe(0.75);
    expect(llmGateway.requests).toHaveLength(1);
    expect(llmGateway.requests[0].options).toMatchObject({ purpose: 'evaluation-judge' });
  });

  it('repairs an incomplete batch response without switching scoring mode', async () => {
    const llmGateway = new MockLlmGateway();
    llmGateway.responses = [
      JSON.stringify({ scores: { faithfulness: { score: 0.8, reason: '已评分' } } }),
      JSON.stringify({
        scores: {
          faithfulness: { score: 0.8, reason: '忠实性完成' },
          answerAccuracy: { score: 0.7, reason: '准确性完成' },
        },
      }),
    ];
    const config = new MockConfigService();
    const service = new EvaluationJudgeService(llmGateway as never, config as never);

    const result = await service.judgeMany({
      id: 'case-batch-repair',
      question: '问题',
      answer: '回答',
      contexts: [{ id: 'chunk-1', text: '上下文' }],
    }, ['faithfulness', 'answerAccuracy']);

    expect(result.answerAccuracy?.score).toBe(0.7);
    expect(llmGateway.requests).toHaveLength(2);
    expect(llmGateway.requests[1].options).toMatchObject({ purpose: 'evaluation-judge-batch-json-repair-answer' });
  });

  it('falls back to original per-metric judging only after batch repair fails', async () => {
    const llmGateway = new MockLlmGateway();
    llmGateway.responses = [
      'not json',
      'still not json',
      JSON.stringify({ score: 0.83, reason: '忠实性回退评分' }),
      JSON.stringify({ score: 0.79, reason: '准确性回退评分' }),
    ];
    const config = new MockConfigService();
    const service = new EvaluationJudgeService(llmGateway as never, config as never);

    const result = await service.judgeMany({
      id: 'case-batch-fallback',
      question: '问题',
      answer: '回答',
      contexts: [{ id: 'chunk-1', text: '上下文' }],
    }, ['faithfulness', 'answerAccuracy']);

    expect(result.faithfulness?.score).toBe(0.83);
    expect(result.answerAccuracy?.score).toBe(0.79);
    expect(llmGateway.requests).toHaveLength(4);
    expect(llmGateway.requests.slice(2).map((item) => item.options)).toEqual([
      expect.objectContaining({ purpose: 'evaluation-judge' }),
      expect.objectContaining({ purpose: 'evaluation-judge' }),
    ]);
  });

  it('uses evaluation LLM config instead of generation LLM config', async () => {
    const llmGateway = new MockLlmGateway();
    const config = new MockConfigService();
    const service = new EvaluationJudgeService(llmGateway as never, config as never);

    const result = await service.judge({
      id: 'case-1',
      question: '问题',
      answer: '回答',
      contexts: [{ id: 'chunk-1', text: '上下文' }],
      noiseContexts: [{ id: 'noise-1', text: '噪声' }],
    }, 'noiseSensitivity');

    expect(result.metric).toBe('noiseSensitivity');
    expect(result.score).toBe(0.75);
    expect(llmGateway.requests[0].options).toMatchObject({
      config: config.evaluationConfig,
      purpose: 'evaluation-judge',
    });
    expect(llmGateway.requests[0].options).not.toMatchObject({
      config: config.generationConfig,
    });
    const request = llmGateway.requests[0].request as LlmRequestShape;
    expect(request.system).toEqual([expect.objectContaining({
      type: 'text',
      text: expect.stringContaining('RAG 自动评测专家'),
    })]);
    expect(request.messages).toHaveLength(1);
    expect(request.messages[0].role).toBe('user');
    expect(userText(request)).toContain('<evaluation_task>');
    expect(userText(request)).toContain('必须严格符合此 JSON Schema');
  });

  it('retries with the invalid output and parse error when JSON parsing fails', async () => {
    const llmGateway = new MockLlmGateway();
    llmGateway.responses = [
      '抱歉，我无法完成评分。',
      JSON.stringify({ score: 0.6, reason: '纠错后评分', details: {} }),
    ];
    const config = new MockConfigService();
    const service = new EvaluationJudgeService(llmGateway as never, config as never);

    const result = await service.judge({
      id: 'case-repair',
      question: '问题',
      answer: '回答',
      contexts: [{ id: 'chunk-1', text: '上下文' }],
    }, 'faithfulness');

    expect(result.score).toBe(0.6);
    expect(llmGateway.requests).toHaveLength(2);
    expect(llmGateway.requests[1].options).toMatchObject({ purpose: 'evaluation-judge-json-repair' });
    expect(llmGateway.requests[1].request).toMatchObject({
      system: [expect.objectContaining({
        text: expect.stringContaining('JSON 纠错器'),
      })],
      messages: [expect.objectContaining({ role: 'user' })],
    });
    expect(userText(llmGateway.requests[1].request)).toContain('抱歉，我无法完成评分。');
    expect(userText(llmGateway.requests[1].request))
      .toContain('Evaluation judge response is not JSON');
  });

  it('returns an actionable error after the repair response is still invalid', async () => {
    const llmGateway = new MockLlmGateway();
    llmGateway.responses = ['not json', '{"reason":"still missing score"}'];
    const config = new MockConfigService();
    const service = new EvaluationJudgeService(llmGateway as never, config as never);

    await expect(service.judge({
      id: 'case-failed-repair',
      question: '问题',
      answer: '回答',
      contexts: [{ id: 'chunk-1', text: '上下文' }],
    }, 'answerAccuracy')).rejects.toThrow(
      /Initial output: not json.*Repair parse error: Evaluation judge response missing numeric score/,
    );
  });
});
