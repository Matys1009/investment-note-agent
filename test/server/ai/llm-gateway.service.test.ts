import { describe, expect, it, vi } from 'vitest';
import {
  LlmGatewayService,
  type LlmStreamEvent,
} from '../../../server/src/ai/llm-gateway.service';

describe('LlmGatewayService SSE parsing', () => {
  const gateway = new LlmGatewayService(null as never) as unknown as {
    parseSseLine(line: string): LlmStreamEvent | null;
  };

  it.each([
    'data:{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"测试成功"}}',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"测试成功"}}',
  ])('accepts SSE data fields with or without a space after the colon', (line) => {
    expect(gateway.parseSseLine(line)).toEqual({
      type: 'delta',
      delta: '测试成功',
      index: 0,
      contentType: 'text',
    });
  });

  it('rejects system roles inside Anthropic messages', () => {
    const normalizeGateway = new LlmGatewayService(null as never) as unknown as {
      normalizeMessages(messages: unknown[]): unknown;
    };

    expect(() => normalizeGateway.normalizeMessages([
      { role: 'system', content: '系统提示词' },
    ])).toThrow('use the top-level system field');
  });

  it('normalizes message content without rewriting prebuilt XML', () => {
    const normalizeGateway = new LlmGatewayService(null as never) as unknown as {
      normalizeMessages(messages: unknown[]): Array<{ content: Array<{ text: string }> }>;
    };
    const profile = '<user_profile>这是你长期观察用户行为同时与用户沟通记录下的用户画像：\n偏好简洁</user_profile>';

    const messages = normalizeGateway.normalizeMessages([
      { role: 'user', content: profile },
      { role: 'assistant', content: '请使用 `<user_profile>` 标签。' },
    ]);

    expect(messages[0].content[0].text).toBe(profile);
    expect(messages[1].content[0].text).toBe('请使用 `<user_profile>` 标签。');
  });

  it('detects the first non-empty SSE data line even when the event is not exposed', async () => {
    const streamGateway = new LlmGatewayService(null as never) as unknown as {
      readSseStream(
        body: ReadableStream<Uint8Array>,
        onFirstSseData?: () => void,
      ): AsyncGenerator<LlmStreamEvent, void, unknown>;
    };
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode([
          ': keep-alive',
          'data:',
          'data: {"type":"message_start"}',
          'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"测试成功"}}',
          '',
        ].join('\n')));
        controller.close();
      },
    });
    const onFirstSseData = vi.fn();
    const events: LlmStreamEvent[] = [];

    for await (const event of streamGateway.readSseStream(body, onFirstSseData)) {
      events.push(event);
    }

    expect(onFirstSseData).toHaveBeenCalledTimes(1);
    expect(events).toEqual([{
      type: 'delta',
      delta: '测试成功',
      index: 0,
      contentType: 'text',
    }]);
  });

  it('uses one request id and purpose across stream lifecycle logs', async () => {
    const encoder = new TextEncoder();
    const responseBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode([
          'data: {"type":"message_start"}',
          'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"完成"}}',
          'data: {"type":"message_stop"}',
          '',
        ].join('\n')));
        controller.close();
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(responseBody, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const log = vi.fn();
    const streamGateway = new LlmGatewayService({
      getLlmConfig: () => ({
        provider: 'llm-gateway',
        baseUrl: 'https://example.test/anthropic',
        apiKey: 'test-key',
        model: 'test-model',
        timeoutMs: 5_000,
        enableThinkingForward: false,
      }),
    } as never);
    (streamGateway as unknown as { logger: { log: typeof log } }).logger = { log };

    try {
      const events: LlmStreamEvent[] = [];
      for await (const event of streamGateway.stream({
        purpose: 'topic-role:risk_reviewer:attempt:1',
        messages: [{ role: 'user', content: '分析风险' }],
      })) {
        events.push(event);
      }

      expect(events).toContainEqual(expect.objectContaining({ type: 'delta', delta: '完成' }));
      const lifecycleLogs = log.mock.calls
        .map(([value]) => JSON.parse(String(value)) as Record<string, unknown>)
        .filter((entry) => typeof entry.event === 'string');
      expect(lifecycleLogs.map((entry) => entry.event)).toEqual([
        'llm_stream_started',
        'llm_stream_first_sse_data',
        'llm_stream_completed',
      ]);
      expect(new Set(lifecycleLogs.map((entry) => entry.llmRequestId)).size).toBe(1);
      expect(lifecycleLogs.every((entry) => entry.purpose === 'topic-role:risk_reviewer:attempt:1')).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uses a 64k output limit and 32k thinking budget by default for deep thinking', async () => {
    const encoder = new TextEncoder();
    const responseBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"type":"message_stop"}\n\n'));
        controller.close();
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(responseBody, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const streamGateway = new LlmGatewayService({
      getLlmConfig: () => ({
        provider: 'llm-gateway',
        baseUrl: 'https://example.test/anthropic',
        apiKey: 'test-key',
        model: 'test-model',
        timeoutMs: 5_000,
        enableThinkingForward: false,
      }),
    } as never);

    try {
      for await (const _event of streamGateway.stream({
        messages: [{ role: 'user', content: '深度分析' }],
        deepThink: true,
      })) {
        // Consume the stream so the request lifecycle completes.
      }

      const requestBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
      expect(requestBody).toMatchObject({
        max_tokens: 64_000,
        thinking: { type: 'enabled', budget_tokens: 32_000 },
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
