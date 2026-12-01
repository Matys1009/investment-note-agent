import { afterEach, describe, expect, it, vi } from 'vitest';
import { streamChatMessage } from '@/api/chat';

describe('streamChatMessage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('dispatches the final SSE event without a trailing blank line', async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('event: delta\r\ndata: {"delta":"回答","contentType":"text"}\r\n\r\n'));
        controller.enqueue(encoder.encode('event: memory_progress\r\ndata: {"stage":"extracted","recognized":false}\r\n\r\n'));
        controller.enqueue(encoder.encode('event: memory\r\ndata: {"changes":[{"operation":"add","content":"长期关注机器人"}],"profileVersion":1}\r\n\r\n'));
        controller.enqueue(encoder.encode('event: done\r\ndata: {"message":{"id":"message-1","sessionId":"session-1","role":"assistant","content":"回答","metadata":{},"createdAt":""}}'));
        controller.close();
      },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      body,
      text: vi.fn(),
    }));
    const events: string[] = [];

    await streamChatMessage(
      { sessionId: 'session-1', question: '问题' },
      (event) => events.push(event.event),
    );

    expect(events).toEqual(['delta', 'memory', 'done']);
  });
});
