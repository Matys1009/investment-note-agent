import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';

interface OfflineLlmTask<T> {
  id: number;
  name: string;
  run: () => Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
  enqueuedAt: number;
}

@Injectable()
export class OfflineLlmTaskQueueService {
  private readonly logger = new Logger(OfflineLlmTaskQueueService.name);
  private readonly queue: Array<OfflineLlmTask<unknown>> = [];
  private activeCount = 0;
  private lastStartedAt = 0;
  private nextTaskId = 1;
  private wakeTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly idleWaiters = new Set<() => void>();

  constructor(
    @Inject(AppConfigService)
    private readonly config: AppConfigService,
  ) {}

  enqueue<T>(name: string, run: () => Promise<T>): Promise<T> {
    const queueConfig = this.config.getOfflineLlmQueueConfig();
    if (this.queue.length >= queueConfig.maxQueueSize) {
      return Promise.reject(new Error(`离线 LLM 任务队列已满：${queueConfig.maxQueueSize}`));
    }

    return new Promise<T>((resolve, reject) => {
      const task: OfflineLlmTask<T> = {
        id: this.nextTaskId++,
        name,
        run,
        resolve,
        reject,
        enqueuedAt: Date.now(),
      };
      this.queue.push(task as OfflineLlmTask<unknown>);
      this.logger.log(JSON.stringify({
        event: 'offline_llm_task_enqueued',
        taskId: task.id,
        taskName: task.name,
        queueSize: this.queue.length,
        activeCount: this.activeCount,
      }));
      this.pump();
    });
  }

  async waitForIdle(): Promise<void> {
    if (this.queue.length === 0 && this.activeCount === 0) return;
    await new Promise<void>((resolve) => this.idleWaiters.add(resolve));
  }

  private pump(): void {
    if (this.wakeTimer || this.queue.length === 0) {
      this.resolveIdleWaitersIfNeeded();
      return;
    }

    const queueConfig = this.config.getOfflineLlmQueueConfig();
    if (this.activeCount >= queueConfig.concurrency) return;

    const waitMs = Math.max(0, queueConfig.minIntervalMs - (Date.now() - this.lastStartedAt));
    if (waitMs > 0) {
      this.wakeTimer = setTimeout(() => {
        this.wakeTimer = null;
        this.pump();
      }, waitMs);
      this.wakeTimer.unref?.();
      return;
    }

    const task = this.queue.shift();
    if (!task) return;
    this.activeCount += 1;
    this.lastStartedAt = Date.now();
    const startedAt = this.lastStartedAt;
    this.logger.log(JSON.stringify({
      event: 'offline_llm_task_started',
      taskId: task.id,
      taskName: task.name,
      queueWaitMs: startedAt - task.enqueuedAt,
      queueSize: this.queue.length,
      activeCount: this.activeCount,
    }));

    void task.run().then(
      (value) => {
        task.resolve(value);
        this.logger.log(JSON.stringify({
          event: 'offline_llm_task_completed',
          taskId: task.id,
          taskName: task.name,
          durationMs: Date.now() - startedAt,
        }));
      },
      (error) => {
        task.reject(error);
        this.logger.warn(JSON.stringify({
          event: 'offline_llm_task_failed',
          taskId: task.id,
          taskName: task.name,
          message: error instanceof Error ? error.message : String(error),
          durationMs: Date.now() - startedAt,
        }));
      },
    ).finally(() => {
      this.activeCount -= 1;
      this.pump();
    });

    this.pump();
  }

  private resolveIdleWaitersIfNeeded(): void {
    if (this.queue.length > 0 || this.activeCount > 0) return;
    for (const resolve of this.idleWaiters) resolve();
    this.idleWaiters.clear();
  }
}
