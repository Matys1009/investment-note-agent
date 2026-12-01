import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppConfigService } from '../../../server/src/config/app-config.service';
import { OfflineLlmTaskQueueService } from '../../../server/src/services/offline-llm-task-queue.service';

function createQueue(config: {
  concurrency: number;
  minIntervalMs: number;
  maxQueueSize: number;
}): OfflineLlmTaskQueueService {
  return new OfflineLlmTaskQueueService({
    getOfflineLlmQueueConfig: () => config,
  } as unknown as AppConfigService);
}

describe('OfflineLlmTaskQueueService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('limits offline LLM tasks to the configured concurrency', async () => {
    const queue = createQueue({ concurrency: 1, minIntervalMs: 0, maxQueueSize: 10 });
    const events: string[] = [];
    let releaseFirst!: () => void;

    const first = queue.enqueue('first', async () => {
      events.push('first:start');
      await new Promise<void>((resolve) => { releaseFirst = resolve; });
      events.push('first:end');
    });
    const second = queue.enqueue('second', async () => {
      events.push('second:start');
      events.push('second:end');
    });

    await vi.waitFor(() => expect(releaseFirst).toBeTypeOf('function'));
    expect(events).toEqual(['first:start']);
    releaseFirst();
    await Promise.all([first, second]);

    expect(events).toEqual(['first:start', 'first:end', 'second:start', 'second:end']);
  });

  it('spaces task starts by the configured minimum interval', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-28T00:00:00.000Z'));
    const queue = createQueue({ concurrency: 2, minIntervalMs: 1_000, maxQueueSize: 10 });
    const starts: number[] = [];

    const first = queue.enqueue('first', async () => { starts.push(Date.now()); });
    const second = queue.enqueue('second', async () => { starts.push(Date.now()); });
    await vi.advanceTimersByTimeAsync(999);
    expect(starts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await Promise.all([first, second]);

    expect(starts[1] - starts[0]).toBe(1_000);
  });

  it('rejects new work when the waiting queue is full', async () => {
    const queue = createQueue({ concurrency: 1, minIntervalMs: 0, maxQueueSize: 1 });
    let releaseFirst!: () => void;
    const first = queue.enqueue('first', () => new Promise<void>((resolve) => {
      releaseFirst = resolve;
    }));
    const second = queue.enqueue('second', async () => undefined);

    await expect(queue.enqueue('third', async () => undefined))
      .rejects.toThrow('离线 LLM 任务队列已满');
    releaseFirst();
    await Promise.all([first, second]);
  });
});
